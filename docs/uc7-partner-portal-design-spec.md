# UC7 Closed B2B Partner Portal × Salesforce BSR Loop — 상세 아키텍처 & 설계 명세서

> **기준 시점**: `2026-12-14`  
> **참조 문서**: [uc7-a2ui-architecture.md](./uc7-a2ui-architecture.md) · [uc7-a2ui-design-spec.md](./uc7-a2ui-design-spec.md) · [uc7_a2ui.py](../server/uc7_a2ui.py) · [Uc7A2uiProxyRest.cls](../salesforce-app/force-app/main/default/classes/Uc7A2uiProxyRest.cls)  
> **핵심 아키텍처 원칙**: **ERP-Free, Human-in-the-Loop** — 확보된 `skulytics.db` 실데이터와 Salesforce Sales Cloud 영업사원(BSR) 확정 원장을 결합해, 가짜 ERP 복제 없이 북미 B2B 견적~착공 협조 업무를 완결합니다.

---

## 1. 목적 및 3-Layer 데이터 소유권 경계

본 문서는 기존 공개형 프리세일즈 스튜디오(`UC7`)를 **로그인 기반 폐쇄형 B2B 파트너 포털(Track 1: Web App 코어)** 로 확장하고, 이후 **Salesforce Sales Cloud UI Bundle(Track 2: Option A Human-in-the-Loop)** 과 양면 연결하기 위한 구현 기준 명세서입니다.

### 3-Layer 데이터 소유권 경계표

| 계층 | 담당 주체 / 저장소 | 다루는 데이터와 기능 | 외부 ERP 협의 여부 |
|---|---|---|---|
| **Layer A: 확보된 실데이터 (Self-Service)** | OCI 불변 `skulytics.db` + 도메인 규칙 | LG `332`건 / 타사 `195`건 스펙·기준가·설치간극(`clearance_text`)·문서(`documents_json`)·인증(`certifications_json`)·2026 리베이트, 3단계 배송/설치 티어(`drop_ship`/`standard`/`white_glove`), 필수 부자재 체크리스트, MEP/법규 자문 KB | **불필요 (즉시 가동)** |
| **Layer B: 영업사원 확정 원장 (BSR Interaction)** | **Salesforce Sales Cloud** (`Account`, `Opportunity`, `[UC7-*]` 표준 `Task`) ↔ OCI `partner_ops.db` | 파트너 법인 매핑, 영속 프로젝트(Jobsite), 불변 견적 리비전(`quote_revision_id`), **BSR 확정 단가(SPA)·Price Lock 만료일·확인 납기/리드타임·EOL 대체 SKU 확정·기술/COI/전시/Punch-List 공식 회신** | **최소 (기존 Salesforce Org 내 완결)** |
| **Layer C: 현 단계 의도적 제외 (Drop-in Slot)** | 향후 LG NA ERP / SAP / WMS / DocuSign | 실시간 RDC 재고 원장, 여신 자동 차감, SAP 인보이스·크레딧 메모 원장, 법적 전자서명 원장 | **현 단계 제외** *(추후 BSR 수동 확정 필드를 API로 점진 대체)* |

---

## 2. 채널·진입·보안 경계 및 Zero-Fork UI 모드 (`portalRole`)

### 2.1 이중 티어 진입 & Local Preset 동결
- **비로그인 = Tier 1 공개 Trade Hub**: 기존 브라우저 내장 엔진([uc7-a2ui-presets.mjs](../public/uc7-a2ui-presets.mjs))을 Tier 1 공개 쇼케이스로 **동결**합니다(폐쇄형 포털 상태 머신을 브라우저에 이중 구현하지 않음).
- **로그인 = Tier 2 폐쇄형 Partner Portal**: **Live FastAPI 전용**으로 자동 전환됩니다. Tier 1 탐색 중(Suite BOM / RFP VE 작업 중) 로그인하면 `POST /uc7/partner/projects/promote`를 호출해 현재 작업 구성을 Tier 2 영속 프로젝트로 승격 저장합니다.

### 2.2 Zero-Fork 호스트 부트 설정 (`portalRole` + Transport Adapter)
향후 Web App 소스를 Salesforce UI Bundle로 분기 없이 배포하기 위해 **통신 계층(Transport Adapter)** 과 **UI 역할 모드(`portalRole`)** 를 호스트 부트 설정에서 주입합니다.

