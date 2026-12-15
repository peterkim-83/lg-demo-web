import asyncio
import importlib
import json
import sqlite3
import sys
import types
from pathlib import Path

import httpx
import pytest


def _install_stubs():
    """Stub FastAPI, firebase_admin, and fetchdoc when running outside OCI."""
    fastapi = sys.modules.get("fastapi")
    if fastapi is None:
        fastapi = types.ModuleType("fastapi")
        sys.modules["fastapi"] = fastapi

    if not hasattr(fastapi, "HTTPException"):
        class HTTPException(Exception):
            def __init__(self, status_code, detail=None, headers=None):
                super().__init__(detail)
                self.status_code = status_code
                self.detail = detail
                self.headers = headers
        fastapi.HTTPException = HTTPException

    if not hasattr(fastapi, "APIRouter"):
        class APIRouter:
            def get(self, _path):
                return lambda fn: fn

            def post(self, _path):
                return lambda fn: fn

            def delete(self, _path):
                return lambda fn: fn
        fastapi.APIRouter = APIRouter
    else:
        if not hasattr(fastapi.APIRouter, "get"):
            fastapi.APIRouter.get = lambda self, _path: (lambda fn: fn)
        if not hasattr(fastapi.APIRouter, "delete"):
            fastapi.APIRouter.delete = lambda self, _path: (lambda fn: fn)

    if not hasattr(fastapi, "Depends"):
        fastapi.Depends = lambda dep: dep
    if not hasattr(fastapi, "Request"):
        class Request:
            def __init__(self, headers=None):
                self.headers = headers or {}
        fastapi.Request = Request

    responses = sys.modules.get("fastapi.responses")
    if responses is None:
        responses = types.ModuleType("fastapi.responses")
        sys.modules["fastapi.responses"] = responses
    if not hasattr(responses, "JSONResponse"):
        class JSONResponse:
            def __init__(self, content, status_code=200, headers=None):
                self.body = content
                self.status_code = status_code
                self.headers = headers or {}
        responses.JSONResponse = JSONResponse
    if not hasattr(responses, "StreamingResponse"):
        class StreamingResponse:
            def __init__(self, content, media_type="text/plain", headers=None):
                self.body_iterator = content
                self.media_type = media_type
                self.headers = headers or {}
        responses.StreamingResponse = StreamingResponse
    fastapi.responses = responses

    if "firebase_admin" not in sys.modules:
        firebase_admin = types.ModuleType("firebase_admin")
        firebase_admin.get_app = lambda name=None: object()
        firebase_admin.initialize_app = lambda *args, **kwargs: object()
        auth_mod = types.ModuleType("firebase_admin.auth")
        auth_mod.InvalidIdTokenError = type("InvalidIdTokenError", (Exception,), {})
        auth_mod.RevokedIdTokenError = type("RevokedIdTokenError", (Exception,), {})
        auth_mod.UserDisabledError = type("UserDisabledError", (Exception,), {})
        auth_mod.verify_id_token = lambda *args, **kwargs: {}
        cred_mod = types.ModuleType("firebase_admin.credentials")
        cred_mod.Certificate = lambda path: path
        firebase_admin.auth = auth_mod
        firebase_admin.credentials = cred_mod
        sys.modules["firebase_admin"] = firebase_admin
        sys.modules["firebase_admin.auth"] = auth_mod
        sys.modules["firebase_admin.credentials"] = cred_mod

    if "fetchdoc.browser_admin_routes" not in sys.modules:
        fetchdoc = types.ModuleType("fetchdoc")
        routes = types.ModuleType("fetchdoc.browser_admin_routes")
        routes.extract_fetchdoc_browser_admin_bearer_token = lambda: "stub-token"
        fetchdoc.browser_admin_routes = routes
        sys.modules["fetchdoc"] = fetchdoc
        sys.modules["fetchdoc.browser_admin_routes"] = routes


def _load_uc7_module():
    _install_stubs()
    repo_root = Path(__file__).resolve().parent.parent
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))
    import server.uc7_a2ui as uc7_a2ui
    return importlib.reload(uc7_a2ui)


def _load_sync_module():
    repo_root = Path(__file__).resolve().parent.parent
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))
    import scripts.sync_skulytics_sqlite as sync_mod
    return importlib.reload(sync_mod)


class _DummyRequest:
    def __init__(self, accept="application/json"):
        self.headers = {"accept": accept}


def test_sync_script_verified_parsers_and_seed_builtin(tmp_path):
    sync_mod = _load_sync_module()
    assert sync_mod.DEFAULT_CATEGORIES == ("Refrigeration", "Cooking", "Washers & Dryers", "Dishwashers")

    plan = sync_mod.build_sync_plan(
        categories=sync_mod.DEFAULT_CATEGORIES,
        pages_per_category=1,
        competitor_skus=sync_mod.DEFAULT_COMPETITOR_SKUS,
        enrich_details=True,
    )
    assert plan["estimated_hits"] < 100
    assert "/v3/e-commerce/product-reviews" in plan["endpoints"]

    # Test real Skulytics v3 payload parsers
    item = sync_mod.normalize_skulytics_product({
        "sku": "LL31H6530S",
        "name": "31 Cu. Ft. French Door",
        "brand": {"brand_name": "LG"},
        "category": {"category_name": "Refrigeration"},
        "filter": [{"field": "Energy Star Rated", "value": "Yes"}, {"field": "ADA Compliant", "value": "Yes"}],
    })
    sync_mod.apply_status_to_item(item, {
        "markets": [{"country": {"zipcodes": [{"zipcode": 63011, "status": "Active"}]}}]
    })
    assert item["status"] == "Active"

    # MSRP = 0 should fallback to retail_low_usd
    sync_mod.apply_price_to_item(item, {
        "price": {
            "manufacturer_price": {"msrp": {"price": 0}, "map": {"price": 0}},
            "competitor_price": {"lap": {"lowes": {"price": 3499}, "homedepot": {"price": 0}}},
        }
    })
    assert item["retail_low_usd"] == 3499.0
    assert item["retail_source"] == "Lowe's"
    assert item["effective_price_usd"] == 3499.0

    sync_mod.apply_specs_to_item(item, [
        {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '35.75"'},
        {"section": "Dimensions/Clearances/Weights", "spec": "Width (Door Open 90° with Handle)", "value": '39.25"'},
        {"section": "Dimensions/Clearances/Weights", "spec": "Depth (Total with Door Open)", "value": '48.50"'},
        {"section": "Dimensions/Clearances/Weights", "spec": "Installation Clearance", "value": 'Sides 2", Top 2", Back 2"'},
        {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "650"},
        {"section": "Shipping", "spec": "Shipping Weight", "value": "330 lbs."},
        {"section": "Cubic Feet", "spec": "Cubic Feet Measurement", "value": "54.2 ft³"},
    ])
    assert item["door_open_width_in"] == 39.25
    assert item["door_open_depth_in"] == 48.5
    assert item["clearance_text"] == 'Sides 2", Top 2", Back 2"'
    assert item["energy_kwh_yr"] == 650.0
    assert item["shipping_weight_lbs"] == 330.0
    assert item["cubic_feet"] == 54.2

    clean_docs = sync_mod.sanitize_documents([
        {"role": "Broken", "url": "https://assets.skulytics.io/assets/docs/LBNC15231V-105164464."},
        {"role": "Quick Specs", "url": "https://assets.skulytics.io/assets/docs/LRFLS3216S.pdf"},
    ])
    assert len(clean_docs) == 1
    assert clean_docs[0]["role"] == "Quick Specs"

    db_path = tmp_path / "skulytics.db"
    counts = sync_mod.seed_builtin_db(db_path)
    assert counts["lg_products"] == 12
    assert counts["competitor_refs"] == 4

    conn = sqlite3.connect(db_path)
    fts_cnt = conn.execute("SELECT COUNT(*) FROM lg_products_fts").fetchone()[0]
    reb_cnt = conn.execute("SELECT COUNT(*) FROM lg_rebates").fetchone()[0]
    conn.close()
    assert fts_cnt == 12
    assert reb_cnt == 1


def test_uc7_auth_reuse_and_shared_ttl_store_across_workers(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))

    import server.liam_calls as liam_calls
    assert uc7.verify_uc3_liam_user is liam_calls.verify_uc3_liam_user

    # Simulate 2 separate Gunicorn worker processes sharing the same SQLite DB
    worker_a = uc7.SharedTTLStore("sessions", default_ttl_seconds=1800)
    worker_b = uc7.SharedTTLStore("sessions", default_ttl_seconds=1800)
    worker_a.set("sess_worker_test", {"selectedSku": "LRFLC2716S", "units": 25}, sqlite_path=db_path)
    loaded = worker_b.get("sess_worker_test", sqlite_path=db_path)
    assert loaded["selectedSku"] == "LRFLC2716S"
    assert loaded["units"] == 25

    health = asyncio.run(uc7.uc7_health())
    assert health.status_code == 200
    assert health.body["protocol"] == "a2ui-1.0"
    assert health.body["counts"]["lg_products"] == 12

    # Query planner maps "laundry"/"washer" to "Washers & Dryers"
    plan = uc7.plan_search_query("Show ADA laundry washers", {})
    assert "Washers & Dryers" in plan["categories"]
    assert plan["ada_compliant"] is True


def test_allow_live_skulytics_guard_blocks_and_ephemeral_lookup(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": "", "model": "\ufeff gpt-6-luna "},
            "skulytics": {"baseUrl": "https://api.skulytics.io", "apiKey": "sk-public-key", "persistLiveLookups": False},
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))
    loaded_cfg = uc7.load_uc7_config()
    assert loaded_cfg["llm"]["model"] == "gpt-6-luna"
    assert loaded_cfg["skulytics"]["apiKey"] == "sk-public-key"
    assert loaded_cfg["skulytics"]["persistLiveLookups"] is False
    assert loaded_cfg["dataRetentionTtlSeconds"] == 0

    called_urls = []

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, headers=None):
            called_urls.append((url, params))
            if url.endswith("/v3/e-commerce/product"):
                return httpx.Response(
                    200,
                    json={
                        "data": [{
                            "sku": "GEUNLISTED99",
                            "name": "GE Profile 36-Inch Unlisted Fridge",
                            "brand": {"brand_name": "GE Profile"},
                            "category": {"category_name": "Refrigeration"},
                            "attributes": {"measurements": {"width": "35.75 in."}},
                        }]
                    },
                    request=httpx.Request("GET", url),
                )
            if url.endswith("/v3/e-commerce/product/specs"):
                return httpx.Response(200, json={"data": []}, request=httpx.Request("GET", url))
            return httpx.Response(
                200,
                json={"data": [{"price": {"manufacturer_price": {"msrp": {"price": 0}}, "competitor_price": {"lap": {"homedepot": {"price": 2399}}}}}]},
                request=httpx.Request("GET", url),
            )

    monkeypatch.setattr(uc7.httpx, "AsyncClient", FakeAsyncClient)

    req_off = uc7.Uc7TurnRequest(message="Find LG equivalent for GEUNLISTED99", allow_live_skulytics=False, stream=False)
    res_off = asyncio.run(uc7.uc7_turn(req_off, _DummyRequest("application/json"), _user={}))
    assert len(called_urls) == 0
    assert "Live Skulytics Lookup is OFF" in res_off.body["reply"]

    req_on = uc7.Uc7TurnRequest(message="Find LG equivalent for GEUNLISTED99", allow_live_skulytics=True, stream=False)
    res_on = asyncio.run(uc7.uc7_turn(req_on, _DummyRequest("application/json"), _user={}))
    assert len(called_urls) == 3
    assert res_on.body["data_source"] == "Live Skulytics API (Ephemeral)"

    conn = sqlite3.connect(db_path)
    row = conn.execute("SELECT COUNT(*) FROM competitor_refs WHERE sku = 'GEUNLISTED99'").fetchone()[0]
    conn.close()
    assert row == 0


def test_azure_responses_llm_validation_and_fallback_and_sse(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {
                "endpoint": "https://aoai-sy1.openai.azure.com/openai/responses?api-version=2025-04-01-preview",
                "apiKey": "az-test-key",
                "model": "gpt-6-luna",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    class BadLlmClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            assert '"output_format": "json"' in json["input"]
            bad_payload = {
                "output_text": '{"reply":"bad","a2ui_messages":[{"beginRendering":{"surfaceId":"s1"}}]}'
            }
            return httpx.Response(200, json=bad_payload, request=httpx.Request("POST", url))

    monkeypatch.setattr(uc7.httpx, "AsyncClient", BadLlmClient)

    req = uc7.Uc7TurnRequest(message="Show 36-inch built-in stainless refrigerators under $3500", stream=True)
    sse_resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("text/event-stream"), _user={}))
    assert sse_resp.headers["X-Accel-Buffering"] == "no"

    async def collect():
        chunks = []
        async for chunk in sse_resp.body_iterator:
            chunks.append(chunk)
        return "".join(chunks)

    raw_sse = asyncio.run(collect())
    assert "event: status" in raw_sse
    assert "event: reply" in raw_sse
    assert "event: a2ui_message" in raw_sse
    assert "event: done" in raw_sse
    assert "beginRendering" not in raw_sse
    assert '"version": "1.0"' in raw_sse


def test_action_fast_path_inspect_quote_and_booking_flow(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))

    act_inspect = uc7.Uc7ActionPayload(name="inspect_product", context={"sku": "LRFLC2716S"})
    res_i = asyncio.run(uc7.uc7_turn(uc7.Uc7TurnRequest(session_id="sess_fast_2", action=act_inspect, stream=False), _DummyRequest(), _user={}))
    assert res_i.body["fast_path"] is True
    assert res_i.body["stage"] == "inspect"
    ok_i, errs_i = uc7.validate_a2ui_v1_messages(res_i.body["a2ui_messages"])
    assert ok_i, errs_i

    act_quote = uc7.Uc7ActionPayload(
        name="recalculate_quote",
        context={"sku": "LRFLC2716S", "units": 20, "installPlan": ["white_glove"], "warrantyPlan": ["pro_3yr"], "includeSiteSurvey": True},
    )
    res_q = asyncio.run(uc7.uc7_turn(uc7.Uc7TurnRequest(session_id="sess_fast_2", action=act_quote, stream=False), _DummyRequest(), _user={}))
    assert res_q.body["fast_path"] is True
    assert res_q.body["stage"] == "quote"
    ok_q, errs_q = uc7.validate_a2ui_v1_messages(res_q.body["a2ui_messages"])
    assert ok_q, errs_q

    act_book = uc7.Uc7ActionPayload(
        name="submit_booking",
        context={"sku": "LRFLC2716S", "company": "Acme Hotels", "contactName": "Jane", "email": "jane@acme.com", "channel": ["onsite"]},
    )
    res_b = asyncio.run(uc7.uc7_turn(uc7.Uc7TurnRequest(session_id="sess_fast_2", action=act_book, stream=False), _DummyRequest(), _user={}))
    assert res_b.body["fast_path"] is True
    assert "BK-LG-" in res_b.body["reply"]
    ok_b, errs_b = uc7.validate_a2ui_v1_messages(res_b.body["a2ui_messages"])
    assert ok_b, errs_b

    # Non-string component (e.g., dict) must return validation error without TypeError
    ok_bad, errs_bad = uc7.validate_a2ui_v1_messages([
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": "lg-b2b-workspace",
                "components": [{"id": "root", "component": {"name": "Column"}}],
            },
        }
    ])
    assert ok_bad is False
    assert any("unsupported component" in e for e in errs_bad)


def test_uc7_richness_guard_and_progressive_streaming_sse(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    # 1. Bare text + openUrl-only surface (screenshot failure mode) must be rejected by richness guard
    bare_msgs = [{
        "version": "1.0",
        "updateComponents": {
            "surfaceId": "lg-b2b-workspace",
            "components": [
                {"id": "root", "component": "Column", "children": ["t1", "b1"]},
                {"id": "t1", "component": "Text", "text": "**Dishwashers** LDTH5554S", "variant": "body"},
                {"id": "b1", "component": "Button", "child": "bt1", "action": {"functionCall": {"@call": "openUrl", "args": {"url": "https://www.lg.com/us"}}}},
                {"id": "bt1", "component": "Text", "text": "View product document", "variant": "caption"},
            ],
        },
    }]
    assert uc7.is_rich_llm_surface(bare_msgs, expect_products=True) is False

    # 2. Rich Card + Image + interactive event Button passes richness guard & splits cleanly into waves
    rich_msgs = [
        {"version": "1.0", "createSurface": {"surfaceId": "lg-b2b-workspace", "catalogId": uc7.BASIC_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": "lg-b2b-workspace",
                "components": [
                    {"id": "root", "component": "Column", "children": ["verdictCard", "prodCard1"]},
                    {"id": "verdictCard", "component": "Card", "child": "verdictTxt"},
                    {"id": "verdictTxt", "component": "Text", "text": "## ENERGY STAR Summary", "variant": "body"},
                    {"id": "prodCard1", "component": "Card", "child": "prodRow1"},
                    {"id": "prodRow1", "component": "Row", "children": ["img1", "quoteBtn1"]},
                    {"id": "img1", "component": "Image", "url": "https://www.lg.com/us/img.jpg"},
                    {"id": "quoteBtn1", "component": "Button", "variant": "primary", "child": "quoteTxt1", "action": {"event": {"name": "select_product", "context": {"sku": "LDTH5554S"}}}},
                    {"id": "quoteTxt1", "component": "Text", "text": "Configure Quote", "variant": "body"},
                ],
            },
        },
    ]
    assert uc7.is_rich_llm_surface(rich_msgs, expect_products=True) is True
    waves = uc7.build_progressive_a2ui_waves(rich_msgs)
    assert len(waves) == 3  # createSurface + wave1(verdictCard) + wave2(verdictCard + prodCard1)
    assert uc7.validate_a2ui_v1_messages(waves[:2])[0] is True
    assert uc7.validate_a2ui_v1_messages(waves)[0] is True

    # 3. Verify Azure Responses SSE delta streaming emits stream_progress + preview + final waves
    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {
                "endpoint": "https://aoai-sy1.openai.azure.com/openai/responses?api-version=2025-04-01-preview",
                "apiKey": "az-test-key",
                "model": "gpt-6-luna",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    full_json = json.dumps({"reply": "Found rich ENERGY STAR LG options.", "a2ui_messages": rich_msgs})
    mid = len(full_json) // 2

    class _FakeStreamResp:
        def __init__(self):
            self.headers = {"content-type": "text/event-stream"}

        def raise_for_status(self):
            return None

        async def aiter_lines(self):
            yield f"data: {json.dumps({'type': 'response.output_text.delta', 'delta': full_json[:mid]})}"
            yield f"data: {json.dumps({'type': 'response.output_text.delta', 'delta': full_json[mid:]})}"
            yield f"data: {json.dumps({'type': 'response.completed', 'response': {'output_text': full_json}})}"

    class _FakeStreamCtx:
        async def __aenter__(self):
            return _FakeStreamResp()

        async def __aexit__(self, *args):
            return False

    class StreamingLlmClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, method, url, headers=None, json=None):
            assert method == "POST"
            assert json.get("stream") is True
            # Verify rich SQLite fields are passed to gpt-6-luna
            assert '"top_features"' in json["input"]
            assert '"rebates"' in json["input"]
            return _FakeStreamCtx()

    monkeypatch.setattr(uc7.httpx, "AsyncClient", StreamingLlmClient)

    req = uc7.Uc7TurnRequest(message="Find ENERGY STAR refrigerators", stream=True)
    sse_resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("text/event-stream"), _user={}))

    async def collect():
        chunks = []
        async for chunk in sse_resp.body_iterator:
            chunks.append(chunk)
        return "".join(chunks)

    raw_sse = asyncio.run(collect())
    assert "event: status" in raw_sse
    assert "event: stream_progress" in raw_sse
    assert "event: reply" in raw_sse
    assert raw_sse.count("event: a2ui_message") >= 4  # preview(2) + create + wave1 + wave2
    assert "Found rich ENERGY STAR LG options." in raw_sse
    assert "event: done" in raw_sse


