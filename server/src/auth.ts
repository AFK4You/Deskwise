import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sql } from './db.js';
import { config } from './config.js';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const SESSION_COOKIE = 'deskwise_sid';

export type SessionUser = {
  id: number;
  email: string;
  name: string;
  role: 'user' | 'admin';
  team_id: number | null;
  default_desk_id: number | null;
  planning: boolean;
};

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [algo, saltB64, hashB64] = stored.split('$');
  if (algo !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scryptAsync(pw, Buffer.from(saltB64, 'base64'), expected.length);
  return timingSafeEqual(expected, actual);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function createSession(reply: FastifyReply, userId: number) {
  const id = randomBytes(32).toString('base64url');
  const maxAge = config.sessionDays * 24 * 3600;
  await sql`insert into sessions (id_hash, user_id, expires_at)
            values (${sha256(id)}, ${userId}, now() + make_interval(secs => ${maxAge}))`;
  reply.setCookie(SESSION_COOKIE, id, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge,
  });
}

export async function destroySession(req: FastifyRequest, reply: FastifyReply) {
  const id = req.cookies[SESSION_COOKIE];
  if (id) await sql`delete from sessions where id_hash = ${sha256(id)}`;
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

export async function userFromRequest(req: FastifyRequest): Promise<SessionUser | null> {
  const id = req.cookies[SESSION_COOKIE];
  if (!id) return null;
  const [user] = await sql<SessionUser[]>`
    select u.id, u.email, u.name, u.role, u.team_id, u.default_desk_id, u.planning
    from sessions s join users u on u.id = s.user_id
    where s.id_hash = ${sha256(id)} and s.expires_at > now() and u.active`;
  return user ?? null;
}

export async function cleanupSessions() {
  await sql`delete from sessions where expires_at < now()`;
}
