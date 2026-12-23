/** One local companion per desktop user. Only the companion owns the LAN listener.
 * The last client leaving closes it. Never replay a write after a connection loss. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, lstat, readFile, writeFile } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PhoneBroker, type PhoneConnection, type PhoneOperation } from './phone-broker.js';
import { protect } from './phone-identity.js';
import { showPairing } from './pairing-window.js';

const directory = join(homedir(), '.chatscan', 'companion');
const host = '127.0.0.1';
async function config() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || stat.mode & 0o077))) {
    throw new Error('ChatScan needs a private companion folder.');
  }
  const file = join(directory, 'control.key');
  try { await lstat(file); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    try { await writeFile(file, protect(randomBytes(32), 'Protect'), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  }
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size > 65536 ||
      (process.platform !== 'win32' && (info.uid !== process.getuid?.() || info.mode & 0o077))) {
    throw new Error('ChatScan control key is not private.');
  }
  if (!info.size) await delay(100);
  const key = protect(await readFile(file), 'Unprotect');
  if (key.length !== 32) throw new Error('Invalid ChatScan control key.');
  return { key, port: 30000 + key.readUInt16BE() % 24000 };
}

// Authenticate both ends before exchanging any document information.
function authenticate(socket: Socket, key: Buffer, role: 'client' | 'server', ready: () => void, message: (data: string) => void) {
  const peer = role === 'client' ? 'server' : 'client';
  const nonce = randomBytes(32).toString('hex');
  const proof = (side: string, challenge: string) => createHmac('sha256', key).update(side + challenge).digest('hex');
  socket.setTimeout(4000, () => socket.destroy());
  socket.setEncoding('utf8');
  socket.write(nonce + '\n');
  let pending = '', stage = 0;
  socket.on('data', (chunk: string) => {
    pending += chunk;
    if (pending.length > 38 * 1024 * 1024 || (stage < 2 && pending.length > 64 && pending.indexOf('\n') !== 64)) return socket.destroy();
    let index;
    while ((index = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, index);
      pending = pending.slice(index + 1);
      try {
        if (stage === 0) {
          if (!/^[0-9a-f]{64}$/.test(line)) return socket.destroy();
          socket.write(proof(role, line) + '\n'); stage++;
        } else if (stage === 1) {
          if (!timingSafeEqual(Buffer.from(line), Buffer.from(proof(peer, nonce)))) return socket.destroy();
          stage++; socket.setTimeout(0); ready();
        } else message(line);
      } catch { socket.destroy(); return; }
    }
  });
}

export async function runCompanion() {
  const { key, port } = await config();
  const broker = new PhoneBroker({ identityDir: directory });
  let restored: Promise<unknown>;
  let users = 0;
  const idle = setTimeout(() => {
    if (!users) { server.close(); void broker.close().finally(() => process.exit(0)); }
  }, 5000);
  const server = createServer(socket => {
    let joined = false;
    socket.on('error', () => socket.destroy());
    socket.on('close', () => { if (joined && --users === 0) idle.refresh(); });
    authenticate(socket, key, 'server', () => { joined = true; users++; }, line => {
      const { id, method, args } = JSON.parse(line);
      async function dispatch() {
        await restored;
        switch (method) {
          case 'list': return broker.listConnections();
          case 'disconnect': return broker.disconnect(args[0]);
          case 'request': return broker.request(args[0], args[1], args[2]);
          case 'pair': return showPairing(await broker.pair(args[0]));
          default: throw new Error('Unknown companion request');
        }
      }
      void dispatch().then(result => socket.write(JSON.stringify({ id, result }) + '\n'),
        error => socket.write(JSON.stringify({ id, error: error.message, code: error.code }) + '\n'));
    });
  });
  server.maxConnections = 64;
  server.on('error', () => process.exit(1)); // A concurrent client may have won startup.
  server.listen(port, host, () => { restored = broker.restore().catch(() => false); });
}

export class SharedCompanion {
  private socket?: Socket;
  private starting?: Promise<Socket>;
  private serial = 0;
  private calls = new Map<number, { resolve: (value: unknown) => void; reject: (e: Error) => void }>();
  private closed = false;
  private async start(): Promise<Socket> {
    const { key, port } = await config();
    const deadline = Date.now() + 8000;
    for (let i = 0; Date.now() < deadline && !this.closed; i++) {
      const socket = await new Promise<Socket | undefined>(resolve => {
        const client = connect(port, host);
        client.on('error', () => client.destroy());
        client.once('close', () => {
          resolve(undefined);
          if (client !== this.socket) return;
          this.socket = undefined;
          for (const call of this.calls.values()) call.reject(new Error('Connection lost. Check the destination before retrying.'));
          this.calls.clear();
        });
        client.setTimeout(4000, () => client.destroy());
        client.once('connect', () => authenticate(client, key, 'client', () => {
          if (this.closed) { client.destroy(); return; }
          this.socket = client; resolve(client);
        }, line => {
          const { id, result, error, code } = JSON.parse(line);
          const call = this.calls.get(id); this.calls.delete(id);
          if (error) call?.reject(Object.assign(new Error(error), { code }));
          else call?.resolve(result);
        }));
      });
      if (socket) return socket;
      if (!i && !this.closed) {
        const child = spawn(process.execPath, [process.argv[1]!, '--chatscan-companion'], {
          stdio: 'ignore', detached: true, windowsHide: true,
        });
        child.on('error', () => undefined);
        child.unref();
      }
      await delay(100);
    }
    throw new Error('ChatScan companion unavailable. Restart the desktop plugin.');
  }
  private async call<T>(method: string, ...args: unknown[]): Promise<T> {
    const socket = this.socket ?? await (this.starting ??= this.start().finally(() => { this.starting = undefined; }));
    if (socket.destroyed || this.closed) throw new Error('Connection closed.');
    const id = ++this.serial;
    return new Promise<T>((resolve, reject) => {
      this.calls.set(id, { resolve: value => resolve(value as T), reject });
      socket.write(JSON.stringify({ id, method, args }) + '\n');
    });
  }
  listConnections() { return this.call<PhoneConnection[]>('list'); }
  pair(options: { host?: string }) { return this.call<{ expiresAt: string; instructions: string }>('pair', options); }
  request(id: string, operation: PhoneOperation, args?: Record<string, unknown>) {
    return this.call<Record<string, unknown>>('request', id, operation, args ?? {});
  }
  disconnect(id?: string) { return this.call<void>('disconnect', id); }
  async close() { this.closed = true; this.socket?.destroy(); }
}
