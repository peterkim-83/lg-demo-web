/**
 * Zero-Fork Transport Adapter for UC7 Closed Partner Portal (/uc7/partner/*).
 * Isolates host transport (Firebase direct vs. Salesforce Apex REST proxy) and
 * portalRole ('buyer' | 'bsr') without leaking raw fetch() into UI components.
 */

function cleanBaseUrl(url) {
  return String(url || '').replace(/\/+$/, '');
}

function buildPartnerUrl(base, subPath, query = {}) {
  const normalizedPath = subPath.startsWith('/') ? subPath : `/${subPath}`;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query || {})) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      params.set(k, String(v).trim());
    }
  }
  const qs = params.toString();
  return `${cleanBaseUrl(base)}${normalizedPath}${qs ? `?${qs}` : ''}`;
}

async function parseJsonResponse(resp) {
  const text = await resp.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { detail: text };
    }
  }
  if (!resp.ok) {
    const err = new Error(data.detail || data.error || `HTTP ${resp.status}`);
    err.status = resp.status;
    err.payload = data;
    throw err;
  }
  return data;
}

/**
 * Direct OCI FastAPI transport for Firebase Web Studio (portalRole: 'buyer').
 */
export function createFirebasePartnerTransport({
  baseUrl,
  getAuthToken,
  fetchImpl = (...args) => globalThis.fetch(...args),
}) {
  if (!baseUrl) {
    throw new Error('createFirebasePartnerTransport requires baseUrl');
  }
  return {
    kind: 'firebase',
    async request(method, subPath, { body, query } = {}) {
      const token = typeof getAuthToken === 'function' ? await getAuthToken() : '';
      if (!token) {
        throw new Error('Firebase auth token is required for partner portal API');
      }
      const url = buildPartnerUrl(`${cleanBaseUrl(baseUrl)}/uc7/partner`, subPath, query);
      const headers = {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      };
      const init = { method, headers };
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      const resp = await fetchImpl(url, init);
      return parseJsonResponse(resp);
    },
  };
}

/**
 * Salesforce Apex REST proxy transport (portalRole: 'bsr', CSP/LWS-safe).
 * Never calls OCI directly from browser JS inside Salesforce.
 */
export function createSalesforceApexPartnerTransport({
  apexProxyBase = '/services/apexrest/uc7/a2ui',
  fetchImpl = (...args) => globalThis.fetch(...args),
  csrfHeaders = {},
}) {
  return {
    kind: 'salesforce_apex',
    async request(method, subPath, { body, query } = {}) {
      const url = buildPartnerUrl(`${cleanBaseUrl(apexProxyBase)}/partner`, subPath, query);
      const headers = {
        Accept: 'application/json',
        ...csrfHeaders,
      };
      const init = {
        method,
        headers,
        credentials: 'same-origin',
      };
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      try {
        const resp = await fetchImpl(url, init);
        if (method === 'PATCH' && /^\/projects\/[^/]+$/.test(subPath) && (resp.status === 405 || resp.status === 501)) {
          const fbUrl = buildPartnerUrl(`${cleanBaseUrl(apexProxyBase)}/partner`, `${subPath}/metadata`, query);
          const fbResp = await fetchImpl(fbUrl, { ...init, method: 'POST' });
          return parseJsonResponse(fbResp);
        }
        return parseJsonResponse(resp);
      } catch (err) {
        if (method === 'PATCH' && /^\/projects\/[^/]+$/.test(subPath)) {
          const fbUrl = buildPartnerUrl(`${cleanBaseUrl(apexProxyBase)}/partner`, `${subPath}/metadata`, query);
          const fbResp = await fetchImpl(fbUrl, { ...init, method: 'POST' });
          return parseJsonResponse(fbResp);
        }
        throw err;
      }
    },
  };
}

/**
 * Channel-agnostic Partner API client shared across Firebase Web App and Salesforce UI Bundle.
 */
export function createPartnerApiClient({
  transport,
  portalRole = 'buyer',
  getDemoPersonaKey = () => '',
} = {}) {
  if (!transport || typeof transport.request !== 'function') {
    throw new Error('createPartnerApiClient requires a valid transport adapter');
  }
  const normalizedRole = portalRole === 'bsr' ? 'bsr' : 'buyer';

  function withPersonaQuery(extra = {}) {
    const persona = typeof getDemoPersonaKey === 'function' ? String(getDemoPersonaKey() || '').trim() : '';
    return persona ? { ...extra, persona } : { ...extra };
  }

  return {
    portalRole: normalizedRole,
    transportKind: transport.kind,

    async getMe() {
      const res = await transport.request('GET', '/me', { query: withPersonaQuery() });
      if (transport.kind === 'salesforce_apex' && res && typeof res === 'object') {
        return { ...res, demoBsrSimulatorEnabled: false };
      }
      return res;
    },
    resetDemo() {
      return transport.request('POST', '/demo/reset', { body: {} });
    },
    listProjects() {
      return transport.request('GET', '/projects', { query: withPersonaQuery() });
    },
    createProject(payload) {
      return transport.request('POST', '/projects', { query: withPersonaQuery(), body: payload });
    },
    promoteTier1Project(payload) {
      return transport.request('POST', '/projects/promote', { query: withPersonaQuery(), body: payload });
    },
    getProject(projectId) {
      return transport.request('GET', `/projects/${encodeURIComponent(projectId)}`, { query: withPersonaQuery() });
    },
    updateProject(projectId, payload) {
      return transport.request('PATCH', `/projects/${encodeURIComponent(projectId)}`, {
        query: withPersonaQuery(),
        body: payload,
      });
    },
    createRevision(projectId, payload) {
      return transport.request('POST', `/projects/${encodeURIComponent(projectId)}/revisions`, {
        query: withPersonaQuery(),
        body: payload,
      });
    },
    getSubmittalAudit(projectId) {
      return transport.request('GET', `/projects/${encodeURIComponent(projectId)}/submittal-audit`, {
        query: withPersonaQuery(),
      });
    },
    listRequests({ syncScope, projectId } = {}) {
      return transport.request('GET', '/requests', {
        query: withPersonaQuery({ sync_scope: syncScope, project_id: projectId }),
      });
    },
    createRequest(payload) {
      return transport.request('POST', '/requests', { query: withPersonaQuery(), body: payload });
    },
    confirmRequest(requestId, payload) {
      return transport.request('POST', `/requests/${encodeURIComponent(requestId)}/confirm`, { body: payload });
    },
    linkSalesforceIds(requestId, payload) {
      return transport.request('POST', `/requests/${encodeURIComponent(requestId)}/link-sf`, { body: payload });
    },
    findEolSubstitutes(payload) {
      return transport.request('POST', '/eol-substitutes', { query: withPersonaQuery(), body: payload });
    },
  };
}
