#!/usr/bin/env node
/**
 * Check a synced folder against the layout the ChatScan plugin reads
 * (packages/mcp/README.md, "Synced-folder layout") —
 * the layout the app mirrors into (src/lib/sync.ts).
 *
 *   <root>/index.json                                  advisory (display names)
 *   <root>/<project>/<document>/manifest.json          the document manifest
 *   <root>/<project>/<document>/pages/<blobHash>.jpg   page images
 *
 * Usage:
 *   node scripts/validate-sync-folder.mjs <root> [--hash]
 *       Exits 0 when the server would read every document as the app meant
 *       it; exit 1 lists each error first. --hash also checks every page
 *       file's SHA-256 against its name (the server does not; slow on big
 *       folders).
 *
 *   node scripts/validate-sync-folder.mjs --selfcheck
 *       The committed SYNTHETIC folder (packages/mcp/fixtures/sync-root —
 *       entirely synthetic) must pass with --hash, and a corrupted copy must fail.
 *
 * Errors are what stops the server serving a document. Warnings are things it
 * skips or ignores: a folder without a manifest, a project with no document,
 * an unexpected file, a bad index.json.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CaptureManifest } from '@chatscan/schema';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
/** packages/mcp/fixtures/sync-root, from apps/mobile/scripts. */
const FIXTURE = path.join(scriptDir, '..', '..', '..', 'packages', 'mcp', 'fixtures', 'sync-root');

const isHidden = (name) => name.startsWith('.');

/** The rules the server holds a folder name to (packages/mcp/src/core.ts assertSegment). */
function segmentError(name, what) {
  if (name.includes('\\')) return `${what} folder name must not contain a backslash: ${name}`;
  return null;
}

function readJson(file) {
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (err) {
    return { ok: false, reason: `not readable JSON (${err.message})` };
  }
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function checkCoverPages(raw, pageIndices, label, errors) {
  const value = raw.coverPages;
  if (value === undefined) return;
  const fail = (why) => errors.push(`${label}: coverPages ${why}`);
  if (!Array.isArray(value)) return fail('must be an array of page indices');
  for (const entry of value) {
    if (!Number.isInteger(entry) || entry < 0) fail(`entries must be non-negative integers: ${String(entry)}`);
    else if (!pageIndices.includes(entry)) fail(`names unknown page index ${entry}`);
  }
}

/** One document folder: a valid manifest whose every page is present (and, with --hash, intact). */
function validateDocument(dir, label, { hash }, errors, warnings, tally) {
  const manifestFile = path.join(dir, 'manifest.json');
  const loaded = readJson(manifestFile);
  if (!loaded.ok) return errors.push(`${label}: manifest.json ${loaded.reason}`);
  const parsed = CaptureManifest.safeParse(loaded.value);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join(' | ');
    return errors.push(`${label}: manifest.json is not a valid document manifest: ${issues}`);
  }
  const manifest = parsed.data;
  tally.documents += 1;

  const pagesDir = path.join(dir, 'pages');
  const expected = new Set();
  for (const page of manifest.pages) {
    tally.pages += 1;
    expected.add(`${page.blobHash}.jpg`);
    const file = path.join(pagesDir, `${page.blobHash}.jpg`);
    if (!existsSync(file)) {
      errors.push(`${label}: page ${page.index} is missing its file: pages/${page.blobHash}.jpg`);
      continue;
    }
    if (statSync(file).size === 0) errors.push(`${label}: page ${page.index} is empty: pages/${page.blobHash}.jpg`);
    else if (hash && sha256(file) !== page.blobHash) {
      errors.push(`${label}: page ${page.index} does not hash to its name: pages/${page.blobHash}.jpg`);
    }
    if (page.source) {
      const original = path.join(dir, 'originals', page.source.fileName);
      if (!existsSync(original)) errors.push(`${label}: page ${page.index} retained source is missing: originals/${page.source.fileName}`);
      else if (statSync(original).size === 0) errors.push(`${label}: page ${page.index} retained source is empty`);
      else if (hash && sha256(original) !== page.source.blobHash) errors.push(`${label}: page ${page.index} retained source does not hash to its name`);
    }
  }
  if (existsSync(pagesDir)) {
    for (const name of readdirSync(pagesDir)) {
      if (isHidden(name)) continue;
      if (!expected.has(name)) warnings.push(`${label}: page file no manifest names: pages/${name}`);
    }
  }
  checkCoverPages(loaded.value, manifest.pages.map((page) => page.index), label, errors);
}

/** Hidden entries are never ours to judge: another tool's files, or the system's .DS_Store. */
function* visible(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!isHidden(entry.name)) yield entry;
  }
}

