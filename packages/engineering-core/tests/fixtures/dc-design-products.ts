import type { ComponentLibraryRecord, ComponentLogicalPort } from '../../src/component-library.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import type { TerminalRating } from '../../src/installed-circuit.js';
import { completeSyntheticEnergyFixture } from './operational-products.js';
import { verifySyntheticRecord } from './verification.js';

const ref = {
  id: 'fictional.specification',
  title: 'Fictional Aster Circuit Works engineering control',
  content_hash: 'sha256:' + 'a'.repeat(64),
  fact_ids: ['fictional.terminals'],
};
const range = (min: number, max: number) => ({ min, max });
const terminal: TerminalRating = {
  source_ref_ids: [ref.id],
  ambient_c: range(0, 40),
  materials: ['copper'],
  area_mm2: range(1, 10),
  insulation_types: ['fictional jacket'],
  torque_nm: range(1, 2),
  rating_temperature_c: 75,
  maximum_temperature_c: 90,
  mating_family: 'fictional compression terminal',
  working_voltage_v: 60,
  domain: 'dc',
  continuous_a: 40,
  withstand_a2s: 100,
};
const port = (
  id: string,
  voltage_v: number,
  direction: ComponentLogicalPort['direction'],
  continuous_a: number,
): ComponentLogicalPort => ({
  id,
  domain: 'dc',
  voltage_v,
  direction,
  current_a: continuous_a,
  circuit_operating_envelopes: [
    ...(direction === 'input'
      ? []
      : [
          {
            id: 'supply',
            use: 'source' as const,
            source_ref_ids: [ref.id],
            voltage_v: range(voltage_v - 1, voltage_v + 1),
            continuous_a,
          },
        ]),
    ...(direction === 'output'
      ? []
      : [
          {
            id: 'acceptance',
            use: 'load' as const,
            source_ref_ids: [ref.id],
            voltage_v: range(voltage_v - 1, voltage_v + 1),
            maximum_acceptance_a: continuous_a,
          },
        ]),
  ],
});
const base = (name: string): ComponentLibraryRecord => ({
  id: 'fixture.aster.' + name,
  manufacturer: 'Fictional Aster Circuit Works',
  model: name,
  category: 'fictional electrical control',
  source_type: 'synthetic',
  verification_status: 'verified',
});
const withTerminals = (
  record: ComponentLibraryRecord,
  ports: ComponentLogicalPort[],
  integral: readonly string[] = [],
  specification: {
    positions?: number;
    rail_a?: number;
    relationships?: boolean;
    terminal_a?: number;
  } = {},
) => {
  const poles =
    record.product_role === 'breaker'
      ? (['positive'] as const)
      : (['positive', 'negative'] as const);
  const positions =
    record.product_role === 'breaker'
      ? 1
      : (specification.positions ?? (record.product_role === 'distribution_panel' ? 4 : 1));
  const pins = (portId: string, pole: 'positive' | 'negative') =>
    Array.from({ length: positions }, (_, i) => portId + '.' + pole + (i ? '.' + i : ''));
  const rails =
    specification.relationships === false
      ? []
      : ports.flatMap((port) =>
          poles.flatMap((pole) =>
            positions < 2
              ? []
              : [
                  {
                    id: port.id + '.' + pole + '.rail',
                    participants: pins(port.id, pole).map((id) => ({
                      kind: 'connection_point' as const,
                      id,
                    })),
                    constraints: [
                      {
                        id: 'carry',
                        kind: 'continuous_rating' as const,
                        quantity: 'current' as const,
                        unit: 'A' as const,
                        domain: 'dc' as const,
                        value: specification.rail_a ?? 40,
                      },
                      {
                        id: 'voltage',
                        kind: 'absolute_maximum' as const,
                        quantity: 'voltage' as const,
                        unit: 'V' as const,
                        domain: 'dc' as const,
                        value: 60,
                      },
                    ],
                  },
                ],
          ),
        );
  return verifySyntheticRecord({
    ...record,
    ...(rails.length
      ? { conductive_relationships: [...(record.conductive_relationships ?? []), ...rails] }
      : {}),
    source_type: 'synthetic' as const,
    verification_status: 'verified' as const,
    source_refs: [...(record.source_refs ?? []), ref],
    ports,
    connection_points: ports.flatMap((p) =>
      poles.flatMap((pole) =>
        pins(p.id, pole).map((id) => ({
          id,
          port_id: p.id,
          connection_kind: 'field_conductor_terminal' as const,
          termination_rating: {
            ...terminal,
            continuous_a: specification.terminal_a ?? terminal.continuous_a,
          },
        })),
      ),
    ),
    physical_connection_model: {
      version: 'physical-connection-model.v1' as const,
      terminals: ports.flatMap((p) =>
        poles.flatMap((conductor) =>
          pins(p.id, conductor).map((point_id) => ({
            point_id,
            conductor,
            label: conductor,
            source_fact_ids: ['fictional.terminals'],
          })),
        ),
      ),
      groups: ports.map((p) => ({
        id: p.id,
        domain: 'dc' as const,
        port_id: p.id,
        terminal_ids: poles.flatMap((pole) => pins(p.id, pole)),
        source_fact_ids: ['fictional.terminals'],
      })),
    },
    ...(integral.length
      ? {
          integral_source_protection: integral.map((port_id) => ({
            port_id,
            domain: 'dc' as const,
            source_ref_id: ref.id,
            working_voltage_v: 60,
            maximum_fault_a: 45,
            maximum_clearing_s: 0.01,
            protected_conductor_minimum_a: 10,
            dc_time_constant_max_ms: 2,
          })),
        }
      : {}),
  }) as ComponentLibraryRecord;
};

