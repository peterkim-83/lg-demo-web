import asyncio
import importlib
import json
import sqlite3
import subprocess
import sys
import types
from pathlib import Path

import pytest


def _install_stubs():
    """Minimal FastAPI / Firebase / fetchdoc stubs matching test_uc7_a2ui.py."""
    repo_root = Path(__file__).resolve().parent.parent
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))
    import tests.test_uc7_a2ui as base_tests
    base_tests._install_stubs()
    import fastapi
    if not hasattr(fastapi.APIRouter, "patch"):
        fastapi.APIRouter.patch = lambda self, _path: (lambda fn: fn)


def _load_modules():
    _install_stubs()
    uc7_a2ui = importlib.reload(importlib.import_module("server.uc7_a2ui"))
    partner_db = importlib.reload(importlib.import_module("server.uc7_partner.partner_db"))
    importlib.reload(importlib.import_module("server.uc7_partner.catalog_adapter"))
    pricing_provider = importlib.reload(importlib.import_module("server.uc7_partner.pricing_provider"))
    submittal_audit = importlib.reload(importlib.import_module("server.uc7_partner.submittal_audit"))
    collab_service = importlib.reload(importlib.import_module("server.uc7_partner.collab_service"))
    partner_router = importlib.reload(importlib.import_module("server.uc7_partner.partner_router"))
    return uc7_a2ui, partner_db, pricing_provider, submittal_audit, collab_service, partner_router


class _DummyReq:
    def __init__(self, headers=None, query_params=None):
        self.headers = headers or {}
        self.query_params = query_params or {}


