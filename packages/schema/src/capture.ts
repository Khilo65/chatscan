/**
 * The document manifest: the file `manifest.json` the ChatScan app writes
 * into each document folder, naming the document and listing its pages.
 */
import { z } from 'zod';
import { Id, Sha256Hex } from './common.js';

export const QualityGate = z.enum(['pass', 'warn', 'fail']);
export type QualityGate = z.infer<typeof QualityGate>;

export const PageQuality = z.object({
  blur: z.boolean().optional(),
  glare: z.boolean().optional(),
  lowText: z.boolean().optional(),
  gate: QualityGate,
  /** Absent in legacy manifests; false means no automated quality assessment ran. */
  assessed: z.boolean().optional(),
});
export type PageQuality = z.infer<typeof PageQuality>;

export const CapturedSource = z.object({
  blobHash: Sha256Hex,
  fileName: z.string().regex(/^[a-f0-9]{64}\.(jpg|png|heic|webp|tiff)$/),
  mime: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  orientation: z.number().int().min(1).max(8).optional(),
}).refine((source) => source.fileName.startsWith(source.blobHash + '.'), 'source filename must match its content hash');

/** One captured page as the phone emits it. */
export const CapturedPage = z.object({
  index: z.number().int().min(0),
  blobHash: Sha256Hex,
  mime: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  quality: PageQuality,
  source: CapturedSource.optional(),
});
export type CapturedPage = z.infer<typeof CapturedPage>;

/**
 * The document manifest. `examId` is the document's id — the field keeps its
 * original name so folders written by earlier versions keep parsing; new
 * documents get ids like `doc-001`. Pages carry index / blobHash / mime /
 * dimensions / quality; each image is stored as `pages/<blobHash>.jpg`.
 *
 * The app writes two more fields beside these — `coverPages` (page indices
 * that carry a name or personal details) and `documentType` (the kind the
 * user gave the document). They are additive: parsing accepts them and
 * leaves them out, so each reader decides what to do with them.
 */
export const CaptureManifest = z.object({
  examId: Id,
  captureSessionId: Id,
  pages: z.array(CapturedPage),
});
export type CaptureManifest = z.infer<typeof CaptureManifest>;