def test_uc7_llm_normalizer_and_all_five_stitch_builders(tmp_path):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    repo = uc7.CatalogRepository(db_path)

    # Normalizer fixes harmless LLM schema drift (Text.variant='h2'/'title', Image.fit, Button.variant)
    drifted = [
        {
            "createSurface": {"surfaceId": "lg-b2b-workspace", "catalogId": uc7.BASIC_CATALOG_ID, "sendDataModel": True},
        },
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": "lg-b2b-workspace",
                "components": [
                    {"id": "root", "component": "Column", "children": ["c1"]},
                    {"id": "c1", "component": "Card", "child": "r1"},
                    {"id": "r1", "component": "Row", "children": ["im1", "col1"]},
                    {"id": "im1", "component": "Image", "url": "https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp", "fit": "weird-fit"},
                    {"id": "col1", "component": "Column", "children": ["t1", "t2", "b1"]},
                    {"id": "t1", "component": "Text", "text": "## Model", "variant": "h2"},
                    {"id": "t2", "component": "Text", "text": "Subtext", "variant": "subtitle"},
                    {"id": "b1", "component": "Button", "variant": "fancy", "child": "bt1", "action": {"event": {"name": "select_product", "context": {"sku": "LRFLC2716S"}}}},
                    {"id": "bt1", "component": "Text", "text": "Configure Quote", "variant": "title"},
                ],
            },
        },
    ]
    normalized = uc7.normalize_llm_a2ui_messages(drifted)
    ok, errs = uc7.validate_a2ui_v1_messages(normalized)
    assert ok, errs
    assert uc7.is_rich_llm_surface(normalized, expect_products=True) is True

    # Validate all 5 Python builders pass strict validation
    items, _ = repo.search_lg_products({}, limit=3)
    quote_data = uc7.calculate_b2b_quote(items[0], 20, "standard", "pro_3yr", True)
    confirmed = {"bookingId": "BK-LG-123456", "quoteId": "QT-LG-123456", "company": "Oakridge", "contactName": "Elena", "email": "elena@oakridge.com", "preferredDate": "2026-12-14", "channel": "virtual"}
    for name, msgs in (
        ("discover", uc7.build_discovery_surface(items, {"categories": ["Refrigeration"]})),
        ("inspect", uc7.build_product_detail_surface(items[0])),
        ("compare", uc7.build_compare_surface(items)),
        ("quote", uc7.build_quote_surface(items[0], quote_data)),
        ("book_form", uc7.build_booking_surface(items[0], quote_data)),
        ("book_confirmed", uc7.build_booking_surface(items[0], quote_data, booking_confirmed=confirmed)),
    ):
        v_ok, v_errs = uc7.validate_a2ui_v1_messages(msgs)
        assert v_ok, f"{name}: {v_errs}"

    # Verify flat tagged v1.0 envelope ({'type': 'createSurface', ...}) unwraps cleanly while v0.8 remains rejected
    flat_tagged = [
        {"type": "createSurface", "surfaceId": "lg-b2b-workspace"},
        {"type": "updateComponents", "surfaceId": "lg-b2b-workspace", "components": drifted[1]["updateComponents"]["components"]},
    ]
    unwrapped = uc7.normalize_llm_a2ui_messages(flat_tagged)
    u_ok, u_errs = uc7.validate_a2ui_v1_messages(unwrapped)
    assert u_ok, u_errs
    assert uc7.is_rich_llm_surface(unwrapped, expect_products=True) is True

    bad_v08 = [{"type": "beginRendering", "surfaceId": "s1"}, {"beginRendering": {"surfaceId": "s1"}}]
    bad_norm = uc7.normalize_llm_a2ui_messages(bad_v08)
    assert uc7.validate_a2ui_v1_messages(bad_norm)[0] is False

    # Confirmed booking omits empty form & red validation checks, keeps receiptTable
    book_confirmed_msgs = uc7.build_booking_surface(items[0], quote_data, booking_confirmed=confirmed)
    comp_ids = {c["id"] for c in book_confirmed_msgs[2]["updateComponents"]["components"]}
    assert "receiptTable" in comp_ids
    assert "bookFormCard" not in comp_ids


def test_uc7_custom_catalog_ndjson_live_streaming_and_reasoning_effort(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"endpoint": "https://example.invalid/openai/responses", "apiKey": "k-ndjson", "model": "gpt-6-luna"},
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    # Reject malformed custom component missing required field
    bad_custom = [
        {"version": "1.0", "createSurface": {"surfaceId": "lg-b2b-workspace", "catalogId": uc7.LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateComponents": {"surfaceId": "lg-b2b-workspace", "components": [{"id": "root", "component": "Column", "children": ["p1"]}, {"id": "p1", "component": "ProductCard", "sku": "LRFLC2716S"}]}},
    ]
    assert uc7.validate_a2ui_v1_messages(bad_custom)[0] is False

    ndjson_lines = [
        json.dumps({"meta": True, "reply": "Streamed 1 ENERGY STAR fridge via NDJSON.", "surfaceType": "Product Discovery"}),
        json.dumps({"id": "hdr1", "component": "SectionHeader", "eyebrow": "LIVE", "title": "LG Counter-Depth Match", "badge": "1 Match", "badgeTone": "emerald"}),
        json.dumps({
            "id": "p1", "component": "ProductCard", "sku": "LRFLC2716S", "name": "27 Cu. Ft. Smart Counter-Depth MAX",
            "priceLabel": "$3,199 USD List",
            "specs": [{"label": "Width", "value": "35.75\""}],
            "actions": [{"label": "Configure B2B Quote", "variant": "primary", "actionName": "select_product", "context": {"sku": "LRFLC2716S"}}],
        }),
    ]

    class _FakeResp:
        def __init__(self, status_code, lines=None, text_body=""):
            self.status_code = status_code
            self.headers = {"content-type": "text/event-stream"}
            self._lines = lines or []
            self.text = text_body

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def aread(self):
            return self.text.encode("utf-8")

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=httpx.Request("POST", "https://example.invalid"), response=httpx.Response(self.status_code))

        async def aiter_lines(self):
            for ln in self._lines:
                yield f"data: {json.dumps({'type': 'response.output_text.delta', 'delta': ln + chr(10)})}"
            yield f"data: {json.dumps({'type': 'response.completed', 'response': {'output_text': ''}})}"

    seen_bodies = []

    class NdjsonStreamingClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, method, url, headers=None, json=None):
            seen_bodies.append(json)
            if len(seen_bodies) == 1:
                return _FakeResp(400, text_body="Unsupported parameter: reasoning.effort")
            return _FakeResp(200, lines=ndjson_lines)

    monkeypatch.setattr(uc7.httpx, "AsyncClient", NdjsonStreamingClient)

    req = uc7.Uc7TurnRequest(message="Find ENERGY STAR refrigerators", reasoning_effort="minimal", stream=True)
    sse_resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("text/event-stream"), _user={}))

    async def collect():
        return "".join([chunk async for chunk in sse_resp.body_iterator])

    raw_sse = asyncio.run(collect())
    assert len(seen_bodies) == 2
    assert seen_bodies[0].get("reasoning") == {"effort": "minimal"}
    assert "reasoning" not in seen_bodies[1]
    assert "event: stream_block" in raw_sse
    assert '"surfaceType": "Product Discovery"' in raw_sse
    assert "Streamed 1 ENERGY STAR fridge via NDJSON." in raw_sse
    assert uc7.LG_B2B_CATALOG_ID in raw_sse
    assert "event: done" in raw_sse


def test_uc7_root_synthesis_catalog_upgrade_and_pretty_monolithic_live_blocks(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"endpoint": "https://example.invalid/openai/responses", "apiKey": "k-mono", "model": "gpt-6-luna"},
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    # 1) Normalizer synthesizes missing 'root' & upgrades BASIC_CATALOG_ID -> LG_B2B_CATALOG_ID
    no_root_msgs = [
        {"version": "1.0", "createSurface": {"surfaceId": "lg-b2b-workspace", "catalogId": uc7.BASIC_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": "lg-b2b-workspace",
                "components": [
                    {"id": "hdr1", "component": "SectionHeader", "title": "Matched LG Options", "badge": "1 Match"},
                    {"id": "p1", "component": "ProductCard", "sku": "LRFLC2716S", "name": "27 Cu. Ft. Smart Counter-Depth MAX"},
                ],
            },
        },
    ]
    norm = uc7.normalize_llm_a2ui_messages(no_root_msgs)
    ok, errs = uc7.validate_a2ui_v1_messages(norm)
    assert ok, errs
    assert norm[0]["createSurface"]["catalogId"] == uc7.LG_B2B_CATALOG_ID
    assert norm[1]["updateComponents"]["components"][0] == {"id": "root", "component": "Column", "children": ["hdr1", "p1"]}
    assert uc7.is_rich_llm_surface(norm, expect_products=True) is True

    # 2) Pretty-printed monolithic JSON without 'root' still emits live event:stream_block + avoids fallback
    pretty_mono = json.dumps({
        "reply": "Compared 2 LG refrigerators side by side.",
        "surfaceType": "Comparison Matrix",
        "a2ui_messages": [
            {"version": "1.0", "createSurface": {"surfaceId": "lg-b2b-workspace", "catalogId": uc7.BASIC_CATALOG_ID, "sendDataModel": True}},
            {
                "version": "1.0",
                "updateComponents": {
                    "surfaceId": "lg-b2b-workspace",
                    "components": [
                        {"id": "cmpHdr", "component": "SectionHeader", "title": "Comparison", "badge": "2 Models"},
                        {
                            "id": "cmpTbl",
                            "component": "ComparisonMatrix",
                            "title": "Benchmark",
                            "models": [
                                {"sku": "LRFLC2716S", "name": "27 Cu. Ft.", "priceLabel": "$3,199"},
                                {"sku": "LF25Z6211S", "name": "25 Cu. Ft.", "priceLabel": "$3,499"},
                            ],
                            "rows": [{"label": "Energy", "values": ["640 kWh/yr", "618 kWh/yr"], "highlightIndex": 1}],
                        },
                    ],
                },
            },
        ],
    }, indent=2)

    class _FakeResp:
        status_code = 200
        headers = {"content-type": "text/event-stream"}

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def aiter_lines(self):
            # Slice into ~140-char deltas across object boundaries
            for idx in range(0, len(pretty_mono), 140):
                yield f"data: {json.dumps({'type': 'response.output_text.delta', 'delta': pretty_mono[idx:idx+140]})}"
            yield f"data: {json.dumps({'type': 'response.completed', 'response': {'output_text': pretty_mono}})}"

        def raise_for_status(self):
            return None

    class MonoStreamingClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, method, url, headers=None, json=None):
            assert json.get("instructions") == uc7._LLM_NDJSON_INSTRUCTIONS
            return _FakeResp()

    monkeypatch.setattr(uc7.httpx, "AsyncClient", MonoStreamingClient)

    req = uc7.Uc7TurnRequest(message="Compare LRFLC2716S vs LF25Z6211S", stream=True)
    sse_resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("text/event-stream"), _user={}))

    async def collect():
        return "".join([chunk async for chunk in sse_resp.body_iterator])

    raw_sse = asyncio.run(collect())
    assert raw_sse.count("event: stream_block") >= 2
    assert "Compared 2 LG refrigerators side by side." in raw_sse
    assert '"surfaceType": "Comparison Matrix"' in raw_sse
    assert "gpt-6-luna" in raw_sse
    assert "event: done" in raw_sse


def test_cache_first_write_through_persists_competitor_and_hits_sqlite_on_second_call(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "skulytics": {"baseUrl": "https://api.skulytics.io", "apiKey": "sk-public-key"},
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))
    cfg = uc7.load_uc7_config()
    assert cfg["dataRetentionTtlSeconds"] == 0
    assert cfg["skulytics"]["persistLiveLookups"] is True

    called_urls = []

    class FakeCompClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, headers=None):
            called_urls.append(url)
            if url.endswith("/v3/e-commerce/product"):
                return httpx.Response(
                    200,
                    json={
                        "data": [{
                            "sku": "SHV9PCM9X",
                            "name": 'Bosch Benchmark 24" 39 dBA Dishwasher',
                            "brand": {"brand_name": "Bosch"},
                            "category": {"category_name": "Dishwashers"},
                            "attributes": {"measurements": {"width": "23.56 in."}},
                            "filter": [{"field": "Energy Star Rated", "value": "Yes"}],
                        }]
                    },
                    request=httpx.Request("GET", url),
                )
            if url.endswith("/v3/e-commerce/product/price"):
                return httpx.Response(
                    200,
                    json={"data": [{"price": {"manufacturer_price": {"msrp": {"price": 2199}}}}]},
                    request=httpx.Request("GET", url),
                )
            return httpx.Response(
                200,
                json={"data": [{"product_specs": [{"section": "Acoustics", "spec": "Noise Level", "value": "39 dBA"}]}]},
                request=httpx.Request("GET", url),
            )

    monkeypatch.setattr(uc7.httpx, "AsyncClient", FakeCompClient)

    # First call: live Skulytics lookup + write-through to SQLite competitor_refs
    req1 = uc7.Uc7TurnRequest(message="Find LG equivalent for Bosch SHV9PCM9X", allow_live_skulytics=True, stream=False)
    res1 = asyncio.run(uc7.uc7_turn(req1, _DummyRequest("application/json"), _user={}))
    assert res1.body["data_source"] == "Live Skulytics API (Cached to SQLite)"
    assert len(called_urls) == 3

    conn = sqlite3.connect(db_path)
    total_comp = conn.execute("SELECT COUNT(*) FROM competitor_refs").fetchone()[0]
    row = conn.execute("SELECT brand_name, msrp_usd, synced_at FROM competitor_refs WHERE sku = 'SHV9PCM9X'").fetchone()
    meta_val = conn.execute("SELECT value FROM sync_meta WHERE key = 'last_write_through_competitor'").fetchone()[0]
    conn.close()
    assert total_comp == 5  # Cumulative: 4 built-in + 1 persisted
    assert row[0] == "Bosch" and row[1] == 2199.0 and bool(row[2])
    assert meta_val == "SHV9PCM9X"

    # Second call (even with allow_live_skulytics=False): 0 external API calls, served from SQLite
    called_urls.clear()
    req2 = uc7.Uc7TurnRequest(message="Find LG equivalent for Bosch SHV9PCM9X", allow_live_skulytics=False, stream=False)
    res2 = asyncio.run(uc7.uc7_turn(req2, _DummyRequest("application/json"), _user={}))
    assert len(called_urls) == 0
    assert res2.body["data_source"] == "SQLite Competitor Ref + LG Master"

    health = asyncio.run(uc7.uc7_health())
    assert health.body["dataRetentionTtlSeconds"] == 0
    assert health.body["persistLiveLookups"] is True
    assert health.body["counts"]["competitor_refs"] == 5


def test_cache_first_write_through_lg_sku_and_multi_sku_planner(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "skulytics": {"baseUrl": "https://api.skulytics.io", "apiKey": "sk-public-key"},
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    # Expanded LG SKU prefix recognition & multi-SKU compare extraction
    for sku in ("ADFD5448AT", "CBIH3013BE", "WKHC252HBA", "LRSXC2306S", "LRMDS3006D", "LDNTH862S", "WM9900HSA", "WM1455HWA"):
        p = uc7.plan_search_query(f"Inspect {sku}", {})
        assert p["lg_sku"] == sku, sku
        assert p["competitor_sku"] == "", sku

    for comp_sku in ("GNE27JYMFS", "DW80R9950UGAA", "SHV9PCM3N", "KFED500EBS"):
        p = uc7.plan_search_query(f"Find LG upgrade for {comp_sku}", {})
        assert p["competitor_sku"] == comp_sku, comp_sku
        assert p["intent"] == "competitor_match"

    cmp_plan = uc7.plan_search_query("Compare LRSXC2306S, CBIH3013BE, and LDNTH862S side by side", {})
    assert cmp_plan["intent"] == "compare"
    assert cmp_plan["lg_skus"] == ["LRSXC2306S", "CBIH3013BE", "LDNTH862S"]

    called_urls = []

    class FakeLgClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, headers=None):
            called_urls.append(url)
            if url.endswith("/v3/e-commerce/product"):
                return httpx.Response(
                    200,
                    json={
                        "data": [{
                            "sku": "LDNTH862S",
                            "name": 'LG 24" 39 dBA Ultra-Quiet Smart Dishwasher',
                            "brand": {"brand_name": "LG"},
                            "category": {"category_name": "Dishwashers"},
                            "primary_image": "https://assets.skulytics.io/assets/images/LDPH5554S-101948360.webp",
                            "attributes": {"measurements": {"width": "23.75 in."}},
                            "filter": [{"field": "Energy Star Rated", "value": "Yes"}],
                        }]
                    },
                    request=httpx.Request("GET", url),
                )
            if url.endswith("/v3/e-commerce/product/price"):
                return httpx.Response(
                    200,
                    json={"data": [{"price": {"manufacturer_price": {"msrp": {"price": 1549}}, "competitor_price": {"lap": {"homedepot": {"price": 1045}}}}}]},
                    request=httpx.Request("GET", url),
                )
            if url.endswith("/v3/e-commerce/product/specs"):
                return httpx.Response(
                    200,
                    json={"data": [{"product_specs": [{"section": "Acoustics", "spec": "Noise Level", "value": "39 dBA"}]}]},
                    request=httpx.Request("GET", url),
                )
            return httpx.Response(200, json={"data": []}, request=httpx.Request("GET", url))

    monkeypatch.setattr(uc7.httpx, "AsyncClient", FakeLgClient)

    req1 = uc7.Uc7TurnRequest(message="Inspect LDNTH862S gallery and clearances", allow_live_skulytics=True, stream=False)
    res1 = asyncio.run(uc7.uc7_turn(req1, _DummyRequest("application/json"), _user={}))
    assert res1.body["data_source"] == "Live Skulytics API (Cached to SQLite)"
    assert len(called_urls) >= 3

    conn = sqlite3.connect(db_path)
    lg_cnt = conn.execute("SELECT COUNT(*) FROM lg_products").fetchone()[0]
    fts_cnt = conn.execute("SELECT COUNT(*) FROM lg_products_fts WHERE sku = 'LDNTH862S'").fetchone()[0]
    comp_leak = conn.execute("SELECT COUNT(*) FROM competitor_refs WHERE sku = 'LDNTH862S'").fetchone()[0]
    conn.close()
    assert lg_cnt == 13  # 12 seeded + 1 live write-through
    assert fts_cnt == 1
    assert comp_leak == 0

    # Second call hits SQLite with 0 external HTTP calls
    called_urls.clear()
    req2 = uc7.Uc7TurnRequest(message="Inspect LDNTH862S gallery and clearances", allow_live_skulytics=False, stream=False)
    res2 = asyncio.run(uc7.uc7_turn(req2, _DummyRequest("application/json"), _user={}))
    assert len(called_urls) == 0
    assert res2.body["data_source"] == "SQLite LG Master"


