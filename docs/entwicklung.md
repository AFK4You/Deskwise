# Entwicklung

## Voraussetzungen

- Node.js 22 und npm
- PostgreSQL 16, am einfachsten per Docker:

```bash
docker run -d --name deskwise-dev-db -p 5432:5432 \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=deskwise postgres:16-alpine
```

## Starten

```bash
npm install
SEED_DEMO=true ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=admin12345 npm run dev:server   # API auf :3000
npm run dev:web                                                                            # Oberfläche auf :5173
```

http://localhost:5173 öffnen. Vite leitet `/api` an den Server weiter. Demo-Benutzer haben das Passwort `demo1234`.

Im Entwicklungsmodus (`NODE_ENV` nicht `production`) ist die Nur-HTTPS-Prüfung aus und Validierungsfehler enthalten Details.

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run typecheck` | TypeScript-Prüfung für Server und Web |
| `npm test` | Tests (Node-Testrunner, `server/test/*.test.ts`) |
| `npm run build` | Produktions-Build (Web nach `web/dist`, Server nach `server/dist`) |
| `npm audit --omit=dev` | bekannte Lücken in Laufzeit-Abhängigkeiten |
| `docker compose build` | Image bauen (mehrstufig: Build mit allen Abhängigkeiten, Laufzeit nur mit Produktionsabhängigkeiten, als Benutzer `node`) |

## Struktur

Siehe [architektur.md](architektur.md#verzeichnisse). Monorepo mit npm-Workspaces `server` und `web`.

## Datenbank-Änderungen

Neue Datei `server/migrations/NNN_beschreibung.sql` mit der nächsten Nummer. Sie wird beim nächsten Start einmalig in einer Transaktion angewendet und in `schema_migrations` vermerkt. Regeln:

- Bestehende Migrationen nie ändern – immer eine neue anlegen.
- Abwärtskompatibel denken: Spalten mit Standardwert hinzufügen, nicht umbenennen/löschen, solange alter Code noch laufen könnte (mehrere Instanzen beim Update).
- Kein Down-Migrations-System: vor Updates sichern (siehe [betrieb.md](betrieb.md#backup-und-wiederherstellung)).

## Konventionen

- **SQL** nur über die Tagged Templates von `postgres.js` (`` sql`… ${wert} …` ``) – Werte werden immer als Parameter übergeben. Dynamische Spaltenlisten (`sql(patch)`) nur mit Schlüsseln aus dem Code, nie aus Benutzereingaben. Kein `sql.unsafe` außer in den Migrationen.
- **Eingaben** jeder Route mit Zod validieren, Längen und Mengen begrenzen. Achtung Zod 4: `.default()` greift auch in `.partial()`-Schemas.
- **Rechte**: neue `/api/*`-Routen sind automatisch nur für angemeldete Benutzer; nur Routen, die ohne Login funktionieren müssen, bekommen `{ config: { public: true } }`. Admin-Routen in `routes/admin.ts` registrieren. Eigentum (z. B. „nur eigene Buchungen“) in der Route prüfen.
- **Nach Änderungen an Buchungen** `afterBookingsChanged(days)` aufrufen (Plätze nachrücken lassen, Browser informieren).
- **Frontend**: schreibende Anfragen über `api()` aus `web/src/lib/api.ts` (setzt den CSRF-Header). Kein `dangerouslySetInnerHTML`, keine Inline-Styles/-Skripte (die CSP verbietet sie).
- **Texte** in der Oberfläche auf Deutsch, Code und Kommentare auf Englisch.
- **Dunkelmodus**: zu jeder hellen Farbklasse eine `dark:`-Variante.

## Git

- Arbeit auf Feature-Branches (`feature/…`), `main` ist immer installierbar.
- Kleine, in sich geschlossene Commits mit aussagekräftiger Nachricht (warum, nicht nur was).
- Die CI (`.github/workflows/ci.yml`) prüft bei jedem Push: `npm audit` (hoch/kritisch), Typecheck, Tests, Build; auf `main` baut sie das Image `ghcr.io/afk4you/deskwise`.
- Dependabot öffnet wöchentlich Pull-Requests für Abhängigkeiten und Basis-Images.
