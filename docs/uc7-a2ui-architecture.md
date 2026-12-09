# UC7 LG North America B2B A2UI v1.0 Studio — 시스템 아키텍처

> **기준 시점**: Phase 1 기능 구현 완료 (`2026-12-09`)  
> **운영 커밋 (OCI FastAPI)**: `main` @ `61ef9f1` (`fastapi/app/uc7/`, `fastapi/scripts/`, `fastapi/tests/uc7/`)  
> **프론트엔드 호스팅**: Firebase Hosting `peter-demo-web` ([https://peter-demo-3a387.web.app](https://peter-demo-3a387.web.app))  
> **백엔드 API 엔드포인트**: OCI OpenResty + Docker FastAPI ([https://api.peter-n8n.duckdns.org/uc7/a2ui/health](https://api.peter-n8n.duckdns.org/uc7/a2ui/health))

---

## 1. 아키텍처 개요 및 핵심 목표

**UC7 (LG North America B2B A2UI v1.0 Studio)** 는 북미 B2B 건축·리모델링·호스피탈리티·시니어하우징 바이어가 정형 카탈로그 칩을 외우지 않고도 **열린 자연어·설치 제약·타사 브랜드명으로 대화를 시작해 검증된 LG 가전 사양 및 USD B2B 견적·상담 예약까지 좁혀 나가는** Adaptive Generative UI 플랫폼입니다.

### 핵심 설계 철학 (Zero-Hallucination & 3-Tier Orchestration)
1. **실데이터 그라운딩 우선**: 모든 LG 모델·가격·설치 간극(`clearance_text`)·소음(`noise_dba`)·연료(`fuel_type`)·배기(`venting_type`)·경쟁사 스펙·2026 ThinQ 리베이트는 SQLite(`skulytics.db`) 및 Cache-First Skulytics v3 실측 데이터에서 조회됩니다.
2. **역할 분리형 3-모델 파이프라인**:
   - **`Decision-1` (Azure AI Foundry SystemOne)**: 고정 선택지 트리아지 및 좁히기 축 분류 (`p50 235.3 ms`, 출력 3토큰).
   - **`gpt-5.4-mini` (Azure OpenAI `/openai/v1/chat/completions`, `reasoning_effort="none"`, `json_schema strict=true`)**: 비정형 제약·부정문·화제 전환·맥락 기반 재질문 생성 (`p50 1,000.9 ms`, `reasoning_tokens=0`).
   - **`gpt-6-luna` (Azure OpenAI Responses API)**: 자유 탐색·비교 턴에서만 실시간 NDJSON 스트리밍으로 A2UI v1.0 블록 생성 (트리아지·범위 밖·트레이드오프·확정 SKU 견적은 결정론적 Fast-Return으로 Luna 호출 생략).
3. **프로토콜 일관성 (A2UI v1.0 + NDJSON + Hybrid SSE)**: 프론트엔드(Lit 기반 Custom Catalog)와 백엔드 모두 단일 공식 스키마(`https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json`)로 `STRICT_VALIDATION`을 통과합니다.
4. **이중 실행 모드 (Dual-Mode)**:
   - **Live FastAPI 모드**: Firebase Google ID Token 인증 후 OCI FastAPI + Azure AI + SQLite 연동.
   - **Local Preset 모드**: 로그인 없이 브라우저 내장 엔진([uc7-a2ui-presets.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-presets.mjs))으로 100% 동일 A2UI v1.0 시연 가능.

---

## 2. 배포 및 시스템 토폴로지

```mermaid
flowchart LR
    Buyer["B2B Buyer Browser (English / USD)"] --> FH["Firebase Hosting (peter-demo-web)"]
    FH --> UI["UC7 Studio SPA (index.html + uc7-a2ui-*.mjs)"]
    UI -- "Local Preset Mode" --> LocalEng["In-Browser Preset Engine (createUc7LocalEngine)"]
    UI -- "Google Sign-In" --> FAuth["Firebase Auth (ID Token)"]
    UI -- "Live Mode: Bearer Token + SSE" --> Proxy["OCI OpenResty HTTPS Reverse Proxy"]

    Proxy --> FastAPI["OCI FastAPI Container (/app -> fastapi/app)"]
    FastAPI --> Router["UC7 Router (uc7_a2ui.py)"]

    Router -- "Tier 1a: Discrete Triage (Async)" --> SysOne["Azure AI Foundry SystemOne (Decision-1)"]
    Router -- "Tier 1b: Strict JSON Slots (Async)" --> Mini["Azure OpenAI v1 (gpt-5.4-mini, non-reasoning)"]
    Router -- "Tier 2: Grounding + FTS5 + Facets" --> SQLite["SQLite Master (/data/uc7-a2ui/skulytics.db)"]
    Router -- "Optional Write-Through Lookup" --> Skulytics["Skulytics v3 REST API"]
    Router -- "Tier 3: Generative UI (NDJSON SSE)" --> Luna["Azure OpenAI Responses API (gpt-6-luna)"]
```

### 환경 격리 원칙
| 영역 | 운영 자산 | 격리 경계 |
|---|---|---|
| **호스팅 타겟** | `peter-demo-web` (`peter-demo-3a387.web.app`) | `voice-poc` 타겟 절대 미배포 |
| **CSS/HTML 스코프** | `#view-uc7`, `public/uc7-a2ui.css` | `public/style.css` 및 UC1–UC6 DOM·스타일 절대 미수정 |
| **시크릿** | OCI `/run/secrets/uc7/a2ui.json` (호스트 `/home/ubuntu/.secrets/uc7`) | Git 저장소 및 프론트엔드 번들에서 완전 분리 |
| **데이터 영속성** | `/data/uc7-a2ui/skulytics.db` (`lg_products=314`, `competitor_refs=139`) | `DROP`/`TRUNCATE`/일괄 `DELETE` 금지, 누적 `UPSERT` 전용, 기본 `dataRetentionTtlSeconds=0` |

---

## 3. 3-Tier AI 오케스트레이션 및 턴 처리 파이프라인

자연어 입력(`POST /uc7/a2ui/turn`)이 들어오면 백엔드는 다음 3단 계층 파이프라인을 통해 환각을 차단하고 최소 지연으로 A2UI 표면을 조립합니다.

```mermaid
sequenceDiagram
    autonumber
    participant Browser as "Browser UI (uc7-a2ui-demo.mjs)"
    participant Router as "UC7 FastAPI Router (uc7_a2ui.py)"
    participant Tier0 as "Tier 0 Rule Parser (plan_search_query)"
    participant AI1 as "Tier 1 Parallel (Decision-1 + gpt-5.4-mini)"
    participant DB as "Tier 2 SQLite Repo (skulytics.db)"
    participant Luna as "Tier 3 GenUI (gpt-6-luna)"

    Browser->>Router: "POST /uc7/a2ui/turn (message, session_id, stream=true)"
    Router->>Tier0: "Extract SKU tokens, numeric metrics, negation flags"
    Router->>DB: "get_facets(categories) (connection safely closed)"
    par "Parallel Inference (~1.0s max)"
        Router->>AI1: "Decision-1 SystemOne (5 choice routing questions, ~235ms)"
        Router->>AI1: "gpt-5.4-mini (json_schema strict slot patch, ~1.0s)"
    end
    Router->>Router: "_merge_session_slots (Semantic Authority Separation)"
    Router->>DB: "search_lg_with_diagnostics (Scoped WHERE + Soft FTS5 + Violation Scoring)"
    Router->>Router: "_decide_turn_mode + _is_deterministic_turn"

    alt "Deterministic Surface (OUT_OF_SCOPE / AMBIGUOUS / RELAXED_TRADEOFF / Verified SKU Quote or Book)"
        Router-->>Browser: "SSE: status -> reply (fast_path=true) -> a2ui_message waves -> done (0 Luna calls)"
    else "Generative Exploration (DISCOVER / COMPARE / INSPECT)"
        Router-->>Browser: "SSE: status + build_streaming_preview_surface"
        Router->>Luna: "Responses API (NDJSON stream=true, competitor_delta pre-computed)"
        loop "Incremental Block Streaming"
            Luna-->>Router: "NDJSON line (_NdjsonBlockAccumulator)"
            Router-->>Browser: "SSE: stream_block + a2ui_message (live)"
        end
        Router-->>Browser: "SSE: reply (decision_trace + _resolve_surface_type) -> done"
    end
```

### 계층별 책임 요약
- **Tier 0 (`plan_search_query`, `0 ms`)**: LG/타사 SKU 정규식 추출, 다중 단위 폭(`in`/`ft`/`mm`/`cm`), `$2k` 및 총예산/단위수(`_parse_budget_usd`), 복수 서수(`_PLURAL_ORDINAL_RE`), 전역 부정어 가드(`_has_unnegated_pattern`), 오프라인 폴백 지원.
- **Tier 1a (`call_decision_systemone`, `~235–308 ms`)**: `Decision-1` SystemOne API로 5개 다지선다(`scope_status`, `primary_category`, `needs_clarification`, `next_narrowing_axis`, `turn_intent`)를 calibrated confidence 확률과 함께 반환.
- **Tier 1b (`call_slot_extractor_llm`, `~1.0 s`)**: `gpt-5.4-mini`가 부정문(`"banned gas lines"`), 화제 전환(`"forget ranges"`), 비정형 설치 제약(`"historic retrofit"`)을 엄격한 JSON Schema로 추출하며 **의미 슬롯의 유일한 권위(Semantic Authority)** 역할을 담당.
- **Tier 2 (`CatalogRepository`)**:
  - 단일 카테고리 조회: 정형 컬럼 `WHERE` + FTS5 소프트 랭커(`_rank_by_fts`) + 최소 제약 위반 스코어링(`_score_relaxed_candidates`).
  - 다중 카테고리 스위트 조회: `_CATEGORY_SCOPED_FILTERS` 도메인 스코프 분리 기반 균형 검색.
  - 경쟁사 크로스워크: SQLite `competitor_refs` 조회 및 서버 측 수치 델타 사전 계산(`_compute_competitor_delta`).
- **Tier 3 (Surface Synthesis)**:
  - **결정론적 Fast-Return**: `OUT_OF_SCOPE`, `AMBIGUOUS`(`clarify`), `RELAXED_TRADEOFF`, 검증된 SKU의 `package_quote`/`booking`, 모든 UI 버튼 액션(`_execute_action_fast_path`).
  - **생성형 스트리밍 (`gpt-6-luna`)**: 일반 탐색/비교/스펙 질의 시 NDJSON 라인 단위로 컴포넌트를 파싱해 브라우저로 스트리밍하고, 실패/빈 응답·비준수 출력 시 즉시 결정론적 빌더(`build_discovery_surface` 등)로 무중단 폴백.

---

## 4. A2UI v1.0, NDJSON 및 Hybrid SSE 프로토콜 아키텍처

1. **A2UI v1.0 (`@a2ui/web_core` + `@a2ui/lit`)**:
   - 브라우저는 `public/vendor/a2ui-v1.mjs` 번들의 `MessageProcessor`와 `BasicCatalog`에 커스텀 B2B 카탈로그 `lgB2bCatalog`(`https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json`)를 병합 등록합니다.
   - 모든 서버/프론트엔드 메시지는 4가지 v1.0 Envelope 연산(`createSurface`, `updateDataModel`, `updateComponents`, `deleteSurface`)과 25종 허용 컴포넌트(`BASIC_COMPONENT_NAMES` 18종 + `LG_CUSTOM_COMPONENT_NAMES` 7종)만 허용하며 v0.8 레거시 키(`beginRendering`, `surfaceUpdate`, `dataModelUpdate`, `literalString`, `usageHint`)를 차단합니다.
2. **NDJSON 점진적 블록 스트리밍 (`_NdjsonBlockAccumulator`)**:
   - `gpt-6-luna`가 한 줄에 하나의 완성 JSON(`{"meta":true,...}` 또는 단일 컴포넌트 객체)을 출력할 때마다 `_NdjsonBlockAccumulator`가 즉시 검증(`validate_a2ui_v1_messages`) 후 `root` 트리에 점진적으로 추가해 `stream_block` + `a2ui_message` SSE 이벤트로 즉시 렌더합니다.
3. **Hybrid Action Fast-Path**:
   - 버튼 클릭·슬라이더 재계산·예약 폼 제출·리셋(`action != null`)은 AI 모델을 전혀 호출하지 않고 `_execute_action_fast_path()` 또는 `createUc7LocalEngine().handleAction()`에서 `< 30 ms` 내로 처리됩니다.

---

## 5. 데이터 및 스토리지 아키텍처 (`skulytics.db`)

SQLite DB([sync_skulytics_sqlite.py](file:///c:/Users/Peter.Kim/lg-demo-web/scripts/sync_skulytics_sqlite.py))는 WAL 모드로 동작하며 총 9개 테이블(FTS5 가상 테이블 1개 포함)로 구성됩니다.

| 테이블 | 역할 | 주요 컬럼 / 특징 |
|---|---|---|
| `lg_products` | LG B2B 마스터 상품 (실측 `314`건, Active Non-Part `242`건) | `sku`, `category`, `msrp_usd`, `map_usd`, `retail_low_usd`, `effective_price_usd`, `width_in`/`depth_in`/`height_in`, `door_open_*`, `clearance_text`, `energy_kwh_yr`, `shipping_weight_lbs`, `cubic_feet`, `energy_star`, `ada_compliant`, 파생 컬럼 `noise_dba` · `fuel_type` · `venting_type` |
| `lg_product_specs` | 상세 제원 키-값 | `(sku, section, spec, value)` |
| `lg_product_filters` | Skulytics 필터 패싯 | `(sku, field, value)` — `Venting Type`, `Heating Element`, `Ventilation` 등 |
| `lg_product_details` | 리치 JSON 메타데이터 | `features_json`, `assets_json` (최대 16장 WebP), `documents_json`, `certifications_json`, `rebates_json`, `relations_json` (`color_relation`, `recommended_packages`) |
| `lg_rebates` | 2026 ThinQ / 프로모션 리베이트 | `rebate_id`, `name`, `promo_message`, `end_date` (`12/31/2026`), `sku_list_json` |
| `competitor_refs` | 타사 비교 기준 마스터 (실측 `139`건, 7개 브랜드) | `GE`, `GE Profile`, `Samsung`, `Bosch`, `Whirlpool`, `Frigidaire`, `KitchenAid` — 4대 카테고리 규격·MSRP |
| `lg_products_fts` | SQLite FTS5 전문 검색 인덱스 (`314/314` 동기화) | `sku`, `name`, `category`, `subcategory`, `detail_category`, `color`, `search_text` |
| `uc7_ephemeral_kv` | 세션 & 견적·예약 영속 스토어 (`SharedTTLStore`) | `(namespace, key, value_json, expires_at)` — 멀티 워커(Gunicorn) 간 세션(`session`)·견적/예약(`quote`) 공유 |
| `sync_meta` | 동기화 이력 메타 | 마지막 동기화 시각 및 쿼터 추적 |

### Cache-First Write-Through 수명주기 정책
- **조회 우선순위**: SQLite 조회 → (미존재 && `allow_live_skulytics=true`일 때만) Skulytics v3 Live API 호출 → `persistLiveLookups=true`(기본값) 시 `lg_products` 또는 `competitor_refs`에 누적 `UPSERT` 저장.
- **보존 정책**: `dataRetentionTtlSeconds = 0`이 기본값으로 **자동 만료·삭제 비활성화** (`> 0` 설정 시에만 `prune_expired` 동작).

---

## 6. 소스 코드 매핑 테이블 (로컬 ↔ OCI)

| 영역 | 로컬 경로 (`c:\Users\Peter.Kim\lg-demo-web`) | OCI 경로 (`/home/ubuntu/n8n-docker`) | 규모 | 핵심 책임 |
|---|---|---|---:|---|
| **백엔드 라우터** | [uc7_a2ui.py](file:///c:/Users/Peter.Kim/lg-demo-web/server/uc7_a2ui.py) | `fastapi/app/uc7/uc7_a2ui.py` | `5,898 lines` | FastAPI 엔드포인트, 3-Tier AI 오케스트레이션, SQLite 검색·스코어링, A2UI 빌더, 견적/예약 엔진 |
| **패키지 마커** | — | `fastapi/app/uc7/__init__.py` | `54 bytes` | OCI Python 패키지 임포트 |
| **동기화/스키마** | [sync_skulytics_sqlite.py](file:///c:/Users/Peter.Kim/lg-demo-web/scripts/sync_skulytics_sqlite.py) | `fastapi/scripts/sync_skulytics_sqlite.py` | `1,966 lines` | SQLite DDL, 파생 속성 추출(`derive_domain_attributes`), Skulytics v3 동기화, 내장 시드 DB |
| **커스텀 카탈로그** | [uc7-a2ui-catalog.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-catalog.mjs) | *(Firebase Hosting 배포)* | `1,494 lines` | 7개 Lit 커스텀 컴포넌트 + 영문 전용 `LgEnglishDateTimeInput` (`lgB2bCatalog`) |
| **스튜디오 컨트롤러** | [uc7-a2ui-demo.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-demo.mjs) | *(Firebase Hosting 배포)* | `931 lines` | SSE 클라이언트 루프, 점진적 Wave 렌더링, Concierge 리셋, 자동 확장 입력창, Inspector, 이미지 줌 |
| **프리셋·로컬 엔진** | [uc7-a2ui-presets.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-presets.mjs) | *(Firebase Hosting 배포)* | `2,586 lines` | Local Preset 카탈로그, 9종 Surface 빌더, `createUc7LocalEngine`, `parseUc7SseBuffer`, `createUc7LiveClient` |
| **내보내기 컴파일러** | [uc7-a2ui-export.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-export.mjs) | *(Firebase Hosting 배포)* | `498 lines` | A2UI 표면을 Gmail/Outlook 안전 HTML 테이블, Plain Text, 독립 Quick Page(`.html`)로 직렬화 |
| **전용 스타일시트** | [uc7-a2ui.css](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui.css) | *(Firebase Hosting 배포)* | `1,039 lines` | `#view-uc7` 스코프 라이트 테마, `.is-inspector-open` 반응형 토큰, A2UI v1.0 CSS 변수 |
| **호스트 마크업** | [index.html](file:///c:/Users/Peter.Kim/lg-demo-web/public/index.html#L475-L616) | *(Firebase Hosting 배포)* | L475–616 | UC7 뷰 쉘, Foldable Admin Bar, `<textarea id="uc7-chatInput">`, 원형 Send 아이콘, 모달 |
| **백엔드 테스트** | [test_uc7_a2ui.py](file:///c:/Users/Peter.Kim/lg-demo-web/tests/test_uc7_a2ui.py) | `fastapi/tests/uc7/test_uc7_a2ui.py` | `1,567 lines` | Phase A/C/D + Hardening 단위/통합/스트레스 테스트 (`20`개 테스트 케이스) |
| **프론트엔드 테스트** | [uc7-a2ui-demo.test.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/tests/uc7-a2ui-demo.test.mjs) | — | `534 lines` | 실제 A2UI v1.0 `STRICT_VALIDATION`, 카탈로그·내보내기·UX 패턴 검증 |

---

## 7. 검증 베이스라인

- **백엔드 (Pytest)**: `tests/test_uc7_a2ui.py` + `tests/test_liam_calls_tavus.py` — **26 / 26 PASS** (OCI `fastapi-test` 회귀 포함 UC6 `74/74` 확인 완료)
- **프론트엔드 (Node Test Runner)**: `uc7-a2ui-demo.test.mjs`, `uc6-browser-admin.test.mjs`, `uc3-tavus-avatar.test.mjs`, `agent-playground.test.mjs`, `agent-playground-cache.test.mjs` — **109 / 109 PASS**
- **실서버 E2E**: OpenAI `Decision-1`, `gpt-5.4-mini`, `gpt-6-luna`, `skulytics.db` 314건 대상 6대 기본 시나리오 + 상담 예약/이메일·HTML 내보내기 + 10종 비정형 스트레스 탐침 검증 완료
