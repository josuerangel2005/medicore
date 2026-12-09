#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root (sudo)." >&2
  exit 1
fi

APP_DIR="${APP_DIR:-/opt/medicore}"
DEFAULT_IMAGE="ghcr.io/josuerangel2005/medicore/app"
DEPLOY_USER="${SUDO_USER:-root}"
export DEBIAN_FRONTEND=noninteractive

log() { printf '[bootstrap] %s\n' "$*"; }

log "Installing base packages."
echo "iptables-persistent iptables-persistent/autosave_v4 boolean true" | debconf-set-selections
echo "iptables-persistent iptables-persistent/autosave_v6 boolean true" | debconf-set-selections
apt-get update
apt-get install -y \
  ca-certificates \
  curl \
  gnupg \
  iptables \
  iptables-persistent \
  netfilter-persistent \
  unattended-upgrades \
  util-linux

log "Installing Docker from the official repository."
install -m 0755 -d /etc/apt/keyrings
if [ ! -f /etc/apt/keyrings/docker.asc ]; then
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
fi
# shellcheck disable=SC1091
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
usermod -aG docker "$DEPLOY_USER" || true

log "Creating $APP_DIR."
install -d -m 0750 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$APP_DIR" "$APP_DIR/state" "$APP_DIR/database"
install -d -m 0700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$APP_DIR/backups"

make_env() {
  local example="$1" target="$2"
  if [ -f "$target" ]; then
    return 0
  fi
  if [ -f "$example" ]; then
    install -m 0600 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$example" "$target"
  fi
}

make_env "$APP_DIR/.env.example" "$APP_DIR/.env"
make_env "$APP_DIR/app.env.example" "$APP_DIR/app.env"
make_env "$APP_DIR/db.env.example" "$APP_DIR/db.env"

if [ ! -f "$APP_DIR/.env" ]; then
  cat > "$APP_DIR/.env" <<EOF
APP_IMAGE=$DEFAULT_IMAGE
APP_DOMAIN=
APP_TAG=
SMOKE_API_URL=
SMOKE_FRONT_URL=
EOF
fi
if [ ! -f "$APP_DIR/app.env" ]; then
  cat > "$APP_DIR/app.env" <<'EOF'
NODE_ENV=production
PORT=3000
JWT_SECRET=
ADMIN_USER=admin
ADMIN_PASS=
ADMIN_EMAIL=
APP_PUBLIC_URL=
CORS_ORIGIN=
ALLOW_RESET_DEMO=false
CLOUDINARY_URL=
CLOUDINARY_FOLDER=medicore
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_REQUIRE_TLS=true
SMTP_USER=
SMTP_APP_PASSWORD=
SMTP_FROM=
SMTP_FROM_NAME=MediCore HIS
EOF
fi
if [ ! -f "$APP_DIR/db.env" ]; then
  cat > "$APP_DIR/db.env" <<'EOF'
POSTGRES_DB=medicore_his
POSTGRES_USER=medicore
POSTGRES_PASSWORD=
EOF
fi
chown "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR/.env" "$APP_DIR/app.env" "$APP_DIR/db.env"
chmod 600 "$APP_DIR/.env" "$APP_DIR/app.env" "$APP_DIR/db.env"

if ! swapon --show | grep -q .; then
  log "Adding a 2 GiB swap file."
  if ! fallocate -l 2G /swapfile 2>/dev/null; then
    dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  fi
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

add_accept() {
  local port="$1"
  if ! iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    iptables -I INPUT -p tcp --dport "$port" -j ACCEPT
  fi
}
add_accept 22
add_accept 80
add_accept 443
if command -v ip6tables >/dev/null 2>&1; then
  if ! ip6tables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null; then
    ip6tables -I INPUT -p tcp --dport 80 -j ACCEPT || true
  fi
  if ! ip6tables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null; then
    ip6tables -I INPUT -p tcp --dport 443 -j ACCEPT || true
  fi
fi
netfilter-persistent save

for script in auto-deploy.sh deploy.sh smoke-test.sh backup-db.sh; do
  if [ -f "$APP_DIR/$script" ]; then
    chmod 0755 "$APP_DIR/$script"
  fi
done

log "Installing systemd units."
cat > /etc/systemd/system/medicore-auto-deploy.service <<UNIT
[Unit]
Description=MediCore automatic deployment from GHCR
After=docker.service network-online.target
Requires=docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=root
Environment=APP_DIR=$APP_DIR
ExecCondition=/usr/bin/test -x $APP_DIR/auto-deploy.sh
ExecStart=$APP_DIR/auto-deploy.sh
Nice=10
UNIT

cat > /etc/systemd/system/medicore-auto-deploy.timer <<'UNIT'
[Unit]
Description=Run the MediCore auto-deploy check every five minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
AccuracySec=1s
Persistent=true
Unit=medicore-auto-deploy.service

[Install]
WantedBy=timers.target
UNIT

cat > /etc/systemd/system/medicore-backup.service <<UNIT
[Unit]
Description=Back up the MediCore PostgreSQL database
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=root
Environment=APP_DIR=$APP_DIR
ExecCondition=/usr/bin/test -x $APP_DIR/backup-db.sh
ExecStart=$APP_DIR/backup-db.sh
Nice=10
UNIT

cat > /etc/systemd/system/medicore-backup.timer <<'UNIT'
[Unit]
Description=Daily MediCore database backup

[Timer]
OnCalendar=*-*-* 03:15:00
Persistent=true
RandomizedDelaySec=15m

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable --now medicore-auto-deploy.timer
systemctl enable --now medicore-backup.timer
systemctl enable --now unattended-upgrades || true

log "Bootstrap complete."
log "Next: edit $APP_DIR/db.env, $APP_DIR/app.env and $APP_DIR/.env, then run $APP_DIR/deploy.sh <tag>."
