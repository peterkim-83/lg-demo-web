# UC7 Closed B2B Partner Portal × Salesforce Sales Cloud Loop — 상세 아키텍처 & 설계 명세서

> **기준 시점**: `2026-12-15` (커밋 `738a930` True Zero-Fork 통합 기준)  
> **참조 문서**: [uc7-a2ui-architecture.md](./uc7-a2ui-architecture.md) · [uc7-a2ui-design-spec.md](./uc7-a2ui-design-spec.md) · [uc7_a2ui.py](../server/uc7_a2ui.py) · [Uc7A2uiProxyRest.cls](../salesforce-app/force-app/main/default/classes/Uc7A2uiProxyRest.cls)  
> **핵심 아키텍처 원칙**: **ERP-Free, Human-in-the-Loop** — 확보된 `skulytics.db` 실데이터와 Salesforce Sales Cloud 영업사원(`Opportunity` / `Task`) 원장을 결합해, 가짜 ERP 복제 없이 북미 B2B 견적~착공 협조 업무를 완결합니다.

---

## 1. 목적 및 3-Layer 데이터 소유권 경계

본 문서는 기존 공개형 프리세일즈 스튜디오(`UC7`)를 **로그인 기반 폐쇄형 B2B 파트너 포털(Track 1: Web App 개발·검증 샌드박스)** 로 확장하고, 이후 **Salesforce App UI Bundle(`salesforceapp`, 향후 Experience Cloud B2B Partner Portal 전환 전의 독립 호스트)에 동일 스튜디오·파트너 포털 코어를 Zero-Fork 리패키징 배포(Track 2)** 하여 **Sales Cloud 영업사원 표준 `Opportunity`/`Task`와 양방향 통신**하기 위한 기준 명세서입니다.

> **채널 역할 구분 (True Zero-Fork Core + 얇은 호스트 래퍼)**:
> - **공유 코어 ([uc7-studio-app.mjs](../public/uc7-studio-app.mjs) + [uc7-studio-core.css](../public/uc7-studio-core.css))**: Copilot UI(`UC7_COPILOT_UI_CONFIG`), 5탭 파트너 셸, `</> Stream` 드로어, 0ms Shimmer 스켈레톤, SSE 블록 조립/Progressive Replay, A2UI 캔버스 전체를 단일 원천으로 소유하며 `sync-uc7-from-public.mjs`(8파일) 및 `audit-uc7-drift.mjs`(5-Gate)로 양쪽 패리티를 강제합니다.
> - **Web App (`peter-demo-3a387.web.app`)**: 빈 `#view-uc7` + `app.js` 1회 Lazy Mount + 얇은 [uc7-a2ui-demo.mjs](../public/uc7-a2ui-demo.mjs) 래퍼가 Firebase Auth, 헤더 모드 전환(`renderHeaderExtra`), 64px 레일만 주입하는 개발·단독 시연 샌드박스.
> - **Salesforce App (`salesforceapp` UIBundle)**: 무헤더 [appLayout.tsx](../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/appLayout.tsx) + 얇은 [Uc7StudioPage.tsx](../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/pages/Uc7StudioPage.tsx) + 동적 `--uc7-top-offset`(`38px` 바닥값)이 `mountUc7Studio()`를 호출하는 실전 B2B Partner Portal 호스트(Sales Cloud 표준 `Opportunity` / `Task` 직접 응대; Web App ↔ Salesforce 직접 연동 불필요).

### 3-Layer 데이터 소유권 경계표

| 계층 | 담당 주체 / 저장소 | 다루는 데이터와 기능 | 외부 ERP 협의 여부 |
|---|---|---|---|
| **Layer A: 확보된 실데이터 (Self-Service)** | OCI 불변 `skulytics.db` + 도메인 규칙 | LG `444`건(`APPLIANCE` `382` + OEM `ACCESSORY` `62`, `CORE` `397`/`STUDIO` `18`/`SIGNATURE` `29`) / 타사 `781`건(14개 브랜드, 럭셔리 7종 포함) 스펙·기준가·설치간극(`clearance_text`)·문서(`documents_json`)·인증(`certifications_json`)·2026 리베이트, 3단계 배송/설치 티어(`drop_ship`/`standard`/`white_glove`), 필수 부자재 체크리스트, MEP/법규 자문 KB (`cumulative_api_hits_tracked: 1,690`) | **불필요 (즉시 가동)** |
| **Layer B: 영업사원 확정 원장 (BSR Interaction)** | **Salesforce Sales Cloud** (`Account`, `Opportunity`, `[UC7-*]` 표준 `Task`) ↔ OCI `partner_ops.db` | 파트너 법인 매핑, 영속 프로젝트(Jobsite), 불변 견적 리비전(`quote_revision_id`), **BSR 확정 단가(SPA)·Price Lock 만료일·확인 납기/리드타임·EOL 대체 SKU 확정·기술/COI/전시/Punch-List 공식 회신** | **최소 (기존 Salesforce Org 내 완결)** |
| **Layer C: 현 단계 의도적 제외 (Drop-in Slot)** | 향후 LG NA ERP / SAP / WMS / DocuSign | 실시간 RDC 재고 원장, 여신 자동 차감, SAP 인보이스·크레딧 메모 원장, 법적 전자서명 원장 | **현 단계 제외** *(추후 BSR 수동 확정 필드를 API로 점진 대체)* |

---

## 2. 채널·진입·보안 경계 및 Zero-Fork UI 모드 (`portalRole`)

### 2.1 이중 티어 진입 & Local Preset 동결
- **비로그인 = Tier 1 공개 Trade Hub**: 기존 브라우저 내장 엔진([uc7-a2ui-presets.mjs](../public/uc7-a2ui-presets.mjs))을 Tier 1 공개 쇼케이스로 **동결**합니다(폐쇄형 포털 상태 머신을 브라우저에 이중 구현하지 않음).
- **로그인 = Tier 2 폐쇄형 Partner Portal**: **Live FastAPI 전용**으로 자동 전환됩니다. Tier 1 탐색 중(Suite BOM / RFP VE 작업 중) 로그인하면 `POST /uc7/partner/projects/promote`를 호출해 현재 작업 구성을 Tier 2 영속 프로젝트로 승격 저장합니다.

### 2.2 Zero-Fork 어댑터 슬롯 & 단일 시뮬레이터 제어 (NO `hostMode` UI 분기)
Web App에서 검증한 **스튜디오 + B2B 파트너 포털 코어([uc7-studio-app.mjs](../public/uc7-studio-app.mjs) · [uc7-partner-shell.mjs](../public/uc7-partner-shell.mjs))** 를 조건 분기 없이 Salesforce UI Bundle로 리패키징([sync-uc7-from-public.mjs](../salesforce-app/scripts/sync-uc7-from-public.mjs))하기 위해 **`hostMode` UI 분기를 제거**하고 **어댑터/슬롯(`partnerTransport`, `turnClient`, `healthClient`, `renderHeaderExtra(slotEl, studioActions)`)** 과 `destroy()` 라이프사이클만 주입합니다.

