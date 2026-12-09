import { createDataSDK } from '@salesforce/platform-sdk';

export interface Uc7ProxyHealth {
  status: string;
  serviceAuthConfigured?: boolean;
  decisionConfigured?: boolean;
  decisionModel?: string;
  slotModel?: string;
  counts?: {
    lg_products?: number;
    competitor_refs?: number;
  };
  salesforceUser?: string;
  namedCredential?: string;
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
}

export interface Uc7ProxyTurnResponse {
  session_id: string;
  stage: string;
  surfaceType?: string;
  data_source: string;
  fast_path?: boolean;
  decision_trace?: Record<string, unknown>;
  reply: string;
  a2ui_messages: Record<string, unknown>[];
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

export function sendUc7ProxyTurn(payload: Uc7ProxyTurnRequest): Promise<Uc7ProxyTurnResponse> {
  return sfFetchJson<Uc7ProxyTurnResponse>('/services/apexrest/uc7/a2ui/turn', {
    method: 'POST',
    body: JSON.stringify({ ...payload, stream: false })
  });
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
