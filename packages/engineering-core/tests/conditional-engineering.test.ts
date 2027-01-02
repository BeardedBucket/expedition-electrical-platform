import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recordProof } from '../../../scripts/architecture-proof.js';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import {
  batteryAssemblyBasis,
  batteryDischargeBasis,
  evaluatePvVoltageBasis,
  type ConditionalEngineering,
  type InstalledBatteryBasis,
  type InstalledPvVoltage,
} from '../src/conditional-engineering.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import type { WholeSystemEvaluationInput } from '../src/engineering-passport-contracts.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

const common = { model: 'Model', source_ref_id: 'manufacturer.manual', locator: 'Synthetic p1' };
const contact = {
  ...common,
  kind: 'contact_carry',
  relationship_id: 'contact',
  continuous_a: 300,
  terminal_compatibility: { maximum_awg: '4/0' },
  wire_awg: '4/0',
  conductors_per_terminal: 1,
  torque_nm: 13.56,
  terminal_stack: ['lug', 'lock_washer', 'nut'],
  mounting: ['front'],
  timed_publication: [],
} as const satisfies ConditionalEngineering;
const pv = {
  ...common,
  kind: 'pv_voltage',
  path_id: 'convert',
  input_port_id: 'pv',
  battery_port_id: 'battery',
  maximum_voc_v: 75,
  maximum_isc_a: 15,
  rated_output_a: 15,
  startup_offset_v: 5,
  running_offset_v: 1,
  recovery_offset_v: 5,
  nominal_power: [
    { battery_class_v: 12, power_w: 220 },
    { battery_class_v: 24, power_w: 440 },
  ],
} as const satisfies ConditionalEngineering;
const bank = {
  ...common,
  kind: 'battery_bank',
  dc_class_v: 24,
  continuous_discharge_a: 120,
  peak_discharge_a: 200,
  peak_duration_s: 60,
  recommended_charge_a: 50,
  max_series: 2,
  max_parallel: 4,
  observations: ['Separate fictional limits.'],
} as const satisfies ConditionalEngineering;
const source = [
  {
    id: 'manufacturer.manual',
    content_hash: 'sha256:' + 'a'.repeat(64),
    fact_ids: ['fixture.contact'],
  },
];
const circuitAssumption = {
  id: 'fitted',
  origin: 'project' as const,
  statement: 'Synthetic circuit measurements for this exact graph.',
};
const binding = (id: string, instance_id: string, port_id: string, domain_id: string) => ({
  id,
  instance_id,
  port_id,
  domain_id,
});
const base = {
  architecture: {
    installation: {
      id: 'fixture.installation',
      name: 'Fitted circuit',
      status: 'selected',
      schema_version: '1.0.0',
      component_instances: [],
    },
    power_topology: { domains: [], bindings: [], edges: [] },
  },
  requirements: {
    id: 'fixture.requirements',
    house_domain_id: 'house',
    supplies: [],
    battery_banks: [],
    load_states: [],
  },
  assumptions: [circuitAssumption],
} as const satisfies WholeSystemEvaluationInput;

function phase3Contact(
  config: string,
  amps: number,
  volts: number,
  damaged?:
    'wire' | 'size' | 'torque' | 'endpoint' | 'conflict' | 'overlarge' | 'legacy_gauge' | 'double',
) {
  const { findings } = fittedContact(config, amps, volts, damaged);
  return findings;
}

