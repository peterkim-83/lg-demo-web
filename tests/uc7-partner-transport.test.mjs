import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFirebasePartnerTransport,
  createPartnerApiClient,
  createSalesforceApexPartnerTransport,
} from '../public/uc7-partner-transport.mjs';
import {
  buildSubmittalBinderHtml,
  compileDistributorProposal,
} from '../public/uc7-a2ui-export.mjs';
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

test('SalesforceApexPartnerTransport falls back from PATCH to POST /metadata when PATCH returns 405', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body });
    if (init.method === 'PATCH') {
      return { ok: false, status: 405, async text() { return 'Method Not Allowed'; } };
    }
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ project_id: 'PRJ-1', baba_required: true });
      },
    };
  };
  const transport = createSalesforceApexPartnerTransport({ fetchImpl: fakeFetch });
  const client = createPartnerApiClient({ transport, getDemoPersonaKey: () => 'builder_vp' });
  const updated = await client.updateProject('PRJ-1', { baba_required: true });
  assert.equal(updated.baba_required, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /\/partner\/projects\/PRJ-1\/metadata\?persona=builder_vp$/);
});

test('Submittal Binder & Projects BOM render 3-state audit, Discontinued without (null), and logistics summary', async () => {
  const binderHtml = buildSubmittalBinderHtml({
    project: { project_name: 'Senior Tower', jobsite_zip: '85004' },
    partnerAccount: { company_name: 'Summit Ridge' },
    audit: {
      overall_readiness_pct: 75.0,
      verified_count: 3,
      applicable_count: 4,
      na_count: 2,
      missing_count: 1,
      baba_required: true,
      items: [
        {
          sku: 'LRFLC2716S',
          name: 'Counter-Depth Max',
          qty: 10,
          warranty_summary: { summary_line: 'Parts/Labor 1 Year · Compressor 5 Year' },
          documents: [{ role: 'Spec Sheet', url: 'https://example.com/spec.pdf' }],
          checks: [
            { label: 'Spec Sheet', state: 'Verified', status: 'Verified', attached: true, detail: 'https://example.com/spec.pdf' },
            { label: 'MEP Rough-In', state: 'N/A', status: 'N/A', attached: false, detail: '120V standard — N/A' },
            { label: 'BABA Origin', state: 'Missing', status: 'Missing → LG Rep Verification Required', attached: false, detail: 'Verify' },
          ],
        },
      ],
    },
  });
  assert.match(binderHtml, /3 Verified \/ 4 Applicable/);
  assert.match(binderHtml, /Public \/ BABA Required/);
  assert.match(binderHtml, /Parts\/Labor 1 Year/);

  const prop = compileDistributorProposal({
    project: { project_name: 'Clean Bid', jobsite_zip: '90012' },
    revision: { line_items: [{ sku: 'LRFLC2716S', name: 'Fridge', qty: 2, unit_msrp_usd: 3199 }], reference_subtotal_usd: 5438.3, tax_usd: 0 },
    mode: 'client_proposal',
    markupPct: 12,
    partnerAccount: { company_name: 'Pacific Crest', reference_discount_pct: 0.15 },
    warrantyRebate: { rebate_eligible_units: 2, rebate_program: { name: 'ThinQ 2-Yr', end_date: '12/31/2026' } },
  });
  assert.doesNotMatch(prop.html, /0\.15|15% off|INTERNAL COST/i);
  assert.match(prop.html, /ThinQ 2-Yr/);
});
