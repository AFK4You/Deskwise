# Betrieb

Laufender Betrieb einer Docker-Compose-Installation (z. B. auf Proxmox) in `/opt/deskwise`. Für Azure siehe [azure.md](azure.md). Alle Befehle als root im Verzeichnis `/opt/deskwise`.

## Inhalt

- [Überblick](#überblick)
- [Status prüfen](#status-prüfen)
- [Updates](#updates)
- [Backup und Wiederherstellung](#backup-und-wiederherstellung)
- [Logs](#logs)
- [Zertifikate](#zertifikate)
- [Notfälle](#notfälle)
- [Wartung des Hosts](#wartung-des-hosts)
- [Fehlersuche](#fehlersuche)

## Überblick

| Container | Aufgabe | Daten |
|---|---|---|
| `app` | Deskwise (API, Weboberfläche, Hintergrundjobs) | keine – schreibgeschützt |
| `db` | PostgreSQL 16 | Volume `<projekt>_db` |
| `caddy` | HTTPS, Zertifikate, Weiterleitung von Port 80 | Volume `<projekt>_caddy` (Let's-Encrypt-Zertifikate) |

Dateien in `/opt/deskwise`, die zur **Installation** gehören und bei Updates erhalten bleiben müssen: `.env`, `Caddyfile`, `docker-compose.override.yml`, ggf. `certs/`. Alles andere ist Code aus dem Repository.

Hintergrundjobs in der App: Serien fortschreiben und Plätze nachrücken lassen (stündlich), abgelaufene Sitzungen löschen (stündlich), Erinnerungs- und Konflikt-Mails (alle 5 Minuten), Löschfristen anwenden (täglich, siehe [administration.md](administration.md#datenschutz-und-löschfristen)), Profilbilder abgleichen (täglich, wenn eingeschaltet).

## Status prüfen

```bash
docker compose ps                                  # alle drei "Up", app und db "healthy"
curl -fsS https://<deine-adresse>/api/health       # {"ok":true} – prüft auch die Datenbank
```

`/api/health` eignet sich für ein externes Monitoring (Uptime Kuma, Zabbix, …). Es ist ohne Login erreichbar und gibt nichts preis.

## Updates

Datenbank-Migrationen laufen beim Start automatisch (mit Sperre, auch bei mehreren Instanzen). **Vorher ein Backup machen** – Migrationen lassen sich nicht automatisch zurückdrehen.

**Mit Image aus der Registry** (`DESKWISE_IMAGE=ghcr.io/…`):

```bash
docker compose pull && docker compose up -d
```

**Lokal gebautes Image** (`DESKWISE_IMAGE=deskwise:local`): neuen Code nach `/opt/deskwise` bringen, ohne `.env`, `Caddyfile`, `docker-compose.override.yml` und `certs/` zu überschreiben, z. B. von einem Rechner mit Repo-Zugriff:

```bash
git archive --format=tar origin/main | ssh root@<host> 'tar -C /opt/deskwise -xf -'
ssh root@<host> 'cd /opt/deskwise && docker compose build app && docker compose up -d && docker image prune -f'
```

Danach Status prüfen. Die Basis-Images (Node, PostgreSQL, Caddy) werden beim `build` bzw. mit `docker compose pull db caddy` aktualisiert – das regelmäßig mitmachen, damit Sicherheitsupdates ankommen.

**PostgreSQL-Hauptversion** (16 → 17) nicht einfach durch Ändern des Image-Tags wechseln: Dump erstellen, neues Volume, Dump einspielen.

## Backup und Wiederherstellung

**Datenbank sichern** (alles Wichtige steckt in der Datenbank – auch die Microsoft-365-Einstellungen):

```bash
docker compose exec -T db pg_dump -U deskwise -Fc deskwise > /root/deskwise-$(date +%F).dump
```

Zusätzlich die `.env` sichern – ohne `SESSION_SECRET` lässt sich das gespeicherte Client-Secret nicht mehr entschlüsseln (es müsste dann neu eingetragen werden). Ein Proxmox-Backup (vzdump) des LXC sichert beides; für eine garantiert konsistente Datenbank ist der `pg_dump` trotzdem sinnvoll, z. B. täglich per Cron:

```bash
# /etc/cron.d/deskwise-backup
15 2 * * * root cd /opt/deskwise && docker compose exec -T db pg_dump -U deskwise -Fc deskwise > /var/backups/deskwise-$(date +\%u).dump
```

(behält 7 Tage, einen pro Wochentag)

**Aufbewahrung der Backups und Löschkonzept:** Deskwise löscht alte Buchungen und inaktive Benutzer nach den Fristen unter *Verwaltung → Datenschutz*. In Backups bleiben diese Daten erhalten, bis die Backups selbst ablaufen – deren Aufbewahrungszeit (Proxmox/PBS, Dumps) gehört deshalb ins Löschkonzept und sollte nicht länger sein als nötig.

**Wiederherstellen:**

```bash
docker compose stop app
docker compose exec -T db dropdb -U deskwise deskwise
docker compose exec -T db createdb -U deskwise deskwise
docker compose exec -T db pg_restore -U deskwise -d deskwise --no-owner < /root/deskwise-2026-11-27.dump
docker compose start app
```

## Logs

```bash
docker compose logs -f app            # Deskwise (JSON, eine Zeile pro Ereignis)
docker compose logs -f caddy          # Zertifikate, Proxy
docker compose logs app --since 1h | grep '"login failed"'   # fehlgeschlagene Anmeldungen (E-Mail, IP)
```

Wichtige Meldungen der App:

| Meldung | Bedeutung |
|---|---|
| `migration applied: …` | Datenbank-Update beim Start |
| `admin user created` | Notfall-Admin angelegt (nur bei leerer Admin-Liste) |
| `login failed` | falsches Passwort oder unbekannte E-Mail (mit IP) |
| `oidc login failed` | Microsoft-Anmeldung abgelehnt (Grund: `state`, `callback`, `domain`, `unknown_user`, `inactive`) |
| `weekly reminder for …: x/y mails sent` | Wochen-Erinnerung verschickt |
| `photos: x/y users with photo …` | täglicher Abgleich der Profilbilder |
| `retention: deleted …` | tägliches Löschen nach den Fristen (Anzahl Buchungen, Feiertage, Benutzer) |
| `… mail to … failed` | Mailversand fehlgeschlagen (Graph-Fehler im Text) |
| `scim request` / `scim response` | nur mit `SCIM_DEBUG=true` |

Docker begrenzt die Log-Größe standardmäßig nicht. Für Dauerbetrieb in `/etc/docker/daemon.json` z. B. `{"log-driver":"local","log-opts":{"max-size":"20m","max-file":"5"}}` setzen und Docker neu starten.

## Zertifikate

- **Let's Encrypt** (öffentlicher Name): Caddy holt und erneuert das Zertifikat automatisch. Voraussetzung: Ports 80 und 443 sind aus dem Internet erreichbar.
- **Eigene CA** (intern): Server-Zertifikat gilt 825 Tage. Erneuern siehe [deploy/proxmox/README.md](../deploy/proxmox/README.md#6-zertifikat-erneuern).

## Notfälle

**Admin-Passwort vergessen** – neues Passwort direkt in der Datenbank setzen (`NEUES-PASSWORT` ersetzen, mind. 10 Zeichen):

```bash
HASH=$(docker compose exec -T app node --input-type=module -e \
  'const {hashPassword}=await import("/app/server/dist/auth.js");console.log(await hashPassword(process.argv[1]));process.exit(0)' 'NEUES-PASSWORT')
docker compose exec -T db psql -U deskwise -d deskwise -c "update users set password_hash='$HASH' where email='admin@firma.de'"
```

**Konto nach zu vielen Fehlversuchen gesperrt** – die Sperre endet nach 15 Minuten von selbst; sofort aufheben: `docker compose restart app`.

**Microsoft-Login falsch eingerichtet / Entra nicht erreichbar** – mit dem Notfall-Admin über „Notfallzugang für Administratoren“ auf der Login-Seite anmelden und unter *Verwaltung → Microsoft 365* korrigieren.

**Verdacht auf Missbrauch**:

1. Sessions aller Benutzer beenden: `docker compose exec -T db psql -U deskwise -d deskwise -c "delete from sessions"`
2. API-Keys und SCIM-Tokens unter *Verwaltung* löschen und neu erzeugen.
3. Bei Verdacht auf ein kompromittiertes `SESSION_SECRET`: neues setzen (`openssl rand -hex 32`), `docker compose up -d`, Client-Secret in der Verwaltung neu eintragen.
4. Logs sichern (`docker compose logs app > /root/deskwise-incident.log`).

## Wartung des Hosts

Empfehlungen für den LXC/die VM, auf der Deskwise läuft:

- **Automatische Sicherheitsupdates**: `apt install unattended-upgrades` (Debian aktiviert dann die Security-Updates).
- **SSH nur mit Schlüssel**: in `/etc/ssh/sshd_config` `PasswordAuthentication no` und `PermitRootLogin prohibit-password`.
- **Nur 80/443 nach außen** weiterleiten; SSH und PostgreSQL nie.
- Docker selbst über das Docker-APT-Repository aktuell halten (`apt upgrade`).
- Weitere Punkte: Checkliste in [SECURITY.md](../SECURITY.md#checkliste-für-den-betrieb).

## Fehlersuche

| Problem | Ursache / Lösung |
|---|---|
| Weiße Seite bzw. Fehlerseite „nur über HTTPS erreichbar“ | Aufruf über `http://` oder der Proxy setzt `X-Forwarded-Proto` nicht → über `https://` aufrufen, `TRUST_PROXY` prüfen |
| App startet nicht: `SESSION_SECRET must be set …` | `SESSION_SECRET` fehlt oder hat weniger als 32 Zeichen |
| App startet nicht: Datenbankfehler | `docker compose logs db`; `POSTGRES_PASSWORD` nach dem ersten Start geändert? |
| Login: „Zu viele Fehlversuche“ | Kontosperre (15 Min.) oder IP-Limit (10/Min.); siehe [Notfälle](#notfälle) |
| Alle Benutzer teilen sich ein Login-Limit | Deskwise sieht nur die Proxy-IP → `TRUST_PROXY` erhöhen (Anzahl der Proxys vor der App) |
| Caddy bekommt kein Zertifikat | DNS-Name zeigt nicht auf die öffentliche IP oder Port 80/443 nicht weitergeleitet; `docker compose logs caddy` |
| Office-Screen fragt ständig nach dem Key | Key wurde gelöscht oder der Browser löscht seinen Speicher (privates Fenster/Kiosk-Profil ohne Speicher) |
| Microsoft-Login, SCIM, Mail | [entra.md → Fehlersuche](entra.md#fehlersuche) |
