import type {
  AcDesignRequirements,
  AcEquipmentProfile,
  AcEquipmentRole,
  AcOperatingState,
} from '../../src/ac-design-contracts.js';
import type {
  ComponentLibraryRecord,
  ComponentLogicalPort,
  ComponentConductiveRelationship,
} from '../../src/component-library.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import { designCorrectedPvRequirements } from './dc-design-products.js';
import { verifySyntheticRecord } from './verification.js';

const range = (min: number, max: number) => ({ min, max });
const ref = {
  id: 'fictional.ac-register',
  title: 'Synthetic E5 equipment register',
  content_hash: 'sha256:' + 'e'.repeat(64),
  fact_ids: ['fictional.ac-terminals'],
};
const conductors = ['ac_line', 'ac_neutral', 'protective_earth'] as const;
const modes = ['shore', 'generator', 'inverter', 'off'] as const;

const profile = (role: AcEquipmentRole, ports: readonly string[]): AcEquipmentProfile => ({
  role,
  ports: Object.fromEntries(ports.map((id) => [id, id])),
  source_ref_ids: [ref.id],
  phases: 1,
  voltage_v: range(118, 122),
  frequency_hz: range(59, 61),
  waveform: 'sinusoidal',
  ambient_c: range(0, 40),
  continuous: { real_w: 2400, apparent_va: 2400, rms_a: 20 },
});
const pair = (id: string, a: string, b: string): ComponentConductiveRelationship => ({
  id,
  participants: [
    { kind: 'connection_point', id: a },
    { kind: 'connection_point', id: b },
  ],
});
const contacts = (
  id: string,
  from: string,
  to: string,
  conductorsToLink: readonly (typeof conductors)[number][] = conductors,
) =>
  conductorsToLink.map((conductor) =>
    pair(id + '.' + conductor, from + '.' + conductor, to + '.' + conductor),
  );
const controlled = ['ac_line', 'ac_neutral'] as const;
const pe = ['protective_earth'] as const;
const bondAt = (port: string) => pair('bond', port + '.ac_neutral', port + '.protective_earth');

export function acFixtureRecord(
  model: string,
  published: AcEquipmentProfile,
  input: {
    ports: readonly ComponentLogicalPort[];
    relationships?: readonly ComponentConductiveRelationship[];
    capabilities?: ComponentLibraryRecord['capabilities'];
    paths?: ComponentLibraryRecord['power_paths'];
    switching?: ComponentLibraryRecord['switching'];
    protection?: ComponentLibraryRecord['protection'];
    circuit_protection?: ComponentLibraryRecord['circuit_protection'];
  },
): ComponentLibraryRecord {
  const terminalSets = input.ports.map((port) =>
    (port.domain === 'dc' ? (['positive', 'negative'] as const) : conductors).map((conductor) => ({
      id: port.id + '.' + conductor,
      port: port.id,
      domain: port.domain === 'dc' ? ('dc' as const) : ('ac' as const),
      conductor,
    })),
  );
  const terminals = terminalSets.flat();
  return verifySyntheticRecord({
    id: 'fixture.aster.e5-' + model,
    manufacturer: 'Fictional Aster Circuit Works',
    model,
    category: 'fictional AC design control',
    source_type: 'synthetic',
    verification_status: 'verified',
    source_refs: [ref],
    ac_equipment: published,
    ports: input.ports,
    ...(input.relationships ? { conductive_relationships: input.relationships } : {}),
    ...(input.capabilities ? { capabilities: input.capabilities } : {}),
    ...(input.paths ? { power_paths: input.paths } : {}),
    ...(input.switching ? { switching: input.switching } : {}),
    ...(input.protection ? { protection: input.protection } : {}),
    ...(input.circuit_protection
      ? { circuit_protection: input.circuit_protection, product_role: 'breaker' }
      : {}),
    connection_points: terminals.map((terminal) => ({
      id: terminal.id,
      ...(terminal.conductor === 'protective_earth' ? {} : { port_id: terminal.port }),
      connection_kind: 'field_conductor_terminal',
      termination_rating: {
        source_ref_ids: [ref.id],
        ambient_c: range(0, 40),
        materials: ['copper'],
        area_mm2: range(1, 25),
        insulation_types: ['fictional jacket'],
        torque_nm: range(1, 2),
        rating_temperature_c: 75,
        maximum_temperature_c: 90,
        mating_family: 'fictional compression terminal',
        working_voltage_v: terminal.domain === 'ac' ? 150 : 60,
        domain: terminal.domain,
        continuous_a: terminal.domain === 'ac' ? 25 : 95,
        withstand_a2s: 900,
      },
    })),
    physical_connection_model: {
      version: 'physical-connection-model.v1',
      groups: input.ports.map((port, i) => ({
        id: port.id,
        port_id: port.id,
        domain: port.domain === 'dc' ? 'dc' : 'ac',
        terminal_ids: terminalSets[i]!.map((terminal) => terminal.id),
        source_fact_ids: ['fictional.ac-terminals'],
      })),
      terminals: terminals.map(({ id, conductor }) => ({
        point_id: id,
        label: conductor,
        conductor,
        source_fact_ids: ['fictional.ac-terminals'],
      })),
    },
    ...(published.charging
      ? {
          integral_source_protection: [
            {
              port_id: 'dc',
              domain: 'dc',
              source_ref_id: ref.id,
              working_voltage_v: 60,
              maximum_fault_a: 250,
              maximum_clearing_s: 0.002,
              protected_conductor_minimum_a: 10,
              dc_time_constant_max_ms: 2,
            },
          ],
        }
      : {}),
  } satisfies ComponentLibraryRecord);
}

