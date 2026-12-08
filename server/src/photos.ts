import { createHash } from 'node:crypto';
import { sql } from './db.js';
import { getSettings, updateSettings } from './settings.js';
import { graphGet, resetAppToken, tokenRoles } from './m365.js';
import { publish } from './events.js';

// Profile photos from Entra ID (Verwaltung → Microsoft 365 → Profilbilder).
// Graph delivers a small 96x96 version, which is stored in the database and served to
// signed-in users (and the office screen) only. Without a photo the UI shows initials.
// Required application permission: ProfilePhoto.Read.All (admin consent).

const MAX_BYTES = 200_000;
/** Application permissions that allow reading profile photos */
const PHOTO_ROLES = ['ProfilePhoto.Read.All', 'ProfilePhoto.ReadWrite.All', 'User.Read.All', 'User.ReadWrite.All'];
const TYPES = new Set(['image/jpeg', 'image/png']);

/** Short version string for cache busting in URLs (null = no photo). */
export const PHOTO_VERSION = sql`(select left(p.hash, 12) from user_photos p where p.user_id = u.id)`;

type Target = { id: number; upn: string | null; email: string };

/** Fetches one user's photo; returns whether it changed. */
async function syncOne(u: Target): Promise<boolean> {
  const who = encodeURIComponent(u.upn ?? u.email);
  const res = await graphGet(`/users/${who}/photos/96x96/$value`);
  if (res.status === 404) {
    // No photo in Entra (or unknown user there): remove ours
    const del = await sql`delete from user_photos where user_id = ${u.id}`;
    return del.count > 0;
  }
  if (!res.ok) throw new Error(`Microsoft Graph antwortet mit ${res.status} (Benutzer ${u.id})`);
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const data = Buffer.from(await res.arrayBuffer());
  if (!TYPES.has(type) || data.length === 0 || data.length > MAX_BYTES) return false;
  const hash = createHash('sha256').update(data).digest('hex');
  const rows = await sql`
    insert into user_photos (user_id, data, content_type, hash) values (${u.id}, ${data}, ${type}, ${hash})
    on conflict (user_id) do update set data = excluded.data, content_type = excluded.content_type,
      hash = excluded.hash, updated_at = now()
    where user_photos.hash <> excluded.hash
    returning user_id`;
  return rows.length > 0;
}

/** Photo of a single user, e.g. right after SCIM created them. Errors are only logged. */
export async function syncPhoto(userId: number, log: (msg: string) => void) {
  try {
    if (!(await getSettings('m365')).photos) return;
    const [u] = await sql<Target[]>`select id, upn, email from users where id = ${userId} and active`;
    if (u && (await syncOne(u))) await publish({ type: 'meta' });
  } catch (err) {
    log(`photo sync for user ${userId} failed: ${(err as Error).message}`);
  }
}

/** All active users. Returns counts; stops early if Graph refuses (e.g. missing permission). */
export async function syncAllPhotos() {
  const users = await sql<Target[]>`select id, upn, email from users where active order by id`;
  let changed = 0;
  let failed = 0;
  let lastError = '';
  // Fresh token, so a permission granted just now counts; check it before asking for every user
  resetAppToken();
  const roles = await tokenRoles();
  if (!PHOTO_ROLES.some((r) => roles.includes(r))) {
    lastError = `Anwendungsberechtigung ProfilePhoto.Read.All fehlt im Token (vorhanden: ${roles.join(', ') || 'keine'}). In Entra als „Anwendung“ (nicht „Delegiert“) hinzufügen und Administratorzustimmung erteilen.`;
  }
  for (const u of lastError ? [] : users) {
    try {
      if (await syncOne(u)) changed++;
    } catch (err) {
      failed++;
      lastError = (err as Error).message;
      if (/antwortet mit 40[13]/.test(lastError)) break; // no permission: no point in asking for everyone
    }
  }
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from user_photos`;
  const result = { users: users.length, withPhoto: n, changed, failed, error: lastError || null };
  await updateSettings('m365', { photosLastSync: new Date().toISOString(), photosLastResult: result });
  if (changed) await publish({ type: 'meta' });
  return result;
}

export async function deleteAllPhotos() {
  await sql`delete from user_photos`;
  await updateSettings('m365', { photosLastSync: null, photosLastResult: null });
  await publish({ type: 'meta' });
}

/** Once a day (checked hourly) while photos are enabled. */
export function startPhotoJob(log: (msg: string) => void) {
  const run = async () => {
    const m = await getSettings('m365');
    if (!m.photos || !m.clientSecret) return;
    if (m.photosLastSync?.slice(0, 10) === new Date().toISOString().slice(0, 10)) return;
    const r = await syncAllPhotos();
    log(`photos: ${r.withPhoto}/${r.users} users with photo, ${r.changed} changed${r.error ? `, error: ${r.error}` : ''}`);
  };
  const safeRun = () => run().catch((err) => log(`photo job failed: ${(err as Error).message}`));
  setTimeout(safeRun, 90_000).unref();
  setInterval(safeRun, 60 * 60 * 1000).unref();
}
