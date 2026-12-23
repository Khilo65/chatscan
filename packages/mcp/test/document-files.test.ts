import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_DOCUMENT_READ_BYTES, MAX_DOCUMENT_WRITE_BYTES, readDocumentFile, saveDocumentFile, validateOutputPath,
} from '../src/document-files.js';

const temporaryRoots: string[] = [];
const bytes = (value: string) => Buffer.from(value, 'utf8');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'chatscan-document-files-'));
  temporaryRoots.push(root);
  const folder = path.join(root, 'project-001', 'doc-001');
  await mkdir(path.join(folder, 'pages'), { recursive: true });
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify({
    examId: 'doc-001', captureSessionId: 'session-001', pages: [],
  }));
  return { root, folder };
}

afterEach(async () => { await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

describe('document result files', () => {
  it('saves one transcript beside the manifest, reads it and deliberately updates it', async () => {
    const { root, folder } = await fixture();
    const manifest = await readFile(path.join(folder, 'manifest.json'));
    const saved = await saveDocumentFile(root, 'project-001', 'doc-001', 'transcript.md', bytes('# Pages\n1\n2'));
    expect(saved).toEqual({ path: 'transcript.md', sha256: hash('# Pages\n1\n2'), bytes: 11 });
    const read = await readDocumentFile(root, 'project-001', 'doc-001', 'transcript.md');
    expect(Buffer.from(read.base64, 'base64').toString()).toBe('# Pages\n1\n2');
    expect(read.mimeType).toBe('text/markdown');
    expect(read.sha256).toBe(saved.sha256);
    expect((await stat(path.join(folder, 'transcript.md'))).mode & 0o777).toBe(0o600);
    await saveDocumentFile(root, 'project-001', 'doc-001', 'transcript.md', bytes('corrected'), read.sha256);
    expect(await readFile(path.join(folder, 'transcript.md'), 'utf8')).toBe('corrected');
    expect(await readFile(path.join(folder, 'manifest.json'))).toEqual(manifest);
    expect((await readdir(folder)).filter((file) => file.startsWith('.chatscan-save-'))).toEqual([]);
  });

  it('requires a current hash for replacement and keeps existing bytes on conflict', async () => {
    const { root, folder } = await fixture();
    await writeFile(path.join(folder, 'transcript.md'), 'human correction');
    for (const expected of [undefined, null, hash('older version')]) {
      await expect(saveDocumentFile(root, 'project-001', 'doc-001', 'transcript.md', bytes('overwrite'), expected))
        .rejects.toMatchObject({ code: 'file-conflict' });
    }
    await expect(saveDocumentFile(root, 'project-001', 'doc-001', 'missing.md', bytes('new'), hash('deleted')))
      .rejects.toMatchObject({ code: 'file-conflict' });
    expect(await readFile(path.join(folder, 'transcript.md'), 'utf8')).toBe('human correction');
  });

  it('allows only one of two concurrent creations or same-revision updates', async () => {
    const { root, folder } = await fixture();
    const create = await Promise.allSettled(['one', 'two'].map((content) =>
      saveDocumentFile(root, 'project-001', 'doc-001', 'transcript.md', bytes(content))));
    expect(create.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const original = await readFile(path.join(folder, 'transcript.md'), 'utf8');
    const update = await Promise.allSettled(['three', 'four'].map((content) =>
      saveDocumentFile(root, 'project-001', 'doc-001', 'transcript.md', bytes(content), hash(original))));
    expect(update.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  });

  it('rejects traversal, hidden, reserved and executable output paths', async () => {
    const { root } = await fixture();
    for (const file of ['../outside.md', '/tmp/output.md', 'a//b.md', 'a/./b.md', 'a\\b.md',
      '.env', 'a/.secret.md', 'a/ b.md', 'C:/output.md', 'a%2fb.md', 'manifest.json', 'INDEX.JSON',
      'pages/output.md', 'originals/note.txt', 'sync-conflicts/note.md', 'processing/index.json', 'run.sh',
      'NUL.txt', 'AUX/output.md', 'com1.csv', 'pages./output.md', 'file?.txt']) {
      expect(() => validateOutputPath(file)).toThrow();
      await expect(saveDocumentFile(root, 'project-001', 'doc-001', file, bytes('x'))).rejects.toMatchObject({ code: 'bad-path' });
    }
    expect(validateOutputPath('processing/agent/field.png')).toBe('processing/agent/field.png');
    await expect(readDocumentFile(root, 'project-001', 'doc-001', '../manifest.json')).rejects.toMatchObject({ code: 'bad-path' });
  });

  it('refuses linked files, linked parents and unrecognized document folders', async () => {
    const { root, folder } = await fixture();
    const outside = path.join(root, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'private.md'), 'preserve');
    await symlink(path.join(outside, 'private.md'), path.join(folder, 'transcript.md'));
    await symlink(outside, path.join(folder, 'results'));
    await expect(readDocumentFile(root, 'project-001', 'doc-001', 'transcript.md')).rejects.toMatchObject({ code: 'bad-path' });
    await expect(saveDocumentFile(root, 'project-001', 'doc-001', 'transcript.md', bytes('x'))).rejects.toMatchObject({ code: 'bad-path' });
    await expect(saveDocumentFile(root, 'project-001', 'doc-001', 'results/new.md', bytes('x'))).rejects.toMatchObject({ code: 'bad-path' });
    await expect(saveDocumentFile(root, 'project-001', 'other-doc', 'transcript.md', bytes('x'))).rejects.toMatchObject({ code: 'not-found' });
    await expect(saveDocumentFile(root, '../outside', 'doc-001', 'transcript.md', bytes('x'))).rejects.toMatchObject({ code: 'bad-path' });
    expect(await readFile(path.join(outside, 'private.md'), 'utf8')).toBe('preserve');
  });

  it('bounds file IO and permits source reads without source writes', async () => {
    const { root, folder } = await fixture();
    await saveDocumentFile(root, 'project-001', 'doc-001', 'results/check.json', bytes('{}'));
    expect(await readFile(path.join(folder, 'results/check.json'), 'utf8')).toBe('{}');
    expect((await readDocumentFile(root, 'project-001', 'doc-001', 'manifest.json')).mimeType).toBe('application/json');
    await expect(saveDocumentFile(root, 'project-001', 'doc-001', 'large.txt', new Uint8Array(MAX_DOCUMENT_WRITE_BYTES + 1)))
      .rejects.toMatchObject({ code: 'file-too-large' });
    await writeFile(path.join(folder, 'large.txt'), '');
    await truncate(path.join(folder, 'large.txt'), MAX_DOCUMENT_READ_BYTES + 1);
    await expect(readDocumentFile(root, 'project-001', 'doc-001', 'large.txt')).rejects.toMatchObject({ code: 'file-too-large' });
  });
});
