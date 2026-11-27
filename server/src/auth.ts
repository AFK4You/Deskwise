import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sql } from './db.js';
import { config } from './config.js';

// Session cookie: with HTTPS the "__Host-" prefix makes browsers enforce Secure, Path=/ and no
// Domain attribute, so the cookie cannot be set or overwritten from other (sub)domains.
export const SESSION_COOKIE = config.cookieSecure ? '__Host-deskwise_sid' : 'deskwise_sid';

export type SessionUser = {
  id: number;
  email: string;
  name: string;
  role: 'user' | 'admin';
  team_id: number | null;
  default_desk_id: number | null;
  planning: boolean;
};

// ---------------------------------------------------------------- passwords
// scrypt with explicit parameters (format scrypt2$N$r$p$salt$hash). The old format scrypt$salt$hash
// (Node defaults N=16384) is still accepted and upgraded at the next successful login.
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 };

function scryptAsync(pw: string, salt: Buffer, keylen: number, opts: { N: number; r: number; p: number }): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(pw, salt, keylen, { ...opts, maxmem: 256 * opts.N * opts.r }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(pw, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt2$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function parseHash(stored: string) {
  const parts = stored.split('$');
  if (parts[0] === 'scrypt2' && parts.length === 6) {
    const [, N, r, p, salt, hash] = parts;
    return { opts: { N: Number(N), r: Number(r), p: Number(p) }, salt, hash };
  }
  if (parts[0] === 'scrypt' && parts.length === 3) return { opts: { N: 16384, r: 8, p: 1 }, salt: parts[1], hash: parts[2] };
  return null;
}

// Unknown users / users without password are checked against a dummy hash, so the response
// time does not reveal which e-mail addresses exist.
let dummyHash: Promise<string> | null = null;

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
  const parsed = stored ? parseHash(stored) : null;
  const h = parsed ?? parseHash(await dummyHash)!;
  const expected = Buffer.from(h.hash, 'base64');
  const actual = await scryptAsync(pw, Buffer.from(h.salt, 'base64'), expected.length, h.opts);
  return parsed !== null && actual.length === expected.length && timingSafeEqual(expected, actual);
}

/** True for hashes with weaker parameters than the current ones. */
export function needsRehash(stored: string | null): boolean {
  const h = stored ? parseHash(stored) : null;
  return !h || h.opts.N < SCRYPT.N || h.opts.r < SCRYPT.r;
}

// ---------------------------------------------------------------- failed logins per account
// In addition to the per-IP rate limit: after 5 failed attempts within 15 minutes an account
// is locked for the rest of the window (in memory, per instance).
const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const failedLogins = new Map<string, { count: number; first: number }>();

/** Milliseconds the account is still locked (0 = not locked). */
export function loginLockedFor(email: string): number {
  const f = failedLogins.get(email);
  if (!f) return 0;
  const left = f.first + WINDOW_MS - Date.now();
  if (left <= 0) {
    failedLogins.delete(email);
    return 0;
  }
  return f.count >= MAX_FAILS ? left : 0;
}

export function loginFailed(email: string) {
  const f = failedLogins.get(email);
  if (!f || f.first + WINDOW_MS < Date.now()) failedLogins.set(email, { count: 1, first: Date.now() });
  else f.count++;
  if (failedLogins.size > 10_000) failedLogins.clear(); // bound memory under attack
}

export function loginSucceeded(email: string) {
  failedLogins.delete(email);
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

/** Ends all sessions of a user (e.g. after a password change), optionally except the current one. */
export async function revokeSessions(userId: number, keep?: FastifyRequest) {
  const current = keep?.cookies[SESSION_COOKIE];
  if (current) await sql`delete from sessions where user_id = ${userId} and id_hash <> ${sha256(current)}`;
  else await sql`delete from sessions where user_id = ${userId}`;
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
