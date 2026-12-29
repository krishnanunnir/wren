#!/usr/bin/env bash
set -euo pipefail

# Redeploy the current git HEAD of Wren to wren-vm without requiring GitHub
# credentials on the VM, preserving /opt/wren/.env and /var/lib/wren-data/wren.db.

PROJECT_ID="${GCP_PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
ZONE="${GCP_ZONE:-us-central1-a}"
INSTANCE="${GCP_INSTANCE:-wren-vm}"
HEALTH_URL="${WREN_HEALTH_URL:-https://wren.bizzaretor.com/api/health}"

if [[ -z "$PROJECT_ID" ]]; then
  echo "Error: set GCP_PROJECT_ID or run 'gcloud config set project <PROJECT_ID>'." >&2
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Warning: you have uncommitted changes; redeploying committed HEAD ($(git rev-parse --short HEAD))." >&2
fi

echo "Streaming $(git rev-parse --short HEAD) to ${INSTANCE} (${PROJECT_ID}/${ZONE})..."
git archive --format=tar.gz HEAD | gcloud compute ssh "$INSTANCE" \
  --project "$PROJECT_ID" \
  --zone "$ZONE" \
  --quiet \
  --command '
set -euo pipefail
sudo mkdir -p /opt/wren /var/lib/wren-data
sudo chown -R "$(id -u):$(id -g)" /opt/wren
sudo chown -R 1000:1000 /var/lib/wren-data
rm -rf /opt/wren/src /opt/wren/server /opt/wren/shared
tar -xzf - -C /opt/wren
sudo docker build -t wren /opt/wren
sudo docker rm -f wren >/dev/null 2>&1 || true
sudo docker run -d --name wren --restart unless-stopped \
  -p 127.0.0.1:8080:8080 \
  -v /var/lib/wren-data:/data \
  --env-file /opt/wren/.env \
  wren
for i in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:8080/api/health; then
    echo ""
    break
  fi
  sleep 2
done
'

echo "Checking public endpoint: ${HEALTH_URL}"
curl -fsS "$HEALTH_URL"
echo ""
