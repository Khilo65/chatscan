import { generateKeyPair, randomBytes, X509Certificate } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { spawnSync } from 'node:child_process';
import forge from 'node-forge';

export interface Identity { key: string; pem: string }
export interface Remembered extends Identity {
  host: string; port: number; id: string; digest: string; project: string; library: string;
}

export async function issueCertificate(host: string): Promise<Identity> {
  const { publicKey, privateKey } = await promisify(generateKeyPair)('rsa', {
    modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const cert = forge.pki.createCertificate();
  cert.serialNumber = '01' + randomBytes(16).toString('hex');
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.validity.notBefore = new Date(Date.now() - 300_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  const subject = [{ name: 'commonName', value: 'ChatScan local companion' }];
  cert.setIssuer(subject); cert.setSubject(subject);
  cert.setExtensions([
    { name: 'basicConstraints', critical: true, cA: true },
    { name: 'keyUsage', critical: true, digitalSignature: true, keyEncipherment: true, keyCertSign: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 7, ip: host }] },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create());
  return { key: privateKey, pem: forge.pki.certificateToPem(cert) };
}

// Unix uses owner-only storage. Windows chmod cannot enforce that boundary,
// so seal the entire record to the current Windows user before writing it.
export function protect(value: Buffer, action: 'Protect' | 'Unprotect'): Buffer {
  if (process.platform !== 'win32') return value;
  const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
    '$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::' + action +
    '($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))';
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script],
    { input: value.toString('base64'), windowsHide: true, timeout: 5000, maxBuffer: 65536 });
  if (result.status !== 0 || !result.stdout?.length) throw new Error('Windows protected storage unavailable');
  return Buffer.from(result.stdout.toString().trim(), 'base64');
}

function checkedPath(dir: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || (process.platform !== 'win32' && (stat.uid !== process.getuid!() || (stat.mode & 0o077))))
    throw new Error('Phone trust requires a private directory');
  return join(dir, 'trusted-phone.v1');
}

// Small, infrequent, synchronous updates serialize QR consumption and revocation.
export function storeTrust(dir: string, record?: Remembered): void {
  const file = checkedPath(dir);
  if (!record) {
    try { unlinkSync(file); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return;
  }
  const tmp = file + '.' + randomBytes(16).toString('hex');
  const bytes = protect(Buffer.from(JSON.stringify(record)), 'Protect');
  writeFileSync(tmp, bytes, { mode: 0o600, flag: 'wx' });
  try { renameSync(tmp, file); } catch (error) { unlinkSync(tmp); throw error; }
}

export function loadTrust(dir: string): Remembered | undefined {
  try {
    const file = checkedPath(dir);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 65536 || stat.nlink !== 1 || (process.platform !== 'win32' &&
      (stat.uid !== process.getuid!() || (stat.mode & 0o077)))) return;
    const item = JSON.parse(protect(readFileSync(file), 'Unprotect').toString()) as Remembered;
    const cert = new X509Certificate(item.pem);
    if (!Number.isInteger(item.port) || item.port < 1 || item.port > 65535 ||
      !/^[a-f0-9]{64}$/.test(item.digest) || !/^[a-f0-9-]{36}$/.test(item.id) ||
      cert.checkIP(item.host) !== item.host || Date.parse(cert.validTo) <= Date.now()) return;
    return item;
  } catch { return; }
}
