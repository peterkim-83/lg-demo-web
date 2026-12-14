import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFirebasePartnerTransport,
  createPartnerApiClient,
  createSalesforceApexPartnerTransport,
} from '../public/uc7-partner-transport.mjs';
import { createUc7PartnerShell } from '../public/uc7-partner-shell.mjs';
import { readFileSync } from 'node:fs';

test('FirebasePartnerTransport attaches Bearer token and persona query cleanly', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ portalRole: 'buyer', counts: { projects: 3 } });
      },
    };
  };

  const transport = createFirebasePartnerTransport({
    baseUrl: 'https://api.example.org/',
    getAuthToken: async () => 'fb-token-123',
    fetchImpl: fakeFetch,
  });
  const client = createPartnerApiClient({
    transport,
    portalRole: 'buyer',
    getDemoPersonaKey: () => 'contract_dist',
  });

  const me = await client.getMe();
  assert.equal(client.portalRole, 'buyer');
  assert.equal(client.transportKind, 'firebase');
  assert.equal(me.portalRole, 'buyer');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.org/uc7/partner/me?persona=contract_dist');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer fb-token-123');
});

test('SalesforceApexPartnerTransport routes through same-origin Apex proxy for CSP/LWS safety', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ status: 'CONFIRMED', sync_status: 'RECONCILE_NEEDED' });
      },
    };
  };

  const transport = createSalesforceApexPartnerTransport({
    fetchImpl: fakeFetch,
    csrfHeaders: { 'X-SF-CSRF': 'abc' },
  });
  const client = createPartnerApiClient({
    transport,
    portalRole: 'bsr',
  });

  const res = await client.confirmRequest('REQ-2026-1001', {
    decision: 'CONFIRMED',
    quote_revision_id: 'REV-1',
    confirmed_total_usd: 150000,
  });
  assert.equal(client.portalRole, 'bsr');
  assert.equal(client.transportKind, 'salesforce_apex');
  assert.equal(res.status, 'CONFIRMED');
  assert.equal(calls[0].url, '/services/apexrest/uc7/a2ui/partner/requests/REQ-2026-1001/confirm');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.equal(calls[0].init.headers['X-SF-CSRF'], 'abc');
});

function makeEl() {
  const attrs = new Map();
  let listenerCalls = 0;
  const el = {
    hidden: false,
    innerHTML: '',
    classList: { toggle() {} },
    dataset: {},
    setAttribute(k, v) { attrs.set(k, v); },
    querySelector(sel) {
      if (sel.startsWith('[data-uc7-')) return makeEl();
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener(_ev, _fn, opts) {
      listenerCalls += 1;
      if (opts?.signal) {
        opts.signal.addEventListener('abort', () => { listenerCalls -= 1; });
      }
    },
    prepend() {},
    replaceChildren() { this.innerHTML = ''; },
    getListenerCount: () => listenerCalls,
  };
  return el;
}

test('createUc7PartnerShell supports rootEl injection, hostMode salesforce (no Demo Simulator, shows Sales Cloud updates), and destroy()', async () => {
  const headerEl = makeEl();
  const paneEl = makeEl();
  const canvasStageEl = makeEl();
  const rootEl = {
    querySelector(sel) {
      if (sel === '[data-uc7-partner-header]') return headerEl;
      if (sel === '[data-uc7-partner-pane]') return paneEl;
      if (sel === '[data-uc7-canvas-stage]') return canvasStageEl;
      return null;
    },
  };

  const fakeTransport = {
    kind: 'salesforce_apex',
    async request(method, subPath) {
      if (subPath === '/me') {
        return {
          portalRole: 'buyer',
          demoPersonaSwitchAllowed: true,
          demoBsrSimulatorEnabled: true,
          availablePersonas: [{ demo_persona_key: 'builder_vp', partner_type: 'Multi-Family Builder', company_name: 'Summit Ridge' }],
          partnerAccount: { partner_account_id: 'PA-1', demo_persona_key: 'builder_vp', company_name: 'Summit Ridge', partner_type: 'Multi-Family Builder', assigned_bsr_name: 'Marcus Vance' },
          counts: { projects: 1, openRequests: 1, confirmedRequests: 0 },
        };
      }
      if (subPath === '/projects') {
        return { projects: [{ project_id: 'PRJ-1', project_name: 'Dallas Tower', status: 'PENDING_BSR', active_revision: { revision_no: 1, reference_total_usd: 100000 } }] };
      }
      if (subPath.startsWith('/projects/')) {
        return { project_id: 'PRJ-1', project_name: 'Dallas Tower', status: 'PENDING_BSR', sf_opportunity_url: 'https://sf.example.com/opp/0061', active_revision: { quote_revision_id: 'REV-1', revision_no: 1, line_items: [], accessories: [], reference_total_usd: 100000 } };
      }
      if (subPath === '/requests' && method === 'GET') {
        return {
          requests: [
            {
              request_id: 'REQ-1',
              project_id: 'PRJ-1',
              quote_revision_id: 'REV-1',
              status: 'OPEN',
              sync_status: 'PENDING_SF',
              effective_pricing_status: 'REFERENCE_ESTIMATE',
              subject: '[REQ-1][UC7-SPA] Dallas Tower',
              sf_opportunity_url: 'https://sf.example.com/opp/0061',
              sf_task_url: 'https://sf.example.com/task/00T1',
              sf_task_status: 'In Progress',
              sf_sales_cloud_update: {
                taskStatus: 'In Progress',
                oppStage: 'Proposal/Price Quote',
                oppAmount: 100000,
                taskOwner: 'Marcus Vance',
                taskDescription: 'Reviewing tier pricing in Sales Cloud',
              },
            },
          ],
        };
      }
      return {};
    },
  };

  const shell = createUc7PartnerShell({
    rootEl,
    transport: fakeTransport,
    portalRole: 'buyer',
    hostMode: 'salesforce',
  });

  await shell.activate();
  assert.equal(shell.isActive(), true);
  assert.equal(shell.hostMode, 'salesforce');
  assert.match(headerEl.innerHTML, /Sales Rep Requests/);

  await shell.switchTab('bsr_requests');
  assert.match(paneEl.innerHTML, /Sales Cloud Update/);
  assert.match(paneEl.innerHTML, /Reference Estimate/);
  assert.match(paneEl.innerHTML, /Queued for Salesforce/);
  assert.match(paneEl.innerHTML, /https:\/\/sf\.example\.com\/opp\/0061/);
  assert.match(paneEl.innerHTML, /Reviewing tier pricing in Sales Cloud/);
  assert.doesNotMatch(paneEl.innerHTML, /Demo Rep Review \(Simulator\)/);
  assert.doesNotMatch(paneEl.innerHTML, /Live Auto-Sync Active/);
  assert.doesNotMatch(
    paneEl.innerHTML,
    /REFERENCE_ESTIMATE|BSR_CONFIRMED|PRICE_LOCK_EXPIRED|COUNTER_OFFERED|PENDING_SF|RECONCILE_NEEDED|PENDING_BSR/
  );

  const source = readFileSync(new URL('../public/uc7-partner-shell.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setInterval\(/);

  shell.destroy();
  assert.equal(shell.isActive(), false);
  assert.equal(headerEl.hidden, true);
  assert.equal(paneEl.hidden, true);
  assert.equal(headerEl.innerHTML, '');
});
