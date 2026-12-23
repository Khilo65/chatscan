import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';

let dismiss: (() => void) | undefined;
/** Display a single-use QR locally. No credential in a URL, MCP response or browser cache. */
export async function showPairing({ qrPng, expiresAt }: { qrPng: Uint8Array; expiresAt: string }) {
  dismiss?.();
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/' || req.headers.host !== authority ||
        req.headers.origin || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'none')) {
      res.writeHead(403).end(); return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer' });
    res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Pair ChatScan</title>
      <style>body{font:18px system-ui;text-align:center;margin:6vh auto;max-width:36em;padding:1em}
      img{width:min(100%,52vh);image-rendering:pixelated}p{line-height:1.5}</style>
      <h1>Connect ChatScan</h1><p>On your iPhone, open <b>Connect your AI</b> and tap <b>Scan computer QR code</b>.</p>
      <img alt="Private ChatScan pairing code" src="data:image/png;base64,${Buffer.from(qrPng).toString('base64')}">
      <p>Approve one project and keep ChatScan open. Close this tab after pairing.</p>
      <small>Keep this code private. Expires at ${new Date(expiresAt).toLocaleTimeString()}.</small>`);
    stop();
  });
  let authority = '';
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Cannot display pairing code.');
  authority = '127.0.0.1:' + address.port;
  const stop = () => { clearTimeout(timer); server.close(); dismiss = undefined; };
  const timer = setTimeout(stop, Math.max(1, Date.parse(expiresAt) - Date.now()));
  dismiss = stop;
  const url = 'http://' + authority + '/';
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  try {
    await promisify(execFile)(command, process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url], { timeout: 5000 });
  } catch { stop(); throw new Error('Open a desktop session with a default browser, then request a fresh code.'); }
  return { expiresAt, instructions: 'Scan the QR in your computer browser using ChatScan, approve the project and keep the phone app open. Check connection_status next.' };
}
