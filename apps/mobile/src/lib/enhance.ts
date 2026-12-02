/**
 * On-device enhancement chain: the automatic pass applied to
 * EVERY captured page at capture time — "make handwriting as legible as
 * possible for the model, automatically, on the phone" — while staying
 * CONSERVATIVE: pencil strokes must survive, so there is no binarization or
 * thresholding anywhere in this file. Every op is a continuous, clamped map.
 *
 * Why a pure-JS pixel pass: expo-image-manipulator (58.x) has resize/rotate/
 * flip/crop/extend only — no color/contrast ops. Its ImageRef exposes no
 * pixel buffer either. So we decode the downscaled JPEG with jpeg-js (pure
 * JS, zero native code → runs in Expo Go and in Node) and run the chain over
 * the RGBA Uint8Array. At ≤1600px longest edge (~2 MP) this is a few hundred
 * ms for one page — acceptable at capture time (the smallest mechanism
 * that works).
 *
 * Chain, in order (each step's parameters are clamped so it can never crush
 * the image — over-processing is the worse failure):
 *
 *   1. Flat-field normalization with asymmetric local contrast — the
 *      CLAHE-style core. A heavily downsampled + blurred copy of the page
 *      estimates the local paper illumination field (per channel); every
 *      pixel is re-anchored to a NEUTRAL global paper level with its
 *      deviation from the local field amplified 1.35× when darker (ink,
 *      pencil) and compressed 1/1.35× when brighter (glare, specular
 *      highlight):
 *
 *          out = paperLevel + (in − localField) × 1.35   (ink side)
 *              = paperLevel + (in − localField) ÷ 1.35   (glare side)
 *
 *      In one op this (a) removes color casts — the anchor is the LUMA of
 *      the mean field, so warm/gray paper reads neutral (white-point
 *      normalization), (b) flattens uneven illumination and shadows, (c)
 *      shrinks glare patches and their halos instead of letting them pin the
 *      page, and (d) boosts ink-vs-paper separation wherever the photo
 *      washed it out — including ink under glare halos. Deviations stay
 *      continuous: nothing thresholds.
 *
 *   2. Paper-anchored contrast stretch — maps the 98.5th-percentile luma
 *      (the paper ceiling, robust to sparse ink: on an exam page ink covers
 *      only a few percent of pixels, so a low-percentile "ink floor" anchor
 *      would land INSIDE the paper and crush the page — measured, not
 *      guessed) to ~242 with the black point anchored at a fixed 24:
 *
 *          out = (in − 24) × slope + 16,  slope = 226 / (p98.5 − 24) ≤ 1.6
 *
 *      slope ≥ 1 always (it can only brighten, never darken mid-tones), it
 *      is skipped when the paper ceiling is already ≥ 248, and the floor of
 *      24 means genuine pencil is never subtracted into black.
 *
 *   3. Mild sharpening — 3×3 box unsharp mask, amount 0.35. Crispens stroke
 *      edges; radius 1 at ≤1600px is deliberately gentle (no halos).
 *
 * The ORIGINAL (downscaled, EXIF-stripped, un-enhanced) bytes are retained
 * alongside this variant by the caller (src/lib/images.ts); the enhancement
 * is previewable/reversible at review.
 */
import { decodeJpeg, encodeJpeg } from './jpegjs';

/** Integer BT.601 luma approximation (77+150+29 = 256). */
function lumaOf(r: number, g: number, b: number): number {
  return (r * 77 + g * 150 + b * 29) >> 8;
}

/** Luminance statistics used for the enhancement proof (before/after). */
export interface LumaStats {
  mean: number;
  std: number;
  p1: number;
  p50: number;
  p99: number;
  /** p99 − p1: how much of the tonal range the ink actually uses. */
  spread: number;
  /** Fraction of pixels at ≥250 luma — glare/clipping proxy. */
  clipHigh: number;
}

