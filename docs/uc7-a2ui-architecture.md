# UC7 LG North America B2B A2UI v1.0 Studio — 시스템 아키텍처

> **기준 시점**: `2026-12-14` (Stage 0–2 전략적 보강 & OCI/Salesforce 실측 동기화 기준)  
> **기준 커밋 (`lg-demo-web` `main`)**: `1c80572` 이후 Stage 0–2 반영 (`replaced_sku` 딕셔너리 정규화, 럭셔리 RFP VE `STUDIO`/`SIGNATURE`+`0% SPA`, Good/Better/Best `subcategory` 일치, `--wave-b2-sync` 타겟 보강)  
> **Web Studio 호스팅**: Firebase Hosting `peter-demo-web` ([https://peter-demo-3a387.web.app](https://peter-demo-3a387.web.app))  
> **Salesforce 연동**: UI Bundle + Apex REST Proxy (`Uc7A2uiProxyRest` / Named Credential `UC7_OCI_FastAPI`)  
> **백엔드 API 엔드포인트**: OCI OpenResty(NPM) + Docker `fastapi-app` (Gunicorn 4-워커) — [https://api.peter-n8n.duckdns.org/uc7/a2ui/health](https://api.peter-n8n.duckdns.org/uc7/a2ui/health)

---

## 1. 아키텍처 개요 및 핵심 목표

**UC7 (LG North America B2B A2UI v1.0 Studio)** 는 북미 B2B 건축·리모델링·호스피탈리티·시니어하우징 바이어가 정형 카탈로그 칩을 외우지 않고도 **열린 자연어·설치 제약·타사 브랜드명으로 대화를 시작해 검증된 LG 가전 사양 및 USD B2B 견적·상담 예약까지 좁혀 나가는** Adaptive Generative UI 플랫폼입니다.

### 핵심 설계 철학 (Zero-Hallucination & Multi-Model Orchestration)
1. **실데이터 그라운딩 우선**: 모든 LG 모델·가격·설치 간극(`clearance_text`)·소음(`noise_dba`)·연료(`fuel_type`)·배기(`venting_type`)·경쟁사 스펙·2026 ThinQ 리베이트는 SQLite(`skulytics.db`) 및 Cache-First Skulytics v3 실측 데이터에서 조회됩니다.
2. **역할 분리형 운영 파이프라인 (`Decision-1` + `gpt-5.4-mini` 주력 / `gpt-6-luna` 폴백)**:
   - **`Decision-1` (Azure AI Foundry SystemOne)**: 6개 다지선다(`scope_status`, `ui_template`, `visual_widget`, `primary_category`, `needs_clarification`, `next_narrowing_axis`)를 calibrated confidence 확률과 함께 빠르게 판정합니다.
   - **`gpt-5.4-mini` (Azure OpenAI `/openai/v1/chat/completions`, `reasoning_effort="none"`)**: 현행 운영 `slotModel` 겸 `uiComposerModel`로 3가지 핵심 역할을 수행합니다.
     1. Strict JSON Schema 슬롯 추출(`call_slot_extractor_llm`): 비정형 제약·부정문·화제 전환·지역/MEP 컨텍스트 추출 및 **의미 슬롯의 단일 권위(Semantic Authority)** 담당.
     2. Pre-UI B2B 컨설팅/법규/MEP 자문 스트리밍(`stream_advisory_llm`): 기존 캔버스를 유지(`ui_action: "preserve"`)한 채 채팅 스트리밍(`chat_delta`)과 최대 3개 워크플로우 전환 브리지 칩 제공.
     3. 주력 GenUI 경로의 실시간 해설 스트리밍 및 A2UI 패치(`stream_commentary_llm`): SQLite 실데이터로 Phase 1 블루프린트를 단일 페인트 렌더링한 뒤 `chat_delta` 스트리밍 및 `updateComponents` 패치 적용.
   - **`gpt-6-luna` (Azure OpenAI Responses API)**: `decisionLlm` 미설정 환경 또는 비스트리밍 폴백 시 NDJSON 블록 스트리밍(`_NdjsonBlockAccumulator`)을 담당합니다.
3. **프로토콜 일관성 (A2UI v1.0 + Hybrid SSE)**: 프론트엔드(Lit 기반 Custom Catalog)와 백엔드 모두 단일 공식 스키마(`https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json`)로 `STRICT_VALIDATION`을 통과합니다.
4. **이중 실행 모드 & 멀티 채널 (Dual-Mode & Multi-Channel)**:
   - **Web Studio Live FastAPI 모드**: Firebase Google ID Token 인증 후 OCI FastAPI + Azure AI + SQLite 연동.
   - **Web Studio Local Preset 모드**: 로그인 없이 브라우저 내장 엔진([uc7-a2ui-presets.mjs](../public/uc7-a2ui-presets.mjs))으로 A2UI v1.0 시연 가능.
   - **Salesforce Embedded 모드**: Apex Named Credential(`X-UC7-Service-Key`) 프록시 또는 Direct SSE용 단기 HMAC-SHA256 서명 토큰(`uc7sf.*`)으로 OCI FastAPI 직접 스트리밍.

---

## 2. 배포, 인증 및 시스템 토폴로지

```mermaid
flowchart LR
    Buyer["B2B Buyer Browser (English / USD)"] --> FH["Firebase Hosting (peter-demo-web)"]
    FH --> UI["UC7 Web Studio SPA (index.html + uc7-a2ui-*.mjs)"]
    UI -- "Local Preset Mode" --> LocalEng["In-Browser Preset Engine (createUc7LocalEngine)"]
    UI -- "Google Sign-In" --> FAuth["Firebase Auth (ID Token)"]
    UI -- "Live Mode: Bearer Token + SSE" --> Proxy["OCI OpenResty HTTPS Reverse Proxy"]

    SF["Salesforce UI Bundle (uc7ApexProxy.ts)"] -- "Apex Proxy (Named Credential)" --> Apex["Uc7A2uiProxyRest.cls (X-UC7-Service-Key)"]
    Apex -- "Mint Token / Fallback Turn" --> Proxy
    SF -- "Direct SSE (uc7sf.* Stream Token)" --> Proxy

    Proxy --> FastAPI["OCI Docker fastapi-app (Gunicorn 4 Workers)"]
    FastAPI --> Router["UC7 Router (uc7_a2ui.py)"]

    Router -- "Tier 1a: 6-Question Triage" --> SysOne["Azure AI Foundry SystemOne (Decision-1)"]
    Router -- "Tier 1b / 3: Slots, Advisory & Commentary" --> Mini["Azure OpenAI v1 (gpt-5.4-mini, non-reasoning)"]
    Router -- "Tier 2: Grounding + FTS5 + SharedTTLStore" --> SQLite["SQLite WAL Master (/data/uc7-a2ui/skulytics.db)"]
    Router -- "Optional Write-Through Lookup" --> Skulytics["Skulytics v3 REST API"]
    Router -- "Fallback GenUI (NDJSON SSE)" --> Luna["Azure OpenAI Responses API (gpt-6-luna)"]
```

### API 엔드포인트 및 3중 인증 매트릭스

| 엔드포인트 | 인증 방식 (`verify_uc7_caller`) | 주요 역할 / 제약 |
|---|---|---|
| `GET /uc7/a2ui/health` | 공개 (인증 불필요) | 프로토콜·모델(`Decision-1`, `gpt-5.4-mini`, `gpt-6-luna`)·인증 설정·SQLite 건수 진단 |
| `GET /uc7/a2ui/catalog` | Firebase Bearer 또는 `X-UC7-Service-Key` | LG 마스터 카탈로그 조회 (`uc7sf.*` Stream Token은 `403` 차단) |
| `POST /uc7/a2ui/turn` | Firebase Bearer, `X-UC7-Service-Key`, 또는 `uc7sf.*` Stream Token | 자연어/UI 액션 턴 처리 (Hybrid SSE 또는 JSON) |
| `POST /uc7/a2ui/auth/stream-token` | `X-UC7-Service-Key` 전용 | Salesforce Direct SSE용 단기 HMAC-SHA256 토큰(`uc7sf.*`) 발급 (TTL 60~900s, Origin 허용 목록 및 분당 60회 Rate Limit) |
| `DELETE /uc7/a2ui/sessions/{session_id}` | 인증 호출자 | `uc7_ephemeral_kv` + 메모리 세션 상태 삭제 |

### 환경 격리 원칙

| 영역 | 운영 자산 | 격리 경계 |
|---|---|---|
| **호스팅 타겟** | `peter-demo-web` (`peter-demo-3a387.web.app`) + Salesforce UI Bundle | `voice-poc` 타겟 절대 미배포 |
| **CSS/HTML 스코프** | `#view-uc7`, `public/uc7-a2ui.css` | `public/style.css` 및 UC1–UC6 DOM·스타일 절대 미수정 |
| **시크릿** | OCI `/run/secrets/uc7/a2ui.json` (호스트 `/home/ubuntu/.secrets/uc7`) | `llm`, `decisionLlm`, `skulytics`, `serviceApiKey`, `streamTokenSecret`, `allowedStreamOrigins` 보관 — Git·번들 완전 분리 |
| **데이터 영속성** | `/data/uc7-a2ui/skulytics.db` (`lg_products=444`, `competitor_refs=781`) + `/data/uc7-a2ui/partner_ops.db` | 카탈로그 DB는 `DROP`/`TRUNCATE`/일괄 `DELETE` 금지, 누적 `UPSERT` 전용(`persistLiveLookups=true`, 기본 `dataRetentionTtlSeconds=0`); 파트너 운영 원장(`partner_ops.db`)은 물리 분리 |

---

## 3. 다단계 AI 오케스트레이션 및 턴 처리 파이프라인

`POST /uc7/a2ui/turn` 요청은 UI 액션 여부(`action != null`)에 따라 즉시 Fast-Path로 분기하거나, 자연어 3-Tier 파이프라인을 통해 환각 없이 A2UI 표면을 합성합니다.

```mermaid
sequenceDiagram
    autonumber
    participant Client as "Web / Salesforce Client"
    participant Router as "UC7 FastAPI Router (uc7_a2ui.py)"
    participant Tier0 as "Tier 0 Rule Parser (plan_search_query)"
    participant AI1 as "Tier 1 Parallel (Decision-1 + gpt-5.4-mini)"
    participant DB as "Tier 2 SQLite Repo (skulytics.db)"
    participant Comp as "Tier 3 Composer (Blueprint + gpt-5.4-mini / Luna)"

    Client->>Router: "POST /uc7/a2ui/turn (message or action, stream=true)"
    alt "UI Action Fast-Path (action != null)"
        Router->>DB: "_execute_action_fast_path (0 AI calls)"
        Router-->>Client: "SSE: status -> reply (fast_path=true) -> a2ui_message -> done"
    else "Natural Language Turn"
        Router->>Tier0: "Extract SKU tokens, dimensions, budget, units, negations (0ms)"
        Router->>DB: "get_facets(categories)"
        par "Parallel Inference (slot extractor skipped on explicit SKU / OOS)"
            Router->>AI1: "Decision-1 SystemOne (6 routing questions)"
            Router->>AI1: "gpt-5.4-mini (strict json_schema slot patch)"
        end
        Router->>Router: "_merge_session_slots (Semantic Authority)"
        Router->>DB: "search_lg_with_diagnostics (+ optional Skulytics write-through)"
        Router->>Router: "_decide_turn_mode + _resolve_ui_blueprint"

        alt "ADVISORY Mode (Pre-UI Law / Code / MEP)"
            Router->>Comp: "stream_advisory_llm (gpt-5.4-mini)"
            Comp-->>Client: "SSE: chat_delta (ui_action=preserve) -> reply (advisory_bridges<=3) -> done"
        else "Deterministic Fast-Return (OUT_OF_SCOPE / AMBIGUOUS / RELAXED_TRADEOFF / NARROW_WITH_PREVIEW / Verified Quote or Book)"
            Router-->>Client: "SSE: status -> reply (fast_path) -> a2ui_message -> done (0 composer LLM)"
        else "Primary Blueprint + Commentary Streaming (decisionLlm configured)"
            Router-->>Client: "SSE: stream_block + build_blueprint_surface (Phase 1 single-paint ground truth)"
            Router->>Comp: "stream_commentary_llm (gpt-5.4-mini)"
            Comp-->>Client: "SSE: chat_delta -> updateComponents patch -> reply -> done"
        else "Fallback GenUI (decisionLlm unset / non-blueprint)"
            Router->>Comp: "call_azure_responses_llm (gpt-6-luna NDJSON stream)"
            Comp-->>Client: "SSE: stream_progress / stream_block + a2ui_message -> reply -> done"
        end
    end
```

### 계층별 책임 요약
- **Tier 0 (`plan_search_query`, `0 ms`)**: LG/타사 SKU 정규식 추출, 다중 단위 폭(`in`/`ft`/`mm`/`cm`), `$2k` 및 총예산/단위수(`_parse_budget_usd`), 복수 서수(`_PLURAL_ORDINAL_RE`), 전역 부정어 가드(`_has_unnegated_pattern`), 멀티 브랜드 RFP 타겟(`_extract_multi_competitor_targets`), 유닛 믹스(`_extract_unit_mix_spec`) 추출.
- **Tier 1a (`call_decision_systemone`)**: `Decision-1` SystemOne API로 6개 다지선다(`scope_status`, `ui_template`, `visual_widget`, `primary_category`, `needs_clarification`, `next_narrowing_axis`)를 calibrated confidence와 함께 반환.
- **Tier 1b (`call_slot_extractor_llm`)**: `gpt-5.4-mini`가 부정문(`"banned gas lines"`), 화제 전환(`"forget ranges"`), 비정형 설치 제약(`"historic retrofit"`), 지역/MEP 컨텍스트를 엄격한 JSON Schema로 추출하며 **의미 슬롯의 유일한 권위(Semantic Authority)** 담당. *(명시적 SKU 또는 범위 외 키워드 감지 시 생략하여 지연 최소화.)*
- **Tier 2 (`CatalogRepository`)**:
  - 단일 카테고리 조회: 정형 컬럼 `WHERE` + FTS5 소프트 랭커(`_rank_by_fts`) + 최소 제약 위반 스코어링(`_score_relaxed_candidates`).
  - 다중 카테고리 스위트 조회: `_CATEGORY_SCOPED_FILTERS` 도메인 스코프 분리 기반 균형 검색.
  - 경쟁사 크로스워크 & RFP VE: SQLite `competitor_refs` 조회 및 서버 측 수치 델타 사전 계산(`_compute_competitor_delta`).
  - 온디맨드 보강: `allow_live_skulytics=true`이고 SQLite 미존재 시에만 Skulytics v3 API 호출 후 Write-Through 누적 저장.
- **Tier 3 (Surface Synthesis — 10대 블루프린트 & 11대 스테이지)**:
  - **10대 블루프린트 (`_BLUEPRINT_SURFACE_TYPES`)**: `PRODUCT_DISCOVERY`, `CROSSWALK_SPLIT`, `CLEARANCE_BLUEPRINT`, `COMPARISON_MATRIX`, `TCO_SIMULATOR`, `DEEP_INSPECTOR`, `UNIT_MIX_BOM`, `RFP_VE_BOARD`, `PARETO_EXPLORER`, `SUITE_ELEVATION`.
  - **11대 워크스페이스 스테이지 (`STAGE_SURFACE_TYPES`)**: `concierge`, `discover`, `clarify`, `narrow`, `tradeoff`, `out_of_scope`, `inspect`, `compare`, `quote`, `book`, `advisory`.
  - **Clean Single-Paint Hydration (`c42c190`)**: Phase 1A 중간 스캐폴드 플래시를 제거하고, SQLite 그라운딩이 완료된 Phase 1 블루프린트를 단일 페인트로 즉시 렌더링한 뒤 `gpt-5.4-mini` 코멘터리를 스트리밍 패치합니다.

---

## 4. A2UI v1.0, Hybrid SSE 및 Action Fast-Path 프로토콜

1. **A2UI v1.0 (`@a2ui/web_core` + `@a2ui/lit`)**:
   - 브라우저는 `public/vendor/a2ui-v1.mjs` 번들의 `MessageProcessor`와 `BasicCatalog`에 커스텀 B2B 카탈로그 `lgB2bCatalog`(`https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json`)를 병합 등록합니다.
   - 모든 서버/프론트엔드 메시지는 4가지 v1.0 Envelope 연산(`createSurface`, `updateDataModel`, `updateComponents`, `deleteSurface`)과 **35종 허용 컴포넌트**만 통과시키며, v0.8 레거시 키(`beginRendering`, `surfaceUpdate`, `dataModelUpdate`, `literalString`, `usageHint`)를 차단합니다.
     - **`BASIC_COMPONENT_NAMES` (18종)**: `Text`, `Image`, `Icon`, `Video`, `AudioPlayer`, `Row`, `Column`, `List`, `Card`, `Tabs`, `Modal`, `Divider`, `Button`, `TextField`, `CheckBox`, `ChoicePicker`, `Slider`, `DateTimeInput`
     - **`LG_CUSTOM_COMPONENT_NAMES` (17종)**: `SectionHeader`, `KpiStrip`, `SpecTable`, `BadgeGroup`, `ProductCard`, `ComparisonMatrix`, `InteractivePromptGrid`, `CrosswalkSplitCard`, `ClearanceFitDiagram`, `TcoBarChart`, `ComplianceCallout`, `UnitMixSuiteMatrix`, `RfpSubstitutionBoard`, `TradeoffParetoExplorer`, `SuiteElevationBoard`, `SubmittalReadinessBoard`, `BsrCollabRequestComposer`
2. **Hybrid SSE 이벤트 계약 (`POST /uc7/a2ui/turn`)**:
   - 주력 경로 이벤트: `status`, `stream_block`, `a2ui_message`, `chat_delta`, `reply`, `done` (`gpt-6-luna` 폴백 경로에서는 `stream_progress` 추가 방출).
   - `ADVISORY` 턴에서는 `ui_action: "preserve"`와 `advisory_bridges`(최대 3개, `preferred_template` 라우팅)를 반환해 기존 작업 캔버스를 보존합니다.
3. **Action Fast-Path (`_execute_action_fast_path`)**:
   - UI 인터랙션(`action != null`)은 AI 모델을 전혀 호출하지 않고 서버 결정론적 엔진과 SQLite만으로 즉시 처리합니다: `apply_filters`, `inspect_product`, `switch_color`, `select_product`, `recalculate_quote`, `compare_models`, `open_booking`, `submit_booking`, `update_suite_mix`, `swap_suite_slot`, `align_suite_finish`, `open_suite_elevation`, `open_suite_bom`, `open_bundle_booking`, `update_rfp_units`, `swap_rfp_row`, `toggle_rfp_lock`, `promote_rfp_to_suite`, `switch_pareto_axes`, `pin_pareto_sku`, `add_to_suite_bom`, 리셋.

---

## 5. 데이터 및 스토리지 아키텍처 (`skulytics.db`)

SQLite DB([sync_skulytics_sqlite.py](../scripts/sync_skulytics_sqlite.py))는 WAL 모드(`PRAGMA journal_mode=WAL`)로 동작하며 총 9개 테이블(FTS5 가상 테이블 1개 포함)로 구성됩니다.

| 테이블 | 역할 | 주요 컬럼 / 실측 현황 |
|---|---|---|
| `lg_products` | LG B2B 마스터 상품 (라이브 실측 **`444`건**, `CORE` `397` / `STUDIO` `18` / `SIGNATURE` `29`, `APPLIANCE` `382` + OEM `ACCESSORY` `62`) | `sku`, `brand_name`, `brand_tier`, `item_role`, `category`, `msrp_usd`, `map_usd`, `retail_low_usd`, `effective_price_usd`, `width_in`/`depth_in`/`height_in`, `door_open_*`, `clearance_text`, `energy_kwh_yr`, `shipping_weight_lbs`, `cubic_feet`, `energy_star`, `ada_compliant`, `upc`, `discontinued_at`, `successor_sku`, 파생 컬럼 `noise_dba` · `fuel_type` · `venting_type` |
| `lg_product_specs` | 상세 제원 키-값 | `(sku, section, spec, value)` |
| `lg_product_filters` | Skulytics 필터 패싯 | `(sku, field, value)` — `Venting Type`, `Heating Element`, `Ventilation` 등 |
| `lg_product_details` | 리치 JSON 메타데이터 | `features_json`, `assets_json`, `documents_json`, `certifications_json`, `rebates_json`, `relations_json` (`color_relation`, `recommended_packages`) |
| `lg_rebates` | 2026 ThinQ / 프로모션 리베이트 | `rebate_id`, `name`, `promo_message`, `end_date`, `sku_list_json` |
| `competitor_refs` | 타사 비교 기준 마스터 (라이브 실측 **`781`건**, 14개 브랜드) | `GE`, `GE Profile`, `Samsung`, `Bosch`, `Whirlpool`, `Frigidaire`, `KitchenAid` + 럭셔리 7개 브랜드(`Thermador` `131`, `Miele` `127`, `Wolf` `113`, `Sub-Zero` `91`, `JennAir` `61`, `Monogram` `51`, `Viking` `12`) 규격·MSRP |
| `lg_products_fts` | SQLite FTS5 전문 검색 인덱스 | `sku`, `name`, `category`, `subcategory`, `detail_category`, `color`, `search_text` |
| `uc7_ephemeral_kv` | 멀티워커 영속 상태 스토어 (`SharedTTLStore`) | `(namespace, key, value_json, expires_at)` — Gunicorn 4-워커 간 `sessions`(TTL 1800s) 및 `quotes`/예약(TTL 7200s) 공유 |
| `sync_meta` | 동기화 이력 메타 (`cumulative_api_hits_tracked: 1,690`) | 마지막 동기화 시각 및 누적 API 히트 추적 |

### Cache-First Write-Through 수명주기 & 무중단 폴백
- **조회 우선순위**: SQLite 조회 → (미존재 && `allow_live_skulytics=true`일 때만) Skulytics v3 Live API 호출 → `persistLiveLookups=true`(기본값) 시 `lg_products` 또는 `competitor_refs`에 누적 `UPSERT` 저장.
- **보존 정책**: `dataRetentionTtlSeconds = 0`이 기본값으로 **자동 만료·삭제 비활성화** (`> 0` 설정 시에만 `prune_expired` 동작).
- **무중단 폴백**: SQLite 파일이 없거나 접근 불가할 때도 코드 내장 `_builtin_dataset()`과 인메모리 `_memory` TTL 스토어로 기본 동작을 유지합니다.

---

## 6. 소스 코드 매핑 테이블 (로컬 ↔ OCI ↔ 호스팅/Salesforce)

| 영역 | 로컬 경로 (`d:\dev\lg-demo-web`) | OCI / 배포 경로 | 규모 | 핵심 책임 |
|---|---|---|---:|---|
| **백엔드 라우터** | [uc7_a2ui.py](../server/uc7_a2ui.py) | `fastapi/app/uc7/uc7_a2ui.py` | `11,970 lines` | FastAPI 라우트, 3중 인증/Stream Token, Multi-Model 오케스트레이션, SQLite 검색·스코어링, A2UI 블루프린트/Action Fast-Path, 럭셔리 RFP VE |
| **파트너 포털 패키지** | [uc7_partner/](../server/uc7_partner/) | `fastapi/app/uc7/uc7_partner/` | `7 files (4,245 lines)` | `partner_db.py`, `catalog_adapter.py`, `pricing_provider.py`, `submittal_audit.py`, `collab_service.py`, `partner_router.py`, `__init__.py` (`partner_ops.db`, 3분할 견적, `subcategory` 강제 Tier 업그레이드, Submittal 2.0, 협조 요청) |
| **동기화/스키마** | [sync_skulytics_sqlite.py](../scripts/sync_skulytics_sqlite.py) | `fastapi/scripts/sync_skulytics_sqlite.py` | `3,484 lines` | SQLite DDL, `_extract_replaced_sku`, Skulytics v3 `--wave-b-sync`/`--wave-b2-sync` (`--max-api-hits`), 0-Hit `--migrate-local-only` |
| **커스텀 카탈로그** | [uc7-a2ui-catalog.mjs](../public/uc7-a2ui-catalog.mjs) | *(Firebase / Salesforce UI Bundle)* | `5,576 lines` | 17개 Lit 커스텀 컴포넌트 + 영문 전용 `LgEnglishDateTimeInput` (`lgB2bCatalog`) |
| **스튜디오 컨트롤러** | [uc7-a2ui-demo.mjs](../public/uc7-a2ui-demo.mjs) | *(Firebase / Salesforce UI Bundle)* | `1,668 lines` | SSE 클라이언트 루프, 단일 페인트/점진적 렌더링, `chat_delta` 스트리밍, Inspector, `workspace_context` 라우팅 |
| **파트너 셸/트랜스포트** | [uc7-partner-shell.mjs](../public/uc7-partner-shell.mjs), [uc7-partner-transport.mjs](../public/uc7-partner-transport.mjs) | *(Firebase / Salesforce UI Bundle)* | `1,309 + 197 lines` | Zero-Fork `hostMode` 5탭 파트너 셸(`My Desk`/`Projects & BOM`/`Submittals`/`Requests`/`A2UI Workspace`) 및 Firebase/Salesforce 전송 어댑터 |
| **프리셋·로컬 엔진** | [uc7-a2ui-presets.mjs](../public/uc7-a2ui-presets.mjs) | *(Firebase / Salesforce UI Bundle)* | `4,179 lines` | Local Preset 카탈로그, Surface 빌더, `createUc7LocalEngine`, `parseUc7SseBuffer`, `createUc7LiveClient` |
| **내보내기 컴파일러** | [uc7-a2ui-export.mjs](../public/uc7-a2ui-export.mjs) | *(Firebase / Salesforce UI Bundle)* | `1,069 lines` | A2UI 표면, Internal Cost View, 원가 마스킹된 Client Proposal View, Submittal Binder HTML/Plain Text 직렬화 |
| **전용 스타일시트** | [uc7-a2ui.css](../public/uc7-a2ui.css) | *(Firebase / Salesforce UI Bundle)* | `2,118 lines` | `#view-uc7` 스코프 라이트 테마, 2단 헤더, `.is-inspector-open` 반응형 토큰, A2UI v1.0 CSS 변수 |
| **호스트 마크업** | [index.html](../public/index.html#L741-L875) | *(Firebase Hosting 배포)* | `L741–875` | `#view-uc7` 뷰 쉘, Foldable Admin Bar, `<textarea id="uc7-chatInput">`, Stream Inspector, 모달 |
| **Salesforce Apex 프록시** | [Uc7A2uiProxyRest.cls](../salesforce-app/force-app/main/default/classes/Uc7A2uiProxyRest.cls), [Uc7PartnerLinkQueueable.cls](../salesforce-app/force-app/main/default/classes/Uc7PartnerLinkQueueable.cls) | *(Salesforce Org `asset3-dev`)* | `1,008 + 89 lines` | Named Credential 기반 `/uc7/*` 프록시, `Opportunity`/`Task` Callout-before-DML 생성, Queueable 역기록 및 Return Path 병합 |
| **Salesforce 클라이언트 브리지** | [uc7ApexProxy.ts](../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/api/uc7ApexProxy.ts), [Uc7StudioPage.tsx](../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/pages/Uc7StudioPage.tsx) | *(Salesforce UI Bundle)* | `406 + 1,448 lines` | `uc7sf.*` Stream Token 획득, OCI Direct SSE 연결, Partner Portal 호스트 페이지 |
| **백엔드 테스트** | [test_uc7_a2ui.py](../tests/test_uc7_a2ui.py), [test_uc7_partner.py](../tests/test_uc7_partner.py) | `fastapi/tests/uc7/` | `3,519 + 1,081 lines` | A2UI/라우트/럭셔리 RFP VE + Partner DB/3분할 견적/EOL 정규화/Submittal 2.0/협조 요청 통합 테스트 (**`58`건**) |
| **프론트엔드·Apex 테스트** | [uc7-a2ui-demo.test.mjs](../tests/uc7-a2ui-demo.test.mjs), [uc7-partner-transport.test.mjs](../tests/uc7-partner-transport.test.mjs), [Uc7PartnerShellHost.test.tsx](../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/components/uc7/Uc7PartnerShellHost.test.tsx), [Uc7A2uiProxyRestTest.cls](../salesforce-app/force-app/main/default/classes/Uc7A2uiProxyRestTest.cls) | — | `1,230 + 456 + 122 + 530 lines` | A2UI v1.0 `STRICT_VALIDATION`·내보내기·트랜스포트(**Node `31`건**), SF 호스트(**Vitest `1`건**), Apex 프록시·Queueable(**Apex `12`건**) |

---

## 7. 검증 베이스라인 (`2026-12-14` Stage 0–2 배포 기준)

- **백엔드 (Pytest)**: `pytest tests/test_uc7_a2ui.py tests/test_uc7_partner.py -q` — **58 / 58 PASS**
- **프론트엔드 (Node Test Runner)**: `node --test tests/uc7-a2ui-demo.test.mjs tests/uc7-partner-transport.test.mjs` — **31 / 31 PASS**
- **Salesforce UI Bundle (Vitest)**: `npx vitest run -c vitest.config.ts` (`Uc7PartnerShellHost.test.tsx`) — **1 / 1 PASS**
- **Salesforce Apex (`asset3-dev`)**: `Uc7A2uiProxyRestTest` — **12 / 12 PASS**
- **실서버 라이브 헬스 & 카탈로그**: `GET https://api.peter-n8n.duckdns.org/uc7/a2ui/health` — `status: "ok"`, `protocol: "a2ui-1.0"`, `decisionModel: "Decision-1"`, `slotModel: "gpt-5.4-mini"`, `uiComposerModel: "gpt-5.4-mini"`, `streamTokenSupported: true`, `lg_products: 444` (`CORE` `397` / `STUDIO` `18` / `SIGNATURE` `29`; `APPLIANCE` `382` / `ACCESSORY` `62`), `competitor_refs: 781` (14개 브랜드), `cumulative_api_hits_tracked: 1,690` 확인
