import { randomBytes } from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function list(v: string | undefined): string[] {
  return (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${env.PORT ?? 3000}`).replace(/\/$/, '');

if (isProd && (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) {
  throw new Error('SESSION_SECRET must be set to at least 32 characters in production (e.g. openssl rand -hex 32)');
}

/**
 * Which X-Forwarded-* hops to trust (client IP for rate limits, protocol for the HTTPS check).
 * Default 1 = exactly one reverse proxy (Caddy, Azure ingress): the client cannot fake its IP by
 * sending its own X-Forwarded-For. "false" when the app is reachable without a proxy.
 */
function trustProxy(v: string | undefined): boolean | ((addr: string, hop: number) => boolean) {
  if (v === 'true') return true;
  if (v === 'false') return false;
  const n = v ? Number(v) : 1;
  const hops = Number.isInteger(n) && n >= 0 ? n : 1;
  return (_addr, hop) => hop < hops; // trust the nearest `hops` proxies
}

export const config = {
  isProd,
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? '0.0.0.0',
  trustProxy: trustProxy(env.TRUST_PROXY),
  logLevel: env.LOG_LEVEL ?? 'info',
  databaseUrl: env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/deskwise',
  databaseSsl: env.DATABASE_SSL === 'true',
  publicUrl,
  cookieSecure: publicUrl.startsWith('https://'),
  sessionSecret: env.SESSION_SECRET ?? randomBytes(32).toString('hex'),
  sessionDays: Number(env.SESSION_DAYS ?? 30),
  staticDir: env.STATIC_DIR,
  localAuth: env.LOCAL_AUTH !== 'false',
  oidc: {
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    label: env.OIDC_LABEL ?? 'Mit Microsoft anmelden',
    allowedDomains: list(env.OIDC_ALLOWED_DOMAINS),
    adminRole: env.OIDC_ADMIN_ROLE ?? 'Admin',
    userRole: env.OIDC_USER_ROLE ?? 'User',
  },
  adminEmail: env.ADMIN_EMAIL?.toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD,
  seedDemo: env.SEED_DEMO === 'true',
  scimDebug: env.SCIM_DEBUG === 'true',
  // AGPL-3.0 §13: users of a (modified) network deployment must be able to get its source code
  sourceUrl: env.SOURCE_URL || 'https://github.com/AFK4You/Deskwise',
  recurringWeeksAhead: Number(env.RECURRING_WEEKS_AHEAD ?? 2),
  holidayState: (env.HOLIDAY_STATE ?? '').toUpperCase(),
};

