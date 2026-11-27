import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from './db.js';

const MIGRATION_LOCK = 72_011_001;

export async function migrate(log: (msg: string) => void) {
  const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const conn = await sql.reserve();
  try {
    // Several replicas may start at once: only one migrates.
    await conn`select pg_advisory_lock(${MIGRATION_LOCK})`;
    await conn`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const done = new Set((await conn`select name from schema_migrations`).map((r) => r.name as string));
    for (const file of files) {
      if (done.has(file)) continue;
      const text = await readFile(join(dir, file), 'utf8');
      await conn.unsafe('begin');
      try {
        await conn.unsafe(text);
        await conn`insert into schema_migrations (name) values (${file})`;
        await conn.unsafe('commit');
        log(`migration applied: ${file}`);
      } catch (err) {
        await conn.unsafe('rollback');
        throw err;
      }
    }
  } finally {
    await conn`select pg_advisory_unlock(${MIGRATION_LOCK})`;
    conn.release();
  }
}
