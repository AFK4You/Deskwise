#!/usr/bin/env bash
# Deskly auf einer frischen Debian-12-VM oder einem Debian-12-LXC (Proxmox) installieren.
# Aufruf als root:  bash install.sh
# LXC-Hinweis: Container mit "nesting=1" (Optionen → Features) anlegen, sonst läuft Docker nicht.
set -euo pipefail

DIR=/opt/deskly
IMAGE=${DESKLY_IMAGE:-ghcr.io/afk4you/deskly:latest}

if ! command -v docker >/dev/null; then
  echo "==> Docker installieren"
  apt-get update
  apt-get install -y ca-certificates curl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
fi

mkdir -p "$DIR"
cd "$DIR"
curl -fsSL https://raw.githubusercontent.com/AFK4You/deskly/main/docker-compose.yml -o docker-compose.yml 2>/dev/null \
  || echo "Hinweis: docker-compose.yml bitte manuell nach $DIR kopieren (privates Repo)."

if [ ! -f .env ]; then
  echo "==> .env erzeugen"
  IP=$(hostname -I | awk '{print $1}')
  cat > .env <<EOF
PUBLIC_URL=http://${IP}:3000
SESSION_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 16)
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=$(openssl rand -base64 12)
SEED_DEMO=true
HOLIDAY_STATE=
DESKLY_IMAGE=${IMAGE}
TZ=Europe/Berlin
EOF
  chmod 600 .env
fi

echo "==> Starten"
docker compose pull app || true
docker compose up -d

echo
echo "Deskly läuft auf: $(grep PUBLIC_URL .env | cut -d= -f2)"
echo "Admin-Login:      $(grep ADMIN_EMAIL .env | cut -d= -f2) / $(grep ADMIN_PASSWORD .env | cut -d= -f2)"
echo "Update später:    cd $DIR && docker compose pull && docker compose up -d"
