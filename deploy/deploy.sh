#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/medicore}"
COMPOSE_FILE="$APP_DIR/docker-compose.prod.yml"
ENV_FILE="$APP_DIR/.env"
DB_ENV_FILE="$APP_DIR/db.env"
APP_ENV_FILE="$APP_DIR/app.env"
DATABASE_DIR="${DATABASE_DIR:-$APP_DIR/database}"
BACKUP_DIR="$APP_DIR/backups"
STATE_DIR="$APP_DIR/state"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/v1/health}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-240}"
DEFAULT_IMAGE="ghcr.io/josuerangel2005/medicore/app"
DEPLOY_PULL="${DEPLOY_PULL:-always}"

log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

usage() {
  cat <<'USAGE'
Usage: deploy.sh <tag>
       deploy.sh --rollback
       deploy.sh --help

The tag is an image tag such as sha-abcdef0 or latest.
APP_DIR defaults to /opt/medicore.
USAGE
}

compose() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" --env-file "$DB_ENV_FILE" "$@"
}

env_value() {
  grep -E "^${1}=" "$ENV_FILE" | tail -n 1 | cut -d= -f2-
}

set_tag() {
  local tag="$1"
  if grep -q '^APP_TAG=' "$ENV_FILE"; then
    sed -i -E "s|^APP_TAG=.*|APP_TAG=${tag}|" "$ENV_FILE"
  else
    printf '\nAPP_TAG=%s\n' "$tag" >> "$ENV_FILE"
  fi
  chmod 600 "$ENV_FILE"
}

snapshot_db() {
  local tag="$1" stamp file
  if ! compose ps --status running --services 2>/dev/null | grep -qx db; then
    log "Database container is not running; skipping pre-deploy snapshot."
    return 0
  fi
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  file="$BACKUP_DIR/db-${tag}-${stamp}.dump"
  log "Snapshotting database to $file"
  compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$file"
  chmod 600 "$file"
  find "$BACKUP_DIR" -type f -name '*.dump' -mtime +6 -delete
}

wait_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT))
  log "Waiting for $HEALTH_URL (up to ${HEALTH_TIMEOUT}s)"
  while [ "$SECONDS" -lt "$deadline" ]; do
    if curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1; then
      log "Health check passed."
      return 0
    fi
    sleep 5
  done
  log "Health check timed out."
  compose ps || true
  compose logs --tail=80 app || true
  return 1
}

deploy_tag() {
  local tag="$1" snapshot="${2:-yes}" image container running
  if [ -z "$tag" ]; then
    log "Refusing to deploy an empty tag."
    return 1
  fi
  if ! [[ "$tag" =~ ^[A-Za-z0-9._-]+$ ]]; then
    log "Invalid image tag: $tag"
    return 1
  fi

  image="$(env_value APP_IMAGE)"
  image="${image:-$DEFAULT_IMAGE}"

  if [ "$snapshot" = "yes" ]; then
    snapshot_db "$tag"
  fi

  if [ "$DEPLOY_PULL" != "never" ]; then
    log "Pulling $image:$tag"
    docker pull "$image:$tag"
  fi

  set_tag "$tag"
  log "Starting compose with APP_TAG=$tag"
  compose up -d --remove-orphans
  wait_healthy || return 1

  container="$(compose ps -q app)"
  if [ -z "$container" ]; then
    log "Compose did not report an app container."
    return 1
  fi
  running="$(docker inspect --format '{{.Config.Image}}' "$container")"
  if [ "$running" != "$image:$tag" ]; then
    log "Running image mismatch: expected $image:$tag, got $running"
    return 1
  fi

  log "Tag $tag is healthy and running the expected image."
  return 0
}

case "${1:-}" in
  ""|"-h"|"--help")
    usage
    [ "${1:-}" = "" ] && exit 2
    exit 0
    ;;
  "--rollback")
    MODE="rollback"
    TAG=""
    ;;
  *)
    MODE="deploy"
    TAG="$1"
    ;;
esac

for required in "$COMPOSE_FILE" "$ENV_FILE" "$DB_ENV_FILE" "$APP_ENV_FILE" "$DATABASE_DIR/01_schema.sql" "$DATABASE_DIR/02_seed.sql"; do
  if [ ! -f "$required" ]; then
    log "Missing required file: $required"
    exit 1
  fi
done

mkdir -p "$STATE_DIR"
current="$(cat "$STATE_DIR/current_tag" 2>/dev/null || true)"
previous="$(cat "$STATE_DIR/previous_tag" 2>/dev/null || true)"

if [ "$MODE" = "rollback" ]; then
  if [ -z "$previous" ]; then
    log "No previous tag recorded; cannot roll back."
    exit 1
  fi
  TAG="$previous"
  log "Rolling back to $TAG"
fi

if deploy_tag "$TAG" "yes"; then
  if [ "$MODE" = "rollback" ]; then
    next_previous="$current"
    next_current="$TAG"
  else
    next_previous="$current"
    next_current="$TAG"
  fi
  printf '%s\n' "$next_current" > "$STATE_DIR/current_tag"
  printf '%s\n' "$next_previous" > "$STATE_DIR/previous_tag"
  log "Deployment recorded: current=$next_current previous=$next_previous"
  exit 0
fi

log "Deployment of $TAG failed."
if [ "$MODE" != "rollback" ] && [ -n "$current" ] && [ "$current" != "$TAG" ]; then
  log "Attempting rollback to $current"
  if deploy_tag "$current" "no"; then
    printf '%s\n' "$current" > "$STATE_DIR/current_tag"
    log "Rollback to $current succeeded."
  else
    log "Rollback to $current failed; manual intervention required."
  fi
fi
exit 1
