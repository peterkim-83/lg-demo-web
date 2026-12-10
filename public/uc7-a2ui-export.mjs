/**
 * Compiles a live A2UI v1.0 surface (components + dataModel snapshot) into:
 *   1) Gmail / Outlook compatible inline-styled table HTML (Copy for Email)
 *   2) Plain text summary (Clipboard fallback)
 *   3) Standalone printable Quick Page (.html download)
 */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getAtPointer(dataModel, pointer, itemCtx = null) {
  const path = String(pointer || '').trim();
  if (!path || path === '/') return dataModel;
  if (!path.startsWith('/') && itemCtx && typeof itemCtx === 'object') {
    const parts = path.split('/').filter(Boolean);
    let curr = itemCtx;
    for (const part of parts) {
      if (curr == null || typeof curr !== 'object') return undefined;
      curr = curr[part];
    }
    return curr;
  }
  const parts = path.replace(/^\/+/, '').split('/').filter(Boolean);
  let curr = dataModel;
  for (const part of parts) {
    if (curr == null || typeof curr !== 'object') return undefined;
    curr = curr[part];
  }
  return curr;
}

export function resolveA2uiExpression(val, dataModel = {}, itemCtx = null) {
  if (val == null) return '';
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => resolveA2uiExpression(item, dataModel, itemCtx));

  const path = val['@path'] ?? val.path;
  if (typeof path === 'string') {
    const resolved = getAtPointer(dataModel, path, itemCtx);
    return resolved === undefined ? '' : resolved;
  }

  const callName = val['@call'] ?? val.call;
  const args = val.args && typeof val.args === 'object' ? val.args : {};
  if (callName === 'formatCurrency') {
    const num = Number(resolveA2uiExpression(args.value, dataModel, itemCtx));
    const currency = String(resolveA2uiExpression(args.currency, dataModel, itemCtx) || 'USD');
    if (!Number.isFinite(num)) return '';
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(num);
    } catch {
      return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
    }
  }
  if (callName === 'formatString') {
    const template = String(resolveA2uiExpression(args.value, dataModel, itemCtx) || '');
    return template.replace(/\$\{([^}]+)\}/g, (_m, expr) => {
      const resolved = getAtPointer(dataModel, expr.trim(), itemCtx);
      return resolved == null ? '' : String(resolved);
    });
  }
  if (callName === 'openUrl') {
    return String(resolveA2uiExpression(args.url, dataModel, itemCtx) || '');
  }
  return '';
}

function inlineMarkdownToHtml(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-family:Consolas,monospace;font-size:12px;color:#0f172a;">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#0f172a;">$1</strong>');
  return out;
}

function markdownToEmailHtml(mdText, variant = 'body') {
  const lines = String(mdText ?? '').split(/\r?\n/);
  const blocks = [];
  let listItems = [];

  const flushList = () => {
    if (!listItems.length) return;
    blocks.push(`<ul style="margin:6px 0 8px 18px;padding:0;color:#334155;font-size:13px;line-height:1.5;">${listItems.join('')}</ul>`);
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    if (line.startsWith('### ')) {
      flushList();
      blocks.push(`<div style="margin:6px 0 4px 0;font-size:15px;font-weight:700;color:#0f172a;">${inlineMarkdownToHtml(line.slice(4))}</div>`);
    } else if (line.startsWith('## ')) {
      flushList();
      blocks.push(`<div style="margin:4px 0 6px 0;font-size:18px;font-weight:700;color:#0f172a;">${inlineMarkdownToHtml(line.slice(3))}</div>`);
    } else if (line.startsWith('- ')) {
      listItems.push(`<li style="margin:2px 0;">${inlineMarkdownToHtml(line.slice(2))}</li>`);
    } else {
      flushList();
      const style = variant === 'caption'
        ? 'margin:3px 0;font-size:12px;line-height:1.45;color:#64748b;'
        : 'margin:4px 0;font-size:14px;line-height:1.5;color:#1e293b;';
      blocks.push(`<div style="${style}">${inlineMarkdownToHtml(line)}</div>`);
    }
  }
  flushList();
  return blocks.join('') || '';
}

function formatReadOnlyValue(val) {
  if (Array.isArray(val)) return val.length ? val.join(', ') : 'None selected';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (val == null || val === '') return 'Not specified';
  return String(val);
}

