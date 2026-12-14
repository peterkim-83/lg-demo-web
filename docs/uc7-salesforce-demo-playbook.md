# LG North America B2B Partner Portal — Salesforce Live Demo Playbook

> **대상 환경:** Salesforce Org (`asset3-dev` / App Launcher → **`LG B2B A2UI Studio`**)  
> **기준 버전:** `origin/main` (`8ad8f53`) · Catalog `444 LG / 781 Competitor SKUs` (14 Brands)  
> **권장 시연 시간:** 총 **15분** (사전 초기화 2분 + Act 1~4 본 시연 13분)  
> **핵심 메시지:** *"ERP 거래 원장을 중복 구현하지 않고, **견적 확정 직전까지의 비정형 스펙·VE·규제 협조(The Messy Middle)**를 AI 워크스페이스와 **Salesforce Sales Cloud(`Opportunity`/`Task`) 실시간 협업**으로 해결하는 폐쇄형 B2B 파트너 포털"*

---

## 0. 시연 전 1-클릭 통합 초기화 & 정상 동작 체크

### Step 0-1. Salesforce App 진입 및 **`Demo Reset`** 1-클릭 초기화
1. `asset3-dev` Salesforce Org 로그인 → 좌측 상단 **App Launcher(9점 아이콘)** → **`LG B2B A2UI Studio`** 선택.
2. 상단 우측 헤더에서 **`Demo Reset`** 버튼 클릭.
   - **1-클릭 통합 초기화 동작:** OCI 파트너 DB(`partner_ops.db` 3페르소나 · 9개 프로젝트 · 기본 요청) 리셋 직후, **Salesforce Org 내 이전 시연 UC7 데모 `Task`(`REQ-` / `[UC7-`)와 `Opportunity`(`PRJ-` / `[UC7]`) 레코드까지 자동으로 일괄 삭제**됩니다 *(일반 상용 레코드는 건드리지 않음)*.
   - *(CLI 수동 정리가 필요한 경우: `sf apex run --target-org asset3-dev --file salesforce-app/scripts/reset-uc7-demo-org.apex`)*
3. **진입 확인 체크리스트 (모두 확인 후 시연 시작):**
   - 우측 상단 상태 배지: **`LG Commercial Live`** (녹색 점)
   - 헤더 1행: **`Summit Ridge Multifamily LLC`** · **`Multi-Family Builder`** · **`Est. Tax 8.25%`** · **`Sales Rep: Marcus Vance`**
   - 헤더 2행 5탭: **`My Desk`** | **`Projects & BOM`** | **`Submittals`** | **`Sales Rep Requests`** | **`A2UI Workspace`** + **`↻ Sync`**
   - 좌측 하단 Copilot 상태선: **`Live Catalog Sync Ready (444 LG / 781 Comp SKUs)`**

> **발표 멘트 (오프닝 30초):**  
> *"오늘 보여드릴 화면은 북미 멀티패밀리 빌더, 유통사, 자산관리사가 로그인해 사용하는 폐쇄형 B2B 파트너 포털입니다. AI가 실제 카탈로그와 스펙을 기반으로 패키지 견적을 구성하면, 최종 단가 보호(Price Lock)와 기술 승인은 **LG 내부 영업사원이 일하는 Salesforce Sales Cloud 표준 `Opportunity`와 `Task`로 즉시 전달되어 왕복 협업**됩니다."*

---

## 1. Act 1 (4분) — 멀티패밀리 빌더: AI 스펙·럭셔리 VE → 프로젝트 승격

### 목표 장면
- B2B 바이어의 프로젝트 생애주기(`Draft` / `Pending LG Review` / `LG Confirmed`) 한눈에 확인
- 경쟁사 혼합 RFP 스펙표(대중 브랜드 및 럭셔리 브랜드)를 AI로 가치공학(VE) 매칭 후 프로젝트로 1-클릭 승격

### 화면 조작 가이드