- **Transport 어댑터 경계**: 신규 `/uc7/partner/*` REST 호출은 UI 컴포넌트 내부에서 직접 `fetch()` 호출을 금지하며, 호스트별로 교체 가능한 어댑터(`FirebaseTransport` vs. `SalesforceApexTransport`)를 통해서만 호출해 Salesforce CSP/LWS 및 CORS 제약을 해결합니다.
- **호스트별 `portalRole: "buyer" | "bsr"` 분기**:
  - **Firebase Web App (`portalRole: "buyer"`)**: 외부 구매 의사결정자용 4대 탭 셸(`My Desk` / `Projects & BOM` / `Submittals` / `BSR Requests`) 렌더링.
  - **Salesforce UI Bundle (`portalRole: "bsr"`)**: 내부 LG 영업사원용 `BSR Review Queue` + AI EOL 대체 SKU 탐색 + 확정 회신 폼 중심 셸 렌더링.
  - UI 숨김에만 의존하지 않고 서버 측 권한(`Firebase Bearer` vs. `X-UC7-Service-Key`)과 `1:1`로 강제 결합합니다.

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
| `/uc7/partner/me`, `/projects*`, `/requests` (조회·제출), `/eol-substitutes`, `/demo/reset` | Firebase Bearer (`buyer`) 또는 `X-UC7-Service-Key` (`bsr`) | `uc7sf.*` Stream Token 접근 차단 (`403`); 바이어는 자신의 `partner_account_id` 범위만 접근 |
| `POST /uc7/partner/requests/{id}/confirm`, `POST /uc7/partner/requests/{id}/link-sf` | **`X-UC7-Service-Key` 전용** | 일반 Firebase 바이어 토큰 자가 승인 원천 차단 (`403`); Track 1 단독 시연용 BSR 시뮬레이터는 서버 측 `enableDemoBsrSimulator` 플래그 + 허용 Admin 이메일 목록으로 격리(Track 2 연결 시 비활성화 가능) |

---

## 3. 화면 밀도, 레이아웃 및 A2UI v1.0 역할 분리

### 3.1 콤팩트 2단 고정 Portal Shell (`<= 80px` 헤더 높이)
- `1280×720`~`1920×1080` 해상도에서 작업 캔버스 세로 공간을 확보하기 위해 상단 2단 고정 헤더 총 높이를 **`80px` 이하**로 제한합니다.
  - **Row 1 (Partner Context Strip)**: 법인명, Partner Type 배지, `Resale Cert` 면세 여부, 전담 BSR 이름, (허용 계정 전용) 페르소나 스위처 및 Demo Reset 버튼.
  - **Row 2 (4대 업무 탭)**: `My Desk` · `Projects & BOM` · `Submittals` · `BSR Requests`.
- 기존 Foldable Admin Bar는 기본 접힘(`folded`) 상태를 유지하며, `.is-inspector-open` 상태에서도 `1280px` 폭에서는 우측 드로어를 오버레이 처리해 A2UI 본문 가독성을 지킵니다.

### 3.2 좌측 AI Copilot(320px) ↔ 우측 Portal/A2UI 양방향 연동
- **자동 컨텍스트 동기화**: 매 채팅 턴마다 우측 활성 탭(`my_desk` | `projects_bom` | `submittals` | `bsr_requests`), `active_project_id`, `quote_revision_id`를 `workspace_context`로 전달합니다.
- **2단계 도메인 라우팅 게이트**: `Decision-1` 호출 시 `workspace_context`를 제약으로 함께 전달해 1단계 도메인 게이트(`SPEC_QUOTE` / `COLLAB_REQUEST` / `ADVISORY`)로 먼저 분기한 뒤 하위 블루프린트를 선택해 의도 충돌을 방지합니다.
- **자동 탭 전환 규칙**: `My Desk`·목록 같은 정적 REST 뷰에서 좌측 Copilot에 작업 발화를 입력해 A2UI 표면이 반환되면 우측 캔버스를 해당 A2UI 작업 탭으로 자동 전환합니다. 단, `ADVISORY` (`ui_action: "preserve"`) 응답은 현재 뷰를 유지합니다.
- **Dual-Tab 실시간 시연 반영**: `BSR Requests` 및 프로젝트 상세 화면이 활성화된 동안 **경량 5초 Polling**과 **수동 새로고침 버튼**을 제공해 Track 2 Salesforce BSR 확정이 Web Partner Portal에 즉시 반영되도록 합니다.

