"""SQLite WAL connection, schema, demo seeding, and authoritative partner resolution for partner_ops.db."""

from __future__ import annotations

import json
import random
import sqlite3
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, TypeVar

T = TypeVar("T")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _future_date_iso(days: int) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).date().isoformat()


def _clean_str(value: Any) -> str:
    if value is None:
        return ""
    return str(value).replace("\ufeff", "").strip()


DEMO_PERSONAS: tuple[dict[str, Any], ...] = (
    {
        "partner_account_id": "PA-DEMO-BUILDER-01",
        "demo_persona_key": "builder_vp",
        "owner_uid": "demo_builder_vp",
        "company_name": "Summit Ridge Multifamily LLC",
        "partner_type": "Multi-Family Builder",
        "tax_id_masked": "XX-XXX4821",
        "resale_cert_verified": 0,
        "reference_discount_band": "Builder Tier A (10-15%)",
        "reference_discount_pct": 0.12,
        "assigned_bsr_name": "Marcus Vance",
        "assigned_bsr_email": "marcus.vance@lge-b2b.example.com",
        "sf_account_id": "001UC7DEMO0001AAA",
    },
    {
        "partner_account_id": "PA-DEMO-PM-02",
        "demo_persona_key": "property_mgr",
        "owner_uid": "demo_property_mgr",
        "company_name": "Harborview Property Management",
        "partner_type": "Property Manager",
        "tax_id_masked": "XX-XXX9104",
        "resale_cert_verified": 0,
        "reference_discount_band": "PM Fleet Tier (8-12%)",
        "reference_discount_pct": 0.10,
        "assigned_bsr_name": "Elena Rostova",
        "assigned_bsr_email": "elena.rostova@lge-b2b.example.com",
        "sf_account_id": "001UC7DEMO0002AAA",
    },
    {
        "partner_account_id": "PA-DEMO-DIST-03",
        "demo_persona_key": "contract_dist",
        "owner_uid": "demo_contract_dist",
        "company_name": "Pacific Crest Contract Supply",
        "partner_type": "Contract Distributor",
        "tax_id_masked": "XX-XXX7730",
        "resale_cert_verified": 1,
        "reference_discount_band": "Distributor Net (14-18%)",
        "reference_discount_pct": 0.15,
        "assigned_bsr_name": "Devon Brooks",
        "assigned_bsr_email": "devon.brooks@lge-b2b.example.com",
        "sf_account_id": "001UC7DEMO0003AAA",
    },
)