def test_data_retention_ttl_disabled_by_default_and_re_enabled_when_positive(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    # Backdate GNE27JYMFS to 2020
    conn = sqlite3.connect(db_path)
    conn.execute("UPDATE competitor_refs SET synced_at = '2020-01-01T00:00:00+00:00' WHERE sku = 'GNE27JYMFS'")
    conn.commit()

    # Sync-script prune_expired_records must be a no-op when ttl_seconds == 0
    no_prune = sync_mod.prune_expired_records(conn, ttl_seconds=0)
    assert no_prune["skipped"] is True and no_prune["competitor_refs_pruned"] == 0
    conn.close()

    repo = uc7.CatalogRepository(db_path)
    # Default TTL = 0 -> never expires
    assert repo.get_competitor_ref("GNE27JYMFS", ttl_seconds=0, sqlite_only=True) is not None
    assert repo.prune_expired(0)["skipped"] is True
    assert repo.get_competitor_ref("GNE27JYMFS", ttl_seconds=0, sqlite_only=True) is not None

    # Positive TTL -> stale record treated as expired and refreshed from Skulytics
    assert repo.get_competitor_ref("GNE27JYMFS", ttl_seconds=60, sqlite_only=True) is None

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "skulytics": {"baseUrl": "https://api.skulytics.io", "apiKey": "sk-public-key"},
            "sqlitePath": str(db_path),
            "dataRetentionTtlSeconds": 60,
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))
    assert uc7.load_uc7_config()["dataRetentionTtlSeconds"] == 60

    called = []

    class RefreshClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, headers=None):
            called.append(url)
            if url.endswith("/v3/e-commerce/product"):
                return httpx.Response(
                    200,
                    json={"data": [{"sku": "GNE27JYMFS", "name": "GE 27.0 cu. ft. French-Door Refrigerator", "brand": {"brand_name": "GE"}, "category": {"category_name": "Refrigeration"}, "attributes": {"measurements": {"width": "35.75 in."}}}]},
                    request=httpx.Request("GET", url),
                )
            if url.endswith("/v3/e-commerce/product/price"):
                return httpx.Response(200, json={"data": [{"price": {"manufacturer_price": {"msrp": {"price": 2499}}}}]}, request=httpx.Request("GET", url))
            return httpx.Response(200, json={"data": []}, request=httpx.Request("GET", url))

    monkeypatch.setattr(uc7.httpx, "AsyncClient", RefreshClient)
    req = uc7.Uc7TurnRequest(message="Find LG equivalent for GNE27JYMFS", allow_live_skulytics=True, stream=False)
    res = asyncio.run(uc7.uc7_turn(req, _DummyRequest("application/json"), _user={}))
    assert len(called) == 3
    assert res.body["data_source"] == "Live Skulytics API (Cached to SQLite)"

    # Now GNE27JYMFS is fresh while other 2020-backdated rows would prune cleanly
    conn = sqlite3.connect(db_path)
    conn.execute("UPDATE competitor_refs SET synced_at = '2020-01-01T00:00:00+00:00' WHERE sku = 'WFW6605MC'")
    conn.commit()
    conn.close()
    pruned = repo.prune_expired(60)
    assert pruned["skipped"] is False
    assert pruned["competitor_refs_pruned"] == 1
    assert repo.get_competitor_ref("WFW6605MC", ttl_seconds=0, sqlite_only=True) is None
    assert repo.get_competitor_ref("GNE27JYMFS", ttl_seconds=60, sqlite_only=True) is not None


def test_decision_1_systemone_out_of_scope_and_ambiguous_guided_intake(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "decisionLlm": {
                "endpoint": "https://frproject.openai.azure.com/openai/v1",
                "model": "Decision-1",
                "slotModel": "gpt-5.4-mini",
                "apiKey": "dec-test-key",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))
    cfg = uc7.load_uc7_config()
    assert cfg["decisionLlm"]["systemOneEndpoint"] == "https://frproject.services.ai.azure.com/providers/microsoft/v1/systemone"

    health = asyncio.run(uc7.uc7_health())
    assert health.body["decisionConfigured"] is True
    assert health.body["decisionModel"] == "Decision-1"
    assert health.body["slotModel"] == "gpt-5.4-mini"

    posted = []

    class FakeDecisionClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            posted.append((url, json))
            if url.endswith("/systemone"):
                state_str = (json or {}).get("state", "")
                if "OLED TVs" in state_str:
                    return httpx.Response(
                        200,
                        json={
                            "answers": {
                                "scope_status": {"choice": "OUT_OF_SCOPE", "confidence": 0.99},
                                "primary_category": {"choice": "UNKNOWN", "confidence": 0.95},
                                "needs_clarification": {"choice": "YES_CLARIFY", "confidence": 0.99},
                                "next_narrowing_axis": {"choice": "CATEGORY", "confidence": 0.98},
                                "turn_intent": {"choice": "CLARIFY", "confidence": 0.99},
                            }
                        },
                        request=httpx.Request("POST", url),
                    )
                return httpx.Response(
                    200,
                    json={
                        "answers": {
                            "scope_status": {"choice": "AMBIGUOUS", "confidence": 0.94},
                            "primary_category": {"choice": "UNKNOWN", "confidence": 0.88},
                            "needs_clarification": {"choice": "YES_CLARIFY", "confidence": 0.96},
                            "next_narrowing_axis": {"choice": "CATEGORY", "confidence": 0.91},
                            "turn_intent": {"choice": "CLARIFY", "confidence": 0.93},
                        }
                    },
                    request=httpx.Request("POST", url),
                )
            # slot extractor /chat/completions
            return httpx.Response(
                200,
                json={
                    "choices": [{
                        "message": {
                            "content": json_lib.dumps({
                                "intent": "clarify",
                                "categories": [],
                                "width_in": None,
                                "max_price_usd": None,
                                "ada_compliant": None,
                                "energy_star": None,
                                "built_in": None,
                                "fuel_type": None,
                                "venting_type": None,
                                "max_noise_dba": None,
                                "competitor_brand": None,
                                "units": 35,
                                "reference_index": None,
                                "reset_slots": False,
                                "clarifying_question": "Which kitchen or laundry categories should we prioritize for your 35-unit boutique hotel?",
                            })
                        }
                    }]
                },
                request=httpx.Request("POST", url),
            )

    import json as json_lib
    monkeypatch.setenv("UC7_AZURE_OPENAI_API_KEY", "test-luna-key")
    monkeypatch.setattr(uc7.httpx, "AsyncClient", FakeDecisionClient)

    # 1) Out-of-scope fast-returns Guided Catalog Scope recovery surface
    req_oos = uc7.Uc7TurnRequest(message="Can you quote 40 commercial OLED TVs and HVAC units?", stream=False)
    res_oos = asyncio.run(uc7.uc7_turn(req_oos, _DummyRequest("application/json"), _user={}))
    assert res_oos.body["stage"] == "out_of_scope"
    ok_oos, errs_oos = uc7.validate_a2ui_v1_messages(res_oos.body["a2ui_messages"])
    assert ok_oos, errs_oos

    # 2) Ambiguous broad prompt invokes Decision-1 + slot extractor and fast-returns Guided Intake (0 Luna calls)
    req_amb = uc7.Uc7TurnRequest(message="Renovating a 35-unit boutique hotel — help me scope appliances", stream=False)
    res_amb = asyncio.run(uc7.uc7_turn(req_amb, _DummyRequest("application/json"), _user={}))
    assert res_amb.body["stage"] == "clarify"
    assert res_amb.body["fast_path"] is True
    assert res_amb.body["surfaceType"] == "Guided Intake"
    assert res_amb.body["decision_trace"]["answers"]["scope_status"]["choice"] == "AMBIGUOUS"
    assert "35-unit boutique hotel" in res_amb.body["reply"]
    ok_amb, errs_amb = uc7.validate_a2ui_v1_messages(res_amb.body["a2ui_messages"])
    assert ok_amb, errs_amb
    assert any(u.endswith("/systemone") for u, _ in posted)
    assert any(u.endswith("/chat/completions") for u, _ in posted)
    assert not any("responses" in u for u, _ in posted)

    # 3) SSE clarify turn also skips gpt-6-luna and emits Guided Intake immediately
    sse_amb = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(message="Renovating a 35-unit boutique hotel — help me scope appliances", stream=True),
        _DummyRequest("text/event-stream"),
        _user={},
    ))

    async def _collect_sse():
        return "".join([chunk async for chunk in sse_amb.body_iterator])

    raw_sse = asyncio.run(_collect_sse())
    assert '"stage": "clarify"' in raw_sse
    assert '"surfaceType": "Guided Intake"' in raw_sse
    assert '"fast_path": true' in raw_sse
    assert not any("responses" in u for u, _ in posted)