### 3.3 A2UI v1.0 카탈로그 슬림 상한 (15종 → 17종, 총 35종)
- 고정 탐색·목록 UI(상단 헤더, 프로젝트 목록, 요청 티켓 타임라인)는 정적 REST 뷰로 가볍게 유지하고, A2UI 캔버스는 AI 판단·시뮬레이션·비교 구간에만 집중합니다.
- **신규 커스텀 컴포넌트 상한 (2종 고정)**:
  1. `SubmittalReadinessBoard`: `skulytics.db` 실측 문서·간극·인증 기반 Submittal Gap Audit 및 원클릭 Submittal Binder 내보내기 + 누락 항목 `[UC7-TECH]` 요청 연결.
  2. `BsrCollabRequestComposer`: 5대 구조화 BSR 협조 요청 작성 폼 및 BSR 확정 전/후 Diff 비교 카드.
- **기존 Surface 확장 우선**: 필수 설치 부자재 체크리스트, 3단계 배송 등급(`drop_ship`/`standard`/`white_glove`), `Bill-To`/`Ship-To` 표기, `Reference Budget` vs. `BSR Confirmed` 가격 Diff는 기존 견적 Surface 확장을 우선 적용합니다.
- **테스트 동기화 완료 기준**: Phase 1 완료 시 백엔드 `LG_CUSTOM_COMPONENT_NAMES`(17종), 프론트엔드 `lgB2bCatalog`(17종), 그리고 [tests/uc7-a2ui-demo.test.mjs](../tests/uc7-a2ui-demo.test.mjs)의 실제 `@a2ui/web_core` `STRICT_VALIDATION` 테스트(기존 21건 + 신규 2종 검증)를 동시 통과해야 합니다.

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
기존 [server/uc7_a2ui.py](../server/uc7_a2ui.py)(11,096줄)의 `router` 및 모든 public 심볼은 호환 파사드로 유지해 기존 40개 Pytest를 무중단 통과시키고, 신규 폐쇄형 포털 로직은 아래 패키지로 완전 분리합니다.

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
| `POST /uc7/partner/demo/reset` | 허용 데모 계정 / Service Key | `partner_ops.db`만 초기화 후 3대 페르소나 × 3건(`Draft`/`Pending`/`Confirmed`) 재시드 (`skulytics.db` 무변경) |
| `GET /uc7/partner/projects` | Firebase / Service Key | 현재 파트너 계정 스코프 프로젝트 + 활성 리비전·Price Lock 만료 자동 판정 결과 반환 |
| `POST /uc7/partner/projects` | Firebase / Service Key | 신규 빈 프로젝트 또는 직접 지정 SKU 기반 프로젝트 생성 |
| `POST /uc7/partner/projects/promote` | Firebase / Service Key | Tier 1 → Tier 2 승격. SKU·유닛믹스·RFP 타겟·배송등급만 수신 후 **`skulytics.db` 서버 재그라운딩** 수행 |
| `GET /uc7/partner/projects/{project_id}` | Firebase / Service Key | 프로젝트 상세, 전체 리비전 목록, BSR 요청/확정 이력 |
| `PATCH /uc7/partner/projects/{project_id}` | Firebase / Service Key | 현장명, ZIP, 공정 단계, `bill_to`/`ship_to` 메타 수정 |
| `POST /uc7/partner/projects/{project_id}/revisions` | Firebase / Service Key | 불변 리비전(`rev N+1`) 신규 발행 (기존 동결 리비전 덮어쓰기 금지) |
| `GET /uc7/partner/projects/{project_id}/submittal-audit` | Firebase / Service Key | `skulytics.db` 실측 기반 SKU별 문서·간극·ADA·ENERGY STAR·BABA Gap Audit 반환 |
| `GET /uc7/partner/requests` | Firebase / Service Key | 바이어: 자기 계정 요청 목록 / BSR(`sync_scope=queue`): 미종결(`status IN ('OPEN', 'IN_REVIEW')`) 또는 `sync_status != 'SYNCED'`(`PENDING_SF`/`RECONCILE_NEEDED`) 건만 반환 |
| `POST /uc7/partner/requests` | Firebase / Service Key | 5대 BSR 요청 생성 + 대상 `quote_revision_id` 동결(`frozen_at` 기록), `sync_status='PENDING_SF'`, `create_idempotency_key` 저장·중복 방지 |
| `POST /uc7/partner/requests/{request_id}/confirm` | **`X-UC7-Service-Key` 전용** *(Track 1 시연용은 격리 Admin 플래그)* | `decision` (`CONFIRMED` \| `COUNTER_OFFERED` \| `DECLINED`, 기본값 `CONFIRMED`), `confirm_idempotency_key`, `quote_revision_id`, `confirmed_total_usd`, `price_lock_expires_at`, `confirmed_delivery_eta`, `eol_substitute_sku`, `bsr_comment` 검증 후 확정. **동결된 `line_items_json`은 절대 변경하지 않고** 대체 SKU·확정 변경분·Pre/Post Diff를 `bsr_response_json` 및 `confirmed_*` 컬럼에만 기록, `sync_status = 'RECONCILE_NEEDED'` 설정 |
| `POST /uc7/partner/requests/{request_id}/link-sf` | **`X-UC7-Service-Key` 전용** | Salesforce DML 커밋 후 `sf_opportunity_id`, `sf_request_id` 역기록 및 `sync_status = 'SYNCED'` 전환 (멱등 처리) |
| `POST /uc7/partner/eol-substitutes` | Firebase / Service Key | `skulytics.db` 기반 컷아웃 폭 이하(`<= width_in`) + 동일 카테고리·연료·배기·ADA 대체 SKU 후보 반환 |

