import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sql } from './db.js';

export type ApiKeyScope = 'screen' | 'scim';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Creates a new key. The plain key is returned once and never stored. */
export async function createApiKey(name: string, scope: ApiKeyScope, createdBy: number) {
  const key = `dwk_${randomBytes(24).toString('base64url')}`;
  const prefix = key.slice(0, 10);
  const [row] = await sql<{ id: number }[]>`
    insert into api_keys (name, key_hash, prefix, scope, created_by)
    values (${name}, ${sha256(key)}, ${prefix}, ${scope}, ${createdBy}) returning id`;
  return { id: row.id, key, prefix };
}

/** Reads "Authorization: Bearer <key>" and checks it against the stored hashes. */
export async function verifyApiKey(req: FastifyRequest, scope: ApiKeyScope): Promise<number | null> {
  const auth = req.headers.authorization ?? '';
  const key = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!key.startsWith('dwk_') || key.length > 100) return null;
  const [row] = await sql<{ id: number }[]>`
    select id from api_keys where key_hash = ${sha256(key)} and scope = ${scope}`;
  if (!row) return null;
  // Track usage without writing on every poll
  await sql`update api_keys set last_used_at = now()
            where id = ${row.id} and (last_used_at is null or last_used_at < now() - interval '5 minutes')`;
  return row.id;
}

export function requireApiKey(scope: ApiKeyScope) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!(await verifyApiKey(req, scope))) return reply.code(401).send({ error: 'Ungültiger API-Key' });
  };
}
