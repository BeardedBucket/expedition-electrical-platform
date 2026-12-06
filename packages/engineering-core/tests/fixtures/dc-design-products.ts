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

export function designExternalDcSource(volts: number, amps: number, id: string) {
  return withTerminals(
    {
      ...base(id),
      capabilities: [{ id: 'source', type: 'generation', port_ids: ['feed'] }],
    },
    [
      {
        ...port('feed', volts, 'output', amps),
        reverse_input_blocking: { source_ref_id: ref.id, maximum_voltage_v: volts + 1 },
      },
    ],
    ['feed'],
    { positions: 3, rail_a: amps, terminal_a: amps },
  );
}

export function designBidirectionalConverter(inputV = 12, houseV = 24) {
  const rating = (
    input: number,
    output: number,
    mode: 'charge' | 'supply',
    efficiency_fraction: number,
  ) => ({
    source_ref_id: ref.id,
    mode,
    input_voltage_v: range(input - 1, input + 1),
    output_voltage_v: range(output - 1, output + 1),
    maximum_input_a: mode === 'charge' ? 20 : 8,
    maximum_input_w: mode === 'charge' ? 240 : 120,
    maximum_output_a: mode === 'charge' ? 12 : 8,
    maximum_output_w: mode === 'charge' ? 192 : 80,
    efficiency_fraction,
  });
  return withTerminals(
    {
      ...base('reversible-' + inputV + '-' + houseV),
      capabilities: [
        { id: 'forward', type: 'charging' },
        { id: 'reverse', type: 'dc_to_dc_conversion' },
      ],
      power_paths: [
        {
          id: 'forward',
          capability_id: 'forward',
          from_port: 'remote',
          to_port: 'house',
          isolated: true,
          dc_conversion: rating(inputV, houseV, 'charge', 0.8),
        },
        {
          id: 'reverse',
          capability_id: 'reverse',
          from_port: 'house',
          to_port: 'remote',
          isolated: true,
          dc_conversion: rating(houseV, inputV, 'supply', 0.75),
        },
      ],
    },
    [
      { ...port('remote', inputV, 'bidirectional', 20), power_w: 240 },
      { ...port('house', houseV, 'bidirectional', 20), power_w: 240 },
    ],
    ['remote', 'house'],
    { positions: 3 },
  );
}

export function designStorageRail(volts: number, amps: number) {
  return withTerminals(
    { ...base('00-storage-rail-' + volts), product_role: 'distribution_panel' },
    [port('bank', volts, 'bidirectional', amps)],
    [],
    { positions: 8, rail_a: amps, terminal_a: amps },
  );
}

export function designStringProtector(volts: number, amps: number) {
  const { engineering_verification_history: _, ...record } = designBreaker(volts, amps);
  const protection = record.circuit_protection!;
  if (protection.kind !== 'breaker') throw Error('Expected a fictional breaker');
  return verifySyntheticRecord({
    ...record,
    id: 'fixture.aster.zz-string-protector-' + volts + '-' + amps,
    switching: {
      controlled_relationship_ids: ['series'],
      configurations: [
        { id: 'in-service', active_relationship_ids: ['series'] },
        { id: 'isolated', active_relationship_ids: [] },
      ],
    },
    circuit_protection: {
      ...protection,
      applications: protection.applications.map((row) => ({
        ...row,
        breaker: { ...row.breaker!, direction: 'bidirectional' as const },
      })),
    },
  });
}

/** These fictional bounds apply to this exact high-current loop only. The
 * harness clears below the test terminal and cable withstand envelopes. */
