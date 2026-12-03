import { mkdirSync, writeFileSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
function capture(id: string, fixture: unknown, passport: unknown) {
  const root = process.env.WAVE3_OPERATIONAL_PROOFS;
  if (!root) return;
  if (!isAbsolute(root) || !/^[a-z0-9-]+$/.test(id)) throw Error('Invalid test receipt target');
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, id + '.json'),
    JSON.stringify(
      {
        authority: 'Project-authored synthetic controls; no real manufacturer facts',
        fixture,
        passport,
      },
      null,
      2,
    ) + '\n',
  );
}
import { describe, it, expect } from 'vitest';
import {
  simulateEnergyTrajectory,
  validateOperationalPlan,
  deriveOperationalNeeds,
  type OperationalPlan,
  type OperationalSlice,
} from '../src/operational-plan.js';
const slice = (load: number, source: number, hours: number, start = 0): OperationalSlice => ({
  start_h: start,
  end_h: start + hours,
  load_bus_w: load,
  source_bus_w: source,
  mandatory: 'satisfied',
  causes: [],
  trace: { origin: 'project-authored mathematical fixture' },
});
const store = {
  nominal_wh: 2560,
  initial_soc: 1,
  minimum_soc: 0.2,
  maximum_soc: 1,
  usable_fraction: 1,
  charge_efficiency: 0.9,
  discharge_efficiency: 1,
  voltage_v: 25.6,
  acceptance: [{ lower_soc: 0, upper_soc: 1, max_current_a: 100 }],
};
const plan = (): OperationalPlan => ({
  version: 'operational-plan.v1',
  id: 'fixture',
  horizon_hours: 48,
  assumption_ids: ['fixture'],
  loads: [
    {
      load_id: 'fridge',
      modes: [
        { id: 'on', power_w: 30 },
        { id: 'off', power_w: 1 },
      ],
      intervals: [{ start_h: 0, end_h: 1, mode_id: 'on' }],
      repeat_hours: 2,
      default_mode_id: 'off',
    },
  ],
  sources: [],
  device_baselines: [],
  goals: [
    { id: 'autonomy', kind: 'no_charge_autonomy', priority: 'preferred', start_h: 0, end_h: 48 },
  ],
});
describe('authoritative time-resolved energy mathematics', () => {
  it('independently reproduces the original camper point and 48h no-source reserve boundary', () => {
    const bus = 60 / 0.8 + 40 / 0.85 / 0.8;
    expect(bus).toBeCloseTo(2275 / 17, 12);
    const r = simulateEnergyTrajectory([slice(bus, 0, 48)], store);
    expect(r.complete).toBe(true);
    capture('camper-independent-arithmetic', { bus_w: bus, store }, r);
    if (!r.complete) return;
    expect(r.first_reserve_h).toBeCloseTo(34816 / 2275, 12);
    expect(r.ending_wh).toBe(512);
    expect(r.delivered_wh).toBeCloseTo(2048, 10);
    expect(r.unserved_wh).toBeCloseTo((48 * 2275) / 17 - 2048, 10);
    expect(r.steps.every((s) => Math.abs(s.conservation_error_wh) < 1e-9)).toBe(true);
  });
  it('offsets direct generation once and distinguishes losses, saturation and curtailment', () => {
    const r = simulateEnergyTrajectory([slice(100, 300, 10)], { ...store, initial_soc: 0.5 });
    expect(r.complete).toBe(true);
    if (!r.complete) return;
    expect(r.ending_wh).toBe(2560);
    expect(r.generation_bus_wh).toBe(3000);
    expect(r.storage_loss_wh).toBeCloseTo(1280 / 0.9 - 1280, 10);
    expect(r.curtailed_wh).toBeCloseTo(2000 - 1280 / 0.9, 10);
  });
  it('applies discharge loss without another round-trip factor', () => {
    const r = simulateEnergyTrajectory([slice(100, 0, 1)], { ...store, discharge_efficiency: 0.8 });
    expect(r.complete && r.ending_wh).toBe(2435);
    expect(r.complete && r.storage_loss_wh).toBe(25);
  });
  it('does not create night-time solar and conserves across source windows', () => {
    const r = simulateEnergyTrajectory(
      [slice(50, 0, 12), slice(50, 150, 6, 12), slice(50, 0, 6, 18)],
      { ...store, initial_soc: 0.6 },
    );
    expect(r.complete).toBe(true);
    if (!r.complete) return;
    expect(r.generation_bus_wh).toBe(900);
    expect(r.demand_bus_wh).toBe(1200);
    expect(r.ending_wh).toBeCloseTo(1536 - 600 + 540 - 300, 10);
  });
  it.each(['initial_soc', 'minimum_soc', 'usable_fraction', 'discharge_efficiency'] as const)(
    'keeps missing %s unknown',
    (key) => {
      const s = { ...store, [key]: undefined };
      expect(simulateEnergyTrajectory([slice(100, 0, 10)], s).complete).toBe(false);
    },
  );
  it('withholds surplus trajectory without acceptance instead of assuming constant charging', () => {
    expect(
      simulateEnergyTrajectory([slice(0, 100, 2)], {
        ...store,
        initial_soc: 0.5,
        acceptance: undefined,
      }).complete,
    ).toBe(false);
  });
  it('solves a taper boundary within the same source interval', () => {
    const r = simulateEnergyTrajectory([slice(0, 100, 4)], {
      nominal_wh: 1000,
      voltage_v: 10,
      initial_soc: 0.4,
      minimum_soc: 0,
      maximum_soc: 1,
      usable_fraction: 1,
      charge_efficiency: 1,
      discharge_efficiency: 1,
      acceptance: [
        { lower_soc: 0, upper_soc: 0.5, max_current_a: 10 },
        { lower_soc: 0.5, upper_soc: 1, max_current_a: 2 },
      ],
    });
    expect(r.complete && r.ending_wh).toBe(560);
    expect(r.complete && r.curtailed_wh).toBe(240);
  });
  it('honors explicit repeats and inactive consumption rather than all-on/all-off refrigerator assumptions', () => {
    const p = plan();
    validateOperationalPlan(p);
    const r = deriveOperationalNeeds(p);
    expect(r.delivered_energy_wh).toBe(24 * 30 + 24 * 1);
    expect(r.maximum_coincident_w).toBe(30);
  });
  it('refuses overlapping modes and negative demand', () => {
    const p = plan();
    p.loads[0]!.intervals.push({ start_h: 0.5, end_h: 1.5, mode_id: 'on' });
    expect(() => validateOperationalPlan(p)).toThrow('Overlapping');
    expect(() => simulateEnergyTrajectory([slice(-1, 0, 1)], store)).toThrow();
  });
  it('keeps omitted inactive mode unknown', () => {
    const p = plan();
    delete p.loads[0]!.default_mode_id;
    expect(deriveOperationalNeeds(p).complete).toBe(false);
  });
  it('is deterministic and retains a safe finite service envelope for an energy-limited bank', () => {
    const s = [slice(100, 0, 48)];
    const a = simulateEnergyTrajectory(s, store);
    expect(simulateEnergyTrajectory(s, store)).toEqual(a);
    expect(a.complete && a.first_reserve_h).toBe(20.48);
    expect(a.complete && a.unserved_wh).toBe(2752);
  });
});
import { completeSyntheticEnergyFixture } from './fixtures/operational-products.js';
import {
  evaluateInstalledSystem,
  serializeEngineeringPassport,
  parseEngineeringPassport,
} from '../src/engineering-passport.js';
describe('complete synthetic normal Phase4/5/3 operational integration', () => {
  it('calculates an eight-hour BMS/OCPD scenario and retains the source coverage hold', () => {
    const f = completeSyntheticEnergyFixture();
    const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(p.operational_adequacy?.mathematical_completeness).toBe('complete');
    expect(p.result.status).toBe('unresolved');
    expect(
      p.decisions.some((d) => d.code === 'source_derived_protection' && d.status === 'unresolved'),
    ).toBe(true);
    expect(p.operational_adequacy?.ending_wh).toBe(2240);
    capture('complete-eight-hour', f, p);
    expect(p.operational_adequacy?.goals.every((g) => g.model_attainment === 'MET')).toBe(true);
    expect(parseEngineeringPassport(serializeEngineeringPassport(p))).toEqual(p);
  });
  it('retains an energy-limited bank without changing a preferred goal into a safety block', () => {
    const f = completeSyntheticEnergyFixture(48, 100, 100);
    const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(p.operational_adequacy?.mandatory).toBe('unresolved');
    expect(p.result.status).toBe('unresolved');
    expect(p.operational_adequacy?.goals[0]?.attainment).toBe('NOT_MET');
    expect(p.operational_adequacy?.first_reserve_h).toBe(19.2);
    capture('compatible-energy-limited', f, p);
  });
});

