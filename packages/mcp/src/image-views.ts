import jpeg from 'jpeg-js';
import { encodePng } from './image-png.js';
import { adjustmentsSchema, applyImageRecipe, type Adjustment, type ImageRecipe } from './image-recipe.js';

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_VIEWS = ['shadow-corrected', 'ink-color', 'pencil'] as const;
export const VIEW_NAMES = ['original', ...DEFAULT_VIEWS, 'threshold'] as const;
export type ViewName = (typeof VIEW_NAMES)[number];

interface Image {
  data: Uint8Array;
  width: number;
  height: number;
}

interface PaperField {
  columns: number;
  rows: number;
  luma: Float32Array;
  blue: Float32Array;
}

const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const MAX_RENDER_EDGE = 2048;
const FIELD_SPACING = 96;
const PAPER_WHITE = 235;
const MAX_SHADOW_LIFT = 48;

function luma(r: number, g: number, b: number): number {
  return (77 * r + 150 * g + 29 * b) >> 8;
}

function blueOpponent(r: number, g: number, b: number): number {
  return b - (r + g) / 2;
}

function byte(value: number): number {
  return Math.round(Math.max(0, Math.min(255, value)));
}

function pixelRegion(image: Image, bounds: Region): Region {
  // Keep floating-point noise in normalized coordinates from adding a pixel.
  const widthTolerance = Number.EPSILON * image.width;
  const heightTolerance = Number.EPSILON * image.height;
  const left = Math.min(image.width - 1, Math.floor(bounds.x * image.width + widthTolerance));
  const top = Math.min(image.height - 1, Math.floor(bounds.y * image.height + heightTolerance));
  const right = Math.min(image.width, Math.ceil((bounds.x + bounds.width) * image.width - widthTolerance));
  const bottom = Math.min(image.height, Math.ceil((bounds.y + bounds.height) * image.height - heightTolerance));
  const sourceWidth = Math.max(1, right - left);
  const sourceHeight = Math.max(1, bottom - top);
  return { x: left, y: top, width: sourceWidth, height: sourceHeight };
}