function renderEmailNode(compId, compMap, dataModel, itemCtx, visited) {
  if (!compId || visited.has(compId)) return '';
  const comp = compMap.get(compId);
  if (!comp) return '';

  const nextVisited = new Set(visited);
  nextVisited.add(compId);
  const type = comp.component;

  if (type === 'Text') {
    const text = resolveA2uiExpression(comp.text, dataModel, itemCtx);
    return markdownToEmailHtml(text, comp.variant || 'body');
  }

  if (type === 'Image') {
    const url = String(resolveA2uiExpression(comp.url, dataModel, itemCtx) || '').trim();
    if (!url || url.startsWith('data:image/svg+xml')) {
      const skuHint = itemCtx?.sku || getAtPointer(dataModel, '/selectedProduct/sku') || 'LG B2B';
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:120px;height:76px;background:#0f172a;border-radius:8px;text-align:center;">` +
        `<tr><td style="padding:10px;color:#ffffff;font-family:Arial,sans-serif;font-size:11px;font-weight:700;">` +
        `<span style="display:inline-block;background:#a50034;color:#ffffff;padding:2px 8px;border-radius:999px;font-size:10px;margin-bottom:4px;">LG B2B</span><br/>` +
        `${escapeHtml(skuHint)}</td></tr></table>`
      );
    }
    if (/^https?:\/\//i.test(url)) {
      const alt = escapeHtml(resolveA2uiExpression(comp.description, dataModel, itemCtx) || 'LG Product');
      return `<img src="${escapeHtml(url)}" alt="${alt}" width="132" style="display:block;max-width:132px;height:auto;border-radius:8px;border:1px solid #e2e8f0;" />`;
    }
    return '';
  }

  if (type === 'Icon') {
    const label = comp.name === 'check' ? '&#10003;' : '&#9679;';
    return `<span style="display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;border-radius:999px;background:#10b981;color:#ffffff;font-size:13px;font-weight:700;">${label}</span>`;
  }

  if (type === 'Divider') {
    return '<hr style="border:none;border-top:1px solid #e2e8f0;margin:10px 0;" />';
  }

  if (type === 'Card') {
    const inner = renderEmailNode(comp.child, compMap, dataModel, itemCtx, nextVisited);
    if (!inner) return '';
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
      `style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">${inner}</td></tr></table>`
    );
  }

  if (type === 'Column') {
    const children = Array.isArray(comp.children) ? comp.children : [];
    const rows = children
      .map((cid) => renderEmailNode(cid, compMap, dataModel, itemCtx, nextVisited))
      .filter(Boolean)
      .map((html) => `<tr><td style="padding:3px 0;vertical-align:top;">${html}</td></tr>`)
      .join('');
    return rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">${rows}</table>` : '';
  }

  if (type === 'Row') {
    const children = Array.isArray(comp.children) ? comp.children : [];
    const cells = children
      .map((cid) => renderEmailNode(cid, compMap, dataModel, itemCtx, nextVisited))
      .filter(Boolean)
      .map((html) => `<td style="padding:0 10px 0 0;vertical-align:middle;">${html}</td>`)
      .join('');
    return cells ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table>` : '';
  }

  if (type === 'List') {
    const ch = comp.children;
    if (Array.isArray(ch)) {
      return ch
        .map((cid) => renderEmailNode(cid, compMap, dataModel, itemCtx, nextVisited))
        .filter(Boolean)
        .join('');
    }
    if (ch && typeof ch === 'object' && ch.path && ch.componentId) {
      const listVal = getAtPointer(dataModel, ch.path, itemCtx);
      if (!Array.isArray(listVal) || !listVal.length) return '';
      const isHorizontal = comp.direction === 'horizontal';
      const renderedItems = listVal
        .map((rowCtx) => renderEmailNode(ch.componentId, compMap, dataModel, rowCtx, nextVisited))
        .filter(Boolean);
      if (!renderedItems.length) return '';
      if (isHorizontal) {
        const tds = renderedItems.map((html) => `<td style="padding:0 8px 0 0;vertical-align:top;">${html}</td>`).join('');
        return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:10px;"><tr>${tds}</tr></table>`;
      }
      return renderedItems.join('');
    }
    return '';
  }

  if (type === 'Tabs') {
    const tabs = Array.isArray(comp.tabs) ? comp.tabs : [];
    return tabs
      .map((tab) => {
        const title = escapeHtml(resolveA2uiExpression(tab.title, dataModel, itemCtx));
        const body = renderEmailNode(tab.child, compMap, dataModel, itemCtx, nextVisited);
        if (!body) return '';
        return (
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
          `style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:10px;">` +
          `<tr><td style="padding:8px 14px;background:#f1f5f9;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:700;color:#0f172a;">${title}</td></tr>` +
          `<tr><td style="padding:12px 14px;">${body}</td></tr></table>`
        );
      })
      .join('');
  }

  if (type === 'Modal') {
    const contentHtml = renderEmailNode(comp.content, compMap, dataModel, itemCtx, nextVisited);
    if (!contentHtml) return '';
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
      `style="width:100%;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;margin:6px 0;">` +
      `<tr><td style="padding:10px 12px;font-size:13px;color:#7c2d12;">${contentHtml}</td></tr></table>`
    );
  }

  if (type === 'Button') {
    const fnCall = comp.action?.functionCall;
    const callName = fnCall?.['@call'] ?? fnCall?.call;
    if (callName === 'openUrl') {
      const url = String(resolveA2uiExpression(fnCall.args?.url, dataModel, itemCtx) || '').trim();
      if (!/^https?:\/\//i.test(url)) return '';
      const labelComp = compMap.get(comp.child);
      const label = labelComp ? resolveA2uiExpression(labelComp.text, dataModel, itemCtx) : 'Open Link';
      return (
        `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" ` +
        `style="display:inline-block;padding:7px 13px;background:#a50034;color:#ffffff;text-decoration:none;border-radius:6px;font-size:12px;font-weight:600;">` +
        `${escapeHtml(label || 'Open Link')}</a>`
      );
    }
    return '';
  }

  if (['Slider', 'ChoicePicker', 'CheckBox', 'TextField', 'DateTimeInput'].includes(type)) {
    const label = escapeHtml(resolveA2uiExpression(comp.label, dataModel, itemCtx) || type);
    const value = formatReadOnlyValue(resolveA2uiExpression(comp.value, dataModel, itemCtx));
    return (
      `<div style="font-size:12px;line-height:1.5;color:#334155;padding:3px 0;">` +
      `<strong style="color:#0f172a;">${label}:</strong> ${escapeHtml(value)}</div>`
    );
  }

  if (type === 'SectionHeader') {
    const eyebrow = comp.eyebrow ? `<div style="font-size:10px;font-weight:700;letter-spacing:0.06em;color:#a50034;text-transform:uppercase;margin-bottom:3px;">${escapeHtml(comp.eyebrow)}</div>` : '';
    const title = `<div style="font-size:17px;font-weight:700;color:#0f172a;">${escapeHtml(comp.title || '')}</div>`;
    const sub = comp.subtitle ? `<div style="font-size:13px;color:#475569;margin-top:4px;">${escapeHtml(comp.subtitle)}</div>` : '';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:10px;"><tr><td style="padding:14px 16px;">${eyebrow}${title}${sub}</td></tr></table>`;
  }

  if (type === 'KpiStrip') {
    const items = Array.isArray(comp.items) ? comp.items : [];
    if (!items.length) return '';
    const cells = items.map((it) => {
      const cap = it?.caption ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">${escapeHtml(it.caption)}</div>` : '';
      return `<td style="padding:10px 12px;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;vertical-align:top;"><div style="font-size:11px;color:#64748b;font-weight:600;">${escapeHtml(it?.label || '')}</div><div style="font-size:17px;font-weight:700;color:#0f172a;margin-top:3px;">${escapeHtml(it?.value || '')}</div>${cap}</td>`;
    }).join('<td style="width:8px;"></td>');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-bottom:10px;"><tr>${cells}</tr></table>`;
  }

  if (type === 'SpecTable') {
    const rows = Array.isArray(comp.rows) ? comp.rows : [];
    const header = comp.title ? `<div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px;">${escapeHtml(comp.title)}</div>` : '';
    const rowHtml = rows.map((r) => {
      const bg = r?.highlight ? 'background:#f8fafc;font-weight:700;' : '';
      return `<tr><td style="padding:7px 4px;border-bottom:1px solid #f1f5f9;font-size:12.5px;color:#64748b;${bg}">${escapeHtml(r?.label || '')}</td><td align="right" style="padding:7px 4px;border-bottom:1px solid #f1f5f9;font-size:12.5px;font-weight:600;color:#0f172a;${bg}">${escapeHtml(r?.value ?? '')}</td></tr>`;
    }).join('');
    const linkBtns = (Array.isArray(comp.actions) ? comp.actions : [])
      .filter((a) => typeof a?.url === 'string' && /^https?:\/\//i.test(a.url))
      .map((a) => `<a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:8px;padding:6px 12px;background:#a50034;color:#ffffff;text-decoration:none;border-radius:6px;font-size:12px;font-weight:600;">${escapeHtml(a.label || 'Open Document')}</a>`)
      .join(' ');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:10px;"><tr><td style="padding:14px 16px;">${header}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rowHtml}</table>${linkBtns}</td></tr></table>`;
  }

  if (type === 'ProductCard') {
    const imgUrl = typeof comp.imageUrl === 'string' && /^https?:\/\//i.test(comp.imageUrl) ? comp.imageUrl : '';
    const imgCell = imgUrl ? `<td width="110" style="width:110px;padding-right:14px;vertical-align:top;"><img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(comp.sku || 'LG')}" width="104" style="display:block;max-width:104px;height:auto;border:1px solid #e2e8f0;border-radius:8px;" /></td>` : '';
    const specLine = (Array.isArray(comp.specs) ? comp.specs : []).map((s) => `<strong>${escapeHtml(s.label)}:</strong> ${escapeHtml(s.value)}`).join(' · ');
    const openLinks = (Array.isArray(comp.actions) ? comp.actions : [])
      .filter((a) => typeof a?.url === 'string' && /^https?:\/\//i.test(a.url))
      .map((a) => `<a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:8px;color:#a50034;font-size:12px;font-weight:600;">${escapeHtml(a.label || 'Spec PDF')}</a>`)
      .join(' ');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:10px;"><tr><td style="padding:14px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${imgCell}<td style="vertical-align:top;"><div style="font-size:11px;font-weight:700;color:#475569;">${escapeHtml(comp.sku || '')}</div><div style="font-size:14.5px;font-weight:700;color:#0f172a;margin:3px 0;">${escapeHtml(comp.name || '')}</div><div style="font-size:13.5px;font-weight:700;color:#0f172a;">${escapeHtml(comp.priceLabel || '')} ${comp.streetLowLabel ? `· <span style="color:#047857;">${escapeHtml(comp.streetLowLabel)}</span>` : ''}</div>${specLine ? `<div style="font-size:12px;color:#475569;margin-top:6px;">${specLine}</div>` : ''}${openLinks}</td></tr></table></td></tr></table>`;
  }

  if (type === 'ComparisonMatrix') {
    const models = Array.isArray(comp.models) ? comp.models : [];
    const rows = Array.isArray(comp.rows) ? comp.rows : [];
    const ths = models.map((m) => `<th align="left" style="padding:8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#0f172a;">${escapeHtml(m.sku || '')}<br/><span style="font-weight:400;color:#64748b;">${escapeHtml(m.priceLabel || '')}</span></th>`).join('');
    const trs = rows.map((r) => `<tr><td style="padding:7px 8px;border-bottom:1px solid #f1f5f9;font-size:12px;color:#64748b;font-weight:600;">${escapeHtml(r.label || '')}</td>${models.map((_, idx) => `<td style="padding:7px 8px;border-bottom:1px solid #f1f5f9;font-size:12px;color:#0f172a;">${escapeHtml((r.values || [])[idx] ?? '—')}</td>`).join('')}</tr>`).join('');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:10px;"><tr><td style="padding:14px 16px;"><div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px;">${escapeHtml(comp.title || 'Comparison Matrix')}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><th align="left" style="padding:8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#64748b;">Spec</th>${ths}</tr>${trs}</table></td></tr></table>`;
  }

  if (type === 'BadgeGroup') {
    const badges = (Array.isArray(comp.items) ? comp.items : []).map((it) => `<span style="display:inline-block;padding:2px 8px;border:1px solid #e7e5e4;border-radius:999px;font-size:11px;color:#334155;background:#f4f3f0;margin-right:5px;">${escapeHtml(it?.text || '')}</span>`).join('');
    return badges ? `<div style="margin:4px 0;">${badges}</div>` : '';
  }

  if (type === 'CrosswalkSplitCard') {
    const c = comp.competitor || {};
    const l = comp.lgProduct || {};
    const deltasHtml = (Array.isArray(comp.deltas) ? comp.deltas : [])
      .map((d) => `<td style="padding:8px;background:#f4f3f0;border-radius:6px;vertical-align:top;"><div style="font-size:11px;color:#64748b;">${escapeHtml(d.label || '')}</div><div style="font-size:13px;font-weight:700;color:#047857;">${escapeHtml(d.deltaText || '')}</div></td>`)
      .join('<td style="width:6px;"></td>');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #e7e5e4;border-radius:10px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px;">${escapeHtml(comp.title || 'Competitor Crosswalk')}</div>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
      `<td width="49%" style="padding:10px;background:#faf9f6;border:1px solid #e7e5e4;border-radius:8px;vertical-align:top;"><div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;">${escapeHtml(c.brand || 'Competitor')} Baseline</div><div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:2px;">${escapeHtml(c.sku || '')}</div><div style="font-size:12px;color:#475569;">${escapeHtml(c.priceLabel || '')}</div></td>` +
      `<td width="2%"></td>` +
      `<td width="49%" style="padding:10px;background:#ffffff;border:1px solid #e7e5e4;border-radius:8px;vertical-align:top;"><div style="font-size:10px;font-weight:700;color:#a50034;text-transform:uppercase;">LG Commercial Upgrade</div><div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:2px;">${escapeHtml(l.sku || '')}</div><div style="font-size:12px;color:#047857;">${escapeHtml(l.priceLabel || '')}</div></td>` +
      `</tr></table>` +
      (deltasHtml ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;"><tr>${deltasHtml}</tr></table>` : '') +
      `</td></tr></table>`
    );
  }

  if (type === 'ClearanceFitDiagram') {
    const dims = `${comp.widthIn ? `${comp.widthIn}" W` : 'W: N/A'} × ${comp.depthIn ? `${comp.depthIn}" D` : 'D: N/A'}${comp.heightIn ? ` × ${comp.heightIn}" H` : ''}`;
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #e7e5e4;border-radius:10px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:700;color:#0f172a;">${escapeHtml(comp.title || `Clearance Blueprint · ${comp.sku || ''}`)}</div>` +
      `<div style="font-size:12.5px;color:#1d4ed8;font-weight:700;margin-top:4px;">${escapeHtml(comp.statusLabel || '')} · ${escapeHtml(dims)}</div>` +
      `<div style="font-size:12px;color:#475569;margin-top:4px;">${escapeHtml(comp.marginText || '')}${comp.clearanceText ? ` · ${escapeHtml(comp.clearanceText)}` : ''}</div>` +
      `</td></tr></table>`
    );
  }

  if (type === 'TcoBarChart') {
    const rowsHtml = (Array.isArray(comp.series) ? comp.series : [])
      .map((s) => `<tr><td style="padding:6px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;font-weight:700;color:#0f172a;">${escapeHtml(s.label || '')}${s.badge ? ` (${escapeHtml(s.badge)})` : ''}</td><td align="right" style="padding:6px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;font-weight:700;color:#a50034;">$${Math.round(Number(s.totalUsd || 0)).toLocaleString('en-US')} USD</td></tr>`)
      .join('');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #e7e5e4;border-radius:10px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:4px;">${escapeHtml(comp.title || 'TCO Analysis')}</div>` +
      (comp.subtitle ? `<div style="font-size:12px;color:#475569;margin-bottom:8px;">${escapeHtml(comp.subtitle)}</div>` : '') +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rowsHtml}</table>` +
      `</td></tr></table>`
    );
  }

  if (type === 'ComplianceCallout') {
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #e7e5e4;border-left:4px solid #1d4ed8;border-radius:10px;margin-bottom:10px;">` +
      `<tr><td style="padding:12px 16px;">` +
      `<div style="font-size:13.5px;font-weight:700;color:#0f172a;">${escapeHtml(comp.title || '')}</div>` +
      (comp.message ? `<div style="font-size:12px;color:#475569;margin-top:3px;">${escapeHtml(comp.message)}</div>` : '') +
      `</td></tr></table>`
    );
  }

  return '';
}

