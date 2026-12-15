---
name: uc7-design-audit
description: Automated multi-viewport Shadow-DOM visual & UX audit gate for UC7 (LG North America B2B A2UI Studio). Run whenever modifying UC7 CSS, custom Lit catalog components, layout, chat composer, or comparison views to verify layout geometry, bounding boxes, and data cleanliness across 1920x1080, 1440x900, and 1280x720.
---

# UC7 Design & UX Automated Audit Gate

Run this quantitative DOM and Shadow-DOM audit whenever UC7 UI, A2UI custom components (`public/uc7-a2ui-catalog.mjs`), styles (`public/uc7-studio-core.css`, `public/uc7-web-host.css`), presets (`public/uc7-a2ui-presets.mjs`), or chat controller (`public/uc7-a2ui-demo.mjs`) are modified.

## Viewports & Flows Under Test

Execute checks at **`1920x1080`**, **`1440x900`**, and **`1280x720`** (with `window.devicePixelRatio === 1`):

1. **Concierge Landing** (default `#view-uc7` load)
2. **Competitor Crosswalk** (click `#uc7-emptyStarters` / Concierge card `"Bosch Brand Competitor Crosswalk"` or send `"Find equivalent or upgrade LG models for our Bosch dishwashers"`)
3. **Side-by-Side Comparison Matrix** (click `"Compare Models Side-by-Side"` or `"Inspect Clearances"` -> `"Compare Side-by-Side"`)
4. **Multi-Turn Chat & Composer Checks** (scroll up `#uc7-chatScroll` to verify `#uc7-scrollBottomBtn` appears, click it to scroll to bottom; populate 3-line text into `#uc7-chatInput` and trigger `input` to verify height > 48px and `scrollHeight <= clientHeight + 2`)

## Quantitative Pass Thresholds

| Metric | Pass Condition |
| :--- | :--- |
| 1. Image Containment | Every `<img>` inside `.thumb`, `.mini-thumb`, `.m-thumb` fits inside parent rect (`overflowPx <= 2`) |
| 2. Equal Matrix Columns | All `th:not(.col-spec)` inside `lg-a2ui-comparison-matrix` have `maxWidth - minWidth <= 2` |
| 3. Concierge Grid Symmetry | `lg-a2ui-kpi-strip .grid` 4 items share 1 row (`yDelta <= 2`); `lg-a2ui-prompt-grid .grid` 6 items form `3x2` (3 per row, zero 1-item orphan row) |
| 4. Top-Right Badge Y-Align | Within each visual row of `.tile`, `.tile-top .badge` Y tops align (`maxY - minY <= 2`) |
| 5. Crosswalk Symmetry | Left and Right `.spec-boxes` in `lg-a2ui-crosswalk-split` align (`|leftTop - rightTop| <= 2`) |
| 6. Forbidden Data Strings | `document` + Shadow DOM text contains ZERO `"0 kWh/yr"`, `"· · ·"`, `'-" W'`, `'-" Door'` |
| 7. Chat Scroll & Composer | `#uc7-chatScroll` overflow scroll pins at bottom after new turn; scrolling up reveals `#uc7-scrollBottomBtn`; 3-line text expands `#uc7-chatInput` (`height > 48 && scrollHeight <= clientHeight + 2`) |
| 8. Ribbon Export & No Skeleton Push | `#uc7-copyEmailBtn` and `#uc7-exportHtmlBtn` inside `#uc7-streamBanner` (`top < 140`); `#uc7-streamSkeleton` does not exist |
| 9. Clean Runtime | Zero uncaught console/page errors and zero `A2UI Validation Notice` status messages |

## Executable Browser Audit Script (Shadow-DOM Aware)

Execute via Chrome DevTools `evaluate_script` or browser subagent on the target page:

```js
(() => {
  const host = document.querySelector('#view-uc7');
  if (!host) return { ok: false, error: '#view-uc7 not found' };

  const results = {};
  const shadowEls = [];
  const walk = (root) => {
    if (!root) return;
    root.querySelectorAll('*').forEach((el) => {
      shadowEls.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    });
  };
  walk(host);

  // 1. Image containment (.thumb, .mini-thumb, .m-thumb, .slot-thumb, .pt-thumb, .elev-img-box)
  const imgOverflows = [];
  shadowEls.filter((el) => el.matches?.('.thumb, .mini-thumb, .m-thumb, .slot-thumb, .pt-thumb, .elev-img-box')).forEach((box) => {
    const img = box.querySelector('img');
    if (!img || !img.getBoundingClientRect().width) return;
    const br = box.getBoundingClientRect();
    const ir = img.getBoundingClientRect();
    const overflow = Math.max(br.left - ir.left, ir.right - br.right, br.top - ir.top, ir.bottom - br.bottom);
    if (overflow > 2) imgOverflows.push({ cls: box.className, overflow: Math.round(overflow * 10) / 10 });
  });
  results.imageContainment = { pass: imgOverflows.length === 0, imgOverflows };

  // 1b. Bundle BOM, RFP VE, Pareto & Elevation structural checks
  const bundleRoots = shadowEls.filter((el) => ['LG-A2UI-UNIT-MIX-MATRIX', 'LG-A2UI-RFP-VE-BOARD', 'LG-A2UI-SUITE-ELEVATION'].includes(el.tagName));
  const horizOverflows = bundleRoots.map((el) => {
    const card = el.shadowRoot?.querySelector('.card');
    if (!card) return { tag: el.tagName, pass: true };
    const diff = Math.round((card.scrollWidth - card.clientWidth) * 10) / 10;
    return { tag: el.tagName, scrollDiff: diff, pass: diff <= 2 };
  });
  const paretoEls = shadowEls.filter((el) => el.tagName === 'LG-A2UI-PARETO-EXPLORER');
  const paretoChecks = paretoEls.map((el) => {
    const nodes = el.shadowRoot?.querySelectorAll('.pt-node') || [];
    const svg = el.shadowRoot?.querySelector('svg');
    const sr = svg?.getBoundingClientRect();
    const clipped = [...nodes].filter((n) => {
      const nr = n.getBoundingClientRect();
      return sr && (nr.left < sr.left - 2 || nr.right > sr.right + 2 || nr.top < sr.top - 2 || nr.bottom > sr.bottom + 2);
    }).length;
    return { points: nodes.length, clipped, pass: nodes.length >= 2 && clipped === 0 };
  });
  results.bundleAndParetoChecks = {
    pass: horizOverflows.every((c) => c.pass) && paretoChecks.every((c) => c.pass),
    horizOverflows,
    paretoChecks
  };

  // 2. ComparisonMatrix equal column widths
  const matrices = shadowEls.filter((el) => el.tagName === 'LG-A2UI-COMPARISON-MATRIX');
  const matrixChecks = matrices.map((m) => {
    const ths = [...(m.shadowRoot?.querySelectorAll('thead th:not(.col-spec)') || [])];
    const widths = ths.map((t) => Math.round(t.getBoundingClientRect().width * 10) / 10);
    const delta = widths.length > 1 ? Math.max(...widths) - Math.min(...widths) : 0;
    return { widths, delta: Math.round(delta * 10) / 10, pass: delta <= 2 };
  });
  results.matrixColumns = {
    checked: matrixChecks.length,
    pass: matrixChecks.every((c) => c.pass),
    details: matrixChecks
  };

  // 3 & 4. Concierge grid symmetry + badge Y-alignment per row
  const promptGrids = shadowEls.filter((el) => el.tagName === 'LG-A2UI-PROMPT-GRID');
  const gridChecks = promptGrids.map((g) => {
    const tiles = [...(g.shadowRoot?.querySelectorAll('.tile') || [])];
    const byRow = new Map();
    tiles.forEach((tile) => {
      const top = Math.round(tile.getBoundingClientRect().top / 10) * 10;
      const key = [...byRow.keys()].find((k) => Math.abs(k - top) <= 6) ?? top;
      const arr = byRow.get(key) || [];
      arr.push(tile);
      byRow.set(key, arr);
    });
    const rowCounts = [...byRow.values()].map((r) => r.length);
    const badgeDeltas = [...byRow.values()].map((row) => {
      const tops = row.map((t) => t.querySelector('.badge')?.getBoundingClientRect().top).filter((v) => typeof v === 'number');
      return tops.length > 1 ? Math.max(...tops) - Math.min(...tops) : 0;
    });
    const hasSingleOrphan = tiles.length === 6 && rowCounts.some((c) => c === 1);
    const maxBadgeDelta = badgeDeltas.length ? Math.max(...badgeDeltas) : 0;
    return {
      tileCount: tiles.length,
      rowCounts,
      hasSingleOrphan,
      maxBadgeDelta: Math.round(maxBadgeDelta * 10) / 10,
      pass: !hasSingleOrphan && maxBadgeDelta <= 2.5
    };
  });
  results.promptGridAndBadges = {
    checked: gridChecks.length,
    pass: gridChecks.every((c) => c.pass),
    details: gridChecks
  };

  // 5. CrosswalkSplitCard left/right .spec-boxes Y-alignment
  const crosswalks = shadowEls.filter((el) => el.tagName === 'LG-A2UI-CROSSWALK-SPLIT');
  const cwChecks = crosswalks.map((cw) => {
    const boxes = [...(cw.shadowRoot?.querySelectorAll('.spec-boxes') || [])];
    if (boxes.length < 2) return { pass: true, skipped: true };
    const delta = Math.abs(boxes[0].getBoundingClientRect().top - boxes[1].getBoundingClientRect().top);
    const advCount = cw.shadowRoot?.querySelectorAll('.spec-box.is-advantage').length || 0;
    return { yDelta: Math.round(delta * 10) / 10, advantageBoxes: advCount, pass: delta <= 2 };
  });
  results.crosswalkSymmetry = {
    checked: cwChecks.length,
    pass: cwChecks.every((c) => c.pass),
    details: cwChecks
  };

  // 6. Forbidden placeholder strings (word-boundary for standalone 0 kWh/yr)
  const fullText = shadowEls.map((el) => el.textContent || '').join('\n');
  const forbidden = [];
  if (/(?:^|[^\d])0\s*kWh\/yr/i.test(fullText)) forbidden.push('0 kWh/yr');
  ['· · ·', '-" W', '-" Door'].forEach((s) => {
    if (fullText.includes(s)) forbidden.push(s);
  });
  results.forbiddenStrings = { pass: forbidden.length === 0, forbidden };

  // 8. Export ribbon inside banner & no skeleton element
  const banner = host.querySelector('#uc7-streamBanner');
  const emailBtn = host.querySelector('#uc7-copyEmailBtn');
  const htmlBtn = host.querySelector('#uc7-exportHtmlBtn');
  const bannerRect = banner?.getBoundingClientRect();
  const emailInBanner = Boolean(banner && emailBtn && banner.contains(emailBtn));
  const htmlInBanner = Boolean(banner && htmlBtn && banner.contains(htmlBtn));
  const noSkeleton = !host.querySelector('#uc7-streamSkeleton');
  results.ribbonExportsAndNoSkeleton = {
    pass: emailInBanner && htmlInBanner && noSkeleton && (!bannerRect || bannerRect.top < 140),
    emailInBanner,
    htmlInBanner,
    noSkeleton
  };

  // 9. Validation notice check
  const statusTxt = host.querySelector('#uc7-statusLine')?.textContent || '';
  const hasValidationErr = statusTxt.includes('A2UI Validation Notice');
  results.validationClean = { pass: !hasValidationErr, statusTxt };

  results.overallPass = Object.values(results).every((r) => typeof r !== 'object' || r.pass !== false);
  return results;
})();
```
