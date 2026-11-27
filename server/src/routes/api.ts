import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, isUniqueViolation } from '../db.js';
import { createSession, destroySession, hashPassword, loginFailed, loginLockedFor, loginSucceeded, needsRehash, verifyPassword } from '../auth.js';
import { localAuthMode } from '../oidc.js';
import { ssoConfig } from '../settings.js';
import { DATE_RE, addDays, isoWeekday, mondayOf, today } from '../dates.js';
import { materialize, promoteWaiting } from '../recurring.js';
import { publish, subscribe } from '../events.js';

export const STATUSES = ['office', 'home', 'vacation', 'out', 'absent', 'holiday', 'school', 'unknown'] as const;

const date = z.string().regex(DATE_RE);
const slotSchema = z.object({
  status: z.enum(STATUSES),
  deskId: z.number().int().positive().nullable().optional(),
});

export function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (req.user?.role !== 'admin') {
    reply.code(403).send({ error: 'Nur für Administratoren' });
    return false;
  }
  return true;
}

export async function isActiveDesk(deskId: number): Promise<boolean> {
  const [d] = await sql`select 1 from desks where id = ${deskId} and active`;
  return Boolean(d);
}

function canEditUser(req: FastifyRequest, userId: number) {
  return req.user!.id === userId || req.user!.role === 'admin';
}

