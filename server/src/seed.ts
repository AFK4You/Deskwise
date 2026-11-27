import { sql } from './db.js';
import { config } from './config.js';
import { hashPassword } from './auth.js';
import { germanHolidays } from './holidays.js';
import { addDays, isoWeekday, mondayOf, today } from './dates.js';

/**
 * First admin from ADMIN_EMAIL / ADMIN_PASSWORD – only while there is no admin at all.
 * Afterwards the variables are ignored (e.g. when the admin changed the e-mail address).
 */
export async function ensureAdmin(log: (msg: string) => void) {
  if (!config.adminEmail || !config.adminPassword) return;
  const [existing] = await sql`select id from users where role = 'admin' or email = ${config.adminEmail} limit 1`;
  if (existing) return;
  // Emergency access: a pure admin account that does not appear in the planning
  await sql`insert into users (email, name, role, planning, password_hash)
            values (${config.adminEmail}, 'Administrator', 'admin', false, ${await hashPassword(config.adminPassword)})`;
  log(`admin user created: ${config.adminEmail}`);
}

/** Demo data for test installations (SEED_DEMO=true). Only runs on an empty rooms table. */
export async function seedDemo(log: (msg: string) => void) {
  if (!config.seedDemo) return;
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from rooms`;
  if (n > 0) return;

  const teams = await sql<{ id: number }[]>`
    insert into teams (name) values ('Service'), ('Entwicklung'), ('Vertrieb') returning id`;
  for (const [i, room] of ['Office 18', 'Office 19', 'Office 20', 'Office 21', 'Office 23'].entries()) {
    const [r] = await sql<{ id: number }[]>`insert into rooms (name, location, sort) values (${room}, '1. OG', ${i}) returning id`;
    for (const d of ['01', '02', '03', '04']) await sql`insert into desks (room_id, name) values (${r.id}, ${d})`;
  }
  const names = [
    'Anna Berger', 'Ben Hoffmann', 'Clara Neumann', 'David Schröder', 'Eva Zimmermann', 'Felix Wagner',
    'Greta Koch', 'Hannes Braun', 'Ida Lehmann', 'Jonas Krüger', 'Katrin Vogel', 'Lukas Hartmann',
    'Mia Lorenz', 'Noah Fuchs', 'Olivia Peters', 'Paul Richter',
  ];
  const pw = await hashPassword('demo1234');
  const users: number[] = [];
  for (const [i, name] of names.entries()) {
    const email = `${name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(' ', '.')}@example.com`;
    const [u] = await sql<{ id: number }[]>`
      insert into users (email, name, team_id, password_hash) values (${email}, ${name}, ${teams[i % 3].id}, ${pw})
      on conflict (email) do nothing returning id`;
    if (u) users.push(u.id);
  }
  const year = Number(today().slice(0, 4));
  for (const y of [year, year + 1]) {
    const list = germanHolidays(y, config.holidayState);
    await sql`insert into holidays ${sql(list, 'day', 'name')} on conflict do nothing`;
  }

  const desks = await sql<{ id: number }[]>`select id from desks order by id`;
  const start = mondayOf(today());
  const statuses = ['home', 'home', 'home', 'office', 'office', 'office', 'vacation', 'out', 'absent'];
  for (let day = addDays(start, -7); day <= addDays(start, 13); day = addDays(day, 1)) {
    if (isoWeekday(day) > 5) continue;
    for (const [i, userId] of users.entries()) {
      const status = statuses[(i * 7 + Number(day.slice(8)) * 3) % statuses.length];
      const deskId = status === 'office' ? desks[(i * 3) % desks.length].id : null;
      for (const slot of ['am', 'pm']) {
        await sql`insert into bookings (user_id, day, slot, status, desk_id)
                  values (${userId}, ${day}, ${slot}, ${status}, ${deskId}) on conflict do nothing`;
      }
    }
  }
  log('demo data seeded (password for demo users: demo1234)');
}