- **Transport 어댑터 경계**: 신규 `/uc7/partner/*` REST 호출은 UI 컴포넌트 내부에서 직접 `fetch()` 호출을 금지하며, 호스트별로 교체 가능한 어댑터(`FirebasePartnerTransport` vs. `SalesforceApexPartnerTransport`)를 통해서만 호출해 Salesforce CSP/LWS 및 CORS 제약을 해결합니다.
- **단일 시뮬레이터 제어 (`demoBsrSimulatorEnabled`)**:
  - 백엔드 [partner_router.py](../server/uc7_partner/partner_router.py)가 `salesforce_service_key` 호출자에 대해 `demoBsrSimulatorEnabled: False`를 반환하고, [uc7-partner-transport.mjs](../public/uc7-partner-transport.mjs)가 `transport.kind === 'salesforce_apex'`일 때 `false`로 정규화하므로 UI 분기 없이 Salesforce에서는 Web 전용 `Demo Rep Simulator`가 원천 비활성화됩니다.
  - 반면 Web 전용 컨트롤(Google 로그인·Local Preset 전환·Fold 버튼)은 [uc7-a2ui-demo.mjs](../public/uc7-a2ui-demo.mjs)의 `renderHeaderExtra` 슬롯에서만 렌더링되고, Salesforce는 [Uc7StudioPage.tsx](../salesforce-app/force-app/main/default/uiBundles/salesforceapp/src/pages/Uc7StudioPage.tsx)의 `LG Commercial Live` 배지만 주입하며 Sales Cloud `Opportunity` / `Task` 링크와 live 업데이트를 표시합니다.
  - 관리자/데모 환경에서의 페르소나 전환은 `X-UC7-Service-Key` 프록시 + `?persona=`(`demo_persona_key`) 기반으로 단순하게 유지합니다.

### 2.3 서버 권위적 파트너 프로필 & 3대 데모 페르소나
- **권위적 로딩**: 클라이언트는 계약 단가·여신·면세 여부를 절대 전송하지 않으며(허용 데모 계정에서만 `demo_persona_key` 전달), 서버가 `partner_ops.db`에서 `partner_type`, `sf_account_id`, `resale_cert_verified`, `reference_discount_band`, 조회 스코프를 권위적으로 로드합니다.
- **3대 데모 페르소나 (허용 계정 전용 스위처 + 독립 리셋)**:
  1. **Multi-Family Builder** (`builder_vp`): 신축 다세대 발주·Price Lock·공정별 납기 협의 중심 (`resale_cert_verified = false` 또는 프로젝트별 설정).
  2. **Property Manager** (`property_mgr`): 다수 단지 유지보수·단납기 대체·COI/Punch-List 신속 대응 중심.
  3. **Contract Distributor** (`contract_dist`): 멀티 브랜드 RFP VE·`Bill-To`/`Ship-To` 분리·`resale_cert_verified = true`·유통사 마크업 제안서 내보내기 중심.
- 각 페르소나에는 시연 즉시 확인 가능한 **`Draft` / `Pending BSR` / `BSR Confirmed`** 상태 프로젝트 3건이 사전 시드되며, `POST /uc7/partner/demo/reset`은 카탈로그 DB(`skulytics.db`)를 건드리지 않고 `partner_ops.db`만 초기화합니다.

### 2.4 Tier 1 → Tier 2 승격 시 서버 재그라운딩 계약 (`POST /uc7/partner/projects/promote`)
- **위험 차단**: 브라우저 내장 Local Preset의 정적 가격·스펙이 서버 DB로 유입되는 것을 막기 위해, 승격 요청 페이로드는 **식별자와 구성 의도만 허용**합니다.
  - 허용 입력: `selected_skus[]`, `unit_mix_spec[]` (평형/세대수/슬롯 SKU), `rfp_targets[]` (타사 SKU·브랜드/수량), `delivery_tier` (`drop_ship` | `standard` | `white_glove`), `project_name`, `jobsite_zip`, `construction_phase`.
  - **서버 재그라운딩**: 서버가 모든 SKU·가격·치수·설치간극·문서·인증·리베이트를 `skulytics.db`에서 재조회해 검증한 뒤 `partner_projects`와 초기 `project_quote_revisions`(`rev 1`)를 생성합니다.

### 2.5 AuthN / AuthZ 매트릭스

| 엔드포인트 그룹 | 허용 인증 (`verify_uc7_caller` / `verify_partner_caller`) | 차단 및 격리 규칙 |
|---|---|---|
| `POST /uc7/a2ui/turn` | Firebase Bearer, `X-UC7-Service-Key`, `uc7sf.*` Stream Token | `uc7sf.*`는 Direct SSE 턴 스트리밍 전용 유지 |
| `/uc7/partner/me`, `/projects*`, `/requests` (조회·제출), `/eol-substitutes`, `/demo/reset` | Firebase Bearer 또는 `X-UC7-Service-Key` (+ `?persona=`) | `uc7sf.*` Stream Token 접근 차단 (`403`); 파트너 계정(`partner_account_id` 또는 `?persona=` 지정 데모 페르소나) 스코프 조회·수정 |
| `POST /uc7/partner/requests/{id}/confirm`, `POST /uc7/partner/requests/{id}/link-sf` | **`X-UC7-Service-Key` 전용** *(Web 단독 시연용 `/confirm`은 격리 Admin 플래그)* | 일반 Firebase 바이어 토큰 차단 (`403`); Salesforce App에서는 `Uc7PartnerLinkQueueable`이 `/link-sf`만 호출해 Sales Cloud `Opportunity`/`Task` ID를 역기록하고, 영업사원은 Sales Cloud 표준 화면에서 응대 |

---

## 3. 화면 밀도, 레이아웃 및 A2UI v1.0 역할 분리

### 3.1 콤팩트 2단 고정 Portal Shell (`<= 80px` 헤더 높이) & 반응형 보정
- `1280×720`~`1920×1080` 해상도에서 작업 캔버스 세로 공간을 확보하기 위해 상단 2단 고정 헤더 총 높이를 **`80px` 이하**로 제한합니다.
  - **Row 1 (Partner Context Strip)**: 법인명, Partner Type 배지, `Est. Tax / Resale` 배지, 전담 Sales Rep 이름, (허용 계정 전용) 페르소나 스위처, `Save Tier 1` 및 `Demo Reset` 버튼.
  - **Row 2 (5대 업무 탭)**: `My Desk` · `Projects & BOM` · `Submittals` · `Sales Rep Requests` · `A2UI Workspace`.
- `<= 1360px` 해상도에서는 `.is-inspector-open` 시 우측 `</> Stream` 드로어가 `.uc7-drawer-backdrop` 딤 오버레이(`box-shadow`)로 동작하며, `<= 1120px`에서는 파트너 컨텍스트 바가 줄바꿈되어 `Sales Rep` / `Persona` / `Demo Reset` 겹침·잘림을 방지합니다.

