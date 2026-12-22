"""UC3 router for the demo FastAPI service."""

import asyncio
import base64
import hashlib
import hmac
import json
import logging
import os
import ssl
import sys
import threading
import time
from pathlib import Path
from typing import Literal
from urllib.parse import quote, urlsplit
from uuid import UUID

import firebase_admin
import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
try:
    from fastapi import WebSocket, WebSocketDisconnect
except ImportError:  # minimal test stubs omit WebSocket
    WebSocket = object  # type: ignore[assignment]
    WebSocketDisconnect = Exception  # type: ignore[assignment]
from firebase_admin import auth, credentials
from pydantic import BaseModel, ConfigDict, Field

from fetchdoc.browser_admin_routes import extract_fetchdoc_browser_admin_bearer_token


logger = logging.getLogger(__name__)
router = APIRouter()
_lock = threading.Lock()
_secret = Path("/run/secrets/uc3/liam.json")
_default_tavus_secret = "/run/secrets/uc3/tavus.json"
_default_simli_secret = "/run/secrets/uc3/simli.json"
_default_talking_avatar_secret = "/run/secrets/uc3/talking-avatar.json"
_project = "peter-demo-3a387"
_webhook = os.getenv("UC3_LIAM_N8N_WEBHOOK_URL", "http://n8n:5678/webhook/lg-au-lead-webrtc")
_tavus_base = "https://tavusapi.com/v2"
_simli_base = "https://api.simli.ai"
_talking_avatar_ws_url = "wss://api.talking-avatar.dev"
_default_talking_avatar_public_ws_base = "wss://api.petersstack.com"
_talking_avatar_allowed_sample_rates = (8000, 12000, 16000, 24000, 48000)
_talking_avatar_allowed_client_types = frozenset({"view", "view_answer", "clear"})
_headers = {"Cache-Control": "no-store"}
_characters = ("liam", "sarah")
_ended_error_markers = ("end", "active", "found", "exist", "closed", "invalid")


