# UC7 LG North America B2B A2UI v1.0 Studio — 상세 기능 및 구조 설계서

> **대상 범위**: 1차 기능 구현 완료분 전체 (Phase A 영속성 · Phase C 카탈로그 정렬 · Phase D `Decision-1` + `gpt-5.4-mini` 하이브리드 · 비정형 B2B 하드닝 · UI/UX 개편)  
> **참조 문서**: [uc7-a2ui-architecture.md](file:///c:/Users/Peter.Kim/lg-demo-web/docs/uc7-a2ui-architecture.md)

---

## 1. 구현 기능 범위 매트릭스

### 지원 범위 (In-Scope — 4대 북미 상업용 가전 라인)
| 카테고리 | Active Non-Part SKU (총 242 / 전체 314) | 주요 지원 사양 & B2B 제약 |
|---|---:|---|
| **Cooking** | `84` | `30"`/`36"` 폭, `induction` / `gas` / `dual fuel`, Built-In / Slide-In, Hoods / Microwaves |
| **Washers & Dryers** | `89` | 무배관 Ventless / Heat Pump (`17`건), `24"` 콤팩트(`5`건) / `27"` 스택 / WashTower, ADA |
| **Refrigeration** | `47` | `36"` Counter-Depth / Zero-Clearance(`15`건+), ADA(`29`건), 90° 도어 개폐 간극, kWh/yr |
| **Dishwashers** | `22` | 초저소음 `<=42 dBA` (`6`건) ~ `39 dBA`, `QuadWash` / `TrueSteam`, ADA (`ADFD5448AT`) |

### 명시적 제외 범위 (Out-of-Scope Guard)
- TV (`OLED TV`, `QNED TV`, `Commercial Display`), 냉난방(`HVAC`, `PTAC`, `VRF`), 진공청소기, 노트북(`gram`), 모니터, 소형 주방가전(`coffee maker`, `espresso`, `toaster`, `blender`).
- 해당 품목 단독 요청 시 `Catalog Scope Guard`가 LLM 호출 없이(`0회`) 즉시 복구 UI를 반환하며, 지원 품목과 혼합 요청 시에는 가전 결과와 함께 제외 고지를 병기합니다.

---

## 2. 10-Stage 워크스페이스 상태 머신

UC7 스튜디오는 선형 위저드가 아닌 **적응형 10개 스테이지**로 동작합니다.

```mermaid
stateDiagram-v2
    [*] --> concierge : "Bootstrap / Reset Workspace"
    concierge --> clarify : "Broad / Ambiguous Project Prompt"
    concierge --> discover : "Concrete Specs or Competitor Crosswalk"
    concierge --> out_of_scope : "Unsupported Product Only (TV/HVAC)"

    clarify --> discover : "Apply Scope / Follow-up Narrowing"
    clarify --> narrow : "In-Scope Broad Matches (>6)"

    discover --> narrow : "Too Many Broad Matches"
    discover --> tradeoff : "Strict Intersection == 0"
    discover --> inspect : "Inspect Gallery / Clearances / Rebates"
    discover --> compare : "Compare >= 2 SKUs or Ordinal Slice"
    discover --> quote : "Configure Quote Action or Verified SKU Quote Prompt"

    narrow --> discover : "Click Spec Chip or Filter Update"
    tradeoff --> discover : "Select Priority Trade-Off Tile"
    inspect --> quote : "Configure B2B Quote"
    compare --> quote : "Configure Quote"
    quote --> book : "Schedule Consultation"
    book --> concierge : "Configure Another Model / Reset"
```

### 스테이지별 빌더 · UI 배지 · 실행 경로 표
| `stage` | UI 배지 (`STAGE_SURFACE_TYPES`) | 백엔드 빌더 ([uc7_a2ui.py](file:///c:/Users/Peter.Kim/lg-demo-web/server/uc7_a2ui.py)) | 프론트 로컬 빌더 ([uc7-a2ui-presets.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-presets.mjs)) | Fast-Return (Luna 생략) |
|---|---|---|---|---|
| `concierge` | `Concierge` | `build_concierge_surface` | `buildUc7ConciergeSurface` | 항상 `True` |
| `clarify` | `Guided Intake` | `build_clarification_surface` | `buildUc7ClarificationSurface` | 항상 `True` (`AMBIGUOUS`) |
| `narrow` | `Guided Narrowing` | `build_narrow_preview_surface` | *(discover/clarify 겸용)* | 조건부 |
| `tradeoff` | `Spec Trade-Off` | `build_tradeoff_surface` | `buildUc7TradeoffSurface` | 항상 `True` (`RELAXED_TRADEOFF`) |
| `out_of_scope` | `Catalog Scope` | `build_out_of_scope_surface` | `buildUc7OutOfScopeSurface` | 항상 `True` (`OUT_OF_SCOPE`) |
| `discover` | `Product Discovery` | `build_discovery_surface` / `gpt-6-luna` | `buildUc7DiscoverySurface` | Action 시 `True`, NL 시 `gpt-6-luna` |
| `inspect` | `Spec Inspector` | `build_product_detail_surface` / `gpt-6-luna` | `buildUc7ProductDetailSurface` | Action 시 `True`, NL 시 `gpt-6-luna` |
| `compare` | `Comparison Matrix` | `build_compare_surface` / `gpt-6-luna` | `buildUc7CompareSurface` | Action 시 `True`, NL 시 `gpt-6-luna` |
| `quote` | `USD Quote` | `build_quote_surface` | `buildUc7QuoteSurface` | Action 및 **실존 SKU NL 견적 시 `True`** |
| `book` | `Consultation` | `build_booking_surface` | `buildUc7BookingSurface` | Action 및 **실존 SKU NL 예약 시 `True`** |

---

## 3. 백엔드 핵심 구조적 패턴 12선 ([uc7_a2ui.py](file:///c:/Users/Peter.Kim/lg-demo-web/server/uc7_a2ui.py))

1차 구현 과정에서 개별 엣지 케이스 땜질을 배제하고 다음 **12가지 일반화 패턴**으로 백엔드 엔진을 구조화했습니다.

| 패턴명 | 구현 심볼 | 해결하는 문제 및 설계 원리 |
|---|---|---|
| **1. 의미 권한 분리** (`Semantic Authority Separation`) | `_merge_session_slots` | `gpt-5.4-mini`의 의미 슬롯(`reset_slots`, `categories`, `fuel_type`, `venting_type`, 불리언 플래그, `intent`)을 **유일한 권위(SSOT)** 로 채택해 `"banned gas"`, `"forget ranges"` 같은 부정·전환 문장을 Tier 0 단순 문자열이 덮어쓰지 못하게 차단. |
| **2. 단일 세션 상태 팩토리** | `_new_session_state` | `_load_or_init_session`과 `reset_workspace`가 동일한 팩토리로 세션 dict 전체를 교체해 `units`, `selectedSku`, `lastQuote`, `activeSlots` 잔존 누수를 원천 제거. |
| **3. 정형 WHERE + FTS5 소프트 랭킹 분리** | `_build_sqlite_filter_clauses`, `_rank_by_fts` | `WHERE` 절에서는 정형 컬럼만 필터링하고 FTS5 일치 여부는 후보 탈락이 아닌 **상단 우선순위 재정렬**로만 사용해 `"WashTower or compact front-load washers"` 등에서 1건만 남고 잘리는 현상 방지. |
| **4. 도메인 스코프 분리 + 다중 카테고리 균형 조회** | `_CATEGORY_SCOPED_FILTERS`, `_scope_criteria_for_category`, `search_lg_with_diagnostics` | `fuel_type`은 Cooking/Laundry만, `venting_type`은 Laundry만, `max_noise_dba`는 Dishwashers에만 적용해 3종 패키지(`냉장고+인덕션+식기세척기`) 조회 시 각 카테고리를 균등 할당해 반환. |
| **5. 최소 제약 위반 스코어링** | `_score_relaxed_candidates` | Strict 교집합 `0건` 완화 시 **카테고리 경계는 유지**한 채 `(1) 충족 제약 수 내림차순 → (2) 가격/폭/소음 오차 거리 오름차순 → (3) 유효가 오름차순`으로 최근접 모델 자동 정렬. |
| **6. 결정론적 워크플로 경계 & 배지 가드** | `_is_deterministic_turn`, `_resolve_surface_type` | `OUT_OF_SCOPE`, `AMBIGUOUS`, `RELAXED_TRADEOFF`, 실존 SKU의 `package_quote`/`booking`은 `gpt-6-luna` 없이 즉시 `fast_path=True` 반환. 또한 `stage != "concierge"`일 때 LLM 메타의 잔존 `"Concierge"` `surfaceType`을 자동 무시. |
| **7. 사전 계산 경쟁사 델타** | `_compute_competitor_delta`, `build_llm_product_context` | 가격차(`price_diff_usd`), 소음차(`noise_diff_dba`: `quieter`/`louder` 방향 문자열), 폭차(`width_diff_in`)를 Python에서 선계산해 LLM의 부호/뺄셈 할루시네이션 차단. |
| **8. 요청 SKU 실존 검증 가드** | `requested_sku_verified` (`_prepare_nl_context`) | 존재하지 않는 가짜/오타 SKU(`LDZ9999X` 등)가 입력되면 `package_quote`/`booking`/`inspect`를 `recommend`로 강등하고 *"카탈로그 미존재로 대체 후보 안내"*를 명시 고지. |
| **9. 부분 범위 밖 투명 고지 & 의도 분리** | `partial_oos_terms`, `plan_search_query` | 지원 가전 + 미지원 품목(`OLED TV` 등) 혼합 시 가전 후보와 함께 카탈로그 범위 외 안내 문구 병기. 단순 수량(`40 units`)은 `recommend`로 유지하고 `quote`/`discount`/`freight`/`kwh`/`tco` 등 견적 동사만 `package_quote` 분기. |
| **10. 다중 단위 폭 & 총예산/축약금액 파서** | `_parse_width_in`, `_parse_budget_usd` | 폭은 `in`/`ft`/`mm`/`cm`를 인치로 환산(`[15, 60]"`). 가격은 `` `$2k` `` 축약 표기 지원 및 `"total budget"` + 복수 수량(`8 kitchens`) 입력 시 대당 상한으로 자동 분배. |
| **11. 전역 부정어 가드 & 복수 서수 해석** | `_has_unnegated_pattern`, `_PLURAL_ORDINAL_RE` | 색상·인증·빌트인·연료·배기 방식(`ventless`/`vented`) 전반에 Lookbehind 4어절 부정어 가드 적용. `"first two"`, `"top 3"` 등 복수 서수는 `candidateSkus` 슬라이스로 해석해 비교 매트릭스 직결. |
| **12. 연결 수명주기 & 읽기 경계 정제** | `CatalogRepository.get_facets`, `_unescape_strings` | `probe_facets` 연결 누수를 `try...finally: conn.close()`로 봉쇄하고, DB 읽기 시 `html.unescape()`로 `&amp;` 등 HTML 엔티티를 일괄 정제. |

---

## 4. API · SSE · A2UI Action 계약

### HTTP 엔드포인트 (`server/uc7_a2ui.py`)
| 메서드 / 경로 | 인증 | 설명 |
|---|---|---|
| `GET /uc7/a2ui/health` | 공개 | `llmConfigured`, `decisionConfigured`, `decisionModel`, `slotModel`, `persistLiveLookups`, `dataRetentionTtlSeconds`, DB row 수 반환 |
| `GET /uc7/a2ui/catalog` | Firebase ID Token (`verify_uc3_liam_user`) | 마스터 카탈로그 초기 25건 및 요약 카운트 반환 |
| `POST /uc7/a2ui/turn` | Firebase ID Token | 자연어(`message`) 또는 UI 액션(`action`) 실행. `Accept: text/event-stream` 및 `stream=true` 시 SSE 스트리밍, 그 외 JSON 응답 |
| `DELETE /uc7/a2ui/sessions/{session_id}` | Firebase ID Token | SharedTTLStore 세션 및 테스트 아티팩트 정리 |

### 요청 바디 (`Uc7TurnRequest`)
```json
{
  "session_id": "uc7_...",
  "message": "Optional natural-language prompt (<= 8000 chars)",
  "action": { "name": "select_product", "surfaceId": "lg-b2b-workspace", "context": {} },
  "allow_live_skulytics": false,
  "reasoning_effort": "low",
  "stream": true
}
```

### SSE 이벤트 스트림 계약 (`uc7_turn`)
1. `status`: 진행 상태 (`{"stage": "planning", "message": "..."}`)
2. `stream_progress`: LLM 출력 바이트 누적 진행률 (`chars`, `message`)
3. `stream_block`: 메타(`kind="meta"`, `surfaceType`, `reply`) 또는 개별 블록(`kind="block"`, `id`, `component`, `blockIndex`)
4. `a2ui_message`: A2UI v1.0 JSON 메시지 (`createSurface`, `updateDataModel`, `updateComponents`)
5. `reply`: 최종 턴 요약 (`session_id`, `stage`, `surfaceType`, `data_source`, `fast_path`, `decision_trace`, `reply`)
6. `done`: 스트림 종료 (`session_id`, `count`)

### 9종 UI Action 계약 (`_execute_action_fast_path`)
- `apply_filters` (`categories`, `maxBudget`, `energyStarOnly`, `adaOnly`)
- `inspect_product` / `switch_color` (`sku`)
- `select_product` / `recalculate_quote` (`sku`, `units`, `installPlan`, `warrantyPlan`, `includeSiteSurvey`)
- `compare_models` (`candidateSkus` 활용)
- `open_booking` (`sku`)
- `submit_booking` (`sku`, `company`, `contactName`, `email`, `preferredDate`, `channel`)
- `reset_workspace` (`_new_session_state` + `Concierge` 복귀)

---

## 5. 3-모델 AI 계약 및 Graceful Degradation

| 모델 | 호출 함수 / 엔드포인트 | 출력 계약 | 장애 / 미설정 시 폴백 |
|---|---|---|---|
| **MS `Decision-1`** | `call_decision_systemone`<br>`*.services.ai.azure.com/providers/microsoft/v1/systemone` | 5개 선택 질문(`scope_status`, `primary_category`, `needs_clarification`, `next_narrowing_axis`, `turn_intent`) + `confidence` | `None` 반환 → DB 카디널리티 + Tier 0 규칙만으로 `_decide_turn_mode` 동작 |
| **`gpt-5.4-mini`** | `call_slot_extractor_llm`<br>`*.openai.azure.com/openai/v1/chat/completions` (`reasoning_effort="none"`) | `strict: true` JSON Schema (`_SLOT_EXTRACTOR_SCHEMA`: 15개 required 슬롯 + `clarifying_question`) | 400 시 `json_object` 재시도 → 실패 시 Tier 0 규칙 기반 슬롯만 사용 |
| **`gpt-6-luna`** | `call_azure_responses_llm`<br>`*.openai.azure.com/openai/responses` | NDJSON 블록 스트림 → `validate_a2ui_v1_messages` + `is_rich_llm_surface` 통과 시 채택 | `reasoning` 400 시 파라미터 제거 재시도 → 빈 응답/검증 실패 시 결정론적 빌더로 즉시 전환 |

---

## 6. 프론트엔드 카탈로그 · UX · 내보내기 설계

### 커스텀 A2UI v1.0 카탈로그 ([uc7-a2ui-catalog.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-catalog.mjs))
8개 Lit Web Component가 `lgB2bCatalog`에 등록되어 Shadow DOM 내부에서 `tabular-nums` 라이트 테마로 렌더링됩니다:
- 커스텀 7종: `SectionHeader`, `KpiStrip`, `SpecTable`, `BadgeGroup`, `ProductCard`, `ComparisonMatrix`, `InteractivePromptGrid`
- 기본 컴포넌트 오버라이드 1종: `DateTimeInput` (`LgEnglishDateTimeInput` — 100% 영문 커스텀 캘린더 팝오버, `Today`/`Clear`, 브라우저 기본 로케일 간섭 차단)
- 이미지 확대: `ProductCard` / `ComparisonMatrix` 썸네일 및 `BasicCatalog` `Image` 클릭 시 `uc7-image-zoom` 이벤트로 50vw × 50vh 라이트박스 모달 실행.

### 상태 연동 레이아웃 & 컴포저 UX ([uc7-a2ui.css](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui.css), [uc7-a2ui-demo.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-demo.mjs))
1. **CSS 토큰 기반 레이아웃 (`#view-uc7.is-inspector-open`)**:
   - **Stream OFF (기본 2단)**: 좌측 채팅 `--uc7-chat-width: clamp(390px, 27vw, 470px)`, 우측 캔버스 `--uc7-canvas-max-width: 1280px`, `--uc7-canvas-pad-x: 28px`.
   - **Stream ON (`.is-inspector-open`, 3단)**: 좌측 채팅 `clamp(320px, 22vw, 360px)`, 우측 캔버스 `1080px` + `360px` Live Stream Drawer (`Live Stream` / `Messages` / `DataModel` / `Actions` 4개 탭).
2. **자동 높이 확장 입력창 (`<textarea id="uc7-chatInput">`) + 원형 아이콘 Send**:
   - `autoResizeChatInput()`이 입력·붙여넣기 높이를 `38px`–`160px` 사이에서 자동 조절하며 `scrollHeight <= 160`일 때는 `overflow-y: hidden`으로 불필요한 스크롤바를 숨깁니다.
   - `Enter` 전송(IME 조합 중 제외), `Shift+Enter` 줄바꿈, LG Crimson(`#A50034`) `36×36px` 원형 화살표 아이콘 `#uc7-sendBtn`.
3. **단일 Concierge 리셋 경로 (`renderConciergeHome`)**:
   - 초기 로드와 Reset(`↻`) 버튼 클릭이 동일 함수로 수렴하며, 채팅 피드·세션 ID·캔버스를 즉시 초기 `Concierge` 홈으로 복원합니다.

### 다중 포맷 내보내기 ([uc7-a2ui-export.mjs](file:///c:/Users/Peter.Kim/lg-demo-web/public/uc7-a2ui-export.mjs))
현재 화면의 live `dataModel` + `components` 스냅샷에서 JSON Pointer(`@path`)를 해석해 3종 출력으로 직렬화합니다:
- `compileA2uiSurfaceToEmailHtml`: Gmail/Outlook 호환 인라인 스타일 `<table>` HTML
- `compileA2uiSurfaceToPlainText`: 클립보드/메모장용 구조화 텍스트
- `buildStandaloneQuickPageHtml`: 인쇄/PDF 저장 버튼 포함 독립 `.html` 파일 다운로드

---

## 7. 결정론적 B2B USD 견적 · 물류 · TCO 공식 (`calculate_b2b_quote`)

프론트엔드(`calculateUc7B2bQuote`)와 백엔드(`calculate_b2b_quote`)는 동일한 수식을 사용합니다:

1. **수량 클램핑 및 단가**: `qty = clamp(int(units), 1, 500)`, `unit_price = effective_price_usd || msrp_usd || map_usd || retail_low_usd || 1999.0`
2. **볼륨 티어 할인율**:
   - `qty >= 50`: **18%** | `qty >= 20`: **15%** | `qty >= 10`: **10%** | `qty >= 5`: **5%** | `1–4대`: **0%**
3. **서비스 및 세금 합산 (USD)**:
   - `equipment_net = equipment_list * (1 - discount_rate)`
   - `install_fee = qty * {drop_ship: 0, standard: 145, white_glove: 240}`
   - `warranty_fee = qty * {standard_1yr: 0, pro_3yr: 85, pro_5yr: 160}`
   - `survey_fee = 250.0 if include_site_survey else 0.0`
   - `taxable = equipment_net + install_fee + warranty_fee + survey_fee`
   - `tax_usd = round(taxable * 0.0825, 2)` (`8.25%`) → **`totalUsd = round(taxable + tax_usd, 2)`**
4. **시중 최저가 대비 절감 / 물류 / 에너지 TCO**:
   - `retailSavingsUsd = (retail_low_usd * qty) - equipment_net`
   - `annualEnergyCostUsd = round((energy_kwh_yr || 420.0) * 0.16 * qty, 2)` (kWh당 `` `$0.16` ``)
   - `totalShippingWeightLbs = round((shipping_weight_lbs || 210.0) * qty, 1)`
   - `totalCubicFeet = round((cubic_feet || 28.0) * qty, 1)`

---

## 8. 설정 · 시크릿 · 보안 하드닝

- **설정 로딩 (`load_uc7_config`)**: `/run/secrets/uc7/a2ui.json` 우선 로드 후 환경변수 오버라이드:
  - `llm`: `endpoint`, `apiKey`, `model` (`gpt-6-luna`), `timeoutSeconds`
  - `decisionLlm`: `endpoint`, `systemOneEndpoint`(`.openai.azure.com` → `.services.ai.azure.com/providers/microsoft/v1/systemone` 자동 파생), `model` (`Decision-1`), `slotModel` (`gpt-5.4-mini`), `apiKey`
  - `skulytics`: `baseUrl`, `apiKey`, `persistLiveLookups` (`true`)
  - 일반: `sqlitePath` (`/data/uc7-a2ui/skulytics.db`), `dataRetentionTtlSeconds` (`0`), `sessionTtlSeconds`
- **보안 방어 요약**:
  - **인증**: UC3와 동일한 `verify_uc3_liam_user` Firebase Bearer 검증 공유.
  - **XSS 차단**: `renderSafeMarkdown`, `escapeHtml`, `LgProductCard` 문서 URL 스킴 검사(`https://`만 허용), 이미지 모달 URL 화이트리스트(`https://` 또는 `data:image/`).
  - **시크릿 보호**: `health` 응답은 boolean 플래그(`llmConfigured`, `decisionConfigured`)와 모델명만 노출하며 키 원문이나 헤더를 일절 기록·반환하지 않음.
