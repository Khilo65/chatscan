/**
 * Retain captured/imported bytes unchanged. Camera JPEGs are saved without
 * decoding or re-encoding; other formats keep their source plus a compatible JPEG.
 */
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Image } from 'react-native';
import { enhanceJpegBytes } from './enhance';
import type { StoredPage } from '../types';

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

/** JPEG orientation from EXIF; malformed or absent metadata means ordinary orientation. */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 2;
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const size = view.getUint16(i + 2);
    const end = i + 2 + size;
    if (size < 2 || end > bytes.length) break;
    if (marker === 0xe1 && size >= 16 && bytes[i + 4] === 69 && bytes[i + 5] === 120
      && bytes[i + 6] === 105 && bytes[i + 7] === 102 && bytes[i + 8] === 0 && bytes[i + 9] === 0) {
      const tiff = i + 10;
      const little = view.getUint16(tiff) === 0x4949;
      if (!little && view.getUint16(tiff) !== 0x4d4d) return 1;
      if (view.getUint16(tiff + 2, little) !== 42) return 1;
      const directory = tiff + view.getUint32(tiff + 4, little);
      if (directory < tiff || directory + 2 > end) return 1;
      const count = view.getUint16(directory, little);
      for (let n = 0; n < count; n++) {
        const entry = directory + 2 + n * 12;
        if (entry + 12 > end) break;
        if (view.getUint16(entry, little) === 0x112 && view.getUint16(entry + 2, little) === 3
          && view.getUint32(entry + 4, little) === 1) {
          const value = view.getUint16(entry + 8, little);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
    }
    i = end;
  }
  return 1;
}

function sourceFormat(bytes: Uint8Array): { mime: string; extension: string } {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { mime: 'image/jpeg', extension: 'jpg' };
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return { mime: 'image/png', extension: 'png' };
  if (bytes[0] === 73 && bytes[1] === 73 || bytes[0] === 77 && bytes[1] === 77) return { mime: 'image/tiff', extension: 'tiff' };
  const brand = String.fromCharCode(...bytes.slice(4, 12));
  if (brand.startsWith('ftyp') && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand.slice(4))) return { mime: 'image/heic', extension: 'heic' };
  if (String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return { mime: 'image/webp', extension: 'webp' };
  throw new Error('Unsupported image format. The source was not changed.');
}

/** Persist the actual source first. The normal camera-JPEG path performs no image processing. */
export async function prepareCapture(raw: RawCapture): Promise<StoredPage> {
  const dimensions = await measure(raw);
  const bytes = await new File(raw.uri).bytes();
  const format = sourceFormat(bytes);
  const hash = await sha256Hex(bytes);
  const fileName = `${hash}.${format.extension}`;
  const retained = new File(originalsDirectory(), fileName);
  if (!retained.exists) await retained.write(bytes);
  const orientation = format.mime === 'image/jpeg' ? jpegOrientation(bytes) : 1;
  const source = { blobHash: hash, fileName, mime: format.mime, ...dimensions, orientation, localUri: retained.uri };
  if (format.mime === 'image/jpeg' && orientation === 1) {
    return { blobHash: hash, mime: format.mime, ...dimensions, localUri: retained.uri, source, addedAt: new Date().toISOString() };
  }
  // Normalize orientation/format only for interoperability. Retained source bytes never change.
  const context = ImageManipulator.manipulate(retained.uri);
  const rendered = await context.renderAsync();
  let tmp: File | undefined;
  try {
    const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 1 });
    tmp = new File(saved.uri);
    const workingBytes = await tmp.bytes();
    const blobHash = await sha256Hex(workingBytes);
    const working = await storeContentAddressed(pagesDirectory(), blobHash, workingBytes);
    return { blobHash, mime: 'image/jpeg', width: saved.width, height: saved.height,
      localUri: working.uri, source, addedAt: new Date().toISOString() };
  } finally {
    await rendered.release();
    if (tmp?.exists) tmp.delete();
  }
}

/** Save both variants for the synthetic development fixture. */
export async function processCapture(raw: RawCapture): Promise<StoredPage> {
  const page = await prepareCapture(raw);
  const originalBytes = await new File(page.localUri).bytes();

  // ENHANCED — the enhancement chain over the compatible image. If it ever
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
