/**
 * SIMULATOR DEMO SEED — SYNTHETIC DATA ONLY.
 *
 * Seeds pages through the REAL capture path (downscale → EXIF-strip
 * re-encode → enhancement → sha256 content address →
 * documents/pages/) using committed synthetic placeholder images
 * (assets/synthetic/page-N.png: procedurally generated color-band PNGs —
 * nothing from a real document).
 *
 * `buildSyntheticPages(n)` produces n pages by cycling the four
 * assets — the camera's simulator/test capture path (the iOS simulator has
 * no camera; docs/design/capture-flow.md §6). Seeded pages are
 * indistinguishable from camera captures in storage and manifests.
 */
import { Asset } from 'expo-asset';
import { processCapture } from './images';
import type { StoredPage } from '../types';

import page1 from '../../assets/synthetic/page-1.png';
import page2 from '../../assets/synthetic/page-2.png';
import page3 from '../../assets/synthetic/page-3.png';
import page4 from '../../assets/synthetic/page-4.png';

const SYNTHETIC_PAGE_MODULES = [page1, page2, page3, page4];

/** Source dimensions of the generated assets/synthetic/*.png files. */
const SYNTHETIC_DIMS = { width: 800, height: 1000 };

export async function buildSyntheticPages(count = SYNTHETIC_PAGE_MODULES.length): Promise<StoredPage[]> {
  const pages: StoredPage[] = [];
  for (let i = 0; i < count; i += 1) {
    const module = SYNTHETIC_PAGE_MODULES[i % SYNTHETIC_PAGE_MODULES.length];
    const asset = Asset.fromModule(module);
    await asset.downloadAsync();
    const uri = asset.localUri ?? asset.uri;
    pages.push(await processCapture({ uri, ...SYNTHETIC_DIMS }));
  }
  return pages;
}
