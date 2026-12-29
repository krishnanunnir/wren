# Wren Deployment Guide

**Live site:** [https://wren.bizzaretor.com](https://wren.bizzaretor.com)

## Architecture

```
Browser
  │  HTTPS (HTTP/2 & HTTP/3, Brotli/gzip, edge cache for /assets/*)
  ▼
Cloudflare Proxy (zone: bizzaretor.com, SSL mode: Full)
  │  HTTPS (A record: wren.bizzaretor.com -> <VM_EXTERNAL_IP>)
  ▼
Caddy on wren-vm (Let's Encrypt TLS, reverse_proxy 127.0.0.1:8080, flush_interval -1)
  │  HTTP (localhost only)
  ▼
Docker container `wren` (node:26-slim, non-root uid 1000, port 8080)
  │
  ▼
SQLite WAL database (/var/lib/wren-data/wren.db mounted at /data/wren.db)
```

## Infrastructure Inventory

| Component | Value |
|---|---|
| Domain | `https://wren.bizzaretor.com` |
| DNS / CDN | Cloudflare (`bizzaretor.com`, `A` record `wren` → `<VM_EXTERNAL_IP>`, Proxied, SSL `Full`) |
| GCP Account | `krishnanunnir97@gmail.com` |
| GCP Project | `<GCP_PROJECT_ID>` (`Wren`) |
| GCP Billing Account | `<GCP_BILLING_ACCOUNT_ID>` (`<GCP_BILLING_ACCOUNT>`) |
| VM | `wren-vm` (`e2-micro`, Debian 12, `us-central1-a`, 30 GB `pd-standard`, 2 GB `/swapfile`) |
| Firewall Rule | `wren-allow-web` (`tcp:80,tcp:443,udp:443`, target tag `wren-web`) |
| App Source on VM | `/opt/wren` |
| Env File on VM | `/opt/wren/.env` (`chmod 600`) |
| Persistent DB on VM | `/var/lib/wren-data/wren.db` (owned by `1000:1000` for container `USER node`) |
| Reverse Proxy Config | `/etc/caddy/Caddyfile` |
| Google OAuth Client | `Wren Web` in `<GCP_PROJECT_ID>` (Google Auth Platform → Clients, In production) |

## Redeploying Code Changes

Because the GitHub repository is private, deploys stream `git archive HEAD` over `gcloud compute ssh` directly to `/opt/wren` — no GitHub credentials are needed on the VM.

Make sure your changes are committed (and typechecked/built locally), then run:

```bash
./deploy/redeploy.sh
```

What `deploy/redeploy.sh` does:
1. Archives local `HEAD` and extracts it into `/opt/wren` on `wren-vm` (preserving `/opt/wren/.env`).
2. Rebuilds the `wren` Docker image (cached `npm ci` layers make incremental deploys ~30–60s).
3. Replaces the running `wren` container while keeping `/var/lib/wren-data:/data` intact.
4. Verifies `http://127.0.0.1:8080/api/health` on the VM and `https://wren.bizzaretor.com/api/health` externally.

## Environment Variables (`/opt/wren/.env`)

See [`.env.example`](../.env.example) for the template. Never commit `.env` to git.

| Variable | Required | Description |
|---|---|---|
| `GOOGLE_CLIENT_ID` | Yes (prod) | Google OAuth 2.0 Web Client ID (`*.apps.googleusercontent.com`) |
| `GOOGLE_CLIENT_SECRET` | Yes (prod) | Google OAuth 2.0 Web Client Secret |
| `SESSION_SECRET` | Yes (prod) | Random 32+ byte hex secret (`openssl rand -hex 32`) for HMAC-signing OAuth `state` cookies |
| `WREN_BASE_URL` | Yes (prod) | Public origin (`https://wren.bizzaretor.com`), used for OAuth callback URI |
| `WREN_DB_PATH` | Optional | SQLite path (set to `/data/wren.db` in `Dockerfile`) |
| `WREN_ALLOW_GUEST` | Optional | Set `1` to allow browsing without signing in even when Google OAuth is configured |
| `WREN_DEMO` | Optional | Set `1` to auto-seed demo personas and start the background simulator (off by default) |

### Updating `.env` on the VM

```bash
gcloud compute scp .env wren-vm:/tmp/wren.env --project <GCP_PROJECT_ID> --zone us-central1-a
gcloud compute ssh wren-vm --project <GCP_PROJECT_ID> --zone us-central1-a --command \
  'sudo mv /tmp/wren.env /opt/wren/.env && sudo chmod 600 /opt/wren/.env && sudo docker restart wren'
```

## Google Sign-In Configuration

Configured in Google Cloud Console → **Google Auth Platform** for project `<GCP_PROJECT_ID>`:

- **Branding:** Home page `https://wren.bizzaretor.com`, Privacy policy `https://wren.bizzaretor.com/privacy` (served by `server/index.ts`), Authorized domain `bizzaretor.com`.
- **Audience:** External, published to Production (non-sensitive `openid email profile` scopes require no Google app verification).
- **OAuth Client (`Wren Web`):**
  - Authorized JS origins: `https://wren.bizzaretor.com`, `http://localhost:5173`, `http://localhost:3001`
  - Authorized redirect URIs:
    - `https://wren.bizzaretor.com/api/auth/google/callback`
    - `http://localhost:5173/api/auth/google/callback`
    - `http://localhost:3001/api/auth/google/callback`

## Day-2 Operations

### SSH & Logs

```bash
# SSH into the VM
gcloud compute ssh wren-vm --project <GCP_PROJECT_ID> --zone us-central1-a

# App container logs
gcloud compute ssh wren-vm --project <GCP_PROJECT_ID> --zone us-central1-a --command 'sudo docker logs -f --tail 100 wren'

# Caddy logs
gcloud compute ssh wren-vm --project <GCP_PROJECT_ID> --zone us-central1-a --command 'sudo journalctl -u caddy -n 50 --no-pager'
```

### Backing Up SQLite

Use SQLite's online backup (safe while WAL mode is active) and copy it locally:

```bash
gcloud compute ssh wren-vm --project <GCP_PROJECT_ID> --zone us-central1-a --command \
  'sudo docker exec wren node -e "const {DatabaseSync}=require(\"node:sqlite\");const db=new DatabaseSync(\"/data/wren.db\");db.exec(\"VACUUM INTO '\''/data/wren-backup.db'\''\");"'
gcloud compute scp wren-vm:/var/lib/wren-data/wren-backup.db ./.local/wren-backup-$(date +%Y%m%d).db \
  --project <GCP_PROJECT_ID> --zone us-central1-a
gcloud compute ssh wren-vm --project <GCP_PROJECT_ID> --zone us-central1-a --command \
  'sudo rm -f /var/lib/wren-data/wren-backup.db'
```

### Caddy Configuration (`/etc/caddy/Caddyfile`)

```caddy
wren.bizzaretor.com {
  reverse_proxy 127.0.0.1:8080 {
    flush_interval -1
  }
}
```

- `flush_interval -1` ensures `/api/stream` SSE events flush immediately without proxy buffering.
- **Do not add `encode zstd gzip` to Debian 12's packaged Caddy `2.6.2`** — it triggers an HTTP 500 bug with browsers over HTTP/3. Cloudflare Proxy already handles Brotli/gzip compression and edge caching for `/assets/*` (`Cache-Control: public, max-age=31536000, immutable`).

## Operational Notes & Gotchas

- **Volume ownership:** `/var/lib/wren-data` must stay owned by `1000:1000` (`node` user inside the container), otherwise SQLite fails on startup with `ERR_SQLITE_ERROR: unable to open database file`.
- **Swap on `e2-micro`:** `e2-micro` has 1 GB RAM; a 2 GB `/swapfile` is configured in `/etc/fstab` so `docker build` (`vite build`) never OOMs.
- **Ephemeral external IP:** `<VM_EXTERNAL_IP>` is an ephemeral IP. Stopping and starting `wren-vm` may assign a new external IP — if that happens, update the `wren` `A` record in Cloudflare DNS (or reserve a static IP in GCP).
- **Billing verification:** Ensure billing account `<GCP_BILLING_ACCOUNT_ID>` stays verified in [GCP Billing](https://console.cloud.google.com/billing/<GCP_BILLING_ACCOUNT_ID>/manage) so the VM is not paused.
- **Latency:** `wren-vm` runs in `us-central1-a` (GCP Always Free region). Static assets are served from Cloudflare's nearest edge POP (`cf-cache-status: HIT`); API requests traverse ~250ms RTT from India. To reduce API RTT to ~30–50ms, move the VM to `asia-south1` (Mumbai; paid, outside Always Free).

## Provisioning From Scratch

- **Compute Engine `e2-micro` (recommended, persistent SQLite):**
  ```bash
  GCP_PROJECT_ID=<GCP_PROJECT_ID> ./deploy/gcp-vm-deploy.sh
  ```
- **Cloud Run (alternative, ephemeral SQLite across restarts):**
  ```bash
  GCP_PROJECT_ID=<GCP_PROJECT_ID> ./deploy/gcp-cloudrun.sh
  ```
