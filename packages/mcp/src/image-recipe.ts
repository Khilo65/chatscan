import { z } from 'zod';

/** Only deterministic pixel operations: no paths, executable code or generated content. */
export const adjustmentSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('rotate'), degrees: z.number().finite().min(-15).max(15) }).strict(),
  z.object({ op: z.literal('resize'), scale: z.number().finite().min(0.25).max(4) }).strict(),
  z.object({
    op: z.literal('channel-mix'),
    red: z.number().finite().min(-2).max(2),
    green: z.number().finite().min(-2).max(2),
    blue: z.number().finite().min(-2).max(2),
    offset: z.number().finite().min(-128).max(128).optional(),
  }).strict(),
  z.object({ op: z.literal('gamma'), gamma: z.number().finite().min(0.2).max(5) }).strict(),
  z.object({ op: z.literal('percentile'), low: z.number().finite().min(0).max(20), high: z.number().finite().min(80).max(100) }).strict(),
  z.object({ op: z.literal('local-background'), radius: z.number().int().min(4).max(64), strength: z.number().finite().min(0).max(1) }).strict(),
  z.object({ op: z.literal('contrast'), factor: z.number().finite().min(0.25).max(4) }).strict(),
  z.object({ op: z.literal('blur'), radius: z.number().int().min(1).max(3) }).strict(),
  z.object({ op: z.literal('sharpen'), amount: z.number().finite().min(0).max(2) }).strict(),
]);

export const adjustmentsSchema = z.array(adjustmentSchema).min(1).max(8).superRefine((steps, ctx) => {
  steps.forEach((step, index) => {
    if (step.op !== 'channel-mix') return;
    const sum = step.red + step.green + step.blue;
    if (sum < 0 || sum > 2 || (step.red === 0 && step.green === 0 && step.blue === 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [index], message: 'channel weights must be nonzero with sum between 0 and 2' });
    }
  });
});

export type Adjustment = z.infer<typeof adjustmentSchema>;
export interface PixelImage { data: Uint8Array; width: number; height: number }
export interface ImageRecipe {
  version: 'chatscan-pixels-v1';
  steps: (Adjustment & { width: number; height: number })[];
}

const MAX_EDGE = 4096;
const MAX_PIXELS = 8_000_000;

function dimensions(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) {
    throw new RangeError('adjusted image must stay within 4096 pixels per edge and 8 megapixels at every step');
  }
}

function byte(value: number): number {
  return Math.round(Math.max(0, Math.min(255, value)));
}

function transformedSize(image: { width: number; height: number }, step: Adjustment) {
  if (step.op === 'resize') {
    return { width: Math.max(1, Math.round(image.width * step.scale)), height: Math.max(1, Math.round(image.height * step.scale)) };
  }
  if (step.op === 'rotate' && step.degrees !== 0) {
    const angle = step.degrees * Math.PI / 180;
    const cosine = Math.abs(Math.cos(angle));
    const sine = Math.abs(Math.sin(angle));
    return { width: Math.ceil(image.width * cosine + image.height * sine), height: Math.ceil(image.height * cosine + image.width * sine) };
  }
  return { width: image.width, height: image.height };
}

/** Bilinear sample; rotation pads outside the source in white, resizing clamps edges. */
function sample(image: PixelImage, x: number, y: number, channel: number, white: boolean): number {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const fx = x - left;
  const fy = y - top;
  const pixel = (sx: number, sy: number) => {
    if (white && (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height)) return 255;
    const px = Math.max(0, Math.min(image.width - 1, sx));
    const py = Math.max(0, Math.min(image.height - 1, sy));
    return image.data[(py * image.width + px) * 4 + channel]!;
  };
  return (pixel(left, top) * (1 - fx) + pixel(left + 1, top) * fx) * (1 - fy)
    + (pixel(left, top + 1) * (1 - fx) + pixel(left + 1, top + 1) * fx) * fy;
}

function geometry(image: PixelImage, step: Extract<Adjustment, { op: 'resize' | 'rotate' }>): PixelImage {
  if ((step.op === 'rotate' && step.degrees === 0) || (step.op === 'resize' && step.scale === 1)) return image;
  const { width, height } = transformedSize(image, step);
  const data = new Uint8Array(width * height * 4);
  const angle = step.op === 'rotate' ? step.degrees * Math.PI / 180 : 0;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - (width - 1) / 2;
      const dy = y - (height - 1) / 2;
      const sx = step.op === 'resize' ? (x + 0.5) * image.width / width - 0.5 : cosine * dx + sine * dy + (image.width - 1) / 2;
      const sy = step.op === 'resize' ? (y + 0.5) * image.height / height - 0.5 : -sine * dx + cosine * dy + (image.height - 1) / 2;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) data[i + c] = byte(sample(image, sx, sy, c, step.op === 'rotate'));
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

