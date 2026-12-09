import type {
  AcDesignRequirements,
  AcEquipmentProfile,
  AcLoadConnection,
  AcSplitPhaseSupply,
} from '../../src/ac-design-contracts.js';
import type { ComponentLibraryRecord } from '../../src/component-library.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import { currentAcReference } from './ac-design-products.js';
import { missionReference } from './mission-design-products.js';
import { revisedFixture } from './parallel-conductor-products.js';

const range = (min: number, max: number) => ({ min, max });
const rating = (w: number, a: number) => ({ real_w: w, apparent_va: w, rms_a: a });
const splitSupply: AcSplitPhaseSupply = {
  connection: 'split_phase',
  phase_angle_degrees: 180,
  line_to_line_v: range(240, 240),
  l1_a: 50,
  l2_a: 50,
  neutral_a: 50,
};
const assistMode = 'fictional-synchronous-assist';
const current = 'sinusoidal_in_phase_with_voltage' as const;

export function fittedBasis(input: DcDesignInput): NonNullable<DcDesignInput['fitted_operation']> {
  // The synthetic route is entirely resistive. These independent copper,
  // field and passive contact values exercise the same ownership as other fits.
  return {
    assumption_id: input.installation.assumption_id,
    matched_storage_voltage: 'confirmed',
    field_contacts: [
      {
        mating_family: 'fictional compression terminal',
        material: 'copper',
        resistance_ohm: 0.0001,
      },
    ],
    passive_contacts: input.catalog.flatMap((record) =>
      (record.conductive_relationships ?? []).map(({ id }) => ({
        component_id: record.id,
        relationship_id: id,
        resistance_ohm: 0.0001,
      })),
    ),
    ac_cables: input.cables.flatMap(({ id, cable }) =>
      cable.ac_impedance_ohm_per_m === undefined
        ? []
        : [{ cable_id: id, real_resistance_ohm_per_m: cable.ac_impedance_ohm_per_m }],
    ),
    dc_loads: input.loads.map(({ id, voltage_v }) => ({
      load_id: id,
      behaviour: 'constant_power',
      voltage_v: range(voltage_v - 1, voltage_v + 1),
    })),
  };
}

