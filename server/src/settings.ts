import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { sql } from './db.js';
import { config } from './config.js';

// Settings that admins edit in the UI. Stored as JSON per section; secrets are encrypted
// with AES-256-GCM using a key derived from SESSION_SECRET (changing SESSION_SECRET means
// secrets have to be entered again).

export type M365Settings = {
  tenantId: string;
  clientId: string;
  clientSecret: string; // decrypted in memory, encrypted at rest
  ssoEnabled: boolean;
  ssoLabel: string;
  allowedDomains: string[];
  adminRole: string; // value of the Entra app role that grants admin rights
  userRole: string; // value of the Entra app role for people who appear in the planning
  mailEnabled: boolean;
  mailFrom: string;
  conflictMails: boolean;
  photos: boolean; // profile photos from Entra
  photosLastSync: string | null;
  photosLastResult: { users: number; withPhoto: number; changed: number; failed: number; error: string | null } | null;
};

export type ReminderSettings = {
  enabled: boolean;
  weekday: number; // 1 = Monday ... 7 = Sunday
  time: string; // HH:MM, server time zone
  week: 'next' | 'current';
  lastSentWeek: string | null; // Monday of the week the last reminder was sent for
};

export type SeriesSettings = {
  weeksAhead: number; // series are entered as bookings this many weeks in advance
};

export type RetentionSettings = {
  enabled: boolean;
  bookingMonths: number; // past bookings and holidays older than this are deleted
  inactiveUserDays: number; // inactive users are deleted this many days after deactivation
  lastRun: string | null;
  lastResult: { bookings: number; holidays: number; users: number } | null;
};

const DEFAULTS = {
  m365: {
    tenantId: '',
    clientId: '',
    clientSecret: '',
    ssoEnabled: false,
    ssoLabel: 'Mit Microsoft anmelden',
    allowedDomains: [],
    adminRole: 'Admin',
    userRole: 'User',
    mailEnabled: false,
    mailFrom: '',
    conflictMails: true,
    photos: false,
    photosLastSync: null,
    photosLastResult: null,
  } as M365Settings,
  reminder: { enabled: false, weekday: 5, time: '12:00', week: 'next', lastSentWeek: null } as ReminderSettings,
  retention: { enabled: true, bookingMonths: 3, inactiveUserDays: 90, lastRun: null, lastResult: null } as RetentionSettings,
  // RECURRING_WEEKS_AHEAD is only the starting value until an admin changes it in the UI
  series: { weeksAhead: config.recurringWeeksAhead } as SeriesSettings,
};
type Sections = typeof DEFAULTS;
type SectionName = keyof Sections;

const SECRET_FIELDS: Record<string, string[]> = { m365: ['clientSecret'] };

const key = createHash('sha256').update(`deskwise-settings:${config.sessionSecret}`).digest();

function encrypt(plain: string): string {
  if (!plain) return '';
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}

function decrypt(enc: string): string {
  if (!enc?.startsWith('v1:')) return '';
  try {
    const [, iv, tag, ct] = enc.split(':');
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
  } catch {
    return ''; // e.g. SESSION_SECRET changed
  }
}

// Small cache: settings are read on every login / job run. Several replicas pick up
// changes within the TTL.
const cache = new Map<string, { at: number; value: unknown }>();
const TTL = 15_000;

export async function getSettings<S extends SectionName>(section: S): Promise<Sections[S]> {
  const hit = cache.get(section);
  if (hit && Date.now() - hit.at < TTL) return hit.value as Sections[S];
  const [row] = await sql<{ value: Record<string, unknown> }[]>`select value from settings where key = ${section}`;
  const stored = { ...(row?.value ?? {}) };
  for (const f of SECRET_FIELDS[section] ?? []) stored[f] = decrypt(String(stored[f] ?? ''));
  const value = { ...DEFAULTS[section], ...stored } as Sections[S];
  cache.set(section, { at: Date.now(), value });
  return value;
}

export async function updateSettings<S extends SectionName>(section: S, patch: Partial<Sections[S]>) {
  const current = await getSettings(section);
  const next: Record<string, unknown> = { ...current, ...patch };
  const stored = { ...next };
  for (const f of SECRET_FIELDS[section] ?? []) stored[f] = encrypt(String(next[f] ?? ''));
  await sql`
    insert into settings (key, value, updated_at) values (${section}, ${sql.json(stored as never)}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  cache.delete(section);
  return next as Sections[S];
}

/** OIDC issuer of an Entra tenant (always tenant-specific, never "common"). */
export const entraIssuer = (tenantId: string) => `https://login.microsoftonline.com/${tenantId}/v2.0`;

/** Effective SSO configuration: admin UI settings, falling back to the OIDC_* environment variables. */
export async function ssoConfig() {
  const m = await getSettings('m365');
  if (m.ssoEnabled && m.tenantId && m.clientId) {
    return {
      issuer: entraIssuer(m.tenantId),
      clientId: m.clientId,
      clientSecret: m.clientSecret,
      label: m.ssoLabel || 'Mit Microsoft anmelden',
      allowedDomains: m.allowedDomains,
      adminRole: m.adminRole || 'Admin',
      userRole: m.userRole || 'User',
    };
  }
  if (config.oidc.issuer && config.oidc.clientId) return { ...config.oidc, issuer: config.oidc.issuer, clientId: config.oidc.clientId };
  return null;
}

/**
 * Access from Entra app role assignments:
 *  - role: admin if the admin role is among them, otherwise user
 *  - planning: false only for pure admins (admin role without user role)
 * undefined when Entra sent no role information (then nothing is changed).
 */
export function accessFromEntra(
  roles: string[] | null | undefined,
  adminRole: string,
  userRole: string,
): { role: 'admin' | 'user'; planning: boolean } | undefined {
  if (!Array.isArray(roles)) return undefined;
  const has = (want: string) => roles.some((r) => r.trim().toLowerCase() === want.trim().toLowerCase());
  const admin = has(adminRole);
  return { role: admin ? 'admin' : 'user', planning: !(admin && !has(userRole)) };
}
