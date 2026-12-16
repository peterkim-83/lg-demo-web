import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildToolActivityLabel,
  categorizeCallError,
  copyTimelineLog,
  extractDiscussedModels,
  formatCallDuration,
  formatTimelineLogNdjson,
} from '../public/uc3-call-modal-helpers.mjs';

test('formatCallDuration formats seconds into MM:SS with zero clamping', () => {
  assert.equal(formatCallDuration(0), '00:00');
  assert.equal(formatCallDuration(5), '00:05');
  assert.equal(formatCallDuration(65.9), '01:05');
  assert.equal(formatCallDuration(600), '10:00');
  assert.equal(formatCallDuration(-12), '00:00');
  assert.equal(formatCallDuration(Number.NaN), '00:00');
});

test('extractDiscussedModels extracts unique normalized LG commercial model codes in order', () => {
  const models = extractDiscussedModels([
    { text: 'We are looking at the 55xs4p for a sunlit window.' },
    { text: 'How does the 75XS4P-M compare to the 55XS4P?' },
    { text: 'Also check 49XS4P specs.' },
  ]);
  assert.deepEqual(models, ['55XS4P', '75XS4P-M', '49XS4P']);
  assert.deepEqual(extractDiscussedModels([]), []);
  assert.deepEqual(extractDiscussedModels(null), []);
});

test('buildToolActivityLabel maps UC3 invoking_tool messages to restrained broadcast labels', () => {
  assert.equal(
    buildToolActivityLabel({ type: 'invoking_tool', toolName: 'hand_off' }),
    '전문 엔지니어(Sarah) 연결 준비 중...'
  );
  assert.equal(
    buildToolActivityLabel({ type: 'invoking_tool', toolName: 'queryCorpus' }),
    'LG 상업용 디스플레이 기술 스펙 조회 중...'
  );
  assert.equal(
    buildToolActivityLabel({ type: 'invoking_tool', toolName: 'hangUp' }),
    '상담 마무리 중...'
  );
  assert.equal(buildToolActivityLabel({ type: 'tool_used', toolName: 'queryCorpus' }), null);
  assert.equal(buildToolActivityLabel({ type: 'invoking_tool', toolName: 'unknownTool' }), null);
});

