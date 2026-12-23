import { createHash, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { request as httpsRequest } from 'node:https';
import { afterEach, describe, expect, it } from 'vitest';
import { PhoneBroker, localIPv4, type PhoneOperation } from '../src/phone-broker.js';

const brokers: PhoneBroker[] = [];
const grant = { protocol: 1, deviceName: 'Synthetic iPhone', project: { id: 'project-1', name: 'Local project' }, libraryId: 'library-1' };
interface Reply { status: number; data: Record<string, unknown> }
function broker(options: ConstructorParameters<typeof PhoneBroker>[0] = {}) {
  const value = new PhoneBroker({ host: '127.0.0.1', pollTimeout: 30, commandTimeout: 2000, ...options });
  brokers.push(value); return value;
}
function post(value: PhoneBroker, endpoint: string, route: string, token: string, body: object = {},
  headers: Record<string, string> = {}, tls: { ca?: string; servername?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const bytes = Buffer.from(JSON.stringify(body));
    const request = httpsRequest(new URL(route, endpoint), {
      method: 'POST', agent: false, ca: value.certificatePem, ...tls,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': String(bytes.length), ...headers },
    }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('error', reject);
      response.on('end', () => {
        try { resolve({ status: response.statusCode ?? 0, data: JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown> }); }
        catch (error) { reject(error); }
      });
    });
    request.on('error', reject);
    // Windows starts PowerShell for DPAPI. Allow the 5s helper deadline plus transport time.
    request.setTimeout(process.platform === 'win32' ? 8000 : 3000, () => request.destroy(new Error('Test request timed out')));
    request.end(bytes);
  });
}
async function paired(value = broker()) {
  const offer = await value.pair();
  const token = new URL(offer.pairingUri).searchParams.get('token')!;
  const result = await post(value, offer.endpoint, '/v1/pair', token, grant);
  expect(result.status).toBe(200);
  return { value, offer, token, id: result.data.connectionId as string, session: result.data.sessionToken as string };
}
afterEach(async () => { await Promise.all(brokers.splice(0).map(value => value.close())); });

