# UC3 Talking Avatar (`talking-avatar.dev`) — OCI & Secret Setup Guide

## 1. Secret Config File Schema

Default path on OCI FastAPI host: `/run/secrets/uc3/talking-avatar.json`  
Local dev / test override environment variable: `UC3_TALKING_AVATAR_CONFIG_PATH`  
Default local smoke test path: `~/.secrets/talking-avatar-test.json`

> Note: `talking-avatar.dev` uses a server-side WebSocket API (`wss://api.talking-avatar.dev`) with `apiKey` (`tav_...`) in the `start` payload. To keep API keys strictly on OCI and stay stateless across Gunicorn multi-workers, `POST /uc3/talking-avatar/sessions/start` mints a short-lived (`60s`) HMAC ticket and `WS /uc3/talking-avatar/ws/{character}` relays WebRTC signaling & PCM16 frames between the browser and `wss://api.talking-avatar.dev`.

### Dual-Account Production Config (`Liam = ava19`, `Sarah = ava7`)

```json
{
  "maxSessionLength": 300,
  "sampleRate": 24000,
  "liam": {
    "apiKey": "LIAM_TALKING_AVATAR_API_KEY",
    "avatarId": "ava19"
  },
  "sarah": {
    "apiKey": "SARAH_TALKING_AVATAR_API_KEY",
    "avatarId": "ava7"
  }
}
```

### Optional Fields
- `"apiKey"`: top-level fallback API key if both slots share one account.
- `"publicWsBase"`: defaults to `"wss://api.peter-n8n.duckdns.org"` (overridable via `UC3_TALKING_AVATAR_PUBLIC_WS_BASE`).
- `"ticketSecret"`: optional HMAC secret for stateless WS tickets (otherwise deterministically derived from configured slot API keys).

---

## 2. Local Live Smoke Test (Gate 1)

Prepare `~/.secrets/talking-avatar-test.json` (never commit or paste keys into chat), then run:

```bash
# Live WS connect + start + ready + view_offer + clean close (code 1000)
python scripts/smoke_talking_avatar_live.py

# Stateless ticket mint/verify check only (no credits consumed)
python scripts/smoke_talking_avatar_live.py --ticket-only

# Single character slot check
python scripts/smoke_talking_avatar_live.py --character liam
```

---

## 3. OCI FastAPI Deployment Checklist (Gate 2)

1. Copy updated `server/liam_calls.py` into the FastAPI service directory on OCI.
2. Create `/run/secrets/uc3/talking-avatar.json` on OCI (`chmod 600` inside `/run/secrets/uc3` `chmod 700`).
3. Ensure `websockets` or `aiohttp` is installed in the FastAPI container, and verify **Nginx Proxy Manager** has **WebSockets Support** enabled for `api.peter-n8n.duckdns.org` (`WS /uc3/talking-avatar/ws/{character}`).
4. Restart the FastAPI service so `POST /uc3/talking-avatar/sessions/start` and `WS /uc3/talking-avatar/ws/{character}` are loaded.
5. Smoke test with a valid Firebase ID token from an allowed email:
   ```bash
   curl -sS -X POST https://api.peter-n8n.duckdns.org/uc3/talking-avatar/sessions/start \
     -H "Authorization: Bearer $FIREBASE_ID_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"characters":["liam"]}'
   ```