export function compileA2uiSurfaceToEmailHtml({
  components = [],
  dataModel = {},
  stage = 'discover',
  title = 'LG North America B2B A2UI Summary'
} = {}) {
  const compMap = new Map();
  for (const c of components || []) {
    if (c && typeof c === 'object' && typeof c.id === 'string') {
      compMap.set(c.id, c);
    }
  }
  const bodyHtml = renderEmailNode('root', compMap, dataModel || {}, null, new Set());
  const stageBadge = escapeHtml(String(stage || 'discover').toUpperCase());

  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:680px;font-family:Arial,Helvetica,sans-serif;background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;">` +
    `<tr><td style="padding:16px 20px;background:#0f172a;color:#ffffff;border-radius:12px 12px 0 0;">` +
    `<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;color:#fda4af;text-transform:uppercase;">LG North America Commercial · ${stageBadge}</div>` +
    `<div style="font-size:17px;font-weight:700;margin-top:4px;">${escapeHtml(title)}</div>` +
    `</td></tr>` +
    `<tr><td style="padding:16px 20px;">${bodyHtml || '<p style="color:#475569;font-size:14px;">No active surface content.</p>'}</td></tr>` +
    `<tr><td style="padding:10px 20px;background:#f1f5f9;color:#64748b;font-size:11px;border-top:1px solid #e2e8f0;border-radius:0 0 12px 12px;">` +
    `Generated from LG B2B A2UI v1.0 Studio Snapshot</td></tr></table>`
  );
}