const acPort = (
  id: string,
  direction: ComponentLogicalPort['direction'] = 'bidirectional',
): ComponentLogicalPort => ({
  id,
  direction,
  domain: 'ac',
  voltage_v: range(118, 122),
  frequency_hz: range(59, 61),
  current_a: 20,
  power_w: 2400,
});
const dcPort = (direction: ComponentLogicalPort['direction']): ComponentLogicalPort => ({
  id: 'dc',
  domain: 'dc',
  direction,
  voltage_v: 24,
  current_a: 65,
  power_w: 1560,
  circuit_operating_envelopes: [
    ...(direction !== 'output'
      ? [
          {
            id: 'load',
            use: 'load' as const,
            source_ref_ids: [ref.id],
            voltage_v: range(23, 25),
            maximum_acceptance_a: 65,
          },
        ]
      : []),
    ...(direction !== 'input'
      ? [
          {
            id: 'source',
            use: 'source' as const,
            source_ref_ids: [ref.id],
            voltage_v: range(23, 25),
            continuous_a: 65,
          },
        ]
      : []),
  ],
});
function switchFixture(kind: 'selector' | 'transfer') {
  const [a, b] = kind === 'selector' ? ['shore', 'generator'] : ['external', 'inverter'];
  const first = contacts('first', a!, 'output', controlled);
  const second = contacts('second', b!, 'output', controlled);
  const all = first.concat(second);
  const ports = [a!, b!, 'output'];
  return acFixtureRecord(
    kind,
    {
      ...profile(kind, ports),
      switched_neutral: true,
      reverse_feed_isolation: 'confirmed',
      mode_configurations: Object.fromEntries(modes.map((mode) => [mode, mode])),
    },
    {
      ports: ports.map((port) => acPort(port)),
      relationships: [
        ...all,
        ...contacts('first-pe', a!, 'output', pe),
        ...contacts('second-pe', b!, 'output', pe),
      ],
      switching: {
        controlled_relationship_ids: all.map((entry) => entry.id),
        configurations: modes.map((mode) => ({
          id: mode,
          active_relationship_ids: (kind === 'selector'
            ? mode === 'shore'
              ? first
              : mode === 'generator'
                ? second
                : []
            : mode === 'inverter'
              ? second
              : mode === 'off'
                ? []
                : first
          ).map((entry) => entry.id),
        })),
      },
    },
  );
}
const inversion = {
  path_id: 'invert',
  real_w: 1200,
  apparent_va: 1500,
  rms_a: 12.5,
  dc_voltage_v: range(23, 25),
  maximum_dc_a: 65,
  efficiency: 0.9,
  timed: {
    real_w: 1380,
    apparent_va: 1740,
    rms_a: 14.5,
    duration_s: 2,
    minimum_repeat_interval_s: 30,
  },
};
const charging = {
  path_id: 'charge',
  input: { real_w: 1200, apparent_va: 1200, rms_a: 10 },
  input_power_factor: 1,
  dc_voltage_v: range(23, 25),
  maximum_output_a: 40,
  maximum_output_w: 960,
  efficiency: 0.8,
  regulation: {
    voltage_target_v: 24,
    stage: 'bulk' as const,
    reverse_current_blocking: 'confirmed' as const,
  },
  shared_input_response: 'reduce_charge' as const,
};
const convert = (kind: 'combined' | 'inverter' | 'charger') => {
  const inv = kind !== 'charger';
  const chg = kind !== 'inverter';
  const combined = kind === 'combined';
  const ports = [...(inv ? ['output'] : []), ...(chg ? ['input'] : []), 'dc'];
  const bypass = combined ? contacts('bypass', 'input', 'output', controlled) : [];
  const paths = [
    ...(inv ? [{ id: 'invert', type: 'inversion' as const, from: 'dc', to: 'output' }] : []),
    ...(chg ? [{ id: 'charge', type: 'charging' as const, from: 'input', to: 'dc' }] : []),
    ...(combined
      ? [{ id: 'bypass', type: 'ac_transfer' as const, from: 'input', to: 'output' }]
      : []),
  ];
  return acFixtureRecord(
    kind,
    {
      ...profile(kind, ports),
      ...(inv ? { inversion, bond_relationship_id: 'bond' } : {}),
      ...(chg ? { charging } : {}),
      ...(combined
        ? {
            passthrough: { path_id: 'bypass', real_w: 1800, apparent_va: 1800, rms_a: 15 },
            shared_input: { real_w: 1500, apparent_va: 1500, rms_a: 12.5 },
            switched_neutral: true,
            reverse_feed_isolation: 'confirmed',
            mode_configurations: Object.fromEntries(modes.map((mode) => [mode, mode])),
          }
        : {}),
    },
    {
      ports: [
        ...(inv ? [acPort('output', 'output')] : []),
        ...(chg ? [acPort('input', 'input')] : []),
        dcPort(combined ? 'bidirectional' : inv ? 'input' : 'output'),
      ],
      capabilities: paths.map((path) => ({
        id: path.id,
        type: path.type,
        port_ids: [path.from, path.to],
      })),
      paths: paths.map((path) => ({
        id: path.id,
        capability_id: path.id,
        from_port: path.from,
        to_port: path.to,
      })),
      relationships: [
        ...bypass,
        ...(inv ? [bondAt('output')] : []),
        ...(combined ? contacts('pe', 'input', 'output', pe) : []),
      ],
      ...(combined
        ? {
            switching: {
              controlled_relationship_ids: [...bypass.map((entry) => entry.id), 'bond'],
              configurations: modes.map((mode) => ({
                id: mode,
                active_relationship_ids:
                  mode === 'inverter'
                    ? ['bond']
                    : mode === 'off'
                      ? []
                      : bypass.map((entry) => entry.id),
              })),
            },
          }
        : {}),
    },
  );
};

