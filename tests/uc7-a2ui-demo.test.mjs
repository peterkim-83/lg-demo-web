import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  UC7_BASIC_CATALOG_ID,
  UC7_B2B_CATALOG_ID,
  UC7_CATEGORIES,
  UC7_COMPETITOR_REFS,
  UC7_COPILOT_UI_CONFIG,
  UC7_NA_LG_CATALOG,
  UC7_PRESET_PROMPTS,
  UC7_SURFACE_ID,
  buildUc7ConciergeSurface,
  calculateUc7B2bQuote,
  createUc7LiveClient,
  createUc7LocalEngine,
  parseUc7SseBuffer
} from '../public/uc7-a2ui-presets.mjs';
import {
  buildStandaloneQuickPageHtml,
  buildSubmittalBinderHtml,
  compileA2uiSurfaceToEmailHtml,
  compileA2uiSurfaceToPlainText,
  compileDistributorProposal
} from '../public/uc7-a2ui-export.mjs';
import { createUc7PartnerShell } from '../public/uc7-partner-shell.mjs';

function installMinimalDomShim() {
  if (!globalThis.HTMLElement) {
    globalThis.HTMLElement = class {};
  }
  if (!globalThis.customElements) {
    const registry = new Map();
    globalThis.customElements = {
      define(name, ctor) {
        if (!registry.has(name)) registry.set(name, ctor);
      },
      get(name) {
        return registry.get(name);
      }
    };
  }
  if (!globalThis.document) {
    const noopEl = () => ({
      style: {},
      setAttribute() {},
      appendChild() {},
      cloneNode() { return noopEl(); },
      content: { cloneNode() { return noopEl(); } },
      textContent: '',
      innerHTML: ''
    });
    globalThis.document = {
      head: { appendChild() {} },
      adoptedStyleSheets: [],
      createElement: noopEl,
      createComment: () => ({}),
      createTextNode: () => ({}),
      createTreeWalker: () => ({ nextNode: () => null }),
      importNode: () => noopEl()
    };
  }
  if (!globalThis.Element) {
    globalThis.Element = globalThis.HTMLElement;
  }
  if (!globalThis.Node) {
    globalThis.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3, COMMENT_NODE: 8 };
  }
  if (!globalThis.CSSStyleSheet) {
    globalThis.CSSStyleSheet = class {
      replaceSync() {}
    };
  }
  if (!globalThis.window) {
    globalThis.window = globalThis;
  }
}

async function loadRealA2uiVendor() {
  installMinimalDomShim();
  const [vendor, customCatalog] = await Promise.all([
    import('../public/vendor/a2ui-v1.mjs'),
    import('../public/uc7-a2ui-catalog.mjs')
  ]);
  return { ...vendor, lgB2bCatalog: customCatalog.lgB2bCatalog };
}

function assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, messages, label) {
  const errors = [];
  const processor = new MessageProcessor(catalogs, undefined, {
    version: '1.0',
    validationConfig: STRICT_VALIDATION,
    reportErrorsOnly: true,
    errorHandler: (err) => errors.push(err)
  });
  processor.processMessages(messages);
  assert.equal(errors.length, 0, `${label} produced A2UI validation errors: ${JSON.stringify(errors)}`);
  const surface = processor.model.getSurface(UC7_SURFACE_ID);
  assert.ok(surface, `${label} did not create surface ${UC7_SURFACE_ID}`);
  return surface;
}

test('UC7 Concierge, presets (all 6), and action transitions pass REAL @a2ui/web_core STRICT_VALIDATION', async () => {
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  assert.equal(basicCatalog.id, UC7_BASIC_CATALOG_ID);
  assert.equal(lgB2bCatalog.id, UC7_B2B_CATALOG_ID);
  assert.deepEqual([...UC7_CATEGORIES], ['Refrigeration', 'Cooking', 'Washers & Dryers', 'Dishwashers']);

  const catalogs = [lgB2bCatalog, basicCatalog];
  assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, buildUc7ConciergeSurface(), 'concierge');

  const engine = createUc7LocalEngine();

  for (const preset of UC7_PRESET_PROMPTS) {
    const res = engine.handlePrompt(preset.prompt);
    assert.ok(Array.isArray(res.a2ui_messages) && res.a2ui_messages.length >= 2);
    assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, res.a2ui_messages, `preset:${preset.id}`);
  }

  const actions = [
    { name: 'apply_filters', context: { categories: ['Refrigeration', 'Dishwashers'], maxBudget: 3400, energyStarOnly: true, adaOnly: false } },
    { name: 'inspect_product', context: { sku: 'LRFLC2716S' } },
    { name: 'switch_color', context: { sku: ['LRFLC2716D'] } },
    { name: 'compare_models', context: {} },
    { name: 'select_product', context: { sku: 'LRFLS3216S' } },
    { name: 'recalculate_quote', context: { sku: 'LRFLS3216S', units: 25, installPlan: ['white_glove'], warrantyPlan: ['pro_3yr'], includeSiteSurvey: true } },
    { name: 'open_booking', context: { sku: 'LRFLS3216S' } },
    { name: 'submit_booking', context: { sku: 'LRFLS3216S', company: 'Harbor Suites', contactName: 'Alex Kim', email: 'alex@harborsuites.com', preferredDate: '2026-12-18', channel: ['onsite'] } },
    { name: 'reset_workspace', context: {} }
  ];

  for (const act of actions) {
    const res = engine.handleAction(act);
    assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, res.a2ui_messages, `action:${act.name}`);
  }
});

test('UC7 local catalog excludes competitor SKUs from regular recommendations and matches competitor SKU cleanly', () => {
  const lgSkus = new Set(UC7_NA_LG_CATALOG.map((p) => p.sku));
  for (const compSku of Object.keys(UC7_COMPETITOR_REFS)) {
    assert.equal(lgSkus.has(compSku), false);
  }

  const engine = createUc7LocalEngine();
  const res = engine.handlePrompt('Find LG upgrade for GE GNE27JYMFS');
  assert.equal(res.stage, 'discover');
  const dmMsg = res.a2ui_messages.find((m) => m.updateDataModel);
  assert.equal(dmMsg.updateDataModel.value.competitor.sku, 'GNE27JYMFS');
  const recommendedSkus = dmMsg.updateDataModel.value.products.map((p) => p.sku);
  assert.ok(recommendedSkus.length > 0);
  assert.ok(recommendedSkus.every((sku) => lgSkus.has(sku)));
});

test('UC7 deterministic USD B2B quote calculator computes discounts, street savings, freight, and annual energy TCO', () => {
  const product = UC7_NA_LG_CATALOG.find((p) => p.sku === 'LRFLC2716S');
  const quote = calculateUc7B2bQuote(product, {
    units: 20,
    installPlan: 'standard',
    warrantyPlan: 'pro_3yr',
    includeSiteSurvey: true
  });
  assert.equal(quote.discountRatePct, 15);
  assert.equal(quote.equipmentListUsd, 63980);
  assert.equal(quote.discountUsd, 9597);
  assert.equal(quote.equipmentNetUsd, 54383);
  assert.equal(quote.installFeeUsd, 2900);
  assert.equal(quote.warrantyFeeUsd, 1700);
  assert.equal(quote.surveyFeeUsd, 250);
  assert.equal(quote.taxUsd, 4886.72);
  assert.equal(quote.totalUsd, 64119.72);
  assert.equal(quote.retailLowUsd, 2499);
  assert.equal(quote.retailSource, "Lowe's");
  assert.equal(quote.totalShippingWeightLbs, 6480);
  assert.equal(quote.totalCubicFeet, 1042);
  assert.equal(quote.annualEnergyCostUsd, 2048);
  assert.equal(quote.activeRebateName, 'LG Appliances ThinQ Extended Warranty');
});

test('UC7 SSE buffer parser handles partial chunks and multiple events', () => {
  const events = [];
  let rem = parseUc7SseBuffer('event: status\ndata: {"stage":"planning"}\n\nevent: reply\ndata: {"reply":"ok"}\n\nevent: a2ui_mess', (ev) => events.push(ev));
  assert.equal(events.length, 2);
  assert.equal(events[0].event, 'status');
  assert.equal(events[1].data.reply, 'ok');
  rem = parseUc7SseBuffer(`${rem}age\ndata: {"version":"1.0"}\n\n`, (ev) => events.push(ev));
  assert.equal(rem, '');
  assert.equal(events.length, 3);
  assert.equal(events[2].event, 'a2ui_message');
});

test('UC7 live client enforces allow_live_skulytics=false by default and sends Bearer token', async () => {
  const captured = [];
  const client = createUc7LiveClient({
    apiBaseUrl: 'https://api.peter-n8n.duckdns.org/',
    getIdToken: async () => 'firebase-token-123',
    fetchImpl: async (url, init) => {
      captured.push({ url, init, body: JSON.parse(init.body) });
      return {
        ok: true,
        headers: new Map([['content-type', 'application/json']]),
        json: async () => ({ session_id: 's1', reply: 'ok', a2ui_messages: [] })
      };
    }
  });

  await client.sendTurn({ message: 'Show refrigerators' });
  await client.sendTurn({ message: 'Lookup GE XYZ999', allowLiveSkulytics: true });

  assert.equal(captured[0].url, 'https://api.peter-n8n.duckdns.org/uc7/a2ui/turn');
  assert.equal(captured[0].init.headers.Authorization, 'Bearer firebase-token-123');
  assert.equal(captured[0].body.allow_live_skulytics, false);
  assert.equal(captured[1].body.allow_live_skulytics, true);
});

