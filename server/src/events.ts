import { sql } from './db.js';

// Live updates via Postgres LISTEN/NOTIFY, so it also works with several app replicas.
const CHANNEL = 'deskwise_events';
type Listener = (payload: string) => void;
const listeners = new Set<Listener>();

export async function initEvents() {
  await sql.listen(CHANNEL, (payload) => {
    for (const l of listeners) l(payload);
  });
}

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export type AppEvent = { type: 'bookings'; days: string[] } | { type: 'meta' };

export async function publish(evt: AppEvent) {
  await sql`select pg_notify(${CHANNEL}, ${JSON.stringify(evt)})`;
}
