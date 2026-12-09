# UC7 LG North America B2B A2UI Studio — Session Handoff (2026-12-08)

> **Purpose**: Complete technical handoff for the next fresh Antigravity session to:
> 1. Upgrade `server/uc7_a2ui.py` & `scripts/sync_skulytics_sqlite.py` to **Cache-First + Cumulative Write-Through SQLite Persistence** (keeping retention lifecycle logic intact, defaulting auto-expiration off for cumulative dataset growth).
> 2. Ingest the OCI Skulytics multi-round dataset expansion report (`uc7_dataset_manifest.json`).
> 3. Realign webapp sample prompts, Concierge tiles, and `Local Preset` dataset (`public/uc7-a2ui-presets.mjs`, `public/uc7-a2ui-demo.mjs`) so every scenario produces rich, zero-gap verified outputs in both Local Preset and Live OCI FastAPI modes.

---

## 1. Live Deployment & Environment Snapshot

- **Workspace**: `c:\Users\Peter.Kim\lg-demo-web`
- **Firebase Hosting Target**: `peter-demo-web` (`peter-demo-3a387`)
  - **Deploy Command**: `firebase deploy --only hosting:peter-demo-web --non-interactive` *(NEVER touch `voice-poc`)*
  - **Live URL**: `https://peter-demo-3a387.web.app` (HTTP 200 verified across `/`, `/uc7-a2ui.css`, `/uc7-a2ui-catalog.mjs`, `/uc7-a2ui-demo.mjs`, `/uc7-a2ui-presets.mjs`, `/uc7-a2ui-export.mjs`, `/vendor/a2ui-v1.mjs`)
- **OCI Backend Live URL**: `https://api.peter-n8n.duckdns.org`
  - Endpoints: `GET /uc7/a2ui/health`, `GET /uc7/a2ui/catalog`, `POST /uc7/a2ui/turn`, `DELETE /uc7/a2ui/sessions/{session_id}`
  - Verified live state as of `2026-12-08`:
    - `protocol`: `"a2ui-1.0"`
    - `catalogId`: `"https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json"`
    - `basicCatalogId`: `"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"`
    - `counts`: `{"lg_products": 40, "competitor_refs": 4}`
    - Live `gpt-6-luna` SSE (`/uc7/a2ui/turn`, `reasoning_effort="low"`, `stream=true`): HTTP 200, `event: stream_block` **5x**, `data_source: "SQLite LG Master · gpt-6-luna"`, `UC7 LLM output rejected`: **0**

---

## 2. Architecture & Key Files Completed This Session

### Frontend (`public/` & `scripts/`)
- `scripts/build-a2ui-vendor.mjs` -> `public/vendor/a2ui-v1.mjs`
  - Self-hosted `@a2ui/web_core` + `@a2ui/lit` + `lit` (`litHtml`, `litCss`) + `zod` (`z`) bundle.
- `public/uc7-a2ui-catalog.mjs`
  - Defines official A2UI v1.0 extended catalog `UC7_B2B_CATALOG_ID = 'https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json'` via `basicCatalog.copyWith(...)`.
  - 7 custom Lit components: `SectionHeader`, `KpiStrip`, `SpecTable`, `BadgeGroup`, `ProductCard`, `ComparisonMatrix`, `InteractivePromptGrid`.
  - Overrides `DateTimeInput` with `LgEnglishDateTimeInput` (`lg-a2ui-datetime-input`) so Windows/Korean Chrome OS locale never displays `연도-월-일` or Korean calendar popups (`YYYY-MM-DD`, `January–December`, `Su–Sa`, `Today`/`Clear`).
  - `LgProductCard` (`.thumb`) and `LgComparisonMatrix` (`.m-thumb`) dispatch bubbling composed `uc7-image-zoom` events on click / `Enter` / `Space`.
- `public/index.html` (`<section id="view-uc7" lang="en-US">`)
  - Loads `Material Symbols Outlined`, `Inter`, `JetBrains Mono`.
  - Foldable `#uc7-adminBar` / `#uc7-adminFoldBtn` / `#uc7-adminUnfoldBtn`, `#uc7-reasoningSelect` (`minimal` / `low` / `medium`), minimal `#uc7-streamBanner` with dynamic `#uc7-turnTypeBadge`, `#uc7-streamSkeleton` shimmer, bottom-right export icons (`#uc7-copyEmailBtn`, `#uc7-exportHtmlBtn`), right-docked `#uc7-inspectorDrawer`, and 50% viewport `#uc7-imageModal` lightbox.
