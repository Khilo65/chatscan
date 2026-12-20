/**
 * Synced folder (the app → Mac bridge): mirror finished documents into
 * <Documents>/ChatScan/ in the layout the ChatScan plugin reads. The layout
 * is defined in packages/mcp/README.md, "Synced-folder layout":
 *
 *   ChatScan/index.json                                # advisory — display names
 *   ChatScan/<project id>/<document id>/manifest.json  # the document manifest
 *   ChatScan/<project id>/<document id>/pages/<blobHash>.jpg
 *
 * Why: the user's own AI agent browses that folder on the Mac, where it
 * arrives through the Files app / iCloud (not this module's concern).
 *
 * WHAT: finished documents with at least one page — the gallery's rule minus
 * the drafts (a draft's manifest would change with every capture). A project
 * without such a document gets no folder. WHEN: after each persisted store
 * change, once the store is hydrated (store.tsx). Unchanged content is never
 * rewritten, so an unchanged store costs no writes.
 *
 * FOLDER NAMES ARE IDS (`project-001`, `doc-001`; older documents keep their
 * `exam-001`), never display names: whatever the
 * user's AI keeps beside a document is keyed by its folder, so a folder must
 * survive a rename. Display names live in index.json only.
 *
 * The mirror owns index.json, manifest.json, its hidden ownership receipts and
 * content-addressed pages/originals. Other hidden entries belong to other tools; it
 * never touches brief.md or any other file it did not write, and never writes
 * outside ChatScan/. A folder the store no longer mirrors therefore loses
 * only its mirror-owned files and is removed only when nothing else remains.
 *
 * THE FOLDER BELONGS TO ONE SAVED LIBRARY. The first pass records the store's
 * id in the hidden `.store-id` — but only into a folder that holds no
 * documents yet. A folder that already holds documents it never claimed, or
 * whose `.store-id` names another store — one that lost its saved data, or
 * was restored onto a phone that kept the folder — is not this store's, and
 * it is left exactly as it is: its documents may be the only copy left, so
 * nothing there is pruned, written or indexed.
 *
 * Failures never reach the app: mirrorSyncFolder rejects with everything that
 * went wrong and the caller logs it.
 */
import * as Crypto from 'expo-crypto';
import { CaptureManifest } from '@chatscan/schema';
import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import type { CaptureSession, StoredDocument, StoredPage, StoredProject } from '../types';
import { documentNumber } from './documentNumbers';
import { syncedManifest } from './manifest';

const SYNC_FOLDER_NAME = 'ChatScan';
/** Hidden, at the root: the id of the saved library that owns this folder. */
const STORE_ID_NAME = '.store-id';
const SYNC_FORMAT_VERSION = 1;
const GENERATED_BY = 'chatscan-ios';

/** The slice of the capture store the mirror reads. */
export interface MirrorState {
  storeId: string;
  projects: StoredProject[];
  documents: StoredDocument[];
  pages: Record<string, StoredPage>;
  session: CaptureSession;
}

interface MirroredDocument {
  document: StoredDocument;
  pages: StoredPage[];
}

interface MirroredProject {
  project: StoredProject;
  documents: MirroredDocument[];
}

interface SyncIndexProject {
  id: string;
  name: string;
  documents: string[];
}

/** index.json — advisory only: the file tree establishes membership and this file supplies display labels. */
interface SyncIndex {
  syncFormatVersion: number;
  generatedBy: string;
  projects: SyncIndexProject[];
  names: Record<string, string>;
  numbers: Record<string, number>;
}

interface ProjectMirror {
  failures: string[];
  /** Folder names to keep while pruning, as `folderKey` spells them. */
  kept: Set<string>;
  index: SyncIndexProject;
  names: Record<string, string>;
  numbers: Record<string, number>;
}

let chain: Promise<void> = Promise.resolve();
export type ICloudSyncStatus = 'syncing' | 'waiting' | 'exported' | 'partial' | 'unavailable' | 'failed' | 'conflict';

interface MirrorRequest {
  state: MirrorState;
  syncToICloud: boolean;
  reportICloudStatus: (status: ICloudSyncStatus) => void;
}

const iCloud = requireOptionalNativeModule<{
  exportLibrary(storeId: string): Promise<'waiting' | 'exported' | 'unavailable' | 'conflict'>;
}>('ChatScanICloud');

let latest: MirrorRequest | null = null;