---

## 6. Track 2 Salesforce Option A (`Opportunity` + `[UC7-*]` `Task`) 및 4대 엣지케이스 가드레일

### 6.1 Salesforce 표준 오브젝트 매핑 (Custom Object 미사용)

| 도메인 엔티티 | Salesforce 표준 오브젝트 | 매핑 및 멱등성 규칙 |
|---|---|---|
| **파트너 법인** | `Account` | `partner_accounts.sf_account_id`와 연결 |
| **파트너 프로젝트** | `Opportunity` | `AccountId` 연결, **`Name` 결정론적 키 필수**: `[<project_id>][UC7] <project_name>` (동일 프로젝트 복수 요청 동시 Pull-Sync 시 `Opportunity` 중복 생성 방지), `StageName`, `Amount = confirmed_total_usd ?? reference_total_usd`, `CloseDate = target_trim_out_date` |
| **5대 BSR 협조 요청** | `Task` (`WhatId = Opportunity.Id`) | **`Subject` 결정론적 Prefix 키 필수**: `[<request_id>][UC7-<TYPE>] <ProjectName> — <Summary>` (선행 와일드카드 없는 `LIKE '[REQ-...]%'` 인덱스 친화적 SOQL 조회)<br>**`Description` 무결성**: 깨지기 쉬운 대용량 JSON 대신 사람이 읽는 요약본 + `request_id` / `quote_revision_id` 참조 메타만 기록<br>`Status`: `Open` (`Not Started`/`In Progress`) → `Completed` (단일 쓰기 경로: `BSR Review Queue` 전용) |

### 6.2 Pull-Sync 트랜잭션 분리, 멱등 Dedup 및 자가 복구(Reconcile) 시퀀스
현행 [Uc7A2uiProxyRest.cls](../salesforce-app/force-app/main/default/classes/Uc7A2uiProxyRest.cls)의 SF→OCI 단방향 호출 구조 위에서 **`Uncommitted work pending` 예외와 중복 `Task` 생성을 원천 차단**합니다.

```mermaid
sequenceDiagram
    autonumber
    participant BSR as "LG BSR (Salesforce UI Bundle)"
    participant Apex as "Uc7A2uiProxyRest (Apex)"
    participant SF as "Salesforce DB (Opp / Task)"
    participant Q as "Queueable (AllowsCallouts)"
    participant OCI as "OCI /uc7/partner/*"

    BSR->>Apex: "Open BSR Review Queue -> GET /uc7/a2ui/partner/queue"
    Apex->>OCI: "1. Callout: GET /uc7/partner/requests?sync_scope=queue"
    OCI-->>Apex: "Pending & Confirmed requests (request_id, quote_revision_id, sf_ids)"

    Apex->>SF: "2. Dedup Prefix SOQL: Task WHERE Subject LIKE '[REQ-...]%' & Opp WHERE Name LIKE '[PRJ-...]%'"
    alt "Reconcile Case: OCI == CONFIRMED && SF Task.Status != 'Completed'"
        Apex->>SF: "3. Self-Healing DML: Close Task (Completed) + Sync Opp Amount/Stage (No OCI Callout)"
    else "New Request: SF Task not found"
        Apex->>SF: "4. DML Insert Opportunity ([project_id][UC7] ...) + Task ([request_id][UC7-TYPE] ...)"
    end
    Apex-->>BSR: "Return Queue Items (DML committed)"

    opt "Unlinked SF IDs or sync_status != 'SYNCED' after DML commit"
        Apex->>Q: "5. Enqueue separate Queueable(Database.AllowsCallouts) or Client Follow-up"
        Q->>OCI: "6. POST /uc7/partner/requests/{id}/link-sf (sf_opportunity_id, sf_request_id -> sync_status='SYNCED')"
    end
```

