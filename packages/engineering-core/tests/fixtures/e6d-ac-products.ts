import type { AcLoadConnection } from '../../src/ac-design-contracts.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import { currentAcReference, elevatedStartupReference } from './ac-design-products.js';
import { addSplitTerminals, fittedBasis, openSplitOperatingPairs } from './e6c3-ac-products.js';
import { completedAcReference, fixtureAcFaultStudy, range } from './e6c4-ac-fault-products.js';
import { revisedFixture } from './parallel-conductor-products.js';
import { verifySyntheticRecord } from './verification.js';

export function assignedChargerReference(
  fixed?: AcLoadConnection,
  options: {
    combined?: boolean;
    missingControl?: boolean;
    neutralA?: number;
    inputPairs?: readonly AcLoadConnection[];
  } = {},
): DcDesignInput {
  const base = completedAcReference('split');
  const design = base.ac!;
  const role = options.combined ? 'combined' : 'charger';
  const original = currentAcReference(options.combined ? 'combined' : 'separate').catalog.find(
    (record) => record.ac_equipment?.role === role,
  )!;
  const source = design.sources.shore!;
  const converter = openSplitOperatingPairs(addSplitTerminals(original));
  const profile = converter.ac_equipment!;
  const { shared_input_response: control, ...charging } = profile.charging!;
  const duty = { l1_a: 10, l2_a: 10, neutral_a: 10 };
  // One fifth of the illustrative 50 A system keeps the existing synthetic
  // DC charger and battery circuit within their independent current envelope.
  const qualified = revisedFixture(converter, {
    ac_equipment: {
      ...profile,
      charging: {
        ...charging,
        ...(options.missingControl ? {} : { shared_input_response: control! }),
        input: { real_w: 360, apparent_va: 360, rms_a: 3.1 },
        input_connections:
          options.inputPairs ?? (fixed === 'l1_l2' ? ['l1_l2'] : ['l1_neutral', 'l2_neutral']),
        input_voltage_v: fixed === 'l1_l2' ? range(230, 250) : range(110, 130),
        input_frequency_hz: range(59, 61),
        linear_input_current: 'sinusoidal_in_phase_with_voltage',
      },
      ...(profile.passthrough
        ? {
            passthrough: {
              ...profile.passthrough,
              real_w: 2400,
              apparent_va: 2400,
              input_voltage_v: range(110, 130),
              input_frequency_hz: range(59, 61),
            },
          }
        : {}),
      ...(options.combined
        ? {
            shared_input: { real_w: 2400, apparent_va: 2400, rms_a: 10 },
            transition_service: [
              {
                from: 'shore',
                to: 'inverter',
                activation: 'scheduled',
                from_configuration: 'shore',
                to_configuration: 'inverter',
                switching: 'break_before_make',
                maximum_interruption_ms: 18,
              },
            ],
          }
        : {}),
      split_phase: {
        ...profile.split_phase!,
        ...(options.combined
          ? {
              supply: design.sources.shore!.split_phase!,
              passthrough: {
                external_sources: ['shore'],
                service: 'split_phase',
                inverter_isolation: [
                  {
                    mode: 'shore',
                    configuration_id: 'shore',
                    inversion_path_id: 'invert',
                    separation: 'physical_open_inverter_output',
                  },
                ],
                input: duty,
                bypass: duty,
                output: duty,
              },
            }
          : {}),
      },
    },
  });
  const loads = design.loads.slice(0, options.combined ? 3 : 2).map((load, i) => ({
    ...load,
    running_w: [options.combined ? 840 : 960, 480, 480][i]!,
    ...(options.combined && i === 2 ? { maximum_interruption_ms: 20 } : {}),
  }));
  const ac = {
    ...design,
    maximum_input_a: 10,
    loads,
    ...(options.combined
      ? {
          transitions: [
            {
              id: 'scheduled-inversion',
              assumption_id: design.installation.assumption_id,
              from: 'shore' as const,
              to: 'inverter' as const,
              activation: 'scheduled' as const,
              load_ids: ['line-to-line'],
              required: true,
            },
          ],
        }
      : {}),
    autonomous_required: options.combined === true,
    arrangements: [options.combined ? ('combined' as const) : ('separate' as const)],
    sources: {
      shore: {
        ...source,
        split_phase: { ...source.split_phase!, ...duty, neutral_a: options.neutralA ?? 10 },
      },
    },
    conversion: { inverter: options.combined === true, charger: true },
    charger_dc_fault: currentAcReference('separate').ac!.charger_dc_fault!,
  };
  const automatic = base.automatic_ac_fault_basis!;
  const faultLimits = { working_voltage_v: 300, maximum_clearing_s: 0.055, withstand_a2s: 900 };
  const input: DcDesignInput = {
    ...base,
    id: options.combined ? 'fictional-combined-split-charger' : 'fictional-assigned-split-charger',
    schema_version: 'dc-system-design.v20',
    max_design_attempts: fixed ? 1 : 4,
    catalog: [...base.catalog, qualified],
    ac: {
      ...ac,
      split_phase: {
        ...design.split_phase!,
        charger_connection: {
          ...(fixed ? { fixed } : {}),
          allowed: fixed === 'l1_l2' ? ['l1_l2'] : ['l1_neutral', 'l2_neutral'],
        },
      },
    },
    storage: {
      ...base.storage,
      acceptance: [{ lower_soc: 0.1, upper_soc: 0.8, max_current_a: 20 }],
    },
    operating_cases: [
      {
        ...base.operating_cases[0]!,
        id: 'coincident-line-demand',
        requested_charge_a: 20,
        ac: {
          source: 'shore',
          available_sources: ['shore'],
          active_load_ids: options.combined
            ? ['l1-native', 'line-to-line']
            : ['l1-native', 'l2-native'],
          charge_enabled: true,
        },
      },
      {
        ...base.operating_cases[0]!,
        id: 'charging-recovers',
        requested_charge_a: 20,
        ac: {
          source: 'shore',
          available_sources: ['shore'],
          active_load_ids: options.combined ? ['l2-native', 'line-to-line'] : ['l2-native'],
          charge_enabled: true,
        },
      },
      ...(options.combined
        ? [
            {
              ...base.operating_cases[1]!,
              ac: { ...base.operating_cases[1]!.ac!, active_load_ids: ['line-to-line'] },
            },
          ]
        : []),
    ],
    mission: { horizon_h: options.combined ? 0.75 : 0.5 },
    automatic_ac_fault_basis: {
      ...automatic,
      sources: automatic.sources.flatMap((row) =>
        row.mode === 'inverter'
          ? options.combined
            ? [{ ...row, source_instance_id: 'ac.combined', component_id: qualified.id }]
            : []
          : [row],
      ),
      passive_paths: [
        ...automatic.passive_paths,
        ...(qualified.conductive_relationships ?? []).map(({ id }) => ({
          component_id: qualified.id,
          relationship_id: id,
          ...faultLimits,
          impedance: {
            resistance_ohm: range(0.0002, 0.00025),
            reactance_ohm: range(0.0001, 0.00012),
          },
        })),
      ],
    },
  };
  return { ...input, fitted_operation: fittedBasis(input) };
}

