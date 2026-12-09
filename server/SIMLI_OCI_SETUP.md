# UC3 Simli Lip-Sync Avatar — OCI & Secret Setup Guide

## 1. Secret Config File Schema

Default path on OCI FastAPI host: `/run/secrets/uc3/simli.json`  
Local dev / test override environment variable: `UC3_SIMLI_CONFIG_PATH`  
Default local smoke test path: `~/.secrets/simli-test.json`

> Note: Simli follows the same server-secret-only security model as Tavus (`/run/secrets/uc3/tavus.json`). API keys are never sent to or stored in the browser. Also verify that `/run/secrets/uc3/tavus.json` sets `"maxCallDuration": 300` so both Tavus and Simli allow 5-minute UC3 sessions.

### A. Dual-Account Production Config (Liam + Sarah)

Each character has its own `apiKey` and `faceId`. Both `maxSessionLength` and `maxIdleTime` default to `300` seconds (5 minutes):

```json
{
  "maxSessionLength": 300,
  "maxIdleTime": 300,
  "handleSilence": true,
  "liam": {
    "apiKey": "LIAM_SIMLI_API_KEY",
    "faceId": "LIAM_SIMLI_FACE_ID"
  },
  "sarah": {
    "apiKey": "SARAH_SIMLI_API_KEY",
    "faceId": "SARAH_SIMLI_FACE_ID"
  }
}
```

### B. Single-Key or Single-Slot Testing Config

You may also share a top-level `"apiKey"` across slots or set `"sarah": null` to test Liam only:

```json
{
  "apiKey": "SIMLI_API_KEY",
  "maxSessionLength": 60,
  "maxIdleTime": 60,
  "handleSilence": true,
  "liam": {
    "faceId": "LIAM_SIMLI_FACE_ID"
  },
  "sarah": null
}
```

---

## 2. Local Live Smoke Test (Gate 1)

Prepare `~/.secrets/simli-test.json` (never commit or paste keys into chat), then run:

```bash
# Token issuance + WebSocket LiveKit handshake + immediate DONE disconnect
python scripts/smoke_simli_live.py

# Token issuance check only
python scripts/smoke_simli_live.py --token-only

# Single character slot check
python scripts/smoke_simli_live.py --character liam
```

---

## 3. OCI FastAPI Deployment Checklist (Gate 2)

1. Copy updated `server/liam_calls.py` into the FastAPI service directory on OCI.
2. Create `/run/secrets/uc3/simli.json` on OCI with restricted permissions (and verify `"maxCallDuration": 300` in `/run/secrets/uc3/tavus.json`):
   ```bash
   sudo install -d -m 700 /run/secrets/uc3
   sudo chmod 600 /run/secrets/uc3/simli.json
   ```
3. Restart the FastAPI service so `POST /uc3/simli/sessions/start` and selective `{"characters": [...]}` start support are loaded.
4. Smoke test with a valid Firebase ID token from an allowed email:
   ```bash
   # Start Liam only (UC3 call start behavior)
   curl -sS -X POST https://api.peter-n8n.duckdns.org/uc3/simli/sessions/start \
     -H "Authorization: Bearer $FIREBASE_ID_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"characters":["liam"]}'

   # Start Sarah on-demand (UC3 handoff behavior)
   curl -sS -X POST https://api.peter-n8n.duckdns.org/uc3/simli/sessions/start \
     -H "Authorization: Bearer $FIREBASE_ID_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"characters":["sarah"]}'
   ```