def _setup_env(tmp_path, monkeypatch, enable_sim=False):
    uc7_a2ui, partner_db, pricing_provider, submittal_audit, collab_service, partner_router = _load_modules()
    sync_mod = importlib.import_module("scripts.sync_skulytics_sqlite")
    sk_db = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(sk_db)
    partner_db_path = tmp_path / "partner_ops.db"
    cfg_path = tmp_path / "uc7.json"
    cfg_path.write_text(
        json.dumps(
            {
                "sqlitePath": str(sk_db),
                "partnerSqlitePath": str(partner_db_path),
                "serviceApiKey": "sf-service-secret-xyz",
                "streamTokenSecret": "stream-secret-abc",
                "demoPartnerEmails": ["demo@lge.com"],
                "demoAdminEmails": ["admin@lge.com"],
                "enableDemoBsrSimulator": enable_sim,
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("UC7_A2UI_CONFIG_PATH", str(cfg_path))
    return uc7_a2ui, partner_db, pricing_provider, submittal_audit, collab_service, partner_router, sk_db, partner_db_path


def test_partner_db_wal_seeding_and_skulytics_isolation(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, _, _, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)
    repo = uc7_a2ui.CatalogRepository(sk_db)

    sk_conn = sqlite3.connect(str(sk_db))
    before_lg = sk_conn.execute("SELECT COUNT(*) FROM lg_products").fetchone()[0]
    sk_conn.close()

    summary = partner_db.seed_demo_data(
        partner_db_path,
        repo,
        pricing_provider.ReferenceBandPricingProvider(),
        pricing_provider.build_mandatory_accessories,
        force_reset=True,
    )
    assert summary["seeded"] is True
    assert summary["accounts"] == 3
    assert summary["projects"] == 9
    assert summary["requests"] == 6

    conn = partner_db.connect_partner_db(partner_db_path)
    try:
        mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        timeout = conn.execute("PRAGMA busy_timeout;").fetchone()[0]
        assert str(mode).lower() == "wal"
        assert int(timeout) == 5000

        rev_cols = {r[1] for r in conn.execute("PRAGMA table_info(project_quote_revisions)").fetchall()}
        req_cols = {r[1] for r in conn.execute("PRAGMA table_info(bsr_collab_requests)").fetchall()}
        assert "frozen_at" in rev_cols
        assert "create_idempotency_key" in req_cols
        assert "confirm_idempotency_key" in req_cols
        assert "idempotency_key" not in req_cols
    finally:
        conn.close()

    sk_conn = sqlite3.connect(str(sk_db))
    after_lg = sk_conn.execute("SELECT COUNT(*) FROM lg_products").fetchone()[0]
    sk_conn.close()
    assert after_lg == before_lg


def test_authoritative_partner_resolution_and_persona_allowlist(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, _, _, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)
    cfg = uc7_a2ui.load_uc7_config()
    repo = uc7_a2ui.CatalogRepository(sk_db)

    # Allowlisted demo email can switch persona
    acct_dist, can_switch, personas = partner_db.resolve_partner_account(
        partner_db_path,
        repo,
        pricing_provider.ReferenceBandPricingProvider(),
        pricing_provider.build_mandatory_accessories,
        {"auth_type": "firebase", "uid": "u_demo", "email": "demo@lge.com"},
        cfg,
        demo_persona_key="contract_dist",
    )
    assert can_switch is True
    assert len(personas) == 3
    assert acct_dist["partner_type"] == "Contract Distributor"
    assert acct_dist["resale_cert_verified"] == 1

    # Non-allowlisted regular buyer cannot spoof demo_persona_key or resale_cert_verified
    acct_reg, can_switch_reg, personas_reg = partner_db.resolve_partner_account(
        partner_db_path,
        repo,
        pricing_provider.ReferenceBandPricingProvider(),
        pricing_provider.build_mandatory_accessories,
        {"auth_type": "firebase", "uid": "u_outside_99", "email": "outside@builder.com"},
        cfg,
        demo_persona_key="contract_dist",
    )
    assert can_switch_reg is False
    assert personas_reg == []
    assert acct_reg["owner_uid"] == "u_outside_99"
    assert acct_reg["resale_cert_verified"] == 0
    assert acct_reg["demo_persona_key"] is None


def test_promote_regrounds_from_skulytics_and_ignores_client_prices(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, _, collab_service, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)
    cfg = uc7_a2ui.load_uc7_config()
    repo = uc7_a2ui.CatalogRepository(sk_db)
    real_fridge = repo.get_lg_by_sku("LRFLC2716S")
    assert real_fridge is not None
    expected_msrp = float(real_fridge.get("effective_price_usd") or real_fridge.get("msrp_usd"))

    acct, _, _ = partner_db.resolve_partner_account(
        partner_db_path,
        repo,
        pricing_provider.ReferenceBandPricingProvider(),
        pricing_provider.build_mandatory_accessories,
        {"auth_type": "firebase", "uid": "u_demo", "email": "demo@lge.com"},
        cfg,
        demo_persona_key="contract_dist",
    )
    svc = collab_service.PartnerCollabService(partner_db_path, repo)

    # Client sends fake price ($1.00) and fake tax/discount; server MUST ignore and re-ground from skulytics.db
    promoted = svc.create_or_promote_project(
        acct,
        {
            "project_name": "Promoted Austin Suite",
            "jobsite_zip": "78702",
            "delivery_tier": "white_glove",
            "selected_skus": [{"sku": "LRFLC2716S", "qty": 10, "unit_msrp_usd": 1.0}],
            "reference_total_usd": 10.0,
            "tax_usd": 9999.0,
        },
        actor_id="demo@lge.com",
        is_promote=True,
    )
    rev = promoted["active_revision"]
    assert rev["line_items"][0]["unit_msrp_usd"] == round(expected_msrp, 2)
    assert rev["tax_usd"] == 0.0  # contract_dist has resale_cert_verified=1
    assert rev["reference_total_usd"] > 10000.0
    assert rev["accessories"][0]["unit_price_usd"] is None
    assert "$0 / TBD" in rev["accessories"][0]["price_label"]
    assert rev["accessories"][0]["bsr_verification_required"] is True


def test_immutable_revision_idempotency_confirm_reconcile_and_expiry(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, _, collab_service, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)
    cfg = uc7_a2ui.load_uc7_config()
    repo = uc7_a2ui.CatalogRepository(sk_db)
    acct, _, _ = partner_db.resolve_partner_account(
        partner_db_path,
        repo,
        pricing_provider.ReferenceBandPricingProvider(),
        pricing_provider.build_mandatory_accessories,
        {"auth_type": "firebase", "uid": "u_demo", "email": "demo@lge.com"},
        cfg,
        demo_persona_key="builder_vp",
    )
    svc = collab_service.PartnerCollabService(partner_db_path, repo)

    proj = svc.create_or_promote_project(
        acct,
        {
            "project_name": "Oakwood Tower",
            "jobsite_zip": "75201",
            "selected_skus": [{"sku": "LDT5678SS", "qty": 20}],
            "delivery_tier": "standard",
        },
        actor_id="demo@lge.com",
    )
    rev1_id = proj["active_revision"]["quote_revision_id"]
    orig_line_items = json.dumps(proj["active_revision"]["line_items"])

    # Create request freezes rev1 and is idempotent on create_idempotency_key
    req1 = svc.create_collab_request(
        acct,
        {
            "project_id": proj["project_id"],
            "quote_revision_id": rev1_id,
            "request_type": "EOL",
            "summary": "Check EOL substitute & Price Lock",
            "create_idempotency_key": "create-idem-001",
        },
        actor_id="demo@lge.com",
    )
    assert req1["subject"].startswith(f"[{req1['request_id']}][UC7-EOL]")
    assert req1["sync_status"] == "PENDING_SF"
    assert req1["idempotent_replay"] is False

    req1_replay = svc.create_collab_request(
        acct,
        {
            "project_id": proj["project_id"],
            "quote_revision_id": rev1_id,
            "request_type": "EOL",
            "summary": "Duplicate click",
            "create_idempotency_key": "create-idem-001",
        },
        actor_id="demo@lge.com",
    )
    assert req1_replay["request_id"] == req1["request_id"]
    assert req1_replay["idempotent_replay"] is True

    # Confirm with EOL substitute SKU preserves frozen line_items_json and sets sync_status = RECONCILE_NEEDED
    conf = svc.confirm_collab_request(
        req1["request_id"],
        {
            "decision": "CONFIRMED",
            "confirm_idempotency_key": "conf-idem-001",
            "quote_revision_id": rev1_id,
            "confirmed_total_usd": 19500.0,
            "price_lock_expires_at": "2020-01-01",  # intentionally expired to test read-time derivation
            "confirmed_delivery_eta": "2027-02-15",
            "eol_substitute_sku": "LDP6810SS",
            "replaced_sku": "LDT5678SS",
            "bsr_comment": "Substituted with quiet active model LDP6810SS.",
        },
        actor_id="marcus.vance@lge-b2b.example.com",
    )
    assert conf["status"] == "CONFIRMED"
    assert conf["sync_status"] == "RECONCILE_NEEDED"
    assert conf["bsr_response"]["eol_substitution"]["substitute_sku"] == "LDP6810SS"
    assert conf["bsr_response"]["immutable_line_items_preserved"] is True

    # Idempotent replay on confirm
    conf_replay = svc.confirm_collab_request(
        req1["request_id"],
        {"confirm_idempotency_key": "conf-idem-001", "quote_revision_id": rev1_id},
        actor_id="marcus.vance@lge-b2b.example.com",
    )
    assert conf_replay["idempotent_replay"] is True

    # Mismatched quote_revision_id must raise 409 Conflict without mutating frozen revision
    with pytest.raises(collab_service.PartnerServiceError) as exc_mismatch:
        svc.confirm_collab_request(
            req1["request_id"],
            {"quote_revision_id": "REV-WRONG-999", "confirmed_total_usd": 100.0},
            actor_id="marcus.vance@lge-b2b.example.com",
        )
    assert exc_mismatch.value.status_code == 409

    # Partner account requests include newly created & confirmed request
    reqs_before = svc.list_requests(acct, project_id=proj["project_id"])
    assert any(r["request_id"] == req1["request_id"] and r["sync_status"] == "RECONCILE_NEEDED" for r in reqs_before)

    # Link SF transitions sync_status to SYNCED
    linked = svc.link_salesforce_ids(
        req1["request_id"],
        {"sf_opportunity_id": "006NEWOPP001", "sf_request_id": "00TNEWTASK001"},
        actor_id="salesforce",
    )
    assert linked["sync_status"] == "SYNCED"
    assert req1["project_name"] == proj["project_name"]
    assert float(req1["reference_total_usd"]) > 0

    # Frozen rev1 line_items remain immutable, and read-time derivation detects PRICE_LOCK_EXPIRED
    detail = svc.get_project_detail(acct, proj["project_id"])
    assert json.dumps(detail["active_revision"]["line_items"]) == orig_line_items
    assert detail["active_revision"]["is_frozen"] is True
    assert detail["active_revision"]["effective_pricing_status"] == "PRICE_LOCK_EXPIRED"
    assert detail["effective_status"] == "PRICE_LOCK_EXPIRED"

    # Creating a new revision produces rev 2 without mutating rev 1
    rev2 = svc.create_revision(
        acct,
        proj["project_id"],
        {"line_items": [{"sku": "LDP6810SS", "qty": 20}], "delivery_tier": "white_glove"},
        actor_id="demo@lge.com",
    )
    assert rev2["revision_no"] == 2
    assert rev2["is_frozen"] is False


def test_submittal_audit_and_strict_eol_width_rule(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, _, collab_service, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)
    repo = uc7_a2ui.CatalogRepository(sk_db)
    svc = collab_service.PartnerCollabService(partner_db_path, repo)

    target_fridge = repo.get_lg_by_sku("LRBWS2404S")
    assert target_fridge is not None
    eol = svc.find_eol_substitutes({"sku": "LRBWS2404S"})
    assert eol["constraints"]["max_width_in"] == float(target_fridge["width_in"])
    for cand in eol["candidates"]:
        assert float(cand["width_in"]) <= float(target_fridge["width_in"])
    assert all(c["sku"] != "LRFLC2716S" for c in eol["candidates"])

    eol_wide = svc.find_eol_substitutes({"sku": "LRFLC2716S"})
    assert len(eol_wide["candidates"]) >= 1
    assert all(float(c["width_in"]) <= float(eol_wide["constraints"]["max_width_in"]) for c in eol_wide["candidates"])

    # Submittal audit checks real catalog records and flags missing BABA/208V as Missing -> BSR Verification Required
    acct, _, _ = partner_db.resolve_partner_account(
        partner_db_path,
        repo,
        pricing_provider.ReferenceBandPricingProvider(),
        pricing_provider.build_mandatory_accessories,
        {"auth_type": "salesforce_service_key", "caller": "sf"},
        uc7_a2ui.load_uc7_config(),
        demo_persona_key="builder_vp",
    )
    audit = svc.get_submittal_audit(acct, "PRJ-DEMO-BLD-DRAFT", is_bsr_caller=True)
    assert audit["total_checks"] > 0
    assert audit["missing_count"] > 0
    assert audit["recommended_tech_request_payload"]["request_type"] == "TECH"


def test_partner_router_authn_authz_boundaries_and_workspace_ctx(tmp_path, monkeypatch):
    uc7_a2ui, _, _, _, _, partner_router, _, _ = _setup_env(tmp_path, monkeypatch, enable_sim=False)
    HTTPException = sys.modules["fastapi"].HTTPException

    # 1. Stream token uc7sf.* must be rejected (403) on /uc7/partner/*
    cfg = uc7_a2ui.load_uc7_config()
    st = uc7_a2ui.mint_uc7_stream_token(cfg, "sfuser", "00DORG")
    with pytest.raises(HTTPException) as exc_st:
        partner_router.verify_partner_caller(_DummyReq(headers={"Authorization": f"Bearer {st['token']}"}))
    assert exc_st.value.status_code == 403

    # 2. Normal Firebase buyer must be rejected (403) on /confirm when simulator is off
    monkeypatch.setattr(uc7_a2ui, "verify_uc3_liam_user", lambda tok: {"auth_type": "firebase", "uid": "u1", "email": "buyer@co.com"})
    with pytest.raises(HTTPException) as exc_confirm:
        asyncio.run(
            partner_router.partner_confirm_request(
                "REQ-2026-1001",
                {"quote_revision_id": "REV-PRJ-DEMO-BLD-PENDING-1"},
                _DummyReq(),
                _caller={"auth_type": "firebase", "uid": "u1", "email": "buyer@co.com"},
            )
        )
    assert exc_confirm.value.status_code == 403

    # 3. X-UC7-Service-Key caller succeeds on /confirm and /link-sf
    resp_conf = asyncio.run(
        partner_router.partner_confirm_request(
            "REQ-2026-1001",
            {
                "decision": "COUNTER_OFFERED",
                "quote_revision_id": "REV-PRJ-DEMO-BLD-PENDING-1",
                "confirmed_total_usd": 175000.0,
                "bsr_comment": "Counter-offer valid through Q1.",
            },
            _DummyReq(headers={"X-UC7-Service-Key": "sf-service-secret-xyz"}),
            _caller={"auth_type": "salesforce_service_key", "caller": "marcus.vance"},
        )
    )
    assert resp_conf.status_code == 200
    assert resp_conf.body["status"] == "COUNTER_OFFERED"
    assert resp_conf.body["sync_status"] == "RECONCILE_NEEDED"

    # 4. Workspace context sanitization strips pricing/tax overrides
    sanitized = uc7_a2ui._sanitize_workspace_context(
        {"active_tab": "submittals", "active_project_id": "PRJ-1", "tax_usd": 0, "discount": 99}
    )
    assert sanitized == {"active_tab": "submittals", "active_project_id": "PRJ-1"}

    # 5. Demo Admin BSR Simulator succeeds ONLY when enableDemoBsrSimulator=True AND email in demoAdminEmails
    _setup_env(tmp_path, monkeypatch, enable_sim=True)
    with pytest.raises(HTTPException) as exc_non_admin:
        asyncio.run(
            partner_router.partner_confirm_request(
                "REQ-2026-2001",
                {"quote_revision_id": "REV-PRJ-DEMO-PM-PENDING-1"},
                _DummyReq(),
                _caller={"auth_type": "firebase", "uid": "u_buyer", "email": "buyer@co.com"},
            )
        )
    assert exc_non_admin.value.status_code == 403

    resp_sim = asyncio.run(
        partner_router.partner_confirm_request(
            "REQ-2026-2001",
            {
                "decision": "CONFIRMED",
                "quote_revision_id": "REV-PRJ-DEMO-PM-PENDING-1",
                "confirmed_total_usd": 45000.0,
                "price_lock_expires_at": "2027-06-01",
                "bsr_comment": "Demo Admin simulator confirmation.",
            },
            _DummyReq(),
            _caller={"auth_type": "firebase", "uid": "u_admin", "email": "admin@lge.com"},
        )
    )
    assert resp_sim.status_code == 200
    assert resp_sim.body["status"] == "CONFIRMED"

    # 6. Regular Firebase buyer must ALSO be rejected (403) on /link-sf
    with pytest.raises(HTTPException) as exc_link:
        asyncio.run(
            partner_router.partner_link_sf(
                "REQ-2026-1001",
                {"sf_opportunity_id": "006OPP", "sf_request_id": "00TTASK"},
                _DummyReq(),
                _caller={"auth_type": "firebase", "uid": "u_admin", "email": "admin@lge.com"},
            )
        )
    assert exc_link.value.status_code == 403


def test_oci_import_resilience_eol_wider_exclusion_and_2stage_domain_gate(tmp_path, monkeypatch):
    uc7_a2ui, _, _, _, collab_service, partner_router, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)

    # 1. Verify _a2ui_module and _mount_partner_router resolve cleanly without ModuleNotFoundError
    resolved_mod = partner_router._a2ui_module()
    assert resolved_mod is uc7_a2ui
    uc7_a2ui._mount_partner_router()

    # 2. Insert a synthetic +0.5in wider refrigerator into skulytics.db and verify EOL search strictly excludes it
    conn = sqlite3.connect(str(sk_db))
    try:
        conn.execute(
            """
            INSERT INTO lg_products (
                sku, brand_name, name, status, category, width_in, depth_in, height_in,
                msrp_usd, effective_price_usd, synced_at
            ) VALUES (?, 'LG', ?, 'Active', 'Refrigeration', ?, 30.0, 70.0, 1999.0, 1999.0, '2026-12-14T00:00:00Z')
            """,
            ("LRBWS2499W", "Too-Wide 24.13in Fridge", 24.13),
        )
        conn.commit()
    finally:
        conn.close()

    repo = uc7_a2ui.CatalogRepository(sk_db)
    svc = collab_service.PartnerCollabService(partner_db_path, repo)
    eol = svc.find_eol_substitutes({"sku": "LRBWS2404S"})
    assert all(c["sku"] != "LRBWS2499W" for c in eol["candidates"])

    # 3. Verify 2-stage domain gate routes Submittals / BSR Requests workspace_context to COLLAB_REQUEST & validates A2UI v1.0
    gate_sub, sub_intent = uc7_a2ui._resolve_workspace_domain_gate(
        {"active_tab": "submittals", "active_project_id": "PRJ-1"},
        "Check readiness for these models",
        {},
        "DISCOVER",
    )
    assert (gate_sub, sub_intent) == ("COLLAB_REQUEST", "submittal")

    gate_adv, _ = uc7_a2ui._resolve_workspace_domain_gate(
        {"active_tab": "bsr_requests", "active_project_id": "PRJ-1"},
        "Explain NYC LL154 electrical requirements",
        {},
        "ADVISORY",
    )
    assert gate_adv == "ADVISORY"

    assert "SubmittalReadinessBoard" in uc7_a2ui.LG_CUSTOM_COMPONENT_NAMES
    assert "BsrCollabRequestComposer" in uc7_a2ui.LG_CUSTOM_COMPONENT_NAMES
    assert len(uc7_a2ui.LG_CUSTOM_COMPONENT_NAMES) == 17

    items, _ = repo.search_lg_products({}, limit=3)
    sub_msgs = uc7_a2ui.build_submittal_readiness_surface(items, {"active_project_id": "PRJ-1"})
    ok_sub, err_sub = uc7_a2ui.validate_a2ui_v1_messages(sub_msgs)
    assert ok_sub, err_sub

    comp_msgs = uc7_a2ui.build_bsr_collab_composer_surface(items, {"active_project_id": "PRJ-1", "quote_revision_id": "REV-1"}, "Need COI and Price Lock")
    ok_comp, err_comp = uc7_a2ui.validate_a2ui_v1_messages(comp_msgs)
    assert ok_comp, err_comp


def test_partner_db_four_worker_concurrent_boot(tmp_path):
    """Simulate Gunicorn 4-worker simultaneous cold startup hitting a brand-new partner_ops.db."""
    repo_root = Path(__file__).resolve().parent.parent
    sync_mod = importlib.import_module("scripts.sync_skulytics_sqlite")
    sk_db = tmp_path / "skulytics.db"
    sync_mod.seed_builtin_db(sk_db)
    partner_db_path = tmp_path / "partner_ops.db"

    worker_script = f"""
import sys
sys.path.insert(0, {str(repo_root)!r})
import tests.test_uc7_a2ui as base_tests
base_tests._install_stubs()
import server.uc7_a2ui as uc7_a2ui
from server.uc7_partner import partner_db, pricing_provider

repo = uc7_a2ui.CatalogRepository({str(sk_db)!r})
partner_db.init_partner_db({str(partner_db_path)!r})
res = partner_db.seed_demo_data(
    {str(partner_db_path)!r},
    repo,
    pricing_provider.ReferenceBandPricingProvider(),
    pricing_provider.build_mandatory_accessories,
    force_reset=False,
)
assert res["accounts"] == 3, res
"""
    procs = [
        subprocess.Popen(
            [sys.executable, "-c", worker_script],
            cwd=str(repo_root),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        for _ in range(4)
    ]

    outputs = [p.communicate(timeout=30) for p in procs]
    for idx, (proc, (out, err)) in enumerate(zip(procs, outputs)):
        assert proc.returncode == 0, f"Worker {idx} failed rc={proc.returncode}\nstdout={out}\nstderr={err}"

    conn = sqlite3.connect(str(partner_db_path))
    try:
        counts = {
            tbl: conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
            for tbl in ("partner_accounts", "partner_projects", "project_quote_revisions", "bsr_collab_requests")
        }
    finally:
        conn.close()

    assert counts == {
        "partner_accounts": 3,
        "partner_projects": 9,
        "project_quote_revisions": 9,
        "bsr_collab_requests": 6,
    }


def test_firebase_liam_config_caller_extracts_jwt_claims(tmp_path, monkeypatch):
    """Ensure liam_calls config return shape extracts JWT uid/email without falling back to Partner anon."""
    import base64

    uc7_a2ui, _, _, _, _, partner_router, _, _ = _setup_env(tmp_path, monkeypatch, enable_sim=True)

    def _b64u(obj):
        raw = json.dumps(obj).encode("utf-8")
        return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

    jwt_tok = f"{_b64u({'alg': 'RS256'})}.{_b64u({'user_id': 'fb-uid-1', 'sub': 'fb-uid-1', 'email': 'demo@lge.com', 'name': 'Peter'})}.sig"
    monkeypatch.setattr(
        uc7_a2ui,
        "verify_uc3_liam_user",
        lambda _tok: {"allowedEmails": ["demo@lge.com"], "callKey": "secret-call-key"},
    )
    # Also ensure allowlisted admin email matches demo@lge.com for simulator check
    cfg_path = Path(tmp_path) / "uc7.json"
    cfg_data = json.loads(cfg_path.read_text(encoding="utf-8"))
    cfg_data["demoAdminEmails"] = ["demo@lge.com"]
    cfg_path.write_text(json.dumps(cfg_data), encoding="utf-8")

    caller = partner_router.verify_partner_caller(_DummyReq(headers={"Authorization": f"Bearer {jwt_tok}"}))
    assert caller == {"auth_type": "firebase", "uid": "fb-uid-1", "email": "demo@lge.com", "name": "Peter"}
    assert "callKey" not in caller

    me_resp = asyncio.run(partner_router.partner_me(_DummyReq(), _caller=caller))
    assert me_resp.status_code == 200
    assert me_resp.body["demoPersonaSwitchAllowed"] is True
    assert me_resp.body["demoBsrSimulatorEnabled"] is True
    assert len(me_resp.body["availablePersonas"]) == 3
    assert me_resp.body["partnerAccount"]["company_name"] == "Summit Ridge Multifamily LLC"

    # Salesforce service key callers never receive the Web-only Demo Rep Simulator toggle
    sf_caller = {"auth_type": "salesforce_service_key", "uid": "sf-service", "email": "sf-proxy@lge.com"}
    sf_me_resp = asyncio.run(partner_router.partner_me(_DummyReq(), _caller=sf_caller))
    assert sf_me_resp.status_code == 200
    assert sf_me_resp.body["demoPersonaSwitchAllowed"] is True
    assert sf_me_resp.body["demoBsrSimulatorEnabled"] is False


def test_non_pricing_confirm_preserves_unlocked_and_locked_pricing(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, _, collab_service, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)
    repo = uc7_a2ui.CatalogRepository(sk_db)
    svc = collab_service.PartnerCollabService(partner_db_path, repo)
    cfg = uc7_a2ui.load_uc7_config()
    acct, _, _ = partner_db.resolve_partner_account(
        partner_db_path,
        repo,
        pricing_provider.ReferenceBandPricingProvider(),
        pricing_provider.build_mandatory_accessories,
        {"auth_type": "firebase", "uid": "u-non-price", "email": "buyer@co.com"},
        cfg,
        demo_persona_key="builder_vp",
    )

    # 1. Unlocked DRAFT project + TECH request confirmed without confirmed_total_usd must NOT price-lock
    proj = svc.create_or_promote_project(
        acct,
        {"project_name": "Austin 208V Derating Check", "line_items": [{"sku": "LRFLC2716S", "qty": 10}]},
        actor_id="buyer@co.com",
    )
    tech_req = svc.create_collab_request(
        acct,
        {
            "project_id": proj["project_id"],
            "quote_revision_id": proj["active_revision_id"],
            "request_type": "TECH",
            "summary": "Verify 208V derating clearance",
        },
        actor_id="buyer@co.com",
    )
    tech_conf = svc.confirm_collab_request(
        tech_req["request_id"],
        {"decision": "CONFIRMED", "bsr_comment": "208V sign-off approved"},
        actor_id="rep@lge.com",
    )
    assert tech_conf["status"] == "CONFIRMED"
    assert tech_conf["bsr_response"]["confirmed_total_usd"] is None
    assert tech_conf["bsr_response"]["pricing_locked"] is False

    after_tech = svc.get_project_detail(acct, proj["project_id"])
    assert after_tech["active_revision"]["confirmed_total_usd"] is None
    assert after_tech["active_revision"]["price_lock_expires_at"] is None
    assert after_tech["active_revision"]["pricing_status"] == "REFERENCE_ESTIMATE"
    assert after_tech["active_revision"]["is_frozen"] is True
    assert after_tech["status"] != "BSR_CONFIRMED"

    # Also test DISP without confirmed_total_usd on unlocked revision
    disp_req = svc.create_collab_request(
        acct,
        {
            "project_id": proj["project_id"],
            "quote_revision_id": proj["active_revision_id"],
            "request_type": "DISP",
            "summary": "Model suite display slot request",
        },
        actor_id="buyer@co.com",
    )
    disp_conf = svc.confirm_collab_request(
        disp_req["request_id"],
        {"decision": "CONFIRMED", "bsr_comment": "Display unit schedule approved"},
        actor_id="rep@lge.com",
    )
    assert disp_conf["bsr_response"]["confirmed_total_usd"] is None
    after_disp = svc.get_project_detail(acct, proj["project_id"])
    assert after_disp["active_revision"]["confirmed_total_usd"] is None
    assert after_disp["active_revision"]["pricing_status"] == "REFERENCE_ESTIMATE"

    # 2. Already BSR_CONFIRMED project + COI request confirmed without confirmed_total_usd must preserve existing lock
    spa_req = svc.create_collab_request(
        acct,
        {
            "project_id": proj["project_id"],
            "quote_revision_id": proj["active_revision_id"],
            "request_type": "SPA",
            "summary": "15% builder tier lock",
        },
        actor_id="buyer@co.com",
    )
    svc.confirm_collab_request(
        spa_req["request_id"],
        {
            "decision": "CONFIRMED",
            "confirmed_total_usd": 25500.0,
            "price_lock_expires_at": "2027-08-31",
            "bsr_comment": "SPA locked",
        },
        actor_id="rep@lge.com",
    )
    coi_req = svc.create_collab_request(
        acct,
        {
            "project_id": proj["project_id"],
            "quote_revision_id": proj["active_revision_id"],
            "request_type": "COI",
            "summary": "Dock COI verification",
        },
        actor_id="buyer@co.com",
    )
    coi_conf = svc.confirm_collab_request(
        coi_req["request_id"],
        {"decision": "CONFIRMED", "bsr_comment": "COI certificate accepted"},
        actor_id="rep@lge.com",
    )
    assert coi_conf["bsr_response"]["confirmed_total_usd"] == 25500.0
    assert coi_conf["bsr_response"]["price_lock_expires_at"] == "2027-08-31"
    after_coi = svc.get_project_detail(acct, proj["project_id"])
    assert after_coi["active_revision"]["confirmed_total_usd"] == 25500.0
    assert after_coi["active_revision"]["price_lock_expires_at"] == "2027-08-31"
    assert after_coi["active_revision"]["pricing_status"] == "BSR_CONFIRMED"


def test_persona_scoped_partner_requests_and_me_portal_role(tmp_path, monkeypatch):
    _, _, _, _, _, partner_router, _, _ = _setup_env(tmp_path, monkeypatch, enable_sim=True)
    service_caller = {"auth_type": "salesforce_service_key", "caller": "rep@lge.com"}

    me_resp = asyncio.run(
        partner_router.partner_me(_DummyReq(query_params={"persona": "contract_dist"}), _caller=service_caller)
    )
    assert me_resp.status_code == 200
    assert me_resp.body["portalRole"] == "buyer"
    assert me_resp.body["partnerAccount"]["demo_persona_key"] == "contract_dist"

    list_dist = asyncio.run(
        partner_router.partner_list_requests(
            _DummyReq(query_params={"persona": "contract_dist"}),
            _caller=service_caller,
        )
    )
    assert list_dist.status_code == 200
    assert len(list_dist.body["requests"]) >= 2
    assert all(r["company_name"] == "Pacific Crest Contract Supply" for r in list_dist.body["requests"])


def test_wave_a_zero_hit_migration_bugs_and_isolation(tmp_path, monkeypatch):
    uc7_a2ui, _, _, _, collab_service, _, sk_db, _ = _setup_env(tmp_path, monkeypatch)
    sync_mod = importlib.import_module("scripts.sync_skulytics_sqlite")

    # Inject: (a) ADA in spec only, (b) marketing fluff in certifications_json,
    # (c) legacy recommended_packages sku_list shape, (d) 1 accessory row + 1 STUDIO row
    conn = sqlite3.connect(str(sk_db))
    conn.execute("UPDATE lg_products SET ada_compliant = 0 WHERE sku = 'LSEL6335F'")
    conn.execute("DELETE FROM lg_product_specs WHERE sku = 'LSEL6335F' AND spec = 'ADA Compliant'")
    conn.execute("INSERT INTO lg_product_specs (sku, section, spec, value) VALUES ('LSEL6335F', 'Convenience', 'ADA Compliant', 'Yes')")
    conn.execute(
        "UPDATE lg_product_details SET certifications_json = ? WHERE sku = 'LRFLC2716S'",
        (json.dumps([{"name": "ENERGY STAR Certified"}, {"name": "Sleek FlushFit design that elevates your kitchen aesthetic!"}]),),
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, name, status, category, subcategory, msrp_usd, effective_price_usd, synced_at) "
        "VALUES ('WDP6B', 'LG', '27 Inch Laundry Pedestal', 'Active', 'Washers & Dryers', 'Laundry Parts & Accessories', 379.0, 379.0, '2026-12-08T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, name, status, category, subcategory, msrp_usd, effective_price_usd, synced_at) "
        "VALUES ('LSCG307ST', 'LG Studio', 'LG STUDIO 30\" Gas Cooktop', 'Active', 'Cooking', 'Cooktops', 1799.0, 1799.0, '2026-12-08T00:00:00Z')"
    )
    conn.commit()
    conn.close()

    mig = sync_mod.migrate_local_catalog_zero_hit(sk_db)
    assert mig["api_hits_used"] == 0
    assert mig["ada_recovered"] >= 1
    assert mig["accessories_tagged"] >= 1

    repo = uc7_a2ui.CatalogRepository(sk_db)
    recovered = repo.get_lg_by_sku("LSEL6335F")
    assert recovered["ada_compliant"] == 1
    # Core default search isolates ACCESSORY and STUDIO
    all_core, _ = repo.search_lg_products({}, limit=40)
    core_skus = {p["sku"] for p in all_core}
    assert "WDP6B" not in core_skus
    assert "LSCG307ST" not in core_skus
    # Explicit brand_tiers exposes STUDIO
    studio_only, _ = repo.search_lg_products({"brand_tiers": ["STUDIO"]}, limit=10)
    assert any(p["sku"] == "LSCG307ST" for p in studio_only)

    # Certifications whitelist strips marketing fluff
    from server.uc7_partner.catalog_adapter import clean_certifications
    certs = clean_certifications(repo.get_lg_by_sku("LRFLC2716S"))
    cert_names = [c["name"] for c in certs]
    assert "ENERGY STAR Certified" in cert_names
    assert all("aesthetic" not in n.lower() for n in cert_names)

    # Fix L6488 recommended_packages key shape in LLM context payload
    enriched = uc7_a2ui.build_llm_product_context([repo.get_lg_by_sku("LRFLC2716S")])
    assert len(enriched[0]["recommended_packages"]) >= 1
    assert "skus" in enriched[0]["recommended_packages"][0]


def test_wave_a_frozen_fork_draft_mutation_and_fast_path(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, _, collab_service, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)
    repo = uc7_a2ui.CatalogRepository(sk_db)
    svc = collab_service.PartnerCollabService(partner_db_path, repo)
    acct, _, _ = partner_db.resolve_partner_account(
        partner_db_path, repo, pricing_provider.ReferenceBandPricingProvider(), pricing_provider.build_mandatory_accessories,
        {"auth_type": "salesforce_service_key", "caller": "sf"}, uc7_a2ui.load_uc7_config(), demo_persona_key="builder_vp",
    )

    # 1. Mutable draft mutation updates in place without creating rev 2
    draft_mut = svc.create_revision(
        acct,
        "PRJ-DEMO-BLD-DRAFT",
        {"line_items": [{"sku": "LRFLC2716S", "qty": 40}, {"sku": "LSIL6336F", "qty": 40}, {"sku": "LDP6810SS", "qty": 40}], "delivery_tier": "standard", "mutation_mode": "draft_in_place_or_fork"},
        actor_id="buyer@co.com",
    )
    assert draft_mut["revision_no"] == 1
    assert draft_mut["forked_from_frozen"] is False
    assert draft_mut["mutation_result"] == "updated_draft"

    # 2. Frozen LG Confirmed project forks Rev 2, resets pricing to REFERENCE_ESTIMATE, transitions project.status -> DRAFT, and preserves Rev 1
    conf_before = svc.get_project_detail(acct, "PRJ-DEMO-BLD-CONF")
    assert conf_before["status"] == "BSR_CONFIRMED"
    assert conf_before["active_revision"]["is_frozen"] is True
    forked = svc.create_revision(
        acct,
        "PRJ-DEMO-BLD-CONF",
        {"line_items": [{"sku": "LRFLC2716S", "qty": 64}, {"sku": "LDP6810SS", "qty": 64}], "delivery_tier": "white_glove", "mutation_mode": "draft_in_place_or_fork"},
        actor_id="buyer@co.com",
    )
    assert forked["revision_no"] == 2
    assert forked["forked_from_frozen"] is True
    assert forked["pricing_status"] == "REFERENCE_ESTIMATE"
    assert forked["confirmed_total_usd"] is None
    assert forked["price_lock_expires_at"] is None
    conf_after = svc.get_project_detail(acct, "PRJ-DEMO-BLD-CONF")
    assert conf_after["status"] == "DRAFT"
    assert len(conf_after["revisions"]) == 2
    assert conf_after["revisions"][1]["pricing_status"] == "BSR_CONFIRMED"

    # 3. A2UI Action Fast-Path: apply_official_package + swap_variant_sku produce valid v1.0 surfaces
    cfg = uc7_a2ui.load_uc7_config()
    st_req = uc7_a2ui.Uc7TurnRequest(
        action={"name": "apply_official_package", "context": {"packageName": "Builder Stainless Suite", "skus": ["LRFLC2716S", "LSIL6336F", "LDP6810SS"]}}
    )
    fp_pkg = uc7_a2ui._execute_action_fast_path(st_req, cfg, repo, "sess-pkg", {})
    ok_pkg, errs_pkg = uc7_a2ui.validate_a2ui_v1_messages(fp_pkg["a2ui_messages"])
    assert ok_pkg, errs_pkg
    assert fp_pkg["fast_path"] is True

    sw_req = uc7_a2ui.Uc7TurnRequest(
        action={"name": "swap_variant_sku", "context": {"toSku": "LSEL6335F", "fromSku": "LSIL6336F"}}
    )
    fp_sw = uc7_a2ui._execute_action_fast_path(sw_req, cfg, repo, "sess-pkg", {})
    ok_sw, errs_sw = uc7_a2ui.validate_a2ui_v1_messages(fp_sw["a2ui_messages"])
    assert ok_sw, errs_sw
    assert "LSEL6335F" in fp_sw["reply"]


def test_wave_a_submittal_2_three_state_and_logistics_coi(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, submittal_audit, collab_service, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)

    # Seed special SKUs: 120V Heat Pump WashCombo + Dual-Fuel Range + Fridge with Shipping & Carton specs
    conn = sqlite3.connect(str(sk_db))
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, name, status, category, subcategory, detail_category, energy_star, ada_compliant, fuel_type, venting_type, msrp_usd, effective_price_usd, shipping_weight_lbs, cubic_feet, synced_at) "
        "VALUES ('WM6998HBA', 'LG', 'LG WashCombo All-in-One 120V Heat Pump', 'Active', 'Washers & Dryers', 'Specialty Laundry', 'All-in-One Washer/Dryer', 1, 1, 'Electric', 'Ventless', 2999, 2999, 265, 31.5, '2026-12-08T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, name, status, category, subcategory, detail_category, energy_star, ada_compliant, fuel_type, msrp_usd, effective_price_usd, synced_at) "
        "VALUES ('LSD4913ST', 'LG', 'LG Dual Fuel Slide-In Range', 'Active', 'Cooking', 'Ranges', 'Slide-In Ranges', 0, 0, 'Dual Fuel', 3299, 3299, '2026-12-08T00:00:00Z')"
    )
    conn.execute("INSERT INTO lg_product_specs (sku, section, spec, value) VALUES ('WM6998HBA', 'Power Source', 'Electrical Requirements', '120V, 15A')")
    conn.execute("INSERT INTO lg_product_specs (sku, section, spec, value) VALUES ('WM6998HBA', 'Dimensions & Weight', 'Carton (WxHxD)', '30 1/2\" x 42\" x 34\"')")
    conn.execute("INSERT INTO lg_product_specs (sku, section, spec, value) VALUES ('LSD4913ST', 'Power/Ratings', 'Amp Rating at 208V', '35.5A')")
    conn.execute("INSERT INTO lg_product_specs (sku, section, spec, value) VALUES ('LSD4913ST', 'Convenience', 'ADA Compliant', 'No')")
    conn.execute("INSERT INTO lg_product_specs (sku, section, spec, value) VALUES ('LRFLC2716S', 'Number of Boxes, Shipping Dimensions, & Shipping Weight', 'Shipping Width', '38.5 in.')")
    conn.execute("INSERT INTO lg_product_specs (sku, section, spec, value) VALUES ('LRFLC2716S', 'Number of Boxes, Shipping Dimensions, & Shipping Weight', 'Shipping Height', '72.5 in.')")
    conn.execute("INSERT INTO lg_product_specs (sku, section, spec, value) VALUES ('LRFLC2716S', 'Number of Boxes, Shipping Dimensions, & Shipping Weight', 'Shipping Length', '34.0 in.')")
    conn.commit()
    conn.close()

    repo = uc7_a2ui.CatalogRepository(sk_db)
    svc = collab_service.PartnerCollabService(partner_db_path, repo)
    acct, _, _ = partner_db.resolve_partner_account(
        partner_db_path, repo, pricing_provider.ReferenceBandPricingProvider(), pricing_provider.build_mandatory_accessories,
        {"auth_type": "salesforce_service_key", "caller": "sf"}, uc7_a2ui.load_uc7_config(), demo_persona_key="contract_dist",
    )

    # Check 3-state Submittal rules: 120V WashCombo -> mep_rough_in N/A; Dual-Fuel Range -> mep_rough_in Verified (208V), ADA N/A, Energy Star N/A
    audit_priv = submittal_audit.build_submittal_audit(repo, [{"sku": "WM6998HBA", "qty": 2}, {"sku": "LSD4913ST", "qty": 2}], baba_required=False)
    mep_combo = next(c for c in audit_priv["items"][0]["checks"] if c["key"] == "mep_rough_in")
    baba_combo = next(c for c in audit_priv["items"][0]["checks"] if c["key"] == "baba_origin")
    mep_df = next(c for c in audit_priv["items"][1]["checks"] if c["key"] == "mep_rough_in")
    ada_df = next(c for c in audit_priv["items"][1]["checks"] if c["key"] == "ada_compliance")
    assert mep_combo["state"] == "N/A"
    assert baba_combo["state"] == "N/A"
    assert mep_df["state"] == "Verified"
    assert ada_df["state"] == "N/A"
    assert audit_priv["na_count"] >= 4
    assert audit_priv["overall_readiness_pct"] > 0

    # Zero-applicable denominator -> 100.0% All N/A safe guard
    zero_audit = submittal_audit.build_submittal_audit(repo, [], baba_required=False)
    assert zero_audit["applicable_count"] == 0
    assert zero_audit["overall_readiness_pct"] == 100.0

    # Persist baba_required via update_project WITHOUT mutating frozen confirmed revision
    before_conf = svc.get_project_detail(acct, "PRJ-DEMO-DIST-CONF")
    orig_frozen = before_conf["active_revision"]["frozen_at"]
    updated_conf = svc.update_project(acct, "PRJ-DEMO-DIST-CONF", {"baba_required": True}, actor_id="buyer@dist.com")
    assert updated_conf["baba_required"] is True
    assert updated_conf["active_revision"]["frozen_at"] == orig_frozen
    baba_audit = svc.get_submittal_audit(acct, "PRJ-DEMO-DIST-CONF")
    assert baba_audit["baba_required"] is True
    assert any(c["key"] == "baba_origin" and c["state"] == "Missing" for it in baba_audit["items"] for c in it["checks"])

    # Create COI request -> auto-attaches logistics_summary_lines, NO warranty/rebate mixing
    coi = svc.create_collab_request(
        acct,
        {"project_id": "PRJ-DEMO-DIST-CONF", "quote_revision_id": updated_conf["active_revision_id"], "request_type": "COI", "summary": "Dock & COI check"},
        actor_id="buyer@dist.com",
    )
    assert len(coi.get("logistics_summary_lines") or []) == 3
    joined_lines = "\n".join(coi["logistics_summary_lines"])
    assert "Total Shipping Weight:" in joined_lines
    assert "Coverage:" in joined_lines
    assert "Extended Warranty" not in joined_lines