describe('local phone broker', () => {
  it('accepts shared-address Wi-Fi networks within 100.64/10 and rejects neighboring/public ranges', () => {
    for (const address of ['100.64.0.0', '100.100.10.20', '100.127.255.255']) expect(localIPv4(address)).toBe(true);
    for (const address of ['100.63.255.255', '100.128.0.0', '8.8.8.8']) expect(localIPv4(address)).toBe(false);
  });
  it('starts on request and offers a pinned HTTPS endpoint with a PNG QR code', async () => {
    const value = broker();
    expect(value.certificatePem).toBe(''); expect(value.listConnections()).toEqual([]);
    const offer = await value.pair(); const uri = new URL(offer.pairingUri);
    expect(uri.protocol).toBe('chatscan:'); expect(uri.hostname).toBe('pair');
    expect(uri.searchParams.get('endpoint')).toBe(offer.endpoint);
    expect(uri.searchParams.get('token')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const certificate = new X509Certificate(value.certificatePem);
    expect(offer.fingerprint).toBe(createHash('sha256').update(certificate.raw).digest('hex'));
    expect(uri.searchParams.get('fingerprint')).toBe(offer.fingerprint);
    expect(certificate.checkIP('127.0.0.1')).toBe('127.0.0.1');
    expect(Buffer.from(offer.qrPng.subarray(0, 8))).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    await expect(post(value, offer.endpoint, '/v1/pair', 'x', {}, {}, { ca: undefined })).rejects.toThrow();
    await expect(post(value, offer.endpoint, '/v1/pair', 'x', {}, {}, { servername: 'wrong.invalid' }))
      .rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    expect((await post(value, offer.endpoint, '/v1/pair', uri.searchParams.get('token')!, grant)).status).toBe(200);
  });

  it('requires unexpired single-use pairing and session tokens', async () => {
    let clock = Date.now(); const value = broker({ now: () => clock, pairingTTL: 100, sessionTTL: 1000 });
    const first = await value.pair(); const expired = new URL(first.pairingUri).searchParams.get('token')!;
    clock += 101;
    expect((await post(value, first.endpoint, '/v1/pair', expired, grant)).status).toBe(401);
    const cancelled = await value.pair();
    await value.disconnect();
    expect((await post(value, cancelled.endpoint, '/v1/pair', new URL(cancelled.pairingUri).searchParams.get('token')!, grant)).status).toBe(401);
    const p = await paired(value);
    expect((await post(value, p.offer.endpoint, '/v1/pair', p.token, grant)).status).toBe(401);
    expect((await post(value, p.offer.endpoint, '/v1/poll', 'a'.repeat(43))).status).toBe(401);
    expect(value.listConnections()[0]).toMatchObject({ id: p.id, deviceName: grant.deviceName, project: grant.project, libraryId: 'library-1', state: 'online' });
    clock += 1001;
    expect((await post(value, p.offer.endpoint, '/v1/poll', p.session)).status).toBe(401);
    expect(value.listConnections()).toEqual([]);
  });

  it('remembers only the approved scope, rotates sessions across restarts and forgets persistently', async () => {
    const identityDir = await mkdtemp(join(tmpdir(), 'chatscan-test-'));
    try {
      const first = broker({ identityDir });
      expect(await first.restore()).toBe(false);
      const offer = await first.pair();
      const token = new URL(offer.pairingUri).searchParams.get('token')!;
      const start = await post(first, offer.endpoint, '/v1/pair', token, { ...grant, remember: true });
      const trust = start.data.trustToken as string;
      expect(trust).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const stored = await readFile(join(identityDir, 'trusted-phone.v1'));
      for (const secret of [token, trust, start.data.sessionToken as string]) expect(stored.includes(secret)).toBe(false);
      await first.close();
      const next = broker({ identityDir });
      expect(await next.restore()).toBe(true);
      expect(next.certificatePem).toBe(first.certificatePem);
      expect((await post(next, offer.endpoint, '/v1/resume', token, grant)).status).toBe(401);
      expect((await post(next, offer.endpoint, '/v1/resume', trust, { ...grant, libraryId: 'other' })).status).toBe(403);
      expect((await post(next, offer.endpoint, '/v1/resume', trust, { ...grant, project: { ...grant.project, id: 'other' } })).status).toBe(403);
      const resumed = await post(next, offer.endpoint, '/v1/resume', trust, grant);
      expect(resumed.data.connectionId).toBe(start.data.connectionId);
      expect(resumed.data.sessionToken).not.toBe(start.data.sessionToken);
      expect((await post(next, offer.endpoint, '/v1/poll', start.data.sessionToken as string)).status).toBe(401);
      expect((await post(next, offer.endpoint, '/v1/disconnect', resumed.data.sessionToken as string, { forget: true })).status).toBe(200);
      expect((await post(next, offer.endpoint, '/v1/resume', trust, grant)).status).toBe(401);
      await next.close();
      expect(await broker({ identityDir }).restore()).toBe(false);
    } finally { await rm(identityDir, { recursive: true, force: true }); }
  });

  it('round-trips inventory, page reads and one consolidated transcript', async () => {
    const p = await paired();
    const files = new Map([['pages/page-001.jpg', 'first page'], ['pages/page-002.jpg', 'second page']]);
    async function complete(operation: PhoneOperation, args: Record<string, unknown>, data: Record<string, unknown>) {
      const pending = p.value.request(p.id, operation, args);
      const poll = await post(p.value, p.offer.endpoint, '/v1/poll', p.session);
      const command = poll.data.command as Record<string, unknown>;
      expect(command).toMatchObject({ ...args, operation });
      expect((await post(p.value, p.offer.endpoint, '/v1/result', p.session, { id: command.id, ok: true, data })).data).toEqual({ accepted: true });
      expect(await pending).toEqual(data); return command;
    }
    await complete('inventory', {}, { project: grant.project, documents: [{ id: 'doc-1', pages: [...files.keys()] }] });
    for (const [path, content] of files) await complete('read', { project: 'project-1', document: 'doc-1', path }, { base64: Buffer.from(content).toString('base64') });
    const transcript = '# Document 1\n\n## Page 1\nFirst page\n\n## Page 2\nSecond page\n';
    const command = await complete('write', { project: 'project-1', document: 'doc-1', path: 'transcript.md', base64: Buffer.from(transcript).toString('base64'), expectedSha256: null }, { path: 'transcript.md', sha256: createHash('sha256').update(transcript).digest('hex') });
    files.set(command.path as string, Buffer.from(command.base64 as string, 'base64').toString());
    expect(files.get('transcript.md')).toBe(transcript); expect(files.size).toBe(3);
    await expect(p.value.request(p.id, 'read', { project: 'other', path: 'manifest.json' })).rejects.toThrow('scope');
    await expect(p.value.request(p.id, 'inventory', { project: 'other' })).rejects.toThrow('scope');
    expect((await post(p.value, p.offer.endpoint, '/v1/result', p.session, { id: command.id, ok: true, data: {} })).status).toBe(404);
  });

  it('preserves phone conflict errors and revokes queued work on disconnect', async () => {
    const p = await paired();
    const failure = p.value.request(p.id, 'write', { project: 'project-1', document: 'doc-1', path: 'transcript.md' }).catch(error => error as Error);
    const poll = await post(p.value, p.offer.endpoint, '/v1/poll', p.session);
    const command = poll.data.command as Record<string, unknown>;
    await post(p.value, p.offer.endpoint, '/v1/result', p.session, { id: command.id, ok: false, error: { code: 'file-conflict', message: 'Read the current file before replacing it.' } });
    expect(await failure).toMatchObject({ code: 'file-conflict', message: 'Read the current file before replacing it.' });
    const waiting = p.value.request(p.id, 'inventory').catch(error => error as Error);
    expect((await post(p.value, p.offer.endpoint, '/v1/disconnect', p.session)).data).toEqual({ disconnected: true });
    expect(await waiting).toMatchObject({ message: 'Phone connection revoked.' });
    expect((await post(p.value, p.offer.endpoint, '/v1/poll', p.session)).status).toBe(401);
    expect(p.value.listConnections()).toEqual([]);
  });

  it('bounds and times out the queue and requires a recent phone poll', async () => {
    let clock = Date.now(); const p = await paired(broker({ now: () => clock, commandTimeout: 40 }));
    const queued = Array.from({ length: 8 }, () => p.value.request(p.id, 'inventory').catch(error => error as Error));
    await expect(p.value.request(p.id, 'inventory')).rejects.toThrow('busy');
    for (const result of await Promise.all(queued)) expect(result).toMatchObject({ message: 'Phone request timed out. Open ChatScan and retry.' });
    clock += 45001; expect(p.value.listConnections()[0]?.state).toBe('offline');
    await expect(p.value.request(p.id, 'inventory')).rejects.toThrow('reconnect');
    expect((await post(p.value, p.offer.endpoint, '/v1/poll', p.session)).data).toEqual({ command: null });
    expect(p.value.listConnections()[0]?.state).toBe('online');
  });

  it('rejects browser origins, arbitrary routes, large pairing and repeated failures', async () => {
    const value = broker(); const offer = await value.pair(); const token = new URL(offer.pairingUri).searchParams.get('token')!;
    expect((await post(value, offer.endpoint, '/v1/pair', token, grant, { origin: 'https://example.test' })).status).toBe(403);
    expect((await post(value, offer.endpoint, '/files/manifest.json', token)).status).toBe(403);
    expect((await post(value, offer.endpoint, '/v1/pair', token, { ...grant, padding: 'x'.repeat(8192) })).status).toBe(413);
    for (let i = 0; i < 10; i++) expect((await post(value, offer.endpoint, '/v1/pair', 'b'.repeat(43), grant)).status).toBe(401);
    expect((await post(value, offer.endpoint, '/v1/pair', token, grant)).status).toBe(429);
  });
});
