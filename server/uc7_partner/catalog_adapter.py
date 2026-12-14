"""Vendor-Agnostic Catalog Domain Adapter for UC7 Partner Portal.

Normalizes raw Skulytics / SQLite rows (and future LG PIM/MDM sources) into
schema-resilient domain objects without mutating skulytics.db at runtime.
"""

from __future__ import annotations

import re
from typing import Any

_VALID_STATUS_ACTIVE = "Active"
_ACCESSORY_KEYWORDS = (
    "part",
    "accessor",
    "pedestal",
    "stacking",
    "filter",
    "ice maker",
    "venting kit",
    "trim kit",
)

_NUM_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)")
_FRAC_IN_RE = re.compile(
    r"(?:(\d+)\s*[- ]\s*(\d+)\s*/\s*(\d+))|(?:(\d+)\s*/\s*(\d+))|(\d+(?:\.\d+)?)"
)
_TRIPLE_DIM_RE = re.compile(
    r"([0-9][0-9\s./-]*?)\s*(?:\"|in\.?)?\s*[x×X]\s*([0-9][0-9\s./-]*?)\s*(?:\"|in\.?)?\s*[x×X]\s*([0-9][0-9\s./-]*)"
)


def _clean_str(val: Any) -> str:
    if val is None:
        return ""
    return str(val).replace("\ufeff", "").strip()


def _parse_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val)
    text = _clean_str(val).replace(",", "")
    if not text or text in ("-", "N/A", "TBD", "None"):
        return None
    m = _NUM_RE.search(text)
    if not m:
        return None
    try:
        return float(m.group(1))
    except ValueError:
        return None


def parse_inch_measurement(val: Any) -> float | None:
    """Parse decimal or mixed-fraction inch values such as '31 3/8\"' or '40 1/16'."""
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val)
    text = _clean_str(val).replace('"', "").replace("in.", "").strip()
    if not text or text in ("-", "N/A", "TBD", "None"):
        return None
    m = _FRAC_IN_RE.search(text)
    if not m:
        return None
    try:
        if m.group(1) and m.group(2) and m.group(3):
            denom = float(m.group(3))
            return float(m.group(1)) + (float(m.group(2)) / denom if denom else 0.0)
        if m.group(4) and m.group(5):
            denom = float(m.group(5))
            return float(m.group(4)) / denom if denom else None
        if m.group(6):
            return float(m.group(6))
    except ValueError:
        return None
    return None


def parse_triple_dimensions(val: Any) -> tuple[float, float, float] | None:
    """Parse W x H x D dimension strings (supporting fractions) into a float triple."""
    text = _clean_str(val)
    if not text or text in ("-", "N/A", "TBD"):
        return None
    m = _TRIPLE_DIM_RE.search(text)
    if not m:
        return None
    w = parse_inch_measurement(m.group(1))
    h = parse_inch_measurement(m.group(2))
    d = parse_inch_measurement(m.group(3))
    if w and h and d and 1 <= w <= 120 and 1 <= h <= 120 and 1 <= d <= 120:
        return (round(w, 2), round(h, 2), round(d, 2))
    return None


def _is_yes(val: Any) -> bool:
    return _clean_str(val).lower() in ("yes", "true", "1", "y")


def _is_no(val: Any) -> bool:
    return _clean_str(val).lower() in ("no", "false", "0", "n")


def infer_item_role(prod: dict[str, Any] | None) -> str:
    """Classify SKU as APPLIANCE or ACCESSORY using explicit column or taxonomy fallback."""
    if not isinstance(prod, dict):
        return "APPLIANCE"
    explicit = _clean_str(prod.get("item_role")).upper()
    if explicit in ("APPLIANCE", "ACCESSORY"):
        return explicit
    hay = f"{_clean_str(prod.get('subcategory'))} {_clean_str(prod.get('detail_category'))}".lower()
    if any(tok in hay for tok in _ACCESSORY_KEYWORDS):
        return "ACCESSORY"
    return "APPLIANCE"


def infer_brand_tier(prod: dict[str, Any] | None) -> str:
    """Normalize LG brand tier to CORE | STUDIO | SIGNATURE."""
    if not isinstance(prod, dict):
        return "CORE"
    explicit = _clean_str(prod.get("brand_tier")).upper()
    if explicit in ("CORE", "STUDIO", "SIGNATURE"):
        return explicit
    brand = _clean_str(prod.get("brand_name")).lower()
    if "signature" in brand:
        return "SIGNATURE"
    if "studio" in brand:
        return "STUDIO"
    return "CORE"


