import { it, expect } from 'vitest';
import type { FunctionalEngineeringUse } from '../src/engineering-functions.js';
import type { SourceGroundedFact as Fact } from '../src/source-grounded-draft.js';
import { chargingInstructionChecks } from '../src/charging-instructions.js';
const condition = (key: string, value: number | string | boolean, unit = 'text') => ({
  key,
  value,
  unit,
});
const use: FunctionalEngineeringUse = {
  id: 'use',
  instance_id: 'instance',
  function_id: 'func',
  mode: 'charge',
  conditions: [
    condition('cycle_phase', 'initial'),
    condition('cycle_reference_c', 19, 'degC'),
    condition('monobloc_class_v', 12, 'V'),
  ],
  input_voltage_v: 13.6,
};
const reference = use.conditions
  .slice(1)
  .map((c) => (c.key === 'cycle_reference_c' ? { ...c, key: 'reference_temperature_c' } : c));
const fact = (
  quantity: string,
  value: Fact['normalized']['value'],
  unit: string,
  basis: Fact['basis'],
  conditions: Fact['conditions'] = [],
): Fact => ({
  id: quantity,
  quantity,
  source_id: 'source.one',
  locator: '/1',
  mode: 'charge',
  direction: 'input',
  electrical_domain: 'dc',
  basis,
  conditions,
  unresolved_conditions: [],
  disposition: 'typed_consumer',
  context_digest: 'sha256:' + 'a'.repeat(64),
  normalized: { value, unit },
  original: { value: JSON.stringify(value), unit, presentation: 'source_value_reconstruction' },
  normalization: 'identity',
});
it('compares strictly below the defined charge capacity rate, independently of voltage and discharge Ah', () => {
  const window = fact(
    'cycle_charge_voltage_window',
    { max: 14.2, min: 13.6 },
    'V',
    'recommended',
    reference,
  );
  const cap = fact('cycle_reference_capacity', 100, 'Ah', 'nominal');
  const rule = fact('initial_charge_current_lt_c_over', 4, 'h', 'recommended', reference);
  const check = (
    amps: number,
    capacity: Fact = cap,
    other: Partial<FunctionalEngineeringUse> = {},
  ) =>
    chargingInstructionChecks('battery', { ...use, current_a: amps, ...other }, [
      window,
      rule,
      capacity,
    ]).map((r) => r.truth);
  expect(check(24)).toEqual([true, true]);
  expect(chargingInstructionChecks('battery', use, [window, rule])[1]?.cause).toBe(
    'SOURCE_NOT_ESTABLISHED',
  );
  expect(check(25)).toEqual([true, false]);
  expect(check(26)).toEqual([true, false]);
  expect(check(24, { ...cap, quantity: 'capacity' })).toEqual([true, undefined]);
  expect(check(24, { ...cap, source_id: 'different' })).toEqual([true, undefined]);
  expect(check(24, cap, { input_voltage_v: 15 })).toEqual([false, true]);
  expect(check(24, cap, { conditions: use.conditions.slice(0, 1) })).toEqual([
    undefined,
    undefined,
  ]);
  expect(check(24, cap, { mode: 'discharge' })).toEqual([]);
  expect(chargingInstructionChecks('battery', use, [window]).map((t) => t.truth)).toEqual([
    true,
    undefined,
  ]);
});
it('separates start, dwell, ignition, release, competing limits and source presence', () => {
  const common = [
    condition('alternator_type', 'smart'),
    condition('ign_required', true, 'boolean'),
  ];
  const start = {
    ...fact('charger_start_voltage', 13, 'V', 'operating', [
      ...common,
      condition('minimum_duration_s', 10, 's'),
    ]),
    mode: 'charging',
  };
  const stop = { ...fact('charger_stop_voltage', 11, 'V', 'operating', common), mode: 'charging' };
  const point = {
    ...use,
    mode: 'charging',
    conditions: [common[0]!, condition('ign_asserted', true, 'boolean')],
    duration_s: 10,
    input_voltage_v: 13,
    source_present: true,
  };
  const check = (props: Partial<FunctionalEngineeringUse>, facts = [start, stop]) =>
    chargingInstructionChecks('charge_controller', { ...point, ...props }, facts).map(
      (r) => r.truth,
    );
  expect(check({})).toEqual([true, true]);
  expect(check({ duration_s: 9 })).toEqual([false, true]);
  expect(check({ input_voltage_v: 11 })).toEqual([false, false]);
  expect(check({ conditions: [common[0]!] })).toEqual([undefined, undefined]);
  expect(check({ conditions: [condition('alternator_type', 'conventional')] })).toEqual([
    undefined,
    undefined,
  ]);
  expect(check({ source_present: false })).toEqual([undefined, undefined]);
  expect(
    check({}, [start, stop, { ...start, id: 'alt', normalized: { value: 12, unit: 'V' } }]),
  ).toEqual([undefined, true]);
  expect(check({}, [stop])).toEqual([undefined, true]);
  expect(check({ direction: 'reverse' })).toEqual([]);
});
it('never infers a jumper from the default and rejects a conflicting program', () => {
  const program = {
    ...fact('charge_program_by_jumper', 'sealed', 'text', 'descriptive', [
      condition('jumper_state', 'removed'),
    ]),
    direction: 'output' as const,
    mode: 'charging',
  };
  const check = (state: string, requested: string) =>
    chargingInstructionChecks(
      'charge_controller',
      {
        ...use,
        mode: 'charging',
        conditions: [condition('jumper_state', state), condition('requested_program', requested)],
      },
      [program],
    )[0]!;
  expect(check('removed', 'sealed').truth).toBe(true);
  expect(check('removed', 'flooded').truth).toBe(false);
  expect(check('unknown', 'sealed').truth).toBeUndefined();
  expect(check('installed', 'sealed').truth).toBeUndefined();
});

it('uses only an explicitly qualified starter type and keeps missing or competing scope unresolved', () => {
  const source = {
    ...fact('starter_battery_type', 'gel', 'text', 'descriptive'),
    mode: 'charging',
  };
  const op = { ...use, mode: 'charging', conditions: [condition('starter_chemistry', 'gel')] };
  const evaluate = (...facts: Fact[]) =>
    chargingInstructionChecks('charge_controller', op, facts)[0]?.truth;
  expect(evaluate(source)).toBe(true);
  expect(evaluate({ ...source, direction: 'output' })).toBeUndefined();
  expect(evaluate({ ...source, normalized: { value: 'agm', unit: 'text' } })).toBeUndefined();
  expect(evaluate({ ...source, quantity: 'chemistry' })).toBeUndefined();
  expect(evaluate(source, { ...source, id: 'other' })).toBeUndefined();
  expect(evaluate()).toBeUndefined();
});
