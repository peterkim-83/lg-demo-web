/**
 * UC7 Closed B2B Partner Portal Shell (portalRole: 'buyer' | 'bsr').
 * Strictly zero direct HTTP calls: all /uc7/partner/* requests go through uc7-partner-transport.mjs.
 */

import { createPartnerApiClient } from './uc7-partner-transport.mjs';
import {
  buildSubmittalBinderHtml,
  compileDistributorProposal,
} from './uc7-a2ui-export.mjs';

const PARTNER_TABS = [
  { id: 'my_desk', label: 'My Desk' },
  { id: 'projects_bom', label: 'Projects & BOM' },
  { id: 'submittals', label: 'Submittals' },
  { id: 'bsr_requests', label: 'BSR Requests' },
  { id: 'a2ui_canvas', label: 'A2UI Workspace' },
];

const DELIVERY_OPTIONS = [
  { value: 'drop_ship', label: 'Dock Drop-Ship ($0/u)' },
  { value: 'standard', label: 'Standard Jobsite ($145/u)' },
  { value: 'white_glove', label: 'White-Glove In-Unit ($240/u)' },
];

const REQUEST_TYPES = ['SPA', 'EOL', 'TECH', 'COI', 'DISP'];

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function downloadHtmlFile(filename, htmlText) {
  if (typeof document === 'undefined') return;
  const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createUc7PartnerShell({
  headerEl,
  paneEl,
  canvasStageEl,
  transport,
  portalRole = 'buyer',
  onStatus = () => {},
  onAskCopilot = () => {},
  getTier1PromoteIntent = () => null,
} = {}) {
  let active = false;
  let demoPersonaKey = '';
  let activeTab = 'my_desk';
  let meData = null;
  let projects = [];
  let activeProject = null;
  let activeSubmittalAudit = null;
  let requests = [];
  let eolLookupResult = null;
  let markupPct = 12;
  let pollTimer = null;
  let lastViewBeforeA2ui = 'my_desk';

  const apiClient = transport
    ? createPartnerApiClient({
        transport,
        portalRole,
        getDemoPersonaKey: () => demoPersonaKey,
      })
    : null;

  function showStaticPane(show) {
    if (paneEl) paneEl.hidden = !show;
    if (canvasStageEl) canvasStageEl.hidden = Boolean(show);
  }

  function getActiveRevision() {
    return activeProject?.active_revision || null;
  }

  function getWorkspaceContext() {
    const rev = getActiveRevision();
    return {
      active_tab: activeTab,
      active_project_id: activeProject?.project_id || '',
      quote_revision_id: rev?.quote_revision_id || '',
      portal_role: portalRole,
    };
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPollingIfNeeded() {
    stopPolling();
    if (!active || !apiClient) return;
    if (activeTab !== 'bsr_requests' && activeTab !== 'projects_bom') return;
    if (typeof document !== 'undefined' && document.hidden) return;
    pollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refreshRequestsOnly().catch(() => {});
    }, 5000);
  }

  async function refreshRequestsOnly() {
    if (!apiClient || !active) return;
    const reqRes = await apiClient.listRequests();
    requests = Array.isArray(reqRes?.requests) ? reqRes.requests : [];
    if (activeProject?.project_id) {
      activeProject = await apiClient.getProject(activeProject.project_id);
    }
    renderHeader();
    if (activeTab !== 'a2ui_canvas') renderPane();
  }

  async function loadAll({ preserveProjectId = true } = {}) {
    if (!apiClient) return;
    meData = await apiClient.getMe();
    const projRes = await apiClient.listProjects();
    projects = Array.isArray(projRes?.projects) ? projRes.projects : [];
    const reqRes = await apiClient.listRequests();
    requests = Array.isArray(reqRes?.requests) ? reqRes.requests : [];

    const targetId = preserveProjectId && activeProject?.project_id
      ? activeProject.project_id
      : (projects[0]?.project_id || '');
    if (targetId) {
      try {
        activeProject = await apiClient.getProject(targetId);
      } catch {
        activeProject = projects[0] || null;
      }
    } else {
      activeProject = null;
    }
    activeSubmittalAudit = null;
    renderHeader();
    if (activeTab === 'submittals' && activeProject?.project_id) {
      activeSubmittalAudit = await apiClient.getSubmittalAudit(activeProject.project_id);
    }
    if (activeTab === 'a2ui_canvas') {
      showStaticPane(false);
    } else {
      showStaticPane(true);
      renderPane();
    }
    startPollingIfNeeded();
  }

  function renderHeader() {
    if (!headerEl) return;
    if (!active || !meData) {
      headerEl.hidden = true;
      headerEl.replaceChildren();
      return;
    }
    headerEl.hidden = false;
    const acct = meData.partnerAccount || {};
    const personas = Array.isArray(meData.availablePersonas) ? meData.availablePersonas : [];
    const tier1Intent = typeof getTier1PromoteIntent === 'function' ? getTier1PromoteIntent() : null;
    const taxBadge = acct.resale_cert_verified ? 'Resale Cert · Tax $0' : 'Est. Tax 8.25%';

    headerEl.innerHTML = `
      <div class="uc7-ph-row1">
        <div class="uc7-ph-identity">
          <span class="uc7-ph-company">${escapeHtml(acct.company_name || 'Partner Account')}</span>
          <span class="uc7-ph-chip">${escapeHtml(acct.partner_type || 'Multi-Family Builder')}</span>
          <span class="uc7-ph-chip is-muted">${escapeHtml(taxBadge)}</span>
          <span class="uc7-ph-bsr">BSR: <strong>${escapeHtml(acct.assigned_bsr_name || 'LG BSR')}</strong></span>
        </div>
        <div class="uc7-ph-controls">
          ${meData.demoPersonaSwitchAllowed && personas.length ? `
            <label class="uc7-ph-select-wrap">
              <span>Persona</span>
              <select class="uc7-ph-select" data-uc7-ph="persona">
                ${personas.map((p) => `<option value="${escapeHtml(p.demo_persona_key)}" ${p.demo_persona_key === (demoPersonaKey || acct.demo_persona_key) ? 'selected' : ''}>${escapeHtml(p.partner_type)} (${escapeHtml(p.company_name)})</option>`).join('')}
              </select>
            </label>
          ` : ''}
          ${tier1Intent?.selected_skus?.length ? `<button type="button" class="uc7-ph-btn is-accent" data-uc7-ph="promote">Save Tier 1 → Project</button>` : ''}
          ${meData.demoPersonaSwitchAllowed ? `<button type="button" class="uc7-ph-btn" data-uc7-ph="reset_demo" title="Reset partner_ops.db demo projects only">Demo Reset</button>` : ''}
        </div>
      </div>
      <div class="uc7-ph-row2">
        <nav class="uc7-ph-tabs" role="tablist" aria-label="Partner Portal Sections">
          ${PARTNER_TABS.map((t) => `
            <button type="button" role="tab" aria-selected="${activeTab === t.id ? 'true' : 'false'}"
              class="uc7-ph-tab ${activeTab === t.id ? 'is-active' : ''}" data-uc7-tab-btn="${t.id}">
              ${escapeHtml(t.label)}
              ${t.id === 'bsr_requests' ? `<span class="uc7-ph-count">${Number(meData.counts?.openRequests || 0)}</span>` : ''}
            </button>
          `).join('')}
        </nav>
        <div class="uc7-ph-right-meta">
          ${activeProject ? `<span class="uc7-ph-proj-pill" title="${escapeHtml(activeProject.project_name)}">${escapeHtml(activeProject.project_id)} · ${escapeHtml(activeProject.effective_status || activeProject.status)}</span>` : ''}
          <button type="button" class="uc7-ph-btn" data-uc7-ph="refresh" title="Refresh partner state">↻ Sync</button>
        </div>
      </div>
    `;

    headerEl.querySelector('[data-uc7-ph="persona"]')?.addEventListener('change', async (e) => {
      demoPersonaKey = e.target.value || '';
      activeProject = null;
      await loadAll({ preserveProjectId: false });
      onStatus(`Switched partner persona to ${meData?.partnerAccount?.company_name || demoPersonaKey}.`);
    });

    headerEl.querySelector('[data-uc7-ph="reset_demo"]')?.addEventListener('click', async () => {
      await apiClient.resetDemo();
      activeProject = null;
      await loadAll({ preserveProjectId: false });
      onStatus('Reset partner_ops.db demo projects (skulytics.db untouched).');
    });

    headerEl.querySelector('[data-uc7-ph="promote"]')?.addEventListener('click', async () => {
      const intent = getTier1PromoteIntent();
      if (!intent) return;
      await promoteFromTier1(intent);
    });

    headerEl.querySelector('[data-uc7-ph="refresh"]')?.addEventListener('click', async () => {
      await loadAll({ preserveProjectId: true });
      onStatus('Synchronized partner workspace with OCI.');
    });

    headerEl.querySelectorAll('[data-uc7-tab-btn]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.uc7TabBtn));
    });
  }

  async function switchTab(tabId) {
    if (!PARTNER_TABS.some((t) => t.id === tabId)) return;
    if (tabId !== 'a2ui_canvas') lastViewBeforeA2ui = tabId;
    activeTab = tabId;
    renderHeader();
    if (tabId === 'a2ui_canvas') {
      showStaticPane(false);
    } else {
      showStaticPane(true);
      if (tabId === 'submittals' && activeProject?.project_id && !activeSubmittalAudit && apiClient) {
        activeSubmittalAudit = await apiClient.getSubmittalAudit(activeProject.project_id);
      }
      renderPane();
    }
    startPollingIfNeeded();
  }

  function renderPane() {
    if (!paneEl || !active || activeTab === 'a2ui_canvas') return;
    if (activeTab === 'my_desk') renderMyDesk();
    else if (activeTab === 'projects_bom') renderProjectsBom();
    else if (activeTab === 'submittals') renderSubmittals();
    else if (activeTab === 'bsr_requests') renderBsrRequests();
  }

  function renderMyDesk() {
    const acct = meData?.partnerAccount || {};
    const draftCount = projects.filter((p) => (p.effective_status || p.status) === 'DRAFT').length;
    const pendCount = projects.filter((p) => (p.effective_status || p.status) === 'PENDING_BSR').length;
    const confCount = projects.filter((p) => (p.effective_status || p.status) === 'BSR_CONFIRMED').length;
    const expCount = projects.filter((p) => (p.effective_status || p.status) === 'PRICE_LOCK_EXPIRED').length;

    paneEl.innerHTML = `
      <div class="uc7-pp-wrap">
        <div class="uc7-pp-hero">
          <div>
            <h2>${escapeHtml(acct.company_name || 'Partner Command Center')}</h2>
            <p>${escapeHtml(acct.partner_type || '')} · Reference Band: <strong>${escapeHtml(acct.reference_discount_band || '')}</strong> · Assigned BSR: ${escapeHtml(acct.assigned_bsr_name || '')}</p>
          </div>
          <div class="uc7-pp-kpis">
            <span class="uc7-pp-kpi"><strong>${draftCount}</strong> Draft</span>
            <span class="uc7-pp-kpi is-warn"><strong>${pendCount}</strong> Pending BSR</span>
            <span class="uc7-pp-kpi is-ok"><strong>${confCount}</strong> Confirmed</span>
            ${expCount ? `<span class="uc7-pp-kpi is-err"><strong>${expCount}</strong> Expired</span>` : ''}
          </div>
        </div>

        <div class="uc7-pp-grid">
          ${projects.map((p) => {
            const rev = p.active_revision || {};
            const st = p.effective_status || p.status;
            const total = rev.confirmed_total_usd ?? rev.reference_total_usd ?? 0;
            return `
              <div class="uc7-pp-card" data-uc7-open-proj="${escapeHtml(p.project_id)}">
                <div class="uc7-pp-card-top">
                  <span class="uc7-pp-code">${escapeHtml(p.project_id)}</span>
                  <span class="uc7-pp-status st-${escapeHtml(st.toLowerCase())}">${escapeHtml(st)}</span>
                </div>
                <h3>${escapeHtml(p.project_name)}</h3>
                <div class="uc7-pp-meta">ZIP ${escapeHtml(p.jobsite_zip)} · ${escapeHtml(p.construction_phase)} · Rev ${Number(rev.revision_no || 1)}</div>
                <div class="uc7-pp-price">$${Number(total).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD</div>
                <div class="uc7-pp-badge">${escapeHtml(rev.pricing_badge || 'Reference Budget Estimate')}</div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    paneEl.querySelectorAll('[data-uc7-open-proj]').forEach((card) => {
      card.addEventListener('click', async () => {
        activeProject = await apiClient.getProject(card.dataset.uc7OpenProj);
        activeSubmittalAudit = null;
        await switchTab('projects_bom');
      });
    });
  }

  function renderProjectsBom() {
    if (!activeProject) {
      paneEl.innerHTML = `<div class="uc7-pp-wrap"><p>No project selected.</p></div>`;
      return;
    }
    const p = activeProject;
    const rev = p.active_revision || {};
    const acct = meData?.partnerAccount || {};
    const lines = Array.isArray(rev.line_items) ? rev.line_items : [];
    const accessories = Array.isArray(rev.accessories) ? rev.accessories : [];
    const isDistributor = acct.partner_type === 'Contract Distributor';

    paneEl.innerHTML = `
      <div class="uc7-pp-wrap">
        <div class="uc7-pp-section-head">
          <div>
            <div class="uc7-pp-meta">${escapeHtml(p.project_id)} · Rev ${Number(rev.revision_no || 1)} ${rev.is_frozen ? '(Frozen Snapshot)' : '(Mutable Draft)'}</div>
            <h2>${escapeHtml(p.project_name)}</h2>
          </div>
          <div class="uc7-pp-actions">
            <span class="uc7-pp-status st-${escapeHtml((p.effective_status || p.status).toLowerCase())}">${escapeHtml(rev.pricing_badge || p.status)}</span>
            <button type="button" class="uc7-ph-btn" data-uc7-pb="go_submittal">Submittal Gap Audit</button>
            <button type="button" class="uc7-ph-btn is-accent" data-uc7-pb="go_bsr">Submit BSR Request</button>
          </div>
        </div>

        <div class="uc7-pp-split">
          <div class="uc7-pp-box">
            <strong>Bill-To / Ship-To</strong>
            <div class="uc7-pp-meta">Bill-To: ${escapeHtml(p.bill_to?.company || acct.company_name || '')}</div>
            <div class="uc7-pp-meta">Ship-To: ${escapeHtml(p.ship_to?.siteName || p.project_name)} (ZIP ${escapeHtml(p.jobsite_zip)})</div>
          </div>
          <div class="uc7-pp-box">
            <strong>Delivery Tier &amp; New Revision</strong>
            <div class="uc7-pp-inline">
              <select class="uc7-ph-select" data-uc7-pb="delivery_tier">
                ${DELIVERY_OPTIONS.map((d) => `<option value="${d.value}" ${d.value === rev.delivery_tier ? 'selected' : ''}>${escapeHtml(d.label)}</option>`).join('')}
              </select>
              <button type="button" class="uc7-ph-btn" data-uc7-pb="fork_rev">Create Rev ${Number(rev.revision_no || 1) + 1}</button>
            </div>
          </div>
        </div>

        <div class="uc7-pp-box">
          <strong>Grounded Appliances (skulytics.db)</strong>
          <table class="uc7-pp-table">
            <thead><tr><th>SKU</th><th>Model</th><th>Width</th><th>Qty</th><th>Unit List</th><th>EOL Check</th></tr></thead>
            <tbody>
              ${lines.map((it) => `
                <tr>
                  <td><code>${escapeHtml(it.sku)}</code></td>
                  <td>${escapeHtml(it.name || '')}</td>
                  <td>${it.width_in ? `${it.width_in}"` : 'N/A'}</td>
                  <td>${Number(it.qty || 1)}</td>
                  <td>$${Number(it.unit_msrp_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                  <td><button type="button" class="uc7-ph-btn" data-uc7-eol="${escapeHtml(it.sku)}">EOL Subs ≤${it.width_in || ''}"</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          ${eolLookupResult ? `
            <div class="uc7-pp-eol">
              <strong>AI EOL Substitutes for ${escapeHtml(eolLookupResult.target_sku || '')} (Strict Cutout ≤ ${eolLookupResult.constraints?.max_width_in ?? 'N/A'}"):</strong>
              ${(eolLookupResult.candidates || []).length
                ? eolLookupResult.candidates.map((c) => `<div class="uc7-pp-meta">• <code>${escapeHtml(c.sku)}</code> (${c.width_in}"W, ${c.deltas?.price_delta_usd >= 0 ? '+' : ''}$${c.deltas?.price_delta_usd ?? 0}) — BSR confirmation required</div>`).join('')
                : '<div class="uc7-pp-meta">No active candidates within strict cutout width.</div>'}
            </div>
          ` : ''}
        </div>

        <div class="uc7-pp-box">
          <strong>Mandatory Installation Kits Checklist (Zero-Hallucination)</strong>
          ${accessories.map((a) => `
            <div class="uc7-pp-acc-row">
              <span>${escapeHtml(a.name)} (Qty ${Number(a.qty || 1)})</span>
              <span class="uc7-pp-tbd">${escapeHtml(a.price_label || '$0 / TBD (BSR Quote Verification Required)')}</span>
            </div>
          `).join('')}
        </div>

        <div class="uc7-pp-box">
          <div class="uc7-pp-section-head">
            <div>
              <strong>Quote Summary &amp; ${isDistributor ? 'Distributor Dual Proposal Export' : 'Proposal Export'}</strong>
              <div class="uc7-pp-meta">Reference Total: $${Number(rev.reference_total_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD · Tax: $${Number(rev.tax_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${rev.confirmed_total_usd != null ? `· BSR Confirmed: $${Number(rev.confirmed_total_usd).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD` : ''}</div>
            </div>
            <div class="uc7-pp-inline">
              <label class="uc7-ph-select-wrap"><span>Markup %</span><input type="number" min="0" max="100" step="0.5" value="${markupPct}" data-uc7-pb="markup" style="width:64px;" /></label>
              <button type="button" class="uc7-ph-btn" data-uc7-pb="export_internal">Internal Cost View</button>
              <button type="button" class="uc7-ph-btn is-accent" data-uc7-pb="export_client">Client Proposal View (Masked)</button>
            </div>
          </div>
        </div>
      </div>
    `;

    paneEl.querySelector('[data-uc7-pb="go_submittal"]')?.addEventListener('click', () => switchTab('submittals'));
    paneEl.querySelector('[data-uc7-pb="go_bsr"]')?.addEventListener('click', () => switchTab('bsr_requests'));
    paneEl.querySelector('[data-uc7-pb="markup"]')?.addEventListener('change', (e) => {
      markupPct = Math.max(0, Math.min(100, Number(e.target.value || 0)));
    });
    paneEl.querySelector('[data-uc7-pb="fork_rev"]')?.addEventListener('click', async () => {
      const tier = paneEl.querySelector('[data-uc7-pb="delivery_tier"]')?.value || rev.delivery_tier;
      await apiClient.createRevision(p.project_id, { line_items: lines, delivery_tier: tier });
      activeProject = await apiClient.getProject(p.project_id);
      activeSubmittalAudit = null;
      renderHeader();
      renderPane();
      onStatus(`Created immutable-ready Revision ${activeProject.active_revision?.revision_no}.`);
    });
    paneEl.querySelectorAll('[data-uc7-eol]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        eolLookupResult = await apiClient.findEolSubstitutes({ sku: btn.dataset.uc7Eol });
        renderPane();
      });
    });
    paneEl.querySelector('[data-uc7-pb="export_internal"]')?.addEventListener('click', () => {
      const out = compileDistributorProposal({ project: p, revision: rev, mode: 'internal_cost', markupPct, partnerAccount: acct });
      downloadHtmlFile(`${p.project_id}-internal-cost.html`, out.html);
      onStatus('Exported Internal Cost View.');
    });
    paneEl.querySelector('[data-uc7-pb="export_client"]')?.addEventListener('click', () => {
      const out = compileDistributorProposal({ project: p, revision: rev, mode: 'client_proposal', markupPct, partnerAccount: acct });
      downloadHtmlFile(`${p.project_id}-client-proposal.html`, out.html);
      onStatus(`Exported Client Proposal View (+${markupPct}% markup, LG cost masked).`);
    });
  }

  function renderSubmittals() {
    if (!activeProject) {
      paneEl.innerHTML = `<div class="uc7-pp-wrap"><p>Select a project first.</p></div>`;
      return;
    }
    const audit = activeSubmittalAudit;
    if (!audit) {
      paneEl.innerHTML = `<div class="uc7-pp-wrap"><p>Loading skulytics.db Submittal Gap Audit...</p></div>`;
      apiClient?.getSubmittalAudit(activeProject.project_id).then((res) => {
        activeSubmittalAudit = res;
        if (activeTab === 'submittals') renderSubmittals();
      }).catch(() => {});
      return;
    }
    paneEl.innerHTML = `
      <div class="uc7-pp-wrap">
        <div class="uc7-pp-section-head">
          <div>
            <h2>Submittal Gap Audit · ${escapeHtml(activeProject.project_name)}</h2>
            <div class="uc7-pp-meta">${Number(audit.overall_readiness_pct || 0)}% Attached (${Number(audit.attached_count || 0)} Attached / ${Number(audit.missing_count || 0)} Missing → BSR Verification Required)</div>
          </div>
          <div class="uc7-pp-actions">
            <button type="button" class="uc7-ph-btn" data-uc7-sub="export_binder">Export Submittal Binder (.html)</button>
            <button type="button" class="uc7-ph-btn is-accent" data-uc7-sub="send_tech">Create [UC7-TECH] Request</button>
          </div>
        </div>
        ${(audit.items || []).map((it) => `
          <div class="uc7-pp-box">
            <div class="uc7-pp-section-head">
              <strong><code>${escapeHtml(it.sku)}</code> · ${escapeHtml(it.name || '')} (Qty ${Number(it.qty || 1)})</strong>
            </div>
            <div class="uc7-pp-chk-grid">
              ${(it.checks || []).map((chk) => `
                <div class="uc7-pp-chk ${chk.attached ? 'is-ok' : 'is-miss'}">
                  <span>${escapeHtml(chk.label)}</span>
                  <strong>${escapeHtml(chk.status)}</strong>
                </div>
              `).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    `;

    paneEl.querySelector('[data-uc7-sub="export_binder"]')?.addEventListener('click', () => {
      const html = buildSubmittalBinderHtml({ project: activeProject, audit, partnerAccount: meData?.partnerAccount || {} });
      downloadHtmlFile(`${activeProject.project_id}-submittal-binder.html`, html);
      onStatus('Exported Submittal Gap Audit Binder.');
    });

    paneEl.querySelector('[data-uc7-sub="send_tech"]')?.addEventListener('click', async () => {
      const payload = audit.recommended_tech_request_payload || {};
      await apiClient.createRequest({
        project_id: activeProject.project_id,
        quote_revision_id: activeProject.active_revision?.quote_revision_id,
        request_type: 'TECH',
        summary: payload.summary || '208V / ADA / BABA submittal gap sign-off',
        buyer_payload: payload,
        create_idempotency_key: `tech-${activeProject.project_id}-${Date.now()}`,
      });
      await loadAll({ preserveProjectId: true });
      await switchTab('bsr_requests');
      onStatus('Submitted [UC7-TECH] request and froze revision.');
    });
  }

  function renderBsrRequests() {
    const rev = getActiveRevision();
    const showSim = Boolean(meData?.demoBsrSimulatorEnabled);
    paneEl.innerHTML = `
      <div class="uc7-pp-wrap">
        <div class="uc7-pp-box">
          <h2>Submit Structured BSR Collaboration Request</h2>
          ${activeProject ? `
            <div class="uc7-pp-inline" style="margin-top:8px;">
              <select class="uc7-ph-select" data-uc7-req="type">
                ${REQUEST_TYPES.map((t) => `<option value="${t}">[UC7-${t}]</option>`).join('')}
              </select>
              <input type="text" class="uc7-pp-input" data-uc7-req="summary" placeholder="Request summary (e.g., 85-unit Price Lock, 208V sign-off, COI dock schedule)" />
              <button type="button" class="uc7-ph-btn is-accent" data-uc7-req="submit">Freeze ${escapeHtml(rev?.quote_revision_id || 'Rev')} &amp; Submit</button>
            </div>
          ` : '<div class="uc7-pp-meta">Select a project in My Desk first.</div>'}
        </div>

        <div class="uc7-pp-box">
          <div class="uc7-pp-section-head">
            <strong>BSR Requests Timeline (5s Auto-Sync Active)</strong>
            <button type="button" class="uc7-ph-btn" data-uc7-req="copilot_help">Draft via AI Copilot</button>
          </div>
          ${requests.map((r) => `
            <div class="uc7-pp-req-row">
              <div>
                <div class="uc7-pp-code">${escapeHtml(r.subject || r.request_id)}</div>
                <div class="uc7-pp-meta">Revision: ${escapeHtml(r.quote_revision_id)} · Sync: ${escapeHtml(r.sync_status)} · ${escapeHtml(r.effective_pricing_status || r.pricing_status || '')}</div>
                ${r.bsr_response?.bsr_comment ? `<div class="uc7-pp-diff">BSR Response (${escapeHtml(r.status)}): $${Number(r.bsr_response.confirmed_total_usd || 0).toLocaleString('en-US')} USD (${r.bsr_response.delta_usd >= 0 ? '+' : ''}$${r.bsr_response.delta_usd ?? 0}) · ${escapeHtml(r.bsr_response.bsr_comment)}</div>` : ''}
              </div>
              <div class="uc7-pp-actions">
                <span class="uc7-pp-status st-${escapeHtml(String(r.status || '').toLowerCase())}">${escapeHtml(r.status)}</span>
                ${showSim && (r.status === 'OPEN' || r.status === 'IN_REVIEW') ? `
                  <button type="button" class="uc7-ph-btn" data-uc7-sim-confirm="${escapeHtml(r.request_id)}" data-uc7-sim-rev="${escapeHtml(r.quote_revision_id)}">Demo Confirm</button>
                ` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    paneEl.querySelector('[data-uc7-req="submit"]')?.addEventListener('click', async () => {
      const rType = paneEl.querySelector('[data-uc7-req="type"]')?.value || 'SPA';
      const summary = String(paneEl.querySelector('[data-uc7-req="summary"]')?.value || '').trim() || `${rType} collaboration request`;
      await apiClient.createRequest({
        project_id: activeProject.project_id,
        quote_revision_id: rev?.quote_revision_id,
        request_type: rType,
        summary,
        create_idempotency_key: `req-${activeProject.project_id}-${Date.now()}`,
      });
      await loadAll({ preserveProjectId: true });
      onStatus(`Submitted [${rType}] request and froze ${rev?.quote_revision_id || 'revision'}.`);
    });

    paneEl.querySelector('[data-uc7-req="copilot_help"]')?.addEventListener('click', () => {
      onAskCopilot(`Prepare a structured BSR review request for project ${activeProject?.project_name || ''}`);
    });

    paneEl.querySelectorAll('[data-uc7-sim-confirm]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const rid = btn.dataset.uc7SimConfirm;
        const revId = btn.dataset.uc7SimRev;
        await apiClient.confirmRequest(rid, {
          decision: 'CONFIRMED',
          confirm_idempotency_key: `sim-${rid}-${Date.now()}`,
          quote_revision_id: revId,
          price_lock_expires_at: '2027-06-30',
          bsr_comment: 'Confirmed via isolated Demo-Admin BSR Simulator.',
        });
        await loadAll({ preserveProjectId: true });
        onStatus(`Confirmed ${rid} via isolated Demo-Admin simulator.`);
      });
    });
  }

  async function promoteFromTier1(intentPayload) {
    if (!apiClient || !active) return null;
    const created = await apiClient.promoteTier1Project(intentPayload);
    activeProject = created;
    await loadAll({ preserveProjectId: true });
    await switchTab('projects_bom');
    onStatus(`Promoted Tier 1 selection to ${created.project_id} (re-grounded from skulytics.db).`);
    return created;
  }

  function onA2uiTurnResult({ isPreserve = false } = {}) {
    if (!active) return;
    if (isPreserve) {
      // Strictly preserve current static REST view or active tab during ADVISORY turns
      return;
    }
    if (activeTab !== 'a2ui_canvas') {
      lastViewBeforeA2ui = activeTab;
      activeTab = 'a2ui_canvas';
      renderHeader();
      showStaticPane(false);
      startPollingIfNeeded();
    }
  }

  async function activate() {
    if (!apiClient || active) return;
    active = true;
    await loadAll({ preserveProjectId: false });
  }

  function deactivate() {
    active = false;
    stopPolling();
    if (headerEl) {
      headerEl.hidden = true;
      headerEl.replaceChildren();
    }
    showStaticPane(false);
  }

  return {
    portalRole,
    isActive: () => active,
    getActiveTab: () => activeTab,
    getLastViewBeforeA2ui: () => lastViewBeforeA2ui,
    getWorkspaceContext,
    activate,
    deactivate,
    switchTab,
    promoteFromTier1,
    onA2uiTurnResult,
    refresh: () => loadAll({ preserveProjectId: true }),
  };
}
