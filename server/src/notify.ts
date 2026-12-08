import { sql } from './db.js';
import { config } from './config.js';
import { addDays, isoWeekday, mondayOf, today } from './dates.js';
import { getSettings, updateSettings } from './settings.js';
import { mailConfigured, sendMail } from './m365.js';
import { blockedSlots } from './recurring.js';

// Mail notifications via Microsoft Graph:
//  - weekly reminder to people with days still missing in the target week
//  - series days left empty because their desk is taken
//  - bookings and series removed because an admin deleted their desk

const NOTIFY_LOCK = 72_011_002;
const WEEKDAY_SHORT = ['', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WEEKDAY_LONG = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const dayLabel = (d: string) => `${WEEKDAY_SHORT[isoWeekday(d)]} ${d.slice(8, 10)}.${d.slice(5, 7)}.`;
const firstName = (name: string) => name.split(' ')[0];

function isoWeekNumber(monday: string) {
  const thursday = new Date(`${addDays(monday, 3)}T00:00:00Z`);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.ceil(((thursday.getTime() - yearStart) / 86400000 + 1) / 7);
}

function layout(title: string, body: string, button?: { href: string; label: string }) {
  return `<!doctype html><html lang="de"><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;border:1px solid #e2e8f0">
<tr><td style="padding:20px 28px;border-bottom:1px solid #e2e8f0;font-weight:700;font-size:16px;color:#4f46e5">Deskwise</td></tr>
<tr><td style="padding:24px 28px 28px;font-size:15px;line-height:1.55">
<h1 style="margin:0 0 12px;font-size:19px">${esc(title)}</h1>
${body}
${button ? `<p style="margin:24px 0 0"><a href="${esc(button.href)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px">${esc(button.label)}</a></p>` : ''}
</td></tr></table>
<p style="font-size:12px;color:#64748b;margin:12px 0 0">Automatische Nachricht von Deskwise</p>
</td></tr></table></body></html>`;
}

async function allowedRecipient(email: string) {
  const m = await getSettings('m365');
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  return !m.allowedDomains.length || m.allowedDomains.includes(domain);
}

// ---------------------------------------------------------------- weekly reminder

export function reminderTargetWeek(week: 'next' | 'current', day = today()) {
  const monday = mondayOf(day);
  return week === 'next' ? addDays(monday, 7) : monday;
}

/** Active users with at least one working day (Mon–Fri, no holiday) without an entry. */
export async function reminderRecipients(monday: string) {
  const friday = addDays(monday, 4);
  const [users, bookings, holidays] = await Promise.all([
    sql<{ id: number; name: string; email: string }[]>`select id, name, email from users where active and planning order by name`,
    sql<{ user_id: number; day: string; slot: string; status: string }[]>`
      select user_id, day, slot, status from bookings where day between ${monday} and ${friday}`,
    sql<{ day: string }[]>`select day from holidays where day between ${monday} and ${friday}`,
  ]);
  const holidaySet = new Set(holidays.map((h) => h.day));
  const workdays = [0, 1, 2, 3, 4].map((i) => addDays(monday, i)).filter((d) => !holidaySet.has(d));
  const filled = new Set(bookings.filter((b) => b.status !== 'unknown').map((b) => `${b.user_id}|${b.day}|${b.slot}`));
  const result: { id: number; name: string; email: string; missing: string[] }[] = [];
  for (const u of users) {
    if (!(await allowedRecipient(u.email))) continue;
    const missing = workdays.filter((d) => !filled.has(`${u.id}|${d}|am`) || !filled.has(`${u.id}|${d}|pm`));
    if (missing.length) result.push({ ...u, missing });
  }
  return result;
}

export function reminderMail(name: string, monday: string, missing: string[]) {
  const kw = isoWeekNumber(monday);
  const href = `${config.publicUrl}/?w=${monday}`;
  return {
    subject: `Deskwise: Bitte trag deine Planung für KW ${kw} ein`,
    html: layout(
      `Hallo ${firstName(name)},`,
      `<p style="margin:0 0 12px">für die <b>KW ${kw}</b> (${dayLabel(monday)} – ${dayLabel(addDays(monday, 4))}) fehlen in Deskwise noch Einträge an folgenden Tagen:</p>
<p style="margin:0 0 12px;font-weight:600">${missing.map(dayLabel).join(' · ')}</p>
<p style="margin:0">Trag bitte ein, ob du im Büro, im Homeoffice oder unterwegs bist – so sehen alle, wer wann da ist, und Plätze lassen sich besser planen.</p>`,
      { href, label: 'Planung eintragen' },
    ),
  };
}

async function runReminder(log: (msg: string) => void) {
  const r = await getSettings('reminder');
  if (!r.enabled || !(await mailConfigured())) return;
  const now = new Date(); // server time zone (TZ)
  const weekday = now.getDay() === 0 ? 7 : now.getDay();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  if (weekday !== r.weekday || hhmm < r.time) return;
  const monday = reminderTargetWeek(r.week);
  if (r.lastSentWeek === monday) return;
  await updateSettings('reminder', { lastSentWeek: monday }); // before sending: never twice
  const recipients = await reminderRecipients(monday);
  let sent = 0;
  for (const u of recipients) {
    try {
      await sendMail({ to: u.email, ...reminderMail(u.name, monday, u.missing) });
      sent++;
    } catch (err) {
      log(`reminder to ${u.email} failed: ${(err as Error).message}`);
    }
  }
  log(`weekly reminder for ${monday}: ${sent}/${recipients.length} mails sent`);
}

// ---------------------------------------------------------------- series days without their desk

async function runConflictMails(log: (msg: string) => void) {
  const m = await getSettings('m365');
  if (!m.conflictMails || !(await mailConfigured())) return;
  const blocked = await blockedSlots();
  const known = await sql<{ rule_id: number; day: string; slot: string }[]>`
    select rule_id, day, slot from series_conflicts where day >= ${today()}`;
  const key = (x: { rule_id: number; day: string; slot: string }) => `${x.rule_id}|${x.day}|${x.slot}`;
  const seen = new Set(known.map(key));
  const fresh = blocked.filter((b) => !seen.has(key(b)));
  // Days that got their desk in the meantime: forget them, so a new conflict is reported again
  const current = new Set(blocked.map(key));
  for (const k of known.filter((x) => !current.has(key(x)))) {
    await sql`delete from series_conflicts where rule_id = ${k.rule_id} and day = ${k.day} and slot = ${k.slot}`;
  }
  if (!fresh.length) return;

  const users = await sql<{ id: number; name: string; email: string }[]>`
    select id, name, email from users where id in ${sql([...new Set(fresh.map((b) => b.user_id))])}`;
  const desks = await deskNames([...new Set(fresh.map((b) => b.desk_id))]);
  for (const u of users) {
    const list = fresh.filter((b) => b.user_id === u.id);
    const markNotified = async () => {
      for (const b of list) {
        await sql`insert into series_conflicts (rule_id, day, slot) values (${b.rule_id}, ${b.day}, ${b.slot}) on conflict do nothing`;
      }
    };
    if (!(await allowedRecipient(u.email))) {
      await markNotified();
      continue;
    }
    const days = [...new Set(list.map((x) => x.day))];
    const places = [...new Set(list.map((x) => desks.get(x.desk_id) ?? 'dein Serienplatz'))];
    try {
      await sendMail({
        to: u.email,
        subject: `Deskwise: Dein Serienplatz ist an ${days.length} ${days.length === 1 ? 'Tag' : 'Tagen'} belegt`,
        html: layout(
          `Hallo ${firstName(u.name)},`,
          `<p style="margin:0 0 12px">deine Serie bucht <b>${esc(places.join(', '))}</b>. An folgenden Tagen ist dieser Platz schon vergeben:</p>
<p style="margin:0 0 12px;font-weight:600">${days.map(dayLabel).join(' · ')}</p>
<p style="margin:0">Für diese Tage ist <b>nichts eingetragen</b>. Wird der Platz frei, trägt dich die Serie automatisch ein. Du kannst auch einen anderen Platz buchen.</p>`,
          { href: `${config.publicUrl}/?w=${mondayOf(days[0])}`, label: 'In Deskwise ansehen' },
        ),
      });
      await markNotified();
    } catch (err) {
      log(`conflict mail to ${u.email} failed: ${(err as Error).message}`);
    }
  }
}

async function deskNames(ids: number[]) {
  if (!ids.length) return new Map<number, string>();
  const rows = await sql<{ id: number; label: string }[]>`
    select d.id, ro.name || ' · Platz ' || d.name as label from desks d join rooms ro on ro.id = d.room_id where d.id in ${sql(ids)}`;
  return new Map(rows.map((r) => [r.id, r.label]));
}

// ---------------------------------------------------------------- desk deleted by an admin

export type RemovedBooking = { user_id: number; day: string; desk: string };
export type EndedRule = { user_id: number; weekday: number; desk: string };

/** Tells everyone affected that bookings and series on deleted desks were removed. */
export async function sendDeskRemovedMails(bookings: RemovedBooking[], rules: EndedRule[], log: (msg: string) => void) {
  const m = await getSettings('m365');
  if (!m.conflictMails || !(await mailConfigured())) return;
  const ids = [...new Set([...bookings.map((b) => b.user_id), ...rules.map((r) => r.user_id)])];
  if (!ids.length) return;
  const users = await sql<{ id: number; name: string; email: string }[]>`
    select id, name, email from users where active and id in ${sql(ids)}`;
  for (const u of users) {
    if (!(await allowedRecipient(u.email))) continue;
    const days = [...new Set(bookings.filter((b) => b.user_id === u.id).map((b) => b.day))].sort();
    const ended = rules.filter((r) => r.user_id === u.id);
    const places = [...new Set([...bookings.filter((b) => b.user_id === u.id).map((b) => b.desk), ...ended.map((r) => r.desk)])];
    const parts = [
      `<p style="margin:0 0 12px"><b>${esc(places.join(', '))}</b> gibt es nicht mehr.</p>`,
      days.length ? `<p style="margin:0 0 12px">Deine Buchungen darauf wurden entfernt: <b>${days.map(dayLabel).join(' · ')}</b></p>` : '',
      ended.length ? `<p style="margin:0 0 12px">Deine Serie am <b>${ended.map((r) => WEEKDAY_LONG[r.weekday]).join(', ')}</b> wurde beendet.</p>` : '',
      `<p style="margin:0">Bitte buche dir einen anderen Platz.</p>`,
    ];
    try {
      await sendMail({
        to: u.email,
        subject: 'Deskwise: Dein Platz wurde entfernt',
        html: layout(`Hallo ${firstName(u.name)},`, parts.join('\n'), {
          href: `${config.publicUrl}/${days[0] ? `?w=${mondayOf(days[0])}` : ''}`,
          label: 'Neuen Platz buchen',
        }),
      });
    } catch (err) {
      log(`desk removed mail to ${u.email} failed: ${(err as Error).message}`);
    }
  }
}

// ---------------------------------------------------------------- job

export function startNotifyJob(log: (msg: string) => void) {
  const run = async () => {
    // Only one replica sends
    const conn = await sql.reserve();
    try {
      const [{ ok }] = await conn<{ ok: boolean }[]>`select pg_try_advisory_lock(${NOTIFY_LOCK}) as ok`;
      if (!ok) return;
      try {
        await runReminder(log);
        await runConflictMails(log);
      } finally {
        await conn`select pg_advisory_unlock(${NOTIFY_LOCK})`;
      }
    } catch (err) {
      log(`notify job failed: ${(err as Error).message}`);
    } finally {
      conn.release();
    }
  };
  setTimeout(run, 30_000).unref();
  setInterval(run, 5 * 60 * 1000).unref();
}