export function registerApiRoutes(app: FastifyInstance) {
  app.get('/api/health', async () => {
    await sql`select 1`;
    return { ok: true };
  });

  app.get('/api/config', async () => {
    const [sso, mode] = await Promise.all([ssoConfig(), localAuthMode()]);
    return { localAuth: mode !== 'off', localAdminsOnly: mode === 'admins', oidc: sso ? { label: sso.label } : null };
  });

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const mode = await localAuthMode();
      if (mode === 'off') return reply.code(404).send({ error: 'Lokale Anmeldung deaktiviert' });
      const body = z.object({ email: z.string().max(320), password: z.string().max(1024) }).parse(req.body);
      const email = body.email.trim().toLowerCase();
      const locked = loginLockedFor(email);
      if (locked) {
        return reply
          .code(429)
          .send({ error: `Zu viele Fehlversuche – bitte in ${Math.ceil(locked / 60000)} Minuten erneut versuchen.` });
      }
      const [user] = await sql<{ id: number; password_hash: string | null; role: string }[]>`
        select id, password_hash, role from users where email = ${email} and active`;
      const ok = await verifyPassword(body.password, user?.password_hash ?? null);
      if (!user || !ok) {
        loginFailed(email);
        req.log.warn({ email, ip: req.ip }, 'login failed');
        return reply.code(401).send({ error: 'E-Mail oder Passwort falsch' });
      }
      loginSucceeded(email);
      if (needsRehash(user.password_hash)) {
        await sql`update users set password_hash = ${await hashPassword(body.password)} where id = ${user.id}`;
      }
      // While SSO is active, local passwords are only an emergency access for admins
      if (mode === 'admins' && user.role !== 'admin') {
        return reply.code(403).send({ error: 'Bitte mit dem Microsoft-Konto anmelden.' });
      }
      await createSession(reply, user.id);
      return { ok: true };
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    await destroySession(req, reply);
    return { ok: true };
  });

  app.get('/api/me', async (req) => req.user);

  app.patch('/api/me', async (req, reply) => {
    if (req.body && typeof req.body === 'object' && 'teamId' in req.body) {
      return reply.code(403).send({ error: 'Das Team wird von der Verwaltung festgelegt' });
    }
    const body = z.object({ defaultDeskId: z.number().int().positive().nullable().optional() }).parse(req.body);
    if (body.defaultDeskId && !(await isActiveDesk(body.defaultDeskId))) {
      return reply.code(400).send({ error: 'Platz nicht verfügbar' });
    }
    if (body.defaultDeskId !== undefined) {
      await sql`update users set default_desk_id = ${body.defaultDeskId} where id = ${req.user!.id}`;
    }
    await publish({ type: 'meta' });
    return { ok: true };
  });

  app.get('/api/meta', async () => {
    const [teams, rooms, desks] = await Promise.all([
      sql`select id, name from teams order by name`,
      sql`select id, name, location, sort from rooms order by sort, name`,
      sql`select id, room_id, name, active from desks order by name`,
    ]);
    return {
      teams,
      rooms: rooms.map((r) => ({ ...r, desks: desks.filter((d) => d.room_id === r.id) })),
    };
  });

  app.get('/api/week', async (req) => {
    const q = z.object({ start: date.optional() }).parse(req.query);
    const start = mondayOf(q.start ?? today());
    const end = addDays(start, 4);
    const [users, bookings, holidays] = await Promise.all([
      sql`select id, name, team_id, default_desk_id from users where active and planning order by name`,
      sql`select b.user_id, b.day, b.slot, b.status, b.desk_id, (b.rule_id is not null) as recurring,
                 (b.status = 'office' and b.desk_id is null
                   and (case b.slot when 'am' then r.am_desk_id else r.pm_desk_id end) is not null) as desk_lost
          from bookings b left join recurring_rules r on r.id = b.rule_id
          where b.day between ${start} and ${end}`,
      sql`select day, name from holidays where day between ${start} and ${end}`,
    ]);
    return {
      start,
      days: [0, 1, 2, 3, 4].map((i) => addDays(start, i)),
      today: today(),
      users,
      bookings,
      holidays,
    };
  });

  // Remove entries again: afterwards a series (re-filled right away) or a holiday applies again
  app.delete('/api/bookings', async (req, reply) => {
    const body = z.object({ userId: z.number().int(), days: z.array(date).min(1).max(31) }).parse(req.body);
    if (!canEditUser(req, body.userId)) return reply.code(403).send({ error: 'Keine Berechtigung' });
    const removed = await sql.begin(async (tx) => {
      const rows = await tx<{ day: string }[]>`
        delete from bookings where user_id = ${body.userId} and day in ${tx(body.days)} returning day`;
      // Series of this user fill the days again (holidays are skipped by materialize)
      const from = [...body.days].sort()[0];
      const rules = await tx<{ id: number }[]>`select id from recurring_rules where user_id = ${body.userId}`;
      for (const r of rules) await materialize(tx, { ruleId: r.id, from: from < today() ? today() : from });
      return rows.length;
    });
    const promoted = await promoteWaiting();
    await publish({ type: 'bookings', days: [...new Set([...body.days, ...promoted])] });
    return { ok: true, removed };
  });

  app.put('/api/bookings', async (req, reply) => {
    const body = z
      .object({
        userId: z.number().int(),
        days: z.array(date).min(1).max(31),
        am: slotSchema,
        pm: slotSchema,
        repeatWeekly: z.boolean().default(false),
      })
      .parse(req.body);
    if (!canEditUser(req, body.userId)) return reply.code(403).send({ error: 'Keine Berechtigung' });
    const [target] = await sql<{ planning: boolean }[]>`select planning from users where id = ${body.userId} and active`;
    if (!target?.planning) return reply.code(400).send({ error: 'Dieses Konto erscheint nicht in der Planung' });
    if (body.days.some((d) => isoWeekday(d) > 5)) return reply.code(400).send({ error: 'Nur Werktage buchbar' });
    const slots = (['am', 'pm'] as const).map((slot) => {
      const v = body[slot];
      return { slot, status: v.status, deskId: v.status === 'office' ? (v.deskId ?? null) : null };
    });
    const deskIds = slots.map((s) => s.deskId).filter((x): x is number => x !== null);
    if (deskIds.length) {
      const found = await sql`select id from desks where id in ${sql(deskIds)} and active`;
      if (found.length !== new Set(deskIds).size) return reply.code(400).send({ error: 'Platz nicht verfügbar' });
    }

    let conflicts = 0;
    try {
      await sql.begin(async (tx) => {
        for (const day of body.days) {
          for (const s of slots) {
            await tx`
              insert into bookings (user_id, day, slot, status, desk_id, rule_id, updated_at)
              values (${body.userId}, ${day}, ${s.slot}, ${s.status}, ${s.deskId}, null, now())
              on conflict (user_id, day, slot) do update
                set status = excluded.status, desk_id = excluded.desk_id, rule_id = null, updated_at = now()`;
          }
        }
        if (body.repeatWeekly) {
          const byWeekday = new Map(body.days.map((d) => [isoWeekday(d), d]));
          for (const [weekday, day] of byWeekday) {
            const [am, pm] = slots;
            const [rule] = await tx<{ id: number }[]>`
              insert into recurring_rules (user_id, weekday, am_status, am_desk_id, pm_status, pm_desk_id, valid_from)
              values (${body.userId}, ${weekday}, ${am.status}, ${am.deskId}, ${pm.status}, ${pm.deskId}, ${day})
              on conflict (user_id, weekday) do update set
                am_status = excluded.am_status, am_desk_id = excluded.am_desk_id,
                pm_status = excluded.pm_status, pm_desk_id = excluded.pm_desk_id,
                valid_from = excluded.valid_from
              returning id`;
            await tx`delete from bookings where rule_id = ${rule.id} and day > ${day}`;
            await materialize(tx, { ruleId: rule.id, from: addDays(day, 1) });
            if (deskIds.length) {
              const [c] = await tx<{ n: number }[]>`
                select count(distinct b.day)::int as n from bookings b
                where b.rule_id = ${rule.id} and b.status = 'office' and b.desk_id is null`;
              conflicts += c.n;
            }
            // The user sees these conflicts right away in the dialog – no extra mail
            await tx`update bookings set conflict_notified = true
                     where rule_id = ${rule.id} and status = 'office' and desk_id is null`;
          }
        }
      });
    } catch (err) {
      if (isUniqueViolation(err, 'bookings_desk_unique')) {
        return reply.code(409).send({ error: 'Dieser Platz ist bereits belegt.' });
      }
      throw err;
    }
    const promoted = await promoteWaiting();
    await publish({ type: 'bookings', days: [...new Set([...body.days, ...promoted])] });
    return { ok: true, conflicts };
  });

  app.get('/api/rules', async (req, reply) => {
    const q = z.object({ userId: z.coerce.number().int().optional() }).parse(req.query);
    const userId = q.userId ?? req.user!.id;
    if (!canEditUser(req, userId)) return reply.code(403).send({ error: 'Keine Berechtigung' });
    return sql`
      select r.id, r.user_id, r.weekday, r.am_status, r.am_desk_id, r.pm_status, r.pm_desk_id, r.valid_from,
             (select count(distinct b.day)::int from bookings b
              where b.rule_id = r.id and b.day >= ${today()} and b.status = 'office' and b.desk_id is null
                and (case b.slot when 'am' then r.am_desk_id else r.pm_desk_id end) is not null) as lost_days
      from recurring_rules r where r.user_id = ${userId} order by r.weekday`;
  });

  app.delete('/api/rules/:id', async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const [rule] = await sql<{ user_id: number }[]>`select user_id from recurring_rules where id = ${id}`;
    if (!rule) return reply.code(404).send({ error: 'Nicht gefunden' });
    if (!canEditUser(req, rule.user_id)) return reply.code(403).send({ error: 'Keine Berechtigung' });
    const removed = await sql.begin(async (tx) => {
      const rows = await tx<{ day: string }[]>`
        delete from bookings where rule_id = ${id} and day >= ${today()} returning day`;
      await tx`delete from recurring_rules where id = ${id}`;
      return rows;
    });
    const promoted = await promoteWaiting();
    await publish({ type: 'bookings', days: [...new Set([...removed.map((r) => r.day), ...promoted])] });
    return { ok: true };
  });

  // Server-Sent Events: clients refetch affected weeks when something changes.
  // At most 10 open streams per user (several tabs are fine, endless connections are not).
  const streams = new Map<number, number>();
  app.get('/api/events', (req, reply) => {
    const uid = req.user!.id;
    if ((streams.get(uid) ?? 0) >= 10) return reply.code(429).send({ error: 'Zu viele offene Verbindungen' });
    streams.set(uid, (streams.get(uid) ?? 0) + 1);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 5000\n\n');
    const unsubscribe = subscribe((payload) => res.write(`data: ${payload}\n\n`));
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.raw.on('close', () => {
      clearInterval(ping);
      unsubscribe();
      const n = (streams.get(uid) ?? 1) - 1;
      if (n > 0) streams.set(uid, n);
      else streams.delete(uid);
    });
  });
}