export function validateSyncFolder(root, { hash = false } = {}) {
  const errors = [];
  const warnings = [];
  const tally = { projects: 0, documents: 0, pages: 0 };

  const indexFile = path.join(root, 'index.json');
  if (existsSync(indexFile)) {
    const index = readJson(indexFile);
    if (!index.ok) warnings.push(`index.json ${index.reason}`);
    else if (index.value.syncFormatVersion !== 1) {
      warnings.push(`index.json: syncFormatVersion is ${JSON.stringify(index.value.syncFormatVersion)}, expected 1`);
    }
  } else {
    warnings.push('index.json: none (advisory — the server reads the file tree)');
  }

  for (const project of visible(root)) {
    if (!project.isDirectory()) {
      if (project.name !== 'index.json') warnings.push(`unexpected file at the root: ${project.name}`);
      continue;
    }
    const projectDir = path.join(root, project.name);
    const projectError = segmentError(project.name, 'project');
    if (projectError) {
      errors.push(projectError);
      continue;
    }
    let documents = 0;
    for (const entry of visible(projectDir)) {
      const label = `${project.name}/${entry.name}`;
      if (!entry.isDirectory()) {
        warnings.push(`unexpected file in a project folder: ${label}`);
        continue;
      }
      if (!existsSync(path.join(projectDir, entry.name, 'manifest.json'))) {
        warnings.push(`${label}: no manifest.json — not a document; the server skips it`);
        continue;
      }
      const documentError = segmentError(entry.name, 'document');
      if (documentError) {
        errors.push(documentError);
        continue;
      }
      documents += 1;
      validateDocument(path.join(projectDir, entry.name), label, { hash }, errors, warnings, tally);
    }
    if (documents === 0) warnings.push(`${project.name}: no documents — the server hides the project`);
    else tally.projects += 1;
  }
  return { errors, warnings, ...tally };
}

function report(root, result) {
  for (const line of result.warnings) console.warn(`WARN   ${line}`);
  for (const line of result.errors) console.error(`ERROR  ${line}`);
  const summary = `${result.projects} project(s), ${result.documents} document(s), ${result.pages} page(s)`;
  if (result.errors.length > 0) {
    console.error(`INVALID ${root} — ${result.errors.length} error(s), ${result.warnings.length} warning(s) — ${summary}`);
    return false;
  }
  console.log(`VALID   ${root} — ${summary}${result.warnings.length > 0 ? `, ${result.warnings.length} warning(s)` : ''}`);
  return true;
}

function selfcheck() {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'chatscan-sync-selfcheck-'));
  let failed = false;
  try {
    const good = path.join(tmp, 'sync-root');
    cpSync(FIXTURE, good, { recursive: true });
    const clean = validateSyncFolder(good, { hash: true });
    for (const line of clean.errors) console.error(`        ERROR ${line}`);
    console.log(
      `[selfcheck] committed fixture: ${clean.errors.length === 0 ? 'PASSED' : 'FAILED'} — ${clean.projects} projects, ${clean.documents} documents, ${clean.pages} pages, hashes checked`,
    );
    failed ||= clean.errors.length > 0;

    // A corrupted copy: a page file gone, a manifest that is no longer JSON,
    // and a page whose bytes no longer match its name.
    const bad = path.join(tmp, 'corrupted');
    cpSync(FIXTURE, bad, { recursive: true });
    const gone = path.join(bad, 'course-papers', 'paper-002', 'pages', readdirSync(path.join(bad, 'course-papers', 'paper-002', 'pages'))[0]);
    unlinkSync(gone);
    writeFileSync(path.join(bad, 'lecture-notes', 'notes-wk1', 'manifest.json'), '{ "examId": ');
    const kept = readdirSync(path.join(bad, 'course-papers', 'paper-001', 'pages')).filter((name) => name.startsWith('6f67'))[0];
    writeFileSync(path.join(bad, 'course-papers', 'paper-001', 'pages', kept), Buffer.concat([readFileSync(path.join(bad, 'course-papers', 'paper-001', 'pages', kept)), Buffer.from('x')]));
    const corrupt = validateSyncFolder(bad, { hash: true });
    const caught = {
      'missing page file': corrupt.errors.some((line) => /is missing its file/.test(line)),
      'manifest that is not JSON': corrupt.errors.some((line) => /manifest\.json not readable JSON/.test(line)),
      'page that does not hash to its name': corrupt.errors.some((line) => /does not hash to its name/.test(line)),
    };
    for (const [what, ok] of Object.entries(caught)) {
      console.log(`[selfcheck] corrupted copy — ${what}: ${ok ? 'caught' : 'NOT CAUGHT'}`);
      failed ||= !ok;
    }
  } catch (err) {
    console.error(`selfcheck FAILED: ${err.stack ?? err}`);
    process.exitCode = 1;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (failed) {
    console.error('[selfcheck] FAILED — see above.');
    process.exitCode = 1;
  } else {
    console.log('[selfcheck] OK — the committed folder validates with hashes; a corrupted copy is rejected.');
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--selfcheck') return selfcheck();
  const root = args.find((arg) => !arg.startsWith('--'));
  if (!root || args.some((arg) => arg !== root && arg !== '--hash')) {
    console.error('usage: node scripts/validate-sync-folder.mjs <root> [--hash] | --selfcheck');
    process.exitCode = 2;
    return;
  }
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    console.error(`INVALID ${root} — not a folder`);
    process.exitCode = 1;
    return;
  }
  if (!report(path.resolve(root), validateSyncFolder(root, { hash: args.includes('--hash') }))) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
