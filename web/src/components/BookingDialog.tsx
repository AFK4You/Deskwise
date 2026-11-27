import { useMemo, useState } from 'react';
import { Check, Armchair, Star, AlertTriangle, Eraser } from 'lucide-react';
import type { Slot, SlotValue, Status, Week } from '../lib/api';
import { STATUS, STATUS_ORDER } from '../lib/status';
import { dayLong, weekdayShort, dayShort, WEEKDAYS, isoWeekday } from '../lib/dates';
import { useDeleteBookings, useDeskLabels, useMe, useMeta, useSaveBooking } from '../lib/queries';
import { Button, Modal, Toggle } from './ui';

type Mode = 'full' | 'am' | 'pm';

export type DialogTarget = {
  userId: number;
  userName: string;
  day: string;
  preset?: { am: SlotValue; pm: SlotValue };
};

export function BookingDialog({
  target,
  week,
  onClose,
  onToast,
}: {
  target: DialogTarget;
  week: Week;
  onClose: () => void;
  onToast: (msg: string, kind?: 'info' | 'error') => void;
}) {
  const { data: meta } = useMeta();
  const deskLabels = useDeskLabels();
  const { data: me } = useMe();
  const save = useSaveBooking();
  const remove = useDeleteBookings();

  const current = (slot: Slot): SlotValue => {
    const b = week.bookings.find((x) => x.user_id === target.userId && x.day === target.day && x.slot === slot);
    return { status: b?.status ?? 'unknown', deskId: b?.desk_id ?? null };
  };
  const initial = target.preset ?? { am: current('am'), pm: current('pm') };
  const [am, setAm] = useState<SlotValue>(initial.am);
  const [pm, setPm] = useState<SlotValue>(initial.pm);
  const isSplit = initial.am.status !== initial.pm.status || initial.am.deskId !== initial.pm.deskId;
  const [mode, setMode] = useState<Mode>(isSplit ? 'am' : 'full');
  const [days, setDays] = useState<string[]>([target.day]);
  const [repeat, setRepeat] = useState(false);

  const active: SlotValue = mode === 'pm' ? pm : am;
  const setActive = (v: SlotValue) => {
    if (mode === 'full') {
      setAm(v);
      setPm(v);
    } else if (mode === 'am') setAm(v);
    else setPm(v);
  };
  const slotsInScope: Slot[] = mode === 'full' ? ['am', 'pm'] : [mode];

  const names = useMemo(() => new Map(week.users.map((u) => [u.id, u.name])), [week]);

  // Bookings of other users on a desk: "desk|day|slot" -> name
  const othersByDesk = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of week.bookings) {
      if (b.desk_id && b.user_id !== target.userId) m.set(`${b.desk_id}|${b.day}|${b.slot}`, names.get(b.user_id) ?? '?');
    }
    return m;
  }, [week, names, target.userId]);

  /** Where a desk is taken by someone else on the selected days in the given slots. */
  const takenOn = (deskId: number, slots: Slot[]) => {
    const hits: { day: string; name: string }[] = [];
    for (const day of days) {
      const name = slots.map((s) => othersByDesk.get(`${deskId}|${day}|${s}`)).find(Boolean);
      if (name) hits.push({ day, name });
    }
    return hits;
  };

  // Who occupies which desk on the selected days/slots (excluding this user)
  const occupied = useMemo(() => {
    const m = new Map<number, string>();
    for (const [key, name] of othersByDesk) {
      const [desk, day, slot] = key.split('|');
      if (days.includes(day) && slotsInScope.includes(slot as Slot)) m.set(Number(desk), name);
    }
    return m;
  }, [othersByDesk, days, slotsInScope.join()]);

  // Stammplatz of the person being booked (only if the desk still exists and is active)
  const defaultDeskId = useMemo(() => {
    const id = week.users.find((u) => u.id === target.userId)?.default_desk_id ?? null;
    const active = meta?.rooms.some((r) => r.desks.some((d) => d.id === id && d.active));
    return id && active ? id : null;
  }, [week, meta, target.userId]);
  const deskLabel = (id: number) => {
    const l = deskLabels.get(id);
    return l ? `${l.room} · Platz ${l.desk}` : `Platz #${id}`;
  };
  const dayLabel = (d: string) => `${weekdayShort(d)} ${dayShort(d)}`;
  const listTaken = (hits: { day: string; name: string }[]) => hits.map((h) => `${dayLabel(h.day)} (${h.name})`).join(', ');

  const defaultTaken = defaultDeskId ? takenOn(defaultDeskId, slotsInScope) : [];
  const pickOfficeDesk = () => (defaultDeskId && !defaultTaken.length ? defaultDeskId : null);
  const isSelf = me?.id === target.userId;

  // Final check before saving: chosen desks must be free on every selected day
  const sameDesk = am.status === 'office' && pm.status === 'office' && am.deskId === pm.deskId;
  const checks: { deskId: number | null; slots: Slot[]; label: string }[] = sameDesk
    ? [{ deskId: am.deskId, slots: ['am', 'pm'], label: '' }]
    : [
        { deskId: am.status === 'office' ? am.deskId : null, slots: ['am'], label: ' (Vormittag)' },
        { deskId: pm.status === 'office' ? pm.deskId : null, slots: ['pm'], label: ' (Nachmittag)' },
      ];
  const conflicts = checks.flatMap((c) => {
    if (!c.deskId) return [];
    const hits = takenOn(c.deskId, c.slots);
    return hits.length ? [{ deskId: c.deskId, label: c.label, hits }] : [];
  });

  // Selected days that have an entry of this person (only those can be removed)
  const daysWithEntry = days.filter((d) => week.bookings.some((b) => b.user_id === target.userId && b.day === d));
  const holidayNames = new Map(week.holidays.map((h) => [h.day, h.name]));
  const removeHint =
    daysWithEntry.length === 1 && holidayNames.has(daysWithEntry[0])
      ? `Entfernt den Eintrag – danach gilt wieder „${holidayNames.get(daysWithEntry[0])}“.`
      : 'Entfernt den Eintrag. Danach gilt wieder die Serie bzw. der Feiertag, sonst ist der Tag leer.';
  const removeEntries = () => {
    remove.mutate(
      { userId: target.userId, days: daysWithEntry },
      {
        onSuccess: () => onToast(daysWithEntry.length === 1 ? 'Eintrag gelöscht' : `${daysWithEntry.length} Einträge gelöscht`),
        onError: (e) => onToast((e as Error).message, 'error'),
      },
    );
    onClose();
  };

  const submit = () => {
    if (conflicts.length) return;
    save.mutate(
      { userId: target.userId, days, am, pm, repeatWeekly: repeat },
      {
        onSuccess: (res) => {
          if (res.conflicts > 0) onToast(`Serie gespeichert – an ${res.conflicts} Tag(en) ist der Platz durch eine ältere Serie belegt (Büro ohne festen Platz). Wird er frei, rückst du automatisch nach.`);
          else if (repeat) onToast('Wöchentliche Serie gespeichert');
        },
        onError: (e) => onToast((e as Error).message, 'error'),
      },
    );
    onClose();
  };

  const toggleDay = (d: string) =>
    setDays((prev) => (prev.includes(d) ? (prev.length > 1 ? prev.filter((x) => x !== d) : prev) : [...prev, d].sort()));

  const weekdaysInRepeat = [...new Set(days.map(isoWeekday))].map((w) => WEEKDAYS[w]).join(', ');

  return (
    <Modal
      title={
        <span>
          {target.userName} <span className="font-normal text-slate-500 dark:text-slate-400">· {dayLong(target.day)}</span>
        </span>
      }
      onClose={onClose}
      footer={
        <>
          {daysWithEntry.length > 0 && (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={removeEntries}
              disabled={remove.isPending}
              title={removeHint}
            >
              <Eraser size={16} /> {daysWithEntry.length > 1 ? `${daysWithEntry.length} Einträge löschen` : 'Eintrag löschen'}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button onClick={submit} disabled={save.isPending || conflicts.length > 0}>
            <Check size={16} /> Speichern
          </Button>
        </>
      }
    >
      {/* Half-day selector */}
      <div className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-sm font-medium">
        {(
          [
            ['full', 'Ganzer Tag'],
            ['am', 'Vormittag'],
            ['pm', 'Nachmittag'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              if (m === 'full') setPm(am);
              setMode(m);
            }}
            className={`rounded-lg py-1.5 transition ${mode === m ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}
          >
            {label}
            {m !== 'full' && mode !== 'full' && (
              <span className={`ml-1.5 inline-block h-2 w-2 rounded-full ${STATUS[(m === 'am' ? am : pm).status].dot}`} />
            )}
          </button>
        ))}
      </div>

      {/* Status buttons */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STATUS_ORDER.map((s: Status) => (
          <button
            key={s}
            type="button"
            onClick={() => setActive({ status: s, deskId: s === 'office' ? (active.status === 'office' ? active.deskId : pickOfficeDesk()) : null })}
            className={`relative rounded-xl px-2 py-2.5 text-sm font-semibold transition ${STATUS[s].button} ${
              active.status === s ? 'ring-2 ring-indigo-500 ring-offset-2 dark:ring-offset-slate-900' : ''
            }`}
          >
            {STATUS[s].label}
          </button>
        ))}
      </div>

      {/* Desk picker */}
      {active.status === 'office' && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200">
              <Armchair size={16} /> Platz wählen
            </h3>
            <button
              type="button"
              onClick={() => setActive({ status: 'office', deskId: null })}
              className={`rounded-lg px-2 py-1 text-xs font-medium ${active.deskId === null ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
            >
              Ohne festen Platz
            </button>
          </div>
          {defaultDeskId && defaultTaken.length > 0 && active.deskId !== defaultDeskId && (
            <div className="mb-3 flex gap-2 rounded-lg bg-amber-50 dark:bg-amber-500/15 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>
                {isSelf ? 'Dein Stammplatz' : `Der Stammplatz von ${target.userName}`} <b>{deskLabel(defaultDeskId)}</b> ist belegt: {listTaken(defaultTaken)}. Bitte
                einen anderen Platz wählen.
              </span>
            </div>
          )}
          <div className="space-y-3">
            {meta?.rooms.map((room) => {
              const desks = room.desks.filter((d) => d.active);
              if (!desks.length) return null;
              const free = desks.filter((d) => !occupied.has(d.id)).length;
              return (
                <div key={room.id}>
                  <div className="mb-1 flex items-baseline justify-between text-xs">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                      {room.name}
                      {room.location && <span className="font-normal text-slate-400 dark:text-slate-500"> · {room.location}</span>}
                    </span>
                    <span className="text-slate-400 dark:text-slate-500">{free} frei</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {desks.map((d) => {
                      const by = occupied.get(d.id);
                      const selected = active.deskId === d.id;
                      return (
                        <button
                          key={d.id}
                          type="button"
                          disabled={Boolean(by)}
                          title={`${by ? `belegt: ${by}` : 'frei'}${d.id === defaultDeskId ? ' · Stammplatz' : ''}`}
                          onClick={() => setActive({ status: 'office', deskId: d.id })}
                          className={`min-w-12 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                            selected
                              ? 'bg-indigo-600 text-white shadow'
                              : by
                                ? 'cursor-not-allowed bg-slate-100 dark:bg-slate-800 text-slate-300 dark:text-slate-600 line-through'
                                : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 ring-1 ring-inset ring-emerald-200 dark:ring-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-500/25'
                          }`}
                        >
                          {d.name}
                          {d.id === defaultDeskId && <Star size={11} className="-mt-0.5 ml-1 inline fill-current" aria-label="Stammplatz" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {!meta?.rooms.length && <p className="text-sm text-slate-500 dark:text-slate-400">Noch keine Räume angelegt.</p>}
          </div>
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="mt-4 flex gap-2 rounded-lg bg-rose-50 dark:bg-rose-500/15 px-3 py-2 text-sm text-rose-800 dark:text-rose-200">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <div>
            {conflicts.map((c) => (
              <div key={c.label}>
                <b>{deskLabel(c.deskId)}</b>
                {c.label} ist bereits belegt: {listTaken(c.hits)}.
              </div>
            ))}
            <div className="mt-0.5">Bitte einen anderen Platz wählen oder die Tage anpassen.</div>
          </div>
        </div>
      )}

      {/* Apply to more days */}
      <div className="mt-5 border-t border-slate-100 dark:border-slate-800 pt-4">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">Für diese Tage übernehmen</p>
        <div className="flex flex-wrap gap-1.5">
          {week.days.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => toggleDay(d)}
              className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                days.includes(d) ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {weekdayShort(d)} <span className="opacity-60">{dayShort(d)}</span>
            </button>
          ))}
        </div>
        <div className="mt-4">
          <Toggle checked={repeat} onChange={setRepeat} label={<span>Wöchentlich wiederholen{repeat && <span className="text-slate-400 dark:text-slate-500"> · jeden {weekdaysInRepeat}</span>}</span>} />
        </div>
      </div>
    </Modal>
  );
}
