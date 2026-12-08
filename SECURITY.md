# Sicherheit

## Sicherheitslücken melden

Bitte **kein öffentliches Issue** anlegen. Stattdessen über GitHub: **Security → Report a vulnerability** im Repository (private Meldung). Bitte beschreiben, wie sich das Problem nachstellen lässt, und – falls bekannt – welche Version betroffen ist. Wir melden uns, sobald wir die Meldung geprüft haben, und veröffentlichen einen Fix, bevor Details öffentlich werden.

Unterstützt wird jeweils der aktuelle Stand von `main`.

## Sicherheitskonzept

### Transport

- Im Produktivbetrieb **nur HTTPS**: Anfragen über HTTP bekommen eine Fehlerseite (nur `/api/health` antwortet für Healthchecks); TLS endet am Reverse Proxy (Caddy oder Azure-Ingress).
- **HSTS** (`max-age=31536000; includeSubDomains`).
- Deskwise vertraut standardmäßig genau **einem** Proxy (`TRUST_PROXY=1`): Client-IP und Protokoll aus `X-Forwarded-*` lassen sich vom Client nicht fälschen.

### Anmeldung und Sitzungen

- **Microsoft Entra ID (OIDC)** mit Authorization Code Flow, **PKCE**, `state` und `nonce` (signiertes, kurzlebiges Cookie); nur mandantenspezifischer Aussteller. Die Anmeldung legt keine Konten an – nur per SCIM bereitgestellte oder von Admins angelegte Benutzer kommen rein.
- **Lokale Passwörter**: scrypt (N=32768, r=8, p=1, 16 Byte Salt), ältere Hashes werden beim nächsten Login automatisch verstärkt; mindestens 10 Zeichen. Bei aktivem SSO nur noch für Admins (Notzugang); mit `LOCAL_AUTH=false` ganz aus.
- **Brute-Force-Schutz**: 10 Login-Versuche pro Minute und IP, zusätzlich Sperre eines Kontos für 15 Minuten nach 5 Fehlversuchen. Unbekannte E-Mail-Adressen antworten gleich schnell wie bekannte (keine Benutzer-Enumeration). Fehlversuche werden mit E-Mail und IP protokolliert.
- **Sitzungen**: 256 Bit zufällige ID im Cookie `__Host-deskwise_sid` (`HttpOnly`, `Secure`, `SameSite=Lax`, Pfad `/`, keine Domain); in der Datenbank nur der SHA-256-Hash. Abmelden löscht die Sitzung serverseitig. Ein neues Passwort, Deaktivieren oder Entzug durch Entra (SCIM) beenden die Sitzungen des Benutzers. Rechte werden bei jeder Anfrage frisch aus der Datenbank gelesen.

### Autorisierung

- Die Authentifizierung entscheidet anhand der **Route, die der Router tatsächlich gewählt hat** – nicht anhand des rohen Pfads. Kodierte Schreibweisen wie `/%61pi/…` landen so ebenfalls in der Prüfung. Jede API-Route braucht eine Sitzung, außer sie ist ausdrücklich als öffentlich markiert (Login, Health, Office-Screen mit eigenem Key) – eine neue Route kann also nicht versehentlich offen sein.
- `/api/admin/*` prüft zusätzlich die Admin-Rolle; Buchungen und Serien prüfen, dass sie der eigenen Person gehören (oder ein Admin handelt).
- **API-Keys** (Office-Screen) und **SCIM-Tokens** haben je einen eigenen Bereich; ein Screen-Key öffnet weder SCIM noch die API. Gespeichert wird nur ein SHA-256-Hash, angezeigt wird der Key einmalig.

### Eingaben und Ausgaben

