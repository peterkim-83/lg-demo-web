/**
 * UC7 Single-Source Studio Application Shell (True Zero-Fork Core).
 * Pure browser ESM (relative ./ imports ONLY; zero bundler aliases, zero global DOM IDs).
 */
import {
  A2uiSurface,
  MessageProcessor,
  STRICT_VALIDATION,
  basicCatalog,
  injectBasicCatalogStyles,
} from './vendor/a2ui-v1.mjs';
import { lgB2bCatalog } from './uc7-a2ui-catalog.mjs';
import {
  UC7_B2B_CATALOG_ID,
  UC7_COPILOT_UI_CONFIG,
  UC7_PRESET_PROMPTS,
  UC7_SURFACE_ID,
  buildUc7ConciergeSurface,
  createUc7LocalEngine,
} from './uc7-a2ui-presets.mjs';
import {
  buildStandaloneQuickPageHtml,
  compileA2uiSurfaceToEmailHtml,
  compileA2uiSurfaceToPlainText,
} from './uc7-a2ui-export.mjs';
import { createUc7PartnerShell } from './uc7-partner-shell.mjs';

const A2UI_MARKDOWN_CONTEXT = Symbol.for('A2UIMarkdown');

/**
 * Strip leaked internal LLM patch delimiters (including un-hyphenated `A2UI_PATCH---` or mid-token tails).
 */
export function stripInternalStreamMarkers(rawText = '') {
  let out = String(rawText ?? '');
  out = out.replace(/\s*(?:---\s*)?A2UI[_\s-]?PATCH[\s\S]*$/i, '');
  out = out.replace(/\s*(?:---\s*)?(?:A2UI[_\s-]?(?:P|PA|PAT|PATC)?|A2U|A2)\s*-{0,3}$/i, '');
  return out.replace(/\s*-{3,}\s*$/, '');
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineMarkdown(escapedText) {
  let out = escapedText;
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  return out;
}

export function renderSafeMarkdown(markdownText) {
  const normalized = String(markdownText ?? '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  const lines = normalized.split('\n');
  const html = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      html.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      html.push('</ol>');
      inOl = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeLists();
      continue;
    }
    const escaped = escapeHtml(trimmed);
    if (escaped.startsWith('### ')) {
      closeLists();
      html.push(`<h3>${formatInlineMarkdown(escaped.slice(4))}</h3>`);
    } else if (escaped.startsWith('## ')) {
      closeLists();
      html.push(`<h2>${formatInlineMarkdown(escaped.slice(3))}</h2>`);
    } else if (escaped.startsWith('# ')) {
      closeLists();
      html.push(`<h1>${formatInlineMarkdown(escaped.slice(2))}</h1>`);
    } else if (/^[-*]\s+/.test(escaped)) {
      if (inOl) {
        html.push('</ol>');
        inOl = false;
      }
      if (!inUl) {
        html.push('<ul>');
        inUl = true;
      }
      html.push(`<li>${formatInlineMarkdown(escaped.replace(/^[-*]\s+/, ''))}</li>`);
    } else if (/^\d+\.\s+/.test(escaped)) {
      if (inUl) {
        html.push('</ul>');
        inUl = false;
      }
      if (!inOl) {
        html.push('<ol>');
        inOl = true;
      }
      html.push(`<li>${formatInlineMarkdown(escaped.replace(/^\d+\.\s+/, ''))}</li>`);
    } else {
      closeLists();
      html.push(`<p>${formatInlineMarkdown(escaped)}</p>`);
    }
  }
  closeLists();
  return html.join('');
}

function collectSubtreeIds(compMap, rootId, visited) {
  if (!rootId || typeof rootId !== 'string' || visited.has(rootId)) return;
  const comp = compMap.get(rootId);
  if (!comp) return;
  visited.add(rootId);

  for (const key of ['child', 'trigger', 'content']) {
    if (typeof comp[key] === 'string') {
      collectSubtreeIds(compMap, comp[key], visited);
    }
  }
  if (Array.isArray(comp.children)) {
    for (const childId of comp.children) {
      collectSubtreeIds(compMap, childId, visited);
    }
  } else if (comp.children && typeof comp.children === 'object' && typeof comp.children.componentId === 'string') {
    collectSubtreeIds(compMap, comp.children.componentId, visited);
  }
  if (Array.isArray(comp.tabs)) {
    for (const tab of comp.tabs) {
      if (tab && typeof tab === 'object' && typeof tab.child === 'string') {
        collectSubtreeIds(compMap, tab.child, visited);
      }
    }
  }
}

export function needsSurfaceRecreateForUpdate(existingIds, nextComponents) {
  if (!existingIds || !Array.isArray(nextComponents) || !nextComponents.length) return false;
  const existingSet = existingIds instanceof Set ? existingIds : new Set(existingIds);
  if (!existingSet.size) return false;
  if (!nextComponents.some((c) => c && c.id === 'root')) return false;
  const nextIds = new Set(nextComponents.map((c) => c?.id).filter(Boolean));
  for (const oldId of existingSet) {
    if (!nextIds.has(oldId)) return true;
  }
  return false;
}

export function splitA2uiMessagesIntoWaves(messages) {
  if (!Array.isArray(messages) || !messages.length) return [];
  const createMsgs = [];
  const dataMsgs = [];
  const compMsgs = [];
  const otherMsgs = [];

  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    if (msg.createSurface) createMsgs.push(msg);
    else if (msg.updateDataModel) dataMsgs.push(msg);
    else if (msg.updateComponents) compMsgs.push(msg);
    else otherMsgs.push(msg);
  }

  const waves = [];
  if (createMsgs.length || dataMsgs.length) {
    waves.push([...createMsgs, ...dataMsgs]);
  }

  for (const cMsg of compMsgs) {
    const surfaceId = cMsg.updateComponents?.surfaceId || UC7_SURFACE_ID;
    const allComps = Array.isArray(cMsg.updateComponents?.components) ? cMsg.updateComponents.components : [];
    const compMap = new Map();
    for (const comp of allComps) {
      if (comp && typeof comp === 'object' && typeof comp.id === 'string') {
        compMap.set(comp.id, comp);
      }
    }
    const rootComp = compMap.get('root');
    const rootChildren = Array.isArray(rootComp?.children) ? rootComp.children : [];
    if (!rootComp || rootChildren.length <= 1) {
      waves.push([cMsg]);
      continue;
    }

    const cumulativeIds = new Set(['root']);
    for (let i = 0; i < rootChildren.length; i += 1) {
      collectSubtreeIds(compMap, rootChildren[i], cumulativeIds);
      const waveRoot = { ...rootComp, children: rootChildren.slice(0, i + 1) };
      const waveComps = [];
      for (const comp of allComps) {
        if (comp.id === 'root') waveComps.push(waveRoot);
        else if (cumulativeIds.has(comp.id)) waveComps.push(comp);
      }
      waves.push([{
        version: '1.0',
        updateComponents: { surfaceId, components: waveComps },
      }]);
    }
  }

  if (otherMsgs.length) waves.push(otherMsgs);
  return waves;
}

/**
 * Cancellable Progressive Replay scheduler for single-JSON fallbacks (e.g. Apex sync fallback).
 * Splits full A2UI responses into progressive waves so Live Stream & Canvas update incrementally,
 * and aborts cleanly on new turn, workspace reset, or shell destroy().
 */
export function createProgressiveReplayScheduler({
  intervalMs = 30,
  scheduleTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  prefersReducedMotion = false,
} = {}) {
  const pendingTimers = new Set();
  const activeCancelCallbacks = new Set();

  function cancelAll() {
    for (const id of pendingTimers) {
      clearTimer(id);
    }
    pendingTimers.clear();
    for (const cancelCb of [...activeCancelCallbacks]) {
      cancelCb();
    }
    activeCancelCallbacks.clear();
  }

  async function replayWaves(messages, { onWave, signal } = {}) {
    const waves = splitA2uiMessagesIntoWaves(messages);
    if (!waves.length) {
      return { wavesDispatched: 0, totalWaves: 0, cancelled: false };
    }
    if (signal?.aborted) {
      return { wavesDispatched: 0, totalWaves: waves.length, cancelled: true };
    }

    if (prefersReducedMotion || intervalMs <= 0 || waves.length === 1) {
      let dispatched = 0;
      for (let i = 0; i < waves.length; i += 1) {
        if (signal?.aborted) {
          return { wavesDispatched: dispatched, totalWaves: waves.length, cancelled: true };
        }
        if (typeof onWave === 'function') {
          onWave(waves[i], i, waves.length);
        }
        dispatched += 1;
      }
      return { wavesDispatched: dispatched, totalWaves: waves.length, cancelled: false };
    }

    return new Promise((resolve) => {
      let dispatched = 0;
      let timerId = null;
      let settled = false;
      let cancelRef = null;

      const finish = (cancelled) => {
        if (settled) return;
        settled = true;
        if (cancelRef) activeCancelCallbacks.delete(cancelRef);
        if (timerId !== null) {
          pendingTimers.delete(timerId);
          clearTimer(timerId);
          timerId = null;
        }
        signal?.removeEventListener?.('abort', onAbort);
        resolve({ wavesDispatched: dispatched, totalWaves: waves.length, cancelled });
      };

      const onAbort = () => finish(true);
      cancelRef = () => finish(true);
      activeCancelCallbacks.add(cancelRef);
      signal?.addEventListener?.('abort', onAbort, { once: true });

      const step = () => {
        timerId = null;
        if (signal?.aborted) {
          finish(true);
          return;
        }
        if (dispatched >= waves.length) {
          finish(false);
          return;
        }
        const idx = dispatched;
        dispatched += 1;
        if (typeof onWave === 'function') {
          onWave(waves[idx], idx, waves.length);
        }
        if (signal?.aborted) {
          finish(true);
          return;
        }
        if (dispatched >= waves.length) {
          finish(false);
          return;
        }
        timerId = scheduleTimer(() => {
          if (timerId !== null) pendingTimers.delete(timerId);
          step();
        }, intervalMs);
        pendingTimers.add(timerId);
      };

      step();
    });
  }

  return { replayWaves, cancelAll };
}

const UC7_NAV_HASH_PREFIX = '#uc7=';

export function parseUc7NavHash(hashStr = '') {
  const raw = String(hashStr || '').trim();
  if (!raw.startsWith(UC7_NAV_HASH_PREFIX)) return null;
  const params = new URLSearchParams(raw.slice(UC7_NAV_HASH_PREFIX.length));
  const tab = params.get('tab') || '';
  const projectId = params.get('proj') || '';
  const personaKey = params.get('persona') || '';
  const seqRaw = Number(params.get('s'));
  const seq = Number.isFinite(seqRaw) && seqRaw > 0 ? seqRaw : 0;
  if (!tab && !projectId && !seq) return null;
  return { tab: tab || 'a2ui_canvas', projectId, personaKey, seq };
}

export function formatUc7NavHash({ tab = 'a2ui_canvas', projectId = '', personaKey = '', seq = 0 } = {}) {
  const params = new URLSearchParams();
  if (tab) params.set('tab', tab);
  if (projectId) params.set('proj', projectId);
  if (personaKey) params.set('persona', personaKey);
  if (seq > 0) params.set('s', String(seq));
  return `${UC7_NAV_HASH_PREFIX}${params.toString()}`;
}

