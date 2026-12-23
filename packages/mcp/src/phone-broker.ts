/** Local HTTPS command mailbox. Files stay with the approved phone project. */
import { createHash, randomBytes, randomUUID, timingSafeEqual, X509Certificate } from 'node:crypto';
import { issueCertificate, loadTrust, storeTrust, type Identity, type Remembered } from './phone-identity.js';
import { createServer, type Server } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { toQR } from 'toqr';
import { encodePng } from './image-png.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const MAX_BODY = 36 * 1024 * 1024;
export type PhoneOperation = 'inventory' | 'read' | 'write';
export interface PhoneConnection {
  id: string; deviceName: string; project: { id: string; name: string }; libraryId: string;
  state: 'online' | 'offline'; connectedAt: string;
}
interface Command { id: string; operation: PhoneOperation; [key: string]: unknown }
interface Pending {
  command: Command; resolve: (data: Record<string, unknown>) => void; reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>; delivered: boolean;
}
interface Session {
  descriptor: Omit<PhoneConnection, 'state'>; token: string; expires: number; lastPoll: number;
  pending: Map<string, Pending>; poll?: { response: ServerResponse; timer: ReturnType<typeof setTimeout> };
}
interface BrokerOptions {
  identityDir?: string; host?: string; port?: number; pairingTTL?: number; sessionTTL?: number;
  pollTimeout?: number; commandTimeout?: number; now?: () => number;
}
function equal(a: string, b: string): boolean {
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
export function localIPv4(host: string): boolean {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  const p = host.split('.').map(Number);
  return p.length === 4 && p.every(n => Number.isInteger(n) && n >= 0 && n <= 255) &&
    (p[0] === 127 || p[0] === 10 || p[0] === 100 && p[1]! >= 64 && p[1]! <= 127 || p[0] === 192 && p[1] === 168 ||
      p[0] === 172 && p[1]! >= 16 && p[1]! <= 31 || p[0] === 169 && p[1] === 254);
}
function addresses(): string[] {
  return [...new Set(Object.values(networkInterfaces()).flatMap(entries =>
    (entries ?? []).filter(e => e.family === 'IPv4' && !e.internal && localIPv4(e.address)).map(e => e.address)))];
}
function send(response: ServerResponse, status: number, data: object): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  response.end(JSON.stringify(data));
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function label(value: unknown, limit = 128): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= limit && ![...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}
function segment(value: unknown): value is string {
  return label(value) && !value.startsWith('.') && !/[\\/]/.test(value);
}
function qrPng(text: string): Uint8Array {
  const matrix = toQR(text), size = Math.sqrt(matrix.length), scale = 6, quiet = 4;
  const width = (size + 2 * quiet) * scale;
  const pixels = new Uint8Array(width * width * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (!matrix[y * size + x]) continue;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const at = (((y + quiet) * scale + dy) * width + (x + quiet) * scale + dx) * 4;
      pixels[at] = pixels[at + 1] = pixels[at + 2] = 0;
    }
  }
  return encodePng({ width, height: width, data: pixels });
}

export class PhoneBroker {
  private server?: Server;
  private starting?: Promise<void>;
  private identity?: Identity;
  private trusted?: Remembered;
  private endpoint = '';
  private pem = '';
  private fingerprint = '';
  private pairing?: { token: string; expires: number };
  private sessions = new Map<string, Session>();
  private failedPairs = new Map<string, { count: number; reset: number }>();
  private hosts = new Set<string>();
  private readonly now: () => number;
  constructor(private readonly options: BrokerOptions = {}) { this.now = options.now ?? Date.now; }
  get certificatePem(): string { return this.pem; }

