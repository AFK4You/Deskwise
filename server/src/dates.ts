// All dates are handled as 'YYYY-MM-DD' strings in UTC to avoid timezone drift.
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parse(d: string): Date {
  return new Date(`${d}T00:00:00Z`);
}

export function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: string, n: number): string {
  const x = parse(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmt(x);
}

/** ISO weekday, 1 = Monday ... 7 = Sunday */
export function isoWeekday(d: string): number {
  const w = parse(d).getUTCDay();
  return w === 0 ? 7 : w;
}

export function mondayOf(d: string): string {
  return addDays(d, 1 - isoWeekday(d));
}

export function today(): string {
  // Local calendar date of the server (TZ env var, e.g. Europe/Berlin)
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
