import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Repeat, Trash2, AlertTriangle } from 'lucide-react';
import { api, type Me, type Rule, type Status } from '../lib/api';
import { STATUS } from '../lib/status';
import { WEEKDAYS, dayShort } from '../lib/dates';
import { useDeskLabels, useMeta } from '../lib/queries';
import { Button } from '../components/ui';

export function RulesPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const desks = useDeskLabels();
  const { data: meta } = useMeta();
  const { data: rules, isLoading } = useQuery({ queryKey: ['rules', me.id], queryFn: () => api<Rule[]>('/api/rules') });
  const del = useMutation({
    mutationFn: (id: number) => api(`/api/rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rules'] });
      qc.invalidateQueries({ queryKey: ['week'] });
    },
  });

  const label = (s: Status, deskId: number | null) => {
    const d = deskId ? desks.get(deskId) : null;
    return d ? `${STATUS[s].label} · ${d.room} · ${d.desk}` : STATUS[s].label;
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <h1 className="mb-1 text-xl font-semibold">Regelmäßige Buchungen</h1>
      <p className="mb-5 text-sm text-slate-500 dark:text-slate-400">
        Serien legst du im Buchungsdialog mit „Wöchentlich wiederholen“ an. Einzelne Tage kannst du jederzeit in der Wochenansicht überschreiben. Serien werden {meta?.seriesWeeksAhead ?? 2} {meta?.seriesWeeksAhead === 1 ? 'Woche' : 'Wochen'} im Voraus eingetragen; ist der Platz an einem Tag schon vergeben (z. B. durch eine ältere Serie), bleibt der Tag leer, bis er frei wird.
      </p>
      <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-slate-900 shadow-sm ring-1 ring-slate-200 dark:ring-slate-700">
        {isLoading && <div className="p-6 text-center text-sm text-slate-400 dark:text-slate-500">Lade…</div>}
        {rules?.length === 0 && (
          <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-slate-400 dark:text-slate-500">
            <Repeat size={22} />
            Noch keine Serien.
          </div>
        )}
        {rules?.map((r) => {
          const split = r.am_status !== r.pm_status || r.am_desk_id !== r.pm_desk_id;
          return (
            <div key={r.id} className="flex items-center gap-4 px-5 py-3.5">
              <div className="w-28 font-medium">{WEEKDAYS[r.weekday]}</div>
              <div className="flex flex-1 flex-wrap items-center gap-2 text-sm">
                <span className={`rounded-md px-2 py-1 text-xs font-semibold ${STATUS[r.am_status].cell}`}>
                  {split && 'VM: '}
                  {label(r.am_status, r.am_desk_id)}
                </span>
                {split && (
                  <span className={`rounded-md px-2 py-1 text-xs font-semibold ${STATUS[r.pm_status].cell}`}>NM: {label(r.pm_status, r.pm_desk_id)}</span>
                )}
                <span className="text-xs text-slate-400 dark:text-slate-500">seit {dayShort(r.valid_from)}</span>
                {r.blocked_days.length > 0 && (
                  <span
                    className="flex w-full items-center gap-1 text-xs text-amber-700 dark:text-amber-300"
                    title="Der Platz ist an diesen Tagen schon vergeben (ältere Serie oder Einzelbuchung). Dort ist nichts eingetragen; wird er frei, trägt die Serie dich automatisch ein."
                  >
                    <AlertTriangle size={13} /> Platz belegt am {r.blocked_days.map(dayShort).join(', ')} – dort nichts eingetragen, wird er frei, trägt die Serie dich ein
                  </span>
                )}
              </div>
              <Button variant="danger" onClick={() => confirm(`Serie für ${WEEKDAYS[r.weekday]} beenden? Zukünftige Serienbuchungen werden entfernt.`) && del.mutate(r.id)}>
                <Trash2 size={16} /> Beenden
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
