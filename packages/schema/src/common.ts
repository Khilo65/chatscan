/** Shared scalar primitives. */
import { z } from 'zod';

/** Opaque identifier (format is the storage layer's business; never empty). */
export const Id = z.string().min(1);
export type Id = z.infer<typeof Id>;

/** Lowercase sha256 hex — the content address of a page image. */
export const Sha256Hex = z.string().regex(/^[a-f0-9]{64}$/, 'must be lowercase sha256 hex');
export type Sha256Hex = z.infer<typeof Sha256Hex>;

/** ISO-8601 UTC timestamp. */
export const IsoDateTime = z.string().datetime();
export type IsoDateTime = z.infer<typeof IsoDateTime>;