export function addSplitTerminals(record: ComponentLibraryRecord): ComponentLibraryRecord {
  const profile = record.ac_equipment!;
  let points = [...record.connection_points!];
  const physical = record.physical_connection_model!;
  let groups = [...physical.groups];
  let terminals = [...physical.terminals];
  const ports = [...record.ports!];
  const relationships = [...(record.conductive_relationships ?? [])];
  const isBreaker = profile.role === 'protection';
  const newLine = (id: string) => id.replace(/\.ac_line$/, '.ac_line_2');
  // Use the same panel topology for four distinct, permanently identified branches.
  if (profile.role === 'panel')
    for (const id of ['branch.3', 'branch.4']) {
      const original = 'branch.2';
      const replace = (pointId: string) => pointId.replace(original, id);
      const group = groups.find((row) => row.id === original)!;
      groups.push({ ...group, id, port_id: id, terminal_ids: group.terminal_ids.map(replace) });
      ports.push({ ...ports.find((row) => row.id === original)!, id });
      points.push(
        ...points
          .filter((row) => row.id.startsWith(original))
          .map((row) => ({
            ...row,
            id: replace(row.id),
            ...(row.port_id ? { port_id: id } : {}),
          })),
      );
      terminals.push(
        ...terminals
          .filter((row) => row.point_id.startsWith(original))
          .map((row) => ({
            ...row,
            point_id: replace(row.point_id),
          })),
      );
      relationships.push(
        ...relationships
          .filter((row) => row.id.startsWith(original))
          .map((row) => ({
            ...row,
            id: replace(row.id),
            participants: row.participants.map((entry) => ({ ...entry, id: replace(entry.id) })),
          })),
      );
    }
  const terminalMap: NonNullable<AcEquipmentProfile['split_phase']>['terminals'] =
    Object.fromEntries(
      groups
        .filter(({ domain }) => domain === 'ac')
        .map(({ port_id, terminal_ids }) => [
          port_id,
          {
            ac_line: terminal_ids.find((id) => id.endsWith('.ac_line'))!,
            ac_line_2: newLine(terminal_ids.find((id) => id.endsWith('.ac_line'))!),
            ac_neutral: terminal_ids.find((id) => id.endsWith('.ac_neutral'))!,
            protective_earth: terminal_ids.find((id) => id.endsWith('.protective_earth'))!,
          },
        ]),
    );
  groups = groups.map((group) =>
    group.domain === 'ac'
      ? {
          ...group,
          terminal_ids: [...group.terminal_ids, terminalMap[group.port_id!]!.ac_line_2!],
        }
      : group,
  );
  points = [
    ...points,
    ...points
      .filter((row) => row.id.endsWith('.ac_line'))
      .map((row) => ({
        ...row,
        id: newLine(row.id),
      })),
  ].map((row) =>
    row.termination_rating?.domain === 'ac'
      ? {
          ...row,
          termination_rating: {
            ...row.termination_rating,
            continuous_a: 60,
            working_voltage_v: 300,
          },
        }
      : row,
  );
  terminals = [
    ...terminals,
    ...terminals
      .filter((row) => row.point_id.endsWith('.ac_line'))
      .map((row) => ({
        ...row,
        point_id: newLine(row.point_id),
        label: 'L2',
      })),
  ];
  relationships.push(
    ...relationships
      .filter((row) => row.id.endsWith('.ac_line'))
      .map((row) => ({
        ...row,
        id: newLine(row.id),
        participants: row.participants.map((entry) => ({ ...entry, id: newLine(entry.id) })),
      })),
  );
  const breaker =
    record.circuit_protection?.kind === 'breaker' ? record.circuit_protection : undefined;
  return revisedFixture(record, {
    id: record.id.replace('.e5-', '.e6c3-split-'),
    model: 'Synthetic split phase ' + record.model,
    ports: ports.map((port) =>
      port.domain === 'ac'
        ? {
            ...port,
            voltage_v: range(110, 130),
            current_a: 60,
            power_w: 14400,
          }
        : port,
    ),
    connection_points: points,
    conductive_relationships: relationships,
    ...(record.switching
      ? {
          switching: {
            ...record.switching,
            controlled_relationship_ids: record.switching.controlled_relationship_ids.flatMap(
              (id) => (id.endsWith('.ac_line') ? [id, newLine(id)] : [id]),
            ),
            configurations: record.switching.configurations.map((row) => ({
              ...row,
              active_relationship_ids: row.active_relationship_ids.flatMap((id) =>
                id.endsWith('.ac_line') ? [id, newLine(id)] : [id],
              ),
            })),
          },
        }
      : {}),
    physical_connection_model: { ...physical, groups, terminals },
    ac_equipment: {
      ...profile,
      voltage_v: range(110, 130),
      continuous: rating(profile.role === 'shore' ? 12000 : 14400, 60),
      ports: Object.fromEntries(ports.map(({ id }) => [id, id])),
      ...(isBreaker
        ? {
            residual: {
              ...profile.residual!,
              application: { ...profile.residual!.application!, continuous_a: 60 },
            },
          }
        : {}),
      split_phase: {
        terminals: terminalMap,
        ...(profile.role === 'shore' ? { supply: splitSupply } : {}),
        ...(isBreaker
          ? {
              common_trip: ['through.ac_line', 'through.ac_line_2'],
              line_2_residual: {
                ...profile.residual!,
                relationship_id: 'through.ac_line_2',
                application: {
                  ...profile.residual!.application!,
                  line_point_id: 'input.ac_line_2',
                  continuous_a: 60,
                },
              },
              residual: {
                sensing: 'differential_two_lines',
                conductor_points: ['input.ac_line', 'input.ac_line_2'],
                relationship_ids: ['through.ac_line', 'through.ac_line_2'],
                test_waveform: 'sinusoidal_ac',
                test_current_ma: range(12, 40),
                maximum_trip_current_ma: 12,
                maximum_trip_s: 0.05,
                voltage_v: range(225, 255),
                frequency_hz: range(59, 61),
                continuous_a: 60,
              },
            }
          : {}),
      },
      contact_operating_ranges: Object.fromEntries(
        relationships.map(({ id }) => [
          id,
          { voltage_v: range(110, 130), frequency_hz: range(59, 61), continuous_a: 60 },
        ]),
      ),
    },
    ...(isBreaker && breaker
      ? {
          protection: {
            instances: [
              ...record.protection!.instances,
              ...record.protection!.instances.map((row) => ({
                ...row,
                id: row.id + '-line-2',
                target: { kind: 'conductive_relationship' as const, id: 'through.ac_line_2' },
              })),
            ],
          },
          circuit_protection: {
            ...breaker,
            applications: breaker.applications.map((app) => ({
              ...app,
              continuous_a: 60,
              working_voltage_v: 300,
              interruption: { ...app.interruption!, voltage_v: range(115, 250) },
              total_clearing: { ...app.total_clearing!, voltage_v: range(115, 250) },
            })),
          },
        }
      : {}),
  });
}

