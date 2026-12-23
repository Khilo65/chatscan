import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { LibraryAccess } from '../src/library-access.js';
import { CoreError, loadManifest, readPageImage } from '../src/core.js';
import { readDocumentFile, saveDocumentFile } from '../src/document-files.js';
import { PhoneBroker } from '../src/phone-broker.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createChatscanServer } from '../src/server.js';

const fixture = fileURLToPath(new URL('../fixtures/sync-root', import.meta.url));
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function setup(cover = false) {
  const directory = await mkdtemp(join(tmpdir(), 'chatscan-library-test-')); temporary.push(directory);
  const phone = join(directory, 'phone'); await cp(fixture, phone, { recursive: true });
  const project = 'course-papers', document = cover ? 'paper-001' : 'paper-002';
  const raw = JSON.parse(await readFile(join(phone, project, document, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(join(phone, project, document, 'brief.md'), 'Synthetic user brief');
  let connected = true;
  const requests: string[] = [];
  const broker = {
    listConnections: () => connected ? [{ id: 'test-phone', project: { id: project, name: 'My project' }, state: 'online', deviceName: 'Synthetic phone', libraryId: 'store', connectedAt: new Date().toISOString() }] : [],
    request: async (_id: string, operation: string, args: Record<string, unknown> = {}) => {
      requests.push(operation);
      if (operation === 'inventory') return { index: { projects: [{ id: project, documents: [document] }], names: { [document]: 'Document 2' }, numbers: { [document]: 2 } }, documents: [{ project, document, manifest: raw, hasBrief: true }] };
      if (args.project !== project || args.document !== document) throw new Error('out of scope');
      if (operation === 'read') return readDocumentFile(phone, project, document, args.path as string);
      return saveDocumentFile(phone, project, document, args.path as string, Buffer.from(args.base64 as string, 'base64'), args.expectedSha256 as string | null);
    },
  } as unknown as PhoneBroker;
  broker.close = async () => undefined;
  const access = new LibraryAccess(async () => { throw new CoreError('root-missing', 'none'); }, { broker, cacheRoot: join(directory, 'cache') });
  return { access, phone, project, document, requests, disconnect: () => { connected = false; }, raw };
}

it('reads ordered phone pages on demand and saves one transcript to the actual document folder', async () => {
  const { access, phone, project, document, requests, disconnect } = await setup();
  expect(await access.libraries()).toEqual([expect.objectContaining({ id: 'phone:test-phone', storage: 'phone' })]);
  const selected = await access.prepare('phone:test-phone', project, document, { index: 1 });
  expect(requests.filter(item => item === 'read')).toHaveLength(1);
  const manifest = await loadManifest(selected.root, project, document);
  expect(manifest.manifest.pages.map(page => page.index)).toEqual([0, 1]);
  expect((await readPageImage(selected.root, project, document, 1)).data).toEqual((await readPageImage(phone, project, document, 1)).data);
  await access.prepare('phone:test-phone', project, document, { allPages: true });
  const result = await access.save('phone:test-phone', project, document, 'transcript.md', Buffer.from('## Page 1\nfirst\n## Page 2\nsecond\n'));
  expect(requests.slice(-2)).toEqual(['write', 'read']);
  expect((await access.read('phone:test-phone', project, document, 'transcript.md')).sha256).toBe(result.sha256);
  expect(await readFile(join(phone, project, document, 'transcript.md'), 'utf8')).toContain('## Page 2');
  const processing = join(selected.root, project, document, 'processing');
  await mkdir(processing, { recursive: true });
  await writeFile(join(processing, 'notes.md'), 'Local agent work');
  await writeFile(join(phone, project, document, 'processing-notes.md'), 'Phone work');
  await access.save('phone:test-phone', project, document, 'processing/notes.md', Buffer.from('Phone version'));
  await writeFile(join(processing, 'notes.md'), 'Unsaved local changes');
  expect(Buffer.from((await access.read('phone:test-phone', project, document, 'processing/notes.md')).base64, 'base64').toString()).toBe('Phone version');
  expect(await readFile(join(processing, 'notes.md'), 'utf8')).toBe('Unsaved local changes');
  await expect(access.save('phone:test-phone', project, document, 'transcript.md', Buffer.from('overwrite'))).rejects.toMatchObject({ code: 'file-conflict' });
  await writeFile(join(phone, project, document, 'transcript.md'), 'External edit');
  await expect(access.save('phone:test-phone', project, document, 'transcript.md', Buffer.from('stale'), result.sha256)).rejects.toMatchObject({ code: 'file-conflict' });
  await expect(access.save('phone:test-phone', project, document, 'manifest.json', Buffer.from('{}'))).rejects.toMatchObject({ code: 'bad-path' });
  await expect(access.read('phone:test-phone', project, document, '../manifest.json')).rejects.toMatchObject({ code: 'bad-path' });
  await expect(access.prepare('phone:test-phone', 'other-project', document)).rejects.toMatchObject({ code: 'not-found' });
  disconnect();
  await expect(access.read('phone:test-phone', project, document, 'transcript.md')).rejects.toMatchObject({ code: 'connection-unavailable' });
});

it('advertises phone briefs without downloading content, then serves only the requested brief over MCP', async () => {
  const { access, project, document, requests } = await setup();
  const server = createChatscanServer('unused-default', undefined, access);
  const client = new Client({ name: 'phone-brief-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(a); await client.connect(b);
    const resources = await client.listResources();
    expect(resources.resources).toHaveLength(1);
    expect(requests.filter(item => item === 'read')).toHaveLength(0);
    const docs = await client.callTool({ name: 'list_documents', arguments: { library: 'phone:test-phone', project } });
    expect(JSON.parse((docs.content as { text: string }[])[0]!.text)[0].hasBrief).toBe(true);
    const result = await client.readResource({ uri: `chatscan://document/${project}/${document}/brief` });
    expect(result.contents[0]).toMatchObject({ text: 'Synthetic user brief' });
    expect(requests.filter(item => item === 'read')).toHaveLength(1);
  } finally { await client.close(); await server.close(); }
});

it('generic file reads cannot bypass cover authorization, locally or over Wi-Fi', async () => {
  const { access, phone, project, document, requests } = await setup(true);
  const { manifest } = await loadManifest(phone, project, document);
  const file = `pages/${manifest.pages[0]!.blobHash}.jpg`;
  await expect(access.read('phone:test-phone', project, document, file)).rejects.toMatchObject({ code: 'cover-hidden' });
  expect(requests.filter(item => item === 'read')).toHaveLength(0);
  await expect(access.read('phone:test-phone', project, document, file, true)).resolves.toMatchObject({ mimeType: 'image/jpeg' });
  const local = new LibraryAccess(phone);
  await expect(local.read(undefined, project, document, file)).rejects.toMatchObject({ code: 'cover-hidden' });
  await local.close();
});
