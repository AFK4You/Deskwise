# Test-Deployment auf Proxmox

Deskly läuft als zwei Container (App + PostgreSQL) per Docker Compose. Auf Proxmox am einfachsten in einem **Debian-12-LXC** oder einer kleinen VM.

## 1. Container/VM anlegen

| Einstellung | Wert |
|---|---|
| Template | `debian-12-standard` |
| CPU / RAM / Disk | 2 Kerne · 1–2 GB · 8 GB |
| Features (nur LXC) | **nesting=1** (sonst startet Docker nicht), unprivilegiert ist ok |
| Netzwerk | DHCP oder feste IP im Firmennetz |

Per Shell auf dem Proxmox-Host (IDs/Storage anpassen):

```bash
pct create 120 local:vztmpl/debian-12-standard_12.7-1_amd64.tar.zst --hostname deskly --cores 2 --memory 2048 --rootfs local-lvm:8 --net0 name=eth0,bridge=vmbr0,ip=dhcp --features nesting=1 --unprivileged 1 --start 1
```

## 2. Zugang zum Container-Image

Das Image wird von GitHub Actions bei jedem Push auf `main` gebaut und nach `ghcr.io/afk4you/deskly` gepusht. Solange das Repo privat ist, ist auch das Image privat – im LXC einmalig anmelden (GitHub → Settings → Developer settings → Personal access token *classic* mit Scope `read:packages`):

```bash
echo <TOKEN> | docker login ghcr.io -u <github-user> --password-stdin
```

Alternative ohne Registry: Repo klonen und lokal bauen (`docker compose build`).

## 3. Installieren

`install.sh` und `docker-compose.yml` nach `/opt/deskly` kopieren, dann:

```bash
bash /opt/deskly/install.sh
```

Das Skript installiert Docker, erzeugt eine `.env` mit zufälligen Secrets, Demo-Daten und einem Admin-Login und startet alles. Login-Daten werden am Ende ausgegeben.

## 4. Updates

```bash
cd /opt/deskly && docker compose pull && docker compose up -d
```

Datenbank-Migrationen laufen beim Start automatisch.

## 5. Backup

```bash
docker compose exec -T db pg_dump -U deskly deskly | gzip > deskly-$(date +%F).sql.gz
```

Zusätzlich greift natürlich das normale Proxmox-Backup (vzdump) des LXC.

## HTTPS / Zugriff von außen (optional)

Für einen Test von außen ohne VPN: DNS-Name auf die öffentliche IP zeigen lassen, Ports 80/443 an den LXC weiterleiten, in `.env` `DOMAIN=` und `PUBLIC_URL=https://…` setzen und mit Caddy starten (holt automatisch ein Let's-Encrypt-Zertifikat):

```bash
docker compose --profile https up -d
```
