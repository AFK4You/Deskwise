# Architektur

## Überblick

```
Browser (React-App)              Office-Screen (/screen)          Microsoft Entra ID
   │  HTTPS, Session-Cookie          │  HTTPS, API-Key                │  SCIM (Bearer-Token)
   ▼                                 ▼                                ▼
┌───────────────────────── Reverse Proxy (Caddy / Azure-Ingress): TLS ─────────────────────────┐
└──────────────────────────────────────────────┬───────────────────────────────────────────────┘
                                               ▼
                         Deskwise-App (Node.js 22, Fastify 5, ein Container)
                         · REST-API /api/*      · SCIM /scim/v2/*
                         · Weboberfläche (statisch, SPA)
                         · Live-Updates (Server-Sent Events)
                         · Jobs: Serien, Sessions, Mails
                                  │                         │ OIDC / Microsoft Graph (ausgehend)
                                  ▼                         ▼
                         PostgreSQL 16              login.microsoftonline.com, graph.microsoft.com
```

Die App ist **zustandslos**: Sitzungen, Einstellungen und Live-Update-Ereignisse liegen in PostgreSQL. Mehrere Instanzen hinter einem Load Balancer sind möglich (Azure: 1–3 Replikas). Einzige Ausnahme: die Sperre nach Login-Fehlversuchen wird pro Instanz im Speicher gezählt.

## Verzeichnisse

| Pfad | Inhalt |
|---|---|
| `server/src/index.ts` | Start, Sicherheits-Header, Authentifizierung pro Anfrage, Auslieferung der Weboberfläche |
| `server/src/routes/api.ts` | API für die Weboberfläche: Anmeldung, Woche, Buchungen, Serien, Profil, Live-Updates |
| `server/src/routes/admin.ts` | Verwaltung (nur Admins) inkl. Microsoft 365 und API-Keys |
| `server/src/routes/scim.ts` | SCIM 2.0 (Users, Groups) für Entra ID |
| `server/src/routes/screen.ts` | Office-Screen-API (API-Key) |
| `server/src/auth.ts` | Passwörter (scrypt), Sitzungen, Login-Sperre |
| `server/src/oidc.ts` | Microsoft-Anmeldung (OIDC mit PKCE) |
| `server/src/settings.ts` | Einstellungen in der Datenbank, Verschlüsselung von Secrets |
| `server/src/m365.ts`, `notify.ts` | Microsoft Graph, Erinnerungs- und Konflikt-Mails |
| `server/src/retention.ts` | Löschfristen (Datenschutz) |
| `server/src/recurring.ts` | Serien: Einträge erzeugen, Konflikte, Nachrücken |
| `server/src/https.ts` | Nur-HTTPS-Prüfung mit Fehlerseite |
| `server/migrations/*.sql` | Datenbankschema, wird beim Start der Reihe nach angewendet |
| `web/src/` | React-App (Seiten, Komponenten, API-Client) |
| `deploy/proxmox/` | Installationsskript, Caddy-Konfiguration, Zertifikate |

## Datenmodell

| Tabelle | Inhalt |
|---|---|
| `users` | Konten: E-Mail, Name, Team, Rolle (`user`/`admin`), `planning` (erscheint in der Planung), Stammplatz, Passwort-Hash, Entra-Daten (`upn`, `external_id`, `oidc_sub`, `entra_roles`), `active`, `deactivated_at` (Start der Löschfrist) |
| `teams` | Teams (aus der Verwaltung oder der Entra-Abteilung) |
| `rooms`, `desks` | Räume und Plätze (`active` zum Deaktivieren) |
| `bookings` | **eine Zeile pro Person, Tag und Halbtag** (`am`/`pm`): Status, Platz, Herkunft aus einer Serie (`rule_id`) |
| `recurring_rules` | Serien: pro Person und Wochentag Status/Platz für Vor- und Nachmittag, gültig ab |
| `holidays` | Feiertage |
| `sessions` | Anmeldungen (nur SHA-256 der Session-ID), Ablaufzeit |
| `api_keys` | Screen-Keys und SCIM-Tokens (nur SHA-256), Bereich (`screen`/`scim`), zuletzt benutzt |
| `settings` | Einstellungen aus der Oberfläche (Microsoft 365, Erinnerung) als JSON; Secrets AES-256-GCM-verschlüsselt |
| `scim_groups`, `scim_group_members` | von Entra übertragene Gruppen |
| `schema_migrations` | angewendete Migrationen |