### 3.2 좌측 AI Copilot ↔ 우측 Portal/A2UI 양방향 연동 & 0ms Shimmer FFTV
- **자동 컨텍스트 동기화**: 매 채팅 턴마다 우측 활성 탭(`my_desk` | `projects_bom` | `submittals` | `bsr_requests` | `a2ui_canvas`), `active_project_id`, `quote_revision_id`를 `workspace_context`로 전달합니다.
- **0ms 즉각 Shimmer & Progressive SSE**: 파트너 탭에서 질문 전송 즉시 `#uc7-shimmerOverlay`(경과 타이머)와 좌측 `.uc7-thinking-dots`를 표시하고, `ADVISORY` (`ui_action: "preserve"`) 응답이면 기존 파트너 탭을 무손실 복원합니다. SQLite 그라운딩 이후에는 서버 55ms 블록 웨이브(`_split_a2ui_messages_into_waves`; 비-SSE 폴백 시 30ms `createProgressiveReplayScheduler`)로 순차 렌더링합니다.
- **2단계 도메인 라우팅 게이트**: `Decision-1` 호출 시 `workspace_context`를 제약으로 함께 전달해 1단계 도메인 게이트(`SPEC_QUOTE` / `COLLAB_REQUEST` / `ADVISORY`)로 먼저 분기한 뒤 하위 블루프린트를 선택해 의도 충돌을 방지합니다.
- **탭 전환 및 수동 새로고침 기반 최신화**: `Sales Rep Requests` 탭 전환 및 헤더 `↻ Sync` 시 `GET /partner/requests`를 호출해 Sales Cloud 표준 `Task`/`Opportunity`의 최신 상태·코멘트·금액 변경사항을 즉시 병합 표시합니다(상시 5초 자동 Polling 없음).

### 3.3 A2UI v1.0 카탈로그 슬림 상한 (커스텀 17종 + 기본 18종 = 총 35종)
- 고정 탐색·목록 UI(상단 헤더, 프로젝트 목록, 요청 티켓 타임라인)는 정적 REST 뷰로 가볍게 유지하고, A2UI 캔버스는 AI 판단·시뮬레이션·비교 구간에만 집중합니다.
- **커스텀 컴포넌트 (17종) & 기본 오버라이드 (3종)**:
  1. `SubmittalReadinessBoard`: `skulytics.db` 실측 문서·간극·인증 기반 Submittal Gap Audit 및 원클릭 Submittal Binder 내보내기 + 누락 항목 `[UC7-TECH]` 요청 연결.
  2. `BsrCollabRequestComposer`: 5대 구조화 Sales Rep 협조 요청 작성 폼 및 확정 전/후 Diff 비교 카드.
  3. **기본 카탈로그 3종 UX 오버라이드**: `DateTimeInput` → `LgEnglishDateTimeInput`(영문 달력), `TextField` → `LgDeferredTextField`, `Slider` → `LgNumericSlider`(양방향 숫자 키인 + `validateSliderNumericInput` Min/Max Cap 검증 및 액션 제출 차단).
- **기존 Surface 확장 우선**: 필수 설치 부자재 체크리스트, 3단계 배송 등급(`drop_ship`/`standard`/`white_glove`), `Bill-To`/`Ship-To` 표기, `Reference Budget` vs. `LG Confirmed` 가격 Diff는 기존 견적 Surface 확장을 우선 적용합니다.
- **테스트 동기화 완료 기준**: 백엔드 `LG_CUSTOM_COMPONENT_NAMES`(17종), 프론트엔드 `lgB2bCatalog`(17종 + 기본 오버라이드 3종), 그리고 [tests/uc7-a2ui-demo.test.mjs](../tests/uc7-a2ui-demo.test.mjs)의 실제 `@a2ui/web_core` `STRICT_VALIDATION` 테스트를 동시 통과해야 합니다.

---

## 4. B2B 도메인 비즈니스 규칙 및 Zero-Hallucination 계약

### 4.1 영속 프로젝트 & 불변 리비전 (`quote_revision_id`)
- 프로젝트 단위 관리 필드: `project_name`, `jobsite_zip`, `construction_phase` (`Bidding` | `Rough-In` | `Trim-Out`), `target_trim_out_date`, `bill_to_json`, `ship_to_json`.
- BSR 협조 요청을 제출하면 현재 BOM·RFP VE·부자재·배송 등급·참고 견적 합계가 **불변 스냅샷(`quote_revision_id`)** 으로 동결됩니다. 이후 사양이나 수량을 변경할 때는 기존 리비전을 덮어쓰지 않고 신규 Revision(`revision_no + 1`)을 발행합니다.

### 4.2 가격·세금·Price Lock 상태 머신 & Drop-in 인터페이스 (`pricing_provider.py`)
1. **가격 상태 머신**:
   - `REFERENCE_ESTIMATE`: **`Reference Budget Estimate (Non-Binding)`** 배지 + `skulytics.db` 기준가 + 파트너 유형별 참고 할인밴드 표시.
   - `BSR_CONFIRMED`: **`BSR Confirmed (Price Locked until YYYY-MM-DD)`** 배지 + 확정 전/후 Diff 표시.
   - `PRICE_LOCK_EXPIRED`: 별도 배치 작업 없이 **조회 시점 계산(Read-time derived: `price_lock_expires_at < today`)** 으로 **`Price Lock Expired (Re-confirmation Required)`** 상태로 자동 전이.
2. **면세(Tax) 권위 규칙**: 임의 클라이언트 토글이 아니라 서버 파트너 프로필의 `resale_cert_verified` 값을 권위적 기본값으로 적용(`true` → `Tax $0`, `false` → 표준 추정세율)하며, *"최종 세액은 ERP 인보이스 발행 시 확정"* 안내를 고정 표기합니다.
3. **Drop-in 추상화**: `PricingProvider` 인터페이스(`get_quote_pricing(partner_account, line_items, delivery_tier)`)로 분리하여 향후 LG NA ERP 단가표 API 연동 시 참고 할인밴드 구현체만 교체할 수 있습니다.

### 4.3 필수 설치 부자재 & Submittal Gap Audit (Zero-Hallucination)
- **필수 설치 부자재 체크리스트**: 카테고리별 누락 빈발 키트(레인지/건조기 3·4-Prong 전원 코드, 가스/급수 연결 호스, 세탁기 스태킹 키트, 빌트인 트림 키트)를 자동 연결하되, `skulytics.db`에 실측 단가가 없는 항목은 임의 가격 생성 없이 **`$0 / TBD (BSR Quote Verification Required)`** 로 표시합니다.
- **Submittal Gap Audit**: `skulytics.db`의 `documents_json`, `clearance_text`, `certifications_json`, `ada_compliant`, `energy_kwh_yr` 실측 데이터를 검사해 SKU별 **`Attached`** vs. **`Missing → BSR Verification Required`** 상태를 명확히 드러내고, 누락된 BABA·208V·도면 확인은 즉시 `[UC7-TECH]` 요청으로 넘깁니다.