describe('operational ownership, alternatives and missing inputs', () => {
  it.each([12, 24, 48])('keeps the same production energy math voltage agnostic at %sV', (v) => {
    const f = completeSyntheticEnergyFixture(8, 20, 100, v);
    const r = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(r.result.status).toBe('unresolved');
    expect(r.operational_adequacy?.ending_wh).toBe(v * 100 - 160);
    capture('voltage-' + v, f, r);
  });
  it('a larger bank improves finite autonomy but cannot fix persistent generation deficit', () => {
    const values = [100, 300].map((ah) => {
      const f = completeSyntheticEnergyFixture(48, 100, ah);
      f.handoff.input.requirements.operational_plan!.goals.push({
        id: 'renewable',
        kind: 'energy_neutral',
        priority: 'preferred',
        start_h: 0,
        end_h: 48,
      });
      return evaluateInstalledSystem(f.handoff.input, f.handoff.catalog).operational_adequacy!;
    });
    expect(values.map((r) => r.goals[0]!.model_attainment)).toEqual(['NOT_MET', 'MET']);
    expect(values.map((r) => r.goals.at(-1)!.attainment)).toEqual(['NOT_MET', 'NOT_MET']);
  });
  it('mandatory no-charge is plan-specific while preferred shortfall retains compatible equipment', () => {
    const f = completeSyntheticEnergyFixture(48, 100, 100);
    f.handoff.input.requirements.operational_plan!.goals[1]!.priority = 'mandatory';
    const r = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(r.operational_adequacy?.mandatory).toBe('unresolved');
    expect(r.result.status).toBe('blocked');
    expect(r.decisions.at(-1)?.status).toBe('blocked');
  });
  it.each(['discharge_efficiency', 'minimum_soc', 'initial_soc'] as const)(
    'does not invent %s for an otherwise compatible complete fixture',
    (key) => {
      const f = completeSyntheticEnergyFixture();
      delete f.handoff.input.requirements.operational_plan!.battery![key];
      const r = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
      expect(r.result.status).toBe('unresolved');
      expect(r.operational_adequacy?.mathematical_completeness).toBe('incomplete');
    },
  );
  it('unknown baseline domain is an owned missing installation input', () => {
    const f = completeSyntheticEnergyFixture();
    delete f.handoff.input.requirements.operational_plan!.device_baselines[0]!.domain_id;
    const r = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(r.operational_adequacy?.mathematical_completeness).toBe('incomplete');
    expect(r.operational_adequacy?.causes.some((c) => c.input === 'baseline_domain')).toBe(true);
  });
  it('keeps a known current overload blocked despite unrelated missing reserve', () => {
    const f = completeSyntheticEnergyFixture(1, 3000);
    delete f.handoff.input.requirements.operational_plan!.battery!.minimum_soc;
    const r = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(r.result.status).toBe('blocked');
    expect(r.operational_adequacy?.mandatory).toBe('blocked');
  });
  it('rejects overlapping and invalid acceptance bands at the mathematical boundary', () => {
    expect(() =>
      simulateEnergyTrajectory([slice(0, 100, 1)], {
        ...store,
        acceptance: [
          { lower_soc: 0, upper_soc: 0.8, max_current_a: 1 },
          { lower_soc: 0.5, upper_soc: 1, max_current_a: 1 },
        ],
      }),
    ).toThrow('acceptance');
  });
  it('does not truncate a startup before its declared duration or invent recovery fraction', () => {
    const p = plan();
    p.loads[0]!.modes[0]!.startup = { power_w: 50, duration_s: 4000, recovery_s: 10 };
    expect(() => validateOperationalPlan(p)).toThrow();
    p.loads[0]!.modes[0]!.startup = { power_w: 50, duration_s: 2, recovery_fraction: 2 };
    expect(() => validateOperationalPlan(p)).toThrow();
  });
  it('includes startup energy and disjoint coincidence in Phase4 needs', () => {
    const p = plan();
    p.loads[0]!.modes[0]!.startup = { power_w: 50, duration_s: 2 };
    const n = deriveOperationalNeeds(p);
    expect(n.maximum_coincident_w).toBe(50);
    expect(n.delivered_energy_wh).toBeCloseTo(744 + (24 * 20 * 2) / 3600, 8);
  });
  it('solves a reserve boundary exactly at a time event without double delivery', () => {
    const r = simulateEnergyTrajectory([slice(100, 0, 20.48), slice(100, 100, 1, 20.48)], store);
    expect(r.complete && r.first_reserve_h).toBe(20.48);
    expect(r.complete && r.unserved_wh).toBe(0);
    expect(r.complete && r.delivered_wh).toBe(2148);
  });
  it.each(['vehicle', 'shore', 'generator'] as const)(
    'runs a real Phase4/5/binding/3 %s source window and keeps no-charge independent',
    (kind) => {
      const f = completeSyntheticEnergyFixture(24, 100, 100, 24, {
        kind,
        start_h: 8,
        end_h: 16,
        input_w: 500,
      });
      const r = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog),
        a = r.operational_adequacy!;
      if (a.mathematical_completeness !== 'complete') console.log('CHARGE_MISSING', a.causes);
      expect(a.mathematical_completeness).toBe('complete');
      capture(kind + '-charging-window', f, r);
      expect(a.generation_bus_wh).toBe(3200);
      expect(a.mandatory).toBe('unresolved');
      expect(a.goals[0]!.model_attainment).toBe('MET');
      expect(a.goals[1]!.model_attainment).toBe('NOT_MET');
      expect(a.dispatched_checks.length).toBeGreaterThan(0);
      expect(a.trajectory.reduce((s, t) => s + Math.abs(t.conservation_error_wh), 0)).toBeLessThan(
        1e-8,
      );
    },
  );
});

