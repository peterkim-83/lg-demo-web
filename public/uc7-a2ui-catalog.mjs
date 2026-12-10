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
  'ComplianceCallout'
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
    color: #0F172A;
    color-scheme: light;
    animation: lgBlockEnter 220ms cubic-bezier(0.2, 0, 0, 1);
  }
  *, *::before, *::after {
    box-sizing: border-box;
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
  .mono {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-variant-numeric: tabular-nums;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 10px;
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 600;
    line-height: 16px;
    border: 1px solid #E7E5E4;
    background: #F4F3F0;
    color: #334155;
    white-space: nowrap;
  }
  .badge.crimson {
    background: #FFECED;
    border-color: #FECDD3;
    color: #A50034;
  }
  .badge.emerald {
    background: #ECFDF5;
    border-color: #A7F3D0;
    color: #047857;
  }
  .badge.indigo {
    background: #EEF2FF;
    border-color: #C7D2FE;
    color: #1D4ED8;
  }
  .badge.warning {
    background: #FFFBEB;
    border-color: #FDE68A;
    color: #B45309;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    padding: 0 14px;
    border-radius: 8px;
    font-family: 'IBM Plex Sans', -apple-system, sans-serif;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid #D6D3D1;
    background: #FFFFFF;
    color: #0F172A;
    transition: background-color 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out;
    white-space: nowrap;
  }
  .btn:hover {
    background: #F8F7F4;
    border-color: #A8A29E;
  }
  .btn.primary {
    background: #A50034;
    border-color: #A50034;
    color: #FFFFFF;
  }
  .btn.primary:hover {
    background: #7A0024;
    border-color: #7A0024;
  }
  .btn.ghost {
    border-color: transparent;
    background: transparent;
    color: #475569;
    padding: 0 8px;
  }
  .btn.ghost:hover {
    background: #F4F3F0;
    color: #0F172A;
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
        background: #FFFFFF;
        border: 1px solid #E7E5E4;
        border-radius: 12px;
        padding: 16px 20px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 16px;
      }
      .copy {
        min-width: 0;
        flex: 1;
      }
      .eyebrow {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.45px;
        text-transform: uppercase;
        color: #1D4ED8;
        margin-bottom: 5px;
      }
      h2 {
        margin: 0;
        font-family: 'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif;
        font-size: 20px;
        font-weight: 700;
        line-height: 26px;
        letter-spacing: -0.02em;
        color: #0F172A;
      }
      .sub {
        margin: 6px 0 0 0;
        font-size: 13.5px;
        line-height: 20px;
        color: #475569;
      }
      .wrap > .badge {
        flex-shrink: 0;
        white-space: nowrap;
      }
      @media (max-width: 720px) {
        .wrap { flex-direction: column; }
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p) return '';
    const tone = ['crimson', 'emerald', 'indigo'].includes(p.badgeTone) ? p.badgeTone : '';
    return litHtml`
      <div class="wrap">
        <div class="copy">
          ${p.eyebrow ? litHtml`<div class="eyebrow">${p.eyebrow}</div>` : ''}
          <h2>${p.title || ''}</h2>
          ${p.subtitle ? litHtml`<p class="sub">${p.subtitle}</p>` : ''}
        </div>
        ${p.badge ? litHtml`<span class="badge ${tone}">${p.badge}</span>` : ''}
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
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 12px;
      }
      .grid.count-4 {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
      @media (max-width: 720px) {
        .grid.count-4 {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      .kpi {
        background: #FFFFFF;
        border: 1px solid #E7E5E4;
        border-radius: 12px;
        padding: 16px 18px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 6px;
        min-width: 0;
      }
      .label {
        font-size: 11.5px;
        font-weight: 600;
        color: #64748B;
        line-height: 16px;
      }
      .val-row {
        display: flex;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 8px;
      }
      .val {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-variant-numeric: tabular-nums;
        font-size: 22px;
        font-weight: 700;
        line-height: 28px;
        letter-spacing: -0.03em;
        color: #0F172A;
      }
      .val.positive { color: #047857; }
      .val.accent { color: #A50034; }
      .delta {
        font-size: 11px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 9999px;
        background: #F1F5F9;
        color: #334155;
      }
      .delta.positive { background: #ECFDF5; color: #047857; }
      .delta.accent { background: #FFECED; color: #A50034; }
      .cap {
        font-size: 12px;
        line-height: 17px;
        color: #64748B;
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
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        padding: 18px 20px;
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
        color: #0F172A;
      }
      .sub {
        margin: 3px 0 0 0;
        font-size: 12.5px;
        line-height: 18px;
        color: #64748B;
      }
      .rows {
        border-top: 1px solid #E2E8F0;
      }
      .row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 16px;
        padding: 9px 0;
        border-bottom: 1px solid #F1F5F9;
        font-size: 13px;
        line-height: 19px;
      }
      .row:last-child {
        border-bottom: none;
      }
      .row.highlight {
        background: #F8FAFC;
        margin: 4px -10px 0;
        padding: 10px 10px;
        border-radius: 8px;
        border-bottom: none;
      }
      .r-label {
        color: #64748B;
        font-weight: 500;
        flex-shrink: 0;
      }
      .row.highlight .r-label {
        color: #0F172A;
        font-weight: 700;
      }
      .r-val {
        color: #0F172A;
        font-weight: 600;
        text-align: right;
        word-break: break-word;
      }
      .r-val.positive { color: #047857; }
      .r-val.accent { color: #A50034; }
      .row.highlight .r-val {
        font-size: 15px;
        font-weight: 700;
      }
      .footer {
        font-size: 12px;
        line-height: 17px;
        color: #475569;
        background: #F8FAFC;
        border: 1px solid #E2E8F0;
        border-radius: 8px;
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
    const tone = ['crimson', 'emerald', 'indigo'].includes(p.badgeTone) ? p.badgeTone : '';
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
          const tone = ['crimson', 'emerald', 'indigo'].includes(item?.tone) ? item.tone : '';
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
        border: 1px solid #E7E5E4;
        border-radius: 12px;
        padding: 18px 20px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
        display: grid;
        grid-template-columns: 124px minmax(0, 1fr);
        gap: 18px;
        align-items: start;
        transition: border-color 150ms ease-out, box-shadow 150ms ease-out;
      }
      .card:hover {
        border-color: #D6D3D1;
        box-shadow: 0 4px 12px rgba(15, 23, 42, 0.06);
      }
      .thumb {
        width: 124px;
        height: 124px;
        border-radius: 10px;
        border: 1px solid #E7E5E4;
        background: #FFFFFF;
        padding: 8px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        transition: border-color 150ms ease-out, box-shadow 150ms ease-out;
      }
      .thumb.is-zoomable {
        cursor: zoom-in;
      }
      .thumb.is-zoomable:hover,
      .thumb.is-zoomable:focus-visible {
        border-color: #A50034;
        box-shadow: 0 0 0 3px rgba(165, 0, 52, 0.12);
        outline: none;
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
        gap: 10px;
      }
      .meta-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      h3 {
        margin: 0;
        font-family: 'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif;
        font-size: 16px;
        font-weight: 700;
        line-height: 22px;
        letter-spacing: -0.015em;
        color: #0F172A;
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
        font-size: 16.5px;
        font-weight: 700;
        color: #0F172A;
      }
      .specs-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
        gap: 6px 14px;
        padding: 10px 12px;
        background: #FAF9F6;
        border: 1px solid #E7E5E4;
        border-radius: 8px;
      }
      .spec-cell {
        display: flex;
        flex-direction: column;
        gap: 1px;
        min-width: 0;
      }
      .s-lbl {
        font-size: 11px;
        font-weight: 600;
        color: #64748B;
      }
      .s-val {
        font-size: 12.5px;
        font-weight: 600;
        line-height: 17px;
        color: #0F172A;
        white-space: normal;
        overflow-wrap: break-word;
      }
      .highlights {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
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
            <span class="badge mono">${p.sku || ''}</span>
            ${p.statusLabel ? litHtml`<span class="badge emerald">${p.statusLabel}</span>` : ''}
            ${p.rebateLabel ? litHtml`<span class="badge crimson">${p.rebateLabel}</span>` : ''}
          </div>
          <h3>${p.name || ''}</h3>
          <div class="price-bar">
            ${p.priceLabel ? litHtml`<span class="price-main">${p.priceLabel}</span>` : ''}
            ${p.streetLowLabel ? litHtml`<span class="badge emerald">${p.streetLowLabel}</span>` : ''}
          </div>
          ${specs.length ? litHtml`
            <div class="specs-grid">
              ${specs.slice(0, 6).map((sp) => litHtml`
                <div class="spec-cell">
                  <span class="s-lbl">${sp?.label || ''}</span>
                  <span class="s-val" title=${sp?.value || ''}>${sp?.value || ''}</span>
                </div>
              `)}
            </div>
          ` : ''}
          ${highlights.length ? litHtml`
            <div class="highlights">
              ${highlights.slice(0, 3).map((h) => litHtml`<span class="badge">${h}</span>`)}
            </div>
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
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        overflow: hidden;
      }
      .hdr {
        padding: 18px 20px 14px;
        border-bottom: 1px solid #E2E8F0;
      }
      .hdr h3 {
        margin: 0;
        font-size: 16px;
        font-weight: 700;
        color: #0F172A;
      }
      .hdr p {
        margin: 4px 0 0;
        font-size: 13px;
        color: #64748B;
      }
      .scroll {
        overflow-x: auto;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
        min-width: 620px;
      }
      th, td {
        padding: 12px 14px;
        border-bottom: 1px solid #E2E8F0;
        text-align: left;
        vertical-align: top;
        font-size: 13px;
        line-height: 19px;
      }
      thead th {
        padding: 18px 14px 14px;
        vertical-align: top;
      }
      tr:last-child td {
        border-bottom: none;
      }
      .col-spec {
        width: 165px;
        color: #64748B;
        font-weight: 600;
        font-size: 12px;
        background: #F8FAFC;
      }
      .m-head {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 8px;
      }
      .m-thumb {
        width: 72px;
        height: 72px;
        border-radius: 8px;
        border: 1px solid #E2E8F0;
        padding: 4px;
        margin-top: 2px;
        background: #FFFFFF;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        cursor: zoom-in;
        transition: border-color 150ms ease-out, box-shadow 150ms ease-out;
      }
      .m-thumb:hover,
      .m-thumb:focus-visible {
        border-color: #A50034;
        box-shadow: 0 0 0 3px rgba(165, 0, 52, 0.12);
        outline: none;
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
        font-size: 13px;
        font-weight: 600;
        line-height: 18px;
        color: #0F172A;
        overflow-wrap: break-word;
        word-break: break-word;
      }
      .val-cell {
        color: #0F172A;
        font-weight: 500;
        overflow-wrap: break-word;
        word-break: break-word;
      }
      .val-cell.winner {
        background: #ECFDF5;
        color: #047857;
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
              <col style="width:165px" />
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
                    const isWinner = Number(r?.highlightIndex) === idx;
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
        color: #0F172A;
      }
      .hdr span {
        font-size: 12px;
        color: #64748B;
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
        border: 1px solid #E7E5E4;
        border-radius: 12px;
        padding: 14px 16px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
        cursor: pointer;
        display: flex;
        flex-direction: column;
        gap: 6px;
        font-family: 'IBM Plex Sans', -apple-system, sans-serif;
        transition: border-color 150ms ease-out, background-color 150ms ease-out, box-shadow 150ms ease-out;
      }
      .tile:hover {
        border-color: #A50034;
        background: #FFFDFC;
        box-shadow: 0 4px 12px rgba(165, 0, 52, 0.06);
      }
      .tile-top {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        width: 100%;
        gap: 8px;
      }
      .tile-title {
        min-width: 0;
        flex: 1;
        font-family: 'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif;
        font-size: 13.5px;
        font-weight: 700;
        line-height: 19px;
        color: #0F172A;
      }
      .tile-top .badge {
        flex-shrink: 0;
        white-space: nowrap;
        margin-top: 1px;
      }
      .tile-desc {
        font-size: 12.5px;
        line-height: 18px;
        color: #475569;
      }
    `
  ];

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
        border: 1px solid #E7E5E4;
        border-radius: 12px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
        overflow: hidden;
      }
      .hdr {
        padding: 13px 18px;
        border-bottom: 1px solid #E7E5E4;
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .hdr h3 {
        margin: 0;
        font-family: 'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif;
        font-size: 16px;
        font-weight: 700;
        letter-spacing: -0.015em;
        color: #0F172A;
      }
      .hdr p {
        margin: 3px 0 0;
        font-size: 12.5px;
        color: #475569;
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
        padding: 13px 16px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .pane.baseline {
        background: #FAF9F6;
        border-right: 1px solid #E7E5E4;
      }
      .pane-top {
        min-width: 0;
        min-height: 68px;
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
        font-size: 10.5px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.45px;
        color: #64748B;
      }
      .pane.upgrade .pane-eyebrow {
        color: #A50034;
      }
      .pane-sku {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 16px;
        font-weight: 700;
        color: #0F172A;
        margin-top: 2px;
        overflow-wrap: anywhere;
      }
      .pane-name {
        font-size: 12.5px;
        color: #475569;
        margin-top: 2px;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .mini-thumb {
        width: 64px;
        height: 64px;
        border-radius: 8px;
        border: 1px solid #E7E5E4;
        background: #FFFFFF;
        padding: 4px;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        cursor: zoom-in;
        flex-shrink: 0;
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
        border: 1px solid #E7E5E4;
        border-radius: 8px;
        padding: 8px 10px;
      }
      .pane.upgrade .spec-box {
        background: #FAF9F6;
      }
      .spec-box.is-advantage,
      .pane.upgrade .spec-box.is-advantage {
        background: #ECFDF5;
        border-color: #A7F3D0;
      }
      .spec-box.is-advantage .sb-val {
        color: #047857;
      }
      .sb-lbl {
        font-size: 10.5px;
        color: #64748B;
        font-weight: 500;
      }
      .sb-val {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 13px;
        font-weight: 600;
        color: #0F172A;
        margin-top: 2px;
      }
      .deltas {
        padding: 14px 20px;
        background: #F4F3F0;
        border-top: 1px solid #E7E5E4;
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
        gap: 14px;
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
        color: #0F172A;
      }
      .delta-val {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-weight: 700;
        color: #1D4ED8;
      }
      .delta-val.positive { color: #047857; }
      .delta-val.accent { color: #A50034; }
      .bar-track {
        height: 7px;
        border-radius: 9999px;
        background: #E7E5E4;
        overflow: hidden;
      }
      .bar-fill {
        height: 100%;
        border-radius: 9999px;
        background: #1D4ED8;
      }
      .bar-fill.positive { background: #047857; }
      .bar-fill.accent { background: #A50034; }
      .delta-cap {
        font-size: 11px;
        color: #475569;
        line-height: 15px;
      }
      .actions {
        padding: 12px 20px;
        border-top: 1px solid #E7E5E4;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        background: #FFFFFF;
      }
      @media (max-width: 720px) {
        .split { grid-template-columns: 1fr; }
        .pane.baseline { border-right: none; border-bottom: 1px solid #E7E5E4; }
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
                if (!isAdvantage && compMatch) {
                  if (lbl.includes('energy star')) {
                    isAdvantage = lgRaw.toLowerCase().includes('certified') && !compRaw.toLowerCase().includes('certified');
                  } else {
                    const lgNum = parseFloat(lgRaw);
                    const compNum = parseFloat(compRaw);
                    if (Number.isFinite(lgNum) && Number.isFinite(compNum)) {
                      if (lbl.includes('noise') || lbl.includes('dba') || lbl.includes('energy') || lbl.includes('kwh')) {
                        isAdvantage = lgNum < compNum;
                      } else if (lbl.includes('capacity') || lbl.includes('ft')) {
                        isAdvantage = lgNum > compNum;
                      }
                    }
                  }
                }
                return litHtml`
                  <div class="spec-box ${isAdvantage ? 'is-advantage' : ''}">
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
              const tone = d?.tone === 'positive' || d?.tone === 'accent' ? d.tone : '';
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
        border: 1px solid #E7E5E4;
        border-radius: 12px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
        overflow: hidden;
      }
      .hdr {
        padding: 16px 20px;
        border-bottom: 1px solid #E7E5E4;
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .hdr h3 {
        margin: 0;
        font-family: 'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif;
        font-size: 16px;
        font-weight: 700;
        color: #0F172A;
      }
      .hdr p {
        margin: 3px 0 0;
        font-size: 12.5px;
        color: #475569;
      }
      .hdr > .badge {
        flex-shrink: 0;
        white-space: nowrap;
      }
      .grid-canvas {
        padding: 20px;
        background-color: #FAF9F6;
        background-size: 20px 20px;
        background-image:
          linear-gradient(to right, rgba(29, 78, 216, 0.055) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(29, 78, 216, 0.055) 1px, transparent 1px);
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
        border: 1px dashed #94A3B8;
        border-radius: 10px;
        padding: 20px 22px;
        text-align: center;
      }
      .placeholder-title {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 12px;
        font-weight: 700;
        color: #0F172A;
        letter-spacing: 0.3px;
      }
      .placeholder-sub {
        margin-top: 6px;
        font-size: 12.5px;
        line-height: 18px;
        color: #475569;
      }
      .foot {
        padding: 12px 20px;
        border-top: 1px solid #E7E5E4;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        background: #FFFFFF;
      }
      .foot-note {
        font-size: 12px;
        color: #475569;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
    `
  ];

  render() {
    const p = this.controller?.props;
    if (!p) return '';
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
    const alcoveSpan = alcoveRight - alcoveLeft; // 400px represents opening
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

    return litHtml`
      <section class="card">
        <div class="hdr">
          <div>
            <h3>${p.title || `Clearance Blueprint · ${p.sku || ''}`}</h3>
            <p>${p.subtitle || p.marginText || ''}</p>
          </div>
          <span class="badge mono ${badgeCls}">${p.statusLabel || fitStatus.toUpperCase()}</span>
        </div>
        <div class="grid-canvas">
          ${!hasOuterDims ? litHtml`
            <div class="placeholder-box">
              <div class="placeholder-title">CAD Outer Dimensions Not Listed in SQLite</div>
              <div class="placeholder-sub">${p.marginText || 'Verify standard built-in cutout and manufacturer installation PDF before millwork sign-off.'}</div>
            </div>
          ` : hasDoorSwing ? litHtml`
            <div class="svg-wrap">
              <svg viewBox="0 0 680 330" xmlns="http://www.w3.org/2000/svg" role="img" aria-label=${`Top-down clearance plan for ${p.sku || 'LG appliance'}`}>
                <rect x="128" y="42" width="12" height="168" fill="#E7E5E4" stroke="#0F172A" stroke-width="1"></rect>
                <rect x="128" y="38" width="424" height="12" fill="#E7E5E4" stroke="#0F172A" stroke-width="1"></rect>
                <rect x="540" y="42" width="12" height="168" fill="#E7E5E4" stroke="#0F172A" stroke-width="1"></rect>
                <path d="M 140 210 L 140 50 L 540 50 L 540 210" fill="none" stroke="#0F172A" stroke-width="4" stroke-linecap="square"></path>
                <line x1="140" y1="22" x2="540" y2="22" stroke="#1D4ED8" stroke-width="1.5"></line>
                <line x1="140" y1="14" x2="140" y2="30" stroke="#1D4ED8" stroke-width="1.5"></line>
                <line x1="540" y1="14" x2="540" y2="30" stroke="#1D4ED8" stroke-width="1.5"></line>
                <rect x="255" y="11" width="170" height="21" rx="4" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="1"></rect>
                <text x="340" y="25" text-anchor="middle" fill="#1D4ED8" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${alcoveLabel}</text>
                <rect x=${cabX} y="60" width=${cabWidthPx} height="150" rx="3" fill="#FFFFFF" stroke=${fitStatus === 'exceed' ? '#A50034' : '#0F172A'} stroke-width="2"></rect>
                <rect x=${cabX + 6} y="66" width=${Math.max(40, cabWidthPx - 12)} height="138" rx="2" fill="#FAF9F6" stroke="#94A3B8" stroke-dasharray="4 3" stroke-width="0.9"></rect>
                <text x="340" y="128" text-anchor="middle" fill="#0F172A" font-family="Plus Jakarta Sans, sans-serif" font-size="13.5" font-weight="700">${`LG ${p.sku || ''}`}</text>
                <text x="340" y="148" text-anchor="middle" fill="#475569" font-family="JetBrains Mono, monospace" font-size="11">${cabDimTxt}</text>
                <rect x="34" y="123" width="90" height="22" rx="4" fill=${fitStatus === 'exceed' ? '#FFECED' : '#ECFDF5'} stroke=${fitStatus === 'exceed' ? '#FECDD3' : '#A7F3D0'}></rect>
                <text x="79" y="138" text-anchor="middle" fill=${fitStatus === 'exceed' ? '#A50034' : '#047857'} font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${marginTxt}</text>
                <rect x=${cabX} y="210" width="9" height="96" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="1.5"></rect>
                <path d=${`M ${cabX} 306 A 96 96 0 0 0 ${cabX + 96} 210`} fill="none" stroke="#1D4ED8" stroke-dasharray="5 4" stroke-width="1.5"></path>
                <rect x=${cabRight - 9} y="210" width="9" height="96" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="1.5"></rect>
                <path d=${`M ${cabRight} 306 A 96 96 0 0 1 ${cabRight - 96} 210`} fill="none" stroke="#1D4ED8" stroke-dasharray="5 4" stroke-width="1.5"></path>
                <text x="340" y="258" text-anchor="middle" fill="#1D4ED8" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">${swingLabel}</text>
                <text x="340" y="276" text-anchor="middle" fill="#475569" font-family="IBM Plex Sans, sans-serif" font-size="11">${p.marginText || ''}</text>
                <line x1="570" y1="60" x2="570" y2="210" stroke="#1D4ED8" stroke-width="1.5"></line>
                <line x1="562" y1="60" x2="578" y2="60" stroke="#1D4ED8" stroke-width="1.5"></line>
                <line x1="562" y1="210" x2="578" y2="210" stroke="#1D4ED8" stroke-width="1.5"></line>
                <rect x="582" y="123" width="84" height="22" rx="4" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="1"></rect>
                <text x="624" y="138" text-anchor="middle" fill="#1D4ED8" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${depthLabel}</text>
              </svg>
            </div>
          ` : litHtml`
            <div class="svg-wrap">
              <svg viewBox="0 0 680 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label=${`Top-down cabinet plan for ${p.sku || 'LG appliance'}`}>
                <rect x="128" y="42" width="12" height="168" fill="#E7E5E4" stroke="#0F172A" stroke-width="1"></rect>
                <rect x="128" y="38" width="424" height="12" fill="#E7E5E4" stroke="#0F172A" stroke-width="1"></rect>
                <rect x="540" y="42" width="12" height="168" fill="#E7E5E4" stroke="#0F172A" stroke-width="1"></rect>
                <path d="M 140 210 L 140 50 L 540 50 L 540 210" fill="none" stroke="#0F172A" stroke-width="4" stroke-linecap="square"></path>
                <line x1="140" y1="22" x2="540" y2="22" stroke="#1D4ED8" stroke-width="1.5"></line>
                <line x1="140" y1="14" x2="140" y2="30" stroke="#1D4ED8" stroke-width="1.5"></line>
                <line x1="540" y1="14" x2="540" y2="30" stroke="#1D4ED8" stroke-width="1.5"></line>
                <rect x="255" y="11" width="170" height="21" rx="4" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="1"></rect>
                <text x="340" y="25" text-anchor="middle" fill="#1D4ED8" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700">${alcoveLabel}</text>
                <rect x=${cabX} y="60" width=${cabWidthPx} height="150" rx="3" fill="#FFFFFF" stroke=${fitStatus === 'exceed' ? '#A50034' : '#0F172A'} stroke-width="2"></rect>
                <rect x=${cabX + 6} y="66" width=${Math.max(40, cabWidthPx - 12)} height="138" rx="2" fill="#FAF9F6" stroke="#94A3B8" stroke-dasharray="4 3" stroke-width="0.9"></rect>
                <text x="340" y="128" text-anchor="middle" fill="#0F172A" font-family="Plus Jakarta Sans, sans-serif" font-size="13.5" font-weight="700">${`LG ${p.sku || ''}`}</text>
                <text x="340" y="148" text-anchor="middle" fill="#475569" font-family="JetBrains Mono, monospace" font-size="11">${cabDimTxt}</text>
                <rect x="34" y="123" width="90" height="22" rx="4" fill=${fitStatus === 'exceed' ? '#FFECED' : '#ECFDF5'} stroke=${fitStatus === 'exceed' ? '#FECDD3' : '#A7F3D0'}></rect>
                <text x="79" y="138" text-anchor="middle" fill=${fitStatus === 'exceed' ? '#A50034' : '#047857'} font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${marginTxt}</text>
                <text x="340" y="234" text-anchor="middle" fill="#64748B" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">DOOR-SWING CLEARANCE NOT LISTED IN SQLITE — VERIFY SPEC PDF</text>
                <line x1="570" y1="60" x2="570" y2="210" stroke="#1D4ED8" stroke-width="1.5"></line>
                <line x1="562" y1="60" x2="578" y2="60" stroke="#1D4ED8" stroke-width="1.5"></line>
                <line x1="562" y1="210" x2="578" y2="210" stroke="#1D4ED8" stroke-width="1.5"></line>
                <rect x="582" y="123" width="84" height="22" rx="4" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="1"></rect>
                <text x="624" y="138" text-anchor="middle" fill="#1D4ED8" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">${depthLabel}</text>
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
        border: 1px solid #E7E5E4;
        border-radius: 12px;
        padding: 18px 20px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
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
        font-family: 'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif;
        font-size: 16px;
        font-weight: 700;
        color: #0F172A;
      }
      .hdr p {
        margin: 3px 0 0;
        font-size: 12.5px;
        color: #475569;
      }
      .legend {
        display: flex;
        align-items: center;
        gap: 14px;
        font-size: 12px;
        color: #475569;
      }
      .leg-item {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .swatch {
        width: 11px;
        height: 11px;
        border-radius: 3px;
        display: inline-block;
      }
      .swatch.primary { background: #A50034; }
      .swatch.secondary { background: #1D4ED8; }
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
        color: #0F172A;
      }
      .row-sub {
        font-size: 11.5px;
        color: #64748B;
      }
      .row-total {
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-weight: 700;
        color: #0F172A;
      }
      .track {
        width: 100%;
        height: 28px;
        background: #F4F3F0;
        border: 1px solid #E7E5E4;
        border-radius: 8px;
        overflow: hidden;
        display: flex;
      }
      .seg {
        height: 100%;
        display: flex;
        align-items: center;
        padding: 0 9px;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 11px;
        font-weight: 600;
        color: #FFFFFF;
        white-space: nowrap;
        overflow: hidden;
      }
      .seg.primary { background: #A50034; min-width: 0; }
      .seg.primary.dim { background: #BE3B61; }
      .seg.secondary { background: #1D4ED8; min-width: fit-content; flex-shrink: 0; padding: 0 7px; }
      .foot {
        font-size: 11.5px;
        color: #64748B;
        border-top: 1px solid #F1F5F9;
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
        background: #FFFFFF;
        border: 1px solid #E7E5E4;
        border-left: 4px solid #1D4ED8;
        border-radius: 12px;
        padding: 11px 16px;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .banner.positive { border-left-color: #047857; }
      .banner.warning { border-left-color: #D97706; }
      .banner.crimson { border-left-color: #A50034; }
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
        font-family: 'Plus Jakarta Sans', 'IBM Plex Sans', sans-serif;
        font-size: 14px;
        font-weight: 700;
        color: #0F172A;
      }
      p {
        margin: 4px 0 0;
        font-size: 12.5px;
        line-height: 18px;
        color: #475569;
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
        color: #0F172A;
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
        border: 1px solid #CBD5E1;
        border-radius: 8px;
        background: #FFFFFF;
        color: #0F172A;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
        font-variant-numeric: tabular-nums;
        font-size: 13.5px;
        line-height: 20px;
        outline: none;
        transition: border-color 150ms ease-out, box-shadow 150ms ease-out;
      }
      input.en-input.time-input {
        width: 112px;
        flex: 0 0 auto;
        padding: 0 10px;
      }
      input.en-input:focus {
        border-color: #A50034;
        box-shadow: 0 0 0 3px rgba(165, 0, 52, 0.12);
      }
      input.en-input.invalid {
        border-color: #DC2626;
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
        color: #475569;
        cursor: pointer;
      }
      .cal-btn:hover {
        background: #F1F5F9;
        color: #0F172A;
      }
      .popover {
        position: absolute;
        top: calc(100% + 6px);
        left: 0;
        z-index: 60;
        width: 276px;
        padding: 12px;
        background: #FFFFFF;
        border: 1px solid #CBD5E1;
        border-radius: 12px;
        box-shadow: 0 12px 28px rgba(15, 23, 42, 0.14);
      }
      .cal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 10px;
      }
      .cal-title {
        font-size: 13.5px;
        font-weight: 700;
        color: #0F172A;
      }
      .nav-btn {
        width: 28px;
        height: 28px;
        border-radius: 6px;
        border: 1px solid #E2E8F0;
        background: #FFFFFF;
        color: #334155;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .nav-btn:hover {
        background: #F8FAFC;
        border-color: #94A3B8;
      }
      .weekdays,
      .days {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        gap: 2px;
      }
      .wk {
        text-align: center;
        font-size: 11px;
        font-weight: 600;
        color: #64748B;
        padding: 4px 0;
      }
      .day {
        height: 32px;
        border-radius: 7px;
        border: 1px solid transparent;
        background: transparent;
        color: #0F172A;
        font-family: 'Inter', sans-serif;
        font-variant-numeric: tabular-nums;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
      }
      .day:hover:not(:disabled) {
        background: #F1F5F9;
      }
      .day.today {
        border-color: #CBD5E1;
        font-weight: 700;
      }
      .day.selected {
        background: #A50034;
        border-color: #A50034;
        color: #FFFFFF;
        font-weight: 700;
      }
      .day:disabled {
        color: #CBD5E1;
        cursor: not-allowed;
      }
      .cal-foot {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px solid #F1F5F9;
      }
      .foot-btn {
        border: none;
        background: transparent;
        font-family: 'Inter', sans-serif;
        font-size: 12px;
        font-weight: 600;
        color: #475569;
        cursor: pointer;
        padding: 4px 8px;
        border-radius: 6px;
      }
      .foot-btn:hover {
        background: #F1F5F9;
        color: #0F172A;
      }
      .foot-btn.accent {
        color: #A50034;
      }
      .err-list {
        font-size: 12px;
        color: #DC2626;
      }
    `
  ];

  constructor() {
    super();
    const now = new Date();
    this._open = false;
    this._viewYear = now.getFullYear();
    this._viewMonth = now.getMonth();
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
    const invalid = p.isValid === false;
    const errs = Array.isArray(p.validationErrors) ? p.validationErrors : [];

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
                .value=${dateVal || rawVal}
                @focus=${() => {
                  if (dateVal) this._syncViewFromValue(dateVal);
                  this._open = true;
                  this.requestUpdate();
                }}
                @input=${(ev) => {
                  const v = String(ev.target.value || '').trim();
                  if (!v || /^\d{4}-\d{2}-\d{2}$/.test(v)) {
                    this._commitDate(v, p);
                  }
                }}
                @change=${(ev) => {
                  const v = String(ev.target.value || '').trim();
                  if (!v || /^\d{4}-\d{2}-\d{2}$/.test(v)) {
                    this._commitDate(v, p);
                  }
                }}
              />
              <button type="button" class="cal-btn" aria-label="Open calendar" @click=${toggleCalendar}>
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
                      this._commitDate('', p);
                      this._open = false;
                      this.requestUpdate();
                    }}>Clear</button>
                    <button type="button" class="foot-btn accent" @click=${() => {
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
        ${(invalid && errs.length) ? litHtml`<div class="err-list">${errs.join(' · ')}</div>` : ''}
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
  }
];

const basicDateTimeDef = basicCatalog.components.get('DateTimeInput');
const OVERRIDDEN_BASIC_COMPONENTS = [...basicCatalog.components.values()].map((def) => (
  def?.name === 'DateTimeInput' && basicDateTimeDef
    ? { ...basicDateTimeDef, tagName: LgEnglishDateTimeInput.tagName, element: LgEnglishDateTimeInput }
    : def
));

if (typeof customElements !== 'undefined') {
  if (!customElements.get(LgEnglishDateTimeInput.tagName)) {
    customElements.define(LgEnglishDateTimeInput.tagName, LgEnglishDateTimeInput);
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