- `public/uc7-a2ui.css`
  - Fully isolated under `#view-uc7` and `body.uc7-active`. Light Swiss/Stripe aesthetic, animations, stretched row cards, `#uc7-imageModal` (`width: 50vw`, `height: 50vh`, `cursor: zoom-in`).
- `public/uc7-a2ui-demo.mjs`
  - Boots into non-linear `buildUc7ConciergeSurface()`.
  - Connects `MessageProcessor([lgB2bCatalog, basicCatalog], ..., STRICT_VALIDATION)`.
  - Handles `uc7-custom-action`, `stream_block` SSE live events, `reasoning_effort`, foldable admin bar (`localStorage['uc7-admin-folded']`), and `#uc7-imageModal` (`uc7-image-zoom` + Shadow DOM `a2ui-basic-image` click).
- `public/uc7-a2ui-presets.mjs` & `public/uc7-a2ui-export.mjs`
  - Custom-catalog builders (`Concierge`, `Discovery`, `ProductDetail`, `Compare`, `Quote`, `Booking` with clean confirmation receipt) + Gmail/Outlook-safe HTML table exporter.

### Backend (`server/` & `scripts/`)
- `server/uc7_a2ui.py`
  - Supports `LG_B2B_CATALOG_ID` + all 7 custom components + `validate_a2ui_v1_messages` + `is_rich_llm_surface` + `_ensure_root_component`.
  - `_LLM_NDJSON_INSTRUCTIONS` for live single-line NDJSON + `_NdjsonBlockAccumulator._scan_balanced_objects` fallback so multi-line/monolithic JSON still streams `event: stream_block` live.
  - `Uc7TurnRequest.reasoning_effort` (default `"low"`) with HTTP 400 retry fallback without `"reasoning"`.
  - Currently `fetch_competitor_ephemeral()` does NOT write live Skulytics hits back to SQLite (line ~923: "Never writes to SQLite").
- `scripts/sync_skulytics_sqlite.py`
  - SQLite schema tables: `lg_products`, `lg_product_filters`, `lg_product_specs`, `lg_product_details`, `lg_rebates`, `competitor_refs`, `uc7_ephemeral_kv`, `sync_meta`.
  - Currently seeds 12 built-in LG models and 4 competitor refs (`GNE27JYMFS`, `RF29BB8600QL`, `WRS325SDHZ`, `SHP78CM5N`), and syncs live via `sync_live_from_skulytics`.

### Verified Passing Test Suites (Baseline)
- `node --test tests/uc7-a2ui-demo.test.mjs tests/uc6-browser-admin.test.mjs tests/uc3-tavus-avatar.test.mjs tests/agent-playground.test.mjs tests/agent-playground-cache.test.mjs` → **106/106 passed**
- `python -m pytest tests/test_uc7_a2ui.py tests/test_liam_calls_tavus.py -v` → **15/15 passed**
- OCI Pytest (`test_uc7_a2ui.py` + `test_browser_admin_uc6_routes.py`) → **83 passed**

---

## 3. Critical Guardrails (DO NOT BREAK)

1. **NEVER modify `public/style.css` or UC1–6.** `tests/uc6-browser-admin.test.mjs` asserts every selector after `#view-uc6 {` starts with `#view-uc6`.
2. **Keep UC7 100% English + USD.** All UI labels, `<section id="view-uc7" lang="en-US">`, calendar popover, prompts, and sample values stay English.
3. **Preserve A2UI v1.0 `STRICT_VALIDATION`.** Every builder in `uc7-a2ui-presets.mjs` and `server/uc7_a2ui.py` must validate against `[lgB2bCatalog, basicCatalog]` with zero errors.
4. **Preserve OCI test compatibility & 3-way sync.** Never commit `.secrets/` or API keys; keep `shared/A2UI/uc7_a2ui.py` ↔ `fastapi/app/uc7/uc7_a2ui.py` ↔ `.team-runs/ps-runtime-optimization-20261102/fastapi/app/uc7/uc7_a2ui.py` aligned.
5. **Cumulative SQLite safety.** NEVER `DELETE` or truncate existing `lg_products` / `competitor_refs` during live sync or runtime write-through. Always use idempotent `UPSERT` (`ON CONFLICT(sku) DO UPDATE`).