/** Compute luma stats over an RGBA buffer (strided, 4 bytes/px). */
export function computeLumaStats(rgba: Uint8Array): LumaStats {
  const hist = new Uint32Array(256);
  const n = rgba.length >> 2;
  for (let i = 0, j = 0; i < n; i += 1, j += 4) {
    hist[lumaOf(rgba[j], rgba[j + 1], rgba[j + 2])] += 1;
  }
  const p1 = percentileOfHist(hist, n, 1);
  return {
    mean: meanOfHist(hist, n),
    std: stdOfHist(hist, n),
    p1,
    p50: percentileOfHist(hist, n, 50),
    p99: percentileOfHist(hist, n, 99),
    spread: percentileOfHist(hist, n, 99) - p1,
    clipHigh: n === 0 ? 0 : fractionAtOrAbove(hist, n, 250),
  };
}

function percentileOfHist(hist: Uint32Array, total: number, q: number): number {
  const target = (total * q) / 100;
  let cum = 0;
  for (let v = 0; v < 256; v += 1) {
    cum += hist[v];
    if (cum >= target) return v;
  }
  return 255;
}

function meanOfHist(hist: Uint32Array, total: number): number {
  let sum = 0;
  for (let v = 0; v < 256; v += 1) sum += hist[v] * v;
  return total === 0 ? 0 : sum / total;
}

function stdOfHist(hist: Uint32Array, total: number): number {
  const mean = meanOfHist(hist, total);
  let acc = 0;
  for (let v = 0; v < 256; v += 1) acc += hist[v] * (v - mean) * (v - mean);
  return total === 0 ? 0 : Math.sqrt(acc / total);
}