- **SQL-Injection**: Alle Datenbankzugriffe laufen über die Tagged Templates von `postgres.js` – Werte werden immer als Parameter übertragen, nie in SQL-Text eingesetzt. Dynamische Spaltenlisten entstehen nur aus festen Schlüsseln im Code. `sql.unsafe` wird ausschließlich für die mitgelieferten Migrationsdateien verwendet.
- **Validierung**: jede Route prüft ihre Eingaben mit Zod (Typen, Formate, Längen, Mengen); Request-Bodies sind auf 512 KB begrenzt. Entra-IDs und Absender-Adresse werden geprüft, bevor sie Teil einer Microsoft-URL werden.
- **XSS**: React maskiert alle Ausgaben, es gibt kein `dangerouslySetInnerHTML`; HTML-Mails und die HTTPS-Fehlerseite maskieren alle eingesetzten Werte.
- **Content-Security-Policy**: nur eigene Quellen (`default-src 'self'`), keine Inline-Skripte oder -Styles, keine externen Fonts/Styles/Formularziele, `frame-ancestors 'none'`, `object-src 'none'`.
- **Weitere Header**: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener/Resource-Policy: same-origin`, `Permissions-Policy` (Kamera, Mikrofon, Standort u. a. aus); kein `Server`-Header.
- **CSRF**: schreibende API-Anfragen – auch Login und Abmelden – brauchen den Header `x-deskwise: 1`. Ohne CORS-Freigabe (Deskwise erlaubt keine) können fremde Seiten ihn nicht setzen; zusätzlich `SameSite=Lax`.
- **SCIM-Bodies** werden mit dem JSON-Parser von Fastify gelesen, der `__proto__`/`constructor.prototype` ablehnt (Prototype Pollution).
- **Fehler** geben im Produktivbetrieb keine internen Details (Stacktraces, Validierungsdetails) heraus.

### Daten und Secrets

- Das **Client-Secret** der App-Registrierung liegt AES-256-GCM-verschlüsselt in der Datenbank (Schlüssel abgeleitet aus `SESSION_SECRET`) und wird von der API nie zurückgegeben.
- `SESSION_SECRET` muss im Produktivbetrieb mindestens 32 Zeichen haben.
- Die Datenbank ist nur im internen Compose-Netz erreichbar, ihr Port wird nie veröffentlicht.
- **Datensparsamkeit**: vergangene Buchungen und inaktive Benutzer werden nach einstellbaren Fristen automatisch endgültig gelöscht (Standard 3 Monate bzw. 90 Tage).
- **Profilbilder** (optional) werden nur mit `ProfilePhoto.Read.All` gelesen, klein (96×96) gespeichert und nur an angemeldete Benutzer ausgeliefert; der Office-Screen-Key bekommt nur Bilder der Personen, die heute im Büro sind. Ausschalten löscht alle Bilder.
- Mails gehen nur an Adressen der erlaubten Domains. Der Mailversand der App lässt sich in Exchange auf ein einziges Absender-Postfach beschränken ([docs/entra.md](docs/entra.md)).

### Verfügbarkeit / Missbrauch

- Rate-Limits: Login 10/Min. pro IP, Office-Screen 120/Min., SCIM 600/Min.; höchstens 10 Live-Update-Verbindungen pro Benutzer.
- Begrenzte Eingabemengen (z. B. max. 31 Tage pro Buchung, 100 Plätze pro Raum).

### Container und Lieferkette

- App-Container läuft als Benutzer `node` mit **schreibgeschütztem Dateisystem**, ohne Linux-Capabilities und mit `no-new-privileges`; PostgreSQL und Caddy mit `no-new-privileges`, Caddy nur mit `NET_BIND_SERVICE`.
- Mehrstufiges Image: im Laufzeit-Image nur Produktionsabhängigkeiten.
- CI bricht bei bekannten Lücken (hoch/kritisch) in Laufzeit-Abhängigkeiten ab (`npm audit`), Dependabot hält npm-Pakete, Basis-Images und GitHub Actions aktuell.

## Sicherheitsprüfung November 2026

Geprüft wurden der komplette Server-Code, die Weboberfläche, die Abhängigkeiten, die Container-Konfiguration und eine laufende Installation – mit gezielten Angriffsversuchen gegen eine isolierte Testinstanz im Produktionsmodus.

| # | Befund | Schwere | Behebung |
|---|---|---|---|
| 1 | **Umgehung der Anmeldung** über kodierte Pfade: `/%61pi/week` lieferte die komplette Planung (Namen, Teams, Buchungen) ohne Login, weil die Prüfung den rohen Pfad ansah, der Router ihn aber dekodierte. Ebenso `/api/meta`, `/api/me`, `/api/events`. Admin-Routen waren nicht betroffen. | **kritisch** | Prüfung anhand der gewählten Route |
| 2 | `@fastify/static` ≤ 10.1.8: Path Traversal / Umgehung von Routen-Schutz (GHSA-pr96-94w5-mx2h, GHSA-x428-ghpx-8j92, GHSA-8pvw-jcv7-9cmj, GHSA-83w8-p2f5-377r) | hoch | Update auf 11.0.0 |
| 3 | `zod` < 4.6.6: Speichererschöpfung bei übergroßen Eingaben (GHSA-mrhx-c7xc-m3w5) | hoch | Update auf 4.6.7 |
| 4 | Login-Limit pro IP umgehbar durch gefälschtes `X-Forwarded-For` | mittel | nur noch der nächste Proxy wird als vertrauenswürdig behandelt (`TRUST_PROXY`) |
| 5 | Benutzer-Enumeration über die Antwortzeit (unbekannte E-Mail ~2 ms, bekannte ~50 ms) | mittel | Prüfung gegen Dummy-Hash, gleiche Antwortzeit |
| 6 | Keine Sperre pro Konto bei verteilten Rate-Versuchen | mittel | Sperre nach 5 Fehlversuchen für 15 Minuten |
| 7 | Sitzungen blieben nach Passwortwechsel gültig | mittel | Sitzungen werden beendet |
| 8 | CSP erlaubte Styles/Fonts/Formularziele von beliebigen HTTPS-Quellen | niedrig | nur noch eigene Quellen |
| 9 | SCIM-Parser ohne Schutz gegen `__proto__`; Parserfehler als 500 | niedrig | Fastify-Parser, Fehler als SCIM-400 |
| 10 | Login/Abmelden ohne CSRF-Header (durch Content-Type faktisch geschützt) | niedrig | Header nun auch dort Pflicht |
| 11 | Validierungsdetails in Fehlermeldungen, schwächere scrypt-Parameter, Cookie ohne `__Host-`-Präfix, unbegrenzte Live-Verbindungen, ungeprüfte Tenant-ID | niedrig | behoben (siehe oben) |
| 12 | Container mit vollen Standardrechten, beschreibbarem Dateisystem | niedrig | gehärtet (siehe oben) |

**Ohne Befund**: SQL-Injection (alle Abfragen parametrisiert), XSS (keine unmaskierten Ausgaben), offene Weiterleitungen (nur feste Ziele), Rechteprüfung der Admin- und Buchungs-Endpunkte, Speicherung von Sitzungen, API-Keys und Secrets, OIDC-Ablauf (PKCE, state, nonce, Aussteller).

## Checkliste für den Betrieb

- [ ] Deskwise nur über HTTPS erreichbar; `PUBLIC_URL` beginnt mit `https://`
- [ ] `TRUST_PROXY` passt zur Anzahl der Proxys vor der App (Standard 1)
- [ ] `SESSION_SECRET` zufällig (`openssl rand -hex 32`), `.env` mit Rechten `600`, nicht im Git
- [ ] Notfall-Admin mit langem, zufälligem Passwort, sicher hinterlegt; alle anderen Admins über Entra-App-Rollen
- [ ] Bei SSO: `LOCAL_AUTH` bewusst entscheiden (Notzugang ja/nein); erlaubte Domains gesetzt
- [ ] Mail-Berechtigung in Exchange auf das Absender-Postfach beschränkt
- [ ] Unternehmensanwendung: „Zuweisung erforderlich = Ja“
- [ ] Nur Ports 80/443 aus dem Internet; SSH und Datenbank nicht
- [ ] Host: automatische Sicherheitsupdates, SSH nur mit Schlüssel
- [ ] Regelmäßig `docker compose pull`/`build` für aktuelle Basis-Images; Dependabot-PRs einspielen
- [ ] Tägliches Datenbank-Backup, Wiederherstellung einmal getestet
- [ ] Client-Secret-Ablaufdatum im Kalender; SCIM-Token und Screen-Keys löschen, wenn nicht mehr gebraucht
- [ ] `SCIM_DEBUG` nur zur Fehlersuche und danach wieder aus