---

## 4. Next-Session Implementation Blueprint

### Phase A — Cache-First + Cumulative Write-Through SQLite Persistence (`server/uc7_a2ui.py` & `scripts/sync_skulytics_sqlite.py`)
1. **Cache-First Lookup Order**:
   - In `_prepare_nl_context` and `CatalogRepository`: ALWAYS query SQLite (`lg_products`, `competitor_refs`, FTS5) first.
   - Check cache freshness via a helper, honoring `cfg["dataRetentionTtlSeconds"]` **only when `> 0`**. When `dataRetentionTtlSeconds == 0` (the new default), cached records NEVER auto-expire (retention lifecycle preserved in code, expiration disabled for cumulative accumulation).
2. **Write-Through Accumulation on Live Skulytics Hits**:
   - Upgrade `fetch_competitor_ephemeral` (keep legacy alias if imported/tested!) into `fetch_skulytics_sku_and_cache(sku, cfg, target="auto", persist=True)`:
     - Checks SQLite first (`get_competitor_ref(sku)` or `get_lg_by_sku(sku)` depending on brand/target).
     - Only hits live Skulytics API (`/v3/e-commerce/product`, `/v3/e-commerce/product/price`, `/v3/e-commerce/product/specs`, plus `/status` + `/detail` when LG brand) on SQLite cache miss (or TTL expired when `dataRetentionTtlSeconds > 0`).
     - When `cfg["skulytics"]["persistLiveLookups"]` is `True` (default `True`), immediately upserts the normalized record into `competitor_refs` (or `lg_products` if LG brand) + stamps `synced_at` & updates `sync_meta`. Report `"data_source": "Live Skulytics API (Cached to SQLite)"` on first miss, and `"SQLite Competitor Ref + LG Master"` (0 external API calls!) on the very next query.
     - Note: Check existing test `test_allow_live_skulytics_guard_blocks_and_ephemeral_lookup` in `tests/test_uc7_a2ui.py`! Adjust cleanly or add `persistLiveLookups: false` toggle in config so existing test assertions can test BOTH `persist=False` (ephemeral compatibility) AND `persist=True` (write-through cache hit on 2nd call with 0 HTTP requests)!
3. **Retention Lifecycle Configuration**:
   - Add config keys in `load_uc7_config`:
     - `dataRetentionTtlSeconds`: default `0` (`0` = cumulative permanent retention / auto-purge disabled; `> 0` re-enables age check/prune cleanly).
     - `persistLiveLookups`: default `True`.
   - Never delete the retention/cleanup helper itself—keep it controllable by config/env (`UC7_DATA_RETENTION_TTL_SECONDS`).

### Phase B — Consuming OCI's Iterative Multi-Round Skulytics Dataset Expansion Report
Run the OCI `agy` prompt (Section 5 below) first so OCI executes **up to 10 adaptive discovery rounds** against live Skulytics v3, fills LG & multi-brand competitor SKUs into SQLite, verifies concrete multi-criteria queries, and outputs `shared/A2UI/uc7_dataset_manifest.json`.

