import { describe, expect, it } from 'vitest';
import {
  calculateCircuitRequirements,
  currentAtCircuitPort,
  type EndpointBound,
} from '../src/circuit-sizing.js';
import { rankDiscreteProtection } from '../src/discrete-protection-selection.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

// Artificial values chosen to separate limits, units and modes. They do not
// describe purchasable equipment and grant no qualification to an installation.
const endpoint = (
  name: string,
  current_a: number,
  timed_a?: number,
  timed_duration_s?: number,
): EndpointBound => ({
  endpoint: name,
  evidence_id: 'synthetic:' + name,
  source_ref_ids: ['project-sizing-fixture'],
  terminal_voltage_v: 24,
  current_a,
  timed_a,
  timed_duration_s,
});
const ceiling = (current_a: number) => [
  { owner: 'synthetic.weakest-terminal', current_a, evidence_id: 'project-terminal-fixture' },
];
const evaluate = (sources: EndpointBound[], loads: EndpointBound[]) =>
  calculateCircuitRequirements([{ id: 'normal', sources, loads }], ceiling(120), true);

describe('two-ended circuit requirements', () => {
  it('keeps a 100 A supply distinct from 30 A demand and rejects a deficient source', () => {
    expect(evaluate([endpoint('source', 100)], [endpoint('load', 30)])).toMatchObject({
      status: 'satisfied',
      continuous_required_a: 30,
      evaluations: [{ source_capacity_a: 100, load_demand_a: 30 }],
    });
    expect(evaluate([endpoint('source', 30)], [endpoint('load', 100)])).toMatchObject({
      status: 'blocked',
      continuous_required_a: 100,
      evaluations: [{ source_capacity_a: 30, load_demand_a: 100 }],
    });
  });

  it('sums simultaneous loads and uses the maximum across exclusive cases', () => {
    const sources = [endpoint('supply', 100)];
    const a = endpoint('one', 30),
      b = endpoint('two', 38);
    expect(evaluate(sources, [a, b]).continuous_required_a).toBe(68);
    const alternatives = calculateCircuitRequirements(
      [
        { id: 'only-a', sources, loads: [a] },
        { id: 'only-b', sources, loads: [b] },
      ],
      ceiling(70),
      true,
    );
    expect(alternatives.continuous_required_a).toBe(38);
    expect(evaluate([...sources, endpoint('parallel', 100)], [a, b]).status).toBe('unresolved');
  });

  it('tests timed draw separately from continuous and holds unknown timed overlap', () => {
    const demand = endpoint('startup', 30, 60, 2);
    expect(evaluate([endpoint('source', 50, 70, 3)], [demand])).toMatchObject({
      status: 'satisfied',
      continuous_required_a: 30,
      evaluations: [{ timed: { current_a: 60, duration_s: 2 } }],
    });
    expect(evaluate([endpoint('source', 50, 70, 1)], [demand]).status).toBe('unresolved');
    expect(evaluate([endpoint('source', 50, 55, 3)], [demand]).status).toBe('blocked');
    expect(evaluate([endpoint('source', 100)], [demand, endpoint('other', 10)]).status).toBe(
      'unresolved',
    );
    const repeating: EndpointBound = {
      ...demand,
      timed_kind: 'repeating',
      timed_minimum_interval_s: 5,
    };
    expect(evaluate([endpoint('source', 50, 70, 3)], [repeating]).status).toBe('unresolved');
    expect(
      evaluate(
        [
          {
            ...endpoint('source', 50, 70, 3),
            timed_kind: 'repeating',
            timed_minimum_interval_s: 4,
          },
        ],
        [repeating],
      ).status,
    ).toBe('satisfied');
  });

  it('uses each converter side, its active direction and AC power factor independently', () => {
    const dcdcIn = currentAtCircuitPort(undefined, undefined, 24, 1, {
      continuous_w: 120,
      minimum_efficiency: 0.8,
    });
    const dcdcOut = currentAtCircuitPort(undefined, 120, 12, 1);
    const inverterBattery = currentAtCircuitPort(undefined, undefined, 12, 1, {
      continuous_w: 240,
      minimum_efficiency: 0.8,
    });
    const inverterAc = currentAtCircuitPort(undefined, 240, 120, 0.8);
    const chargerAc = currentAtCircuitPort(undefined, undefined, 120, 0.8, {
      continuous_w: 144,
      minimum_efficiency: 0.75,
    });
    const chargeBattery = currentAtCircuitPort(16, 144, 12, 1);
    expect([dcdcIn, dcdcOut, inverterBattery, inverterAc, chargerAc, chargeBattery]).toEqual([
      6.25, 10, 25, 2.5, 2, 12,
    ]);
    expect(currentAtCircuitPort(undefined, 240, 120, undefined)).toBeUndefined();
    const discharge = evaluate(
      [endpoint('battery-discharge', 40)],
      [endpoint('inverter', inverterBattery!)],
    );
    const controlledCharge = {
      ...endpoint('charger', chargeBattery!),
      applied_setting_a: 12,
      enforcement_assumption_id: 'fixture charger control',
    };
    const charge = evaluate(
      [controlledCharge],
      [{ ...endpoint('battery-charge', 0), current_a: null, maximum_acceptance_a: 16 }],
    );
    expect(discharge.status).toBe('satisfied');
    expect(charge.status).toBe('satisfied');
    captureEngineeringProof('two-ended-numerical-modes', {
      dcdcIn,
      dcdcOut,
      inverterBattery,
      inverterAc,
      chargerAc,
      chargeBattery,
      discharge,
      charge,
    });
  });

  it('has no suitable 60 or 80 A selection with known 68 A lower and 70 A upper bounds', () => {
    const basis = evaluate([endpoint('source', 100)], [endpoint('load', 68)]);
    const candidate = (selected_rating_a: number) => ({
      id: String(selected_rating_a),
      selected_rating_a,
      continuous_required_a: basis.continuous_required_a,
      protected_ceiling_a: 70,
      fitted_status: 'satisfied' as const,
    });
    const result = rankDiscreteProtection([candidate(80), candidate(60)]);
    expect(result).toMatchObject({
      status: 'unresolved',
      selected: null,
      options: [
        { status: 'blocked', reasons: ['above_weakest_protected_limit'] },
        { status: 'blocked', reasons: ['below_continuous_requirement'] },
      ],
    });
    expect(result.remedies).toHaveLength(3);
    expect(rankDiscreteProtection([candidate(70), candidate(68)]).selected?.id).toBe('68');
    expect(rankDiscreteProtection([candidate(70)]).selected?.id).toBe('70');
    captureEngineeringProof('discrete-68a-70a-conflict', { basis, result });
  });
});