export function limitedGeneratorReference(supported = true): DcDesignInput {
  const base = assignedChargerReference('l1_neutral', { combined: true });
  const ac = base.ac!;
  const shoreline = base.catalog.find(({ ac_equipment }) => ac_equipment?.role === 'shore')!;
  const inverter = base.catalog.find(({ ac_equipment }) => ac_equipment?.role === 'combined')!;
  const source = ac.sources.shore!;
  const supplied = { connection: 'l1_only' as const, l1_a: 10, neutral_a: 10 };
  const generator = revisedFixture(shoreline, {
    id: 'fixture.aster.e6d-l1-generator',
    model: 'Fictional E6D independently rated single-line generator',
    ac_equipment: {
      ...shoreline.ac_equipment!,
      role: 'generator',
      continuous: { real_w: 1200, apparent_va: 1200, rms_a: 10 },
      split_phase: { ...shoreline.ac_equipment!.split_phase!, supply: supplied },
    },
  });
  const profile = inverter.ac_equipment!;
  const combined = revisedFixture(inverter, {
    ac_equipment: {
      ...profile,
      split_phase: {
        ...profile.split_phase!,
        passthrough: {
          ...profile.split_phase!.passthrough!,
          external_sources: ['generator'],
          service: supported ? 'split_phase_or_l1' : 'split_phase',
          inverter_isolation: [
            {
              mode: 'generator',
              configuration_id: 'generator',
              inversion_path_id: 'invert',
              separation: 'physical_open_inverter_output',
            },
          ],
        },
      },
    },
  });
  const basis = base.automatic_ac_fault_basis!;
  const { transitions: _transfer, ...design } = ac;
  const { line_2_fault: _other, line_to_line_fault: _pair, ...line } = source;
  const input: DcDesignInput = {
    ...base,
    id: 'fictional-limited-generator-with-autonomous-pair',
    ac: {
      ...design,
      sources: {
        generator: { ...line, real_w: 1200, apparent_va: 1200, rms_a: 10, split_phase: supplied },
      },
      loads: ac.loads.filter(({ id }) => id === 'l1-native'),
    },
    catalog: base.catalog.map((row) =>
      row.id === shoreline.id ? generator : row.id === inverter.id ? combined : row,
    ),
    operating_cases: base.operating_cases
      .filter((_row, index) => index !== 1)
      .map((row) =>
        row.ac!.source === 'shore'
          ? {
              ...row,
              ac: {
                ...row.ac!,
                source: 'generator',
                available_sources: ['generator'],
                active_load_ids: ['l1-native'],
              },
            }
          : { ...row, ac: { ...row.ac!, active_load_ids: ['l1-native'] } },
      ),
    mission: { horizon_h: 0.5 },
    automatic_ac_fault_basis: {
      ...basis,
      sources: basis.sources.flatMap((row) =>
        row.mode !== 'shore'
          ? [row]
          : row.fault_class === 'l1_neutral' || row.fault_class === 'l1_pe'
            ? [
                {
                  ...row,
                  mode: 'generator' as const,
                  source_instance_id: 'ac.generator',
                  component_id: generator.id,
                },
              ]
            : [],
      ),
      passive_paths: basis.passive_paths.map((row) =>
        row.component_id === shoreline.id ? { ...row, component_id: generator.id } : row,
      ),
    },
  };
  return { ...input, fitted_operation: fittedBasis(input) };
}

