"""UC3 router for the demo FastAPI service."""

import json
import threading
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

import firebase_admin
import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from firebase_admin import auth, credentials
from pydantic import BaseModel, ConfigDict, Field

from fetchdoc.browser_admin_routes import extract_fetchdoc_browser_admin_bearer_token


router = APIRouter()
_lock = threading.Lock()
_secret = Path("/run/secrets/uc3/liam.json")
_project = "peter-demo-3a387"
_webhook = "https://peter-n8n.duckdns.org/webhook/lg-au-lead-webrtc"
_headers = {"Cache-Control": "no-store"}


class Lead(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid", strict=True)
    enquiry: str = Field(min_length=1, max_length=8000)
    leadSource: str | None = Field(default=None, max_length=256)
    customerName: str | None = Field(default=None, max_length=160)
    advisorNotes: str | None = Field(default=None, max_length=4000)


def firebase_app():
    with _lock:
        try:
            return firebase_admin.get_app("uc3-liam")
        except ValueError:
            certificate = credentials.Certificate("/run/secrets/fetchdoc/firebase-admin.json")
            return firebase_admin.initialize_app(certificate, {"projectId": _project}, "uc3-liam")


def call_key(token: str = Depends(extract_fetchdoc_browser_admin_bearer_token)):
    try:
        claims = auth.verify_id_token(token, app=firebase_app(), check_revoked=True)
    except (auth.InvalidIdTokenError, auth.RevokedIdTokenError, auth.UserDisabledError, ValueError):
        raise HTTPException(401, "Invalid sign-in", headers=_headers) from None
    try:
        config = json.loads(_secret.read_text())
        allowed = {email.casefold() for email in config["allowedEmails"]}
        key = config["callKey"]
    except (OSError, ValueError, KeyError):
        raise HTTPException(503, "Pilot unavailable", headers=_headers) from None
    email = str(claims.get("email", "")).casefold()
    if claims.get("uc3_liam") is not True and not (claims.get("email_verified") is True and email in allowed):
        raise HTTPException(403, "Pilot access required", headers=_headers)
    return key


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