it('evaluates a coordinated plan as a normal bound-system alternative rather than promising a formula-only remedy', async () => {
  const { evaluateInstalledOperationalAlternatives } =
    await import('../src/engineering-passport.js');
  const f = completeSyntheticEnergyFixture(48, 100, 100),
    original = f.handoff.input.requirements.operational_plan!;
  const limited = structuredClone(original);
  limited.id = 'reduced-duty';
  limited.loads[0]!.modes.push({ id: 'off', power_w: 0 });
  limited.loads[0]!.intervals = [{ start_h: 0, end_h: 8, mode_id: 'run' }];
  limited.loads[0]!.repeat_hours = 24;
  limited.loads[0]!.default_mode_id = 'off';
  const results = evaluateInstalledOperationalAlternatives(f.handoff.input, f.handoff.catalog, [
    original,
    limited,
  ]);
  expect(results.map((r) => r.result.status)).toEqual(['unresolved', 'unresolved']);
  expect(results.map((r) => r.operational_adequacy!.goals[0]!.model_attainment)).toEqual([
    'NOT_MET',
    'MET',
  ]);
  capture('evaluated-scheduling-alternatives', f, results);
});

import { syntheticFunctionalProduct } from './fixtures/operational-products.js';
import { evaluateFunctionalEngineering } from '../src/functional-engineering-evaluation.js';
import { syntheticProfile } from './fixtures/engineering-envelope.js';
describe('source-owned shared AC occupancy and idle budgets', () => {
  it.each([
    ['YES', 2],
    ['NO', 1],
    ['UNKNOWN', undefined],
  ] as const)(
    'shared AC budget returns %s at %sA without duplicating one device',
    (truth, limit) => {
      const r = syntheticFunctionalProduct('multifunction', [
          {
            quantity: 'transfer_current',
            value: 30,
            unit: 'A',
            basis: 'continuous',
            domain: 'ac',
            direction: 'output',
          },
        ]),
        id = r.id;
      const evidence = syntheticProfile(id).evidence.map((e) => ({
        ...e,
        model: r.model,
        manufacturer_revision: null,
      }));
      r.engineering_profile!.evidence = evidence;
      r.engineering_profile!.shared_capacity = [
        {
          id: 'input',
          mode: 'bypass',
          path_ids: ['function.inverter_charger.charge', 'function.inverter_charger.transfer'],
          unit: 'A',
          limit: limit ?? 2,
          evidence_ids: [evidence[0]!.id],
          accounting: 'boundary_demand_includes_losses',
        },
      ];
      if (limit !== undefined)
        r.engineering_profile!.shared_capacity_inventory = [
          { mode: 'bypass', group_ids: ['input'], evidence_ids: [evidence[0]!.id] },
        ];
      const uses = [
        {
          id: 'charge',
          instance_id: 'hub',
          function_id: 'function.inverter_charger',
          power_path_id: 'function.inverter_charger.charge',
          mode: 'charging',
          input_voltage_v: 120,
          output_voltage_v: 24,
          output_power_w: 100,
          input_power_factor: 1,
          efficiency_assumption: { fraction: 0.8, rationale: 'Synthetic own loaded path' },
          bypass_load_a: 0.625,
          charger_input_a: 0,
          profile_ac_mode: 'bypass',
          conditions: [],
        },
        {
          id: 'pass',
          instance_id: 'hub',
          function_id: 'function.inverter_charger',
          power_path_id: 'function.inverter_charger.transfer',
          mode: 'bypass',
          input_voltage_v: 120,
          output_voltage_v: 120,
          output_power_w: 60,
          input_power_factor: 1,
          power_factor: 1,
          efficiency_assumption: { fraction: 0.8, rationale: 'Synthetic own loaded path' },
          bypass_load_a: 0,
          charger_input_a: 100 / 0.8 / 120,
          profile_ac_mode: 'bypass',
          conditions: [],
        },
      ];
      const result = evaluateFunctionalEngineering(
        {
          version: 'functional-engineering.v2',
          operating_point: 'electrical-operating-point.v1',
          uses,
        },
        [{ id: 'hub', component_id: id }],
        [r],
      );
      expect(result.checks.find((c) => c.id === 'charge.shared_occupancy')?.truth).toBe(truth);
      capture('shared-ac-' + truth.toLowerCase(), { record: r, uses }, result);
    },
  );
  it.each([
    ['operating', 2, 'YES'],
    ['operating', 0, 'NO'],
    ['typical', 2, 'UNKNOWN'],
  ] as const)('idle basis %s with %sW budget gives %s', (basis, budget, truth) => {
    const r = syntheticFunctionalProduct('converter', [
      { quantity: 'self_consumption', value: 100, unit: 'mA', basis },
    ]);
    const result = evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        operating_point: 'electrical-operating-point.v1',
        uses: [
          {
            id: 'idle',
            instance_id: 'c',
            function_id: 'function.dc_converter',
            input_voltage_v: 12,
            output_voltage_v: 12,
            output_power_w: 0,
            baseline_input_power_w: budget,
            conditions: [],
          },
        ],
      },
      [{ id: 'c', component_id: r.id }],
      [r],
    );
    expect(result.checks.find((c) => c.id === 'idle.idle_input_budget')?.truth).toBe(truth);
  });
});

