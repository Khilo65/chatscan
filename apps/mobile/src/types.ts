/**
 * App-local types for the capture app (docs/design/capture-flow.md).
 *
 * The manifest shapes come from packages/schema — the one definition the app
 * and the plugin share. These interfaces add only app-local bookkeeping (where
 * the processed JPEG lives and how the UI groups pages).
 *
 * Project → Document → Page. A document's `id` IS its storage id — the
 * manifest field named `examId` (`doc-00N` for documents made by this
 * version, `exam-00N` for older ones) — the user-facing `name` ("Document 3")
 * is display-only and renameable; the id never changes.
 */
import type { CaptureManifest } from '@chatscan/schema';

export type { CaptureManifest };

/**
 * The broad kinds of document a user can give. A project has a default
 * its new documents start with; any document's can be changed. It travels in
 * the manifest as the additive `documentType`, so the user's AI knows what it
 * is reading.
 */
export const DOCUMENT_TYPES = ['exam', 'essay', 'assignment', 'notes', 'form', 'paperwork'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/**
 * One processed page held on-device. Mirrors the manifest's `CapturedPage`
 * (packages/schema/src/capture.ts) plus app-local fields — content-addressed,
 * deduped by construction.
 */
export interface StoredPage {
  /**
   * sha256 (lowercase hex) of the ENHANCED JPEG bytes — the manifest's
   * content address. The manifest references the enhanced variant.
   */
  blobHash: string;
  mime: string;
  width: number;
  height: number;
  /** file:// URI of the app-private copy (documents/pages/<blobHash>.jpg). */
  localUri: string;
  /** ISO-8601 capture/processing time. */
  addedAt: string;
  /**
   * The retained untouched capture: same downscale + EXIF strip,
   * NO enhancement — documents/pages/originals/<blobHash>.jpg. Optional
   * because pages stored by earlier versions (and the enhancement-failure fallback)
   * have no separate original.
   */
  original?: StoredPageOriginal;
}

/** App-local pointer to the retained original of a StoredPage (not in the manifest). */
export interface StoredPageOriginal {
  blobHash: string;
  localUri: string;
}

/**
 * A user-facing grouping: "Thesis notes", "Renovation paperwork", … Pure UI
 * vocabulary (Project/Document/Page) over the storage layer.
 */
export interface StoredProject {
  /** Storage id, e.g. "project-001" — internal, never user-facing. */
  id: string;
  name: string;
  createdAt: string;
  /** Document ids in the order the user cares about (oldest first). */
  documentIds: string[];
  /**
   * The type the project's NEW documents start with; absent when the
   * user gave none. Changing it never touches documents that already have
   * pages.
   */
  documentType?: DocumentType;
}

/**
 * Pages grouped into one document, in capture order (pageIds index = page
 * index in the manifest). Status:
 *   • draft    — the in-progress document the camera is filling (at most one
 *                active at a time, tracked by the store's activeDocumentId).
 *   • finished — committed via the camera's Finish flow (or migrated).
 * "Scan more pages" flips a finished document back to draft and re-activates
 * it; the manifest is always built from current page state.
 */
export interface StoredDocument {
  /**
   * Storage id — the manifest's `examId`. `doc-00N` for documents made by
   * this version, `exam-00N` before; it never changes.
   */
  id: string;
  /** Display name ("Document 3"), auto-assigned; renameable in detail only. */
  name: string;
  projectId: string;
  status: 'draft' | 'finished';
  createdAt: string;
  finishedAt?: string;
  /** Page blob hashes in order. */
  pageIds: string[];
  /**
   * Blob hashes of the pages marked as covers — pages carrying a name
   * or ID, which the user's AI skips unless told otherwise. Hashes rather
   * than positions, so reordering keeps the right pages marked and a removed
   * page drops out by itself. Absent on documents stored by earlier versions.
   */
  coverPageIds?: string[];
  /**
   * The document's type — the project's default when it was created,
   * changeable on the document. Absent when it has none.
   */
  type?: DocumentType;
}

/** One open capture session, minimal for the app. */
export interface CaptureSession {
  id: string;
  startedAt: string;
}
