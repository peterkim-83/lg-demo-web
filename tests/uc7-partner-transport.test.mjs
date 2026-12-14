import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFirebasePartnerTransport,
  createPartnerApiClient,
  createSalesforceApexPartnerTransport,
} from '../public/uc7-partner-transport.mjs';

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
