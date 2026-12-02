/**
 * Build a PDF from JPEG pages (design system v2 §14): "Share" sends the
 * document itself — its pages as one file. Each JPEG is embedded as-is
 * (DCTDecode), one per page, so nothing is re-encoded.
 *
 * Pure function — bytes in, bytes out, no React Native or Expo imports — so it
 * can be exercised in plain Node (the structure check in the design note does
 * exactly that).
 */

export interface PdfPage {
  /** JPEG file bytes. */
  jpeg: Uint8Array;
  /** Pixel size; also the page's size in points. */
  width: number;
  height: number;
}

/** ASCII-only text as bytes. Every byte of a PDF's structure is ASCII. */
function ascii(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) out[i] = value.charCodeAt(i) & 0x7f;
  return out;
}

/**
 * How many colour components a JPEG has, read from its frame header (SOF).
 * Declaring the wrong colour space garbles the image, so it is read rather
 * than assumed. Falls back to 3 (RGB) on anything unexpected.
 */
export function jpegComponentCount(jpeg: Uint8Array): number {
  let i = 2; // past the SOI marker
  while (i + 9 < jpeg.length) {
    const first = jpeg[i];
    if (first !== 0xff) {
      i += 1; // tolerate fill bytes
      continue;
    }
    const marker = jpeg[i + 1];
    if (marker === undefined) break;
    // Fill byte: the next byte is the real marker.
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    // Markers that carry no length field.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9) break; // EOI before any frame: nothing to read
    const length = ((jpeg[i + 2] ?? 0) << 8) | (jpeg[i + 3] ?? 0);
    const isFrameHeader =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrameHeader) return jpeg[i + 9] ?? 3;
    if (length < 2) break;
    i += 2 + length;
  }
  return 3;
}

function colourSpace(components: number): string {
  if (components === 1) return 'DeviceGray';
  if (components === 4) return 'DeviceCMYK';
  return 'DeviceRGB';
}

/** Assemble one PDF (version 1.4) with one image per page. Throws on no pages. */
export function buildPdf(pages: readonly PdfPage[]): Uint8Array {
  if (pages.length === 0) throw new Error('buildPdf: a PDF needs at least one page');

  const chunks: Uint8Array[] = [];
  /** Byte offset at which each object (1-based number) starts. */
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array): void => {
    chunks.push(part);
    length += part.length;
  };
  const text = (value: string): void => push(ascii(value));
  const begin = (objectNumber: number): void => {
    offsets[objectNumber - 1] = length;
    text(`${objectNumber} 0 obj\n`);
  };

  text('%PDF-1.4\n');
  // Object numbers: 1 = catalog, 2 = page tree; then per page k (0-based):
  // 3 + 3k = image, 4 + 3k = content stream, 5 + 3k = page.
  const pageObjects = pages.map((_, k) => 5 + 3 * k);

  begin(1);
  text('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  begin(2);
  text(
    `<< /Type /Pages /Kids [${pageObjects.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
  );

  pages.forEach((page, k) => {
    const image = 3 + 3 * k;
    const content = 4 + 3 * k;
    const safeWidth = Math.max(1, Math.round(page.width));
    const safeHeight = Math.max(1, Math.round(page.height));

    begin(image);
    text(
      `<< /Type /XObject /Subtype /Image /Width ${safeWidth} /Height ${safeHeight} ` +
        `/ColorSpace /${colourSpace(jpegComponentCount(page.jpeg))} ` +
        `/BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    );
    push(page.jpeg);
    text('\nendstream\nendobj\n');

    const stream = `q ${safeWidth} 0 0 ${safeHeight} 0 0 cm /Im0 Do Q`;
    begin(content);
    text(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);

    begin(pageObjects[k] ?? 5 + 3 * k);
    text(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${safeWidth} ${safeHeight}] ` +
        `/Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>\nendobj\n`,
    );
  });

  const objectCount = 2 + pages.length * 3;
  const crossReferenceStart = length;
  text(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= objectCount; n += 1) {
    text(`${(offsets[n - 1] ?? 0).toString().padStart(10, '0')} 00000 n \n`);
  }
  text(
    `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${crossReferenceStart}\n%%EOF\n`,
  );

  const out = new Uint8Array(length);
  let position = 0;
  for (const chunk of chunks) {
    out.set(chunk, position);
    position += chunk.length;
  }
  return out;
}

/**
 * A file-name-safe version of a document name for the shared PDF
 * ("Thesis notes" → "Thesis notes"; "Q3/Q4?" → "Q3-Q4-").
 */
export function pdfFileName(name: string, fallback: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9 _-]+/g, '-').trim().replace(/^-+|-+$/g, '');
  return `${cleaned.length > 0 ? cleaned : fallback}.pdf`;
}
