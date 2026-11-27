import type { FastifyInstance } from 'fastify';
import { sql } from '../db.js';
import { today } from '../dates.js';
import { requireApiKey } from '../apikeys.js';

type Slot = 'full' | 'am' | 'pm';
type Person = { name: string; desk: string | null; slot: Slot };

const byDeskThenName = (a: Person, b: Person) =>
  (a.desk ?? '').localeCompare(b.desk ?? '', 'de', { numeric: true }) || a.name.localeCompare(b.name, 'de');

/**
 * Office screen: who is in the office today, grouped by room. Authenticated with an
 * API key (scope "screen") instead of a user session, read-only and limited to today.
 */
export function registerScreenRoutes(app: FastifyInstance) {
  app.get(
    '/api/screen/today',
    { preHandler: requireApiKey('screen'), config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (_req, reply) => {
      const day = today();
      const [rows, rooms, [holiday]] = await Promise.all([
        sql<{ user_id: number; name: string; slot: 'am' | 'pm'; desk_id: number | null; desk: string | null; room_id: number | null }[]>`
          select b.user_id, u.name, b.slot, b.desk_id, d.name as desk, d.room_id
          from bookings b
          join users u on u.id = b.user_id and u.active
          left join desks d on d.id = b.desk_id
          where b.day = ${day} and b.status = 'office'`,
        sql<{ id: number; name: string; location: string | null }[]>`select id, name, location from rooms order by sort, name`,
        sql<{ name: string }[]>`select name from holidays where day = ${day}`,
      ]);

      // One entry per person and desk; both half-days on the same desk = full day
      const entries = new Map<string, { roomId: number | null; person: Person; slots: Set<string> }>();
      for (const r of rows) {
        const key = `${r.user_id}|${r.desk_id ?? 0}`;
        const e = entries.get(key) ?? { roomId: r.room_id, person: { name: r.name, desk: r.desk, slot: 'full' as Slot }, slots: new Set() };
        e.slots.add(r.slot);
        entries.set(key, e);
      }
      const byRoom = new Map<number | null, Person[]>();
      for (const e of entries.values()) {
        e.person.slot = e.slots.size === 2 ? 'full' : (([...e.slots][0] as 'am' | 'pm'));
        const list = byRoom.get(e.roomId) ?? [];
        list.push(e.person);
        byRoom.set(e.roomId, list);
      }

      reply.header('cache-control', 'no-store');
      return {
        day,
        holiday: holiday?.name ?? null,
        total: new Set(rows.map((r) => r.user_id)).size,
        rooms: rooms
          .filter((r) => byRoom.has(r.id))
          .map((r) => ({ id: r.id, name: r.name, location: r.location, people: byRoom.get(r.id)!.sort(byDeskThenName) })),
        noDesk: (byRoom.get(null) ?? []).sort(byDeskThenName),
      };
    },
  );
}
