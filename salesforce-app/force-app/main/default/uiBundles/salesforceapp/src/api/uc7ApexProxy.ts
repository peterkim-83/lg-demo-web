import { createDataSDK } from '@salesforce/platform-sdk';
import { parseUc7SseBuffer } from '@/uc7/uc7-a2ui-presets.mjs';
import {
  createSalesforceApexPartnerTransport,
  type PartnerTransport
} from '@/uc7/uc7-partner-transport.mjs';

export interface Uc7ProxyHealth {
  status: string;
  serviceAuthConfigured?: boolean;
  decisionConfigured?: boolean;
  decisionModel?: string;
  slotModel?: string;
  counts?: {
    lg_products?: number;
    lg_active?: number;
    competitor_refs?: number;
    competitor_brands?: number;
    by_category?: Record<string, number>;
    ventless_count?: number;
    induction_count?: number;
    quiet_42_count?: number;
  };
  salesforceUser?: string;
  namedCredential?: string;
  streamTokenSupported?: boolean;
  ociBaseUrl?: string;
  hint?: string;
  error?: string;
}

export interface SfAccountSummary {
  id: string;
  name: string;
  industry?: string | null;
  type?: string | null;
  billingCity?: string | null;
  billingState?: string | null;
}

export interface SfOpportunitySummary {
  id: string;
  name: string;
  stageName?: string | null;
  amount?: number | null;
  closeDate?: string | null;
  accountId?: string | null;
  accountName?: string | null;
}

export interface Uc7CrmContextResponse {
  salesforceUser?: string;
  accounts: SfAccountSummary[];
  opportunities: SfOpportunitySummary[];
}

export interface Uc7ProxyTurnRequest {
  session_id?: string;
  message?: string | null;
  action?: { name: string; surfaceId?: string; context?: Record<string, unknown> } | null;
  allow_live_skulytics?: boolean;
  reasoning_effort?: string;
  stream?: boolean;
  crm_context?: Record<string, unknown>;
  workspace_context?: Record<string, unknown>;
  preferred_template?: string | null;
}

export interface Uc7AdvisoryBridge {
  label: string;
  template: string;
  prompt: string;
  badge?: string;
}

export interface Uc7ProxyTurnResponse {
  session_id: string;
  stage: string;
  surfaceType?: string;
  ui_action?: 'preserve' | 'replace';
  advisory_bridges?: Uc7AdvisoryBridge[];
  data_source: string;
  fast_path?: boolean;
  decision_trace?: Record<string, unknown>;
  timings_ms?: Record<string, number>;
  reply: string;
  a2ui_messages: Record<string, unknown>[];
}

export type Uc7LiveTransportMode = 'apex-sync' | 'direct-sse';

export interface Uc7StreamTokenResponse {
  token: string;
  expiresAt: number;
  ociBaseUrl: string;
  scope: string;
}

export interface Uc7LiveTurnCallbacks {
  onStatus?: (data: { stage?: string; phase?: string; surfaceType?: string; ui_action?: 'preserve' | 'replace'; message?: string }) => void;
  onStreamProgress?: (data: { chars?: number; message?: string }) => void;
  onStreamBlock?: (data: Record<string, unknown>) => void;
  onChatDelta?: (delta: string) => void;
  onReply?: (data: Uc7ProxyTurnResponse) => void;
  onA2uiMessage?: (msg: Record<string, unknown>) => void;
}

export interface Uc7LiveTurnExecutionResult {
  response: Uc7ProxyTurnResponse;
  transport: Uc7LiveTransportMode;
  streamedIncrementally: boolean;
}

export interface CreateOpportunityRequest {
  name: string;
  accountId?: string;
  amount?: number;
  stageName?: string;
  closeDate?: string;
  description?: string;
}

export interface CreateOpportunityResponse {
  created: boolean;
  id: string;
  name: string;
  stageName: string;
  amount?: number | null;
  accountId?: string | null;
  url: string;
}

async function sfFetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const sdk = await createDataSDK();
  const fetcher = sdk.fetch ? sdk.fetch.bind(sdk) : window.fetch.bind(window);
  const resp = await fetcher(path, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {})
    }
  });
  const text = await resp.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }
  if (!resp.ok) {
    const errObj = parsed as { error?: string; detail?: string; message?: string; hint?: string };
    const msg = errObj?.error || errObj?.detail || errObj?.message || `HTTP ${resp.status}`;
    throw new Error(errObj?.hint ? `${msg} — ${errObj.hint}` : msg);
  }
  return parsed as T;
}

export function checkUc7ProxyHealth(): Promise<Uc7ProxyHealth> {
  return sfFetchJson<Uc7ProxyHealth>('/services/apexrest/uc7/a2ui/health', { method: 'GET' });
}