class Lead(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid", strict=True)
    enquiry: str = Field(min_length=1, max_length=8000)
    leadSource: str | None = Field(default=None, max_length=256)
    customerName: str | None = Field(default=None, max_length=160)
    advisorNotes: str | None = Field(default=None, max_length=4000)


class TavusEndSessionItem(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    character: Literal["liam", "sarah"]
    conversationId: str = Field(min_length=1, max_length=128)


class TavusEndRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sessions: list[TavusEndSessionItem] = Field(default_factory=list, max_length=8)


class AvatarStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    characters: list[Literal["liam", "sarah"]] | None = Field(default=None, max_length=2)


def _resolve_target_characters(body: AvatarStartRequest | None) -> tuple[str, ...]:
    if body is None or not body.characters:
        return _characters
    resolved: list[str] = []
    for character in body.characters:
        if character not in resolved:
            resolved.append(character)
    return tuple(resolved)


def firebase_app():
    with _lock:
        try:
            return firebase_admin.get_app("uc3-liam")
        except ValueError:
            certificate = credentials.Certificate("/run/secrets/fetchdoc/firebase-admin.json")
            return firebase_admin.initialize_app(certificate, {"projectId": _project}, "uc3-liam")


def verify_uc3_liam_user(token: str = Depends(extract_fetchdoc_browser_admin_bearer_token)) -> dict:
    try:
        claims = auth.verify_id_token(token, app=firebase_app(), check_revoked=True)
    except (auth.InvalidIdTokenError, auth.RevokedIdTokenError, auth.UserDisabledError, ValueError):
        raise HTTPException(401, "Invalid sign-in", headers=_headers) from None
    try:
        config = json.loads(_secret.read_text())
        allowed = {email.casefold() for email in config["allowedEmails"]}
        _ = config["callKey"]
    except (OSError, ValueError, KeyError):
        raise HTTPException(503, "Pilot unavailable", headers=_headers) from None
    email = str(claims.get("email", "")).casefold()
    if claims.get("uc3_liam") is not True and not (claims.get("email_verified") is True and email in allowed):
        raise HTTPException(403, "Pilot access required", headers=_headers)
    return config


def call_key(config: dict = Depends(verify_uc3_liam_user)) -> str:
    return config["callKey"]


def _parse_int_option(raw: object, default: int, minimum: int, maximum: int | None = None) -> int:
    if raw is None:
        return default
    if isinstance(raw, bool) or not isinstance(raw, int) or raw < minimum:
        raise ValueError("invalid integer option")
    return min(raw, maximum) if maximum is not None else raw


def _parse_character_slot(raw: object) -> dict | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("invalid slot")
    if not raw:
        return None
    api_key = str(raw.get("apiKey") or "").strip()
    replica_id = str(raw.get("replicaId") or "").strip()
    if not api_key or not replica_id:
        return None
    persona_id = str(raw.get("personaId") or "").strip() or "pipecat0"
    return {"apiKey": api_key, "replicaId": replica_id, "personaId": persona_id}


def _load_tavus_config() -> dict:
    config_path = Path(os.environ.get("UC3_TAVUS_CONFIG_PATH") or _default_tavus_secret)
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("config must be a JSON object")
        max_call_duration = _parse_int_option(raw.get("maxCallDuration"), 300, 1, 3600)
        if raw.get("maxCallDuration") is not None and max_call_duration < 30:
            max_call_duration = 30
        participant_left_timeout = _parse_int_option(raw.get("participantLeftTimeout"), 5, 0)
        participant_absent_timeout = _parse_int_option(raw.get("participantAbsentTimeout"), 30, 5)
        slots = {character: _parse_character_slot(raw.get(character)) for character in _characters}
        if not any(slots.values()):
            raise ValueError("no tavus characters configured")
    except (OSError, ValueError, TypeError):
        raise HTTPException(503, "Tavus avatar unavailable", headers=_headers) from None
    return {
        "maxCallDuration": max_call_duration,
        "participantLeftTimeout": participant_left_timeout,
        "participantAbsentTimeout": participant_absent_timeout,
        "slots": slots,
    }


def _parse_simli_character_slot(
    raw: object,
    fallback_api_key: str = "",
    default_handle_silence: bool = True,
) -> dict | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("invalid simli slot")
    if not raw:
        return None
    api_key = str(raw.get("apiKey") or fallback_api_key or "").strip()
    face_id = str(raw.get("faceId") or "").strip()
    if not api_key or not face_id:
        return None
    raw_handle_silence = raw.get("handleSilence")
    handle_silence = (
        default_handle_silence
        if raw_handle_silence is None
        else bool(raw_handle_silence)
    )
    return {"apiKey": api_key, "faceId": face_id, "handleSilence": handle_silence}


def _load_simli_config() -> dict:
    config_path = Path(os.environ.get("UC3_SIMLI_CONFIG_PATH") or _default_simli_secret)
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("config must be a JSON object")
        max_session_length = _parse_int_option(raw.get("maxSessionLength"), 300, 1, 3600)
        if raw.get("maxSessionLength") is not None and max_session_length < 30:
            max_session_length = 30
        max_idle_time = _parse_int_option(raw.get("maxIdleTime"), 300, 10, 3600)
        raw_handle_silence = raw.get("handleSilence")
        default_handle_silence = True if raw_handle_silence is None else bool(raw_handle_silence)
        shared_api_key = str(raw.get("apiKey") or "").strip()
        slots = {
            character: _parse_simli_character_slot(
                raw.get(character),
                fallback_api_key=shared_api_key,
                default_handle_silence=default_handle_silence,
            )
            for character in _characters
        }
        if not any(slots.values()):
            raise ValueError("no simli characters configured")
    except (OSError, ValueError, TypeError):
        raise HTTPException(503, "Simli avatar unavailable", headers=_headers) from None
    return {
        "maxSessionLength": max_session_length,
        "maxIdleTime": max_idle_time,
        "slots": slots,
    }


async def _start_simli_character_session(
    client: httpx.AsyncClient, slot: dict, cfg: dict
) -> dict:
    payload = {
        "faceId": slot["faceId"],
        "handleSilence": slot["handleSilence"],
        "maxSessionLength": cfg["maxSessionLength"],
        "maxIdleTime": cfg["maxIdleTime"],
    }
    response = await client.post(
        f"{_simli_base}/compose/token",
        headers={"x-simli-api-key": slot["apiKey"], "Content-Type": "application/json"},
        json=payload,
    )
    response.raise_for_status()
    data = response.json()
    session_token = str(data.get("session_token") or "").strip()
    if not session_token:
        raise ValueError("invalid simli token response")
    return {"sessionToken": session_token, "faceId": slot["faceId"]}


def _parse_talking_avatar_slot(raw: object, fallback_api_key: str = "") -> dict | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError("invalid talking-avatar slot")
    if not raw:
        return None
    api_key = str(raw.get("apiKey") or fallback_api_key or "").strip()
    avatar_id = str(raw.get("avatarId") or raw.get("avatar") or "").strip()
    if not api_key or not avatar_id:
        return None
    return {"apiKey": api_key, "avatarId": avatar_id}


def _load_talking_avatar_config() -> dict:
    config_path = Path(
        os.environ.get("UC3_TALKING_AVATAR_CONFIG_PATH")
        or _default_talking_avatar_secret
    )
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("config must be a JSON object")
        max_session_length = _parse_int_option(raw.get("maxSessionLength"), 300, 1, 3600)
        if raw.get("maxSessionLength") is not None and max_session_length < 30:
            max_session_length = 30
        sample_rate = _parse_int_option(raw.get("sampleRate"), 24000, 8000, 48000)
        if sample_rate not in _talking_avatar_allowed_sample_rates:
            raise ValueError("unsupported talking-avatar sampleRate")
        shared_api_key = str(raw.get("apiKey") or "").strip()
        slots = {
            character: _parse_talking_avatar_slot(
                raw.get(character),
                fallback_api_key=shared_api_key,
            )
            for character in _characters
        }
        if not any(slots.values()):
            raise ValueError("no talking-avatar characters configured")
        public_ws_base = (
            str(
                raw.get("publicWsBase")
                or os.environ.get("UC3_TALKING_AVATAR_PUBLIC_WS_BASE")
                or _default_talking_avatar_public_ws_base
            )
            .strip()
            .rstrip("/")
        )
        ws_parts = urlsplit(public_ws_base)
        if ws_parts.scheme not in ("ws", "wss") or not ws_parts.hostname:
            raise ValueError("invalid publicWsBase")
        explicit_secret = str(raw.get("ticketSecret") or "").strip()
        seed_parts = [explicit_secret] if explicit_secret else [
            f"{char}:{slots[char]['apiKey']}"
            for char in _characters
            if slots[char]
        ]
        signing_key = hashlib.sha256(
            ("uc3-talking-avatar-v1|" + "|".join(seed_parts)).encode("utf-8")
        ).digest()
    except (OSError, ValueError, TypeError):
        raise HTTPException(503, "Talking Avatar unavailable", headers=_headers) from None
    return {
        "maxSessionLength": max_session_length,
        "sampleRate": sample_rate,
        "publicWsBase": public_ws_base,
        "signingKey": signing_key,
        "slots": slots,
    }


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64u_decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + padding)


def _mint_talking_avatar_ticket(
    character: str,
    avatar_id: str,
    max_session_length: int,
    signing_key: bytes,
    ttl_seconds: int = 60,
) -> str:
    payload = {
        "c": character,
        "a": avatar_id,
        "m": max_session_length,
        "exp": int(time.time()) + ttl_seconds,
    }
    body_b64 = _b64u_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(signing_key, body_b64.encode("ascii"), hashlib.sha256).digest()
    return f"{body_b64}.{_b64u_encode(sig)}"


def _verify_talking_avatar_ticket(
    ticket: str,
    expected_character: str,
    signing_key: bytes,
) -> dict | None:
    if not ticket or "." not in ticket:
        return None
    body_b64, sig_b64 = ticket.split(".", 1)
    if not body_b64 or not sig_b64:
        return None
    expected_sig = hmac.new(signing_key, body_b64.encode("ascii"), hashlib.sha256).digest()
    try:
        actual_sig = _b64u_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, actual_sig):
            return None
        payload = json.loads(_b64u_decode(body_b64).decode("utf-8"))
    except (ValueError, TypeError, UnicodeDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    if payload.get("c") != expected_character:
        return None
    exp = payload.get("exp")
    if not isinstance(exp, int) or exp < int(time.time()):
        return None
    return payload


async def _start_character_session(
    client: httpx.AsyncClient, character: str, slot: dict, cfg: dict
) -> dict:
    payload = {
        "replica_id": slot["replicaId"],
        "persona_id": slot["personaId"],
        "conversation_name": f"UC3 {character.title()} Echo",
        "properties": {
            "max_call_duration": cfg["maxCallDuration"],
            "participant_left_timeout": cfg["participantLeftTimeout"],
            "participant_absent_timeout": cfg["participantAbsentTimeout"],
        },
    }
    response = await client.post(
        f"{_tavus_base}/conversations",
        headers={"x-api-key": slot["apiKey"], "Content-Type": "application/json"},
        json=payload,
    )
    response.raise_for_status()
    data = response.json()
    conversation_id = str(data["conversation_id"]).strip()
    conversation_url = str(data["conversation_url"]).strip()
    url = urlsplit(conversation_url)
    if not conversation_id or url.scheme != "https" or not url.hostname:
        raise ValueError("invalid tavus conversation response")
    return {"conversationId": conversation_id, "conversationUrl": conversation_url}


async def _end_character_session(
    client: httpx.AsyncClient, character: str, conversation_id: str, slot: dict | None
) -> dict:
    if slot is None:
        return {"character": character, "conversationId": conversation_id, "status": "skipped"}
    try:
        response = await client.post(
            f"{_tavus_base}/conversations/{quote(conversation_id, safe='')}/end",
            headers={"x-api-key": slot["apiKey"]},
        )
        if response.status_code in (200, 204):
            return {"character": character, "conversationId": conversation_id, "status": "ended"}
        if response.status_code in (404, 409):
            logger.warning("Tavus end %s (%s): %s", response.status_code, character, response.text[:200])
            return {"character": character, "conversationId": conversation_id, "status": "already_ended"}
        if response.status_code == 400:
            body_text = response.text.lower()
            if any(marker in body_text for marker in _ended_error_markers):
                logger.warning("Tavus end returned 400 treated as already_ended (%s): %s", character, response.text[:200])
                return {"character": character, "conversationId": conversation_id, "status": "already_ended"}
        logger.warning("Tavus end failed (%s): HTTP %s %s", character, response.status_code, response.text[:200])
    except httpx.HTTPError as exc:
        logger.warning("Tavus end error (%s): %s", character, type(exc).__name__)
    return {"character": character, "conversationId": conversation_id, "status": "failed"}


@router.post("/uc3/liam/calls")
async def create_call(lead: Lead, key: str = Depends(call_key)):
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(_webhook, headers={"X-Call-Key": key},
                                         json=lead.model_dump(exclude_none=True))
        response.raise_for_status()
        data = response.json()
        call_id = str(UUID(data["callId"]))
        url = urlsplit(data["joinUrl"])
        if url.scheme != "wss" or not url.hostname:
            raise ValueError("invalid join URL")
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        raise HTTPException(502, "Call creation failed", headers=_headers) from None
    return JSONResponse({"callId": call_id, "joinUrl": data["joinUrl"]}, status_code=201, headers=_headers)


@router.post("/uc3/tavus/sessions/start")
async def start_tavus_sessions(
    _user: dict = Depends(verify_uc3_liam_user),
    body: AvatarStartRequest | None = None,
):
    cfg = _load_tavus_config()
    target_characters = _resolve_target_characters(body)
    sessions: dict[str, dict | None] = {character: None for character in _characters}
    errors: dict[str, str] = {}
    configured = [
        (character, cfg["slots"][character])
        for character in target_characters
        if cfg["slots"][character]
    ]
    if body is not None and body.characters and not configured:
        raise HTTPException(503, "Tavus avatar slot unavailable", headers=_headers)

    async with httpx.AsyncClient(timeout=15) as client:
        results = await asyncio.gather(
            *(_start_character_session(client, character, slot, cfg) for character, slot in configured),
            return_exceptions=True,
        )

    succeeded = 0
    for (character, _slot), result in zip(configured, results):
        if isinstance(result, httpx.HTTPStatusError):
            logger.warning(
                "Tavus start failed (%s): HTTP %s %s",
                character,
                result.response.status_code,
                result.response.text[:200],
            )
            errors[character] = "failed"
        elif isinstance(result, Exception):
            logger.warning("Tavus start failed (%s): %s", character, type(result).__name__)
            errors[character] = "failed"
        else:
            sessions[character] = result
            succeeded += 1

    if succeeded == 0:
        raise HTTPException(502, "Tavus session creation failed", headers=_headers)

    return JSONResponse(
        {"sessions": sessions, "maxCallDuration": cfg["maxCallDuration"], "errors": errors},
        status_code=200,
        headers=_headers,
    )


@router.post("/uc3/tavus/sessions/end")
async def end_tavus_sessions(body: TavusEndRequest, _user: dict = Depends(verify_uc3_liam_user)):
    if not body.sessions:
        return JSONResponse({"results": []}, status_code=200, headers=_headers)

    cfg = _load_tavus_config()
    unique_items: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for item in body.sessions:
        key = (item.character, item.conversationId)
        if key not in seen:
            seen.add(key)
            unique_items.append(key)

    async with httpx.AsyncClient(timeout=10) as client:
        results = await asyncio.gather(
            *(
                _end_character_session(client, character, conversation_id, cfg["slots"].get(character))
                for character, conversation_id in unique_items
            )
        )

    return JSONResponse({"results": list(results)}, status_code=200, headers=_headers)


@router.post("/uc3/simli/sessions/start")
async def start_simli_sessions(
    _user: dict = Depends(verify_uc3_liam_user),
    body: AvatarStartRequest | None = None,
):
    cfg = _load_simli_config()
    target_characters = _resolve_target_characters(body)
    sessions: dict[str, dict | None] = {character: None for character in _characters}
    errors: dict[str, str] = {}
    configured = [
        (character, cfg["slots"][character])
        for character in target_characters
        if cfg["slots"][character]
    ]
    if body is not None and body.characters and not configured:
        raise HTTPException(503, "Simli avatar slot unavailable", headers=_headers)

    async with httpx.AsyncClient(timeout=15) as client:
        results = await asyncio.gather(
            *(_start_simli_character_session(client, slot, cfg) for _character, slot in configured),
            return_exceptions=True,
        )

    succeeded = 0
    for (character, _slot), result in zip(configured, results):
        if isinstance(result, httpx.HTTPStatusError):
            logger.warning(
                "Simli start failed (%s): HTTP %s %s",
                character,
                result.response.status_code,
                result.response.text[:200],
            )
            errors[character] = "failed"
        elif isinstance(result, Exception):
            logger.warning("Simli start failed (%s): %s", character, type(result).__name__)
            errors[character] = "failed"
        else:
            sessions[character] = result
            succeeded += 1

    if succeeded == 0:
        raise HTTPException(502, "Simli session creation failed", headers=_headers)

    return JSONResponse(
        {"sessions": sessions, "maxSessionLength": cfg["maxSessionLength"], "errors": errors},
        status_code=200,
        headers=_headers,
    )


@router.post("/uc3/talking-avatar/sessions/start")
async def start_talking_avatar_sessions(
    _user: dict = Depends(verify_uc3_liam_user),
    body: AvatarStartRequest | None = None,
):
    cfg = _load_talking_avatar_config()
    target_characters = _resolve_target_characters(body)
    sessions: dict[str, dict | None] = {character: None for character in _characters}
    configured = [
        (character, cfg["slots"][character])
        for character in target_characters
        if cfg["slots"][character]
    ]
    if body is not None and body.characters and not configured:
        raise HTTPException(503, "Talking Avatar slot unavailable", headers=_headers)

    for character, slot in configured:
        ticket = _mint_talking_avatar_ticket(
            character=character,
            avatar_id=slot["avatarId"],
            max_session_length=cfg["maxSessionLength"],
            signing_key=cfg["signingKey"],
        )
        sessions[character] = {
            "wsUrl": (
                f"{cfg['publicWsBase']}/uc3/talking-avatar/ws/{character}"
                f"?ticket={quote(ticket, safe='')}"
            ),
            "avatarId": slot["avatarId"],
            "sampleRate": cfg["sampleRate"],
        }

    return JSONResponse(
        {"sessions": sessions, "maxSessionLength": cfg["maxSessionLength"], "errors": {}},
        status_code=200,
        headers=_headers,
    )


def _talking_avatar_ssl_context():
    if sys.platform == "win32" and not os.environ.get("SSL_CERT_FILE"):
        ctx = ssl.create_default_context()
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
        return ctx
    return None


class _TalkingAvatarUpstreamAdapter:
    """Normalizes websockets and aiohttp WebSocket clients behind one interface."""

    def __init__(self, send_text, send_bytes, recv_text, close_fn):
        self._send_text = send_text
        self._send_bytes = send_bytes
        self._recv_text = recv_text
        self._close = close_fn

    async def send_text(self, text: str) -> None:
        await self._send_text(text)

    async def send_bytes(self, data: bytes) -> None:
        await self._send_bytes(data)

    async def recv_text(self) -> str | None:
        return await self._recv_text()

    async def close(self) -> None:
        await self._close()


async def _relay_talking_avatar_ws(
    websocket: WebSocket,
    upstream: _TalkingAvatarUpstreamAdapter,
    slot: dict,
    cfg: dict,
) -> None:
    await upstream.send_text(
        json.dumps(
            {
                "type": "start",
                "apiKey": slot["apiKey"],
                "avatar": slot["avatarId"],
                "output": "direct",
                "sampleRate": cfg["sampleRate"],
            }
        )
    )

    async def client_to_upstream() -> None:
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            raw_bytes = msg.get("bytes")
            if raw_bytes is not None:
                if len(raw_bytes) <= 1_048_576:
                    await upstream.send_bytes(raw_bytes)
                continue
            raw_text = msg.get("text")
            if raw_text is not None:
                try:
                    parsed = json.loads(raw_text)
                except ValueError:
                    continue
                if isinstance(parsed, dict) and parsed.get("type") in _talking_avatar_allowed_client_types:
                    await upstream.send_text(raw_text)

    async def upstream_to_client() -> None:
        while True:
            text = await upstream.recv_text()
            if text is None:
                break
            safe_text = text.replace(slot["apiKey"], "[redacted]") if slot["apiKey"] in text else text
            await websocket.send_text(safe_text)

    tasks = [
        asyncio.create_task(client_to_upstream()),
        asyncio.create_task(upstream_to_client()),
    ]
    try:
        done, pending = await asyncio.wait(
            tasks,
            timeout=cfg["maxSessionLength"],
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        for task in done:
            exc = task.exception()
            if exc is not None and not isinstance(exc, WebSocketDisconnect):
                logger.warning("Talking Avatar relay task ended with %s", type(exc).__name__)
    finally:
        for task in tasks:
            if not task.done():
                task.cancel()


async def talking_avatar_ws(websocket: WebSocket, character: str):
    if character not in _characters:
        await websocket.close(code=4400, reason="Invalid character")
        return

    ticket = ""
    if hasattr(websocket, "query_params"):
        ticket = str(websocket.query_params.get("ticket") or "")
    try:
        cfg = _load_talking_avatar_config()
    except HTTPException:
        await websocket.close(code=4503, reason="Service unavailable")
        return

    slot = cfg["slots"].get(character)
    claims = _verify_talking_avatar_ticket(ticket, character, cfg["signingKey"])
    if not slot or not claims:
        await websocket.close(code=4401, reason="Unauthorized")
        return

    await websocket.accept()
    ssl_ctx = _talking_avatar_ssl_context()

    try:
        try:
            import websockets  # type: ignore

            connect_kwargs = {"max_size": 2**20}
            if ssl_ctx is not None:
                connect_kwargs["ssl"] = ssl_ctx
            async with websockets.connect(_talking_avatar_ws_url, **connect_kwargs) as upstream_ws:
                async def _recv():
                    try:
                        frame = await upstream_ws.recv()
                        return frame if isinstance(frame, str) else None
                    except Exception:
                        return None

                adapter = _TalkingAvatarUpstreamAdapter(
                    send_text=upstream_ws.send,
                    send_bytes=upstream_ws.send,
                    recv_text=_recv,
                    close_fn=lambda: upstream_ws.close(code=1000),
                )
                try:
                    await _relay_talking_avatar_ws(websocket, adapter, slot, cfg)
                finally:
                    await adapter.close()
        except ImportError:
            import aiohttp

            async with aiohttp.ClientSession() as http_session:
                async with http_session.ws_connect(
                    _talking_avatar_ws_url,
                    max_msg_size=2**20,
                    ssl=ssl_ctx,
                ) as upstream_ws:
                    async def _recv():
                        msg = await upstream_ws.receive()
                        if msg.type == aiohttp.WSMsgType.TEXT:
                            return msg.data
                        return None

                    adapter = _TalkingAvatarUpstreamAdapter(
                        send_text=upstream_ws.send_str,
                        send_bytes=upstream_ws.send_bytes,
                        recv_text=_recv,
                        close_fn=lambda: upstream_ws.close(code=1000),
                    )
                    try:
                        await _relay_talking_avatar_ws(websocket, adapter, slot, cfg)
                    finally:
                        await adapter.close()
    except Exception as exc:
        logger.warning("Talking Avatar upstream WS error (%s): %s", character, type(exc).__name__)
    finally:
        try:
            await websocket.close()
        except Exception:
            pass


if hasattr(router, "websocket"):
    router.websocket("/uc3/talking-avatar/ws/{character}")(talking_avatar_ws)
