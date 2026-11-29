import { sql } from './db.js';
import { today } from './dates.js';
import { getSettings, updateSettings } from './settings.js';
import { publish } from './events.js';

// Data retention (Verwaltung → Datenschutz): once a day old data is deleted for good.
//  - bookings (and holidays) older than `bookingMonths`
//  - users that have been inactive for more than `inactiveUserDays`, with everything that
//    belongs to them (bookings, series, sessions, group memberships cascade in the database)

export type RetentionCounts = { bookings: number; holidays: number; users: number };

/** First day that is kept: today minus `months` months (as 'YYYY-MM-DD'). */
function keepFrom(months: number): string {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

/** What the next run would delete. */
export async function retentionPreview(): Promise<RetentionCounts & { keepFrom: string }> {
  const r = await getSettings('retention');
  const from = keepFrom(r.bookingMonths);
  const [c] = await sql<RetentionCounts[]>`
    select
      (select count(*)::int from bookings where day < ${from}) as bookings,
      (select count(*)::int from holidays where day < ${from}) as holidays,
      (select count(*)::int from users
        where not active and deactivated_at < now() - make_interval(days => ${r.inactiveUserDays})) as users`;
  return { ...c, keepFrom: from };
}

/** Deletes old data now and records the result. */
export async function runRetention(): Promise<RetentionCounts> {
  const r = await getSettings('retention');
  const from = keepFrom(r.bookingMonths);
  const counts = await sql.begin(async (tx) => {
    const users = await tx`
      delete from users where not active and deactivated_at < now() - make_interval(days => ${r.inactiveUserDays})`;
    const bookings = await tx`delete from bookings where day < ${from}`;
    const holidays = await tx`delete from holidays where day < ${from}`;
    return { bookings: bookings.count, holidays: holidays.count, users: users.count };
  });
  await updateSettings('retention', { lastRun: new Date().toISOString(), lastResult: counts });
  if (counts.users) await publish({ type: 'meta' });
  return counts;
}

/** Runs once a day (checked hourly) while retention is enabled. */
export function startRetentionJob(log: (msg: string) => void) {
  const run = async () => {
    const r = await getSettings('retention');
    if (!r.enabled || r.lastRun?.slice(0, 10) === new Date().toISOString().slice(0, 10)) return;
    const c = await runRetention();
    log(`retention: deleted ${c.bookings} bookings, ${c.holidays} holidays, ${c.users} inactive users`);
  };
  const safeRun = () => run().catch((err) => log(`retention job failed: ${(err as Error).message}`));
  setTimeout(safeRun, 60_000).unref();
  setInterval(safeRun, 60 * 60 * 1000).unref();
}