function iCloudStillEnabled(): boolean {
  return latest?.syncToICloud !== false;
}

/**
 * Make the synced folder equal to `state`. Passes are serialised: requests
 * arriving mid-pass coalesce into at most one more pass, over the latest
 * state. The promise rejects when a pass falls short — the caller logs it;
 * nothing in the app waits on the mirror.
 */
export function mirrorSyncFolder(request: MirrorRequest): Promise<void> {
  latest = request;
  const pass = chain.then(async () => {
    if (!latest) return;
    const requested = latest;
    latest = null;
    let failures: string[];
    try {
      failures = await reconcile(requested.state);
      if (requested.syncToICloud && iCloudStillEnabled()) {
        requested.reportICloudStatus('syncing');
        const status = iCloud ? await iCloud.exportLibrary(requested.state.storeId) : 'unavailable';
        if (failures.length > 0 && status !== 'unavailable') {
          requested.reportICloudStatus(status === 'conflict' || failures.some((failure) => failure.includes('manifest was edited outside')) ? 'conflict' : status === 'exported' ? 'partial' : 'failed');
        } else {
          requested.reportICloudStatus(status);
        }
      }
    } catch (error) {
      if (requested.syncToICloud) requested.reportICloudStatus('failed');
      throw error;
    }
    if (failures.length > 0) {
      const lines = failures.map((failure) => `  - ${failure}`).join('\n');
      throw new Error(`synced folder not fully mirrored:\n${lines}`);
    }
  });
  chain = pass.catch(() => undefined);
  return pass;
}

/**
 * The finished documents with at least one page, per project, in project number order —
 * the gallery's `countedDocuments` rule minus the drafts. A project without
 * any is left out, so it gets no folder.
 */
function mirroredProjects(state: MirrorState): MirroredProject[] {
  const projects: MirroredProject[] = [];
  for (const project of state.projects) {
    const documents: MirroredDocument[] = [];
    for (const document of state.documents) {
      if (document.projectId !== project.id || document.status !== 'finished') continue;
      const pages = document.pageIds
        .map((blobHash) => state.pages[blobHash])
        .filter((page): page is StoredPage => page !== undefined);
      if (pages.length > 0) documents.push({ document, pages });
    }
    documents.sort((a, b) => documentNumber(a.document) - documentNumber(b.document));
    if (documents.length > 0) projects.push({ project, documents });
  }
  return projects;
}

/**
 * APFS is case-insensitive: a folder renamed in the Files app is still the
 * same folder.
 */
function folderKey(name: string): string {
  return name.toLowerCase();
}

/**
 * The rules the server holds a folder name to (packages/mcp/src/core.ts
 * `assertSegment`). An id that fails them is never used as a path here.
 */
function isSegment(value: string): boolean {
  return (
    value.length > 0 &&
    !value.startsWith('.') &&
    !value.includes('/') &&
    !value.includes('\\') &&
    !value.includes('\0')
  );
}

/** Dot entries are not the app's (another tool's, or the system's .DS_Store). */
function isHidden(entry: Directory | File): boolean {
  return entry.name.startsWith('.');
}

function isPageFile(entry: Directory | File): entry is File {
  return entry instanceof File && !isHidden(entry) && /^[a-f0-9]{64}\.jpg$/.test(entry.name);
}

function isDocumentFolder(dir: Directory): boolean {
  return new File(dir, 'manifest.json').exists;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * One unit of work never stops the others: what failed is reported together.
 * Resolves false when it failed.
 */
async function step(
  failures: string[],
  label: string,
  work: () => void | Promise<void>,
): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (err) {
    failures.push(`${label}: ${describe(err)}`);
    return false;
  }
}

/** No write for unchanged content, so an unchanged store leaves the folder alone. */
async function writeIfChanged(file: File, text: string): Promise<void> {
  if (!file.exists || (await file.text()) !== text) await file.write(text);
}

/**
 * Whether the store may write into this folder (see the header). The first
 * pass claims the folder with the store's id — but never one that already
 * holds documents: unclaimed documents are another library's, and a new
 * library reuses the same folder names (project-001/exam-001), so claiming
 * would overwrite them.
 */
async function isOwnFolder(root: Directory, storeId: string): Promise<boolean> {
  const marker = new File(root, STORE_ID_NAME);
  if (marker.exists) return (await marker.text()).trim() === storeId;
  if (holdsDocuments(root)) return false;
  await marker.write(storeId);
  return true;
}

