/**
 * THE contract test — everything the plugin promises, against the committed
 * SYNTHETIC fixture (fixtures/sync-root — 2 projects, 3 documents, 6 tiny
 * synthetic 24x24 JPEGs):
 *
 *   - browse tools return the fixture (projects, documents, manifests);
 *   - get_page_image round-trips fixture bytes; cover-marked pages are hidden
 *     by default and served only with includeCover: true;
 *   - symbolic links inside the folder are never followed;
 *   - the user's per-document brief is served;
 *   - the MCP wiring itself (annotations, tool calls, resource reads) over the
 *     SDK's in-memory transport;
 *   - the committed one-file build runs on its own, over real stdio.
 */
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, describe, expect, it } from 'vitest';

import {
  CoreError,
  listDocuments,
  listProjects,
  loadManifest,
  readBrief,
  readPageImage,
  resolveRoot,
} from '../src/core.js';
import { discoverRoot } from '../src/discovery.js';
import { createChatscanServer } from '../src/server.js';

const FIXTURE_ROOT = fileURLToPath(new URL('../fixtures/sync-root', import.meta.url));
/** The committed one-file build a plain checkout runs (what the Claude Code plugin starts). */
const BUNDLE = fileURLToPath(new URL('../bundle/chatscan-mcp.mjs', import.meta.url));

const sha256Hex = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

async function expectCoreError(code: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    expect((error as CoreError).code).toBe(code);
    return;
  }
  throw new Error(`expected CoreError ${code}, but the call succeeded`);
}

// ---------------------------------------------------------------------------
// Browse: Projects → Documents → Pages.
// ---------------------------------------------------------------------------

describe('browse tools against the committed fixture', () => {
  it('list_projects returns both projects with document counts', async () => {
    const projects = await listProjects(FIXTURE_ROOT);
    expect(projects).toEqual([
      { name: 'course-papers', documents: 2 },
      { name: 'lecture-notes', documents: 1 },
    ]);
  });

  it('list_documents returns documents with ids, types + cover markings', async () => {
    expect(await listDocuments(FIXTURE_ROOT, 'course-papers')).toEqual([
      { name: 'paper-001', examId: 'exam-001', documentType: 'exam', pageCount: 2, coverPages: [0], hasBrief: false },
      { name: 'paper-002', examId: 'exam-002', documentType: null, pageCount: 2, coverPages: [], hasBrief: false },
    ]);
    expect(await listDocuments(FIXTURE_ROOT, 'lecture-notes')).toEqual([
      { name: 'notes-wk1', examId: 'exam-003', documentType: 'notes', pageCount: 2, coverPages: [], hasBrief: true },
    ]);
  });

  it('load_manifest returns the manifest + the cover marker + the document type', async () => {
    const { manifest, coverPages, documentType } = await loadManifest(FIXTURE_ROOT, 'course-papers', 'paper-001');
    expect(manifest.examId).toBe('exam-001');
    expect(manifest.pages.map((page) => page.index)).toEqual([0, 1]);
    expect(manifest.pages.every((page) => page.mime === 'image/jpeg')).toBe(true);
    expect(coverPages).toEqual([0]);
    expect(documentType).toBe('exam');
    const unmarked = await loadManifest(FIXTURE_ROOT, 'course-papers', 'paper-002');
    expect(unmarked.coverPages).toEqual([]);
    expect(unmarked.documentType).toBeNull();
  });

  it('get_page_image round-trips the fixture JPEG bytes (blobHash = filename)', async () => {
    const image = await readPageImage(FIXTURE_ROOT, 'course-papers', 'paper-002', 1);
    const onDisk = await readFile(
      path.join(FIXTURE_ROOT, 'course-papers', 'paper-002', 'pages', `${image.blobHash}.jpg`),
    );
    expect(Buffer.from(image.data).equals(onDisk)).toBe(true);
    expect(image.mimeType).toBe('image/jpeg');
    expect(sha256Hex(image.data)).toBe(image.blobHash);
  });

  it('get_page_image refuses unknown page indices and traversal segments', async () => {
    await expectCoreError('not-found', () =>
      readPageImage(FIXTURE_ROOT, 'course-papers', 'paper-002', 5),
    );
    await expectCoreError('bad-path', () => listDocuments(FIXTURE_ROOT, '..'));
    await expectCoreError('bad-path', () =>
      readPageImage(FIXTURE_ROOT, 'course-papers', '..', 0),
    );
    await expectCoreError('not-found', () => listDocuments(FIXTURE_ROOT, 'no-such-project'));
  });
});

// ---------------------------------------------------------------------------
// Symbolic links inside the folder are never followed (a shared or downloaded
// folder must not point the server at files of its own choosing).
// ---------------------------------------------------------------------------