### 4.4 EOL / 납기 대체 SKU AI 탐색 규칙
- **엄격한 컷아웃 및 사양 제약**:
  - **폭 초과 금지 (`candidate.width_in <= target_width_in`)** (절대 `+1in` 허용 금지 — 현장 컷아웃 불가 방지).
  - 동일 `category`, 동일 `fuel_type`, 동일 `venting_type`, ADA 요구 시 `ada_compliant == 1` 필수 일치.
  - `skulytics.db` 실측 가격/치수/소음(`noise_dba`)/전력(`energy_kwh_yr`) 델타만 제시하며, **최종 승계 확정은 BSR 권한**으로 고정합니다.

### 4.5 5대 구조화 BSR 협조 요청 & 유통사 이중 제안서
- **5대 요청 유형**:
  1. `SPA` (`[UC7-SPA]`): 경쟁사 VE(`RFP_VE_BOARD`) 근거 + BOM 기반 프로젝트 가격 보호(Price Lock) 및 특별단가 요청.
  2. `EOL` (`[UC7-EOL]`): 목표 Trim-Out 일정 기준 납기 확인 및 단종 모델 후속 승계 확정 요청.
  3. `TECH` (`[UC7-TECH]`): 208V 전기 용량(Derating), ADA 접근성, BABA 원산지 등 기술·규제 확인서 요청.
  4. `COI` (`[UC7-COI]`): 현장 반입·COI(보험증명서)·하역 도크/리프트게이트 조건 사전 협의.
  5. `DISP` (`[UC7-DISP]`): 모델하우스/디자인센터 전시 지원 또는 준공 직전 Punch-List 긴급 교체.
- **유통사 이중 제안서 내보내기** ([uc7-a2ui-export.mjs](../public/uc7-a2ui-export.mjs) 확장):
  - `Internal Cost View`: LG 참고가 및 BSR 확정 매입가 표시.
  - `Client Proposal View`: 유통사 마크업 `%` 적용, LG 매입원가 완전 마스킹, `Bill-To`(유통사) / `Ship-To`(빌더 현장) 분리 표기.

---

## 5. Phase 0 백엔드 Strangler 구조, `partner_ops.db` DDL 및 `/uc7/partner/*` API 명세

### 5.1 Strangler 패키지 분리 (`server/uc7_partner/`)
기존 [server/uc7_a2ui.py](../server/uc7_a2ui.py)(12,162줄)의 `router` 및 모든 public 심볼은 호환 파사드로 유지해 기존 `test_uc7_a2ui.py` 및 확장 `test_uc7_partner.py`(합산 **Pytest 60건** / **Node 36건** / **Vitest 2건** / **Apex 14건**)를 무중단 통과시키고, 신규 폐쇄형 포털 로직은 아래 패키지로 완전 분리합니다.

```text
server/
  uc7_a2ui.py                 # 기존 호환 파사드 + 2단계 workspace_context 라우팅 연계
  uc7_partner/
    __init__.py
    partner_db.py             # partner_ops.db WAL 연결, 스키마 초기화, 데모 시드/리셋
    pricing_provider.py       # Drop-in PricingProvider, 부자재/배송등급 계산, Price Lock 만료 판정
    submittal_audit.py        # skulytics.db 실측 기반 Submittal Gap Audit & Binder 페이로드
    collab_service.py         # 영속 프로젝트/리비전 승격(Re-grounding), EOL 탐색, 5대 BSR 요청/확정
    partner_router.py         # /uc7/partner/* FastAPI APIRouter
```

### 5.2 `/data/uc7-a2ui/partner_ops.db` DDL (WAL + Busy Timeout)
Gunicorn 4-워커 동시성 안전을 위해 모든 연결은 `PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;`을 강제 적용합니다.

```sql
CREATE TABLE IF NOT EXISTS partner_accounts (
    partner_account_id TEXT PRIMARY KEY,
    demo_persona_key TEXT UNIQUE,
    owner_uid TEXT,
    company_name TEXT NOT NULL,
    partner_type TEXT NOT NULL CHECK (partner_type IN ('Multi-Family Builder', 'Property Manager', 'Contract Distributor')),
    tax_id_masked TEXT,
    resale_cert_verified INTEGER NOT NULL DEFAULT 0,
    reference_discount_band TEXT NOT NULL,
    reference_discount_pct REAL NOT NULL DEFAULT 0.0,
    assigned_bsr_name TEXT NOT NULL,
    assigned_bsr_email TEXT NOT NULL,
    sf_account_id TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS partner_projects (
    project_id TEXT PRIMARY KEY,
    partner_account_id TEXT NOT NULL REFERENCES partner_accounts(partner_account_id),
    project_name TEXT NOT NULL,
    jobsite_zip TEXT NOT NULL,
    construction_phase TEXT NOT NULL CHECK (construction_phase IN ('Bidding', 'Rough-In', 'Trim-Out')),
    target_trim_out_date TEXT,
    bill_to_json TEXT NOT NULL DEFAULT '{}',
    ship_to_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PENDING_BSR', 'BSR_CONFIRMED', 'PRICE_LOCK_EXPIRED')),
    active_revision_id TEXT,
    sf_opportunity_id TEXT,
    sync_status TEXT NOT NULL DEFAULT 'PENDING_SF' CHECK (sync_status IN ('PENDING_SF', 'SYNCED', 'RECONCILE_NEEDED')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_quote_revisions (
    quote_revision_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES partner_projects(project_id),
    revision_no INTEGER NOT NULL,
    pricing_status TEXT NOT NULL CHECK (pricing_status IN ('REFERENCE_ESTIMATE', 'BSR_CONFIRMED', 'PRICE_LOCK_EXPIRED')),
    delivery_tier TEXT NOT NULL CHECK (delivery_tier IN ('drop_ship', 'standard', 'white_glove')),
    line_items_json TEXT NOT NULL,
    accessories_json TEXT NOT NULL DEFAULT '[]',
    rfp_context_json TEXT NOT NULL DEFAULT '{}',
    reference_subtotal_usd REAL NOT NULL,
    tax_usd REAL NOT NULL,
    reference_total_usd REAL NOT NULL,
    confirmed_total_usd REAL,
    price_lock_expires_at TEXT,
    confirmed_delivery_eta TEXT,
    frozen_at TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (project_id, revision_no)
);

CREATE TABLE IF NOT EXISTS bsr_collab_requests (
    request_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES partner_projects(project_id),
    quote_revision_id TEXT NOT NULL REFERENCES project_quote_revisions(quote_revision_id),
    request_type TEXT NOT NULL CHECK (request_type IN ('SPA', 'EOL', 'TECH', 'COI', 'DISP')),
    status TEXT NOT NULL CHECK (status IN ('OPEN', 'IN_REVIEW', 'CONFIRMED', 'COUNTER_OFFERED', 'DECLINED')),
    subject TEXT NOT NULL,
    buyer_payload_json TEXT NOT NULL,
    bsr_response_json TEXT NOT NULL DEFAULT '{}',
    create_idempotency_key TEXT UNIQUE,
    confirm_idempotency_key TEXT UNIQUE,
    sf_opportunity_id TEXT,
    sf_request_id TEXT,
    sync_status TEXT NOT NULL DEFAULT 'PENDING_SF' CHECK (sync_status IN ('PENDING_SF', 'SYNCED', 'RECONCILE_NEEDED')),
    confirmed_by TEXT,
    confirmed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS partner_audit_log (
    audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    detail_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);
```

