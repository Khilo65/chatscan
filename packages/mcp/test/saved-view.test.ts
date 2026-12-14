import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';

import { loadManifest } from '../src/core.js';
import { renderViews } from '../src/image-views.js';
import { createChatscanServer } from '../src/server.js';
import { DocumentWorkspaces } from '../src/workspace.js';

const ROOT = fileURLToPath(new URL('../fixtures/sync-root', import.meta.url));
const PROJECT = 'course-papers';
const DOCUMENT = 'paper-001';
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'chatscan-save-'));
  await mkdir(path.join(root, PROJECT));
  const folder = path.join(root, PROJECT, DOCUMENT);
  await cp(path.join(ROOT, PROJECT, DOCUMENT), folder, { recursive: true });
  const { manifest } = await loadManifest(root, PROJECT, DOCUMENT);
  return { root, folder, manifest, page: manifest.pages[1]! };
}

describe('managed saved page views', () => {
  it('saves deterministic hash-checked provenance over MCP and reuses concurrent identical results without touching source documents', async () => {
    const { root, folder, page } = await fixture();
    const server = createChatscanServer(root);
    const client = new Client({ name: 'saved-view-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);
    try {
      const sourceFile = path.join(folder, 'pages', page.blobHash + '.jpg');
      const original = await readFile(sourceFile);
      const originalManifest = await readFile(path.join(folder, 'manifest.json'));
      // This is a synthetic user-owned sentinel, never a real transcript.
      await writeFile(path.join(folder, 'transcript.md'), 'Keep this user output');
      const tool = (await client.listTools()).tools.find((item) => item.name === 'save_page_view');
      expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
      const args = { project: PROJECT, document: DOCUMENT, index: page.index, blobHash: page.blobHash, view: 'original',
        region: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, adjustments: [{ op: 'resize', scale: 2 }, { op: 'gamma', gamma: 1.2 }] };
      const call = async (arguments_: Record<string, unknown> = args) => {
        const result = await client.callTool({ name: 'save_page_view', arguments: arguments_ });
        expect(result.isError).toBeFalsy();
        return JSON.parse((result.content as { text: string }[])[0]!.text);
      };
      const [saved, simultaneous] = await Promise.all([call(), call()]);
      expect(simultaneous).toEqual(saved);
      expect(saved).toMatchObject({
        format: 'chatscan-saved-page-view-v1', project: PROJECT, document: DOCUMENT, index: page.index,
        blobHash: page.blobHash, sourceFile, sourceRegion: args.region, width: 24, height: 24,
        mimeType: 'image/png', rendererVersion: 'chatscan-page-views-v3-png',
        recipe: { version: 'chatscan-pixels-v1', steps: [
          { op: 'resize', scale: 2, width: 24, height: 24 }, { op: 'gamma', gamma: 1.2, width: 24, height: 24 },
        ] },
      });
      const agentFolder = path.join(folder, 'processing', 'agent', page.blobHash);
      expect(saved.imageFile).toBe(path.join(agentFolder, saved.recipeDigest + '.png'));
      expect(saved.recipeFile).toBe(path.join(agentFolder, saved.recipeDigest + '.json'));
      expect(hash(await readFile(saved.imageFile))).toBe(saved.imageHash);
      expect((await readFile(saved.imageFile)).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      const provenance = JSON.parse(await readFile(saved.recipeFile, 'utf8'));
      expect(provenance).toMatchObject({ blobHash: page.blobHash, imageHash: saved.imageHash, recipe: saved.recipe, sourceRegion: args.region });
      const imageStats = await stat(saved.imageFile);
      const jsonStats = await stat(saved.recipeFile);
      // Reordered input keys must resolve to the same managed files.
      const repeated = await call({ ...args, region: { height: 0.5, width: 0.5, y: 0.25, x: 0.25 },
        adjustments: [{ scale: 2, op: 'resize' }, { gamma: 1.2, op: 'gamma' }] });
      expect(repeated).toEqual(saved);
      expect((await stat(saved.imageFile)).mtimeMs).toBe(imageStats.mtimeMs);
      expect((await stat(saved.recipeFile)).mtimeMs).toBe(jsonStats.mtimeMs);
      expect((await readdir(agentFolder)).sort()).toEqual([saved.recipeDigest + '.json', saved.recipeDigest + '.png']);
      expect(await readFile(sourceFile)).toEqual(original);
      expect(await readFile(path.join(folder, 'manifest.json'))).toEqual(originalManifest);
      expect(await readFile(path.join(folder, 'transcript.md'), 'utf8')).toBe('Keep this user output');
    } finally {
      await client.close();
      await server.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses modified, incomplete and symlink collisions while preserving their contents', async () => {
    const { root, page } = await fixture();
    const workspaces = new DocumentWorkspaces();
    const save = () => workspaces.save(root, PROJECT, DOCUMENT, page.index, page.blobHash, 'pencil');
    try {
      const saved = await save();
      const originalImage = await readFile(saved.imageFile);
      const originalMetadata = await readFile(saved.recipeFile);
      await writeFile(saved.recipeFile, 'User-owned JSON collision');
      await expect(save()).rejects.toMatchObject({ code: 'bad-path' });
      expect(await readFile(saved.recipeFile, 'utf8')).toBe('User-owned JSON collision');
      expect(await readFile(saved.imageFile)).toEqual(originalImage);

      await writeFile(saved.recipeFile, originalMetadata);
      await writeFile(saved.imageFile, 'User-owned image collision');
      await expect(save()).rejects.toMatchObject({ code: 'bad-path' });
      expect(await readFile(saved.imageFile, 'utf8')).toBe('User-owned image collision');
      expect(await readFile(saved.recipeFile)).toEqual(originalMetadata);

      await rm(saved.recipeFile);
      await expect(save()).rejects.toMatchObject({ code: 'bad-path' });
      expect(await readFile(saved.imageFile, 'utf8')).toBe('User-owned image collision');

      // Only test-created files are removed to inject a symlink attack.
      await rm(saved.imageFile);
      const outside = path.join(root, 'outside.jpg');
      await writeFile(outside, 'Outside content');
      await symlink(outside, saved.imageFile);
      await expect(save()).rejects.toMatchObject({ code: 'bad-path' });
      expect(await readFile(outside, 'utf8')).toBe('Outside content');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses cover changes during rendering and never shares explicit cover authorization between callers', async () => {
    const { root, folder, page, manifest } = await fixture();
    let protect = true;
    const file = path.join(folder, 'manifest.json');
    const originalManifest = await readFile(file);
    const workspaces = new DocumentWorkspaces(async (data, views, region, adjustments) => {
      const result = renderViews(data, views, region, adjustments);
      if (protect) {
        const raw = JSON.parse(originalManifest.toString('utf8'));
        raw.coverPages = [0, page.index];
        await writeFile(file, JSON.stringify(raw));
      }
      return result;
    });
    try {
      await expect(workspaces.save(root, PROJECT, DOCUMENT, page.index, page.blobHash, 'original'))
        .rejects.toMatchObject({ code: 'cover-hidden' });
      expect(await readdir(folder)).not.toContain('processing');
      await writeFile(file, originalManifest);
      protect = false;
      const cover = manifest.pages[0]!;
      const [authorized, unauthorized] = await Promise.allSettled([
        workspaces.save(root, PROJECT, DOCUMENT, cover.index, cover.blobHash, 'original', undefined, true),
        workspaces.save(root, PROJECT, DOCUMENT, cover.index, cover.blobHash, 'original'),
      ]);
      expect(authorized.status).toBe('fulfilled');
      expect(unauthorized.status).toBe('rejected');
      if (unauthorized.status === 'rejected') expect(unauthorized.reason).toMatchObject({ code: 'cover-hidden' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
