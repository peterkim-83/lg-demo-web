#!/usr/bin/env node
/**
 * Static Drift & Hygiene Audit Gate for UC7 (Web App <-> Salesforce UIBundle <-> FastAPI).
 * Checks:
 *   1. Zero-Fork file parity (public/uc7-*.mjs + uc7-studio-core.css + vendor/a2ui-v1.mjs vs salesforceapp/src/uc7/)
 *   2. CSS core coverage, host isolation, and compact uc7-sf-host.css guardrails
 *   3. Hardcoded catalog counts, unformatted raw enums, legacy BSR labels, dev jargon, invalid badgeTone
 *   4. Salesforce host leakage (Local Preset, Google login, Demo Rep Simulator)
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');

const PUBLIC_DIR = resolve(REPO_ROOT, 'public');
const SF_BUNDLE_SRC = resolve(
  REPO_ROOT,
  'salesforce-app',
  'force-app',
  'main',
  'default',
  'uiBundles',
  'salesforceapp',
  'src'
);
const SF_UC7_DIR = resolve(SF_BUNDLE_SRC, 'uc7');

const SYNCED_FILES = [
  'uc7-a2ui-catalog.mjs',
  'uc7-a2ui-presets.mjs',
  'uc7-a2ui-export.mjs',
  'uc7-partner-transport.mjs',
  'uc7-partner-shell.mjs',
  'uc7-studio-app.mjs',
  'uc7-studio-core.css',
  'vendor/a2ui-v1.mjs',
];

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function walkFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function checkZeroForkParity() {
  const issues = [];
  for (const rel of SYNCED_FILES) {
    const src = resolve(PUBLIC_DIR, rel);
    const dst = resolve(SF_UC7_DIR, rel);
    if (!existsSync(src)) {
      issues.push(`Missing source file: ${relative(REPO_ROOT, src)}`);
      continue;
    }
    if (!existsSync(dst)) {
      issues.push(`Missing synced SF file: ${relative(REPO_ROOT, dst)}`);
      continue;
    }
    const srcBytes = statSync(src).size;
    const dstBytes = statSync(dst).size;
    const srcHash = sha256(src);
    const dstHash = sha256(dst);
    if (srcBytes !== dstBytes || srcHash !== dstHash) {
      issues.push(
        `Parity mismatch for ${rel}: public (${srcBytes}B, ${srcHash.slice(0, 12)}) != sf (${dstBytes}B, ${dstHash.slice(0, 12)})`
      );
    }
  }
  return { name: '1. Zero-Fork File Parity', ok: issues.length === 0, issues };
}

function checkCssDrift() {
  const issues = [];
  const shellPath = resolve(PUBLIC_DIR, 'uc7-partner-shell.mjs');
  const coreCssPath = resolve(PUBLIC_DIR, 'uc7-studio-core.css');
  const webHostCssPath = resolve(PUBLIC_DIR, 'uc7-web-host.css');
  const sfHostCssPath = resolve(SF_BUNDLE_SRC, 'uc7-sf-host.css');

  if (existsSync(resolve(PUBLIC_DIR, 'uc7-a2ui.css'))) {
    issues.push('Legacy duplicated public/uc7-a2ui.css still exists (must use uc7-studio-core.css + uc7-web-host.css)');
  }
  if (existsSync(resolve(SF_BUNDLE_SRC, 'uc7-sf.css'))) {
    issues.push('Legacy duplicated salesforceapp/src/uc7-sf.css still exists (must use synced @/uc7/uc7-studio-core.css + uc7-sf-host.css)');
  }
  if (!existsSync(coreCssPath)) {
    issues.push('Missing public/uc7-studio-core.css');
    return { name: '2. CSS Core Coverage & Host Isolation', ok: false, issues };
  }
  if (!existsSync(webHostCssPath)) {
    issues.push('Missing public/uc7-web-host.css');
  }
  if (!existsSync(sfHostCssPath)) {
    issues.push('Missing salesforceapp/src/uc7-sf-host.css');
  }

  const shell = readFileSync(shellPath, 'utf8');
  const coreCss = readFileSync(coreCssPath, 'utf8');

  const usedClasses = new Set();
  for (const m of shell.matchAll(/class="([^"]+)"/g)) {
    const clean = m[1].replace(/\$\{[^}]+\}/g, ' ');
    for (const tok of clean.split(/\s+/)) {
      if (tok && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(tok)) {
        usedClasses.add(tok);
      }
    }
  }
  for (const m of shell.matchAll(/className\s*=\s*['"]([^'"]+)['"]/g)) {
    for (const tok of m[1].split(/\s+/)) {
      if (tok) usedClasses.add(tok);
    }
  }
  for (const m of shell.matchAll(/classList\.(?:add|toggle|remove)\(\s*['"]([^'"]+)['"]/g)) {
    usedClasses.add(m[1]);
  }
  for (const m of shell.matchAll(/['"]((?:is|uc7)-[a-z0-9_-]+)['"]/g)) {
    usedClasses.add(m[1]);
  }

  for (const cls of [...usedClasses].sort()) {
    if (cls.endsWith('-')) continue;
    const re = new RegExp(`\\.${escapeRegExp(cls)}(?![a-zA-Z0-9_-])`);
    if (!re.test(coreCss)) {
      issues.push(`CSS class .${cls} used in uc7-partner-shell.mjs is missing in public/uc7-studio-core.css`);
    }
  }

  if (/body\.uc7-active|#sidebar\b/.test(coreCss)) {
    issues.push('public/uc7-studio-core.css must NOT contain Web-only body.uc7-active or #sidebar rules');
  }

  if (existsSync(sfHostCssPath)) {
    const sfHostCss = readFileSync(sfHostCssPath, 'utf8');
    const sfHostLines = sfHostCss.split(/\r?\n/).length;
    if (sfHostLines > 80) {
      issues.push(`uc7-sf-host.css grew to ${sfHostLines} lines (max 80 lines; shared styles belong in public/uc7-studio-core.css)`);
    }
    if (/\.uc7-(?:crm|opp|srq)-/.test(sfHostCss)) {
      issues.push('uc7-sf-host.css contains dead Stage 2 .uc7-crm-* / .uc7-opp-* / .uc7-srq-* selectors');
    }
    if (/\.uc7-(?:ph|pp|bom|desk|sub|tier|eol|pkg|acc|req|partner)-/.test(sfHostCss)) {
      issues.push('uc7-sf-host.css must NOT duplicate partner shell styles (.uc7-ph-*/.uc7-pp-*)');
    }
  }

  return { name: '2. CSS Core Coverage & Host Isolation', ok: issues.length === 0, issues };
}