def test_wave_b_3way_pricing_oem_isolation_eol_2hop_and_tier_upgrades(tmp_path, monkeypatch):
    uc7_a2ui, partner_db, pricing_provider, _, collab_service, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)

    conn = sqlite3.connect(str(sk_db))
    # 1. Seed LG Studio + LG Signature active appliances, OEM accessories (priced & $0/TBD),
    #    plus Discontinued + 2-Hop Official Successor (wider & cutout-safe) & chained Discontinued
    conn.executemany(
        """
        INSERT OR REPLACE INTO lg_products (
            sku, brand_name, brand_tier, item_role, name, status, category, subcategory, detail_category,
            width_in, fuel_type, ada_compliant, energy_star, msrp_usd, effective_price_usd,
            discontinued_at, successor_sku, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-12-14T00:00:00Z')
        """,
        [
            ("SRFVC2406S", "LG Studio", "STUDIO", "APPLIANCE", "LG Studio 24 in. Column Fridge", "Active", "Refrigeration", "Refrigerators", "Built-In Refrigerators", 23.75, "", 0, 1, 5499.0, 5499.0, None, None),
            ("LUPXC2386N", "LG Signature", "SIGNATURE", "APPLIANCE", "LG Signature 36 in. French Door", "Active", "Refrigeration", "Refrigerators", "French Door Refrigerators", 35.75, "", 0, 1, 7499.0, 7499.0, None, None),
            ("WDP6B", "LG", "CORE", "ACCESSORY", "LG Laundry Pedestal Black", "Active", "Washers & Dryers", "Laundry Parts & Accessories", "Pedestals", 27.0, "", 0, 0, 329.0, 329.0, None, None),
            ("383EEL9001B", "LG", "CORE", "ACCESSORY", "LG LP Conversion Kit", "Active", "Cooking", "Cooking Parts & Accessories", "Other", 6.0, "", 0, 0, None, None, None, None),
            ("LRDISC01", "LG", "CORE", "APPLIANCE", "LG Discontinued Fridge 30 in.", "Discontinued", "Refrigeration", "Refrigerators", "Top Freezer Refrigerators", 29.75, "", 0, 1, 1499.0, 1499.0, "2026-10-01", "LRFLC2716S"),
            ("LRCHAIN01", "LG", "CORE", "APPLIANCE", "LG Chained EOL Model", "Discontinued", "Refrigeration", "Refrigerators", "Top Freezer Refrigerators", 29.75, "", 0, 1, 1399.0, 1399.0, "2026-09-01", "LRCHAIN02"),
            ("LRCHAIN02", "LG", "CORE", "APPLIANCE", "LG Second EOL Model", "Discontinued", "Refrigeration", "Refrigerators", "Top Freezer Refrigerators", 29.75, "", 0, 1, 1499.0, 1499.0, "2026-11-01", None),
        ],
    )
    # Link WDP6B & 383EEL9001B to LRFLC2716S via relations_json & specs
    conn.execute(
        "UPDATE lg_product_details SET relations_json = ? WHERE sku = 'LRFLC2716S'",
        (json.dumps({"related_items": [{"sku": "WDP6B"}, {"sku": "383EEL9001B"}]}),),
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_product_specs (sku, section, spec, value) VALUES ('LRFLC2716S', 'Options', 'Pedestal', 'WDP6B')"
    )
    conn.commit()
    conn.close()

    repo = uc7_a2ui.CatalogRepository(sk_db)
    # Ensure ACCESSORY is excluded from default appliance search, FTS5, and rebate aggregation
    srch_items, _ = repo.search_lg_products({"categories": ["Washers & Dryers"]}, limit=40)
    assert all(it["sku"] != "WDP6B" for it in srch_items)
    svc = collab_service.PartnerCollabService(partner_db_path, repo)
    warr_reb = svc.adapter.aggregate_warranty_and_rebates([{"sku": "WDP6B", "qty": 5}, {"sku": "LRFLC2716S", "qty": 2}])
    assert warr_reb["rebate_eligible_units"] <= 2

    acct, _, _ = partner_db.resolve_partner_account(
        partner_db_path, repo, pricing_provider.ReferenceBandPricingProvider(), pricing_provider.build_mandatory_accessories,
        {"auth_type": "salesforce_service_key", "caller": "sf"}, uc7_a2ui.load_uc7_config(), demo_persona_key="contract_dist",
    )

    # Create project mixing CORE (LRFLC2716S) + SIGNATURE (LUPXC2386N) + Opt-in WDP6B (priced) + 383EEL9001B ($0/TBD fallback)
    created = svc.create_or_promote_project(
        acct,
        {
            "project_name": "Wave B+ 3-Way Quote Test",
            "line_items": [{"sku": "LRFLC2716S", "qty": 2}, {"sku": "LUPXC2386N", "qty": 1}],
            "selected_oem_accessories": [
                {"sku": "WDP6B", "qty": 2, "unit_msrp_usd": 1.0},  # client price ignored
                {"sku": "383EEL9001B", "qty": 2},
            ],
            "delivery_tier": "standard",
        },
        actor_id="buyer@dist.com",
    )
    rev = created["active_revision"]
    bd = rev["pricing_breakdown"]
    # CORE (3199*2 = 6398 * 0.85 = 5438.30), SIGNATURE (7499 * 1.0 = 7499.00, 0% auto), OEM (329*2 = 658.00, 0% auto)
    assert bd["core_appliances_subtotal_usd"] == 5438.3
    assert bd["premium_appliances_subtotal_usd"] == 7499.0
    assert bd["premium_auto_discount_pct"] == 0.0
    assert bd["oem_accessories_subtotal_usd"] == 658.0
    assert bd["oem_accessories_auto_discount_pct"] == 0.0
    assert any(a.get("sku") == "383EEL9001B" and "$0 / TBD" in a.get("price_label", "") for a in rev["accessories"])
    # Delivery is 145 * 3 appliance units = 435 (accessories do NOT inflate per-appliance delivery fee)
    assert bd["delivery_fee_usd"] == 435.0

    # Compatible OEM accessories surfaced on detail
    compat = created["compatible_oem_accessories"]
    assert any(a["sku"] == "WDP6B" and a["unit_msrp_usd"] == 329.0 for a in compat["priced_oem_accessories"])
    assert any(a["sku"] == "383EEL9001B" for a in compat["tbd_oem_accessories"])

    # Good/Better/Best Tier Upgrade preview with gap disclosure (e.g. LDT5678SS ADA Dishwasher upgraded to SIGNATURE if absent -> gap disclosure)
    sig_preview = svc.adapter.compute_tier_upgrade_preview(
        [{"sku": "LRFLC2716S", "qty": 2}, {"sku": "LDT5678SS", "qty": 2}],
        "SIGNATURE",
    )
    assert sig_preview["slots"][0]["candidate_sku"] == "LUPXC2386N"
    assert sig_preview["slots"][0]["status"] == "UPGRADED"
    assert sig_preview["slots"][1]["candidate_sku"] == "LDT5678SS"
    assert sig_preview["slots"][1]["status"] == "GAP_KEPT_BEST_AVAILABLE"
    assert "No LG Signature equivalent" in sig_preview["slots"][1]["note"]

    # Freeze revision via SPA request then mutate via draft_in_place_or_fork -> forks Rev 2 while preserving Rev 1 breakdown
    svc.create_collab_request(acct, {"project_id": created["project_id"], "request_type": "SPA", "summary": "Lock rev 1"}, actor_id="buyer@dist.com")
    forked = svc.create_revision(
        acct,
        created["project_id"],
        {
            "line_items": [{"sku": "LRFLC2716S", "qty": 2}],
            "selected_oem_accessories": [],
            "delivery_tier": "drop_ship",
            "mutation_mode": "draft_in_place_or_fork",
        },
        actor_id="buyer@dist.com",
    )
    assert forked["revision_no"] == 2
    assert forked["forked_from_frozen"] is True
    detail_after = svc.get_project_detail(acct, created["project_id"])
    rev1_after = next(r for r in detail_after["revisions"] if r["revision_no"] == 1)
    assert rev1_after["pricing_breakdown"]["oem_accessories_subtotal_usd"] == 658.0
    assert len(rev1_after["selected_oem_accessories"]) == 1

    # EOL 2-Hop: Official LG Successor prioritized + Verify Cutout warning when successor wider (LRDISC01 29.75" -> LRFLC2716S 35.75")
    eol_res = svc.find_eol_substitutes({"sku": "LRDISC01"})
    assert eol_res["candidates"][0]["sku"] == "LRFLC2716S"
    assert eol_res["candidates"][0]["match_tier"] == "OFFICIAL_SUCCESSOR"
    assert eol_res["candidates"][0]["verify_cutout_warning"] is True
    assert any("Verify Cutout" in msg for msg in eol_res["candidates"][0]["warning_reasons"])

    # Chained EOL fallback -> guides [UC7-EOL] escalation
    eol_chain = svc.find_eol_substitutes({"sku": "LRCHAIN01"})
    assert eol_chain["successor_fallback"]["successor_sku"] == "LRCHAIN02"
    assert eol_chain["successor_fallback"]["reason"] == "chained_discontinued"
    assert eol_chain["successor_fallback"]["recommended_request_type"] == "EOL"