/** Separable box filter with clamped edges; work is linear even at radius 64. */
function boxBlur(image: PixelImage, radius: number): Uint8Array {
  const { data, width, height } = image;
  const horizontal = new Float32Array(data.length);
  const result = new Uint8Array(data.length);
  const size = 2 * radius + 1;
  for (let y = 0; y < height; y += 1) {
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      const value = (x: number) => data[(y * width + Math.max(0, Math.min(width - 1, x))) * 4 + c]!;
      for (let x = -radius; x <= radius; x += 1) sum += value(x);
      for (let x = 0; x < width; x += 1) {
        horizontal[(y * width + x) * 4 + c] = sum / size;
        sum += value(x + radius + 1) - value(x - radius);
      }
    }
  }
  for (let x = 0; x < width; x += 1) {
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      const value = (y: number) => horizontal[(Math.max(0, Math.min(height - 1, y)) * width + x) * 4 + c]!;
      for (let y = -radius; y <= radius; y += 1) sum += value(y);
      for (let y = 0; y < height; y += 1) {
        result[(y * width + x) * 4 + c] = byte(sum / size);
        sum += value(y + radius + 1) - value(y - radius);
      }
    }
  }
  for (let i = 3; i < result.length; i += 4) result[i] = 255;
  return result;
}

function percentileBounds(image: PixelImage, low: number, high: number): [number, number] {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < image.data.length; i += 4) {
    const light = (77 * image.data[i]! + 150 * image.data[i + 1]! + 29 * image.data[i + 2]!) >> 8;
    histogram[light] = histogram[light]! + 1;
  }
  const quantile = (percent: number) => {
    const target = Math.max(1, Math.ceil(image.width * image.height * percent / 100));
    let count = 0;
    for (let level = 0; level < 256; level += 1) {
      count += histogram[level]!;
      if (count >= target) return level;
    }
    return 255;
  };
  return [quantile(low), quantile(high)];
}

function adjust(image: PixelImage, step: Adjustment): PixelImage {
  if (step.op === 'rotate' || step.op === 'resize') return geometry(image, step);
  if (step.op === 'blur') return { ...image, data: boxBlur(image, step.radius) };
  const out = new Uint8Array(image.data.length);
  const filtered = step.op === 'local-background' || step.op === 'sharpen'
    ? boxBlur(image, step.op === 'sharpen' ? 1 : step.radius) : undefined;
  const [low, high] = step.op === 'percentile' ? percentileBounds(image, step.low, step.high) : [0, 255];
  const gamma = step.op === 'gamma' ? Uint8Array.from({ length: 256 }, (_, i) => byte(255 * (i / 255) ** (1 / step.gamma))) : undefined;
  for (let i = 0; i < out.length; i += 4) {
    if (step.op === 'channel-mix') {
      const value = byte(step.red * image.data[i]! + step.green * image.data[i + 1]! + step.blue * image.data[i + 2]! + (step.offset ?? 0));
      out[i] = out[i + 1] = out[i + 2] = value;
    } else {
      for (let c = 0; c < 3; c += 1) {
        const value = image.data[i + c]!;
        let adjusted = value;
        if (step.op === 'gamma') adjusted = gamma![value]!;
        else if (step.op === 'contrast') adjusted = (value - 127.5) * step.factor + 127.5;
        else if (step.op === 'percentile' && high > low) adjusted = (value - low) * 255 / (high - low);
        else if (step.op === 'local-background') adjusted = value + (235 - filtered![i + c]!) * step.strength;
        else if (step.op === 'sharpen') adjusted = value + (value - filtered![i + c]!) * step.amount;
        out[i + c] = byte(adjusted);
      }
    }
    out[i + 3] = 255;
  }
  return { ...image, data: out };
}

/** Validate the entire recipe and intermediate sizes before any pixel work. Input bytes stay untouched. */
export function applyImageRecipe(image: PixelImage, adjustments: readonly Adjustment[]): { image: PixelImage; recipe: ImageRecipe } {
  const steps = adjustmentsSchema.parse(adjustments);
  dimensions(image.width, image.height);
  if (image.data.length !== image.width * image.height * 4) throw new RangeError('invalid RGBA image');
  let size = { width: image.width, height: image.height };
  for (const step of steps) {
    size = transformedSize(size, step);
    dimensions(size.width, size.height);
  }
  const recipe: ImageRecipe = { version: 'chatscan-pixels-v1', steps: [] };
  let current = image;
  for (const step of steps) {
    current = adjust(current, step);
    recipe.steps.push({ ...step, width: current.width, height: current.height });
  }
  return { image: current, recipe };
}
