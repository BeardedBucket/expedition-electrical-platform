import { describe, it, expect } from 'vitest';
import {
  evaluateChargingBus,
  type ChargingControlPlan,
  type ChargingBusPoint,
} from '../src/charging-control.js';
import {
  completeSyntheticEnergyFixture,
  syntheticFunctionalProduct,
} from './fixtures/operational-products.js';
import { evaluateFunctionalEngineering } from '../src/functional-engineering-evaluation.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { validateOperationalPlan } from '../src/operational-plan.js';
import { evaluateBatteryChargeAcceptance } from '../src/battery-charge-acceptance.js';
import { evaluateChargingSourceScenario } from '../src/charging-sources.js';
import { evaluateLoadDemandScenario } from '../src/load-demand.js';
import { evaluateOperatingPowerBalance } from '../src/operating-power-balance.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

const control = (): ChargingControlPlan => ({
  version: 'shared-charging-control.v1',
  bank_id: 'storage',
  assumption_id: 'hypothetical',
  coordination: 'battery_current_feedback',
  load_step_response: 'confirmed',
  bms_response: 'confirmed',
  sources: [
    {
      source_id: 'aux',
      voltage_target_v: 28.8,
      stage: 'bulk',
      reverse_current_blocking: 'confirmed',
    },
  ],
  intervals: [],
});
const point = (): ChargingBusPoint => ({
  bus_voltage_v: 24,
  source_available_w: 1680,
  source_dispatched_w: 1680,
  load_bus_w: 720,
  battery_current_limit_a: 40,
  charge_enabled: true,
  control: control(),
  active_source_ids: ['aux'],
});
describe('actual shared-bus current, not charger nameplate', () => {
  it('an empty source inventory cannot waive charger control proof', () =>
    expect(
      evaluateChargingBus({ ...point(), active_source_ids: [], control: undefined }).status,
    ).toBe('unresolved'));
  it('the existing scalar acceptance API distinguishes capacity, safe branch current and actual overload', () => {
    const input = {
      battery: {
        nominalVoltageV: 24,
        nominalCapacityAh: 100,
        allowedSeriesCount: { min: 1, max: 1 },
        allowedParallelCount: { min: 1, max: 1 },
        chargeCurrent: { maximumContinuousA: 40 },
      },
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario: evaluateChargingSourceScenario({
        batteryVoltageV: 24,
        sources: [
          {
            id: 'aux',
            active: true,
            sourceType: 'other',
            availability: 'available',
            installedCurrentA: 70,
            availableCurrentA: 70,
            voltageV: 24,
            powerBasis: 'battery-output',
          },
        ],
      }),
    } as const;
    expect(evaluateBatteryChargeAcceptance(input).severity).toBe('CONDITIONAL');
    const acceptance = evaluateBatteryChargeAcceptance({ ...input, operatingPoint: point() });
    expect(acceptance).toMatchObject({
      severity: 'PASS',
      currentBalance: { battery_charge_a: 40 },
    });
    const demand = (powerW: number) =>
      evaluateLoadDemandScenario({
        batteryVoltageV: 24,
        loads: [{ id: 'shared-load', supplyType: 'dc', powerW }],
      });
    expect(
      evaluateOperatingPowerBalance({ demandScenario: demand(720), chargeAcceptance: acceptance }),
    ).toMatchObject({ acceptedChargingPowerW: 960, netBatteryPowerW: 960, netBatteryCurrentA: 40 });
    expect(
      evaluateOperatingPowerBalance({ demandScenario: demand(600), chargeAcceptance: acceptance }),
    ).toMatchObject({ severity: 'CONDITIONAL', netBatteryPowerW: undefined });
    expect(
      evaluateBatteryChargeAcceptance({ ...input, operatingPoint: { ...point(), load_bus_w: 0 } })
        .severity,
    ).toBe('FAIL');
  });
  it('70A sources = 30A loads + 40A battery', () =>
    expect(evaluateChargingBus(point())).toMatchObject({
      status: 'satisfied',
      source_output_a: 70,
      load_a: 30,
      battery_charge_a: 40,
    }));
  it('removing the load while leaving 70A actual output blocks the 40A branch', () =>
    expect(evaluateChargingBus({ ...point(), load_bus_w: 0 }).status).toBe('blocked'));
  it('feedback can reduce delivery to 40A after load removal', () =>
    expect(
      evaluateChargingBus({ ...point(), load_bus_w: 0, source_dispatched_w: 960 }),
    ).toMatchObject({ status: 'satisfied', battery_charge_a: 40, curtailed_a: 30 }));
  it('mathematical curtailment alone is not installed control', () =>
    expect(
      evaluateChargingBus({ ...point(), control: undefined, source_dispatched_w: 960 }).status,
    ).toBe('unresolved'));
  it('known fixed-output cannot implement requested curtailment', () => {
    const p = point();
    p.control!.coordination = 'fixed_output';
    p.source_dispatched_w = 960;
    expect(evaluateChargingBus(p).status).toBe('blocked');
  });
  it('withholds a load-step response rather than inventing cooperation', () => {
    const p = point();
    p.control!.load_step_response = 'unresolved';
    expect(evaluateChargingBus(p).status).toBe('unresolved');
  });
  it('BMS charge-disable permits supplying loads with zero battery current', () =>
    expect(
      evaluateChargingBus({ ...point(), source_dispatched_w: 720, charge_enabled: false }),
    ).toMatchObject({ status: 'satisfied', battery_charge_a: 0 }));
  it('BMS disable forbids positive battery current', () =>
    expect(evaluateChargingBus({ ...point(), charge_enabled: false }).status).toBe('blocked'));
  it('requires the BMS-disable response despite a mathematically zero branch', () => {
    const p = point();
    p.control!.bms_response = 'absent';
    p.charge_enabled = false;
    p.source_dispatched_w = 720;
    expect(evaluateChargingBus(p).status).toBe('blocked');
  });
  it('source shortage cannot supply a fictional operating point', () =>
    expect(evaluateChargingBus({ ...point(), source_available_w: 600 }).status).toBe('blocked'));
  it('lower-voltage regulator cannot be credited into a higher bus', () => {
    const p = point();
    p.control!.sources[0]!.voltage_target_v = 23;
    expect(evaluateChargingBus(p).status).toBe('blocked');
  });
  it('different target/stage chargers require coordinated feedback', () => {
    const p = point();
    p.control!.sources.push({
      source_id: 'other',
      voltage_target_v: 27,
      stage: 'float',
      reverse_current_blocking: 'confirmed',
    });
    p.active_source_ids = ['aux', 'other'];
    expect(evaluateChargingBus(p).status).toBe('satisfied');
    p.control!.coordination = 'independent_voltage';
    expect(evaluateChargingBus(p).status).toBe('unresolved');
  });
  it('same-target absorption supports independent CV only with blocking and response premises', () => {
    const p = point();
    p.control!.coordination = 'independent_voltage';
    p.control!.sources[0]!.stage = 'absorption';
    p.control!.sources[0]!.voltage_target_v = 24;
    expect(evaluateChargingBus(p).status).toBe('satisfied');
    p.control!.sources[0]!.reverse_current_blocking = 'unresolved';
    expect(evaluateChargingBus(p).status).toBe('unresolved');
  });
});
describe('same production Phase4/5/3 time-resolved control', () => {
  function fixture(disable = false, conditionalCharge = false) {
    const f = completeSyntheticEnergyFixture(
      2,
      60,
      100,
      24,
      {
        kind: 'vehicle',
        start_h: 0,
        end_h: 2,
        input_w: 400,
        initial_soc: 0.5,
      },
      undefined,
      undefined,
      conditionalCharge,
    );
    const p = f.handoff.input.requirements.operational_plan!;
    p.version = 'operational-plan.v2';
    p.charging_control = control();
    p.charging_control.intervals = [
      { start_h: 0, end_h: 1, battery_current_limit_a: 10, charge_enabled: true },
      { start_h: 1, end_h: 2, battery_current_limit_a: 2, charge_enabled: !disable },
    ];
    return f;
  }
  it('dispatches decreasing acceptance through the real installed evaluation', () => {
    const f = fixture();
    const r = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog).operational_adequacy!;
    captureEngineeringProof('charging-taper-phase453', { fixture: f, result: r });
    expect(r.mathematical_completeness).toBe('complete');
    expect(r.mandatory).toBe('unresolved');
    const buses = r.dispatched_checks.map(
      (c) => (c.trace as { charging_bus: ReturnType<typeof evaluateChargingBus> }).charging_bus,
    );
    expect(buses.length).toBeGreaterThanOrEqual(2);
    expect(buses[0]?.battery_charge_a).toBeCloseTo(10);
    expect(buses.at(-1)?.battery_charge_a).toBeCloseTo(2);
  });
  it('continues serving loads with charge disabled instead of deleting the source', () => {
    const f = fixture(true);
    const r = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog).operational_adequacy!;
    captureEngineeringProof('charging-disabled-phase453', { fixture: f, result: r });
    expect(r.mandatory).toBe('unresolved');
    const b = (
      r.dispatched_checks.at(-1)!.trace as { charging_bus: ReturnType<typeof evaluateChargingBus> }
    ).charging_bus;
    expect(b.battery_charge_a).toBe(0);
    expect(b.source_output_a).toBeGreaterThan(0);
  });
  it('holds unproven dynamic response in the production result', () => {
    const f = fixture();
    f.handoff.input.requirements.operational_plan!.charging_control!.load_step_response =
      'unresolved';
    expect(
      evaluateInstalledSystem(f.handoff.input, f.handoff.catalog).operational_adequacy!.mandatory,
    ).toBe('unresolved');
  });
  it('uses the conditional charge consumer in a routed Phase 4/5/3 dispatch without altering protection', () => {
    const f = fixture(false, true);
    const bank = f.handoff.input.requirements.battery_banks[0]!;
    const component = f.handoff.catalog.find(
      (c) => c.conditional_engineering?.kind === 'battery_bank',
    )!;
    const previous = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    bank.fitted_basis = {
      instance_id: bank.instance_id,
      assumption_id: 'hypothetical',
      members: [
        {
          unit_id: 'fixture-unit',
          component_id: component.id,
          publication_applicability: 'confirmed',
        },
      ],
      charge: { version: 'conditional-battery-charge.v1', operating_envelope: 'established' },
    };
    const result = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    const report = result.operational_adequacy!;
    type Trace = {
      conditional_battery_charge_acceptance?: {
        canonicalAuthority: string;
        guidanceCompatibleChargeA?: number;
        hardAcceptanceResolved: boolean;
        currentBalance?: { battery_charge_a?: number };
      };
      decisions: Array<{ code: string; id: string }>;
    };
    const traces = report.dispatched_checks.map((entry) => entry.trace as Trace);
    const accepts = traces.flatMap((trace) => trace.conditional_battery_charge_acceptance ?? []);
    expect(accepts.length).toBeGreaterThan(0);
    expect(accepts[0]).toMatchObject({
      canonicalAuthority: 'current_content',
      hardAcceptanceResolved: false,
    });
    expect(accepts[0]!.guidanceCompatibleChargeA).toBeCloseTo(10);
    const protect = (entries: typeof report.dispatched_checks) =>
      entries.map((x) =>
        (x.trace as Trace).decisions.filter((d) => d.code === 'source_derived_protection'),
      );
    const protection = protect(report.dispatched_checks);
    expect(protection.flat().length).toBeGreaterThan(0);
    expect(protection).toEqual(protect(previous.operational_adequacy!.dispatched_checks));
    captureEngineeringProof('conditional-battery-charge-phase453', {
      phase4: f.generation.result_digest,
      phase5: f.selection.result_digest,
      accepts,
      protection,
    });
  });
  it('preserves v1 replay and rejects unversioned new controls', () => {
    const f = fixture();
    f.handoff.input.requirements.operational_plan!.version = 'operational-plan.v1';
    expect(() => validateOperationalPlan(f.handoff.input.requirements.operational_plan!)).toThrow();
  });
});
describe('AC acceptance programming is separate from the selected operating window', () => {
  const evaluate = (input: number, window: { min: number; max: number } | undefined) => {
    const r = syntheticFunctionalProduct('multifunction', [
      {
        quantity: 'ac_input_acceptance_programming_range',
        value: { min: 60, max: 140 },
        unit: 'V',
        domain: 'ac',
      },
    ]);
    return evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        uses: [
          {
            id: 'ac',
            instance_id: 'inverter',
            function_id: 'function.inverter_charger',
            mode: 'charging',
            input_voltage_v: input,
            ...(window ? { ac_acceptance_window_v: window } : {}),
            conditions: [],
          },
        ],
      },
      [{ id: 'inverter', component_id: r.id }],
      [r],
    );
  };
  it('requires an explicit selected window despite the published programming span', () =>
    expect(evaluate(120, undefined).checks.find((c) => c.id === 'ac.input_voltage')?.truth).toBe(
      'UNKNOWN',
    ));
  it('checks the selected window against the programming span independently of actual voltage', () => {
    expect(
      evaluate(120, { min: 90, max: 130 }).checks.find(
        (c) => c.id === 'ac.ac_acceptance_configuration',
      )?.truth,
    ).toBe('YES');
    expect(
      evaluate(120, { min: 50, max: 150 }).checks.find(
        (c) => c.id === 'ac.ac_acceptance_configuration',
      )?.truth,
    ).toBe('NO');
  });
  it('does not accept the entire span as an operating window', () =>
    expect(
      evaluate(80, { min: 90, max: 130 }).checks.find((c) => c.id === 'ac.input_voltage')?.truth,
    ).toBe('NO'));
});