test('categorizeCallError separates mic, auth, timeout, and network failures cleanly', () => {
  const micErr = categorizeCallError(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
  assert.equal(micErr.category, 'mic');
  assert.equal(micErr.canRetry, true);

  const authErr = categorizeCallError(new Error('Google 로그인 후 통화를 다시 시작하세요.'));
  assert.equal(authErr.category, 'auth');

  const timeoutErr = categorizeCallError(new Error('연결 시간이 초과되었습니다.'));
  assert.equal(timeoutErr.category, 'timeout');

  const netErr = categorizeCallError(new Error('Failed to fetch'));
  assert.equal(netErr.category, 'network');
});

test('static contracts: UC3 Executive Broadcast Modal markup, CSS craft rules, and no popup launch', async () => {
  const [indexHtml, modalCss, modalSrc, launcherSrc] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc3-call-modal.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc3-call-modal.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/liam-launcher.mjs', import.meta.url), 'utf8'),
  ]);

  assert.match(indexHtml, /href="uc3-call-modal\.css"/);
  assert.match(indexHtml, /<dialog id="uc3-callModal" class="uc3-call-modal"[^>]*aria-modal="true">/);
  assert.match(indexHtml, /id="uc3-presenter-popover"/);
  assert.match(indexHtml, /id="uc3-tab-brief"/);
  assert.match(indexHtml, /id="uc3-recap-card"/);
  assert.doesNotMatch(indexHtml, /simliApiKey|avatarProvider/);

  // Zero emojis inside the modal markup
  const modalBlockMatch = indexHtml.match(/<dialog id="uc3-callModal"[\s\S]*?<\/dialog>/);
  assert.ok(modalBlockMatch, 'modal block must exist');
  assert.doesNotMatch(modalBlockMatch[0], /[\u{1F300}-\u{1FAFF}]/u);

  // No debug controls inside the avatar stage itself
  const stageMatch = modalBlockMatch[0].match(/<section class="uc3-stage"[\s\S]*?<\/section>/);
  assert.ok(stageMatch);
  assert.doesNotMatch(stageMatch[0], /uc3-popover-sync-btn|uc3-popover-copy-btn|uc3-modal-copy-log/);

  // Always-visible forensic copy button in modal footer and post-call host panel
  const footerMatch = modalBlockMatch[0].match(/<footer class="uc3-modal-footer"[\s\S]*?<\/footer>/);
  assert.ok(footerMatch, 'modal footer must exist');
  assert.match(footerMatch[0], /id="uc3-modal-copy-log"/);
  assert.match(footerMatch[0], /id="uc3-modal-log-count"/);
  assert.match(indexHtml, /id="uc3-hostCopyLogBtn"/);

  // Design system tokens & focus rules in modal CSS
  assert.match(modalCss, /IBM Plex Sans/);
  assert.match(modalCss, /#181B20/i);
  assert.match(modalCss, /#A50034/i);
  assert.match(modalCss, /#F6F5F2/i);
  assert.match(modalCss, /:focus-visible/);
  assert.match(modalCss, /\.uc3-avatar-video\.is-crossfading-out/);

  // Launcher & modal controller wiring
  assert.doesNotMatch(launcherSrc, /window\.open\s*\(/);
  assert.match(modalSrc, /computeDisconnectDrainMs/);
  assert.match(modalSrc, /computeHandoffDrainMs/);
  assert.match(modalSrc, /is-crossfading-out/);
  assert.match(modalSrc, /disconnect_drain_start/);
  assert.match(modalSrc, /graceful/);
  assert.match(modalSrc, /showModal\(\)/);
  assert.match(modalSrc, /\[uc3-timeline\]/);
  assert.match(modalSrc, /#uc3-modal-copy-log/);
  assert.match(modalSrc, /call_created/);
  assert.match(modalSrc, /avatar_bridge_attached/);
  assert.match(modalSrc, /avatar_interrupt_sent/);
});

test('formatTimelineLogNdjson formats timeline entries as NDJSON lines', () => {
  assert.equal(formatTimelineLogNdjson([]), '');
  assert.equal(formatTimelineLogNdjson(null), '');
  const entries = [
    { tMs: 0, iso: '2026-12-15T00:00:00.000Z', event: 'call_join' },
    { tMs: 420, iso: '2026-12-15T00:00:00.420Z', event: 'character_switched', nextCharacter: 'sarah' },
  ];
  const ndjson = formatTimelineLogNdjson(entries);
  const lines = ndjson.split('\n');
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]), entries[0]);
  assert.deepEqual(JSON.parse(lines[1]), entries[1]);
});

test('copyTimelineLog handles empty, clipboard success, and fallback console dump', async () => {
  const emptyRes = await copyTimelineLog([]);
  assert.deepEqual(emptyRes, { ok: false, count: 0, mode: 'empty', text: '' });

  const entries = [{ tMs: 12, event: 'call_join' }];
  let copiedText = '';
  const okRes = await copyTimelineLog(entries, {
    clipboard: {
      async writeText(text) {
        copiedText = text;
      },
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.mode, 'clipboard');
  assert.equal(okRes.count, 1);
  assert.equal(copiedText, JSON.stringify(entries[0]));

  let dumpedText = '';
  const fallbackRes = await copyTimelineLog(entries, {
    clipboard: {
      async writeText() {
        throw new Error('NotAllowedError');
      },
    },
    onFallbackDump(text) {
      dumpedText = text;
    },
  });
  assert.equal(fallbackRes.ok, false);
  assert.equal(fallbackRes.mode, 'console');
  assert.equal(fallbackRes.count, 1);
  assert.equal(dumpedText, JSON.stringify(entries[0]));
});
