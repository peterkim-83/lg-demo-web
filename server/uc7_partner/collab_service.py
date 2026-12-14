"""Business logic for persistent partner projects, immutable revisions, 5 BSR requests, and EOL substitution."""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from .catalog_adapter import CatalogDomainAdapter, infer_brand_tier, infer_item_role
    from .partner_db import _run_immediate_tx, connect_partner_db, init_partner_db
    from .pricing_provider import (
        DELIVERY_TIER_RATES_USD,
        PricingProvider,
        ReferenceBandPricingProvider,
        build_mandatory_accessories,
        derive_pricing_status,
    )
    from .submittal_audit import build_submittal_audit
except ImportError:
    from catalog_adapter import CatalogDomainAdapter, infer_brand_tier, infer_item_role
    from partner_db import _run_immediate_tx, connect_partner_db, init_partner_db
    from pricing_provider import (
        DELIVERY_TIER_RATES_USD,
        PricingProvider,
        ReferenceBandPricingProvider,
        build_mandatory_accessories,
        derive_pricing_status,
    )
    from submittal_audit import build_submittal_audit


VALID_CONSTRUCTION_PHASES = frozenset({"Bidding", "Rough-In", "Trim-Out"})
VALID_REQUEST_TYPES = frozenset({"SPA", "EOL", "TECH", "COI", "DISP"})
VALID_CONFIRM_DECISIONS = frozenset({"CONFIRMED", "COUNTER_OFFERED", "DECLINED"})


class PartnerServiceError(Exception):
    """Domain error with explicit HTTP status code for partner_router."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _clean_str(value: Any) -> str:
    if value is None:
        return ""
    return str(value).replace("\ufeff", "").strip()


def _json_loads(raw: Any, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default


def _extract_sku_qty_requests(payload: dict[str, Any]) -> tuple[list[tuple[str, int]], dict[str, Any]]:
    """Extract ONLY identifiers & intent (SKUs, quantities, unit mix, RFP targets) ignoring client prices/specs."""
    sku_qty_map: dict[str, int] = {}
    ordered_skus: list[str] = []

    def _add_sku(raw_sku: Any, raw_qty: Any = 1) -> None:
        sku = _clean_str(raw_sku).upper()
        if not sku:
            return
        try:
            qty = max(1, min(2000, int(raw_qty or 1)))
        except (TypeError, ValueError):
            qty = 1
        if sku not in sku_qty_map:
            sku_qty_map[sku] = qty
            ordered_skus.append(sku)
        else:
            sku_qty_map[sku] = min(2000, sku_qty_map[sku] + qty)

    for entry in payload.get("line_items") or []:
        if isinstance(entry, dict):
            _add_sku(entry.get("sku"), entry.get("qty") or entry.get("units") or 1)
        elif isinstance(entry, str):
            _add_sku(entry, 1)

    default_units = 10
    try:
        if payload.get("units") is not None:
            default_units = max(1, min(2000, int(payload["units"])))
    except (TypeError, ValueError):
        default_units = 10

    for raw_sku in payload.get("selected_skus") or []:
        if isinstance(raw_sku, dict):
            _add_sku(raw_sku.get("sku"), raw_sku.get("qty") or default_units)
        else:
            _add_sku(raw_sku, default_units)

    for typ in payload.get("unit_mix_spec") or []:
        if not isinstance(typ, dict):
            continue
        try:
            typ_units = max(1, min(1000, int(typ.get("units") or 1)))
        except (TypeError, ValueError):
            typ_units = 1
        for slot in typ.get("slots") or []:
            if isinstance(slot, dict):
                _add_sku(slot.get("sku") or (slot.get("product") or {}).get("sku"), typ_units)
        for s in typ.get("skus") or []:
            _add_sku(s, typ_units)

    rfp_context: dict[str, Any] = {}
    rfp_targets = payload.get("rfp_targets") or []
    if isinstance(rfp_targets, list) and rfp_targets:
        cleaned_targets: list[dict[str, Any]] = []
        for t in rfp_targets:
            if isinstance(t, dict):
                cleaned_targets.append(
                    {
                        "competitorSku": _clean_str(t.get("competitor_sku") or t.get("competitorSku") or t.get("sku")).upper(),
                        "brand": _clean_str(t.get("brand")),
                        "lgSku": _clean_str(t.get("lg_sku") or t.get("lgSku")).upper(),
                        "qty": max(1, int(t.get("qty") or default_units)) if str(t.get("qty") or "").isdigit() else default_units,
                    }
                )
                if t.get("lg_sku") or t.get("lgSku"):
                    _add_sku(t.get("lg_sku") or t.get("lgSku"), t.get("qty") or default_units)
            elif isinstance(t, str):
                cleaned_targets.append({"competitorSku": _clean_str(t).upper(), "qty": default_units})
        rfp_context["rfpTargets"] = cleaned_targets

    return [(s, sku_qty_map[s]) for s in ordered_skus], rfp_context


def _reground_skus_from_catalog(
    catalog_repo: Any,
    sku_qty_pairs: list[tuple[str, int]],
    *,
    require_appliance: bool = False,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Re-ground every SKU strictly against skulytics.db (Zero-Hallucination)."""
    grounded: list[dict[str, Any]] = []
    unresolved: list[str] = []
    for sku, qty in sku_qty_pairs:
        prod = catalog_repo.get_lg_by_sku(sku)
        if prod is None:
            unresolved.append(sku)
            continue
        if require_appliance and infer_item_role(prod) != "APPLIANCE":
            unresolved.append(sku)
            continue
        unit_msrp = float(prod.get("effective_price_usd") or prod.get("msrp_usd") or 0.0)
        grounded.append(
            {
                "sku": prod["sku"],
                "name": prod.get("name") or prod["sku"],
                "brand_name": prod.get("brand_name") or "LG",
                "brand_tier": infer_brand_tier(prod),
                "item_role": infer_item_role(prod),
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
                "energy_kwh_yr": prod.get("energy_kwh_yr"),
                "noise_dba": prod.get("noise_dba"),
                "status": prod.get("status") or "Active",
                "discontinued_at": prod.get("discontinued_at"),
                "successor_sku": prod.get("successor_sku"),
                "primary_image": prod.get("primary_image"),
            }
        )
    return grounded, unresolved


