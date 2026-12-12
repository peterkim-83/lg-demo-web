---
target: "#view-uc7 (public/index.html, public/uc7-a2ui.css, UC7 A2UI components)"
p3_count: 1
url: "http://127.0.0.1:4177/"
pr: 
title: "LG North America B2B A2UI Studio"
total_score: 22
max_score: 40
na_heuristics: 
p0_count: 1
p1_count: 13
p2_count: 6
heuristics: [{"n":1,"score":3},{"n":2,"score":2},{"n":3,"score":2},{"n":4,"score":2},{"n":5,"score":3},{"n":6,"score":2},{"n":7,"score":2},{"n":8,"score":1},{"n":9,"score":3},{"n":10,"score":2}]
target_identity: "file:D:\\dev\\lg-demo-web\\public\\index.html"
target_fingerprint: "sha256:7f2bb6a40305642acfd89cb1fcfbe76a362e1c363ca59e1b086bc864c05185ba"
target_path: "D:\\dev\\lg-demo-web\\public\\index.html"
timestamp: 2026-12-12T03-24-37Z
slug: public-index-html
---
Method: dual-agent (A: 77a982dc-940a-42aa-9aa5-94226b0fe127 · B: 09ec0474-37ba-4660-ac75-c3549368a733)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|---|---:|---|
| 1 | Visibility of System Status | 3 | Stream Banner 문구 중복·잘림 및 BOM 소계↔최종 총액 미연결 (`F2, F16 -> 4`) |
| 2 | Match System / Real World | 2 | 한국어 이모지 사이드바 혼재, LRSXC2306S 오매칭 사진, `38.88"` 도어폭 녹색 승자 표시, `+5 dBA` 소음 상승의 긍정적 파란색 바 (`F1, F11, F12, F13 -> 3`) |
| 3 | User Control and Freedom | 2 | `"Back to Catalog Matches"`가 전체 세션 초기화 실행, `#uc7-resetBtn` 실행 취소 부재, 이미지 모달 포커스 트랩/복귀 누락 (`F14, F18 -> 3`) |
| 4 | Consistency and Standards | 2 | 이중 `</>` 토글, 점선 필터 카드·무스타일 `<select>`·텍스트형 `.btn.ghost` 혼재, `ComparisonMatrix` 및 KPI 우측 잘림 (`F2, F9, F10, F19 -> 3`) |
| 5 | Error Prevention | 3 | `90° Door Open Width` 역전 하이라이트, 더블오븐 레인지의 쿡탑 단독 대체 경고 부재, 잘못된 날짜 입력 무반응 (`F12, F14, F17 -> 4`) |
| 6 | Recognition Rather Than Recall | 2 | Concierge 진입 분산(4+6+14), Discovery `546px` 다이어그램이 매칭 SKU를 `y=900` 아래로 밀어냄, BOM 총액이 `$510,912` 소계와 괴리 (`F5, F7, F16 -> 3`) |
| 7 | Flexibility and Efficiency | 2 | `~764px` 협소 캔버스에서 `RfpSubstitutionBoard` 3열 붕괴, `Install Plan` 칩 어색한 줄바꿈, `Live Skulytics` 비활성 노출 (`F4, F15, F20 -> 3`) |
| 8 | Aesthetic and Minimalist Design | 1 | 4단 상단 크롬 중첩, `Preset 11` 61개+ 배지·필 도배, 좌측 채팅창 `300px+` 공백, VE 배지 가로 `700px` 팽창 (`F1, F2, F3, F6 -> 2`) |
| 9 | Error Recovery | 3 | 날짜 비표준 입력 시 인라인 안내 부재 및 비교 화면 뒤로가기 시 필터 맥락 소실 (`F14, F18 -> 4`) |
| 10 | Help and Documentation | 2 | `90° Door Open Width`, `Drop Ship vs White Glove`, 시중가 대비 상업용 순단가(`$1,869.15/u` vs `$1,795/u`) 차이 설명 부재 (`F15, F16 -> 3`) |
| **Total** | | **22 / 40** | **Acceptable (55%)** — 도메인 엔진은 탄탄하나 셸 압박·시각적 잡음·의미적 엣지케이스로 B2B 완성도 저하 |

