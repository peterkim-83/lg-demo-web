import {
  A2uiLitElement,
  BASIC_FUNCTIONS,
  Catalog,
  basicCatalog,
  litCss,
  litHtml,
  z
} from './vendor/a2ui-v1.mjs';

export const UC7_B2B_CATALOG_ID = 'https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json';

function litSvg(strings, ...values) {
  return { ...litHtml(strings, ...values), '_$litType$': 2 };
}

function syncSelectedOptions(renderRoot) {
  if (!renderRoot) return;
  for (const sel of renderRoot.querySelectorAll('select[data-selected]')) {
    const targetVal = sel.dataset.selected || '';
    if (targetVal && sel.value !== targetVal) {
      sel.value = targetVal;
    }
  }
}

/**
 * Observes a custom element's own rendered width and sets `data-layout`
 * (`wide` | `medium` | `compact`) on the host so Shadow-DOM grids collapse
 * reliably across 2-pane, 3-pane inspector, and mobile widths.
 */
function bindResponsiveLayout(host, mediumMax = 760, compactMax = 440) {
  let rafId = 0;
  const applyWidth = (widthOverride = 0) => {
    const w = Number(widthOverride || host?.getBoundingClientRect?.().width || host?.offsetWidth || 0);
    if (!w) return;
    const next = w <= compactMax ? 'compact' : (w <= mediumMax ? 'medium' : 'wide');
    if (host.dataset.layout !== next) {
      host.dataset.layout = next;
    }
  };
  applyWidth();
  if (typeof ResizeObserver !== 'function') {
    return () => {};
  }
  const ro = new ResizeObserver((entries) => {
    const rectW = entries?.[0]?.contentRect?.width || 0;
    if (typeof requestAnimationFrame === 'function') {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        applyWidth(rectW);
      });
    } else {
      applyWidth(rectW);
    }
  });
  ro.observe(host);
  return () => {
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    ro.disconnect();
  };
}

export const UC7_CUSTOM_COMPONENT_NAMES = Object.freeze([
  'SectionHeader',
  'KpiStrip',
  'SpecTable',
  'BadgeGroup',
  'ProductCard',
  'ComparisonMatrix',
  'InteractivePromptGrid',
  'CrosswalkSplitCard',
  'ClearanceFitDiagram',
  'TcoBarChart',
  'ComplianceCallout',
  'UnitMixSuiteMatrix',
  'RfpSubstitutionBoard',
  'TradeoffParetoExplorer',
  'SuiteElevationBoard'
]);

const SHARED_STYLES = litCss`
  :host {
    display: block;
    box-sizing: border-box;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
    font-variant-numeric: tabular-nums;
    color: #141619;
    color-scheme: light;
    animation: lgBlockEnter 220ms cubic-bezier(0.2, 0, 0, 1);
  }
  *, *::before, *::after {
    box-sizing: border-box;
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible,
  a:focus-visible,
  [tabindex="0"]:focus-visible {
    outline: 2px solid #A50034;
    outline-offset: 2px;
  }
  @keyframes lgBlockEnter {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    :host {
      animation: none;
    }
    *, *::before, *::after {
      transition-duration: 0.01ms;
    }
  }
  .mono {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-variant-numeric: tabular-nums;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 600;
    line-height: 16px;
    border: 1px solid #D6D4CE;
    background: #EFECE6;
    color: #3E434D;
    white-space: nowrap;
  }
  .badge.crimson {
    background: #FDF2F4;
    border-color: #F5A8BC;
    color: #A50034;
  }
  .badge.emerald {
    background: #EDF7F3;
    border-color: #9CD7C3;
    color: #0D6E52;
  }
  .badge.indigo {
    background: #EFF4FF;
    border-color: #AEC0F2;
    color: #1E40AF;
  }
  .badge.warning {
    background: #FEF6EC;
    border-color: #F5D0A9;
    color: #B45309;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    padding: 0 14px;
    border-radius: 6px;
    font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid #D6D4CE;
    background: #FFFFFF;
    color: #141619;
    transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1), border-color 150ms cubic-bezier(0.2, 0, 0, 1), color 150ms cubic-bezier(0.2, 0, 0, 1);
    white-space: nowrap;
  }
  .btn:hover {
    background: #EFECE6;
    border-color: #B9B6AE;
    color: #141619;
  }
  .btn.primary {
    background: #A50034;
    border-color: #A50034;
    color: #FFFFFF;
  }
  .btn.primary:hover {
    background: #820029;
    border-color: #820029;
    color: #FFFFFF;
  }
  .btn.ghost {
    border: 1px solid #E5E3DC;
    background: #F6F5F2;
    color: #3E434D;
    padding: 0 11px;
  }
  .btn.ghost:hover {
    background: #EFECE6;
    border-color: #B9B6AE;
    color: #141619;
  }
  .mono-select {
    appearance: none;
    height: 30px;
    border-radius: 6px;
    border: 1px solid #87837A;
    background-color: #FFFFFF;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%233E434D' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 8px center;
    color: #141619;
    font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
    font-size: 12px;
    font-weight: 500;
    padding: 0 26px 0 9px;
    cursor: pointer;
    transition: border-color 150ms cubic-bezier(0.2, 0, 0, 1), background-color 150ms cubic-bezier(0.2, 0, 0, 1);
  }
  .mono-select:hover {
    border-color: #3E434D;
  }
`;

function dispatchCustomAction(hostEl, actionObj = {}) {
  if (!hostEl) return;
  const url = typeof actionObj.url === 'string' ? actionObj.url.trim() : '';
  if (url && /^https?:\/\//i.test(url)) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  hostEl.dispatchEvent(
    new CustomEvent('uc7-custom-action', {
      bubbles: true,
      composed: true,
      detail: {
        name: actionObj.actionName || 'prompt',
        label: actionObj.label || '',
        prompt: actionObj.prompt || '',
        context: actionObj.context && typeof actionObj.context === 'object' ? actionObj.context : {}
      }
    })
  );
}

function dispatchImageZoom(hostEl, { src = '', alt = '', caption = '' } = {}) {
  if (!hostEl || !src) return;
  hostEl.dispatchEvent(
    new CustomEvent('uc7-image-zoom', {
      bubbles: true,
      composed: true,
      detail: { src, alt, caption }
    })
  );
}

function handleZoomKey(hostEl, ev, payload) {
  if (ev.key === 'Enter' || ev.key === ' ') {
    ev.preventDefault();
    dispatchImageZoom(hostEl, payload);
  }
}

class LgSectionHeader extends A2uiLitElement {
  static tagName = 'lg-a2ui-section-header';
  static styles = [
    SHARED_STYLES,
    litCss`
      .wrap {
        background: transparent;
        border: none;
        border-bottom: 1px solid #D6D4CE;
        border-radius: 0;
        padding: 2px 0 12px;
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 16px;
      }
      .copy {
        min-width: 0;
        flex: 1;
      }
      h2 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 20px;
        font-weight: 600;
        line-height: 25px;
        letter-spacing: -0.02em;
        color: #141619;
      }
      .sub {
        margin: 4px 0 0 0;
        font-size: 13.5px;
        line-height: 20px;
        color: #3E434D;
      }
      .meta-side {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
        padding-top: 2px;
      }
      .meta-scope {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 500;
        color: #5C626E;
        white-space: nowrap;
      }
      .meta-side > .badge {
        flex-shrink: 0;
        white-space: nowrap;
      }
      @media (max-width: 720px) {
        .wrap { flex-direction: column; gap: 8px; }
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const tone = ['crimson', 'emerald', 'indigo', 'warning'].includes(p.badgeTone) ? p.badgeTone : '';
    return litHtml`
      <div class="wrap">
        <div class="copy">
          <h2>${p.title || ''}</h2>
          ${p.subtitle ? litHtml`<p class="sub">${p.subtitle}</p>` : ''}
        </div>
        ${(p.eyebrow || p.badge) ? litHtml`
          <div class="meta-side">
            ${p.eyebrow ? litHtml`<span class="meta-scope">${p.eyebrow}</span>` : ''}
            ${p.badge ? litHtml`<span class="badge ${tone}">${p.badge}</span>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  }
}

class LgKpiStrip extends A2uiLitElement {
  static tagName = 'lg-a2ui-kpi-strip';
  static styles = [
    SHARED_STYLES,
    litCss`
      .grid {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        overflow: hidden;
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
        gap: 0;
      }
      .grid.count-4 {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
      @media (max-width: 760px) {
        .grid.count-4 {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      .kpi {
        padding: 13px 15px;
        border-right: 1px solid #E5E3DC;
        border-bottom: 1px solid #E5E3DC;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 5px;
        min-width: 0;
      }
      .kpi:last-child {
        border-right: none;
      }
      .grid.count-4 .kpi {
        border-bottom: none;
      }
      @media (max-width: 760px) {
        .grid.count-4 .kpi {
          border-bottom: 1px solid #E5E3DC;
        }
      }
      .label {
        font-size: 12px;
        font-weight: 600;
        color: #5C626E;
        line-height: 16px;
      }
      .val-row {
        display: flex;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 7px;
        min-width: 0;
      }
      .val {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-variant-numeric: tabular-nums;
        font-size: clamp(16px, 1.4vw, 20px);
        font-weight: 700;
        line-height: 24px;
        letter-spacing: -0.025em;
        color: #141619;
        white-space: nowrap;
      }
      .val.positive { color: #0D6E52; }
      .val.accent { color: #A50034; }
      .delta {
        font-size: 12px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 4px;
        background: #EFECE6;
        border: 1px solid #D6D4CE;
        color: #3E434D;
        white-space: nowrap;
      }
      .delta.positive { background: #EDF7F3; border-color: #9CD7C3; color: #0D6E52; }
      .delta.accent { background: #FDF2F4; border-color: #F5A8BC; color: #A50034; }
      .cap {
        font-size: 12px;
        line-height: 17px;
        color: #5C626E;
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    const items = Array.isArray(p?.items) ? p.items : [];
    if (!items.length) return '';
    return litHtml`
      <div class="grid ${items.length === 4 ? 'count-4' : ''}">
        ${items.map((item) => {
          const tone = item?.tone === 'positive' || item?.tone === 'accent' ? item.tone : '';
          return litHtml`
            <div class="kpi">
              <div class="label">${item?.label || ''}</div>
              <div class="val-row">
                <span class="val ${tone}">${item?.value || ''}</span>
                ${item?.delta ? litHtml`<span class="delta ${tone}">${item.delta}</span>` : ''}
              </div>
              ${item?.caption ? litHtml`<div class="cap">${item.caption}</div>` : ''}
            </div>
          `;
        })}
      </div>
    `;
  }
}

class LgSpecTable extends A2uiLitElement {
  static tagName = 'lg-a2ui-spec-table';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        padding: 16px 20px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        height: 100%;
      }
      .head {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .head > .badge {
        flex-shrink: 0;
        white-space: nowrap;
      }
      h3 {
        margin: 0;
        font-size: 15px;
        font-weight: 600;
        line-height: 21px;
        color: #141619;
      }
      .sub {
        margin: 3px 0 0 0;
        font-size: 12.5px;
        line-height: 18px;
        color: #5C626E;
      }
      .rows {
        border-top: 1px solid #D6D4CE;
      }
      .row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 16px;
        padding: 8px 0;
        border-bottom: 1px solid #E5E3DC;
        font-size: 13px;
        line-height: 19px;
      }
      .row:last-child {
        border-bottom: none;
      }
      .row.highlight {
        background: #F6F5F2;
        margin: 4px -10px 0;
        padding: 10px 10px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
      }
      .r-label {
        color: #5C626E;
        font-weight: 500;
        flex-shrink: 0;
      }
      .row.highlight .r-label {
        color: #141619;
        font-weight: 600;
      }
      .r-val {
        color: #141619;
        font-weight: 600;
        text-align: right;
        word-break: break-word;
      }
      .r-val.positive { color: #0D6E52; }
      .r-val.accent { color: #A50034; }
      .row.highlight .r-val {
        font-size: 15px;
        font-weight: 700;
      }
      .footer {
        font-size: 12px;
        line-height: 17px;
        color: #3E434D;
        background: #F6F5F2;
        border: 1px solid #D6D4CE;
        border-radius: 6px;
        padding: 8px 11px;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        padding-top: 4px;
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const rows = Array.isArray(p.rows) ? p.rows : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];
    const tone = ['crimson', 'emerald', 'indigo', 'warning'].includes(p.badgeTone) ? p.badgeTone : '';
    return litHtml`
      <div class="card">
        ${(p.title || p.badge) ? litHtml`
          <div class="head">
            <div>
              ${p.title ? litHtml`<h3>${p.title}</h3>` : ''}
              ${p.subtitle ? litHtml`<p class="sub">${p.subtitle}</p>` : ''}
            </div>
            ${p.badge ? litHtml`<span class="badge ${tone}">${p.badge}</span>` : ''}
          </div>
        ` : ''}
        <div class="rows">
          ${rows.map((r) => {
            const vTone = r?.tone === 'positive' || r?.tone === 'accent' ? r.tone : '';
            return litHtml`
              <div class="row ${r?.highlight ? 'highlight' : ''}">
                <span class="r-label">${r?.label || ''}</span>
                <span class="r-val ${vTone} ${r?.mono ? 'mono' : ''}">${r?.value ?? ''}</span>
              </div>
            `;
          })}
        </div>
        ${p.footerNote ? litHtml`<div class="footer">${p.footerNote}</div>` : ''}
        ${actions.length ? litHtml`
          <div class="actions">
            ${actions.map((act) => {
              const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
              return litHtml`
                <button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>
                  ${act?.label || 'Action'}
                </button>
              `;
            })}
          </div>
        ` : ''}
      </div>
    `;
  }
}

class LgBadgeGroup extends A2uiLitElement {
  static tagName = 'lg-a2ui-badge-group';
  static styles = [
    SHARED_STYLES,
    litCss`
      .list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    const items = Array.isArray(p?.items) ? p.items : [];
    if (!items.length) return '';
    return litHtml`
      <div class="list">
        ${items.map((item) => {
          const tone = ['crimson', 'emerald', 'indigo', 'warning'].includes(item?.tone) ? item.tone : '';
          return litHtml`<span class="badge ${tone} ${item?.mono ? 'mono' : ''}">${item?.text || ''}</span>`;
        })}
      </div>
    `;
  }
}

class LgProductCard extends A2uiLitElement {
  static tagName = 'lg-a2ui-product-card';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        padding: 15px 18px;
        display: grid;
        grid-template-columns: 112px minmax(0, 1fr);
        gap: 16px;
        align-items: start;
        transition: border-color 150ms ease-out;
      }
      .card:hover {
        border-color: #B9B6AE;
      }
      .thumb {
        width: 112px;
        height: 112px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        padding: 6px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        transition: border-color 150ms ease-out;
      }
      .thumb.is-zoomable {
        cursor: zoom-in;
      }
      .thumb.is-zoomable:hover {
        border-color: #A50034;
      }
      .thumb img {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        display: block;
        border: none;
        padding: 0;
      }
      .body {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .meta-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .meta-ident {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 8px;
        min-width: 0;
      }
      .sku-id {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 13px;
        font-weight: 700;
        color: #141619;
      }
      .status-rail {
        font-size: 12px;
        font-weight: 500;
        color: #0D6E52;
      }
      h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 15.5px;
        font-weight: 600;
        line-height: 21px;
        letter-spacing: -0.015em;
        color: #141619;
      }
      .price-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
      }
      .price-main {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-variant-numeric: tabular-nums;
        font-size: 16px;
        font-weight: 700;
        color: #141619;
      }
      .specs-rail {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
        gap: 6px 14px;
        padding: 8px 0;
        border-top: 1px solid #E5E3DC;
        border-bottom: 1px solid #E5E3DC;
      }
      .spec-cell {
        display: flex;
        flex-direction: column;
        gap: 1px;
        min-width: 0;
      }
      .s-lbl {
        font-size: 12px;
        font-weight: 500;
        color: #5C626E;
      }
      .s-val {
        font-size: 12.5px;
        font-weight: 600;
        line-height: 17px;
        color: #141619;
        white-space: normal;
        overflow-wrap: break-word;
      }
      .highlights-rail {
        font-size: 12px;
        line-height: 17px;
        color: #3E434D;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding-top: 2px;
      }
      @media (max-width: 640px) {
        .card { grid-template-columns: 1fr; }
        .thumb { width: 96px; height: 96px; }
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const specs = Array.isArray(p.specs) ? p.specs : [];
    const highlights = Array.isArray(p.highlights) ? p.highlights : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];
    const zoomPayload = p.imageUrl
      ? { src: p.imageUrl, alt: p.name || p.sku || 'LG Model', caption: `${p.sku || ''} · ${p.name || ''}`.replace(/^\s*·\s*|\s*·\s*$/g, '') }
      : null;
    return litHtml`
      <article class="card">
        <div
          class="thumb ${zoomPayload ? 'is-zoomable' : ''}"
          role=${zoomPayload ? 'button' : 'presentation'}
          tabindex=${zoomPayload ? '0' : '-1'}
          title=${zoomPayload ? 'Click to zoom' : ''}
          aria-label=${zoomPayload ? `Zoom image for ${p.sku || p.name || 'LG model'}` : ''}
          @click=${() => { if (zoomPayload) dispatchImageZoom(this, zoomPayload); }}
          @keydown=${(ev) => { if (zoomPayload) handleZoomKey(this, ev, zoomPayload); }}
        >
          ${p.imageUrl ? litHtml`<img src=${p.imageUrl} alt=${p.name || p.sku || 'LG Model'} />` : litHtml`<span class="mono">${p.sku || 'LG'}</span>`}
        </div>
        <div class="body">
          <div class="meta-row">
            <div class="meta-ident">
              <span class="sku-id">${p.sku || ''}</span>
              ${p.statusLabel ? litHtml`<span class="status-rail">· ${p.statusLabel}</span>` : ''}
            </div>
            ${p.rebateLabel ? litHtml`<span class="badge crimson">${p.rebateLabel}</span>` : ''}
          </div>
          <h3>${p.name || ''}</h3>
          <div class="price-bar">
            ${p.priceLabel ? litHtml`<span class="price-main">${p.priceLabel}</span>` : ''}
            ${p.streetLowLabel ? litHtml`<span class="badge emerald">${p.streetLowLabel}</span>` : ''}
          </div>
          ${specs.length ? litHtml`
            <div class="specs-rail">
              ${specs.slice(0, 6).map((sp) => litHtml`
                <div class="spec-cell">
                  <span class="s-lbl">${sp?.label || ''}</span>
                  <span class="s-val" title=${sp?.value || ''}>${sp?.value || ''}</span>
                </div>
              `)}
            </div>
          ` : ''}
          ${highlights.length ? litHtml`
            <div class="highlights-rail">${highlights.slice(0, 3).join(' · ')}</div>
          ` : ''}
          ${actions.length ? litHtml`
            <div class="actions">
              ${actions.map((act) => {
                const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
                return litHtml`
                  <button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>
                    ${act?.label || 'Action'}
                  </button>
                `;
              })}
            </div>
          ` : ''}
        </div>
      </article>
    `;
  }
}

