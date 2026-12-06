import type { ComponentLibraryRecord, ComponentLogicalPort } from '../../src/component-library.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import type { TerminalRating } from '../../src/installed-circuit.js';
import { completeSyntheticEnergyFixture } from './operational-products.js';
import { verifySyntheticRecord } from './verification.js';
import { syntheticProfile, value } from './engineering-envelope.js';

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

/** E4 reference data are invented and remain in the fixture catalog. Cell
 * temperature and an available-power fraction are independent project premises. */
export function designPvRequirements(independentTrackers = false): DcDesignInput {
  const design = designHighDutyRequirements();
  const assumption_id = design.installation.assumption_id;
  const { id: moduleId } = base('e4-pv-module');
  const moduleProfile = syntheticProfile(moduleId);
  moduleProfile.model = 'e4-pv-module';
  moduleProfile.evidence[0]!.model = moduleProfile.model;
  moduleProfile.pv = {
    voc_v: value(moduleId, 32, 'V'),
    vmp_v: value(moduleId, 25, 'V'),
    isc_a: value(moduleId, 5, 'A'),
    imp_a: value(moduleId, 4, 'A'),
    pmax_w: value(moduleId, 100, 'W'),
    reference_cell_c: value(moduleId, 25, 'degC'),
    irradiance_w_m2: value(moduleId, 1000, 'W/m2'),
    spectrum: { value: 'fictional reference spectrum', evidence_ids: [moduleId + '.e'] },
    coefficients: {
      voc: {
        value: -0.3,
        unit: 'percent/K',
        cell_domain_c: range(-40, 85),
        evidence_ids: [moduleId + '.e'],
      },
      vmp: {
        value: -0.004,
        unit: 'fraction/K',
        cell_domain_c: range(-40, 85),
        evidence_ids: [moduleId + '.e'],
      },
    },
    uncertainty_fraction: {
      voc: value(moduleId, 0, 'fraction'),
      vmp: value(moduleId, 0, 'fraction'),
      pmax: value(moduleId, 0, 'fraction'),
    },
    max_system_v: value(moduleId, 150, 'V'),
    max_series_fuse_a: value(moduleId, 12, 'A'),
    max_reverse_current_a: value(moduleId, 8, 'A'),
    max_reverse_withstand_a2s: value(moduleId, 1, 'A2s'),
    maximum_series_modules: value(moduleId, 6, 'count'),
    maximum_parallel_strings: value(moduleId, 4, 'count'),
  };
  const updateVoltage = (record: ComponentLibraryRecord) => {
    const { engineering_verification_history: _, ...rest } = record;
    return verifySyntheticRecord({
      ...rest,
      connection_points: record.connection_points?.map((point) => ({
        ...point,
        termination_rating: {
          ...point.termination_rating!,
          working_voltage_v: 150,
          area_mm2: range(1, 25),
          withstand_a2s: 900,
        },
      })),
      ...(record.integral_source_protection
        ? {
            integral_source_protection: record.integral_source_protection.map((entry) => ({
              ...entry,
              maximum_fault_a: 250,
              maximum_clearing_s: 0.002,
            })),
          }
        : {}),
    });
  };
  const module = updateVoltage(
    withTerminals(
      {
        ...base('e4-pv-module'),
        manufacturer_revision: moduleProfile.manufacturer_revision,
        dimensions_mm: { x: 700, y: 600, z: 25 },
        engineering_profile: moduleProfile,
      },
      [{ ...port('module', 25, 'output', 8), power_w: 100 }],
    ),
  );
  const { id: controllerId } = base('e4-solar-controller');
  const controllerProfile = syntheticProfile(controllerId);
  controllerProfile.model = 'e4-solar-controller';
  controllerProfile.evidence[0]!.model = controllerProfile.model;
  controllerProfile.evidence[0]!.statement +=
    ' Synthetic assumption: operating maximum voltage applies to Vmp envelope.';
  const v = <U extends string>(n: number, unit: U) => value(controllerId, n, unit);
  const evidence = [controllerId + '.e'];
  const inputIds = ['solar-a', 'solar-b'];
  controllerProfile.trackers = (independentTrackers ? inputIds.map((id) => [id]) : [inputIds]).map(
    (ids, index) => ({
      id: 'mppt-' + (index + 1),
      terminal_ids: ids,
      evidence_ids: evidence,
      grouping_status: 'source_supported',
      input_sharing: 'permitted',
      absolute_voc_v: v(110, 'V'),
      operating_max_v: v(108, 'V'),
      operating_max_basis: 'vmp_envelope',
      operating_min_v: v(30, 'V'),
      start_headroom_v: v(5, 'V'),
      run_headroom_v: v(3, 'V'),
      restart_headroom_v: v(5, 'V'),
      max_isc_a: v(14, 'A'),
      max_imp_a: v(12, 'A'),
      terminal_limits: ids.map((id) => ({ id, max_isc_a: v(9, 'A'), max_imp_a: v(8, 'A') })),
      power_limits: [
        {
          battery_nominal_v: v(24, 'V'),
          max_pmax_w: v(independentTrackers ? 225 : 350, 'W'),
          clipping: 'permitted',
          evidence_ids: evidence,
        },
      ],
    }),
  );
  controllerProfile.pv_controller_limits = {
    maximum_total_input_w: v(300, 'W'),
    maximum_total_operating_a: v(12, 'A'),
    maximum_total_isc_a: v(14, 'A'),
    maximum_battery_backfeed_a: v(independentTrackers ? 12 : 0, 'A'),
    tracker_inputs_isolated: { value: independentTrackers, evidence_ids: evidence },
    output_clipping: { value: true, evidence_ids: evidence },
  };
  const controller = updateVoltage(
    withTerminals(
      {
        ...base('e4-solar-controller'),
        manufacturer_revision: controllerProfile.manufacturer_revision,
        engineering_profile: controllerProfile,
        efficiency_fraction: 0.8,
        product_role: 'solar_charge_controller',
        capabilities: [{ id: 'solar', type: 'solar_energy_conversion' }],
        power_paths: inputIds.map((from_port) => ({
          id: 'mppt.' + from_port,
          capability_id: 'solar',
          from_port,
          to_port: 'battery',
          isolated: true,
          dc_conversion: {
            source_ref_id: ref.id,
            mode: 'charge',
            input_voltage_v: range(20, 110),
            output_voltage_v: range(23, 26),
            maximum_input_a: 20,
            maximum_input_w: 300,
            maximum_output_a: 15,
            maximum_output_w: 250,
            efficiency_fraction: 0.8,
          },
        })),
      },
      [
        ...inputIds.map((id) => ({
          ...port(id, 50, 'input', 20),
          voltage_v: range(20, 110),
          power_w: 300,
        })),
        { ...port('battery', 24, 'output', 15), power_w: 250 },
      ],
      ['battery'],
    ),
  );
  const { engineering_verification_history: _protectorHistory, ...pvBreaker } =
    designStringProtector(72, 8);
  const publishedBreaker = pvBreaker.circuit_protection!;
  if (publishedBreaker.kind !== 'breaker') throw new Error('Expected the fictional PV breaker.');
  const pvProtector = updateVoltage({
    ...pvBreaker,
    circuit_protection: {
      ...publishedBreaker,
      applications: publishedBreaker.applications.map((rating) => ({
        ...rating,
        interruption: { ...rating.interruption!, prospective_a: range(10, 12) },
        total_clearing: {
          ...rating.total_clearing!,
          prospective_a: range(10, 12),
          maximum_s: 0.006,
          maximum_a2s: 0.9,
        },
      })),
    },
  });
  const { additional_sources: _extra, ...baseline } = design;
  return {
    ...baseline,
    id: 'fictional-integrated-pv',
    schema_version: 'dc-system-design.v4',
    max_design_attempts: 4,
    loads: [
      { ...design.loads[0]!, running_power_w: 24 },
      { ...design.loads[1]!, running_power_w: 19.2 },
    ],
    operating_cases: [
      {
        id: 'solar-and-source',
        hours: 1,
        active_load_ids: design.loads.map(({ id }) => id),
        source_available_w: 120,
        requested_charge_a: 4,
        solar_available_fraction: 1,
        changes: [{ offset_h: 0.5, source_available_w: 60, solar_available_fraction: 0.25 }],
      },
    ],
    solar: {
      id: 'solar',
      minimum_reference_power_w: 400,
      minimum_delivered_energy_wh: 40,
      mounting: {
        usable_width_m: 1.5,
        usable_height_m: 1.3,
        module_gap_m: 0.05,
        maximum_modules: 4,
        assumption_id,
      },
      cell_conditions: {
        cold_c: -10,
        hot_c: 60,
        startup_c: 55,
        restart_c: 55,
        basis: 'modeled_cell',
        irradiance_w_m2: 1000,
        spectrum: 'fictional reference spectrum',
        isc_upper_factor: 1.1,
        imp_upper_factor: 1.1,
        battery_max_v: 26,
        assumption_id,
      },
      routing: {
        intermodule_length_m: 0.3,
        string_home_run_length_m: 2,
        maximum_string_drop_v: 0.25,
        assumption_id,
      },
      resource_assumption_id: assumption_id,
      regulation: { voltage_target_v: 24, stage: 'bulk', reverse_current_blocking: 'confirmed' },
      output_fault: design.source.output_fault,
      ...(independentTrackers
        ? {
            require_string_isolation: true,
            string_fault: {
              assumption_id,
              prospective_a: range(10, 12),
              working_voltage_v: range(72, 72),
              dc_time_constant_ms: 1,
              maximum_clearing_s: 0.01,
            },
          }
        : {}),
    },
    storage: {
      ...design.storage,
      acceptance: [
        { lower_soc: 0.1, upper_soc: 0.218, max_current_a: 4 },
        { lower_soc: 0.218, upper_soc: 0.8, max_current_a: 2 },
      ],
    },
    cables: design.cables.map((cable) => ({
      ...cable,
      cable: { ...cable.cable, insulation_voltage_v: 150 },
    })),
    catalog: [...design.catalog, module, controller, ...(independentTrackers ? [pvProtector] : [])],
  };
}

