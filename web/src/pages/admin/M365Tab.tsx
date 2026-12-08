import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, XCircle, KeyRound, Mail, LogIn, Users, BellRing, Plug, Trash2, Plus, ImageIcon } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, CopyField, Modal, Select, Toggle, inputCls } from '../../components/ui';
import { dateTime } from '../../lib/dates';
import { Field, card } from './shared';

type M365 = {
  tenantId: string;
  clientId: string;
  clientSecretSet: boolean;
  ssoEnabled: boolean;
  ssoLabel: string;
  allowedDomains: string[];
  adminRole: string;
  userRole: string;
  mailEnabled: boolean;
  mailFrom: string;
  conflictMails: boolean;
  photos: boolean;
  photosLastSync: string | null;
  photosLastResult: PhotoResult | null;
};
type PhotoResult = { users: number; withPhoto: number; changed: number; failed: number; error: string | null };
type Reminder = { enabled: boolean; weekday: number; time: string; week: 'next' | 'current'; lastSentWeek: string | null };
type Info = { m365: M365; reminder: Reminder; reminderWeek: string; redirectUri: string; scimUrl: string; publicUrl: string; localAuth: boolean };
type ApiKey = { id: number; name: string; prefix: string; scope: string; created_at: string; last_used_at: string | null };
type Check = { name: string; ok: boolean; detail: string };

const WEEKDAYS = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const list = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