function renderPlainNode(compId, compMap, dataModel, itemCtx, visited, lines) {
  if (!compId || visited.has(compId)) return;
  const comp = compMap.get(compId);
  if (!comp) return;
  const nextVisited = new Set(visited);
  nextVisited.add(compId);
  const type = comp.component;

  if (type === 'Text') {
    const txt = String(resolveA2uiExpression(comp.text, dataModel, itemCtx) || '').trim();
    if (txt) lines.push(txt);
    return;
  }
  if (type === 'Button') {
    const fnCall = comp.action?.functionCall;
    const callName = fnCall?.['@call'] ?? fnCall?.call;
    if (callName === 'openUrl') {
      const url = String(resolveA2uiExpression(fnCall.args?.url, dataModel, itemCtx) || '').trim();
      if (/^https?:\/\//i.test(url)) lines.push(`Link: ${url}`);
    }
    return;
  }
  if (['Slider', 'ChoicePicker', 'CheckBox', 'TextField', 'DateTimeInput'].includes(type)) {
    const label = resolveA2uiExpression(comp.label, dataModel, itemCtx) || type;
    const val = formatReadOnlyValue(resolveA2uiExpression(comp.value, dataModel, itemCtx));
    lines.push(`${label}: ${val}`);
    return;
  }
  if (type === 'Card') {
    renderPlainNode(comp.child, compMap, dataModel, itemCtx, nextVisited, lines);
    lines.push('');
    return;
  }
  if (type === 'Column' || type === 'Row') {
    for (const cid of comp.children || []) {
      renderPlainNode(cid, compMap, dataModel, itemCtx, nextVisited, lines);
    }
    return;
  }
  if (type === 'List') {
    const ch = comp.children;
    if (Array.isArray(ch)) {
      for (const cid of ch) renderPlainNode(cid, compMap, dataModel, itemCtx, nextVisited, lines);
    } else if (ch && typeof ch === 'object' && ch.path && ch.componentId) {
      const arr = getAtPointer(dataModel, ch.path, itemCtx);
      if (Array.isArray(arr)) {
        arr.forEach((row) => renderPlainNode(ch.componentId, compMap, dataModel, row, nextVisited, lines));
      }
    }
    return;
  }
  if (type === 'Tabs') {
    for (const tab of comp.tabs || []) {
      lines.push(`[${resolveA2uiExpression(tab.title, dataModel, itemCtx)}]`);
      renderPlainNode(tab.child, compMap, dataModel, itemCtx, nextVisited, lines);
      lines.push('');
    }
    return;
  }
  if (type === 'Modal') {
    renderPlainNode(comp.content, compMap, dataModel, itemCtx, nextVisited, lines);
    return;
  }
  if (type === 'SectionHeader') {
    if (comp.eyebrow) lines.push(comp.eyebrow);
    if (comp.title) lines.push(comp.title);
    if (comp.subtitle) lines.push(comp.subtitle);
    return;
  }
  if (type === 'KpiStrip') {
    for (const it of comp.items || []) lines.push(`${it.label}: ${it.value}`);
    return;
  }
  if (type === 'SpecTable') {
    if (comp.title) lines.push(comp.title);
    for (const r of comp.rows || []) lines.push(`- ${r.label}: ${r.value}`);
    return;
  }
  if (type === 'ProductCard') {
    lines.push(`${comp.sku} — ${comp.name} (${comp.priceLabel || ''})`);
    for (const s of comp.specs || []) lines.push(`  - ${s.label}: ${s.value}`);
    return;
  }
  if (type === 'ComparisonMatrix') {
    if (comp.title) lines.push(comp.title);
    for (const m of comp.models || []) lines.push(`- ${m.sku}: ${m.name} (${m.priceLabel || ''})`);
    for (const r of comp.rows || []) lines.push(`  ${r.label}: ${(r.values || []).join(' | ')}`);
    return;
  }
  if (type === 'CrosswalkSplitCard') {
    const c = comp.competitor || {};
    const l = comp.lgProduct || {};
    lines.push(`${comp.title || 'Competitor Crosswalk'}: ${c.brand || ''} ${c.sku || ''} (${c.priceLabel || ''}) -> LG ${l.sku || ''} (${l.priceLabel || ''})`);
    for (const d of comp.deltas || []) lines.push(`  - ${d.label}: ${d.deltaText} (${d.caption || ''})`);
    return;
  }
  if (type === 'ClearanceFitDiagram') {
    lines.push(`${comp.title || 'Clearance Blueprint'} [${comp.statusLabel || comp.fitStatus || ''}]`);
    lines.push(`  - Cabinet: ${comp.widthIn || 'N/A'}" W x ${comp.depthIn || 'N/A'}" D · Opening: ${comp.targetOpeningIn || 'Verify'}"`);
    if (comp.marginText) lines.push(`  - ${comp.marginText}`);
    return;
  }
  if (type === 'TcoBarChart') {
    if (comp.title) lines.push(comp.title);
    for (const s of comp.series || []) {
      lines.push(`- ${s.label}: $${Math.round(Number(s.totalUsd || 0)).toLocaleString('en-US')} USD (${s.sublabel || ''})`);
    }
    return;
  }
  if (type === 'ComplianceCallout') {
    lines.push(`[${comp.badge || 'Notice'}] ${comp.title || ''}${comp.message ? ` — ${comp.message}` : ''}`);
  }
}

export function compileA2uiSurfaceToPlainText({
  components = [],
  dataModel = {},
  stage = 'discover',
  title = 'LG North America B2B A2UI Summary'
} = {}) {
  const compMap = new Map();
  for (const c of components || []) {
    if (c && typeof c === 'object' && typeof c.id === 'string') compMap.set(c.id, c);
  }
  const lines = [`=== ${title} (${String(stage || 'discover').toUpperCase()}) ===`, ''];
  renderPlainNode('root', compMap, dataModel || {}, null, new Set(), lines);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function buildStandaloneQuickPageHtml({
  components = [],
  dataModel = {},
  stage = 'discover',
  title = 'LG North America B2B Proposal Brief'
} = {}) {
  const emailBody = compileA2uiSurfaceToEmailHtml({ components, dataModel, stage, title });
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; padding: 32px 16px; background: #F8F7F4; font-family: 'IBM Plex Sans', 'Plus Jakarta Sans', Arial, Helvetica, sans-serif; }
    .quick-page-wrap { max-width: 720px; margin: 0 auto; }
    .quick-page-toolbar { display: flex; justify-content: flex-end; margin-bottom: 12px; }
    .print-btn { background: #0f172a; color: #ffffff; border: none; padding: 8px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .quick-page-toolbar { display: none; }
    }
  </style>
</head>
<body>
  <div class="quick-page-wrap">
    <div class="quick-page-toolbar">
      <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
    </div>
    ${emailBody}
  </div>
</body>
</html>`;
}