export function createUc7NavigationHistory({
  onRestore = () => {},
  maxEntries = 30,
  useBrowserHistory = typeof window !== 'undefined' && typeof window.history?.pushState === 'function',
  win = typeof window !== 'undefined' ? window : null,
  signal = null,
} = {}) {
  const instanceId = `uc7_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  let seqCounter = 0;
  let entries = [];
  let cursor = -1;
  let isRestoring = false;
  let destroyed = false;

  function buildBrowserState(entry) {
    const current = (win?.history?.state && typeof win.history.state === 'object' && !Array.isArray(win.history.state))
      ? win.history.state
      : {};
    return {
      ...current,
      __uc7Nav: {
        instanceId,
        seq: entry.seq,
        tab: entry.tab,
        projectId: entry.projectId,
        personaKey: entry.personaKey,
        label: entry.label,
      },
    };
  }

  function buildNextUrl(entry) {
    const hash = formatUc7NavHash(entry);
    if (!win?.location) return hash;
    return `${win.location.pathname || ''}${win.location.search || ''}${hash}`;
  }

  function normalizeEntry(raw = {}) {
    const tab = String(raw.tab || 'a2ui_canvas');
    const projectId = String(raw.projectId || '');
    const personaKey = String(raw.personaKey || '');
    const label = String(raw.label || tab);
    const signature = String(raw.signature || `${tab}|${projectId}|${personaKey}|${label}`);
    return {
      seq: ++seqCounter,
      tab,
      projectId,
      personaKey,
      label,
      signature,
      surfaceSnapshot: raw.surfaceSnapshot || null,
    };
  }

  function push(rawEntry = {}, { replace = false } = {}) {
    if (destroyed || isRestoring) return null;
    const current = cursor >= 0 ? entries[cursor] : null;
    const incomingSig = String(
      rawEntry.signature
      || `${rawEntry.tab || 'a2ui_canvas'}|${rawEntry.projectId || ''}|${rawEntry.personaKey || ''}|${rawEntry.label || rawEntry.tab || 'a2ui_canvas'}`
    );

    if (!replace && current && current.signature === incomingSig) {
      if (rawEntry.surfaceSnapshot) current.surfaceSnapshot = rawEntry.surfaceSnapshot;
      if (rawEntry.label) current.label = String(rawEntry.label);
      return current;
    }

    const entry = normalizeEntry(rawEntry);
    if (replace && cursor >= 0) {
      entries[cursor] = entry;
    } else if (replace) {
      entries = [entry];
      cursor = 0;
    } else {
      entries = entries.slice(0, cursor + 1);
      entries.push(entry);
      if (entries.length > maxEntries) {
        const dropCount = entries.length - maxEntries;
        entries = entries.slice(dropCount);
      }
      cursor = entries.length - 1;
    }

    if (useBrowserHistory && win?.history) {
      try {
        const nextState = buildBrowserState(entry);
        const nextUrl = buildNextUrl(entry);
        if (replace && typeof win.history.replaceState === 'function') {
          win.history.replaceState(nextState, '', nextUrl);
        } else if (typeof win.history.pushState === 'function') {
          win.history.pushState(nextState, '', nextUrl);
        }
      } catch (_) {}
    }
    return entry;
  }

  function applyRestore(entry) {
    if (!entry || destroyed) return;
    isRestoring = true;
    try {
      onRestore(entry);
    } finally {
      isRestoring = false;
    }
  }

  function handlePopState(ev) {
    if (destroyed) return;
    const navState = ev?.state?.__uc7Nav;
    if (navState && navState.instanceId === instanceId) {
      const idx = entries.findIndex((e) => e.seq === navState.seq);
      if (idx >= 0) {
        cursor = idx;
        applyRestore(entries[idx]);
        return;
      }
    }
    const parsed = parseUc7NavHash(win?.location?.hash || '');
    if (!parsed) return;
    if (parsed.seq > 0) {
      const idxBySeq = entries.findIndex((e) => e.seq === parsed.seq);
      if (idxBySeq >= 0) {
        cursor = idxBySeq;
        applyRestore(entries[idxBySeq]);
        return;
      }
    }
    applyRestore({
      seq: parsed.seq || 0,
      tab: parsed.tab,
      projectId: parsed.projectId,
      personaKey: parsed.personaKey,
      label: parsed.tab,
      signature: `${parsed.tab}|${parsed.projectId}|${parsed.personaKey}`,
      surfaceSnapshot: null,
    });
  }

  if (useBrowserHistory && win?.addEventListener) {
    win.addEventListener('popstate', handlePopState, signal ? { signal } : undefined);
  }

  function canGoBack() {
    return cursor > 0;
  }

  function canGoForward() {
    return cursor >= 0 && cursor < entries.length - 1;
  }

  function back() {
    if (destroyed || !canGoBack()) return false;
    if (useBrowserHistory && win?.history?.back) {
      win.history.back();
      return true;
    }
    cursor -= 1;
    applyRestore(entries[cursor]);
    return true;
  }

  function forward() {
    if (destroyed || !canGoForward()) return false;
    if (useBrowserHistory && win?.history?.forward) {
      win.history.forward();
      return true;
    }
    cursor += 1;
    applyRestore(entries[cursor]);
    return true;
  }

  function destroy() {
    destroyed = true;
    if (useBrowserHistory && win?.removeEventListener && !signal) {
      win.removeEventListener('popstate', handlePopState);
    }
    entries = [];
    cursor = -1;
  }

  return {
    instanceId,
    push,
    replace: (entry) => push(entry, { replace: true }),
    back,
    forward,
    canGoBack,
    canGoForward,
    getCurrent: () => (cursor >= 0 ? entries[cursor] : null),
    getBackLabel: () => (canGoBack() ? entries[cursor - 1].label : ''),
    getForwardLabel: () => (canGoForward() ? entries[cursor + 1].label : ''),
    getEntries: () => [...entries],
    getCursor: () => cursor,
    isRestoringNow: () => isRestoring,
    destroy,
  };
}

let stylesInjected = false;

function ensureA2uiStyles() {
  if (stylesInjected) return;
  try {
    injectBasicCatalogStyles();
    stylesInjected = true;
  } catch (err) {
    console.warn('[UC7] Failed to inject basic catalog styles:', err);
  }
}

export function formatUserFacingSource(rawSource = '', { isPreserve = false, isLocal = false } = {}) {
  const src = String(rawSource || '').trim();
  if (isPreserve || /advisory/i.test(src)) return 'LG B2B Advisory';
  if (isLocal) return 'LG Demo Catalog';
  if (/crosswalk|competitor/i.test(src)) return 'LG Spec & Crosswalk';
  if (/live skulytics|live catalog|skulytics api/i.test(src)) return 'LG Verified Catalog (Live)';
  if (!src || /sqlite|gpt-|decision-1|oci|fastapi|azure/i.test(src)) return 'LG Commercial Catalog';
  return src;
}

export function sanitizeStatusBannerText(rawText = '') {
  const txt = String(rawText || '').trim();
  if (!txt) return '';
  if (/^Error:/i.test(txt)) return txt;
  if (/sqlite|skulytics\.db|partner_ops\.db|gpt-|decision-1|oci\s*fastapi|oci\s*live|azure\s*openai/i.test(txt)) {
    if (/crosswalk/i.test(txt)) return 'LG Spec & Crosswalk ready';
    if (/advisory/i.test(txt)) return 'LG B2B Advisory ready';
    return 'LG Commercial Catalog';
  }
  return txt;
}

function buildStudioShellMarkup({ title, eyebrow }) {
  return `
    <div class="uc7-shell">
      <header class="uc7-admin-bar" id="uc7-adminBar">
        <div class="uc7-header-copy">
          ${eyebrow ? `<span class="uc7-eyebrow">${escapeHtml(eyebrow)}</span>` : ''}
          <h1>${escapeHtml(title)}</h1>
        </div>
        <div class="uc7-header-controls">
          <div class="uc7-header-extra-slot" data-uc7-header-extra></div>
          <button type="button" class="uc7-inspector-toggle" id="uc7-inspectorToggleBtn" title="Toggle Live A2UI Stream Inspector">&lt;/&gt; Stream</button>
        </div>
      </header>

      <div class="uc7-partner-header" id="uc7-partnerHeader" data-uc7-partner-header hidden></div>

      <div class="uc7-workspace">
        <aside class="uc7-chat-pane" aria-label="AI Procurement Copilot">
          <div class="uc7-chat-header">
            <span class="uc7-chat-header-title">${escapeHtml(UC7_COPILOT_UI_CONFIG.headerTitle)}</span>
            <span class="uc7-chat-header-meta">${escapeHtml(UC7_COPILOT_UI_CONFIG.headerMeta)}</span>
          </div>
          <div class="uc7-chat-scroll-wrap">
            <div class="uc7-chat-scroll" id="uc7-chatScroll">
              <div class="uc7-chat-feed" id="uc7-chatFeed" aria-live="polite"></div>
            </div>
            <button type="button" class="uc7-scroll-bottom-btn" id="uc7-scrollBottomBtn" hidden aria-label="Scroll to latest message" title="Jump to latest message">
              <span aria-hidden="true">↓</span>
            </button>
          </div>

          <div class="uc7-chat-dock">
            <details class="uc7-prompts-disclosure" id="uc7-promptsDisclosure">
              <summary class="uc7-prompts-summary">${escapeHtml(UC7_COPILOT_UI_CONFIG.promptsSummary)}</summary>
              <div class="uc7-preset-strip" id="uc7-presetStrip"></div>
            </details>

            <form class="uc7-chat-form" id="uc7-chatForm">
              <textarea class="uc7-chat-input" id="uc7-chatInput" rows="1"
                aria-label="Ask LG B2B specifications, crosswalks, or quotes"
                placeholder="${escapeHtml(UC7_COPILOT_UI_CONFIG.inputPlaceholder)}" autocomplete="off"></textarea>
              <button type="submit" class="uc7-send-btn" id="uc7-sendBtn" aria-label="Send message" title="Send">
                <svg class="uc7-send-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                  <polyline points="12 5 19 12 12 19"></polyline>
                </svg>
              </button>
              <button type="button" class="uc7-reset-btn" id="uc7-resetBtn" aria-label="Reset conversation" title="Reset conversation">↻</button>
            </form>
            <p class="uc7-status-line" id="uc7-statusLine"><span class="uc7-status-text">Ready</span></p>
          </div>
        </aside>

        <div class="uc7-surface-pane">
          <div class="uc7-stream-banner" id="uc7-streamBanner" data-uc7-stream-banner aria-live="polite">
            <div class="uc7-stream-left">
              <div class="uc7-hist-nav-group" role="group" aria-label="Surface History">
                <button type="button" class="uc7-hist-nav-btn" id="uc7-histBackBtn" disabled title="No previous screen" aria-label="Back">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>
                </button>
                <button type="button" class="uc7-hist-nav-btn" id="uc7-histFwdBtn" disabled title="No next screen" aria-label="Forward">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>
                </button>
              </div>
              <span class="uc7-stream-dot" aria-hidden="true"></span>
              <span class="uc7-workspace-brand">LG Commercial Desk</span>
              <span class="uc7-brand-sep" aria-hidden="true">/</span>
              <span class="uc7-turn-type-badge" id="uc7-turnTypeBadge">Concierge</span>
              <div class="uc7-stage-pills" id="uc7-stagePills" hidden aria-hidden="true">
                <span class="uc7-stage-pill" data-uc7-stage="routing">1. Routing</span>
                <span class="uc7-stage-pill" data-uc7-stage="scaffold">2. Grounding</span>
                <span class="uc7-stage-pill" data-uc7-stage="composing">3. Brief</span>
              </div>
              <span class="uc7-stream-text" id="uc7-streamText">Verified LG commercial workspace ready</span>
            </div>
            <div class="uc7-stream-right">
              <span class="uc7-stream-meta" id="uc7-streamMeta">0 blocks</span>
              <span class="uc7-ribbon-sep" aria-hidden="true"></span>
              <button type="button" class="uc7-ribbon-action-btn" id="uc7-copyEmailBtn" aria-label="Copy for Email" title="Copy current UI as Gmail/Outlook-safe HTML">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"></rect><polyline points="22,6 12,13 2,6"></polyline></svg>
                <span>Email</span>
              </button>
              <button type="button" class="uc7-ribbon-action-btn" id="uc7-exportHtmlBtn" aria-label="Export Quick Page" title="Export Standalone Quick Page (.html)">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                <span>HTML</span>
              </button>
              <button type="button" class="uc7-admin-unfold-btn" id="uc7-adminUnfoldBtn" title="Show Studio &amp; Demo Controls" aria-label="Show Studio Controls" hidden>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="21" x2="4" y2="14"></line><line x1="4" y1="10" x2="4" y2="3"></line><line x1="12" y1="21" x2="12" y2="12"></line><line x1="12" y1="8" x2="12" y2="3"></line><line x1="20" y1="21" x2="20" y2="16"></line><line x1="20" y1="12" x2="20" y2="3"></line><line x1="1" y1="14" x2="7" y2="14"></line><line x1="9" y1="8" x2="15" y2="8"></line><line x1="17" y1="16" x2="23" y2="16"></line></svg>
                <span>Studio Controls</span>
              </button>
            </div>
          </div>

          <div class="uc7-partner-pane" id="uc7-partnerPane" data-uc7-partner-pane hidden></div>

          <div class="uc7-canvas-stage" id="uc7-canvasStage" data-uc7-canvas-stage>
            <div class="uc7-shimmer-overlay" id="uc7-shimmerOverlay" hidden aria-live="polite">
              <div class="uc7-shimmer-card-shell">
                <div class="uc7-shimmer-top">
                  <span class="uc7-stream-dot" aria-hidden="true"></span>
                  <span class="uc7-shimmer-label" id="uc7-shimmerLabel">Analyzing request &amp; checking LG commercial catalog...</span>
                  <span class="uc7-shimmer-elapsed" id="uc7-shimmerElapsed">0.0s</span>
                </div>
                <div class="uc7-shimmer-bar is-title"></div>
                <div class="uc7-shimmer-bar is-sub"></div>
                <div class="uc7-shimmer-kpis">
                  <div class="uc7-shimmer-kpi"></div>
                  <div class="uc7-shimmer-kpi"></div>
                  <div class="uc7-shimmer-kpi"></div>
                </div>
                <div class="uc7-shimmer-cards">
                  <div class="uc7-shimmer-card">
                    <div class="uc7-shimmer-bar is-card"></div>
                    <div class="uc7-shimmer-bar is-short"></div>
                  </div>
                  <div class="uc7-shimmer-card">
                    <div class="uc7-shimmer-bar is-card"></div>
                    <div class="uc7-shimmer-bar is-short"></div>
                  </div>
                </div>
              </div>
            </div>
            <div class="uc7-surface-scroll">
              <div class="uc7-surface-inner">
                <div class="uc7-surface-host a2ui-light" id="uc7-surfaceHost"></div>
              </div>
            </div>
          </div>
        </div>

        <div class="uc7-drawer-backdrop" id="uc7-drawerBackdrop" hidden></div>

        <aside class="uc7-inspector-drawer" id="uc7-inspectorDrawer" hidden aria-label="Live A2UI Protocol Stream">
          <div class="uc7-inspector-tabs">
            <button type="button" class="uc7-inspector-tab is-active" data-uc7-tab="stream">Live Stream</button>
            <button type="button" class="uc7-inspector-tab" data-uc7-tab="messages">Messages</button>
            <button type="button" class="uc7-inspector-tab" data-uc7-tab="datamodel">DataModel</button>
            <button type="button" class="uc7-inspector-tab" data-uc7-tab="actions">Actions</button>
          </div>
          <pre class="uc7-inspector-output" id="uc7-inspectorOutput">Waiting for stream...</pre>
        </aside>
      </div>
    </div>

    <div class="uc7-image-modal" id="uc7-imageModal" hidden role="dialog" aria-modal="true" aria-label="Product image preview">
      <div class="uc7-image-modal-card">
        <div class="uc7-image-modal-head">
          <span class="uc7-image-modal-title" id="uc7-imageModalTitle">Product Image</span>
          <button type="button" class="uc7-image-modal-close" id="uc7-imageModalCloseBtn" aria-label="Close image preview">×</button>
        </div>
        <div class="uc7-image-modal-stage">
          <img id="uc7-imageModalImg" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E" alt="" />
        </div>
        <div class="uc7-image-modal-foot">
          <span class="uc7-image-modal-hint">Click outside or press Esc to close</span>
          <a class="uc7-image-modal-link" id="uc7-imageModalOriginalLink" href="#" target="_blank" rel="noopener noreferrer">Open Original ↗</a>
        </div>
      </div>
    </div>
  `;
}

export function mountUc7Studio({
  rootEl,
  partnerTransport = null,
  turnClient = null,
  healthClient = null,
  title = 'LG North America B2B A2UI Studio',
  eyebrow = '',
  initialMode = 'live',
  initialStatusText = 'Ready · Custom A2UI v1.0 Catalog',
  initialAdminFolded = false,
  renderHeaderExtra = null,
} = {}) {
  if (!rootEl) return null;
  ensureA2uiStyles();

  const lifecycleController = typeof AbortController === 'function'
    ? new AbortController()
    : { signal: undefined, abort() {} };
  const sigOpts = lifecycleController.signal ? { signal: lifecycleController.signal } : undefined;
  const activeTimers = new Set();
  const activeRafs = new Set();
  let destroyed = false;
  let activeTurnAbort = null;
  let headerExtraCleanup = null;

  const trackTimeout = (fn, ms) => {
    if (destroyed) return null;
    const id = setTimeout(() => {
      activeTimers.delete(id);
      if (!destroyed) fn();
    }, ms);
    activeTimers.add(id);
    return id;
  };

  const clearTrackedTimeout = (id) => {
    if (id == null) return;
    clearTimeout(id);
    activeTimers.delete(id);
  };

  const trackRaf = (fn) => {
    if (destroyed || typeof requestAnimationFrame !== 'function') return null;
    const id = requestAnimationFrame((ts) => {
      activeRafs.delete(id);
      if (!destroyed) fn(ts);
    });
    activeRafs.add(id);
    return id;
  };

  const prefersReducedMotion = Boolean(
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  const replayScheduler = createProgressiveReplayScheduler({
    intervalMs: 30,
    scheduleTimer: trackTimeout,
    clearTimer: clearTrackedTimeout,
    prefersReducedMotion,
  });

  if (lifecycleController.signal) {
    lifecycleController.signal.addEventListener('abort', () => {
      replayScheduler.cancelAll();
      for (const id of activeTimers) clearTimeout(id);
      activeTimers.clear();
      if (typeof cancelAnimationFrame === 'function') {
        for (const id of activeRafs) cancelAnimationFrame(id);
      }
      activeRafs.clear();
    }, { once: true });
  }

  // Render single-source canonical DOM inside rootEl (strictly zero external DOM coupling)
  rootEl.innerHTML = buildStudioShellMarkup({ title, eyebrow });

  const dom = {
    adminBar: rootEl.querySelector('#uc7-adminBar'),
    headerExtraSlot: rootEl.querySelector('[data-uc7-header-extra]'),
    adminUnfoldBtn: rootEl.querySelector('#uc7-adminUnfoldBtn'),
    promptsDisclosure: rootEl.querySelector('#uc7-promptsDisclosure'),
    presetStrip: rootEl.querySelector('#uc7-presetStrip'),
    chatScroll: rootEl.querySelector('#uc7-chatScroll') || rootEl.querySelector('.uc7-chat-scroll'),
    scrollBottomBtn: rootEl.querySelector('#uc7-scrollBottomBtn'),
    chatFeed: rootEl.querySelector('#uc7-chatFeed'),
    chatForm: rootEl.querySelector('#uc7-chatForm'),
    chatInput: rootEl.querySelector('#uc7-chatInput'),
    sendBtn: rootEl.querySelector('#uc7-sendBtn'),
    resetBtn: rootEl.querySelector('#uc7-resetBtn'),
    statusLine: rootEl.querySelector('#uc7-statusLine'),
    turnTypeBadge: rootEl.querySelector('#uc7-turnTypeBadge'),
    stagePillsWrap: rootEl.querySelector('#uc7-stagePills'),
    stagePills: rootEl.querySelectorAll('#uc7-stagePills [data-uc7-stage]'),
    streamBanner: rootEl.querySelector('#uc7-streamBanner'),
    histBackBtn: rootEl.querySelector('#uc7-histBackBtn'),
    histFwdBtn: rootEl.querySelector('#uc7-histFwdBtn'),
    streamText: rootEl.querySelector('#uc7-streamText'),
    streamMeta: rootEl.querySelector('#uc7-streamMeta'),
    partnerHeader: rootEl.querySelector('#uc7-partnerHeader'),
    partnerPane: rootEl.querySelector('#uc7-partnerPane'),
    canvasStage: rootEl.querySelector('#uc7-canvasStage'),
    shimmerOverlay: rootEl.querySelector('#uc7-shimmerOverlay'),
    shimmerLabel: rootEl.querySelector('#uc7-shimmerLabel'),
    shimmerElapsed: rootEl.querySelector('#uc7-shimmerElapsed'),
    surfaceHost: rootEl.querySelector('#uc7-surfaceHost'),
    copyEmailBtn: rootEl.querySelector('#uc7-copyEmailBtn'),
    exportHtmlBtn: rootEl.querySelector('#uc7-exportHtmlBtn'),
    inspectorToggleBtn: rootEl.querySelector('#uc7-inspectorToggleBtn'),
    drawerBackdrop: rootEl.querySelector('#uc7-drawerBackdrop'),
    inspectorDrawer: rootEl.querySelector('#uc7-inspectorDrawer'),
    inspectorTabs: rootEl.querySelectorAll('[data-uc7-tab]'),
    inspectorOutput: rootEl.querySelector('#uc7-inspectorOutput'),
    imageModal: rootEl.querySelector('#uc7-imageModal'),
    imageModalImg: rootEl.querySelector('#uc7-imageModalImg'),
    imageModalTitle: rootEl.querySelector('#uc7-imageModalTitle'),
    imageModalCloseBtn: rootEl.querySelector('#uc7-imageModalCloseBtn'),
    imageModalOriginalLink: rootEl.querySelector('#uc7-imageModalOriginalLink'),
  };

  const state = {
    mode: initialMode === 'preset' ? 'preset' : 'live',
    allowLiveSkulytics: false,
    sessionId: '',
    stage: 'concierge',
    surfaceType: 'Concierge',
    busy: false,
    inspectorOpen: false,
    inspectorTab: 'stream',
    inboundMessages: [],
    lastTurnMessages: [],
    liveStreamLines: [],
    actionLogs: [],
    latestComponentsMap: new Map(),
    activeSurface: null,
    chatPinnedToBottom: true,
    turnValidationError: '',
    suppressDeleteClear: false,
    liveHealthCounts: null,
  };

  const localEngine = createUc7LocalEngine();
  let turnHistorySeq = 0;

  function buildSurfaceSnapshot() {
    const msgs = state.lastTurnMessages.length ? [...state.lastTurnMessages] : [...state.inboundMessages];
    return {
      messages: msgs,
      stage: state.stage,
      surfaceType: state.surfaceType,
      bannerText: dom.streamText?.textContent || 'LG Commercial Workspace',
      bannerMeta: dom.streamMeta?.textContent || `${state.latestComponentsMap.size} blocks`,
      engineSnap: state.mode === 'preset' && typeof localEngine.snapshot === 'function'
        ? localEngine.snapshot()
        : null,
    };
  }

  let partnerShellRef = null;

  function syncHistoryButtons() {
    if (destroyed) return;
    const canBack = navHistory.canGoBack();
    const canForward = navHistory.canGoForward();
    const backLbl = navHistory.getBackLabel();
    const fwdLbl = navHistory.getForwardLabel();
    if (dom.histBackBtn) {
      dom.histBackBtn.disabled = !canBack;
      dom.histBackBtn.title = canBack ? `Back to ${backLbl || 'previous view'}` : 'No previous screen';
    }
    if (dom.histFwdBtn) {
      dom.histFwdBtn.disabled = !canForward;
      dom.histFwdBtn.title = canForward ? `Forward to ${fwdLbl || 'next view'}` : 'No next screen';
    }
    if (partnerShellRef?.isActive()) {
      partnerShellRef.renderHeader();
    }
  }

  const initialParsedHash = typeof window !== 'undefined'
    ? parseUc7NavHash(window.location?.hash || '')
    : null;

  const navHistory = createUc7NavigationHistory({
    signal: lifecycleController.signal,
    onRestore(entry) {
      if (destroyed || !entry) return;
      abortActiveTurn();
      hideTurnShimmer();
      removeThinkingBubble();
      const snap = entry.surfaceSnapshot;
      if (snap && Array.isArray(snap.messages) && snap.messages.length) {
        if (snap.engineSnap && localEngine.restore) {
          localEngine.restore(snap.engineSnap);
        }
        updateTurnType(snap.stage, snap.surfaceType);
        state.inboundMessages = [];
        state.latestComponentsMap.clear();
        state.lastTurnMessages = [...snap.messages];
        applyA2uiMessages(snap.messages);
        finishStreamBanner(snap.bannerText, snap.bannerMeta);
      }
      if (partnerShellRef?.isActive()) {
        Promise.resolve(partnerShellRef.restoreNavigationState({
          tab: entry.tab,
          projectId: entry.projectId,
          personaKey: entry.personaKey,
        })).finally(() => syncHistoryButtons());
      } else {
        syncHistoryButtons();
      }
      setStatus(`Navigated to ${entry.label || entry.tab}`);
    },
  });

  dom.histBackBtn?.addEventListener('click', () => {
    navHistory.back();
  }, sigOpts);

  dom.histFwdBtn?.addEventListener('click', () => {
    navHistory.forward();
  }, sigOpts);
  let shimmerTimerId = null;
  let thinkingBubbleEl = null;

  function removeThinkingBubble() {
    if (thinkingBubbleEl) {
      thinkingBubbleEl.remove();
      thinkingBubbleEl = null;
    }
  }

  function showThinkingBubble() {
    if (destroyed || !dom.chatFeed || typeof document === 'undefined') return;
    removeThinkingBubble();
    clearEmptyStarters();
    const item = document.createElement('div');
    item.className = 'uc7-msg uc7-msg-assistant uc7-msg-thinking';
    const bubble = document.createElement('div');
    bubble.className = 'uc7-msg-bubble';
    const dots = document.createElement('div');
    dots.className = 'uc7-thinking-dots';
    dots.setAttribute('aria-label', 'Preparing response');
    dots.innerHTML = '<span></span><span></span><span></span>';
    bubble.appendChild(dots);
    item.appendChild(bubble);
    dom.chatFeed.appendChild(item);
    thinkingBubbleEl = item;
    scrollChatToBottom({ force: true });
  }

  function hideTurnShimmer() {
    clearTrackedTimeout(shimmerTimerId);
    shimmerTimerId = null;
    if (dom.shimmerOverlay) dom.shimmerOverlay.hidden = true;
    dom.surfaceHost?.classList.remove('is-pending-hydration');
  }

  function updateTurnShimmer(label) {
    if (destroyed || !dom.shimmerLabel || !label) return;
    dom.shimmerLabel.textContent = sanitizeStatusBannerText(label) || label;
  }

  function showTurnShimmer(label) {
    if (destroyed || !dom.shimmerOverlay) return;
    clearTrackedTimeout(shimmerTimerId);
    shimmerTimerId = null;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    updateTurnShimmer(label || 'Analyzing request & checking LG commercial catalog...');
    if (dom.shimmerElapsed) dom.shimmerElapsed.textContent = '0.0s';
    dom.shimmerOverlay.hidden = false;
    const tick = () => {
      if (destroyed || !dom.shimmerOverlay || dom.shimmerOverlay.hidden) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (dom.shimmerElapsed) {
        dom.shimmerElapsed.textContent = `${((now - startedAt) / 1000).toFixed(1)}s`;
      }
      shimmerTimerId = trackTimeout(tick, 100);
    };
    shimmerTimerId = trackTimeout(tick, 100);
  }

  function abortActiveTurn() {
    replayScheduler.cancelAll();
    hideTurnShimmer();
    removeThinkingBubble();
    if (activeTurnAbort) {
      activeTurnAbort.abort();
      activeTurnAbort = null;
    }
  }

  async function refreshLiveHealthCounts() {
    if (!healthClient || typeof healthClient.getHealth !== 'function' || destroyed) return null;
    try {
      const payload = await healthClient.getHealth();
      if (destroyed) return null;
      if (payload && typeof payload.counts === 'object' && payload.counts) {
        state.liveHealthCounts = payload.counts;
      }
      return payload || null;
    } catch (_) {
      return null;
    }
  }

  function extractTier1PromoteIntent() {
    const skus = [];
    const seen = new Set();
    const addSku = (rawSku, qty = 10) => {
      const sku = String(rawSku || '').trim().toUpperCase();
      if (!sku || sku === 'MULTI-SUITE-BOM' || seen.has(sku)) return;
      seen.add(sku);
      const parsedQty = Math.max(1, Math.min(2000, Number(qty) || 10));
      skus.push({ sku, qty: parsedQty });
    };
    for (const comp of state.latestComponentsMap.values()) {
      addSku(comp?.sku, comp?.qty || comp?.units || 10);
      addSku(comp?.product?.sku, comp?.product?.qty || 10);
      addSku(comp?.selectedProduct?.sku, comp?.selectedProduct?.qty || 10);
      if (Array.isArray(comp?.models)) {
        for (const m of comp.models) addSku(m?.sku, m?.qty || 10);
      }
      if (Array.isArray(comp?.typologies)) {
        for (const t of comp.typologies) {
          const tUnits = Number(t?.units) || 10;
          if (Array.isArray(t?.slots)) {
            for (const s of t.slots) addSku(s?.sku || s?.product?.sku, tUnits);
          }
        }
      }
      if (Array.isArray(comp?.rows)) {
        const projUnits = Number(comp?.projectUnits) || 10;
        for (const r of comp.rows) addSku(r?.lgMatch?.sku || r?.lgSku, r?.qty || projUnits);
      }
      if (Array.isArray(comp?.appliances)) {
        for (const a of comp.appliances) addSku(a?.sku || a?.product?.sku, a?.qty || 10);
      }
      if (Array.isArray(comp?.points)) {
        for (const p of comp.points.slice(0, 6)) addSku(p?.sku, 10);
      }
    }
    if (!skus.length) return null;
    return {
      project_name: `Tier 1 Workspace (${skus.length} Models)`,
      selected_skus: skus,
      delivery_tier: 'standard',
    };
  }

  const partnerShell = partnerTransport
    ? createUc7PartnerShell({
        rootEl,
        headerEl: dom.partnerHeader,
        paneEl: dom.partnerPane,
        canvasStageEl: dom.canvasStage,
        streamBannerEl: dom.streamBanner,
        transport: partnerTransport,
        portalRole: 'buyer',
        initialNav: initialParsedHash,
        onStatus: (msg, isErr) => setStatus(msg, isErr),
        onAskCopilot: (promptText) => handleTurn({ message: promptText, userEcho: promptText }),
        getTier1PromoteIntent: extractTier1PromoteIntent,
        onNavigate: (navInfo, { replace = false } = {}) => {
          if (!navInfo || navHistory.isRestoringNow()) return;
          const snapshot = navInfo.tab === 'a2ui_canvas' ? buildSurfaceSnapshot() : null;
          const payload = {
            ...navInfo,
            surfaceSnapshot: snapshot,
            signature: navInfo.tab === 'a2ui_canvas'
              ? `${navInfo.tab}|${navInfo.projectId || ''}|${navInfo.personaKey || ''}|${state.surfaceType}|${turnHistorySeq}`
              : `${navInfo.tab}|${navInfo.projectId || ''}|${navInfo.personaKey || ''}`,
          };
          if (replace) navHistory.replace(payload);
          else navHistory.push(payload);
          syncHistoryButtons();
        },
        getHistoryState: () => ({
          canBack: navHistory.canGoBack(),
          canForward: navHistory.canGoForward(),
          backLabel: navHistory.getBackLabel(),
          forwardLabel: navHistory.getForwardLabel(),
        }),
        onHistoryBack: () => navHistory.back(),
        onHistoryForward: () => navHistory.forward(),
      })
    : null;
  partnerShellRef = partnerShell;

  async function activatePartnerPortal() {
    if (!partnerShell || destroyed || state.mode !== 'live') return;
    refreshLiveHealthCounts().then((payload) => {
      if (destroyed) return;
      const counts = payload?.counts || state.liveHealthCounts;
      if (state.mode === 'live' && counts && state.stage === 'concierge') {
        renderConciergeHome({
          clearChat: false,
          statusText: `Connected to LG Partner Portal (${counts.lg_products} LG / ${counts.competitor_refs} Comp SKUs).`,
        });
      }
    });
    try {
      await partnerShell.activate();
    } catch (err) {
      if (!destroyed) {
        setStatus(`Partner Portal sync warning: ${err?.message || err}`, true);
      }
    }
  }

  function deactivatePartnerPortal() {
    partnerShell?.deactivate();
  }

  if (dom.surfaceHost) {
    dom.surfaceHost.addEventListener('context-request', (ev) => {
      if (ev.context === A2UI_MARKDOWN_CONTEXT && typeof ev.callback === 'function') {
        ev.stopPropagation();
        ev.callback(renderSafeMarkdown);
      }
    }, sigOpts);

    dom.surfaceHost.addEventListener('uc7-custom-action', async (ev) => {
      const detail = ev.detail || {};
      state.actionLogs.unshift({
        timestamp: new Date().toISOString(),
        ...detail,
      });
      if (state.actionLogs.length > 25) state.actionLogs.pop();
      renderInspector();

      if (detail.name === 'export_submittal_binder' && partnerShell?.isActive()) {
        await partnerShell.switchTab('submittals');
        return;
      }
      if ((detail.name === 'draft_tech_request' || detail.name === 'submit_bsr_request') && partnerShell?.isActive()) {
        const ctx = detail.context || {};
        if (typeof partnerShell.openRequestComposer === 'function') {
          await partnerShell.openRequestComposer({
            requestType: ctx.requestType || (detail.name === 'draft_tech_request' ? 'TECH' : 'SPA'),
            summary: ctx.summary || '',
          });
        } else {
          await partnerShell.switchTab('bsr_requests');
        }
        return;
      }
      if (detail.name === 'open_eol_substitutes' && partnerShell?.isActive()) {
        await partnerShell.switchTab('projects_bom');
        return;
      }
      if (detail.prompt) {
        await handleTurn({ message: detail.prompt, userEcho: detail.prompt });
        return;
      }
      if (detail.name && detail.name !== 'noop_preview') {
        await handleTurn({
          action: { name: detail.name, surfaceId: UC7_SURFACE_ID, context: detail.context || {} },
          userEcho: detail.label || `[Action] ${detail.name}`,
        });
      }
    }, sigOpts);
  }

  const surfaceEl = typeof document !== 'undefined' ? document.createElement('a2ui-surface') : null;
  if (surfaceEl && dom.surfaceHost) {
    surfaceEl.className = 'uc7-a2ui-surface a2ui-light';
    dom.surfaceHost.replaceChildren(surfaceEl);
  }

  function revealAndCheckSurfaceFormValidation({ includeSlidersOnly = false } = {}) {
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('uc7-form-submit-attempt'));
    }
    const invalidFields = [];
    const walkShadow = (root) => {
      if (!root?.querySelectorAll) return;
      for (const el of root.querySelectorAll('*')) {
        if (!includeSlidersOnly && el.tagName === 'LG-A2UI-TEXTFIELD' && el.controller?.props?.isValid === false) {
          invalidFields.push(el);
        } else if (el.tagName === 'LG-A2UI-SLIDER' && el.hasValidationError) {
          invalidFields.push(el);
        }
        if (el.shadowRoot) walkShadow(el.shadowRoot);
      }
    };
    walkShadow(dom.surfaceHost);
    if (invalidFields.length > 0) {
      const firstInput = invalidFields[0].shadowRoot?.querySelector('input.num-input, input, textarea');
      firstInput?.focus?.();
      setStatus(
        includeSlidersOnly
          ? 'Please enter a valid number within the allowed min/max cap before recalculating.'
          : 'Please complete the required consultation fields highlighted below.',
        true
      );
      return false;
    }
    return true;
  }

  let activeBatchErrors = null;
  const processor = new MessageProcessor(
    [lgB2bCatalog, basicCatalog],
    async (actionPayload) => {
      if (destroyed) return;
      state.actionLogs.unshift({
        timestamp: new Date().toISOString(),
        ...actionPayload,
      });
      if (state.actionLogs.length > 25) state.actionLogs.pop();
      renderInspector();

      if (actionPayload.name === 'noop_preview') return;
      if (actionPayload.name === 'submit_bsr_request' && partnerShell?.isActive()) {
        const ctx = actionPayload.context || {};
        if (typeof partnerShell.openRequestComposer === 'function') {
          await partnerShell.openRequestComposer({
            requestType: ctx.requestType || 'SPA',
            summary: ctx.summary || '',
          });
        } else {
          await partnerShell.switchTab('bsr_requests');
        }
        return;
      }
      if (actionPayload.name === 'submit_booking' && !revealAndCheckSurfaceFormValidation()) return;
      if (
        (actionPayload.name === 'recalculate_quote' || actionPayload.name === 'apply_filters')
        && !revealAndCheckSurfaceFormValidation({ includeSlidersOnly: true })
      ) {
        return;
      }
      await handleTurn({ action: actionPayload, userEcho: `[Action] ${actionPayload.name}` });
    },
    {
      version: '1.0',
      validationConfig: STRICT_VALIDATION,
      reportErrorsOnly: true,
      errorHandler: (err) => {
        console.warn('[UC7 A2UI error]', err);
        const msg = err?.message || 'Unknown error';
        state.turnValidationError = msg;
        if (Array.isArray(activeBatchErrors)) activeBatchErrors.push(msg);
        setStatus(`A2UI Validation Notice: ${msg}`, true);
      },
    }
  );

  processor.onSurfaceCreated((surface) => {
    if (destroyed) return;
    if (surface.id === UC7_SURFACE_ID || !state.activeSurface) {
      state.activeSurface = surface;
      if (surfaceEl) surfaceEl.surface = surface;
      renderInspector();
    }
  });

  processor.onSurfaceDeleted((surfaceId) => {
    if (destroyed || state.suppressDeleteClear) return;
    if (state.activeSurface?.id === surfaceId) {
      state.activeSurface = null;
      if (surfaceEl) surfaceEl.surface = undefined;
      renderInspector();
    }
  });

  function setStatus(text, isError = false) {
    if (destroyed || !dom.statusLine) return;
    const clean = String(text ?? '');
    dom.statusLine.title = clean;
    if (typeof document !== 'undefined' && typeof dom.statusLine.replaceChildren === 'function') {
      const span = document.createElement('span');
      span.className = 'uc7-status-text';
      span.textContent = clean;
      dom.statusLine.replaceChildren(span);
    } else {
      dom.statusLine.textContent = clean;
    }
    dom.statusLine.classList.toggle('is-error', Boolean(isError));
  }

  let resetConfirmTimer = null;
  let undoResetTimer = null;
  let lastResetBackup = null;

  function clearResetPending() {
    clearTrackedTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
    if (dom.resetBtn) {
      delete dom.resetBtn.dataset.confirmPending;
      dom.resetBtn.classList.remove('is-confirm-pending');
      dom.resetBtn.title = 'Reset workspace';
      dom.resetBtn.setAttribute('aria-label', 'Reset workspace');
    }
  }

  function hasUnsavedWorkspaceWork() {
    return Boolean(state.stage && state.stage !== 'concierge') || state.latestComponentsMap.size > 4;
  }

  function updateTurnType(stage, surfaceType = '') {
    state.stage = stage || 'discover';
    const labelMap = {
      concierge: 'Concierge',
      discover: 'Product Discovery',
      clarify: 'Guided Intake',
      narrow: 'Guided Narrowing',
      tradeoff: 'Spec Trade-Off',
      out_of_scope: 'Catalog Scope',
      inspect: 'Spec Inspector',
      compare: 'Comparison Matrix',
      quote: 'USD Quote',
      book: 'Consultation',
      advisory: 'B2B Advisory',
    };
    state.surfaceType = surfaceType || labelMap[state.stage] || 'Dynamic UI';
    if (dom.turnTypeBadge) {
      dom.turnTypeBadge.textContent = state.surfaceType;
    }
  }

  function appendStreamLogLine(line) {
    if (destroyed || !line) return;
    state.liveStreamLines.push(line);
    if (state.liveStreamLines.length > 160) {
      state.liveStreamLines = state.liveStreamLines.slice(-160);
    }
    renderInspector();
  }

  function isChatNearBottom() {
    if (!dom.chatScroll) return true;
    const dist = dom.chatScroll.scrollHeight - dom.chatScroll.scrollTop - dom.chatScroll.clientHeight;
    return dist <= 48;
  }

  function updateScrollBottomBtn() {
    if (!dom.scrollBottomBtn || !dom.chatScroll) return;
    const hasOverflow = dom.chatScroll.scrollHeight > dom.chatScroll.clientHeight + 24;
    dom.scrollBottomBtn.hidden = !hasOverflow || state.chatPinnedToBottom;
  }

  function scrollChatToBottom({ force = false, smooth = false } = {}) {
    if (destroyed || !dom.chatScroll) return;
    if (force) state.chatPinnedToBottom = true;
    if (!force && !state.chatPinnedToBottom) {
      updateScrollBottomBtn();
      return;
    }
    const apply = () => {
      if (destroyed || !dom.chatScroll) return;
      if (smooth && typeof dom.chatScroll.scrollTo === 'function') {
        dom.chatScroll.scrollTo({ top: dom.chatScroll.scrollHeight, behavior: 'smooth' });
      } else {
        dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
      }
      updateScrollBottomBtn();
    };
    apply();
    trackRaf(apply);
  }

  function clearEmptyStarters() {
    dom.chatFeed?.querySelector('#uc7-emptyStarters')?.remove();
  }

  dom.chatScroll?.addEventListener('scroll', () => {
    state.chatPinnedToBottom = isChatNearBottom();
    updateScrollBottomBtn();
  }, { passive: true, ...(sigOpts || {}) });

  dom.scrollBottomBtn?.addEventListener('click', () => {
    scrollChatToBottom({ force: true, smooth: true });
  }, sigOpts);

  function setPipelinePhase(phase = 'idle') {
    if (!dom.stagePillsWrap) return;
    const order = ['routing', 'scaffold', 'composing'];
    if (phase === 'idle' || phase === 'done') {
      dom.stagePillsWrap.hidden = true;
      dom.stagePills?.forEach((el) => el.classList.remove('is-active', 'is-done'));
      return;
    }
    dom.stagePillsWrap.hidden = false;
    const activeIdx = Math.max(0, order.indexOf(phase));
    dom.stagePills?.forEach((el) => {
      const idx = order.indexOf(el.dataset.uc7Stage || '');
      el.classList.toggle('is-done', idx >= 0 && idx < activeIdx);
      el.classList.toggle('is-active', idx === activeIdx);
    });
  }

  function showStreamBanner(text, meta = '', isStreaming = true) {
    if (destroyed || !dom.streamBanner) return;
    if (!partnerShell?.isActive() || partnerShell.getActiveTab() === 'a2ui_canvas') {
      dom.streamBanner.hidden = false;
    }
    dom.streamBanner.classList.toggle('is-streaming', Boolean(isStreaming));
    if (dom.streamText) dom.streamText.textContent = sanitizeStatusBannerText(text);
    if (dom.streamMeta) dom.streamMeta.textContent = meta;
    dom.surfaceHost?.classList.toggle('is-streaming', Boolean(isStreaming));
    if (!isStreaming) {
      dom.surfaceHost?.classList.remove('is-pending-hydration');
      setPipelinePhase('done');
    }
  }

  function finishStreamBanner(text, meta = '') {
    showStreamBanner(text, meta, false);
  }

  function createStreamingChatBubble() {
    if (destroyed || !dom.chatFeed) return null;
    clearEmptyStarters();
    const item = document.createElement('div');
    item.className = 'uc7-msg uc7-msg-assistant is-streaming-chat';
    const bubble = document.createElement('div');
    bubble.className = 'uc7-msg-bubble';
    const body = document.createElement('p');
    bubble.appendChild(body);
    item.appendChild(bubble);
    dom.chatFeed.appendChild(item);
    scrollChatToBottom();
    return { item, body };
  }

  function attachAdvisoryBridges(itemEl, bridges) {
    if (!itemEl || !Array.isArray(bridges) || !bridges.length) return;
    const valid = bridges.filter((b) => b && b.label && b.prompt).slice(0, 3);
    if (!valid.length) return;
    const wrap = document.createElement('div');
    wrap.className = 'uc7-msg-bridges';
    wrap.setAttribute('aria-label', 'Suggested A2UI workflows');
    for (const b of valid) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'uc7-bridge-chip';
      btn.title = b.prompt;
      const lbl = document.createElement('span');
      lbl.className = 'uc7-bridge-chip-label';
      lbl.textContent = b.label;
      btn.appendChild(lbl);
      if (b.badge) {
        const tag = document.createElement('span');
        tag.className = 'uc7-bridge-chip-badge';
        tag.textContent = b.badge;
        btn.appendChild(tag);
      }
      btn.addEventListener('click', () => {
        if (state.busy || destroyed) return;
        handleTurn({ message: b.prompt, preferredTemplate: b.template || null, userEcho: b.prompt });
      }, sigOpts);
      wrap.appendChild(btn);
    }
    itemEl.appendChild(wrap);
  }

  function finalizeStreamingChatBubble(ref, text, badge = '', bridges = []) {
    if (!ref || destroyed) return;
    ref.item.classList.remove('is-streaming-chat');
    const cleanText = stripInternalStreamMarkers(text);
    if (cleanText) {
      ref.body.textContent = cleanText;
    } else if (ref.body.textContent) {
      ref.body.textContent = stripInternalStreamMarkers(ref.body.textContent);
    }
    if (badge && !ref.item.querySelector('.uc7-msg-badge')) {
      const tag = document.createElement('span');
      tag.className = 'uc7-msg-badge';
      tag.textContent = badge;
      ref.item.insertBefore(tag, ref.item.firstChild);
    }
    if (!ref.item.querySelector('.uc7-msg-bridges')) {
      attachAdvisoryBridges(ref.item, bridges);
    }
    scrollChatToBottom();
  }

  function appendChatMessage(role, text, badge = '', bridges = []) {
    if (destroyed || !dom.chatFeed) return;
    clearEmptyStarters();
    if (role === 'assistant') removeThinkingBubble();
    const item = document.createElement('div');
    item.className = `uc7-msg uc7-msg-${role}`;

    if (badge && role === 'assistant') {
      const tag = document.createElement('span');
      tag.className = 'uc7-msg-badge';
      tag.textContent = badge;
      item.appendChild(tag);
    }

    const bubble = document.createElement('div');
    bubble.className = 'uc7-msg-bubble';
    const body = document.createElement('p');
    body.textContent = role === 'assistant' ? stripInternalStreamMarkers(text) : text;
    bubble.appendChild(body);
    item.appendChild(bubble);

    if (role === 'assistant') {
      attachAdvisoryBridges(item, bridges);
    }

    if (badge && role !== 'assistant') {
      const tag = document.createElement('span');
      tag.className = 'uc7-msg-badge';
      tag.textContent = badge;
      item.appendChild(tag);
    }
    dom.chatFeed.appendChild(item);
    scrollChatToBottom({ force: role === 'user' });
  }

  function getLiveSurfaceSnapshot() {
    const surface = processor.model?.getSurface(UC7_SURFACE_ID) || state.activeSurface;
    const dataModel = surface?.dataModel?.get('/') ?? {};
    const components = Array.from(state.latestComponentsMap.values());
    return {
      components,
      dataModel,
      stage: state.stage || 'discover',
      title: 'LG North America B2B A2UI Summary',
    };
  }

  function renderInspector() {
    if (destroyed || !dom.inspectorOutput || !state.inspectorOpen) return;
    if (state.inspectorTab === 'stream') {
      dom.inspectorOutput.textContent = state.liveStreamLines.length
        ? state.liveStreamLines.join('\n')
        : 'Waiting for A2UI stream...';
      dom.inspectorOutput.scrollTop = dom.inspectorOutput.scrollHeight;
      return;
    }
    let payload;
    if (state.inspectorTab === 'messages') {
      payload = state.inboundMessages;
    } else if (state.inspectorTab === 'datamodel') {
      payload = getLiveSurfaceSnapshot().dataModel;
    } else {
      payload = state.actionLogs;
    }
    dom.inspectorOutput.textContent = JSON.stringify(payload, null, 2);
  }

  function trackLatestComponents(messages) {
    for (const msg of messages) {
      if (!msg || typeof msg !== 'object') continue;
      if (msg.deleteSurface || msg.createSurface) {
        state.latestComponentsMap.clear();
      }
      const list = msg.createSurface?.components || msg.updateComponents?.components;
      if (Array.isArray(list)) {
        for (const comp of list) {
          if (comp && typeof comp === 'object' && typeof comp.id === 'string') {
            state.latestComponentsMap.set(comp.id, comp);
          }
        }
      }
    }
  }

  function syncComponentsMapFromSurface(surface) {
    if (!surface?.componentsModel?.entries) return false;
    const synced = new Map();
    for (const [id, node] of surface.componentsModel.entries) {
      if (!node || typeof id !== 'string') continue;
      synced.set(id, {
        id,
        component: node.type,
        ...(node.properties && typeof node.properties === 'object' ? node.properties : {}),
      });
    }
    state.latestComponentsMap = synced;
    return true;
  }

  function applyA2uiMessages(messages) {
    if (destroyed || !Array.isArray(messages) || !messages.length) return;
    state.inboundMessages.push(...messages);
    if (state.inboundMessages.length > 30) {
      state.inboundMessages = state.inboundMessages.slice(-30);
    }

    const hasCreate = messages.some((m) => m && typeof m === 'object' && m.createSurface);
    const hasDelete = messages.some((m) => m && typeof m === 'object' && m.deleteSurface);
    const existing = processor.model?.getSurface(UC7_SURFACE_ID);
    let batchToProcess = messages;

    if (!hasCreate && !hasDelete && existing) {
      const existingIds = existing.componentsModel?.entries
        ? new Set(Array.from(existing.componentsModel.entries, ([id]) => id))
        : new Set(state.latestComponentsMap.keys());
      const replaceNeeded = messages.some(
        (m) => m?.updateComponents && needsSurfaceRecreateForUpdate(existingIds, m.updateComponents.components)
      );
      if (replaceNeeded) {
        const prevData = existing.dataModel?.get('/');
        batchToProcess = [
          { version: '1.0', deleteSurface: { surfaceId: UC7_SURFACE_ID } },
          {
            version: '1.0',
            createSurface: {
              surfaceId: UC7_SURFACE_ID,
              catalogId: existing.catalog?.id || UC7_B2B_CATALOG_ID,
              sendDataModel: true,
            },
          },
          ...(prevData !== undefined
            ? [{ version: '1.0', updateDataModel: { surfaceId: UC7_SURFACE_ID, path: '/', value: prevData } }]
            : []),
          ...messages,
        ];
      }
    }

    const batchErrors = [];
    activeBatchErrors = batchErrors;
    state.suppressDeleteClear = Boolean(existing && (hasCreate || batchToProcess !== messages));
    try {
      if (hasCreate && !hasDelete && existing) {
        processor.processMessages([{ version: '1.0', deleteSurface: { surfaceId: UC7_SURFACE_ID } }]);
      }
      processor.processMessages(batchToProcess);
    } finally {
      state.suppressDeleteClear = false;
      activeBatchErrors = null;
    }

    const active = processor.model?.getSurface(UC7_SURFACE_ID);
    if (active) {
      state.activeSurface = active;
      if (!syncComponentsMapFromSurface(active) && batchErrors.length === 0) {
        trackLatestComponents(batchToProcess);
      }
      if (surfaceEl && surfaceEl.surface !== active) {
        surfaceEl.surface = active;
      }
    } else if (batchErrors.length === 0) {
      trackLatestComponents(batchToProcess);
    }
    renderInspector();
  }

  function formatDecisionTraceLine(trace) {
    if (!trace || typeof trace !== 'object') return '';
    const ans = trace.answers;
    if (ans && typeof ans === 'object') {
      const sc = ans.scope_status;
      const cat = ans.primary_category;
      const ax = ans.next_narrowing_axis;
      return `[Decision-1] scope=${sc?.choice || '?'} (${Math.round((sc?.confidence || 0) * 100)}%) · category=${cat?.choice || '?'} (${Math.round((cat?.confidence || 0) * 100)}%) · axis=${ax?.choice || '?'} (${Math.round((ax?.confidence || 0) * 100)}%)`;
    }
    return `[Decision-1] scope=${trace.scope_status || '-'} · category=${trace.primary_category || '-'} · axis=${trace.narrowing_axis || '-'}`;
  }

  async function replayBufferedTurn(messages, { isPreserve = false, signal } = {}) {
    if (!Array.isArray(messages) || !messages.length || signal?.aborted || destroyed) return;
    await replayScheduler.replayWaves(messages, {
      signal,
      onWave: (waveMsgs, idx, total) => {
        if (destroyed || signal?.aborted) return;
        dom.surfaceHost?.classList.remove('is-pending-hydration');
        setPipelinePhase(idx + 1 < total ? 'composing' : 'done');
        state.lastTurnMessages.push(...waveMsgs);
        applyA2uiMessages(waveMsgs);
        partnerShell?.onA2uiTurnResult({ isPreserve });
        appendStreamLogLine(`[Replay Wave ${idx + 1}/${total}] ${state.latestComponentsMap.size} blocks`);
        showStreamBanner(
          `Streaming ${state.surfaceType}...`,
          `${state.latestComponentsMap.size} blocks`,
          idx + 1 < total
        );
      },
    });
  }

  async function handleTurn({ message = null, action = null, preferredTemplate = null, userEcho = '' }) {
    if (state.busy || destroyed) return;
    abortActiveTurn();
    const turnAbort = typeof AbortController === 'function'
      ? new AbortController()
      : { signal: undefined, abort() {} };
    activeTurnAbort = turnAbort;
    const onLifecycleAbort = () => turnAbort.abort();
    lifecycleController.signal?.addEventListener?.('abort', onLifecycleAbort, { once: true });

    state.busy = true;
    if (dom.sendBtn) dom.sendBtn.disabled = true;
    if (userEcho) appendChatMessage('user', userEcho);
    state.liveStreamLines = [];
    state.turnValidationError = '';
    clearResetPending();
    lastResetBackup = null;
    clearTrackedTimeout(undoResetTimer);
    undoResetTimer = null;

    try {
      if (state.mode === 'preset') {
        const res = action ? localEngine.handleAction(action) : localEngine.handlePrompt(message);
        updateTurnType(res.stage, res.surfaceType);
        state.lastTurnMessages = [];
        const msgs = Array.isArray(res.a2ui_messages) ? [...res.a2ui_messages] : [];
        await replayBufferedTurn(msgs, { isPreserve: false, signal: turnAbort.signal });
        if (destroyed || turnAbort.signal?.aborted) return;
        dom.surfaceHost?.classList.remove('is-pending-hydration');
        appendStreamLogLine(`[local] ${res.stage} (${res.surfaceType || res.stage}) · ${state.latestComponentsMap.size} blocks`);
        appendChatMessage('assistant', res.reply, formatUserFacingSource(res.dataSource, { isLocal: true }));
        setStatus(`Demo Catalog · ${formatUserFacingSource(res.dataSource, { isLocal: true })}`);
        finishStreamBanner(formatUserFacingSource(res.dataSource, { isLocal: true }), `${state.latestComponentsMap.size} blocks`);
        if (state.lastTurnMessages.length) {
          turnHistorySeq += 1;
          navHistory.push({
            tab: 'a2ui_canvas',
            label: state.surfaceType || res.surfaceType || 'Workspace',
            signature: `a2ui|${state.stage}|${state.surfaceType}|${turnHistorySeq}`,
            surfaceSnapshot: buildSurfaceSnapshot(),
          });
          syncHistoryButtons();
        }
      } else {
        if (!turnClient || typeof turnClient.sendTurn !== 'function') {
          throw new Error('Live turn service is unavailable.');
        }
        state.lastTurnMessages = [];
        const turnStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
        let firstVisualLogged = false;
        let rawStreamedChat = '';
        const preTurnPartnerTab = partnerShell?.isActive() ? partnerShell.getActiveTab() : null;

        const restorePreTurnPartnerTab = () => {
          if (preTurnPartnerTab && preTurnPartnerTab !== 'a2ui_canvas') {
            if (dom.partnerPane) dom.partnerPane.hidden = false;
            if (dom.canvasStage) dom.canvasStage.hidden = true;
            if (dom.streamBanner) dom.streamBanner.hidden = true;
          }
        };

        if (preTurnPartnerTab && preTurnPartnerTab !== 'a2ui_canvas') {
          if (dom.partnerPane) dom.partnerPane.hidden = true;
          if (dom.canvasStage) dom.canvasStage.hidden = false;
          if (dom.streamBanner) dom.streamBanner.hidden = false;
        }

        setStatus('Generating LG commercial recommendation...');
        dom.surfaceHost?.classList.add('is-pending-hydration');
        setPipelinePhase('routing');
        showTurnShimmer('Analyzing request & checking LG commercial catalog...');
        showThinkingBubble();
        showStreamBanner('Analyzing request & checking LG commercial catalog...', 'Live', true);
        appendStreamLogLine('> POST /uc7/a2ui/turn');

        let streamedReply = null;
        let replyRendered = false;
        let streamingBubble = null;
        let streamedA2uiCount = 0;

        const result = await turnClient.sendTurn(
          {
            sessionId: state.sessionId,
            message,
            action,
            allowLiveSkulytics: Boolean(state.allowLiveSkulytics),
            reasoningEffort: 'none',
            preferredTemplate,
            workspaceContext: partnerShell?.isActive() ? partnerShell.getWorkspaceContext() : null,
          },
          (ev) => {
            if (destroyed || turnAbort.signal?.aborted) return;
            if (ev.event === 'status' && ev.data?.message) {
              setStatus(ev.data.message);
              updateTurnShimmer(ev.data.message);
              if (ev.data.ui_action === 'preserve') {
                hideTurnShimmer();
                restorePreTurnPartnerTab();
                partnerShell?.onA2uiTurnResult({ isPreserve: true });
              } else if (ev.data.stage !== 'routing' && ev.data.stage !== 'action' && (ev.data.stage || ev.data.surfaceType)) {
                updateTurnType(ev.data.stage, ev.data.surfaceType);
              }
              if (ev.data.phase === 'grounding') setPipelinePhase('scaffold');
              else if (ev.data.stage === 'routing') setPipelinePhase('routing');
              showStreamBanner(ev.data.message, `${state.latestComponentsMap.size || 0} blocks`, true);
              appendStreamLogLine(`[status] ${sanitizeStatusBannerText(ev.data.message) || ev.data.message}`);
            } else if (ev.event === 'stream_progress') {
              const chars = Number(ev.data?.chars || 0);
              const label = ev.data?.message || 'Generating UI components...';
              setPipelinePhase('composing');
              updateTurnShimmer(label);
              showStreamBanner(label, chars > 0 ? `${chars} chars` : 'streaming', true);
            } else if (ev.event === 'stream_block') {
              if (ev.data?.surfaceType && ev.data.surfaceType !== 'Concierge') {
                updateTurnType(ev.data.stage || state.stage, ev.data.surfaceType);
              }
              if (ev.data?.kind === 'scaffold') {
                setPipelinePhase('scaffold');
                appendStreamLogLine(
                  `[Phase 1A Scaffold] template=${ev.data.template} widget=${ev.data.widget || 'NONE'}`
                  + (ev.data.decision_ms ? ` (${ev.data.decision_ms}ms)` : '')
                );
              } else if (ev.data?.kind === 'blueprint') {
                setPipelinePhase('composing');
                const t = ev.data.timings_ms || {};
                appendStreamLogLine(
                  `[Phase 1B Hydrated] blueprint=${ev.data.template} widget=${ev.data.widget || 'NONE'}`
                  + (t.decision_ms ? ` (decision=${t.decision_ms}ms, slot=${t.slot_ms ?? '-'}ms, sqlite=${t.sqlite_ms}ms)` : '')
                );
              } else if (ev.data?.component) {
                const blockLabel = ev.data.id || (ev.data.blockIndex ? `#${ev.data.blockIndex}` : 'block');
                appendStreamLogLine(`+ ${ev.data.component}(${blockLabel})`);
              }
            } else if (ev.event === 'chat_delta' && typeof ev.data?.delta === 'string') {
              setPipelinePhase('composing');
              removeThinkingBubble();
              rawStreamedChat += ev.data.delta;
              const visibleText = stripInternalStreamMarkers(rawStreamedChat);
              if (visibleText && !streamingBubble) {
                streamingBubble = createStreamingChatBubble();
              }
              if (streamingBubble) {
                streamingBubble.body.textContent = visibleText;
                scrollChatToBottom();
              }
            } else if (ev.event === 'reply') {
              streamedReply = ev.data;
              if (ev.data?.session_id) state.sessionId = ev.data.session_id;
              if (ev.data?.decision_trace) {
                const line = formatDecisionTraceLine(ev.data.decision_trace);
                if (line) appendStreamLogLine(line);
              }
              if (ev.data?.timings_ms) {
                const tm = ev.data.timings_ms;
                appendStreamLogLine(
                  `[timings] decision=${tm.decision_ms ?? '-'}ms · slot=${tm.slot_ms ?? '-'}ms · sqlite=${tm.sqlite_ms ?? '-'}ms · commentary=${tm.commentary_ms ?? '-'}ms · total=${tm.total_ms ?? '-'}ms`
                );
              }
              const isPreserve = ev.data?.ui_action === 'preserve';
              if (isPreserve) {
                hideTurnShimmer();
                restorePreTurnPartnerTab();
                partnerShell?.onA2uiTurnResult({ isPreserve: true });
              } else if (ev.data?.stage || ev.data?.surfaceType) {
                updateTurnType(ev.data.stage, ev.data.surfaceType);
              }
              const bridges = Array.isArray(ev.data?.advisory_bridges) ? ev.data.advisory_bridges.slice(0, 3) : [];
              if (ev.data?.reply && !replyRendered) {
                replyRendered = true;
                removeThinkingBubble();
                const badgeLabel = formatUserFacingSource(ev.data.data_source, { isPreserve });
                if (streamingBubble) {
                  finalizeStreamingChatBubble(streamingBubble, ev.data.reply, badgeLabel, bridges);
                } else {
                  appendChatMessage('assistant', ev.data.reply, badgeLabel, bridges);
                }
              }
            } else if (ev.event === 'a2ui_message') {
              streamedA2uiCount += 1;
              hideTurnShimmer();
              if (!firstVisualLogged) {
                firstVisualLogged = true;
                const fftvMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - turnStartedAt);
                appendStreamLogLine(`[fftv] first interactive UI in ${fftvMs}ms`);
              }
              state.lastTurnMessages.push(ev.data);
              applyA2uiMessages([ev.data]);
              partnerShell?.onA2uiTurnResult({ isPreserve: false });
              showStreamBanner(
                `Streaming ${state.surfaceType}...`,
                `${state.latestComponentsMap.size} blocks`,
                true
              );
            }
          }
        );

        if (destroyed || turnAbort.signal?.aborted) return;

        if (result?._transport) {
          appendStreamLogLine(`[transport] ${result._transport}`);
        }
        const meta = streamedReply || result;
        if (meta?.session_id) state.sessionId = meta.session_id;
        if (!streamedReply && result?.decision_trace) {
          const line = formatDecisionTraceLine(result.decision_trace);
          if (line) appendStreamLogLine(line);
        }
        if (!streamedReply && result?.timings_ms) {
          const tm = result.timings_ms;
          appendStreamLogLine(
            `[timings] decision=${tm.decision_ms ?? '-'}ms · slot=${tm.slot_ms ?? '-'}ms · sqlite=${tm.sqlite_ms ?? '-'}ms · commentary=${tm.commentary_ms ?? '-'}ms · total=${tm.total_ms ?? '-'}ms`
          );
        }

        const isPreserve = meta?.ui_action === 'preserve';
        const bufferedMsgs = Array.isArray(meta?.a2ui_messages)
          ? meta.a2ui_messages
          : (Array.isArray(result?.a2ui_messages) ? result.a2ui_messages : []);

        // Non-SSE / Apex synchronous fallback: progressively replay buffered waves into Stream & Canvas
        if (streamedA2uiCount === 0 && bufferedMsgs.length > 0) {
          hideTurnShimmer();
          if (!firstVisualLogged) {
            firstVisualLogged = true;
            const fftvMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - turnStartedAt);
            appendStreamLogLine(`[fftv] first interactive UI in ${fftvMs}ms`);
          }
          if (meta?.stage || meta?.surfaceType) {
            updateTurnType(meta.stage, meta.surfaceType);
          }
          await replayBufferedTurn(bufferedMsgs, { isPreserve, signal: turnAbort.signal });
          if (destroyed || turnAbort.signal?.aborted) return;
        } else {
          hideTurnShimmer();
          if (isPreserve) {
            restorePreTurnPartnerTab();
            partnerShell?.onA2uiTurnResult({ isPreserve: true });
          }
        }

        removeThinkingBubble();
        const metaBridges = Array.isArray(meta?.advisory_bridges) ? meta.advisory_bridges.slice(0, 3) : [];
        const metaSourceLabel = formatUserFacingSource(meta?.data_source, { isPreserve });
        if (meta?.reply && !replyRendered) {
          if (streamingBubble) {
            finalizeStreamingChatBubble(streamingBubble, meta.reply, metaSourceLabel, metaBridges);
          } else {
            appendChatMessage('assistant', meta.reply, metaSourceLabel, metaBridges);
          }
        } else if (streamingBubble) {
          finalizeStreamingChatBubble(streamingBubble, streamingBubble.body.textContent, metaSourceLabel, metaBridges);
        }

        if (state.turnValidationError) {
          setStatus(`A2UI Validation Notice: ${state.turnValidationError}`, true);
        } else {
          setStatus(`Partner Portal · ${metaSourceLabel}`);
        }
        finishStreamBanner(
          isPreserve ? 'LG B2B Advisory · Canvas preserved' : metaSourceLabel,
          `${state.latestComponentsMap.size} blocks`
        );
        if (!isPreserve && state.lastTurnMessages.length) {
          turnHistorySeq += 1;
          const navMeta = partnerShell?.isActive() ? partnerShell.getNavSnapshot() : { projectId: '', personaKey: '' };
          navHistory.push({
            tab: 'a2ui_canvas',
            projectId: navMeta.projectId || '',
            personaKey: navMeta.personaKey || '',
            label: state.surfaceType || 'A2UI Workspace',
            signature: `a2ui|${navMeta.projectId || ''}|${state.stage}|${state.surfaceType}|${turnHistorySeq}`,
            surfaceSnapshot: buildSurfaceSnapshot(),
          });
          syncHistoryButtons();
        }
      }
    } catch (err) {
      if (destroyed || turnAbort.signal?.aborted) return;
      hideTurnShimmer();
      removeThinkingBubble();
      const msg = err?.message || 'Request failed';
      appendChatMessage('assistant', `Error: ${msg}`, 'Error');
      setStatus(msg, true);
      finishStreamBanner(`Error: ${msg}`, `${state.latestComponentsMap.size} blocks`);
    } finally {
      lifecycleController.signal?.removeEventListener?.('abort', onLifecycleAbort);
      if (activeTurnAbort === turnAbort) activeTurnAbort = null;
      if (!destroyed) {
        hideTurnShimmer();
        removeThinkingBubble();
        dom.surfaceHost?.classList.remove('is-pending-hydration', 'is-streaming');
        dom.streamBanner?.classList.remove('is-streaming');
        setPipelinePhase('done');
        state.busy = false;
        if (dom.sendBtn) dom.sendBtn.disabled = false;
        if (dom.chatInput && message && dom.chatInput.value.trim() === String(message).trim()) {
          dom.chatInput.value = '';
          autoResizeChatInput();
        }
      }
    }
  }

  // Render categorized starter prompt chips from UC7_COPILOT_UI_CONFIG
  if (dom.presetStrip) {
    dom.presetStrip.replaceChildren();
    let displaySeq = 0;
    UC7_COPILOT_UI_CONFIG.promptGroups.forEach((group) => {
      const box = document.createElement('div');
      box.className = 'uc7-preset-group';
      const hdr = document.createElement('div');
      hdr.className = 'uc7-preset-group-label';
      hdr.textContent = group.label;
      box.appendChild(hdr);
      group.indices.forEach((idx) => {
        const preset = UC7_PRESET_PROMPTS[idx];
        if (!preset) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'uc7-preset-chip';
        btn.textContent = `${++displaySeq}. ${String(preset.label || '').replace(/^\d+\.\s*/, '')}`;
        btn.addEventListener('click', () => {
          if (dom.chatInput) {
            dom.chatInput.value = preset.prompt;
            autoResizeChatInput();
            trackRaf(autoResizeChatInput);
          }
          if (dom.promptsDisclosure) dom.promptsDisclosure.open = false;
          handleTurn({ message: preset.prompt, userEcho: preset.prompt });
        }, sigOpts);
        box.appendChild(btn);
      });
      dom.presetStrip.appendChild(box);
    });
  }

  function autoResizeChatInput() {
    if (destroyed || !dom.chatInput) return;
    dom.chatInput.style.height = '0px';
    const rawHeight = (dom.chatInput.scrollHeight || 0) + 2;
    const next = Math.min(Math.max(rawHeight, 38), 220);
    dom.chatInput.style.height = `${next}px`;
    dom.chatInput.style.overflowY = rawHeight > 220 ? 'auto' : 'hidden';
  }

  function renderEmptyChatStarters() {
    if (destroyed || !dom.chatFeed) return;
    clearEmptyStarters();
    const wrap = document.createElement('div');
    wrap.className = 'uc7-empty-starters';
    wrap.id = 'uc7-emptyStarters';
    const lbl = document.createElement('div');
    lbl.className = 'uc7-empty-starters-label';
    lbl.textContent = UC7_COPILOT_UI_CONFIG.shortcutsLabel;
    wrap.appendChild(lbl);
    UC7_COPILOT_UI_CONFIG.shortcutPromptIndices.forEach((idx) => {
      const preset = UC7_PRESET_PROMPTS[idx];
      if (!preset) return;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'uc7-starter-card';
      const titleEl = document.createElement('span');
      titleEl.className = 'uc7-starter-title';
      titleEl.textContent = preset.label.replace(/^\d+\.\s*/, '');
      const copy = document.createElement('span');
      copy.className = 'uc7-starter-prompt';
      copy.textContent = preset.prompt;
      card.append(titleEl, copy);
      card.addEventListener('click', () => {
        clearEmptyStarters();
        handleTurn({ message: preset.prompt, userEcho: preset.prompt });
      }, sigOpts);
      wrap.appendChild(card);
    });
    dom.chatFeed.appendChild(wrap);
    scrollChatToBottom({ force: true });
  }

  function renderConciergeHome({ clearChat = true, statusText = initialStatusText, historyMode = 'replace' } = {}) {
    if (destroyed) return;
    state.inboundMessages = [];
    state.actionLogs = [];
    state.liveStreamLines = [];
    state.latestComponentsMap.clear();
    if (clearChat && dom.chatFeed) {
      dom.chatFeed.replaceChildren();
      appendChatMessage('assistant', UC7_COPILOT_UI_CONFIG.welcomeMessage);
      renderEmptyChatStarters();
    }
    const conciergeStats = (state.mode === 'live' && state.liveHealthCounts)
      ? { mode: 'live', ...state.liveHealthCounts }
      : { mode: 'preset' };
    const conciergeMsgs = buildUc7ConciergeSurface(UC7_SURFACE_ID, conciergeStats);
    updateTurnType('concierge', 'Concierge');
    state.lastTurnMessages = [...conciergeMsgs];
    applyA2uiMessages(conciergeMsgs);
    finishStreamBanner('Verified LG commercial workspace ready', `${state.latestComponentsMap.size} blocks`);
    renderInspector();
    if (historyMode === 'push' || historyMode === 'replace') {
      turnHistorySeq += 1;
      const navMeta = partnerShell?.isActive() ? partnerShell.getNavSnapshot() : { projectId: '', personaKey: '' };
      const entry = {
        tab: partnerShell?.isActive() ? partnerShell.getActiveTab() : 'a2ui_canvas',
        projectId: navMeta.projectId || '',
        personaKey: navMeta.personaKey || '',
        label: 'Concierge',
        signature: `concierge|${turnHistorySeq}`,
        surfaceSnapshot: buildSurfaceSnapshot(),
      };
      if (historyMode === 'replace') navHistory.replace(entry);
      else navHistory.push(entry);
      syncHistoryButtons();
    }
    if (statusText !== undefined && statusText !== null) {
      setStatus(statusText);
    }
  }

  dom.chatInput?.addEventListener('input', autoResizeChatInput, sigOpts);
  dom.chatInput?.addEventListener('change', autoResizeChatInput, sigOpts);
  dom.chatInput?.addEventListener('paste', () => {
    if (typeof requestAnimationFrame === 'function') trackRaf(autoResizeChatInput);
    else trackTimeout(autoResizeChatInput, 0);
  }, sigOpts);
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', autoResizeChatInput, sigOpts);
  }
  dom.chatInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      dom.chatForm?.requestSubmit();
    }
  }, sigOpts);

  dom.chatForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = String(dom.chatInput?.value || '').trim();
    if (!text) return;
    dom.chatInput.value = '';
    autoResizeChatInput();
    handleTurn({ message: text, userEcho: text });
  }, sigOpts);

  dom.resetBtn?.addEventListener('click', () => {
    if (hasUnsavedWorkspaceWork() && dom.resetBtn.dataset.confirmPending !== '1') {
      dom.resetBtn.dataset.confirmPending = '1';
      dom.resetBtn.classList.add('is-confirm-pending');
      dom.resetBtn.title = 'Click Reset again within 4s to clear active workspace';
      dom.resetBtn.setAttribute('aria-label', 'Confirm workspace reset');
      setStatus('Click Reset again within 4s to clear active quote/BOM.');
      clearTrackedTimeout(resetConfirmTimer);
      resetConfirmTimer = trackTimeout(() => clearResetPending(), 4000);
      return;
    }
    clearResetPending();
    abortActiveTurn();

    const backup = (state.mode === 'preset' && state.stage !== 'concierge' && state.lastTurnMessages.length)
      ? {
          engineSnap: localEngine.snapshot?.() || null,
          messages: [...state.lastTurnMessages],
          stage: state.stage,
          surfaceType: state.surfaceType,
          bannerText: dom.streamText?.textContent || 'Restored previous workspace',
          bannerMeta: dom.streamMeta?.textContent || '',
          chatNodes: dom.chatFeed ? Array.from(dom.chatFeed.childNodes).map((n) => n.cloneNode(true)) : [],
        }
      : null;

    if (dom.chatInput) {
      dom.chatInput.value = '';
      autoResizeChatInput();
    }
    if (state.mode === 'preset') {
      localEngine.handleAction({ name: 'reset_workspace', surfaceId: UC7_SURFACE_ID, context: {} });
    } else if (state.sessionId) {
      const prevSessionId = state.sessionId;
      state.sessionId = '';
      if (typeof turnClient?.deleteSession === 'function') {
        Promise.resolve(turnClient.deleteSession(prevSessionId)).catch(() => {});
      }
    } else {
      state.sessionId = '';
    }
    renderConciergeHome({ clearChat: true, statusText: 'Workspace reset · Concierge ready', historyMode: 'push' });

    if (backup && dom.statusLine && typeof document !== 'undefined') {
      lastResetBackup = backup;
      const msgSpan = document.createElement('span');
      msgSpan.className = 'uc7-status-text';
      msgSpan.textContent = 'Workspace reset · Concierge ready';
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.id = 'uc7-undoResetBtn';
      undoBtn.className = 'uc7-undo-reset-btn';
      undoBtn.textContent = 'Undo Reset';
      undoBtn.addEventListener('click', () => {
        if (!lastResetBackup || destroyed) return;
        const restore = lastResetBackup;
        lastResetBackup = null;
        clearTrackedTimeout(undoResetTimer);
        undoResetTimer = null;
        if (restore.engineSnap && localEngine.restore) {
          localEngine.restore(restore.engineSnap);
        }
        if (dom.chatFeed && restore.chatNodes.length) {
          dom.chatFeed.replaceChildren(...restore.chatNodes);
          scrollChatToBottom({ force: true });
        }
        updateTurnType(restore.stage, restore.surfaceType);
        state.inboundMessages = [];
        state.latestComponentsMap.clear();
        state.lastTurnMessages = [...restore.messages];
        applyA2uiMessages(restore.messages);
        finishStreamBanner(restore.bannerText, restore.bannerMeta);
        setStatus('Restored previous workspace.');
      }, sigOpts);
      dom.statusLine.replaceChildren(msgSpan, undoBtn);
      dom.statusLine.title = 'Workspace reset · Concierge ready';
      dom.statusLine.classList.remove('is-error');
      clearTrackedTimeout(undoResetTimer);
      undoResetTimer = trackTimeout(() => {
        if (lastResetBackup === backup) {
          lastResetBackup = null;
          setStatus('Workspace reset · Concierge ready');
        }
      }, 10000);
    }
  }, sigOpts);

  dom.copyEmailBtn?.addEventListener('click', async () => {
    const snap = getLiveSurfaceSnapshot();
    const emailHtml = compileA2uiSurfaceToEmailHtml(snap);
    const plainText = compileA2uiSurfaceToPlainText(snap);
    try {
      if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([emailHtml], { type: 'text/html' }),
            'text/plain': new Blob([plainText], { type: 'text/plain' }),
          }),
        ]);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(plainText);
      } else {
        throw new Error('Clipboard API unavailable in this browser context.');
      }
      setStatus('Copied email-safe UI card to clipboard — paste into Gmail or Outlook.');
    } catch (err) {
      setStatus(`Copy failed: ${err?.message || err}`, true);
    }
  }, sigOpts);

  dom.exportHtmlBtn?.addEventListener('click', () => {
    const snap = getLiveSurfaceSnapshot();
    const htmlDoc = buildStandaloneQuickPageHtml(snap);
    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `lg-b2b-a2ui-${snap.stage || 'brief'}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    trackTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Exported standalone Quick Page (lg-b2b-a2ui-${snap.stage || 'brief'}.html).`);
  }, sigOpts);

  function setInspectorOpen(open) {
    if (destroyed) return;
    state.inspectorOpen = Boolean(open);
    if (dom.inspectorDrawer) dom.inspectorDrawer.hidden = !state.inspectorOpen;
    if (dom.drawerBackdrop) dom.drawerBackdrop.hidden = !state.inspectorOpen;
    rootEl.classList.toggle('is-inspector-open', state.inspectorOpen);
    if (dom.inspectorToggleBtn) {
      dom.inspectorToggleBtn.textContent = state.inspectorOpen ? 'Hide Stream' : '</> Stream';
    }
    renderInspector();
  }

  dom.inspectorToggleBtn?.addEventListener('click', () => setInspectorOpen(!state.inspectorOpen), sigOpts);
  dom.drawerBackdrop?.addEventListener('click', () => setInspectorOpen(false), sigOpts);

  dom.inspectorTabs.forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      state.inspectorTab = tabBtn.dataset.uc7Tab || 'stream';
      dom.inspectorTabs.forEach((b) => b.classList.toggle('is-active', b === tabBtn));
      renderInspector();
    }, sigOpts);
  });

  let adminFolded = Boolean(initialAdminFolded);
  function applyAdminFolded(folded) {
    adminFolded = Boolean(folded);
    rootEl.classList.toggle('is-admin-folded', adminFolded);
    if (dom.adminUnfoldBtn) dom.adminUnfoldBtn.hidden = !adminFolded;
  }
  applyAdminFolded(adminFolded);

  dom.adminUnfoldBtn?.addEventListener('click', () => {
    applyAdminFolded(false);
    try {
      window.localStorage?.setItem('uc7-admin-folded', '0');
    } catch (_) {}
  }, sigOpts);

  // 50% Viewport Image Zoom Lightbox with WCAG Focus Trap & Deep Shadow-DOM Restore
  const BLANK_MODAL_IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E";
  let lastFocusedBeforeModal = null;

  function getDeepActiveElement() {
    if (typeof document === 'undefined') return null;
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  }

  function getModalFocusableElements() {
    if (!dom.imageModal) return [];
    return [dom.imageModalCloseBtn, dom.imageModalOriginalLink].filter(
      (el) => el && !el.hidden && !el.disabled
    );
  }

  function closeImageLightbox() {
    if (!dom.imageModal) return;
    dom.imageModal.hidden = true;
    if (dom.imageModalImg) dom.imageModalImg.setAttribute('src', BLANK_MODAL_IMG);
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function' && lastFocusedBeforeModal.isConnected) {
      lastFocusedBeforeModal.focus();
    }
    lastFocusedBeforeModal = null;
  }

  function openImageLightbox({ src = '', alt = '', caption = '', triggerEl = null } = {}) {
    if (destroyed) return;
    const cleanSrc = String(src || '').trim();
    if (!dom.imageModal || !dom.imageModalImg || !cleanSrc) return;
    if (!/^(https?:\/\/|data:image\/)/i.test(cleanSrc)) return;
    if (dom.imageModal.hidden) {
      lastFocusedBeforeModal = (triggerEl && typeof triggerEl.focus === 'function' && triggerEl.isConnected)
        ? triggerEl
        : getDeepActiveElement();
    }
    dom.imageModalImg.src = cleanSrc;
    dom.imageModalImg.alt = alt || caption || 'Product preview';
    if (dom.imageModalTitle) dom.imageModalTitle.textContent = caption || alt || 'Product Image';
    if (dom.imageModalOriginalLink) {
      const isHttp = /^https?:\/\//i.test(cleanSrc);
      dom.imageModalOriginalLink.href = isHttp ? cleanSrc : '#';
      dom.imageModalOriginalLink.hidden = !isHttp;
    }
    dom.imageModal.hidden = false;
    dom.imageModalCloseBtn?.focus();
  }

  if (dom.surfaceHost) {
    dom.surfaceHost.addEventListener('uc7-image-zoom', (ev) => {
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
      const triggerEl = path.find((n) => n && typeof n.focus === 'function' && n.tagName !== 'BODY') || null;
      openImageLightbox({ ...(ev.detail || {}), triggerEl });
    }, sigOpts);

    const CUSTOM_MEDIA_TAGS = new Set([
      'LG-A2UI-PRODUCT-CARD',
      'LG-A2UI-COMPARISON-MATRIX',
      'LG-A2UI-CROSSWALK-SPLIT',
      'LG-A2UI-UNIT-MIX-MATRIX',
      'LG-A2UI-RFP-VE-BOARD',
      'LG-A2UI-SUITE-ELEVATION',
      'LG-A2UI-PARETO-EXPLORER',
    ]);

    dom.surfaceHost.addEventListener('click', (ev) => {
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
      const insideCustomMedia = path.some((n) => n?.tagName && CUSTOM_MEDIA_TAGS.has(n.tagName));
      if (insideCustomMedia) return;
      const imgEl = path.find((n) => n?.tagName === 'IMG');
      if (imgEl && (imgEl.currentSrc || imgEl.src)) {
        openImageLightbox({
          src: imgEl.currentSrc || imgEl.src,
          alt: imgEl.alt || 'Product image',
          caption: imgEl.alt || 'LG Commercial Appliance',
          triggerEl: imgEl,
        });
      }
    }, sigOpts);
  }

  dom.imageModalCloseBtn?.addEventListener('click', closeImageLightbox, sigOpts);
  dom.imageModal?.addEventListener('click', (ev) => {
    if (ev.target === dom.imageModal) closeImageLightbox();
  }, sigOpts);

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (ev) => {
      if (destroyed || !dom.imageModal || dom.imageModal.hidden) return;
      if (ev.key === 'Escape') {
        closeImageLightbox();
        return;
      }
      if (ev.key === 'Tab') {
        const focusables = getModalFocusableElements();
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (focusables.length === 1) {
          ev.preventDefault();
          first.focus();
          return;
        }
        if (!focusables.includes(document.activeElement)) {
          ev.preventDefault();
          (ev.shiftKey ? last : first).focus();
          return;
        }
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    }, sigOpts);
  }

  const studioActions = {
    signal: lifecycleController.signal,
    setExecutionMode(mode, { statusText, clearChat = false } = {}) {
      if (destroyed) return;
      abortActiveTurn();
      state.mode = mode === 'preset' ? 'preset' : 'live';
      if (state.mode === 'preset') {
        state.allowLiveSkulytics = false;
        deactivatePartnerPortal();
      }
      if (state.stage === 'concierge' || clearChat) {
        renderConciergeHome({ clearChat, statusText });
      } else if (statusText) {
        setStatus(statusText);
      }
    },
    setAllowLiveSkulytics(enabled) {
      state.allowLiveSkulytics = Boolean(enabled) && state.mode === 'live';
    },
    setAdminFolded: applyAdminFolded,
    isAdminFolded: () => adminFolded,
    refreshLiveHealth: refreshLiveHealthCounts,
    renderConciergeHome,
    activatePartnerPortal,
    deactivatePartnerPortal,
    setStatus,
    setInspectorOpen,
    getState: () => ({
      mode: state.mode,
      stage: state.stage,
      liveHealthCounts: state.liveHealthCounts,
      inspectorOpen: state.inspectorOpen,
    }),
  };

  if (typeof renderHeaderExtra === 'function' && dom.headerExtraSlot) {
    const maybeCleanup = renderHeaderExtra(dom.headerExtraSlot, studioActions);
    if (typeof maybeCleanup === 'function') {
      headerExtraCleanup = maybeCleanup;
    }
  }

  setInspectorOpen(false);
  renderConciergeHome({ clearChat: true, statusText: initialStatusText, historyMode: 'replace' });

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    abortActiveTurn();
    lifecycleController.abort();
    navHistory.destroy();
    if (typeof headerExtraCleanup === 'function') {
      try { headerExtraCleanup(); } catch (_) {}
      headerExtraCleanup = null;
    }
    partnerShell?.destroy();
    if (surfaceEl) {
      try { surfaceEl.surface = undefined; } catch (_) {}
    }
    state.activeSurface = null;
    rootEl.classList.remove('is-inspector-open', 'is-admin-folded');
    rootEl.replaceChildren();
  }

  return {
    processor,
    surfaceEl,
    state,
    partnerShell,
    actions: studioActions,
    destroy,
  };
}
