# UC3 Tavus Echo Avatar — OCI & Secret Setup Guide

## 1. Secret Config File Schema

Default path on OCI FastAPI host: `/run/secrets/uc3/tavus.json`  
Local dev / test override environment variable: `UC3_TAVUS_CONFIG_PATH`

### A. Dual-Account Production Config (Liam + Sarah)

```json
{
  "maxCallDuration": 300,
  "participantLeftTimeout": 5,
  "participantAbsentTimeout": 30,
  "liam": {
    "apiKey": "TAVUS_ACCOUNT_A_API_KEY",
    "replicaId": "LIAM_REPLICA_ID",
    "personaId": "pipecat0"
  },
  "sarah": {
    "apiKey": "TAVUS_ACCOUNT_B_API_KEY",
    "replicaId": "SARAH_REPLICA_ID",
    "personaId": "pipecat0"
  }
}
```

### B. Single-Account Testing Config (`liam` only, `sarah: null`)

When testing with 1 Tavus key first, set `"sarah": null` (or omit `"sarah"`).  
Tip: set `"maxCallDuration": 60` during early smoke tests to protect free-tier minutes.

```json
{
  "maxCallDuration": 60,
  "participantLeftTimeout": 5,
  "participantAbsentTimeout": 30,
  "liam": {
    "apiKey": "TAVUS_ACCOUNT_A_API_KEY",
    "replicaId": "LIAM_REPLICA_ID",
    "personaId": "pipecat0"
  },
  "sarah": null
}
```

> Note: If `tavus.json` is absent or unreadable, `POST /uc3/tavus/sessions/start` returns HTTP `503`, while `POST /uc3/liam/calls` continues working normally and the browser falls back to voice-only mode.

---

## 2. Echo Persona / PAL Setup (1-Time, Optional)

For **Audio (Base64) Echo**, Tavus supports the built-in persona ID `"pipecat0"` directly without creating a custom Persona/PAL.

If you prefer a dedicated Echo PAL/Persona per account (e.g. custom naming or dashboard tracking), run the 1-time `curl` command below for each account and put the returned `pal_id` / `persona_id` into `personaId`:

```bash
curl --request POST \
  --url https://tavusapi.com/v2/pals \
  --header "Content-Type: application/json" \
  --header "x-api-key: <TAVUS_API_KEY>" \
  --data '{
    "pal_name": "UC3 Echo Avatar",
    "default_face_id": "<REPLICA_OR_FACE_ID>",
    "pipeline_mode": "echo"
  }'
```

*(Legacy alias endpoint if needed: `POST https://tavusapi.com/v2/personas` with `"persona_name"`, `"default_replica_id"`, and `"pipeline_mode": "echo"`.)*

---

## 3. OCI FastAPI Deployment Checklist

1. Copy updated `server/liam_calls.py` into the FastAPI service directory on OCI (replacing the `uc3/liam_calls.py` module imported by the app).
2. Create `/run/secrets/uc3/tavus.json` on OCI with restricted permissions:
   ```bash
   sudo install -d -m 700 /run/secrets/uc3
   sudo chmod 600 /run/secrets/uc3/tavus.json
   ```
3. Restart the FastAPI systemd/docker service so the new `/uc3/tavus/sessions/start` and `/uc3/tavus/sessions/end` routes are loaded.
4. Smoke test with a valid Firebase ID token from an allowed email:
   ```bash
   # Start sessions (note: consumes Tavus minutes until ended!)
   curl -sS -X POST https://api.peter-n8n.duckdns.org/uc3/tavus/sessions/start \
     -H "Authorization: Bearer $FIREBASE_ID_TOKEN"

   # End sessions immediately after smoke test
   curl -sS -X POST https://api.peter-n8n.duckdns.org/uc3/tavus/sessions/end \
     -H "Authorization: Bearer $FIREBASE_ID_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"sessions":[{"character":"liam","conversationId":"<ID>"}]}'
   ```
