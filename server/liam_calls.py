"""UC3 router for the demo FastAPI service."""

import asyncio
import json
import logging
import os
import threading
from pathlib import Path
from typing import Literal
from urllib.parse import quote, urlsplit
from uuid import UUID

import firebase_admin
import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from firebase_admin import auth, credentials
from pydantic import BaseModel, ConfigDict, Field

from fetchdoc.browser_admin_routes import extract_fetchdoc_browser_admin_bearer_token


logger = logging.getLogger(__name__)
router = APIRouter()
_lock = threading.Lock()
_secret = Path("/run/secrets/uc3/liam.json")
_default_tavus_secret = "/run/secrets/uc3/tavus.json"
_default_simli_secret = "/run/secrets/uc3/simli.json"
_project = "peter-demo-3a387"
_webhook = "https://peter-n8n.duckdns.org/webhook/lg-au-lead-webrtc"
_tavus_base = "https://tavusapi.com/v2"
_simli_base = "https://api.simli.ai"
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