class LgComparisonMatrix extends A2uiLitElement {
  static tagName = 'lg-a2ui-comparison-matrix';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        overflow: hidden;
      }
      .hdr {
        padding: 15px 18px 12px;
        border-bottom: 1px solid #D6D4CE;
      }
      .hdr h3 {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
        color: #141619;
      }
      .hdr p {
        margin: 3px 0 0;
        font-size: 13px;
        color: #5C626E;
      }
      .scroll {
        overflow-x: auto;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
        min-width: 0;
      }
      th, td {
        padding: 10px 12px;
        border-bottom: 1px solid #E5E3DC;
        text-align: left;
        vertical-align: top;
        font-size: 12.5px;
        line-height: 18px;
      }
      thead th {
        padding: 14px 12px 12px;
        vertical-align: top;
      }
      tr:last-child td {
        border-bottom: none;
      }
      .col-spec {
        width: 22%;
        color: #3E434D;
        font-weight: 600;
        font-size: 12px;
        background: #F6F5F2;
      }
      .m-head {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 7px;
      }
      .m-thumb {
        width: 64px;
        height: 64px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        padding: 4px;
        margin-top: 2px;
        background: #FFFFFF;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        cursor: zoom-in;
        transition: border-color 150ms ease-out;
      }
      .m-thumb:hover {
        border-color: #A50034;
      }
      .m-thumb img {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        display: block;
        border: none;
        padding: 0;
      }
      .m-name {
        font-size: 12.5px;
        font-weight: 600;
        line-height: 17px;
        color: #141619;
        overflow-wrap: break-word;
        word-break: break-word;
      }
      .val-cell {
        color: #141619;
        font-weight: 500;
        overflow-wrap: break-word;
        word-break: break-word;
      }
      .val-cell.winner {
        background: #EDF7F3;
        color: #0D6E52;
        font-weight: 700;
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const models = Array.isArray(p.models) ? p.models : [];
    const rows = Array.isArray(p.rows) ? p.rows : [];
    if (!models.length) return '';
    return litHtml`
      <div class="card">
        ${(p.title || p.subtitle) ? litHtml`
          <div class="hdr">
            ${p.title ? litHtml`<h3>${p.title}</h3>` : ''}
            ${p.subtitle ? litHtml`<p>${p.subtitle}</p>` : ''}
          </div>
        ` : ''}
        <div class="scroll">
          <table>
            <colgroup>
              <col style="width:22%" />
              ${models.map(() => litHtml`<col />`)}
            </colgroup>
            <thead>
              <tr>
                <th class="col-spec">Specification</th>
                ${models.map((m) => litHtml`
                  <th>
                    <div class="m-head">
                      ${m?.imageUrl ? litHtml`
                        <div
                          class="m-thumb"
                          role="button"
                          tabindex="0"
                          title="Click to zoom"
                          aria-label=${`Zoom image for ${m.sku || m.name || 'LG model'}`}
                          @click=${() => dispatchImageZoom(this, { src: m.imageUrl, alt: m.name || m.sku || 'LG Model', caption: `${m.sku || ''} · ${m.name || ''}`.replace(/^\s*·\s*|\s*·\s*$/g, '') })}
                          @keydown=${(ev) => handleZoomKey(this, ev, { src: m.imageUrl, alt: m.name || m.sku || 'LG Model', caption: `${m.sku || ''} · ${m.name || ''}`.replace(/^\s*·\s*|\s*·\s*$/g, '') })}
                        ><img src=${m.imageUrl} alt=${m.sku || 'LG'} /></div>
                      ` : ''}
                      <span class="badge mono crimson">${m?.sku || ''}</span>
                      <div class="m-name">${m?.name || ''}</div>
                    </div>
                  </th>
                `)}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="col-spec">Price / Street Low</td>
                ${models.map((m) => litHtml`
                  <td class="val-cell">
                    <div><strong>${m?.priceLabel || ''}</strong></div>
                    ${m?.streetLowLabel ? litHtml`<div style="margin-top:4px;"><span class="badge emerald">${m.streetLowLabel}</span></div>` : ''}
                  </td>
                `)}
              </tr>
              ${rows.map((r) => litHtml`
                <tr>
                  <td class="col-spec">${r?.label || ''}</td>
                  ${models.map((_, idx) => {
                    const val = Array.isArray(r?.values) ? (r.values[idx] ?? '—') : '—';
                    const isWinner = Number.isInteger(r?.highlightIndex) && r.highlightIndex === idx;
                    return litHtml`<td class="val-cell ${isWinner ? 'winner' : ''}">${val}</td>`;
                  })}
                </tr>
              `)}
              <tr>
                <td class="col-spec">Action</td>
                ${models.map((m) => litHtml`
                  <td>
                    ${m?.primaryAction ? litHtml`
                      <button type="button" class="btn primary" style="width:100%;" @click=${() => dispatchCustomAction(this, m.primaryAction)}>
                        ${m.primaryAction.label || `Configure ${m.sku}`}
                      </button>
                    ` : ''}
                  </td>
                `)}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }
}

class LgInteractivePromptGrid extends A2uiLitElement {
  static tagName = 'lg-a2ui-prompt-grid';
  static styles = [
    SHARED_STYLES,
    litCss`
      .wrap {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .hdr {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 12px;
      }
      .hdr h3 {
        margin: 0;
        font-size: 14px;
        font-weight: 600;
        color: #141619;
      }
      .hdr span {
        font-size: 12px;
        color: #5C626E;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
        gap: 10px;
      }
      .grid.count-3 {
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
      .grid.count-4 {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .grid.count-6 {
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
      :host([data-layout="medium"]) .grid.count-3,
      :host([data-layout="medium"]) .grid.count-6 {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      :host([data-layout="compact"]) .grid.count-3,
      :host([data-layout="compact"]) .grid.count-4,
      :host([data-layout="compact"]) .grid.count-6 {
        grid-template-columns: 1fr;
      }
      @media (max-width: 960px) {
        .grid.count-3,
        .grid.count-6 {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      @media (max-width: 640px) {
        .grid.count-3,
        .grid.count-4,
        .grid.count-6 {
          grid-template-columns: 1fr;
        }
      }
      .tile {
        text-align: left;
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        padding: 13px 15px;
        cursor: pointer;
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
        overflow: hidden;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        transition: border-color 150ms ease-out, background-color 150ms ease-out;
      }
      .tile:hover {
        border-color: #A50034;
        background: #FDF2F4;
      }
      .tile-top {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        width: 100%;
        gap: 8px;
        min-width: 0;
      }
      .tile-title {
        min-width: 0;
        flex: 1 1 auto;
        overflow-wrap: normal;
        word-break: normal;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 13.5px;
        font-weight: 600;
        line-height: 19px;
        color: #141619;
      }
      .tile-top .badge {
        flex-shrink: 0;
        white-space: nowrap;
        margin-top: 1px;
      }
      .tile-desc {
        font-size: 12.5px;
        line-height: 18px;
        color: #3E434D;
      }
    `
  ];

  connectedCallback() {
    super.connectedCallback();
    this._disconnectLayout = bindResponsiveLayout(this, 680, 440);
  }

  firstUpdated(changed) {
    super.firstUpdated?.(changed);
    if (!this.dataset.layout) {
      this._disconnectLayout?.();
      this._disconnectLayout = bindResponsiveLayout(this, 680, 440);
    }
  }

  disconnectedCallback() {
    this._disconnectLayout?.();
    this._disconnectLayout = null;
    super.disconnectedCallback();
  }

  render() {
    const p = this.controller?.props;
    const items = Array.isArray(p?.items) ? p.items : [];
    if (!items.length) return '';
    return litHtml`
      <div class="wrap">
        ${(p?.title || p?.subtitle) ? litHtml`
          <div class="hdr">
            ${p.title ? litHtml`<h3>${p.title}</h3>` : ''}
            ${p.subtitle ? litHtml`<span>${p.subtitle}</span>` : ''}
          </div>
        ` : ''}
        <div class="grid ${`count-${items.length}`}">
          ${items.map((item) => litHtml`
            <button type="button" class="tile" @click=${() => dispatchCustomAction(this, item)}>
              <div class="tile-top">
                <span class="tile-title">${item?.title || ''}</span>
                ${item?.badge ? litHtml`<span class="badge indigo">${item.badge}</span>` : ''}
              </div>
              ${item?.description ? litHtml`<div class="tile-desc">${item.description}</div>` : ''}
            </button>
          `)}
        </div>
      </div>
    `;
  }
}

class LgCrosswalkSplitCard extends A2uiLitElement {
  static tagName = 'lg-a2ui-crosswalk-split';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        width: 100%;
        max-width: 100%;
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        overflow: hidden;
      }
      .hdr {
        padding: 10px 16px;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .hdr h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 16px;
        font-weight: 600;
        letter-spacing: -0.015em;
        color: #141619;
      }
      .hdr p {
        margin: 3px 0 0;
        font-size: 12.5px;
        color: #5C626E;
      }
      .hdr > .badge {
        flex-shrink: 0;
        white-space: nowrap;
      }
      .split {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .pane {
        min-width: 0;
        padding: 11px 14px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .pane.baseline {
        background: #F6F5F2;
        border-right: 1px solid #D6D4CE;
      }
      .pane-top {
        min-width: 0;
        min-height: 54px;
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .pane-pricing {
        min-height: 28px;
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
      }
      .pane-top > div:first-child {
        min-width: 0;
        flex: 1;
      }
      .pane-eyebrow {
        font-size: 12px;
        font-weight: 600;
        color: #5C626E;
      }
      .pane.upgrade .pane-eyebrow {
        color: #A50034;
      }
      .pane-sku {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 16px;
        font-weight: 700;
        color: #141619;
        margin-top: 2px;
        overflow-wrap: anywhere;
      }
      .pane-name {
        font-size: 12.5px;
        color: #3E434D;
        margin-top: 2px;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .mini-thumb {
        width: 64px;
        height: 64px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        padding: 4px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        cursor: zoom-in;
        flex-shrink: 0;
      }
      .mini-thumb:hover {
        border-color: #A50034;
      }
      .mini-thumb img {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        display: block;
        border: none;
        padding: 0;
      }
      .spec-boxes {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
        margin-top: auto;
      }
      .spec-box {
        min-height: 54px;
        display: flex;
        flex-direction: column;
        justify-content: center;
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 6px;
        padding: 8px 10px;
      }
      .pane.upgrade .spec-box {
        background: #F6F5F2;
      }
      .spec-box.is-advantage,
      .pane.upgrade .spec-box.is-advantage {
        background: #EDF7F3;
        border-color: #9CD7C3;
      }
      .spec-box.is-advantage .sb-val {
        color: #0D6E52;
      }
      .spec-box.is-caution,
      .pane.upgrade .spec-box.is-caution {
        background: #FEF6EC;
        border-color: #F5D0A9;
      }
      .spec-box.is-caution .sb-val {
        color: #B45309;
      }
      .sb-lbl {
        font-size: 12px;
        color: #5C626E;
        font-weight: 500;
      }
      .sb-val {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 13px;
        font-weight: 600;
        color: #141619;
        margin-top: 2px;
      }
      .deltas {
        padding: 10px 16px;
        background: #EFECE6;
        border-top: 1px solid #D6D4CE;
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
        gap: 12px;
      }
      .delta-item {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .delta-head {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 8px;
        font-size: 12px;
      }
      .delta-lbl {
        font-weight: 600;
        color: #141619;
      }
      .delta-val {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-weight: 700;
        color: #1E40AF;
      }
      .delta-val.positive { color: #0D6E52; }
      .delta-val.accent { color: #A50034; }
      .delta-val.warning { color: #B45309; }
      .bar-track {
        height: 6px;
        border-radius: 4px;
        background: #D6D4CE;
        overflow: hidden;
      }
      .bar-fill {
        height: 100%;
        border-radius: 4px;
        background: #1E40AF;
      }
      .bar-fill.positive { background: #0D6E52; }
      .bar-fill.accent { background: #A50034; }
      .bar-fill.warning { background: #B45309; }
      .delta-cap {
        font-size: 12px;
        color: #3E434D;
        line-height: 16px;
      }
      .actions {
        padding: 9px 16px;
        border-top: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        background: #FFFFFF;
      }
      @media (max-width: 720px) {
        .split { grid-template-columns: 1fr; }
        .pane.baseline { border-right: none; border-bottom: 1px solid #D6D4CE; }
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p || !p.competitor || !p.lgProduct) return '';
    const comp = p.competitor;
    const lg = p.lgProduct;
    const deltas = Array.isArray(p.deltas) ? p.deltas : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];
    const zoomPayload = lg.imageUrl
      ? { src: lg.imageUrl, alt: lg.name || lg.sku || 'LG Model', caption: `${lg.sku || ''} · ${lg.name || ''}` }
      : null;

    return litHtml`
      <section class="card">
        <div class="hdr">
          <div>
            <h3>${p.title || 'Symmetrical Competitor Crosswalk'}</h3>
            ${p.subtitle ? litHtml`<p>${p.subtitle}</p>` : ''}
          </div>
          ${p.badge ? litHtml`<span class="badge emerald">${p.badge}</span>` : ''}
        </div>
        <div class="split">
          <div class="pane baseline">
            <div class="pane-top">
              <div>
                <div class="pane-eyebrow">${comp.brand || 'Competitor'} Baseline</div>
                <div class="pane-sku">${comp.sku || ''}</div>
                <div class="pane-name">${comp.name || ''}</div>
              </div>
            </div>
            <div class="pane-pricing">
              <span class="badge mono">${comp.priceLabel || 'Reference'}</span>
            </div>
            <div class="spec-boxes">
              ${(Array.isArray(comp.specs) ? comp.specs : []).map((sp) => litHtml`
                <div class="spec-box">
                  <div class="sb-lbl">${sp?.label || ''}</div>
                  <div class="sb-val">${sp?.value || '—'}</div>
                </div>
              `)}
            </div>
          </div>
          <div class="pane upgrade">
            <div class="pane-top">
              <div>
                <div class="pane-eyebrow">LG Commercial Upgrade</div>
                <div class="pane-sku">${lg.sku || ''}</div>
                <div class="pane-name">${lg.name || ''}</div>
              </div>
              ${zoomPayload ? litHtml`
                <div class="mini-thumb" role="button" tabindex="0" title="Click to zoom"
                  @click=${() => dispatchImageZoom(this, zoomPayload)}
                  @keydown=${(ev) => handleZoomKey(this, ev, zoomPayload)}>
                  <img src=${lg.imageUrl} alt=${lg.sku || 'LG'} />
                </div>
              ` : ''}
            </div>
            <div class="pane-pricing">
              ${lg.priceLabel ? litHtml`<span class="badge crimson mono">${lg.priceLabel}</span>` : ''}
              ${lg.streetLowLabel ? litHtml`<span class="badge emerald">${lg.streetLowLabel}</span>` : ''}
            </div>
            <div class="spec-boxes">
              ${(Array.isArray(lg.specs) ? lg.specs : []).map((sp) => {
                const compSpecs = Array.isArray(comp.specs) ? comp.specs : [];
                const lbl = String(sp?.label || '').trim().toLowerCase();
                const compMatch = compSpecs.find((c) => String(c?.label || '').trim().toLowerCase() === lbl);
                const lgRaw = String(sp?.value || '');
                const compRaw = String(compMatch?.value || '');
                let isAdvantage = Boolean(sp?.advantage);
                let isCaution = Boolean(sp?.caution);
                if (!isAdvantage && !isCaution && compMatch) {
                  if (lbl.includes('energy star')) {
                    isAdvantage = lgRaw.toLowerCase().includes('certified') && !compRaw.toLowerCase().includes('certified');
                  } else {
                    const lgNum = parseFloat(lgRaw);
                    const compNum = parseFloat(compRaw);
                    if (Number.isFinite(lgNum) && Number.isFinite(compNum)) {
                      if (lbl.includes('noise') || lbl.includes('dba') || lbl.includes('energy') || lbl.includes('kwh')) {
                        isAdvantage = lgNum < compNum;
                        isCaution = lgNum > compNum;
                      } else if (lbl.includes('capacity') || lbl.includes('ft')) {
                        isAdvantage = lgNum > compNum;
                      }
                    }
                  }
                }
                return litHtml`
                  <div class="spec-box ${isAdvantage ? 'is-advantage' : (isCaution ? 'is-caution' : '')}">
                    <div class="sb-lbl">${sp?.label || ''}</div>
                    <div class="sb-val">${sp?.value || '—'}</div>
                  </div>
                `;
              })}
            </div>
          </div>
        </div>
        ${deltas.length ? litHtml`
          <div class="deltas">
            ${deltas.map((d) => {
              const dLbl = String(d?.label || '').toLowerCase();
              const dTxt = String(d?.deltaText || '').trim();
              const isAcousticIncrease = (dLbl.includes('acoustic') || dLbl.includes('noise') || dLbl.includes('dba')) && dTxt.startsWith('+');
              const tone = (d?.tone === 'warning' || isAcousticIncrease)
                ? 'warning'
                : (d?.tone === 'positive' || d?.tone === 'accent' ? d.tone : '');
              const pct = Math.max(8, Math.min(100, Number(d?.pct || 50)));
              return litHtml`
                <div class="delta-item">
                  <div class="delta-head">
                    <span class="delta-lbl">${d?.label || ''}</span>
                    <span class="delta-val ${tone}">${d?.deltaText || ''}</span>
                  </div>
                  <div class="bar-track"><div class="bar-fill ${tone}" style=${`width:${pct}%`}></div></div>
                  ${d?.caption ? litHtml`<div class="delta-cap">${d.caption}</div>` : ''}
                </div>
              `;
            })}
          </div>
        ` : ''}
        ${actions.length ? litHtml`
          <div class="actions">
            ${actions.map((act) => {
              const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
              return litHtml`<button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>${act?.label || 'Action'}</button>`;
            })}
          </div>
        ` : ''}
      </section>
    `;
  }
}

class LgClearanceFitDiagram extends A2uiLitElement {
  static tagName = 'lg-a2ui-clearance-diagram';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        overflow: hidden;
      }
      .hdr {
        padding: 13px 18px;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
      }
      .card.is-collapsed .hdr {
        border-bottom: none;
      }
      .hdr-copy {
        min-width: 0;
        flex: 1;
      }
      .hdr h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 15px;
        font-weight: 600;
        color: #141619;
      }
      .hdr p {
        margin: 3px 0 0;
        font-size: 12.5px;
        color: #5C626E;
      }
      .hdr-right {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .hdr-right > .badge {
        flex-shrink: 0;
        white-space: nowrap;
      }
      .collapse-btn {
        height: 30px;
        padding: 0 11px;
        font-size: 12px;
      }
      .grid-canvas {
        padding: 18px 20px;
        background-color: #F6F5F2;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 10px;
      }
      .svg-wrap {
        width: 100%;
        max-width: 680px;
      }
      .svg-wrap svg {
        width: 100%;
        height: auto;
        display: block;
      }
      .placeholder-box {
        width: 100%;
        max-width: 680px;
        background: #FFFFFF;
        border: 1px solid #B9B6AE;
        border-radius: 6px;
        padding: 20px 22px;
        text-align: center;
      }
      .placeholder-title {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 700;
        color: #141619;
        letter-spacing: 0.3px;
      }
      .placeholder-sub {
        margin-top: 6px;
        font-size: 12.5px;
        line-height: 18px;
        color: #3E434D;
      }
      .foot {
        padding: 11px 18px;
        border-top: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        background: #FFFFFF;
      }
      .foot-note {
        font-size: 12px;
        color: #3E434D;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
    `
  ];

  constructor() {
    super();
    this._expanded = undefined;
    this._lastStateKey = '';
  }

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const stateKey = `${p.sku || ''}:${Boolean(p.defaultCollapsed)}:${Boolean(p.collapsible)}`;
    if (stateKey !== this._lastStateKey) {
      this._lastStateKey = stateKey;
      this._expanded = !Boolean(p.defaultCollapsed);
    }
    const isExpanded = p.collapsible ? Boolean(this._expanded) : true;
    const w = typeof p.widthIn === 'number' && p.widthIn > 0 ? p.widthIn : null;
    const d = typeof p.depthIn === 'number' && p.depthIn > 0 ? p.depthIn : null;
    const h = typeof p.heightIn === 'number' && p.heightIn > 0 ? p.heightIn : null;
    const openW = typeof p.targetOpeningIn === 'number' && p.targetOpeningIn > 0 ? p.targetOpeningIn : (w ? +(w + 0.25).toFixed(2) : null);
    const doorD = typeof p.doorOpenDepthIn === 'number' && p.doorOpenDepthIn > 0 ? p.doorOpenDepthIn : null;
    const doorW = typeof p.doorOpenWidthIn === 'number' && p.doorOpenWidthIn > 0 ? p.doorOpenWidthIn : null;
    const hasOuterDims = w !== null || d !== null;
    const hasDoorSwing = doorD !== null || doorW !== null;
    const fitStatus = p.fitStatus || 'verify';
    const badgeCls = fitStatus === 'pass' ? 'emerald' : (fitStatus === 'tight' ? 'warning' : (fitStatus === 'exceed' ? 'crimson' : 'indigo'));

    // Proportional CAD plan geometry inside fixed 680px viewBox
    const alcoveLeft = 140;
    const alcoveRight = 540;
    const alcoveSpan = alcoveRight - alcoveLeft;
    let cabWidthPx = 376;
    if (w && openW) {
      const ratio = Math.min(1.06, Math.max(0.65, w / openW));
      cabWidthPx = Math.round(alcoveSpan * ratio);
    }
    const cabX = Math.round(340 - cabWidthPx / 2);
    const cabRight = cabX + cabWidthPx;
    const marginSide = w && openW ? +((openW - w) / 2).toFixed(2) : null;
    const marginTxt = marginSide !== null ? `${marginSide >= 0 ? marginSide : marginSide}" side` : 'Verify CAD';
    const cabDimTxt = `${w ? `${w}" W` : 'W: N/A'} × ${d ? `${d}" D` : 'D: N/A'}${h ? ` × ${h}" H` : ''}`;
    const alcoveLabel = openW ? `ALCOVE: ${openW}"` : 'ALCOVE: VERIFY SPEC';
    const depthLabel = d ? `${d}" D` : 'DEPTH N/A';
    const swingLabel = doorD
      ? `90° DOOR SWING (${doorD}" OPEN DEPTH)`
      : `90° DOOR SWING (${doorW}" OPEN WIDTH)`;
    const actions = Array.isArray(p.actions) ? p.actions : [];
    const summarySub = !isExpanded
      ? `${cabDimTxt}${doorW ? ` · 90° Door ${doorW}"` : ''} · ${p.marginText || p.clearanceText || ''}`
      : (p.subtitle || p.marginText || '');

    return litHtml`
      <section class="card ${isExpanded ? '' : 'is-collapsed'}">
        <div class="hdr">
          <div class="hdr-copy">
            <h3>${p.title || `Clearance Blueprint · ${p.sku || ''}`}</h3>
            ${summarySub ? litHtml`<p>${summarySub}</p>` : ''}
          </div>
          <div class="hdr-right">
            <span class="badge mono ${badgeCls}">${p.statusLabel || fitStatus.toUpperCase()}</span>
            ${p.collapsible ? litHtml`
              <button
                type="button"
                class="btn ghost collapse-btn"
                aria-expanded=${isExpanded ? 'true' : 'false'}
                @click=${() => { this._expanded = !isExpanded; this.requestUpdate(); }}
              >${isExpanded ? 'Hide CAD Plan' : 'Show CAD Plan'}</button>
            ` : ''}
          </div>
        </div>
        ${isExpanded ? litHtml`
          <div class="grid-canvas">
            ${!hasOuterDims ? litHtml`
              <div class="placeholder-box">
                <div class="placeholder-title">CAD Outer Dimensions Not Published</div>
                <div class="placeholder-sub">${p.marginText || 'Verify standard built-in cutout and manufacturer installation PDF before millwork sign-off.'}</div>
              </div>
            ` : hasDoorSwing ? litHtml`
              <div class="svg-wrap">
                <svg viewBox="0 0 680 330" xmlns="http://www.w3.org/2000/svg" role="img" aria-label=${`Top-down clearance plan for ${p.sku || 'LG appliance'}`}>
                  <rect x="128" y="42" width="12" height="168" fill="#E5E3DC" stroke="#141619" stroke-width="1"></rect>
                  <rect x="128" y="38" width="424" height="12" fill="#E5E3DC" stroke="#141619" stroke-width="1"></rect>
                  <rect x="540" y="42" width="12" height="168" fill="#E5E3DC" stroke="#141619" stroke-width="1"></rect>
                  <path d="M 140 210 L 140 50 L 540 50 L 540 210" fill="none" stroke="#141619" stroke-width="4" stroke-linecap="square"></path>
                  <line x1="140" y1="22" x2="540" y2="22" stroke="#1E40AF" stroke-width="1.5"></line>
                  <line x1="140" y1="14" x2="140" y2="30" stroke="#1E40AF" stroke-width="1.5"></line>
                  <line x1="540" y1="14" x2="540" y2="30" stroke="#1E40AF" stroke-width="1.5"></line>
                  <rect x="255" y="11" width="170" height="21" rx="4" fill="#FFFFFF" stroke="#1E40AF" stroke-width="1"></rect>
                  <text x="340" y="25" text-anchor="middle" fill="#1E40AF" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${alcoveLabel}</text>
                  <rect x=${cabX} y="60" width=${cabWidthPx} height="150" rx="3" fill="#FFFFFF" stroke=${fitStatus === 'exceed' ? '#A50034' : '#141619'} stroke-width="2"></rect>
                  <rect x=${cabX + 6} y="66" width=${Math.max(40, cabWidthPx - 12)} height="138" rx="2" fill="#F6F5F2" stroke="#B9B6AE" stroke-dasharray="4 3" stroke-width="0.9"></rect>
                  <text x="340" y="128" text-anchor="middle" fill="#141619" font-family="IBM Plex Sans, sans-serif" font-size="13.5" font-weight="700">${`LG ${p.sku || ''}`}</text>
                  <text x="340" y="148" text-anchor="middle" fill="#3E434D" font-family="JetBrains Mono, monospace" font-size="11">${cabDimTxt}</text>
                  <rect x="34" y="123" width="90" height="22" rx="4" fill=${fitStatus === 'exceed' ? '#FDF2F4' : '#EDF7F3'} stroke=${fitStatus === 'exceed' ? '#F5A8BC' : '#9CD7C3'}></rect>
                  <text x="79" y="138" text-anchor="middle" fill=${fitStatus === 'exceed' ? '#A50034' : '#0D6E52'} font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${marginTxt}</text>
                  <rect x=${cabX} y="210" width="9" height="96" fill="#FFFFFF" stroke="#1E40AF" stroke-width="1.5"></rect>
                  <path d=${`M ${cabX} 306 A 96 96 0 0 0 ${cabX + 96} 210`} fill="none" stroke="#1E40AF" stroke-dasharray="5 4" stroke-width="1.5"></path>
                  <rect x=${cabRight - 9} y="210" width="9" height="96" fill="#FFFFFF" stroke="#1E40AF" stroke-width="1.5"></rect>
                  <path d=${`M ${cabRight} 306 A 96 96 0 0 1 ${cabRight - 96} 210`} fill="none" stroke="#1E40AF" stroke-dasharray="5 4" stroke-width="1.5"></path>
                  <text x="340" y="258" text-anchor="middle" fill="#1E40AF" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">${swingLabel}</text>
                  <text x="340" y="276" text-anchor="middle" fill="#3E434D" font-family="IBM Plex Sans, sans-serif" font-size="11">${p.marginText || ''}</text>
                  <line x1="570" y1="60" x2="570" y2="210" stroke="#1E40AF" stroke-width="1.5"></line>
                  <line x1="562" y1="60" x2="578" y2="60" stroke="#1E40AF" stroke-width="1.5"></line>
                  <line x1="562" y1="210" x2="578" y2="210" stroke="#1E40AF" stroke-width="1.5"></line>
                  <rect x="582" y="123" width="84" height="22" rx="4" fill="#FFFFFF" stroke="#1E40AF" stroke-width="1"></rect>
                  <text x="624" y="138" text-anchor="middle" fill="#1E40AF" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${depthLabel}</text>
                </svg>
              </div>
            ` : litHtml`
              <div class="svg-wrap">
                <svg viewBox="0 0 680 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label=${`Top-down cabinet plan for ${p.sku || 'LG appliance'}`}>
                  <rect x="128" y="42" width="12" height="168" fill="#E5E3DC" stroke="#141619" stroke-width="1"></rect>
                  <rect x="128" y="38" width="424" height="12" fill="#E5E3DC" stroke="#141619" stroke-width="1"></rect>
                  <rect x="540" y="42" width="12" height="168" fill="#E5E3DC" stroke="#141619" stroke-width="1"></rect>
                  <path d="M 140 210 L 140 50 L 540 50 L 540 210" fill="none" stroke="#141619" stroke-width="4" stroke-linecap="square"></path>
                  <line x1="140" y1="22" x2="540" y2="22" stroke="#1E40AF" stroke-width="1.5"></line>
                  <line x1="140" y1="14" x2="140" y2="30" stroke="#1E40AF" stroke-width="1.5"></line>
                  <line x1="540" y1="14" x2="540" y2="30" stroke="#1E40AF" stroke-width="1.5"></line>
                  <rect x="255" y="11" width="170" height="21" rx="4" fill="#FFFFFF" stroke="#1E40AF" stroke-width="1"></rect>
                  <text x="340" y="25" text-anchor="middle" fill="#1E40AF" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${alcoveLabel}</text>
                  <rect x=${cabX} y="60" width=${cabWidthPx} height="150" rx="3" fill="#FFFFFF" stroke=${fitStatus === 'exceed' ? '#A50034' : '#141619'} stroke-width="2"></rect>
                  <rect x=${cabX + 6} y="66" width=${Math.max(40, cabWidthPx - 12)} height="138" rx="2" fill="#F6F5F2" stroke="#B9B6AE" stroke-dasharray="4 3" stroke-width="0.9"></rect>
                  <text x="340" y="128" text-anchor="middle" fill="#141619" font-family="IBM Plex Sans, sans-serif" font-size="13.5" font-weight="700">${`LG ${p.sku || ''}`}</text>
                  <text x="340" y="148" text-anchor="middle" fill="#3E434D" font-family="JetBrains Mono, monospace" font-size="11">${cabDimTxt}</text>
                  <rect x="34" y="123" width="90" height="22" rx="4" fill=${fitStatus === 'exceed' ? '#FDF2F4' : '#EDF7F3'} stroke=${fitStatus === 'exceed' ? '#F5A8BC' : '#9CD7C3'}></rect>
                  <text x="79" y="138" text-anchor="middle" fill=${fitStatus === 'exceed' ? '#A50034' : '#0D6E52'} font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${marginTxt}</text>
                  <text x="340" y="234" text-anchor="middle" fill="#5C626E" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">DOOR-SWING CLEARANCE NOT PUBLISHED — VERIFY SPEC PDF</text>
                  <line x1="570" y1="60" x2="570" y2="210" stroke="#1E40AF" stroke-width="1.5"></line>
                  <line x1="562" y1="60" x2="578" y2="60" stroke="#1E40AF" stroke-width="1.5"></line>
                  <line x1="562" y1="210" x2="578" y2="210" stroke="#1E40AF" stroke-width="1.5"></line>
                  <rect x="582" y="123" width="84" height="22" rx="4" fill="#FFFFFF" stroke="#1E40AF" stroke-width="1"></rect>
                  <text x="624" y="138" text-anchor="middle" fill="#1E40AF" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${depthLabel}</text>
                </svg>
              </div>
            `}
          </div>
          <div class="foot">
            <span class="foot-note">${p.clearanceText || 'Verify official CAD spec sheet before PO release.'}</span>
            ${actions.length ? litHtml`
              <div class="actions">
                ${actions.map((act) => {
                  const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
                  return litHtml`<button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>${act?.label || 'Action'}</button>`;
                })}
              </div>
            ` : ''}
          </div>
        ` : ''}
      </section>
    `;
  }
}

class LgTcoBarChart extends A2uiLitElement {
  static tagName = 'lg-a2ui-tco-chart';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        padding: 16px 20px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .hdr {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .hdr h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 16px;
        font-weight: 600;
        color: #141619;
      }
      .hdr p {
        margin: 3px 0 0;
        font-size: 12.5px;
        color: #5C626E;
      }
      .legend {
        display: flex;
        align-items: center;
        gap: 14px;
        font-size: 12px;
        color: #3E434D;
      }
      .leg-item {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .swatch {
        width: 11px;
        height: 11px;
        border-radius: 4px;
        display: inline-block;
      }
      .swatch.primary { background: #A50034; }
      .swatch.secondary { background: #1E40AF; }
      .bars {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .row {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .row-top {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        font-size: 12.5px;
      }
      .row-left {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 7px;
      }
      .row-lbl {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-weight: 700;
        color: #141619;
      }
      .row-sub {
        font-size: 12px;
        color: #5C626E;
      }
      .row-total {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-weight: 700;
        color: #141619;
      }
      .track {
        width: 100%;
        height: 28px;
        background: #F6F5F2;
        border: 1px solid #D6D4CE;
        border-radius: 4px;
        overflow: hidden;
        display: flex;
      }
      .seg {
        height: 100%;
        display: flex;
        align-items: center;
        padding: 0 9px;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 600;
        color: #FFFFFF;
        white-space: nowrap;
        overflow: hidden;
      }
      .seg.primary { background: #A50034; min-width: 0; }
      .seg.primary.dim { background: #C82353; }
      .seg.secondary { background: #1E40AF; min-width: fit-content; flex-shrink: 0; padding: 0 8px; }
      .foot {
        font-size: 12px;
        color: #5C626E;
        border-top: 1px solid #E5E3DC;
        padding-top: 8px;
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    const series = Array.isArray(p?.series) ? p.series : [];
    if (!series.length) return '';
    const maxVal = Math.max(...series.map((s) => Number(s?.totalUsd || 0)), 1);
    const hasSecondary = series.some((s) => Number(s?.secondaryValueUsd || 0) > 0);
    const firstPrimaryLbl = series[0]?.primaryLabel || 'Equipment Net';
    const firstSecondaryLbl = series[0]?.secondaryLabel || '5-Yr Energy';

    return litHtml`
      <section class="card">
        <div class="hdr">
          <div>
            <h3>${p.title || 'Total Cost of Ownership & Volume Tiers'}</h3>
            ${p.subtitle ? litHtml`<p>${p.subtitle}</p>` : ''}
          </div>
          <div class="legend">
            <span class="leg-item"><span class="swatch primary"></span>${firstPrimaryLbl}</span>
            ${hasSecondary ? litHtml`<span class="leg-item"><span class="swatch secondary"></span>${firstSecondaryLbl}</span>` : ''}
          </div>
        </div>
        <div class="bars">
          ${series.map((s) => {
            const prim = Math.max(0, Number(s?.primaryValueUsd || 0));
            const sec = Math.max(0, Number(s?.secondaryValueUsd || 0));
            const tot = Math.max(prim + sec, Number(s?.totalUsd || 0));
            const primPct = Math.max(10, Math.round((prim / maxVal) * 100));
            const secPct = sec > 0 ? Math.max(6, Math.round((sec / maxVal) * 100)) : 0;
            return litHtml`
              <div class="row">
                <div class="row-top">
                  <div class="row-left">
                    <span class="row-lbl">${s?.label || ''}</span>
                    ${s?.badge ? litHtml`<span class="badge emerald">${s.badge}</span>` : ''}
                    ${s?.sublabel ? litHtml`<span class="row-sub">${s.sublabel}</span>` : ''}
                  </div>
                  <span class="row-total">$${Math.round(tot).toLocaleString('en-US')}</span>
                </div>
                <div class="track">
                  <div class="seg primary ${s?.highlight ? '' : 'dim'}" style=${`width:${primPct}%`}>
                    $${Math.round(prim).toLocaleString('en-US')}
                  </div>
                  ${sec > 0 ? litHtml`
                    <div class="seg secondary" style=${`width:${secPct}%`}>
                      $${Math.round(sec).toLocaleString('en-US')}
                    </div>
                  ` : ''}
                </div>
              </div>
            `;
          })}
        </div>
        ${p.footnote ? litHtml`<div class="foot">${p.footnote}</div>` : ''}
      </section>
    `;
  }
}

class LgComplianceCallout extends A2uiLitElement {
  static tagName = 'lg-a2ui-compliance-callout';
  static styles = [
    SHARED_STYLES,
    litCss`
      .banner {
        background: #EFF4FF;
        border: 1px solid #AEC0F2;
        border-radius: 8px;
        padding: 11px 16px;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .banner.positive { background: #EDF7F3; border-color: #9CD7C3; }
      .banner.warning { background: #FEF6EC; border-color: #F5D0A9; }
      .banner.crimson { background: #FDF2F4; border-color: #F5A8BC; }
      .copy {
        flex: 1;
        min-width: 240px;
      }
      .top {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 14px;
        font-weight: 600;
        color: #141619;
      }
      p {
        margin: 4px 0 0;
        font-size: 12.5px;
        line-height: 18px;
        color: #3E434D;
      }
      .pills {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: flex-start;
        flex-shrink: 0;
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p || !p.title) return '';
    const tone = ['info', 'positive', 'warning', 'crimson'].includes(p.tone) ? p.tone : 'info';
    const badgeTone = tone === 'positive' ? 'emerald' : (tone === 'warning' ? 'warning' : (tone === 'crimson' ? 'crimson' : 'indigo'));
    const pills = Array.isArray(p.pills) ? p.pills : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];

    return litHtml`
      <section class="banner ${tone}">
        <div class="copy">
          <div class="top">
            <h3>${p.title}</h3>
            ${p.badge ? litHtml`<span class="badge ${badgeTone}">${p.badge}</span>` : ''}
          </div>
          ${p.message ? litHtml`<p>${p.message}</p>` : ''}
        </div>
        ${(pills.length || actions.length) ? litHtml`
          <div class="pills">
            ${pills.map((pl) => {
              const pt = ['crimson', 'emerald', 'indigo', 'warning'].includes(pl?.tone) ? pl.tone : '';
              return litHtml`<span class="badge ${pt}">${pl?.text || ''}</span>`;
            })}
            ${actions.map((act) => {
              const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
              return litHtml`<button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>${act?.label || 'Action'}</button>`;
            })}
          </div>
        ` : ''}
      </section>
    `;
  }
}

function fmtUsd(val, decimals = 0) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '$0';
  return '$' + num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

class LgUnitMixSuiteMatrix extends A2uiLitElement {
  static tagName = 'lg-a2ui-unit-mix-matrix';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        overflow: visible;
      }
      .hdr {
        padding: 15px 18px;
        border-bottom: 1px solid #D6D4CE;
        border-radius: 8px 8px 0 0;
        background: #FFFFFF;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .hdr-copy {
        flex: 1;
        min-width: min(240px, 100%);
      }
      .hdr h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 16px;
        font-weight: 600;
        letter-spacing: -0.015em;
        color: #141619;
      }
      .hdr p {
        margin: 4px 0 0;
        font-size: 12.5px;
        line-height: 18px;
        color: #5C626E;
      }
      .hdr > .badge {
        flex-shrink: 0;
      }
      .ctrl-ribbon {
        padding: 11px 18px;
        background: #F6F5F2;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
      }
      .ctrl-group {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .ctrl-lbl {
        font-size: 12px;
        font-weight: 600;
        color: #3E434D;
      }
      .swatch-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .swatch-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 28px;
        padding: 0 10px 0 7px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        color: #3E434D;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: border-color 150ms ease-out, background-color 150ms ease-out;
      }
      .swatch-btn:hover {
        border-color: #B9B6AE;
        background: #EFECE6;
      }
      .swatch-btn.active {
        border-color: #A50034;
        background: #FDF2F4;
        color: #141619;
      }
      .swatch-dot {
        width: 12px;
        height: 12px;
        border-radius: 4px;
        border: 1px solid rgba(20, 22, 25, 0.22);
        flex-shrink: 0;
      }
      .seg-pills {
        display: inline-flex;
        border: 1px solid #D6D4CE;
        border-radius: 6px;
        background: #FFFFFF;
        overflow: hidden;
      }
      .seg-pill {
        border: none;
        background: transparent;
        padding: 5px 10px;
        font-size: 12px;
        font-weight: 600;
        color: #3E434D;
        cursor: pointer;
        border-right: 1px solid #E5E3DC;
        white-space: nowrap;
        transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1), color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .seg-pill:last-child {
        border-right: none;
      }
      .seg-pill:hover {
        background: #EFECE6;
        color: #141619;
      }
      .seg-pill.active {
        background: #141619;
        color: #FFFFFF;
      }
      .seg-pill.active:hover {
        background: #262A31;
        color: #FFFFFF;
      }
      .acc-all-btn {
        height: 28px;
        padding: 0 10px;
        font-size: 12px;
      }
      .typologies {
        padding: 14px 18px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .typ-card {
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        background: #FFFFFF;
        overflow: hidden;
      }
      .typ-head {
        padding: 10px 14px;
        background: #F6F5F2;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .typ-card.is-collapsed .typ-head {
        border-bottom: none;
      }
      .typ-left {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        min-width: 0;
      }
      .typ-toggle {
        width: 26px;
        height: 26px;
        border-radius: 6px;
        border: 1px solid #87837A;
        background: #FFFFFF;
        color: #141619;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1), border-color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .typ-toggle:hover {
        background: #EFECE6;
        border-color: #B9B6AE;
      }
      .typ-title {
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 14px;
        font-weight: 600;
        color: #141619;
      }
      .typ-right {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
      }
      .stepper {
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
        border: 1px solid #87837A;
        border-radius: 6px;
        background: #FFFFFF;
        height: 30px;
        overflow: hidden;
        white-space: nowrap;
      }
      .step-btn {
        width: 28px;
        height: 100%;
        flex-shrink: 0;
        border: none;
        background: transparent;
        font-size: 14px;
        font-weight: 700;
        color: #141619;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .step-btn:hover {
        background: #EFECE6;
      }
      .step-val {
        min-width: 48px;
        padding: 0 8px;
        line-height: 28px;
        text-align: center;
        white-space: nowrap;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 700;
        color: #141619;
        border-left: 1px solid #D6D4CE;
        border-right: 1px solid #D6D4CE;
      }
      .typ-prices {
        text-align: right;
        line-height: 1.3;
        min-width: 112px;
      }
      .typ-per {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        color: #5C626E;
      }
      .typ-sub {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 13.5px;
        font-weight: 700;
        color: #141619;
      }
      .slots-grid {
        padding: 12px 14px;
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 10px;
      }
      :host([data-layout="medium"]) .slots-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      :host([data-layout="compact"]) .slots-grid {
        grid-template-columns: 1fr;
      }
      @media (max-width: 900px) {
        .slots-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      @media (max-width: 540px) {
        .slots-grid {
          grid-template-columns: 1fr;
        }
      }
      .slot-card {
        border: 1px solid #E5E3DC;
        border-radius: 6px;
        background: #FFFFFF;
        padding: 10px 11px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 8px;
        min-width: 0;
      }
      .slot-cat {
        font-size: 12px;
        font-weight: 600;
        color: #A50034;
      }
      .slot-top {
        display: flex;
        align-items: flex-start;
        gap: 9px;
        min-width: 0;
      }
      .slot-thumb {
        width: 50px;
        height: 50px;
        flex-shrink: 0;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        padding: 3px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        cursor: zoom-in;
      }
      .slot-thumb:hover {
        border-color: #A50034;
      }
      .slot-thumb img {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        display: block;
      }
      .slot-meta {
        min-width: 0;
        flex: 1;
      }
      .slot-sku {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12.5px;
        font-weight: 700;
        color: #141619;
        overflow-wrap: break-word;
      }
      .slot-name {
        font-size: 12px;
        line-height: 16px;
        color: #3E434D;
        margin-top: 2px;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .slot-specs-rail {
        font-size: 12px;
        line-height: 16px;
        color: #5C626E;
        border-top: 1px solid #E5E3DC;
        padding-top: 6px;
      }
      .slot-foot {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding-top: 6px;
        border-top: 1px solid #E5E3DC;
      }
      .slot-price-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 6px;
      }
      .slot-net {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12.5px;
        font-weight: 700;
        color: #0D6E52;
      }
      .slot-list {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        color: #5C626E;
        text-decoration: line-through;
      }
      .slot-select {
        width: 100%;
      }
      .cost-bridge {
        padding: 13px 18px;
        background: #F6F5F2;
        border-top: 1px solid #D6D4CE;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .bridge-title {
        font-size: 12px;
        font-weight: 600;
        color: #141619;
        margin-bottom: 2px;
      }
      .bridge-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 12px;
        font-size: 12.5px;
        color: #3E434D;
        padding: 3px 0;
        border-bottom: 1px solid #E5E3DC;
      }
      .bridge-row.total {
        border-bottom: none;
        border-top: 1px solid #B9B6AE;
        padding-top: 7px;
        margin-top: 2px;
        font-weight: 700;
        color: #141619;
      }
      .bridge-val {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-weight: 600;
        color: #141619;
        text-align: right;
        white-space: nowrap;
      }
      .bridge-row.total .bridge-val {
        color: #A50034;
        font-size: 14px;
      }
      .sticky-dock {
        position: sticky;
        bottom: 0;
        z-index: 10;
        background: #FFFFFF;
        border-top: 2px solid #D6D4CE;
        border-radius: 0 0 8px 8px;
        box-shadow: 0 -4px 14px rgba(20, 22, 25, 0.08);
      }
      .summary-bar {
        padding: 10px 18px;
        background: #FFFFFF;
        border-bottom: 1px solid #E5E3DC;
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 10px;
      }
      :host([data-layout="medium"]) .summary-bar {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      :host([data-layout="compact"]) .summary-bar {
        grid-template-columns: 1fr;
      }
      @media (max-width: 760px) {
        .summary-bar {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      .sum-cell {
        border-left: 2px solid #E5E3DC;
        padding: 2px 0 2px 10px;
        min-width: 0;
      }
      .sum-cell:first-child {
        border-left: none;
        padding-left: 0;
      }
      .sum-lbl {
        font-size: 12px;
        font-weight: 600;
        color: #5C626E;
      }
      .sum-val {
        margin-top: 2px;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 15px;
        font-weight: 700;
        color: #141619;
        overflow-wrap: anywhere;
      }
      .sum-val.accent { color: #A50034; }
      .sum-val.positive { color: #0D6E52; }
      .sum-cap {
        margin-top: 2px;
        font-size: 12px;
        color: #5C626E;
        line-height: 15px;
      }
      .actions-bar {
        padding: 10px 18px;
        background: #FFFFFF;
        border-radius: 0 0 8px 8px;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .rebate-note {
        font-size: 12px;
        color: #3E434D;
      }
      .btn-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      @media (max-height: 780px) {
        .sticky-dock .summary-bar {
          padding: 7px 14px;
          gap: 8px;
        }
        .sticky-dock .sum-val {
          font-size: 13px;
          white-space: nowrap;
        }
        .sticky-dock .sum-cap {
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .sticky-dock .actions-bar {
          padding: 7px 14px;
          flex-wrap: nowrap;
          gap: 8px;
        }
        .sticky-dock .rebate-note {
          flex: 1;
          min-width: 0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .sticky-dock .btn-row {
          flex-shrink: 0;
          flex-wrap: nowrap;
        }
      }
    `
  ];

  constructor() {
    super();
    this._collapsedIds = new Set();
  }

  connectedCallback() {
    super.connectedCallback();
    this._disconnectLayout = bindResponsiveLayout(this, 800, 440);
  }

  firstUpdated(changed) {
    super.firstUpdated?.(changed);
    if (!this.dataset.layout) {
      this._disconnectLayout?.();
      this._disconnectLayout = bindResponsiveLayout(this, 800, 440);
    }
  }

  disconnectedCallback() {
    this._disconnectLayout?.();
    this._disconnectLayout = null;
    super.disconnectedCallback();
  }

  updated(changed) {
    super.updated?.(changed);
    syncSelectedOptions(this.renderRoot);
  }

  render() {
    const p = this.controller?.props;
    if (!p || !Array.isArray(p.typologies) || !p.typologies.length) return '';
    const typologies = p.typologies;
    const summary = p.summary || {};
    const finishOptions = Array.isArray(p.finishOptions) ? p.finishOptions : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];
    const installPlan = summary.installPlan || 'standard';
    const warrantyPlan = summary.warrantyPlan || 'standard_1yr';
    const installLabel = installPlan === 'white_glove' ? 'White Glove ($240/u)' : (installPlan === 'drop_ship' ? 'Drop Ship ($0)' : 'Standard ($145/u)');
    const warrantyLabel = warrantyPlan === 'pro_5yr' ? 'Pro 5-Yr ($160/u)' : (warrantyPlan === 'pro_3yr' ? 'Pro 3-Yr ($85/u)' : '1-Yr Included');
    const allCollapsed = typologies.every((t) => this._collapsedIds.has(t.id));

    const dispatchMix = (patch) => {
      dispatchCustomAction(this, {
        actionName: 'update_suite_mix',
        label: 'Update Suite BOM Mix',
        context: {
          installPlan,
          warrantyPlan,
          ...patch
        }
      });
    };

    const toggleTypology = (tid) => {
      if (this._collapsedIds.has(tid)) this._collapsedIds.delete(tid);
      else this._collapsedIds.add(tid);
      this.requestUpdate();
    };

    const toggleAllTypologies = () => {
      if (allCollapsed) {
        this._collapsedIds.clear();
      } else {
        for (const t of typologies) this._collapsedIds.add(t.id);
      }
      this.requestUpdate();
    };

    return litHtml`
      <section class="card">
        <div class="hdr">
          <div class="hdr-copy">
            <h3>${p.title || 'Building Unit-Mix Suite BOM & Package Quote'}</h3>
            ${p.subtitle ? litHtml`<p>${p.subtitle}</p>` : ''}
          </div>
          ${p.badge ? litHtml`<span class="badge crimson">${p.badge}</span>` : ''}
        </div>

        <div class="ctrl-ribbon">
          ${finishOptions.length ? litHtml`
            <div class="ctrl-group">
              <span class="ctrl-lbl">Finish Lock</span>
              <div class="swatch-row">
                ${finishOptions.map((opt) => litHtml`
                  <button
                    type="button"
                    class="swatch-btn ${opt.value === p.finishFamily ? 'active' : ''}"
                    title=${`Lock suite finish to ${opt.label}`}
                    @click=${() => dispatchCustomAction(this, {
                      actionName: 'align_suite_finish',
                      label: `Lock Finish: ${opt.label}`,
                      context: { finishFamily: opt.value }
                    })}
                  >
                    <span class="swatch-dot" style=${`background:${opt.swatchHex || '#B9B6AE'}`}></span>
                    <span>${opt.label}</span>
                  </button>
                `)}
              </div>
            </div>
          ` : ''}

          <div class="ctrl-group">
            <span class="ctrl-lbl">Install</span>
            <div class="seg-pills" role="group" aria-label="Install Plan">
              ${[
                ['drop_ship', 'Drop Ship'],
                ['standard', 'Standard'],
                ['white_glove', 'White Glove']
              ].map(([val, lbl]) => litHtml`
                <button
                  type="button"
                  class="seg-pill ${installPlan === val ? 'active' : ''}"
                  @click=${() => dispatchMix({ installPlan: val })}
                >${lbl}</button>
              `)}
            </div>
            <span class="ctrl-lbl" style="margin-left:4px;">Warranty</span>
            <div class="seg-pills" role="group" aria-label="Warranty Plan">
              ${[
                ['standard_1yr', '1-Yr'],
                ['pro_3yr', 'Pro 3-Yr'],
                ['pro_5yr', 'Pro 5-Yr']
              ].map(([val, lbl]) => litHtml`
                <button
                  type="button"
                  class="seg-pill ${warrantyPlan === val ? 'active' : ''}"
                  @click=${() => dispatchMix({ warrantyPlan: val })}
                >${lbl}</button>
              `)}
            </div>
            <button
              type="button"
              class="btn ghost acc-all-btn"
              @click=${toggleAllTypologies}
            >${allCollapsed ? 'Expand All Typologies' : 'Collapse All Typologies'}</button>
          </div>
        </div>

        <div class="typologies">
          ${typologies.map((typ) => {
            const units = Math.max(1, Number(typ.units || 1));
            const stepDelta = units >= 20 ? 5 : 1;
            const slots = Array.isArray(typ.slots) ? typ.slots : [];
            const isCollapsed = this._collapsedIds.has(typ.id);
            return litHtml`
              <div class="typ-card ${isCollapsed ? 'is-collapsed' : ''}">
                <div class="typ-head">
                  <div class="typ-left">
                    <button
                      type="button"
                      class="typ-toggle"
                      aria-expanded=${isCollapsed ? 'false' : 'true'}
                      aria-label=${`${isCollapsed ? 'Expand' : 'Collapse'} ${typ.label || 'typology'} slots`}
                      @click=${() => toggleTypology(typ.id)}
                    >${isCollapsed ? '▸' : '▾'}</button>
                    <span class="typ-title">${typ.label || 'Unit Typology'}</span>
                    ${typ.badge ? litHtml`<span class="badge indigo">${typ.badge}</span>` : ''}
                  </div>
                  <div class="typ-right">
                    <div class="stepper" aria-label=${`Units for ${typ.label || typ.id}`}>
                      <button
                        type="button"
                        class="step-btn"
                        aria-label="Decrease units"
                        @click=${() => dispatchMix({ typologyId: typ.id, units: Math.max(1, units - stepDelta) })}
                      >−</button>
                      <span class="step-val">${units}u</span>
                      <button
                        type="button"
                        class="step-btn"
                        aria-label="Increase units"
                        @click=${() => dispatchMix({ typologyId: typ.id, units: Math.min(500, units + stepDelta) })}
                      >+</button>
                    </div>
                    <div class="typ-prices">
                      <div class="typ-per">${fmtUsd(typ.perUnitNetUsd)}/unit suite</div>
                      <div class="typ-sub">${fmtUsd(typ.subtotalNetUsd)} net</div>
                    </div>
                  </div>
                </div>

                ${!isCollapsed ? litHtml`
                  <div class="slots-grid">
                    ${slots.map((sl) => {
                      const alts = Array.isArray(sl.alternatives) ? sl.alternatives : [];
                      const tags = Array.isArray(sl.badges) ? sl.badges : [];
                      const specLine = [sl.widthLabel, sl.colorLabel, ...tags.slice(0, 2)].filter(Boolean).join(' · ');
                      const zoomPayload = sl.imageUrl
                        ? { src: sl.imageUrl, alt: sl.name || sl.sku, caption: `${sl.sku} · ${sl.name || ''}` }
                        : null;
                      return litHtml`
                        <div class="slot-card">
                          <div>
                            <div class="slot-cat">${sl.category || 'Appliance'}</div>
                            <div class="slot-top" style="margin-top:6px;">
                              ${zoomPayload ? litHtml`
                                <div
                                  class="slot-thumb"
                                  role="button"
                                  tabindex="0"
                                  title="Click to zoom"
                                  @click=${() => dispatchImageZoom(this, zoomPayload)}
                                  @keydown=${(ev) => handleZoomKey(this, ev, zoomPayload)}
                                ><img src=${sl.imageUrl} alt=${sl.sku || 'LG'} /></div>
                              ` : ''}
                              <div class="slot-meta">
                                <div class="slot-sku">${sl.sku || ''}</div>
                                <div class="slot-name">${sl.name || ''}</div>
                              </div>
                            </div>
                          </div>
                          ${specLine ? litHtml`<div class="slot-specs-rail">${specLine}</div>` : ''}
                          <div class="slot-foot">
                            <div class="slot-price-row">
                              <span class="slot-net">${fmtUsd(sl.unitNetUsd)}/u</span>
                              ${Number(sl.unitListUsd) > Number(sl.unitNetUsd)
                                ? litHtml`<span class="slot-list">${fmtUsd(sl.unitListUsd)}</span>`
                                : ''}
                            </div>
                            ${alts.length > 1 ? litHtml`
                              <select
                                class="slot-select mono-select"
                                aria-label=${`Swap ${sl.category} model for ${typ.label}`}
                                data-selected=${sl.sku || ''}
                                @change=${(ev) => dispatchCustomAction(this, {
                                  actionName: 'swap_suite_slot',
                                  label: `Swap ${sl.category} to ${ev.target.value}`,
                                  context: {
                                    typologyId: typ.id,
                                    category: sl.category,
                                    sku: ev.target.value
                                  }
                                })}
                              >
                                ${alts.map((alt) => litHtml`
                                  <option value=${alt.sku} ?selected=${alt.sku === sl.sku}>
                                    ${alt.sku}${alt.deltaUsd ? ` (${alt.deltaUsd > 0 ? '+' : '-'}$${Math.abs(Math.round(alt.deltaUsd))})` : ' (Current)'}
                                  </option>
                                `)}
                              </select>
                            ` : ''}
                          </div>
                        </div>
                      `;
                    })}
                  </div>
                ` : ''}
              </div>
            `;
          })}
        </div>

        <div class="cost-bridge" aria-label="4-Line Cost Reconciliation Bridge">
          <div class="bridge-title">Project Cost Reconciliation Bridge (Typology Subtotals → Locked Total)</div>
          <div class="bridge-row">
            <span>1. Equipment Net (${summary.totalUnits || 0} Units · ${summary.effectiveDiscountPct || 0}% Off List)</span>
            <span class="bridge-val">${fmtUsd(summary.equipmentNetUsd || 0, 2)}</span>
          </div>
          <div class="bridge-row">
            <span>2. Commercial Installation (${installLabel})</span>
            <span class="bridge-val">+${fmtUsd(summary.installFeeUsd || 0, 2)}</span>
          </div>
          <div class="bridge-row">
            <span>3. Commercial Warranty (${warrantyLabel})${Number(summary.surveyFeeUsd || 0) > 0 ? ' + Site Survey' : ''}</span>
            <span class="bridge-val">+${fmtUsd(Number(summary.warrantyFeeUsd || 0) + Number(summary.surveyFeeUsd || 0), 2)}</span>
          </div>
          <div class="bridge-row">
            <span>4. Estimated Sales Tax (8.25%)</span>
            <span class="bridge-val">+${fmtUsd(summary.taxUsd || 0, 2)}</span>
          </div>
          <div class="bridge-row total">
            <span>Locked Project Total (USD)</span>
            <span class="bridge-val">${fmtUsd(summary.totalUsd || 0, 2)}</span>
          </div>
        </div>

        <div class="sticky-dock">
          <div class="summary-bar">
            <div class="sum-cell">
              <div class="sum-lbl">Building Scale</div>
              <div class="sum-val">${summary.totalUnits || 0} Units</div>
              <div class="sum-cap">${summary.totalAppliances || 0} total appliances</div>
            </div>
            <div class="sum-cell">
              <div class="sum-lbl">Package Discount</div>
              <div class="sum-val positive">${summary.effectiveDiscountPct || 0}% Off</div>
              <div class="sum-cap">${summary.baseTierPct || 0}% Volume + ${summary.suiteBonusPct || 0}% Full-Suite</div>
            </div>
            <div class="sum-cell">
              <div class="sum-lbl">Logistics & Energy</div>
              <div class="sum-val">${summary.freightLabel || 'Standard LTL'}</div>
              <div class="sum-cap">${summary.energyLabel || 'Verified ENERGY STAR mix'}</div>
            </div>
            <div class="sum-cell">
              <div class="sum-lbl">Locked Project Total</div>
              <div class="sum-val accent">${fmtUsd(summary.totalUsd || 0, 2)}</div>
              <div class="sum-cap">${summary.retailSavingsLabel || 'Includes install, warranty & 8.25% tax'}</div>
            </div>
          </div>

          <div class="actions-bar">
            <div class="rebate-note">${summary.rebateLabel || 'All lines eligible for 2026 LG ThinQ Extended Warranty through 12/31/2026.'}</div>
            ${actions.length ? litHtml`
              <div class="btn-row">
                ${actions.map((act) => {
                  const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
                  return litHtml`<button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>${act?.label || 'Action'}</button>`;
                })}
              </div>
            ` : ''}
          </div>
        </div>
      </section>
    `;
  }
}

class LgRfpSubstitutionBoard extends A2uiLitElement {
  static tagName = 'lg-a2ui-rfp-ve-board';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        overflow: hidden;
      }
      .hdr {
        padding: 15px 18px;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .hdr-copy {
        flex: 1;
        min-width: min(240px, 100%);
      }
      .hdr h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 16px;
        font-weight: 600;
        color: #141619;
      }
      .hdr p {
        margin: 4px 0 0;
        font-size: 12.5px;
        color: #5C626E;
      }
      .ve-strip {
        padding: 12px 18px;
        background: #F6F5F2;
        border-bottom: 1px solid #D6D4CE;
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 10px;
      }
      :host([data-layout="medium"]) .ve-strip {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      :host([data-layout="compact"]) .ve-strip {
        grid-template-columns: 1fr;
      }
      @media (max-width: 720px) {
        .ve-strip {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      .ve-stat {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 6px;
        padding: 9px 12px;
        min-width: 0;
      }
      .ve-lbl {
        font-size: 12px;
        font-weight: 600;
        color: #5C626E;
      }
      .ve-val {
        margin-top: 3px;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 15px;
        font-weight: 700;
        color: #141619;
      }
      .ve-val.positive { color: #0D6E52; }
      .ve-val.accent { color: #A50034; }
      .ve-cap {
        margin-top: 2px;
        font-size: 12px;
        color: #5C626E;
      }
      .stepper-inline {
        margin-top: 4px;
        display: inline-flex;
        align-items: center;
        max-width: 100%;
        border: 1px solid #87837A;
        border-radius: 6px;
        background: #FFFFFF;
        height: 28px;
        overflow: hidden;
        white-space: nowrap;
      }
      .step-btn {
        width: 26px;
        height: 100%;
        flex-shrink: 0;
        border: none;
        background: transparent;
        font-weight: 700;
        color: #141619;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .step-btn:hover { background: #EFECE6; }
      .step-num {
        padding: 0 8px;
        line-height: 26px;
        white-space: nowrap;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 700;
        border-left: 1px solid #D6D4CE;
        border-right: 1px solid #D6D4CE;
      }
      .rows {
        padding: 14px 18px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .ve-row {
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        background: #FFFFFF;
        display: grid;
        grid-template-columns: minmax(0, 1fr) 176px minmax(0, 1.2fr);
        overflow: hidden;
      }
      .ve-row.is-locked {
        border-color: #0D6E52;
        box-shadow: 0 0 0 1px rgba(13, 110, 82, 0.16);
      }
      :host([data-layout="medium"]) .ve-row,
      :host([data-layout="compact"]) .ve-row {
        grid-template-columns: 1fr;
      }
      @media (max-width: 640px) {
        .ve-row {
          grid-template-columns: 1fr;
        }
      }
      .pane-comp {
        background: #F6F5F2;
        padding: 12px 14px;
        border-right: 1px solid #D6D4CE;
        min-width: 0;
      }
      .pane-bridge {
        padding: 12px;
        background: #EFECE6;
        border-right: 1px solid #D6D4CE;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 6px;
        min-width: 0;
      }
      .pane-bridge .badge {
        width: fit-content;
        max-width: 100%;
        align-self: flex-start;
        white-space: normal;
      }
      .pane-lg {
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-width: 0;
      }
      :host([data-layout="medium"]) .pane-comp,
      :host([data-layout="medium"]) .pane-bridge,
      :host([data-layout="compact"]) .pane-comp,
      :host([data-layout="compact"]) .pane-bridge {
        border-right: none;
        border-bottom: 1px solid #D6D4CE;
      }
      @media (max-width: 640px) {
        .pane-comp, .pane-bridge {
          border-right: none;
          border-bottom: 1px solid #D6D4CE;
        }
      }
      .eyebrow {
        font-size: 12px;
        font-weight: 600;
        color: #5C626E;
      }
      .eyebrow.lg { color: #A50034; }
      .sku-line {
        margin-top: 2px;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 14px;
        font-weight: 700;
        color: #141619;
      }
      .name-line {
        margin-top: 2px;
        font-size: 12px;
        line-height: 16.5px;
        color: #3E434D;
      }
      .spec-inline {
        margin-top: 6px;
        font-size: 12px;
        color: #5C626E;
        line-height: 16px;
      }
      .spec-pill-row {
        margin-top: 6px;
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
      }
      .lg-top {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        min-width: 0;
      }
      .mini-thumb {
        width: 54px;
        height: 54px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        padding: 3px;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        overflow: hidden;
        cursor: zoom-in;
      }
      .mini-thumb:hover { border-color: #A50034; }
      .mini-thumb img {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        display: block;
      }
      .lg-ctrl {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        padding-top: 6px;
        border-top: 1px solid #E5E3DC;
      }
      .alt-select {
        flex: 1;
        min-width: 140px;
        max-width: 100%;
      }
      .lock-btn {
        height: 30px;
        padding: 0 11px;
        border-radius: 6px;
        border: 1px solid #87837A;
        background: #FFFFFF;
        color: #141619;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1), border-color 150ms cubic-bezier(0.2, 0, 0, 1), color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .lock-btn:hover {
        background: #EFECE6;
        color: #141619;
      }
      .lock-btn.locked {
        background: #EDF7F3;
        border-color: #0D6E52;
        color: #0D6E52;
      }
      .lock-btn.locked:hover {
        background: #DCF2EA;
        border-color: #0D6E52;
        color: #0D6E52;
      }
      .foot {
        padding: 12px 18px;
        border-top: 1px solid #D6D4CE;
        background: #FFFFFF;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .foot-note {
        font-size: 12px;
        color: #3E434D;
      }
      .btn-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
    `
  ];

  connectedCallback() {
    super.connectedCallback();
    this._disconnectLayout = bindResponsiveLayout(this, 640, 440);
  }

  firstUpdated(changed) {
    super.firstUpdated?.(changed);
    if (!this.dataset.layout) {
      this._disconnectLayout?.();
      this._disconnectLayout = bindResponsiveLayout(this, 640, 440);
    }
  }

  disconnectedCallback() {
    this._disconnectLayout?.();
    this._disconnectLayout = null;
    super.disconnectedCallback();
  }

  updated(changed) {
    super.updated?.(changed);
    syncSelectedOptions(this.renderRoot);
  }

  render() {
    const p = this.controller?.props;
    if (!p || !Array.isArray(p.rows) || !p.rows.length) return '';
    const rows = p.rows;
    const totals = p.totals || {};
    const projectUnits = Math.max(1, Number(p.projectUnits || totals.projectUnits || 10));
    const stepDelta = projectUnits >= 20 ? 5 : 1;
    const actions = Array.isArray(p.actions) ? p.actions : [];

    return litHtml`
      <section class="card">
        <div class="hdr">
          <div class="hdr-copy">
            <h3>${p.title || 'Multi-Brand RFP Value-Engineering Board'}</h3>
            ${p.subtitle ? litHtml`<p>${p.subtitle}</p>` : ''}
          </div>
          ${p.badge ? litHtml`<span class="badge emerald">${p.badge}</span>` : ''}
        </div>

        <div class="ve-strip">
          <div class="ve-stat">
            <div class="ve-lbl">Project Scale</div>
            <div class="stepper-inline">
              <button
                type="button"
                class="step-btn"
                aria-label="Decrease project units"
                @click=${() => dispatchCustomAction(this, {
                  actionName: 'update_rfp_units',
                  label: 'Update RFP Units',
                  context: { units: Math.max(1, projectUnits - stepDelta) }
                })}
              >−</button>
              <span class="step-num">${projectUnits} Units</span>
              <button
                type="button"
                class="step-btn"
                aria-label="Increase project units"
                @click=${() => dispatchCustomAction(this, {
                  actionName: 'update_rfp_units',
                  label: 'Update RFP Units',
                  context: { units: Math.min(500, projectUnits + stepDelta) }
                })}
              >+</button>
            </div>
            <div class="ve-cap">${totals.matchedLines || rows.length} schedule lines matched</div>
          </div>

          <div class="ve-stat">
            <div class="ve-lbl">Competitor Baseline</div>
            <div class="ve-val">${totals.competitorBaselineUsd ? fmtUsd(totals.competitorBaselineUsd) : 'Mixed Spec'}</div>
            <div class="ve-cap">Original architect schedule</div>
          </div>

          <div class="ve-stat">
            <div class="ve-lbl">LG Package Net</div>
            <div class="ve-val accent">${fmtUsd(totals.lgPackageNetUsd || 0)}</div>
            <div class="ve-cap">${totals.discountRatePct || 0}% tier${totals.suiteBonusPct ? ` + ${totals.suiteBonusPct}% suite` : ''} applied</div>
          </div>

          <div class="ve-stat">
            <div class="ve-lbl">Aggregate VE Impact</div>
            <div class="ve-val positive">
              ${typeof totals.totalCapexDeltaUsd === 'number'
                ? `${totals.totalCapexDeltaUsd >= 0 ? 'Save ' : '+'}${fmtUsd(Math.abs(totals.totalCapexDeltaUsd))}`
                : `${totals.discountRatePct || 0}% Commercial Tier`}
            </div>
            <div class="ve-cap">Single-vendor 2026 ThinQ warranty</div>
          </div>
        </div>

        <div class="rows">
          ${rows.map((row) => {
            const comp = row.competitor || {};
            const lg = row.lgMatch || {};
            const verdicts = Array.isArray(row.verdicts) ? row.verdicts : [];
            const alts = Array.isArray(row.alternatives) ? row.alternatives : [];
            const zoomPayload = lg.imageUrl
              ? { src: lg.imageUrl, alt: lg.name || lg.sku, caption: `${lg.sku} · ${lg.name || ''}` }
              : null;
            return litHtml`
              <div class="ve-row ${row.locked ? 'is-locked' : ''}">
                <div class="pane-comp">
                  <div class="eyebrow">${comp.brand || 'Competitor'} · ${row.category || ''}</div>
                  <div class="sku-line">${comp.sku || ''}</div>
                  <div class="name-line">${comp.name || ''}</div>
                  <div class="spec-inline">
                    <span class="mono" style="font-weight:700;color:#141619;">${comp.priceUsd ? fmtUsd(comp.priceUsd) : 'Benchmark'}</span>${comp.keySpec ? ` · ${comp.keySpec}` : ''}
                  </div>
                </div>

                <div class="pane-bridge">
                  <div class="eyebrow">VE Fit & Delta →</div>
                  ${verdicts.map((v) => {
                    const tone = ['emerald', 'indigo', 'warning', 'crimson'].includes(v?.tone) ? v.tone : 'indigo';
                    return litHtml`<span class="badge ${tone}">${v?.text || ''}</span>`;
                  })}
                </div>

                <div class="pane-lg">
                  <div class="lg-top">
                    ${zoomPayload ? litHtml`
                      <div
                        class="mini-thumb"
                        role="button"
                        tabindex="0"
                        title="Click to zoom"
                        @click=${() => dispatchImageZoom(this, zoomPayload)}
                        @keydown=${(ev) => handleZoomKey(this, ev, zoomPayload)}
                      ><img src=${lg.imageUrl} alt=${lg.sku || 'LG'} /></div>
                    ` : ''}
                    <div style="min-width:0;flex:1;">
                      <div class="eyebrow lg">LG Commercial Substitution</div>
                      <div class="sku-line">${lg.sku || ''}</div>
                      <div class="name-line">${lg.name || ''}</div>
                      ${lg.keySpec ? litHtml`<div class="spec-inline">${lg.keySpec}</div>` : ''}
                      <div class="spec-pill-row">
                        <span class="badge crimson mono">${fmtUsd(lg.netPriceUsd || 0)}/u Net</span>
                        ${typeof row.lineSavingsUsd === 'number' && row.lineSavingsUsd > 0
                          ? litHtml`<span class="badge emerald mono">-${fmtUsd(row.lineSavingsUsd)} total</span>`
                          : ''}
                      </div>
                    </div>
                  </div>
                  <div class="lg-ctrl">
                    ${alts.length > 1 ? litHtml`
                      <select
                        class="alt-select mono-select"
                        aria-label=${`Select LG replacement for ${comp.sku}`}
                        data-selected=${lg.sku || ''}
                        @change=${(ev) => dispatchCustomAction(this, {
                          actionName: 'swap_rfp_row',
                          label: `Swap ${row.category} line to ${ev.target.value}`,
                          context: { rowId: row.rowId, lgSku: ev.target.value }
                        })}
                      >
                        ${alts.map((a) => litHtml`
                          <option value=${a.sku} ?selected=${a.sku === lg.sku}>
                            ${a.sku} — ${fmtUsd(a.netPriceUsd || 0)}/u Net
                          </option>
                        `)}
                      </select>
                    ` : litHtml`<span></span>`}
                    <button
                      type="button"
                      class="lock-btn ${row.locked ? 'locked' : ''}"
                      @click=${() => dispatchCustomAction(this, {
                        actionName: 'toggle_rfp_lock',
                        label: `${row.locked ? 'Unlock' : 'Lock'} ${lg.sku}`,
                        context: { rowId: row.rowId }
                      })}
                    >${row.locked ? '✓ Locked' : 'Lock Line'}</button>
                  </div>
                </div>
              </div>
            `;
          })}
        </div>

        <div class="foot">
          <div class="foot-note">${totals.warrantyConsolidationNote || 'Consolidate multi-vendor support under one LG Commercial 2026 ThinQ warranty.'}</div>
          ${actions.length ? litHtml`
            <div class="btn-row">
              ${actions.map((act) => {
                const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
                return litHtml`<button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>${act?.label || 'Action'}</button>`;
              })}
            </div>
          ` : ''}
        </div>
      </section>
    `;
  }
}

class LgTradeoffParetoExplorer extends A2uiLitElement {
  static tagName = 'lg-a2ui-pareto-explorer';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        overflow: hidden;
      }
      .hdr {
        padding: 15px 18px;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .hdr h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 16px;
        font-weight: 600;
        color: #141619;
      }
      .hdr p {
        margin: 4px 0 0;
        font-size: 12.5px;
        color: #5C626E;
      }
      .axis-bar {
        padding: 10px 18px;
        background: #F6F5F2;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .axis-pills {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .axis-pill {
        height: 28px;
        padding: 0 11px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        color: #3E434D;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .axis-pill:hover { border-color: #B9B6AE; background: #EFECE6; color: #141619; }
      .axis-pill.active {
        background: #141619;
        border-color: #141619;
        color: #FFFFFF;
      }
      .axis-pill.active:hover {
        background: #262A31;
        border-color: #262A31;
        color: #FFFFFF;
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
        font-size: 12px;
        color: #3E434D;
      }
      .leg-item {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .dot-swatch {
        width: 10px;
        height: 10px;
        border-radius: 9999px;
        display: inline-block;
      }
      .body-split {
        display: grid;
        grid-template-columns: minmax(0, 1.55fr) minmax(250px, 1fr);
      }
      :host([data-layout="medium"]) .body-split,
      :host([data-layout="compact"]) .body-split {
        grid-template-columns: 1fr;
      }
      @media (max-width: 820px) {
        .body-split {
          grid-template-columns: 1fr;
        }
      }
      .plot-pane {
        padding: 16px 18px;
        border-right: 1px solid #D6D4CE;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      :host([data-layout="medium"]) .plot-pane,
      :host([data-layout="compact"]) .plot-pane {
        border-right: none;
        border-bottom: 1px solid #D6D4CE;
      }
      @media (max-width: 820px) {
        .plot-pane {
          border-right: none;
          border-bottom: 1px solid #D6D4CE;
        }
      }
      .svg-box {
        width: 100%;
        background: #F6F5F2;
        border: 1px solid #D6D4CE;
        border-radius: 6px;
        padding: 8px;
      }
      .svg-box svg {
        width: 100%;
        height: auto;
        display: block;
      }
      .pt-node {
        cursor: pointer;
      }
      .excluded-note {
        font-size: 12px;
        color: #5C626E;
      }
      .insp-pane {
        padding: 16px 18px;
        background: #FFFFFF;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 12px;
        min-width: 0;
      }
      .insp-card {
        border: 1px solid #D6D4CE;
        border-radius: 6px;
        padding: 12px 14px;
        background: #F6F5F2;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .insp-top {
        display: flex;
        align-items: flex-start;
        gap: 10px;
      }
      .pt-thumb {
        width: 58px;
        height: 58px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        padding: 4px;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        overflow: hidden;
        cursor: zoom-in;
      }
      .pt-thumb:hover { border-color: #A50034; }
      .pt-thumb img {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        display: block;
      }
      .pt-sku {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 14.5px;
        font-weight: 700;
        color: #141619;
      }
      .pt-name {
        font-size: 12px;
        line-height: 16.5px;
        color: #3E434D;
        margin-top: 2px;
      }
      .pt-metrics {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .metric-box {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 6px;
        padding: 7px 9px;
      }
      .m-lbl {
        font-size: 12px;
        color: #5C626E;
      }
      .m-val {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 13.5px;
        font-weight: 700;
        color: #141619;
        margin-top: 2px;
      }
      .pt-summary {
        font-size: 12px;
        line-height: 17px;
        color: #3E434D;
      }
      .pt-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 7px;
      }
      .pin-tray {
        border-top: 1px solid #D6D4CE;
        padding-top: 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .pin-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .pin-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 9px;
        border-radius: 4px;
        background: #FDF2F4;
        border: 1px solid #F5A8BC;
        color: #A50034;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
    `
  ];

  constructor() {
    super();
    this._selectedSku = '';
  }

  connectedCallback() {
    super.connectedCallback();
    this._disconnectLayout = bindResponsiveLayout(this, 720, 440);
  }

  firstUpdated(changed) {
    super.firstUpdated?.(changed);
    if (!this.dataset.layout) {
      this._disconnectLayout?.();
      this._disconnectLayout = bindResponsiveLayout(this, 720, 440);
    }
  }

  disconnectedCallback() {
    this._disconnectLayout?.();
    this._disconnectLayout = null;
    super.disconnectedCallback();
  }

  render() {
    const p = this.controller?.props;
    const points = Array.isArray(p?.points) ? p.points : [];
    if (!p || !points.length) return '';

    const xAxis = p.xAxis || { key: 'priceUsd', label: 'Unit Price (USD)', unit: 'USD', min: 0, max: 4000, lowerIsBetter: true };
    const yAxis = p.yAxis || { key: 'y', label: 'Metric', unit: '', min: 0, max: 100, lowerIsBetter: true };
    const axisPresets = Array.isArray(p.axisPresets) ? p.axisPresets : [];
    const pinnedSkus = Array.isArray(p.pinnedSkus) ? p.pinnedSkus : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];

    const activePoint = points.find((pt) => pt.sku === this._selectedSku)
      || points.find((pt) => pt.isPareto)
      || points[0];

    const W = 600;
    const H = 340;
    const padL = 82;
    const padR = 26;
    const padT = 22;
    const padB = 46;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const xMin = Number(xAxis.min ?? 0);
    const xMax = Math.max(xMin + 1, Number(xAxis.max ?? 4000));
    const yMin = Number(yAxis.min ?? 0);
    const yMax = Math.max(yMin + 1, Number(yAxis.max ?? 100));

    const mapX = (val) => padL + ((Number(val) - xMin) / (xMax - xMin)) * plotW;
    const mapY = (val) => padT + plotH - ((Number(val) - yMin) / (yMax - yMin)) * plotH;

    const fmtTick = (val, unit) => {
      if (unit === 'USD') return val >= 1000 ? `$${(val / 1000).toFixed(1)}k` : `$${Math.round(val)}`;
      if (unit === 'kWh') return `${Math.round(val)} kWh`;
      return `${Math.round(val * 10) / 10}${unit ? ` ${unit}` : ''}`;
    };

    const paretoPts = points.filter((pt) => pt.isPareto).sort((a, b) => Number(a.x) - Number(b.x));
    const paretoPath = paretoPts.length >= 2
      ? paretoPts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${mapX(pt.x).toFixed(1)} ${mapY(pt.y).toFixed(1)}`).join(' ')
      : '';

    const tb = p.targetBox;
    let targetRect = null;
    if (tb && (typeof tb.maxX === 'number' || typeof tb.maxY === 'number')) {
      const rx2 = typeof tb.maxX === 'number' ? Math.min(padL + plotW, Math.max(padL, mapX(tb.maxX))) : padL + plotW;
      const ryTop = typeof tb.maxY === 'number'
        ? (yAxis.lowerIsBetter ? Math.max(padT, Math.min(padT + plotH, mapY(tb.maxY))) : padT)
        : padT;
      const ryBot = typeof tb.maxY === 'number'
        ? (yAxis.lowerIsBetter ? padT + plotH : Math.max(padT, Math.min(padT + plotH, mapY(tb.maxY))))
        : padT + plotH;
      if (rx2 > padL + 8 && ryBot > ryTop + 8) {
        targetRect = { x: padL, y: ryTop, w: rx2 - padL, h: ryBot - ryTop, label: tb.label || 'Target Zone' };
      }
    }

    const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => xMin + t * (xMax - xMin));
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => yMin + t * (yMax - yMin));
    const isPinned = pinnedSkus.includes(activePoint.sku);

    const placedLabels = [];
    const labelOffsetFor = (cx, cy) => {
      let yTry = Math.max(padT + 11, Math.min(H - padB - 6, cy + 3));
      for (const prev of placedLabels) {
        if (Math.abs(prev.cx - cx) < 64 && Math.abs(prev.y - yTry) < 13) {
          yTry = yTry <= cy ? Math.min(H - padB - 6, cy + 14) : Math.max(padT + 11, cy - 11);
        }
      }
      placedLabels.push({ cx, y: yTry });
      return yTry;
    };

    const zoomPayload = activePoint.imageUrl
      ? { src: activePoint.imageUrl, alt: activePoint.name || activePoint.sku, caption: `${activePoint.sku} · ${activePoint.name || ''}` }
      : null;

    return litHtml`
      <section class="card">
        <div class="hdr">
          <div>
            <h3>${p.title || `Pareto Trade-Off Explorer · ${p.category || ''}`}</h3>
            ${p.subtitle ? litHtml`<p>${p.subtitle}</p>` : ''}
          </div>
          <span class="badge indigo">${points.length} Plotted · ${paretoPts.length} Pareto Optimal</span>
        </div>

        <div class="axis-bar">
          <div class="axis-pills">
            ${axisPresets.map((ap) => {
              const active = ap.xKey === xAxis.key && ap.yKey === yAxis.key;
              return litHtml`
                <button
                  type="button"
                  class="axis-pill ${active ? 'active' : ''}"
                  @click=${() => dispatchCustomAction(this, {
                    actionName: 'switch_pareto_axes',
                    label: `Plot ${ap.label}`,
                    context: { category: p.category, xKey: ap.xKey, yKey: ap.yKey }
                  })}
                >${ap.label}</button>
              `;
            })}
          </div>
          <div class="legend">
            <span class="leg-item"><span class="dot-swatch" style="background:#A50034;"></span>Pareto Optimal</span>
            <span class="leg-item"><span class="dot-swatch" style="background:#1E40AF;"></span>Catalog Model</span>
            <span class="leg-item"><span class="dot-swatch" style="background:transparent;border:2px solid #0D6E52;"></span>ADA</span>
          </div>
        </div>

        <div class="body-split">
          <div class="plot-pane">
            <div class="svg-box">
              <svg viewBox="0 0 600 340" xmlns="http://www.w3.org/2000/svg" role="img" aria-label=${`Scatter plot of ${xAxis.label} vs ${yAxis.label}`}>
                ${yTicks.map((tv) => {
                  const py = mapY(tv);
                  return litSvg`
                    <line x1=${padL} y1=${py} x2=${W - padR} y2=${py} stroke="#E5E3DC" stroke-width="1"></line>
                    <text x=${padL - 7} y=${py + 3.5} text-anchor="end" fill="#5C626E" font-family="JetBrains Mono, monospace" font-size="11">${fmtTick(tv, yAxis.unit)}</text>
                  `;
                })}
                ${xTicks.map((tv) => {
                  const px = mapX(tv);
                  return litSvg`
                    <line x1=${px} y1=${padT} x2=${px} y2=${H - padB} stroke="#E5E3DC" stroke-width="1"></line>
                    <text x=${px} y=${H - padB + 15} text-anchor="middle" fill="#5C626E" font-family="JetBrains Mono, monospace" font-size="11">${fmtTick(tv, xAxis.unit)}</text>
                  `;
                })}

                ${targetRect ? litSvg`
                  <rect x=${targetRect.x} y=${targetRect.y} width=${targetRect.w} height=${targetRect.h} fill="rgba(13, 110, 82, 0.08)" stroke="#0D6E52" stroke-dasharray="4 3" stroke-width="1.2" rx="4"></rect>
                  <text x=${targetRect.x + 8} y=${targetRect.y + 14} fill="#0D6E52" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${targetRect.label}</text>
                ` : ''}

                <line x1=${padL} y1=${H - padB} x2=${W - padR} y2=${H - padB} stroke="#87837A" stroke-width="1.4"></line>
                <line x1=${padL} y1=${padT} x2=${padL} y2=${H - padB} stroke="#87837A" stroke-width="1.4"></line>

                ${paretoPath ? litSvg`<path d=${paretoPath} fill="none" stroke="#A50034" stroke-dasharray="5 4" stroke-width="1.8"></path>` : ''}

                ${points.map((pt) => {
                  const cx = mapX(pt.x);
                  const cy = mapY(pt.y);
                  const isActive = pt.sku === activePoint.sku;
                  const fill = pt.isPareto ? '#A50034' : '#1E40AF';
                  const r = isActive ? 7.5 : (pt.isPareto ? 6.2 : 5);
                  const lblAnchor = cx > W - 110 ? 'end' : 'start';
                  const lblDx = cx > W - 110 ? -9 : 9;
                  return litSvg`
                    <g
                      class="pt-node"
                      role="button"
                      tabindex="0"
                      aria-label=${`${pt.sku}: ${fmtTick(pt.x, xAxis.unit)}, ${fmtTick(pt.y, yAxis.unit)}`}
                      @click=${() => { this._selectedSku = pt.sku; this.requestUpdate(); }}
                      @keydown=${(ev) => {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault();
                          this._selectedSku = pt.sku;
                          this.requestUpdate();
                        }
                      }}
                    >
                      ${isActive ? litSvg`<circle cx=${cx} cy=${cy} r=${r + 5} fill="rgba(165, 0, 52, 0.14)" stroke="#141619" stroke-width="1.5"></circle>` : ''}
                      ${pt.adaCompliant ? litSvg`<circle cx=${cx} cy=${cy} r=${r + 2.8} fill="none" stroke="#0D6E52" stroke-width="1.6"></circle>` : ''}
                      <circle cx=${cx} cy=${cy} r=${r} fill=${fill} stroke="#FFFFFF" stroke-width="1.5"></circle>
                      ${(pt.isPareto || isActive) ? litSvg`
                        <text x=${cx + lblDx} y=${labelOffsetFor(cx, cy)} text-anchor=${lblAnchor} fill="#141619" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${pt.sku}</text>
                      ` : ''}
                    </g>
                  `;
                })}

                <text x=${padL + plotW / 2} y=${H - 10} text-anchor="middle" fill="#3E434D" font-family="IBM Plex Sans, sans-serif" font-size="11" font-weight="600">
                  ${xAxis.label}${xAxis.lowerIsBetter ? ' (Lower is Better ←)' : ''}
                </text>
                <text x="14" y=${padT + plotH / 2} text-anchor="middle" transform=${`rotate(-90 14 ${padT + plotH / 2})`} fill="#3E434D" font-family="IBM Plex Sans, sans-serif" font-size="11" font-weight="600">
                  ${yAxis.label}
                </text>
              </svg>
            </div>
            ${Number(p.excludedCount || 0) > 0 ? litHtml`
              <div class="excluded-note">${p.excludedCount} model(s) excluded from chart because ${yAxis.label} is not published in manufacturer specs.</div>
            ` : ''}
          </div>

          <div class="insp-pane">
            <div class="insp-card">
              <div class="insp-top">
                ${zoomPayload ? litHtml`
                  <div
                    class="pt-thumb"
                    role="button"
                    tabindex="0"
                    title="Click to zoom"
                    @click=${() => dispatchImageZoom(this, zoomPayload)}
                    @keydown=${(ev) => handleZoomKey(this, ev, zoomPayload)}
                  ><img src=${activePoint.imageUrl} alt=${activePoint.sku} /></div>
                ` : ''}
                <div style="min-width:0;flex:1;">
                  <div class="pt-sku">${activePoint.sku}</div>
                  <div class="pt-name">${activePoint.name}</div>
                </div>
              </div>

              <div class="pt-metrics">
                <div class="metric-box">
                  <div class="m-lbl">${xAxis.label}</div>
                  <div class="m-val">${fmtUsd(activePoint.priceUsd || activePoint.x)}</div>
                </div>
                <div class="metric-box">
                  <div class="m-lbl">${yAxis.label}</div>
                  <div class="m-val">${fmtTick(activePoint.y, yAxis.unit)}</div>
                </div>
              </div>

              <div class="slot-tags" style="display:flex;flex-wrap:wrap;gap:5px;">
                ${activePoint.isPareto ? litHtml`<span class="badge crimson">Pareto Optimal</span>` : ''}
                ${activePoint.inTarget ? litHtml`<span class="badge emerald">In Target Zone</span>` : ''}
                ${(Array.isArray(activePoint.badges) ? activePoint.badges : []).map((b) => litHtml`<span class="badge">${b}</span>`)}
              </div>

              ${activePoint.summaryLine ? litHtml`<div class="pt-summary">${activePoint.summaryLine}</div>` : ''}

              <div class="pt-actions">
                <button
                  type="button"
                  class="btn ${isPinned ? 'primary' : ''}"
                  @click=${() => {
                    this._selectedSku = activePoint.sku;
                    dispatchCustomAction(this, {
                      actionName: 'pin_pareto_sku',
                      label: `${isPinned ? 'Unpin' : 'Pin'} ${activePoint.sku}`,
                      context: { sku: activePoint.sku }
                    });
                  }}
                >${isPinned ? '✓ Pinned' : 'Pin to Compare'}</button>
                <button
                  type="button"
                  class="btn"
                  @click=${() => dispatchCustomAction(this, {
                    actionName: 'inspect_product',
                    label: `Inspect ${activePoint.sku}`,
                    context: { sku: activePoint.sku }
                  })}
                >Inspect</button>
                <button
                  type="button"
                  class="btn"
                  @click=${() => dispatchCustomAction(this, {
                    actionName: 'add_to_suite_bom',
                    label: `Add ${activePoint.sku} to Suite BOM`,
                    context: { sku: activePoint.sku }
                  })}
                >+ Suite BOM</button>
              </div>
            </div>

            <div class="pin-tray">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="m-lbl" style="font-weight:600;">Pinned Shortlist (${pinnedSkus.length})</span>
                ${actions.length ? litHtml`
                  <div style="display:flex;flex-wrap:wrap;gap:6px;">
                    ${actions.map((act) => {
                      const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
                      return litHtml`<button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>${act?.label || 'Action'}</button>`;
                    })}
                  </div>
                ` : ''}
              </div>
              <div class="pin-chips">
                ${pinnedSkus.length
                  ? pinnedSkus.map((sku) => litHtml`
                      <button
                        type="button"
                        class="pin-chip"
                        title="Remove from shortlist"
                        @click=${() => dispatchCustomAction(this, {
                          actionName: 'pin_pareto_sku',
                          label: `Toggle pin ${sku}`,
                          context: { sku }
                        })}
                      >${sku} ×</button>
                    `)
                  : litHtml`<span style="font-size:12px;color:#5C626E;">Click dots to inspect and pin models for matrix comparison or Suite BOM.</span>`}
              </div>
            </div>
          </div>
        </div>
      </section>
    `;
  }
}

class LgSuiteElevationBoard extends A2uiLitElement {
  static tagName = 'lg-a2ui-suite-elevation';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card {
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        overflow: hidden;
      }
      .hdr {
        padding: 15px 18px;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .hdr h3 {
        margin: 0;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 16px;
        font-weight: 600;
        color: #141619;
      }
      .hdr p {
        margin: 4px 0 0;
        font-size: 12.5px;
        color: #5C626E;
      }
      .harmony-bar {
        padding: 11px 18px;
        background: #F6F5F2;
        border-bottom: 1px solid #D6D4CE;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .swatches {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 7px;
      }
      .sw-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 28px;
        padding: 0 10px 0 7px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        color: #3E434D;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .sw-btn:hover { background: #EFECE6; border-color: #B9B6AE; color: #141619; }
      .sw-btn.active {
        border-color: #A50034;
        background: #FDF2F4;
        color: #141619;
      }
      .sw-btn.active:hover {
        border-color: #A50034;
        background: #FAE3E8;
        color: #141619;
      }
      .sw-dot {
        width: 12px;
        height: 12px;
        border-radius: 4px;
        border: 1px solid rgba(20, 22, 25, 0.22);
        flex-shrink: 0;
      }
      .stage {
        padding: 18px 20px 20px;
        background-color: #F6F5F2;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .run-ruler {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .run-line {
        flex: 1;
        height: 1px;
        background: #1E40AF;
      }
      .run-pill {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 700;
        color: #1E40AF;
        background: #FFFFFF;
        border: 1px solid #AEC0F2;
        border-radius: 4px;
        padding: 3px 10px;
        white-space: nowrap;
      }
      .elev-bays {
        position: relative;
        padding: 24px 12px 0;
        border-bottom: 3px solid #141619;
        display: grid;
        gap: 12px;
        align-items: end;
      }
      .elev-metas {
        display: grid;
        gap: 12px;
        align-items: stretch;
      }
      :host([data-layout="medium"]) .elev-bays,
      :host([data-layout="medium"]) .elev-metas {
        gap: 8px;
      }
      :host([data-layout="medium"]) .bay-meta {
        padding: 7px 8px;
      }
      :host([data-layout="compact"]) .elev-bays,
      :host([data-layout="compact"]) .elev-metas {
        grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      }
      :host([data-layout="compact"]) .counter-datum {
        display: none;
      }
      @media (max-width: 780px) {
        .elev-bays,
        .elev-metas {
          grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
        }
      }
      .counter-datum {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 97px;
        z-index: 3;
        border-top: 1.5px dashed rgba(30, 64, 175, 0.52);
        pointer-events: none;
      }
      .counter-datum span {
        position: absolute;
        right: 8px;
        top: -21px;
        background: rgba(255, 255, 255, 0.96);
        border: 1px solid #AEC0F2;
        padding: 1px 7px;
        border-radius: 4px;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 700;
        color: #1E40AF;
        white-space: nowrap;
      }
      .bay-visual {
        display: flex;
        justify-content: center;
        align-items: flex-end;
        min-width: 0;
        position: relative;
        z-index: 1;
      }
      .elev-img-box {
        width: 100%;
        background: #FFFFFF;
        border: 1px solid #B9B6AE;
        border-bottom: none;
        border-radius: 6px 6px 0 0;
        padding: 8px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        cursor: zoom-in;
      }
      .elev-img-box.mismatch {
        border-color: #B45309;
        box-shadow: 0 0 0 2px rgba(180, 83, 9, 0.16);
      }
      .elev-img-box.missing-dim {
        border-style: dashed;
      }
      .elev-img-box img {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        display: block;
      }
      .bay-meta {
        width: 100%;
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 6px;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
      }
      .bay-cat {
        font-size: 12px;
        font-weight: 600;
        color: #5C626E;
      }
      .bay-sku {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12.5px;
        font-weight: 700;
        color: #141619;
      }
      .bay-dims {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        color: #1E40AF;
      }
      .bay-color {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 12px;
        color: #3E434D;
      }
      .bay-variants {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        margin-top: 2px;
      }
      .var-btn {
        border: 1px solid #D6D4CE;
        background: #F6F5F2;
        border-radius: 4px;
        padding: 3px 7px;
        font-size: 12px;
        font-weight: 600;
        color: #3E434D;
        cursor: pointer;
      }
      .var-btn:hover {
        border-color: #A50034;
        color: #A50034;
      }
      .foot {
        padding: 12px 18px;
        border-top: 1px solid #D6D4CE;
        background: #FFFFFF;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      .foot-msg {
        font-size: 12px;
        color: #3E434D;
      }
      .btn-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
    `
  ];

  connectedCallback() {
    super.connectedCallback();
    this._disconnectLayout = bindResponsiveLayout(this, 640, 440);
  }

  firstUpdated(changed) {
    super.firstUpdated?.(changed);
    if (!this.dataset.layout) {
      this._disconnectLayout?.();
      this._disconnectLayout = bindResponsiveLayout(this, 640, 440);
    }
  }

  disconnectedCallback() {
    this._disconnectLayout?.();
    this._disconnectLayout = null;
    super.disconnectedCallback();
  }

  render() {
    const p = this.controller?.props;
    const appliances = Array.isArray(p?.appliances) ? p.appliances : [];
    if (!p || !appliances.length) return '';

    const swatches = Array.isArray(p.finishSwatches) ? p.finishSwatches : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];
    const harmonyCls = p.harmonyStatus === 'harmonized' ? 'emerald' : (p.harmonyStatus === 'mismatch' ? 'warning' : 'indigo');
    const colTemplate = appliances
      .map((a) => `${Math.max(22, Math.min(38, Number(a.widthIn || 28))).toFixed(1)}fr`)
      .join(' ');

    const colorDotHex = (fam) => {
      if (fam === 'black_stainless') return '#3E434D';
      if (fam === 'matte_black' || fam === 'black_glass') return '#141619';
      if (fam === 'white') return '#F6F5F2';
      return '#D6D4CE';
    };

    return litHtml`
      <section class="card">
        <div class="hdr">
          <div>
            <h3>${p.title || 'Commercial Suite Front Elevation & Finish Harmony'}</h3>
            ${p.subtitle ? litHtml`<p>${p.subtitle}</p>` : ''}
          </div>
          <span class="badge ${harmonyCls}">${p.harmonyLabel || 'Elevation Ready'}</span>
        </div>

        <div class="harmony-bar">
          <div class="swatches">
            <span style="font-size:12px;font-weight:600;color:#3E434D;">Synchronize Suite Finish</span>
            ${swatches.map((sw) => litHtml`
              <button
                type="button"
                class="sw-btn ${sw.value === p.activeFinishFamily ? 'active' : ''}"
                @click=${() => dispatchCustomAction(this, {
                  actionName: 'align_suite_finish',
                  label: `Align Suite to ${sw.label}`,
                  context: { finishFamily: sw.value }
                })}
              >
                <span class="sw-dot" style=${`background:${sw.swatchHex || '#D6D4CE'}`}></span>
                <span>${sw.label}</span>
              </button>
            `)}
          </div>
          <span class="badge mono indigo">Linear Run: ${Number(p.totalLinearWidthIn || 0).toFixed(1)}"</span>
        </div>

        <div class="stage">
          <div class="run-ruler">
            <div class="run-line"></div>
            <span class="run-pill">TOTAL LINEAR RUN: ${Number(p.totalLinearWidthIn || 0).toFixed(1)}" (${(Number(p.totalLinearWidthIn || 0) / 12).toFixed(1)} ft)</span>
            <div class="run-line"></div>
          </div>

          <div class="elev-bays" style=${`grid-template-columns:${colTemplate};`}>
            <div class="counter-datum"><span>${Number(p.counterLineHeightIn || 36)}" COUNTERTOP DATUM</span></div>
            ${appliances.map((app) => {
              const hIn = Number(app.heightIn || 36);
              const boxH = Math.round(Math.max(88, Math.min(205, (hIn / 74) * 200)));
              const missingDim = !(app.widthIn && app.heightIn);
              const zoomPayload = app.imageUrl
                ? { src: app.imageUrl, alt: app.name || app.sku, caption: `${app.sku} · ${app.color || ''}` }
                : null;
              return litHtml`
                <div class="bay-visual">
                  <div
                    class="elev-img-box ${app.isHarmonized === false ? 'mismatch' : ''} ${missingDim ? 'missing-dim' : ''}"
                    style=${`height:${boxH}px;`}
                    role="button"
                    tabindex="0"
                    title=${`Click to zoom ${app.sku}`}
                    @click=${() => zoomPayload && dispatchImageZoom(this, zoomPayload)}
                    @keydown=${(ev) => zoomPayload && handleZoomKey(this, ev, zoomPayload)}
                  >
                    ${app.imageUrl ? litHtml`<img src=${app.imageUrl} alt=${app.sku || 'LG'} loading="eager" decoding="sync" />` : ''}
                  </div>
                </div>
              `;
            })}
          </div>

          <div class="elev-metas" style=${`grid-template-columns:${colTemplate};`}>
            ${appliances.map((app) => {
              const dimLabel = app.widthIn && app.heightIn
                ? `${Number(app.widthIn).toFixed(1)}"W × ${Number(app.heightIn).toFixed(1)}"H`
                : (app.widthIn ? `${Number(app.widthIn).toFixed(1)}"W · Dim not listed` : 'Dim not listed');
              const variants = Array.isArray(app.colorVariants) ? app.colorVariants : [];
              return litHtml`
                <div class="bay-meta">
                  <div class="bay-cat">${app.category || ''}</div>
                  <div class="bay-sku">${app.sku || ''}</div>
                  <div class="bay-dims">${dimLabel}</div>
                  <div class="bay-color">
                    <span class="sw-dot" style=${`width:10px;height:10px;background:${colorDotHex(app.finishFamily)};`}></span>
                    <span>${app.color || 'Standard'}</span>
                  </div>
                  ${variants.length ? litHtml`
                    <div class="bay-variants">
                      ${variants.slice(0, 2).map((v) => litHtml`
                        <button
                          type="button"
                          class="var-btn"
                          @click=${() => dispatchCustomAction(this, {
                            actionName: 'swap_suite_slot',
                            label: `Switch ${app.category} to ${v.sku}`,
                            context: { category: app.category, sku: v.sku }
                          })}
                        >${v.color || v.sku}</button>
                      `)}
                    </div>
                  ` : ''}
                </div>
              `;
            })}
          </div>
        </div>

        <div class="foot">
          <div class="foot-msg">${p.harmonyMessage || 'Verify cabinet clearances and finish codes prior to commercial submittal.'}</div>
          ${actions.length ? litHtml`
            <div class="btn-row">
              ${actions.map((act) => {
                const cls = act?.variant === 'primary' ? 'primary' : (act?.variant === 'ghost' ? 'ghost' : '');
                return litHtml`<button type="button" class="btn ${cls}" @click=${() => dispatchCustomAction(this, act)}>${act?.label || 'Action'}</button>`;
              })}
            </div>
          ` : ''}
        </div>
      </section>
    `;
  }
}

const EN_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const EN_WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function parseIsoDatePart(val) {
  if (typeof val !== 'string' || !val) return '';
  const datePart = val.includes('T') ? val.split('T')[0] : val;
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : '';
}

function parseIsoTimePart(val) {
  if (typeof val !== 'string' || !val) return '';
  const raw = val.includes('T') ? (val.split('T')[1] || '') : (val.includes(':') ? val : '');
  const m = raw.match(/^(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

function formatYmd(year, monthIdx, day) {
  return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function validateIsoDateInput(rawVal, minDate = '', maxDate = '') {
  const v = String(rawVal || '').trim();
  if (!v) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return 'Invalid date format — use YYYY-MM-DD (e.g. 2026-06-15) or pick from the calendar.';
  }
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return 'Calendar date does not exist — verify month and day (YYYY-MM-DD).';
  }
  if (minDate && v < minDate) {
    return `Selected date cannot be earlier than ${minDate}.`;
  }
  if (maxDate && v > maxDate) {
    return `Selected date cannot be later than ${maxDate}.`;
  }
  return '';
}

class LgEnglishDateTimeInput extends A2uiLitElement {
  static tagName = 'lg-a2ui-datetime-input';
  static styles = [
    SHARED_STYLES,
    litCss`
      :host {
        position: relative;
        width: 100%;
      }
      .field {
        display: flex;
        flex-direction: column;
        gap: 6px;
        width: 100%;
      }
      .lbl {
        font-size: 12.5px;
        font-weight: 600;
        color: #141619;
      }
      .inputs {
        display: flex;
        align-items: center;
        gap: 8px;
        position: relative;
      }
      .date-box {
        position: relative;
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
      }
      input.en-input {
        width: 100%;
        height: 38px;
        padding: 0 38px 0 12px;
        border: 1px solid #87837A;
        border-radius: 6px;
        background: #F6F5F2;
        color: #141619;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-variant-numeric: tabular-nums;
        font-size: 13.5px;
        line-height: 20px;
        outline: none;
        transition: border-color 150ms cubic-bezier(0.2, 0, 0, 1), box-shadow 150ms cubic-bezier(0.2, 0, 0, 1), background-color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      input.en-input.time-input {
        width: 112px;
        flex: 0 0 auto;
        padding: 0 10px;
      }
      input.en-input:focus {
        background: #FFFFFF;
        border-color: #A50034;
        box-shadow: 0 0 0 2px rgba(165, 0, 52, 0.14);
      }
      input.en-input.invalid {
        background: #FDF2F4;
        border-color: #B45309;
      }
      .cal-btn {
        position: absolute;
        right: 4px;
        top: 50%;
        transform: translateY(-50%);
        width: 30px;
        height: 30px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: #3E434D;
        cursor: pointer;
      }
      .cal-btn:hover {
        background: #EFECE6;
        color: #141619;
      }
      .popover {
        position: absolute;
        top: calc(100% + 6px);
        left: 0;
        z-index: 60;
        width: 276px;
        padding: 12px;
        background: #FFFFFF;
        border: 1px solid #D6D4CE;
        border-radius: 8px;
        box-shadow: 0 12px 28px rgba(20, 22, 25, 0.14);
      }
      .cal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 10px;
      }
      .cal-title {
        font-size: 13.5px;
        font-weight: 600;
        color: #141619;
      }
      .nav-btn {
        width: 28px;
        height: 28px;
        border-radius: 6px;
        border: 1px solid #D6D4CE;
        background: #FFFFFF;
        color: #3E434D;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1), border-color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .nav-btn:hover {
        background: #EFECE6;
        border-color: #B9B6AE;
      }
      .weekdays,
      .days {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        gap: 2px;
      }
      .wk {
        text-align: center;
        font-size: 12px;
        font-weight: 600;
        color: #5C626E;
        padding: 4px 0;
      }
      .day {
        height: 32px;
        border-radius: 6px;
        border: 1px solid transparent;
        background: transparent;
        color: #141619;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-variant-numeric: tabular-nums;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1), border-color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .day:hover:not(:disabled) {
        background: #EFECE6;
        color: #141619;
      }
      .day.today {
        border-color: #B9B6AE;
        font-weight: 700;
      }
      .day.selected {
        background: #A50034;
        border-color: #A50034;
        color: #FFFFFF;
        font-weight: 700;
      }
      .day.selected:hover:not(:disabled) {
        background: #820029;
        border-color: #820029;
        color: #FFFFFF;
      }
      .day:disabled {
        color: #B9B6AE;
        cursor: not-allowed;
      }
      .cal-foot {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px solid #E5E3DC;
      }
      .foot-btn {
        border: none;
        background: transparent;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 12px;
        font-weight: 600;
        color: #3E434D;
        cursor: pointer;
        padding: 4px 8px;
        border-radius: 6px;
        transition: background-color 150ms cubic-bezier(0.2, 0, 0, 1), color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .foot-btn:hover {
        background: #EFECE6;
        color: #141619;
      }
      .foot-btn.accent {
        color: #A50034;
      }
      .foot-btn.accent:hover {
        background: #FDF2F4;
        color: #820029;
      }
      .err-list {
        font-size: 12px;
        font-weight: 500;
        color: #B45309;
      }
    `
  ];

  constructor() {
    super();
    const now = new Date();
    this._open = false;
    this._viewYear = now.getFullYear();
    this._viewMonth = now.getMonth();
    this._formatError = '';
    this._draftValue = null;
    this._onDocPointerDown = (ev) => {
      if (!this._open) return;
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
      if (!path.includes(this)) {
        this._open = false;
        this.requestUpdate();
      }
    };
    this._onDocKeyDown = (ev) => {
      if (this._open && ev.key === 'Escape') {
        this._open = false;
        this.requestUpdate();
        const calBtn = this.shadowRoot?.querySelector('.cal-btn');
        const dateInp = this.shadowRoot?.querySelector('.en-input');
        (calBtn || dateInp)?.focus?.();
      }
    };
  }

  connectedCallback() {
    super.connectedCallback?.();
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', this._onDocPointerDown);
      document.addEventListener('keydown', this._onDocKeyDown);
    }
  }

  disconnectedCallback() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('pointerdown', this._onDocPointerDown);
      document.removeEventListener('keydown', this._onDocKeyDown);
    }
    super.disconnectedCallback?.();
  }

  _syncViewFromValue(dateStr) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const [y, m] = dateStr.split('-').map(Number);
      if (y && m >= 1 && m <= 12) {
        this._viewYear = y;
        this._viewMonth = m - 1;
      }
    }
  }

  _commitDate(nextDate, props) {
    const enableTime = Boolean(props?.enableTime);
    const cur = typeof props?.value === 'string' ? props.value : '';
    if (!nextDate) {
      props?.setValue?.('');
      return;
    }
    if (enableTime) {
      const tPart = cur.includes('T') ? (cur.split('T')[1] || '09:00:00') : '09:00:00';
      props?.setValue?.(`${nextDate}T${tPart}`);
    } else {
      props?.setValue?.(nextDate);
    }
  }

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const enableTime = p.enableTime ?? false;
    const enableDate = p.enableDate ?? !enableTime;
    const rawVal = typeof p.value === 'string' ? p.value : (p.value ? String(p.value) : '');
    const dateVal = parseIsoDatePart(rawVal);
    const timeVal = parseIsoTimePart(rawVal);
    const minDate = parseIsoDatePart(p.min);
    const maxDate = parseIsoDatePart(p.max);
    const invalid = p.isValid === false || Boolean(this._formatError);
    const errs = [
      ...(Array.isArray(p.validationErrors) ? p.validationErrors : []),
      ...(this._formatError ? [this._formatError] : [])
    ];
    const displayDateValue = this._draftValue !== null ? this._draftValue : (dateVal || rawVal);

    const now = new Date();
    const todayStr = formatYmd(now.getFullYear(), now.getMonth(), now.getDate());
    const firstWeekday = new Date(this._viewYear, this._viewMonth, 1).getDay();
    const daysInMonth = new Date(this._viewYear, this._viewMonth + 1, 0).getDate();

    const toggleCalendar = () => {
      if (!this._open && dateVal) this._syncViewFromValue(dateVal);
      this._open = !this._open;
      this.requestUpdate();
    };

    const shiftMonth = (delta) => {
      let m = this._viewMonth + delta;
      let y = this._viewYear;
      while (m < 0) {
        m += 12;
        y -= 1;
      }
      while (m > 11) {
        m -= 12;
        y += 1;
      }
      this._viewMonth = m;
      this._viewYear = y;
      this.requestUpdate();
    };

    const handleDateCommitOrError = (rawInput, showError) => {
      const trimmed = String(rawInput || '').trim();
      const errMsg = validateIsoDateInput(trimmed, minDate, maxDate);
      if (!trimmed) {
        this._formatError = '';
        this._draftValue = null;
        this._commitDate('', p);
        return;
      }
      if (!errMsg) {
        this._formatError = '';
        this._draftValue = null;
        this._syncViewFromValue(trimmed);
        this._commitDate(trimmed, p);
      } else if (showError) {
        this._draftValue = rawInput;
        this._formatError = errMsg;
        this.requestUpdate();
      }
    };

    const dayCells = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      dayCells.push(litHtml`<span></span>`);
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      const ymd = formatYmd(this._viewYear, this._viewMonth, d);
      const isDisabled = Boolean((minDate && ymd < minDate) || (maxDate && ymd > maxDate));
      const isSelected = ymd === dateVal;
      const isToday = ymd === todayStr;
      dayCells.push(litHtml`
        <button
          type="button"
          class="day ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}"
          ?disabled=${isDisabled}
          @click=${() => {
            this._formatError = '';
            this._draftValue = null;
            this._commitDate(ymd, p);
            this._open = false;
            this.requestUpdate();
          }}
        >${d}</button>
      `);
    }

    return litHtml`
      <div class="field" lang="en-US">
        ${p.label ? litHtml`<label class="lbl" for="${this.domId}-en-date">${p.label}</label>` : ''}
        <div class="inputs">
          ${enableDate ? litHtml`
            <div class="date-box">
              <input
                id="${this.domId}-en-date"
                class="en-input ${invalid ? 'invalid' : ''}"
                type="text"
                lang="en-US"
                inputmode="numeric"
                autocomplete="off"
                placeholder="YYYY-MM-DD"
                aria-label=${p.label || 'Preferred Date'}
                aria-invalid=${invalid ? 'true' : 'false'}
                .value=${displayDateValue}
                @focus=${() => {
                  if (dateVal) this._syncViewFromValue(dateVal);
                  this._open = true;
                  this.requestUpdate();
                }}
                @input=${(ev) => {
                  this._draftValue = ev.target.value;
                  const errMsg = validateIsoDateInput(ev.target.value, minDate, maxDate);
                  if (!ev.target.value.trim() || !errMsg) {
                    this._formatError = '';
                    this._commitDate(ev.target.value.trim(), p);
                  }
                }}
                @change=${(ev) => handleDateCommitOrError(ev.target.value, true)}
                @blur=${(ev) => handleDateCommitOrError(ev.target.value, true)}
              />
              <button type="button" class="cal-btn" aria-label="Open calendar" aria-haspopup="dialog" aria-expanded=${this._open ? 'true' : 'false'} @click=${toggleCalendar}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="18" rx="2"></rect>
                  <line x1="16" y1="2" x2="16" y2="6"></line>
                  <line x1="8" y1="2" x2="8" y2="6"></line>
                  <line x1="3" y1="10" x2="21" y2="10"></line>
                </svg>
              </button>
              ${this._open ? litHtml`
                <div class="popover" role="dialog" aria-label="Choose date">
                  <div class="cal-head">
                    <button type="button" class="nav-btn" aria-label="Previous month" @click=${() => shiftMonth(-1)}>&lsaquo;</button>
                    <span class="cal-title">${EN_MONTH_NAMES[this._viewMonth]} ${this._viewYear}</span>
                    <button type="button" class="nav-btn" aria-label="Next month" @click=${() => shiftMonth(1)}>&rsaquo;</button>
                  </div>
                  <div class="weekdays">
                    ${EN_WEEKDAYS.map((w) => litHtml`<span class="wk">${w}</span>`)}
                  </div>
                  <div class="days">${dayCells}</div>
                  <div class="cal-foot">
                    <button type="button" class="foot-btn" @click=${() => {
                      this._formatError = '';
                      this._draftValue = null;
                      this._commitDate('', p);
                      this._open = false;
                      this.requestUpdate();
                    }}>Clear</button>
                    <button type="button" class="foot-btn accent" @click=${() => {
                      this._formatError = '';
                      this._draftValue = null;
                      this._syncViewFromValue(todayStr);
                      this._commitDate(todayStr, p);
                      this._open = false;
                      this.requestUpdate();
                    }}>Today</button>
                  </div>
                </div>
              ` : ''}
            </div>
          ` : ''}
          ${enableTime ? litHtml`
            <input
              id="${this.domId}-en-time"
              class="en-input time-input ${invalid ? 'invalid' : ''}"
              type="text"
              lang="en-US"
              inputmode="numeric"
              placeholder="HH:MM"
              aria-label="Time (24-hour HH:MM)"
              .value=${timeVal}
              @change=${(ev) => {
                const tv = String(ev.target.value || '').trim();
                if (/^\d{2}:\d{2}$/.test(tv)) {
                  const baseDate = dateVal || todayStr;
                  p.setValue?.(enableDate ? `${baseDate}T${tv}:00` : tv);
                }
              }}
            />
          ` : ''}
        </div>
        ${(invalid && errs.length) ? litHtml`<div class="err-list" role="alert">${errs.join(' · ')}</div>` : ''}
      </div>
    `;
  }
}

class LgDeferredTextField extends A2uiLitElement {
  static tagName = 'lg-a2ui-textfield';
  static styles = [
    SHARED_STYLES,
    litCss`
      :host {
        display: block;
        width: 100%;
      }
      .field {
        display: flex;
        flex-direction: column;
        gap: 6px;
        width: 100%;
      }
      .lbl {
        font-size: 12px;
        font-weight: 600;
        color: #141619;
      }
      .tf-input {
        box-sizing: border-box;
        width: 100%;
        min-height: 38px;
        padding: 8px 12px;
        border: 1px solid #87837A;
        border-radius: 6px;
        background: #F6F5F2;
        color: #141619;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-variant-numeric: tabular-nums;
        font-size: 13px;
        line-height: 20px;
        outline: none;
        transition: border-color 150ms cubic-bezier(0.2, 0, 0, 1), box-shadow 150ms cubic-bezier(0.2, 0, 0, 1), background-color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .tf-input::placeholder {
        color: #5C626E;
      }
      .tf-input:hover {
        border-color: #3E434D;
      }
      .tf-input:focus {
        background: #FFFFFF;
        border-color: #A50034;
        box-shadow: 0 0 0 2px rgba(165, 0, 52, 0.14);
      }
      .tf-input.invalid {
        background: #FDF2F4;
        border-color: #B45309;
      }
      .err-list {
        font-size: 12px;
        font-weight: 500;
        line-height: 16px;
        color: #B45309;
      }
    `
  ];

  constructor() {
    super();
    this._touched = false;
    this._submitAttempted = false;
    this._blurTimer = 0;
    this._onSubmitAttempt = () => {
      this._submitAttempted = true;
      this.requestUpdate();
    };
  }

  connectedCallback() {
    super.connectedCallback?.();
    if (typeof document !== 'undefined') {
      document.addEventListener('uc7-form-submit-attempt', this._onSubmitAttempt);
    }
  }

  disconnectedCallback() {
    if (this._blurTimer) {
      clearTimeout(this._blurTimer);
      this._blurTimer = 0;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('uc7-form-submit-attempt', this._onSubmitAttempt);
    }
    super.disconnectedCallback?.();
  }

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const rawInvalid = p.isValid === false && Array.isArray(p.validationErrors) && p.validationErrors.length > 0;
    const showErrors = (this._touched || this._submitAttempted) && rawInvalid;
    const inputId = `${this.domId}-input`;
    const errId = `${this.domId}-error`;
    const placeholder = ('placeholder' in p && p.placeholder) ? p.placeholder : '';
    const inputType = p.variant === 'number' ? 'number' : (p.variant === 'obscured' ? 'password' : 'text');
    const val = p.value == null ? '' : String(p.value);
    const onInput = (ev) => {
      p.setValue?.(ev.target.value);
    };
    const onBlur = () => {
      if (this._touched) return;
      if (this._blurTimer) clearTimeout(this._blurTimer);
      this._blurTimer = setTimeout(() => {
        this._blurTimer = 0;
        if (!this.isConnected || this._touched) return;
        this._touched = true;
        this.requestUpdate();
      }, 80);
    };

    return litHtml`
      <div class="field">
        ${p.label ? litHtml`<label class="lbl" for=${inputId}>${p.label}</label>` : ''}
        ${p.variant === 'longText'
          ? litHtml`
              <textarea
                id=${inputId}
                class="tf-input ${showErrors ? 'invalid' : ''}"
                placeholder=${placeholder}
                aria-label=${p.accessibility?.label || p.label || ''}
                aria-invalid=${showErrors ? 'true' : 'false'}
                aria-describedby=${showErrors ? errId : ''}
                .value=${val}
                @input=${onInput}
                @blur=${onBlur}
              ></textarea>
            `
          : litHtml`
              <input
                id=${inputId}
                type=${inputType}
                class="tf-input ${showErrors ? 'invalid' : ''}"
                placeholder=${placeholder}
                aria-label=${p.accessibility?.label || p.label || ''}
                aria-invalid=${showErrors ? 'true' : 'false'}
                aria-describedby=${showErrors ? errId : ''}
                .value=${val}
                @input=${onInput}
                @blur=${onBlur}
              />
            `}
        ${showErrors
          ? litHtml`<div id=${errId} class="err-list" role="alert">${p.validationErrors.join(' · ')}</div>`
          : ''}
      </div>
    `;
  }
}

export function validateSliderNumericInput(rawText, min = 0, max = 100) {
  const trimmed = String(rawText ?? '').trim();
  const minVal = Number.isFinite(Number(min)) ? Number(min) : 0;
  const maxVal = Number.isFinite(Number(max)) ? Number(max) : 100;
  if (!trimmed) {
    return {
      valid: false,
      value: null,
      error: `Enter a number between ${minVal} and ${maxVal}.`
    };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return {
      valid: false,
      value: null,
      error: 'Enter a valid number.'
    };
  }
  if (num > maxVal) {
    return {
      valid: false,
      value: null,
      error: `Exceeds max cap (${maxVal}). Enter a value up to ${maxVal}.`
    };
  }
  if (num < minVal) {
    return {
      valid: false,
      value: null,
      error: `Below minimum (${minVal}). Enter a value between ${minVal} and ${maxVal}.`
    };
  }
  return { valid: true, value: num, error: '' };
}

class LgNumericSlider extends A2uiLitElement {
  static tagName = 'lg-a2ui-slider';
  static styles = [
    SHARED_STYLES,
    litCss`
      :host {
        display: block;
        width: 100%;
      }
      .slider-wrap {
        display: flex;
        flex-direction: column;
        gap: 8px;
        width: 100%;
      }
      .slider-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .lbl {
        font-size: 12.5px;
        font-weight: 600;
        color: #141619;
      }
      .num-box {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .num-input {
        box-sizing: border-box;
        width: 84px;
        min-height: 30px;
        padding: 4px 8px;
        border: 1px solid #87837A;
        border-radius: 6px;
        background: #FFFFFF;
        color: #141619;
        font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        font-variant-numeric: tabular-nums;
        font-size: 13px;
        font-weight: 600;
        text-align: right;
        outline: none;
        transition: border-color 150ms cubic-bezier(0.2, 0, 0, 1), box-shadow 150ms cubic-bezier(0.2, 0, 0, 1), background-color 150ms cubic-bezier(0.2, 0, 0, 1);
      }
      .num-input:hover {
        border-color: #3E434D;
      }
      .num-input:focus {
        border-color: #A50034;
        box-shadow: 0 0 0 2px rgba(165, 0, 52, 0.14);
      }
      .num-input.invalid {
        background: #FDF2F4;
        border-color: #B91C1C;
        color: #991B1B;
        box-shadow: 0 0 0 2px rgba(185, 28, 28, 0.12);
      }
      .cap-hint {
        font-size: 11.5px;
        font-weight: 500;
        color: #6C6960;
        font-variant-numeric: tabular-nums;
      }
      .slider-range {
        -webkit-appearance: none;
        appearance: none;
        width: 100%;
        height: 6px;
        border-radius: 9999px;
        background: linear-gradient(
          to right,
          #A50034 0%,
          #A50034 var(--pct, 0%),
          #E5E3DC var(--pct, 0%),
          #E5E3DC 100%
        );
        border: 1px solid #D6D4CE;
        outline: none;
        cursor: pointer;
      }
      .slider-range::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 16px;
        height: 16px;
        border-radius: 9999px;
        background: #A50034;
        border: 2px solid #FFFFFF;
        box-shadow: 0 1px 4px rgba(20, 22, 25, 0.28);
        cursor: pointer;
        transition: transform 120ms ease;
      }
      .slider-range::-webkit-slider-thumb:hover {
        transform: scale(1.1);
      }
      .slider-range::-moz-range-thumb {
        width: 16px;
        height: 16px;
        border-radius: 9999px;
        background: #A50034;
        border: 2px solid #FFFFFF;
        box-shadow: 0 1px 4px rgba(20, 22, 25, 0.28);
        cursor: pointer;
      }
      .err-list {
        font-size: 12px;
        font-weight: 500;
        line-height: 16px;
        color: #B91C1C;
      }
    `
  ];

  constructor() {
    super();
    this._draftText = '';
    this._localError = '';
    this._isFocused = false;
    this._submitAttempted = false;
    this._lastPropValue = undefined;
    this._onSubmitAttempt = () => {
      this._submitAttempted = true;
      const p = this.controller?.props;
      if (p) {
        const min = Number.isFinite(Number(p.min)) ? Number(p.min) : 0;
        const max = Number.isFinite(Number(p.max)) ? Number(p.max) : 100;
        const check = validateSliderNumericInput(this._draftText || String(p.value ?? min), min, max);
        if (!check.valid) this._localError = check.error;
      }
      this.requestUpdate();
    };
  }

  get hasValidationError() {
    return Boolean(this._localError);
  }

  connectedCallback() {
    super.connectedCallback?.();
    if (typeof document !== 'undefined') {
      document.addEventListener('uc7-form-submit-attempt', this._onSubmitAttempt);
    }
  }

  disconnectedCallback() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('uc7-form-submit-attempt', this._onSubmitAttempt);
    }
    super.disconnectedCallback?.();
  }

  render() {
    const p = this.controller?.props;
    if (!p) return '';

    const min = Number.isFinite(Number(p.min)) ? Number(p.min) : 0;
    const max = Number.isFinite(Number(p.max)) ? Number(p.max) : 100;
    const rawStep = (typeof p.steps === 'number' && p.steps > 0 && max > min)
      ? (max - min) / p.steps
      : 1;
    const stepAttr = Number.isInteger(rawStep) ? rawStep : Number(rawStep.toFixed(4));
    const currentNum = Number.isFinite(Number(p.value)) ? Number(p.value) : min;
    const clampedNum = Math.min(max, Math.max(min, currentNum));

    if (!this._isFocused && !this._localError && this._lastPropValue !== currentNum) {
      this._lastPropValue = currentNum;
      this._draftText = String(currentNum);
    } else if (!this._draftText && !this._isFocused) {
      this._lastPropValue = currentNum;
      this._draftText = String(currentNum);
    }

    const displayDraft = this._draftText;
    const pct = max > min ? Math.min(100, Math.max(0, ((clampedNum - min) / (max - min)) * 100)) : 0;
    const rangeId = `${this.domId}-range`;
    const numId = `${this.domId}-num`;
    const errId = `${this.domId}-err`;

    const modelErrors = (p.isValid === false && Array.isArray(p.validationErrors))
      ? p.validationErrors
      : [];
    const errorMsg = this._localError || (this._submitAttempted && modelErrors.length ? modelErrors.join(' · ') : '');
    const showError = Boolean(errorMsg);

    const onNumberFocus = () => {
      this._isFocused = true;
    };

    const onNumberInput = (ev) => {
      const raw = ev.target.value;
      this._draftText = raw;
      const check = validateSliderNumericInput(raw, min, max);
      if (check.valid) {
        this._localError = '';
        this._lastPropValue = check.value;
        p.setValue?.(check.value);
      } else {
        this._localError = check.error;
      }
      this.requestUpdate();
    };

    const onNumberBlur = () => {
      this._isFocused = false;
      const check = validateSliderNumericInput(this._draftText, min, max);
      if (check.valid) {
        this._localError = '';
        this._draftText = String(check.value);
        this._lastPropValue = check.value;
        p.setValue?.(check.value);
      } else {
        this._localError = check.error;
      }
      this.requestUpdate();
    };

    const onRangeInput = (ev) => {
      const next = Number(ev.target.value);
      if (!Number.isFinite(next)) return;
      this._localError = '';
      this._draftText = String(next);
      this._lastPropValue = next;
      p.setValue?.(next);
      this.requestUpdate();
    };

    return litHtml`
      <div class="slider-wrap">
        <div class="slider-head">
          ${p.label ? litHtml`<label class="lbl" for=${rangeId}>${p.label}</label>` : litHtml`<span class="lbl"></span>`}
          <div class="num-box">
            <input
              id=${numId}
              type="number"
              class="num-input ${showError ? 'invalid' : ''}"
              min=${min}
              max=${max}
              step=${stepAttr}
              inputmode="numeric"
              aria-label=${`${p.accessibility?.label || p.label || 'Value'} numeric input`}
              aria-invalid=${showError ? 'true' : 'false'}
              aria-describedby=${showError ? errId : ''}
              .value=${displayDraft}
              @focus=${onNumberFocus}
              @input=${onNumberInput}
              @blur=${onNumberBlur}
            />
            <span class="cap-hint">/ ${max}</span>
          </div>
        </div>
        <input
          id=${rangeId}
          type="range"
          class="slider-range"
          min=${min}
          max=${max}
          step=${stepAttr}
          style=${`--pct:${pct.toFixed(2)}%`}
          aria-label=${p.accessibility?.label || p.label || 'Range slider'}
          aria-invalid=${showError ? 'true' : 'false'}
          .value=${String(clampedNum)}
          @input=${onRangeInput}
        />
        ${showError ? litHtml`<div id=${errId} class="err-list" role="alert">${errorMsg}</div>` : ''}
      </div>
    `;
  }
}

class LgSubmittalReadinessBoard extends A2uiLitElement {
  static tagName = 'lg-a2ui-submittal-readiness';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card { background: #FFFFFF; border: 1px solid #D6D4CE; border-radius: 8px; overflow: hidden; }
      .hdr { padding: 14px 18px; border-bottom: 1px solid #D6D4CE; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
      .hdr h3 { margin: 0; font-size: 15px; font-weight: 600; color: #141619; }
      .meta { font-size: 12px; color: #5C626E; margin-top: 2px; }
      .kpi-row { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 18px; background: #F6F5F2; border-bottom: 1px solid #E5E3DC; font-size: 12px; font-variant-numeric: tabular-nums; }
      .sku-list { display: flex; flex-direction: column; gap: 10px; padding: 14px 18px; }
      .sku-box { border: 1px solid #E5E3DC; border-radius: 6px; padding: 10px 12px; background: #FAF9F6; }
      .sku-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
      .sku-code { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12.5px; font-weight: 700; color: #141619; }
      .chk-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 6px; }
      .chk-item { display: flex; justify-content: space-between; align-items: center; gap: 8px; background: #FFFFFF; border: 1px solid #E5E3DC; border-radius: 5px; padding: 6px 8px; font-size: 11.5px; }
      .chk-ok { color: #0D6E52; font-weight: 600; }
      .chk-miss { color: #B45309; font-weight: 600; }
      .foot { padding: 12px 18px; border-top: 1px solid #D6D4CE; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
      .btn-row { display: flex; flex-wrap: wrap; gap: 8px; }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const items = Array.isArray(p.items) ? p.items : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];
    return litHtml`
      <div class="card">
        <div class="hdr">
          <div>
            <h3>${p.title || 'Submittal Package Readiness'}</h3>
            <div class="meta">Project ${p.projectId || 'ACTIVE'} · Verified LG commercial specs &amp; documents</div>
          </div>
          <span class="badge ${Number(p.overallReadinessPct || 0) >= 75 ? 'emerald' : 'warning'}">${Number(p.overallReadinessPct || 0)}% Attached</span>
        </div>
        <div class="kpi-row">
          <span>Attached: <strong>${Number(p.attachedCount || 0)}</strong></span>
          <span>·</span>
          <span>Missing → LG Rep Verification Required: <strong>${Number(p.missingCount || 0)}</strong></span>
        </div>
        <div class="sku-list">
          ${items.map((item) => litHtml`
            <div class="sku-box">
              <div class="sku-head">
                <div>
                  <span class="sku-code">${item.sku || ''}</span>
                  <span class="meta"> · ${item.name || ''}</span>
                </div>
                ${item.docUrl ? litHtml`<a class="badge" href=${item.docUrl} target="_blank" rel="noopener noreferrer">Spec PDF ↗</a>` : ''}
              </div>
              <div class="chk-grid">
                ${(Array.isArray(item.checks) ? item.checks : []).map((chk) => litHtml`
                  <div class="chk-item">
                    <span>${chk.label || ''}</span>
                    <span class=${chk.attached ? 'chk-ok' : 'chk-miss'}>${chk.status || (chk.attached ? 'Attached' : 'Missing → LG Rep Verification Required')}</span>
                  </div>
                `)}
              </div>
            </div>
          `)}
        </div>
        ${actions.length ? litHtml`
          <div class="foot">
            <span class="meta">Missing ADA, 208V derating, or BABA origin docs route to your LG Sales Rep for technical sign-off.</span>
            <div class="btn-row">
              ${actions.map((act) => litHtml`
                <button type="button" class="btn ${act.variant === 'primary' ? 'primary' : ''}"
                  @click=${() => dispatchCustomAction(this, act)}>${act.label || 'Action'}</button>
              `)}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }
}

class LgBsrCollabRequestComposer extends A2uiLitElement {
  static tagName = 'lg-a2ui-bsr-collab-composer';
  static styles = [
    SHARED_STYLES,
    litCss`
      .card { background: #FFFFFF; border: 1px solid #D6D4CE; border-radius: 8px; overflow: hidden; }
      .hdr { padding: 14px 18px; border-bottom: 1px solid #D6D4CE; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
      .hdr h3 { margin: 0; font-size: 15px; font-weight: 600; color: #141619; }
      .meta { font-size: 12px; color: #5C626E; margin-top: 2px; }
      .pills { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 18px; background: #F6F5F2; border-bottom: 1px solid #E5E3DC; }
      .pill { padding: 4px 10px; border-radius: 999px; border: 1px solid #D6D4CE; background: #FFFFFF; font-size: 11.5px; font-weight: 600; color: #3E434D; }
      .pill.active { background: #A50034; border-color: #A50034; color: #FFFFFF; }
      .body { padding: 14px 18px; display: flex; flex-direction: column; gap: 10px; }
      .line-row { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; border: 1px solid #E5E3DC; border-radius: 6px; font-size: 12.5px; font-variant-numeric: tabular-nums; }
      .note-box { padding: 8px 10px; border-radius: 6px; background: #FEF6EC; border: 1px solid #F6CCA3; font-size: 12px; color: #7C2D12; }
      .diff-box { padding: 10px 12px; border-radius: 6px; background: #EDF7F3; border: 1px solid #9CD7C3; font-size: 12.5px; color: #0D6E52; }
      .foot { padding: 12px 18px; border-top: 1px solid #D6D4CE; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
      .btn-row { display: flex; flex-wrap: wrap; gap: 8px; }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const types = ['SPA', 'EOL', 'TECH', 'COI', 'DISP'];
    const selectedType = String(p.selectedRequestType || 'SPA').toUpperCase();
    const lines = Array.isArray(p.lineItems) ? p.lineItems : [];
    const actions = Array.isArray(p.actions) ? p.actions : [];
    return litHtml`
      <div class="card">
        <div class="hdr">
          <div>
            <h3>${p.title || 'Structured Sales Rep Review Request'}</h3>
            <div class="meta">Project ${p.projectId || ''} · Revision ${p.quoteRevisionId || 'REV-1'} · Delivery: ${p.deliveryTier || 'standard'}</div>
          </div>
          <span class="badge indigo">${p.pricingBadge || 'Reference Budget Estimate (Non-Binding)'}</span>
        </div>
        <div class="pills">
          ${types.map((t) => litHtml`<span class="pill ${t === selectedType ? 'active' : ''}">[UC7-${t}]</span>`)}
        </div>
        <div class="body">
          ${p.summaryDraft ? litHtml`<div class="meta"><strong>Draft Summary:</strong> ${p.summaryDraft}</div>` : ''}
          ${lines.map((it) => litHtml`
            <div class="line-row">
              <span><strong>${it.sku || ''}</strong> · ${it.name || ''}</span>
              <span>${Number(it.qty || 1)} units · $${Number(it.unitMsrpUsd || 0).toLocaleString('en-US')} List</span>
            </div>
          `)}
          ${p.accessoriesNote ? litHtml`<div class="note-box">${p.accessoriesNote}</div>` : ''}
          ${p.confirmedDiff ? litHtml`<div class="diff-box">${p.confirmedDiff}</div>` : ''}
        </div>
        ${actions.length ? litHtml`
          <div class="foot">
            <span class="meta">Submitting freezes ${p.quoteRevisionId || 'revision'} and routes to your assigned LG Sales Rep.</span>
            <div class="btn-row">
              ${actions.map((act) => litHtml`
                <button type="button" class="btn ${act.variant === 'primary' ? 'primary' : ''}"
                  @click=${() => dispatchCustomAction(this, act)}>${act.label || 'Submit'}</button>
              `)}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }
}

const CUSTOM_COMPONENT_DEFS = [
  {
    name: 'SectionHeader',
    schema: z.object({
      eyebrow: z.any().optional(),
      title: z.any(),
      subtitle: z.any().optional(),
      badge: z.any().optional(),
      badgeTone: z.any().optional()
    }),
    tagName: LgSectionHeader.tagName,
    element: LgSectionHeader
  },
  {
    name: 'KpiStrip',
    schema: z.object({
      items: z.any()
    }),
    tagName: LgKpiStrip.tagName,
    element: LgKpiStrip
  },
  {
    name: 'SpecTable',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      badge: z.any().optional(),
      badgeTone: z.any().optional(),
      rows: z.any(),
      footerNote: z.any().optional(),
      actions: z.any().optional()
    }),
    tagName: LgSpecTable.tagName,
    element: LgSpecTable
  },
  {
    name: 'BadgeGroup',
    schema: z.object({
      items: z.any()
    }),
    tagName: LgBadgeGroup.tagName,
    element: LgBadgeGroup
  },
  {
    name: 'ProductCard',
    schema: z.object({
      sku: z.any(),
      name: z.any(),
      imageUrl: z.any().optional(),
      statusLabel: z.any().optional(),
      priceLabel: z.any().optional(),
      streetLowLabel: z.any().optional(),
      rebateLabel: z.any().optional(),
      specs: z.any().optional(),
      highlights: z.any().optional(),
      actions: z.any().optional()
    }),
    tagName: LgProductCard.tagName,
    element: LgProductCard
  },
  {
    name: 'ComparisonMatrix',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      models: z.any(),
      rows: z.any()
    }),
    tagName: LgComparisonMatrix.tagName,
    element: LgComparisonMatrix
  },
  {
    name: 'InteractivePromptGrid',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      items: z.any()
    }),
    tagName: LgInteractivePromptGrid.tagName,
    element: LgInteractivePromptGrid
  },
  {
    name: 'CrosswalkSplitCard',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      badge: z.any().optional(),
      competitor: z.any(),
      lgProduct: z.any(),
      deltas: z.any(),
      actions: z.any().optional()
    }),
    tagName: LgCrosswalkSplitCard.tagName,
    element: LgCrosswalkSplitCard
  },
  {
    name: 'ClearanceFitDiagram',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      sku: z.any(),
      targetOpeningIn: z.any().optional(),
      widthIn: z.any().optional(),
      depthIn: z.any().optional(),
      heightIn: z.any().optional(),
      doorOpenWidthIn: z.any().optional(),
      doorOpenDepthIn: z.any().optional(),
      clearanceText: z.any().optional(),
      fitStatus: z.any(),
      statusLabel: z.any().optional(),
      marginText: z.any().optional(),
      collapsible: z.any().optional(),
      defaultCollapsed: z.any().optional(),
      actions: z.any().optional()
    }),
    tagName: LgClearanceFitDiagram.tagName,
    element: LgClearanceFitDiagram
  },
  {
    name: 'TcoBarChart',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      mode: z.any().optional(),
      units: z.any().optional(),
      discountRatePct: z.any().optional(),
      series: z.any(),
      footnote: z.any().optional()
    }),
    tagName: LgTcoBarChart.tagName,
    element: LgTcoBarChart
  },
  {
    name: 'ComplianceCallout',
    schema: z.object({
      title: z.any(),
      message: z.any().optional(),
      badge: z.any().optional(),
      tone: z.any().optional(),
      pills: z.any().optional(),
      actions: z.any().optional()
    }),
    tagName: LgComplianceCallout.tagName,
    element: LgComplianceCallout
  },
  {
    name: 'UnitMixSuiteMatrix',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      badge: z.any().optional(),
      finishFamily: z.any().optional(),
      finishOptions: z.any().optional(),
      typologies: z.any(),
      summary: z.any(),
      actions: z.any().optional()
    }),
    tagName: LgUnitMixSuiteMatrix.tagName,
    element: LgUnitMixSuiteMatrix
  },
  {
    name: 'RfpSubstitutionBoard',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      badge: z.any().optional(),
      projectUnits: z.any().optional(),
      rows: z.any(),
      totals: z.any(),
      actions: z.any().optional()
    }),
    tagName: LgRfpSubstitutionBoard.tagName,
    element: LgRfpSubstitutionBoard
  },
  {
    name: 'TradeoffParetoExplorer',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      category: z.any().optional(),
      xAxis: z.any(),
      yAxis: z.any(),
      axisPresets: z.any().optional(),
      targetBox: z.any().optional(),
      points: z.any(),
      excludedCount: z.any().optional(),
      pinnedSkus: z.any().optional(),
      actions: z.any().optional()
    }),
    tagName: LgTradeoffParetoExplorer.tagName,
    element: LgTradeoffParetoExplorer
  },
  {
    name: 'SuiteElevationBoard',
    schema: z.object({
      title: z.any().optional(),
      subtitle: z.any().optional(),
      harmonyStatus: z.any().optional(),
      harmonyLabel: z.any().optional(),
      harmonyMessage: z.any().optional(),
      activeFinishFamily: z.any().optional(),
      finishSwatches: z.any().optional(),
      counterLineHeightIn: z.any().optional(),
      totalLinearWidthIn: z.any().optional(),
      appliances: z.any(),
      actions: z.any().optional()
    }),
    tagName: LgSuiteElevationBoard.tagName,
    element: LgSuiteElevationBoard
  },
  {
    name: 'SubmittalReadinessBoard',
    schema: z.object({
      title: z.any().optional(),
      projectId: z.any().optional(),
      overallReadinessPct: z.any().optional(),
      attachedCount: z.any().optional(),
      missingCount: z.any().optional(),
      items: z.any(),
      actions: z.any().optional()
    }),
    tagName: LgSubmittalReadinessBoard.tagName,
    element: LgSubmittalReadinessBoard
  },
  {
    name: 'BsrCollabRequestComposer',
    schema: z.object({
      title: z.any().optional(),
      projectId: z.any().optional(),
      quoteRevisionId: z.any().optional(),
      selectedRequestType: z.any().optional(),
      pricingBadge: z.any().optional(),
      deliveryTier: z.any().optional(),
      accessoriesNote: z.any().optional(),
      lineItems: z.any(),
      summaryDraft: z.any().optional(),
      confirmedDiff: z.any().optional(),
      actions: z.any().optional()
    }),
    tagName: LgBsrCollabRequestComposer.tagName,
    element: LgBsrCollabRequestComposer
  }
];

const basicDateTimeDef = basicCatalog.components.get('DateTimeInput');
const basicTextFieldDef = basicCatalog.components.get('TextField');
const basicSliderDef = basicCatalog.components.get('Slider');
const OVERRIDDEN_BASIC_COMPONENTS = [...basicCatalog.components.values()].map((def) => {
  if (def?.name === 'DateTimeInput' && basicDateTimeDef) {
    return { ...basicDateTimeDef, tagName: LgEnglishDateTimeInput.tagName, element: LgEnglishDateTimeInput };
  }
  if (def?.name === 'TextField' && basicTextFieldDef) {
    return { ...basicTextFieldDef, tagName: LgDeferredTextField.tagName, element: LgDeferredTextField };
  }
  if (def?.name === 'Slider' && basicSliderDef) {
    return { ...basicSliderDef, tagName: LgNumericSlider.tagName, element: LgNumericSlider };
  }
  return def;
});

if (typeof customElements !== 'undefined') {
  if (!customElements.get(LgEnglishDateTimeInput.tagName)) {
    customElements.define(LgEnglishDateTimeInput.tagName, LgEnglishDateTimeInput);
  }
  if (!customElements.get(LgDeferredTextField.tagName)) {
    customElements.define(LgDeferredTextField.tagName, LgDeferredTextField);
  }
  if (!customElements.get(LgNumericSlider.tagName)) {
    customElements.define(LgNumericSlider.tagName, LgNumericSlider);
  }
  for (const def of CUSTOM_COMPONENT_DEFS) {
    if (!customElements.get(def.tagName)) {
      customElements.define(def.tagName, def.element);
    }
  }
}

export const lgB2bCatalog = basicCatalog.copyWith({
  catalogId: UC7_B2B_CATALOG_ID,
  components: [...OVERRIDDEN_BASIC_COMPONENTS, ...CUSTOM_COMPONENT_DEFS],
  functions: BASIC_FUNCTIONS
});

export { Catalog };
