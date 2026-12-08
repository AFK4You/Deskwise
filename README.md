# Deskwise

**Arbeitsplatz- und Anwesenheitsplanung für hybride Teams.** Wer ist wann im Büro, im Homeoffice oder im Urlaub, und welcher Platz ist frei? Deskwise zeigt es auf einen Blick, bucht Plätze ohne Doppelbelegung und hängt die Tagesbelegung auf einen Bildschirm im Büro. Anmeldung, Benutzerverwaltung und E-Mails laufen auf Wunsch komplett über Microsoft Entra ID und Microsoft 365.

![Wochenansicht: wer ist wann im Büro, Homeoffice oder Urlaub](docs/screenshot-week.png)

## Inhalt

- [Funktionen](#funktionen)
- [Rollen und Rechte](#rollen-und-rechte)
- [Schnellstart (Test auf dem eigenen Rechner)](#schnellstart-test-auf-dem-eigenen-rechner)
- [Betrieb: welche Anleitung passt?](#betrieb-welche-anleitung-passt)
- [Dokumentation](#dokumentation)
- [Technik und Architektur](#technik-und-architektur)
- [Sicherheit](#sicherheit)
- [Entwicklung](#entwicklung)
- [Mitmachen](#mitmachen)
- [Lizenz](#lizenz)

## Funktionen

### Planung

- **Wochenübersicht** aller Mitarbeitenden (Mo–Fr) mit KW-Navigation (auch per ← / →), die eigene Zeile steht immer oben
- Status **Büro** (immer mit Platz), **Homeoffice**, **Urlaub**, **Außer Haus**, **Abwesend**, **Schule**, **Feiertag**, **Unbekannt**
- **Halbe Tage**: Vormittag und Nachmittag getrennt, z. B. vormittags Homeoffice, nachmittags Büro
- **Mehrere Tage auf einmal** setzen und **wöchentlich wiederholen** (Serien, Übersicht unter „Serien“)
- **Einträge löschen**: danach gilt wieder die Serie bzw. der Feiertag, sonst ist der Tag leer
- Filter nach Team, Suche, Sortierung (alphabetisch, nach Team, Büro-Tage zuerst), Zähler „x im Büro · y frei“ je Tag
- **Live-Updates**: Änderungen anderer erscheinen sofort, ohne Neuladen
- **Hell, dunkel oder wie das System** – umschaltbar oben rechts

### Plätze

- **Räume und Plätze** mit Live-Belegung; die Datenbank verhindert Doppelbuchungen eines Platzes garantiert
- **Raumansicht**: welcher Platz ist wann frei, direkt aus der Ansicht buchen
- **Stammplatz** im Profil: wird beim Buchen von „Büro“ vorausgewählt; ist er belegt, sagt Deskwise von wem
- **Büro nur mit Platz**: wer ins Büro kommt, hat einen Platz – ist keiner frei, lässt sich „Büro“ nicht wählen
- **Serien mit festem Platz**: ist der Platz an einem Tag schon vergeben (z. B. durch eine ältere Serie), bleibt der Tag leer und markiert, die Person bekommt eine Mail und wird automatisch eingetragen, sobald der Platz frei wird
- **Profilbilder** aus Entra ID in Wochenübersicht, Kopfzeile, Verwaltung und auf dem Office-Screen (optional)

### Office-Screen

- **`/screen`**: Vollbildanzeige „Heute im Büro“ für einen Bildschirm im Hochformat (9:16) – alphabetisch, mit Profilbild, Raum und Platz, Vormittag/Nachmittag, großer Uhr
- ohne Benutzer-Login, per **API-Key** aus der Verwaltung; passt die Schriftgröße automatisch an die Anzahl der Personen an

### Verwaltung

- Benutzer, Teams, Räume & Plätze, Feiertage (gesetzliche Feiertage je Bundesland per Klick), API-Keys
- **Reine Verwaltungskonten** (z. B. Notfall-Admin): dürfen verwalten, erscheinen aber nicht in der Planung
- **Datenschutz**: einstellbare Löschfristen – alte Buchungen und ausgeschiedene Benutzer werden automatisch endgültig gelöscht

### Microsoft Entra ID & Microsoft 365

- **Anmeldung per SSO** (OpenID Connect); lokale Passwörter bleiben nur als Notzugang für Admins
- **Benutzer-Provisioning per SCIM**: Entra legt Benutzer an, aktualisiert Name und Team (Abteilung) und deaktiviert sie
- **Rechte über App-Rollen**: *User* = erscheint in der Planung, *Admin* = darf verwalten
- **E-Mails über Microsoft Graph** (kein SMTP): Wochen-Erinnerung an fehlende Einträge, Hinweis bei Platzkonflikten
- Alles wird in der Oberfläche eingerichtet (*Verwaltung → Microsoft 365*), inklusive Verbindungstest und Test-Mail

## Rollen und Rechte

| Rolle | Darf | Erscheint in der Planung |
|---|---|---|
| **Benutzer** | eigene Einträge, Serien und Stammplatz pflegen, alle Einträge sehen | ja |
| **Admin** | zusätzlich alle Einträge bearbeiten und die Verwaltung nutzen | ja |
| **Reines Verwaltungskonto** | wie Admin, aber ohne eigene Planung (z. B. Notfall-Admin, IT) | nein |
| **Office-Screen** (API-Key) | nur die heutige Büro-Belegung lesen | – |

Mit Entra ID kommen die Rollen aus den App-Rollen der Unternehmensanwendung, siehe [docs/entra.md](docs/entra.md).

## Schnellstart (Test auf dem eigenen Rechner)

Voraussetzung: Docker mit Compose. Für einen schnellen Test mit Demo-Daten:

```bash
git clone https://github.com/AFK4You/Deskwise.git && cd Deskwise
cat > .env <<EOF
PUBLIC_URL=http://localhost:3000
SESSION_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 16)
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=admin12345
SEED_DEMO=true
DESKWISE_IMAGE=deskwise:local
NODE_ENV=development
EOF
docker compose up -d --build
```

Dann http://localhost:3000 öffnen und mit `admin@example.com` / `admin12345` anmelden; die Demo-Benutzer (z. B. `anna.berger@example.com`) haben das Passwort `demo1234`.

`NODE_ENV=development` ist nur für diesen lokalen Test nötig: im Produktivbetrieb liefert Deskwise ausschließlich über HTTPS aus (siehe unten).

## Betrieb: welche Anleitung passt?

| Situation | Anleitung |
|---|---|
| Eigener Server/Proxmox, **nur intern** erreichbar, ohne öffentlichen DNS-Namen | [deploy/proxmox/README.md](deploy/proxmox/README.md) – HTTPS mit eigener kleiner CA |
| Eigener Server/Proxmox, **aus dem Internet** erreichbar (Homeoffice, mobil, SCIM) | [deploy/proxmox/README.md](deploy/proxmox/README.md#öffentlich-erreichbar-mit-lets-encrypt) – HTTPS mit Let's Encrypt |
| **Azure** (Container Apps + PostgreSQL) | [docs/azure.md](docs/azure.md) |
| **Entra ID / Microsoft 365** anbinden (SSO, SCIM, App-Rollen, Mail) | [docs/entra.md](docs/entra.md) |

Deskwise läuft im Produktivbetrieb **nur über HTTPS** hinter einem Reverse Proxy (Caddy ist dabei, Azure-Ingress geht ebenso). Ein Aufruf über reines HTTP zeigt eine Fehlerseite mit Link auf die HTTPS-Adresse; nur `/api/health` bleibt für Healthchecks per HTTP erreichbar.

## Dokumentation

| Für wen | Dokument |
|---|---|
| Alle, die buchen | [Benutzerhandbuch](docs/benutzerhandbuch.md) |
| Admins | [Administration](docs/administration.md) |
| Betrieb / IT | [Konfiguration (alle Variablen)](docs/konfiguration.md) · [Betrieb: Updates, Backup, Logs, Fehlersuche](docs/betrieb.md) · [Proxmox](deploy/proxmox/README.md) · [Azure](docs/azure.md) · [Entra ID & Microsoft 365](docs/entra.md) |
| Sicherheit | [SECURITY.md](SECURITY.md) – Sicherheitskonzept, Härtung, Lücken melden |
| Entwicklung | [Architektur](docs/architektur.md) · [Entwicklung](docs/entwicklung.md) |

## Technik und Architektur

| Teil | Stack |
|---|---|
| Backend | Node.js 22, Fastify 5, TypeScript, PostgreSQL 16 (`postgres.js`), Zod |
| Frontend | React 19, Vite, TanStack Query, Tailwind CSS |
| Auth | Sessions in PostgreSQL, scrypt-Passwörter, OIDC (Entra ID) via `openid-client`, SCIM 2.0, API-Keys |
| Microsoft 365 | Microsoft Graph (Client Credentials) für Mail |
| Betrieb | ein Docker-Image (App + Weboberfläche), Docker Compose mit Caddy, oder Azure Container Apps |

Warum es sich schnell anfühlt: eine einzige API-Anfrage pro Woche (alle Personen und Buchungen), danach optimistische Updates – ein Klick ändert die Anzeige sofort, der Server bestätigt im Hintergrund; rund 110 KB JavaScript (gzip), Langzeit-Cache für statische Dateien, Live-Updates per Server-Sent Events über PostgreSQL `LISTEN/NOTIFY` (funktioniert auch mit mehreren App-Instanzen).

Details: [docs/architektur.md](docs/architektur.md).

## Sicherheit

Kurzfassung – ausführlich in [SECURITY.md](SECURITY.md):

- nur HTTPS, strenge Content-Security-Policy, HSTS, Schutz gegen Clickjacking und CSRF
- Sessions als `__Host-`-Cookie, serverseitig nur als Hash gespeichert; scrypt-Passwörter; Login-Limits pro IP und pro Konto
- alle Datenbankzugriffe parametrisiert (keine SQL-Injection), alle Eingaben validiert
- Secrets (Client-Secret) verschlüsselt in der Datenbank, API-Keys und SCIM-Tokens nur als Hash
- Container schreibgeschützt, ohne Linux-Capabilities; Abhängigkeiten werden in der CI geprüft und per Dependabot aktuell gehalten

Sicherheitslücken bitte **nicht** als öffentliches Issue melden, sondern wie in [SECURITY.md](SECURITY.md) beschrieben.

## Entwicklung

```bash
npm install
docker run -d --name deskwise-dev-db -p 5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=deskwise postgres:16-alpine
SEED_DEMO=true ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=admin12345 npm run dev:server
npm run dev:web     # in einem zweiten Terminal → http://localhost:5173
```

Typprüfung und Tests: `npm run typecheck`, `npm test`. Projektstruktur, Migrationen und Konventionen: [docs/entwicklung.md](docs/entwicklung.md).

## Mitmachen

Fehlermeldungen, Ideen und Pull-Requests sind willkommen:

- **Fehler und Wünsche** als [Issue](https://github.com/AFK4You/Deskwise/issues) – bitte mit Schritten zum Nachstellen.
- **Sicherheitslücken nicht öffentlich**, sondern wie in [SECURITY.md](SECURITY.md) beschrieben.
- **Pull-Requests** gegen `main`; vorher `npm run typecheck` und `npm test`. Konventionen: [docs/entwicklung.md](docs/entwicklung.md).

Beiträge werden unter derselben Lizenz (AGPL-3.0-or-later) übernommen.

## Lizenz

Copyright (C) 2026 AFK4You

Deskwise ist freie Software: Du kannst es unter den Bedingungen der **GNU Affero General Public License** in Version 3 oder (nach deiner Wahl) jeder späteren Version weitergeben und/oder verändern – siehe [LICENSE](LICENSE).

Kurz gesagt:

- Nutzen, auch kommerziell und im eigenen Unternehmen, ist frei.
- Wer Deskwise **verändert** und die veränderte Version anderen **über ein Netzwerk zur Verfügung stellt** (z. B. als gehosteten Dienst), muss deren Nutzern den Quellcode der veränderten Version anbieten. Deskwise zeigt dafür auf der Login-Seite und im Profil einen Link „Quellcode“ an – bei einer veränderten Version `SOURCE_URL` auf das eigene Repository setzen.
- Weitergaben müssen ebenfalls unter der AGPL stehen.

Die mitgelieferten Abhängigkeiten stehen unter freizügigen Lizenzen (MIT, ISC, BSD, BlueOak, Unlicense).

### Entstehung

Deskwise wurde mit Unterstützung von **Claude (Anthropic)** entwickelt; die Commits sind entsprechend mit `Co-Authored-By: Claude` gekennzeichnet. Anforderungen, Entscheidungen, Tests im Betrieb und Abnahme stammen vom Projektinhaber.