### 5.3 `/uc7/partner/*` REST API 계약표

| Method & Path | Auth | 핵심 요청 / 응답 및 규칙 |
|---|---|---|
| `GET /uc7/partner/me` | Firebase / Service Key | 쿼리 `?persona=...`(허용 데모 계정 전용)로 권위적 파트너 프로필, 허용 페르소나 목록, 요약 카운트 반환 |
| `POST /uc7/partner/demo/reset` | 허용 데모 계정 / Service Key | `partner_ops.db`만 초기화 후 3대 페르소나 × 3건(`Draft`/`Pending`/`Confirmed`) 재시드 (`skulytics.db` 무변경); Salesforce 경유 시 `Uc7A2uiProxyRest.cls`가 `[UC7]`/`[REQ-`/`[PRJ-` 데모 `Task`/`Opportunity`도 일괄 정리 |
| `GET /uc7/partner/projects` | Firebase / Service Key | 현재 파트너 계정 스코프 프로젝트 + 활성 리비전·Price Lock 만료 자동 판정 결과 반환 |
| `POST /uc7/partner/projects` | Firebase / Service Key | 신규 빈 프로젝트 또는 직접 지정 SKU 기반 프로젝트 생성 |
| `POST /uc7/partner/projects/promote` | Firebase / Service Key | Tier 1 → Tier 2 승격. SKU·유닛믹스·RFP 타겟·배송등급만 수신 후 **`skulytics.db` 서버 재그라운딩** 수행 |
| `GET /uc7/partner/projects/{project_id}` | Firebase / Service Key | 프로젝트 상세, 전체 리비전 목록, BSR 요청/확정 이력 |
| `PATCH /uc7/partner/projects/{project_id}` | Firebase / Service Key | 현장명, ZIP, 공정 단계, `bill_to`/`ship_to` 메타 수정 |
| `POST /uc7/partner/projects/{project_id}/revisions` | Firebase / Service Key | 불변 리비전(`rev N+1`) 신규 발행 (기존 동결 리비전 덮어쓰기 금지) |
| `GET /uc7/partner/projects/{project_id}/submittal-audit` | Firebase / Service Key | `skulytics.db` 실측 기반 SKU별 문서·간극·ADA·ENERGY STAR·BABA Gap Audit 반환 |
| `GET /uc7/partner/requests` | Firebase / Service Key | 활성 파트너 계정(`partner_account_id` + `?project_id=`) 요청 목록 반환. Salesforce App 경유 시 Apex가 Sales Cloud 표준 `Task`/`Opportunity` 최신 상태·코멘트·금액을 실시간 병합 |
| `POST /uc7/partner/requests` | Firebase / Service Key | 5대 Sales Rep 요청 생성 + 대상 `quote_revision_id` 동결(`frozen_at` 기록), `sync_status='PENDING_SF'`, `create_idempotency_key` 저장·중복 방지 + Salesforce Outbound용 프로젝트/계정/기준금액 메타 반환 |
| `POST /uc7/partner/requests/{request_id}/confirm` | **`X-UC7-Service-Key` / 격리 Admin 플래그** | Web 단독 시연용 Simulator 확정. `TECH`/`COI`/`DISP` 등 비가격 요청에서 `confirmed_total_usd` 생략 시 기존 확정가/Price Lock 보존 또는 `confirmed_total_usd=None` & `REFERENCE_ESTIMATE` 유지 |
| `POST /uc7/partner/requests/{request_id}/link-sf` | **`X-UC7-Service-Key` 전용** | Salesforce `Opportunity`/`Task` DML 커밋 후 `sf_opportunity_id`, `sf_request_id` 역기록 및 `sync_status = 'SYNCED'` 전환 (멱등 처리) |
| `POST /uc7/partner/eol-substitutes` | Firebase / Service Key | `skulytics.db` 기반 컷아웃 폭 이하(`<= width_in`) + 동일 카테고리·연료·배기·ADA 대체 SKU 후보 반환 |

---

## 6. Track 2 Salesforce Option A (`Opportunity` + `[UC7-*]` `Task`) 네이티브 양방향 통신

### 6.1 Salesforce 표준 오브젝트 매핑 (Custom Object 미사용)

| 도메인 엔티티 | Salesforce 표준 오브젝트 | 매핑 및 멱등성 규칙 |
|---|---|---|
| **파트너 법인** | `Account` | Bulk SOQL 3단계 실존 검증(`sf_account_id` → `Account.Name` 정확 매칭 → 미존재 시 `null` 안전 처리) |
| **파트너 프로젝트** | `Opportunity` | `AccountId` 연결, **`Name` 결정론적 Prefix 키 필수**: `[<project_id>][UC7] <project_name>` (동일 프로젝트 복수 요청 시 `Opportunity` 중복 생성 방지), `StageName`, `Amount = reference_total_usd > 0`, `CloseDate = target_trim_out_date ?? Date.today().addDays(90)` |
| **5대 Sales Rep 협조 요청** | `Task` (`WhatId = Opportunity.Id`) | **`Subject` 결정론적 Prefix 키 필수**: `[<request_id>][UC7-<TYPE>] <ProjectName> — <Summary>` (`LIKE '[REQ-...]%'` 인덱스 친화적 SOQL 조회)<br>**`Description` 무결성**: JSON 덤프 대신 사람이 읽는 요약 + `Request ID` / `Quote Revision ID` 참조 메타만 기록<br>`Status`: `Not Started` / `In Progress` / `Waiting on someone else` / `Completed` (영업사원이 Sales Cloud 표준 화면에서 직접 업데이트) |

### 6.2 Partner → Sales Cloud Outbound (`POST /partner/requests`)
Salesforce App 내 포털에서 파트너가 협조 요청을 제출하면 **`Uncommitted work pending` 없이** Sales Cloud 영업사원 업무 레코드를 즉시 생성합니다.

```mermaid
sequenceDiagram
    autonumber
    participant Partner as "B2B Partner (Salesforce App UIBundle)"
    participant Apex as "Uc7A2uiProxyRest (Apex)"
    participant OCI as "OCI /uc7/partner/*"
    participant SF as "Sales Cloud DB (Opp / Task)"
    participant Q as "Uc7PartnerLinkQueueable"

    Partner->>Apex: "POST /uc7/a2ui/partner/requests (?persona=...)"
    Apex->>OCI: "1. Callout FIRST: POST /uc7/partner/requests (X-Salesforce-User)"
    alt "OCI 201 Created"
        OCI-->>Apex: "Created Request + Project/Account/RefTotal Metadata"
        Apex->>SF: "2. Dedup Prefix SOQL (Opp [PRJ-...] & Task [REQ-...]) + DML Insert"
        Apex->>Q: "3. Enqueue Single Queueable(Database.AllowsCallouts)"
        Q->>OCI: "4. POST /uc7/partner/requests/{id}/link-sf (sf_opportunity_id, sf_request_id -> SYNCED)"
        Apex-->>Partner: "201 Created + Lightning Opportunity/Task URLs"
    else "OCI 4xx / 5xx"
        Apex-->>Partner: "Return Error (0 Salesforce DML)"
    end
```

