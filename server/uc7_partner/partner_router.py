"""FastAPI /uc7/partner/* router with strict AuthN/AuthZ separation and BSR simulator guardrails."""

from __future__ import annotations

from typing import Any, Callable

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse

try:
    from .collab_service import PartnerCollabService, PartnerServiceError
    from .partner_db import resolve_partner_account, seed_demo_data
    from .pricing_provider import ReferenceBandPricingProvider, build_mandatory_accessories
except ImportError:
    from collab_service import PartnerCollabService, PartnerServiceError
    from partner_db import resolve_partner_account, seed_demo_data
    from pricing_provider import ReferenceBandPricingProvider, build_mandatory_accessories


_NO_STORE_HEADERS = {"Cache-Control": "no-cache, no-store"}
partner_router = APIRouter()


def _a2ui_module() -> Any:
    import sys

    for mod_name in ("server.uc7_a2ui", "uc7.uc7_a2ui", "uc7_a2ui"):
        if mod_name in sys.modules:
            return sys.modules[mod_name]
    if __package__ and "." in __package__:
        parent_pkg = __package__.rsplit(".", 1)[0]
        try:
            return __import__(f"{parent_pkg}.uc7_a2ui", fromlist=["load_uc7_config", "verify_uc7_caller", "CatalogRepository"])
        except ImportError:
            pass
    for mod_name in ("server.uc7_a2ui", "uc7.uc7_a2ui", "uc7_a2ui"):
        try:
            return __import__(mod_name, fromlist=["load_uc7_config", "verify_uc7_caller", "CatalogRepository"])
        except ImportError:
            continue
    raise RuntimeError("Unable to import uc7_a2ui module")