/** Revision 2 fixtures bind distinct absolute limits and a complete reverse
 * clearing envelope. The checkpoint fixture remains available for v4 replay. */
export function designCorrectedPvRequirements(
  independent = false,
  connectors = false,
): DcDesignInput {
  const input = designPvRequirements(independent);
  const qualified = (record: ComponentLibraryRecord, changes: Partial<ComponentLibraryRecord>) => {
    const { engineering_verification_history: _, ...body } = record;
    return verifySyntheticRecord({ ...body, ...changes });
  };
  const interfaceFor = (conductor: 'positive' | 'negative', end: 'equipment' | 'cable') => ({
    source_ref_id: ref.id,
    interface_id: 'aster-e4-keyed-' + conductor + '-' + end,
    accepted_mate_interface_ids: [
      'aster-e4-keyed-' + conductor + '-' + (end === 'cable' ? 'equipment' : 'cable'),
    ],
    conductor,
    working_voltage_v: 150,
    continuous_a: 20,
    withstand_a2s: 25,
    ambient_c: range(0, 40),
    maximum_conductor_temperature_c: 90,
  });
  const matingPoints = (
    record: ComponentLibraryRecord,
    filters: (port: string | null | undefined) => boolean,
  ) =>
    record.connection_points?.map((point) => {
      if (!connectors || !filters(point.port_id)) return point;
      const conductor = point.id.endsWith('.positive') ? 'positive' : 'negative';
      return {
        ...point,
        connection_kind: 'mating_connector' as const,
        dc_mating: interfaceFor(conductor, 'equipment'),
      };
    });
  const catalog = input.catalog.map((record) => {
    if (record.id.endsWith('.e4-pv-module'))
      return qualified(record, { connection_points: matingPoints(record, () => true) });
    if (record.product_role === 'solar_charge_controller')
      return qualified(record, {
        connection_points: matingPoints(record, (port) => port?.startsWith('solar-') === true),
        ports: record.ports?.map((port) =>
          port.direction === 'input'
            ? {
                ...port,
                pv_input_limits: {
                  source_ref_id: ref.id,
                  maximum_open_circuit_v: 110,
                  maximum_short_circuit_a: 9,
                },
              }
            : { ...port, voltage_v: range(23, 26) },
        ),
      });
    if (
      !record.id.includes('zz-string-protector-72') ||
      record.circuit_protection?.kind !== 'breaker'
    )
      return record;
    return qualified(record, {
      circuit_protection: {
        ...record.circuit_protection,
        applications: record.circuit_protection.applications.map((row) => ({
          ...row,
          continuous_a: 7,
          interruption: { ...row.interruption, prospective_a: range(8, 12) },
          total_clearing: { ...row.total_clearing!, prospective_a: range(8, 12) },
        })),
      },
    });
  });
  const fixtureCable = input.cables[0]!;
  const variants = [
    ['negative', 'negative', input.solar!.routing.string_home_run_length_m],
    ['positive', 'negative', input.solar!.routing.intermodule_length_m],
    ['positive', 'positive', input.solar!.routing.string_home_run_length_m],
  ] as const;
  const assemblies = connectors
    ? variants.map(([from, to, length_m]) => {
        const { material, area_mm2, insulation_type } = fixtureCable.cable;
        return verifySyntheticRecord({
          ...base('e4-keyed-cable-' + from + '-' + to),
          source_refs: [ref],
          preterminated_dc_cable: {
            source_ref_id: ref.id,
            end_point_ids: ['end-a', 'end-b'],
            length_m,
            area_mm2,
            material,
            insulation_type,
          },
          connection_points: [
            {
              id: 'end-a',
              connection_kind: 'mating_connector',
              dc_mating: interfaceFor(from, 'cable'),
            },
            {
              id: 'end-b',
              connection_kind: 'mating_connector',
              dc_mating: interfaceFor(to, 'cable'),
            },
          ],
        });
      })
    : [];
  return {
    ...input,
    schema_version: 'dc-system-design.v5',
    catalog: [...catalog, ...assemblies],
    cables: [
      ...input.cables,
      ...assemblies.map((record) => ({
        ...fixtureCable,
        id: record.id,
        assembly_component_id: record.id,
      })),
    ],
    solar: {
      ...input.solar!,
      ...(input.solar!.string_fault
        ? { string_fault: { ...input.solar!.string_fault, prospective_a: range(8, 12) } }
        : {}),
    },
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