def clean_certifications(prod: dict[str, Any] | None) -> list[dict[str, str]]:
    """Whitelist genuine regulatory/efficiency certifications and strip marketing copy."""
    if not isinstance(prod, dict):
        return []
    found: dict[str, str] = {}

    if prod.get("energy_star"):
        found["ENERGY STAR"] = "ENERGY STAR Certified"
    if prod.get("ada_compliant"):
        found["ADA"] = "ADA Compliant"

    certs = prod.get("certifications") if isinstance(prod.get("certifications"), list) else []
    specs = prod.get("specs") if isinstance(prod.get("specs"), list) else []
    filters = prod.get("filters") if isinstance(prod.get("filters"), list) else []

    for f in filters:
        if not isinstance(f, dict):
            continue
        field = _clean_str(f.get("field")).lower()
        val = _clean_str(f.get("value"))
        if field == "energy star rated" and _is_yes(val):
            found["ENERGY STAR"] = "ENERGY STAR Certified"
        elif "ada" in field and _is_yes(val):
            found["ADA"] = "ADA Compliant"

    for s in specs:
        if not isinstance(s, dict):
            continue
        sname = _clean_str(s.get("spec")).lower()
        val = _clean_str(s.get("value"))
        val_l = val.lower()
        if "ada compliant" in sname and _is_yes(val):
            found["ADA"] = "ADA Compliant"
        elif "energy star" in sname and _is_yes(val):
            found["ENERGY STAR"] = "ENERGY STAR Certified"
        elif "ul listed" in val_l or (sname == "ratings" and "ul" in val_l):
            found["UL"] = "UL Listed"
        elif "nsf" in val_l and "sanit" not in sname:
            found["NSF"] = "NSF Certified"

    for c in certs:
        raw_name = _clean_str(c.get("name") if isinstance(c, dict) else c)
        if not raw_name or len(raw_name) > 72:
            continue
        low = raw_name.lower()
        if "energy star" in low:
            found["ENERGY STAR"] = "ENERGY STAR Certified"
        elif "ada" in low:
            found["ADA"] = "ADA Compliant"
        elif "ul listed" in low or low == "ul":
            found["UL"] = "UL Listed"
        elif "nsf" in low:
            found["NSF"] = "NSF Certified"
        elif "cee" in low:
            found["CEE"] = raw_name
        elif "baba" in low or "buy america" in low:
            found["BABA"] = "BABA Compliant"

    return [{"name": label} for label in found.values()]