export function designConverter(
  input: number,
  output: number,
  kind: 'charging' | 'dc_to_dc_conversion',
  specification: { id?: string; terminal_a?: number } = {},
) {
  return withTerminals(
    {
      ...base(specification.id ?? kind + '-' + input + '-' + output),
      efficiency_fraction: 0.8,
      capabilities: [
        { id: 'path', type: kind },
        ...(kind === 'charging' && input !== output
          ? [{ id: 'voltage-change', type: 'dc_to_dc_conversion' as const }]
          : []),
      ],
      power_paths: [
        { id: 'path', capability_id: 'path', from_port: 'in', to_port: 'out', isolated: true },
      ],
    },
    [port('in', input, 'input', 40), { ...port('out', output, 'output', 30), power_w: 300 }],
    ['out'],
    { positions: 3, ...specification },
  );
}

export function designCharger(volts: number) {
  const published = completeSyntheticEnergyFixture(1, 20, 20, volts, {
    kind: 'vehicle',
    start_h: 0,
    end_h: 1,
    input_w: 240,
  }).handoff.catalog[2]!;
  const { engineering_verification_history: _, ...record } = published;
  const output = published.ports!.find((p) => p.direction === 'output')!;
  return withTerminals(
    { ...record, efficiency_fraction: 0.8 },
    published.ports!.map((p) => ({
      ...p,
      ...port(p.id, p.id === output.id ? volts : 12, p.direction, 20),
      ...(p.id === output.id ? { power_w: 240 } : {}),
    })),
    [output.id],
  );
}

export function designBank(volts: number, ampHours = 20) {
  const published = completeSyntheticEnergyFixture(1, 20, ampHours, volts).handoff.catalog[0]!;
  const { engineering_verification_history: _, ...record } = published;
  return withTerminals(
    { ...record, battery: { ...record.battery!, chemistry: 'lifepo4' } },
    published.ports!.map((p) => ({ ...p, ...port(p.id, volts, 'bidirectional', 30) })),
    [published.ports![0]!.id],
    { positions: 3 },
  );
}
export function designPanel(
  volts: number,
  specification: {
    id?: string;
    positions?: number;
    rail_a?: number;
    relationships?: boolean;
    terminal_a?: number;
  } = {},
) {
  return withTerminals(
    {
      ...base(specification.id ?? 'terminal-' + volts),
      product_role: 'distribution_panel',
    },
    [port('bus', volts, 'input', 35)],
    [],
    specification,
  );
}

export function designBreaker(volts: number, amps: number) {
  const fault = {
    prospective_a: range(30, 45),
    voltage_v: range(volts - 1, volts + 1),
    dc_time_constant_ms: range(0, 2),
  };
  return withTerminals(
    {
      ...base('breaker-' + volts + '-' + amps),
      product_role: 'breaker',
      conductive_relationships: [
        {
          id: 'series',
          participants: [
            { kind: 'port', id: 'line' },
            { kind: 'port', id: 'load' },
          ],
        },
      ],
      protection: {
        instances: [
          {
            id: 'protect',
            function: 'overcurrent',
            application: 'external_circuit',
            target: { kind: 'conductive_relationship', id: 'series' },
          },
        ],
      },
      circuit_protection: {
        kind: 'breaker',
        protection_id: 'protect',
        applications: [
          {
            domain: 'dc',
            source_ref_ids: [ref.id],
            ambient_c: range(0, 40),
            working_voltage_v: volts + 1,
            continuous_a: amps,
            standard: 'Fictional evaluated DC envelope',
            use: 'primary',
            interruption: fault,
            total_clearing: { ...fault, maximum_s: 0.01, maximum_a2s: 20 },
            overload_clearing: {
              ...fault,
              prospective_a: range(11, 30),
              maximum_s: 0.1,
              maximum_a2s: 45,
            },
            breaker: {
              poles_in_series: 1,
              line_port_id: 'line',
              direction: 'line_to_load',
              polarity: 'positive',
            },
          },
        ],
      },
    },
    [port('line', volts, 'bidirectional', amps), port('load', volts, 'bidirectional', amps)],
  );
}