function load(
  id: string,
  running_w: number,
  connection?: AcLoadConnection,
  alternative?: AcLoadConnection,
) {
  const voltage = connection === 'l1_l2' ? range(230, 250) : range(110, 130);
  return {
    id,
    running_w,
    power_factor: 1,
    linear_current: current,
    lead_length_m: 2,
    startup: { kind: 'steady_only' as const },
    operating_voltage_v: voltage,
    operating_frequency_hz: range(59, 61),
    ...(connection
      ? {
          connection: {
            allowed: alternative ? [connection, alternative] : [connection],
            ...(alternative ? {} : { fixed: connection }),
          },
        }
      : {}),
  };
}

export function splitPhaseReference(
  options: { fixed?: boolean; limited?: boolean } = {},
): DcDesignInput {
  const mission = missionReference({
    id: 'fictional-split-phase-reference',
    horizon_h: 0.5,
    initialAboveReserveWh: 800,
    repeat: options.limited,
    sustainableRequired: options.limited,
  });
  const reference = currentAcReference('separate');
  const ac = reference.ac!;
  const devices = reference.catalog
    .filter(
      (row) =>
        row.ac_equipment &&
        ['shore', 'protection', 'panel', 'outlet'].includes(row.ac_equipment.role),
    )
    .map(addSplitTerminals);
  const shore = ac.sources.shore!;
  const fault = shore.fault!;
  const loads = options.limited
    ? [load('l1-base', 4320, 'l1_neutral')]
    : [
        load('l1-base', 4320, 'l1_neutral'),
        load('movable', 720, 'l1_neutral', options.fixed ? undefined : 'l2_neutral'),
        load('l2-base', 2160, 'l2_neutral'),
        load('line-to-line', 2400, 'l1_l2'),
      ];
  const phase = options.limited
    ? { connection: 'l1_only' as const, l1_a: 50, neutral_a: 50 }
    : splitSupply;
  const topology: AcDesignRequirements = {
    ...ac,
    split_phase: { assumption_id: mission.installation.assumption_id, line_to_line_v: 240 },
    conversion: { inverter: false, charger: false },
    autonomous_required: false,
    maximum_input_a: 50,
    sources: {
      shore: {
        ...shore,
        ...rating(options.limited ? 6000 : 12000, 50),
        split_phase: phase,
        line_2_fault: fault,
        line_to_line_fault: { ...fault, working_voltage_v: range(240, 240) },
      },
    },
    loads,
    installation: {
      ...ac.installation,
      maximum_drop_v: 2.5,
      branch_residual_protection: 'required',
    },
  };
  const input: DcDesignInput = {
    ...mission,
    schema_version: 'dc-system-design.v16',
    ac: topology,
    loads: [],
    max_design_attempts: options.fixed || options.limited ? 1 : 2,
    catalog: [
      ...mission.catalog,
      ...devices.map((record) =>
        options.limited && record.ac_equipment?.role === 'shore'
          ? revisedFixture(record, {
              ac_equipment: {
                ...record.ac_equipment,
                split_phase: { ...record.ac_equipment.split_phase!, supply: phase },
              },
            })
          : record,
      ),
    ],
    cables: [
      ...mission.cables,
      ...reference.cables
        .filter(({ id }) => id === 'e5-ac-field-cable')
        .map((stock) => ({
          ...stock,
          cable: {
            ...stock.cable,
            insulation_voltage_v: 300,
            ac_impedance_ohm_per_m: 0.001,
            thermal: { ...stock.cable.thermal!, ampacity_a: 60 },
          },
        })),
    ],
    operating_cases: [loads.map(({ id }) => id), [loads.at(-1)!.id]].map((active_load_ids, i) => ({
      id: i ? 'light-service' : 'coincident-service',
      hours: 0.25,
      active_load_ids: [],
      requested_charge_a: 0,
      ac: { source: 'shore', available_sources: ['shore'], active_load_ids, charge_enabled: false },
    })),
  };
  return { ...input, fitted_operation: fittedBasis(input) };
}

