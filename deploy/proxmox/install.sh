#!/usr/bin/env bash
# Deskwise auf einem frischen Debian-12/13-LXC oder einer VM (Proxmox) installieren – mit HTTPS
# über Caddy und eigenem Zertifikat.
#
# Repo nach /opt/deskwise kopieren/klonen, dann als root:
#   DESKWISE_DOMAIN=deskwise.firma.local bash /opt/deskwise/deploy/proxmox/install.sh
#
# DESKWISE_DOMAIN: DNS-Name, unter dem Deskwise erreichbar ist (Standard: FQDN des Containers).
# DESKWISE_DEMO=true: Demo-Räume, -Personen und -Buchungen anlegen (nur für Tests).
# LXC-Hinweis: Container mit den Features "nesting=1" und "keyctl=1" anlegen, sonst läuft Docker nicht.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
DIR=/opt/deskwise
DOMAIN=${DESKWISE_DOMAIN:-$(hostname -f)}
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
[ -f certs/deskwise.crt ] || bash "$HERE/make-cert.sh" "$DOMAIN" "$IP"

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
SEED_DEMO=${DESKWISE_DEMO:-false}
HOLIDAY_STATE=
DESKWISE_IMAGE=${DESKWISE_IMAGE:-ghcr.io/afk4you/deskwise:latest}
TZ=Europe/Berlin
EOF
  )
fi

echo "==> Image holen oder lokal bauen"
if ! docker compose pull app 2>/dev/null; then
  echo "    Registry nicht erreichbar (privates Image?) – baue lokal"
  sed -i 's#^DESKWISE_IMAGE=.*#DESKWISE_IMAGE=deskwise:local#' .env
  docker compose build app
fi

echo "==> Starten"
docker compose up -d

echo
echo "Deskwise läuft auf: https://${DOMAIN}  (Port 80 leitet auf HTTPS weiter)"
echo "Admin-Login:      $(grep '^ADMIN_EMAIL=' .env | cut -d= -f2) / $(grep '^ADMIN_PASSWORD=' .env | cut -d= -f2)"
echo "Zertifikat:       $DIR/certs/ca.crt auf den Clients als vertrauenswürdig importieren"
