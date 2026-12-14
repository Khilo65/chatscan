import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

import { loadManifest } from '../src/core.js';
import { applyImageRecipe, adjustmentsSchema, type PixelImage } from '../src/image-recipe.js';
import { renderViews } from '../src/image-views.js';
import { createChatscanServer } from '../src/server.js';
import { DocumentWorkspaces } from '../src/workspace.js';
import { decodePng } from './png.js';

const ROOT = fileURLToPath(new URL('../fixtures/sync-root', import.meta.url));

function gray(width: number, height: number, values: number[]): PixelImage {
  return { width, height, data: Uint8Array.from(values.flatMap((value) => [value, value, value, 255])) };
}

describe('bounded declarative pixel recipes', () => {
  it('rejects unknown operations, parameters, nonfinite values and excessive recipes', () => {
    for (const recipe of [
      [], Array.from({ length: 9 }, () => ({ op: 'gamma', gamma: 1 })),
      [{ op: 'read', path: '/outside/page.jpg' }],
      [{ op: 'gamma', gamma: 1, path: '/outside/page.jpg' }],
      [{ op: 'rotate', degrees: 16 }], [{ op: 'resize', scale: Infinity }],
      [{ op: 'local-background', radius: 65, strength: 1 }],
      [{ op: 'channel-mix', red: 2, green: 2, blue: 2 }],
      [{ op: 'channel-mix', red: 0, green: 0, blue: 0 }],
    ]) expect(adjustmentsSchema.safeParse(recipe).success).toBe(false);
  });

  it('preflights every intermediate geometry, even if a later step reduces it', () => {
    const image = gray(300, 1, Array(300).fill(100));
    expect(() => applyImageRecipe(image, [
      { op: 'resize', scale: 4 }, { op: 'resize', scale: 4 }, { op: 'resize', scale: 0.25 },
    ])).toThrow('4096');
    // The pixel ceiling is independent of the edge ceiling.
    expect(() => applyImageRecipe({ width: 3000, height: 3000, data: new Uint8Array() }, [
      { op: 'gamma', gamma: 1 },
    ])).toThrow('8 megapixels');
    expect(image.data).toEqual(gray(300, 1, Array(300).fill(100)).data);
  });

  it('uses known box kernels, records composition order and preserves source pixels', () => {
    const image = gray(3, 3, [0, 0, 0, 0, 255, 0, 0, 0, 0]);
    const before = image.data.slice();
    const blurred = applyImageRecipe(image, [{ op: 'blur', radius: 1 }]);
    expect(blurred.image.data).toEqual(gray(3, 3, Array(9).fill(28)).data);
    expect(image.data).toEqual(before);
    const sharpened = applyImageRecipe(gray(3, 3, [100, 100, 100, 100, 160, 100, 100, 100, 100]), [{ op: 'sharpen', amount: 1 }]);
    expect(sharpened.image.data).toEqual(gray(3, 3, [93, 93, 93, 93, 213, 93, 93, 93, 93]).data);
    const ordered = applyImageRecipe(gray(1, 1, [64]), [{ op: 'contrast', factor: 2 }, { op: 'gamma', gamma: 2 }]);
    const reversed = applyImageRecipe(gray(1, 1, [64]), [{ op: 'gamma', gamma: 2 }, { op: 'contrast', factor: 2 }]);
    expect(ordered.image.data[0]).toBe(16);
    expect(reversed.image.data[0]).toBe(129);
    expect(ordered.recipe.steps).toEqual([
      { op: 'contrast', factor: 2, width: 1, height: 1 }, { op: 'gamma', gamma: 2, width: 1, height: 1 },
    ]);
    expect(applyImageRecipe(gray(1, 1, [100]), [{ op: 'local-background', radius: 4, strength: 1 }]).image.data[0]).toBe(235);
    expect(applyImageRecipe(gray(1, 1, [100]), [{ op: 'percentile', low: 0, high: 100 }]).image.data[0]).toBe(100);
    const color = { width: 1, height: 1, data: Uint8Array.of(100, 50, 200, 255) };
    expect(applyImageRecipe(color, [{ op: 'channel-mix', red: 1, green: 0, blue: 0 }]).image.data).toEqual(Uint8Array.of(100, 100, 100, 255));
  });

  it('expands rotation with white padding and resizes using bounded dimensions', () => {
    const rotated = applyImageRecipe(gray(5, 3, Array(15).fill(0)), [{ op: 'rotate', degrees: 15 }]);
    expect([rotated.image.width, rotated.image.height]).toEqual([6, 5]);
    expect(rotated.image.data[0]).toBeGreaterThan(200);
    expect(rotated.image.data[(2 * 6 + 2) * 4]).toBe(0);
    const resized = applyImageRecipe(gray(2, 1, [0, 255]), [{ op: 'resize', scale: 2 }]);
    expect([resized.image.width, resized.image.height]).toEqual([4, 2]);
    expect(Array.from(resized.image.data.filter((_, i) => i % 4 === 0))).toEqual([0, 64, 191, 255, 0, 64, 191, 255]);
  });

  it('preserves byte-identical originals and derives crops solely from the specified source region', () => {
    const source = gray(6, 4, [
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 255, 255, 255, 0, 0, 0, 255, 255, 255,
    ]);
    const bytes = jpeg.encode(source, 100).data;
    const before = bytes.slice();
    expect(renderViews(bytes, ['original'])[0]!.data).toBe(bytes);
    const [result] = renderViews(bytes, ['original'], { x: 0.5, y: 0.5, width: 0.5, height: 0.5 }, [
      { op: 'resize', scale: 2 }, { op: 'gamma', gamma: 1 },
    ]);
    expect(result).toMatchObject({ width: 6, height: 4, sourcePixels: { x: 3, y: 2, width: 3, height: 2 } });
    expect(result!.mimeType).toBe('image/png');
    const decoded = decodePng(result!.data);
    expect(Math.min(...decoded.data.filter((_, i) => i % 4 !== 3))).toBeGreaterThan(245);
    expect(bytes).toEqual(before);
    expect(() => renderViews(bytes, ['original', 'pencil'], undefined, [{ op: 'gamma', gamma: 1 }])).toThrow('one base view');
  });
});