describe('fitted circuit witness stays tied to actual current route', () => {
  it('does not let absent protection evidence pass a conductive edge', () => {
    const f = completeSyntheticEnergyFixture();
    delete f.handoff.input.requirements.functional_engineering!.uses[0]!.circuit_protection;
    const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(p.operational_adequacy!.slices[0]!.trace).toBeDefined();
    expect(p.result.status).toBe('unresolved');
  });
  it('blocks known conductor overload even when the battery itself can carry the load', () => {
    const f = completeSyntheticEnergyFixture(1, 100);
    f.handoff.input.requirements.functional_engineering!.uses[0]!.circuit_protection!.conductor_ampacity_a = 1;
    const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(p.result.status).toBe('blocked');
    capture('conductor-overload', f, p);
  });
  it('does not treat a second unaccounted branch as complete protection-current coverage', () => {
    const f = completeSyntheticEnergyFixture();
    const q = structuredClone(
      f.handoff.input.requirements.supplies.find((s) => s.id === 'storage.charge')!,
    );
    q.id = 'unaccounted-storage-route';
    q.edge_ids = ['e1'];
    f.handoff.input.architecture.power_topology.edges.push({
      id: 'e1',
      kind: 'wire',
      from: 'house',
      to: 'storage.dc',
    });
    f.handoff.input.requirements.supplies.push(q);
    const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(p.result.status).toBe('unresolved');
  });
});

