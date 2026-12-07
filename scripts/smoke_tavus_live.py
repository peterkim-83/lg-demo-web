"""Secret-safe local smoke-test CLI for live Tavus v2 API verification.

Reads Tavus credentials from UC3_TAVUS_CONFIG_PATH or ~/.secrets/tavus-test.json.
Never prints API keys, request headers, or raw secret file contents.
"""

import argparse
import asyncio
import importlib
import json
import logging
import os
import ssl
import sys
import time
import types
from pathlib import Path
from urllib.parse import urlsplit

import httpx


def _install_stubs():
    """Stub FastAPI, firebase_admin, and fetchdoc when running outside OCI."""
    if "fastapi" not in sys.modules:
        fastapi = types.ModuleType("fastapi")

        class HTTPException(Exception):
            def __init__(self, status_code, detail=None, headers=None):
                super().__init__(detail)
                self.status_code = status_code
                self.detail = detail
                self.headers = headers

        class APIRouter:
            def post(self, _path):
                return lambda fn: fn

        fastapi.APIRouter = APIRouter
        fastapi.Depends = lambda dep: dep
        fastapi.HTTPException = HTTPException

        responses = types.ModuleType("fastapi.responses")

        class JSONResponse:
            def __init__(self, content, status_code=200, headers=None):
                self.body = content
                self.status_code = status_code
                self.headers = headers or {}

        responses.JSONResponse = JSONResponse
        fastapi.responses = responses
        sys.modules["fastapi"] = fastapi
        sys.modules["fastapi.responses"] = responses

    if "firebase_admin" not in sys.modules:
        firebase_admin = types.ModuleType("firebase_admin")
        firebase_admin.get_app = lambda name=None: object()
        firebase_admin.initialize_app = lambda *args, **kwargs: object()
        auth_mod = types.ModuleType("firebase_admin.auth")
        auth_mod.InvalidIdTokenError = type("InvalidIdTokenError", (Exception,), {})
        auth_mod.RevokedIdTokenError = type("RevokedIdTokenError", (Exception,), {})
        auth_mod.UserDisabledError = type("UserDisabledError", (Exception,), {})
        auth_mod.verify_id_token = lambda *args, **kwargs: {}
        cred_mod = types.ModuleType("firebase_admin.credentials")
        cred_mod.Certificate = lambda path: path
        firebase_admin.auth = auth_mod
        firebase_admin.credentials = cred_mod
        sys.modules["firebase_admin"] = firebase_admin
        sys.modules["firebase_admin.auth"] = auth_mod
        sys.modules["firebase_admin.credentials"] = cred_mod

    if "fetchdoc.browser_admin_routes" not in sys.modules:
        fetchdoc = types.ModuleType("fetchdoc")
        routes = types.ModuleType("fetchdoc.browser_admin_routes")
        routes.extract_fetchdoc_browser_admin_bearer_token = lambda: "stub-token"
        fetchdoc.browser_admin_routes = routes
        sys.modules["fetchdoc"] = fetchdoc
        sys.modules["fetchdoc.browser_admin_routes"] = routes


def _resolve_config_path(explicit_config: str | None) -> Path:
    if explicit_config:
        resolved = Path(explicit_config).expanduser()
        os.environ["UC3_TAVUS_CONFIG_PATH"] = str(resolved)
        return resolved
    env_path = os.environ.get("UC3_TAVUS_CONFIG_PATH")
    if env_path:
        return Path(env_path).expanduser()
    default_path = Path.home() / ".secrets" / "tavus-test.json"
    os.environ["UC3_TAVUS_CONFIG_PATH"] = str(default_path)
    return default_path


def _build_ssl_context():
    if sys.platform == "win32" and not os.environ.get("SSL_CERT_FILE"):
        ctx = ssl.create_default_context()
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
        return ctx
    return True


def _pick_slot(liam_calls_mod, character: str | None = None) -> tuple[str, dict]:
    cfg = liam_calls_mod._load_tavus_config()
    if character:
        slot = cfg["slots"].get(character)
        if not slot:
            raise RuntimeError(f"Character slot '{character}' is not configured.")
        return character, slot
    for char in ("liam", "sarah"):
        slot = cfg["slots"].get(char)
        if slot:
            return char, slot
    raise RuntimeError("No configured character slot found.")


async def _cmd_list_replicas(liam_calls_mod, character: str | None = None) -> int:
    char, slot = _pick_slot(liam_calls_mod, character)
    async with httpx.AsyncClient(timeout=15, verify=_build_ssl_context()) as client:
        resp = await client.get(
            f"{liam_calls_mod._tavus_base}/replicas",
            headers={"x-api-key": slot["apiKey"]},
            params={"limit": 20},
        )
    if resp.status_code >= 400:
        print(f"[list-replicas] ({char}) HTTP {resp.status_code}: {resp.text[:200]}")
        return 1
    data = resp.json()
    items = data.get("data") if isinstance(data, dict) else data
    if not isinstance(items, list):
        items = []
    print(f"[list-replicas] ({char}) found {len(items)} replicas (showing up to 20):")
    for item in items[:20]:
        print(
            json.dumps(
                {
                    "replica_id": item.get("replica_id"),
                    "replica_name": item.get("replica_name"),
                    "status": item.get("status"),
                    "replica_type": item.get("replica_type"),
                },
                ensure_ascii=False,
            )
        )
    return 0


