import { describe, expect, it } from 'vitest';
import { generateArchitectures } from '../src/architecture-generation.js';
import { evaluateChargingBus, type ChargingControlPlan } from '../src/charging-control.js';
import {
  evaluateInstalledSystem,
  parseEngineeringPassport,
  serializeEngineeringPassport,
} from '../src/engineering-passport.js';
import { bindProductSelection, evaluateProductSelection } from '../src/product-selection.js';
import {
  evaluateRecommendation,
  parseRecommendation,
  serializeRecommendation,
  type SelectionOptionSource,
} from '../src/recommendation.js';
import {
  addFixtureTerminals,
  fittedDcProtection,
  fittedProtectionAssumption,
  fixtureTerminalEquipment,
} from './fixtures/fitted-protection.js';
import { completeSyntheticEnergyFixture } from './fixtures/operational-products.js';
import { recommendationRequest } from './fixtures/recommendation.js';
import { batteryProduct, converterProduct } from './fixtures/selection.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

function directionalSource(): SelectionOptionSource {
  const battery = batteryProduct();
  const converter = converterProduct();
  const generation = generateArchitectures({
    schema_version: '2.0.0',
    assumptions: [fittedProtectionAssumption],
    requirements: {
      id: 'fixture.e1.directional',
      fixed_house_voltage_v: 24,
      storage: { required: true },
      loads: [{ id: 'load', domain: { kind: 'dc', nominal_voltage_v: 12 }, required_power_w: 60 }],
      charging_sources: [],
    },
  });
  const candidate = generation.candidates[0]!;
  const catalog = [
    addFixtureTerminals(
      {
        ...battery,
        electrical: { nominal_voltage_v: 24 },
        battery: { ...battery.battery!, nominal_energy_wh: 2400 },
        ports: [{ ...battery.ports![0]!, voltage_v: 24, current_a: 10 }],
      },
      ['battery'],
    ),
    addFixtureTerminals(
      {
        ...converter,
        efficiency_fraction: 0.8,
        ports: converter.ports!.map((port) => ({ ...port, current_a: 10 })),
      },
      ['out'],
    ),
  ].map(verifySyntheticRecord);
  const selection = evaluateProductSelection({
    schema_version: '1.0.0',
    generation,
    candidate_id: candidate.id,
    corpus: catalog,
    fixed_existing: [],
    assemblies: [],
  });
  const bindings = candidate.topology.bindings.map((binding) => ({
    endpoint: binding.id,
    instance: binding.role_id,
    domain: binding.domain_id,
    port: binding.role_id === 'storage' ? 'battery' : binding.domain_id === 'house' ? 'in' : 'out',
  }));
  const load = candidate.demand_endpoints[0]!;
  const endpoints = [
    ...candidate.topology.domains.map((domain) => ({ endpoint: domain.id, domain: domain.id })),
    { endpoint: load.id, domain: load.domain_id },
  ].map((end) => ({ ...end, logical: true, port: 'post', instance: 'terminal.' + end.endpoint }));
  const records = candidate.topology.domains.map((domain) =>
    verifySyntheticRecord({
      ...fixtureTerminalEquipment(domain.nominal_voltage_v!),
      id: 'fixture.e1.terminal.' + domain.id,
    }),
  );
  const wires = candidate.topology.edges.filter((edge) => edge.kind === 'wire');
  const all = [...bindings, ...endpoints];
  const source = (domain: string, port: string, voltage: number) => ({
    endpoint: bindings.find((binding) => binding.domain === domain && binding.port === port)!
      .endpoint,
    wires: wires
      .filter((wire) => all.find((end) => end.endpoint === wire.from)?.domain === domain)
      .map((wire) => wire.id),
    voltage,
  });
  const fitted = fittedDcProtection(wires, all, [
    source('house', 'battery', 24),
    source(load.domain_id, 'out', 12),
  ]);
  return {
    selection,
    handoff: {
      evaluation_hours: 2,
      project_demand_schedules: [
        { demand_id: load.id, schedule: [{ state: 'active', duration_hours: 2 }] },
      ],
      fitted_wiring: {
        ...fitted,
        component_records: records,
        component_instances: endpoints.map((end) => ({
          id: end.instance,
          component_id: 'fixture.e1.terminal.' + end.domain,
          status: 'selected',
        })),
      },
    },
  };
}

function shoreSource(loadA: number, batteryA: number, dispatchedA: number): SelectionOptionSource {
  const fixture = completeSyntheticEnergyFixture(2, 60, 100, 12, {
    kind: 'shore',
    start_h: 0,
    end_h: 2,
    input_w: 400,
  });
  const req = fixture.requirements.requirements;
  const { operational_plan: _plan, ...pointRequirements } = req;
  // This is a new instantaneous operating case. The fixture's separate time
  // series and modified wiring are intentionally outside this handoff.
  const generation = generateArchitectures({
    ...fixture.requirements,
    requirements: {
      ...pointRequirements,
      loads: loadA === 0 ? [] : [{ ...req.loads[0]!, required_power_w: 12 * loadA }],
      charging_sources: [
        { ...req.charging_sources[0]!, required_output_power_w: 12 * dispatchedA },
      ],
      operating_point: {
        ...req.operating_point,
        coincident_load_ids: loadA === 0 ? [] : ['load'],
      },
    },
  });
  const upstream = fixture.selection.input.functional_engineering!;
  const functional = {
    ...upstream.context,
    uses: upstream.context.uses.map((use) =>
      use.id === 'battery-use'
        ? { ...use, mode: 'charge', direction: 'reverse' as const, current_a: batteryA }
        : {
            ...use,
            current_a: dispatchedA,
            output_power_w: 12 * dispatchedA,
            charger_input_a: (12 * dispatchedA) / (0.8 * 120),
          },
    ),
  };
  const selection = evaluateProductSelection({
    ...fixture.selection.input,
    generation,
    candidate_id: generation.candidates[0]!.id,
    functional_engineering: { ...upstream, context: functional },
  });
  return { selection, handoff: { functional_engineering: functional } };
}

