import { it, expect } from 'vitest';
import { allowance, dollars, wallTime, deadline } from '../src/study-terms.js';
it('requires exact USD and preserves every authorized microdollar', () => {
  for (const n of [1, 10, 10000, 267460, 24732540, 25000000])
    expect(allowance(dollars(n).slice(1), 25000000)).toBe(n);
  for (const text of [
    '0',
    '00.5',
    '1e-4',
    '1.0000001',
    '+2',
    '-4',
    '$20',
    '25.000001',
    '0.',
    '1,000',
    '',
  ])
    expect(allowance(text, 25000000)).toBeNull();
  expect(dollars(25000000)).toBe('$25.00');
});
it('rejects invalid local calendar dates and preserves precise deadlines', () => {
  for (const bad of ['2026-02-29T14:30', '2026-01-01T24:00', '2026-05-10T12:00Z', 'junk'])
    expect(wallTime(bad)).toBeNull();
  expect(wallTime('2028-02-29T14:30:41.067')).toBe(new Date(2028, 1, 29, 14, 30, 41, 67).getTime());
  expect(deadline(1000, 1000)).toContain('expired');
  if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/Denver') {
    expect(wallTime('2026-03-08T02:07')).toBeNull();
    expect(wallTime('2026-11-01T01:17')).toBeNull();
  }
});
