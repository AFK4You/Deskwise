# Microsoft Entra ID & Microsoft 365 anbinden

> Die Einstellungen in Deskwise selbst beschreibt auch [administration.md](administration.md#microsoft-365); Sicherheitsempfehlungen stehen in [SECURITY.md](../SECURITY.md#checkliste-für-den-betrieb).

Deskwise nutzt **eine** App-Registrierung für drei Dinge:

| Funktion | Wie | Braucht |
|---|---|---|
| **Anmeldung (SSO)** | OpenID Connect | Umleitungs-URI, Client-Secret |
| **Wer darf rein, wer ist Admin** | App-Rollen *User* und *Admin*, Gruppen in der Unternehmensanwendung zugewiesen | Gruppenzuweisung erfordert Entra ID P1/P2 |
| **Benutzer automatisch anlegen/deaktivieren** | SCIM 2.0 (Entra → Deskwise) | Unternehmensanwendung → Bereitstellung, Deskwise **öffentlich per HTTPS mit gültigem Zertifikat** |
| **E-Mails** (Wochen-Erinnerung, Platz-Konflikt) | Microsoft Graph `sendMail` (kein SMTP) | Anwendungsberechtigung `Mail.Send`, Absender-Postfach |
| **Profilbilder** (optional) | Microsoft Graph `/users/{upn}/photos/96x96/$value` | Anwendungsberechtigung `ProfilePhoto.Read.All` |

Alle Werte werden in Deskwise unter **Verwaltung → Microsoft 365** eingetragen, das Client-Secret wird verschlüsselt in der Datenbank gespeichert.

## 0. Voraussetzung: öffentliche HTTPS-Adresse

- **SSO** funktioniert auch rein intern (der Browser leitet um, Deskwise selbst braucht nur ausgehenden Zugriff auf `login.microsoftonline.com`).
- **SCIM** wird vom Entra-Bereitstellungsdienst aus der Microsoft-Cloud aufgerufen: Deskwise muss unter einem **öffentlichen DNS-Namen per HTTPS mit einem öffentlich vertrauenswürdigen Zertifikat** erreichbar sein (z. B. Let's Encrypt). Ein selbstsigniertes Zertifikat bzw. eine eigene CA reicht dafür nicht.
- **Mail** braucht nur ausgehenden Zugriff auf `login.microsoftonline.com` und `graph.microsoft.com`.

`PUBLIC_URL` in der `.env` muss die öffentliche Adresse sein (`https://deskwise.firma.de`) – daraus ergeben sich Umleitungs-URI, SCIM-URL und die Links in den Mails.

**Proxmox-Installation öffentlich machen** (statt eigenem Zertifikat Let's Encrypt über Caddy): öffentlichen DNS-Namen auf die öffentliche IP zeigen lassen, Ports **80 und 443** an den LXC weiterleiten (80 braucht Let's Encrypt für die Bestätigung), dann in `/opt/deskwise`:

```bash
# eigenes Zertifikat nicht mehr verwenden – Caddy holt sich das Zertifikat selbst
mv Caddyfile Caddyfile.selfsigned
cat > Caddyfile <<'EOF'
{$DOMAIN} {
	reverse_proxy app:3000
}
EOF
sed -i 's#^DOMAIN=.*#DOMAIN=deskwise.firma.de#; s#^PUBLIC_URL=.*#PUBLIC_URL=https://deskwise.firma.de#' .env
docker compose up -d
```

`docker-compose.override.yml` kann bleiben (es mountet nur Caddyfile und Zertifikate). Azure Container Apps: siehe [azure.md](azure.md), dort ist HTTPS automatisch.

## 1. App-Registrierung anlegen

Entra Admin Center → **Identität → Anwendungen → App-Registrierungen → Neue Registrierung**

- Name: `Deskwise`
- Unterstützte Kontotypen: **Nur Konten in diesem Organisationsverzeichnis**
- Umleitungs-URI: Plattform **Web**, `https://deskwise.firma.de/api/auth/oidc/callback` (steht auch in Deskwise unter Microsoft 365 zum Kopieren)

Danach in der App-Registrierung:

1. **Übersicht**: *Anwendungs-ID (Client)* und *Verzeichnis-ID (Mandant)* notieren.
2. **Zertifikate & Geheimnisse → Neuer geheimer Clientschlüssel**: den **Wert** (nicht die ID) kopieren. Ablaufdatum im Kalender notieren – vor Ablauf einen neuen erzeugen und in Deskwise eintragen.
3. **Tokenkonfiguration → Optionalen Anspruch hinzufügen → ID → `email`** (empfohlen, sonst nutzt Deskwise den UPN als E-Mail).
4. **API-Berechtigungen** (für Mail):
   - *Microsoft Graph → Anwendungsberechtigungen → `Mail.Send`* hinzufügen und **Administratorzustimmung erteilen**,
   - **oder** – sicherer – Mail.Send *nicht* in Entra vergeben, sondern in Exchange auf das Absender-Postfach beschränken (Schritt 3).

   - Für **Profilbilder** (optional): *Microsoft Graph → Anwendungsberechtigungen → `ProfilePhoto.Read.All`* hinzufügen und **Administratorzustimmung erteilen**. Das ist die schmalste Berechtigung dafür – sie erlaubt nur das Lesen von Profilbildern, keine anderen Benutzerdaten.

Die delegierten Berechtigungen `openid`, `email`, `profile` (Standard `User.Read`) reichen für die Anmeldung.

5. **App-Rollen → App-Rolle erstellen**, zweimal:

   | Anzeigename | Zulässige Mitgliedstypen | Wert | Beschreibung |
   |---|---|---|---|
   | User | Benutzer/Gruppen | `User` | Darf Deskwise nutzen |
   | Admin | Benutzer/Gruppen | `Admin` | Darf Deskwise verwalten |

   Die Werte `User` und `Admin` müssen mit „Wert der App-Rolle für Benutzer/Administratoren“ in Deskwise übereinstimmen.

## 1b. Zugriff über Gruppen steuern

Zwei Sicherheitsgruppen anlegen, z. B. **Desk User** (alle, die Deskwise nutzen) und **Desk Admin** (Verwaltung).

Entra Admin Center → **Unternehmensanwendungen → Deskwise**

1. **Eigenschaften → Zuweisung erforderlich = Ja** (nur zugewiesene Benutzer können sich anmelden und werden bereitgestellt).
2. **Benutzer und Gruppen → Benutzer/Gruppe hinzufügen**:
   - Gruppe *Desk User* → Rolle **User**
   - Gruppe *Desk Admin* → Rolle **Admin**

| Mitglied in | Ergebnis in Deskwise |
|---|---|
| nur *Desk User* | normaler Benutzer, erscheint in der Planung |
| *Desk User* und *Desk Admin* | Admin, erscheint in der Planung |
| nur *Desk Admin* | **reines Verwaltungskonto**: darf verwalten, erscheint aber nicht in Wochenübersicht, Office-Screen und Erinnerungen |
| keiner Gruppe | wird deaktiviert |

Änderungen an den Gruppen wirken beim nächsten **SCIM-Zyklus** (Entra: etwa alle 40 Minuten, sofort mit *Bei Bedarf bereitstellen*) und zusätzlich bei der nächsten **Anmeldung** des Benutzers (Rollen im Token). Entra schickt die Rollen immer als vollständige Liste; Deskwise ersetzt die gespeicherten Rollen damit, sodass entzogene Admin-Rechte auch wirklich wegfallen.

Der lokale Notfall-Admin aus `ADMIN_EMAIL` ist ebenfalls ein reines Verwaltungskonto. Bei lokalen Benutzern lässt sich das in der Benutzerverwaltung mit „In der Planung anzeigen“ umschalten.

Gruppen einer Unternehmensanwendung zuzuweisen erfordert **Entra ID P1 oder P2** (z. B. in Microsoft 365 E3/E5 oder Business Premium enthalten). Ohne P1 lassen sich nur einzelne Benutzer zuweisen.

## 2. In Deskwise eintragen

**Verwaltung → Microsoft 365**

1. Verzeichnis-ID, Anwendungs-ID, Clientschlüssel eintragen → **Speichern & Verbindung testen**. Alle Punkte sollten grün sein (Mail.Send siehe Schritt 3).
2. **Anmeldung mit Microsoft** aktivieren, erlaubte Domains (`firma.de`) eintragen, „Wert der App-Rolle für Administratoren“ prüfen (`Admin`) → Speichern.
   Ab jetzt melden sich Benutzer mit dem Microsoft-Konto an. Lokale Passwörter funktionieren nur noch für Administratoren (Notzugang unter „Notfallzugang für Administratoren“ auf der Login-Seite). Mit `LOCAL_AUTH=false` in der `.env` ist auch der Notzugang aus.
3. Anmelden kann sich nur, wer per SCIM angelegt wurde (Schritt 4) – SSO legt keine Konten an. Bis dahin ist der lokale Notfall-Admin der Zugang.

## 3. Mail-Absender (Microsoft 365)

1. Ein Postfach für den Versand anlegen, z. B. ein **freigegebenes Postfach** `deskwise@firma.de` (keine Lizenz nötig).
2. Den Zugriff der App auf **nur dieses Postfach** beschränken. Empfohlen: *RBAC für Anwendungen* in Exchange Online (PowerShell, `Connect-ExchangeOnline`):

   ```powershell
   # Objekt-ID der Unternehmensanwendung "Deskwise" (Entra → Unternehmensanwendungen → Deskwise → Objekt-ID)
   New-ServicePrincipal -AppId <Anwendungs-ID> -ObjectId <Objekt-ID der Unternehmensanwendung> -DisplayName "Deskwise"
   New-ManagementScope -Name "Deskwise Absender" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'deskwise@firma.de'"
   New-ManagementRoleAssignment -App <Anwendungs-ID> -Role "Application Mail.Send" -CustomResourceScope "Deskwise Absender"
   # Prüfen:
   Test-ServicePrincipalAuthorization -Identity <Anwendungs-ID> -Resource deskwise@firma.de
   ```

   Dann `Mail.Send` **nicht** zusätzlich in Entra vergeben (sonst gilt es für alle Postfächer). Der Verbindungstest in Deskwise zeigt Mail.Send in diesem Fall als „nicht im Token“ – das ist richtig, die Test-Mail ist der Beweis.

   Alternativ (älter): `Mail.Send` in Entra vergeben und mit `New-ApplicationAccessPolicy -AccessRight RestrictAccess` auf eine E-Mail-aktivierte Sicherheitsgruppe mit dem Absender-Postfach beschränken.
3. In Deskwise: **E-Mail über Microsoft 365** aktivieren, Absender-Postfach eintragen → **Test-Mail an mich**.
4. **Wochen-Erinnerung** einstellen (z. B. Freitag 12:00 für die kommende Woche) → **Vorschau an mich senden** → aktivieren. Erinnert werden alle aktiven Benutzer der erlaubten Domains, die in der Woche noch Werktage ohne Eintrag haben.

## 4. Benutzer automatisch bereitstellen (SCIM)

Entra Admin Center → **Unternehmensanwendungen → Deskwise → Bereitstellung**

1. **Bereitstellungsmodus: Automatisch**
2. **Administratoranmeldeinformationen**
   - *Mandanten-URL*: `https://deskwise.firma.de/scim/v2` (in Deskwise unter Microsoft 365 zum Kopieren)
   - *Geheimes Token*: in Deskwise unter Microsoft 365 → **Token erzeugen** (wird nur einmal angezeigt)
   - **Verbindung testen** → Speichern
3. **Zuordnungen**
   - *Provision Microsoft Entra ID Groups*: kann aktiv bleiben oder deaktiviert werden. Deskwise speichert übertragene Gruppen samt Mitgliedern, die Rechte kommen aber ausschließlich aus den **App-Rollen** und das Team aus der Abteilung.
   - *Provision Microsoft Entra ID Users*, Attributzuordnungen – benötigt werden:

     | Entra-Attribut | Deskwise (SCIM) | |
     |---|---|---|
     | `userPrincipalName` | `userName` | Abgleich (Standard) |
     | `Switch([IsSoftDeleted], …)` | `active` | Standard |
     | `displayName` | `displayName` | Name |
     | `mail` | `emails[type eq "work"].value` | Login-/Mail-Adresse |
     | `givenName` / `surname` | `name.givenName` / `name.familyName` | optional |
     | **`objectId`** | **`externalId`** | Standard ist `mailNickname` – auf `objectId` ändern, damit SSO-Anmeldungen sicher dem richtigen Konto zugeordnet werden |
     | `department` | `urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department` | wird zum **Team** in Deskwise (wird bei Bedarf angelegt) |
     | **`AppRoleAssignmentsComplex([appRoleAssignments])`** (Zuordnungstyp *Ausdruck*) | **`roles`** | neue Zuordnung; überträgt die App-Rollen. Vorher unter *Erweiterte Optionen → Attributliste für customappsso bearbeiten* das Attribut `roles` (Typ String, **mehrwertig**) anlegen, sonst meldet Entra „SchemaInvalid“ |

     Andere Zuordnungen (Telefon, Adresse, …) kann man entfernen; Deskwise ignoriert sie.
4. **Einstellungen → Bereich: Nur zugewiesene Benutzer und Gruppen** (die Gruppen aus Schritt 1b).
5. Zum Testen: **Bei Bedarf bereitstellen** für einen Benutzer, danach **Bereitstellung starten** (Entra synchronisiert dann etwa alle 40 Minuten).

Verhalten in Deskwise:

- Neue Benutzer erscheinen sofort in der Wochenübersicht; Admin ist, wer die App-Rolle *Admin* hat (auch über eine Gruppe). Rolle und Team sind in Deskwise dann nicht mehr von Hand änderbar.
- Bereits vorhandene Benutzer (manuell angelegt oder per SSO-Login entstanden) werden über E-Mail/UPN **übernommen**, nicht doppelt angelegt.
- Name, E-Mail und Team werden aktualisiert. Das Team kann der Benutzer selbst nicht ändern.
- Verliert jemand die Zuweisung oder wird in Entra deaktiviert/gelöscht, wird er in Deskwise **deaktiviert**: Anmeldung gesperrt, Serien und zukünftige Buchungen entfernt (Plätze werden frei), vergangene Buchungen bleiben als Historie.
- Der Zeitpunkt der letzten SCIM-Anfrage steht in Deskwise beim Token („zuletzt von Entra benutzt“).

## Fehlersuche

| Problem | Ursache / Lösung |
|---|---|
| Login-Seite: „Die Anmeldung mit Microsoft ist nicht richtig eingerichtet“ | Verzeichnis-ID falsch oder `login.microsoftonline.com` vom Server nicht erreichbar → Verbindungstest |
| Microsoft meldet `AADSTS50011` (Redirect URI) | Umleitungs-URI in der App-Registrierung muss exakt der in Deskwise angezeigten entsprechen (`PUBLIC_URL`) |
| Login: „Dein Konto ist hier nicht freigeschaltet“ | Der Benutzer wurde (noch) nicht per SCIM angelegt – Zuweisung prüfen bzw. *Bei Bedarf bereitstellen* |
| Admin-Recht kommt nicht an | App-Rolle *Admin* zugewiesen? Zuordnung `AppRoleAssignmentsComplex` → `roles` vorhanden? Wert stimmt mit Deskwise überein? |
| Login: „Deine E-Mail-Domain ist nicht zugelassen“ | Domain unter „Erlaubte E-Mail-Domains“ ergänzen |
| SCIM „Verbindung testen“ schlägt fehl | Deskwise nicht öffentlich erreichbar, Zertifikat nicht vertrauenswürdig oder Token falsch/gelöscht |
| Test-Mail: 403 | Mail.Send fehlt bzw. Exchange-Beschränkung schließt das Absender-Postfach aus (`Test-ServicePrincipalAuthorization`) |
| Test-Mail: 404 | Absender-Postfach existiert nicht |
| Profilbilder: „Graph 403“ beim Abgleich | `ProfilePhoto.Read.All` fehlt oder die Administratorzustimmung wurde nicht erteilt; danach bis zu einige Minuten warten (neues Token) |
| Profilbilder: Benutzer ohne Bild | In Entra/Outlook ist kein Bild hinterlegt, oder der Benutzer hat (noch) kein Postfach – dann erscheinen die Initialen |
| Unklar, was Entra schickt | `SCIM_DEBUG=true` in die `.env`, neu starten, *Bei Bedarf bereitstellen* ausführen und `docker compose logs app` ansehen |
| Nach Änderung von `SESSION_SECRET` funktionieren SSO/Mail nicht mehr | Das Client-Secret ist damit verschlüsselt – in Deskwise neu eintragen |
