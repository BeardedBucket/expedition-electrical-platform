import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recordProof } from '../../../scripts/architecture-proof.js';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import { completeSyntheticEnergyFixture } from './fixtures/operational-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import {
  createProjectPolicyAuthority,
  evaluateInstalledSystem,
  parseEngineeringPassport,
  passportDigest,
  serializeEngineeringPassport,
  type ProjectPolicyAuthority,
} from '../src/engineering-passport.js';
import { evaluateDiscreteProtection } from '../src/discrete-protection-selection.js';
import {
  validateComponentLibraryRecord,
  type ComponentLibraryRecord,
} from '../src/component-library.js';
import type {
  CircuitProtectionSpecification,
  ConductorLeg,
  InstalledCircuitWitness,
  InterruptingApplication,
  TerminalRating,
} from '../src/installed-circuit.js';
import type { PhysicalConductor } from '../src/physical-connections.js';
import type { WholeSystemEvaluationInput } from '../src/engineering-passport-contracts.js';
import type { ProjectDefaultPolicy, StandardsPlan } from '../src/standards-policy-contract.js';
import { electricalStandardsRegistry } from '../src/standards-policy.js';
import { projectProtectionTopology } from '../src/authored-protection.js';
import type { SourceGroundedDraft } from '../src/source-grounded-draft.js';
import { terminalRatingBasis } from '../src/terminal-rating-applicability.js';

type Mutable<T> = T extends readonly (infer V)[]
  ? Mutable<V>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

function syntheticOwnerAuthority(policy: ProjectDefaultPolicy) {
  if (policy.activation.state !== 'owner_authorized') throw Error('Expected synthetic decision');
  return createProjectPolicyAuthority({
    deployment_id: 'isolated-protection-fixture',
    installation: policy.installation,
    approval: {
      policy_id: policy.id,
      version: policy.version,
      digest: passportDigest(policy),
      owner: policy.activation.owner,
      decision_id: policy.activation.decision_id,
    },
  });
}

function fixture(
  domain: 'dc' | 'ac' = 'dc',
  style: 'fuse' | 'breaker' = 'fuse',
  standards?: StandardsPlan,
  projectDefault?: ProjectDefaultPolicy,
) {
  const base = completeSyntheticEnergyFixture(2, 60, 100, 24, undefined, standards, projectDefault);
  const input = structuredClone(base.handoff.input) as Mutable<WholeSystemEvaluationInput>;
  const catalog = structuredClone(base.handoff.catalog) as Mutable<ComponentLibraryRecord>[];
  const topology = input.architecture.power_topology;
  const voltage = domain === 'dc' ? 24 : 120;
  const positive = domain === 'dc' ? 'positive' : 'ac_line';
  const negative = domain === 'dc' ? 'negative' : 'ac_neutral';
  const source = ['fixture.manual'];
  const ambient = { min: 0, max: 40 };
  const bounds = { min: voltage - 2, max: voltage + 3 };
  const qualification = (min: number, max: number) => ({
    prospective_a: { min, max },
    voltage_v: bounds,
    ...(domain === 'dc'
      ? { dc_time_constant_ms: { min: 0, max: 5 } }
      : { ac_power_factor: { min: 0.7, max: 1 } }),
  });
  const application: Mutable<InterruptingApplication> = {
    source_ref_ids: source,
    domain,
    ambient_c: ambient,
    working_voltage_v: bounds.max,
    continuous_a: 10,
    standard: 'Synthetic qualified application',
    ...(domain === 'ac' ? { frequency_hz: { min: 59, max: 61 }, phases: 1 } : {}),
    use: 'primary',
    interruption: qualification(100, 800),
    total_clearing: { ...qualification(100, 600), maximum_s: 0.015, maximum_a2s: 150 },
    overload_clearing: { ...qualification(12, 100), maximum_s: 1, maximum_a2s: 120 },
    ride_through: { tested_current_a: { min: 10, max: 16 }, minimum_s: 0.04 },
    ...(style === 'breaker'
      ? {
          breaker: {
            poles_in_series: domain === 'dc' ? 2 : 1,
            direction: 'line_to_load',
            line_port_id: 'line',
            ...(domain === 'dc' ? { polarity: 'positive' } : {}),
          },
        }
      : {}),
  };
  const terminal: Mutable<TerminalRating> = {
    source_ref_ids: source,
    ambient_c: ambient,
    materials: ['copper'],
    area_mm2: { min: 1.5, max: 6 },
    insulation_types: ['fixture-insulation'],
    torque_nm: { min: 1, max: 2 },
    rating_temperature_c: 75,
    maximum_temperature_c: 90,
    mating_family: 'fixture-lug',
    working_voltage_v: bounds.max,
    domain,
    withstand_a2s: 500,
    continuous_a: 15,
  };
  const equipment = (
    key: string,
    entries: Record<string, PhysicalConductor>,
    extra?: Partial<ComponentLibraryRecord>,
  ) => {
    const record: ComponentLibraryRecord = {
      id: 'fixture.' + key,
      manufacturer: 'Synthetic protection fixtures',
      model: key,
      category: 'other',
      verification_status: 'verified',
      source_refs: [
        {
          id: source[0]!,
          uri: 'https://example.test/protection-fixture',
          fact_ids: ['fixture.terminals'],
        },
      ],
      ports: Object.keys(entries).map((id) => ({
        id,
        domain,
        direction: 'bidirectional',
        voltage_v: voltage,
        ...(domain === 'ac' ? { frequency_hz: 60 } : {}),
      })),
      connection_points: Object.keys(entries).map((id) => ({
        id,
        port_id: id,
        termination_rating: terminal,
      })),
      physical_connection_model: {
        version: 'physical-connection-model.v1',
        terminals: Object.entries(entries).map(([point_id, conductor]) => ({
          point_id,
          conductor,
          label: point_id,
          source_fact_ids: ['fixture.terminals'],
        })),
        groups: Object.keys(entries).map((port_id) => ({
          id: port_id,
          domain,
          port_id,
          terminal_ids: [port_id],
          source_fact_ids: ['fixture.terminals'],
        })),
      },
      ...extra,
    };
    return structuredClone(record) as Mutable<ComponentLibraryRecord>;
  };
  const device = equipment(
    'protective-device',
    { line: positive, load: positive },
    {
      product_role: style,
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
            id: 'branch',
            function: 'overcurrent',
            application: 'external_circuit',
            target: { kind: 'conductive_relationship', id: 'series' },
          },
        ],
      },
      circuit_protection: {
        kind: style,
        protection_id: 'branch',
        ...(style === 'fuse' ? { form_factor: 'fixture-ferrule' } : {}),
        applications: [application],
      },
    },
  );
  const holder = equipment(
    'holder',
    { line: positive, load: positive },
    {
      circuit_protection: {
        kind: 'fuse_holder',
        form_factor: 'fixture-ferrule',
        assemblies: [
          {
            source_ref_ids: source,
            domain,
            ambient_c: ambient,
            working_voltage_v: bounds.max,
            continuous_a: 12,
            standard: 'Synthetic approved assembly',
            ...(domain === 'ac' ? { frequency_hz: { min: 59, max: 61 }, phases: 1 } : {}),
            fuse_component_id: device.id,
            assembly_sccr_a: 700,
            short_circuit: qualification(100, 700),
            mounting: 'fixture-mounted',
            occupied_poles: 1,
            termination: terminal,
          },
        ],
      },
    },
  );
  const sink = equipment('sink', { input: positive, return: negative });
  const upstream = equipment('upstream', { return: negative, feed: positive });
  const operatingVoltage = { min: voltage - 8, max: bounds.max };
  upstream.ports!.find((p) => p.id === 'feed')!.circuit_operating_envelopes = [
    {
      id: 'supply',
      use: 'source',
      source_ref_ids: source,
      voltage_v: operatingVoltage,
      continuous_a: 20,
    },
  ];
  sink.ports!.find((p) => p.id === 'input')!.circuit_operating_envelopes = [
    {
      id: 'demand',
      use: 'load',
      source_ref_ids: source,
      voltage_v: operatingVoltage,
      continuous_a: 4,
    },
  ];
  const added = [device, sink, upstream, ...(style === 'fuse' ? [holder] : [])];
  for (const c of added) {
    const instance = c.id.slice('fixture.'.length);
    input.architecture.installation.component_instances!.push({
      id: instance,
      component_id: c.id,
      status: 'selected',
    });
    for (const port of c.ports ?? [])
      topology.bindings.push({
        id: instance + '.' + port.id,
        instance_id: instance,
        port_id: port.id,
        domain_id: 'fitted',
      });
  }
  topology.domains.push({
    id: 'fitted',
    kind: domain,
    nominal_voltage_v: voltage,
    ...(domain === 'ac' ? { frequency_hz: 60 } : {}),
  });
  topology.edges.push(
    { id: 'source-feed', kind: 'wire', from: 'fitted', to: 'upstream.feed' },
    { id: 'line-feed', kind: 'wire', from: 'upstream.feed', to: 'protective-device.line' },
    {
      id: 'protect',
      kind: 'conductive',
      instance_id: 'protective-device',
      relationship_id: 'series',
      from: 'protective-device.line',
      to: 'protective-device.load',
    },
    { id: 'protected-wire', kind: 'wire', from: 'protective-device.load', to: 'sink.input' },
  );
  input.requirements.supplies.push({
    id: 'fitted-branch',
    from: 'fitted',
    to: 'sink.input',
    edge_ids: ['source-feed', 'line-feed', 'protect', 'protected-wire'],
    required_power_w: 60,
  });
  input.assumptions.push({
    id: 'circuit-design',
    origin: 'project',
    statement:
      'Synthetic fitted assembly, exact thermal/routing basis, explicitly traced discrete return, and separately bounded loop fault current.',
  });
  const leg: Mutable<ConductorLeg> = {
    material: 'copper',
    area_mm2: 2.5,
    length_m: 3,
    insulation_type: 'fixture-insulation',
    insulation_voltage_v: 300,
    conductor_temperature_c: 40,
    resistance: {
      assumption_id: 'circuit-design',
      reference_temperature_c: 20,
      resistivity_ohm_mm2_per_m: 0.018,
      temperature_coefficient_per_c: 0.004,
    },
    ...(domain === 'ac' ? { ac_impedance_ohm_per_m: 0.009 } : {}),
    thermal: {
      assumption_id: 'circuit-design',
      ambient_c: 25,
      routing: 'individually routed',
      bundle_size: 1,
      terminal_temperature_basis_c: 75,
      ampacity_a: 15,
      maximum_clearing_s: 2,
      withstand_a2s: 500,
    },
  };
  const end = (
    endpoint_id: string,
    point_id: string,
    conductor: typeof positive | typeof negative,
  ) => ({
    endpoint_id,
    point_id,
    conductor,
    torque_nm: 1.5,
    mating_family: 'fixture-lug',
    mating_verified: true,
  });
  const circuit: Mutable<InstalledCircuitWitness> = {
    supply_id: 'fitted-branch',
    protective_edge_id: 'protect',
    assumption_id: 'circuit-design',
    working_voltage_v: bounds,
    ambient_c: 25,
    continuous_load_a: 5,
    maximum_drop_v: 0.3,
    sizing: {
      ...(standards ? { standards_circuit_id: standards.circuits[0]!.id } : {}),
      coverage_assumption_id: 'circuit-design',
      backfeed: 'excluded',
      cases: [
        {
          id: 'normal',
          direction: 'forward',
          sources: [{ binding_id: 'upstream.feed', envelope_id: 'supply' }],
          loads: [{ binding_id: 'sink.input', envelope_id: 'demand' }],
        },
      ],
    },
    preferred_current_headroom_fraction: 0.6,
    fault: {
      prospective_a: { min: 150, max: 500 },
      maximum_clearing_s: 0.02,
      basis_id: 'circuit-design',
      ...(domain === 'dc' ? { dc_time_constant_ms: 3 } : { ac_power_factor: 0.85 }),
    },
    overload: { current_a: { min: 13, max: 30 }, maximum_clearing_s: 1.2 },
    inrush: { peak_a: 12, duration_s: 0.02 },
    ...(domain === 'ac' ? { ac: { phases: 1, minimum_load_pf: 0.8 } } : {}),
    ...(style === 'breaker'
      ? {
          breaker: {
            poles_in_series: domain === 'dc' ? 2 : 1,
            ...(domain === 'dc' ? { polarity: 'positive' } : {}),
          },
        }
      : { holder: { instance_id: 'holder', mounting: 'fixture-mounted', occupied_poles: 1 } }),
    runs: [
      {
        wire_edge_id: 'protected-wire',
        outgoing: structuredClone(leg),
        return_leg: { ...structuredClone(leg), length_m: 2 },
        return_basis_id: 'circuit-design',
        return_endpoints: ['sink.return', 'upstream.return'],
        return_link_ids: ['fitted-return'],
        terminations: [
          end('protective-device.load', 'load', positive),
          end('sink.input', 'input', positive),
        ],
        return_terminations: [
          end('sink.return', 'return', negative),
          end('upstream.return', 'return', negative),
        ],
      },
    ],
  };
  topology.installed_circuits = [circuit];
  topology.return_links = [
    {
      id: 'fitted-return',
      from: 'sink.return',
      to: 'upstream.return',
      potential: domain === 'ac' ? 'ac_neutral' : 'dc_negative',
      kind: 'conductor',
      conductor_run_id: 'protected-wire',
      continuity: 'confirmed',
      assumption_id: 'circuit-design',
    },
  ];
  const app = () =>
    (
      device.circuit_protection as Extract<
        Mutable<CircuitProtectionSpecification>,
        { kind: 'fuse' | 'breaker' }
      >
    ).applications[0]!;
  const records = () => [...catalog, ...added.map((c) => verifySyntheticRecord(c))];
  if (projectDefault) circuit.sizing!.project_scope = 'branch';
  const run = (authority?: ProjectPolicyAuthority) =>
    evaluateInstalledSystem(input, records(), undefined, authority);
  return { base, input, circuit, device, holder, sink, upstream, app, run, records, topology };
}
type Fixture = ReturnType<typeof fixture>;
const check = (f: Fixture, id: string) =>
  f.run().decisions.find((d) => d.id === 'circuit:protect:' + id)!;