function fittedContact(
  config: string,
  amps: number,
  volts: number,
  damaged?: Parameters<typeof phase3Contact>[3],
  admitted?: ComponentLibraryRecord,
) {
  const product =
    admitted ??
    verifySyntheticRecord({
      id: 'fixture.conditional-contact',
      manufacturer: 'Publisher',
      model: 'Model',
      product_role: 'disconnect',
      verification_status: 'verified',
      source_refs: source,
      conditional_engineering: contact,
      ports: ['p1', 'p2'].map((id) => ({ id, domain: 'dc', direction: 'bidirectional' })),
      capabilities: [{ id: 'passive', type: 'distribution', port_ids: ['p1', 'p2'] }],
      connection_points: ['point.a', 'point.b'].map((id) => ({ id })),
      physical_connection_model: {
        version: 'physical-connection-model.v1',
        terminals: ['point.a', 'point.b'].map((point_id) => ({
          point_id,
          label: null,
          conductor: 'switch_contact',
          source_fact_ids: ['fixture.contact'],
        })),
        groups: [
          {
            id: 'side.a',
            domain: 'dc',
            port_id: 'p1',
            terminal_ids: ['point.a'],
            source_fact_ids: ['fixture.contact'],
          },
          {
            id: 'side.b',
            domain: 'dc',
            port_id: 'p2',
            terminal_ids: ['point.b'],
            source_fact_ids: ['fixture.contact'],
          },
        ],
      },
      conductive_relationships: [
        {
          id: 'contact',
          participants: ['point.a', 'point.b'].map((id) => ({ id, kind: 'connection_point' })),
          constraints: [
            {
              id: 'max',
              domain: 'dc',
              quantity: 'voltage',
              kind: 'absolute_maximum',
              unit: 'V',
              value: 48,
            },
          ],
        },
      ],
      switching: {
        controlled_relationship_ids: ['contact'],
        configurations: [
          { id: 'closed', label: 'ON', active_relationship_ids: ['contact'] },
          { id: 'open', label: 'OFF', active_relationship_ids: [] },
        ],
      },
    } as const);
  const protector = verifySyntheticRecord({
    id: 'fixture.conditional-fuse',
    manufacturer: 'Publisher',
    model: 'Fuse',
    verification_status: 'verified',
    product_role: 'fuse',
    ports: ['p1', 'p2'].map((id) => ({
      id,
      domain: 'dc',
      direction: 'bidirectional',
      voltage_v: 24,
    })),
    conductive_relationships: [
      { id: 'fuse', participants: ['p1', 'p2'].map((id) => ({ id, kind: 'port' })) },
    ],
  } as const);
  const request = {
    ...base,
    architecture: {
      installation: {
        ...base.architecture.installation,
        component_instances: [
          { id: 'switch', component_id: product.id, status: 'selected' },
          { id: 'fuse', component_id: protector.id, status: 'selected' },
        ],
      },
      power_topology: {
        domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 24 }],
        bindings: [
          binding('s1', 'switch', 'p1', 'house'),
          binding('s2', 'switch', 'p2', 'house'),
          binding('f1', 'fuse', 'p1', 'house'),
          binding('f2', 'fuse', 'p2', 'house'),
        ],
        edges: [
          { id: 'lead.in', kind: 'wire', from: 'house', to: 's1' },
          {
            id: 'sw',
            kind: 'conductive',
            from: 's1',
            to: 's2',
            relationship_id: 'contact',
            instance_id: 'switch',
            switching_configuration_id: config,
            contact_operating_point: {
              maximum_voltage_v: volts,
              maximum_continuous_current_a: amps,
              assumption_id: 'fitted',
              continuous_rating_applicability: 'confirmed',
              fitted_basis: {
                instance_id: 'switch',
                relationship_id: 'contact',
                configuration_id: config,
                mounting: 'front',
                terminals: [
                  {
                    binding_id: 's1',
                    point_id: 'point.a',
                    wire_edge_ids: ['lead.in'],
                    wire_awgs: ['4/0'],
                    torque_nm: 13.56,
                    terminal_stack: contact.terminal_stack,
                  },
                  {
                    binding_id: damaged === 'endpoint' ? 'other' : 's2',
                    point_id: 'point.b',
                    wire_edge_ids: ['lead'],
                    ...(damaged === 'wire'
                      ? {}
                      : {
                          wire_awgs: [
                            ...(damaged === 'double' ? ['4/0'] : []),
                            damaged === 'size' ? '2/0' : damaged === 'overlarge' ? '5/0' : '4/0',
                          ],
                        }),
                    ...(damaged === 'torque' ? {} : { torque_nm: 13.56 }),
                    terminal_stack: contact.terminal_stack,
                  },
                ],
              },
            },
          },
          { id: 'lead', kind: 'wire', from: 's2', to: 'f1' },
          {
            id: 'fuse',
            kind: 'conductive',
            from: 'f1',
            to: 'f2',
            instance_id: 'fuse',
            relationship_id: 'fuse',
          },
        ],
        fitted_conductors: [
          ['lead.in', 's1', 'point.a', 'house'],
          ['lead', 's2', 'point.b', 'f1'],
        ].map(([wire_edge_id, end, point_id, other]) => {
          const outbound = end === 's2';
          const gauge =
            outbound && (damaged === 'size' || damaged === 'conflict')
              ? '2/0'
              : outbound && damaged === 'overlarge'
                ? '5/0'
                : '4/0';
          return {
            wire_edge_id: wire_edge_id!,
            outgoing: {
              material: 'copper',
              area_mm2: 107,
              length_m: 0.3,
              insulation_type: 'fictional',
              ...(outbound && damaged === 'double' ? { parallel_count: 2 } : {}),
              ...(outbound && damaged === 'wire' ? {} : { size_awg: gauge }),
              ...(outbound && damaged === 'legacy_gauge'
                ? { table_installation: { assumption_id: 'fitted', awg: '0000' } }
                : {}),
            },
            terminations: [
              {
                endpoint_id: end!,
                point_id: point_id!,
                conductor: 'positive' as const,
                mating_verified: true,
                terminal_stack: contact.terminal_stack,
                ...(outbound && damaged === 'torque' ? {} : { torque_nm: 13.56 }),
              },
              { endpoint_id: other!, conductor: 'positive' as const },
            ],
          };
        }),
        installed_circuits: [
          {
            supply_id: 'feed',
            protective_edge_id: 'fuse',
            assumption_id: 'fitted',
            working_voltage_v: { min: 24, max: 24 },
            continuous_load_a: 12,
            maximum_drop_v: 1,
            runs: [],
          },
        ],
      },
    },
    requirements: {
      ...base.requirements,
      supplies: [
        {
          id: 'feed',
          from: 's1',
          to: 'f2',
          edge_ids: ['sw', 'lead', 'fuse'],
          required_power_w: 24,
        },
      ],
    },
  } as const satisfies WholeSystemEvaluationInput;
  const result = evaluateInstalledSystem(request, [
    product,
    protector,
  ] as unknown as ComponentLibraryRecord[]);
  const edge = result.decisions.find((d) => d.id === 'edge:sw')!;
  const zone = result.decisions.find((d) => d.id === 'installed-zone:fuse')!;
  const limit = (
    zone.inputs as { source_side_limits: { owner: string; current_a: number | null }[] }
  ).source_side_limits.find((r) => r.owner === 'sw')!.current_a;
  return { findings: [edge.status, limit], passport: result };
}
describe('conditioned passive contact in Phase 3', () => {
  it('keeps nominal contact ends separate from loss of fitted carry and application overvoltage [contact]', ({
    task,
  }) => {
    const trials = [
      fittedContact('closed', 300, 48, 'torque'),
      fittedContact('closed', 300, 49),
      fittedContact('closed', 300, 48),
    ];
    recordProof(
      task,
      'contact',
      trials.flatMap(({ passport }, i) =>
        passport.decisions
          .filter((d) => ['binding:s1', 'binding:s2', 'edge:sw'].includes(d.id))
          .map((d) => ({
            id: d.id,
            result: d.status,
            scenario: ['missing', 'exceeded', 'restored'][i]!,
            evidence: [d.code, passport.passport_digest],
          })),
      ),
    );
    expect(phase3Contact('closed', 300, 48, 'torque')[0]).toBe('unresolved');
    expect(phase3Contact('closed', 300, 49)[0]).toBe('blocked');
    expect(phase3Contact('closed', 300, 48)[0]).toBe('satisfied');
  });
  it('uses a verified ordinary contact publication for the fitted carry and conductor count', async () => {
    const rows = [
      ['DC bidirectional power port p1', '12 to 48 VDC'],
      ['DC bidirectional power port p2', '12 to 48 VDC'],
      ['Connection point point.a on port p1', 'Field conductor terminal'],
      ['Connection point point.b on port p2', 'Field conductor terminal'],
      ['Terminal point.a: conductor role', 'Switch contact'],
      ['Terminal point.b: conductor role', 'Switch contact'],
      ['Conductive contact contact', 'Connection point point.a to connection point point.b'],
      ['Conductive contact contact: maximum DC voltage', '48 VDC'],
      ['Switch controlled contacts', 'contact'],
      ['Switch position closed', 'contact'],
      ['Switch position open', 'None'],
      ['Contact carry contact: continuous current', '300 A'],
      ['Contact carry contact: cable for full rating', '4/0 AWG'],
      ['Contact carry contact: largest conductor', '4/0 AWG'],
      ['Contact carry contact: conductors at each terminal', '1 conductor'],
      ['Contact carry contact: tightening torque', '13.56 N·m'],
      ['Contact carry contact: terminal stack', 'Lug > lock washer > nut'],
      ['Contact carry contact: mounting positions', 'Front'],
      ['Contact carry contact: intermittent duty', '440 A for 120 s'],
      ['Contact carry contact: cranking duty', '760 A for 15 s'],
    ] as const;
    const prepared = await prepareHtmlProduct(
      'Marsh Rotary Isolator',
      'MC-300',
      rows,
      'Fictional Marsh Controls',
      'metadata',
      'engineering-ingestion-contract.v4',
    );
    // Keep the v4 full composition and its authority as an independent control.
    const partial = await prepareHtmlProduct(
      'Marsh Rotary Isolator',
      'MC-300',
      rows.filter(([label]) => !label.endsWith('torque')),
      'Fictional Marsh Controls',
    );
    const preview = partial.bridge.candidate?.component_data.conditional_engineering;
    expect(preview).toMatchObject({ kind: 'contact_carry', continuous_a: 300 });
    expect(preview).not.toHaveProperty('torque_nm');
    const partialRoot = await mkdtemp(join(tmpdir(), 'partial-contact-source-'));
    try {
      const records = await admitTestProduct(partial, partialRoot, {
        approved_fields: [
          'ports',
          'connection_points',
          'physical_connection_model',
          'conductive_relationships',
          'switching',
          'conditional_engineering',
        ],
        category: 'switch',
        product_role: 'disconnect',
      });
      expect(fittedContact('closed', 300, 48, undefined, records.verified).findings).toEqual([
        'unresolved',
        null,
      ]);
      expect(fittedContact('closed', 301, 48, undefined, records.verified).findings).toEqual([
        'blocked',
        null,
      ]);
    } finally {
      await rm(partialRoot, { recursive: true });
    }
    const root = await mkdtemp(join(tmpdir(), 'fitted-contact-source-'));
    try {
      const { verified, unverified, review } = await admitTestProduct(prepared, root, {
        approved_fields: [
          'ports',
          'connection_points',
          'physical_connection_model',
          'conductive_relationships',
          'switching',
          'conditional_engineering',
        ],
        category: 'switch',
        product_role: 'disconnect',
      });
      const installed = fittedContact('closed', 300, 48, undefined, verified);
      const wrongCable = fittedContact('closed', 300, 48, 'size', verified);
      const wrongCount = fittedContact('closed', 300, 48, 'double', verified);
      const overCurrent = fittedContact('closed', 301, 48, undefined, verified);
      const overVoltage = fittedContact('closed', 300, 49, undefined, verified);
      const pending = fittedContact('closed', 300, 48, undefined, unverified);
      expect(installed.findings).toEqual(['satisfied', 300]);
      expect(wrongCount.findings).toEqual(['unresolved', null]);
      expect(wrongCable.findings).toEqual(['unresolved', null]);
      expect(overCurrent.findings).toEqual(['blocked', 300]);
      expect(overVoltage.findings[0]).toBe('blocked');
      expect(pending.findings).toEqual(['unresolved', null]);
      captureEngineeringProof('ordinary-fitted-contact-carry', {
        review,
        source: rows,
        supported: installed,
        wrong_cable: wrongCable.findings,
        wrong_count: wrongCount.findings,
        over_current: overCurrent.findings,
        over_voltage: overVoltage.findings,
        unverified: pending.findings,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });
  it('uses the same evidence for the installed operating point and protection exposure', () => {
    expect(phase3Contact('closed', 300, 48)).toEqual(['satisfied', 300]);
    expect(phase3Contact('closed', 300, 48, 'legacy_gauge')).toEqual(['satisfied', 300]);
    for (const reason of ['wire', 'size', 'torque', 'endpoint'] as const)
      expect(phase3Contact('closed', 300, 48, reason)).toEqual(['unresolved', null]);
  });
  it('retains independent voltage and switch state enforcement', () => {
    expect(phase3Contact('closed', 301, 48)).toEqual(['blocked', 300]);
    expect(phase3Contact('closed', 301, 48, 'wire')).toEqual(['blocked', null]);
    expect(phase3Contact('closed', 50, 48, 'conflict')).toEqual(['blocked', null]);
    expect(phase3Contact('closed', 50, 48, 'overlarge')).toEqual(['blocked', null]);
    expect(phase3Contact('closed', 100, 49, 'wire')).toEqual(['blocked', null]);
    expect(phase3Contact('open', 100, 48)).toEqual(['blocked', null]);
  });
});

describe('battery publication and fitted basis', () => {
  const member = {
    component_id: 'fixture.battery',
    publication_applicability: 'confirmed' as const,
    age_group: 'same lot',
    capacity_ah: 100,
    state_of_charge_percent: 60,
  };
  const basis: InstalledBatteryBasis = {
    assumption_id: 'fitted',
    instance_id: 'bank',
    matched_installation: 'confirmed',
    members: [
      { unit_id: 'a', ...member },
      { unit_id: 'b', ...member },
    ],
  };
  const assembly = (series: number, parallel: number, value?: InstalledBatteryBasis) =>
    batteryAssemblyBasis(bank, 'fixture.battery', 'bank', series, parallel, value);
  it('keeps separate limits without assuming combined arrangements or matching', () => {
    expect(assembly(1, 1)).toBe('satisfied');
    expect(assembly(2, 1, basis)).toBe('satisfied');
    expect(assembly(1, 2, basis)).toBe('satisfied');
    expect(assembly(1, 5)).toBe('blocked');
    expect(assembly(2, 4)).toBe('unresolved');
    expect(assembly(2, 1)).toBe('unresolved');
    expect(
      assembly(2, 1, {
        ...basis,
        members: [basis.members[0]!, { ...basis.members[1]!, age_group: 'other' }],
      }),
    ).toBe('unresolved');
  });
  it('requires the requested axis and duty only and retains adverse ceilings', () => {
    const limited = {
      ...bank,
      max_series: undefined,
      recommended_charge_a: undefined,
      peak_duration_s: undefined,
    };
    expect(batteryAssemblyBasis(limited, 'fixture.battery', 'bank', 1, 1)).toBe('satisfied');
    expect(batteryAssemblyBasis(limited, 'fixture.battery', 'bank', 1, 2, basis)).toBe('satisfied');
    expect(batteryAssemblyBasis(limited, 'fixture.battery', 'bank', 2, 1, basis)).toBe(
      'unresolved',
    );
    expect(batteryAssemblyBasis(limited, 'fixture.battery', 'bank', 2, 5)).toBe('blocked');
    const at = (discharge_a: number, pattern: 'continuous' | 'single_peak') => ({
      ...basis,
      members: [basis.members[0]!],
      duty: { discharge_a, pattern, duration_s: 1, operating_envelope: 'established' as const },
    });
    expect(batteryDischargeBasis(limited, 'fixture.battery', 'bank', at(120, 'continuous'))).toBe(
      'satisfied',
    );
    expect(batteryDischargeBasis(limited, 'fixture.battery', 'bank', at(121, 'continuous'))).toBe(
      'blocked',
    );
    expect(batteryDischargeBasis(limited, 'fixture.battery', 'bank', at(123, 'single_peak'))).toBe(
      'unresolved',
    );
    expect(batteryDischargeBasis(limited, 'fixture.battery', 'bank', at(201, 'single_peak'))).toBe(
      'blocked',
    );
    expect(
      batteryDischargeBasis(
        { ...limited, continuous_discharge_a: undefined },
        'fixture.battery',
        'bank',
        at(1, 'continuous'),
      ),
    ).toBe('unresolved');
  });
  it('does not use timed peak as continuous or repetitive authorization', () => {
    const discharge = (
      pattern: 'continuous' | 'single_peak' | 'repeated_peak',
      duration_s: number,
    ) =>
      batteryDischargeBasis(bank, 'fixture.battery', 'bank', {
        ...basis,
        members: [basis.members[0]!],
        duty: { discharge_a: 200, duration_s, pattern, operating_envelope: 'established' },
      });
    expect(discharge('continuous', 60)).toBe('blocked');
    expect(discharge('single_peak', 60)).toBe('satisfied');
    expect(discharge('single_peak', 61)).toBe('blocked');
    expect(discharge('repeated_peak', 60)).toBe('unresolved');
    expect(batteryDischargeBasis(bank, 'fixture.battery', 'bank')).toBe('unresolved');
  });
});
describe('retail PV controller predicates', () => {
  const exact = {
    instance_id: 'controller',
    pv_binding_id: 'pv-bind',
    battery_binding_id: 'bat-bind',
  };
  const point: InstalledPvVoltage = {
    ...exact,
    assumption_id: 'fitted',
    regime: 'startup',
    terminal_battery_v: 28,
    cold_array_voc_v: 74,
    array_isc_a: 12,
    battery_class_v: 24,
    available_pv_w: 500,
    requested_output_a: 15,
  };
  const testPoint = (p: Partial<InstalledPvVoltage>) =>
    evaluatePvVoltageBasis(pv, { ...point, ...p }, exact);
  it('distinguishes strict startup, inclusive running and separate recovery', () => {
    expect(testPoint({ terminal_pv_v: 32 }).voltage).toBe('blocked');
    expect(testPoint({ terminal_pv_v: 33 }).voltage).toBe('blocked');
    expect(testPoint({ terminal_pv_v: 34 }).voltage).toBe('satisfied');
    expect(testPoint({ terminal_pv_v: 29, regime: 'running' }).voltage).toBe('satisfied');
    expect(testPoint({ terminal_pv_v: 33, terminal_battery_v: undefined }).voltage).toBe(
      'unresolved',
    );
    expect(testPoint({ terminal_pv_v: 33, regime: undefined }).voltage).toBe('unresolved');
    expect(testPoint({ terminal_pv_v: 70, regime: 'overvoltage_recovery' }).voltage).toBe(
      'satisfied',
    );
    expect(testPoint({ terminal_pv_v: 71, regime: 'overvoltage_recovery' }).voltage).toBe(
      'blocked',
    );
  });
  it('keeps clipping independent from hard maximum and rejects cross-instance witnesses', () => {
    expect(testPoint({ terminal_pv_v: 35, cold_array_voc_v: 76, array_isc_a: 16 })).toMatchObject({
      voltage: 'satisfied',
      voc: 'blocked',
      isc: 'blocked',
      clipping_reference_w: 440,
      available_above_nominal: true,
    });
    expect(testPoint({ battery_class_v: 12 }).clipping_reference_w).toBe(220);
    expect(testPoint({ battery_class_v: 48 }).battery_class).toBe('blocked');
    expect(
      evaluatePvVoltageBasis(pv, point, { ...exact, battery_domain_nominal_v: 12 }).battery_class,
    ).toBe('blocked');
    expect(testPoint({ pv_binding_id: 'another-pv' }).voltage).toBe('unresolved');
  });
  it('separates recovery, charge-power availability, and operating versus full-output environments', () => {
    const rule = {
      ...pv,
      rated_output_conditions: {
        operating_min_c: -30,
        operating_max_c: 60,
        operating_max_altitude_m: 5000,
        full_output_max_c: 40,
        full_output_max_altitude_m: 2000,
      },
    };
    const witnessed = (patch: Partial<InstalledPvVoltage>) =>
      evaluatePvVoltageBasis(
        rule,
        {
          ...point,
          regime: 'overvoltage_recovery',
          terminal_pv_v: 34,
          recovery_to: 'startup',
          fault_present: false,
          output_enabled: true,
          ambient_temperature_c: 40,
          altitude_m: 2000,
          available_pv_w: 500,
          conversion_efficiency_fraction: 0.9,
          ...patch,
        },
        exact,
      );
    expect(witnessed({ terminal_pv_v: 1 })).toMatchObject({
      fault_clearance: 'satisfied',
      operation: 'blocked',
    });
    expect(
      witnessed({
        terminal_pv_v: 1,
        requested_output_a: 0,
        fault_present: true,
        output_enabled: false,
      }),
    ).toMatchObject({ fault_clearance: 'satisfied', operation: 'satisfied' });
    expect(witnessed({ terminal_pv_v: 33 })).toMatchObject({
      fault_clearance: 'satisfied',
      operation: 'blocked',
    });
    expect(witnessed({})).toMatchObject({
      operation: 'satisfied',
      available_power: 'satisfied',
      full_output_applicability: 'satisfied',
    });
    expect(witnessed({ regime: undefined }).operation).toBe('unresolved');
    expect(witnessed({ terminal_pv_v: undefined }).operation).toBe('unresolved');
    expect(witnessed({ terminal_pv_v: 76 }).voc).toBe('blocked');
    expect(witnessed({ available_pv_w: 419 }).available_power).toBe('blocked');
    expect(witnessed({ ambient_temperature_c: 41, requested_output_a: 5 })).toMatchObject({
      output: 'satisfied',
      full_output_applicability: 'unresolved',
      absolute_environment: 'satisfied',
    });
    expect(witnessed({ altitude_m: 2001 }).full_output_applicability).toBe('unresolved');
    expect(witnessed({ ambient_temperature_c: 61 }).absolute_environment).toBe('blocked');
    expect(witnessed({ altitude_m: 5001 }).absolute_environment).toBe('blocked');
    expect(witnessed({ ambient_temperature_c: undefined, requested_output_a: 16 }).output).toBe(
      'blocked',
    );
    expect(witnessed({ configured_output_limit_a: 10 }).output).toBe('blocked');
  });
});

it('evaluates the exact startup witness on the ordinary Phase 3 conversion path', () => {
  const product = verifySyntheticRecord({
    id: 'fixture.conditioned-pv',
    manufacturer: 'Publisher',
    model: 'Model',
    product_role: 'solar_charge_controller',
    verification_status: 'verified',
    source_refs: source,
    conditional_engineering: pv,
    ports: [
      { id: 'pv', domain: 'dc', direction: 'input' },
      { id: 'battery', domain: 'dc', direction: 'output' },
    ],
    capabilities: [{ id: 'charging', type: 'solar_energy_conversion' }],
    power_paths: [
      { id: 'convert', from_port: 'pv', to_port: 'battery', capability_id: 'charging' },
    ],
  } as const);
  const usage = (terminal_pv_v: number, cold_array_voc_v: number, witnessAssumption = 'fitted') => {
    const request = {
      ...base,
      architecture: {
        installation: {
          ...base.architecture.installation,
          component_instances: [{ id: 'charger', component_id: product.id, status: 'selected' }],
        },
        power_topology: {
          domains: [
            { id: 'array', kind: 'pv_dc' },
            { id: 'house', kind: 'dc', nominal_voltage_v: 24 },
          ],
          bindings: [
            binding('array.connection', 'charger', 'pv', 'array'),
            binding('battery.connection', 'charger', 'battery', 'house'),
          ],
          edges: [
            {
              id: 'mppt.edge',
              kind: 'power_path',
              from: 'array.connection',
              to: 'battery.connection',
              power_path_id: 'convert',
              instance_id: 'charger',
              pv_voltage_basis: {
                assumption_id: witnessAssumption,
                instance_id: 'charger',
                pv_binding_id: 'array.connection',
                battery_binding_id: 'battery.connection',
                regime: 'startup',
                fault_present: false,
                output_enabled: true,
                terminal_pv_v,
                terminal_battery_v: 28,
                cold_array_voc_v,
                array_isc_a: 10,
                battery_class_v: 24,
                requested_output_a: 12,
              },
            },
          ],
        },
      },
    } as const satisfies WholeSystemEvaluationInput;
    return evaluateInstalledSystem(request, [product as unknown as ComponentLibraryRecord])
      .decisions.filter((d) => d.id.startsWith('pv-publication:mppt.edge:'))
      .map((d) => [d.id.split(':').at(-1), d.status]);
  };
  expect(Object.fromEntries(usage(33, 74))).toMatchObject({
    operating_state: 'blocked',
    cold_voc: 'satisfied',
  });
  expect(Object.fromEntries(usage(34, 76))).toMatchObject({
    operating_state: 'satisfied',
    cold_voc: 'blocked',
  });
  expect(Object.fromEntries(usage(34, 74, 'unbound'))).toEqual({
    operating_state: 'unresolved',
    absolute_environment: 'satisfied',
    full_output_applicability: 'unresolved',
    available_power: 'unresolved',
    cold_voc: 'unresolved',
    short_circuit_current: 'unresolved',
    charge_current: 'unresolved',
    battery_class: 'unresolved',
  });
});

it('preserves one-unit nominal energy while a separate peak applicability decision is held', () => {
  const product = verifySyntheticRecord({
    id: 'fixture.bank',
    manufacturer: 'Publisher',
    model: 'Model',
    product_role: 'battery',
    verification_status: 'verified',
    source_refs: source,
    conditional_engineering: bank,
    electrical: { nominal_voltage_v: 25.6 },
    battery: { nominal_capacity_ah: 100, nominal_energy_wh: 2560 },
    capabilities: [{ id: 'energy_storage', type: 'energy_storage' }],
    ports: [{ id: 'dc', domain: 'dc', direction: 'bidirectional' }],
  } as const);
  const request = {
    ...base,
    architecture: {
      installation: {
        ...base.architecture.installation,
        component_instances: [{ id: 'bank', component_id: product.id, status: 'selected' }],
      },
      power_topology: {
        domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 24 }],
        bindings: [],
        edges: [],
      },
    },
    requirements: {
      ...base.requirements,
      battery_banks: [
        {
          id: 'unit',
          instance_id: 'bank',
          domain_id: 'house',
          series_count: 1,
          parallel_count: 1,
          fitted_basis: {
            assumption_id: 'fitted',
            instance_id: 'bank',
            members: [{ unit_id: 'unknown-unit', component_id: product.id }],
            duty: { discharge_a: 200, pattern: 'single_peak', duration_s: 60 },
          },
        },
      ],
    },
  } as const satisfies WholeSystemEvaluationInput;
  const passport = evaluateInstalledSystem(request, [product as unknown as ComponentLibraryRecord]);
  expect(passport.decisions.find((d) => d.id === 'bank:unit')?.status).toBe('satisfied');
  expect(passport.decisions.find((d) => d.id === 'bank-discharge:unit')?.status).toBe('unresolved');
});

it('rejects an observed battery current below the calculated production route demand', () => {
  const product = verifySyntheticRecord({
    id: 'fixture.routed-bank',
    manufacturer: 'Publisher',
    model: 'Model',
    product_role: 'battery',
    verification_status: 'verified',
    source_refs: source,
    conditional_engineering: bank,
    electrical: { nominal_voltage_v: 25.6 },
    battery: { nominal_capacity_ah: 100, nominal_energy_wh: 2560 },
    capabilities: [{ id: 'energy_storage', type: 'energy_storage' }],
    ports: [{ id: 'dc', domain: 'dc', direction: 'bidirectional', voltage_v: 24 }],
  } as const);
  const request = {
    ...base,
    architecture: {
      installation: {
        ...base.architecture.installation,
        component_instances: [{ id: 'bank', component_id: product.id, status: 'selected' }],
      },
      power_topology: {
        domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 24 }],
        bindings: [binding('bank.connection', 'bank', 'dc', 'house')],
        edges: [{ id: 'battery.wire', kind: 'wire', from: 'bank.connection', to: 'load' }],
      },
    },
    requirements: {
      ...base.requirements,
      supplies: [
        {
          id: 'feed',
          from: 'bank.connection',
          to: 'load',
          edge_ids: ['battery.wire'],
          required_power_w: 240,
        },
      ],
      project_demands: [
        {
          id: 'load',
          domain_id: 'house',
          required_power_w: 240,
          provenance: { requirement_id: 'load', pointer: '/loads' },
        },
      ],
      operating_point: {
        version: 'engineering-operating-point.v1',
        coincident_load_ids: ['load'],
        external_supplies: [],
      },
      battery_banks: [
        {
          id: 'unit',
          instance_id: 'bank',
          domain_id: 'house',
          series_count: 1,
          parallel_count: 1,
          fitted_basis: {
            assumption_id: 'fitted',
            instance_id: 'bank',
            members: [
              {
                unit_id: 'single',
                component_id: product.id,
                publication_applicability: 'confirmed',
              },
            ],
            duty: { discharge_a: 8, pattern: 'continuous', operating_envelope: 'established' },
          },
        },
      ],
    },
  } as const satisfies WholeSystemEvaluationInput;
  const passport = evaluateInstalledSystem(request, [product as unknown as ComponentLibraryRecord]);
  expect(passport.decisions.find((d) => d.id === 'bank-discharge:unit')).toMatchObject({
    status: 'blocked',
    inputs: { witness_understates_demand: true, routed_discharge: { amps: 10 } },
  });
});

