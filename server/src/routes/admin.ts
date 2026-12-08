import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql, isUniqueViolation } from '../db.js';
import { hashPassword, revokeSessions } from '../auth.js';
import { DATE_RE, addDays, today } from '../dates.js';
import { afterBookingsChanged, horizon, materialize, runRecurring } from '../recurring.js';
import { germanHolidays, STATES } from '../holidays.js';
import { publish } from '../events.js';
import { createApiKey } from '../apikeys.js';
import { deactivateUser } from '../users.js';
import { retentionPreview, runRetention } from '../retention.js';
import { config } from '../config.js';
import { entraIssuer, getSettings, ssoConfig, updateSettings } from '../settings.js';
import { oidcRedirectUri, testIssuer } from '../oidc.js';
import { GraphError, resetAppToken, sendMail, tokenRoles } from '../m365.js';
import { reminderMail, reminderRecipients, reminderTargetWeek, sendDeskRemovedMails, type EndedRule, type RemovedBooking } from '../notify.js';
import { PHOTO_VERSION, deleteAllPhotos, syncAllPhotos } from '../photos.js';
import { isActiveDesk } from './api.js';

const id = z.object({ id: z.coerce.number().int() });
const optText = z.string().trim().min(1).max(200);

export function registerAdminRoutes(app: FastifyInstance) {
  app.register(async (admin) => {
    // Every route in this plugin is for admins only
    admin.addHook('preHandler', async (req, reply) => {
      if (req.user?.role !== 'admin') return reply.code(403).send({ error: 'Nur für Administratoren' });
    });
    admin.setErrorHandler((err, req, reply) => {
      if (isUniqueViolation(err)) return reply.code(409).send({ error: 'Name bzw. E-Mail existiert bereits' });
      return reply.send(err);
    });
    // After every change: e.g. a reactivated desk frees a place for a waiting series; clients reload meta data
    admin.addHook('onResponse', async (req) => {
      if (req.method === 'GET') return;
      await afterBookingsChanged().catch((err) => req.log.error(err));
      await publish({ type: 'meta' });
    });

    // ---------- Users
    admin.get('/api/admin/users', async () =>
      sql`select u.id, u.email, u.name, u.team_id, u.default_desk_id, u.role, u.planning, u.active, u.deactivated_at,
                 (u.password_hash is not null) as has_password, (u.oidc_sub is not null) as has_sso,
                 (u.external_id is not null) as scim, ${PHOTO_VERSION} as photo
          from users u order by u.active desc, u.name`,
    );

    const userBody = z.object({
      email: z.string().trim().toLowerCase().email(),
      name: optText,
      teamId: z.number().int().nullable().optional(),
      defaultDeskId: z.number().int().positive().nullable().optional(),
      // no .default() here: with Zod 4 it would also apply in .partial() and demote admins on every edit
      role: z.enum(['user', 'admin']).optional(),
      password: z.string().min(10).max(200).optional(),
      active: z.boolean().optional(),
      planning: z.boolean().optional(),
    });

    admin.post('/api/admin/users', async (req, reply) => {
      const b = userBody.parse(req.body);
      if (b.defaultDeskId && !(await isActiveDesk(b.defaultDeskId))) return reply.code(400).send({ error: 'Platz nicht verfügbar' });
      const hash = b.password ? await hashPassword(b.password) : null;
      const [u] = await sql`insert into users (email, name, team_id, default_desk_id, role, planning, password_hash)
                            values (${b.email}, ${b.name}, ${b.teamId ?? null}, ${b.defaultDeskId ?? null}, ${b.role ?? 'user'}, ${b.planning ?? true}, ${hash}) returning id`;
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
      if (b.planning !== undefined) patch.planning = b.planning;
      if (b.active === true) Object.assign(patch, { active: true, deactivated_at: null });
      if (b.password) patch.password_hash = await hashPassword(b.password);
      if (Object.keys(patch).length) await sql`update users set ${sql(patch)} where id = ${userId}`;
      // A new password ends all other sessions of that user (own session stays when admins change their own)
      if (b.password) await revokeSessions(userId, userId === req.user!.id ? req : undefined);
      if (b.active === false) await deactivateUser(userId);
      return { ok: true };
    });

    // Delete for good (e.g. on request under GDPR Art. 17) – only inactive users, never yourself
    admin.delete('/api/admin/users/:id', async (req, reply) => {
      const { id: userId } = id.parse(req.params);
      if (userId === req.user!.id) return reply.code(400).send({ error: 'Du kannst dich nicht selbst löschen' });
      const res = await sql`delete from users where id = ${userId} and not active`;
      if (!res.count) return reply.code(400).send({ error: 'Nur inaktive Benutzer können gelöscht werden – zuerst deaktivieren' });
      return { ok: true };
    });

    // ---------- Data retention
    admin.get('/api/admin/retention', async () => ({ settings: await getSettings('retention'), preview: await retentionPreview() }));
    admin.put('/api/admin/retention', async (req) => {
      const b = z
        .object({
          enabled: z.boolean().optional(),
          bookingMonths: z.number().int().min(1).max(120).optional(),
          inactiveUserDays: z.number().int().min(0).max(3650).optional(),
        })
        .parse(req.body);
      await updateSettings('retention', b);
      return { ok: true };
    });
    admin.post('/api/admin/retention/run', async () => runRetention());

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
    /**
     * Deleting desks: future bookings on them and series that use them are removed (an office
     * entry always needs a desk) and the people affected get a mail. Past bookings stay as
     * "Büro" without the desk.
     */
    async function removeDesks(deskIds: number[], deleteRows: (tx: typeof sql) => Promise<unknown>, log: (m: string) => void) {
      const result = await sql.begin(async (tx) => {
        const from = today();
        const rules = deskIds.length
          ? await tx<(EndedRule & { id: number })[]>`
              select distinct on (r.id) r.id, r.user_id, r.weekday, ro.name || ' · Platz ' || d.name as desk
              from recurring_rules r join desks d on d.id in (r.am_desk_id, r.pm_desk_id) join rooms ro on ro.id = d.room_id
              where d.id in ${tx(deskIds)}`
          : [];
        const bookings = deskIds.length
          ? await tx<RemovedBooking[]>`
              delete from bookings b using desks d, rooms ro
              where d.id = b.desk_id and ro.id = d.room_id and b.desk_id in ${tx(deskIds)} and b.day >= ${from}
              returning b.user_id, b.day, ro.name || ' · Platz ' || d.name as desk`
          : [];
        if (rules.length) {
          const ids = rules.map((r) => r.id);
          await tx`delete from bookings where rule_id in ${tx(ids)} and day >= ${from}`;
          await tx`delete from recurring_rules where id in ${tx(ids)}`;
        }
        await deleteRows(tx as unknown as typeof sql);
        return { bookings, rules };
      });
      void sendDeskRemovedMails(result.bookings, result.rules, log).catch((err) => log(`desk removed mails failed: ${(err as Error).message}`));
      return { ok: true, removedBookings: result.bookings.length, endedSeries: result.rules.length };
    }

    admin.delete('/api/admin/rooms/:id', async (req) => {
      const roomId = id.parse(req.params).id;
      const desks = await sql<{ id: number }[]>`select id from desks where room_id = ${roomId}`;
      return removeDesks(desks.map((d) => d.id), (tx) => tx`delete from rooms where id = ${roomId}`, (m) => req.log.error(m));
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
      const deskId = id.parse(req.params).id;
      return removeDesks([deskId], (tx) => tx`delete from desks where id = ${deskId}`, (m) => req.log.error(m));
    });
    // What deleting a desk or room would remove (for the confirmation)
    admin.get('/api/admin/desks/impact', async (req) => {
      const q = z.object({ deskId: z.coerce.number().int().optional(), roomId: z.coerce.number().int().optional() }).parse(req.query);
      const [c] = await sql<{ bookings: number; series: number }[]>`
        with ds as (select id from desks where id = ${q.deskId ?? null}::int or room_id = ${q.roomId ?? null}::int)
        select (select count(*)::int from bookings where desk_id in (select id from ds) and day >= ${today()}) as bookings,
               (select count(*)::int from recurring_rules where am_desk_id in (select id from ds) or pm_desk_id in (select id from ds)) as series`;
      return c;
    });

    // ---------- Series (how far ahead they are entered)
    admin.get('/api/admin/series', async () => ({ ...(await getSettings('series')), until: await horizon() }));
    admin.put('/api/admin/series', async (req) => {
      const b = z.object({ weeksAhead: z.number().int().min(1).max(26) }).parse(req.body);
      await updateSettings('series', b);
      // Apply right away: fill up to the new horizon or remove series entries beyond it
      await runRecurring();
      return { ok: true, until: await horizon() };
    });

    // ---------- API keys (office screen)
    admin.get('/api/admin/api-keys', async () =>
      sql`select k.id, k.name, k.prefix, k.scope, k.created_at, k.last_used_at, u.name as created_by
          from api_keys k left join users u on u.id = k.created_by order by k.created_at desc`,
    );
    admin.post('/api/admin/api-keys', async (req) => {
      const b = z.object({ name: optText, scope: z.enum(['screen', 'scim']).default('screen') }).parse(req.body);
      // The plain key is only part of this response.
      return createApiKey(b.name, b.scope, req.user!.id);
    });
    admin.delete('/api/admin/api-keys/:id', async (req) => {
      await sql`delete from api_keys where id = ${id.parse(req.params).id}`;
      return { ok: true };
    });

    // ---------- Microsoft 365 (SSO, SCIM, mail) and reminder settings
    const domainList = z.array(z.string().trim().toLowerCase().min(1)).max(50);
    admin.get('/api/admin/m365', async () => {
      const [m, reminder] = await Promise.all([getSettings('m365'), getSettings('reminder')]);
      const { clientSecret, ...rest } = m;
      return {
        m365: { ...rest, clientSecretSet: Boolean(clientSecret) },
        reminder,
        reminderWeek: reminderTargetWeek(reminder.week),
        redirectUri: oidcRedirectUri,
        scimUrl: `${config.publicUrl}/scim/v2`,
        publicUrl: config.publicUrl,
        localAuth: config.localAuth,
      };
    });
    admin.put('/api/admin/m365', async (req) => {
      const b = z
        .object({
          // GUID or domain (e.g. firma.onmicrosoft.com) – becomes part of Microsoft URLs
          tenantId: z.string().trim().regex(/^([0-9a-f-]{36}|[a-z0-9][a-z0-9.-]{1,253})?$/i, 'Ungültige Verzeichnis-ID').optional(),
          clientId: z.string().trim().regex(/^([0-9a-f-]{36})?$/i, 'Ungültige Anwendungs-ID').optional(),
          clientSecret: z.string().max(500).optional(), // empty/missing = keep
          ssoEnabled: z.boolean().optional(),
          ssoLabel: z.string().trim().max(100).optional(),
          allowedDomains: domainList.optional(),
          adminRole: z.string().trim().min(1).max(100).optional(),
          userRole: z.string().trim().min(1).max(100).optional(),
          mailEnabled: z.boolean().optional(),
          mailFrom: z.union([z.literal(''), z.string().trim().toLowerCase().email().max(200)]).optional(),
          conflictMails: z.boolean().optional(),
          photos: z.boolean().optional(),
        })
        .parse(req.body);
      const { clientSecret, ...rest } = b;
      const before = await getSettings('m365');
      await updateSettings('m365', { ...rest, ...(clientSecret ? { clientSecret: clientSecret.trim() } : {}) });
      // Switching photos off deletes them (personal data that is no longer needed)
      if (b.photos === false && before.photos) await deleteAllPhotos();
      return { ok: true };
    });
    // Fetch all profile photos from Entra now
    admin.post('/api/admin/m365/photos/sync', async (_req, reply) => {
      const m = await getSettings('m365');
      if (!m.photos) return reply.code(400).send({ error: 'Profilbilder sind ausgeschaltet' });
      try {
        return await syncAllPhotos();
      } catch (err) {
        if (err instanceof GraphError) return reply.code(502).send({ error: err.message });
        throw err;
      }
    });
    admin.put('/api/admin/reminder', async (req) => {
      const b = z
        .object({
          enabled: z.boolean().optional(),
          weekday: z.number().int().min(1).max(7).optional(),
          time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
          week: z.enum(['next', 'current']).optional(),
        })
        .parse(req.body);
      // Changing the schedule allows a new reminder for the same week
      await updateSettings('reminder', { ...b, ...(b.weekday || b.time || b.week ? { lastSentWeek: null } : {}) });
      return { ok: true };
    });

    // Connection test: SSO discovery + app token for Graph with its permissions
    admin.post('/api/admin/m365/test', async () => {
      const m = await getSettings('m365');
      const checks: { name: string; ok: boolean; detail: string }[] = [];
      if (!m.tenantId || !m.clientId) {
        return { checks: [{ name: 'App-Registrierung', ok: false, detail: 'Tenant-ID und Client-ID eintragen' }] };
      }
      try {
        await testIssuer(entraIssuer(m.tenantId));
        const active = (await ssoConfig()) ? 'SSO ist aktiv' : 'SSO ist noch ausgeschaltet';
        checks.push({ name: 'Anmeldung (OIDC)', ok: true, detail: `Tenant gefunden, ${active} · Redirect-URI ${oidcRedirectUri}` });
      } catch (err) {
        checks.push({ name: 'Anmeldung (OIDC)', ok: false, detail: `Tenant nicht gefunden: ${(err as Error).message}` });
      }
      if (!m.clientSecret) {
        checks.push({ name: 'Client-Secret', ok: false, detail: 'Nicht gesetzt – nötig für SSO und Mail' });
      } else {
        try {
          resetAppToken(); // the test should show permissions granted just now
          const roles = await tokenRoles();
          checks.push({ name: 'Client-Secret', ok: true, detail: 'App-Token von Entra erhalten' });
          checks.push({
            name: 'Berechtigung Mail.Send',
            ok: roles.includes('Mail.Send'),
            detail: roles.includes('Mail.Send')
              ? 'Anwendungsberechtigung vorhanden'
              : `Nicht im Token (Rollen: ${roles.join(', ') || 'keine'}). Wenn ihr den Versand per Exchange „RBAC für Anwendungen“ auf ein Postfach beschränkt, ist das normal – dann mit der Test-Mail prüfen. Sonst: Microsoft Graph → Anwendungsberechtigung Mail.Send hinzufügen und Administratorzustimmung erteilen.`,
          });
          if (m.photos) {
            const ok = ['ProfilePhoto.Read.All', 'ProfilePhoto.ReadWrite.All', 'User.Read.All', 'User.ReadWrite.All'].some((r) => roles.includes(r));
            checks.push({
              name: 'Berechtigung ProfilePhoto.Read.All',
              ok,
              detail: ok
                ? 'Anwendungsberechtigung vorhanden (Profilbilder)'
                : 'Nicht im Token – für Profilbilder: Microsoft Graph → Anwendungsberechtigung ProfilePhoto.Read.All hinzufügen und Administratorzustimmung erteilen.',
            });
          }
        } catch (err) {
          checks.push({ name: 'Client-Secret', ok: false, detail: (err as Error).message });
        }
      }
      return { checks };
    });

    admin.post('/api/admin/m365/test-mail', async (req, reply) => {
      try {
        await sendMail({
          to: req.user!.email,
          subject: 'Deskwise: Test-Mail',
          html: '<p>Diese Test-Mail wurde von Deskwise über Microsoft Graph verschickt. Der Mailversand funktioniert.</p>',
        });
        return { ok: true, to: req.user!.email };
      } catch (err) {
        if (err instanceof GraphError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    // Preview: who would get the reminder; sends the mail for the admin's own missing days to the admin
    admin.post('/api/admin/reminder/preview', async (req, reply) => {
      const r = await getSettings('reminder');
      const monday = reminderTargetWeek(r.week);
      const recipients = await reminderRecipients(monday);
      const own = recipients.find((x) => x.id === req.user!.id);
      try {
        await sendMail({ to: req.user!.email, ...reminderMail(req.user!.name, monday, own?.missing ?? [monday, addDays(monday, 2)]) });
      } catch (err) {
        if (err instanceof GraphError) return reply.code(400).send({ error: err.message });
        throw err;
      }
      return { ok: true, to: req.user!.email, week: monday, recipients: recipients.map((x) => ({ name: x.name, missing: x.missing.length })) };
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
