import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { CoreError, loadManifest } from '../src/core.js';
import { readDocumentFile } from '../src/document-files.js';
import { LibraryAccess } from '../src/library-access.js';
import { createChatscanServer } from '../src/server.js';

const FIXTURE = fileURLToPath(new URL('../fixtures/sync-root', import.meta.url));
const project = 'course-papers', document = 'paper-002';
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
async function setup(phone = false) {
  const root = await mkdtemp(path.join(tmpdir(), 'chatscan-server-files-'));
  await cp(FIXTURE, root, { recursive: true });
  const access = new LibraryAccess(root, { roots: [{ id: 'selected', root, storage: 'local' }] });
  const selected = { id: 'selected', root, storage: phone ? 'phone' as const : 'local' as const };
  if (phone) vi.spyOn(access, 'prepare').mockResolvedValue(selected);
  const server = createChatscanServer(root, undefined, access);
  const client = new Client({ name: 'server-files-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a); await client.connect(b);
  const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  const close = async () => { await client.close(); await server.close(); await rm(root, { recursive: true, force: true }); };
  return { root, access, selected, call, close };
}
const json = (result: Awaited<ReturnType<Client['callTool']>>) => JSON.parse((result.content as { text: string }[])[0]!.text);

describe('safe document files over MCP', () => {
  it('selects a library, saves one transcript, requires a current hash to update, and rejects unsafe sources', async () => {
    const { root, call, close } = await setup();
    const args = { library: 'selected', project, document, path: 'transcript.md' };
    try {
      expect(json(await call('list_libraries'))).toMatchObject([{ id: 'selected', storage: 'local' }]);
      expect((await call('list_documents', { library: 'missing', project })).isError).toBe(true);
      const saved = await call('save_document_file', { ...args, text: '# One transcript\n' });
      expect(saved.isError).toBeFalsy();
      const read = await call('read_document_file', args);
      expect(json(read)).toMatchObject({ text: '# One transcript\n', sha256: json(saved).sha256 });
      expect((await call('save_document_file', { ...args, text: 'Overwrite?' })).isError).toBe(true);
      expect((await call('save_document_file', { ...args, text: '# Updated\n', expectedSha256: json(read).sha256 })).isError).toBeFalsy();
      const unsafe = ['/etc/passwd', '../transcript.md', 'pages/one.jpg', 'processing/../../transcript.md'];
      for (const sourcePath of unsafe) {
        expect((await call('save_document_file', { ...args, path: 'copy.md', sourcePath })).isError).toBe(true);
      }
      expect((await call('save_document_file', { ...args, path: 'manifest.json', text: '{}' })).isError).toBe(true);
      expect((await call('save_document_file', { ...args, path: 'copy.md', text: 'x', sourcePath: 'processing/x.md' })).isError).toBe(true);
      const folder = path.join(root, project, document);
      await mkdir(path.join(folder, 'processing'), { recursive: true });
      await writeFile(path.join(folder, 'processing', 'notes.md'), 'local result');
      const copied = await call('save_document_file', { ...args, path: 'notes.md', sourcePath: 'processing/notes.md' });
      expect(copied.isError).toBeFalsy();
      expect(await readFile(path.join(folder, 'notes.md'), 'utf8')).toBe('local result');
      const cover = await loadManifest(root, project, 'paper-001');
      const hidden = await call('read_document_file', { library: 'selected', project, document: 'paper-001', path: `pages/${cover.manifest.pages[0]!.blobHash}.jpg` });
      expect(hidden.isError).toBe(true);
      expect((hidden.content as { text: string }[])[0]!.text).toContain('cover-hidden');
    } finally { await close(); }
  });

  it('uploads managed page image and provenance to the phone, reuses exact retries, and preserves a conflicting phone file', async () => {
    const { root, access, call, close } = await setup(true);
    const remote = new Map<string, Buffer>();
    vi.spyOn(access, 'read').mockImplementation(async (_library, _project, _document, file) => {
      const bytes = remote.get(file);
      if (!bytes) throw new CoreError('not-found', 'Missing');
      return { base64: bytes.toString('base64'), sha256: digest(bytes), mimeType: 'application/octet-stream', bytes: bytes.length };
    });
    const save = vi.spyOn(access, 'save').mockImplementation(async (_library, _project, _document, file, data) => {
      expect(remote.has(file)).toBe(false);
      remote.set(file, Buffer.from(data));
      return { path: file, sha256: digest(data), bytes: data.length };
    });
    try {
      const { manifest } = await loadManifest(root, project, document);
      const args = { library: 'selected', project, document, index: 0, blobHash: manifest.pages[0]!.blobHash, view: 'original' };
      const saved = await call('save_page_view', args);
      expect(saved.isError).toBeFalsy();
      expect(save).toHaveBeenCalledTimes(2);
      expect((await call('save_page_view', args)).isError).toBeFalsy();
      expect(save).toHaveBeenCalledTimes(2);
      const first = [...remote.keys()][0]!;
      expect((await readDocumentFile(root, project, document, first)).sha256).toBe(digest(remote.get(first)!));
      remote.set(first, Buffer.from('User changed remote image'));
      const collision = await call('save_page_view', args);
      expect(collision.isError).toBe(true);
      expect(remote.get(first)!.toString()).toBe('User changed remote image');
      expect(save).toHaveBeenCalledTimes(2);
    } finally { await close(); }
  });
});
