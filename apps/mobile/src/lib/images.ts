/**
 * Save each page as a color JPEG with a 1600px longest-edge cap. The native
 * re-encode strips EXIF. The manifest uses the sha256 of those JPEG bytes.
 */
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Image } from 'react-native';
import { enhanceJpegBytes } from './enhance';
import type { StoredPage } from '../types';

/** A page is stored at about 1500–2000px; this app caps the longest edge at 1600px. */
export const MAX_LONG_EDGE = 1600;

export interface RawCapture {
  /** file:// URI of the source image (library asset or expo-camera shot). */
  uri: string;
  /** Source dimensions; 0 means "unknown — measure first". */
  width: number;
  height: number;
}

async function measure(raw: RawCapture): Promise<{ width: number; height: number }> {
  if (raw.width > 0 && raw.height > 0) return { width: raw.width, height: raw.height };
  return new Promise((resolve, reject) => {
    Image.getSize(
      raw.uri,
      (width, height) => resolve({ width, height }),
      (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err ?? 'unknown error');
        reject(new Error(`failed to measure image: ${message}`));
      },
    );
  });
}

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return toHex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes));
}

function pagesDirectory(): Directory {
  const dir = new Directory(Paths.document, 'pages');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

function originalsDirectory(): Directory {
  const dir = new Directory(Paths.document, 'pages', 'originals');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** Write bytes under their content address; identical bytes never rewrite. */
async function storeContentAddressed(
  dir: Directory,
  blobHash: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<File> {
  const file = new File(dir, `${blobHash}.jpg`);
  if (!file.exists) await file.write(bytes);
  return file;
}

/** Save the original color page for the draft and its eventual export. */
export async function prepareCapture(raw: RawCapture): Promise<StoredPage> {
  const source = await measure(raw);
  const longestEdge = Math.max(source.width, source.height);
  const scale = Math.min(1, MAX_LONG_EDGE / longestEdge);

  const context = ImageManipulator.manipulate(raw.uri);
  if (scale < 1) {
    context.resize({
      width: Math.max(1, Math.round(source.width * scale)),
      height: Math.max(1, Math.round(source.height * scale)),
    });
  }
  const rendered = await context.renderAsync();
  // Re-encode as JPEG: the rewrite strips EXIF metadata and normalizes mime.
  const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  const tmp = new File(saved.uri);
  try {
    const bytes = await tmp.bytes();
    const blobHash = await sha256Hex(bytes);
    const original = await storeContentAddressed(originalsDirectory(), blobHash, bytes);
    return {
      blobHash,
      mime: 'image/jpeg',
      width: saved.width,
      height: saved.height,
      localUri: original.uri,
      addedAt: new Date().toISOString(),
    };
  } finally {
    await rendered.release();
    if (tmp.exists) tmp.delete();
  }
}

/** Save both variants for the synthetic development fixture. */
export async function processCapture(raw: RawCapture): Promise<StoredPage> {
  const page = await prepareCapture(raw);
  const originalBytes = await new File(page.localUri).bytes();

  // ENHANCED — the enhancement chain over the downscaled image. If it ever
  // throws, fall back to the original bytes rather than dropping the page
  // (conservative by construction: the failure mode is "no enhancement").
  let enhancedBytes = originalBytes;
  try {
    const enhanced = enhanceJpegBytes(originalBytes);
    enhancedBytes = enhanced.bytes;
    const { before, after, skipped } = enhanced.result;
    console.log(
      `[enhance] luma mean/std ${before.mean.toFixed(1)}/${before.std.toFixed(1)} → ` +
        `${after.mean.toFixed(1)}/${after.std.toFixed(1)}; ` +
        `p1/p50/p99 ${before.p1}/${before.p50}/${before.p99} → ` +
        `${after.p1}/${after.p50}/${after.p99}; ` +
        `clip≥250 ${(before.clipHigh * 100).toFixed(1)}% → ${(after.clipHigh * 100).toFixed(1)}%` +
        (skipped.length > 0 ? `; skipped: ${skipped.join(', ')}` : ''),
    );
  } catch (err) {
    console.warn('[enhance] chain failed — storing the original as this page:', err);
  }
  const blobHash = await sha256Hex(enhancedBytes);
  if (blobHash === page.blobHash) return page;
  const enhancedFile = await storeContentAddressed(pagesDirectory(), blobHash, enhancedBytes);

  return {
    ...page,
    blobHash,
    localUri: enhancedFile.uri,
    original: { blobHash: page.blobHash, localUri: page.localUri },
  };
}