def extract_mep_spec(prod: dict[str, Any] | None) -> dict[str, Any]:
    """Extract normalized MEP, 208V/240V electrical, BTU, and Cut-Out specs."""
    if not isinstance(prod, dict):
        return {
            "needs_208v": False,
            "has_verified_208v_spec": False,
            "voltage_class": "Standard",
            "amp_208v": None,
            "kw_208v": None,
            "amp_240v": None,
            "kw_240v": None,
            "electrical_text": None,
            "btu_text": None,
            "cutout_std": None,
            "cutout_flush": None,
            "ul_listed": False,
        }

    specs = prod.get("specs") if isinstance(prod.get("specs"), list) else []
    filters = prod.get("filters") if isinstance(prod.get("filters"), list) else []

    cat = _clean_str(prod.get("category"))
    subcat = _clean_str(prod.get("subcategory"))
    detcat = _clean_str(prod.get("detail_category"))
    name = _clean_str(prod.get("name"))
    fuel = _clean_str(prod.get("fuel_type")).lower()

    amp_208v: str | None = None
    kw_208v: str | None = None
    amp_240v: str | None = None
    kw_240v: str | None = None
    electrical_parts: list[str] = []
    btu_parts: list[str] = []
    cutout_std: str | None = None
    cutout_flush: str | None = None
    ul_listed = False
    voltage_filter: str | None = None

    for f in filters:
        if isinstance(f, dict) and _clean_str(f.get("field")).lower() == "voltage":
            val = _clean_str(f.get("value"))
            if val:
                voltage_filter = val
                break

    for s in specs:
        if not isinstance(s, dict):
            continue
        sec = _clean_str(s.get("section")).lower()
        sname = _clean_str(s.get("spec")).lower()
        val = _clean_str(s.get("value"))
        if not val or val in ("-", "N/A", "no", "No"):
            continue

        if "cut-out" in sname or "cutout" in sname:
            if "flush" in val.lower() and not cutout_flush:
                cutout_flush = val
            if not cutout_std:
                cutout_std = val
            continue

        if sname == "ratings" and "ul" in val.lower():
            ul_listed = True
        if "amp rating at 208v" in sname and not amp_208v:
            amp_208v = val
        elif "amp rating at 240v" in sname and not amp_240v:
            amp_240v = val
        elif "amp at 208v / 240v" in sname or "208v / 240v" in sname and "amp" in sname:
            if "/" in val:
                parts = [p.strip() for p in val.split("/", 1)]
                amp_208v = amp_208v or parts[0]
                amp_240v = amp_240v or parts[1]
            else:
                amp_208v = amp_208v or val
        elif "kw rating at 208v" in sname and not kw_208v:
            kw_208v = val
        elif "kw rating at 240v" in sname and not kw_240v:
            kw_240v = val
        elif "kw at 208v / 240v" in sname:
            if "/" in val:
                parts = [p.strip() for p in val.split("/", 1)]
                kw_208v = kw_208v or parts[0]
                kw_240v = kw_240v or parts[1]
            else:
                kw_208v = kw_208v or val
        elif any(
            k in sname
            for k in (
                "dryer electrical requirements",
                "washer electrical requirements",
                "energy requirements",
                "volts/hertz/amps",
                "volts",
                "required power supply",
                "circuit breaker size",
            )
        ):
            if val.lower() != "yes":
                electrical_parts.append(val)
        elif "btu" in sname and ("dryer" in sname or "burner" in sname or sec == "power source"):
            if "n/a" not in val.lower():
                btu_parts.append(val)

    electrical_text = " · ".join(dict.fromkeys(electrical_parts)) if electrical_parts else voltage_filter
    btu_text = " · ".join(btu_parts[:2]) if btu_parts else None
    hay_all = f"{name} {detcat} {subcat} {electrical_text or ''} {voltage_filter or ''}".lower()

    # Exact domain classification for 208V/240V multi-family derating check:
    is_dual_fuel = ("dual fuel" in fuel) or ("dual fuel" in hay_all)
    is_120v_only_heat_pump = (
        ("120v" in hay_all or "120 v" in hay_all)
        and "208" not in hay_all
        and "240" not in hay_all
        and (
            "washcombo" in hay_all
            or "all-in-one" in detcat.lower()
            or "combo" in hay_all
            or "heat pump" in hay_all
        )
    )

    needs_208v = False
    if cat == "Cooking":
        if detcat in (
            "Single Wall Ovens",
            "Double Wall Ovens",
            "Electric Cooktops",
            "Induction Cooktops",
            "Microwave Oven Combinations",
        ) or is_dual_fuel:
            needs_208v = True
        elif detcat in ("Slide-In Ranges", "Freestanding Ranges"):
            if fuel in ("electric", "induction", "dual fuel") or "electric" in hay_all or "induction" in hay_all:
                needs_208v = True
            elif "208" in hay_all or "240" in hay_all:
                needs_208v = True
    elif cat == "Washers & Dryers":
        is_dryer_or_center = ("dryer" in subcat.lower() or "dryer" in detcat.lower() or "laundry center" in detcat.lower())
        is_gas = (fuel == "gas") or ("gas dryer" in hay_all) or (detcat == "Laundry Centers" and name.upper().startswith("WKG"))
        if is_dryer_or_center and not is_gas and not is_120v_only_heat_pump:
            if "208" in hay_all or "240" in hay_all or fuel in ("electric", ""):
                needs_208v = True

    has_verified_208v_spec = bool(
        amp_208v
        or kw_208v
        or ("208" in (electrical_text or ""))
        or ("208" in (voltage_filter or ""))
    )

    voltage_class = "120V"
    if needs_208v:
        voltage_class = "208V/240V"
    elif "240" in hay_all or "208" in hay_all:
        voltage_class = "208V/240V"

    return {
        "needs_208v": needs_208v,
        "has_verified_208v_spec": has_verified_208v_spec,
        "voltage_class": voltage_class,
        "amp_208v": amp_208v,
        "kw_208v": kw_208v,
        "amp_240v": amp_240v,
        "kw_240v": kw_240v,
        "electrical_text": electrical_text,
        "btu_text": btu_text,
        "cutout_std": cutout_std,
        "cutout_flush": cutout_flush,
        "ul_listed": ul_listed,
        "is_120v_heat_pump": is_120v_only_heat_pump,
    }


