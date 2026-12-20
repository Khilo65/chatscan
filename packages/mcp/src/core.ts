/**
 * @chatscan/mcp core — the transport-agnostic server LOGIC over the synced
 * document folder. Pure, read-only functions; no MCP imports. The MCP wiring
 * lives in server.ts and the stdio bin in stdio.ts.
 *
 * SYNCED-FOLDER LAYOUT (written by the ChatScan app; read here):
 *
 *   <root>/index.json                                   # optional app-written summary
 *   <root>/<project>/<document>/manifest.json           # the document manifest
 *   <root>/<project>/<document>/pages/<blobHash>.jpg    # page images (content-addressed)
 *   <root>/<project>/<document>/brief.md                # optional: the user's notes for their AI
 *
 * manifest.json carries two more fields beside the manifest itself:
 * "coverPages": [<page index>…] — pages with a name or personal details on
 * them; the server refuses to serve them unless the caller passes
 * includeCover: true — and "documentType": "<kind>", the type the user gave
 * the document in the app.
 *
 * Source pages and manifests are read-only. The workspace service uses
 * these path checks for derived files under processing/.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

import { z } from 'zod';
import { CaptureManifest, type CaptureManifest as CaptureManifestT } from '@chatscan/schema';

// ---------------------------------------------------------------------------
// Errors.
// ---------------------------------------------------------------------------

/** Stable error codes the MCP layer maps onto tool errors (`<code>: <message>`). */
export type CoreErrorCode =
  | 'root-missing'
  | 'bad-path'
  | 'not-found'
  | 'manifest-invalid'
  | 'cover-hidden'
  | 'file-conflict'
  | 'file-too-large'
  | 'connection-unavailable'
  | 'internal-error';

export class CoreError extends Error {
  constructor(
    readonly code: CoreErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CoreError';
  }
}

// ---------------------------------------------------------------------------
// Root + path safety.
// ---------------------------------------------------------------------------

/**
 * Resolve the sync-folder root: explicit flag wins over CHATSCAN_ROOT; both
 * absent is a hard error (no default folder — this server never guesses where
 * the documents live).
 */
export function resolveRoot(
  flag?: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const raw = flag ?? env['CHATSCAN_ROOT'];
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new CoreError(
      'root-missing',
      'no sync-folder root given — pass --root <dir> or set CHATSCAN_ROOT',
    );
  }
  return path.resolve(trimmed);
}

/** Reject any project/document name that could escape the root or hide files
 * (empty, path separators, NUL, `.`/`..`, leading dot = hidden). */
function assertSegment(value: string, what: string): string {
  if (value.length === 0) throw new CoreError('bad-path', `${what} must not be empty`);
  if (value.includes('/') || value.includes('\\')) {
    throw new CoreError('bad-path', `${what} must be a single path segment: ${value}`);
  }
  if (value.includes('\0')) throw new CoreError('bad-path', `${what} must not contain NUL`);
  if (value === '.' || value === '..') {
    throw new CoreError('bad-path', `${what} must not be a relative segment: ${value}`);
  }
  if (value.startsWith('.')) {
    throw new CoreError('bad-path', `${what} must not start with a dot: ${value}`);
  }
  return value;
}

/** Root-contained join: every child path must resolve inside the root. */
export function safeJoin(root: string, ...segments: readonly string[]): string {
  const resolved = path.resolve(root, ...segments);
  const normalizedRoot = path.resolve(root);
  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) {
    throw new CoreError('bad-path', `path escapes the sync root: ${segments.join('/')}`);
  }
  return resolved;
}

/**
 * Never follow a symbolic link below the root. The folder's contents arrive
 * from a phone, a cable or a shared folder, and none of them may point this
 * server at a file of someone else's choosing — a linked page would be served
 * as if it were the page. Every part of the path below the root that exists
 * must be a real file or folder; the root itself may be a link — where the
 * user keeps the folder is their business.
 */
