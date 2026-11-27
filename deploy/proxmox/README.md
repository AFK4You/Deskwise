# Deployment auf Proxmox (intern, HTTPS mit eigenem Zertifikat)

Deskwise läuft als drei Container per Docker Compose: App, PostgreSQL und Caddy als HTTPS-Proxy. Caddy nutzt ein selbst erzeugtes Zertifikat (eigene kleine CA), damit funktioniert HTTPS auch in internen Netzen ohne öffentlichen DNS-Namen bzw. Let's Encrypt. Über reines HTTP ist Deskwise bewusst nicht nutzbar – Port 80 leitet nur auf HTTPS weiter.

## 1. LXC anlegen

| Einstellung | Wert |
|---|---|
| Template | `debian-13-standard` (oder `debian-12-standard`) |
| CPU / RAM / Disk | 2 Kerne · 2 GB RAM + 1 GB Swap (für den lokalen Image-Build) · 16 GB |
| Features | **nesting=1, keyctl=1** (sonst startet Docker im unprivilegierten LXC nicht) |
| Netzwerk | feste IP, DNS-Eintrag für den gewünschten Namen (z. B. `deskwise.firma.local`) |

Per Shell auf dem Proxmox-Host (IDs/Storage/Netz anpassen; `keyctl` darf nur `root@pam` setzen, nicht ein API-Token):

```bash
pct create 120 local:vztmpl/debian-13-standard_13.6-1_amd64.tar.zst --hostname deskwise \
  --cores 2 --memory 2048 --swap 1024 --rootfs local-zfs:16 \
  --net0 name=eth0,bridge=vmbr0,ip=10.0.0.31/24,gw=10.0.0.1 \
  --features nesting=1,keyctl=1 --unprivileged 1 --onboot 1 --start 1
```

## 2. Repo in den Container kopieren

Das komplette Repo nach `/opt/deskwise` (z. B. `git clone` mit Deploy-Key oder per `tar`/`scp` von einem Rechner mit Zugriff). Eine `.env` wird nicht mitkopiert.

## 3. Installieren

```bash
DESKWISE_DOMAIN=deskwise.firma.local bash /opt/deskwise/deploy/proxmox/install.sh
```

Das Skript

- installiert Docker,
- legt `Caddyfile` und `docker-compose.override.yml` in `/opt/deskwise` ab,
- erzeugt mit `make-cert.sh` eine eigene CA und ein Server-Zertifikat für den DNS-Namen, den Kurznamen und die IP (`/opt/deskwise/certs/`),
- erzeugt eine `.env` mit zufälligen Secrets und einem Notfall-Admin (Demo-Daten nur mit `DESKWISE_DEMO=true`),
- holt das Image von `ghcr.io/afk4you/deskwise` – ist das (private) Image nicht erreichbar, wird es lokal gebaut (`DESKWISE_IMAGE=deskwise:local`),
- startet alles und gibt URL und Login aus.

Für ghcr bei privatem Repo vorher einmalig anmelden (Personal access token *classic* mit Scope `read:packages`):

```bash
echo <TOKEN> | docker login ghcr.io -u <github-user> --password-stdin
```

## 4. Zertifikat auf den Clients vertrauen

`/opt/deskwise/certs/ca.crt` auf die Clients kopieren und als **vertrauenswürdige Stammzertifizierungsstelle** importieren:

- **Windows:** Doppelklick → Zertifikat installieren → Lokaler Computer → „Vertrauenswürdige Stammzertifizierungsstellen“ (oder per GPO verteilen)
- **macOS:** Schlüsselbundverwaltung → System → `ca.crt` hineinziehen → Doppelklick → „Immer vertrauen“
- **Firefox:** Einstellungen → Datenschutz & Sicherheit → Zertifikate anzeigen → Zertifizierungsstellen → Importieren
- **iOS/Android:** Profil bzw. CA-Zertifikat installieren und (iOS) unter Info → Zertifikatsvertrauenseinstellungen aktivieren

Ohne Import zeigt der Browser eine Zertifikatswarnung, Deskwise funktioniert nach dem Bestätigen trotzdem.

## 5. Updates

Mit `ghcr`-Image:

```bash
cd /opt/deskwise && docker compose pull && docker compose up -d
```

Lokal gebautes Image: neuen Code nach `/opt/deskwise` kopieren (`.env`, `Caddyfile`, `docker-compose.override.yml` und `certs/` bleiben erhalten), dann:

```bash
cd /opt/deskwise && docker compose build app && docker compose up -d
```

Datenbank-Migrationen laufen beim Start automatisch.

## 6. Zertifikat erneuern

Das Server-Zertifikat gilt 825 Tage (Maximum für Apple-Geräte), die CA 10 Jahre. Erneuern – die CA bleibt dabei gleich, Clients müssen nichts neu importieren:

```bash
cd /opt/deskwise && bash deploy/proxmox/make-cert.sh deskwise.firma.local 10.0.0.31 && docker compose restart caddy
```

## 7. Backup

```bash
docker compose exec -T db pg_dump -U deskwise -Fc deskwise > /root/deskwise-$(date +%F).dump
```

Zusätzlich greift das normale Proxmox-Backup (vzdump) des LXC. Tägliches Backup per Cron und Wiederherstellung: [docs/betrieb.md](../../docs/betrieb.md#backup-und-wiederherstellung).

## Öffentlich erreichbar mit Let's Encrypt

Für Homeoffice/mobil ohne VPN und für SCIM aus Entra ID muss Deskwise aus dem Internet mit einem öffentlich vertrauenswürdigen Zertifikat erreichbar sein.

1. Öffentlichen DNS-Namen (z. B. `deskwise.firma.de` oder ein DynDNS-Name) auf die öffentliche IP zeigen lassen.
2. In der Firewall **Port 443 und 80** an den LXC weiterleiten (80 braucht Let's Encrypt zur Bestätigung und für die Weiterleitung auf HTTPS). **Nichts sonst** weiterleiten.
3. In `/opt/deskwise`:

   ```bash
   cat > Caddyfile <<'EOF'
   {$DOMAIN} {
   	reverse_proxy app:3000
   	header -Server
   }
   EOF
   sed -i 's#^DOMAIN=.*#DOMAIN=deskwise.firma.de#; s#^PUBLIC_URL=.*#PUBLIC_URL=https://deskwise.firma.de#' .env
   docker compose up -d
   ```

   Die `docker-compose.override.yml` bleibt; sie bindet das Caddyfile ein und veröffentlicht die App nicht direkt. `certs/` wird nicht mehr gebraucht.
4. `docker compose logs caddy` sollte `certificate obtained successfully` zeigen.

**Intern unter demselben Namen**: Viele Firewalls leiten Anfragen aus dem LAN an die eigene öffentliche IP nicht zurück (NAT-Reflection). Dann im internen DNS (z. B. Pi-hole, Windows-DNS) einen Eintrag `deskwise.firma.de → <interne IP des LXC>` anlegen – das Let's-Encrypt-Zertifikat gilt auch intern, und die echten Client-IPs bleiben sichtbar.

## Host absichern

```bash
apt install -y unattended-upgrades                         # automatische Sicherheitsupdates
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl reload ssh                                       # SSH nur noch mit Schlüssel
```

Weitere Punkte: [docs/betrieb.md](../../docs/betrieb.md#wartung-des-hosts) und die Checkliste in [SECURITY.md](../../SECURITY.md#checkliste-für-den-betrieb).
