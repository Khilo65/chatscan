#!/usr/bin/env node
/**
 * Validate a capture manifest against the CaptureManifest shape in
 * packages/schema (@chatscan/schema, ESM).
 *
 * Usage:
 *   node scripts/validate-manifest.mjs <path/to/manifest.json>
 *       exits 0 and prints "VALID" when CaptureManifest.parse succeeds.
 *
 *   node scripts/validate-manifest.mjs --selfcheck
 *       Proof mode: the SYNTHETIC valid fixture must pass and the SYNTHETIC
 *       invalid fixture must be rejected. Exits non-zero otherwise.
 *
 * Fixtures live in scripts/synthetic/ and are entirely synthetic.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CaptureManifest } from '@chatscan/schema';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

function validateManifestFile(filePath) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    return {
      ok: false,
      name: path.basename(filePath),
      reason: `not readable JSON (${err.message})`,
    };
  }
  const result = CaptureManifest.safeParse(raw);
  if (result.success) {
    return {
      ok: true,
      name: path.basename(filePath),
      detail: `examId=${result.data.examId} captureSessionId=${result.data.captureSessionId} pages=${result.data.pages.length}`,
    };
  }
  const issues = result.error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join(' | ');
  return { ok: false, name: path.basename(filePath), reason: issues };
}

function main() {
  const [arg] = process.argv.slice(2);
  if (!arg) {
    console.error('usage: node scripts/validate-manifest.mjs <manifest.json> | --selfcheck');
    process.exit(2);
  }

  if (arg === '--selfcheck') {
    const valid = validateManifestFile(path.join(scriptDir, 'synthetic', 'manifest.valid.json'));
    const invalid = validateManifestFile(path.join(scriptDir, 'synthetic', 'manifest.invalid.json'));

    console.log(
      `[selfcheck] valid fixture:   ${valid.ok ? 'PASSED' : 'FAILED'} CaptureManifest.parse (${valid.name})` +
        (valid.ok ? ` — ${valid.detail}` : ` — ${valid.reason}`),
    );
    console.log(
      `[selfcheck] invalid fixture: ${invalid.ok ? 'INCORRECTLY PASSED' : 'correctly REJECTED'} CaptureManifest.parse (${invalid.name})` +
        (invalid.ok ? ` — ${invalid.detail}` : ` — reason: ${invalid.reason}`),
    );

    if (!valid.ok) {
      console.error('selfcheck FAILED: the synthetic valid fixture must validate against C1.');
      process.exit(1);
    }
    if (invalid.ok) {
      console.error('selfcheck FAILED: the invalid fixture must be REJECTED by C1.');
      process.exit(1);
    }
    console.log(
      '[selfcheck] OK — CaptureManifest.parse accepts the synthetic valid manifest and rejects the invalid one.',
    );
    return;
  }

  const result = validateManifestFile(path.resolve(arg));
  if (result.ok) {
    console.log(`VALID   ${result.name} — ${result.detail}`);
  } else {
    console.error(`INVALID ${result.name} — ${result.reason}`);
    process.exit(1);
  }
}

main();
