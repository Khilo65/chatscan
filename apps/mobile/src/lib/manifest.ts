/**
 * Manifest builder: turns one finished document into the exact
 * CaptureManifest shape from packages/schema. `document.id` becomes the
 * manifest's `examId`; the display name never enters the manifest.
 */
import type { CaptureManifest } from '@chatscan/schema';
import type { CaptureSession, DocumentType, StoredDocument, StoredPage } from '../types';

/**
 * Build the capture manifest for one document. Page `index` is the
 * position within the document. `quality.gate` is hard-wired to 'pass' for
 * the app: blur/glare/low-text analysis is not run yet, so the other quality
 * flags are left out.
 */
export function buildDocumentManifest(
  document: StoredDocument,
  documentPages: StoredPage[],
  captureSession: CaptureSession,
): CaptureManifest {
  return {
    // The manifest field is named examId whatever the document is; its value
    // is the document's id.
    examId: document.id,
    captureSessionId: captureSession.id,
    pages: documentPages.map((page, index) => ({
      index,
      blobHash: page.blobHash,
      mime: page.mime,
      width: page.width,
      height: page.height,
      quality: { gate: 'pass', ...(page.source ? { assessed: false } : {}) },
      ...(page.source ? { source: { blobHash: page.source.blobHash, fileName: page.source.fileName, mime: page.source.mime,
        width: page.source.width, height: page.source.height, ...(page.source.orientation ? { orientation: page.source.orientation } : {}) } } : {}),
    })),
  };
}

/**
 * The manifest as it is written to disk (synced folder, manifest dump): the
 * manifest plus the additive fields the plugin reads. `coverPages` — the
 * positions of the pages marked as covers — is present only when some page
 * is marked, so an unmarked document's manifest is exactly the manifest; the
 * plugin refuses to serve those pages unless the caller opts in.
 * `documentType` — the kind the user gave the document — is present only when
 * there is one.
 */
export function syncedManifest(
  document: StoredDocument,
  documentPages: StoredPage[],
  captureSession: CaptureSession,
): CaptureManifest & { coverPages?: number[]; documentType?: DocumentType; finishedAt?: string } {
  const manifest = buildDocumentManifest(document, documentPages, captureSession);
  const coverPages = coverPageIndices(document, documentPages);
  return {
    ...manifest,
    ...(document.finishedAt !== undefined ? { finishedAt: document.finishedAt } : {}),
    ...(coverPages.length > 0 ? { coverPages } : {}),
    ...(document.type !== undefined ? { documentType: document.type } : {}),
  };
}

/** Where the document's marked pages sit now (their manifest indices). */
export function coverPageIndices(document: StoredDocument, documentPages: StoredPage[]): number[] {
  const marked = new Set(document.coverPageIds ?? []);
  return documentPages.flatMap((page, index) => (marked.has(page.blobHash) ? [index] : []));
}