1. **`My Desk` 탭 (초기 진입 화면)**
   - 상단 **`Persona`** 드롭다운이 **`Multi-Family Builder (Summit Ridge Multifamily LLC)`**인지 확인합니다.
   - 우측 KPI 칩(**`1 Draft`** · **`1 Pending LG Review`** · **`1 LG Confirmed`**)과 3개 프로젝트 카드를 짚으며 설명합니다:
     - `PRJ-DEMO-BLD-DRAFT` — `Austin Barton Creek Phase II (120 Units)` (`Draft`)
     - `PRJ-DEMO-BLD-PENDING` — `Dallas Uptown Tower Trim-Out (85 Units)` (`Pending LG Review`)
     - `PRJ-DEMO-BLD-CONF` — `Phoenix Midtown Senior Living (64 Units)` (`LG Confirmed`)

2. **`A2UI Workspace` 탭 전환 → 혼합 브랜드 RFP VE 시연**
   - 상단 2행 탭에서 **`A2UI Workspace`** 클릭.
   - Concierge 6개 카드 중 **`Multi-Brand RFP → LG VE Package`** 클릭 *(또는 좌측 **`+ Example B2B prompts`** 펼쳐서 **`12. Multi-Brand RFP → LG VE`** 클릭)*.
   - **관전 포인트:** GE·Bosch·KitchenAid·Whirlpool 4개 경쟁사 모델이 검증된 LG 동급/우위 모델로 매칭되며, 단가·절감액·규격 델타가 보드로 즉시 렌더링됩니다.

3. **럭셔리 경쟁사 VE + `0% Auto · Sales Rep SPA` 정책 시연 (복붙 입력)**
   - 좌측 하단 입력창(`Ask about LG models, specs, or quotes...`)에 아래 프롬프트를 입력하고 **`→`**(Send) 클릭:
     ```text
     Value-engineer our 20-unit luxury penthouse schedule: Thermador T42BT120NS, Sub-Zero CL4250UFDIDST, and Miele KM6360 into LG Studio or LG Signature
     ```
   - **관전 포인트:**
     - 일반 `LG Core`가 아니라 **`LG Signature` / `LG Studio`** 라인업(`US26WBB92S`, `LSCE305ST` 등)으로 자동 매칭됩니다.
     - 할인율이 자동 적용되지 않고 **`0% Auto · Sales Rep SPA`**(영업사원 특별단가 승인 필수) 배지가 표시됩니다.

4. *(선택)* **Zero-Hallucination 가드 시연 (미보유 브랜드 `SKS`)**
   - 아래 프롬프트를 입력하고 **`→`** 클릭:
     ```text
     Compare Signature Kitchen Suite SKS pro range against LG options for our luxury tower
     ```
   - **관전 포인트:** 미보유 카탈로그는 런타임 추측이나 외부 API 호출 없이(`0` calls) **`Request [UC7-SPA] Luxury Quote for Signature Kitchen Suite`** 안내 카드로 안전하게 우회합니다.

5. **Tier 1 → Tier 2 프로젝트 승격**
   - 직전 `Multi-Brand RFP → LG VE Package` 또는 럭셔리 VE 결과가 캔버스에 남아 있는 상태에서, 상단 헤더 우측의 빨간색 버튼 **`Save Tier 1 (N SKUs) → Project`** 클릭.
   - 자동으로 **`Projects & BOM`** 탭으로 전환되며 신규 **`Draft`** 프로젝트가 생성됩니다(가격은 서버 카탈로그에서 재계산됨).

> **발표 멘트 (Act 1):**  
> *"파트너가 타사 설계 스펙표(GE, Bosch, Thermador, Sub-Zero 등)를 그대로 입력하면 AI가 치수·규격을 검증해 LG 패키지로 가치공학(VE)해 줍니다. 일반 라인은 참고 할인 밴드가 자동 적용되지만, **LG Studio·LG Signature 같은 프리미엄 라인은 0% 자동 할인 및 Sales Rep SPA 승인 경로**로 자동 분기해 영업 마진 정책을 지킵니다."*

---

## 2. Act 2 (4분) — `Projects & BOM`: 3-Tier 업그레이드 · 2계층 부자재 · EOL 단종 승계

### 목표 장면
- 빌더 구매담당자/유통사가 견적 단계에서 **컷아웃/ADA를 깨지 않고 등급 업그레이드**, **누락되기 쉬운 설치 부자재 분리 견적**, **단종 모델 자동 승계**를 처리하는 실무 씬 시연

