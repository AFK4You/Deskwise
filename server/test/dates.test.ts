import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, isoWeekday, mondayOf } from '../src/dates.js';
import { germanHolidays } from '../src/holidays.js';

test('date helpers', () => {
  assert.equal(mondayOf('2026-11-27'), '2026-11-23');
  assert.equal(mondayOf('2026-11-29'), '2026-11-23');
  assert.equal(isoWeekday('2026-11-29'), 7);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-28', 2), '2026-03-30'); // DST switch
});

test('german holidays', () => {
  const by = germanHolidays(2026, 'BY').map((h) => h.day);
  assert.ok(by.includes('2026-04-03')); // Karfreitag
  assert.ok(by.includes('2026-06-04')); // Fronleichnam
  assert.ok(by.includes('2026-11-01')); // Allerheiligen
  const sn = germanHolidays(2026, 'SN');
  assert.equal(sn.find((h) => h.name === 'Buß- und Bettag')?.day, '2026-11-18');
  assert.equal(germanHolidays(2027).length, 9);
});