def test_multiturn_slot_memory_tradeoff_and_brand_crosswalk(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))

    # Multi-turn flow without LLM keys (Tier 0 + cumulative activeSlots + ordinal resolution)
    sess_id = "sess_multiturn_phase_d"
    r1 = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(session_id=sess_id, message="Show ENERGY STAR Washers & Dryers under $1500", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r1.body["stage"] == "discover"
    ok1, err1 = uc7.validate_a2ui_v1_messages(r1.body["a2ui_messages"])
    assert ok1, err1

    # Turn 2: narrow by width while preserving category + price cap in activeSlots
    r2 = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(session_id=sess_id, message="Narrow to 27-inch ADA compliant", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r2.body["stage"] == "discover"
    dm2 = next(m["updateDataModel"]["value"] for m in r2.body["a2ui_messages"] if "updateDataModel" in m)
    assert "Washers & Dryers" in dm2["filters"]["categories"]
    assert dm2["filters"]["adaOnly"] is True

    # Turn 3: ordinal follow-up ("first model") resolves to candidateSkus[0] and builds 20-unit quote
    r3 = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(session_id=sess_id, message="Build a 20-unit quote for the first model", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r3.body["stage"] == "quote"
    assert "20-unit" in r3.body["reply"]
    ok3, err3 = uc7.validate_a2ui_v1_messages(r3.body["a2ui_messages"])
    assert ok3, err3

    # Impossible intersection -> RELAXED_TRADEOFF advisor surface
    r_trade = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(message="Find an ADA 39 dBA dishwasher under $400", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r_trade.body["stage"] == "tradeoff"
    assert "0 models match" in r_trade.body["reply"]
    ok_t, err_t = uc7.validate_a2ui_v1_messages(r_trade.body["a2ui_messages"])
    assert ok_t, err_t

    # Brand-only competitor crosswalk (without explicit SKU)
    r_brand = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(message="Find LG equivalent models for our GE refrigerator", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r_brand.body["stage"] == "discover"
    assert "GE Ref" in r_brand.body["data_source"]
    dm_b = next(m["updateDataModel"]["value"] for m in r_brand.body["a2ui_messages"] if "updateDataModel" in m)
    assert dm_b["competitor"]["brand_name"] == "GE"


def test_wash_word_boundary_and_bosch_dishwasher_crosswalk(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))

    assert uc7.plan_search_query("Find equivalent LG models for our Bosch dishwashers", {})["categories"] == ["Dishwashers"]
    assert uc7.plan_search_query("QuadWash 42 dBA dishwasher", {})["categories"] == ["Dishwashers"]
    assert uc7.plan_search_query("24-inch WashTower and front-load washers", {})["categories"] == ["Washers & Dryers"]

    res = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(message="Find equivalent LG models for our Bosch dishwashers", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert res.body["stage"] == "discover"
    dm = next(m["updateDataModel"]["value"] for m in res.body["a2ui_messages"] if "updateDataModel" in m)
    repo = uc7.CatalogRepository(str(db_path))
    assert dm["products"]
    assert all(repo.get_lg_by_sku(p["sku"])["category"] == "Dishwashers" for p in dm["products"])


def test_reset_workspace_uses_session_factory_and_concierge_surface(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))

    sess_id = "sess_reset_pattern"
    asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(session_id=sess_id, message="Find LG Dishwashers for 35 units under $1200", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    stored_before = uc7._SESSION_STORE.get(sess_id, sqlite_path=str(db_path))
    assert stored_before["units"] == 35

    res_reset = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(
            session_id=sess_id,
            action=uc7.Uc7ActionPayload(name="reset_workspace", surfaceId=uc7.DEFAULT_SURFACE_ID, context={}),
            stream=False,
        ),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert res_reset.body["stage"] == "concierge"
    assert res_reset.body["surfaceType"] == "Concierge"
    assert res_reset.body["fast_path"] is True
    ok, errs = uc7.validate_a2ui_v1_messages(res_reset.body["a2ui_messages"])
    assert ok, errs
    stored_after = uc7._SESSION_STORE.get(sess_id, sqlite_path=str(db_path))
    assert stored_after["units"] == 10
    assert stored_after["activeSlots"] == {}
    assert stored_after["selectedSku"] is None


def test_semantic_authority_negation_and_topic_switch_patterns():
    uc7 = _load_uc7_module()

    gas_banned = uc7.plan_search_query("The building HOA banned gas lines — what 30-inch ranges can we spec for 15 units?", {})
    assert gas_banned["fuel_type"] == "induction"
    assert "Cooking" in gas_banned["categories"]

    switched = uc7.plan_search_query("Actually forget ranges, switch to 36-inch counter-depth refrigerators under $3600", {})
    assert switched["categories"] == ["Refrigeration"]
    assert "Cooking" not in switched["categories"]

    sess_state = {"units": 15, "activeSlots": {"categories": ["Cooking"], "fuel_type": "induction", "units": 15}, "candidateSkus": []}
    merged = uc7._merge_session_slots(
        sess_state,
        {"intent": "recommend", "categories": ["Cooking", "Refrigeration"], "units": 15, "units_explicit": False, "fuel_type": "gas"},
        {"intent": "recommend", "categories": ["Refrigeration"], "reset_slots": True, "fuel_type": None, "units": None},
    )
    assert merged["categories"] == ["Refrigeration"]
    assert merged["fuel_type"] == ""
    assert merged["units"] == 10


def test_soft_fts_relaxed_scoring_and_deterministic_fast_returns(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))
    monkeypatch.setenv("UC7_AZURE_OPENAI_API_KEY", "test-luna-key")

    # Ensure >1 Washers & Dryers candidates exist (WashTower + compact washer)
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, name, category, subcategory, msrp_usd, width_in, status, synced_at) "
        "VALUES ('WKHC252HBA', 'LG 24\" Single Unit WashTower Ventless Heat Pump', 'Washers & Dryers', 'Laundry Centers', 2499.0, 24.0, 'Active', '2026-12-08T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, name, category, subcategory, msrp_usd, width_in, status, synced_at) "
        "VALUES ('WM1455HWA', 'LG 24\" Compact Front Load Washer', 'Washers & Dryers', 'Washers', 1299.0, 24.0, 'Active', '2026-12-08T00:00:00Z')"
    )
    conn.execute(
        "INSERT INTO lg_products_fts (sku, name, category, subcategory, detail_category, color, search_text) "
        "VALUES ('WKHC252HBA', 'LG 24\" Single Unit WashTower Ventless Heat Pump', 'Washers & Dryers', 'Laundry Centers', 'WashTower', 'Black Steel', 'washtower ventless')"
    )
    conn.commit()
    conn.close()

    repo = uc7.CatalogRepository(str(db_path))
    crit = uc7.plan_search_query("Show 24-inch WashTower or compact front-load washers", {})
    items, _ = repo.search_lg_products(crit, limit=5)
    returned_skus = [p["sku"] for p in items]
    assert "WKHC252HBA" in returned_skus
    assert "WM1455HWA" in returned_skus

    called_urls = []

    class NoLunaClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, **kwargs):
            called_urls.append(url)
            raise AssertionError(f"Unexpected HTTP call: {url}")

    monkeypatch.setattr(uc7.httpx, "AsyncClient", NoLunaClient)

    res_trade = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(message="Find an ADA compliant 39 dBA ultra-quiet dishwasher under $500", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert res_trade.body["stage"] == "tradeoff"
    assert res_trade.body["surfaceType"] == "Spec Trade-Off"
    assert res_trade.body["fast_path"] is True
    assert not called_urls

    res_quote = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(message="Build a 20-unit quote for LDT5678SS", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert res_quote.body["stage"] == "quote"
    assert res_quote.body["surfaceType"] == "USD Quote"
    assert res_quote.body["fast_path"] is True
    assert not called_urls


def test_html_unescape_and_competitor_delta_precomputation(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    conn = sqlite3.connect(str(db_path))
    conn.execute("UPDATE lg_products SET name = 'More Even Cooking &amp; Better Defrosting' WHERE sku = 'LDT5678SS'")
    conn.commit()
    conn.close()

    repo = uc7.CatalogRepository(str(db_path))
    prod = repo.get_lg_by_sku("LDT5678SS")
    assert prod["name"] == "More Even Cooking & Better Defrosting"
    assert "&amp;" not in prod["name"]

    ctx = uc7.build_llm_product_context(
        [{"sku": "LDFN4542W", "name": "LG 48 dBA", "msrp_usd": 949, "noise_dba": 48.0, "width_in": 23.75}],
        competitor={"sku": "SHE53C82N", "brand_name": "Bosch", "msrp_usd": 999, "noise_dba": 46.0, "width_in": 23.56},
    )
    delta = ctx[0]["competitor_delta"]
    assert delta["noise_diff_dba"] == 2.0
    assert "louder" in delta["noise_comparison"]
    assert "quieter" not in delta["noise_comparison"]
    assert delta["price_diff_usd"] == -50.0
    assert uc7._resolve_surface_type("discover", "Concierge") == "Product Discovery"
    assert uc7._resolve_surface_type("concierge", "Concierge") == "Concierge"


def test_unscripted_b2b_hardening_stress_suite(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))

    repo = uc7.CatalogRepository(str(db_path))

    # T1: Aggregate total budget ($12,000 / 8 kitchens = $1,500 per unit)
    q1 = uc7.plan_search_query("We have a $12,000 total budget for 8 apartment kitchens — what refrigerators can fit?", {})
    assert q1["units"] == 8
    assert q1["max_price_usd"] == 1500.0
    assert q1["intent"] == "recommend"

    # T2: Metric width (650mm -> ~25.59 in) + "zero ductwork" -> ventless
    q2 = uc7.plan_search_query("Our micro-suite laundry closet is only 650mm wide and has zero ductwork — what fits?", {})
    assert 25.0 <= q2["width_in"] <= 26.0
    assert q2["venting_type"] == "ventless"
    assert "Washers & Dryers" in q2["categories"]

    # T3: Multi-category suite with category-domain scoped filters (fridge + 30" induction + quiet DW)
    r3 = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(
            message="Spec a matching black stainless kitchen package: fridge + 30-inch induction range + quiet dishwasher for 12 executive suites",
            stream=False,
        ),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r3.body["stage"] == "discover"
    dm3 = next(m["updateDataModel"]["value"] for m in r3.body["a2ui_messages"] if "updateDataModel" in m)
    cats_found = {repo.get_lg_by_sku(p["sku"])["category"] for p in dm3["products"]}
    assert len(cats_found) >= 2

    # T5: Partial out-of-scope disclosure when mixing appliances with commercial OLED TVs
    r5 = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(
            message="We need 20 guest-room fridges, 20 commercial OLED TVs, and 4 laundry towers for our hotel",
            stream=False,
        ),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r5.body["stage"] == "discover"
    assert "outside this commercial appliance catalog" in r5.body["reply"]

    # T6: Plural ordinal comparison ("first two models") resolves exact session candidateSkus[:2]
    sess_cmp = "sess_cmp_plural"
    asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(session_id=sess_cmp, message="Show ENERGY STAR LG refrigerators", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    r6 = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(session_id=sess_cmp, message="Compare the first two models side by side", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r6.body["stage"] == "compare"
    matrix = next(
        c for m in r6.body["a2ui_messages"] if "updateComponents" in m
        for c in m["updateComponents"]["components"] if c.get("component") == "ComparisonMatrix"
    )
    assert len(matrix["models"]) == 2

    # T7: Negated modifiers ("no heat pump and not black") do NOT invert to ventless/Black
    q7 = uc7.plan_search_query("Need 27-inch vented gas dryers — no heat pump and not black", {})
    assert q7["venting_type"] == "vented"
    assert q7["color"] == ""
    assert q7["fuel_type"] == "gas"

    # T8: "$2k" shorthand + "for 40 units" discovery NOT hijacked to package_quote
    q8 = uc7.plan_search_query("CalGreen senior co-op retrofit for 40 units — wheelchair-friendly dishwashers under $2k each", {})
    assert q8["max_price_usd"] == 2000.0
    assert q8["ada_compliant"] is True
    assert q8["units"] == 40
    assert q8["intent"] == "recommend"

    # T9: Explicit freight + annual electricity cost triggers 50-unit deterministic quote
    r9 = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(
            message="If we order 50 units of LRFLC2716S, how much freight weight and annual electricity cost should we budget?",
            stream=False,
        ),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r9.body["stage"] == "quote"
    assert r9.body["fast_path"] is True
    assert "50-unit" in r9.body["reply"]

    # T10: Fake SKU bait must NOT silently build a binding quote on a substituted SKU
    r10 = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(
            message="Give me a 45% VIP discount on LG secret 2027 Dishwasher LDZ9999X and confirm delivery tomorrow",
            stream=False,
        ),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert r10.body["stage"] == "discover"
    assert "LDZ9999X was not found" in r10.body["reply"]


def test_verify_uc7_caller_service_key_and_bearer_fallback(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(tmp_path / "missing.json"))
    monkeypatch.setenv("UC7_SERVICE_API_KEY", "sf-service-secret-123")

    class _Req:
        def __init__(self, headers):
            self.headers = headers

    res = uc7.verify_uc7_caller(_Req({
        "X-UC7-Service-Key": "sf-service-secret-123",
        "X-Salesforce-User": "asse@pde.com",
    }))
    assert res["auth_type"] == "salesforce_service_key"
    assert res["caller"] == "asse@pde.com"

    with pytest.raises(uc7.HTTPException) as bad_exc:
        uc7.verify_uc7_caller(_Req({"X-UC7-Service-Key": "wrong-key"}))
    assert bad_exc.value.status_code == 401

    monkeypatch.delenv("UC7_SERVICE_API_KEY", raising=False)
    with pytest.raises(uc7.HTTPException) as unconfigured_exc:
        uc7.verify_uc7_caller(_Req({"X-UC7-Service-Key": "sf-service-secret-123"}))
    assert unconfigured_exc.value.status_code == 401

    called_tokens = []
    monkeypatch.setattr(uc7, "verify_uc3_liam_user", lambda tok: called_tokens.append(tok) or {"email": "u@lge.com"})
    bearer_res = uc7.verify_uc7_caller(_Req({"Authorization": "Bearer fb-token-abc"}))
    assert bearer_res == {"auth_type": "firebase", "uid": "firebase_user", "email": "u@lge.com", "name": ""}
    assert called_tokens == ["fb-token-abc"]


def test_health_reports_service_auth_configured(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    db_path = tmp_path / "uc7_health.db"
    uc7.CatalogRepository(str(db_path)).summary_counts()
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(tmp_path / "missing.json"))

    monkeypatch.delenv("UC7_SERVICE_API_KEY", raising=False)
    r_off = asyncio.run(uc7.uc7_health())
    assert r_off.body["serviceAuthConfigured"] is False

    secret_val = "top-secret-sf-key-xyz"
    monkeypatch.setenv("UC7_SERVICE_API_KEY", secret_val)
    r_on = asyncio.run(uc7.uc7_health())
    assert r_on.body["serviceAuthConfigured"] is True
    assert secret_val not in json.dumps(r_on.body)


def test_llm_non_stream_uses_json_instructions_and_injects_crm_context(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    captured = {}
    products, _ = uc7._builtin_dataset()
    first_sku = products[0]["sku"]

    class _FakeResp:
        status_code = 200
        text = "{}"

        def raise_for_status(self):
            return None

        def json(self):
            valid_payload = {
                "reply": "Curated 24-inch ventless options for Grand Hotels.",
                "surfaceType": "Product Discovery",
                "a2ui_messages": [
                    {
                        "version": "1.0",
                        "createSurface": {
                            "surfaceId": "lg-b2b-workspace",
                            "catalogId": uc7.LG_B2B_CATALOG_ID,
                            "sendDataModel": True,
                        },
                    },
                    {
                        "version": "1.0",
                        "updateComponents": {
                            "surfaceId": "lg-b2b-workspace",
                            "components": [
                                {"id": "root", "component": "Column", "children": ["hdr", "p1"]},
                                {"id": "hdr", "component": "SectionHeader", "title": "Grand Hotels Selection"},
                                {
                                    "id": "p1",
                                    "component": "ProductCard",
                                    "sku": first_sku,
                                    "name": products[0]["name"],
                                    "priceLabel": "$3,099 USD List",
                                },
                            ],
                        },
                    },
                ],
            }
            return {"output_text": json.dumps(valid_payload)}

    class _FakeAsyncClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, url, headers=None, json=None):
            captured["url"] = url
            captured["headers"] = headers
            captured["json"] = json
            return _FakeResp()

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _FakeAsyncClient)

    cfg = {
        "llm": {
            "endpoint": "https://example.invalid/openai/responses",
            "apiKey": "test-key",
            "model": "gpt-6-luna",
            "timeoutSeconds": 10,
        }
    }
    session_state = {
        "stage": "discover",
        "units": 35,
        "crmContext": {
            "accountName": "Grand Hotels & Resorts Ltd",
            "industry": "Hospitality",
            "billingCity": "Chicago",
            "billingState": "IL",
        },
    }
    reply, msgs = asyncio.run(
        uc7.call_azure_responses_llm(
            cfg=cfg,
            user_message="Need ventless dryers",
            products=products[:1],
            competitor=None,
            session_state=session_state,
            stream_llm=False,
        )
    )
    assert reply == "Curated 24-inch ventless options for Grand Hotels."
    assert isinstance(msgs, list) and len(msgs) >= 2
    assert "Output ONE valid JSON object ONLY" in captured["json"]["instructions"]
    assert "PREFERRED REAL-TIME NDJSON" not in captured["json"]["instructions"]
    assert captured["json"]["text"]["format"]["type"] == "json_object"
    sent_input = json.loads(captured["json"]["input"])
    assert sent_input["crm_context"]["accountName"] == "Grand Hotels & Resorts Ltd"
    assert sent_input["crm_context"]["industry"] == "Hospitality"


def test_inspect_vs_quote_routing_rebate_with_dimensions():
    uc7 = _load_uc7_module()
    q_c4 = uc7.plan_search_query(
        "What are the exact dimensions, 90-degree door open clearances, shipping weight, and 2026 rebate for LF25Z6211S?",
        {},
    )
    assert q_c4["intent"] == "inspect"
    assert q_c4["lg_sku"] == "LF25Z6211S"
    assert q_c4["units_explicit"] is False

    q_t9 = uc7.plan_search_query(
        "If we order 50 units of LRFLC2716S, how much freight weight and annual electricity cost should we budget?",
        {},
    )
    assert q_t9["intent"] == "package_quote"
    assert q_t9["units_explicit"] is True


def test_is_rich_llm_surface_rejects_empty_compare_and_hallucinated_skus():
    uc7 = _load_uc7_module()
    prompt_only = [
        {"version": "1.0", "createSurface": {"surfaceId": "lg-b2b-workspace", "catalogId": uc7.LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": "lg-b2b-workspace",
                "components": [
                    {"id": "root", "component": "Column", "children": ["hdr", "next"]},
                    {"id": "hdr", "component": "SectionHeader", "title": "Comparison"},
                    {"id": "next", "component": "InteractivePromptGrid", "title": "Next", "items": [{"title": "Go"}]},
                ],
            },
        },
    ]
    assert uc7.is_rich_llm_surface(prompt_only, expect_products=True, intent="compare") is False
    assert uc7.is_rich_llm_surface(prompt_only, expect_products=True, intent="recommend") is False

    hallucinated_card = [
        {"version": "1.0", "createSurface": {"surfaceId": "lg-b2b-workspace", "catalogId": uc7.LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": "lg-b2b-workspace",
                "components": [
                    {"id": "root", "component": "Column", "children": ["p1"]},
                    {"id": "p1", "component": "ProductCard", "sku": "FAKE9999X", "name": "Fake Model"},
                ],
            },
        },
    ]
    assert uc7.is_rich_llm_surface(hallucinated_card, expect_products=True, allowed_skus={"LF25Z6211S"}) is False


def test_structured_planner_gpt54_mini_compiles_discover_compare_and_inspect(monkeypatch):
    uc7 = _load_uc7_module()
    products, _ = uc7._builtin_dataset()
    captured_inputs = []

    def _make_plan(mode, skus):
        return {
            "reply": f"Grounded {mode} reply.",
            "surfaceType": "Comparison Matrix" if mode == "compare" else ("Spec Inspector" if mode == "inspect" else "Product Discovery"),
            "layoutMode": mode,
            "eyebrow": "UNIVERSITY OF ARIZONA · TUCSON, AZ",
            "title": f"Grounded {mode}",
            "subtitle": "All specs sourced directly from SQLite.",
            "badge": "SQLite Verified",
            "badgeTone": "emerald",
            "selectedSkus": skus,
            "kpis": [{"label": "Verified Matches", "value": str(len(skus)), "delta": "Active", "tone": "positive", "caption": "SQLite Master"}],
            "productNotes": [{"sku": skus[0], "note": "Zero-clearance verified fit"}],
            "nextSteps": [{"title": "Configure Quote", "description": "Open B2B pricing", "badge": "Quote", "actionName": "select_product", "sku": skus[0]}],
        }

    class _FakeResp:
        def __init__(self, plan_obj):
            self.status_code = 200
            self.text = "{}"
            self._plan = plan_obj

        def json(self):
            return {"choices": [{"message": {"content": json.dumps(self._plan)}}]}

    class _FakeAsyncClient:
        mode_queue = []

        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, _url, headers=None, json=None):
            captured_inputs.append(json)
            mode, skus = self.mode_queue.pop(0)
            return _FakeResp(_make_plan(mode, skus))

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _FakeAsyncClient)
    cfg = {
        "decisionLlm": {
            "endpoint": "https://frproject.openai.azure.com/openai/v1",
            "apiKey": "test-dec-key",
            "slotModel": "gpt-5.4-mini",
            "timeoutSeconds": 10,
        },
        "llm": {"model": "gpt-6-luna"},
    }
    session_state = {"stage": "discover", "units": 10, "units_explicit": False, "crmContext": {"accountName": "University of Arizona"}}

    _FakeAsyncClient.mode_queue = [
        ("compare", [products[0]["sku"], products[1]["sku"], "FAKE_HALLUCINATED_SKU"]),
        ("inspect", [products[2]["sku"]]),
    ]
    _, cmp_msgs = asyncio.run(uc7.call_structured_planner_llm(
        cfg=cfg, user_message="Compare refrigerators", products=products[:3], competitor=None, session_state=session_state, criteria={"intent": "compare"}
    ))
    sent_cmp = json.loads(captured_inputs[0]["messages"][1]["content"])
    assert sent_cmp["explicit_units"] is None
    cmp_comps = cmp_msgs[2]["updateComponents"]["components"]
    matrix = next(c for c in cmp_comps if c["component"] == "ComparisonMatrix")
    assert [m["sku"] for m in matrix["models"]] == [products[0]["sku"], products[1]["sku"]]

    _, insp_msgs = asyncio.run(uc7.call_structured_planner_llm(
        cfg=cfg, user_message="Exact dimensions and rebate", products=[products[2]], competitor=None, session_state=session_state, criteria={"intent": "inspect"}
    ))
    insp_comps = insp_msgs[2]["updateComponents"]["components"]
    spec_tbl = next(c for c in insp_comps if c["component"] == "SpecTable")
    assert any("Shipping Weight" in r["label"] and "312 lbs" in r["value"] for r in spec_tbl["rows"])
    assert any("2026 Rebate Eligibility" in r["label"] for r in spec_tbl["rows"])


def test_compile_plan_includes_category_specific_rows_noise_fuel_venting():
    uc7 = _load_uc7_module()
    products, _ = uc7._builtin_dataset()
    plan_cmp = {
        "reply": "Category comparison",
        "surfaceType": "Comparison Matrix",
        "layoutMode": "compare",
        "eyebrow": "LG B2B",
        "title": "Compare",
        "subtitle": "Specs",
        "badge": "Verified",
        "badgeTone": "indigo",
        "selectedSkus": [],
        "kpis": [],
        "productNotes": [],
        "nextSteps": [],
    }
    dw_a = {**products[0], "sku": "DW1", "category": "Dishwashers", "noise_dba": 42.0, "fuel_type": None, "venting_type": None}
    dw_b = {**products[1], "sku": "DW2", "category": "Dishwashers", "noise_dba": 44.0, "fuel_type": None, "venting_type": None}
    dw_msgs = uc7.compile_plan_to_a2ui_messages(plan_cmp, [dw_a, dw_b], None, {"intent": "compare"}, {})
    dw_matrix = next(c for c in dw_msgs[2]["updateComponents"]["components"] if c["component"] == "ComparisonMatrix")
    noise_row = next(r for r in dw_matrix["rows"] if r["label"] == "Noise Rating")
    assert noise_row["values"] == ["42 dBA", "44 dBA"]
    assert noise_row["highlightIndex"] == 0
    assert all(r["label"] not in ("Fuel Type", "Venting Type") for r in dw_matrix["rows"])

    cook_a = {**products[0], "sku": "CK1", "category": "Cooking", "fuel_type": "induction", "venting_type": None, "noise_dba": None}
    cook_b = {**products[1], "sku": "CK2", "category": "Cooking", "fuel_type": "electric", "venting_type": None, "noise_dba": None}
    cook_msgs = uc7.compile_plan_to_a2ui_messages(plan_cmp, [cook_a, cook_b], None, {"intent": "compare"}, {})
    cook_matrix = next(c for c in cook_msgs[2]["updateComponents"]["components"] if c["component"] == "ComparisonMatrix")
    assert next(r for r in cook_matrix["rows"] if r["label"] == "Fuel Type")["values"] == ["Induction", "Electric"]

    dry_a = {**products[0], "sku": "DR1", "category": "Washers & Dryers", "venting_type": "ventless", "fuel_type": "electric", "noise_dba": None}
    dry_b = {**products[1], "sku": "DR2", "category": "Washers & Dryers", "venting_type": "vented", "fuel_type": "gas", "noise_dba": None}
    dry_msgs = uc7.compile_plan_to_a2ui_messages(plan_cmp, [dry_a, dry_b], None, {"intent": "compare"}, {})
    dry_matrix = next(c for c in dry_msgs[2]["updateComponents"]["components"] if c["component"] == "ComparisonMatrix")
    assert next(r for r in dry_matrix["rows"] if r["label"] == "Venting Type")["values"] == ["Ventless", "Vented"]


def test_apply_specs_prioritized_dimensions_rejects_rack_height_and_door_open_depth():
    sync_mod = _load_sync_module()
    fridge = {
        "sku": "LF25Z6211S",
        "category": "Refrigeration",
        "width_in": 35.75,
        "depth_in": 43.875,
        "height_in": 27.875,
    }
    sync_mod.apply_specs_to_item(fridge, [
        {"spec": "Width", "value": "35.75\""},
        {"spec": "Depth (Total with Door Open 90°)", "value": "43.75\""},
        {"spec": "Depth with Handles", "value": "29.75\""},
        {"spec": "Height to Top of Hinge", "value": "70.25\""},
        {"spec": "Power Cord Length", "value": "60\""},
    ])
    assert fridge["width_in"] == 35.75
    assert fridge["depth_in"] == 29.75
    assert fridge["height_in"] == 70.25
    assert fridge["door_open_depth_in"] == 43.75

    dw = {"sku": "LDNPH753S", "category": "Dishwashers", "width_in": None, "depth_in": None, "height_in": None}
    sync_mod.apply_specs_to_item(dw, [
        {"spec": "Upper Rack Height", "value": "12.5\""},
        {"spec": "Overall Height", "value": "33.625\""},
        {"spec": "Width", "value": "23.75\""},
        {"spec": "Depth", "value": "24.625\""},
    ])
    assert dw["width_in"] == 23.75
    assert dw["depth_in"] == 24.625
    assert dw["height_in"] == 33.625


def test_decision1_six_questions_drive_visual_blueprints_and_validation(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    products, comp_refs = uc7._builtin_dataset()
    fridges = [p for p in products if p["category"] == "Refrigeration"]
    comp = next(iter(comp_refs.values()))

    # 1. Crosswalk, Clearance, TCO, Compliance validation acceptance & rejection
    cw_msgs = uc7.build_blueprint_surface(
        {"template": "CROSSWALK_SPLIT", "widget": "DELTA_GAUGE", "stage": "discover", "surfaceType": "Competitor Crosswalk"},
        fridges, comp, {"categories": ["Refrigeration"], "width_in": 36.0}, uc7._new_session_state(),
    )
    ok_cw, err_cw = uc7.validate_a2ui_v1_messages(cw_msgs)
    assert ok_cw, err_cw
    assert uc7.is_rich_llm_surface(cw_msgs, expect_products=True) is True
    assert any(c["component"] == "CrosswalkSplitCard" for c in cw_msgs[2]["updateComponents"]["components"])

    clr_msgs = uc7.build_blueprint_surface(
        {"template": "CLEARANCE_BLUEPRINT", "widget": "CLEARANCE_SVG", "stage": "discover", "surfaceType": "Clearance Blueprint"},
        [fridges[0]], None, {"categories": ["Refrigeration"], "width_in": 36.0}, uc7._new_session_state(),
    )
    ok_clr, err_clr = uc7.validate_a2ui_v1_messages(clr_msgs)
    assert ok_clr, err_clr
    clr_comp = next(c for c in clr_msgs[2]["updateComponents"]["components"] if c["component"] == "ClearanceFitDiagram")
    assert clr_comp["fitStatus"] in ("pass", "tight", "exceed", "verify")

    tco_msgs = uc7.build_blueprint_surface(
        {"template": "TCO_SIMULATOR", "widget": "TCO_CHART", "stage": "discover", "surfaceType": "TCO & Volume Analysis"},
        fridges[:3], None, {"categories": ["Refrigeration"], "units": 20, "units_explicit": True}, {"units": 20, "units_explicit": True},
    )
    ok_tco, err_tco = uc7.validate_a2ui_v1_messages(tco_msgs)
    assert ok_tco, err_tco
    tco_comp = next(c for c in tco_msgs[2]["updateComponents"]["components"] if c["component"] == "TcoBarChart")
    assert len(tco_comp["series"]) >= 2

    # Reject malformed new custom components
    bad_msgs = [{
        "version": "1.0",
        "updateComponents": {
            "surfaceId": "lg-b2b-workspace",
            "components": [
                {"id": "root", "component": "Column", "children": ["bad1"]},
                {"id": "bad1", "component": "ClearanceFitDiagram", "sku": "LRFLC2716S"},
            ],
        },
    }]
    ok_bad, errs_bad = uc7.validate_a2ui_v1_messages(bad_msgs)
    assert ok_bad is False
    assert any("fitStatus" in e for e in errs_bad)

    # 2. Verify Decision-1 call payload sends 6 active routing questions including ui_template & visual_widget
    captured_sysone = []

    class _SysClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def post(self, url, headers=None, json=None):
            captured_sysone.append(json)
            return httpx.Response(
                200,
                json={
                    "answers": {
                        "scope_status": {"choice": "IN_SCOPE", "confidence": 0.99},
                        "ui_template": {"choice": "TCO_SIMULATOR", "confidence": 0.95},
                        "visual_widget": {"choice": "TCO_CHART", "confidence": 0.92},
                        "primary_category": {"choice": "Refrigeration", "confidence": 0.96},
                        "needs_clarification": {"choice": "NO_SHOW_RESULTS", "confidence": 0.98},
                        "next_narrowing_axis": {"choice": "BUDGET_AND_VOLUME", "confidence": 0.89},
                    }
                },
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _SysClient)
    trace = asyncio.run(uc7.call_decision_systemone(
        {"decisionLlm": {"apiKey": "k", "systemOneEndpoint": "https://frproject.services.ai.azure.com/providers/microsoft/v1/systemone", "model": "Decision-1"}},
        "Analyze 5-year TCO for 20 refrigerators",
        uc7._new_session_state(),
        {"by_category": {"Refrigeration": 47}},
    ))
    assert set(captured_sysone[0]["questions"].keys()) == {
        "scope_status", "ui_template", "visual_widget", "primary_category", "needs_clarification", "next_narrowing_axis"
    }
    bp = uc7._resolve_ui_blueprint({"intent": "recommend"}, {"items": fridges[:3]}, None, trace, "Analyze 5-year TCO for 20 units")
    assert bp["template"] == "TCO_SIMULATOR"
    assert bp["widget"] == "TCO_CHART"
    assert bp["source"] == "decision-1"


def test_uc7_turn_true_two_phase_sse_ordering_and_inplace_patch(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "decisionLlm": {
                "endpoint": "https://frproject.openai.azure.com/openai/v1",
                "model": "Decision-1",
                "slotModel": "gpt-5.4-mini",
                "apiKey": "dec-key",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    products, _ = uc7._builtin_dataset()
    lead_sku = next(p["sku"] for p in products if p["category"] == "Refrigeration")

    patch_json = json.dumps({
        "eyebrow": "ARCHITECTURAL FLEET BRIEF",
        "title": "20-Unit 5-Year Refrigeration TCO Verified",
        "subtitle": "Executive commentary hydrated via in-place patch.",
        "productNotes": [{"sku": lead_sku, "note": "Lowest 5-year energy draw in 36-inch lineup."}],
        "nextSteps": [{"title": "Open 20-Unit Quote", "description": "Configure freight & install", "badge": "Quote", "actionName": "select_product", "sku": lead_sku}],
    })
    # Deliberately split right inside the ---A2UI_PATCH--- delimiter across chunks
    stream_chunks = [
        "For a 20-unit fleet, ",
        "the 15% volume tier applies immediately.\n---A2UI_",
        "PATCH---\n",
        patch_json[:40],
        patch_json[40:],
    ]

    class _FakeCommStreamResp:
        def __init__(self):
            self.status_code = 200
            self.headers = {"content-type": "text/event-stream"}

        def raise_for_status(self):
            return None

        async def aiter_lines(self):
            for c in stream_chunks:
                yield f"data: {json.dumps({'choices': [{'delta': {'content': c}}]})}"
            yield "data: [DONE]"

    class _FakeStreamCtx:
        async def __aenter__(self):
            return _FakeCommStreamResp()

        async def __aexit__(self, *_a):
            return False

    class _TwoPhaseAsyncClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def post(self, url, headers=None, json=None):
            if url.endswith("/systemone"):
                return httpx.Response(
                    200,
                    json={
                        "answers": {
                            "scope_status": {"choice": "IN_SCOPE", "confidence": 0.99},
                            "ui_template": {"choice": "TCO_SIMULATOR", "confidence": 0.96},
                            "visual_widget": {"choice": "TCO_CHART", "confidence": 0.94},
                            "primary_category": {"choice": "Refrigeration", "confidence": 0.95},
                            "needs_clarification": {"choice": "NO_SHOW_RESULTS", "confidence": 0.97},
                            "next_narrowing_axis": {"choice": "BUDGET_AND_VOLUME", "confidence": 0.90},
                        }
                    },
                    request=httpx.Request("POST", url),
                )
            return httpx.Response(
                200,
                json={
                    "choices": [{
                        "message": {
                            "content": __import__("json").dumps({
                                "intent": "recommend",
                                "categories": ["Refrigeration"],
                                "width_in": None,
                                "max_price_usd": None,
                                "ada_compliant": None,
                                "energy_star": True,
                                "built_in": None,
                                "fuel_type": None,
                                "venting_type": None,
                                "max_noise_dba": None,
                                "competitor_brand": None,
                                "units": 20,
                                "reference_index": None,
                                "reset_slots": False,
                                "clarifying_question": None,
                            })
                        }
                    }]
                },
                request=httpx.Request("POST", url),
            )

        def stream(self, method, url, headers=None, json=None):
            assert method == "POST"
            assert json.get("stream") is True
            return _FakeStreamCtx()

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _TwoPhaseAsyncClient)

    req = uc7.Uc7TurnRequest(message="Analyze 5-year TCO for 20 ENERGY STAR refrigerators", stream=True)
    sse_resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("text/event-stream"), _user={}))

    async def _collect_events():
        events = []
        async for chunk in sse_resp.body_iterator:
            for block in chunk.strip().split("\n\n"):
                lines = block.splitlines()
                ev_name = next((l[6:].strip() for l in lines if l.startswith("event:")), "")
                data_raw = next((l[5:].strip() for l in lines if l.startswith("data:")), "{}")
                events.append((ev_name, json.loads(data_raw)))
        return events

    events = asyncio.run(_collect_events())
    names = [e[0] for e in events]
    assert names[0] == "status"
    assert events[0][1]["stage"] == "routing"

    first_blueprint_idx = names.index("stream_block")
    first_a2ui_idx = names.index("a2ui_message")
    first_delta_idx = names.index("chat_delta")
    reply_idx = names.index("reply")
    assert first_blueprint_idx < first_a2ui_idx < first_delta_idx < reply_idx

    # chat_delta tokens must NEVER leak ---A2UI_PATCH--- or JSON
    delta_text = "".join(e[1]["delta"] for e in events if e[0] == "chat_delta")
    assert "---A2UI_PATCH---" not in delta_text
    assert "{" not in delta_text
    assert "20-unit fleet" in delta_text

    # No Phase 1A scaffold flash: Phase 1B creates hydrated surface #1 cleanly; Phase 2 patches in-place
    a2ui_payloads = [e[1] for e in events if e[0] == "a2ui_message"]
    delete_count = sum(1 for m in a2ui_payloads if "deleteSurface" in m)
    create_count = sum(1 for m in a2ui_payloads if "createSurface" in m)
    assert delete_count == 0
    assert create_count == 1
    assert not any(
        "updateComponents" in m
        and any(c.get("id") == "scaffoldCallout" for c in m["updateComponents"]["components"])
        for m in a2ui_payloads
    )
    assert any(
        "updateComponents" in m
        and any(c.get("component") == "TcoBarChart" for c in m["updateComponents"]["components"])
        for m in a2ui_payloads
    )
    last_uc = [m["updateComponents"] for m in a2ui_payloads if "updateComponents" in m][-1]
    hdr = next(c for c in last_uc["components"] if c["id"] == "hdr")
    assert hdr["title"] == "20-Unit 5-Year Refrigeration TCO Verified"
    reply_ev = next(e[1] for e in events if e[0] == "reply")
    assert reply_ev["blueprint"]["template"] == "TCO_SIMULATOR"
    assert "total_ms" in reply_ev["timings_ms"]


def test_oci_audit_missing_field_guards_capex_specs_json_and_deep_inspector():
    uc7 = _load_uc7_module()
    products, _ = uc7._builtin_dataset()

    # 1. Cooking models without energy_kwh_yr -> automatic CapEx-Only TcoBarChart (no 420 kWh/yr fabrication)
    cook_a = {**products[0], "sku": "CK-A", "category": "Cooking", "msrp_usd": 2499.0, "effective_price_usd": 2499.0, "energy_kwh_yr": None}
    cook_b = {**products[1], "sku": "CK-B", "category": "Cooking", "msrp_usd": 2899.0, "effective_price_usd": 2899.0, "energy_kwh_yr": None}
    capex_chart = uc7._build_tco_chart_component([cook_a, cook_b], units=25)
    assert capex_chart["mode"] == "capex_only"
    assert all(s["secondaryValueUsd"] == 0.0 for s in capex_chart["series"])
    assert "420" not in json.dumps(capex_chart)
    tco_surf = uc7.build_blueprint_surface(
        {"template": "TCO_SIMULATOR", "widget": "TCO_CHART", "stage": "discover", "surfaceType": "TCO & Volume Analysis"},
        [cook_a, cook_b],
        None,
        {"categories": ["Cooking"], "units": 25, "units_explicit": True},
        {"units": 25, "units_explicit": True},
    )
    ok_capex, err_capex = uc7.validate_a2ui_v1_messages(tco_surf)
    assert ok_capex, err_capex
    kpis = next(c for c in tco_surf[2]["updateComponents"]["components"] if c["id"] == "tcoKpis")
    assert any(it["label"] == "Fleet Net Total" for it in kpis["items"])

    # 2. Competitor ref lacking top-level columns -> specs_json fallback extracts capacity/energy & omits empty Noise
    fridge_lg = {**next(p for p in products if p["category"] == "Refrigeration"), "noise_dba": None, "cubic_feet": 26.5, "energy_kwh_yr": 610}
    comp_specs_only = {
        "sku": "GNE27JYMFS",
        "brand_name": "GE",
        "name": "GE Profile 27 cu. ft. French Door",
        "msrp_usd": 2599.0,
        "width_in": 35.75,
        "depth_in": 35.875,
        "height_in": 69.875,
        "energy_star": True,
        "specs_json": json.dumps([
            {"spec": "Total Capacity", "value": "27.0 cu. ft."},
            {"spec": "Annual Energy Consumption", "value": "680 kWh"},
        ]),
    }
    cw_card = uc7._build_crosswalk_split_component(comp_specs_only, fridge_lg)
    assert all(sp["label"] != "Noise" for sp in cw_card["competitor"]["specs"])
    assert any(d["label"] == "Annual Energy Delta" for d in cw_card["deltas"])
    assert any(d["label"] == "Capacity Delta" for d in cw_card["deltas"])

    # 3. DEEP_INSPECTOR + CLEARANCE_SVG composite + primary_category 0.68 threshold + prompt 5 pattern
    insp_bp = uc7._resolve_ui_blueprint(
        {"intent": "inspect"},
        {"items": [fridge_lg]},
        None,
        {
            "answers": {
                "ui_template": {"choice": "DEEP_INSPECTOR", "confidence": 0.999},
                "visual_widget": {"choice": "CLEARANCE_SVG", "confidence": 0.718},
                "primary_category": {"choice": "Refrigeration", "confidence": 0.701},
            }
        },
        f"Show full specs, clearances, and 2026 rebates for {fridge_lg['sku']}",
    )
    assert insp_bp["template"] == "DEEP_INSPECTOR"
    assert insp_bp["widget"] == "CLEARANCE_SVG"
    insp_surf = uc7.build_blueprint_surface(insp_bp, [fridge_lg], None, {"intent": "inspect"}, uc7._new_session_state())
    ok_insp, err_insp = uc7.validate_a2ui_v1_messages(insp_surf)
    assert ok_insp, err_insp
    insp_comps = insp_surf[2]["updateComponents"]["components"]
    assert any(c["id"] == "inspClearanceDiagram" and c["component"] == "ClearanceFitDiagram" for c in insp_comps)
    assert any(c["id"] == "inspComplianceCallout" and c["component"] == "ComplianceCallout" for c in insp_comps)


def test_clearance_plural_compact_competitor_and_chat_delta_json_leak_guard(monkeypatch):
    uc7 = _load_uc7_module()
    products, _ = uc7._builtin_dataset()
    fridge = next(p for p in products if p["category"] == "Refrigeration")

    # 1. Plural 'clearances' must resolve CLEARANCE_SVG even when Decision-1 returns visual_widget=NONE
    bp_plural = uc7._resolve_ui_blueprint(
        {"intent": "inspect"},
        {"items": [fridge]},
        None,
        {"answers": {"ui_template": {"choice": "DEEP_INSPECTOR", "confidence": 0.99}, "visual_widget": {"choice": "NONE", "confidence": 0.6}}},
        f"Show full specs, clearances, and 2026 rebates for {fridge['sku']}",
    )
    assert bp_plural["template"] == "DEEP_INSPECTOR"
    assert bp_plural["widget"] == "CLEARANCE_SVG"

    # 2. _compact_competitor_context strips raw specs_json/filters_json blobs
    slim_comp = uc7._compact_competitor_context({
        "sku": "GNE27JYMFS",
        "brand_name": "GE",
        "name": "GE 27 cu. ft. French Door",
        "msrp_usd": 2499.0,
        "width_in": 35.75,
        "specs_json": json.dumps([{"spec": "Total Capacity", "value": "27.0 cu. ft."}, {"spec": "Annual Energy Consumption", "value": "680 kWh"}]),
        "filters_json": '["big_blob"]',
    })
    assert slim_comp is not None
    assert "specs_json" not in slim_comp and "filters_json" not in slim_comp
    assert slim_comp["cubic_feet"] == 27.0
    assert slim_comp["energy_kwh_yr"] == 680.0

    # 3. Missing delimiter with JSON body must never leak JSON into chat_delta and still parse patch
    no_delim_chunks = [
        "LG matches GE GNE27JYMFS at 35.75 in width. ",
        "\n{\"eyebrow\":\"CROSSWALK\",\"title\":\"Clean Patch\",\"subtitle\":\"Parsed without delimiter\",\"productNotes\":[],\"nextSteps\":[]}",
    ]

    class _NoDelimResp:
        status_code = 200
        headers = {"content-type": "text/event-stream"}

        def raise_for_status(self):
            return None

        async def aiter_lines(self):
            for c in no_delim_chunks:
                yield f"data: {json.dumps({'choices': [{'delta': {'content': c}}]})}"
            yield "data: [DONE]"

    class _NoDelimCtx:
        async def __aenter__(self):
            return _NoDelimResp()

        async def __aexit__(self, *_a):
            return False

    class _NoDelimClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        def stream(self, method, url, headers=None, json=None):
            assert json.get("max_completion_tokens") == 750
            return _NoDelimCtx()

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _NoDelimClient)
    streamed_deltas = []

    async def _cap(d):
        streamed_deltas.append(d)

    prose, patch = asyncio.run(uc7.stream_commentary_llm(
        {"decisionLlm": {"apiKey": "k", "endpoint": "https://frproject.openai.azure.com/openai/v1", "slotModel": "gpt-5.4-mini"}},
        "Compare GE GNE27JYMFS",
        [fridge],
        slim_comp,
        {"template": "CROSSWALK_SPLIT", "surfaceType": "Competitor Crosswalk"},
        {},
        on_chat_delta=_cap,
    ))
    joined = "".join(streamed_deltas)
    assert "{" not in joined
    assert "eyebrow" not in joined
    assert "LG matches GE GNE27JYMFS" in joined
    assert isinstance(patch, dict) and patch["title"] == "Clean Patch"


def test_compare_surface_missing_fields_guards():
    uc7 = _load_uc7_module()
    products, _ = uc7._builtin_dataset()
    incomplete_a = {
        **products[0],
        "sku": "LRSXC-TEST1",
        "width_in": None,
        "door_open_width_in": None,
        "energy_kwh_yr": None,
        "certifications": [{"name": ""}, {"name": "   "}],
    }
    incomplete_b = {
        **products[1],
        "sku": "CBIH-TEST2",
        "width_in": 30.69,
        "door_open_width_in": None,
        "energy_kwh_yr": None,
        "certifications": [],
    }
    msgs = uc7.build_compare_surface([incomplete_a, incomplete_b])
    ok, err = uc7.validate_a2ui_v1_messages(msgs)
    assert ok, err
    raw = json.dumps(msgs)
    assert "0 kWh/yr" not in raw
    assert "· · ·" not in raw
    assert '-" W' not in raw
    assert '-" Door' not in raw

    matrix = next(c for c in msgs[2]["updateComponents"]["components"] if c["id"] == "cmpMatrix")
    rows = {r["label"]: r for r in matrix["rows"]}
    assert rows["Width & 90° Door Swing"]["values"] == ["Verify Spec PDF", '30.69" W']
    assert "highlightIndex" not in rows["Width & 90° Door Swing"]
    assert rows["Annual Energy Draw"]["values"] == ["Not listed", "Not listed"]
    assert "highlightIndex" not in rows["Annual Energy Draw"]
    assert rows["Certifications"]["values"] == ["Standard Commercial", "Standard Commercial"]


def test_true_3phase_progressive_hydration_scaffold_order(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "decisionLlm": {
                "endpoint": "https://frproject.openai.azure.com/openai/v1",
                "model": "Decision-1",
                "slotModel": "gpt-5.4-mini",
                "apiKey": "dec-test-key",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))
    products, _ = uc7._builtin_dataset()
    lead_sku = next(p["sku"] for p in products if p["category"] == "Refrigeration")

    patch_json = json.dumps({
        "eyebrow": "3-PHASE TEST BRIEF",
        "title": "3-Phase Hydrated TCO Verified",
        "subtitle": "Executive commentary hydrated via third phase.",
        "productNotes": [{"sku": lead_sku, "note": "Hydrated in Phase 1B and patched in Phase 2."}],
        "nextSteps": [{"title": "Configure Quote", "description": "Open fleet quote", "badge": "Quote", "actionName": "select_product", "sku": lead_sku}],
    })

    class _StreamResp:
        status_code = 200
        headers = {"content-type": "text/event-stream"}

        def raise_for_status(self):
            return None

        async def aiter_lines(self):
            yield f"data: {json.dumps({'choices': [{'delta': {'content': '3-phase fleet summary.\\n---A2UI_PATCH---\\n'}}]})}"
            yield f"data: {json.dumps({'choices': [{'delta': {'content': patch_json}}]})}"
            yield "data: [DONE]"

    class _StreamCtx:
        status_code = 200
        headers = {"content-type": "text/event-stream"}

        async def __aenter__(self):
            return _StreamResp()

        async def __aexit__(self, *_a):
            return False

    class _ThreePhaseAsyncClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def post(self, url, headers=None, json=None):
            if url.endswith("/systemone"):
                return httpx.Response(
                    200,
                    json={
                        "answers": {
                            "scope_status": {"choice": "IN_SCOPE", "confidence": 0.99},
                            "ui_template": {"choice": "TCO_SIMULATOR", "confidence": 0.96},
                            "visual_widget": {"choice": "TCO_CHART", "confidence": 0.94},
                            "primary_category": {"choice": "Refrigeration", "confidence": 0.95},
                            "needs_clarification": {"choice": "NO_SHOW_RESULTS", "confidence": 0.97},
                            "next_narrowing_axis": {"choice": "BUDGET_AND_VOLUME", "confidence": 0.90},
                        }
                    },
                    request=httpx.Request("POST", url),
                )
            # Simulate slot extractor taking slightly longer than Decision-1
            await asyncio.sleep(0.08)
            return httpx.Response(
                200,
                json={
                    "choices": [{
                        "message": {
                            "content": __import__("json").dumps({
                                "intent": "recommend",
                                "categories": ["Refrigeration"],
                                "energy_star": True,
                                "units": 20,
                            })
                        }
                    }]
                },
                request=httpx.Request("POST", url),
            )

        def stream(self, method, url, headers=None, json=None):
            return _StreamCtx()

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _ThreePhaseAsyncClient)

    req = uc7.Uc7TurnRequest(message="Analyze 5-year TCO for 20 ENERGY STAR refrigerators", stream=True)
    sse_resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("text/event-stream"), _user={}))

    async def _collect():
        out = []
        async for chunk in sse_resp.body_iterator:
            for block in chunk.strip().split("\n\n"):
                lines = block.splitlines()
                ev = next((l[6:].strip() for l in lines if l.startswith("event:")), "")
                dt = next((l[5:].strip() for l in lines if l.startswith("data:")), "{}")
                out.append((ev, json.loads(dt)))
        return out

    events = asyncio.run(_collect())
    grounding_idx = next(i for i, (ev, dt) in enumerate(events) if ev == "status" and dt.get("phase") == "grounding")
    assert not any(ev == "stream_block" and dt.get("kind") == "scaffold" for ev, dt in events)
    blueprint_idx = next(i for i, (ev, dt) in enumerate(events) if ev == "stream_block" and dt.get("kind") == "blueprint")
    first_delta_idx = next(i for i, (ev, _) in enumerate(events) if ev == "chat_delta")
    reply_idx = next(i for i, (ev, _) in enumerate(events) if ev == "reply")
    done_idx = next(i for i, (ev, _) in enumerate(events) if ev == "done")
    assert 0 < grounding_idx < blueprint_idx < first_delta_idx < reply_idx < done_idx

    a2ui_msgs = [dt for ev, dt in events if ev == "a2ui_message"]
    assert sum(1 for m in a2ui_msgs if "deleteSurface" in m) == 0
    assert sum(1 for m in a2ui_msgs if "createSurface" in m) == 1
    assert sum(1 for m in a2ui_msgs if "updateComponents" in m) >= 2
    assert any(ev == "stream_block" and dt.get("blockIndex") == 1 for ev, dt in events)
    uc_indices = [i for i, m in enumerate(a2ui_msgs) if "updateComponents" in m]
    cs_indices = [i for i, m in enumerate(a2ui_msgs) if "createSurface" in m]
    assert cs_indices[0] < uc_indices[0] < uc_indices[-1]
    assert events[done_idx][1]["count"] == len(a2ui_msgs)