def test_stage0_replaced_sku_dict_normalization_and_tier_subcategory_isolation(tmp_path, monkeypatch):
    uc7_a2ui, _partner_db, _pricing_provider, _, collab_service, _, sk_db, partner_db_path = _setup_env(tmp_path, monkeypatch)
    sync_mod = importlib.import_module("scripts.sync_skulytics_sqlite")

    assert sync_mod._extract_replaced_sku({"product_id": 114744, "sku": "WM6500HBA", "status": "ACTIVE"}) == "WM6500HBA"
    assert sync_mod._extract_replaced_sku("{'PRODUCT_ID': 114744, 'SKU': 'WM6500HBA', 'ALTERNATE_SKU': NONE, 'STATUS': 'ACTIVE'}") == "WM6500HBA"
    assert sync_mod._extract_replaced_sku("LSIL6336XE") == "LSIL6336XE"
    assert sync_mod._extract_replaced_sku("") is None

    conn = sqlite3.connect(str(sk_db))
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, brand_tier, item_role, name, status, category, subcategory, detail_category, width_in, fuel_type, msrp_usd, effective_price_usd, ada_compliant, discontinued_at, successor_sku, synced_at) "
        "VALUES ('WM3900HBA', 'LG', 'CORE', 'APPLIANCE', 'LG Front Load Washer', 'Discontinued', 'Washers & Dryers', 'Washers', 'Front Load Washers', 27.0, 'Electric', 1199.0, 1199.0, 0, '11/23/2026 9:00 PM', \"{'PRODUCT_ID': 114744, 'SKU': 'WM6500HBA', 'ALTERNATE_SKU': NONE, 'STATUS': 'ACTIVE'}\", '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, brand_tier, item_role, name, status, category, subcategory, detail_category, width_in, fuel_type, msrp_usd, effective_price_usd, ada_compliant, synced_at) "
        "VALUES ('WM6500HBA', 'LG', 'CORE', 'APPLIANCE', 'LG Mega Front Load Washer', 'Active', 'Washers & Dryers', 'Washers', 'Front Load Washers', 27.0, 'Electric', 1599.0, 1599.0, 0, '2026-12-14T00:00:00Z')"
    )
    # 30" Gas Cooktop (CORE) + 30" Gas Range (STUDIO) -> MUST NOT upgrade Cooktop -> Range!
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, brand_tier, item_role, name, status, category, subcategory, detail_category, width_in, fuel_type, msrp_usd, effective_price_usd, ada_compliant, synced_at) "
        "VALUES ('CBGJ3023S', 'LG', 'CORE', 'APPLIANCE', '30 Inch Gas Cooktop', 'Active', 'Cooking', 'Cooktops', 'Gas Cooktops', 30.0, 'Gas', 1149.0, 1149.0, 0, '2026-12-14T00:00:00Z')"
    )
    conn.execute(
        "INSERT OR REPLACE INTO lg_products (sku, brand_name, brand_tier, item_role, name, status, category, subcategory, detail_category, width_in, fuel_type, msrp_usd, effective_price_usd, ada_compliant, synced_at) "
        "VALUES ('LSGS6338N', 'LG Studio', 'STUDIO', 'APPLIANCE', 'LG Studio 30 Inch Gas Range', 'Active', 'Cooking', 'Ranges', 'Slide-In Ranges', 29.87, 'Gas', 3399.0, 3399.0, 0, '2026-12-14T00:00:00Z')"
    )
    conn.commit()
    conn.close()

    mig = sync_mod.migrate_local_catalog_zero_hit(sk_db)
    assert mig["successor_sku_normalized"] == 1

    repo = uc7_a2ui.CatalogRepository(sk_db)
    svc = collab_service.PartnerCollabService(partner_db_path, repo)
    eol = svc.find_eol_substitutes({"sku": "WM3900HBA"})
    assert eol["candidates"][0]["sku"] == "WM6500HBA"
    assert eol["candidates"][0]["match_tier"] == "OFFICIAL_SUCCESSOR"

    studio_prev = svc.adapter.compute_tier_upgrade_preview([{"sku": "CBGJ3023S", "qty": 1}], "STUDIO")
    assert studio_prev["slots"][0]["candidate_sku"] == "CBGJ3023S"
    assert studio_prev["slots"][0]["status"] == "GAP_KEPT_BEST_AVAILABLE"



