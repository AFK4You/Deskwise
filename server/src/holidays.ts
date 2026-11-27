import { addDays, fmt } from './dates.js';

export const STATES = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'] as const;

function easterSunday(year: number): string {
  // Anonymous Gregorian algorithm
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return fmt(new Date(Date.UTC(year, month - 1, day)));
}

/** German public holidays for a year; `state` adds the regional ones. */
export function germanHolidays(year: number, state = ''): { day: string; name: string }[] {
  const e = easterSunday(year);
  const d = (m: number, day: number) => `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const has = (...states: string[]) => states.includes(state);
  const list: { day: string; name: string }[] = [
    { day: d(1, 1), name: 'Neujahr' },
    { day: addDays(e, -2), name: 'Karfreitag' },
    { day: addDays(e, 1), name: 'Ostermontag' },
    { day: d(5, 1), name: 'Tag der Arbeit' },
    { day: addDays(e, 39), name: 'Christi Himmelfahrt' },
    { day: addDays(e, 50), name: 'Pfingstmontag' },
    { day: d(10, 3), name: 'Tag der Deutschen Einheit' },
    { day: d(12, 25), name: '1. Weihnachtstag' },
    { day: d(12, 26), name: '2. Weihnachtstag' },
  ];
  if (has('BW', 'BY', 'ST')) list.push({ day: d(1, 6), name: 'Heilige Drei Könige' });
  if (has('BE', 'MV')) list.push({ day: d(3, 8), name: 'Internationaler Frauentag' });
  if (has('BW', 'BY', 'HE', 'NW', 'RP', 'SL')) list.push({ day: addDays(e, 60), name: 'Fronleichnam' });
  if (has('SL', 'BY')) list.push({ day: d(8, 15), name: 'Mariä Himmelfahrt' });
  if (has('TH')) list.push({ day: d(9, 20), name: 'Weltkindertag' });
  if (has('BB', 'MV', 'SN', 'ST', 'TH', 'HB', 'HH', 'NI', 'SH')) list.push({ day: d(10, 31), name: 'Reformationstag' });
  if (has('BW', 'BY', 'NW', 'RP', 'SL')) list.push({ day: d(11, 1), name: 'Allerheiligen' });
  if (has('SN')) {
    // Wednesday before 23 November
    const nov23 = new Date(Date.UTC(year, 10, 23));
    const back = ((nov23.getUTCDay() - 3 + 7) % 7) || 7;
    nov23.setUTCDate(nov23.getUTCDate() - back);
    list.push({ day: fmt(nov23), name: 'Buß- und Bettag' });
  }
  return list.sort((a, b) => a.day.localeCompare(b.day));
}