function frame(image: Image, bounds: Region): Image {
  const { x: left, y: top, width: sourceWidth, height: sourceHeight } = pixelRegion(image, bounds);
  const scale = Math.min(1, MAX_RENDER_EDGE / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  if (left === 0 && top === 0 && width === image.width && height === image.height) return image;

  const data = new Uint8Array(width * height * 4);
  if (scale === 1) {
    for (let y = 0; y < height; y += 1) {
      const start = ((top + y) * image.width + left) * 4;
      data.set(image.data.subarray(start, start + width * 4), y * width * 4);
    }
    return { data, width, height };
  }

  // Average source pixels when reducing a large crop to preserve thin strokes.
  for (let y = 0; y < height; y += 1) {
    const y0 = top + Math.floor(y * sourceHeight / height);
    const y1 = top + Math.floor((y + 1) * sourceHeight / height);
    for (let x = 0; x < width; x += 1) {
      const x0 = left + Math.floor(x * sourceWidth / width);
      const x1 = left + Math.floor((x + 1) * sourceWidth / width);
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const i = (sy * image.width + sx) * 4;
          red += image.data[i]!;
          green += image.data[i + 1]!;
          blue += image.data[i + 2]!;
        }
      }
      const count = (x1 - x0) * (y1 - y0);
      const i = (y * width + x) * 4;
      data[i] = Math.round(red / count);
      data[i + 1] = Math.round(green / count);
      data[i + 2] = Math.round(blue / count);
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

/** Estimate local paper from the brighter samples in overlapping windows. */
function paperField({ data, width, height }: Image): PaperField {
  const columns = Math.ceil(width / FIELD_SPACING);
  const rows = Math.ceil(height / FIELD_SPACING);
  const tileWidth = width / columns;
  const tileHeight = height / rows;
  const field = {
    columns,
    rows,
    luma: new Float32Array(columns * rows),
    blue: new Float32Array(columns * rows),
  };
  const histogram = new Uint32Array(256);
  const blueTotals = new Float32Array(256);
  const stride = Math.max(1, Math.floor(Math.min(tileWidth, tileHeight) / 24));
  for (let row = 0; row < rows; row += 1) {
    const top = Math.max(0, Math.floor((row - 0.25) * tileHeight));
    const bottom = Math.min(height, Math.ceil((row + 1.25) * tileHeight));
    for (let col = 0; col < columns; col += 1) {
      const left = Math.max(0, Math.floor((col - 0.25) * tileWidth));
      const right = Math.min(width, Math.ceil((col + 1.25) * tileWidth));
      histogram.fill(0);
      blueTotals.fill(0);
      let count = 0;
      for (let y = top; y < bottom; y += stride) {
        for (let x = left; x < right; x += stride) {
          const i = (y * width + x) * 4;
          const r = data[i]!;
          const g = data[i + 1]!;
          const b = data[i + 2]!;
          const light = luma(r, g, b);
          histogram[light] = histogram[light]! + 1;
          blueTotals[light] = blueTotals[light]! + blueOpponent(r, g, b);
          count += 1;
        }
      }

      const quantile = Math.ceil(count * 0.8);
      let light = 0;
      let cumulative = histogram[0]!;
      while (cumulative < quantile) {
        light += 1;
        cumulative += histogram[light]!;
      }
      let paperBlue = 0;
      let paperCount = 0;
      for (let level = Math.max(0, light - 8); level <= Math.min(255, light + 8); level += 1) {
        paperBlue += blueTotals[level]!;
        paperCount += histogram[level]!;
      }
      const i = row * columns + col;
      field.luma[i] = light;
      field.blue[i] = paperBlue / paperCount;
    }
  }
  return field;
}

function interpolate(
  field: Float32Array,
  i: number,
  right: number,
  below: number,
  fx: number,
  fy: number,
): number {
  const top = field[i]! * (1 - fx) + field[i + right]! * fx;
  const bottom = field[i + below]! * (1 - fx) + field[i + right + below]! * fx;
  return top * (1 - fy) + bottom * fy;
}

function transform(image: Image, field: PaperField, view: Exclude<ViewName, 'original'>, out: Uint8Array): void {
  const { data, width, height } = image;
  const { columns, rows } = field;
  for (let y = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(rows - 1, (y + 0.5) * rows / height - 0.5));
    const row = Math.floor(gy);
    const below = row < rows - 1 ? columns : 0;
    const fy = gy - row;
    for (let x = 0; x < width; x += 1) {
      const gx = Math.max(0, Math.min(columns - 1, (x + 0.5) * columns / width - 0.5));
      const col = Math.floor(gx);
      const right = col < columns - 1 ? 1 : 0;
      const fx = gx - col;
      const cell = row * columns + col;
      const paper = interpolate(field.luma, cell, right, below, fx, fy);
      const i = (y * width + x) * 4;
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const light = luma(r, g, b);
      // Limit the correction to a soft lift. The field is too coarse to tell
      // a sharp fold edge from a stroke, so no edge sharpening is applied.
      const lift = Math.min(MAX_SHADOW_LIFT, Math.max(0, (PAPER_WHITE - paper) * 0.82))
        * Math.min(1, paper / 120)
        * (0.55 + 0.45 * Math.min(1, light / Math.max(1, paper)));
      const corrected = light + lift;

      if (view === 'shadow-corrected') {
        out[i] = byte(r + lift);
        out[i + 1] = byte(g + lift);
        out[i + 2] = byte(b + lift);
      } else {
        let gray = corrected;
        if (view === 'ink-color') {
          const paperBlue = interpolate(field.blue, cell, right, below, fx, fy);
          const blue = blueOpponent(r, g, b) - paperBlue;
          // A pale blue stroke may be as bright as the paper. Let its color
          // difference drive this view independently of its luminance.
          gray -= Math.min(110, Math.max(0, blue - 3) * 3.8);
        } else if (view === 'pencil') {
          // A small lift in contrast for faint gray strokes near paper white.
          gray -= Math.min(8, Math.max(0, (235 - corrected) * 0.14), Math.max(0, (corrected - 155) * 0.2));
        } else {
          gray = light < paper - 24 ? 0 : 255;
        }
        out[i] = out[i + 1] = out[i + 2] = byte(gray);
      }
      out[i + 3] = 255;
    }
  }
}

const FULL_PAGE: Region = { x: 0, y: 0, width: 1, height: 1 };

function validateRegion({ x, y, width, height }: Region): void {
  const limit = 1 + Number.EPSILON;
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    x < 0 || y < 0 || x >= 1 || y >= 1 || width <= 0 || height <= 0 ||
    x + width > limit || y + height > limit
  ) {
    throw new RangeError('region must be a positive rectangle inside the normalized page bounds');
  }
}