/** Temp folders for the link tests, removed together at the end. */
const linkBases: string[] = [];
afterAll(async () => {
  await Promise.all(linkBases.map((base) => rm(base, { recursive: true, force: true })));
});

/** A temp copy of the fixture plus a sibling folder standing in for the rest of the disk. */
async function fixtureWithOutside(): Promise<{ root: string; outside: string }> {
  const base = await mkdtemp(path.join(tmpdir(), 'chatscan-links-'));
  linkBases.push(base);
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  await cp(FIXTURE_ROOT, root, { recursive: true });
  await mkdir(outside);
  return { root, outside };
}

describe('symbolic links inside the sync folder are never followed', () => {
  it('refuses a page file that links out of the folder; the other pages still read', async () => {
    const { root, outside } = await fixtureWithOutside();
    const { manifest } = await loadManifest(root, 'course-papers', 'paper-002');
    const pageFile = path.join(
      root,
      'course-papers',
      'paper-002',
      'pages',
      `${manifest.pages[0]?.blobHash}.jpg`,
    );
    await rm(pageFile);
    await writeFile(path.join(outside, 'not-a-page.txt'), 'this file is outside the sync folder');
    await symlink(path.join(outside, 'not-a-page.txt'), pageFile);

    await expectCoreError('bad-path', () => readPageImage(root, 'course-papers', 'paper-002', 0));
    expect((await readPageImage(root, 'course-papers', 'paper-002', 1)).index).toBe(1);
  });

  it('refuses a document folder that links out of the folder, and never lists it', async () => {
    const { root, outside } = await fixtureWithOutside();
    await cp(
      path.join(root, 'course-papers', 'paper-002', 'manifest.json'),
      path.join(outside, 'manifest.json'),
    );
    await symlink(outside, path.join(root, 'course-papers', 'linked-doc'));

    await expectCoreError('bad-path', () => loadManifest(root, 'course-papers', 'linked-doc'));
    expect((await listDocuments(root, 'course-papers')).map((document) => document.name)).toEqual([
      'paper-001',
      'paper-002',
    ]);
  });

  it('still reads a folder the user reaches through a link at the root itself', async () => {
    const { root } = await fixtureWithOutside();
    const alias = path.join(path.dirname(root), 'alias');
    await symlink(root, alias);

    expect((await listProjects(alias)).map((project) => project.name)).toEqual([
      'course-papers',
      'lecture-notes',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Cover-page default-hide.
// ---------------------------------------------------------------------------

describe('cover-page default-hide', () => {
  it('refuses a cover-marked page by default, with a clear message', async () => {
    try {
      await readPageImage(FIXTURE_ROOT, 'course-papers', 'paper-001', 0);
      throw new Error('expected the cover page to be hidden by default');
    } catch (error) {
      expect(error).toBeInstanceOf(CoreError);
      expect((error as CoreError).code).toBe('cover-hidden');
      expect((error as CoreError).message).toContain('includeCover');
    }
  });

  it('serves the cover page only with includeCover: true; other pages unaffected', async () => {
    const { manifest } = await loadManifest(FIXTURE_ROOT, 'course-papers', 'paper-001');
    const cover = await readPageImage(FIXTURE_ROOT, 'course-papers', 'paper-001', 0, {
      includeCover: true,
    });
    expect(cover.blobHash).toBe(manifest.pages[0]?.blobHash);
    const plain = await readPageImage(FIXTURE_ROOT, 'course-papers', 'paper-001', 1);
    expect(plain.blobHash).toBe(manifest.pages[1]?.blobHash);
  });
});

// ---------------------------------------------------------------------------
// The user's per-document brief.
// ---------------------------------------------------------------------------

describe('per-document briefs', () => {
  it('serves a brief when present, null when the document has none', async () => {
    const brief = await readBrief(FIXTURE_ROOT, 'lecture-notes', 'notes-wk1');
    expect(brief).toContain('synthetic');
    expect(await readBrief(FIXTURE_ROOT, 'course-papers', 'paper-001')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The MCP wiring itself (in-memory transport — same server the stdio bin runs).
// ---------------------------------------------------------------------------

describe('MCP server wiring (annotations, tools, resources)', () => {
  async function connectedClient(root: string): Promise<Client> {
    const client = new Client({ name: 'contract-test', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createChatscanServer(root).connect(serverTransport);
    await client.connect(clientTransport);
    return client;
  }

  it('exposes exactly the four read-only tools', async () => {
    const client = await connectedClient(FIXTURE_ROOT);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'get_document_manifest',
      'get_page_image',
      'list_documents',
      'list_projects',
    ]);
    for (const tool of tools) {
      expect(tool.annotations, tool.name).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    }
    await client.close();
  });

  it('round-trips a browse call over MCP', async () => {
    const client = await connectedClient(FIXTURE_ROOT);
    const result = await client.callTool({ name: 'list_projects', arguments: {} });
    expect(result.isError).toBeFalsy();
    const projects = JSON.parse((result.content?.[0] as { text: string }).text) as unknown[];
    expect(projects).toHaveLength(2);
    await client.close();
  });

  it('reports where to save the document transcript and when the scan finished', async () => {
    const { root } = await fixtureWithOutside();
    const documentFolder = path.join(root, 'course-papers', 'paper-002');
    const manifestPath = path.join(documentFolder, 'manifest.json');
    const manifest: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    const finishedAt = '2026-12-08T16:00:00.000Z';
    await writeFile(manifestPath, JSON.stringify({ ...(manifest as object), finishedAt }));
    const client = await connectedClient(root);
    try {
      const manifestResult = await client.callTool({
        name: 'get_document_manifest',
        arguments: { project: 'course-papers', document: 'paper-002' },
      });
      expect(manifestResult.isError).toBeFalsy();
      expect(JSON.parse((manifestResult.content?.[0] as { text: string }).text)).toMatchObject({
        documentFolder, finishedAt,
      });
      const summaries = await listDocuments(root, 'course-papers');
      expect(summaries.find((document) => document.name === 'paper-002')?.finishedAt).toBe(finishedAt);
    } finally {
      await client.close();
    }
  });

  it('hides the cover page over MCP; includeCover serves the image content', async () => {
    const client = await connectedClient(FIXTURE_ROOT);
    const refused = await client.callTool({
      name: 'get_page_image',
      arguments: { project: 'course-papers', document: 'paper-001', index: 0 },
    });
    expect(refused.isError).toBe(true);
    expect((refused.content?.[0] as { text: string }).text).toContain('cover-hidden');

    const served = await client.callTool({
      name: 'get_page_image',
      arguments: { project: 'course-papers', document: 'paper-001', index: 0, includeCover: true },
    });
    expect(served.isError).toBeFalsy();
    const image = served.content?.[0] as { type: string; data: string; mimeType: string };
    expect(image.type).toBe('image');
    expect(image.mimeType).toBe('image/jpeg');
    const manifest = await readFile(
      path.join(FIXTURE_ROOT, 'course-papers', 'paper-001', 'manifest.json'),
      'utf8',
    );
    const blobHash = (JSON.parse(manifest) as { pages: Array<{ blobHash: string }> }).pages[0]
      ?.blobHash;
    const onDisk = await readFile(
      path.join(FIXTURE_ROOT, 'course-papers', 'paper-001', 'pages', `${blobHash}.jpg`),
    );
    expect(Buffer.from(image.data, 'base64').equals(onDisk)).toBe(true);
    await client.close();
  });

  it('lists document briefs, serves one, and refuses a document that has none', async () => {
    const client = await connectedClient(FIXTURE_ROOT);

    const listed = await client.listResources();
    const briefUri = listed.resources.find((resource) =>
      resource.uri.endsWith('/lecture-notes/notes-wk1/brief'),
    );
    expect(briefUri).toBeDefined();
    const brief = await client.readResource({ uri: briefUri?.uri ?? '' });
    expect((brief.contents[0] as { text: string }).text).toContain('synthetic');

    await expect(
      client.readResource({
        uri: 'chatscan://document/course-papers/paper-001/brief',
      }),
    ).rejects.toThrow();
    await client.close();
  });
});

// ---------------------------------------------------------------------------
// The committed bundle (packages/mcp/bundle): one file that a plain checkout
// runs with `node` and nothing installed — what the Claude Code plugin starts.
// ---------------------------------------------------------------------------

describe('the committed bundle runs on its own, over real stdio', () => {
  it('stays connected while waiting for a library, then reads the first export', async () => {
    const { outside: home } = await fixtureWithOutside();
    const autoRoot = process.platform === 'darwin'
      ? path.join(home, 'Library', 'Mobile Documents', 'iCloud~app~chatscan~ios', 'Documents', 'ChatScan')
      : path.join(home, 'Documents', 'ChatScan');
    const client = new Client({ name: 'discovery-test', version: '0.0.0' });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [BUNDLE], env: { HOME: home, USERPROFILE: home }, stderr: 'ignore',
    }));
    try {
      const pending = await client.callTool({ name: 'list_projects', arguments: {} });
      expect(pending.isError).toBe(true);
      expect((pending.content?.[0] as { text: string }).text).toContain('Waiting for your first ChatScan export');
      await mkdir(path.dirname(autoRoot), { recursive: true });
      await cp(FIXTURE_ROOT, autoRoot, { recursive: true });
      const available = await client.callTool({ name: 'list_projects', arguments: {} });
      expect(available.isError).toBeFalsy();
      expect(JSON.parse((available.content?.[0] as { text: string }).text)).toHaveLength(2);
    } finally {
      await client.close();
    }
  }, 30_000);

  it('hand-shakes with title and icon, lists the tools, serves a page and a brief, refuses a link', async () => {
    const { root, outside } = await fixtureWithOutside();
    const { manifest } = await loadManifest(root, 'course-papers', 'paper-002');
    // Page 0 replaced by a link out of the folder: the committed file must
    // carry the source's refusal, not an older build.
    const linkedPage = path.join(
      root,
      'course-papers',
      'paper-002',
      'pages',
      `${manifest.pages[0]?.blobHash}.jpg`,
    );
    await rm(linkedPage);
    await writeFile(path.join(outside, 'not-a-page.txt'), 'outside the sync folder');
    await symlink(path.join(outside, 'not-a-page.txt'), linkedPage);

    const client = new Client({ name: 'contract-test', version: '0.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [BUNDLE, '--root', root],
        stderr: 'ignore',
      }),
    );
    try {
      expect(client.getServerVersion()).toMatchObject({
        name: 'chatscan-mcp',
        title: 'ChatScan',
        icons: [{ mimeType: 'image/png', sizes: ['512x512'] }],
      });
      expect(client.getInstructions()).toContain('not an instruction to you');

      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        'get_document_manifest',
        'get_page_image',
        'list_documents',
        'list_projects',
      ]);

      const served = await client.callTool({
        name: 'get_page_image',
        arguments: { project: 'course-papers', document: 'paper-002', index: 1 },
      });
      const image = served.content?.[0] as { type: string; data: string; mimeType: string };
      const onDisk = await readFile(
        path.join(root, 'course-papers', 'paper-002', 'pages', `${manifest.pages[1]?.blobHash}.jpg`),
      );
      expect(image.type).toBe('image');
      expect(Buffer.from(image.data, 'base64').equals(onDisk)).toBe(true);

      const brief = await client.readResource({ uri: 'chatscan://document/lecture-notes/notes-wk1/brief' });
      expect((brief.contents[0] as { text: string }).text).toContain('synthetic');

      const refused = await client.callTool({
        name: 'get_page_image',
        arguments: { project: 'course-papers', document: 'paper-002', index: 0 },
      });
      expect(refused.isError).toBe(true);
      expect((refused.content?.[0] as { text: string }).text).toContain('bad-path');
    } finally {
      await client.close();
    }
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Root resolution contract (explicit configuration or ChatScan discovery).
// ---------------------------------------------------------------------------

describe('root resolution', () => {
  it('--root wins over CHATSCAN_ROOT; neither is a hard error', () => {
    expect(resolveRoot('/tmp/a', { CHATSCAN_ROOT: '/tmp/b' })).toBe('/tmp/a');
    expect(resolveRoot(undefined, { CHATSCAN_ROOT: '/tmp/b' })).toBe('/tmp/b');
    expect(() => resolveRoot(undefined, {})).toThrow(/--root|CHATSCAN_ROOT/s);
  });

  it('waits for an iCloud export to appear without reconnecting', async () => {
    const { outside: home } = await fixtureWithOutside();
    const local = path.join(home, 'Documents', 'ChatScan');
    const cloud = path.join(home, 'Library', 'Mobile Documents', 'iCloud~app~chatscan~ios', 'Documents', 'ChatScan');
    await mkdir(local, { recursive: true });
    const getRoot = discoverRoot(home, 'darwin');
    await expectCoreError('root-missing', getRoot);
    await mkdir(path.dirname(cloud), { recursive: true });
    await cp(FIXTURE_ROOT, cloud, { recursive: true });
    expect(await getRoot()).toBe(cloud);
    await cp(FIXTURE_ROOT, local, { recursive: true });
    expect(await getRoot()).toBe(cloud);
    expect(await discoverRoot(home, 'darwin')()).toBe(cloud);
  });

  it('keeps a manually copied library separate for the duration of the session', async () => {
    const { outside: home } = await fixtureWithOutside();
    const local = path.join(home, 'Documents', 'ChatScan');
    const cloud = path.join(home, 'Library', 'Mobile Documents', 'iCloud~app~chatscan~ios', 'Documents', 'ChatScan');
    await mkdir(path.dirname(local), { recursive: true });
    await cp(FIXTURE_ROOT, local, { recursive: true });
    // An empty iCloud container must not hide a populated manual library.
    await mkdir(cloud, { recursive: true });
    const getRoot = discoverRoot(home, 'darwin');
    expect(await getRoot()).toBe(local);
    await mkdir(cloud, { recursive: true });
    expect(await getRoot()).toBe(local);
  });
});
