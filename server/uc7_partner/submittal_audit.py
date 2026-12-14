"""Grounded Submittal 2.0 Gap Audit built strictly from skulytics.db records."""

from __future__ import annotations

from typing import Any

try:
    from .catalog_adapter import (
        CatalogDomainAdapter,
        clean_certifications,
        extract_ada_status,
        extract_energy_star_status,
        extract_mep_spec,
        extract_warranty_summary,
        group_documents,
    )
except ImportError:
    from catalog_adapter import (
        CatalogDomainAdapter,
        clean_certifications,
        extract_ada_status,
        extract_energy_star_status,
        extract_mep_spec,
        extract_warranty_summary,
        group_documents,
    )


def _format_check(key: str, label: str, state: str, detail: str) -> dict[str, Any]:
    if state == "Verified":
        status = "Verified"
        attached = True
    elif state == "N/A":
        status = "N/A"
        attached = False
    else:
        state = "Missing"
        status = "Missing → LG Rep Verification Required"
        attached = False
    return {
        "key": key,
        "label": label,
        "state": state,
        "status": status,
        "attached": attached,
        "detail": detail,
    }


def build_submittal_audit(
    catalog_repo: Any,
    line_items: list[dict[str, Any]],
    *,
    baba_required: bool = False,
) -> dict[str, Any]:
    """Audit each SKU with 3-state (Verified / N/A / Missing) rules and warranty/doc grouping."""
    adapter = CatalogDomainAdapter(catalog_repo)
    audited_items: list[dict[str, Any]] = []
    verified_count = 0
    na_count = 0
    missing_count = 0
    missing_topics: list[str] = []

    for line in line_items or []:
        sku = str(line.get("sku") or "").strip().upper()
        if not sku:
            continue
        qty = max(1, int(line.get("qty") or 1))
        prod = catalog_repo.get_lg_by_sku(sku)
        if prod is None:
            chk = _format_check(
                "catalog_record",
                "Catalog Spec Record",
                "Missing",
                f"{sku} not found in verified LG commercial catalog",
            )
            audited_items.append(
                {
                    "sku": sku,
                    "qty": qty,
                    "found_in_catalog": False,
                    "documents": [],
                    "documents_grouped": {},
                    "certifications_clean": [],
                    "warranty_summary": {},
                    "checks": [chk],
                }
            )
            missing_count += 1
            missing_topics.append(f"{sku}: Catalog spec lookup")
            continue

        docs = prod.get("documents") if isinstance(prod.get("documents"), list) else []
        docs_grouped = group_documents(prod)
        certs_clean = clean_certifications(prod)
        cert_names = " ".join(c["name"] for c in certs_clean).lower()
        mep = extract_mep_spec(prod)
        warranty = extract_warranty_summary(prod)

        first_valid_doc = next(
            (
                str(d.get("url")).strip()
                for d in docs
                if isinstance(d, dict) and str(d.get("url") or "").startswith(("http://", "https://")) and not str(d.get("url") or "").endswith(".")
            ),
            "",
        )
        doc_state = "Verified" if first_valid_doc else "Missing"
        doc_detail = first_valid_doc or "No verified spec sheet PDF published in catalog"

        has_dims = bool(prod.get("width_in") and prod.get("depth_in") and prod.get("height_in"))
        clearance_parts = []
        if mep.get("cutout_std"):
            clearance_parts.append(f"Cut-Out: {mep['cutout_std']}")
        if mep.get("cutout_flush"):
            clearance_parts.append(f"Flush: {mep['cutout_flush']}")
        if prod.get("clearance_text"):
            clearance_parts.append(str(prod["clearance_text"]))
        if has_dims and not clearance_parts:
            clearance_parts.append(f'{prod.get("width_in")}"W x {prod.get("depth_in")}"D x {prod.get("height_in")}"H')
        clr_state = "Verified" if clearance_parts else "Missing"
        clr_detail = " · ".join(clearance_parts) if clearance_parts else "Cutout/clearance dims not published"

        es_state, es_detail = extract_energy_star_status(prod)
        ada_state, ada_detail = extract_ada_status(prod)

        if not baba_required:
            baba_state = "N/A"
            baba_detail = "Private project — BABA origin attestation not required"
        elif "baba" in cert_names or "buy america" in cert_names:
            baba_state = "Verified"
            baba_detail = "BABA origin compliance verified in catalog"
        else:
            baba_state = "Missing"
            baba_detail = "Public / BABA-required project — request origin attestation from LG Sales Rep"

        mep_parts: list[str] = []
        if prod.get("fuel_type"):
            mep_parts.append(f"Fuel: {prod['fuel_type']}")
        if prod.get("venting_type"):
            mep_parts.append(f"Venting: {prod['venting_type']}")
        if mep.get("amp_208v") or mep.get("kw_208v"):
            mep_parts.append(f"208V: {' / '.join(p for p in (mep.get('kw_208v'), mep.get('amp_208v')) if p)}")
        elif mep.get("electrical_text"):
            mep_parts.append(str(mep["electrical_text"]))
        if mep.get("btu_text"):
            mep_parts.append(f"BTU: {mep['btu_text']}")
        if mep.get("ul_listed"):
            mep_parts.append("UL Listed")
        if prod.get("noise_dba"):
            mep_parts.append(f"{prod['noise_dba']} dBA")

        if not mep["needs_208v"]:
            mep_state = "N/A"
            if mep.get("is_120v_heat_pump"):
                mep_detail = " · ".join(["120V Heat Pump (208V/240V derating N/A)", *mep_parts])
            else:
                mep_detail = " · ".join(["208V/240V derating N/A (120V / Gas)", *mep_parts])
        elif mep["has_verified_208v_spec"]:
            mep_state = "Verified"
            mep_detail = " · ".join(mep_parts) or "208V/240V rating verified in spec sheet"
        else:
            mep_state = "Missing"
            mep_detail = " · ".join([*mep_parts, "208V/240V rating not published — verify with LG Sales Rep"])

        checks = [
            _format_check("spec_sheet_doc", "Spec Sheet / Install Manual", doc_state, doc_detail),
            _format_check("clearance_dimensions", "Cutout & Door-Swing Clearances", clr_state, clr_detail),
            _format_check("energy_star", "ENERGY STAR Certification", es_state, es_detail),
            _format_check("ada_compliance", "ADA / FHA Accessibility", ada_state, ada_detail),
            _format_check("baba_origin", "BABA Origin Attestation", baba_state, baba_detail),
            _format_check("mep_rough_in", "MEP Rough-In & 208V Voltage", mep_state, mep_detail),
        ]

        for chk in checks:
            if chk["state"] == "Verified":
                verified_count += 1
            elif chk["state"] == "N/A":
                na_count += 1
            else:
                missing_count += 1
                missing_topics.append(f"{sku}: {chk['label']}")

        audited_items.append(
            {
                "sku": prod["sku"],
                "name": prod.get("name"),
                "category": str(prod.get("category") or ""),
                "qty": qty,
                "found_in_catalog": True,
                "documents": docs,
                "documents_grouped": docs_grouped,
                "certifications_clean": certs_clean,
                "warranty_summary": warranty,
                "cutout_std": mep.get("cutout_std"),
                "cutout_flush": mep.get("cutout_flush"),
                "checks": checks,
            }
        )

    applicable_count = verified_count + missing_count
    total_checks = applicable_count + na_count
    readiness_pct = 100.0 if applicable_count == 0 else round((verified_count / applicable_count) * 100.0, 1)
    warranty_rebate_summary = adapter.aggregate_warranty_and_rebates(line_items)

    return {
        "total_checks": total_checks,
        "applicable_count": applicable_count,
        "verified_count": verified_count,
        "attached_count": verified_count,
        "na_count": na_count,
        "missing_count": missing_count,
        "overall_readiness_pct": readiness_pct,
        "baba_required": bool(baba_required),
        "warranty_rebate_summary": warranty_rebate_summary,
        "items": audited_items,
        "recommended_tech_request_payload": {
            "request_type": "TECH",
            "summary": f"Submittal gap verification ({missing_count} items across {len(audited_items)} SKUs)",
            "missing_topics": missing_topics[:12],
        },
    }