_SEED_PROJECT_TEMPLATES: dict[str, list[dict[str, Any]]] = {
    "builder_vp": [
        {
            "project_id": "PRJ-DEMO-BLD-DRAFT",
            "project_name": "Austin Barton Creek Phase II (120 Units)",
            "jobsite_zip": "78704",
            "construction_phase": "Bidding",
            "target_trim_out_date": _future_date_iso(120),
            "status": "DRAFT",
            "delivery_tier": "standard",
            "items": [("LRFLC2716S", 40), ("LSIL6336F", 40), ("LDT5678SS", 40)],
        },
        {
            "project_id": "PRJ-DEMO-BLD-PENDING",
            "project_name": "Dallas Uptown Tower Trim-Out (85 Units)",
            "jobsite_zip": "75201",
            "construction_phase": "Rough-In",
            "target_trim_out_date": _future_date_iso(75),
            "status": "PENDING_BSR",
            "delivery_tier": "white_glove",
            "items": [("LRFLC2716S", 85), ("LSEL6335F", 85)],
            "request": {
                "request_id": "REQ-2026-1001",
                "request_type": "SPA",
                "summary": "85-unit Bosch/GE VE competitive Price Lock request",
                "target_price_usd": 172500.0,
            },
        },
        {
            "project_id": "PRJ-DEMO-BLD-CONF",
            "project_name": "Phoenix Midtown Senior Living (64 Units)",
            "jobsite_zip": "85004",
            "construction_phase": "Trim-Out",
            "target_trim_out_date": _future_date_iso(30),
            "status": "BSR_CONFIRMED",
            "delivery_tier": "white_glove",
            "items": [("LRFLC2716S", 64), ("LDT5678SS", 64)],
            "request": {
                "request_id": "REQ-2026-1002",
                "request_type": "SPA",
                "summary": "Confirmed 64-unit senior ADA package Price Lock",
                "confirmed_discount_factor": 0.94,
                "comment": "Approved Tier-A Builder SPA + White-Glove dock staging.",
            },
        },
    ],
    "property_mgr": [
        {
            "project_id": "PRJ-DEMO-PM-DRAFT",
            "project_name": "Harborview North Quarterly Turn Stock",
            "jobsite_zip": "98101",
            "construction_phase": "Trim-Out",
            "target_trim_out_date": _future_date_iso(21),
            "status": "DRAFT",
            "delivery_tier": "drop_ship",
            "items": [("WM6700HBA", 12), ("LDT5678SS", 12)],
        },
        {
            "project_id": "PRJ-DEMO-PM-PENDING",
            "project_name": "Seattle Waterfront Wing Rehab (24 Suites)",
            "jobsite_zip": "98121",
            "construction_phase": "Rough-In",
            "target_trim_out_date": _future_date_iso(40),
            "status": "PENDING_BSR",
            "delivery_tier": "standard",
            "items": [("WM6700HBA", 24), ("LRFLC2716S", 24)],
            "request": {
                "request_id": "REQ-2026-2001",
                "request_type": "EOL",
                "summary": "Confirm 24-unit ventless laundry ETA & EOL succession",
            },
        },
        {
            "project_id": "PRJ-DEMO-PM-CONF",
            "project_name": "Bellevue Parkside Emergency Replacements",
            "jobsite_zip": "98004",
            "construction_phase": "Trim-Out",
            "target_trim_out_date": _future_date_iso(10),
            "status": "BSR_CONFIRMED",
            "delivery_tier": "standard",
            "items": [("LDT5678SS", 15)],
            "request": {
                "request_id": "REQ-2026-2002",
                "request_type": "COI",
                "summary": "COI & liftgate delivery clearance confirmed",
                "confirmed_discount_factor": 0.96,
                "comment": "COI issued for Bellevue Parkside loading zone.",
            },
        },
    ],
    "contract_dist": [
        {
            "project_id": "PRJ-DEMO-DIST-DRAFT",
            "project_name": "SoCal Multi-Brand Value Engineering Bid",
            "jobsite_zip": "90012",
            "construction_phase": "Bidding",
            "target_trim_out_date": _future_date_iso(150),
            "status": "DRAFT",
            "delivery_tier": "drop_ship",
            "items": [("LRFLC2716S", 50), ("LSIL6336F", 50), ("LDT5678SS", 50), ("WM6700HBA", 50)],
        },
        {
            "project_id": "PRJ-DEMO-DIST-PENDING",
            "project_name": "San Diego Bayfront Mixed-Use (96 Units)",
            "jobsite_zip": "92101",
            "construction_phase": "Rough-In",
            "target_trim_out_date": _future_date_iso(60),
            "status": "PENDING_BSR",
            "delivery_tier": "drop_ship",
            "items": [("LSIL6336F", 96), ("LRFLC2716S", 96)],
            "request": {
                "request_id": "REQ-2026-3001",
                "request_type": "TECH",
                "summary": "208V electrical derating & BABA compliance sign-off",
            },
        },
        {
            "project_id": "PRJ-DEMO-DIST-CONF",
            "project_name": "Irvine Spectrum Model Suite & Rollout",
            "jobsite_zip": "92618",
            "construction_phase": "Trim-Out",
            "target_trim_out_date": _future_date_iso(25),
            "status": "BSR_CONFIRMED",
            "delivery_tier": "standard",
            "items": [("LRFLC2716S", 30), ("LSIL6336F", 30)],
            "request": {
                "request_id": "REQ-2026-3002",
                "request_type": "DISP",
                "summary": "Model suite display allowance & rollout pricing",
                "confirmed_discount_factor": 0.93,
                "comment": "Display allowance applied; Ship-To Irvine Spectrum GC dock.",
            },
        },
    ],
}


