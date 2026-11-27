import type { TransactionSql } from 'postgres';
import { sql, isUniqueViolation, type Sql } from './db.js';
import { addDays, today } from './dates.js';
import { config } from './config.js';
import { publish } from './events.js';

type Tx = Sql | TransactionSql<{ date: string }>;

/** SQL: the desk the series wants for this half-day (needs aliases b = bookings, r = recurring_rules). */
export const RULE_DESK = sql`(case b.slot when 'am' then r.am_desk_id else r.pm_desk_id end)`;

/** Last day that recurring rules are written for (today + RECURRING_WEEKS_AHEAD weeks). */
function horizon(): string {
  return addDays(today(), config.recurringWeeksAhead * 7);
}

/**
 * Writes the bookings of recurring rules into the bookings table up to the horizon.
 * Never overwrites existing rows (explicit bookings win). If the rule's desk is
 * already taken on a day, the day is booked as office without a fixed desk.
 *
 * Several rules competing for the same desk: the older rule wins. Rows are inserted
 * in rule age order, so ON CONFLICT DO NOTHING skips the younger ones deterministically.
 */
export async function materialize(tx: Tx, opts: { ruleId?: number; from?: string } = {}) {
  const from = opts.from ?? today();
  const to = horizon();
  const ruleFilter = opts.ruleId ?? null;
  for (const withDesk of [true, false]) {
    await tx`
      insert into bookings (user_id, day, slot, status, desk_id, rule_id)
      select r.user_id, d::date, s.slot, s.status, case when ${withDesk} then s.desk_id else null end, r.id
      from recurring_rules r
      join users u on u.id = r.user_id and u.active and u.planning
      cross join generate_series(${from}::date, ${to}::date, interval '1 day') d
      cross join lateral (values ('am', r.am_status, r.am_desk_id), ('pm', r.pm_status, r.pm_desk_id)) s(slot, status, desk_id)
      where (${ruleFilter}::int is null or r.id = ${ruleFilter}::int)
        and extract(isodow from d) = r.weekday
        and d >= r.valid_from
        and not exists (select 1 from holidays h where h.day = d::date)
      order by r.created_at, r.id, d, s.slot
      on conflict do nothing`;
  }
}

/** Rule bookings beyond the horizon (e.g. after lowering RECURRING_WEEKS_AHEAD) are removed. */
async function trimBeyondHorizon(tx: Tx): Promise<string[]> {
  const rows = await tx<{ day: string }[]>`
    delete from bookings where rule_id is not null and day > ${horizon()} returning day`;
  return [...new Set(rows.map((r) => r.day))];
}

/**
 * Series days that lost their desk to an older series (booked as office without desk)
 * get the desk back as soon as it is free again – oldest series first.
 * Returns the days that changed.
 */
export async function promoteWaiting(): Promise<string[]> {
  const waiting = await sql<{ user_id: number; day: string; slot: string; desk_id: number }[]>`
    select b.user_id, b.day, b.slot, x.desk_id
    from bookings b
    join recurring_rules r on r.id = b.rule_id
    cross join lateral (select ${RULE_DESK} as desk_id) x
    join desks d on d.id = x.desk_id and d.active
    where b.day >= ${today()} and b.status = 'office' and b.desk_id is null
      and not exists (select 1 from bookings o where o.desk_id = x.desk_id and o.day = b.day and o.slot = b.slot)
    order by r.created_at, r.id, b.day, b.slot`;
  const changed = new Set<string>();
  for (const w of waiting) {
    try {
      const res = await sql`
        update bookings set desk_id = ${w.desk_id}, conflict_notified = false, updated_at = now()
        where user_id = ${w.user_id} and day = ${w.day} and slot = ${w.slot} and desk_id is null and status = 'office'`;
      if (res.count) changed.add(w.day);
    } catch (err) {
      // Another waiting series (or a booking in the meantime) took the desk first
      if (!isUniqueViolation(err, 'bookings_desk_unique')) throw err;
    }
  }
  return [...changed];
}

/**
 * After bookings changed (or desks became free): waiting series move up, then all browsers
 * are told which days to reload.
 */
export async function afterBookingsChanged(days: string[] = []) {
  const all = [...new Set([...days, ...(await promoteWaiting())])];
  if (all.length) await publish({ type: 'bookings', days: all });
}

/** Fill up to the horizon, trim beyond it and let waiting series move up. */
async function runRecurring() {
  await materialize(sql);
  await afterBookingsChanged(await trimBeyondHorizon(sql));
}

export function startRecurringJob(log: (msg: string) => void) {
  const run = () => runRecurring().catch((err) => log(`recurring job failed: ${(err as Error).message}`));
  void run();
  // Hourly: new day at the end of the horizon and moving up waiting series
  setInterval(run, 60 * 60 * 1000).unref();
}