test('UC7 A2UI exporter compiles Quote, Inspect, and Confirmed Booking surfaces to email-safe HTML and quick pages', () => {
  const engine = createUc7LocalEngine();

  // 1) Quote surface
  const quoteRes = engine.handleAction({
    name: 'recalculate_quote',
    context: { sku: 'LRFLC2716S', units: 20, installPlan: ['standard'], warrantyPlan: ['pro_3yr'], includeSiteSurvey: true }
  });
  const quoteSnap = {
    components: quoteRes.a2ui_messages.find((m) => m.updateComponents).updateComponents.components,
    dataModel: quoteRes.a2ui_messages.find((m) => m.updateDataModel).updateDataModel.value,
    stage: 'quote',
    title: 'LG B2B Quote LRFLC2716S'
  };
  const quoteEmail = compileA2uiSurfaceToEmailHtml(quoteSnap);
  assert.match(quoteEmail, /<table role="presentation"/);
  assert.equal(quoteEmail.includes('<a2ui-'), false);
  assert.equal(quoteEmail.includes('data:image/svg+xml'), false);
  assert.match(quoteEmail, /\$64,119\.72/);
  assert.equal(quoteEmail.includes('Recalculate B2B Quote'), false);

  // 2) Inspect surface preserves openUrl PDF button
  const inspectRes = engine.handleAction({ name: 'inspect_product', context: { sku: 'LRFLC2716S' } });
  const inspectSnap = {
    components: inspectRes.a2ui_messages.find((m) => m.updateComponents).updateComponents.components,
    dataModel: inspectRes.a2ui_messages.find((m) => m.updateDataModel).updateDataModel.value,
    stage: 'inspect',
    title: 'LG B2B Product Detail'
  };
  const inspectEmail = compileA2uiSurfaceToEmailHtml(inspectSnap);
  assert.match(inspectEmail, /<a href="https:\/\/www\.lg\.com\/us\/support\/product\/lg-LRFLC2716S"/);
  assert.match(inspectEmail, /Install &amp; Clearances/);

  // 3) Confirmed Booking surface + Quick Page HTML + Plain Text
  const bookRes = engine.handleAction({
    name: 'submit_booking',
    context: { sku: 'LRFLC2716S', company: 'Harbor Suites', contactName: 'Alex Kim', email: 'alex@harborsuites.com', preferredDate: '2026-12-18', channel: ['onsite'] }
  });
  const bookSnap = {
    components: bookRes.a2ui_messages.find((m) => m.updateComponents).updateComponents.components,
    dataModel: bookRes.a2ui_messages.find((m) => m.updateDataModel).updateDataModel.value,
    stage: 'book',
    title: 'Booking Confirmation'
  };
  const quickHtml = buildStandaloneQuickPageHtml(bookSnap);
  const plain = compileA2uiSurfaceToPlainText(bookSnap);
  assert.match(quickHtml, /<!DOCTYPE html>/);
  assert.match(quickHtml, /Harbor Suites/);
  assert.match(plain, /Harbor Suites/);
  assert.match(plain, /Consultation Confirmed/);
});

test('UC7 renderSafeMarkdown parses headings, bold, lists, safe links, and blocks XSS', async () => {
  installMinimalDomShim();
  const { renderSafeMarkdown } = await import('../public/uc7-a2ui-demo.mjs');

  const md = [
    '## ENERGY STAR Options',
    '**LRFLC2716S** — $3,199 USD',
    '- **Width**: `35.75"`',
    '1. [Spec PDF](https://www.lg.com/us/spec.pdf)',
    'Ignore [bad](javascript:alert(1)) and <script>alert(1)</script>'
  ].join('\n');

  const html = renderSafeMarkdown(md);
  assert.match(html, /<h2>ENERGY STAR Options<\/h2>/);
  assert.match(html, /<strong>LRFLC2716S<\/strong>/);
  assert.match(html, /<code>35\.75&quot;<\/code>/);
  assert.match(html, /<a href="https:\/\/www\.lg\.com\/us\/spec\.pdf" target="_blank" rel="noopener noreferrer">Spec PDF<\/a>/);
  assert.equal(html.includes('<script>'), false);
  assert.equal(/<a\b[^>]*javascript:/i.test(html), false);
  assert.match(html, /\[bad\]\(javascript:alert\(1\)\)/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('UC7 splitA2uiMessagesIntoWaves feeds progressive waves cleanly into REAL MessageProcessor STRICT_VALIDATION', async () => {
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  const { splitA2uiMessagesIntoWaves } = await import('../public/uc7-a2ui-demo.mjs');
  const engine = createUc7LocalEngine();

  const res = engine.handlePrompt(UC7_PRESET_PROMPTS[0].prompt);
  const waves = splitA2uiMessagesIntoWaves(res.a2ui_messages);
  assert.ok(waves.length >= 3, `expected >= 3 progressive waves, got ${waves.length}`);

  const errors = [];
  const processor = new MessageProcessor([lgB2bCatalog, basicCatalog], undefined, {
    version: '1.0',
    validationConfig: STRICT_VALIDATION,
    reportErrorsOnly: true,
    errorHandler: (err) => errors.push(err)
  });

  for (const wave of waves) {
    processor.processMessages(wave);
  }
  assert.equal(errors.length, 0, `Wave streaming produced A2UI validation errors: ${JSON.stringify(errors)}`);
  const surface = processor.model.getSurface(UC7_SURFACE_ID);
  assert.ok(surface);
  const rootComp = surface.componentsModel.get('root');
  assert.ok(rootComp);
});

test('UC7 light-theme, streaming UI, collapsible prompts, lazy mount, and global sidebar fold wiring are intact', async () => {
  const [html, appJs, styleCss, coreCss, webHostCss, fbJson, demoSrc, studioAppSrc] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/style.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-core.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-web-host.css', import.meta.url), 'utf8'),
    readFile(new URL('../firebase.json', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-demo.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-app.mjs', import.meta.url), 'utf8'),
  ]);
  const uc7Css = `${coreCss}\n${webHostCss}`;

  assert.match(html, /data-target="view-uc7"/);
  assert.match(html, /id="sidebarToggleBtn"/);
  assert.match(html, /<section class="view-section" id="view-uc7" lang="en-US"><\/section>/);
  assert.match(html, /Material\+Symbols\+Outlined/);
  assert.match(html, /JetBrains\+Mono/);
  assert.match(html, /uc7-studio-core\.css/);
  assert.match(html, /uc7-web-host\.css/);

  assert.equal(studioAppSrc.includes('id="uc7-stageRail"'), false);
  assert.match(demoSrc, /id="uc7-adminBar"|mountUc7Studio/);
  assert.match(studioAppSrc, /id="uc7-adminBar"/);
  assert.match(demoSrc, /id="uc7-adminFoldBtn"/);
  assert.match(studioAppSrc, /id="uc7-adminUnfoldBtn"/);
  assert.equal(studioAppSrc.includes('id="uc7-reasoningSelect"'), false);
  assert.match(studioAppSrc, /id="uc7-turnTypeBadge"/);
  assert.equal(studioAppSrc.includes('id="uc7-streamSkeleton"'), false);
  assert.match(studioAppSrc, /id="uc7-stagePills"/);
  assert.match(studioAppSrc, /id="uc7-scrollBottomBtn"/);
  assert.match(studioAppSrc, /id="uc7-chatScroll"/);
  assert.match(demoSrc, /id="uc7-liveSkulyticsCheck"/);
  assert.match(studioAppSrc, /id="uc7-streamBanner"[\s\S]*?id="uc7-copyEmailBtn"[\s\S]*?id="uc7-exportHtmlBtn"/);
  assert.match(studioAppSrc, /id="uc7-promptsDisclosure"/);
  assert.match(studioAppSrc, /id="uc7-drawerBackdrop"/);
  assert.match(studioAppSrc, /class="uc7-surface-host a2ui-light"\s+id="uc7-surfaceHost"/);

  assert.match(appJs, /ensureUc7Mounted/);
  assert.match(appJs, /initUc7A2uiDemo/);
  assert.match(appJs, /uc7-active/);
  assert.match(appJs, /lge-demo-sidebar-collapsed/);
  assert.match(styleCss.slice(0, styleCss.indexOf('#view-uc6 {')), /#sidebar\.is-collapsed\s*\{\s*width:\s*64px;/);
  assert.match(uc7Css, /color-scheme:\s*light;/);
  assert.match(uc7Css, /--a2ui-color-on-surface:\s*#141619;/i);
  assert.match(uc7Css, /tabular-nums/);
  assert.match(uc7Css, /body\.uc7-active #main-content/);
  assert.match(uc7Css, /#view-uc7\s+a2ui-surface\s+a2ui-basic-column/);
  assert.match(uc7Css, /@media\s*\(max-width:\s*1360px\)/);
  assert.equal(uc7Css.includes('.uc7-msg-user {\n  align-self: flex-end;\n  background: #4f46e5;'), false);
  assert.match(fbJson, /\/app\.js/);
  assert.match(fbJson, /\/uc7-\*\.mjs/);
  assert.match(fbJson, /\/uc7-\*\.css/);
  assert.match(fbJson, /\/vendor\/a2ui-v1\.mjs/);
});

test('UC7 DateTimeInput uses English-only custom calendar popover with zero Korean strings', async () => {
  const { lgB2bCatalog } = await loadRealA2uiVendor();
  const dtDef = lgB2bCatalog.components.get('DateTimeInput');
  assert.ok(dtDef);
  assert.equal(dtDef.tagName, 'lg-a2ui-datetime-input');

  const [html, catSrc] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-catalog.mjs', import.meta.url), 'utf8')
  ]);
  assert.match(html, /id="view-uc7"\s+lang="en-US"/);
  assert.match(catSrc, /placeholder="YYYY-MM-DD"/);
  assert.match(catSrc, /'January'/);
  assert.match(catSrc, /'December'/);
  assert.match(catSrc, /'Su', 'Mo'/);
  assert.match(catSrc, />Today</);
  assert.match(catSrc, />Clear</);
  assert.equal(/[가-힣]/.test(catSrc), false);
});

test('UC7 thumbnail images support clickable 50% viewport zoom lightbox', async () => {
  const [uc7Css, catSrc, studioAppSrc] = await Promise.all([
    readFile(new URL('../public/uc7-studio-core.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-catalog.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-app.mjs', import.meta.url), 'utf8')
  ]);

  assert.match(studioAppSrc, /id="uc7-imageModal"/);
  assert.match(studioAppSrc, /id="uc7-imageModalImg"/);
  assert.match(studioAppSrc, /id="uc7-imageModalCloseBtn"/);
  assert.match(uc7Css, /width:\s*50vw;/);
  assert.match(uc7Css, /height:\s*min\(50vh,\s*520px\);/);
  assert.match(uc7Css, /cursor:\s*zoom-in;/);
  assert.match(catSrc, /new CustomEvent\('uc7-image-zoom'/);
  assert.match(studioAppSrc, /addEventListener\('uc7-image-zoom'/);
  assert.match(studioAppSrc, /openImageLightbox/);
});

test('UC7 catalog uses real verified Skulytics LG images or clean Side-by-Side neutral placeholder (F11)', () => {
  for (const item of UC7_NA_LG_CATALOG) {
    if (item.sku === 'LRSXC2306S') {
      assert.equal(item.primary_image.includes('LF26C8210S'), false);
      assert.match(item.primary_image, /^data:image\/svg\+xml;charset=utf-8,/);
      assert.match(decodeURIComponent(item.primary_image), /LRSXC2306S/);
    } else {
      assert.match(item.primary_image, /^https:\/\/assets\.skulytics\.io\/assets\/images\/.+\.webp$/);
    }
  }
});

test('UC7 Phase C Round 10 manifest alignment: 8 hero LG SKUs, 7-brand competitors, Concierge tiles, and exact quote math', async () => {
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  const catalogs = [lgB2bCatalog, basicCatalog];
  const engine = createUc7LocalEngine();

  const expectedHeroSkus = [
    'LRSXC2306S', 'LRMDS3006D', 'ADFD5448AT', 'LDNTH862S',
    'CBIH3013BE', 'WM9900HSA', 'WKHC252HBA', 'WM1455HWA'
  ];
  const catalogSkus = new Set(UC7_NA_LG_CATALOG.map((p) => p.sku));
  for (const sku of expectedHeroSkus) {
    assert.ok(catalogSkus.has(sku), `Missing Round 10 hero SKU ${sku}`);
  }

  // Concierge surface tiles must all validate and produce non-empty surfaces
  const conciergeMsgs = buildUc7ConciergeSurface();
  const conciergeGrid = conciergeMsgs[2].updateComponents.components.find((c) => c.id === 'concPrompts');
  assert.equal(conciergeGrid.items.length, 6);
  for (const tile of conciergeGrid.items) {
    const res = createUc7LocalEngine().handlePrompt(tile.prompt);
    assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, res.a2ui_messages, `concierge:${tile.title}`);
  }

  // All 14 UC7_PRESET_PROMPTS must produce zero-gap surfaces under STRICT_VALIDATION
  assert.equal(UC7_PRESET_PROMPTS.length, 14);
  for (const preset of UC7_PRESET_PROMPTS) {
    const res = createUc7LocalEngine().handlePrompt(preset.prompt);
    assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, res.a2ui_messages, `preset:${preset.id}`);
  }

  // Multi-brand competitor crosswalk across 7-brand dataset
  const lgSkus = new Set(UC7_NA_LG_CATALOG.map((p) => p.sku));
  for (const compSku of ['GNE27JYMFS', 'DW80R9950UGAA', 'SHV9PCM3N', 'KFED500EBS', 'WFW6605MC']) {
    const res = engine.handlePrompt(`Find equivalent LG models for ${compSku}`);
    assert.equal(res.stage, 'discover');
    const dm = res.a2ui_messages.find((m) => m.updateDataModel).updateDataModel.value;
    assert.equal(dm.competitor.sku, compSku);
    assert.ok(dm.products.length > 0 && dm.products.every((p) => lgSkus.has(p.sku)));
  }

  // Round 10 Scenario 7 exact 20-unit quote math on LRSXC2306S ($47,773.97, 4,200 lbs, 560 cu.ft., $1,344 energy)
  const lrsxc = UC7_NA_LG_CATALOG.find((p) => p.sku === 'LRSXC2306S');
  const quote = calculateUc7B2bQuote(lrsxc, {
    units: 20,
    installPlan: 'white_glove',
    warrantyPlan: 'pro_3yr',
    includeSiteSurvey: true
  });
  assert.equal(quote.discountRatePct, 15);
  assert.equal(quote.totalUsd, 47773.97);
  assert.equal(quote.totalShippingWeightLbs, 4200);
  assert.equal(quote.totalCubicFeet, 560);
  assert.equal(quote.annualEnergyCostUsd, 1344);

  // Round 10 Scenario 8 exact 3-model comparison matrix
  const cmpRes = engine.handlePrompt('Compare LRSXC2306S, CBIH3013BE, and LDNTH862S side by side');
  assert.equal(cmpRes.stage, 'compare');
  const matrix = cmpRes.a2ui_messages.find((m) => m.updateComponents).updateComponents.components.find((c) => c.component === 'ComparisonMatrix');
  assert.deepEqual(matrix.models.map((m) => m.sku), ['LRSXC2306S', 'CBIH3013BE', 'LDNTH862S']);
});

test('UC7 Phase D Guided Narrowing: ambiguous scoping, out-of-scope, trade-off, brand crosswalk, and multi-turn slot flow', async () => {
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  const catalogs = [lgB2bCatalog, basicCatalog];

  // 1) Ambiguous project prompt -> Guided Intake (clarify)
  const ambRes = createUc7LocalEngine().handlePrompt('We are renovating a 35-unit boutique hotel — help me scope appliances');
  assert.equal(ambRes.stage, 'clarify');
  assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, ambRes.a2ui_messages, 'phase_d:clarify');

  // 2) Out-of-scope prompt -> Catalog Scope guide (out_of_scope)
  const oosRes = createUc7LocalEngine().handlePrompt('Can you quote 40 commercial OLED TVs and HVAC units?');
  assert.equal(oosRes.stage, 'out_of_scope');
  assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, oosRes.a2ui_messages, 'phase_d:out_of_scope');

  // 3) Conflicting constraints -> Spec Trade-Off Advisor (tradeoff)
  const trdRes = createUc7LocalEngine().handlePrompt('Find an ADA 39 dBA dishwasher under $500');
  assert.equal(trdRes.stage, 'tradeoff');
  assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, trdRes.a2ui_messages, 'phase_d:tradeoff');

  // 4) Multi-turn narrowing flow preserves activeSlots and resolves ordinal SKU
  const multiEngine = createUc7LocalEngine();
  const t1 = multiEngine.handlePrompt('Historic apartment retrofit with no exterior dryer ducts');
  assert.equal(t1.stage, 'discover');
  const dm1 = t1.a2ui_messages.find((m) => m.updateDataModel).updateDataModel.value;
  assert.ok(dm1.products.some((p) => p.sku === 'DLHC4002W' || p.sku === 'WKHC252HBA'));

  const t2 = multiEngine.handlePrompt('Narrow to 24-inch compact width');
  assert.equal(t2.stage, 'discover');
  const dm2 = t2.a2ui_messages.find((m) => m.updateDataModel).updateDataModel.value;
  assert.equal(dm2.products[0].sku, 'WM1455HWA');

  const t3 = multiEngine.handlePrompt('Build a 20-unit quote for the first model');
  assert.equal(t3.stage, 'quote');
  assert.match(t3.reply, /WM1455HWA/);
  assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, t3.a2ui_messages, 'phase_d:multiturn_quote');

  // 5) Brand-only competitor crosswalk without explicit SKU
  const brandRes = createUc7LocalEngine().handlePrompt('Find equivalent LG models for our Bosch dishwashers');
  assert.equal(brandRes.stage, 'discover');
  const brandDm = brandRes.a2ui_messages.find((m) => m.updateDataModel).updateDataModel.value;
  assert.equal(brandDm.competitor.brand_name, 'Bosch');
  const bySku = new Map(UC7_NA_LG_CATALOG.map((p) => [p.sku, p]));
  assert.ok(brandDm.products.length > 0);
  assert.ok(brandDm.products.every((p) => bySku.get(p.sku)?.category === 'Dishwashers'));
  assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, brandRes.a2ui_messages, 'phase_d:brand_crosswalk');
});