---

## Design Specificity Verdict

- **LLM Assessment:** 도메인 로직과 커스텀 A2UI 컴포넌트(`CrosswalkSplitCard`, `ClearanceFitDiagram`, `UnitMixSuiteMatrix`, `RfpSubstitutionBoard`, `TradeoffParetoExplorer`, `SuiteElevationBoard`)는 북미 LG B2B 조달 의사결정에 고도로 특화되어 있습니다. 그러나 정작 화면 전체의 첫인상과 밀도 제어는 **한국어 내부 데모 셸(`LGE DEMO`, `🏠 대시보드 홈`) + 범용 AI 2단 채팅 템플릿 + 과도한 카드·필(pill) 도배**에 갇혀 있어, [PRODUCT.md](file:///d:/dev/lg-demo-web/PRODUCT.md)가 지향하는 *"비즈니스적으로 안정적이고, 촌스럽고 투박하지 않으며, 밀도 있고 정갈한 북미 B2B 포털"*과 충돌합니다.
- **Deterministic Scan (`impeccable detect --json`):**
  - `public/index.html` 총 44건 중 `#view-uc7`(L485–615) 직접 매치: `undersized-ui-text` 3건(`10.5px`: `.uc7-eyebrow`, `#uc7-statusLine`, `#uc7-streamToggleMiniBtn`), `cramped-padding` 1건(`#uc7-streamBanner`), 페이지 공통 `overused-font`(`Plus Jakarta Sans`, `Inter`) 및 `nested-cards`, 그리고 오탐 `broken-image` 1건(`#uc7-imageModalImg[hidden]`).
  - `public/uc7-a2ui-catalog.mjs` 총 17건: `overused-font` 15건(`Plus Jakarta Sans` ×12, `Inter` ×3), `side-tab` 1건(L1885 `border-left: 4px solid #1D4ED8`), 오탐 `codex-grid-background` 1건(L1505 건축 입면도 캔버스).
  - `public/uc7-a2ui-export.mjs` 총 3건: `side-tab` 1건(L377), `overused-font` 2건(`Arial`).
  - `public/uc7-a2ui.css`, `uc7-a2ui-demo.mjs`, `uc7-a2ui-presets.mjs` 단독 스캔은 `0건` (HTML 컨텍스트 분리로 인한 비검출).
- **Visual Overlays & Shadow-DOM Audit (`1440×900`):**
  - **오버레이 상태:** `impeccable live-server`는 포트 `8400`에서 정상 기동 및 종료(`--keep-inject`)되었으나, 브라우저 서브에이전트(`webview_browser`)의 보안 샌드박스가 `window`/`document` DOM 주입(`page.evaluate`, `<script>` 삽입)을 차단하여 페이지 내 `[impeccable]` 시각 오버레이는 실행되지 않았습니다(대체 신호: Playwright 로케이터 바운딩박스·텍스트 감사 + 정적 소스·CLI 검출 결합).
  - **실측 핵심 결함:** `1440×900`에서 `#view-uc7` 카드 내부 실폭이 `558.8px`까지 좁아지면서 `ComparisonMatrix`(`min-width: 620px`) 3번째 열(`LDNTH862S`)이 우측에서 잘리고, `USD Quote` KPI 행의 `$1,869.15/u`가 `$1,869.15/`로 잘리며, 5개 화면 모두에서 `ResizeObserver loop completed with undelivered notifications.` 콘솔 오류가 발생했습니다.

---

## Overall Impression

UC7의 **알맹이(3계층 AI 오케스트레이션, Skulytics/SQLite 실데이터 그라운딩, 4대 가전 MEP·클리어런스·타사 크로스워크·RFP VE·BOM 수식)는 이미 수준급**입니다. 하지만 **껍질(레이아웃 셸, 정보 위계, 시각적 절제)**이 그 가치를 깎아내리고 있습니다.

`1440×900` 데스크톱에서 화면을 열면 좌측 `260px` 한국어 이모지 사이드바(`🏠 대시보드 홈`)와 `400px` AI 채팅 패널이 전체 너비의 **46%(`660px`)**를 점유해 우측 의사결정 캔버스를 `~764px`(카드 내부 `558.8px`)로 압박하고, 그마저도 `+41.6px` 가로 오버플로(`1481.6px`)가 발생합니다. 여기에 **4중 상단 헤더**, **모든 카드·스펙에 똑같이 씌운 알약(pill) 도배**, **Discovery 첫 화면을 가리는 546px 도면**, **2,075px 아래에 묻힌 `$609,568.74` BOM 총액**이 겹쳐 "정갈한 LG B2B 엔터프라이즈 데스크"가 아니라 "투박한 내부 AI 데모 화면"처럼 보이게 만듭니다. **가장 큰 개선 기회는 `#view-uc7` 진입 시 호스트 사이드바 공간을 회수해 캔버스 폭을 1,000px+로 넓히고, 카드·배지 밀도를 타이포그래피 중심으로 정돈해 1스크린 내 의사결정 완결성을 회복하는 것입니다.**

---

## What's Working

1. **B2B 도메인 특화 A2UI 시각화 (`public/uc7-a2ui-catalog.mjs`)**: `CrosswalkSplitCard`, `ClearanceFitDiagram`, `UnitMixSuiteMatrix`, `RfpSubstitutionBoard`, `TradeoffParetoExplorer`, `SuiteElevationBoard`는 일반 챗봇이 줄 수 없는 건축·MEP·VE 의사결정 도구를 정확히 구현했습니다. (실측상 이미지 컨테이너 오버플로 `0건`, 크로스워크 좌우 정렬 오차 `0px`, Concierge 배지 Y축 오차 `0px` 유지)
2. **결정론적 가격·물류·TCO 엔진 (`public/uc7-a2ui-presets.mjs`)**: 수량별 할인(5–18% + 스위트 2%), 53ft 트럭 적재량/중량, `$0.16/kWh` 에너지 비용, 2026 ThinQ 리베이트가 Local Preset과 Live FastAPI 간 100% 일관되게 계산됩니다.
3. **절제된 기본 팔레트·수치 정렬·이해관계자 내보내기 (`public/uc7-a2ui.css`, `uc7-a2ui-export.mjs`)**: `#F8F7F4`/`#FFFFFF` 웜 뉴트럴 바탕, `#A50034` 크림슨 포인트, `tabular-nums` 숫자 정렬, 영문 전용 `LgEnglishDateTimeInput`, 원클릭 Gmail/Outlook HTML·단독 HTML 내보내기가 북미 B2B 실무에 정확히 맞습니다.

---

## Priority Issues

### [F1 · P0] 호스트 셸 `+41.6px` 가로 오버플로 및 한국어 사이드바의 캔버스 압박
- **What:** `body.uc7-active #main-content`(`public/uc7-a2ui.css:4-8`)에 `min-width: 0`이 없어 `260px` 한국어 `#sidebar`(`LGE DEMO`, `🏠 대시보드 홈`)와 `#view-uc7`이 합산 `1481.6px`로 `1440px` 뷰포트를 넘기며 우측 컨트롤을 밀어내고, 결정 캔버스를 `~764px`(카드 내부 `558.8px`)로 좁혀 `ComparisonMatrix` 열 잘림(`F10`)과 `RfpSubstitutionBoard` 3열 붕괴(`F4`)를 연쇄 유발합니다.
- **Why it matters:** 북미 B2B 파트너 데모 첫인상을 "한국어 내부 테스트 앱"으로 깨뜨릴 뿐 아니라, 고밀도 비교표·VE 보드·KPI 카드가 실제로 잘려 보이는 최상위 구조 결함입니다.
- **Fix:** `body.uc7-active #main-content`에 `min-width: 0; overflow: hidden;`을 적용하고, `#view-uc7` 활성화 시 `#sidebar`를 `64px` 아이콘 레일 또는 상단 초슬림 UC 전환 드롭다운으로 자동 축소해 캔버스에 `~200px` 이상 폭을 돌려주세요.
- **Suggested command:** `/impeccable layout`

### [F2 · P1] 4중 상단 헤더 중첩 · 중복 Stream 버튼 · Cramped Banner & 텍스트 잘림
- **What:** 초기 화면 상단에 `#sidebar` 상단 → `52px` `#uc7-adminBar` → `40px` `#uc7-streamBanner`(`height: 40px; padding: 0 22px`로 상하 여백 `0`, `detect`가 `cramped-padding` 검출) → `LgSectionHeader` 카드가 4단으로 쌓입니다. 또한 `</>` Stream 토글이 `#uc7-inspectorToggleBtn`과 `#uc7-streamToggleMiniBtn` 2곳에 중복되고, `#uc7-streamText`는 좌측 배지 문구를 반복하다가 `"Competitor Crosswalk · C…"`처럼 잘립니다.
- **Why it matters:** 실제 업무 영역 시작점(`y`)을 불필요하게 낮추고, 내부 개발용 크롬(`Local Preset`, `</> Stream`)과 잘린 라벨이 촌스럽고 산만한 인상을 줍니다.
- **Fix:** `#uc7-adminBar`를 기본 접힘(`is-admin-folded`) 상태로 두어 파트너 시연 모드를 기본값으로 전환하고, `#uc7-streamToggleMiniBtn` 중복 버튼을 제거하며, `LgSectionHeader`를 무거운 카드 박스 대신 깔끔한 보더리스 페이지 타이포그래피로 단순화하고 `#uc7-streamText`의 중복 접두사를 제거하세요.
- **Suggested command:** `/impeccable distill`

### [F6 · P1] 카드·알약(Pill) 과잉 도배 ("Card-and-Pill Wallpaper") 및 `side-tab` 진부함
- **What:** `SectionHeader`, `KpiStrip`, `ComplianceCallout`, `ProductCard`, `UnitMixSuiteMatrix`의 모든 블록이 동일한 `1px solid #E7E5E4` `12px` 흰 카드로 감싸져 있고, 폭·마감·연료 등 단순 속성까지 모두 둥근 파스텔 알약(`.badge`)으로 렌더링됩니다(`Preset 11` 단일 화면에만 **61개 이상**의 배지/필). 또한 `LgComplianceCallout`(`uc7-a2ui-catalog.mjs:1885`) 및 이메일 내보내기가 AI 템플릿의 전형인 `border-left: 4px solid #1D4ED8`(`side-tab`)을 사용합니다.
- **Why it matters:** 상태 경고(`ADA`, `ThinQ Rebate`)와 일반 치수(`23.63" W`, `PrintProof Stainless`)가 같은 시각적 무게로 경쟁해 시선 피로도와 촌스러움이 급증합니다.
- **Fix:** 일반 스펙 속성 필을 `23.63" W · PrintProof Stainless · Induction` 형태의 정갈한 인라인 타이포그래피로 덜어내고, 배지는 규정/할인/상태 지표에만 한정하세요. `side-tab` 좌측 굵은 파란 선은 은은한 상단/전체 보더 + 아이콘 톤으로 교체하세요.
- **Suggested command:** `/impeccable quieter`

### [F7 & F8 · P1] 고밀도 화면의 Fold 매몰 — Discovery 제품 미노출(`y>900`) 및 BOM `$609,568.74` 총액 실종(`y>1800`)
- **What:** `Preset 3` / `Preset 7`(Discovery/Crosswalk)에서는 상단 헤더 + 경고 콜아웃 + `546px` SVG 도면 + 7개 필터 카드가 `y=48..890`을 다 채워 첫 번째 추천 제품 카드가 스크롤 아래로 밀립니다. `Preset 11`(90-Unit Suite BOM)에서는 3개 타입 × 4개 슬롯 카드가 `2,220px` 높이로 펼쳐져 `$609,568.74` 최종 합계와 `3× 53ft Truck` 물류 요약이 `y=1800+` 아래에 파묻힙니다.
- **Why it matters:** 파트너가 제품을 묻거나 수량을 바꿀 때 핵심 결과(매칭 모델, 60만 달러 최종 견적)가 화면에 보이지 않아 의사결정 흐름이 끊깁니다.
- **Fix:** Discovery에서는 컴팩트한 1줄 필터 바 + 매칭 제품 카드를 최상단에 배치하고 대형 SVG 도면/크로스워크를 접이식 또는 우측/탭 뷰로 전환하세요. Suite BOM에서는 상단/하단에 **Sticky 요약 바(`90 Units · 20% Off · $609,568.74 · Schedule Consultation`)**를 고정하고 타입별 아코디언 접기를 지원하세요.
- **Suggested command:** `/impeccable layout`

### [F10, F11, F12, F13 · P1] 비교표 우측 잘림 및 데이터 신뢰도·의미적 시그널 역전
- **What:**
  1. (`F10`) `1440×900` 실측에서 `ComparisonMatrix`(`min-width: 620px`) 3번째 열(`LDNTH862S`)과 `USD Quote` KPI `$1,869.15/u`가 카드 폭(`558.8px`)을 넘어 우측이 잘립니다.
  2. (`F11`) `LRSXC2306S`(Side-by-Side) 썸네일에 French Door 사진(`LF26C8210S`)이 연결되어 있고, 타사/LG 썸네일에 외부 `CR` 스티커가 박혀 있습니다.
  3. (`F12`) `Preset 9` 비교표의 `90° Door Open Width`에서 가장 넓은 `38.88"`가 녹색 `.winner`로 강조됩니다.
  4. (`F13`) `Preset 7` Bosch 비교에서 소음이 오히려 커지는 `Acoustic Delta +5 dBA`(`44 dBA` vs `39 dBA`)가 긍정적인 파란 진행 바(`#1D4ED8`)로 표시됩니다.
- **Why it matters:** [PRODUCT.md](file:///d:/dev/lg-demo-web/PRODUCT.md)의 핵심 약속인 "데이터 정직성과 MEP/설계자 신뢰"를 직접 훼손합니다.
- **Fix:** `F1` 캔버스 확장과 함께 테이블 최소폭/KPI 타이포 크기를 조정해 잘림을 0으로 만들고, `LRSXC2306S` 사진 교체 및 클린 컷아웃 적용, 이종 카테고리 비교 시 `.winner` 하이라이트 해제, `+dBA` 소음 증가는 앰버 경고 톤(`louder than baseline`)으로 분기하세요.
- **Suggested command:** `/impeccable clarify` / `/impeccable harden`

---

## Persona Red Flags

1. **Impatient Power User — "Alex"**
   - `#sidebar` 자동 축소가 안 되어 `1440px`에서도 `ComparisonMatrix` 3열(`LDNTH862S`)이 잘리고(`F1, F10`), `RfpSubstitutionBoard`가 세로로 1열 붕괴(`F4`)합니다.
   - `Preset 11`에서 90세대 수량·모델을 조정할 때 `+/-` 스텝퍼 3개와 개별 `<select>` 9개를 일일이 눌러야 하며(`F8`), `Cmd/Ctrl+K` 빠른 전환이 없고 `+ Example B2B prompts`에 14개 항목이 평면 나열되어 있습니다(`F5`).

2. **Accessibility-Dependent User — "Sam"**
   - 호스트 툴바 및 Shadow-DOM 내부 컨트롤(`.swatch-btn`, `.seg-pill`, `.step-btn`, `.tile`, `.mini-thumb`, `.lock-btn`, `.day`) 전반에 `:focus-visible` 스타일이 누락되어 있습니다(`F14`).
   - `#uc7-imageModal`이 열릴 때 키보드 `Tab` 포커스 트랩과 닫기(`Esc`) 후 원래 썸네일로 포커스 복귀가 동작하지 않으며, `LgEnglishDateTimeInput`은 잘못된 날짜 입력 시 아무 안내 없이 무시합니다(`F14`).
   - `.uc7-eyebrow`, `#uc7-statusLine`, `.uc7-stage-pill` 등 `10px–11.5px` 극소형 기능 텍스트가 다수 존재합니다(`F19`).

3. **Multifamily Procurement Director — "Elena"** *(derived from `PRODUCT.md` `## Users`)*
   - `Preset 11`에서 3개 타입 소계 합(`$142,704 + $289,656 + $78,552 = $510,912`)과 하단 `Locked Project Total ($609,568.74)` 사이에 **`$98,656.74`의 설명 없는 차이**(설치·보증·세금 합산 내역 미표기)가 존재하고 총액 자체가 `y=1800+` 아래에 숨어 있습니다(`F8, F16`).
   - `Preset 8`에서 `Home Depot Low $1,795/u` 바로 아래에 상업용 순단가 `$1,869.15/u`(`+$74.15/u` 더 비쌈)가 사유 설명 없이 노출되어 견적 설득력을 떨어뜨립니다(`F15`).

4. **MEP / Architect Specifier — "Marcus"** *(derived from `PRODUCT.md` `## Users`)*
   - `ComparisonMatrix`가 `38.88"` 도어 개폐 폭을 녹색 최적치로 표시하고(`F12`), `CrosswalkSplitCard`가 `+5 dBA` 소음 상승을 긍정적 파란 바로 렌더링합니다(`F13`).
   - `RfpSubstitutionBoard`(`Preset 12`)가 29.88" KitchenAid 더블오븐 레인지(`KFED500EBS`)의 대체품으로 오븐이 없는 30.69" 인덕션 쿡탑(`CBIH3013BE`)을 경고 없이 제안합니다(`F17`).

---

## Minor Observations

- 좌측 `.uc7-chat-pane`이 `justify-content: space-between` 때문에 상단 스타터 카드 4개와 하단 입력창 사이에 `300px+` 빈 공백이 생기며, 우측 6개 워크플로 타일과 기능도 겹칩니다(`F3`).
- `Preset 8` `Install Plan`에서 `Drop Ship`·`Standard` 다음 줄에 `White Glove ($240/u)` 1개만 외톨이로 떨어지고, `$43,606.35` 총액이 3번 반복됩니다(`F15`).
- Local Preset 모드에서 상단 `Live Skulytics` 체크박스가 비활성(disabled) 회색 상태로 고정 노출되어 불필요한 데드 컨트롤을 만듭니다(`F20`).
- `LgEnglishDateTimeInput`과 이메일 내보내기의 폰트 패밀리(`Inter`, `Arial`) 및 버튼 텍스트 내 ASCII 화살표(`->`)가 전체 타이포 톤과 미세하게 어긋납니다(`F21`).

---

## Questions to Consider

1. **`#view-uc7` 진입 시 호스트 `LGE DEMO` 한국어 사이드바를 자동 축소(64px)하거나 헤더 스위처로 대체하면 어떨까요?** 즉시 가로 `200px+`를 확보해 `ComparisonMatrix` 잘림, KPI 잘림, `RfpSubstitutionBoard` 1열 붕괴를 한 번에 해결하고 북미 B2B 몰입감도 지킬 수 있습니다.
2. **Concierge와 Discovery의 진입 밀도를 1단계 줄일 수 있을까요?** 좌측 채팅 스타터 중복 4장을 걷어내고, Discovery에서 546px 도면을 접이식/사이드 탭으로 돌리면 파트너가 첫 스크롤 없이 1초 만에 추천 SKU와 가격을 비교할 수 있습니다.
3. **고액(`$609k`) BOM과 USD Quote 화면에서 '신뢰 방어(Trust Defense)'를 어떻게 강화할까요?** 상시 고정(Sticky) 합계 바, 소계→총액(`$510,912 → $609,568.74`) 4줄 비용 브리지, 시중가 대비 상업용 순단가 차이 설명을 넣어야 구매 담당자가 망설임 없이 상담 예약을 누릅니다.

---

## All Findings (총 21건: P0 1 · P1 13 · P2 6 · P3 1)

| ID | P | H | Where | What | Fix |
|---|---|---|---|---|---|
| F1 | P0 | H2, H8 | `#sidebar`, `body.uc7-active #main-content` (`uc7-a2ui.css:4-8`) | `+41.6px` 가로 오버플로(`1481.6px`) 및 한국어 `260px` 사이드바가 캔버스를 `~764px`(카드 `558.8px`)로 압박 | `min-width: 0; overflow: hidden;` 추가 및 `uc7-active` 시 사이드바 `64px` 자동 축소 |
| F2 | P1 | H8, H4 | `#uc7-adminBar`, `#uc7-streamBanner`, `LgSectionHeader` | 4단 상단 크롬 중첩, `</>` 토글 2중 배치, `height: 40px` `cramped-padding`, 배너 텍스트 말줄임 | Admin Bar 기본 접힘, 미니 `</>` 버튼 제거, `SectionHeader` 보더리스화, 배너 중복 접두사 제거 |
| F3 | P1 | H8, H1 | `.uc7-chat-pane`, `.uc7-empty-starters` (`uc7-a2ui.css:302-418`) | 채팅 상·하단 사이 `300px+` 빈 공백 및 우측 캔버스와 중복되는 4개 스타터 카드 | 중복 스타터 카드 제거(또는 입력창 위 2~3개 슬림 칩 배치) 및 채팅 수직 정렬 개선 |
| F4 | P1 | H7, H8 | `LgRfpSubstitutionBoard` (`uc7-a2ui-catalog.mjs:2800-2975`) | `780px` 브레이크포인트로 인해 3열 VE 행이 세로 1열로 붕괴되고 배지가 `~700px` 폭으로 팽창 | `F1` 캔버스 확장 + 브레이크포인트 `640px` 하향 + `.pane-bridge .badge { width: fit-content }` |
| F5 | P1 | H6, H8 | `#uc7-promptsDisclosure`, `buildUc7ConciergeSurface` | 14개 프롬프트 비그룹 평면 나열 및 Concierge 6개 타일(`>4` 작업기억 규칙 위반) | 14개 프롬프트를 3~4개 카테고리로 그룹화, Concierge 핵심 4타일 + "더 보기" 토글 |
| F6 | P1 | H8, H4 | `SHARED_STYLES .badge`, `LgUnitMixSuiteMatrix`, `LgComplianceCallout` | 일반 스펙까지 모두 배지화(`Preset 11` 61개+ 필) 및 `border-left: 4px solid #1D4ED8`(`side-tab`) | 일반 스펙은 인라인 텍스트(`·` 구분)로 전환, 배지는 상태·인증 한정, `side-tab` 보더 제거 |
| F7 | P1 | H6, H8 | `buildUc7DiscoverySurface`, `LgClearanceFitDiagram` | 상단 `546px` SVG/크로스워크 + 7개 필터가 첫 제품 카드를 `y=900` 아래로 밀어냄 | 컴팩트 1줄 필터 + 제품 카드 최상단 배치, 대형 도면은 접이식/탭으로 전환 |
| F8 | P1 | H8, H4 | `LgUnitMixSuiteMatrix` (`uc7-a2ui-catalog.mjs:2347-2669`) | `2,220px` 세로 확장으로 `$609,568.74` 총액과 트럭 물류가 `y=1800+` 아래 매몰 | Sticky BOM 요약 바 고정 및 타입별 아코디언 접기/펼치기 지원 |
| F9 | P1 | H4, H8 | `uc7-a2ui.css:856`, `.slot-select`, `.btn.ghost`, `#uc7-liveSkulyticsCheck` | `1px dashed` 필터 카드, 무스타일 `<select>`, 평문형 `.btn.ghost`, 기본 체크박스 혼재 | 실선 유틸리티 바, 토큰 기반 `<select>`/체크박스 스타일 통일, `.btn.ghost` 경계 부여 |
| F10 | P1 | H1, H4 | `LgComparisonMatrix` (`L786-791`), `USD Quote` 4열 KPI 행 | `1440×900` 실측에서 비교표 3열(`LDNTH862S`) 우측 잘림 및 KPI `$1,869.15/u` → `$1,869.15/` 잘림 | `F1` 폭 확보 + 테이블 `min-width` 유연화 + KPI 카드 패딩/폰트 스케일 조정 |
| F11 | P1 | H2, H4 | `UC7_NA_LG_CATALOG[0]` (`uc7-a2ui-presets.mjs:52-78`) | `LRSXC2306S`(Side-by-Side)에 French Door 사진 오매칭 및 썸네일 내 외부 `CR` 스티커 노출 | 정확한 Side-by-Side 이미지로 교체 및 클린 컷아웃 썸네일 적용 |
| F12 | P1 | H2, H5 | `buildUc7CompareSurface` (`uc7-a2ui-presets.mjs:2333`) | `90° Door Open Width`에서 가장 넓은 `38.88"`를 녹색 `.winner`로 잘못 강조 | 동일 카테고리 비교 시 최소 간극에만 `.winner` 적용, 이종 카테고리 비교 시 강조 생략 |
| F13 | P1 | H2 | `LgCrosswalkSplitCard` (`uc7-a2ui-catalog.mjs:1305-1452`) | `+5 dBA` 소음 증가(`44` vs `39 dBA`)가 긍정적 파란색(`#1D4ED8`) 진행 바로 표시됨 | 소음 상승(`delta > 0`) 시 앰버 경고 톤 + `louder than baseline` 명시 라벨 분기 |
| F14 | P1 | H3, H5, H9 | `uc7-a2ui.css`, `uc7-a2ui-catalog.mjs`, `uc7-a2ui-demo.mjs:1140` | 호스트·Shadow-DOM `:focus-visible` 링 누락, `#uc7-imageModal` 포커스 트랩/복귀 부재, 비표준 날짜 입력 무반응 | 전역/Shadow-DOM `:focus-visible` (`2px solid #A50034`) 추가, 모달 트랩/복귀 및 날짜 인라인 오류 표시 |
| F15 | P2 | H7, H8 | `buildUc7QuoteSurface` (`uc7-a2ui-presets.mjs:2394-2452`) | `Install Plan` 2+1 외톨이 줄바꿈, `$43,606.35` 3회 반복, 시중 최저가(`$1,795`) 대비 순단가(`$1,869.15`) 역전 사유 미설명 | 균등 3열 세그먼트/타일화, 총액 중복 축소, 상업용 순단가(할인·설치·보증) 산출 근거 1줄 안내 |
| F16 | P2 | H1, H2, H6 | `LgUnitMixSuiteMatrix` (`uc7-a2ui-catalog.mjs:2556-2656`) | 타입별 소계 합(`$510,912`)과 `Locked Project Total` (`$609,568.74`) 간 `$98,656.74` 차이 미설명 | `.summary-bar`에 Equipment Net + Install + Warranty + Tax 8.25% 4줄 브리지 표기 |
| F17 | P2 | H2, H5 | `resolveLocalRfpLines` (`uc7-a2ui-presets.mjs:2887-3041`) | `KFED500EBS`(29.88" 더블오븐 레인지)를 오븐 없는 30.69" 쿡탑(`CBIH3013BE`)으로 경고 없이 대체 | 동일 레인지 라인 매칭 또는 `Cooktop only · +0.81" cutout` 명시 경고 배지 부착 |
| F18 | P2 | H3, H6 | `buildUc7CompareSurface:2356`, `dom.resetBtn` (`demo.mjs:1034`) | `"Back to Catalog Matches"`가 `reset_workspace`를 호출해 필터 초기화, `#uc7-resetBtn` 실행 취소 부재 | 직전 Discovery 쿼리/필터 히스토리 복원 및 변경된 견적·BOM 초기화 시 확인/되돌리기 제공 |
| F19 | P2 | H8, H4 | `public/index.html:494,548,575`, `uc7-a2ui.css` | `.uc7-eyebrow`, `#uc7-statusLine`, `#uc7-streamToggleMiniBtn` 등 `10px–11.5px` 극소형 기능 텍스트 | 보조 라벨·배지 최소 폰트 크기를 `12px`(불가피한 마이크로 캡션 최소 `11px`) 이상으로 상향 |
| F20 | P2 | H7, H8 | `#uc7-liveSkulyticsCheck`, `bindResponsiveLayout` (`catalog.mjs:45`) | Preset 모드에서 비활성 체크박스 상시 노출 및 5개 화면 공통 `ResizeObserver loop` 콘솔 경고 | Preset 모드 시 `Live Skulytics` 숨김/접힘, `bindResponsiveLayout` `requestAnimationFrame` 디바운스 |
| F21 | P3 | H8, H4 | `LgEnglishDateTimeInput`, `presets.mjs:1578`, `export.mjs`, `SectionHeader` | `Inter`/`Arial`/`Plus Jakarta Sans` 폰트 혼재, ASCII `->` 화살표, 파란/크림슨 아이브로 컬러 불일치 | `IBM Plex Sans` 단일 본문/UI 폰트 통일, `→` 기호 치환, 아이브로 `#64748B`/`#A50034` 정돈 |
