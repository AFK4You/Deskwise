import type { TransactionSql } from 'postgres';
import { sql, type Sql } from './db.js';
import { addDays, today } from './dates.js';
import { getSettings } from './settings.js';
import { publish } from './events.js';

type Tx = Sql | TransactionSql<{ date: string }>;

/** Last day that recurring rules are written for (today + "weeks ahead" from Verwaltung → Serien). */
export async function horizon(): Promise<string> {
  return addDays(today(), (await getSettings('series')).weeksAhead * 7);
}

/**
 * Writes the bookings of recurring rules into the bookings table up to the horizon and
 * returns the days that got new entries. Never overwrites existing rows: explicit bookings
 * win, and a desk that is already taken leaves that half-day empty ("blocked", see below).
 *
 * Several rules competing for the same desk: the older rule wins. Rows are inserted in rule
 * age order, so ON CONFLICT DO NOTHING skips the younger ones deterministically. Running this
 * again after a desk became free lets the waiting series move up – oldest first.
 */
export async function materialize(tx: Tx, opts: { ruleId?: number; from?: string } = {}): Promise<string[]> {
  const from = opts.from ?? today();
  const to = await horizon();
  const ruleFilter = opts.ruleId ?? null;
  const rows = await tx<{ day: string }[]>`
    insert into bookings (user_id, day, slot, status, desk_id, rule_id)
    select r.user_id, d::date, s.slot, s.status, s.desk_id, r.id
    from recurring_rules r
    join users u on u.id = r.user_id and u.active and u.planning
    cross join generate_series(${from}::date, ${to}::date, interval '1 day') d
    cross join lateral (values ('am', r.am_status, r.am_desk_id), ('pm', r.pm_status, r.pm_desk_id)) s(slot, status, desk_id)
    where (${ruleFilter}::int is null or r.id = ${ruleFilter}::int)
      and extract(isodow from d) = r.weekday
      and d >= r.valid_from
      and not exists (select 1 from holidays h where h.day = d::date)
    order by r.created_at, r.id, d, s.slot
    on conflict do nothing
    returning day`;
  return [...new Set(rows.map((r) => r.day))];
}

export type BlockedSlot = { rule_id: number; user_id: number; day: string; slot: 'am' | 'pm'; desk_id: number };

/**
 * Series half-days that should be "Büro" but have no entry: the series' desk is taken
 * (by an older series or a single booking). Everything else is filled by materialize().
 */
export async function blockedSlots(opts: { from?: string; to?: string; userId?: number; ruleId?: number } = {}) {
  const from = opts.from && opts.from > today() ? opts.from : today();
  const end = await horizon();
  const to = opts.to && opts.to < end ? opts.to : end;
  if (from > to) return [];
  return sql<BlockedSlot[]>`
    select r.id as rule_id, r.user_id, d::date::text as day, s.slot, s.desk_id
    from recurring_rules r
    join users u on u.id = r.user_id and u.active and u.planning
    cross join generate_series(${from}::date, ${to}::date, interval '1 day') d
    cross join lateral (values ('am', r.am_status, r.am_desk_id), ('pm', r.pm_status, r.pm_desk_id)) s(slot, status, desk_id)
    where s.status = 'office'
      and (${opts.userId ?? null}::int is null or r.user_id = ${opts.userId ?? null}::int)
      and (${opts.ruleId ?? null}::int is null or r.id = ${opts.ruleId ?? null}::int)
      and extract(isodow from d) = r.weekday
      and d >= r.valid_from
      and not exists (select 1 from holidays h where h.day = d::date)
      and not exists (select 1 from bookings b where b.user_id = r.user_id and b.day = d::date and b.slot = s.slot)
    order by r.user_id, d, s.slot`;
}

/**
 * After bookings changed (or desks became free): waiting series move up, then all browsers
 * are told which days to reload.
 */
export async function afterBookingsChanged(days: string[] = []) {
  const all = [...new Set([...days, ...(await materialize(sql))])];
  if (all.length) await publish({ type: 'bookings', days: all });
}

/** Rule bookings beyond the horizon (e.g. after lowering "weeks ahead") are removed. */
async function trimBeyondHorizon(): Promise<string[]> {
  const rows = await sql<{ day: string }[]>`
    delete from bookings where rule_id is not null and day > ${await horizon()} returning day`;
  await sql`delete from series_conflicts where day < ${today()}`;
  return [...new Set(rows.map((r) => r.day))];
}

/** Fill up to the horizon, trim beyond it and let waiting series move up. */
export async function runRecurring() {
  await afterBookingsChanged(await trimBeyondHorizon());
}

export function startRecurringJob(log: (msg: string) => void) {
  const run = runRecurring;
  const safeRun = () => run().catch((err) => log(`recurring job failed: ${(err as Error).message}`));
  void safeRun();
  // Hourly: new day at the end of the horizon and moving up waiting series
  setInterval(safeRun, 60 * 60 * 1000).unref();
}
