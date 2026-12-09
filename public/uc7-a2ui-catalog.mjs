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
  'InteractivePromptGrid'
]);

const SHARED_STYLES = litCss`
  :host {
    display: block;
    box-sizing: border-box;
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
    font-variant-numeric: tabular-nums;
    color: #0F172A;
    color-scheme: light;
    animation: lgBlockEnter 260ms cubic-bezier(0.2, 0, 0, 1);
  }
  *, *::before, *::after {
    box-sizing: border-box;
  }
  @keyframes lgBlockEnter {
    from {
      opacity: 0;
      transform: translateY(10px) scale(0.992);
      filter: blur(2px);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
      filter: blur(0);
    }
  }
  .mono {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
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
    border: 1px solid #E2E8F0;
    background: #F1F5F9;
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
    color: #4338CA;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    padding: 0 13px;
    border-radius: 8px;
    font-family: 'Inter', sans-serif;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid #CBD5E1;
    background: #FFFFFF;
    color: #0F172A;
    transition: background-color 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out;
    white-space: nowrap;
  }
  .btn:hover {
    background: #F8FAFC;
    border-color: #94A3B8;
  }
  .btn.primary {
    background: #A50034;
    border-color: #A50034;
    color: #FFFFFF;
  }
  .btn.primary:hover {
    background: #881337;
    border-color: #881337;
  }
  .btn.ghost {
    border-color: transparent;
    background: transparent;
    color: #475569;
    padding: 0 8px;
  }
  .btn.ghost:hover {
    background: #F1F5F9;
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
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        padding: 18px 20px;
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
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.45px;
        text-transform: uppercase;
        color: #A50034;
        margin-bottom: 4px;
      }
      h2 {
        margin: 0;
        font-size: 19px;
        font-weight: 700;
        line-height: 25px;
        letter-spacing: -0.35px;
        color: #0F172A;
      }
      .sub {
        margin: 6px 0 0 0;
        font-size: 13.5px;
        line-height: 20px;
        color: #475569;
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
        grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
        gap: 12px;
      }
      .kpi {
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        padding: 16px 18px;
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
        font-size: 22px;
        font-weight: 700;
        line-height: 28px;
        letter-spacing: -0.4px;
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
      <div class="grid">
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
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        padding: 18px 20px;
        display: grid;
        grid-template-columns: 124px minmax(0, 1fr);
        gap: 18px;
        align-items: start;
        transition: border-color 150ms ease-out;
      }
      .card:hover {
        border-color: #CBD5E1;
      }
      .thumb {
        width: 124px;
        height: 124px;
        border-radius: 10px;
        border: 1px solid #E2E8F0;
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
        object-fit: contain;
        display: block;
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
        font-size: 15.5px;
        font-weight: 600;
        line-height: 22px;
        color: #0F172A;
      }
      .price-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
      }
      .price-main {
        font-size: 16px;
        font-weight: 700;
        color: #0F172A;
      }
      .specs-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
        gap: 6px 14px;
        padding: 10px 12px;
        background: #F8FAFC;
        border: 1px solid #E2E8F0;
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
        color: #0F172A;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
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
        background: #FFFFFF;
        display: flex;
        align-items: center;
        justify-content: center;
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
        object-fit: contain;
      }
      .m-name {
        font-size: 13px;
        font-weight: 600;
        line-height: 18px;
        color: #0F172A;
      }
      .val-cell {
        color: #0F172A;
        font-weight: 500;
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
      .tile {
        text-align: left;
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        padding: 14px 16px;
        cursor: pointer;
        display: flex;
        flex-direction: column;
        gap: 6px;
        font-family: 'Inter', sans-serif;
        transition: border-color 150ms ease-out, background-color 150ms ease-out;
      }
      .tile:hover {
        border-color: #A50034;
        background: #FFFDFD;
      }
      .tile-top {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      .tile-title {
        font-size: 13.5px;
        font-weight: 600;
        color: #0F172A;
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
        <div class="grid">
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