def extract_ada_status(prod: dict[str, Any] | None) -> tuple[str, str]:
    """Return 3-state ('Verified'|'N/A'|'Missing', detail) using lg_products + filters + specs."""
    if not isinstance(prod, dict):
        return ("Missing", "Catalog record missing")
    if prod.get("ada_compliant"):
        return ("Verified", "ADA / FHA compliant verified in LG specification")

    filters = prod.get("filters") if isinstance(prod.get("filters"), list) else []
    specs = prod.get("specs") if isinstance(prod.get("specs"), list) else []
    certs = prod.get("certifications") if isinstance(prod.get("certifications"), list) else []

    explicit_no = False
    for f in filters:
        if isinstance(f, dict) and "ada" in _clean_str(f.get("field")).lower():
            val = _clean_str(f.get("value"))
            if _is_yes(val):
                return ("Verified", "ADA / FHA compliant verified in catalog filters")
            if _is_no(val):
                explicit_no = True

    for s in specs:
        if isinstance(s, dict) and "ada" in _clean_str(s.get("spec")).lower():
            val = _clean_str(s.get("value"))
            if _is_yes(val):
                return ("Verified", "ADA / FHA compliant verified in spec sheet")
            if _is_no(val):
                explicit_no = True

    for c in certs:
        txt = _clean_str(c.get("name") if isinstance(c, dict) else c).lower()
        if "ada" in txt:
            return ("Verified", "ADA / FHA compliant verified in certifications")

    if explicit_no:
        return ("N/A", "Standard commercial/residential height (non-ADA per spec)")
    return ("Missing", "ADA status not published in catalog — verify unit mix with LG Sales Rep")


def extract_energy_star_status(prod: dict[str, Any] | None) -> tuple[str, str]:
    """Return 3-state ('Verified'|'N/A'|'Missing', detail) for ENERGY STAR® compliance."""
    if not isinstance(prod, dict):
        return ("Missing", "Catalog record missing")
    if prod.get("energy_star"):
        return ("Verified", "ENERGY STAR® certified")

    filters = prod.get("filters") if isinstance(prod.get("filters"), list) else []
    specs = prod.get("specs") if isinstance(prod.get("specs"), list) else []
    certs = clean_certifications(prod)
    if any("energy star" in _clean_str(c.get("name")).lower() for c in certs):
        return ("Verified", "ENERGY STAR® certified")

    explicit_no = False
    for f in filters:
        if isinstance(f, dict) and "energy star" in _clean_str(f.get("field")).lower():
            val = _clean_str(f.get("value"))
            if _is_yes(val):
                return ("Verified", "ENERGY STAR® certified")
            if _is_no(val):
                explicit_no = True
    for s in specs:
        if isinstance(s, dict) and "energy star" in _clean_str(s.get("spec")).lower():
            val = _clean_str(s.get("value"))
            if _is_yes(val):
                return ("Verified", "ENERGY STAR® certified")
            if _is_no(val):
                explicit_no = True

    cat = _clean_str(prod.get("category"))
    if explicit_no or cat == "Cooking":
        return ("N/A", "Non-ENERGY STAR category/specification per published datasheet")
    return ("Missing", "ENERGY STAR® status not listed — confirm with LG Sales Rep if required")


