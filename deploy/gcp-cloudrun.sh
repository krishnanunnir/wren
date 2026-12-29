#!/usr/bin/env bash
set -euo pipefail

# Deploy Wren to Google Cloud Run (single-instance mode for SQLite + SSE).
# Note: Cloud Run's local disk is ephemeral across deploys/restarts.
# For persistent SQLite storage on GCP's Always Free tier, use deploy/gcp-vm-deploy.sh.

PROJECT_ID="${GCP_PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
REGION="${GCP_REGION:-us-central1}"
SERVICE="${GCP_SERVICE:-wren}"

if [[ -z "$PROJECT_ID" ]]; then
  echo "Error: set GCP_PROJECT_ID or run 'gcloud config set project <PROJECT_ID>'." >&2
  exit 1
fi

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

if [[ -z "${GOOGLE_CLIENT_ID:-}" || -z "${GOOGLE_CLIENT_SECRET:-}" ]]; then
  echo "Error: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set (in env or .env)." >&2
  exit 1
fi

SESSION_SECRET="${SESSION_SECRET:-$(openssl rand -hex 32)}"

gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com --project "$PROJECT_ID"

ENV_VARS="NODE_ENV=production,WREN_DB_PATH=/tmp/wren.db,GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID},GOOGLE_CLIENT_SECRET=${GOOGLE_CLIENT_SECRET},SESSION_SECRET=${SESSION_SECRET}"
if [[ -n "${WREN_BASE_URL:-}" ]]; then
  ENV_VARS="${ENV_VARS},WREN_BASE_URL=${WREN_BASE_URL}"
fi

gcloud run deploy "$SERVICE" \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --source . \
  --allow-unauthenticated \
  --max-instances 1 \
  --min-instances 0 \
  --memory 512Mi \
  --timeout 3600 \
  --set-env-vars "$ENV_VARS"

SERVICE_URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format='value(status.url)')"
echo ""
echo "Wren deployed at: ${SERVICE_URL}"
echo "Add this Authorized Redirect URI to your Google OAuth 2.0 Web Client:"
echo "  ${SERVICE_URL}/api/auth/google/callback"
echo ""
echo "If WREN_BASE_URL was not set yet, pin it once:"
echo "  gcloud run services update ${SERVICE} --project ${PROJECT_ID} --region ${REGION} --update-env-vars WREN_BASE_URL=${SERVICE_URL}"