export function openSplitOperatingPairs(record: ComponentLibraryRecord) {
  const profile = record.ac_equipment;
  const split = profile?.split_phase;
  if (!profile || !split) return record;
  const paired = [
    { connection: 'l1_neutral' as const, voltage_v: range(110, 130), frequency_hz: range(59, 61) },
    { connection: 'l2_neutral' as const, voltage_v: range(110, 130), frequency_hz: range(59, 61) },
    { connection: 'l1_l2' as const, voltage_v: range(225, 255), frequency_hz: range(59, 61) },
  ];
  return revisedFixture(record, {
    ac_equipment: {
      ...profile,
      split_phase: {
        ...split,
        port_operating_applications: Object.fromEntries(
          Object.keys(split.terminals).map((id) => [id, paired]),
        ),
        contact_operating_applications: Object.fromEntries(
          (record.conductive_relationships ?? [])
            .filter(({ id }) => id.endsWith('.ac_line') || id.endsWith('.ac_line_2'))
            .map(({ id }) => [id, paired]),
        ),
      },
    },
  });
}

/** Test-only independently published split-phase inverter and three-pole
 * transfer. Generic 110–130 V port ranges denote each line to neutral. */
export function nativeSplitPhaseReference(
  options: {
    external?: boolean;
    batteryA?: number;
    initialAboveReserveWh?: number;
  } = {},
): DcDesignInput {
  const base = splitPhaseReference({ fixed: true });
  const battery = missionReference({
    id: 'fictional-native-split-phase-inverter',
    horizon_h: 0.5,
    initialAboveReserveWh: options.initialAboveReserveWh ?? 850,
    batteryA: options.batteryA ?? 60,
  });
  const baseBank = battery.catalog.find((record) => record.battery)!;
  // This fictional model independently rates its physical port above the
  // continuous member-control limit. The adverse fixture can lower only the BMS duty.
  const nativeBank = revisedFixture(baseBank, {
    ports: baseBank.ports?.map((port) => ({ ...port, current_a: 60, power_w: 1440 })),
  });
  const e5 = currentAcReference('separate');
  const ac = base.ac!;
  const fault = ac.inverter_fault!;
  const loads = [
    load('l1-native', 360, 'l1_neutral'),
    load('l2-native', 120, 'l2_neutral'),
    load('line-to-line', 480, 'l1_l2'),
  ];
  const native = e5.catalog
    .filter(
      (record) =>
        record.ac_equipment?.role === 'inverter' ||
        (options.external !== false && record.ac_equipment?.role === 'transfer'),
    )
    .map(addSplitTerminals)
    .map((record) => {
      const profile = record.ac_equipment!;
      return profile.inversion
        ? revisedFixture(record, {
            ac_equipment: {
              ...profile,
              continuous: rating(1800, 16),
              inversion: { ...profile.inversion, ...rating(1800, 16) },
              split_phase: {
                ...profile.split_phase!,
                supply: {
                  ...splitSupply,
                  l1_a: 16,
                  l2_a: 16,
                  neutral_a: 16,
                },
              },
            },
          })
        : record;
    });
  const modes =
    options.external === false ? (['inverter'] as const) : (['shore', 'inverter'] as const);
  const input: DcDesignInput = {
    ...base,
    id: battery.id,
    schema_version: 'dc-system-design.v17',
    storage: { ...battery.storage, charge_efficiency: 0.95, discharge_efficiency: 0.94 },
    mission: { horizon_h: modes.length * 0.25 },
    fixed_equipment: [{ role: 'storage', component_id: nativeBank.id }],
    catalog: [...base.catalog.filter((record) => !record.battery), nativeBank, ...native].map(
      openSplitOperatingPairs,
    ),
    ac: {
      ...ac,
      loads,
      autonomous_required: true,
      conversion: { inverter: true, charger: false },
      sources: options.external === false ? {} : ac.sources,
      split_phase: {
        ...ac.split_phase!,
        inverter_line_2_fault: fault,
        inverter_line_to_line_fault: { ...fault, working_voltage_v: range(240, 240) },
      },
    },
    operating_cases: modes.map((source) => ({
      id: source === 'shore' ? 'shore-present' : 'explicit-autonomous',
      hours: 0.25,
      active_load_ids: [],
      requested_charge_a: 0,
      ac: {
        source,
        available_sources: source === 'shore' ? ['shore'] : [],
        active_load_ids: loads.map(({ id }) => id),
        charge_enabled: false,
      },
    })),
  };
  return { ...input, fitted_operation: fittedBasis(input) };
}