const protectionProfile = profile('protection', ['input', 'output']);
const protection = acFixtureRecord(
  'protection',
  {
    ...protectionProfile,
    residual: {
      protective_function: 'residual_current',
      source_ref_ids: [ref.id],
      relationship_id: 'through.ac_line',
      maximum_trip_current_ma: 12,
    },
  },
  {
    ports: [acPort('input'), acPort('output')],
    relationships: contacts('through', 'input', 'output'),
    protection: {
      instances: [
        {
          id: 'protect',
          function: 'overcurrent',
          application: 'external_circuit',
          target: { kind: 'conductive_relationship', id: 'through.ac_line' },
        },
      ],
    },
    circuit_protection: {
      kind: 'breaker',
      protection_id: 'protect',
      applications: [
        {
          source_ref_ids: [ref.id],
          ambient_c: range(0, 40),
          domain: 'ac',
          phases: 1,
          frequency_hz: range(59, 61),
          working_voltage_v: 150,
          continuous_a: 20,
          standard: 'Synthetic fixture acceptance, no normative authority',
          use: 'primary',
          interruption: {
            prospective_a: range(50, 800),
            voltage_v: range(118, 122),
            ac_power_factor: range(0.4, 0.95),
          },
          total_clearing: {
            prospective_a: range(50, 750),
            voltage_v: range(118, 122),
            ac_power_factor: range(0.45, 0.9),
            maximum_s: 0.03,
            maximum_a2s: 90,
          },
          breaker: { line_port_id: 'input', poles_in_series: 1, direction: 'line_to_load' },
        },
      ],
    },
  },
);

