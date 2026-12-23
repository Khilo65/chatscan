// Run on each native release host after staging. Never start phone pairing.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [, , folder, testHome] = process.argv;
if (!folder || !testHome) throw new Error('Expected stage directory and a fresh test home directory');
const root = resolve(folder);
const home = resolve(testHome);
mkdirSync(home, { mode: 0o700 });
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const manifest = read('release.json');
assert.equal(manifest.platform, process.platform);
assert.equal(manifest.arch, process.arch);
for (const [path, expected] of Object.entries(manifest.sha256)) {
  assert.equal(createHash('sha256').update(readFileSync(join(root, path))).digest('hex'), expected);
}
const pkg = join(root, 'packages/mcp');
const server = read('packages/mcp/mcp.json').mcpServers.chatscan;
const command = join(pkg, server.command);
const args = server.args.map(arg => arg.replace('${PLUGIN_ROOT}', pkg));
const claude = read('.claude-plugin/plugin.json').mcpServers.chatscan;
assert.equal(resolve(claude.command.replace('${CLAUDE_PLUGIN_ROOT}', root)), command);
assert.equal(resolve(claude.args[0].replace('${CLAUDE_PLUGIN_ROOT}', root)), resolve(args[0]));
const transport = new StdioClientTransport({
  command, args, env: { HOME: home, USERPROFILE: home },
});
const client = new Client({ name: 'chatscan-staging', version: '1' });
try {
  await client.connect(transport);
  assert.equal(client.getServerVersion()?.version, manifest.version);
  const { tools } = await client.listTools();
  for (const name of ['connection_status', 'connect_phone', 'read_document_file', 'save_document_file']) {
    assert.ok(tools.some(tool => tool.name === name), name);
  }
  const status = await client.callTool({ name: 'connection_status', arguments: {} });
  assert.ok(!status.isError);
  console.log('Staged ChatScan', manifest.version, manifest.platform, manifest.arch, tools.length, 'tools');
} finally {
  await client.close();
}