### 화면 조작 가이드

1. **기본 Draft 프로젝트 열기**
   - **`My Desk`** 탭 클릭 → **`Austin Barton Creek Phase II (120 Units)`**(`PRJ-DEMO-BLD-DRAFT`) 카드 클릭 → **`Projects & BOM`** 탭 자동 오픈.

2. **`Good / Better / Best Lineup Upgrade` (컷아웃·ADA 안전 승급)**
   - **`Good / Better / Best Lineup Upgrade`** 카드 우측 버튼 바에서 **`Better · LG Studio`** 클릭 → 프리뷰 패널에서 기존 폭/ADA 제약 유지 업그레이드 결과와 차액(`+$...`) 확인.
   - 이어서 **`Best · LG Signature`** 클릭 → 해당 서브카테고리에 LG Signature 모델이 없는 슬롯은 오매칭 대신 **`No LG Signature equivalent — Kept best available tier`** 안내와 함께 유지되는 것을 강조 후 **`Close`**(또는 실제 BOM 반영 시 **`Apply LG Studio Tier to BOM`** 클릭).

3. **`Verified LG Appliances` 행별 **`Suite / Swap`** 시연**
   - 테이블 우측 **`Actions`** 열에서 **`Suite / Swap`** 버튼 클릭(예: `LRFLC2716S` 또는 `LSIL6336F` 행).
   - **`Official LG Kitchen / Laundry Packages`**(`Add N SKUs to BOM`) 및 **`Sibling Fuel / Depth / Finish Variants`**(연료·깊이·마감 형제 모델) 1-클릭 스왑 확인 후 **`Hide Suite/Swap`** 클릭.

4. **`2-Layer Installation Kits & LG OEM Accessories` (2계층 부자재) & 3분할 견적 확인**
   - 스크롤을 내려 **`2-Layer Installation Kits & LG OEM Accessories`** 확인:
     - **Layer 1 (`Verified LG OEM Accessories`):** 실제 카탈로그에서 매칭된 OEM 부자재가 있을 때 체크박스 + `Qty` 선택 후 **`Apply OEM Accessories`** 클릭(정가·0% 자동 할인 반영).
     - **Layer 2 (`Jobsite Connection Hardware`):** 전원 코드·급수 호스 등 현장 배관/전기 사양에 따라 달라지는 부자재는 **`$0 / TBD (LG Sales Rep Quote Required)`**로 명시해 현장 Trim-Out 누락을 사전 방지.
   - 상단 **`Delivery Tier & New Revision`**에서 드롭다운을 **`Standard Jobsite ($145/u)`** → **`White-Glove In-Unit ($240/u)`**로 변경 후 **`Create Rev 2`** 클릭(이전 리비전과 분리된 새 드래프트 생성 확인).
   - 하단 **`Logistics & Freight Summary`**(총 중량 lbs·체적 ft³·Carton Max Pass-Through) 및 **`Warranty & 2026 Promotion Summary`**(`Official PDF ↗`), **`3-Way Quote Summary`**(Core / Premium / OEM / Delivery 3분할 소계) 확인.

5. **EOL 단종 모델 승계 시연 (`EOL Subs ≤..."`)**
   - 현재 BOM 테이블 행의 **`EOL Subs ≤35.75"`**(또는 `≤29.88"`) 버튼 클릭 → 컷아웃 폭 이하의 **`Spec-Matched Alternative`** 후보 및 **`Swap in BOM`** 기능 확인 후 **`Close`**.
   - *(공식 2-Hop 승계 `Official LG Successor`까지 깊게 보여줄 경우)* **`A2UI Workspace`** 입력창에 아래 프롬프트 실행 → **`Save Tier 1 (N SKUs) → Project`** 클릭 → `Projects & BOM`에서 각 행의 **`Discontinued`** 배지와 **`EOL Subs`** 버튼 클릭 시 **`Official LG Successor`** + **`Verify Cutout / Spec Delta`**(`LSIL6336FE → LSIL6336XE` 30.0" > 29.88" 컷아웃 경고 등) 확인:
     ```text
     Check installation specs and replacement options for discontinued LG models WM3900HBA, LDT7808BM, and LSIL6336FE
     ```

