#!/usr/bin/env node
/**
 * @chatscan/mcp stdio bin — the ONLY transport-specific file. The local
 * server people run: `node chatscan-mcp.mjs` (or pass --root / CHATSCAN_ROOT),
 * added to Claude Code / Claude Desktop / Codex / ChatGPT via the config
 * snippets in the README. Everything else (core.ts, server.ts) is
 * transport-agnostic.
 *
 * stdout carries the MCP protocol only — all diagnostics go to stderr.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { CoreError, resolveRoot } from './core.js';
import { discoverRoot } from './discovery.js';
import { SERVER_NAME, SERVER_VERSION, createChatscanServer } from './server.js';

import { existsSync, statSync } from 'node:fs';

/** Parse `--root <dir>` / `--root=<dir>` from argv (CHATSCAN_ROOT as fallback,
 * handled in resolveRoot). Unknown flags are ignored so agents can pass
 * additional flags in future versions without breaking startup. */
function rootFromArgv(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--root') return argv[i + 1] ?? '';
    if (arg.startsWith('--root=')) return arg.slice('--root='.length);
  }
  return undefined;
}

async function main(): Promise<void> {
  const flag = rootFromArgv(process.argv.slice(2));
  let root: string | (() => Promise<string>) = discoverRoot();
  if (flag !== undefined || process.env.CHATSCAN_ROOT !== undefined) {
    root = resolveRoot(flag);
    if (!existsSync(root) || !statSync(root).isDirectory()) {
      throw new CoreError('root-missing', `sync folder is not a directory: ${root}`);
    }
  }
  const server = createChatscanServer(root);
  await server.connect(new StdioServerTransport());
  // stderr only — stdout is the MCP channel.
  console.error(`${SERVER_NAME} v${SERVER_VERSION} ready — sync root: ${typeof root === 'string' ? root : 'automatic discovery'}`);
}

main().catch((error) => {
  console.error(
    `${SERVER_NAME}: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
