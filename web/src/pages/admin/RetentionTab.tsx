import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { dateTime } from '../../lib/dates';
import { Button, Toggle, inputCls } from '../../components/ui';
import { Field, card } from './shared';

type Counts = { bookings: number; holidays: number; users: number };
type Retention = {
  settings: { enabled: boolean; bookingMonths: number; inactiveUserDays: number; lastRun: string | null; lastResult: Counts | null };
  preview: Counts & { keepFrom: string };
};

const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const summary = (c: Counts) => `${c.bookings} Buchungen, ${c.holidays} Feiertage, ${c.users} inaktive Benutzer`;

/** Verwaltung → Datenschutz: how long data is kept and deleting it now. */
export function RetentionTab() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['admin', 'retention'], queryFn: () => api<Retention>('/api/admin/retention') });
  const [form, setForm] = useState<Retention['settings']>();
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data && !form) setForm(data.settings);
  }, [data, form]);
  if (!data || !form) return <div className={`${card} p-10 text-center text-sm text-slate-400 dark:text-slate-500`}>Lade…</div>;

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ text: await fn() });
    } catch (e) {
      setMsg({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ['admin'] });
    }
  };
  const save = () =>
    api('/api/admin/retention', {
      method: 'PUT',
      body: { enabled: form.enabled, bookingMonths: form.bookingMonths, inactiveUserDays: form.inactiveUserDays },
    });
  const p = data.preview;

  return (
    <div className="space-y-4">
      {msg && (
        <div className={`rounded-lg px-3 py-2 text-sm ${msg.error ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'}`}>
          {msg.text}
        </div>
      )}
      <section className={`${card} space-y-4 p-5`}>
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-indigo-600 dark:text-indigo-400" />
          <h2 className="flex-1 font-semibold">Löschfristen</h2>
          <Toggle checked={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} label="automatisch löschen" />
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Einmal täglich werden alte Daten <b>endgültig</b> gelöscht. Was gelöscht ist, lässt sich in Deskwise nicht wiederherstellen (nur aus einem Backup).
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vergangene Buchungen und Feiertage aufbewahren (Monate)">
            <input className={inputCls} type="number" min={1} max={120} value={form.bookingMonths} onChange={(e) => setForm({ ...form, bookingMonths: Number(e.target.value) })} />
          </Field>
          <Field label="Inaktive Benutzer löschen nach (Tagen seit Deaktivierung)">
            <input className={inputCls} type="number" min={0} max={3650} value={form.inactiveUserDays} onChange={(e) => setForm({ ...form, inactiveUserDays: Number(e.target.value) })} />
          </Field>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Mit inaktiven Benutzern werden auch alle ihre Buchungen und Serien gelöscht. Wird jemand vorher wieder aktiviert (z. B. von Entra), beginnt die Frist neu.
        </p>
        <div>
          <Button disabled={busy} onClick={() => run(async () => (await save(), 'Gespeichert.'))}>
            Speichern
          </Button>
        </div>
      </section>

      <section className={`${card} space-y-3 p-5`}>
        <h2 className="font-semibold">Nächster Lauf</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Mit den gespeicherten Fristen würden jetzt gelöscht: <b>{summary(p)}</b>. Behalten wird alles ab {dmy(p.keepFrom)}.
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {data.settings.lastRun
            ? `Zuletzt aufgeräumt am ${dateTime(data.settings.lastRun)}${data.settings.lastResult ? `: ${summary(data.settings.lastResult)}` : ''}.`
            : 'Noch nicht gelaufen.'}
          {!data.settings.enabled && ' Automatisches Löschen ist ausgeschaltet.'}
        </p>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            confirm(`Jetzt endgültig löschen: ${summary(p)}?`) &&
            run(async () => `Gelöscht: ${summary(await api<Counts>('/api/admin/retention/run', { method: 'POST' }))}.`)
          }
        >
          <Trash2 size={15} /> Jetzt aufräumen
        </Button>
      </section>

      <p className="px-1 text-xs text-slate-500 dark:text-slate-400">
        Backups (z. B. Proxmox, Datenbank-Dumps) enthalten gelöschte Daten, bis sie selbst rotiert werden – das gehört mit ins Löschkonzept. Einzelne
        Benutzer lassen sich unter <b>Benutzer</b> sofort endgültig löschen, sobald sie inaktiv sind.
      </p>
    </div>
  );
}