it('does not allow a PV operating witness to override a bound voltage and calculated current', async () => {
  const { createInstalledSystemContext } = await import('../src/installed-system-context.js');
  const { reconcilePvPoint } = await import('../src/installed-pv-reconciliation.js');
  const context = createInstalledSystemContext(base, []);
  const edge = {
    id: 'mppt.path',
    kind: 'power_path' as const,
    power_path_id: pv.path_id,
    instance_id: 'mppt',
    from: 'pv.input',
    to: 'battery.output',
    pv_voltage_basis: {
      instance_id: 'mppt',
      pv_binding_id: 'pv.input',
      battery_binding_id: 'battery.output',
      assumption_id: 'fitted',
      regime: 'startup' as const,
      terminal_pv_v: 34,
      terminal_battery_v: 28,
      cold_array_voc_v: 74,
      array_isc_a: 10,
      battery_class_v: 24,
    },
  };
  const proof = reconcilePvPoint(context, edge, {
    observed_pv_terminal_v: 32,
    observed_battery_terminal_v: 28,
    maximum_calculated_voc_v: 76,
    calculated_array_isc_a: 16,
  });
  expect(proof.conflict).toBe(true);
  expect(evaluatePvVoltageBasis(pv, proof.point, edge.pv_voltage_basis)).toMatchObject({
    voltage: 'blocked',
    voc: 'blocked',
    isc: 'blocked',
  });
});