test('UC7 UX Patterns: auto-expanding textarea, circular arrow Send icon, Stream-toggle layout tokens, and Concierge reset', async () => {
  const [coreCss, webHostCss, demoSrc, studioAppSrc] = await Promise.all([
    readFile(new URL('../public/uc7-studio-core.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-web-host.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-demo.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-app.mjs', import.meta.url), 'utf8'),
  ]);
  const css = `${coreCss}\n${webHostCss}`;

  assert.match(studioAppSrc, /<textarea[^>]*class="uc7-chat-input"[^>]*id="uc7-chatInput"[^>]*rows="1"/);
  assert.match(studioAppSrc, /<button[^>]*id="uc7-sendBtn"[^>]*>[\s\S]*?<svg[^>]*class="uc7-send-icon"/);
  assert.match(css, /--uc7-chat-width:\s*340px;/);
  assert.match(css, /#view-uc7\.is-inspector-open\s*\{[\s\S]*?--uc7-chat-width:\s*304px;/);
  assert.match(css, /--uc7-canvas-max-width:\s*1380px/);
  assert.match(css, /body\.uc7-active #sidebar\s*\{[\s\S]*?width:\s*64px;/);
  assert.match(css, /body\.uc7-active #sidebar:not\(\.uc7-rail-dismissed\):hover/);
  assert.match(demoSrc, /readInitialAdminFolded/);
  assert.match(studioAppSrc, /autoResizeChatInput/);
  assert.match(studioAppSrc, /uc7-empty-starters/);
  assert.match(studioAppSrc, /uc7-preset-group/);
  assert.match(studioAppSrc, /scrollChatToBottom/);
  assert.match(studioAppSrc, /renderConciergeHome/);
  assert.match(studioAppSrc, /is-inspector-open/);

  const engine = createUc7LocalEngine();
  engine.handlePrompt('Find ENERGY STAR refrigerators for 35 units under $3500');
  assert.equal(engine.getState().units, 35);
  const resetRes = engine.handleAction({ name: 'reset_workspace', context: {} });
  assert.equal(resetRes.stage, 'concierge');
  assert.equal(resetRes.surfaceType, 'Concierge');
  assert.equal(engine.getState().units, 10);
});

test('UC7 Phase 1+2 visual components, in-place patching, Stitch typography, and export renderers', async () => {
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  const catalogs = [lgB2bCatalog, basicCatalog];
  const { UC7_CUSTOM_COMPONENT_NAMES } = await import('../public/uc7-a2ui-catalog.mjs');

  for (const name of ['CrosswalkSplitCard', 'ClearanceFitDiagram', 'TcoBarChart', 'ComplianceCallout']) {
    assert.ok(UC7_CUSTOM_COMPONENT_NAMES.includes(name), `Missing custom component ${name}`);
    assert.ok(lgB2bCatalog.components.has(name), `Catalog missing ${name}`);
  }

  // 1) Crosswalk scenario -> CrosswalkSplitCard + ComplianceCallout
  const cwRes = createUc7LocalEngine().handlePrompt('Find LG upgrade for GE GNE27JYMFS');
  assert.equal(cwRes.surfaceType, 'Competitor Crosswalk');
  assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, cwRes.a2ui_messages, 'phase2:crosswalk');
  const cwComps = cwRes.a2ui_messages[2].updateComponents.components;
  assert.ok(cwComps.some((c) => c.component === 'CrosswalkSplitCard'));
  assert.ok(cwComps.some((c) => c.component === 'ComplianceCallout'));

  // 2) Clearance scenario -> ClearanceFitDiagram
  const clrRes = createUc7LocalEngine().handlePrompt('Show 36-inch counter-depth zero-clearance refrigerators');
  assert.equal(clrRes.surfaceType, 'Clearance Blueprint');
  assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, clrRes.a2ui_messages, 'phase2:clearance');
  assert.ok(clrRes.a2ui_messages[2].updateComponents.components.some((c) => c.component === 'ClearanceFitDiagram'));

  // 3) TCO scenario -> TcoBarChart + in-place Phase 2 updateComponents patch (no second createSurface)
  const tcoRes = createUc7LocalEngine().handlePrompt('Analyze 5-year TCO for 20 ENERGY STAR refrigerators');
  assert.equal(tcoRes.surfaceType, 'TCO & Volume Analysis');
  const procErrs = [];
  const proc = new MessageProcessor(catalogs, undefined, {
    version: '1.0',
    validationConfig: STRICT_VALIDATION,
    reportErrorsOnly: true,
    errorHandler: (e) => procErrs.push(e)
  });
  proc.processMessages(tcoRes.a2ui_messages);
  assert.equal(procErrs.length, 0);
  const tcoComps = tcoRes.a2ui_messages[2].updateComponents.components;
  assert.ok(tcoComps.some((c) => c.component === 'TcoBarChart'));

  const patchedComps = tcoComps.map((c) => (
    c.id === 'hdrSec' ? { ...c, title: 'Hydrated 20-Unit TCO Title', badge: '20 Units Verified' } : c
  ));
  proc.processMessages([{ version: '1.0', updateComponents: { surfaceId: UC7_SURFACE_ID, components: patchedComps } }]);
  assert.equal(procErrs.length, 0);
  const liveSurf = proc.model.getSurface(UC7_SURFACE_ID);
  assert.equal(liveSurf.componentsModel.get('hdrSec').properties.title, 'Hydrated 20-Unit TCO Title');

  // 4) Exporters render all 4 new visual components cleanly
  for (const [label, res] of [['crosswalk', cwRes], ['clearance', clrRes], ['tco', tcoRes]]) {
    const snap = {
      components: res.a2ui_messages[2].updateComponents.components,
      dataModel: res.a2ui_messages[1].updateDataModel.value,
      stage: res.stage,
      title: `Export ${label}`
    };
    const emailHtml = compileA2uiSurfaceToEmailHtml(snap);
    const plain = compileA2uiSurfaceToPlainText(snap);
    assert.ok(emailHtml.length > 200, `${label} email export empty`);
    assert.ok(plain.length > 80, `${label} plain export empty`);
  }

  // 5) Industrial Monograph fonts & streaming chat cursor CSS + OCI audit missing-dim guard in catalog
  const [html, css, catalogSrc] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-core.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-catalog.mjs', import.meta.url), 'utf8')
  ]);
  assert.doesNotMatch(html, /Plus\+Jakarta\+Sans/);
  assert.match(html, /IBM\+Plex\+Sans/);
  assert.match(html, /JetBrains\+Mono/);
  assert.match(css, /is-streaming-chat/);
  assert.match(css, /#F6F5F2/i);
  assert.match(catalogSrc, /hasOuterDims/);
  assert.match(catalogSrc, /hasDoorSwing/);
  assert.match(catalogSrc, /CAD Outer Dimensions Not Published/);
  assert.match(catalogSrc, /DOOR-SWING CLEARANCE NOT PUBLISHED/);
  assert.match(catalogSrc, /count-4/);
  assert.match(catalogSrc, /count-6/);
  assert.match(catalogSrc, /table-layout:\s*fixed/);
  assert.match(catalogSrc, /<colgroup>/);
  assert.match(catalogSrc, /spec-box\.is-advantage/);
  assert.match(catalogSrc, /min-width:\s*fit-content/);
  assert.match(catalogSrc, /\.tile-top\s*\{[\s\S]*?align-items:\s*flex-start/);
  assert.match(catalogSrc, /\.pane-pricing\s*\{/);
  assert.match(catalogSrc, /\.spec-boxes\s*\{[\s\S]*?margin-top:\s*auto/);
  assert.match(css, /\.uc7-header-controls\s*\{[\s\S]*?flex-shrink:\s*1/);
  assert.match(css, /a2ui-card:has\(a2ui-basic-choicepicker\)/);
  assert.doesNotMatch(css, /#view-uc7\s+a2ui-surface\s+img\b/);
  assert.match(css, /#view-uc7\s+a2ui-surface\s+a2ui-basic-image\s+img\b/);
  const presetSrc = await readFile(new URL('../public/uc7-a2ui-presets.mjs', import.meta.url), 'utf8');
  assert.match(presetSrc, /Max Price \(USD\) · \$/);
  assert.doesNotMatch(presetSrc, /2026 Commercial Crosswalk & Compliance Verified/);
});

test('UC7 4 new B2B Bundle/RFP/Pareto/Elevation patterns validate strictly, match math, and export cleanly', async () => {
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  const catalogs = [lgB2bCatalog, basicCatalog];
  const { UC7_CUSTOM_COMPONENT_NAMES } = await import('../public/uc7-a2ui-catalog.mjs');
  const { calculateUc7BundleQuote, computeUc7ParetoFrontier, resolveUc7FinishHarmony } = await import('../public/uc7-a2ui-presets.mjs');

  assert.equal(UC7_CUSTOM_COMPONENT_NAMES.length, 15);
  for (const name of ['UnitMixSuiteMatrix', 'RfpSubstitutionBoard', 'TradeoffParetoExplorer', 'SuiteElevationBoard']) {
    assert.ok(UC7_CUSTOM_COMPONENT_NAMES.includes(name), `Missing custom component ${name}`);
    assert.ok(lgB2bCatalog.components.has(name), `Catalog missing ${name}`);
  }

  // Bundle math parity (+2% Full-Suite bonus for >=3 distinct categories, capped at 20%)
  const r = UC7_NA_LG_CATALOG.find((p) => p.sku === 'LRSXC2306S');
  const c = UC7_NA_LG_CATALOG.find((p) => p.sku === 'LSIL6336F');
  const d = UC7_NA_LG_CATALOG.find((p) => p.sku === 'LDNTH862S');
  const w = UC7_NA_LG_CATALOG.find((p) => p.sku === 'WKHC252HBA');
  const bq = calculateUc7BundleQuote([{
    id: 'suite1',
    units: 15,
    slots: [
      { category: 'Refrigeration', product: r },
      { category: 'Cooking', product: c },
      { category: 'Dishwashers', product: d },
      { category: 'Washers & Dryers', product: w }
    ]
  }]);
  assert.equal(bq.totalUnits, 15);
  assert.equal(bq.totalAppliances, 60);
  assert.equal(bq.baseTierPct, 18);
  assert.equal(bq.suiteBonusPct, 2);
  assert.equal(bq.effectiveDiscountPct, 20);

  // Pareto dominance & finish harmony checks
  const pOut = computeUc7ParetoFrontier([
    { sku: 'A', x: 1000, y: 42 },
    { sku: 'B', x: 1200, y: 45 },
    { sku: 'C', x: 1500, y: 39 }
  ], true, true);
  assert.deepEqual(pOut.map((p) => p.isPareto), [true, false, true]);
  assert.equal(resolveUc7FinishHarmony([r, { ...c, color: 'Black Ceramic Glass' }]).status, 'harmonized');

  const engine = createUc7LocalEngine();
  const promptCases = [
    ['unit_mix', UC7_PRESET_PROMPTS[10].prompt, 'Suite BOM & Quote', 'UnitMixSuiteMatrix'],
    ['rfp_ve', UC7_PRESET_PROMPTS[11].prompt, 'RFP VE Substitution', 'RfpSubstitutionBoard'],
    ['pareto', UC7_PRESET_PROMPTS[12].prompt, 'Pareto Trade-Off Map', 'TradeoffParetoExplorer'],
    ['elevation', UC7_PRESET_PROMPTS[13].prompt, 'Kitchen Elevation', 'SuiteElevationBoard']
  ];
  for (const [label, prompt, expType, expComp] of promptCases) {
    const res = engine.handlePrompt(prompt);
    assert.equal(res.surfaceType, expType, `${label} surfaceType mismatch`);
    assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, res.a2ui_messages, label);
    const comps = res.a2ui_messages[2].updateComponents.components;
    assert.ok(comps.some((comp) => comp.component === expComp), `${label} missing ${expComp}`);

    const snap = {
      components: comps,
      dataModel: res.a2ui_messages[1].updateDataModel.value,
      stage: res.stage,
      title: `Export ${label}`
    };
    const emailHtml = compileA2uiSurfaceToEmailHtml(snap);
    const plain = compileA2uiSurfaceToPlainText(snap);
    const quick = buildStandaloneQuickPageHtml(snap);
    assert.ok(emailHtml.length > 250, `${label} email export too short`);
    assert.ok(plain.length > 60, `${label} plain export too short`);
    assert.ok(quick.includes('<!DOCTYPE html>'));
  }

  // All 13 new Fast-Path actions in Local Engine pass STRICT_VALIDATION
  const newActions = [
    { name: 'update_rfp_units', context: { units: 50 } },
    { name: 'toggle_rfp_lock', context: { rowId: engine.getState().activeRfp?.rows?.[0]?.rowId || 'rfp_0_GNE27JYMFS' } },
    { name: 'promote_rfp_to_suite', context: {} },
    { name: 'update_suite_mix', context: { typologyId: '1br', units: 25, installPlan: 'white_glove', warrantyPlan: 'pro_3yr' } },
    { name: 'align_suite_finish', context: { finishFamily: 'black_stainless' } },
    { name: 'open_suite_elevation', context: {} },
    { name: 'swap_suite_slot', context: { category: 'Dishwashers', sku: 'LDNTH862S' } },
    { name: 'open_suite_bom', context: {} },
    { name: 'switch_pareto_axes', context: { category: 'Dishwashers', yKey: 'energy_kwh_yr' } },
    { name: 'pin_pareto_sku', context: { sku: 'LDNTH862S' } },
    { name: 'add_to_suite_bom', context: { sku: 'LDNTH862S' } },
    { name: 'open_bundle_booking', context: {} },
    { name: 'submit_booking', context: { sku: 'MULTI-SUITE-BOM', company: 'Harbor Partners', contactName: 'Alex Kim', email: 'alex@harbor.com', channel: ['onsite'] } }
  ];
  for (const act of newActions) {
    const res = engine.handleAction(act);
    assertValidWithRealProcessor(MessageProcessor, catalogs, STRICT_VALIDATION, res.a2ui_messages, `local-action:${act.name}`);
  }
});

test('UC7 Phase 1A Scaffold -> Phase 1B Crosswalk -> Phase 2 Commentary transitions cleanly under STRICT_VALIDATION', async () => {
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  const { needsSurfaceRecreateForUpdate, splitA2uiMessagesIntoWaves } = await import('../public/uc7-a2ui-demo.mjs');
  const validationErrors = [];
  const processor = new MessageProcessor([lgB2bCatalog, basicCatalog], undefined, {
    version: '1.0',
    validationConfig: STRICT_VALIDATION,
    reportErrorsOnly: true,
    errorHandler: (err) => validationErrors.push(err?.message || String(err))
  });
  const catalogs = [lgB2bCatalog, basicCatalog];
  assert.equal(typeof splitA2uiMessagesIntoWaves, 'function');

  // 1) Topology replacement guard: dropping scaffold nodes triggers surface recreate; in-place commentary does not
  assert.equal(
    needsSurfaceRecreateForUpdate(['root', 'hdr', 'scaffoldCallout', 'scaffoldKpis'], [
      { id: 'root', component: 'Column', children: ['hdr', 'crosswalkSplit', 'prodCard_0'] },
      { id: 'hdr', component: 'SectionHeader', title: 'Crosswalk' },
      { id: 'crosswalkSplit', component: 'CrosswalkSplitCard', title: 'Bosch vs LG' },
      { id: 'prodCard_0', component: 'ProductCard', sku: 'LDNTH862S', name: 'LG DW' }
    ]),
    true
  );
  assert.equal(
    needsSurfaceRecreateForUpdate(['root', 'hdr', 'crosswalkSplit', 'prodCard_0'], [
      { id: 'root', component: 'Column', children: ['hdr', 'crosswalkSplit', 'prodCard_0'] },
      { id: 'hdr', component: 'SectionHeader', title: 'Updated Brief' },
      { id: 'crosswalkSplit', component: 'CrosswalkSplitCard', title: 'Bosch vs LG' },
      { id: 'prodCard_0', component: 'ProductCard', sku: 'LDNTH862S', name: 'LG DW' }
    ]),
    false
  );

  // 2) Phase 1A Scaffold
  processor.processMessages([
    { version: '1.0', createSurface: { surfaceId: UC7_SURFACE_ID, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: UC7_SURFACE_ID,
        components: [
          { id: 'root', component: 'Column', children: ['hdr', 'scaffoldCallout', 'scaffoldKpis'] },
          { id: 'hdr', component: 'SectionHeader', title: 'Building Symmetrical Competitor Crosswalk...' },
          { id: 'scaffoldCallout', component: 'ComplianceCallout', title: 'Blueprint Locked', message: 'Hydrating SQLite...' },
          { id: 'scaffoldKpis', component: 'KpiStrip', items: [{ label: 'Blueprint', value: 'Competitor Crosswalk' }] }
        ]
      }
    }
  ]);

  // 3) Phase 1B Full Replacement (deleteSurface + createSurface + Crosswalk)
  processor.processMessages([
    { version: '1.0', deleteSurface: { surfaceId: UC7_SURFACE_ID } },
    { version: '1.0', createSurface: { surfaceId: UC7_SURFACE_ID, catalogId: UC7_B2B_CATALOG_ID, sendDataModel: true } },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: UC7_SURFACE_ID,
        components: [
          { id: 'root', component: 'Column', children: ['hdr', 'crosswalkSplit', 'prodCard_0'] },
          { id: 'hdr', component: 'SectionHeader', title: 'Bosch vs LG Crosswalk', subtitle: 'Initial SQLite grounding' },
          {
            id: 'crosswalkSplit',
            component: 'CrosswalkSplitCard',
            title: 'Bosch SHV9PCM3N vs LG LDNTH862S',
            competitor: { brand: 'Bosch', sku: 'SHV9PCM3N', name: 'Benchmark 24" Built-In Dishwasher', priceLabel: '$2,149 USD' },
            lg: { brand: 'LG', sku: 'LDNTH862S', name: 'LG Top Control Dishwasher with QuadWash Pro', priceLabel: '$1,149 USD' },
            deltas: [{ label: 'List Price Delta', deltaText: '-$1,000 / u', pct: 47, tone: 'positive' }]
          },
          { id: 'prodCard_0', component: 'ProductCard', sku: 'LDNTH862S', name: 'LG Top Control Dishwasher' }
        ]
      }
    }
  ]);

  // 4) Phase 2 In-Place Commentary Patch
  processor.processMessages([
    {
      version: '1.0',
      updateComponents: {
        surfaceId: UC7_SURFACE_ID,
        components: [
          { id: 'root', component: 'Column', children: ['hdr', 'crosswalkSplit', 'prodCard_0'] },
          { id: 'hdr', component: 'SectionHeader', title: 'Bosch vs LG Crosswalk', subtitle: 'Verified by executive brief' },
          {
            id: 'crosswalkSplit',
            component: 'CrosswalkSplitCard',
            title: 'Bosch SHV9PCM3N vs LG LDNTH862S',
            competitor: { brand: 'Bosch', sku: 'SHV9PCM3N', name: 'Benchmark 24" Built-In Dishwasher', priceLabel: '$2,149 USD' },
            lg: { brand: 'LG', sku: 'LDNTH862S', name: 'LG Top Control Dishwasher with QuadWash Pro', priceLabel: '$1,149 USD' },
            deltas: [{ label: 'List Price Delta', deltaText: '-$1,000 / u', pct: 47, tone: 'positive' }]
          },
          { id: 'prodCard_0', component: 'ProductCard', sku: 'LDNTH862S', name: 'LG Top Control Dishwasher' }
        ]
      }
    }
  ]);

  assert.deepEqual(validationErrors, []);
  const surface = processor.model.getSurface(UC7_SURFACE_ID);
  assert.ok(surface);
  assert.equal(surface.componentsModel.get('scaffoldCallout'), undefined);
  assert.equal(surface.componentsModel.get('crosswalkSplit')?.type, 'CrosswalkSplitCard');
  assert.equal(surface.componentsModel.get('hdr')?.properties?.subtitle, 'Verified by executive brief');
  void catalogs;
});

test('UC7 Wave 2 Industrial Monograph & F11–F20 fixes pass validation and invariants', async () => {
  const [catSrc, presetSrc, exportSrc, studioAppSrc] = await Promise.all([
    readFile(new URL('../public/uc7-a2ui-catalog.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-presets.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-export.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-app.mjs', import.meta.url), 'utf8')
  ]);

  // F14, F19, F20, F21: Zero Plus Jakarta Sans / Inter / Arial / side-tab / rAF debounce / validateIsoDateInput
  assert.equal(/Plus Jakarta Sans/.test(catSrc), false);
  assert.equal(/'Inter'|"Inter"/.test(catSrc), false);
  assert.equal(/border-left:\s*4px\s+solid/i.test(catSrc), false);
  assert.match(catSrc, /requestAnimationFrame/);
  assert.match(catSrc, /:focus-visible/);
  assert.match(catSrc, /validateIsoDateInput/);
  assert.match(catSrc, /role="alert"/);
  assert.equal(/Arial|Plus Jakarta Sans|border-left:\s*4px/i.test(exportSrc), false);
  assert.match(exportSrc, /IBM Plex Sans/);
  assert.match(exportSrc, /Estimated Sales Tax \(8\.25%\)/);

  // F12: Cross-category compare omits green highlight on 90° Door Open Width; same-category fridge compare picks min
  const engine = createUc7LocalEngine();
  const cmpCross = engine.handlePrompt(UC7_PRESET_PROMPTS[8].prompt);
  const cmpMatrix = cmpCross.a2ui_messages[2].updateComponents.components.find((c) => c.component === 'ComparisonMatrix');
  const doorRowCross = cmpMatrix.rows.find((r) => r.label.includes('90° Door Open Width'));
  assert.equal(doorRowCross.highlightIndex, undefined);

  const sameCatCompare = engine.handlePrompt('Compare LRSXC2306S, LRMDS3006D, and LRFLS3216S side by side');
  const sameMatrix = sameCatCompare.a2ui_messages[2].updateComponents.components.find((c) => c.component === 'ComparisonMatrix');
  const doorRowSame = sameMatrix.rows.find((r) => r.label.includes('90° Door Open Width'));
  assert.equal(typeof doorRowSame.highlightIndex, 'number');

  // F13: Bosch crosswalk +5 dBA delta uses warning tone + louder copy
  const boschRes = createUc7LocalEngine().handlePrompt(UC7_PRESET_PROMPTS[6].prompt);
  const cw = boschRes.a2ui_messages[2].updateComponents.components.find((c) => c.component === 'CrosswalkSplitCard');
  const acoustic = cw.deltas.find((d) => d.label === 'Acoustic Delta');
  assert.equal(acoustic.tone, 'warning');
  assert.match(acoustic.deltaText, /louder/);

  // F15: USD Quote avoids grand-total triple repeat and includes retail benchmark explanation
  const quoteRes = createUc7LocalEngine().handlePrompt(UC7_PRESET_PROMPTS[7].prompt);
  const qComps = quoteRes.a2ui_messages[2].updateComponents.components;
  const qHdr = qComps.find((c) => c.id === 'quoteHdr');
  const qTbl = qComps.find((c) => c.id === 'summaryTable');
  assert.match(qHdr.priceLabel, /List · .*Net/);
  assert.match(qTbl.subtitle, /Home Depot promo/i);

  // F16: Cost Reconciliation Bridge present in catalog & export
  assert.match(catSrc, /Project Cost Reconciliation Bridge/);

  // F17: KitchenAid Double Oven KFED500EBS matches LG range with explicit warning, and cooktop swap warns explicitly
  const rfpEngine = createUc7LocalEngine();
  const rfpRes = rfpEngine.handlePrompt(UC7_PRESET_PROMPTS[11].prompt);
  const board = rfpRes.a2ui_messages[2].updateComponents.components.find((c) => c.component === 'RfpSubstitutionBoard');
  const kaRow = board.rows.find((r) => r.competitor.sku === 'KFED500EBS');
  assert.equal(kaRow.lgMatch.sku, 'LRIN6323YE');
  assert.ok(kaRow.alternatives.some((a) => a.sku === 'CBIH3013BE'));
  assert.ok(kaRow.verdicts.some((v) => v.tone === 'warning' && /Single oven/i.test(v.text)));
  const swappedRes = rfpEngine.handleAction({ name: 'swap_rfp_row', context: { rowId: kaRow.rowId, lgSku: 'CBIH3013BE' } });
  const swappedBoard = swappedRes.a2ui_messages[2].updateComponents.components.find((c) => c.component === 'RfpSubstitutionBoard');
  const kaSwapped = swappedBoard.rows.find((r) => r.competitor.sku === 'KFED500EBS');
  assert.ok(kaSwapped.verdicts.some((v) => v.tone === 'warning' && /Cooktop only/i.test(v.text)));

  // F18: back_to_matches restores prior Discovery filters instead of Concierge; Reset confirmation + Undo present
  const navEngine = createUc7LocalEngine();
  navEngine.handlePrompt(UC7_PRESET_PROMPTS[2].prompt);
  navEngine.handleAction({ name: 'compare_models', context: {} });
  const backRes = navEngine.handleAction({ name: 'back_to_matches', context: {} });
  assert.equal(backRes.stage, 'discover');
  assert.match(presetSrc, /back_to_matches/);
  assert.match(studioAppSrc, /lastTurnMessages/);
  assert.match(studioAppSrc, /confirmPending/);
  assert.match(studioAppSrc, /uc7-undoResetBtn/);
});

test('UC7 Wave 3 audit regressions: rail dismissal, a11y/reduced-motion, modal focus restore, and Monograph export integrity', async () => {
  const [coreCss, webHostCss, studioAppSrc, demoSrc, catSrc] = await Promise.all([
    readFile(new URL('../public/uc7-studio-core.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-web-host.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-demo.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-catalog.mjs', import.meta.url), 'utf8')
  ]);
  const cssSrc = `${coreCss}\n${webHostCss}`;

  // 1. Host CSS & rail controller
  assert.match(cssSrc, /uc7-rail-dismissed/);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
  assert.match(cssSrc, /scrollbar-gutter:\s*stable/);
  assert.match(cssSrc, /--uc7-control-border:\s*#87837A/);
  assert.match(cssSrc, /max-height:\s*calc\(100vh - 36px\)/);

  // 2. Studio markup & controller modal focus restore
  assert.match(studioAppSrc, /id="uc7-chatInput"[^>]*rows="1"\s+aria-label=/);
  assert.match(studioAppSrc, /getDeepActiveElement/);
  assert.match(studioAppSrc, /LG-A2UI-RFP-VE-BOARD/);
  assert.match(demoSrc, /syncUc7RailOnBodyChange/);

  // 3. Shadow-DOM compact sticky dock & ARIA calendar trigger
  assert.match(catSrc, /@media \(max-height:\s*780px\)/);
  assert.match(catSrc, /aria-haspopup="dialog"/);
  assert.match(catSrc, /prefers-reduced-motion:\s*reduce/);

  // 4. Concierge + all 14 preset exports free of cool-slate / legacy fonts / broken SVG <img>
  const engine = createUc7LocalEngine();
  const conciergeMsgs = buildUc7ConciergeSurface();
  const conciergeComps = conciergeMsgs.find((m) => m.updateComponents)?.updateComponents?.components || [];
  const conciergeDm = conciergeMsgs.find((m) => m.updateDataModel)?.updateDataModel?.value || {};
  const conciergeEmail = compileA2uiSurfaceToEmailHtml({ components: conciergeComps, dataModel: conciergeDm, stage: 'concierge', title: 'Concierge' });
  assert.equal(conciergeEmail.includes('No active surface content'), false);
  assert.match(conciergeEmail, /90-Unit Multi-Family Suite BOM/);

  for (const preset of UC7_PRESET_PROMPTS) {
    const res = engine.handlePrompt(preset.prompt);
    const comps = res.a2ui_messages.find((m) => m.updateComponents)?.updateComponents?.components || [];
    const dm = res.a2ui_messages.find((m) => m.updateDataModel)?.updateDataModel?.value || {};
    const email = compileA2uiSurfaceToEmailHtml({ components: comps, dataModel: dm, stage: res.stage, title: preset.id });
    const quick = buildStandaloneQuickPageHtml({ components: comps, dataModel: dm, stage: res.stage, title: preset.id });
    assert.equal(/#0f172a|#334155|#64748b|#e2e8f0|#f8fafc/i.test(email + quick), false, `${preset.id} leaked cool-slate hex`);
    assert.equal(/\b(Plus Jakarta Sans|Inter|Arial)\b/i.test(email + quick), false, `${preset.id} leaked legacy font`);
    assert.equal(/<img[^>]+data:image\/svg\+xml/i.test(email), false, `${preset.id} emitted SVG data URL inside <img>`);
  }

  // 5. Preset 10 deferred TextField validation on blur/submit only
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  const tfDef = lgB2bCatalog.components.get('TextField');
  assert.equal(tfDef.tagName, 'lg-a2ui-textfield');
  assert.match(catSrc, /class LgDeferredTextField/);
  assert.match(catSrc, /uc7-form-submit-attempt/);
  assert.match(catSrc, /@blur=/);
  assert.match(studioAppSrc, /revealAndCheckSurfaceFormValidation/);
  const bookingPrompt = UC7_PRESET_PROMPTS.find((p) => p.id === 'booking')?.prompt;
  const bookTurn = engine.handlePrompt(bookingPrompt);
  assertValidWithRealProcessor(MessageProcessor, [lgB2bCatalog, basicCatalog], STRICT_VALIDATION, bookTurn.a2ui_messages, 'booking-deferred-tf');
});

test('UC7 Pre-UI ADVISORY preserve contract and <=3 bridge chips in shared Studio App', async () => {
  const [studioAppSrc, demoSrc, cssSrc] = await Promise.all([
    readFile(new URL('../public/uc7-studio-app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-demo.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-core.css', import.meta.url), 'utf8')
  ]);
  assert.match(studioAppSrc, /ui_action\s*===\s*'preserve'/);
  assert.match(studioAppSrc, /advisory_bridges/);
  assert.match(studioAppSrc, /\.slice\(0,\s*3\)/);
  assert.match(studioAppSrc, /attachAdvisoryBridges/);
  assert.match(studioAppSrc, /preferredTemplate/);
  assert.match(studioAppSrc, /stage\s*!==\s*'routing'/);
  assert.match(studioAppSrc, /ev\.data\.phase\s*===\s*'grounding'/);
  assert.match(cssSrc, /#view-uc7 \.uc7-msg-bridges/);
  assert.match(cssSrc, /#view-uc7 \.uc7-bridge-chip/);
  assert.match(cssSrc, /white-space:\s*pre-line/);
  assert.equal(/[가-힣]/.test(studioAppSrc + demoSrc), false);
});

test('Phase 1: 2 new A2UI components (SubmittalReadinessBoard, BsrCollabRequestComposer) pass STRICT_VALIDATION', async () => {
  const { MessageProcessor, basicCatalog, lgB2bCatalog, STRICT_VALIDATION } = await loadRealA2uiVendor();
  assert.ok(lgB2bCatalog.components.get('SubmittalReadinessBoard'));
  assert.ok(lgB2bCatalog.components.get('BsrCollabRequestComposer'));

  const submittalMsgs = [
    { version: '1.0', createSurface: { surfaceId: UC7_SURFACE_ID, catalogId: UC7_B2B_CATALOG_ID } },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: UC7_SURFACE_ID,
        components: [
          { id: 'root', component: 'Column', children: ['subBoard', 'collabComp'] },
          {
            id: 'subBoard',
            component: 'SubmittalReadinessBoard',
            title: 'GC Submittal Gap Audit',
            projectId: 'PRJ-DEMO-BLD-DRAFT',
            overallReadinessPct: 75,
            attachedCount: 3,
            missingCount: 1,
            items: [
              {
                sku: 'LRFLC2716S',
                name: '27 Cu. Ft. Counter-Depth MAX',
                docUrl: 'https://www.lg.com/us/support/product/lg-LRFLC2716S',
                checks: [
                  { key: 'spec_sheet_doc', label: 'Spec Sheet', attached: true, status: 'Attached' },
                  { key: 'baba_origin', label: 'BABA Origin', attached: false, status: 'Missing → LG Rep Verification Required' }
                ]
              }
            ]
          },
          {
            id: 'collabComp',
            component: 'BsrCollabRequestComposer',
            title: 'Sales Rep Review Request',
            projectId: 'PRJ-DEMO-BLD-DRAFT',
            quoteRevisionId: 'REV-PRJ-DEMO-BLD-DRAFT-1',
            selectedRequestType: 'SPA',
            pricingBadge: 'Reference Budget Estimate (Non-Binding)',
            deliveryTier: 'standard',
            accessoriesNote: 'Install kits $0 / TBD (LG Sales Rep Quote Required)',
            lineItems: [{ sku: 'LRFLC2716S', name: '27 Cu. Ft. Counter-Depth MAX', qty: 40, unitMsrpUsd: 2699 }]
          }
        ]
      }
    }
  ];
  assertValidWithRealProcessor(MessageProcessor, [lgB2bCatalog, basicCatalog], STRICT_VALIDATION, submittalMsgs, 'phase1-partner-components');

  const comps = submittalMsgs[1].updateComponents.components;
  const htmlOut = compileA2uiSurfaceToEmailHtml({ components: comps, dataModel: {}, stage: 'discover', title: 'Partner Collab' });
  const plainOut = compileA2uiSurfaceToPlainText({ components: comps, dataModel: {}, stage: 'discover', title: 'Partner Collab' });
  assert.match(htmlOut, /Submittal Gap Audit/);
  assert.match(plainOut, /UC7-SPA/);
});

test('Phase 1: Distributor Client Proposal View completely strips LG buy cost & discount from HTML and Plain Text', () => {
  const project = {
    project_id: 'PRJ-DIST-1',
    project_name: 'SoCal Bayfront Tower',
    jobsite_zip: '92101',
    bill_to: { company: 'Pacific Crest Contract Supply' },
    ship_to: { siteName: 'Bayfront GC Jobsite', zip: '92101' }
  };
  const revision = {
    delivery_tier: 'standard',
    reference_subtotal_usd: 10000,
    tax_usd: 0,
    reference_total_usd: 10000,
    line_items: [{ sku: 'LRFLC2716S', name: 'LG 27 Cu. Ft. Refrigerator', qty: 10, unit_msrp_usd: 2000 }],
    accessories: [{ name: 'Braided Water Line', qty: 10, price_label: '$0 / TBD (LG Sales Rep Quote Required)' }]
  };
  const partnerAccount = {
    company_name: 'Pacific Crest Contract Supply',
    reference_discount_band: 'Distributor Net (14-18%)',
    reference_discount_pct: 0.15
  };

  const internal = compileDistributorProposal({ project, revision, mode: 'internal_cost', markupPct: 20, partnerAccount });
  assert.match(internal.html, /INTERNAL COST VIEW/);
  assert.match(internal.plainText, /15% off list/);

  const client = compileDistributorProposal({ project, revision, mode: 'client_proposal', markupPct: 20, partnerAccount });
  // Zero leakage check on BOTH HTML and Plain Text
  for (const out of [client.html, client.plainText]) {
    assert.match(out, /Pacific Crest Contract Supply/);
    assert.match(out, /Bayfront GC Jobsite/);
    assert.match(out, /12,000\.00/);
    assert.equal(/INTERNAL COST|LG Net|LG List|Reference Budget|15% off|Distributor Net/i.test(out), false);
    assert.equal(/display\s*:\s*none/i.test(out), false);
  }

  const binder = buildSubmittalBinderHtml({
    project,
    audit: {
      overall_readiness_pct: 50,
      missing_count: 1,
      items: [{ sku: 'LRFLC2716S', name: 'LG Fridge', qty: 10, checks: [{ label: 'BABA', attached: false, status: 'Missing → LG Rep Verification Required', detail: 'Verify with LG Sales Rep' }] }]
    },
    partnerAccount
  });
  assert.match(binder, /SUBMITTAL GAP AUDIT BINDER/);
  assert.match(binder, /Missing → LG Rep Verification Required/);

  // Reconcile line-item extended totals to exact Proposal Subtotal when confirmed_total_usd differs from reference
  const confDistProj = {
    ...project,
    project_name: 'Irvine Spectrum Model Suite & Rollout'
  };
  const confDistRev = {
    delivery_tier: 'standard',
    reference_subtotal_usd: 151449.00,
    confirmed_total_usd: 140847.57,
    tax_usd: 0,
    line_items: [
      { sku: 'LRFLC2716S', name: '27 Cu. Ft. Smart Fridge', qty: 30, unit_msrp_usd: 3199 },
      { sku: 'LSIL6336F', name: '30" Smart Induction Range', qty: 30, unit_msrp_usd: 2399 }
    ],
    accessories: []
  };
  const reconciled = compileDistributorProposal({ project: confDistProj, revision: confDistRev, mode: 'client_proposal', markupPct: 12, partnerAccount });
  const extMatches = [...reconciled.html.matchAll(/font-weight:700;">\$([0-9,]+\.\d{2})<\/td><\/tr>/g)].map((m) => Number(m[1].replace(/,/g, '')));
  const sumLines = Math.round(extMatches.reduce((a, b) => a + b, 0) * 100) / 100;
  assert.equal(sumLines, 157749.28);
  assert.equal(reconciled.clientTotalUsd, 157749.28);
});

test('Phase 1: Partner Shell uses transport adapter (zero raw fetch), forwards workspace_context, and preserves ADVISORY', async () => {
  const [shellSrc, cssSrc, catSrc, studioAppSrc] = await Promise.all([
    readFile(new URL('../public/uc7-partner-shell.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-core.css', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-a2ui-catalog.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-app.mjs', import.meta.url), 'utf8')
  ]);
  assert.equal(/\bfetch\s*\(/.test(shellSrc), false, 'uc7-partner-shell.mjs must never call raw fetch()');
  assert.match(cssSrc, /#view-uc7 \.uc7-partner-header[\s\S]*max-height:\s*80px/);
  assert.match(cssSrc, /#view-uc7 \.uc7-canvas-stage\[hidden\]/);
  assert.match(cssSrc, /#view-uc7 \.uc7-stream-banner\[hidden\]/);
  assert.match(cssSrc, /#view-uc7 \.uc7-ph-btn\.is-accent:hover:not\(:disabled\)[\s\S]*color:\s*#FFFFFF/);
  assert.match(catSrc, /\.day\.selected:hover:not\(:disabled\)[\s\S]*color:\s*#FFFFFF/);
  assert.match(cssSrc, /@media \(max-width:\s*1360px\)[\s\S]*#view-uc7\.is-inspector-open \.uc7-inspector-drawer[\s\S]*position:\s*absolute/);
  assert.match(shellSrc, /Demo Rep Review \(Simulator\)/);
  assert.match(shellSrc, /Sales Rep Requests/);
  assert.match(shellSrc, /uc7-pp-loading-overlay/);
  assert.match(shellSrc, /withLoading/);
  assert.match(studioAppSrc, /dom\.chatInput\.value\.trim\(\) === String\(message\)\.trim\(\)[\s\S]*dom\.chatInput\.value = ''/);

  // Zero developer jargon & zero raw BSR strings allowed in user-facing Partner Shell copy
  assert.equal(/skulytics\.db|partner_ops\.db|\bSQLite\b|gpt-5\.4-mini|Decision-1|\bBSR:|Pending BSR|Submit BSR|Demo BSR/i.test(shellSrc), false, 'partner-shell must not expose dev jargon or BSR acronym');
  assert.equal(/\bSQLite\b|Decision-1/i.test(catSrc), false, 'catalog UI must not expose SQLite or Decision-1');

  // Verify formatUserFacingSource maps internal backend data_source strings cleanly
  installMinimalDomShim();
  const { formatUserFacingSource } = await import('../public/uc7-a2ui-demo.mjs');
  assert.equal(formatUserFacingSource('SQLite LG Master · gpt-5.4-mini'), 'LG Commercial Catalog');
  assert.equal(formatUserFacingSource('SQLite Competitor Ref + LG Master'), 'LG Spec & Crosswalk');
  assert.equal(formatUserFacingSource('Live Skulytics API (Cached to SQLite)'), 'LG Verified Catalog (Live)');
  assert.equal(formatUserFacingSource('B2B Domain Advisory · gpt-5.4-mini', { isPreserve: true }), 'LG B2B Advisory');

  const turnedPayloads = [];
  const liveClient = createUc7LiveClient({
    apiBaseUrl: 'https://api.example.org',
    getIdToken: async () => 'tok',
    fetchImpl: async (_url, init) => {
      turnedPayloads.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ session_id: 's1', reply: 'ok', a2ui_messages: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });
  await liveClient.sendTurn({
    message: 'Check submittals',
    workspaceContext: { active_tab: 'submittals', active_project_id: 'PRJ-1', quote_revision_id: 'REV-1', portal_role: 'buyer' }
  });
  assert.deepEqual(turnedPayloads[0].workspace_context, {
    active_tab: 'submittals',
    active_project_id: 'PRJ-1',
    quote_revision_id: 'REV-1',
    portal_role: 'buyer'
  });

  // Verify PartnerShell preserves static tab on ADVISORY (isPreserve=true) and auto-switches on A2UI turn
  const fakeHeader = { hidden: true, innerHTML: '', querySelector: () => null, querySelectorAll: () => [], replaceChildren: () => {} };
  const fakePane = { hidden: true, innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  const fakeCanvas = { hidden: false };
  const fakeBanner = { hidden: false };
  const fakeTransport = {
    kind: 'firebase',
    async request(_m, path) {
      if (path === '/me') return { portalRole: 'buyer', partnerAccount: { company_name: 'Demo Co' }, availablePersonas: [], counts: { openRequests: 0 } };
      if (path === '/projects') return { projects: [{ project_id: 'PRJ-1', project_name: 'Proj', status: 'DRAFT', active_revision: { quote_revision_id: 'REV-1', line_items: [] } }] };
      if (path === '/requests') return { requests: [] };
      if (path === '/projects/PRJ-1') return { project_id: 'PRJ-1', project_name: 'Proj', status: 'DRAFT', active_revision: { quote_revision_id: 'REV-1', line_items: [] } };
      return {};
    }
  };
  let tier1Stub = null;
  const shell = createUc7PartnerShell({
    headerEl: fakeHeader,
    paneEl: fakePane,
    canvasStageEl: fakeCanvas,
    streamBannerEl: fakeBanner,
    transport: fakeTransport,
    portalRole: 'buyer',
    getTier1PromoteIntent: () => tier1Stub
  });
  await shell.activate();
  assert.equal(shell.getActiveTab(), 'my_desk');
  assert.equal(fakePane.hidden, false);
  assert.equal(fakeCanvas.hidden, true);
  assert.equal(fakeBanner.hidden, true);

  shell.onA2uiTurnResult({ isPreserve: true });
  assert.equal(shell.getActiveTab(), 'my_desk');
  assert.equal(fakePane.hidden, false);
  assert.equal(fakeBanner.hidden, true);

  shell.onA2uiTurnResult({ isPreserve: false });
  assert.equal(shell.getActiveTab(), 'a2ui_canvas');
  assert.equal(fakePane.hidden, true);
  assert.equal(fakeCanvas.hidden, false);
  assert.equal(fakeBanner.hidden, false);

  // When already on a2ui_canvas and Tier 1 SKUs arrive mid-stream, Save Tier 1 button must appear immediately
  tier1Stub = { selected_skus: [{ sku: 'LRFLC2706S', qty: 10 }, { sku: 'LRFLC2716S', qty: 10 }] };
  shell.onA2uiTurnResult({ isPreserve: false });
  assert.match(fakeHeader.innerHTML, /Save Tier 1 \(2 SKUs\) → Project/);

  shell.deactivate();
  assert.equal(fakeBanner.hidden, false);
});

test('UC7 Concierge & OOS surfaces dynamically bind counts in Preset & Live modes with zero stale 332/195 literals', async () => {
  const { buildUc7ConciergeSurface, buildUc7OutOfScopeSurface } = await import('../public/uc7-a2ui-presets.mjs');
  const presetJson = JSON.stringify(buildUc7ConciergeSurface());
  assert.doesNotMatch(presetJson, /332 SKUs|332 LG|195 SKUs|195 Comp|261 Active/);
  assert.match(presetJson, /Offline Preview/);
  assert.match(presetJson, /Curated Offline Preview/);
  assert.doesNotMatch(presetJson, /17 verified Heat Pump & Ventless/i);
  assert.match(presetJson, /3 verified Heat Pump & Ventless/);

  const oosJson = JSON.stringify(buildUc7OutOfScopeSurface('Commercial TV'));
  assert.doesNotMatch(oosJson, /195 Refs|7 Brands/);

  const liveSurface = buildUc7ConciergeSurface(undefined, {
    mode: 'live',
    lg_products: 444,
    lg_active: 359,
    competitor_refs: 781,
    competitor_brands: 14,
    by_category: { Cooking: 88, 'Washers & Dryers': 102, Refrigeration: 56, Dishwashers: 28 },
    ventless_count: 19,
    induction_count: 12,
    quiet_42_count: 8
  });
  const liveJson = JSON.stringify(liveSurface);
  assert.match(liveJson, /444 LG · 781 Comp SKUs/);
  assert.match(liveJson, /14 Brands/);
  assert.match(liveJson, /359 Active/);
  assert.match(liveJson, /19 verified Heat Pump & Ventless/);
});

test('UC7 studio-app pure ESM direct import & Progressive Replay scheduler wave dispatch and abort cancellation', async () => {
  installMinimalDomShim();
  const { createProgressiveReplayScheduler, mountUc7Studio } = await import('../public/uc7-studio-app.mjs');
  assert.equal(typeof mountUc7Studio, 'function');

  const engine = createUc7LocalEngine();
  const res = engine.handlePrompt(UC7_PRESET_PROMPTS[0].prompt);

  // 1) Multi-wave replay dispatches progressively
  const scheduler = createProgressiveReplayScheduler({ intervalMs: 5, prefersReducedMotion: false });
  const dispatched = [];
  await scheduler.replayWaves(res.a2ui_messages, {
    onWave: (waveMsgs, idx, total) => dispatched.push({ count: waveMsgs.length, idx, total }),
  });
  assert.ok(dispatched.length >= 3, `expected >= 3 replayed waves, got ${dispatched.length}`);
  assert.equal(dispatched[dispatched.length - 1].idx, dispatched[dispatched.length - 1].total - 1);

  // 2) AbortController stops remaining waves immediately
  const abortCtrl = new AbortController();
  const abortedDispatches = [];
  await scheduler.replayWaves(res.a2ui_messages, {
    signal: abortCtrl.signal,
    onWave: (waveMsgs, idx) => {
      abortedDispatches.push({ count: waveMsgs.length, idx });
      if (idx === 0) abortCtrl.abort();
    },
  });
  assert.equal(abortedDispatches.length, 1);

  // 3) cancelAll clears pending replay timers and settles cleanly
  const pendingPromise = scheduler.replayWaves(res.a2ui_messages, {
    onWave: () => {},
  });
  scheduler.cancelAll();
  const cancelRes = await pendingPromise;
  assert.equal(cancelRes.cancelled, true);
});

test('UC7 stream delimiter stripping, 0ms shimmer overlay CSS/DOM, and Salesforce top-offset calculation', async () => {
  installMinimalDomShim();
  const { stripInternalStreamMarkers } = await import('../public/uc7-studio-app.mjs');
  const [studioAppSrc, coreCss, sfHostCss, sfPageSrc] = await Promise.all([
    readFile(new URL('../public/uc7-studio-app.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc7-studio-core.css', import.meta.url), 'utf8'),
    readFile(new URL('../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/uc7-sf-host.css', import.meta.url), 'utf8'),
    readFile(new URL('../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/pages/Uc7StudioPage.tsx', import.meta.url), 'utf8'),
  ]);

  assert.equal(
    stripInternalStreamMarkers('See spec sheet in the entry.A2UI_PATCH---\n{"subtitle":"ok"}'),
    'See spec sheet in the entry.'
  );
  assert.equal(stripInternalStreamMarkers('Partial chunk.A2UI_PAT'), 'Partial chunk.');
  assert.equal(stripInternalStreamMarkers('Normal text with $1,049 USD.'), 'Normal text with $1,049 USD.');

  assert.match(studioAppSrc, /id="uc7-shimmerOverlay"/);
  assert.match(studioAppSrc, /showThinkingBubble/);
  assert.match(studioAppSrc, /\[fftv\] first interactive UI in/);
  assert.match(coreCss, /#view-uc7 \.uc7-shimmer-overlay\s*\{/);
  assert.match(coreCss, /@keyframes uc7Shimmer/);
  assert.match(sfHostCss, /--uc7-top-offset,\s*38px/);
  assert.match(sfPageSrc, /getBoundingClientRect\(\)\.top/);
  assert.match(sfPageSrc, /--uc7-top-offset/);
  assert.match(sfPageSrc, /MutationObserver/);
  assert.match(sfPageSrc, /SFDC_ENV/);
});

test('UC7 custom LgNumericSlider supports bidirectional numeric key-in, max-cap errors, and slim Salesforce layout', async () => {
  installMinimalDomShim();
  const [{ lgB2bCatalog, validateSliderNumericInput }, appLayoutSrc] = await Promise.all([
    import('../public/uc7-a2ui-catalog.mjs'),
    readFile(new URL('../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/appLayout.tsx', import.meta.url), 'utf8'),
  ]);

  const sliderDef = lgB2bCatalog.components.get('Slider');
  assert.equal(sliderDef.tagName, 'lg-a2ui-slider');

  const ok = validateSliderNumericInput('60', 1, 100);
  assert.deepEqual(ok, { valid: true, value: 60, error: '' });

  const overCap = validateSliderNumericInput('150', 1, 100);
  assert.equal(overCap.valid, false);
  assert.equal(overCap.value, null);
  assert.match(overCap.error, /Exceeds max cap \(100\)/);

  const belowMin = validateSliderNumericInput('0', 1, 100);
  assert.equal(belowMin.valid, false);
  assert.match(belowMin.error, /Below minimum \(1\)/);

  const emptyVal = validateSliderNumericInput('  ', 1, 100);
  assert.equal(emptyVal.valid, false);

  assert.equal(/<nav\b|LG Commercial Partner Portal/.test(appLayoutSrc), false);
});

test('UC7 navigation history supports Back/Forward, branch truncation, deduplication, and hash parsing', async () => {
  installMinimalDomShim();
  const { createUc7NavigationHistory, parseUc7NavHash, formatUc7NavHash } = await import('../public/uc7-studio-app.mjs');

  assert.deepEqual(parseUc7NavHash('#uc7=tab=projects_bom&proj=PRJ-1&s=4'), {
    tab: 'projects_bom',
    projectId: 'PRJ-1',
    personaKey: '',
    seq: 4,
  });
  assert.equal(parseUc7NavHash('#view=view-home'), null);
  assert.equal(
    formatUc7NavHash({ tab: 'submittals', projectId: 'PRJ-9', seq: 2 }),
    '#uc7=tab=submittals&proj=PRJ-9&s=2'
  );

  const restored = [];
  const hist = createUc7NavigationHistory({
    useBrowserHistory: false,
    onRestore: (entry) => restored.push(entry),
  });

  hist.replace({ tab: 'a2ui_canvas', label: 'Concierge', signature: 'concierge|1', surfaceSnapshot: { step: 1 } });
  assert.equal(hist.canGoBack(), false);
  assert.equal(hist.canGoForward(), false);

  // Deduplicates identical signature pushes
  hist.push({ tab: 'a2ui_canvas', label: 'Concierge', signature: 'concierge|1', surfaceSnapshot: { step: 1 } });
  assert.equal(hist.getEntries().length, 1);

  hist.push({ tab: 'a2ui_canvas', label: 'RFP VE', signature: 'rfp|2', surfaceSnapshot: { step: 2 } });
  hist.push({ tab: 'projects_bom', projectId: 'PRJ-1', label: 'Projects & BOM · PRJ-1', signature: 'projects_bom|PRJ-1|' });
  assert.equal(hist.canGoBack(), true);
  assert.equal(hist.getBackLabel(), 'RFP VE');

  assert.equal(hist.back(), true);
  assert.equal(restored.at(-1).label, 'RFP VE');
  assert.equal(hist.canGoForward(), true);
  assert.equal(hist.getForwardLabel(), 'Projects & BOM · PRJ-1');

  // Pushing a new branch after Back truncates stale Forward entries
  hist.push({ tab: 'a2ui_canvas', label: 'Suite Elevation', signature: 'elev|3', surfaceSnapshot: { step: 3 } });
  assert.equal(hist.canGoForward(), false);
  assert.equal(hist.getEntries().length, 3);

  assert.equal(hist.back(), true);
  assert.equal(hist.forward(), true);
  assert.equal(restored.at(-1).label, 'Suite Elevation');

  // Browser popstate integration test with fake window/history
  const listeners = new Map();
  const fakeHistory = {
    state: null,
    calls: [],
    replaceState(st, _t, url) {
      this.state = st;
      this.calls.push({ op: 'replace', st, url });
    },
    pushState(st, _t, url) {
      this.state = st;
      this.calls.push({ op: 'push', st, url });
    },
    back() {
      this.calls.push({ op: 'back' });
    },
    forward() {
      this.calls.push({ op: 'forward' });
    },
  };
  const fakeWin = {
    history: fakeHistory,
    location: { pathname: '/app', search: '', hash: '' },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
  };

  const popRestored = [];
  const browserHist = createUc7NavigationHistory({
    useBrowserHistory: true,
    win: fakeWin,
    onRestore: (entry) => popRestored.push(entry.label),
  });
  const e1 = browserHist.replace({ tab: 'my_desk', label: 'My Desk', signature: 'my_desk||' });
  const e2 = browserHist.push({ tab: 'a2ui_canvas', label: 'Pareto Map', signature: 'pareto|1' });
  assert.equal(fakeHistory.calls.length, 2);
  assert.equal(fakeHistory.calls[0].op, 'replace');
  assert.equal(fakeHistory.calls[1].op, 'push');
  assert.match(fakeHistory.calls[1].url, /^\/app#uc7=/);

  const popHandler = listeners.get('popstate');
  assert.equal(typeof popHandler, 'function');
  popHandler({ state: { __uc7Nav: { instanceId: browserHist.instanceId, seq: e1.seq } } });
  assert.equal(popRestored.at(-1), 'My Desk');
  assert.equal(browserHist.canGoForward(), true);

  popHandler({ state: { __uc7Nav: { instanceId: browserHist.instanceId, seq: e2.seq } } });
  assert.equal(popRestored.at(-1), 'Pareto Map');

  browserHist.destroy();
  assert.equal(listeners.size, 0);
});

test('UC7_COPILOT_UI_CONFIG.promptGroups yields strictly sequential 1..14 preset labels with no duplicates or gaps', () => {
  const orderedIndices = UC7_COPILOT_UI_CONFIG.promptGroups.flatMap((g) => g.indices);
  assert.equal(orderedIndices.length, UC7_PRESET_PROMPTS.length);
  assert.equal(new Set(orderedIndices).size, UC7_PRESET_PROMPTS.length);

  orderedIndices.forEach((idx, pos) => {
    const preset = UC7_PRESET_PROMPTS[idx];
    assert.ok(preset, `Missing preset at index ${idx}`);
    const match = String(preset.label || '').match(/^(\d+)\.\s+(.+)$/);
    assert.ok(match, `Preset label "${preset.label}" must start with "<num>. "`);
    assert.equal(Number(match[1]), pos + 1, `Expected sequence #${pos + 1} for id="${preset.id}", got "${preset.label}"`);
  });
});
