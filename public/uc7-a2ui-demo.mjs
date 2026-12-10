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
    liveStreamLines: [],
    actionLogs: [],
    latestComponentsMap: new Map(),
    authClient: null,
    user: null,
    activeSurface: null,
    chatPinnedToBottom: true
  };

  const localEngine = createUc7LocalEngine();
  const liveClient = createUc7LiveClient({
    apiBaseUrl,
    getIdToken: async () => {
      if (!state.user) return '';
      return state.user.getIdToken();
    }
  });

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
      await handleTurn({ action: actionPayload, userEcho: `[Action] ${actionPayload.name}` });
    },
    {
      version: '1.0',
      validationConfig: STRICT_VALIDATION,
      reportErrorsOnly: true,
      errorHandler: (err) => {
        console.warn('[UC7 A2UI error]', err);
        setStatus(`A2UI Validation Notice: ${err?.message || 'Unknown error'}`, true);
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
    if (state.activeSurface?.id === surfaceId) {
      state.activeSurface = null;
      surfaceEl.surface = undefined;
      renderInspector();
    }
  });

  function setStatus(text, isError = false) {
    if (!dom.statusLine) return;
    dom.statusLine.textContent = text;
    dom.statusLine.classList.toggle('is-error', Boolean(isError));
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
      book: 'Consultation'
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
    dom.streamBanner.hidden = false;
    dom.streamBanner.classList.toggle('is-streaming', Boolean(isStreaming));
    if (dom.streamText) dom.streamText.textContent = text;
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

  function finalizeStreamingChatBubble(ref, text, badge = '') {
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
    scrollChatToBottom();
  }

  function appendChatMessage(role, text, badge = '') {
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

  function applyA2uiMessages(messages) {
    if (!Array.isArray(messages) || !messages.length) return;
    state.inboundMessages.push(...messages);
    if (state.inboundMessages.length > 30) {
      state.inboundMessages = state.inboundMessages.slice(-30);
    }
    trackLatestComponents(messages);

    // Re-create surface cleanly if processor already holds this surfaceId on a createSurface
    const hasCreate = messages.some((m) => m && typeof m === 'object' && m.createSurface);
    if (hasCreate) {
      const existing = processor.model?.getSurface(UC7_SURFACE_ID);
      if (existing) {
        processor.processMessages([{ version: '1.0', deleteSurface: { surfaceId: UC7_SURFACE_ID } }]);
      }
    }
    processor.processMessages(messages);
    const active = processor.model?.getSurface(UC7_SURFACE_ID);
    if (active) {
      state.activeSurface = active;
      if (surfaceEl.surface !== active) {
        surfaceEl.surface = active;
      }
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
    }
    updateAuthUi();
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
      dom.authBadge.textContent = `Signed in · ${state.user.email || 'Live SQLite + gpt-6-luna'}`;
      dom.authBadge.classList.add('is-signed-in');
      pill?.classList.remove('is-warning');
      dom.authBtn.hidden = true;
      dom.authBtn.disabled = true;
    } else {
      dom.authBadge.textContent = 'Sign in for Live OCI FastAPI';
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
      state.user = client.auth.currentUser || null;
      client.authMod.onAuthStateChanged(client.auth, (user) => {
        state.user = user || null;
        updateAuthUi();
      });
      updateAuthUi();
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

  async function handleTurn({ message = null, action = null, userEcho = '' }) {
    if (state.busy) return;
    state.busy = true;
    if (dom.sendBtn) dom.sendBtn.disabled = true;
    if (userEcho) appendChatMessage('user', userEcho);
    state.liveStreamLines = [];

    try {
      if (state.mode === 'preset') {
        const res = action ? localEngine.handleAction(action) : localEngine.handlePrompt(message);
        updateTurnType(res.stage, res.surfaceType);
        applyA2uiMessages(res.a2ui_messages);
        dom.surfaceHost?.classList.remove('is-pending-hydration');
        appendStreamLogLine(`[local] ${res.stage} (${res.surfaceType || res.stage}) · ${state.latestComponentsMap.size} blocks`);
        appendChatMessage('assistant', res.reply, res.dataSource);
        setStatus(`Local Preset · ${res.dataSource}`);
        finishStreamBanner(`${state.surfaceType} · ${res.dataSource}`, `${state.latestComponentsMap.size} blocks`);
      } else {
        await ensureAuthClient();
        if (!state.user) {
          throw new Error('Please sign in with Google before calling Live OCI FastAPI.');
        }
        const reasoningEffort = 'none';
        setStatus('Streaming from OCI FastAPI (Decision-1 + gpt-5.4-mini)...');
        dom.surfaceHost?.classList.add('is-pending-hydration');
        setPipelinePhase('routing');
        showStreamBanner('Routing intent with Decision-1 & querying SQLite...', 'SSE', true);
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
          onEvent: (ev) => {
            if (ev.event === 'status' && ev.data?.message) {
              setStatus(ev.data.message);
              if (ev.data.stage || ev.data.surfaceType) {
                updateTurnType(ev.data.stage, ev.data.surfaceType);
              }
              if (ev.data.stage === 'routing') setPipelinePhase('routing');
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
              if (ev.data?.stage || ev.data?.surfaceType) {
                updateTurnType(ev.data.stage, ev.data.surfaceType);
              }
              if (ev.data?.reply && !replyRendered) {
                replyRendered = true;
                if (streamingBubble) {
                  finalizeStreamingChatBubble(streamingBubble, ev.data.reply, ev.data.data_source || 'OCI FastAPI');
                } else {
                  appendChatMessage('assistant', ev.data.reply, ev.data.data_source || 'OCI FastAPI');
                }
              }
            } else if (ev.event === 'a2ui_message') {
              dom.surfaceHost?.classList.remove('is-pending-hydration');
              applyA2uiMessages([ev.data]);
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
        if (meta?.reply && !replyRendered) {
          if (streamingBubble) {
            finalizeStreamingChatBubble(streamingBubble, meta.reply, meta.data_source || 'OCI FastAPI');
          } else {
            appendChatMessage('assistant', meta.reply, meta.data_source || 'OCI FastAPI');
          }
        } else if (streamingBubble) {
          finalizeStreamingChatBubble(streamingBubble, streamingBubble.body.textContent, meta?.data_source || 'OCI FastAPI');
        }
        setStatus(`Live OCI FastAPI · ${meta?.data_source || 'Completed'}`);
        finishStreamBanner(
          `${state.surfaceType} · ${meta?.data_source || 'OCI'}`,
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
    }
  }

  // Render collapsible starter prompt chips
  if (dom.presetStrip) {
    dom.presetStrip.replaceChildren();
    UC7_PRESET_PROMPTS.forEach((preset) => {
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
      dom.presetStrip.appendChild(btn);
    });
  }

  dom.modePresetBtn?.addEventListener('click', () => {
    state.mode = 'preset';
    syncModeUi();
    setStatus('Switched to Local Preset mode (no login required).');
  });

  dom.modeLiveBtn?.addEventListener('click', async () => {
    state.mode = 'live';
    syncModeUi();
    await ensureAuthClient();
    setStatus('Live OCI FastAPI mode active (Azure OpenAI gpt-6-luna + SQLite).');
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
    lbl.textContent = 'Quick-Start Procurement Briefs';
    wrap.appendChild(lbl);
    [0, 1, 2, 6].forEach((idx) => {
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
        'Choose a procurement workflow on the canvas or ask any question about LG commercial specs, competitor equivalents, rebates, or USD quotes.'
      );
      renderEmptyChatStarters();
    }
    const conciergeMsgs = buildUc7ConciergeSurface();
    updateTurnType('concierge', 'Concierge');
    applyA2uiMessages(conciergeMsgs);
    finishStreamBanner('Interactive LG B2B workspace ready', `${state.latestComponentsMap.size} blocks`);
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

  // Foldable Demo / Admin Header Bar
  const ADMIN_FOLD_KEY = 'uc7-admin-folded';
  function applyAdminFolded(folded) {
    const isFolded = Boolean(folded);
    section.classList.toggle('is-admin-folded', isFolded);
    if (dom.adminUnfoldBtn) dom.adminUnfoldBtn.hidden = !isFolded;
  }

  let initialAdminFolded = false;
  try {
    initialAdminFolded = window.localStorage?.getItem(ADMIN_FOLD_KEY) === '1';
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

  // 50% Viewport Image Zoom Lightbox
  function closeImageLightbox() {
    if (!dom.imageModal) return;
    dom.imageModal.hidden = true;
    if (dom.imageModalImg) dom.imageModalImg.removeAttribute('src');
  }

  function openImageLightbox({ src = '', alt = '', caption = '' } = {}) {
    const cleanSrc = String(src || '').trim();
    if (!dom.imageModal || !dom.imageModalImg || !cleanSrc) return;
    if (!/^(https?:\/\/|data:image\/)/i.test(cleanSrc)) return;
    dom.imageModalImg.src = cleanSrc;
    dom.imageModalImg.alt = alt || caption || 'Product preview';
    if (dom.imageModalTitle) dom.imageModalTitle.textContent = caption || alt || 'Product Image';
    if (dom.imageModalOriginalLink) {
      const isHttp = /^https?:\/\//i.test(cleanSrc);
      dom.imageModalOriginalLink.href = isHttp ? cleanSrc : '#';
      dom.imageModalOriginalLink.hidden = !isHttp;
    }
    dom.imageModal.hidden = false;
  }

  dom.surfaceHost.addEventListener('uc7-image-zoom', (ev) => {
    openImageLightbox(ev.detail || {});
  });

  dom.surfaceHost.addEventListener('click', (ev) => {
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    const insideCustomMedia = path.some((n) => n?.tagName === 'LG-A2UI-PRODUCT-CARD' || n?.tagName === 'LG-A2UI-COMPARISON-MATRIX');
    if (insideCustomMedia) return;
    const imgEl = path.find((n) => n?.tagName === 'IMG');
    if (imgEl && (imgEl.currentSrc || imgEl.src)) {
      openImageLightbox({
        src: imgEl.currentSrc || imgEl.src,
        alt: imgEl.alt || 'Product image',
        caption: imgEl.alt || 'LG Commercial Appliance'
      });
    }
  });

  dom.imageModalCloseBtn?.addEventListener('click', closeImageLightbox);
  dom.imageModal?.addEventListener('click', (ev) => {
    if (ev.target === dom.imageModal) closeImageLightbox();
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && dom.imageModal && !dom.imageModal.hidden) {
        closeImageLightbox();
      }
    });
  }

  syncModeUi();
  setInspectorOpen(false);
  // Bootstrap interactive Concierge landing surface (non-linear entry)
  renderConciergeHome({ clearChat: true, statusText: 'Ready · Custom A2UI v1.0 Catalog' });

  return { processor, surfaceEl, state };
}
