// Dates are 'YYYY-MM-DD' strings, computed in UTC to avoid DST/timezone drift.
const parse = (d: string) => new Date(`${d}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(d: string, n: number) {
  const x = parse(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmt(x);
}

export function isoWeekday(d: string) {
  const w = parse(d).getUTCDay();
  return w === 0 ? 7 : w;
}

export function mondayOf(d: string) {
  return addDays(d, 1 - isoWeekday(d));
}

export function localToday() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

export function isoWeek(d: string) {
  const thursday = parse(addDays(d, 4 - isoWeekday(d)));
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.ceil(((thursday.getTime() - yearStart) / 86400000 + 1) / 7);
}

const dayFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short', timeZone: 'UTC' });
const longFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });

export const weekdayShort = (d: string) => dayFmt.format(parse(d)).replace('.', '');
export const dayLong = (d: string) => longFmt.format(parse(d));
export const dayShort = (d: string) => shortFmt.format(parse(d));
export const WEEKDAYS = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

/** "27.11.2026, 14:05" for timestamps from the API */
export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
