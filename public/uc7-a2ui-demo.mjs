import {
  A2uiSurface,
  MessageProcessor,
  STRICT_VALIDATION,
  basicCatalog,
  injectBasicCatalogStyles
} from './vendor/a2ui-v1.mjs';
import { getFirebaseBrowserAuthClient, signInWithGoogle } from './firebase-auth-client.mjs';
import { lgB2bCatalog } from './uc7-a2ui-catalog.mjs';
import {
  UC7_B2B_CATALOG_ID,
  UC7_PRESET_PROMPTS,
  UC7_SURFACE_ID,
  buildUc7ConciergeSurface,
  createUc7LiveClient,
  createUc7LocalEngine
} from './uc7-a2ui-presets.mjs';
import {
  buildStandaloneQuickPageHtml,
  compileA2uiSurfaceToEmailHtml,
  compileA2uiSurfaceToPlainText
} from './uc7-a2ui-export.mjs';
import { createFirebasePartnerTransport } from './uc7-partner-transport.mjs';
import { createUc7PartnerShell } from './uc7-partner-shell.mjs';

const A2UI_MARKDOWN_CONTEXT = Symbol.for('A2UIMarkdown');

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
        updateComponents: { surfaceId, components: waveComps }
      }]);
    }
  }

  if (otherMsgs.length) waves.push(otherMsgs);
  return waves;
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

