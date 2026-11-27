# Produktivbetrieb in Azure

Ziel: Deskwise öffentlich per HTTPS erreichbar, Anmeldung über Microsoft Entra ID (Firmenkonto, MFA/Conditional Access greifen automatisch) – kein VPN nötig.

## Architektur

```
Mitarbeitende (Büro / Homeoffice / mobil)
        │ HTTPS
        ▼
Azure Container Apps  ──►  Azure Database for PostgreSQL – Flexible Server
 (Deskwise-Image, 1–3 Replikas,          (Burstable B1ms, Backups inkl.)
  automatisches TLS, Custom Domain)
        │ OIDC
        ▼
Microsoft Entra ID (App-Registrierung)
```

Deskwise ist dafür vorbereitet: zustandsloser Container, Sessions und Live-Updates (LISTEN/NOTIFY) laufen über PostgreSQL, Migrationen sind replikasicher (Advisory Lock).

Kosten grob: Container Apps (Consumption, 0.5 vCPU / 1 GB, dauerhaft 1 Replika) ca. 15–25 €/Monat, PostgreSQL B1ms ca. 15–20 €/Monat.

## 1. Entra-ID-App registrieren

Entra Admin Center → *App-Registrierungen* → *Neue Registrierung*

- Name: `Deskwise`, Kontotyp: *Nur Konten in diesem Organisationsverzeichnis*
- Umleitungs-URI (Web): `https://deskwise.firma.de/api/auth/oidc/callback`
- Unter *Zertifikate & Geheimnisse* einen geheimen Clientschlüssel erstellen
- App-Rollen, Zuweisung und Benutzer-Bereitstellung (SCIM): siehe [entra.md](entra.md)

Werte für die Konfiguration:

```
OIDC_ISSUER=https://login.microsoftonline.com/<Verzeichnis-ID>/v2.0
OIDC_CLIENT_ID=<Anwendungs-ID>
OIDC_CLIENT_SECRET=<Geheimer Schlüssel>
OIDC_ALLOWED_DOMAINS=firma.de
OIDC_ADMIN_ROLE=Admin
OIDC_USER_ROLE=User
LOCAL_AUTH=false
```

Einfacher ist die Einrichtung in der App unter *Verwaltung → Microsoft 365* (siehe [entra.md](entra.md)). Benutzer werden per SCIM aus Entra angelegt; die Anmeldung legt keine Konten an.

## 2. Ressourcen anlegen (Azure CLI)

```bash
RG=rg-deskwise
LOC=germanywestcentral
az group create -n $RG -l $LOC
```

```bash
az postgres flexible-server create -g $RG -n deskwise-db -l $LOC --tier Burstable --sku-name Standard_B1ms --storage-size 32 --version 16 --admin-user deskwise --admin-password '<DB-PASSWORT>' --public-access 0.0.0.0
```

```bash
az postgres flexible-server db create -g $RG -s deskwise-db -d deskwise
```

```bash
az containerapp env create -g $RG -n deskwise-env -l $LOC
```

```bash
az containerapp create -g $RG -n deskwise --environment deskwise-env --image ghcr.io/afk4you/deskwise:latest --registry-server ghcr.io --registry-username <github-user> --registry-password <PAT-mit-read:packages> --target-port 3000 --ingress external --min-replicas 1 --max-replicas 3 --cpu 0.5 --memory 1.0Gi --secrets db-url='postgres://deskwise:<DB-PASSWORT>@deskwise-db.postgres.database.azure.com:5432/deskwise' session-secret='<openssl rand -hex 32>' oidc-secret='<Client-Secret>' --env-vars DATABASE_URL=secretref:db-url DATABASE_SSL=true SESSION_SECRET=secretref:session-secret PUBLIC_URL=https://deskwise.firma.de OIDC_ISSUER=https://login.microsoftonline.com/<TENANT>/v2.0 OIDC_CLIENT_ID=<CLIENT-ID> OIDC_CLIENT_SECRET=secretref:oidc-secret OIDC_ALLOWED_DOMAINS=firma.de OIDC_ADMIN_ROLE=Admin LOCAL_AUTH=false TZ=Europe/Berlin
```

`--public-access 0.0.0.0` erlaubt Zugriffe aus Azure-Diensten. Für mehr Abschottung: VNet-integriertes Container-Apps-Environment + private PostgreSQL.

Hinweise zur Sicherheit:

- Der Ingress von Container Apps ist genau **ein** Proxy – der Standard `TRUST_PROXY=1` passt. Steht zusätzlich Azure Front Door/Application Gateway davor, `TRUST_PROXY=2` setzen.
- `SESSION_SECRET` mit mindestens 32 Zeichen (`openssl rand -hex 32`), als Secret hinterlegen.
- `LOCAL_AUTH=false` schaltet auch den Notzugang ab. Wer einen lokalen Notfall-Admin behalten will, lässt die Variable weg und setzt `ADMIN_EMAIL`/`ADMIN_PASSWORD` für den ersten Start.
- Ingress auf „nur HTTPS“ lassen (`--allow-insecure false`, Standard).
- Checkliste: [SECURITY.md](../SECURITY.md#checkliste-für-den-betrieb).

## 3. Eigene Domain + Zertifikat

```bash
az containerapp hostname add -g $RG -n deskwise --hostname deskwise.firma.de
```

```bash
az containerapp hostname bind -g $RG -n deskwise --hostname deskwise.firma.de --environment deskwise-env --validation-method CNAME
```

(Vorher CNAME `deskwise` → `<app>.<region>.azurecontainerapps.io` und TXT-Record laut Ausgabe setzen. Das Zertifikat ist kostenlos und wird automatisch erneuert.)

## 4. Updates

GitHub Actions baut bei jedem Push ein neues Image. Ausrollen:

```bash
az containerapp update -g $RG -n deskwise --image ghcr.io/afk4you/deskwise:sha-<commit>
```

Kann später als zusätzlicher Job in `.github/workflows/ci.yml` automatisiert werden (Azure-Login per OIDC-Federation, ohne Passwort im Repo).

## Datenübernahme aus presenc.io

Falls ein Export (CSV/Excel) möglich ist: Benutzer, Räume/Plätze und Serienbuchungen lassen sich per Skript in die Tabellen `users`, `rooms`, `desks`, `recurring_rules` importieren – bei Bedarf bauen wir dafür einen Import-Endpunkt.
