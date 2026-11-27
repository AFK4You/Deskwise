# Deskwise

Schnelle, moderne Arbeitsplatz- und Anwesenheitsplanung (Shared Desk Booking) – als Ersatz für presenc.io.

![Wochenansicht: wer ist wann im Büro, Homeoffice oder Urlaub](docs/screenshot-week.png)

## Funktionen

- **Wochenübersicht** aller Mitarbeitenden (Mo–Fr) mit KW-Navigation (auch per ← / → Taste), eigene Zeile immer oben
- Status: **Büro** (mit oder ohne festen Platz), Homeoffice, Urlaub, Außer Haus, Abwesend, Schule, Feiertag, Unbekannt
- **Halbe Tage**: Vormittag/Nachmittag getrennt buchbar (ersetzt „Homeoffice » Büro“ usw.)
- **Platzwahl mit Live-Belegung**: belegte Plätze sind gesperrt, die Datenbank verhindert Doppelbuchungen garantiert
- **Mehrere Tage auf einmal** setzen und **wöchentlich wiederholen** (Serien), Übersicht unter „Serien“
- **Raumansicht**: welcher Platz ist wann frei, direkt aus der Ansicht buchen
- **Stammplatz** im Profil: wird beim Buchen von „Büro“ vorausgewählt, wenn er frei ist (sonst Hinweis, wer ihn belegt)
- **Office-Screen** (`/screen`): Vollbild-Tagesansicht „Heute im Büro“ nach Raum und Platz für einen Bildschirm im Büro – ohne Benutzer-Login, per API-Key aus der Verwaltung
- Filter nach Team, Suche, Sortierung (alphabetisch, nach Team, Büro-Tage zuerst), Zähler „x im Büro · y frei“ je Tag
- **Live-Updates**: Änderungen anderer erscheinen sofort ohne Neuladen (Server-Sent Events)
- **Verwaltung**: Benutzer, Teams, Räume & Plätze, Feiertage (gesetzliche Feiertage je Bundesland per Klick), API-Keys
- Anmeldung per **Microsoft Entra ID (SSO)**, lokale Passwörter (bei aktivem SSO nur noch als Notzugang für Admins)
- **Benutzer-Provisioning per SCIM** aus Entra ID (anlegen, Team aus der Abteilung, deaktivieren)
- **E-Mails über Microsoft 365** (Graph, kein SMTP): Wochen-Erinnerung an fehlende Einträge, Hinweis bei Platzkonflikten in Serien
- Responsive, funktioniert auf dem Handy

## Warum schnell?

- Eine einzige API-Anfrage pro Woche (alle Personen + Buchungen), danach ist alles lokal gecacht
- Optimistische Updates: Klick → Anzeige sofort aktualisiert, Server bestätigt im Hintergrund
- ~110 KB JavaScript (gzip), statische Assets mit Langzeit-Cache, gzip/brotli-Kompression
- PostgreSQL mit passenden Indizes, Node.js/Fastify

## Technik

| Teil | Stack |
|---|---|
| Backend | Node.js 22, Fastify 5, TypeScript, PostgreSQL 16 (`postgres.js`), Zod |
| Frontend | React 19, Vite, TanStack Query, Tailwind CSS |
| Auth | OIDC (Entra ID) via `openid-client`, Sessions in PostgreSQL, scrypt-Passwörter |
| Betrieb | Ein Docker-Image, Docker Compose (Proxmox), Azure Container Apps |

## Lokale Entwicklung

Voraussetzungen: Node.js 22, eine PostgreSQL-Datenbank (z. B. `docker run -d -p 5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=deskwise postgres:16-alpine`).

```bash
npm install
```

```bash
SEED_DEMO=true ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=admin1234 npm run dev:server
```

```bash
npm run dev:web
```

Dann http://localhost:5173 öffnen (Login `admin@example.com` / `admin1234`, Demo-Benutzer haben das Passwort `demo1234`).

Tests & Typprüfung: `npm test`, `npm run typecheck`.

## Deployment

- **Intern auf Proxmox (HTTPS mit eigenem Zertifikat):** [deploy/proxmox/README.md](deploy/proxmox/README.md)
- **Produktiv in Azure (öffentlich, SSO, ohne VPN):** [docs/azure.md](docs/azure.md)
- **Entra ID / Microsoft 365 anbinden (SSO, SCIM, Mail):** [docs/entra.md](docs/entra.md)

Deskwise wird im Produktivbetrieb **nur über HTTPS** ausgeliefert (Reverse Proxy wie Caddy oder Azure-Ingress). Ein Aufruf über reines HTTP zeigt eine Fehlerseite mit Link auf die HTTPS-Adresse; nur `/api/health` bleibt für Healthchecks per HTTP erreichbar.

Konfiguration über Umgebungsvariablen, siehe [.env.example](.env.example).

## Datenmodell

`bookings` hat eine Zeile pro Person, Tag und Halbtag (`am`/`pm`). Ein eindeutiger Index auf `(desk_id, day, slot)` macht Doppelbuchungen eines Platzes unmöglich. Serien (`recurring_rules`) werden 2 Wochen im Voraus als Buchungen angelegt (`RECURRING_WEEKS_AHEAD`, stündlich fortgeschrieben). Explizite Einträge haben immer Vorrang, Feiertage werden übersprungen. Wollen zwei Serien denselben Platz, bekommt ihn die ältere; die jüngere steht an diesen Tagen als „Büro ohne festen Platz“ (markiert) und rückt automatisch nach, sobald der Platz frei wird.
