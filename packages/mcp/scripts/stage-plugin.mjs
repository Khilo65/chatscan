// Run on each native release host with a verified official Node distribution.
// No package-manager scripts or filesystem discovery on the user's machine.
import { copyFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const [destination, license] = process.argv.slice(2);
if (!destination || !license || Number(process.versions.node.split('.')[0]) < 22) {
  throw new Error('Run Node 22+ with stage-plugin.mjs <new directory> <Node LICENSE file>');
}
const out = resolve(destination);
const platform = process.platform;
if (!['darwin', 'win32', 'linux'].includes(platform)) throw new Error('Unsupported release host');
const paths = [
  'LICENSE', 'README.md', 'docs/setup.md', 'docs/agent-mode.md', 'docs/privacy.md',
  '.agents/plugins/marketplace.json', '.claude-plugin/marketplace.json',
  '.claude-plugin/plugin.json', '.claude-plugin/icon.png',
  'packages/mcp/.codex-plugin/plugin.json', 'packages/mcp/.mcp.json',
  'packages/mcp/plugin.json', 'packages/mcp/mcp.json', 'packages/mcp/icon.png',
  'packages/mcp/README.md', 'packages/mcp/package.json', 'packages/mcp/bundle/chatscan-mcp.mjs',
];
const runtime = 'packages/mcp/runtime/' + (platform === 'win32' ? 'node.exe' : 'node');
const notices = 'packages/mcp/runtime/LICENSE';
const read = path => JSON.parse(readFileSync(join(out, path), 'utf8'));
const write = (path, data) => writeFileSync(join(out, path), JSON.stringify(data, null, 2) + '\n');

mkdirSync(out, { mode: 0o700 });
for (const path of paths) {
  mkdirSync(dirname(join(out, path)), { recursive: true });
  copyFileSync(join(repo, path), join(out, path));
}
mkdirSync(dirname(join(out, runtime)));
copyFileSync(process.execPath, join(out, runtime));
copyFileSync(license, join(out, notices));
chmodSync(join(out, runtime), 0o755);
const version = read('packages/mcp/package.json').version;
for (const path of ['packages/mcp/plugin.json', 'packages/mcp/.codex-plugin/plugin.json',
  '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
  const data = read(path);
  if ((data.plugins?.[0] ?? data).version !== version) throw new Error('Stale version in ' + path);
}
for (const path of ['packages/mcp/mcp.json', 'packages/mcp/.mcp.json', '.claude-plugin/plugin.json']) {
  const data = read(path);
  const server = data.mcpServers.chatscan;
  const executable = runtime.slice('packages/mcp/'.length);
  server.command = path.startsWith('.claude-plugin/')
    ? server.args[0].replace('bundle/chatscan-mcp.mjs', executable) : './' + executable;
  write(path, data);
}
const result = spawnSync(join(out, runtime), ['-v'], { encoding: 'utf8', timeout: 5000 });
if (result.status !== 0 || result.stdout.trim() !== process.version) throw new Error('Bundled runtime failed');
write('release.json', {
  version, platform, arch: process.arch, node: process.version,
  sha256: Object.fromEntries([...paths, runtime, notices].map(path => [
    path, createHash('sha256').update(readFileSync(join(out, path))).digest('hex'),
  ])),
});
console.log(out);
