import { deflateSync } from 'node:zlib';

const CRC = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
  return value >>> 0;
});

function chunk(type: string, payload: Buffer): Buffer {
  const output = Buffer.alloc(payload.length + 12);
  output.writeUInt32BE(payload.length, 0);
  output.write(type, 4, 4, 'ascii');
  payload.copy(output, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < output.length - 4; i += 1) crc = CRC[(crc ^ output[i]!) & 255]! ^ crc >>> 8;
  output.writeUInt32BE((crc ^ 0xffffffff) >>> 0, output.length - 4);
  return output;
}

/** Lossless RGBA8, filter 0, zlib level 6: the repeat-tested transport. */
export function encodePng({ width, height, data }: { width: number; height: number; data: Uint8Array }): Uint8Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 4096 || height > 4096 || width * height > 8_000_000 || data.length !== width * height * 4) {
    throw new RangeError('invalid or oversized RGBA image');
  }
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const pixels = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  for (let y = 0; y < height; y += 1) pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const encoded = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0)),
  ]);
  if (encoded.length > 20 * 1024 * 1024) throw new RangeError('lossless PNG exceeds 20 MiB output limit');
  return encoded;
}
