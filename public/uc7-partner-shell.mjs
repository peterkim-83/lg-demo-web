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
  { id: 'bsr_requests', label: 'Sales Rep Requests' },
  { id: 'a2ui_canvas', label: 'A2UI Workspace' },
];

const DELIVERY_OPTIONS = [
  { value: 'drop_ship', label: 'Dock Drop-Ship ($0/u)' },
  { value: 'standard', label: 'Standard Jobsite ($145/u)' },
  { value: 'white_glove', label: 'White-Glove In-Unit ($240/u)' },
];

const REQUEST_TYPE_OPTIONS = [
  { value: 'SPA', label: 'SPA · Special Pricing & Price Lock' },
  { value: 'EOL', label: 'EOL · Discontinued Model Substitute' },
  { value: 'TECH', label: 'TECH · 208V / ADA / BABA Sign-Off' },
  { value: 'COI', label: 'COI · Jobsite Delivery & Insurance' },
  { value: 'DISP', label: 'DISP · Model Suite Display Allowance' },
];

function humanizeEnumFallback(rawVal, defaultLabel = '') {
  const s = String(rawVal || '').trim();
  if (!s) return defaultLabel;
  if (!/^[A-Z0-9_]+$/.test(s)) return s;
  return s
    .replace(/\bBSR\b/g, 'LG')
    .split('_')
    .filter(Boolean)
    .map((part) => (part === 'LG' || part === 'SF' ? part : part.charAt(0) + part.slice(1).toLowerCase()))
    .join(' ');
}

function formatProjectStatus(rawStatus) {
  const s = String(rawStatus || '').toUpperCase();
  if (s === 'DRAFT') return 'Draft';
  if (s === 'PENDING_BSR') return 'Pending LG Review';
  if (s === 'BSR_CONFIRMED') return 'LG Confirmed';
  if (s === 'PRICE_LOCK_EXPIRED') return 'Price Lock Expired';
  return humanizeEnumFallback(rawStatus, 'Draft');
}

function formatPricingStatus(rawStatus) {
  const s = String(rawStatus || '').toUpperCase();
  if (s === 'REFERENCE_ESTIMATE') return 'Reference Estimate';
  if (s === 'BSR_CONFIRMED') return 'LG Confirmed';
  if (s === 'PRICE_LOCK_EXPIRED') return 'Price Lock Expired';
  return humanizeEnumFallback(rawStatus, 'Reference Estimate');
}

function formatSyncStatus(rawSync) {
  const s = String(rawSync || '').toUpperCase();
  if (s === 'PENDING_SF') return 'Queued for Salesforce';
  if (s === 'RECONCILE_NEEDED') return 'Updating Salesforce';
  if (s === 'SYNCED') return 'Synced with Salesforce';
  return humanizeEnumFallback(rawSync, '');
}

function formatRequestDecision(rawStatus) {
  const s = String(rawStatus || '').toUpperCase();
  if (s === 'OPEN') return 'Open';
  if (s === 'IN_REVIEW') return 'In Review';
  if (s === 'CONFIRMED') return 'Confirmed';
  if (s === 'COUNTER_OFFERED') return 'Counter-Offered';
  if (s === 'DECLINED') return 'Declined';
  return humanizeEnumFallback(rawStatus, '');
}