Wichtige Regeln, die **die Datenbank** erzwingt:

- Eindeutiger Index auf `bookings (desk_id, day, slot)`: ein Platz kann pro Halbtag nur einmal vergeben werden – auch bei gleichzeitigen Klicks.
- `status = 'office'` ist Voraussetzung für einen Platz.
- Wird ein Platz gelöscht, wird die Buchung zu „Büro ohne Platz“; wird eine Person gelöscht, verschwinden ihre Buchungen.

## Serien

`recurring_rules` werden vom Job `runRecurring` (stündlich und nach Änderungen) in echte `bookings` übersetzt, bis `heute + RECURRING_WEEKS_AHEAD` Wochen:

1. **Eintragen** in der Reihenfolge des Alters der Serien (`created_at`) mit `ON CONFLICT DO NOTHING` – bestehende Einträge (manuell oder Serie) werden nie überschrieben; ist der Platz belegt, gewinnt so immer die **ältere** Serie, die jüngere wird ohne Platz eingetragen.
2. **Kürzen**: Serieneinträge jenseits des Horizonts werden entfernt.
3. **Nachrücken**: Serientage ohne Platz, deren Serie einen Platz hat, bekommen ihn, sobald er frei ist – älteste Serie zuerst.

Feiertage werden übersprungen. Ein manuell geänderter Tag verliert den Bezug zur Serie (`rule_id = null`); wird er gelöscht, trägt die Serie ihn wieder ein.

## Live-Updates

Änderungen rufen `publish()` auf → `pg_notify('deskwise_events', …)`. Jede App-Instanz hört per `LISTEN` mit und schickt das Ereignis über Server-Sent Events (`/api/events`) an die verbundenen Browser. Die Ereignisse enthalten nur, *welche Tage* sich geändert haben; der Browser lädt die betroffene Woche neu. So sehen alle Änderungen ohne Neuladen – auch mit mehreren Instanzen.

## Anmeldung und Rechte

Jede Anfrage durchläuft einen `onRequest`-Hook, der anhand der **vom Router gewählten Route** entscheidet. Jede `/api/*`-Route braucht eine Sitzung, außer sie ist ausdrücklich mit `config: { public: true }` markiert:

| Bereich | Authentifizierung |
|---|---|
| Weboberfläche, statische Dateien | keine |
| `/api/health`, `/api/config`, `/api/auth/*` | keine (Login, Abmelden, Microsoft-Anmeldung) |
| `/api/screen/*` | API-Key mit Bereich `screen` |
| übrige `/api/*` | Session-Cookie; schreibende Anfragen zusätzlich Header `x-deskwise: 1` (CSRF-Schutz) |
| `/api/admin/*` | zusätzlich Rolle `admin` |
| `/scim/v2/*` | Bearer-Token mit Bereich `scim` |

Details zu allen Schutzmaßnahmen: [SECURITY.md](../SECURITY.md).

## Microsoft-365-Anbindung

- **SSO**: OIDC Authorization Code Flow mit PKCE, `state` und `nonce` im signierten Cookie. Benutzer werden über `oidc_sub`, dann Entra-Objekt-ID (`oid` = SCIM `externalId`), dann E-Mail/UPN zugeordnet; die Anmeldung legt **keine** Konten an. Die App-Rollen aus dem Token gleichen Rolle und `planning` ab.
- **SCIM**: Entra schickt Benutzer und Gruppen; `department` → Team, App-Rollen (`roles`) → Rolle und `planning`. Entra sendet Rollen immer als vollständige Liste per „Add“ – Deskwise ersetzt die gespeicherte Liste damit, sodass entzogene Rechte wegfallen. „Löschen“ deaktiviert.
- **Mail**: Client-Credentials-Token für Microsoft Graph, Versand über `/users/{Absender}/sendMail`.

## Hintergrundjobs

| Job | Takt | Aufgabe |
|---|---|---|
| Serien | stündlich + nach Änderungen | eintragen, kürzen, nachrücken |
| Sessions | stündlich | abgelaufene Sitzungen löschen |
| Löschfristen | täglich (stündlich geprüft) | alte Buchungen/Feiertage und lange inaktive Benutzer endgültig löschen (`retention.ts`) |
| Benachrichtigungen | alle 5 Minuten | Wochen-Erinnerung (einmal pro Woche), Konflikt-Mails; nur eine Instanz gleichzeitig (Advisory Lock) |