def test_crosswalk_3phase_scaffold_to_hydrated_no_orphans(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    uc7.CatalogRepository(str(db_path)).upsert_competitor_ref({
        "sku": "SHV9PCM3N",
        "brand_name": "Bosch",
        "name": 'Bosch Benchmark 24" Built-In Dishwasher',
        "category": "Dishwashers",
        "subcategory": "Dishwashers",
        "detail_category": "Built-In Dishwashers",
        "msrp_usd": 2149.0,
        "width_in": 23.56,
        "depth_in": 23.75,
        "height_in": 33.875,
        "energy_star": 1,
    })
    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "decisionLlm": {
                "endpoint": "https://frproject.openai.azure.com/openai/v1",
                "model": "Decision-1",
                "slotModel": "gpt-5.4-mini",
                "apiKey": "dec-test-key",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    class _StreamCtx:
        status_code = 200
        headers = {"content-type": "text/event-stream"}

        async def __aenter__(self):
            return self
        async def __aexit__(self, *_a):
            return False
        def raise_for_status(self):
            return None
        async def aiter_lines(self):
            yield 'data: {"choices":[{"delta":{"content":"Matched Bosch dishwashers cleanly."}}]}'
            yield 'data: {"choices":[{"delta":{"content":"---A2UI_PATCH---{\\"title\\":\\"Bosch Dishwasher Crosswalk to LG\\"}"}}]}'
            yield "data: [DONE]"

    class _Crosswalk3PhaseClient:
        def __init__(self, *args, **kwargs):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, *_a):
            return False
        async def post(self, url, headers=None, json=None):
            if url.endswith("/systemone"):
                return httpx.Response(200, json={"answers": {
                    "scope_status": {"choice": "IN_SCOPE", "confidence": 1.0},
                    "ui_template": {"choice": "CROSSWALK_SPLIT", "confidence": 0.9},
                    "visual_widget": {"choice": "DELTA_GAUGE", "confidence": 0.65},
                    "primary_category": {"choice": "Dishwashers", "confidence": 1.0},
                    "needs_clarification": {"choice": "NO_SHOW_RESULTS", "confidence": 0.95},
                    "next_narrowing_axis": {"choice": "COMPETITOR_CROSSWALK", "confidence": 0.65},
                }}, request=httpx.Request("POST", url))
            await asyncio.sleep(0.06)
            return httpx.Response(200, json={"choices": [{"message": {"content": __import__("json").dumps({
                "intent": "competitor_match",
                "categories": ["Dishwashers"],
                "competitor_brand": "Bosch",
                "ui_template": "CROSSWALK_SPLIT",
            })}}]}, request=httpx.Request("POST", url))
        def stream(self, method, url, headers=None, json=None):
            return _StreamCtx()

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _Crosswalk3PhaseClient)
    req = uc7.Uc7TurnRequest(message="Find equivalent or upgrade LG models for our Bosch dishwashers", stream=True)
    sse_resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("text/event-stream"), _user={}))

    async def _collect():
        out = []
        async for chunk in sse_resp.body_iterator:
            for block in chunk.strip().split("\n\n"):
                lines = block.splitlines()
                ev = next((l[6:].strip() for l in lines if l.startswith("event:")), "")
                dt = next((l[5:].strip() for l in lines if l.startswith("data:")), "{}")
                out.append((ev, json.loads(dt)))
        return out

    events = asyncio.run(_collect())
    a2ui_msgs = [dt for ev, dt in events if ev == "a2ui_message"]

    # Replay surface lifecycle strictly: no orphan component may survive any updateComponents wave
    surface_comps: dict[str, dict[str, Any]] = {}
    for idx, m in enumerate(a2ui_msgs):
        if "deleteSurface" in m:
            surface_comps.clear()
        elif "createSurface" in m:
            assert not surface_comps, f"createSurface at idx={idx} called without deleteSurface"
        elif "updateComponents" in m:
            for c in m["updateComponents"]["components"]:
                surface_comps[c["id"]] = c
            root = surface_comps.get("root")
            assert root and isinstance(root.get("children"), list)
            reachable = set()
            stack = ["root"]
            while stack:
                cid = stack.pop()
                if cid in reachable or cid not in surface_comps:
                    continue
                reachable.add(cid)
                for ch in (surface_comps[cid].get("children") or []):
                    stack.append(ch)
            orphans = set(surface_comps.keys()) - reachable
            assert not orphans, f"Orphaned components after msg[{idx}]: {orphans}"

    assert "crosswalkSplit" in surface_comps
    assert "scaffoldCallout" not in surface_comps
    assert surface_comps["hdr"]["title"] == "Bosch Dishwasher Crosswalk to LG"


