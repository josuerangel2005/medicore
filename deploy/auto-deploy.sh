#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/medicore}"
ENV_FILE="$APP_DIR/.env"
STATE_DIR="$APP_DIR/state"

log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

if [ ! -f "$ENV_FILE" ]; then
  log "No $ENV_FILE found; nothing to deploy."
  exit 0
fi

cd "$APP_DIR"

env_value() {
  grep -E "^${1}=" "$ENV_FILE" | tail -n 1 | cut -d= -f2-
}

IMAGE="$(env_value APP_IMAGE)"
IMAGE="${IMAGE:-ghcr.io/josuerangel2005/medicore/app}"
DOMAIN="$(env_value APP_DOMAIN)"
if [ -z "$DOMAIN" ]; then
  log "APP_DOMAIN is empty in $ENV_FILE; refusing to deploy without a hostname."
  exit 1
fi

mkdir -p "$STATE_DIR"
exec 9>"$STATE_DIR/auto-deploy.lock"
set +e
flock -n -E 75 9
status=$?
set -e
if [ "$status" -ne 0 ]; then
  if [ "$status" -eq 75 ]; then
    log "Another auto-deploy is already running; skipping this tick."
    exit 0
  fi
  exit "$status"
fi

log "Pulling $IMAGE:latest"
if ! docker pull "$IMAGE:latest" >/dev/null; then
  log "Could not pull $IMAGE:latest."
  exit 1
fi

revision="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE:latest" 2>/dev/null || true)"
if [ -z "$revision" ] || [ "$revision" = "<no value>" ] || [ "${#revision}" -lt 7 ]; then
  log "Image $IMAGE:latest has no usable org.opencontainers.image.revision label."
  exit 1
fi

TAG="sha-${revision:0:7}"
if ! [[ "$TAG" =~ ^[A-Za-z0-9._-]+$ ]]; then
  log "Invalid image tag resolved from revision: $TAG"
  exit 1
fi

current="$(cat "$STATE_DIR/current_tag" 2>/dev/null || true)"
failed="$(cat "$STATE_DIR/failed_tag" 2>/dev/null || true)"

if [ "$TAG" = "$current" ]; then
  log "Already running $TAG; nothing to do."
  exit 0
fi
if [ "$TAG" = "$failed" ]; then
  log "Skipping previously failed tag $TAG. Remove $STATE_DIR/failed_tag to retry."
  exit 0
fi

log "Deploying $TAG"
if ! "$APP_DIR/deploy.sh" "$TAG"; then
  log "Deployment of $TAG failed; recording it and leaving the previous version in place."
  printf '%s\n' "$TAG" > "$STATE_DIR/failed_tag"
  exit 1
fi

smoke_api="$(env_value SMOKE_API_URL)"
smoke_front="$(env_value SMOKE_FRONT_URL)"
if [ -n "$smoke_api" ] && [ -n "$smoke_front" ]; then
  if ! "$APP_DIR/smoke-test.sh" "$smoke_api" "$smoke_front" "$STATE_DIR/smoke-report.txt"; then
    log "Smoke test failed for $TAG; rolling back."
    "$APP_DIR/deploy.sh" --rollback || true
    printf '%s\n' "$TAG" > "$STATE_DIR/failed_tag"
    exit 1
  fi
fi

rm -f "$STATE_DIR/failed_tag"
if ! docker image prune -f >/dev/null 2>&1; then
  log "Image prune skipped."
fi
log "Deployment of $TAG completed successfully."
