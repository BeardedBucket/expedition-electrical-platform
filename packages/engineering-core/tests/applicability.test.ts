import { it, expect } from 'vitest';
import { applicability, covers, mayOverlap, type Constraint } from '../src/applicability.js';

it('separates exact product, role, duty and operating constraints without widening unknowns', () => {
  const set: Constraint = { axis: 'battery_voltage_v', op: 'in', values: [48, 12, 48] };
  const tests: Constraint[] = [
    set,
    { axis: 'altitude_m', op: 'gt', value: 1500 },
    { axis: 'duration_s', op: 'ge', value: 90 },
  ];
  const scope = applicability([tests, [{ axis: 'ambient_temperature_c', op: 'lt', value: 30 }]]);
  expect(scope).toEqual(
    applicability([
      [{ axis: 'ambient_temperature_c', op: 'lt', value: 30 }],
      tests.slice().reverse(),
    ]),
  );
  expect(covers(scope, { altitude_m: 1500, ambient_temperature_c: 30 })).toBe('outside');
  expect(covers(scope, { altitude_m: 1501, ambient_temperature_c: 30 })).toBe('unknown');
  expect(covers(scope, { altitude_m: 1501, duration_s: 90, battery_voltage_v: 12 })).toBe('inside');
  expect(
    covers(applicability([tests], ['firmware']), {
      altitude_m: 1501,
      duration_s: 90,
      battery_voltage_v: 12,
    }),
  ).toBe('unknown');
  for (const axis of [
    'manufacturer',
    'model',
    'part',
    'interface',
    'circuit',
    'basis',
    'unit',
    'quantity',
    'mode',
    'direction',
    'domain',
    'duty',
    'hardware_revision',
    'firmware_revision',
  ] as const) {
    const a = applicability([[{ axis, op: 'except', values: ['other'] }]]);
    const b = applicability([[{ axis, op: 'in', values: ['other'] }]]);
    expect(mayOverlap(a, b)).toBe(false);
    expect(covers(a, {})).toBe('unknown');
    expect(covers(a, { [axis]: 'matching' })).toBe('inside');
  }
  expect(() => applicability([[{ axis: 'duration_s', op: 'in', values: ['90'] }]])).toThrow();
});
it('preserves only real interval intersections at open or excluded endpoints', () => {
  const left = applicability([[{ axis: 'ambient_temperature_c', op: 'le', value: 30 }]]);
  for (const op of ['ge', 'gt'] as const) {
    const bound: Constraint = { axis: 'ambient_temperature_c', op, value: 30 };
    expect(mayOverlap(left, applicability([[bound]]))).toBe(op === 'ge');
    expect(
      mayOverlap(
        left,
        applicability([[bound, { axis: 'ambient_temperature_c', op: 'except', values: [30] }]]),
      ),
    ).toBe(false);
  }
});