export function designHighDutyRequirements(): DcDesignInput {
  const baseDesign = designRequirements();
  const assumption_id = baseDesign.installation.assumption_id;
  const fault = (volts: number, minimum: number, maximum: number) => ({
    assumption_id,
    working_voltage_v: range(volts, volts),
    prospective_a: range(minimum, maximum),
    dc_time_constant_ms: 1,
    maximum_clearing_s: 0.008,
  });
  const high = (record: ComponentLibraryRecord, ampacity: number): ComponentLibraryRecord => {
    const { engineering_verification_history: _, ...rest } = record;
    return verifySyntheticRecord({
      ...rest,
      connection_points: record.connection_points?.map((point) => ({
        ...point,
        ...(point.termination_rating
          ? {
              termination_rating: {
                ...point.termination_rating,
                area_mm2: range(1, 25),
                continuous_a: ampacity,
                withstand_a2s: 900,
              },
            }
          : {}),
      })),
      ...(record.integral_source_protection
        ? {
            integral_source_protection: record.integral_source_protection.map((entry) => ({
              ...entry,
              working_voltage_v: 60,
              maximum_clearing_s: 0.002,
              maximum_fault_a: 250,
            })),
          }
        : {}),
    });
  };
  const charger = (
    name: string,
    efficiency: number,
    watts: number,
    inputV: number,
    inputA: number,
  ) =>
    high(
      withTerminals(
        {
          ...base(name),
          efficiency_fraction: efficiency,
          capabilities: [
            { id: 'charge', type: 'charging' },
            { id: 'voltage-change', type: 'dc_to_dc_conversion' },
          ],
          power_paths: [
            {
              id: 'charge',
              capability_id: 'charge',
              from_port: 'in',
              to_port: 'out',
              isolated: true,
              dc_conversion: {
                source_ref_id: ref.id,
                mode: 'charge',
                input_voltage_v: range(inputV - 1, inputV + 1),
                output_voltage_v: range(23, 25),
                maximum_input_a: inputA,
                maximum_input_w: 1200,
                maximum_output_a: watts / 24,
                maximum_output_w: watts,
                efficiency_fraction: efficiency,
              },
            },
          ],
        },
        [
          { ...port('in', inputV, 'input', inputA + 1), power_w: 1200 },
          { ...port('out', 24, 'output', 45), power_w: watts },
        ],
        ['out'],
      ),
      90,
    );
  const main = charger('00-charger-960-w', 0.8, 960, 48, 25);
  const aux = charger('01-charger-840-w', 0.9, 840, 36, 34);
  const source = high(designExternalDcSource(48, 26, '48-v-feed'), 45);
  const auxiliary = high(designExternalDcSource(36, 35, '36-v-feed'), 45);
  const { engineering_verification_history: _, ...unit } = high(designBank(24, 50), 50);
  const battery = verifySyntheticRecord({
    ...unit,
    battery: {
      ...unit.battery!,
      allowed_series_count: range(1, 1),
      allowed_parallel_count: range(1, 2),
    },
  });
  const protector = (volts: number, amps: number, string: boolean) => {
    const device = high(
      string ? designStringProtector(volts, amps) : designBreaker(volts, amps),
      80,
    );
    const { engineering_verification_history: _, ...rest } = device;
    const spec = device.circuit_protection!;
    if (spec.kind !== 'breaker') throw Error('Fictional high-duty circuit requires a breaker.');
    return verifySyntheticRecord({
      ...rest,
      circuit_protection: {
        ...spec,
        applications: spec.applications.map((rating) => ({
          ...rating,
          interruption: { ...rating.interruption, prospective_a: range(100, 250) },
          total_clearing: {
            ...rating.total_clearing!,
            prospective_a: range(100, 250),
            maximum_s: 0.002,
            maximum_a2s: 180,
          },
          overload_clearing: {
            ...rating.overload_clearing!,
            prospective_a: range(34, 80),
            maximum_s: 0.1,
            maximum_a2s: 250,
          },
        })),
      },
    }) as ComponentLibraryRecord;
  };
  const panel = (volts: number) =>
    high(
      withTerminals(
        {
          ...base('main-rail-' + volts),
          product_role: 'distribution_panel',
        },
        [port('bus', volts, 'input', 120)],
        [],
        { positions: 9, rail_a: 120, terminal_a: 120 },
      ),
      120,
    );
  const {
    fault: _fault,
    combined_fault_basis_id: _combined,
    ...installation
  } = baseDesign.installation;
  const mainSource = {
    id: 'main',
    voltage_v: 48,
    maximum_current_a: 25,
    component_id: source.id,
    input_fault: fault(48, 135, 150),
    output_fault: fault(24, 125, 150),
    regulation: {
      voltage_target_v: 24,
      stage: 'bulk' as const,
      reverse_current_blocking: 'confirmed' as const,
    },
  };
  return {
    ...baseDesign,
    id: 'fictional-high-duty-vehicle',
    schema_version: 'dc-system-design.v3',
    loads: [
      { id: 'auxiliary-drive', voltage_v: 24, running_power_w: 600, branch_length_m: 1 },
      { id: 'controls', voltage_v: 12, running_power_w: 96, branch_length_m: 1 },
    ],
    operating_cases: [
      {
        id: 'shift',
        hours: 1,
        active_load_ids: ['auxiliary-drive', 'controls'],
        source_available_w: 1200,
        additional_source_available_w: { auxiliary: 1200 },
        requested_charge_a: 40,
        changes: [{ offset_h: 0.75, active_load_ids: [] }],
      },
    ],
    storage: {
      ...baseDesign.storage,
      minimum_nominal_energy_wh: 2000,
      initial_soc: 0.2,
      minimum_soc: 0.1,
      acceptance: [
        { lower_soc: 0.1, upper_soc: 0.38, max_current_a: 40 },
        { lower_soc: 0.38, upper_soc: 0.8, max_current_a: 20 },
      ],
      assembly: {
        assumption_id,
        maximum_units: 2,
        matching: 'required',
        member_fault: fault(24, 115, 135),
        string_fault: fault(24, 115, 180),
        routing: { end_lead_length_m: 0.25, series_link_length_m: 0.2, maximum_string_drop_v: 0.3 },
        sharing: [
          { available_strings: 2, maximum_charge_fraction: 0.65, maximum_discharge_fraction: 0.6 },
        ],
      },
    },
    source: mainSource,
    additional_sources: [
      {
        ...mainSource,
        id: 'auxiliary',
        voltage_v: 36,
        maximum_current_a: 1200 / 36,
        component_id: auxiliary.id,
        input_fault: fault(36, 145, 165),
        output_fault: fault(24, 140, 155),
      },
    ],
    fixed_equipment: [],
    installation: {
      ...installation,
      storage_fault: fault(24, 115, 180),
      combined_house_fault: fault(24, 150, 225),
      converter_faults: [{ load_id: 'controls', output: fault(12, 135, 150) }],
      overload: { current_a: range(35, 52), maximum_clearing_s: 0.2 },
    },
    cables: [
      {
        ...baseDesign.cables[1]!,
        cable: {
          ...baseDesign.cables[1]!.cable,
          thermal: { ...baseDesign.cables[1]!.cable.thermal!, withstand_a2s: 900 },
        },
      },
      ...[16, 25].map((area_mm2) => ({
        id: 'fictional-high-duty-copper-' + area_mm2,
        cable: {
          ...baseDesign.cables[1]!.cable,
          area_mm2,
          thermal: {
            ...baseDesign.cables[1]!.cable.thermal!,
            ampacity_a: area_mm2 === 16 ? 65 : 95,
            withstand_a2s: 900,
          },
        },
      })),
    ],
    catalog: [
      battery,
      main,
      aux,
      source,
      auxiliary,
      panel(24),
      panel(12),
      high(designStorageRail(24, 100), 100),
      high(designConverter(24, 12, 'dc_to_dc_conversion'), 40),
      protector(24, 27, false),
      protector(12, 12, false),
      protector(24, 30, true),
    ],
    max_design_attempts: 1,
  };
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
