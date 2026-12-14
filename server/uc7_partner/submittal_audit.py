"""Grounded Submittal Gap Audit built strictly from skulytics.db records."""

from __future__ import annotations

from typing import Any


def build_submittal_audit(catalog_repo: Any, line_items: list[dict[str, Any]]) -> dict[str, Any]:
    """Audit each SKU in a project revision for documents, clearances, ADA, ENERGY STAR, BABA, and MEP readiness."""
    audited_items: list[dict[str, Any]] = []
    total_checks = 0
    attached_checks = 0
    missing_topics: list[str] = []

    for line in line_items:
        sku = str(line.get("sku") or "").strip().upper()
        qty = max(1, int(line.get("qty") or 1))
        prod = catalog_repo.get_lg_by_sku(sku)
        if prod is None:
            audited_items.append(
                {
                    "sku": sku,
                    "qty": qty,
                    "found_in_catalog": False,
                    "checks": [
                        {
                            "key": "catalog_record",
                            "label": "Catalog Spec Record",
                            "status": "Missing → LG Rep Verification Required",
                            "attached": False,
                            "detail": f"{sku} not found in verified LG commercial catalog",
                        }
                    ],
                }
            )
            total_checks += 1
            missing_topics.append(f"{sku}: Catalog spec lookup")
            continue

        docs = prod.get("documents") if isinstance(prod.get("documents"), list) else []
        certs = prod.get("certifications") if isinstance(prod.get("certifications"), list) else []
        cert_names = " ".join(
            str(c.get("name") if isinstance(c, dict) else c) for c in certs
        ).lower()

        has_doc = any(isinstance(d, dict) and d.get("url") for d in docs)
        has_dims = bool(prod.get("width_in") and prod.get("depth_in") and prod.get("height_in"))
        has_clearance = bool(prod.get("clearance_text")) or has_dims
        has_energy_star = bool(prod.get("energy_star")) or ("energy star" in cert_names)
        has_ada = bool(prod.get("ada_compliant")) or ("ada" in cert_names)
        has_baba = "baba" in cert_names or "buy america" in cert_names

        cat = str(prod.get("category") or "")
        fuel = str(prod.get("fuel_type") or "")
        venting = str(prod.get("venting_type") or "")
        needs_208v_check = (cat == "Cooking" and fuel in ("electric", "induction", "dual fuel", "")) or (
            cat == "Washers & Dryers"
        )
        mep_detail_parts = []
        if fuel:
            mep_detail_parts.append(f"Fuel: {fuel}")
        if venting:
            mep_detail_parts.append(f"Venting: {venting}")
        if prod.get("energy_kwh_yr"):
            mep_detail_parts.append(f"{prod['energy_kwh_yr']} kWh/yr")
        if prod.get("noise_dba"):
            mep_detail_parts.append(f"{prod['noise_dba']} dBA")
        if needs_208v_check:
            mep_detail_parts.append("208V/240V multi-family derating check recommended")

        checks = [
            {
                "key": "spec_sheet_doc",
                "label": "Spec Sheet / Install Manual",
                "status": "Attached" if has_doc else "Missing → LG Rep Verification Required",
                "attached": has_doc,
                "detail": docs[0].get("url") if has_doc else "No verified spec sheet PDF published in catalog",
            },
            {
                "key": "clearance_dimensions",
                "label": "Cutout & Door-Swing Clearances",
                "status": "Attached" if has_clearance else "Missing → LG Rep Verification Required",
                "attached": has_clearance,
                "detail": prod.get("clearance_text")
                or f"{prod.get('width_in')}\"W x {prod.get('depth_in')}\"D x {prod.get('height_in')}\"H",
            },
            {
                "key": "energy_star",
                "label": "ENERGY STAR Certification",
                "status": "Attached" if has_energy_star else "Missing → LG Rep Verification Required",
                "attached": has_energy_star,
                "detail": "ENERGY STAR verified" if has_energy_star else "Not marked ENERGY STAR in catalog",
            },
            {
                "key": "ada_compliance",
                "label": "ADA / FHA Accessibility",
                "status": "Attached" if has_ada else "Missing → LG Rep Verification Required",
                "attached": has_ada,
                "detail": "ADA compliant flag verified" if has_ada else "Verify ADA unit mix requirement with LG Sales Rep",
            },
            {
                "key": "baba_origin",
                "label": "BABA Origin Attestation",
                "status": "Attached" if has_baba else "Missing → LG Rep Verification Required",
                "attached": has_baba,
                "detail": "BABA certified" if has_baba else "BABA attestation not in catalog; request LG Sales Rep sign-off",
            },
            {
                "key": "mep_rough_in",
                "label": "MEP Rough-In & Voltage",
                "status": "Attached" if not needs_208v_check else "Missing → LG Rep Verification Required",
                "attached": not needs_208v_check,
                "detail": " · ".join(mep_detail_parts) or "Standard 120V/plumbing rough-in",
            },
        ]

        for chk in checks:
            total_checks += 1
            if chk["attached"]:
                attached_checks += 1
            else:
                missing_topics.append(f"{sku}: {chk['label']}")

        audited_items.append(
            {
                "sku": prod["sku"],
                "name": prod.get("name"),
                "category": cat,
                "qty": qty,
                "found_in_catalog": True,
                "documents": docs,
                "checks": checks,
            }
        )

    readiness_pct = round((attached_checks / total_checks) * 100.0, 1) if total_checks > 0 else 0.0
    missing_count = total_checks - attached_checks
    return {
        "total_checks": total_checks,
        "attached_count": attached_checks,
        "missing_count": missing_count,
        "overall_readiness_pct": readiness_pct,
        "items": audited_items,
        "recommended_tech_request_payload": {
            "request_type": "TECH",
            "summary": f"Submittal gap verification ({missing_count} items across {len(audited_items)} SKUs)",
            "missing_topics": missing_topics[:12],
        },
    }