describe('fitted branch protection and wiring in Phase 3', () => {
  it.each(['dc', 'ac'] as const)(
    'applies an ordinary %s terminal current rating only within its explicitly published ambient scope',
    async (domain) => {
      const dc = domain === 'dc';
      const label = domain.toUpperCase();
      const ports = ['input', 'return'] as const;
      const rows = ports.flatMap((port): [string, string][] => [
        [`${label} input power port ${port}`, dc ? '22 to 27 VDC' : '118 to 123 VAC'],
        [`Connection point ${port} on port ${port}`, 'Field conductor terminal'],
        [
          `Terminal ${port}: conductor role`,
          port === 'input' ? (dc ? 'Positive' : 'Line') : dc ? 'Negative' : 'Neutral',
        ],
        [`Connection point ${port} tightening torque`, '1 to 2 N·m'],
        [`Terminal ${port}: conductor area`, '1.5 to 6 mm²'],
        [`Terminal ${port}: conductor materials`, 'Copper'],
        [`Terminal ${port}: insulation types`, 'fixture-insulation'],
        [`Terminal ${port}: terminal rating temperature`, '75 °C'],
        [`Terminal ${port}: maximum conductor temperature`, '90 °C'],
        [`Terminal ${port}: terminal mating family`, 'fixture-lug'],
        [`Terminal ${port}: working ${label} voltage`, dc ? '27 VDC' : '123 VAC'],
        [
          `Terminal ${port}: continuous ${label} current at ambient`,
          `15 ${dc ? 'A' : 'A RMS'} at 10 to 35 °C`,
        ],
        [`Terminal ${port}: ${label} fault energy withstand`, '500 A²s'],
      ]);
      const prepare = (revision?: 'engineering-ingestion-contract.v11') =>
        prepareHtmlProduct('Junco Load Termination', 'SINK', rows, 'Fixture', 'metadata', revision);
      const root = await mkdtemp(join(tmpdir(), 'ordinary-terminal-rating-'));
      try {
        const legacy = await prepare('engineering-ingestion-contract.v11');
        expect(legacy.bridge.candidate?.component_data.connection_points).not.toContainEqual(
          expect.objectContaining({
            termination_rating: expect.objectContaining({ continuous_a: 15 }),
          }),
        );
        const current = await prepare();
        expect(current.preparation_revision).toBe('engineering-ingestion-contract.v12');
        const ordinary = await admitTestProduct(current, root, {
          approved_fields: ['ports', 'connection_points', 'physical_connection_model'],
          category: 'other',
          product_role: 'other',
        });
        expect(ordinary.verified.connection_points?.find(({ id }) => id === 'input')).toMatchObject(
          {
            termination_rating: {
              continuous_a: 15,
              torque_nm: { min: 1, max: 2 },
              attribute_conditions: { continuous_a: { ambient_c: { min: 10, max: 35 } } },
            },
          },
        );
        const evaluate = (
          ambient: number | undefined,
          torque: number,
          record = ordinary.verified,
          conductorScope?: 'matched' | 'unmatched',
        ) => {
          const f = fixture(domain, 'breaker');
          if (ambient === undefined) delete f.circuit.ambient_c;
          else f.circuit.ambient_c = ambient;
          f.circuit.runs[0]!.terminations![1]!.torque_nm = torque;
          if (conductorScope && ambient !== undefined) {
            const leg = f.circuit.runs[0]!.outgoing;
            const thermal = leg.thermal!;
            thermal.ambient_c = ambient;
            const installation = {
              environment: 'fictional enclosure',
              current_carrying_conductors: 1,
              insulation_temperature_c: 90,
            };
            thermal.ampacity_correction = {
              version: 'scoped-conductor-ampacity.v1',
              installed: installation,
              publications: [
                {
                  assumption_id: thermal.assumption_id,
                  source: {
                    url: 'https://conductor.example.test/ratings',
                    locator: 'Fictional continuous-current test',
                  },
                  material: leg.material,
                  area_mm2: leg.area_mm2,
                  insulation_type: leg.insulation_type,
                  installation: {
                    ...installation,
                    environment:
                      conductorScope === 'matched'
                        ? installation.environment
                        : 'different fictional enclosure',
                  },
                  routing: thermal.routing,
                  bundle_size: thermal.bundle_size,
                  ambient_c: { min: 0, max: 10 },
                  conductor_temperature_c: { min: 0, max: 90 },
                  terminal_temperature_basis_c: thermal.terminal_temperature_basis_c,
                  base_ampacity_a: 15,
                  factor: 0.5,
                },
              ],
            };
          }
          return evaluateInstalledSystem(
            f.input,
            f.records().map((item) => (item.id === record.id ? record : item)),
          );
        };
        const decision = (value: ReturnType<typeof evaluate>) =>
          value.decisions.find(
            ({ id }) => id === 'termination:protect:protected-wire:forward:sink.input',
          );
        const covered = evaluate(25, 1.5);
        const missing = evaluate(undefined, 1.5);
        const outside = evaluate(40, 1.5);
        const incompatible = evaluate(undefined, 3);
        const unverified = evaluate(25, 1.5, ordinary.unverified);
        const corrected = evaluate(9, 1.5, ordinary.verified, 'matched');
        const unresolvedCorrection = evaluate(9, 1.5, ordinary.verified, 'unmatched');
        expect(decision(covered)).toMatchObject({
          inputs: {
            checks: {
              continuous: 'satisfied',
              torque: 'satisfied',
              working_voltage: 'satisfied',
            },
          },
        });
        for (const held of [missing, outside])
          expect(decision(held)).toMatchObject({
            status: 'unresolved',
            inputs: {
              checks: {
                continuous: 'unresolved',
                torque: 'satisfied',
                working_voltage: 'satisfied',
              },
            },
          });
        expect(decision(incompatible)).toMatchObject({
          status: 'blocked',
          inputs: {
            checks: {
              continuous: 'unresolved',
              torque: 'blocked',
            },
          },
        });
        expect(decision(unverified)).toMatchObject({
          inputs: {
            checks: {
              continuous: 'unresolved',
              torque: 'unresolved',
            },
          },
        });
        const ampacity = (proof: typeof covered) =>
          proof.decisions.find(
            ({ id }) => id === 'circuit:protect:protected-wire-outgoing-thermal',
          );
        expect(decision(corrected)?.status).toBe('unresolved');
        expect(ampacity(corrected)).toMatchObject({
          status: 'blocked',
          inputs: { corrected_ampacity_a: 7.5 },
        });
        expect(ampacity(unresolvedCorrection)).toMatchObject({
          status: 'unresolved',
          inputs: { corrected_ampacity_a: null },
        });
        expect(parseEngineeringPassport(serializeEngineeringPassport(covered))).toEqual(covered);
        captureEngineeringProof(`ordinary-fitted-${domain}-terminal-rating-scope`, {
          review: ordinary.review,
          covered,
          corrected,
          unresolved_correction: unresolvedCorrection,
          missing,
          outside,
          incompatible,
          unverified,
        });
      } finally {
        await rm(root, { recursive: true });
      }
    },
    // Each case executes five Passports and verifies an exact replay. Under
    // the concurrent full suite the DC fixture exceeded the default five seconds.
    30_000,
  );

  it.each(['dc', 'ac'] as const)(
    'uses an independently verified ordinary fuse-holder assembly on the fitted %s fuse',
    async (domain) => {
      const f = fixture(domain, 'fuse');
      f.device.manufacturer = 'Fixture';
      f.device.part_number = 'PROTECTIVE-DEVICE';
      const dc = domain === 'dc';
      const voltage = dc ? '27 VDC' : '123 VAC';
      const rows = [
        ['Fuse holder: form factor', 'fixture-ferrule'],
        ...[
          ['fuse manufacturer', 'Fixture'],
          ['fuse part number', 'PROTECTIVE-DEVICE'],
          ['mounting arrangement', 'fixture-mounted'],
          ['occupied poles', '1'],
          ['standard or test method', 'Fictional formed-terminal bench test'],
          ['operating ambient', '0 to 40 °C'],
          ['working voltage', voltage],
          ['continuous current', '12 A'],
          ['assembly short-circuit rating', '700 A'],
          ['short circuit prospective current', '100 to 700 A'],
          ['short circuit voltage', dc ? '22 to 27 VDC' : '118 to 123 VAC'],
          ...(dc
            ? [['short circuit dc time constant', '0 to 5 ms']]
            : [
                ['short circuit power factor', '0.7 to 1 PF'],
                ['short circuit test basis', 'Published RMS power-factor test'],
                ['phases', '1'],
                ['frequency', '59 to 61 Hz'],
              ]),
          ['termination conductor area', '1.5 to 6 mm²'],
          ['termination conductor materials', 'Copper'],
          ['termination insulation types', 'fixture-insulation'],
          ['termination terminal mating family', 'fixture-lug'],
          ['termination terminal rating temperature', '75 °C'],
          ['termination maximum conductor temperature', '90 °C'],
          ['termination operating ambient temperature', '0 to 40 °C'],
          ['termination working ' + domain + ' voltage', voltage],
          ['termination continuous ' + domain + ' current', dc ? '15 A' : '15 A RMS'],
          ['termination ' + domain + ' fault energy withstand', '500 A²s'],
          ['tightening torque', '1 to 2 N·m'],
        ].map(
          ([key, value]) =>
            [domain.toUpperCase() + ' fuse holder assembly ferrule: ' + key, value] as const,
        ),
      ] as const;
      const draft = await prepareHtmlProduct(
        'Alder Enclosed Holder',
        'HOLDER',
        rows,
        'Fixture',
        'metadata',
        'engineering-ingestion-contract.v4',
      );
      const root = await mkdtemp(join(tmpdir(), 'ordinary-holder-assembly-'));
      try {
        const promotion = {
          approved_fields: ['circuit_protection'],
          product_role: 'fuse_holder' as const,
          category: 'other',
        };
        const ordinary = await admitTestProduct(draft, root, promotion);
        expect(ordinary.verified.id).toBe(f.holder.id);
        const evaluate = (record: ComponentLibraryRecord) =>
          evaluateInstalledSystem(
            f.input,
            f.records().map((item) => (item.id === record.id ? record : item)),
          );
        const decision = (passport: ReturnType<typeof evaluate>) =>
          passport.decisions.find(({ id }) => id === 'circuit:protect:holder');
        const fit = evaluate(ordinary.verified);
        const pending = evaluate(ordinary.unverified);
        expect(decision(fit)?.status).toBe('satisfied');
        expect(decision(pending)?.status).toBe('unresolved');
        const missing = dc ? 'short circuit dc time constant' : 'short circuit test basis';
        const partialDraft = await prepareHtmlProduct(
          'Alder Enclosed Holder',
          'HOLDER',
          rows.filter(([label]) => !label.endsWith(missing)),
          'Fixture',
          'metadata',
          'engineering-ingestion-contract.v4',
        );
        const partial = await admitTestProduct(
          partialDraft,
          await mkdtemp(join(root, 'partial-')),
          promotion,
        );
        const passive = partial.verified.circuit_protection;
        expect(passive?.kind).toBe('fuse_holder');
        if (passive?.kind !== 'fuse_holder')
          throw new Error('Expected the reviewed passive assembly');
        expect(passive.assemblies[0]?.termination).toMatchObject({ continuous_a: 15, domain });
        expect(passive.assemblies[0]?.short_circuit).toBeUndefined();
        const incomplete = evaluate(partial.verified);
        expect(decision(incomplete)?.status).toBe('unresolved');
        f.circuit.holder!.occupied_poles = 2;
        const wrongPoles = evaluate(ordinary.verified);
        expect(decision(wrongPoles)?.status).toBe('blocked');
        captureEngineeringProof(
          dc ? 'ordinary-fitted-fuse-holder' : 'ordinary-fitted-ac-fuse-holder',
          {
            source: rows,
            review: ordinary.review,
            passport: fit,
            wrong_poles: decision(wrongPoles),
            pre_verification: decision(pending),
            incomplete_fault_scope: { review: partial.review, decision: decision(incomplete) },
          },
        );
      } finally {
        await rm(root, { recursive: true });
      }
    },
  );
  it('requires the fuse holder on the exact fitted circuit independently of stock availability', () => {
    const fitted = fixture('dc', 'fuse');
    expect(check(fitted, 'holder').status).toBe('satisfied');
    delete fitted.circuit.holder;
    expect(check(fitted, 'holder').status).toBe('unresolved');
    expect(fitted.run().decisions.find(({ id }) => id === 'installed-zone:protect')?.status).toBe(
      'unresolved',
    );
  });
  function authoredPole(
    kind: 'fuse' | 'fuse_holder' | 'breaker',
    use: 'primary' | 'passive' | 'supplemental',
    domain: 'dc' | 'ac',
    deviceResult: 'satisfied' | 'blocked',
  ) {
    const f = fixture(domain, kind === 'breaker' ? 'breaker' : 'fuse');
    const sourceDigest = 'sha256:' + 'b'.repeat(64);
    const source = {
      id: 'fixture.manual',
      url: 'https://example.test/protection-fixture',
      publisher: f.device.manufacturer,
      retrieved_at: '2026-01-01T00:00:00Z',
      content_digest: sourceDigest,
      document_revision: null,
      model: f.device.model,
      identity_locator: 'Synthetic exact model label',
      rights: 'metadata_and_limited_facts_only',
      redistribution_grant: 'not_established',
    } as const;
    const fact = (
      id: string,
      quantity: string,
      value: number | string,
      unit: string,
      basis: SourceGroundedDraft['facts'][number]['basis'],
    ): SourceGroundedDraft['facts'][number] => ({
      id,
      quantity,
      basis,
      mode: 'protection',
      direction: 'none',
      electrical_domain: domain,
      original: {
        value: typeof value === 'string' ? value : String(value),
        unit,
        presentation:
          typeof value === 'string' ? 'authored_summary' : 'source_value_reconstruction',
      },
      normalized: { value, unit },
      normalization: 'identity',
      source_id: source.id,
      locator: source.identity_locator,
      context_digest: sourceDigest,
      conditions: [],
      unresolved_conditions: [],
      disposition: 'retained_source_fact',
    });
    const draft: SourceGroundedDraft = {
      version: 'source-grounded-draft.v2',
      authority: 'codex_prepared_unreviewed',
      product: {
        id: f.device.id,
        manufacturer: f.device.manufacturer,
        model: f.device.model,
        manufacturer_part_number: null,
        hardware_revision: null,
        role_proposal: {
          product_role: kind,
          category: 'protection',
          source_fact_ids: ['fixture.role'],
          protection: {
            version: 'authored-protection.v1',
            base_proposal_digest: sourceDigest,
            source_review_snapshot: sourceDigest,
            use,
            domains: [domain],
            poles: 1,
            evidence_fact_ids: ['fixture.nominal', 'fixture.voltage'],
            property_fact_ids: ['fixture.nominal', 'fixture.voltage'],
          },
        },
      },
      intended_use: 'Synthetic Phase 3 authority check',
      sources: [source],
      facts: [
        fact('fixture.nominal', 'nominal_current', 10, 'A', 'nominal'),
        fact('fixture.voltage', 'voltage_rating', domain === 'dc' ? 24 : 120, 'V', 'nominal'),
        fact('fixture.role', 'supported_function', kind, 'text', 'descriptive'),
      ],
      holds: ['Fitted circuit data unavailable'],
    };
    const projected = projectProtectionTopology(draft)!;
    if (kind === 'breaker') {
      draft.facts.push(fact('fixture.poles', 'protected_poles', 1, 'count', 'descriptive'));
      const interpretation = draft.product.role_proposal!.protection!;
      interpretation.evidence_fact_ids.push('fixture.poles');
      interpretation.property_fact_ids.push('fixture.poles');
    }
    delete f.device.physical_connection_model;
    delete f.device.circuit_protection;
    delete f.device.protection;
    Object.assign(f.device, projected, {
      category: 'protection',
      product_role: kind,
      engineering_profile: {
        schema_version: 'engineering-profile.v1',
        component_id: f.device.id,
        model: f.device.model,
        manufacturer_revision: null,
        source_specification: draft,
        evidence: draft.facts.map((value) => ({
          id: value.id,
          source_url: source.url,
          publisher: source.publisher,
          model: source.model,
          manufacturer_revision: null,
          retrieved_at: source.retrieved_at,
          locator: value.locator,
          source_digest: sourceDigest.slice(7),
          statement: value.quantity,
          conditions: [],
          origin: value.id === 'fixture.role' ? 'engineering_interpretation' : 'source_stated',
          rights: 'metadata_and_limited_facts_only',
        })),
        property_bindings: [
          { fact_id: 'fixture.nominal', property_id: 'protection.nominal_current' },
          { fact_id: 'fixture.voltage', property_id: 'protection.voltage_rating' },
          ...(kind === 'breaker'
            ? [{ fact_id: 'fixture.poles', property_id: 'protection.protected_poles' }]
            : []),
        ],
      },
    });
    const relationship = projected.conductive_relationships[0]!;
    const edge = f.topology.edges.find((e) => e.id === 'protect')!;
    if (edge.kind !== 'conductive') throw Error('Expected fixture internal edge');
    edge.relationship_id = relationship.id;
    const ends = [edge.from, edge.to].map((id, i) => {
      const binding = f.topology.bindings.find((b) => b.id === id)!;
      const port = relationship.participants[i]!.id;
      binding.port_id = port;
      return { id, point: projected.connection_points.find((p) => p.port_id === port)!.id };
    });
    for (const run of f.circuit.runs) {
      for (const terminal of run.terminations ?? []) {
        const end = ends.find((p) => p.id === terminal.endpoint_id);
        if (end) terminal.point_id = end.point;
      }
    }
    const result = f.run();
    const covered = (id: string) => result.decisions.find((d) => d.id === 'circuit:protect:' + id)!;
    expect(covered('device').status).toBe(deviceResult);
    if (use === 'primary') {
      expect(covered('domain').status).toBe('satisfied');
      expect(covered('voltage').status).toBe('unresolved');
      expect(covered('domain').inputs).toMatchObject({ nominal_fact_id: 'fixture.voltage' });
    } else expect(covered('domain').status).not.toBe('satisfied');
    expect(covered('continuous').status).toBe('unresolved');
    expect(covered('interruption').status).toBe('unresolved');
    expect(covered('clearing').status).toBe('unresolved');
    if (kind === 'fuse') expect(covered('protected-wire-termination').status).toBe('blocked');
    if (kind === 'fuse_holder') expect(projected.protection).toBeUndefined();
    if (kind === 'breaker') {
      expect(covered('breaker').status).toBe('unresolved');
      f.circuit.breaker!.poles_in_series = 2;
      expect(check(f, 'breaker').status).toBe('blocked');
    }
    expect(result.decisions.find((d) => d.id === 'edge:protect')?.status).not.toBe('satisfied');
    return covered;
  }
  it('binds a documented pole domain independently of fitted protection [pole]', ({ task }) => {
    const check = authoredPole('fuse', 'primary', 'dc', 'satisfied');
    recordProof(
      task,
      'pole',
      ['domain', 'voltage', 'continuous', 'interruption'].map((id) => ({
        id,
        scenario: 'primary',
        result: check(id).status,
        evidence: [check(id).id, check(id).code],
      })),
    );
  });
  it.each([
    ['fuse', 'supplemental', 'dc', 'blocked'],
    ['fuse_holder', 'passive', 'dc', 'blocked'],
    ['breaker', 'primary', 'ac', 'satisfied'],
  ] as const)(
    'consumes content-verified authored %s %s role with independent fitted checks',
    (kind, use, domain, deviceResult) => {
      authoredPole(kind, use, domain, deviceResult);
    },
  );
  it.each([
    ['dc', 'fuse'],
    ['ac', 'breaker'],
    ['dc', 'breaker'],
  ] as const)('evaluates source-backed %s %s in the Phase 4/5 bound fixture', (domain, style) => {
    const f = fixture(domain, style);
    const result = f.run();
    const checks = result.decisions.filter((d) => d.id.startsWith('circuit:protect:'));
    expect(checks.length).toBeGreaterThan(8);
    expect(checks.filter((d) => d.status !== 'satisfied')).toEqual([]);
    expect(result.decisions.find((d) => d.id === 'edge:protect')?.status).toBe('satisfied');
    expect(result.decisions.find((d) => d.id === 'installed-sizing:protect')).toMatchObject({
      status: 'satisfied',
      output: {
        requirements: {
          continuous_required_a: 4,
          protected_ceiling_a: style === 'fuse' ? 12 : 15,
          evaluations: [{ source_capacity_a: 20, load_demand_a: 4 }],
        },
      },
    });
    expect(
      result.decisions.find((d) => d.id === 'supply:fitted-branch:protect:circuit-demand')?.status,
    ).toBe('satisfied');
    expect(result.result.status).toBe('unresolved');
    expect(
      result.decisions.find((d) => d.id === 'operating-source-missing:fitted-branch')?.status,
    ).toBe('unresolved');
    expect(check(f, 'continuous').inputs).toMatchObject({
      headroom: { recommendation: 'limited_headroom', hard_truth: 'YES' },
    });
    if (domain === 'dc') {
      const drop = result.calculations.find((d) => d.id === 'circuit:protect:voltage-drop');
      expect(drop?.output).toBeCloseTo((5 * 5 * 0.018 * 1.08) / 2.5);
    }
    captureEngineeringProof(`installed-${domain}-${style}`, {
      generation: f.base.generation,
      selection: f.base.selection,
      input: f.input,
      checks,
      result,
      scope:
        'Synthetic branch predicates only. Added protection is fitted using the normal Phase 3 topology.',
    });
  });

  const cases: [string, (f: Fixture) => void, string, 'blocked' | 'unresolved'][] = [
    [
      'underrated fuse',
      (f) => {
        f.app().continuous_a = 4;
      },
      'continuous',
      'blocked',
    ],
    [
      'wrong holder form',
      (f) => {
        if (f.holder.circuit_protection?.kind === 'fuse_holder')
          f.holder.circuit_protection.form_factor = 'wrong';
      },
      'holder',
      'blocked',
    ],
    [
      'uncatalogued assembly',
      (f) => {
        if (f.holder.circuit_protection?.kind === 'fuse_holder')
          f.holder.circuit_protection.assemblies[0]!.fuse_component_id = 'fixture.other';
      },
      'holder',
      'unresolved',
    ],
    [
      'wrong holder rating',
      (f) => {
        if (f.holder.circuit_protection?.kind === 'fuse_holder')
          f.holder.circuit_protection.assemblies[0]!.assembly_sccr_a = 300;
      },
      'holder',
      'blocked',
    ],
    [
      'AC rating presented on DC route',
      (f) => {
        f.app().domain = 'ac';
      },
      'domain',
      'blocked',
    ],
    [
      'higher AC limit cannot extend DC',
      (f) => {
        const s = f.device.circuit_protection;
        if (s?.kind === 'fuse')
          s.applications.push({
            ...structuredClone(f.app()),
            domain: 'ac',
            interruption: { ...f.app().interruption, prospective_a: { min: 100, max: 20000 } },
          });
        f.app().interruption.prospective_a.max = 400;
      },
      'interruption',
      'blocked',
    ],
    [
      'supplemental fuse used alone',
      (f) => {
        f.app().use = 'supplemental';
      },
      'interruption',
      'blocked',
    ],
    [
      'unknown source fault impedance',
      (f) => {
        delete f.circuit.fault;
      },
      'interruption',
      'unresolved',
    ],
    [
      'unknown DC time constant',
      (f) => {
        delete f.circuit.fault!.dc_time_constant_ms;
      },
      'interruption',
      'unresolved',
    ],
    [
      'low fault outside qualified clearing range',
      (f) => {
        f.circuit.fault!.prospective_a.min = 50;
      },
      'clearing',
      'unresolved',
    ],
    [
      'fault within interrupt limit but outside I²t envelope',
      (f) => {
        f.circuit.fault!.prospective_a.max = 650;
      },
      'clearing',
      'unresolved',
    ],
    [
      'missing total clearing',
      (f) => {
        delete f.app().total_clearing;
      },
      'clearing',
      'unresolved',
    ],
    [
      'inrush outside non-operation envelope',
      (f) => {
        f.circuit.inrush!.duration_s = 0.1;
      },
      'inrush',
      'unresolved',
    ],
    [
      'unreviewed source condition',
      (f) => {
        f.app().additional_conditions = ['Mounting derating unresolved'];
      },
      'continuous',
      'unresolved',
    ],
    [
      'wrong material',
      (f) => {
        f.circuit.runs[0]!.outgoing.material = 'aluminum';
      },
      'protected-wire-termination',
      'blocked',
    ],
    [
      'bad terminal torque',
      (f) => {
        f.circuit.runs[0]!.terminations![1]!.torque_nm = 3;
      },
      'protected-wire-termination',
      'blocked',
    ],
    [
      'out of range conductor size',
      (f) => {
        f.circuit.runs[0]!.outgoing.area_mm2 = 8;
      },
      'protected-wire-termination',
      'blocked',
    ],
    [
      'wrong polarity',
      (f) => {
        f.circuit.runs[0]!.terminations![1]!.conductor = 'negative';
      },
      'protected-wire-termination',
      'blocked',
    ],
    [
      'unknown mating',
      (f) => {
        delete f.circuit.runs[0]!.terminations![1]!.mating_verified;
      },
      'protected-wire-termination',
      'unresolved',
    ],
    [
      'insufficient ampacity despite continuity',
      (f) => {
        f.circuit.runs[0]!.outgoing.thermal!.ampacity_a = 8;
      },
      'protected-wire-outgoing-thermal',
      'blocked',
    ],
    [
      'unknown thermal basis',
      (f) => {
        delete f.circuit.runs[0]!.outgoing.thermal;
      },
      'protected-wire-outgoing-thermal',
      'unresolved',
    ],
    [
      'excess voltage drop',
      (f) => {
        f.circuit.runs[0]!.outgoing.length_m = 20;
      },
      'drop',
      'blocked',
    ],
    [
      'unknown conductor temperature',
      (f) => {
        delete f.circuit.runs[0]!.outgoing.conductor_temperature_c;
      },
      'drop',
      'unresolved',
    ],
    [
      'parallel unsupported',
      (f) => {
        f.circuit.runs[0]!.outgoing.parallel_count = 2;
      },
      'drop',
      'unresolved',
    ],
    [
      'logical negative is not return wiring',
      (f) => {
        delete f.circuit.runs[0]!.return_basis_id;
      },
      'drop',
      'unresolved',
    ],
    [
      'unknown publication authority',
      (f) => {
        f.device.verification_status = 'unverified';
      },
      'interruption',
      'unresolved',
    ],
  ];
  it.each(cases)('reports %s as the correct scoped result', (_, alter, key, expected) => {
    const f = fixture();
    alter(f);
    expect(check(f, key).status).toBe(expected);
    expect(f.run().result.status).not.toBe('satisfied');
  });
  it('enforces breaker polarity, series poles and line-to-load direction', () => {
    const f = fixture('dc', 'breaker');
    f.circuit.breaker!.polarity = 'negative';
    expect(check(f, 'breaker').status).toBe('blocked');
    f.circuit.breaker!.polarity = 'positive';
    f.circuit.breaker!.poles_in_series = 1;
    expect(check(f, 'breaker').status).toBe('blocked');
    f.circuit.breaker!.poles_in_series = 2;
    f.app().breaker!.line_port_id = 'load';
    expect(check(f, 'breaker').status).toBe('blocked');
  });
  it('uses an explicit DC operating source and checks its voltage against the fitted branch', () => {
    const f = fixture();
    const source = {
      domain_id: 'fitted',
      voltage_v: 24,
      power_limit_w: 90,
      current_limit_a: 5,
      assumption_id: 'circuit-design',
    };
    f.input.requirements.operating_point!.external_supplies.push(source);
    const good = f.run();
    expect(good.decisions.find((d) => d.id === 'supply:fitted-branch')?.status).toBe('unresolved');
    expect(good.decisions.find((d) => d.id === 'installed-zone:protect')).toMatchObject({
      status: 'unresolved',
      inputs: { source_side_exposed: ['line-feed', 'source-feed'] },
    });
    expect(good.decisions.some((d) => d.id === 'operating-source-missing:fitted-branch')).toBe(
      false,
    );
    captureEngineeringProof('installed-dc-explicit-source', {
      generation: f.base.generation,
      selection: f.base.selection,
      input: f.input,
      result: good,
      scope: 'Synthetic DC branch with a bounded external source.',
    });
    source.voltage_v = 28;
    expect(check(f, 'voltage').status).toBe('blocked');
  });
  it('keeps AC neutral separate from equipment grounding', () => {
    const f = fixture('ac', 'breaker');
    f.circuit.runs[0]!.return_terminations![0]!.conductor = 'protective_earth';
    expect(check(f, 'protected-wire-termination').status).toBe('blocked');
  });
  it('uses manufacturer-supported common negative only with the explicit return premise', () => {
    const f = fixture();
    f.upstream.connection_points![0]!.port_id = null;
    f.upstream.physical_connection_model!.terminals[0]!.conductor = 'dc_common_return';
    expect(check(f, 'protected-wire-termination').status).toBe('satisfied');
    delete f.circuit.runs[0]!.return_basis_id;
    expect(check(f, 'drop').status).toBe('unresolved');
  });
  it('rejects malformed scope and closed-schema fields through normal entry points', () => {
    const f = fixture();
    f.circuit.supply_id = 'absent';
    expect(() => f.run()).toThrow(/exact protection edge/);
    const bad = fixture();
    Object.assign(bad.circuit.runs[0]!.outgoing, { made_up_ampacity: 50 });
    expect(() => bad.run()).toThrow(/schema|invalid/i);
    expect(
      validateComponentLibraryRecord({ ...f.device, circuit_protection: { kind: 'breaker' } }).ok,
    ).toBe(false);
  });
  it('does not approve an ordinary switch as a protection device', () => {
    const f = fixture();
    f.device.product_role = 'disconnect';
    delete f.device.circuit_protection;
    delete f.device.protection;
    expect(check(f, 'device').status).toBe('blocked');
  });

  it('keeps partial terminal evidence and blocks an independently known incompatible size', () => {
    const f = fixture();
    const point = f.sink.connection_points!.find((p) => p.id === 'input')!;
    point.termination_rating = {
      source_ref_ids: ['fixture.manual'],
      area_mm2: { min: 1, max: 3 },
      attribute_source_ref_ids: { area_mm2: ['fixture.manual'] },
    };
    expect(validateComponentLibraryRecord(f.sink).ok).toBe(true);
    const terminal = () =>
      f
        .run()
        .decisions.find((d) => d.id === 'termination:protect:protected-wire:forward:sink.input');
    expect(terminal()).toMatchObject({
      status: 'unresolved',
      inputs: {
        checks: {
          conductor_function: 'satisfied',
          size: 'satisfied',
          torque: 'unresolved',
          family: 'unresolved',
          fault_withstand: 'unresolved',
        },
      },
    });
    point.termination_rating.area_mm2!.max = 2;
    expect(terminal()).toMatchObject({
      status: 'blocked',
      inputs: { checks: { size: 'blocked' } },
    });
    point.termination_rating = {
      source_ref_ids: ['fixture.manual'],
      torque_nm: { min: 1, max: 2 },
    };
    expect(terminal()).toMatchObject({
      status: 'unresolved',
      inputs: {
        checks: {
          torque: 'satisfied',
          fault_withstand: 'unresolved',
        },
      },
    });
    delete point.termination_rating;
    expect(validateComponentLibraryRecord(f.sink).ok).toBe(true);
    expect(f.run().decisions.find((d) => d.id === 'binding:sink.input')?.status).toBe('satisfied');
  });

  it('requires a real joined return and refuses a neutral replaced by protective earth', () => {
    const f = fixture('ac', 'breaker');
    f.topology.return_links = [];
    expect(check(f, 'protected-wire-return-path').status).toBe('unresolved');
    f.topology.return_links!.push({
      id: 'fitted-return',
      from: 'sink.return',
      to: 'disconnected',
      potential: 'ac_neutral',
      kind: 'conductor',
      conductor_run_id: 'protected-wire',
      continuity: 'confirmed',
      assumption_id: 'circuit-design',
    });
    expect(check(f, 'protected-wire-return-path').status).toBe('blocked');
    f.topology.return_links![0]!.to = 'upstream.return';
    expect(check(f, 'protected-wire-return-path').status).toBe('satisfied');
    f.topology.return_links![0]!.potential = 'protective_earth';
    expect(check(f, 'protected-wire-return-path').status).toBe('blocked');
  });

  it('requires joined chassis continuity and separate capacity and withstand evidence', () => {
    const f = fixture();
    f.topology.return_links![0]!.to = 'chassis.sink';
    const chassis = {
      id: 'chassis-link',
      from: 'chassis.sink',
      to: 'upstream.return',
      potential: 'dc_negative' as const,
      kind: 'chassis' as const,
      continuity: 'confirmed' as const,
      assumption_id: 'circuit-design',
    };
    f.topology.return_links!.push(chassis);
    f.circuit.runs[0]!.return_link_ids!.push(chassis.id);
    expect(check(f, 'protected-wire-return-path').status).toBe('unresolved');
    Object.assign(chassis, {
      continuous_a: 14,
      resistance_ohm: 0.002,
      withstand_a2s: 400,
      maximum_clearing_s: 2,
    });
    expect(check(f, 'protected-wire-return-path').status).toBe('satisfied');
    Object.assign(chassis, { withstand_a2s: 100 });
    expect(check(f, 'protected-wire-return-path').status).toBe('blocked');
  });

  const sizing = (f: Fixture) =>
    f.run().decisions.find((d) => d.id === 'installed-sizing:protect')!;
  const loadEnvelope = (f: Fixture) =>
    f.sink.ports!.find((p) => p.id === 'input')!.circuit_operating_envelopes![0]!;

  it('checks an enforced selected setting and holds the same requested setting without evidence', () => {
    const f = fixture();
    loadEnvelope(f).continuous_a = 7;
    loadEnvelope(f).enforced_setting = { id: 'limiter', min_a: 2, max_a: 7 };
    const load = f.circuit.sizing!.cases[0]!.loads[0]!;
    load.setting = { id: 'limiter', value_a: 4, installed_enforcement_id: 'circuit-design' };
    expect(sizing(f)).toMatchObject({
      status: 'satisfied',
      output: { requirements: { continuous_required_a: 4 } },
    });
    delete load.setting.installed_enforcement_id;
    expect(sizing(f)).toMatchObject({
      status: 'unresolved',
      output: { requirements: { continuous_required_a: null } },
    });
    delete load.setting;
    expect(sizing(f)).toMatchObject({
      status: 'blocked',
      output: { requirements: { continuous_required_a: 7 } },
    });
  });

  it('preserves an unproven backfeed and reverse supply as unresolved', () => {
    const f = fixture();
    f.circuit.sizing!.backfeed = 'unknown';
    expect(sizing(f)).toMatchObject({
      status: 'unresolved',
      output: { requirements: { continuous_required_a: null } },
    });
    f.circuit.sizing!.backfeed = 'excluded';
    f.circuit.sizing!.cases[0]!.direction = 'reverse';
    expect(sizing(f).status).toBe('unresolved');
  });

  it('holds a second feed that shares the load binding even with disjoint wire IDs', () => {
    const f = fixture();
    f.topology.edges.push({ id: 'parallel-feed', kind: 'wire', from: 'fitted', to: 'sink.input' });
    f.input.requirements.supplies.push({
      id: 'second-feed',
      from: 'fitted',
      to: 'sink.input',
      edge_ids: ['parallel-feed'],
      required_power_w: 24,
    });
    expect(sizing(f)).toMatchObject({
      status: 'unresolved',
      output: { requirements: { continuous_required_a: null } },
    });
    expect(f.run().decisions.find((d) => d.id === 'installed-zone:protect')).toMatchObject({
      status: 'unresolved',
      inputs: { shared: true, downstream: [{ id: 'protected-wire', coverage: 'unproven' }] },
    });
  });

  it('keeps AC real-power delivery separate from the independent source current rating', () => {
    const f = fixture('ac', 'breaker');
    const env = f.upstream.ports!.find((p) => p.id === 'feed')!.circuit_operating_envelopes![0]!;
    const demand = loadEnvelope(f);
    delete demand.continuous_a;
    demand.continuous_w = 60;
    demand.minimum_pf = 0.8;
    env.continuous_w = 50;
    expect(sizing(f)).toMatchObject({
      status: 'blocked',
      output: {
        requirements: {
          evaluations: [
            {
              source_capacity_a: 20,
              source_ac_power_capacity_w: 50,
              load_ac_power_demand_w: 60,
            },
          ],
        },
      },
    });
    env.continuous_w = 61;
    expect(sizing(f).status).toBe('satisfied');
    delete demand.continuous_w;
    demand.continuous_a = 1;
    expect(sizing(f)).toMatchObject({
      status: 'unresolved',
      output: {
        requirements: {
          evaluations: [
            {
              load_ac_power_demand_w: null,
              source_ac_power_required_upper_bound_w: 123,
            },
          ],
        },
      },
    });
  });

  it('uses the active directed converter mode at the actual input port', () => {
    const f = fixture();
    const envelope = loadEnvelope(f);
    envelope.mode = 'conversion';
    envelope.power_path_id = 'convert';
    delete envelope.continuous_a;
    envelope.conversion = { output_envelope_id: 'out', minimum_efficiency: 0.8 };
    f.sink.capabilities = [
      { id: 'converter', type: 'dc_to_dc_conversion', port_ids: ['input', 'output'] },
    ];
    f.sink.power_paths = [
      { id: 'convert', capability_id: 'converter', from_port: 'input', to_port: 'output' },
    ];
    f.sink.ports!.push({
      id: 'output',
      direction: 'output',
      domain: 'dc',
      voltage_v: 12,
      circuit_operating_envelopes: [
        {
          id: 'out',
          use: 'source',
          mode: 'conversion',
          power_path_id: 'convert',
          source_ref_ids: ['fixture.manual'],
          voltage_v: { min: 11, max: 14 },
          continuous_w: 72,
        },
      ],
    });
    f.topology.domains.push({ id: 'fixture-output', kind: 'dc', nominal_voltage_v: 12 });
    f.topology.bindings.push({
      id: 'sink.output',
      instance_id: 'sink',
      port_id: 'output',
      domain_id: 'fixture-output',
    });
    f.topology.edges.push({
      id: 'convert',
      kind: 'power_path',
      instance_id: 'sink',
      power_path_id: 'convert',
      from: 'sink.input',
      to: 'sink.output',
    });
    const use = {
      id: 'fixture-active-conversion',
      instance_id: 'sink',
      function_id: 'converter',
      power_path_id: 'convert',
      mode: 'conversion',
      direction: 'forward' as const,
      conditions: [],
    };
    f.input.requirements.functional_engineering = {
      version: 'functional-engineering.v2',
      uses: [use],
    };
    const actual = sizing(f);
    const fittedDrop = (5 * 5 * 0.018 * 1.08) / 2.5;
    const sizingOutput = actual.output as { requirements: { continuous_required_a: number } };
    expect(actual.status).toBe('satisfied');
    expect(sizingOutput.requirements.continuous_required_a).toBeCloseTo(
      72 / 0.8 / (22 - fittedDrop),
    );
    use.mode = 'bypass';
    expect(sizing(f).status).toBe('unresolved');
    use.mode = 'conversion';
    f.topology.edges.pop();
    expect(sizing(f).status).toBe('unresolved');
    captureEngineeringProof('installed-converter-input', {
      result: actual,
      scope: 'Exact synthetic input sizing with an enabled directed conversion.',
    });
  });

  it('checks receiving acceptance against a proven source-regulated charging ceiling', () => {
    const f = fixture();
    const receiver = loadEnvelope(f);
    delete receiver.continuous_a;
    receiver.maximum_acceptance_a = 5;
    const offered = f.upstream.ports!.find((p) => p.id === 'feed')!
      .circuit_operating_envelopes![0]!;
    offered.enforced_setting = { id: 'charge-max', min_a: 1, max_a: 8 };
    const source = f.circuit.sizing!.cases[0]!.sources[0]!;
    expect(sizing(f)).toMatchObject({
      status: 'unresolved',
      output: { requirements: { continuous_required_a: null } },
    });
    source.setting = { id: 'charge-max', value_a: 4, installed_enforcement_id: 'circuit-design' };
    expect(sizing(f)).toMatchObject({
      status: 'satisfied',
      output: {
        requirements: {
          continuous_required_a: 4,
          evaluations: [{ source_regulated_receiver: true, acceptance_exceeded: false }],
        },
      },
    });
    source.setting.value_a = 6;
    expect(sizing(f)).toMatchObject({
      status: 'blocked',
      output: {
        requirements: {
          continuous_required_a: 6,
          evaluations: [{ acceptance_exceeded: true }],
        },
      },
    });
  });

  it('uses the provisional value only until the installed drop is calculable', () => {
    const f = fixture();
    const leg = f.circuit.runs[0]!;
    delete leg.return_link_ids;
    delete loadEnvelope(f).continuous_a;
    loadEnvelope(f).continuous_w = 84;
    expect(sizing(f)).toMatchObject({
      status: 'unresolved',
      output: { voltage_drop: { kind: 'unknown', volts: null } },
    });
    const sizingSpec = f.circuit.sizing!;
    sizingSpec.provisional_drop = {
      kind: 'percent',
      value: 5,
      basis_voltage_v: 20,
      assumption_id: 'circuit-design',
    };
    expect(sizing(f)).toMatchObject({
      status: 'unresolved',
      output: {
        voltage_drop: { kind: 'provisional', volts: 1, basis_voltage_v: 20 },
        drop_budget_v: 0.3,
        requirements: {
          continuous_required_a: 4,
          evaluations: [{ loads: [{ terminal_voltage_v: 21 }] }],
        },
      },
    });
    sizingSpec.provisional_drop = { ...sizingSpec.provisional_drop, kind: 'volts', value: 0.5 };
    expect(sizing(f)).toMatchObject({
      output: { voltage_drop: { volts: 0.5 }, requirements: { continuous_required_a: 84 / 21.5 } },
    });
    leg.return_link_ids = ['fitted-return'];
    expect(sizing(f)).toMatchObject({
      status: 'satisfied',
      output: { voltage_drop: { kind: 'fitted' } },
    });
  });

  it('evaluates exact discrete installed options without turning an upstream exposure into a protected branch', () => {
    const f = fixture('dc', 'breaker');
    f.circuit.continuous_load_a = 4;
    f.circuit.preferred_current_headroom_fraction = 0.6;
    const candidate = (
      rating: number,
      alter?: (application: Mutable<InterruptingApplication>) => void,
    ) =>
      verifySyntheticRecord({
        ...structuredClone(f.device),
        id: 'fixture.breaker-' + rating,
        circuit_protection: {
          ...f.device.circuit_protection!,
          applications: [{ ...structuredClone(f.app()), continuous_a: rating }].map((a) => {
            alter?.(a);
            return a;
          }),
        },
      });
    const products = [
      candidate(3),
      candidate(4),
      candidate(5),
      candidate(16),
      candidate(6, (a) => {
        delete a.total_clearing;
      }),
    ];
    const options = products.map((p) => ({ id: p.id, component_id: p.id }));
    const select = (choices: typeof options) =>
      evaluateDiscreteProtection(f.input, [...f.records(), ...products], 'protect', choices);
    const result = select(options);
    expect(result).toMatchObject({
      scope: 'protected_branch_only',
      selected: {
        id: 'fixture.breaker-4',
        zone_status: 'unresolved',
      },
      options: [
        { status: 'blocked' },
        { status: 'satisfied' },
        { status: 'satisfied' },
        { status: 'blocked' },
        { status: 'unresolved' },
      ],
    });
    expect(select(options.filter((x) => x.id !== 'fixture.breaker-4')).selected?.id).toBe(
      'fixture.breaker-5',
    );
    expect(select([options[0]!, options[3]!]).selected).toBe(null);
    captureEngineeringProof('discrete-fitted-options', {
      generation: f.base.generation,
      selection: f.base.selection,
      input: f.input,
      result,
    });
  });

  it('refuses the 60 A and 80 A fitted candidates for a derived 68 A requirement and 70 A ceiling', () => {
    const f = fixture('dc', 'breaker');
    f.circuit.continuous_load_a = 68;
    f.circuit.overload = { current_a: { min: 72, max: 90 }, maximum_clearing_s: 1.2 };
    f.circuit.inrush = { peak_a: 80, duration_s: 0.02 };
    f.app().ride_through = { tested_current_a: { min: 65, max: 100 }, minimum_s: 0.04 };
    loadEnvelope(f).continuous_a = 68;
    f.upstream.ports!.find((p) => p.id === 'feed')!.circuit_operating_envelopes![0]!.continuous_a =
      100;
    for (const record of [f.device, f.sink, f.upstream])
      for (const point of record.connection_points!) point.termination_rating!.continuous_a = 70;
    for (const leg of [f.circuit.runs[0]!.outgoing, f.circuit.runs[0]!.return_leg!]) {
      leg.length_m = 0.25;
      leg.thermal!.ampacity_a = 70;
    }
    const candidates = [60, 80].map((rating) =>
      verifySyntheticRecord({
        ...structuredClone(f.device),
        id: 'fixture.boundary-breaker-' + rating,
        circuit_protection: {
          ...f.device.circuit_protection!,
          applications: [{ ...structuredClone(f.app()), continuous_a: rating }],
        },
      }),
    );
    const result = evaluateDiscreteProtection(
      f.input,
      [...f.records(), ...candidates],
      'protect',
      candidates.map((p) => ({ id: p.id, component_id: p.id })),
    );
    expect(result).toMatchObject({
      status: 'unresolved',
      selected: null,
      options: [
        {
          status: 'blocked',
          selected_rating_a: 60,
          continuous_required_a: 68,
          protected_ceiling_a: 70,
        },
        {
          status: 'blocked',
          selected_rating_a: 80,
          continuous_required_a: 68,
          protected_ceiling_a: 70,
        },
      ],
    });
    captureEngineeringProof('discrete-fitted-68a-70a-conflict', { input: f.input, result });
  });

  const policyPlan = (cls: 'rv' | 'boat' = 'rv'): StandardsPlan => ({
    version: 'electrical-standards-plan.v1',
    registry_version: electricalStandardsRegistry.version,
    installation: { class: cls, assessment: 'new', country: 'US', date: '2026-11-18' },
    circuits: [{ id: 'house-branch', scope: 'branch', domain: 'dc', nominal_voltage_v: 24 }],
    selections:
      cls === 'rv'
        ? [{ profile_id: 'rvia-dc-2025', use: 'voluntary' }]
        : [{ profile_id: 'us-33cfr-183-i-2025', use: 'binding' }],
  });

  const ownerProfile: ProjectDefaultPolicy = {
    id: 'fixture-default',
    version: '1',
    installation: policyPlan().installation,
    activation: {
      state: 'owner_authorized',
      owner: 'Isolated fixture owner',
      decision_id: 'fixture-owner-decision',
    },
    scopes: [
      {
        id: 'all',
        rationale: 'Isolated test baseline',
        conductor: { basis: 'fallback', factors: { continuous: 1.25, noncontinuous: 1 } },
        ocpd: { basis: 'fallback', factors: { continuous: 1.25, noncontinuous: 1 } },
        conductor_to_protector_factor: 1.1,
        terminal_floor_a: 10,
        provisional_drop: { kind: 'percent', value: 2, basis_voltage_v: 24 },
      },
      {
        id: 'ac-branch',
        scope: 'branch',
        domain: 'ac',
        rationale: 'Different isolated AC basis',
        ocpd: { basis: 'fallback', factors: { continuous: 1.5, noncontinuous: 1 } },
      },
    ],
  };

  it('evaluates a discrete protector before chart-backed conductor alternatives and leaves the zone independent', () => {
    const p = policyPlan('boat');
    const governing: StandardsPlan = {
      ...p,
      circuits: [
        {
          ...p.circuits[0]!,
          premises: [
            ...[
              'covered_boat_manufacturing_scope',
              'inboard_gasoline_engine',
              'permanently_installed_circuit',
              'ordinary_ungrounded_conductor',
            ].map((id) => ({ id, value: true })),
            ...[
              'current_limiting_resistance_conductor',
              'secondary_ignition_conductor',
              'short_appliance_pigtail',
              'cranking_motor_supply',
            ].map((id) => ({ id, value: false })),
          ].map((entry) => ({ ...entry, assumption_id: 'circuit-design' })),
        },
      ],
    };
    const profile: ProjectDefaultPolicy = {
      ...ownerProfile,
      installation: governing.installation,
      scopes: [
        {
          id: 'dc-branch',
          scope: 'branch',
          domain: 'dc',
          rationale: 'Isolated sizing comparison',
          protection_first: { additional_margin: { kind: 'minimum', fraction: 0.15 } },
          ocpd: { basis: 'fallback', factors: { continuous: 1, noncontinuous: 1 } },
          conductor: { basis: 'fallback', factors: { continuous: 1, noncontinuous: 1 } },
        },
      ],
    };
    const f = fixture('dc', 'breaker', governing, profile);
    f.circuit.continuous_load_a = 80;
    loadEnvelope(f).continuous_a = 80;
    f.upstream.ports!.find(
      (port) => port.id === 'feed',
    )!.circuit_operating_envelopes![0]!.continuous_a = 130;
    f.circuit.inrush = { peak_a: 80, duration_s: 0.02 };
    f.circuit.overload = { current_a: { min: 95, max: 100 }, maximum_clearing_s: 1.2 };
    f.app().ride_through = { tested_current_a: { min: 65, max: 100 }, minimum_s: 0.04 };
    for (const record of [f.device, f.sink, f.upstream])
      for (const point of record.connection_points!) {
        point.termination_rating!.continuous_a = 130;
        point.termination_rating!.area_mm2 = { min: 1.5, max: 30 };
      }
    const runs = (awg: string, area: number) => {
      const wire = structuredClone(f.circuit.runs[0]!);
      for (const leg of [wire.outgoing, wire.return_leg!]) {
        leg.length_m = 0.25;
        leg.area_mm2 = area;
        leg.thermal!.ampacity_a = 130;
        leg.table_installation = {
          assumption_id: 'circuit-design',
          awg,
          insulation_temperature_c: 105,
          stranded: true,
          engine_space: true,
          routing: 'separate',
          section_425: 'applies',
        };
      }
      return [wire];
    };
    const conductor_options = [
      { id: '10-awg', runs: runs('10', 5.26) },
      { id: '6-awg', runs: runs('6', 13.3) },
      { id: '4-awg', runs: runs('4', 21.2) },
    ];
    f.app().nominal_a = 90;
    f.app().continuous_a = 76;
    const choices = [{ id: 'synthetic-90-a', component_id: f.device.id }];
    const projectPolicyAuthority = syntheticOwnerAuthority(profile);
    const select = (conductors = conductor_options) =>
      evaluateDiscreteProtection(f.input, f.records(), 'protect', choices, {
        projectPolicyAuthority,
        conductor_options: conductors,
      });
    expect(select()).toMatchObject({ selected: null, conductor_candidate: null });
    f.app().continuous_a = 85;
    const result = select();
    expect(result).toMatchObject({
      selected: null,
      conductor_candidate: {
        conductor_id: '4-awg',
        selected_rating_a: 90,
        continuous_required_a: 80,
        zone_status: 'unresolved',
      },
    });
    expect(result.options).toMatchObject([
      {
        conductor_id: '10-awg',
        status: 'blocked',
        corrected_ampacity_a: 51,
        standards: {
          rule_ocpd_ceiling_a: 90,
          checks: { project_strict_conductor: 'blocked' },
        },
      },
      {
        conductor_id: '6-awg',
        status: 'blocked',
        corrected_ampacity_a: 102,
        standards: {
          checks: { project_strict_conductor: 'satisfied', project_conductor_margin: 'blocked' },
        },
      },
      { conductor_id: '4-awg', status: 'unresolved', conductor_stage: 'satisfied' },
    ]);
    expect(select(conductor_options.slice(0, 2)).conductor_candidate).toBeNull();
    captureEngineeringProof('phase3-protection-first-chart-options', { result });
  });

  it('assesses published single-wave and repeating service separately and never turns a ride-through into a thermal limit', () => {
    const f = fixture('dc', 'breaker');
    const demand = loadEnvelope(f);
    demand.timed_a = 14;
    demand.timed_duration_s = 0.02;
    demand.timed_kind = 'single_event';
    const service = () =>
      (sizing(f).output as { service_events: { status: string }[] }).service_events;
    expect(service()).toMatchObject([{ status: 'satisfied', event: { current_a: 14 } }]);
    demand.timed_kind = 'repeating';
    expect(service()).toMatchObject([{ status: 'unresolved', protector: 'unresolved' }]);
    demand.timed_minimum_interval_s = 1;
    f.app().ride_through!.minimum_repeat_interval_s = 0.5;
    expect(service()).toMatchObject([{ status: 'satisfied' }]);
    demand.timed_a = 16;
    expect(service()).toMatchObject([{ status: 'unresolved', protector: 'satisfied' }]);
    const held = f.run();
    captureEngineeringProof('phase3-unsupported-repeating-transient', {
      decisions: held.decisions.filter((d) =>
        ['installed-sizing:protect', 'circuit:protect:inrush-fitted-withstand'].includes(d.id),
      ),
    });
  });

  it('reads the service curve at the fitted current and independently applies recovery', () => {
    const f = fixture('dc', 'breaker');
    const demand = loadEnvelope(f);
    const app = f.app();
    const ride = app.ride_through!;
    ride.minimum_repeat_interval_s = 0.5;
    ride.service_curve = {
      version: 'protective-device-service-curve.v1',
      source_ref_ids: app.source_ref_ids,
      locator: 'Fictional repeated service, figure one',
      earliest_operation: [
        {
          interpolation: 'linear',
          points: [
            { current_a: 12, time_s: 0.08 },
            { current_a: 16, time_s: 0.05 },
          ],
        },
      ],
    };
    demand.timed_a = 14;
    demand.timed_duration_s = 0.05;
    demand.timed_kind = 'repeating';
    demand.timed_minimum_interval_s = 0.4;
    const proof = () => (sizing(f).output as { service_events: object[] }).service_events;
    expect(proof()).toMatchObject([{ protector: 'unresolved' }]);
    demand.timed_minimum_interval_s = 1;
    expect(proof()).toMatchObject([
      {
        protector: 'satisfied',
        protector_nonoperation: {
          service_curve: { locator: 'Fictional repeated service, figure one' },
        },
      },
    ]);
    demand.timed_duration_s = 0.07;
    expect(proof()).toMatchObject([{ protector: 'unresolved' }]);
    demand.timed_duration_s = 0.05;
    delete ride.service_curve;
    expect(proof()).toMatchObject([{ protector: 'unresolved' }]);
  });

  // The same fitted interruption witness exercises both canonical protection
  // shapes and both electrical domains without sharing source interpretations.
  it.each([
    ['dc', 'fuse'],
    ['dc', 'breaker'],
    ['ac', 'breaker'],
  ] as const)(
    'binds ordinary %s %s interruption when the publication leaves ambient unstated',
    async (domain, style) => {
      const f = fixture(domain, style);
      f.device.manufacturer = 'Fixture';
      f.device.part_number = 'PROTECTIVE-DEVICE';
      f.input.architecture.power_topology.terminal_rating_basis = terminalRatingBasis;
      const voltage = domain === 'dc' ? 'VDC' : 'VAC';
      const working = domain === 'dc' ? '27' : '123';
      const faultVoltage = (domain === 'dc' ? '22 to 27 ' : '118 to 123 ') + voltage;
      const rows = (ambient?: string): [string, string][] => {
        const ambientRow: [string, string][] =
          ambient === undefined ? [] : [['operating ambient', ambient]];
        const common: [string, string][] = [
          ['standard', 'Fictional Junco primary application tests'],
          ['application use', 'Primary'],
          ['working voltage', working + ' ' + voltage],
          ['continuous current', '10 A'],
          ...ambientRow,
        ];
        const prefix = domain.toUpperCase();
        return [
          [prefix + ' bidirectional port line', faultVoltage],
          [prefix + ' bidirectional port load', faultVoltage],
          ['Conductive contact series', 'Port line to port load'],
          ...(style === 'fuse'
            ? ([
                ['DC fuse branch: protected relationship', 'series'],
                ...[
                  ...common,
                  ['form factor', 'fixture-ferrule'],
                  ['interrupting prospective current', '100 to 800 A'],
                  ['interrupting voltage', faultVoltage],
                  ['interrupting DC time constant', '0 to 5 ms'],
                ].map(([label, value]) => ['DC fuse: ' + label, value] as [string, string]),
              ] as [string, string][])
            : ([
                ['Circuit breaker branch: protected relationship', 'series'],
                ...[
                  ...common,
                  ['feed direction', 'Line to load'],
                  ['line port', 'line'],
                  ['series poles', domain === 'dc' ? '2' : '1'],
                  ['interruption prospective current', '100 to 800 A'],
                  ['interruption voltage', faultVoltage],
                  ...(domain === 'dc'
                    ? [['interruption DC time constant', '0 to 5 ms']]
                    : [
                        ['phases', '1'],
                        ['frequency', '59 to 61 Hz'],
                        ['interruption power factor', '0.7 to 1 PF'],
                        ['interruption test basis', 'Published RMS power-factor test'],
                      ]),
                ].map(
                  ([label, value]) =>
                    [prefix + ' breaker application branch: ' + label, value] as [string, string],
                ),
              ] as [string, string][])),
        ];
      };
      const prepare = (ambient?: string) =>
        prepareHtmlProduct(
          'Junco Proven Branch Protector',
          'PROTECTIVE-DEVICE',
          rows(ambient),
          f.device.manufacturer,
        );
      const root = await mkdtemp(join(tmpdir(), 'ordinary-protector-ambient-'));
      const admit = async (directory: string, ambient?: string) => {
        const destination = join(root, directory);
        await mkdir(destination);
        return admitTestProduct(await prepare(ambient), destination, {
          approved_fields: [
            'ports',
            'conductive_relationships',
            'protection',
            'circuit_protection',
          ],
          product_role: style,
          category: style,
        });
      };
      try {
        const omitted = await admit('unstated');
        const declared = await admit('declared', '0 to 10 °C');
        expect(
          (await prepare('unbounded')).bridge.candidate.component_data.circuit_protection,
        ).toBeUndefined();
        expect(omitted.verified.circuit_protection).toMatchObject({
          applications: [{ rating_environment_basis: 'published-protection-environment.v1' }],
        });
        const evaluate = (record: ComponentLibraryRecord) => {
          expect(record.id).toBe(f.device.id);
          return evaluateInstalledSystem(
            f.input,
            f.records().map((item) => (item.id === record.id ? record : item)),
          );
        };
        const interruption = (passport: ReturnType<typeof evaluate>) =>
          passport.decisions.find(({ id }) => id === 'circuit:protect:interruption');
        const inScope = evaluate(omitted.verified);
        const outside = evaluate(declared.verified);
        const pending = evaluate(omitted.unverified);
        expect(interruption(inScope)?.status).toBe('satisfied');
        expect(interruption(outside)?.status).toBe('unresolved');
        expect(interruption(pending)?.status).toBe('unresolved');
        delete f.circuit.ambient_c;
        const unstated = evaluate(omitted.verified);
        const missing = evaluate(declared.verified);
        expect(interruption(unstated)?.status).toBe('satisfied');
        expect(interruption(missing)?.status).toBe('unresolved');
        f.circuit.fault!.prospective_a.max = 810;
        const adverse = evaluate(omitted.verified);
        expect(interruption(adverse)?.status).toBe('blocked');
        captureEngineeringProof('ordinary-protection-environment-' + domain + '-' + style, {
          source: [omitted.review, declared.review],
          inScope,
          outside,
          pending,
          unstated,
          missing,
          adverse,
        });
      } finally {
        await rm(root, { recursive: true });
      }
    },
    30_000,
  );

  it('uses an ordinary reviewed breaker service curve on a fitted repeating load', async () => {
    const f = fixture('dc', 'breaker');
    f.device.manufacturer = 'Fixture';
    f.device.part_number = 'PROTECTIVE-DEVICE';
    const demand = loadEnvelope(f);
    demand.timed_a = 14;
    demand.timed_duration_s = 0.05;
    demand.timed_kind = 'repeating';
    const source = [
      ['DC bidirectional port line', '20 to 30 VDC'],
      ['DC bidirectional port load', '20 to 30 VDC'],
      ['Conductive contact series', 'Port line to port load'],
      ['Circuit breaker branch: protected relationship', 'series'],
      ...[
        ['application use', 'Primary'],
        ['standard', 'Fictional Alder repetitive pulse test'],
        ['operating ambient', '0 to 40 °C'],
        ['working voltage', '30 VDC'],
        ['continuous current', '10 A'],
        ['feed direction', 'Line to load'],
        ['line polarity', 'Positive'],
        ['line port', 'line'],
        ['series poles', '2'],
        ['interruption prospective current', '100 to 800 A'],
        ['interruption voltage', '22 to 27 VDC'],
        ['interruption dc time constant', '0 to 5 ms'],
        ['pre-arcing prospective current', '200 to 650 A'],
        ['pre-arcing voltage', '22 to 27 VDC'],
        ['pre-arcing dc time constant', '1 to 3 ms'],
        ['pre-arcing maximum time', '0.01 s'],
        ['pre-arcing maximum integral', '80 A²s'],
        ['peak let-through prospective current', '250 to 700 A'],
        ['peak let-through voltage', '23 to 27 VDC'],
        ['peak let-through dc time constant', '1 to 4 ms'],
        ['peak let-through maximum current', '220 A'],
        ['ride-through tested current', '12 to 16 A'],
        ['ride-through minimum non-operation time', '0.03 s'],
        ['ride-through minimum repeat interval', '0.5 s'],
        ['ride-through service curve earliest operation interpolation', 'Linear'],
        ['ride-through service curve earliest operation at 12 A', '0.08 s'],
        ['ride-through service curve earliest operation at 16 A', '0.05 s'],
      ].map(([key, value]) => ['DC breaker application coil: ' + key, value] as const),
      ...['line', 'load'].flatMap(
        (point) =>
          [
            ['Connection point ' + point + ' on port ' + point, 'Field conductor terminal'],
            ['Terminal ' + point + ': conductor role', 'Positive'],
            ['Terminal ' + point + ': operating ambient temperature', '0 to 40 °C'],
            ['Terminal ' + point + ': conductor material', 'Copper'],
            ['Terminal ' + point + ': conductor area', '1.5 to 6 mm²'],
            ['Terminal ' + point + ': insulation type', 'fixture-insulation'],
            ['Connection point ' + point + ' tightening torque', '1 to 2 N·m'],
            ['Terminal ' + point + ': terminal rating temperature', '75 °C'],
            ['Terminal ' + point + ': maximum conductor temperature', '90 °C'],
            ['Terminal ' + point + ': terminal mating family', 'fixture-lug'],
            ['Terminal ' + point + ': working DC voltage', '30 VDC'],
            ['Terminal ' + point + ': DC fault energy withstand', '500 A²s'],
            ['Terminal ' + point + ': continuous DC current', '15 A'],
          ] as const,
      ),
    ] as const;
    const draft = await prepareHtmlProduct(
      'Alder Pulse Protector',
      'PROTECTIVE-DEVICE',
      source,
      'Fixture',
      'metadata',
      'engineering-ingestion-contract.v4',
    );
    const temp = await mkdtemp(join(tmpdir(), 'ordinary-breaker-service-'));
    try {
      const ordinary = await admitTestProduct(draft, temp, {
        approved_fields: [
          'ports',
          'connection_points',
          'physical_connection_model',
          'conductive_relationships',
          'protection',
          'circuit_protection',
        ],
        product_role: 'breaker',
        category: 'breaker',
      });
      expect(ordinary.verified.circuit_protection).toMatchObject({
        applications: [
          {
            pre_arcing: { prospective_a: { min: 200, max: 650 }, maximum_a2s: 80 },
            peak_let_through: { prospective_a: { min: 250, max: 700 }, maximum_peak_a: 220 },
          },
        ],
      });
      const evaluate = (interval: number, record: ComponentLibraryRecord) => {
        demand.timed_minimum_interval_s = interval;
        const passport = evaluateInstalledSystem(
          f.input,
          f.records().map((item) => (item.id === record.id ? record : item)),
        );
        const output = passport.decisions.find(
          ({ id }) => id === 'installed-sizing:protect',
        )?.output;
        return {
          passport,
          service: (output as { service_events?: unknown[] } | undefined)?.service_events,
        };
      };
      const recovery = evaluate(0.6, ordinary.verified);
      const early = evaluate(0.4, ordinary.verified);
      const unverified = evaluate(0.6, ordinary.unverified);
      expect(recovery.service).toMatchObject([
        { protector: 'satisfied', protector_nonoperation: { service_curve: {} } },
      ]);
      expect(early.service).toMatchObject([{ protector: 'unresolved' }]);
      expect(unverified.service).toMatchObject([{ protector: 'unresolved' }]);
      captureEngineeringProof('ordinary-fitted-breaker-service-curve', {
        source,
        review: ordinary.review,
        recovery,
        early,
        unverified,
      });
    } finally {
      await rm(temp, { recursive: true });
    }
  });

  it('carries an explicit owner default through Phases 4/5/3 without a standards plan and seals the chosen version', () => {
    const f = fixture('dc', 'breaker', undefined, ownerProfile);
    f.circuit.sizing!.cases[0]!.loads[0]!.duty = {
      classification: 'continuous',
      assumption_id: 'circuit-design',
    };
    expect(f.base.handoff.input.requirements.project_default_policy).toEqual(ownerProfile);
    expect(f.base.handoff.input.requirements.standards_plan).toBeUndefined();
    const authority = syntheticOwnerAuthority(ownerProfile);
    const first = f.run(authority);
    const policy = (p: typeof first) =>
      p.decisions.find((d) => d.id === 'installed-standards:protect');
    expect(policy(first)).toMatchObject({
      status: 'unresolved',
      output: {
        project_default: { id: 'fixture-default', version: '1', active: true },
        compliance: 'not_assessed',
        raw_connected_demand_a: 4,
        ocpd: { standards_a: null, minimum_a: 5 },
        conductor: { minimum_a: 11 },
      },
    });
    f.input.requirements.project_default_policy!.version = '2';
    f.input.requirements.project_default_policy!.scopes[0]!.ocpd!.factors.continuous = 1.5;
    expect(policy(f.run(authority))).toMatchObject({
      output: { project_default: { version: '2', active: false }, ocpd: { minimum_a: 4 } },
    });
    const revised = syntheticOwnerAuthority(f.input.requirements.project_default_policy!);
    expect(policy(f.run(revised))).toMatchObject({
      output: { project_default: { version: '2' }, ocpd: { minimum_a: 6 } },
    });
    expect(
      evaluateInstalledSystem(first.input, f.records(), undefined, authority).passport_digest,
    ).toBe(first.passport_digest);
    const serialized = serializeEngineeringPassport(first, undefined, authority);
    expect(() => parseEngineeringPassport(serialized)).toThrow('does not reproduce');
    expect(parseEngineeringPassport(serialized, undefined, authority).passport_digest).toBe(
      first.passport_digest,
    );
    delete f.circuit.runs[0]!.return_link_ids;
    expect(f.run(revised).decisions.find((d) => d.id === 'installed-sizing:protect')).toMatchObject(
      {
        status: 'unresolved',
        output: {
          voltage_drop: { kind: 'provisional', volts: 0.48, project_default_version: '2' },
        },
      },
    );
    const ac = fixture('ac', 'breaker', undefined, ownerProfile);
    ac.circuit.sizing!.cases[0]!.loads[0]!.duty = {
      classification: 'continuous',
      assumption_id: 'circuit-design',
    };
    expect(policy(ac.run(authority))).toMatchObject({
      output: { project_default: { scope: { id: 'ac-branch' } }, ocpd: { minimum_a: 6 } },
    });
    captureEngineeringProof('project-default-no-standards', {
      generation: f.base.generation,
      selection: f.base.selection,
      first,
    });
  });

  it('leaves missing owner values visible and keeps draft settings inactive', () => {
    const f = fixture('dc', 'breaker');
    expect(
      f.run().decisions.find((d) => d.id === 'installed-project-default:protect'),
    ).toMatchObject({ status: 'unresolved' });
    f.input.requirements.project_default_policy = structuredClone({
      ...ownerProfile,
      activation: { state: 'draft' as const },
    });
    expect(f.run().decisions.find((d) => d.id === 'installed-standards:protect')).toMatchObject({
      status: 'unresolved',
      output: {
        project_default: { active: false },
        obligations: expect.arrayContaining([
          'project_default_unavailable',
          'missing_sizing_minimum:ocpd',
        ]),
      },
    });
  });

  it('changes standards applicability for the same bound component without changing its canonical content', () => {
    const base = policyPlan();
    const rv = fixture('dc', 'breaker', base).run();
    const fixed = fixture('dc', 'breaker', {
      ...base,
      installation: { ...base.installation, class: 'building' },
    }).run();
    const sink = (result: typeof rv) =>
      result.component_bindings.find((b) => b.component_id === 'fixture.sink')?.record_digest;
    expect(sink(rv)).toBeDefined();
    expect(sink(rv)).toBe(sink(fixed));
    expect(rv.input_digest).not.toBe(fixed.input_digest);
    for (const [run, scope] of [
      [rv, 'applicable'],
      [fixed, 'out_of_scope'],
    ] as const)
      expect(run.decisions.find((d) => d.id === 'installed-standards:protect')).toMatchObject({
        output: { profiles: [{ id: 'rvia-dc-2025', scope }] },
      });
  });

  it('carries a versioned plan through actual Phases 4, 5 and 3 and evaluates a sourced marine cap', () => {
    const p = policyPlan('boat');
    const required = [
      'covered_boat_manufacturing_scope',
      'inboard_gasoline_engine',
      'permanently_installed_circuit',
      'ordinary_ungrounded_conductor',
    ];
    const excluded = [
      'current_limiting_resistance_conductor',
      'secondary_ignition_conductor',
      'short_appliance_pigtail',
      'cranking_motor_supply',
    ];
    const plan = {
      ...p,
      circuits: [
        {
          ...p.circuits[0]!,
          premises: [...required, ...excluded].map((id) => ({
            id,
            value: required.includes(id),
            assumption_id: 'circuit-design',
          })),
        },
      ],
    };
    const f = fixture('dc', 'breaker', plan);
    expect(f.base.generation.input.requirements.standards_plan).toEqual(plan);
    expect(f.base.generation.standards_context?.registry_digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(f.base.generation.standards_context?.circuits[0]?.candidates).toContainEqual({
      id: 'us-33cfr-183-i-2025',
      edition: '2025-07-01 annual snapshot',
      scope: 'unresolved',
    });
    expect(f.base.handoff.input.requirements.standards_plan).toEqual(plan);
    f.circuit.runs[0]!.standards_ampacity = {
      current_a: 999,
      assumption_id: 'circuit-design',
      basis_id: '33-cfr-183-table5-2025',
    };
    expect(f.run().decisions.find((d) => d.id === 'installed-standards:protect')).toMatchObject({
      output: { rule_ocpd_ceiling_a: null },
    });
    const tableInstallation = {
      assumption_id: 'circuit-design',
      awg: '18',
      insulation_temperature_c: 60,
      stranded: true,
      engine_space: false,
      routing: 'multiconductor_sheath' as const,
      exposed_extension_in: 3,
      section_425: 'applies' as const,
    };
    f.circuit.runs[0]!.outgoing.table_installation = tableInstallation;
    f.circuit.runs[0]!.return_leg!.table_installation = { ...tableInstallation };
    const phase3 = f.run();
    expect(phase3.decisions.find((d) => d.id === 'installed-standards:protect')).toMatchObject({
      status: 'unresolved',
      output: {
        rule_ocpd_ceiling_a: 15,
        required_ocpd_voltage_v: 24,
        registry_digest: f.base.generation.standards_context!.registry_digest,
        checks: { ocpd_upper_limit: 'satisfied', ocpd_voltage: 'satisfied' },
        compliance: 'not_assessed',
      },
    });
    delete f.circuit.runs[0]!.outgoing.table_installation;
    expect(f.run().decisions.find((d) => d.id === 'installed-standards:protect')).toMatchObject({
      status: 'unresolved',
      output: { obligations: expect.arrayContaining(['missing_qualified_protection_reference']) },
    });
    expect(f.run().decisions.find((d) => d.id === 'installed-zone:protect')?.status).toBe(
      'unresolved',
    );
    captureEngineeringProof('marine-phase4-5-3', {
      generation: f.base.generation,
      selection: f.base.selection,
      input: phase3.input,
      result: phase3,
    });
  });

  it('enforces the authorized 85 A project fallback, then distinguishes the 90 A option from preferred headroom', () => {
    const profile: ProjectDefaultPolicy = {
      ...ownerProfile,
      scopes: [
        {
          id: 'branch-default',
          rationale: 'Synthetic continuous-loading boundary',
          conductor: { basis: 'fallback', factors: { continuous: 1.25, noncontinuous: 1 } },
          ocpd: { basis: 'fallback', factors: { continuous: 1.25, noncontinuous: 1 } },
          preferred_headroom: { fraction: 0.2, basis: 'selected_ocpd' },
        },
      ],
    };
    const f = fixture('dc', 'breaker', undefined, profile);
    f.circuit.continuous_load_a = 68;
    f.circuit.sizing!.cases[0]!.loads[0]!.duty = {
      classification: 'continuous',
      assumption_id: 'circuit-design',
    };
    f.circuit.overload = { current_a: { min: 95, max: 100 }, maximum_clearing_s: 1.2 };
    f.circuit.inrush = { peak_a: 80, duration_s: 0.02 };
    f.app().ride_through = { tested_current_a: { min: 65, max: 100 }, minimum_s: 0.04 };
    loadEnvelope(f).continuous_a = 68;
    f.upstream.ports!.find((p) => p.id === 'feed')!.circuit_operating_envelopes![0]!.continuous_a =
      100;
    const ampacity = (amps: number) => {
      for (const record of [f.device, f.sink, f.upstream])
        for (const point of record.connection_points!)
          point.termination_rating!.continuous_a = amps;
      for (const leg of [f.circuit.runs[0]!.outgoing, f.circuit.runs[0]!.return_leg!]) {
        leg.length_m = 0.25;
        leg.thermal!.ampacity_a = amps;
      }
    };
    const select = (ratings: number[]) => {
      const candidates = ratings.map((rating) =>
        verifySyntheticRecord({
          ...structuredClone(f.device),
          id: 'fixture.policy-' + rating,
          circuit_protection: {
            ...f.device.circuit_protection!,
            applications: [{ ...structuredClone(f.app()), continuous_a: rating }],
          },
        }),
      );
      return evaluateDiscreteProtection(
        f.input,
        [...f.records(), ...candidates],
        'protect',
        candidates.map((p) => ({ id: p.id, component_id: p.id })),
        { projectPolicyAuthority: syntheticOwnerAuthority(profile) },
      );
    };
    ampacity(70);
    const conflict = select([60, 70, 80, 90]);
    expect(conflict).toMatchObject({ selected: null, provisional_candidate: null });
    expect(
      conflict.options.every((o) => o.status === 'blocked' && o.continuous_required_a === 85),
    ).toBe(true);
    ampacity(90);
    const adequate = select([90]);
    expect(adequate).toMatchObject({
      selected: null,
      provisional_candidate: {
        selected_rating_a: 90,
        zone_status: 'unresolved',
        standards: {
          compliance: 'not_assessed',
          conductor: { minimum_a: 85, standards_a: null },
          preferred: { meets: false, target_corrected_ampacity_a: 108 },
        },
      },
    });
    ampacity(110);
    const preferred = select([90]);
    expect(preferred.provisional_candidate?.standards?.preferred).toMatchObject({ meets: true });
    delete f.app().total_clearing;
    expect(select([90]).provisional_candidate).toBe(null);
    captureEngineeringProof('production-fallback-discrete-headroom', {
      conflict,
      adequate,
      preferred,
    });
  });

  it('holds the isolated KLDR015.TXP exact-model replay after its nominal current and voltage fit', () => {
    const f = fixture();
    const leaf = {
      id: 'littelfuse-2022',
      uri: 'https://www.littelfuse.com/assetdocs/kldr-datasheet?assetguid=8f8c3052-d0e1-411d-9a86-62bff0e1cf9a',
      fact_ids: ['kldr.15a.nominal', 'kldr.dc-voltage'],
    };
    f.device.model = 'KLDR015.TXP';
    f.holder.model = 'L60030C1C';
    f.device.source_refs!.push(leaf);
    // Manufacturer observations only cover the listed nominal numbers here.
    // Other limits in this control are synthetic, with unqualified DC test
    // time constant and clearing intentionally withheld.
    f.app().continuous_a = 15;
    f.app().working_voltage_v = 300;
    delete f.app().interruption.dc_time_constant_ms;
    delete f.app().total_clearing;
    delete f.app().ride_through;
    if (f.holder.circuit_protection?.kind === 'fuse_holder') {
      f.holder.circuit_protection.assemblies[0]!.continuous_a = 30;
      delete f.holder.circuit_protection.assemblies[0]!.short_circuit;
    }
    const candidate = evaluateDiscreteProtection(f.input, f.records(), 'protect', [
      { id: 'isolated-kldr', component_id: f.device.id },
    ]);
    expect(candidate.selected).toBeNull();
    expect(candidate.options[0]).toMatchObject({
      status: 'unresolved',
      selected_rating_a: 15,
      continuous_required_a: 4,
      protected_ceiling_a: 15,
      standards: null,
    });
    for (const predicate of ['interruption', 'clearing', 'inrush', 'holder'])
      expect(check(f, predicate).status).toBe('unresolved');
    captureEngineeringProof('isolated-kldr-source-fact-replay', {
      candidate,
      fact_locator: 'KLDR datasheet June 27, 2022 pp. 1, 3, 5',
      content_sha256: 'ed0ef8d2cc1e94ee6bdfe0a7d819b7e795f1a6f4ac6c0a95a24710bfeceb239b',
      remainingFixtureValues:
        'Synthetic operating and fitted limits. No manufacturer or installation approval.',
    });
  });

  it('sizes the common load once in every independently enforced operating state', () => {
    const f = fixture('dc', 'breaker');
    const intent = f.circuit.sizing!;
    const ordinary = intent.cases[0]!;
    const base = loadEnvelope(f);
    base.continuous_a = 40;
    const inputPort = f.sink.ports!.find(({ id }) => id === 'input')!;
    const route = f.input.requirements.supplies.find(({ id }) => id === 'fitted-branch')!;
    for (const [name, amperes] of [
      ['second', 30],
      ['common', 10],
    ] as const) {
      const from = route.to;
      const binding = 'sink.' + name;
      const edge = 'fixture-' + name;
      f.sink.ports!.push({
        ...inputPort,
        id: name,
        circuit_operating_envelopes: [{ ...base, id: name, continuous_a: amperes }],
      });
      f.topology.bindings.push({
        id: binding,
        instance_id: 'sink',
        port_id: name,
        domain_id: 'fitted',
      });
      f.topology.edges.push({ id: edge, kind: 'wire', from, to: binding });
      route.to = binding;
      route.edge_ids.push(edge);
      ordinary.loads.push({ binding_id: binding, envelope_id: name });
    }
    f.circuit.continuous_load_a = 80;
    f.app().continuous_a = 80;
    intent.provisional_drop = {
      kind: 'volts',
      value: 0.05,
      basis_voltage_v: 24,
      assumption_id: 'circuit-design',
    };
    f.upstream.ports!.find(
      ({ id }) => id === 'feed',
    )!.circuit_operating_envelopes![0]!.continuous_a = 100;
    expect(sizing(f)).toMatchObject({ output: { requirements: { continuous_required_a: 80 } } });

    const independent = ordinary.loads.splice(1, 1)[0]!;
    intent.cases.push({
      id: 'second-state',
      direction: 'forward',
      sources: structuredClone(ordinary.sources),
      loads: [independent, ordinary.loads[1]!],
    });
    expect(sizing(f)).toMatchObject({ output: { requirements: { continuous_required_a: null } } });
    f.sink.operating_exclusion_controls = [
      {
        id: 'fixture-interlock',
        kind: 'interlock',
        source_ref_ids: ['fixture.manual'],
        states: [
          { id: 'first-and-common', enabled_outputs: ['input', 'common'] },
          { id: 'second-and-common', enabled_outputs: ['second', 'common'] },
        ],
      },
    ];
    intent.noncoincidence = {
      controller_instance_id: 'sink',
      control_id: 'fixture-interlock',
      assumption_id: 'circuit-design',
      states: [
        { case_id: ordinary.id, state_id: 'first-and-common' },
        { case_id: 'second-state', state_id: 'second-and-common' },
      ],
      connections: ['input', 'second', 'common'].map((port) => ({
        controller_binding_id: 'sink.' + port,
        load_binding_id: 'sink.' + port,
        wire_edge_ids: [],
      })),
    };
    expect(sizing(f)).toMatchObject({
      output: {
        requirements: { continuous_required_a: 50 },
        diversity: { method: 'interlock', connected_load_a: 80, design_case_maximum_a: 50 },
      },
    });
  });

  it.each(['manufacturer_modes', 'interlock', 'load_control'] as const)(
    'enforces %s states and rejects advisory-only noncoincidence',
    async (kind) => {
      const f = fixture('dc', 'breaker');
      const cases = f.circuit.sizing!.cases;
      const loads = cases[0]!.loads;
      const original = loadEnvelope(f);
      original.continuous_a = 30;
      const firstPort = f.sink.ports!.find((p) => p.id === 'input')!;
      f.sink.ports!.push({
        ...firstPort,
        id: 'second',
        circuit_operating_envelopes: [{ ...original, id: 'second-demand', continuous_a: 38 }],
      });
      f.topology.bindings.push({
        id: 'sink.second',
        instance_id: 'sink',
        port_id: 'second',
        domain_id: 'fitted',
      });
      f.topology.edges.push({
        id: 'second-leg',
        kind: 'wire',
        from: 'sink.input',
        to: 'sink.second',
      });
      const route = f.input.requirements.supplies.find((s) => s.id === 'fitted-branch')!;
      route.to = 'sink.second';
      route.edge_ids.push('second-leg');
      f.circuit.continuous_load_a = 70;
      f.app().continuous_a = 70;
      f.circuit.sizing!.provisional_drop = {
        kind: 'volts',
        value: 0.05,
        basis_voltage_v: 24,
        assumption_id: 'circuit-design',
      };
      f.upstream.ports!.find(
        (p) => p.id === 'feed',
      )!.circuit_operating_envelopes![0]!.continuous_a = 100;
      loads.push({ binding_id: 'sink.second', envelope_id: 'second-demand' });
      expect(sizing(f)).toMatchObject({ output: { requirements: { continuous_required_a: 68 } } });
      const second = loads.pop()!;
      cases.push({
        id: 'second-case',
        direction: 'forward',
        sources: structuredClone(cases[0]!.sources),
        loads: [second],
      });
      expect(sizing(f)).toMatchObject({
        output: {
          requirements: { continuous_required_a: null },
          diversity: { method: 'unverified_concurrency', connected_load_a: 68 },
        },
      });
      f.sink.operating_exclusion_controls = [
        {
          id: 'control',
          kind,
          source_ref_ids: ['fixture.manual'],
          states: [
            { id: 'first', enabled_outputs: ['input'] },
            { id: 'second', enabled_outputs: ['second'] },
          ],
        },
      ];
      f.circuit.sizing!.noncoincidence = {
        controller_instance_id: 'sink',
        control_id: 'control',
        assumption_id: 'circuit-design',
        states: [
          { case_id: cases[0]!.id, state_id: 'first' },
          { case_id: 'second-case', state_id: 'second' },
        ],
        connections: ['sink.input', 'sink.second'].map((id) => ({
          load_binding_id: id,
          controller_binding_id: id,
          wire_edge_ids: [],
        })),
      };
      const verified = sizing(f);
      expect(verified).toMatchObject({
        status: 'unresolved',
        output: {
          requirements: { continuous_required_a: 38 },
          diversity: {
            method: kind,
            connected_load_a: 68,
            design_case_maximum_a: 38,
            evidence: { source_ref_ids: ['fixture.manual'] },
          },
        },
      });
      if (kind === 'load_control') {
        const rows = [
          ['DC bidirectional power port input', '16 to 27 VDC'],
          ['DC bidirectional power port second', '16 to 27 VDC'],
          ['DC input power port return', '16 to 27 VDC'],
          ['Connection point input on port input', 'Field conductor terminal'],
          ['Connection point second on port second', 'Field conductor terminal'],
          ['Connection point return on port return', 'Field conductor terminal'],
          ['Terminal input: conductor role', 'Positive'],
          ['Terminal second: conductor role', 'Positive'],
          ['Terminal return: conductor role', 'Negative'],
          ['Exclusion control control: control kind', 'Load control'],
          ['Exclusion control control: state coverage', 'All permitted states'],
          ['Exclusion control control: state first', 'input'],
          ['Exclusion control control: state second', 'second'],
          ['Exclusion control control: state stopped', 'None'],
          ...[
            ['demand', 'input', '30 A'],
            ['second-demand', 'second', '38 A'],
          ].flatMap(([id, port, load]) => [
            [
              'DC operating service ' + id + ' at port ' + port + ': service type',
              'Draws from the circuit',
            ],
            [
              'DC operating service ' + id + ' at port ' + port + ': operating voltage',
              '16 to 27 VDC',
            ],
            ['DC operating service ' + id + ' at port ' + port + ': continuous current', load],
          ]),
        ] as readonly (readonly [string, string])[];
        const prepared = await prepareHtmlProduct(
          'Twin Duty Actuator Station',
          'SINK',
          rows,
          'Fixture',
          'metadata',
          'engineering-ingestion-contract.v4',
        );
        const root = await mkdtemp(join(tmpdir(), 'fitted-electrical-control-source-'));
        try {
          const ordinary = await admitTestProduct(prepared, root, {
            approved_fields: [
              'ports',
              'connection_points',
              'physical_connection_model',
              'operating_exclusion_controls',
            ],
            category: 'other',
            product_role: 'other',
          });
          const evaluate = (record: ComponentLibraryRecord) =>
            evaluateInstalledSystem(
              f.input,
              f.records().map((product) => (product.id === record.id ? record : product)),
            );
          const fit = evaluate(ordinary.verified);
          const pending = evaluate(ordinary.unverified);
          const fitSizing = fit.decisions.find(({ id }) => id === verified.id);
          const pendingSizing = pending.decisions.find(({ id }) => id === verified.id);
          expect(fitSizing).toMatchObject({
            output: {
              requirements: { continuous_required_a: 38 },
              diversity: {
                method: 'load_control',
                connected_load_a: 68,
                design_case_maximum_a: 38,
              },
            },
          });
          expect(pendingSizing).toMatchObject({
            output: { requirements: { continuous_required_a: null } },
          });
          captureEngineeringProof('ordinary-fitted-electrical-control', {
            source: rows,
            review: ordinary.review,
            passport: fit,
            pre_verification_sizing: pendingSizing,
          });
        } finally {
          await rm(root, { recursive: true });
        }
      }
      f.input.assumptions.push({
        id: 'advisory',
        origin: 'user',
        statement: 'I expect to avoid running both',
      });
      f.circuit.sizing!.noncoincidence.assumption_id = 'advisory';
      expect(sizing(f)).toMatchObject({
        output: { requirements: { continuous_required_a: null } },
      });
      f.circuit.sizing!.noncoincidence.assumption_id = 'circuit-design';
      f.sink.operating_exclusion_controls[0]!.states.push({
        id: 'all',
        enabled_outputs: ['input', 'second'],
      });
      expect(sizing(f)).toMatchObject({
        output: { requirements: { continuous_required_a: null } },
      });
      captureEngineeringProof('diversity-' + kind.replaceAll('_', '-'), {
        verified,
        unverified: sizing(f),
      });
    },
  );
});
