# Konfiguration

Deskwise wird über **Umgebungsvariablen** konfiguriert – bei Docker Compose in der Datei `.env` neben `docker-compose.yml` (Vorlage: [`.env.example`](../.env.example)). Die Microsoft-365-Anbindung (SSO, SCIM, Mail, Erinnerungen) wird dagegen in der Oberfläche unter *Verwaltung → Microsoft 365* eingerichtet und in der Datenbank gespeichert.

Nach Änderungen an der `.env`: `docker compose up -d` (startet geänderte Container neu).

## Pflicht

| Variable | Beispiel | Bedeutung |
|---|---|---|
| `PUBLIC_URL` | `https://deskwise.firma.de` | Öffentliche Adresse, unter der Deskwise im Browser erreichbar ist. Daraus ergeben sich SSO-Umleitungs-URI, SCIM-URL, Links in Mails und ob Cookies als `Secure` gesetzt werden. Muss im Produktivbetrieb mit `https://` beginnen. |
| `SESSION_SECRET` | `openssl rand -hex 32` | Geheimer Schlüssel für signierte Cookies und die Verschlüsselung gespeicherter Secrets (Client-Secret). **Mindestens 32 Zeichen** im Produktivbetrieb. Wird er geändert, müssen sich alle neu anmelden und das Client-Secret muss in der Verwaltung neu eingetragen werden. |
| `POSTGRES_PASSWORD` | `openssl rand -hex 16` | Passwort der Datenbank (nur Docker Compose). Nach dem ersten Start nicht mehr ändern – die Datenbank behält das ursprüngliche Passwort. |
| `DATABASE_URL` | `postgres://deskwise:…@db:5432/deskwise` | Verbindung zur PostgreSQL-Datenbank. Bei Docker Compose automatisch aus `POSTGRES_PASSWORD` gesetzt, sonst (z. B. Azure) selbst angeben. |

## Erster Admin

| Variable | Bedeutung |
|---|---|
| `ADMIN_EMAIL` | E-Mail des ersten Admins (Notfall-Admin) |
| `ADMIN_PASSWORD` | Passwort dafür (mind. 10 Zeichen empfohlen) |

Wird beim Start **nur angelegt, solange es noch keinen Admin gibt**; danach ignoriert (auch wenn die E-Mail in der Oberfläche geändert wurde). Der Notfall-Admin ist ein reines Verwaltungskonto.

## Betrieb und Sicherheit

| Variable | Standard | Bedeutung |
|---|---|---|
| `NODE_ENV` | `production` (im Image) | `production`: nur HTTPS, keine Validierungsdetails in Fehlermeldungen, `SESSION_SECRET` erforderlich. `development` nur für lokale Tests. |
| `TRUST_PROXY` | `1` | Wie vielen Reverse-Proxy-Stufen Deskwise bei `X-Forwarded-For`/`-Proto` vertraut. `1` = genau ein Proxy (Caddy, Azure-Ingress). Steht noch ein weiterer Proxy davor (z. B. Firmen-Reverse-Proxy → Caddy → Deskwise), `2`. `false`, wenn Deskwise ohne Proxy direkt erreichbar ist. Falsch gesetzt können Clients ihre IP fälschen (Login-Limits) bzw. Deskwise erkennt HTTPS nicht. |
| `SESSION_DAYS` | `30` | Wie lange eine Anmeldung gültig bleibt (Tage). |
| `LOCAL_AUTH` | `true` | `false` schaltet Anmeldung per Passwort komplett ab – auch den Notzugang für Admins. Nur setzen, wenn SSO sicher läuft. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `SCIM_DEBUG` | – | `true` protokolliert jede SCIM-Anfrage (Methode, Pfad, Inhalt – nie das Token) zur Fehlersuche. Enthält personenbezogene Daten, danach wieder entfernen. |
| `TZ` | `Europe/Berlin` | Zeitzone: bestimmt, was „heute“ ist (Screen, Serien, Erinnerungs-Uhrzeit). |
| `SOURCE_URL` | `https://github.com/AFK4You/Deskwise` | Link „Quellcode“ auf der Login-Seite und im Profil. Wer Deskwise verändert und betreibt, setzt hier sein eigenes Repository (Pflicht nach AGPL-3.0, Abschnitt 13). |

## Planung

| Variable | Standard | Bedeutung |
|---|---|---|
| `RECURRING_WEEKS_AHEAD` | `2` | **Startwert**, wie viele Wochen Serien im Voraus als Buchungen eingetragen werden. Sobald der Wert unter *Verwaltung → Serien* geändert wurde, gilt der aus der Verwaltung. |
| `SEED_DEMO` | `false` | `true` legt bei leerer Datenbank Demo-Räume, -Personen und -Buchungen an. Nur für Tests. |
| `HOLIDAY_STATE` | – | Bundesland für die Demo-Feiertage (`BW`, `BY`, `BE`, …). Echte Feiertage werden in der Verwaltung übernommen. |

## Docker Compose / Proxmox

| Variable | Standard | Bedeutung |
|---|---|---|
| `COMPOSE_PROFILES` | – | `https` startet Caddy als HTTPS-Proxy mit. |
| `DOMAIN` | – | DNS-Name für Caddy (Zertifikat, Weiterleitung von Port 80). |
| `DESKWISE_IMAGE` | `ghcr.io/afk4you/deskwise:latest` | Welches Image läuft. `deskwise:local` für ein lokal gebautes Image. |
| `APP_PORT` | `3000` | Port, auf dem die App ohne Caddy veröffentlicht wird (nur Test; mit dem Proxmox-Override wird die App gar nicht direkt veröffentlicht). |
| `DESKWISE_DOMAIN` | FQDN | nur für `deploy/proxmox/install.sh`: Name, für den das Zertifikat ausgestellt wird. |

## Datenbank (ohne Compose, z. B. Azure)

| Variable | Standard | Bedeutung |
|---|---|---|
| `DATABASE_SSL` | `false` | `true` erzwingt TLS zur Datenbank (Azure Database for PostgreSQL). |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Wo die App lauscht. |

## Microsoft Entra ID per Umgebungsvariablen (Alternative)

Normalerweise richtest du SSO in der Oberfläche ein. Die folgenden Variablen gelten nur, **solange dort kein SSO aktiviert ist** (z. B. für automatisierte Deployments):

| Variable | Bedeutung |
|---|---|
| `OIDC_ISSUER` | `https://login.microsoftonline.com/<Verzeichnis-ID>/v2.0` – immer die **mandantenspezifische** Adresse, nie `common`/`organizations` |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | Anwendungs-ID und Clientschlüssel |
| `OIDC_LABEL` | Text des Anmelde-Buttons |
| `OIDC_ALLOWED_DOMAINS` | erlaubte E-Mail-Domains, kommagetrennt |
| `OIDC_ADMIN_ROLE` / `OIDC_USER_ROLE` | Werte der App-Rollen (Standard `Admin` / `User`) |

## Beispiel `.env` (Proxmox, öffentlich mit Let's Encrypt)

```ini
PUBLIC_URL=https://deskwise.firma.de
DOMAIN=deskwise.firma.de
COMPOSE_PROFILES=https
SESSION_SECRET=<openssl rand -hex 32>
POSTGRES_PASSWORD=<openssl rand -hex 16>
ADMIN_EMAIL=notfall-admin@firma.de
ADMIN_PASSWORD=<langes zufälliges Passwort>
SEED_DEMO=false
DESKWISE_IMAGE=deskwise:local
TZ=Europe/Berlin
```

Die Datei enthält Secrets: Rechte `600`, nicht ins Git-Repository einchecken.
