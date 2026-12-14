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
  out = out.replace(/`([^`]+)`/g, '<code style="background:#efece6;padding:1px 5px;border-radius:4px;font-family:JetBrains Mono,ui-monospace,monospace;font-size:12px;color:#141619;">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#141619;">$1</strong>');
  return out;
}

function markdownToEmailHtml(mdText, variant = 'body') {
  const lines = String(mdText ?? '').split(/\r?\n/);
  const blocks = [];
  let listItems = [];

  const flushList = () => {
    if (!listItems.length) return;
    blocks.push(`<ul style="margin:6px 0 8px 18px;padding:0;color:#3e434d;font-size:13px;line-height:1.5;">${listItems.join('')}</ul>`);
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
      blocks.push(`<div style="margin:6px 0 4px 0;font-size:15px;font-weight:600;color:#141619;">${inlineMarkdownToHtml(line.slice(4))}</div>`);
    } else if (line.startsWith('## ')) {
      flushList();
      blocks.push(`<div style="margin:4px 0 6px 0;font-size:18px;font-weight:600;color:#141619;">${inlineMarkdownToHtml(line.slice(3))}</div>`);
    } else if (line.startsWith('- ')) {
      listItems.push(`<li style="margin:2px 0;">${inlineMarkdownToHtml(line.slice(2))}</li>`);
    } else {
      flushList();
      const style = variant === 'caption'
        ? 'margin:3px 0;font-size:12px;line-height:1.45;color:#5c626e;'
        : 'margin:4px 0;font-size:14px;line-height:1.5;color:#141619;';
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
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:116px;height:78px;background:#f6f5f2;border:1px solid #d6d4ce;border-radius:6px;text-align:center;">` +
        `<tr><td style="padding:10px;color:#141619;font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:12px;font-weight:600;">` +
        `<span style="display:inline-block;background:#efece6;border:1px solid #d6d4ce;color:#3e434d;padding:2px 6px;border-radius:4px;font-size:12px;margin-bottom:4px;">LG B2B</span><br/>` +
        `${escapeHtml(skuHint)}</td></tr></table>`
      );
    }
    if (/^https?:\/\//i.test(url)) {
      const alt = escapeHtml(resolveA2uiExpression(comp.description, dataModel, itemCtx) || 'LG Product');
      return `<img src="${escapeHtml(url)}" alt="${alt}" width="120" style="display:block;max-width:120px;height:auto;border-radius:6px;border:1px solid #d6d4ce;" />`;
    }
    return '';
  }

  if (type === 'Icon') {
    const label = comp.name === 'check' ? '&#10003;' : '&#9679;';
    return `<span style="display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;border-radius:4px;background:#0d6e52;color:#ffffff;font-size:13px;font-weight:700;">${label}</span>`;
  }

  if (type === 'Divider') {
    return '<hr style="border:none;border-top:1px solid #d6d4ce;margin:10px 0;" />';
  }

  if (type === 'Card') {
    const inner = renderEmailNode(comp.child, compMap, dataModel, itemCtx, nextVisited);
    if (!inner) return '';
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
      `style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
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
          `style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
          `<tr><td style="padding:8px 14px;background:#f6f5f2;border-bottom:1px solid #d6d4ce;font-size:13px;font-weight:600;color:#141619;">${title}</td></tr>` +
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
      `style="width:100%;background:#fef6ec;border:1px solid #f6cca3;border-radius:8px;margin:6px 0;">` +
      `<tr><td style="padding:10px 12px;font-size:13px;color:#b45309;">${contentHtml}</td></tr></table>`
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
      `<div style="font-size:12px;line-height:1.5;color:#3e434d;padding:3px 0;">` +
      `<strong style="color:#141619;">${label}:</strong> ${escapeHtml(value)}</div>`
    );
  }

  if (type === 'SectionHeader') {
    const title = `<div style="font-size:18px;font-weight:600;color:#141619;">${escapeHtml(comp.title || '')}</div>`;
    const sub = comp.subtitle ? `<div style="font-size:13px;color:#3e434d;margin-top:4px;">${escapeHtml(comp.subtitle)}</div>` : '';
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-bottom:1px solid #d6d4ce;margin-bottom:12px;"><tr><td style="padding:4px 0 12px;">${title}${sub}</td></tr></table>`;
  }

  if (type === 'KpiStrip') {
    const items = Array.isArray(comp.items) ? comp.items : [];
    if (!items.length) return '';
    const cells = items.map((it) => {
      const cap = it?.caption ? `<div style="font-size:12px;color:#5c626e;margin-top:2px;">${escapeHtml(it.caption)}</div>` : '';
      return `<td style="padding:10px 12px;background:#ffffff;border:1px solid #d6d4ce;border-radius:6px;vertical-align:top;"><div style="font-size:12px;color:#5c626e;font-weight:600;">${escapeHtml(it?.label || '')}</div><div style="font-size:16px;font-weight:700;color:#141619;font-variant-numeric:tabular-nums;margin-top:3px;">${escapeHtml(it?.value || '')}</div>${cap}</td>`;
    }).join('<td style="width:8px;"></td>');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-bottom:10px;"><tr>${cells}</tr></table>`;
  }

  if (type === 'SpecTable') {
    const rows = Array.isArray(comp.rows) ? comp.rows : [];
    const header = comp.title ? `<div style="font-size:14px;font-weight:600;color:#141619;margin-bottom:4px;">${escapeHtml(comp.title)}</div>` : '';
    const subHdr = comp.subtitle ? `<div style="font-size:12px;color:#5c626e;margin-bottom:8px;">${escapeHtml(comp.subtitle)}</div>` : '';
    const rowHtml = rows.map((r) => {
      const bg = r?.highlight ? 'background:#f6f5f2;font-weight:700;' : '';
      return `<tr><td style="padding:7px 4px;border-bottom:1px solid #e5e3dc;font-size:12.5px;color:#5c626e;${bg}">${escapeHtml(r?.label || '')}</td><td align="right" style="padding:7px 4px;border-bottom:1px solid #e5e3dc;font-size:12.5px;font-weight:600;color:#141619;font-variant-numeric:tabular-nums;${bg}">${escapeHtml(r?.value ?? '')}</td></tr>`;
    }).join('');
    const linkBtns = (Array.isArray(comp.actions) ? comp.actions : [])
      .filter((a) => typeof a?.url === 'string' && /^https?:\/\//i.test(a.url))
      .map((a) => `<a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:8px;padding:6px 12px;background:#a50034;color:#ffffff;text-decoration:none;border-radius:6px;font-size:12px;font-weight:600;">${escapeHtml(a.label || 'Open Document')}</a>`)
      .join(' ');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;"><tr><td style="padding:14px 16px;">${header}${subHdr}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #d6d4ce;">${rowHtml}</table>${linkBtns}</td></tr></table>`;
  }

  if (type === 'ProductCard') {
    const rawUrl = typeof comp.imageUrl === 'string' ? comp.imageUrl.trim() : '';
    const imgUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
    const imgCell = imgUrl
      ? `<td width="110" style="width:110px;padding-right:14px;vertical-align:top;"><img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(comp.sku || 'LG')}" width="104" style="display:block;max-width:104px;height:auto;border:1px solid #d6d4ce;border-radius:6px;" /></td>`
      : (rawUrl.startsWith('data:image/svg+xml')
        ? `<td width="110" style="width:110px;padding-right:14px;vertical-align:top;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:104px;height:88px;background:#f6f5f2;border:1px solid #d6d4ce;border-radius:6px;text-align:center;"><tr><td style="padding:8px;font-size:12px;font-weight:700;color:#141619;">${escapeHtml(comp.sku || 'LG')}<br/><span style="font-size:12px;font-weight:500;color:#5c626e;">Spec Unit</span></td></tr></table></td>`
        : '');
    const specLine = (Array.isArray(comp.specs) ? comp.specs : []).map((s) => `<strong>${escapeHtml(s.label)}:</strong> ${escapeHtml(s.value)}`).join(' · ');
    const openLinks = (Array.isArray(comp.actions) ? comp.actions : [])
      .filter((a) => typeof a?.url === 'string' && /^https?:\/\//i.test(a.url))
      .map((a) => `<a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:8px;color:#a50034;font-size:12px;font-weight:600;">${escapeHtml(a.label || 'Spec PDF')}</a>`)
      .join(' ');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;"><tr><td style="padding:14px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${imgCell}<td style="vertical-align:top;"><div style="font-size:12px;font-weight:700;color:#3e434d;">${escapeHtml(comp.sku || '')}${comp.statusLabel ? ` · <span style="color:#0d6e52;font-weight:600;">${escapeHtml(comp.statusLabel)}</span>` : ''}</div><div style="font-size:15px;font-weight:600;color:#141619;margin:3px 0;">${escapeHtml(comp.name || '')}</div><div style="font-size:13.5px;font-weight:700;color:#141619;font-variant-numeric:tabular-nums;">${escapeHtml(comp.priceLabel || '')} ${comp.streetLowLabel ? `· <span style="color:#0d6e52;">${escapeHtml(comp.streetLowLabel)}</span>` : ''}</div>${specLine ? `<div style="font-size:12px;color:#3e434d;margin-top:6px;padding-top:6px;border-top:1px solid #e5e3dc;">${specLine}</div>` : ''}${openLinks}</td></tr></table></td></tr></table>`;
  }

  if (type === 'ComparisonMatrix') {
    const models = Array.isArray(comp.models) ? comp.models : [];
    const rows = Array.isArray(comp.rows) ? comp.rows : [];
    const ths = models.map((m) => `<th align="left" style="padding:8px;border-bottom:1px solid #d6d4ce;font-size:12px;color:#141619;">${escapeHtml(m.sku || '')}<br/><span style="font-weight:400;color:#5c626e;">${escapeHtml(m.priceLabel || '')}</span></th>`).join('');
    const trs = rows.map((r) => `<tr><td style="padding:7px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#5c626e;font-weight:600;background:#f6f5f2;">${escapeHtml(r.label || '')}</td>${models.map((_, idx) => `<td style="padding:7px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#141619;font-variant-numeric:tabular-nums;">${escapeHtml((r.values || [])[idx] ?? '—')}</td>`).join('')}</tr>`).join('');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;"><tr><td style="padding:14px 16px;"><div style="font-size:14px;font-weight:600;color:#141619;margin-bottom:8px;">${escapeHtml(comp.title || 'Comparison Matrix')}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><th align="left" style="padding:8px;border-bottom:1px solid #d6d4ce;font-size:12px;color:#5c626e;background:#f6f5f2;">Spec</th>${ths}</tr>${trs}</table></td></tr></table>`;
  }

  if (type === 'BadgeGroup') {
    const badges = (Array.isArray(comp.items) ? comp.items : []).map((it) => `<span style="display:inline-block;padding:2px 8px;border:1px solid #d6d4ce;border-radius:4px;font-size:12px;color:#3e434d;background:#efece6;margin-right:5px;">${escapeHtml(it?.text || '')}</span>`).join('');
    return badges ? `<div style="margin:4px 0;">${badges}</div>` : '';
  }

  if (type === 'InteractivePromptGrid') {
    const items = Array.isArray(comp.items) ? comp.items : [];
    if (!items.length) return '';
    const hdr = comp.title ? `<div style="font-size:14px;font-weight:600;color:#141619;margin-bottom:2px;">${escapeHtml(comp.title)}</div>` : '';
    const sub = comp.subtitle ? `<div style="font-size:12px;color:#5c626e;margin-bottom:8px;">${escapeHtml(comp.subtitle)}</div>` : '';
    const rowsHtml = items.map((it) => {
      const badge = it?.badge
        ? `<span style="display:inline-block;padding:2px 7px;border:1px solid #d6d4ce;border-radius:4px;font-size:12px;font-weight:600;color:#3e434d;background:#efece6;">${escapeHtml(it.badge)}</span>`
        : '';
      const desc = it?.description
        ? `<div style="font-size:12px;color:#5c626e;margin-top:2px;">${escapeHtml(it.description)}</div>`
        : '';
      return `<tr><td style="padding:8px 4px;border-bottom:1px solid #e5e3dc;vertical-align:top;"><div style="font-size:13px;font-weight:600;color:#141619;">${escapeHtml(it?.title || '')}</div>${desc}</td><td align="right" style="padding:8px 4px;border-bottom:1px solid #e5e3dc;vertical-align:top;white-space:nowrap;">${badge}</td></tr>`;
    }).join('');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;"><tr><td style="padding:14px 16px;">${hdr}${sub}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #d6d4ce;">${rowsHtml}</table></td></tr></table>`;
  }

  if (type === 'CrosswalkSplitCard') {
    const c = comp.competitor || {};
    const l = comp.lgProduct || {};
    const deltasHtml = (Array.isArray(comp.deltas) ? comp.deltas : [])
      .map((d) => {
        const isWarn = d?.tone === 'warning' || (String(d?.label || '').toLowerCase().includes('acoustic') && String(d?.deltaText || '').trim().startsWith('+'));
        const valColor = isWarn ? '#b45309' : (d?.tone === 'accent' ? '#a50034' : '#0d6e52');
        const bg = isWarn ? '#fef6ec' : '#f6f5f2';
        return `<td style="padding:8px;background:${bg};border:1px solid #e5e3dc;border-radius:6px;vertical-align:top;"><div style="font-size:12px;color:#5c626e;">${escapeHtml(d.label || '')}</div><div style="font-size:13px;font-weight:700;color:${valColor};font-variant-numeric:tabular-nums;">${escapeHtml(d.deltaText || '')}</div></td>`;
      })
      .join('<td style="width:6px;"></td>');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;margin-bottom:8px;">${escapeHtml(comp.title || 'Competitor Crosswalk')}</div>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
      `<td width="49%" style="padding:10px;background:#f6f5f2;border:1px solid #d6d4ce;border-radius:6px;vertical-align:top;"><div style="font-size:12px;font-weight:600;color:#5c626e;">${escapeHtml(c.brand || 'Competitor')} Baseline</div><div style="font-size:14px;font-weight:700;color:#141619;margin-top:2px;">${escapeHtml(c.sku || '')}</div><div style="font-size:12px;color:#3e434d;">${escapeHtml(c.priceLabel || '')}</div></td>` +
      `<td width="2%"></td>` +
      `<td width="49%" style="padding:10px;background:#ffffff;border:1px solid #d6d4ce;border-radius:6px;vertical-align:top;"><div style="font-size:12px;font-weight:600;color:#a50034;">LG Commercial Upgrade</div><div style="font-size:14px;font-weight:700;color:#141619;margin-top:2px;">${escapeHtml(l.sku || '')}</div><div style="font-size:12px;color:#0d6e52;">${escapeHtml(l.priceLabel || '')}</div></td>` +
      `</tr></table>` +
      (deltasHtml ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;"><tr>${deltasHtml}</tr></table>` : '') +
      `</td></tr></table>`
    );
  }

  if (type === 'ClearanceFitDiagram') {
    const dims = `${comp.widthIn ? `${comp.widthIn}" W` : 'W: N/A'} × ${comp.depthIn ? `${comp.depthIn}" D` : 'D: N/A'}${comp.heightIn ? ` × ${comp.heightIn}" H` : ''}`;
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;">${escapeHtml(comp.title || `Clearance Blueprint · ${comp.sku || ''}`)}</div>` +
      `<div style="font-size:12.5px;color:#1e40af;font-weight:700;margin-top:4px;font-variant-numeric:tabular-nums;">${escapeHtml(comp.statusLabel || '')} · ${escapeHtml(dims)}</div>` +
      `<div style="font-size:12px;color:#3e434d;margin-top:4px;">${escapeHtml(comp.marginText || '')}${comp.clearanceText ? ` · ${escapeHtml(comp.clearanceText)}` : ''}</div>` +
      `</td></tr></table>`
    );
  }

  if (type === 'TcoBarChart') {
    const rowsHtml = (Array.isArray(comp.series) ? comp.series : [])
      .map((s) => `<tr><td style="padding:6px 4px;border-bottom:1px solid #e5e3dc;font-size:12px;font-weight:700;color:#141619;">${escapeHtml(s.label || '')}${s.badge ? ` (${escapeHtml(s.badge)})` : ''}</td><td align="right" style="padding:6px 4px;border-bottom:1px solid #e5e3dc;font-size:12px;font-weight:700;color:#a50034;font-variant-numeric:tabular-nums;">$${Math.round(Number(s.totalUsd || 0)).toLocaleString('en-US')} USD</td></tr>`)
      .join('');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;margin-bottom:4px;">${escapeHtml(comp.title || 'TCO Analysis')}</div>` +
      (comp.subtitle ? `<div style="font-size:12px;color:#5c626e;margin-bottom:8px;">${escapeHtml(comp.subtitle)}</div>` : '') +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #d6d4ce;">${rowsHtml}</table>` +
      `</td></tr></table>`
    );
  }

  if (type === 'ComplianceCallout') {
    const toneStyles = comp.tone === 'positive'
      ? { bg: '#edf7f3', border: '#9cd7c3' }
      : (comp.tone === 'warning'
        ? { bg: '#fef6ec', border: '#f6cca3' }
        : (comp.tone === 'crimson'
          ? { bg: '#fdf2f4', border: '#f5a8bc' }
          : { bg: '#eff4ff', border: '#aec0f2' }));
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:${toneStyles.bg};border:1px solid ${toneStyles.border};border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:11px 16px;">` +
      `<div style="font-size:13.5px;font-weight:600;color:#141619;">${escapeHtml(comp.title || '')}</div>` +
      (comp.message ? `<div style="font-size:12px;color:#3e434d;margin-top:3px;">${escapeHtml(comp.message)}</div>` : '') +
      `</td></tr></table>`
    );
  }

  if (type === 'UnitMixSuiteMatrix') {
    const typs = Array.isArray(comp.typologies) ? comp.typologies : [];
    const sum = comp.summary || {};
    const typRows = typs.map((t) => {
      const slotList = (Array.isArray(t.slots) ? t.slots : []).map((s) => `${escapeHtml(s.category || '')}: <strong>${escapeHtml(s.sku || '')}</strong>`).join(' · ');
      return `<tr><td style="padding:8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#141619;"><strong>${escapeHtml(t.label || '')}</strong> (${Number(t.units || 0)} units)<br/><span style="color:#5c626e;font-size:12px;">${slotList}</span></td><td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;font-size:12px;font-weight:700;color:#0d6e52;white-space:nowrap;font-variant-numeric:tabular-nums;">$${Math.round(Number(t.subtotalNetUsd || 0)).toLocaleString('en-US')}</td></tr>`;
    }).join('');
    const fmt2 = (v) => `$${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const installLbl = sum.installPlan === 'white_glove' ? 'White Glove' : (sum.installPlan === 'drop_ship' ? 'Drop Ship' : 'Standard');
    const warrantyLbl = sum.warrantyPlan === 'pro_5yr' ? 'Pro 5-Yr' : (sum.warrantyPlan === 'pro_3yr' ? 'Pro 3-Yr' : '1-Yr Included');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;">${escapeHtml(comp.title || 'Building Suite BOM')}</div>` +
      `<div style="font-size:12px;color:#5c626e;margin:3px 0 8px;">${Number(sum.totalUnits || 0)} Units · ${Number(sum.totalAppliances || 0)} Appliances · ${Number(sum.effectiveDiscountPct || 0)}% Combined Discount</div>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #d6d4ce;">${typRows}</table>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;background:#f6f5f2;border:1px solid #d6d4ce;border-radius:6px;">` +
      `<tr><td style="padding:5px 10px;font-size:12px;color:#3e434d;border-bottom:1px solid #e5e3dc;">1. Equipment Net (${Number(sum.totalUnits || 0)}u · ${Number(sum.effectiveDiscountPct || 0)}% Off)</td><td align="right" style="padding:5px 10px;font-size:12px;font-weight:600;color:#141619;border-bottom:1px solid #e5e3dc;font-variant-numeric:tabular-nums;">${fmt2(sum.equipmentNetUsd)}</td></tr>` +
      `<tr><td style="padding:5px 10px;font-size:12px;color:#3e434d;border-bottom:1px solid #e5e3dc;">2. Commercial Installation (${escapeHtml(installLbl)})</td><td align="right" style="padding:5px 10px;font-size:12px;font-weight:600;color:#141619;border-bottom:1px solid #e5e3dc;font-variant-numeric:tabular-nums;">+${fmt2(sum.installFeeUsd)}</td></tr>` +
      `<tr><td style="padding:5px 10px;font-size:12px;color:#3e434d;border-bottom:1px solid #e5e3dc;">3. Commercial Warranty (${escapeHtml(warrantyLbl)})${Number(sum.surveyFeeUsd || 0) > 0 ? ' + Site Survey' : ''}</td><td align="right" style="padding:5px 10px;font-size:12px;font-weight:600;color:#141619;border-bottom:1px solid #e5e3dc;font-variant-numeric:tabular-nums;">+${fmt2(Number(sum.warrantyFeeUsd || 0) + Number(sum.surveyFeeUsd || 0))}</td></tr>` +
      `<tr><td style="padding:5px 10px;font-size:12px;color:#3e434d;border-bottom:1px solid #d6d4ce;">4. Estimated Sales Tax (8.25%)</td><td align="right" style="padding:5px 10px;font-size:12px;font-weight:600;color:#141619;border-bottom:1px solid #d6d4ce;font-variant-numeric:tabular-nums;">+${fmt2(sum.taxUsd)}</td></tr>` +
      `<tr><td style="padding:7px 10px;font-size:13px;font-weight:700;color:#141619;">Locked Project Total (USD)</td><td align="right" style="padding:7px 10px;font-size:13px;font-weight:700;color:#a50034;font-variant-numeric:tabular-nums;">${fmt2(sum.totalUsd)} USD</td></tr>` +
      `</table></td></tr></table>`
    );
  }

  if (type === 'RfpSubstitutionBoard') {
    const rows = Array.isArray(comp.rows) ? comp.rows : [];
    const totals = comp.totals || {};
    const rowsHtml = rows.map((r) => {
      const c = r.competitor || {};
      const l = r.lgMatch || {};
      const verdicts = Array.isArray(r.verdicts) ? r.verdicts : [];
      const hasWarn = verdicts.some((v) => v?.tone === 'warning');
      const vTxt = verdicts.map((v) => escapeHtml(v.text || '')).join(' · ');
      return `<tr><td style="padding:7px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#3e434d;">${escapeHtml(c.brand || '')} <strong>${escapeHtml(c.sku || '')}</strong></td><td style="padding:7px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#141619;font-variant-numeric:tabular-nums;"><strong>${escapeHtml(l.sku || '')}</strong> ($${Math.round(Number(l.netPriceUsd || 0)).toLocaleString('en-US')}/u)</td><td style="padding:7px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:${hasWarn ? '#b45309' : '#0d6e52'};font-weight:600;">${vTxt}</td></tr>`;
    }).join('');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;">${escapeHtml(comp.title || 'RFP Value-Engineering Board')}</div>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;"><tr><th align="left" style="padding:6px 8px;border-bottom:1px solid #d6d4ce;font-size:12px;color:#5c626e;">Architect Spec</th><th align="left" style="padding:6px 8px;border-bottom:1px solid #d6d4ce;font-size:12px;color:#a50034;">LG Upgrade</th><th align="left" style="padding:6px 8px;border-bottom:1px solid #d6d4ce;font-size:12px;color:#5c626e;">VE Impact</th></tr>${rowsHtml}</table>` +
      `<div style="margin-top:8px;font-size:12.5px;font-weight:700;color:#141619;font-variant-numeric:tabular-nums;">LG Package Net: $${Math.round(Number(totals.lgPackageNetUsd || 0)).toLocaleString('en-US')} USD (${Number(totals.projectUnits || 0)} Units)</div>` +
      `</td></tr></table>`
    );
  }

  if (type === 'TradeoffParetoExplorer') {
    const pts = (Array.isArray(comp.points) ? comp.points : []).filter((pt) => pt.isPareto);
    const rowsHtml = pts.map((pt) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;font-weight:700;color:#a50034;">${escapeHtml(pt.sku || '')}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#141619;font-variant-numeric:tabular-nums;">$${Math.round(Number(pt.priceUsd || pt.x || 0)).toLocaleString('en-US')}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#0d6e52;font-variant-numeric:tabular-nums;">${escapeHtml(String(pt.y ?? ''))} ${escapeHtml(comp.yAxis?.unit || '')}</td></tr>`).join('');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;margin-bottom:6px;">${escapeHtml(comp.title || 'Pareto Frontier')}</div>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><th align="left" style="padding:6px 8px;border-bottom:1px solid #d6d4ce;font-size:12px;color:#5c626e;">Pareto SKU</th><th align="left" style="padding:6px 8px;border-bottom:1px solid #d6d4ce;font-size:12px;color:#5c626e;">List USD</th><th align="left" style="padding:6px 8px;border-bottom:1px solid #d6d4ce;font-size:12px;color:#5c626e;">${escapeHtml(comp.yAxis?.label || 'Metric')}</th></tr>${rowsHtml}</table>` +
      `</td></tr></table>`
    );
  }

  if (type === 'SuiteElevationBoard') {
    const apps = Array.isArray(comp.appliances) ? comp.appliances : [];
    const rowsHtml = apps.map((a) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#5c626e;">${escapeHtml(a.category || '')}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;font-weight:700;color:#141619;">${escapeHtml(a.sku || '')}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#1e40af;font-variant-numeric:tabular-nums;">${a.widthIn ? `${a.widthIn}"W` : 'N/A'} × ${a.heightIn ? `${a.heightIn}"H` : 'N/A'}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#3e434d;">${escapeHtml(a.color || '')}</td></tr>`).join('');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;">${escapeHtml(comp.title || 'Suite Elevation')}</div>` +
      `<div style="font-size:12px;color:#0d6e52;font-weight:600;margin:3px 0 8px;">${escapeHtml(comp.harmonyLabel || '')} · Linear Run ${Number(comp.totalLinearWidthIn || 0).toFixed(1)}"</div>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rowsHtml}</table>` +
      `</td></tr></table>`
    );
  }

  if (type === 'SubmittalReadinessBoard') {
    const items = Array.isArray(comp.items) ? comp.items : [];
    const rowsHtml = items.map((it) => {
      const chks = (Array.isArray(it.checks) ? it.checks : []).map((c) => `${escapeHtml(c.label || '')}: <strong>${escapeHtml(c.status || '')}</strong>`).join(' · ');
      return `<tr><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;font-weight:700;color:#141619;">${escapeHtml(it.sku || '')}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:11.5px;color:#3e434d;">${chks}</td></tr>`;
    }).join('');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;">${escapeHtml(comp.title || 'Submittal Readiness Audit')} (${Number(comp.overallReadinessPct || 0)}% Attached)</div>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;">${rowsHtml}</table>` +
      `</td></tr></table>`
    );
  }

  if (type === 'BsrCollabRequestComposer') {
    const items = Array.isArray(comp.lineItems) ? comp.lineItems : [];
    const rowsHtml = items.map((it) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;font-weight:700;color:#141619;">${escapeHtml(it.sku || '')}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-size:12px;color:#3e434d;">${Number(it.qty || 1)} units</td></tr>`).join('');
    return (
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;margin-bottom:10px;">` +
      `<tr><td style="padding:14px 16px;">` +
      `<div style="font-size:14px;font-weight:600;color:#141619;">${escapeHtml(comp.title || 'Sales Rep Review Request')} ([UC7-${escapeHtml(comp.selectedRequestType || 'SPA')}])</div>` +
      `<div style="font-size:12px;color:#5c626e;margin:3px 0 8px;">${escapeHtml(comp.summaryDraft || '')}</div>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rowsHtml}</table>` +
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
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:680px;font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-variant-numeric:tabular-nums;background:#f6f5f2;border:1px solid #d6d4ce;border-radius:8px;">` +
    `<tr><td style="padding:16px 20px;background:#181b20;color:#ffffff;border-bottom:1px solid #2c313a;border-radius:8px 8px 0 0;">` +
    `<div style="font-size:12px;font-weight:600;color:#ecebe7;">LG North America Commercial · <span style="display:inline-block;padding:1px 6px;border-radius:4px;background:#a50034;color:#ffffff;">${stageBadge}</span></div>` +
    `<div style="font-size:17px;font-weight:600;margin-top:4px;color:#ffffff;">${escapeHtml(title)}</div>` +
    `</td></tr>` +
    `<tr><td style="padding:16px 20px;">${bodyHtml || '<p style="color:#3e434d;font-size:14px;">No active surface content.</p>'}</td></tr>` +
    `<tr><td style="padding:10px 20px;background:#efece6;color:#5c626e;font-size:12px;border-top:1px solid #d6d4ce;border-radius:0 0 8px 8px;">` +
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
  if (type === 'InteractivePromptGrid') {
    if (comp.title) lines.push(comp.title);
    for (const it of comp.items || []) {
      lines.push(`- ${it?.title || ''}${it?.badge ? ` [${it.badge}]` : ''}${it?.description ? `: ${it.description}` : ''}`);
    }
    return;
  }
  if (type === 'CrosswalkSplitCard') {
    const c = comp.competitor || {};
    const l = comp.lgProduct || {};
    lines.push(`${comp.title || 'Competitor Crosswalk'}: ${c.brand || ''} ${c.sku || ''} (${c.priceLabel || ''}) → LG ${l.sku || ''} (${l.priceLabel || ''})`);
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
    return;
  }
  if (type === 'UnitMixSuiteMatrix') {
    const sum = comp.summary || {};
    lines.push(`${comp.title || 'Unit-Mix Suite BOM'} [${sum.effectiveDiscountPct || 0}% Off]`);
    for (const t of comp.typologies || []) {
      const skus = (t.slots || []).map((s) => `${s.category}: ${s.sku}`).join(' | ');
      lines.push(`- ${t.label} (${t.units}u): ${skus} → $${Math.round(Number(t.subtotalNetUsd || 0)).toLocaleString('en-US')}`);
    }
    lines.push(`1. Equipment Net: $${Number(sum.equipmentNetUsd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
    lines.push(`2. Commercial Installation: +$${Number(sum.installFeeUsd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
    lines.push(`3. Commercial Warranty: +$${Number(Number(sum.warrantyFeeUsd || 0) + Number(sum.surveyFeeUsd || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
    lines.push(`4. Estimated Sales Tax (8.25%): +$${Number(sum.taxUsd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
    lines.push(`Locked Total: $${Number(sum.totalUsd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD (${sum.totalUnits || 0} units / ${sum.totalAppliances || 0} appliances)`);
    return;
  }
  if (type === 'RfpSubstitutionBoard') {
    const totals = comp.totals || {};
    lines.push(comp.title || 'RFP Value-Engineering Board');
    for (const r of comp.rows || []) {
      const vTxt = (r.verdicts || []).map((v) => v.text).join(', ');
      lines.push(`- ${r.competitor?.brand || ''} ${r.competitor?.sku || ''} → LG ${r.lgMatch?.sku || ''} ($${Math.round(Number(r.lgMatch?.netPriceUsd || 0)).toLocaleString('en-US')}/u) [${vTxt}]`);
    }
    lines.push(`LG Package Net: $${Math.round(Number(totals.lgPackageNetUsd || 0)).toLocaleString('en-US')} USD (${totals.projectUnits || 0} units)`);
    return;
  }
  if (type === 'TradeoffParetoExplorer') {
    lines.push(comp.title || 'Pareto Explorer');
    for (const pt of (comp.points || []).filter((p) => p.isPareto)) {
      lines.push(`- Pareto: ${pt.sku} ($${Math.round(Number(pt.priceUsd || pt.x || 0)).toLocaleString('en-US')}, ${pt.y} ${comp.yAxis?.unit || ''})`);
    }
    return;
  }
  if (type === 'SuiteElevationBoard') {
    lines.push(`${comp.title || 'Suite Elevation'} [${comp.harmonyLabel || ''}, ${Number(comp.totalLinearWidthIn || 0).toFixed(1)}" linear]`);
    for (const a of comp.appliances || []) {
      lines.push(`- ${a.category}: ${a.sku} (${a.widthIn || 'N/A'}"W x ${a.heightIn || 'N/A'}"H, ${a.color || ''})`);
    }
    return;
  }
  if (type === 'SubmittalReadinessBoard') {
    lines.push(`${comp.title || 'Submittal Readiness'} [${Number(comp.overallReadinessPct || 0)}% Attached]`);
    for (const it of comp.items || []) {
      const chks = (it.checks || []).map((c) => `${c.label}: ${c.status}`).join(' | ');
      lines.push(`- ${it.sku}: ${chks}`);
    }
    return;
  }
  if (type === 'BsrCollabRequestComposer') {
    lines.push(`${comp.title || 'Sales Rep Request'} ([UC7-${comp.selectedRequestType || 'SPA'}])`);
    if (comp.summaryDraft) lines.push(comp.summaryDraft);
    for (const it of comp.lineItems || []) {
      lines.push(`- ${it.sku}: ${Number(it.qty || 1)} units`);
    }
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
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap" rel="stylesheet" />
  <style>
    body { margin: 0; padding: 32px 16px; background: #F6F5F2; font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-variant-numeric: tabular-nums; color: #141619; }
    .quick-page-wrap { max-width: 720px; margin: 0 auto; }
    .quick-page-toolbar { display: flex; justify-content: flex-end; margin-bottom: 12px; }
    .print-btn { background: #A50034; color: #FFFFFF; border: 1px solid #A50034; padding: 8px 14px; border-radius: 6px; font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
    .print-btn:hover { background: #820029; border-color: #820029; }
    @media print {
      body { background: #FFFFFF; padding: 0; }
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

/**
 * Compile Distributor Dual Proposal (Internal Cost View vs. Zero-Leakage Client Proposal View).
 * Client Proposal View strips all LG buy cost, LG discount %, and internal budget labels at generation time.
 */
export function compileDistributorProposal({
  project = {},
  revision = {},
  mode = 'internal_cost',
  markupPct = 12,
  partnerAccount = {},
  warrantyRebate = null,
} = {}) {
  const isClientView = mode === 'client_proposal';
  const safeMarkup = Math.max(0, Math.min(100, Number(markupPct || 0)));
  const factor = 1 + safeMarkup / 100;
  const lineItems = Array.isArray(revision.line_items) ? revision.line_items : [];
  const selectedOem = Array.isArray(revision.selected_oem_accessories) ? revision.selected_oem_accessories : [];
  const accessories = Array.isArray(revision.accessories) ? revision.accessories : [];
  const breakdown = revision.pricing_breakdown && typeof revision.pricing_breakdown === 'object'
    ? revision.pricing_breakdown
    : {};
  const billTo = project.bill_to || {};
  const shipTo = project.ship_to || {};
  const deliveryLabels = {
    drop_ship: 'Dock Drop-Ship (LTL Freight)',
    standard: 'Standard Jobsite Tailgate / Threshold',
    white_glove: 'White-Glove In-Unit Placement & Packaging Removal',
  };
  const deliveryLabel = deliveryLabels[revision.delivery_tier] || 'Standard Jobsite Delivery';
  const discountPct = Number(partnerAccount.reference_discount_pct || 0);
  const effectiveMultiplier = Math.max(0.5, 1 - discountPct);

  const billToLabel = `${billTo.company || partnerAccount.company_name || 'Distributor Partner'}`;
  const shipToLabel = `${shipTo.siteName || project.project_name || 'Jobsite'} (ZIP ${shipTo.zip || project.jobsite_zip || 'N/A'})`;

  if (isClientView) {
    const baseSub = Number(revision.confirmed_total_usd || revision.reference_subtotal_usd || 0);
    const clientSubtotal = Math.round(baseSub * factor * 100) / 100;
    const rawAppRows = lineItems.map((it) => {
      const qty = Math.max(1, Number(it.qty || 1));
      const tier = String(it.brand_tier || '').toUpperCase();
      const isPremium = tier === 'STUDIO' || tier === 'SIGNATURE';
      const baseNetUnit = Number(it.unit_msrp_usd || 0) * (isPremium ? 1.0 : effectiveMultiplier);
      const rawUnit = baseNetUnit * factor;
      return {
        sku: String(it.sku || ''),
        name: String(it.name || ''),
        qty,
        rawUnit,
        rawLineTotal: rawUnit * qty,
      };
    });
    const rawOemRows = selectedOem
      .filter((acc) => Number(acc?.unit_msrp_usd || 0) > 0)
      .map((acc) => {
        const qty = Math.max(1, Number(acc.qty || 1));
        const rawUnit = Number(acc.unit_msrp_usd || 0) * factor;
        return {
          sku: String(acc.sku || ''),
          name: `${String(acc.name || acc.sku || '')} (OEM Accessory)`,
          qty,
          rawUnit,
          rawLineTotal: rawUnit * qty,
        };
      });
    const rawRows = [...rawAppRows, ...rawOemRows];
    const rawSum = rawRows.reduce((acc, r) => acc + r.rawLineTotal, 0);
    const scale = rawSum > 0 && clientSubtotal > 0 ? clientSubtotal / rawSum : 1;
    const clientRows = rawRows.map((r) => {
      const clientUnit = Math.round(r.rawUnit * scale * 100) / 100;
      const clientLineTotal = Math.round(clientUnit * r.qty * 100) / 100;
      return {
        sku: r.sku,
        name: r.name,
        qty: r.qty,
        clientUnit,
        clientLineTotal,
      };
    });
    if (clientRows.length && clientSubtotal > 0) {
      const currentSum = clientRows.reduce((acc, r) => acc + r.clientLineTotal, 0);
      const residual = Math.round((clientSubtotal - currentSum) * 100) / 100;
      if (residual !== 0) {
        const last = clientRows[clientRows.length - 1];
        last.clientLineTotal = Math.round((last.clientLineTotal + residual) * 100) / 100;
        last.clientUnit = Math.round((last.clientLineTotal / last.qty) * 100) / 100;
      }
    }
    const taxVal = Number(revision.tax_usd || 0);
    const clientTotal = Math.round((clientSubtotal + taxVal) * 100) / 100;

    const rowsHtml = clientRows
      .map(
        (r) =>
          `<tr>` +
          `<td style="padding:8px;border-bottom:1px solid #e5e3dc;font-weight:700;">${escapeHtml(r.sku)}</td>` +
          `<td style="padding:8px;border-bottom:1px solid #e5e3dc;">${escapeHtml(r.name)}</td>` +
          `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;">${r.qty}</td>` +
          `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;">$${r.clientUnit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>` +
          `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;font-weight:700;">$${r.clientLineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>` +
          `</tr>`
      )
      .join('');

    const safeClientPriceLabel = (rawLbl) => {
      const s = String(rawLbl || '$0 / TBD (Verification Required)').trim();
      if (/LG Sales Rep|BSR/i.test(s)) {
        return '$0 / TBD (Quote Verification Required)';
      }
      return s;
    };
    const accHtml = accessories
      .map(
        (a) =>
          `<li>${escapeHtml(a.name || '')} (Qty ${Number(a.qty || 1)}) — ${escapeHtml(safeClientPriceLabel(a.price_label))}</li>`
      )
      .join('');

    const rebatesInfo = warrantyRebate?.rebate_program
      ? `<div style="margin-top:8px;font-size:11.5px;color:#3e434d;"><strong>Manufacturer Promotion:</strong> ${escapeHtml(warrantyRebate.rebate_program.name || '')} (${Number(warrantyRebate.rebate_eligible_units || 0)} eligible units through ${escapeHtml(warrantyRebate.rebate_program.end_date || '12/31/2026')})</div>`
      : '';
    const html =
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,sans-serif;color:#141619;">` +
      `<tr><td style="padding:18px 20px;border-bottom:2px solid #141619;">` +
      `<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;color:#5c626e;">COMMERCIAL APPLIANCE CLIENT PROPOSAL</div>` +
      `<div style="font-size:18px;font-weight:700;margin-top:4px;">${escapeHtml(project.project_name || 'Project Proposal')}</div>` +
      `<div style="font-size:12px;color:#3e434d;margin-top:6px;"><strong>Bill-To:</strong> ${escapeHtml(billToLabel)} &nbsp;|&nbsp; <strong>Ship-To:</strong> ${escapeHtml(shipToLabel)}</div>` +
      `<div style="font-size:12px;color:#3e434d;margin-top:2px;"><strong>Delivery Service:</strong> ${escapeHtml(deliveryLabel)}</div>` +
      `</td></tr>` +
      `<tr><td style="padding:16px 20px;">` +
      `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-size:12.5px;">` +
      `<thead><tr style="background:#f6f5f2;"><th align="left" style="padding:8px;border-bottom:1px solid #d6d4ce;">Model</th><th align="left" style="padding:8px;border-bottom:1px solid #d6d4ce;">Description</th><th align="right" style="padding:8px;border-bottom:1px solid #d6d4ce;">Qty</th><th align="right" style="padding:8px;border-bottom:1px solid #d6d4ce;">Unit Price</th><th align="right" style="padding:8px;border-bottom:1px solid #d6d4ce;">Extended</th></tr></thead>` +
      `<tbody>${rowsHtml}</tbody></table>` +
      (accHtml ? `<div style="margin-top:12px;font-size:12px;"><strong>Installation Kits Checklist:</strong><ul style="margin:6px 0 0 18px;padding:0;">${accHtml}</ul></div>` : '') +
      rebatesInfo +
      `<div style="margin-top:14px;padding-top:10px;border-top:1px solid #d6d4ce;text-align:right;font-size:13px;">` +
      `<div>Proposal Subtotal (incl. ${escapeHtml(deliveryLabel)}): <strong>$${clientSubtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD</strong></div>` +
      `<div>Tax: <strong>$${taxVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD</strong></div>` +
      `<div style="font-size:16px;font-weight:700;margin-top:4px;">Client Proposal Total: $${clientTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD</div>` +
      `</div></td></tr></table>`;

    const fmtUsd = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const plainText = [
      `COMMERCIAL APPLIANCE CLIENT PROPOSAL — ${project.project_name || 'Project Proposal'}`,
      `Bill-To: ${billToLabel}`,
      `Ship-To: ${shipToLabel}`,
      `Delivery Service: ${deliveryLabel}`,
      '',
      ...clientRows.map(
        (r) => `- ${r.sku} (${r.name}) x ${r.qty}: $${fmtUsd(r.clientUnit)}/ea = $${fmtUsd(r.clientLineTotal)} USD`
      ),
      '',
      ...accessories.map((a) => `* Kit: ${a.name} x ${a.qty} (${safeClientPriceLabel(a.price_label)})`),
      `Proposal Subtotal: $${fmtUsd(clientSubtotal)} USD`,
      `Tax: $${fmtUsd(taxVal)} USD`,
      `Client Proposal Total: $${fmtUsd(clientTotal)} USD`,
    ].join('\n');

    return { mode: 'client_proposal', html, plainText, clientSubtotalUsd: clientSubtotal, clientTotalUsd: clientTotal, clientRows };
  }

  // Internal Cost View (shows 3-way LG cost breakdown: Core band, Studio/Signature 0%, OEM Accessories 0%)
  const rowsHtml = [
    ...lineItems.map((it) => {
      const qty = Math.max(1, Number(it.qty || 1));
      const msrp = Number(it.unit_msrp_usd || 0);
      const tier = String(it.brand_tier || 'CORE').toUpperCase();
      const isPremium = tier === 'STUDIO' || tier === 'SIGNATURE';
      const buyNet = Math.round(msrp * (isPremium ? 1.0 : effectiveMultiplier) * 100) / 100;
      const tierNote = isPremium ? ` (${tier} · 0% Auto-Discount · Sales Rep SPA)` : '';
      return (
        `<tr>` +
        `<td style="padding:8px;border-bottom:1px solid #e5e3dc;font-weight:700;">${escapeHtml(it.sku || '')}${escapeHtml(tierNote)}</td>` +
        `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;">${qty}</td>` +
        `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;">$${msrp.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>` +
        `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;font-weight:700;color:#a50034;">$${buyNet.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>` +
        `</tr>`
      );
    }),
    ...selectedOem.map((acc) => {
      const qty = Math.max(1, Number(acc.qty || 1));
      const msrp = Number(acc.unit_msrp_usd || 0);
      return (
        `<tr>` +
        `<td style="padding:8px;border-bottom:1px solid #e5e3dc;font-weight:700;">${escapeHtml(acc.sku || '')} (OEM Accessory · 0% Auto-Discount)</td>` +
        `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;">${qty}</td>` +
        `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;">$${msrp.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>` +
        `<td align="right" style="padding:8px;border-bottom:1px solid #e5e3dc;font-weight:700;color:#a50034;">$${msrp.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>` +
        `</tr>`
      );
    }),
  ].join('');
  const refTotal = Number(revision.reference_total_usd || 0);
  const confTotal = revision.confirmed_total_usd != null ? Number(revision.confirmed_total_usd) : null;
  const coreSub = Number(breakdown.core_appliances_subtotal_usd ?? 0);
  const premSub = Number(breakdown.premium_appliances_subtotal_usd ?? 0);
  const oemSub = Number(breakdown.oem_accessories_subtotal_usd ?? 0);
  const breakdownHtml = Object.keys(breakdown).length
    ? `<div style="font-size:12px;color:#3e434d;">Core Appliances: $${coreSub.toLocaleString('en-US', { minimumFractionDigits: 2 })} · Studio/Signature (0% Auto-Discount · SPA Req.): $${premSub.toLocaleString('en-US', { minimumFractionDigits: 2 })} · OEM Accessories (List): $${oemSub.toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>`
    : '';
  const html =
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,sans-serif;color:#141619;">` +
    `<tr><td style="padding:18px 20px;border-bottom:2px solid #a50034;">` +
    `<div style="font-size:11px;font-weight:700;color:#a50034;">INTERNAL COST VIEW (CONFIDENTIAL LG PARTNER COST)</div>` +
    `<div style="font-size:18px;font-weight:700;margin-top:4px;">${escapeHtml(project.project_name || 'Project')}</div>` +
    `<div style="font-size:12px;color:#3e434d;margin-top:4px;">Band: ${escapeHtml(partnerAccount.reference_discount_band || '')} (${Math.round(discountPct * 100)}% off list) · Bill-To: ${escapeHtml(billToLabel)} · Ship-To: ${escapeHtml(shipToLabel)}</div>` +
    `</td></tr>` +
    `<tr><td style="padding:16px 20px;">` +
    `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-size:12.5px;">` +
    `<thead><tr style="background:#f6f5f2;"><th align="left" style="padding:8px;">SKU</th><th align="right" style="padding:8px;">Qty</th><th align="right" style="padding:8px;">LG List</th><th align="right" style="padding:8px;">LG Net Cost</th></tr></thead>` +
    `<tbody>${rowsHtml}</tbody></table>` +
    `<div style="margin-top:12px;text-align:right;font-size:13px;">` +
    breakdownHtml +
    `<div>Reference Budget Total: <strong>$${refTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} USD</strong></div>` +
    (confTotal != null ? `<div style="color:#0d6e52;font-weight:700;">LG Confirmed Cost: $${confTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} USD</div>` : '') +
    `</div></td></tr></table>`;

  const plainText = [
    `INTERNAL COST VIEW — ${project.project_name || 'Project'}`,
    `Band: ${partnerAccount.reference_discount_band || ''} (${Math.round(discountPct * 100)}% off list)`,
    `Bill-To: ${billToLabel} | Ship-To: ${shipToLabel}`,
    ...lineItems.map((it) => {
      const tier = String(it.brand_tier || 'CORE').toUpperCase();
      const mult = tier === 'STUDIO' || tier === 'SIGNATURE' ? 1.0 : effectiveMultiplier;
      return `- ${it.sku} x ${it.qty}: LG List $${Number(it.unit_msrp_usd || 0).toFixed(2)} | LG Net $${(Number(it.unit_msrp_usd || 0) * mult).toFixed(2)}`;
    }),
    ...selectedOem.map((acc) => `- ${acc.sku} (OEM Accessory) x ${acc.qty}: List $${Number(acc.unit_msrp_usd || 0).toFixed(2)}`),
    `Reference Budget Total: $${refTotal.toFixed(2)} USD`,
    ...(confTotal != null ? [`LG Confirmed Cost: $${confTotal.toFixed(2)} USD`] : []),
  ].join('\n');

  return { mode: 'internal_cost', html, plainText };
}

/**
 * Build standalone printable Submittal Binder HTML grounded strictly in skulytics.db audit checks.
 */
export function buildSubmittalBinderHtml({ project = {}, audit = {}, partnerAccount = {} } = {}) {
  const items = Array.isArray(audit.items) ? audit.items : [];
  const verifiedCnt = Number(audit.verified_count ?? audit.attached_count ?? 0);
  const applicableCnt = Number(audit.applicable_count ?? (verifiedCnt + Number(audit.missing_count || 0)));
  const naCnt = Number(audit.na_count || 0);
  const missingCnt = Number(audit.missing_count || 0);
  const readinessTxt = applicableCnt === 0
    ? `100% (All N/A · ${naCnt} N/A)`
    : `${Number(audit.overall_readiness_pct || 0)}% Ready (${verifiedCnt} Verified / ${applicableCnt} Applicable · ${naCnt} N/A · ${missingCnt} Missing → LG Rep Verification Required)`;

  const sections = items
    .map((item) => {
      const checksHtml = (Array.isArray(item.checks) ? item.checks : [])
        .map((chk) => {
          const st = chk.state || (chk.attached ? 'Verified' : 'Missing');
          const clr = st === 'Verified' ? '#0d6e52' : (st === 'N/A' ? '#5c626e' : '#b45309');
          return (
            `<tr><td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;font-weight:600;">${escapeHtml(chk.label || '')}</td>` +
            `<td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;color:${clr};font-weight:700;">${escapeHtml(chk.status || '')}</td>` +
            `<td style="padding:6px 8px;border-bottom:1px solid #e5e3dc;color:#3e434d;">${escapeHtml(chk.detail || '')}</td></tr>`
          );
        })
        .join('');
      const docs = Array.isArray(item.documents) ? item.documents : [];
      const docsHtml = docs.length
        ? `<div style="margin-top:8px;font-size:11.5px;color:#3e434d;"><strong>Documents:</strong> ${docs.slice(0, 6).map((d) => `<a href="${escapeHtml(d.url || '')}" target="_blank" rel="noopener noreferrer">${escapeHtml(d.role || 'PDF')} ↗</a>`).join(' &nbsp;|&nbsp; ')}</div>`
        : '';
      const warrHtml = item.warranty_summary?.summary_line
        ? `<div style="margin-top:4px;font-size:11.5px;color:#5c626e;"><strong>Warranty:</strong> ${escapeHtml(item.warranty_summary.summary_line)}</div>`
        : '';
      return (
        `<div style="margin-bottom:14px;border:1px solid #d6d4ce;border-radius:8px;padding:12px 14px;background:#ffffff;">` +
        `<div style="font-size:14px;font-weight:700;">${escapeHtml(item.sku || '')} — ${escapeHtml(item.name || '')} (Qty ${Number(item.qty || 1)})</div>` +
        `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;font-size:12px;">${checksHtml}</table>` +
        warrHtml +
        docsHtml +
        `</div>`
      );
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" /><title>Submittal Binder — ${escapeHtml(project.project_name || '')}</title></head>
<body style="margin:0;padding:24px;background:#F6F5F2;font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,sans-serif;color:#141619;">
  <div style="max-width:760px;margin:0 auto;">
    <div style="background:#ffffff;border:1px solid #d6d4ce;border-radius:8px;padding:16px 20px;margin-bottom:14px;">
      <div style="font-size:11px;font-weight:700;color:#a50034;">LG NORTH AMERICA B2B · SUBMITTAL GAP AUDIT BINDER</div>
      <h1 style="font-size:18px;margin:4px 0;">${escapeHtml(project.project_name || 'Project Submittal')}</h1>
      <div style="font-size:12px;color:#5c626e;">Partner: ${escapeHtml(partnerAccount.company_name || '')} · Jobsite ZIP: ${escapeHtml(project.jobsite_zip || '')} · BABA Scope: ${audit.baba_required ? 'Public / BABA Required' : 'Private (N/A)'}</div>
      <div style="font-size:12px;color:#141619;margin-top:4px;"><strong>Readiness:</strong> ${escapeHtml(readinessTxt)}</div>
    </div>
    ${sections}
  </div>
</body></html>`;
}