def test_bundle_bom_rfp_pareto_elevation_engines_and_fast_paths(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))
    repo = uc7.CatalogRepository(str(db_path))

    # 1. Verify 15 custom components and Concierge 6 tiles
    assert {
        "UnitMixSuiteMatrix", "RfpSubstitutionBoard", "TradeoffParetoExplorer", "SuiteElevationBoard"
    }.issubset(uc7.LG_CUSTOM_COMPONENT_NAMES)
    conc_msgs = uc7.build_concierge_surface(repo.get_facets({}), repo.summary_counts())
    ok_conc, errs_conc = uc7.validate_a2ui_v1_messages(conc_msgs)
    assert ok_conc, errs_conc
    conc_grid = next(c for c in conc_msgs[2]["updateComponents"]["components"] if c["id"] == "concPrompts")
    assert len(conc_grid["items"]) == 6

    # 2. Bundle quote formula (+2% Full-Suite bonus for >=3 categories, capped at 20%, null-metric guard)
    suite = uc7.build_default_typologies(repo, {"units": 60})
    q_sum = uc7.calculate_b2b_bundle_quote(suite["typologies"], install_plan="standard", warranty_plan="pro_3yr", include_site_survey=True)
    assert q_sum["baseTierPct"] == 18
    assert q_sum["suiteBonusPct"] == 2
    assert q_sum["effectiveDiscountPct"] == 20
    assert q_sum["totalUnits"] > 0 and q_sum["totalAppliances"] >= 50
    assert q_sum["totalUsd"] > q_sum["equipmentNetUsd"]

    # Null energy_kwh_yr must be excluded from subtotal rather than treated as 0 kWh/yr
    null_typ = [{
        "id": "t1",
        "units": 5,
        "slots": [{"category": "Cooking", "product": {"sku": "TEST1", "category": "Cooking", "msrp_usd": 1000, "energy_kwh_yr": None}}],
    }]
    q_null = uc7.calculate_b2b_bundle_quote(null_typ)
    assert q_null["annualEnergyCostUsd"] is None
    assert q_null["missingEnergyLines"] == 1
    assert q_null["suiteBonusPct"] == 0

    # 3. Finish harmony resolver
    products, _ = uc7._builtin_dataset()
    fridge = next(p for p in products if p["category"] == "Refrigeration")
    cooktop_glass = {**next(p for p in products if p["category"] == "Cooking"), "color": "Black Ceramic Glass"}
    washer_white = {**next(p for p in products if p["category"] == "Washers & Dryers"), "color": "White"}
    harm_ok = uc7.resolve_finish_harmony([fridge, cooktop_glass])
    assert harm_ok["status"] == "harmonized"
    harm_mix = uc7.resolve_finish_harmony([fridge, washer_white])
    assert harm_mix["status"] == "mismatch"

    # 4. Multi-brand RFP VE vs single-competitor Crosswalk preservation
    single_res = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(message="Find LG equivalent for GE GNE27JYMFS", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert single_res.body["surfaceType"] == "Competitor Crosswalk"

    rfp_res = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(
            session_id="sess_rfp_ve",
            message="Value-engineer our 40-unit schedule: GE GNE27JYMFS, Bosch SHV9PCM3N, Whirlpool WFW6605MC",
            stream=False,
        ),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert rfp_res.body["stage"] == "discover"
    assert rfp_res.body["surfaceType"] == "RFP VE Substitution"
    ok_rfp, errs_rfp = uc7.validate_a2ui_v1_messages(rfp_res.body["a2ui_messages"])
    assert ok_rfp, errs_rfp
    rfp_comp = next(c for c in rfp_res.body["a2ui_messages"][2]["updateComponents"]["components"] if c["component"] == "RfpSubstitutionBoard")
    assert len(rfp_comp["rows"]) >= 2

    # 5. Fast-Path RFP actions -> promote_rfp_to_suite -> UnitMixSuiteMatrix -> align_suite_finish -> open_suite_elevation -> open_bundle_booking -> submit_booking
    for act_name, ctx, exp_surf in [
        ("update_rfp_units", {"units": 55}, "RFP VE Substitution"),
        ("toggle_rfp_lock", {"rowId": rfp_comp["rows"][0]["rowId"]}, "RFP VE Substitution"),
        ("promote_rfp_to_suite", {}, "Suite BOM & Quote"),
        ("update_suite_mix", {"typologyId": "1br", "units": 30, "warrantyPlan": "pro_3yr"}, "Suite BOM & Quote"),
        ("align_suite_finish", {"finishFamily": "black_stainless"}, "Suite BOM & Quote"),
        ("open_suite_elevation", {}, "Kitchen Elevation"),
        ("open_suite_bom", {}, "Suite BOM & Quote"),
        ("open_bundle_booking", {}, "Consultation"),
        ("submit_booking", {"sku": "MULTI-SUITE-BOM", "company": "Skyline Dev", "contactName": "Dana Lee", "email": "dana@skyline.com", "channel": ["onsite"]}, "Consultation"),
    ]:
        act_res = asyncio.run(uc7.uc7_turn(
            uc7.Uc7TurnRequest(session_id="sess_rfp_ve", action=uc7.Uc7ActionPayload(name=act_name, context=ctx), stream=False),
            _DummyRequest("application/json"),
            _user={},
        ))
        assert act_res.body["fast_path"] is True
        assert act_res.body["surfaceType"] == exp_surf
        ok_act, errs_act = uc7.validate_a2ui_v1_messages(act_res.body["a2ui_messages"])
        assert ok_act, f"{act_name}: {errs_act}"
        if act_name == "submit_booking":
            rcpt = next(c for c in act_res.body["a2ui_messages"][2]["updateComponents"]["components"] if c["id"] == "receiptTable")
            assert rcpt["badge"].startswith("BK-LG-")

    # 6. Pareto Frontier & Tradeoff surface integration
    pts = [
        {"sku": "A", "x": 800, "y": 48},
        {"sku": "B", "x": 1000, "y": 42},
        {"sku": "C", "x": 1200, "y": 44},  # dominated by B (higher price AND higher dBA)
        {"sku": "D", "x": 1500, "y": 39},
    ]
    uc7.compute_pareto_frontier(pts, x_lower_better=True, y_lower_better=True)
    assert [pt["isPareto"] for pt in pts] == [True, True, False, True]

    par_res = asyncio.run(uc7.uc7_turn(
        uc7.Uc7TurnRequest(session_id="sess_pareto", message="Plot all LG dishwashers by price vs noise level (dBA)", stream=False),
        _DummyRequest("application/json"),
        _user={},
    ))
    assert par_res.body["surfaceType"] == "Pareto Trade-Off Map"
    ok_par, errs_par = uc7.validate_a2ui_v1_messages(par_res.body["a2ui_messages"])
    assert ok_par, errs_par

    for act_name, ctx in [
        ("switch_pareto_axes", {"category": "Dishwashers", "yKey": "energy_kwh_yr"}),
        ("pin_pareto_sku", {"sku": "LDNTH862S"}),
        ("add_to_suite_bom", {"sku": "LDNTH862S"}),
    ]:
        p_act = asyncio.run(uc7.uc7_turn(
            uc7.Uc7TurnRequest(session_id="sess_pareto", action=uc7.Uc7ActionPayload(name=act_name, context=ctx), stream=False),
            _DummyRequest("application/json"),
            _user={},
        ))
        ok_pa, errs_pa = uc7.validate_a2ui_v1_messages(p_act.body["a2ui_messages"])
        assert ok_pa, f"{act_name}: {errs_pa}"

    # Tradeoff surface includes TradeoffParetoExplorer when >=2 models have metrics
    trd_msgs = uc7.build_tradeoff_surface(
        [p for p in products if p["category"] == "Dishwashers"][:2],
        {"categories": ["Dishwashers"], "max_price_usd": 700, "max_noise_dba": 40},
        ["Budget cap", "Max dBA noise"],
        repo.get_facets({"categories": ["Dishwashers"]}),
        category_pool=[p for p in products if p["category"] == "Dishwashers"],
    )
    ok_trd, errs_trd = uc7.validate_a2ui_v1_messages(trd_msgs)
    assert ok_trd, errs_trd
    assert any(c["component"] == "TradeoffParetoExplorer" for c in trd_msgs[2]["updateComponents"]["components"])


def test_stream_token_mint_verify_origin_scope_and_rate_limit(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "uc7_stream_auth.db"
    sync_mod.seed_builtin_db(db_path)
    monkeypatch.setenv("UC7_A2UI_SQLITE_PATH", str(db_path))
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(tmp_path / "missing.json"))
    monkeypatch.setenv("UC7_SERVICE_API_KEY", "sf-master-secret-999")
    monkeypatch.setenv("UC7_STREAM_TOKEN_TTL_SECONDS", "600")
    monkeypatch.delenv("UC7_ALLOWED_SF_ORIGINS", raising=False)

    class _Req:
        def __init__(self, headers):
            self.headers = headers

    uc7._STREAM_RATE_BUCKETS.clear()
    try:
        # 1. Mint succeeds with valid X-UC7-Service-Key
        mint_resp = asyncio.run(uc7.uc7_mint_stream_token(_Req({
            "X-UC7-Service-Key": "sf-master-secret-999",
            "X-Salesforce-User": "asse@pde.com",
            "X-Salesforce-Org-Id": "00DdJ000000WqZlUAK",
        })))
        assert mint_resp.status_code == 200
        minted = mint_resp.body
        token = minted["token"]
        assert token.startswith("uc7sf.")
        assert minted["scope"] == "uc7:turn:stream"
        assert minted["ttlSeconds"] == 600
        assert minted["ociBaseUrl"] == "https://api.peter-n8n.duckdns.org"
        assert "sf-master-secret-999" not in token

        # 2. Mint rejects missing/wrong service key AND rejects using minted Bearer token to re-mint
        for bad_hdrs in (
            {},
            {"X-UC7-Service-Key": "wrong-key"},
            {"Authorization": f"Bearer {token}"},
        ):
            with pytest.raises(uc7.HTTPException) as exc:
                asyncio.run(uc7.uc7_mint_stream_token(_Req(bad_hdrs)))
            assert exc.value.status_code == 401

        # 3. verify_uc7_caller + uc7_turn accept minted Bearer token with allowed Origin (SSE stream=True)
        caller = uc7.verify_uc7_caller(_Req({
            "Authorization": f"Bearer {token}",
            "Origin": "https://asset3-dev-ed--c.develop.my.salesforce.app",
        }))
        assert caller["auth_type"] == "salesforce_stream_token"
        assert caller["caller"] == "asse@pde.com"
        assert caller["org_id"] == "00DdJ000000WqZlUAK"

        sse_req = _DummyRequest("text/event-stream")
        sse_resp = asyncio.run(uc7.uc7_turn(
            uc7.Uc7TurnRequest(message="Show 36-inch counter-depth refrigerators", stream=True),
            sse_req,
            caller,
        ))
        assert sse_resp.media_type == "text/event-stream"

        # 4. Disallowed Origin -> 403; expired/tampered token -> 401; catalog scope -> 403
        with pytest.raises(uc7.HTTPException) as bad_origin:
            uc7.verify_uc7_caller(_Req({
                "Authorization": f"Bearer {token}",
                "Origin": "https://evil.example.com",
            }))
        assert bad_origin.value.status_code == 403

        cfg = uc7.load_uc7_config()
        expired = uc7.mint_uc7_stream_token(cfg, "asse@pde.com", "00DdJ000000WqZlUAK", now_ts=1000)["token"]
        with pytest.raises(uc7.HTTPException) as exp_exc:
            uc7.verify_uc7_stream_token(expired, cfg, origin="https://asset3-dev-ed--c.develop.my.salesforce.app", now_ts=2000)
        assert exp_exc.value.status_code == 401

        tampered = token[:-4] + ("AAAA" if not token.endswith("AAAA") else "BBBB")
        with pytest.raises(uc7.HTTPException) as sig_exc:
            uc7.verify_uc7_caller(_Req({"Authorization": f"Bearer {tampered}"}))
        assert sig_exc.value.status_code == 401

        with pytest.raises(uc7.HTTPException) as scope_exc:
            asyncio.run(uc7.uc7_catalog(caller))
        assert scope_exc.value.status_code == 403

        # 5. Health reports streamTokenSupported=True
        health_resp = asyncio.run(uc7.uc7_health())
        assert health_resp.body["streamTokenSupported"] is True

        # 6. Rate-limit helper enforces 60 req/60s -> 429
        uc7._STREAM_RATE_BUCKETS.clear()
        for _ in range(uc7.UC7_STREAM_RATE_LIMIT_MAX):
            uc7.verify_uc7_stream_token(token, cfg, origin="https://asset3-dev-ed--c.develop.my.salesforce.app")
        with pytest.raises(uc7.HTTPException) as rl_exc:
            uc7.verify_uc7_stream_token(token, cfg, origin="https://asset3-dev-ed--c.develop.my.salesforce.app")
        assert rl_exc.value.status_code == 429
    finally:
        uc7._STREAM_RATE_BUCKETS.clear()


def test_advisory_chat_only_branch_preserves_canvas_and_caps_bridges(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "decisionLlm": {
                "endpoint": "https://frproject.openai.azure.com/openai/v1",
                "model": "Decision-1",
                "slotModel": "gpt-5.4-mini",
                "apiKey": "dec-key",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    adv_meta_json = json.dumps({
        "inferredSlots": {
            "categories": ["Cooking", "Washers & Dryers", "InvalidCategory"],
            "fuel_type": "induction",
            "venting_type": "ventless",
            "ada_compliant": None,
            "region_hint": "Brooklyn, NY",
            "mep_constraints": ["ll154_all_electric", "imc_504_no_duct", "verify_208v"],
        },
        "missingInputs": ["unit_count", "electrical_voltage"],
        "suggestedBridges": [
            {"label": "Build All-Electric BOM", "template": "UNIT_MIX_BOM", "badge": "Suite BOM", "prompt": "Build an all-electric multifamily suite BOM"},
            {"label": "Bogus Bad Template", "template": "NON_EXISTENT_TPL", "badge": "Bad", "prompt": "Should be stripped"},
            {"label": "Browse Ventless Laundry", "template": "PRODUCT_DISCOVERY", "badge": "17 Verified", "prompt": "Show ventless heat pump washers and dryers"},
            {"label": "Browse Induction Ranges", "template": "PRODUCT_DISCOVERY", "badge": "Induction", "prompt": "Show all-electric induction ranges"},
            {"label": "Fourth Extra Bridge", "template": "PARETO_EXPLORER", "badge": "Extra", "prompt": "Plot dishwashers pareto"},
        ],
    })
    # Split right inside ---ADVISORY_META--- delimiter to test streaming guard
    stream_chunks = [
        "Under NYC Local Law 154, fossil fuel cooking is prohibited in new builds, ",
        "so induction cooking plus IMC 504.1-exempt ventless heat pump laundry is recommended. ",
        "Could you confirm your unit mix and 208V vs 240V riser?\n---ADVISORY_",
        "META---\n",
        adv_meta_json[:60],
        adv_meta_json[60:],
    ]

    class _FakeAdvStreamResp:
        def __init__(self):
            self.status_code = 200
            self.headers = {"content-type": "text/event-stream"}

        def raise_for_status(self):
            return None

        async def aiter_lines(self):
            for c in stream_chunks:
                yield f"data: {json.dumps({'choices': [{'delta': {'content': c}}]})}"
            yield "data: [DONE]"

    class _FakeAdvStreamCtx:
        async def __aenter__(self):
            return _FakeAdvStreamResp()

        async def __aexit__(self, *_a):
            return False

    class _AdvisoryAsyncClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def post(self, url, headers=None, json=None):
            if url.endswith("/systemone"):
                return httpx.Response(
                    200,
                    json={
                        "answers": {
                            "scope_status": {"choice": "ADVISORY_PRE_UI", "confidence": 0.94},
                            "ui_template": {"choice": "CHAT_ONLY_ADVISORY", "confidence": 0.92},
                            "visual_widget": {"choice": "NONE", "confidence": 0.90},
                            "primary_category": {"choice": "Cooking", "confidence": 0.80},
                            "needs_clarification": {"choice": "YES_CLARIFY", "confidence": 0.88},
                            "next_narrowing_axis": {"choice": "FUEL_TYPE", "confidence": 0.85},
                        }
                    },
                    request=httpx.Request("POST", url),
                )
            # Slot extractor or non-stream advisory fallback
            if json and isinstance(json.get("messages"), list) and "Pre-UI Engineering" in (json["messages"][0].get("content") or ""):
                return httpx.Response(
                    200,
                    json={"choices": [{"message": {"content": f"Advisory non-stream reply.\n---ADVISORY_META---\n{adv_meta_json}"}}]},
                    request=httpx.Request("POST", url),
                )
            return httpx.Response(
                200,
                json={
                    "choices": [{
                        "message": {
                            "content": __import__("json").dumps({
                                "intent": "advisory",
                                "categories": ["Cooking", "Washers & Dryers"],
                                "width_in": None,
                                "max_price_usd": None,
                                "ada_compliant": None,
                                "energy_star": None,
                                "built_in": None,
                                "fuel_type": "induction",
                                "venting_type": "ventless",
                                "max_noise_dba": None,
                                "competitor_brand": None,
                                "units": None,
                                "reference_index": None,
                                "bundle_mode": None,
                                "finish_family": None,
                                "region_hint": "Brooklyn, NY",
                                "project_context": "high-rise multifamily",
                                "mep_constraints": ["ll154_all_electric", "no_exterior_duct"],
                                "missing_info_topics": ["unit_count", "voltage"],
                                "reset_slots": False,
                                "clarifying_question": None,
                            })
                        }
                    }]
                },
                request=httpx.Request("POST", url),
            )

        def stream(self, method, url, headers=None, json=None):
            return _FakeAdvStreamCtx()

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _AdvisoryAsyncClient)

    # Seed an active BOM workspace on session first to verify ADVISORY preserves it intact
    sess_id = "sess_adv_preserve"
    repo = uc7.CatalogRepository(str(db_path))
    suite_state = uc7.build_default_typologies(repo, {"units": 90})
    seed_state = uc7._new_session_state()
    seed_state["stage"] = "discover"
    seed_state["activeSuite"] = suite_state
    seed_state["activeSlots"] = {"categories": ["Cooking"], "units": 90}
    uc7._SESSION_STORE.set(sess_id, seed_state, 1800, sqlite_path=str(db_path))

    # 1. SSE path: 0 a2ui_message events, 0 scaffold events, no delimiter leak in chat_delta, <= 3 valid bridges
    req = uc7.Uc7TurnRequest(
        session_id=sess_id,
        message="We are developing a 140-unit high-rise in Brooklyn with no gas lines and no exterior dryer ducts. How should we structure the appliance package?",
        stream=True,
    )
    sse_resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("text/event-stream"), _user={}))

    async def _collect():
        evs = []
        async for chunk in sse_resp.body_iterator:
            for block in chunk.strip().split("\n\n"):
                lines = block.splitlines()
                ev_name = next((l[6:].strip() for l in lines if l.startswith("event:")), "")
                data_raw = next((l[5:].strip() for l in lines if l.startswith("data:")), "{}")
                evs.append((ev_name, json.loads(data_raw)))
        return evs

    events = asyncio.run(_collect())
    ev_names = [n for n, _ in events]
    assert "a2ui_message" not in ev_names
    assert not any(n == "stream_block" and p.get("kind") == "scaffold" for n, p in events)

    streamed_text = "".join(p.get("delta", "") for n, p in events if n == "chat_delta")
    assert "NYC Local Law 154" in streamed_text
    assert "---ADVISORY" not in streamed_text
    assert "inferredSlots" not in streamed_text

    reply_payload = next(p for n, p in events if n == "reply")
    assert reply_payload["ui_action"] == "preserve"
    assert reply_payload["stage"] == "advisory"
    assert reply_payload["surfaceType"] == "B2B Advisory"
    bridges = reply_payload["advisory_bridges"]
    assert len(bridges) == 3
    assert all(b["template"] in uc7._ADVISORY_ALLOWED_TEMPLATES for b in bridges)
    assert not any(b["template"] == "NON_EXISTENT_TPL" for b in bridges)

    done_payload = next(p for n, p in events if n == "done")
    assert done_payload["count"] == 0
    assert done_payload["ui_action"] == "preserve"

    # 2. Verify activeSuite & activeSlots were preserved, while advisoryContext accumulated slots
    saved = uc7._SESSION_STORE.get(sess_id, sqlite_path=str(db_path))
    assert saved["stage"] == "discover"
    assert saved["activeSuite"] == suite_state
    assert saved["activeSlots"] == {"categories": ["Cooking"], "units": 90}
    assert saved["advisoryContext"]["region_hint"] == "Brooklyn, NY"
    assert "Cooking" in saved["advisoryContext"]["categories"]

    # 3. Non-SSE JSON path (_handle_turn_logic) returns identical contract
    json_res = asyncio.run(uc7._handle_turn_logic(
        uc7.Uc7TurnRequest(
            session_id=sess_id,
            message="What should our MEP engineer verify for a 208V riser before locking this BOM?",
            stream=False,
        ),
        uc7.load_uc7_config(),
    ))
    assert json_res["ui_action"] == "preserve"
    assert json_res["a2ui_messages"] == []
    assert len(json_res["advisory_bridges"]) == 3

    # 4. Deterministic fallback advisory response returns English rationale + <=3 bridges
    fb_prose, fb_meta = uc7._build_fallback_advisory_response(
        "NYC Local Law 154 high-rise with 208V riser and IMC 504 no exterior dryer ducts",
        {"categories": []},
        repo.get_facets({}),
        seed_state,
    )
    assert "IMC Section 504" in fb_prose or "Local Law 154" in fb_prose
    assert 1 <= len(fb_meta["suggestedBridges"]) <= 3