def extract_warranty_summary(prod: dict[str, Any] | None) -> dict[str, Any]:
    """Extract normalized manufacturer warranty coverage from lg_product_specs."""
    if not isinstance(prod, dict):
        return {"parts_labor": None, "sealed_system": None, "compressor": None, "motor_or_drum": None, "summary_line": "Standard manufacturer warranty"}
    specs = prod.get("specs") if isinstance(prod.get("specs"), list) else []
    parts_labor = None
    sealed_system = None
    compressor = None
    motor_or_drum = None

    for s in specs:
        if not isinstance(s, dict):
            continue
        sec = _clean_str(s.get("section")).lower()
        sname = _clean_str(s.get("spec")).lower()
        val = _clean_str(s.get("value"))
        if "warranty" not in sec and "warranty" not in sname:
            continue
        if not val or val in ("-", "N/A"):
            continue
        if ("parts" in sname or "labor" in sname) and "sealed" not in sname and "compressor" not in sname and not parts_labor:
            parts_labor = val
        elif "sealed system" in sname and not sealed_system:
            sealed_system = val
        elif "compressor" in sname and not compressor:
            compressor = val
        elif ("motor" in sname or "drum" in sname) and not motor_or_drum:
            motor_or_drum = val

    parts: list[str] = []
    if parts_labor:
        parts.append(f"Parts/Labor {parts_labor}")
    if sealed_system:
        parts.append(f"Sealed System {sealed_system}")
    if compressor:
        parts.append(f"Compressor {compressor}")
    if motor_or_drum:
        parts.append(f"Motor/Drum {motor_or_drum}")

    return {
        "parts_labor": parts_labor,
        "sealed_system": sealed_system,
        "compressor": compressor,
        "motor_or_drum": motor_or_drum,
        "summary_line": " · ".join(parts) if parts else "Verify warranty term in official spec sheet",
    }


def group_documents(prod: dict[str, Any] | None) -> dict[str, list[dict[str, str]]]:
    """Group grounded product document URLs by role."""
    groups: dict[str, list[dict[str, str]]] = {
        "spec_sheets": [],
        "install_manuals": [],
        "energy_guides": [],
        "owners_manuals": [],
        "epd_declarations": [],
        "other": [],
    }
    if not isinstance(prod, dict):
        return groups
    docs = prod.get("documents") if isinstance(prod.get("documents"), list) else []
    seen_urls: set[str] = set()
    for d in docs:
        if not isinstance(d, dict):
            continue
        url = _clean_str(d.get("url"))
        if not url.startswith(("http://", "https://")) or url.endswith(".") or url in seen_urls:
            continue
        seen_urls.add(url)
        role = _clean_str(d.get("role") or d.get("type") or "Document")
        role_l = role.lower()
        entry = {"role": role, "url": url}
        if "install" in role_l or "measure first" in role_l:
            groups["install_manuals"].append(entry)
        elif "energy" in role_l:
            groups["energy_guides"].append(entry)
        elif "owner" in role_l or "user" in role_l:
            groups["owners_manuals"].append(entry)
        elif "environ" in role_l or "epd" in role_l:
            groups["epd_declarations"].append(entry)
        elif "spec" in role_l or not role_l or role_l == "unknown":
            groups["spec_sheets"].append(entry)
        else:
            groups["other"].append(entry)
    return groups


