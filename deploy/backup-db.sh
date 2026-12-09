#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/medicore}"
COMPOSE_FILE="$APP_DIR/docker-compose.prod.yml"
ENV_FILE="$APP_DIR/.env"
DB_ENV_FILE="$APP_DIR/db.env"
BACKUP_DIR="$APP_DIR/backups"
KEEP_DAYS="${KEEP_DAYS:-7}"

log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

umask 077
mkdir -p "$BACKUP_DIR"

if [ ! -f "$COMPOSE_FILE" ] || [ ! -f "$ENV_FILE" ] || [ ! -f "$DB_ENV_FILE" ]; then
  log "Compose or environment files are missing; skipping backup."
  exit 0
fi

compose() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" --env-file "$DB_ENV_FILE" "$@"
}

if ! compose ps --status running --services 2>/dev/null | grep -qx db; then
  log "Database container is not running; skipping backup."
  exit 0
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/db-${stamp}.dump"
log "Writing $file"
compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$file"
chmod 600 "$file"
find "$BACKUP_DIR" -type f -name '*.dump' -mtime "+$((KEEP_DAYS - 1))" -delete

log "Backup completed."