> **발표 멘트 (Act 2):**  
> *"신축 현장은 입찰부터 실제 반입(Trim-Out)까지 6~18개월이 걸립니다. 그사이 모델이 단종되거나, 전원 코드·급수 호스 같은 부자재가 빠져 준공이 밀리는 일이 가장 잦습니다. UC7은 **컷아웃 폭과 ADA를 깨지 않는 공식 후속 모델(`Official LG Successor`)과 스펙 경고**를 즉시 제시하고, 정가 OEM 부자재(Layer 1)와 현장 실측 부자재(`$0 / TBD`, Layer 2)를 2계층으로 분리해 발주 사고를 막습니다."*

---

## 3. Act 3 (4분 · 핵심 하이라이트) — `Submittals` 3상태 감사 & Sales Cloud 왕복 협업

### 목표 장면
- 설계/감리 제출용 Submittal 패키지의 규제·문서 누락(`Missing`) 탐지 및 PDF 바인더 생성
- 파트너의 요청이 **Salesforce Sales Cloud `Opportunity` + `Task`로 즉시 생성**되고, 내부 영업사원이 표준 Salesforce 화면에서 처리한 결과가 파트너 포털로 **실시간 역반영**되는 End-to-End 루프 증명

### 화면 조작 가이드

1. **`Submittals` 탭 전환 (Submittal 2.0 3상태 감사)**
   - `Projects & BOM` 상단 우측 **`Submittal Gap Audit`** 버튼(또는 헤더 **`Submittals`** 탭) 클릭.
   - 각 제품별 체크 항목이 2분법이 아닌 **3상태**로 구분됨을 강조합니다:
     - **`Verified`** (문서·치수·인증 확인 완료)
     - **`N/A`** (예: 120V 히트펌프 또는 일반 Private 프로젝트의 BABA 면제 등 — 오탐 없음)
     - **`Missing → LG Rep Verification Required`** (누락 문서/인증 — 영업사원 확인 필요)
   - 우측 상단 **`Public / Federally Funded (BABA Required)`** 체크박스를 **체크 ON** → 즉시 BABA 원산지 항목이 `N/A`에서 **`Missing → LG Rep Verification Required`**로 전환되고 Readiness %가 재계산되는 것을 시연.
   - **`Export Submittal Binder (.html)`** 클릭 → 감리 제출용 인쇄 가능 HTML 바인더 다운로드 확인.

2. **Sales Cloud로 협업 요청 제출 (`[UC7-TECH]` 또는 `[UC7-SPA]`)**
   - **방법 A (Submittals 연동):** **`Request Technical Sign-Off`** 버튼 클릭 → 자동으로 Revision 동결 및 `[UC7-TECH]` 요청 생성 → **`Sales Rep Requests`** 탭으로 자동 이동.
   - **방법 B (직접 SPA 요청 작성 — 추천):** **`Sales Rep Requests`** 탭 클릭 → **`Submit Sales Rep Review Request`** 영역에서:
     - 요청 유형 드롭다운: **`SPA · Special Pricing & Price Lock`** 선택 *(기타 유형: `EOL`, `TECH`, `COI`, `DISP` 소개)*
     - 요약 입력창에 아래 텍스트 입력:
       ```text
       Austin Barton Creek Phase II (120 Units) - Tier-A SPA Price Lock & White-Glove delivery confirmation
       ```
     - 우측 빨간 버튼 **`Lock REV-PRJ-DEMO-BLD-DRAFT-1 & Submit`** *(현재 Rev ID 표시)* 클릭.
   - **관전 포인트:** 제출 즉시 리비전이 **`Frozen Snapshot`**으로 동결(이후 수정 시 기존 확정 이력을 보존한 채 자동으로 `Rev N+1`로 분기)되며, 타임라인에 **`Queued for Salesforce`** / **`Synced with Salesforce`**와 함께 **`Opportunity ↗`** · **`Task (Not Started) ↗`** 링크가 생성됩니다.