def extract_logistics_spec(prod: dict[str, Any] | None) -> dict[str, Any]:
    """Extract per-unit physical shipping/carton dimensions and weights from specs."""
    if not isinstance(prod, dict):
        return {
            "box_count": 1,
            "ship_weight_lbs": None,
            "cubic_feet": None,
            "dim_weight_lbs": None,
            "pass_w_in": None,
            "pass_h_in": None,
            "pass_d_in": None,
            "dim_source": None,
        }
    specs = prod.get("specs") if isinstance(prod.get("specs"), list) else []
    box_count: int | None = None
    ship_weight = _parse_float(prod.get("shipping_weight_lbs"))
    cubic_feet = _parse_float(prod.get("cubic_feet"))
    dim_weight: float | None = None
    ship_w: float | None = None
    ship_h: float | None = None
    ship_l: float | None = None
    shipping_triple: tuple[float, float, float] | None = None
    carton_triple: tuple[float, float, float] | None = None

    for s in specs:
        if not isinstance(s, dict):
            continue
        sname = _clean_str(s.get("spec")).lower()
        val = _clean_str(s.get("value"))
        if not val or val in ("-", "N/A", "TBD"):
            continue
        if sname == "number of boxes" and box_count is None:
            num = _parse_float(val)
            if num and num >= 1:
                box_count = int(round(num))
        elif sname == "shipping width" and ship_w is None:
            ship_w = parse_inch_measurement(val)
        elif sname == "shipping height" and ship_h is None:
            ship_h = parse_inch_measurement(val)
        elif sname in ("shipping length", "shipping depth") and ship_l is None:
            ship_l = parse_inch_measurement(val)
        elif "shipping dimensions" in sname and shipping_triple is None:
            shipping_triple = parse_triple_dimensions(val)
        elif "carton" in sname and ("x" in sname or "dimension" in sname) and carton_triple is None:
            carton_triple = parse_triple_dimensions(val)
        elif "shipping weight" in sname and "dimensional" not in sname and ship_weight is None:
            ship_weight = _parse_float(val)
        elif "weight (carton)" in sname and ship_weight is None:
            ship_weight = _parse_float(val)
        elif "cubic feet" in sname and cubic_feet is None:
            cubic_feet = _parse_float(val)
        elif "dimensional weight" in sname and dim_weight is None:
            dim_weight = _parse_float(val)

    pass_w = pass_h = pass_d = None
    dim_source = None
    if ship_w and ship_h and ship_l:
        pass_w, pass_h, pass_d = round(ship_w, 2), round(ship_h, 2), round(ship_l, 2)
        dim_source = "shipping"
    elif shipping_triple:
        pass_w, pass_h, pass_d = shipping_triple
        dim_source = "shipping"
    elif carton_triple:
        pass_w, pass_h, pass_d = carton_triple
        dim_source = "carton"

    return {
        "box_count": box_count or 1,
        "ship_weight_lbs": round(ship_weight, 2) if ship_weight else None,
        "cubic_feet": round(cubic_feet, 2) if cubic_feet else None,
        "dim_weight_lbs": round(dim_weight, 2) if dim_weight else None,
        "pass_w_in": pass_w,
        "pass_h_in": pass_h,
        "pass_d_in": pass_d,
        "dim_source": dim_source,
    }