def _reground_oem_accessories(
    catalog_repo: Any,
    raw_accessories: Any,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Re-ground opt-in OEM accessory SKUs strictly from skulytics.db, splitting priced vs $0/TBD."""
    if not isinstance(raw_accessories, list):
        return [], []
    qty_by_sku: dict[str, int] = {}
    ordered_skus: list[str] = []
    for entry in raw_accessories:
        if isinstance(entry, dict):
            raw_sku = entry.get("sku")
            raw_qty = entry.get("qty") or 1
        elif isinstance(entry, str):
            raw_sku = entry
            raw_qty = 1
        else:
            continue
        sku = _clean_str(raw_sku).upper()
        if not sku:
            continue
        try:
            qty = max(1, min(2000, int(raw_qty or 1)))
        except (TypeError, ValueError):
            qty = 1
        if sku not in qty_by_sku:
            qty_by_sku[sku] = qty
            ordered_skus.append(sku)
        else:
            qty_by_sku[sku] = min(2000, qty_by_sku[sku] + qty)

    priced_oem: list[dict[str, Any]] = []
    tbd_oem: list[dict[str, Any]] = []
    for sku in ordered_skus:
        prod = catalog_repo.get_lg_by_sku(sku)
        if prod is None or infer_item_role(prod) != "ACCESSORY":
            continue
        qty = qty_by_sku[sku]
        msrp = float(prod.get("effective_price_usd") or prod.get("msrp_usd") or 0.0)
        if msrp > 0:
            priced_oem.append(
                {
                    "sku": prod["sku"],
                    "name": prod.get("name") or prod["sku"],
                    "brand_name": prod.get("brand_name") or "LG",
                    "brand_tier": infer_brand_tier(prod),
                    "category": prod.get("category") or prod.get("subcategory") or "Accessories",
                    "qty": qty,
                    "unit_msrp_usd": round(msrp, 2),
                    "extended_usd": round(msrp * qty, 2),
                    "auto_discount_pct": 0.0,
                    "primary_image": prod.get("primary_image"),
                }
            )
        else:
            tbd_oem.append(
                {
                    "accessory_code": prod["sku"],
                    "sku": prod["sku"],
                    "category": prod.get("category") or "Accessories",
                    "name": prod.get("name") or prod["sku"],
                    "qty": qty,
                    "unit_price_usd": None,
                    "price_label": "$0 / TBD (LG Sales Rep Quote Required)",
                    "bsr_verification_required": True,
                    "reason": "List price unavailable in catalog — confirm quote with LG Sales Rep",
                }
            )
    return priced_oem, tbd_oem


class PartnerCollabService:
    """Service layer for partner projects, quote revisions, Submittal audit, BSR requests, and EOL search."""

    def __init__(
        self,
        db_path: str | Path,
        catalog_repo: Any,
        pricing_provider: PricingProvider | None = None,
    ) -> None:
        self.db_path = Path(db_path)
        self.catalog_repo = catalog_repo
        self.pricing_provider = pricing_provider or ReferenceBandPricingProvider()
        self.adapter = CatalogDomainAdapter(catalog_repo)
        init_partner_db(self.db_path)

    def _hydrate_revision(self, rev_row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
        rev = dict(rev_row)
        rev["line_items"] = _json_loads(rev.pop("line_items_json", "[]"), [])
        rev["accessories"] = _json_loads(rev.pop("accessories_json", "[]"), [])
        rev["selected_oem_accessories"] = _json_loads(rev.pop("selected_oem_accessories_json", "[]"), [])
        rev["pricing_breakdown"] = _json_loads(rev.pop("pricing_breakdown_json", "{}"), {})
        rev["rfp_context"] = _json_loads(rev.pop("rfp_context_json", "{}"), {})
        rev["is_frozen"] = bool(rev.get("frozen_at")) or rev.get("pricing_status") == "BSR_CONFIRMED"
        derived = derive_pricing_status(rev)
        rev.update(derived)
        return rev

    def _hydrate_request(self, req_row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
        req = dict(req_row)
        req["buyer_payload"] = _json_loads(req.pop("buyer_payload_json", "{}"), {})
        req["bsr_response"] = _json_loads(req.pop("bsr_response_json", "{}"), {})
        return req

    def _hydrate_project(self, conn: sqlite3.Connection, proj_row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
        proj = dict(proj_row)
        proj["baba_required"] = bool(proj.get("baba_required"))
        proj["bill_to"] = _json_loads(proj.pop("bill_to_json", "{}"), {})
        proj["ship_to"] = _json_loads(proj.pop("ship_to_json", "{}"), {})
        active_rev = None
        if proj.get("active_revision_id"):
            rev_row = conn.execute(
                "SELECT * FROM project_quote_revisions WHERE quote_revision_id = ?",
                (proj["active_revision_id"],),
            ).fetchone()
            if rev_row is not None:
                active_rev = self._hydrate_revision(rev_row)
        proj["active_revision"] = active_rev
        effective_status = proj["status"]
        if active_rev and active_rev.get("price_lock_expired"):
            effective_status = "PRICE_LOCK_EXPIRED"
        proj["effective_status"] = effective_status
        return proj

    def _log_audit(
        self,
        conn: sqlite3.Connection,
        entity_type: str,
        entity_id: str,
        action: str,
        actor_role: str,
        actor_id: str,
        detail: dict[str, Any],
    ) -> None:
        conn.execute(
            """
            INSERT INTO partner_audit_log (entity_type, entity_id, action, actor_role, actor_id, detail_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (entity_type, entity_id, action, actor_role, actor_id, json.dumps(detail), _utc_now_iso()),
        )

    def _assert_project_access(
        self,
        conn: sqlite3.Connection,
        project_id: str,
        partner_account_id: str | None,
        is_bsr_caller: bool = False,
    ) -> sqlite3.Row:
        row = conn.execute("SELECT * FROM partner_projects WHERE project_id = ?", (project_id,)).fetchone()
        if row is None:
            raise PartnerServiceError(404, f"Project {project_id} not found")
        if not is_bsr_caller and partner_account_id and row["partner_account_id"] != partner_account_id:
            raise PartnerServiceError(403, "Project does not belong to authenticated partner account")
        return row

    def list_projects(
        self,
        partner_account: dict[str, Any],
        is_bsr_caller: bool = False,
    ) -> list[dict[str, Any]]:
        conn = connect_partner_db(self.db_path)
        try:
            rows = conn.execute(
                "SELECT * FROM partner_projects WHERE partner_account_id = ? ORDER BY updated_at DESC, project_id ASC",
                (partner_account["partner_account_id"],),
            ).fetchall()
            return [self._hydrate_project(conn, r) for r in rows]
        finally:
            conn.close()

    def get_project_detail(
        self,
        partner_account: dict[str, Any],
        project_id: str,
        is_bsr_caller: bool = False,
    ) -> dict[str, Any]:
        conn = connect_partner_db(self.db_path)
        try:
            proj_row = self._assert_project_access(
                conn, project_id, partner_account["partner_account_id"], is_bsr_caller=is_bsr_caller
            )
            proj = self._hydrate_project(conn, proj_row)
            revs = [
                self._hydrate_revision(r)
                for r in conn.execute(
                    "SELECT * FROM project_quote_revisions WHERE project_id = ? ORDER BY revision_no DESC",
                    (project_id,),
                ).fetchall()
            ]
            reqs = [
                self._hydrate_request(r)
                for r in conn.execute(
                    "SELECT * FROM bsr_collab_requests WHERE project_id = ? ORDER BY created_at DESC",
                    (project_id,),
                ).fetchall()
            ]
            proj["revisions"] = revs
            proj["requests"] = reqs

            active_lines = (proj.get("active_revision") or {}).get("line_items") or []
            bom_relations: dict[str, Any] = {}
            discontinued_skus: list[dict[str, Any]] = []
            for line in active_lines:
                sku = _clean_str(line.get("sku")).upper()
                if not sku or sku in bom_relations:
                    continue
                norm = self.adapter.get_normalized_product(sku)
                if norm is not None:
                    rel_info = self.adapter.resolve_grounded_relations(norm)
                    lc = norm.get("lifecycle") or {}
                    bom_relations[sku] = {
                        **rel_info,
                        "lifecycle": lc,
                    }
                    if str(lc.get("status") or "Active").lower() != "active":
                        discontinued_skus.append(
                            {
                                "sku": norm["sku"],
                                "name": norm.get("name") or norm["sku"],
                                "status": lc.get("status"),
                                "discontinued_at": lc.get("discontinued_at"),
                                "successor_sku": lc.get("successor_sku"),
                            }
                        )
            proj["bom_relations"] = bom_relations
            proj["discontinued_skus"] = discontinued_skus
            proj["compatible_oem_accessories"] = self.adapter.resolve_compatible_oem_accessories(active_lines)
            proj["tier_upgrade_previews"] = {
                tier: self.adapter.compute_tier_upgrade_preview(active_lines, tier)
                for tier in ("CORE", "STUDIO", "SIGNATURE")
            }
            proj["logistics_summary"] = self.adapter.aggregate_project_logistics(active_lines)
            proj["warranty_rebate_summary"] = self.adapter.aggregate_warranty_and_rebates(active_lines)
            return proj
        finally:
            conn.close()

    def create_or_promote_project(
        self,
        partner_account: dict[str, Any],
        payload: dict[str, Any],
        actor_id: str,
        is_promote: bool = False,
    ) -> dict[str, Any]:
        sku_pairs, rfp_context = _extract_sku_qty_requests(payload)
        if is_promote and not sku_pairs:
            raise PartnerServiceError(422, "Promote requires at least one LG SKU identifier in selected_skus/unit_mix_spec")

        if not sku_pairs:
            cands, _ = self.catalog_repo.search_lg_products({}, limit=1)
            if cands:
                sku_pairs = [(cands[0]["sku"], 10)]

        grounded_lines, unresolved_skus = _reground_skus_from_catalog(self.catalog_repo, sku_pairs)
        if not grounded_lines:
            raise PartnerServiceError(
                422,
                f"No requested SKUs were found in verified LG commercial catalog ({', '.join(unresolved_skus)})",
            )

        delivery_tier = _clean_str(payload.get("delivery_tier") or "standard").lower()
        if delivery_tier not in DELIVERY_TIER_RATES_USD:
            delivery_tier = "standard"

        phase = _clean_str(payload.get("construction_phase") or "Bidding")
        if phase not in VALID_CONSTRUCTION_PHASES:
            phase = "Bidding"

        project_name = _clean_str(payload.get("project_name")) or (
            f"Promoted Tier 1 Suite ({len(grounded_lines)} SKUs)" if is_promote else "New Commercial Appliance Project"
        )
        jobsite_zip = _clean_str(payload.get("jobsite_zip")) or "78701"
        target_date = _clean_str(payload.get("target_trim_out_date")) or None

        bill_to = payload.get("bill_to") if isinstance(payload.get("bill_to"), dict) else {
            "company": partner_account["company_name"],
            "taxIdMasked": partner_account.get("tax_id_masked"),
            "resaleCertVerified": bool(partner_account.get("resale_cert_verified")),
        }
        ship_to = payload.get("ship_to") if isinstance(payload.get("ship_to"), dict) else {
            "siteName": project_name,
            "zip": jobsite_zip,
            "deliveryTier": delivery_tier,
        }

        priced_oem, tbd_oem = _reground_oem_accessories(self.catalog_repo, payload.get("selected_oem_accessories"))
        pricing = self.pricing_provider.calculate_reference_pricing(
            partner_account,
            grounded_lines,
            delivery_tier,
            selected_oem_accessories=priced_oem,
        )
        accessories = [*build_mandatory_accessories(grounded_lines), *tbd_oem, *(pricing.get("tbd_fallback_accessories") or [])]

        if is_promote:
            rfp_context["promotedFromTier1"] = True
            rfp_context["regroundedFromCatalog"] = True
            if unresolved_skus:
                rfp_context["unresolvedSkus"] = unresolved_skus

        now_iso = _utc_now_iso()
        project_id = f"PRJ-{uuid.uuid4().hex[:8].upper()}"
        rev_id = f"REV-{project_id}-1"

        conn = connect_partner_db(self.db_path)
        try:
            conn.execute(
                """
                INSERT INTO partner_projects (
                    project_id, partner_account_id, project_name, jobsite_zip,
                    construction_phase, target_trim_out_date, bill_to_json, ship_to_json,
                    status, active_revision_id, sf_opportunity_id, sync_status,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, NULL, 'PENDING_SF', ?, ?)
                """,
                (
                    project_id,
                    partner_account["partner_account_id"],
                    project_name[:120],
                    jobsite_zip[:20],
                    phase,
                    target_date,
                    json.dumps(bill_to),
                    json.dumps(ship_to),
                    rev_id,
                    now_iso,
                    now_iso,
                ),
            )
            conn.execute(
                """
                INSERT INTO project_quote_revisions (
                    quote_revision_id, project_id, revision_no, pricing_status,
                    delivery_tier, line_items_json, accessories_json,
                    selected_oem_accessories_json, pricing_breakdown_json, rfp_context_json,
                    reference_subtotal_usd, tax_usd, reference_total_usd,
                    confirmed_total_usd, price_lock_expires_at, confirmed_delivery_eta,
                    frozen_at, created_by, created_at
                ) VALUES (?, ?, 1, 'REFERENCE_ESTIMATE', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
                """,
                (
                    rev_id,
                    project_id,
                    delivery_tier,
                    json.dumps(grounded_lines),
                    json.dumps(accessories),
                    json.dumps(priced_oem),
                    json.dumps(pricing),
                    json.dumps(rfp_context),
                    pricing["reference_subtotal_usd"],
                    pricing["tax_usd"],
                    pricing["reference_total_usd"],
                    actor_id,
                    now_iso,
                ),
            )
            self._log_audit(
                conn,
                "project",
                project_id,
                "promote_from_tier1" if is_promote else "create_project",
                "buyer",
                actor_id,
                {"revision_id": rev_id, "sku_count": len(grounded_lines), "unresolved_skus": unresolved_skus},
            )
            conn.commit()
            result = self.get_project_detail(partner_account, project_id)
            result["pricing_summary"] = pricing
            result["unresolved_skus"] = unresolved_skus
            return result
        finally:
            conn.close()

    def update_project(
        self,
        partner_account: dict[str, Any],
        project_id: str,
        payload: dict[str, Any],
        actor_id: str,
    ) -> dict[str, Any]:
        def _tx(conn: sqlite3.Connection) -> None:
            proj = self._assert_project_access(conn, project_id, partner_account["partner_account_id"])
            project_name = _clean_str(payload.get("project_name")) or proj["project_name"]
            jobsite_zip = _clean_str(payload.get("jobsite_zip")) or proj["jobsite_zip"]
            phase = _clean_str(payload.get("construction_phase")) or proj["construction_phase"]
            if phase not in VALID_CONSTRUCTION_PHASES:
                phase = proj["construction_phase"]
            target_date = (
                _clean_str(payload["target_trim_out_date"]) or None
                if "target_trim_out_date" in payload
                else proj["target_trim_out_date"]
            )
            baba_required = (
                1 if payload["baba_required"] else 0
                if "baba_required" in payload and payload["baba_required"] is not None
                else int(proj["baba_required"] if "baba_required" in proj.keys() else 0)
            )
            bill_to = payload["bill_to"] if isinstance(payload.get("bill_to"), dict) else _json_loads(proj["bill_to_json"], {})
            ship_to = payload["ship_to"] if isinstance(payload.get("ship_to"), dict) else _json_loads(proj["ship_to_json"], {})
            now_iso = _utc_now_iso()
            conn.execute(
                """
                UPDATE partner_projects
                SET project_name = ?, jobsite_zip = ?, construction_phase = ?,
                    target_trim_out_date = ?, bill_to_json = ?, ship_to_json = ?,
                    baba_required = ?, updated_at = ?
                WHERE project_id = ?
                """,
                (
                    project_name[:120],
                    jobsite_zip[:20],
                    phase,
                    target_date,
                    json.dumps(bill_to),
                    json.dumps(ship_to),
                    baba_required,
                    now_iso,
                    project_id,
                ),
            )
            self._log_audit(
                conn,
                "project",
                project_id,
                "update_metadata",
                "buyer",
                actor_id,
                {"phase": phase, "baba_required": bool(baba_required)},
            )

        _run_immediate_tx(self.db_path, _tx)
        return self.get_project_detail(partner_account, project_id)

    def create_revision(
        self,
        partner_account: dict[str, Any],
        project_id: str,
        payload: dict[str, Any],
        actor_id: str,
    ) -> dict[str, Any]:
        sku_pairs, rfp_context = _extract_sku_qty_requests(payload)
        if not sku_pairs:
            raise PartnerServiceError(422, "Revision requires at least one LG SKU in line_items or selected_skus")

        grounded_lines, unresolved = _reground_skus_from_catalog(
            self.catalog_repo,
            sku_pairs,
            require_appliance=True,
        )
        if not grounded_lines:
            raise PartnerServiceError(422, f"No valid LG appliance SKUs found in verified LG commercial catalog ({', '.join(unresolved)})")

        delivery_tier = _clean_str(payload.get("delivery_tier") or "standard").lower()
        if delivery_tier not in DELIVERY_TIER_RATES_USD:
            delivery_tier = "standard"

        mutation_mode = _clean_str(payload.get("mutation_mode") or "always_fork").lower()
        if mutation_mode not in ("always_fork", "draft_in_place_or_fork"):
            mutation_mode = "always_fork"

        has_explicit_oem = "selected_oem_accessories" in payload
        explicit_priced_oem, explicit_tbd_oem = (
            _reground_oem_accessories(self.catalog_repo, payload.get("selected_oem_accessories"))
            if has_explicit_oem
            else ([], [])
        )
        now_iso = _utc_now_iso()

        def _tx(conn: sqlite3.Connection) -> dict[str, Any]:
            proj = self._assert_project_access(conn, project_id, partner_account["partner_account_id"])
            active_rev_row = None
            if proj["active_revision_id"]:
                active_rev_row = conn.execute(
                    "SELECT * FROM project_quote_revisions WHERE quote_revision_id = ?",
                    (proj["active_revision_id"],),
                ).fetchone()

            if has_explicit_oem:
                final_priced_oem = explicit_priced_oem
                final_tbd_oem = explicit_tbd_oem
            elif active_rev_row is not None:
                prev_raw_oem = _json_loads(active_rev_row["selected_oem_accessories_json"], [])
                final_priced_oem, final_tbd_oem = _reground_oem_accessories(self.catalog_repo, prev_raw_oem)
            else:
                final_priced_oem, final_tbd_oem = [], []

            pricing = self.pricing_provider.calculate_reference_pricing(
                partner_account,
                grounded_lines,
                delivery_tier,
                selected_oem_accessories=final_priced_oem,
            )
            accessories = [
                *build_mandatory_accessories(grounded_lines),
                *final_tbd_oem,
                *(pricing.get("tbd_fallback_accessories") or []),
            ]

            active_is_frozen = bool(
                active_rev_row is not None
                and (active_rev_row["frozen_at"] or active_rev_row["pricing_status"] == "BSR_CONFIRMED")
            )

            if mutation_mode == "draft_in_place_or_fork" and active_rev_row is not None and not active_is_frozen:
                rev_id = active_rev_row["quote_revision_id"]
                merged_rfp = _json_loads(active_rev_row["rfp_context_json"], {})
                if rfp_context:
                    merged_rfp.update(rfp_context)
                conn.execute(
                    """
                    UPDATE project_quote_revisions
                    SET delivery_tier = ?, line_items_json = ?, accessories_json = ?,
                        selected_oem_accessories_json = ?, rfp_context_json = ?, pricing_breakdown_json = ?,
                        reference_subtotal_usd = ?, tax_usd = ?, reference_total_usd = ?
                    WHERE quote_revision_id = ?
                    """,
                    (
                        delivery_tier,
                        json.dumps(grounded_lines),
                        json.dumps(accessories),
                        json.dumps(final_priced_oem),
                        json.dumps(merged_rfp),
                        json.dumps(pricing),
                        pricing["reference_subtotal_usd"],
                        pricing["tax_usd"],
                        pricing["reference_total_usd"],
                        rev_id,
                    ),
                )
                conn.execute(
                    "UPDATE partner_projects SET status = 'DRAFT', updated_at = ? WHERE project_id = ?",
                    (now_iso, project_id),
                )
                self._log_audit(
                    conn,
                    "revision",
                    rev_id,
                    "update_draft_revision",
                    "buyer",
                    actor_id,
                    {"project_id": project_id, "revision_no": int(active_rev_row["revision_no"])},
                )
                rev_row = conn.execute(
                    "SELECT * FROM project_quote_revisions WHERE quote_revision_id = ?", (rev_id,)
                ).fetchone()
                out = self._hydrate_revision(rev_row)
                out["forked_from_frozen"] = False
                out["mutation_result"] = "updated_draft"
                out["previous_revision_no"] = int(active_rev_row["revision_no"])
                out["pricing_summary"] = pricing
                return out

            max_no_row = conn.execute(
                "SELECT COALESCE(MAX(revision_no), 0) FROM project_quote_revisions WHERE project_id = ?",
                (project_id,),
            ).fetchone()
            next_no = int(max_no_row[0]) + 1
            rev_id = f"REV-{project_id}-{next_no}"

            conn.execute(
                """
                INSERT INTO project_quote_revisions (
                    quote_revision_id, project_id, revision_no, pricing_status,
                    delivery_tier, line_items_json, accessories_json,
                    selected_oem_accessories_json, pricing_breakdown_json, rfp_context_json,
                    reference_subtotal_usd, tax_usd, reference_total_usd,
                    confirmed_total_usd, price_lock_expires_at, confirmed_delivery_eta,
                    frozen_at, created_by, created_at
                ) VALUES (?, ?, ?, 'REFERENCE_ESTIMATE', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
                """,
                (
                    rev_id,
                    project_id,
                    next_no,
                    delivery_tier,
                    json.dumps(grounded_lines),
                    json.dumps(accessories),
                    json.dumps(final_priced_oem),
                    json.dumps(pricing),
                    json.dumps(rfp_context),
                    pricing["reference_subtotal_usd"],
                    pricing["tax_usd"],
                    pricing["reference_total_usd"],
                    actor_id,
                    now_iso,
                ),
            )
            conn.execute(
                """
                UPDATE partner_projects
                SET active_revision_id = ?, status = 'DRAFT', updated_at = ?
                WHERE project_id = ?
                """,
                (rev_id, now_iso, project_id),
            )
            self._log_audit(
                conn,
                "revision",
                rev_id,
                "fork_from_frozen_revision" if active_is_frozen else "create_revision",
                "buyer",
                actor_id,
                {"project_id": project_id, "revision_no": next_no, "forked_from_frozen": active_is_frozen},
            )
            rev_row = conn.execute(
                "SELECT * FROM project_quote_revisions WHERE quote_revision_id = ?", (rev_id,)
            ).fetchone()
            out = self._hydrate_revision(rev_row)
            out["forked_from_frozen"] = active_is_frozen
            out["mutation_result"] = "forked_new_revision"
            out["previous_revision_no"] = int(active_rev_row["revision_no"]) if active_rev_row is not None else None
            out["pricing_summary"] = pricing
            return out

        out = _run_immediate_tx(self.db_path, _tx)
        out["unresolved_skus"] = unresolved
        return out

    def get_submittal_audit(
        self,
        partner_account: dict[str, Any],
        project_id: str,
        is_bsr_caller: bool = False,
    ) -> dict[str, Any]:
        proj = self.get_project_detail(partner_account, project_id, is_bsr_caller=is_bsr_caller)
        active_rev = proj.get("active_revision") or {}
        audit = build_submittal_audit(
            self.catalog_repo,
            active_rev.get("line_items") or [],
            baba_required=bool(proj.get("baba_required")),
        )
        audit["project_id"] = project_id
        audit["project_name"] = proj["project_name"]
        audit["quote_revision_id"] = active_rev.get("quote_revision_id")
        return audit

    def create_collab_request(
        self,
        partner_account: dict[str, Any],
        payload: dict[str, Any],
        actor_id: str,
    ) -> dict[str, Any]:
        project_id = _clean_str(payload.get("project_id"))
        request_type = _clean_str(payload.get("request_type")).upper()
        if request_type not in VALID_REQUEST_TYPES:
            raise PartnerServiceError(422, f"Unsupported request_type: {request_type}")

        create_idem = _clean_str(payload.get("create_idempotency_key") or payload.get("idempotency_key")) or None
        summary = _clean_str(payload.get("summary") or payload.get("subject")) or f"{request_type} collaboration request"

        def _tx(conn: sqlite3.Connection) -> dict[str, Any]:
            proj = self._assert_project_access(conn, project_id, partner_account["partner_account_id"])
            if create_idem:
                existing = conn.execute(
                    """
                    SELECT r.* FROM bsr_collab_requests r
                    JOIN partner_projects p ON p.project_id = r.project_id
                    WHERE r.create_idempotency_key = ? AND p.partner_account_id = ?
                    """,
                    (create_idem, partner_account["partner_account_id"]),
                ).fetchone()
                if existing is not None:
                    res = self._hydrate_request(existing)
                    res["idempotent_replay"] = True
                    res["project_name"] = proj["project_name"]
                    res["jobsite_zip"] = proj["jobsite_zip"]
                    res["target_trim_out_date"] = proj["target_trim_out_date"]
                    res["company_name"] = partner_account.get("company_name")
                    res["sf_account_id"] = partner_account.get("sf_account_id")
                    replay_rev = conn.execute(
                        "SELECT reference_total_usd FROM project_quote_revisions WHERE quote_revision_id = ?",
                        (existing["quote_revision_id"],),
                    ).fetchone()
                    if replay_rev is not None:
                        res["reference_total_usd"] = replay_rev["reference_total_usd"]
                    saved_logi = (res.get("buyer_payload") or {}).get("logistics_summary")
                    if isinstance(saved_logi, dict) and isinstance(saved_logi.get("summary_lines"), list):
                        res["logistics_summary_lines"] = saved_logi["summary_lines"]
                    return res

            rev_id = _clean_str(payload.get("quote_revision_id")) or _clean_str(proj["active_revision_id"])
            rev_row = conn.execute(
                "SELECT * FROM project_quote_revisions WHERE quote_revision_id = ? AND project_id = ?",
                (rev_id, project_id),
            ).fetchone()
            if rev_row is None:
                raise PartnerServiceError(404, f"Quote revision {rev_id} not found for project {project_id}")

            now_iso = _utc_now_iso()
            if not rev_row["frozen_at"]:
                conn.execute(
                    "UPDATE project_quote_revisions SET frozen_at = ? WHERE quote_revision_id = ?",
                    (now_iso, rev_id),
                )

            request_id = f"REQ-{datetime.now(timezone.utc).year}-{uuid.uuid4().hex[:6].upper()}"
            subject = f"[{request_id}][UC7-{request_type}] {proj['project_name']} — {summary}"[:240]
            buyer_payload = dict(payload.get("buyer_payload")) if isinstance(payload.get("buyer_payload"), dict) else {
                k: v for k, v in payload.items()
                if k not in ("create_idempotency_key", "idempotency_key", "project_id", "quote_revision_id", "request_type")
            }
            buyer_payload.setdefault("summary", summary)

            logistics_summary_lines: list[str] | None = None
            if request_type == "COI":
                rev_lines = _json_loads(rev_row["line_items_json"], [])
                logi_summary = self.adapter.aggregate_project_logistics(rev_lines)
                buyer_payload["logistics_summary"] = logi_summary
                logistics_summary_lines = logi_summary.get("summary_lines") or []

            conn.execute(
                """
                INSERT INTO bsr_collab_requests (
                    request_id, project_id, quote_revision_id, request_type,
                    status, subject, buyer_payload_json, bsr_response_json,
                    create_idempotency_key, confirm_idempotency_key,
                    sf_opportunity_id, sf_request_id, sync_status,
                    confirmed_by, confirmed_at, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'OPEN', ?, ?, '{}', ?, NULL, ?, NULL, 'PENDING_SF', NULL, NULL, ?, ?)
                """,
                (
                    request_id,
                    project_id,
                    rev_id,
                    request_type,
                    subject,
                    json.dumps(buyer_payload),
                    create_idem,
                    proj["sf_opportunity_id"],
                    now_iso,
                    now_iso,
                ),
            )
            conn.execute(
                "UPDATE partner_projects SET status = 'PENDING_BSR', active_revision_id = ?, updated_at = ? WHERE project_id = ?",
                (rev_id, now_iso, project_id),
            )
            self._log_audit(
                conn,
                "request",
                request_id,
                "create_request",
                "buyer",
                actor_id,
                {"project_id": project_id, "quote_revision_id": rev_id, "request_type": request_type},
            )
            row = conn.execute("SELECT * FROM bsr_collab_requests WHERE request_id = ?", (request_id,)).fetchone()
            res = self._hydrate_request(row)
            res["idempotent_replay"] = False
            res["project_name"] = proj["project_name"]
            res["jobsite_zip"] = proj["jobsite_zip"]
            res["target_trim_out_date"] = proj["target_trim_out_date"]
            res["company_name"] = partner_account.get("company_name")
            res["sf_account_id"] = partner_account.get("sf_account_id")
            res["reference_total_usd"] = rev_row["reference_total_usd"]
            if logistics_summary_lines is not None:
                res["logistics_summary_lines"] = logistics_summary_lines
            return res

        return _run_immediate_tx(self.db_path, _tx)

    def confirm_collab_request(
        self,
        request_id: str,
        payload: dict[str, Any],
        actor_id: str,
    ) -> dict[str, Any]:
        decision = _clean_str(payload.get("decision") or "CONFIRMED").upper()
        if decision not in VALID_CONFIRM_DECISIONS:
            raise PartnerServiceError(422, f"Invalid decision: {decision}")

        confirm_idem = _clean_str(payload.get("confirm_idempotency_key") or payload.get("idempotency_key")) or None

        conn = connect_partner_db(self.db_path)
        try:
            req_row = conn.execute("SELECT * FROM bsr_collab_requests WHERE request_id = ?", (request_id,)).fetchone()
            if req_row is None:
                raise PartnerServiceError(404, f"Request {request_id} not found")

            if confirm_idem and req_row["confirm_idempotency_key"] == confirm_idem:
                res = self._hydrate_request(req_row)
                res["idempotent_replay"] = True
                return res
            if confirm_idem:
                other = conn.execute(
                    "SELECT request_id FROM bsr_collab_requests WHERE confirm_idempotency_key = ? AND request_id != ?",
                    (confirm_idem, request_id),
                ).fetchone()
                if other is not None:
                    raise PartnerServiceError(409, "confirm_idempotency_key already used by another request")

            expected_rev_id = _clean_str(payload.get("quote_revision_id"))
            if expected_rev_id and expected_rev_id != req_row["quote_revision_id"]:
                raise PartnerServiceError(
                    409,
                    f"Revision mismatch: expected {req_row['quote_revision_id']}, got {expected_rev_id}",
                )

            rev_row = conn.execute(
                "SELECT * FROM project_quote_revisions WHERE quote_revision_id = ?",
                (req_row["quote_revision_id"],),
            ).fetchone()
            if rev_row is None:
                raise PartnerServiceError(404, f"Revision {req_row['quote_revision_id']} missing")

            eol_sub_sku = _clean_str(payload.get("eol_substitute_sku")).upper() or None
            eol_sub_info: dict[str, Any] | None = None
            if eol_sub_sku:
                sub_prod = self.catalog_repo.get_lg_by_sku(eol_sub_sku)
                if sub_prod is None:
                    raise PartnerServiceError(422, f"Substitute SKU {eol_sub_sku} not found in verified LG commercial catalog")
                eol_sub_info = {
                    "substitute_sku": sub_prod["sku"],
                    "name": sub_prod.get("name"),
                    "category": sub_prod.get("category"),
                    "width_in": sub_prod.get("width_in"),
                    "unit_msrp_usd": float(sub_prod.get("effective_price_usd") or sub_prod.get("msrp_usd") or 0.0),
                    "replaced_sku": _clean_str(payload.get("replaced_sku")).upper() or None,
                }

            raw_confirmed = payload.get("confirmed_total_usd")
            has_explicit_total = raw_confirmed is not None and _clean_str(raw_confirmed) != ""
            is_non_pricing_req = req_row["request_type"] in ("TECH", "COI", "DISP")
            existing_confirmed = (
                round(float(rev_row["confirmed_total_usd"]), 2)
                if rev_row["confirmed_total_usd"] is not None
                else None
            )
            existing_lock_exp = rev_row["price_lock_expires_at"]
            existing_pricing_status = rev_row["pricing_status"]
            ref_total = float(rev_row["reference_total_usd"])
            req_price_lock_exp = _clean_str(payload.get("price_lock_expires_at")) or None
            confirmed_eta = _clean_str(payload.get("confirmed_delivery_eta")) or None
            bsr_comment = _clean_str(payload.get("bsr_comment"))

            if has_explicit_total:
                confirmed_total = round(float(raw_confirmed), 2)
                price_lock_exp = req_price_lock_exp
                should_lock_pricing = decision == "CONFIRMED"
            elif is_non_pricing_req:
                if existing_confirmed is not None:
                    confirmed_total = existing_confirmed
                    price_lock_exp = existing_lock_exp
                else:
                    confirmed_total = None
                    price_lock_exp = None
                should_lock_pricing = False
            else:
                confirmed_total = existing_confirmed if existing_confirmed is not None else ref_total
                price_lock_exp = req_price_lock_exp or existing_lock_exp
                should_lock_pricing = decision == "CONFIRMED"

            now_iso = _utc_now_iso()
            delta_usd = round(confirmed_total - ref_total, 2) if confirmed_total is not None else None
            delta_pct = round(((confirmed_total - ref_total) / ref_total) * 100, 2) if (confirmed_total is not None and ref_total > 0) else None
            effective_pricing_locked = bool(should_lock_pricing or existing_pricing_status == "BSR_CONFIRMED")
            bsr_response = {
                "decision": decision,
                "reference_total_usd": ref_total,
                "confirmed_total_usd": confirmed_total,
                "delta_usd": delta_usd,
                "delta_pct": delta_pct,
                "price_lock_expires_at": price_lock_exp,
                "confirmed_delivery_eta": confirmed_eta,
                "eol_substitution": eol_sub_info,
                "bsr_comment": bsr_comment,
                "pricing_locked": effective_pricing_locked,
                "immutable_line_items_preserved": True,
            }

            conn.execute(
                """
                UPDATE bsr_collab_requests
                SET status = ?, confirm_idempotency_key = ?, bsr_response_json = ?,
                    sync_status = 'RECONCILE_NEEDED', confirmed_by = ?, confirmed_at = ?, updated_at = ?
                WHERE request_id = ?
                """,
                (
                    decision,
                    confirm_idem,
                    json.dumps(bsr_response),
                    actor_id,
                    now_iso,
                    now_iso,
                    request_id,
                ),
            )

            # Never mutate frozen line_items_json; preserve existing pricing lock on non-pricing TECH/COI/DISP approvals without explicit total
            if decision == "CONFIRMED" and should_lock_pricing:
                conn.execute(
                    """
                    UPDATE project_quote_revisions
                    SET pricing_status = 'BSR_CONFIRMED',
                        confirmed_total_usd = ?,
                        price_lock_expires_at = ?,
                        confirmed_delivery_eta = COALESCE(?, confirmed_delivery_eta),
                        frozen_at = COALESCE(frozen_at, ?)
                    WHERE quote_revision_id = ?
                    """,
                    (confirmed_total, price_lock_exp, confirmed_eta, now_iso, req_row["quote_revision_id"]),
                )
                conn.execute(
                    """
                    UPDATE partner_projects
                    SET status = 'BSR_CONFIRMED', sync_status = 'RECONCILE_NEEDED', updated_at = ?
                    WHERE project_id = ?
                    """,
                    (now_iso, req_row["project_id"]),
                )
            elif decision == "CONFIRMED":
                conn.execute(
                    """
                    UPDATE project_quote_revisions
                    SET confirmed_delivery_eta = COALESCE(?, confirmed_delivery_eta),
                        frozen_at = COALESCE(frozen_at, ?)
                    WHERE quote_revision_id = ?
                    """,
                    (confirmed_eta, now_iso, req_row["quote_revision_id"]),
                )
                conn.execute(
                    "UPDATE partner_projects SET sync_status = 'RECONCILE_NEEDED', updated_at = ? WHERE project_id = ?",
                    (now_iso, req_row["project_id"]),
                )
            else:
                conn.execute(
                    "UPDATE project_quote_revisions SET frozen_at = COALESCE(frozen_at, ?) WHERE quote_revision_id = ?",
                    (now_iso, req_row["quote_revision_id"]),
                )
                conn.execute(
                    "UPDATE partner_projects SET sync_status = 'RECONCILE_NEEDED', updated_at = ? WHERE project_id = ?",
                    (now_iso, req_row["project_id"]),
                )

            self._log_audit(
                conn,
                "request",
                request_id,
                f"bsr_{decision.lower()}",
                "bsr",
                actor_id,
                {
                    "quote_revision_id": req_row["quote_revision_id"],
                    "confirmed_total_usd": confirmed_total,
                    "eol_substitute_sku": eol_sub_sku,
                },
            )
            conn.commit()
            updated = conn.execute("SELECT * FROM bsr_collab_requests WHERE request_id = ?", (request_id,)).fetchone()
            res = self._hydrate_request(updated)
            res["idempotent_replay"] = False
            return res
        finally:
            conn.close()

    def link_salesforce_ids(
        self,
        request_id: str,
        payload: dict[str, Any],
        actor_id: str,
    ) -> dict[str, Any]:
        sf_opp_id = _clean_str(payload.get("sf_opportunity_id"))
        sf_req_id = _clean_str(payload.get("sf_request_id"))
        if not sf_opp_id or not sf_req_id:
            raise PartnerServiceError(422, "Both sf_opportunity_id and sf_request_id are required")

        now_iso = _utc_now_iso()
        conn = connect_partner_db(self.db_path)
        try:
            req_row = conn.execute("SELECT * FROM bsr_collab_requests WHERE request_id = ?", (request_id,)).fetchone()
            if req_row is None:
                raise PartnerServiceError(404, f"Request {request_id} not found")

            conn.execute(
                """
                UPDATE bsr_collab_requests
                SET sf_opportunity_id = ?, sf_request_id = ?, sync_status = 'SYNCED', updated_at = ?
                WHERE request_id = ?
                """,
                (sf_opp_id, sf_req_id, now_iso, request_id),
            )
            conn.execute(
                """
                UPDATE partner_projects
                SET sf_opportunity_id = ?, sync_status = 'SYNCED', updated_at = ?
                WHERE project_id = ?
                """,
                (sf_opp_id, now_iso, req_row["project_id"]),
            )
            self._log_audit(
                conn,
                "request",
                request_id,
                "link_salesforce_ids",
                "bsr",
                actor_id,
                {"sf_opportunity_id": sf_opp_id, "sf_request_id": sf_req_id},
            )
            conn.commit()
            updated = conn.execute("SELECT * FROM bsr_collab_requests WHERE request_id = ?", (request_id,)).fetchone()
            return self._hydrate_request(updated)
        finally:
            conn.close()

    def list_requests(
        self,
        partner_account: dict[str, Any],
        project_id: str | None = None,
    ) -> list[dict[str, Any]]:
        conn = connect_partner_db(self.db_path)
        try:
            clauses: list[str] = ["p.partner_account_id = ?"]
            params: list[Any] = [partner_account["partner_account_id"]]

            if project_id:
                clauses.append("r.project_id = ?")
                params.append(project_id)

            where_sql = f"WHERE {' AND '.join(clauses)}"
            rows = conn.execute(
                f"""
                SELECT r.*, p.project_name, p.jobsite_zip, p.target_trim_out_date, p.status AS project_status,
                       a.company_name, a.sf_account_id,
                       rev.reference_total_usd, rev.confirmed_total_usd, rev.pricing_status, rev.price_lock_expires_at
                FROM bsr_collab_requests r
                JOIN partner_projects p ON p.project_id = r.project_id
                JOIN partner_accounts a ON a.partner_account_id = p.partner_account_id
                JOIN project_quote_revisions rev ON rev.quote_revision_id = r.quote_revision_id
                {where_sql}
                ORDER BY r.updated_at DESC, r.request_id ASC
                """,
                params,
            ).fetchall()

            results: list[dict[str, Any]] = []
            for row in rows:
                item = self._hydrate_request(row)
                derived = derive_pricing_status(
                    {
                        "pricing_status": item.get("pricing_status"),
                        "price_lock_expires_at": item.get("price_lock_expires_at"),
                    }
                )
                item.update(derived)
                results.append(item)
            return results
        finally:
            conn.close()

    def find_eol_substitutes(self, payload: dict[str, Any], limit: int = 5) -> dict[str, Any]:
        """2-Hop EOL substitute search: Priority 1 Official LG Successor -> Priority 2 Spec-Matched Alternative."""
        target_sku = _clean_str(payload.get("sku")).upper()
        target_prod = self.catalog_repo.get_lg_by_sku(target_sku) if target_sku else None

        category = _clean_str(payload.get("category") or (target_prod or {}).get("category"))
        if not category:
            raise PartnerServiceError(422, "Provide a valid LG SKU or category for EOL substitution lookup")

        raw_width = payload.get("max_width_in") or payload.get("width_in") or (target_prod or {}).get("width_in")
        target_width_in = float(raw_width) if raw_width is not None else None
        fuel_type = _clean_str(payload.get("fuel_type") or (target_prod or {}).get("fuel_type")).lower()
        venting_type = _clean_str(payload.get("venting_type") or (target_prod or {}).get("venting_type")).lower()
        require_ada = bool(
            payload["ada_compliant"]
            if "ada_compliant" in payload and payload["ada_compliant"] is not None
            else (target_prod or {}).get("ada_compliant")
        )
        target_price = (
            float((target_prod or {}).get("effective_price_usd") or (target_prod or {}).get("msrp_usd") or 0.0)
            if target_prod
            else None
        )
        target_noise = (target_prod or {}).get("noise_dba")
        target_kwh = (target_prod or {}).get("energy_kwh_yr")

        def _format_candidate(
            cand: dict[str, Any],
            *,
            match_tier: str,
            match_badge: str,
            warning_reasons: list[str] | None = None,
        ) -> dict[str, Any]:
            cand_width = cand.get("width_in")
            cand_price = float(cand.get("effective_price_usd") or cand.get("msrp_usd") or 0.0)
            width_gap = (
                round(target_width_in - float(cand_width), 2)
                if (target_width_in is not None and cand_width is not None)
                else 0.0
            )
            price_delta = round(cand_price - target_price, 2) if target_price is not None else None
            noise_delta = (
                round(float(cand["noise_dba"]) - float(target_noise), 1)
                if target_noise is not None and cand.get("noise_dba") is not None
                else None
            )
            kwh_delta = (
                round(float(cand["energy_kwh_yr"]) - float(target_kwh), 1)
                if target_kwh is not None and cand.get("energy_kwh_yr") is not None
                else None
            )
            reasons = list(warning_reasons or [])
            return {
                "sku": cand["sku"],
                "name": cand.get("name"),
                "brand_tier": infer_brand_tier(cand),
                "category": cand.get("category"),
                "width_in": cand_width,
                "depth_in": cand.get("depth_in"),
                "height_in": cand.get("height_in"),
                "fuel_type": cand.get("fuel_type"),
                "venting_type": cand.get("venting_type"),
                "ada_compliant": bool(cand.get("ada_compliant")),
                "energy_star": bool(cand.get("energy_star")),
                "unit_msrp_usd": round(cand_price, 2),
                "match_tier": match_tier,
                "match_badge": match_badge,
                "verify_cutout_warning": bool(reasons),
                "warning_reasons": reasons,
                "deltas": {
                    "width_gap_in": width_gap,
                    "price_delta_usd": price_delta,
                    "noise_delta_dba": noise_delta,
                    "kwh_delta_yr": kwh_delta,
                },
                "bsr_confirmation_required": True,
            }

        official_successor_sku = _clean_str((target_prod or {}).get("successor_sku")).upper() or None
        official_candidate: dict[str, Any] | None = None
        successor_fallback: dict[str, Any] | None = None
        if official_successor_sku:
            succ_prod = self.catalog_repo.get_lg_by_sku(official_successor_sku)
            if succ_prod is None:
                successor_fallback = {
                    "successor_sku": official_successor_sku,
                    "reason": "uncached",
                    "status": "Not Cached",
                    "message": (
                        f"Official LG successor {official_successor_sku} is not in local active catalog — "
                        "verify pricing and lead time with LG Sales Rep."
                    ),
                    "recommended_request_type": "EOL",
                }
            elif _clean_str(succ_prod.get("status") or "Active").lower() != "active":
                successor_fallback = {
                    "successor_sku": official_successor_sku,
                    "reason": "chained_discontinued",
                    "status": _clean_str(succ_prod.get("status") or "Discontinued"),
                    "message": (
                        f"Official LG successor {official_successor_sku} is also {succ_prod.get('status') or 'Discontinued'} — "
                        "escalate [UC7-EOL] to LG Sales Rep or select a Spec-Matched Alternative below."
                    ),
                    "recommended_request_type": "EOL",
                }
            elif infer_item_role(succ_prod) == "APPLIANCE":
                warn_reasons: list[str] = []
                sw = succ_prod.get("width_in")
                if target_width_in is not None and sw is not None and float(sw) > target_width_in + 0.01:
                    warn_reasons.append(f'Cutout width {sw}" exceeds original {target_width_in}" — Verify Cutout')
                if require_ada and not bool(succ_prod.get("ada_compliant")):
                    warn_reasons.append("ADA compliance changed — Verify Spec Delta")
                if fuel_type and _clean_str(succ_prod.get("fuel_type")).lower() and _clean_str(succ_prod.get("fuel_type")).lower() != fuel_type:
                    warn_reasons.append(f"Fuel changed to {succ_prod.get('fuel_type')} — Verify Rough-In")
                official_candidate = _format_candidate(
                    succ_prod,
                    match_tier="OFFICIAL_SUCCESSOR",
                    match_badge="Official LG Successor",
                    warning_reasons=warn_reasons,
                )

        target_tier = infer_brand_tier(target_prod) if target_prod else "CORE"
        allowed_tiers = ["CORE", "STUDIO", "SIGNATURE"] if target_tier in ("STUDIO", "SIGNATURE") else ["CORE"]
        pool, _ = self.catalog_repo.search_lg_products({"categories": [category], "brand_tiers": allowed_tiers}, limit=50)

        spec_candidates: list[dict[str, Any]] = []
        for cand in pool:
            c_sku = _clean_str(cand.get("sku")).upper()
            if (target_sku and c_sku == target_sku) or (official_candidate and c_sku == official_candidate["sku"].upper()):
                continue
            cand_width = cand.get("width_in")
            if target_width_in is not None:
                if cand_width is None or float(cand_width) > target_width_in + 0.01:
                    continue
            if fuel_type and _clean_str(cand.get("fuel_type")).lower() != fuel_type:
                continue
            if venting_type and _clean_str(cand.get("venting_type")).lower() != venting_type:
                continue
            if require_ada and not bool(cand.get("ada_compliant")):
                continue
            spec_candidates.append(
                _format_candidate(
                    cand,
                    match_tier="SPEC_MATCHED",
                    match_badge="Spec-Matched Alternative",
                )
            )

        spec_candidates.sort(
            key=lambda c: (
                abs(c["deltas"]["width_gap_in"]),
                c["deltas"]["price_delta_usd"] if c["deltas"]["price_delta_usd"] is not None else c["unit_msrp_usd"],
            )
        )
        cap = max(1, min(10, int(limit)))
        combined = ([official_candidate] if official_candidate else []) + spec_candidates
        return {
            "target_sku": target_sku or None,
            "target_status": (target_prod or {}).get("status"),
            "discontinued_at": (target_prod or {}).get("discontinued_at"),
            "official_successor_sku": official_successor_sku,
            "successor_fallback": successor_fallback,
            "constraints": {
                "category": category,
                "max_width_in": target_width_in,
                "fuel_type": fuel_type or None,
                "venting_type": venting_type or None,
                "ada_compliant": require_ada,
            },
            "candidates": combined[:cap],
        }