export function fetchUc7CrmContext(): Promise<Uc7CrmContextResponse> {
  return sfFetchJson<Uc7CrmContextResponse>('/services/apexrest/uc7/a2ui/crm', { method: 'GET' });
}

/**
 * Phase 2 enables Apex short-lived token exchange + Direct Browser SSE,
 * demoting Apex `/uc7/a2ui/turn` to graceful fallback when Direct SSE is blocked or unavailable.
 */
const DIRECT_SSE_ENABLED = true;

/** Memory-only short-lived stream token cache (never persisted to Web Storage). */
let cachedStreamToken: Uc7StreamTokenResponse | null = null;
let inFlightTokenPromise: Promise<Uc7StreamTokenResponse> | null = null;

/** Clears the in-memory Phase 2 stream token cache (e.g. on workspace reset). */
export function clearUc7StreamTokenCache(): void {
  cachedStreamToken = null;
  inFlightTokenPromise = null;
}

/** Returns the active live transport mode for UC7 turns. */
export function getActiveUc7LiveTransportMode(): Uc7LiveTransportMode {
  return DIRECT_SSE_ENABLED ? 'direct-sse' : 'apex-sync';
}

/**
 * Exchanges Salesforce user identity via Apex Named Credential for a short-lived,
 * scope-limited OCI stream token (5-10 min TTL, strictly memory-only).
 */
export async function requestUc7StreamToken(forceRefresh = false): Promise<Uc7StreamTokenResponse> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!forceRefresh && cachedStreamToken && cachedStreamToken.expiresAt - 60 > nowSec) {
    return cachedStreamToken;
  }
  if (!forceRefresh && inFlightTokenPromise) {
    return inFlightTokenPromise;
  }
  const pending = sfFetchJson<Uc7StreamTokenResponse>('/services/apexrest/uc7/a2ui/stream-token', {
    method: 'POST',
    body: JSON.stringify({})
  }).then((fresh) => {
    if (!fresh?.token || !fresh?.ociBaseUrl) {
      throw new Error('Invalid stream token response from Salesforce Apex proxy.');
    }
    cachedStreamToken = fresh;
    return fresh;
  });
  inFlightTokenPromise = pending;
  try {
    return await pending;
  } finally {
    if (inFlightTokenPromise === pending) {
      inFlightTokenPromise = null;
    }
  }
}

// @deprecated-in-phase2: Primary Apex sync path; demoted to graceful fallback once Direct SSE is enabled in Phase 2.
export function sendUc7ProxyTurn(payload: Uc7ProxyTurnRequest): Promise<Uc7ProxyTurnResponse> {
  return sfFetchJson<Uc7ProxyTurnResponse>('/services/apexrest/uc7/a2ui/turn', {
    method: 'POST',
    body: JSON.stringify({ ...payload, stream: false })
  });
}

