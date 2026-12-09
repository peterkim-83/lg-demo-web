"""Secret-safe local smoke-test CLI for live talking-avatar.dev verification.

Reads Talking Avatar credentials from UC3_TALKING_AVATAR_CONFIG_PATH or
~/.secrets/talking-avatar-test.json. Never prints API keys, tickets, SDP, or secrets.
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
from urllib.parse import parse_qs, urlsplit

import aiohttp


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
        os.environ["UC3_TALKING_AVATAR_CONFIG_PATH"] = str(resolved)
        return resolved
    env_path = os.environ.get("UC3_TALKING_AVATAR_CONFIG_PATH")
    if env_path:
        return Path(env_path).expanduser()
    default_path = Path.home() / ".secrets" / "talking-avatar-test.json"
    os.environ["UC3_TALKING_AVATAR_CONFIG_PATH"] = str(default_path)
    return default_path


def _build_ssl_context():
    if sys.platform == "win32" and not os.environ.get("SSL_CERT_FILE"):
        ctx = ssl.create_default_context()
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
        return ctx
    return True


def _resolve_targets(liam_calls_mod, character: str | None = None) -> list[str]:
    cfg = liam_calls_mod._load_talking_avatar_config()
    if character:
        if not cfg["slots"].get(character):
            raise RuntimeError(f"Character slot '{character}' is not configured.")
        return [character]
    targets = [char for char in ("liam", "sarah") if cfg["slots"].get(char)]
    if not targets:
        raise RuntimeError("No configured Talking Avatar character slot found.")
    return targets


async def _ws_live_offer_handshake(ws_url: str, api_key: str, avatar_id: str, sample_rate: int, ssl_ctx) -> dict:
    ssl_arg = ssl_ctx if ssl_ctx is not True else None
    async with aiohttp.ClientSession() as session:
        async with session.ws_connect(ws_url, max_msg_size=2**20, ssl=ssl_arg, timeout=20) as ws:
            await ws.send_str(
                json.dumps(
                    {
                        "type": "start",
                        "apiKey": api_key,
                        "avatar": avatar_id,
                        "output": "direct",
                        "sampleRate": sample_rate,
                    }
                )
            )
            ready_msg = None
            view_offer_msg = None
            deadline = time.monotonic() + 20.0
            while time.monotonic() < deadline:
                remaining = max(0.5, deadline - time.monotonic())
                msg = await asyncio.wait_for(ws.receive(), timeout=remaining)
                if msg.type == aiohttp.WSMsgType.TEXT:
                    data = json.loads(msg.data)
                    msg_type = data.get("type")
                    if msg_type == "error":
                        raise RuntimeError(f"Upstream error: {data.get('message')}")
                    if msg_type == "ready":
                        ready_msg = data
                        await ws.send_str(json.dumps({"type": "view", "id": "r1"}))
                    elif msg_type == "view_offer" and data.get("id") == "r1":
                        view_offer_msg = data
                        break
                elif msg.type in (aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                    raise RuntimeError(f"WS closed before view_offer ({msg.type.name})")

            await ws.close(code=1000)
            if not ready_msg or not view_offer_msg:
                raise TimeoutError("Timed out waiting for ready/view_offer")
            sdp = str(view_offer_msg.get("sdp") or "")
            view_id = str(view_offer_msg.get("viewId") or "")
            if not view_id or not sdp:
                raise RuntimeError("Invalid view_offer payload")
            return {
                "width": ready_msg.get("width"),
                "height": ready_msg.get("height"),
                "audio": ready_msg.get("audio"),
                "viewIdPresent": True,
                "sdpLen": len(sdp),
            }


async def _cmd_smoke(liam_calls_mod, targets: list[str], ticket_only: bool, ssl_ctx) -> int:
    t0 = time.monotonic()
    cfg = liam_calls_mod._load_talking_avatar_config()
    for char in targets:
        req = liam_calls_mod.AvatarStartRequest(characters=[char])
        res = await liam_calls_mod.start_talking_avatar_sessions({"allowedEmails": []}, req)
        entry = res.body.get("sessions", {}).get(char)
        if not entry or not entry.get("wsUrl"):
            raise RuntimeError(f"Missing session wsUrl for {char}")

        parsed = urlsplit(entry["wsUrl"])
        ticket = parse_qs(parsed.query).get("ticket", [""])[0]
        verified = liam_calls_mod._verify_talking_avatar_ticket(ticket, char, cfg["signingKey"])
        if not verified:
            raise RuntimeError(f"Stateless ticket verification failed for {char}")

        summary = {
            "character": char,
            "statusCode": res.status_code,
            "avatarId": entry.get("avatarId"),
            "sampleRate": entry.get("sampleRate"),
            "maxSessionLength": res.body.get("maxSessionLength"),
            "ticketVerified": True,
        }
        if ticket_only:
            print("[ticket-only]", json.dumps(summary, ensure_ascii=False))
            continue

        slot = cfg["slots"][char]
        ws_info = await _ws_live_offer_handshake(
            liam_calls_mod._talking_avatar_ws_url,
            slot["apiKey"],
            slot["avatarId"],
            cfg["sampleRate"],
            ssl_ctx,
        )
        summary.update(ws_info)
        print("[live-roundtrip]", json.dumps(summary, ensure_ascii=False))

    elapsed = round(time.monotonic() - t0, 2)
    print(f"[done] elapsed={elapsed}s")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Secret-safe live talking-avatar.dev smoke test for UC3 server/liam_calls.py"
    )
    parser.add_argument(
        "--config",
        help="Path to talking-avatar-test.json (overrides UC3_TALKING_AVATAR_CONFIG_PATH; default: ~/.secrets/talking-avatar-test.json)",
    )
    parser.add_argument(
        "--character",
        choices=("liam", "sarah"),
        help="Target character slot (default: test all configured slots sequentially)",
    )
    parser.add_argument(
        "--ticket-only",
        action="store_true",
        help="Only test stateless HMAC ticket minting & verification without opening upstream WebSocket",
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

    try:
        targets = _resolve_targets(liam_calls_mod, args.character)
        return asyncio.run(_cmd_smoke(liam_calls_mod, targets, args.ticket_only, verify_ctx))
    except liam_calls_mod.HTTPException as exc:
        print(f"HTTPException {exc.status_code}: {exc.detail}")
        return 1
    except Exception as exc:
        print(f"Smoke test failed: {type(exc).__name__}: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