export function splitAssistReference(withBlocking = true, withStudy = true): DcDesignInput {
  const base = assignedChargerReference('l1_neutral', { combined: true });
  const design = base.ac!;
  const converter = base.catalog.find((row) => row.ac_equipment?.role === 'combined')!;
  const profile = converter.ac_equipment!;
  const pair = { l1_a: 15, l2_a: 15, neutral_a: 20 };
  const output = { l1_a: 32, l2_a: 32, neutral_a: 32 };
  const supply = design.sources.shore!;
  const known = { real_w: 7200, apparent_va: 7200, rms_a: 32 };
  const assistMode = 'fictional-opposed-synchronous-assist';
  return {
    ...base,
    id: 'fictional-practical-split-assist',
    automatic_ac_fault_basis: {
      ...base.automatic_ac_fault_basis!,
      ...(withStudy
        ? {
            assist_output_study: {
              scope_digest:
                'sha256:a754d37ab369fb4619d8eac695c98afc081e6300a60dec463ab2251f20cc5ad5',
              electrical_conditions: {
                ambient_c: range(15, 25),
                conductor_temperature_c: range(15, 85),
                frequency_hz: range(59, 61),
                maximum_clearing_s: 0.04,
                interruption_assumptions_digest:
                  'sha256:a44255b1302fa41ca83aee1e654b8dc2af8473f2187623990da9ad983fc9ee2e',
                path_impedance_digest:
                  'sha256:305bbf199e3e87ff6b6daaea5c0655a8027ea4f03213f98068adb7b3dc2683cb',
                source_response_digest:
                  'sha256:450f12572ab281e9ef085fb1c7e49694feeab34dc87b00f459c04ea8fce8195c',
              },
              // Independent fictional joint duty across both winding pairs.
              // The hashes identify the fit and conditions. The study supplies
              // the electrical envelope and the separate let-through limits.
              study: {
                ...fixtureAcFaultStudy(design.installation.assumption_id, range(115, 245), 140),
                prospective_a: range(550, 900),
              },
              interruption: 'joint_envelope_through_total_clearing',
              nonshared_let_through: { maximum_a2s: 90, maximum_clearing_s: 0.025 },
            },
          }
        : {}),
    },
    ac: {
      ...design,
      maximum_input_a: 15,
      sources: { shore: { ...supply, ...known, split_phase: { ...supply.split_phase!, ...pair } } },
      loads: design.loads.map((load, index) => ({
        ...load,
        running_w: [2400, 1200, 480][index]!,
        steady_power_model: 'constant_real_power',
      })),
      power_assist: { assumption_id: design.installation.assumption_id, mode_id: assistMode },
    },
    catalog: base.catalog.map((row) =>
      row.id !== converter.id
        ? row
        : revisedFixture(row, {
            ac_equipment: {
              ...profile,
              continuous: known,
              shared_input: known,
              passthrough: { ...profile.passthrough!, ...known },
              split_phase: {
                ...profile.split_phase!,
                passthrough: {
                  ...profile.split_phase!.passthrough!,
                  input: pair,
                  bypass: pair,
                  output,
                },
              },
              power_assist: {
                mode_id: assistMode,
                external_sources: ['shore'],
                input_voltage_v: range(110, 130),
                input_frequency_hz: range(59, 61),
                synchronization: 'tracks_selected_external_source',
                export_control: 'prevents_reverse_power',
                charging_response: 'reduce_then_restore',
                external_input: known,
                supplement: { real_w: 1000, apparent_va: 1000, rms_a: 9 },
                combined_output: known,
                split_phase: {
                  external_input: pair,
                  supplement: { l1_a: 9, l2_a: 9, neutral_a: 9 },
                  combined_output: output,
                },
                ...(withBlocking
                  ? {
                      input_fault_isolation: {
                        response: 'blocks_output_fault_current_at_input' as const,
                        bypass_path_id: 'bypass',
                        relationship_ids: [
                          'bypass.ac_line',
                          'bypass.ac_line_2',
                          'bypass.ac_neutral',
                        ] as const,
                        voltage_v: range(110, 250),
                        frequency_hz: range(59, 61),
                        input_prospective_a: range(1, 1000),
                        output_prospective_a: range(1, 1100),
                        maximum_clearing_s: 0.04,
                        input_fault_conditions: {
                          power_factor: range(0.1, 1),
                          dynamics: 'published_rms_pf_test_conditions' as const,
                        },
                        output_fault_conditions: {
                          power_factor: range(0.1, 1),
                          dynamics: 'published_rms_pf_test_conditions' as const,
                        },
                      },
                    }
                  : {}),
                injection: {
                  relationship: 'in_phase_current_at_output_terminals',
                  inverter_path_id: 'invert',
                  charger_path_id: 'charge',
                  bypass_path_id: 'bypass',
                  output_voltage_v: range(110, 130),
                },
              },
            },
          }),
    ),
    operating_cases: [
      {
        ...base.operating_cases[0]!,
        ac: { ...base.operating_cases[0]!.ac!, active_load_ids: ['l1-native', 'l2-native'] },
      },
      ...base.operating_cases.slice(1),
    ],
  };
}