/** Decode once and render only the requested color, grayscale, or binary views. */
export function renderViews(
  data: Uint8Array,
  views: readonly ViewName[],
  region?: Region,
  adjustments?: readonly Adjustment[],
): { view: ViewName; data: Uint8Array; mimeType: 'image/jpeg' | 'image/png'; width: number; height: number; recipe?: ImageRecipe; sourcePixels?: Region }[] {
  if (data.byteLength > MAX_INPUT_BYTES) throw new RangeError('JPEG exceeds the 16 MiB input limit');
  if (views.length > VIEW_NAMES.length || views.some((view) => !VIEW_NAMES.includes(view))) {
    throw new RangeError('invalid image views');
  }
  if (region !== undefined) validateRegion(region);
  if (adjustments !== undefined) {
    adjustmentsSchema.parse(adjustments);
    if (views.length !== 1) throw new RangeError('adjustments require exactly one base view');
  }
  const decoded = jpeg.decode(data, {
    useTArray: true,
    formatAsRGBA: true,
    tolerantDecoding: false,
    maxResolutionInMP: 20,
    maxMemoryUsageInMB: 448,
  });
  if (decoded.width < 1 || decoded.height < 1) throw new RangeError('JPEG has no pixels');
  const bounds = region ?? FULL_PAGE;
  const fullPage = bounds.x === 0 && bounds.y === 0 && bounds.width === 1 && bounds.height === 1;
  const derived = views.some((view) => view !== 'original');
  if (fullPage && !derived && adjustments === undefined) {
    return views.map((view) => ({ view, data, width: decoded.width, height: decoded.height, mimeType: 'image/jpeg' }));
  }
  const image = frame(decoded, bounds);
  const field = derived ? paperField(image) : undefined;
  const out = derived ? new Uint8Array(image.data.length) : image.data;

  const rendered = views.map((view) => {
    if (view === 'original' && fullPage && adjustments === undefined) {
      return { view, data, width: decoded.width, height: decoded.height, mimeType: 'image/jpeg' as const };
    }
    if (view !== 'original' && field !== undefined) transform(image, field, view, out);
    if (adjustments !== undefined) {
      const adjusted = applyImageRecipe({ ...image, data: view === 'original' ? image.data : out }, adjustments);
      return {
        view, data: encodePng(adjusted.image), mimeType: 'image/png' as const,
        width: adjusted.image.width, height: adjusted.image.height,
        recipe: adjusted.recipe, sourcePixels: pixelRegion(decoded, bounds),
      };
    }
    const encoded = encodePng({
      data: view === 'original' ? image.data : out,
      width: image.width,
      height: image.height,
    });
    return { view, data: encoded, width: image.width, height: image.height, mimeType: 'image/png' as const };
  });
  if (rendered.reduce((total, image) => total + image.data.byteLength, 0) > 100 * 1024 * 1024) {
    throw new RangeError('rendered image payload cap exceeded');
  }
  return rendered;
}