class CatalogDomainAdapter:
    """Vendor-agnostic catalog interface wrapping a SQLite/in-memory CatalogRepository."""

    def __init__(self, catalog_repo: Any) -> None:
        self.catalog_repo = catalog_repo

    def get_normalized_product(self, sku: str, sqlite_only: bool = False) -> dict[str, Any] | None:
        if self.catalog_repo is None or not _clean_str(sku):
            return None
        prod = self.catalog_repo.get_lg_by_sku(sku, sqlite_only=sqlite_only)
        if prod is None:
            return None
        out = dict(prod)
        out["item_role"] = infer_item_role(out)
        out["brand_tier"] = infer_brand_tier(out)
        out["lifecycle"] = {
            "status": _clean_str(out.get("status")) or _VALID_STATUS_ACTIVE,
            "discontinued_at": _clean_str(out.get("discontinued_at")) or None,
            "successor_sku": _clean_str(out.get("successor_sku")) or None,
        }
        out["mep_spec"] = extract_mep_spec(out)
        out["logistics_spec"] = extract_logistics_spec(out)
        out["warranty_summary"] = extract_warranty_summary(out)
        out["documents_grouped"] = group_documents(out)
        out["certifications_clean"] = clean_certifications(out)
        return out

    def resolve_grounded_relations(self, prod: dict[str, Any] | None) -> dict[str, Any]:
        """Resolve recommended_packages, type_relation, and color_relation strictly against catalog."""
        if not isinstance(prod, dict):
            return {"official_packages": [], "variant_swaps": [], "color_swaps": []}
        rel = prod.get("relations") if isinstance(prod.get("relations"), dict) else {}
        base_sku = _clean_str(prod.get("sku")).upper()

        def _lookup(candidate_sku: str) -> dict[str, Any]:
            cs = _clean_str(candidate_sku).upper()
            if not cs or self.catalog_repo is None:
                return {"sku": cs, "in_catalog": False, "is_active": False, "is_appliance": False, "actionable": False}
            found = self.catalog_repo.get_lg_by_sku(cs)
            if not found:
                return {"sku": cs, "in_catalog": False, "is_active": False, "is_appliance": False, "actionable": False}
            is_active = _clean_str(found.get("status") or _VALID_STATUS_ACTIVE).lower() == "active"
            is_appliance = infer_item_role(found) == "APPLIANCE"
            return {
                "sku": found["sku"],
                "name": found.get("name") or found["sku"],
                "category": found.get("category") or "",
                "width_in": found.get("width_in"),
                "fuel_type": found.get("fuel_type"),
                "unit_msrp_usd": float(found.get("effective_price_usd") or found.get("msrp_usd") or 0.0),
                "in_catalog": True,
                "is_active": is_active,
                "is_appliance": is_appliance,
                "actionable": bool(is_active and is_appliance),
            }

        official_packages: list[dict[str, Any]] = []
        for idx, pkg in enumerate(rel.get("recommended_packages") or []):
            if not isinstance(pkg, dict):
                continue
            raw_list = pkg.get("sku_list") if isinstance(pkg.get("sku_list"), list) else []
            resolved_items: list[dict[str, Any]] = []
            seen_pkg_skus: set[str] = set()
            for entry in raw_list:
                if not isinstance(entry, dict) or not entry.get("sku"):
                    continue
                esku = _clean_str(entry["sku"]).upper()
                if esku in seen_pkg_skus:
                    continue
                seen_pkg_skus.add(esku)
                resolved = _lookup(esku)
                resolved["detail_category"] = _clean_str(entry.get("detail_category") or resolved.get("category"))
                resolved_items.append(resolved)
            actionable_skus = [it["sku"] for it in resolved_items if it.get("actionable")]
            unavailable_skus = [it["sku"] for it in resolved_items if not it.get("actionable")]
            if resolved_items:
                official_packages.append(
                    {
                        "name": _clean_str(pkg.get("name")) or f"Commercial Suite {idx + 1}",
                        "items": resolved_items,
                        "actionable_skus": actionable_skus,
                        "unavailable_skus": unavailable_skus,
                        "actionable": len(actionable_skus) >= 2 or (len(actionable_skus) == 1 and actionable_skus[0] != base_sku),
                    }
                )

        variant_swaps: list[dict[str, Any]] = []
        seen_var: set[str] = {base_sku}
        for tr in rel.get("type_relation") or []:
            if not isinstance(tr, dict) or not tr.get("sku"):
                continue
            tsku = _clean_str(tr["sku"]).upper()
            if tsku in seen_var:
                continue
            seen_var.add(tsku)
            info = _lookup(tsku)
            info["relation_kind"] = _clean_str(tr.get("type_name") or "Variant")
            info["relation_value"] = _clean_str(tr.get("type_value") or info.get("fuel_type") or "")
            variant_swaps.append(info)

        color_swaps: list[dict[str, Any]] = []
        seen_col: set[str] = {base_sku}
        for cr in rel.get("color_relation") or []:
            if not isinstance(cr, dict) or not cr.get("sku"):
                continue
            csku = _clean_str(cr["sku"]).upper()
            if csku in seen_col:
                continue
            seen_col.add(csku)
            info = _lookup(csku)
            info["color"] = _clean_str(cr.get("color") or "Alternate Finish")
            color_swaps.append(info)

        return {
            "official_packages": official_packages[:4],
            "variant_swaps": variant_swaps[:6],
            "color_swaps": color_swaps[:6],
        }

    def aggregate_project_logistics(self, line_items: list[dict[str, Any]]) -> dict[str, Any]:
        """Compute grounded physical logistics totals without speculative truckload math."""
        total_weight_lbs = 0.0
        total_cubic_feet = 0.0
        total_dim_weight_lbs = 0.0
        total_boxes = 0
        max_w = max_h = max_d = 0.0
        dim_sources: set[str] = set()
        total_appliance_skus = 0
        covered_skus = 0
        missing_skus: list[str] = []

        for line in line_items or []:
            if not isinstance(line, dict) or not line.get("sku"):
                continue
            sku = _clean_str(line["sku"]).upper()
            qty = max(1, int(line.get("qty") or 1))
            prod = self.get_normalized_product(sku)
            role = infer_item_role(prod) if prod else "APPLIANCE"
            if role != "APPLIANCE":
                continue
            total_appliance_skus += 1
            logi = (prod or {}).get("logistics_spec") or {}
            has_core_metrics = bool(logi.get("ship_weight_lbs") or logi.get("cubic_feet") or logi.get("pass_w_in"))
            if has_core_metrics:
                covered_skus += 1
            else:
                missing_skus.append(sku)

            total_boxes += int(logi.get("box_count") or 1) * qty
            if logi.get("ship_weight_lbs"):
                total_weight_lbs += float(logi["ship_weight_lbs"]) * qty
            if logi.get("cubic_feet"):
                total_cubic_feet += float(logi["cubic_feet"]) * qty
            if logi.get("dim_weight_lbs"):
                total_dim_weight_lbs += float(logi["dim_weight_lbs"]) * qty
            if logi.get("pass_w_in") and logi.get("pass_h_in") and logi.get("pass_d_in"):
                max_w = max(max_w, float(logi["pass_w_in"]))
                max_h = max(max_h, float(logi["pass_h_in"]))
                max_d = max(max_d, float(logi["pass_d_in"]))
                if logi.get("dim_source"):
                    dim_sources.add(str(logi["dim_source"]))

        source_label = (
            "Shipping Spec + Carton Fallback"
            if len(dim_sources) > 1
            else ("Carton Spec" if "carton" in dim_sources else ("Shipping Spec" if "shipping" in dim_sources else None))
        )
        max_pass_label = (
            f'{max_w:g}"W × {max_h:g}"H × {max_d:g}"D ({source_label})'
            if max_w > 0 and max_h > 0 and max_d > 0 and source_label
            else "Pass-through carton dimensions not published for current BOM SKUs"
        )
        coverage_text = f"{covered_skus}/{total_appliance_skus} appliance SKUs"
        if missing_skus:
            coverage_text += f" (Missing: {', '.join(missing_skus[:6])})"

        summary_lines = [
            f"Total Shipping Weight: {total_weight_lbs:,.1f} lbs | Total Volume: {total_cubic_feet:,.1f} ft³ | Boxes: {total_boxes}",
            f"Max Pass-Through Carton: {max_pass_label}",
            f"Logistics Spec Coverage: {coverage_text}",
        ]
        return {
            "total_shipping_weight_lbs": round(total_weight_lbs, 1),
            "total_cubic_feet": round(total_cubic_feet, 1),
            "total_dim_weight_lbs": round(total_dim_weight_lbs, 1),
            "total_boxes": total_boxes,
            "max_pass_through": {
                "width_in": max_w or None,
                "height_in": max_h or None,
                "depth_in": max_d or None,
                "source": source_label,
                "label": max_pass_label,
            },
            "coverage_count": covered_skus,
            "total_appliance_skus": total_appliance_skus,
            "missing_skus": missing_skus,
            "summary_lines": summary_lines,
        }

    def aggregate_warranty_and_rebates(self, line_items: list[dict[str, Any]]) -> dict[str, Any]:
        """Read-time summary of OEM warranties and active 2026 ThinQ extended warranty rebates."""
        sku_warranties: list[dict[str, str]] = []
        eligible_units = 0
        eligible_skus: list[str] = []
        rebate_program: dict[str, Any] | None = None

        for line in line_items or []:
            if not isinstance(line, dict) or not line.get("sku"):
                continue
            sku = _clean_str(line["sku"]).upper()
            qty = max(1, int(line.get("qty") or 1))
            prod = self.get_normalized_product(sku)
            if not prod or infer_item_role(prod) != "APPLIANCE":
                continue
            w = prod.get("warranty_summary") or extract_warranty_summary(prod)
            sku_warranties.append(
                {
                    "sku": prod["sku"],
                    "name": _clean_str(prod.get("name")) or prod["sku"],
                    "summary": w.get("summary_line") or "Standard warranty",
                }
            )
            rebs = prod.get("rebates") if isinstance(prod.get("rebates"), list) else []
            if rebs:
                eligible_units += qty
                eligible_skus.append(prod["sku"])
                if rebate_program is None and isinstance(rebs[0], dict):
                    rebate_program = {
                        "name": _clean_str(rebs[0].get("name")) or "LG Appliances ThinQ Extended Warranty",
                        "end_date": _clean_str(rebs[0].get("end_date")) or "12/31/2026",
                        "promo_message": _clean_str(rebs[0].get("promo_message")),
                        "url": _clean_str(rebs[0].get("url") or rebs[0].get("web_url")),
                    }

        return {
            "warranties": sku_warranties,
            "rebate_eligible_units": eligible_units,
            "rebate_eligible_skus": eligible_skus,
            "rebate_program": rebate_program,
        }