export async function refuseLinks(root: string, target: string): Promise<void> {
  let current = path.resolve(root);
  const parts = path.relative(current, target).split(path.sep).filter((part) => part !== '');
  for (const part of parts) {
    if (part === '..') throw new CoreError('bad-path', `path escapes the sync root: ${target}`);
    current = path.join(current, part);
    let stats: import('node:fs').Stats;
    try {
      stats = await fs.lstat(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Nothing there, or a plain file where a folder was expected: the
      // caller's own read reports that in its usual way.
      if (code === 'ENOENT' || code === 'ENOTDIR') return;
      throw error;
    }
    if (stats.isSymbolicLink()) {
      throw new CoreError(
        'bad-path',
        `${part} inside the sync folder is a link, not a real file or folder — links are never followed`,
      );
    }
  }
}

/** readdir with layout errors mapped: the ROOT going missing is a setup error
 * ('root-missing'); a missing project dir is an addressing error ('not-found'). */
async function safeReaddir(dir: string, kind: 'root' | 'project'): Promise<import('node:fs').Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw kind === 'root'
        ? new CoreError('root-missing', `sync folder not found: ${dir}`)
        : new CoreError('not-found', `no project folder at ${dir}`);
    }
    throw new CoreError('internal-error', `cannot read ${dir}: ${String(error)}`);
  }
}

const BLOB_HASH_RE = /^[a-f0-9]{64}$/;

// ---------------------------------------------------------------------------
// Browse: Projects → Documents → Pages.
// ---------------------------------------------------------------------------

// Only manifests establish which documents exist. The app's root index supplies
// labels and ordering, never paths. An older or partially synced folder stays readable.
const syncIndex = z.object({
  syncFormatVersion: z.literal(1),
  projects: z.array(z.object({ id: z.string(), name: z.string(), documents: z.array(z.string()) })),
  names: z.record(z.string()).optional(),
  numbers: z.record(z.number().int().safe().positive()).optional(),
});