export function combinedAcceptanceReference(): DcDesignInput {
  const base = assignedChargerReference('l1_neutral', { combined: true });
  const [high, low, autonomous] = base.operating_cases;
  return {
    ...base,
    id: 'fictional-combined-split-acceptance-mission',
    storage: {
      ...base.storage,
      // The stored-energy threshold lies between the initial SOC and
      // the unrestricted end of the recovery window. Battery acceptance
      // changes independently of the source or installed charging path.
      acceptance: [
        { lower_soc: 0.1, upper_soc: 0.282, max_current_a: 20 },
        { lower_soc: 0.282, upper_soc: 0.8, max_current_a: 4 },
      ],
    },
    operating_cases: [
      { ...low!, id: 'initial-service-and-charge', hours: 0.05 },
      { ...high!, id: 'asymmetrical-service', hours: 0.1 },
      { ...low!, id: 'reduced-battery-acceptance', hours: 0.15 },
      { ...low!, id: 'recovered-line-headroom', hours: 0.1 },
      { ...autonomous!, hours: 0.25 },
    ],
    mission: { horizon_h: 0.65 },
  };
}

export function bothLineAssistReference(): DcDesignInput {
  const base = splitAssistReference();
  const first = base.operating_cases[0]!;
  return {
    ...base,
    id: 'fictional-both-line-synchronous-assist',
    ac: {
      ...base.ac!,
      loads: base.ac!.loads.map((load) =>
        load.id === 'l2-native' ? { ...load, running_w: 1650 } : load,
      ),
    },
    operating_cases: [
      {
        ...first,
        ac: { ...first.ac!, active_load_ids: ['l1-native', 'l2-native', 'line-to-line'] },
      },
      ...base.operating_cases.slice(1),
    ],
  };
}

