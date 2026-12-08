# Administration

Für alle mit Admin-Rechten. Die Verwaltung erreichst du über **Verwaltung** in der Navigation (nur für Admins sichtbar). Alle Änderungen wirken sofort und erscheinen bei allen Benutzern live.

## Inhalt

- [Erste Schritte nach der Installation](#erste-schritte-nach-der-installation)
- [Benutzer](#benutzer)
- [Teams](#teams)
- [Räume & Plätze](#räume--plätze)
- [Feiertage](#feiertage)
- [Serien](#serien)
- [API-Keys und Office-Screen](#api-keys-und-office-screen)
- [Microsoft 365](#microsoft-365)
- [Datenschutz und Löschfristen](#datenschutz-und-löschfristen)
- [Der Notfall-Admin](#der-notfall-admin)
- [Was Admins zusätzlich dürfen](#was-admins-zusätzlich-dürfen)

## Erste Schritte nach der Installation

1. Mit dem Admin aus der Installation anmelden (`ADMIN_EMAIL` / `ADMIN_PASSWORD` aus der `.env`) und unter **Benutzer** das Passwort ändern.
2. **Räume & Plätze** anlegen.
3. **Feiertage** des Jahres für euer Bundesland übernehmen.
4. Entweder **Benutzer von Hand** anlegen – oder **Microsoft 365** einrichten, dann kommen Benutzer und Teams automatisch aus Entra ID ([entra.md](entra.md)).
5. Optional: **API-Key** für den Office-Screen erzeugen und den Bildschirm einrichten.

## Benutzer

Liste aller Konten mit Hinweisen: **Admin**, **nur Verwaltung**, **inaktiv**, Anmeldeart (**Entra (SCIM)**, **SSO**, **Passwort**), Team und Stammplatz.

**Neuer Benutzer** (+ Benutzer): Name, E-Mail, Team, Rolle, Stammplatz, optional Passwort.

- Ohne Passwort kann sich das Konto nur per Microsoft-Login anmelden.
- Passwörter brauchen **mindestens 10 Zeichen**.
- Setzt du ein **neues Passwort**, werden alle laufenden Sitzungen dieses Benutzers beendet (deine eigene bleibt bestehen, wenn du dein eigenes Passwort änderst).

**Bearbeiten** (Stift-Symbol):

| Feld | Bedeutung |
|---|---|
| Rolle | *Benutzer* oder *Administrator*. Dich selbst kannst du nicht herabstufen. |
| In der Planung anzeigen | Aus = **reines Verwaltungskonto**: darf (als Admin) alles verwalten, erscheint aber nicht in Wochenübersicht, Office-Screen und Erinnerungen und kann nicht gebucht werden. |
| Stammplatz | wird beim Buchen von „Büro“ vorausgewählt |
| Aktiv | Inaktive Benutzer können sich nicht anmelden und erscheinen nicht. **Beim Deaktivieren werden ihre Serien und alle zukünftigen Buchungen entfernt**, damit die Plätze frei werden; vergangene Buchungen bleiben bis zur Löschfrist (siehe [Datenschutz](#datenschutz-und-löschfristen)). Dich selbst kannst du nicht deaktivieren. |

**Endgültig löschen** (Papierkorb, nur bei inaktiven Benutzern): löscht das Konto sofort mit allen Buchungen und Serien, z. B. wenn jemand nach DSGVO Art. 17 die Löschung verlangt. Lässt sich nicht rückgängig machen.

**Benutzer aus Entra ID** (Hinweis „Entra (SCIM)“): Name, E-Mail, Team, Rolle, „In der Planung anzeigen“ und Aktiv-Status kommen aus Entra und werden beim nächsten Abgleich wieder überschrieben. Rolle und Planung sind deshalb hier gesperrt. Stammplatz und Passwort kannst du weiterhin setzen.

## Teams

Teams dienen zum Filtern und Sortieren der Wochenübersicht. Anlegen, umbenennen, löschen. Beim Löschen eines Teams bleiben die Mitglieder erhalten, sie haben danach nur kein Team mehr.

Mit SCIM legt Deskwise Teams automatisch aus dem Entra-Feld **Abteilung** an. Benutzer können ihr Team nicht selbst ändern.

## Räume & Plätze

- **Raum anlegen**: Name (z. B. „Office 21“), optional Ort/Etage, Anzahl Plätze – die Plätze werden als 01, 02, … angelegt.
- **+ Platz**: einzelnen Platz mit eigener Bezeichnung hinzufügen.
- **an/aus**: Platz deaktivieren (z. B. defekt, umgebaut). Deaktivierte Plätze sind nicht mehr buchbar; bestehende Buchungen bleiben sichtbar.
- **Löschen** (Papierkorb): entfernt den Platz bzw. Raum samt Plätzen. Weil „Büro“ immer einen Platz braucht, werden dabei **zukünftige Buchungen auf diesen Plätzen entfernt** und **Serien mit diesen Plätzen beendet**; die Betroffenen bekommen eine Mail (wenn Mails eingerichtet sind). Die Rückfrage nennt vorher, wie viele Buchungen und Serien betroffen sind. Vergangene Buchungen bleiben als „Büro“ ohne Platzangabe stehen, Stammplätze auf gelöschten Plätzen werden geleert.

Tipp: Lieber deaktivieren als löschen, wenn ein Platz nur vorübergehend wegfällt.

## Feiertage

- **Jahr** und **Bundesland** wählen → **Gesetzliche Feiertage übernehmen**.
- Eigene Tage ergänzen, z. B. Betriebsausflug oder Brückentag.
- Feiertage erscheinen in der Übersicht; **Serien tragen an Feiertagen nichts ein**. Wird ein Feiertag nachträglich angelegt, werden Serieneinträge an diesem Tag entfernt; wird er gelöscht, trägt die Serie den Tag wieder ein.
- Manuell eingetragene Buchungen an einem Feiertag bleiben bestehen (Benutzer können sie selbst löschen, dann gilt wieder der Feiertag).

Denk daran, die Feiertage **für jedes neue Jahr** zu übernehmen.

## Serien

Unter **Serien** stellst du ein, wie viele **Wochen im Voraus** Serien als Buchungen eingetragen werden (1–26, Standard 2).

- **Mehr Wochen**: Serien reservieren ihre Plätze länger im Voraus; spontane Einzelbuchungen finden seltener einen freien Platz.
- **Weniger Wochen**: Einzelbuchungen weit in der Zukunft haben eher Vorrang vor Serien. Serieneinträge jenseits des neuen Zeitraums werden beim Speichern entfernt, einzeln gesetzte Einträge bleiben.
- Die Änderung wirkt sofort. Der Wert aus der `.env` (`RECURRING_WEEKS_AHEAD`) ist nur der Startwert.

## API-Keys und Office-Screen

Der Office-Screen ist ein Bildschirm im Büro (am besten im **Hochformat**), der zeigt, wer heute da ist.

1. **API-Keys → Name** eingeben (z. B. „Screen Empfang“) → **+ API-Key**.
2. Den Key kopieren – er wird **nur einmal** angezeigt.
3. Am Bildschirm `https://<deine-adresse>/screen` öffnen, Key eingeben, **Verbinden**. Der Key bleibt im Browser des Bildschirms gespeichert.

Gut zu wissen:

- Der Screen aktualisiert sich alle 30 Sekunden und wechselt um Mitternacht auf den neuen Tag. Ist Deskwise kurz nicht erreichbar, zeigt er den letzten Stand mit Hinweis.
- Ein Key gilt **nur für diese Anzeige** – damit lässt sich weder buchen noch etwas anderes lesen.
- **Key löschen** sperrt den Bildschirm sofort; er fragt dann nach einem neuen Key. Mit `/screen?reset` vergisst der Bildschirm den gespeicherten Key.
- Für den Bildschirm empfiehlt sich ein Browser im Kiosk-/Vollbildmodus (z. B. Chrome mit `--kiosk https://<adresse>/screen`).

## Microsoft 365

Unter **Microsoft 365** verbindest du Deskwise mit Entra ID. Ausführliche Schritt-für-Schritt-Anleitung inkl. der Einstellungen in Entra: [entra.md](entra.md). Kurzüberblick:

| Bereich | Was |
|---|---|
| App-Registrierung | Verzeichnis-ID, Anwendungs-ID, Clientschlüssel (wird verschlüsselt gespeichert und nie wieder angezeigt). **Speichern & Verbindung testen** prüft Tenant, Secret und Mail-Berechtigung. |
| Anmeldung (SSO) | an/aus, Button-Text, erlaubte E-Mail-Domains, Werte der App-Rollen für Admin und Benutzer. Bei aktivem SSO können sich nur noch Admins lokal mit Passwort anmelden (Notzugang). |
| Benutzer-Provisioning (SCIM) | Mandanten-URL und **Token erzeugen** für Entra; Zeitpunkt der letzten SCIM-Anfrage. |
| Profilbilder | an/aus, **Speichern & jetzt abgleichen**, letzter Abgleich. Holt die Bilder aus Entra (täglich und bei neuen Benutzern sofort); braucht die Graph-Berechtigung `ProfilePhoto.Read.All` als **Anwendungsberechtigung**. Ausschalten löscht alle gespeicherten Bilder. Eine gerade erst erteilte Berechtigung wirkt beim nächsten Abgleich bzw. Verbindungstest sofort. |
| E-Mail | Absender-Postfach, Mails bei Platzkonflikten und gelöschten Plätzen an/aus, **Test-Mail an mich**. |
| Wochen-Erinnerung | an/aus, Wochentag, Uhrzeit, kommende oder laufende Woche, **Vorschau an mich senden**. Geht nur an Adressen der erlaubten Domains und nie zweimal für dieselbe Woche. |

## Datenschutz und Löschfristen

Unter **Datenschutz** legst du fest, wie lange Deskwise Daten aufbewahrt. Einmal täglich wird endgültig gelöscht:

| Daten | Standard | Hinweis |
|---|---|---|
| Vergangene Buchungen und Feiertage | älter als **3 Monate** | Ältere Wochen sind danach leer. |
| Inaktive Benutzer | **90 Tage** nach dem Deaktivieren | mit allen Buchungen, Serien, Sitzungen und Gruppenmitgliedschaften. Wird jemand vorher wieder aktiviert (von Hand oder durch Entra), beginnt die Frist neu. |
| Abgelaufene Sitzungen | stündlich | immer aktiv |

- Die **Vorschau** zeigt, was der nächste Lauf löschen würde; **Jetzt aufräumen** löscht sofort.
- Automatisches Löschen lässt sich ausschalten – das ist für einen Produktivbetrieb mit personenbezogenen Daten aber nicht empfehlenswert.
- Ein Benutzer, den Entra nach dem Löschen wieder bereitstellt, wird einfach neu angelegt (ohne alte Buchungen).
- **Backups** (Proxmox, Datenbank-Dumps) enthalten gelöschte Daten weiter, bis sie selbst rotiert werden. Für ein vollständiges Löschkonzept die Aufbewahrungszeit der Backups festlegen (siehe [betrieb.md](betrieb.md#backup-und-wiederherstellung)).

## Der Notfall-Admin

Bei der Installation wird aus `ADMIN_EMAIL`/`ADMIN_PASSWORD` ein lokaler Admin angelegt – **nur solange es noch gar keinen Admin gibt**. Er ist ein **reines Verwaltungskonto** (erscheint nicht in der Planung).

Empfehlung für den Betrieb mit Entra ID:

- Den Notfall-Admin behalten, mit **langem, zufälligem Passwort**, das sicher (z. B. im Passwort-Tresor) liegt. Er ist der Zugang, falls Entra ID nicht erreichbar oder falsch eingerichtet ist.
- Seine E-Mail darf eine beliebige, nicht in Entra existierende Adresse sein.
- Alle anderen Admins bekommen ihre Rechte über die App-Rolle *Admin* in Entra.

## Was Admins zusätzlich dürfen

- Einträge **aller** Personen ändern und löschen (in der Wochenübersicht auf deren Zelle klicken), auch für sie eine Serie anlegen oder ersetzen.
- Verwaltung und API-Keys, siehe oben.

Die Seite **Serien** zeigt jedem nur die eigenen Serien. Die Serie einer anderen Person ersetzt du, indem du für denselben Wochentag eine neue Serie für sie anlegst; wird jemand deaktiviert, enden seine Serien automatisch.