export function designRequirements(): DcDesignInput {
  const assumption_id = 'fictional.proposed-installation';
  return {
    schema_version: 'dc-system-design.v1',
    id: 'fictional-service-vehicle',
    house_voltages_v: [24],
    loads: [
      { id: 'ventilation', voltage_v: 24, running_power_w: 48, branch_length_m: 3 },
      { id: 'light', voltage_v: 12, running_power_w: 24, branch_length_m: 2 },
    ],
    operating_cases: [
      {
        id: 'driving',
        hours: 1,
        active_load_ids: ['ventilation', 'light'],
        source_available_w: 240,
        requested_charge_a: 2,
      },
      {
        id: 'parked',
        hours: 2,
        active_load_ids: ['light'],
        source_available_w: 0,
        requested_charge_a: 0,
      },
    ],
    storage: {
      minimum_nominal_energy_wh: 300,
      initial_soc: 0.6,
      minimum_soc: 0.2,
      maximum_soc: 0.8,
      acceptance: [{ lower_soc: 0.2, upper_soc: 0.8, max_current_a: 2 }],
      usable_fraction: 1,
      charge_efficiency: 0.9,
      discharge_efficiency: 0.9,
      operation: { cell_temperature_c: 20, charge_enabled: true, discharge_enabled: true },
    },
    source: {
      id: 'vehicle',
      voltage_v: 12,
      maximum_current_a: 20,
      component_id: 'fixture.aster.vehicle-feed',
    },
    charging_control: {
      version: 'shared-charging-control.v1',
      assumption_id,
      coordination: 'battery_current_feedback',
      load_step_response: 'confirmed',
      bms_response: 'confirmed',
      reverse_current_blocking: 'confirmed',
      equalization: false,
      temperature_compensation: false,
    },
    fixed_equipment: [],
    assumptions: [
      {
        id: assumption_id,
        origin: 'project',
        statement:
          'Fictional, unbuilt system with individually routed copper pairs at 20 C and documented selected terminals. The bounded fault source and controls are synthetic premises.',
      },
    ],
    installation: {
      assumption_id,
      operating_case_limit: { kind: 'enforced_case_inventory', assumption_id },
      combined_fault_basis_id: assumption_id,
      ambient_c: 20,
      feeder_length_m: 1,
      converter_lead_length_m: 0.5,
      source_lead_length_m: 1.5,
      maximum_drop_v: 0.5,
      source_to_protector_length_m: 0.15,
      fault: { prospective_a: range(35, 40), dc_time_constant_ms: 1, maximum_clearing_s: 0.02 },
      overload: { current_a: range(12, 20), maximum_clearing_s: 0.2 },
      startup: { kind: 'no_additional_duty' },
    },
    cables: [2, 4].map((area_mm2) => ({
      id: 'fictional-copper-' + area_mm2,
      cable: {
        area_mm2,
        material: 'copper',
        insulation_type: 'fictional jacket',
        insulation_voltage_v: 60,
        conductor_temperature_c: 20,
        resistance: {
          assumption_id,
          resistivity_ohm_mm2_per_m: 0.018,
          temperature_coefficient_per_c: 0.004,
          reference_temperature_c: 20,
        },
        thermal: {
          assumption_id,
          ambient_c: 20,
          routing: 'individual',
          bundle_size: 1,
          terminal_temperature_basis_c: 75,
          ampacity_a: area_mm2 === 2 ? 8 : 20,
          withstand_a2s: 100,
          maximum_clearing_s: 0.2,
        },
      },
    })),
    catalog: [
      withTerminals(
        {
          ...base('vehicle-feed'),
          capabilities: [{ id: 'source', type: 'generation', port_ids: ['feed'] }],
        },
        [port('feed', 12, 'output', 20)],
        ['feed'],
      ),
      designBank(24),
      designCharger(24),
      designConverter(24, 12, 'dc_to_dc_conversion'),
      designPanel(12),
      designPanel(18),
      designPanel(24),
      designBreaker(12, 10),
      designBreaker(24, 10),
    ],
    preference: { schema_version: '1.0.0', id: 'qualification', tiers: [] },
    recommendation_context: { prices: [], owned_acquisition: [], features: [] },
  };
}
