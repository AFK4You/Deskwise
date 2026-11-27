#!/usr/bin/env bash
# Deskly auf einem frischen Debian-12/13-LXC oder einer VM (Proxmox) installieren – mit HTTPS
# über Caddy und eigenem Zertifikat.
#
# Repo nach /opt/deskly kopieren/klonen, dann als root:
#   DESKLY_DOMAIN=deskly.firma.local bash /opt/deskly/deploy/proxmox/install.sh
#
# DESKLY_DOMAIN: DNS-Name, unter dem Deskly erreichbar ist (Standard: FQDN des Containers).
# LXC-Hinweis: Container mit den Features "nesting=1" und "keyctl=1" anlegen, sonst läuft Docker nicht.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
DIR=/opt/deskly
DOMAIN=${DESKLY_DOMAIN:-$(hostname -f)}
IP=$(hostname -I | awk '{print $1}')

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
if [ ! -f docker-compose.yml ]; then
  echo "Fehler: $DIR/docker-compose.yml fehlt – bitte das Repo nach $DIR kopieren." >&2
  exit 1
fi

echo "==> HTTPS-Konfiguration (Caddy)"
for f in Caddyfile docker-compose.override.yml; do
  [ -f "$f" ] || cp "$HERE/$f" "$f"
done
[ -f certs/deskly.crt ] || bash "$HERE/make-cert.sh" "$DOMAIN" "$IP"

if [ ! -f .env ]; then
  echo "==> .env erzeugen"
  (umask 077; cat > .env <<EOF
PUBLIC_URL=https://${DOMAIN}
DOMAIN=${DOMAIN}
COMPOSE_PROFILES=https
SESSION_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 16)
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=$(openssl rand -base64 12 | tr -d '/+=')
SEED_DEMO=true
HOLIDAY_STATE=
DESKLY_IMAGE=${DESKLY_IMAGE:-ghcr.io/afk4you/deskly:latest}
TZ=Europe/Berlin
EOF
  )
fi

echo "==> Image holen oder lokal bauen"
if ! docker compose pull app 2>/dev/null; then
  echo "    Registry nicht erreichbar (privates Image?) – baue lokal"
  sed -i 's#^DESKLY_IMAGE=.*#DESKLY_IMAGE=deskly:local#' .env
  docker compose build app
fi

echo "==> Starten"
docker compose up -d

echo
echo "Deskly läuft auf: https://${DOMAIN}  (Port 80 leitet auf HTTPS weiter)"
echo "Admin-Login:      $(grep '^ADMIN_EMAIL=' .env | cut -d= -f2) / $(grep '^ADMIN_PASSWORD=' .env | cut -d= -f2)"
echo "Zertifikat:       $DIR/certs/ca.crt auf den Clients als vertrauenswürdig importieren"