### 6.3 Sales Cloud → Partner Return Path (`GET /partner/requests`)
영업사원이 Sales Cloud 표준 `Opportunity` / `Task` 화면에서 `Task.Status`(예: `Completed`, `In Progress`, `Waiting on someone else`)나 코멘트(`Description`)·단계(`StageName`)·금액(`Amount`)을 갱신하면, 파트너가 포털에서 `Sales Rep Requests` 탭을 열거나 `↻ Sync`를 누를 때 읽기 전용으로 즉시 병합 반영됩니다.

```mermaid
sequenceDiagram
    autonumber
    participant Rep as "LG Sales Rep (Sales Cloud Opportunity/Task)"
    participant SF as "Sales Cloud DB"
    participant Partner as "B2B Partner (Salesforce App UIBundle)"
    participant Apex as "Uc7A2uiProxyRest (Apex)"
    participant OCI as "OCI /uc7/partner/*"

    Rep->>SF: "Update Task (Status='Completed', Description=Notes) / Opp (StageName, Amount)"
    Partner->>Apex: "Open Sales Rep Requests or Click Sync -> GET /uc7/a2ui/partner/requests"
    Apex->>OCI: "1. Callout: GET /uc7/partner/requests (?persona=...)"
    OCI-->>Apex: "Partner Requests List"
    Apex->>SF: "2. Read-Only Bulk SOQL: Task + Opportunity (0 DML)"
    Apex-->>Partner: "3. Merged Requests + sf_sales_cloud_update + Task/Opp Lightning URLs"
```

---

## 7. 단계별 실행 로드맵 및 검증 게이트

| 단계 | 목표 | 핵심 구현 범위 & 완료 기준(Exit Gate) |
|---|---|---|
| **Track 1 — Phase 0** | 안전한 백엔드·DB·모듈 기반 확보 | `server/uc7_partner/` 패키지 분리 (`partner_db.py`, `pricing_provider.py`, `submittal_audit.py`, `collab_service.py`, `partner_router.py`), `partner_ops.db` WAL 분리 및 데모 리셋, `/uc7/partner/*` API, `FirebasePartnerTransport` |
| **Track 1 — Phase 1** | Web App 검증 샌드박스 완성 | `hostMode: "web"` 콤팩트 2단 헤더(`<= 80px`), 영속 프로젝트/리비전, Tier 1→2 승격 서버 재그라운딩, 부자재(`$0/TBD`)·배송등급 견적, EOL 폭 이하 대체 추천, `SubmittalReadinessBoard` + `BsrCollabRequestComposer`(A2UI 2종 상한), 유통사 이중 내보내기, Web 단독 Demo Rep Simulator (`TECH`/`COI`/`DISP` 비가격 가드 포함)<br>**게이트**: `pytest` + `node --test` 전체 통과 |
| **Track 2 — Phase 2** | Salesforce App 리패키징 & Sales Cloud 양방향 통신 | `uc7-partner-shell.mjs`(`rootEl` + `destroy()` + `hostMode: "salesforce"` + Polling 제거) Zero-Fork 동기화, `Uc7A2uiProxyRest.cls` 파트너 포털 프록시·`POST /partner/requests`(Callout-before-DML Opp/Task 생성 + `Uc7PartnerLinkQueueable`)·`GET /partner/requests`(Sales Cloud Return Path 병합)<br>**게이트**: `Uc7A2uiProxyRestTest.cls` + Vitest + `asset3-dev` Org 배포 및 E2E 왕복 검증 통과 |
| **HS B2B — Wave A (0-Hit)** | 기보유 실데이터 자산·3대 버그 수정 & Vendor-Agnostic 어댑터 | `CatalogDomainAdapter` 신설, 3대 버그 수정(ADA +15 복구·인증 화이트리스트 정제·`recommended_packages` 키 일치), `skulytics.db` 0-hit 마이그레이션, `recommended_packages`·`type_relation`·`color_relation` BOM 인라인 스왑(Draft 즉시 갱신 / 동결 `Rev N+1` 분기) + A2UI Action Fast-Path, Submittal 2.0 3상태(`Verified`/`N/A`/`Missing`) + `baba_required` 영속 토글, 실측 물류 합계 & `[UC7-COI]` 자동 첨부, 보증/2026 리베이트 요약, `scripts/deploy-uc7-oci.ps1`<br>**게이트**: Pytest + Node + Vitest + Apex 테스트 + OCI `--migrate-local-only` + `asset3-dev` `PATCH` 실측 검증 통과 |
| **HS B2B — Wave B / B+ (Target Cache & Stage 1–2 보강)** | 오프라인 타겟 캐싱 + Stage 0(0-Hit 버그 3건 수정) → Stage 1(15 hits 탐침) → Stage 2(115 hits 타겟 보강) | 실측 LG OEM 부자재(`62`건 `ACCESSORY`, 0% 자동 할인 / 누락 시 `$0/TBD` 폴백) + `replaced_sku` 딕셔너리 정규화(20건)로 `OFFICIAL_SUCCESSOR` 1순위 승계 활성화 + `LG Studio`(`18`)/`LG Signature`(`29`) (`brand_tier` 격리, 동일 `subcategory` 강제 Good/Better/Best 업그레이드, 럭셔리 RFP VE `STUDIO`/`SIGNATURE` 매칭 & `0% Auto / Sales Rep SPA` 적용, SKS·Bosch Benchmark Zero-Hallucination 가드레일)<br>**실측 결과**: Wave B `520 hits` + Stage 1–2 `130 hits` (`15`+`115 <= 500` 캡, `cumulative_api_hits_tracked: 1,690`), `lg_products=444` / `competitor_refs=781` (런타임 API 0회 유지) |
| **True Zero-Fork 통합 · FFTV & UX 보강 (`fe821ac` → `738a930`)** | 스튜디오 셸 단일 원천화, 스트리밍 체감, Salesforce 뷰포트·슬라이더 완성 | `uc7-studio-app.mjs` 단일 코어(`renderHeaderExtra` 슬롯·`demoBsrSimulatorEnabled` 단일 제어·`AbortController`+`destroy()`), CSS 3분할(`uc7-studio-core.css` + `uc7-web-host.css` + `uc7-sf-host.css`), `audit-uc7-drift.mjs` 5-Gate `prebuild` 강제, 0ms `#uc7-shimmerOverlay` + 55ms SSE 블록 웨이브 + `_strip_patch_markers` / `stripInternalStreamMarkers`, `LgNumericSlider` 양방향 숫자 입력+Max Cap 검증, 무헤더 `appLayout.tsx` + 동적 `--uc7-top-offset`(`38px` 바닥값)<br>**게이트 (`738a930`)**: **Pytest 60 · Node 36 · Vitest 2 · Apex 14 PASS · `audit:uc7` 5/5 PASS · `eslint` 0 errors** |

---

## 8. HS B2B 도메인 확장 — Wave A (0-Hit) & Wave B (오프라인 타겟 캐싱) 상세 명세