describe('E1 fitted reference subproofs', () => {
  it('carries separate 24 V and 12 V protection scopes and a 60 W forward point through recommendation', () => {
    const source = directionalSource();
    const request = recommendationRequest([source]);
    const result = evaluateRecommendation(request);
    const { passport } = result.options[0]!;
    expect(
      passport.calculations.find((c) => c.id.startsWith('conversion:supply.'))?.output,
    ).toMatchObject({ inputPowerW: 75, currentA: 3.125 });
    const zones = passport.decisions.filter((d) => d.code === 'source_derived_protection');
    expect(zones).toHaveLength(2);
    expect(zones.map((zone) => zone.status)).toEqual(['satisfied', 'satisfied']);
    expect(passport.result.installation_safety).toBe('not_evaluated');
    expect(parseEngineeringPassport(serializeEngineeringPassport(passport))).toEqual(passport);
    expect(parseRecommendation(serializeRecommendation(result))).toEqual(result);

    const input = passport.input;
    const topology = input.architecture.power_topology;
    const incomplete = evaluateInstalledSystem(
      {
        ...input,
        architecture: {
          ...input.architecture,
          power_topology: {
            ...topology,
            source_protection: { ...topology.source_protection!, inventory: 'partial' },
          },
        },
      },
      passport.component_bindings.map((p) => p.record),
    );
    expect(incomplete.decisions.filter((d) => d.code === 'source_derived_protection')).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 'unresolved' })]),
    );
  });

  it.each([
    { load: 5, battery: 10, dispatched: 15, status: 'satisfied' },
    { load: 0, battery: 10, dispatched: 10, status: 'satisfied' },
    { load: 0, battery: 10, dispatched: 15, status: 'blocked' },
  ])('evaluates a $load A coincident load and $dispatched A shore delivery', (point) => {
    const source = shoreSource(point.load, point.battery, point.dispatched);
    const choices = source.selection.roles.map((role) => {
      const product = role.candidates.find((candidate) =>
        candidate.bindings.some((binding) => binding.status !== 'BLOCKED'),
      )!;
      const binding = product.bindings.find((candidate) => candidate.status !== 'BLOCKED')!;
      return { role_id: role.role.id, component_id: product.component_id!, binding_id: binding.id };
    });
    const { input, catalog } = bindProductSelection(source.selection, choices, source.handoff);
    const passport = evaluateInstalledSystem(input, catalog);
    expect(passport.decisions.find((d) => d.id === 'operating-bank-balance:storage')).toMatchObject(
      {
        status: point.status,
        inputs: {
          net_required_w: 12 * (point.load - point.dispatched),
          declared_battery_w: -12 * point.battery,
        },
      },
    );
  });

  it('allocates 70 A only when the 30 A DC demand and 40 A charge acceptance coexist', () => {
    const control: ChargingControlPlan = {
      version: 'shared-charging-control.v1',
      bank_id: 'synthetic.bank',
      assumption_id: 'synthetic.feedback',
      coordination: 'battery_current_feedback',
      load_step_response: 'confirmed',
      bms_response: 'confirmed',
      sources: [
        {
          source_id: 'shore',
          voltage_target_v: 12,
          stage: 'bulk',
          reverse_current_blocking: 'confirmed',
        },
      ],
      intervals: [],
    };
    const point = {
      bus_voltage_v: 12,
      source_available_w: 840,
      source_dispatched_w: 840,
      load_bus_w: 360,
      battery_current_limit_a: 40,
      charge_enabled: true,
      control,
      active_source_ids: ['shore'],
    };
    expect(evaluateChargingBus(point)).toMatchObject({
      status: 'satisfied',
      source_output_a: 70,
      load_a: 30,
      battery_charge_a: 40,
    });
    expect(evaluateChargingBus({ ...point, load_bus_w: 0 })).toMatchObject({ status: 'blocked' });
    expect(
      evaluateChargingBus({ ...point, load_bus_w: 0, source_dispatched_w: 480 }),
    ).toMatchObject({ status: 'satisfied', source_output_a: 40, battery_charge_a: 40 });
    expect(evaluateChargingBus({ ...point, battery_current_limit_a: 20 })).toMatchObject({
      status: 'blocked',
    });
    expect(evaluateChargingBus({ ...point, battery_current_limit_a: undefined })).toMatchObject({
      status: 'unresolved',
    });
  });
});