export function qualifiedSingleLineSplitReference(): DcDesignInput {
  const base = splitPhaseReference({ limited: true });
  const catalog = base.catalog.map((record) => {
    const profile = record.ac_equipment;
    if (!profile?.split_phase) return record;
    return revisedFixture(record, {
      ac_equipment: {
        ...profile,
        split_phase: {
          ...profile.split_phase,
          port_operating_applications: Object.fromEntries(
            Object.keys(profile.split_phase.terminals).map((port) => [
              port,
              [
                {
                  connection: 'l1_neutral',
                  voltage_v: range(110, 130),
                  frequency_hz: range(59, 61),
                },
              ],
            ]),
          ),
        },
      },
    });
  });
  return { ...base, schema_version: 'dc-system-design.v17', catalog };
}

/** Same five-interval mission and measured stock as the intermediate
 * reference. Separate synthetic publications establish the common injection
 * node and fault blocking through its exact two-pole bypass. */
export function physicalPowerAssistReference(): DcDesignInput {
  const base = powerAssistReference();
  const catalog = base.catalog.map((record) => {
    const profile = record.ac_equipment;
    if (!profile?.power_assist) return record;
    return revisedFixture(record, {
      ac_equipment: {
        ...profile,
        power_assist: {
          ...profile.power_assist,
          injection: {
            relationship: 'in_phase_current_at_output_terminals',
            inverter_path_id: profile.inversion!.path_id,
            charger_path_id: profile.charging!.path_id,
            bypass_path_id: profile.passthrough!.path_id,
            output_voltage_v: range(112, 126),
          },
          input_fault_isolation: {
            response: 'blocks_output_fault_current_at_input',
            bypass_path_id: profile.passthrough!.path_id,
            relationship_ids: ['bypass.ac_line', 'bypass.ac_neutral'],
            voltage_v: range(112, 126),
            frequency_hz: range(59, 61),
            input_prospective_a: range(50, 750),
            output_prospective_a: range(50, 750),
            maximum_clearing_s: 0.05,
          },
        },
      },
    });
  });
  return {
    ...base,
    id: 'fictional-physical-power-assist',
    schema_version: 'dc-system-design.v17',
    ac: {
      ...base.ac!,
      loads: base.ac!.loads.map((load) => ({ ...load, steady_power_model: 'constant_real_power' })),
    },
    catalog,
  };
}

