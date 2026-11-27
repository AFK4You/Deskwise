import { useMemo, useState } from 'react';
import { Check, Armchair } from 'lucide-react';
import type { Slot, SlotValue, Status, Week } from '../lib/api';
import { STATUS, STATUS_ORDER } from '../lib/status';
import { dayLong, weekdayShort, dayShort, WEEKDAYS, isoWeekday } from '../lib/dates';
import { useMeta, useSaveBooking } from '../lib/queries';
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
  const save = useSaveBooking();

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

  // Who occupies which desk on the selected days/slots (excluding this user)
  const occupied = useMemo(() => {
    const names = new Map(week.users.map((u) => [u.id, u.name]));
    const m = new Map<number, string>();
    for (const b of week.bookings) {
      if (b.desk_id && b.user_id !== target.userId && days.includes(b.day) && slotsInScope.includes(b.slot)) {
        m.set(b.desk_id, names.get(b.user_id) ?? '?');
      }
    }
    return m;
  }, [week, days, slotsInScope.join(), target.userId]);

  const submit = () => {
    save.mutate(
      { userId: target.userId, days, am, pm, repeatWeekly: repeat },
      {
        onSuccess: (res) => {
          if (res.conflicts > 0) onToast(`Serie gespeichert – an ${res.conflicts} Tag(en) war der Platz schon belegt (Büro ohne festen Platz).`);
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
          {target.userName} <span className="font-normal text-slate-500">· {dayLong(target.day)}</span>
        </span>
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button onClick={submit} disabled={save.isPending}>
            <Check size={16} /> Speichern
          </Button>
        </>
      }
    >
      {/* Half-day selector */}
      <div className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 text-sm font-medium">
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
            className={`rounded-lg py-1.5 transition ${mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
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
            onClick={() => setActive({ status: s, deskId: s === 'office' ? active.deskId : null })}
            className={`relative rounded-xl px-2 py-2.5 text-sm font-semibold transition ${STATUS[s].button} ${
              active.status === s ? 'ring-2 ring-indigo-500 ring-offset-2' : ''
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
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
              <Armchair size={16} /> Platz wählen
            </h3>
            <button
              type="button"
              onClick={() => setActive({ status: 'office', deskId: null })}
              className={`rounded-lg px-2 py-1 text-xs font-medium ${active.deskId === null ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500 hover:bg-slate-100'}`}
            >
              Ohne festen Platz
            </button>
          </div>
          <div className="space-y-3">
            {meta?.rooms.map((room) => {
              const desks = room.desks.filter((d) => d.active);
              if (!desks.length) return null;
              const free = desks.filter((d) => !occupied.has(d.id)).length;
              return (
                <div key={room.id}>
                  <div className="mb-1 flex items-baseline justify-between text-xs">
                    <span className="font-semibold text-slate-600">
                      {room.name}
                      {room.location && <span className="font-normal text-slate-400"> · {room.location}</span>}
                    </span>
                    <span className="text-slate-400">{free} frei</span>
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
                          title={by ? `belegt: ${by}` : 'frei'}
                          onClick={() => setActive({ status: 'office', deskId: d.id })}
                          className={`min-w-12 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                            selected
                              ? 'bg-indigo-600 text-white shadow'
                              : by
                                ? 'cursor-not-allowed bg-slate-100 text-slate-300 line-through'
                                : 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          {d.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {!meta?.rooms.length && <p className="text-sm text-slate-500">Noch keine Räume angelegt.</p>}
          </div>
        </div>
      )}

      {/* Apply to more days */}
      <div className="mt-5 border-t border-slate-100 pt-4">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">Für diese Tage übernehmen</p>
        <div className="flex flex-wrap gap-1.5">
          {week.days.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => toggleDay(d)}
              className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                days.includes(d) ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {weekdayShort(d)} <span className="opacity-60">{dayShort(d)}</span>
            </button>
          ))}
        </div>
        <div className="mt-4">
          <Toggle checked={repeat} onChange={setRepeat} label={<span>Wöchentlich wiederholen{repeat && <span className="text-slate-400"> · jeden {weekdaysInRepeat}</span>}</span>} />
        </div>
      </div>
    </Modal>
  );
}