/** Whether any project folder holds a document (a folder with a manifest). */
function holdsDocuments(root: Directory): boolean {
  for (const project of root.list()) {
    if (!(project instanceof Directory) || isHidden(project)) continue;
    for (const entry of project.list()) {
      if (entry instanceof Directory && !isHidden(entry) && isDocumentFolder(entry)) return true;
    }
  }
  return false;
}

async function reconcile(state: MirrorState): Promise<string[]> {
  const projects = mirroredProjects(state);
  const root = new Directory(Paths.document, SYNC_FOLDER_NAME);
  // A fresh install has nothing to mirror and nothing of ours to prune: leave
  // no empty folder in the Files app.
  if (!root.exists) {
    if (projects.length === 0) return [];
    root.create({ intermediates: true, idempotent: true });
  }
  if (!(await isOwnFolder(root, state.storeId))) {
    throw new Error('the synced folder belongs to another library (its .store-id differs) — left untouched');
  }

  const index: SyncIndex = {
    syncFormatVersion: SYNC_FORMAT_VERSION,
    generatedBy: GENERATED_BY,
    projects: [],
    names: {},
    numbers: {},
  };
  const kept = new Map<string, ReadonlySet<string>>();
  const failures: string[] = [];
  for (const mirrored of projects) {
    const result = await mirrorProject(root, mirrored, state.session);
    failures.push(...result.failures);
    // A project whose id cannot be a folder name has no folder to protect:
    // prune reads it as a project without mirrored documents.
    if (isSegment(mirrored.project.id)) kept.set(folderKey(mirrored.project.id), result.kept);
    if (result.index.documents.length > 0) {
      index.projects.push(result.index);
      Object.assign(index.names, result.names);
      Object.assign(index.numbers, result.numbers);
    }
  }
  await step(failures, 'prune', () => prune(root, kept));
  // Publish the successfully mirrored documents. A failed index write would
  // leave the native exporter reading a stale list, so let that error stop it.
  await writeIfChanged(new File(root, 'index.json'), serialize(index));
  return failures;
}

function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function mirrorProject(
  root: Directory,
  mirrored: MirroredProject,
  session: CaptureSession,
): Promise<ProjectMirror> {
  const { project, documents } = mirrored;
  const result: ProjectMirror = {
    failures: [],
    kept: new Set(),
    index: { id: project.id, name: project.name, documents: [] },
    names: {},
    numbers: {},
  };
  if (!isSegment(project.id)) {
    result.failures.push(`${project.id}: not usable as a folder name`);
    return result;
  }
  const projectDir = new Directory(root, project.id);
  await step(result.failures, project.id, () =>
    projectDir.create({ intermediates: true, idempotent: true }),
  );
  for (const mirroredDocument of documents) {
    const { document } = mirroredDocument;
    const label = `${project.id}/${document.id}`;
    if (!isSegment(document.id)) {
      result.failures.push(`${label}: not usable as a folder name`);
      continue;
    }
    // Kept before the attempt: a document that fails this pass is still the
    // store's and must not be pruned as stale.
    result.kept.add(folderKey(document.id));
    const mirroredNow = await step(result.failures, label, () =>
      mirrorDocument(projectDir, mirroredDocument, session),
    );
    // Keep a preserved prior manifest discoverable when this pass reports a conflict.
    if (mirroredNow || new File(projectDir, document.id, 'manifest.json').exists) {
      result.index.documents.push(document.id);
      result.names[document.id] = document.name;
      result.numbers[document.id] = documentNumber(document);
    }
  }
  return result;
}

/**
 * Bring one document folder up to date. Every page source is checked before
 * the folder is touched, so a document that cannot be mirrored leaves no
 * stub; pages are copied before the manifest is written: a folder only
 * announces itself as a document (through its manifest.json) once its pages
 * are in place.
 */
