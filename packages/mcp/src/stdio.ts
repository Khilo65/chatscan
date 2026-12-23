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
import { SharedCompanion, runCompanion } from './companion.js';
import { LibraryAccess } from './library-access.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SERVER_NAME, SERVER_VERSION, createChatscanServer } from './server.js';

import { existsSync, statSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { renderViews } from './image-views.js';
import type { Renderer } from './workspace.js';

type RenderArgs = Parameters<typeof renderViews>;

const renderOffThread: Renderer = (data, views, region, adjustments) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL(import.meta.url), { workerData: [data, views, region, adjustments] });
  const timer = setTimeout(() => {
    void worker.terminate();
    reject(new Error('page view preparation timed out'));
  }, 20_000);
  worker.once('message', (message: ReturnType<typeof renderViews>) => {
    clearTimeout(timer);
    resolve(message);
  });
  worker.once('error', (error) => {
    clearTimeout(timer);
    reject(error);
  });
  worker.once('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`page view worker stopped before returning an image (exit ${code})`));
  });
});

/** Parse `--root <dir>` / `--root=<dir>` from argv (CHATSCAN_ROOT as fallback,
 * handled in resolveRoot). Unknown flags are ignored so agents can pass
 * additional flags in future versions without breaking startup. */
function rootFromArgv(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--root') return argv[i + 1] ?? '';
    if (arg.startsWith('--root=')) return arg.slice('--root='.length);
    // Optional plugin configuration can be blank on a Wi-Fi-only installation.
    if (arg === '--optional-root' && argv[i + 1]?.trim()) return argv[i + 1];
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
  const explicit = typeof root === 'string';
  const broker = new SharedCompanion();
  // Reconnect in parallel. Local folders remain usable during startup.
  void broker.listConnections().catch(() => undefined);
  const access = new LibraryAccess(root, explicit ? { broker } : { broker, roots: [
    { id: 'local', root: join(homedir(), 'Documents', 'ChatScan'), storage: 'local' },
    ...(process.platform === 'darwin' ? [{ id: 'icloud', root: join(homedir(), 'Library', 'Mobile Documents', 'iCloud~app~chatscan~ios', 'Documents', 'ChatScan'), storage: 'icloud' as const }] : []),
  ] });
  const server = createChatscanServer(root, renderOffThread, access);
  server.server.onclose = () => { void access.close(); };
  const stop = (): void => { void access.close().finally(() => process.exit(0)); };
  process.stdin.once('end', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await server.connect(new StdioServerTransport());
  // stderr only — stdout is the MCP channel.
  console.error(`${SERVER_NAME} v${SERVER_VERSION} ready — sync root: ${typeof root === 'string' ? root : 'automatic discovery'}`);
}

if (isMainThread) {
  (process.argv[2] === '--chatscan-companion' ? runCompanion() : main()).catch((error) => {
    console.error(
      `${SERVER_NAME}: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
} else {
  parentPort!.postMessage(renderViews(...workerData as RenderArgs));
}
