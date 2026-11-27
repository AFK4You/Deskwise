# Produktivbetrieb in Azure

Ziel: Deskly öffentlich per HTTPS erreichbar, Anmeldung über Microsoft Entra ID (Firmenkonto, MFA/Conditional Access greifen automatisch) – kein VPN nötig.

## Architektur

```
Mitarbeitende (Büro / Homeoffice / mobil)
        │ HTTPS
        ▼
Azure Container Apps  ──►  Azure Database for PostgreSQL – Flexible Server
 (Deskly-Image, 1–3 Replikas,          (Burstable B1ms, Backups inkl.)
  automatisches TLS, Custom Domain)
        │ OIDC
        ▼
Microsoft Entra ID (App-Registrierung)
```

Deskly ist dafür vorbereitet: zustandsloser Container, Sessions und Live-Updates (LISTEN/NOTIFY) laufen über PostgreSQL, Migrationen sind replikasicher (Advisory Lock).

Kosten grob: Container Apps (Consumption, 0.5 vCPU / 1 GB, dauerhaft 1 Replika) ca. 15–25 €/Monat, PostgreSQL B1ms ca. 15–20 €/Monat.

## 1. Entra-ID-App registrieren

Entra Admin Center → *App-Registrierungen* → *Neue Registrierung*

- Name: `Deskly`, Kontotyp: *Nur Konten in diesem Organisationsverzeichnis*
- Umleitungs-URI (Web): `https://deskly.firma.de/api/auth/oidc/callback`
- Unter *Zertifikate & Geheimnisse* einen geheimen Clientschlüssel erstellen
- Optional unter *Unternehmensanwendungen → Deskly → Eigenschaften*: „Zuweisung erforderlich“ = Ja und Gruppe zuweisen

Werte für die Konfiguration:

```
OIDC_ISSUER=https://login.microsoftonline.com/<Verzeichnis-ID>/v2.0
OIDC_CLIENT_ID=<Anwendungs-ID>
OIDC_CLIENT_SECRET=<Geheimer Schlüssel>
OIDC_ALLOWED_DOMAINS=firma.de
OIDC_ADMIN_EMAILS=it@firma.de
LOCAL_AUTH=false
```

Neue Mitarbeitende werden beim ersten SSO-Login automatisch angelegt (`OIDC_AUTO_PROVISION`). Bestehende lokale Konten werden über die E-Mail-Adresse verknüpft.

## 2. Ressourcen anlegen (Azure CLI)

```bash
RG=rg-deskly
LOC=germanywestcentral
az group create -n $RG -l $LOC
```

```bash
az postgres flexible-server create -g $RG -n deskly-db -l $LOC --tier Burstable --sku-name Standard_B1ms --storage-size 32 --version 16 --admin-user deskly --admin-password '<DB-PASSWORT>' --public-access 0.0.0.0
```

```bash
az postgres flexible-server db create -g $RG -s deskly-db -d deskly
```

```bash
az containerapp env create -g $RG -n deskly-env -l $LOC
```

```bash
az containerapp create -g $RG -n deskly --environment deskly-env --image ghcr.io/afk4you/deskly:latest --registry-server ghcr.io --registry-username <github-user> --registry-password <PAT-mit-read:packages> --target-port 3000 --ingress external --min-replicas 1 --max-replicas 3 --cpu 0.5 --memory 1.0Gi --secrets db-url='postgres://deskly:<DB-PASSWORT>@deskly-db.postgres.database.azure.com:5432/deskly' session-secret='<openssl rand -hex 32>' oidc-secret='<Client-Secret>' --env-vars DATABASE_URL=secretref:db-url DATABASE_SSL=true SESSION_SECRET=secretref:session-secret PUBLIC_URL=https://deskly.firma.de OIDC_ISSUER=https://login.microsoftonline.com/<TENANT>/v2.0 OIDC_CLIENT_ID=<CLIENT-ID> OIDC_CLIENT_SECRET=secretref:oidc-secret OIDC_ALLOWED_DOMAINS=firma.de OIDC_ADMIN_EMAILS=it@firma.de LOCAL_AUTH=false TZ=Europe/Berlin
```

`--public-access 0.0.0.0` erlaubt Zugriffe aus Azure-Diensten. Für mehr Abschottung: VNet-integriertes Container-Apps-Environment + private PostgreSQL.

## 3. Eigene Domain + Zertifikat

```bash
az containerapp hostname add -g $RG -n deskly --hostname deskly.firma.de
```

```bash
az containerapp hostname bind -g $RG -n deskly --hostname deskly.firma.de --environment deskly-env --validation-method CNAME
```

(Vorher CNAME `deskly` → `<app>.<region>.azurecontainerapps.io` und TXT-Record laut Ausgabe setzen. Das Zertifikat ist kostenlos und wird automatisch erneuert.)

## 4. Updates

GitHub Actions baut bei jedem Push ein neues Image. Ausrollen:

```bash
az containerapp update -g $RG -n deskly --image ghcr.io/afk4you/deskly:sha-<commit>
```

Kann später als zusätzlicher Job in `.github/workflows/ci.yml` automatisiert werden (Azure-Login per OIDC-Federation, ohne Passwort im Repo).

## Datenübernahme aus presenc.io

Falls ein Export (CSV/Excel) möglich ist: Benutzer, Räume/Plätze und Serienbuchungen lassen sich per Skript in die Tabellen `users`, `rooms`, `desks`, `recurring_rules` importieren – bei Bedarf bauen wir dafür einen Import-Endpunkt.