  private available(host: string): boolean {
    return localIPv4(host) && (host === '127.0.0.1' || addresses().includes(host));
  }
  async restore(): Promise<boolean> {
    if (this.server || this.starting || !this.options.identityDir) return false;
    const grant = loadTrust(this.options.identityDir);
    if (!grant || !this.available(grant.host) || !segment(grant.project) || !segment(grant.library) ||
        (this.options.host && grant.host !== this.options.host)) return false;
    this.trusted = grant;
    try { await this.start(grant.host); return true; }
    catch { this.trusted = undefined; return false; }
  }
  private async start(host?: string): Promise<void> {
    if (this.server) return;
    if (this.starting) return this.starting;
    this.starting = this.listen(host).finally(() => { this.starting = undefined; });
    return this.starting;
  }
  private async listen(requested?: string): Promise<void> {
    const ips = addresses();
    const host = requested ?? this.options.host ?? ips[0];
    if (!host || !this.available(host)) throw new Error('Connect this computer to a local Wi-Fi network before pairing.');
    try {
      this.identity = this.trusted ?? await issueCertificate(host);
      const keyBytes = this.identity.key;
      this.pem = this.identity.pem;
      this.fingerprint = createHash('sha256').update(new X509Certificate(this.pem).raw).digest('hex');
      const server = createServer({ key: keyBytes, cert: this.pem, minVersion: 'TLSv1.2', maxHeaderSize: 8192 }, (req, res) => {
        void this.handle(req, res).catch(() => send(res, 400, { error: 'invalid-request' }));
      });
      server.requestTimeout = 35_000; server.headersTimeout = 10_000; server.maxConnections = 8;
      server.on('clientError', (_error, socket) => socket.destroy());
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(this.trusted?.port ?? this.options.port ?? 0, host, () => { server.removeListener('error', reject); resolve(); });
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Local listener address unavailable');
      this.server = server;
      this.endpoint = `https://${host}:${address.port}`;
      this.hosts = new Set([`${host}:${address.port}`]);
    } catch {
      this.identity = undefined;
      throw new Error('Could not create the local HTTPS connection. Check local-network access.');
    }
  }
  async pair(options: { host?: string } = {}): Promise<{ endpoint: string; pairingUri: string; fingerprint: string; expiresAt: string; qrPng: Uint8Array }> {
    if (options.host !== undefined && !this.available(options.host)) throw new Error('Choose a local IPv4 address on this computer.');
    // Never offer a QR pointing at a previous network or the wrong adapter.
    if (this.server) {
      const current = new URL(this.endpoint).hostname;
      if (!this.available(current) || (options.host && options.host !== current)) await this.close();
    }
    await this.start(options.host);
    if (options.host && new URL(this.endpoint).hostname !== options.host) throw new Error('Another pairing is starting. Retry on the selected network.');
    const expires = this.now() + (this.options.pairingTTL ?? 300_000);
    this.pairing = { token: randomBytes(32).toString('base64url'), expires };
    const uri = new URL('chatscan://pair');
    uri.searchParams.set('endpoint', this.endpoint); uri.searchParams.set('fingerprint', this.fingerprint); uri.searchParams.set('token', this.pairing.token);
    return { endpoint: this.endpoint, pairingUri: uri.href, fingerprint: this.fingerprint, expiresAt: new Date(expires).toISOString(), qrPng: qrPng(uri.href) };
  }
  listConnections(): PhoneConnection[] {
    for (const [id, session] of this.sessions) if (session.expires <= this.now()) this.revoke(id);
    return [...this.sessions.values()].map(session => ({ ...session.descriptor,
      state: this.now() - session.lastPoll < 45_000 ? 'online' : 'offline' }));
  }
  request(connectionId: string, operation: PhoneOperation, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const session = this.sessions.get(connectionId);
    if (!session || session.expires <= this.now()) {
      if (session) this.revoke(connectionId);
      return Promise.reject(new Error('Phone connection expired or revoked. Pair again.'));
    }
    if (!['inventory', 'read', 'write'].includes(operation)) return Promise.reject(new Error('Unsupported phone operation.'));
    if (this.now() - session.lastPoll >= 45_000) return Promise.reject(new Error('Open ChatScan on the paired phone to reconnect.'));
    if ((operation !== 'inventory' || args.project !== undefined) && args.project !== session.descriptor.project.id) return Promise.reject(new Error('Project is outside the phone-approved scope.'));
    if (Buffer.byteLength(JSON.stringify(args)) > 12 * 1024 * 1024) return Promise.reject(new Error('Phone command is too large.'));
    if (session.pending.size >= 8) return Promise.reject(new Error('Phone is busy; wait for pending requests.'));
    return new Promise((resolve, reject) => {
      const command: Command = { ...args, id: randomUUID(), operation };
      const timer = setTimeout(() => { session.pending.delete(command.id); reject(new Error('Phone request timed out. Open ChatScan and retry.')); }, this.options.commandTimeout ?? 60_000);
      timer.unref();
      session.pending.set(command.id, { command, resolve, reject, timer, delivered: false });
      this.deliver(session);
    });
  }
  private deliver(session: Session): void {
    const next = [...session.pending.values()].find(item => !item.delivered);
    if (!session.poll || !next) return;
    const poll = session.poll; session.poll = undefined; clearTimeout(poll.timer);
    next.delivered = true; send(poll.response, 200, { command: next.command });
  }
  private bearer(req: IncomingMessage): string { return /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1] ?? ''; }
  private async body(req: IncomingMessage, limit = MAX_BODY): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk as Uint8Array); size += bytes.length;
      if (size > limit) throw new Error('Request too large');
      chunks.push(bytes);
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!object(value)) throw new Error('Expected object');
    return value;
  }
  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const remote = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    if (!localIPv4(remote) || req.method !== 'POST' || req.headers.origin !== undefined || !this.hosts.has(req.headers.host ?? '') ||
      req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json' || !['/v1/pair', '/v1/resume', '/v1/poll', '/v1/result', '/v1/disconnect'].includes(req.url ?? '')) {
      send(res, 403, { error: 'request-not-allowed' }); return;
    }
    const token = this.bearer(req);
    const resume = req.url === '/v1/resume';
    if (req.url === '/v1/pair' || resume) {
      const valid = () => resume
        ? this.trusted && equal(digest(token), this.trusted.digest)
        : this.pairing && this.pairing.expires > this.now() && equal(token, this.pairing.token);
      const ip = req.socket.remoteAddress ?? '';
      const attempts = this.failedPairs.get(ip);
      if (attempts && attempts.reset > this.now() && attempts.count >= 10) { send(res, 429, { error: 'pairing-rate-limit' }); return; }
      if (!valid()) {
        for (const [address, record] of this.failedPairs) if (record.reset <= this.now()) this.failedPairs.delete(address);
        if (this.failedPairs.size >= 128 && !this.failedPairs.has(ip)) { send(res, 429, { error: 'pairing-rate-limit' }); return; }
        const record = attempts && attempts.reset > this.now() ? attempts : { count: 0, reset: this.now() + 300_000 };
        record.count++; this.failedPairs.set(ip, record); send(res, 401, { error: 'pairing-expired-or-invalid' }); return;
      }
      if (Number(req.headers['content-length'] ?? 0) > 8192) { send(res, 413, { error: 'pairing-too-large' }); return; }
      const body = await this.body(req, 8192);
      if (JSON.stringify(body).length > 8192 || body.protocol !== 1 || !label(body.deviceName) || !segment(body.libraryId) ||
        !object(body.project) || !segment(body.project.id) || !label(body.project.name)) { send(res, 400, { error: 'invalid-pairing' }); return; }
      // The token may have been consumed while this body was being received.
      if (!valid()) { send(res, 401, { error: 'pairing-expired-or-invalid' }); return; }
      if (resume && (body.project.id !== this.trusted?.project || body.libraryId !== this.trusted.library)) {
        send(res, 403, { error: 'project-not-approved' }); return;
      }
      const id = resume ? this.trusted!.id : randomUUID(), sessionToken = randomBytes(32).toString('base64url');
      let trustToken: string | undefined;
      if (!resume) {
        this.pairing = undefined;
        if (this.options.identityDir && this.identity) {
          const endpoint = new URL(this.endpoint);
          if (body.remember === true) trustToken = randomBytes(32).toString('base64url');
          const record = trustToken ? { key: this.identity.key, pem: this.identity.pem,
            host: endpoint.hostname, port: Number(endpoint.port), id, digest: digest(trustToken),
            project: body.project.id, library: body.libraryId } : undefined;
          try {
            storeTrust(this.options.identityDir, record);
            this.trusted = record;
          } catch {
            if (this.trusted) { send(res, 503, { error: 'trust-store-unavailable' }); return; }
            trustToken = undefined;
          }
        }
      }
      for (const previous of this.sessions.keys()) this.revoke(previous);
      this.sessions.set(id, { descriptor: { id, deviceName: body.deviceName, project: { id: body.project.id, name: body.project.name }, libraryId: body.libraryId, connectedAt: new Date(this.now()).toISOString() }, token: sessionToken,
        expires: this.now() + (this.options.sessionTTL ?? 86_400_000), lastPoll: this.now(), pending: new Map() });
      send(res, 200, { connectionId: id, sessionToken, trustToken }); return;
    }
    const session = [...this.sessions.values()].find(item => equal(token, item.token));
    if (!session || session.expires <= this.now()) {
      if (session) this.revoke(session.descriptor.id);
      send(res, 401, { error: 'session-expired-or-invalid' }); return;
    }
    const limit = req.url === '/v1/result' ? MAX_BODY : 1024;
    if (Number(req.headers['content-length'] ?? 0) > limit) { send(res, 413, { error: 'request-too-large' }); return; }
    const body = await this.body(req, limit);
    if (this.sessions.get(session.descriptor.id) !== session) { send(res, 401, { error: 'session-revoked' }); return; }
    if (req.url === '/v1/disconnect') {
      if (body.forget === true) await this.disconnect(session.descriptor.id);
      else this.revoke(session.descriptor.id);
      send(res, 200, { disconnected: true }); return;
    }
    if (req.url === '/v1/poll') {
      if (session.poll) { send(res, 409, { error: 'poll-already-active' }); return; }
      session.lastPoll = this.now();
      const timer = setTimeout(() => { if (session.poll?.response === res) { session.poll = undefined; send(res, 200, { command: null }); } }, this.options.pollTimeout ?? 20_000);
      timer.unref(); session.poll = { response: res, timer };
      res.once('close', () => { if (session.poll?.response === res) { clearTimeout(timer); session.poll = undefined; } });
      this.deliver(session); return;
    }
    const pending = typeof body.id === 'string' ? session.pending.get(body.id) : undefined;
    if (!pending || !pending.delivered) { send(res, 404, { error: 'command-not-found' }); return; }
    session.pending.delete(pending.command.id); clearTimeout(pending.timer);
    if (body.ok === true && object(body.data)) pending.resolve(body.data);
    else {
      const error = object(body.error) ? body.error : {};
      pending.reject(Object.assign(new Error(label(error.message, 512) ? error.message : 'Phone could not complete the request.'),
        { code: label(error.code, 64) ? error.code : 'phone-error' }));
    }
    send(res, 200, { accepted: true });
  }
  private revoke(id: string): void {
    const session = this.sessions.get(id); if (!session) return;
    if (session.poll) { clearTimeout(session.poll.timer); send(session.poll.response, 401, { error: 'session-revoked' }); }
    for (const pending of session.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Phone connection revoked.')); }
    this.sessions.delete(id);
  }
  async disconnect(connectionId?: string): Promise<void> {
    if (connectionId) this.revoke(connectionId);
    else { this.pairing = undefined; for (const id of this.sessions.keys()) this.revoke(id); }
    if (this.options.identityDir && (!connectionId || connectionId === this.trusted?.id)) {
      storeTrust(this.options.identityDir);
      this.trusted = undefined;
    }
  }
  async close(): Promise<void> {
    await this.starting?.catch(() => undefined);
    this.pairing = undefined; this.trusted = undefined;
    for (const id of this.sessions.keys()) this.revoke(id);
    const server = this.server; this.server = undefined;
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
    this.identity = undefined;
  }
}