function formatBrandTier(rawTier) {
  const s = String(rawTier || '').toUpperCase();
  if (s === 'STUDIO') return 'LG Studio';
  if (s === 'SIGNATURE') return 'LG Signature';
  if (s === 'CORE') return 'LG Core';
  return humanizeEnumFallback(rawTier, 'LG Core');
}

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
  const trimmed = String(htmlText || '');
  const docHtml = /^<!doctype/i.test(trimmed.trimStart())
    ? trimmed
    : `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${escapeHtml(filename)}</title></head><body style="margin:0;padding:24px;background:#F6F5F2;">${trimmed}</body></html>`;
  const blob = new Blob([docHtml], { type: 'text/html;charset=utf-8' });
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
  rootEl = null,
  headerEl = null,
  paneEl = null,
  canvasStageEl = null,
  streamBannerEl = null,
  transport,
  portalRole = 'buyer',
  hostMode = 'web',
  onStatus = () => {},
  onAskCopilot = () => {},
  getTier1PromoteIntent = () => null,
  initialNav = null,
  onNavigate = () => {},
  getHistoryState = () => ({ canBack: false, canForward: false, backLabel: '', forwardLabel: '' }),
  onHistoryBack = () => {},
  onHistoryForward = () => {},
} = {}) {
  const normalizedHostMode = hostMode === 'salesforce' ? 'salesforce' : 'web';
  const resolvedHeaderEl = headerEl || rootEl?.querySelector?.('[data-uc7-partner-header]') || null;
  const resolvedPaneEl = paneEl || rootEl?.querySelector?.('[data-uc7-partner-pane]') || null;
  const resolvedCanvasStageEl = canvasStageEl || rootEl?.querySelector?.('[data-uc7-canvas-stage]') || null;
  const resolvedStreamBannerEl = streamBannerEl || rootEl?.querySelector?.('[data-uc7-stream-banner]') || null;

  let active = false;
  let destroyed = false;
  let demoPersonaKey = '';
  let activeTab = 'my_desk';
  let meData = null;
  let projects = [];
  let activeProject = null;
  let activeSubmittalAudit = null;
  let requests = [];
  let eolLookupResult = null;
  let expandedRelSku = '';
  let lastForkNotice = '';
  let markupPct = 12;
  let lastViewBeforeA2ui = 'my_desk';
  let simOpenRequestId = '';
  let selectedTierPreview = '';
  let preselectRequestType = '';
  let preselectRequestSummary = '';
  let actionInFlight = false;
  let loadingCount = 0;
  let loadingMessage = '';
  let headerAbort = null;
  let paneAbort = null;

  const apiClient = transport
    ? createPartnerApiClient({
        transport,
        portalRole,
        getDemoPersonaKey: () => demoPersonaKey,
      })
    : null;

  function makeSignal(prevAbort) {
    if (prevAbort && typeof prevAbort.abort === 'function') {
      prevAbort.abort();
    }
    if (typeof AbortController === 'function') {
      return new AbortController();
    }
    return { signal: undefined, abort() {} };
  }

  function renderLoadingOverlay() {
    if (destroyed) return;
    resolvedHeaderEl?.classList?.toggle('is-loading', loadingCount > 0);
    if (!resolvedPaneEl || typeof resolvedPaneEl.querySelector !== 'function' || typeof document === 'undefined') return;
    const existing = resolvedPaneEl.querySelector('.uc7-pp-loading-overlay');
    if (loadingCount <= 0) {
      existing?.remove();
      return;
    }
    if (existing) {
      const lbl = existing.querySelector('[data-uc7-loading-label]');
      if (lbl) lbl.textContent = loadingMessage || 'Syncing workspace...';
      return;
    }
    const overlay = document.createElement('div');
    overlay.className = 'uc7-pp-loading-overlay';
    overlay.innerHTML = `<div class="uc7-pp-loading-pill" role="status" aria-live="polite"><span class="uc7-pp-spinner" aria-hidden="true"></span><span data-uc7-loading-label>${escapeHtml(loadingMessage || 'Syncing workspace...')}</span></div>`;
    if (typeof resolvedPaneEl.prepend === 'function') {
      resolvedPaneEl.prepend(overlay);
    }
  }

  async function withLoading(message, fn) {
    if (destroyed) return undefined;
    loadingCount += 1;
    loadingMessage = message || 'Syncing workspace...';
    renderLoadingOverlay();
    try {
      return await fn();
    } finally {
      loadingCount = Math.max(0, loadingCount - 1);
      if (loadingCount === 0) loadingMessage = '';
      renderLoadingOverlay();
    }
  }

  function showStaticPane(show) {
    if (resolvedPaneEl) resolvedPaneEl.hidden = !show;
    if (resolvedCanvasStageEl) resolvedCanvasStageEl.hidden = Boolean(show);
    if (resolvedStreamBannerEl) resolvedStreamBannerEl.hidden = Boolean(show);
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
      host_mode: normalizedHostMode,
    };
  }

  async function refreshRequestsOnly() {
    if (!apiClient || !active || destroyed) return;
    const reqRes = await apiClient.listRequests();
    if (destroyed || !active) return;
    requests = Array.isArray(reqRes?.requests) ? reqRes.requests : [];
    if (activeProject?.project_id) {
      activeProject = await apiClient.getProject(activeProject.project_id);
    }
    if (destroyed || !active) return;
    renderHeader();
    if (activeTab !== 'a2ui_canvas') renderPane();
  }

  async function loadAll({ preserveProjectId = true } = {}) {
    if (!apiClient || destroyed) return;
    const [meRes, projRes, reqRes] = await Promise.all([
      apiClient.getMe(),
      apiClient.listProjects(),
      apiClient.listRequests(),
    ]);
    if (destroyed || !active) return;
    meData = meRes;
    projects = Array.isArray(projRes?.projects) ? projRes.projects : [];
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
    if (destroyed || !active) return;
    renderHeader();
    if (activeTab === 'submittals' && activeProject?.project_id) {
      activeSubmittalAudit = await apiClient.getSubmittalAudit(activeProject.project_id);
    }
    if (destroyed || !active) return;
    if (activeTab === 'a2ui_canvas') {
      showStaticPane(false);
    } else {
      showStaticPane(true);
      renderPane();
    }
  }

  function renderHeader() {
    if (!resolvedHeaderEl) return;
    if (destroyed || !active || !meData) {
      headerAbort?.abort();
      resolvedHeaderEl.hidden = true;
      resolvedHeaderEl.replaceChildren();
      return;
    }
    headerAbort = makeSignal(headerAbort);
    const sigOpts = headerAbort.signal ? { signal: headerAbort.signal } : undefined;
    resolvedHeaderEl.hidden = false;
    const acct = meData.partnerAccount || {};
    const personas = Array.isArray(meData.availablePersonas) ? meData.availablePersonas : [];
    const tier1Intent = typeof getTier1PromoteIntent === 'function' ? getTier1PromoteIntent() : null;
    const taxBadge = acct.resale_cert_verified ? 'Resale Cert · Tax $0' : 'Est. Tax 8.25%';
    const hist = typeof getHistoryState === 'function'
      ? (getHistoryState() || { canBack: false, canForward: false, backLabel: '', forwardLabel: '' })
      : { canBack: false, canForward: false, backLabel: '', forwardLabel: '' };

    resolvedHeaderEl.innerHTML = `
      <div class="uc7-ph-row1">
        <div class="uc7-ph-identity">
          <span class="uc7-ph-company">${escapeHtml(acct.company_name || 'Partner Account')}</span>
          <span class="uc7-ph-chip">${escapeHtml(acct.partner_type || 'Multi-Family Builder')}</span>
          <span class="uc7-ph-chip is-muted">${escapeHtml(taxBadge)}</span>
          <span class="uc7-ph-bsr">Sales Rep: <strong>${escapeHtml(acct.assigned_bsr_name || 'LG Sales Rep')}</strong></span>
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
          ${activeTab === 'a2ui_canvas' && tier1Intent?.selected_skus?.length ? `<button type="button" class="uc7-ph-btn is-accent" data-uc7-ph="promote" ${actionInFlight ? 'disabled' : ''}>Save Tier 1 (${tier1Intent.selected_skus.length} SKUs) → Project</button>` : ''}
          ${meData.demoPersonaSwitchAllowed ? `<button type="button" class="uc7-ph-btn" data-uc7-ph="reset_demo" title="Reset partner demo workspace projects to initial seed data">Demo Reset</button>` : ''}
        </div>
      </div>
      <div class="uc7-ph-row2">
        <div class="uc7-ph-row2-left">
          <div class="uc7-ph-nav-group" role="group" aria-label="Workspace History">
            <button type="button" class="uc7-ph-nav-btn" data-uc7-ph="hist_back" ${hist.canBack ? '' : 'disabled'} title="${escapeHtml(hist.backLabel ? `Back to ${hist.backLabel}` : 'No previous view')}" aria-label="Back">←</button>
            <button type="button" class="uc7-ph-nav-btn" data-uc7-ph="hist_fwd" ${hist.canForward ? '' : 'disabled'} title="${escapeHtml(hist.forwardLabel ? `Forward to ${hist.forwardLabel}` : 'No next view')}" aria-label="Forward">→</button>
          </div>
          <nav class="uc7-ph-tabs" role="tablist" aria-label="Partner Portal Sections">
            ${PARTNER_TABS.map((t) => `
              <button type="button" role="tab" aria-selected="${activeTab === t.id ? 'true' : 'false'}"
                class="uc7-ph-tab ${activeTab === t.id ? 'is-active' : ''}" data-uc7-tab-btn="${t.id}">
                ${escapeHtml(t.label)}
                ${t.id === 'bsr_requests' ? `<span class="uc7-ph-count">${Number(meData.counts?.openRequests || 0)}</span>` : ''}
              </button>
            `).join('')}
          </nav>
        </div>
        <div class="uc7-ph-right-meta">
          ${activeProject ? `<span class="uc7-ph-proj-pill" title="${escapeHtml(activeProject.project_name)}">${escapeHtml(activeProject.project_id)} · ${escapeHtml(formatProjectStatus(activeProject.effective_status || activeProject.status))}</span>` : ''}
          <button type="button" class="uc7-ph-btn" data-uc7-ph="refresh" title="Refresh partner workspace">↻ Sync</button>
        </div>
      </div>
    `;

    resolvedHeaderEl.querySelector('[data-uc7-ph="hist_back"]')?.addEventListener('click', () => {
      onHistoryBack();
    }, sigOpts);

    resolvedHeaderEl.querySelector('[data-uc7-ph="hist_fwd"]')?.addEventListener('click', () => {
      onHistoryForward();
    }, sigOpts);

    resolvedHeaderEl.querySelector('[data-uc7-ph="persona"]')?.addEventListener('change', async (e) => {
      demoPersonaKey = e.target.value || '';
      activeProject = null;
      await withLoading('Switching partner persona...', () => loadAll({ preserveProjectId: false }));
      emitNav({ replace: false });
      onStatus(`Switched partner persona to ${meData?.partnerAccount?.company_name || demoPersonaKey}.`);
    }, sigOpts);

    resolvedHeaderEl.querySelector('[data-uc7-ph="reset_demo"]')?.addEventListener('click', async () => {
      await withLoading('Resetting demo workspace projects...', async () => {
        await apiClient.resetDemo();
        activeProject = null;
        await loadAll({ preserveProjectId: false });
      });
      onStatus('Demo workspace projects reset to initial state.');
    }, sigOpts);

    resolvedHeaderEl.querySelector('[data-uc7-ph="promote"]')?.addEventListener('click', async (ev) => {
      if (actionInFlight) return;
      const intent = getTier1PromoteIntent();
      if (!intent) return;
      actionInFlight = true;
      ev.currentTarget.disabled = true;
      try {
        await promoteFromTier1(intent);
      } finally {
        actionInFlight = false;
        renderHeader();
      }
    }, sigOpts);

    resolvedHeaderEl.querySelector('[data-uc7-ph="refresh"]')?.addEventListener('click', async () => {
      await withLoading('Synchronizing partner workspace...', () => loadAll({ preserveProjectId: true }));
      onStatus('Synchronized partner workspace.');
    }, sigOpts);

    resolvedHeaderEl.querySelectorAll('[data-uc7-tab-btn]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.uc7TabBtn), sigOpts);
    });
  }

  function getNavSnapshot() {
    const tabMeta = PARTNER_TABS.find((t) => t.id === activeTab);
    const projLabel = activeTab === 'projects_bom' || activeTab === 'submittals'
      ? (activeProject?.project_id ? ` · ${activeProject.project_id}` : '')
      : '';
    return {
      tab: activeTab,
      projectId: activeProject?.project_id || '',
      personaKey: demoPersonaKey || meData?.partnerAccount?.demo_persona_key || '',
      label: `${tabMeta?.label || activeTab}${projLabel}`,
    };
  }

  function emitNav({ replace = false } = {}) {
    if (destroyed || !active) return;
    onNavigate(getNavSnapshot(), { replace });
    renderHeader();
  }

  async function switchTab(tabId, { fromHistory = false } = {}) {
    if (destroyed || !PARTNER_TABS.some((t) => t.id === tabId)) return;
    if (tabId !== 'a2ui_canvas') lastViewBeforeA2ui = tabId;
    activeTab = tabId;
    if (!fromHistory) {
      onNavigate(getNavSnapshot(), { replace: false });
    }
    renderHeader();
    if (tabId === 'a2ui_canvas') {
      showStaticPane(false);
    } else {
      showStaticPane(true);
      if (tabId === 'submittals' && activeProject?.project_id && !activeSubmittalAudit && apiClient) {
        await withLoading('Running Submittal Gap Audit...', async () => {
          activeSubmittalAudit = await apiClient.getSubmittalAudit(activeProject.project_id);
        });
      } else if (tabId === 'bsr_requests' && apiClient && active) {
        await withLoading('Refreshing Sales Rep timeline...', () => refreshRequestsOnly());
        return;
      }
      if (!destroyed && active) renderPane();
    }
  }

  function renderPane() {
    if (destroyed || !resolvedPaneEl || !active || activeTab === 'a2ui_canvas') return;
    paneAbort = makeSignal(paneAbort);
    const sigOpts = paneAbort.signal ? { signal: paneAbort.signal } : undefined;
    if (activeTab === 'my_desk') renderMyDesk(sigOpts);
    else if (activeTab === 'projects_bom') renderProjectsBom(sigOpts);
    else if (activeTab === 'submittals') renderSubmittals(sigOpts);
    else if (activeTab === 'bsr_requests') renderBsrRequests(sigOpts);
    renderLoadingOverlay();
  }

  function renderMyDesk(sigOpts) {
    const acct = meData?.partnerAccount || {};
    const draftCount = projects.filter((p) => (p.effective_status || p.status) === 'DRAFT').length;
    const pendCount = projects.filter((p) => (p.effective_status || p.status) === 'PENDING_BSR').length;
    const confCount = projects.filter((p) => (p.effective_status || p.status) === 'BSR_CONFIRMED').length;
    const expCount = projects.filter((p) => (p.effective_status || p.status) === 'PRICE_LOCK_EXPIRED').length;

    resolvedPaneEl.innerHTML = `
      <div class="uc7-pp-wrap">
        <div class="uc7-pp-hero">
          <div>
            <h2>${escapeHtml(acct.company_name || 'Partner Command Center')}</h2>
            <p>${escapeHtml(acct.partner_type || '')} · Reference Band: <strong>${escapeHtml(acct.reference_discount_band || '')}</strong> · Assigned Sales Rep: ${escapeHtml(acct.assigned_bsr_name || '')}</p>
          </div>
          <div class="uc7-pp-kpis">
            <span class="uc7-pp-kpi"><strong>${draftCount}</strong> Draft</span>
            <span class="uc7-pp-kpi is-warn"><strong>${pendCount}</strong> Pending LG Review</span>
            <span class="uc7-pp-kpi is-ok"><strong>${confCount}</strong> LG Confirmed</span>
            ${expCount ? `<span class="uc7-pp-kpi is-err"><strong>${expCount}</strong> Expired</span>` : ''}
          </div>
        </div>

        <div class="uc7-pp-grid">
          ${projects.length ? projects.map((p) => {
            const rev = p.active_revision || {};
            const st = p.effective_status || p.status;
            const total = rev.confirmed_total_usd ?? rev.reference_total_usd ?? 0;
            return `
              <div class="uc7-pp-card" data-uc7-open-proj="${escapeHtml(p.project_id)}">
                <div class="uc7-pp-card-top">
                  <span class="uc7-pp-code">${escapeHtml(p.project_id)}</span>
                  <span class="uc7-pp-status st-${escapeHtml(st.toLowerCase())}">${escapeHtml(formatProjectStatus(st))}</span>
                </div>
                <h3>${escapeHtml(p.project_name)}</h3>
                <div class="uc7-pp-meta">ZIP ${escapeHtml(p.jobsite_zip)} · ${escapeHtml(p.construction_phase)} · Rev ${Number(rev.revision_no || 1)}</div>
                <div class="uc7-pp-price">$${Number(total).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD</div>
                <div class="uc7-pp-badge">${escapeHtml(rev.pricing_badge || 'Reference Budget Estimate')}</div>
              </div>
            `;
          }).join('') : `
            <div class="uc7-pp-box">
              <strong>No saved projects yet</strong>
              <p class="uc7-pp-meta">Explore LG commercial models in A2UI Workspace, then click Save Tier 1 → Project.</p>
              <button type="button" class="uc7-ph-btn is-accent" data-uc7-md="go_a2ui" style="margin-top:10px;">Explore Products in A2UI Workspace →</button>
            </div>
          `}
        </div>
      </div>
    `;

    resolvedPaneEl.querySelector('[data-uc7-md="go_a2ui"]')?.addEventListener('click', () => switchTab('a2ui_canvas'), sigOpts);

    resolvedPaneEl.querySelectorAll('[data-uc7-open-proj]').forEach((card) => {
      card.addEventListener('click', async () => {
        await withLoading('Loading project BOM...', async () => {
          activeProject = await apiClient.getProject(card.dataset.uc7OpenProj);
          activeSubmittalAudit = null;
          await switchTab('projects_bom');
        });
      }, sigOpts);
    });
  }

  function renderProjectsBom(sigOpts) {
    if (!activeProject) {
      resolvedPaneEl.innerHTML = `<div class="uc7-pp-wrap"><p>No project selected.</p></div>`;
      return;
    }
    const p = activeProject;
    const rev = p.active_revision || {};
    const acct = meData?.partnerAccount || {};
    const lines = Array.isArray(rev.line_items) ? rev.line_items : [];
    const selectedOem = Array.isArray(rev.selected_oem_accessories) ? rev.selected_oem_accessories : [];
    const selectedOemMap = new Map(selectedOem.map((o) => [String(o.sku || '').toUpperCase(), o]));
    const compatOem = p.compatible_oem_accessories || {};
    const pricedOemCompat = Array.isArray(compatOem.priced_oem_accessories) ? compatOem.priced_oem_accessories : [];
    const tbdOemCompat = Array.isArray(compatOem.tbd_oem_accessories) ? compatOem.tbd_oem_accessories : [];
    const accessories = Array.isArray(rev.accessories) ? rev.accessories : [];
    const breakdown = rev.pricing_breakdown && typeof rev.pricing_breakdown === 'object' ? rev.pricing_breakdown : {};
    const tierPreviews = p.tier_upgrade_previews && typeof p.tier_upgrade_previews === 'object' ? p.tier_upgrade_previews : {};
    const activeTierPreview = selectedTierPreview && tierPreviews[selectedTierPreview] ? tierPreviews[selectedTierPreview] : null;
    const isDistributor = acct.partner_type === 'Contract Distributor';
    const bomRelations = p.bom_relations || {};
    const discMap = new Map((Array.isArray(p.discontinued_skus) ? p.discontinued_skus : []).map((d) => [String(d.sku || '').toUpperCase(), d]));
    const logi = p.logistics_summary || {};
    const warrReb = p.warranty_rebate_summary || {};
    const activeRelSku = expandedRelSku && lines.some((l) => String(l.sku || '').toUpperCase() === expandedRelSku)
      ? expandedRelSku
      : '';
    const activeRel = activeRelSku ? (bomRelations[activeRelSku] || {}) : null;

    resolvedPaneEl.innerHTML = `
      <div class="uc7-pp-wrap">
        <div class="uc7-pp-section-head">
          <div>
            <div class="uc7-pp-meta">${escapeHtml(p.project_id)} · Rev ${Number(rev.revision_no || 1)} ${rev.is_frozen ? '(Frozen Snapshot)' : '(Mutable Draft)'}</div>
            <h2>${escapeHtml(p.project_name)}</h2>
          </div>
          <div class="uc7-pp-actions">
            ${p.sf_opportunity_url ? `<a class="uc7-pp-sf-link" href="${escapeHtml(p.sf_opportunity_url)}" target="_blank" rel="noopener noreferrer">Opportunity ↗</a>` : ''}
            <span class="uc7-pp-status st-${escapeHtml((p.effective_status || p.status).toLowerCase())}">${escapeHtml(rev.pricing_badge || formatProjectStatus(p.status))}</span>
            <button type="button" class="uc7-ph-btn" data-uc7-pb="go_submittal">Submittal Gap Audit</button>
            <button type="button" class="uc7-ph-btn is-accent" data-uc7-pb="go_bsr">Request Sales Rep Review</button>
          </div>
        </div>

        ${lastForkNotice ? `<div class="uc7-pp-fork-banner"><span>${escapeHtml(lastForkNotice)}</span><button type="button" class="uc7-ph-btn" data-uc7-pb="dismiss_fork">Dismiss</button></div>` : ''}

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

        ${Object.keys(tierPreviews).length ? `
          <div class="uc7-pp-box">
            <div class="uc7-pp-section-head">
              <div>
                <strong>Good / Better / Best Lineup Upgrade</strong>
                <div class="uc7-pp-meta">Cutout-safe &amp; ADA-preserving step-up preview across LG Core, LG Studio, and LG Signature</div>
              </div>
              <div class="uc7-pp-tier-bar">
                ${[
                  { id: 'CORE', label: 'Good · LG Core' },
                  { id: 'STUDIO', label: 'Better · LG Studio' },
                  { id: 'SIGNATURE', label: 'Best · LG Signature' },
                ].map((t) => `
                  <button type="button" class="uc7-ph-btn ${selectedTierPreview === t.id ? 'is-accent' : ''}" data-uc7-tier-preview="${t.id}">
                    ${escapeHtml(t.label)}
                  </button>
                `).join('')}
              </div>
            </div>
            ${activeTierPreview ? `
              <div class="uc7-pp-tier-preview">
                <div class="uc7-pp-section-head">
                  <span><strong>${escapeHtml(activeTierPreview.tier_label || selectedTierPreview)}</strong> · ${Number(activeTierPreview.upgraded_count || 0)} Upgraded · ${Number(activeTierPreview.gap_count || 0)} Unchanged (${Number(activeTierPreview.estimated_delta_usd || 0) >= 0 ? '+' : '-'}$${Math.abs(Number(activeTierPreview.estimated_delta_usd || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })})</span>
                  <div class="uc7-pp-inline">
                    <button type="button" class="uc7-ph-btn is-accent" data-uc7-tier-apply="${escapeHtml(selectedTierPreview)}" ${(activeTierPreview.upgraded_count || 0) > 0 ? '' : 'disabled'}>Apply ${escapeHtml(formatBrandTier(selectedTierPreview))} Tier to BOM</button>
                    <button type="button" class="uc7-ph-btn" data-uc7-tier-preview="">Close</button>
                  </div>
                </div>
                <div class="uc7-pp-tier-slots">
                  ${(activeTierPreview.slots || []).map((sl) => `
                    <div class="uc7-pp-tier-slot ${sl.status === 'GAP_KEPT_BEST_AVAILABLE' ? 'is-gap' : ''}">
                      <span><code>${escapeHtml(sl.source_sku)}</code> → <code>${escapeHtml(sl.candidate_sku)}</code> (${escapeHtml(formatBrandTier(sl.candidate_tier))})</span>
                      <span class="uc7-pp-meta">${escapeHtml(sl.note || '')}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        ` : ''}

        <div class="uc7-pp-box">
          <strong>Verified LG Appliances</strong>
          <table class="uc7-pp-table">
            <thead><tr><th>SKU</th><th>Model</th><th>Width</th><th>Qty</th><th>Unit List</th><th>Actions</th></tr></thead>
            <tbody>
              ${lines.map((it) => {
                const skuUp = String(it.sku || '').toUpperCase();
                const rel = bomRelations[skuUp] || {};
                const disc = discMap.get(skuUp) || (rel.lifecycle && String(rel.lifecycle.status || 'Active').toLowerCase() !== 'active' ? rel.lifecycle : null);
                const discLabel = disc ? (disc.discontinued_at ? `Discontinued (${disc.discontinued_at})` : 'Discontinued') : '';
                const bTier = String(it.brand_tier || '').toUpperCase();
                const tierChip = bTier === 'STUDIO' ? 'LG Studio' : (bTier === 'SIGNATURE' ? 'LG Signature' : '');
                const hasOpts = Boolean((rel.official_packages || []).length || (rel.variant_swaps || []).length || (rel.color_swaps || []).length);
                return `
                  <tr>
                    <td>
                      <code>${escapeHtml(it.sku)}</code>
                      ${tierChip ? `<div class="uc7-pp-tier-chip">${escapeHtml(tierChip)} · 0% Auto-Disc</div>` : ''}
                      ${discLabel ? `<div class="uc7-pp-disc-badge">${escapeHtml(discLabel)}</div>` : ''}
                    </td>
                    <td>${escapeHtml(it.name || '')}</td>
                    <td>${it.width_in ? `${it.width_in}"` : 'N/A'}</td>
                    <td>${Number(it.qty || 1)}</td>
                    <td>$${Number(it.unit_msrp_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                    <td>
                      <div class="uc7-pp-row-acts">
                        ${hasOpts ? `<button type="button" class="uc7-ph-btn" data-uc7-rel-toggle="${escapeHtml(skuUp)}">${activeRelSku === skuUp ? 'Hide Suite/Swap' : 'Suite / Swap'}</button>` : ''}
                        <button type="button" class="uc7-ph-btn" data-uc7-eol="${escapeHtml(it.sku)}">EOL Subs ≤${it.width_in || ''}"</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
          ${activeRel ? `
            <div class="uc7-pp-rel-drawer">
              <div class="uc7-pp-section-head">
                <strong>Suite Packages &amp; Sibling Swaps · ${escapeHtml(activeRelSku)}</strong>
                <button type="button" class="uc7-ph-btn" data-uc7-rel-toggle="${escapeHtml(activeRelSku)}">Close</button>
              </div>
              ${(activeRel.official_packages || []).length ? `
                <div class="uc7-pp-rel-group">
                  <div class="uc7-pp-meta"><strong>Official LG Kitchen / Laundry Packages</strong></div>
                  ${activeRel.official_packages.map((pkg, idx) => `
                    <div class="uc7-pp-rel-item">
                      <span><strong>${escapeHtml(pkg.name)}</strong>: ${(pkg.items || []).map((pi) => `<code>${escapeHtml(pi.sku)}</code>${pi.actionable ? '' : ' (Inactive/Unavailable)'}`).join(' · ')}</span>
                      <button type="button" class="uc7-ph-btn ${pkg.actionable ? 'is-accent' : ''}" data-uc7-pkg-add="${idx}" ${pkg.actionable ? '' : 'disabled'}>${pkg.actionable ? `Add ${pkg.actionable_skus.length} SKUs to BOM` : 'Unavailable'}</button>
                    </div>
                  `).join('')}
                </div>
              ` : ''}
              ${(activeRel.variant_swaps || []).length || (activeRel.color_swaps || []).length ? `
                <div class="uc7-pp-rel-group">
                  <div class="uc7-pp-meta"><strong>Sibling Fuel / Depth / Finish Variants</strong></div>
                  <div class="uc7-pp-inline" style="margin-top:4px;">
                    ${[...(activeRel.variant_swaps || []), ...(activeRel.color_swaps || [])].map((sw) => `
                      <button type="button" class="uc7-ph-btn" data-uc7-var-swap="${escapeHtml(sw.sku)}" ${sw.actionable ? '' : 'disabled'}>
                        ${escapeHtml(sw.sku)} · ${escapeHtml(sw.relation_value || sw.color || sw.relation_kind || 'Variant')}${sw.actionable ? (sw.unit_msrp_usd ? ` ($${Number(sw.unit_msrp_usd).toLocaleString('en-US')})` : '') : ' (Unavailable)'}
                      </button>
                    `).join('')}
                  </div>
                </div>
              ` : ''}
            </div>
          ` : ''}
          ${eolLookupResult ? `
            <div class="uc7-pp-eol">
              <div class="uc7-pp-section-head">
                <strong>EOL Substitutes for ${escapeHtml(eolLookupResult.target_sku || '')} (Cutout ≤ ${eolLookupResult.constraints?.max_width_in ?? 'N/A'}")</strong>
                <button type="button" class="uc7-ph-btn" data-uc7-eol-close>Close</button>
              </div>
              ${eolLookupResult.successor_fallback ? `
                <div class="uc7-pp-eol-fallback">
                  <div>
                    <strong>Official LG Successor Ref: <code>${escapeHtml(eolLookupResult.successor_fallback.successor_sku || '')}</code></strong>
                    <div class="uc7-pp-meta">${escapeHtml(eolLookupResult.successor_fallback.message || '')}</div>
                  </div>
                  <button type="button" class="uc7-ph-btn is-accent" data-uc7-eol-escalate="${escapeHtml(eolLookupResult.target_sku || '')}" data-uc7-eol-succ="${escapeHtml(eolLookupResult.successor_fallback.successor_sku || '')}">Request [UC7-EOL] Verification</button>
                </div>
              ` : ''}
              ${(eolLookupResult.candidates || []).length
                ? eolLookupResult.candidates.map((c) => `
                  <div class="uc7-pp-eol-card">
                    <div>
                      <span class="uc7-pp-eol-badge ${c.match_tier === 'OFFICIAL_SUCCESSOR' ? 'is-official' : 'is-spec'}">${escapeHtml(c.match_badge || 'Spec-Matched Alternative')}</span>
                      <code>${escapeHtml(c.sku)}</code> · ${escapeHtml(c.name || '')} (${c.width_in ?? 'N/A'}"W · ${c.deltas?.price_delta_usd != null ? `${c.deltas.price_delta_usd >= 0 ? '+' : ''}$${c.deltas.price_delta_usd}` : `$${Number(c.unit_msrp_usd || 0).toLocaleString('en-US')}`})
                      ${c.verify_cutout_warning ? `<span class="uc7-pp-eol-warn">Verify Cutout / Spec Delta: ${escapeHtml((c.warning_reasons || []).join(' · '))}</span>` : ''}
                    </div>
                    <button type="button" class="uc7-ph-btn" data-uc7-eol-swap="${escapeHtml(c.sku)}" data-uc7-eol-target="${escapeHtml(eolLookupResult.target_sku || '')}">Swap in BOM</button>
                  </div>
                `).join('')
                : '<div class="uc7-pp-meta">No active candidates within strict cutout width.</div>'}
            </div>
          ` : ''}
        </div>

        <div class="uc7-pp-box">
          <strong>2-Layer Installation Kits &amp; LG OEM Accessories</strong>
          ${pricedOemCompat.length ? `
            <div class="uc7-pp-oem-section">
              <div class="uc7-pp-section-head">
                <span class="uc7-pp-meta"><strong>Layer 1 · Verified LG OEM Accessories (Opt-In · List Price, 0% Auto-Discount)</strong></span>
                <button type="button" class="uc7-ph-btn is-accent" data-uc7-pb="apply_oem">Apply OEM Accessories</button>
              </div>
              ${pricedOemCompat.map((acc) => {
                const su = String(acc.sku || '').toUpperCase();
                const sel = selectedOemMap.get(su);
                const checked = Boolean(sel);
                const qtyVal = Number(sel?.qty ?? acc.suggested_qty ?? 1);
                return `
                  <label class="uc7-pp-oem-row" data-uc7-oem-row="${escapeHtml(su)}">
                    <span class="uc7-pp-inline">
                      <input type="checkbox" data-uc7-oem-chk="${escapeHtml(su)}" ${checked ? 'checked' : ''} />
                      <code>${escapeHtml(su)}</code>
                      <span>${escapeHtml(acc.name)}</span>
                      <span class="uc7-pp-meta">(for ${escapeHtml((acc.linked_appliances || []).join(', '))})</span>
                    </span>
                    <span class="uc7-pp-inline">
                      <span class="uc7-pp-meta">Qty</span>
                      <input type="number" min="1" max="2000" value="${qtyVal}" data-uc7-oem-qty="${escapeHtml(su)}" style="width:58px;" />
                      <strong>$${Number(acc.unit_msrp_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ea</strong>
                    </span>
                  </label>
                `;
              }).join('')}
            </div>
          ` : ''}
          <div class="uc7-pp-meta" style="margin-top:${pricedOemCompat.length ? '8px' : '4px'};"><strong>Layer 2 · Jobsite Connection Hardware ($0 / TBD — LG Sales Rep Quote Required)</strong></div>
          ${[...accessories, ...tbdOemCompat.filter((t) => !accessories.some((a) => a.accessory_code === t.accessory_code))].map((a) => `
            <div class="uc7-pp-acc-row">
              <span>${escapeHtml(a.name)} (Qty ${Number(a.qty || 1)})</span>
              <span class="uc7-pp-tbd">${escapeHtml(a.price_label || '$0 / TBD (LG Sales Rep Quote Required)')}</span>
            </div>
          `).join('')}
        </div>

        <div class="uc7-pp-split">
          <div class="uc7-pp-box">
            <strong>Logistics &amp; Freight Summary</strong>
            <div class="uc7-pp-meta" style="margin-top:6px;">Weight: <strong>${Number(logi.total_shipping_weight_lbs || 0).toLocaleString('en-US', { maximumFractionDigits: 1 })} lbs</strong> · Volume: <strong>${Number(logi.total_cubic_feet || 0).toLocaleString('en-US', { maximumFractionDigits: 1 })} ft³</strong> · Dim Weight: <strong>${Number(logi.total_dim_weight_lbs || 0).toLocaleString('en-US', { maximumFractionDigits: 1 })} lbs</strong> · Boxes: <strong>${Number(logi.total_boxes || 0)}</strong></div>
            <div class="uc7-pp-meta">Max Pass-Through Carton: <strong>${escapeHtml(logi.max_pass_through?.label || 'N/A')}</strong></div>
            <div class="uc7-pp-meta">Coverage: ${Number(logi.coverage_count || 0)}/${Number(logi.total_appliance_skus || 0)} appliance SKUs${(logi.missing_skus || []).length ? ` (Missing: ${escapeHtml(logi.missing_skus.join(', '))})` : ''}</div>
          </div>
          <div class="uc7-pp-box">
            <strong>Warranty &amp; 2026 Promotion Summary</strong>
            ${(warrReb.warranties || []).slice(0, 4).map((w) => `<div class="uc7-pp-meta"><code>${escapeHtml(w.sku)}</code>: ${escapeHtml(w.summary || '')}</div>`).join('')}
            ${warrReb.rebate_program ? `
              <div class="uc7-pp-meta" style="margin-top:6px;">
                <strong>2026 Promotion:</strong> ${escapeHtml(warrReb.rebate_program.name)} · <strong>${Number(warrReb.rebate_eligible_units || 0)}</strong> eligible units (through ${escapeHtml(warrReb.rebate_program.end_date || '12/31/2026')})
                ${warrReb.rebate_program.url ? `· <a href="${escapeHtml(warrReb.rebate_program.url)}" target="_blank" rel="noopener noreferrer">Official PDF ↗</a>` : ''}
              </div>
            ` : '<div class="uc7-pp-meta">No active manufacturer promotion matched on current BOM SKUs.</div>'}
          </div>
        </div>

        <div class="uc7-pp-box">
          <div class="uc7-pp-section-head">
            <div>
              <strong>3-Way Quote Summary &amp; ${isDistributor ? 'Distributor Dual Proposal Export' : 'Proposal Export'}</strong>
              <div class="uc7-pp-breakdown">
                <span>Core Appliances: <strong>$${Number(breakdown.core_appliances_subtotal_usd ?? rev.reference_subtotal_usd ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></span>
                ${Number(breakdown.premium_appliances_subtotal_usd || 0) > 0 ? `<span>LG Studio / Signature (0% Auto-Discount · SPA Req.): <strong>$${Number(breakdown.premium_appliances_subtotal_usd).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></span>` : ''}
                ${Number(breakdown.oem_accessories_subtotal_usd || 0) > 0 ? `<span>OEM Accessories (List): <strong>$${Number(breakdown.oem_accessories_subtotal_usd).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></span>` : ''}
                <span>Delivery: <strong>$${Number(breakdown.delivery_fee_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></span>
              </div>
              <div class="uc7-pp-meta">Reference Total: <strong>$${Number(rev.reference_total_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD</strong> · Tax: $${Number(rev.tax_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${rev.confirmed_total_usd != null ? `· LG Confirmed: <strong>$${Number(rev.confirmed_total_usd).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD</strong>` : ''}</div>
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

    resolvedPaneEl.querySelector('[data-uc7-pb="go_submittal"]')?.addEventListener('click', () => switchTab('submittals'), sigOpts);
    resolvedPaneEl.querySelector('[data-uc7-pb="go_bsr"]')?.addEventListener('click', () => switchTab('bsr_requests'), sigOpts);
    resolvedPaneEl.querySelector('[data-uc7-pb="dismiss_fork"]')?.addEventListener('click', () => {
      lastForkNotice = '';
      renderPane();
    }, sigOpts);
    resolvedPaneEl.querySelector('[data-uc7-pb="markup"]')?.addEventListener('change', (e) => {
      markupPct = Math.max(0, Math.min(100, Number(e.target.value || 0)));
    }, sigOpts);
    resolvedPaneEl.querySelector('[data-uc7-pb="fork_rev"]')?.addEventListener('click', async () => {
      const tier = resolvedPaneEl.querySelector('[data-uc7-pb="delivery_tier"]')?.value || rev.delivery_tier;
      await withLoading('Creating new quote revision...', async () => {
        await apiClient.createRevision(p.project_id, { line_items: lines, delivery_tier: tier });
        activeProject = await apiClient.getProject(p.project_id);
        activeSubmittalAudit = null;
        renderHeader();
        renderPane();
      });
      onStatus(`Created immutable-ready Revision ${activeProject.active_revision?.revision_no}.`);
    }, sigOpts);
    resolvedPaneEl.querySelectorAll('[data-uc7-rel-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const skuKey = String(btn.dataset.uc7RelToggle || '').toUpperCase();
        expandedRelSku = expandedRelSku === skuKey ? '' : skuKey;
        renderPane();
      }, sigOpts);
    });
    const collectSelectedOemPayload = () => {
      const chks = resolvedPaneEl.querySelectorAll('[data-uc7-oem-chk]');
      if (!chks.length) return selectedOem.map((o) => ({ sku: o.sku, qty: o.qty }));
      const next = [];
      chks.forEach((chk) => {
        if (!chk.checked) return;
        const su = String(chk.dataset.uc7OemChk || '').toUpperCase();
        const qtyInput = resolvedPaneEl.querySelector(`[data-uc7-oem-qty="${su}"]`);
        const qty = Math.max(1, Number(qtyInput?.value || 1));
        if (su) next.push({ sku: su, qty });
      });
      return next;
    };
    const runBomMutation = async (nextLines, noticeLabel, explicitOem = null) => {
      const tier = resolvedPaneEl.querySelector('[data-uc7-pb="delivery_tier"]')?.value || rev.delivery_tier;
      const oemPayload = explicitOem !== null ? explicitOem : collectSelectedOemPayload();
      await withLoading(noticeLabel, async () => {
        const revRes = await apiClient.createRevision(p.project_id, {
          line_items: nextLines,
          selected_oem_accessories: oemPayload,
          delivery_tier: tier,
          mutation_mode: 'draft_in_place_or_fork',
        });
        if (revRes?.forked_from_frozen) {
          lastForkNotice = `Preserved locked Rev ${revRes.previous_revision_no || rev.revision_no || 1} — Created Draft Rev ${revRes.revision_no} (Reference Estimate).`;
        } else {
          lastForkNotice = '';
        }
        activeProject = await apiClient.getProject(p.project_id);
        projects = projects.map((pr) => (pr.project_id === activeProject.project_id ? activeProject : pr));
        activeSubmittalAudit = null;
        renderHeader();
        renderPane();
      });
      onStatus(lastForkNotice || `Updated Draft Revision ${activeProject.active_revision?.revision_no}.`);
    };
    resolvedPaneEl.querySelectorAll('[data-uc7-tier-preview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = String(btn.dataset.uc7TierPreview || '').toUpperCase();
        selectedTierPreview = selectedTierPreview === t ? '' : t;
        renderPane();
      }, sigOpts);
    });
    resolvedPaneEl.querySelectorAll('[data-uc7-tier-apply]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetTier = String(btn.dataset.uc7TierApply || '').toUpperCase();
        const prev = tierPreviews[targetTier];
        if (!prev || !Array.isArray(prev.proposed_line_items) || !prev.proposed_line_items.length) return;
        selectedTierPreview = '';
        await runBomMutation(prev.proposed_line_items, `Applying ${targetTier} tier upgrade to BOM...`);
      }, sigOpts);
    });
    resolvedPaneEl.querySelector('[data-uc7-pb="apply_oem"]')?.addEventListener('click', async () => {
      const oemPayload = collectSelectedOemPayload();
      await runBomMutation(lines, 'Updating OEM accessories on quote revision...', oemPayload);
    }, sigOpts);
    resolvedPaneEl.querySelectorAll('[data-uc7-pkg-add]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (actionInFlight || !activeRel) return;
        const pkg = (activeRel.official_packages || [])[Number(btn.dataset.uc7PkgAdd)];
        if (!pkg || !pkg.actionable) return;
        const anchorLine = lines.find((l) => String(l.sku || '').toUpperCase() === activeRelSku);
        const defaultQty = Number(anchorLine?.qty || 10);
        const bySku = new Map(lines.map((l) => [String(l.sku || '').toUpperCase(), { sku: String(l.sku || '').toUpperCase(), qty: Number(l.qty || 1) }]));
        for (const pkgSku of pkg.actionable_skus || []) {
          const up = String(pkgSku || '').toUpperCase();
          if (up && !bySku.has(up)) {
            bySku.set(up, { sku: up, qty: defaultQty });
          }
        }
        await runBomMutation(Array.from(bySku.values()), `Adding ${pkg.name} to BOM...`);
      }, sigOpts);
    });
    resolvedPaneEl.querySelectorAll('[data-uc7-var-swap]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (actionInFlight || !activeRelSku) return;
        const targetSku = String(btn.dataset.uc7VarSwap || '').toUpperCase();
        if (!targetSku) return;
        const merged = new Map();
        for (const l of lines) {
          const cur = String(l.sku || '').toUpperCase();
          const finalSku = cur === activeRelSku ? targetSku : cur;
          merged.set(finalSku, (merged.get(finalSku) || 0) + Number(l.qty || 1));
        }
        const nextLines = Array.from(merged.entries()).map(([sku, qty]) => ({ sku, qty }));
        expandedRelSku = targetSku;
        await runBomMutation(nextLines, `Swapping ${activeRelSku} to ${targetSku}...`);
      }, sigOpts);
    });
    resolvedPaneEl.querySelectorAll('[data-uc7-eol]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await withLoading(`Searching active LG EOL substitutes for ${btn.dataset.uc7Eol}...`, async () => {
          eolLookupResult = await apiClient.findEolSubstitutes({ sku: btn.dataset.uc7Eol });
          renderPane();
        });
      }, sigOpts);
    });
    resolvedPaneEl.querySelector('[data-uc7-eol-close]')?.addEventListener('click', () => {
      eolLookupResult = null;
      renderPane();
    }, sigOpts);
    resolvedPaneEl.querySelectorAll('[data-uc7-eol-swap]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const newSku = String(btn.dataset.uc7EolSwap || '').toUpperCase();
        const oldSku = String(btn.dataset.uc7EolTarget || '').toUpperCase();
        if (!newSku || !oldSku) return;
        const merged = new Map();
        for (const l of lines) {
          const cur = String(l.sku || '').toUpperCase();
          const finalSku = cur === oldSku ? newSku : cur;
          merged.set(finalSku, (merged.get(finalSku) || 0) + Number(l.qty || 1));
        }
        eolLookupResult = null;
        await runBomMutation(
          Array.from(merged.entries()).map(([sku, qty]) => ({ sku, qty })),
          `Swapping discontinued ${oldSku} to ${newSku}...`,
        );
      }, sigOpts);
    });
    resolvedPaneEl.querySelectorAll('[data-uc7-eol-escalate]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const oldSku = String(btn.dataset.uc7EolEscalate || '').toUpperCase();
        const succSku = String(btn.dataset.uc7EolSucc || '').toUpperCase();
        preselectRequestType = 'EOL';
        preselectRequestSummary = `Verify discontinued ${oldSku} → LG successor ${succSku} availability & pricing`;
        await switchTab('bsr_requests');
      }, sigOpts);
    });
    resolvedPaneEl.querySelector('[data-uc7-pb="export_internal"]')?.addEventListener('click', () => {
      const out = compileDistributorProposal({ project: p, revision: rev, mode: 'internal_cost', markupPct, partnerAccount: acct, warrantyRebate: warrReb });
      downloadHtmlFile(`${p.project_id}-internal-cost.html`, out.html);
      onStatus('Exported Internal Cost View.');
    }, sigOpts);
    resolvedPaneEl.querySelector('[data-uc7-pb="export_client"]')?.addEventListener('click', () => {
      const out = compileDistributorProposal({ project: p, revision: rev, mode: 'client_proposal', markupPct, partnerAccount: acct, warrantyRebate: warrReb });
      downloadHtmlFile(`${p.project_id}-client-proposal.html`, out.html);
      onStatus(`Exported Client Proposal View (+${markupPct}% markup, LG cost masked).`);
    }, sigOpts);
  }

  function renderSubmittals(sigOpts) {
    if (!activeProject) {
      resolvedPaneEl.innerHTML = `<div class="uc7-pp-wrap"><p>Select a project first.</p></div>`;
      return;
    }
    const audit = activeSubmittalAudit;
    if (!audit) {
      resolvedPaneEl.innerHTML = `<div class="uc7-pp-wrap"><p>Checking submittal specifications &amp; compliance documents...</p></div>`;
      apiClient?.getSubmittalAudit(activeProject.project_id).then((res) => {
        if (destroyed || !active) return;
        activeSubmittalAudit = res;
        if (activeTab === 'submittals') renderSubmittals(sigOpts);
      }).catch(() => {});
      return;
    }
    const verifiedCnt = Number(audit.verified_count ?? audit.attached_count ?? 0);
    const applicableCnt = Number(audit.applicable_count ?? (verifiedCnt + Number(audit.missing_count || 0)));
    const naCnt = Number(audit.na_count || 0);
    const missingCnt = Number(audit.missing_count || 0);
    const readinessSummary = applicableCnt === 0
      ? `100% (All N/A · ${naCnt} N/A)`
      : `${Number(audit.overall_readiness_pct || 0)}% Ready (${verifiedCnt} Verified / ${applicableCnt} Applicable · ${naCnt} N/A · ${missingCnt} Missing)`;

    resolvedPaneEl.innerHTML = `
      <div class="uc7-pp-wrap">
        <div class="uc7-pp-section-head">
          <div>
            <h2>Submittal Gap Audit · ${escapeHtml(activeProject.project_name)}</h2>
            <div class="uc7-pp-meta">${escapeHtml(readinessSummary)}</div>
          </div>
          <div class="uc7-pp-actions">
            <label class="uc7-pp-baba-toggle">
              <input type="checkbox" data-uc7-sub="baba_toggle" ${audit.baba_required ? 'checked' : ''} />
              <span>Public / Federally Funded (BABA Required)</span>
            </label>
            <button type="button" class="uc7-ph-btn" data-uc7-sub="export_binder">Export Submittal Binder (.html)</button>
            <button type="button" class="uc7-ph-btn is-accent" data-uc7-sub="send_tech">Request Technical Sign-Off</button>
          </div>
        </div>
        ${(audit.items || []).map((it) => {
          const docs = Array.isArray(it.documents) ? it.documents : [];
          return `
            <div class="uc7-pp-box">
              <div class="uc7-pp-section-head">
                <strong><code>${escapeHtml(it.sku)}</code> · ${escapeHtml(it.name || '')} (Qty ${Number(it.qty || 1)})</strong>
                ${it.warranty_summary?.summary_line ? `<span class="uc7-pp-meta">Warranty: ${escapeHtml(it.warranty_summary.summary_line)}</span>` : ''}
              </div>
              <div class="uc7-pp-chk-grid">
                ${(it.checks || []).map((chk) => {
                  const st = chk.state || (chk.attached ? 'Verified' : 'Missing');
                  const cls = st === 'Verified' ? 'is-ok' : (st === 'N/A' ? 'is-na' : 'is-miss');
                  return `
                    <div class="uc7-pp-chk ${cls}">
                      <div style="min-width:0;">
                        <div>${escapeHtml(chk.label)}</div>
                        ${chk.detail ? `<div class="uc7-pp-chk-detail">${escapeHtml(chk.detail)}</div>` : ''}
                      </div>
                      <strong>${escapeHtml(chk.status)}</strong>
                    </div>
                  `;
                }).join('')}
              </div>
              ${docs.length ? `
                <div class="uc7-pp-doc-links">
                  <span>Documents:</span>
                  ${docs.slice(0, 6).map((d) => `<a href="${escapeHtml(d.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(d.role || 'Spec PDF')} ↗</a>`).join('')}
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;

    resolvedPaneEl.querySelector('[data-uc7-sub="baba_toggle"]')?.addEventListener('change', async (ev) => {
      if (actionInFlight) return;
      const checked = Boolean(ev.target.checked);
      await withLoading('Updating BABA compliance scope...', async () => {
        activeProject = await apiClient.updateProject(activeProject.project_id, { baba_required: checked });
        activeSubmittalAudit = await apiClient.getSubmittalAudit(activeProject.project_id);
        renderPane();
      });
      onStatus(`Updated BABA requirement (${checked ? 'Required' : 'Private / N/A'}).`);
    }, sigOpts);

    resolvedPaneEl.querySelector('[data-uc7-sub="export_binder"]')?.addEventListener('click', () => {
      const html = buildSubmittalBinderHtml({ project: activeProject, audit, partnerAccount: meData?.partnerAccount || {} });
      downloadHtmlFile(`${activeProject.project_id}-submittal-binder.html`, html);
      onStatus('Exported Submittal Gap Audit Binder.');
    }, sigOpts);

    resolvedPaneEl.querySelector('[data-uc7-sub="send_tech"]')?.addEventListener('click', async (ev) => {
      if (actionInFlight) return;
      actionInFlight = true;
      ev.currentTarget.disabled = true;
      try {
        await withLoading('Freezing revision & submitting [UC7-TECH] request...', async () => {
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
        });
        onStatus('Submitted [UC7-TECH] request and froze revision.');
      } finally {
        actionInFlight = false;
      }
    }, sigOpts);
  }

  function renderBsrRequests(sigOpts) {
    const rev = getActiveRevision();
    const showSim = Boolean(meData?.demoBsrSimulatorEnabled);
    const defaultTotal = Number(rev?.reference_total_usd || 0);
    resolvedPaneEl.innerHTML = `
      <div class="uc7-pp-wrap">
        <div class="uc7-pp-box">
          <h2>Submit Sales Rep Review Request</h2>
          ${activeProject ? `
            <div class="uc7-pp-inline" style="margin-top:8px;">
              <select class="uc7-ph-select" data-uc7-req="type">
                ${REQUEST_TYPE_OPTIONS.map((t) => `<option value="${t.value}" ${(preselectRequestType || 'SPA') === t.value ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
              </select>
              <input type="text" class="uc7-pp-input" data-uc7-req="summary" value="${escapeHtml(preselectRequestSummary)}" placeholder="Request summary (e.g., 85-unit Price Lock, 208V sign-off, COI dock schedule)" />
              <button type="button" class="uc7-ph-btn is-accent" data-uc7-req="submit">Lock ${escapeHtml(rev?.quote_revision_id || 'Rev')} &amp; Submit</button>
            </div>
          ` : '<div class="uc7-pp-meta">Select a project in My Desk first.</div>'}
        </div>

        <div class="uc7-pp-box">
          <div class="uc7-pp-section-head">
            <strong>Sales Rep Review Timeline</strong>
            <button type="button" class="uc7-ph-btn" data-uc7-req="copilot_help">Draft via AI Copilot</button>
          </div>
          ${requests.map((r) => {
            const resp = r.bsr_response || {};
            const sfUpdate = r.sf_sales_cloud_update || null;
            const isActionable = r.status === 'OPEN' || r.status === 'IN_REVIEW';
            const isSimOpen = showSim && isActionable && simOpenRequestId === r.request_id;
            const projMatch = projects.find((p) => p.project_id === r.project_id);
            const refTotal = Number(resp.reference_total_usd ?? projMatch?.active_revision?.reference_total_usd ?? defaultTotal ?? 0);
            const deltaVal = Number(resp.delta_usd ?? 0);
            const eolSub = resp.eol_substitution;
            const showSfLinks = Boolean(r.sf_opportunity_url || r.sf_task_url);
            return `
              <div class="uc7-pp-req-row" style="display:block;">
                <div class="uc7-pp-section-head">
                  <div>
                    <div class="uc7-pp-code">${escapeHtml(r.subject || r.request_id)}</div>
                    <div class="uc7-pp-meta">Revision: ${escapeHtml(r.quote_revision_id)}${r.sync_status ? ` · ${escapeHtml(formatSyncStatus(r.sync_status))}` : ''} · ${escapeHtml(formatPricingStatus(r.effective_pricing_status || r.pricing_status || ''))}</div>
                  </div>
                  <div class="uc7-pp-actions">
                    ${showSfLinks ? `
                      <span class="uc7-pp-sf-links">
                        ${r.sf_opportunity_url ? `<a class="uc7-pp-sf-link" href="${escapeHtml(r.sf_opportunity_url)}" target="_blank" rel="noopener noreferrer">Opportunity ↗</a>` : ''}
                        ${r.sf_task_url ? `<a class="uc7-pp-sf-link" href="${escapeHtml(r.sf_task_url)}" target="_blank" rel="noopener noreferrer">Task${r.sf_task_status ? ` (${escapeHtml(r.sf_task_status)})` : ''} ↗</a>` : ''}
                      </span>
                    ` : ''}
                    <span class="uc7-pp-status st-${escapeHtml(String(r.status || '').toLowerCase())}">${escapeHtml(formatRequestDecision(r.status))}</span>
                    ${showSim && isActionable ? `
                      <button type="button" class="uc7-ph-btn" data-uc7-sim-toggle="${escapeHtml(r.request_id)}">${isSimOpen ? 'Close Review' : 'Demo Rep Review (Simulator)'}</button>
                    ` : ''}
                  </div>
                </div>
                ${sfUpdate ? `
                  <div class="uc7-pp-sf-update">
                    <div><strong>Sales Cloud Update</strong> · Task: <strong>${escapeHtml(sfUpdate.taskStatus || 'Open')}</strong>${sfUpdate.oppStage ? ` · Opp Stage: ${escapeHtml(sfUpdate.oppStage)}` : ''}${sfUpdate.oppAmount != null ? ` · Amount: $${Number(sfUpdate.oppAmount).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD` : ''}${sfUpdate.taskOwner ? ` · Sales Rep: ${escapeHtml(sfUpdate.taskOwner)}` : ''}</div>
                    ${sfUpdate.taskDescription ? `<div class="uc7-pp-sf-note">${escapeHtml(sfUpdate.taskDescription)}</div>` : ''}
                  </div>
                ` : ''}
                ${(resp.decision || resp.bsr_comment) ? `
                  <div class="uc7-pp-diff">
                    <div><strong>LG Sales Rep ${escapeHtml(formatRequestDecision(resp.decision || r.status))}</strong> · Confirmed: ${resp.confirmed_total_usd != null ? `$${Number(resp.confirmed_total_usd).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD` : 'Preserved'} vs Reference $${Number(resp.reference_total_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${resp.confirmed_total_usd != null ? `(${deltaVal >= 0 ? '+' : '-'}$${Math.abs(deltaVal).toLocaleString('en-US', { minimumFractionDigits: 2 })})` : ''} ${resp.price_lock_expires_at ? `· Price Lock until ${escapeHtml(resp.price_lock_expires_at)}` : ''}</div>
                    ${eolSub?.substitute_sku ? `<div>EOL Substitute Recommended: <code>${escapeHtml(eolSub.substitute_sku)}</code> (${eolSub.width_in || 'N/A'}"W) · Original Frozen Line Items Preserved</div>` : '<div>Original Line Items Preserved (Frozen Snapshot)</div>'}
                    ${resp.bsr_comment ? `<div>Note: ${escapeHtml(resp.bsr_comment)}</div>` : ''}
                  </div>
                ` : ''}
                ${isSimOpen ? `
                  <div class="uc7-pp-sim-panel" data-uc7-sim-panel="${escapeHtml(r.request_id)}">
                    <strong>Demo Sales Rep Simulator · ${escapeHtml(r.request_id)}</strong>
                    <div class="uc7-pp-sim-grid">
                      <label class="uc7-pp-sim-field">
                        <span>Decision</span>
                        <select data-uc7-sim-field="decision">
                          <option value="CONFIRMED">Confirmed</option>
                          <option value="COUNTER_OFFERED">Counter-Offered</option>
                          <option value="DECLINED">Declined</option>
                        </select>
                      </label>
                      <label class="uc7-pp-sim-field">
                        <span>Confirmed Total (USD)</span>
                        <input type="number" step="0.01" data-uc7-sim-field="total" value="${refTotal ? (refTotal * 0.94).toFixed(2) : '0.00'}" />
                      </label>
                      <label class="uc7-pp-sim-field">
                        <span>EOL Substitute SKU (Optional)</span>
                        <input type="text" data-uc7-sim-field="eol" placeholder="e.g. LDP6810SS" />
                      </label>
                      <label class="uc7-pp-sim-field">
                        <span>Price Lock Expires</span>
                        <input type="text" data-uc7-sim-field="lock" value="2027-06-30" />
                      </label>
                    </div>
                    <label class="uc7-pp-sim-field">
                      <span>Sales Rep Note</span>
                      <input type="text" data-uc7-sim-field="comment" value="Approved via Demo Sales Rep Simulator." />
                    </label>
                    <div class="uc7-pp-actions">
                      <button type="button" class="uc7-ph-btn is-accent" data-uc7-sim-apply="${escapeHtml(r.request_id)}" data-uc7-sim-rev="${escapeHtml(r.quote_revision_id)}">Submit Sales Rep Decision</button>
                      <button type="button" class="uc7-ph-btn" data-uc7-sim-toggle="${escapeHtml(r.request_id)}">Cancel</button>
                    </div>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    resolvedPaneEl.querySelector('[data-uc7-req="submit"]')?.addEventListener('click', async (ev) => {
      if (actionInFlight) return;
      const summaryInput = resolvedPaneEl.querySelector('[data-uc7-req="summary"]');
      const rType = resolvedPaneEl.querySelector('[data-uc7-req="type"]')?.value || 'SPA';
      const summary = String(summaryInput?.value || '').trim() || `${rType} review request`;
      actionInFlight = true;
      ev.currentTarget.disabled = true;
      try {
        await withLoading(`Locking revision & submitting [${rType}] request...`, async () => {
          await apiClient.createRequest({
            project_id: activeProject.project_id,
            quote_revision_id: rev?.quote_revision_id,
            request_type: rType,
            summary,
            create_idempotency_key: `req-${activeProject.project_id}-${Date.now()}`,
          });
          if (summaryInput) summaryInput.value = '';
          preselectRequestType = '';
          preselectRequestSummary = '';
          await loadAll({ preserveProjectId: true });
        });
        onStatus(`Submitted [${rType}] request and froze ${rev?.quote_revision_id || 'revision'}.`);
      } finally {
        actionInFlight = false;
      }
    }, sigOpts);

    resolvedPaneEl.querySelector('[data-uc7-req="copilot_help"]')?.addEventListener('click', () => {
      onAskCopilot(`Prepare a structured Sales Rep review request for project ${activeProject?.project_name || ''}`);
    }, sigOpts);

    resolvedPaneEl.querySelectorAll('[data-uc7-sim-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.dataset.uc7SimToggle || '';
        simOpenRequestId = simOpenRequestId === rid ? '' : rid;
        renderPane();
      }, sigOpts);
    });

    resolvedPaneEl.querySelectorAll('[data-uc7-sim-apply]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (actionInFlight) return;
        const rid = btn.dataset.uc7SimApply;
        const revId = btn.dataset.uc7SimRev;
        const panel = resolvedPaneEl.querySelector(`[data-uc7-sim-panel="${rid}"]`);
        const decision = panel?.querySelector('[data-uc7-sim-field="decision"]')?.value || 'CONFIRMED';
        const totalRaw = panel?.querySelector('[data-uc7-sim-field="total"]')?.value;
        const eolSku = String(panel?.querySelector('[data-uc7-sim-field="eol"]')?.value || '').trim().toUpperCase();
        const lockDate = String(panel?.querySelector('[data-uc7-sim-field="lock"]')?.value || '').trim() || '2027-06-30';
        const comment = String(panel?.querySelector('[data-uc7-sim-field="comment"]')?.value || '').trim() || 'Confirmed via Demo Sales Rep Simulator.';

        const body = {
          decision,
          confirm_idempotency_key: `sim-${rid}-${Date.now()}`,
          quote_revision_id: revId,
          price_lock_expires_at: lockDate,
          bsr_comment: comment,
        };
        if (totalRaw !== undefined && String(totalRaw).trim() !== '' && Number.isFinite(Number(totalRaw))) {
          body.confirmed_total_usd = Number(totalRaw);
        }
        if (eolSku) {
          body.eol_substitute_sku = eolSku;
        }

        actionInFlight = true;
        btn.disabled = true;
        try {
          await withLoading(`Submitting Sales Rep decision (${formatRequestDecision(decision)})...`, async () => {
            await apiClient.confirmRequest(rid, body);
            simOpenRequestId = '';
            await loadAll({ preserveProjectId: true });
          });
          onStatus(`Updated ${rid} (${formatRequestDecision(decision)}) via Demo Sales Rep Simulator.`);
        } catch (err) {
          onStatus(`Sales Rep Simulator error: ${err?.message || err}`, true);
        } finally {
          actionInFlight = false;
        }
      }, sigOpts);
    });
  }

  async function promoteFromTier1(intentPayload) {
    if (!apiClient || !active || destroyed) return null;
    activeTab = 'projects_bom';
    renderHeader();
    showStaticPane(true);
    if (resolvedPaneEl) {
      resolvedPaneEl.innerHTML = `<div class="uc7-pp-wrap"><div class="uc7-pp-box"><div class="uc7-pp-inline"><span class="uc7-pp-spinner" aria-hidden="true"></span><strong>Saving Tier 1 selection to project &amp; verifying commercial pricing...</strong></div></div></div>`;
    }
    return withLoading('Saving Tier 1 selection & verifying catalog specs...', async () => {
      const created = await apiClient.promoteTier1Project(intentPayload);
      activeProject = created;
      await loadAll({ preserveProjectId: true });
      await switchTab('projects_bom');
      onStatus(`Saved Tier 1 selection to ${created.project_id} with verified commercial pricing.`);
      return created;
    });
  }

  function onA2uiTurnResult({ isPreserve = false } = {}) {
    if (!active || destroyed) return;
    if (isPreserve) {
      return;
    }
    if (activeTab !== 'a2ui_canvas') {
      lastViewBeforeA2ui = activeTab;
      activeTab = 'a2ui_canvas';
      showStaticPane(false);
    }
    renderHeader();
  }

  async function activate() {
    if (!apiClient || active || destroyed) return;
    active = true;
    if (initialNav && typeof initialNav === 'object') {
      if (initialNav.personaKey) demoPersonaKey = String(initialNav.personaKey);
      if (initialNav.tab && PARTNER_TABS.some((t) => t.id === initialNav.tab)) {
        activeTab = initialNav.tab;
      }
    }
    if (activeTab !== 'a2ui_canvas') {
      showStaticPane(true);
    }
    try {
      await withLoading('Loading Partner Portal...', async () => {
        if (initialNav?.projectId) {
          activeProject = { project_id: String(initialNav.projectId) };
          await loadAll({ preserveProjectId: true });
        } else {
          await loadAll({ preserveProjectId: false });
        }
      });
      if (active && !destroyed) {
        emitNav({ replace: true });
      }
    } catch (err) {
      if (!meData) {
        active = false;
        showStaticPane(false);
      }
      throw err;
    }
  }

  async function restoreNavigationState({ tab = 'my_desk', projectId = '', personaKey = '' } = {}) {
    if (!active || destroyed || !apiClient) return;
    const nextPersona = String(personaKey || '');
    const currentPersona = String(demoPersonaKey || meData?.partnerAccount?.demo_persona_key || '');
    if (nextPersona && nextPersona !== currentPersona) {
      demoPersonaKey = nextPersona;
      activeProject = projectId ? { project_id: String(projectId) } : null;
      await withLoading('Restoring partner view...', () => loadAll({ preserveProjectId: Boolean(projectId) }));
    } else if (projectId && projectId !== activeProject?.project_id) {
      try {
        activeProject = await apiClient.getProject(projectId);
        activeSubmittalAudit = null;
      } catch (_) {}
    }
    await switchTab(tab, { fromHistory: true });
  }

  function deactivate() {
    active = false;
    headerAbort?.abort();
    paneAbort?.abort();
    if (resolvedHeaderEl) {
      resolvedHeaderEl.hidden = true;
      resolvedHeaderEl.replaceChildren();
    }
    showStaticPane(false);
  }

  function destroy() {
    destroyed = true;
    active = false;
    loadingCount = 0;
    loadingMessage = '';
    headerAbort?.abort();
    paneAbort?.abort();
    headerAbort = null;
    paneAbort = null;
    if (resolvedHeaderEl) {
      resolvedHeaderEl.hidden = true;
      resolvedHeaderEl.replaceChildren();
    }
    if (resolvedPaneEl) {
      resolvedPaneEl.hidden = true;
      resolvedPaneEl.replaceChildren();
    }
    showStaticPane(false);
  }

  return {
    portalRole,
    hostMode: normalizedHostMode,
    isActive: () => active,
    getActiveTab: () => activeTab,
    getLastViewBeforeA2ui: () => lastViewBeforeA2ui,
    getWorkspaceContext,
    activate,
    deactivate,
    destroy,
    switchTab,
    restoreNavigationState,
    renderHeader,
    getNavSnapshot,
    openRequestComposer: async ({ requestType = 'SPA', summary = '' } = {}) => {
      preselectRequestType = String(requestType || 'SPA').toUpperCase();
      preselectRequestSummary = String(summary || '');
      await switchTab('bsr_requests');
    },
    promoteFromTier1,
    onA2uiTurnResult,
    refresh: () => loadAll({ preserveProjectId: true }),
  };
}