async def _cmd_create_echo_pal(liam_calls_mod, character: str | None = None) -> int:
    char, slot = _pick_slot(liam_calls_mod, character)
    payload = {
        "pal_name": "UC3 Echo Test",
        "default_face_id": slot["replicaId"],
        "pipeline_mode": "echo",
    }
    async with httpx.AsyncClient(timeout=15, verify=_build_ssl_context()) as client:
        resp = await client.post(
            f"{liam_calls_mod._tavus_base}/pals",
            headers={"x-api-key": slot["apiKey"], "Content-Type": "application/json"},
            json=payload,
        )
    if resp.status_code >= 400:
        print(f"[create-echo-pal] ({char}) HTTP {resp.status_code}: {resp.text[:200]}")
        return 1
    data = resp.json()
    print(
        json.dumps(
            {
                "character": char,
                "pal_id": data.get("pal_id") or data.get("persona_id"),
                "pipeline_mode": "echo",
            },
            ensure_ascii=False,
        )
    )
    return 0


async def _cmd_live_roundtrip(liam_calls_mod) -> int:
    t0 = time.monotonic()
    res = await liam_calls_mod.start_tavus_sessions({"allowedEmails": []})
    body = res.body
    issued = []
    sanitized_sessions = {}
    for char in ("liam", "sarah"):
        entry = body.get("sessions", {}).get(char)
        if entry:
            host = urlsplit(entry["conversationUrl"]).hostname
            sanitized_sessions[char] = {
                "conversationId": entry["conversationId"],
                "host": host,
            }
            issued.append({"character": char, "conversationId": entry["conversationId"]})
        else:
            sanitized_sessions[char] = None

    print(
        "[start]",
        json.dumps(
            {
                "statusCode": res.status_code,
                "maxCallDuration": body.get("maxCallDuration"),
                "sessions": sanitized_sessions,
                "errors": body.get("errors", {}),
            },
            ensure_ascii=False,
        ),
    )

    if not issued:
        print("[roundtrip] No sessions issued; failing.")
        return 1

    end_req = liam_calls_mod.TavusEndRequest(sessions=issued)
    end1_body = None
    end2_body = None
    try:
        end1 = await liam_calls_mod.end_tavus_sessions(end_req, {"allowedEmails": []})
        end1_body = end1.body
        print("[end-1]", json.dumps(end1_body, ensure_ascii=False))

        end2 = await liam_calls_mod.end_tavus_sessions(end_req, {"allowedEmails": []})
        end2_body = end2.body
        print("[end-2-idempotent]", json.dumps(end2_body, ensure_ascii=False))
    finally:
        if end1_body is None:
            try:
                cleanup = await liam_calls_mod.end_tavus_sessions(end_req, {"allowedEmails": []})
                print("[finally-cleanup]", json.dumps(cleanup.body, ensure_ascii=False))
            except Exception as exc:
                print(f"[finally-cleanup] error: {type(exc).__name__}")

    elapsed = round(time.monotonic() - t0, 2)
    all_end1_ok = all(r.get("status") != "failed" for r in (end1_body or {}).get("results", []))
    all_end2_ok = all(r.get("status") != "failed" for r in (end2_body or {}).get("results", []))
    print(f"[done] elapsed={elapsed}s")
    return 0 if (all_end1_ok and all_end2_ok) else 1


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Secret-safe live Tavus v2 smoke test for UC3 server/liam_calls.py"
    )
    parser.add_argument(
        "--config",
        help="Path to tavus-test.json (overrides UC3_TAVUS_CONFIG_PATH; default: ~/.secrets/tavus-test.json)",
    )
    parser.add_argument(
        "--character",
        choices=("liam", "sarah"),
        help="Target character slot for --list-replicas or --create-echo-pal",
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--live-roundtrip", action="store_true", help="Run start -> end -> idempotent end-2 (default)")
    group.add_argument("--list-replicas", action="store_true", help="List available Tavus replicas for the configured key")
    group.add_argument("--create-echo-pal", action="store_true", help="Create 1-time Echo PAL (pipeline_mode=echo)")
    args = parser.parse_args()

    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")
    cfg_path = _resolve_config_path(args.config)
    if not cfg_path.is_file():
        print(f"Config file not found: {cfg_path}")
        return 2

    _install_stubs()
    repo_root = Path(__file__).resolve().parents[1]
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))
    liam_calls_mod = importlib.import_module("server.liam_calls")
    verify_ctx = _build_ssl_context()
    if verify_ctx is not True:
        real_async_client = httpx.AsyncClient

        def _client_with_os_trust(*c_args, **c_kwargs):
            c_kwargs.setdefault("verify", verify_ctx)
            return real_async_client(*c_args, **c_kwargs)

        liam_calls_mod.httpx.AsyncClient = _client_with_os_trust

    try:
        if args.list_replicas:
            return asyncio.run(_cmd_list_replicas(liam_calls_mod, args.character))
        if args.create_echo_pal:
            return asyncio.run(_cmd_create_echo_pal(liam_calls_mod, args.character))
        return asyncio.run(_cmd_live_roundtrip(liam_calls_mod))
    except liam_calls_mod.HTTPException as exc:
        print(f"HTTPException {exc.status_code}: {exc.detail}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
