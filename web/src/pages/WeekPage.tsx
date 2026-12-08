import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Search, Building2, Users } from 'lucide-react';
import type { Booking, Me, Week } from '../lib/api';
import { addDays, dayShort, isoWeek, localToday, mondayOf, weekdayShort } from '../lib/dates';
import { useDeskLabels, useMeta, useWeek } from '../lib/queries';
import { STATUS, STATUS_ORDER } from '../lib/status';
import { Cell } from '../components/Cell';
import { BookingDialog, type DialogTarget } from '../components/BookingDialog';
import { Avatar, Button, Select, Toast, Toggle, inputCls } from '../components/ui';

function usePersisted<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  }, [key, v]);
  return [v, setV] as const;
}

export function WeekPage({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const start = mondayOf(params.get('w') ?? localToday());
  const setStart = (w: string) => setParams(w === mondayOf(localToday()) ? {} : { w }, { replace: true });
  const { data: week, isLoading } = useWeek(start);
  const { data: meta } = useMeta();
  const desks = useDeskLabels();

  const [teamId, setTeamId] = usePersisted<number | 0>('deskwise.team', 0);
  const [onlyMe, setOnlyMe] = usePersisted('deskwise.onlyMe', false);
  const [roomView, setRoomView] = usePersisted('deskwise.roomView', false);
  const [sort, setSort] = usePersisted<'name' | 'team' | 'office'>('deskwise.sort', 'name');
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState<DialogTarget | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind?: 'info' | 'error' } | null>(null);
  const onToast = useCallback((msg: string, kind?: 'info' | 'error') => setToast({ msg, kind }), []);

  // Keyboard: ← / → switch weeks
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog || (e.target as HTMLElement).closest('input,select,textarea')) return;
      if (e.key === 'ArrowLeft') setStart(addDays(start, -7));
      if (e.key === 'ArrowRight') setStart(addDays(start, 7));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const index = useMemo(() => {
    const m = new Map<string, Booking>();
    for (const b of week?.bookings ?? []) m.set(`${b.user_id}|${b.day}|${b.slot}`, b);
    return m;
  }, [week]);
  const get = (u: number, d: string, s: 'am' | 'pm') => index.get(`${u}|${d}|${s}`);
  /** Hint for series half-days left empty because the desk is taken (only while still empty) */
  const blockedHint = (u: number, d: string) => {
    const list = (week?.blocked ?? []).filter((b) => b.user_id === u && b.day === d && !get(u, d, b.slot));
    if (!list.length) return undefined;
    const l = desks.get(list[0].desk_id);
    const when = list.length === 2 ? '' : list[0].slot === 'am' ? ' am Vormittag' : ' am Nachmittag';
    return `Der Serienplatz${l ? ` ${l.room} · ${l.desk}` : ''} ist${when} schon belegt – deshalb ist nichts eingetragen. Wird er frei, trägt die Serie automatisch ein.`;
  };
  const holidays = useMemo(() => new Map((week?.holidays ?? []).map((h) => [h.day, h.name])), [week]);
  const teamName = useMemo(() => new Map((meta?.teams ?? []).map((t) => [t.id, t.name])), [meta]);
  const totalDesks = useMemo(() => (meta?.rooms ?? []).reduce((n, r) => n + r.desks.filter((d) => d.active).length, 0), [meta]);

  const rows = useMemo(() => {
    if (!week) return [];
    let users = week.users;
    if (onlyMe && me.planning) users = users.filter((u) => u.id === me.id);
    else {
      if (teamId) users = users.filter((u) => u.team_id === teamId);
      if (q.trim()) {
        const needle = q.trim().toLowerCase();
        users = users.filter((u) => u.name.toLowerCase().includes(needle));
      }
    }
    const officeDays = (id: number) => week.days.filter((d) => get(id, d, 'am')?.status === 'office' || get(id, d, 'pm')?.status === 'office').length;
    const sorted = [...users].sort((a, b) => {
      if (sort === 'team') {
        const t = (teamName.get(a.team_id ?? 0) ?? '~').localeCompare(teamName.get(b.team_id ?? 0) ?? '~');
        if (t) return t;
      }
      if (sort === 'office') {
        const o = officeDays(b.id) - officeDays(a.id);
        if (o) return o;
      }
      return a.name.localeCompare(b.name, 'de');
    });
    // Own row always on top
    const mine = sorted.findIndex((u) => u.id === me.id);
    if (mine > 0) sorted.unshift(...sorted.splice(mine, 1));
    return sorted;
  }, [week, onlyMe, teamId, q, sort, me.id, teamName, index]);

  const dayStats = useMemo(() => {
    const stats = new Map<string, { office: number; desksUsed: number }>();
    for (const d of week?.days ?? []) {
      const officeUsers = new Set<number>();
      const usedDesks = new Set<number>();
      for (const b of week!.bookings) {
        if (b.day !== d || b.status !== 'office') continue;
        officeUsers.add(b.user_id);
        if (b.desk_id) usedDesks.add(b.desk_id);
      }
      stats.set(d, { office: officeUsers.size, desksUsed: usedDesks.size });
    }
    return stats;
  }, [week]);

  const canEdit = (userId: number) => userId === me.id || me.role === 'admin';
  const kw = isoWeek(start);
  const isCurrentWeek = start === mondayOf(localToday());

  return (
    <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
      {/* Week navigation */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-xl bg-white dark:bg-slate-900 p-1 shadow-sm ring-1 ring-slate-200 dark:ring-slate-700">
          <button className="rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => setStart(addDays(start, -7))} aria-label="Vorherige Woche">
            <ChevronLeft size={18} />
          </button>
          <div className="min-w-40 px-2 text-center">
            <div className="text-sm font-semibold">KW {kw}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {dayShort(start)} – {dayShort(addDays(start, 4))}{start.slice(0, 4)}
            </div>
          </div>
          <button className="rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => setStart(addDays(start, 7))} aria-label="Nächste Woche">
            <ChevronRight size={18} />
          </button>
        </div>
        {!isCurrentWeek && (
          <Button variant="outline" onClick={() => setStart(mondayOf(localToday()))}>
            Heute
          </Button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-2">
          {me.planning && <Toggle checked={onlyMe} onChange={setOnlyMe} label="Nur mich" />}
          <Toggle checked={roomView} onChange={setRoomView} label="Raumansicht" />
        </div>
      </div>

      {/* Filters */}
      {!roomView && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input className={`${inputCls} pl-9`} placeholder="Person suchen…" value={q} onChange={(e) => setQ(e.target.value)} disabled={onlyMe} />
          </div>
          <Select className="!w-auto" value={teamId} onChange={(e) => setTeamId(Number(e.target.value))} disabled={onlyMe}>
            <option value={0}>Alle Teams</option>
            {meta?.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Select className="!w-auto" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="name">Alphabetisch</option>
            <option value="team">Nach Team</option>
            <option value="office">Büro-Tage zuerst</option>
          </Select>
          <div className="ml-auto hidden flex-wrap gap-3 text-xs text-slate-500 dark:text-slate-400 lg:flex">
            {STATUS_ORDER.filter((s) => s !== 'unknown').map((s) => (
              <span key={s} className="flex items-center gap-1.5">
                <span className={`h-2.5 w-2.5 rounded-sm ${STATUS[s].dot}`} />
                {STATUS[s].label}
              </span>
            ))}
          </div>
        </div>
      )}

      {isLoading || !week ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-10 text-center text-slate-400 dark:text-slate-500 shadow-sm ring-1 ring-slate-200 dark:ring-slate-700">Lade…</div>
      ) : roomView ? (
        <RoomView week={week} me={me} onBook={setDialog} />
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-900 shadow-sm ring-1 ring-slate-200 dark:ring-slate-700">
          <table className="w-full min-w-[760px] table-fixed border-separate border-spacing-0">
            <thead>
              <tr>
                <th className="sticky left-0 z-20 w-32 sm:w-52 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Users size={14} /> {rows.length} Personen
                  </span>
                </th>
                {week.days.map((d) => {
                  const st = dayStats.get(d)!;
                  const isToday = d === week.today;
                  return (
                    <th key={d} className={`border-b border-slate-200 dark:border-slate-800 px-1.5 py-2.5 text-center ${isToday ? 'bg-indigo-50/60 dark:bg-indigo-500/10' : ''}`}>
                      <div className={`text-sm font-semibold ${isToday ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-800 dark:text-slate-200'}`}>
                        {weekdayShort(d)} <span className="font-normal text-slate-500 dark:text-slate-400">{dayShort(d)}</span>
                      </div>
                      {holidays.has(d) ? (
                        <div className="mt-0.5 truncate text-[11px] font-medium text-orange-600 dark:text-orange-400">{holidays.get(d)}</div>
                      ) : (
                        <div className="mt-0.5 text-[11px] font-normal text-slate-500 dark:text-slate-400" title="Personen im Büro · freie Plätze">
                          <Building2 size={11} className="mr-0.5 inline -translate-y-px" />
                          {st.office} im Büro{totalDesks > 0 && <> · {Math.max(0, totalDesks - st.desksUsed)} frei</>}
                        </div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const self = u.id === me.id;
                return (
                  <tr key={u.id} className={self ? 'bg-indigo-50/40 dark:bg-indigo-500/10' : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/50'}>
                    <td className={`sticky left-0 z-10 border-b border-slate-100 dark:border-slate-800 px-3 sm:px-4 py-1.5 ${self ? 'bg-indigo-50 dark:bg-indigo-500/15' : 'bg-white dark:bg-slate-900'}`}>
                      <div className="flex items-center gap-2.5">
                        <Avatar user={u} className="hidden h-8 w-8 text-[11px] sm:flex" />
                        <div className="min-w-0">
                          <div className={`truncate text-sm font-medium ${self ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-800 dark:text-slate-200'}`}>{u.name}</div>
                          {u.team_id && <div className="truncate text-[11px] text-slate-400 dark:text-slate-500">{teamName.get(u.team_id)}</div>}
                        </div>
                      </div>
                    </td>
                    {week.days.map((d) => (
                      <td key={d} className={`border-b border-slate-100 dark:border-slate-800 px-1 py-1.5 ${d === week.today ? 'bg-indigo-50/40 dark:bg-indigo-500/10' : ''}`}>
                        <Cell
                          am={get(u.id, d, 'am')}
                          pm={get(u.id, d, 'pm')}
                          holiday={holidays.get(d)}
                          desks={desks}
                          emptyHint={u.id === me.id ? '+ eintragen' : undefined}
                          blocked={blockedHint(u.id, d)}
                          onClick={canEdit(u.id) ? () => setDialog({ userId: u.id, userName: u.name, day: d }) : undefined}
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400 dark:text-slate-500">
                    Keine Personen gefunden.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {dialog && week && <BookingDialog target={dialog} week={week} onClose={() => setDialog(null)} onToast={onToast} />}
      {toast && <Toast message={toast.msg} kind={toast.kind} onDone={() => setToast(null)} />}
    </div>
  );
}

function RoomView({ week, me, onBook }: { week: Week; me: Me; onBook: (t: DialogTarget) => void }) {
  const { data: meta } = useMeta();
  const names = useMemo(() => new Map(week.users.map((u) => [u.id, u.name])), [week]);
  const byDesk = useMemo(() => {
    const m = new Map<string, Booking>();
    for (const b of week.bookings) if (b.desk_id) m.set(`${b.desk_id}|${b.day}|${b.slot}`, b);
    return m;
  }, [week]);

  const firstName = (id?: number) => (id ? (names.get(id) ?? '?') : '');

  return (
    <div className="space-y-4">
      {meta?.rooms.map((room) => (
        <div key={room.id} className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-900 shadow-sm ring-1 ring-slate-200 dark:ring-slate-700">
          <table className="w-full min-w-[760px] table-fixed border-separate border-spacing-0">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 w-40 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-left text-sm font-semibold">
                  {room.name}
                  {room.location && <div className="text-[11px] font-normal text-slate-400 dark:text-slate-500">{room.location}</div>}
                </th>
                {week.days.map((d) => (
                  <th key={d} className={`border-b border-slate-200 dark:border-slate-800 px-1.5 py-2.5 text-center text-sm font-semibold ${d === week.today ? 'bg-indigo-50/60 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300' : ''}`}>
                    {weekdayShort(d)} <span className="font-normal text-slate-500 dark:text-slate-400">{dayShort(d)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {room.desks
                .filter((d) => d.active)
                .map((desk) => (
                  <tr key={desk.id}>
                    <td className="sticky left-0 z-10 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-200">Platz {desk.name}</td>
                    {week.days.map((d) => {
                      const am = byDesk.get(`${desk.id}|${d}|am`);
                      const pm = byDesk.get(`${desk.id}|${d}|pm`);
                      const free = !am && !pm;
                      const sameUser = am?.user_id === pm?.user_id;
                      const mine = am?.user_id === me.id || pm?.user_id === me.id;
                      return (
                        <td key={d} className={`border-b border-slate-100 dark:border-slate-800 px-1 py-1.5 ${d === week.today ? 'bg-indigo-50/40 dark:bg-indigo-500/10' : ''}`}>
                          {free && !me.planning ? (
                            <div className="flex h-11 w-full items-center justify-center rounded-lg border border-dashed border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-500/10 text-[13px] font-medium text-emerald-700 dark:text-emerald-300">
                              frei
                            </div>
                          ) : free ? (
                            <button
                              type="button"
                              onClick={() =>
                                onBook({
                                  userId: me.id,
                                  userName: me.name,
                                  day: d,
                                  preset: { am: { status: 'office', deskId: desk.id }, pm: { status: 'office', deskId: desk.id } },
                                })
                              }
                              className="flex h-11 w-full items-center justify-center rounded-lg border border-dashed border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-500/10 text-[13px] font-medium text-emerald-700 dark:text-emerald-300 transition hover:bg-emerald-100 dark:hover:bg-emerald-500/25"
                            >
                              frei · buchen
                            </button>
                          ) : (
                            <div className={`flex h-11 overflow-hidden rounded-lg text-[13px] font-semibold ${mine ? 'ring-2 ring-indigo-400' : ''}`}>
                              {sameUser ? (
                                <span className="flex flex-1 items-center justify-center truncate bg-indigo-900 px-2 text-white">{firstName(am?.user_id)}</span>
                              ) : (
                                [am, pm].map((b, i) => (
                                  <span
                                    key={i}
                                    className={`flex flex-1 items-center justify-center truncate px-1 ${b ? 'bg-indigo-900 text-white' : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'}`}
                                    title={i === 0 ? 'Vormittag' : 'Nachmittag'}
                                  >
                                    <span className="truncate">{b ? firstName(b.user_id).split(' ')[0] : 'frei'}</span>
                                  </span>
                                ))
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
      {!meta?.rooms.length && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-400 dark:text-slate-500 shadow-sm ring-1 ring-slate-200 dark:ring-slate-700">
          Noch keine Räume angelegt – das geht unter „Verwaltung“.
        </div>
      )}
    </div>
  );
}