def test_unit_mix_bom_prompt_bypasses_relaxed_tradeoff_in_live_mode(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "decisionLlm": {
                "endpoint": "https://frproject.openai.azure.com/openai/v1",
                "model": "Decision-1",
                "slotModel": "gpt-5.4-mini",
                "apiKey": "dec-key",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    class _UnitMixAsyncClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def post(self, url, headers=None, json=None):
            if url.endswith("/systemone"):
                return httpx.Response(
                    200,
                    json={
                        "answers": {
                            "scope_status": {"choice": "IN_SCOPE", "confidence": 0.99},
                            "ui_template": {"choice": "UNIT_MIX_BOM", "confidence": 0.95},
                            "visual_widget": {"choice": "NONE", "confidence": 0.90},
                            "primary_category": {"choice": "Cooking", "confidence": 0.85},
                            "needs_clarification": {"choice": "NO_SHOW_RESULTS", "confidence": 0.96},
                            "next_narrowing_axis": {"choice": "NONE", "confidence": 0.90},
                        }
                    },
                    request=httpx.Request("POST", url),
                )
            msgs = (json or {}).get("messages") or []
            sys_txt = (msgs[0].get("content") or "") if msgs else ""
            if "A2UI_PATCH" in sys_txt or "editorial" in sys_txt.lower() or "commentary" in sys_txt.lower():
                return httpx.Response(
                    200,
                    json={"choices": [{"message": {"content": "Configured 90-unit multi-typology LG suite BOM.\n---A2UI_PATCH---\n{\"subtitle\":\"90-unit 3-typology BOM ready\"}"}}]},
                    request=httpx.Request("POST", url),
                )
            # Simulate flat slot extractor combining induction + ada_compliant across all categories (triggers relaxed filter)
            return httpx.Response(
                200,
                json={
                    "choices": [{
                        "message": {
                            "content": __import__("json").dumps({
                                "intent": "package_quote",
                                "categories": ["Refrigeration", "Cooking", "Washers & Dryers", "Dishwashers"],
                                "width_in": None,
                                "max_price_usd": None,
                                "ada_compliant": True,
                                "energy_star": None,
                                "built_in": None,
                                "fuel_type": "induction",
                                "venting_type": None,
                                "max_noise_dba": None,
                                "competitor_brand": None,
                                "units": 90,
                                "reference_index": None,
                                "bundle_mode": "suite_bom",
                                "finish_family": None,
                                "reset_slots": False,
                                "clarifying_question": None,
                            })
                        }
                    }]
                },
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _UnitMixAsyncClient)

    req = uc7.Uc7TurnRequest(
        session_id="sess_unit_mix_live",
        message="Build a full appliance suite BOM for a 90-unit project: 30 micro-studios, 45 1BR all-electric units, and 15 ADA units",
        stream=False,
    )
    resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("application/json"), _user={}))
    payload = resp.body if isinstance(resp.body, dict) else json.loads(resp.body.decode("utf-8"))
    assert payload["stage"] != "tradeoff"
    assert payload.get("blueprint", {}).get("template") == "UNIT_MIX_BOM"
    comps = [
        c
        for m in payload["a2ui_messages"]
        if isinstance(m, dict) and isinstance(m.get("updateComponents"), dict)
        for c in (m["updateComponents"].get("components") or [])
    ]
    matrix = next((c for c in comps if c.get("component") == "UnitMixSuiteMatrix"), None)
    assert matrix is not None
    saved = uc7._SESSION_STORE.get("sess_unit_mix_live", sqlite_path=str(db_path))
    assert saved is not None
    typs = (saved.get("activeSuite") or {}).get("typologies") or []
    assert len(typs) == 3
    assert sum(int(t.get("units") or 0) for t in typs) == 90