async function executeDirectSseTurn(
  payload: Uc7ProxyTurnRequest,
  callbacks: Uc7LiveTurnCallbacks | undefined,
  frameState: { receivedAnyFrame: boolean }
): Promise<Uc7LiveTurnExecutionResult> {
  const openStream = async (forceRefresh: boolean): Promise<Response> => {
    const tokenInfo = await requestUc7StreamToken(forceRefresh);
    const baseUrl = tokenInfo.ociBaseUrl.replace(/\/+$/, '');
    return window.fetch(`${baseUrl}/uc7/a2ui/turn`, {
      method: 'POST',
      mode: 'cors',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
        Authorization: `Bearer ${tokenInfo.token}`
      },
      body: JSON.stringify({ ...payload, stream: true })
    });
  };

  let resp = await openStream(false);
  if (resp.status === 401) {
    clearUc7StreamTokenCache();
    resp = await openStream(true);
  }

  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const errJson = (await resp.json()) as { detail?: string; error?: string };
      detail = errJson?.detail || errJson?.error || detail;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(detail);
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/event-stream') || !resp.body?.getReader) {
    const json = (await resp.json()) as Uc7ProxyTurnResponse;
    frameState.receivedAnyFrame = true;
    callbacks?.onReply?.(json);
    const msgs = Array.isArray(json.a2ui_messages) ? json.a2ui_messages : [];
    for (const msg of msgs) {
      callbacks?.onA2uiMessage?.(msg);
    }
    return {
      response: json,
      transport: 'direct-sse',
      streamedIncrementally: msgs.length > 0
    };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const replyHolder: { current: Uc7ProxyTurnResponse | null } = { current: null };
  const streamedMessages: Record<string, unknown>[] = [];

  const dispatchEvent = (ev: { event: string; data: Record<string, unknown> }) => {
    frameState.receivedAnyFrame = true;
    if (ev.event === 'status') {
      callbacks?.onStatus?.(
        ev.data as { stage?: string; surfaceType?: string; ui_action?: 'preserve' | 'replace'; message?: string }
      );
    } else if (ev.event === 'stream_progress') {
      callbacks?.onStreamProgress?.(ev.data as { chars?: number; message?: string });
    } else if (ev.event === 'stream_block') {
      callbacks?.onStreamBlock?.(ev.data);
    } else if (ev.event === 'chat_delta') {
      callbacks?.onChatDelta?.(String(ev.data.delta || ''));
    } else if (ev.event === 'reply') {
      replyHolder.current = ev.data as unknown as Uc7ProxyTurnResponse;
      callbacks?.onReply?.(replyHolder.current);
    } else if (ev.event === 'a2ui_message') {
      streamedMessages.push(ev.data);
      callbacks?.onA2uiMessage?.(ev.data);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    buffer = parseUc7SseBuffer(buffer, dispatchEvent);
  }
  if (buffer.trim()) {
    parseUc7SseBuffer(`${buffer}\n\n`, dispatchEvent);
  }

  const replyMeta = replyHolder.current;
  const response: Uc7ProxyTurnResponse = {
    session_id: replyMeta?.session_id || payload.session_id || '',
    stage: replyMeta?.stage || 'discover',
    surfaceType: replyMeta?.surfaceType,
    ui_action: replyMeta?.ui_action,
    advisory_bridges: Array.isArray(replyMeta?.advisory_bridges) ? replyMeta.advisory_bridges : undefined,
    data_source: replyMeta?.data_source || 'LG Commercial Live',
    fast_path: replyMeta?.fast_path,
    decision_trace: replyMeta?.decision_trace,
    timings_ms: replyMeta?.timings_ms,
    reply: replyMeta?.reply || 'Updated LG B2B workspace.',
    a2ui_messages: streamedMessages
  };

  return {
    response,
    transport: 'direct-sse',
    streamedIncrementally: streamedMessages.length > 0
  };
}

/**
 * Unified live turn entrypoint.
 * Uses Balanced Apex Stream-Token + Direct Browser SSE, automatically falling back to
 * Apex synchronous proxy if token exchange or direct CORS/SSE fails before streaming begins.
 */
export async function executeUc7LiveTurn(
  payload: Uc7ProxyTurnRequest,
  callbacks?: Uc7LiveTurnCallbacks
): Promise<Uc7LiveTurnExecutionResult> {
  if (DIRECT_SSE_ENABLED) {
    const frameState = { receivedAnyFrame: false };
    try {
      return await executeDirectSseTurn(payload, callbacks, frameState);
    } catch (err) {
      if (frameState.receivedAnyFrame) {
        throw err;
      }
      callbacks?.onStatus?.({
        stage: 'routing',
        message: 'Direct SSE unavailable — falling back to Apex sync proxy...'
      });
    }
  } else {
    callbacks?.onStatus?.({
      stage: 'routing',
      message: 'Routing via Salesforce Named Credential...'
    });
  }

  // @deprecated-in-phase2: Primary Apex sync path; demoted to graceful fallback once Direct SSE is enabled in Phase 2.
  const response = await sendUc7ProxyTurn({ ...payload, stream: false });
  callbacks?.onReply?.(response);
  return {
    response,
    transport: 'apex-sync',
    streamedIncrementally: false
  };
}

export function deleteUc7ProxySession(sessionId: string): Promise<{ deleted?: boolean }> {
  return sfFetchJson<{ deleted?: boolean }>(
    `/services/apexrest/uc7/a2ui/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' }
  );
}

export function createUc7Opportunity(payload: CreateOpportunityRequest): Promise<CreateOpportunityResponse> {
  return sfFetchJson<CreateOpportunityResponse>('/services/apexrest/uc7/a2ui/crm/opportunity', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

async function sdkFetchImpl(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const sdk = await createDataSDK();
  const fetcher = sdk.fetch ? sdk.fetch.bind(sdk) : window.fetch.bind(window);
  return fetcher(input, init);
}

let cachedPartnerTransport: PartnerTransport | null = null;

/** Same-origin Apex REST transport shared by the repackaged UC7 Partner Portal shell inside Salesforce App. */
export function getUc7SalesforcePartnerTransport(): PartnerTransport {
  if (!cachedPartnerTransport) {
    cachedPartnerTransport = createSalesforceApexPartnerTransport({
      apexProxyBase: '/services/apexrest/uc7/a2ui',
      fetchImpl: sdkFetchImpl
    });
  }
  return cachedPartnerTransport;
}
