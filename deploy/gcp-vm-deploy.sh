#!/usr/bin/env bash
set -euo pipefail

# Provision an Always Free GCP Compute Engine e2-micro VM for Wren with persistent
# SQLite storage (Docker volume on local 30 GB disk) and optional Caddy HTTPS.

PROJECT_ID="${GCP_PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
ZONE="${GCP_ZONE:-us-central1-a}"
INSTANCE="${GCP_INSTANCE:-wren-vm}"

if [[ -z "$PROJECT_ID" ]]; then
  echo "Error: set GCP_PROJECT_ID or run 'gcloud config set project <PROJECT_ID>'." >&2
  exit 1
fi

gcloud services enable compute.googleapis.com --project "$PROJECT_ID"

if ! gcloud compute firewall-rules describe wren-allow-web --project "$PROJECT_ID" >/dev/null 2>&1; then
  gcloud compute firewall-rules create wren-allow-web \
    --project "$PROJECT_ID" \
    --direction=INGRESS \
    --priority=1000 \
    --network=default \
    --action=ALLOW \
    --rules=tcp:80,tcp:443,udp:443 \
    --source-ranges=0.0.0.0/0 \
    --target-tags=wren-web
fi

if ! gcloud compute instances describe "$INSTANCE" --project "$PROJECT_ID" --zone "$ZONE" >/dev/null 2>&1; then
  gcloud compute instances create "$INSTANCE" \
    --project "$PROJECT_ID" \
    --zone "$ZONE" \
    --machine-type=e2-micro \
    --image-family=debian-12 \
    --image-project=debian-cloud \
    --boot-disk-size=30GB \
    --boot-disk-type=pd-standard \
    --tags=wren-web \
    --metadata=startup-script='#!/usr/bin/env bash
set -euo pipefail
if ! command -v docker >/dev/null 2>&1; then
  apt-get update
  apt-get install -y ca-certificates curl git caddy
  curl -fsSL https://get.docker.com | sh
fi
mkdir -p /opt/wren /var/lib/wren-data
chown -R 1000:1000 /var/lib/wren-data
'
fi

IP="$(gcloud compute instances describe "$INSTANCE" --project "$PROJECT_ID" --zone "$ZONE" --format='get(networkInterfaces[0].accessConfigs[0].natIP)')"
echo ""
echo "VM ready: ${INSTANCE} (${ZONE}) -> ${IP}"
echo "Next steps:"
echo "  1. Point your domain A record (e.g. wren.yourdomain.com) to ${IP}"
echo "  2. SSH in: gcloud compute ssh ${INSTANCE} --project ${PROJECT_ID} --zone ${ZONE}"
echo "  3. Clone/update repo in /opt/wren, create /opt/wren/.env with GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET, WREN_BASE_URL=https://wren.yourdomain.com"
echo "  4. Run: docker build -t wren /opt/wren && docker run -d --name wren --restart unless-stopped -p 127.0.0.1:8080:8080 -v /var/lib/wren-data:/data --env-file /opt/wren/.env wren"
echo "  5. Configure /etc/caddy/Caddyfile with:"
echo "       wren.yourdomain.com {"
echo "         encode zstd gzip"
echo "         handle /api/stream { reverse_proxy 127.0.0.1:8080 { flush_interval -1 } }"
echo "         handle { reverse_proxy 127.0.0.1:8080 }"
echo "       }"
echo "     and run: sudo systemctl reload caddy"