def _route(method: str, path: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Register route on real FastAPI APIRouter or lightweight test stub safely."""
    fn = getattr(partner_router, method, None)
    if callable(fn):
        return fn(path)
    return lambda handler: handler


def _clean_str(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _get_query_param(request: Any, name: str) -> str:
    qp = getattr(request, "query_params", None)
    if qp is not None and hasattr(qp, "get"):
        return _clean_str(qp.get(name))
    return ""


def _get_persona_param(request: Any) -> str:
    return _get_query_param(request, "persona") or _clean_str(
        (getattr(request, "headers", None) or {}).get("X-UC7-Demo-Persona")
    )


def verify_partner_caller(request: Request) -> dict[str, Any]:
    """Authorize Firebase Bearer or X-UC7-Service-Key while blocking uc7sf.* stream tokens."""
    a2ui = _a2ui_module()
    caller = a2ui.verify_uc7_caller(request)
    if caller.get("auth_type") == "salesforce_stream_token":
        raise HTTPException(403, "Stream token scope is restricted to turn streaming", headers=_NO_STORE_HEADERS)
    return caller


def _is_bsr_or_demo_admin(caller: dict[str, Any], cfg: dict[str, Any]) -> bool:
    if caller.get("auth_type") == "salesforce_service_key":
        return True
    if not bool(cfg.get("enableDemoBsrSimulator")):
        return False
    email = _clean_str(caller.get("email")).lower()
    admin_emails = [str(e).strip().lower() for e in (cfg.get("demoAdminEmails") or []) if str(e).strip()]
    return bool(email and email in admin_emails)


def _require_bsr_or_demo_admin(caller: dict[str, Any], cfg: dict[str, Any]) -> None:
    if not _is_bsr_or_demo_admin(caller, cfg):
        raise HTTPException(
            403,
            "BSR service authorization required (X-UC7-Service-Key or allowlisted demo admin)",
            headers=_NO_STORE_HEADERS,
        )


def _build_context(
    caller: dict[str, Any],
    persona_key: str = "",
) -> tuple[dict[str, Any], Any, PartnerCollabService, dict[str, Any], bool, list[dict[str, Any]]]:
    a2ui = _a2ui_module()
    cfg = a2ui.load_uc7_config()
    repo = a2ui.CatalogRepository(cfg["sqlitePath"])
    pricing_provider = ReferenceBandPricingProvider()
    partner_db_path = cfg["partnerSqlitePath"]
    partner_account, allow_switch, available_personas = resolve_partner_account(
        partner_db_path,
        repo,
        pricing_provider,
        build_mandatory_accessories,
        caller,
        cfg,
        demo_persona_key=persona_key,
    )
    service = PartnerCollabService(partner_db_path, repo, pricing_provider=pricing_provider)
    return cfg, repo, service, partner_account, allow_switch, available_personas


def _actor_id(caller: dict[str, Any]) -> str:
    return _clean_str(caller.get("email") or caller.get("uid") or caller.get("caller") or "partner")


def _wrap_service_call(fn: Callable[[], Any], status_code: int = 200) -> JSONResponse:
    try:
        data = fn()
        return JSONResponse(data, status_code=status_code, headers=_NO_STORE_HEADERS)
    except PartnerServiceError as exc:
        raise HTTPException(exc.status_code, exc.detail, headers=_NO_STORE_HEADERS) from exc


@_route("get", "/uc7/partner/me")
async def partner_me(request: Request, _caller: dict[str, Any] = Depends(verify_partner_caller)):
    persona = _get_persona_param(request)
    cfg, _, service, account, allow_switch, available_personas = _build_context(_caller, persona)
    projects = service.list_projects(account)
    requests_list = service.list_requests(account)
    return JSONResponse(
        {
            "portalRole": "bsr" if _caller.get("auth_type") == "salesforce_service_key" else "buyer",
            "partnerAccount": account,
            "demoPersonaSwitchAllowed": allow_switch,
            "availablePersonas": available_personas,
            "demoBsrSimulatorEnabled": _is_bsr_or_demo_admin(_caller, cfg),
            "counts": {
                "projects": len(projects),
                "openRequests": sum(1 for r in requests_list if r.get("status") in ("OPEN", "IN_REVIEW")),
                "confirmedRequests": sum(1 for r in requests_list if r.get("status") == "CONFIRMED"),
            },
        },
        status_code=200,
        headers=_NO_STORE_HEADERS,
    )


@_route("post", "/uc7/partner/demo/reset")
async def partner_demo_reset(request: Request, _caller: dict[str, Any] = Depends(verify_partner_caller)):
    a2ui = _a2ui_module()
    cfg = a2ui.load_uc7_config()
    if _caller.get("auth_type") != "salesforce_service_key":
        email = _clean_str(_caller.get("email")).lower()
        allowed = [str(e).strip().lower() for e in (cfg.get("demoPartnerEmails") or []) if str(e).strip()]
        if not (email and email in allowed):
            raise HTTPException(403, "Demo reset is restricted to allowlisted demo accounts", headers=_NO_STORE_HEADERS)
    repo = a2ui.CatalogRepository(cfg["sqlitePath"])
    summary = seed_demo_data(
        cfg["partnerSqlitePath"],
        repo,
        ReferenceBandPricingProvider(),
        build_mandatory_accessories,
        force_reset=True,
    )
    return JSONResponse({"reset": True, **summary}, status_code=200, headers=_NO_STORE_HEADERS)


@_route("get", "/uc7/partner/projects")
async def partner_list_projects(request: Request, _caller: dict[str, Any] = Depends(verify_partner_caller)):
    persona = _get_persona_param(request)
    _, _, service, account, _, _ = _build_context(_caller, persona)
    is_bsr = _caller.get("auth_type") == "salesforce_service_key"
    return _wrap_service_call(lambda: {"projects": service.list_projects(account, is_bsr_caller=is_bsr)})


@_route("post", "/uc7/partner/projects")
async def partner_create_project(
    body: dict[str, Any],
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    persona = _get_persona_param(request)
    _, _, service, account, _, _ = _build_context(_caller, persona)
    return _wrap_service_call(
        lambda: service.create_or_promote_project(account, body or {}, _actor_id(_caller), is_promote=False),
        status_code=201,
    )


@_route("post", "/uc7/partner/projects/promote")
async def partner_promote_project(
    body: dict[str, Any],
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    persona = _get_persona_param(request)
    _, _, service, account, _, _ = _build_context(_caller, persona)
    return _wrap_service_call(
        lambda: service.create_or_promote_project(account, body or {}, _actor_id(_caller), is_promote=True),
        status_code=201,
    )


@_route("get", "/uc7/partner/projects/{project_id}")
async def partner_get_project(
    project_id: str,
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    persona = _get_persona_param(request)
    _, _, service, account, _, _ = _build_context(_caller, persona)
    is_bsr = _caller.get("auth_type") == "salesforce_service_key"
    return _wrap_service_call(lambda: service.get_project_detail(account, project_id, is_bsr_caller=is_bsr))


@_route("patch", "/uc7/partner/projects/{project_id}")
async def partner_update_project(
    project_id: str,
    body: dict[str, Any],
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    persona = _get_persona_param(request)
    _, _, service, account, _, _ = _build_context(_caller, persona)
    return _wrap_service_call(lambda: service.update_project(account, project_id, body or {}, _actor_id(_caller)))


@_route("post", "/uc7/partner/projects/{project_id}/revisions")
async def partner_create_revision(
    project_id: str,
    body: dict[str, Any],
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    persona = _get_persona_param(request)
    _, _, service, account, _, _ = _build_context(_caller, persona)
    return _wrap_service_call(
        lambda: service.create_revision(account, project_id, body or {}, _actor_id(_caller)),
        status_code=201,
    )


@_route("get", "/uc7/partner/projects/{project_id}/submittal-audit")
async def partner_submittal_audit(
    project_id: str,
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    persona = _get_persona_param(request)
    _, _, service, account, _, _ = _build_context(_caller, persona)
    is_bsr = _caller.get("auth_type") == "salesforce_service_key"
    return _wrap_service_call(lambda: service.get_submittal_audit(account, project_id, is_bsr_caller=is_bsr))


@_route("get", "/uc7/partner/requests")
async def partner_list_requests(request: Request, _caller: dict[str, Any] = Depends(verify_partner_caller)):
    persona = _get_persona_param(request)
    sync_scope = _get_query_param(request, "sync_scope") or None
    project_id = _get_query_param(request, "project_id") or None
    cfg, _, service, account, _, _ = _build_context(_caller, persona)
    is_bsr = _is_bsr_or_demo_admin(_caller, cfg)
    return _wrap_service_call(
        lambda: {"requests": service.list_requests(account, is_bsr_caller=is_bsr, sync_scope=sync_scope, project_id=project_id)}
    )


@_route("post", "/uc7/partner/requests")
async def partner_create_request(
    body: dict[str, Any],
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    persona = _get_persona_param(request)
    _, _, service, account, _, _ = _build_context(_caller, persona)
    return _wrap_service_call(
        lambda: service.create_collab_request(account, body or {}, _actor_id(_caller)),
        status_code=201,
    )


@_route("post", "/uc7/partner/requests/{request_id}/confirm")
async def partner_confirm_request(
    request_id: str,
    body: dict[str, Any],
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    cfg, _, service, _, _, _ = _build_context(_caller)
    _require_bsr_or_demo_admin(_caller, cfg)
    return _wrap_service_call(lambda: service.confirm_collab_request(request_id, body or {}, _actor_id(_caller)))


@_route("post", "/uc7/partner/requests/{request_id}/link-sf")
async def partner_link_sf(
    request_id: str,
    body: dict[str, Any],
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    cfg, _, service, _, _, _ = _build_context(_caller)
    if _caller.get("auth_type") != "salesforce_service_key":
        raise HTTPException(403, "X-UC7-Service-Key is required for Salesforce ID linking", headers=_NO_STORE_HEADERS)
    return _wrap_service_call(lambda: service.link_salesforce_ids(request_id, body or {}, _actor_id(_caller)))


@_route("post", "/uc7/partner/eol-substitutes")
async def partner_eol_substitutes(
    body: dict[str, Any],
    request: Request,
    _caller: dict[str, Any] = Depends(verify_partner_caller),
):
    _, _, service, _, _, _ = _build_context(_caller)
    return _wrap_service_call(lambda: service.find_eol_substitutes(body or {}))