describe('adjusted page view boundaries over MCP', () => {
  it('recovers its render queue after a failed job', async () => {
    const { manifest } = await loadManifest(ROOT, 'course-papers', 'paper-002');
    const page = manifest.pages[0]!;
    let attempts = 0;
    const workspaces = new DocumentWorkspaces(async (...args) => {
      if (attempts++ === 0) throw new Error('synthetic render failure');
      return renderViews(...args);
    });
    const view = () => workspaces.views(ROOT, 'course-papers', 'paper-002', page.index, page.blobHash, ['pencil']);
    await expect(view()).rejects.toThrow('synthetic render failure');
    await expect(view()).resolves.toMatchObject([{ mimeType: 'image/png', width: 24, height: 24 }]);
  });

  it('returns same-page provenance without creating files; cover, stale hash and unsafe recipes stay refused', async () => {
    const project = 'course-papers';
    const document = 'paper-001';
    const { manifest, documentFolder } = await loadManifest(ROOT, project, document);
    const page = manifest.pages[1]!;
    const source = `${documentFolder}/pages/${page.blobHash}.jpg`;
    const before = await readFile(source);
    const files = await readdir(documentFolder);
    const server = createChatscanServer(ROOT);
    const client = new Client({ name: 'adjustment-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);
    const args = { project, document, index: page.index, blobHash: page.blobHash, views: ['original'],
      region: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, adjustments: [{ op: 'resize', scale: 2 }, { op: 'gamma', gamma: 1.2 }] };
    try {
      const result = await client.callTool({ name: 'render_page_views', arguments: args });
      expect(result.isError).toBeFalsy();
      const content = result.content as { type: string; text?: string }[];
      expect(content.map((item) => item.type)).toEqual(['text', 'image']);
      expect(JSON.parse(content[0]!.text!)).toMatchObject({
        project, document, index: page.index, blobHash: page.blobHash, sourceRegion: args.region,
        views: [{ view: 'original', width: 24, height: 24, sourcePixels: { x: 6, y: 6, width: 12, height: 12 },
          recipe: { version: 'chatscan-pixels-v1', steps: [
            { op: 'resize', scale: 2, width: 24, height: 24 }, { op: 'gamma', gamma: 1.2, width: 24, height: 24 },
          ] } }],
      });
      for (const replacement of [
        { index: 0, blobHash: manifest.pages[0]!.blobHash },
        { blobHash: 'a'.repeat(64) },
        { adjustments: [{ op: 'gamma', gamma: 1, path: '/outside/page.jpg' }] },
        { views: ['original', 'pencil'] },
      ]) {
        const refused = await client.callTool({ name: 'render_page_views', arguments: { ...args, ...replacement } });
        expect(refused.isError).toBe(true);
      }
      expect(await readFile(source)).toEqual(before);
      expect(await readdir(documentFolder)).toEqual(files);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('still checks manifest protection after a recipe finishes rendering', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'chatscan-recipe-'));
    try {
      await mkdir(path.join(root, 'course-papers'));
      const folder = path.join(root, 'course-papers', 'paper-001');
      await cp(path.join(ROOT, 'course-papers', 'paper-001'), folder, { recursive: true });
      const { manifest } = await loadManifest(root, 'course-papers', 'paper-001');
      const page = manifest.pages[1]!;
      const workspaces = new DocumentWorkspaces(async (data, views, region, adjustments) => {
        const rendered = renderViews(data, views, region, adjustments);
        const file = path.join(folder, 'manifest.json');
        const raw = JSON.parse(await readFile(file, 'utf8'));
        raw.coverPages = [0, page.index];
        await writeFile(file, JSON.stringify(raw));
        return rendered;
      });
      await expect(workspaces.views(root, 'course-papers', 'paper-001', page.index, page.blobHash,
        ['original'], undefined, false, [{ op: 'gamma', gamma: 1 }])).rejects.toMatchObject({ code: 'cover-hidden' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