function checkStringsEnumsAndJargon() {
  const issues = [];
  const targets = [
    resolve(PUBLIC_DIR, 'uc7-a2ui-catalog.mjs'),
    resolve(PUBLIC_DIR, 'uc7-a2ui-presets.mjs'),
    resolve(PUBLIC_DIR, 'uc7-a2ui-export.mjs'),
    resolve(PUBLIC_DIR, 'uc7-a2ui-demo.mjs'),
    resolve(PUBLIC_DIR, 'uc7-partner-transport.mjs'),
    resolve(PUBLIC_DIR, 'uc7-partner-shell.mjs'),
    resolve(PUBLIC_DIR, 'uc7-studio-app.mjs'),
    resolve(SF_BUNDLE_SRC, 'pages', 'Uc7StudioPage.tsx'),
    resolve(SF_BUNDLE_SRC, 'layout', 'appLayout.tsx'),
    resolve(REPO_ROOT, 'server', 'uc7_a2ui.py'),
  ];

  const hardcodedCountRe = /\b(?:332|195|435|261|139)\s*(?:LG|Comp|SKU|Models|Refs|Verified|Active)\b|\b17\s+verified\b|\b7\s+Brands\b/i;
  const devJargonRe = /["'`][^"'`\n]*(?:Not specified in SQLite|No active rebate listed in SQLite|SQLite Verified|grounded in skulytics\.db|UC7_OCI_FastAPI_Cred|Stage 2\s*\(Named Credential|Live Apex Proxy Error)[^"'`\n]*["'`]/i;
  const invalidBadgeToneRe = /["']badgeTone["']\s*:\s*["']amber["']/;
  const bsrSanitizeStripRe = /\b(?:PENDING_BSR|BSR_CONFIRMED|bsr_requests|bsr_response|bsr_response_json|bsr_comment|bsr_decision|bsr_note|submit_bsr_request|AWAITING_BSR|demoBsrSimulatorEnabled|uc7-ph-bsr|uc7-bsr|bsrRequests|build_bsr_collab_composer_surface)\b/g;

  for (const filePath of targets) {
    if (!existsSync(filePath)) continue;
    const rel = relative(REPO_ROOT, filePath);
    const isPy = filePath.endsWith('.py');
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
    let inPyDocstring = false;

    lines.forEach((line, idx) => {
      const t = line.trim();
      if (!t) return;
      if (isPy) {
        const tripleMatches = (t.match(/"""|'''/g) || []).length;
        if (inPyDocstring) {
          if (tripleMatches % 2 === 1) inPyDocstring = false;
          return;
        }
        if (t.startsWith('"""') || t.startsWith("'''")) {
          if (tripleMatches === 1) inPyDocstring = true;
          return;
        }
        if (t.startsWith('#')) return;
      } else {
        if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) return;
      }

      if (hardcodedCountRe.test(line)) {
        issues.push(`[hardcoded-count] ${rel}:${idx + 1}: ${t.slice(0, 120)}`);
      }
      if (devJargonRe.test(line)) {
        issues.push(`[dev-jargon] ${rel}:${idx + 1}: ${t.slice(0, 120)}`);
      }
      if (invalidBadgeToneRe.test(line)) {
        issues.push(`[invalid-badge-tone] ${rel}:${idx + 1}: ${t.slice(0, 120)}`);
      }

      // Check user-facing BSR literals (skip regex literals and test files)
      const cleaned = line.replace(bsrSanitizeStripRe, '');
      const hasQuotedBsr = /['"`>][^'"`<]*\bBSR\b[^'"`<]*['"`<]/.test(cleaned);
      const isSanitizerRegex = /\/[^/\n]*BSR[^/\n]*\/[gimuy]*/.test(cleaned) || /\.replace\(\/\\bBSR\\b/.test(line);
      const isPayloadKeyOrInternal = /requested_by|assigned_bsr|data-uc7|demo_bsr/i.test(cleaned);
      if (hasQuotedBsr && !isSanitizerRegex && !isPayloadKeyOrInternal) {
        issues.push(`[legacy-bsr-copy] ${rel}:${idx + 1}: ${t.slice(0, 120)}`);
      }
    });
  }

  // Raw enums interpolated directly into HTML template in uc7-partner-shell.mjs without formatter
  const shellPath = resolve(PUBLIC_DIR, 'uc7-partner-shell.mjs');
  const shellLines = readFileSync(shellPath, 'utf8').split(/\r?\n/);
  const rawEnumTokenRe = /\b(?:REFERENCE_ESTIMATE|BSR_CONFIRMED|PENDING_SF|RECONCILE_NEEDED|PRICE_LOCK_EXPIRED|COUNTER_OFFERED|PENDING_BSR)\b/;
  shellLines.forEach((line, idx) => {
    const t = line.trim();
    if (!t || t.startsWith('//') || t.startsWith('*')) return;
    if (/\$\{[^}]*(?:status|pricing_status|sync_status|effective_status|effective_pricing_status|request_type)[^}]*\}/.test(line)) {
      const okWrapped = /format(?:ProjectStatus|PricingStatus|SyncStatus|RequestDecision|BrandTier|UserFacing)|statusLabel|BadgeClass|st-\$\{|\?\s*['"]is-/.test(line);
      const isSafeCheck = /===|!==/.test(line) && !/>[^<]*\$\{[^}]*status[^}]*\}[^<]*</.test(line);
      const isRawAuditStatus = /chk\.status|r\.sf_task_status/.test(line);
      if (!okWrapped && !isSafeCheck && !isRawAuditStatus) {
        issues.push(`[unformatted-enum-interp] public/uc7-partner-shell.mjs:${idx + 1}: ${t.slice(0, 120)}`);
      }
    }
    if (rawEnumTokenRe.test(line)) {
      const allowedContext = /if\s*\(|===|!==|<option\s+value=|data-uc7-|\?\s*['"]|case\s+['"]|\bfilter\(/.test(line);
      if (!allowedContext) {
        issues.push(`[raw-enum-literal] public/uc7-partner-shell.mjs:${idx + 1}: ${t.slice(0, 120)}`);
      }
    }
  });

  return { name: '3. Hardcoded Counts, Raw Enums, BSR & Jargon', ok: issues.length === 0, issues };
}

function checkSalesforceHostLeakage() {
  const issues = [];
  const shell = readFileSync(resolve(PUBLIC_DIR, 'uc7-partner-shell.mjs'), 'utf8');
  const studioApp = readFileSync(resolve(PUBLIC_DIR, 'uc7-studio-app.mjs'), 'utf8');

  if (!/const\s+showSim\s*=\s*Boolean\(meData\?\.demoBsrSimulatorEnabled\)/.test(shell)) {
    issues.push('uc7-partner-shell.mjs must gate showSim on single-source meData?.demoBsrSimulatorEnabled');
  }
  if (/normalizedHostMode\s*===/.test(shell)) {
    issues.push('uc7-partner-shell.mjs must NOT reintroduce normalizedHostMode UI forks');
  }
  if (/showSim\s*&&\s*isActionable/.test(shell) === false) {
    issues.push('uc7-partner-shell.mjs Demo Rep Review button is not gated behind showSim');
  }
  if (/\bhostMode\b/.test(studioApp)) {
    issues.push('public/uc7-studio-app.mjs must NOT contain hostMode branches (use adapter slots instead)');
  }
  if (/document\.getElementById\b/.test(studioApp)) {
    issues.push('public/uc7-studio-app.mjs must NOT query document.getElementById (scope all lookups to rootEl)');
  }
  if (/^\s*import\s+[\s\S]*?from\s+['"][^.]/m.test(studioApp)) {
    issues.push('public/uc7-studio-app.mjs must use pure relative browser ESM imports only (no bare npm/alias imports)');
  }

  const sfSrcFiles = walkFiles(SF_BUNDLE_SRC).filter((fp) => {
    const norm = fp.replace(/\\/g, '/');
    if (norm.includes('/src/uc7/')) return false;
    if (/\.test\.[tj]sx?$/.test(norm)) return false;
    return /\.(tsx?|mjs|css)$/.test(norm);
  });

  const leakRe = /Local Preset|Sign in with Google|Demo Rep Review|UC7_OCI_FastAPI_Cred|Stage 2\s*\(Named Credential/i;
  for (const fp of sfSrcFiles) {
    const rel = relative(REPO_ROOT, fp);
    const lines = readFileSync(fp, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const t = line.trim();
      if (!t || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) return;
      if (leakRe.test(line)) {
        issues.push(`[sf-host-leak] ${rel}:${idx + 1}: ${t.slice(0, 120)}`);
      }
    });
  }

  return { name: '4. Zero-Fork Isolation & Salesforce Host Leakage', ok: issues.length === 0, issues };
}

function checkCopilotAndStreamDrawerParity() {
  const issues = [];
  const demoPath = resolve(PUBLIC_DIR, 'uc7-a2ui-demo.mjs');
  const studioAppPath = resolve(PUBLIC_DIR, 'uc7-studio-app.mjs');
  const sfPagePath = resolve(SF_BUNDLE_SRC, 'pages', 'Uc7StudioPage.tsx');
  const coreCssPath = resolve(PUBLIC_DIR, 'uc7-studio-core.css');
  const indexHtmlPath = resolve(PUBLIC_DIR, 'index.html');

  const demoSrc = readFileSync(demoPath, 'utf8');
  const studioAppSrc = readFileSync(studioAppPath, 'utf8');
  const sfPageSrc = readFileSync(sfPagePath, 'utf8');
  const coreCss = readFileSync(coreCssPath, 'utf8');
  const indexHtml = readFileSync(indexHtmlPath, 'utf8');

  if (!/\bUC7_COPILOT_UI_CONFIG\b/.test(studioAppSrc)) {
    issues.push('public/uc7-studio-app.mjs does not consume shared UC7_COPILOT_UI_CONFIG');
  }
  if (!/\bmountUc7Studio\b/.test(demoSrc)) {
    issues.push('public/uc7-a2ui-demo.mjs must mount shared mountUc7Studio');
  }
  if (!/\bmountUc7Studio\b/.test(sfPageSrc) || !/@\/uc7\/uc7-studio-app\.mjs/.test(sfPageSrc)) {
    issues.push('Uc7StudioPage.tsx must mount synced @/uc7/uc7-studio-app.mjs');
  }
  const sfPageLines = sfPageSrc.split(/\r?\n/).length;
  if (sfPageLines > 180) {
    issues.push(`Uc7StudioPage.tsx is ${sfPageLines} lines (max 180 lines; shared Studio UI belongs in uc7-studio-app.mjs)`);
  }
  if (!/@\/uc7\/uc7-studio-core\.css/.test(sfPageSrc)) {
    issues.push('Uc7StudioPage.tsx must import synced @/uc7/uc7-studio-core.css');
  }
  if (!/<section[^>]*id="view-uc7"[^>]*>\s*<\/section>/.test(indexHtml)) {
    issues.push('public/index.html #view-uc7 must stay an empty mount container (DOM owned by uc7-studio-app.mjs)');
  }
  if (/Choose a procurement workflow|Ask about LG models, specs, or quotes/i.test(sfPageSrc)) {
    issues.push('Uc7StudioPage.tsx still contains divergent hardcoded Copilot welcome/placeholder strings');
  }

  const copilotClasses = [
    'uc7-chat-header',
    'uc7-chat-header-title',
    'uc7-chat-header-meta',
    'uc7-empty-starters',
    'uc7-empty-starters-label',
    'uc7-starter-card',
    'uc7-starter-title',
    'uc7-starter-prompt',
    'uc7-preset-group',
    'uc7-preset-group-label',
    'uc7-drawer-backdrop',
  ];
  for (const cls of copilotClasses) {
    const re = new RegExp(`\\.${escapeRegExp(cls)}(?![a-zA-Z0-9_-])`);
    if (!re.test(coreCss)) issues.push(`Shared Studio class .${cls} missing in public/uc7-studio-core.css`);
  }

  if (!/#view-uc7\.is-inspector-open\s+\.uc7-workspace\b/.test(coreCss)) {
    issues.push('public/uc7-studio-core.css missing #view-uc7.is-inspector-open .uc7-workspace rule (Stream Drawer must dock at workspace level)');
  }

  return { name: '5. App Core, Left Copilot & Stream Drawer Parity', ok: issues.length === 0, issues };
}

function main() {
  const checks = [
    checkZeroForkParity(),
    checkCssDrift(),
    checkStringsEnumsAndJargon(),
    checkSalesforceHostLeakage(),
    checkCopilotAndStreamDrawerParity(),
  ];

  let allOk = true;
  console.log('[audit-uc7-drift] Running 5 static UC7 consistency & drift checks...');
  for (const chk of checks) {
    console.log(`  ${chk.ok ? 'PASS' : 'FAIL'} - ${chk.name}`);
    if (!chk.ok) {
      allOk = false;
      for (const issue of chk.issues) {
        console.error(`    * ${issue}`);
      }
    }
  }

  if (!allOk) {
    console.error('[audit-uc7-drift] Drift detected. Run `npm --prefix salesforce-app run sync:uc7` or fix reported issues.');
    process.exit(1);
  }
  console.log('[audit-uc7-drift] All 5 static gates passed with zero drift.');
}

main();
