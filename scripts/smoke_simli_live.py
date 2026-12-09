"""Secret-safe local smoke-test CLI for live Simli API & WebSocket verification.

Reads Simli credentials from UC3_SIMLI_CONFIG_PATH or ~/.secrets/simli-test.json.
Never prints API keys, request headers, session tokens, LiveKit tokens, or raw secret contents.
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

import aiohttp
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
        os.environ["UC3_SIMLI_CONFIG_PATH"] = str(resolved)
        return resolved
    env_path = os.environ.get("UC3_SIMLI_CONFIG_PATH")
    if env_path:
        return Path(env_path).expanduser()
    default_path = Path.home() / ".secrets" / "simli-test.json"
    os.environ["UC3_SIMLI_CONFIG_PATH"] = str(default_path)
    return default_path


def _build_ssl_context():
    if sys.platform == "win32" and not os.environ.get("SSL_CERT_FILE"):
        ctx = ssl.create_default_context()
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
        return ctx
    return True


def _resolve_targets(liam_calls_mod, character: str | None = None) -> list[str]:
    cfg = liam_calls_mod._load_simli_config()
    if character:
        if not cfg["slots"].get(character):
            raise RuntimeError(f"Character slot '{character}' is not configured.")
        return [character]
    targets = [char for char in ("liam", "sarah") if cfg["slots"].get(char)]
    if not targets:
        raise RuntimeError("No configured Simli character slot found.")
    return targets


async def _ws_livekit_handshake(session_token: str, ssl_ctx) -> dict:
    ws_url = f"wss://api.simli.ai/compose/webrtc/livekit?session_token={session_token}"
    ssl_arg = ssl_ctx if ssl_ctx is not True else None
    async with aiohttp.ClientSession() as session:
        async with session.ws_connect(ws_url, ssl=ssl_arg, timeout=15) as ws:
            deadline = time.monotonic() + 10.0
            livekit_host = None
            seen_events: list[str] = []
            while time.monotonic() < deadline:
                remaining = max(0.5, deadline - time.monotonic())
                msg = await asyncio.wait_for(ws.receive(), timeout=remaining)
                if msg.type == aiohttp.WSMsgType.TEXT:
                    raw_text = msg.data.strip()
                    first_token = raw_text.split(" ", 1)[0]
                    if raw_text.startswith("{"):
                        try:
                            payload = json.loads(raw_text)
                        except ValueError:
                            payload = None
                        if isinstance(payload, dict) and payload.get("livekit_url"):
                            livekit_host = urlsplit(str(payload["livekit_url"])).hostname
                            seen_events.append("connection_info")
                            break
                        if isinstance(payload, dict):
                            seen_events.append(str(payload.get("destination") or "json"))
                    else:
                        seen_events.append(first_token[:32])
                        if first_token.upper().startswith("ERROR") or first_token.upper() == "CLOSING":
                            raise RuntimeError(f"Simli WS returned {first_token}")
                elif msg.type in (aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                    raise RuntimeError(f"Simli WS closed before connection_info ({msg.type.name})")

            try:
                await ws.send_str("DONE")
            except Exception:
                pass
            await ws.close()

            if not livekit_host:
                raise TimeoutError(f"Timed out waiting for LiveKit connection_info (events={seen_events})")
            return {"livekitHost": livekit_host, "events": seen_events}


async def _cmd_smoke(liam_calls_mod, targets: list[str], token_only: bool, ssl_ctx) -> int:
    t0 = time.monotonic()
    all_ok = True
    for char in targets:
        req = liam_calls_mod.AvatarStartRequest(characters=[char])
        res = await liam_calls_mod.start_simli_sessions({"allowedEmails": []}, req)
        entry = res.body.get("sessions", {}).get(char)
        if not entry or not entry.get("sessionToken"):
            print(json.dumps({"character": char, "status": "token_missing"}, ensure_ascii=False))
            all_ok = False
            continue

        summary = {
            "character": char,
            "statusCode": res.status_code,
            "maxSessionLength": res.body.get("maxSessionLength"),
            "faceId": entry.get("faceId"),
            "tokenLen": len(entry["sessionToken"]),
        }
        if token_only:
            print("[token-only]", json.dumps(summary, ensure_ascii=False))
            continue

        ws_info = await _ws_livekit_handshake(entry["sessionToken"], ssl_ctx)
        summary["livekitHost"] = ws_info["livekitHost"]
        summary["wsEvents"] = ws_info["events"]
        print("[live-roundtrip]", json.dumps(summary, ensure_ascii=False))

    elapsed = round(time.monotonic() - t0, 2)
    print(f"[done] elapsed={elapsed}s")
    return 0 if all_ok else 1


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Secret-safe live Simli API & WebSocket smoke test for UC3 server/liam_calls.py"
    )
    parser.add_argument(
        "--config",
        help="Path to simli-test.json (overrides UC3_SIMLI_CONFIG_PATH; default: ~/.secrets/simli-test.json)",
    )
    parser.add_argument(
        "--character",
        choices=("liam", "sarah"),
        help="Target character slot (default: test all configured slots sequentially)",
    )
    parser.add_argument(
        "--token-only",
        action="store_true",
        help="Only test POST /compose/token issuance without opening WebSocket",
    )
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
        targets = _resolve_targets(liam_calls_mod, args.character)
        return asyncio.run(_cmd_smoke(liam_calls_mod, targets, args.token_only, verify_ctx))
    except liam_calls_mod.HTTPException as exc:
        print(f"HTTPException {exc.status_code}: {exc.detail}")
        return 1
    except Exception as exc:
        print(f"Smoke test failed: {type(exc).__name__}: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
