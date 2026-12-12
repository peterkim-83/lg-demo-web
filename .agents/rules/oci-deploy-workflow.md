---
trigger: always_on
description: Project-specific OCI fastapi-app sync/restart timing and Firebase auto-deploy conventions for lg-demo-web.
---

# LG Demo Web — OCI Sync & Deployment Guardrails

## 1. OCI `fastapi-app` Sync, Restart & Generous Health-Check Timing
- On OCI (`/home/ubuntu/n8n-docker`), `/app` is bind-mounted into `fastapi-app` (4 Gunicorn workers). After syncing `shared/A2UI/uc7_a2ui.py` to `fastapi/app/uc7/uc7_a2ui.py` (and `.team-runs/ps-runtime-optimization-20261102/fastapi/app/uc7/uc7_a2ui.py` if present), use `docker compose restart fastapi-app` so Gunicorn reloads the updated module into worker memory.
- **Never pair `docker compose restart fastapi-app` with a short fixed wait like `sleep 4 && curl`**, which causes false `502` errors while Gunicorn workers are still booting.
- Always allow generous boot time in health checks: wait at least `10s` or use retry-enabled `curl` in a single-line Herdr-safe command, e.g.:
  `sleep 8 && curl --retry 10 --retry-delay 2 --retry-all-errors -fsS https://api.peter-n8n.duckdns.org/uc7/a2ui/health && echo " HEALTH_OK" || docker logs --tail 40 fastapi-app`

## 2. Webapp Frontend Hosting (`lg-demo-web`)
- Pushing to `origin/main` triggers GitHub Actions automatic deployment to Firebase Hosting (`peter-demo-web`). Do not prompt for redundant manual `firebase deploy` after pushing `main`, and never modify or deploy to `voice-poc`.
