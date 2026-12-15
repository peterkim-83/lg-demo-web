import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowRight, Cloud, Download, Mail } from 'lucide-react';
import { createUc7PartnerShell, type Uc7PartnerShell } from '@/uc7/uc7-partner-shell.mjs';
import {
  checkUc7ProxyHealth,
  clearUc7StreamTokenCache,
  deleteUc7ProxySession,
  executeUc7LiveTurn,
  getUc7SalesforcePartnerTransport,
  type Uc7AdvisoryBridge,
  type Uc7LiveTransportMode,
  type Uc7ProxyHealth,
  type Uc7ProxyTurnResponse
} from '@/api/uc7ApexProxy';
import {
  MessageProcessor,
  STRICT_VALIDATION,
  basicCatalog,
  injectBasicCatalogStyles,
  type A2uiSurfaceModel
} from '@/uc7/vendor/a2ui-v1.mjs';
import { lgB2bCatalog } from '@/uc7/uc7-a2ui-catalog.mjs';
import {
  UC7_COPILOT_UI_CONFIG,
  UC7_PRESET_PROMPTS,
  UC7_SURFACE_ID,
  buildUc7ConciergeSurface,
  createUc7LocalEngine,
  type Uc7LocalEngine
} from '@/uc7/uc7-a2ui-presets.mjs';
import {
  buildStandaloneQuickPageHtml,
  compileA2uiSurfaceToEmailHtml,
  compileA2uiSurfaceToPlainText
} from '@/uc7/uc7-a2ui-export.mjs';
import '@/uc7/uc7-studio-core.css';
import '../uc7-sf-host.css';

const A2UI_MARKDOWN_CONTEXT = Symbol.for('A2UIMarkdown');

const STAGE_SURFACE_LABELS: Record<string, string> = {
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

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  badge?: string;
  bridges?: Uc7AdvisoryBridge[];
  isStreaming?: boolean;
}

interface ResetBackupState {
  engineSnap: unknown;
  messages: Record<string, unknown>[];
  stage: string;
  surfaceType: string;
  bannerText: string;
  bannerMeta: string;
  chatItems: ChatItem[];
}

const CUSTOM_MEDIA_TAGS = new Set([
  'LG-A2UI-PRODUCT-CARD',
  'LG-A2UI-COMPARISON-MATRIX',
  'LG-A2UI-CROSSWALK-SPLIT',
  'LG-A2UI-UNIT-MIX-MATRIX',
  'LG-A2UI-RFP-VE-BOARD',
  'LG-A2UI-SUITE-ELEVATION',
  'LG-A2UI-PARETO-EXPLORER'
]);

