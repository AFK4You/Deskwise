import { sql } from './db.js';
import { today } from './dates.js';
import { promoteWaiting } from './recurring.js';
import { publish } from './events.js';

/**
 * Deactivates a user (admin UI or SCIM): ends sessions, removes series and future
 * bookings so that their desks become free, keeps past bookings as history.
 */
export async function deactivateUser(userId: number) {
  const freed = await sql.begin(async (tx) => {
    await tx`update users set active = false where id = ${userId}`;
    await tx`delete from sessions where user_id = ${userId}`;
    await tx`delete from recurring_rules where user_id = ${userId}`;
    const rows = await tx<{ day: string }[]>`delete from bookings where user_id = ${userId} and day > ${today()} returning day`;
    return rows.map((r) => r.day);
  });
  const promoted = await promoteWaiting();
  const days = [...new Set([...freed, ...promoted])];
  if (days.length) await publish({ type: 'bookings', days });
}
