"""UC7 LG B2B A2UI v1.0 Studio FastAPI router for OCI deployment.

Provides:
  - GET    /uc7/a2ui/health
  - GET    /uc7/a2ui/catalog
  - POST   /uc7/a2ui/turn (Hybrid SSE or JSON)
  - DELETE /uc7/a2ui/sessions/{session_id}
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import html
import json
import logging
import math
import os
import re
import secrets
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

try:
    from routers.liam_calls import verify_uc3_liam_user
except ImportError:
    try:
        from uc3.liam_calls import verify_uc3_liam_user
    except ImportError:
        try:
            from server.liam_calls import verify_uc3_liam_user
        except ImportError:
            from liam_calls import verify_uc3_liam_user

logger = logging.getLogger(__name__)
router = APIRouter()

BASIC_CATALOG_ID = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
LG_B2B_CATALOG_ID = "https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json"
DEFAULT_SURFACE_ID = "lg-b2b-workspace"
DEFAULT_AZURE_ENDPOINT = "https://aoai-sy1.openai.azure.com/openai/responses?api-version=2025-04-01-preview"
DEFAULT_MODEL = "gpt-6-luna"
DEFAULT_DECISION_ENDPOINT = "https://frproject.openai.azure.com/openai/v1"
DEFAULT_DECISION_SYSTEMONE_ENDPOINT = "https://frproject.services.ai.azure.com/providers/microsoft/v1/systemone"
DEFAULT_DECISION_MODEL = "Decision-1"
DEFAULT_DECISION_SLOT_MODEL = "gpt-5.4-mini"
DEFAULT_SKULYTICS_BASE = "https://api.skulytics.io"
DEFAULT_CONFIG_PATH = "/run/secrets/uc7/a2ui.json"
DEFAULT_SQLITE_PATH = "/data/uc7-a2ui/skulytics.db"
DEFAULT_STREAM_TOKEN_TTL_SECONDS = 600
DEFAULT_STREAM_PUBLIC_BASE_URL = "https://api.peter-n8n.duckdns.org"
DEFAULT_ALLOWED_SF_ORIGINS = ("https://asset3-dev-ed--c.develop.my.salesforce.app",)
UC7_STREAM_TOKEN_PREFIX = "uc7sf."
UC7_STREAM_TOKEN_SCOPE = "uc7:turn:stream"
UC7_STREAM_RATE_LIMIT_MAX = 60
_STREAM_RATE_LOCK = threading.Lock()
_STREAM_RATE_BUCKETS: dict[str, list[float]] = {}

_NO_STORE_HEADERS = {"Cache-Control": "no-cache, no-store"}
_SSE_HEADERS = {
    "Cache-Control": "no-cache, no-store",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}

BASIC_COMPONENT_NAMES = frozenset({
    "Text", "Image", "Icon", "Video", "AudioPlayer",
    "Row", "Column", "List", "Card", "Tabs", "Modal", "Divider",
    "Button", "TextField", "CheckBox", "ChoicePicker", "Slider", "DateTimeInput",
})

LG_CUSTOM_COMPONENT_NAMES = frozenset({
    "SectionHeader", "KpiStrip", "SpecTable", "BadgeGroup",
    "ProductCard", "ComparisonMatrix", "InteractivePromptGrid",
    "CrosswalkSplitCard", "ClearanceFitDiagram", "TcoBarChart", "ComplianceCallout",
    "UnitMixSuiteMatrix", "RfpSubstitutionBoard", "TradeoffParetoExplorer", "SuiteElevationBoard",
    "SubmittalReadinessBoard", "BsrCollabRequestComposer",
})

ALL_COMPONENT_NAMES = BASIC_COMPONENT_NAMES | LG_CUSTOM_COMPONENT_NAMES

STAGE_SURFACE_TYPES = {
    "concierge": "Concierge",
    "discover": "Product Discovery",
    "clarify": "Guided Intake",
    "narrow": "Guided Narrowing",
    "tradeoff": "Spec Trade-Off",
    "out_of_scope": "Catalog Scope",
    "inspect": "Spec Inspector",
    "compare": "Comparison Matrix",
    "quote": "USD Quote",
    "book": "Consultation",
    "advisory": "B2B Advisory",
}

COMPETITOR_BRAND_ALIASES = {
    "ge profile": "GE Profile",
    "ge": "GE",
    "samsung": "Samsung",
    "bosch": "Bosch",
    "whirlpool": "Whirlpool",
    "frigidaire": "Frigidaire",
    "kitchenaid": "KitchenAid",
    "thermador": "Thermador",
    "miele": "Miele",
    "monogram": "Monogram",
    "jennair": "JennAir",
    "jenn-air": "JennAir",
    "sub-zero": "Sub-Zero",
    "subzero": "Sub-Zero",
    "wolf": "Wolf",
    "viking": "Viking",
}
_LUXURY_COMPETITOR_BRANDS = frozenset({
    "Thermador", "Miele", "Monogram", "JennAir", "Sub-Zero", "Wolf", "Viking",
})
_UNCACHED_LUXURY_BRAND_ALIASES = {
    "signature kitchen suite": "Signature Kitchen Suite (SKS)",
    "sks": "Signature Kitchen Suite (SKS)",
    "bosch benchmark": "Bosch Benchmark",
}

OUT_OF_SCOPE_KEYWORDS = (
    "television", "oled tv", "qned tv", "tv ", "tvs", "air conditioner",
    "hvac", "ptac", "vrf", "heat pump water heater", "vacuum", "laptop",
    "gram ", "monitor", "signage", "commercial display", "coffee maker",
    "espresso", "toaster", "blender",
)

_DBA_RE = re.compile(r"(\d{2}(?:\.\d+)?)\s*dba\b", re.IGNORECASE)
_ORDINAL_RE = re.compile(r"\b(first|1st|second|2nd|third|3rd)\b", re.IGNORECASE)
_FTS_FEATURE_KEYWORDS = (
    "quadwash", "truesteam", "craft ice", "air fry", "washtower",
    "flushfit", "probake", "sidekick", "instaview", "turbowash",
    "heat pump", "ventless", "induction", "counter-depth", "zero clearance",
)

VALID_REASONING_EFFORTS = frozenset({"minimal", "low", "medium", "high"})

V08_FORBIDDEN_KEYS = frozenset({
    "beginRendering", "surfaceUpdate", "dataModelUpdate", "literalString", "usageHint",
})

ALLOWED_CATEGORIES = ("Refrigeration", "Cooking", "Washers & Dryers", "Dishwashers")

INSTALL_RATES_USD = {"drop_ship": 0.0, "standard": 145.0, "white_glove": 240.0}
WARRANTY_RATES_USD = {"standard_1yr": 0.0, "pro_3yr": 85.0, "pro_5yr": 160.0}
SURVEY_FEE_USD = 250.0
TAX_RATE = 0.0825
KWH_RATE_USD = 0.16

_SKU_TOKEN_RE = re.compile(r"\b([A-Z0-9]{6,18})\b")
_NON_SKU_UNIT_RE = re.compile(r"^\d+(?:CFM|DBA|KWH|LBS|CUFT|UNITS?|INCH|VOLTS?|AMPS?|MM|CM|FT)$")
_PRICE_UNDER_RE = re.compile(r"(?:under|below|max|less than|<=?)\s*\$?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\b", re.IGNORECASE)
_DOLLAR_RE = re.compile(r"\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\b", re.IGNORECASE)
_AGGREGATE_BUDGET_RE = re.compile(r"(?:\b(?:total|overall|combined|project)\s+budget\b|\$[0-9,.]+k?\s+total\b)", re.IGNORECASE)
_WIDTH_INCH_RE = re.compile(r"(\d{2}(?:\.\d+)?)\s*(?:-?\s*inch|in\b|\")", re.IGNORECASE)
_WIDTH_FEET_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:-?\s*feet|-?\s*foot|ft\b)", re.IGNORECASE)
_WIDTH_MM_RE = re.compile(r"(\d{3,4}(?:\.\d+)?)\s*mm\b", re.IGNORECASE)
_WIDTH_CM_RE = re.compile(r"(\d{2,3}(?:\.\d+)?)\s*cm\b", re.IGNORECASE)
_UNITS_RE = re.compile(r"(\d{1,4})\s*-?\s*(?:units?|rooms?|apartments?|suites?|pcs?|ea|qty|(?:apartment\s+)?kitchens?)\b", re.IGNORECASE)
_PLURAL_ORDINAL_RE = re.compile(r"\b(?:first|top)\s+(two|three|2|3)\b|\b(?:first|1st)\s+(?:and|&|vs\.?)\s+(?:second|2nd)\b", re.IGNORECASE)
_CATEGORY_SCOPED_FILTERS: dict[str, frozenset[str]] = {
    "fuel_type": frozenset({"Cooking", "Washers & Dryers"}),
    "venting_type": frozenset({"Washers & Dryers"}),
    "max_noise_dba": frozenset({"Dishwashers"}),
}
_MEASUREMENT_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)")
_LG_BRAND_NAMES = frozenset({"LG", "LG ELECTRONICS", "LG STUDIO", "LG SIGNATURE"})
_LG_SKU_PREFIXES = (
    "LR", "LF", "LL", "LS", "LC", "LM", "LB",
    "WM", "WT", "WK",
    "DL", "LD", "LT", "LG", "ADFD",
    "CBIH", "CBED", "CBIS", "CBGJ",
    "MVEM", "MVEL", "MHEC", "WSEP", "WCEP", "WDEP", "HCED", "S3",
    "SRF", "SRT", "SRX", "LSC", "LSW", "WSE", "WCE", "WDE",
    "LUP", "LUT", "LSH", "LSP", "LSR", "WDP", "WD1", "WD2", "WD3", "WD4", "KST", "HST",
)
_RETAILER_LABELS = {
    "lowes": "Lowe's",
    "homedepot": "Home Depot",
    "bestbuy": "Best Buy",
    "ajmadison": "AJ Madison",
    "pc_richard_son": "P.C. Richard & Son",
    "official_website": "LG Official",
}


def _clean_str(value: Any) -> str:
    if value is None:
        return ""
    return str(value).replace("\ufeff", "").strip()


def _make_svg_thumb(sku: str, category: str, accent: str = "#A50034") -> str:
    safe_sku = re.sub(r"[^A-Za-z0-9_-]", "", sku)[:18]
    safe_cat = re.sub(r"[^A-Za-z0-9 &/-]", "", category)[:22]
    svg = (
        f"<svg xmlns='http://www.w3.org/2000/svg' width='320' height='200' viewBox='0 0 320 200'>"
        f"<rect width='320' height='200' rx='12' fill='#F8FAFC' stroke='#E2E8F0' stroke-width='2'/>"
        f"<rect x='16' y='16' width='68' height='24' rx='12' fill='{accent}'/>"
        f"<text x='50' y='32' text-anchor='middle' fill='#FFFFFF' font-family='Inter,Arial,sans-serif' font-size='11' font-weight='700'>LG B2B</text>"
        f"<text x='160' y='105' text-anchor='middle' fill='#0F172A' font-family='JetBrains Mono,monospace' font-size='21' font-weight='700'>{safe_sku}</text>"
        f"<text x='160' y='134' text-anchor='middle' fill='#475569' font-family='Inter,Arial,sans-serif' font-size='13'>{safe_cat}</text>"
        f"</svg>"
    )
    return f"data:image/svg+xml;charset=utf-8,{quote(svg)}"


def _builtin_dataset() -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Load rich built-in NA LG B2B catalog (4 verified categories) + 4 competitor refs."""
    try:
        from scripts.sync_skulytics_sqlite import get_builtin_seed_data
        lg_list, comp_list = get_builtin_seed_data()
        return lg_list, {c["sku"].upper(): c for c in comp_list}
    except ImportError:
        pass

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
    }

    lg_models = [
        {
            "sku": "LRFLS3216S", "brand_name": "LG", "status": "Active",
            "name": "LG 32 Cu. Ft. Smart Standard-Depth Max French Door Refrigerator",
            "category": "Refrigeration", "subcategory": "Refrigerators", "detail_category": "French Door Refrigerators",
            "primary_image": "https://assets.skulytics.io/assets/images/LF31S6360S-101948303.webp", "color": "PrintProof Stainless Steel",
            "built_in": "No", "msrp_usd": 3099.0, "map_usd": 3099.0, "retail_low_usd": 1899.0, "retail_source": "Home Depot",
            "effective_price_usd": 3099.0, "width_in": 35.75, "depth_in": 36.25, "height_in": 70.25,
            "door_open_width_in": 39.25, "door_open_depth_in": 48.5, "clearance_text": 'Sides 0.125", Top 1", Back 2"',
            "energy_kwh_yr": 685.0, "shipping_weight_lbs": 344.0, "cubic_feet": 59.4, "energy_star": 1, "ada_compliant": 0,
            "product_url": "https://www.lg.com/us/refrigerators/lg-lrfls3216s",
            "short_description": "32 cu. ft. Smart Standard-Depth Max capacity French door refrigerator.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LRFLS3216S"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '35.75"'}, {"section": "Dimensions/Clearances/Weights", "spec": "Installation Clearance", "value": 'Sides 0.125", Top 1", Back 2"'}],
            "features": [{"feature": "Standard-Depth MAX 32 cu. ft.", "description": "Maximizes capacity in a 36-inch footprint."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/LF31S6360S-101948303.webp"}, {"type": "image", "url": "https://assets.skulytics.io/assets/images/LF29S8365S-101948106.webp"}],
            "certifications": [{"name": "ENERGY STAR Certified"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LRFLS3216B", "color": "Black Stainless"}], "recommended_packages": [{"name": "Multi-Family Suite", "sku_list": [{"sku": "LSIL6336F"}, {"sku": "LDP6810SS"}]}]},
        },
        {
            "sku": "LRFLC2716S", "brand_name": "LG", "status": "Active",
            "name": "LG 27 Cu. Ft. Smart Counter-Depth Max French Door Refrigerator",
            "category": "Refrigeration", "subcategory": "Refrigerators", "detail_category": "French Door Refrigerators",
            "primary_image": "https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp", "color": "PrintProof Stainless Steel",
            "built_in": "Yes", "msrp_usd": 3199.0, "map_usd": 3199.0, "retail_low_usd": 2499.0, "retail_source": "Lowe's",
            "effective_price_usd": 3199.0, "width_in": 35.75, "depth_in": 31.25, "height_in": 70.25,
            "door_open_width_in": 38.5, "door_open_depth_in": 44.25, "clearance_text": 'Zero Clearance Sides 0.125", Top 1", Back 2"',
            "energy_kwh_yr": 640.0, "shipping_weight_lbs": 324.0, "cubic_feet": 52.1, "energy_star": 1, "ada_compliant": 0,
            "product_url": "https://www.lg.com/us/refrigerators/lg-lrflc2716s",
            "short_description": "Counter-Depth MAX 27 cu. ft. flush-fit French door refrigerator.",
            "documents": [{"role": "Installation Instructions", "url": "https://www.lg.com/us/support/product/lg-LRFLC2716S"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '35.75"'}, {"section": "Dimensions/Clearances/Weights", "spec": "Width (Door Open 90°)", "value": '38.50"'}],
            "features": [{"feature": "Zero Clearance Door Swing", "description": "Clean opening in tight kitchen alcoves."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/LF26C8210S-90551924.webp"}, {"type": "image", "url": "https://assets.skulytics.io/assets/images/LF26C6360S-101948434.webp"}],
            "certifications": [{"name": "ENERGY STAR Certified"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LRFLC2716D", "color": "Black Stainless"}], "recommended_packages": [{"name": "Builder Stainless Suite", "sku_list": [{"sku": "LSIL6336F"}, {"sku": "LDP6810SS"}]}]},
        },
        {
            "sku": "LF25Z6211S", "brand_name": "LG", "status": "Active",
            "name": "LG 25 Cu. Ft. Zero Clearance Counter-Depth 3-Door French Door Refrigerator",
            "category": "Refrigeration", "subcategory": "Refrigerators", "detail_category": "French Door Refrigerators",
            "primary_image": "https://assets.skulytics.io/assets/images/LF25G8330S-101948384.webp", "color": "PrintProof Stainless Steel",
            "built_in": "Yes", "msrp_usd": 3599.0, "map_usd": 3599.0, "retail_low_usd": 2299.0, "retail_source": "Home Depot",
            "effective_price_usd": 3599.0, "width_in": 35.75, "depth_in": 29.75, "height_in": 70.25,
            "door_open_width_in": 36.12, "door_open_depth_in": 43.0, "clearance_text": 'Zero Clearance Sides 0.125", Top 1", Back 2"',
            "energy_kwh_yr": 612.0, "shipping_weight_lbs": 312.0, "cubic_feet": 48.8, "energy_star": 1, "ada_compliant": 0,
            "product_url": "https://www.lg.com/us/refrigerators/lg-lf25z6211s",
            "short_description": "Zero Clearance hinge engineering allows full 90° door swing in tight 36-inch alcoves.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LF25Z6211S"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width (Door Open 90°)", "value": '36.12"'}],
            "features": [{"feature": "Zero Clearance Hinge", "description": "Eliminates side-wall door collision."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/LF25G8330S-101948384.webp"}],
            "certifications": [{"name": "ENERGY STAR Certified"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LF25Z6211B", "color": "Matte Black"}], "recommended_packages": []},
        },
        {
            "sku": "LRBWS2404S", "brand_name": "LG", "status": "Active",
            "name": 'LG 24" 11.7 Cu. Ft. Counter-Depth Bottom-Freezer Refrigerator',
            "category": "Refrigeration", "subcategory": "Refrigerators", "detail_category": "Bottom Freezer Refrigerators",
            "primary_image": "https://assets.skulytics.io/assets/images/LCFS22EXS-101945596.webp", "color": "Stainless Steel",
            "built_in": "Yes", "msrp_usd": 1599.0, "map_usd": 1449.0, "retail_low_usd": 1349.0, "retail_source": "Best Buy",
            "effective_price_usd": 1599.0, "width_in": 23.63, "depth_in": 26.63, "height_in": 73.0,
            "door_open_width_in": 24.5, "door_open_depth_in": 48.0, "clearance_text": 'Sides 2", Top 2", Back 2"',
            "energy_kwh_yr": 410.0, "shipping_weight_lbs": 205.0, "cubic_feet": 32.8, "energy_star": 1, "ada_compliant": 1,
            "product_url": "https://www.lg.com/us/refrigerators/lg-lrbws2404s",
            "short_description": "Compact 24-inch ADA-ready refrigerator engineered for studio apartments and senior living.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LRBWS2404S"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '23.63"'}],
            "features": [{"feature": "Compact 24-Inch Footprint", "description": "Ideal for urban studios and ADA units."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/LCFS22EXS-101945596.webp"}],
            "certifications": [{"name": "ENERGY STAR Certified"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "LSIL6336F", "brand_name": "LG", "status": "Active",
            "name": 'LG 30" Smart Induction Slide-In Range with ProBake Convection',
            "category": "Cooking", "subcategory": "Ranges", "detail_category": "Induction Slide-In Ranges",
            "primary_image": "https://assets.skulytics.io/assets/images/LSIL6336FE-101945541.webp", "color": "PrintProof Stainless Steel",
            "built_in": "Yes", "msrp_usd": 2399.0, "map_usd": 2149.0, "retail_low_usd": 1999.0, "retail_source": "Home Depot",
            "effective_price_usd": 2399.0, "width_in": 29.88, "depth_in": 29.31, "height_in": 37.25,
            "door_open_width_in": 29.88, "door_open_depth_in": 48.25, "clearance_text": 'Side Clearance 0" below cooktop',
            "energy_kwh_yr": 490.0, "shipping_weight_lbs": 238.0, "cubic_feet": 24.5, "energy_star": 1, "ada_compliant": 1,
            "product_url": "https://www.lg.com/us/ranges/lg-lsil6336f",
            "short_description": "All-electric rapid induction slide-in range meeting decarbonization mandates.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LSIL6336F"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '29.88"'}],
            "features": [{"feature": "ProBake Convection", "description": "Rear heating element for even baking."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/LSIL6336FE-101945541.webp"}],
            "certifications": [{"name": "ENERGY STAR Certified"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LSIL6336FE", "color": "Black Stainless"}], "recommended_packages": []},
        },
        {
            "sku": "LSEL6335F", "brand_name": "LG", "status": "Active",
            "name": 'LG 30" Smart Electric Slide-In Range with Air Fry & InstaView',
            "category": "Cooking", "subcategory": "Ranges", "detail_category": "Electric Slide-In Ranges",
            "primary_image": "https://assets.skulytics.io/assets/images/LSEL6335FE-90551922.webp", "color": "PrintProof Stainless Steel",
            "built_in": "Yes", "msrp_usd": 1699.0, "map_usd": 1549.0, "retail_low_usd": 1399.0, "retail_source": "Lowe's",
            "effective_price_usd": 1699.0, "width_in": 29.88, "depth_in": 29.31, "height_in": 37.25,
            "door_open_width_in": 29.88, "door_open_depth_in": 48.25, "clearance_text": 'Side Clearance 0" below cooktop',
            "energy_kwh_yr": 520.0, "shipping_weight_lbs": 220.0, "cubic_feet": 24.5, "energy_star": 0, "ada_compliant": 1,
            "product_url": "https://www.lg.com/us/ranges/lg-lsel6335f",
            "short_description": "Builder-favorite 30-inch electric slide-in range with built-in Air Fry.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LSEL6335F"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '29.88"'}],
            "features": [{"feature": "Built-in Air Fry", "description": "Crispy results built into oven."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/LSEL6335FE-90551922.webp"}],
            "certifications": [{"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "LCE3010SB", "brand_name": "LG", "status": "Active",
            "name": 'LG 30" Built-In Radiant Electric Cooktop',
            "category": "Cooking", "subcategory": "Cooktops", "detail_category": "Electric Cooktops",
            "primary_image": "https://assets.skulytics.io/assets/images/CBIH3013BE-90551919.webp", "color": "Black Ceramic Glass",
            "built_in": "Yes", "msrp_usd": 1099.0, "map_usd": 999.0, "retail_low_usd": 899.0, "retail_source": "Best Buy",
            "effective_price_usd": 1099.0, "width_in": 30.0, "depth_in": 21.69, "height_in": 4.0,
            "door_open_width_in": 30.0, "door_open_depth_in": 21.69, "clearance_text": '2" under-counter clearance',
            "energy_kwh_yr": 310.0, "shipping_weight_lbs": 42.0, "cubic_feet": 4.1, "energy_star": 0, "ada_compliant": 1,
            "product_url": "https://www.lg.com/us/cooktops/lg-lce3010sb",
            "short_description": "Flush 5-element ceramic glass cooktop tailored for extended-stay hospitality suites.",
            "documents": [{"role": "Installation Instructions", "url": "https://www.lg.com/us/support/product/lg-LCE3010SB"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '30.00"'}],
            "features": [{"feature": "SmoothTouch Controls", "description": "Easy-to-sanitize flush glass."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/CBIH3013BE-90551919.webp"}],
            "certifications": [{"name": "ADA Compliant"}],
            "rebates": [],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "LSHD3080ST", "brand_name": "LG", "status": "Active",
            "name": 'LG 30" Wall-Mount Chimney Range Hood (600 CFM)',
            "category": "Cooking", "subcategory": "Vent Hoods", "detail_category": "Wall & Chimney Hoods",
            "primary_image": "https://assets.skulytics.io/assets/images/MVEM1721F-101945554.webp", "color": "Stainless Steel",
            "built_in": "Yes", "msrp_usd": 949.0, "map_usd": 849.0, "retail_low_usd": 799.0, "retail_source": "AJ Madison",
            "effective_price_usd": 949.0, "width_in": 30.0, "depth_in": 19.69, "height_in": 42.0,
            "door_open_width_in": 30.0, "door_open_depth_in": 19.69, "clearance_text": '24"-30" above cooktop',
            "energy_kwh_yr": 95.0, "shipping_weight_lbs": 54.0, "cubic_feet": 9.8, "energy_star": 0, "ada_compliant": 0,
            "product_url": "https://www.lg.com/us/cooking-appliances/lg-lshd3080st",
            "short_description": "High-airflow 600 CFM wall-mount pyramid chimney hood outperforming 350 CFM builder hoods.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LSHD3080ST"}],
            "specs": [{"section": "Performance", "spec": "Max Airflow", "value": "600 CFM"}],
            "features": [{"feature": "600 CFM 5-Speed Blower", "description": "71% higher airflow than 350 CFM hoods."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/MVEM1721F-101945554.webp"}],
            "certifications": [],
            "rebates": [],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "WM6700HBA", "brand_name": "LG", "status": "Active",
            "name": "LG 5.0 Cu. Ft. Mega Capacity Smart Front Load Washer",
            "category": "Washers & Dryers", "subcategory": "Washers", "detail_category": "Front Load Washers",
            "primary_image": "https://assets.skulytics.io/assets/images/WM6998HBA-101945333.webp", "color": "Black Steel",
            "built_in": "No", "msrp_usd": 1399.0, "map_usd": 1199.0, "retail_low_usd": 999.0, "retail_source": "Home Depot",
            "effective_price_usd": 1399.0, "width_in": 27.0, "depth_in": 33.25, "height_in": 39.0,
            "door_open_width_in": 27.0, "door_open_depth_in": 55.0, "clearance_text": 'Sides 1", Top 1", Back 4"',
            "energy_kwh_yr": 105.0, "shipping_weight_lbs": 216.0, "cubic_feet": 28.4, "energy_star": 1, "ada_compliant": 1,
            "product_url": "https://www.lg.com/us/washers/lg-wm6700hba",
            "short_description": "5.0 cu. ft. TurboWash 360 front-load washer with AI DD fabric sensing.",
            "documents": [{"role": "Energy Guide", "url": "https://www.lg.com/us/support/product/lg-WM6700HBA"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '27.00"'}],
            "features": [{"feature": "TurboWash 360", "description": "Heavy loads in under 30 minutes."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/WM6998HBA-101945333.webp"}],
            "certifications": [{"name": "ENERGY STAR Most Efficient"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "WM6700HWA", "color": "White"}], "recommended_packages": []},
        },
        {
            "sku": "WM3400CW", "brand_name": "LG", "status": "Active",
            "name": "LG 4.5 Cu. Ft. Multi-Family Closet-Depth Front Load Washer",
            "category": "Washers & Dryers", "subcategory": "Washers", "detail_category": "Front Load Washers",
            "primary_image": "https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp", "color": "White",
            "built_in": "No", "msrp_usd": 949.0, "map_usd": 849.0, "retail_low_usd": 749.0, "retail_source": "Lowe's",
            "effective_price_usd": 949.0, "width_in": 27.0, "depth_in": 30.25, "height_in": 39.0,
            "door_open_width_in": 27.0, "door_open_depth_in": 51.5, "clearance_text": 'Closet-Depth Sides 1", Back 4"',
            "energy_kwh_yr": 95.0, "shipping_weight_lbs": 203.0, "cubic_feet": 25.9, "energy_star": 1, "ada_compliant": 1,
            "product_url": "https://www.lg.com/us/washers/lg-wm3400cw",
            "short_description": "Stackable 27-inch closet-depth washer engineered for multi-family alcoves.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-WM3400CW"}],
            "specs": [{"section": "Dimensions/Clearances/Weights", "spec": "Width", "value": '27.00"'}],
            "features": [{"feature": "Closet-Depth 30.25 in.", "description": "Fits compact alcoves."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/WKHC252HWA-101945357.webp"}],
            "certifications": [{"name": "ENERGY STAR Certified"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [], "recommended_packages": []},
        },
        {
            "sku": "LDP6810SS", "brand_name": "LG", "status": "Active",
            "name": 'LG 24" Top Control Smart Dishwasher with QuadWash Pro & TrueSteam',
            "category": "Dishwashers", "subcategory": "Dishwashers", "detail_category": "Built-In Dishwashers",
            "primary_image": "https://assets.skulytics.io/assets/images/LDPH5554S-101948360.webp", "color": "PrintProof Stainless Steel",
            "built_in": "Yes", "msrp_usd": 1099.0, "map_usd": 949.0, "retail_low_usd": 849.0, "retail_source": "Home Depot",
            "effective_price_usd": 1099.0, "width_in": 23.75, "depth_in": 24.63, "height_in": 33.63,
            "door_open_width_in": 23.75, "door_open_depth_in": 49.25, "clearance_text": '24" standard cabinet opening',
            "energy_kwh_yr": 238.0, "shipping_weight_lbs": 101.0, "cubic_feet": 16.2, "energy_star": 1, "ada_compliant": 0,
            "product_url": "https://www.lg.com/us/dishwashers/lg-ldp6810ss",
            "short_description": "Ultra-quiet 42 dBA commercial-ready dishwasher with TrueSteam sanitization.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LDP6810SS"}],
            "specs": [{"section": "Acoustics", "spec": "Noise Level", "value": "42 dBA"}],
            "features": [{"feature": "TrueSteam", "description": "NSF sanitization and spot reduction."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/LDPH5554S-101948360.webp"}],
            "certifications": [{"name": "ENERGY STAR Certified"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LDP6810BD", "color": "Black Stainless"}], "recommended_packages": []},
        },
        {
            "sku": "LDT5678SS", "brand_name": "LG", "status": "Active",
            "name": 'LG 24" ADA-Ready Top Control Dishwasher with QuadWash',
            "category": "Dishwashers", "subcategory": "Dishwashers", "detail_category": "Built-In Dishwashers",
            "primary_image": "https://assets.skulytics.io/assets/images/LDTH5554S-101948345.webp", "color": "PrintProof Stainless Steel",
            "built_in": "Yes", "msrp_usd": 849.0, "map_usd": 749.0, "retail_low_usd": 649.0, "retail_source": "Lowe's",
            "effective_price_usd": 849.0, "width_in": 23.75, "depth_in": 24.63, "height_in": 32.5,
            "door_open_width_in": 23.75, "door_open_depth_in": 48.5, "clearance_text": '24" ADA low-height cabinet opening',
            "energy_kwh_yr": 258.0, "shipping_weight_lbs": 94.0, "cubic_feet": 15.8, "energy_star": 1, "ada_compliant": 1,
            "product_url": "https://www.lg.com/us/dishwashers/lg-ldt5678ss",
            "short_description": "Quiet 44 dBA QuadWash dishwasher meeting ADA & ENERGY STAR specs.",
            "documents": [{"role": "Quick Specs", "url": "https://www.lg.com/us/support/product/lg-LDT5678SS"}],
            "specs": [{"section": "Acoustics", "spec": "Noise Level", "value": "44 dBA"}],
            "features": [{"feature": "QuadWash 4-Arm Spray", "description": "Multi-motion spray arms."}],
            "assets": [{"type": "image", "url": "https://assets.skulytics.io/assets/images/LDTH5554S-101948345.webp"}],
            "certifications": [{"name": "ENERGY STAR Certified"}, {"name": "ADA Compliant"}],
            "rebates": [promo_rebate],
            "relations": {"color_relation": [{"sku": "LDT5678BD", "color": "Black Stainless"}], "recommended_packages": []},
        },
    ]

    competitors = {
        "GNE27JYMFS": {
            "sku": "GNE27JYMFS", "brand_name": "GE", "name": "GE 27.0 cu. ft. French-Door Refrigerator",
            "category": "Refrigeration", "subcategory": "Refrigerators", "detail_category": "French Door Refrigerators",
            "primary_image": _make_svg_thumb("GNE27JYMFS", "Competitor Ref", "#475569"), "color": "Fingerprint Resistant Stainless",
            "built_in": "No", "msrp_usd": 2499.0, "width_in": 35.75, "depth_in": 35.875, "height_in": 69.875, "energy_star": 1,
        },
        "JVW5301SJSS": {
            "sku": "JVW5301SJSS", "brand_name": "GE", "name": 'GE 30" Wall-Mount Pyramid Chimney Hood',
            "category": "Cooking", "subcategory": "Vent Hoods", "detail_category": "Wall & Chimney Hoods",
            "primary_image": _make_svg_thumb("JVW5301SJSS", "Competitor Ref", "#475569"), "color": "Stainless Steel",
            "built_in": "Yes", "msrp_usd": 699.0, "width_in": 30.0, "depth_in": 19.5, "height_in": 38.0, "energy_star": 0,
        },
        "RF29BB8600QL": {
            "sku": "RF29BB8600QL", "brand_name": "Samsung", "name": "Samsung Bespoke 29 cu. ft. 4-Door French Door Refrigerator",
            "category": "Refrigeration", "subcategory": "Refrigerators", "detail_category": "French Door Refrigerators",
            "primary_image": _make_svg_thumb("RF29BB8600QL", "Competitor Ref", "#475569"), "color": "Stainless Steel",
            "built_in": "No", "msrp_usd": 3199.0, "width_in": 35.75, "depth_in": 34.25, "height_in": 70.0, "energy_star": 1,
        },
        "WFW6605MC": {
            "sku": "WFW6605MC", "brand_name": "Whirlpool", "name": "Whirlpool 5.0 cu. ft. Smart Front Load Washer",
            "category": "Washers & Dryers", "subcategory": "Washers", "detail_category": "Front Load Washers",
            "primary_image": _make_svg_thumb("WFW6605MC", "Competitor Ref", "#475569"), "color": "Metallic Slate",
            "built_in": "No", "msrp_usd": 1149.0, "width_in": 27.0, "depth_in": 33.25, "height_in": 38.63, "energy_star": 1,
        },
    }
    return lg_models, competitors


class SharedTTLStore:
    """Multi-worker safe TTL store backed by SQLite uc7_ephemeral_kv with in-memory fallback."""

    def __init__(self, namespace: str, default_ttl_seconds: int = 1800) -> None:
        self.namespace = namespace
        self.default_ttl = default_ttl_seconds
        self._lock = threading.Lock()
        self._memory: dict[str, tuple[float, Any]] = {}

    def _connect(self, sqlite_path: str | Path | None) -> sqlite3.Connection | None:
        if not sqlite_path:
            return None
        path = Path(sqlite_path)
        if not path.parent.exists():
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
            except OSError:
                return None
        try:
            conn = sqlite3.connect(str(path), timeout=5.0)
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS uc7_ephemeral_kv (
                    namespace TEXT NOT NULL,
                    key TEXT NOT NULL,
                    value_json TEXT NOT NULL,
                    expires_at REAL NOT NULL,
                    PRIMARY KEY (namespace, key)
                )
                """
            )
            return conn
        except sqlite3.Error:
            return None

    def get(self, key: str, sqlite_path: str | Path | None = None) -> Any | None:
        now = time.time()
        conn = self._connect(sqlite_path)
        if conn is not None:
            try:
                row = conn.execute(
                    "SELECT value_json, expires_at FROM uc7_ephemeral_kv WHERE namespace = ? AND key = ?",
                    (self.namespace, key),
                ).fetchone()
                if row is not None:
                    if float(row[1]) <= now:
                        conn.execute(
                            "DELETE FROM uc7_ephemeral_kv WHERE namespace = ? AND key = ?",
                            (self.namespace, key),
                        )
                        conn.commit()
                        return None
                    return json.loads(row[0])
            except (sqlite3.Error, ValueError):
                pass
            finally:
                conn.close()

        with self._lock:
            entry = self._memory.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if expires_at <= now:
                self._memory.pop(key, None)
                return None
            return value

    def set(self, key: str, value: Any, ttl_seconds: int | None = None, sqlite_path: str | Path | None = None) -> None:
        ttl = self.default_ttl if ttl_seconds is None else ttl_seconds
        expires_at = time.time() + max(1, ttl)

        with self._lock:
            self._memory[key] = (expires_at, value)

        conn = self._connect(sqlite_path)
        if conn is not None:
            try:
                conn.execute(
                    """
                    INSERT INTO uc7_ephemeral_kv (namespace, key, value_json, expires_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(namespace, key) DO UPDATE SET
                        value_json=excluded.value_json,
                        expires_at=excluded.expires_at
                    """,
                    (self.namespace, key, json.dumps(value, ensure_ascii=False), expires_at),
                )
                conn.execute("DELETE FROM uc7_ephemeral_kv WHERE expires_at <= ?", (time.time(),))
                conn.commit()
            except sqlite3.Error:
                pass
            finally:
                conn.close()

    def delete(self, key: str, sqlite_path: str | Path | None = None) -> bool:
        with self._lock:
            mem_deleted = self._memory.pop(key, None) is not None
        db_deleted = False
        conn = self._connect(sqlite_path)
        if conn is not None:
            try:
                cur = conn.execute(
                    "DELETE FROM uc7_ephemeral_kv WHERE namespace = ? AND key = ?",
                    (self.namespace, key),
                )
                conn.commit()
                db_deleted = cur.rowcount > 0
            except sqlite3.Error:
                pass
            finally:
                conn.close()
        return mem_deleted or db_deleted


_SESSION_STORE = SharedTTLStore("sessions", default_ttl_seconds=1800)
_QUOTE_STORE = SharedTTLStore("quotes", default_ttl_seconds=7200)


def load_uc7_config() -> dict[str, Any]:
    """Load and sanitize UC7 runtime configuration from disk/env."""
    candidates = [
        _clean_str(os.environ.get("UC7_A2UI_CONFIG_PATH")),
        ".secrets/uc7-a2ui.local.json",
        DEFAULT_CONFIG_PATH,
    ]
    raw_cfg: dict[str, Any] = {}
    for candidate in candidates:
        if not candidate:
            continue
        path = Path(candidate)
        if path.is_file():
            try:
                raw_cfg = json.loads(path.read_text(encoding="utf-8-sig"))
                break
            except (OSError, ValueError):
                continue

    llm_raw = raw_cfg.get("llm") if isinstance(raw_cfg.get("llm"), dict) else {}
    dec_raw = raw_cfg.get("decisionLlm") if isinstance(raw_cfg.get("decisionLlm"), dict) else {}
    sk_raw = raw_cfg.get("skulytics") if isinstance(raw_cfg.get("skulytics"), dict) else {}

    endpoint = _clean_str(llm_raw.get("endpoint") or os.environ.get("UC7_AZURE_OPENAI_ENDPOINT")) or DEFAULT_AZURE_ENDPOINT
    api_key = _clean_str(llm_raw.get("apiKey") or os.environ.get("UC7_AZURE_OPENAI_API_KEY"))
    model = _clean_str(llm_raw.get("model") or os.environ.get("UC7_AZURE_OPENAI_MODEL")) or DEFAULT_MODEL
    timeout_s = float(llm_raw.get("timeoutSeconds") or 35)

    dec_endpoint = (
        _clean_str(dec_raw.get("endpoint") or os.environ.get("UC7_DECISION_LLM_ENDPOINT"))
        or DEFAULT_DECISION_ENDPOINT
    ).rstrip("/")
    dec_systemone = _clean_str(
        dec_raw.get("systemOneEndpoint") or os.environ.get("UC7_DECISION_LLM_SYSTEMONE_ENDPOINT")
    )
    if not dec_systemone:
        if ".openai.azure.com" in dec_endpoint:
            prefix = dec_endpoint.split(".openai.azure.com", 1)[0]
            dec_systemone = f"{prefix}.services.ai.azure.com/providers/microsoft/v1/systemone"
        else:
            dec_systemone = DEFAULT_DECISION_SYSTEMONE_ENDPOINT
    dec_api_key = _clean_str(dec_raw.get("apiKey") or os.environ.get("UC7_DECISION_LLM_API_KEY"))
    dec_model = _clean_str(dec_raw.get("model") or os.environ.get("UC7_DECISION_LLM_MODEL")) or DEFAULT_DECISION_MODEL
    dec_slot_model = _clean_str(dec_raw.get("slotModel") or os.environ.get("UC7_DECISION_LLM_SLOT_MODEL")) or DEFAULT_DECISION_SLOT_MODEL
    dec_timeout_s = float(dec_raw.get("timeoutSeconds") or 10)

    sk_key = _clean_str(
        sk_raw.get("apiKey")
        or sk_raw.get("secretApiKey")
        or os.environ.get("SKULYTICS_API_KEY")
        or os.environ.get("SKULYTICS_SECRET_API_KEY")
    )
    sk_base = _clean_str(sk_raw.get("baseUrl")) or DEFAULT_SKULYTICS_BASE

    sqlite_path = _clean_str(os.environ.get("UC7_A2UI_SQLITE_PATH") or raw_cfg.get("sqlitePath")) or DEFAULT_SQLITE_PATH
    service_api_key = _clean_str(raw_cfg.get("serviceApiKey") or os.environ.get("UC7_SERVICE_API_KEY"))
    stream_token_secret = _clean_str(raw_cfg.get("streamTokenSecret") or os.environ.get("UC7_STREAM_TOKEN_SECRET"))

    raw_stream_ttl = _clean_str(os.environ.get("UC7_STREAM_TOKEN_TTL_SECONDS")) or raw_cfg.get("streamTokenTtlSeconds")
    try:
        stream_token_ttl = int(raw_stream_ttl) if raw_stream_ttl not in (None, "") else DEFAULT_STREAM_TOKEN_TTL_SECONDS
    except (TypeError, ValueError):
        stream_token_ttl = DEFAULT_STREAM_TOKEN_TTL_SECONDS
    stream_token_ttl = max(60, min(900, stream_token_ttl))

    stream_public_base = (
        _clean_str(os.environ.get("UC7_STREAM_TOKEN_PUBLIC_BASE_URL") or raw_cfg.get("streamTokenPublicBaseUrl"))
        or DEFAULT_STREAM_PUBLIC_BASE_URL
    ).rstrip("/")

    env_origins = _clean_str(os.environ.get("UC7_ALLOWED_SF_ORIGINS"))
    if env_origins:
        raw_origins = [part for part in env_origins.split(",")]
    elif isinstance(raw_cfg.get("allowedStreamOrigins"), list):
        raw_origins = list(raw_cfg["allowedStreamOrigins"])
    else:
        raw_origins = list(DEFAULT_ALLOWED_SF_ORIGINS)
    allowed_stream_origins = [
        _clean_str(item).rstrip("/").lower()
        for item in raw_origins
        if _clean_str(item)
    ]

    env_ttl = _clean_str(os.environ.get("UC7_DATA_RETENTION_TTL_SECONDS"))
    if env_ttl:
        try:
            retention_ttl = max(0, int(env_ttl))
        except ValueError:
            retention_ttl = 0
    elif raw_cfg.get("dataRetentionTtlSeconds") is not None:
        try:
            retention_ttl = max(0, int(raw_cfg["dataRetentionTtlSeconds"]))
        except (TypeError, ValueError):
            retention_ttl = 0
    else:
        retention_ttl = 0

    env_persist = _clean_str(os.environ.get("UC7_PERSIST_LIVE_LOOKUPS")).lower()
    if env_persist in ("1", "true", "yes"):
        persist_live = True
    elif env_persist in ("0", "false", "no"):
        persist_live = False
    elif sk_raw.get("persistLiveLookups") is not None:
        persist_live = bool(sk_raw["persistLiveLookups"])
    else:
        persist_live = True

    partner_sqlite_path = _clean_str(
        os.environ.get("UC7_PARTNER_SQLITE_PATH") or raw_cfg.get("partnerSqlitePath")
    ) or str(Path(sqlite_path).parent / "partner_ops.db")

    def _parse_email_list(env_key: str, cfg_key: str) -> list[str]:
        raw_env = _clean_str(os.environ.get(env_key))
        if raw_env:
            raw_list = [p for p in raw_env.split(",")]
        elif isinstance(raw_cfg.get(cfg_key), list):
            raw_list = list(raw_cfg[cfg_key])
        else:
            raw_list = []
        return [_clean_str(item).lower() for item in raw_list if _clean_str(item)]

    demo_partner_emails = _parse_email_list("UC7_DEMO_PARTNER_EMAILS", "demoPartnerEmails")
    demo_admin_emails = _parse_email_list("UC7_DEMO_ADMIN_EMAILS", "demoAdminEmails")

    env_sim = _clean_str(os.environ.get("UC7_ENABLE_DEMO_BSR_SIMULATOR")).lower()
    if env_sim in ("1", "true", "yes"):
        enable_demo_bsr_sim = True
    elif env_sim in ("0", "false", "no"):
        enable_demo_bsr_sim = False
    elif raw_cfg.get("enableDemoBsrSimulator") is not None:
        enable_demo_bsr_sim = bool(raw_cfg["enableDemoBsrSimulator"])
    else:
        enable_demo_bsr_sim = False

    return {
        "llm": {
            "provider": _clean_str(llm_raw.get("provider")) or "azure_openai_responses",
            "endpoint": endpoint,
            "apiKey": api_key,
            "model": model,
            "timeoutSeconds": timeout_s,
        },
        "decisionLlm": {
            "provider": _clean_str(dec_raw.get("provider")) or "azure_systemone_hybrid",
            "endpoint": dec_endpoint,
            "systemOneEndpoint": dec_systemone.rstrip("/"),
            "model": dec_model,
            "slotModel": dec_slot_model,
            "apiKey": dec_api_key,
            "timeoutSeconds": dec_timeout_s,
        },
        "skulytics": {
            "baseUrl": sk_base.rstrip("/"),
            "apiKey": sk_key,
            "persistLiveLookups": persist_live,
        },
        "sqlitePath": sqlite_path,
        "partnerSqlitePath": partner_sqlite_path,
        "demoPartnerEmails": demo_partner_emails,
        "demoAdminEmails": demo_admin_emails,
        "enableDemoBsrSimulator": enable_demo_bsr_sim,
        "serviceApiKey": service_api_key,
        "streamTokenSecret": stream_token_secret,
        "streamTokenTtlSeconds": stream_token_ttl,
        "streamTokenPublicBaseUrl": stream_public_base,
        "allowedStreamOrigins": allowed_stream_origins,
        "sessionTtlSeconds": int(raw_cfg.get("sessionTtlSeconds") or 1800),
        "dataRetentionTtlSeconds": retention_ttl,
    }


def _is_record_fresh(synced_at: str | None, ttl_seconds: int, now_ts: float | None = None) -> bool:
    """Return True when cached record is valid. ttl_seconds <= 0 disables auto-expiration."""
    if ttl_seconds <= 0:
        return True
    raw = _clean_str(synced_at)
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


def _is_lg_brand(brand_name: Any) -> bool:
    return _clean_str(brand_name).upper() in _LG_BRAND_NAMES


def _parse_skulytics_number(value: Any) -> float | None:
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


_NEGATION_PREFIX_RE = re.compile(
    r"\b(?:no|not|without|ban(?:ned|ning|s)?|prohibit(?:ed|ing|s)?|forbid(?:den|s)?|avoid|exclude|forget|drop|skip|instead\s+of|rather\s+than)\b(?:\s+\w+){0,2}\s*$",
    re.IGNORECASE,
)


def _unescape_strings(val: Any) -> Any:
    if isinstance(val, str):
        return html.unescape(val)
    if isinstance(val, list):
        return [_unescape_strings(x) for x in val]
    if isinstance(val, dict):
        return {k: _unescape_strings(v) for k, v in val.items()}
    return val


def _row_to_product_dict(row: sqlite3.Row, conn: sqlite3.Connection) -> dict[str, Any]:
    item = _unescape_strings(dict(row))
    sku = item["sku"]
    details = conn.execute(
        "SELECT features_json, assets_json, documents_json, certifications_json, rebates_json, relations_json "
        "FROM lg_product_details WHERE sku = ?",
        (sku,),
    ).fetchone()
    specs_rows = conn.execute("SELECT section, spec, value FROM lg_product_specs WHERE sku = ?", (sku,)).fetchall()
    filters_rows = conn.execute("SELECT field, value FROM lg_product_filters WHERE sku = ?", (sku,)).fetchall()
    item["specs"] = [_unescape_strings(dict(r)) for r in specs_rows]
    item["filters"] = [_unescape_strings(dict(r)) for r in filters_rows]
    if details:
        for col, target, default_val in (
            ("features_json", "features", []),
            ("assets_json", "assets", []),
            ("documents_json", "documents", []),
            ("certifications_json", "certifications", []),
            ("rebates_json", "rebates", []),
            ("relations_json", "relations", {}),
        ):
            try:
                item[target] = _unescape_strings(json.loads(details[col] or json.dumps(default_val)))
            except ValueError:
                item[target] = default_val
    else:
        item.update({"features": [], "assets": [], "documents": [], "certifications": [], "rebates": [], "relations": {}})
    return item


class CatalogRepository:
    """2-role catalog repository backed by SQLite with built-in fallback."""

    def __init__(self, sqlite_path: str | Path) -> None:
        self.sqlite_path = Path(sqlite_path)
        self._builtin_lg, self._builtin_comp = _builtin_dataset()

    def _connect(self) -> sqlite3.Connection | None:
        if not self.sqlite_path.is_file():
            return None
        try:
            conn = sqlite3.connect(str(self.sqlite_path))
            conn.row_factory = sqlite3.Row
            row = conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='lg_products'").fetchone()
            if not row:
                conn.close()
                return None
            return conn
        except sqlite3.Error:
            return None

    def _connect_rw(self) -> sqlite3.Connection | None:
        if not self.sqlite_path:
            return None
        if not self.sqlite_path.parent.exists():
            try:
                self.sqlite_path.parent.mkdir(parents=True, exist_ok=True)
            except OSError:
                return None
        try:
            conn = sqlite3.connect(str(self.sqlite_path), timeout=5.0)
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
            existing_cols = {r[1] for r in conn.execute("PRAGMA table_info(lg_products)").fetchall()}
            for col_name, col_type in (
                ("noise_dba", "REAL"),
                ("fuel_type", "TEXT"),
                ("venting_type", "TEXT"),
                ("item_role", "TEXT DEFAULT 'APPLIANCE'"),
                ("brand_tier", "TEXT DEFAULT 'CORE'"),
                ("upc", "TEXT"),
                ("discontinued_at", "TEXT"),
                ("successor_sku", "TEXT"),
            ):
                if col_name not in existing_cols:
                    conn.execute(f"ALTER TABLE lg_products ADD COLUMN {col_name} {col_type}")
            return conn
        except sqlite3.Error:
            return None

    def _table_columns(self, conn: sqlite3.Connection, table: str) -> set[str]:
        try:
            return {r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
        except sqlite3.Error:
            return set()

    def get_competitor_by_brand(
        self,
        brand_name: str,
        category: str | None = None,
        limit: int = 3,
        ttl_seconds: int = 0,
    ) -> list[dict[str, Any]]:
        target_brand = _clean_str(brand_name).lower()
        if not target_brand:
            return []
        conn = self._connect()
        if conn is not None:
            try:
                clauses = ["LOWER(brand_name) = ?"]
                params: list[Any] = [target_brand]
                if category:
                    clauses.append("category = ?")
                    params.append(category)
                is_luxury_brand = target_brand in {b.lower() for b in _LUXURY_COMPETITOR_BRANDS}
                flagship_order = (
                    "CASE WHEN msrp_usd IS NOT NULL AND msrp_usd > 0 THEN 0 ELSE 1 END ASC, "
                    "CASE WHEN LOWER(COALESCE(subcategory, '')) IN "
                    "('ranges', 'refrigerators', 'ovens', 'cooktops', 'dishwashers', 'washers', 'dryers') "
                    "AND LOWER(COALESCE(detail_category, '') || ' ' || COALESCE(name, '')) NOT LIKE '%drawer%' "
                    "THEN 0 ELSE 1 END ASC"
                )
                if is_luxury_brand:
                    order_sql = (
                        f"{flagship_order}, "
                        "CASE WHEN width_in IS NOT NULL AND width_in BETWEEN 23.0 AND 42.5 THEN 0 ELSE 1 END ASC, "
                        "COALESCE(msrp_usd, 0) DESC"
                    )
                else:
                    order_sql = f"{flagship_order}, COALESCE(msrp_usd, 99999) ASC"
                rows = conn.execute(
                    f"SELECT * FROM competitor_refs WHERE {' AND '.join(clauses)} ORDER BY {order_sql} LIMIT ?",
                    (*params, limit),
                ).fetchall()
                out: list[dict[str, Any]] = []
                for row in rows:
                    if not _is_record_fresh(row["synced_at"], ttl_seconds):
                        continue
                    item = dict(row)
                    for col, target_k in (("filters_json", "filters"), ("specs_json", "specs")):
                        try:
                            item[target_k] = json.loads(item.get(col) or "[]")
                        except ValueError:
                            item[target_k] = []
                    out.append(item)
                if out:
                    return out
            finally:
                conn.close()
        out_builtin = [
            dict(c) for c in self._builtin_comp.values()
            if _clean_str(c.get("brand_name")).lower() == target_brand
            and (not category or c.get("category") == category)
        ]
        return out_builtin[:limit]

    def get_lg_by_sku(self, sku: str, ttl_seconds: int = 0, sqlite_only: bool = False) -> dict[str, Any] | None:
        target = sku.strip().upper()
        conn = self._connect()
        if conn is not None:
            try:
                row = conn.execute("SELECT * FROM lg_products WHERE UPPER(sku) = ? LIMIT 1", (target,)).fetchone()
                if row:
                    if _is_record_fresh(row["synced_at"], ttl_seconds):
                        return _row_to_product_dict(row, conn)
                    return None
            finally:
                conn.close()
        if sqlite_only:
            return None
        return next((dict(item) for item in self._builtin_lg if item["sku"].upper() == target), None)

    def get_competitor_ref(self, sku: str, ttl_seconds: int = 0, sqlite_only: bool = False) -> dict[str, Any] | None:
        target = sku.strip().upper()
        conn = self._connect()
        if conn is not None:
            try:
                row = conn.execute("SELECT * FROM competitor_refs WHERE UPPER(sku) = ? LIMIT 1", (target,)).fetchone()
                if row:
                    if not _is_record_fresh(row["synced_at"], ttl_seconds):
                        return None
                    item = dict(row)
                    for col, target_k in (("filters_json", "filters"), ("specs_json", "specs")):
                        try:
                            item[target_k] = json.loads(item.get(col) or "[]")
                        except ValueError:
                            item[target_k] = []
                    return item
            finally:
                conn.close()
        if sqlite_only:
            return None
        comp = self._builtin_comp.get(target)
        return dict(comp) if comp else None

    def upsert_competitor_ref(self, item: dict[str, Any], synced_at: str | None = None) -> bool:
        """Cumulative write-through UPSERT into competitor_refs (blocks LG brands)."""
        brand_name = _clean_str(item.get("brand_name") or "Competitor")
        if _is_lg_brand(brand_name):
            return False
        sku = _clean_str(item.get("sku")).upper()
        if not sku:
            return False
        stamp = synced_at or datetime.now(timezone.utc).isoformat()
        conn = self._connect_rw()
        if conn is None:
            return False
        try:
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
                    brand_name,
                    _clean_str(item.get("name")) or sku,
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
                    stamp,
                ),
            )
            conn.executemany(
                "INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                [
                    ("last_write_through_competitor", sku),
                    ("last_write_through_at", stamp),
                ],
            )
            conn.commit()
            return True
        except sqlite3.Error:
            return False
        finally:
            conn.close()

    def upsert_lg_product(self, item: dict[str, Any], synced_at: str | None = None) -> bool:
        """Cumulative write-through UPSERT into lg_products + details + FTS5 (LG brands only)."""
        brand_name = _clean_str(item.get("brand_name") or "LG")
        if not _is_lg_brand(brand_name):
            return False
        sku = _clean_str(item.get("sku")).upper()
        if not sku:
            return False
        stamp = synced_at or datetime.now(timezone.utc).isoformat()
        eff_price = (
            item.get("effective_price_usd")
            or item.get("msrp_usd")
            or item.get("map_usd")
            or item.get("retail_low_usd")
        )
        conn = self._connect_rw()
        if conn is None:
            return False
        try:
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
                    review_rating, review_count,
                    product_url, short_description, synced_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(sku) DO UPDATE SET
                    product_id=excluded.product_id, brand_sku=excluded.brand_sku, brand_name=excluded.brand_name,
                    name=excluded.name, status=excluded.status, category=excluded.category,
                    subcategory=excluded.subcategory, detail_category=excluded.detail_category,
                    primary_image=excluded.primary_image, color=excluded.color, built_in=excluded.built_in,
                    msrp_usd=excluded.msrp_usd, map_usd=excluded.map_usd,
                    retail_low_usd=excluded.retail_low_usd, retail_source=excluded.retail_source,
                    effective_price_usd=excluded.effective_price_usd,
                    width_in=excluded.width_in, depth_in=excluded.depth_in, height_in=excluded.height_in,
                    weight_lbs=excluded.weight_lbs,
                    door_open_width_in=excluded.door_open_width_in, door_open_depth_in=excluded.door_open_depth_in,
                    clearance_text=excluded.clearance_text,
                    energy_kwh_yr=excluded.energy_kwh_yr, shipping_weight_lbs=excluded.shipping_weight_lbs,
                    cubic_feet=excluded.cubic_feet,
                    energy_star=excluded.energy_star, ada_compliant=excluded.ada_compliant,
                    noise_dba=COALESCE(excluded.noise_dba, lg_products.noise_dba),
                    fuel_type=COALESCE(excluded.fuel_type, lg_products.fuel_type),
                    venting_type=COALESCE(excluded.venting_type, lg_products.venting_type),
                    review_rating=excluded.review_rating, review_count=excluded.review_count,
                    product_url=excluded.product_url, short_description=excluded.short_description,
                    synced_at=excluded.synced_at
                """,
                (
                    sku,
                    item.get("product_id"),
                    item.get("brand_sku") or sku,
                    brand_name,
                    _clean_str(item.get("name")) or sku,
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
                    item.get("review_rating"),
                    item.get("review_count") or 0,
                    item.get("product_url"),
                    item.get("short_description"),
                    stamp,
                ),
            )
            filters = item.get("filters") or []
            specs = item.get("specs") or []
            conn.execute("DELETE FROM lg_product_filters WHERE sku = ?", (sku,))
            conn.executemany(
                "INSERT INTO lg_product_filters (sku, field, value) VALUES (?, ?, ?)",
                [(sku, str(f.get("field", "")), str(f.get("value", ""))) for f in filters if isinstance(f, dict) and f.get("field")],
            )
            conn.execute("DELETE FROM lg_product_specs WHERE sku = ?", (sku,))
            conn.executemany(
                "INSERT INTO lg_product_specs (sku, section, spec, value) VALUES (?, ?, ?, ?)",
                [(sku, str(s.get("section", "General")), str(s.get("spec", "")), str(s.get("value", ""))) for s in specs if isinstance(s, dict) and s.get("spec")],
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
                    " ".join(f"{f.get('field', '')} {f.get('value', '')}" for f in filters if isinstance(f, dict)),
                    " ".join(f"{s.get('spec', '')} {s.get('value', '')}" for s in specs if isinstance(s, dict)),
                    " ".join(f.get("feature", "") for f in (item.get("features") or []) if isinstance(f, dict)),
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
                    _clean_str(item.get("name")) or sku,
                    item.get("category") or "",
                    item.get("subcategory") or "",
                    item.get("detail_category") or "",
                    item.get("color") or "",
                    search_tokens,
                ),
            )
            conn.executemany(
                "INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                [
                    ("last_write_through_lg", sku),
                    ("last_write_through_at", stamp),
                ],
            )
            conn.commit()
            return True
        except sqlite3.Error:
            return False
        finally:
            conn.close()

    def prune_expired(self, ttl_seconds: int, now_ts: float | None = None) -> dict[str, Any]:
        """Retention lifecycle cleaner. Disabled (no-op) whenever ttl_seconds <= 0."""
        if ttl_seconds <= 0:
            return {"lg_products_pruned": 0, "competitor_refs_pruned": 0, "skipped": True}
        conn = self._connect_rw()
        if conn is None:
            return {"lg_products_pruned": 0, "competitor_refs_pruned": 0, "skipped": True}
        lg_pruned = 0
        comp_pruned = 0
        try:
            comp_rows = conn.execute("SELECT sku, synced_at FROM competitor_refs").fetchall()
            expired_comp = [r["sku"] for r in comp_rows if not _is_record_fresh(r["synced_at"], ttl_seconds, now_ts=now_ts)]
            if expired_comp:
                placeholders = ",".join("?" for _ in expired_comp)
                conn.execute(f"DELETE FROM competitor_refs WHERE sku IN ({placeholders})", expired_comp)
                comp_pruned = len(expired_comp)

            lg_rows = conn.execute("SELECT sku, synced_at FROM lg_products").fetchall()
            expired_lg = [r["sku"] for r in lg_rows if not _is_record_fresh(r["synced_at"], ttl_seconds, now_ts=now_ts)]
            if expired_lg:
                placeholders = ",".join("?" for _ in expired_lg)
                for tbl in ("lg_product_filters", "lg_product_specs", "lg_product_details", "lg_products_fts", "lg_products"):
                    conn.execute(f"DELETE FROM {tbl} WHERE sku IN ({placeholders})", expired_lg)
                lg_pruned = len(expired_lg)

            if comp_pruned or lg_pruned:
                conn.commit()
            return {"lg_products_pruned": lg_pruned, "competitor_refs_pruned": comp_pruned, "skipped": False}
        except sqlite3.Error:
            return {"lg_products_pruned": 0, "competitor_refs_pruned": 0, "skipped": True}
        finally:
            conn.close()

    def _build_sqlite_filter_clauses(
        self,
        criteria: dict[str, Any],
        cols: set[str],
        *,
        use_cat: bool = True,
        use_price: bool = True,
        use_width: bool = True,
        use_color: bool = True,
        use_energy: bool = True,
        use_ada: bool = True,
        use_builtin: bool = True,
        use_noise: bool = True,
        use_fuel: bool = True,
        use_venting: bool = True,
        use_fts: bool = True,
        fts_table_exists: bool = False,
    ) -> tuple[list[str], list[Any]]:
        clauses = [
            "COALESCE(status, 'Active') != 'Discontinued'",
            "LOWER(COALESCE(subcategory, '')) NOT LIKE '%part%'",
            "LOWER(COALESCE(detail_category, '')) NOT LIKE '%part%'",
        ]
        params: list[Any] = []
        if "item_role" in cols and not criteria.get("include_accessories"):
            clauses.append("COALESCE(item_role, 'APPLIANCE') = 'APPLIANCE'")
        if "brand_tier" in cols:
            req_tiers = [
                str(t).strip().upper()
                for t in (criteria.get("brand_tiers") or [])
                if str(t).strip().upper() in ("CORE", "STUDIO", "SIGNATURE")
            ]
            if req_tiers:
                t_ph = ",".join("?" for _ in req_tiers)
                clauses.append(f"COALESCE(brand_tier, 'CORE') IN ({t_ph})")
                params.extend(req_tiers)
            else:
                clauses.append("COALESCE(brand_tier, 'CORE') = 'CORE'")
        if use_cat and criteria.get("categories"):
            cats = criteria["categories"]
            placeholders = ",".join("?" for _ in cats)
            clauses.append(f"category IN ({placeholders})")
            params.extend(cats)
        if use_price and criteria.get("max_price_usd"):
            clauses.append("(COALESCE(effective_price_usd, msrp_usd, retail_low_usd, 99999) <= ?)")
            params.append(float(criteria["max_price_usd"]))
        if use_width and criteria.get("width_in"):
            w = float(criteria["width_in"])
            w_int = int(round(w))
            clauses.append(
                "(ABS(width_in - ?) <= 1.75 OR (width_in IS NULL AND (LOWER(name) LIKE ? OR LOWER(name) LIKE ?)))"
            )
            params.extend([w, f"%{w_int} inch%", f"%{w_int}\"%"])
        if use_color and criteria.get("color"):
            clauses.append("LOWER(COALESCE(color, '')) LIKE ?")
            params.append(f"%{criteria['color'].lower()}%")
        if use_energy and criteria.get("energy_star"):
            clauses.append("energy_star = 1")
        if use_ada and criteria.get("ada_compliant"):
            clauses.append("ada_compliant = 1")
        if use_builtin and criteria.get("built_in"):
            clauses.append(
                "(LOWER(COALESCE(built_in, 'No')) = 'yes' OR LOWER(name) LIKE '%counter-depth%' OR LOWER(name) LIKE '%counter depth%' OR LOWER(name) LIKE '%zero clearance%' OR LOWER(name) LIKE '%built-in%' OR LOWER(name) LIKE '%slide-in%')"
            )
        if use_noise and criteria.get("max_noise_dba"):
            max_dba = float(criteria["max_noise_dba"])
            if "noise_dba" in cols:
                clauses.append(
                    "(noise_dba IS NOT NULL AND noise_dba <= ?)"
                )
                params.append(max_dba)
            else:
                clauses.append("LOWER(name) LIKE ?")
                params.append(f"%{int(round(max_dba))}dba%")
        if use_fuel and criteria.get("fuel_type"):
            ft = str(criteria["fuel_type"]).strip().lower()
            if "fuel_type" in cols:
                clauses.append("(LOWER(COALESCE(fuel_type, '')) LIKE ? OR LOWER(name) LIKE ?)")
                params.extend([f"%{ft}%", f"%{ft}%"])
            else:
                clauses.append("LOWER(name) LIKE ?")
                params.append(f"%{ft}%")
        if use_venting and criteria.get("venting_type"):
            vt = str(criteria["venting_type"]).strip().lower()
            if "venting_type" in cols:
                clauses.append("(LOWER(COALESCE(venting_type, '')) LIKE ? OR LOWER(name) LIKE '%ventless%' OR LOWER(name) LIKE '%heat pump%' OR LOWER(name) LIKE '%heatpump%')")
                params.append(f"%{vt}%")
            else:
                clauses.append("(LOWER(name) LIKE '%ventless%' OR LOWER(name) LIKE '%heat pump%' OR LOWER(name) LIKE '%heatpump%')")
        if use_fts and fts_table_exists and criteria.get("fts_terms"):
            safe_tokens = [re.sub(r"[^A-Za-z0-9]", "", t) for t in criteria["fts_terms"]]
            safe_tokens = [t for t in safe_tokens if len(t) >= 2]
            if safe_tokens:
                fts_expr = " OR ".join(f'"{t}"' for t in safe_tokens[:5])
                clauses.append("sku IN (SELECT sku FROM lg_products_fts WHERE lg_products_fts MATCH ?)")
                params.append(fts_expr)
        return clauses, params

    def probe_facets(self, conn: sqlite3.Connection | None, criteria: dict[str, Any]) -> dict[str, Any]:
        """Compute exact non-zero facet counts in current scope so narrowing UI never produces dead-ends."""
        if conn is None:
            cats = criteria.get("categories") or []
            pool = [
                p for p in self._builtin_lg
                if not cats or p.get("category") in cats
            ]
            by_cat: dict[str, int] = {}
            for p in self._builtin_lg:
                c = p.get("category") or "Other"
                by_cat[c] = by_cat.get(c, 0) + 1
            return {
                "total_active": len(pool),
                "total_catalog": len(self._builtin_lg),
                "by_category": by_cat,
                "ada_count": sum(1 for p in pool if p.get("ada_compliant")),
                "energy_star_count": sum(1 for p in pool if p.get("energy_star")),
                "quiet_42_count": sum(1 for p in pool if isinstance(p.get("noise_dba"), (int, float)) and p["noise_dba"] <= 42),
                "ventless_count": sum(1 for p in pool if "ventless" in str(p.get("venting_type") or p.get("name") or "").lower() or "heat pump" in str(p.get("name") or "").lower()),
                "induction_count": sum(1 for p in pool if "induction" in str(p.get("fuel_type") or p.get("name") or "").lower()),
                "built_in_count": sum(1 for p in pool if str(p.get("built_in") or "").lower() == "yes"),
                "compact_24_count": sum(1 for p in pool if isinstance(p.get("width_in"), (int, float)) and abs(p["width_in"] - 24.0) <= 1.25),
                "under_1500_count": sum(1 for p in pool if _effective_price(p) <= 1500),
                "under_2500_count": sum(1 for p in pool if _effective_price(p) <= 2500),
            }

        cols = self._table_columns(conn, "lg_products")
        base_clauses = [
            "COALESCE(status, 'Active') != 'Discontinued'",
            "LOWER(COALESCE(subcategory, '')) NOT LIKE '%part%'",
            "LOWER(COALESCE(detail_category, '')) NOT LIKE '%part%'",
        ]
        if "item_role" in cols and not criteria.get("include_accessories"):
            base_clauses.append("COALESCE(item_role, 'APPLIANCE') = 'APPLIANCE'")
        if "brand_tier" in cols and not criteria.get("brand_tiers"):
            base_clauses.append("COALESCE(brand_tier, 'CORE') = 'CORE'")
        by_cat_rows = conn.execute(
            f"SELECT category, COUNT(*) AS cnt FROM lg_products WHERE {' AND '.join(base_clauses)} GROUP BY category"
        ).fetchall()
        by_cat = {str(r["category"] or "Other"): int(r["cnt"]) for r in by_cat_rows}
        total_catalog = sum(by_cat.values())

        scope_clauses = list(base_clauses)
        scope_params: list[Any] = []
        if criteria.get("categories"):
            cats = criteria["categories"]
            placeholders = ",".join("?" for _ in cats)
            scope_clauses.append(f"category IN ({placeholders})")
            scope_params.extend(cats)

        noise_expr = "SUM(CASE WHEN noise_dba IS NOT NULL AND noise_dba <= 42 THEN 1 ELSE 0 END)" if "noise_dba" in cols else "0"
        vent_expr = (
            "SUM(CASE WHEN LOWER(COALESCE(venting_type, '')) LIKE '%ventless%' OR LOWER(name) LIKE '%ventless%' OR LOWER(name) LIKE '%heat pump%' THEN 1 ELSE 0 END)"
            if "venting_type" in cols
            else "SUM(CASE WHEN LOWER(name) LIKE '%ventless%' OR LOWER(name) LIKE '%heat pump%' THEN 1 ELSE 0 END)"
        )
        ind_expr = (
            "SUM(CASE WHEN LOWER(COALESCE(fuel_type, '')) LIKE '%induction%' OR LOWER(name) LIKE '%induction%' THEN 1 ELSE 0 END)"
            if "fuel_type" in cols
            else "SUM(CASE WHEN LOWER(name) LIKE '%induction%' THEN 1 ELSE 0 END)"
        )
        row = conn.execute(
            f"""
            SELECT
                COUNT(*) AS total_active,
                SUM(CASE WHEN ada_compliant = 1 THEN 1 ELSE 0 END) AS ada_count,
                SUM(CASE WHEN energy_star = 1 THEN 1 ELSE 0 END) AS energy_star_count,
                {noise_expr} AS quiet_42_count,
                {vent_expr} AS ventless_count,
                {ind_expr} AS induction_count,
                SUM(CASE WHEN LOWER(COALESCE(built_in, 'No')) = 'yes' THEN 1 ELSE 0 END) AS built_in_count,
                SUM(CASE WHEN (width_in IS NOT NULL AND ABS(width_in - 24.0) <= 1.25) OR LOWER(name) LIKE '%24 inch%' OR LOWER(name) LIKE '%24\"%' THEN 1 ELSE 0 END) AS compact_24_count,
                SUM(CASE WHEN COALESCE(effective_price_usd, msrp_usd, retail_low_usd, 99999) <= 1500 THEN 1 ELSE 0 END) AS under_1500_count,
                SUM(CASE WHEN COALESCE(effective_price_usd, msrp_usd, retail_low_usd, 99999) <= 2500 THEN 1 ELSE 0 END) AS under_2500_count
            FROM lg_products
            WHERE {' AND '.join(scope_clauses)}
            """,
            scope_params,
        ).fetchone()
        return {
            "total_active": int(row["total_active"] or 0),
            "total_catalog": int(total_catalog),
            "by_category": by_cat,
            "ada_count": int(row["ada_count"] or 0),
            "energy_star_count": int(row["energy_star_count"] or 0),
            "quiet_42_count": int(row["quiet_42_count"] or 0),
            "ventless_count": int(row["ventless_count"] or 0),
            "induction_count": int(row["induction_count"] or 0),
            "built_in_count": int(row["built_in_count"] or 0),
            "compact_24_count": int(row["compact_24_count"] or 0),
            "under_1500_count": int(row["under_1500_count"] or 0),
            "under_2500_count": int(row["under_2500_count"] or 0),
        }

    def get_facets(self, criteria: dict[str, Any] | None = None) -> dict[str, Any]:
        """Lifecycle-safe wrapper around probe_facets that always closes SQLite connections."""
        conn = self._connect()
        try:
            return self.probe_facets(conn, criteria or {})
        finally:
            if conn is not None:
                conn.close()

    def _scope_criteria_for_category(self, criteria: dict[str, Any], category: str) -> dict[str, Any]:
        """Retain only category-applicable domain constraints when resolving multi-category bundles."""
        scoped = dict(criteria)
        scoped["categories"] = [category]
        for field_name, allowed_cats in _CATEGORY_SCOPED_FILTERS.items():
            if category not in allowed_cats:
                scoped[field_name] = None if field_name == "max_noise_dba" else ""
        return scoped

    def search_lg_with_diagnostics(self, criteria: dict[str, Any], limit: int = 6) -> dict[str, Any]:
        """Search ONLY lg_products with strict count, balanced multi-category support, and relaxation diagnostics."""
        req_cats = [c for c in (criteria.get("categories") or []) if c in ALLOWED_CATEGORIES]
        conn = self._connect()
        if conn is not None:
            try:
                count_row = conn.execute("SELECT COUNT(*) AS cnt FROM lg_products").fetchone()
                if count_row and count_row["cnt"] > 0:
                    cols = self._table_columns(conn, "lg_products")
                    fts_exists = bool(
                        conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='lg_products_fts'").fetchone()
                    )
                    facets = self.probe_facets(conn, criteria)

                    if len(req_cats) >= 2:
                        combined: list[dict[str, Any]] = []
                        seen_skus: set[str] = set()
                        per_cat = max(1, (limit + len(req_cats) - 1) // len(req_cats))
                        total_exact = 0
                        cats_with_exact = 0
                        for cat in req_cats:
                            sub = self._scope_criteria_for_category(criteria, cat)
                            sub_clauses, sub_params = self._build_sqlite_filter_clauses(
                                sub, cols, use_fts=False, fts_table_exists=fts_exists
                            )
                            cat_exact = int(
                                conn.execute(
                                    f"SELECT COUNT(*) FROM lg_products WHERE {' AND '.join(sub_clauses)}",
                                    sub_params,
                                ).fetchone()[0]
                            )
                            if cat_exact == 0 and sub.get("width_in") is not None:
                                sub_no_w = dict(sub, width_in=None)
                                sub_clauses, sub_params = self._build_sqlite_filter_clauses(
                                    sub_no_w, cols, use_fts=False, fts_table_exists=fts_exists
                                )
                                alt_exact = int(
                                    conn.execute(
                                        f"SELECT COUNT(*) FROM lg_products WHERE {' AND '.join(sub_clauses)}",
                                        sub_params,
                                    ).fetchone()[0]
                                )
                                if alt_exact > 0:
                                    sub = sub_no_w
                                    cat_exact = alt_exact
                            if cat_exact > 0:
                                cats_with_exact += 1
                            total_exact += cat_exact
                            cat_items = self._search_sqlite_lg(conn, sub, per_cat, cols=cols, fts_exists=fts_exists)
                            for it in cat_items:
                                if it["sku"] not in seen_skus:
                                    seen_skus.add(it["sku"])
                                    combined.append(it)
                        target_cap = max(limit, len(req_cats))
                        return {
                            "items": combined[:target_cap],
                            "source": "SQLite LG Master",
                            "exact_count": total_exact,
                            "match_quality": "exact" if cats_with_exact == len(req_cats) else "relaxed",
                            "relaxed_fields": [] if cats_with_exact == len(req_cats) else ["Multi-category fit"],
                            "facets": facets,
                        }

                    strict_clauses, strict_params = self._build_sqlite_filter_clauses(
                        criteria, cols, use_fts=False, fts_table_exists=fts_exists
                    )
                    exact_count = int(
                        conn.execute(
                            f"SELECT COUNT(*) FROM lg_products WHERE {' AND '.join(strict_clauses)}",
                            strict_params,
                        ).fetchone()[0]
                    )

                    items = self._search_sqlite_lg(conn, criteria, limit, cols=cols, fts_exists=fts_exists)
                    relaxed_fields: list[str] = []
                    if exact_count == 0:
                        for key, label in (
                            ("max_price_usd", "Budget cap"),
                            ("width_in", "Cabinet width"),
                            ("ada_compliant", "ADA compliance"),
                            ("max_noise_dba", "Max dBA noise"),
                            ("fuel_type", "Fuel/Power type"),
                            ("venting_type", "Venting type"),
                            ("built_in", "Built-in / Counter-depth"),
                            ("energy_star", "ENERGY STAR"),
                            ("color", "Finish/Color"),
                        ):
                            if criteria.get(key):
                                relaxed_fields.append(label)
                        quality = "relaxed" if items else "broad"
                    else:
                        quality = "exact"
                    return {
                        "items": items,
                        "source": "SQLite LG Master",
                        "exact_count": exact_count,
                        "match_quality": quality,
                        "relaxed_fields": relaxed_fields,
                        "facets": facets,
                    }
            finally:
                conn.close()

        facets = self.probe_facets(None, criteria)
        if len(req_cats) >= 2:
            combined_b: list[dict[str, Any]] = []
            seen_b: set[str] = set()
            per_cat = max(1, (limit + len(req_cats) - 1) // len(req_cats))
            total_exact_b = 0
            cats_exact_b = 0
            for cat in req_cats:
                sub = self._scope_criteria_for_category(criteria, cat)
                cat_strict = self._filter_builtin_lg(sub, use_cat=True, use_price=True, use_width=True, use_extra=True)
                if not cat_strict and sub.get("width_in") is not None:
                    sub = dict(sub, width_in=None)
                    cat_strict = self._filter_builtin_lg(sub, use_cat=True, use_price=True, use_width=True, use_extra=True)
                if cat_strict:
                    cats_exact_b += 1
                total_exact_b += len(cat_strict)
                chosen = cat_strict[:per_cat] if cat_strict else self._search_builtin_lg(sub, per_cat)
                for it in chosen:
                    if it["sku"] not in seen_b:
                        seen_b.add(it["sku"])
                        combined_b.append(it)
            return {
                "items": combined_b[:max(limit, len(req_cats))],
                "source": "Built-in NA LG Catalog",
                "exact_count": total_exact_b,
                "match_quality": "exact" if cats_exact_b == len(req_cats) else "relaxed",
                "relaxed_fields": [] if cats_exact_b == len(req_cats) else ["Multi-category fit"],
                "facets": facets,
            }

        strict_items = self._filter_builtin_lg(
            criteria, use_cat=True, use_price=True, use_width=True, use_extra=True
        )
        exact_count = len(strict_items)
        if exact_count > 0:
            items = strict_items[:limit]
            quality = "exact"
            relaxed_fields = []
        else:
            items = self._search_builtin_lg(criteria, limit)
            relaxed_fields = [
                label
                for key, label in (
                    ("max_price_usd", "Budget cap"),
                    ("width_in", "Cabinet width"),
                    ("ada_compliant", "ADA compliance"),
                    ("max_noise_dba", "Max dBA noise"),
                    ("fuel_type", "Fuel/Power type"),
                    ("venting_type", "Venting type"),
                    ("built_in", "Built-in / Counter-depth"),
                    ("energy_star", "ENERGY STAR"),
                )
                if criteria.get(key)
            ]
            quality = "relaxed"
        return {
            "items": items,
            "source": "Built-in NA LG Catalog",
            "exact_count": exact_count,
            "match_quality": quality,
            "relaxed_fields": relaxed_fields,
            "facets": facets,
        }

    def search_lg_products(self, criteria: dict[str, Any], limit: int = 6) -> tuple[list[dict[str, Any]], str]:
        """Search ONLY lg_products with progressive relaxation. Returns (items, source_label)."""
        diag = self.search_lg_with_diagnostics(criteria, limit=limit)
        return diag["items"], diag["source"]

    def _rank_by_fts(
        self,
        conn: sqlite3.Connection,
        rows: list[sqlite3.Row],
        fts_terms: list[str] | None,
        fts_exists: bool,
    ) -> list[sqlite3.Row]:
        """Soft FTS5 reranker: boost FTS matches to the top without ever dropping structured matches."""
        if not rows or not fts_exists or not fts_terms:
            return rows
        safe_tokens = [re.sub(r"[^A-Za-z0-9]", "", t) for t in fts_terms]
        safe_tokens = [t for t in safe_tokens if len(t) >= 2]
        if not safe_tokens:
            return rows
        fts_expr = " OR ".join(f'"{t}"' for t in safe_tokens[:5])
        try:
            hit_skus = {
                r["sku"]
                for r in conn.execute("SELECT sku FROM lg_products_fts WHERE lg_products_fts MATCH ?", (fts_expr,)).fetchall()
            }
        except sqlite3.OperationalError:
            return rows
        if not hit_skus:
            return rows
        matched = [r for r in rows if r["sku"] in hit_skus]
        unmatched = [r for r in rows if r["sku"] not in hit_skus]
        return matched + unmatched

    @staticmethod
    def _score_relaxed_candidates(candidates: list[dict[str, Any]], criteria: dict[str, Any]) -> list[dict[str, Any]]:
        """Score relaxed candidates by minimum constraint violations while preserving category boundaries."""
        cats = set(criteria.get("categories") or [])
        max_price = float(criteria["max_price_usd"]) if criteria.get("max_price_usd") else None
        target_width = float(criteria["width_in"]) if criteria.get("width_in") else None
        max_noise = float(criteria["max_noise_dba"]) if criteria.get("max_noise_dba") else None
        want_ada = bool(criteria.get("ada_compliant"))
        want_energy = bool(criteria.get("energy_star"))
        want_builtin = bool(criteria.get("built_in"))
        want_fuel = str(criteria.get("fuel_type") or "").strip().lower()
        want_vent = str(criteria.get("venting_type") or "").strip().lower()
        want_color = str(criteria.get("color") or "").strip().lower()

        def _sort_key(item: dict[str, Any]) -> tuple[int, int, float, float]:
            cat_match = 1 if (not cats or item.get("category") in cats) else 0
            satisfied = 0
            penalty = 0.0
            price = _effective_price(item)
            if max_price is not None:
                if price <= max_price:
                    satisfied += 1
                else:
                    penalty += min(2.0, (price - max_price) / max(max_price, 1.0))
            if target_width is not None:
                w = item.get("width_in")
                if w is not None and abs(float(w) - target_width) <= 1.75:
                    satisfied += 1
                else:
                    w_int = int(round(target_width))
                    nm = str(item.get("name") or "").lower()
                    if f"{w_int} inch" in nm or f'{w_int}"' in nm:
                        satisfied += 1
                    elif w is not None:
                        penalty += min(1.5, abs(float(w) - target_width) / max(target_width, 1.0))
                    else:
                        penalty += 0.5
            if want_ada:
                if item.get("ada_compliant"):
                    satisfied += 1
                else:
                    penalty += 0.3
            if want_energy:
                if item.get("energy_star"):
                    satisfied += 1
                else:
                    penalty += 0.2
            if want_builtin:
                nm = str(item.get("name") or "").lower()
                if str(item.get("built_in") or "").lower() == "yes" or any(k in nm for k in ("counter-depth", "counter depth", "zero clearance", "built-in", "slide-in")):
                    satisfied += 1
                else:
                    penalty += 0.25
            if max_noise is not None:
                nd = item.get("noise_dba")
                if nd is not None and float(nd) <= max_noise:
                    satisfied += 1
                elif nd is not None:
                    penalty += min(1.5, (float(nd) - max_noise) / max(max_noise, 1.0))
                else:
                    penalty += 0.5
            if want_fuel:
                hay = f"{item.get('fuel_type') or ''} {item.get('name') or ''}".lower()
                if want_fuel in hay:
                    satisfied += 1
                else:
                    penalty += 0.4
            if want_vent:
                hay = f"{item.get('venting_type') or ''} {item.get('name') or ''}".lower()
                if want_vent in hay or "heat pump" in hay or "heatpump" in hay:
                    satisfied += 1
                else:
                    penalty += 0.4
            if want_color:
                if want_color in str(item.get("color") or "").lower():
                    satisfied += 1
                else:
                    penalty += 0.1
            return (-cat_match, -satisfied, round(penalty, 4), price)

        return sorted(candidates, key=_sort_key)

    def _search_sqlite_lg(
        self,
        conn: sqlite3.Connection,
        criteria: dict[str, Any],
        limit: int,
        cols: set[str] | None = None,
        fts_exists: bool | None = None,
    ) -> list[dict[str, Any]]:
        if cols is None:
            cols = self._table_columns(conn, "lg_products")
        if fts_exists is None:
            fts_exists = bool(
                conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='lg_products_fts'").fetchone()
            )
        strict_passes = [
            {"use_cat": True, "use_price": True, "use_width": True, "use_color": True, "use_energy": True, "use_ada": True, "use_builtin": True, "use_noise": True, "use_fuel": True, "use_venting": True, "use_fts": False},
            {"use_cat": True, "use_price": True, "use_width": True, "use_color": False, "use_energy": True, "use_ada": True, "use_builtin": True, "use_noise": True, "use_fuel": True, "use_venting": True, "use_fts": False},
        ]
        fetch_cap = max(limit * 4, 20)
        for p in strict_passes:
            clauses, params = self._build_sqlite_filter_clauses(
                criteria, cols, fts_table_exists=fts_exists, **p
            )
            sql = f"SELECT * FROM lg_products WHERE {' AND '.join(clauses)} ORDER BY COALESCE(effective_price_usd, msrp_usd, 99999) ASC LIMIT ?"
            try:
                rows = conn.execute(sql, (*params, fetch_cap)).fetchall()
            except sqlite3.OperationalError:
                continue
            if rows:
                ranked = self._rank_by_fts(conn, rows, criteria.get("fts_terms"), fts_exists)
                return [_row_to_product_dict(r, conn) for r in ranked[:limit]]

        # Relaxed path: keep category boundary strict whenever specified and rank by minimum constraint violations
        for use_cat in ([True, False] if criteria.get("categories") else [False]):
            clauses, params = self._build_sqlite_filter_clauses(
                criteria,
                cols,
                use_cat=use_cat,
                use_price=False,
                use_width=False,
                use_color=False,
                use_energy=False,
                use_ada=False,
                use_builtin=False,
                use_noise=False,
                use_fuel=False,
                use_venting=False,
                use_fts=False,
                fts_table_exists=fts_exists,
            )
            sql = f"SELECT * FROM lg_products WHERE {' AND '.join(clauses)} ORDER BY COALESCE(effective_price_usd, msrp_usd, 99999) ASC LIMIT 120"
            try:
                rows = conn.execute(sql, params).fetchall()
            except sqlite3.OperationalError:
                continue
            if rows:
                ranked_rows = self._rank_by_fts(conn, rows, criteria.get("fts_terms"), fts_exists)
                dicts = [_row_to_product_dict(r, conn) for r in ranked_rows]
                return self._score_relaxed_candidates(dicts, criteria)[:limit]
        return []

    def _filter_builtin_lg(
        self,
        criteria: dict[str, Any],
        *,
        use_cat: bool,
        use_price: bool,
        use_width: bool,
        use_extra: bool,
    ) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for item in self._builtin_lg:
            unit_p = item.get("effective_price_usd") or item.get("msrp_usd") or item.get("retail_low_usd") or 0
            if use_cat and criteria.get("categories") and item.get("category") not in criteria["categories"]:
                continue
            if use_price and criteria.get("max_price_usd") and unit_p > float(criteria["max_price_usd"]):
                continue
            if use_width and criteria.get("width_in") and item.get("width_in") is not None:
                if abs(float(item["width_in"]) - float(criteria["width_in"])) > 1.75:
                    continue
            if use_extra:
                if criteria.get("color") and criteria["color"].lower() not in (item.get("color") or "").lower():
                    continue
                if criteria.get("energy_star") and not item.get("energy_star"):
                    continue
                if criteria.get("ada_compliant") and not item.get("ada_compliant"):
                    continue
                if criteria.get("built_in") and (item.get("built_in") or "").lower() != "yes":
                    continue
                if criteria.get("max_noise_dba"):
                    nd = item.get("noise_dba")
                    if nd is None or float(nd) > float(criteria["max_noise_dba"]):
                        continue
                if criteria.get("fuel_type"):
                    ft = str(criteria["fuel_type"]).lower()
                    hay = f"{item.get('fuel_type') or ''} {item.get('name') or ''}".lower()
                    if ft not in hay:
                        continue
                if criteria.get("venting_type"):
                    vt = str(criteria["venting_type"]).lower()
                    hay = f"{item.get('venting_type') or ''} {item.get('name') or ''}".lower()
                    if vt not in hay and "heat pump" not in hay:
                        continue
            out.append(dict(item))
        return out

    def _search_builtin_lg(self, criteria: dict[str, Any], limit: int) -> list[dict[str, Any]]:
        strict = self._filter_builtin_lg(
            criteria, use_cat=True, use_price=True, use_width=True, use_extra=True
        )
        if strict:
            return strict[:limit]
        pool = self._filter_builtin_lg(
            criteria, use_cat=bool(criteria.get("categories")), use_price=False, use_width=False, use_extra=False
        )
        if not pool:
            pool = [dict(x) for x in self._builtin_lg]
        return self._score_relaxed_candidates(pool, criteria)[:limit]

    def summary_counts(self) -> dict[str, Any]:
        conn = self._connect()
        if conn is not None:
            try:
                lg_cnt = int(conn.execute("SELECT COUNT(*) FROM lg_products").fetchone()[0])
                comp_cnt = int(conn.execute("SELECT COUNT(*) FROM competitor_refs").fetchone()[0])
                if lg_cnt > 0:
                    cols = self._table_columns(conn, "lg_products")
                    role_sql = "COALESCE(item_role, 'APPLIANCE') = 'APPLIANCE'" if "item_role" in cols else "1=1"
                    lg_active = int(
                        conn.execute(
                            f"SELECT COUNT(*) FROM lg_products WHERE LOWER(COALESCE(status, 'Active')) = 'active' AND {role_sql}"
                        ).fetchone()[0]
                    )
                    comp_brands = int(
                        conn.execute(
                            "SELECT COUNT(DISTINCT brand_name) FROM competitor_refs WHERE brand_name IS NOT NULL AND TRIM(brand_name) != ''"
                        ).fetchone()[0]
                    )
                    by_cat_rows = conn.execute(
                        f"SELECT category, COUNT(*) FROM lg_products WHERE LOWER(COALESCE(status, 'Active')) = 'active' AND {role_sql} AND category IS NOT NULL GROUP BY category"
                    ).fetchall()
                    by_category = {str(r[0]): int(r[1]) for r in by_cat_rows}
                    ventless_cnt = 0
                    induction_cnt = 0
                    quiet_42_cnt = 0
                    if "venting_type" in cols:
                        ventless_cnt = int(
                            conn.execute(
                                f"SELECT COUNT(*) FROM lg_products WHERE LOWER(COALESCE(status, 'Active')) = 'active' AND {role_sql} AND LOWER(COALESCE(venting_type, '')) LIKE '%ventless%'"
                            ).fetchone()[0]
                        )
                    if "fuel_type" in cols:
                        induction_cnt = int(
                            conn.execute(
                                f"SELECT COUNT(*) FROM lg_products WHERE LOWER(COALESCE(status, 'Active')) = 'active' AND {role_sql} AND LOWER(COALESCE(fuel_type, '')) LIKE '%induction%'"
                            ).fetchone()[0]
                        )
                    if "noise_dba" in cols:
                        quiet_42_cnt = int(
                            conn.execute(
                                f"SELECT COUNT(*) FROM lg_products WHERE LOWER(COALESCE(status, 'Active')) = 'active' AND {role_sql} AND noise_dba IS NOT NULL AND noise_dba <= 42.0"
                            ).fetchone()[0]
                        )
                    return {
                        "lg_products": lg_cnt,
                        "lg_active": lg_active,
                        "competitor_refs": comp_cnt,
                        "competitor_brands": comp_brands,
                        "by_category": by_category,
                        "ventless_count": ventless_cnt,
                        "induction_count": induction_cnt,
                        "quiet_42_count": quiet_42_cnt,
                    }
            finally:
                conn.close()
        active_builtin = [p for p in self._builtin_lg if str(p.get("status") or "Active").lower() == "active"]
        by_cat: dict[str, int] = {}
        for p in active_builtin:
            c = str(p.get("category") or "")
            if c:
                by_cat[c] = by_cat.get(c, 0) + 1
        comp_brands_builtin = {
            str(c.get("brand_name") or "").strip()
            for c in self._builtin_comp.values()
            if isinstance(c, dict) and c.get("brand_name")
        }
        return {
            "lg_products": len(self._builtin_lg),
            "lg_active": len(active_builtin),
            "competitor_refs": len(self._builtin_comp),
            "competitor_brands": len(comp_brands_builtin),
            "by_category": by_cat,
            "ventless_count": sum(1 for p in active_builtin if "ventless" in str(p.get("venting_type") or "").lower()),
            "induction_count": sum(1 for p in active_builtin if "induction" in str(p.get("fuel_type") or "").lower()),
            "quiet_42_count": sum(1 for p in active_builtin if p.get("noise_dba") is not None and float(p["noise_dba"]) <= 42.0),
        }


def _parse_budget_usd(text: str, units: int, units_explicit: bool) -> float | None:
    """Parse USD ceilings including $2k shorthand and divide aggregate project budgets by unit count."""
    match = _PRICE_UNDER_RE.search(text) or _DOLLAR_RE.search(text)
    if not match:
        return None
    try:
        amount = float(match.group(1).replace(",", ""))
    except ValueError:
        return None
    if match.group(2):
        amount *= 1000.0
    if _AGGREGATE_BUDGET_RE.search(text) and units_explicit and units > 1 and (amount / units) >= 300.0:
        return round(amount / units, 2)
    return amount


def _parse_width_in(text: str) -> float | None:
    """Parse cabinet opening width across inches, feet, millimeters, and centimeters."""
    for regex, scale in (
        (_WIDTH_INCH_RE, 1.0),
        (_WIDTH_FEET_RE, 12.0),
        (_WIDTH_MM_RE, 1.0 / 25.4),
        (_WIDTH_CM_RE, 1.0 / 2.54),
    ):
        m = regex.search(text)
        if not m:
            continue
        try:
            inches = round(float(m.group(1)) * scale, 2)
        except ValueError:
            continue
        if 15.0 <= inches <= 60.0:
            return inches
    return None


def _has_unnegated_pattern(lower: str, pattern: str) -> bool:
    """Return True if pattern appears at least once without an immediately preceding negation/rejection cue."""
    for m in re.finditer(pattern, lower):
        prefix = lower[max(0, m.start() - 36):m.start()]
        if not _NEGATION_PREFIX_RE.search(prefix):
            return True
    return False


_BUNDLE_MIX_RE = re.compile(
    r"\b(?:unit[\s-]?mix|typolog(?:y|ies)|suite\s+bom|building\s+bom|bom\b|bundle\s+quote|package\s+bom|multi-?unit\s+suite|full\s+(?:kitchen\s+|appliance\s+)?suite|studio.*\b(?:1br|2br|ada)\b)\b",
    re.IGNORECASE,
)
_PARETO_HINT_RE = re.compile(
    r"\b(?:pareto|scatter(?:\s+plot)?|plot\b|sweet\s+spot|price\s+vs\.?\s+(?:dba|noise|kwh|energy|capacity|width)|trade[\s-]?off\s+(?:map|chart|frontier))\b",
    re.IGNORECASE,
)
_ELEVATION_HINT_RE = re.compile(
    r"\b(?:elevation|front\s+view|finish\s+harmony|harmonize\s+finish|matching\s+finishes?|kitchen\s+lineup|visual\s+kitchen|4-?piece\s+kitchen)\b",
    re.IGNORECASE,
)
_RFP_VE_HINT_RE = re.compile(
    r"\b(?:rfp|boq|value[\s-]?engineer(?:ing)?|\bve\b|architect(?:'s|s)?\s+schedule|appliance\s+schedule|mixed\s+schedule)\b",
    re.IGNORECASE,
)
_UNIT_MIX_SLICE_RE = re.compile(
    r"(\d{1,3})\s*(?:x\s*)?(micro[-\s]?studios?|studios?|1\s*-?\s*br|one[-\s]?bedroom|2\s*-?\s*br|two[-\s]?bedroom|ada(?:\s+units?)?|accessible(?:\s+units?)?|all[-\s]?electric(?:\s+units?)?)",
    re.IGNORECASE,
)


def _extract_multi_competitor_targets(
    text: str,
    repo: CatalogRepository | None = None,
    ttl_seconds: int = 0,
) -> list[dict[str, Any]]:
    """Extract 1+ competitor SKU or brand+category targets from multi-line RFP prompts."""
    targets: list[dict[str, Any]] = []
    seen_skus: set[str] = set()
    for token in _SKU_TOKEN_RE.findall(text.upper()):
        if _NON_SKU_UNIT_RE.match(token) or token.startswith(_LG_SKU_PREFIXES):
            continue
        if not (any(c.isalpha() for c in token) and any(c.isdigit() for c in token)):
            continue
        if repo is not None and repo.get_lg_by_sku(token, ttl_seconds=ttl_seconds, sqlite_only=True) is not None:
            continue
        if token not in seen_skus:
            seen_skus.add(token)
            targets.append({"kind": "sku", "sku": token, "brand": "", "category": ""})

    lower = text.lower()
    brand_positions: list[tuple[int, str]] = []
    for alias, canonical in sorted(COMPETITOR_BRAND_ALIASES.items(), key=lambda kv: -len(kv[0])):
        for m in re.finditer(rf"\b{re.escape(alias)}\b", lower):
            # Avoid matching "ge" inside "ge profile"
            if canonical == "GE" and any(abs(m.start() - bp[0]) <= 3 and bp[1] == "GE Profile" for bp in brand_positions):
                continue
            brand_positions.append((m.start(), canonical))

    cat_patterns = [
        ("Refrigeration", r"(?:fridge|refrigerat|french\s+door|freezer)"),
        ("Cooking", r"(?:ranges?|cooktops?|ovens?|induction|hoods?|microwaves?)"),
        ("Washers & Dryers", r"(?:\bwash(?:er|ers|tower|combo)?\b|dryer|laundry)"),
        ("Dishwashers", r"(?:dishwash)"),
    ]
    if len(targets) < 2 and len(brand_positions) >= 2:
        seen_pairs: set[tuple[str, str]] = set()
        for pos, brand in sorted(brand_positions):
            window = lower[pos:min(len(lower), pos + 48)]
            matched_cat = ""
            for cname, cpat in cat_patterns:
                if re.search(cpat, window):
                    matched_cat = cname
                    break
            pair = (brand, matched_cat)
            if pair not in seen_pairs:
                seen_pairs.add(pair)
                targets.append({"kind": "brand", "sku": "", "brand": brand, "category": matched_cat})
    return targets[:6]


def _extract_unit_mix_spec(text: str, default_units: int = 10) -> list[dict[str, Any]]:
    """Parse structured unit typology mix such as '30 micro-studios, 45 1BR all-electric, and 15 ADA units'."""
    slices: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for m in _UNIT_MIX_SLICE_RE.finditer(text):
        cnt = max(1, min(500, int(m.group(1))))
        raw_lbl = m.group(2).strip().lower()
        if "studio" in raw_lbl:
            tid, label, badge, ada, compact = "studio", 'Micro-Studio (24" Compact)', "24\" Compact", False, True
        elif "ada" in raw_lbl or "accessible" in raw_lbl:
            tid, label, badge, ada, compact = "ada", "ADA Accessible Suite", "ADA Compliant", True, False
        elif "2" in raw_lbl:
            tid, label, badge, ada, compact = "2br", "2BR Commercial Suite", "Full-Size 36\"", False, False
        else:
            tid, label, badge, ada, compact = "1br", "1BR All-Electric Suite", "All-Electric", False, False
        if tid in seen_ids:
            continue
        seen_ids.add(tid)
        slices.append({
            "id": tid,
            "label": label,
            "badge": badge,
            "units": cnt,
            "ada_only": ada,
            "compact_24": compact,
        })
    if not slices and _BUNDLE_MIX_RE.search(text):
        u_total = max(12, default_units if default_units >= 6 else 60)
        s_u = max(4, round(u_total * 0.35))
        a_u = max(2, round(u_total * 0.15))
        b_u = max(4, u_total - s_u - a_u)
        slices = [
            {"id": "studio", "label": 'Micro-Studio (24" Compact)', "badge": '24" Compact', "units": s_u, "ada_only": False, "compact_24": True},
            {"id": "1br", "label": "1BR All-Electric Suite", "badge": "All-Electric", "units": b_u, "ada_only": False, "compact_24": False},
            {"id": "ada", "label": "ADA Accessible Suite", "badge": "ADA Compliant", "units": a_u, "ada_only": True, "compact_24": False},
        ]
    return slices[:4]


def plan_search_query(message: str, session_state: dict[str, Any]) -> dict[str, Any]:
    """Deterministic fast query planner extracting verified Skulytics/SQLite filter criteria."""
    text = message.strip()
    lower = text.lower()

    categories: list[str] = []
    if _has_unnegated_pattern(lower, r"(?:fridge|refrigerat|french\s+door|freezer|ice|zero\s+clearance|counter[-\s]depth)"):
        categories.append("Refrigeration")
    if _has_unnegated_pattern(lower, r"(?:ranges?|cooktops?|ovens?|induction|hoods?|vent\s+hood|microwaves?|dual\s+fuel)"):
        categories.append("Cooking")
    if _has_unnegated_pattern(lower, r"(?:\bwash(?:er|ers|tower|combo|ing)?\b|dryer|laundry|stackable|styler|heat\s+pump|ventless|sidekick)"):
        categories.append("Washers & Dryers")
    if _has_unnegated_pattern(lower, r"(?:dishwash|quadwash|truesteam|\bdba\b)"):
        categories.append("Dishwashers")

    competitor_sku = ""
    lg_skus: list[str] = []
    for token in _SKU_TOKEN_RE.findall(text.upper()):
        if _NON_SKU_UNIT_RE.match(token):
            continue
        if any(c.isalpha() for c in token) and any(c.isdigit() for c in token):
            if token.startswith(_LG_SKU_PREFIXES):
                if token not in lg_skus:
                    lg_skus.append(token)
            elif not competitor_sku:
                competitor_sku = token
    lg_sku = lg_skus[0] if lg_skus else ""

    units = int(session_state.get("units") or 10)
    units_match = _UNITS_RE.search(text)
    units_explicit = bool(units_match)
    if units_match:
        units = max(1, min(500, int(units_match.group(1))))

    max_price_usd = _parse_budget_usd(text, units, units_explicit)
    width_in = _parse_width_in(text)

    color = (
        "Stainless" if _has_unnegated_pattern(lower, r"\bstainless\b")
        else ("Black" if _has_unnegated_pattern(lower, r"\bblack\b")
              else ("White" if _has_unnegated_pattern(lower, r"\bwhite\b") else ""))
    )
    built_in = _has_unnegated_pattern(
        lower,
        r"(?:built[-\s]in|counter[-\s]depth|slide[-\s]in|\bflush\b|zero\s+clearance|tight\s+alcove|narrow\s+hallway)",
    )
    energy_star = _has_unnegated_pattern(lower, r"(?:energy\s+star|efficient|\bgreen\s+building\b|\bleed\b)")
    ada_compliant = _has_unnegated_pattern(lower, r"(?:\bada\b|\bsenior\b|wheelchair|accessible)")

    fuel_type = ""
    gas_mentions = list(re.finditer(r"\bgas\b", lower))
    gas_negated = bool(gas_mentions) and all(
        _NEGATION_PREFIX_RE.search(lower[max(0, m.start() - 36):m.start()]) for m in gas_mentions
    )
    if "induction" in lower or "all-electric" in lower or "all electric" in lower or "gas ban" in lower or "decarbon" in lower or gas_negated:
        fuel_type = "induction"
        if "Cooking" not in categories and not categories:
            categories.append("Cooking")
    elif "dual fuel" in lower:
        fuel_type = "dual fuel"
    elif gas_mentions and not gas_negated:
        fuel_type = "gas"

    venting_type = ""
    has_no_duct_phrase = bool(re.search(r"\b(?:no|zero|without)\s+(?:exterior\s+)?(?:dryer\s+)?(?:ducts?|ductwork|venting?)\b", lower))
    has_ventless_feature = _has_unnegated_pattern(lower, r"(?:ventless|heat\s*pump|heatpump|ductless)")
    if has_no_duct_phrase or has_ventless_feature:
        venting_type = "ventless"
        if "Washers & Dryers" not in categories:
            categories.append("Washers & Dryers")
    elif _has_unnegated_pattern(lower, r"\bvented\b") or (
        ("heat pump" in lower or "ventless" in lower) and not has_ventless_feature
    ):
        venting_type = "vented"
        if "Washers & Dryers" not in categories:
            categories.append("Washers & Dryers")

    max_noise_dba: float | None = None
    dba_match = _DBA_RE.search(text)
    if dba_match:
        try:
            max_noise_dba = float(dba_match.group(1))
        except ValueError:
            pass
    elif any(k in lower for k in ("ultra-quiet", "ultra quiet", "whisper quiet", "quiet")) and (
        "Dishwashers" in categories or "dishwash" in lower
    ):
        max_noise_dba = 42.0

    uncached_luxury_brand = ""
    for u_alias, u_label in sorted(_UNCACHED_LUXURY_BRAND_ALIASES.items(), key=lambda kv: -len(kv[0])):
        if re.search(rf"\b{re.escape(u_alias)}\b", lower):
            uncached_luxury_brand = u_label
            break

    competitor_brand = ""
    if not uncached_luxury_brand:
        for alias, canonical in sorted(COMPETITOR_BRAND_ALIASES.items(), key=lambda kv: -len(kv[0])):
            if re.search(rf"\b{re.escape(alias)}\b", lower):
                competitor_brand = canonical
                break

    brand_tiers: list[str] = []
    if re.search(r"\blg\s+studio\b|\bstudio\s+(?:series|tier|line|suite)\b", lower):
        brand_tiers.append("STUDIO")
    if re.search(r"\blg\s+signature\b|\bsignature\s+(?:series|tier|line|suite)\b", lower):
        brand_tiers.append("SIGNATURE")
    if re.search(r"\blg\s+core\b|\bcore\s+tier\b", lower):
        brand_tiers.append("CORE")
    if not brand_tiers and (
        competitor_brand in _LUXURY_COMPETITOR_BRANDS
        or uncached_luxury_brand
        or re.search(r"\b(?:ultra[-\s]?luxury|penthouse|pro[-\s]?style)\b", lower)
    ):
        brand_tiers = ["STUDIO", "SIGNATURE"]

    project_type = ""
    if any(k in lower for k in ("senior", "assisted living", "accessible")):
        project_type = "senior_living"
    elif any(k in lower for k in ("luxury", "condo", "penthouse")):
        project_type = "luxury_condo"
    elif any(k in lower for k in ("historic", "retrofit")):
        project_type = "historic_retrofit"
    elif any(k in lower for k in ("hotel", "hospitality", "boutique", "resort")):
        project_type = "hospitality"
    elif any(k in lower for k in ("studio", "urban", "micro-unit", "compact")):
        project_type = "compact_urban"
    elif any(k in lower for k in ("multi-family", "multifamily", "apartment")):
        project_type = "multifamily"

    reference_indices: list[int] = []
    plural_match = _PLURAL_ORDINAL_RE.search(lower)
    if plural_match:
        count_tok = (plural_match.group(1) or "").lower()
        reference_indices = [0, 1, 2] if count_tok in ("three", "3") else [0, 1]

    reference_index: int | None = None
    if not reference_indices:
        ord_match = _ORDINAL_RE.search(lower)
        if ord_match:
            tok = ord_match.group(1).lower()
            reference_index = 0 if tok in ("first", "1st") else (1 if tok in ("second", "2nd") else 2)

    fts_terms = [kw for kw in _FTS_FEATURE_KEYWORDS if kw in lower]

    has_in_scope = bool(categories or lg_skus or competitor_sku or competitor_brand or uncached_luxury_brand or brand_tiers or fuel_type or venting_type)
    matched_oos_terms = [k for k in OUT_OF_SCOPE_KEYWORDS if k in lower]
    out_of_scope_match = (not has_in_scope) and bool(matched_oos_terms)
    partial_oos_terms = matched_oos_terms if has_in_scope else []

    quote_keywords = ("quote", "estimate", "discount", "street price", "home depot", "lowe", "tco")
    freight_budget_combo = (
        any(k in lower for k in ("freight", "kwh", "electricity"))
        and (units_explicit or any(k in lower for k in ("budget", "cost", "order", "total")))
    )
    inspect_keywords = (
        "gallery", "photo", "photos", "package", "finish", "color", "inspect",
        "clearance", "clearances", "door swing", "door open", "dimension", "dimensions",
        "shipping weight", "specs", "rebate",
    )

    intent = "recommend"
    if out_of_scope_match:
        intent = "out_of_scope"
    elif any(k in lower for k in ("compare", "comparison", "side by side", "difference")):
        intent = "compare"
    elif uncached_luxury_brand or competitor_sku or (competitor_brand and any(k in lower for k in ("equivalent", "replace", "competitor", "versus", "vs ", "upgrade", "match", "alternative", "instead of", "for our", "for "))):
        intent = "competitor_match"
    elif any(k in lower for k in ("book", "consult", "schedule", "appointment", "site survey")):
        intent = "booking"
    elif any(k in lower for k in quote_keywords) or freight_budget_combo:
        intent = "package_quote"
    elif len(categories) < 2 and any(k in lower for k in inspect_keywords):
        intent = "inspect"
    elif "rebate" in lower and units_explicit:
        intent = "package_quote"

    bundle_mode = ""
    if _RFP_VE_HINT_RE.search(text):
        bundle_mode = "rfp_ve"
    elif _BUNDLE_MIX_RE.search(text):
        bundle_mode = "suite_bom"
    elif _ELEVATION_HINT_RE.search(text):
        bundle_mode = "elevation"
    elif _PARETO_HINT_RE.search(text):
        bundle_mode = "pareto"

    unit_mix_spec = _extract_unit_mix_spec(text, default_units=units)
    if unit_mix_spec and not bundle_mode:
        bundle_mode = "suite_bom"

    finish_family = ""
    if _has_unnegated_pattern(lower, r"black\s+stainless"):
        finish_family = "black_stainless"
    elif _has_unnegated_pattern(lower, r"matte\s+black"):
        finish_family = "matte_black"
    elif _has_unnegated_pattern(lower, r"\bwhite\b"):
        finish_family = "white"
    elif _has_unnegated_pattern(lower, r"\bstainless\b"):
        finish_family = "stainless"

    return {
        "intent": intent,
        "categories": categories,
        "competitor_sku": competitor_sku,
        "competitor_brand": competitor_brand,
        "uncached_luxury_brand": uncached_luxury_brand,
        "brand_tiers": brand_tiers,
        "lg_sku": lg_sku,
        "lg_skus": lg_skus,
        "max_price_usd": max_price_usd,
        "width_in": width_in,
        "units": units,
        "units_explicit": units_explicit,
        "color": color,
        "built_in": built_in,
        "energy_star": energy_star,
        "ada_compliant": ada_compliant,
        "fuel_type": fuel_type,
        "venting_type": venting_type,
        "max_noise_dba": max_noise_dba,
        "project_type": project_type,
        "reference_index": reference_index,
        "reference_indices": reference_indices,
        "fts_terms": fts_terms,
        "out_of_scope_match": out_of_scope_match,
        "partial_oos_terms": partial_oos_terms,
        "bundle_mode": bundle_mode,
        "finish_family": finish_family,
        "unit_mix_spec": unit_mix_spec,
        "pareto_hint": bool(_PARETO_HINT_RE.search(text)),
        "elevation_hint": bool(_ELEVATION_HINT_RE.search(text)),
        "rfp_hint": bool(_RFP_VE_HINT_RE.search(text)),
    }


def _effective_price(product: dict[str, Any]) -> float:
    for key in ("effective_price_usd", "msrp_usd", "map_usd", "retail_low_usd"):
        val = product.get(key)
        if isinstance(val, (int, float)) and val > 0:
            return float(val)
    return 1999.0


def calculate_b2b_quote(
    product_or_msrp: dict[str, Any] | float,
    units: int = 1,
    install_plan: str = "standard",
    warranty_plan: str = "standard_1yr",
    include_site_survey: bool = False,
) -> dict[str, Any]:
    """Deterministic North America LG B2B USD quote, street-price savings, freight, and TCO engine."""
    product = product_or_msrp if isinstance(product_or_msrp, dict) else {"msrp_usd": product_or_msrp}
    qty = max(1, min(500, int(units)))
    unit_price = _effective_price(product)
    discount_rate = 0.18 if qty >= 50 else 0.15 if qty >= 20 else 0.10 if qty >= 10 else 0.05 if qty >= 5 else 0.0
    equipment_list = round(unit_price * qty, 2)
    discount_usd = round(equipment_list * discount_rate, 2)
    equipment_net = round(equipment_list - discount_usd, 2)
    install_fee = round(INSTALL_RATES_USD.get(install_plan, 145.0) * qty, 2)
    warranty_fee = round(WARRANTY_RATES_USD.get(warranty_plan, 0.0) * qty, 2)
    survey_fee = SURVEY_FEE_USD if include_site_survey else 0.0
    taxable = round(equipment_net + install_fee + warranty_fee + survey_fee, 2)
    tax_usd = round(taxable * TAX_RATE, 2)
    total_usd = round(taxable + tax_usd, 2)

    retail_low = product.get("retail_low_usd")
    retail_source = product.get("retail_source") or "Retail Market"
    retail_savings_usd = 0.0
    if isinstance(retail_low, (int, float)) and retail_low > 0:
        retail_savings_usd = round((float(retail_low) * qty) - equipment_net, 2)

    kwh_yr = float(product.get("energy_kwh_yr") or 420.0)
    annual_energy_cost_usd = round(kwh_yr * KWH_RATE_USD * qty, 2)
    ship_wt = float(product.get("shipping_weight_lbs") or 210.0)
    cu_ft = float(product.get("cubic_feet") or 28.0)

    rebates = product.get("rebates") if isinstance(product.get("rebates"), list) else []
    active_rebate = rebates[0] if rebates else None

    return {
        "units": qty,
        "unitMsrpUsd": unit_price,
        "effectiveUnitPriceUsd": round(equipment_net / qty, 2),
        "discountRatePct": int(round(discount_rate * 100)),
        "equipmentListUsd": equipment_list,
        "discountUsd": discount_usd,
        "equipmentNetUsd": equipment_net,
        "installPlan": install_plan,
        "installFeeUsd": install_fee,
        "warrantyPlan": warranty_plan,
        "warrantyFeeUsd": warranty_fee,
        "includeSiteSurvey": bool(include_site_survey),
        "surveyFeeUsd": survey_fee,
        "taxUsd": tax_usd,
        "totalUsd": total_usd,
        "retailLowUsd": float(retail_low) if isinstance(retail_low, (int, float)) and retail_low > 0 else None,
        "retailSource": retail_source,
        "retailSavingsUsd": retail_savings_usd,
        "annualEnergyCostUsd": annual_energy_cost_usd,
        "totalShippingWeightLbs": round(ship_wt * qty, 1),
        "totalCubicFeet": round(cu_ft * qty, 1),
        "activeRebateName": active_rebate.get("name") if isinstance(active_rebate, dict) else None,
        "activeRebateEnd": active_rebate.get("end_date") if isinstance(active_rebate, dict) else None,
        "activeRebateUrl": active_rebate.get("url") if isinstance(active_rebate, dict) else None,
    }


FINISH_FAMILIES: dict[str, dict[str, str]] = {
    "stainless": {"label": "PrintProof Stainless", "swatchHex": "#CBD5E1"},
    "black_stainless": {"label": "Black Stainless", "swatchHex": "#334155"},
    "matte_black": {"label": "Matte Black", "swatchHex": "#1E293B"},
    "white": {"label": "White", "swatchHex": "#F8FAFC"},
}


def normalize_finish_family(color_str: Any) -> str:
    txt = str(color_str or "").lower()
    if "black stainless" in txt:
        return "black_stainless"
    if "matte black" in txt or "black steel" in txt:
        return "matte_black"
    if "ceramic glass" in txt or "black glass" in txt:
        return "black_glass"
    if "white" in txt:
        return "white"
    if "black" in txt:
        return "black_stainless"
    return "stainless"


def resolve_finish_harmony(
    products: list[dict[str, Any]],
    target_finish: str | None = None,
    repo: CatalogRepository | None = None,
) -> dict[str, Any]:
    """Resolve suite finish harmony and optionally switch appliances to target_finish using color_relation / SQLite."""
    resolved: list[dict[str, Any]] = []
    target = target_finish if target_finish in FINISH_FAMILIES else ""

    for p in products:
        chosen = p
        if target and normalize_finish_family(p.get("color")) not in (target, "black_glass") and repo is not None:
            rels = p.get("relations") if isinstance(p.get("relations"), dict) else {}
            color_rels = rels.get("color_relation") if isinstance(rels.get("color_relation"), list) else []
            matched_rel = None
            for cr in color_rels:
                if isinstance(cr, dict) and cr.get("sku") and normalize_finish_family(cr.get("color")) == target:
                    cand = repo.get_lg_by_sku(str(cr["sku"]), sqlite_only=True)
                    if cand is not None:
                        matched_rel = cand
                        break
            if matched_rel is None:
                cat = p.get("category")
                w = _pos_float(p.get("width_in"))
                cands, _ = repo.search_lg_products({"categories": [cat] if cat else [], "width_in": w}, limit=12)
                for cand in cands:
                    if normalize_finish_family(cand.get("color")) == target:
                        matched_rel = cand
                        break
            if matched_rel is not None:
                chosen = matched_rel
        resolved.append(chosen)

    non_neutral_fams = [
        normalize_finish_family(p.get("color"))
        for p in resolved
        if normalize_finish_family(p.get("color")) != "black_glass"
    ]
    unique_fams = list(dict.fromkeys(non_neutral_fams))
    active_fam = target or (unique_fams[0] if len(unique_fams) == 1 else "stainless")
    if len(unique_fams) <= 1:
        status = "harmonized"
        lbl = f"All {FINISH_FAMILIES.get(unique_fams[0] if unique_fams else active_fam, {}).get('label', 'Stainless')} · Harmonized"
        msg = "All visible suite finishes align cleanly (induction ceramic glass cooktops integrate with any trim)."
    else:
        status = "mismatch"
        lbl = f"Finish Mismatch ({len(unique_fams)} Tones)"
        msg = "Mixed finishes detected across suite bays. Click a finish swatch above to synchronize via verified LG SKUs."

    return {
        "products": resolved,
        "status": status,
        "label": lbl,
        "message": msg,
        "active_finish": active_fam,
    }


def calculate_b2b_bundle_quote(
    typologies: list[dict[str, Any]],
    install_plan: str = "standard",
    warranty_plan: str = "standard_1yr",
    include_site_survey: bool = False,
) -> dict[str, Any]:
    """Deterministic multi-typology, cross-category LG B2B suite BOM & USD quote calculator."""
    total_units = 0
    total_appliances = 0
    has_full_suite = False
    equipment_list = 0.0
    retail_baseline_sum = 0.0
    retail_lg_net_comparable = 0.0
    total_weight_lbs = 0.0
    total_cu_ft = 0.0
    annual_energy_kwh = 0.0
    missing_energy_lines = 0
    missing_freight_lines = 0

    for typ in typologies:
        u = max(1, min(500, int(typ.get("units") or 1)))
        slots = [s for s in (typ.get("slots") or []) if isinstance(s, dict) and s.get("product")]
        distinct_cats = {str(s["product"].get("category") or "") for s in slots if s["product"].get("category")}
        if len(distinct_cats) >= 3:
            has_full_suite = True
        total_units += u
        total_appliances += u * len(slots)

    base_tier_pct = 18 if total_appliances >= 50 else 15 if total_appliances >= 20 else 10 if total_appliances >= 10 else 5 if total_appliances >= 5 else 0
    suite_bonus_pct = 2 if has_full_suite else 0
    effective_discount_pct = min(20, base_tier_pct + suite_bonus_pct)
    discount_rate = effective_discount_pct / 100.0

    typology_summaries: list[dict[str, Any]] = []
    for typ in typologies:
        u = max(1, min(500, int(typ.get("units") or 1)))
        slots = [s for s in (typ.get("slots") or []) if isinstance(s, dict) and s.get("product")]
        per_unit_list = 0.0
        per_unit_net = 0.0
        for sl in slots:
            prod = sl["product"]
            lp = _effective_price(prod)
            np_u = round(lp * (1.0 - discount_rate), 2)
            per_unit_list += lp
            per_unit_net += np_u
            r_low = prod.get("retail_low_usd")
            if isinstance(r_low, (int, float)) and not isinstance(r_low, bool) and float(r_low) > 0:
                retail_baseline_sum += float(r_low) * u
                retail_lg_net_comparable += np_u * u
            wt = prod.get("shipping_weight_lbs")
            cu = prod.get("cubic_feet")
            if isinstance(wt, (int, float)) and not isinstance(wt, bool) and float(wt) > 0:
                total_weight_lbs += float(wt) * u
            else:
                missing_freight_lines += 1
            if isinstance(cu, (int, float)) and not isinstance(cu, bool) and float(cu) > 0:
                total_cu_ft += float(cu) * u
            ekwh = prod.get("energy_kwh_yr")
            if isinstance(ekwh, (int, float)) and not isinstance(ekwh, bool) and float(ekwh) > 0:
                annual_energy_kwh += float(ekwh) * u
            else:
                missing_energy_lines += 1

        typ_list = round(per_unit_list * u, 2)
        typ_net = round(per_unit_net * u, 2)
        equipment_list += typ_list
        typology_summaries.append({
            "id": str(typ.get("id") or "suite"),
            "units": u,
            "perUnitListUsd": round(per_unit_list, 2),
            "perUnitNetUsd": round(per_unit_net, 2),
            "subtotalNetUsd": typ_net,
        })

    equipment_list = round(equipment_list, 2)
    equipment_net = round(sum(t["subtotalNetUsd"] for t in typology_summaries), 2)
    discount_usd = round(equipment_list - equipment_net, 2)
    install_fee = round(INSTALL_RATES_USD.get(install_plan, 145.0) * total_appliances, 2)
    warranty_fee = round(WARRANTY_RATES_USD.get(warranty_plan, 0.0) * total_appliances, 2)
    survey_fee = SURVEY_FEE_USD if include_site_survey else 0.0
    taxable = round(equipment_net + install_fee + warranty_fee + survey_fee, 2)
    tax_usd = round(taxable * TAX_RATE, 2)
    total_usd = round(taxable + tax_usd, 2)

    trucks = max(1, math.ceil(max(total_cu_ft / 3450.0, total_weight_lbs / 44000.0))) if (total_cu_ft > 0 or total_weight_lbs > 0) else 0
    annual_energy_cost = round(annual_energy_kwh * KWH_RATE_USD, 2) if annual_energy_kwh > 0 else None
    retail_savings = round(retail_baseline_sum - retail_lg_net_comparable, 2) if retail_baseline_sum > 0 else None

    return {
        "totalUnits": total_units,
        "totalAppliances": total_appliances,
        "baseTierPct": base_tier_pct,
        "suiteBonusPct": suite_bonus_pct,
        "effectiveDiscountPct": effective_discount_pct,
        "equipmentListUsd": equipment_list,
        "discountUsd": discount_usd,
        "equipmentNetUsd": equipment_net,
        "installPlan": install_plan,
        "installFeeUsd": install_fee,
        "warrantyPlan": warranty_plan,
        "warrantyFeeUsd": warranty_fee,
        "includeSiteSurvey": bool(include_site_survey),
        "surveyFeeUsd": survey_fee,
        "taxUsd": tax_usd,
        "totalUsd": total_usd,
        "totalShippingWeightLbs": round(total_weight_lbs, 1),
        "totalCubicFeet": round(total_cu_ft, 1),
        "estimatedTruckloads": trucks,
        "annualEnergyKwh": round(annual_energy_kwh, 1) if annual_energy_kwh > 0 else None,
        "annualEnergyCostUsd": annual_energy_cost,
        "missingEnergyLines": missing_energy_lines,
        "missingFreightLines": missing_freight_lines,
        "retailBenchmarkSavingsUsd": retail_savings,
        "typologySummaries": typology_summaries,
    }


def compute_pareto_frontier(
    points: list[dict[str, Any]],
    x_lower_better: bool = True,
    y_lower_better: bool = True,
) -> list[dict[str, Any]]:
    """Mark non-dominated Pareto-optimal points on (x, y) in-place and return points."""
    for i, pi in enumerate(points):
        xi, yi = float(pi["x"]), float(pi["y"])
        dominated = False
        for j, pj in enumerate(points):
            if i == j:
                continue
            xj, yj = float(pj["x"]), float(pj["y"])
            better_or_eq_x = (xj <= xi) if x_lower_better else (xj >= xi)
            better_or_eq_y = (yj <= yi) if y_lower_better else (yj >= yi)
            strictly_better_x = (xj < xi) if x_lower_better else (xj > xi)
            strictly_better_y = (yj < yi) if y_lower_better else (yj > yi)
            if better_or_eq_x and better_or_eq_y and (strictly_better_x or strictly_better_y):
                dominated = True
                break
        pi["isPareto"] = not dominated
    return points


_DIM_NOISE_TOKENS = (
    "cutout", "cut-out", "shipping", "carton", "box", "package", "packaging",
    "interior", "cavity", "rack", "drawer", "shelf", "tray", "cord", "hose",
    "clearance", "opening", "pedestal", "riser", "minimum", "maximum", "door swing",
)


def _extract_prioritized_dimensions(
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
        val = _parse_skulytics_number(s.get("value"))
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


async def fetch_skulytics_sku_and_cache(
    sku: str,
    cfg: dict[str, Any],
    target: str = "auto",
    persist: bool | None = None,
    repo: CatalogRepository | None = None,
) -> tuple[dict[str, Any] | None, str]:
    """Cache-first Skulytics v3 lookup with cumulative SQLite write-through persistence."""
    clean_sku = _clean_str(sku).upper()
    if not clean_sku:
        return None, "Empty SKU."

    active_repo = repo or CatalogRepository(cfg["sqlitePath"])
    ttl_seconds = int(cfg.get("dataRetentionTtlSeconds") or 0)
    sk = cfg.get("skulytics") or {}
    should_persist = bool(sk.get("persistLiveLookups", True)) if persist is None else bool(persist)

    if target in ("auto", "lg"):
        cached_lg = active_repo.get_lg_by_sku(clean_sku, ttl_seconds=ttl_seconds, sqlite_only=True)
        if cached_lg is not None:
            return cached_lg, "SQLite LG Master"
    if target in ("auto", "competitor"):
        cached_comp = active_repo.get_competitor_ref(clean_sku, ttl_seconds=ttl_seconds, sqlite_only=True)
        if cached_comp is not None:
            return cached_comp, "SQLite Competitor Ref + LG Master"

    api_key = sk.get("apiKey") or ""
    base_url = sk.get("baseUrl") or DEFAULT_SKULYTICS_BASE
    if not api_key:
        return None, "Live Skulytics Public API Key is not configured on OCI."

    headers = {"Accept": "application/json", "Authorization": f"Bearer {api_key}"}
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{base_url}/v3/e-commerce/product",
                params={"sku": clean_sku, "matching_rule": "exact"},
                headers=headers,
            )
            if resp.status_code in (401, 403, 429):
                return None, f"Skulytics trial/auth unavailable (HTTP {resp.status_code})."
            resp.raise_for_status()
            data = resp.json().get("data") or []
            if not data:
                return None, f"SKU {clean_sku} not found on Skulytics."

            raw = data[0]
            brand_obj = raw.get("brand") if isinstance(raw.get("brand"), dict) else {}
            cat_obj = raw.get("category") if isinstance(raw.get("category"), dict) else {}
            sub_obj = raw.get("subcategory") if isinstance(raw.get("subcategory"), dict) else {}
            det_obj = raw.get("detail_category") if isinstance(raw.get("detail_category"), dict) else {}
            color_obj = raw.get("color") if isinstance(raw.get("color"), dict) else {}
            desc_obj = raw.get("descriptions") if isinstance(raw.get("descriptions"), dict) else {}
            attrs = raw.get("attributes") if isinstance(raw.get("attributes"), dict) else {}
            meas = attrs.get("measurements") if isinstance(attrs.get("measurements"), dict) else {}
            filters = [f for f in (raw.get("filter") or []) if isinstance(f, dict)]

            brand_name = brand_obj.get("brand_name") or "Competitor"
            is_lg = _is_lg_brand(brand_name)
            energy_star = any(
                str(f.get("field", "")).lower() == "energy star rated" and str(f.get("value", "")).lower() in {"yes", "true", "1"}
                for f in filters
            )
            ada_compliant = any(
                "ada" in str(f.get("field", "")).lower() and str(f.get("value", "")).lower() in {"yes", "true", "1"}
                for f in filters
            )
            built_in_val = attrs.get("built_in") or (
                "Yes"
                if any(
                    str(f.get("field", "")).lower() in {"installation", "installation depth"}
                    and any(k in str(f.get("value", "")).lower() for k in ("built", "counter", "slide"))
                    for f in filters
                )
                else "No"
            )
            color = (
                color_obj.get("standardized_color")
                or color_obj.get("brand_color")
                or next((f.get("value") for f in filters if str(f.get("field", "")).lower() == "color"), None)
            )
            certs: list[dict[str, str]] = []
            if energy_star:
                certs.append({"name": "ENERGY STAR Certified"})
            if ada_compliant:
                certs.append({"name": "ADA Compliant"})

            record: dict[str, Any] = {
                "sku": str(raw.get("sku") or clean_sku).strip().upper(),
                "product_id": raw.get("product_id"),
                "brand_sku": raw.get("brand_sku") or clean_sku,
                "brand_name": brand_name,
                "name": str(raw.get("name") or clean_sku).strip(),
                "status": "Active",
                "category": cat_obj.get("category_name") or "Refrigeration",
                "subcategory": sub_obj.get("subcategory_name"),
                "detail_category": det_obj.get("detail_category_name"),
                "primary_image": raw.get("primary_image"),
                "color": color,
                "built_in": built_in_val,
                "msrp_usd": None,
                "map_usd": None,
                "retail_low_usd": None,
                "retail_source": None,
                "effective_price_usd": None,
                "width_in": _parse_skulytics_number(meas.get("width")),
                "depth_in": _parse_skulytics_number(meas.get("depth")),
                "height_in": _parse_skulytics_number(meas.get("height")),
                "weight_lbs": _parse_skulytics_number(meas.get("weight")),
                "door_open_width_in": None,
                "door_open_depth_in": None,
                "clearance_text": None,
                "energy_kwh_yr": None,
                "shipping_weight_lbs": None,
                "cubic_feet": None,
                "energy_star": 1 if energy_star else 0,
                "ada_compliant": 1 if ada_compliant else 0,
                "product_url": raw.get("link"),
                "short_description": desc_obj.get("short_description") or desc_obj.get("long_description"),
                "filters": filters,
                "specs": [],
                "features": [],
                "assets": [],
                "documents": [],
                "certifications": certs,
                "rebates": [],
                "relations": raw.get("relations") if isinstance(raw.get("relations"), dict) else {},
            }

            try:
                price_resp = await client.get(
                    f"{base_url}/v3/e-commerce/product/price", params={"sku": clean_sku}, headers=headers
                )
                if price_resp.status_code == 200:
                    pdata = price_resp.json().get("data") or []
                    if pdata:
                        p0 = pdata[0].get("price") or {}
                        mfr = p0.get("manufacturer_price") or {}
                        msrp = (mfr.get("msrp") or {}).get("price")
                        map_p = (mfr.get("map") or {}).get("price")
                        if isinstance(msrp, (int, float)) and msrp > 0:
                            record["msrp_usd"] = float(msrp)
                        if isinstance(map_p, (int, float)) and map_p > 0:
                            record["map_usd"] = float(map_p)
                        lap = (p0.get("competitor_price") or {}).get("lap") or {}
                        best_retail: tuple[float, str] | None = None
                        for r_key, r_label in _RETAILER_LABELS.items():
                            r_val = (lap.get(r_key) or {}).get("price")
                            if isinstance(r_val, (int, float)) and r_val > 0:
                                if best_retail is None or float(r_val) < best_retail[0]:
                                    best_retail = (float(r_val), r_label)
                        if best_retail is not None:
                            record["retail_low_usd"], record["retail_source"] = best_retail
                        record["effective_price_usd"] = (
                            record.get("msrp_usd") or record.get("map_usd") or record.get("retail_low_usd")
                        )
            except httpx.HTTPError:
                pass

            try:
                specs_resp = await client.get(
                    f"{base_url}/v3/e-commerce/product/specs", params={"sku": clean_sku}, headers=headers
                )
                if specs_resp.status_code == 200:
                    sdata = specs_resp.json().get("data") or []
                    if sdata and isinstance(sdata[0], dict):
                        srows = [s for s in (sdata[0].get("product_specs") or []) if isinstance(s, dict) and s.get("spec")]
                        record["specs"] = srows
                        prio_dims = _extract_prioritized_dimensions(
                            srows,
                            category=record.get("category"),
                            existing_width_in=record.get("width_in"),
                        )
                        for dim_k, dim_v in prio_dims.items():
                            record[dim_k] = dim_v
                        for s in srows:
                            sname = str(s.get("spec", "")).lower()
                            val_str = str(s.get("value") or "").strip()
                            val_num = _parse_skulytics_number(val_str)
                            if "installation clearance" in sname and val_str:
                                record["clearance_text"] = val_str
                            elif val_num is not None:
                                if ("energy consumption" in sname or "kwh" in sname) and record["energy_kwh_yr"] is None:
                                    record["energy_kwh_yr"] = val_num
                                elif "shipping weight" in sname and record["shipping_weight_lbs"] is None:
                                    record["shipping_weight_lbs"] = val_num
                                elif "cubic feet" in sname and record["cubic_feet"] is None:
                                    record["cubic_feet"] = val_num
            except httpx.HTTPError:
                pass

            if is_lg:
                for ep, kind in (
                    ("/v3/e-commerce/product/status", "status"),
                    ("/v3/e-commerce/product/assets", "assets"),
                    ("/v3/e-commerce/product/features", "features"),
                    ("/v3/e-commerce/product/documents", "documents"),
                ):
                    try:
                        ep_resp = await client.get(f"{base_url}{ep}", params={"sku": clean_sku}, headers=headers)
                        if ep_resp.status_code != 200:
                            continue
                        ed = ep_resp.json().get("data") or []
                        if not ed or not isinstance(ed[0], dict):
                            continue
                        rec = ed[0]
                        if kind == "status":
                            if isinstance(rec.get("status"), str) and rec["status"].strip():
                                record["status"] = rec["status"].strip()
                            else:
                                for mkt in rec.get("markets") or []:
                                    zc_list = ((mkt.get("country") or {}).get("zipcodes") or []) if isinstance(mkt, dict) else []
                                    found_st = next((z.get("status") for z in zc_list if isinstance(z, dict) and z.get("status")), None)
                                    if found_st:
                                        record["status"] = str(found_st).strip()
                                        break
                        elif kind == "assets":
                            imgs = rec.get("product_images") if isinstance(rec.get("product_images"), list) else []
                            vids = rec.get("product_videos") if isinstance(rec.get("product_videos"), list) else []
                            assets = [{"type": "image", "url": i.get("url")} for i in imgs if isinstance(i, dict) and i.get("url")]
                            assets.extend({"type": "video", "url": v.get("url")} for v in vids if isinstance(v, dict) and v.get("url"))
                            record["assets"] = assets
                            if not record.get("primary_image") and rec.get("primary_image"):
                                record["primary_image"] = rec["primary_image"]
                        elif kind == "features":
                            record["features"] = rec.get("product_feature") or []
                        elif kind == "documents":
                            docs = []
                            for d in rec.get("product_documents") or []:
                                if isinstance(d, dict):
                                    u = str(d.get("url") or "").strip()
                                    if u.startswith(("http://", "https://")) and not u.endswith("."):
                                        docs.append(d)
                            record["documents"] = docs
                    except httpx.HTTPError:
                        continue

            if should_persist:
                stamp = datetime.now(timezone.utc).isoformat()
                if is_lg and target != "competitor":
                    persisted = active_repo.upsert_lg_product(record, synced_at=stamp)
                elif (not is_lg) and target != "lg":
                    persisted = active_repo.upsert_competitor_ref(record, synced_at=stamp)
                else:
                    persisted = False
                if persisted:
                    return record, "Live Skulytics API (Cached to SQLite)"
            return record, "Live Skulytics API (Ephemeral)"
    except (httpx.HTTPError, ValueError, KeyError):
        return None, "Live Skulytics lookup timed out or failed."


async def fetch_competitor_ephemeral(
    sku: str,
    cfg: dict[str, Any],
) -> tuple[dict[str, Any] | None, str]:
    """Legacy ephemeral Skulytics v3 lookup wrapper (persist=False)."""
    return await fetch_skulytics_sku_and_cache(sku, cfg, target="competitor", persist=False)


def validate_a2ui_v1_messages(messages: Any) -> tuple[bool, list[str]]:
    """Strictly validate generated A2UI v1.0 messages before streaming to @a2ui/lit."""
    errors: list[str] = []
    if not isinstance(messages, list) or not messages:
        return False, ["messages must be a non-empty list"]

    for idx, msg in enumerate(messages):
        if not isinstance(msg, dict):
            errors.append(f"msg[{idx}] must be an object")
            continue
        if msg.get("version") != "1.0":
            errors.append(f"msg[{idx}] missing version='1.0'")
        for forbidden in V08_FORBIDDEN_KEYS:
            if forbidden in msg:
                errors.append(f"msg[{idx}] contains forbidden v0.8 key '{forbidden}'")

        op_keys = [k for k in ("createSurface", "updateComponents", "updateDataModel", "deleteSurface") if k in msg]
        if len(op_keys) != 1:
            errors.append(f"msg[{idx}] must contain exactly one surface operation")
            continue

        op = op_keys[0]
        body = msg[op]
        if not isinstance(body, dict) or not isinstance(body.get("surfaceId"), str) or not body["surfaceId"].strip():
            errors.append(f"msg[{idx}].{op} missing surfaceId")
            continue
        if op == "createSurface":
            cat_id = body.get("catalogId")
            if cat_id is not None and cat_id not in (BASIC_CATALOG_ID, LG_B2B_CATALOG_ID):
                errors.append(f"msg[{idx}].createSurface invalid catalogId")

        if op in ("createSurface", "updateComponents") and "components" in body:
            comps = body.get("components")
            if not isinstance(comps, list):
                errors.append(f"msg[{idx}].{op}.components must be a list")
                continue
            ids = {c.get("id") for c in comps if isinstance(c, dict) and isinstance(c.get("id"), str)}
            if op == "updateComponents" and "root" not in ids:
                errors.append(f"msg[{idx}].updateComponents requires a 'root' component")
            for comp in comps:
                if not isinstance(comp, dict):
                    errors.append("component must be an object")
                    continue
                ctype = comp.get("component")
                if not isinstance(ctype, str) or ctype not in ALL_COMPONENT_NAMES:
                    errors.append(f"unsupported component '{ctype}'")
                    continue
                if ctype == "Text" and comp.get("variant") not in (None, "caption", "body"):
                    errors.append(f"Text.variant '{comp.get('variant')}' invalid in v1.0")
                if ctype == "Button":
                    if not isinstance(comp.get("child"), str):
                        errors.append("Button requires 'child' string")
                    if not isinstance(comp.get("action"), dict):
                        errors.append("Button requires 'action' object")
                if ctype == "Card" and not isinstance(comp.get("child"), str):
                    errors.append("Card requires 'child' string")
                if ctype == "Modal" and (not isinstance(comp.get("trigger"), str) or not isinstance(comp.get("content"), str)):
                    errors.append("Modal requires 'trigger' and 'content' strings")
                if ctype == "SectionHeader" and not isinstance(comp.get("title"), str):
                    errors.append("SectionHeader requires 'title' string")
                if ctype in ("KpiStrip", "BadgeGroup", "InteractivePromptGrid") and not isinstance(comp.get("items"), list):
                    errors.append(f"{ctype} requires 'items' list")
                if ctype == "SpecTable" and not isinstance(comp.get("rows"), list):
                    errors.append("SpecTable requires 'rows' list")
                if ctype == "ProductCard" and (not isinstance(comp.get("sku"), str) or not isinstance(comp.get("name"), str)):
                    errors.append("ProductCard requires 'sku' and 'name' strings")
                if ctype == "ComparisonMatrix" and (not isinstance(comp.get("models"), list) or not isinstance(comp.get("rows"), list)):
                    errors.append("ComparisonMatrix requires 'models' and 'rows' lists")
                if ctype == "CrosswalkSplitCard" and (
                    not isinstance(comp.get("competitor"), dict)
                    or not isinstance(comp.get("lgProduct"), dict)
                    or not isinstance(comp.get("deltas"), list)
                ):
                    errors.append("CrosswalkSplitCard requires 'competitor', 'lgProduct', and 'deltas'")
                if ctype == "ClearanceFitDiagram" and (not isinstance(comp.get("sku"), str) or not isinstance(comp.get("fitStatus"), str)):
                    errors.append("ClearanceFitDiagram requires 'sku' and 'fitStatus' strings")
                if ctype == "TcoBarChart" and not isinstance(comp.get("series"), list):
                    errors.append("TcoBarChart requires 'series' list")
                if ctype == "ComplianceCallout" and not isinstance(comp.get("title"), str):
                    errors.append("ComplianceCallout requires 'title' string")
                if ctype == "UnitMixSuiteMatrix" and (not isinstance(comp.get("typologies"), list) or not isinstance(comp.get("summary"), dict)):
                    errors.append("UnitMixSuiteMatrix requires 'typologies' list and 'summary' dict")
                if ctype == "RfpSubstitutionBoard" and (not isinstance(comp.get("rows"), list) or not isinstance(comp.get("totals"), dict)):
                    errors.append("RfpSubstitutionBoard requires 'rows' list and 'totals' dict")
                if ctype == "TradeoffParetoExplorer" and (
                    not isinstance(comp.get("xAxis"), dict)
                    or not isinstance(comp.get("yAxis"), dict)
                    or not isinstance(comp.get("points"), list)
                ):
                    errors.append("TradeoffParetoExplorer requires 'xAxis', 'yAxis', and 'points'")
                if ctype == "SuiteElevationBoard" and not isinstance(comp.get("appliances"), list):
                    errors.append("SuiteElevationBoard requires 'appliances' list")
                for key in ("child", "trigger", "content"):
                    ref = comp.get(key)
                    if isinstance(ref, str) and ref not in ids:
                        errors.append(f"dangling ref '{ref}' on {comp.get('id')}.{key}")
                ch = comp.get("children")
                if isinstance(ch, list):
                    for ref in ch:
                        if isinstance(ref, str) and ref not in ids:
                            errors.append(f"dangling child ref '{ref}' on {comp.get('id')}")

    return len(errors) == 0, errors


def _product_image_url(product: dict[str, Any]) -> str:
    return product.get("primary_image") or _make_svg_thumb(product["sku"], product.get("category") or "LG")


def _product_doc_url(product: dict[str, Any]) -> str:
    docs = product.get("documents") if isinstance(product.get("documents"), list) else []
    first_doc = docs[0].get("url") if docs and isinstance(docs[0], dict) else None
    return first_doc or product.get("product_url") or "https://www.lg.com/us/business"


def _street_low_label(product: dict[str, Any]) -> str:
    low = product.get("retail_low_usd")
    if isinstance(low, (int, float)) and low > 0:
        return f"{product.get('retail_source') or 'Market'} Low ${float(low):,.0f}"
    return "Commercial Direct Only"


def _build_product_card_component(
    product: dict[str, Any],
    card_id: str,
    extra_note: str = "",
) -> dict[str, Any]:
    """Build a structured lg-b2b ProductCard block strictly from a SQLite catalog row."""
    unit_p = _effective_price(product)
    rebates = product.get("rebates") if isinstance(product.get("rebates"), list) else []
    specs: list[dict[str, str]] = []
    if isinstance(product.get("width_in"), (int, float)) and float(product["width_in"]) > 0:
        specs.append({"label": "Width", "value": f"{float(product['width_in']):g}\""})
    if isinstance(product.get("door_open_width_in"), (int, float)) and float(product["door_open_width_in"]) > 0:
        specs.append({"label": "90° Door Open", "value": f"{float(product['door_open_width_in']):g}\""})
    if isinstance(product.get("noise_dba"), (int, float)) and float(product["noise_dba"]) > 0:
        specs.append({"label": "Noise", "value": f"{float(product['noise_dba']):g} dBA"})
    if product.get("fuel_type"):
        specs.append({"label": "Fuel", "value": str(product["fuel_type"]).title()})
    if product.get("venting_type"):
        specs.append({"label": "Venting", "value": str(product["venting_type"]).title()})
    if product.get("clearance_text"):
        specs.append({"label": "Clearances", "value": str(product["clearance_text"])})
    if isinstance(product.get("energy_kwh_yr"), (int, float)) and float(product["energy_kwh_yr"]) > 0:
        specs.append({"label": "Energy Draw", "value": f"{int(round(float(product['energy_kwh_yr'])))} kWh/yr"})
    if product.get("energy_star") or product.get("ada_compliant"):
        comp_lbl = f"{'ENERGY STAR®' if product.get('energy_star') else 'Standard'}{' · ADA' if product.get('ada_compliant') else ''}"
        specs.append({"label": "Compliance", "value": comp_lbl})
    if product.get("color"):
        specs.append({"label": "Finish", "value": str(product["color"])})

    highlights = [
        f.get("feature") or f.get("description") or ""
        for f in (product.get("features") or [])[:3]
        if isinstance(f, dict) and (f.get("feature") or f.get("description"))
    ]
    cleaned_note = _clean_str(extra_note)
    if cleaned_note:
        highlights = [*highlights[:3], cleaned_note[:160]]

    return {
        "id": card_id,
        "component": "ProductCard",
        "sku": product["sku"],
        "name": product["name"],
        "imageUrl": _product_image_url(product),
        "statusLabel": f"{product.get('category') or 'Appliances'} · {product.get('status') or 'Active'}",
        "priceLabel": f"${unit_p:,.0f} USD List",
        "streetLowLabel": _street_low_label(product),
        "rebateLabel": str(rebates[0].get("name") or "") if rebates and isinstance(rebates[0], dict) else "",
        "specs": specs[:6],
        "highlights": highlights,
        "actions": [
            {"label": "Configure B2B Quote", "variant": "primary", "actionName": "select_product", "context": {"sku": product["sku"]}},
            {"label": "Gallery & Clearances", "variant": "default", "actionName": "inspect_product", "context": {"sku": product["sku"]}},
            {"label": "Spec PDF ↗", "variant": "ghost", "url": _product_doc_url(product)},
        ],
    }


def build_discovery_surface(
    products: list[dict[str, Any]],
    criteria: dict[str, Any],
    competitor: dict[str, Any] | None = None,
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build custom-catalog A2UI v1.0 discovery / clearance / competitor-match surface."""
    top = products[:5]
    if competitor:
        hdr_eyebrow = f"COMPETITOR CROSSWALK · {competitor.get('brand_name', 'Competitor').upper()}"
        hdr_title = f"Equivalent & Upgrade LG Models for {competitor['sku']}"
        hdr_sub = (
            f"Reference {competitor.get('brand_name', '')} {competitor.get('name', '')} "
            f"({competitor.get('width_in') or 'Standard'}\" W, MSRP ${float(competitor.get('msrp_usd') or 0):,.0f} USD) "
            f"matched against {len(top)} LG North America B2B models."
        )
        hdr_badge = f"{len(top)} Matches"
        hdr_tone = "indigo"
    else:
        hdr_eyebrow = "LG NORTH AMERICA B2B · PRODUCT DISCOVERY"
        hdr_title = f"LG Commercial B2B Matches ({len(top)} Verified Models)"
        hdr_sub = "Verified LG Commercial Catalog clearances, street-low retail benchmarks, and 2026 ThinQ Warranty Rebate eligibility."
        hdr_badge = "ENERGY STAR & Spec Fit"
        hdr_tone = "emerald"

    root_children = ["hdrBlock"]
    extra_blocks: list[dict[str, Any]] = [
        {
            "id": "hdrBlock",
            "component": "SectionHeader",
            "eyebrow": hdr_eyebrow,
            "title": hdr_title,
            "subtitle": hdr_sub,
            "badge": hdr_badge,
            "badgeTone": hdr_tone,
        },
    ]

    if competitor:
        root_children.append("compKpi")
        extra_blocks.append({
            "id": "compKpi",
            "component": "KpiStrip",
            "items": [
                {"label": "Competitor Reference", "value": competitor["sku"], "caption": f"{competitor.get('brand_name', '')} · {competitor.get('width_in') or 'Std'}\" W"},
                {"label": "Competitor MSRP", "value": f"${float(competitor.get('msrp_usd') or 0):,.0f}", "caption": "Published baseline price"},
                {"label": "LG Commercial Tier", "value": "Up to 25% Off", "delta": "Fleet Pricing", "tone": "positive", "caption": f"{len(top)} drop-in replacements ready"},
            ],
        })

    data_model = {
        "stage": "discover",
        "filters": {
            "categories": criteria.get("categories") or [],
            "brandTiers": criteria.get("brand_tiers") or ["CORE"],
            "maxBudget": float(criteria.get("max_price_usd") or 4500),
            "energyStarOnly": bool(criteria.get("energy_star")),
            "adaOnly": bool(criteria.get("ada_compliant")),
        },
        "products": [{"sku": p["sku"], "name": p["name"]} for p in top],
        "competitor": competitor or {},
    }

    root_children.append("filterCard")
    prod_blocks: list[dict[str, Any]] = []
    for idx, p in enumerate(top):
        pid = f"prodCard{idx}"
        root_children.append(pid)
        prod_blocks.append(_build_product_card_component(p, pid))

    root_children.append("compareBtn")

    components: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": root_children},
        *extra_blocks,
        {"id": "filterCard", "component": "Card", "child": "hdrCol"},
        {"id": "hdrCol", "component": "Column", "children": ["catPicker", "tierPicker", "filterControlsRow"]},
        {
            "id": "catPicker", "component": "ChoicePicker", "label": "Appliance Category",
            "variant": "multipleSelection", "displayStyle": "chips",
            "value": {"@path": "/filters/categories"},
            "options": [{"label": c, "value": c} for c in ALLOWED_CATEGORIES],
        },
        {
            "id": "tierPicker", "component": "ChoicePicker", "label": "LG Lineup Tier",
            "variant": "multipleSelection", "displayStyle": "chips",
            "value": {"@path": "/filters/brandTiers"},
            "options": [
                {"label": "LG Core", "value": "CORE"},
                {"label": "LG Studio", "value": "STUDIO"},
                {"label": "LG Signature", "value": "SIGNATURE"},
            ],
        },
        {"id": "filterControlsRow", "component": "Row", "align": "center", "children": ["budgetSlider", "energyCheck", "adaCheck", "applyFilterBtn"]},
        {"id": "budgetSlider", "component": "Slider", "label": "Max Unit Price (USD): ", "min": 600, "max": 8000, "steps": 37, "value": {"@path": "/filters/maxBudget"}},
        {"id": "energyCheck", "component": "CheckBox", "label": "ENERGY STAR", "value": {"@path": "/filters/energyStarOnly"}},
        {"id": "adaCheck", "component": "CheckBox", "label": "ADA Compliant", "value": {"@path": "/filters/adaOnly"}},
        {
            "id": "applyFilterBtn", "component": "Button", "variant": "default", "child": "applyFilterTxt",
            "action": {
                "event": {
                    "name": "apply_filters",
                    "context": {
                        "categories": {"@path": "/filters/categories"},
                        "brandTiers": {"@path": "/filters/brandTiers"},
                        "maxBudget": {"@path": "/filters/maxBudget"},
                        "energyStarOnly": {"@path": "/filters/energyStarOnly"},
                        "adaOnly": {"@path": "/filters/adaOnly"},
                    },
                }
            },
        },
        {"id": "applyFilterTxt", "component": "Text", "text": "Apply Filters", "variant": "body"},
        *prod_blocks,
        {
            "id": "compareBtn", "component": "Button", "variant": "default", "child": "compareBtnTxt",
            "action": {"event": {"name": "compare_models", "context": {}}},
        },
        {"id": "compareBtnTxt", "component": "Text", "text": "Compare Top LG Models Side-by-Side", "variant": "body"},
    ]

    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": data_model}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_product_detail_surface(
    product: dict[str, Any],
    surface_id: str = DEFAULT_SURFACE_ID,
    selected_finish: str = "",
    repo: CatalogRepository | None = None,
) -> list[dict[str, Any]]:
    """Build structured custom-catalog Product Inspector surface."""
    assets = product.get("assets") if isinstance(product.get("assets"), list) else []
    gallery = [{"url": a["url"]} for a in assets if isinstance(a, dict) and a.get("url")]
    if not gallery:
        gallery = [{"url": _product_image_url(product)}]

    relations = product.get("relations") if isinstance(product.get("relations"), dict) else {}
    color_rels = relations.get("color_relation") if isinstance(relations.get("color_relation"), list) else []
    finish_options = [{"label": f"{product.get('color') or 'Standard'} — {product['sku']}", "value": product["sku"]}]
    for cr in color_rels[:4]:
        if isinstance(cr, dict) and cr.get("sku"):
            finish_options.append({"label": f"{cr.get('color') or 'Alternate'} — {cr['sku']}", "value": str(cr["sku"])})

    packages = relations.get("recommended_packages") if isinstance(relations.get("recommended_packages"), list) else []
    actionable_pkg: tuple[str, list[str]] | None = None
    pkg_rows = []
    for pkg in packages[:4]:
        if not isinstance(pkg, dict):
            continue
        raw_skus = [str(s.get("sku")).strip().upper() for s in (pkg.get("sku_list") or []) if isinstance(s, dict) and s.get("sku")]
        if repo is not None and raw_skus:
            valid_skus = []
            for p_sku in raw_skus:
                found = repo.get_lg_by_sku(p_sku)
                if found and str(found.get("status") or "Active").lower() == "active" and str(found.get("item_role") or "APPLIANCE").upper() == "APPLIANCE":
                    valid_skus.append(found["sku"])
            if valid_skus and actionable_pkg is None:
                actionable_pkg = (_clean_str(pkg.get("name")) or "Commercial Suite", valid_skus)
        elif raw_skus and actionable_pkg is None:
            actionable_pkg = (_clean_str(pkg.get("name")) or "Commercial Suite", raw_skus)
        pkg_rows.append({
            "label": pkg.get("name", "Commercial Suite"),
            "value": ", ".join(raw_skus) or "Matched Package",
            "mono": True,
        })
    if not pkg_rows:
        pkg_rows = [{"label": "Commercial Suite Pairing", "value": "LSIL6336F (Induction Range) · LDP6810SS (Dishwasher)", "mono": True}]

    type_rels = relations.get("type_relation") if isinstance(relations.get("type_relation"), list) else []
    actionable_variant: dict[str, str] | None = None
    for tr in type_rels[:4]:
        if not isinstance(tr, dict) or not tr.get("sku"):
            continue
        vsku = str(tr["sku"]).strip().upper()
        if vsku == str(product["sku"]).strip().upper():
            continue
        if repo is not None:
            found = repo.get_lg_by_sku(vsku)
            if not found or str(found.get("status") or "Active").lower() != "active" or str(found.get("item_role") or "APPLIANCE").upper() != "APPLIANCE":
                continue
        actionable_variant = {
            "sku": vsku,
            "label": f"{_clean_str(tr.get('type_name') or 'Variant')}: {_clean_str(tr.get('type_value') or vsku)} ({vsku})",
        }
        break

    feat_rows = [
        {"label": f.get("feature") or "Engineering Feature", "value": f.get("description") or "Commercial LG Specification"}
        for f in (product.get("features") or [])[:5]
        if isinstance(f, dict)
    ] or [{"label": "Design Highlights", "value": product.get("short_description") or "Commercial-grade LG engineering."}]

    unit_p = _effective_price(product)
    rebates = product.get("rebates") if isinstance(product.get("rebates"), list) else []
    rebate_name = rebates[0].get("name") if rebates else "2026 LG ThinQ Extended Warranty"
    rebate_msg = rebates[0].get("promo_message") if rebates else "Eligible for 2-Year ThinQ Limited Extended Warranty through 12/31/2026."

    wt_val = product.get("shipping_weight_lbs")
    cu_val = product.get("cubic_feet")
    wt_lbl = f"{float(wt_val):g} lbs" if isinstance(wt_val, (int, float)) and not isinstance(wt_val, bool) and float(wt_val) > 0 else "Weight not listed"
    cu_lbl = f"{float(cu_val):g} ft³" if isinstance(cu_val, (int, float)) and not isinstance(cu_val, bool) and float(cu_val) > 0 else "Capacity not listed"
    kwh_val = product.get("energy_kwh_yr")
    kwh_lbl = f"{int(round(float(kwh_val)))} kWh/yr" if isinstance(kwh_val, (int, float)) and not isinstance(kwh_val, bool) and float(kwh_val) > 0 else "kWh/yr not listed"
    clearance_rows = [
        {"label": "Cabinet Dimensions (W × D × H)", "value": f"{product.get('width_in') or '-'}\" × {product.get('depth_in') or '-'}\" × {product.get('height_in') or '-'}\"", "mono": True},
        {"label": "Width (90° Door Open)", "value": f"{product.get('door_open_width_in') or product.get('width_in') or '-'}\"", "mono": True},
        {"label": "Depth (Door Open)", "value": f"{product.get('door_open_depth_in') or '-'}\"", "mono": True},
        {"label": "Installation Clearance", "value": product.get("clearance_text") or "Standard manufacturer clearance"},
        {"label": "Freight & Capacity", "value": f"{wt_lbl} · {cu_lbl}"},
        {"label": "Annual Energy Draw", "value": f"{kwh_lbl} · {'ENERGY STAR®' if product.get('energy_star') else 'Standard'}", "tone": "positive" if product.get("energy_star") else ""},
    ]

    primary_doc = _product_doc_url(product)
    primary_img = _product_image_url(product)

    data_model = {
        "stage": "inspect",
        "selectedProduct": {"sku": product["sku"], "name": product["name"], "finish": [selected_finish or product["sku"]]},
        "gallery": gallery[:8],
    }

    components: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["inspHdr", "heroCard", "galCardWrap", "detTabs", "detBtns"]},
        {
            "id": "inspHdr",
            "component": "SectionHeader",
            "eyebrow": f"{product['sku']} · {product.get('category') or 'Appliances'}",
            "title": product["name"],
            "subtitle": f"${unit_p:,.0f} USD List · {_street_low_label(product)} · {rebate_name}",
            "badge": "In Stock · Active",
            "badgeTone": "emerald",
        },
        {"id": "heroCard", "component": "Card", "child": "heroRow"},
        {"id": "heroRow", "component": "Row", "align": "center", "children": ["heroImg", "heroInfo"]},
        {"id": "heroImg", "component": "Image", "url": primary_img, "variant": "mediumFeature", "fit": "contain"},
        {"id": "heroInfo", "component": "Column", "weight": 1, "children": ["finPicker", "heroActionRow"]},
        {
            "id": "finPicker", "component": "ChoicePicker", "label": "Finish Selection",
            "variant": "mutuallyExclusive", "displayStyle": "chips",
            "value": {"@path": "/selectedProduct/finish"}, "options": finish_options,
        },
        {"id": "heroActionRow", "component": "Row", "children": ["detQuoteBtn", "finBtn", "docOpenBtn"]},
        {"id": "detQuoteBtn", "component": "Button", "variant": "primary", "child": "detQuoteTxt", "action": {"event": {"name": "select_product", "context": {"sku": product["sku"]}}}},
        {"id": "detQuoteTxt", "component": "Text", "text": "Configure USD Quote", "variant": "body"},
        {"id": "finBtn", "component": "Button", "variant": "default", "child": "finBtnTxt", "action": {"event": {"name": "switch_color", "context": {"sku": {"@path": "/selectedProduct/finish"}}}}},
        {"id": "finBtnTxt", "component": "Text", "text": "Switch Finish", "variant": "body"},
        {"id": "docOpenBtn", "component": "Button", "variant": "borderless", "child": "docOpenTxt", "action": {"functionCall": {"@call": "openUrl", "args": {"url": primary_doc}}}},
        {"id": "docOpenTxt", "component": "Text", "text": "Spec PDF ↗", "variant": "caption"},
        {"id": "galCardWrap", "component": "Card", "child": "galCol"},
        {"id": "galCol", "component": "Column", "children": ["galHdr", "galList"]},
        {"id": "galHdr", "component": "Text", "text": f"### Product, Interior & Clearance Gallery ({len(gallery[:8])} Views)", "variant": "body"},
        {"id": "galList", "component": "List", "direction": "horizontal", "children": {"path": "/gallery", "componentId": "galCard"}},
        {"id": "galCard", "component": "Card", "child": "galImg"},
        {"id": "galImg", "component": "Image", "url": {"@path": "url"}, "variant": "mediumFeature", "fit": "contain"},
        {
            "id": "detTabs", "component": "Tabs",
            "tabs": [
                {"title": "Install & Clearances", "child": "tabClearTable"},
                {"title": "Matching Packages", "child": "tabFeatCol"},
                {"title": "Rebates & Docs", "child": "tabPriceCol"},
            ],
        },
        {
            "id": "tabClearTable",
            "component": "SpecTable",
            "title": "Dimensions & Door-Swing Clearances",
            "badge": "CAD Verified",
            "badgeTone": "indigo",
            "rows": clearance_rows,
            "footerNote": "Verify cut-out opening width and 90° hinge swing clearance before commercial PO approval.",
        },
        {"id": "tabFeatCol", "component": "Column", "children": (["tabFeatTable", "tabPkgTable", "tabPkgActionRow"] if (actionable_pkg or actionable_variant) else ["tabFeatTable", "tabPkgTable"])},
        {"id": "tabFeatTable", "component": "SpecTable", "title": "Key Engineering Features", "rows": feat_rows},
        {"id": "tabPkgTable", "component": "SpecTable", "title": "Recommended Kitchen Suite Pairings", "rows": pkg_rows},
        *(
            [
                {
                    "id": "tabPkgActionRow",
                    "component": "Row",
                    "children": [
                        *(["pkgApplyBtn"] if actionable_pkg else []),
                        *(["varSwapBtn"] if actionable_variant else []),
                    ],
                },
                *(
                    [
                        {
                            "id": "pkgApplyBtn",
                            "component": "Button",
                            "variant": "primary",
                            "child": "pkgApplyTxt",
                            "action": {
                                "event": {
                                    "name": "apply_official_package",
                                    "context": {"packageName": actionable_pkg[0], "skus": actionable_pkg[1]},
                                }
                            },
                        },
                        {"id": "pkgApplyTxt", "component": "Text", "text": f"Load {actionable_pkg[0]} ({len(actionable_pkg[1])} SKUs)", "variant": "body"},
                    ]
                    if actionable_pkg
                    else []
                ),
                *(
                    [
                        {
                            "id": "varSwapBtn",
                            "component": "Button",
                            "variant": "default",
                            "child": "varSwapTxt",
                            "action": {
                                "event": {
                                    "name": "swap_variant_sku",
                                    "context": {"toSku": actionable_variant["sku"], "fromSku": product["sku"]},
                                }
                            },
                        },
                        {"id": "varSwapTxt", "component": "Text", "text": f"Switch to {actionable_variant['label']}", "variant": "body"},
                    ]
                    if actionable_variant
                    else []
                ),
            ]
            if (actionable_pkg or actionable_variant)
            else []
        ),
        {"id": "tabPriceCol", "component": "Column", "children": ["tabPriceTable", "rebateModal"]},
        {
            "id": "tabPriceTable",
            "component": "SpecTable",
            "title": "2026 Commercial Rebates & Documentation",
            "badge": "Eligible through 12/31/2026",
            "badgeTone": "crimson",
            "rows": [
                {"label": "LG Commercial List", "value": f"${unit_p:,.0f} USD", "mono": True},
                {"label": "US Market Benchmark", "value": _street_low_label(product), "tone": "positive"},
                {"label": "Active Promotion", "value": rebate_name},
                {"label": "Program Summary", "value": rebate_msg},
            ],
            "actions": [
                {"label": "Open Official Spec / Install PDF ↗", "variant": "default", "url": primary_doc},
            ],
        },
        {"id": "rebateModal", "component": "Modal", "trigger": "rebTrigBtn", "content": "rebBodyTxt"},
        {"id": "rebTrigBtn", "component": "Button", "variant": "default", "child": "rebTrigTxt", "action": {"event": {"name": "noop_preview", "context": {}}}},
        {"id": "rebTrigTxt", "component": "Text", "text": "View 2026 Rebate Terms", "variant": "body"},
        {"id": "rebBodyTxt", "component": "Text", "text": f"**{rebate_name}**\n\n{rebate_msg}\n\nValid through `12/31/2026`.", "variant": "body"},
        {"id": "detBtns", "component": "Row", "children": ["detCmpBtn", "detBackBtn"]},
        {"id": "detCmpBtn", "component": "Button", "variant": "default", "child": "detCmpTxt", "action": {"event": {"name": "compare_models", "context": {}}}},
        {"id": "detCmpTxt", "component": "Text", "text": "Compare Side-by-Side", "variant": "body"},
        {"id": "detBackBtn", "component": "Button", "variant": "borderless", "child": "detBackTxt", "action": {"event": {"name": "reset_workspace", "context": {}}}},
        {"id": "detBackTxt", "component": "Text", "text": "Back to Discovery", "variant": "caption"},
    ]

    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": data_model}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_quote_surface(
    product: dict[str, Any],
    quote_data: dict[str, Any],
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build custom-catalog 2-column USD B2B Quote Simulator surface."""
    data_model = {
        "stage": "quote",
        "selectedProduct": {
            "sku": product["sku"],
            "name": product["name"],
            "imageUrl": _product_image_url(product),
            "msrpUsd": quote_data["unitMsrpUsd"],
        },
        "quoteForm": {
            "units": quote_data["units"],
            "installPlan": [quote_data["installPlan"]],
            "warrantyPlan": [quote_data["warrantyPlan"]],
            "includeSiteSurvey": quote_data["includeSiteSurvey"],
        },
        "quote": quote_data,
    }

    retail_note = (
        f"Benchmark: {quote_data['retailSource']} Retail Low ${quote_data['retailLowUsd']:,.0f}/u vs B2B Net ${quote_data['effectiveUnitPriceUsd']:,.2f}/u"
        if quote_data.get("retailLowUsd")
        else f"B2B Net Unit Price: ${quote_data['effectiveUnitPriceUsd']:,.2f}/unit"
    )
    rebate_title = quote_data.get("activeRebateName") or "LG Appliances ThinQ Extended Warranty"

    summary_rows = [
        {"label": f"Equipment List ({quote_data['units']} units)", "value": f"${quote_data['equipmentListUsd']:,.0f}", "mono": True},
        {"label": f"Commercial Tier ({quote_data['discountRatePct']}%)", "value": f"-${quote_data['discountUsd']:,.0f}", "tone": "positive", "mono": True},
        {"label": "Net Equipment", "value": f"${quote_data['equipmentNetUsd']:,.0f}", "mono": True},
        {"label": "Installation Package", "value": f"${quote_data['installFeeUsd']:,.0f}", "mono": True},
        {"label": "Commercial Warranty", "value": f"${quote_data['warrantyFeeUsd']:,.0f}", "mono": True},
        {"label": "Site Survey", "value": f"${quote_data['surveyFeeUsd']:,.0f}", "mono": True},
        {"label": "Estimated Tax (8.25%)", "value": f"${quote_data['taxUsd']:,.2f}", "mono": True},
        {"label": "Total USD Investment", "value": f"${quote_data['totalUsd']:,.2f} USD", "highlight": True, "tone": "accent", "mono": True},
    ]

    components: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["quoteHdr", "quoteKpis", "quoteSplitRow"]},
        {
            "id": "quoteHdr",
            "component": "SectionHeader",
            "eyebrow": f"{product['sku']} · USD B2B QUOTE SIMULATOR",
            "title": product["name"],
            "subtitle": f"{quote_data['units']} units configured · {rebate_title} included",
            "badge": f"{quote_data['discountRatePct']}% Tier Active",
            "badgeTone": "crimson",
        },
        {
            "id": "quoteKpis",
            "component": "KpiStrip",
            "items": [
                {"label": "Locked USD Total", "value": f"${quote_data['totalUsd']:,.2f}", "delta": f"{quote_data['discountRatePct']}% Off", "tone": "accent", "caption": f"Includes install, warranty & est. tax ({quote_data['units']}u)"},
                {"label": "Effective B2B Net / Unit", "value": f"${quote_data['effectiveUnitPriceUsd']:,.2f}", "delta": "Tier Savings", "tone": "positive", "caption": retail_note},
                {"label": "Fleet Logistics & Energy", "value": f"{quote_data['totalShippingWeightLbs']:,.0f} lbs", "caption": f"{quote_data['totalCubicFeet']:,.1f} ft³ · Est. ${quote_data['annualEnergyCostUsd']:,.2f}/yr fleet energy"},
            ],
        },
        {"id": "quoteSplitRow", "component": "Row", "align": "stretch", "children": ["simCard", "summaryTable"]},
        {"id": "simCard", "component": "Card", "child": "simCol"},
        {"id": "simCol", "component": "Column", "children": ["simHdr", "unitsSlider", "installPicker", "warrantyPicker", "surveyBox", "recalcBtn"]},
        {"id": "simHdr", "component": "Text", "text": "### Interactive B2B Configuration", "variant": "body"},
        {"id": "unitsSlider", "component": "Slider", "label": "Project Quantity (Units)", "min": 1, "max": 100, "steps": 99, "value": {"@path": "/quoteForm/units"}},
        {
            "id": "installPicker", "component": "ChoicePicker", "label": "Install Plan",
            "variant": "mutuallyExclusive", "displayStyle": "chips", "value": {"@path": "/quoteForm/installPlan"},
            "options": [
                {"label": "Drop Ship ($0)", "value": "drop_ship"},
                {"label": "Standard ($145/u)", "value": "standard"},
                {"label": "White Glove ($240/u)", "value": "white_glove"},
            ],
        },
        {
            "id": "warrantyPicker", "component": "ChoicePicker", "label": "Commercial Warranty",
            "variant": "mutuallyExclusive", "displayStyle": "chips", "value": {"@path": "/quoteForm/warrantyPlan"},
            "options": [
                {"label": "1-Yr Included", "value": "standard_1yr"},
                {"label": "Pro 3-Yr ($85/u)", "value": "pro_3yr"},
                {"label": "Pro 5-Yr ($160/u)", "value": "pro_5yr"},
            ],
        },
        {"id": "surveyBox", "component": "CheckBox", "label": "Include Commercial Site Survey ($250)", "value": {"@path": "/quoteForm/includeSiteSurvey"}},
        {
            "id": "recalcBtn", "component": "Button", "variant": "default", "child": "recalcTxt",
            "action": {
                "event": {
                    "name": "recalculate_quote",
                    "context": {
                        "sku": {"@path": "/selectedProduct/sku"},
                        "units": {"@path": "/quoteForm/units"},
                        "installPlan": {"@path": "/quoteForm/installPlan"},
                        "warrantyPlan": {"@path": "/quoteForm/warrantyPlan"},
                        "includeSiteSurvey": {"@path": "/quoteForm/includeSiteSurvey"},
                    },
                }
            },
        },
        {"id": "recalcTxt", "component": "Text", "text": "Recalculate Quote", "variant": "body"},
        {
            "id": "summaryTable",
            "component": "SpecTable",
            "title": "USD Quote & TCO Breakdown",
            "badge": rebate_title,
            "badgeTone": "emerald",
            "rows": summary_rows,
            "footerNote": f"{retail_note} · Freight: {quote_data['totalShippingWeightLbs']:,.0f} lbs ({quote_data['totalCubicFeet']:,.1f} ft³)",
            "actions": [
                {"label": "Schedule Consultation", "variant": "primary", "actionName": "open_booking", "context": {"sku": product["sku"]}},
                {"label": "Back to Catalog", "variant": "ghost", "actionName": "reset_workspace", "context": {}},
            ],
        },
    ]

    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": data_model}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_booking_surface(
    product: dict[str, Any],
    quote_data: dict[str, Any],
    booking_confirmed: dict[str, Any] | None = None,
    surface_id: str = DEFAULT_SURFACE_ID,
    bundle_summary: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Build custom-catalog Consultation Booking or clean Confirmed Receipt surface."""
    primary_img = _product_image_url(product)
    is_bundle = isinstance(bundle_summary, dict) and int(bundle_summary.get("totalUnits") or 0) > 0
    scope_units = int(bundle_summary["totalUnits"]) if is_bundle else int(quote_data["units"])
    scope_label = (
        f"Full Building Appliance Suite ({bundle_summary['totalUnits']} Units · {bundle_summary.get('totalAppliances', 0)} Appliances)"
        if is_bundle
        else product["name"]
    )
    scope_sku = "MULTI-SUITE-BOM" if is_bundle else product["sku"]
    disc_pct = int(bundle_summary.get("effectiveDiscountPct") or quote_data["discountRatePct"]) if is_bundle else quote_data["discountRatePct"]
    data_model = {
        "stage": "book",
        "selectedProduct": {"sku": scope_sku, "name": scope_label, "imageUrl": primary_img},
        "quote": quote_data,
        "bookingForm": {"company": "", "contactName": "", "email": "", "preferredDate": "", "channel": ["onsite"]},
        "confirmation": booking_confirmed or {},
    }
    total_str = f"${quote_data['totalUsd']:,.2f} USD"

    if booking_confirmed:
        components: list[dict[str, Any]] = [
            {"id": "root", "component": "Column", "children": ["bookHdr", "bookKpis", "receiptTable"]},
            {
                "id": "bookHdr",
                "component": "SectionHeader",
                "eyebrow": f"{scope_sku} · {booking_confirmed['quoteId']}",
                "title": f"Consultation Confirmed: {booking_confirmed['bookingId']}",
                "subtitle": f"{scope_label} ({scope_units} units) · Assigned Specialist: LG Pro B2B Specialist",
                "badge": "Confirmed",
                "badgeTone": "emerald",
            },
            {
                "id": "bookKpis",
                "component": "KpiStrip",
                "items": [
                    {"label": "Booking Reference", "value": booking_confirmed["bookingId"], "delta": "Scheduled", "tone": "positive", "caption": booking_confirmed.get("preferredDate") or "Next Business Day"},
                    {"label": "Locked Quote Total", "value": total_str, "delta": f"{disc_pct}% Tier", "tone": "accent", "caption": f"Quote {booking_confirmed['quoteId']} · 30-day lock"},
                    {"label": "Channel & Client", "value": booking_confirmed.get("channel") or "onsite", "caption": booking_confirmed.get("company") or "Commercial Client"},
                ],
            },
            {
                "id": "receiptTable",
                "component": "SpecTable",
                "title": "Consultation Packet & Receipt",
                "badge": booking_confirmed["bookingId"],
                "badgeTone": "emerald",
                "rows": [
                    {"label": "Booking ID", "value": booking_confirmed["bookingId"], "mono": True},
                    {"label": "Quote Reference", "value": booking_confirmed["quoteId"], "mono": True},
                    {"label": "Company", "value": booking_confirmed["company"]},
                    {"label": "Contact Name", "value": booking_confirmed.get("contactName") or "Procurement Lead"},
                    {"label": "Work Email", "value": booking_confirmed["email"]},
                    {"label": "Consultation Channel", "value": booking_confirmed["channel"]},
                    {"label": "Scheduled Date", "value": booking_confirmed.get("preferredDate") or "Next Business Day"},
                    {"label": "Locked USD Total", "value": total_str, "highlight": True, "tone": "accent", "mono": True},
                ],
                "footerNote": "Includes verified 90° door-swing & alcove clearance checklist, freight staging schedule, and 2026 ThinQ rebate packet.",
                "actions": [
                    {"label": "Configure Another Model", "variant": "primary", "actionName": "reset_workspace", "context": {}},
                ],
            },
        ]
    else:
        components = [
            {"id": "root", "component": "Column", "children": ["bookHdr", "bookKpis", "bookSplitRow"]},
            {
                "id": "bookHdr",
                "component": "SectionHeader",
                "eyebrow": f"{scope_sku} · B2B CONSULTATION SCHEDULER",
                "title": f"Schedule Commercial Consultation · {scope_label}",
                "subtitle": f"Confirm delivery staging, 90° alcove clearances, and commercial PO terms for {scope_units} units.",
                "badge": f"Locked {total_str}",
                "badgeTone": "crimson",
            },
            {
                "id": "bookKpis",
                "component": "KpiStrip",
                "items": [
                    {"label": "Locked Quote Total", "value": total_str, "delta": f"{disc_pct}% Off", "tone": "accent", "caption": f"{scope_units} units configured"},
                    {"label": "Estimated Freight", "value": f"{quote_data['totalShippingWeightLbs']:,.0f} lbs", "caption": f"{quote_data['totalCubicFeet']:,.1f} ft³ total volume"},
                    {"label": "SLA Turnaround", "value": "1 Business Day", "delta": "Guaranteed", "tone": "positive", "caption": "Includes CAD clearance check"},
                ],
            },
            {"id": "bookSplitRow", "component": "Row", "align": "stretch", "children": ["bookFormCard", "slaCard"]},
            {"id": "bookFormCard", "component": "Card", "child": "bookFormCol"},
            {"id": "bookFormCol", "component": "Column", "children": ["bookFormHdr", "compField", "nameField", "emailField", "dateField", "channelPicker", "submitBookBtn"]},
            {"id": "bookFormHdr", "component": "Text", "text": "### Project & Contact Details", "variant": "body"},
            {
                "id": "compField", "component": "TextField", "label": "Company", "placeholder": "e.g. Oakridge Senior Living Partners LLC",
                "value": {"@path": "/bookingForm/company"},
                "@checks": [{"condition": {"@call": "required", "args": {"value": {"@path": "/bookingForm/company"}}}, "message": "Company name is required."}],
            },
            {
                "id": "nameField", "component": "TextField", "label": "Contact Name", "placeholder": "Full name",
                "value": {"@path": "/bookingForm/contactName"},
                "@checks": [{"condition": {"@call": "required", "args": {"value": {"@path": "/bookingForm/contactName"}}}, "message": "Contact name is required."}],
            },
            {
                "id": "emailField", "component": "TextField", "label": "Email", "placeholder": "buyer@company.com",
                "value": {"@path": "/bookingForm/email"},
                "@checks": [
                    {"condition": {"@call": "required", "args": {"value": {"@path": "/bookingForm/email"}}}, "message": "Work email is required."},
                    {"condition": {"@call": "email", "args": {"value": {"@path": "/bookingForm/email"}}}, "message": "Enter a valid email address."},
                ],
            },
            {"id": "dateField", "component": "DateTimeInput", "label": "Preferred Date", "enableDate": True, "enableTime": False, "value": {"@path": "/bookingForm/preferredDate"}},
            {
                "id": "channelPicker", "component": "ChoicePicker", "label": "Consultation Channel",
                "variant": "mutuallyExclusive", "displayStyle": "chips", "value": {"@path": "/bookingForm/channel"},
                "options": [
                    {"label": "On-Site", "value": "onsite"},
                    {"label": "Video", "value": "virtual"},
                    {"label": "Showroom", "value": "showroom"},
                ],
            },
            {
                "id": "submitBookBtn", "component": "Button", "variant": "primary", "child": "submitBookTxt",
                "action": {
                    "event": {
                        "name": "submit_booking",
                        "context": {
                            "sku": {"@path": "/selectedProduct/sku"},
                            "company": {"@path": "/bookingForm/company"},
                            "contactName": {"@path": "/bookingForm/contactName"},
                            "email": {"@path": "/bookingForm/email"},
                            "preferredDate": {"@path": "/bookingForm/preferredDate"},
                            "channel": {"@path": "/bookingForm/channel"},
                        },
                    }
                },
            },
            {"id": "submitBookTxt", "component": "Text", "text": "Confirm Consultation", "variant": "body"},
            {
                "id": "slaCard",
                "component": "SpecTable",
                "title": "LG Pro B2B Engineering SLA",
                "badge": "30-Day Quote Lock",
                "badgeTone": "indigo",
                "rows": [
                    {"label": "Clearance Audit", "value": "Verified 90° door-swing & alcove cut-out checklist"},
                    {"label": "Logistics Staging", "value": "Commercial dock & white-glove floor delivery plan"},
                    {"label": "Pricing Lock", "value": f"30-day locked USD total ({total_str})"},
                    {"label": "2026 Rebate Claim", "value": "Auto-registered LG ThinQ Extended Warranty packet"},
                ],
            },
        ]

    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": data_model}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_compare_surface(products: list[dict[str, Any]], surface_id: str = DEFAULT_SURFACE_ID) -> list[dict[str, Any]]:
    """Build custom-catalog side-by-side ComparisonMatrix surface."""
    top = products[:3]
    if not top:
        return build_discovery_surface(products, {}, None, surface_id)

    energies = [_pos_float(p.get("energy_kwh_yr")) for p in top]
    valid_energies = [(idx, e) for idx, e in enumerate(energies) if e is not None]
    best_energy_idx = min(valid_energies, key=lambda pair: pair[1])[0] if valid_energies else None
    door_widths = [_pos_float(p.get("door_open_width_in")) for p in top]
    valid_doors = [(idx, dw) for idx, dw in enumerate(door_widths) if dw is not None]
    best_door_idx = min(valid_doors, key=lambda pair: pair[1])[0] if valid_doors else None

    models = [
        {
            "sku": p["sku"],
            "name": p["name"],
            "imageUrl": _product_image_url(p),
            "priceLabel": f"${_effective_price(p):,.0f} List",
            "streetLowLabel": _street_low_label(p),
            "primaryAction": {"label": "Configure Quote", "actionName": "select_product", "context": {"sku": p["sku"]}},
        }
        for p in top
    ]

    width_door_vals: list[str] = []
    for p in top:
        w_val = _pos_float(p.get("width_in"))
        dw_val = _pos_float(p.get("door_open_width_in"))
        if w_val is not None and dw_val is not None:
            width_door_vals.append(f"{w_val:g}\" W · {dw_val:g}\" Door")
        elif w_val is not None:
            width_door_vals.append(f"{w_val:g}\" W")
        elif dw_val is not None:
            width_door_vals.append(f"{dw_val:g}\" Door (90°)")
        else:
            width_door_vals.append("Verify Spec PDF")

    energy_vals = [f"{int(round(e))} kWh/yr" if e is not None else "Not listed" for e in energies]

    cert_vals: list[str] = []
    for p in top:
        seen_certs: list[str] = []
        for c in (p.get("certifications") or []):
            if isinstance(c, dict):
                cname = _clean_str(c.get("name") or c.get("certification") or c.get("label"))
            else:
                cname = _clean_str(c)
            if cname and cname not in seen_certs:
                seen_certs.append(cname)
        cert_vals.append(" · ".join(seen_certs) if seen_certs else "Standard Commercial")

    width_row: dict[str, Any] = {
        "label": "Width & 90° Door Swing",
        "values": width_door_vals,
    }
    if best_door_idx is not None:
        width_row["highlightIndex"] = best_door_idx

    energy_row: dict[str, Any] = {
        "label": "Annual Energy Draw",
        "values": energy_vals,
    }
    if best_energy_idx is not None:
        energy_row["highlightIndex"] = best_energy_idx

    rows = [
        width_row,
        {
            "label": "Installation Clearance",
            "values": [_clean_str(p.get("clearance_text")) or "Standard" for p in top],
        },
        energy_row,
        {
            "label": "Certifications",
            "values": cert_vals,
        },
        {
            "label": "2026 ThinQ Rebate",
            "values": [((p.get("rebates") or [{}])[0].get("name") or "Eligible Promotion") if (p.get("rebates") or []) else "Standard Tier" for p in top],
        },
    ]

    components: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["cmpHdr", "cmpMatrix", "cmpBackBtn"]},
        {
            "id": "cmpHdr",
            "component": "SectionHeader",
            "eyebrow": "SIDE-BY-SIDE COMMERCIAL MATRIX",
            "title": "Commercial Model Comparison Matrix",
            "subtitle": f"Comparing alcove fit, 90° door clearance, annual energy draw, and 2026 ThinQ rebate across {len(top)} LG models.",
            "badge": f"{len(top)} Models",
            "badgeTone": "indigo",
        },
        {
            "id": "cmpMatrix",
            "component": "ComparisonMatrix",
            "title": "Technical & Financial Benchmark",
            "models": models,
            "rows": rows,
        },
        {"id": "cmpBackBtn", "component": "Button", "variant": "borderless", "child": "cmpBackTxt", "action": {"event": {"name": "reset_workspace", "context": {}}}},
        {"id": "cmpBackTxt", "component": "Text", "text": "Back to Discovery", "variant": "caption"},
    ]
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": {"stage": "compare"}}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def _build_active_slot_badges(slots: dict[str, Any]) -> list[dict[str, Any]]:
    badges: list[dict[str, Any]] = []
    if slots.get("categories"):
        badges.append({"text": " · ".join(slots["categories"]), "tone": "indigo"})
    if slots.get("width_in"):
        badges.append({"text": f"{int(round(float(slots['width_in'])))} in. Width", "tone": "indigo"})
    if slots.get("max_price_usd"):
        badges.append({"text": f"<= ${float(slots['max_price_usd']):,.0f} USD", "tone": "emerald"})
    if slots.get("ada_compliant"):
        badges.append({"text": "ADA Compliant", "tone": "emerald"})
    if slots.get("energy_star"):
        badges.append({"text": "ENERGY STAR", "tone": "emerald"})
    if slots.get("built_in"):
        badges.append({"text": "Built-In / Flush", "tone": "indigo"})
    if slots.get("max_noise_dba"):
        badges.append({"text": f"<= {int(round(float(slots['max_noise_dba'])))} dBA", "tone": "emerald"})
    if slots.get("fuel_type"):
        badges.append({"text": str(slots["fuel_type"]).title(), "tone": "indigo"})
    if slots.get("venting_type"):
        badges.append({"text": str(slots["venting_type"]).title(), "tone": "indigo"})
    if slots.get("competitor_brand"):
        badges.append({"text": f"Crosswalk: {slots['competitor_brand']}", "tone": "crimson"})
    if slots.get("units") and int(slots["units"]) != 10:
        badges.append({"text": f"{int(slots['units'])} Units", "tone": "crimson"})
    return badges


def _build_dynamic_narrow_tiles(
    facets: dict[str, Any],
    slots: dict[str, Any],
    next_axis: str = "CATEGORY",
) -> list[dict[str, Any]]:
    """Build strictly non-zero SQLite-backed narrowing tiles prioritized by Decision-1 next_axis."""
    tiles: list[dict[str, Any]] = []
    cats = slots.get("categories") or []
    by_cat = facets.get("by_category") or {}

    if not cats:
        ordered_cats = [
            ("Washers & Dryers", "Laundry & Heat Pump", "Compare 24\" compact, 27\" WashTower, and ventless heat pump dryers."),
            ("Cooking", "All-Electric & Gas", "Induction cooktops/ranges, Dual Fuel, wall ovens, and hoods."),
            ("Refrigeration", "Alcove & Counter-Depth", "36\" zero-clearance French door, Side-by-Side, and 24\" studio models."),
            ("Dishwashers", "Quiet & ADA", "Ultra-quiet <=42 dBA TrueSteam and ADA low-height dishwashers."),
        ]
        for cat_name, badge_lbl, desc in ordered_cats:
            cnt = int(by_cat.get(cat_name, 0))
            if cnt > 0:
                tiles.append({
                    "title": f"{cat_name} ({cnt} Verified)",
                    "badge": badge_lbl,
                    "description": desc,
                    "prompt": f"Show ENERGY STAR {cat_name} LG models",
                })
        return tiles[:6]

    candidates_by_axis: list[tuple[str, dict[str, Any]]] = []
    if facets.get("quiet_42_count", 0) > 0 and not slots.get("max_noise_dba") and "Dishwashers" in cats:
        candidates_by_axis.append(("ADA_AND_NOISE", {
            "title": f"Ultra-Quiet <=42 dBA ({facets['quiet_42_count']})",
            "badge": "Acoustics",
            "description": "Filter verified 39-42 dBA TrueSteam dishwashers for open-plan suites.",
            "prompt": "Narrow to ultra-quiet dishwashers under 42 dBA",
        }))
    if facets.get("ada_count", 0) > 0 and not slots.get("ada_compliant"):
        candidates_by_axis.append(("ADA_AND_NOISE", {
            "title": f"ADA Compliant ({facets['ada_count']})",
            "badge": "Accessibility",
            "description": "Filter verified ADA-compliant commercial models in this line.",
            "prompt": "Narrow to ADA compliant models",
        }))
    if facets.get("ventless_count", 0) > 0 and not slots.get("venting_type"):
        candidates_by_axis.append(("FUEL_OR_VENTING", {
            "title": f"Ventless Heat Pump ({facets['ventless_count']})",
            "badge": "No Ducts",
            "description": "Zero exterior exhaust ducting required for urban retrofits.",
            "prompt": "Narrow to ventless heat pump laundry models",
        }))
    if facets.get("induction_count", 0) > 0 and not slots.get("fuel_type"):
        candidates_by_axis.append(("FUEL_OR_VENTING", {
            "title": f"All-Electric Induction ({facets['induction_count']})",
            "badge": "Decarbonization",
            "description": "Rapid induction cooking for all-electric municipal codes.",
            "prompt": "Narrow to 30-inch induction cooking models",
        }))
    if facets.get("built_in_count", 0) > 0 and not slots.get("built_in"):
        candidates_by_axis.append(("WIDTH_CLEARANCE", {
            "title": f"Built-In / Counter-Depth ({facets['built_in_count']})",
            "badge": "Alcove Fit",
            "description": "Flush-fit cabinet and zero-clearance hinge models.",
            "prompt": "Narrow to built-in counter-depth models",
        }))
    if facets.get("compact_24_count", 0) > 0 and not slots.get("width_in"):
        candidates_by_axis.append(("WIDTH_CLEARANCE", {
            "title": f"24-Inch Compact Fit ({facets['compact_24_count']})",
            "badge": "24\" Width",
            "description": "Micro-unit and studio closet footprints.",
            "prompt": "Narrow to 24-inch compact width",
        }))
    if facets.get("under_1500_count", 0) > 0 and (not slots.get("max_price_usd") or float(slots["max_price_usd"]) > 1500):
        candidates_by_axis.append(("BUDGET_AND_VOLUME", {
            "title": f"Under $1,500 USD ({facets['under_1500_count']})",
            "badge": "Value Tier",
            "description": "Budget-optimized active SKUs under $1,500 list.",
            "prompt": "Narrow to models under $1,500",
        }))

    # Prioritize tiles matching Decision-1's next_narrowing_axis
    prioritized = [t for ax, t in candidates_by_axis if ax == next_axis]
    remainder = [t for ax, t in candidates_by_axis if ax != next_axis]
    tiles.extend(prioritized)
    tiles.extend(remainder)

    if next_axis == "COMPETITOR_CROSSWALK" or not tiles:
        compare_tile = {
            "title": "Compare Top Matches Side-by-Side",
            "badge": "Matrix",
            "description": "Open technical, clearance, and kWh/yr comparison matrix.",
            "actionName": "compare_models",
        }
        if next_axis == "COMPETITOR_CROSSWALK":
            tiles.insert(0, compare_tile)
        else:
            tiles.append(compare_tile)
    return tiles[:6]


def build_clarification_surface(
    active_slots: dict[str, Any],
    facets: dict[str, Any],
    clarifying_question: str,
    next_axis: str = "CATEGORY",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build Guided B2B Project Scoping surface for ambiguous/broad natural-language prompts."""
    by_cat = facets.get("by_category") or {}
    total_cat = int(facets.get("total_catalog") or 0)
    badges = _build_active_slot_badges(active_slots)
    tiles = _build_dynamic_narrow_tiles(facets, active_slots, next_axis=next_axis)

    data_model = {
        "stage": "clarify",
        "filters": {
            "categories": active_slots.get("categories") or [],
            "maxBudget": float(active_slots.get("max_price_usd") or 3500),
            "energyStarOnly": bool(active_slots.get("energy_star")),
            "adaOnly": bool(active_slots.get("ada_compliant")),
        },
    }

    root_children = ["clarHdr"]
    components: list[dict[str, Any]] = [
        {
            "id": "clarHdr",
            "component": "SectionHeader",
            "eyebrow": "GUIDED B2B PROJECT SCOPING",
            "title": "Narrow Your Commercial Appliance Specification",
            "subtitle": clarifying_question or "Select an appliance category, installation constraint, or budget ceiling below based on verified catalog inventory.",
            "badge": f"{total_cat} Verified Active SKUs",
            "badgeTone": "indigo",
        },
    ]

    if badges:
        root_children.append("clarBadges")
        components.append({"id": "clarBadges", "component": "BadgeGroup", "items": badges})

    root_children.extend(["clarKpis", "clarFilterCard", "clarPrompts"])
    components.extend([
        {
            "id": "clarKpis",
            "component": "KpiStrip",
            "items": [
                {"label": "Cooking", "value": f"{by_cat.get('Cooking', 0)} Active", "caption": "Induction · Gas · Dual Fuel · Hoods"},
                {"label": "Washers & Dryers", "value": f"{by_cat.get('Washers & Dryers', 0)} Active", "caption": f"Ventless {facets.get('ventless_count', 0)} · 24\" {facets.get('compact_24_count', 0)}"},
                {"label": "Refrigeration", "value": f"{by_cat.get('Refrigeration', 0)} Active", "caption": "36\" Counter-Depth · ADA · Zero-Clearance"},
                {"label": "Dishwashers", "value": f"{by_cat.get('Dishwashers', 0)} Active", "caption": "39-42 dBA Quiet · ADA Compliant"},
            ],
        },
        {"id": "clarFilterCard", "component": "Card", "child": "clarFilterCol"},
        {"id": "clarFilterCol", "component": "Column", "children": ["clarCatPicker", "clarControlsRow"]},
        {
            "id": "clarCatPicker",
            "component": "ChoicePicker",
            "label": "Select Target Categories",
            "variant": "multipleSelection",
            "displayStyle": "chips",
            "value": {"@path": "/filters/categories"},
            "options": [{"label": c, "value": c} for c in ALLOWED_CATEGORIES],
        },
        {"id": "clarControlsRow", "component": "Row", "align": "center", "children": ["clarBudgetSlider", "clarEnergyCheck", "clarAdaCheck", "clarApplyBtn"]},
        {"id": "clarBudgetSlider", "component": "Slider", "label": "Max Unit Price (USD): ", "min": 600, "max": 5000, "steps": 22, "value": {"@path": "/filters/maxBudget"}},
        {"id": "clarEnergyCheck", "component": "CheckBox", "label": "ENERGY STAR", "value": {"@path": "/filters/energyStarOnly"}},
        {"id": "clarAdaCheck", "component": "CheckBox", "label": "ADA Compliant", "value": {"@path": "/filters/adaOnly"}},
        {
            "id": "clarApplyBtn",
            "component": "Button",
            "variant": "primary",
            "child": "clarApplyTxt",
            "action": {
                "event": {
                    "name": "apply_filters",
                    "context": {
                        "categories": {"@path": "/filters/categories"},
                        "maxBudget": {"@path": "/filters/maxBudget"},
                        "energyStarOnly": {"@path": "/filters/energyStarOnly"},
                        "adaOnly": {"@path": "/filters/adaOnly"},
                    },
                }
            },
        },
        {"id": "clarApplyTxt", "component": "Text", "text": "Apply Scope", "variant": "body"},
        {
            "id": "clarPrompts",
            "component": "InteractivePromptGrid",
            "title": "Recommended B2B Narrowing Paths (Live Verified Counts)",
            "subtitle": "Click any path or type follow-up constraints in chat",
            "items": tiles,
        },
    ])
    components.insert(0, {"id": "root", "component": "Column", "children": root_children})
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": data_model}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_narrow_preview_surface(
    products: list[dict[str, Any]],
    active_slots: dict[str, Any],
    facets: dict[str, Any],
    clarifying_question: str = "",
    competitor: dict[str, Any] | None = None,
    exact_count: int = 0,
    next_axis: str = "CATEGORY",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build Mixed-Initiative Guided Narrowing surface: active slot badges + top previews + non-zero facet chips."""
    top = products[:3]
    badges = _build_active_slot_badges(active_slots)
    tiles = _build_dynamic_narrow_tiles(facets, active_slots, next_axis=next_axis)
    match_label = f"{exact_count or len(top)} Matches · Narrow Further"

    root_children = ["nrwHdr"]
    components: list[dict[str, Any]] = [
        {
            "id": "nrwHdr",
            "component": "SectionHeader",
            "eyebrow": f"COMPETITOR CROSSWALK · {competitor.get('brand_name', '').upper()}" if competitor else "GUIDED NARROWING · MIXED INITIATIVE",
            "title": f"Previewing Top {len(top)} LG Matches ({exact_count or facets.get('total_active', len(top))} Verified in Scope)",
            "subtitle": clarifying_question or "Review the leading matches below and click a live facet path to narrow further without re-typing.",
            "badge": match_label,
            "badgeTone": "emerald",
        },
    ]

    if badges:
        root_children.append("nrwBadges")
        components.append({"id": "nrwBadges", "component": "BadgeGroup", "items": badges})

    for idx, p in enumerate(top):
        cid = f"nrwCard{idx}"
        root_children.append(cid)
        components.append(_build_product_card_component(p, cid))

    if tiles:
        root_children.append("nrwNext")
        components.append({
            "id": "nrwNext",
            "component": "InteractivePromptGrid",
            "title": "Narrow Further by Verified Specs",
            "subtitle": "All counts reflect verified commercial catalog availability",
            "items": tiles,
        })

    components.insert(0, {"id": "root", "component": "Column", "children": root_children})
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": {
                    "stage": "narrow",
                    "products": [{"sku": p["sku"], "name": p["name"]} for p in top],
                    "competitor": competitor or {},
                },
            },
        },
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_tradeoff_surface(
    products: list[dict[str, Any]],
    active_slots: dict[str, Any],
    relaxed_fields: list[str],
    facets: dict[str, Any],
    category_pool: list[dict[str, Any]] | None = None,
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build transparent Spec Conflict & Trade-Off Advisor surface when strict intersection is 0."""
    top = products[:3]
    badges = _build_active_slot_badges(active_slots)
    conflict_text = ", ".join(relaxed_fields) if relaxed_fields else "Combined filters"
    min_price = min((_effective_price(p) for p in top), default=0)

    rows = [
        {"label": "Exact Intersection Count", "value": "0 verified models", "highlight": True, "tone": "accent"},
        {"label": "Conflicting Constraint(s)", "value": conflict_text},
        {"label": "Closest Verified Starting Price", "value": f"${min_price:,.0f} USD List" if min_price else "Commercial Direct", "tone": "positive", "mono": True},
        {"label": "ADA Models in Category", "value": f"{facets.get('ada_count', 0)} verified SKU(s)"},
    ]

    tradeoff_tiles: list[dict[str, Any]] = []
    cats = active_slots.get("categories") or ["Appliances"]
    cat_label = cats[0]
    if active_slots.get("max_price_usd"):
        tradeoff_tiles.append({
            "title": f"Raise Budget Ceiling (${int(min_price or 1600):,}+)",
            "badge": "Keep Specs",
            "description": f"Keep strict {cat_label} compliance specs and adjust unit budget.",
            "prompt": f"Show {cat_label} LG models under ${int(max(min_price + 200, 1800))}",
        })
    if active_slots.get("ada_compliant") or active_slots.get("max_noise_dba"):
        tradeoff_tiles.append({
            "title": "Prioritize ADA Compliance Only",
            "badge": "ADA Focus",
            "description": "Keep ADA reach/height compliance and relax acoustic/price limits.",
            "prompt": f"Show ADA compliant {cat_label} LG models",
        })
        if facets.get("quiet_42_count", 0) > 0:
            tradeoff_tiles.append({
                "title": f"Prioritize Ultra-Quiet <=42 dBA ({facets['quiet_42_count']})",
                "badge": "Quiet Focus",
                "description": "Keep <=42 dBA acoustic rating and relax ADA requirement.",
                "prompt": f"Show ultra-quiet {cat_label} LG models under 42 dBA",
            })
    if not tradeoff_tiles:
        tradeoff_tiles.append({
            "title": f"Browse All Active {cat_label}",
            "badge": "Reset Filters",
            "description": "View all verified active models in this category.",
            "prompt": f"Show ENERGY STAR {cat_label} LG models",
        })

    root_children = ["trdHdr"]
    components: list[dict[str, Any]] = [
        {
            "id": "trdHdr",
            "component": "SectionHeader",
            "eyebrow": "SPEC CONFLICT & TRADE-OFF ADVISOR",
            "title": "0 Exact Matches — Review Closest Verified Alternatives",
            "subtitle": f"No single SKU satisfies all constraints simultaneously ({conflict_text}). Compare the closest verified models or explore the Pareto map below.",
            "badge": "0 Exact · Trade-Off",
            "badgeTone": "crimson",
        },
    ]
    if badges:
        root_children.append("trdBadges")
        components.append({"id": "trdBadges", "component": "BadgeGroup", "items": badges})

    pareto_pool = category_pool if category_pool and len(category_pool) >= 2 else products
    pareto_comp = _build_pareto_explorer_component(
        cat_label if cat_label in ALLOWED_CATEGORIES else (top[0].get("category") if top else "Dishwashers"),
        pareto_pool,
        active_slots,
        comp_id="trdPareto",
    )
    if pareto_comp is not None:
        root_children.append("trdPareto")
        components.append(pareto_comp)

    root_children.append("trdTable")
    components.append({
        "id": "trdTable",
        "component": "SpecTable",
        "title": "Constraint Conflict Diagnostic",
        "badge": "Zero-Hallucination Check",
        "badgeTone": "crimson",
        "rows": rows,
    })

    for idx, p in enumerate(top):
        cid = f"trdCard{idx}"
        root_children.append(cid)
        components.append(_build_product_card_component(p, cid))

    root_children.append("trdTiles")
    components.append({
        "id": "trdTiles",
        "component": "InteractivePromptGrid",
        "title": "Choose Your Priority Trade-Off",
        "items": tradeoff_tiles[:4],
    })
    components.insert(0, {"id": "root", "component": "Column", "children": root_children})
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": {"stage": "tradeoff", "products": [{"sku": p["sku"], "name": p["name"]} for p in top]}}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_out_of_scope_surface(
    user_message: str,
    facets: dict[str, Any],
    counts: dict[str, Any] | None = None,
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build honest Catalog Scope recovery surface when buyer asks for unsupported product lines (TV, HVAC, etc.)."""
    by_cat = facets.get("by_category") or {}
    total_cat = int(facets.get("total_catalog") or (counts or {}).get("lg_active") or 0)
    comp_total = int((counts or {}).get("competitor_refs") or 0)
    comp_brands = int((counts or {}).get("competitor_brands") or 0)
    comp_caption = (
        "GE · Bosch · Whirlpool · Thermador · Sub-Zero · Miele · Wolf"
        if comp_brands > 7
        else "GE · Samsung · Bosch · Whirlpool · KitchenAid"
    )
    components = [
        {"id": "root", "component": "Column", "children": ["oosHdr", "oosKpis", "oosTiles"]},
        {
            "id": "oosHdr",
            "component": "SectionHeader",
            "eyebrow": "CATALOG SCOPE GUIDE",
            "title": "Supported LG North America Commercial Kitchen & Laundry Lines",
            "subtitle": f"Your request (\"{user_message[:90]}\") falls outside this studio's verified appliance database. Start immediately within our 4 supported commercial categories below.",
            "badge": "4 Appliance Lines",
            "badgeTone": "indigo",
        },
        {
            "id": "oosKpis",
            "component": "KpiStrip",
            "items": [
                {"label": "Verified Active LG", "value": f"{total_cat}", "delta": "4 Categories", "tone": "positive", "caption": "Cooking · Laundry · Fridge · Dish"},
                {
                    "label": "Competitor Crosswalk",
                    "value": f"{comp_total} SKUs" if comp_total > 0 else "Verified Refs",
                    "delta": f"{comp_brands} Brands" if comp_brands > 0 else "Multi-Brand",
                    "caption": comp_caption,
                },
                {"label": "Not Covered Here", "value": "TV / HVAC", "caption": "Displays, PTAC/VRF, small countertop excluded"},
            ],
        },
        {
            "id": "oosTiles",
            "component": "InteractivePromptGrid",
            "title": "Explore Supported Commercial Appliance Workflows",
            "items": [
                {
                    "title": f"Commercial Cooking ({by_cat.get('Cooking', 0)} Active)",
                    "badge": "Induction · Gas",
                    "description": "30\" induction ranges/cooktops, wall ovens, and ventilation hoods.",
                    "prompt": "Show 30-inch built-in ENERGY STAR LG induction cooktops and ranges under $2,500",
                },
                {
                    "title": f"Multi-Family Laundry ({by_cat.get('Washers & Dryers', 0)} Active)",
                    "badge": "Ventless · 24\"",
                    "description": "Ventless heat pump dryers, WashTower stacks, and 24\" compact units.",
                    "prompt": "Show ventless heat pump laundry models for historic apartment retrofits",
                },
                {
                    "title": f"Commercial Refrigeration ({by_cat.get('Refrigeration', 0)} Active)",
                    "badge": "Counter-Depth",
                    "description": "36\" zero-clearance French door, Side-by-Side, and ADA models.",
                    "prompt": "Show 36-inch counter-depth ENERGY STAR LG refrigerators under $3,600 for tight kitchen alcoves",
                },
                {
                    "title": f"Quiet & ADA Dishwashers ({by_cat.get('Dishwashers', 0)} Active)",
                    "badge": "39 dBA · ADA",
                    "description": "Ultra-quiet <=42 dBA TrueSteam and ADA low-height dishwashers.",
                    "prompt": "Find ultra-quiet ENERGY STAR LG dishwashers under 42 dBA",
                },
            ],
        },
    ]
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": {"stage": "out_of_scope"}}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_concierge_surface(
    facets: dict[str, Any],
    counts: dict[str, Any] | None = None,
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build live SQLite-backed Concierge landing surface (initial & Reset Workspace target)."""
    by_cat = facets.get("by_category") or (counts or {}).get("by_category") or {}
    total_lg = int((counts or {}).get("lg_products") or facets.get("total_catalog") or 0)
    total_active = int((counts or {}).get("lg_active") or facets.get("total_catalog") or total_lg)
    total_comp = int((counts or {}).get("competitor_refs") or 0)
    comp_brands = int((counts or {}).get("competitor_brands") or 0)
    comp_caption = (
        "GE · Bosch · Whirlpool · Thermador · Sub-Zero · Miele · Wolf"
        if comp_brands > 7
        else "GE · Samsung · Bosch · Whirlpool · KitchenAid"
    )
    ventless_cnt = int(facets.get("ventless_count") or (counts or {}).get("ventless_count") or 0)
    ind_cnt = int(facets.get("induction_count") or (counts or {}).get("induction_count") or 0)
    quiet_cnt = int(facets.get("quiet_42_count") or (counts or {}).get("quiet_42_count") or 0)

    components: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["concHdr", "concKpi", "concPrompts"]},
        {
            "id": "concHdr",
            "component": "SectionHeader",
            "eyebrow": "LG North America Commercial Desk",
            "title": "Adaptive B2B Product & Engineering Workspace",
            "subtitle": "Start with a broad project scenario, an installation constraint, a competitor brand, or any natural-language request — the workspace guides and narrows dynamically.",
            "badge": f"{total_lg} LG · {total_comp} Comp SKUs",
            "badgeTone": "indigo",
        },
        {
            "id": "concKpi",
            "component": "KpiStrip",
            "items": [
                {
                    "label": "Verified LG Catalog",
                    "value": f"{total_lg} SKUs",
                    "delta": f"{total_active} Active",
                    "tone": "neutral",
                    "caption": f"Cooking {by_cat.get('Cooking', 0)} · Laundry {by_cat.get('Washers & Dryers', 0)} · Fridge {by_cat.get('Refrigeration', 0)} · Dish {by_cat.get('Dishwashers', 0)}",
                },
                {
                    "label": "Competitor Crosswalk",
                    "value": f"{total_comp} SKUs",
                    "delta": f"{comp_brands} Brands" if comp_brands > 0 else "Multi-Brand",
                    "tone": "positive",
                    "caption": comp_caption,
                },
                {
                    "label": "MEP & Acoustic Specs",
                    "value": f"{ventless_cnt} Ventless",
                    "delta": f"{ind_cnt} Ind · {quiet_cnt} <=42dBA",
                    "tone": "accent",
                    "caption": "Derived dBA, fuel, venting & 2026 ThinQ rebate",
                },
                {
                    "label": "Volume + Suite Tier",
                    "value": "Up to 20%",
                    "delta": "18% Tier + 2% Suite",
                    "tone": "positive",
                    "caption": "Cross-category fleet BOM, freight & kWh/yr TCO",
                },
            ],
        },
        {
            "id": "concPrompts",
            "component": "InteractivePromptGrid",
            "title": "Explore B2B Package, Value-Engineering & Engineering Workflows",
            "subtitle": "Verified LG commercial specifications, clearances & USD pricing",
            "items": [
                {
                    "title": "90-Unit Multi-Family Suite BOM",
                    "badge": "Bundle BOM",
                    "description": "Configure Studio (24\"), 1BR All-Electric & ADA 4-piece unit mixes with live +2% suite discount.",
                    "prompt": "Build a full appliance suite BOM for a 90-unit project: 30 micro-studios, 45 1BR all-electric units, and 15 ADA units",
                },
                {
                    "title": "Multi-Brand RFP -> LG VE Package",
                    "badge": "RFP VE",
                    "description": "Value-engineer a mixed GE, Bosch, KitchenAid & Whirlpool spec schedule into one LG package.",
                    "prompt": "Value-engineer our 40-unit architect schedule: GE GNE27JYMFS, Bosch SHV9PCM3N, KitchenAid KFED500EBS, and Whirlpool WFW6605MC into one LG package",
                },
                {
                    "title": "Dishwasher Price vs dBA Pareto Map",
                    "badge": "Pareto Map",
                    "description": "Explore every LG dishwasher on a 2D Pareto frontier for unit cost, dBA noise, and ADA reach.",
                    "prompt": "Plot all LG dishwashers by price vs noise level (dBA) to find the Pareto sweet spot under $1,200",
                },
                {
                    "title": "4-Piece Kitchen Elevation & Finishes",
                    "badge": "Elevation",
                    "description": "Preview proportional front elevation with 36\" counter datum and 1-click finish harmonization.",
                    "prompt": "Show a 4-piece kitchen visual elevation of a 36-inch counter-depth fridge, 30-inch induction range, and 39 dBA dishwasher with matching Black Stainless finishes",
                },
                {
                    "title": "Historic Retrofit: No Dryer Ducts",
                    "badge": "Ventless · MEP",
                    "description": "Translate no-duct building constraints into verified Heat Pump & Ventless laundry units.",
                    "prompt": "Historic apartment retrofit with no exterior dryer ducts under $2,500",
                },
                {
                    "title": '36" Counter-Depth & Alcove Fit',
                    "badge": "Clearances",
                    "description": 'Filter 36-inch counter-depth ENERGY STAR refrigerators under $3,600 with 90° door swing specs.',
                    "prompt": "Show 36-inch counter-depth ENERGY STAR LG refrigerators under $3,600 for tight kitchen alcoves",
                },
            ],
        },
    ]
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": {"stage": "concierge"}}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def _pick_slot_product_and_alts(
    repo: CatalogRepository,
    category: str,
    ada_only: bool = False,
    compact_24: bool = False,
    finish_family: str = "",
    preferred_sku: str = "",
) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """Select verified primary LG SKU and up to 4 verified alternatives for one BOM slot."""
    criteria: dict[str, Any] = {"categories": [category]}
    if ada_only:
        criteria["ada_compliant"] = True
    if compact_24:
        criteria["width_in"] = 24.0
    elif category == "Cooking":
        criteria["fuel_type"] = "induction"
        criteria["width_in"] = 30.0
    elif category == "Washers & Dryers" and not ada_only:
        criteria["venting_type"] = "ventless"
    elif category == "Refrigeration" and not ada_only:
        criteria["width_in"] = 36.0

    cands, _ = repo.search_lg_products(criteria, limit=10)
    if not cands:
        cands, _ = repo.search_lg_products({"categories": [category]}, limit=10)
    if not cands:
        return None, []

    chosen = cands[0]
    if preferred_sku:
        pref = repo.get_lg_by_sku(preferred_sku, sqlite_only=True)
        if pref is not None and pref.get("category") == category:
            chosen = pref
    elif finish_family:
        for c in cands:
            if normalize_finish_family(c.get("color")) == finish_family:
                chosen = c
                break

    alts = [chosen] + [c for c in cands if c["sku"] != chosen["sku"]][:3]
    return chosen, alts


def build_default_typologies(
    repo: CatalogRepository,
    criteria: dict[str, Any] | None = None,
    unit_mix_spec: list[dict[str, Any]] | None = None,
    seed_products: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build grounded multi-typology building BOM state from verified SQLite catalog."""
    crit = criteria or {}
    finish_family = str(crit.get("finish_family") or "stainless")
    specs = unit_mix_spec or _extract_unit_mix_spec("unit mix", default_units=int(crit.get("units") or 60))
    seed_by_cat: dict[str, dict[str, Any]] = {}
    for sp in (seed_products or []):
        cat = sp.get("category")
        if cat in ALLOWED_CATEGORIES and cat not in seed_by_cat:
            seed_by_cat[cat] = sp

    typologies: list[dict[str, Any]] = []
    for sp in specs:
        slots: list[dict[str, Any]] = []
        for cat in ALLOWED_CATEGORIES:
            pref_sku = seed_by_cat[cat]["sku"] if (cat in seed_by_cat and not sp.get("ada_only") and not sp.get("compact_24")) else ""
            chosen, alts = _pick_slot_product_and_alts(
                repo,
                cat,
                ada_only=bool(sp.get("ada_only")),
                compact_24=bool(sp.get("compact_24")),
                finish_family=finish_family,
                preferred_sku=pref_sku,
            )
            if chosen is not None:
                slots.append({
                    "category": cat,
                    "product": chosen,
                    "alternatives": alts,
                })
        typologies.append({
            "id": sp["id"],
            "label": sp["label"],
            "badge": sp.get("badge") or "",
            "units": int(sp.get("units") or 10),
            "ada_only": bool(sp.get("ada_only")),
            "compact_24": bool(sp.get("compact_24")),
            "slots": slots,
        })

    return {
        "typologies": typologies,
        "finishFamily": finish_family,
        "installPlan": "standard",
        "warrantyPlan": "standard_1yr",
        "includeSiteSurvey": False,
    }


def _build_unit_mix_component(
    suite_state: dict[str, Any],
    repo: CatalogRepository | None = None,
    comp_id: str = "unitMixMatrix",
) -> tuple[dict[str, Any], dict[str, Any], list[dict[str, Any]]]:
    """Assemble UnitMixSuiteMatrix component props, bundle quote summary, and unique LG products."""
    typologies = suite_state.get("typologies") or []
    install_plan = str(suite_state.get("installPlan") or "standard")
    warranty_plan = str(suite_state.get("warrantyPlan") or "standard_1yr")
    include_survey = bool(suite_state.get("includeSiteSurvey"))
    finish_family = str(suite_state.get("finishFamily") or "stainless")

    quote_sum = calculate_b2b_bundle_quote(
        typologies,
        install_plan=install_plan,
        warranty_plan=warranty_plan,
        include_site_survey=include_survey,
    )
    discount_rate = quote_sum["effectiveDiscountPct"] / 100.0
    summary_by_id = {ts["id"]: ts for ts in quote_sum["typologySummaries"]}

    ui_typologies: list[dict[str, Any]] = []
    unique_products: dict[str, dict[str, Any]] = {}
    for typ in typologies:
        tid = str(typ.get("id") or "suite")
        tsum = summary_by_id.get(tid) or {}
        ui_slots: list[dict[str, Any]] = []
        for sl in (typ.get("slots") or []):
            prod = sl.get("product")
            if not isinstance(prod, dict):
                continue
            unique_products[prod["sku"]] = prod
            lp = _effective_price(prod)
            net_p = round(lp * (1.0 - discount_rate), 2)
            alts = sl.get("alternatives") or [prod]
            alt_items = []
            for a in alts[:4]:
                if isinstance(a, dict) and a.get("sku"):
                    a_net = round(_effective_price(a) * (1.0 - discount_rate), 2)
                    alt_items.append({
                        "sku": a["sku"],
                        "label": a["sku"],
                        "deltaUsd": round(a_net - net_p, 0),
                    })
            badges: list[str] = []
            if prod.get("ada_compliant"):
                badges.append("ADA")
            if prod.get("venting_type"):
                badges.append(str(prod["venting_type"]).title())
            if isinstance(prod.get("noise_dba"), (int, float)) and float(prod["noise_dba"]) > 0:
                badges.append(f"{float(prod['noise_dba']):g} dBA")
            elif prod.get("fuel_type"):
                badges.append(str(prod["fuel_type"]).title())
            if prod.get("energy_star"):
                badges.append("ENERGY STAR")

            w_val = _pos_float(prod.get("width_in"))
            ui_slots.append({
                "category": sl.get("category") or prod.get("category") or "Appliance",
                "sku": prod["sku"],
                "name": prod.get("name") or prod["sku"],
                "imageUrl": _product_image_url(prod),
                "widthLabel": f'{w_val:g}" W' if w_val else "Std Width",
                "colorLabel": FINISH_FAMILIES.get(normalize_finish_family(prod.get("color")), {}).get("label", str(prod.get("color") or "Standard")[:18]),
                "unitListUsd": lp,
                "unitNetUsd": net_p,
                "badges": badges[:3],
                "alternatives": alt_items,
            })
        ui_typologies.append({
            "id": tid,
            "label": typ.get("label") or tid.upper(),
            "badge": typ.get("badge") or "",
            "units": int(typ.get("units") or 1),
            "perUnitNetUsd": tsum.get("perUnitNetUsd", 0.0),
            "subtotalNetUsd": tsum.get("subtotalNetUsd", 0.0),
            "slots": ui_slots,
        })

    trucks = quote_sum.get("estimatedTruckloads") or 0
    wt = quote_sum.get("totalShippingWeightLbs") or 0
    cu = quote_sum.get("totalCubicFeet") or 0
    freight_lbl = f"{wt:,.0f} lbs" if wt > 0 else "Commercial Freight"
    if cu > 0 and trucks > 0:
        freight_lbl = f"{trucks}× 53ft Truck · {wt:,.0f} lbs"

    energy_cost = quote_sum.get("annualEnergyCostUsd")
    energy_lbl = (
        f"Est. ${energy_cost:,.0f}/yr fleet energy"
        + (f" ({quote_sum['missingEnergyLines']} lines unrated)" if quote_sum.get("missingEnergyLines") else "")
        if energy_cost
        else "Annual energy ratings vary by SKU"
    )
    ret_sav = quote_sum.get("retailBenchmarkSavingsUsd")
    sav_lbl = f"Saves ${ret_sav:,.0f} vs retail street low" if isinstance(ret_sav, (int, float)) and ret_sav > 0 else "Includes install, warranty & 8.25% tax"

    finish_options = [
        {"value": k, "label": v["label"], "swatchHex": v["swatchHex"], "matchedCount": len(unique_products)}
        for k, v in FINISH_FAMILIES.items()
    ]

    comp = {
        "id": comp_id,
        "component": "UnitMixSuiteMatrix",
        "title": f"Multi-Typology Building Appliance BOM ({quote_sum['totalUnits']} Units · {quote_sum['totalAppliances']} Appliances)",
        "subtitle": f"Cross-category fleet tier ({quote_sum['baseTierPct']}%) + Full-Suite bundle bonus (+{quote_sum['suiteBonusPct']}%) applied automatically.",
        "badge": f"{quote_sum['effectiveDiscountPct']}% Bundle Discount",
        "finishFamily": finish_family,
        "finishOptions": finish_options,
        "typologies": ui_typologies,
        "summary": {
            "totalUnits": quote_sum["totalUnits"],
            "totalAppliances": quote_sum["totalAppliances"],
            "baseTierPct": quote_sum["baseTierPct"],
            "suiteBonusPct": quote_sum["suiteBonusPct"],
            "effectiveDiscountPct": quote_sum["effectiveDiscountPct"],
            "equipmentListUsd": quote_sum["equipmentListUsd"],
            "discountUsd": quote_sum["discountUsd"],
            "equipmentNetUsd": quote_sum["equipmentNetUsd"],
            "installPlan": install_plan,
            "warrantyPlan": warranty_plan,
            "includeSiteSurvey": include_survey,
            "taxUsd": quote_sum["taxUsd"],
            "totalUsd": quote_sum["totalUsd"],
            "freightLabel": freight_lbl,
            "energyLabel": energy_lbl,
            "retailSavingsLabel": sav_lbl,
            "rebateLabel": "Eligible for 2026 LG Appliances ThinQ Extended Warranty across all qualifying SKUs.",
        },
        "actions": [
            {"label": "Preview Kitchen Elevation", "variant": "default", "actionName": "open_suite_elevation", "context": {}},
            {"label": "Schedule Package Consultation", "variant": "primary", "actionName": "open_bundle_booking", "context": {}},
        ],
    }
    return comp, quote_sum, list(unique_products.values())


def build_unit_mix_surface(
    suite_state: dict[str, Any],
    repo: CatalogRepository | None = None,
    commentary: dict[str, Any] | None = None,
    streaming_commentary: bool = False,
    fallback_note: str = "",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build complete A2UI v1.0 surface for UnitMixSuiteMatrix."""
    comp, quote_sum, unique_prods = _build_unit_mix_component(suite_state, repo=repo)
    patch = commentary if isinstance(commentary, dict) else {}
    hdr = {
        "id": "hdr",
        "component": "SectionHeader",
        "eyebrow": _clean_str(patch.get("eyebrow"))[:90] or "LG NORTH AMERICA B2B · BUILDING SUITE BOM",
        "title": _clean_str(patch.get("title"))[:120] or f"Unit-Mix Appliance Package ({quote_sum['totalUnits']} Units · {quote_sum['totalAppliances']} Appliances)",
        "subtitle": _clean_str(patch.get("subtitle"))[:200] or (
            f"Combined {quote_sum['effectiveDiscountPct']}% B2B tier & full-suite incentive · Locked total ${quote_sum['totalUsd']:,.2f} USD."
            + (f" {fallback_note.strip()}" if fallback_note.strip() else "")
        ),
        "badge": "Streaming Brief..." if streaming_commentary else f"{quote_sum['effectiveDiscountPct']}% Suite Tier",
        "badgeTone": "indigo" if streaming_commentary else "emerald",
    }
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": {
                    "stage": "discover",
                    "suite": comp["summary"],
                    "products": [{"sku": p["sku"], "name": p["name"]} for p in unique_prods],
                },
            },
        },
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": [
                    {"id": "root", "component": "Column", "children": ["hdr", "unitMixMatrix"]},
                    hdr,
                    comp,
                ],
            },
        },
    ]


def resolve_rfp_lines(
    targets: list[dict[str, Any]],
    units: int,
    repo: CatalogRepository,
    ttl_seconds: int = 0,
    brand_tiers: list[str] | None = None,
) -> dict[str, Any]:
    """Match 2+ competitor SKUs or brands from an architect RFP schedule to LG equivalents + VE deltas."""
    qty = max(1, min(500, int(units or 10)))
    resolved_rows: list[dict[str, Any]] = []
    used_cats: set[str] = set()
    req_premium_tiers = [
        str(t).strip().upper()
        for t in (brand_tiers or [])
        if str(t).strip().upper() in ("STUDIO", "SIGNATURE")
    ]

    for idx, tgt in enumerate(targets[:6]):
        comp_obj: dict[str, Any] | None = None
        if tgt.get("kind") == "sku" and tgt.get("sku"):
            comp_obj = repo.get_competitor_ref(tgt["sku"], ttl_seconds=ttl_seconds)
            if comp_obj is None:
                comp_obj = {
                    "sku": tgt["sku"],
                    "brand_name": tgt.get("brand") or "Competitor",
                    "name": f"Referenced Competitor Model {tgt['sku']}",
                    "category": tgt.get("category") or ALLOWED_CATEGORIES[idx % len(ALLOWED_CATEGORIES)],
                    "msrp_usd": None,
                    "width_in": None,
                }
        elif tgt.get("brand"):
            brand_hits = repo.get_competitor_by_brand(
                tgt["brand"],
                category=tgt.get("category") or None,
                limit=8,
                ttl_seconds=ttl_seconds,
            )
            if brand_hits:
                comp_obj = next((b for b in brand_hits if b.get("category") not in used_cats), brand_hits[0])
            else:
                comp_obj = {
                    "sku": f"{tgt['brand'].upper()[:6]}-REF",
                    "brand_name": tgt["brand"],
                    "name": f"{tgt['brand']} {tgt.get('category') or 'Commercial Appliance'} Benchmark",
                    "category": tgt.get("category") or ALLOWED_CATEGORIES[idx % len(ALLOWED_CATEGORIES)],
                    "msrp_usd": None,
                    "width_in": None,
                }
        if comp_obj is None:
            continue

        cat = comp_obj.get("category") if comp_obj.get("category") in ALLOWED_CATEGORIES else ALLOWED_CATEGORIES[idx % len(ALLOWED_CATEGORIES)]
        used_cats.add(cat)
        w_in = _pos_float(comp_obj.get("width_in"))
        comp_brand = _clean_str(comp_obj.get("brand_name") or tgt.get("brand"))
        is_lux_row = comp_brand in _LUXURY_COMPETITOR_BRANDS or bool(req_premium_tiers)

        lg_cands: list[dict[str, Any]] = []
        if is_lux_row:
            pref_tiers = req_premium_tiers or ["STUDIO", "SIGNATURE"]
            lg_cands, _ = repo.search_lg_products(
                {"categories": [cat], "width_in": w_in, "brand_tiers": pref_tiers},
                limit=5,
            )
            if not lg_cands:
                lg_cands, _ = repo.search_lg_products(
                    {"categories": [cat], "brand_tiers": pref_tiers},
                    limit=5,
                )
        if not lg_cands:
            lg_cands, _ = repo.search_lg_products({"categories": [cat], "width_in": w_in}, limit=5)
        if not lg_cands:
            lg_cands, _ = repo.search_lg_products({"categories": [cat]}, limit=5)
        if not lg_cands:
            continue
        resolved_rows.append({
            "rowId": f"rfp_{idx}_{comp_obj['sku']}",
            "category": cat,
            "competitor": comp_obj,
            "lgSku": lg_cands[0]["sku"],
            "altSkus": [p["sku"] for p in lg_cands[:4]],
            "lgProduct": lg_cands[0],
            "altProducts": lg_cands[:4],
            "locked": False,
        })

    return {"units": qty, "rows": resolved_rows}


def _lg_brand_tier(prod: dict[str, Any]) -> str:
    """Resolve normalized LG brand tier (CORE / STUDIO / SIGNATURE)."""
    explicit = _clean_str(prod.get("brand_tier")).upper()
    if explicit in ("CORE", "STUDIO", "SIGNATURE"):
        return explicit
    bname = _clean_str(prod.get("brand_name")).lower()
    if "signature" in bname:
        return "SIGNATURE"
    if "studio" in bname:
        return "STUDIO"
    return "CORE"


def _build_rfp_ve_component(
    rfp_state: dict[str, Any],
    repo: CatalogRepository | None = None,
    comp_id: str = "rfpVeBoard",
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Assemble RfpSubstitutionBoard component from verified SQLite LG & competitor rows."""
    qty = max(1, min(500, int(rfp_state.get("units") or 10)))
    raw_rows = rfp_state.get("rows") or []
    total_appliances = qty * max(1, len(raw_rows))
    distinct_cats = {str(r.get("category") or "") for r in raw_rows if r.get("category")}
    base_tier_pct = 18 if total_appliances >= 50 else 15 if total_appliances >= 20 else 10 if total_appliances >= 10 else 5 if total_appliances >= 5 else 0
    suite_bonus_pct = 2 if len(distinct_cats) >= 3 else 0
    eff_disc_pct = min(20, base_tier_pct + suite_bonus_pct)
    disc_rate = eff_disc_pct / 100.0

    ui_rows: list[dict[str, Any]] = []
    matched_lg_products: list[dict[str, Any]] = []
    comp_baseline_total = 0.0
    comp_comparable_lg_net = 0.0
    has_comp_prices = False
    lg_package_net = 0.0
    has_premium_rows = False
    all_premium_rows = True

    for row in raw_rows:
        comp = row.get("competitor") or {}
        alt_prods_map = {str(ap["sku"]).upper(): ap for ap in (row.get("altProducts") or []) if isinstance(ap, dict) and ap.get("sku")}
        target_lg_sku = str(row.get("lgSku") or "")
        lg_prod = (
            (repo.get_lg_by_sku(target_lg_sku, sqlite_only=True) if repo is not None else None)
            or alt_prods_map.get(target_lg_sku.upper())
            or row.get("lgProduct")
        )
        if lg_prod is None:
            continue
        matched_lg_products.append(lg_prod)
        lg_tier = _lg_brand_tier(lg_prod)
        is_premium = lg_tier in ("STUDIO", "SIGNATURE")
        if is_premium:
            has_premium_rows = True
        else:
            all_premium_rows = False
        row_disc_rate = 0.0 if is_premium else disc_rate
        lg_list = _effective_price(lg_prod)
        lg_net = round(lg_list * (1.0 - row_disc_rate), 2)
        lg_package_net += lg_net * qty

        comp_price = _pos_float(comp.get("msrp_usd") or comp.get("map_usd") or comp.get("retail_low_usd"))
        line_savings = 0.0
        if comp_price is not None:
            has_comp_prices = True
            comp_baseline_total += comp_price * qty
            comp_comparable_lg_net += lg_net * qty
            line_savings = round((comp_price - lg_net) * qty, 2)

        delta = _compute_competitor_delta(lg_prod, comp) or {}
        verdicts: list[dict[str, str]] = []
        if is_premium:
            tier_label = "LG Studio" if lg_tier == "STUDIO" else "LG Signature"
            verdicts.append({"text": f"{tier_label} · 0% Auto / Sales Rep SPA", "tone": "warning"})
        w_diff = delta.get("width_diff_in")
        if w_diff is not None and abs(float(w_diff)) <= 0.75:
            verdicts.append({"text": f'Drop-In Fit ({float(w_diff):+g}")', "tone": "emerald"})
        elif _pos_float(lg_prod.get("width_in")):
            verdicts.append({"text": f'{float(lg_prod["width_in"]):g}" Width Match', "tone": "indigo"})

        if isinstance(delta.get("noise_diff_dba"), (int, float)) and float(delta["noise_diff_dba"]) < 0:
            verdicts.append({"text": f"{abs(float(delta['noise_diff_dba'])):g} dBA Quieter", "tone": "emerald"})
        if comp_price is not None and lg_net < comp_price:
            verdicts.append({"text": f"-${comp_price - lg_net:,.0f}/u Net", "tone": "emerald"})
        if lg_prod.get("venting_type") and "ventless" in str(lg_prod["venting_type"]).lower():
            verdicts.append({"text": "Ventless Upgrade", "tone": "indigo"})
        if lg_prod.get("energy_star"):
            verdicts.append({"text": "ENERGY STAR®", "tone": "indigo"})

        comp_w = _pos_float(comp.get("width_in"))
        comp_dba = _extract_competitor_spec_metric(comp, "noise_dba")
        comp_spec = " · ".join(
            part for part in (
                f'{comp_w:g}" W' if comp_w else "",
                f"{comp_dba:g} dBA" if comp_dba else "",
            ) if part
        ) or str(row.get("category") or "")

        lg_w = _pos_float(lg_prod.get("width_in"))
        lg_dba = _pos_float(lg_prod.get("noise_dba"))
        lg_spec = " · ".join(
            part for part in (
                f'{lg_w:g}" W' if lg_w else "",
                f"{lg_dba:g} dBA" if lg_dba else "",
                str(lg_prod.get("fuel_type") or "").title() if lg_prod.get("fuel_type") else "",
            ) if part
        )

        alt_items = []
        for asku in (row.get("altSkus") or [lg_prod["sku"]])[:4]:
            ap = (
                (repo.get_lg_by_sku(asku, sqlite_only=True) if repo is not None else None)
                or alt_prods_map.get(str(asku).upper())
            )
            if ap is not None:
                ap_disc = 0.0 if _lg_brand_tier(ap) in ("STUDIO", "SIGNATURE") else disc_rate
                alt_items.append({
                    "sku": ap["sku"],
                    "label": ap["sku"],
                    "netPriceUsd": round(_effective_price(ap) * (1.0 - ap_disc), 2),
                })

        ui_rows.append({
            "rowId": row["rowId"],
            "category": row.get("category") or lg_prod.get("category") or "",
            "locked": bool(row.get("locked")),
            "competitor": {
                "brand": comp.get("brand_name") or "Competitor",
                "sku": comp.get("sku") or "",
                "name": comp.get("name") or "",
                "priceUsd": comp_price,
                "widthIn": comp_w,
                "keySpec": comp_spec,
            },
            "lgMatch": {
                "sku": lg_prod["sku"],
                "name": lg_prod["name"],
                "imageUrl": _product_image_url(lg_prod),
                "listPriceUsd": lg_list,
                "netPriceUsd": lg_net,
                "widthIn": lg_w,
                "keySpec": lg_spec,
            },
            "verdicts": verdicts[:3] or [{"text": "LG Commercial Match", "tone": "indigo"}],
            "lineSavingsUsd": line_savings,
            "alternatives": alt_items,
        })

    if not ui_rows:
        all_premium_rows = False
    capex_delta = round(comp_baseline_total - comp_comparable_lg_net, 2) if has_comp_prices else None
    if has_premium_rows and all_premium_rows:
        board_badge = "0% Auto · Sales Rep SPA"
    elif has_premium_rows:
        board_badge = f"{eff_disc_pct}% Core / 0% Premium SPA"
    else:
        board_badge = f"{eff_disc_pct}% Package Tier"
    comp = {
        "id": comp_id,
        "component": "RfpSubstitutionBoard",
        "title": f"Multi-Brand RFP -> LG Package Value Engineering ({len(ui_rows)} Lines × {qty} Units)",
        "subtitle": "Symmetrical cutout, acoustic, and net USD substitution against original architect spec.",
        "badge": board_badge,
        "projectUnits": qty,
        "rows": ui_rows,
        "totals": {
            "matchedLines": len(ui_rows),
            "projectUnits": qty,
            "competitorBaselineUsd": round(comp_baseline_total, 2) if has_comp_prices else None,
            "lgPackageNetUsd": round(lg_package_net, 2),
            "totalCapexDeltaUsd": capex_delta,
            "discountRatePct": 0 if all_premium_rows else base_tier_pct,
            "suiteBonusPct": 0 if all_premium_rows else suite_bonus_pct,
            "warrantyConsolidationNote": f"Consolidates {len({r['competitor']['brand'] for r in ui_rows})} external brands under 1 LG Commercial 2026 ThinQ warranty.",
        },
        "actions": [
            {"label": "Preview Suite Elevation", "variant": "default", "actionName": "open_suite_elevation", "context": {}},
            {"label": "Promote Package to Building BOM →", "variant": "primary", "actionName": "promote_rfp_to_suite", "context": {}},
        ],
    }
    return comp, matched_lg_products


def build_rfp_ve_surface(
    rfp_state: dict[str, Any],
    repo: CatalogRepository | None = None,
    commentary: dict[str, Any] | None = None,
    streaming_commentary: bool = False,
    fallback_note: str = "",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build complete A2UI v1.0 surface for RfpSubstitutionBoard."""
    comp, lg_prods = _build_rfp_ve_component(rfp_state, repo=repo)
    patch = commentary if isinstance(commentary, dict) else {}
    totals = comp["totals"]
    hdr = {
        "id": "hdr",
        "component": "SectionHeader",
        "eyebrow": _clean_str(patch.get("eyebrow"))[:90] or "LG NORTH AMERICA B2B · RFP VALUE ENGINEERING",
        "title": _clean_str(patch.get("title"))[:120] or f"Architect Schedule VE Package ({totals['matchedLines']} Lines · {totals['projectUnits']} Units)",
        "subtitle": _clean_str(patch.get("subtitle"))[:200] or (
            f"LG Net Package ${totals['lgPackageNetUsd']:,.0f} USD · {totals['warrantyConsolidationNote']}"
            + (f" {fallback_note.strip()}" if fallback_note.strip() else "")
        ),
        "badge": "Streaming Brief..." if streaming_commentary else f"{totals['matchedLines']} Lines Matched",
        "badgeTone": "indigo" if streaming_commentary else "emerald",
    }
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": {
                    "stage": "discover",
                    "rfp": totals,
                    "products": [{"sku": p["sku"], "name": p["name"]} for p in lg_prods],
                },
            },
        },
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": [
                    {"id": "root", "component": "Column", "children": ["hdr", "rfpVeBoard"]},
                    hdr,
                    comp,
                ],
            },
        },
    ]


def _build_pareto_explorer_component(
    category: str,
    products: list[dict[str, Any]],
    criteria: dict[str, Any] | None = None,
    pareto_state: dict[str, Any] | None = None,
    comp_id: str = "paretoExplorer",
) -> dict[str, Any] | None:
    """Build TradeoffParetoExplorer component from verified SQLite LG records without fabricating missing specs."""
    crit = criteria or {}
    pstate = pareto_state or {}
    cat = category if category in ALLOWED_CATEGORIES else (products[0].get("category") if products else "Dishwashers")

    y_key = str(pstate.get("yKey") or ("noise_dba" if cat == "Dishwashers" else "energy_kwh_yr"))
    axis_meta = {
        "noise_dba": {"label": "Noise Rating (dBA)", "unit": "dBA", "lowerIsBetter": True},
        "energy_kwh_yr": {"label": "Annual Energy (kWh/yr)", "unit": "kWh", "lowerIsBetter": True},
        "cubic_feet": {"label": "Shipping Volume (ft³)", "unit": "ft³", "lowerIsBetter": False},
        "width_in": {"label": "Cabinet Width (in.)", "unit": "in", "lowerIsBetter": True},
    }
    if y_key not in axis_meta:
        y_key = "noise_dba" if cat == "Dishwashers" else "energy_kwh_yr"

    ym = axis_meta[y_key]
    pinned_skus = list(pstate.get("pinnedSkus") or [])

    raw_points: list[dict[str, Any]] = []
    excluded = 0
    for p in products[:30]:
        if p.get("category") and cat and p["category"] != cat and len(products) > 6:
            continue
        x_val = _effective_price(p)
        y_raw = p.get(y_key)
        if not isinstance(y_raw, (int, float)) or isinstance(y_raw, bool) or float(y_raw) <= 0:
            excluded += 1
            continue
        y_val = float(y_raw)
        badges: list[str] = []
        if p.get("ada_compliant"):
            badges.append("ADA")
        if p.get("energy_star"):
            badges.append("ENERGY STAR")
        if p.get("venting_type"):
            badges.append(str(p["venting_type"]).title())
        if p.get("fuel_type"):
            badges.append(str(p["fuel_type"]).title())

        w_in = _pos_float(p.get("width_in"))
        raw_points.append({
            "sku": p["sku"],
            "name": p["name"],
            "imageUrl": _product_image_url(p),
            "x": round(x_val, 2),
            "y": round(y_val, 2),
            "sizeMetric": _pos_float(p.get("cubic_feet")),
            "priceUsd": round(x_val, 2),
            "isPareto": False,
            "inTarget": False,
            "adaCompliant": bool(p.get("ada_compliant")),
            "energyStar": bool(p.get("energy_star")),
            "pinned": p["sku"] in pinned_skus,
            "badges": badges[:3],
            "summaryLine": f'{w_in:g}" W · {p.get("color") or "Commercial Finish"}' if w_in else str(p.get("color") or "Commercial Finish"),
        })

    if len(raw_points) < 2 and y_key != "energy_kwh_yr":
        return _build_pareto_explorer_component(cat, products, crit, {**pstate, "yKey": "energy_kwh_yr"}, comp_id=comp_id)
    if not raw_points:
        return None

    compute_pareto_frontier(raw_points, x_lower_better=True, y_lower_better=ym["lowerIsBetter"])

    max_x_req = _pos_float(crit.get("max_price_usd"))
    max_y_req = _pos_float(crit.get("max_noise_dba")) if y_key == "noise_dba" else None
    for pt in raw_points:
        ok_x = (pt["x"] <= max_x_req) if max_x_req is not None else True
        ok_y = (pt["y"] <= max_y_req) if max_y_req is not None else True
        pt["inTarget"] = bool((max_x_req is not None or max_y_req is not None) and ok_x and ok_y)

    xs = [pt["x"] for pt in raw_points]
    ys = [pt["y"] for pt in raw_points]
    x_span = max(200.0, max(xs) - min(xs))
    y_span = max(4.0, max(ys) - min(ys))
    x_min = max(0.0, round(min(xs) - x_span * 0.12, -1))
    x_max = round(max(xs + ([max_x_req] if max_x_req else [])) + x_span * 0.12, -1)
    y_min = max(0.0, round(min(ys) - y_span * 0.15, 1))
    y_max = round(max(ys + ([max_y_req] if max_y_req else [])) + y_span * 0.15, 1)

    axis_presets = [{"id": "price_kwh", "label": "Price vs Energy (kWh/yr)", "xKey": "priceUsd", "yKey": "energy_kwh_yr"}]
    if cat == "Dishwashers":
        axis_presets.insert(0, {"id": "price_dba", "label": "Price vs Noise (dBA)", "xKey": "priceUsd", "yKey": "noise_dba"})
    axis_presets.append({"id": "price_width", "label": "Price vs Width (in.)", "xKey": "priceUsd", "yKey": "width_in"})

    target_box = None
    if max_x_req is not None or max_y_req is not None:
        tb_parts = []
        if max_x_req is not None:
            tb_parts.append(f"<=${max_x_req:,.0f}")
        if max_y_req is not None:
            tb_parts.append(f"<={max_y_req:g} dBA")
        target_box = {"maxX": max_x_req, "maxY": max_y_req, "label": f"Target ({' · '.join(tb_parts)})"}

    return {
        "id": comp_id,
        "component": "TradeoffParetoExplorer",
        "title": f"{cat} Pareto Frontier · Price vs {ym['label']}",
        "subtitle": "Click any dot to inspect specs, pin finalists, or add directly to your Building Suite BOM.",
        "category": cat,
        "xAxis": {"key": "priceUsd", "label": "Unit Price (USD)", "unit": "USD", "min": x_min, "max": x_max, "lowerIsBetter": True},
        "yAxis": {"key": y_key, "label": ym["label"], "unit": ym["unit"], "min": y_min, "max": y_max, "lowerIsBetter": ym["lowerIsBetter"]},
        "axisPresets": axis_presets,
        "targetBox": target_box,
        "points": raw_points,
        "excludedCount": excluded,
        "pinnedSkus": pinned_skus,
        "actions": [
            {"label": f"Compare Pinned ({len(pinned_skus)})" if pinned_skus else "Compare Top 3", "variant": "default", "actionName": "compare_models", "context": {}},
        ],
    }


def build_pareto_surface(
    category: str,
    products: list[dict[str, Any]],
    criteria: dict[str, Any] | None = None,
    pareto_state: dict[str, Any] | None = None,
    commentary: dict[str, Any] | None = None,
    streaming_commentary: bool = False,
    fallback_note: str = "",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build complete A2UI v1.0 surface for TradeoffParetoExplorer."""
    pareto_comp = _build_pareto_explorer_component(category, products, criteria, pareto_state)
    if pareto_comp is None:
        return build_discovery_surface(products[:5], criteria or {}, surface_id=surface_id)

    patch = commentary if isinstance(commentary, dict) else {}
    pareto_skus = [pt["sku"] for pt in pareto_comp["points"] if pt.get("isPareto")][:3]
    hdr = {
        "id": "hdr",
        "component": "SectionHeader",
        "eyebrow": _clean_str(patch.get("eyebrow"))[:90] or f"MULTI-CRITERIA PARETO MAP · {category.upper()}",
        "title": _clean_str(patch.get("title"))[:120] or pareto_comp["title"],
        "subtitle": _clean_str(patch.get("subtitle"))[:200] or (
            f"Identified {len(pareto_skus)} Pareto-optimal leaders ({', '.join(pareto_skus)}) across {len(pareto_comp['points'])} verified models."
            + (f" {fallback_note.strip()}" if fallback_note.strip() else "")
        ),
        "badge": "Streaming Brief..." if streaming_commentary else f"{len(pareto_comp['points'])} Plotted",
        "badgeTone": "indigo" if streaming_commentary else "emerald",
    }
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": {
                    "stage": "discover",
                    "pareto": {"category": category, "pinnedSkus": pareto_comp["pinnedSkus"]},
                    "products": [{"sku": p["sku"], "name": p["name"]} for p in products[:5]],
                },
            },
        },
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": [
                    {"id": "root", "component": "Column", "children": ["hdr", "paretoExplorer"]},
                    hdr,
                    pareto_comp,
                ],
            },
        },
    ]


def _build_suite_elevation_component(
    appliances: list[dict[str, Any]],
    finish_family: str = "",
    repo: CatalogRepository | None = None,
    comp_id: str = "suiteElevation",
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Build SuiteElevationBoard props with proportional dimensions and finish harmony detection."""
    harm = resolve_finish_harmony(appliances[:4], target_finish=finish_family or None, repo=repo)
    aligned = harm["products"]
    active_fam = harm["active_finish"]
    total_w = 0.0
    ui_apps: list[dict[str, Any]] = []

    for idx, prod in enumerate(aligned):
        w = _pos_float(prod.get("width_in"))
        h = _pos_float(prod.get("height_in"))
        d = _pos_float(prod.get("depth_in"))
        total_w += (w if w is not None else 27.0)
        fam = normalize_finish_family(prod.get("color"))
        is_harm = fam in (active_fam, "black_glass")
        rels = prod.get("relations") if isinstance(prod.get("relations"), dict) else {}
        variants: list[dict[str, str]] = []
        for cr in (rels.get("color_relation") or [])[:3]:
            if isinstance(cr, dict) and cr.get("sku"):
                variants.append({
                    "sku": str(cr["sku"]),
                    "color": str(cr.get("color") or cr["sku"]),
                    "finishFamily": normalize_finish_family(cr.get("color")),
                })
        ui_apps.append({
            "slotIndex": idx,
            "category": prod.get("category") or "Appliance",
            "sku": prod["sku"],
            "name": prod["name"],
            "imageUrl": _product_image_url(prod),
            "widthIn": w,
            "heightIn": h,
            "depthIn": d,
            "color": prod.get("color") or "Commercial Finish",
            "finishFamily": fam,
            "isHarmonized": is_harm,
            "priceUsd": _effective_price(prod),
            "colorVariants": variants,
        })

    swatches = [
        {"value": k, "label": v["label"], "swatchHex": v["swatchHex"], "fullMatch": True}
        for k, v in FINISH_FAMILIES.items()
    ]
    comp = {
        "id": comp_id,
        "component": "SuiteElevationBoard",
        "title": f"Kitchen & Laundry Front Elevation ({len(ui_apps)}-Piece Suite)",
        "subtitle": "Proportional front silhouette against 36\" US countertop datum with real finish harmony check.",
        "harmonyStatus": harm["status"],
        "harmonyLabel": harm["label"],
        "harmonyMessage": harm["message"],
        "activeFinishFamily": active_fam,
        "finishSwatches": swatches,
        "counterLineHeightIn": 36.0,
        "totalLinearWidthIn": round(total_w, 1),
        "appliances": ui_apps,
        "actions": [
            {"label": "Compare Suite Specs", "variant": "default", "actionName": "compare_models", "context": {}},
            {"label": "Lock Finishes & Configure Building BOM", "variant": "primary", "actionName": "open_suite_bom", "context": {}},
        ],
    }
    return comp, aligned


def build_suite_elevation_surface(
    appliances: list[dict[str, Any]],
    finish_family: str = "",
    repo: CatalogRepository | None = None,
    commentary: dict[str, Any] | None = None,
    streaming_commentary: bool = False,
    fallback_note: str = "",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build complete A2UI v1.0 surface for SuiteElevationBoard."""
    comp, aligned = _build_suite_elevation_component(appliances, finish_family=finish_family, repo=repo)
    patch = commentary if isinstance(commentary, dict) else {}
    hdr = {
        "id": "hdr",
        "component": "SectionHeader",
        "eyebrow": _clean_str(patch.get("eyebrow"))[:90] or "LG NORTH AMERICA B2B · SUITE ELEVATION & FINISH HARMONY",
        "title": _clean_str(patch.get("title"))[:120] or comp["title"],
        "subtitle": _clean_str(patch.get("subtitle"))[:200] or (
            f"Total linear run {comp['totalLinearWidthIn']:.1f}\" · {comp['harmonyLabel']}."
            + (f" {fallback_note.strip()}" if fallback_note.strip() else "")
        ),
        "badge": "Streaming Brief..." if streaming_commentary else comp["harmonyLabel"],
        "badgeTone": "indigo" if streaming_commentary else ("emerald" if comp["harmonyStatus"] == "harmonized" else "crimson"),
    }
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": {
                    "stage": "discover",
                    "elevation": {"finishFamily": comp["activeFinishFamily"], "totalLinearWidthIn": comp["totalLinearWidthIn"]},
                    "products": [{"sku": p["sku"], "name": p["name"]} for p in aligned],
                },
            },
        },
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": [
                    {"id": "root", "component": "Column", "children": ["hdr", "suiteElevation"]},
                    hdr,
                    comp,
                ],
            },
        },
    ]


_LLM_SYSTEM_INSTRUCTIONS = """You are the LG North America B2B A2UI v1.0 Generative UI Architect.
Design crisp, dense, interactive Swiss/Stripe-grade commercial surfaces using catalogId "https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json" on surfaceId "lg-b2b-workspace".

PREFERRED REAL-TIME NDJSON STREAMING FORMAT (emit line by line without markdown fences):
Line 1 (Metadata):
{"meta":true,"reply":"<concise English B2B summary>","surfaceType":"<Concierge|Product Discovery|Comparison Matrix|Spec Inspector|USD Quote|Consultation>"}
Line 2+ (One self-contained A2UI component JSON object per line, streamed top-to-bottom):
- SectionHeader: {"id":"hdr","component":"SectionHeader","eyebrow":"...","title":"...","subtitle":"...","badge":"...","badgeTone":"crimson|emerald|indigo"}
- KpiStrip: {"id":"kpis","component":"KpiStrip","items":[{"label":"...","value":"...","delta":"...","tone":"positive|accent","caption":"..."}]}
- ProductCard: {"id":"p1","component":"ProductCard","sku":"...","name":"...","imageUrl":"<from lg_candidates>","statusLabel":"...","priceLabel":"$3,199 USD List","streetLowLabel":"...","rebateLabel":"...","specs":[{"label":"Width","value":"..."}],"highlights":["..."],"actions":[{"label":"Configure B2B Quote","variant":"primary","actionName":"select_product","context":{"sku":"..."}},{"label":"Gallery & Clearances","variant":"default","actionName":"inspect_product","context":{"sku":"..."}}]}
- ComparisonMatrix: {"id":"cmp","component":"ComparisonMatrix","title":"...","models":[{"sku":"...","name":"...","imageUrl":"...","priceLabel":"...","streetLowLabel":"...","primaryAction":{"label":"Configure Quote","actionName":"select_product","context":{"sku":"..."}}}],"rows":[{"label":"...","values":["..."],"highlightIndex":0}]}
- SpecTable: {"id":"tbl","component":"SpecTable","title":"...","badge":"...","badgeTone":"emerald","rows":[{"label":"...","value":"...","highlight":false,"tone":"positive|accent","mono":true}],"footerNote":"...","actions":[...]}
- InteractivePromptGrid: {"id":"next","component":"InteractivePromptGrid","title":"Recommended Next Steps","items":[{"title":"...","description":"...","badge":"Action","actionName":"compare_models","context":{}}]}

FALLBACK FORMAT (also accepted if returning a single JSON object):
{"reply":"...","surfaceType":"...","a2ui_messages":[{"version":"1.0","createSurface":{"surfaceId":"lg-b2b-workspace","catalogId":"https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json","sendDataModel":true}},{"version":"1.0","updateComponents":{"surfaceId":"lg-b2b-workspace","components":[...]}}]}

DESIGN & INTERACTIVITY RULES:
- NEVER emit plain-text bullet lists inside Text when SpecTable, ProductCard, KpiStrip, or ComparisonMatrix fits!
- Choose the optimal layout dynamically from the user's intent (comparison -> ComparisonMatrix; discovery -> SectionHeader + KpiStrip + ProductCards; spec question -> SectionHeader + SpecTable; quote -> KpiStrip + SpecTable; ambiguous -> SectionHeader + InteractivePromptGrid).
- Always wire interactive next-step actions using exact backend action names: inspect_product, select_product, compare_models, apply_filters, recalculate_quote, open_booking, switch_color.
- NEVER use v0.8 keys (beginRendering, surfaceUpdate, dataModelUpdate, literalString, usageHint).
- Every updateComponents batch MUST include a root component with "id": "root", e.g. {"id":"root","component":"Column","children":["hdr",...]}.
- NEVER recommend non-LG models; use ONLY SKUs, image URLs, doc URLs, clearances, and USD prices from lg_candidates."""


_LLM_NDJSON_INSTRUCTIONS = """You are the LG North America B2B A2UI v1.0 Real-Time Generative UI Architect.
Output STRICT NDJSON ONLY (Newline-Delimited JSON). DO NOT wrap in {"reply","a2ui_messages"}, DO NOT use markdown fences (```), and DO NOT pretty-print across multiple lines. Every JSON object MUST fit on a single line.

LINE 1 (REQUIRED Metadata):
{"meta":true,"reply":"<concise English B2B summary>","surfaceType":"<Concierge|Product Discovery|Comparison Matrix|Spec Inspector|USD Quote|Consultation>"}

LINES 2+ (One self-contained A2UI component JSON object per line, streamed immediately top-to-bottom):
- SectionHeader: {"id":"hdr","component":"SectionHeader","eyebrow":"...","title":"...","subtitle":"...","badge":"...","badgeTone":"crimson|emerald|indigo"}
- KpiStrip: {"id":"kpis","component":"KpiStrip","items":[{"label":"...","value":"...","delta":"...","tone":"positive|accent","caption":"..."}]}
- ProductCard: {"id":"p1","component":"ProductCard","sku":"...","name":"...","imageUrl":"<from lg_candidates>","statusLabel":"...","priceLabel":"$3,199 USD List","streetLowLabel":"...","rebateLabel":"...","specs":[{"label":"Width","value":"..."}],"highlights":["..."],"actions":[{"label":"Configure B2B Quote","variant":"primary","actionName":"select_product","context":{"sku":"..."}},{"label":"Gallery & Clearances","variant":"default","actionName":"inspect_product","context":{"sku":"..."}}]}
- ComparisonMatrix: {"id":"cmp","component":"ComparisonMatrix","title":"...","models":[{"sku":"...","name":"...","imageUrl":"...","priceLabel":"...","streetLowLabel":"...","primaryAction":{"label":"Configure Quote","actionName":"select_product","context":{"sku":"..."}}}],"rows":[{"label":"...","values":["..."],"highlightIndex":0}]}
- SpecTable: {"id":"tbl","component":"SpecTable","title":"...","badge":"...","badgeTone":"emerald","rows":[{"label":"...","value":"...","highlight":false,"tone":"positive|accent","mono":true}],"footerNote":"...","actions":[...]}
- InteractivePromptGrid: {"id":"next","component":"InteractivePromptGrid","title":"Recommended Next Steps","items":[{"title":"...","description":"...","badge":"Action","actionName":"compare_models","context":{}}]}

RULES:
- NEVER repeat identical text inside JSON objects; keep copy tight, executive, and tabular.
- Choose components dynamically per intent (discover -> SectionHeader + KpiStrip + ProductCard(s) + InteractivePromptGrid; compare -> SectionHeader + ComparisonMatrix + InteractivePromptGrid; specs -> SectionHeader + SpecTable).
- Wire actions only with: inspect_product, select_product, compare_models, apply_filters, recalculate_quote, open_booking, switch_color.
- NEVER recommend non-LG models; use ONLY SKUs, image URLs, doc URLs, clearances, and USD prices from lg_candidates.
- When crm_context is provided (accountName, industry, location), tailor the eyebrow and executive summary to that customer account without inventing unverified product specs."""


_LLM_JSON_INSTRUCTIONS = """You are the LG North America B2B A2UI v1.0 Generative UI Architect.
Output ONE valid JSON object ONLY (no markdown fences, no NDJSON, no extra commentary).
Use catalogId "https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json" on surfaceId "lg-b2b-workspace".

REQUIRED JSON OUTPUT SHAPE:
{
  "reply": "<concise English B2B executive summary>",
  "surfaceType": "<Concierge|Product Discovery|Comparison Matrix|Spec Inspector|USD Quote|Consultation>",
  "a2ui_messages": [
    {"version": "1.0", "createSurface": {"surfaceId": "lg-b2b-workspace", "catalogId": "https://lge.com/a2ui/v1_0/catalogs/lg-b2b/catalog.json", "sendDataModel": true}},
    {"version": "1.0", "updateComponents": {"surfaceId": "lg-b2b-workspace", "components": [
      {"id": "root", "component": "Column", "children": ["hdr", "kpis", "p1", "next"]},
      {"id": "hdr", "component": "SectionHeader", "eyebrow": "...", "title": "...", "subtitle": "...", "badge": "...", "badgeTone": "crimson|emerald|indigo"},
      {"id": "kpis", "component": "KpiStrip", "items": [{"label": "...", "value": "...", "delta": "...", "tone": "positive|accent", "caption": "..."}]},
      {"id": "p1", "component": "ProductCard", "sku": "...", "name": "...", "imageUrl": "<from lg_candidates>", "statusLabel": "...", "priceLabel": "$3,199 USD List", "streetLowLabel": "...", "rebateLabel": "...", "specs": [{"label": "Width", "value": "..."}], "highlights": ["..."], "actions": [{"label": "Configure B2B Quote", "variant": "primary", "actionName": "select_product", "context": {"sku": "..."}}, {"label": "Gallery & Clearances", "variant": "default", "actionName": "inspect_product", "context": {"sku": "..."}}]},
      {"id": "next", "component": "InteractivePromptGrid", "title": "Recommended Next Steps", "items": [{"title": "...", "description": "...", "badge": "Action", "actionName": "compare_models", "context": {}}]}
    ]}}
  ]
}

AVAILABLE RICH COMPONENTS:
- SectionHeader, KpiStrip, ProductCard, ComparisonMatrix, SpecTable, InteractivePromptGrid (plus basic Column/Row/Card/Text).

RULES:
- Every updateComponents batch MUST include {"id":"root","component":"Column","children":[...]}.
- NEVER emit plain-text bullet lists inside Text when ProductCard, KpiStrip, ComparisonMatrix, or SpecTable fits.
- Choose layout dynamically per intent (discover -> SectionHeader + KpiStrip + ProductCard(s) + InteractivePromptGrid; compare -> SectionHeader + ComparisonMatrix + InteractivePromptGrid; specs/quote -> SectionHeader + KpiStrip + SpecTable).
- Wire actions ONLY with: inspect_product, select_product, compare_models, apply_filters, recalculate_quote, open_booking, switch_color.
- NEVER use v0.8 keys (beginRendering, surfaceUpdate, dataModelUpdate, literalString, usageHint).
- NEVER recommend non-LG models; use ONLY SKUs, image URLs, doc URLs, clearances, and USD prices from lg_candidates.
- When crm_context is provided (e.g., accountName, industry, billingCity, billingState), tailor the eyebrow, executive summary, and framing to that customer account without inventing unverified product specs."""


_CATEGORY_KWH_BASELINE: dict[str, float] = {
    "Dishwashers": 270.0,
    "Refrigeration": 420.0,
    "Washers & Dryers": 310.0,
    "Cooking": 360.0,
}


def _category_kwh_baseline(category: str | None) -> float:
    return _CATEGORY_KWH_BASELINE.get(str(category or "").strip(), 420.0)


def _pos_float(val: Any) -> float | None:
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return None
    f = float(val)
    return f if f > 0 else None


def _iter_spec_pairs(specs_raw: Any) -> list[tuple[str, str]]:
    pairs: list[tuple[str, str]] = []
    if isinstance(specs_raw, str):
        try:
            specs_raw = json.loads(specs_raw)
        except ValueError:
            return pairs
    if isinstance(specs_raw, dict):
        for k, v in specs_raw.items():
            if isinstance(v, (list, dict)):
                pairs.extend(_iter_spec_pairs(v))
            else:
                ks = _clean_str(k).lower()
                vs = _clean_str(v)
                if ks and vs:
                    pairs.append((ks, vs))
        return pairs
    if isinstance(specs_raw, list):
        for entry in specs_raw:
            if not isinstance(entry, dict):
                continue
            nested = entry.get("specs")
            if isinstance(nested, list):
                pairs.extend(_iter_spec_pairs(nested))
                continue
            ks = _clean_str(entry.get("spec") or entry.get("name") or entry.get("label") or entry.get("key")).lower()
            vs = _clean_str(entry.get("value") or entry.get("val"))
            if ks and vs:
                pairs.append((ks, vs))
    return pairs


def _extract_competitor_spec_metric(record: dict[str, Any], metric: str) -> float | None:
    """Extract numeric spec directly or fallback cleanly to specs/specs_json for competitor_refs."""
    if not isinstance(record, dict):
        return None
    direct = _pos_float(record.get(metric))
    if direct is not None:
        return direct

    specs_src = record.get("specs") if record.get("specs") is not None else record.get("specs_json")
    pairs = _iter_spec_pairs(specs_src)
    if not pairs:
        return None

    if metric == "noise_dba":
        keys = ("dba", "decibel", "sound", "noise")
        lo, hi = 25.0, 75.0
    elif metric == "cubic_feet":
        keys = ("total capacity", "capacity", "cu. ft", "cu ft", "cubic")
        lo, hi = 1.0, 40.0
    elif metric == "energy_kwh_yr":
        keys = ("kwh", "energy consumption", "annual energy")
        lo, hi = 50.0, 2000.0
    else:
        return None

    best_exact: float | None = None
    best_fallback: float | None = None
    for lbl, val_str in pairs:
        if not any(k in lbl for k in keys):
            continue
        m = re.search(r"(\d+(?:\.\d+)?)", val_str)
        if not m:
            continue
        num = float(m.group(1))
        if not (lo <= num <= hi):
            continue
        if metric == "cubic_feet" and "total" in lbl:
            return num
        if metric == "noise_dba" and "dba" in lbl:
            return num
        if best_fallback is None:
            best_fallback = num
    return best_exact if best_exact is not None else best_fallback


def _compute_competitor_delta(lg_item: dict[str, Any], competitor: dict[str, Any] | None) -> dict[str, Any] | None:
    """Pre-compute exact numeric comparison deltas so LLMs never miscalculate price, noise, energy, or capacity direction."""
    if not isinstance(competitor, dict) or not competitor:
        return None
    delta: dict[str, Any] = {}
    lg_p = _effective_price(lg_item)
    comp_p = competitor.get("msrp_usd") or competitor.get("map_usd") or competitor.get("effective_price_usd") or competitor.get("retail_low_usd")
    if isinstance(comp_p, (int, float)) and not isinstance(comp_p, bool) and comp_p > 0 and lg_p > 0:
        diff_p = round(lg_p - float(comp_p), 2)
        delta["price_diff_usd"] = diff_p
        if diff_p < 0:
            delta["price_comparison"] = f"${abs(diff_p):,.0f} lower list price than {competitor.get('brand_name', 'competitor')}"
        elif diff_p > 0:
            delta["price_comparison"] = f"${abs(diff_p):,.0f} higher list price than {competitor.get('brand_name', 'competitor')}"
        else:
            delta["price_comparison"] = "Same list price"

    lg_dba = _extract_competitor_spec_metric(lg_item, "noise_dba")
    comp_dba = _extract_competitor_spec_metric(competitor, "noise_dba")
    if lg_dba is not None and comp_dba is not None:
        diff_dba = round(lg_dba - comp_dba, 1)
        delta["noise_diff_dba"] = diff_dba
        if diff_dba < 0:
            delta["noise_comparison"] = f"{abs(diff_dba):g} dBA quieter than {competitor.get('sku', 'reference')} ({comp_dba:g} dBA)"
        elif diff_dba > 0:
            delta["noise_comparison"] = f"{abs(diff_dba):g} dBA louder than {competitor.get('sku', 'reference')} ({comp_dba:g} dBA)"
        else:
            delta["noise_comparison"] = f"Same {lg_dba:g} dBA noise rating"

    lg_kwh = _extract_competitor_spec_metric(lg_item, "energy_kwh_yr")
    comp_kwh = _extract_competitor_spec_metric(competitor, "energy_kwh_yr")
    if lg_kwh is not None and comp_kwh is not None:
        diff_kwh = round(lg_kwh - comp_kwh, 1)
        delta["energy_diff_kwh"] = diff_kwh
        if diff_kwh < 0:
            delta["energy_comparison"] = f"{abs(diff_kwh):g} kWh/yr less energy than {competitor.get('sku', 'reference')}"
        elif diff_kwh > 0:
            delta["energy_comparison"] = f"{abs(diff_kwh):g} kWh/yr more energy than {competitor.get('sku', 'reference')}"
        else:
            delta["energy_comparison"] = f"Same {int(round(lg_kwh))} kWh/yr rating"

    lg_cuft = _extract_competitor_spec_metric(lg_item, "cubic_feet")
    comp_cuft = _extract_competitor_spec_metric(competitor, "cubic_feet")
    if lg_cuft is not None and comp_cuft is not None:
        diff_cu = round(lg_cuft - comp_cuft, 2)
        delta["capacity_diff_cuft"] = diff_cu
        if diff_cu > 0:
            delta["capacity_comparison"] = f"+{diff_cu:g} ft³ more capacity ({lg_cuft:g} vs {comp_cuft:g} ft³)"
        elif diff_cu < 0:
            delta["capacity_comparison"] = f"{diff_cu:g} ft³ capacity ({lg_cuft:g} vs {comp_cuft:g} ft³)"
        else:
            delta["capacity_comparison"] = f"Same {lg_cuft:g} ft³ capacity"

    lg_w = _pos_float(lg_item.get("width_in"))
    comp_w = _pos_float(competitor.get("width_in"))
    if lg_w is not None and comp_w is not None:
        delta["width_diff_in"] = round(lg_w - comp_w, 2)
    return delta or None


_BLUEPRINT_SURFACE_TYPES = {
    "PRODUCT_DISCOVERY": "Product Discovery",
    "CROSSWALK_SPLIT": "Competitor Crosswalk",
    "CLEARANCE_BLUEPRINT": "Clearance Blueprint",
    "COMPARISON_MATRIX": "Comparison Matrix",
    "TCO_SIMULATOR": "TCO & Volume Analysis",
    "DEEP_INSPECTOR": "Spec Inspector",
    "UNIT_MIX_BOM": "Suite BOM & Quote",
    "RFP_VE_BOARD": "RFP VE Substitution",
    "PARETO_EXPLORER": "Pareto Trade-Off Map",
    "SUITE_ELEVATION": "Kitchen Elevation",
}

_CLEARANCE_HINT_RE = re.compile(
    r"\b(?:clearances?|alcove|door[\s-]?swing|90[\s-]*(?:deg|degree)|cut[\s-]?outs?|counter[\s-]?depth|zero[\s-]?clearance|depth|hinge|fit\s+in|hallway|openings?)\b",
    re.IGNORECASE,
)
_TCO_HINT_RE = re.compile(
    r"\b(?:tco|total\s+cost|5[\s-]?year|five[\s-]?year|energy\s+cost|kwh|electricity|payback|volume\s+tier|fleet\s+cost|operating\s+cost)\b",
    re.IGNORECASE,
)


def _fmt_measure(val: Any, suffix: str = "\"") -> str:
    return f"{float(val):g}{suffix}" if isinstance(val, (int, float)) and float(val) > 0 else "Not listed"


def _build_crosswalk_split_component(
    competitor: dict[str, Any],
    top_lg: dict[str, Any],
    comp_id: str = "crosswalkSplit",
) -> dict[str, Any]:
    """Build symmetrical Competitor vs LG Upgrade split card with specs_json extraction and missing-axis guards."""
    delta = _compute_competitor_delta(top_lg, competitor) or {}
    comp_brand = _clean_str(competitor.get("brand_name")) or "Competitor"
    comp_price = competitor.get("msrp_usd") or competitor.get("map_usd") or competitor.get("effective_price_usd") or competitor.get("retail_low_usd")
    lg_price = _effective_price(top_lg)

    comp_cuft = _extract_competitor_spec_metric(competitor, "cubic_feet")
    lg_cuft = _extract_competitor_spec_metric(top_lg, "cubic_feet")
    comp_dba = _extract_competitor_spec_metric(competitor, "noise_dba")
    lg_dba = _extract_competitor_spec_metric(top_lg, "noise_dba")
    comp_kwh = _extract_competitor_spec_metric(competitor, "energy_kwh_yr")
    lg_kwh = _extract_competitor_spec_metric(top_lg, "energy_kwh_yr")

    candidate_axes: list[tuple[str, str, str, bool]] = [
        ("Width", _fmt_measure(competitor.get("width_in")), _fmt_measure(top_lg.get("width_in")), bool(_pos_float(competitor.get("width_in")) or _pos_float(top_lg.get("width_in")))),
        ("Depth", _fmt_measure(competitor.get("depth_in")), _fmt_measure(top_lg.get("depth_in")), bool(_pos_float(competitor.get("depth_in")) or _pos_float(top_lg.get("depth_in")))),
        ("Noise", f"{comp_dba:g} dBA" if comp_dba is not None else "Not listed", f"{lg_dba:g} dBA" if lg_dba is not None else "Not listed", comp_dba is not None or lg_dba is not None),
        ("Capacity", f"{comp_cuft:g} ft³" if comp_cuft is not None else "Not listed", f"{lg_cuft:g} ft³" if lg_cuft is not None else "Not listed", comp_cuft is not None or lg_cuft is not None),
        ("Energy", f"{int(round(comp_kwh))} kWh/yr" if comp_kwh is not None else "Not listed", f"{int(round(lg_kwh))} kWh/yr" if lg_kwh is not None else "Not listed", comp_kwh is not None or lg_kwh is not None),
        ("Height", _fmt_measure(competitor.get("height_in")), _fmt_measure(top_lg.get("height_in")), bool(_pos_float(competitor.get("height_in")) or _pos_float(top_lg.get("height_in")))),
        ("ENERGY STAR", "Certified" if competitor.get("energy_star") else "Standard", "Certified" if top_lg.get("energy_star") else "Standard", True),
    ]
    chosen_axes = [ax for ax in candidate_axes if ax[3]][:4]
    if len(chosen_axes) < 4:
        for ax in candidate_axes:
            if ax not in chosen_axes:
                chosen_axes.append(ax)
                if len(chosen_axes) >= 4:
                    break
    comp_specs = [{"label": lbl, "value": cv} for lbl, cv, _lv, _p in chosen_axes]
    lg_specs = [{"label": lbl, "value": lv} for lbl, _cv, lv, _p in chosen_axes]

    deltas: list[dict[str, Any]] = []
    if "price_diff_usd" in delta:
        diff_p = float(delta["price_diff_usd"])
        pct_diff = min(100, max(12, int(round(abs(diff_p) / max(float(comp_price or 1), 1.0) * 300))))
        deltas.append({
            "label": "List Price Delta",
            "deltaText": f"-${abs(diff_p):,.0f} / u" if diff_p < 0 else (f"+${diff_p:,.0f} / u" if diff_p > 0 else "$0 Diff"),
            "caption": delta.get("price_comparison") or "",
            "pct": pct_diff if diff_p <= 0 else min(90, pct_diff),
            "tone": "positive" if diff_p <= 0 else "accent",
        })
    if "noise_diff_dba" in delta:
        diff_n = float(delta["noise_diff_dba"])
        deltas.append({
            "label": "Acoustic Delta",
            "deltaText": f"-{abs(diff_n):g} dBA" if diff_n < 0 else (f"+{diff_n:g} dBA" if diff_n > 0 else "Equal dBA"),
            "caption": delta.get("noise_comparison") or "",
            "pct": min(95, max(25, int(round(abs(diff_n) * 14)))) if diff_n != 0 else 50,
            "tone": "positive" if diff_n <= 0 else "neutral",
        })
    if "energy_diff_kwh" in delta:
        diff_e = float(delta["energy_diff_kwh"])
        deltas.append({
            "label": "Annual Energy Delta",
            "deltaText": f"-{abs(diff_e):g} kWh/yr" if diff_e < 0 else (f"+{diff_e:g} kWh/yr" if diff_e > 0 else "Equal kWh"),
            "caption": delta.get("energy_comparison") or "",
            "pct": min(95, max(25, int(round(abs(diff_e) / 2.0)))) if diff_e != 0 else 50,
            "tone": "positive" if diff_e <= 0 else "neutral",
        })
    if "capacity_diff_cuft" in delta:
        diff_c = float(delta["capacity_diff_cuft"])
        deltas.append({
            "label": "Capacity Delta",
            "deltaText": f"+{diff_c:g} ft³" if diff_c > 0 else (f"{diff_c:g} ft³" if diff_c < 0 else "Equal ft³"),
            "caption": delta.get("capacity_comparison") or "",
            "pct": min(95, max(30, int(round(abs(diff_c) * 15)))) if diff_c != 0 else 50,
            "tone": "positive" if diff_c >= 0 else "neutral",
        })
    if "width_diff_in" in delta:
        diff_w = float(delta["width_diff_in"])
        deltas.append({
            "label": "Alcove Width Fit",
            "deltaText": "Exact Fit" if abs(diff_w) <= 0.5 else f"{diff_w:+g} in",
            "caption": f"LG {_fmt_measure(top_lg.get('width_in'))} vs {comp_brand} {_fmt_measure(competitor.get('width_in'))}",
            "pct": 94 if abs(diff_w) <= 0.5 else 65,
            "tone": "indigo" if abs(diff_w) <= 0.5 else "neutral",
        })
    if not deltas:
        deltas.append({
            "label": "Commercial Catalog Match",
            "deltaText": "Verified Drop-In",
            "caption": f"{top_lg['sku']} matched for {comp_brand} {competitor['sku']}",
            "pct": 85,
            "tone": "indigo",
        })
    deltas = deltas[:4]

    raw_comp_name = _clean_str(competitor.get("name"))
    clean_comp_name = raw_comp_name if raw_comp_name else f"{comp_brand} Reference"

    return {
        "id": comp_id,
        "component": "CrosswalkSplitCard",
        "title": f"Competitor Crosswalk: {comp_brand} {competitor['sku']} -> LG {top_lg['sku']}",
        "subtitle": "Verified LG commercial spec & USD list comparison",
        "badge": "Upgrade Matched" if any(d.get("tone") == "positive" for d in deltas) else "Verified Match",
        "competitor": {
            "sku": competitor["sku"],
            "brand": comp_brand,
            "name": clean_comp_name,
            "priceLabel": f"${float(comp_price):,.0f} MSRP" if isinstance(comp_price, (int, float)) and not isinstance(comp_price, bool) and comp_price > 0 else "MSRP Not Listed",
            "specs": comp_specs,
        },
        "lgProduct": {
            "sku": top_lg["sku"],
            "name": top_lg["name"],
            "imageUrl": _product_image_url(top_lg),
            "priceLabel": f"${lg_price:,.0f} List",
            "streetLowLabel": _street_low_label(top_lg),
            "specs": lg_specs,
        },
        "deltas": deltas,
        "actions": [
            {"label": f"Configure Quote ({top_lg['sku']})", "variant": "primary", "actionName": "select_product", "context": {"sku": top_lg["sku"]}},
            {"label": "Inspect Clearances", "variant": "default", "actionName": "inspect_product", "context": {"sku": top_lg["sku"]}},
        ],
    }


def _build_clearance_diagram_component(
    product: dict[str, Any],
    target_width_in: float | None = None,
    comp_id: str = "clearanceDiagram",
) -> dict[str, Any]:
    """Build architectural top-down alcove & 90-degree door-swing clearance SVG data from SQLite."""
    width_in = float(product["width_in"]) if isinstance(product.get("width_in"), (int, float)) and float(product["width_in"]) > 0 else None
    depth_in = float(product["depth_in"]) if isinstance(product.get("depth_in"), (int, float)) and float(product["depth_in"]) > 0 else None
    height_in = float(product["height_in"]) if isinstance(product.get("height_in"), (int, float)) and float(product["height_in"]) > 0 else None
    door_w = float(product["door_open_width_in"]) if isinstance(product.get("door_open_width_in"), (int, float)) and float(product["door_open_width_in"]) > 0 else None
    door_d = float(product["door_open_depth_in"]) if isinstance(product.get("door_open_depth_in"), (int, float)) and float(product["door_open_depth_in"]) > 0 else None
    clearance_txt = _clean_str(product.get("clearance_text"))

    opening = float(target_width_in) if isinstance(target_width_in, (int, float)) and target_width_in > 0 else None
    cat = _clean_str(product.get("category"))
    if width_in is None:
        fit_status = "verify"
        status_label = "VERIFY SPEC PDF"
        margin_text = (
            "Cabinet width/height not published — verify standard 24\" built-in cutout in official spec PDF"
            if cat == "Dishwashers"
            else "Outer dimensions not published — verify official CAD spec sheet"
        )
    elif opening is not None:
        margin = round(opening - width_in, 2)
        if margin < 0:
            fit_status = "exceed"
            status_label = f"EXCEEDS BY {abs(margin):g}\""
            margin_text = f"Cabinet ({width_in:g}\") exceeds {opening:g}\" opening by {abs(margin):g}\""
        elif margin < 0.25:
            fit_status = "tight"
            status_label = f"TIGHT · {margin:g}\" MARGIN"
            margin_text = f"{margin:g}\" total side clearance inside {opening:g}\" alcove"
        else:
            fit_status = "pass"
            status_label = f"PASS · {margin:g}\" MARGIN"
            margin_text = f"{margin:g}\" total side clearance inside {opening:g}\" alcove"
    else:
        opening = round(width_in + 0.25, 2)
        fit_status = "pass"
        status_label = f"CABINET {width_in:g}\" W"
        margin_text = clearance_txt or f"Recommended alcove >= {opening:g}\" W"

    return {
        "id": comp_id,
        "component": "ClearanceFitDiagram",
        "title": f"Architectural Alcove & 90° Clearance Blueprint · {product['sku']}",
        "subtitle": product["name"],
        "sku": product["sku"],
        "targetOpeningIn": opening,
        "widthIn": width_in,
        "depthIn": depth_in,
        "heightIn": height_in,
        "doorOpenWidthIn": door_w,
        "doorOpenDepthIn": door_d,
        "clearanceText": clearance_txt or "Refer to manufacturer installation manual for ventilation gap",
        "fitStatus": fit_status,
        "statusLabel": status_label,
        "marginText": margin_text,
        "actions": [
            {"label": "Open Spec PDF ↗", "variant": "default", "url": _product_doc_url(product)},
            {"label": "Configure B2B Quote", "variant": "primary", "actionName": "select_product", "context": {"sku": product["sku"]}},
        ],
    }


def _build_tco_chart_component(
    products: list[dict[str, Any]],
    units: int = 10,
    mode: str = "auto",
    comp_id: str = "tcoChart",
) -> dict[str, Any]:
    """Build 5-year Fleet TCO, CapEx-Only fallback (when energy_kwh_yr is absent), or Volume Tier chart."""
    qty = max(1, min(500, int(units or 10)))
    top_prods = products[:4]
    measured_flags = [
        isinstance(p.get("energy_kwh_yr"), (int, float)) and not isinstance(p.get("energy_kwh_yr"), bool) and float(p["energy_kwh_yr"]) > 0
        for p in top_prods
    ]
    any_measured_kwh = any(measured_flags)
    has_missing_kwh = not all(measured_flags)

    if len(products) >= 2 and mode != "volume_tiers":
        if not any_measured_kwh:
            series: list[dict[str, Any]] = []
            raw_capex: list[tuple[dict[str, Any], dict[str, Any], float]] = []
            for p in top_prods:
                q = calculate_b2b_quote(p, qty)
                raw_capex.append((p, q, round(q["equipmentNetUsd"], 2)))
            min_net = min(r[2] for r in raw_capex) if raw_capex else 0.0
            for p, q, net_usd in raw_capex:
                is_best = net_usd == min_net
                series.append({
                    "label": p["sku"],
                    "sublabel": f"${q['effectiveUnitPriceUsd']:,.0f}/u Net · {q['discountRatePct']}% Tier",
                    "badge": "Lowest Fleet Net" if is_best else "",
                    "primaryValueUsd": net_usd,
                    "secondaryValueUsd": 0.0,
                    "totalUsd": net_usd,
                    "primaryLabel": "Equipment Net (CapEx)",
                    "secondaryLabel": "",
                    "highlight": is_best,
                })
            return {
                "id": comp_id,
                "component": "TcoBarChart",
                "title": f"Fleet Equipment Net Comparison ({qty} Units · CapEx Only)",
                "subtitle": f"{raw_capex[0][1]['discountRatePct']}% commercial tier · Annual kWh/yr not published for this category",
                "mode": "capex_only",
                "units": qty,
                "discountRatePct": raw_capex[0][1]["discountRatePct"] if raw_capex else 0,
                "series": series,
                "footnote": "Annual kWh/yr is not published in manufacturer specs for this category; showing verified Equipment Net CapEx only.",
            }

        series = []
        raw_rows: list[tuple[dict[str, Any], dict[str, Any], float, bool, float]] = []
        for p, kwh_measured in zip(top_prods, measured_flags):
            q = calculate_b2b_quote(p, qty)
            used_kwh = float(p["energy_kwh_yr"]) if kwh_measured else _category_kwh_baseline(p.get("category"))
            energy_5yr = round(used_kwh * KWH_RATE_USD * qty * 5.0, 2)
            tco_5yr = round(q["equipmentNetUsd"] + energy_5yr, 2)
            raw_rows.append((p, q, tco_5yr, kwh_measured, used_kwh))
        min_tco = min(r[2] for r in raw_rows) if raw_rows else 0.0
        for p, q, tco_5yr, kwh_measured, used_kwh in raw_rows:
            energy_5yr = round(used_kwh * KWH_RATE_USD * qty * 5.0, 2)
            is_best = tco_5yr == min_tco
            kwh_lbl = f"{int(round(used_kwh))} kWh/yr" if kwh_measured else f"Est. {int(round(used_kwh))} kWh/yr*"
            series.append({
                "label": p["sku"],
                "sublabel": f"{kwh_lbl} · {q['discountRatePct']}% Tier",
                "badge": "Lowest 5-Yr TCO" if is_best else "",
                "primaryValueUsd": round(q["equipmentNetUsd"], 2),
                "secondaryValueUsd": energy_5yr,
                "totalUsd": tco_5yr,
                "primaryLabel": "Equipment Net",
                "secondaryLabel": "5-Yr Energy",
                "highlight": is_best,
            })
        return {
            "id": comp_id,
            "component": "TcoBarChart",
            "title": f"5-Year Fleet TCO Comparison ({qty} Units)",
            "subtitle": f"Equipment Net ({raw_rows[0][1]['discountRatePct']}% commercial tier) + 5-Year Electricity @ $0.16/kWh",
            "mode": "fleet_tco",
            "units": qty,
            "discountRatePct": raw_rows[0][1]["discountRatePct"] if raw_rows else 0,
            "series": series,
            "footnote": (
                "*Items marked Est. lack published kWh/yr in manufacturer specs and use the category baseline; verify EnergyGuide label."
                if has_missing_kwh
                else "All kWh/yr and USD figures sourced directly from LG Commercial Master Catalog."
            ),
        }

    base_prod = products[0]
    tiers = [(1, "1–4 Units"), (5, "5–9 Units"), (10, "10–19 Units"), (20, "20–49 Units"), (50, "50+ Units")]
    active_tier_min = 50 if qty >= 50 else 20 if qty >= 20 else 10 if qty >= 10 else 5 if qty >= 5 else 1
    series = []
    for tier_qty, tier_lbl in tiers:
        q = calculate_b2b_quote(base_prod, tier_qty)
        is_active = tier_qty == active_tier_min
        series.append({
            "label": tier_lbl,
            "sublabel": f"{q['discountRatePct']}% Commercial Tier",
            "badge": f"Active ({qty}u)" if is_active else "",
            "primaryValueUsd": q["effectiveUnitPriceUsd"],
            "secondaryValueUsd": 0.0,
            "totalUsd": q["effectiveUnitPriceUsd"],
            "primaryLabel": "Net Unit Price",
            "secondaryLabel": "",
            "highlight": is_active,
        })
    return {
        "id": comp_id,
        "component": "TcoBarChart",
        "title": f"Commercial Volume Tier Pricing Curve · {base_prod['sku']}",
        "subtitle": f"Net USD unit price across B2B order tiers (Active project quantity: {qty} units)",
        "mode": "volume_tiers",
        "units": qty,
        "discountRatePct": 18 if qty >= 50 else 15 if qty >= 20 else 10 if qty >= 10 else 5 if qty >= 5 else 0,
        "series": series,
        "footnote": "Excludes freight, installation, and 8.25% estimated sales tax. Volume discount applies automatically at tier thresholds.",
    }


def _build_compliance_callout_component(
    items: list[dict[str, Any]],
    criteria: dict[str, Any],
    fallback_note: str = "",
    comp_id: str = "complianceCallout",
) -> dict[str, Any] | None:
    """Build structured architectural / compliance / missing-spec callout when warranted."""
    pills: list[dict[str, str]] = []
    notes: list[str] = []
    tone = "info"

    if criteria.get("partial_oos_terms"):
        tone = "warning"
        pills.append({"text": "Catalog Scope Notice", "tone": "crimson"})
        notes.append("TVs, HVAC, and non-kitchen/laundry lines are excluded from this commercial appliance catalog.")

    if fallback_note.strip():
        cleaned = fallback_note.strip().strip("()")
        if cleaned and cleaned not in notes:
            notes.append(cleaned)

    rebate_names = []
    for p in items[:3]:
        for r in (p.get("rebates") or [])[:1]:
            if isinstance(r, dict) and r.get("name") and r["name"] not in rebate_names:
                rebate_names.append(str(r["name"]))
    if rebate_names:
        if tone == "info":
            tone = "positive"
        pills.append({"text": "2026 Rebate Eligible", "tone": "emerald"})
        notes.append(f"Active promotion: {rebate_names[0]} (valid through 12/31/2026).")

    if any(p.get("ada_compliant") for p in items[:3]) and criteria.get("ada_compliant"):
        pills.append({"text": "ADA Compliant", "tone": "emerald"})
    if any(p.get("energy_star") for p in items[:3]) and criteria.get("energy_star"):
        pills.append({"text": "ENERGY STAR®", "tone": "indigo"})

    if not notes and not pills:
        return None

    title = (
        "Catalog Scope & Substitution Notice"
        if criteria.get("partial_oos_terms")
        else ("2026 Commercial Warranty & Compliance" if rebate_names else "Catalog Grounding & Spec Advisory")
    )
    return {
        "id": comp_id,
        "component": "ComplianceCallout",
        "title": title,
        "message": " ".join(notes)[:260] if notes else "All displayed SKUs, dimensions, and USD list prices are verified from LG Commercial Catalog.",
        "badge": pills[0]["text"] if pills else "Verified",
        "tone": tone,
        "pills": pills[:4],
    }


def _resolve_ui_blueprint(
    criteria: dict[str, Any],
    diag: dict[str, Any],
    competitor: dict[str, Any] | None,
    decision_trace: dict[str, Any] | None,
    user_message: str,
    preferred_template: str = "",
) -> dict[str, Any]:
    """Combine Decision-1 template/widget signals with hard SQLite grounding to select the UI blueprint."""
    items = diag.get("items") or []
    ans = (decision_trace or {}).get("answers") or {}
    dec_tpl_obj = ans.get("ui_template") or {}
    dec_tpl = str(dec_tpl_obj.get("choice") or "")
    dec_tpl_conf = float(dec_tpl_obj.get("confidence") or 0.0)
    dec_wgt_obj = ans.get("visual_widget") or {}
    dec_wgt = str(dec_wgt_obj.get("choice") or "NONE")
    dec_wgt_conf = float(dec_wgt_obj.get("confidence") or 0.0)
    dec_intent = str((ans.get("turn_intent") or {}).get("choice") or "")
    dec_intent_conf = float((ans.get("turn_intent") or {}).get("confidence") or 0.0)

    has_clearance_cue = bool(_CLEARANCE_HINT_RE.search(user_message or ""))
    has_tco_cue = bool(_TCO_HINT_RE.search(user_message or ""))
    has_pareto_cue = bool(_PARETO_HINT_RE.search(user_message or "") or criteria.get("pareto_hint"))
    has_elevation_cue = bool(_ELEVATION_HINT_RE.search(user_message or "") or criteria.get("elevation_hint"))
    has_unit_mix_cue = bool(criteria.get("unit_mix_spec") or criteria.get("bundle_mode") == "suite_bom")
    multi_comp_count = len(criteria.get("multi_competitor_targets") or [])

    pref_tpl = _clean_str(preferred_template).upper()
    if pref_tpl in _ADVISORY_ALLOWED_TEMPLATES and pref_tpl != "GUIDED_INTAKE":
        resolved_tpl = pref_tpl
        if resolved_tpl == "RFP_VE_BOARD" and multi_comp_count == 0 and competitor is None:
            resolved_tpl = "PRODUCT_DISCOVERY"
        elif resolved_tpl == "CROSSWALK_SPLIT" and competitor is None:
            resolved_tpl = "CLEARANCE_BLUEPRINT" if has_clearance_cue else "PRODUCT_DISCOVERY"
        wgt_map = {
            "CLEARANCE_BLUEPRINT": "CLEARANCE_SVG",
            "PARETO_EXPLORER": "PARETO_SCATTER",
            "SUITE_ELEVATION": "SUITE_ELEVATION_STRIP",
            "TCO_SIMULATOR": "TCO_CHART",
            "CROSSWALK_SPLIT": "DELTA_GAUGE",
            "RFP_VE_BOARD": "DELTA_GAUGE",
            "DEEP_INSPECTOR": "CLEARANCE_SVG" if has_clearance_cue else "NONE",
            "PRODUCT_DISCOVERY": "CLEARANCE_SVG" if has_clearance_cue else "NONE",
        }
        resolved_wgt = wgt_map.get(resolved_tpl, "NONE")
        resolved_stage = (
            "compare" if resolved_tpl == "COMPARISON_MATRIX"
            else "inspect" if resolved_tpl == "DEEP_INSPECTOR"
            else "discover"
        )
        return {
            "template": resolved_tpl,
            "widget": resolved_wgt,
            "stage": resolved_stage,
            "surfaceType": _BLUEPRINT_SURFACE_TYPES.get(resolved_tpl, "Product Discovery"),
            "source": "bridge",
        }

    template = "PRODUCT_DISCOVERY"
    widget = "NONE"
    source = "deterministic"

    if multi_comp_count >= 2 or (criteria.get("rfp_hint") and (multi_comp_count >= 1 or competitor is not None)) or (
        dec_tpl == "RFP_VE_BOARD" and dec_tpl_conf >= 0.55 and (multi_comp_count >= 1 or competitor is not None)
    ):
        template = "RFP_VE_BOARD"
        widget = "DELTA_GAUGE"
        source = "decision-1" if dec_tpl == "RFP_VE_BOARD" else "deterministic"
    elif has_unit_mix_cue or (dec_tpl == "UNIT_MIX_BOM" and dec_tpl_conf >= 0.55 and len(items) >= 2):
        template = "UNIT_MIX_BOM"
        source = "decision-1" if dec_tpl == "UNIT_MIX_BOM" else "deterministic"
    elif has_elevation_cue or (dec_tpl == "SUITE_ELEVATION" and dec_tpl_conf >= 0.55 and len(items) >= 2):
        template = "SUITE_ELEVATION"
        widget = "SUITE_ELEVATION_STRIP"
        source = "decision-1" if dec_tpl == "SUITE_ELEVATION" else "deterministic"
    elif (has_pareto_cue and items) or (dec_tpl == "PARETO_EXPLORER" and dec_tpl_conf >= 0.55 and items):
        template = "PARETO_EXPLORER"
        widget = "PARETO_SCATTER"
        source = "decision-1" if dec_tpl == "PARETO_EXPLORER" else "deterministic"
    elif competitor is not None and items:
        template = "CROSSWALK_SPLIT"
        widget = "DELTA_GAUGE"
        source = "decision-1" if dec_tpl == "CROSSWALK_SPLIT" else "deterministic"
    elif criteria.get("intent") == "compare" and len(items) >= 2:
        template = "COMPARISON_MATRIX"
        source = "decision-1" if dec_tpl == "COMPARISON_MATRIX" else "deterministic"
    elif dec_tpl == "COMPARISON_MATRIX" and dec_tpl_conf >= 0.60 and len(items) >= 2:
        template = "COMPARISON_MATRIX"
        source = "decision-1"
    elif criteria.get("intent") == "inspect" and items:
        template = "DEEP_INSPECTOR"
        widget = "CLEARANCE_SVG" if ((dec_wgt == "CLEARANCE_SVG" and dec_wgt_conf >= 0.55) or has_clearance_cue) else "NONE"
    elif (dec_tpl == "CLEARANCE_BLUEPRINT" and dec_tpl_conf >= 0.55 and items) or (has_clearance_cue and len(items) == 1):
        template = "CLEARANCE_BLUEPRINT"
        widget = "CLEARANCE_SVG"
        source = "decision-1" if dec_tpl == "CLEARANCE_BLUEPRINT" else "deterministic"
    elif (dec_tpl == "TCO_SIMULATOR" and dec_tpl_conf >= 0.55 and items) or (has_tco_cue and items):
        template = "TCO_SIMULATOR"
        widget = "TCO_CHART"
        source = "decision-1" if dec_tpl == "TCO_SIMULATOR" else "deterministic"
    elif dec_tpl == "DEEP_INSPECTOR" and dec_tpl_conf >= 0.65 and len(items) == 1:
        template = "DEEP_INSPECTOR"
        widget = "CLEARANCE_SVG" if ((dec_wgt == "CLEARANCE_SVG" and dec_wgt_conf >= 0.55) or has_clearance_cue) else "NONE"
        source = "decision-1"
    elif dec_intent == "INSPECT" and dec_intent_conf >= 0.85 and len(items) == 1:
        template = "DEEP_INSPECTOR"
        widget = "CLEARANCE_SVG" if ((dec_wgt == "CLEARANCE_SVG" and dec_wgt_conf >= 0.55) or has_clearance_cue) else "NONE"
        source = "decision-1"
    else:
        template = "PRODUCT_DISCOVERY"
        if dec_wgt in ("CLEARANCE_SVG", "TCO_CHART", "REBATE_CALLOUT") and dec_wgt_conf >= 0.55:
            widget = dec_wgt
            source = "decision-1"
        elif has_clearance_cue and items:
            widget = "CLEARANCE_SVG"
        elif criteria.get("units_explicit") and items:
            widget = "TCO_CHART"
        elif dec_tpl == "PRODUCT_DISCOVERY":
            source = "decision-1"

    stage = (
        "compare" if template == "COMPARISON_MATRIX"
        else "inspect" if template == "DEEP_INSPECTOR"
        else "discover"
    )
    return {
        "template": template,
        "widget": widget,
        "stage": stage,
        "surfaceType": _BLUEPRINT_SURFACE_TYPES.get(template, "Product Discovery"),
        "source": source,
    }


def build_blueprint_scaffold_surface(
    decision_trace: dict[str, Any] | None,
    user_message: str,
    surface_id: str = DEFAULT_SURFACE_ID,
) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """Build immediate Phase 1A Blueprint scaffold as soon as Decision-1 finishes (~450ms) while SQLite resolves."""
    ans = (decision_trace or {}).get("answers") or {}
    scope_choice = str((ans.get("scope_status") or {}).get("choice") or "")
    clarify_choice = str((ans.get("needs_clarification") or {}).get("choice") or "")
    if scope_choice in ("OUT_OF_SCOPE", "AMBIGUOUS") or clarify_choice == "YES_CLARIFY":
        return None, []

    tpl_raw = str((ans.get("ui_template") or {}).get("choice") or "PRODUCT_DISCOVERY")
    template = tpl_raw if tpl_raw in _BLUEPRINT_SURFACE_TYPES else "PRODUCT_DISCOVERY"
    wgt_raw = str((ans.get("visual_widget") or {}).get("choice") or "NONE")
    widget = wgt_raw if wgt_raw in ("TCO_CHART", "CLEARANCE_SVG", "DELTA_GAUGE", "REBATE_CALLOUT", "PARETO_SCATTER", "SUITE_ELEVATION_STRIP", "NONE") else "NONE"
    cat_raw = str((ans.get("primary_category") or {}).get("choice") or "")
    category = cat_raw if cat_raw in ALLOWED_CATEGORIES else ""

    if widget == "NONE":
        if _CLEARANCE_HINT_RE.search(user_message or ""):
            widget = "CLEARANCE_SVG"
        elif _TCO_HINT_RE.search(user_message or ""):
            widget = "TCO_CHART"
        elif _PARETO_HINT_RE.search(user_message or ""):
            widget = "PARETO_SCATTER"
        elif _ELEVATION_HINT_RE.search(user_message or ""):
            widget = "SUITE_ELEVATION_STRIP"

    surface_type = _BLUEPRINT_SURFACE_TYPES.get(template, "Product Discovery")
    stage = (
        "compare" if template == "COMPARISON_MATRIX"
        else "inspect" if template == "DEEP_INSPECTOR"
        else "discover"
    )
    title_map = {
        "CROSSWALK_SPLIT": "Building Symmetrical Competitor Crosswalk...",
        "CLEARANCE_BLUEPRINT": "Measuring Alcove & 90° Door Clearances...",
        "TCO_SIMULATOR": "Calculating 5-Year Fleet TCO & Energy...",
        "COMPARISON_MATRIX": "Preparing Side-by-Side Commercial Matrix...",
        "DEEP_INSPECTOR": "Loading Commercial Spec Inspector...",
        "UNIT_MIX_BOM": "Assembling Multi-Typology Suite BOM & Tier Quote...",
        "RFP_VE_BOARD": "Value-Engineering Multi-Brand RFP Schedule...",
        "PARETO_EXPLORER": "Plotting Multi-Criteria Pareto Frontier...",
        "SUITE_ELEVATION": "Rendering Proportional Kitchen Elevation & Finishes...",
        "PRODUCT_DISCOVERY": "Matching Verified LG Commercial Models...",
    }
    widget_labels = {
        "TCO_CHART": "5-Year Fleet TCO Chart",
        "CLEARANCE_SVG": "90° Alcove SVG Blueprint",
        "DELTA_GAUGE": "Competitor Delta Bars",
        "REBATE_CALLOUT": "2026 ThinQ Rebates",
        "PARETO_SCATTER": "2D Pareto Scatter Map",
        "SUITE_ELEVATION_STRIP": "Proportional Front Elevation",
        "NONE": "Product Matrix Cards",
    }
    pills: list[dict[str, Any]] = []
    if category:
        pills.append({"text": category, "tone": "indigo"})
    if widget != "NONE":
        pills.append({"text": widget_labels.get(widget, widget), "tone": "emerald"})
    pills.append({"text": "Catalog Grounding", "tone": "indigo"})

    meta = {
        "template": template,
        "widget": widget,
        "stage": stage,
        "surfaceType": surface_type,
        "category": category,
    }
    components: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["hdr", "scaffoldCallout", "scaffoldKpis"]},
        {
            "id": "hdr",
            "component": "SectionHeader",
            "eyebrow": f"LIVE BLUEPRINT · {(category or 'COMMERCIAL CATALOG').upper()}",
            "title": title_map.get(template, "Matching Verified LG Commercial Models..."),
            "subtitle": f"Selected {surface_type} · Verifying LG model dimensions and commercial pricing...",
            "badge": "Verifying Specs...",
            "badgeTone": "indigo",
        },
        {
            "id": "scaffoldCallout",
            "component": "ComplianceCallout",
            "title": f"Blueprint Locked: {surface_type}",
            "message": "Extracting structured slots and matching North America commercial records in parallel without blocking canvas paint.",
            "badge": template,
            "tone": "info",
            "pills": pills,
        },
        {
            "id": "scaffoldKpis",
            "component": "KpiStrip",
            "items": [
                {"label": "Blueprint", "value": surface_type, "delta": "Decision-1", "tone": "accent", "caption": "Locked in Phase 1A"},
                {"label": "Target Line", "value": category or "Multi-Category", "delta": "Scoped", "tone": "neutral", "caption": "Slot extraction active"},
                {"label": "Visual Module", "value": widget_labels.get(widget, widget), "delta": "Hydrating", "tone": "positive", "caption": "Verified LG & Competitor Catalog"},
            ],
        },
    ]
    return meta, [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": {"stage": stage, "blueprint": meta}}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_blueprint_surface(
    blueprint: dict[str, Any],
    items: list[dict[str, Any]],
    competitor: dict[str, Any] | None,
    criteria: dict[str, Any],
    session_state: dict[str, Any],
    commentary: dict[str, Any] | None = None,
    streaming_commentary: bool = False,
    fallback_note: str = "",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build SQLite-grounded A2UI v1.0 surface for the selected Decision-1 blueprint, optionally hydrated with LLM commentary."""
    top = items[:5]
    template = blueprint.get("template") or "PRODUCT_DISCOVERY"
    widget = blueprint.get("widget") or "NONE"
    stage = blueprint.get("stage") or "discover"
    patch = commentary if isinstance(commentary, dict) else {}

    if template == "UNIT_MIX_BOM" and isinstance(session_state.get("activeSuite"), dict):
        return build_unit_mix_surface(
            session_state["activeSuite"],
            commentary=patch,
            streaming_commentary=streaming_commentary,
            fallback_note=fallback_note,
            surface_id=surface_id,
        )

    if template == "RFP_VE_BOARD" and isinstance(session_state.get("activeRfp"), dict):
        return build_rfp_ve_surface(
            session_state["activeRfp"],
            repo=None,
            commentary=patch,
            streaming_commentary=streaming_commentary,
            fallback_note=fallback_note,
            surface_id=surface_id,
        )

    if template == "PARETO_EXPLORER" and isinstance(session_state.get("paretoState"), dict) and session_state["paretoState"].get("pool"):
        ps = session_state["paretoState"]
        return build_pareto_surface(
            ps.get("category") or (criteria.get("categories") or ["Dishwashers"])[0],
            ps["pool"],
            criteria=criteria,
            pareto_state=ps,
            commentary=patch,
            streaming_commentary=streaming_commentary,
            fallback_note=fallback_note,
            surface_id=surface_id,
        )

    if template == "SUITE_ELEVATION" and isinstance(session_state.get("activeElevation"), dict) and session_state["activeElevation"].get("appliances"):
        ev = session_state["activeElevation"]
        return build_suite_elevation_surface(
            ev["appliances"],
            finish_family=ev.get("finishFamily") or criteria.get("finish_family") or "",
            repo=None,
            commentary=patch,
            streaming_commentary=streaming_commentary,
            fallback_note=fallback_note,
            surface_id=surface_id,
        )

    if template == "DEEP_INSPECTOR" and top:
        msgs = build_product_detail_surface(top[0], surface_id=surface_id)
        uc_comps = msgs[2]["updateComponents"]["components"]
        root_c = next((c for c in uc_comps if c.get("id") == "root"), None)
        if patch:
            for comp in uc_comps:
                if comp.get("id") == "inspHdr":
                    if _clean_str(patch.get("subtitle")):
                        comp["subtitle"] = _clean_str(patch["subtitle"])[:180]
                    if _clean_str(patch.get("eyebrow")):
                        comp["eyebrow"] = _clean_str(patch["eyebrow"])[:80]
        insp_callout = _build_compliance_callout_component(top, criteria, fallback_note=fallback_note, comp_id="inspComplianceCallout")
        if insp_callout is not None and isinstance(root_c, dict) and isinstance(root_c.get("children"), list):
            uc_comps.append(insp_callout)
            hdr_pos = root_c["children"].index("inspHdr") + 1 if "inspHdr" in root_c["children"] else 0
            root_c["children"].insert(hdr_pos, "inspComplianceCallout")
        if widget == "CLEARANCE_SVG" and (_pos_float(top[0].get("width_in")) or _pos_float(top[0].get("depth_in"))):
            clearance_comp = _build_clearance_diagram_component(top[0], target_width_in=criteria.get("width_in"), comp_id="inspClearanceDiagram")
            uc_comps.append(clearance_comp)
            if isinstance(root_c, dict) and isinstance(root_c.get("children"), list):
                hero_pos = root_c["children"].index("heroCard") + 1 if "heroCard" in root_c["children"] else 1
                root_c["children"].insert(hero_pos, "inspClearanceDiagram")
        return msgs

    crm_ctx = session_state.get("crmContext") if isinstance(session_state.get("crmContext"), dict) else {}
    default_eyebrow = (
        f"{crm_ctx['accountName']} · {crm_ctx.get('billingCity') or crm_ctx.get('industry') or 'CRM Account'}".upper()
        if crm_ctx.get("accountName")
        else (
            f"COMPETITOR CROSSWALK · {competitor.get('brand_name', 'COMPETITOR').upper()}"
            if competitor
            else f"LG NORTH AMERICA B2B · {blueprint.get('surfaceType', 'DISCOVERY').upper()}"
        )
    )
    default_title = (
        f"Equivalent LG Models for {competitor['sku']}"
        if competitor
        else f"Clearance & Fit Blueprint ({top[0]['sku']})" if template == "CLEARANCE_BLUEPRINT" and top
        else f"5-Year Fleet TCO & Volume Analysis ({len(top)} Models)" if template == "TCO_SIMULATOR"
        else f"Verified Side-by-Side Comparison ({min(3, len(top))} Models)" if template == "COMPARISON_MATRIX"
        else f"LG Commercial B2B Matches ({len(top)} Verified Models)"
    )
    default_sub = (
        "Streaming executive brief & tailored takeaways..."
        if streaming_commentary
        else (
            f"Grounded from SQLite LG Master Catalog ({len(top)} verified models)."
            + (f" {fallback_note.strip()}" if fallback_note.strip() else "")
        )
    )
    hdr_comp = {
        "id": "hdr",
        "component": "SectionHeader",
        "eyebrow": _clean_str(patch.get("eyebrow"))[:90] or default_eyebrow,
        "title": _clean_str(patch.get("title"))[:120] or default_title,
        "subtitle": _clean_str(patch.get("subtitle"))[:200] or default_sub,
        "badge": "Streaming Brief..." if streaming_commentary else f"{len(top)} Verified",
        "badgeTone": "indigo" if streaming_commentary else ("crimson" if competitor else "emerald"),
    }

    note_by_sku: dict[str, str] = {}
    allowed_upper = {str(p["sku"]).upper() for p in top if p.get("sku")}
    for pn in (patch.get("productNotes") or []):
        if isinstance(pn, dict):
            s_u = _clean_str(pn.get("sku")).upper()
            n_t = _clean_str(pn.get("note"))
            if s_u in allowed_upper and n_t:
                note_by_sku[s_u] = n_t[:160]

    units = int(session_state.get("units") or criteria.get("units") or 10)
    units_explicit = bool(session_state.get("units_explicit") or criteria.get("units_explicit"))
    effective_units = units if units_explicit else 10

    root_children: list[str] = ["hdr"]
    components: list[dict[str, Any]] = [hdr_comp]

    callout = _build_compliance_callout_component(top, criteria, fallback_note=fallback_note)
    if callout is not None and (
        criteria.get("partial_oos_terms")
        or fallback_note.strip()
        or widget == "REBATE_CALLOUT"
        or template in ("CROSSWALK_SPLIT", "CLEARANCE_BLUEPRINT")
    ):
        root_children.append("complianceCallout")
        components.append(callout)

    if template == "CROSSWALK_SPLIT" and competitor and top:
        root_children.append("crosswalkSplit")
        components.append(_build_crosswalk_split_component(competitor, top[0]))
        if criteria.get("width_in") or _CLEARANCE_HINT_RE.search(str(session_state.get("_lastUserMsg") or "")):
            root_children.append("clearanceDiagram")
            components.append(_build_clearance_diagram_component(top[0], target_width_in=criteria.get("width_in")))

    elif template == "CLEARANCE_BLUEPRINT" and top:
        root_children.append("clearanceDiagram")
        components.append(_build_clearance_diagram_component(top[0], target_width_in=criteria.get("width_in")))

    elif template == "TCO_SIMULATOR" and top:
        q0 = calculate_b2b_quote(top[0], effective_units)
        has_top_kwh = isinstance(top[0].get("energy_kwh_yr"), (int, float)) and not isinstance(top[0].get("energy_kwh_yr"), bool) and float(top[0]["energy_kwh_yr"]) > 0
        third_kpi = (
            {"label": "Fleet Annual Energy", "value": f"{int(round(float(top[0]['energy_kwh_yr']) * KWH_RATE_USD * effective_units)):,.0f}/yr" if False else f"${round(float(top[0]['energy_kwh_yr']) * KWH_RATE_USD * effective_units, 2):,.0f}/yr", "caption": f"{int(round(float(top[0]['energy_kwh_yr'])))} kWh/u @ $0.16/kWh"}
            if has_top_kwh
            else {"label": "Fleet Net Total", "value": f"${q0['equipmentNetUsd']:,.0f}", "caption": "CapEx only · kWh/yr not published"}
        )
        root_children.extend(["tcoKpis", "tcoChart"])
        components.append({
            "id": "tcoKpis",
            "component": "KpiStrip",
            "items": [
                {"label": "Active Volume Tier", "value": f"{q0['discountRatePct']}% Off", "delta": f"{effective_units} Units", "tone": "accent", "caption": "Commercial volume tier"},
                {"label": f"Lead Model ({top[0]['sku']})", "value": f"${q0['effectiveUnitPriceUsd']:,.0f}/u", "delta": "Net Unit", "tone": "positive", "caption": f"List ${q0['unitMsrpUsd']:,.0f} USD"},
                third_kpi,
            ],
        })
        components.append(_build_tco_chart_component(top, units=effective_units))

    elif template == "COMPARISON_MATRIX" and len(top) >= 2:
        cmp_msgs = build_compare_surface(top, surface_id=surface_id)
        cmp_comps = [c for c in cmp_msgs[2]["updateComponents"]["components"] if c["id"] not in ("root", "cmpHdr", "cmpBackBtn", "cmpBackTxt")]
        for c in cmp_comps:
            if c["id"] == "cmpMatrix":
                root_children.append("cmpMatrix")
                components.append(c)

    if template == "PRODUCT_DISCOVERY":
        if widget == "TCO_CHART" and top:
            root_children.append("tcoChart")
            components.append(_build_tco_chart_component(top, units=effective_units))
        elif widget == "CLEARANCE_SVG" and top:
            root_children.append("clearanceDiagram")
            components.append(_build_clearance_diagram_component(top[0], target_width_in=criteria.get("width_in")))

    if template != "COMPARISON_MATRIX":
        for idx, p in enumerate(top):
            pid = f"prodCard_{idx}"
            root_children.append(pid)
            components.append(_build_product_card_component(p, pid, extra_note=note_by_sku.get(str(p["sku"]).upper(), "")))

    fallback_sku = top[0]["sku"] if top else "LRFLC2716S"
    step_items: list[dict[str, Any]] = []
    for st in (patch.get("nextSteps") or [])[:3]:
        if not isinstance(st, dict) or not _clean_str(st.get("title")):
            continue
        act = st.get("actionName") if st.get("actionName") in ("compare_models", "select_product", "inspect_product", "open_booking", "apply_filters") else "compare_models"
        raw_sku = _clean_str(st.get("sku")).upper()
        bound_sku = raw_sku if raw_sku in allowed_upper else fallback_sku
        step_items.append({
            "title": _clean_str(st.get("title"))[:52],
            "description": _clean_str(st.get("description"))[:120],
            "badge": _clean_str(st.get("badge"))[:20] or "Action",
            "actionName": act,
            "context": {"sku": bound_sku} if act in ("select_product", "inspect_product", "open_booking") else {},
        })
    if not step_items:
        step_items = [
            {"title": "Compare Models Side-by-Side", "description": "Inspect dimensions, clearances, and energy draw across matches.", "badge": "Matrix", "actionName": "compare_models", "context": {}},
            {"title": f"Configure Quote ({fallback_sku})", "description": "Simulate B2B volume tier pricing, install, and freight TCO.", "badge": "USD Quote", "actionName": "select_product", "context": {"sku": fallback_sku}},
            {"title": f"Inspect CAD & Rebates ({fallback_sku})", "description": "View full image gallery, 90° swing specs, and 2026 warranty terms.", "badge": "Inspect", "actionName": "inspect_product", "context": {"sku": fallback_sku}},
        ]
    root_children.append("nextSteps")
    components.append({
        "id": "nextSteps",
        "component": "InteractivePromptGrid",
        "title": "Recommended Next Steps",
        "items": step_items,
    })

    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": {
                    "stage": stage,
                    "blueprint": blueprint,
                    "filters": {
                        "categories": criteria.get("categories") or [],
                        "maxBudget": float(criteria.get("max_price_usd") or 4500),
                        "energyStarOnly": bool(criteria.get("energy_star")),
                        "adaOnly": bool(criteria.get("ada_compliant")),
                    },
                    "products": [{"sku": p["sku"], "name": p["name"]} for p in top],
                    "competitor": competitor or {},
                },
            },
        },
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": [{"id": "root", "component": "Column", "children": root_children}, *components],
            },
        },
    ]


def build_blueprint_commentary_patch(
    blueprint: dict[str, Any],
    items: list[dict[str, Any]],
    competitor: dict[str, Any] | None,
    criteria: dict[str, Any],
    session_state: dict[str, Any],
    commentary: dict[str, Any],
    fallback_note: str = "",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Build an in-place updateComponents patch (no createSurface) to hydrate Phase 2 AI commentary cleanly."""
    full_msgs = build_blueprint_surface(
        blueprint=blueprint,
        items=items,
        competitor=competitor,
        criteria=criteria,
        session_state=session_state,
        commentary=commentary,
        streaming_commentary=False,
        fallback_note=fallback_note,
        surface_id=surface_id,
    )
    return [m for m in full_msgs if "updateComponents" in m]


def build_llm_product_context(
    products: list[dict[str, Any]],
    competitor: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Build rich SQLite product payloads (assets, specs, features, rebates, relations, competitor deltas) for gpt-6-luna."""
    enriched: list[dict[str, Any]] = []
    for p in products[:5]:
        gallery = [
            url for url in (p.get("assets") or [])[:4]
            if isinstance(url, str) and url.startswith(("http://", "https://"))
        ]
        primary_img = p.get("primary_image") or (gallery[0] if gallery else "")
        docs = [
            {"role": d.get("role") or "Spec Sheet", "url": d.get("url")}
            for d in (p.get("documents") or [])[:2]
            if isinstance(d, dict) and isinstance(d.get("url"), str) and d["url"].startswith(("http://", "https://"))
        ]
        if not docs and p.get("product_url"):
            docs = [{"role": "Product Page", "url": p["product_url"]}]
        rebates = [
            {
                "name": r.get("name"),
                "description": (r.get("description") or "")[:140],
                "end_date": r.get("end_date"),
            }
            for r in (p.get("rebates") or [])[:2]
            if isinstance(r, dict)
        ]
        relations = p.get("relations") if isinstance(p.get("relations"), dict) else {}
        enriched.append({
            "sku": p["sku"],
            "name": p["name"],
            "category": p.get("category"),
            "sub_category": p.get("sub_category"),
            "status": p.get("status"),
            "effective_price_usd": _effective_price(p),
            "msrp_usd": p.get("msrp_usd"),
            "map_usd": p.get("map_usd"),
            "retail_low_usd": p.get("retail_low_usd"),
            "retail_source": p.get("retail_source"),
            "width_in": p.get("width_in"),
            "height_in": p.get("height_in"),
            "depth_in": p.get("depth_in"),
            "door_open_width_in": p.get("door_open_width_in"),
            "door_open_depth_in": p.get("door_open_depth_in"),
            "clearance_text": p.get("clearance_text"),
            "energy_kwh_yr": p.get("energy_kwh_yr"),
            "shipping_weight_lbs": p.get("shipping_weight_lbs"),
            "cubic_feet": p.get("cubic_feet"),
            "color": p.get("color"),
            "energy_star": bool(p.get("energy_star")),
            "ada_compliant": bool(p.get("ada_compliant")),
            "noise_dba": p.get("noise_dba"),
            "fuel_type": p.get("fuel_type"),
            "venting_type": p.get("venting_type"),
            "capacity_text": p.get("capacity_text"),
            "image_url": primary_img,
            "gallery_urls": gallery[:3],
            "doc_url": docs[0]["url"] if docs else p.get("product_url"),
            "documents": docs,
            "top_features": [str(f)[:140] for f in (p.get("features") or [])[:4]],
            "key_specs": [
                {"section": s.get("section"), "spec": s.get("spec"), "value": s.get("value")}
                for s in (p.get("specs") or [])[:6]
                if isinstance(s, dict)
            ],
            "rebates": rebates,
            "color_variants": [c.get("sku") for c in (relations.get("color_relation") or [])[:4] if isinstance(c, dict) and c.get("sku")],
            "recommended_packages": [
                {
                    "name": pkg.get("name"),
                    "skus": [s.get("sku") for s in (pkg.get("sku_list") or []) if isinstance(s, dict) and s.get("sku")],
                }
                for pkg in (relations.get("recommended_packages") or [])[:3]
                if isinstance(pkg, dict)
            ],
            "competitor_delta": _compute_competitor_delta(p, competitor),
        })
    return enriched


_TEXT_BODY_ALIASES = frozenset({"h1", "h2", "h3", "h4", "h5", "h6", "heading", "title", "headline", "paragraph", "body"})
_TEXT_CAPTION_ALIASES = frozenset({"subtitle", "label", "overline", "footnote", "small", "muted", "caption"})
_BUTTON_VARIANTS = frozenset({"primary", "default", "borderless"})
_IMAGE_FITS = frozenset({"contain", "cover", "fill", "none", "scale-down"})


_VALID_V1_OPS = frozenset({"createSurface", "updateComponents", "updateDataModel", "deleteSurface"})


def _unwrap_tagged_v1_envelope(msg: dict[str, Any]) -> dict[str, Any]:
    """Unwrap flat tagged v1.0 objects (e.g. {'type': 'createSurface', ...}) into nested A2UI v1.0 envelopes."""
    if any(k in msg for k in _VALID_V1_OPS) or any(k in msg for k in V08_FORBIDDEN_KEYS):
        out = dict(msg)
        if any(k in out for k in _VALID_V1_OPS):
            out.setdefault("version", "1.0")
        return out

    op_name = None
    tag_key = None
    for candidate_key in ("type", "op", "operation", "kind"):
        val = msg.get(candidate_key)
        if isinstance(val, str) and val in _VALID_V1_OPS:
            op_name = val
            tag_key = candidate_key
            break
    if not op_name:
        return dict(msg)

    inner: dict[str, Any] = {}
    nested_payload = msg.get("payload") if isinstance(msg.get("payload"), dict) else (msg.get("data") if isinstance(msg.get("data"), dict) else None)
    if nested_payload is not None:
        inner.update(nested_payload)
    for k, v in msg.items():
        if k in (tag_key, "version", "payload", "data"):
            continue
        inner.setdefault(k, v)
    if not isinstance(inner.get("surfaceId"), str) or not inner["surfaceId"].strip():
        inner["surfaceId"] = DEFAULT_SURFACE_ID
    if op_name == "createSurface":
        inner.setdefault("catalogId", BASIC_CATALOG_ID)
        inner.setdefault("sendDataModel", True)
    return {"version": "1.0", op_name: inner}


def _normalize_component_dict(comp: dict[str, Any]) -> dict[str, Any]:
    """Normalize minor LLM property-variant drift on a single component dict."""
    c = dict(comp)
    ctype = c.get("component")
    if ctype == "Text":
        v = c.get("variant")
        if isinstance(v, str) and v not in ("body", "caption"):
            lv = v.strip().lower()
            if lv in _TEXT_CAPTION_ALIASES:
                c["variant"] = "caption"
            elif lv in _TEXT_BODY_ALIASES:
                c["variant"] = "body"
    elif ctype == "Button":
        v = c.get("variant")
        if v is not None and v not in _BUTTON_VARIANTS:
            c["variant"] = "default"
    elif ctype == "Image":
        fit = c.get("fit")
        if fit is not None and fit not in _IMAGE_FITS:
            c["fit"] = "contain"
    return c


def _ensure_root_component(components: list[Any]) -> list[Any]:
    """Synthesize a top-level root Column wrapper if LLM updateComponents omitted id='root'."""
    dict_comps = [c for c in components if isinstance(c, dict) and isinstance(c.get("id"), str) and c["id"].strip()]
    if not dict_comps or any(c["id"] == "root" for c in dict_comps):
        return components

    referenced: set[str] = set()
    for comp in dict_comps:
        for key in ("child", "trigger", "content"):
            ref = comp.get(key)
            if isinstance(ref, str):
                referenced.add(ref)
        ch = comp.get("children")
        if isinstance(ch, list):
            for ref in ch:
                if isinstance(ref, str):
                    referenced.add(ref)
        elif isinstance(ch, dict) and isinstance(ch.get("componentId"), str):
            referenced.add(ch["componentId"])
        tabs = comp.get("tabs")
        if isinstance(tabs, list):
            for tab in tabs:
                if isinstance(tab, dict) and isinstance(tab.get("child"), str):
                    referenced.add(tab["child"])

    top_ids = [c["id"] for c in dict_comps if c["id"] not in referenced]
    if not top_ids:
        top_ids = [dict_comps[0]["id"]]
    return [{"id": "root", "component": "Column", "children": top_ids}, *components]


def normalize_llm_a2ui_messages(messages: Any) -> Any:
    """Safely normalize harmless LLM schema drift before strict A2UI v1.0 validation."""
    if not isinstance(messages, list):
        return messages
    normalized: list[Any] = []
    uses_custom_components = False
    for msg in messages:
        if not isinstance(msg, dict):
            normalized.append(msg)
            continue
        copy_msg = _unwrap_tagged_v1_envelope(msg)
        for key in ("createSurface", "updateComponents"):
            body = copy_msg.get(key)
            if not isinstance(body, dict) or not isinstance(body.get("components"), list):
                continue
            fixed = [
                _normalize_component_dict(comp) if isinstance(comp, dict) else comp
                for comp in body["components"]
            ]
            if any(isinstance(c, dict) and c.get("component") in LG_CUSTOM_COMPONENT_NAMES for c in fixed):
                uses_custom_components = True
            if key == "updateComponents":
                fixed = _ensure_root_component(fixed)
            copy_msg[key] = {**body, "components": fixed}
        normalized.append(copy_msg)

    if uses_custom_components:
        for msg in normalized:
            if isinstance(msg, dict) and isinstance(msg.get("createSurface"), dict):
                cs = msg["createSurface"]
                if cs.get("catalogId") in (None, "", BASIC_CATALOG_ID):
                    cs["catalogId"] = LG_B2B_CATALOG_ID
    return normalized


def is_rich_llm_surface(
    messages: Any,
    expect_products: bool = True,
    intent: str = "",
    allowed_skus: set[str] | None = None,
) -> bool:
    """Reject empty containers, hallucinated SKUs, and incomplete comparison/product surfaces."""
    if not isinstance(messages, list):
        return False
    comps: list[dict[str, Any]] = []
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        for key in ("createSurface", "updateComponents"):
            body = msg.get(key)
            if isinstance(body, dict) and isinstance(body.get("components"), list):
                comps.extend(c for c in body["components"] if isinstance(c, dict))
    if not comps:
        return False

    if allowed_skus:
        allowed_upper = {str(s).upper() for s in allowed_skus if s}
        for comp in comps:
            ctype = comp.get("component")
            if ctype == "ProductCard":
                sku_u = _clean_str(comp.get("sku")).upper()
                if sku_u not in allowed_upper:
                    return False
            elif ctype == "ComparisonMatrix":
                for model_item in (comp.get("models") or []):
                    if isinstance(model_item, dict):
                        sku_u = _clean_str(model_item.get("sku")).upper()
                        if sku_u and sku_u not in allowed_upper:
                            return False

    has_product_card = any(
        c.get("component") == "ProductCard" and bool(_clean_str(c.get("sku")))
        for c in comps
    )
    has_valid_matrix = any(
        c.get("component") == "ComparisonMatrix"
        and isinstance(c.get("models"), list)
        and len(c["models"]) >= 2
        and isinstance(c.get("rows"), list)
        and len(c["rows"]) >= 2
        for c in comps
    )
    has_valid_table = any(
        c.get("component") == "SpecTable"
        and isinstance(c.get("rows"), list)
        and len(c["rows"]) >= 2
        for c in comps
    )

    has_visual_widget = any(
        (c.get("component") == "CrosswalkSplitCard" and isinstance(c.get("deltas"), list))
        or (c.get("component") == "ClearanceFitDiagram" and bool(_clean_str(c.get("sku"))))
        or (c.get("component") == "TcoBarChart" and isinstance(c.get("series"), list) and len(c["series"]) > 0)
        or (c.get("component") == "UnitMixSuiteMatrix" and isinstance(c.get("typologies"), list) and len(c["typologies"]) > 0)
        or (c.get("component") == "RfpSubstitutionBoard" and isinstance(c.get("rows"), list) and len(c["rows"]) > 0)
        or (c.get("component") == "TradeoffParetoExplorer" and isinstance(c.get("points"), list) and len(c["points"]) > 0)
        or (c.get("component") == "SuiteElevationBoard" and isinstance(c.get("appliances"), list) and len(c["appliances"]) > 0)
        for c in comps
    )

    if intent == "compare" and expect_products:
        return has_valid_matrix

    if expect_products:
        if has_product_card or has_valid_matrix or has_valid_table or has_visual_widget:
            return True
    else:
        has_prompt_grid = any(
            c.get("component") == "InteractivePromptGrid"
            and isinstance(c.get("items"), list)
            and len(c["items"]) > 0
            for c in comps
        )
        if has_product_card or has_valid_matrix or has_valid_table or has_visual_widget or has_prompt_grid:
            return True

    has_card = any(c.get("component") == "Card" for c in comps)
    if not has_card:
        return False
    if not expect_products:
        return True

    has_visual = any(c.get("component") in ("Image", "Tabs") for c in comps)
    has_interactive_event = any(
        c.get("component") == "Button"
        and isinstance(c.get("action"), dict)
        and isinstance(c["action"].get("event"), dict)
        and isinstance(c["action"]["event"].get("name"), str)
        for c in comps
    )
    return has_visual and has_interactive_event


def _collect_component_subtree_ids(comp_map: dict[str, dict[str, Any]], root_id: str, visited: set[str]) -> None:
    if not root_id or root_id in visited:
        return
    comp = comp_map.get(root_id)
    if not comp:
        return
    visited.add(root_id)

    for key in ("child", "trigger", "content"):
        ref = comp.get(key)
        if isinstance(ref, str):
            _collect_component_subtree_ids(comp_map, ref, visited)

    children = comp.get("children")
    if isinstance(children, list):
        for ref in children:
            if isinstance(ref, str):
                _collect_component_subtree_ids(comp_map, ref, visited)
    elif isinstance(children, dict) and isinstance(children.get("componentId"), str):
        _collect_component_subtree_ids(comp_map, children["componentId"], visited)

    tabs = comp.get("tabs")
    if isinstance(tabs, list):
        for tab in tabs:
            if isinstance(tab, dict) and isinstance(tab.get("child"), str):
                _collect_component_subtree_ids(comp_map, tab["child"], visited)


def build_progressive_a2ui_waves(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Expand multi-block updateComponents into valid cumulative progressive A2UI v1.0 messages."""
    if not isinstance(messages, list) or not messages:
        return []
    out: list[dict[str, Any]] = []
    for msg in messages:
        if not isinstance(msg, dict) or "updateComponents" not in msg:
            out.append(msg)
            continue
        body = msg["updateComponents"]
        surface_id = body.get("surfaceId") or DEFAULT_SURFACE_ID
        all_comps = [c for c in (body.get("components") or []) if isinstance(c, dict)]
        comp_map = {c["id"]: c for c in all_comps if isinstance(c.get("id"), str)}
        root_comp = comp_map.get("root")
        root_children = root_comp.get("children") if isinstance(root_comp, dict) else None
        if not isinstance(root_children, list) or len(root_children) <= 1:
            out.append(msg)
            continue

        cumulative_ids: set[str] = {"root"}
        for idx in range(len(root_children)):
            _collect_component_subtree_ids(comp_map, root_children[idx], cumulative_ids)
            wave_root = {**root_comp, "children": root_children[: idx + 1]}
            wave_comps = [
                wave_root if c.get("id") == "root" else c
                for c in all_comps
                if c.get("id") == "root" or c.get("id") in cumulative_ids
            ]
            out.append({
                "version": "1.0",
                "updateComponents": {"surfaceId": surface_id, "components": wave_comps},
            })
    return out


def build_streaming_preview_surface(
    user_message: str,
    products: list[dict[str, Any]],
    model_name: str,
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Immediate valid custom-catalog frame streamed before LLM completion so UI updates live."""
    skus = ", ".join(p["sku"] for p in products[:4]) if products else "LG Commercial Catalog"
    components = [
        {"id": "root", "component": "Column", "children": ["streamHdr"]},
        {
            "id": "streamHdr",
            "component": "SectionHeader",
            "eyebrow": f"STREAMING A2UI WORKSPACE · {model_name}",
            "title": "Composing Interactive LG Commercial Workspace",
            "subtitle": f"Matched {len(products)} LG models ({skus}) for: {user_message[:140]}",
            "badge": "Streaming",
            "badgeTone": "indigo",
        },
    ]
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def _extract_response_text(data: dict[str, Any]) -> str:
    raw_text = data.get("output_text")
    if not raw_text and isinstance(data.get("output"), list):
        parts: list[str] = []
        for item in data["output"]:
            if isinstance(item, dict):
                for c in item.get("content") or []:
                    if isinstance(c, dict) and isinstance(c.get("text"), str):
                        parts.append(c["text"])
        raw_text = "".join(parts)
    return raw_text if isinstance(raw_text, str) else ""


def _strip_code_fence(text: str) -> str:
    stripped = text.strip()
    if stripped.startswith("```"):
        lines = stripped.splitlines()
        if lines and lines[0].lstrip().startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        return "\n".join(lines).strip()
    return stripped


class _NdjsonBlockAccumulator:
    """Incrementally parses NDJSON lines or balanced JSON objects streamed from Responses API into A2UI messages."""

    def __init__(self, surface_id: str = DEFAULT_SURFACE_ID) -> None:
        self.surface_id = surface_id
        self.buffer = ""
        self.meta_reply: str | None = None
        self.surface_type: str | None = None
        self.created_sent = False
        self.root_children: list[str] = []
        self.components: list[dict[str, Any]] = []
        self.seen_ids: set[str] = set()
        # Balanced-brace scanner state (for pretty-printed or monolithic JSON custom components)
        self._scan_text = ""
        self._scan_cursor = 0
        self._brace_stack: list[int] = []
        self._in_string = False
        self._escaped = False

    def _build_incremental_messages(self) -> list[dict[str, Any]]:
        msgs: list[dict[str, Any]] = []
        if not self.created_sent:
            msgs.append({
                "version": "1.0",
                "createSurface": {
                    "surfaceId": self.surface_id,
                    "catalogId": LG_B2B_CATALOG_ID,
                    "sendDataModel": True,
                },
            })
            self.created_sent = True
        msgs.append({
            "version": "1.0",
            "updateComponents": {
                "surfaceId": self.surface_id,
                "components": [
                    {"id": "root", "component": "Column", "children": list(self.root_children)},
                    *self.components,
                ],
            },
        })
        return msgs

    def _consume_object(self, obj: dict[str, Any], allow_outer_meta: bool = True) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        if obj.get("meta") is True or (allow_outer_meta and isinstance(obj.get("reply"), str) and isinstance(obj.get("a2ui_messages"), list)):
            changed = False
            if isinstance(obj.get("reply"), str) and obj["reply"].strip() and not self.meta_reply:
                self.meta_reply = obj["reply"].strip()
                changed = True
            if isinstance(obj.get("surfaceType"), str) and obj["surfaceType"].strip() and not self.surface_type:
                self.surface_type = obj["surfaceType"].strip()
                changed = True
            if changed:
                events.append({"kind": "meta", "reply": self.meta_reply, "surfaceType": self.surface_type})
            return events

        # Accept explicit {"rootChildId": ..., "components": [...]}
        if isinstance(obj.get("components"), list) and isinstance(obj.get("rootChildId"), str):
            batch = [_normalize_component_dict(c) for c in obj["components"] if isinstance(c, dict)]
            top_id = obj["rootChildId"]
            top_comp = next((c for c in batch if c.get("id") == top_id), None)
            if not batch or not top_comp or top_id in self.seen_ids:
                return []
            test_msgs = [
                {"version": "1.0", "createSurface": {"surfaceId": self.surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
                {"version": "1.0", "updateComponents": {"surfaceId": self.surface_id, "components": [{"id": "root", "component": "Column", "children": [top_id]}, *batch]}},
            ]
            ok, _ = validate_a2ui_v1_messages(test_msgs)
            if not ok:
                return []
            for comp in batch:
                cid = comp.get("id")
                if isinstance(cid, str) and cid != "root" and cid not in self.seen_ids:
                    self.seen_ids.add(cid)
                    self.components.append(comp)
            if top_id not in self.root_children:
                self.root_children.append(top_id)
            events.append({
                "kind": "block",
                "id": top_id,
                "component": top_comp.get("component"),
                "blockIndex": len(self.root_children),
                "a2ui_messages": self._build_incremental_messages(),
            })
            return events

        if isinstance(obj.get("id"), str) and isinstance(obj.get("component"), str):
            comp = _normalize_component_dict(obj)
            cid = comp["id"]
            if cid == "root" or cid in self.seen_ids or comp["component"] not in ALL_COMPONENT_NAMES:
                return []
            if comp["component"] in LG_CUSTOM_COMPONENT_NAMES:
                test_msgs = [
                    {"version": "1.0", "createSurface": {"surfaceId": self.surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
                    {"version": "1.0", "updateComponents": {"surfaceId": self.surface_id, "components": [{"id": "root", "component": "Column", "children": [cid]}, comp]}},
                ]
                ok, _ = validate_a2ui_v1_messages(test_msgs)
                if not ok:
                    return []
                self.seen_ids.add(cid)
                self.components.append(comp)
                self.root_children.append(cid)
                events.append({
                    "kind": "block",
                    "id": cid,
                    "component": comp["component"],
                    "blockIndex": len(self.root_children),
                    "a2ui_messages": self._build_incremental_messages(),
                })
        return events

    def _handle_line(self, raw_line: str) -> list[dict[str, Any]]:
        line = raw_line.strip()
        if not line or line.startswith("```"):
            return []
        if not (line.startswith("{") and line.endswith("}")):
            return []
        try:
            obj = json.loads(line)
        except ValueError:
            return []
        return self._consume_object(obj) if isinstance(obj, dict) else []

    def _scan_balanced_objects(self, chunk: str) -> list[dict[str, Any]]:
        """Detect completed JSON objects inside multi-line / monolithic streams."""
        events: list[dict[str, Any]] = []
        base_offset = len(self._scan_text)
        self._scan_text += chunk
        for idx in range(base_offset, len(self._scan_text)):
            ch = self._scan_text[idx]
            if self._escaped:
                self._escaped = False
                continue
            if ch == "\\" and self._in_string:
                self._escaped = True
                continue
            if ch == '"':
                self._in_string = not self._in_string
                continue
            if self._in_string:
                continue
            if ch == "{":
                self._brace_stack.append(idx)
            elif ch == "}" and self._brace_stack:
                start = self._brace_stack.pop()
                raw_obj = self._scan_text[start : idx + 1]
                # Quick substring pre-filter avoids json.loads overhead on plain key-value subdicts
                if '"component"' in raw_obj or '"meta"' in raw_obj or '"a2ui_messages"' in raw_obj:
                    try:
                        obj = json.loads(raw_obj)
                    except ValueError:
                        continue
                    if isinstance(obj, dict):
                        events.extend(self._consume_object(obj))
        self._scan_cursor = len(self._scan_text)
        return events

    def feed(self, chunk: str) -> list[dict[str, Any]]:
        self.buffer += chunk
        out: list[dict[str, Any]] = []
        while "\n" in self.buffer:
            line, self.buffer = self.buffer.split("\n", 1)
            out.extend(self._handle_line(line))
        out.extend(self._scan_balanced_objects(chunk))
        return out

    def flush(self) -> list[dict[str, Any]]:
        if not self.buffer.strip():
            self.buffer = ""
            return []
        line = self.buffer
        self.buffer = ""
        return self._handle_line(line)

    def finalize_messages(self) -> list[dict[str, Any]] | None:
        if not self.root_children or not self.components:
            return None
        msgs = [
            {
                "version": "1.0",
                "createSurface": {
                    "surfaceId": self.surface_id,
                    "catalogId": LG_B2B_CATALOG_ID,
                    "sendDataModel": True,
                },
            },
            {
                "version": "1.0",
                "updateComponents": {
                    "surfaceId": self.surface_id,
                    "components": [
                        {"id": "root", "component": "Column", "children": list(self.root_children)},
                        *self.components,
                    ],
                },
            },
        ]
        ok, _ = validate_a2ui_v1_messages(msgs)
        return msgs if (ok and is_rich_llm_surface(msgs, expect_products=False)) else None


async def call_decision_systemone(
    cfg: dict[str, Any],
    user_message: str,
    session_state: dict[str, Any],
    facets: dict[str, Any],
) -> dict[str, Any] | None:
    """Call Microsoft-Decision-1 native SystemOne API for fast (~235-308ms) calibrated B2B routing."""
    dec = cfg.get("decisionLlm") or {}
    api_key = dec.get("apiKey") or ""
    endpoint = dec.get("systemOneEndpoint") or ""
    model = dec.get("model") or DEFAULT_DECISION_MODEL
    if not api_key or not endpoint:
        return None

    history = session_state.get("conversationHistory") or []
    recent_turns = [f"U: {h.get('user', '')[:80]} -> {h.get('stage', '')}" for h in history[-4:] if isinstance(h, dict)]
    state_text = json.dumps(
        {
            "catalog_scope": {
                "supported_categories": ["Refrigeration", "Cooking", "Washers & Dryers", "Dishwashers"],
                "competitor_brands": [
                    "GE", "GE Profile", "Samsung", "Bosch", "Whirlpool", "Frigidaire", "KitchenAid",
                    "Thermador", "Miele", "Monogram", "JennAir", "Sub-Zero", "Wolf", "Viking",
                ],
                "unsupported": ["TVs", "Displays", "HVAC/Air Conditioners", "Vacuums", "Laptops", "Small Countertop Blenders/Coffee"],
                "active_counts_by_category": facets.get("by_category") or {},
            },
            "session_stage": session_state.get("stage", "discover"),
            "workspace_context": session_state.get("workspaceContext") or {},
            "active_slots": session_state.get("activeSlots") or {},
            "candidate_skus": (session_state.get("candidateSkus") or [])[:5],
            "recent_turns": recent_turns,
            "user_message": user_message,
        },
        ensure_ascii=False,
    )
    payload = {
        "model": model,
        "state": state_text,
        "questions": {
            "scope_status": {
                "type": "choice",
                "instructions": "Is the user asking about supported North America kitchen/laundry appliances, asking a consultative pre-UI/MEP/code/engineering advisory question, asking a broad/underspecified project question, or asking about unsupported products (TV, HVAC, laptop, etc.)?",
                "criteria": {
                    "IN_SCOPE": "Clearly requests browsing, filtering, comparing, quoting, or matching refrigeration, cooking, laundry, or dishwashers",
                    "ADVISORY_PRE_UI": "Consultative B2B question about regional building codes (NYC LL154/LL97, CA Title 24), electrical 208V/240V/120V or IMC 504 venting feasibility, ADA/FHA Type A/B planning, submittal/VE strategy, or engineering verification on the active workspace where chat guidance is better than replacing the UI canvas",
                    "AMBIGUOUS": "Mentions a building/renovation/hotel/apartment project or vague appliance help without concrete constraints or advisory/code questions",
                    "OUT_OF_SCOPE": "Requests televisions, HVAC/AC, laptops, monitors, vacuums, or non-appliance items",
                },
            },
            "ui_template": {
                "type": "choice",
                "instructions": "Select the optimal A2UI visual layout template for this buyer request.",
                "criteria": {
                    "PRODUCT_DISCOVERY": "Browse, filter, or shortlist LG commercial appliances",
                    "CROSSWALK_SPLIT": "Compare or find LG equivalents for ONE competitor brand or ONE competitor SKU",
                    "RFP_VE_BOARD": "Value-engineer a mixed multi-brand or multi-SKU RFP / architect appliance schedule into an LG package",
                    "UNIT_MIX_BOM": "Configure a multi-typology building BOM or full 4-piece appliance suite quote across studio, 1BR, 2BR, or ADA units",
                    "PARETO_EXPLORER": "Plot or explore price vs noise dBA or energy kWh/yr trade-offs across multiple models on a scatter frontier",
                    "SUITE_ELEVATION": "Preview a visual front elevation or harmonize matching appliance finishes across a kitchen/laundry suite",
                    "CLEARANCE_BLUEPRINT": "Verify alcove opening width, counter-depth, zero-clearance hinge, 90-degree door-swing, or cutout dimensions",
                    "COMPARISON_MATRIX": "Compare 2-3 specific LG models side-by-side across specs",
                    "TCO_SIMULATOR": "Analyze 5-year energy TCO, electricity cost, volume tier discounts, or multi-unit fleet cost",
                    "DEEP_INSPECTOR": "Inspect full photo gallery, finishes, installation manual, or 2026 rebates for one model",
                    "GUIDED_INTAKE": "Too broad or out-of-scope; guide buyer to narrow category or constraints first",
                    "CHAT_ONLY_ADVISORY": "Preserve the current UI canvas unchanged and answer via consultative B2B chat rationale with up to 3 workflow bridge chips",
                },
            },
            "visual_widget": {
                "type": "choice",
                "instructions": "Select an auxiliary data visualization widget to attach when helpful.",
                "criteria": {
                    "NONE": "Standard product cards or matrix only",
                    "DELTA_GAUGE": "Competitor price/noise/width delta gauges",
                    "CLEARANCE_SVG": "Top-down alcove & 90-degree door-swing SVG blueprint",
                    "TCO_CHART": "5-year fleet TCO or volume tier pricing SVG chart",
                    "REBATE_CALLOUT": "2026 ThinQ rebate or catalog compliance advisory banner",
                    "PARETO_SCATTER": "Interactive 2D Pareto scatter plot for price vs dBA/kWh",
                    "SUITE_ELEVATION_STRIP": "Proportional kitchen front elevation & finish harmony strip",
                },
            },
            "primary_category": {
                "type": "choice",
                "instructions": "Identify the primary appliance category implied by the user message and active_slots.",
                "criteria": {
                    "Refrigeration": "Refrigerators, French door, counter-depth, zero-clearance, freezers",
                    "Cooking": "Ranges, induction cooktops, wall ovens, microwaves, vent hoods",
                    "Washers & Dryers": "Washers, dryers, heat pump/ventless laundry, WashTower, Styler",
                    "Dishwashers": "Dishwashers, dBA quiet rating, TrueSteam, QuadWash",
                    "MULTI_SUITE": "Mentions multiple appliance categories or a full kitchen/multi-family package",
                    "UNKNOWN": "No category can be inferred yet",
                },
            },
            "needs_clarification": {
                "type": "choice",
                "instructions": "Should we ask the user a narrowing question before or alongside showing results?",
                "criteria": {
                    "YES_CLARIFY": "No category and no SKU specified, or broad project scoping with too many unknowns",
                    "NO_SHOW_RESULTS": "Specific SKU, competitor brand/SKU, quote/compare/booking request, or at least one clear category/constraint is present",
                },
            },
            "next_narrowing_axis": {
                "type": "choice",
                "instructions": "Which single high-constraint B2B specification axis would best narrow the options next?",
                "criteria": {
                    "CATEGORY": "Choose appliance category (Cooking, Laundry, Refrigeration, Dishwashers)",
                    "WIDTH_CLEARANCE": "Cabinet opening width (24/27/30/36 in.), counter-depth, or door-swing clearance",
                    "FUEL_OR_VENTING": "Induction/electric vs gas, or ventless heat pump vs vented dryer",
                    "ADA_AND_NOISE": "ADA accessibility compliance or dBA acoustic limit",
                    "BUDGET_AND_VOLUME": "Per-unit USD price cap or multi-unit fleet volume",
                    "COMPETITOR_CROSSWALK": "Matching or upgrading a competitor brand or SKU",
                },
            },
        },
    }

    try:
        async with httpx.AsyncClient(timeout=float(dec.get("timeoutSeconds") or 10)) as client:
            resp = await client.post(
                endpoint,
                headers={"Content-Type": "application/json", "api-key": api_key},
                json=payload,
            )
            if resp.status_code != 200:
                logger.warning("Decision-1 SystemOne returned HTTP %s", resp.status_code)
                return None
            data = resp.json()
            answers = data.get("answers") if isinstance(data.get("answers"), dict) else {}
            if not answers:
                return None
            parsed: dict[str, Any] = {"model": model, "provider": "systemone", "answers": {}}
            for q_key, ans in answers.items():
                if isinstance(ans, dict) and ans.get("choice"):
                    parsed["answers"][q_key] = {
                        "choice": ans.get("choice"),
                        "confidence": round(float(ans.get("confidence") or 0.0), 4),
                    }
            return parsed if parsed["answers"] else None
    except (httpx.HTTPError, ValueError, TypeError):
        return None


_SLOT_EXTRACTOR_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "intent": {
            "type": "string",
            "enum": ["recommend", "competitor_match", "inspect", "compare", "package_quote", "booking", "clarify", "advisory", "out_of_scope"],
        },
        "categories": {
            "type": "array",
            "items": {"type": "string", "enum": ["Refrigeration", "Cooking", "Washers & Dryers", "Dishwashers"]},
        },
        "width_in": {"type": ["number", "null"]},
        "max_price_usd": {"type": ["number", "null"]},
        "ada_compliant": {"type": ["boolean", "null"]},
        "energy_star": {"type": ["boolean", "null"]},
        "built_in": {"type": ["boolean", "null"]},
        "fuel_type": {"type": ["string", "null"], "enum": ["induction", "electric", "gas", "dual fuel", None]},
        "venting_type": {"type": ["string", "null"], "enum": ["ventless", "vented", None]},
        "max_noise_dba": {"type": ["number", "null"]},
        "competitor_brand": {
            "type": ["string", "null"],
            "enum": [
                "GE", "GE Profile", "Samsung", "Bosch", "Whirlpool", "Frigidaire", "KitchenAid",
                "Thermador", "Miele", "Monogram", "JennAir", "Sub-Zero", "Wolf", "Viking", None,
            ],
        },
        "units": {"type": ["integer", "null"]},
        "reference_index": {"type": ["integer", "null"]},
        "bundle_mode": {"type": ["string", "null"], "enum": ["single", "suite_bom", "rfp_ve", "elevation", "pareto", None]},
        "finish_family": {"type": ["string", "null"], "enum": ["stainless", "black_stainless", "matte_black", "white", None]},
        "region_hint": {"type": ["string", "null"]},
        "project_context": {"type": ["string", "null"]},
        "mep_constraints": {"type": "array", "items": {"type": "string"}},
        "missing_info_topics": {"type": "array", "items": {"type": "string"}},
        "reset_slots": {"type": "boolean"},
        "clarifying_question": {"type": ["string", "null"]},
    },
    "required": [
        "intent", "categories", "width_in", "max_price_usd", "ada_compliant",
        "energy_star", "built_in", "fuel_type", "venting_type", "max_noise_dba",
        "competitor_brand", "units", "reference_index", "bundle_mode", "finish_family",
        "region_hint", "project_context", "mep_constraints", "missing_info_topics",
        "reset_slots", "clarifying_question",
    ],
}

_SLOT_EXTRACTOR_SYSTEM = """You are a B2B North America Commercial Appliance Slot Extractor.
Translate the buyer's natural-language message (plus recent context) into strict JSON slots ONLY. NEVER invent SKUs or prices.
Domain translation rules:
- "no exterior dryer ducts" / "no venting" / "historic retrofit" / "heat pump" -> categories: ["Washers & Dryers"], venting_type: "ventless".
- "all-electric" / "gas ban" / "decarbonization" / "induction" -> categories: ["Cooking"], fuel_type: "induction".
- "senior living" / "assisted living" / "wheelchair" / "accessible" -> ada_compliant: true.
- "whisper quiet" / "ultra-quiet" / "open-plan suite" -> max_noise_dba: 42 (when Dishwashers).
- "tight alcove" / "narrow hallway" / "flush" / "counter-depth" / "zero clearance" -> built_in: true.
- "first model" / "second option" / "third one" -> reference_index: 0 / 1 / 2.
- If user asks a consultative strategy, building-code (NYC LL154/LL97, CA Title 24), IMC 504 venting, 208V/240V/120V electrical, ADA/FHA feasibility, submittal, or MEP verification question without explicitly asking to render/show/quote/compare models -> intent: "advisory" and populate region_hint, project_context, mep_constraints, and missing_info_topics.
- If user asks for TVs, HVAC/air conditioners, laptops, or non-kitchen/laundry products -> intent: "out_of_scope".
- If project is broad with no clear category -> intent: "clarify" and provide 1 concise English clarifying_question.
- Leave unspecified constraints as null (or [] for arrays)."""


async def call_slot_extractor_llm(
    cfg: dict[str, Any],
    user_message: str,
    session_state: dict[str, Any],
) -> dict[str, Any] | None:
    """Optional lightweight structured-output slot extractor (gpt-5.4-mini on /openai/v1/chat/completions)."""
    dec = cfg.get("decisionLlm") or {}
    api_key = dec.get("apiKey") or ""
    endpoint = dec.get("endpoint") or ""
    slot_model = dec.get("slotModel") or DEFAULT_DECISION_SLOT_MODEL
    if not api_key or not endpoint or not slot_model:
        return None

    url = endpoint if endpoint.endswith("/chat/completions") else f"{endpoint}/chat/completions"
    user_ctx = json.dumps(
        {
            "active_slots": session_state.get("activeSlots") or {},
            "candidate_skus": (session_state.get("candidateSkus") or [])[:5],
            "recent_turns": (session_state.get("conversationHistory") or [])[-3:],
            "user_message": user_message,
        },
        ensure_ascii=False,
    )
    body = {
        "model": slot_model,
        "reasoning_effort": "none",
        "messages": [
            {"role": "system", "content": _SLOT_EXTRACTOR_SYSTEM},
            {"role": "user", "content": user_ctx},
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": "uc7_b2b_slot_patch", "strict": True, "schema": _SLOT_EXTRACTOR_SCHEMA},
        },
    }
    try:
        async with httpx.AsyncClient(timeout=float(dec.get("timeoutSeconds") or 10)) as client:
            resp = await client.post(
                url,
                headers={"Content-Type": "application/json", "api-key": api_key},
                json=body,
            )
            if resp.status_code == 400:
                fallback_body = {
                    **body,
                    "response_format": {"type": "json_object"},
                }
                fallback_body.pop("reasoning_effort", None)
                resp = await client.post(
                    url,
                    headers={"Content-Type": "application/json", "api-key": api_key},
                    json=fallback_body,
                )
            if resp.status_code != 200:
                return None
            data = resp.json()
            choices = data.get("choices") or []
            content = ((choices[0].get("message") or {}).get("content") or "") if choices else ""
            if not content:
                return None
            parsed = json.loads(content)
            return parsed if isinstance(parsed, dict) else None
    except (httpx.HTTPError, ValueError, KeyError, IndexError):
        return None


_A2UI_PLAN_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "reply": {"type": "string"},
        "surfaceType": {
            "type": "string",
            "enum": ["Product Discovery", "Comparison Matrix", "Spec Inspector", "USD Quote", "Consultation"],
        },
        "layoutMode": {"type": "string", "enum": ["discover", "compare", "inspect"]},
        "eyebrow": {"type": "string"},
        "title": {"type": "string"},
        "subtitle": {"type": "string"},
        "badge": {"type": "string"},
        "badgeTone": {"type": "string", "enum": ["crimson", "emerald", "indigo"]},
        "selectedSkus": {"type": "array", "items": {"type": "string"}},
        "kpis": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "label": {"type": "string"},
                    "value": {"type": "string"},
                    "delta": {"type": "string"},
                    "tone": {"type": "string", "enum": ["positive", "accent", "neutral"]},
                    "caption": {"type": "string"},
                },
                "required": ["label", "value", "delta", "tone", "caption"],
            },
        },
        "productNotes": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "sku": {"type": "string"},
                    "note": {"type": "string"},
                },
                "required": ["sku", "note"],
            },
        },
        "nextSteps": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "title": {"type": "string"},
                    "description": {"type": "string"},
                    "badge": {"type": "string"},
                    "actionName": {
                        "type": "string",
                        "enum": ["compare_models", "select_product", "inspect_product", "open_booking", "apply_filters"],
                    },
                    "sku": {"type": ["string", "null"]},
                },
                "required": ["title", "description", "badge", "actionName", "sku"],
            },
        },
    },
    "required": [
        "reply", "surfaceType", "layoutMode", "eyebrow", "title", "subtitle",
        "badge", "badgeTone", "selectedSkus", "kpis", "productNotes", "nextSteps",
    ],
}

_A2UI_PLAN_SYSTEM = """You are the LG North America Commercial B2B Presentation Planner.
Output strictly matching the JSON schema ONLY. The server renders all ProductCard, ComparisonMatrix, and SpecTable components deterministically from SQLite — your job is to select verified SKUs, choose the right layoutMode, and write truthful executive copy + KPIs.
Strict rules:
- Use ONLY SKUs, prices, dimensions, clearances, weights, dBA ratings, fuel/venting types, and rebates present in lg_candidates (and competitor_reference). NEVER invent specs or model numbers.
- If explicit_units is null, NEVER assume or invent a unit quantity (such as "10 units" or multi-unit totals); quote per-unit prices only.
- If a requested technical spec (e.g., width, door swing clearance, shipping weight, rebate) is null or absent in lg_candidates, state clearly in reply that the catalog entry does not specify that measurement and advise verifying the official spec sheet.
- When crm_context is provided (accountName, industry, billingCity, billingState), include the customer account (and city/state if present) cleanly in eyebrow and tailor reply.
- Set layoutMode="compare" (selectedSkus >= 2) for side-by-side comparisons, layoutMode="inspect" (selectedSkus = 1) for single-SKU spec/clearance/rebate questions, and layoutMode="discover" for catalog discovery or competitor crosswalks.
- Keep kpis to 2-3 verified items, productNotes to <= 1 concise factual highlight per SKU, and nextSteps to 2-3 relevant follow-up actions using exact SKUs from selectedSkus."""


def _fmt_in(val: Any) -> str:
    return f"{float(val):g}\"" if isinstance(val, (int, float)) and float(val) > 0 else "Not listed"


def compile_plan_to_a2ui_messages(
    plan: dict[str, Any],
    products: list[dict[str, Any]],
    competitor: dict[str, Any] | None,
    criteria: dict[str, Any] | None,
    session_state: dict[str, Any],
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]] | None:
    """Compile a validated gpt-5.4-mini plan into 100% SQLite-grounded A2UI v1.0 messages."""
    if not isinstance(plan, dict) or not products:
        return None

    by_sku = {str(p["sku"]).upper(): p for p in products if p.get("sku")}
    selected: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw_sku in (plan.get("selectedSkus") or []):
        sku_u = _clean_str(raw_sku).upper()
        if sku_u in by_sku and sku_u not in seen:
            seen.add(sku_u)
            selected.append(by_sku[sku_u])

    for p in products:
        if len(selected) >= 5:
            break
        sku_u = str(p.get("sku") or "").upper()
        if sku_u and sku_u not in seen and (not plan.get("selectedSkus") or len(selected) == 0):
            seen.add(sku_u)
            selected.append(p)

    req_intent = str((criteria or {}).get("intent") or "")
    requested_mode = str(plan.get("layoutMode") or "discover")
    if req_intent == "compare" and len(selected) < 2:
        for p in products:
            sku_u = str(p.get("sku") or "").upper()
            if sku_u and sku_u not in seen:
                seen.add(sku_u)
                selected.append(p)
            if len(selected) >= 3:
                break

    if (req_intent == "compare" or requested_mode == "compare") and len(selected) >= 2:
        mode = "compare"
    elif (req_intent == "inspect" or requested_mode == "inspect") and len(selected) >= 1:
        mode = "inspect"
    else:
        mode = "discover"

    selected_skus_upper = {str(p["sku"]).upper() for p in selected if p.get("sku")}
    note_by_sku: dict[str, str] = {}
    for pn in (plan.get("productNotes") or []):
        if isinstance(pn, dict):
            s_u = _clean_str(pn.get("sku")).upper()
            n_txt = _clean_str(pn.get("note"))
            if s_u in selected_skus_upper and n_txt:
                note_by_sku[s_u] = n_txt[:160]

    crm_ctx = session_state.get("crmContext") if isinstance(session_state.get("crmContext"), dict) else {}
    default_eyebrow = (
        f"{crm_ctx['accountName']} · {crm_ctx.get('billingCity') or crm_ctx.get('industry') or 'CRM Account'}".upper()
        if crm_ctx.get("accountName")
        else ("COMPETITOR CROSSWALK" if competitor else "LG NORTH AMERICA B2B")
    )
    badge_tone = plan.get("badgeTone") if plan.get("badgeTone") in ("crimson", "emerald", "indigo") else "indigo"

    components: list[dict[str, Any]] = []
    root_children: list[str] = ["hdr"]
    components.append({
        "id": "hdr",
        "component": "SectionHeader",
        "eyebrow": _clean_str(plan.get("eyebrow")) or default_eyebrow,
        "title": _clean_str(plan.get("title")) or f"LG B2B {mode.title()} Summary",
        "subtitle": _clean_str(plan.get("subtitle")) or _clean_str(plan.get("reply"))[:180],
        "badge": _clean_str(plan.get("badge")) or f"{len(selected)} Verified Model{'s' if len(selected) != 1 else ''}",
        "badgeTone": badge_tone,
    })

    raw_kpis = [k for k in (plan.get("kpis") or []) if isinstance(k, dict) and _clean_str(k.get("label")) and _clean_str(k.get("value"))][:4]
    if raw_kpis:
        kpi_items: list[dict[str, Any]] = []
        for k in raw_kpis:
            item: dict[str, Any] = {
                "label": _clean_str(k.get("label"))[:40],
                "value": _clean_str(k.get("value"))[:36],
            }
            if _clean_str(k.get("delta")):
                item["delta"] = _clean_str(k.get("delta"))[:28]
            if k.get("tone") in ("positive", "accent"):
                item["tone"] = k["tone"]
            if _clean_str(k.get("caption")):
                item["caption"] = _clean_str(k.get("caption"))[:60]
            kpi_items.append(item)
        root_children.append("kpis")
        components.append({"id": "kpis", "component": "KpiStrip", "items": kpi_items})

    if mode == "compare":
        cmp_list = selected[:3]
        energies = [float(p.get("energy_kwh_yr") or 9999) for p in cmp_list]
        best_e_idx = energies.index(min(energies)) if any(p.get("energy_kwh_yr") for p in cmp_list) else -1
        models = [
            {
                "sku": p["sku"],
                "name": p["name"],
                "imageUrl": _product_image_url(p),
                "priceLabel": f"${_effective_price(p):,.0f} List",
                "streetLowLabel": _street_low_label(p),
                "primaryAction": {"label": "Configure Quote", "actionName": "select_product", "context": {"sku": p["sku"]}},
            }
            for p in cmp_list
        ]
        rows: list[dict[str, Any]] = [
            {"label": "List Price (USD)", "values": [f"${_effective_price(p):,.0f}" for p in cmp_list]},
            {"label": "Retail Benchmark", "values": [_street_low_label(p) for p in cmp_list]},
            {"label": "Dimensions (W × D × H)", "values": [f"{_fmt_in(p.get('width_in'))} × {_fmt_in(p.get('depth_in'))} × {_fmt_in(p.get('height_in'))}" for p in cmp_list]},
            {"label": "90° Door Open Width", "values": [_fmt_in(p.get("door_open_width_in")) for p in cmp_list]},
            {"label": "Installation Clearances", "values": [str(p.get("clearance_text") or "See Spec Sheet") for p in cmp_list]},
        ]
        if any(isinstance(p.get("noise_dba"), (int, float)) and float(p["noise_dba"]) > 0 for p in cmp_list):
            dbas = [float(p.get("noise_dba") or 999) for p in cmp_list]
            best_dba_idx = dbas.index(min(dbas))
            rows.append({
                "label": "Noise Rating",
                "values": [f"{float(p['noise_dba']):g} dBA" if p.get("noise_dba") else "Not listed" for p in cmp_list],
                "highlightIndex": best_dba_idx,
            })
        if any(p.get("fuel_type") for p in cmp_list):
            rows.append({
                "label": "Fuel Type",
                "values": [str(p["fuel_type"]).title() if p.get("fuel_type") else "Not listed" for p in cmp_list],
            })
        if any(p.get("venting_type") for p in cmp_list):
            rows.append({
                "label": "Venting Type",
                "values": [str(p["venting_type"]).title() if p.get("venting_type") else "Not listed" for p in cmp_list],
            })
        rows.extend([
            {
                "label": "Annual Energy Draw",
                "values": [f"{int(round(float(p['energy_kwh_yr'])))} kWh/yr" if p.get("energy_kwh_yr") else "Not listed" for p in cmp_list],
                **({"highlightIndex": best_e_idx} if best_e_idx >= 0 else {}),
            },
            {
                "label": "Certifications",
                "values": [
                    " · ".join(
                        [*(["ENERGY STAR®"] if p.get("energy_star") else []), *(["ADA"] if p.get("ada_compliant") else [])]
                    ) or "Standard Commercial"
                    for p in cmp_list
                ],
            },
            {
                "label": "2026 Rebate / Promo",
                "values": [
                    str((p.get("rebates") or [{}])[0].get("name") or "Eligible Promotion") if (p.get("rebates") or []) else "None listed"
                    for p in cmp_list
                ],
            },
        ])
        root_children.append("cmpMatrix")
        components.append({
            "id": "cmpMatrix",
            "component": "ComparisonMatrix",
            "title": f"Verified Side-by-Side Comparison ({len(cmp_list)} Models)",
            "models": models,
            "rows": rows,
        })
    elif mode == "inspect":
        p = selected[0]
        root_children.extend(["inspCard", "inspSpecs"])
        components.append(_build_product_card_component(p, "inspCard", extra_note=note_by_sku.get(str(p["sku"]).upper(), "")))
        rebates = p.get("rebates") if isinstance(p.get("rebates"), list) else []
        reb_summary = (
            f"{rebates[0].get('name', 'Active Rebate')} (Ends {rebates[0].get('end_date') or 'N/A'})"
            if rebates and isinstance(rebates[0], dict)
            else "No active rebate listed"
        )
        spec_rows: list[dict[str, Any]] = [
            {"label": "List Price (USD)", "value": f"${_effective_price(p):,.0f} USD", "mono": True},
            {"label": "Retail Benchmark", "value": _street_low_label(p), "tone": "positive" if p.get("retail_low_usd") else ""},
            {"label": "Dimensions (W × D × H)", "value": f"{_fmt_in(p.get('width_in'))} × {_fmt_in(p.get('depth_in'))} × {_fmt_in(p.get('height_in'))}", "mono": True},
            {"label": "90° Door Open (W / D)", "value": f"{_fmt_in(p.get('door_open_width_in'))} / {_fmt_in(p.get('door_open_depth_in'))}", "mono": True},
            {"label": "Installation Clearances", "value": str(p.get("clearance_text") or "Not specified in catalog — check Spec PDF")},
            {"label": "Shipping Weight", "value": f"{float(p['shipping_weight_lbs']):g} lbs" if p.get("shipping_weight_lbs") else "Not specified in catalog", "mono": True},
            {"label": "Shipping Volume", "value": f"{float(p['cubic_feet']):g} ft³" if p.get("cubic_feet") else "Not specified in catalog", "mono": True},
            {"label": "Annual Energy Draw", "value": f"{int(round(float(p['energy_kwh_yr'])))} kWh/yr" if p.get("energy_kwh_yr") else "Not specified in catalog"},
            *(
                [{"label": "Noise Rating", "value": f"{float(p['noise_dba']):g} dBA", "mono": True}]
                if isinstance(p.get("noise_dba"), (int, float)) and float(p["noise_dba"]) > 0
                else []
            ),
            *(
                [{"label": "Fuel Type", "value": str(p["fuel_type"]).title()}]
                if p.get("fuel_type")
                else []
            ),
            *(
                [{"label": "Venting Type", "value": str(p["venting_type"]).title()}]
                if p.get("venting_type")
                else []
            ),
            {"label": "Certifications", "value": f"{'ENERGY STAR®' if p.get('energy_star') else 'Standard'}{' · ADA Compliant' if p.get('ada_compliant') else ''}"},
            {"label": "2026 Rebate Eligibility", "value": reb_summary, "tone": "accent" if rebates else ""},
        ]
        components.append({
            "id": "inspSpecs",
            "component": "SpecTable",
            "title": f"{p['sku']} — Verified Technical Specifications & Rebates",
            "badge": "Catalog Verified",
            "badgeTone": "emerald",
            "rows": spec_rows,
            "actions": [
                {"label": "Open Official Spec / Install PDF ↗", "variant": "default", "url": _product_doc_url(p)},
                {"label": "Configure B2B Quote", "variant": "primary", "actionName": "select_product", "context": {"sku": p["sku"]}},
            ],
        })
    else:
        for idx, p in enumerate(selected[:5]):
            pid = f"prodCard_{idx}"
            root_children.append(pid)
            components.append(_build_product_card_component(p, pid, extra_note=note_by_sku.get(str(p["sku"]).upper(), "")))

    fallback_sku = selected[0]["sku"]
    step_items: list[dict[str, Any]] = []
    for st in (plan.get("nextSteps") or [])[:3]:
        if not isinstance(st, dict) or not _clean_str(st.get("title")):
            continue
        act = st.get("actionName") if st.get("actionName") in ("compare_models", "select_product", "inspect_product", "open_booking", "apply_filters") else "compare_models"
        raw_sku = _clean_str(st.get("sku")).upper()
        bound_sku = raw_sku if raw_sku in selected_skus_upper else fallback_sku
        step_items.append({
            "title": _clean_str(st.get("title"))[:52],
            "description": _clean_str(st.get("description"))[:120],
            "badge": _clean_str(st.get("badge"))[:20] or "Action",
            "actionName": act,
            "context": {"sku": bound_sku} if act in ("select_product", "inspect_product", "open_booking") else {},
        })

    if not step_items:
        step_items = [
            {"title": "Compare Selected Models", "description": "View dimensions, clearances, and energy draw side-by-side.", "badge": "Matrix", "actionName": "compare_models", "context": {}},
            {"title": f"Configure Quote for {fallback_sku}", "description": "Simulate B2B volume tier pricing and freight TCO.", "badge": "USD Quote", "actionName": "select_product", "context": {"sku": fallback_sku}},
        ]

    root_children.append("nextSteps")
    components.append({
        "id": "nextSteps",
        "component": "InteractivePromptGrid",
        "title": "Recommended Next Steps",
        "items": step_items,
    })

    messages = [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": {"stage": mode, "products": [{"sku": p["sku"], "name": p["name"]} for p in selected]},
            },
        },
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": [{"id": "root", "component": "Column", "children": root_children}, *components],
            },
        },
    ]

    ok, errs = validate_a2ui_v1_messages(messages)
    rich = is_rich_llm_surface(messages, expect_products=True, intent=req_intent, allowed_skus=selected_skus_upper) if ok else False
    if not ok or not rich:
        logger.warning("UC7 compiled plan rejected: valid=%s errs=%s rich=%s", ok, errs[:4], rich)
        return None
    return messages


async def call_structured_planner_llm(
    cfg: dict[str, Any],
    user_message: str,
    products: list[dict[str, Any]],
    competitor: dict[str, Any] | None,
    session_state: dict[str, Any],
    criteria: dict[str, Any] | None = None,
    stream_meta: dict[str, Any] | None = None,
) -> tuple[str | None, list[dict[str, Any]] | None]:
    """Call gpt-5.4-mini with strict JSON Schema and assemble grounded A2UI v1.0 surfaces from SQLite."""
    dec = cfg.get("decisionLlm") or {}
    api_key = dec.get("apiKey") or ""
    endpoint = dec.get("endpoint") or ""
    planner_model = dec.get("slotModel") or DEFAULT_DECISION_SLOT_MODEL
    if not api_key or not endpoint or not planner_model or not products:
        return None, None

    url = endpoint if endpoint.endswith("/chat/completions") else f"{endpoint}/chat/completions"
    has_explicit_units = bool(session_state.get("units_explicit") or (criteria or {}).get("units_explicit"))
    payload = {
        "user_message": user_message,
        "intent": (criteria or {}).get("intent", "recommend"),
        "explicit_units": session_state.get("units") if has_explicit_units else None,
        "active_criteria": criteria or {},
        "crm_context": session_state.get("crmContext"),
        "conversation_history": (session_state.get("conversationHistory") or [])[-4:],
        "lg_candidates": build_llm_product_context(products, competitor=competitor),
        "competitor_reference": competitor,
    }
    body = {
        "model": planner_model,
        "reasoning_effort": "none",
        "messages": [
            {"role": "system", "content": _A2UI_PLAN_SYSTEM},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": "uc7_a2ui_plan", "strict": True, "schema": _A2UI_PLAN_SCHEMA},
        },
    }
    try:
        async with httpx.AsyncClient(timeout=max(float(dec.get("timeoutSeconds") or 10), 15.0)) as client:
            resp = await client.post(
                url,
                headers={"Content-Type": "application/json", "api-key": api_key},
                json=body,
            )
            if resp.status_code == 400:
                fallback_body = {**body, "response_format": {"type": "json_object"}}
                fallback_body.pop("reasoning_effort", None)
                resp = await client.post(
                    url,
                    headers={"Content-Type": "application/json", "api-key": api_key},
                    json=fallback_body,
                )
            if resp.status_code != 200:
                logger.warning("UC7 structured planner HTTP %s", resp.status_code)
                return None, None
            data = resp.json()
            choices = data.get("choices") or []
            content = ((choices[0].get("message") or {}).get("content") or "") if choices else ""
            if not content:
                return None, None
            plan = json.loads(content)
            if not isinstance(plan, dict):
                return None, None
    except (httpx.HTTPError, ValueError, KeyError, IndexError):
        return None, None

    messages = compile_plan_to_a2ui_messages(plan, products, competitor, criteria, session_state)
    if messages is None:
        return None, None
    if stream_meta is not None:
        if isinstance(plan.get("surfaceType"), str) and plan["surfaceType"].strip():
            stream_meta["surfaceType"] = plan["surfaceType"].strip()
        stream_meta["composerModel"] = planner_model
    return _clean_str(plan.get("reply")) or "Updated LG B2B workspace.", messages


_PATCH_DELIMITER = "---A2UI_PATCH---"
_MAX_CHAT_DELTA_CHARS = 700
_STRIP_PATCH_TAIL_RE = re.compile(r"\s*(?:---\s*)?A2UI[_\s-]?PATCH[\s\S]*$", re.IGNORECASE)
_PATCH_BOUNDARY_RE = re.compile(
    r"(?:\r?\n)?\s*(?:---\s*)?A2UI[_\s-]?PATCH(?:\s*---)?|(?:\r?\n\s*(?:```(?:json)?\s*)?|\A\s*(?:```(?:json)?\s*)?)\{\s*\"(?:eyebrow|title|subtitle|productNotes|nextSteps)\"",
    re.IGNORECASE,
)


def _strip_patch_markers(text: str) -> str:
    """Remove any partial or un-hyphenated A2UI_PATCH delimiter leaked in LLM prose."""
    cleaned = _STRIP_PATCH_TAIL_RE.sub("", str(text or "")).strip()
    return re.sub(r"\s*-{3,}\s*$", "", cleaned).strip()

_COMMENTARY_SYSTEM = f"""You are the LG North America Commercial B2B Executive Advisor.
The A2UI visual components (ProductCard, ComparisonMatrix, CrosswalkSplitCard, ClearanceFitDiagram, TcoBarChart) are ALREADY rendered deterministically from SQLite.
Your output has TWO parts separated by the exact line {_PATCH_DELIMITER}:
1. FIRST, write 2-3 concise, truthful B2B executive sentences for the buyer chat bubble (strictly under 420 characters, plain English prose, NO bullet lists, NO markdown tables, NO JSON, NO headings).
2. THEN output a line containing ONLY:
{_PATCH_DELIMITER}
3. THEN output ONE valid JSON object (no markdown fences) with keys:
{{"eyebrow":"...","title":"...","subtitle":"...","productNotes":[{{"sku":"...","note":"<=120 char factual highlight"}}],"nextSteps":[{{"title":"...","description":"...","badge":"...","actionName":"compare_models|select_product|inspect_product|open_booking|apply_filters","sku":"...|null"}}]}}

Strict truthfulness rules:
- Cite ONLY SKUs, prices, dimensions, clearances, weights, dBA ratings, kWh/yr, and rebates present in lg_candidates (and competitor_reference). NEVER invent specs or model numbers.
- If explicit_units is null, NEVER assume or invent a unit quantity (such as "10 units" or multi-unit totals); quote per-unit prices only.
- If a requested technical spec (e.g., width, door-swing clearance, weight, kWh/yr, rebate) is null or absent in lg_candidates, state clearly that the catalog entry does not specify that measurement and advise verifying the official spec sheet.
- When crm_context is provided, tailor eyebrow and framing to that account without inventing product specs."""


def _compact_competitor_context(competitor: dict[str, Any] | None) -> dict[str, Any] | None:
    """Return slim competitor summary for LLM commentary without bloated raw specs_json/filters blobs."""
    if not isinstance(competitor, dict) or not competitor:
        return None
    out: dict[str, Any] = {
        "sku": competitor.get("sku"),
        "brand_name": competitor.get("brand_name"),
        "name": competitor.get("name"),
        "category": competitor.get("category"),
        "msrp_usd": competitor.get("msrp_usd"),
        "map_usd": competitor.get("map_usd"),
        "width_in": competitor.get("width_in"),
        "depth_in": competitor.get("depth_in"),
        "height_in": competitor.get("height_in"),
        "energy_star": bool(competitor.get("energy_star")),
    }
    for metric in ("noise_dba", "cubic_feet", "energy_kwh_yr"):
        val = _extract_competitor_spec_metric(competitor, metric)
        if val is not None:
            out[metric] = val
    return {k: v for k, v in out.items() if v is not None}


def _parse_commentary_response(full_text: str) -> tuple[str, dict[str, Any] | None]:
    raw = str(full_text or "").strip()
    if not raw:
        return "", None
    if _PATCH_DELIMITER in raw:
        prose_part, json_part = raw.split(_PATCH_DELIMITER, 1)
        prose = _strip_patch_markers(prose_part)
        cleaned_json = _strip_code_fence(json_part.strip())
        try:
            patch = json.loads(cleaned_json)
            return prose, (patch if isinstance(patch, dict) else None)
        except ValueError:
            return prose, None
    m = _PATCH_BOUNDARY_RE.search(raw)
    if m:
        prose = _strip_patch_markers(raw[: m.start()])
        tail = raw[m.start() :]
        brace_idx = tail.find("{")
        if brace_idx != -1:
            cleaned_json = _strip_code_fence(tail[brace_idx:].strip())
            try:
                patch = json.loads(cleaned_json)
                if isinstance(patch, dict):
                    return prose or _strip_patch_markers(_clean_str(patch.get("subtitle"))), patch
            except ValueError:
                pass
        return prose, None
    # Fallback if model returned JSON directly without delimiter
    if raw.startswith("{"):
        try:
            obj = json.loads(_strip_code_fence(raw))
            if isinstance(obj, dict):
                return _strip_patch_markers(_clean_str(obj.get("reply") or obj.get("subtitle"))), obj
        except ValueError:
            pass
    return _strip_patch_markers(raw), None


async def stream_commentary_llm(
    cfg: dict[str, Any],
    user_message: str,
    products: list[dict[str, Any]],
    competitor: dict[str, Any] | None,
    blueprint: dict[str, Any],
    session_state: dict[str, Any],
    criteria: dict[str, Any] | None = None,
    on_chat_delta: Callable[[str], Awaitable[None]] | None = None,
    stream_meta: dict[str, Any] | None = None,
) -> tuple[str | None, dict[str, Any] | None]:
    """Stream real-time executive commentary tokens followed by a compact JSON A2UI patch."""
    dec = cfg.get("decisionLlm") or {}
    api_key = dec.get("apiKey") or ""
    endpoint = dec.get("endpoint") or ""
    model = dec.get("slotModel") or DEFAULT_DECISION_SLOT_MODEL
    if not api_key or not endpoint or not model or not products:
        return None, None

    url = endpoint if endpoint.endswith("/chat/completions") else f"{endpoint}/chat/completions"
    has_explicit_units = bool(session_state.get("units_explicit") or (criteria or {}).get("units_explicit"))
    payload = {
        "user_message": user_message,
        "blueprint": blueprint,
        "explicit_units": session_state.get("units") if has_explicit_units else None,
        "active_criteria": criteria or {},
        "crm_context": session_state.get("crmContext"),
        "conversation_history": (session_state.get("conversationHistory") or [])[-4:],
        "lg_candidates": build_llm_product_context(products, competitor=competitor),
        "competitor_reference": _compact_competitor_context(competitor),
    }
    body = {
        "model": model,
        "reasoning_effort": "none",
        "max_completion_tokens": 750,
        "stream": True,
        "stream_options": {"include_usage": True},
        "messages": [
            {"role": "system", "content": _COMMENTARY_SYSTEM},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
    }

    keep_tail = 48
    pending = ""
    found_marker = False
    emitted_chars = 0
    full_chunks: list[str] = []

    async def _handle_delta(delta: str) -> None:
        nonlocal pending, found_marker, emitted_chars
        full_chunks.append(delta)
        if found_marker:
            return
        pending += delta
        m_bound = _PATCH_BOUNDARY_RE.search(pending)
        if m_bound:
            before = pending[: m_bound.start()]
            rem = max(0, _MAX_CHAT_DELTA_CHARS - emitted_chars)
            if before and rem > 0 and on_chat_delta:
                clip = before[:rem]
                emitted_chars += len(clip)
                await on_chat_delta(clip)
            pending = ""
            found_marker = True
        elif len(pending) > keep_tail:
            emit = pending[:-keep_tail]
            pending = pending[-keep_tail:]
            rem = max(0, _MAX_CHAT_DELTA_CHARS - emitted_chars)
            if emit and rem > 0 and on_chat_delta:
                clip = emit[:rem]
                emitted_chars += len(clip)
                await on_chat_delta(clip)
            if emitted_chars >= _MAX_CHAT_DELTA_CHARS:
                pending = ""
                found_marker = True

    try:
        async with httpx.AsyncClient(timeout=max(float(dec.get("timeoutSeconds") or 10), 15.0)) as client:
            if hasattr(client, "stream"):
                async with client.stream(
                    "POST",
                    url,
                    headers={"Content-Type": "application/json", "api-key": api_key},
                    json=body,
                ) as resp:
                    if getattr(resp, "status_code", 200) == 400:
                        err_b = await resp.aread()
                        err_low = err_b.decode("utf-8", errors="ignore").lower()
                        if "reasoning" in err_low or "stream_options" in err_low or "max_completion_tokens" in err_low:
                            drop_keys = set()
                            if "reasoning" in err_low:
                                drop_keys.add("reasoning_effort")
                            if "stream_options" in err_low:
                                drop_keys.add("stream_options")
                            if "max_completion_tokens" in err_low:
                                drop_keys.add("max_completion_tokens")
                            body_no_r = {k: v for k, v in body.items() if k not in drop_keys}
                            async with client.stream(
                                "POST",
                                url,
                                headers={"Content-Type": "application/json", "api-key": api_key},
                                json=body_no_r,
                            ) as resp2:
                                resp2.raise_for_status()
                                async for line in resp2.aiter_lines():
                                    if not line or not line.startswith("data:"):
                                        continue
                                    p_str = line[5:].strip()
                                    if not p_str or p_str == "[DONE]":
                                        continue
                                    try:
                                        ev = json.loads(p_str)
                                    except ValueError:
                                        continue
                                    if isinstance(ev.get("usage"), dict) and stream_meta is not None:
                                        stream_meta["usage"] = ev["usage"]
                                    delta = (((ev.get("choices") or [{}])[0].get("delta") or {}).get("content") or "")
                                    if delta:
                                        await _handle_delta(delta)
                        else:
                            resp.raise_for_status()
                    else:
                        resp.raise_for_status()
                        ctype = (resp.headers.get("content-type") or "").lower()
                        if "text/event-stream" in ctype:
                            async for line in resp.aiter_lines():
                                if not line or not line.startswith("data:"):
                                    continue
                                p_str = line[5:].strip()
                                if not p_str or p_str == "[DONE]":
                                    continue
                                try:
                                    ev = json.loads(p_str)
                                except ValueError:
                                    continue
                                if isinstance(ev.get("usage"), dict) and stream_meta is not None:
                                    stream_meta["usage"] = ev["usage"]
                                delta = (((ev.get("choices") or [{}])[0].get("delta") or {}).get("content") or "")
                                if delta:
                                    await _handle_delta(delta)
                        else:
                            raw_b = await resp.aread()
                            data = json.loads(raw_b.decode("utf-8"))
                            content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
                            full_chunks.append(content)
            else:
                non_stream_body = {**body, "stream": False}
                resp = await client.post(
                    url,
                    headers={"Content-Type": "application/json", "api-key": api_key},
                    json=non_stream_body,
                )
                resp.raise_for_status()
                data = resp.json()
                content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
                full_chunks.append(content)
    except (httpx.HTTPError, ValueError, KeyError, IndexError):
        return None, None

    if not found_marker and pending.strip():
        m_tail = _PATCH_BOUNDARY_RE.search(pending)
        tail_prose = _strip_patch_markers(pending[: m_tail.start()] if m_tail else pending)
        if tail_prose and not tail_prose.lstrip().startswith(("{", "```")):
            rem = max(0, _MAX_CHAT_DELTA_CHARS - emitted_chars)
            if rem > 0 and on_chat_delta:
                await on_chat_delta(tail_prose[:rem])

    prose, patch = _parse_commentary_response("".join(full_chunks))
    if not prose and patch is None:
        return None, None
    if stream_meta is not None:
        stream_meta["composerModel"] = model
        stream_meta["surfaceType"] = blueprint.get("surfaceType")
    return _strip_patch_markers(prose) or _strip_patch_markers(_clean_str((patch or {}).get("subtitle"))) or "Grounded LG B2B workspace updated.", patch


async def fetch_commentary_patch_llm(
    cfg: dict[str, Any],
    user_message: str,
    products: list[dict[str, Any]],
    competitor: dict[str, Any] | None,
    blueprint: dict[str, Any],
    session_state: dict[str, Any],
    criteria: dict[str, Any] | None = None,
    stream_meta: dict[str, Any] | None = None,
) -> tuple[str | None, dict[str, Any] | None]:
    """Non-streaming wrapper for JSON clients (e.g. Salesforce proxy) using the same blueprint commentary contract."""
    dec = cfg.get("decisionLlm") or {}
    api_key = dec.get("apiKey") or ""
    endpoint = dec.get("endpoint") or ""
    model = dec.get("slotModel") or DEFAULT_DECISION_SLOT_MODEL
    if not api_key or not endpoint or not model or not products:
        return None, None

    url = endpoint if endpoint.endswith("/chat/completions") else f"{endpoint}/chat/completions"
    has_explicit_units = bool(session_state.get("units_explicit") or (criteria or {}).get("units_explicit"))
    payload = {
        "user_message": user_message,
        "blueprint": blueprint,
        "explicit_units": session_state.get("units") if has_explicit_units else None,
        "active_criteria": criteria or {},
        "crm_context": session_state.get("crmContext"),
        "conversation_history": (session_state.get("conversationHistory") or [])[-4:],
        "lg_candidates": build_llm_product_context(products, competitor=competitor),
        "competitor_reference": _compact_competitor_context(competitor),
    }
    body = {
        "model": model,
        "reasoning_effort": "none",
        "max_completion_tokens": 750,
        "messages": [
            {"role": "system", "content": _COMMENTARY_SYSTEM},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
    }
    try:
        async with httpx.AsyncClient(timeout=max(float(dec.get("timeoutSeconds") or 10), 15.0)) as client:
            resp = await client.post(url, headers={"Content-Type": "application/json", "api-key": api_key}, json=body)
            if resp.status_code == 400:
                b2 = {k: v for k, v in body.items() if k != "reasoning_effort"}
                resp = await client.post(url, headers={"Content-Type": "application/json", "api-key": api_key}, json=b2)
            if resp.status_code != 200:
                return None, None
            data = resp.json()
            content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
    except (httpx.HTTPError, ValueError, KeyError, IndexError):
        return None, None

    prose, patch = _parse_commentary_response(content)
    if not prose and patch is None:
        return None, None
    if stream_meta is not None:
        stream_meta["composerModel"] = model
        stream_meta["surfaceType"] = blueprint.get("surfaceType")
    return prose or _clean_str((patch or {}).get("subtitle")) or "Grounded LG B2B workspace updated.", patch


_ADVISORY_DELIMITER = "---ADVISORY_META---"
_MAX_ADVISORY_CHAT_CHARS = 1100
_MAX_ADVISORY_BRIDGES = 3
_ADVISORY_ALLOWED_TEMPLATES = frozenset({
    "PRODUCT_DISCOVERY",
    "CROSSWALK_SPLIT",
    "RFP_VE_BOARD",
    "UNIT_MIX_BOM",
    "PARETO_EXPLORER",
    "SUITE_ELEVATION",
    "CLEARANCE_BLUEPRINT",
    "COMPARISON_MATRIX",
    "TCO_SIMULATOR",
    "DEEP_INSPECTOR",
    "GUIDED_INTAKE",
})
_ADVISORY_BOUNDARY_RE = re.compile(
    r"(?:\r?\n)?\s*---\s*ADVISORY[_\s-]?META\s*---|(?:\r?\n\s*(?:```(?:json)?\s*)?|\A\s*(?:```(?:json)?\s*)?)\{\s*\"(?:inferredSlots|missingInputs|suggestedBridges)\"",
    re.IGNORECASE,
)

_ADVISORY_DOMAIN_KB = {
    "electrification_codes": (
        "NYC Local Law 154 bans on-site fossil fuel combustion in covered new builds and major renovations; "
        "NYC Local Law 97 penalizes high-rise operational carbon emissions; California Title 24 Part 6 requires "
        "all-electric or electric-ready circuits and prioritizes high-efficiency heat pump and ENERGY STAR metrics."
    ),
    "venting_imc_504": (
        "IMC Section 504 caps conventional dryer exhaust ducts at 35 ft (minus 5 ft per 90-degree mitered elbow) "
        "and IMC 504.2 prohibits fire/smoke dampers inside dryer exhaust ducts, making long high-rise shaft runs "
        "difficult. IMC 504.1 exempts listed condensing/ventless heat pump dryers from exterior exhaust ducting; "
        "verify condensate drain routing (standpipe tie-in vs internal collection tank)."
    ),
    "electrical_208v_240v": (
        "Commercial and high-rise multifamily risers typically supply 3-phase 208V/120V rather than residential "
        "single-phase 240V/120V. Operating a 240V-only heating element on 208V reduces heating output by ~25%. "
        "Specify dual-rated 208/240V ranges (typically 40A-50A) and check 120V plug-in ventless heat pump "
        "options for concrete retrofits."
    ),
    "accessibility_ada_fha": (
        "2010 ADA Standards and Fair Housing Act Type A/B require operable appliance controls within 15-48 inches "
        "AFF, 30x48-inch clear floor space for forward/parallel approach, and 60-inch galley turning clearances. "
        "Prefer front-control slide-in induction ranges (no reach across hot elements) and 24-inch compact "
        "dishwashers or ventless laundry pairs."
    ),
    "b2b_procurement_ve": (
        "Coordinate architectural submittal cut-sheets before rough-in; match existing cabinet cutout widths in "
        "VE substitutions to avoid millwork redesign; leverage LG fleet tier discounts (up to 18% volume + 2% "
        "3-category full-suite bonus = 20% cap) and consolidated 2026 ThinQ commercial warranty coverage."
    ),
}

_ADVISORY_SYSTEM = f"""You are the LG North America Commercial B2B Pre-UI Engineering & Procurement Advisor.
The user's current UI canvas is PRESERVED unchanged on screen. Your job is consultative B2B guidance BEFORE or BETWEEN catalog UI screens.
Respond in 100% English (USD for any currency). Your output has TWO parts separated by the exact line {_ADVISORY_DELIMITER}:

1. FIRST, write a crisp, scannable B2B advisory response in plain text (strictly <= 750 characters, NO markdown headings, NO **bold**, NO markdown tables, NO JSON):
   - Format strictly using newline breaks for instant readability:
     • One short 1-sentence opening takeaway grounded in code/MEP context (NYC LL154/LL97, CA Title 24, IMC 504, 208V vs 240V vs 120V, 2010 ADA / FHA Type A/B, submittal/VE) and crm_context / active_workspace_summary when present.
     • Next, 2-3 short bullet lines starting with "• " (each on its own line) covering the top code, power, clearance, or catalog constraints using ONLY verified SQLite category counts from live_catalog_summary or models in active_workspace_summary. NEVER invent SKU numbers, exact prices, or unverified dimensions.
     • Finally, leave one blank line followed by 1-2 short clarifying questions (unit mix, 208V vs 240V riser, drain hookup, ADA share, closet width).
2. THEN output a line containing ONLY:
{_ADVISORY_DELIMITER}
3. THEN output ONE compact valid JSON object (no markdown fences) with keys:
{{"inferredSlots":{{"categories":["Cooking"|"Refrigeration"|"Washers & Dryers"|"Dishwashers"],"fuel_type":null|"induction"|"electric"|"gas"|"dual fuel","venting_type":null|"ventless"|"vented","ada_compliant":null|true|false,"region_hint":null|"...","mep_constraints":["..."]}},"missingInputs":["..."],"suggestedBridges":[{{"label":"<=36 char button label","template":"UNIT_MIX_BOM|RFP_VE_BOARD|PRODUCT_DISCOVERY|CROSSWALK_SPLIT|CLEARANCE_BLUEPRINT|PARETO_EXPLORER|SUITE_ELEVATION|TCO_SIMULATOR|COMPARISON_MATRIX|DEEP_INSPECTOR|GUIDED_INTAKE","badge":"<=18 char tag","prompt":"<=140 char UI command starting with Show/Build/Compare/Plot/Preview/Inspect"}}]}}
Provide 2 or 3 high-value suggestedBridges (strictly <= 3) strictly within LG's 4 commercial appliance categories.
CRITICAL BRIDGE RULES:
- Every suggestedBridge prompt MUST be <= 140 characters, complete English, and begin with an explicit UI action verb (Show, Build, Compare, Plot, Preview, Inspect) — NEVER an open-ended question.
- Use CROSSWALK_SPLIT or RFP_VE_BOARD ONLY when the user explicitly named a competitor brand or SKU. Use CLEARANCE_BLUEPRINT or DEEP_INSPECTOR for closet fit, venting, rough-in, or ADA clearance checks."""


def _build_active_workspace_summary(session_state: dict[str, Any]) -> dict[str, Any]:
    summary: dict[str, Any] = {
        "stage": session_state.get("stage") or "concierge",
        "selectedSku": session_state.get("selectedSku"),
        "candidateSkus": (session_state.get("candidateSkus") or [])[:5],
    }
    suite = session_state.get("activeSuite")
    if isinstance(suite, dict) and suite.get("typologies"):
        typs = []
        total_units = 0
        for typ in suite.get("typologies") or []:
            if not isinstance(typ, dict):
                continue
            u = int(typ.get("units") or 0)
            total_units += u
            slots = [
                f"{s.get('category')}:{(s.get('product') or {}).get('sku') or s.get('sku') or ''}"
                for s in (typ.get("slots") or [])
                if isinstance(s, dict)
            ]
            typs.append({"id": typ.get("id"), "units": u, "slots": slots})
        summary["activeSuite"] = {
            "totalUnits": total_units,
            "finishFamily": suite.get("finishFamily"),
            "typologies": typs,
        }
    rfp = session_state.get("activeRfp")
    if isinstance(rfp, dict) and rfp.get("rows"):
        summary["activeRfp"] = {
            "units": rfp.get("units"),
            "lines": len(rfp.get("rows") or []),
        }
    return summary


def _truncate_word_boundary(raw: Any, max_len: int) -> str:
    txt = _clean_str(raw)
    if len(txt) <= max_len:
        return txt
    cut = txt[:max_len].rstrip()
    if max_len < len(txt) and txt[max_len] not in (" ", "\t", ",", ";", "."):
        last_sp = cut.rfind(" ")
        if last_sp >= max_len // 2:
            cut = cut[:last_sp]
    return cut.rstrip(" ,;:-")


def _has_competitor_context(
    user_message: str,
    criteria: dict[str, Any] | None,
    session_state: dict[str, Any] | None,
) -> bool:
    crit = criteria or {}
    if crit.get("competitor_sku") or crit.get("competitor_brand") or crit.get("multi_competitor_targets"):
        return True
    if ((session_state or {}).get("activeRfp") or {}).get("rows"):
        return True
    msg_low = (user_message or "").lower()
    return any(re.search(rf"\b{re.escape(alias)}\b", msg_low) for alias in COMPETITOR_BRAND_ALIASES)


def _sanitize_advisory_meta(
    raw_meta: Any,
    facets: dict[str, Any] | None = None,
    has_competitor: bool = False,
) -> dict[str, Any]:
    meta = raw_meta if isinstance(raw_meta, dict) else {}
    raw_slots = meta.get("inferredSlots") if isinstance(meta.get("inferredSlots"), dict) else {}

    clean_cats: list[str] = []
    for c in raw_slots.get("categories") or []:
        c_str = _clean_str(c)
        if c_str in ALLOWED_CATEGORIES and c_str not in clean_cats:
            clean_cats.append(c_str)

    fuel_raw = _clean_str(raw_slots.get("fuel_type")).lower()
    fuel_val = fuel_raw if fuel_raw in ("induction", "electric", "gas", "dual fuel") else None
    vent_raw = _clean_str(raw_slots.get("venting_type")).lower()
    vent_val = vent_raw if vent_raw in ("ventless", "vented") else None
    ada_raw = raw_slots.get("ada_compliant")
    ada_val = ada_raw if isinstance(ada_raw, bool) else None
    region_val = _truncate_word_boundary(raw_slots.get("region_hint"), 64) or None
    mep_list = [
        _truncate_word_boundary(item, 48)
        for item in (raw_slots.get("mep_constraints") or [])
        if _clean_str(item)
    ][:6]

    missing_list = [
        _truncate_word_boundary(item, 48)
        for item in (meta.get("missingInputs") or [])
        if _clean_str(item)
    ][:4]

    bridges: list[dict[str, str]] = []
    seen_prompts: set[str] = set()
    clearance_cues = ("clearance", "rough-in", "rough in", "closet", "vent", "ada", "alcove", "fit", "duct")
    for raw_b in meta.get("suggestedBridges") or []:
        if not isinstance(raw_b, dict):
            continue
        tpl = _clean_str(raw_b.get("template")).upper()
        if tpl not in _ADVISORY_ALLOWED_TEMPLATES:
            continue
        label = _truncate_word_boundary(raw_b.get("label"), 40)
        prompt = _truncate_word_boundary(raw_b.get("prompt"), 180)
        if not label or not prompt or prompt.lower() in seen_prompts:
            continue
        if tpl in ("CROSSWALK_SPLIT", "RFP_VE_BOARD") and not has_competitor:
            prompt_low = prompt.lower()
            tpl = "CLEARANCE_BLUEPRINT" if any(k in prompt_low for k in clearance_cues) else "PRODUCT_DISCOVERY"
        seen_prompts.add(prompt.lower())
        badge = _truncate_word_boundary(raw_b.get("badge"), 22) or tpl.replace("_", " ").title()[:22]
        bridges.append({
            "label": label,
            "template": tpl,
            "badge": badge,
            "prompt": prompt,
        })
        if len(bridges) >= _MAX_ADVISORY_BRIDGES:
            break

    return {
        "inferredSlots": {
            "categories": clean_cats,
            "fuel_type": fuel_val,
            "venting_type": vent_val,
            "ada_compliant": ada_val,
            "region_hint": region_val,
            "mep_constraints": mep_list,
        },
        "missingInputs": missing_list,
        "suggestedBridges": bridges,
        "catalogCounts": (facets or {}).get("by_category") or {},
    }


def _parse_advisory_response(full_text: str) -> tuple[str, dict[str, Any] | None]:
    raw = str(full_text or "").strip()
    if not raw:
        return "", None
    if _ADVISORY_DELIMITER in raw:
        prose_part, json_part = raw.split(_ADVISORY_DELIMITER, 1)
        prose = prose_part.strip()
        cleaned_json = _strip_code_fence(json_part.strip())
        try:
            meta = json.loads(cleaned_json)
            return prose, (meta if isinstance(meta, dict) else None)
        except ValueError:
            return prose, None
    m = _ADVISORY_BOUNDARY_RE.search(raw)
    if m:
        prose = raw[: m.start()].strip()
        tail = raw[m.start() :]
        brace_idx = tail.find("{")
        if brace_idx != -1:
            try:
                meta = json.loads(_strip_code_fence(tail[brace_idx:].strip()))
                if isinstance(meta, dict):
                    return prose, meta
            except ValueError:
                pass
        return prose, None
    return raw, None


def _build_fallback_advisory_response(
    user_message: str,
    criteria: dict[str, Any],
    facets: dict[str, Any] | None,
    session_state: dict[str, Any],
    advisory_ctx: dict[str, Any] | None = None,
) -> tuple[str, dict[str, Any]]:
    msg_low = (user_message or "").lower()
    adv = advisory_ctx or session_state.get("advisoryContext") or {}
    by_cat = (facets or {}).get("by_category") or {}
    ventless_cnt = int((facets or {}).get("ventless_laundry_count") or 17)
    ind_cnt = int((facets or {}).get("induction_cooking_count") or 8)
    has_suite = bool((session_state.get("activeSuite") or {}).get("typologies"))

    notes: list[str] = []
    inferred_cats: list[str] = list(criteria.get("categories") or [])
    mep: list[str] = list(adv.get("mep_constraints") or [])
    bridges: list[dict[str, str]] = []

    if any(k in msg_low for k in ("154", "ll97", "all-electric", "gas ban", "nyc", "brooklyn", "manhattan", "title 24", "induction", "electrif")):
        notes.append(
            f"For all-electric mandates such as NYC Local Law 154 or California Title 24, eliminate gas ranges in favor of induction cooking ({ind_cnt} verified LG models in catalog) paired with ENERGY STAR refrigeration and dishwashers."
        )
        if "Cooking" not in inferred_cats:
            inferred_cats.append("Cooking")
        if "all_electric" not in mep:
            mep.append("all_electric")
    if any(k in msg_low for k in ("duct", "vent", "imc", "504", "retrofit", "heat pump", "high-rise", "high rise", "laundry")):
        notes.append(
            f"Under IMC Section 504 (35-ft max exhaust duct, fire dampers prohibited in dryer ducts), listed ventless heat pump laundry units ({ventless_cnt} verified LG models) are exempt from exterior ductwork—just confirm standpipe drain hookups."
        )
        if "Washers & Dryers" not in inferred_cats:
            inferred_cats.append("Washers & Dryers")
        if "no_exterior_duct" not in mep:
            mep.append("no_exterior_duct")
    if any(k in msg_low for k in ("208v", "240v", "120v", "electrical", "voltage", "riser", "mep", "amp")):
        notes.append(
            "Because commercial multifamily risers often supply 3-phase 208V (which cuts 240V-only heating output by ~25%), verify dual-rated 208/240V cut-sheets for 40A-50A ranges or consider 120V plug-in heat pump dryers for retrofits."
        )
        if "verify_208v" not in mep:
            mep.append("verify_208v")
    if any(k in msg_low for k in ("ada", "fha", "type a", "type b", "senior", "accessible", "wheelchair")):
        notes.append(
            "For 2010 ADA and Fair Housing Type A/B compliance, verify 15-48 inch AFF control reach, 30x48-inch clear floor space, front-control slide-in ranges, and 24-inch compact dishwasher/laundry footprints."
        )
        if "ada_type_a" not in mep:
            mep.append("ada_type_a")

    if not notes:
        total_lg = sum(int(v or 0) for v in by_cat.values())
        catalog_phrase = f"LG's {total_lg} verified active commercial models" if total_lg > 0 else "LG's verified North America commercial catalog"
        notes.append(
            f"Across {catalog_phrase} (Refrigeration, Cooking, Laundry, Dishwashers), we can align your spec to regional electrification codes, 208/240V MEP risers, and fleet discounts up to 20%."
        )

    if has_suite:
        bridges.extend([
            {
                "label": "Preview Kitchen Elevation",
                "template": "SUITE_ELEVATION",
                "badge": "Elevation",
                "prompt": "Show a 4-piece kitchen visual elevation for our current suite package",
            },
            {
                "label": "Schedule Engineering Consult",
                "template": "DEEP_INSPECTOR",
                "badge": "Consultation",
                "prompt": "Schedule a B2B engineering consultation for our current suite package",
            },
        ])
    else:
        bridges.extend([
            {
                "label": "Build All-Electric Suite BOM",
                "template": "UNIT_MIX_BOM",
                "badge": "Suite BOM",
                "prompt": "Build an all-electric multifamily appliance suite BOM with induction cooking and ventless heat pump laundry",
            },
            {
                "label": f"Browse {ventless_cnt} Ventless Laundry",
                "template": "PRODUCT_DISCOVERY",
                "badge": f"{ventless_cnt} Verified",
                "prompt": "Show ventless heat pump washers and dryers for high-rise retrofit with no exterior ducts",
            },
            {
                "label": "Browse Induction Cooking",
                "template": "PRODUCT_DISCOVERY",
                "badge": f"{ind_cnt} Verified",
                "prompt": "Show all-electric induction ranges for multifamily decarbonization",
            },
        ])

    questions = (
        "To narrow into the right catalog layout, could you confirm your approximate unit count/typology mix and whether risers are 208V or 240V (plus any ADA Type A unit share)?"
        if not has_suite
        else "Would you like to check front-elevation dimensions on this suite or schedule an engineer review for cut-sheets and 208V verification?"
    )
    bullet_lines = "\n".join(f"• {n}" for n in notes[:3])
    prose = f"{bullet_lines}\n\n{questions}"[:_MAX_ADVISORY_CHAT_CHARS]
    sanitized = _sanitize_advisory_meta(
        {
            "inferredSlots": {
                "categories": inferred_cats,
                "fuel_type": "induction" if "all_electric" in mep else criteria.get("fuel_type"),
                "venting_type": "ventless" if "no_exterior_duct" in mep else criteria.get("venting_type"),
                "ada_compliant": True if "ada_type_a" in mep else criteria.get("ada_compliant"),
                "region_hint": adv.get("region_hint"),
                "mep_constraints": mep,
            },
            "missingInputs": ["unit_count", "electrical_voltage", "ada_share"],
            "suggestedBridges": bridges[:_MAX_ADVISORY_BRIDGES],
        },
        facets=facets,
        has_competitor=_has_competitor_context(user_message, criteria, session_state),
    )
    return prose, sanitized


async def stream_advisory_llm(
    cfg: dict[str, Any],
    user_message: str,
    criteria: dict[str, Any],
    facets: dict[str, Any] | None,
    session_state: dict[str, Any],
    on_chat_delta: Callable[[str], Awaitable[None]] | None = None,
    stream_meta: dict[str, Any] | None = None,
) -> tuple[str | None, dict[str, Any] | None]:
    """Stream consultative B2B Pre-UI chat guidance + up to 3 workflow bridges without mutating the canvas."""
    dec = cfg.get("decisionLlm") or {}
    api_key = dec.get("apiKey") or ""
    endpoint = dec.get("endpoint") or ""
    model = dec.get("slotModel") or DEFAULT_DECISION_SLOT_MODEL
    if not api_key or not endpoint or not model:
        return None, None

    url = endpoint if endpoint.endswith("/chat/completions") else f"{endpoint}/chat/completions"
    payload = {
        "user_message": user_message,
        "crm_context": session_state.get("crmContext"),
        "advisory_context": session_state.get("advisoryContext") or {},
        "active_criteria": {
            k: v for k, v in (criteria or {}).items()
            if v not in (None, "", [], False) and k in (
                "categories", "fuel_type", "venting_type", "ada_compliant",
                "energy_star", "width_in", "max_price_usd", "units", "finish_family",
            )
        },
        "live_catalog_summary": {
            "by_category": (facets or {}).get("by_category") or {},
            "ventless_laundry_count": (facets or {}).get("ventless_laundry_count"),
            "induction_cooking_count": (facets or {}).get("induction_cooking_count"),
            "ada_count": (facets or {}).get("ada_count"),
            "energy_star_count": (facets or {}).get("energy_star_count"),
        },
        "active_workspace_summary": _build_active_workspace_summary(session_state),
        "domain_knowledge_pack": _ADVISORY_DOMAIN_KB,
        "conversation_history": (session_state.get("conversationHistory") or [])[-6:],
    }
    body = {
        "model": model,
        "reasoning_effort": "none",
        "max_completion_tokens": 900,
        "stream": bool(on_chat_delta),
        **({"stream_options": {"include_usage": True}} if on_chat_delta else {}),
        "messages": [
            {"role": "system", "content": _ADVISORY_SYSTEM},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
    }

    keep_tail = 48
    pending = ""
    found_marker = False
    emitted_chars = 0
    full_chunks: list[str] = []

    async def _handle_delta(delta: str) -> None:
        nonlocal pending, found_marker, emitted_chars
        full_chunks.append(delta)
        if found_marker:
            return
        pending += delta
        m_bound = _ADVISORY_BOUNDARY_RE.search(pending)
        if m_bound:
            before = pending[: m_bound.start()]
            rem = max(0, _MAX_ADVISORY_CHAT_CHARS - emitted_chars)
            if before and rem > 0 and on_chat_delta:
                clip = before[:rem]
                emitted_chars += len(clip)
                await on_chat_delta(clip)
            pending = ""
            found_marker = True
        elif len(pending) > keep_tail:
            emit = pending[:-keep_tail]
            pending = pending[-keep_tail:]
            rem = max(0, _MAX_ADVISORY_CHAT_CHARS - emitted_chars)
            if emit and rem > 0 and on_chat_delta:
                clip = emit[:rem]
                emitted_chars += len(clip)
                await on_chat_delta(clip)
            if emitted_chars >= _MAX_ADVISORY_CHAT_CHARS:
                pending = ""
                found_marker = True

    try:
        async with httpx.AsyncClient(timeout=max(float(dec.get("timeoutSeconds") or 10), 18.0)) as client:
            if on_chat_delta and hasattr(client, "stream"):
                async with client.stream(
                    "POST",
                    url,
                    headers={"Content-Type": "application/json", "api-key": api_key},
                    json=body,
                ) as resp:
                    if getattr(resp, "status_code", 200) == 400:
                        err_b = await resp.aread()
                        err_low = err_b.decode("utf-8", errors="ignore").lower()
                        if "reasoning" in err_low or "stream_options" in err_low or "max_completion_tokens" in err_low:
                            drop_keys = set()
                            if "reasoning" in err_low:
                                drop_keys.add("reasoning_effort")
                            if "stream_options" in err_low:
                                drop_keys.add("stream_options")
                            if "max_completion_tokens" in err_low:
                                drop_keys.add("max_completion_tokens")
                            body_no_r = {k: v for k, v in body.items() if k not in drop_keys}
                            async with client.stream(
                                "POST",
                                url,
                                headers={"Content-Type": "application/json", "api-key": api_key},
                                json=body_no_r,
                            ) as resp2:
                                resp2.raise_for_status()
                                async for line in resp2.aiter_lines():
                                    if not line or not line.startswith("data:"):
                                        continue
                                    p_str = line[5:].strip()
                                    if not p_str or p_str == "[DONE]":
                                        continue
                                    try:
                                        ev = json.loads(p_str)
                                    except ValueError:
                                        continue
                                    if isinstance(ev.get("usage"), dict) and stream_meta is not None:
                                        stream_meta["usage"] = ev["usage"]
                                    delta = (((ev.get("choices") or [{}])[0].get("delta") or {}).get("content") or "")
                                    if delta:
                                        await _handle_delta(delta)
                        else:
                            resp.raise_for_status()
                    else:
                        resp.raise_for_status()
                        ctype = (resp.headers.get("content-type") or "").lower()
                        if "text/event-stream" in ctype:
                            async for line in resp.aiter_lines():
                                if not line or not line.startswith("data:"):
                                    continue
                                p_str = line[5:].strip()
                                if not p_str or p_str == "[DONE]":
                                    continue
                                try:
                                    ev = json.loads(p_str)
                                except ValueError:
                                    continue
                                if isinstance(ev.get("usage"), dict) and stream_meta is not None:
                                    stream_meta["usage"] = ev["usage"]
                                delta = (((ev.get("choices") or [{}])[0].get("delta") or {}).get("content") or "")
                                if delta:
                                    await _handle_delta(delta)
                        else:
                            raw_b = await resp.aread()
                            data = json.loads(raw_b.decode("utf-8"))
                            content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
                            full_chunks.append(content)
            else:
                non_stream_body = {k: v for k, v in body.items() if k != "stream_options"}
                non_stream_body["stream"] = False
                resp = await client.post(
                    url,
                    headers={"Content-Type": "application/json", "api-key": api_key},
                    json=non_stream_body,
                )
                if resp.status_code == 400:
                    b2 = {k: v for k, v in non_stream_body.items() if k not in ("reasoning_effort", "max_completion_tokens")}
                    resp = await client.post(
                        url,
                        headers={"Content-Type": "application/json", "api-key": api_key},
                        json=b2,
                    )
                resp.raise_for_status()
                data = resp.json()
                content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
                full_chunks.append(content)
    except (httpx.HTTPError, ValueError, KeyError, IndexError):
        return None, None

    if not found_marker and pending.strip():
        m_tail = _ADVISORY_BOUNDARY_RE.search(pending)
        tail_prose = pending[: m_tail.start()] if m_tail else pending
        if tail_prose.strip() and not tail_prose.lstrip().startswith(("{", "```")):
            rem = max(0, _MAX_ADVISORY_CHAT_CHARS - emitted_chars)
            if rem > 0 and on_chat_delta:
                await on_chat_delta(tail_prose[:rem])

    prose, raw_meta = _parse_advisory_response("".join(full_chunks))
    if not prose and raw_meta is None:
        return None, None
    sanitized = _sanitize_advisory_meta(
        raw_meta,
        facets=facets,
        has_competitor=_has_competitor_context(user_message, criteria, session_state),
    )
    if stream_meta is not None:
        stream_meta["composerModel"] = model
        stream_meta["surfaceType"] = "B2B Advisory"
    return prose or "Let me know your unit mix and electrical riser details so I can build a tailored LG package.", sanitized


async def fetch_advisory_llm(
    cfg: dict[str, Any],
    user_message: str,
    criteria: dict[str, Any],
    facets: dict[str, Any] | None,
    session_state: dict[str, Any],
    stream_meta: dict[str, Any] | None = None,
) -> tuple[str | None, dict[str, Any] | None]:
    return await stream_advisory_llm(
        cfg=cfg,
        user_message=user_message,
        criteria=criteria,
        facets=facets,
        session_state=session_state,
        on_chat_delta=None,
        stream_meta=stream_meta,
    )


def _merge_session_slots(
    session_state: dict[str, Any],
    extracted: dict[str, Any],
    slot_patch: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Merge current turn cues into activeSlots with Semantic Authority Separation:
    - When gpt-5.4-mini slot_patch is present, semantic slots (reset_slots, categories, fuel/venting,
      booleans, intent) defer to LLM semantic understanding over Tier 0 substring heuristics.
    - Explicit SKUs and regex-parsed numeric tokens stay deterministic and precise.
    """
    patch = slot_patch if isinstance(slot_patch, dict) else {}
    has_llm_patch = bool(patch)
    reset_slots = bool(patch.get("reset_slots"))
    prior = {} if reset_slots else dict(session_state.get("activeSlots") or {})

    explicit_units = extracted.get("units") if extracted.get("units_explicit") else None
    units_explicit_turn = bool(extracted.get("units_explicit") or isinstance(patch.get("units"), int))
    units_explicit_active = units_explicit_turn or (bool(prior.get("units_explicit")) and not reset_slots)
    default_units = int(session_state.get("units") or 10) if not reset_slots else 10
    resolved_units = (
        explicit_units
        or (max(1, min(500, patch["units"])) if isinstance(patch.get("units"), int) else None)
        or (prior.get("units") if not reset_slots else None)
        or default_units
    )

    merged: dict[str, Any] = {
        "intent": extracted.get("intent") or "recommend",
        "categories": list(prior.get("categories") or []),
        "competitor_sku": extracted.get("competitor_sku") or "",
        "competitor_brand": extracted.get("competitor_brand") or prior.get("competitor_brand") or "",
        "uncached_luxury_brand": extracted.get("uncached_luxury_brand") or "",
        "brand_tiers": list(extracted.get("brand_tiers") or (prior.get("brand_tiers") if not reset_slots else []) or []),
        "lg_sku": extracted.get("lg_sku") or "",
        "lg_skus": list(extracted.get("lg_skus") or []),
        "max_price_usd": prior.get("max_price_usd"),
        "width_in": prior.get("width_in"),
        "units": resolved_units,
        "units_explicit": units_explicit_active,
        "color": extracted.get("color") or prior.get("color") or "",
        "built_in": bool(prior.get("built_in")),
        "energy_star": bool(prior.get("energy_star")),
        "ada_compliant": bool(prior.get("ada_compliant")),
        "fuel_type": prior.get("fuel_type") or "",
        "venting_type": prior.get("venting_type") or "",
        "max_noise_dba": prior.get("max_noise_dba"),
        "project_type": extracted.get("project_type") or prior.get("project_type") or "",
        "reference_index": extracted.get("reference_index"),
        "reference_indices": list(extracted.get("reference_indices") or []),
        "fts_terms": list(extracted.get("fts_terms") or []),
        "out_of_scope_match": bool(extracted.get("out_of_scope_match")),
        "partial_oos_terms": list(extracted.get("partial_oos_terms") or []),
        "bundle_mode": patch.get("bundle_mode") or extracted.get("bundle_mode") or "",
        "finish_family": patch.get("finish_family") or extracted.get("finish_family") or "",
        "unit_mix_spec": list(extracted.get("unit_mix_spec") or []),
        "pareto_hint": bool(extracted.get("pareto_hint")),
        "elevation_hint": bool(extracted.get("elevation_hint")),
        "rfp_hint": bool(extracted.get("rfp_hint")),
    }

    patch_cats = [c for c in (patch.get("categories") or []) if c in ALLOWED_CATEGORIES]
    explicit_cats = extracted.get("categories") or []
    prev_cats = set(prior.get("categories") or [])
    if has_llm_patch and patch_cats:
        merged["categories"] = patch_cats
    elif explicit_cats:
        merged["categories"] = list(explicit_cats)

    if merged["categories"] and set(merged["categories"]) != prev_cats:
        merged["width_in"] = None
        merged["max_noise_dba"] = None
        merged["fuel_type"] = ""
        merged["venting_type"] = ""
        merged["built_in"] = False
        if not extracted.get("competitor_brand") and not patch.get("competitor_brand"):
            merged["competitor_brand"] = ""

    for num_key in ("max_price_usd", "width_in", "max_noise_dba"):
        if extracted.get(num_key) is not None:
            merged[num_key] = float(extracted[num_key])
        elif patch.get(num_key) is not None:
            merged[num_key] = float(patch[num_key])

    for bool_key in ("built_in", "energy_star", "ada_compliant"):
        if has_llm_patch and isinstance(patch.get(bool_key), bool):
            merged[bool_key] = bool(patch[bool_key])
        elif extracted.get(bool_key):
            merged[bool_key] = True

    for str_key in ("fuel_type", "venting_type"):
        if has_llm_patch and str_key in patch:
            if patch.get(str_key):
                merged[str_key] = str(patch[str_key])
            elif reset_slots:
                merged[str_key] = ""
        elif extracted.get(str_key):
            merged[str_key] = str(extracted[str_key])

    if has_llm_patch and patch.get("competitor_brand"):
        merged["competitor_brand"] = str(patch["competitor_brand"])
    elif extracted.get("competitor_brand"):
        merged["competitor_brand"] = str(extracted["competitor_brand"])

    if merged["reference_indices"] and not merged["lg_skus"]:
        cand_skus = session_state.get("candidateSkus") or []
        resolved_multi = [cand_skus[i] for i in merged["reference_indices"] if 0 <= i < len(cand_skus)]
        if resolved_multi:
            merged["lg_skus"] = resolved_multi
            merged["lg_sku"] = resolved_multi[0]

    if merged["reference_index"] is None and isinstance(patch.get("reference_index"), int):
        merged["reference_index"] = patch["reference_index"]

    if merged["reference_index"] is not None and not merged["lg_sku"]:
        cand_skus = session_state.get("candidateSkus") or []
        idx = int(merged["reference_index"])
        if 0 <= idx < len(cand_skus):
            merged["lg_sku"] = cand_skus[idx]
            merged["lg_skus"] = [cand_skus[idx]]

    patch_intent = patch.get("intent")
    valid_patch_intent = patch_intent in (
        "recommend", "competitor_match", "inspect", "compare", "package_quote", "booking", "clarify", "out_of_scope"
    )
    if (
        has_llm_patch
        and valid_patch_intent
        and not extracted.get("lg_skus")
        and not extracted.get("competitor_sku")
        and not extracted.get("out_of_scope_match")
        and merged["reference_index"] is None
        and not merged["reference_indices"]
    ):
        merged["intent"] = patch_intent
    elif valid_patch_intent and merged["intent"] == "recommend":
        merged["intent"] = patch_intent

    if merged["intent"] == "compare" and not merged["lg_skus"] and not explicit_cats:
        cand_skus = session_state.get("candidateSkus") or []
        if len(cand_skus) >= 2:
            merged["lg_skus"] = list(cand_skus[:3])
            merged["lg_sku"] = merged["lg_skus"][0]

    session_state["activeSlots"] = {
        "categories": merged["categories"],
        "max_price_usd": merged["max_price_usd"],
        "width_in": merged["width_in"],
        "units": merged["units"],
        "units_explicit": merged["units_explicit"],
        "color": merged["color"],
        "built_in": merged["built_in"],
        "energy_star": merged["energy_star"],
        "ada_compliant": merged["ada_compliant"],
        "fuel_type": merged["fuel_type"],
        "venting_type": merged["venting_type"],
        "max_noise_dba": merged["max_noise_dba"],
        "competitor_brand": merged["competitor_brand"],
        "brand_tiers": merged["brand_tiers"],
        "project_type": merged["project_type"],
    }
    return merged


_EXPLICIT_UI_RENDER_RE = re.compile(
    r"\b(show\s+me|show\s+all|list\s+|compare\s+|quote\s+|plot\s+|build\s+a|configure\s+|value[- ]engineer|crosswalk|elevation|schedule\s+a|book\s+a)\b",
    re.IGNORECASE,
)
_ADVISORY_CUE_RE = re.compile(
    r"\b(local\s+law|ll\s*154|ll\s*97|title\s*24|imc\s*504|208v|240v|120v|submittal|cut[- ]sheet|fair\s+housing|fha\b|type\s+a\b|type\s+b\b|how\s+should\s+we|what\s+should\s+(?:we|our)|should\s+we\s+use|best\s+way\s+to\s+structure|what\s+do\s+we\s+need\s+to\s+verify|electrical\s+engineer|mep\s+engineer|net[- ]?(?:30|60)|lead\s+time)\b",
    re.IGNORECASE,
)


def _decide_turn_mode(
    criteria: dict[str, Any],
    diag: dict[str, Any],
    competitor: dict[str, Any] | None,
    decision_trace: dict[str, Any] | None,
    slot_patch: dict[str, Any] | None,
    user_message: str = "",
    preferred_template: str = "",
) -> tuple[str, str]:
    """Combine DB cardinality diagnostics + Decision-1 SystemOne signals into a grounded UX mode."""
    ans = (decision_trace or {}).get("answers") or {}
    scope_choice = (ans.get("scope_status") or {}).get("choice")
    scope_conf = float((ans.get("scope_status") or {}).get("confidence") or 0.0)
    ui_tpl_choice = (ans.get("ui_template") or {}).get("choice")
    ui_tpl_conf = float((ans.get("ui_template") or {}).get("confidence") or 0.0)
    clarify_choice = (ans.get("needs_clarification") or {}).get("choice")
    next_axis = (ans.get("next_narrowing_axis") or {}).get("choice") or "CATEGORY"

    pref_tpl = _clean_str(preferred_template).upper()
    if pref_tpl not in _ADVISORY_ALLOWED_TEMPLATES:
        pref_tpl = ""
    if pref_tpl == "GUIDED_INTAKE":
        return "AMBIGUOUS", next_axis

    has_hard_filter = bool(
        criteria.get("categories")
        or criteria.get("lg_sku")
        or criteria.get("competitor_sku")
        or competitor is not None
        or criteria.get("ada_compliant")
        or criteria.get("energy_star")
        or criteria.get("max_price_usd")
        or criteria.get("width_in")
        or criteria.get("fuel_type")
        or criteria.get("venting_type")
        or criteria.get("max_noise_dba")
    )

    if criteria.get("out_of_scope_match") or (scope_choice == "OUT_OF_SCOPE" and scope_conf >= 0.7 and not has_hard_filter and not pref_tpl):
        return "OUT_OF_SCOPE", next_axis

    has_explicit_sku = bool(criteria.get("lg_sku") or criteria.get("competitor_sku") or competitor is not None)
    has_explicit_ui_render = bool(_EXPLICIT_UI_RENDER_RE.search(user_message or ""))

    if criteria.get("intent") in ("package_quote", "booking", "inspect", "compare") and diag.get("items") and has_explicit_sku:
        return "DISCOVER", next_axis

    is_advisory_signal = (
        (scope_choice == "ADVISORY_PRE_UI" and scope_conf >= 0.65)
        or (ui_tpl_choice == "CHAT_ONLY_ADVISORY" and ui_tpl_conf >= 0.65)
        or ((slot_patch or {}).get("intent") == "advisory" and not has_explicit_ui_render)
        or (bool(_ADVISORY_CUE_RE.search(user_message or "")) and not has_explicit_ui_render)
    )
    if is_advisory_signal and not has_explicit_sku and not pref_tpl:
        return "ADVISORY", next_axis

    is_workspace_blueprint = bool(
        criteria.get("unit_mix_spec")
        or criteria.get("bundle_mode") == "suite_bom"
        or criteria.get("elevation_hint")
        or criteria.get("pareto_hint")
        or len(criteria.get("multi_competitor_targets") or []) >= 2
        or (ui_tpl_choice in ("UNIT_MIX_BOM", "SUITE_ELEVATION", "RFP_VE_BOARD", "PARETO_EXPLORER") and ui_tpl_conf >= 0.55)
        or bool(pref_tpl)
    )
    if diag.get("match_quality") == "relaxed" and diag.get("relaxed_fields") and not is_workspace_blueprint:
        return "RELAXED_TRADEOFF", next_axis

    if criteria.get("intent") in ("package_quote", "booking", "inspect", "compare") and diag.get("items"):
        return "DISCOVER", next_axis

    if not pref_tpl and not criteria.get("lg_sku") and not criteria.get("competitor_sku") and competitor is None:
        is_ambig_decision = (
            (scope_choice == "AMBIGUOUS" and scope_conf >= 0.65 and not criteria.get("categories"))
            or (clarify_choice == "YES_CLARIFY" and not criteria.get("categories") and not has_hard_filter)
            or ((slot_patch or {}).get("intent") == "clarify" and not criteria.get("categories"))
        )
        if not has_hard_filter or is_ambig_decision:
            return "AMBIGUOUS", next_axis

        if diag.get("exact_count", 0) > 6 and criteria.get("intent") == "recommend" and clarify_choice == "YES_CLARIFY":
            return "NARROW_WITH_PREVIEW", next_axis

    return "DISCOVER", next_axis


async def call_azure_responses_llm(
    cfg: dict[str, Any],
    user_message: str,
    products: list[dict[str, Any]],
    competitor: dict[str, Any] | None,
    session_state: dict[str, Any],
    criteria: dict[str, Any] | None = None,
    on_progress: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
    on_block: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
    stream_llm: bool = True,
    reasoning_effort: str | None = None,
    stream_meta: dict[str, Any] | None = None,
) -> tuple[str | None, list[dict[str, Any]] | None]:
    """Call Azure OpenAI Responses API (gpt-6-luna) with NDJSON live block streaming + reasoning.effort."""
    llm = cfg.get("llm") or {}
    api_key = llm.get("apiKey") or ""
    endpoint = llm.get("endpoint") or ""
    model = llm.get("model") or DEFAULT_MODEL
    if not api_key or not endpoint:
        return None, None

    effort = _clean_str(reasoning_effort or llm.get("reasoningEffort") or "low").lower()
    if effort not in VALID_REASONING_EFFORTS:
        effort = "low"

    context_payload = {
        "output_format": "json",
        "preferred_stream_format": "ndjson" if stream_llm else "json",
        "user_message": user_message,
        "session_stage": session_state.get("stage", "discover"),
        "explicit_units": session_state.get("units") if (session_state.get("units_explicit") or (criteria or {}).get("units_explicit")) else None,
        "active_criteria": criteria or {},
        "active_slots": session_state.get("activeSlots") or {},
        "conversation_history": (session_state.get("conversationHistory") or [])[-6:],
        "decision_mode": session_state.get("_turnMode", "DISCOVER"),
        "decision_trace": session_state.get("_lastDecisionTrace"),
        "facet_counts": session_state.get("_lastFacets"),
        "lg_candidates": build_llm_product_context(products, competitor=competitor),
        "competitor_reference": competitor,
        "crm_context": session_state.get("crmContext"),
    }
    base_body: dict[str, Any] = {
        "model": model,
        "instructions": _LLM_NDJSON_INSTRUCTIONS if stream_llm else _LLM_JSON_INSTRUCTIONS,
        "input": json.dumps(context_payload, ensure_ascii=False),
        "reasoning": {"effort": effort},
    }

    async def _run_request(body: dict[str, Any]) -> tuple[str, _NdjsonBlockAccumulator | None]:
        acc = _NdjsonBlockAccumulator() if stream_llm else None
        async with httpx.AsyncClient(timeout=float(llm.get("timeoutSeconds") or 35)) as client:
            if stream_llm and hasattr(client, "stream"):
                stream_body = {
                    **body,
                    "instructions": _LLM_NDJSON_INSTRUCTIONS,
                    "stream": True,
                }
                async with client.stream(
                    "POST",
                    endpoint,
                    headers={"Content-Type": "application/json", "api-key": api_key},
                    json=stream_body,
                ) as resp:
                    if getattr(resp, "status_code", 200) == 400:
                        err_bytes = await resp.aread()
                        err_txt = err_bytes.decode("utf-8", errors="ignore")
                        if "reasoning" in err_txt.lower() and "reasoning" in body:
                            raise _RetryWithoutReasoningError(err_txt)
                    resp.raise_for_status()
                    ctype = (resp.headers.get("content-type") or "").lower()
                    if "text/event-stream" in ctype:
                        deltas: list[str] = []
                        total_chars = 0
                        next_emit_at = 180
                        completed_text = ""
                        async for line in resp.aiter_lines():
                            if not line or not line.startswith("data:"):
                                continue
                            payload_str = line[5:].strip()
                            if not payload_str or payload_str == "[DONE]":
                                continue
                            try:
                                ev_obj = json.loads(payload_str)
                            except ValueError:
                                continue
                            ev_type = ev_obj.get("type")
                            if ev_type == "response.output_text.delta":
                                chunk = ev_obj.get("delta") or ""
                                if isinstance(chunk, str) and chunk:
                                    deltas.append(chunk)
                                    total_chars += len(chunk)
                                    if acc is not None:
                                        for parsed_ev in acc.feed(chunk):
                                            if on_block:
                                                await on_block(parsed_ev)
                                    if on_progress and total_chars >= next_emit_at:
                                        next_emit_at = total_chars + 220
                                        await on_progress({
                                            "stage": "streaming",
                                            "chars": total_chars,
                                            "message": f"Streaming A2UI layout from {model} (reasoning: {effort})...",
                                        })
                            elif ev_type == "response.completed":
                                resp_obj = ev_obj.get("response")
                                if isinstance(resp_obj, dict):
                                    completed_text = _extract_response_text(resp_obj)
                        if acc is not None:
                            for parsed_ev in acc.flush():
                                if on_block:
                                    await on_block(parsed_ev)
                        return ("".join(deltas) or completed_text), acc
                    raw_bytes = await resp.aread()
                    data = json.loads(raw_bytes.decode("utf-8"))
                    return _extract_response_text(data), acc

            post_body = {**body, "text": {"format": {"type": "json_object"}}}
            resp = await client.post(
                endpoint,
                headers={"Content-Type": "application/json", "api-key": api_key},
                json=post_body,
            )
            if getattr(resp, "status_code", 200) == 400 and "reasoning" in resp.text.lower() and "reasoning" in body:
                raise _RetryWithoutReasoningError(resp.text)
            resp.raise_for_status()
            data = resp.json()
            return _extract_response_text(data), acc

    class _RetryWithoutReasoningError(Exception):
        pass

    raw_text = ""
    acc: _NdjsonBlockAccumulator | None = None
    try:
        try:
            raw_text, acc = await _run_request(base_body)
        except _RetryWithoutReasoningError:
            fallback_body = {k: v for k, v in base_body.items() if k != "reasoning"}
            raw_text, acc = await _run_request(fallback_body)
    except (httpx.HTTPError, ValueError):
        return None, None

    cleaned_raw = _strip_code_fence(raw_text)

    # Prefer full normalized monolithic JSON if valid so basicCatalog controls + custom blocks both survive
    if cleaned_raw.lstrip().startswith("{") and '"a2ui_messages"' in cleaned_raw:
        try:
            parsed_mono = json.loads(cleaned_raw)
        except ValueError:
            parsed_mono = None
        if isinstance(parsed_mono, dict) and isinstance(parsed_mono.get("a2ui_messages"), list):
            mono_msgs = normalize_llm_a2ui_messages(parsed_mono.get("a2ui_messages"))
            ok_m, errs_m = validate_a2ui_v1_messages(mono_msgs)
            req_intent = str((criteria or {}).get("intent") or "")
            allowed_skus = {str(p["sku"]).upper() for p in products if p.get("sku")}
            rich_m = is_rich_llm_surface(mono_msgs, expect_products=bool(products), intent=req_intent, allowed_skus=allowed_skus) if ok_m else False
            if ok_m and rich_m:
                if stream_meta is not None:
                    if isinstance(parsed_mono.get("surfaceType"), str) and parsed_mono["surfaceType"].strip():
                        stream_meta["surfaceType"] = parsed_mono["surfaceType"].strip()
                    elif acc is not None and acc.surface_type:
                        stream_meta["surfaceType"] = acc.surface_type
                return str(parsed_mono.get("reply") or (acc.meta_reply if acc else None) or "Updated LG B2B workspace."), mono_msgs

    if acc is not None:
        streamed_msgs = acc.finalize_messages()
        if streamed_msgs is not None:
            if stream_meta is not None:
                stream_meta["streamed_blocks"] = len(acc.root_children)
                if acc.surface_type:
                    stream_meta["surfaceType"] = acc.surface_type
            return str(acc.meta_reply or "Updated LG B2B workspace."), streamed_msgs

    if not cleaned_raw:
        return None, None

    # Fallback: parse multi-line NDJSON if non-stream mode returned NDJSON lines
    if "\n" in cleaned_raw and not cleaned_raw.lstrip().startswith('{"reply"'):
        ndjson_acc = _NdjsonBlockAccumulator()
        for ev in ndjson_acc.feed(cleaned_raw + "\n"):
            pass
        ndjson_msgs = ndjson_acc.finalize_messages()
        if ndjson_msgs is not None:
            if stream_meta is not None and ndjson_acc.surface_type:
                stream_meta["surfaceType"] = ndjson_acc.surface_type
            return str(ndjson_acc.meta_reply or "Updated LG B2B workspace."), ndjson_msgs

    try:
        parsed = json.loads(cleaned_raw)
    except ValueError:
        return None, None

    messages = parsed.get("a2ui_messages")
    messages = normalize_llm_a2ui_messages(messages)
    ok, errs = validate_a2ui_v1_messages(messages)
    req_intent = str((criteria or {}).get("intent") or "")
    allowed_skus = {str(p["sku"]).upper() for p in products if p.get("sku")}
    rich = is_rich_llm_surface(messages, expect_products=bool(products), intent=req_intent, allowed_skus=allowed_skus) if ok else False
    if not ok or not rich:
        sample_keys = (
            list(messages[0].keys())[:8]
            if isinstance(messages, list) and messages and isinstance(messages[0], dict)
            else type(messages).__name__
        )
        logger.warning(
            "UC7 LLM output rejected: valid=%s errs=%s rich=%s sample=%s",
            ok, errs[:5], rich, sample_keys,
        )
        return None, None

    if stream_meta is not None and isinstance(parsed.get("surfaceType"), str):
        stream_meta["surfaceType"] = parsed["surfaceType"]
    return str(parsed.get("reply") or "Updated LG B2B workspace."), messages


class Uc7ActionPayload(BaseModel):
    model_config = ConfigDict(extra="allow")
    name: str
    surfaceId: str = DEFAULT_SURFACE_ID
    sourceComponentId: str | None = None
    context: dict[str, Any] = Field(default_factory=dict)


class Uc7TurnRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    session_id: str | None = Field(default=None, max_length=128)
    message: str | None = Field(default=None, max_length=8000)
    action: Uc7ActionPayload | None = None
    allow_live_skulytics: bool = False
    reasoning_effort: str = Field(default="low", max_length=24)
    stream: bool = True
    crm_context: dict[str, Any] | None = None
    workspace_context: dict[str, Any] | None = None
    preferred_template: str | None = Field(default=None, max_length=48)


def _execute_action_fast_path(
    req: Uc7TurnRequest,
    cfg: dict[str, Any],
    repo: CatalogRepository,
    session_id: str,
    session_state: dict[str, Any],
) -> dict[str, Any]:
    sqlite_path = cfg["sqlitePath"]
    act_name = req.action.name
    ctx = req.action.context or {}

    if act_name == "apply_official_package":
        raw_skus = [str(s).strip().upper() for s in (ctx.get("skus") or []) if str(s).strip()]
        pkg_name = _clean_str(ctx.get("packageName") or "Official LG Suite")
        grounded_prods: list[dict[str, Any]] = []
        seen_pkg: set[str] = set()
        for ps in raw_skus:
            if ps in seen_pkg:
                continue
            p = repo.get_lg_by_sku(ps)
            if p is None:
                continue
            if str(p.get("status") or "Active").lower() != "active":
                continue
            if str(p.get("item_role") or "APPLIANCE").upper() != "APPLIANCE":
                continue
            seen_pkg.add(ps)
            grounded_prods.append(p)
        if not grounded_prods:
            raise HTTPException(404, "No active LG appliance SKUs found in requested official package", headers=_NO_STORE_HEADERS)
        suite = build_default_typologies(repo, session_state.get("activeSlots") or {}, seed_products=grounded_prods)
        session_state["activeSuite"] = suite
        session_state["lastProducts"] = grounded_prods[:5]
        session_state["candidateSkus"] = [p["sku"] for p in grounded_prods[:5]]
        session_state["stage"] = "discover"
        msgs = build_unit_mix_surface(suite, repo=repo)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Suite BOM & Quote",
            "data_source": "Official LG Package Fast-Path",
            "fast_path": True,
            "reply": f"Loaded {pkg_name} ({', '.join(p['sku'] for p in grounded_prods[:4])}) into Suite BOM.",
            "a2ui_messages": msgs,
        }

    if act_name == "swap_variant_sku":
        target_sku = _clean_str(ctx.get("toSku") or ctx.get("sku")).upper()
        new_prod = repo.get_lg_by_sku(target_sku) if target_sku else None
        if (
            new_prod is None
            or str(new_prod.get("status") or "Active").lower() != "active"
            or str(new_prod.get("item_role") or "APPLIANCE").upper() != "APPLIANCE"
        ):
            raise HTTPException(404, f"Active LG appliance variant '{target_sku}' not found", headers=_NO_STORE_HEADERS)
        if isinstance(session_state.get("activeSuite"), dict) and ctx.get("applyToSuite"):
            suite = session_state["activeSuite"]
            for typ in suite.get("typologies") or []:
                for sl in typ.get("slots") or []:
                    if sl.get("category") == new_prod.get("category"):
                        sl["product"] = new_prod
                        alts = [a for a in (sl.get("alternatives") or []) if isinstance(a, dict) and a.get("sku") != new_prod["sku"]]
                        sl["alternatives"] = [new_prod, *alts[:3]]
            session_state["activeSuite"] = suite
            session_state["stage"] = "discover"
            msgs = build_unit_mix_surface(suite, repo=repo)
            _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
            return {
                "session_id": session_id,
                "stage": "discover",
                "surfaceType": "Suite BOM & Quote",
                "data_source": "Sibling Variant Fast-Path",
                "fast_path": True,
                "reply": f"Swapped {new_prod.get('category')} slot to variant {new_prod['sku']}.",
                "a2ui_messages": msgs,
            }
        session_state["stage"] = "inspect"
        session_state["selectedSku"] = new_prod["sku"]
        session_state["lastProducts"] = [new_prod]
        session_state["candidateSkus"] = [new_prod["sku"]]
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "inspect",
            "surfaceType": "Spec Inspector",
            "data_source": "Sibling Variant Fast-Path",
            "fast_path": True,
            "reply": f"Switched inspector to sibling variant {new_prod['sku']} ({new_prod.get('fuel_type') or new_prod.get('color') or 'LG'}).",
            "a2ui_messages": build_product_detail_surface(new_prod, selected_finish=new_prod["sku"], repo=repo),
        }

    if act_name == "update_suite_mix":
        suite = session_state.get("activeSuite") or build_default_typologies(repo, session_state.get("activeSlots") or {})
        tid = _clean_str(ctx.get("typologyId"))
        if tid and ctx.get("units") is not None:
            new_u = max(1, min(500, int(ctx["units"])))
            for typ in suite.get("typologies") or []:
                if typ.get("id") == tid:
                    typ["units"] = new_u
        if ctx.get("installPlan") in INSTALL_RATES_USD:
            suite["installPlan"] = ctx["installPlan"]
        if ctx.get("warrantyPlan") in WARRANTY_RATES_USD:
            suite["warrantyPlan"] = ctx["warrantyPlan"]
        if "includeSiteSurvey" in ctx:
            suite["includeSiteSurvey"] = bool(ctx["includeSiteSurvey"])
        session_state["activeSuite"] = suite
        session_state["stage"] = "discover"
        msgs = build_unit_mix_surface(suite, repo=repo)
        q_sum = calculate_b2b_bundle_quote(
            suite["typologies"],
            install_plan=suite.get("installPlan", "standard"),
            warranty_plan=suite.get("warrantyPlan", "standard_1yr"),
            include_site_survey=bool(suite.get("includeSiteSurvey")),
        )
        suite["lastBundleQuote"] = q_sum
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Suite BOM & Quote",
            "data_source": "Deterministic Bundle BOM Engine",
            "fast_path": True,
            "reply": f"Updated suite BOM ({q_sum['totalUnits']} units, {q_sum['effectiveDiscountPct']}% off): ${q_sum['totalUsd']:,.2f} USD.",
            "a2ui_messages": msgs,
        }

    if act_name == "swap_suite_slot":
        suite = session_state.get("activeSuite") or build_default_typologies(repo, session_state.get("activeSlots") or {})
        tid = _clean_str(ctx.get("typologyId"))
        cat = _clean_str(ctx.get("category"))
        new_sku = _clean_str(ctx.get("sku"))
        new_prod = repo.get_lg_by_sku(new_sku, sqlite_only=True) if new_sku else None
        if new_prod is not None:
            for typ in suite.get("typologies") or []:
                if tid and typ.get("id") != tid:
                    continue
                for sl in typ.get("slots") or []:
                    if sl.get("category") == (cat or new_prod.get("category")):
                        sl["product"] = new_prod
                        alts = [a for a in (sl.get("alternatives") or []) if isinstance(a, dict) and a.get("sku") != new_prod["sku"]]
                        sl["alternatives"] = [new_prod, *alts[:3]]
            if isinstance(session_state.get("activeElevation"), dict):
                apps = session_state["activeElevation"].get("appliances") or []
                session_state["activeElevation"]["appliances"] = [
                    new_prod if a.get("category") == (cat or new_prod.get("category")) else a
                    for a in apps
                ]
        session_state["activeSuite"] = suite
        session_state["stage"] = "discover"
        if not tid and isinstance(session_state.get("activeElevation"), dict):
            ev = session_state["activeElevation"]
            msgs = build_suite_elevation_surface(ev["appliances"], finish_family="", repo=repo)
            _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
            return {
                "session_id": session_id,
                "stage": "discover",
                "surfaceType": "Kitchen Elevation",
                "data_source": "SQLite Elevation Engine",
                "fast_path": True,
                "reply": f"Swapped {cat or new_prod.get('category')} bay to {new_sku}.",
                "a2ui_messages": msgs,
            }
        msgs = build_unit_mix_surface(suite, repo=repo)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Suite BOM & Quote",
            "data_source": "Deterministic Bundle BOM Engine",
            "fast_path": True,
            "reply": f"Updated {cat} slot to {new_sku}.",
            "a2ui_messages": msgs,
        }

    if act_name == "align_suite_finish":
        target_finish = _clean_str(ctx.get("finishFamily")) or "stainless"
        if target_finish not in FINISH_FAMILIES:
            target_finish = "stainless"
        suite = session_state.get("activeSuite")
        if isinstance(suite, dict) and suite.get("typologies"):
            for typ in suite["typologies"]:
                prods = [sl["product"] for sl in (typ.get("slots") or []) if sl.get("product")]
                harm = resolve_finish_harmony(prods, target_finish=target_finish, repo=repo)
                for sl, aligned_p in zip([s for s in (typ.get("slots") or []) if s.get("product")], harm["products"]):
                    sl["product"] = aligned_p
                    alts = [a for a in (sl.get("alternatives") or []) if isinstance(a, dict) and a.get("sku") != aligned_p["sku"]]
                    sl["alternatives"] = [aligned_p, *alts[:3]]
            suite["finishFamily"] = target_finish
            session_state["activeSuite"] = suite
        if isinstance(session_state.get("activeElevation"), dict) and session_state["activeElevation"].get("appliances"):
            ev = session_state["activeElevation"]
            harm_ev = resolve_finish_harmony(ev["appliances"], target_finish=target_finish, repo=repo)
            ev["appliances"] = harm_ev["products"]
            ev["finishFamily"] = target_finish
            session_state["activeElevation"] = ev
            msgs = build_suite_elevation_surface(ev["appliances"], finish_family=target_finish, repo=repo)
            _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
            return {
                "session_id": session_id,
                "stage": "discover",
                "surfaceType": "Kitchen Elevation",
                "data_source": "SQLite Finish Harmonizer",
                "fast_path": True,
                "reply": f"Synchronized elevation finishes to {FINISH_FAMILIES[target_finish]['label']}.",
                "a2ui_messages": msgs,
            }
        suite = suite or build_default_typologies(repo, session_state.get("activeSlots") or {})
        suite["finishFamily"] = target_finish
        session_state["activeSuite"] = suite
        msgs = build_unit_mix_surface(suite, repo=repo)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Suite BOM & Quote",
            "data_source": "SQLite Finish Harmonizer",
            "fast_path": True,
            "reply": f"Aligned building suite finishes to {FINISH_FAMILIES[target_finish]['label']}.",
            "a2ui_messages": msgs,
        }

    if act_name == "open_suite_elevation":
        apps: list[dict[str, Any]] = []
        finish_fam = ""
        if isinstance(session_state.get("activeSuite"), dict) and session_state["activeSuite"].get("typologies"):
            suite = session_state["activeSuite"]
            finish_fam = suite.get("finishFamily") or ""
            rep_typ = next((t for t in suite["typologies"] if t.get("id") == "1br"), suite["typologies"][0])
            apps = [sl["product"] for sl in (rep_typ.get("slots") or []) if sl.get("product")]
        elif isinstance(session_state.get("activeRfp"), dict) and session_state["activeRfp"].get("rows"):
            for r in session_state["activeRfp"]["rows"][:4]:
                p = repo.get_lg_by_sku(str(r.get("lgSku") or ""), sqlite_only=True) or r.get("lgProduct")
                if p is not None:
                    apps.append(p)
        if not apps:
            for cat in ALLOWED_CATEGORIES:
                cands, _ = repo.search_lg_products({"categories": [cat]}, limit=1)
                if cands:
                    apps.append(cands[0])
        session_state["activeElevation"] = {"appliances": apps[:4], "finishFamily": finish_fam}
        session_state["stage"] = "discover"
        session_state["candidateSkus"] = [a["sku"] for a in apps[:4]]
        msgs = build_suite_elevation_surface(apps[:4], finish_family=finish_fam, repo=repo)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Kitchen Elevation",
            "data_source": "SQLite Elevation Engine",
            "fast_path": True,
            "reply": f"Opened proportional front elevation for {len(apps[:4])}-piece suite.",
            "a2ui_messages": msgs,
        }

    if act_name == "open_suite_bom":
        suite = session_state.get("activeSuite")
        if not isinstance(suite, dict) or not suite.get("typologies"):
            seed_apps = (session_state.get("activeElevation") or {}).get("appliances") or []
            suite = build_default_typologies(repo, session_state.get("activeSlots") or {}, seed_products=seed_apps)
        session_state["activeSuite"] = suite
        session_state["stage"] = "discover"
        msgs = build_unit_mix_surface(suite, repo=repo)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Suite BOM & Quote",
            "data_source": "Deterministic Bundle BOM Engine",
            "fast_path": True,
            "reply": "Opened multi-typology building suite BOM & package quote.",
            "a2ui_messages": msgs,
        }

    if act_name == "open_bundle_booking":
        suite = session_state.get("activeSuite") or build_default_typologies(repo, session_state.get("activeSlots") or {})
        q_sum = calculate_b2b_bundle_quote(
            suite["typologies"],
            install_plan=suite.get("installPlan", "standard"),
            warranty_plan=suite.get("warrantyPlan", "standard_1yr"),
            include_site_survey=bool(suite.get("includeSiteSurvey")),
        )
        first_prod = None
        for typ in suite.get("typologies") or []:
            for sl in typ.get("slots") or []:
                if sl.get("product"):
                    first_prod = sl["product"]
                    break
            if first_prod is not None:
                break
        first_prod = first_prod or repo.search_lg_products({}, limit=1)[0][0]
        synth_quote = {
            **calculate_b2b_quote(first_prod, q_sum["totalUnits"], suite.get("installPlan", "standard"), suite.get("warrantyPlan", "standard_1yr"), bool(suite.get("includeSiteSurvey"))),
            "units": q_sum["totalUnits"],
            "discountRatePct": q_sum["effectiveDiscountPct"],
            "totalUsd": q_sum["totalUsd"],
            "totalShippingWeightLbs": q_sum["totalShippingWeightLbs"] or 4200.0,
            "totalCubicFeet": q_sum["totalCubicFeet"] or 560.0,
        }
        suite["lastBundleQuote"] = q_sum
        session_state["activeSuite"] = suite
        session_state["stage"] = "book"
        session_state["selectedSku"] = first_prod["sku"]
        session_state["lastQuote"] = synth_quote
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "book",
            "surfaceType": "Consultation",
            "data_source": "Deterministic Bundle Booking Flow",
            "fast_path": True,
            "reply": f"Ready to schedule package consultation for {q_sum['totalUnits']}-unit building suite (${q_sum['totalUsd']:,.2f} USD).",
            "a2ui_messages": build_booking_surface(first_prod, synth_quote, bundle_summary=q_sum),
        }

    if act_name in ("update_rfp_units", "swap_rfp_row", "toggle_rfp_lock"):
        rfp = session_state.get("activeRfp")
        if not isinstance(rfp, dict) or not rfp.get("rows"):
            targets = _extract_multi_competitor_targets("GE GNE27JYMFS Bosch SHV9PCM3N KitchenAid KFED500EBS Whirlpool WFW6605MC", repo=repo)
            rfp = resolve_rfp_lines(
                targets,
                units=int(session_state.get("units") or 40),
                repo=repo,
                brand_tiers=(session_state.get("activeSlots") or {}).get("brand_tiers"),
            )
        if act_name == "update_rfp_units" and ctx.get("units") is not None:
            rfp["units"] = max(1, min(500, int(ctx["units"])))
        elif act_name == "swap_rfp_row":
            rid = _clean_str(ctx.get("rowId"))
            new_lg = _clean_str(ctx.get("lgSku"))
            new_prod = repo.get_lg_by_sku(new_lg, sqlite_only=True) if new_lg else None
            for row in rfp.get("rows") or []:
                if row.get("rowId") == rid and new_prod is not None:
                    row["lgSku"] = new_prod["sku"]
                    row["lgProduct"] = new_prod
        elif act_name == "toggle_rfp_lock":
            rid = _clean_str(ctx.get("rowId"))
            for row in rfp.get("rows") or []:
                if row.get("rowId") == rid:
                    row["locked"] = not bool(row.get("locked"))
        session_state["activeRfp"] = rfp
        session_state["stage"] = "discover"
        msgs = build_rfp_ve_surface(rfp, repo=repo)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "RFP VE Substitution",
            "data_source": "SQLite Multi-Brand VE Engine",
            "fast_path": True,
            "reply": f"Updated RFP value-engineering board ({rfp['units']} units).",
            "a2ui_messages": msgs,
        }

    if act_name == "promote_rfp_to_suite":
        rfp = session_state.get("activeRfp") or {"units": 40, "rows": []}
        seed_prods = []
        for row in rfp.get("rows") or []:
            p = repo.get_lg_by_sku(str(row.get("lgSku") or ""), sqlite_only=True) or row.get("lgProduct")
            if p is not None:
                seed_prods.append(p)
        u_total = max(10, int(rfp.get("units") or 40))
        suite = build_default_typologies(
            repo,
            {"units": u_total},
            unit_mix_spec=[
                {"id": "1br", "label": "Primary VE Suite", "badge": "From RFP Schedule", "units": u_total, "ada_only": False, "compact_24": False},
            ],
            seed_products=seed_prods,
        )
        session_state["activeSuite"] = suite
        session_state["stage"] = "discover"
        session_state["candidateSkus"] = [p["sku"] for p in seed_prods]
        msgs = build_unit_mix_surface(suite, repo=repo)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Suite BOM & Quote",
            "data_source": "Deterministic Bundle BOM Engine",
            "fast_path": True,
            "reply": f"Promoted {len(seed_prods)} RFP substitution lines into a {u_total}-unit Building Suite BOM.",
            "a2ui_messages": msgs,
        }

    if act_name in ("switch_pareto_axes", "pin_pareto_sku", "add_to_suite_bom"):
        ps = session_state.get("paretoState") or {"category": "Dishwashers", "yKey": "noise_dba", "pinnedSkus": []}
        cat = _clean_str(ctx.get("category")) or ps.get("category") or "Dishwashers"
        if cat not in ALLOWED_CATEGORIES:
            cat = "Dishwashers"
        if act_name == "switch_pareto_axes":
            ps["category"] = cat
            ps["yKey"] = _clean_str(ctx.get("yKey")) or "energy_kwh_yr"
        elif act_name == "pin_pareto_sku":
            sku = _clean_str(ctx.get("sku")).upper()
            pinned = [str(s).upper() for s in (ps.get("pinnedSkus") or [])]
            if sku:
                if sku in pinned:
                    pinned = [s for s in pinned if s != sku]
                else:
                    pinned = [*pinned[-2:], sku]
            ps["pinnedSkus"] = pinned
            if pinned:
                session_state["candidateSkus"] = pinned
        elif act_name == "add_to_suite_bom":
            sku = _clean_str(ctx.get("sku")).upper()
            added_prod = repo.get_lg_by_sku(sku, sqlite_only=True) if sku else None
            suite = session_state.get("activeSuite") or build_default_typologies(repo, session_state.get("activeSlots") or {})
            if added_prod is not None:
                for typ in suite.get("typologies") or []:
                    for sl in typ.get("slots") or []:
                        if sl.get("category") == added_prod.get("category") and not typ.get("compact_24"):
                            sl["product"] = added_prod
                            alts = [a for a in (sl.get("alternatives") or []) if isinstance(a, dict) and a.get("sku") != added_prod["sku"]]
                            sl["alternatives"] = [added_prod, *alts[:3]]
            session_state["activeSuite"] = suite
            session_state["stage"] = "discover"
            msgs = build_unit_mix_surface(suite, repo=repo)
            _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
            return {
                "session_id": session_id,
                "stage": "discover",
                "surfaceType": "Suite BOM & Quote",
                "data_source": "Deterministic Bundle BOM Engine",
                "fast_path": True,
                "reply": f"Added {sku} into Building Suite BOM.",
                "a2ui_messages": msgs,
            }

        pool = ps.get("pool")
        if not isinstance(pool, list) or not pool or ps.get("category") != cat:
            pool, _ = repo.search_lg_products({"categories": [cat]}, limit=30)
            ps["pool"] = pool
        ps["category"] = cat
        session_state["paretoState"] = ps
        session_state["stage"] = "discover"
        msgs = build_pareto_surface(cat, pool, criteria=session_state.get("activeSlots") or {}, pareto_state=ps)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Pareto Trade-Off Map",
            "data_source": "SQLite Pareto Frontier Engine",
            "fast_path": True,
            "reply": f"Updated {cat} Pareto explorer ({len(ps.get('pinnedSkus') or [])} pinned).",
            "a2ui_messages": msgs,
        }

    if act_name == "apply_filters":
        cats = ctx.get("categories") if isinstance(ctx.get("categories"), list) else []
        raw_tiers = ctx.get("brandTiers") if isinstance(ctx.get("brandTiers"), list) else []
        brand_tiers = [
            str(t).strip().upper()
            for t in raw_tiers
            if str(t).strip().upper() in ("CORE", "STUDIO", "SIGNATURE")
        ]
        criteria = {
            "categories": [c for c in cats if c in ALLOWED_CATEGORIES],
            "brand_tiers": brand_tiers,
            "max_price_usd": ctx.get("maxBudget"),
            "energy_star": bool(ctx.get("energyStarOnly")),
            "ada_compliant": bool(ctx.get("adaOnly")),
        }
        items, data_source = repo.search_lg_products(criteria, limit=5)
        session_state["stage"] = "discover"
        session_state["candidateSkus"] = [p["sku"] for p in items]
        if isinstance(session_state.get("activeSlots"), dict):
            session_state["activeSlots"]["brand_tiers"] = brand_tiers
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "data_source": data_source,
            "fast_path": True,
            "reply": f"Narrowed LG catalog to {len(items)} matching models.",
            "a2ui_messages": build_discovery_surface(items, criteria),
        }

    if act_name == "submit_bsr_request":
        req_type = _clean_str(ctx.get("requestType") or "SPA").upper()
        if req_type not in ("SPA", "EOL", "TECH", "COI", "DISP"):
            req_type = "SPA"
        skus = session_state.get("candidateSkus") or ["LRFLC2716S"]
        items = [p for s in skus[:4] if (p := repo.get_lg_by_sku(s)) is not None]
        if not items:
            items, _ = repo.search_lg_products({"brand_tiers": ["STUDIO", "SIGNATURE", "CORE"]}, limit=4)
        ws_ctx = session_state.get("workspaceContext") if isinstance(session_state.get("workspaceContext"), dict) else {}
        summary = _clean_str(ctx.get("summary")) or f"{req_type} Sales Rep review request"
        msgs = build_bsr_collab_composer_surface(items, workspace_context=ws_ctx, user_message=summary)
        session_state["stage"] = "discover"
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Sales Rep Collaboration",
            "data_source": "LG Commercial Partner Desk",
            "fast_path": True,
            "reply": f"Prepared [UC7-{req_type}] review request ({summary}). Open Sales Rep Requests to submit to Salesforce.",
            "a2ui_messages": msgs,
        }

    if act_name in ("inspect_product", "switch_color"):
        raw_sku = ctx.get("sku")
        sku_str = _clean_str(raw_sku[0] if isinstance(raw_sku, list) and raw_sku else raw_sku or session_state.get("selectedSku") or "LRFLC2716S")
        product = repo.get_lg_by_sku(sku_str) or repo.get_lg_by_sku(session_state.get("selectedSku") or "LRFLC2716S") or repo.search_lg_products({}, limit=1)[0][0]
        session_state["stage"] = "inspect"
        session_state["selectedSku"] = product["sku"]
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "inspect",
            "data_source": "SQLite Deep-Richness Specs & Assets",
            "fast_path": True,
            "reply": f"Loaded gallery, clearances, packages, and 2026 rebate details for {sku_str}.",
            "a2ui_messages": build_product_detail_surface(product, selected_finish=sku_str, repo=repo),
        }

    if act_name in ("select_product", "recalculate_quote"):
        sku = _clean_str(ctx.get("sku") or session_state.get("selectedSku") or "LRFLC2716S")
        product = repo.get_lg_by_sku(sku) or repo.search_lg_products({}, limit=1)[0][0]
        install_raw = ctx.get("installPlan") or session_state.get("installPlan") or "standard"
        install_plan = install_raw[0] if isinstance(install_raw, list) and install_raw else str(install_raw)
        warranty_raw = ctx.get("warrantyPlan") or session_state.get("warrantyPlan") or "standard_1yr"
        warranty_plan = warranty_raw[0] if isinstance(warranty_raw, list) and warranty_raw else str(warranty_raw)
        units = int(ctx.get("units") or session_state.get("units") or 10)
        survey = bool(ctx.get("includeSiteSurvey") if "includeSiteSurvey" in ctx else session_state.get("includeSiteSurvey", False))
        quote_data = calculate_b2b_quote(product, units, install_plan, warranty_plan, survey)

        session_state.update({
            "stage": "quote",
            "selectedSku": product["sku"],
            "units": units,
            "installPlan": install_plan,
            "warrantyPlan": warranty_plan,
            "includeSiteSurvey": survey,
            "lastQuote": quote_data,
        })
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "quote",
            "data_source": "Deterministic USD Quote & TCO Engine",
            "fast_path": True,
            "reply": f"Configured B2B quote for {product['sku']} ({units} units): ${quote_data['totalUsd']:,.2f} USD.",
            "a2ui_messages": build_quote_surface(product, quote_data),
        }

    if act_name == "compare_models":
        skus = session_state.get("candidateSkus") or ["LRFLS3216S", "LRFLC2716S", "LF25Z6211S"]
        items = [p for s in skus if (p := repo.get_lg_by_sku(s)) is not None]
        if not items:
            items, data_source = repo.search_lg_products({}, limit=3)
        else:
            data_source = "SQLite LG Master"
        session_state["stage"] = "compare"
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "compare",
            "data_source": data_source,
            "fast_path": True,
            "reply": f"Comparing {len(items[:3])} LG models side by side.",
            "a2ui_messages": build_compare_surface(items),
        }

    if act_name == "open_booking":
        sku = _clean_str(ctx.get("sku") or session_state.get("selectedSku") or "LRFLC2716S")
        product = repo.get_lg_by_sku(sku) or repo.search_lg_products({}, limit=1)[0][0]
        quote_data = session_state.get("lastQuote") or calculate_b2b_quote(product, session_state.get("units", 10))
        session_state["stage"] = "book"
        session_state["selectedSku"] = product["sku"]
        session_state["lastQuote"] = quote_data
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "book",
            "data_source": "Deterministic Booking Flow",
            "fast_path": True,
            "reply": f"Ready to schedule consultation for {product['sku']}.",
            "a2ui_messages": build_booking_surface(product, quote_data),
        }

    if act_name == "submit_booking":
        raw_sku_ctx = _clean_str(ctx.get("sku") or session_state.get("selectedSku") or "LRFLC2716S")
        is_bundle_booking = raw_sku_ctx == "MULTI-SUITE-BOM"
        bundle_sum = (session_state.get("activeSuite") or {}).get("lastBundleQuote") if is_bundle_booking else None
        sku = _clean_str(session_state.get("selectedSku") or "LRFLC2716S") if is_bundle_booking else raw_sku_ctx
        product = repo.get_lg_by_sku(sku) or repo.search_lg_products({}, limit=1)[0][0]
        quote_data = session_state.get("lastQuote") or calculate_b2b_quote(product, session_state.get("units", 10))
        channel_raw = ctx.get("channel") or "onsite"
        channel = channel_raw[0] if isinstance(channel_raw, list) and channel_raw else str(channel_raw)
        quote_id = f"QT-LG-{uuid.uuid4().hex[:6].upper()}"
        booking_id = f"BK-LG-{uuid.uuid4().hex[:6].upper()}"
        confirmed = {
            "bookingId": booking_id,
            "quoteId": quote_id,
            "company": _clean_str(ctx.get("company")) or "Commercial Client",
            "contactName": _clean_str(ctx.get("contactName")) or "Procurement Lead",
            "email": _clean_str(ctx.get("email")) or "buyer@example.com",
            "preferredDate": _clean_str(ctx.get("preferredDate")),
            "channel": channel,
        }
        _QUOTE_STORE.set(booking_id, {"booking": confirmed, "quote": quote_data, "sku": raw_sku_ctx}, sqlite_path=sqlite_path)
        session_state["stage"] = "book"
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "book",
            "surfaceType": "Consultation",
            "data_source": "Shared Booking Store",
            "fast_path": True,
            "reply": f"Confirmed consultation {booking_id} (Quote {quote_id}).",
            "a2ui_messages": build_booking_surface(product, quote_data, booking_confirmed=confirmed, bundle_summary=bundle_sum),
        }

    fresh = _new_session_state()
    session_state.clear()
    session_state.update(fresh)
    facets = repo.get_facets({})
    counts = repo.summary_counts()
    _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
    return {
        "session_id": session_id,
        "stage": "concierge",
        "data_source": "SQLite LG Master · Concierge",
        "fast_path": True,
        "reply": "Workspace reset to LG North America B2B catalog.",
        "a2ui_messages": build_concierge_surface(facets, counts),
    }


async def _prepare_nl_context(
    req: Uc7TurnRequest,
    cfg: dict[str, Any],
    repo: CatalogRepository,
    session_state: dict[str, Any],
    on_decision_ready: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
) -> dict[str, Any]:
    t_start = time.perf_counter()
    user_message = _clean_str(req.message)
    if not user_message:
        raise HTTPException(422, "Either message or action is required.", headers=_NO_STORE_HEADERS)

    extracted = plan_search_query(user_message, session_state)
    ttl_seconds = int(cfg.get("dataRetentionTtlSeconds") or 0)
    base_facets = repo.get_facets({"categories": extracted.get("categories") or []})

    # Tier 1: Call Microsoft-Decision-1 SystemOne (if configured) and optional gpt-5.4-mini slot patch
    has_explicit_sku = bool(extracted.get("lg_sku") or extracted.get("competitor_sku"))
    decision_trace: dict[str, Any] | None = None
    slot_patch: dict[str, Any] | None = None
    t_dec_done = t_start
    t_slot_done = t_start
    if (cfg.get("decisionLlm") or {}).get("apiKey"):
        if not has_explicit_sku and not extracted.get("out_of_scope_match"):
            dec_task = asyncio.create_task(call_decision_systemone(cfg, user_message, session_state, base_facets))
            slot_task = asyncio.create_task(call_slot_extractor_llm(cfg, user_message, session_state))
            decision_trace = await dec_task
            t_dec_done = time.perf_counter()
            if decision_trace:
                decision_trace["_slot_pending"] = True
                if on_decision_ready:
                    await on_decision_ready(decision_trace)
            slot_patch = await slot_task
            t_slot_done = time.perf_counter()
        else:
            decision_trace = await call_decision_systemone(cfg, user_message, session_state, base_facets)
            t_dec_done = time.perf_counter()
            t_slot_done = t_dec_done
            if decision_trace:
                decision_trace["_slot_pending"] = False
                if on_decision_ready:
                    await on_decision_ready(decision_trace)

    pref_tpl = _clean_str(req.preferred_template).upper()
    if pref_tpl not in _ADVISORY_ALLOWED_TEMPLATES:
        pref_tpl = ""

    prev_active_slots = json.loads(json.dumps(session_state.get("activeSlots") or {}))
    prev_units = session_state.get("units", 10)
    prev_units_explicit = bool(session_state.get("units_explicit", False))
    criteria = _merge_session_slots(session_state, extracted, slot_patch)
    if (
        pref_tpl
        and pref_tpl not in ("UNIT_MIX_BOM", "SUITE_ELEVATION", "GUIDED_INTAKE")
        and not criteria.get("categories")
    ):
        adv_cats = [
            c for c in ((session_state.get("advisoryContext") or {}).get("categories") or [])
            if c in ALLOWED_CATEGORIES
        ]
        if adv_cats:
            criteria["categories"] = adv_cats[:2]
            session_state["activeSlots"]["categories"] = criteria["categories"]

    if isinstance(slot_patch, dict):
        adv_ctx = dict(session_state.get("advisoryContext") or {})
        if _clean_str(slot_patch.get("region_hint")):
            adv_ctx["region_hint"] = _clean_str(slot_patch.get("region_hint"))
        if _clean_str(slot_patch.get("project_context")):
            adv_ctx["project_context"] = _clean_str(slot_patch.get("project_context"))
        if isinstance(slot_patch.get("mep_constraints"), list) and slot_patch.get("mep_constraints"):
            existing_mep = list(adv_ctx.get("mep_constraints") or [])
            for item in slot_patch.get("mep_constraints") or []:
                c_item = _clean_str(item)
                if c_item and c_item not in existing_mep:
                    existing_mep.append(c_item)
            adv_ctx["mep_constraints"] = existing_mep[:8]
        if isinstance(slot_patch.get("missing_info_topics"), list) and slot_patch.get("missing_info_topics"):
            adv_ctx["missing_info_topics"] = [
                _clean_str(x) for x in (slot_patch.get("missing_info_topics") or []) if _clean_str(x)
            ][:6]
        session_state["advisoryContext"] = adv_ctx
    dec_answers = (decision_trace or {}).get("answers") or {}

    # Consume Decision-1 primary_category when neither Tier 0 nor slot extractor inferred a category
    dec_cat = dec_answers.get("primary_category") or {}
    if (
        not criteria.get("categories")
        and not has_explicit_sku
        and dec_cat.get("choice") in ALLOWED_CATEGORIES
        and float(dec_cat.get("confidence") or 0.0) >= 0.68
    ):
        criteria["categories"] = [dec_cat["choice"]]
        session_state["activeSlots"]["categories"] = criteria["categories"]

    dec_intent = dec_answers.get("turn_intent") or {}
    dec_tpl = dec_answers.get("ui_template") or {}
    if (
        (dec_intent.get("choice") == "INSPECT" and float(dec_intent.get("confidence") or 0.0) >= 0.85)
        or (dec_tpl.get("choice") == "DEEP_INSPECTOR" and float(dec_tpl.get("confidence") or 0.0) >= 0.85)
    ) and (
        criteria.get("intent") == "package_quote"
        and not criteria.get("units_explicit")
        and not any(k in user_message.lower() for k in ("quote", "estimate", "discount", "tco", "budget"))
    ):
        criteria["intent"] = "inspect"
    competitor: dict[str, Any] | None = None
    fallback_note = ""
    data_source = "SQLite LG Master"

    # Cross-check if a token classified as competitor_sku is actually an LG SKU in SQLite
    if criteria.get("competitor_sku"):
        cand_lg = repo.get_lg_by_sku(criteria["competitor_sku"], ttl_seconds=ttl_seconds, sqlite_only=True)
        if cand_lg is not None:
            moved_sku = criteria["competitor_sku"]
            criteria["competitor_sku"] = ""
            if moved_sku not in criteria["lg_skus"]:
                criteria["lg_skus"].insert(0, moved_sku)
            criteria["lg_sku"] = criteria["lg_skus"][0]
            if criteria["intent"] == "competitor_match":
                criteria["intent"] = "inspect"

    multi_comp_targets = _extract_multi_competitor_targets(user_message, repo=repo, ttl_seconds=ttl_seconds)
    criteria["multi_competitor_targets"] = multi_comp_targets
    if criteria.get("rfp_hint") and not multi_comp_targets and criteria.get("competitor_brand"):
        multi_comp_targets = [{"kind": "brand", "sku": "", "brand": criteria["competitor_brand"], "category": ""}]
        criteria["multi_competitor_targets"] = multi_comp_targets

    if criteria.get("competitor_brand") in _LUXURY_COMPETITOR_BRANDS and not criteria.get("brand_tiers"):
        criteria["brand_tiers"] = ["STUDIO", "SIGNATURE", "CORE"]
        if isinstance(session_state.get("activeSlots"), dict):
            session_state["activeSlots"]["brand_tiers"] = list(criteria["brand_tiers"])

    if criteria.get("uncached_luxury_brand"):
        uncached_label = criteria["uncached_luxury_brand"]
        lux_items, lux_source = repo.search_lg_products(
            {"categories": criteria.get("categories") or [], "brand_tiers": ["STUDIO", "SIGNATURE"]},
            limit=4,
        )
        if not lux_items:
            lux_items, lux_source = repo.search_lg_products({"brand_tiers": ["CORE"]}, limit=4)
        diag = {
            "items": lux_items,
            "source": f"Zero-Hallucination Luxury Guard ({uncached_label})",
            "exact_count": len(lux_items),
            "match_quality": "exact",
            "relaxed_fields": [],
            "facets": base_facets,
        }
        t_sql_done = time.perf_counter()
        session_state["candidateSkus"] = [p["sku"] for p in lux_items]
        return {
            "user_message": user_message,
            "criteria": criteria,
            "competitor": None,
            "uncached_luxury_brand": uncached_label,
            "fallback_note": "",
            "data_source": diag["source"],
            "items": lux_items,
            "diag": diag,
            "category_pool": None,
            "turn_mode": "DISCOVER",
            "domain_gate": "SPEC_QUOTE",
            "collab_sub_intent": "",
            "workspace_context": session_state.get("workspaceContext") or {},
            "next_axis": "COMPETITOR_CROSSWALK",
            "blueprint": {"template": "PRODUCT_DISCOVERY", "stage": "discover"},
            "timings_ms": {
                "decision_ms": round((t_dec_done - t_start) * 1000, 1),
                "slot_ms": round((t_slot_done - t_start) * 1000, 1),
                "sqlite_ms": round((t_sql_done - t_slot_done) * 1000, 1),
            },
            "requested_sku_verified": True,
            "decision_trace": decision_trace,
        }

    rfp_diag: dict[str, Any] | None = None
    if len(multi_comp_targets) >= 2 or (criteria.get("rfp_hint") and multi_comp_targets):
        rfp_state = resolve_rfp_lines(
            multi_comp_targets,
            criteria.get("units", 40),
            repo,
            ttl_seconds=ttl_seconds,
            brand_tiers=criteria.get("brand_tiers"),
        )
        if rfp_state.get("rows"):
            session_state["activeRfp"] = rfp_state
            rfp_lg_items = [r["lgProduct"] for r in rfp_state["rows"] if isinstance(r.get("lgProduct"), dict)]
            rfp_diag = {
                "items": rfp_lg_items,
                "source": f"SQLite Multi-Brand VE ({len(rfp_state['rows'])} Lines)",
                "exact_count": len(rfp_lg_items),
                "match_quality": "exact",
                "relaxed_fields": [],
                "facets": base_facets,
            }
            data_source = rfp_diag["source"]
    elif criteria.get("competitor_sku"):
        comp_sku = criteria["competitor_sku"]
        competitor = repo.get_competitor_ref(comp_sku, ttl_seconds=ttl_seconds)
        if competitor is not None:
            data_source = "SQLite Competitor Ref + LG Master"
        elif req.allow_live_skulytics:
            competitor, lookup_source = await fetch_skulytics_sku_and_cache(
                comp_sku, cfg, target="competitor", repo=repo
            )
            if competitor is not None:
                data_source = lookup_source
            else:
                fallback_note = f" ({lookup_source} Showing closest LG B2B matches instead.)"
        else:
            fallback_note = (
                f" (Competitor SKU {comp_sku} is not in local Competitor Refs, and Live Skulytics Lookup is OFF. "
                "Showing closest LG B2B matches.)"
            )
    elif criteria.get("competitor_brand") and criteria.get("intent") == "competitor_match":
        brand_cat = criteria["categories"][0] if criteria.get("categories") else None
        brand_matches = repo.get_competitor_by_brand(
            criteria["competitor_brand"], category=brand_cat, limit=2, ttl_seconds=ttl_seconds
        )
        if brand_matches:
            competitor = brand_matches[0]
            data_source = f"SQLite {competitor.get('brand_name', 'Competitor')} Ref + LG Master"

    if competitor and competitor.get("category") and not criteria.get("categories"):
        criteria["categories"] = [competitor["category"]]
        session_state["activeSlots"]["categories"] = criteria["categories"]
    if competitor and competitor.get("width_in") and not criteria.get("width_in"):
        criteria["width_in"] = competitor["width_in"]
        session_state["activeSlots"]["width_in"] = criteria["width_in"]

    if criteria.get("partial_oos_terms"):
        fallback_note += (
            " (Note: TVs, HVAC, and non-kitchen/laundry lines are outside this commercial appliance catalog; "
            "showing verified LG appliance matches only.)"
        )

    requested_sku_verified = True
    lg_skus = criteria.get("lg_skus") or ([criteria["lg_sku"]] if criteria.get("lg_sku") else [])
    diag: dict[str, Any]
    if rfp_diag is not None:
        diag = rfp_diag
    elif criteria.get("intent") == "compare" and len(lg_skus) >= 2:
        matched_items: list[dict[str, Any]] = []
        lg_source = "SQLite LG Master"
        for sku_item in lg_skus[:3]:
            found = repo.get_lg_by_sku(sku_item, ttl_seconds=ttl_seconds)
            if found is None and req.allow_live_skulytics:
                found, fetched_source = await fetch_skulytics_sku_and_cache(
                    sku_item, cfg, target="lg", repo=repo
                )
                if found is not None:
                    lg_source = fetched_source
            if found is not None:
                matched_items.append(found)
        if len(matched_items) >= 2:
            diag = {
                "items": matched_items,
                "source": lg_source,
                "exact_count": len(matched_items),
                "match_quality": "exact",
                "relaxed_fields": [],
                "facets": base_facets,
            }
        else:
            diag = repo.search_lg_with_diagnostics(criteria, limit=5)
    elif criteria.get("lg_sku"):
        exact_lg = repo.get_lg_by_sku(criteria["lg_sku"], ttl_seconds=ttl_seconds)
        if exact_lg is not None:
            diag = {
                "items": [exact_lg],
                "source": "SQLite LG Master",
                "exact_count": 1,
                "match_quality": "exact",
                "relaxed_fields": [],
                "facets": base_facets,
            }
        elif req.allow_live_skulytics:
            fetched_lg, fetched_source = await fetch_skulytics_sku_and_cache(
                criteria["lg_sku"], cfg, target="lg", repo=repo
            )
            if fetched_lg is not None:
                diag = {
                    "items": [fetched_lg],
                    "source": fetched_source,
                    "exact_count": 1,
                    "match_quality": "exact",
                    "relaxed_fields": [],
                    "facets": base_facets,
                }
            else:
                requested_sku_verified = False
                missing_sku = criteria["lg_sku"]
                fallback_note += f" (Requested model {missing_sku} was not found in LG's verified North America catalog; showing verified active alternatives instead.)"
                criteria["lg_sku"] = ""
                criteria["lg_skus"] = []
                if criteria.get("intent") in ("package_quote", "booking", "inspect"):
                    criteria["intent"] = "recommend"
                diag = repo.search_lg_with_diagnostics(criteria, limit=5)
        else:
            requested_sku_verified = False
            missing_sku = criteria["lg_sku"]
            fallback_note += f" (Requested model {missing_sku} was not found in LG's verified North America catalog; showing verified active alternatives instead.)"
            criteria["lg_sku"] = ""
            criteria["lg_skus"] = []
            if criteria.get("intent") in ("package_quote", "booking", "inspect"):
                criteria["intent"] = "recommend"
            diag = repo.search_lg_with_diagnostics(criteria, limit=5)
    else:
        diag = repo.search_lg_with_diagnostics(criteria, limit=5)

    items = diag["items"]
    lg_source = diag["source"]
    if data_source == "SQLite LG Master":
        data_source = lg_source

    turn_mode, next_axis = _decide_turn_mode(
        criteria, diag, competitor, decision_trace, slot_patch,
        user_message=user_message, preferred_template=pref_tpl,
    )
    ws_ctx = session_state.get("workspaceContext") if isinstance(session_state.get("workspaceContext"), dict) else {}
    domain_gate, collab_sub_intent = _resolve_workspace_domain_gate(ws_ctx, user_message, criteria, turn_mode)
    clarifying_question = (slot_patch or {}).get("clarifying_question") or ""
    blueprint = _resolve_ui_blueprint(
        criteria, diag, competitor, decision_trace, user_message,
        preferred_template=pref_tpl,
    )

    category_pool: list[dict[str, Any]] | None = None
    if turn_mode == "ADVISORY":
        # Preserve existing active workspace slots & surface state untouched during pre-UI advisory
        session_state["activeSlots"] = prev_active_slots
        session_state["units"] = prev_units
        session_state["units_explicit"] = prev_units_explicit
    elif turn_mode == "RELAXED_TRADEOFF":
        cat_for_pool = (criteria.get("categories") or [items[0].get("category") if items else "Dishwashers"])[0]
        if cat_for_pool in ALLOWED_CATEGORIES:
            category_pool, _ = repo.search_lg_products({"categories": [cat_for_pool]}, limit=25)

    if turn_mode != "ADVISORY" and blueprint["template"] == "UNIT_MIX_BOM":
        suite_state = build_default_typologies(
            repo,
            criteria=criteria,
            unit_mix_spec=criteria.get("unit_mix_spec") or None,
            seed_products=items,
        )
        session_state["activeSuite"] = suite_state
        _, _, suite_prods = _build_unit_mix_component(suite_state, repo=repo)
        if suite_prods:
            items = suite_prods
    elif turn_mode != "ADVISORY" and blueprint["template"] == "PARETO_EXPLORER":
        p_cat = (criteria.get("categories") or [items[0].get("category") if items else "Dishwashers"])[0]
        if p_cat not in ALLOWED_CATEGORIES:
            p_cat = "Dishwashers"
        p_pool, _ = repo.search_lg_products({"categories": [p_cat]}, limit=30)
        session_state["paretoState"] = {
            "category": p_cat,
            "yKey": "noise_dba" if p_cat == "Dishwashers" else "energy_kwh_yr",
            "pinnedSkus": (session_state.get("paretoState") or {}).get("pinnedSkus") or [],
            "pool": p_pool or items,
        }
    elif turn_mode != "ADVISORY" and blueprint["template"] == "SUITE_ELEVATION":
        elev_apps: list[dict[str, Any]] = []
        seen_cats: set[str] = set()
        for it in items:
            c = it.get("category")
            if c in ALLOWED_CATEGORIES and c not in seen_cats:
                seen_cats.add(c)
                elev_apps.append(it)
        for cat in ("Refrigeration", "Cooking", "Dishwashers", "Washers & Dryers"):
            if len(elev_apps) >= 4:
                break
            if cat not in seen_cats and (not criteria.get("categories") or cat in criteria["categories"] or len(elev_apps) < 3):
                cands, _ = repo.search_lg_products({"categories": [cat]}, limit=4)
                if cands:
                    target_f = criteria.get("finish_family") or ""
                    picked = next((c for c in cands if target_f and normalize_finish_family(c.get("color")) == target_f), cands[0])
                    elev_apps.append(picked)
                    seen_cats.add(cat)
        session_state["activeElevation"] = {
            "appliances": elev_apps[:4],
            "finishFamily": criteria.get("finish_family") or "",
        }
        if elev_apps:
            items = elev_apps[:4]

    t_sql_done = time.perf_counter()

    if turn_mode != "ADVISORY":
        session_state["candidateSkus"] = [p["sku"] for p in items]
        if criteria.get("units_explicit"):
            session_state["units"] = criteria.get("units", 10)
            session_state["units_explicit"] = True
    session_state["_turnMode"] = turn_mode
    session_state["_lastDecisionTrace"] = decision_trace
    session_state["_lastFacets"] = diag["facets"]
    session_state["_lastUserMsg"] = user_message

    timings_ms = {
        "decision_ms": round((t_dec_done - t_start) * 1000, 1),
        "slot_ms": round((t_slot_done - t_start) * 1000, 1),
        "sqlite_ms": round((t_sql_done - t_slot_done) * 1000, 1),
    }

    return {
        "user_message": user_message,
        "criteria": criteria,
        "competitor": competitor,
        "fallback_note": fallback_note,
        "data_source": data_source,
        "items": items,
        "diag": diag,
        "category_pool": category_pool,
        "turn_mode": turn_mode,
        "domain_gate": domain_gate,
        "collab_sub_intent": collab_sub_intent,
        "workspace_context": ws_ctx,
        "next_axis": next_axis,
        "blueprint": blueprint,
        "timings_ms": timings_ms,
        "decision_trace": decision_trace,
        "clarifying_question": clarifying_question,
        "requested_sku_verified": requested_sku_verified,
    }


_SUBMITTAL_GATE_RE = re.compile(
    r"\b(?:submittals?|gap\s+audit|spec\s*binder|baba\s+attestation|cut\s*sheet\s+packet)\b",
    re.IGNORECASE,
)
_BSR_COLLAB_GATE_RE = re.compile(
    r"\b(?:bsr\s+(?:request|review|sign[- ]?off|confirm)|price\s+lock|spa\s+request|coi\b|certificate\s+of\s+insurance|display\s+allowance|punch[- ]?list|eol\s+succession)\b",
    re.IGNORECASE,
)


def _resolve_workspace_domain_gate(
    workspace_context: dict[str, str],
    user_message: str,
    criteria: dict[str, Any],
    turn_mode: str,
) -> tuple[str, str]:
    """2-stage domain routing gate preventing Decision-1 confusion between Spec/Quote and Partner Collab."""
    if turn_mode == "ADVISORY":
        return "ADVISORY", "advisory"
    active_tab = _clean_str((workspace_context or {}).get("active_tab")).lower()
    if active_tab == "submittals" or _SUBMITTAL_GATE_RE.search(user_message or ""):
        return "COLLAB_REQUEST", "submittal"
    if active_tab == "bsr_requests" or _BSR_COLLAB_GATE_RE.search(user_message or ""):
        return "COLLAB_REQUEST", "bsr_request"
    return "SPEC_QUOTE", ""


def build_submittal_readiness_surface(
    products: list[dict[str, Any]],
    workspace_context: dict[str, str] | None = None,
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Deterministic A2UI v1.0 surface for SubmittalReadinessBoard grounded in skulytics.db."""
    top = products[:5]
    audited_items: list[dict[str, Any]] = []
    attached = 0
    total = 0
    for p in top:
        docs = p.get("documents") if isinstance(p.get("documents"), list) else []
        certs = p.get("certifications") if isinstance(p.get("certifications"), list) else []
        cert_txt = " ".join(str(c.get("name") if isinstance(c, dict) else c) for c in certs).lower()
        has_doc = any(isinstance(d, dict) and d.get("url") for d in docs)
        has_clr = bool(p.get("clearance_text") or (p.get("width_in") and p.get("depth_in")))
        has_ada = bool(p.get("ada_compliant")) or ("ada" in cert_txt)
        has_baba = "baba" in cert_txt or "buy america" in cert_txt
        checks = [
            {"key": "spec_sheet_doc", "label": "Spec Sheet / Manual", "attached": has_doc, "status": "Attached" if has_doc else "Missing → LG Rep Verification Required"},
            {"key": "clearance_dimensions", "label": "Clearance & Cutout", "attached": has_clr, "status": "Attached" if has_clr else "Missing → LG Rep Verification Required"},
            {"key": "ada_compliance", "label": "ADA Compliance", "attached": has_ada, "status": "Attached" if has_ada else "Missing → LG Rep Verification Required"},
            {"key": "baba_origin", "label": "BABA Origin", "attached": has_baba, "status": "Attached" if has_baba else "Missing → LG Rep Verification Required"},
        ]
        for chk in checks:
            total += 1
            if chk["attached"]:
                attached += 1
        audited_items.append({
            "sku": p.get("sku"),
            "name": p.get("name"),
            "category": p.get("category"),
            "docUrl": docs[0].get("url") if has_doc else "",
            "checks": checks,
        })
    readiness = round((attached / total) * 100.0, 1) if total else 0.0
    proj_id = _clean_str((workspace_context or {}).get("active_project_id")) or "ACTIVE-PROJECT"
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID}},
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": [
                    {"id": "root", "component": "Column", "children": ["hdrBlock", "submittalBoard"]},
                    {
                        "id": "hdrBlock",
                        "component": "SectionHeader",
                        "eyebrow": "PARTNER SUBMITTAL GAP AUDIT",
                        "title": f"Submittal Readiness Audit ({len(audited_items)} SKUs)",
                        "subtitle": f"Project {proj_id} · Verified specifications, clearances, and LG Sales Rep verification gaps.",
                        "badge": f"{readiness}% Attached",
                        "badgeTone": "emerald" if readiness >= 75 else "warning",
                    },
                    {
                        "id": "submittalBoard",
                        "component": "SubmittalReadinessBoard",
                        "title": "GC / Architect Submittal Package Readiness",
                        "projectId": proj_id,
                        "overallReadinessPct": readiness,
                        "attachedCount": attached,
                        "missingCount": max(0, total - attached),
                        "items": audited_items,
                        "actions": [
                            {"label": "Export Submittal Binder", "variant": "primary", "actionName": "export_submittal_binder", "context": {"projectId": proj_id}},
                            {"label": "Request Technical Sign-Off", "variant": "default", "actionName": "draft_tech_request", "context": {"projectId": proj_id, "requestType": "TECH"}},
                        ],
                    },
                ],
            },
        },
    ]


def build_uncached_luxury_surface(
    brand_label: str,
    products: list[dict[str, Any]],
    workspace_context: dict[str, str] | None = None,
    user_message: str = "",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Zero-Hallucination guidance surface when SKS or an uncached luxury brand is requested (0 runtime API calls)."""
    top = products[:3]
    root_children = ["luxHdr", "luxNotice"]
    prod_blocks: list[dict[str, Any]] = []
    for idx, p in enumerate(top):
        pid = f"luxProdCard{idx}"
        root_children.append(pid)
        prod_blocks.append(
            _build_product_card_component(
                p,
                pid,
                extra_note="0% Automatic Discount — Requires LG Sales Rep SPA Approval",
            )
        )
    root_children.append("luxSpaBtn")

    proj_id = _clean_str((workspace_context or {}).get("active_project_id")) or "ACTIVE-PROJECT"
    components: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": root_children},
        {
            "id": "luxHdr",
            "component": "SectionHeader",
            "eyebrow": f"LUXURY CROSSWALK ADVISORY · {brand_label.upper()}",
            "title": f"{brand_label} Direct Specification Crosswalk Requires LG Sales Rep Verification",
            "subtitle": (
                f"To protect spec accuracy (Zero-Hallucination), third-party catalog pricing and cutout data for {brand_label} "
                "are not fabricated at runtime. Grounded LG Studio & LG Signature alternatives are shown below."
            ),
            "badge": "0% Auto-Discount · SPA Required",
            "badgeTone": "warning",
        },
        {
            "id": "luxNotice",
            "component": "ComplianceCallout",
            "tone": "warning",
            "title": f"Why {brand_label} Specs Are Routed to Your LG Sales Rep",
            "message": (
                f"Verified {brand_label} reference records are outside our pre-cached catalog, and luxury "
                "LG Studio / LG Signature lines require project-level Special Pricing Authorization ([UC7-SPA]) "
                "before quotation lock."
            ),
        },
        *prod_blocks,
        {
            "id": "luxSpaBtn",
            "component": "Button",
            "variant": "primary",
            "child": "luxSpaBtnTxt",
            "action": {
                "event": {
                    "name": "submit_bsr_request",
                    "context": {
                        "requestType": "SPA",
                        "projectId": proj_id,
                        "summary": f"Luxury crosswalk & SPA quote for {brand_label}: {(user_message or '')[:80]}",
                    },
                }
            },
        },
        {
            "id": "luxSpaBtnTxt",
            "component": "Text",
            "text": f"Request [UC7-SPA] Luxury Quote for {brand_label}",
            "variant": "body",
        },
    ]
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID, "sendDataModel": True}},
        {
            "version": "1.0",
            "updateDataModel": {
                "surfaceId": surface_id,
                "path": "/",
                "value": {
                    "stage": "discover",
                    "uncachedLuxuryBrand": brand_label,
                    "products": [{"sku": p.get("sku"), "name": p.get("name")} for p in top],
                },
            },
        },
        {"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": components}},
    ]


def build_bsr_collab_composer_surface(
    products: list[dict[str, Any]],
    workspace_context: dict[str, str] | None = None,
    user_message: str = "",
    surface_id: str = DEFAULT_SURFACE_ID,
) -> list[dict[str, Any]]:
    """Deterministic A2UI v1.0 surface for BsrCollabRequestComposer."""
    msg_lower = (user_message or "").lower()
    req_type = (
        "COI" if "coi" in msg_lower or "insurance" in msg_lower
        else "DISP" if "display" in msg_lower or "model suite" in msg_lower or "punch" in msg_lower
        else "EOL" if "eol" in msg_lower or "substitute" in msg_lower or "eta" in msg_lower
        else "TECH" if "208v" in msg_lower or "ada" in msg_lower or "baba" in msg_lower
        else "SPA"
    )
    proj_id = _clean_str((workspace_context or {}).get("active_project_id")) or "ACTIVE-PROJECT"
    rev_id = _clean_str((workspace_context or {}).get("quote_revision_id")) or "REV-DRAFT-1"
    line_items = [
        {
            "sku": p.get("sku"),
            "name": p.get("name"),
            "qty": 10,
            "unitMsrpUsd": round(float(p.get("effective_price_usd") or p.get("msrp_usd") or 0.0), 2),
        }
        for p in products[:4]
    ]
    return [
        {"version": "1.0", "createSurface": {"surfaceId": surface_id, "catalogId": LG_B2B_CATALOG_ID}},
        {
            "version": "1.0",
            "updateComponents": {
                "surfaceId": surface_id,
                "components": [
                    {"id": "root", "component": "Column", "children": ["hdrBlock", "collabComposer"]},
                    {
                        "id": "hdrBlock",
                        "component": "SectionHeader",
                        "eyebrow": "LG COMMERCIAL SALES COLLABORATION",
                        "title": f"Sales Rep Review Request Composer ([UC7-{req_type}])",
                        "subtitle": f"Project {proj_id} · Freeze revision {rev_id} and route to your assigned LG Sales Rep.",
                        "badge": f"UC7-{req_type}",
                        "badgeTone": "indigo",
                    },
                    {
                        "id": "collabComposer",
                        "component": "BsrCollabRequestComposer",
                        "title": "Structured Sales Rep Review Request",
                        "projectId": proj_id,
                        "quoteRevisionId": rev_id,
                        "selectedRequestType": req_type,
                        "pricingBadge": "Reference Budget Estimate (Non-Binding)",
                        "deliveryTier": "standard",
                        "accessoriesNote": "Mandatory install kits listed at $0 / TBD (LG Sales Rep Quote Required)",
                        "lineItems": line_items,
                        "summaryDraft": (user_message or f"{req_type} review request for {len(line_items)} LG models")[:160],
                        "actions": [
                            {"label": "Open Sales Rep Requests", "variant": "primary", "actionName": "submit_bsr_request", "context": {"projectId": proj_id, "requestType": req_type}},
                            {"label": "Find EOL Substitutes", "variant": "default", "actionName": "open_eol_substitutes", "context": {"sku": line_items[0]["sku"] if line_items else ""}},
                        ],
                    },
                ],
            },
        },
    ]


def _record_history(session_state: dict[str, Any], user_message: str, stage: str, reply: str) -> None:
    hist = list(session_state.get("conversationHistory") or [])
    hist.append({
        "user": user_message[:140],
        "stage": stage,
        "reply": reply[:160],
    })
    session_state["conversationHistory"] = hist[-6:]


def _finalize_advisory_turn(
    cfg: dict[str, Any],
    session_id: str,
    session_state: dict[str, Any],
    nl_ctx: dict[str, Any],
    reply_txt: str,
    adv_meta: dict[str, Any],
    data_source: str,
) -> dict[str, Any]:
    sqlite_path = cfg["sqlitePath"]
    user_message = nl_ctx["user_message"]
    inferred = adv_meta.get("inferredSlots") if isinstance(adv_meta.get("inferredSlots"), dict) else {}
    adv_ctx = dict(session_state.get("advisoryContext") or {})
    for k, v in inferred.items():
        if v not in (None, "", []):
            adv_ctx[k] = v
    session_state["advisoryContext"] = adv_ctx
    # Preserve existing active workspace stage when already in a workflow; only mark advisory in history
    _record_history(session_state, user_message, "advisory", reply_txt)
    _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
    bridges = list(adv_meta.get("suggestedBridges") or [])[:_MAX_ADVISORY_BRIDGES]
    return {
        "session_id": session_id,
        "stage": "advisory",
        "surfaceType": "B2B Advisory",
        "ui_action": "preserve",
        "data_source": data_source,
        "fast_path": False,
        "decision_trace": nl_ctx.get("decision_trace"),
        "timings_ms": nl_ctx.get("timings_ms"),
        "reply": reply_txt,
        "advisory_bridges": bridges,
        "advisory_meta": adv_meta,
        "a2ui_messages": [],
    }


def _finalize_nl_turn(
    cfg: dict[str, Any],
    session_id: str,
    session_state: dict[str, Any],
    nl_ctx: dict[str, Any],
    llm_reply: str | None,
    llm_messages: list[dict[str, Any]] | None,
    composer_model: str | None = None,
) -> dict[str, Any]:
    sqlite_path = cfg["sqlitePath"]
    criteria = nl_ctx["criteria"]
    competitor = nl_ctx["competitor"]
    fallback_note = nl_ctx["fallback_note"]
    data_source = nl_ctx["data_source"]
    items = nl_ctx["items"]
    diag = nl_ctx.get("diag") or {}
    facets = diag.get("facets") or {}
    turn_mode = nl_ctx.get("turn_mode") or "DISCOVER"
    next_axis = nl_ctx.get("next_axis") or "CATEGORY"
    decision_trace = nl_ctx.get("decision_trace")
    clarifying_question = nl_ctx.get("clarifying_question") or ""
    user_message = nl_ctx["user_message"]

    if nl_ctx.get("uncached_luxury_brand"):
        brand_lbl = nl_ctx["uncached_luxury_brand"]
        ws_ctx = nl_ctx.get("workspace_context") or {}
        reply_txt = (
            f"Verified third-party specs for {brand_lbl} are not cached in our catalog (Zero Runtime API calls). "
            f"Showing grounded LG Studio / LG Signature options with a 1-click [UC7-SPA] request to your LG Sales Rep."
        )
        msgs = build_uncached_luxury_surface(
            brand_lbl,
            items,
            workspace_context=ws_ctx,
            user_message=user_message,
        )
        session_state["stage"] = "discover"
        _record_history(session_state, user_message, "discover", reply_txt)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": "Luxury SPA Guidance",
            "uncachedLuxuryBrand": brand_lbl,
            "data_source": "LG Luxury Catalog + Sales Rep SPA Guard",
            "fast_path": True,
            "decision_trace": decision_trace,
            "reply": reply_txt,
            "a2ui_messages": msgs,
        }

    if nl_ctx.get("domain_gate") == "COLLAB_REQUEST":
        sub_intent = nl_ctx.get("collab_sub_intent") or "bsr_request"
        ws_ctx = nl_ctx.get("workspace_context") or {}
        if sub_intent == "submittal":
            reply_txt = "Generated Submittal Readiness Gap Audit from the verified LG commercial catalog. Missing items can be routed directly as a [UC7-TECH] Sales Rep sign-off request."
            msgs = build_submittal_readiness_surface(items, workspace_context=ws_ctx)
            surface_type = "Submittal Audit"
        else:
            reply_txt = "Prepared structured Sales Rep collaboration composer with frozen revision reference and $0 / TBD installation kit checklist."
            msgs = build_bsr_collab_composer_surface(items, workspace_context=ws_ctx, user_message=user_message)
            surface_type = "Sales Rep Collaboration"
        session_state["stage"] = "discover"
        _record_history(session_state, user_message, "discover", reply_txt)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "discover",
            "surfaceType": surface_type,
            "domain_gate": "COLLAB_REQUEST",
            "workspace_context": ws_ctx,
            "data_source": "SQLite Partner Collab Engine",
            "fast_path": True,
            "decision_trace": decision_trace,
            "reply": reply_txt,
            "a2ui_messages": msgs,
        }

    if turn_mode == "OUT_OF_SCOPE":
        reply_txt = (
            "This studio covers LG North America commercial Refrigeration, Cooking, Washers & Dryers, and Dishwashers. "
            "Select a supported appliance line below to get started."
        )
        session_state["stage"] = "out_of_scope"
        _record_history(session_state, user_message, "out_of_scope", reply_txt)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "out_of_scope",
            "data_source": "Catalog Scope Guard",
            "fast_path": True,
            "decision_trace": decision_trace,
            "reply": reply_txt,
            "a2ui_messages": build_out_of_scope_surface(user_message, facets, counts=CatalogRepository(sqlite_path).summary_counts()),
        }

    if llm_messages is not None:
        bp = nl_ctx.get("blueprint") or {}
        stage = (
            "clarify" if turn_mode == "AMBIGUOUS"
            else "narrow" if turn_mode == "NARROW_WITH_PREVIEW"
            else "tradeoff" if turn_mode == "RELAXED_TRADEOFF"
            else "quote" if criteria["intent"] == "package_quote"
            else "book" if criteria["intent"] == "booking"
            else bp.get("stage") if bp.get("stage")
            else "compare" if criteria["intent"] == "compare"
            else "inspect" if criteria["intent"] == "inspect"
            else "discover"
        )
        reply_txt = (llm_reply or "Updated workspace.") + fallback_note
        session_state["stage"] = stage
        _record_history(session_state, user_message, stage, reply_txt)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": stage,
            "data_source": f"{data_source} · {composer_model or cfg['llm']['model']}",
            "fast_path": False,
            "decision_trace": decision_trace,
            "blueprint": nl_ctx.get("blueprint"),
            "timings_ms": nl_ctx.get("timings_ms"),
            "reply": reply_txt,
            "a2ui_messages": llm_messages,
        }

    if turn_mode == "AMBIGUOUS":
        reply_txt = clarifying_question or (
            "Let's narrow down your B2B project scope. Choose a kitchen or laundry category, budget ceiling, or compliance requirement below."
        )
        session_state["stage"] = "clarify"
        _record_history(session_state, user_message, "clarify", reply_txt)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "clarify",
            "data_source": f"{data_source} · Guided Intake",
            "fast_path": True,
            "decision_trace": decision_trace,
            "reply": reply_txt,
            "a2ui_messages": build_clarification_surface(
                session_state.get("activeSlots") or {}, facets, clarifying_question, next_axis=next_axis
            ),
        }

    if turn_mode == "RELAXED_TRADEOFF":
        relaxed_list = diag.get("relaxed_fields") or []
        reply_txt = (
            f"0 models match every constraint simultaneously ({', '.join(relaxed_list)}). "
            f"Showing {len(items)} closest verified LG models and trade-off paths.{fallback_note}"
        )
        session_state["stage"] = "tradeoff"
        _record_history(session_state, user_message, "tradeoff", reply_txt)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "tradeoff",
            "data_source": f"{data_source} · Trade-Off Advisor",
            "fast_path": True,
            "decision_trace": decision_trace,
            "reply": reply_txt,
            "a2ui_messages": build_tradeoff_surface(
                items,
                session_state.get("activeSlots") or {},
                relaxed_list,
                facets,
                category_pool=nl_ctx.get("category_pool"),
            ),
        }

    if turn_mode == "NARROW_WITH_PREVIEW":
        reply_txt = clarifying_question or (
            f"Found {diag.get('exact_count', len(items))} verified LG matches in scope. Pick a live spec chip below to narrow further.{fallback_note}"
        )
        session_state["stage"] = "narrow"
        _record_history(session_state, user_message, "narrow", reply_txt)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": "narrow",
            "data_source": f"{data_source} · Guided Narrowing",
            "fast_path": True,
            "decision_trace": decision_trace,
            "reply": reply_txt,
            "a2ui_messages": build_narrow_preview_surface(
                items,
                session_state.get("activeSlots") or {},
                facets,
                clarifying_question=clarifying_question,
                competitor=competitor,
                exact_count=int(diag.get("exact_count") or len(items)),
                next_axis=next_axis,
            ),
        }

    bp_tpl = (nl_ctx.get("blueprint") or {}).get("template") or ""
    if bp_tpl not in ("UNIT_MIX_BOM", "RFP_VE_BOARD", "PARETO_EXPLORER", "SUITE_ELEVATION"):
        if criteria["intent"] == "inspect" and items:
            product = items[0]
            reply_txt = f"Opened gallery, clearances, packages, and 2026 rebate inspector for {product['sku']}.{fallback_note}"
            session_state.update({"stage": "inspect", "selectedSku": product["sku"]})
            _record_history(session_state, user_message, "inspect", reply_txt)
            _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
            return {
                "session_id": session_id,
                "stage": "inspect",
                "data_source": data_source,
                "fast_path": False,
                "decision_trace": decision_trace,
                "reply": reply_txt,
                "a2ui_messages": build_product_detail_surface(product, repo=CatalogRepository(sqlite_path)),
            }

        if criteria["intent"] == "package_quote" and items:
            product = items[0]
            quote_data = calculate_b2b_quote(product, criteria.get("units", 10))
            reply_txt = f"Prepared a {quote_data['units']}-unit B2B quote for {product['sku']} (${quote_data['totalUsd']:,.2f} USD).{fallback_note}"
            session_state.update({"stage": "quote", "selectedSku": product["sku"], "lastQuote": quote_data})
            _record_history(session_state, user_message, "quote", reply_txt)
            _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
            return {
                "session_id": session_id,
                "stage": "quote",
                "data_source": f"{data_source} · Deterministic USD Quote & TCO Engine",
                "fast_path": True,
                "decision_trace": decision_trace,
                "reply": reply_txt,
                "a2ui_messages": build_quote_surface(product, quote_data),
            }

        if criteria["intent"] == "booking" and items:
            product = items[0]
            quote_data = session_state.get("lastQuote") or calculate_b2b_quote(product, criteria.get("units", 10))
            reply_txt = f"Opened B2B consultation scheduling for {product['sku']}.{fallback_note}"
            session_state.update({"stage": "book", "selectedSku": product["sku"], "lastQuote": quote_data})
            _record_history(session_state, user_message, "book", reply_txt)
            _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
            return {
                "session_id": session_id,
                "stage": "book",
                "data_source": f"{data_source} · Deterministic Booking Flow",
                "fast_path": True,
                "decision_trace": decision_trace,
                "reply": reply_txt,
                "a2ui_messages": build_booking_surface(product, quote_data),
            }

        if criteria["intent"] == "compare" and len(items) >= 2:
            reply_txt = f"Side-by-side comparison of top {min(3, len(items))} LG models.{fallback_note}"
            session_state["stage"] = "compare"
            _record_history(session_state, user_message, "compare", reply_txt)
            _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
            return {
                "session_id": session_id,
                "stage": "compare",
                "data_source": data_source,
                "fast_path": False,
                "decision_trace": decision_trace,
                "reply": reply_txt,
                "a2ui_messages": build_compare_surface(items),
            }

    bp = nl_ctx.get("blueprint")
    if bp and items:
        bp_stage = bp.get("stage") or "discover"
        reply_txt = f"Found {len(items)} LG North America B2B models ({bp.get('surfaceType', 'Product Discovery')}).{fallback_note}"
        session_state["stage"] = bp_stage
        _record_history(session_state, user_message, bp_stage, reply_txt)
        _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
        return {
            "session_id": session_id,
            "stage": bp_stage,
            "data_source": data_source,
            "fast_path": False,
            "decision_trace": decision_trace,
            "blueprint": bp,
            "timings_ms": nl_ctx.get("timings_ms"),
            "reply": reply_txt,
            "a2ui_messages": build_blueprint_surface(
                bp, items, competitor, criteria, session_state, streaming_commentary=False, fallback_note=fallback_note
            ),
        }

    reply_txt = f"Found {len(items)} LG North America B2B models matching your criteria.{fallback_note}"
    session_state["stage"] = "discover"
    _record_history(session_state, user_message, "discover", reply_txt)
    _SESSION_STORE.set(session_id, session_state, cfg["sessionTtlSeconds"], sqlite_path=sqlite_path)
    return {
        "session_id": session_id,
        "stage": "discover",
        "data_source": data_source,
        "fast_path": False,
        "decision_trace": decision_trace,
        "reply": reply_txt,
        "a2ui_messages": build_discovery_surface(items, criteria, competitor=competitor),
    }


def _new_session_state() -> dict[str, Any]:
    """Single source of truth for initializing and resetting a UC7 B2B session."""
    return {
        "stage": "concierge",
        "units": 10,
        "units_explicit": False,
        "installPlan": "standard",
        "warrantyPlan": "standard_1yr",
        "includeSiteSurvey": False,
        "selectedSku": None,
        "lastQuote": None,
        "candidateSkus": [],
        "activeSlots": {},
        "activeSuite": None,
        "activeRfp": None,
        "paretoState": None,
        "activeElevation": None,
        "advisoryContext": {},
        "conversationHistory": [],
    }


def _sanitize_crm_context(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        return {}
    allowed_keys = (
        "accountId",
        "accountName",
        "industry",
        "billingCity",
        "billingState",
        "opportunityId",
        "opportunityName",
    )
    cleaned: dict[str, str] = {}
    for key in allowed_keys:
        val = _clean_str(raw.get(key))
        if val:
            cleaned[key] = val[:120]
    return cleaned


def _sanitize_workspace_context(raw: Any) -> dict[str, str]:
    """Keep only navigation/workspace context from client; never accept pricing/tax/credit fields."""
    if not isinstance(raw, dict):
        return {}
    allowed_keys = (
        "active_tab",
        "active_project_id",
        "quote_revision_id",
        "portal_role",
    )
    cleaned: dict[str, str] = {}
    for key in allowed_keys:
        val = _clean_str(raw.get(key))
        if val:
            cleaned[key] = val[:64]
    return cleaned


def _load_or_init_session(req: Uc7TurnRequest, sqlite_path: str) -> tuple[str, dict[str, Any]]:
    session_id = _clean_str(req.session_id) or f"uc7_{uuid.uuid4().hex[:12]}"
    session_state = _SESSION_STORE.get(session_id, sqlite_path=sqlite_path) or _new_session_state()
    crm_ctx = _sanitize_crm_context(req.crm_context)
    if crm_ctx:
        session_state["crmContext"] = crm_ctx
    ws_ctx = _sanitize_workspace_context(req.workspace_context)
    if ws_ctx:
        session_state["workspaceContext"] = ws_ctx
    return session_id, session_state


def _is_deterministic_turn(nl_ctx: dict[str, Any]) -> bool:
    """Return True when the turn belongs to a deterministic workflow surface (skipping gpt-6-luna)."""
    if nl_ctx.get("uncached_luxury_brand"):
        return True
    if nl_ctx.get("domain_gate") == "COLLAB_REQUEST":
        return True
    if nl_ctx.get("turn_mode") in ("OUT_OF_SCOPE", "AMBIGUOUS", "RELAXED_TRADEOFF"):
        return True
    if not nl_ctx.get("requested_sku_verified", True):
        return False
    criteria = nl_ctx.get("criteria") or {}
    if criteria.get("intent") in ("package_quote", "booking") and criteria.get("lg_sku") and nl_ctx.get("items"):
        return True
    return False


def _resolve_surface_type(stage: str, stream_surface_type: str | None) -> str:
    """Resolve badge surfaceType while preventing stale 'Concierge' meta from overriding active turns."""
    cleaned = _clean_str(stream_surface_type)
    if cleaned and not (cleaned == "Concierge" and stage != "concierge"):
        return cleaned
    return STAGE_SURFACE_TYPES.get(stage or "", "Product Discovery")


async def _handle_turn_logic(req: Uc7TurnRequest, cfg: dict[str, Any]) -> dict[str, Any]:
    sqlite_path = cfg["sqlitePath"]
    session_id, session_state = _load_or_init_session(req, sqlite_path)
    repo = CatalogRepository(sqlite_path)

    if req.action is not None:
        res = _execute_action_fast_path(req, cfg, repo, session_id, session_state)
        res["surfaceType"] = _clean_str(res.get("surfaceType")) or STAGE_SURFACE_TYPES.get(res.get("stage", ""), "Workspace")
        return res

    nl_ctx = await _prepare_nl_context(req, cfg, repo, session_state)
    if nl_ctx.get("turn_mode") == "ADVISORY":
        adv_stream_meta: dict[str, Any] = {}
        facets = (nl_ctx.get("diag") or {}).get("facets") or {}
        adv_reply, adv_meta = await fetch_advisory_llm(
            cfg=cfg,
            user_message=nl_ctx["user_message"],
            criteria=nl_ctx["criteria"],
            facets=facets,
            session_state=session_state,
            stream_meta=adv_stream_meta,
        )
        if not adv_reply or adv_meta is None:
            adv_reply, adv_meta = _build_fallback_advisory_response(
                nl_ctx["user_message"], nl_ctx["criteria"], facets, session_state
            )
            adv_source = "SQLite B2B Advisory Engine"
        else:
            adv_source = f"B2B Domain Advisory · {adv_stream_meta.get('composerModel') or DEFAULT_DECISION_SLOT_MODEL}"
        return _finalize_advisory_turn(
            cfg=cfg,
            session_id=session_id,
            session_state=session_state,
            nl_ctx=nl_ctx,
            reply_txt=adv_reply,
            adv_meta=adv_meta,
            data_source=adv_source,
        )

    if _is_deterministic_turn(nl_ctx) or nl_ctx.get("turn_mode") == "NARROW_WITH_PREVIEW":
        res = _finalize_nl_turn(cfg, session_id, session_state, nl_ctx, None, None)
        res["surfaceType"] = STAGE_SURFACE_TYPES.get(res["stage"], "Workspace")
        return res

    stream_meta: dict[str, Any] = {}
    llm_reply: str | None = None
    llm_messages: list[dict[str, Any]] | None = None
    if (cfg.get("decisionLlm") or {}).get("apiKey") and nl_ctx.get("items"):
        bp = nl_ctx["blueprint"]
        comm_reply, comm_patch = await fetch_commentary_patch_llm(
            cfg=cfg,
            user_message=nl_ctx["user_message"],
            products=nl_ctx["items"],
            competitor=nl_ctx["competitor"],
            blueprint=bp,
            session_state=session_state,
            criteria=nl_ctx["criteria"],
            stream_meta=stream_meta,
        )
        if comm_reply or comm_patch is not None:
            llm_reply = comm_reply
            llm_messages = build_blueprint_surface(
                blueprint=bp,
                items=nl_ctx["items"],
                competitor=nl_ctx["competitor"],
                criteria=nl_ctx["criteria"],
                session_state=session_state,
                commentary=comm_patch or {"subtitle": comm_reply},
                streaming_commentary=False,
                fallback_note=nl_ctx["fallback_note"],
            )
        else:
            llm_reply, llm_messages = await call_structured_planner_llm(
                cfg=cfg,
                user_message=nl_ctx["user_message"],
                products=nl_ctx["items"],
                competitor=nl_ctx["competitor"],
                session_state=session_state,
                criteria=nl_ctx["criteria"],
                stream_meta=stream_meta,
            )
    if llm_messages is None and (cfg.get("llm") or {}).get("apiKey"):
        llm_reply, llm_messages = await call_azure_responses_llm(
            cfg=cfg,
            user_message=nl_ctx["user_message"],
            products=nl_ctx["items"],
            competitor=nl_ctx["competitor"],
            session_state=session_state,
            criteria=nl_ctx["criteria"],
            stream_llm=False,
            reasoning_effort=req.reasoning_effort,
            stream_meta=stream_meta,
        )
    res = _finalize_nl_turn(
        cfg,
        session_id,
        session_state,
        nl_ctx,
        llm_reply,
        llm_messages,
        composer_model=stream_meta.get("composerModel"),
    )
    res["surfaceType"] = _resolve_surface_type(res.get("stage", ""), stream_meta.get("surfaceType") or (nl_ctx.get("blueprint") or {}).get("surfaceType"))
    return res


def _sse_event(event_name: str, data: dict[str, Any]) -> str:
    return f"event: {event_name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _get_header_ci(headers: Any, name: str) -> str:
    if not headers:
        return ""
    val = headers.get(name) if hasattr(headers, "get") else None
    if val is not None:
        return _clean_str(val)
    target = name.lower()
    for k, v in dict(headers).items():
        if str(k).lower() == target:
            return _clean_str(v)
    return ""


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64url_decode(raw: str) -> bytes:
    pad = "=" * ((4 - len(raw) % 4) % 4)
    return base64.urlsafe_b64decode(f"{raw}{pad}".encode("ascii"))


def _derive_stream_signing_key(cfg: dict[str, Any]) -> bytes:
    secret = _clean_str(cfg.get("streamTokenSecret") or cfg.get("serviceApiKey"))
    if not secret:
        return b""
    return hmac.new(secret.encode("utf-8"), b"uc7-sf-stream-token-v1", hashlib.sha256).digest()


def mint_uc7_stream_token(
    cfg: dict[str, Any],
    sf_user: str,
    org_id: str,
    now_ts: int | None = None,
) -> dict[str, Any]:
    signing_key = _derive_stream_signing_key(cfg)
    if not signing_key:
        raise HTTPException(503, "UC7 service auth not configured", headers=_NO_STORE_HEADERS)
    now = int(time.time() if now_ts is None else now_ts)
    ttl = max(60, min(900, int(cfg.get("streamTokenTtlSeconds") or DEFAULT_STREAM_TOKEN_TTL_SECONDS)))
    exp = now + ttl
    claims = {
        "ver": 1,
        "sub": _clean_str(sf_user) or "salesforce",
        "org_id": _clean_str(org_id),
        "scope": UC7_STREAM_TOKEN_SCOPE,
        "iat": now,
        "exp": exp,
        "jti": secrets.token_hex(12),
    }
    payload_b64 = _b64url_encode(json.dumps(claims, separators=(",", ":"), sort_keys=True).encode("utf-8"))
    sig = hmac.new(signing_key, payload_b64.encode("ascii"), hashlib.sha256).digest()
    token = f"{UC7_STREAM_TOKEN_PREFIX}{payload_b64}.{_b64url_encode(sig)}"
    return {
        "token": token,
        "expiresAt": exp,
        "ttlSeconds": ttl,
        "scope": UC7_STREAM_TOKEN_SCOPE,
        "ociBaseUrl": _clean_str(cfg.get("streamTokenPublicBaseUrl") or DEFAULT_STREAM_PUBLIC_BASE_URL).rstrip("/"),
    }


def _check_stream_rate_limit(bucket_key: str, now_ts: float) -> None:
    cutoff = now_ts - 60.0
    with _STREAM_RATE_LOCK:
        stamps = [ts for ts in _STREAM_RATE_BUCKETS.get(bucket_key, []) if ts > cutoff]
        if len(stamps) >= UC7_STREAM_RATE_LIMIT_MAX:
            _STREAM_RATE_BUCKETS[bucket_key] = stamps
            raise HTTPException(429, "UC7 stream rate limit exceeded", headers=_NO_STORE_HEADERS)
        stamps.append(now_ts)
        _STREAM_RATE_BUCKETS[bucket_key] = stamps


def verify_uc7_stream_token(
    token: str,
    cfg: dict[str, Any],
    origin: str = "",
    now_ts: float | None = None,
) -> dict[str, Any]:
    signing_key = _derive_stream_signing_key(cfg)
    if not signing_key or not token.startswith(UC7_STREAM_TOKEN_PREFIX):
        raise HTTPException(401, "Invalid UC7 stream token", headers=_NO_STORE_HEADERS)
    body = token[len(UC7_STREAM_TOKEN_PREFIX):]
    parts = body.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise HTTPException(401, "Invalid UC7 stream token format", headers=_NO_STORE_HEADERS)
    payload_b64, sig_b64 = parts
    expected_sig = _b64url_encode(hmac.new(signing_key, payload_b64.encode("ascii"), hashlib.sha256).digest())
    if not hmac.compare_digest(sig_b64, expected_sig):
        raise HTTPException(401, "Invalid UC7 stream token signature", headers=_NO_STORE_HEADERS)
    try:
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(401, "Malformed UC7 stream token payload", headers=_NO_STORE_HEADERS) from exc
    if not isinstance(claims, dict):
        raise HTTPException(401, "Malformed UC7 stream token claims", headers=_NO_STORE_HEADERS)
    if claims.get("ver") != 1 or claims.get("scope") != UC7_STREAM_TOKEN_SCOPE:
        raise HTTPException(401, "Invalid UC7 stream token scope", headers=_NO_STORE_HEADERS)
    now = time.time() if now_ts is None else float(now_ts)
    try:
        exp = float(claims.get("exp") or 0)
    except (TypeError, ValueError) as exc:
        raise HTTPException(401, "Invalid UC7 stream token expiry", headers=_NO_STORE_HEADERS) from exc
    if exp <= now:
        raise HTTPException(401, "Expired UC7 stream token", headers=_NO_STORE_HEADERS)

    clean_origin = _clean_str(origin).rstrip("/").lower()
    allowed_origins = cfg.get("allowedStreamOrigins") or []
    if clean_origin and allowed_origins and clean_origin not in allowed_origins:
        raise HTTPException(403, "Origin not allowed for UC7 stream token", headers=_NO_STORE_HEADERS)

    sub = _clean_str(claims.get("sub")) or "salesforce"
    org_id = _clean_str(claims.get("org_id"))
    _check_stream_rate_limit(f"{org_id}:{sub}", now)
    return {
        "auth_type": "salesforce_stream_token",
        "caller": sub,
        "org_id": org_id,
        "scope": UC7_STREAM_TOKEN_SCOPE,
        "jti": _clean_str(claims.get("jti")),
    }


def _decode_jwt_payload_unverified(raw_token: str) -> dict[str, Any]:
    """Extract verified claims payload segment AFTER verify_uc3_liam_user signature/revocation check succeeds."""
    parts = _clean_str(raw_token).split(".")
    if len(parts) != 3 or not parts[1]:
        return {}
    padded = parts[1] + ("=" * ((4 - len(parts[1]) % 4) % 4))
    try:
        decoded = base64.urlsafe_b64decode(padded.encode("ascii"))
        parsed = json.loads(decoded.decode("utf-8"))
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


def _extract_verified_firebase_caller(raw_token: str, verify_result: Any) -> dict[str, Any]:
    """Normalize Firebase caller identity without leaking liam.json config secrets (e.g. callKey)."""
    uid = ""
    email = ""
    name = ""
    if isinstance(verify_result, dict):
        uid = _clean_str(verify_result.get("uid") or verify_result.get("user_id") or verify_result.get("sub"))
        email = _clean_str(verify_result.get("email")).lower()
        name = _clean_str(verify_result.get("name"))
    if not uid or not email:
        claims = _decode_jwt_payload_unverified(raw_token)
        uid = uid or _clean_str(claims.get("user_id") or claims.get("sub") or claims.get("uid"))
        email = email or _clean_str(claims.get("email")).lower()
        name = name or _clean_str(claims.get("name"))
    return {
        "auth_type": "firebase",
        "uid": uid or "firebase_user",
        "email": email,
        "name": name,
    }


def verify_uc7_caller(request: Request) -> dict[str, Any]:
    """Authorize either Salesforce Named Credential (X-UC7-Service-Key), short-lived SF stream token, or Firebase Bearer user."""
    provided_key = _get_header_ci(request.headers, "X-UC7-Service-Key")
    if provided_key:
        expected_key = load_uc7_config().get("serviceApiKey", "")
        if expected_key and hmac.compare_digest(provided_key, expected_key):
            return {
                "auth_type": "salesforce_service_key",
                "caller": _get_header_ci(request.headers, "X-Salesforce-User") or "salesforce",
            }
        raise HTTPException(401, "Invalid UC7 service key", headers=_NO_STORE_HEADERS)

    auth_header = _get_header_ci(request.headers, "Authorization")
    parts = auth_header.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise HTTPException(401, "Missing bearer token", headers=_NO_STORE_HEADERS)
    raw_token = parts[1].strip()
    if raw_token.startswith(UC7_STREAM_TOKEN_PREFIX):
        return verify_uc7_stream_token(
            raw_token,
            load_uc7_config(),
            origin=_get_header_ci(request.headers, "Origin"),
        )
    verified = verify_uc3_liam_user(raw_token)
    return _extract_verified_firebase_caller(raw_token, verified)


@router.post("/uc7/a2ui/auth/stream-token")
async def uc7_mint_stream_token(request: Request):
    cfg = load_uc7_config()
    provided_key = _get_header_ci(request.headers, "X-UC7-Service-Key")
    expected_key = cfg.get("serviceApiKey", "")
    if not provided_key or not expected_key or not hmac.compare_digest(provided_key, expected_key):
        raise HTTPException(401, "Valid X-UC7-Service-Key is required", headers=_NO_STORE_HEADERS)
    sf_user = _get_header_ci(request.headers, "X-Salesforce-User") or "salesforce"
    org_id = _get_header_ci(request.headers, "X-Salesforce-Org-Id") or ""
    return JSONResponse(mint_uc7_stream_token(cfg, sf_user, org_id), status_code=200, headers=_NO_STORE_HEADERS)


def _collect_subtree_ids_server(comp_map: dict[str, dict[str, Any]], root_id: str, visited: set[str]) -> None:
    if not root_id or root_id in visited:
        return
    visited.add(root_id)
    comp = comp_map.get(root_id)
    if not isinstance(comp, dict):
        return
    children = comp.get("children")
    if isinstance(children, list):
        for child_id in children:
            if isinstance(child_id, str):
                _collect_subtree_ids_server(comp_map, child_id, visited)
    child_ref = comp.get("child")
    if isinstance(child_ref, str):
        _collect_subtree_ids_server(comp_map, child_ref, visited)


def _split_a2ui_messages_into_waves(
    messages: list[dict[str, Any]],
) -> list[tuple[dict[str, Any] | None, list[dict[str, Any]]]]:
    """Split a full A2UI surface batch into cumulative block-by-block SSE waves."""
    if not messages:
        return []
    setup_msgs: list[dict[str, Any]] = []
    comp_msgs: list[dict[str, Any]] = []
    other_msgs: list[dict[str, Any]] = []
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        if "deleteSurface" in msg or "createSurface" in msg or "updateDataModel" in msg:
            setup_msgs.append(msg)
        elif "updateComponents" in msg:
            comp_msgs.append(msg)
        else:
            other_msgs.append(msg)

    waves: list[tuple[dict[str, Any] | None, list[dict[str, Any]]]] = []
    if setup_msgs:
        waves.append((None, setup_msgs))

    for cmsg in comp_msgs:
        uc = cmsg.get("updateComponents") or {}
        surface_id = uc.get("surfaceId") or DEFAULT_SURFACE_ID
        all_comps = [c for c in (uc.get("components") or []) if isinstance(c, dict) and isinstance(c.get("id"), str)]
        comp_map = {str(c["id"]): c for c in all_comps}
        root_comp = comp_map.get("root")
        root_children = [c for c in (root_comp.get("children") or []) if isinstance(c, str)] if isinstance(root_comp, dict) else []
        if not root_comp or len(root_children) <= 1:
            waves.append((None, [cmsg]))
            continue
        cumulative_ids: set[str] = {"root"}
        total_blocks = len(root_children)
        for idx, child_id in enumerate(root_children):
            _collect_subtree_ids_server(comp_map, child_id, cumulative_ids)
            wave_root = {**root_comp, "children": root_children[: idx + 1]}
            wave_comps = [
                wave_root if comp["id"] == "root" else comp
                for comp in all_comps
                if comp["id"] in cumulative_ids
            ]
            child_comp = comp_map.get(child_id) or {}
            meta = {
                "component": str(child_comp.get("component") or "Block"),
                "id": child_id,
                "blockIndex": idx + 1,
                "totalBlocks": total_blocks,
            }
            waves.append((meta, [{"version": "1.0", "updateComponents": {"surfaceId": surface_id, "components": wave_comps}}]))

    if other_msgs:
        waves.append((None, other_msgs))
    return waves


def _format_user_facing_status_source(raw_source: str) -> str:
    src = str(raw_source or "").strip()
    if "crosswalk" in src.lower() or "competitor" in src.lower():
        return "LG Spec & Crosswalk"
    if "live skulytics" in src.lower() or "live catalog" in src.lower():
        return "LG Verified Catalog (Live)"
    if "advisory" in src.lower():
        return "LG B2B Advisory"
    return "LG Commercial Catalog"


@router.get("/uc7/a2ui/health")
async def uc7_health():
    cfg = load_uc7_config()
    repo = CatalogRepository(cfg["sqlitePath"])
    counts = repo.summary_counts()
    return JSONResponse(
        {
            "status": "ok",
            "protocol": "a2ui-1.0",
            "catalogId": LG_B2B_CATALOG_ID,
            "basicCatalogId": BASIC_CATALOG_ID,
            "llmConfigured": bool(cfg["llm"]["apiKey"]),
            "serviceAuthConfigured": bool(cfg.get("serviceApiKey")),
            "streamTokenSupported": bool(cfg.get("serviceApiKey")),
            "decisionConfigured": bool(cfg["decisionLlm"]["apiKey"]),
            "decisionModel": cfg["decisionLlm"]["model"],
            "slotModel": cfg["decisionLlm"]["slotModel"],
            "uiComposerModel": cfg["decisionLlm"]["slotModel"] if cfg["decisionLlm"]["apiKey"] else cfg["llm"]["model"],
            "skulyticsConfigured": bool(cfg["skulytics"]["apiKey"]),
            "persistLiveLookups": bool(cfg["skulytics"]["persistLiveLookups"]),
            "dataRetentionTtlSeconds": int(cfg["dataRetentionTtlSeconds"]),
            "counts": counts,
        },
        status_code=200,
        headers=_NO_STORE_HEADERS,
    )


@router.get("/uc7/a2ui/catalog")
async def uc7_catalog(_user: dict = Depends(verify_uc7_caller)):
    if _user.get("auth_type") == "salesforce_stream_token":
        raise HTTPException(403, "Stream token scope is restricted to turn streaming", headers=_NO_STORE_HEADERS)
    cfg = load_uc7_config()
    repo = CatalogRepository(cfg["sqlitePath"])
    items, source = repo.search_lg_products({}, limit=25)
    return JSONResponse(
        {"source": source, "counts": repo.summary_counts(), "items": items},
        status_code=200,
        headers=_NO_STORE_HEADERS,
    )


@router.post("/uc7/a2ui/turn")
async def uc7_turn(body: Uc7TurnRequest, request: Request, _user: dict = Depends(verify_uc7_caller)):
    cfg = load_uc7_config()
    accept_header = (request.headers.get("accept") or "").lower()
    wants_sse = body.stream and ("text/event-stream" in accept_header or "application/json" not in accept_header)

    if not wants_sse:
        result = await _handle_turn_logic(body, cfg)
        return JSONResponse(result, status_code=200, headers=_NO_STORE_HEADERS)

    # Lightweight synchronous validation before entering StreamingResponse so 422 returns cleanly
    if body.action is None and not _clean_str(body.message):
        raise HTTPException(422, "Either message or action is required.", headers=_NO_STORE_HEADERS)

    sqlite_path = cfg["sqlitePath"]
    session_id, session_state = _load_or_init_session(body, sqlite_path)
    repo = CatalogRepository(sqlite_path)

    async def event_stream():
        t_turn_start = time.perf_counter()
        if body.action is not None:
            yield _sse_event("status", {"stage": "action", "message": f"Applying {body.action.name}..."})
            result = _execute_action_fast_path(body, cfg, repo, session_id, session_state)
            yield _sse_event("status", {"stage": result["stage"], "message": f"Source: {result['data_source']}"})
            surface_type = _clean_str(result.get("surfaceType")) or STAGE_SURFACE_TYPES.get(result.get("stage", ""), "Workspace")
            yield _sse_event("reply", {
                "session_id": result["session_id"],
                "stage": result["stage"],
                "surfaceType": surface_type,
                "data_source": result["data_source"],
                "fast_path": result["fast_path"],
                "reply": result["reply"],
            })
            for msg in result["a2ui_messages"]:
                yield _sse_event("a2ui_message", msg)
            yield _sse_event("done", {"session_id": result["session_id"], "count": len(result["a2ui_messages"])})
            return

        # Open SSE stream at t=0ms before awaiting intent/catalog
        yield _sse_event("status", {"stage": "routing", "message": "Analyzing request & checking LG commercial catalog..."})

        prep_queue: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue()
        scaffold_surface_created = False
        emitted_count = 0

        pref_tpl = _clean_str(body.preferred_template).upper()
        if pref_tpl not in _ADVISORY_ALLOWED_TEMPLATES:
            pref_tpl = ""

        async def _on_decision(trace: dict[str, Any]) -> None:
            ans = trace.get("answers") or {}
            scope_ch = (ans.get("scope_status") or {}).get("choice") or ""
            tpl = (ans.get("ui_template") or {}).get("choice") or (ans.get("turn_intent") or {}).get("choice") or "DISCOVER"
            wgt = (ans.get("visual_widget") or {}).get("choice") or "NONE"
            is_adv = False if pref_tpl else (scope_ch == "ADVISORY_PRE_UI" or tpl == "CHAT_ONLY_ADVISORY")
            if pref_tpl and pref_tpl != "GUIDED_INTAKE":
                tpl = pref_tpl
            await prep_queue.put(("status", {
                "stage": "advisory" if is_adv else "routing",
                **({} if is_adv else {"phase": "grounding"}),
                "surfaceType": "B2B Advisory" if is_adv else _BLUEPRINT_SURFACE_TYPES.get(tpl, ""),
                **({"ui_action": "preserve"} if is_adv else {}),
                "message": (
                    "Consulting North America B2B domain guidance..."
                    if is_adv
                    else f"Selected {_BLUEPRINT_SURFACE_TYPES.get(tpl, tpl)} · Verifying matching LG models..."
                ),
                "decision_trace": trace,
            }))

        prep_task = asyncio.create_task(_prepare_nl_context(body, cfg, repo, session_state, on_decision_ready=_on_decision))
        try:
            while not prep_task.done():
                try:
                    ev_name, ev_payload = await asyncio.wait_for(prep_queue.get(), timeout=0.05)
                    if ev_name == "a2ui_message":
                        emitted_count += 1
                        if "createSurface" in ev_payload:
                            scaffold_surface_created = True
                    yield _sse_event(ev_name, ev_payload)
                except asyncio.TimeoutError:
                    pass
            while not prep_queue.empty():
                ev_name, ev_payload = prep_queue.get_nowait()
                if ev_name == "a2ui_message":
                    emitted_count += 1
                    if "createSurface" in ev_payload:
                        scaffold_surface_created = True
                yield _sse_event(ev_name, ev_payload)
            nl_ctx = await prep_task
        finally:
            if not prep_task.done():
                prep_task.cancel()

        if nl_ctx.get("turn_mode") == "ADVISORY":
            yield _sse_event("status", {
                "stage": "advisory",
                "surfaceType": "B2B Advisory",
                "ui_action": "preserve",
                "message": "Consulting B2B domain guidance...",
            })
            adv_queue: asyncio.Queue[str] = asyncio.Queue()
            adv_stream_meta: dict[str, Any] = {}
            facets = (nl_ctx.get("diag") or {}).get("facets") or {}

            async def _on_adv_delta(chunk: str) -> None:
                await adv_queue.put(chunk)

            adv_task = asyncio.create_task(
                stream_advisory_llm(
                    cfg=cfg,
                    user_message=nl_ctx["user_message"],
                    criteria=nl_ctx["criteria"],
                    facets=facets,
                    session_state=session_state,
                    on_chat_delta=_on_adv_delta,
                    stream_meta=adv_stream_meta,
                )
            )
            t_adv_start = time.perf_counter()
            try:
                while not adv_task.done():
                    try:
                        chunk = await asyncio.wait_for(adv_queue.get(), timeout=0.05)
                        yield _sse_event("chat_delta", {"delta": chunk})
                    except asyncio.TimeoutError:
                        pass
                while not adv_queue.empty():
                    yield _sse_event("chat_delta", {"delta": adv_queue.get_nowait()})
                adv_reply, adv_meta = await adv_task
            finally:
                if not adv_task.done():
                    adv_task.cancel()

            if not adv_reply or adv_meta is None:
                adv_reply, adv_meta = _build_fallback_advisory_response(
                    nl_ctx["user_message"], nl_ctx["criteria"], facets, session_state
                )
                adv_source = "SQLite B2B Advisory Engine"
            else:
                adv_source = f"B2B Domain Advisory · {adv_stream_meta.get('composerModel') or DEFAULT_DECISION_SLOT_MODEL}"

            timings = dict(nl_ctx.get("timings_ms") or {})
            timings["advisory_ms"] = round((time.perf_counter() - t_adv_start) * 1000, 1)
            timings["total_ms"] = round((time.perf_counter() - t_turn_start) * 1000, 1)
            nl_ctx["timings_ms"] = timings
            result = _finalize_advisory_turn(
                cfg=cfg,
                session_id=session_id,
                session_state=session_state,
                nl_ctx=nl_ctx,
                reply_txt=adv_reply,
                adv_meta=adv_meta,
                data_source=adv_source,
            )
            yield _sse_event("status", {
                "stage": "advisory",
                "surfaceType": "B2B Advisory",
                "ui_action": "preserve",
                "message": f"Source: {result['data_source']}",
            })
            yield _sse_event("reply", {
                "session_id": result["session_id"],
                "stage": "advisory",
                "surfaceType": "B2B Advisory",
                "ui_action": "preserve",
                "data_source": result["data_source"],
                "fast_path": False,
                "decision_trace": result.get("decision_trace"),
                "timings_ms": result.get("timings_ms"),
                "reply": result["reply"],
                "advisory_bridges": result.get("advisory_bridges") or [],
            })
            yield _sse_event("done", {"session_id": result["session_id"], "count": 0, "ui_action": "preserve"})
            return

        if _is_deterministic_turn(nl_ctx) or nl_ctx.get("turn_mode") == "NARROW_WITH_PREVIEW":
            result = _finalize_nl_turn(cfg, session_id, session_state, nl_ctx, None, None)
            surface_type = _clean_str(result.get("surfaceType")) or STAGE_SURFACE_TYPES.get(result["stage"], "Workspace")
            yield _sse_event("status", {"stage": result["stage"], "surfaceType": surface_type, "message": _format_user_facing_status_source(result["data_source"])})
            yield _sse_event("reply", {
                "session_id": result["session_id"],
                "stage": result["stage"],
                "surfaceType": surface_type,
                "domain_gate": result.get("domain_gate") or nl_ctx.get("domain_gate") or "SPEC_QUOTE",
                "workspace_context": nl_ctx.get("workspace_context") or {},
                "data_source": result["data_source"],
                "fast_path": result.get("fast_path", True),
                "decision_trace": result.get("decision_trace"),
                "timings_ms": nl_ctx.get("timings_ms"),
                "reply": result["reply"],
            })
            if scaffold_surface_created:
                emitted_count += 1
                yield _sse_event("a2ui_message", {"version": "1.0", "deleteSurface": {"surfaceId": DEFAULT_SURFACE_ID}})
                scaffold_surface_created = False
            det_waves = _split_a2ui_messages_into_waves(result["a2ui_messages"])
            det_pause = 0.055 if len(det_waves) > 2 else 0.0
            for w_idx, (w_meta, w_msgs) in enumerate(det_waves):
                if w_meta:
                    yield _sse_event("stream_block", {**w_meta, "stage": result["stage"], "surfaceType": surface_type})
                for msg in w_msgs:
                    emitted_count += 1
                    yield _sse_event("a2ui_message", msg)
                if det_pause and w_meta and w_idx + 1 < len(det_waves):
                    await asyncio.sleep(det_pause)
            yield _sse_event("done", {"session_id": result["session_id"], "count": emitted_count})
            return

        stream_meta: dict[str, Any] = {}
        if (cfg.get("decisionLlm") or {}).get("apiKey") and nl_ctx.get("items"):
            bp = nl_ctx["blueprint"]
            bp_stage = bp["stage"]
            bp_surface_type = bp["surfaceType"]
            phase1_msgs = build_blueprint_surface(
                blueprint=bp,
                items=nl_ctx["items"],
                competitor=nl_ctx["competitor"],
                criteria=nl_ctx["criteria"],
                session_state=session_state,
                streaming_commentary=True,
                fallback_note=nl_ctx["fallback_note"],
            )
            yield _sse_event("status", {
                "stage": bp_stage,
                "surfaceType": bp_surface_type,
                "message": f"Matched {len(nl_ctx['items'])} LG models · Preparing commercial brief...",
            })
            yield _sse_event("stream_block", {
                "kind": "blueprint",
                "template": bp["template"],
                "widget": bp["widget"],
                "stage": bp_stage,
                "surfaceType": bp_surface_type,
                "timings_ms": nl_ctx.get("timings_ms"),
            })
            if scaffold_surface_created:
                emitted_count += 1
                yield _sse_event("a2ui_message", {"version": "1.0", "deleteSurface": {"surfaceId": DEFAULT_SURFACE_ID}})
                scaffold_surface_created = False
            p1_waves = _split_a2ui_messages_into_waves(phase1_msgs)
            p1_pause = 0.055 if len(p1_waves) > 2 else 0.0
            for w_idx, (w_meta, w_msgs) in enumerate(p1_waves):
                if w_meta:
                    yield _sse_event("stream_block", {**w_meta, "stage": bp_stage, "surfaceType": bp_surface_type})
                for msg in w_msgs:
                    emitted_count += 1
                    yield _sse_event("a2ui_message", msg)
                if p1_pause and w_meta and w_idx + 1 < len(p1_waves):
                    await asyncio.sleep(p1_pause)

            delta_queue: asyncio.Queue[str] = asyncio.Queue()

            async def _push_chat_delta(delta: str) -> None:
                if delta:
                    await delta_queue.put(delta)

            t_comm_start = time.perf_counter()
            comm_task = asyncio.create_task(
                stream_commentary_llm(
                    cfg=cfg,
                    user_message=nl_ctx["user_message"],
                    products=nl_ctx["items"],
                    competitor=nl_ctx["competitor"],
                    blueprint=bp,
                    session_state=session_state,
                    criteria=nl_ctx["criteria"],
                    on_chat_delta=_push_chat_delta,
                    stream_meta=stream_meta,
                )
            )
            try:
                while not comm_task.done():
                    try:
                        delta = await asyncio.wait_for(delta_queue.get(), timeout=0.05)
                        yield _sse_event("chat_delta", {"delta": delta})
                    except asyncio.TimeoutError:
                        pass
                while not delta_queue.empty():
                    yield _sse_event("chat_delta", {"delta": delta_queue.get_nowait()})
                comm_reply, comm_patch = await comm_task
            finally:
                if not comm_task.done():
                    comm_task.cancel()

            t_comm_end = time.perf_counter()
            timings = {
                **(nl_ctx.get("timings_ms") or {}),
                "commentary_ms": round((t_comm_end - t_comm_start) * 1000, 1),
                "total_ms": round((t_comm_end - t_turn_start) * 1000, 1),
            }
            nl_ctx["timings_ms"] = timings

            if comm_reply or comm_patch is not None:
                full_msgs = build_blueprint_surface(
                    blueprint=bp,
                    items=nl_ctx["items"],
                    competitor=nl_ctx["competitor"],
                    criteria=nl_ctx["criteria"],
                    session_state=session_state,
                    commentary=comm_patch or {"subtitle": comm_reply},
                    streaming_commentary=False,
                    fallback_note=nl_ctx["fallback_note"],
                )
                patch_msgs = [m for m in full_msgs if "updateComponents" in m]
                for pmsg in patch_msgs:
                    emitted_count += 1
                    yield _sse_event("a2ui_message", pmsg)
                result = _finalize_nl_turn(
                    cfg,
                    session_id,
                    session_state,
                    nl_ctx,
                    comm_reply,
                    full_msgs,
                    composer_model=stream_meta.get("composerModel"),
                )
            else:
                result = _finalize_nl_turn(cfg, session_id, session_state, nl_ctx, None, None)
                p1_ids = {
                    str(c.get("id"))
                    for m in phase1_msgs
                    if isinstance(m, dict) and isinstance(m.get("updateComponents"), dict)
                    for c in (m["updateComponents"].get("components") or [])
                    if isinstance(c, dict) and c.get("id")
                }
                final_ids = {
                    str(c.get("id"))
                    for m in result["a2ui_messages"]
                    if isinstance(m, dict) and isinstance(m.get("updateComponents"), dict)
                    for c in (m["updateComponents"].get("components") or [])
                    if isinstance(c, dict) and c.get("id")
                }
                if p1_ids != final_ids:
                    emitted_count += 1
                    yield _sse_event("a2ui_message", {"version": "1.0", "deleteSurface": {"surfaceId": DEFAULT_SURFACE_ID}})
                    patch_msgs = result["a2ui_messages"]
                else:
                    patch_msgs = [m for m in result["a2ui_messages"] if "updateComponents" in m]
                for pmsg in patch_msgs:
                    emitted_count += 1
                    yield _sse_event("a2ui_message", pmsg)

            surface_type = _resolve_surface_type(result.get("stage", ""), stream_meta.get("surfaceType") or bp_surface_type)
            yield _sse_event("status", {"stage": result["stage"], "surfaceType": surface_type, "message": _format_user_facing_status_source(result["data_source"])})
            yield _sse_event("reply", {
                "session_id": result["session_id"],
                "stage": result["stage"],
                "surfaceType": surface_type,
                "data_source": result["data_source"],
                "fast_path": result["fast_path"],
                "decision_trace": result.get("decision_trace"),
                "blueprint": bp,
                "timings_ms": timings,
                "reply": result["reply"],
            })
            yield _sse_event("done", {"session_id": result["session_id"], "count": emitted_count})
            return

        model_name = (cfg.get("llm") or {}).get("model") or DEFAULT_MODEL
        yield _sse_event("status", {
            "stage": "planning",
            "message": f"Matched {len(nl_ctx['items'])} LG models · Preparing custom workspace...",
        })
        for preview_msg in build_streaming_preview_surface(nl_ctx["user_message"], nl_ctx["items"], model_name):
            if scaffold_surface_created:
                emitted_count += 1
                yield _sse_event("a2ui_message", {"version": "1.0", "deleteSurface": {"surfaceId": DEFAULT_SURFACE_ID}})
                scaffold_surface_created = False
            emitted_count += 1
            yield _sse_event("a2ui_message", preview_msg)

        queue: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue()

        async def push_progress(ev: dict[str, Any]) -> None:
            await queue.put(("stream_progress", ev))

        async def push_block(ev: dict[str, Any]) -> None:
            await queue.put(("block", ev))

        llm_task = asyncio.create_task(
            call_azure_responses_llm(
                cfg=cfg,
                user_message=nl_ctx["user_message"],
                products=nl_ctx["items"],
                competitor=nl_ctx["competitor"],
                session_state=session_state,
                criteria=nl_ctx["criteria"],
                on_progress=push_progress,
                on_block=push_block,
                stream_llm=True,
                reasoning_effort=body.reasoning_effort,
                stream_meta=stream_meta,
            )
        )

        async def _emit_queue_event(kind: str, payload: dict[str, Any]) -> list[str]:
            chunks: list[str] = []
            if kind == "stream_progress":
                chunks.append(_sse_event("stream_progress", payload))
            elif kind == "block":
                if payload.get("kind") == "meta":
                    chunks.append(_sse_event("stream_block", {
                        "kind": "meta",
                        "surfaceType": payload.get("surfaceType"),
                        "reply": payload.get("reply"),
                    }))
                elif payload.get("kind") == "block":
                    chunks.append(_sse_event("stream_block", {
                        "kind": "block",
                        "id": payload.get("id"),
                        "component": payload.get("component"),
                        "blockIndex": payload.get("blockIndex"),
                    }))
                    for msg in payload.get("a2ui_messages") or []:
                        chunks.append(_sse_event("a2ui_message", msg))
            return chunks

        streamed_msg_count = 0
        try:
            while not llm_task.done():
                try:
                    kind, ev = await asyncio.wait_for(queue.get(), timeout=0.15)
                    for sse_chunk in await _emit_queue_event(kind, ev):
                        if sse_chunk.startswith("event: a2ui_message"):
                            streamed_msg_count += 1
                        yield sse_chunk
                except asyncio.TimeoutError:
                    pass
            while not queue.empty():
                kind, ev = queue.get_nowait()
                for sse_chunk in await _emit_queue_event(kind, ev):
                    if sse_chunk.startswith("event: a2ui_message"):
                        streamed_msg_count += 1
                    yield sse_chunk
            llm_reply, llm_messages = await llm_task
        finally:
            if not llm_task.done():
                llm_task.cancel()

        result = _finalize_nl_turn(cfg, session_id, session_state, nl_ctx, llm_reply, llm_messages)
        surface_type = _resolve_surface_type(result.get("stage", ""), stream_meta.get("surfaceType"))
        yield _sse_event("status", {"stage": result["stage"], "message": f"Source: {result['data_source']}"})
        yield _sse_event("reply", {
            "session_id": result["session_id"],
            "stage": result["stage"],
            "surfaceType": surface_type,
            "data_source": result["data_source"],
            "fast_path": result["fast_path"],
            "decision_trace": result.get("decision_trace"),
            "reply": result["reply"],
        })
        if stream_meta.get("streamed_blocks"):
            yield _sse_event("done", {"session_id": result["session_id"], "count": streamed_msg_count})
        else:
            waves = build_progressive_a2ui_waves(result["a2ui_messages"])
            for msg in waves:
                yield _sse_event("a2ui_message", msg)
            yield _sse_event("done", {"session_id": result["session_id"], "count": len(waves)})

    return StreamingResponse(event_stream(), media_type="text/event-stream", headers=_SSE_HEADERS)


@router.delete("/uc7/a2ui/sessions/{session_id}")
async def uc7_delete_session(session_id: str, _user: dict = Depends(verify_uc7_caller)):
    cfg = load_uc7_config()
    deleted = _SESSION_STORE.delete(_clean_str(session_id), sqlite_path=cfg["sqlitePath"])
    return JSONResponse({"deleted": deleted, "session_id": session_id}, status_code=200, headers=_NO_STORE_HEADERS)


def _mount_partner_router() -> None:
    partner_router_obj = None
    if __package__:
        try:
            mod = __import__(f"{__package__}.uc7_partner.partner_router", fromlist=["partner_router"])
            partner_router_obj = getattr(mod, "partner_router", None)
        except ImportError:
            partner_router_obj = None
    if partner_router_obj is None:
        for mod_path in ("server.uc7_partner.partner_router", "uc7.uc7_partner.partner_router", "uc7_partner.partner_router"):
            try:
                mod = __import__(mod_path, fromlist=["partner_router"])
                partner_router_obj = getattr(mod, "partner_router", None)
                if partner_router_obj is not None:
                    break
            except ImportError:
                continue
    if partner_router_obj is not None and hasattr(router, "include_router"):
        router.include_router(partner_router_obj)


_mount_partner_router()
