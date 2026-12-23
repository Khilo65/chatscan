#!/usr/bin/env node
/**
 * Build of @chatscan/mcp: one file.
 *
 *   bundle/chatscan-mcp.mjs          the server — nothing is left outside it
 *   bundle/chatscan-mcp.mjs.map      points back into src/ (no source copied)
 *
 * The Claude Code plugin starts this file with `node` and nothing else: no
 * install step, no package registry. So everything goes into it — the MCP
 * SDK, zod and the manifest schema from @chatscan/schema. CI rebuilds it
 * after every change and fails when it no longer matches the source, so the
 * committed file is always exactly what the source builds.
 *
 * Deterministic on purpose (same bytes on every machine): the map carries no
 * source text and only relative paths.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const pkg = fileURLToPath(new URL('..', import.meta.url));
const bundle = path.join(pkg, 'bundle');

// Types are checked here: esbuild only strips them.
execFileSync(process.execPath, [path.join(pkg, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json'], {
  cwd: pkg,
  stdio: 'inherit',
});

// From scratch, so a removed source file never lingers in the output.
rmSync(bundle, { recursive: true, force: true });
await build({
  absWorkingDir: pkg,
  entryPoints: ['src/stdio.ts'],
  outfile: path.join(bundle, 'chatscan-mcp.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  sourcesContent: false,
  banner: {
    js: `// ChatScan MCP server. Built from packages/mcp/src by scripts/bundle.mjs — do not edit.
import { createRequire as chatScanRequire } from 'node:module';
const require = chatScanRequire(import.meta.url);`,
  },
  logLevel: 'warning',
});

// A worktree may reuse the same pinned dependency store through a symlink.
// Keep its physical checkout name out of code labels and relative source maps.
const physicalModules = path.relative(pkg, realpathSync(path.join(pkg, '../../node_modules'))).split(path.sep).join('/');
if (physicalModules !== '../../node_modules') {
  for (const name of ['chatscan-mcp.mjs', 'chatscan-mcp.mjs.map']) {
    const file = path.join(bundle, name);
    writeFileSync(file, readFileSync(file, 'utf8').split(physicalModules).join('../../node_modules'));
  }
}