### 6.3 BSR Confirm (Apex Callout-before-DML) & 불일치 자가 복구 시퀀스

```mermaid
sequenceDiagram
    autonumber
    participant BSR as "LG BSR (BSR Review Queue)"
    participant Apex as "Uc7A2uiProxyRest (Apex)"
    participant OCI as "OCI /uc7/partner/*"
    participant SF as "Salesforce DB (Opp / Task)"
    participant Web as "Buyer Web Portal (5s Polling)"

    BSR->>Apex: "Submit Confirmation (decision, confirmed_total, price_lock_expires_at, eta, eol_sku, comment)"
    Apex->>OCI: "1. Callout FIRST: POST /uc7/partner/requests/{id}/confirm (confirm_idempotency_key, quote_revision_id)"
    alt "OCI 200 OK"
        OCI-->>Apex: "Confirmed Snapshot (status=CONFIRMED, sync_status=RECONCILE_NEEDED, pricing_status=BSR_CONFIRMED)"
        Apex->>SF: "2. DML Update Task(Status=Completed, Summary) & Opp(Amount, StageName)"
        alt "SF DML Succeeds"
            Apex->>Q: "3. Queueable / Follow-up: POST /link-sf -> sync_status='SYNCED'"
        else "SF DML Fails (Validation Rule / Required Field)"
            Note over Apex,OCI: "OCI는 CONFIRMED + sync_status=RECONCILE_NEEDED, SF Task는 Open 상태로 잔류"
            Note over BSR,SF: "다음 Pull-Sync(sync_scope=queue) 시 Reconcile 규칙이 OCI 재호출 없이 SF Task/Opp 닫기 복구 후 link-sf로 SYNCED 전환"
        end
        Apex-->>BSR: "200 OK (Confirmed)"
    else "OCI 4xx / 5xx"
        Apex-->>BSR: "Return Error (No SF DML executed)"
    end
    Web->>OCI: "Polling / Manual Refresh -> GET /uc7/partner/requests"
    OCI-->>Web: "BSR Confirmed Snapshot + Price Lock Badge + Confirmed Diff"
```

---

## 7. 단계별 실행 로드맵 및 검증 게이트

| 단계 | 목표 | 핵심 구현 범위 & 완료 기준(Exit Gate) |
|---|---|---|
| **Track 1 — Phase 0** | 안전한 백엔드·DB·모듈 기반 확보 | `server/uc7_partner/` 패키지 분리 (`partner_db.py`, `pricing_provider.py`, `submittal_audit.py`, `collab_service.py`, `partner_router.py`), `partner_ops.db` WAL 분리 및 데모 리셋, `/uc7/partner/*` API 및 AuthN/AuthZ 격리, `FirebaseTransport` 어댑터 초안<br>**게이트**: 기존 `pytest tests/test_uc7_a2ui.py` 40/40 무중단 통과 + 신규 파트너 Pytest 스위트 통과 |
| **Track 1 — Phase 1** | Web App 코어 폐쇄형 포털 완성 | `portalRole: "buyer"` 콤팩트 2단 헤더(`<= 80px`), 영속 프로젝트/리비전, Tier 1→2 승격 서버 재그라운딩, 부자재(`$0/TBD`)·배송등급 견적, EOL 폭 이하 대체 추천, `SubmittalReadinessBoard` + `BsrCollabRequestComposer`(A2UI 2종 상한), 유통사 이중 내보내기, 격리된 Demo BSR 시뮬레이터<br>**게이트**: `node --test tests/uc7-a2ui-demo.test.mjs` (`STRICT_VALIDATION` 동기화 포함) + `uc7-design-audit` (1920/1440/1280) 0건 위반 |
| **Track 2 — Phase 2** | Salesforce UI Bundle & Option A 연동 | `SalesforceApexTransport` + `portalRole: "bsr"` (`BSR Review Queue`) 무분기 빌드, `Uc7A2uiProxyRest.cls` `/uc7/partner/*` 범용 포워딩·`Queueable` Pull-Sync(Dedup + Reconcile)·Callout-before-DML Confirm, Buyer Web Portal 5초 Polling 반영<br>**게이트**: `Uc7A2uiProxyRestTest.cls` Apex 단위 테스트 + Dual-Tab(Web Buyer ↔ SF BSR) E2E 검증 통과 |