### 8.1 Q1~Q6 아키텍처 결정 요약 및 실행 전략
- **2-Wave 분리 원칙**: 외부 API 호출 **0회**인 **Wave A**를 먼저 완결·배포·검증한 뒤, Skulytics 계정 콘솔의 실잔여 쿼터(목표 `>= 500 hits`)를 확인하고 **Wave B** 오프라인 타겟 캐싱을 실행합니다. 런타임 턴 처리 중 외부 API 호출은 여전히 `0`회를 원칙으로 합니다.
- **Vendor-Agnostic 정규화 경계 (`server/uc7_partner/catalog_adapter.py`)**: 향후 LG전자 자체 MDM/PIM으로 전환 시 SQLite 원시 스키마에 종속되지 않도록 `CatalogDomainAdapter`가 `item_role`, `brand_tier`, `lifecycle`, `mep_spec`, `logistics_spec`, `warranty_summary`, `documents_grouped`, `certifications_clean`, `relations`를 표준 도메인 객체로 정규화합니다. 구형/임시 테스트 DB 호환을 위해 `PRAGMA table_info(lg_products)` 기반 폴백을 강제합니다.
- **원자적 동결 분기 상태 머신 (`mutation_mode = "draft_in_place_or_fork"`)**:
  - 모든 BOM 변경(`create_revision`) 및 협업 요청 동결(`create_collab_request`)은 `_run_immediate_tx()` 내부에서 직렬화해 동시성 경합을 차단합니다.
  - 활성 리비전이 Mutable Draft(`frozen_at IS NULL AND pricing_status = 'REFERENCE_ESTIMATE'`)이면 동일 리비전을 즉시 갱신하고 서버가 `skulytics.db` 기준으로 단가·부자재·물류를 재그라운딩합니다.
  - 활성 리비전이 동결(`frozen_at IS NOT NULL` 또는 `BSR_CONFIRMED`) 상태이면 **기존 리비전과 확정 이력은 `revisions[]`에 불변 보존**하고, 신규 `Rev N+1`(`pricing_status='REFERENCE_ESTIMATE'`, `confirmed_total_usd=NULL`, `price_lock_expires_at=NULL`)을 생성하며 **`partner_projects.status = 'DRAFT'`로 전이**합니다.
- **A2UI 컴포넌트 상한 유지**: 신규 커스텀 컴포넌트는 추가하지 않으며(17종 / 총 35종 유지), A2UI 캔버스 내 패키지 편입(`apply_official_package`)·형제 스왑(`swap_variant_sku`)은 표준 `Button` + `_execute_action_fast_path`로 처리합니다.