_REQUIRED_TABLES = (
    "partner_accounts",
    "partner_projects",
    "project_quote_revisions",
    "bsr_collab_requests",
    "partner_audit_log",
)

_SCHEMA_DDL_STATEMENTS: tuple[str, ...] = (
    """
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
    )
    """,
    """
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
        baba_required INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_partner_projects_account ON partner_projects(partner_account_id)",
    """
    CREATE TABLE IF NOT EXISTS project_quote_revisions (
        quote_revision_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES partner_projects(project_id),
        revision_no INTEGER NOT NULL,
        pricing_status TEXT NOT NULL CHECK (pricing_status IN ('REFERENCE_ESTIMATE', 'BSR_CONFIRMED', 'PRICE_LOCK_EXPIRED')),
        delivery_tier TEXT NOT NULL CHECK (delivery_tier IN ('drop_ship', 'standard', 'white_glove')),
        line_items_json TEXT NOT NULL,
        accessories_json TEXT NOT NULL DEFAULT '[]',
        selected_oem_accessories_json TEXT NOT NULL DEFAULT '[]',
        pricing_breakdown_json TEXT NOT NULL DEFAULT '{}',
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
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_quote_revisions_project ON project_quote_revisions(project_id)",
    """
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
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_bsr_requests_project ON bsr_collab_requests(project_id)",
    "CREATE INDEX IF NOT EXISTS idx_bsr_requests_sync ON bsr_collab_requests(sync_status, status)",
    """
    CREATE TABLE IF NOT EXISTS partner_audit_log (
        audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
)


def _is_lock_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return "locked" in msg or "busy" in msg


def connect_partner_db(db_path: str | Path, isolation_level: str | None = "") -> sqlite3.Connection:
    """Open a WAL-mode SQLite connection to partner_ops.db with busy_timeout=5000."""
    path = Path(db_path)
    if not path.parent.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=15.0, isolation_level=isolation_level)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=5000;")
    for attempt in range(6):
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
            break
        except sqlite3.OperationalError as exc:
            if not _is_lock_error(exc) or attempt >= 5:
                conn.close()
                raise
            time.sleep(0.05 * (attempt + 1) + random.uniform(0.0, 0.03))
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def _run_immediate_tx(
    db_path: str | Path,
    fn: Callable[[sqlite3.Connection], T],
    max_retries: int = 8,
) -> T:
    """Execute a multi-worker-safe BEGIN IMMEDIATE transaction with jittered lock backoff."""
    conn = connect_partner_db(db_path, isolation_level=None)
    try:
        for attempt in range(max_retries):
            try:
                conn.execute("BEGIN IMMEDIATE")
                result = fn(conn)
                if conn.in_transaction:
                    conn.execute("COMMIT")
                return result
            except sqlite3.OperationalError as exc:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                if not _is_lock_error(exc) or attempt >= max_retries - 1:
                    raise
                time.sleep(0.04 * (attempt + 1) + random.uniform(0.0, 0.04))
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
        raise sqlite3.OperationalError("Exceeded max retries waiting for partner_ops.db write lock")
    finally:
        conn.close()


def init_partner_db(db_path: str | Path) -> None:
    """Initialize partner_ops.db schema and additive columns safely under multi-worker startup."""
    conn = connect_partner_db(db_path)
    try:
        existing_tables = {
            r[0]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
        }
        if all(tbl in existing_tables for tbl in _REQUIRED_TABLES):
            proj_cols = {r[1] for r in conn.execute("PRAGMA table_info(partner_projects)").fetchall()}
            rev_cols = {r[1] for r in conn.execute("PRAGMA table_info(project_quote_revisions)").fetchall()}
            req_cols = {r[1] for r in conn.execute("PRAGMA table_info(bsr_collab_requests)").fetchall()}
            if (
                "baba_required" in proj_cols
                and "frozen_at" in rev_cols
                and "selected_oem_accessories_json" in rev_cols
                and "pricing_breakdown_json" in rev_cols
                and "create_idempotency_key" in req_cols
                and "confirm_idempotency_key" in req_cols
            ):
                return
    finally:
        conn.close()

    def _apply_schema(tx_conn: sqlite3.Connection) -> None:
        for stmt in _SCHEMA_DDL_STATEMENTS:
            tx_conn.execute(stmt)
        proj_cols = {r[1] for r in tx_conn.execute("PRAGMA table_info(partner_projects)").fetchall()}
        if "baba_required" not in proj_cols:
            try:
                tx_conn.execute("ALTER TABLE partner_projects ADD COLUMN baba_required INTEGER NOT NULL DEFAULT 0")
            except sqlite3.OperationalError as exc:
                if "duplicate column name" not in str(exc).lower():
                    raise
        rev_cols = {r[1] for r in tx_conn.execute("PRAGMA table_info(project_quote_revisions)").fetchall()}
        for col, col_def in (
            ("frozen_at", "TEXT"),
            ("selected_oem_accessories_json", "TEXT NOT NULL DEFAULT '[]'"),
            ("pricing_breakdown_json", "TEXT NOT NULL DEFAULT '{}'"),
        ):
            if col not in rev_cols:
                try:
                    tx_conn.execute(f"ALTER TABLE project_quote_revisions ADD COLUMN {col} {col_def}")
                except sqlite3.OperationalError as exc:
                    if "duplicate column name" not in str(exc).lower():
                        raise
        req_cols = {r[1] for r in tx_conn.execute("PRAGMA table_info(bsr_collab_requests)").fetchall()}
        for col in ("create_idempotency_key", "confirm_idempotency_key"):
            if col not in req_cols:
                try:
                    tx_conn.execute(f"ALTER TABLE bsr_collab_requests ADD COLUMN {col} TEXT")
                except sqlite3.OperationalError as exc:
                    if "duplicate column name" not in str(exc).lower():
                        raise

    _run_immediate_tx(db_path, _apply_schema)


def _resolve_grounded_line_items(catalog_repo: Any, sku_qty_pairs: list[tuple[str, int]]) -> list[dict[str, Any]]:
    lines: list[dict[str, Any]] = []
    for sku, qty in sku_qty_pairs:
        prod = catalog_repo.get_lg_by_sku(sku)
        if prod is None:
            cands, _ = catalog_repo.search_lg_products({}, limit=1)
            prod = cands[0] if cands else None
        if prod is None:
            continue
        unit_msrp = float(prod.get("effective_price_usd") or prod.get("msrp_usd") or 1299.0)
        lines.append(
            {
                "sku": prod["sku"],
                "name": prod.get("name") or prod["sku"],
                "category": prod.get("category") or "Appliances",
                "qty": int(qty),
                "unit_msrp_usd": round(unit_msrp, 2),
                "width_in": prod.get("width_in"),
                "depth_in": prod.get("depth_in"),
                "height_in": prod.get("height_in"),
                "fuel_type": prod.get("fuel_type"),
                "venting_type": prod.get("venting_type"),
                "ada_compliant": bool(prod.get("ada_compliant")),
                "energy_star": bool(prod.get("energy_star")),
            }
        )
    return lines


def seed_demo_data(
    db_path: str | Path,
    catalog_repo: Any,
    pricing_provider: Any,
    accessories_builder: Any,
    force_reset: bool = False,
) -> dict[str, Any]:
    """Seed 3 demo personas and 3 projects per persona into partner_ops.db only (never touches skulytics.db)."""
    init_partner_db(db_path)
    if not force_reset:
        conn = connect_partner_db(db_path)
        try:
            existing_count = conn.execute("SELECT COUNT(*) FROM partner_accounts").fetchone()[0]
            if existing_count > 0:
                return {"seeded": False, "accounts": existing_count}
        finally:
            conn.close()

    # Pre-compute catalog-grounded seed records outside the BEGIN IMMEDIATE write lock.
    prepared_personas: list[dict[str, Any]] = []
    for persona in DEMO_PERSONAS:
        templates_out: list[dict[str, Any]] = []
        for tpl in _SEED_PROJECT_TEMPLATES.get(persona["demo_persona_key"], []):
            lines = _resolve_grounded_line_items(catalog_repo, tpl["items"])
            pricing = pricing_provider.calculate_reference_pricing(persona, lines, tpl["delivery_tier"])
            accessories = accessories_builder(lines)
            templates_out.append(
                {
                    "tpl": tpl,
                    "lines": lines,
                    "pricing": pricing,
                    "accessories": accessories,
                }
            )
        prepared_personas.append({"persona": persona, "projects": templates_out})

    now_iso = _utc_now_iso()

    def _seed_tx(conn: sqlite3.Connection) -> dict[str, Any]:
        existing_count = conn.execute("SELECT COUNT(*) FROM partner_accounts").fetchone()[0]
        if existing_count > 0 and not force_reset:
            return {"seeded": False, "accounts": existing_count}

        if force_reset:
            conn.execute("DELETE FROM partner_audit_log")
            conn.execute("DELETE FROM bsr_collab_requests")
            conn.execute("UPDATE partner_projects SET active_revision_id = NULL")
            conn.execute("DELETE FROM project_quote_revisions")
            conn.execute("DELETE FROM partner_projects")
            conn.execute("DELETE FROM partner_accounts")

        seeded_projects = 0
        seeded_requests = 0
        for bundle in prepared_personas:
            persona = bundle["persona"]
            conn.execute(
                """
                INSERT OR IGNORE INTO partner_accounts (
                    partner_account_id, demo_persona_key, owner_uid, company_name,
                    partner_type, tax_id_masked, resale_cert_verified,
                    reference_discount_band, reference_discount_pct,
                    assigned_bsr_name, assigned_bsr_email, sf_account_id, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    persona["partner_account_id"],
                    persona["demo_persona_key"],
                    persona["owner_uid"],
                    persona["company_name"],
                    persona["partner_type"],
                    persona["tax_id_masked"],
                    persona["resale_cert_verified"],
                    persona["reference_discount_band"],
                    persona["reference_discount_pct"],
                    persona["assigned_bsr_name"],
                    persona["assigned_bsr_email"],
                    persona["sf_account_id"],
                    now_iso,
                ),
            )

            for proj_bundle in bundle["projects"]:
                tpl = proj_bundle["tpl"]
                lines = proj_bundle["lines"]
                pricing = proj_bundle["pricing"]
                accessories = proj_bundle["accessories"]
                pid = tpl["project_id"]
                rev_id = f"REV-{pid}-1"

                req_meta = tpl.get("request")
                is_confirmed = tpl["status"] == "BSR_CONFIRMED"
                is_frozen = tpl["status"] in ("PENDING_BSR", "BSR_CONFIRMED")
                frozen_at = now_iso if is_frozen else None
                confirmed_total = None
                price_lock_exp = None
                confirmed_eta = None
                rev_pricing_status = "REFERENCE_ESTIMATE"
                sync_status = "SYNCED" if is_confirmed else "PENDING_SF"
                sf_opp_id = f"006UC7DEMO{pid[-6:]}" if is_confirmed else None

                if is_confirmed and req_meta:
                    factor = float(req_meta.get("confirmed_discount_factor") or 0.95)
                    confirmed_total = round(pricing["reference_total_usd"] * factor, 2)
                    price_lock_exp = _future_date_iso(45)
                    confirmed_eta = tpl["target_trim_out_date"]
                    rev_pricing_status = "BSR_CONFIRMED"

                bill_to = {
                    "company": persona["company_name"],
                    "taxIdMasked": persona["tax_id_masked"],
                    "resaleCertVerified": bool(persona["resale_cert_verified"]),
                }
                ship_to = {
                    "siteName": tpl["project_name"],
                    "zip": tpl["jobsite_zip"],
                    "deliveryTier": tpl["delivery_tier"],
                }

                conn.execute(
                    """
                    INSERT OR IGNORE INTO partner_projects (
                        project_id, partner_account_id, project_name, jobsite_zip,
                        construction_phase, target_trim_out_date, bill_to_json, ship_to_json,
                        status, active_revision_id, sf_opportunity_id, sync_status,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        pid,
                        persona["partner_account_id"],
                        tpl["project_name"],
                        tpl["jobsite_zip"],
                        tpl["construction_phase"],
                        tpl["target_trim_out_date"],
                        json.dumps(bill_to),
                        json.dumps(ship_to),
                        tpl["status"],
                        rev_id,
                        sf_opp_id,
                        sync_status,
                        now_iso,
                        now_iso,
                    ),
                )
                seeded_projects += 1

                conn.execute(
                    """
                    INSERT OR IGNORE INTO project_quote_revisions (
                        quote_revision_id, project_id, revision_no, pricing_status,
                        delivery_tier, line_items_json, accessories_json, rfp_context_json,
                        reference_subtotal_usd, tax_usd, reference_total_usd,
                        confirmed_total_usd, price_lock_expires_at, confirmed_delivery_eta,
                        frozen_at, created_by, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        rev_id,
                        pid,
                        1,
                        rev_pricing_status,
                        tpl["delivery_tier"],
                        json.dumps(lines),
                        json.dumps(accessories),
                        json.dumps({"seeded": True}),
                        pricing["reference_subtotal_usd"],
                        pricing["tax_usd"],
                        pricing["reference_total_usd"],
                        confirmed_total,
                        price_lock_exp,
                        confirmed_eta,
                        frozen_at,
                        persona["owner_uid"],
                        now_iso,
                    ),
                )

                if req_meta:
                    rid = req_meta["request_id"]
                    rtype = req_meta["request_type"]
                    subj = f"[{rid}][UC7-{rtype}] {tpl['project_name']} — {req_meta['summary']}"
                    bsr_resp: dict[str, Any] = {}
                    req_status = "OPEN"
                    conf_by = None
                    conf_at = None
                    sf_req_id = None
                    if is_confirmed:
                        req_status = "CONFIRMED"
                        conf_by = persona["assigned_bsr_email"]
                        conf_at = now_iso
                        sf_req_id = f"00TUC7DEMO{rid[-4:]}"
                        bsr_resp = {
                            "decision": "CONFIRMED",
                            "confirmed_total_usd": confirmed_total,
                            "reference_total_usd": pricing["reference_total_usd"],
                            "delta_usd": round((confirmed_total or 0.0) - pricing["reference_total_usd"], 2),
                            "price_lock_expires_at": price_lock_exp,
                            "confirmed_delivery_eta": confirmed_eta,
                            "bsr_comment": req_meta.get("comment") or "Approved by LG Sales Rep.",
                        }
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO bsr_collab_requests (
                            request_id, project_id, quote_revision_id, request_type,
                            status, subject, buyer_payload_json, bsr_response_json,
                            create_idempotency_key, confirm_idempotency_key,
                            sf_opportunity_id, sf_request_id, sync_status,
                            confirmed_by, confirmed_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            rid,
                            pid,
                            rev_id,
                            rtype,
                            req_status,
                            subj,
                            json.dumps({"summary": req_meta["summary"], "jobsiteZip": tpl["jobsite_zip"]}),
                            json.dumps(bsr_resp),
                            f"seed-create-{rid}",
                            f"seed-confirm-{rid}" if is_confirmed else None,
                            sf_opp_id,
                            sf_req_id,
                            sync_status,
                            conf_by,
                            conf_at,
                            now_iso,
                            now_iso,
                        ),
                    )
                    seeded_requests += 1

        return {
            "seeded": True,
            "accounts": len(DEMO_PERSONAS),
            "projects": seeded_projects,
            "requests": seeded_requests,
        }

    return _run_immediate_tx(db_path, _seed_tx)


def is_demo_persona_allowed(caller: dict[str, Any], cfg: dict[str, Any]) -> bool:
    """Return True if caller may switch between demo personas."""
    if caller.get("auth_type") == "salesforce_service_key":
        return True
    email = _clean_str(caller.get("email")).lower()
    allowed_emails = [str(e).strip().lower() for e in (cfg.get("demoPartnerEmails") or []) if str(e).strip()]
    return bool(email and email in allowed_emails)


def resolve_partner_account(
    db_path: str | Path,
    catalog_repo: Any,
    pricing_provider: Any,
    accessories_builder: Any,
    caller: dict[str, Any],
    cfg: dict[str, Any],
    demo_persona_key: str | None = None,
) -> tuple[dict[str, Any], bool, list[dict[str, Any]]]:
    """Authoritatively resolve partner_account row from server DB (never trusts client tier/tax)."""
    seed_demo_data(db_path, catalog_repo, pricing_provider, accessories_builder, force_reset=False)
    allow_switch = is_demo_persona_allowed(caller, cfg)
    conn = connect_partner_db(db_path)
    try:
        available_personas = [
            dict(r)
            for r in conn.execute(
                "SELECT partner_account_id, demo_persona_key, company_name, partner_type, resale_cert_verified FROM partner_accounts WHERE demo_persona_key IS NOT NULL ORDER BY partner_account_id"
            ).fetchall()
        ] if allow_switch else []

        requested_persona = _clean_str(demo_persona_key)
        row = None
        if allow_switch:
            target_key = requested_persona or "builder_vp"
            row = conn.execute(
                "SELECT * FROM partner_accounts WHERE demo_persona_key = ?",
                (target_key,),
            ).fetchone()
            if row is None:
                row = conn.execute(
                    "SELECT * FROM partner_accounts WHERE demo_persona_key = 'builder_vp'"
                ).fetchone()
        else:
            uid = _clean_str(caller.get("uid") or caller.get("caller")) or "anon"
            row = conn.execute("SELECT * FROM partner_accounts WHERE owner_uid = ?", (uid,)).fetchone()
            if row is not None:
                return dict(row), allow_switch, available_personas
            conn.close()

            email = _clean_str(caller.get("email"))
            company = email.split("@")[0] if "@" in email else f"Partner {uid[:8]}"
            acct_id = f"PA-{uuid.uuid4().hex[:10].upper()}"
            now_iso = _utc_now_iso()

            def _provision_user(tx_conn: sqlite3.Connection) -> dict[str, Any]:
                existing = tx_conn.execute(
                    "SELECT * FROM partner_accounts WHERE owner_uid = ?", (uid,)
                ).fetchone()
                if existing is not None:
                    return dict(existing)
                tx_conn.execute(
                    """
                    INSERT OR IGNORE INTO partner_accounts (
                        partner_account_id, demo_persona_key, owner_uid, company_name,
                        partner_type, tax_id_masked, resale_cert_verified,
                        reference_discount_band, reference_discount_pct,
                        assigned_bsr_name, assigned_bsr_email, sf_account_id, created_at
                    ) VALUES (?, NULL, ?, ?, 'Multi-Family Builder', NULL, 0, 'Standard Builder Reference (10%)', 0.10, 'LG Commercial Sales Desk', 'sales-desk@lge-b2b.example.com', NULL, ?)
                    """,
                    (acct_id, uid, company, now_iso),
                )
                provisioned = tx_conn.execute(
                    "SELECT * FROM partner_accounts WHERE owner_uid = ? OR partner_account_id = ?",
                    (uid, acct_id),
                ).fetchone()
                return dict(provisioned)

            return _run_immediate_tx(db_path, _provision_user), allow_switch, available_personas

        return dict(row), allow_switch, available_personas
    finally:
        conn.close()
