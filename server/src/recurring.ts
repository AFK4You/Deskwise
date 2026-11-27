import type { TransactionSql } from 'postgres';
import { sql, type Sql } from './db.js';
import { addDays, today } from './dates.js';
import { config } from './config.js';

type Tx = Sql | TransactionSql<{ date: string }>;

/**
 * Writes the bookings of recurring rules into the bookings table up to the horizon.
 * Never overwrites existing rows (explicit bookings win). If the rule's desk is
 * already taken on a day, the day is booked as office without a fixed desk.
 */
export async function materialize(tx: Tx, opts: { ruleId?: number; from?: string } = {}) {
  const from = opts.from ?? today();
  const to = addDays(today(), config.recurringWeeksAhead * 7);
  const ruleFilter = opts.ruleId ?? null;
  for (const withDesk of [true, false]) {
    await tx`
      insert into bookings (user_id, day, slot, status, desk_id, rule_id)
      select r.user_id, d::date, s.slot, s.status, case when ${withDesk} then s.desk_id else null end, r.id
      from recurring_rules r
      join users u on u.id = r.user_id and u.active
      cross join generate_series(${from}::date, ${to}::date, interval '1 day') d
      cross join lateral (values ('am', r.am_status, r.am_desk_id), ('pm', r.pm_status, r.pm_desk_id)) s(slot, status, desk_id)
      where (${ruleFilter}::int is null or r.id = ${ruleFilter}::int)
        and extract(isodow from d) = r.weekday
        and d >= r.valid_from
        and not exists (select 1 from holidays h where h.day = d::date)
      on conflict do nothing`;
  }
}

export function startRecurringJob(log: (msg: string) => void) {
  const run = () =>
    materialize(sql).catch((err) => log(`recurring job failed: ${(err as Error).message}`));
  void run();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}