### 8.2 Wave A 스키마 무중단 마이그레이션 & 3대 버그 수정
1. **`skulytics.db` 비파괴 확장 (`--migrate-local-only`, 0 API hits)**:
   - `DROP`/`TRUNCATE`/일괄 `DELETE` 없이 `ALTER TABLE lg_products ADD COLUMN`으로 `item_role TEXT DEFAULT 'APPLIANCE'`, `brand_tier TEXT DEFAULT 'CORE'`, `upc TEXT`, `discontinued_at TEXT`, `successor_sku TEXT` 추가.
   - `sync_meta.cumulative_api_hits_tracked` 누적 카운터 도입(`stage2_api_hits_used` 초기 승계).
   - **3대 버그 수정**:
     1. `lg_product_specs`의 `ADA Compliant = Yes`를 통합 반영해 `ada_compliant` **+15건 복구**(37→52건, 파서도 영구 교정).
     2. `certifications_json`에 혼입된 마케팅 문구를 화이트리스트(`ENERGY STAR`, `ADA Compliant`, `UL Listed`, `NSF`, `CEE`, `BABA`)로 정제.
     3. [uc7_a2ui.py](../server/uc7_a2ui.py#L6488)의 `recommended_packages` 키 불일치(`r.get("sku")` → `pkg.get("name")` + `sku_list[].sku`) 수정.
2. **`partner_ops.db` 무중단 마이그레이션 (`init_partner_db()`)**:
   - `partner_projects`에 `baba_required INTEGER NOT NULL DEFAULT 0` 추가 (`PATCH /uc7/partner/projects/{id}` 및 Salesforce `POST .../metadata` 폴백 경로 지원).
   - `project_quote_revisions`에 `selected_oem_accessories_json TEXT NOT NULL DEFAULT '[]'` 및 `pricing_breakdown_json TEXT NOT NULL DEFAULT '{}'`(Wave B 3분할 소계의 동결 스냅샷 불변 보존용) 추가.

### 8.3 Submittal 2.0 3상태 정규화 & 물류·보증/리베이트 규칙
- **3상태 판정 (`Verified` / `N/A` / `Missing → LG Rep Verification Required`)**:
  - 준비율 산식: `applicable = verified + missing`, `overall_readiness_pct = 100.0 if applicable == 0 else round(verified * 100 / applicable, 1)` (`N/A`는 분모 제외, UI·Binder에 `Verified / Applicable` 병기).
  - `mep_rough_in`: `Dryer Electrical Requirements (240V/208V)` 및 `Amp/kW @ 208V/240V`까지 파싱하되, **전기식 조리(`Electric`/`Induction`/`Dual Fuel` 레인지·월오븐·전기/인덕션 쿡탑) 및 208V/240V 전기식 건조기·Laundry Center만 208V/240V 필수 평가 대상으로 분류**합니다. `120V` 히트펌프 All-in-One WashCombo, 가스 전용 조리·건조기, 120V 일반 세탁기, 냉장고, 식기세척기, 레인지후드, 카운터탑 전자레인지는 **`N/A`** 처리해 208V 누락 오탐을 제거합니다.
  - `ada_compliance`: `lg_products.ada_compliant` + `filters` + `specs` 통합 — `Yes`→`Verified`, 명시적 `No`→`N/A`(일반 주거용 스펙), 미기재→`Missing`.
  - `energy_star`: 인증/`Yes`→`Verified`, `Cooking` 등 비적용 또는 명시적 `No`→`N/A`, 미기재→`Missing`.
  - `baba_origin`: `baba_required == 0`→`N/A`, `baba_required == 1`→`Missing` (`[UC7-TECH]` Draft 자동 포함, Read-time 평가로 동결 리비전 불변).
- **물류 물리 합계 (`Shipping W×H×D` 우선 → `Carton` 폴백) & `[UC7-COI]` 분리**:
  - 추측성 트럭 적재율(`%`)을 계산하지 않고 실측 물리 합계(총 중량 lbs, 총 체적 ft³, 체적중량, 박스 수, 최대 통과 치수 `W×H×D`, `Coverage X/Y appliance SKUs` + 미확보 SKU 목록)만 계산합니다(`$0/TBD` 부자재 분모 제외).
  - `[UC7-COI]` 요청 제출 시 `buyer_payload.logistics_summary` 및 Salesforce `Task.Description`에 3~4줄 물류 요약 블록을 자동 첨부하며, **보증(94%) 및 2026 ThinQ 연장보증 리베이트(233 SKU) 요약은 `[UC7-COI]` 본문에 섞지 않고 Projects & BOM·Proposal·Submittal Binder에만 Read-time으로 표시**합니다.

### 8.4 Wave B / B+ 및 Stage 0–2 전략적 보강 실측 베이스라인 (누적 `1,690 hits`)
1. **오프라인 타겟 캐싱 & Stage 1–2 전략적 보강 (`product-reviews` 제외, 런타임 API 0회 유지)**:
   - **Wave B+ 초기 적재 (`520 hits <= 1,000` 캡)**: LG OEM 부자재(`62` SKUs, `item_role='ACCESSORY'`), 단종 1-Hop 백필, `LG Studio`(`18`건) · `LG Signature`(`29`건) 선별 적재, 럭셔리 경쟁사 크로스워크 적재 (`cumulative_api_hits_tracked: 1,560`, `435 LG / 572 Competitor`).
   - **Stage 0 (0-Hit 버그 3건 선행 수정)**: ① [sync_skulytics_sqlite.py](../scripts/sync_skulytics_sqlite.py) `_extract_replaced_sku` 도입 및 OCI `successor_sku` 딕셔너리 문자열 20건 0-Hit 정규화, ② [uc7_a2ui.py](../server/uc7_a2ui.py) `resolve_rfp_lines` 럭셔리 티어(`STUDIO`/`SIGNATURE`) 우선 매칭 + `get_competitor_by_brand` 대표 가전 우선 정렬(드로어/`NULL` MSRP 후순위) + `_build_rfp_ve_component` `0% Auto / Sales Rep SPA` 일괄 적용, ③ [catalog_adapter.py](../server/uc7_partner/catalog_adapter.py) `compute_tier_upgrade_preview`의 동일 `subcategory` 일치 강제(Cooktop→Range 오매칭 차단).
   - **Stage 1 탐침 (`15 hits`) → Stage 2 타겟 보강 (`115 hits`, `--wave-b2-sync`, 합산 `130 hits <= 500` 캡)**: `status=Active` 서버 필터·청크 배치 누적 적재를 통해 미적재 LG 빌트인/컴팩트 `+9`건, 프리미엄 `STUDIO`/`SIGNATURE` 제원 보강 `21`건, 럭셔리 주력 가전 `+209`건을 추가해 **총 `lg_products=444`(`397 CORE / 18 STUDIO / 29 SIGNATURE`, `382 APPLIANCE / 62 ACCESSORY`) · `competitor_refs=781`(14개 브랜드) · `cumulative_api_hits_tracked: 1,690`** 베이스라인을 달성했습니다.
   - **원천 쿼리 전수 정합화**: [server/uc7_a2ui.py](../server/uc7_a2ui.py), [server/uc7_partner/](../server/uc7_partner/), [scripts/sync_skulytics_sqlite.py](../scripts/sync_skulytics_sqlite.py) 내 `brand_name='LG'` 필터/판별 로직을 `_LG_BRAND_NAMES` (`LG`, `LG Studio`, `LG Signature`) + `brand_tier` 기반으로 통일했습니다.
2. **2계층 부자재 & 3분할 가격 엔진 (`pricing_breakdown_json`)**:
   - `pricing_provider.py`는 ① `core_appliances_subtotal_usd`(파트너 참고 할인밴드 적용), ② `premium_appliances_subtotal_usd`(`STUDIO`/`SIGNATURE` 0% 자동 할인 · Sales Rep SPA 확인), ③ `oem_accessories_subtotal_usd`(`item_role='ACCESSORY'` Opt-in 정가 0% 자동 할인) 3분할 소계를 계산하고 동결 시 `pricing_breakdown_json`에 불변 저장합니다.
   - 단가가 `0`/누락인 OEM 부자재는 무료(`$0.00`)로 합산하지 않고 Layer 2(`$0 / TBD — Sales Rep Quote Verification Required`)로 자동 폴백합니다.
   - **유통사 제안서 제로 리키지**: `Client Proposal View` 생성 시 3분할 소계 전체에서 LG 매입원가 및 `0%` 자동 할인 문구·내부 배지를 완전히 제거하고 마크업 적용 판매가만 출력합니다(회귀 테스트 필수).
3. **Good / Better / Best 업그레이드 매칭 & 럭셔리 경쟁사 가드레일**:
   - 기본 검색·FTS5·VE·Suite BOM은 `item_role='APPLIANCE'` 및 `brand_tier='CORE'` 격리를 기본 유지합니다.
   - Good(`CORE`) → Better(`STUDIO`) → Best(`SIGNATURE`) 업그레이드 매칭 규칙: **동일 `category`, 호환 `subcategory` 일치(Cooktop↔Cooktop / Range↔Range), 동일 `fuel_type`, 동일 `venting_type`, 동일 `installation_depth`(Counter/Standard), `candidate.width_in <= target.width_in`, 기존 ADA 요구(`ada_compliant == 1`) 보존** 조건 하에서 **폭 차이 최소 → 최저 MSRP 순**으로 선택합니다. 대응 Active 모델이 없는 슬롯은 컷아웃 초과 치환 없이 `"No LG Signature equivalent — Kept best available tier"`를 표기합니다.
   - `competitor_refs`에 7개 럭셔리 경쟁사(`Thermador`·`Miele`·`Wolf`·`Sub-Zero`·`JennAir`·`Monogram`·`Viking`)가 확보되어 있으며, **미보유 럭셔리 브랜드(`SKS(Signature Kitchen Suite)` · `Bosch Benchmark`)** 요청 시에만 런타임 API 호출 없이(0회) 기존 17종 A2UI 컴포넌트 범위에서 Zero-Hallucination 안내 카드와 `[UC7-SPA]` 원클릭 전환을 제공합니다.
4. **EOL 2-Hop 승계**: 1순위 `Official LG Successor`(`replaced_sku`, 폭 초과·ADA 불일치 시 `Verify Cutout / Spec Delta` 경고 병기) / 2순위 `Spec-Matched Alternative` 배지 구분, 미적재·연쇄 단종 시 `successor_sku` 코드 안내 + `[UC7-EOL]` 폴백.

---

## 9. OCI 동기화·배포 표준화 (`scripts/deploy-uc7-oci.ps1`)
- `server/uc7_a2ui.py`, `server/uc7_partner/`(7파일 1회 일괄 배치), `scripts/sync_skulytics_sqlite.py`를 **압축 `scp -C` (`BatchMode=yes`, `ConnectTimeout=15`)** 로 OCI 운영 경로(`/home/ubuntu/n8n-docker/fastapi/app/uc7/`, `/home/ubuntu/n8n-docker/fastapi/scripts/`)에 전송하고 `.team-runs/ps-runtime-optimization-20261102/fastapi/app/uc7/`에 미러링한 뒤(대용량 stdin SSH 파이핑의 패킷 쓰기 오류 방지), 옵션(`-RunLocalMigrate`)에 따라 `--migrate-local-only` 실행, `docker compose restart fastapi-app`, 10초 대기 및 retry 기반 `/uc7/a2ui/health` 검증을 단일 커맨드로 수행합니다.