3. **Sales Cloud 표준 `Task` 처리 (내부 LG 영업사원 관점 시연)**
   - 타임라인의 새로 생성된 요청 옆 **`Task (...) ↗`** 링크 클릭 → 새 탭에서 표준 **Salesforce `Task`** 레코드 열림.
   - 영업사원 화면에서 아래 2가지를 수정 후 **`Save`**:
     - **`Status`**: **`Completed`** 로 변경
     - **`Comments` (`Description`)**: 아래 문구 입력:
       ```text
       Approved Tier-A SPA 12% + White-Glove dock staging. Price Lock valid through 2027-06-30.
       ```
   - *(선택)* 연결된 **`Opportunity`** 링크를 눌러 `Stage`(`Proposal/Price Quote` / `Negotiation/Review`), `Amount`, `CloseDate`가 자동 매핑된 것도 함께 보여줍니다.

4. **파트너 포털 복귀 & 실시간 회신 동기화 확인**
   - 원래 **`LG B2B A2UI Studio`** 탭으로 복귀 → 헤더 우측 **`↻ Sync`** 버튼 클릭.
   - **하이라이트 확인:** 타임라인 요청 카드에 **`Task (Completed) ↗`**와 녹색/강조 **`Sales Cloud Update`** 박스가 나타나며 영업사원이 방금 남긴 코멘트(`Approved Tier-A SPA 12%...`) 및 `Opp Stage` / `Sales Rep` 정보가 즉시 표시됩니다.

> **발표 멘트 (Act 3):**  
> *"이 PoC의 가장 중요한 설계 결정은 **영업사원을 위한 별도 어드민 화면을 새로 만들지 않았다는 점**입니다. 파트너가 포털에서 Price Lock이나 208V/BABA 기술 확인을 요청하면 **즉시 Salesforce 표준 `Opportunity`와 `Task`가 생성**되고, LG 영업사원은 늘 쓰던 Sales Cloud에서 태스크를 완료하고 코멘트만 남기면 파트너 포털에 실시간 회신으로 돌아옵니다."*

---

## 4. Act 4 (3분) — 유통사 원가 마스킹 제안서 & 자산관리사(PM) 멀티 페르소나

### 목표 장면
- 북미 유통 2단계 구조(**`Bill-To` 유통사 vs. `Ship-To` 빌더 현장**) 및 유통사 마진 보호(LG 매입원가·할인율 완전 제거)
- 자산관리사(PM) 단납기/교체 업무까지 단일 포털에서 커버됨을 증명

### 화면 조작 가이드

1. **Contract Distributor (계약 유통사) 페르소나 전환**
   - 상단 헤더 **`Persona`** 드롭다운 → **`Contract Distributor (Pacific Crest Contract Supply)`** 선택.
   - 헤더 1행 배지가 **`Resale Cert · Tax $0`** · **`Sales Rep: Devon Brooks`**로 즉시 변경됨을 짚습니다.

2. **유통사 2중 제안서 Export (`Internal Cost View` vs `Client Proposal View (Masked)`)**
   - `My Desk`에서 **`Irvine Spectrum Model Suite & Rollout`**(`PRJ-DEMO-DIST-CONF`) 카드 클릭 → **`Projects & BOM`** 이동.
   - 상단 **`Bill-To / Ship-To`** 박스에서 청구처(`Pacific Crest Contract Supply`)와 납품처(`Irvine Spectrum...`)가 분리되어 있음을 보여줍니다.
   - 하단 **`3-Way Quote Summary & Distributor Dual Proposal Export`** 카드에서:
     - **`Markup %`** 입력칸을 **`15`**로 입력 (`15%` 마진 가산).
     - **`Internal Cost View`** 클릭 (유통사 내부 검토용 HTML 다운로드 — LG 매입 단가·할인율 포함).
     - **`Client Proposal View (Masked)`** 클릭 (최종 빌더 제출용 HTML 다운로드).
   - **다운로드한 `...-client-proposal.html` 열어 확인(핵심 포인트):** CSS 숨김이 아니라 HTML 생성 단계에서 **LG 매입원가, 할인율, `0% Auto-Discount / SPA Required` 내부 배지가 완전히 제거**되고 마크업이 반영된 판매가·소계만 깔끔하게 출력됩니다.