it('does not inherit a stale high operating-point current when scheduled load power is absent', () => {
  const f = completeSyntheticEnergyFixture(1, 20);
  f.handoff.input.requirements.functional_engineering!.uses[0]!.current_a = 125;
  delete f.handoff.input.requirements.operational_plan!.loads[0]!.modes[0]!.power_w;
  const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
  capture('unknown-load-with-stale-template', f, p);
  expect(p.result.status).toBe('unresolved');
  expect(p.operational_adequacy?.mathematical_completeness).toBe('incomplete');
});

it('solves a replenishment goal through a scheduled qualified charging chain and actual taper/curtailment checks', () => {
  const f = completeSyntheticEnergyFixture(24, 50, 100, 24, {
    kind: 'vehicle',
    start_h: 8,
    end_h: 16,
    input_w: 500,
    initial_soc: 0.5,
  });
  f.handoff.input.requirements.operational_plan!.goals.push({
    id: 'recharge',
    kind: 'recharge',
    priority: 'preferred',
    start_h: 8,
    end_h: 16,
    target_soc: 1,
  });
  const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
  expect(p.operational_adequacy?.goals.at(-1)?.model_attainment).toBe('MET');
  expect(p.result.status).toBe('unresolved');
  capture('recharge-and-night-service', f, p);
});