function fractionAtOrAbove(hist: Uint32Array, total: number, threshold: number): number {
  let cum = 0;
  for (let v = threshold; v < 256; v += 1) cum += hist[v];
  return cum / total;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clampf(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Asymmetry: dark deviations (ink) amplified, bright deviations (glare) damped. */
const LOCAL_CONTRAST_K = 1.35;

/**
 * Op 1 — flat-field normalization with asymmetric local contrast
 * (white point + glare mitigation + uneven illumination, in one pass).
 * See the chain description at the top of this file.
 */
function applyFlatField(rgba: Uint8Array, width: number, height: number, skipped: string[]): void {
  if (width < 8 || height < 8) {
    skipped.push('flat-field:image-too-small');
    return;
  }
  // --- estimate the illumination field on a coarse grid (mean color/cell) ---
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 200));
  const gw = Math.max(2, Math.floor(width / step));
  const gh = Math.max(2, Math.floor(height / step));
  const field = new Float64Array(gw * gh * 3);
  {
    const sums = new Float64Array(gw * gh * 3);
    const counts = new Uint32Array(gw * gh);
    for (let y = 0; y < height; y += 1) {
      const gy = Math.min(gh - 1, Math.floor(y / step));
      for (let x = 0; x < width; x += 1) {
        const gx = Math.min(gw - 1, Math.floor(x / step));
        const cell = (gy * gw + gx) * 3;
        const j = (y * width + x) * 4;
        sums[cell] += rgba[j];
        sums[cell + 1] += rgba[j + 1];
        sums[cell + 2] += rgba[j + 2];
        counts[gy * gw + gx] += 1;
      }
    }
    for (let i = 0; i < gw * gh; i += 1) {
      const cnt = Math.max(1, counts[i]);
      field[i * 3] = sums[i * 3] / cnt;
      field[i * 3 + 1] = sums[i * 3 + 1] / cnt;
      field[i * 3 + 2] = sums[i * 3 + 2] / cnt;
    }
  }
  boxBlurGrid(field, gw, gh, Math.max(1, Math.round(Math.min(gw, gh) / 10)), 2);

  // --- neutral global paper level = luma of the mean field (kills casts) ---
  let fr = 0;
  let fg = 0;
  let fb = 0;
  for (let i = 0; i < gw * gh; i += 1) {
    fr += field[i * 3];
    fg += field[i * 3 + 1];
    fb += field[i * 3 + 2];
  }
  fr /= gw * gh;
  fg /= gw * gh;
  fb /= gw * gh;
  const paperLevel = lumaOf(Math.round(clampf(fr, 0, 255)), Math.round(clampf(fg, 0, 255)), Math.round(clampf(fb, 0, 255)));
  if (paperLevel < 20) {
    skipped.push('flat-field:page-too-dark'); // don't amplify near-black garbage
    return;
  }

  // --- re-anchor every pixel to the paper level, deviations asymmetric ---
  for (let y = 0; y < height; y += 1) {
    const gy = clampf((y + 0.5) / step - 0.5, 0, gh - 1);
    const y0 = Math.floor(gy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const fy = gy - y0;
    for (let x = 0; x < width; x += 1) {
      const gx = clampf((x + 0.5) / step - 0.5, 0, gw - 1);
      const x0 = Math.floor(gx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const fx = gx - x0;
      const j = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const f00 = field[(y0 * gw + x0) * 3 + c];
        const f10 = field[(y0 * gw + x1) * 3 + c];
        const f01 = field[(y1 * gw + x0) * 3 + c];
        const f11 = field[(y1 * gw + x1) * 3 + c];
        const local =
          f00 * (1 - fx) * (1 - fy) + f10 * fx * (1 - fy) + f01 * (1 - fx) * fy + f11 * fx * fy;
        const deviation = rgba[j + c] - local;
        rgba[j + c] = clamp255(
          paperLevel + (deviation < 0 ? deviation * LOCAL_CONTRAST_K : deviation / LOCAL_CONTRAST_K),
        );
      }
    }
  }
}

/** Separable box blur over an interleaved (3 floats/cell) grid, in place. */
function boxBlurGrid(
  grid: Float64Array,
  gw: number,
  gh: number,
  radius: number,
  passes: number,
): void {
  const tmp = new Float64Array(grid.length);
  for (let p = 0; p < passes; p += 1) {
    for (let y = 0; y < gh; y += 1) {
      for (let x = 0; x < gw; x += 1) {
        let acc0 = 0;
        let acc1 = 0;
        let acc2 = 0;
        let cnt = 0;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const xx = Math.min(gw - 1, Math.max(0, x + dx));
          const i = (y * gw + xx) * 3;
          acc0 += grid[i];
          acc1 += grid[i + 1];
          acc2 += grid[i + 2];
          cnt += 1;
        }
        const o = (y * gw + x) * 3;
        tmp[o] = acc0 / cnt;
        tmp[o + 1] = acc1 / cnt;
        tmp[o + 2] = acc2 / cnt;
      }
    }
    for (let y = 0; y < gh; y += 1) {
      for (let x = 0; x < gw; x += 1) {
        let acc0 = 0;
        let acc1 = 0;
        let acc2 = 0;
        let cnt = 0;
        for (let dy = -radius; dy <= radius; dy += 1) {
          const yy = Math.min(gh - 1, Math.max(0, y + dy));
          const i = (yy * gw + x) * 3;
          acc0 += tmp[i];
          acc1 += tmp[i + 1];
          acc2 += tmp[i + 2];
          cnt += 1;
        }
        const o = (y * gw + x) * 3;
        grid[o] = acc0 / cnt;
        grid[o + 1] = acc1 / cnt;
        grid[o + 2] = acc2 / cnt;
      }
    }
  }
}

/** Black-point anchor for the stretch — real pencil is never subtracted past this. */
const STRETCH_FLOOR = 24;
/** Paper-ceiling anchor: percentile of luma that represents clean paper. */
const STRETCH_CEILING_PERCENTILE = 98.5;
/** Above the ceiling, compress highlights with a soft knee instead of clipping. */
const HIGHLIGHT_KNEE = 0.25;