export function coordinatedSplitReference(communication = true): DcDesignInput {
  const base = completedAcReference('split');
  const ac = base.ac!;
  const original = base.catalog.find(({ ac_equipment }) => ac_equipment?.role === 'inverter')!;
  const configuration = 'fictional-opposed-inverter-pair';
  const linkId = 'fixture.aster.e6d-coordination-link';
  const primaryId = 'fixture.aster.e6d-primary-inverter';
  const secondaryId = 'fixture.aster.e6d-secondary-inverter';
  const make = (role: 'primary' | 'secondary') => {
    const { bond_relationship_id, ...profile } = original.ac_equipment!;
    return revisedFixture(original, {
      id: role === 'primary' ? primaryId : secondaryId,
      model:
        role === 'primary' ? 'Fictional E6D primary inverter' : 'Fictional E6D secondary inverter',
      connection_points: [...original.connection_points!, { id: 'sync' }],
      conductive_relationships: original.conductive_relationships?.filter(
        ({ id }) => role === 'primary' || id !== bond_relationship_id,
      ),
      ac_equipment: {
        ...profile,
        ...(role === 'primary' && bond_relationship_id ? { bond_relationship_id } : {}),
        inversion: {
          ...profile.inversion!,
          efficiency: role === 'primary' ? 0.9 : 0.85,
          output_voltage_v: range(120, 120),
        },
        inverter_coordination: [
          {
            configuration_id: configuration,
            arrangement: 'opposed_split_phase',
            role,
            compatible_peer_component_ids: [role === 'primary' ? secondaryId : primaryId],
            firmware_ids: ['fictional-fw-1'],
            communication_component_id: linkId,
            communication_point_id: 'sync',
            communication_accessory_point_id: role + '-end',
            phase_degrees: role === 'primary' ? 0 : 180,
            synchronized_operation: 'requires_communication',
            unavailable_peer_response: 'no_qualified_group_service',
            maximum_group_w: 1800,
            maximum_group_va: 1800,
          },
        ],
      },
    });
  };
  const primary = make('primary');
  const secondary = make('secondary');
  const link = verifySyntheticRecord({
    id: linkId,
    manufacturer: 'Fictional Aster',
    model: 'Fictional exact coordination link',
    connection_points: [{ id: 'primary-end' }, { id: 'secondary-end' }],
    source_type: 'synthetic',
    verification_status: 'verified',
    source_refs: original.source_refs,
  });
  const basis = base.automatic_ac_fault_basis!;
  const input: DcDesignInput = {
    ...base,
    id: 'fictional-coordinated-opposed-inverters',
    schema_version: 'dc-system-design.v20',
    catalog: [...base.catalog.filter(({ id }) => id !== original.id), primary, secondary, link],
    ac: {
      ...ac,
      sources: {},
      arrangements: ['separate'],
      loads: ac.loads.map((load) => ({ ...load, steady_power_model: 'constant_real_power' })),
      coordinated_inverters: {
        assumption_id: ac.installation.assumption_id,
        arrangement: 'opposed_split_phase',
        configuration_id: configuration,
        communication_component_id: linkId,
        primary: { component_id: primaryId, firmware_id: 'fictional-fw-1' },
        secondary: { component_id: secondaryId, firmware_id: 'fictional-fw-1' },
      },
    },
    mission: { horizon_h: 0.25 },
    operating_cases: [
      {
        ...base.operating_cases[1]!,
        ac: {
          ...base.operating_cases[1]!.ac!,
          coordination: {
            communication: communication ? 'available' : 'unavailable',
            primary: 'available',
            secondary: 'available',
          },
        },
      },
    ],
    automatic_ac_fault_basis: {
      ...basis,
      sources: basis.sources
        .filter(({ mode }) => mode === 'inverter')
        .map((row) => {
          const l2 = row.fault_class === 'l2_neutral' || row.fault_class === 'l2_pe';
          return {
            ...row,
            component_id: l2 ? secondaryId : primaryId,
            source_instance_id: l2 ? 'ac.inverter.secondary' : 'ac.inverter',
            ...(row.fault_class === 'l1_l2'
              ? {
                  coordinated_peer: {
                    instance_id: 'ac.inverter.secondary',
                    component_id: secondaryId,
                    configuration_id: configuration,
                    primary_firmware_id: 'fictional-fw-1',
                    secondary_firmware_id: 'fictional-fw-1',
                    communication_component_id: linkId,
                  },
                }
              : {}),
          };
        }),
      passive_paths: basis.passive_paths.flatMap((row) =>
        row.component_id === original.id
          ? [
              { ...row, component_id: primaryId },
              { ...row, component_id: secondaryId },
            ]
          : [row],
      ),
    },
  };
  return { ...input, fitted_operation: fittedBasis(input) };
}