it('bounds repetition work and permits an explicitly empty unavailable source profile', () => {
  const p = plan();
  p.sources = [
    {
      source_id: 'empty',
      kind: 'solar',
      outside_windows: 'unavailable',
      intervals: [],
      repeat_hours: 1e-12,
    },
  ];
  expect(() => deriveOperationalNeeds(p)).not.toThrow();
  p.loads[0]!.repeat_hours = 1e-12;
  p.loads[0]!.intervals = [{ start_h: 0, end_h: 5e-13, mode_id: 'on' }];
  expect(() => deriveOperationalNeeds(p)).toThrow('budget');
});

it('owns its result conditions rather than retaining a mutable caller schedule reference', () => {
  const f = completeSyntheticEnergyFixture();
  const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
  f.handoff.input.requirements.operational_plan!.assumption_ids.push('later-caller-edit');
  expect(p.operational_adequacy?.conditions).toEqual(['hypothetical']);
  expect(p.input.requirements.operational_plan!.assumption_ids).toEqual(['hypothetical']);
});

it('clips modeled source availability through actual upstream and regulated output budgets, then checks the dispatched phases', () => {
  const f = completeSyntheticEnergyFixture(24, 100, 100, 24, {
    kind: 'vehicle',
    start_h: 8,
    end_h: 16,
    input_w: 10000,
  });
  const p = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog),
    a = p.operational_adequacy!;
  expect(p.result.status).toBe('unresolved');
  expect(a.generation_bus_wh).toBe(480 * 8);
  expect(
    a.source_metrics.some(
      (s) => s.resource_input_w === 10000 && s.available_input_w === 1000 && s.clipped,
    ),
  ).toBe(true);
  capture('source-and-controller-clipping', f, p);
});

it('derives Phase4 demands from the operational modes without requiring a duplicate caller sizing number', async () => {
  const { generateArchitectures } = await import('../src/architecture-generation.js');
  const f = completeSyntheticEnergyFixture();
  const req = structuredClone(f.requirements);
  Reflect.deleteProperty(req.requirements.loads[0]!, 'required_power_w');
  const g = generateArchitectures(req);
  expect(g.operational_needs?.delivered_energy_wh).toBe(160);
  expect(g.operational_needs?.maximum_coincident_w).toBe(20);
});
