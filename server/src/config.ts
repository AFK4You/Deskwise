import { randomBytes } from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function list(v: string | undefined): string[] {
  return (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${env.PORT ?? 3000}`).replace(/\/$/, '');

if (isProd && !env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be set in production');
}

export const config = {
  isProd,
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? '0.0.0.0',
  logLevel: env.LOG_LEVEL ?? 'info',
  databaseUrl: env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/deskly',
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
    autoProvision: env.OIDC_AUTO_PROVISION !== 'false',
    allowedDomains: list(env.OIDC_ALLOWED_DOMAINS),
    adminEmails: list(env.OIDC_ADMIN_EMAILS),
  },
  adminEmail: env.ADMIN_EMAIL?.toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD,
  seedDemo: env.SEED_DEMO === 'true',
  recurringWeeksAhead: Number(env.RECURRING_WEEKS_AHEAD ?? 26),
  holidayState: (env.HOLIDAY_STATE ?? '').toUpperCase(),
};

export const oidcEnabled = Boolean(config.oidc.issuer && config.oidc.clientId);
