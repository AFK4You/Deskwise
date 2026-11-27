#!/usr/bin/env bash
# Eigene kleine CA + Server-Zertifikat für Deskly erzeugen (bzw. erneuern).
#
#   bash make-cert.sh <dns-name> [ip-adresse] [weitere-namen...]
#
# Legt in ./certs ab:
#   ca.crt / ca.key         eigene CA (10 Jahre, wird beim Erneuern wiederverwendet)
#   deskly.crt / deskly.key Server-Zertifikat (825 Tage – Maximum, das Apple-Geräte akzeptieren)
#
# ca.crt auf den Clients als vertrauenswürdige Stammzertifizierungsstelle importieren,
# dann verschwindet die Zertifikatswarnung im Browser. Nach dem Erneuern: docker compose restart caddy
set -euo pipefail

DOMAIN=${1:?Aufruf: make-cert.sh <dns-name> [ip-adresse] [weitere-namen...]}
IP=${2:-}
shift $(( $# >= 2 ? 2 : 1 ))

SAN="DNS:${DOMAIN}"
SHORT=${DOMAIN%%.*}
[ "$SHORT" != "$DOMAIN" ] && SAN="${SAN},DNS:${SHORT}"
[ -n "$IP" ] && SAN="${SAN},IP:${IP}"
for name in "$@"; do SAN="${SAN},DNS:${name}"; done

mkdir -p certs
chmod 700 certs
cd certs

if [ ! -f ca.key ]; then
  echo "==> Eigene CA erzeugen"
  openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 3650 \
    -keyout ca.key -out ca.crt \
    -subj "/CN=Deskly CA (${DOMAIN})/O=Deskly" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
fi

echo "==> Server-Zertifikat für ${SAN}"
openssl req -newkey rsa:2048 -nodes -keyout deskly.key -out deskly.csr \
  -subj "/CN=${DOMAIN}/O=Deskly" 2>/dev/null
cat > deskly.ext <<EOF
subjectAltName=${SAN}
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
EOF
openssl x509 -req -in deskly.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -days 825 -sha256 -extfile deskly.ext -out deskly.crt 2>/dev/null
rm -f deskly.csr deskly.ext
chmod 600 ./*.key
chmod 644 ./*.crt

openssl verify -CAfile ca.crt deskly.crt >/dev/null
echo "    gültig bis: $(openssl x509 -in deskly.crt -noout -enddate | cut -d= -f2)"
