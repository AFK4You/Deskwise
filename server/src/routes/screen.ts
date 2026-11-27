import type { FastifyInstance } from 'fastify';
import { sql } from '../db.js';
import { today } from '../dates.js';
import { requireApiKey } from '../apikeys.js';

type Slot = 'full' | 'am' | 'pm';
/** Where someone sits; room/desk are null for "office without fixed desk". */
type Place = { slot: Slot; room: string | null; desk: string | null };
type Person = { name: string; slot: Slot; places: Place[] };

/**
 * Office screen: who is in the office today, one entry per person sorted by name.
 * Authenticated with an API key (scope "screen") instead of a user session,
 * read-only and limited to today.
 */
export function registerScreenRoutes(app: FastifyInstance) {
  app.get(
    '/api/screen/today',
    { preHandler: requireApiKey('screen'), config: { public: true, rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (_req, reply) => {
      const day = today();
      const [rows, [holiday]] = await Promise.all([
        sql<{ user_id: number; name: string; slot: 'am' | 'pm'; desk_id: number | null; desk: string | null; room: string | null }[]>`
          select b.user_id, u.name, b.slot, b.desk_id, d.name as desk, r.name as room
          from bookings b
          join users u on u.id = b.user_id and u.active and u.planning
          left join desks d on d.id = b.desk_id
          left join rooms r on r.id = d.room_id
          where b.day = ${day} and b.status = 'office'`,
        sql<{ name: string }[]>`select name from holidays where day = ${day}`,
      ]);

      const byUser = new Map<number, { name: string; am?: (typeof rows)[number]; pm?: (typeof rows)[number] }>();
      for (const r of rows) {
        const e = byUser.get(r.user_id) ?? { name: r.name };
        e[r.slot] = r;
        byUser.set(r.user_id, e);
      }

      const people: Person[] = [...byUser.values()].map(({ name, am, pm }) => {
        if (am && pm && am.desk_id === pm.desk_id) {
          return { name, slot: 'full', places: [{ slot: 'full', room: am.room, desk: am.desk }] };
        }
        const places: Place[] = [];
        if (am) places.push({ slot: 'am', room: am.room, desk: am.desk });
        if (pm) places.push({ slot: 'pm', room: pm.room, desk: pm.desk });
        return { name, slot: am && pm ? 'full' : am ? 'am' : 'pm', places };
      });
      people.sort((a, b) => a.name.localeCompare(b.name, 'de'));

      reply.header('cache-control', 'no-store');
      return { day, holiday: holiday?.name ?? null, total: people.length, people };
    },
  );
}