export function powerAssistReference(
  options: { batteryA?: number; initialAboveReserveWh?: number } = {},
): DcDesignInput {
  const mission = missionReference({
    id: 'fictional-power-assist-reference',
    horizon_h: 1.25,
    initialAboveReserveWh: options.initialAboveReserveWh ?? 1700,
    batteryA: options.batteryA ?? 60,
  });
  const reference = currentAcReference('combined');
  const ac = reference.ac!;
  const shore = ac.sources.shore!;
  const allDevices = reference.catalog.filter(
    (row) =>
      row.ac_equipment &&
      ['shore', 'combined', 'protection', 'panel', 'outlet'].includes(row.ac_equipment.role),
  );
  const devices = allDevices.map((record) => {
    const profile = record.ac_equipment!;
    const breaker =
      record.circuit_protection?.kind === 'breaker' ? record.circuit_protection : undefined;
    const publication: AcEquipmentProfile = {
      ...profile,
      continuous: rating(3600, 30),
      contact_operating_ranges: Object.fromEntries(
        Object.entries(profile.contact_operating_ranges ?? {}).map(([id, row]) => [
          id,
          { ...row, continuous_a: 30 },
        ]),
      ),
      ...(profile.passthrough
        ? {
            passthrough: { ...profile.passthrough, ...rating(2880, 24) },
            shared_input: rating(2880, 24),
            power_assist: {
              mode_id: assistMode,
              external_sources: ['shore'],
              input_voltage_v: range(112, 126),
              input_frequency_hz: range(59, 61),
              synchronization: 'tracks_selected_external_source',
              export_control: 'prevents_reverse_power',
              charging_response: 'reduce_then_restore',
              external_input: rating(2400, 20),
              supplement: rating(1200, 10),
              combined_output: rating(3000, 26),
            },
          }
        : {}),
    };
    return revisedFixture(record, {
      id: record.id.replace('.e5-', '.e6c3-assist-'),
      model: 'Synthetic power assist ' + record.model,
      ac_equipment: publication,
      ports: record.ports?.map((port) =>
        port.domain === 'ac' ? { ...port, current_a: 30, power_w: 3600 } : port,
      ),
      connection_points: record.connection_points?.map((point) =>
        point.termination_rating?.domain === 'ac'
          ? { ...point, termination_rating: { ...point.termination_rating, continuous_a: 30 } }
          : point,
      ),
      ...(breaker
        ? {
            circuit_protection: {
              ...breaker,
              applications: breaker.applications.map((app) => ({ ...app, continuous_a: 30 })),
            },
          }
        : {}),
    });
  });
  const topology: AcDesignRequirements = {
    ...ac,
    power_assist: {
      assumption_id: mission.installation.assumption_id,
      mode_id: assistMode,
      combined_fault: shore.fault,
    },
    conversion: { inverter: true, charger: true },
    autonomous_required: true,
    maximum_input_a: 15,
    maximum_charging_a: 24,
    sources: { shore: { ...shore, ...rating(2400, 20) } },
    loads: [load('base', 300), load('machine', 1740), load('added', 360)],
    installation: { ...ac.installation, maximum_drop_v: 4 },
  };
  const storage = mission.storage;
  const input: DcDesignInput = {
    ...mission,
    schema_version: 'dc-system-design.v16',
    ac: topology,
    loads: [],
    max_design_attempts: 1,
    storage: {
      ...storage,
      acceptance: [{ lower_soc: 0.1, upper_soc: 0.8, max_current_a: 24 }],
    },
    catalog: [
      ...mission.catalog,
      ...devices.map((record) => {
        // The assist reference has three independently scheduled loads. The panel's
        // third branch reuses the same synthetic construction without adding L2.
        if (record.ac_equipment?.role !== 'panel') return record;
        const original = 'branch.2',
          added = 'branch.3';
        const cloneId = (id: string) => id.replace(original, added);
        const profile = record.ac_equipment;
        const model = record.physical_connection_model!;
        const group = model.groups.find((row) => row.id === original)!;
        const relationships = record.conductive_relationships!;
        return revisedFixture(record, {
          ac_equipment: {
            ...profile,
            ports: { ...profile.ports, [added]: added },
            contact_operating_ranges: {
              ...profile.contact_operating_ranges,
              ...Object.fromEntries(
                Object.entries(profile.contact_operating_ranges!)
                  .filter(([id]) => id.startsWith(original))
                  .map(([id, row]) => [cloneId(id), row]),
              ),
            },
          },
          ports: [
            ...record.ports!,
            { ...record.ports!.find((row) => row.id === original)!, id: added },
          ],
          connection_points: [
            ...record.connection_points!,
            ...record
              .connection_points!.filter((row) => row.id.startsWith(original))
              .map((row) => ({
                ...row,
                id: cloneId(row.id),
                ...(row.port_id ? { port_id: added } : {}),
              })),
          ],
          conductive_relationships: [
            ...relationships,
            ...relationships
              .filter((row) => row.id.startsWith(original))
              .map((row) => ({
                ...row,
                id: cloneId(row.id),
                participants: row.participants.map((part) => ({ ...part, id: cloneId(part.id) })),
              })),
          ],
          physical_connection_model: {
            ...model,
            groups: [
              ...model.groups,
              {
                ...group,
                id: added,
                port_id: added,
                terminal_ids: group.terminal_ids.map(cloneId),
              },
            ],
            terminals: [
              ...model.terminals,
              ...model.terminals
                .filter((row) => row.point_id.startsWith(original))
                .map((row) => ({ ...row, point_id: cloneId(row.point_id) })),
            ],
          },
        });
      }),
    ],
    cables: [
      ...mission.cables,
      ...reference.cables
        .filter(({ id }) => id === 'e5-ac-field-cable')
        .map((stock) => ({
          ...stock,
          cable: {
            ...stock.cable,
            ac_impedance_ohm_per_m: 0.002,
            thermal: { ...stock.cable.thermal!, ampacity_a: 30 },
          },
        })),
    ],
    operating_cases: [['base'], ['machine'], ['base', 'machine', 'added'], ['base'], ['base']].map(
      (active_load_ids, i) => ({
        id: ['charging', 'charging-clipped', 'supplementing', 'charging-restored', 'shore-lost'][
          i
        ]!,
        hours: 0.25,
        active_load_ids: [],
        requested_charge_a: i === 4 ? 0 : 24,
        ac: {
          source: i === 4 ? 'inverter' : 'shore',
          available_sources: i === 4 ? [] : ['shore'],
          active_load_ids,
          charge_enabled: i !== 4,
        },
      }),
    ),
  };
  return { ...input, fitted_operation: fittedBasis(input) };
}
