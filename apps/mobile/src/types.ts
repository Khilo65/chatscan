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

/** Legacy labels retained on saved documents and in their manifests. */
export const DOCUMENT_TYPES = [
  'general',
  'archival',
  'notes',
  'form',
  'paperwork',
  'exam',
  'essay',
  'assignment',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/**
 * One processed page held on-device. Mirrors the manifest's `CapturedPage`
 * (packages/schema/src/capture.ts) plus app-local fields — content-addressed,
 * deduped by construction.
 */
export interface StoredPage {
  /** sha256 (lowercase hex) of the page JPEG bytes referenced by the manifest. */
  blobHash: string;
  mime: string;
  width: number;
  height: number;
  /** file:// URI of the app-private JPEG. */
  localUri: string;
  /** ISO-8601 capture/processing time. */
  addedAt: string;
  /**
   * Retained color JPEG for a page that also has an enhanced copy. Some older
   * drafts point here even when the primary JPEG is already the original.
   */
  original?: StoredPageOriginal;
  /** Byte-exact captured/imported source; compatible JPEG may be a separate working view. */
  source?: StoredPageSource;
}

export interface StoredPageSource {
  blobHash: string;
  fileName: string;
  mime: string;
  width: number;
  height: number;
  orientation?: number;
  localUri: string;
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
   * The label saved by older versions, if present.
   */
  type?: DocumentType;
}

/** One open capture session, minimal for the app. */
export interface CaptureSession {
  id: string;
  startedAt: string;
}
