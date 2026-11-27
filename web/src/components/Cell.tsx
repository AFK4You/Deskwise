import { Repeat, AlertTriangle } from 'lucide-react';
import type { Booking } from '../lib/api';
import { STATUS } from '../lib/status';

type DeskLabels = Map<number, { room: string; desk: string }>;

export function bookingLabel(b: Booking | undefined, desks: DeskLabels, compact = false) {
  if (!b) return STATUS.unknown.label;
  if (b.status === 'office' && b.desk_id) {
    const d = desks.get(b.desk_id);
    if (d) return compact ? `${d.room.replace(/^\D+/, '')}·${d.desk}` : `${d.room} · ${d.desk}`;
  }
  return compact && b.status === 'home' ? 'HO' : STATUS[b.status].label;
}

function same(a?: Booking, b?: Booking) {
  return (a?.status ?? 'unknown') === (b?.status ?? 'unknown') && (a?.desk_id ?? null) === (b?.desk_id ?? null);
}

export function Cell({
  am,
  pm,
  holiday,
  desks,
  onClick,
  highlight,
  emptyHint,
}: {
  am?: Booking;
  pm?: Booking;
  holiday?: string;
  desks: DeskLabels;
  onClick?: () => void;
  highlight?: boolean;
  emptyHint?: string;
}) {
  const empty = !am && !pm;
  const interactive = Boolean(onClick);
  const base = `group relative flex h-11 w-full overflow-hidden rounded-lg text-[13px] font-semibold transition ${
    interactive ? 'cursor-pointer hover:brightness-110 hover:shadow-md focus-visible:ring-2 focus-visible:ring-indigo-500 outline-none' : 'cursor-default'
  } ${highlight ? 'ring-2 ring-indigo-400 ring-offset-1 dark:ring-offset-slate-900' : ''}`;

  if (empty && holiday) {
    return (
      <button type="button" disabled={!interactive} onClick={onClick} className={`${base} items-center justify-center bg-orange-50 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400`} title={holiday}>
        <span className="truncate px-2">{holiday}</span>
      </button>
    );
  }

  const recurring = am?.recurring || pm?.recurring;
  const lost = am?.desk_lost || pm?.desk_lost;
  const lostIcon = lost && (
    <AlertTriangle size={12} className="absolute left-1.5 top-1.5 text-amber-300" aria-label="Serienplatz belegt" />
  );
  const lostTitle = lost ? 'Der Platz dieser Serie ist an diesem Tag durch eine ältere Serie belegt – Büro ohne festen Platz. Wird er frei, rückst du automatisch nach.' : undefined;
  if (same(am, pm)) {
    const s = STATUS[am?.status ?? 'unknown'];
    return (
      <button type="button" disabled={!interactive} onClick={onClick} className={`${base} items-center justify-center ${s.cell}`} title={lostTitle}>
        {lostIcon}
        <span className="truncate px-2">{empty ? (emptyHint ?? '—') : bookingLabel(am, desks)}</span>
        {recurring && <Repeat size={11} className="absolute right-1.5 top-1.5 opacity-60" />}
      </button>
    );
  }
  return (
    <button
      type="button"
      disabled={!interactive}
      onClick={onClick}
      className={base}
      title={`Vormittag: ${bookingLabel(am, desks)} · Nachmittag: ${bookingLabel(pm, desks)}${lostTitle ? `\n${lostTitle}` : ''}`}
    >
      {lostIcon}
      {[am, pm].map((b, i) => (
        <span key={i} className={`flex flex-1 items-center justify-center truncate px-1 ${STATUS[b?.status ?? 'unknown'].cell}`}>
          <span className="truncate">{bookingLabel(b, desks, true)}</span>
        </span>
      ))}
      {recurring && <Repeat size={11} className="absolute right-1.5 top-1.5 text-white/70" />}
    </button>
  );
}
