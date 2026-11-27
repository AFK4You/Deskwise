import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql, isUniqueViolation } from '../db.js';
import { hashPassword } from '../auth.js';
import { DATE_RE, today } from '../dates.js';
import { materialize, promoteWaiting } from '../recurring.js';
import { germanHolidays, STATES } from '../holidays.js';
import { publish } from '../events.js';
import { createApiKey } from '../apikeys.js';
import { isActiveDesk, requireAdmin } from './api.js';

const id = z.object({ id: z.coerce.number().int() });
const optText = z.string().trim().min(1).max(200);

export function registerAdminRoutes(app: FastifyInstance) {
  app.register(async (admin) => {
    admin.addHook('preHandler', async (req, reply) => {
      if (!requireAdmin(req, reply)) return reply;
    });
    admin.setErrorHandler((err, req, reply) => {
      if (isUniqueViolation(err)) return reply.code(409).send({ error: 'Name bzw. E-Mail existiert bereits' });
      return reply.send(err);
    });
    admin.addHook('onResponse', async (req) => {
      if (req.method === 'GET') return;
      // e.g. a reactivated desk or a deactivated user frees desks for waiting series
      const promoted = await promoteWaiting().catch(() => []);
      if (promoted.length) await publish({ type: 'bookings', days: promoted });
      await publish({ type: 'meta' });
    });

    // ---------- Users
    admin.get('/api/admin/users', async () =>
      sql`select id, email, name, team_id, default_desk_id, role, active, (password_hash is not null) as has_password,
                 (oidc_sub is not null) as has_sso
          from users order by active desc, name`,
    );

    const userBody = z.object({
      email: z.string().trim().toLowerCase().email(),
      name: optText,
      teamId: z.number().int().nullable().optional(),
      defaultDeskId: z.number().int().positive().nullable().optional(),
      role: z.enum(['user', 'admin']).default('user'),
      password: z.string().min(8).max(200).optional(),
      active: z.boolean().optional(),
    });

    admin.post('/api/admin/users', async (req, reply) => {
      const b = userBody.parse(req.body);
      if (b.defaultDeskId && !(await isActiveDesk(b.defaultDeskId))) return reply.code(400).send({ error: 'Platz nicht verfügbar' });
      const hash = b.password ? await hashPassword(b.password) : null;
      const [u] = await sql`insert into users (email, name, team_id, default_desk_id, role, password_hash)
                            values (${b.email}, ${b.name}, ${b.teamId ?? null}, ${b.defaultDeskId ?? null}, ${b.role}, ${hash}) returning id`;
      return u;
    });

    admin.patch('/api/admin/users/:id', async (req, reply) => {
      const { id: userId } = id.parse(req.params);
      const b = userBody.partial().parse(req.body);
      if (userId === req.user!.id && (b.role === 'user' || b.active === false)) {
        return reply.code(400).send({ error: 'Du kannst dich nicht selbst herabstufen oder deaktivieren' });
      }
      if (b.defaultDeskId && !(await isActiveDesk(b.defaultDeskId))) return reply.code(400).send({ error: 'Platz nicht verfügbar' });
      const patch: Record<string, unknown> = {};
      if (b.email !== undefined) patch.email = b.email;
      if (b.name !== undefined) patch.name = b.name;
      if (b.teamId !== undefined) patch.team_id = b.teamId;
      if (b.defaultDeskId !== undefined) patch.default_desk_id = b.defaultDeskId;
      if (b.role !== undefined) patch.role = b.role;
      if (b.active !== undefined) patch.active = b.active;
      if (b.password) patch.password_hash = await hashPassword(b.password);
      if (Object.keys(patch).length) await sql`update users set ${sql(patch)} where id = ${userId}`;
      if (b.active === false) await sql`delete from sessions where user_id = ${userId}`;
      return { ok: true };
    });

    // ---------- Teams
    admin.post('/api/admin/teams', async (req) => {
      const b = z.object({ name: optText }).parse(req.body);
      const [t] = await sql`insert into teams (name) values (${b.name}) returning id`;
      return t;
    });
    admin.patch('/api/admin/teams/:id', async (req) => {
      const b = z.object({ name: optText }).parse(req.body);
      await sql`update teams set name = ${b.name} where id = ${id.parse(req.params).id}`;
      return { ok: true };
    });
    admin.delete('/api/admin/teams/:id', async (req) => {
      await sql`delete from teams where id = ${id.parse(req.params).id}`;
      return { ok: true };
    });

    // ---------- Rooms & desks
    const roomBody = z.object({
      name: optText,
      location: z.string().trim().max(200).nullable().optional(),
      sort: z.number().int().optional(),
    });
    admin.post('/api/admin/rooms', async (req) => {
      const b = roomBody.extend({ desks: z.number().int().min(0).max(100).default(0) }).parse(req.body);
      return sql.begin(async (tx) => {
        const [r] = await tx<{ id: number }[]>`
          insert into rooms (name, location, sort) values (${b.name}, ${b.location ?? null}, ${b.sort ?? 0}) returning id`;
        for (let i = 1; i <= b.desks; i++) {
          await tx`insert into desks (room_id, name) values (${r.id}, ${String(i).padStart(2, '0')})`;
        }
        return r;
      });
    });
    admin.patch('/api/admin/rooms/:id', async (req) => {
      const b = roomBody.partial().parse(req.body);
      const patch: Record<string, unknown> = {};
      if (b.name !== undefined) patch.name = b.name;
      if (b.location !== undefined) patch.location = b.location;
      if (b.sort !== undefined) patch.sort = b.sort;
      if (Object.keys(patch).length) await sql`update rooms set ${sql(patch)} where id = ${id.parse(req.params).id}`;
      return { ok: true };
    });
    admin.delete('/api/admin/rooms/:id', async (req) => {
      await sql`delete from rooms where id = ${id.parse(req.params).id}`;
      return { ok: true };
    });
    admin.post('/api/admin/desks', async (req) => {
      const b = z.object({ roomId: z.number().int(), name: optText }).parse(req.body);
      const [d] = await sql`insert into desks (room_id, name) values (${b.roomId}, ${b.name}) returning id`;
      return d;
    });
    admin.patch('/api/admin/desks/:id', async (req) => {
      const b = z.object({ name: optText.optional(), active: z.boolean().optional() }).parse(req.body);
      const patch: Record<string, unknown> = {};
      if (b.name !== undefined) patch.name = b.name;
      if (b.active !== undefined) patch.active = b.active;
      if (Object.keys(patch).length) await sql`update desks set ${sql(patch)} where id = ${id.parse(req.params).id}`;
      return { ok: true };
    });
    admin.delete('/api/admin/desks/:id', async (req) => {
      await sql`delete from desks where id = ${id.parse(req.params).id}`;
      return { ok: true };
    });

    // ---------- API keys (office screen)
    admin.get('/api/admin/api-keys', async () =>
      sql`select k.id, k.name, k.prefix, k.scope, k.created_at, k.last_used_at, u.name as created_by
          from api_keys k left join users u on u.id = k.created_by order by k.created_at desc`,
    );
    admin.post('/api/admin/api-keys', async (req) => {
      const b = z.object({ name: optText }).parse(req.body);
      // The plain key is only part of this response.
      return createApiKey(b.name, 'screen', req.user!.id);
    });
    admin.delete('/api/admin/api-keys/:id', async (req) => {
      await sql`delete from api_keys where id = ${id.parse(req.params).id}`;
      return { ok: true };
    });

    // ---------- Holidays
    admin.get('/api/admin/holidays', async (req) => {
      const { year } = z.object({ year: z.coerce.number().int() }).parse(req.query);
      return sql`select day, name from holidays where extract(year from day) = ${year} order by day`;
    });
    const addHolidays = async (list: { day: string; name: string }[]) => {
      if (!list.length) return;
      await sql.begin(async (tx) => {
        await tx`insert into holidays ${tx(list, 'day', 'name')} on conflict (day) do update set name = excluded.name`;
        // Recurring bookings do not apply on holidays.
        await tx`delete from bookings where rule_id is not null and day in ${tx(list.map((h) => h.day))}`;
      });
      await publish({ type: 'bookings', days: list.map((h) => h.day) });
    };
    admin.post('/api/admin/holidays', async (req) => {
      const b = z.object({ day: z.string().regex(DATE_RE), name: optText }).parse(req.body);
      await addHolidays([b]);
      return { ok: true };
    });
    admin.post('/api/admin/holidays/generate', async (req) => {
      const b = z
        .object({ year: z.number().int().min(2000).max(2100), state: z.enum(['', ...STATES]).default('') })
        .parse(req.body);
      const list = germanHolidays(b.year, b.state);
      await addHolidays(list);
      return { ok: true, count: list.length };
    });
    admin.delete('/api/admin/holidays/:day', async (req) => {
      const { day } = z.object({ day: z.string().regex(DATE_RE) }).parse(req.params);
      await sql`delete from holidays where day = ${day}`;
      if (day >= today()) await materialize(sql, { from: day });
      await publish({ type: 'bookings', days: [day] });
      return { ok: true };
    });
  });
}