3. *(마무리 30초)* **Property Manager (자산관리사) 전환**
   - 상단 **`Persona`** 드롭다운 → **`Property Manager (Harborview Property Management)`** 선택.
   - `Seattle Waterfront Wing Rehab (24 Suites)` (`[REQ-2026-2001]` Ventless 세탁기 ETA/EOL), `Bellevue Parkside Emergency Replacements` (`[REQ-2026-2002]` COI/리프트게이트)를 통해 긴급 교체·단납기 시나리오까지 포괄함을 소개하며 마무리.

> **발표 멘트 (Act 4):**  
> *"유통사 파트너는 LG에서 받은 매입원가와 할인 밴드를 최종 빌더에게 노출할 수 없습니다. UC7은 버튼 하나로 내부 원가 분석서(`Internal Cost View`)와 원가가 원천 제거된 마크업 제안서(`Client Proposal View`)를 동시에 생성해 영업 속도를 높입니다."*

---

## 5. 부록 — 시연용 검증 프롬프트 & 예상 Q&A 치트시트

### A. 라이브 시연 추천 입력 프롬프트 5선 (`A2UI Workspace`)

| 목적 | 입력창 복붙 텍스트 | 기대 결과 포인트 |
| :--- | :--- | :--- |
| **1. 4브랜드 혼합 RFP VE** | `Value-engineer our 40-unit architect schedule: GE GNE27JYMFS, Bosch SHV9PCM3N, KitchenAid KFED500EBS, and Whirlpool WFW6605MC into one LG package` | 4개 경쟁사 → LG 모델 매칭 + 절감액 보드 (`Save Tier 1` 활성화) |
| **2. 럭셔리 경쟁사 VE** | `Value-engineer our 20-unit luxury penthouse schedule: Thermador T42BT120NS, Sub-Zero CL4250UFDIDST, and Miele KM6360 into LG Studio or LG Signature` | `LG Signature`/`Studio` 매칭 + `0% Auto · Sales Rep SPA` 배지 |
| **3. 미보유 브랜드 가드** | `Compare Signature Kitchen Suite SKS pro range against LG options for our luxury tower` | 외부 실시간 API 호출 `0`회 · Zero-Hallucination 안내 + `[UC7-SPA]` 버튼 |
| **4. EOL 2-Hop 공식 승계** | `Check installation specs and replacement options for discontinued LG models WM3900HBA, LDT7808BM, and LSIL6336FE` | 프로젝트 승격 후 `EOL Subs` 클릭 시 `WM6500HBA` / `SDWB24W3` / `LSIL6336XE` 공식 후속 & 컷아웃 경고 확인 |
| **5. 노덕트 히트펌프 스코핑** | `Historic apartment retrofit with no exterior dryer ducts — need ENERGY STAR ventless heat pump laundry under $2,500` | 검증된 Ventless 모델 필터링 + MEP/리베이트 스펙 출력 |

### B. 고객/이해관계자 예상 질문 Q&A

- **Q1. 기존 ERP(SAP)의 여신·발주·인보이스 기능과 중복되지 않나요?**  
  → *"아닙니다. 본 포털은 ERP가 해결하지 못하는 **'견적 확정~출고 직전의 비정형 의사결정과 협조(The Messy Middle)'**에 집중하도록 의도적으로 ERP-Free로 설계했습니다. 확정된 최종 계약·정산은 기존 SAP/ERP 프로세스로 넘어갑니다."*
- **Q2. 영업사원이 새 시스템을 하나 더 배워야 하나요?**  
  → *"아닙니다. 파트너 요청은 **Salesforce Sales Cloud의 표준 `Opportunity`와 `Task`**로 직접 생성되며, 영업사원은 Sales Cloud 내 기존 업무 화면에서 `Task`를 완료하면 파트너 포털로 상태와 코멘트가 역반영됩니다."*
- **Q3. 현재 독립 App(`LG B2B A2UI Studio`)인데 향후 실제 외부 파트너용 Experience Cloud로 어떻게 전환하나요?**  
  → *"프론트엔드 도메인 로직(`uc7-*`)과 통신 어댑터(`SalesforceApexPartnerTransport`)가 호스트 셸과 분리된 Zero-Fork 구조라, 향후 Experience Cloud LWR 사이트에 동일 UIBundle/컴포넌트를 올려 외부 파트너 계정 인증만 연결하면 그대로 운영 포털로 확장할 수 있습니다."*