/** Op 2 — paper-anchored contrast stretch: only ever brightens (slope ≥ 1). */
function applyContrastStretch(rgba: Uint8Array, skipped: string[]): void {
  const n = rgba.length >> 2;
  if (n === 0) return;
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < n; i += 1, j += 4) {
    hist[lumaOf(rgba[j], rgba[j + 1], rgba[j + 2])] += 1;
  }
  const ceiling = percentileOfHist(hist, n, STRETCH_CEILING_PERCENTILE);
  if (ceiling >= 248) {
    skipped.push('contrast:paper-already-white');
    return;
  }
  const span = Math.max(1, ceiling - STRETCH_FLOOR);
  const slope = clampf(226 / span, 1, 1.6);
  const offset = 16 - STRETCH_FLOOR * slope;
  const ceilingOut = ceiling * slope + offset; // where the paper ceiling lands
  for (let i = 0, j = 0; i < n; i += 1, j += 4) {
    for (let c = 0; c < 3; c += 1) {
      const v = rgba[j + c];
      // Soft knee above the ceiling: specular/glare cores stay damped by the
      // flat-field op instead of being re-clipped to 255 by the stretch.
      rgba[j + c] =
        v <= ceiling
          ? clamp255(v * slope + offset)
          : clamp255(ceilingOut + (v - ceiling) * HIGHLIGHT_KNEE);
    }
  }
}

/** Op 3 — mild 3×3 box unsharp mask (amount 0.35), computed from a copy. */
function applyUnsharpMask(rgba: Uint8Array, width: number, height: number): void {
  if (width < 3 || height < 3) return;
  const source = rgba.slice(); // blur source must be the pre-sharpen image
  const amount = 0.35;
  for (let y = 0; y < height; y += 1) {
    const yUp = Math.max(0, y - 1);
    const yDn = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x += 1) {
      const xLf = Math.max(0, x - 1);
      const xRt = Math.min(width - 1, x + 1);
      const j = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const center = source[(y * width + x) * 4 + c];
        const around =
          source[(yUp * width + xLf) * 4 + c] +
          source[(yUp * width + x) * 4 + c] +
          source[(yUp * width + xRt) * 4 + c] +
          source[(y * width + xLf) * 4 + c] +
          center +
          source[(y * width + xRt) * 4 + c] +
          source[(yDn * width + xLf) * 4 + c] +
          source[(yDn * width + x) * 4 + c] +
          source[(yDn * width + xRt) * 4 + c];
        const blurred = around / 9;
        rgba[j + c] = clamp255(center + amount * (center - blurred));
      }
    }
  }
}

export interface EnhanceResult {
  data: Uint8Array<ArrayBuffer>;
  before: LumaStats;
  after: LumaStats;
  /** Ops skipped with their conservative reason (proof/debug aid). */
  skipped: string[];
}

/**
 * Run the enhancement chain in place over an RGBA buffer and return the enhanced
 * pixels plus before/after luma statistics (the histogram/stat proof).
 */
export function enhanceRGBA(
  rgba: Uint8Array<ArrayBuffer>,
  width: number,
  height: number,
): EnhanceResult {
  const before = computeLumaStats(rgba);
  const skipped: string[] = [];

  applyFlatField(rgba, width, height, skipped); // 1. white-point + glare + light
  applyContrastStretch(rgba, skipped); // 2. paper-anchored, brighten-only
  applyUnsharpMask(rgba, width, height); // 3. crisp strokes, no halos

  return { data: rgba, before, after: computeLumaStats(rgba), skipped };
}

/**
 * Full JPEG-in/JPEG-out helper used by processCapture: decode the stored
 * original, enhance, re-encode. Both JPEGs are fresh encodes (no EXIF).
 */
export function enhanceJpegBytes(
  jpegBytes: Uint8Array,
  quality = 0.85,
): {
  bytes: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  result: EnhanceResult;
} {
  const image = decodeJpeg(jpegBytes);
  const result = enhanceRGBA(image.data, image.width, image.height);
  const bytes = encodeJpeg({ width: image.width, height: image.height, data: result.data }, quality);
  return { bytes, width: image.width, height: image.height, result };
}
