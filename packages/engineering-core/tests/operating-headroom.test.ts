import { it, expect } from 'vitest';
import {
  evaluateDesignCapacityMargin,
  evaluateOperatingHeadroom,
} from '../src/operating-headroom.js';
import { syntheticFunctionalProduct } from './fixtures/operational-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { evaluateFunctionalEngineering } from '../src/functional-engineering-evaluation.js';
import type { FunctionalEngineeringContext } from '../src/engineering-functions.js';
it('keeps added demand distinct from the same numerical spare-capacity preference', () => {
  expect(
    evaluateDesignCapacityMargin({ method: 'add_to_demand', fraction: 0.2 }, 68, 83, 'A'),
  ).toMatchObject({ preferred_capacity: 81.6, recommendation: 'within_preference' });
  expect(
    evaluateDesignCapacityMargin({ method: 'maximum_utilization', fraction: 0.8 }, 68, 83, 'A'),
  ).toMatchObject({ preferred_capacity: 85, recommendation: 'limited_headroom' });
  expect(
    evaluateDesignCapacityMargin({ method: 'minimum_unused_capacity', fraction: 0.2 }, 68, 83, 'A'),
  ).toMatchObject({ preferred_capacity: 85, recommendation: 'limited_headroom' });
  expect(
    evaluateDesignCapacityMargin({ method: 'maximum_utilization', fraction: 0.8 }, null, 83, 'A'),
  ).toMatchObject({ preferred_capacity: null, recommendation: 'unresolved' });
});

it('300A continuous at285A remains a hard YES with unmet20%preference', () => {
  expect(
    evaluateOperatingHeadroom(
      { check_id: 'continuous', minimum_fraction: 0.2 },
      { truth: 'YES', actual: 285, limit: 300, fact_ids: ['source'] },
    ),
  ).toMatchObject({
    hard_truth: 'YES',
    recommendation: 'limited_headroom',
    gap: 15,
    fraction: 0.05,
    preferred_limit_minimum: 356.25,
  });
});
it('a preference cannot resolve an absent duty qualification or change NO', () => {
  expect(
    evaluateOperatingHeadroom(
      { check_id: 'unknown', minimum_fraction: 0.2 },
      { truth: 'UNKNOWN', actual: 285, limit: 300, fact_ids: [] },
    ),
  ).toMatchObject({ hard_truth: 'UNKNOWN', recommendation: 'unresolved' });
  expect(
    evaluateOperatingHeadroom(
      { check_id: 'overload', minimum_fraction: 0.2 },
      { truth: 'NO', actual: 301, limit: 300, fact_ids: [] },
    ),
  ).toMatchObject({ hard_truth: 'NO', recommendation: 'unresolved' });
});
it('temperature headroom uses an absolute degree gap', () =>
  expect(
    evaluateOperatingHeadroom(
      { check_id: 'temperature', minimum_gap: 10 },
      { truth: 'YES', actual: 55, limit: 60, fact_ids: [] },
    ),
  ).toMatchObject({ gap: 5, recommendation: 'limited_headroom' }));
it('production continuous and absolute contact predicates remain distinct', () => {
  const product = (basis: 'continuous' | 'absolute') => {
    const record = syntheticFunctionalProduct('switch', [
      { quantity: 'contact_current', value: 300, unit: 'A', basis },
      { quantity: 'max_contact_voltage', value: 48, unit: 'V', basis: 'absolute' },
    ]);
    record.verification_status = 'verified';
    return verifySyntheticRecord(record as typeof record & Record<string, unknown>);
  };
  const c: FunctionalEngineeringContext = {
    version: 'functional-engineering.v2',
    uses: [
      {
        id: 'u',
        instance_id: 's',
        function_id: 'function.disconnect',
        input_voltage_v: 24,
        current_a: 285,
        switch_closed: true,
        rating_basis: 'continuous',
        conditions: [],
      },
    ],
    headroom_preferences: [{ check_id: 'u.contact_current', minimum_fraction: 0.2 }],
  };
  const r = product('continuous');
  const yes = evaluateFunctionalEngineering(c, [{ id: 's', component_id: r.id }], [r]);
  expect(yes.checks.find((v) => v.id === 'u.contact_current')?.truth).toBe('YES');
  expect(yes.operating_headroom![0]?.recommendation).toBe('limited_headroom');
  r.verification_status = 'unverified';
  const provisional = evaluateFunctionalEngineering(c, [{ id: 's', component_id: r.id }], [r]);
  expect(provisional.operating_headroom![0]).toMatchObject({
    hard_truth: 'UNKNOWN',
    recommendation: 'unresolved',
    authority: { kind: 'provisional_source' },
  });
  const absolute = product('absolute');
  expect(
    evaluateFunctionalEngineering(
      c,
      [{ id: 's', component_id: absolute.id }],
      [absolute],
    ).checks.find((v) => v.id === 'u.contact_current')?.truth,
  ).toBe('UNKNOWN');
});
