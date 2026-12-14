#!/usr/bin/env python3
"""Skulytics v3 SQLite synchronization and local seed utility for UC7 LG B2B A2UI Studio.

Maintains a 2-role SQLite database:
  - lg_products (+ filters, specs, details, rebates, FTS5): LG-only master catalog.
  - competitor_refs: Small curated competitor reference table (NEVER returned in regular LG search).
  - uc7_ephemeral_kv: Shared multi-worker session/quote TTL table.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

SKULYTICS_BASE_URL = "https://api.skulytics.io"
DEFAULT_CATEGORIES = ("Refrigeration", "Cooking", "Washers & Dryers", "Dishwashers")
DEFAULT_DATE_ADDED_FROM = "1/1/2024"
DEFAULT_COMPETITOR_SKUS = ("GNE27JYMFS", "JVW5301SJSS", "RF29BB8600QL", "WFW6605MC")
DEFAULT_SQLITE_PATH = Path(os.environ.get("UC7_A2UI_SQLITE_PATH", "/data/uc7-a2ui/skulytics.db"))
TRIAL_MAX_HITS = 5000

_MEASUREMENT_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)")
_REPLACED_SKU_DICT_RE = re.compile(r"""['"]sku['"]\s*:\s*['"]([A-Za-z0-9._-]+)['"]""", re.IGNORECASE)
_PLAIN_SKU_RE = re.compile(r"^[A-Za-z0-9._-]{2,40}$")


def _extract_replaced_sku(raw_val: Any) -> str | None:
    """Safely extract successor SKU string from dict, stringified dict (incl. NONE), or plain SKU."""
    if raw_val is None:
        return None
    if isinstance(raw_val, dict):
        cand = raw_val.get("sku") or raw_val.get("SKU") or raw_val.get("alternate_sku") or raw_val.get("ALTERNATE_SKU")
        text = str(cand or "").strip().upper()
        return text if text and _PLAIN_SKU_RE.match(text) else None
    if isinstance(raw_val, str):
        text = raw_val.strip()
        if not text:
            return None
        if "{" in text and "}" in text:
            m = _REPLACED_SKU_DICT_RE.search(text)
            if not m:
                return None
            sku = m.group(1).strip().upper()
            return sku if _PLAIN_SKU_RE.match(sku) else None
        up = text.upper()
        return up if _PLAIN_SKU_RE.match(up) else None
    return None
_RETAILER_LABELS = {
    "lowes": "Lowe's",
    "homedepot": "Home Depot",
    "bestbuy": "Best Buy",
    "ajmadison": "AJ Madison",
    "pc_richard_son": "P.C. Richard & Son",
    "official_website": "LG Official",
}


def clean_secret_str(value: Any) -> str:
    """Strip whitespace and UTF-8 BOM from configuration strings."""
    if value is None:
        return ""
    return str(value).replace("\ufeff", "").strip()


def resolve_skulytics_api_key(config_path: str | Path | None = None) -> tuple[str, str]:
    """Load Skulytics Public API Key (required for GET /v3/e-commerce/product*) without logging secrets."""
    candidates: list[Path] = []
    if config_path:
        candidates.append(Path(config_path))
    env_cfg = clean_secret_str(os.environ.get("UC7_A2UI_CONFIG_PATH"))
    if env_cfg:
        candidates.append(Path(env_cfg))
    candidates.extend([
        Path(".secrets/uc7-a2ui.local.json"),
        Path("/run/secrets/uc7/a2ui.json"),
    ])

    base_url = SKULYTICS_BASE_URL
    for path in candidates:
        if not path.is_file():
            continue
        try:
            raw = path.read_text(encoding="utf-8-sig")
            cfg = json.loads(raw)
        except (OSError, ValueError):
            continue
        sk = cfg.get("skulytics") if isinstance(cfg, dict) else None
        if isinstance(sk, dict):
            base_url = clean_secret_str(sk.get("baseUrl")) or base_url
            key = clean_secret_str(sk.get("apiKey") or sk.get("secretApiKey"))
            if key:
                return key, base_url.rstrip("/")

    env_key = clean_secret_str(
        os.environ.get("SKULYTICS_API_KEY") or os.environ.get("SKULYTICS_SECRET_API_KEY")
    )
    return env_key, base_url.rstrip("/")


# Backward-compatible alias
resolve_skulytics_secret_key = resolve_skulytics_api_key


def parse_number(value: Any) -> float | None:
    """Extract first numeric value from strings like '35.75 in.' or '430'."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    match = _MEASUREMENT_RE.search(str(value).replace(",", ""))
    if not match:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def make_svg_thumb(sku: str, category: str, accent: str = "#a50034") -> str:
    """Create a deterministic offline SVG data URI thumbnail for built-in models."""
    safe_sku = re.sub(r"[^A-Za-z0-9_-]", "", sku)[:18]
    safe_cat = re.sub(r"[^A-Za-z0-9 &/-]", "", category)[:22]
    svg = (
        f"<svg xmlns='http://www.w3.org/2000/svg' width='320' height='200' viewBox='0 0 320 200'>"
        f"<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>"
        f"<stop offset='0%' stop-color='#0f172a'/><stop offset='100%' stop-color='#1e293b'/></linearGradient></defs>"
        f"<rect width='320' height='200' rx='14' fill='url(#g)'/>"
        f"<rect x='16' y='16' width='68' height='24' rx='12' fill='{accent}'/>"
        f"<text x='50' y='32' text-anchor='middle' fill='#fff' font-family='Arial,sans-serif' font-size='11' font-weight='700'>LG B2B</text>"
        f"<text x='160' y='105' text-anchor='middle' fill='#f8fafc' font-family='Arial,sans-serif' font-size='22' font-weight='700'>{safe_sku}</text>"
        f"<text x='160' y='134' text-anchor='middle' fill='#94a3b8' font-family='Arial,sans-serif' font-size='13'>{safe_cat}</text>"
        f"</svg>"
    )
    return f"data:image/svg+xml;charset=utf-8,{quote(svg)}"


_LG_PRODUCTS_EXTRA_COLUMNS = (
    ("retail_low_usd", "REAL"),
    ("retail_source", "TEXT"),
    ("effective_price_usd", "REAL"),
    ("door_open_width_in", "REAL"),
    ("door_open_depth_in", "REAL"),
    ("clearance_text", "TEXT"),
    ("energy_kwh_yr", "REAL"),
    ("shipping_weight_lbs", "REAL"),
    ("cubic_feet", "REAL"),
    ("noise_dba", "REAL"),
    ("fuel_type", "TEXT"),
    ("venting_type", "TEXT"),
    ("item_role", "TEXT DEFAULT 'APPLIANCE'"),
    ("brand_tier", "TEXT DEFAULT 'CORE'"),
    ("upc", "TEXT"),
    ("discontinued_at", "TEXT"),
    ("successor_sku", "TEXT"),
)


_LG_UC7_CATEGORIES = frozenset({"Refrigeration", "Cooking", "Washers & Dryers", "Dishwashers"})
_LUXURY_PROBE_BRANDS = (
    "Thermador",
    "Miele",
    "Bosch Benchmark",
    "Monogram",
    "JennAir",
    "Sub-Zero",
    "Wolf",
    "Viking",
)
_ACCESSORY_KEYWORDS = (
    "part",
    "accessor",
    "pedestal",
    "sidekick",
    "stacking",
    "water filter",
    "air filter",
    "filter",
    "ice maker",
    "venting kit",
    "trim kit",
    "conversion kit",
    "handle kit",
    "dryer rack",
    "riser",
    "power cord",
    "bracket",
)
_ACCESSORY_SKU_PREFIXES = (
    "WDP", "WD100", "WD200", "WD205", "WD300", "WD405",
    "KSTK", "HSTK", "WSTK", "ESTK",
    "LT1000", "LT800", "LT700", "LT500", "LT120",
    "LK50", "LK60", "LK65", "LK75", "LPK",
    "383EEL", "3750EL", "3911EZ", "MK2030", "PETK",
    "ADQ", "AGF", "AEB761", "MGR620", "MHL635", "MJS618",
)


def infer_item_role(item: dict[str, Any]) -> str:
    explicit = str(item.get("item_role") or "").strip().upper()
    if explicit in ("APPLIANCE", "ACCESSORY"):
        return explicit
    sku_up = str(item.get("sku") or "").strip().upper()
    if sku_up and sku_up.startswith(_ACCESSORY_SKU_PREFIXES):
        return "ACCESSORY"
    hay = f"{item.get('subcategory') or ''} {item.get('detail_category') or ''} {item.get('name') or ''}".lower()
    if any(tok in hay for tok in _ACCESSORY_KEYWORDS):
        return "ACCESSORY"
    return "APPLIANCE"


def infer_brand_tier(brand_name: Any) -> str:
    low = str(brand_name or "").strip().lower()
    if "signature" in low:
        return "SIGNATURE"
    if "studio" in low:
        return "STUDIO"
    return "CORE"


def sync_baseline_hits_offset(conn: sqlite3.Connection, offset: int) -> int:
    """Ensure sync_meta.cumulative_api_hits_tracked reflects known external console baseline."""
    row = conn.execute("SELECT value FROM sync_meta WHERE key = 'cumulative_api_hits_tracked'").fetchone()
    current = int(row[0]) if row and str(row[0]).isdigit() else 0
    target = max(current, max(0, int(offset)))
    conn.execute(
        "INSERT INTO sync_meta (key, value) VALUES ('cumulative_api_hits_tracked', ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (str(target),),
    )
    return target


def increment_cumulative_hits(conn: sqlite3.Connection, delta: int) -> int:
    """Atomically accumulate API hit count into sync_meta.cumulative_api_hits_tracked."""
    row = conn.execute("SELECT value FROM sync_meta WHERE key = 'cumulative_api_hits_tracked'").fetchone()
    if row is None:
        seed_row = conn.execute("SELECT value FROM sync_meta WHERE key = 'stage2_api_hits_used'").fetchone()
        base = int(seed_row[0]) if seed_row and str(seed_row[0]).isdigit() else 0
    else:
        base = int(row[0]) if str(row[0]).isdigit() else 0
    new_total = base + max(0, int(delta))
    conn.execute(
        "INSERT INTO sync_meta (key, value) VALUES ('cumulative_api_hits_tracked', ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (str(new_total),),
    )
    return new_total


def init_db(db_path: str | Path) -> sqlite3.Connection:
    """Initialize SQLite schema with WAL mode, deep-richness columns, rebates, and FTS5."""
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS lg_products (
            sku TEXT PRIMARY KEY,
            product_id INTEGER,
            brand_sku TEXT,
            brand_name TEXT NOT NULL DEFAULT 'LG',
            name TEXT NOT NULL,
            status TEXT DEFAULT 'Active',
            category TEXT,
            subcategory TEXT,
            detail_category TEXT,
            primary_image TEXT,
            color TEXT,
            built_in TEXT DEFAULT 'No',
            msrp_usd REAL,
            map_usd REAL,
            retail_low_usd REAL,
            retail_source TEXT,
            effective_price_usd REAL,
            width_in REAL,
            depth_in REAL,
            height_in REAL,
            weight_lbs REAL,
            door_open_width_in REAL,
            door_open_depth_in REAL,
            clearance_text TEXT,
            energy_kwh_yr REAL,
            shipping_weight_lbs REAL,
            cubic_feet REAL,
            energy_star INTEGER DEFAULT 0,
            ada_compliant INTEGER DEFAULT 0,
            noise_dba REAL,
            fuel_type TEXT,
            venting_type TEXT,
            item_role TEXT DEFAULT 'APPLIANCE',
            brand_tier TEXT DEFAULT 'CORE',
            upc TEXT,
            discontinued_at TEXT,
            successor_sku TEXT,
            review_rating REAL,
            review_count INTEGER DEFAULT 0,
            product_url TEXT,
            short_description TEXT,
            synced_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS lg_product_filters (
            sku TEXT NOT NULL,
            field TEXT NOT NULL,
            value TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_lg_filters_fv ON lg_product_filters(field, value);
        CREATE INDEX IF NOT EXISTS idx_lg_filters_sku ON lg_product_filters(sku);

        CREATE TABLE IF NOT EXISTS lg_product_specs (
            sku TEXT NOT NULL,
            section TEXT NOT NULL,
            spec TEXT NOT NULL,
            value TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_lg_specs_sku ON lg_product_specs(sku);

        CREATE TABLE IF NOT EXISTS lg_product_details (
            sku TEXT PRIMARY KEY,
            features_json TEXT DEFAULT '[]',
            assets_json TEXT DEFAULT '[]',
            documents_json TEXT DEFAULT '[]',
            certifications_json TEXT DEFAULT '[]',
            rebates_json TEXT DEFAULT '[]',
            relations_json TEXT DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS lg_rebates (
            rebate_id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            source TEXT,
            type TEXT,
            promo_message TEXT,
            url TEXT,
            web_url TEXT,
            start_date TEXT,
            end_date TEXT,
            postmark_date TEXT,
            sku_list_json TEXT DEFAULT '[]',
            synced_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS competitor_refs (
            sku TEXT PRIMARY KEY,
            product_id INTEGER,
            brand_sku TEXT,
            brand_name TEXT NOT NULL,
            name TEXT NOT NULL,
            category TEXT,
            subcategory TEXT,
            detail_category TEXT,
            primary_image TEXT,
            color TEXT,
            built_in TEXT DEFAULT 'No',
            msrp_usd REAL,
            map_usd REAL,
            width_in REAL,
            depth_in REAL,
            height_in REAL,
            energy_star INTEGER DEFAULT 0,
            filters_json TEXT DEFAULT '[]',
            specs_json TEXT DEFAULT '[]',
            product_url TEXT,
            synced_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS uc7_ephemeral_kv (
            namespace TEXT NOT NULL,
            key TEXT NOT NULL,
            value_json TEXT NOT NULL,
            expires_at REAL NOT NULL,
            PRIMARY KEY (namespace, key)
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS lg_products_fts USING fts5(
            sku UNINDEXED,
            name,
            category,
            subcategory,
            detail_category,
            color,
            search_text
        );

        CREATE TABLE IF NOT EXISTS sync_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )

    existing_cols = {row[1] for row in conn.execute("PRAGMA table_info(lg_products)").fetchall()}
    for col_name, col_type in _LG_PRODUCTS_EXTRA_COLUMNS:
        if col_name not in existing_cols:
            conn.execute(f"ALTER TABLE lg_products ADD COLUMN {col_name} {col_type}")

    conn.commit()
    return conn


def get_builtin_seed_data() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return curated NA LG B2B catalog (12 rich models across 4 verified categories) + 4 Competitor Ref SKUs."""
    promo_rebate = {
        "rebate_id": 901,
        "name": "LG Appliances ThinQ Extended Warranty",
        "source": "Manufacturer",
        "type": "Mail-In",
        "promo_message": "Enjoy a 2-Year Limited Warranty at no cost on select LG appliances via the LG ThinQ app.",
        "url": "https://assets.skulytics.io/assets/docs/rebate-EZt6hS2DaaKn7b5.pdf",
        "web_url": "https://www.lgoffers.com/Home",
        "start_date": "4/9/2026",
        "end_date": "12/31/2026",
        "postmark_date": "12/31/2026",
    }

    lg_models: list[dict[str, Any]] = [
        {
            "sku": "LRFLS3216S",
            "product_id": 901001,
            "brand_sku": "LRFLS3216S",
            "brand_name": "LG",
            "name": "LG 32 Cu. Ft. Smart Standard-Depth Max French Door Refrigerator",
            "status": "Active",
            "category": "Refrigeration",
            "subcategory": "Refrigerators",
            "detail_category": "French Door Refrigerators",
            "primary_image": make_svg_thumb("LRFLS3216S", "Refrigeration"),
            "color": "PrintProof Stainless Steel",
            "built_in": "No",
            "msrp_usd": 3099.0,
            "map_usd": 3099.0,
            "retail_low_usd": 1899.0,
            "retail_source": "Home Depot",
            "effective_price_usd": 3099.0,
            "width_in": 35.75,
            "depth_in": 36.25,
            "height_in": 70.25,
            "weight_lbs": 318.0,
            "door_open_width_in": 39.25,
            "door_open_depth_in": 48.5,
            "clearance_text": 'Sides 0.125", Top 1", Back 2"',
            "energy_kwh_yr": 685.0,
            "shipping_weight_lbs": 344.0,
            "cubic_feet": 59.4,
            "energy_star": 1,
            "ada_compliant": 0,
            "review_rating": 4.7,
            "review_count": 312,
            "product_url": "https://www.lg.com/us/refrigerators/lg-lrfls3216s",
            "short_description": "32 cu. ft. Smart Standard-Depth Max capacity French door refrigerator with ThinQ Care.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "Energy Star Rated", "value": "Yes"},
                {"field": "Installation Depth", "value": "Standard Depth"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '35.75"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Width (Door Open 90° with Handle)", "value": '39.25"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Depth (Total with Door Open)", "value": '48.50"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Installation Clearance", "value": 'Sides 0.125", Top 1", Back 2"'},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "685"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "344 lbs."},
                {"section": "Cubic Feet Measurement", "spec": "Cubic Feet Measurement", "value": "59.4 ft³"},
            ],
            "features": [
                {"feature": "Standard-Depth MAX 32 cu. ft.", "description": "Maximizes interior food storage within a standard 36-inch footprint."},
                {"feature": "ThinQ Smart Diagnosis", "description": "Proactive B2B fleet maintenance alerts."},
            ],
            "assets": [
                {"url": make_svg_thumb("LRFLS3216S", "Front View")},
                {"url": make_svg_thumb("LRFLS3216S-INT", "Interior View", "#1e40af")},
                {"url": make_svg_thumb("LRFLS3216S-DIM", "Clearance Spec", "#0f766e")},
            ],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LRFLS3216S"}],
            "certifications": [{"name": "ENERGY STAR Certified"}],
            "rebates": [promo_rebate],
            "relations": {
                "color_relation": [{"sku": "LRFLS3216B", "color": "Black Stainless"}],
                "recommended_packages": [{"name": "Multi-Family Kitchen Package", "sku_list": [{"sku": "LSIL6336F"}, {"sku": "LDP6810SS"}]}],
            },
        },
        {
            "sku": "LRFLC2716S",
            "product_id": 901002,
            "brand_sku": "LRFLC2716S",
            "brand_name": "LG",
            "name": "LG 27 Cu. Ft. Smart Counter-Depth Max French Door Refrigerator",
            "status": "Active",
            "category": "Refrigeration",
            "subcategory": "Refrigerators",
            "detail_category": "French Door Refrigerators",
            "primary_image": make_svg_thumb("LRFLC2716S", "Refrigeration"),
            "color": "PrintProof Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 3199.0,
            "map_usd": 3199.0,
            "retail_low_usd": 2499.0,
            "retail_source": "Lowe's",
            "effective_price_usd": 3199.0,
            "width_in": 35.75,
            "depth_in": 31.25,
            "height_in": 70.25,
            "weight_lbs": 298.0,
            "door_open_width_in": 38.5,
            "door_open_depth_in": 44.25,
            "clearance_text": 'Zero Clearance Sides 0.125", Top 1", Back 2"',
            "energy_kwh_yr": 640.0,
            "shipping_weight_lbs": 324.0,
            "cubic_feet": 52.1,
            "energy_star": 1,
            "ada_compliant": 0,
            "review_rating": 4.8,
            "review_count": 215,
            "product_url": "https://www.lg.com/us/refrigerators/lg-lrflc2716s",
            "short_description": "Counter-Depth MAX 27 cu. ft. flush-fit French door refrigerator with Zero Clearance hinges.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "Energy Star Rated", "value": "Yes"},
                {"field": "Installation Depth", "value": "Counter-Depth"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '35.75"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Width (Door Open 90° with Handle)", "value": '38.50"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Depth (Total with Door Open)", "value": '44.25"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Installation Clearance", "value": 'Sides 0.125", Top 1", Back 2"'},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "640"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "324 lbs."},
                {"section": "Cubic Feet Measurement", "spec": "Cubic Feet Measurement", "value": "52.1 ft³"},
            ],
            "features": [
                {"feature": "Zero Clearance Door Swing", "description": "Doors open cleanly in tight hallway or wall alcoves."},
                {"feature": "Counter-Depth MAX", "description": "Flush cabinet alignment with full-size 27 cu. ft. capacity."},
            ],
            "assets": [
                {"url": make_svg_thumb("LRFLC2716S", "Counter-Depth")},
                {"url": make_svg_thumb("LRFLC2716S-SIDE", "Flush Profile", "#1e40af")},
                {"url": make_svg_thumb("LRFLC2716S-PKG", "Kitchen Suite", "#0f766e")},
            ],
            "documents": [{"role": "Installation Instructions", "url": "https://www.lg.com/us/support/product/lg-LRFLC2716S"}],
            "certifications": [{"name": "ENERGY STAR Certified"}],
            "rebates": [promo_rebate],
            "relations": {
                "color_relation": [{"sku": "LRFLC2716D", "color": "Black Stainless"}],
                "recommended_packages": [
                    {"name": "Builder Stainless Suite", "sku_list": [{"sku": "LSIL6336F"}, {"sku": "LDP6810SS"}]},
                    {"name": "Compact Vent Suite", "sku_list": [{"sku": "LSEL6335F"}, {"sku": "LSHD3080ST"}]},
                ],
            },
        },
        {
            "sku": "LF25Z6211S",
            "product_id": 901003,
            "brand_sku": "LF25Z6211S",
            "brand_name": "LG",
            "name": "LG 25 Cu. Ft. Zero Clearance Counter-Depth 3-Door French Door Refrigerator",
            "status": "Active",
            "category": "Refrigeration",
            "subcategory": "Refrigerators",
            "detail_category": "French Door Refrigerators",
            "primary_image": make_svg_thumb("LF25Z6211S", "Refrigeration"),
            "color": "PrintProof Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 3599.0,
            "map_usd": 3599.0,
            "retail_low_usd": 2299.0,
            "retail_source": "Home Depot",
            "effective_price_usd": 3599.0,
            "width_in": 35.75,
            "depth_in": 29.75,
            "height_in": 70.25,
            "weight_lbs": 286.0,
            "door_open_width_in": 36.12,
            "door_open_depth_in": 43.0,
            "clearance_text": 'Zero Clearance Sides 0.125", Top 1", Back 2"',
            "energy_kwh_yr": 612.0,
            "shipping_weight_lbs": 312.0,
            "cubic_feet": 48.8,
            "energy_star": 1,
            "ada_compliant": 0,
            "review_rating": 4.9,
            "review_count": 148,
            "product_url": "https://www.lg.com/us/refrigerators/lg-lf25z6211s",
            "short_description": "Zero Clearance hinge engineering allows full 90° door swing in narrow 36-inch alcoves.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "Energy Star Rated", "value": "Yes"},
                {"field": "Installation Depth", "value": "Counter-Depth"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '35.75"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Width (Door Open 90° with Handle)", "value": '36.12"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Depth (Total with Door Open)", "value": '43.00"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Installation Clearance", "value": 'Zero Clearance 0.125"'},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "612"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "312 lbs."},
                {"section": "Cubic Feet Measurement", "spec": "Cubic Feet Measurement", "value": "48.8 ft³"},
            ],
            "features": [{"feature": "Zero Clearance Hinge", "description": "Eliminates side-wall door collision in tight studio kitchens."}],
            "assets": [
                {"url": make_svg_thumb("LF25Z6211S", "Zero Clearance")},
                {"url": make_svg_thumb("LF25Z6211S-HINGE", "90° Hinge Detail", "#1e40af")},
            ],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LF25Z6211S"}],
            "certifications": [{"name": "ENERGY STAR Certified"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LF25Z6211B", "color": "Matte Black"}], "recommended_packages": []},
        },
        {
            "sku": "LRBWS2404S",
            "product_id": 901004,
            "brand_sku": "LRBWS2404S",
            "brand_name": "LG",
            "name": 'LG 24" 11.7 Cu. Ft. Counter-Depth Bottom-Freezer Refrigerator',
            "status": "Active",
            "category": "Refrigeration",
            "subcategory": "Refrigerators",
            "detail_category": "Bottom Freezer Refrigerators",
            "primary_image": make_svg_thumb("LRBWS2404S", "Refrigeration"),
            "color": "Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 1599.0,
            "map_usd": 1449.0,
            "retail_low_usd": 1349.0,
            "retail_source": "Best Buy",
            "effective_price_usd": 1599.0,
            "width_in": 23.63,
            "depth_in": 26.63,
            "height_in": 73.0,
            "weight_lbs": 185.0,
            "door_open_width_in": 24.5,
            "door_open_depth_in": 48.0,
            "clearance_text": 'Sides 2", Top 2", Back 2"',
            "energy_kwh_yr": 410.0,
            "shipping_weight_lbs": 205.0,
            "cubic_feet": 32.8,
            "energy_star": 1,
            "ada_compliant": 1,
            "review_rating": 4.6,
            "review_count": 144,
            "product_url": "https://www.lg.com/us/refrigerators/lg-lrbws2404s",
            "short_description": "Compact 24-inch ADA-ready refrigerator engineered for studio apartments and senior living.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "Energy Star Rated", "value": "Yes"},
                {"field": "ADA Compliant", "value": "Yes"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '23.63"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Width (Door Open 90° with Handle)", "value": '24.50"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Installation Clearance", "value": 'Sides 2", Top 2", Back 2"'},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "410"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "205 lbs."},
                {"section": "Cubic Feet Measurement", "spec": "Cubic Feet Measurement", "value": "32.8 ft³"},
            ],
            "features": [{"feature": "Compact 24-Inch Footprint", "description": "Ideal for urban studio developments and ADA residences."}],
            "assets": [{"url": make_svg_thumb("LRBWS2404S", "24-In Compact")}],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LRBWS2404S"}],
            "certifications": [{"name": "ENERGY STAR Certified"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "LSIL6336F",
            "product_id": 901005,
            "brand_sku": "LSIL6336F",
            "brand_name": "LG",
            "name": 'LG 30" Smart Induction Slide-In Range with ProBake Convection',
            "status": "Active",
            "category": "Cooking",
            "subcategory": "Ranges",
            "detail_category": "Induction Slide-In Ranges",
            "primary_image": make_svg_thumb("LSIL6336F", "Cooking"),
            "color": "PrintProof Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 2399.0,
            "map_usd": 2149.0,
            "retail_low_usd": 1999.0,
            "retail_source": "Home Depot",
            "effective_price_usd": 2399.0,
            "width_in": 29.88,
            "depth_in": 29.31,
            "height_in": 37.25,
            "weight_lbs": 211.0,
            "door_open_width_in": 29.88,
            "door_open_depth_in": 48.25,
            "clearance_text": 'Side Clearance 0" below cooktop, Rear 0"',
            "energy_kwh_yr": 490.0,
            "shipping_weight_lbs": 238.0,
            "cubic_feet": 24.5,
            "energy_star": 1,
            "ada_compliant": 1,
            "review_rating": 4.8,
            "review_count": 290,
            "product_url": "https://www.lg.com/us/ranges/lg-lsil6336f",
            "short_description": "All-electric rapid induction slide-in range meeting municipal decarbonization mandates.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "Fuel Type", "value": "Induction"},
                {"field": "ADA Compliant", "value": "Yes"},
                {"field": "Energy Star Rated", "value": "Yes"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '29.88"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Installation Clearance", "value": '0" Side/Rear'},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "490"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "238 lbs."},
                {"section": "Cubic Feet Measurement", "spec": "Cubic Feet Measurement", "value": "24.5 ft³"},
            ],
            "features": [{"feature": "ProBake Convection", "description": "Rear heating element for even multi-rack baking."}],
            "assets": [{"url": make_svg_thumb("LSIL6336F", "Induction")}, {"url": make_svg_thumb("LSIL6336F-TOP", "Glass Cooktop", "#1e40af")}],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LSIL6336F"}],
            "certifications": [{"name": "ENERGY STAR Certified"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LSIL6336FE", "color": "Black Stainless"}], "recommended_packages": []},
        },
        {
            "sku": "LSEL6335F",
            "product_id": 901006,
            "brand_sku": "LSEL6335F",
            "brand_name": "LG",
            "name": 'LG 30" Smart Electric Slide-In Range with Air Fry & InstaView',
            "status": "Active",
            "category": "Cooking",
            "subcategory": "Ranges",
            "detail_category": "Electric Slide-In Ranges",
            "primary_image": make_svg_thumb("LSEL6335F", "Cooking"),
            "color": "PrintProof Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 1699.0,
            "map_usd": 1549.0,
            "retail_low_usd": 1399.0,
            "retail_source": "Lowe's",
            "effective_price_usd": 1699.0,
            "width_in": 29.88,
            "depth_in": 29.31,
            "height_in": 37.25,
            "weight_lbs": 195.0,
            "door_open_width_in": 29.88,
            "door_open_depth_in": 48.25,
            "clearance_text": 'Side Clearance 0" below cooktop',
            "energy_kwh_yr": 520.0,
            "shipping_weight_lbs": 220.0,
            "cubic_feet": 24.5,
            "energy_star": 0,
            "ada_compliant": 1,
            "review_rating": 4.6,
            "review_count": 410,
            "product_url": "https://www.lg.com/us/ranges/lg-lsel6335f",
            "short_description": "Builder-favorite 30-inch electric slide-in range with built-in Air Fry and ADA front controls.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "Fuel Type", "value": "Electric"},
                {"field": "ADA Compliant", "value": "Yes"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '29.88"'},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "220 lbs."},
                {"section": "Cubic Feet Measurement", "spec": "Cubic Feet Measurement", "value": "24.5 ft³"},
            ],
            "features": [{"feature": "Built-in Air Fry", "description": "Crispy results without countertop clutter."}],
            "assets": [{"url": make_svg_thumb("LSEL6335F", "Electric Range")}],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LSEL6335F"}],
            "certifications": [{"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LSEL6335D", "color": "Black Stainless"}], "recommended_packages": []},
        },
        {
            "sku": "LCE3010SB",
            "product_id": 901007,
            "brand_sku": "LCE3010SB",
            "brand_name": "LG",
            "name": 'LG 30" Built-In Radiant Electric Cooktop',
            "status": "Active",
            "category": "Cooking",
            "subcategory": "Cooktops",
            "detail_category": "Electric Cooktops",
            "primary_image": make_svg_thumb("LCE3010SB", "Cooking"),
            "color": "Black Ceramic Glass",
            "built_in": "Yes",
            "msrp_usd": 1099.0,
            "map_usd": 999.0,
            "retail_low_usd": 899.0,
            "retail_source": "Best Buy",
            "effective_price_usd": 1099.0,
            "width_in": 30.0,
            "depth_in": 21.69,
            "height_in": 4.0,
            "weight_lbs": 34.0,
            "door_open_width_in": 30.0,
            "door_open_depth_in": 21.69,
            "clearance_text": '2" under-counter clearance',
            "energy_kwh_yr": 310.0,
            "shipping_weight_lbs": 42.0,
            "cubic_feet": 4.1,
            "energy_star": 0,
            "ada_compliant": 1,
            "review_rating": 4.5,
            "review_count": 165,
            "product_url": "https://www.lg.com/us/cooktops/lg-lce3010sb",
            "short_description": "Flush 5-element ceramic glass cooktop tailored for extended-stay hospitality suites.",
            "filters": [
                {"field": "Color", "value": "Black"},
                {"field": "Fuel Type", "value": "Electric"},
                {"field": "ADA Compliant", "value": "Yes"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '30.00"'},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "42 lbs."},
            ],
            "features": [{"feature": "SmoothTouch Controls", "description": "Easy-to-sanitize flush glass."}],
            "assets": [{"url": make_svg_thumb("LCE3010SB", "Cooktop")}],
            "documents": [{"role": "Installation Instructions", "url": "https://www.lg.com/us/support/product/lg-LCE3010SB"}],
            "certifications": [{"name": "ADA Compliant"}],
            "rebates": [],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "LSHD3080ST",
            "product_id": 901008,
            "brand_sku": "LSHD3080ST",
            "brand_name": "LG",
            "name": 'LG 30" Wall-Mount Chimney Range Hood (600 CFM)',
            "status": "Active",
            "category": "Cooking",
            "subcategory": "Vent Hoods",
            "detail_category": "Wall & Chimney Hoods",
            "primary_image": make_svg_thumb("LSHD3080ST", "Vent Hoods"),
            "color": "Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 949.0,
            "map_usd": 849.0,
            "retail_low_usd": 799.0,
            "retail_source": "AJ Madison",
            "effective_price_usd": 949.0,
            "width_in": 30.0,
            "depth_in": 19.69,
            "height_in": 42.0,
            "weight_lbs": 46.0,
            "door_open_width_in": 30.0,
            "door_open_depth_in": 19.69,
            "clearance_text": '24"-30" above cooking surface',
            "energy_kwh_yr": 95.0,
            "shipping_weight_lbs": 54.0,
            "cubic_feet": 9.8,
            "energy_star": 0,
            "ada_compliant": 0,
            "review_rating": 4.7,
            "review_count": 98,
            "product_url": "https://www.lg.com/us/cooking-appliances/lg-lshd3080st",
            "short_description": "High-airflow 600 CFM wall-mount pyramid chimney hood outperforming 350 CFM builder hoods.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "CFM", "value": "600"},
                {"field": "Mounting Type", "value": "Wall Mount"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '30.00"'},
                {"section": "Performance", "spec": "Max Airflow", "value": "600 CFM"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "54 lbs."},
            ],
            "features": [{"feature": "600 CFM 5-Speed Blower", "description": "71% higher airflow than 350 CFM builder hoods."}],
            "assets": [{"url": make_svg_thumb("LSHD3080ST", "600 CFM Hood")}],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LSHD3080ST"}],
            "certifications": [],
            "rebates": [],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "WM6700HBA",
            "product_id": 901009,
            "brand_sku": "WM6700HBA",
            "brand_name": "LG",
            "name": "LG 5.0 Cu. Ft. Mega Capacity Smart Front Load Washer",
            "status": "Active",
            "category": "Washers & Dryers",
            "subcategory": "Washers",
            "detail_category": "Front Load Washers",
            "primary_image": make_svg_thumb("WM6700HBA", "Washers & Dryers"),
            "color": "Black Steel",
            "built_in": "No",
            "msrp_usd": 1399.0,
            "map_usd": 1199.0,
            "retail_low_usd": 999.0,
            "retail_source": "Home Depot",
            "effective_price_usd": 1399.0,
            "width_in": 27.0,
            "depth_in": 33.25,
            "height_in": 39.0,
            "weight_lbs": 198.0,
            "door_open_width_in": 27.0,
            "door_open_depth_in": 55.0,
            "clearance_text": 'Sides 1", Top 1", Back 4"',
            "energy_kwh_yr": 105.0,
            "shipping_weight_lbs": 216.0,
            "cubic_feet": 28.4,
            "energy_star": 1,
            "ada_compliant": 1,
            "review_rating": 4.8,
            "review_count": 640,
            "product_url": "https://www.lg.com/us/washers/lg-wm6700hba",
            "short_description": "5.0 cu. ft. TurboWash 360 front-load washer with AI DD fabric sensing and ezDispense.",
            "filters": [
                {"field": "Color", "value": "Black"},
                {"field": "Energy Star Rated", "value": "Yes"},
                {"field": "ADA Compliant", "value": "Yes"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '27.00"'},
                {"section": "Dimensions/Clearances/Weights", "spec": "Depth (Total with Door Open)", "value": '55.00"'},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "105"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "216 lbs."},
            ],
            "features": [{"feature": "TurboWash 360", "description": "Heavy commercial loads in under 30 minutes."}],
            "assets": [{"url": make_svg_thumb("WM6700HBA", "Washers & Dryers")}],
            "documents": [{"role": "Energy Guide", "url": "https://www.lg.com/us/support/product/lg-WM6700HBA"}],
            "certifications": [{"name": "ENERGY STAR Most Efficient"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "WM6700HWA", "color": "White"}], "recommended_packages": []},
        },
        {
            "sku": "WM3400CW",
            "product_id": 901010,
            "brand_sku": "WM3400CW",
            "brand_name": "LG",
            "name": "LG 4.5 Cu. Ft. Multi-Family Closet-Depth Front Load Washer",
            "status": "Active",
            "category": "Washers & Dryers",
            "subcategory": "Washers",
            "detail_category": "Front Load Washers",
            "primary_image": make_svg_thumb("WM3400CW", "Washers & Dryers"),
            "color": "White",
            "built_in": "No",
            "msrp_usd": 949.0,
            "map_usd": 849.0,
            "retail_low_usd": 749.0,
            "retail_source": "Lowe's",
            "effective_price_usd": 949.0,
            "width_in": 27.0,
            "depth_in": 30.25,
            "height_in": 39.0,
            "weight_lbs": 187.0,
            "door_open_width_in": 27.0,
            "door_open_depth_in": 51.5,
            "clearance_text": 'Closet-Depth Sides 1", Back 4"',
            "energy_kwh_yr": 95.0,
            "shipping_weight_lbs": 203.0,
            "cubic_feet": 25.9,
            "energy_star": 1,
            "ada_compliant": 1,
            "review_rating": 4.6,
            "review_count": 880,
            "product_url": "https://www.lg.com/us/washers/lg-wm3400cw",
            "short_description": "Stackable 27-inch closet-depth washer engineered for multi-family laundry alcoves.",
            "filters": [
                {"field": "Color", "value": "White"},
                {"field": "Energy Star Rated", "value": "Yes"},
                {"field": "ADA Compliant", "value": "Yes"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '27.00"'},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "95"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "203 lbs."},
            ],
            "features": [{"feature": "Closet-Depth 30.25 in.", "description": "Fits compact multi-family alcoves."}],
            "assets": [{"url": make_svg_thumb("WM3400CW", "Washers & Dryers")}],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-WM3400CW"}],
            "certifications": [{"name": "ENERGY STAR Certified"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "LDP6810SS",
            "product_id": 901011,
            "brand_sku": "LDP6810SS",
            "brand_name": "LG",
            "name": 'LG 24" Top Control Smart Dishwasher with QuadWash Pro & TrueSteam',
            "status": "Active",
            "category": "Dishwashers",
            "subcategory": "Dishwashers",
            "detail_category": "Built-In Dishwashers",
            "primary_image": make_svg_thumb("LDP6810SS", "Dishwashers"),
            "color": "PrintProof Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 1099.0,
            "map_usd": 949.0,
            "retail_low_usd": 849.0,
            "retail_source": "Home Depot",
            "effective_price_usd": 1099.0,
            "width_in": 23.75,
            "depth_in": 24.63,
            "height_in": 33.63,
            "weight_lbs": 88.0,
            "door_open_width_in": 23.75,
            "door_open_depth_in": 49.25,
            "clearance_text": '24" standard cabinet opening',
            "energy_kwh_yr": 238.0,
            "shipping_weight_lbs": 101.0,
            "cubic_feet": 16.2,
            "energy_star": 1,
            "ada_compliant": 0,
            "review_rating": 4.7,
            "review_count": 370,
            "product_url": "https://www.lg.com/us/dishwashers/lg-ldp6810ss",
            "short_description": "Ultra-quiet 42 dBA commercial-ready dishwasher with TrueSteam sanitization.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "Energy Star Rated", "value": "Yes"},
                {"field": "Sound Class", "value": "42 dBA Ultra Quiet"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '23.75"'},
                {"section": "Acoustics", "spec": "Noise Level", "value": "42 dBA"},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "238"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "101 lbs."},
            ],
            "features": [{"feature": "TrueSteam Sanitization", "description": "Reduces water spots and meets NSF sanitization."}],
            "assets": [{"url": make_svg_thumb("LDP6810SS", "Dishwashers")}],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LDP6810SS"}],
            "certifications": [{"name": "ENERGY STAR Certified"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LDP6810BD", "color": "Black Stainless"}], "recommended_packages": []},
        },
        {
            "sku": "LDT5678SS",
            "product_id": 901012,
            "brand_sku": "LDT5678SS",
            "brand_name": "LG",
            "name": 'LG 24" ADA-Ready Top Control Dishwasher with QuadWash',
            "status": "Active",
            "category": "Dishwashers",
            "subcategory": "Dishwashers",
            "detail_category": "Built-In Dishwashers",
            "primary_image": make_svg_thumb("LDT5678SS", "Dishwashers"),
            "color": "PrintProof Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 849.0,
            "map_usd": 749.0,
            "retail_low_usd": 649.0,
            "retail_source": "Lowe's",
            "effective_price_usd": 849.0,
            "width_in": 23.75,
            "depth_in": 24.63,
            "height_in": 32.5,
            "weight_lbs": 81.0,
            "door_open_width_in": 23.75,
            "door_open_depth_in": 48.5,
            "clearance_text": '24" ADA low-height cabinet opening',
            "energy_kwh_yr": 258.0,
            "shipping_weight_lbs": 94.0,
            "cubic_feet": 15.8,
            "energy_star": 1,
            "ada_compliant": 1,
            "review_rating": 4.6,
            "review_count": 295,
            "product_url": "https://www.lg.com/us/dishwashers/lg-ldt5678ss",
            "short_description": "Quiet 44 dBA QuadWash dishwasher meeting ADA & ENERGY STAR multi-family specs.",
            "filters": [
                {"field": "Color", "value": "Stainless Steel"},
                {"field": "Energy Star Rated", "value": "Yes"},
                {"field": "ADA Compliant", "value": "Yes"},
                {"field": "Sound Class", "value": "44 dBA Quiet"},
            ],
            "specs": [
                {"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '23.75"'},
                {"section": "Acoustics", "spec": "Noise Level", "value": "44 dBA"},
                {"section": "Energy", "spec": "Energy Consumption (kWh/Year)", "value": "258"},
                {"section": "Shipping", "spec": "Shipping Weight", "value": "94 lbs."},
            ],
            "features": [{"feature": "QuadWash 4-Arm Spray", "description": "Multi-motion spray arms clean from every angle."}],
            "assets": [{"url": make_svg_thumb("LDT5678SS", "ADA Dishwasher")}],
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LDT5678SS"}],
            "certifications": [{"name": "ENERGY STAR Certified"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LDT5678BD", "color": "Black Stainless"}], "recommended_packages": []},
        },
    ]

    competitors: list[dict[str, Any]] = [
        {
            "sku": "GNE27JYMFS",
            "product_id": 989,
            "brand_sku": "GNE27JYMFS",
            "brand_name": "GE",
            "name": "GE 27.0 cu. ft. French-Door Refrigerator",
            "category": "Refrigeration",
            "subcategory": "Refrigerators",
            "detail_category": "French Door Refrigerators",
            "primary_image": make_svg_thumb("GNE27JYMFS", "Competitor Ref", "#475569"),
            "color": "Fingerprint Resistant Stainless",
            "built_in": "No",
            "msrp_usd": 2499.0,
            "map_usd": 2299.0,
            "width_in": 35.75,
            "depth_in": 35.875,
            "height_in": 69.875,
            "energy_star": 1,
            "filters": [{"field": "Color", "value": "Stainless Steel"}, {"field": "Energy Star Rated", "value": "Yes"}],
            "specs": [
                {"section": "Dimensions", "spec": "Overall Width", "value": "35.75 in."},
                {"section": "Dimensions", "spec": "Overall Depth", "value": "35.875 in."},
            ],
            "product_url": "https://www.geappliances.com",
        },
        {
            "sku": "JVW5301SJSS",
            "product_id": 947,
            "brand_sku": "JVW5301SJSS",
            "brand_name": "GE",
            "name": 'GE 30" Wall-Mount Pyramid Chimney Hood',
            "category": "Cooking",
            "subcategory": "Vent Hoods",
            "detail_category": "Wall & Chimney Hoods",
            "primary_image": make_svg_thumb("JVW5301SJSS", "Competitor Ref", "#475569"),
            "color": "Stainless Steel",
            "built_in": "Yes",
            "msrp_usd": 699.0,
            "map_usd": 649.0,
            "width_in": 30.0,
            "depth_in": 19.5,
            "height_in": 38.0,
            "energy_star": 0,
            "filters": [{"field": "Color", "value": "Stainless Steel"}, {"field": "CFM", "value": "300 - 400"}],
            "specs": [{"section": "Dimensions", "spec": "Width", "value": "30 in."}, {"section": "Performance", "spec": "CFM", "value": "350 CFM"}],
            "product_url": "https://www.geappliances.com",
        },
        {
            "sku": "RF29BB8600QL",
            "product_id": 900903,
            "brand_sku": "RF29BB8600QL",
            "brand_name": "Samsung",
            "name": "Samsung Bespoke 29 cu. ft. 4-Door French Door Refrigerator",
            "category": "Refrigeration",
            "subcategory": "Refrigerators",
            "detail_category": "French Door Refrigerators",
            "primary_image": make_svg_thumb("RF29BB8600QL", "Competitor Ref", "#475569"),
            "color": "Stainless Steel",
            "built_in": "No",
            "msrp_usd": 3199.0,
            "map_usd": 2899.0,
            "width_in": 35.75,
            "depth_in": 34.25,
            "height_in": 70.0,
            "energy_star": 1,
            "filters": [{"field": "Color", "value": "Stainless Steel"}, {"field": "Energy Star Rated", "value": "Yes"}],
            "specs": [{"section": "Dimensions", "spec": "Width", "value": "35.75 in."}],
            "product_url": "https://www.samsung.com",
        },
        {
            "sku": "WFW6605MC",
            "product_id": 900904,
            "brand_sku": "WFW6605MC",
            "brand_name": "Whirlpool",
            "name": "Whirlpool 5.0 cu. ft. Smart Front Load Washer",
            "category": "Washers & Dryers",
            "subcategory": "Washers",
            "detail_category": "Front Load Washers",
            "primary_image": make_svg_thumb("WFW6605MC", "Competitor Ref", "#475569"),
            "color": "Metallic Slate",
            "built_in": "No",
            "msrp_usd": 1149.0,
            "map_usd": 1049.0,
            "width_in": 27.0,
            "depth_in": 33.25,
            "height_in": 38.63,
            "energy_star": 1,
            "filters": [{"field": "Color", "value": "Black"}, {"field": "Energy Star Rated", "value": "Yes"}],
            "specs": [{"section": "Dimensions", "spec": "Width", "value": "27.0 in."}],
            "product_url": "https://www.whirlpool.com",
        },
    ]

    return lg_models, competitors


def derive_domain_attributes(item: dict[str, Any]) -> None:
    """Non-destructively derive noise_dba, fuel_type, and venting_type from filters/specs/name."""
    filters = item.get("filters") if isinstance(item.get("filters"), list) else []
    specs = item.get("specs") if isinstance(item.get("specs"), list) else []
    name = str(item.get("name") or "")
    detail_cat = str(item.get("detail_category") or "")
    cat = str(item.get("category") or "")

    if item.get("noise_dba") is None and cat == "Dishwashers":
        for s in specs:
            if isinstance(s, dict) and ("noise" in str(s.get("spec") or "").lower() or "decibel" in str(s.get("spec") or "").lower()):
                num = parse_number(s.get("value"))
                if num is not None and 25.0 <= num <= 65.0:
                    item["noise_dba"] = num
                    break
        if item.get("noise_dba") is None:
            m = re.search(r"(\d{2}(?:\.\d+)?)\s*dba\b", name, re.IGNORECASE)
            if m:
                item["noise_dba"] = float(m.group(1))

    if not item.get("fuel_type") and cat in ("Cooking", "Washers & Dryers"):
        for f in filters:
            if isinstance(f, dict) and str(f.get("field") or "").lower() == "fuel type" and f.get("value"):
                item["fuel_type"] = str(f["value"]).strip()
                break
        if not item.get("fuel_type"):
            hay = f"{name} {detail_cat}".lower()
            if "dual fuel" in hay:
                item["fuel_type"] = "Dual Fuel"
            elif "induction" in hay:
                item["fuel_type"] = "Induction"
            elif "gas" in hay:
                item["fuel_type"] = "Gas"
            elif "electric" in hay or "heat pump" in hay or "heatpump" in hay:
                item["fuel_type"] = "Electric"

    if not item.get("venting_type") and cat in ("Washers & Dryers", "Cooking"):
        for f in filters:
            if isinstance(f, dict) and str(f.get("field") or "").lower() in ("venting type", "ventilation") and f.get("value"):
                item["venting_type"] = str(f["value"]).strip()
                break
        if not item.get("venting_type"):
            hay = f"{name} {detail_cat}".lower()
            if "ventless" in hay or "heat pump" in hay or "heatpump" in hay:
                item["venting_type"] = "Ventless"
            elif "vented" in hay:
                item["venting_type"] = "Vented"


def upsert_lg_product(conn: sqlite3.Connection, item: dict[str, Any], synced_at: str) -> None:
    """Insert or replace one normalized LG product and refresh its filters/specs/FTS rows."""
    derive_domain_attributes(item)
    sku = str(item["sku"]).strip()
    item_role = infer_item_role(item)
    brand_tier = str(item.get("brand_tier") or infer_brand_tier(item.get("brand_name"))).strip().upper()
    eff_price = (
        item.get("effective_price_usd")
        or item.get("msrp_usd")
        or item.get("map_usd")
        or item.get("retail_low_usd")
    )
    conn.execute(
        """
        INSERT INTO lg_products (
            sku, product_id, brand_sku, brand_name, name, status, category, subcategory,
            detail_category, primary_image, color, built_in, msrp_usd, map_usd,
            retail_low_usd, retail_source, effective_price_usd,
            width_in, depth_in, height_in, weight_lbs,
            door_open_width_in, door_open_depth_in, clearance_text,
            energy_kwh_yr, shipping_weight_lbs, cubic_feet,
            energy_star, ada_compliant, noise_dba, fuel_type, venting_type,
            item_role, brand_tier, upc, discontinued_at, successor_sku,
            review_rating, review_count,
            product_url, short_description, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sku) DO UPDATE SET
            product_id=excluded.product_id, brand_sku=excluded.brand_sku, brand_name=excluded.brand_name,
            name=excluded.name, status=excluded.status, category=excluded.category,
            subcategory=excluded.subcategory, detail_category=excluded.detail_category,
            primary_image=excluded.primary_image, color=excluded.color, built_in=excluded.built_in,
            msrp_usd=COALESCE(excluded.msrp_usd, lg_products.msrp_usd),
            map_usd=COALESCE(excluded.map_usd, lg_products.map_usd),
            retail_low_usd=COALESCE(excluded.retail_low_usd, lg_products.retail_low_usd),
            retail_source=COALESCE(excluded.retail_source, lg_products.retail_source),
            effective_price_usd=COALESCE(excluded.effective_price_usd, lg_products.effective_price_usd),
            width_in=COALESCE(excluded.width_in, lg_products.width_in),
            depth_in=COALESCE(excluded.depth_in, lg_products.depth_in),
            height_in=COALESCE(excluded.height_in, lg_products.height_in),
            weight_lbs=COALESCE(excluded.weight_lbs, lg_products.weight_lbs),
            door_open_width_in=COALESCE(excluded.door_open_width_in, lg_products.door_open_width_in),
            door_open_depth_in=COALESCE(excluded.door_open_depth_in, lg_products.door_open_depth_in),
            clearance_text=COALESCE(excluded.clearance_text, lg_products.clearance_text),
            energy_kwh_yr=COALESCE(excluded.energy_kwh_yr, lg_products.energy_kwh_yr),
            shipping_weight_lbs=COALESCE(excluded.shipping_weight_lbs, lg_products.shipping_weight_lbs),
            cubic_feet=COALESCE(excluded.cubic_feet, lg_products.cubic_feet),
            energy_star=MAX(excluded.energy_star, lg_products.energy_star),
            ada_compliant=MAX(excluded.ada_compliant, lg_products.ada_compliant),
            noise_dba=COALESCE(excluded.noise_dba, lg_products.noise_dba),
            fuel_type=COALESCE(excluded.fuel_type, lg_products.fuel_type),
            venting_type=COALESCE(excluded.venting_type, lg_products.venting_type),
            item_role=COALESCE(excluded.item_role, lg_products.item_role),
            brand_tier=COALESCE(excluded.brand_tier, lg_products.brand_tier),
            upc=COALESCE(excluded.upc, lg_products.upc),
            discontinued_at=COALESCE(excluded.discontinued_at, lg_products.discontinued_at),
            successor_sku=COALESCE(excluded.successor_sku, lg_products.successor_sku),
            review_rating=excluded.review_rating, review_count=excluded.review_count,
            product_url=COALESCE(excluded.product_url, lg_products.product_url),
            short_description=COALESCE(excluded.short_description, lg_products.short_description),
            synced_at=excluded.synced_at
        """,
        (
            sku,
            item.get("product_id"),
            item.get("brand_sku") or sku,
            item.get("brand_name") or "LG",
            item["name"],
            item.get("status") or "Active",
            item.get("category"),
            item.get("subcategory"),
            item.get("detail_category"),
            item.get("primary_image"),
            item.get("color"),
            item.get("built_in") or "No",
            item.get("msrp_usd"),
            item.get("map_usd"),
            item.get("retail_low_usd"),
            item.get("retail_source"),
            eff_price,
            item.get("width_in"),
            item.get("depth_in"),
            item.get("height_in"),
            item.get("weight_lbs"),
            item.get("door_open_width_in"),
            item.get("door_open_depth_in"),
            item.get("clearance_text"),
            item.get("energy_kwh_yr"),
            item.get("shipping_weight_lbs"),
            item.get("cubic_feet"),
            1 if item.get("energy_star") else 0,
            1 if item.get("ada_compliant") else 0,
            item.get("noise_dba"),
            item.get("fuel_type"),
            item.get("venting_type"),
            item_role,
            brand_tier,
            item.get("upc"),
            item.get("discontinued_at"),
            item.get("successor_sku"),
            item.get("review_rating"),
            item.get("review_count") or 0,
            item.get("product_url"),
            item.get("short_description"),
            synced_at,
        ),
    )

    filters = item.get("filters") or []
    specs = item.get("specs") or []

    conn.execute("DELETE FROM lg_product_filters WHERE sku = ?", (sku,))
    conn.executemany(
        "INSERT INTO lg_product_filters (sku, field, value) VALUES (?, ?, ?)",
        [(sku, str(f.get("field", "")), str(f.get("value", ""))) for f in filters if f.get("field")],
    )

    conn.execute("DELETE FROM lg_product_specs WHERE sku = ?", (sku,))
    conn.executemany(
        "INSERT INTO lg_product_specs (sku, section, spec, value) VALUES (?, ?, ?, ?)",
        [(sku, str(s.get("section", "General")), str(s.get("spec", "")), str(s.get("value", ""))) for s in specs if s.get("spec")],
    )

    conn.execute(
        """
        INSERT INTO lg_product_details (
            sku, features_json, assets_json, documents_json, certifications_json, rebates_json, relations_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sku) DO UPDATE SET
            features_json=excluded.features_json, assets_json=excluded.assets_json,
            documents_json=excluded.documents_json, certifications_json=excluded.certifications_json,
            rebates_json=excluded.rebates_json, relations_json=excluded.relations_json
        """,
        (
            sku,
            json.dumps(item.get("features") or [], ensure_ascii=False),
            json.dumps(item.get("assets") or [], ensure_ascii=False),
            json.dumps(item.get("documents") or [], ensure_ascii=False),
            json.dumps(item.get("certifications") or [], ensure_ascii=False),
            json.dumps(item.get("rebates") or [], ensure_ascii=False),
            json.dumps(item.get("relations") or {}, ensure_ascii=False),
        ),
    )

    search_tokens = " ".join(
        part for part in (
            item.get("short_description") or "",
            item.get("clearance_text") or "",
            " ".join(f"{f.get('field', '')} {f.get('value', '')}" for f in filters),
            " ".join(f"{s.get('spec', '')} {s.get('value', '')}" for s in specs),
            " ".join(f.get("feature", "") for f in (item.get("features") or [])),
        ) if part
    )
    conn.execute("DELETE FROM lg_products_fts WHERE sku = ?", (sku,))
    conn.execute(
        """
        INSERT INTO lg_products_fts (sku, name, category, subcategory, detail_category, color, search_text)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            sku,
            item["name"],
            item.get("category") or "",
            item.get("subcategory") or "",
            item.get("detail_category") or "",
            item.get("color") or "",
            search_tokens,
        ),
    )


def upsert_rebate(conn: sqlite3.Connection, rebate: dict[str, Any], synced_at: str) -> None:
    """Persist one manufacturer rebate record with its eligible SKU list."""
    rid = int(rebate.get("id") or rebate.get("rebate_id") or 0)
    if not rid:
        return
    list_sku = [str(s.get("sku")).strip() for s in (rebate.get("list_sku") or []) if isinstance(s, dict) and s.get("sku")]
    conn.execute(
        """
        INSERT INTO lg_rebates (
            rebate_id, name, source, type, promo_message, url, web_url,
            start_date, end_date, postmark_date, sku_list_json, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(rebate_id) DO UPDATE SET
            name=excluded.name, source=excluded.source, type=excluded.type,
            promo_message=excluded.promo_message, url=excluded.url, web_url=excluded.web_url,
            start_date=excluded.start_date, end_date=excluded.end_date,
            postmark_date=excluded.postmark_date, sku_list_json=excluded.sku_list_json,
            synced_at=excluded.synced_at
        """,
        (
            rid,
            str(rebate.get("name") or "LG Promotional Rebate"),
            rebate.get("source"),
            rebate.get("type"),
            rebate.get("promo_message"),
            rebate.get("url"),
            rebate.get("web_url"),
            rebate.get("start_date"),
            rebate.get("end_date"),
            rebate.get("postmark_date"),
            json.dumps(list_sku, ensure_ascii=False),
            synced_at,
        ),
    )


def upsert_competitor_ref(conn: sqlite3.Connection, item: dict[str, Any], synced_at: str) -> None:
    """Insert or replace one competitor reference product into competitor_refs ONLY."""
    sku = str(item["sku"]).strip()
    conn.execute(
        """
        INSERT INTO competitor_refs (
            sku, product_id, brand_sku, brand_name, name, category, subcategory, detail_category,
            primary_image, color, built_in, msrp_usd, map_usd, width_in, depth_in, height_in,
            energy_star, filters_json, specs_json, product_url, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sku) DO UPDATE SET
            product_id=excluded.product_id, brand_sku=excluded.brand_sku, brand_name=excluded.brand_name,
            name=excluded.name, category=excluded.category, subcategory=excluded.subcategory,
            detail_category=excluded.detail_category, primary_image=excluded.primary_image,
            color=excluded.color, built_in=excluded.built_in, msrp_usd=excluded.msrp_usd,
            map_usd=excluded.map_usd, width_in=excluded.width_in, depth_in=excluded.depth_in,
            height_in=excluded.height_in, energy_star=excluded.energy_star,
            filters_json=excluded.filters_json, specs_json=excluded.specs_json,
            product_url=excluded.product_url, synced_at=excluded.synced_at
        """,
        (
            sku,
            item.get("product_id"),
            item.get("brand_sku") or sku,
            item["brand_name"],
            item["name"],
            item.get("category"),
            item.get("subcategory"),
            item.get("detail_category"),
            item.get("primary_image"),
            item.get("color"),
            item.get("built_in") or "No",
            item.get("msrp_usd"),
            item.get("map_usd"),
            item.get("width_in"),
            item.get("depth_in"),
            item.get("height_in"),
            1 if item.get("energy_star") else 0,
            json.dumps(item.get("filters") or [], ensure_ascii=False),
            json.dumps(item.get("specs") or [], ensure_ascii=False),
            item.get("product_url"),
            synced_at,
        ),
    )


def seed_builtin_db(db_path: str | Path) -> dict[str, int]:
    """Populate SQLite with curated NA LG B2B + Competitor Reference rows using 0 API hits."""
    conn = init_db(db_path)
    try:
        synced_at = datetime.now(timezone.utc).isoformat()
        lg_models, competitors = get_builtin_seed_data()
        for item in lg_models:
            upsert_lg_product(conn, item, synced_at)
        for comp in competitors:
            upsert_competitor_ref(conn, comp, synced_at)
        upsert_rebate(
            conn,
            {
                "id": 901,
                "name": "LG Appliances ThinQ Extended Warranty",
                "source": "Manufacturer",
                "type": "Mail-In",
                "promo_message": "Enjoy a 2-Year Limited Warranty at no cost on select LG appliances via the LG ThinQ app.",
                "url": "https://assets.skulytics.io/assets/docs/rebate-EZt6hS2DaaKn7b5.pdf",
                "web_url": "https://www.lgoffers.com/Home",
                "start_date": "4/9/2026",
                "end_date": "12/31/2026",
                "postmark_date": "12/31/2026",
                "list_sku": [{"sku": m["sku"]} for m in lg_models if m.get("rebates")],
            },
            synced_at,
        )
        conn.execute(
            "INSERT INTO sync_meta (key, value) VALUES ('last_seed_source', 'builtin') "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value"
        )
        conn.commit()
        return {"lg_products": len(lg_models), "competitor_refs": len(competitors)}
    finally:
        conn.close()


def normalize_skulytics_product(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize a Skulytics /v3/e-commerce/product record into flat SQLite fields."""
    attrs = raw.get("attributes") if isinstance(raw.get("attributes"), dict) else {}
    meas = attrs.get("measurements") if isinstance(attrs.get("measurements"), dict) else {}
    color_obj = raw.get("color") if isinstance(raw.get("color"), dict) else {}
    brand_obj = raw.get("brand") if isinstance(raw.get("brand"), dict) else {}
    cat_obj = raw.get("category") if isinstance(raw.get("category"), dict) else {}
    sub_obj = raw.get("subcategory") if isinstance(raw.get("subcategory"), dict) else {}
    det_obj = raw.get("detail_category") if isinstance(raw.get("detail_category"), dict) else {}
    desc_obj = raw.get("descriptions") if isinstance(raw.get("descriptions"), dict) else {}
    filters = raw.get("filter") if isinstance(raw.get("filter"), list) else []

    energy_star = any(
        str(f.get("field", "")).lower() == "energy star rated" and str(f.get("value", "")).lower() in {"yes", "true", "1"}
        for f in filters if isinstance(f, dict)
    )
    ada_compliant = any(
        "ada" in str(f.get("field", "")).lower() and str(f.get("value", "")).lower() in {"yes", "true", "1"}
        for f in filters if isinstance(f, dict)
    )
    built_in_val = attrs.get("built_in") or (
        "Yes"
        if any(
            str(f.get("field", "")).lower() in {"installation", "installation depth"}
            and any(k in str(f.get("value", "")).lower() for k in ("built", "counter", "slide"))
            for f in filters if isinstance(f, dict)
        )
        else "No"
    )
    color = (
        color_obj.get("standardized_color")
        or color_obj.get("brand_color")
        or next((f.get("value") for f in filters if isinstance(f, dict) and str(f.get("field", "")).lower() == "color"), None)
    )
    certs: list[dict[str, str]] = []
    if energy_star:
        certs.append({"name": "ENERGY STAR Certified"})
    if ada_compliant:
        certs.append({"name": "ADA Compliant"})

    brand_name = brand_obj.get("brand_name") or "LG"
    subcat_name = sub_obj.get("subcategory_name")
    detcat_name = det_obj.get("detail_category_name")
    raw_status = str(raw.get("status") or "").strip() or "Active"
    successor_sku = _extract_replaced_sku(raw.get("replaced_sku"))

    return {
        "sku": str(raw.get("sku") or raw.get("brand_sku") or "").strip(),
        "product_id": raw.get("product_id"),
        "brand_sku": raw.get("brand_sku") or raw.get("sku"),
        "brand_name": brand_name,
        "name": str(raw.get("name") or raw.get("brand_sku") or "Unnamed Model").strip(),
        "status": raw_status,
        "category": cat_obj.get("category_name"),
        "subcategory": subcat_name,
        "detail_category": detcat_name,
        "primary_image": raw.get("primary_image"),
        "color": color,
        "built_in": built_in_val,
        "msrp_usd": None,
        "map_usd": None,
        "retail_low_usd": None,
        "retail_source": None,
        "effective_price_usd": None,
        "width_in": parse_number(meas.get("width")),
        "depth_in": parse_number(meas.get("depth")),
        "height_in": parse_number(meas.get("height")),
        "weight_lbs": parse_number(meas.get("weight")),
        "door_open_width_in": None,
        "door_open_depth_in": None,
        "clearance_text": None,
        "energy_kwh_yr": None,
        "shipping_weight_lbs": None,
        "cubic_feet": None,
        "energy_star": 1 if energy_star else 0,
        "ada_compliant": 1 if ada_compliant else 0,
        "item_role": infer_item_role({"subcategory": subcat_name, "detail_category": detcat_name}),
        "brand_tier": infer_brand_tier(brand_name),
        "upc": str(raw.get("upc")).strip() if raw.get("upc") else None,
        "discontinued_at": None,
        "successor_sku": successor_sku,
        "review_rating": None,
        "review_count": 0,
        "product_url": raw.get("link"),
        "short_description": desc_obj.get("short_description") or desc_obj.get("long_description"),
        "filters": [f for f in filters if isinstance(f, dict)],
        "specs": [],
        "features": [],
        "assets": [],
        "documents": [],
        "certifications": certs,
        "rebates": [],
        "relations": raw.get("relations") if isinstance(raw.get("relations"), dict) else {},
    }


def apply_status_to_item(item: dict[str, Any], status_record: dict[str, Any]) -> None:
    """Parse nested markets[0].country.zipcodes[0].status & date_discontinued from /v3/e-commerce/product/status."""
    if isinstance(status_record.get("date_discontinued"), str) and status_record["date_discontinued"].strip():
        item["discontinued_at"] = status_record["date_discontinued"].strip()
    if isinstance(status_record.get("status"), str) and status_record["status"].strip():
        item["status"] = status_record["status"].strip()
        return
    for mkt in status_record.get("markets") or []:
        if not isinstance(mkt, dict):
            continue
        country = mkt.get("country") if isinstance(mkt.get("country"), dict) else {}
        for zc in country.get("zipcodes") or []:
            if isinstance(zc, dict) and zc.get("status"):
                item["status"] = str(zc["status"]).strip()
                if zc.get("date_discontinued") and not item.get("discontinued_at"):
                    item["discontinued_at"] = str(zc["date_discontinued"]).strip()
                return


_DIM_NOISE_TOKENS = (
    "cutout", "cut-out", "shipping", "carton", "box", "package", "packaging",
    "interior", "cavity", "rack", "drawer", "shelf", "tray", "cord", "hose",
    "clearance", "opening", "pedestal", "riser", "minimum", "maximum", "door swing",
)


def extract_prioritized_dimensions(
    specs_rows: list[dict[str, Any]],
    category: str | None = None,
    existing_width_in: float | None = None,
) -> dict[str, float]:
    """Extract cabinet W/D/H and 90-degree door-open dims from specs, preferring overall/hinge/handle entries."""
    best: dict[str, tuple[int, float]] = {}

    def _consider(key: str, prio: int, val: float) -> None:
        prev = best.get(key)
        if prev is None or prio > prev[0]:
            best[key] = (prio, val)

    cat_lower = str(category or "").strip().lower()
    inferred_w = existing_width_in

    for s in specs_rows:
        if not isinstance(s, dict):
            continue
        sname = " ".join(str(s.get("spec") or "").lower().split())
        if not sname or any(tok in sname for tok in _DIM_NOISE_TOKENS):
            continue
        val = parse_number(s.get("value"))
        if val is None or val <= 0:
            continue

        is_door_open = ("door open" in sname) or ("90" in sname and ("width" in sname or "depth" in sname))
        if is_door_open:
            if "width" in sname and 12 <= val <= 80:
                _consider("door_open_width_in", 3 if "90" in sname else 2, val)
            elif "depth" in sname and 15 <= val <= 80:
                _consider("door_open_depth_in", 3 if "90" in sname else 2, val)
            continue

        if "width" in sname and 12 <= val <= 54:
            prio = 4 if sname in ("width", "overall width", "product width", "cabinet width", "unit width") else 2
            _consider("width_in", prio, val)
            if inferred_w is None:
                inferred_w = val
        elif "depth" in sname and "length" not in sname:
            max_d = 40.0 if "refriger" in cat_lower else 42.0
            if 12 <= val <= max_d:
                if (
                    "depth with handle" in sname
                    or "depth (with handle" in sname
                    or "depth (including handle" in sname
                    or sname in ("overall depth", "product depth", "depth", "unit depth")
                ):
                    prio = 4
                elif (
                    "without handle" in sname
                    or "excluding handle" in sname
                    or "depth with door" in sname
                ):
                    prio = 3
                else:
                    prio = 2
                _consider("depth_in", prio, val)
        elif "height" in sname:
            min_h = 28.0 if "dishwasher" in cat_lower else 10.0
            if "refriger" in cat_lower and (inferred_w or best.get("width_in", (0, 0.0))[1]) >= 27.0:
                min_h = 50.0
            if min_h <= val <= 85.0:
                if (
                    "to top of hinge" in sname
                    or "with hinge" in sname
                    or sname in ("overall height", "product height", "height", "unit height")
                ):
                    prio = 4
                elif "to top of case" in sname or "cabinet height" in sname:
                    prio = 3
                else:
                    prio = 2
                _consider("height_in", prio, val)

    return {k: v for k, (_p, v) in best.items()}


def apply_specs_to_item(item: dict[str, Any], specs_rows: list[dict[str, Any]]) -> None:
    """Attach /product/specs entries and extract clearances, door-open dims, kWh, and freight."""
    cleaned = [s for s in specs_rows if isinstance(s, dict) and s.get("spec")]
    item["specs"] = cleaned
    prio_dims = extract_prioritized_dimensions(
        cleaned,
        category=item.get("category"),
        existing_width_in=item.get("width_in"),
    )
    for dim_k, dim_v in prio_dims.items():
        item[dim_k] = dim_v

    for s in cleaned:
        spec_name = str(s.get("spec", "")).lower()
        val_str = str(s.get("value") or "").strip()
        val = parse_number(val_str)

        if "ada compliant" in spec_name and val_str.lower() in ("yes", "true", "1"):
            item["ada_compliant"] = 1
            continue
        if "installation clearance" in spec_name and val_str:
            item["clearance_text"] = val_str
            continue
        if val is None:
            continue

        if "energy consumption" in spec_name or "kwh" in spec_name:
            item["energy_kwh_yr"] = val
        elif "shipping weight" in spec_name and item.get("shipping_weight_lbs") is None:
            item["shipping_weight_lbs"] = val
        elif "cubic feet" in spec_name and item.get("cubic_feet") is None:
            item["cubic_feet"] = val
        elif item.get("weight_lbs") is None and "weight" in spec_name and "shipping" not in spec_name and "dimensional" not in spec_name:
            item["weight_lbs"] = val


def apply_price_to_item(item: dict[str, Any], price_record: dict[str, Any]) -> None:
    """Attach MSRP/MAP/LRP and lowest retail competitor_price.lap from /v3/e-commerce/product/price."""
    price = price_record.get("price") if isinstance(price_record.get("price"), dict) else {}
    mfr = price.get("manufacturer_price") if isinstance(price.get("manufacturer_price"), dict) else {}
    msrp = mfr.get("msrp", {}).get("price") if isinstance(mfr.get("msrp"), dict) else None
    map_p = mfr.get("map", {}).get("price") if isinstance(mfr.get("map"), dict) else None
    lrp_list = mfr.get("lrp") if isinstance(mfr.get("lrp"), list) else []
    lrp_p = next((entry.get("price") for entry in lrp_list if isinstance(entry, dict) and isinstance(entry.get("price"), (int, float)) and entry.get("price") > 0), None)

    if isinstance(msrp, (int, float)) and msrp > 0:
        item["msrp_usd"] = float(msrp)
    if isinstance(map_p, (int, float)) and map_p > 0:
        item["map_usd"] = float(map_p)

    lap = ((price.get("competitor_price") or {}).get("lap") or {}) if isinstance(price.get("competitor_price"), dict) else {}
    best_retail: tuple[float, str] | None = None
    for key, label in _RETAILER_LABELS.items():
        node = lap.get(key)
        p = node.get("price") if isinstance(node, dict) else None
        if isinstance(p, (int, float)) and p > 0:
            if best_retail is None or float(p) < best_retail[0]:
                best_retail = (float(p), label)

    if best_retail is not None:
        item["retail_low_usd"], item["retail_source"] = best_retail

    item["effective_price_usd"] = (
        item.get("msrp_usd")
        or item.get("map_usd")
        or (float(lrp_p) if lrp_p else None)
        or item.get("retail_low_usd")
    )


def sanitize_documents(docs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Filter out malformed Skulytics doc URLs ending in a bare trailing dot."""
    clean: list[dict[str, Any]] = []
    for d in docs:
        if not isinstance(d, dict):
            continue
        url = str(d.get("url") or "").strip()
        if not url.startswith(("http://", "https://")) or url.endswith("."):
            continue
        clean.append(d)
    return clean


def apply_assets_to_item(item: dict[str, Any], rec: dict[str, Any]) -> None:
    """Attach gallery images/videos from /v3/e-commerce/product/assets."""
    imgs = rec.get("product_images") if isinstance(rec.get("product_images"), list) else []
    vids = rec.get("product_videos") if isinstance(rec.get("product_videos"), list) else []
    combined = [{"type": "image", "url": i.get("url")} for i in imgs if isinstance(i, dict) and i.get("url")]
    combined.extend({"type": "video", "url": v.get("url")} for v in vids if isinstance(v, dict) and v.get("url"))
    item["assets"] = combined
    if not item.get("primary_image") and rec.get("primary_image"):
        item["primary_image"] = rec["primary_image"]


class SkulyticsBudgetClient:
    """HTTP client enforcing strict per-run API hit caps."""

    def __init__(self, api_key: str, base_url: str, max_hits: int) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.max_hits = min(max_hits, TRIAL_MAX_HITS)
        self.hits = 0

    def get(self, client: httpx.Client, path: str, params: dict[str, Any]) -> dict[str, Any]:
        if self.hits >= self.max_hits:
            raise RuntimeError(f"Hit budget cap reached ({self.max_hits} hits)")
        self.hits += 1
        resp = client.get(
            f"{self.base_url}{path}",
            params={k: v for k, v in params.items() if v is not None},
            headers={"Accept": "application/json", "Authorization": f"Bearer {self.api_key}"},
        )
        resp.raise_for_status()
        return resp.json()


def build_sync_plan(
    categories: tuple[str, ...],
    pages_per_category: int,
    competitor_skus: tuple[str, ...],
    enrich_details: bool,
    date_added_from: str = DEFAULT_DATE_ADDED_FROM,
) -> dict[str, Any]:
    """Compute exact planned Skulytics API endpoints and estimated hit count."""
    base_product_hits = len(categories) * pages_per_category
    estimated_lg_skus = base_product_hits * 10
    price_batch_hits = max(1, (estimated_lg_skus + 9) // 10)
    specs_hits = base_product_hits
    status_hits = base_product_hits
    detail_hits = (base_product_hits * 5 + 1) if enrich_details else 0
    competitor_hits = len(competitor_skus) * 3
    total_est = base_product_hits + price_batch_hits + specs_hits + status_hits + detail_hits + competitor_hits
    return {
        "categories": list(categories),
        "pages_per_category": pages_per_category,
        "date_added_from": date_added_from,
        "competitor_skus": list(competitor_skus),
        "enrich_details": enrich_details,
        "estimated_hits": total_est,
        "endpoints": [
            "/v3/e-commerce/product",
            "/v3/e-commerce/product/status",
            "/v3/e-commerce/product/price",
            "/v3/e-commerce/product/specs",
            *(
                [
                    "/v3/e-commerce/product/features",
                    "/v3/e-commerce/product/assets",
                    "/v3/e-commerce/product/documents",
                    "/v3/e-commerce/product/certifications",
                    "/v3/e-commerce/product/rebates",
                    "/v3/e-commerce/product-reviews",
                ]
                if enrich_details
                else []
            ),
        ],
    }


def _is_record_fresh(synced_at: str | None, ttl_seconds: int, now_ts: float | None = None) -> bool:
    """Return True when cached record is valid. ttl_seconds <= 0 disables auto-expiration."""
    if ttl_seconds <= 0:
        return True
    raw = str(synced_at or "").strip()
    if not raw:
        return False
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return False
    ref_now = time.time() if now_ts is None else now_ts
    return (ref_now - parsed.timestamp()) <= float(ttl_seconds)


def prune_expired_records(
    conn: sqlite3.Connection,
    ttl_seconds: int = 0,
    now_ts: float | None = None,
) -> dict[str, Any]:
    """Retention lifecycle cleaner. Disabled (no-op) when ttl_seconds <= 0."""
    if ttl_seconds <= 0:
        return {"lg_products_pruned": 0, "competitor_refs_pruned": 0, "skipped": True}

    comp_rows = conn.execute("SELECT sku, synced_at FROM competitor_refs").fetchall()
    expired_comp = [r["sku"] for r in comp_rows if not _is_record_fresh(r["synced_at"], ttl_seconds, now_ts=now_ts)]
    comp_pruned = 0
    if expired_comp:
        placeholders = ",".join("?" for _ in expired_comp)
        conn.execute(f"DELETE FROM competitor_refs WHERE sku IN ({placeholders})", expired_comp)
        comp_pruned = len(expired_comp)

    lg_rows = conn.execute("SELECT sku, synced_at FROM lg_products").fetchall()
    expired_lg = [r["sku"] for r in lg_rows if not _is_record_fresh(r["synced_at"], ttl_seconds, now_ts=now_ts)]
    lg_pruned = 0
    if expired_lg:
        placeholders = ",".join("?" for _ in expired_lg)
        for tbl in ("lg_product_filters", "lg_product_specs", "lg_product_details", "lg_products_fts", "lg_products"):
            conn.execute(f"DELETE FROM {tbl} WHERE sku IN ({placeholders})", expired_lg)
        lg_pruned = len(expired_lg)

    return {"lg_products_pruned": lg_pruned, "competitor_refs_pruned": comp_pruned, "skipped": False}


def migrate_local_catalog_zero_hit(db_path: str | Path) -> dict[str, Any]:
    """Run non-destructive 0-hit local catalog migration: additive columns, ADA +15 fix, role/tier tags, hit counter."""
    conn = init_db(db_path)
    try:
        ada_before = int(conn.execute("SELECT COUNT(*) FROM lg_products WHERE ada_compliant = 1").fetchone()[0])
        ada_spec_skus = [
            r[0]
            for r in conn.execute(
                "SELECT DISTINCT sku FROM lg_product_specs WHERE LOWER(spec) LIKE '%ada%' AND LOWER(TRIM(value)) = 'yes'"
            ).fetchall()
        ]
        if ada_spec_skus:
            placeholders = ",".join("?" for _ in ada_spec_skus)
            conn.execute(f"UPDATE lg_products SET ada_compliant = 1 WHERE sku IN ({placeholders})", ada_spec_skus)
        ada_after = int(conn.execute("SELECT COUNT(*) FROM lg_products WHERE ada_compliant = 1").fetchone()[0])

        rows = conn.execute(
            "SELECT sku, subcategory, detail_category, name FROM lg_products"
        ).fetchall()
        acc_skus = [
            r["sku"]
            for r in rows
            if infer_item_role(
                {
                    "sku": r["sku"],
                    "subcategory": r["subcategory"],
                    "detail_category": r["detail_category"],
                    "name": r["name"],
                }
            ) == "ACCESSORY"
        ]
        conn.execute("UPDATE lg_products SET item_role = 'APPLIANCE'")
        if acc_skus:
            placeholders = ",".join("?" for _ in acc_skus)
            conn.execute(
                f"UPDATE lg_products SET item_role = 'ACCESSORY' WHERE sku IN ({placeholders})",
                acc_skus,
            )
        conn.execute(
            """
            UPDATE lg_products
            SET brand_tier = CASE
                WHEN LOWER(COALESCE(brand_name, '')) LIKE '%signature%' THEN 'SIGNATURE'
                WHEN LOWER(COALESCE(brand_name, '')) LIKE '%studio%' THEN 'STUDIO'
                ELSE 'CORE'
            END
            """
        )
        accessories_tagged = int(conn.execute("SELECT COUNT(*) FROM lg_products WHERE item_role = 'ACCESSORY'").fetchone()[0])

        successor_sku_normalized = 0
        succ_rows = conn.execute(
            "SELECT sku, successor_sku FROM lg_products WHERE successor_sku IS NOT NULL AND successor_sku != ''"
        ).fetchall()
        for sr in succ_rows:
            cur_val = sr["successor_sku"]
            cleaned = _extract_replaced_sku(cur_val)
            if cleaned != cur_val:
                conn.execute(
                    "UPDATE lg_products SET successor_sku = ? WHERE sku = ?",
                    (cleaned, sr["sku"]),
                )
                successor_sku_normalized += 1

        total_tracked = increment_cumulative_hits(conn, 0)
        conn.execute(
            "INSERT INTO sync_meta (key, value) VALUES ('last_zero_hit_migration', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (datetime.now(timezone.utc).isoformat(),),
        )
        conn.commit()
        return {
            "mode": "migrate_local_only",
            "api_hits_used": 0,
            "ada_before": ada_before,
            "ada_after": ada_after,
            "ada_recovered": max(0, ada_after - ada_before),
            "accessories_tagged": accessories_tagged,
            "successor_sku_normalized": successor_sku_normalized,
            "cumulative_api_hits_tracked": total_tracked,
        }
    finally:
        conn.close()


def sync_live_from_skulytics(
    db_path: str | Path,
    api_key: str,
    base_url: str = SKULYTICS_BASE_URL,
    categories: tuple[str, ...] = DEFAULT_CATEGORIES,
    pages_per_category: int = 1,
    competitor_skus: tuple[str, ...] = DEFAULT_COMPETITOR_SKUS,
    max_hits: int = 200,
    enrich_details: bool = True,
    date_added_from: str = DEFAULT_DATE_ADDED_FROM,
    cache_first: bool = True,
    retention_ttl_seconds: int = 0,
    include_reviews: bool = False,
) -> dict[str, Any]:
    """Pull rich LG master catalog across 10 endpoints + small competitor refs into SQLite."""
    if not api_key:
        raise ValueError("Missing Skulytics Public API Key (set SKULYTICS_API_KEY or config skulytics.apiKey).")

    conn = init_db(db_path)
    budget = SkulyticsBudgetClient(api_key=api_key, base_url=base_url, max_hits=max_hits)
    synced_at = datetime.now(timezone.utc).isoformat()
    lg_by_sku: dict[str, dict[str, Any]] = {}
    rebates_by_sku: dict[str, list[dict[str, Any]]] = {}
    comp_synced = 0
    comp_cache_hits = 0

    try:
        with httpx.Client(timeout=20.0) as client:
            if enrich_details and budget.hits < budget.max_hits:
                try:
                    reb_res = budget.get(
                        client,
                        "/v3/e-commerce/product/rebates",
                        {"product_type": "Appliances", "brand": "LG", "per_page": 10},
                    )
                    for reb in reb_res.get("data") or []:
                        if not isinstance(reb, dict):
                            continue
                        upsert_rebate(conn, reb, synced_at)
                        compact_reb = {
                            "rebate_id": reb.get("id"),
                            "name": reb.get("name"),
                            "source": reb.get("source"),
                            "type": reb.get("type"),
                            "promo_message": reb.get("promo_message"),
                            "url": reb.get("url"),
                            "web_url": reb.get("web_url"),
                            "start_date": reb.get("start_date"),
                            "end_date": reb.get("end_date"),
                        }
                        for entry in reb.get("list_sku") or []:
                            if isinstance(entry, dict) and entry.get("sku"):
                                rebates_by_sku.setdefault(str(entry["sku"]).strip(), []).append(compact_reb)
                except httpx.HTTPError:
                    pass

            for category in categories:
                for page in range(1, pages_per_category + 1):
                    if budget.hits >= budget.max_hits:
                        break
                    base_params: dict[str, Any] = {
                        "product_type": "Appliances",
                        "brand": "LG",
                        "category": category,
                        "has_image": "true",
                        "per_page": 10,
                        "page": page,
                    }
                    if date_added_from:
                        base_params["date_added_from"] = date_added_from

                    payload = budget.get(client, "/v3/e-commerce/product", base_params)
                    rows = payload.get("data") or []
                    if not rows and date_added_from and page == 1 and budget.hits < budget.max_hits:
                        base_params.pop("date_added_from", None)
                        payload = budget.get(client, "/v3/e-commerce/product", base_params)
                        rows = payload.get("data") or []
                    if not rows:
                        break

                    for raw in rows:
                        item = normalize_skulytics_product(raw)
                        if item["sku"]:
                            item["rebates"] = rebates_by_sku.get(item["sku"], [])
                            lg_by_sku[item["sku"]] = item

                    skus_page = [str(r.get("sku")).strip() for r in rows if r.get("sku")]
                    if not skus_page:
                        continue
                    sku_csv = ",".join(skus_page)

                    if budget.hits < budget.max_hits:
                        try:
                            price_res = budget.get(
                                client,
                                "/v3/e-commerce/product/price",
                                {"sku": sku_csv, "product_type": "Appliances", "zipcode": 63011},
                            )
                            for pr in price_res.get("data") or []:
                                sku = str(pr.get("sku") or "").strip()
                                if sku in lg_by_sku:
                                    apply_price_to_item(lg_by_sku[sku], pr)
                        except httpx.HTTPError:
                            pass

                    cat_params = {
                        "product_type": "Appliances",
                        "brand": "LG",
                        "category": category,
                        "per_page": 10,
                        "page": page,
                    }
                    if "date_added_from" in base_params:
                        cat_params["date_added_from"] = base_params["date_added_from"]

                    enrich_endpoints = [
                        ("/v3/e-commerce/product/specs", "specs"),
                        ("/v3/e-commerce/product/status", "status"),
                    ]
                    if enrich_details:
                        enrich_endpoints.extend([
                            ("/v3/e-commerce/product/features", "features"),
                            ("/v3/e-commerce/product/assets", "assets"),
                            ("/v3/e-commerce/product/documents", "documents"),
                            ("/v3/e-commerce/product/certifications", "certifications"),
                            *(
                                [("/v3/e-commerce/product-reviews", "reviews")]
                                if include_reviews
                                else []
                            ),
                        ])

                    for ep, kind in enrich_endpoints:
                        if budget.hits >= budget.max_hits:
                            break
                        try:
                            res = budget.get(client, ep, cat_params)
                            for rec in res.get("data") or []:
                                sku = str(rec.get("sku") or "").strip()
                                if sku not in lg_by_sku:
                                    continue
                                target = lg_by_sku[sku]
                                if kind == "specs":
                                    apply_specs_to_item(target, rec.get("product_specs") or [])
                                elif kind == "status":
                                    apply_status_to_item(target, rec)
                                elif kind == "features":
                                    target["features"] = rec.get("product_feature") or []
                                elif kind == "assets":
                                    apply_assets_to_item(target, rec)
                                elif kind == "documents":
                                    target["documents"] = sanitize_documents(rec.get("product_documents") or [])
                                elif kind == "certifications":
                                    certs = rec.get("product_certifications") or rec.get("certifications") or []
                                    if certs:
                                        target["certifications"] = certs
                                elif kind == "reviews":
                                    mr = rec.get("manufacturer_reviews") if isinstance(rec.get("manufacturer_reviews"), dict) else {}
                                    agg = mr.get("aggregate_rating")
                                    revs = mr.get("reviews") if isinstance(mr.get("reviews"), list) else []
                                    if isinstance(agg, (int, float)):
                                        target["review_rating"] = float(agg)
                                    if revs:
                                        target["review_count"] = len(revs)
                        except httpx.HTTPError:
                            continue

            for item in lg_by_sku.values():
                upsert_lg_product(conn, item, synced_at)

            # Curated competitor reference SKUs -> competitor_refs ONLY (cache-first when enabled)
            for comp_sku in competitor_skus:
                if cache_first:
                    cached_row = conn.execute(
                        "SELECT synced_at FROM competitor_refs WHERE UPPER(sku) = ? LIMIT 1",
                        (str(comp_sku).strip().upper(),),
                    ).fetchone()
                    if cached_row is not None and _is_record_fresh(cached_row["synced_at"], retention_ttl_seconds):
                        comp_cache_hits += 1
                        continue
                if budget.hits + 1 > budget.max_hits:
                    break
                try:
                    prod = budget.get(client, "/v3/e-commerce/product", {"sku": comp_sku, "matching_rule": "exact"})
                    rows = prod.get("data") or []
                    if not rows:
                        continue
                    comp_item = normalize_skulytics_product(rows[0])
                    if budget.hits < budget.max_hits:
                        try:
                            pr = budget.get(client, "/v3/e-commerce/product/price", {"sku": comp_sku})
                            for rec in pr.get("data") or []:
                                apply_price_to_item(comp_item, rec)
                        except httpx.HTTPError:
                            pass
                    if budget.hits < budget.max_hits:
                        try:
                            sp = budget.get(client, "/v3/e-commerce/product/specs", {"sku": comp_sku})
                            for rec in sp.get("data") or []:
                                apply_specs_to_item(comp_item, rec.get("product_specs") or [])
                        except httpx.HTTPError:
                            pass
                    comp_item["filters_json"] = json.dumps(comp_item.get("filters") or [])
                    comp_item["specs_json"] = json.dumps(comp_item.get("specs") or [])
                    upsert_competitor_ref(conn, comp_item, synced_at)
                    comp_synced += 1
                except httpx.HTTPError:
                    continue

        prune_summary = (
            prune_expired_records(conn, retention_ttl_seconds)
            if retention_ttl_seconds > 0
            else {"lg_products_pruned": 0, "competitor_refs_pruned": 0, "skipped": True}
        )
        conn.execute(
            "INSERT INTO sync_meta (key, value) VALUES ('last_live_sync', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (synced_at,),
        )
        increment_cumulative_hits(conn, budget.hits)
        conn.commit()
        return {
            "lg_products_synced": len(lg_by_sku),
            "competitor_refs_synced": comp_synced,
            "competitor_cache_hits_skipped": comp_cache_hits,
            "pruned": prune_summary,
            "api_hits_used": budget.hits,
            "max_hits": budget.max_hits,
        }
    finally:
        conn.close()


def _extract_missing_accessory_skus(conn: sqlite3.Connection, existing_lg: set[str]) -> list[str]:
    """Extract real LG OEM accessory SKUs from relations_json and specs (excluding non-UC7 vacuums)."""
    candidates: set[str] = set()
    for (raw_rel,) in conn.execute(
        "SELECT relations_json FROM lg_product_details WHERE relations_json IS NOT NULL AND relations_json != ''"
    ).fetchall():
        try:
            rel = json.loads(raw_rel)
        except ValueError:
            continue
        if not isinstance(rel, dict):
            continue
        for key in ("related_items", "accessories", "optional_accessories"):
            arr = rel.get(key) or []
            if not isinstance(arr, list):
                continue
            for entry in arr:
                sku = entry.get("sku") if isinstance(entry, dict) else (entry if isinstance(entry, str) else None)
                if not sku:
                    continue
                su = str(sku).strip().upper()
                if su and su.startswith(_ACCESSORY_SKU_PREFIXES) and not su.startswith(("A9", "S3")):
                    candidates.add(su)

    for row in conn.execute(
        """
        SELECT section, spec, value FROM lg_product_specs
        WHERE LOWER(COALESCE(section, '')) LIKE '%accessor%'
           OR LOWER(COALESCE(section, '')) LIKE '%option%'
           OR LOWER(COALESCE(spec, '')) LIKE '%pedestal%'
           OR LOWER(COALESCE(spec, '')) LIKE '%stacking%'
           OR LOWER(COALESCE(spec, '')) LIKE '%trim kit%'
           OR LOWER(COALESCE(spec, '')) LIKE '%filter%'
        """
    ).fetchall():
        val = str(row["value"] or "").upper()
        for m in re.findall(
            r"\b(?:WDP[0-9A-Z]{2,5}|WD[0-9]{2,3}[A-Z]{1,3}|KSTK[0-9A-Z]{1,3}|HSTK[0-9A-Z]{1,3}|"
            r"LT[0-9]{3,4}[A-Z]{0,3}|LK[0-9]{2,3}[A-Z]{1,3}|ADQ[0-9A-Z]{5,9}|383EEL[0-9A-Z]{4,6}|"
            r"3750EL[0-9A-Z]{4,6}|3911EZ[0-9A-Z]{4,6}|MK2030[A-Z]{2,4}|AGF[0-9A-Z]{5,8}|"
            r"LPK[0-9A-Z]{1,4}|WSTK[0-9A-Z]{1,3}|ESTK[0-9A-Z]{1,3}|PETK[0-9A-Z]{1,3})\b",
            val,
        ):
            candidates.add(m)

    return sorted(candidates - existing_lg)


def _extract_missing_package_skus(conn: sqlite3.Connection, existing_lg: set[str]) -> list[str]:
    """Extract LG SKUs referenced in recommended_packages that are not yet cached in lg_products."""
    candidates: set[str] = set()
    for (raw_rel,) in conn.execute(
        "SELECT relations_json FROM lg_product_details WHERE relations_json IS NOT NULL AND relations_json != ''"
    ).fetchall():
        try:
            rel = json.loads(raw_rel)
        except ValueError:
            continue
        if not isinstance(rel, dict):
            continue
        for pkg in rel.get("recommended_packages") or []:
            if isinstance(pkg, dict):
                if pkg.get("sku"):
                    candidates.add(str(pkg["sku"]).strip().upper())
                for m in (pkg.get("sku_list") or pkg.get("items") or pkg.get("products") or []):
                    s = m.get("sku") if isinstance(m, dict) else (m if isinstance(m, str) else None)
                    if s and str(s).strip():
                        candidates.add(str(s).strip().upper())
            elif isinstance(pkg, str) and pkg.strip():
                candidates.add(pkg.strip().upper())
    return sorted(s for s in (candidates - existing_lg) if not s.startswith(("A9", "S3")))


def _load_existing_rebates_map(conn: sqlite3.Connection) -> dict[str, list[dict[str, Any]]]:
    by_sku: dict[str, list[dict[str, Any]]] = {}
    for row in conn.execute(
        "SELECT rebate_id, name, source, type, promo_message, url, web_url, start_date, end_date, sku_list_json FROM lg_rebates"
    ).fetchall():
        compact = {
            "rebate_id": row["rebate_id"],
            "name": row["name"],
            "source": row["source"],
            "type": row["type"],
            "promo_message": row["promo_message"],
            "url": row["url"],
            "web_url": row["web_url"],
            "start_date": row["start_date"],
            "end_date": row["end_date"],
        }
        try:
            skus = json.loads(row["sku_list_json"] or "[]")
        except ValueError:
            skus = []
        for s in skus:
            if s:
                by_sku.setdefault(str(s).strip().upper(), []).append(compact)
    return by_sku


def _has_reliable_status(raw: dict[str, Any]) -> bool:
    st = str(raw.get("status") or "").strip().lower()
    return st in ("active", "discontinued", "inactive")


def _enrich_lg_items_batch(
    client: httpx.Client,
    budget: SkulyticsBudgetClient,
    conn: sqlite3.Connection,
    items_by_sku: dict[str, dict[str, Any]],
    *,
    synced_at: str,
    rebates_by_sku: dict[str, list[dict[str, Any]]],
    need_status_check: bool = True,
    active_uc7_only: bool = False,
    force_item_role: str | None = None,
    phase_counter: dict[str, int] | None = None,
    phase_key: str = "default",
    checkpoint_limit: int | None = None,
) -> list[dict[str, Any]]:
    """Enrich up to 10 LG items in place via status(optional), price, specs, documents, assets and commit."""
    if not items_by_sku:
        return []

    def _can_spend() -> bool:
        if budget.hits >= budget.max_hits:
            return False
        if checkpoint_limit is not None and budget.hits >= checkpoint_limit:
            return False
        return True

    def _call(ep: str, params: dict[str, Any]) -> dict[str, Any] | None:
        if not _can_spend():
            return None
        try:
            res = budget.get(client, ep, params)
            if phase_counter is not None:
                phase_counter[phase_key] = phase_counter.get(phase_key, 0) + 1
            return res
        except httpx.HTTPError:
            if phase_counter is not None:
                phase_counter[phase_key] = phase_counter.get(phase_key, 0) + 1
            return None

    sku_csv = ",".join(items_by_sku.keys())
    if need_status_check:
        st_res = _call("/v3/e-commerce/product/status", {"sku": sku_csv, "per_page": 10})
        if st_res:
            for rec in st_res.get("data") or []:
                su = str(rec.get("sku") or "").strip().upper()
                if su in items_by_sku:
                    apply_status_to_item(items_by_sku[su], rec)

    surviving: dict[str, dict[str, Any]] = {}
    for su, item in items_by_sku.items():
        if force_item_role:
            item["item_role"] = force_item_role
        else:
            item["item_role"] = infer_item_role(item)
        item["rebates"] = rebates_by_sku.get(su, [])
        if active_uc7_only:
            if str(item.get("status") or "Active").strip().lower() != "active":
                continue
            cat = str(item.get("category") or "").strip()
            if item["item_role"] == "APPLIANCE" and cat not in _LG_UC7_CATEGORIES:
                continue
            if item["item_role"] == "ACCESSORY" and cat and cat not in _LG_UC7_CATEGORIES and "laundry" not in str(item.get("subcategory") or "").lower() and "refrigerat" not in str(item.get("subcategory") or "").lower() and "cook" not in str(item.get("subcategory") or "").lower():
                continue
        surviving[su] = item

    if not surviving:
        return []

    surv_csv = ",".join(surviving.keys())
    pr_res = _call("/v3/e-commerce/product/price", {"sku": surv_csv, "product_type": "Appliances", "zipcode": 63011})
    if pr_res:
        for rec in pr_res.get("data") or []:
            su = str(rec.get("sku") or "").strip().upper()
            if su in surviving:
                apply_price_to_item(surviving[su], rec)

    sp_res = _call("/v3/e-commerce/product/specs", {"sku": surv_csv, "per_page": 10})
    if sp_res:
        for rec in sp_res.get("data") or []:
            su = str(rec.get("sku") or "").strip().upper()
            if su in surviving:
                apply_specs_to_item(surviving[su], rec.get("product_specs") or [])

    doc_res = _call("/v3/e-commerce/product/documents", {"sku": surv_csv, "per_page": 10})
    if doc_res:
        for rec in doc_res.get("data") or []:
            su = str(rec.get("sku") or "").strip().upper()
            if su in surviving:
                surviving[su]["documents"] = sanitize_documents(rec.get("product_documents") or [])

    ast_res = _call("/v3/e-commerce/product/assets", {"sku": surv_csv, "per_page": 10})
    if ast_res:
        for rec in ast_res.get("data") or []:
            su = str(rec.get("sku") or "").strip().upper()
            if su in surviving:
                apply_assets_to_item(surviving[su], rec)

    saved: list[dict[str, Any]] = []
    for item in surviving.values():
        upsert_lg_product(conn, item, synced_at)
        saved.append(item)
    conn.commit()
    return saved


def _fetch_lg_skus_6ep(
    client: httpx.Client,
    budget: SkulyticsBudgetClient,
    conn: sqlite3.Connection,
    skus: list[str],
    *,
    synced_at: str,
    rebates_by_sku: dict[str, list[dict[str, Any]]],
    existing_lg: set[str],
    active_uc7_only: bool = False,
    force_item_role: str | None = None,
    phase_counter: dict[str, int] | None = None,
    phase_key: str = "default",
    checkpoint_limit: int | None = None,
) -> list[dict[str, Any]]:
    """Fetch uncached LG SKUs in 10-SKU chunks using up to 6 endpoints (no product-reviews)."""
    all_saved: list[dict[str, Any]] = []
    pending = [s.strip().upper() for s in skus if s and s.strip().upper() not in existing_lg]
    for idx in range(0, len(pending), 10):
        chunk = pending[idx : idx + 10]
        if not chunk:
            continue
        if budget.hits >= budget.max_hits or (checkpoint_limit is not None and budget.hits >= checkpoint_limit):
            break
        try:
            prod_res = budget.get(
                client,
                "/v3/e-commerce/product",
                {"sku": ",".join(chunk), "per_page": 10},
            )
            if phase_counter is not None:
                phase_counter[phase_key] = phase_counter.get(phase_key, 0) + 1
        except httpx.HTTPError:
            if phase_counter is not None:
                phase_counter[phase_key] = phase_counter.get(phase_key, 0) + 1
            continue

        raw_rows = prod_res.get("data") or []
        if not raw_rows:
            continue
        batch_items: dict[str, dict[str, Any]] = {}
        need_status = False
        for raw in raw_rows:
            if not _has_reliable_status(raw):
                need_status = True
            item = normalize_skulytics_product(raw)
            su = item["sku"].strip().upper()
            if su:
                item["sku"] = su
                batch_items[su] = item

        saved = _enrich_lg_items_batch(
            client,
            budget,
            conn,
            batch_items,
            synced_at=synced_at,
            rebates_by_sku=rebates_by_sku,
            need_status_check=need_status,
            active_uc7_only=active_uc7_only,
            force_item_role=force_item_role,
            phase_counter=phase_counter,
            phase_key=phase_key,
            checkpoint_limit=checkpoint_limit,
        )
        for s_item in saved:
            existing_lg.add(s_item["sku"].upper())
        all_saved.extend(saved)
    return all_saved


def run_wave_b_sync(
    db_path: str | Path,
    api_key: str,
    base_url: str = SKULYTICS_BASE_URL,
    max_api_hits: int = 1000,
    baseline_hits_offset: int = 1040,
) -> dict[str, Any]:
    """Execute Wave B + B+ offline targeted pre-caching within <= 1,000 API hits (0 reviews)."""
    if not api_key:
        raise ValueError("Missing Skulytics Public API Key (set SKULYTICS_API_KEY or config skulytics.apiKey).")

    effective_cap = min(max(1, int(max_api_hits)), 1000)
    conn = init_db(db_path)
    budget = SkulyticsBudgetClient(api_key=api_key, base_url=base_url, max_hits=effective_cap)
    synced_at = datetime.now(timezone.utc).isoformat()
    phase_hits: dict[str, int] = {
        "p1a_accessories": 0,
        "p1b_eol_1hop_2hop": 0,
        "p1c_studio_signature": 0,
        "p2_luxury_competitors": 0,
        "p3_package_backfill": 0,
        "p4_builder_compact": 0,
    }
    stats: dict[str, Any] = {
        "accessories_synced": 0,
        "eol_1hop_backfilled": 0,
        "eol_2hop_successors_synced": 0,
        "studio_synced": 0,
        "signature_synced": 0,
        "luxury_probe_totals": {},
        "luxury_competitors_synced": 0,
        "package_skus_synced": 0,
        "builder_compact_synced": 0,
    }

    try:
        baseline_synced = sync_baseline_hits_offset(conn, baseline_hits_offset)
        conn.commit()
        existing_lg = {r[0].upper() for r in conn.execute("SELECT sku FROM lg_products").fetchall()}
        existing_comp = {r[0].upper() for r in conn.execute("SELECT sku FROM competitor_refs").fetchall()}
        rebates_by_sku = _load_existing_rebates_map(conn)

        with httpx.Client(timeout=25.0) as client:
            # Priority 1A: Go #3 Real LG OEM Accessories
            missing_acc = _extract_missing_accessory_skus(conn, existing_lg)
            acc_saved = _fetch_lg_skus_6ep(
                client,
                budget,
                conn,
                missing_acc,
                synced_at=synced_at,
                rebates_by_sku=rebates_by_sku,
                existing_lg=existing_lg,
                active_uc7_only=False,
                force_item_role="ACCESSORY",
                phase_counter=phase_hits,
                phase_key="p1a_accessories",
            )
            stats["accessories_synced"] = len(acc_saved)

            # Priority 1B: Go #5 Discontinued 70 SKUs 1-Hop backfill + Active 2-Hop successor_sku fetch
            disc_skus = [
                str(r[0]).strip().upper()
                for r in conn.execute(
                    "SELECT sku FROM lg_products WHERE LOWER(COALESCE(status, '')) LIKE '%discontinu%'"
                ).fetchall()
            ]
            discovered_successors: list[str] = []
            seen_succ: set[str] = set()
            for idx in range(0, len(disc_skus), 10):
                chunk = disc_skus[idx : idx + 10]
                if budget.hits + 2 > budget.max_hits:
                    break
                prod_map: dict[str, dict[str, Any]] = {}
                try:
                    pr = budget.get(client, "/v3/e-commerce/product", {"sku": ",".join(chunk), "per_page": 10})
                    phase_hits["p1b_eol_1hop_2hop"] += 1
                    for rec in pr.get("data") or []:
                        su = str(rec.get("sku") or "").strip().upper()
                        if su:
                            prod_map[su] = rec
                except httpx.HTTPError:
                    phase_hits["p1b_eol_1hop_2hop"] += 1

                st_map: dict[str, dict[str, Any]] = {}
                try:
                    sr = budget.get(client, "/v3/e-commerce/product/status", {"sku": ",".join(chunk), "per_page": 10})
                    phase_hits["p1b_eol_1hop_2hop"] += 1
                    for rec in sr.get("data") or []:
                        su = str(rec.get("sku") or "").strip().upper()
                        if su:
                            st_map[su] = rec
                except httpx.HTTPError:
                    phase_hits["p1b_eol_1hop_2hop"] += 1

                for su in chunk:
                    raw_p = prod_map.get(su) or {}
                    raw_s = st_map.get(su) or {}
                    rep = _extract_replaced_sku(raw_p.get("replaced_sku"))
                    upc = str(raw_p.get("upc") or "").strip() or None
                    tmp_st: dict[str, Any] = {"status": "Discontinued", "discontinued_at": None}
                    apply_status_to_item(tmp_st, raw_s)
                    conn.execute(
                        """
                        UPDATE lg_products
                        SET status = COALESCE(?, status),
                            discontinued_at = COALESCE(?, discontinued_at),
                            successor_sku = COALESCE(?, successor_sku),
                            upc = COALESCE(?, upc),
                            synced_at = ?
                        WHERE UPPER(sku) = ?
                        """,
                        (tmp_st.get("status"), tmp_st.get("discontinued_at"), rep, upc, synced_at, su),
                    )
                    stats["eol_1hop_backfilled"] += 1
                    if rep and rep not in existing_lg and rep not in seen_succ:
                        seen_succ.add(rep)
                        discovered_successors.append(rep)
                conn.commit()

            succ_saved = _fetch_lg_skus_6ep(
                client,
                budget,
                conn,
                discovered_successors[:40],
                synced_at=synced_at,
                rebates_by_sku=rebates_by_sku,
                existing_lg=existing_lg,
                active_uc7_only=True,
                phase_counter=phase_hits,
                phase_key="p1b_eol_1hop_2hop",
            )
            stats["eol_2hop_successors_synced"] = len(succ_saved)

            # Priority 1C: Go #6 LG Studio & LG Signature (Active UC7 categories + accessories tagged)
            for brand_label, stat_key in (("LG Studio", "studio_synced"), ("LG Signature", "signature_synced")):
                page = 1
                while budget.hits < budget.max_hits:
                    try:
                        res = budget.get(
                            client,
                            "/v3/e-commerce/product",
                            {"product_type": "Appliances", "brand": brand_label, "per_page": 10, "page": page},
                        )
                        phase_hits["p1c_studio_signature"] += 1
                    except httpx.HTTPError:
                        phase_hits["p1c_studio_signature"] += 1
                        break
                    rows = res.get("data") or []
                    if not rows:
                        break
                    candidates: dict[str, dict[str, Any]] = {}
                    need_status = False
                    for raw in rows:
                        item = normalize_skulytics_product(raw)
                        su = item["sku"].strip().upper()
                        if not su:
                            continue
                        item["sku"] = su
                        cat = str(item.get("category") or "").strip()
                        role = infer_item_role(item)
                        if role == "APPLIANCE" and cat not in _LG_UC7_CATEGORIES:
                            continue
                        if "air purifier" in str(item.get("subcategory") or "").lower() or "vacuum" in str(item.get("subcategory") or "").lower():
                            continue
                        if not _has_reliable_status(raw):
                            need_status = True
                        if su not in existing_lg:
                            candidates[su] = item
                    if candidates:
                        saved = _enrich_lg_items_batch(
                            client,
                            budget,
                            conn,
                            candidates,
                            synced_at=synced_at,
                            rebates_by_sku=rebates_by_sku,
                            need_status_check=need_status,
                            active_uc7_only=True,
                            phase_counter=phase_hits,
                            phase_key="p1c_studio_signature",
                        )
                        for s_item in saved:
                            existing_lg.add(s_item["sku"].upper())
                        stats[stat_key] += len(saved)
                    meta = res.get("meta") if isinstance(res.get("meta"), dict) else {}
                    last_page = int(meta.get("last_page") or 0)
                    if (last_page and page >= last_page) or len(rows) < 10:
                        break
                    page += 1

            # Priority 2: Luxury Competitor VE Crosswalk Probe + Dynamic Sync (cap <= 340 hits)
            p2_limit = min(budget.max_hits - 150, budget.hits + 340)
            available_lux: list[tuple[str, int, list[dict[str, Any]], int]] = []
            for lux_brand in _LUXURY_PROBE_BRANDS:
                if budget.hits >= p2_limit:
                    break
                try:
                    probe_res = budget.get(
                        client,
                        "/v3/e-commerce/product",
                        {"product_type": "Appliances", "brand": lux_brand, "per_page": 10, "page": 1},
                    )
                    phase_hits["p2_luxury_competitors"] += 1
                except httpx.HTTPError:
                    phase_hits["p2_luxury_competitors"] += 1
                    stats["luxury_probe_totals"][lux_brand] = 0
                    continue
                meta = probe_res.get("meta") if isinstance(probe_res.get("meta"), dict) else {}
                total_avail = int(meta.get("total") or len(probe_res.get("data") or []))
                stats["luxury_probe_totals"][lux_brand] = total_avail
                if total_avail > 0 and (probe_res.get("data") or []):
                    last_pg = int(meta.get("last_page") or 1)
                    available_lux.append((lux_brand, 1, probe_res.get("data") or [], last_pg))

            if available_lux and budget.hits < p2_limit:
                brand_queues: dict[str, dict[str, Any]] = {
                    b: {"next_page": 2, "last_page": lp, "pending_rows": rows}
                    for (b, _p, rows, lp) in available_lux
                }
                brand_order = [b for (b, *_rest) in available_lux]
                idx_cursor = 0
                empty_rounds = 0
                while budget.hits + 3 <= p2_limit and empty_rounds < len(brand_order):
                    cur_brand = brand_order[idx_cursor % len(brand_order)]
                    idx_cursor += 1
                    q = brand_queues[cur_brand]
                    raw_rows = q["pending_rows"]
                    q["pending_rows"] = []
                    if not raw_rows:
                        if q["next_page"] > q["last_page"]:
                            empty_rounds += 1
                            continue
                        try:
                            pg_res = budget.get(
                                client,
                                "/v3/e-commerce/product",
                                {"product_type": "Appliances", "brand": cur_brand, "per_page": 10, "page": q["next_page"]},
                            )
                            phase_hits["p2_luxury_competitors"] += 1
                            q["next_page"] += 1
                            raw_rows = pg_res.get("data") or []
                        except httpx.HTTPError:
                            phase_hits["p2_luxury_competitors"] += 1
                            q["next_page"] = q["last_page"] + 1
                            empty_rounds += 1
                            continue
                    if not raw_rows:
                        empty_rounds += 1
                        continue
                    empty_rounds = 0

                    comp_batch: dict[str, dict[str, Any]] = {}
                    need_st = False
                    for raw in raw_rows:
                        c_item = normalize_skulytics_product(raw)
                        su = c_item["sku"].strip().upper()
                        if not su or su in existing_comp or su in existing_lg:
                            continue
                        c_item["sku"] = su
                        cat = str(c_item.get("category") or "").strip()
                        if cat not in _LG_UC7_CATEGORIES:
                            continue
                        if infer_item_role(c_item) != "APPLIANCE":
                            continue
                        if not _has_reliable_status(raw):
                            need_st = True
                        comp_batch[su] = c_item
                    if not comp_batch:
                        continue

                    csv_skus = ",".join(comp_batch.keys())
                    if need_st and budget.hits < p2_limit:
                        try:
                            st_r = budget.get(client, "/v3/e-commerce/product/status", {"sku": csv_skus, "per_page": 10})
                            phase_hits["p2_luxury_competitors"] += 1
                            for rec in st_r.get("data") or []:
                                su = str(rec.get("sku") or "").strip().upper()
                                if su in comp_batch:
                                    apply_status_to_item(comp_batch[su], rec)
                        except httpx.HTTPError:
                            phase_hits["p2_luxury_competitors"] += 1

                    active_comp = {
                        su: it for su, it in comp_batch.items()
                        if str(it.get("status") or "Active").strip().lower() == "active"
                    }
                    if not active_comp:
                        continue

                    acsv = ",".join(active_comp.keys())
                    if budget.hits < p2_limit:
                        try:
                            pr_r = budget.get(client, "/v3/e-commerce/product/price", {"sku": acsv, "product_type": "Appliances", "zipcode": 63011})
                            phase_hits["p2_luxury_competitors"] += 1
                            for rec in pr_r.get("data") or []:
                                su = str(rec.get("sku") or "").strip().upper()
                                if su in active_comp:
                                    apply_price_to_item(active_comp[su], rec)
                        except httpx.HTTPError:
                            phase_hits["p2_luxury_competitors"] += 1
                    if budget.hits < p2_limit:
                        try:
                            sp_r = budget.get(client, "/v3/e-commerce/product/specs", {"sku": acsv, "per_page": 10})
                            phase_hits["p2_luxury_competitors"] += 1
                            for rec in sp_r.get("data") or []:
                                su = str(rec.get("sku") or "").strip().upper()
                                if su in active_comp:
                                    apply_specs_to_item(active_comp[su], rec.get("product_specs") or [])
                        except httpx.HTTPError:
                            phase_hits["p2_luxury_competitors"] += 1

                    for su, it in active_comp.items():
                        it["filters_json"] = json.dumps(it.get("filters") or [])
                        it["specs_json"] = json.dumps(it.get("specs") or [])
                        upsert_competitor_ref(conn, it, synced_at)
                        existing_comp.add(su)
                        stats["luxury_competitors_synced"] += 1
                    conn.commit()

            # Priority 3: Official Package Missing Link Backfill
            missing_pkg = _extract_missing_package_skus(conn, existing_lg)
            p3_limit = min(budget.max_hits - 10, budget.hits + 180)
            pkg_saved = _fetch_lg_skus_6ep(
                client,
                budget,
                conn,
                missing_pkg,
                synced_at=synced_at,
                rebates_by_sku=rebates_by_sku,
                existing_lg=existing_lg,
                active_uc7_only=True,
                phase_counter=phase_hits,
                phase_key="p3_package_backfill",
                checkpoint_limit=p3_limit,
            )
            stats["package_skus_synced"] = len(pkg_saved)

            # Priority 4: Remaining Budget Builder Built-In & 24" Compact Density (stop at max_hits - 8)
            p4_limit = budget.max_hits - 8
            p4_targets = (
                ("Cooking", "Ovens"),
                ("Cooking", "Cooktops"),
                ("Cooking", "Vent Hoods"),
                ("Cooking", "Microwaves"),
                ("Washers & Dryers", "Washers"),
                ("Washers & Dryers", "Dryers"),
                ("Washers & Dryers", "Specialty Laundry"),
            )
            for cat, subcat in p4_targets:
                if budget.hits + 4 > p4_limit:
                    break
                for pg in (1, 2):
                    if budget.hits + 4 > p4_limit:
                        break
                    try:
                        res = budget.get(
                            client,
                            "/v3/e-commerce/product",
                            {
                                "product_type": "Appliances",
                                "brand": "LG",
                                "category": cat,
                                "subcategory": subcat,
                                "per_page": 10,
                                "page": pg,
                            },
                        )
                        phase_hits["p4_builder_compact"] += 1
                    except httpx.HTTPError:
                        phase_hits["p4_builder_compact"] += 1
                        break
                    rows = res.get("data") or []
                    if not rows:
                        break
                    candidates = {}
                    need_st = False
                    for raw in rows:
                        item = normalize_skulytics_product(raw)
                        su = item["sku"].strip().upper()
                        if not su or su in existing_lg:
                            continue
                        item["sku"] = su
                        if infer_item_role(item) != "APPLIANCE":
                            continue
                        if not _has_reliable_status(raw):
                            need_st = True
                        candidates[su] = item
                    if candidates:
                        saved = _enrich_lg_items_batch(
                            client,
                            budget,
                            conn,
                            candidates,
                            synced_at=synced_at,
                            rebates_by_sku=rebates_by_sku,
                            need_status_check=need_st,
                            active_uc7_only=True,
                            phase_counter=phase_hits,
                            phase_key="p4_builder_compact",
                            checkpoint_limit=p4_limit,
                        )
                        for s_item in saved:
                            existing_lg.add(s_item["sku"].upper())
                        stats["builder_compact_synced"] += len(saved)
                    if len(rows) < 10:
                        break

        conn.execute(
            "INSERT INTO sync_meta (key, value) VALUES ('last_wave_b_sync', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (synced_at,),
        )
        conn.execute(
            "INSERT INTO sync_meta (key, value) VALUES ('wave_b_hit_breakdown_json', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (json.dumps(phase_hits),),
        )
        new_cumulative = increment_cumulative_hits(conn, budget.hits)
        conn.commit()
    finally:
        conn.close()

    # Zero-hit post-migration for ADA spec recovery & role/tier normalization
    zero_mig = migrate_local_catalog_zero_hit(db_path)

    # Read final DB counts for verification report
    ro_conn = sqlite3.connect(str(db_path))
    ro_conn.row_factory = sqlite3.Row
    try:
        lg_total = int(ro_conn.execute("SELECT COUNT(*) FROM lg_products").fetchone()[0])
        comp_total = int(ro_conn.execute("SELECT COUNT(*) FROM competitor_refs").fetchone()[0])
        by_tier = [dict(r) for r in ro_conn.execute("SELECT COALESCE(brand_tier,'CORE') AS brand_tier, COUNT(*) AS cnt FROM lg_products GROUP BY brand_tier").fetchall()]
        by_role = [dict(r) for r in ro_conn.execute("SELECT COALESCE(item_role,'APPLIANCE') AS item_role, COUNT(*) AS cnt FROM lg_products GROUP BY item_role").fetchall()]
        by_status = [dict(r) for r in ro_conn.execute("SELECT COALESCE(status,'Active') AS status, COUNT(*) AS cnt FROM lg_products GROUP BY status").fetchall()]
        comp_by_brand = [dict(r) for r in ro_conn.execute("SELECT brand_name, COUNT(*) AS cnt FROM competitor_refs GROUP BY brand_name ORDER BY cnt DESC").fetchall()]
    finally:
        ro_conn.close()

    return {
        "mode": "wave_b_sync",
        "baseline_hits_offset": baseline_synced,
        "api_hits_used": budget.hits,
        "max_api_hits": budget.max_hits,
        "cumulative_api_hits_tracked": new_cumulative,
        "phase_hits": phase_hits,
        "sync_stats": stats,
        "zero_hit_post_migration": zero_mig,
        "db_totals": {
            "lg_products": lg_total,
            "competitor_refs": comp_total,
            "by_tier": by_tier,
            "by_role": by_role,
            "by_status": by_status,
            "competitor_by_brand": comp_by_brand,
        },
    }


def _enrich_competitor_batch_2ep(
    client: httpx.Client,
    budget: SkulyticsBudgetClient,
    conn: sqlite3.Connection,
    batch_items: dict[str, dict[str, Any]],
    *,
    synced_at: str,
    phase_counter: dict[str, int],
    phase_key: str,
    checkpoint_limit: int,
) -> int:
    """Enrich up to 10 active competitor models with /price + /specs (2 hits/batch, 0 /status or reviews)."""
    if not batch_items:
        return 0
    acsv = ",".join(list(batch_items.keys())[:10])
    if budget.hits < checkpoint_limit and budget.hits < budget.max_hits:
        try:
            pr_r = budget.get(client, "/v3/e-commerce/product/price", {"sku": acsv, "product_type": "Appliances", "zipcode": 63011})
            phase_counter[phase_key] = phase_counter.get(phase_key, 0) + 1
            for rec in pr_r.get("data") or []:
                su = str(rec.get("sku") or "").strip().upper()
                if su in batch_items:
                    apply_price_to_item(batch_items[su], rec)
        except httpx.HTTPError:
            phase_counter[phase_key] = phase_counter.get(phase_key, 0) + 1
    if budget.hits < checkpoint_limit and budget.hits < budget.max_hits:
        try:
            sp_r = budget.get(client, "/v3/e-commerce/product/specs", {"sku": acsv, "per_page": 10})
            phase_counter[phase_key] = phase_counter.get(phase_key, 0) + 1
            for rec in sp_r.get("data") or []:
                su = str(rec.get("sku") or "").strip().upper()
                if su in batch_items:
                    apply_specs_to_item(batch_items[su], rec.get("product_specs") or [])
        except httpx.HTTPError:
            phase_counter[phase_key] = phase_counter.get(phase_key, 0) + 1

    saved = 0
    for _su, it in batch_items.items():
        it["filters_json"] = json.dumps(it.get("filters") or [])
        it["specs_json"] = json.dumps(it.get("specs") or [])
        upsert_competitor_ref(conn, it, synced_at)
        saved += 1
    conn.commit()
    return saved


def run_wave_b2_targeted_sync(
    db_path: str | Path,
    api_key: str,
    base_url: str = SKULYTICS_BASE_URL,
    max_api_hits: int = 485,
    baseline_hits_offset: int = 1575,
) -> dict[str, Any]:
    """Execute Stage 2 targeted enrichment within hard budget cap (<= 500 total across Stage 1+2)."""
    if not api_key:
        raise ValueError("Missing Skulytics Public API Key.")

    effective_cap = min(max(1, int(max_api_hits)), 500)
    conn = init_db(db_path)
    budget = SkulyticsBudgetClient(api_key=api_key, base_url=base_url, max_hits=effective_cap)
    synced_at = datetime.now(timezone.utc).isoformat()
    phase_hits: dict[str, int] = {
        "s2a_lg_builtin_compact": 0,
        "s2b_luxury_flagships": 0,
        "s2c_tier_gaps_and_specs": 0,
    }
    stats: dict[str, Any] = {
        "lg_builtin_compact_synced": 0,
        "luxury_flagships_synced": 0,
        "luxury_existing_enriched": 0,
        "premium_specs_refreshed": 0,
        "package_backfill_synced": 0,
    }

    try:
        baseline_synced = sync_baseline_hits_offset(conn, baseline_hits_offset)
        conn.commit()
        existing_lg = {r[0].upper() for r in conn.execute("SELECT sku FROM lg_products").fetchall()}
        existing_comp = {r[0].upper() for r in conn.execute("SELECT sku FROM competitor_refs").fetchall()}
        rebates_by_sku = _load_existing_rebates_map(conn)

        def _flush_lg_pool(pool: dict[str, dict[str, Any]], phase_key: str, limit: int, stat_key: str) -> None:
            keys = list(pool.keys())
            for i in range(0, len(keys), 10):
                if budget.hits >= limit or budget.hits >= budget.max_hits:
                    break
                chunk = {k: pool[k] for k in keys[i : i + 10]}
                saved = _enrich_lg_items_batch(
                    client,
                    budget,
                    conn,
                    chunk,
                    synced_at=synced_at,
                    rebates_by_sku=rebates_by_sku,
                    need_status_check=False,
                    active_uc7_only=True,
                    phase_counter=phase_hits,
                    phase_key=phase_key,
                    checkpoint_limit=limit,
                )
                for s_item in saved:
                    existing_lg.add(s_item["sku"].upper())
                stats[stat_key] += len(saved)

        with httpx.Client(timeout=25.0) as client:
            # Bucket 2-A: Uncached Active LG Built-In, Counter-Depth Fridge & 24"/ADA Compact Laundry (cap ~225)
            s2a_limit = min(budget.max_hits, 225)
            s2a_pool: dict[str, dict[str, Any]] = {}
            s2a_targets = (
                ("LG", "Cooking", "Ovens", 4),
                ("LG", "Cooking", "Microwaves", 3),
                ("LG", "Cooking", "Ranges", 6),
                ("LG", "Refrigeration", "Refrigerators", 6),
                ("LG", "Dishwashers", "Dishwashers", 5),
                ("LG", "Washers & Dryers", "Washers", 4),
                ("LG Signature", None, None, 4),
                ("LG Studio", None, None, 2),
            )
            for br, cat, subcat, max_pg in s2a_targets:
                if budget.hits >= s2a_limit - 8:
                    break
                for pg in range(1, max_pg + 1):
                    if budget.hits >= s2a_limit - 8:
                        break
                    params: dict[str, Any] = {
                        "product_type": "Appliances",
                        "brand": br,
                        "status": "Active",
                        "per_page": 10,
                        "page": pg,
                    }
                    if cat:
                        params["category"] = cat
                    if subcat:
                        params["subcategory"] = subcat
                    try:
                        res = budget.get(client, "/v3/e-commerce/product", params)
                        phase_hits["s2a_lg_builtin_compact"] += 1
                    except httpx.HTTPError:
                        phase_hits["s2a_lg_builtin_compact"] += 1
                        break
                    rows = res.get("data") or []
                    if not rows:
                        break
                    for raw in rows:
                        item = normalize_skulytics_product(raw)
                        su = item["sku"].strip().upper()
                        if not su or su in existing_lg or su in s2a_pool:
                            continue
                        item["sku"] = su
                        item["status"] = "Active"
                        c_name = str(item.get("category") or "").strip()
                        if c_name not in _LG_UC7_CATEGORIES:
                            continue
                        if infer_item_role(item) != "APPLIANCE":
                            continue
                        if "air purifier" in str(item.get("subcategory") or "").lower() or "vacuum" in str(item.get("subcategory") or "").lower():
                            continue
                        s2a_pool[su] = item
                        existing_lg.add(su)
                    if len(s2a_pool) >= 10 and budget.hits < s2a_limit - 4:
                        batch_10 = {k: s2a_pool.pop(k) for k in list(s2a_pool.keys())[:10]}
                        _flush_lg_pool(batch_10, "s2a_lg_builtin_compact", s2a_limit, "lg_builtin_compact_synced")
                    meta = res.get("meta") if isinstance(res.get("meta"), dict) else {}
                    last_pg = int(meta.get("last_page") or 0)
                    if (last_pg and pg >= last_pg) or len(rows) < 10:
                        break
            if s2a_pool and budget.hits < s2a_limit:
                _flush_lg_pool(s2a_pool, "s2a_lg_builtin_compact", s2a_limit, "lg_builtin_compact_synced")

            # Bucket 2-B: Luxury Competitor Flagship Appliances (Thermador/Miele/Wolf/Sub-Zero, skip drawers)
            s2b_limit = min(budget.max_hits - 40, budget.hits + 165)
            lux_targets = (
                ("Thermador", "Cooking", "Ranges", 3),
                ("Thermador", "Cooking", "Ovens", 3),
                ("Thermador", "Dishwashers", "Dishwashers", 3),
                ("Thermador", "Refrigeration", "Refrigerators", 3),
                ("Wolf", "Cooking", "Ranges", 3),
                ("Wolf", "Cooking", "Ovens", 2),
                ("Sub-Zero", "Refrigeration", "Refrigerators", 3),
                ("Miele", "Cooking", "Ranges", 2),
                ("Miele", "Cooking", "Ovens", 3),
                ("Miele", "Dishwashers", "Dishwashers", 3),
                ("JennAir", "Cooking", "Ranges", 2),
                ("Monogram", "Cooking", "Ranges", 2),
            )
            lux_pool: dict[str, dict[str, Any]] = {}
            for l_brand, cat, subcat, max_pg in lux_targets:
                if budget.hits >= s2b_limit - 4:
                    break
                for pg in range(1, max_pg + 1):
                    if budget.hits >= s2b_limit - 4:
                        break
                    try:
                        res = budget.get(
                            client,
                            "/v3/e-commerce/product",
                            {
                                "product_type": "Appliances",
                                "brand": l_brand,
                                "category": cat,
                                "subcategory": subcat,
                                "status": "Active",
                                "per_page": 10,
                                "page": pg,
                            },
                        )
                        phase_hits["s2b_luxury_flagships"] += 1
                    except httpx.HTTPError:
                        phase_hits["s2b_luxury_flagships"] += 1
                        break
                    rows = res.get("data") or []
                    if not rows:
                        break
                    for raw in rows:
                        c_item = normalize_skulytics_product(raw)
                        su = c_item["sku"].strip().upper()
                        if not su or su in existing_comp or su in existing_lg or su in lux_pool:
                            continue
                        low_nm = f"{c_item.get('name') or ''} {c_item.get('detail_category') or ''}".lower()
                        if any(bad in low_nm for bad in ("drawer", "warming", "trim kit", "handle kit", "panel kit")):
                            continue
                        if infer_item_role(c_item) != "APPLIANCE":
                            continue
                        c_item["sku"] = su
                        lux_pool[su] = c_item
                        existing_comp.add(su)
                    if len(lux_pool) >= 10 and budget.hits < s2b_limit - 2:
                        chunk_10 = {k: lux_pool.pop(k) for k in list(lux_pool.keys())[:10]}
                        stats["luxury_flagships_synced"] += _enrich_competitor_batch_2ep(
                            client,
                            budget,
                            conn,
                            chunk_10,
                            synced_at=synced_at,
                            phase_counter=phase_hits,
                            phase_key="s2b_luxury_flagships",
                            checkpoint_limit=s2b_limit,
                        )
                    meta = res.get("meta") if isinstance(res.get("meta"), dict) else {}
                    last_pg = int(meta.get("last_page") or 0)
                    if (last_pg and pg >= last_pg) or len(rows) < 10:
                        break
            if lux_pool and budget.hits < s2b_limit:
                keys = list(lux_pool.keys())
                for i in range(0, len(keys), 10):
                    if budget.hits >= s2b_limit:
                        break
                    chunk_10 = {k: lux_pool[k] for k in keys[i : i + 10]}
                    stats["luxury_flagships_synced"] += _enrich_competitor_batch_2ep(
                        client,
                        budget,
                        conn,
                        chunk_10,
                        synced_at=synced_at,
                        phase_counter=phase_hits,
                        phase_key="s2b_luxury_flagships",
                        checkpoint_limit=s2b_limit,
                    )

            # Bucket 2-C: Remaining hits -> Premium STUDIO/SIGNATURE width/specs backfill + missing package links
            s2c_limit = budget.max_hits
            prem_missing_skus = [
                r[0].upper()
                for r in conn.execute(
                    """
                    SELECT sku FROM lg_products
                    WHERE COALESCE(brand_tier,'CORE') IN ('STUDIO','SIGNATURE')
                      AND item_role = 'APPLIANCE'
                      AND LOWER(COALESCE(status,'Active')) = 'active'
                      AND width_in IS NULL
                    """
                ).fetchall()
            ]
            for i in range(0, len(prem_missing_skus), 10):
                if budget.hits + 2 > s2c_limit:
                    break
                chunk_skus = prem_missing_skus[i : i + 10]
                acsv = ",".join(chunk_skus)
                specs_by_sku: dict[str, list[dict[str, Any]]] = {}
                try:
                    sp_r = budget.get(client, "/v3/e-commerce/product/specs", {"sku": acsv, "per_page": 10})
                    phase_hits["s2c_tier_gaps_and_specs"] += 1
                    for rec in sp_r.get("data") or []:
                        su = str(rec.get("sku") or "").strip().upper()
                        if su:
                            specs_by_sku[su] = rec.get("product_specs") or []
                except httpx.HTTPError:
                    phase_hits["s2c_tier_gaps_and_specs"] += 1
                prod_by_sku: dict[str, dict[str, Any]] = {}
                if budget.hits < s2c_limit:
                    try:
                        pr_r = budget.get(client, "/v3/e-commerce/product", {"sku": acsv, "per_page": 10})
                        phase_hits["s2c_tier_gaps_and_specs"] += 1
                        for rec in pr_r.get("data") or []:
                            su = str(rec.get("sku") or "").strip().upper()
                            if su:
                                prod_by_sku[su] = rec
                    except httpx.HTTPError:
                        phase_hits["s2c_tier_gaps_and_specs"] += 1

                for su in chunk_skus:
                    raw_p = prod_by_sku.get(su)
                    raw_sp = specs_by_sku.get(su)
                    if not raw_p and not raw_sp:
                        continue
                    row = conn.execute("SELECT * FROM lg_products WHERE UPPER(sku) = ?", (su,)).fetchone()
                    if row is None:
                        continue
                    item = dict(row)
                    if raw_p:
                        norm_p = normalize_skulytics_product(raw_p)
                        if norm_p.get("width_in") is not None:
                            item["width_in"] = norm_p["width_in"]
                        if norm_p.get("depth_in") is not None:
                            item["depth_in"] = norm_p["depth_in"]
                        if norm_p.get("height_in") is not None:
                            item["height_in"] = norm_p["height_in"]
                    if raw_sp:
                        item["specs"] = raw_sp
                        apply_specs_to_item(item, raw_sp)
                    w_val = item.get("width_in")
                    if w_val is not None:
                        conn.execute(
                            "UPDATE lg_products SET width_in = ?, depth_in = COALESCE(depth_in, ?), height_in = COALESCE(height_in, ?), synced_at = ? WHERE UPPER(sku) = ?",
                            (w_val, item.get("depth_in"), item.get("height_in"), synced_at, su),
                        )
                    if raw_sp:
                        conn.execute("DELETE FROM lg_product_specs WHERE UPPER(sku) = ?", (su,))
                        for sp_entry in raw_sp:
                            if isinstance(sp_entry, dict):
                                conn.execute(
                                    "INSERT INTO lg_product_specs (sku, section, spec, value) VALUES (?, ?, ?, ?)",
                                    (su, sp_entry.get("section"), sp_entry.get("spec"), sp_entry.get("value")),
                                )
                    stats["premium_specs_refreshed"] += 1
                conn.commit()

            # Package missing links backfill inside remaining budget
            if budget.hits + 6 <= s2c_limit:
                missing_pkg = _extract_missing_package_skus(conn, existing_lg)
                pkg_saved = _fetch_lg_skus_6ep(
                    client,
                    budget,
                    conn,
                    missing_pkg,
                    synced_at=synced_at,
                    rebates_by_sku=rebates_by_sku,
                    existing_lg=existing_lg,
                    active_uc7_only=True,
                    phase_counter=phase_hits,
                    phase_key="s2c_tier_gaps_and_specs",
                    checkpoint_limit=s2c_limit,
                )
                stats["package_backfill_synced"] = len(pkg_saved)

        conn.execute(
            "INSERT INTO sync_meta (key, value) VALUES ('last_wave_b2_sync', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (synced_at,),
        )
        conn.execute(
            "INSERT INTO sync_meta (key, value) VALUES ('wave_b2_hit_breakdown_json', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (json.dumps(phase_hits),),
        )
        new_cumulative = increment_cumulative_hits(conn, budget.hits)
        conn.commit()
    finally:
        conn.close()

    zero_mig = migrate_local_catalog_zero_hit(db_path)

    ro_conn = sqlite3.connect(str(db_path))
    ro_conn.row_factory = sqlite3.Row
    try:
        lg_total = int(ro_conn.execute("SELECT COUNT(*) FROM lg_products").fetchone()[0])
        comp_total = int(ro_conn.execute("SELECT COUNT(*) FROM competitor_refs").fetchone()[0])
        by_tier = [dict(r) for r in ro_conn.execute("SELECT COALESCE(brand_tier,'CORE') AS brand_tier, COUNT(*) AS cnt FROM lg_products GROUP BY brand_tier").fetchall()]
        by_role = [dict(r) for r in ro_conn.execute("SELECT COALESCE(item_role,'APPLIANCE') AS item_role, COUNT(*) AS cnt FROM lg_products GROUP BY item_role").fetchall()]
        by_status = [dict(r) for r in ro_conn.execute("SELECT COALESCE(status,'Active') AS status, COUNT(*) AS cnt FROM lg_products GROUP BY status").fetchall()]
        comp_by_brand = [dict(r) for r in ro_conn.execute("SELECT brand_name, COUNT(*) AS cnt FROM competitor_refs GROUP BY brand_name ORDER BY cnt DESC").fetchall()]
    finally:
        ro_conn.close()

    return {
        "mode": "wave_b2_sync",
        "baseline_hits_offset": baseline_synced,
        "api_hits_used": budget.hits,
        "max_api_hits": budget.max_hits,
        "cumulative_api_hits_tracked": new_cumulative,
        "phase_hits": phase_hits,
        "sync_stats": stats,
        "zero_hit_post_migration": zero_mig,
        "db_totals": {
            "lg_products": lg_total,
            "competitor_refs": comp_total,
            "by_tier": by_tier,
            "by_role": by_role,
            "by_status": by_status,
            "competitor_by_brand": comp_by_brand,
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync deep-rich LG B2B + Competitor Ref dataset from Skulytics v3 to SQLite.")
    parser.add_argument("--db", default=str(DEFAULT_SQLITE_PATH), help="Target SQLite DB path")
    parser.add_argument("--config", default=None, help="Optional JSON config path containing skulytics.apiKey")
    parser.add_argument("--categories", nargs="+", default=list(DEFAULT_CATEGORIES), help="Appliances categories to fetch")
    parser.add_argument("--pages-per-category", type=int, default=1, help="Pages per category (10 SKUs/page in trial)")
    parser.add_argument("--date-added-from", default=DEFAULT_DATE_ADDED_FROM, help="Filter active recent models (e.g. 1/1/2024)")
    parser.add_argument("--competitor-skus", nargs="*", default=list(DEFAULT_COMPETITOR_SKUS), help="Curated competitor SKUs")
    parser.add_argument("--max-hits", "--max-api-hits", dest="max_hits", type=int, default=200, help="Hard cap on API hits for this run (max 5000)")
    parser.add_argument("--baseline-hits-offset", type=int, default=1040, help="Baseline console API hit offset to sync in sync_meta")
    parser.add_argument("--wave-b-sync", action="store_true", help="Run Wave B+ offline targeted pre-caching within <= 1,000 API hits")
    parser.add_argument("--wave-b2-sync", action="store_true", help="Run Stage 2 targeted enrichment within <= 500 API hits")
    parser.add_argument("--no-enrich-details", action="store_true", help="Skip features/assets/documents/certifications/rebates/reviews calls")
    parser.add_argument("--seed-builtin", action="store_true", help="Seed built-in NA LG B2B + Competitor Ref rows (0 API hits)")
    parser.add_argument("--migrate-local-only", action="store_true", help="Run non-destructive 0-hit schema/ADA/role migration on local SQLite")
    parser.add_argument("--include-reviews", action="store_true", help="Include /product-reviews endpoint during live sync")
    parser.add_argument("--dry-run", action="store_true", help="Print planned API calls and estimated hits without calling Skulytics")
    parser.add_argument("--force-refresh", action="store_true", help="Bypass cache-first skip for competitor SKUs already in SQLite")
    parser.add_argument("--prune-ttl-seconds", type=int, default=0, help="Retention TTL seconds (0 = disabled cumulative retention)")
    args = parser.parse_args()

    plan = build_sync_plan(
        categories=tuple(args.categories),
        pages_per_category=max(1, args.pages_per_category),
        competitor_skus=tuple(args.competitor_skus),
        enrich_details=not args.no_enrich_details,
        date_added_from=args.date_added_from,
    )

    if args.dry_run:
        print(json.dumps({"mode": "dry_run", "db": args.db, "max_hits": args.max_hits, **plan}, indent=2))
        return 0

    if args.seed_builtin:
        counts = seed_builtin_db(args.db)
        print(json.dumps({"mode": "seed_builtin", "db": args.db, **counts}, indent=2))
        return 0

    if args.migrate_local_only:
        mig = migrate_local_catalog_zero_hit(args.db)
        print(json.dumps({"db": args.db, **mig}, indent=2))
        return 0

    api_key, base_url = resolve_skulytics_api_key(args.config)
    if not api_key:
        raise SystemExit(
            "Skulytics Public API Key not found. Set $env:SKULYTICS_API_KEY or create .secrets/uc7-a2ui.local.json."
        )

    if args.wave_b2_sync:
        b2_cap = min(max(1, int(args.max_hits if args.max_hits != 200 else 485)), 500)
        summary = run_wave_b2_targeted_sync(
            db_path=args.db,
            api_key=api_key,
            base_url=base_url,
            max_api_hits=b2_cap,
            baseline_hits_offset=max(0, int(args.baseline_hits_offset or 1575)),
        )
        print(json.dumps({"db": args.db, **summary}, indent=2))
        return 0

    if args.wave_b_sync:
        wave_cap = min(max(1, int(args.max_hits if args.max_hits != 200 else 1000)), 1000)
        summary = run_wave_b_sync(
            db_path=args.db,
            api_key=api_key,
            base_url=base_url,
            max_api_hits=wave_cap,
            baseline_hits_offset=max(0, int(args.baseline_hits_offset or 0)),
        )
        print(json.dumps({"db": args.db, **summary}, indent=2))
        return 0

    summary = sync_live_from_skulytics(
        db_path=args.db,
        api_key=api_key,
        base_url=base_url,
        categories=tuple(args.categories),
        pages_per_category=max(1, args.pages_per_category),
        competitor_skus=tuple(args.competitor_skus),
        max_hits=min(max(1, args.max_hits), TRIAL_MAX_HITS),
        enrich_details=not args.no_enrich_details,
        date_added_from=args.date_added_from,
        cache_first=not args.force_refresh,
        retention_ttl_seconds=max(0, int(args.prune_ttl_seconds or 0)),
    )
    print(json.dumps({"mode": "live_sync", "db": args.db, **summary}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
