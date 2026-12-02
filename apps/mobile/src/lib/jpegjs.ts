/**
 * Thin typed wrapper around jpeg-js — the only non-Expo dependency the app adds
 * (pure JS, zero native code: runs in Expo Go on Hermes and in Node for host
 * tooling). Justification: expo-image-manipulator has no color ops and no
 * pixel-buffer API, so the enhancement chain (src/lib/enhance.ts)
 * needs a pure-JS JPEG decode/encode over the downscaled image — exactly the
 * small pixel pass that runs on the phone.
 *
 * jpeg-js's encoder returns a node `Buffer` (and React Native has no global
 * Buffer), so we install the standard `buffer` polyfill package globally at
 * import time — before any encode call can run. Decode uses `useTArray` and
 * never touches Buffer.
 */
import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';

const globals = globalThis as unknown as { Buffer?: unknown };
if (globals.Buffer === undefined) {
  globals.Buffer = Buffer;
}

export interface DecodedImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row-major. */
  data: Uint8Array<ArrayBuffer>;
}

export function decodeJpeg(bytes: Uint8Array): DecodedImage {
  const image = jpeg.decode(bytes, {
    useTArray: true,
    formatAsRGBA: true,
    tolerantDecoding: true,
  });
  // jpeg-js allocates `data` with a plain `new Uint8Array(n)` (a real
  // ArrayBuffer); narrow the declared type for downstream typed-array use.
  return {
    width: image.width,
    height: image.height,
    data: image.data as Uint8Array<ArrayBuffer>,
  };
}

export function encodeJpeg(image: DecodedImage, quality: number): Uint8Array<ArrayBuffer> {
  // jpeg-js quality is a 0–100 integer scale (its `setQuality` treats <50 as
  // 5000/q), so convert the familiar 0–1 fraction before passing it through.
  const encoded = jpeg.encode(
    { data: image.data, width: image.width, height: image.height },
    Math.round(clamp01(quality) * 100),
  );
  // encoded.data is a `Buffer` (a Uint8Array subclass over the polyfill) —
  // re-view over a plain Uint8Array so downstream consumers (expo-crypto
  // digest, File.write) never depend on the polyfill surviving.
  const view = encoded.data as unknown as Uint8Array;
  return new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength);
}

function clamp01(q: number): number {
  return q < 0 ? 0 : q > 1 ? 1 : q;
}