export function acReference(arrangement: 'combined' | 'separate' = 'combined'): DcDesignInput {
  const base = designCorrectedPvRequirements();
  const assumption_id = base.installation.assumption_id;
  const fault = (min: number, max: number) => ({
    assumption_id,
    prospective_a: range(min, max),
    working_voltage_v: range(120, 120),
    power_factor: 0.75,
    maximum_clearing_s: 0.04,
    upstream_protection: { maximum_clearing_s: 0.025, maximum_a2s: 65 },
  });
  const shore = {
    voltage_v: range(120, 120),
    frequency_hz: range(60, 60),
    waveform: 'sinusoidal' as const,
    assumption_id,
    real_w: 1200,
    apparent_va: 1200,
    rms_a: 10,
    fault: fault(180, 700),
    bonding: 'bonded' as const,
  };
  const generator = { ...shore, real_w: 975, apparent_va: 1080, rms_a: 9, fault: fault(70, 130) };
  const ac: AcDesignRequirements = {
    phases: 1,
    voltage_v: 120,
    frequency_hz: 60,
    waveform: 'sinusoidal',
    loads: [
      {
        id: 'service-tool',
        running_w: 600,
        power_factor: 0.8,
        lead_length_m: 2,
        startup: { kind: 'steady_only' },
      },
      {
        id: 'ac-fan',
        running_w: 120,
        power_factor: 1,
        lead_length_m: 1,
        startup: { kind: 'steady_only' },
      },
    ],
    sources: { shore, generator },
    arrangements: [arrangement],
    autonomous_required: true,
    maximum_input_a: 9,
    maximum_charging_a: 40,
    inverter_fault: fault(55, 85),
    charger_dc_fault: base.source.output_fault!,
    installation: {
      assumption_id,
      ambient_c: 20,
      maximum_drop_v: 4,
      source_lead_m: 1,
      equipment_lead_m: 0.5,
      feeder_m: 1,
      source_to_protector_m: 0.1,
      bonding: 'one_active_bond',
      branch_residual_protection: 'required',
      residual_limit_ma: 15,
      external_grounding: 'within_declared_source_basis',
    },
  };
  const states: AcOperatingState[] = [
    { source: 'shore', active_load_ids: ['ac-fan'], charge_enabled: true },
    { source: 'shore', active_load_ids: ['ac-fan', 'service-tool'], charge_enabled: true },
    { source: 'generator', active_load_ids: ['ac-fan'], charge_enabled: true },
    {
      source: 'inverter',
      available_sources: [],
      active_load_ids: ['service-tool'],
      charge_enabled: false,
    },
  ];
  const branchPorts = ['branch.1', 'branch.2'];
  return {
    ...base,
    ac,
    schema_version: 'dc-system-design.v6',
    solar: { ...base.solar!, minimum_delivered_energy_wh: 12 },
    storage: {
      ...base.storage,
      acceptance: [
        { lower_soc: 0.1, upper_soc: 0.235, max_current_a: 8 },
        { lower_soc: 0.235, upper_soc: 0.8, max_current_a: 2 },
      ],
    },
    max_design_attempts: 1,
    assumptions: base.assumptions.map((premise) =>
      premise.id === assumption_id
        ? {
            ...premise,
            statement:
              premise.statement +
              ' The fictional covered AC routed circuit allows source-proximate exposure to the adjacent protective enclosure, independently declared limits, and one active neutral-to-PE bond.',
          }
        : premise,
    ),
    catalog: [
      ...base.catalog,
      ...[
        ...(['shore', 'generator'] as const).map((source) =>
          acFixtureRecord(
            source,
            { ...profile(source, ['source']), bond_relationship_id: 'bond' },
            { ports: [acPort('source', 'output')], relationships: [bondAt('source')] },
          ),
        ),
        switchFixture('selector'),
        switchFixture('transfer'),
        convert('combined'),
        convert('inverter'),
        convert('charger'),
        protection,
        acFixtureRecord('panel', profile('panel', ['input', ...branchPorts]), {
          ports: ['input', ...branchPorts].map((port) => acPort(port)),
          relationships: branchPorts.flatMap((port) => contacts(port, 'input', port)),
        }),
        acFixtureRecord('outlet', profile('outlet', ['input']), {
          ports: [acPort('input', 'input')],
        }),
      ],
    ],
    cables: [
      ...base.cables,
      {
        ...base.cables[1]!,
        id: 'e5-ac-field-cable',
        cable: {
          ...base.cables[1]!.cable,
          insulation_voltage_v: 150,
          ac_impedance_ohm_per_m: 0.01,
          thermal: { ...base.cables[1]!.cable.thermal!, ampacity_a: 25 },
        },
      },
    ],
    operating_cases: states.slice(0, 3).map((state, i) => ({
      ...base.operating_cases[0]!,
      id: 'e5-point-' + i,
      hours: i === 0 ? 0.38 : i === 2 ? 0.55 : 0.25,
      active_load_ids: ['auxiliary-drive', 'controls'],
      source_available_w: 1200,
      solar_available_fraction: 0.7,
      requested_charge_a: 8,
      changes:
        i < 2
          ? []
          : [
              {
                offset_h: 0.25,
                active_load_ids: ['controls'],
                source_available_w: 0,
                solar_available_fraction: 0.3,
                requested_charge_a: 0,
                ac: states[3]!,
              },
            ],
      ac: state,
    })),
  };
}
