import type { FastifyInstance } from 'fastify';
import { sql } from '../db.js';
import { today } from '../dates.js';
import { requireApiKey } from '../apikeys.js';
import { PHOTO_VERSION } from '../photos.js';
import { z } from 'zod';

type Slot = 'full' | 'am' | 'pm';
/** Where someone sits; room/desk are null only for old entries whose desk was deleted. */
type Place = { slot: Slot; room: string | null; desk: string | null };
/** photo: version of the profile photo (fetch it from /api/screen/photos/:id), null = initials */
type Person = { id: number; name: string; photo: string | null; slot: Slot; places: Place[] };

/**
 * Office screen: who is in the office today, one entry per person sorted by name.
 * Authenticated with an API key (scope "screen") instead of a user session,
 * read-only and limited to today.
 */
export function registerScreenRoutes(app: FastifyInstance) {
  const screen = { preHandler: requireApiKey('screen'), config: { public: true, rateLimit: { max: 120, timeWindow: '1 minute' } } };

  app.get(
    '/api/screen/today',
    screen,
    async (_req, reply) => {
      const day = today();
      const [rows, [holiday]] = await Promise.all([
        sql<{ user_id: number; name: string; photo: string | null; slot: 'am' | 'pm'; desk_id: number | null; desk: string | null; room: string | null }[]>`
          select b.user_id, u.name, ${PHOTO_VERSION} as photo, b.slot, b.desk_id, d.name as desk, r.name as room
          from bookings b
          join users u on u.id = b.user_id and u.active and u.planning
          left join desks d on d.id = b.desk_id
          left join rooms r on r.id = d.room_id
          where b.day = ${day} and b.status = 'office'`,
        sql<{ name: string }[]>`select name from holidays where day = ${day}`,
      ]);

      const byUser = new Map<number, { id: number; name: string; photo: string | null; am?: (typeof rows)[number]; pm?: (typeof rows)[number] }>();
      for (const r of rows) {
        const e = byUser.get(r.user_id) ?? { id: r.user_id, name: r.name, photo: r.photo };
        e[r.slot] = r;
        byUser.set(r.user_id, e);
      }

      const people: Person[] = [...byUser.values()].map(({ id, name, photo, am, pm }) => {
        if (am && pm && am.desk_id === pm.desk_id) {
          return { id, name, photo, slot: 'full', places: [{ slot: 'full', room: am.room, desk: am.desk }] };
        }
        const places: Place[] = [];
        if (am) places.push({ slot: 'am', room: am.room, desk: am.desk });
        if (pm) places.push({ slot: 'pm', room: pm.room, desk: pm.desk });
        return { id, name, photo, slot: am && pm ? 'full' : am ? 'am' : 'pm', places };
      });
      people.sort((a, b) => a.name.localeCompare(b.name, 'de'));

      reply.header('cache-control', 'no-store');
      return { day, holiday: holiday?.name ?? null, total: people.length, people };
    },
  );

  // Photos only of people who are in the office today – the key gives access to nothing else
  app.get('/api/screen/photos/:id', { ...screen, config: { ...screen.config, rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const [p] = await sql<{ data: Buffer; content_type: string }[]>`
      select p.data, p.content_type from user_photos p
      join users u on u.id = p.user_id and u.active and u.planning
      where p.user_id = ${id} and exists (select 1 from bookings b where b.user_id = ${id} and b.day = ${today()} and b.status = 'office')`;
    if (!p) return reply.code(404).send({ error: 'Kein Bild' });
    return reply.header('cache-control', 'private, max-age=86400').type(p.content_type).send(p.data);
  });
}
