import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { encodePng } from '../src/image-png.js';
import { renderViews } from '../src/image-views.js';
import { decodePng } from './png.js';

describe('lossless generated views', () => {
  it('round-trips every channel exactly, deterministically, including faint one-level differences', () => {
    const data = Uint8Array.of(244, 245, 246, 255, 243, 244, 245, 255, 250, 250, 250, 255, 0, 127, 255, 255);
    const image = { width: 2, height: 2, data };
    const encoded = encodePng(image);
    expect(decodePng(encoded)).toEqual(image);
    expect(encodePng(image)).toEqual(encoded);
    const padded = new Uint8Array(data.length + 8);
    padded.set(data, 4);
    expect(encodePng({ ...image, data: padded.subarray(4, 4 + data.length) })).toEqual(encoded);
    expect(() => encodePng({ ...image, width: 4097 })).toThrow(RangeError);
  });

  it('keeps unchanged original JPEG bytes alongside generated PNG and crops with correct pixel provenance', () => {
    const data = Uint8Array.from({ length: 8 * 6 * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 7) % 256);
    const source = jpeg.encode({ width: 8, height: 6, data }, 100).data;
    const decoded = jpeg.decode(source, { useTArray: true, formatAsRGBA: true });
    const views = renderViews(source, ['original', 'pencil']);
    expect(views.map((v) => v.mimeType)).toEqual(['image/jpeg', 'image/png']);
    expect(views[0]!.data).toBe(source);
    expect(decodePng(views[1]!.data)).toMatchObject({ width: 8, height: 6 });
    const crop = renderViews(source, ['original'], { x: 0.25, y: 0, width: 0.5, height: 0.5 })[0]!;
    const expected = new Uint8Array(4 * 3 * 4);
    for (let y = 0; y < 3; y += 1) expected.set(decoded.data.subarray((y * 8 + 2) * 4, (y * 8 + 6) * 4), y * 4 * 4);
    expect(crop.mimeType).toBe('image/png');
    expect(decodePng(crop.data)).toEqual({ width: 4, height: 3, data: expected });
  });
});
