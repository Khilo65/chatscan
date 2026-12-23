/** Library selection and an on-demand working copy of a phone-approved project. */
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { z } from 'zod';
import { CaptureManifest } from '@chatscan/schema';
import { CoreError, listProjects, loadManifest, refuseLinks, safeJoin } from './core.js';
import { MAX_DOCUMENT_READ_BYTES, MAX_DOCUMENT_WRITE_BYTES, readDocumentFile, saveDocumentFile, validateOutputPath } from './document-files.js';
import type { SharedCompanion } from './companion.js';
import { showPairing } from './pairing-window.js';
import { PhoneBroker } from './phone-broker.js';

export interface Library { id: string; root: string; storage: 'local' | 'icloud' | 'phone'; connectionId?: string }
interface Options {
  roots?: { id: string; root: string; storage: 'local' | 'icloud' }[];
  broker?: PhoneBroker | SharedCompanion;
  cacheRoot?: string;
}
const controls = (value: string): boolean => [...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const segment = z.string().min(1).max(128).refine(value => !/[\\/:%]/.test(value) && !controls(value) && !value.startsWith('.') && value.trim() === value);
const inventorySchema = z.object({
  index: z.record(z.unknown()),
  documents: z.array(z.object({ project: segment, document: segment, manifest: z.record(z.unknown()), hasBrief: z.boolean().optional() })).max(5000),
});
const readSchema = z.object({ base64: z.string().max(4 * Math.ceil(MAX_DOCUMENT_READ_BYTES / 3)), sha256: z.string().regex(/^[a-f0-9]{64}$/), mimeType: z.string().max(128) });
const savedSchema = z.object({ path: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().nonnegative().max(MAX_DOCUMENT_WRITE_BYTES) });
const hash = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

export class LibraryAccess {
  private readonly getRoot: () => Promise<string>;
  private readonly broker: PhoneBroker | SharedCompanion;
  private readonly cacheRoot: string;
  private readonly inventories = new Map<string, Set<string>>();
  private readonly briefs = new Map<string, Set<string>>();
  private readonly refreshes = new Map<string, Promise<void>>();
  constructor(root: string | (() => Promise<string>), private readonly options: Options = {}) {
    this.getRoot = typeof root === 'string' ? async () => root : root;
    this.broker = options.broker ?? new PhoneBroker();
    this.cacheRoot = options.cacheRoot ?? path.join(homedir(), '.chatscan', 'phone-workspaces');
  }
  async connect(host?: string) {
    const offer = await this.broker.pair({ host });
    return 'qrPng' in offer ? showPairing(offer) : offer;
  }
  async connections() { return this.broker.listConnections(); }
  hasBrief(library: Library, project: string, document: string): boolean | undefined {
    return library.storage === 'phone' ? this.briefs.get(library.id)?.has(`${project}/${document}`) ?? false : undefined;
  }
  disconnect(id?: string): Promise<void> { return this.broker.disconnect(id); }
  close(): Promise<void> { return this.broker.close(); }
  private async request(connection: string, operation: 'inventory' | 'read' | 'write', args?: Record<string, unknown>): Promise<Record<string, unknown>> {
    try { return await this.broker.request(connection, operation, args); }
    catch (error) {
      if (error instanceof CoreError) throw error;
      const code = (error as { code?: string }).code;
      const allowed = ['not-found', 'bad-path', 'file-conflict', 'file-too-large', 'connection-unavailable'] as const;
      const known = allowed.find(value => value === code);
      if (known) throw new CoreError(known, error instanceof Error ? error.message : 'Phone operation refused.');
      throw new CoreError('connection-unavailable', error instanceof Error ? error.message : 'Phone operation failed.');
    }
  }

  async libraries(): Promise<object[]> {
    const local = await this.filesystemLibraries();
    return [
      ...await Promise.all(local.map(async library => ({ ...library, projects: (await listProjects(library.root)).length, state: 'available' }))),
      ...(await this.connections()).map(connection => ({ id: `phone:${connection.id}`, storage: 'phone', state: connection.state,
        deviceName: connection.deviceName, project: connection.project, connectionId: connection.id,
        note: 'Foreground phone connection. Requested files are copied to this computer; save results with save_document_file.' })),
    ];
  }
  private async filesystemLibraries(): Promise<Library[]> {
    if (this.options.roots) {
      const result: Library[] = [];
      for (const library of this.options.roots) {
        try { await listProjects(library.root); result.push(library); }
        catch (error) { if (!(error instanceof CoreError && error.code === 'root-missing')) throw error; }
      }
      return result;
    }
    try { return [{ id: 'default', root: await this.getRoot(), storage: 'local' }]; }
    catch (error) { if (error instanceof CoreError && error.code === 'root-missing') return []; throw error; }
  }
  async resolve(id?: string): Promise<Library> {
    if (id?.startsWith('phone:')) {
      const connectionId = id.slice(6);
      if (!(await this.connections()).some(connection => connection.id === connectionId && connection.state === 'online')) {
        throw new CoreError('connection-unavailable', 'Open ChatScan on the paired phone, or pair it again.');
      }
      const library: Library = { id, root: safeJoin(this.cacheRoot, segment.parse(connectionId)), storage: 'phone', connectionId };
      await this.refresh(library);
      return library;
    }
    const libraries = await this.filesystemLibraries();
    if (id !== undefined) {
      const library = libraries.find(item => item.id === id);
      if (!library) throw new CoreError('root-missing', 'Library unavailable; call list_libraries to choose an available library.');
      return library;
    }
    // Keep the historical default selection for existing installations.
    try {
      const root = await this.getRoot();
      return libraries.find(item => path.resolve(item.root) === path.resolve(root)) ?? { id: 'default', root, storage: 'local' };
    } catch (error) {
      if (!(error instanceof CoreError && error.code === 'root-missing')) throw error;
      const phones = (await this.connections()).filter(connection => connection.state === 'online');
      if (phones.length === 1) return this.resolve(`phone:${phones[0]!.id}`);
      throw new CoreError('root-missing', 'No default library. Use list_libraries or connect_phone to pair a phone.');
    }
  }
  private async metadata(root: string, file: string, data: Uint8Array): Promise<void> {
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    await refuseLinks(this.cacheRoot, file);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await refuseLinks(this.cacheRoot, file);
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
      await refuseLinks(this.cacheRoot, file);
      await fs.rename(temporary, file);
    } finally { await fs.unlink(temporary).catch(() => undefined); }
  }
  private refresh(library: Library): Promise<void> {
    const existing = this.refreshes.get(library.id);
    if (existing) return existing;
    const promise = this.refreshNow(library).finally(() => { this.refreshes.delete(library.id); });
    this.refreshes.set(library.id, promise);
    return promise;
  }
  private async refreshNow(library: Library): Promise<void> {
    const connection = (await this.connections()).find(item => item.id === library.connectionId);
    if (!connection) throw new CoreError('connection-unavailable', 'Phone disconnected.');
    const raw = await this.request(connection.id, 'inventory');
    if (Buffer.byteLength(JSON.stringify(raw)) > 2 * 1024 * 1024) throw new CoreError('file-too-large', 'Phone inventory exceeds 2 MiB.');
    const inventory = inventorySchema.parse(raw);
    const members = new Set<string>();
    // Validate the entire inventory before exposing any of it.
    for (const entry of inventory.documents) {
      if (entry.project !== connection.project.id || members.has(`${entry.project}/${entry.document}`)) throw new CoreError('bad-path', 'Invalid phone inventory scope.');
      CaptureManifest.parse(entry.manifest);
      members.add(`${entry.project}/${entry.document}`);
    }
    for (const entry of inventory.documents) {
      await this.metadata(library.root, safeJoin(library.root, entry.project, entry.document, 'manifest.json'), Buffer.from(JSON.stringify(entry.manifest)));
      await loadManifest(library.root, entry.project, entry.document); // validate cover markings too
    }
    // Remove only metadata this connection generated; requested image/result copies are retained.
    for (const previous of this.inventories.get(library.id) ?? []) {
      if (!members.has(previous)) {
        const file = safeJoin(library.root, ...previous.split('/'), 'manifest.json');
        await refuseLinks(this.cacheRoot, file);
        await fs.unlink(file).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
      }
    }
    // Project/document membership always comes from the selected inventory, never extra index entries.
    const index = { ...inventory.index, projects: [{ id: connection.project.id, name: connection.project.name, documents: inventory.documents.map(entry => entry.document) }] };
    await this.metadata(library.root, safeJoin(library.root, 'index.json'), Buffer.from(JSON.stringify(index)));
    this.inventories.set(library.id, members);
    this.briefs.set(library.id, new Set(inventory.documents.filter(entry => entry.hasBrief).map(entry => `${entry.project}/${entry.document}`)));
  }
  async prepare(id: string | undefined, project: string, document: string, options: { index?: number; allPages?: boolean; includeCover?: boolean; path?: string } = {}): Promise<Library> {
    const library = await this.resolve(id);
    if (library.storage === 'phone' && !this.inventories.get(library.id)?.has(`${project}/${document}`)) throw new CoreError('not-found', 'Document is outside the phone-approved inventory.');
    const { manifest, coverPages } = await loadManifest(library.root, project, document);
    if (library.storage !== 'phone') return library;
    for (const page of manifest.pages) {
      if (!options.allPages && page.index !== options.index) continue;
      if (coverPages.includes(page.index) && !options.includeCover) {
        if (!options.allPages) throw new CoreError('cover-hidden', 'Cover page requires explicit authorization.');
        continue;
      }
      await this.fetch(library, project, document, `pages/${page.blobHash}.jpg`, page.blobHash);
    }
    if (options.path !== undefined) {
      await this.checkCover(library, project, document, options.path, options.includeCover);
      await this.fetch(library, project, document, options.path);
    }
    return library;
  }
  private async checkCover(library: Library, project: string, document: string, file: string, includeCover?: boolean): Promise<void> {
    const { manifest, coverPages } = await loadManifest(library.root, project, document);
    const lower = file.toLowerCase();
    if (!includeCover && manifest.pages.some(page => coverPages.includes(page.index) && (lower.includes(page.blobHash) || page.source !== undefined && lower.includes(page.source.blobHash)))) {
      throw new CoreError('cover-hidden', 'This file belongs to a cover page; explicit authorization is required.');
    }
  }
  private async fetch(library: Library, project: string, document: string, file: string, expectedHash?: string): Promise<void> {
    // The local reader validates the path before it is ever sent to the phone.
    const target = safeJoin(library.root, project, document, ...file.split('/'));
    this.validateReadPath(file);
    await refuseLinks(this.cacheRoot, target);
    if (expectedHash) {
      try { if (hash(await fs.readFile(target)) === expectedHash) return; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    const result = await this.readPhone(library, project, document, file);
    if (expectedHash && expectedHash !== result.sha256) throw new CoreError('manifest-invalid', 'Phone file differs from its manifest hash.');
    await this.metadata(library.root, target, Buffer.from(result.base64, 'base64'));
  }
  private validateReadPath(file: string): void {
    if (!file || file.length > 1024 || file.startsWith('/') || file.split('/').length > 20 || file.split('/').some(part => !part || part.startsWith('.') || /[\\:%]/.test(part) || controls(part) || part.trim() !== part)) throw new CoreError('bad-path', 'Invalid document-relative path.');
  }
  private async readPhone(library: Library, project: string, document: string, file: string): ReturnType<typeof readDocumentFile> {
    this.validateReadPath(file);
    const result = readSchema.parse(await this.request(library.connectionId!, 'read', { project, document, path: file }));
    const bytes = Buffer.from(result.base64, 'base64');
    if (bytes.length > MAX_DOCUMENT_READ_BYTES || bytes.toString('base64') !== result.base64 || hash(bytes) !== result.sha256) throw new CoreError('manifest-invalid', 'Phone file failed byte/hash validation.');
    return { ...result, bytes: bytes.length };
  }
  async read(id: string | undefined, project: string, document: string, file: string, includeCover?: boolean): ReturnType<typeof readDocumentFile> {
    const library = await this.prepare(id, project, document);
    await this.checkCover(library, project, document, file, includeCover);
    // Reading a phone result must not overwrite a different agent-created local working file.
    if (library.storage === 'phone') return this.readPhone(library, project, document, file);
    return readDocumentFile(library.root, project, document, file);
  }
  /** Read an agent-created local processing file without fetching or replacing it from the phone. */
  async readWorkingFile(id: string | undefined, project: string, document: string, file: string, includeCover?: boolean): ReturnType<typeof readDocumentFile> {
    validateOutputPath(file);
    if (!file.startsWith('processing/')) throw new CoreError('bad-path', 'Working source must be under processing/.');
    const library = await this.prepare(id, project, document);
    await this.checkCover(library, project, document, file, includeCover);
    return readDocumentFile(library.root, project, document, file);
  }
  async save(id: string | undefined, project: string, document: string, file: string, data: Uint8Array, expectedSha256?: string | null): ReturnType<typeof saveDocumentFile> {
    validateOutputPath(file);
    if (data.byteLength > MAX_DOCUMENT_WRITE_BYTES) throw new CoreError('file-too-large', 'Output exceeds 8 MiB.');
    const library = await this.prepare(id, project, document);
    if (library.storage !== 'phone') return saveDocumentFile(library.root, project, document, file, data, expectedSha256);
    const frozen = Buffer.from(data);
    const result = savedSchema.parse(await this.request(library.connectionId!, 'write', { project, document, path: file, base64: frozen.toString('base64'), expectedSha256: expectedSha256 ?? null }));
    if (result.path !== file || result.sha256 !== hash(frozen) || result.bytes !== frozen.length) throw new CoreError('manifest-invalid', 'Phone did not confirm the expected saved bytes.');
    if (file === 'transcript.md') {
      const saved = await this.readPhone(library, project, document, file).catch(() => {
        throw new CoreError('connection-unavailable', 'The phone accepted the transcript but readback failed. Check the phone file before retrying.');
      });
      if (saved.sha256 !== result.sha256) throw new CoreError('file-conflict', 'The phone transcript changed during verification. Read it before retrying.');
    }
    await this.metadata(library.root, safeJoin(library.root, project, document, ...file.split('/')), frozen);
    return result;
  }
}
