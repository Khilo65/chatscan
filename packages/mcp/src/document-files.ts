/** Scoped ordinary files beside a document. Sources and app metadata are immutable here. */
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { CoreError, loadManifest, refuseLinks, safeJoin } from './core.js';

export const MAX_DOCUMENT_READ_BYTES = 24 * 1024 * 1024;
export const MAX_DOCUMENT_WRITE_BYTES = 8 * 1024 * 1024;
const OUTPUT_EXTENSIONS = new Set(['.md', '.txt', '.csv', '.json', '.png', '.jpg', '.jpeg', '.pdf']);
const RESERVED = new Set(['manifest.json', 'index.json', 'library-id', 'pages', 'originals', 'sync-conflicts']);
const SHA256 = /^[a-f0-9]{64}$/;
const locks = new Map<string, Promise<void>>();

function relativeFile(value: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024
      || /[\\:%]/.test(value) || [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
      || path.posix.isAbsolute(value)) {
    throw new CoreError('bad-path', 'Use a document-relative file path with ordinary, non-hidden segments');
  }
  const parts = value.split('/');
  if (parts.length > 20 || parts.some((part) => !part || part.startsWith('.') || part.trim() !== part
      || part.endsWith('.') || /[<>"|?*]/.test(part) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part))) {
    throw new CoreError('bad-path', 'Empty, hidden, dot and whitespace-padded path segments are not allowed');
  }
  return parts.join('/');
}

/** Validate without normalizing away evidence of traversal or hidden segments. */
export function validateOutputPath(relativePath: string): string {
  const normalized = relativeFile(relativePath);
  if (normalized.split('/').some((part) => RESERVED.has(part.toLowerCase()))
      || !OUTPUT_EXTENSIONS.has(path.posix.extname(normalized).toLowerCase())) {
    throw new CoreError('bad-path', 'Only result files may be saved; source pages and app-owned metadata are protected');
  }
  return normalized;
}

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function mimeType(file: string): string {
  const mime: Record<string, string> = {
    '.md': 'text/markdown', '.txt': 'text/plain', '.csv': 'text/csv', '.json': 'application/json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf',
    '.heic': 'image/heic', '.heif': 'image/heif', '.webp': 'image/webp', '.tif': 'image/tiff', '.tiff': 'image/tiff',
  };
  return mime[path.posix.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

async function serial<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  locks.set(key, current);
  await previous;
  try { return await operation(); }
  finally {
    release();
    if (locks.get(key) === current) locks.delete(key);
  }
}

/** A bounded descriptor read also rejects FIFOs/devices and a final symlink. */
async function readBytes(file: string): Promise<Buffer> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new CoreError('bad-path', 'Document file must be a regular file');
    if (info.size > MAX_DOCUMENT_READ_BYTES) throw new CoreError('file-too-large', 'Document file exceeds the 24 MiB read limit');
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= MAX_DOCUMENT_READ_BYTES) {
      const buffer = Buffer.alloc(Math.min(256 * 1024, MAX_DOCUMENT_READ_BYTES + 1 - total));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) return Buffer.concat(chunks, total);
      total += bytesRead;
      if (total > MAX_DOCUMENT_READ_BYTES) break;
      chunks.push(buffer.subarray(0, bytesRead));
    }
    throw new CoreError('file-too-large', 'Document file exceeds the 24 MiB read limit');
  } finally { await handle.close(); }
}

function mapFileError(error: unknown): never {
  if (error instanceof CoreError) throw error;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') throw new CoreError('not-found', 'Document file does not exist');
  if (code === 'ELOOP' || code === 'ENOTDIR') throw new CoreError('bad-path', 'Document path contains a link or non-directory');
  if (code === 'EEXIST') throw new CoreError('file-conflict', 'The destination appeared or changed; read it before updating');
  throw new CoreError('internal-error', 'Could not access the document file');
}

export async function readDocumentFile(root: string, project: string, document: string, relativePath: string): Promise<{
  base64: string; sha256: string; mimeType: string; bytes: number;
}> {
  const normalized = relativeFile(relativePath);
  const { documentFolder } = await loadManifest(root, project, document);
  const key = await fs.realpath(documentFolder);
  return serial(key, async () => {
    try {
      await loadManifest(root, project, document);
      const file = safeJoin(documentFolder, ...normalized.split('/'));
      await refuseLinks(root, file);
      const data = await readBytes(file);
      return { base64: data.toString('base64'), sha256: sha256(data), mimeType: mimeType(normalized), bytes: data.length };
    } catch (error) { return mapFileError(error); }
  });
}

/**
 * Compare-and-save serializes this process's writes; atomic rename prevents partial reads.
 * Another program editing the same file must coordinate too: portable Node filesystem
 * operations do not provide an atomic cross-process compare-hash-and-replace primitive.
 */
export async function saveDocumentFile(
  root: string, project: string, document: string, relativePath: string, data: Uint8Array,
  expectedSha256?: string | null,
): Promise<{ path: string; sha256: string; bytes: number }> {
  const normalized = validateOutputPath(relativePath);
  if (!(data instanceof Uint8Array)) throw new CoreError('bad-path', 'Output must be bytes');
  if (data.byteLength > MAX_DOCUMENT_WRITE_BYTES) throw new CoreError('file-too-large', 'Output exceeds the 8 MiB write limit');
  if (expectedSha256 != null && !SHA256.test(expectedSha256)) throw new CoreError('bad-path', 'Expected hash must be a lowercase SHA256');
  // Freeze the input while the operation waits for another writer.
  const bytes = Buffer.from(data);
  const { documentFolder } = await loadManifest(root, project, document);
  const key = await fs.realpath(documentFolder);
  return serial(key, async () => {
    let temporary: string | undefined;
    try {
      await loadManifest(root, project, document);
      const file = safeJoin(documentFolder, ...normalized.split('/'));
      await refuseLinks(root, file);
      let existing: Buffer | undefined;
      try { existing = await readBytes(file); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (existing === undefined ? expectedSha256 != null : expectedSha256 == null || sha256(existing) !== expectedSha256) {
        throw new CoreError('file-conflict', 'Read the current file and supply its hash before replacing it');
      }
      const parent = path.dirname(file);
      await fs.mkdir(parent, { recursive: true, mode: 0o700 });
      await refuseLinks(root, file);
      temporary = path.join(parent, `.chatscan-save-${randomUUID()}.tmp`);
      const handle = await fs.open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { await handle.writeFile(bytes); await handle.sync(); }
      finally { await handle.close(); }
      // Revalidate before committing, including external edits made while writing the temp file.
      await refuseLinks(root, file);
      if (existing === undefined) {
        await fs.link(temporary, file); // fails atomically if anyone created the destination
      } else {
        let latest: Buffer;
        try { latest = await readBytes(file); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new CoreError('file-conflict', 'Destination was removed during the save');
          throw error;
        }
        if (sha256(latest) !== expectedSha256) throw new CoreError('file-conflict', 'Destination changed during the save');
        await fs.rename(temporary, file);
      }
      return { path: normalized, sha256: sha256(bytes), bytes: bytes.length };
    } catch (error) { return mapFileError(error); }
    finally { if (temporary !== undefined) await fs.unlink(temporary).catch(() => undefined); }
  });
}