export function coordinatedParallelReference(): DcDesignInput {
  const base = coordinatedSplitReference();
  const { split_phase: _opposed, ...ac } = base.ac!;
  const layout = 'same_phase_parallel' as const;
  return {
    ...base,
    id: 'fictional-coordinated-same-phase-inverters',
    ac: {
      ...ac,
      coordinated_inverters: { ...ac.coordinated_inverters!, arrangement: layout },
      loads: ac.loads.filter(({ id }) => id !== 'line-to-line'),
    },
    operating_cases: base.operating_cases.map((row) => ({
      ...row,
      ac: { ...row.ac!, active_load_ids: ['l1-native', 'l2-native'] },
    })),
    catalog: base.catalog.map((row) => {
      const profile = row.ac_equipment;
      if (!profile?.inverter_coordination) return row;
      return revisedFixture(row, {
        ac_equipment: {
          ...profile,
          inversion: { ...profile.inversion!, output_voltage_v: range(119, 121) },
          inverter_coordination: profile.inverter_coordination.map((mode) => ({
            ...mode,
            arrangement: layout,
            phase_degrees: 0,
            common_output_voltage_v: 120,
            common_output_fraction: mode.role === 'primary' ? 0.6 : 0.4,
          })),
        },
      });
    }),
    automatic_ac_fault_basis: {
      ...base.automatic_ac_fault_basis!,
      cases: base.automatic_ac_fault_basis!.cases.filter(
        ({ fault_class }) => fault_class === 'l1_neutral' || fault_class === 'l1_pe',
      ),
      sources: base.automatic_ac_fault_basis!.sources.filter(
        ({ fault_class }) => fault_class === 'l1_neutral' || fault_class === 'l1_pe',
      ),
    },
  };
}

export function splitTransientReference(gapSeconds = 120): DcDesignInput {
  const base = completedAcReference('split');
  const design = base.ac!;
  const timeRated = elevatedStartupReference();
  const { converter_faults: _unused, ...installation } = timeRated.installation;
  const loads = design.loads.map((row, index) =>
    index === 2
      ? row
      : {
          ...row,
          startup: {
            kind: 'event' as const,
            real_w: row.running_w + 60,
            apparent_va: row.running_w + 60,
            duration_s: 1,
            minimum_repeat_interval_s: 60,
            dc_supply: {
              assumption_id: base.installation.assumption_id,
              contribution: 'battery_only' as const,
              current_sharing: { available_strings: 2, maximum_string_fraction: 0.6 },
              accounting: 'envelope_only' as const,
            },
          },
        },
  );
  const input: DcDesignInput = {
    ...base,
    id: 'fictional-native-split-scheduled-events',
    schema_version: 'dc-system-design.v20',
    ac: { ...design, loads },
    installation,
    storage: { ...timeRated.storage, initial_soc: 0.7 },
    fixed_equipment: timeRated.fixed_equipment.filter(({ role }) => role === 'storage'),
    assumptions: [
      ...new Map(
        [...base.assumptions, ...timeRated.assumptions].map((row) => [row.id, row]),
      ).values(),
    ],
    cables: [
      ...new Map(
        [...timeRated.cables, ...base.cables.filter(({ id }) => id === 'e5-ac-field-cable')].map(
          (row) => [row.id, row],
        ),
      ).values(),
    ],
    catalog: [
      ...timeRated.catalog.filter((row) => !row.ac_equipment),
      ...base.catalog.filter((row) => row.ac_equipment),
    ].map((row) => {
      const profile = row.ac_equipment;
      if (profile?.role !== 'inverter') return row;
      return revisedFixture(row, {
        ac_equipment: {
          ...profile,
          inversion: {
            ...profile.inversion!,
            timed: {
              ...profile.inversion!.timed!,
              minimum_repeat_interval_s: 60,
            },
            timed_dc: {
              voltage_v: range(23.25, 24.5),
              minimum_efficiency: 0.9,
              maximum_input_a: 60,
            },
          },
          split_phase: {
            ...profile.split_phase!,
            timed_inversion: {
              l1_a: 16,
              l2_a: 16,
              neutral_a: 16,
              duration_s: 2,
              minimum_repeat_interval_s: 60,
            },
          },
        },
      });
    }),
  };
  return {
    ...input,
    fitted_operation: {
      ...fittedBasis(input),
      scheduled_ac_events: [
        { load_id: loads[0]!.id, at_h: 0.3 },
        { load_id: loads[1]!.id, at_h: 0.3 + gapSeconds / 3600 },
      ],
    },
  };
}
