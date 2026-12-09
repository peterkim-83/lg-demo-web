# UC7 — LG B2B A2UI v1.0 Studio: OCI & Secret Setup Guide

## 1. Skulytics 2종 API 키 안내 (실측 확인)

Skulytics 공식 인증 문서(`authentication.md`) 및 실서버 테스트 결과:

- **`API Key` (Public / client-side requests)**: **`GET /v3/e-commerce/product*` 제품·가격·스펙·에셋·문서·리베이트·리뷰 조회용**.
  - 단, 5,000 hits 체험판 쿼터 보호를 위해 브라우저에는 절대 노출하지 않고 **서버 시크릿(`/run/secrets/uc7/a2ui.json`)과 로컬 `.secrets/`에만 보관**합니다.
- **`Secret API Key` (server-side)**: `POST /v3/customer-portal/sub-client` 등 Sub-Client 관리자 API 전용 (제품 `GET` 조회에 사용하면 `401` 반환).

---

## 2. 로컬/OCI SQLite 데이터셋 구축 (Verified 4 Categories + `date_added_from=1/1/2024`)

실측 확인된 LG 가전 4대 카테고리(`Refrigeration`, `Cooking`, `Washers & Dryers`, `Dishwashers`)의 현행 Active 모델과 10개 엔드포인트 전체를 수집합니다.

### 방법 A: PowerShell 환경변수
```powershell
$env:SKULYTICS_API_KEY = "<YOUR_SKULYTICS_PUBLIC_API_KEY>"

# 1) 예상 API 호출량 확인 (0 hits)
python scripts/sync_skulytics_sqlite.py --dry-run

# 2) 최신 Active LG 40개 모델 풀 스펙 + 경쟁사 참조 4종 수집 (~50-75 hits)
python scripts/sync_skulytics_sqlite.py --db .secrets/skulytics.db --max-hits 150
```

### 방법 B: 로컬 JSON 설정 파일 (`.secrets/uc7-a2ui.local.json`)
```json
{
  "llm": {
    "provider": "azure_openai_responses",
    "endpoint": "https://aoai-sy1.openai.azure.com/openai/responses?api-version=2025-04-01-preview",
    "apiKey": "<AZURE_OPENAI_API_KEY>",
    "model": "gpt-6-luna",
    "timeoutSeconds": 35
  },
  "skulytics": {
    "baseUrl": "https://api.skulytics.io",
    "apiKey": "<YOUR_SKULYTICS_PUBLIC_API_KEY>"
  },
  "sqlitePath": ".secrets/skulytics.db",
  "sessionTtlSeconds": 1800
}
```
> 키 없이 오프라인 시드만 만들 때: `python scripts/sync_skulytics_sqlite.py --db .secrets/skulytics.db --seed-builtin` (0 API hits)

---

## 3. OCI FastAPI 시크릿 & SQLite 배치

1. OCI 서버 `/run/secrets/uc7/a2ui.json` (`chmod 600`)에 `llm` + `skulytics.apiKey` + `"sqlitePath": "/data/uc7-a2ui/skulytics.db"` 설정.
2. SQLite WAL + Gunicorn 4-워커 공유 세션(`uc7_ephemeral_kv` 테이블)을 위해 `/data/uc7-a2ui` 디렉터리에 쓰기 권한 확보.
3. `routers/liam_calls.py`의 `verify_uc3_liam_user` 인증 공유 + `app.include_router(uc7_router)` 등록.
4. `nginx-proxy-manager`에서 `/uc7/a2ui/turn` 전용 `proxy_buffering off; proxy_cache off; proxy_read_timeout 120s;` 적용.