function Section({ icon, title, children, right }: { icon: ReactNode; title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className={`${card} p-5`}>
      <div className="mb-4 flex items-center gap-2">
        <span className="text-indigo-600 dark:text-indigo-400">{icon}</span>
        <h2 className="flex-1 font-semibold">{title}</h2>
        {right}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'error' | 'ok' }) {
  const cls = { info: 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300', warn: 'bg-amber-50 dark:bg-amber-500/15 text-amber-900 dark:text-amber-200', error: 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300', ok: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' }[tone];
  return <div className={`rounded-lg px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

export function M365Tab() {
  const qc = useQueryClient();
  const { data: info } = useQuery({ queryKey: ['admin', 'm365'], queryFn: () => api<Info>('/api/admin/m365') });
  const { data: keys } = useQuery({ queryKey: ['admin', 'api-keys'], queryFn: () => api<ApiKey[]>('/api/admin/api-keys') });

  const [form, setForm] = useState<M365 & { clientSecret: string; domainsText: string }>();
  const [rem, setRem] = useState<Reminder>();
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);

  useEffect(() => {
    if (info && !form) {
      setForm({ ...info.m365, clientSecret: '', domainsText: info.m365.allowedDomains.join(', ') });
      setRem(info.reminder);
    }
  }, [info, form]);

  if (!info || !form || !rem) return <div className={`${card} p-10 text-center text-sm text-slate-400 dark:text-slate-500`}>Lade…</div>;

  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const run = async (label: string, fn: () => Promise<string | void>) => {
    setBusy(label);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ text, tone: 'ok' });
    } catch (e) {
      setMsg({ text: (e as Error).message, tone: 'error' });
    } finally {
      setBusy('');
      qc.invalidateQueries({ queryKey: ['admin'] });
    }
  };

  const saveM365 = () =>
    api('/api/admin/m365', {
      method: 'PUT',
      body: {
        tenantId: form.tenantId,
        clientId: form.clientId,
        ...(form.clientSecret ? { clientSecret: form.clientSecret } : {}),
        ssoEnabled: form.ssoEnabled,
        ssoLabel: form.ssoLabel,
        allowedDomains: list(form.domainsText),
        adminRole: form.adminRole,
        userRole: form.userRole,
        mailEnabled: form.mailEnabled,
        mailFrom: form.mailFrom,
        conflictMails: form.conflictMails,
        photos: form.photos,
      },
    }).then(() => set({ clientSecret: '', clientSecretSet: form.clientSecretSet || Boolean(form.clientSecret) }));
  const saveReminder = () => api('/api/admin/reminder', { method: 'PUT', body: { enabled: rem.enabled, weekday: rem.weekday, time: rem.time, week: rem.week } });

  const scimKeys = (keys ?? []).filter((k) => k.scope === 'scim');
  const ssoMissing = form.ssoEnabled && (!form.tenantId || !form.clientId || !(form.clientSecretSet || form.clientSecret));

  return (
    <div className="space-y-4">
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}

      <Section icon={<Plug size={18} />} title="App-Registrierung in Entra ID">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Eine App-Registrierung für Anmeldung (SSO) und Mailversand. Anleitung: <code className="rounded bg-slate-100 dark:bg-slate-800 px-1">docs/entra.md</code> im Repository.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Verzeichnis-ID (Tenant)">
            <input className={`${inputCls} font-mono`} value={form.tenantId} onChange={(e) => set({ tenantId: e.target.value })} placeholder="00000000-0000-…" />
          </Field>
          <Field label="Anwendungs-ID (Client)">
            <input className={`${inputCls} font-mono`} value={form.clientId} onChange={(e) => set({ clientId: e.target.value })} placeholder="00000000-0000-…" />
          </Field>
        </div>
        <Field label="Geheimer Clientschlüssel (Wert)">
          <input
            className={`${inputCls} font-mono`}
            type="password"
            autoComplete="new-password"
            value={form.clientSecret}
            onChange={(e) => set({ clientSecret: e.target.value })}
            placeholder={form.clientSecretSet ? '•••••••• gespeichert – leer lassen zum Beibehalten' : 'Wert des Clientschlüssels'}
          />
        </Field>
        <span className="block text-xs text-slate-500 dark:text-slate-400">Wird verschlüsselt in der Datenbank gespeichert und nie wieder angezeigt.</span>
        {checks && (
          <ul className="space-y-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3 text-sm">
            {checks.map((c) => (
              <li key={c.name} className="flex gap-2">
                {c.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />}
                <span>
                  <b>{c.name}:</b> {c.detail}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section icon={<LogIn size={18} />} title="Anmeldung mit Microsoft (SSO)" right={<Toggle checked={form.ssoEnabled} onChange={(v) => set({ ssoEnabled: v })} label="aktiv" />}>
        <CopyField label="Umleitungs-URI (in der App-Registrierung unter „Authentifizierung → Web“ eintragen)" value={info.redirectUri} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Text des Anmelde-Buttons">
            <input className={inputCls} value={form.ssoLabel} onChange={(e) => set({ ssoLabel: e.target.value })} />
          </Field>
          <Field label="Erlaubte E-Mail-Domains (leer = alle des Tenants)">
            <input className={inputCls} value={form.domainsText} onChange={(e) => set({ domainsText: e.target.value })} placeholder="firma.de, firma.com" />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Wert der App-Rolle für Administratoren">
            <input className={`${inputCls} font-mono`} value={form.adminRole} onChange={(e) => set({ adminRole: e.target.value })} placeholder="Admin" />
          </Field>
          <Field label="Wert der App-Rolle für Benutzer">
            <input className={`${inputCls} font-mono`} value={form.userRole} onChange={(e) => set({ userRole: e.target.value })} placeholder="User" />
          </Field>
        </div>
        <Note>
          Rechte kommen aus den <b>App-Rollen</b> der Unternehmensanwendung (per SCIM und bei jeder Anmeldung abgeglichen): <b>User</b> = erscheint in
          der Planung, <b>Admin</b> = darf verwalten, <b>beide</b> = Admin, der selbst plant, <b>nur Admin</b> = reines Verwaltungskonto ohne
          Eintrag in der Planung. Anmelden können sich nur per SCIM angelegte Benutzer.
        </Note>
        {form.ssoEnabled && info.localAuth && (
          <Note>Solange SSO aktiv ist, können sich nur Administratoren zusätzlich mit lokalem Passwort anmelden (Notzugang, falls Entra nicht erreichbar ist).</Note>
        )}
        {ssoMissing && <Note tone="warn">Für SSO werden Tenant-ID, Client-ID und Client-Secret benötigt.</Note>}
      </Section>

      <Section icon={<Users size={18} />} title="Benutzer-Provisioning (SCIM)">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Entra legt Benutzer automatisch an, aktualisiert Name und Team (Feld <b>Abteilung</b>) und deaktiviert sie, wenn sie die Zuweisung verlieren. Einrichtung in der
          Unternehmensanwendung unter <b>Bereitstellung → Automatisch</b>.
        </p>
        <CopyField label="Mandanten-URL" value={info.scimUrl} />
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Geheimes Token</span>
            <Button
              variant="outline"
              disabled={Boolean(busy)}
              onClick={() =>
                run('token', async () => {
                  const r = await api<{ key: string }>('/api/admin/api-keys', { method: 'POST', body: { name: 'Entra SCIM', scope: 'scim' } });
                  setNewToken(r.key);
                })
              }
            >
              <Plus size={14} /> Token erzeugen
            </Button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg ring-1 ring-slate-200 dark:ring-slate-700">
            {scimKeys.map((k) => (
              <div key={k.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <KeyRound size={14} className="text-slate-400 dark:text-slate-500" />
                <code className="text-xs">{k.prefix}…</code>
                <span className="flex-1 truncate text-xs text-slate-500 dark:text-slate-400">
                  erstellt {dateTime(k.created_at)} · {k.last_used_at ? `zuletzt von Entra benutzt ${dateTime(k.last_used_at)}` : 'noch nicht benutzt'}
                </span>
                <Button
                  variant="danger"
                  title="Token löschen"
                  onClick={() =>
                    confirm('SCIM-Token löschen? Entra kann danach keine Benutzer mehr übertragen.') &&
                    run('del', async () => {
                      await api(`/api/admin/api-keys/${k.id}`, { method: 'DELETE' });
                    })
                  }
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            ))}
            {!scimKeys.length && <div className="px-3 py-2 text-sm text-slate-400 dark:text-slate-500">Noch kein Token.</div>}
          </div>
        </div>
        <Note tone="warn">
          Der Entra-Bereitstellungsdienst ruft Deskwise aus dem Internet auf: Deskwise muss unter <b>{info.publicUrl}</b> öffentlich per HTTPS mit einem gültigen (nicht
          selbstsignierten) Zertifikat erreichbar sein.
        </Note>
      </Section>

      <Section icon={<ImageIcon size={18} />} title="Profilbilder" right={<Toggle checked={form.photos} onChange={(v) => set({ photos: v })} label="aktiv" />}>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Zeigt die Profilbilder aus Entra ID in der Wochenübersicht, auf dem Office-Screen und in der Verwaltung. Deskwise holt sie über Microsoft Graph (kleine
          Version, 96×96) einmal täglich und bei neuen Benutzern sofort. Ohne Bild erscheinen die Initialen.
        </p>
        <Note tone="warn">
          Benötigt die Graph-<b>Anwendungsberechtigung ProfilePhoto.Read.All</b> mit Administratorzustimmung. Ausschalten löscht alle gespeicherten Bilder.
        </Note>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {form.photosLastSync
            ? `Zuletzt abgeglichen am ${dateTime(form.photosLastSync)}${
                form.photosLastResult ? `: ${form.photosLastResult.withPhoto} von ${form.photosLastResult.users} Benutzern mit Bild` : ''
              }${form.photosLastResult?.error ? ` – Fehler: ${form.photosLastResult.error}` : ''}.`
            : 'Noch nicht abgeglichen.'}
        </p>
        <div>
          <Button
            variant="outline"
            disabled={Boolean(busy)}
            onClick={() => {
              if (!form.photos && info.m365.photos && !confirm('Profilbilder ausschalten und alle gespeicherten Bilder löschen?')) return;
              run('photos', async () => {
                await saveM365();
                if (!form.photos) return 'Gespeichert – Profilbilder sind aus.';
                const r = await api<PhotoResult>('/api/admin/m365/photos/sync', { method: 'POST' });
                set({ photosLastSync: new Date().toISOString(), photosLastResult: r });
                if (r.error) throw new Error(`Abgleich mit Fehler: ${r.error}`);
                return `Abgeglichen: ${r.withPhoto} von ${r.users} Benutzern haben ein Bild (${r.changed} neu oder geändert).`;
              });
            }}
          >
            {form.photos ? 'Speichern & jetzt abgleichen' : 'Speichern'}
          </Button>
        </div>
      </Section>

      <Section icon={<Mail size={18} />} title="E-Mail über Microsoft 365" right={<Toggle checked={form.mailEnabled} onChange={(v) => set({ mailEnabled: v })} label="aktiv" />}>
        <Field label="Absender-Postfach (z. B. ein freigegebenes Postfach)">
          <input className={inputCls} type="email" value={form.mailFrom} onChange={(e) => set({ mailFrom: e.target.value })} placeholder="deskwise@firma.de" />
        </Field>
        <Toggle checked={form.conflictMails} onChange={(v) => set({ conflictMails: v })} label="Mails, wenn eine Serie ihren Platz an einem Tag nicht bekommt oder ein gebuchter Platz gelöscht wird" />
        <div>
          <Button
            variant="outline"
            disabled={Boolean(busy)}
            onClick={() =>
              run('mail', async () => {
                await saveM365();
                const r = await api<{ to: string }>('/api/admin/m365/test-mail', { method: 'POST' });
                return `Test-Mail an ${r.to} verschickt.`;
              })
            }
          >
            <Mail size={14} /> Test-Mail an mich
          </Button>
        </div>
      </Section>

      <div className="sticky bottom-3 z-10 flex flex-wrap justify-end gap-2 rounded-xl bg-white/90 dark:bg-slate-900/90 p-2 shadow ring-1 ring-slate-200 dark:ring-slate-700 backdrop-blur">
        <Button
          variant="outline"
          disabled={Boolean(busy)}
          onClick={() =>
            run('test', async () => {
              await saveM365();
              const r = await api<{ checks: Check[] }>('/api/admin/m365/test', { method: 'POST' });
              setChecks(r.checks);
            })
          }
        >
          <Plug size={15} /> Speichern & Verbindung testen
        </Button>
        <Button disabled={Boolean(busy)} onClick={() => run('save', async () => (await saveM365(), 'Einstellungen gespeichert.'))}>
          Speichern
        </Button>
      </div>

      <Section icon={<BellRing size={18} />} title="Wochen-Erinnerung per Mail" right={<Toggle checked={rem.enabled} onChange={(v) => setRem({ ...rem, enabled: v })} label="aktiv" />}>
        <p className="text-sm text-slate-500 dark:text-slate-400">Geht an alle, die in der Woche noch Tage ohne Eintrag haben (nur Adressen der erlaubten Domains).</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Wochentag">
            <Select value={rem.weekday} onChange={(e) => setRem({ ...rem, weekday: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                <option key={d} value={d}>
                  {WEEKDAYS[d]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Uhrzeit">
            <input className={inputCls} type="time" value={rem.time} onChange={(e) => setRem({ ...rem, time: e.target.value })} />
          </Field>
          <Field label="Für welche Woche">
            <Select value={rem.week} onChange={(e) => setRem({ ...rem, week: e.target.value as Reminder['week'] })}>
              <option value="next">kommende Woche</option>
              <option value="current">laufende Woche</option>
            </Select>
          </Field>
        </div>
        {rem.lastSentWeek && <p className="text-xs text-slate-500 dark:text-slate-400">Zuletzt verschickt für die Woche ab {dmy(rem.lastSentWeek)}.</p>}
        {!form.mailEnabled && rem.enabled && <Note tone="warn">Der Mailversand oben ist ausgeschaltet – die Erinnerung wird erst verschickt, wenn er aktiv ist.</Note>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={Boolean(busy)} onClick={() => run('rem', async () => (await saveReminder(), 'Erinnerung gespeichert.'))}>
            Speichern
          </Button>
          <Button
            variant="outline"
            disabled={Boolean(busy)}
            onClick={() =>
              run('preview', async () => {
                await saveReminder();
                const r = await api<{ to: string; week: string; recipients: { name: string; missing: number }[] }>('/api/admin/reminder/preview', { method: 'POST' });
                return `Vorschau an ${r.to} verschickt. Für die Woche ab ${dmy(r.week)} würden aktuell ${r.recipients.length} Personen erinnert.`;
              })
            }
          >
            <Mail size={14} /> Vorschau an mich senden
          </Button>
        </div>
      </Section>

      {newToken && (
        <Modal title="SCIM-Token" onClose={() => setNewToken(null)} footer={<Button onClick={() => setNewToken(null)}>Fertig</Button>}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
            Das Token wird <b>nur jetzt</b> angezeigt. In Entra unter Bereitstellung → Administratoranmeldeinformationen als <b>Geheimes Token</b> eintragen.
          </p>
          <CopyField label="Geheimes Token" value={newToken} />
        </Modal>
      )}
    </div>
  );
}