async function readIndex(root: string) {
  const file = safeJoin(root, 'index.json');
  try {
    await refuseLinks(root, file);
    if (!(await fs.stat(file)).isFile()) return;
    return syncIndex.parse(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch {
    return undefined;
  }
}

interface DocumentDisplay {
  storageId: string;
  documentNumber?: number;
  displayName?: string;
}

async function projectLabels(root: string, project: string, includeNames: boolean) {
  const index = await readIndex(root);
  const ids = index?.projects.find((item) => item.id === project)?.documents;
  const labels = new Map<string, DocumentDisplay>();
  if (!index || !ids) return labels;
  const used = new Set<number>();
  for (const [position, storageId] of ids.entries()) {
    const title = index.names?.[storageId]?.trim();
    const legacyNumber = title?.match(/^Document ([1-9]\d*)$/)?.[1];
    const documentNumber = index.numbers?.[storageId] ?? (legacyNumber ? Number(legacyNumber) : position + 1);
    // Never resolve an ambiguous number to the first storage folder we find.
    if (!Number.isSafeInteger(documentNumber) || used.has(documentNumber) || labels.has(storageId)) {
      return new Map<string, DocumentDisplay>();
    }
    used.add(documentNumber);
    labels.set(storageId, {
      storageId, documentNumber,
      displayName: includeNames && title ? title : `Document ${documentNumber}`,
    });
  }
  return labels;
}

export async function documentDisplay(root: string, project: string, storageId: string, includeNames = false) {
  return (await projectLabels(root, project, includeNames)).get(storageId) ?? { storageId };
}

export interface ProjectSummary {
  displayName?: string;
  name: string;
  /** Document count (folders holding a manifest.json). */
  documents: number;
}

function isProjectDir(entry: import('node:fs').Dirent): boolean {
  // isDirectory() is false for a link, so a linked folder is never a project
  // or a document.
  return entry.isDirectory() && !entry.name.startsWith('.');
}

/** Direct subdirectories of a project that hold a manifest.json (i.e. documents). */
async function documentDirs(root: string, project: string): Promise<string[]> {
  assertSegment(project, 'project');
  const entries = await safeReaddir(safeJoin(root, project), 'project');
  const names: string[] = [];
  for (const entry of entries) {
    if (!isProjectDir(entry)) continue;
    const manifest = safeJoin(root, project, entry.name, 'manifest.json');
    try {
      await fs.access(manifest);
      names.push(entry.name);
    } catch {
      // A folder without manifest.json is not (yet) a document — skip.
    }
  }
  return names.sort();
}

/** Every project in the sync folder (hidden dirs and non-folders skipped). */
export async function listProjects(root: string, includeNames = false): Promise<ProjectSummary[]> {
  const index = includeNames ? await readIndex(root) : undefined;
  const entries = await safeReaddir(root, 'root');
  const projects: ProjectSummary[] = [];
  for (const entry of entries) {
    if (!isProjectDir(entry)) continue;
    const documents = await documentDirs(root, entry.name);
    if (documents.length > 0) {
      const displayName = index?.projects.find((item) => item.id === entry.name)?.name;
      projects.push({ name: entry.name, documents: documents.length, ...(displayName ? { displayName } : {}) });
    }
  }
  return projects.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export interface DocumentSummary extends DocumentDisplay {
  name: string;
  /** The document's id — the manifest field is named `examId`. */
  examId: string;
  /**
   * The type the user gave the document in the app (exam, essay, notes, …) as
   * the manifest's additive `documentType`; null when the manifest has none.
   * Passed through as written — the app owns the list.
   */
  documentType: string | null;
  /** Completion time recorded by the scanner, when supplied. */
  finishedAt?: string;
  pageCount: number;
  /** Page indices the manifest marks as cover pages (hidden by default). */
  coverPages: number[];
  /** True when a brief.md sits beside the manifest. */
  hasBrief: boolean;
}

export interface LoadedManifest {
  /** The document manifest (parsed against the schema). */
  manifest: CaptureManifestT;
  /** The additive cover marker ([] when unmarked). */
  coverPages: number[];
  /** The additive document type; null when the manifest has none. */
  documentType: string | null;
  finishedAt?: string;
  /** Verified directory for the pages and any user-created transcript. */
  documentFolder: string;
}

/**
 * Read + validate one document's manifest. `coverPages` is the additive
 * cover marker: an optional array of page indices; anything else (or an index
 * without a page) is a layout-contract violation. `documentType` is the
 * additive type marker: absent, or a non-empty string.
 */
export async function loadManifest(
  root: string,
  project: string,
  document: string,
): Promise<LoadedManifest> {
  assertSegment(project, 'project');
  assertSegment(document, 'document');
  const file = safeJoin(root, project, document, 'manifest.json');
  await refuseLinks(root, file);
  let rawText: string;
  try {
    rawText = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new CoreError('not-found', `no document "${document}" in project "${project}"`);
    }
    throw new CoreError('manifest-invalid', `cannot read ${file}: ${String(error)}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    throw new CoreError('manifest-invalid', `manifest.json is not valid JSON: ${file}`);
  }
  const parsed = CaptureManifest.safeParse(raw);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join('; ');
    throw new CoreError('manifest-invalid', `manifest.json is not a valid document manifest: ${message}`);
  }
  const finishedAt = (raw as Record<string, unknown>)['finishedAt'];
  return {
    manifest: parsed.data,
    coverPages: readCoverPages(raw, parsed.data),
    documentType: readDocumentType(raw),
    ...(typeof finishedAt === 'string' && Number.isFinite(Date.parse(finishedAt)) ? { finishedAt } : {}),
    documentFolder: path.dirname(file),
  };
}

function readDocumentType(raw: unknown): string | null {
  const value = (raw as Record<string, unknown>)['documentType'];
  if (value === undefined) return null;
  if (typeof value !== 'string' || value.length === 0) {
    throw new CoreError('manifest-invalid', 'documentType must be a non-empty string');
  }
  return value;
}

function readCoverPages(raw: unknown, manifest: CaptureManifestT): number[] {
  const value = (raw as Record<string, unknown>)['coverPages'];
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new CoreError('manifest-invalid', 'coverPages must be an array of page indices');
  }
  const indices: number[] = [];
  for (const entry of value) {
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0) {
      throw new CoreError('manifest-invalid', `coverPages entries must be non-negative integers: ${String(entry)}`);
    }
    if (!manifest.pages.some((page) => page.index === entry)) {
      throw new CoreError('manifest-invalid', `coverPages names unknown page index ${entry}`);
    }
    indices.push(entry);
  }
  return indices.sort((a, b) => a - b);
}

/** Numbered documents in project order, then any unsynced labels in storage id order. */
export async function listDocuments(root: string, project: string, includeNames = false): Promise<DocumentSummary[]> {
  const names = await documentDirs(root, project);
  const labels = await projectLabels(root, project, includeNames);
  const documents: DocumentSummary[] = [];
  for (const name of names) {
    const { manifest, coverPages, documentType, finishedAt } = await loadManifest(root, project, name);
    const briefFile = briefPath(root, project, name);
    documents.push({
      name,
      ...(labels.get(name) ?? { storageId: name }),
      examId: manifest.examId,
      documentType,
      ...(finishedAt !== undefined ? { finishedAt } : {}),
      pageCount: manifest.pages.length,
      coverPages,
      hasBrief: await fs.access(briefFile).then(
        () => true,
        () => false,
      ),
    });
  }
  return documents.sort((a, b) => (a.documentNumber ?? Infinity) - (b.documentNumber ?? Infinity));
}

// ---------------------------------------------------------------------------
// Page images (per-call data minimization: only the requested page).
// ---------------------------------------------------------------------------

export interface PageImage {
  index: number;
  blobHash: string;
  mimeType: string;
  data: Uint8Array;
}

/**
 * Read one page image by manifest index. Cover-marked pages are refused with
 * a clear message unless `includeCover` is true.
 */
export async function readPageImage(
  root: string,
  project: string,
  document: string,
  index: number,
  opts: { includeCover?: boolean } = {},
): Promise<PageImage> {
  if (!Number.isInteger(index) || index < 0) {
    throw new CoreError('not-found', `page index must be a non-negative integer, got ${index}`);
  }
  const { manifest, coverPages } = await loadManifest(root, project, document);
  const page = manifest.pages.find((candidate) => candidate.index === index);
  if (!page) {
    throw new CoreError(
      'not-found',
      `no page with index ${index} in ${project}/${document} (${manifest.pages.length} pages)`,
    );
  }
  if (coverPages.includes(index) && opts.includeCover !== true) {
    throw new CoreError(
      'cover-hidden',
      `page ${index} of ${project}/${document} is marked as a cover page in the manifest — ` +
        'cover pages often carry a name or personal details, and are hidden by default. ' +
        'Call again with includeCover: true only if the user explicitly asked to view the cover.',
    );
  }
  if (!BLOB_HASH_RE.test(page.blobHash)) {
    throw new CoreError('manifest-invalid', `page ${index} blobHash is not sha256 hex`);
  }
  const file = safeJoin(root, project, document, 'pages', `${page.blobHash}.jpg`);
  await refuseLinks(root, file);
  let data: Buffer;
  try {
    data = await fs.readFile(file);
  } catch {
    throw new CoreError(
      'not-found',
      `page image missing on disk: ${project}/${document}/pages/${page.blobHash}.jpg. ` +
        'If the scan is in iCloud, wait for its pages to finish syncing to this Mac and retry.',
    );
  }
  return { index, blobHash: page.blobHash, mimeType: page.mime, data: new Uint8Array(data) };
}

// ---------------------------------------------------------------------------
// Per-document brief (optional).
// ---------------------------------------------------------------------------

function briefPath(root: string, project: string, document: string): string {
  return safeJoin(root, project, document, 'brief.md');
}

/** The document's brief.md text, or null when the document has none. */
export async function readBrief(
  root: string,
  project: string,
  document: string,
): Promise<string | null> {
  assertSegment(document, 'document');
  const file = briefPath(root, project, document);
  await refuseLinks(root, file);
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}
