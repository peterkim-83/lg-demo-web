import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const TEXT_EXTS = new Set(['.js', '.mjs', '.html', '.css', '.json']);

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (TEXT_EXTS.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

test('public/ contains zero duckdns.org references', () => {
  const hits = [];
  for (const file of listFiles(PUBLIC_DIR)) {
    const text = fs.readFileSync(file, 'utf8');
    if (/duckdns\.org/i.test(text)) {
      hits.push(path.relative(process.cwd(), file));
    }
  }
  assert.deepEqual(hits, []);
});

test('public/app.js configures exact petersstack.com BFF and /n8n-webhook/ URLs', () => {
  const src = fs.readFileSync(path.join(PUBLIC_DIR, 'app.js'), 'utf8');
  const expected = [
    "UC1_WEBHOOK: 'https://api.petersstack.com/n8n-webhook/upload-pdf'",
    "UC1_STATUS_WEBHOOK: 'https://api.petersstack.com/n8n-webhook/check-status'",
    "UC2_WEBHOOK: 'https://api.petersstack.com/n8n-webhook/generate-proposal'",
    "UC3_START_CALL: 'https://api.petersstack.com/uc3/ultravox/start'",
    "UC3_END_CALL: 'https://api.petersstack.com/uc3/ultravox/call-log'",
    "UC4_WEBHOOK: 'https://api.petersstack.com/uc4/text-to-sql'",
    "UC5_W00_WEBHOOK: 'https://api.petersstack.com/n8n-webhook/uc5-source-ingest-responses'",
    "UC5_W01_WEBHOOK: 'https://api.petersstack.com/n8n-webhook/uc5-ai-narrative-plan-responses'",
    "UC5_W02_WEBHOOK: 'https://api.petersstack.com/n8n-webhook/uc5-template-blueprint-plan-responses'",
    "UC5_W03_WEBHOOK: 'https://api.petersstack.com/n8n-webhook/uc5-slot-fill-render-responses'",
    "UC5_W99_WEBHOOK: 'https://api.petersstack.com/n8n-webhook/uc5-source-cleanup-responses'",
    "UC6_BROWSER_ADMIN_API_BASE: 'https://api.petersstack.com'"
  ];
  for (const line of expected) {
    assert.ok(src.includes(line), `Missing CONFIG entry: ${line}`);
  }
});

test('public/app.js routes all 3 BFF endpoints through Firebase Bearer auth with 401 refresh retry', () => {
  const src = fs.readFileSync(path.join(PUBLIC_DIR, 'app.js'), 'utf8');
  assert.match(src, /import\s*\{\s*getFirebaseBrowserAuthClient,\s*signInWithGoogle\s*\}\s*from\s*'\.\/firebase-auth-client\.mjs'/);
  assert.match(src, /Authorization:\s*`Bearer \$\{token\}`/);
  assert.match(src, /if\s*\(\s*res\.status\s*===\s*401\s*\)\s*\{\s*res\s*=\s*await\s+runOnce\(true\)/);
  assert.match(src, /fetchBffWithFirebaseAuth\(CONFIG\.UC3_END_CALL,/);
  assert.match(src, /fetchBffWithFirebaseAuth\(CONFIG\.UC3_START_CALL,/);
  assert.match(src, /fetchBffWithFirebaseAuth\(CONFIG\.UC4_WEBHOOK,/);
});
