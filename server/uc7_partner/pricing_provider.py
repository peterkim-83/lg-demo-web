"""Drop-in pricing provider, mandatory installation accessories checklist, and read-time Price Lock derivation."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

DELIVERY_TIER_RATES_USD: dict[str, float] = {
    "drop_ship": 0.0,
    "standard": 145.0,
    "white_glove": 240.0,
}

DELIVERY_TIER_LABELS: dict[str, str] = {
    "drop_ship": "Dock Drop-Ship (LTL Freight)",
    "standard": "Standard Jobsite Tailgate / Threshold",
    "white_glove": "White-Glove In-Unit Placement & Packaging Removal",
}

ESTIMATED_TAX_RATE = 0.0825


class PricingProvider:
    """Abstract pricing provider interface so ERP contract price sheets can drop-in replace reference bands."""

    def calculate_reference_pricing(
        self,
        partner_account: dict[str, Any],
        line_items: list[dict[str, Any]],
        delivery_tier: str = "standard",
    ) -> dict[str, Any]:
        raise NotImplementedError


class ReferenceBandPricingProvider(PricingProvider):
    """Non-binding reference budget estimator grounded in skulytics.db prices and authoritative partner profile."""

    def calculate_reference_pricing(
        self,
        partner_account: dict[str, Any],
        line_items: list[dict[str, Any]],
        delivery_tier: str = "standard",
    ) -> dict[str, Any]:
        tier = delivery_tier if delivery_tier in DELIVERY_TIER_RATES_USD else "standard"
        discount_pct = float(partner_account.get("reference_discount_pct") or 0.0)
        discount_pct = max(0.0, min(0.40, discount_pct))

        total_units = 0
        list_subtotal = 0.0
        for item in line_items:
            qty = max(1, int(item.get("qty") or 1))
            unit_price = float(item.get("unit_msrp_usd") or 0.0)
            total_units += qty
            list_subtotal += unit_price * qty

        list_subtotal = round(list_subtotal, 2)
        reference_discount_usd = round(list_subtotal * discount_pct, 2)
        equipment_net_usd = round(list_subtotal - reference_discount_usd, 2)
        delivery_fee_usd = round(DELIVERY_TIER_RATES_USD[tier] * total_units, 2)
        reference_subtotal_usd = round(equipment_net_usd + delivery_fee_usd, 2)

        resale_verified = bool(partner_account.get("resale_cert_verified"))
        if resale_verified:
            tax_usd = 0.0
            tax_note = "Tax-exempt per verified Resale Certificate (Final tax determined on ERP invoice)"
        else:
            tax_usd = round(reference_subtotal_usd * ESTIMATED_TAX_RATE, 2)
            tax_note = "Estimated 8.25% tax (Final tax determined on ERP invoice)"

        reference_total_usd = round(reference_subtotal_usd + tax_usd, 2)

        return {
            "pricing_badge": "Reference Budget Estimate (Non-Binding)",
            "pricing_status": "REFERENCE_ESTIMATE",
            "total_units": total_units,
            "list_subtotal_usd": list_subtotal,
            "reference_discount_band": partner_account.get("reference_discount_band") or "Reference Band",
            "reference_discount_pct": round(discount_pct * 100, 1),
            "reference_discount_usd": reference_discount_usd,
            "equipment_net_usd": equipment_net_usd,
            "delivery_tier": tier,
            "delivery_tier_label": DELIVERY_TIER_LABELS[tier],
            "delivery_fee_usd": delivery_fee_usd,
            "reference_subtotal_usd": reference_subtotal_usd,
            "resale_cert_verified": resale_verified,
            "tax_usd": tax_usd,
            "tax_note": tax_note,
            "reference_total_usd": reference_total_usd,
        }


def build_mandatory_accessories(line_items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return Zero-Hallucination mandatory installation kit checklist (priced $0 / TBD for BSR quote)."""
    by_cat_qty: dict[str, int] = {}
    cooking_electric_qty = 0
    cooking_gas_qty = 0
    laundry_qty = 0
    for item in line_items:
        cat = str(item.get("category") or "")
        qty = max(1, int(item.get("qty") or 1))
        by_cat_qty[cat] = by_cat_qty.get(cat, 0) + qty
        fuel = str(item.get("fuel_type") or "").lower()
        if cat == "Cooking":
            if fuel == "gas":
                cooking_gas_qty += qty
            else:
                cooking_electric_qty += qty
        elif cat == "Washers & Dryers":
            laundry_qty += qty

    accessories: list[dict[str, Any]] = []

    def _add(code: str, category: str, name: str, qty: int, reason: str) -> None:
        if qty <= 0:
            return
        accessories.append(
            {
                "accessory_code": code,
                "category": category,
                "name": name,
                "qty": qty,
                "unit_price_usd": None,
                "price_label": "$0 / TBD (BSR Quote Verification Required)",
                "bsr_verification_required": True,
                "reason": reason,
            }
        )

    _add(
        "ACC-RNG-CORD-4P",
        "Cooking",
        "4-Prong / 3-Prong Commercial Range Power Cord Kit",
        cooking_electric_qty,
        "Verify building receptacle spec (NEMA 14-50 vs 10-50) before trim-out",
    )
    _add(
        "ACC-RNG-GAS-LINE",
        "Cooking",
        "Stainless Steel Gas Range Connector & Regulator Kit",
        cooking_gas_qty,
        "Required for gas / dual-fuel rough-in connection",
    )
    _add(
        "ACC-LAU-HOSE-STACK",
        "Washers & Dryers",
        "Braided Stainless Fill Hose Set + Stacking / Dryer Cord Kit",
        laundry_qty,
        "Prevents jobsite trim-out delays on washer/dryer pairs",
    )
    _add(
        "ACC-DW-SUPPLY-CORD",
        "Dishwashers",
        "Braided Dishwasher Supply Line, 3/8\" Elbow & Hardwire/Cord Kit",
        by_cat_qty.get("Dishwashers", 0),
        "Required connection hardware not packed inside unit carton",
    )
    _add(
        "ACC-REF-WATER-LINE",
        "Refrigeration",
        "Braided Stainless Ice Maker Water Supply Line (6 ft)",
        by_cat_qty.get("Refrigeration", 0),
        "Required for ice/water hookup at alcove rough-in",
    )
    return accessories


def derive_pricing_status(revision: dict[str, Any], today_iso: str | None = None) -> dict[str, Any]:
    """Read-time derived status: automatically marks BSR_CONFIRMED as PRICE_LOCK_EXPIRED past expiry."""
    raw_status = str(revision.get("pricing_status") or "REFERENCE_ESTIMATE")
    expires_at = str(revision.get("price_lock_expires_at") or "").strip()
    ref_today = today_iso or datetime.now(timezone.utc).date().isoformat()

    effective_status = raw_status
    price_lock_expired = False
    if raw_status == "BSR_CONFIRMED" and expires_at and expires_at < ref_today:
        effective_status = "PRICE_LOCK_EXPIRED"
        price_lock_expired = True

    if effective_status == "BSR_CONFIRMED":
        badge = f"BSR Confirmed (Price Locked until {expires_at})" if expires_at else "BSR Confirmed (Price Locked)"
    elif effective_status == "PRICE_LOCK_EXPIRED":
        badge = f"Price Lock Expired ({expires_at}) — Re-confirmation Required"
    else:
        badge = "Reference Budget Estimate (Non-Binding)"

    return {
        "effective_pricing_status": effective_status,
        "price_lock_expired": price_lock_expired,
        "pricing_badge": badge,
    }