async function mirrorDocument(
  projectDir: Directory,
  mirrored: MirroredDocument,
  session: CaptureSession,
): Promise<void> {
  const manifest = syncedManifest(mirrored.document, mirrored.pages, session);
  // The manifest parse is also the gate on the file names taken from the store: the
  // server refuses a document whose manifest fails it, and a blobHash becomes
  // a path segment.
  const parsed = CaptureManifest.safeParse(manifest);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => issue.message).join('; ');
    throw new Error(`manifest is not C1-valid: ${issues}`);
  }

  const dir = new Directory(projectDir, mirrored.document.id);
  const originalsDir = new Directory(dir, 'originals');
  const pagesDir = new Directory(dir, 'pages');
  const pageFiles = new Set<string>();
  const copies: Array<{ source: File; target: File; stale: boolean }> = [];
  for (const page of mirrored.pages) {
    const source = new File(page.localUri);
    const target = new File(pagesDir, `${page.blobHash}.jpg`);
    if (!source.exists) throw new Error(`page file missing on disk: ${page.localUri}`);
    pageFiles.add(target.name);
    copies.push({ source, target, stale: !target.exists || target.size !== source.size });
    if (page.source) {
      const original = new File(page.source.localUri);
      if (!original.exists) throw new Error('retained source file is missing');
      const retained = new File(originalsDir, page.source.fileName);
      copies.push({ source: original, target: retained, stale: !retained.exists || retained.size !== original.size });
    }
  }

  dir.create({ intermediates: true, idempotent: true });
  pagesDir.create({ intermediates: true, idempotent: true });
  originalsDir.create({ intermediates: true, idempotent: true });
  for (const { source, target, stale } of copies) {
    if (stale) await source.copy(target, { overwrite: true });
  }

  await writeOwnedManifest(dir, serialize(manifest));
  deletePageFiles(pagesDir, pageFiles);
}

/** Preserve externally edited manifests, with the pending phone version beside them. */
async function writeOwnedManifest(dir: Directory, content: string): Promise<void> {
  const file = new File(dir, 'manifest.json');
  const receipt = new File(dir, '.phone-manifest.sha256');
  const digest = async (value: string): Promise<string> => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value);
  const hash = await digest(content);
  if (file.exists) {
    const old = await file.text();
    const expected = receipt.exists ? (await receipt.text()).trim() : null;
    if (old !== content && (expected === null || expected !== await digest(old))) {
      const conflicts = new Directory(dir, 'sync-conflicts');
      conflicts.create({ intermediates: true, idempotent: true });
      await writeIfChanged(new File(conflicts, `phone-${hash}.json`), content);
      throw new Error('document manifest was edited outside the app; both versions retained in sync-conflicts');
    }
  }
  await writeIfChanged(file, content);
  await writeIfChanged(receipt, hash);
}

/** Delete the page files of `pagesDir` that `keep` does not name. */
function deletePageFiles(pagesDir: Directory, keep: ReadonlySet<string>): void {
  if (!pagesDir.exists) return;
  for (const entry of pagesDir.list()) {
    if (isPageFile(entry) && !keep.has(entry.name)) entry.delete();
  }
}

/** Remove a folder only when it is empty — never recursively. */
function deleteIfEmpty(dir: Directory): void {
  if (dir.exists && dir.list().length === 0) dir.delete();
}

/** Withdraw a document: remove what the mirror wrote there and nothing else. */
async function forgetDocument(dir: Directory): Promise<void> {
  const manifest = new File(dir, 'manifest.json');
  const receipt = new File(dir, '.phone-manifest.sha256');
  // An unclaimed or externally modified manifest is no longer ours to withdraw.
  if (!receipt.exists || !manifest.exists) return;
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, await manifest.text());
  if ((await receipt.text()).trim() !== digest) return;
  const pagesDir = new Directory(dir, 'pages');
  deletePageFiles(pagesDir, new Set());
  deleteIfEmpty(pagesDir);
  manifest.delete();
  receipt.delete();
  deleteIfEmpty(dir);
}

/**
 * Withdraw what the store no longer mirrors — a document folder the project
 * no longer has, a project folder without a mirrored document. Every delete
 * names one mirror-owned file, so hidden entries, brief.md and anything else
 * the user put there survive and keep their folder; only empty folders go.
 */
async function prune(root: Directory, kept: ReadonlyMap<string, ReadonlySet<string>>): Promise<void> {
  for (const project of root.list()) {
    if (!(project instanceof Directory) || isHidden(project)) continue;
    const documents = kept.get(folderKey(project.name));
    for (const entry of project.list()) {
      if (!(entry instanceof Directory) || isHidden(entry)) continue;
      if (isDocumentFolder(entry)) {
        if (!documents?.has(folderKey(entry.name))) await forgetDocument(entry);
      } else if (!documents) {
        deleteIfEmpty(entry);
      }
    }
    if (!documents) deleteIfEmpty(project);
  }
}
