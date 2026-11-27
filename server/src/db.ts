import postgres from 'postgres';
import { config } from './config.js';

// Return SQL `date` columns as plain 'YYYY-MM-DD' strings: no timezone surprises.
export const sql = postgres(config.databaseUrl, {
  max: 10,
  ssl: config.databaseSsl ? 'require' : undefined,
  onnotice: () => {},
  types: {
    date: {
      to: 1082,
      from: [1082],
      serialize: (x: string) => x,
      parse: (x: string) => x,
    },
  },
});

export type Sql = typeof sql;

export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint_name?: string };
  return e?.code === '23505' && (!constraint || e.constraint_name === constraint);
}
