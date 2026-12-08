import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Repeat } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, inputCls } from '../../components/ui';
import { Field, card } from './shared';

type Series = { weeksAhead: number; until: string };

const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/** Verwaltung → Serien: how many weeks ahead series are entered as bookings. */
export function SeriesTab() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['admin', 'series'], queryFn: () => api<Series>('/api/admin/series') });
  const [weeks, setWeeks] = useState<number>();
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data && weeks === undefined) setWeeks(data.weeksAhead);
  }, [data, weeks]);
  if (!data || weeks === undefined) return <div className={`${card} p-10 text-center text-sm text-slate-400 dark:text-slate-500`}>Lade…</div>;

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ until: string }>('/api/admin/series', { method: 'PUT', body: { weeksAhead: weeks } });
      setMsg({ text: `Gespeichert – Serien sind jetzt bis ${dmy(r.until)} eingetragen.` });
    } catch (e) {
      setMsg({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ['admin'] });
      qc.invalidateQueries({ queryKey: ['week'] });
    }
  };

  return (
    <div className="space-y-4">
      {msg && (
        <div className={`rounded-lg px-3 py-2 text-sm ${msg.error ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'}`}>
          {msg.text}
        </div>
      )}
      <section className={`${card} space-y-4 p-5`}>
        <div className="flex items-center gap-2">
          <Repeat size={18} className="text-indigo-600 dark:text-indigo-400" />
          <h2 className="flex-1 font-semibold">Serien im Voraus eintragen</h2>
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Serien (&bdquo;Wöchentlich wiederholen&ldquo;) werden laufend als Buchungen eingetragen – so weit im Voraus, wie hier eingestellt. Aktuell bis{' '}
          <b>{dmy(data.until)}</b>.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Wochen im Voraus (1–26)">
            <input className={inputCls} type="number" min={1} max={26} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} />
          </Field>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-xs text-slate-500 dark:text-slate-400">
          <li>
            <b>Mehr Wochen</b>: Serien reservieren ihre Plätze länger im Voraus – spontane Einzelbuchungen finden dann seltener einen freien Platz.
          </li>
          <li>
            <b>Weniger Wochen</b>: Einzelbuchungen weit in der Zukunft haben eher Vorrang vor Serien. Serieneinträge jenseits des neuen Zeitraums werden beim
            Speichern entfernt (einzeln gesetzte Einträge bleiben).
          </li>
          <li>Die Änderung wirkt sofort für alle Serien.</li>
        </ul>
        <div>
          <Button disabled={busy || weeks < 1 || weeks > 26} onClick={() => void save()}>
            Speichern
          </Button>
        </div>
      </section>
    </div>
  );
}