interface ImageModalState {
  open: boolean;
  src: string;
  alt: string;
  caption: string;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineMarkdown(escapedText: string): string {
  let out = escapedText;
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  return out;
}

function renderSafeMarkdown(markdownText: unknown): string {
  const normalized = String(markdownText ?? '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  const lines = normalized.split('\n');
  const html: string[] = [];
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

function collectSubtreeIds(compMap: Map<string, Record<string, unknown>>, rootId: string, visited: Set<string>): void {
  if (!rootId || typeof rootId !== 'string' || visited.has(rootId)) return;
  const comp = compMap.get(rootId);
  if (!comp) return;
  visited.add(rootId);

  for (const key of ['child', 'trigger', 'content']) {
    if (typeof comp[key] === 'string') {
      collectSubtreeIds(compMap, comp[key] as string, visited);
    }
  }
  const children = comp.children;
  if (Array.isArray(children)) {
    for (const cid of children) {
      if (typeof cid === 'string') collectSubtreeIds(compMap, cid, visited);
    }
  } else if (children && typeof children === 'object' && typeof (children as Record<string, unknown>).componentId === 'string') {
    collectSubtreeIds(compMap, (children as Record<string, unknown>).componentId as string, visited);
  }
  if (Array.isArray(comp.tabs)) {
    for (const tab of comp.tabs) {
      if (tab && typeof tab === 'object' && typeof (tab as Record<string, unknown>).child === 'string') {
        collectSubtreeIds(compMap, (tab as Record<string, unknown>).child as string, visited);
      }
    }
  }
}

/**
 * @deprecated (Phase 2): Once Direct SSE streaming is enabled in Phase 2, blocks arrive
 * incrementally via `onA2uiMessage` and this client-side wave replay is bypassed.
 */
function splitA2uiMessagesIntoWaves(messages: Record<string, unknown>[]): Record<string, unknown>[][] {
  if (!Array.isArray(messages) || !messages.length) return [];
  const createMsgs: Record<string, unknown>[] = [];
  const dataMsgs: Record<string, unknown>[] = [];
  const compMsgs: Record<string, unknown>[] = [];
  const otherMsgs: Record<string, unknown>[] = [];

  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    if (msg.createSurface) createMsgs.push(msg);
    else if (msg.updateDataModel) dataMsgs.push(msg);
    else if (msg.updateComponents) compMsgs.push(msg);
    else otherMsgs.push(msg);
  }

  const waves: Record<string, unknown>[][] = [];
  if (createMsgs.length || dataMsgs.length) waves.push([...createMsgs, ...dataMsgs]);

  for (const cMsg of compMsgs) {
    const uc = cMsg.updateComponents as { surfaceId?: string; components?: Record<string, unknown>[] } | undefined;
    const surfaceId = uc?.surfaceId || UC7_SURFACE_ID;
    const allComps = Array.isArray(uc?.components) ? uc.components : [];
    const compMap = new Map<string, Record<string, unknown>>();
    for (const comp of allComps) {
      if (comp && typeof comp.id === 'string') compMap.set(comp.id, comp);
    }
    const rootComp = compMap.get('root');
    const rootChildren = Array.isArray(rootComp?.children) ? (rootComp.children as string[]) : [];
    if (!rootComp || rootChildren.length <= 1) {
      waves.push([cMsg]);
      continue;
    }

    const cumulativeIds = new Set(['root']);
    for (let i = 0; i < rootChildren.length; i += 1) {
      collectSubtreeIds(compMap, rootChildren[i], cumulativeIds);
      const waveRoot: Record<string, unknown> = { ...rootComp, children: rootChildren.slice(0, i + 1) };
      const waveComps = allComps
        .map((comp) => (comp.id === 'root' ? waveRoot : comp))
        .filter((comp) => comp.id === 'root' || cumulativeIds.has(String(comp.id)));
      waves.push([{ version: '1.0', updateComponents: { surfaceId, components: waveComps } }]);
    }
  }
  if (otherMsgs.length) waves.push(otherMsgs);
  return waves;
}

function formatUserFacingSource(raw: unknown): string {
  const txt = String(raw || '').trim();
  if (!txt) return 'LG Commercial Catalog';
  if (/local/i.test(txt)) return 'Curated LG Commercial Catalog';
  return 'LG Commercial Catalog · Verified Specs';
}

function sanitizeUserStatusText(raw: unknown): string {
  const txt = String(raw || '').trim();
  if (!txt) return '';
  if (/decision-1|sqlite|phase\s*1[ab]|slot_ms/i.test(txt)) {
    if (/stream|compos|generat/i.test(txt)) return 'Preparing interactive LG commercial workspace...';
    if (/match|query|resolv/i.test(txt)) return 'Matching verified LG commercial catalog specifications...';
    return 'Analyzing commercial appliance requirements...';
  }
  return txt
    .replace(/OCI Live FastAPI/gi, 'LG Commercial Live')
    .replace(/OCI FastAPI/gi, 'LG Commercial Service')
    .replace(/OCI Live/gi, 'LG Commercial Live')
    .replace(/SQLite\s*LG\s*Master/gi, 'LG Commercial Catalog')
    .replace(/SQLite/gi, 'LG Commercial Catalog');
}

function formatDecisionTraceLine(trace: Record<string, unknown>): string {
  const ans = trace.answers as
    | {
        scope_status?: { choice?: string; confidence?: number };
        primary_category?: { choice?: string; confidence?: number };
        next_narrowing_axis?: { choice?: string; confidence?: number };
      }
    | undefined;
  if (ans && typeof ans === 'object') {
    return `[Decision-1] scope=${ans.scope_status?.choice || '?'} (${Math.round((ans.scope_status?.confidence || 0) * 100)}%) · category=${ans.primary_category?.choice || '?'} (${Math.round((ans.primary_category?.confidence || 0) * 100)}%) · axis=${ans.next_narrowing_axis?.choice || '?'} (${Math.round((ans.next_narrowing_axis?.confidence || 0) * 100)}%)`;
  }
  return `[Decision-1] scope=${String(trace.scope_status || '-')} · category=${String(trace.primary_category || '-')} · axis=${String(trace.narrowing_axis || '-')}`;
}

const WELCOME_MSG: ChatItem = {
  id: 'welcome',
  role: 'assistant',
  text: UC7_COPILOT_UI_CONFIG.welcomeMessage
};

let stylesInjectedOnce = false;

export default function Uc7StudioPage() {
  const rootRef = useRef<HTMLElement | null>(null);
  const partnerHeaderRef = useRef<HTMLDivElement | null>(null);
  const partnerPaneRef = useRef<HTMLDivElement | null>(null);
  const streamBannerRef = useRef<HTMLDivElement | null>(null);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const surfaceHostRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const promptsDetailsRef = useRef<HTMLDetailsElement | null>(null);

  const partnerShellRef = useRef<Uc7PartnerShell | null>(null);
  const processorRef = useRef<MessageProcessor | null>(null);
  const surfaceElRef = useRef<(HTMLElement & { surface?: A2uiSurfaceModel }) | null>(null);
  const activeSurfaceRef = useRef<A2uiSurfaceModel | null>(null);
  const localEngineRef = useRef<Uc7LocalEngine>(createUc7LocalEngine());
  const liveSessionIdRef = useRef<string>('');
  const liveCatalogStatsRef = useRef<Record<string, unknown> | null>(null);
  const latestComponentsRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const lastTurnMessagesRef = useRef<Record<string, unknown>[]>([]);
  const busyRef = useRef(false);
  const resetConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetBackupRef = useRef<ResetBackupState | null>(null);

  const [busy, setBusy] = useState(false);
  const [pendingHydration, setPendingHydration] = useState(false);
  const [resetConfirmPending, setResetConfirmPending] = useState(false);
  const [undoAvailable, setUndoAvailable] = useState(false);
  const [engineMode, setEngineMode] = useState<'live' | 'local'>('live');
  const [proxyHealth, setProxyHealth] = useState<Uc7ProxyHealth | null>(null);

  const [stage, setStage] = useState('concierge');
  const [surfaceType, setSurfaceType] = useState('Concierge');
  const [streamBannerText, setStreamBannerText] = useState('Interactive LG B2B workspace ready');
  const [streamBannerMeta, setStreamBannerMeta] = useState('0 blocks');
  const [isStreaming, setIsStreaming] = useState(false);
  const [statusLine, setStatusLine] = useState('Salesforce Org · Stage 1 Local A2UI Engine');
  const [statusIsError, setStatusIsError] = useState(false);
  const [chatItems, setChatItems] = useState<ChatItem[]>([WELCOME_MSG]);
  const [inputText, setInputText] = useState('');
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'stream' | 'messages' | 'model' | 'actions'>('stream');
  const [liveStreamLines, setLiveStreamLines] = useState<string[]>([]);
  const [inboundMessages, setInboundMessages] = useState<Record<string, unknown>[]>([]);
  const [actionLogs, setActionLogs] = useState<Record<string, unknown>[]>([]);
  const [dataModelSnapshot, setDataModelSnapshot] = useState<unknown>({});
  const [imageModal, setImageModal] = useState<ImageModalState>({ open: false, src: '', alt: '', caption: '' });

  const autoResizeChatInput = useCallback(() => {
    const el = chatInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const raw = el.scrollHeight || 0;
    const next = Math.min(Math.max(raw, 38), 160);
    el.style.height = `${next}px`;
    el.style.overflowY = raw > 160 ? 'auto' : 'hidden';
  }, []);

  const applyA2uiMessages = useCallback((messages: Record<string, unknown>[]) => {
    const processor = processorRef.current;
    if (!processor || !Array.isArray(messages) || !messages.length) return;
    setInboundMessages((prev) => [...prev, ...messages].slice(-120));
    for (const msg of messages) {
      if (!msg || typeof msg !== 'object') continue;
      if ('deleteSurface' in msg || 'createSurface' in msg) {
        if (msg.deleteSurface || msg.createSurface) {
          latestComponentsRef.current.clear();
        }
      }
      const cs = msg.createSurface as { components?: Record<string, unknown>[] } | undefined;
      const uc = msg.updateComponents as { components?: Record<string, unknown>[] } | undefined;
      const list = cs?.components || uc?.components;
      if (Array.isArray(list)) {
        for (const comp of list) {
          if (comp && typeof comp === 'object' && typeof comp.id === 'string') {
            latestComponentsRef.current.set(comp.id, comp);
          }
        }
      }
    }

    const hasCreate = messages.some((m) => m && typeof m === 'object' && 'createSurface' in m && Boolean(m.createSurface));
    if (hasCreate) {
      const existing = processor.model?.getSurface(UC7_SURFACE_ID);
      if (existing) {
        processor.processMessages([{ version: '1.0', deleteSurface: { surfaceId: UC7_SURFACE_ID } }]);
      }
    }

    processor.processMessages(messages);
    const liveSurf = processor.model?.getSurface(UC7_SURFACE_ID);
    if (liveSurf && surfaceElRef.current) {
      activeSurfaceRef.current = liveSurf;
      surfaceElRef.current.surface = liveSurf;
    }
    setDataModelSnapshot(liveSurf?.dataModel?.get('/') ?? {});
  }, []);

  const clearResetPending = useCallback(() => {
    if (resetConfirmTimerRef.current) {
      clearTimeout(resetConfirmTimerRef.current);
      resetConfirmTimerRef.current = null;
    }
    setResetConfirmPending(false);
  }, []);

  const clearUndoBackup = useCallback(() => {
    if (undoResetTimerRef.current) {
      clearTimeout(undoResetTimerRef.current);
      undoResetTimerRef.current = null;
    }
    resetBackupRef.current = null;
    setUndoAvailable(false);
  }, []);

  const renderConciergeHome = useCallback((statusText: string) => {
    latestComponentsRef.current.clear();
    lastTurnMessagesRef.current = [];
    setInboundMessages([]);
    setActionLogs([]);
    setDataModelSnapshot({});
    setLiveStreamLines([]);
    setChatItems([WELCOME_MSG]);
    setStage('concierge');
    setSurfaceType('Concierge');
    const conciergeMsgs = buildUc7ConciergeSurface(UC7_SURFACE_ID, liveCatalogStatsRef.current);
    lastTurnMessagesRef.current = [...conciergeMsgs];
    applyA2uiMessages(conciergeMsgs);
    setPendingHydration(false);
    setStreamBannerText('Interactive LG B2B workspace ready');
    setStreamBannerMeta(`${latestComponentsRef.current.size} blocks`);
    setIsStreaming(false);
    setStatusIsError(false);
    setStatusLine(statusText);
  }, [applyA2uiMessages]);

  const refreshStage2Context = useCallback(async (autoSwitchLive: boolean) => {
    try {
      const health = await checkUc7ProxyHealth().catch(() => null);
      if (health) {
        setProxyHealth(health);
        if (health.counts && Number(health.counts.lg_products) > 0) {
          liveCatalogStatsRef.current = { mode: 'live', ...health.counts };
        }
        if (autoSwitchLive && health.status === 'ok' && health.serviceAuthConfigured) {
          setEngineMode('live');
          const lgCount = health.counts?.lg_products;
          const compCount = health.counts?.competitor_refs;
          const statusMsg = health.streamTokenSupported
            ? (lgCount != null && compCount != null
                ? `Live Catalog Sync Ready (${lgCount} LG / ${compCount} Comp SKUs)`
                : 'Live Catalog Sync Ready')
            : (lgCount != null && compCount != null
                ? `LG Commercial Live (${lgCount} LG / ${compCount} Comp SKUs)`
                : 'LG Commercial Live');
          const dmStage = (activeSurfaceRef.current?.dataModel?.get('/') as { stage?: string } | undefined)?.stage;
          if (!dmStage || dmStage === 'concierge') {
            renderConciergeHome(statusMsg);
          } else {
            setStatusIsError(false);
            setStatusLine(statusMsg);
          }
        }
      }
    } catch {
      // Local fallback remains active when Apex REST endpoints are unreachable
    }
  }, [renderConciergeHome]);

  const handleTurn = useCallback(async ({
    message = null,
    action = null,
    preferredTemplate = null,
    userEcho = ''
  }: {
    message?: string | null;
    action?: { name: string; surfaceId?: string; context?: Record<string, unknown> } | null;
    preferredTemplate?: string | null;
    userEcho?: string;
  }) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setStatusIsError(false);
    clearResetPending();
    clearUndoBackup();
    if (userEcho) {
      setChatItems((prev) => [...prev, { id: `u_${Date.now()}_${Math.random()}`, role: 'user', text: userEcho }]);
    }
    setLiveStreamLines([]);
    setIsStreaming(true);
    setStreamBannerText(engineMode === 'live' ? 'Connecting Direct SSE via Salesforce Stream Token...' : 'Composing adaptive A2UI blocks...');
    setStreamBannerMeta('0 blocks');

    let streamingMsgId: string | null = null;
    let replyRendered = false;
    let liveTransport: Uc7LiveTransportMode = 'apex-sync';

    try {
      let res: {
        stage: string;
        surfaceType?: string;
        uiAction?: 'preserve' | 'replace';
        advisoryBridges?: Uc7AdvisoryBridge[];
        dataSource: string;
        reply: string;
        a2ui_messages: Record<string, unknown>[];
        decisionTrace?: Record<string, unknown>;
        timingsMs?: Record<string, number>;
        streamedIncrementally?: boolean;
      };

      if (engineMode === 'live') {
        setPendingHydration(true);
        lastTurnMessagesRef.current = [];
        let streamedMeta: Uc7ProxyTurnResponse | null = null;

        const execResult = await executeUc7LiveTurn(
          {
            session_id: liveSessionIdRef.current || undefined,
            message,
            action,
            reasoning_effort: 'none',
            stream: false,
            preferred_template: preferredTemplate || undefined,
            workspace_context: partnerShellRef.current?.isActive() ? partnerShellRef.current.getWorkspaceContext() : undefined
          },
          {
            onStatus: (evData) => {
              if (evData.message) {
                const cleanMsg = sanitizeUserStatusText(evData.message);
                setStatusLine(cleanMsg);
                setStreamBannerText(cleanMsg);
                setLiveStreamLines((prev) => [...prev.slice(-150), `[status] ${evData.message}`]);
              }
              if (evData.ui_action === 'preserve') {
                setPendingHydration(false);
              } else if (evData.stage !== 'routing' && evData.stage !== 'action') {
                if (evData.stage) setStage(evData.stage);
                if (evData.surfaceType) setSurfaceType(evData.surfaceType);
              }
            },
            onStreamProgress: (evData) => {
              const chars = Number(evData.chars || 0);
              setStreamBannerText(evData.message || 'Generating UI components...');
              setStreamBannerMeta(chars > 0 ? `${chars} chars` : 'streaming');
            },
            onStreamBlock: (evData) => {
              if (typeof evData.surfaceType === 'string' && evData.surfaceType && evData.surfaceType !== 'Concierge') {
                setSurfaceType(evData.surfaceType);
              }
              if (evData.kind === 'scaffold') {
                setLiveStreamLines((prev) => [
                  ...prev.slice(-150),
                  `[Phase 1A Scaffold] template=${String(evData.template || '')} widget=${String(evData.widget || 'NONE')}${evData.decision_ms ? ` (${String(evData.decision_ms)}ms)` : ''}`
                ]);
              } else if (evData.kind === 'blueprint') {
                const t = (evData.timings_ms as Record<string, unknown>) || {};
                setLiveStreamLines((prev) => [
                  ...prev.slice(-150),
                  `[Phase 1B Hydrated] blueprint=${String(evData.template || '')} widget=${String(evData.widget || 'NONE')}${t.decision_ms ? ` (decision=${String(t.decision_ms)}ms, slot=${String(t.slot_ms ?? '-')}ms, sqlite=${String(t.sqlite_ms ?? '-')}ms)` : ''}`
                ]);
              } else if (evData.component) {
                const blockLabel = String(evData.id || (evData.blockIndex ? `#${String(evData.blockIndex)}` : 'block'));
                setLiveStreamLines((prev) => [...prev.slice(-150), `+ ${String(evData.component)}(${blockLabel})`]);
              }
            },
            onChatDelta: (delta) => {
              if (!delta) return;
              if (!streamingMsgId) {
                const nextId = `a_${Date.now()}_${Math.random()}`;
                streamingMsgId = nextId;
                setChatItems((prev) => [...prev, { id: nextId, role: 'assistant', text: delta, isStreaming: true }]);
              } else {
                const targetId = streamingMsgId;
                setChatItems((prev) => prev.map((m) => (m.id === targetId ? { ...m, text: `${m.text}${delta}` } : m)));
              }
            },
            onA2uiMessage: (msg) => {
              setPendingHydration(false);
              lastTurnMessagesRef.current.push(msg);
              applyA2uiMessages([msg]);
              setStreamBannerMeta(`${latestComponentsRef.current.size} blocks`);
            },
            onReply: (evData) => {
              streamedMeta = evData;
              if (evData.session_id) liveSessionIdRef.current = evData.session_id;
              const isPreserve = evData.ui_action === 'preserve';
              if (isPreserve) {
                setPendingHydration(false);
              } else {
                if (evData.stage) setStage(evData.stage);
                if (evData.surfaceType) setSurfaceType(evData.surfaceType);
              }
              const replyBridges = Array.isArray(evData.advisory_bridges) ? evData.advisory_bridges.slice(0, 3) : [];
              if (evData.reply && streamingMsgId) {
                const targetId = streamingMsgId;
                replyRendered = true;
                setChatItems((prev) =>
                  prev.map((m) =>
                    m.id === targetId
                      ? {
                          ...m,
                          text: evData.reply,
                          badge: formatUserFacingSource(evData.data_source),
                          bridges: replyBridges.length ? replyBridges : undefined,
                          isStreaming: false
                        }
                      : m
                  )
                );
              }
            }
          }
        );

        const proxyRes = streamedMeta || execResult.response;
        liveTransport = execResult.transport;
        if (proxyRes.session_id) {
          liveSessionIdRef.current = proxyRes.session_id;
        }
        res = {
          stage: proxyRes.stage || 'discover',
          surfaceType: proxyRes.surfaceType,
          uiAction: proxyRes.ui_action,
          advisoryBridges: Array.isArray(proxyRes.advisory_bridges) ? proxyRes.advisory_bridges.slice(0, 3) : undefined,
          dataSource: formatUserFacingSource(proxyRes.data_source || 'LG Commercial Live'),
          reply: proxyRes.reply || 'Updated LG B2B workspace.',
          a2ui_messages: Array.isArray(proxyRes.a2ui_messages) ? proxyRes.a2ui_messages : [],
          decisionTrace: proxyRes.decision_trace,
          timingsMs: proxyRes.timings_ms,
          streamedIncrementally: execResult.streamedIncrementally
        };
      } else {
        const eng = localEngineRef.current;
        res = action ? eng.handleAction(action) : eng.handlePrompt(message || '');
      }

      const isPreserve = res.uiAction === 'preserve';
      const nextStage = res.stage || 'discover';
      const nextSurfaceType = res.surfaceType || STAGE_SURFACE_LABELS[nextStage] || 'Product Discovery';
      if (!isPreserve) {
        setStage(nextStage);
        setSurfaceType(nextSurfaceType);
      }

      if (res.decisionTrace) {
        const traceLine = formatDecisionTraceLine(res.decisionTrace);
        if (traceLine) {
          setLiveStreamLines((prev) => [...prev.slice(-150), traceLine]);
        }
      }
      if (res.timingsMs) {
        const tm = res.timingsMs;
        setLiveStreamLines((prev) => [
          ...prev.slice(-150),
          `[timings] decision=${tm.decision_ms ?? '-'}ms · slot=${tm.slot_ms ?? '-'}ms · sqlite=${tm.sqlite_ms ?? '-'}ms · commentary=${tm.commentary_ms ?? '-'}ms · total=${tm.total_ms ?? '-'}ms`
        ]);
      }

      if (isPreserve) {
        setPendingHydration(false);
      } else if (!res.streamedIncrementally) {
        lastTurnMessagesRef.current = Array.isArray(res.a2ui_messages) ? [...res.a2ui_messages] : [];
        const waves = splitA2uiMessagesIntoWaves(res.a2ui_messages);
        setPendingHydration(false);
        for (let i = 0; i < waves.length; i += 1) {
          applyA2uiMessages(waves[i]);
          const lastComp = Array.from(latestComponentsRef.current.values()).pop();
          if (lastComp) {
            setLiveStreamLines((prev) => [
              ...prev.slice(-150),
              `[wave ${i + 1}/${waves.length}] ${String(lastComp.component)}(id="${String(lastComp.id)}")`
            ]);
          }
          setStreamBannerText(`Streaming ${nextSurfaceType}...`);
          setStreamBannerMeta(`${latestComponentsRef.current.size} blocks`);
          setIsStreaming(i < waves.length - 1);
          if (i < waves.length - 1) {
            await new Promise((r) => setTimeout(r, 95));
          }
        }
      } else {
        setPendingHydration(false);
      }

      const finalBridges = res.advisoryBridges?.length ? res.advisoryBridges.slice(0, 3) : undefined;
      if (!replyRendered) {
        if (streamingMsgId) {
          const targetId = streamingMsgId;
          setChatItems((prev) =>
            prev.map((m) =>
              m.id === targetId
                ? { ...m, text: res.reply, badge: res.dataSource, bridges: finalBridges, isStreaming: false }
                : m
            )
          );
        } else {
          setChatItems((prev) => [
            ...prev,
            {
              id: `a_${Date.now()}_${Math.random()}`,
              role: 'assistant',
              text: res.reply,
              badge: res.dataSource,
              bridges: finalBridges
            }
          ]);
        }
      }
      setStatusLine(
        engineMode === 'live'
          ? (liveTransport === 'direct-sse' ? `Live Catalog Sync · ${res.dataSource}` : `LG Commercial Live · ${res.dataSource}`)
          : `Curated Catalog · ${res.dataSource}`
      );
      setStreamBannerText(isPreserve ? 'B2B Advisory · Canvas preserved' : `${nextSurfaceType} · ${res.dataSource}`);
      setStreamBannerMeta(`${latestComponentsRef.current.size} blocks`);
      setIsStreaming(false);
      partnerShellRef.current?.onA2uiTurnResult({ isPreserve });
    } catch (err) {
      setPendingHydration(false);
      const msg = err instanceof Error ? err.message : 'Request failed';
      if (streamingMsgId) {
        const targetId = streamingMsgId;
        setChatItems((prev) => prev.map((m) => (m.id === targetId ? { ...m, isStreaming: false } : m)));
      }
      setChatItems((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text:
            engineMode === 'live'
              ? `Unable to reach LG Commercial services (${msg}). Please retry or contact your LG commercial administrator.`
              : `Error: ${msg}`,
          badge: 'Service Notice'
        }
      ]);
      setStatusIsError(true);
      setStatusLine(msg);
      setIsStreaming(false);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [applyA2uiMessages, clearResetPending, clearUndoBackup, engineMode]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const syncTopOffset = () => {
      const top = Math.max(0, Math.round(el.getBoundingClientRect().top));
      el.style.setProperty('--uc7-top-offset', `${top}px`);
    };
    syncTopOffset();
    const rafId = requestAnimationFrame(syncTopOffset);
    window.addEventListener('resize', syncTopOffset);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function' && document.body) {
      ro = new ResizeObserver(syncTopOffset);
      ro.observe(document.body);
    }
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncTopOffset);
      ro?.disconnect();
    };
  }, []);

  const handleTurnRef = useRef(handleTurn);
  useEffect(() => {
    handleTurnRef.current = handleTurn;
  }, [handleTurn]);

  const extractTier1PromoteIntent = useCallback((): Record<string, unknown> | null => {
    const skus: Array<{ sku: string; qty: number }> = [];
    const seen = new Set<string>();
    const addSku = (rawSku: unknown, qty: unknown = 10) => {
      const sku = String(rawSku || '').trim().toUpperCase();
      if (!sku || sku === 'MULTI-SUITE-BOM' || seen.has(sku)) return;
      seen.add(sku);
      const parsedQty = Math.max(1, Math.min(2000, Number(qty) || 10));
      skus.push({ sku, qty: parsedQty });
    };
    for (const comp of latestComponentsRef.current.values()) {
      addSku(comp?.sku, comp?.qty || comp?.units || 10);
      const prod = comp?.product as Record<string, unknown> | undefined;
      addSku(prod?.sku, prod?.qty || 10);
      const selProd = comp?.selectedProduct as Record<string, unknown> | undefined;
      addSku(selProd?.sku, selProd?.qty || 10);
      if (Array.isArray(comp?.models)) {
        for (const m of comp.models as Array<Record<string, unknown>>) {
          addSku(m?.sku, m?.qty || 10);
        }
      }
      if (Array.isArray(comp?.typologies)) {
        for (const t of comp.typologies as Array<Record<string, unknown>>) {
          const tUnits = Number(t?.units) || 10;
          if (Array.isArray(t?.slots)) {
            for (const s of t.slots as Array<Record<string, unknown>>) {
              const sp = s?.product as Record<string, unknown> | undefined;
              addSku(s?.sku || sp?.sku, tUnits);
            }
          }
        }
      }
      if (Array.isArray(comp?.rows)) {
        const projUnits = Number(comp?.projectUnits) || 10;
        for (const r of comp.rows as Array<Record<string, unknown>>) {
          const lgMatch = r?.lgMatch as Record<string, unknown> | undefined;
          addSku(lgMatch?.sku || r?.lgSku, r?.qty || projUnits);
        }
      }
      if (Array.isArray(comp?.appliances)) {
        for (const a of comp.appliances as Array<Record<string, unknown>>) {
          const ap = a?.product as Record<string, unknown> | undefined;
          addSku(a?.sku || ap?.sku, a?.qty || 10);
        }
      }
      if (Array.isArray(comp?.points)) {
        for (const p of (comp.points as Array<Record<string, unknown>>).slice(0, 6)) {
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
  }, []);

  useEffect(() => {
    const shell = createUc7PartnerShell({
      rootEl: rootRef.current,
      headerEl: partnerHeaderRef.current,
      paneEl: partnerPaneRef.current,
      canvasStageEl: canvasStageRef.current,
      streamBannerEl: streamBannerRef.current,
      transport: getUc7SalesforcePartnerTransport(),
      portalRole: 'buyer',
      hostMode: 'salesforce',
      onStatus: (msg, isErr) => {
        setStatusIsError(Boolean(isErr));
        setStatusLine(msg);
      },
      onAskCopilot: (promptText) => {
        void handleTurnRef.current({ message: promptText, userEcho: promptText });
      },
      getTier1PromoteIntent: extractTier1PromoteIntent
    });
    partnerShellRef.current = shell;
    void shell.activate().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusIsError(true);
      setStatusLine(`Partner Portal sync warning: ${msg}`);
    });
    return () => {
      shell.destroy();
      if (partnerShellRef.current === shell) {
        partnerShellRef.current = null;
      }
    };
  }, [extractTier1PromoteIntent]);

  useEffect(() => {
    void refreshStage2Context(true);
  }, [refreshStage2Context]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatItems]);

  useEffect(() => {
    if (!stylesInjectedOnce) {
      try {
        injectBasicCatalogStyles();
        stylesInjectedOnce = true;
      } catch (err) {
        console.warn('[UC7] Failed to inject basic styles:', err);
      }
    }

    const host = surfaceHostRef.current;
    if (!host) return undefined;

    const onContextRequest = (ev: Event) => {
      const cev = ev as Event & { context?: unknown; callback?: (fn: unknown) => void };
      if (cev.context === A2UI_MARKDOWN_CONTEXT && typeof cev.callback === 'function') {
        ev.stopPropagation();
        cev.callback(renderSafeMarkdown);
      }
    };

    const onCustomAction = (ev: Event) => {
      const detail = (ev as CustomEvent<Record<string, unknown>>).detail || {};
      setActionLogs((prev) => [{ timestamp: new Date().toISOString(), ...detail }, ...prev].slice(0, 25));
      if (detail.name === 'export_submittal_binder' && partnerShellRef.current?.isActive()) {
        void partnerShellRef.current.switchTab('submittals');
        return;
      }
      if ((detail.name === 'draft_tech_request' || detail.name === 'submit_bsr_request') && partnerShellRef.current?.isActive()) {
        void partnerShellRef.current.switchTab('bsr_requests');
        return;
      }
      if (detail.name === 'open_eol_substitutes' && partnerShellRef.current?.isActive()) {
        void partnerShellRef.current.switchTab('projects_bom');
        return;
      }
      if (typeof detail.prompt === 'string' && detail.prompt) {
        void handleTurnRef.current({ message: detail.prompt, userEcho: detail.prompt });
        return;
      }
      if (typeof detail.name === 'string' && detail.name && detail.name !== 'noop_preview') {
        void handleTurnRef.current({
          action: { name: detail.name, surfaceId: UC7_SURFACE_ID, context: (detail.context as Record<string, unknown>) || {} },
          userEcho: (detail.label as string) || `[Action] ${detail.name}`
        });
      }
    };

    const onImageZoom = (ev: Event) => {
      const d = (ev as CustomEvent<{ src?: string; alt?: string; caption?: string }>).detail || {};
      const cleanSrc = String(d.src || '').trim();
      if (!/^(https:\/\/|data:image\/)/i.test(cleanSrc)) return;
      setImageModal({
        open: true,
        src: cleanSrc,
        alt: d.alt || d.caption || 'LG Commercial Appliance',
        caption: d.caption || d.alt || 'Product Image'
      });
    };

    const onHostImageClick = (ev: Event) => {
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
      const insideCustomMedia = path.some((node) => {
        const tag = (node as { tagName?: string } | null)?.tagName;
        return Boolean(tag && CUSTOM_MEDIA_TAGS.has(tag));
      });
      if (insideCustomMedia) return;
      const imgEl = path.find((node) => (node as { tagName?: string } | null)?.tagName === 'IMG') as
        | HTMLImageElement
        | undefined;
      const imgSrc = imgEl?.currentSrc || imgEl?.src || '';
      if (imgEl && /^(https:\/\/|data:image\/)/i.test(imgSrc)) {
        setImageModal({
          open: true,
          src: imgSrc,
          alt: imgEl.alt || 'Product image',
          caption: imgEl.alt || 'LG Commercial Appliance'
        });
      }
    };

    const revealAndCheckSurfaceFormValidation = () => {
      document.dispatchEvent(new CustomEvent('uc7-form-submit-attempt'));
      const invalidFields: HTMLElement[] = [];
      const walkShadow = (root: ParentNode | null) => {
        if (!root?.querySelectorAll) return;
        for (const el of root.querySelectorAll('*')) {
          if (el.tagName === 'LG-A2UI-TEXTFIELD') {
            const ctrl = (el as unknown as { controller?: { props?: { isValid?: boolean } } }).controller;
            if (ctrl?.props?.isValid === false) {
              invalidFields.push(el as HTMLElement);
            }
          }
          if ((el as HTMLElement).shadowRoot) {
            walkShadow((el as HTMLElement).shadowRoot);
          }
        }
      };
      walkShadow(host);
      if (invalidFields.length > 0) {
        const firstInput = invalidFields[0].shadowRoot?.querySelector('input, textarea') as HTMLElement | null;
        firstInput?.focus?.();
        setStatusIsError(true);
        setStatusLine('Please complete the required consultation fields highlighted below.');
        return false;
      }
      return true;
    };

    host.addEventListener('context-request', onContextRequest);
    host.addEventListener('uc7-custom-action', onCustomAction);
    host.addEventListener('uc7-image-zoom', onImageZoom);
    host.addEventListener('click', onHostImageClick);

    const surfaceEl = document.createElement('a2ui-surface') as HTMLElement & { surface?: A2uiSurfaceModel };
    surfaceEl.className = 'uc7-a2ui-surface a2ui-light';
    host.replaceChildren(surfaceEl);
    surfaceElRef.current = surfaceEl;

    const processor = new MessageProcessor(
      [lgB2bCatalog, basicCatalog],
      async (actionPayload) => {
        setActionLogs((prev) => [{ timestamp: new Date().toISOString(), ...actionPayload }, ...prev].slice(0, 25));
        const name = String(actionPayload.name || '');
        if (!name || name === 'noop_preview') return;
        if (name === 'submit_booking' && !revealAndCheckSurfaceFormValidation()) return;
        await handleTurnRef.current({
          action: { name, surfaceId: UC7_SURFACE_ID, context: (actionPayload.context as Record<string, unknown>) || {} },
          userEcho: `[Action] ${name}`
        });
      },
      {
        version: '1.0',
        validationConfig: STRICT_VALIDATION,
        reportErrorsOnly: true,
        errorHandler: (err: unknown) => {
          console.warn('[UC7 A2UI validation]', err);
        }
      }
    );
    processorRef.current = processor;

    processor.onSurfaceCreated((surf) => {
      if (surf.id === UC7_SURFACE_ID || !activeSurfaceRef.current) {
        activeSurfaceRef.current = surf;
        surfaceEl.surface = surf;
      }
    });
    processor.onSurfaceDeleted((deletedId) => {
      if (activeSurfaceRef.current?.id === deletedId) {
        activeSurfaceRef.current = null;
        surfaceEl.surface = undefined;
      }
    });

    renderConciergeHome('Salesforce Org · Stage 1 Local A2UI Engine');

    const onKeyEsc = (ev: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setImageModal((m) => (m.open ? { ...m, open: false } : m));
      }
    };
    document.addEventListener('keydown', onKeyEsc);

    return () => {
      document.removeEventListener('keydown', onKeyEsc);
      host.removeEventListener('context-request', onContextRequest);
      host.removeEventListener('uc7-custom-action', onCustomAction);
      host.removeEventListener('uc7-image-zoom', onImageZoom);
      host.removeEventListener('click', onHostImageClick);
      clearResetPending();
      clearUndoBackup();
    };
  }, [clearResetPending, clearUndoBackup, renderConciergeHome]);

  const inspectorOutput = useMemo(() => {
    if (inspectorTab === 'stream') {
      return liveStreamLines.length ? liveStreamLines.join('\n') : 'Waiting for A2UI stream...';
    }
    if (inspectorTab === 'messages') {
      return JSON.stringify(inboundMessages, null, 2);
    }
    if (inspectorTab === 'model') {
      return JSON.stringify(dataModelSnapshot ?? {}, null, 2);
    }
    return JSON.stringify(actionLogs, null, 2);
  }, [actionLogs, dataModelSnapshot, inboundMessages, inspectorTab, liveStreamLines]);

  const getLiveSnapshot = () => {
    const surf = processorRef.current?.model?.getSurface(UC7_SURFACE_ID) || activeSurfaceRef.current;
    return {
      components: Array.from(latestComponentsRef.current.values()),
      dataModel: surf?.dataModel?.get('/') ?? {},
      stage: stage || 'discover',
      title: 'LG North America B2B A2UI Summary'
    };
  };

  const handleCopyEmail = async () => {
    const snap = getLiveSnapshot();
    const html = compileA2uiSurfaceToEmailHtml(snap);
    const plain = compileA2uiSurfaceToPlainText(snap);
    try {
      if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([plain], { type: 'text/plain' })
          })
        ]);
      } else {
        await navigator.clipboard?.writeText(plain);
      }
      setStatusIsError(false);
      setStatusLine('Copied executive summary for Gmail / Outlook.');
    } catch {
      setStatusIsError(true);
      setStatusLine('Clipboard write was blocked by browser permissions.');
    }
  };

  const handleExportQuickPage = () => {
    const snap = getLiveSnapshot();
    const html = buildStandaloneQuickPageHtml(snap);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `lg-b2b-a2ui-${snap.stage || 'brief'}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusIsError(false);
    setStatusLine(`Exported Quick Page (lg-b2b-a2ui-${snap.stage || 'brief'}.html).`);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    if (!text) return;
    setInputText('');
    requestAnimationFrame(autoResizeChatInput);
    void handleTurn({ message: text, userEcho: text });
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const text = inputText.trim();
      if (!text) return;
      setInputText('');
      requestAnimationFrame(autoResizeChatInput);
      void handleTurn({ message: text, userEcho: text });
    }
  };

  const handleReset = () => {
    const hasUnsavedWork = (stage && stage !== 'concierge') || latestComponentsRef.current.size > 4;
    if (hasUnsavedWork && !resetConfirmPending) {
      setResetConfirmPending(true);
      setStatusIsError(false);
      setStatusLine('Click Reset again within 4s to clear active quote/BOM.');
      if (resetConfirmTimerRef.current) clearTimeout(resetConfirmTimerRef.current);
      resetConfirmTimerRef.current = setTimeout(() => {
        resetConfirmTimerRef.current = null;
        setResetConfirmPending(false);
      }, 4000);
      return;
    }
    clearResetPending();

    const backup: ResetBackupState | null =
      engineMode === 'local' && stage !== 'concierge' && lastTurnMessagesRef.current.length
        ? {
            engineSnap: localEngineRef.current.snapshot?.() ?? null,
            messages: [...lastTurnMessagesRef.current],
            stage,
            surfaceType,
            bannerText: streamBannerText,
            bannerMeta: streamBannerMeta,
            chatItems: [...chatItems]
          }
        : null;

    setInputText('');
    requestAnimationFrame(autoResizeChatInput);
    clearUc7StreamTokenCache();
    if (liveSessionIdRef.current) {
      const oldSession = liveSessionIdRef.current;
      liveSessionIdRef.current = '';
      void deleteUc7ProxySession(oldSession).catch(() => {});
    }
    localEngineRef.current.handleAction({ name: 'reset_workspace', surfaceId: UC7_SURFACE_ID, context: {} });
    renderConciergeHome('Workspace reset · Concierge ready');

    if (backup) {
      resetBackupRef.current = backup;
      setUndoAvailable(true);
      if (undoResetTimerRef.current) clearTimeout(undoResetTimerRef.current);
      undoResetTimerRef.current = setTimeout(() => {
        if (resetBackupRef.current === backup) {
          resetBackupRef.current = null;
          undoResetTimerRef.current = null;
          setUndoAvailable(false);
        }
      }, 10000);
    }
  };

  const handleUndoReset = () => {
    const restore = resetBackupRef.current;
    if (!restore) return;
    clearUndoBackup();
    if (restore.engineSnap && localEngineRef.current.restore) {
      localEngineRef.current.restore(restore.engineSnap);
    }
    latestComponentsRef.current.clear();
    setInboundMessages([]);
    lastTurnMessagesRef.current = [...restore.messages];
    applyA2uiMessages(restore.messages);
    setChatItems(restore.chatItems);
    setStage(restore.stage);
    setSurfaceType(restore.surfaceType);
    setStreamBannerText(restore.bannerText);
    setStreamBannerMeta(restore.bannerMeta);
    setStatusIsError(false);
    setStatusLine('Restored previous workspace.');
  };

  return (
    <section
      ref={rootRef}
      id="view-uc7"
      lang="en-US"
      className={`uc7-sf-root${inspectorOpen ? ' is-inspector-open' : ''}`}
      aria-label="LG B2B A2UI Studio"
    >
      <header className="uc7-admin-bar">
        <div className="uc7-header-copy">
          <span className="uc7-eyebrow">LG NORTH AMERICA B2B</span>
          <h1>Partner Portal &amp; Spec Studio (A2UI v1.0)</h1>
        </div>
        <div className="uc7-header-controls">
          <span
            className="uc7-mode-pill"
            title={
              proxyHealth?.status === 'ok' && proxyHealth.serviceAuthConfigured
                ? 'Connected to LG Commercial Live service'
                : 'Salesforce service credential pending verification'
            }
          >
            <Cloud size={12} />
            <span>LG Commercial Live</span>
            <span
              className={`uc7-live-dot ${
                proxyHealth?.status === 'ok' && proxyHealth.serviceAuthConfigured ? 'is-ok' : 'is-warn'
              }`}
            />
          </span>
          <button
            type="button"
            className="uc7-inspector-toggle"
            onClick={() => setInspectorOpen((v) => !v)}
          >
            {inspectorOpen ? 'Hide Stream' : '</> Stream'}
          </button>
        </div>
      </header>

      <div ref={partnerHeaderRef} className="uc7-partner-header" data-uc7-partner-header hidden />

      <div className="uc7-workspace">
        <aside className="uc7-chat-pane" aria-label="AI Procurement Copilot">
          <div className="uc7-chat-header">
            <span className="uc7-chat-header-title">{UC7_COPILOT_UI_CONFIG.headerTitle}</span>
            <span className="uc7-chat-header-meta">{UC7_COPILOT_UI_CONFIG.headerMeta}</span>
          </div>
          <div className="uc7-chat-scroll" ref={chatScrollRef}>
            <div className="uc7-chat-feed" aria-live="polite">
              {chatItems.map((item) => (
                <div
                  key={item.id}
                  className={`uc7-msg uc7-msg-${item.role}${item.isStreaming ? ' is-streaming-chat' : ''}`}
                >
                  {item.badge && item.role === 'assistant' && <span className="uc7-msg-badge">{item.badge}</span>}
                  <div className="uc7-msg-bubble">
                    <p>{item.text}</p>
                  </div>
                  {item.role === 'assistant' && item.bridges && item.bridges.length > 0 && (
                    <div className="uc7-msg-bridges" aria-label="Suggested A2UI workflows">
                      {item.bridges.slice(0, 3).map((bridge) => (
                        <button
                          key={`${item.id}_${bridge.label}`}
                          type="button"
                          className="uc7-bridge-chip"
                          disabled={busy}
                          title={bridge.prompt}
                          onClick={() => {
                            void handleTurn({ message: bridge.prompt, preferredTemplate: bridge.template, userEcho: bridge.prompt });
                          }}
                        >
                          <span className="uc7-bridge-chip-label">{bridge.label}</span>
                          {bridge.badge && <span className="uc7-bridge-chip-badge">{bridge.badge}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {chatItems.length === 1 && chatItems[0]?.id === 'welcome' && (
                <div className="uc7-empty-starters">
                  <div className="uc7-empty-starters-label">{UC7_COPILOT_UI_CONFIG.shortcutsLabel}</div>
                  {UC7_COPILOT_UI_CONFIG.shortcutPromptIndices.map((idx) => {
                    const preset = UC7_PRESET_PROMPTS[idx];
                    if (!preset) return null;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className="uc7-starter-card"
                        disabled={busy}
                        onClick={() => {
                          void handleTurn({ message: preset.prompt, userEcho: preset.prompt });
                        }}
                      >
                        <span className="uc7-starter-title">{preset.label.replace(/^\d+\.\s*/, '')}</span>
                        <span className="uc7-starter-prompt">{preset.prompt}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="uc7-chat-dock">
            <details className="uc7-prompts-disclosure" ref={promptsDetailsRef}>
              <summary className="uc7-prompts-summary">{UC7_COPILOT_UI_CONFIG.promptsSummary}</summary>
              <div className="uc7-preset-strip">
                {UC7_COPILOT_UI_CONFIG.promptGroups.map((group) => (
                  <div key={group.label} className="uc7-preset-group">
                    <div className="uc7-preset-group-label">{group.label}</div>
                    {group.indices.map((idx) => {
                      const preset = UC7_PRESET_PROMPTS[idx];
                      if (!preset) return null;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className="uc7-preset-chip"
                          onClick={() => {
                            if (promptsDetailsRef.current) promptsDetailsRef.current.open = false;
                            void handleTurn({ message: preset.prompt, userEcho: preset.prompt });
                          }}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </details>

            <form className="uc7-chat-form" onSubmit={handleSubmit}>
              <textarea
                ref={chatInputRef}
                className="uc7-chat-input"
                rows={1}
                value={inputText}
                placeholder={UC7_COPILOT_UI_CONFIG.inputPlaceholder}
                autoComplete="off"
                onChange={(e) => {
                  setInputText(e.target.value);
                  requestAnimationFrame(autoResizeChatInput);
                }}
                onPaste={() => requestAnimationFrame(autoResizeChatInput)}
                onKeyDown={handleInputKeyDown}
              />
              <button
                type="submit"
                className="uc7-send-btn"
                disabled={busy}
                aria-label="Send message"
                title="Send"
              >
                <ArrowRight size={17} strokeWidth={2.4} />
              </button>
              <button
                type="button"
                className={`uc7-reset-btn${resetConfirmPending ? ' is-confirm-pending' : ''}`}
                onClick={handleReset}
                aria-label={resetConfirmPending ? 'Confirm workspace reset' : 'Reset conversation'}
                title={
                  resetConfirmPending
                    ? 'Click Reset again within 4s to clear active workspace'
                    : 'Reset conversation'
                }
              >
                ↻
              </button>
            </form>
            <div className="uc7-status-row">
              <p className={`uc7-status-line${statusIsError ? ' is-error' : ''}`}>{statusLine}</p>
              {undoAvailable && (
                <button type="button" className="uc7-undo-reset-btn" onClick={handleUndoReset}>
                  Undo Reset
                </button>
              )}
            </div>
          </div>
        </aside>

        <div className="uc7-surface-pane">
          <div ref={partnerPaneRef} className="uc7-partner-pane" data-uc7-partner-pane hidden />
          <div ref={streamBannerRef} data-uc7-stream-banner className={`uc7-stream-banner${isStreaming ? ' is-streaming' : ''}`} aria-live="polite">
            <div className="uc7-stream-left">
              <span className="uc7-stream-dot" aria-hidden="true" />
              <span className="uc7-turn-type-badge">{surfaceType}</span>
              <span className="uc7-stream-text">{streamBannerText}</span>
            </div>
            <div className="uc7-stream-right">
              <span className="uc7-stream-meta">{streamBannerMeta}</span>
              <button
                type="button"
                className="uc7-mini-stream-btn"
                title="Toggle Live A2UI Stream"
                onClick={() => setInspectorOpen((v) => !v)}
              >
                &lt;/&gt;
              </button>
            </div>
          </div>

          <div ref={canvasStageRef} data-uc7-canvas-stage className={`uc7-canvas-stage${inspectorOpen ? ' has-drawer' : ''}`}>
            <div className="uc7-surface-scroll">
              <div className="uc7-surface-inner">
                <div
                  className={`uc7-surface-host a2ui-light${pendingHydration ? ' is-pending-hydration' : ''}`}
                  ref={surfaceHostRef}
                />

                <div className="uc7-output-actions" aria-label="Export Current Workspace">
                  <button
                    type="button"
                    className="uc7-icon-action-btn"
                    onClick={() => void handleCopyEmail()}
                    aria-label="Copy for Email"
                    title="Copy current UI as Gmail/Outlook-safe HTML"
                  >
                    <Mail size={16} />
                  </button>
                  <button
                    type="button"
                    className="uc7-icon-action-btn"
                    onClick={handleExportQuickPage}
                    aria-label="Export Quick Page"
                    title="Export Standalone Quick Page (.html)"
                  >
                    <Download size={16} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {inspectorOpen && (
          <aside className="uc7-inspector-drawer" aria-label="A2UI Stream Inspector">
            <div className="uc7-inspector-tabs">
              {(['stream', 'messages', 'model', 'actions'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className={`uc7-inspector-tab${inspectorTab === tab ? ' is-active' : ''}`}
                  onClick={() => setInspectorTab(tab)}
                >
                  {tab === 'stream' ? 'Live Stream' : tab === 'messages' ? 'Messages' : tab === 'model' ? 'DataModel' : 'Actions'}
                </button>
              ))}
            </div>
            <pre className="uc7-inspector-output">{inspectorOutput}</pre>
          </aside>
        )}
      </div>

      {imageModal.open && (
        <div
          className="uc7-image-modal"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setImageModal((m) => ({ ...m, open: false }));
          }}
        >
          <div className="uc7-image-modal-card">
            <div className="uc7-image-modal-head">
              <span className="uc7-image-modal-title">{imageModal.caption}</span>
              <button
                type="button"
                className="uc7-image-modal-close"
                aria-label="Close image preview"
                onClick={() => setImageModal((m) => ({ ...m, open: false }))}
              >
                ×
              </button>
            </div>
            <div className="uc7-image-modal-stage">
              <img src={imageModal.src} alt={imageModal.alt} />
            </div>
            <div className="uc7-image-modal-foot">
              <span>Esc or click outside to close</span>
              {/^https:\/\//i.test(imageModal.src) && (
                <a className="uc7-image-modal-link" href={imageModal.src} target="_blank" rel="noopener noreferrer">
                  Open full asset ↗
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