export function initUc7A2uiDemo({ section, apiBaseUrl }) {
  if (!section) return null;
  ensureA2uiStyles();

  const dom = {
    adminBar: section.querySelector('#uc7-adminBar'),
    adminFoldBtn: section.querySelector('#uc7-adminFoldBtn'),
    adminUnfoldBtn: section.querySelector('#uc7-adminUnfoldBtn'),
    modePresetBtn: section.querySelector('#uc7-modePresetBtn'),
    modeLiveBtn: section.querySelector('#uc7-modeLiveBtn'),
    liveSkulyticsToggle: section.querySelector('#uc7-liveSkulyticsCheck'),
    authStrip: section.querySelector('#uc7-authStrip'),
    authBadge: section.querySelector('#uc7-authBadge'),
    authBtn: section.querySelector('#uc7-signInBtn'),
    promptsDisclosure: section.querySelector('#uc7-promptsDisclosure'),
    presetStrip: section.querySelector('#uc7-presetStrip'),
    chatScroll: section.querySelector('#uc7-chatScroll') || section.querySelector('.uc7-chat-scroll'),
    scrollBottomBtn: section.querySelector('#uc7-scrollBottomBtn'),
    chatFeed: section.querySelector('#uc7-chatFeed'),
    chatForm: section.querySelector('#uc7-chatForm'),
    chatInput: section.querySelector('#uc7-chatInput'),
    sendBtn: section.querySelector('#uc7-sendBtn'),
    resetBtn: section.querySelector('#uc7-resetBtn'),
    statusLine: section.querySelector('#uc7-statusLine'),
    turnTypeBadge: section.querySelector('#uc7-turnTypeBadge'),
    stagePillsWrap: section.querySelector('#uc7-stagePills'),
    stagePills: section.querySelectorAll('#uc7-stagePills [data-uc7-stage]'),
    streamBanner: section.querySelector('#uc7-streamBanner'),
    streamText: section.querySelector('#uc7-streamText'),
    streamMeta: section.querySelector('#uc7-streamMeta'),
    streamToggleMiniBtn: section.querySelector('#uc7-streamToggleMiniBtn'),
    partnerHeader: section.querySelector('#uc7-partnerHeader'),
    partnerPane: section.querySelector('#uc7-partnerPane'),
    canvasStage: section.querySelector('#uc7-canvasStage'),
    surfaceHost: section.querySelector('#uc7-surfaceHost'),
    copyEmailBtn: section.querySelector('#uc7-copyEmailBtn'),
    exportHtmlBtn: section.querySelector('#uc7-exportHtmlBtn'),
    inspectorToggleBtn: section.querySelector('#uc7-inspectorToggleBtn'),
    inspectorDrawer: section.querySelector('#uc7-inspectorDrawer'),
    inspectorTabs: section.querySelectorAll('[data-uc7-tab]'),
    inspectorOutput: section.querySelector('#uc7-inspectorOutput'),
    imageModal: section.querySelector('#uc7-imageModal'),
    imageModalImg: section.querySelector('#uc7-imageModalImg'),
    imageModalTitle: section.querySelector('#uc7-imageModalTitle'),
    imageModalCloseBtn: section.querySelector('#uc7-imageModalCloseBtn'),
    imageModalOriginalLink: section.querySelector('#uc7-imageModalOriginalLink')
  };

  const state = {
    mode: 'preset',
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
    authClient: null,
    user: null,
    activeSurface: null,
    chatPinnedToBottom: true,
    turnValidationError: '',
    suppressDeleteClear: false,
    liveHealthCounts: null
  };

  async function refreshLiveHealthCounts() {
    try {
      const resp = await fetch(`${String(apiBaseUrl || '').replace(/\/$/, '')}/uc7/a2ui/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!resp.ok) return null;
      const payload = await resp.json();
      if (payload && typeof payload.counts === 'object' && payload.counts) {
        state.liveHealthCounts = payload.counts;
        return payload.counts;
      }
    } catch (_) {}
    return null;
  }

  const localEngine = createUc7LocalEngine();
  const liveClient = createUc7LiveClient({
    apiBaseUrl,
    getIdToken: async () => {
      if (!state.user) return '';
      return state.user.getIdToken();
    }
  });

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
        for (const m of comp.models) {
          addSku(m?.sku, m?.qty || 10);
        }
      }
      if (Array.isArray(comp?.typologies)) {
        for (const t of comp.typologies) {
          const tUnits = Number(t?.units) || 10;
          if (Array.isArray(t?.slots)) {
            for (const s of t.slots) {
              addSku(s?.sku || s?.product?.sku, tUnits);
            }
          }
        }
      }
      if (Array.isArray(comp?.rows)) {
        const projUnits = Number(comp?.projectUnits) || 10;
        for (const r of comp.rows) {
          addSku(r?.lgMatch?.sku || r?.lgSku, r?.qty || projUnits);
        }
      }
      if (Array.isArray(comp?.appliances)) {
        for (const a of comp.appliances) {
          addSku(a?.sku || a?.product?.sku, a?.qty || 10);
        }
      }
      if (Array.isArray(comp?.points)) {
        for (const p of comp.points.slice(0, 6)) {
          addSku(p?.sku, 10);
        }
      }
    }
    if (!skus.length) return null;
    return {
      project_name: `Tier 1 Workspace (${skus.length} Models)`,
      selected_skus: skus,
      delivery_tier: 'standard'
    };
  }

  const partnerTransport = createFirebasePartnerTransport({
    baseUrl: apiBaseUrl,
    getAuthToken: async () => {
      if (!state.user) return '';
      return state.user.getIdToken();
    }
  });

  const partnerShell = createUc7PartnerShell({
    headerEl: dom.partnerHeader,
    paneEl: dom.partnerPane,
    canvasStageEl: dom.canvasStage,
    streamBannerEl: dom.streamBanner,
    transport: partnerTransport,
    portalRole: 'buyer',
    hostMode: 'web',
    onStatus: (msg, isErr) => setStatus(msg, isErr),
    onAskCopilot: (promptText) => handleTurn({ message: promptText, userEcho: promptText }),
    getTier1PromoteIntent: extractTier1PromoteIntent
  });

  function syncPartnerShellState() {
    if (state.mode === 'live' && state.user) {
      refreshLiveHealthCounts().then((counts) => {
        if (state.mode === 'live' && counts && state.stage === 'concierge') {
          renderConciergeHome({
            clearChat: false,
            statusText: `Connected to LG Partner Portal (${counts.lg_products} LG / ${counts.competitor_refs} Comp SKUs).`
          });
        }
      });
      partnerShell.activate().catch((err) => {
        setStatus(`Partner Portal sync warning: ${err?.message || err}`, true);
      });
    } else {
      partnerShell.deactivate();
    }
  }

  // Provide @a2ui/lit MarkdownRenderer via Lit Context BEFORE mounting surfaceEl
  dom.surfaceHost.addEventListener('context-request', (ev) => {
    if (ev.context === A2UI_MARKDOWN_CONTEXT && typeof ev.callback === 'function') {
      ev.stopPropagation();
      ev.callback(renderSafeMarkdown);
    }
  });

  // Handle interactive events dispatched by custom LG B2B Lit components
  dom.surfaceHost.addEventListener('uc7-custom-action', async (ev) => {
    const detail = ev.detail || {};
    state.actionLogs.unshift({
      timestamp: new Date().toISOString(),
      ...detail
    });
    if (state.actionLogs.length > 25) state.actionLogs.pop();
    renderInspector();

    if (detail.name === 'export_submittal_binder' && partnerShell.isActive()) {
      await partnerShell.switchTab('submittals');
      return;
    }
    if ((detail.name === 'draft_tech_request' || detail.name === 'submit_bsr_request') && partnerShell.isActive()) {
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
    if (detail.name === 'open_eol_substitutes' && partnerShell.isActive()) {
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
        userEcho: detail.label || `[Action] ${detail.name}`
      });
    }
  });

  const surfaceEl = document.createElement('a2ui-surface');
  surfaceEl.className = 'uc7-a2ui-surface a2ui-light';
  dom.surfaceHost.replaceChildren(surfaceEl);

  function revealAndCheckSurfaceFormValidation() {
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('uc7-form-submit-attempt'));
    }
    const invalidFields = [];
    const walkShadow = (root) => {
      if (!root?.querySelectorAll) return;
      for (const el of root.querySelectorAll('*')) {
        if (el.tagName === 'LG-A2UI-TEXTFIELD' && el.controller?.props?.isValid === false) {
          invalidFields.push(el);
        }
        if (el.shadowRoot) walkShadow(el.shadowRoot);
      }
    };
    walkShadow(dom.surfaceHost);
    if (invalidFields.length > 0) {
      const firstInput = invalidFields[0].shadowRoot?.querySelector('input, textarea');
      firstInput?.focus?.();
      setStatus('Please complete the required consultation fields highlighted below.', true);
      return false;
    }
    return true;
  }

  let activeBatchErrors = null;
  const processor = new MessageProcessor(
    [lgB2bCatalog, basicCatalog],
    async (actionPayload) => {
      state.actionLogs.unshift({
        timestamp: new Date().toISOString(),
        ...actionPayload
      });
      if (state.actionLogs.length > 25) state.actionLogs.pop();
      renderInspector();

      if (actionPayload.name === 'noop_preview') return;
      if (actionPayload.name === 'submit_bsr_request' && partnerShell.isActive()) {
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
      }
    }
  );

  processor.onSurfaceCreated((surface) => {
    if (surface.id === UC7_SURFACE_ID || !state.activeSurface) {
      state.activeSurface = surface;
      surfaceEl.surface = surface;
      renderInspector();
    }
  });

  processor.onSurfaceDeleted((surfaceId) => {
    if (state.suppressDeleteClear) return;
    if (state.activeSurface?.id === surfaceId) {
      state.activeSurface = null;
      surfaceEl.surface = undefined;
      renderInspector();
    }
  });

  function setStatus(text, isError = false) {
    if (!dom.statusLine) return;
    dom.statusLine.title = text;
    if (typeof document !== 'undefined' && typeof dom.statusLine.replaceChildren === 'function') {
      const span = document.createElement('span');
      span.className = 'uc7-status-text';
      span.textContent = text;
      dom.statusLine.replaceChildren(span);
    } else {
      dom.statusLine.textContent = text;
    }
    dom.statusLine.classList.toggle('is-error', Boolean(isError));
  }

  function clearResetPending() {
    if (resetConfirmTimer) {
      clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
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

  let resetConfirmTimer = null;
  let undoResetTimer = null;
  let lastResetBackup = null;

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
      advisory: 'B2B Advisory'
    };
    state.surfaceType = surfaceType || labelMap[state.stage] || 'Dynamic UI';
    if (dom.turnTypeBadge) {
      dom.turnTypeBadge.textContent = state.surfaceType;
    }
  }

  function appendStreamLogLine(line) {
    if (!line) return;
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
    if (!dom.chatScroll) return;
    if (force) state.chatPinnedToBottom = true;
    if (!force && !state.chatPinnedToBottom) {
      updateScrollBottomBtn();
      return;
    }
    const apply = () => {
      if (!dom.chatScroll) return;
      if (smooth && typeof dom.chatScroll.scrollTo === 'function') {
        dom.chatScroll.scrollTo({ top: dom.chatScroll.scrollHeight, behavior: 'smooth' });
      } else {
        dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
      }
      updateScrollBottomBtn();
    };
    apply();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
  }

  function clearEmptyStarters() {
    dom.chatFeed?.querySelector('#uc7-emptyStarters')?.remove();
  }

  dom.chatScroll?.addEventListener('scroll', () => {
    state.chatPinnedToBottom = isChatNearBottom();
    updateScrollBottomBtn();
  }, { passive: true });

  dom.scrollBottomBtn?.addEventListener('click', () => {
    scrollChatToBottom({ force: true, smooth: true });
  });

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
    if (!dom.streamBanner) return;
    if (!partnerShell.isActive() || partnerShell.getActiveTab() === 'a2ui_canvas') {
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
    if (!dom.chatFeed) return null;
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
        if (state.busy) return;
        handleTurn({ message: b.prompt, preferredTemplate: b.template || null, userEcho: b.prompt });
      });
      wrap.appendChild(btn);
    }
    itemEl.appendChild(wrap);
  }

  function finalizeStreamingChatBubble(ref, text, badge = '', bridges = []) {
    if (!ref) return;
    ref.item.classList.remove('is-streaming-chat');
    if (text) {
      ref.body.textContent = text;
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
    if (!dom.chatFeed) return;
    clearEmptyStarters();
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
    body.textContent = text;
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
      title: 'LG North America B2B A2UI Summary'
    };
  }

  function renderInspector() {
    if (!dom.inspectorOutput || !state.inspectorOpen) return;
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
        ...(node.properties && typeof node.properties === 'object' ? node.properties : {})
      });
    }
    state.latestComponentsMap = synced;
    return true;
  }

  function applyA2uiMessages(messages) {
    if (!Array.isArray(messages) || !messages.length) return;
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
              sendDataModel: true
            }
          },
          ...(prevData !== undefined
            ? [{ version: '1.0', updateDataModel: { surfaceId: UC7_SURFACE_ID, path: '/', value: prevData } }]
            : []),
          ...messages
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
      if (surfaceEl.surface !== active) {
        surfaceEl.surface = active;
      }
    } else if (batchErrors.length === 0) {
      trackLatestComponents(batchToProcess);
    }
    renderInspector();
  }

  function syncModeUi() {
    const isLive = state.mode === 'live';
    dom.modePresetBtn?.classList.toggle('is-active', !isLive);
    dom.modeLiveBtn?.classList.toggle('is-active', isLive);
    if (dom.authStrip) dom.authStrip.hidden = false;
    if (dom.liveSkulyticsToggle) {
      dom.liveSkulyticsToggle.disabled = !isLive;
      if (!isLive) dom.liveSkulyticsToggle.checked = false;
      const toggleWrap = dom.liveSkulyticsToggle.closest('.uc7-live-skulytics-toggle');
      if (toggleWrap) toggleWrap.hidden = !isLive;
    }
    updateAuthUi();
    syncPartnerShellState();
  }

  function updateAuthUi() {
    if (!dom.authBadge || !dom.authBtn) return;
    const pill = dom.authBadge.closest('.uc7-auth-pill');
    if (state.mode !== 'live') {
      dom.authBadge.textContent = 'Local Preset · Curated LG Catalog';
      dom.authBadge.classList.remove('is-signed-in');
      pill?.classList.remove('is-warning');
      dom.authBtn.hidden = true;
      return;
    }
    if (state.user) {
      dom.authBadge.textContent = `Signed in · ${state.user.email || 'LG Partner Account'}`;
      dom.authBadge.classList.add('is-signed-in');
      pill?.classList.remove('is-warning');
      dom.authBtn.hidden = true;
      dom.authBtn.disabled = true;
    } else {
      dom.authBadge.textContent = 'Sign in for Partner Portal';
      dom.authBadge.classList.remove('is-signed-in');
      pill?.classList.add('is-warning');
      dom.authBtn.hidden = false;
      dom.authBtn.textContent = 'Sign in';
      dom.authBtn.disabled = false;
    }
  }

  async function ensureAuthClient() {
    if (state.authClient) return state.authClient;
    try {
      const client = await getFirebaseBrowserAuthClient();
      state.authClient = client;
      if (typeof client.auth?.authStateReady === 'function') {
        await client.auth.authStateReady();
      }
      state.user = client.auth.currentUser || null;
      client.authMod.onAuthStateChanged(client.auth, (user) => {
        state.user = user || null;
        updateAuthUi();
        syncPartnerShellState();
      });
      updateAuthUi();
      syncPartnerShellState();
      return client;
    } catch (err) {
      setStatus(`Firebase Auth unavailable: ${err?.message || err}`, true);
      return null;
    }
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

  async function handleTurn({ message = null, action = null, preferredTemplate = null, userEcho = '' }) {
    if (state.busy) return;
    state.busy = true;
    if (dom.sendBtn) dom.sendBtn.disabled = true;
    if (userEcho) appendChatMessage('user', userEcho);
    state.liveStreamLines = [];
    state.turnValidationError = '';
    clearResetPending();
    lastResetBackup = null;
    if (undoResetTimer) {
      clearTimeout(undoResetTimer);
      undoResetTimer = null;
    }

    try {
      if (state.mode === 'preset') {
        const res = action ? localEngine.handleAction(action) : localEngine.handlePrompt(message);
        updateTurnType(res.stage, res.surfaceType);
        state.lastTurnMessages = Array.isArray(res.a2ui_messages) ? [...res.a2ui_messages] : [];
        applyA2uiMessages(res.a2ui_messages);
        dom.surfaceHost?.classList.remove('is-pending-hydration');
        appendStreamLogLine(`[local] ${res.stage} (${res.surfaceType || res.stage}) · ${state.latestComponentsMap.size} blocks`);
        appendChatMessage('assistant', res.reply, formatUserFacingSource(res.dataSource, { isLocal: true }));
        setStatus(`Demo Catalog · ${formatUserFacingSource(res.dataSource, { isLocal: true })}`);
        finishStreamBanner(formatUserFacingSource(res.dataSource, { isLocal: true }), `${state.latestComponentsMap.size} blocks`);
      } else {
        state.lastTurnMessages = [];
        await ensureAuthClient();
        if (!state.user) {
          throw new Error('Please sign in with Google to access the Partner Portal.');
        }
        const reasoningEffort = 'none';
        setStatus('Generating LG commercial recommendation...');
        dom.surfaceHost?.classList.add('is-pending-hydration');
        setPipelinePhase('routing');
        showStreamBanner('Analyzing request & checking LG commercial catalog...', 'Live', true);
        appendStreamLogLine('> POST /uc7/a2ui/turn');
        let streamedReply = null;
        let replyRendered = false;
        let streamingBubble = null;
        const allowLive = Boolean(dom.liveSkulyticsToggle?.checked);
        const result = await liveClient.sendTurn({
          sessionId: state.sessionId,
          message,
          action,
          allowLiveSkulytics: allowLive,
          reasoningEffort,
          preferredTemplate,
          workspaceContext: partnerShell.isActive() ? partnerShell.getWorkspaceContext() : null,
          onEvent: (ev) => {
            if (ev.event === 'status' && ev.data?.message) {
              setStatus(ev.data.message);
              if (ev.data.ui_action === 'preserve') {
                dom.surfaceHost?.classList.remove('is-pending-hydration');
              } else if (ev.data.stage !== 'routing' && ev.data.stage !== 'action' && (ev.data.stage || ev.data.surfaceType)) {
                updateTurnType(ev.data.stage, ev.data.surfaceType);
              }
              if (ev.data.phase === 'grounding') setPipelinePhase('scaffold');
              else if (ev.data.stage === 'routing') setPipelinePhase('routing');
              showStreamBanner(ev.data.message, `${state.latestComponentsMap.size || 0} blocks`, true);
              appendStreamLogLine(`[status] ${ev.data.message}`);
            } else if (ev.event === 'stream_progress') {
              const chars = Number(ev.data?.chars || 0);
              const label = ev.data?.message || 'Generating UI components...';
              setPipelinePhase('composing');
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
              if (!streamingBubble) {
                streamingBubble = createStreamingChatBubble();
              }
              if (streamingBubble) {
                streamingBubble.body.textContent += ev.data.delta;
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
                dom.surfaceHost?.classList.remove('is-pending-hydration');
                partnerShell.onA2uiTurnResult({ isPreserve: true });
              } else if (ev.data?.stage || ev.data?.surfaceType) {
                updateTurnType(ev.data.stage, ev.data.surfaceType);
              }
              const bridges = Array.isArray(ev.data?.advisory_bridges) ? ev.data.advisory_bridges.slice(0, 3) : [];
              if (ev.data?.reply && !replyRendered) {
                replyRendered = true;
                const badgeLabel = formatUserFacingSource(ev.data.data_source, { isPreserve });
                if (streamingBubble) {
                  finalizeStreamingChatBubble(streamingBubble, ev.data.reply, badgeLabel, bridges);
                } else {
                  appendChatMessage('assistant', ev.data.reply, badgeLabel, bridges);
                }
              }
            } else if (ev.event === 'a2ui_message') {
              dom.surfaceHost?.classList.remove('is-pending-hydration');
              state.lastTurnMessages.push(ev.data);
              applyA2uiMessages([ev.data]);
              partnerShell.onA2uiTurnResult({ isPreserve: false });
              showStreamBanner(
                `Streaming ${state.surfaceType}...`,
                `${state.latestComponentsMap.size} blocks`,
                true
              );
            }
          }
        });
        const meta = streamedReply || result;
        if (!streamedReply && result?.decision_trace) {
          const line = formatDecisionTraceLine(result.decision_trace);
          if (line) appendStreamLogLine(line);
        }
        const metaBridges = Array.isArray(meta?.advisory_bridges) ? meta.advisory_bridges.slice(0, 3) : [];
        const metaSourceLabel = formatUserFacingSource(meta?.data_source, { isPreserve: meta?.ui_action === 'preserve' });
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
        } else if (meta?.ui_action === 'preserve') {
          setStatus(`Partner Portal · ${metaSourceLabel}`);
        } else {
          setStatus(`Partner Portal · ${metaSourceLabel}`);
        }
        finishStreamBanner(
          meta?.ui_action === 'preserve' ? 'LG B2B Advisory · Canvas preserved' : metaSourceLabel,
          `${state.latestComponentsMap.size} blocks`
        );
      }
    } catch (err) {
      const msg = err?.message || 'Request failed';
      appendChatMessage('assistant', `Error: ${msg}`, 'Error');
      setStatus(msg, true);
      finishStreamBanner(`Error: ${msg}`, `${state.latestComponentsMap.size} blocks`);
    } finally {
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

  // Render collapsible starter prompt chips grouped into 4 B2B categories
  if (dom.presetStrip) {
    dom.presetStrip.replaceChildren();
    const groups = [
      { label: 'Scoping & Compliance', indices: [0, 1, 2, 3, 4] },
      { label: 'Crosswalk & Value Engineering', indices: [6, 11] },
      { label: 'Multi-Unit BOM & USD Quote', indices: [7, 10, 12] },
      { label: 'Engineering & Consultation', indices: [5, 8, 9, 13] }
    ];
    groups.forEach((group) => {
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
        btn.textContent = preset.label;
        btn.addEventListener('click', () => {
          if (dom.chatInput) {
            dom.chatInput.value = preset.prompt;
            autoResizeChatInput();
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(autoResizeChatInput);
          }
          if (dom.promptsDisclosure) dom.promptsDisclosure.open = false;
          handleTurn({ message: preset.prompt, userEcho: preset.prompt });
        });
        box.appendChild(btn);
      });
      dom.presetStrip.appendChild(box);
    });
  }

  dom.modePresetBtn?.addEventListener('click', () => {
    state.mode = 'preset';
    syncModeUi();
    if (state.stage === 'concierge') {
      renderConciergeHome({ clearChat: false, statusText: 'Switched to Local Preset mode (no login required).' });
    } else {
      setStatus('Switched to Local Preset mode (no login required).');
    }
  });

  dom.modeLiveBtn?.addEventListener('click', async () => {
    state.mode = 'live';
    syncModeUi();
    await ensureAuthClient();
    const counts = state.liveHealthCounts || await refreshLiveHealthCounts();
    const liveStatus = counts && Number(counts.lg_products) > 0
      ? `Connected to LG Partner Portal (${counts.lg_products} LG / ${counts.competitor_refs} Comp SKUs).`
      : 'Connected to LG Partner Portal (Live Catalog).';
    if (state.stage === 'concierge' && counts) {
      renderConciergeHome({ clearChat: false, statusText: liveStatus });
    } else {
      setStatus(liveStatus);
    }
  });

  dom.authBtn?.addEventListener('click', async () => {
    const client = await ensureAuthClient();
    if (!client) return;
    try {
      await signInWithGoogle(client);
    } catch (err) {
      setStatus(`Google Sign-In failed: ${err?.message || err}`, true);
    }
  });

  function autoResizeChatInput() {
    if (!dom.chatInput) return;
    dom.chatInput.style.height = '0px';
    const rawHeight = (dom.chatInput.scrollHeight || 0) + 2;
    const next = Math.min(Math.max(rawHeight, 38), 220);
    dom.chatInput.style.height = `${next}px`;
    dom.chatInput.style.overflowY = rawHeight > 220 ? 'auto' : 'hidden';
  }

  function renderEmptyChatStarters() {
    if (!dom.chatFeed) return;
    clearEmptyStarters();
    const wrap = document.createElement('div');
    wrap.className = 'uc7-empty-starters';
    wrap.id = 'uc7-emptyStarters';
    const lbl = document.createElement('div');
    lbl.className = 'uc7-empty-starters-label';
    lbl.textContent = 'Direct Copilot Shortcuts';
    wrap.appendChild(lbl);
    [0, 6].forEach((idx) => {
      const preset = UC7_PRESET_PROMPTS[idx];
      if (!preset) return;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'uc7-starter-card';
      const title = document.createElement('span');
      title.className = 'uc7-starter-title';
      title.textContent = preset.label.replace(/^\d+\.\s*/, '');
      const copy = document.createElement('span');
      copy.className = 'uc7-starter-prompt';
      copy.textContent = preset.prompt;
      card.append(title, copy);
      card.addEventListener('click', () => {
        clearEmptyStarters();
        handleTurn({ message: preset.prompt, userEcho: preset.prompt });
      });
      wrap.appendChild(card);
    });
    dom.chatFeed.appendChild(wrap);
    scrollChatToBottom({ force: true });
  }

  function renderConciergeHome({ clearChat = true, statusText = 'Ready · Custom A2UI v1.0 Catalog' } = {}) {
    state.inboundMessages = [];
    state.actionLogs = [];
    state.liveStreamLines = [];
    state.latestComponentsMap.clear();
    if (clearChat && dom.chatFeed) {
      dom.chatFeed.replaceChildren();
      appendChatMessage(
        'assistant',
        'Select a commercial workflow on the canvas or ask directly about LG specifications, competitor crosswalks, ADA compliance, or USD quotes.'
      );
      renderEmptyChatStarters();
    }
    const conciergeStats = (state.mode === 'live' && state.liveHealthCounts)
      ? { mode: 'live', ...state.liveHealthCounts }
      : { mode: 'preset' };
    const conciergeMsgs = buildUc7ConciergeSurface(UC7_SURFACE_ID, conciergeStats);
    updateTurnType('concierge', 'Concierge');
    applyA2uiMessages(conciergeMsgs);
    finishStreamBanner('Verified LG commercial workspace ready', `${state.latestComponentsMap.size} blocks`);
    renderInspector();
    setStatus(statusText);
  }

  dom.chatInput?.addEventListener('input', autoResizeChatInput);
  dom.chatInput?.addEventListener('change', autoResizeChatInput);
  dom.chatInput?.addEventListener('paste', () => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(autoResizeChatInput);
    else setTimeout(autoResizeChatInput, 0);
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', autoResizeChatInput);
  }
  dom.chatInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      dom.chatForm?.requestSubmit();
    }
  });

  dom.chatForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = String(dom.chatInput?.value || '').trim();
    if (!text) return;
    dom.chatInput.value = '';
    autoResizeChatInput();
    handleTurn({ message: text, userEcho: text });
  });

  dom.resetBtn?.addEventListener('click', () => {
    if (hasUnsavedWorkspaceWork() && dom.resetBtn.dataset.confirmPending !== '1') {
      dom.resetBtn.dataset.confirmPending = '1';
      dom.resetBtn.classList.add('is-confirm-pending');
      dom.resetBtn.title = 'Click Reset again within 4s to clear active workspace';
      dom.resetBtn.setAttribute('aria-label', 'Confirm workspace reset');
      setStatus('Click Reset again within 4s to clear active quote/BOM.');
      if (resetConfirmTimer) clearTimeout(resetConfirmTimer);
      resetConfirmTimer = setTimeout(() => clearResetPending(), 4000);
      return;
    }
    clearResetPending();

    const backup = (state.mode === 'preset' && state.stage !== 'concierge' && state.lastTurnMessages.length)
      ? {
          engineSnap: localEngine.snapshot?.() || null,
          messages: [...state.lastTurnMessages],
          stage: state.stage,
          surfaceType: state.surfaceType,
          bannerText: dom.streamText?.textContent || 'Restored previous workspace',
          bannerMeta: dom.streamMeta?.textContent || '',
          chatNodes: dom.chatFeed ? Array.from(dom.chatFeed.childNodes).map((n) => n.cloneNode(true)) : []
        }
      : null;

    if (dom.chatInput) {
      dom.chatInput.value = '';
      autoResizeChatInput();
    }
    if (state.mode === 'preset') {
      localEngine.handleAction({ name: 'reset_workspace', surfaceId: UC7_SURFACE_ID, context: {} });
    } else if (state.sessionId && state.user) {
      const prevSessionId = state.sessionId;
      state.sessionId = '';
      liveClient
        .sendTurn({
          sessionId: prevSessionId,
          action: { name: 'reset_workspace', surfaceId: UC7_SURFACE_ID, context: {} }
        })
        .catch(() => {});
    } else {
      state.sessionId = '';
    }
    renderConciergeHome({ clearChat: true, statusText: 'Workspace reset · Concierge ready' });

    if (backup && dom.statusLine) {
      lastResetBackup = backup;
      const msgSpan = document.createElement('span');
      msgSpan.textContent = 'Workspace reset · Concierge ready';
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.id = 'uc7-undoResetBtn';
      undoBtn.className = 'uc7-undo-reset-btn';
      undoBtn.textContent = 'Undo Reset';
      undoBtn.addEventListener('click', () => {
        if (!lastResetBackup) return;
        const restore = lastResetBackup;
        lastResetBackup = null;
        if (undoResetTimer) {
          clearTimeout(undoResetTimer);
          undoResetTimer = null;
        }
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
      });
      dom.statusLine.replaceChildren(msgSpan, undoBtn);
      dom.statusLine.classList.remove('is-error');
      if (undoResetTimer) clearTimeout(undoResetTimer);
      undoResetTimer = setTimeout(() => {
        if (lastResetBackup === backup) {
          lastResetBackup = null;
          setStatus('Workspace reset · Concierge ready');
        }
      }, 10000);
    }
  });

  dom.copyEmailBtn?.addEventListener('click', async () => {
    const snap = getLiveSurfaceSnapshot();
    const emailHtml = compileA2uiSurfaceToEmailHtml(snap);
    const plainText = compileA2uiSurfaceToPlainText(snap);
    try {
      if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([emailHtml], { type: 'text/html' }),
            'text/plain': new Blob([plainText], { type: 'text/plain' })
          })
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
  });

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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Exported standalone Quick Page (lg-b2b-a2ui-${snap.stage || 'brief'}.html).`);
  });

  function setInspectorOpen(open) {
    state.inspectorOpen = Boolean(open);
    if (dom.inspectorDrawer) dom.inspectorDrawer.hidden = !state.inspectorOpen;
    section.classList.toggle('is-inspector-open', state.inspectorOpen);
    dom.canvasStage?.classList.toggle('has-drawer', state.inspectorOpen);
    if (dom.inspectorToggleBtn) {
      dom.inspectorToggleBtn.textContent = state.inspectorOpen ? 'Hide Stream' : '</> Stream';
    }
    renderInspector();
  }

  dom.inspectorToggleBtn?.addEventListener('click', () => setInspectorOpen(!state.inspectorOpen));
  dom.streamToggleMiniBtn?.addEventListener('click', () => setInspectorOpen(!state.inspectorOpen));

  dom.inspectorTabs.forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      state.inspectorTab = tabBtn.dataset.uc7Tab || 'stream';
      dom.inspectorTabs.forEach((b) => b.classList.toggle('is-active', b === tabBtn));
      renderInspector();
    });
  });

  // Foldable Demo / Admin Header Bar (folded by default for partner presentation)
  const ADMIN_FOLD_KEY = 'uc7-admin-folded';
  function applyAdminFolded(folded) {
    const isFolded = Boolean(folded);
    section.classList.toggle('is-admin-folded', isFolded);
    if (dom.adminUnfoldBtn) dom.adminUnfoldBtn.hidden = !isFolded;
  }

  let initialAdminFolded = true;
  try {
    const saved = window.localStorage?.getItem(ADMIN_FOLD_KEY);
    if (saved === '0') initialAdminFolded = false;
    else if (saved === '1') initialAdminFolded = true;
  } catch (_) {}
  applyAdminFolded(initialAdminFolded);

  dom.adminFoldBtn?.addEventListener('click', () => {
    applyAdminFolded(true);
    try { window.localStorage?.setItem(ADMIN_FOLD_KEY, '1'); } catch (_) {}
  });
  dom.adminUnfoldBtn?.addEventListener('click', () => {
    applyAdminFolded(false);
    try { window.localStorage?.setItem(ADMIN_FOLD_KEY, '0'); } catch (_) {}
  });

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

  dom.surfaceHost.addEventListener('uc7-image-zoom', (ev) => {
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    const triggerEl = path.find((n) => n && typeof n.focus === 'function' && n.tagName !== 'BODY') || null;
    openImageLightbox({ ...(ev.detail || {}), triggerEl });
  });

  const CUSTOM_MEDIA_TAGS = new Set([
    'LG-A2UI-PRODUCT-CARD',
    'LG-A2UI-COMPARISON-MATRIX',
    'LG-A2UI-CROSSWALK-SPLIT',
    'LG-A2UI-UNIT-MIX-MATRIX',
    'LG-A2UI-RFP-VE-BOARD',
    'LG-A2UI-SUITE-ELEVATION',
    'LG-A2UI-PARETO-EXPLORER'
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
        triggerEl: imgEl
      });
    }
  });

  dom.imageModalCloseBtn?.addEventListener('click', closeImageLightbox);
  dom.imageModal?.addEventListener('click', (ev) => {
    if (ev.target === dom.imageModal) closeImageLightbox();
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (ev) => {
      if (!dom.imageModal || dom.imageModal.hidden) return;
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
    });
  }

  // UC7 Isolated 64px Host Rail Controller (no interference with UC1-UC6)
  const hostSidebar = typeof document !== 'undefined' ? document.getElementById('sidebar') : null;
  const hostSidebarToggleBtn = typeof document !== 'undefined' ? document.getElementById('sidebarToggleBtn') : null;
  if (hostSidebar && typeof document !== 'undefined' && document.body) {
    const syncUc7RailOnBodyChange = () => {
      const uc7Active = document.body.classList.contains('uc7-active');
      if (uc7Active) {
        hostSidebar.classList.remove('uc7-rail-pinned');
        hostSidebar.classList.add('uc7-rail-dismissed');
        if (document.activeElement && hostSidebar.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      } else {
        hostSidebar.classList.remove('uc7-rail-dismissed', 'uc7-rail-pinned');
      }
    };

    const dismissResetHandler = () => {
      if (document.body.classList.contains('uc7-active')) {
        hostSidebar.classList.remove('uc7-rail-dismissed');
      }
    };
    hostSidebar.addEventListener('pointerleave', dismissResetHandler);
    hostSidebar.addEventListener('mouseleave', dismissResetHandler);

    hostSidebarToggleBtn?.addEventListener('click', () => {
      if (!document.body.classList.contains('uc7-active')) return;
      const expanded = hostSidebar.getBoundingClientRect().width > 100;
      if (expanded) {
        hostSidebar.classList.remove('uc7-rail-pinned');
        hostSidebar.classList.add('uc7-rail-dismissed');
        hostSidebarToggleBtn.blur();
      } else {
        hostSidebar.classList.remove('uc7-rail-dismissed');
        hostSidebar.classList.add('uc7-rail-pinned');
      }
    });

    if (typeof MutationObserver === 'function') {
      const bodyObserver = new MutationObserver(syncUc7RailOnBodyChange);
      bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    syncUc7RailOnBodyChange();
  }

  syncModeUi();
  setInspectorOpen(false);
  // Bootstrap interactive Concierge landing surface (non-linear entry)
  renderConciergeHome({ clearChat: true, statusText: 'Ready · Custom A2UI v1.0 Catalog' });

  return { processor, surfaceEl, state };
}
