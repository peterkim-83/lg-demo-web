#!/usr/bin/env node
/**
 * Builds the self-hosted A2UI v1.0 ESM vendor bundle at public/vendor/a2ui-v1.mjs
 * using a temporary directory in os.tmpdir() so the workspace stays free of
 * package.json and node_modules.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(REPO_ROOT, 'public', 'vendor', 'a2ui-v1.mjs');

const ENTRY_SOURCE = `
export {
  A2uiSurface,
  A2uiLitElement,
  A2uiController,
  renderA2uiNode,
} from '@a2ui/lit';

export {
  MessageProcessor,
  Catalog,
  STRICT_VALIDATION,
  RELAXED_VALIDATION,
} from '@a2ui/web_core';

export {
  basicCatalog,
  injectBasicCatalogStyles,
  BASIC_COMPONENTS,
  BASIC_FUNCTIONS,
} from '@a2ui/web_core/catalogs/basic/v1';

export { html as litHtml, css as litCss } from 'lit';
export { z } from 'zod';
`;

function runNpm(cwd, args) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npmCmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2ui-vendor-build-'));
  console.log(`[a2ui-vendor] Using temp build dir: ${tempDir}`);

  try {
    const pkgJson = {
      name: 'a2ui-vendor-builder',
      private: true,
      type: 'module',
      dependencies: {
        '@a2ui/lit': '0.17.0',
        '@a2ui/web_core': '0.17.0',
        lit: '^3.3.3',
        zod: '^3.25.76',
      },
      devDependencies: {
        esbuild: '^0.25.0',
      },
    };

    fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify(pkgJson, null, 2));
    fs.writeFileSync(path.join(tempDir, 'entry.mjs'), ENTRY_SOURCE.trimStart());

    console.log('[a2ui-vendor] Installing @a2ui/lit@0.17.0, @a2ui/web_core@0.17.0, esbuild...');
    runNpm(tempDir, ['install', '--no-audit', '--no-fund', '--loglevel=error']);

    // Verify catalog ID inside temp build dir before bundling
    const verifyScript = `
      import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1';
      if (basicCatalog.id !== 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json') {
        throw new Error('Unexpected basicCatalog.id: ' + basicCatalog.id);
      }
      console.log('[a2ui-vendor] Verified basicCatalog.id =', basicCatalog.id);
    `;
    const verifyPath = path.join(tempDir, 'verify-catalog.mjs');
    fs.writeFileSync(verifyPath, verifyScript);
    execFileSync(process.execPath, [verifyPath], { cwd: tempDir, stdio: 'inherit' });

    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });

    const esbuildBin = path.join(
      tempDir,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'
    );

    console.log(`[a2ui-vendor] Bundling ESM to ${OUTPUT_PATH}...`);
    execFileSync(
      esbuildBin,
      [
        path.join(tempDir, 'entry.mjs'),
        '--bundle',
        '--format=esm',
        '--platform=browser',
        '--target=es2022',
        '--minify',
        `--outfile=${OUTPUT_PATH}`,
      ],
      {
        cwd: tempDir,
        stdio: 'inherit',
        shell: process.platform === 'win32',
      }
    );

    const stats = fs.statSync(OUTPUT_PATH);
    console.log(`[a2ui-vendor] Generated ${OUTPUT_PATH} (${(stats.size / 1024).toFixed(1)} KB)`);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[a2ui-vendor] Build failed:', err);
  process.exit(1);
});