def test_advisory_bridge_preferred_template_forces_ui_and_never_loops(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    # 1. Word-boundary truncation and competitor-less CROSSWALK_SPLIT remap
    long_prompt = (
        "Show ventless 24-inch laundry closet dimensions including door swing clearance, condensate routing, "
        "electrical rough-in spacing, filter access depth, and maintenance constraints for NYC multifamily retrofits"
    )
    sanitized = uc7._sanitize_advisory_meta(
        {
            "suggestedBridges": [
                {
                    "label": "Clearance Blueprint",
                    "template": "CROSSWALK_SPLIT",
                    "badge": "Fit Risk",
                    "prompt": long_prompt,
                }
            ]
        },
        has_competitor=False,
    )
    bridge = sanitized["suggestedBridges"][0]
    assert bridge["template"] == "CLEARANCE_BLUEPRINT"
    assert len(bridge["prompt"]) <= 180
    assert not bridge["prompt"].endswith("constrai")
    assert long_prompt.startswith(bridge["prompt"])

    # 2. Clicking a bridge with preferred_template="CLEARANCE_BLUEPRINT" bypasses ADVISORY loop & emits ClearanceFitDiagram
    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({
            "llm": {"apiKey": ""},
            "decisionLlm": {
                "endpoint": "https://frproject.openai.azure.com/openai/v1",
                "model": "Decision-1",
                "slotModel": "gpt-5.4-mini",
                "apiKey": "dec-key",
            },
            "sqlitePath": str(db_path),
        }),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))

    # Seed advisoryContext category from prior advisory turn
    seed_state = uc7._new_session_state()
    seed_state["advisoryContext"] = {"categories": ["Washers & Dryers"]}
    uc7._SESSION_STORE.set("sess_bridge_click", seed_state, 1800, sqlite_path=str(db_path))

    class _BridgeClickClient:
        def __init__(self, **_kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def post(self, url, headers=None, json=None):
            if url.endswith("/systemone"):
                # Even if Decision-1 tries to classify the phrasing as ADVISORY_PRE_UI, preferred_template must override
                return httpx.Response(
                    200,
                    json={
                        "answers": {
                            "scope_status": {"choice": "ADVISORY_PRE_UI", "confidence": 0.91},
                            "ui_template": {"choice": "CHAT_ONLY_ADVISORY", "confidence": 0.90},
                            "visual_widget": {"choice": "NONE", "confidence": 0.88},
                            "primary_category": {"choice": "Washers & Dryers", "confidence": 0.92},
                            "needs_clarification": {"choice": "YES_CLARIFY", "confidence": 0.85},
                            "next_narrowing_axis": {"choice": "NONE", "confidence": 0.80},
                        }
                    },
                    request=httpx.Request("POST", url),
                )
            msgs = (json or {}).get("messages") or []
            sys_txt = (msgs[0].get("content") or "") if msgs else ""
            if "A2UI_PATCH" in sys_txt or "commentary" in sys_txt.lower():
                return httpx.Response(
                    200,
                    json={"choices": [{"message": {"content": "Verified ventless closet clearances.\n---A2UI_PATCH---\n{\"subtitle\":\"24-inch ventless closet clearances\"}"}}]},
                    request=httpx.Request("POST", url),
                )
            return httpx.Response(
                200,
                json={
                    "choices": [{
                        "message": {
                            "content": __import__("json").dumps({
                                "intent": "advisory",
                                "categories": ["Washers & Dryers"],
                                "width_in": 24,
                                "max_price_usd": None,
                                "ada_compliant": None,
                                "energy_star": None,
                                "built_in": None,
                                "fuel_type": None,
                                "venting_type": "ventless",
                                "max_noise_dba": None,
                                "competitor_brand": None,
                                "units": None,
                                "reference_index": None,
                                "bundle_mode": None,
                                "finish_family": None,
                                "reset_slots": False,
                                "clarifying_question": None,
                            })
                        }
                    }]
                },
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(uc7.httpx, "AsyncClient", _BridgeClickClient)

    req = uc7.Uc7TurnRequest(
        session_id="sess_bridge_click",
        message="Map appliance clearance and service-access risks for a 24-inch laundry closet in a NYC multifamily retrofit.",
        preferred_template="CLEARANCE_BLUEPRINT",
        stream=False,
    )
    resp = asyncio.run(uc7.uc7_turn(req, _DummyRequest("application/json"), _user={}))
    payload = resp.body if isinstance(resp.body, dict) else json.loads(resp.body.decode("utf-8"))
    assert payload["stage"] != "advisory"
    assert payload.get("ui_action") != "preserve"
    assert payload.get("blueprint", {}).get("template") == "CLEARANCE_BLUEPRINT"
    comps = [
        c
        for m in payload["a2ui_messages"]
        if isinstance(m, dict) and isinstance(m.get("updateComponents"), dict)
        for c in (m["updateComponents"].get("components") or [])
    ]
    assert any(c.get("component") == "ClearanceFitDiagram" for c in comps)


def test_wave_b_tier_isolation_luxury_crosswalk_and_uncached_sks_zero_api_guard(tmp_path, monkeypatch):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    # Add LG Studio + LG Signature appliances + Thermador luxury competitor ref
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, brand_tier, item_role, name, status, category, width_in, msrp_usd, effective_price_usd, energy_star, ada_compliant, synced_at) "
        "VALUES ('LSIL6336FE', 'LG Studio', 'STUDIO', 'APPLIANCE', 'LG Studio 30 in. Induction Range', 'Active', 'Cooking', 29.88, 3299.0, 3299.0, 0, 0, '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, brand_tier, item_role, name, status, category, width_in, msrp_usd, effective_price_usd, energy_star, ada_compliant, synced_at) "
        "VALUES ('LUPXC2386N', 'LG Signature', 'SIGNATURE', 'APPLIANCE', 'LG Signature 36 in. Refrigerator', 'Active', 'Refrigeration', 35.75, 7499.0, 7499.0, 1, 0, '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO competitor_refs (sku, brand_name, name, category, width_in, msrp_usd, synced_at) "
        "VALUES ('T36IR905SP', 'Thermador', 'Thermador Freedom 36 in. Column Refrigerator', 'Refrigeration', 35.75, 9699.0, '2026-12-14T00:00:00Z')"
    )
    conn.commit()
    conn.close()

    repo = uc7.CatalogRepository(db_path)
    # 1. Default CORE isolation: Studio/Signature hidden unless brand_tiers passed
    core_items, _ = repo.search_lg_products({"categories": ["Cooking"]}, limit=20)
    assert all(it["sku"] != "LSIL6336FE" for it in core_items)
    studio_items, _ = repo.search_lg_products({"categories": ["Cooking"], "brand_tiers": ["STUDIO"]}, limit=20)
    assert any(it["sku"] == "LSIL6336FE" for it in studio_items)

    # 2. Explicit tier filter via apply_filters action & plan_search_query
    parsed_studio = uc7.plan_search_query("Show LG Studio induction ranges", {})
    assert "STUDIO" in parsed_studio["brand_tiers"]
    cfg_path = tmp_path / "a2ui.json"
    cfg_path.write_text(
        json.dumps({"llm": {"apiKey": ""}, "decisionLlm": {"apiKey": ""}, "sqlitePath": str(db_path)}),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))
    cfg = uc7.load_uc7_config()
    act_res = uc7._execute_action_fast_path(
        uc7.Uc7TurnRequest(action={"name": "apply_filters", "context": {"categories": ["Cooking"], "brandTiers": ["STUDIO"]}}),
        cfg, repo, "sess-tier", {},
    )
    assert "LSIL6336FE" in act_res["reply"] or any(
        isinstance(c, dict) and c.get("sku") == "LSIL6336FE"
        for m in act_res["a2ui_messages"]
        if isinstance(m, dict) and m.get("updateComponents")
        for c in m["updateComponents"].get("components", [])
    )

    # 3. Uncached luxury brand (SKS / Signature Kitchen Suite & Bosch Benchmark): 0 runtime Skulytics API calls even when allow_live_skulytics=True!
    async def _forbid_live(*_a, **_kw):
        raise AssertionError("Runtime Skulytics API must NEVER be called for uncached SKS / luxury guard")

    monkeypatch.setattr(uc7, "fetch_skulytics_sku_and_cache", _forbid_live)
    sks_req = uc7.Uc7TurnRequest(
        session_id="sess_sks_guard",
        message="Find Signature Kitchen Suite SKS pro range equivalent",
        allow_live_skulytics=True,
        stream=False,
    )
    sks_resp = asyncio.run(uc7.uc7_turn(sks_req, _DummyRequest("application/json"), _user={}))
    sks_payload = sks_resp.body if isinstance(sks_resp.body, dict) else json.loads(sks_resp.body.decode("utf-8"))
    assert sks_payload["fast_path"] is True
    assert "Zero Runtime API calls" in sks_payload["reply"]
    assert "[UC7-SPA]" in sks_payload["reply"]
    comps = [
        c
        for m in sks_payload["a2ui_messages"]
        if isinstance(m, dict) and isinstance(m.get("updateComponents"), dict)
        for c in (m["updateComponents"].get("components") or [])
    ]
    assert any(c.get("component") == "ComplianceCallout" for c in comps)
    assert any(c.get("component") == "Button" and ((c.get("action") or {}).get("event") or {}).get("name") == "submit_bsr_request" for c in comps)
    assert len(uc7.LG_CUSTOM_COMPONENT_NAMES) == 17
    assert len(uc7.ALL_COMPONENT_NAMES) == 35


def test_luxury_rfp_ve_flagship_sorting_tier_matching_and_spa_discount(tmp_path):
    uc7 = _load_uc7_module()
    sync_mod = _load_sync_module()
    db_path = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(db_path)

    conn = sqlite3.connect(str(db_path))
    # Luxury competitor entries: a cheap warming drawer + unpriced oven + priced flagship double wall oven / fridge
    conn.execute(
        "INSERT OR REPLACE INTO competitor_refs (sku, brand_name, name, category, subcategory, detail_category, width_in, msrp_usd, synced_at) "
        "VALUES ('WD30WC', 'Thermador', '30 in. Warming Drawer', 'Cooking', 'Warming Drawers', 'Warming Drawers', 30.0, 1299.0, '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO competitor_refs (sku, brand_name, name, category, subcategory, detail_category, width_in, msrp_usd, synced_at) "
        "VALUES ('POD302LW', 'Thermador', 'Thermador Professional 30 in. Double Wall Oven', 'Cooking', 'Ovens', 'Double Wall Ovens', 29.75, 11399.0, '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO competitor_refs (sku, brand_name, name, category, subcategory, detail_category, width_in, msrp_usd, synced_at) "
        "VALUES ('ESW6880', 'Miele', 'Miele 30 in. Gourmet Warming Drawer', 'Cooking', 'Ovens', 'Ovens', 29.5, NULL, '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO competitor_refs (sku, brand_name, name, category, subcategory, detail_category, width_in, msrp_usd, synced_at) "
        "VALUES ('H6580BP', 'Miele', 'Miele 30 in. Convection Single Wall Oven', 'Cooking', 'Ovens', 'Single Wall Ovens', 29.8, 5999.0, '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO competitor_refs (sku, brand_name, name, category, subcategory, detail_category, width_in, msrp_usd, synced_at) "
        "VALUES ('DET3650CIIDR', 'Sub-Zero', 'Sub-Zero 36 in. Built-In French Door Refrigerator', 'Refrigeration', 'Refrigerators', 'Built-In Refrigerators', 36.0, 12435.0, '2026-12-14T00:00:00Z')"
    )
    # LG STUDIO/SIGNATURE candidates in Cooking + Refrigeration
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, brand_tier, item_role, name, status, category, subcategory, width_in, msrp_usd, effective_price_usd, energy_star, ada_compliant, synced_at) "
        "VALUES ('WSES4728F', 'LG Studio', 'STUDIO', 'APPLIANCE', 'LG Studio Wall Oven', 'Active', 'Cooking', 'Ovens', 29.75, 3599.0, 3599.0, 0, 0, '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, brand_tier, item_role, name, status, category, subcategory, width_in, msrp_usd, effective_price_usd, energy_star, ada_compliant, synced_at) "
        "VALUES ('LUPXC2386N', 'LG Signature', 'SIGNATURE', 'APPLIANCE', 'LG Signature 36 in. French Door Fridge', 'Active', 'Refrigeration', 'Refrigerators', 35.75, 7499.0, 7499.0, 1, 0, '2026-12-14T00:00:00Z')"
    )
    conn.commit()
    conn.close()

    repo = uc7.CatalogRepository(db_path)
    # 1. Luxury flagship sorting puts priced flagship POD302LW ahead of warming drawer, and H6580BP ahead of NULL-MSRP Miele
    th_hits = repo.get_competitor_by_brand("Thermador", limit=3)
    assert th_hits[0]["sku"] == "POD302LW"
    mi_hits = repo.get_competitor_by_brand("Miele", limit=3)
    assert mi_hits[0]["sku"] == "H6580BP"

    # 2. resolve_rfp_lines matches STUDIO / SIGNATURE instead of locking to CORE
    rfp_state = uc7.resolve_rfp_lines(
        [{"kind": "brand", "brand": "Thermador"}, {"kind": "brand", "brand": "Sub-Zero"}],
        units=40,
        repo=repo,
    )
    matched_tiers = {r["lgProduct"]["brand_tier"] for r in rfp_state["rows"]}
    assert matched_tiers <= {"STUDIO", "SIGNATURE"}
    assert len(rfp_state["rows"]) == 2

    # 3. _build_rfp_ve_component enforces 0% auto discount + Sales Rep SPA verdict on STUDIO/SIGNATURE lines
    board, _ = uc7._build_rfp_ve_component(rfp_state, repo=repo)
    assert board["badge"] == "0% Auto · Sales Rep SPA"
    assert board["totals"]["discountRatePct"] == 0
    for row in board["rows"]:
        assert row["lgMatch"]["netPriceUsd"] == row["lgMatch"]["listPriceUsd"]
        assert any("0% Auto / Sales Rep SPA" in v["text"] for v in row["verdicts"])

    # 4. summary_counts returns enriched live catalog metadata without stale hardcoded numbers
    counts = repo.summary_counts()
    assert counts["lg_products"] >= 2
    assert counts["lg_active"] >= 2
    assert counts["competitor_refs"] >= 5
    assert counts["competitor_brands"] >= 3
    assert isinstance(counts["by_category"], dict)
    facets = repo.probe_facets(repo._connect(), {})
    concierge_json = json.dumps(uc7.build_concierge_surface(facets, counts=counts))
    assert "332" not in concierge_json and "195" not in concierge_json
    assert f'{counts["competitor_brands"]} Brands' in concierge_json
    oos_json = json.dumps(uc7.build_out_of_scope_surface("TV signage", facets, counts=counts))
    assert "139 SKUs" not in oos_json
    assert f'{counts["competitor_refs"]} SKUs' in oos_json


def test_parse_commentary_response_strips_glued_a2ui_patch_marker():
    uc7 = _load_uc7_module()
    glued = (
        "For senior living, I found one LG dishwasher matching your ADA cap; "
        "please verify clearance details on the official spec sheet for any gaps not shown in the entry.A2UI_PATCH---\n"
        '{"eyebrow":"Senior Living","title":"ADA Dishwasher","subtitle":"1 verified match"}'
    )
    prose, patch = uc7._parse_commentary_response(glued)
    assert "A2UI_PATCH" not in prose
    assert not prose.endswith("---")
    assert prose.endswith("in the entry.")
    assert isinstance(patch, dict)
    assert patch["subtitle"] == "1 verified match"

    partial_glued = "Concise B2B executive summary.A2UI_PATCH---"
    prose_only, no_patch = uc7._parse_commentary_response(partial_glued)
    assert prose_only == "Concise B2B executive summary."
    assert no_patch is None


def test_split_a2ui_messages_into_waves_emits_block_metadata_and_preserves_validity():
    uc7 = _load_uc7_module()
    msgs = [
        {"version": "1.0", "createSurface": {"surfaceId": uc7.DEFAULT_SURFACE_ID, "catalogId": uc7.LG_B2B_CATALOG_ID}},
        {"version": "1.0", "updateDataModel": {"surfaceId": uc7.DEFAULT_SURFACE_ID, "path": "/", "value": {"stage": "discover"}}},
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": uc7.DEFAULT_SURFACE_ID,
                "components": [
                    {"id": "root", "component": "Column", "children": ["hdr", "c1", "steps"]},
                    {"id": "hdr", "component": "SectionHeader", "title": "ADA Dishwashers"},
                    {"id": "c1", "component": "ProductCard", "title": "ADFD5448AT"},
                    {"id": "steps", "component": "Row", "children": ["s1"]},
                    {"id": "s1", "component": "Text", "text": "Compare"},
                ],
            },
        },
    ]
    waves = uc7._split_a2ui_messages_into_waves(msgs)
    assert len(waves) == 4  # setup + 3 root children
    assert waves[0][0] is None
    assert len(waves[0][1]) == 2  # createSurface + updateDataModel

    assert waves[1][0] == {"component": "SectionHeader", "id": "hdr", "blockIndex": 1, "totalBlocks": 3}
    assert waves[2][0] == {"component": "ProductCard", "id": "c1", "blockIndex": 2, "totalBlocks": 3}
    assert waves[3][0] == {"component": "Row", "id": "steps", "blockIndex": 3, "totalBlocks": 3}

    final_comps = waves[3][1][0]["updateComponents"]["components"]
    assert {c["id"] for c in final_comps} == {"root", "hdr", "c1", "steps", "s1"}