### Phase C — Rebuilding UI Presets, Concierge Tiles & Built-in Catalog (`public/uc7-a2ui-presets.mjs`, `tests/`)
1. Sync the newly verified LG + competitor SKUs (or top representative subset + exact real USD/spec metrics from OCI's manifest) into `UC7_NA_LG_CATALOG` and `UC7_COMPETITOR_REFS` so `Local Preset` mode mirrors live OCI richness with zero gaps.
2. Redesign **all starter prompts (`UC7_PRESET_PROMPTS`)** and **`buildUc7ConciergeSurface()` `InteractivePromptGrid` tiles** strictly around verified non-empty dataset cases from OCI's manifest (for example: exact-hit ADA / Quiet Dishwashers, 36" Counter-Depth & Zero-Clearance Fridges, Multi-Brand Competitor Crosswalk for GE / Samsung / Whirlpool / Bosch / Frigidaire, Commercial Kitchen Suite Quote Simulation, Energy Star Laundry Pairings), ensuring **0 "no exact match" dead-end cards** unless intentionally demonstrating an explicit gap-analysis scenario.
3. Update `tests/uc7-a2ui-demo.test.mjs` and `tests/test_uc7_a2ui.py` (covering write-through cache, 2nd-call 0-HTTP cache hit, retention TTL `0` vs `>0`, all rebuilt presets under `STRICT_VALIDATION`), deploy via `firebase deploy --only hosting:peter-demo-web --non-interactive`, verify HTTP 200, and provide OCI sync prompt.

---

## 5. OCI `agy` Prompt — Multi-Round Adaptive Skulytics Expansion (Max 10 Rounds)

Run this prompt on OCI `agy` **before or right alongside** starting Phase A/C in the next session:

```text
현재 운영 SQLite DB(/data/uc7-a2ui/skulytics.db)의 LG 모델 수(40건)와 타사 경쟁 모델 수(4건)를 대폭 확충하고,
확보된 실데이터를 기반으로 웹앱 데모 케이스용 매니페스트를 추출하려 한다.
단순 1회성 호출이 아니라 **이전 Round(N)의 조회·적재 결과를 분석해 부족한 조건을 도출하고 Round(N+1) 쿼리를 설계하는 반복적·적응형 루프(최대 10 Rounds)**로 작업하라.

[핵심 안전 규칙]
- 기존 DB 데이터를 절대 초기화(DROP/TRUNCATE/DELETE)하지 마라. 반드시 SKU 기준 UPSERT 누적 적재만 수행하라.
- Skulytics API Rate Limit / Quota 보호를 위해 라운드별 호출 수, 누적 총 API 호출 수, HTTP 에러(429/403 등) 발생 시 즉시 중단 및 부분 저장 로직을 지켜라.
- `.secrets` 나 API 키 원문은 출력·커밋하지 마라.

[실행 계획 — Max 10 Iterative Rounds]
- **Round 1 (현황 Audit & Gap 식별)**: `/data/uc7-a2ui/skulytics.db`의 카테고리별(`Refrigeration`, `Cooking`, `Washers & Dryers`, `Dishwashers`), ADA 여부, ENERGY STAR 여부, 소음(dBA), 너비(24"/30"/36"), 가격대 분포 및 `competitor_refs` 브랜드별 현황을 집계한다. 부족한 세그먼트(예: ADA 식기세척기/세탁기, Induction Range, 36" Built-In 냉장고, 타사 비교군)를 식별한다.
- **Round 2~5 (LG 카탈로그 페이지네이션 & Gap-Fill 적재)**:
  - Round N 결과를 바탕으로 누락/부족한 LG 모델(페이지 2+, Induction/Gas Range, ADA/저소음 42dBA 이하 Dishwasher, Heat Pump/WashTower, 36" Counter-Depth/Zero-Clearance Fridge 등)을 `/v3/e-commerce/product` + `price` + `specs` + `status` + `detail(assets, features, documents, rebates, relations)`로 추가 적재한다.
- **Round 6~9 (타사 경쟁 브랜드 대량 확충 → `competitor_refs` 누적)**:
  - Round N에서 확보된 LG 주력 카테고리/너비/가격대에 정확히 대칭되는 타사 모델(`GE`, `GE Profile`, `Samsung`, `Whirlpool`, `Bosch`, `Frigidaire`, `KitchenAid`)을 브랜드별·카테고리별 최소 3~5개 이상 조회해 `product` + `price` + `specs`를 `competitor_refs`에 누적 UPSERT한다. (이미 존재하는 SKU는 불필요한 재호출 스킵)
- **Round 10 (실제 E2E 케이스 검증 & Manifest 추출)**:
  - 확충된 SQLite DB를 대상으로 6~8가지 대표 B2B 시나리오(Clearance/Alcove Fit, ADA & Quiet Spec, Gallery/Rebate Inspector, Competitor Crosswalk 3~4개 브랜드, 20-unit USD Quote & Suite Pairing, Comparison Matrix)가 실제로 1건 이상 정확 매칭되고 빈 결과가 나오지 않는지 검증한다.
  - 검증된 DB 전체 통계(LG 총 건수, 카테고리별 분포, 타사 브랜드별 `competitor_refs` 건수, 실제 verified SKU 샘플 리스트, 각 시나리오별 권장 프롬프트 & 예상 매칭 SKU/가격/특징)를 `shared/A2UI/uc7_dataset_manifest.json` 파일로 저장하고, 요약 리포트를 보고하라.
```
