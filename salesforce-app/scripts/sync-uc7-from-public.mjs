#!/usr/bin/env node
/**
 * Syncs UC7 A2UI v1.0 domain modules from the web app (`public/`) into the
 * isolated Salesforce UIBundle (`force-app/main/default/uiBundles/salesforceapp/src/uc7/`).
 * Reads `public/` strictly as a read-only source of truth.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const SF_ROOT = resolve(__dirname, '..');
const REPO_ROOT = resolve(SF_ROOT, '..');
const PUBLIC_DIR = resolve(REPO_ROOT, 'public');
const UC7_DEST_DIR = resolve(
  SF_ROOT,
  'force-app',
  'main',
  'default',
  'uiBundles',
  'salesforceapp',
  'src',
  'uc7'
);

const DOMAIN_FILES = [
  'uc7-a2ui-catalog.mjs',
  'uc7-a2ui-presets.mjs',
  'uc7-a2ui-export.mjs',
  'uc7-partner-transport.mjs',
  'uc7-partner-shell.mjs',
  'uc7-studio-app.mjs',
  'uc7-studio-core.css',
];

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function lineCount(filePath) {
  const text = readFileSync(filePath, 'utf8');
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function main() {
  mkdirSync(UC7_DEST_DIR, { recursive: true });
  mkdirSync(resolve(UC7_DEST_DIR, 'vendor'), { recursive: true });

  console.log('[sync-uc7] Syncing UC7 domain modules from public/ -> salesforceapp/src/uc7/');
  for (const name of DOMAIN_FILES) {
    const src = resolve(PUBLIC_DIR, name);
    const dst = resolve(UC7_DEST_DIR, name);
    if (!existsSync(src)) {
      console.error(`[sync-uc7] Missing source file: ${src}`);
      process.exit(1);
    }
    copyFileSync(src, dst);
    if (!existsSync(dst)) {
      console.error(`[sync-uc7] Failed to write destination file: ${dst}`);
      process.exit(1);
    }
    const hash = sha256(dst);
    const lines = lineCount(dst);
    console.log(`  - ${name}: ${lines} lines (sha256=${hash.slice(0, 16)}...)`);
  }

  const vendorSrc = resolve(PUBLIC_DIR, 'vendor', 'a2ui-v1.mjs');
  const vendorDst = resolve(UC7_DEST_DIR, 'vendor', 'a2ui-v1.mjs');
  if (!existsSync(vendorSrc)) {
    console.error(`[sync-uc7] Missing vendor source: ${vendorSrc}`);
    process.exit(1);
  }
  const srcHash = sha256(vendorSrc);
  const dstHash = existsSync(vendorDst) ? sha256(vendorDst) : '';
  if (srcHash === dstHash) {
    console.log(`  - vendor/a2ui-v1.mjs: MATCH (sha256=${srcHash.slice(0, 16)}...)`);
  } else {
    copyFileSync(vendorSrc, vendorDst);
    console.log(`  - vendor/a2ui-v1.mjs: UPDATED (sha256=${srcHash.slice(0, 16)}...)`);
  }
}

main();
