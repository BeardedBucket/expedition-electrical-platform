import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import {
  designHistoricalDcSystems as designDcSystems,
  evaluateHistoricalInstalledSystem as evaluateInstalledSystem,
} from './fixtures/historical-operating-evaluation.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { passportDigest } from '../src/portable-json.js';
import type { WholeSystemEvaluationInput } from '../src/engineering-passport-contracts.js';
import type { InstalledPowerTopology } from '../src/installed-power-topology.js';
import { solveDcFaultNetwork } from '../src/dc-fault-network.js';
import { missionReference } from './fixtures/mission-design-products.js';
import { designHighDutyRequirements } from './fixtures/dc-design-products.js';
import { fittedPort, revisedFixture } from './fixtures/parallel-conductor-products.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import { evaluateInstalledSystem as evaluateCurrentInstalledSystem } from '../src/whole-system-evaluator.js';

const range = (min: number, max = min) => ({ min, max });

export function automaticFaultReference(): DcDesignInput {
  const { additional_sources: _auxiliary, ...base } = missionReference({
    id: 'fictional-automatic-dc-faults',
    horizon_h: 1,
    initialAboveReserveWh: 800,
    vehicle: true,
  });
  const { storage_fault: _, combined_house_fault: _combined, ...installation } = base.installation;
  const overload = { current_a: range(35, 52), maximum_clearing_s: 0.2 };
  const { input_fault: _in, output_fault: _out, ...source } = base.source!;
  const { assembly: _assembly, ...storage } = base.storage;
  const assumption_id = 'fictional.e6c2-fault-envelope';
  const batteryState = { soc: range(0.1, 0.8), cell_temperature_c: range(10, 35) };
  const bank = base.catalog.find(({ battery }) => battery)!;
  const charger = base.catalog.find(({ id }) => id.endsWith('.00-charger-960-w'))!;
  const catalog = base.catalog.map((record) => {
    const protection = record.circuit_protection;
    if (protection?.kind === 'breaker')
      return revisedFixture(record, {
        circuit_protection: {
          ...protection,
          applications: protection.applications.map((row) => ({
            ...row,
            interruption: { ...row.interruption, prospective_a: range(12, 180) },
            total_clearing: {
              ...row.total_clearing!,
              prospective_a: range(12, 180),
              maximum_s: 0.002,
              maximum_a2s: 40,
            },
            breaker: { ...row.breaker, direction: 'bidirectional' },
          })),
        },
      });
    return record.integral_source_protection
      ? revisedFixture(record, {
          integral_source_protection: record.integral_source_protection.map((row) => ({
            ...row,
            minimum_fault_a: 12,
            maximum_fault_a: 180,
          })),
        })
      : record;
  });
  return {
    ...base,
    schema_version: 'dc-system-design.v14',
    source,
    storage,
    assumptions: [
      ...base.assumptions,
      {
        id: assumption_id,
        origin: 'project',
        statement:
          'In this fictional radial installation, each fault waveform through qualified clearing is bounded by the applicable prospective envelope with no overshoot or restart. The 1 ms loop time constant and open-only contributions are supported for the 20 °C equipment ambient and the declared fault conductor temperatures. All numbers apply only to the exact fitted synthetic identities.',
      },
    ],
    installation: { ...installation, overload },
    distribution_groups: [
      {
        id: 'remote',
        load_ids: [base.loads[0]!.id],
        feeder_length_m: 2,
        charging_source_id: source.id,
      },
    ],
    operating_cases: [{ ...base.operating_cases[0]!, hours: 1, requested_charge_a: 0 }],
    catalog,
    max_design_attempts: 1,
    automatic_dc_fault_basis: {
      version: 'automatic-dc-fault-basis.v1',
      assumption_id,
      conductor_temperature_c: range(20, 50),
      ambient_temperature_c: range(20),
      battery_state: batteryState,
      fault: { kind: 'bolted_positive_to_negative' },
      dc_time_constant_ms: 1,
      required_maximum_clearing_s: 0.002,
      sources: [
        {
          component_id: bank.id,
          port_id: bank.ports![0]!.id,
          assumption_id,
          voltage_v: range(24),
          available_s: 0.02,
          battery_state: batteryState,
          response: {
            kind: 'resistive_voltage_source',
            internal_resistance_ohm: range(0.37, 0.39),
          },
        },
        {
          component_id: source.component_id!,
          port_id: 'feed',
          assumption_id,
          voltage_v: range(48),
          available_s: 0.02,
          response: { kind: 'resistive_voltage_source', internal_resistance_ohm: range(1.4, 1.6) },
        },
        {
          component_id: charger.id,
          port_id: 'out',
          assumption_id,
          voltage_v: range(24),
          available_s: 0.02,
          response: {
            kind: 'current_limited_output',
            prospective_a: range(25, 28),
            compliance_voltage_v: range(0, 24),
          },
        },
      ],
      contacts: [
        {
          mating_family: 'fictional compression terminal',
          material: 'copper',
          resistance_ohm: range(0.0005, 0.0006),
        },
      ],
      passive_paths: catalog.flatMap((record) =>
        (record.conductive_relationships ?? []).map(({ id }) => ({
          component_id: record.id,
          relationship_id: id,
          resistance_ohm: range(0.0001, 0.0002),
          withstand_a2s: 200,
          maximum_clearing_s: 0.02,
        })),
      ),
      coincident: [
        {
          source_endpoint_ids: ['storage.dc', 'charging.main.dc'],
          assumption_id,
          interruption: 'open_only',
        },
      ],
    },
  };
}

export function physicalFaultReference(): DcDesignInput {
  const base = automaticFaultReference();
  const assumption_id = 'fictional.branch-return-tap';
  return {
    ...base,
    id: 'fictional-physical-dc-fault-sites',
    schema_version: 'dc-system-design.v15',
    assumptions: [
      ...base.assumptions,
      {
        id: assumption_id,
        origin: 'project',
        statement:
          'Both exposed terminals of the fictional single-pole branch breaker are next to the actual upstream rail negative lug of the load return. A connection-site fault can span either terminal and that exact lug. Its rail spoke supplies the additional negative resistance. The downstream cable is outside both terminal-site fault paths.',
      },
    ],
    automatic_dc_fault_basis: {
      ...base.automatic_dc_fault_basis!,
      version: 'automatic-dc-fault-basis.v2',
      passive_paths: base.automatic_dc_fault_basis!.passive_paths!.map((row) => ({
        ...row,
        working_voltage_v: 60,
        ...(row.relationship_id.endsWith('.rail')
          ? { rail_layout: 'terminal_spokes_to_common_node' as const }
          : {}),
      })),
      branch_return_taps: [{ load_id: base.loads[0]!.id, assumption_id }],
    },
  };
}

function parallelFaultReference(input: DcDesignInput): DcDesignInput {
  const basis = input.automatic_dc_fault_basis!;
  return {
    ...input,
    catalog: input.catalog.map((record) =>
      record.id.endsWith('.main-rail-24') ? fittedPort(record, 'bus') : record,
    ),
    automatic_dc_fault_basis: {
      ...basis,
      parallel_fault: {
        assumption_id: basis.assumption_id,
        basis: 'full_current_on_any_surviving_leg',
      },
    },
    parallel_feeders: [
      {
        feeder_id: 'remote',
        alternatives: ['parallel'],
        positive_count: 2,
        negative_count: 2,
        assumption_id: basis.assumption_id,
      },
    ],
  };
}

type Location = {
  location: string;
  status: string;
  reason?: string;
  unestablished_sections?: unknown[];
  prospective_a?: { min: number; max: number };
  sources: { source_endpoint_id: string; path: { id: string; parent: string; child: string }[] }[];
  sections?: {
    id: string;
    resistance_ohm: { min: number; max: number };
    positive: unknown[];
    negative: unknown[];
    passive_paths: unknown[];
    return_link_ids: string[];
  }[];
  interruption_states?: { active_source_ids: string[]; total: { min: number; max: number } }[];
};
type Receipt = {
  receipt_digest: string;
  expected_receipt_digest: string | null;
  locations: Location[];
  conflicts: string[];
  withstand: { edge_id: string; status: string; constant_current_upper_a2s: number }[];
};
const reference = automaticFaultReference();

describe('v2 physical DC fault qualification', () => {
  const input = physicalFaultReference();
  let design: ReturnType<typeof designDcSystems>;
  let installed: WholeSystemEvaluationInput;
  let topology: InstalledPowerTopology;
  type Band = { min: number; max: number };
  type PhysicalLocation = Location & {
    physical_site: {
      positive: { point_id?: string; relationship_id?: string } | null;
      negative: { point_id?: string; relationship_id?: string } | null;
      return_ohm: Band | null;
    };
  };
  type PhysicalReceipt = Omit<Receipt, 'locations'> & {
    locations: PhysicalLocation[];
    physical_exposures: {
      kind: string;
      conductor?: string;
      id: string;
      point_id?: string;
      instance_id?: string;
      relationship_id?: string;
      cases: {
        location: string;
        active_source_ids: string[];
        feed_endpoints: string[];
        current: Band;
      }[];
      status: string;
      constant_current_upper_a2s: number;
    }[];
    circuit_studies: {
      id: string;
      status: string;
      coverage_digest: string | null;
      derived: Band | null;
      reason: string;
    }[];
    evaluated_fault: { kind: string; resistance_ohm?: Band };
  };
  const receipt = (proof: ReturnType<typeof evaluateInstalledSystem>) => {
    const { decision } = findReceipt(proof);
    return { decision, data: decision.inputs as PhysicalReceipt };
  };
  beforeAll(() => {
    design = designDcSystems(input);
    const proof = design.candidates[0]!.scenarios[0]!.recommendation.options[0]!.passport;
    installed = proof.input;
    topology = installed.architecture.power_topology;
  }, 90_000);

  const reprove = (changes: Partial<InstalledPowerTopology>, catalog = input.catalog) =>
    evaluateInstalledSystem(
      {
        ...installed,
        architecture: { ...installed.architecture, power_topology: { ...topology, ...changes } },
      },
      catalog,
    );
  const faultsOf = (proof: ReturnType<typeof evaluateInstalledSystem>) => receipt(proof).data;
  const site = (data: PhysicalReceipt, suffix: string) =>
    data.locations.find(({ location }) => location.endsWith(suffix))!;
  const cut = 'branch-protector.auxiliary-drive.device';

  it('retains binding edition, exact exception witness and unresolved or physically inapplicable rule scope', () => {
    const scope_id = 'fictional-marine-branch';
    const premiseAssumption = 'fictional.marine-branch-rule-scope';
    const ordinary = [
      'covered_boat_manufacturing_scope',
      'inboard_gasoline_engine',
      'permanently_installed_circuit',
      'ordinary_ungrounded_conductor',
    ].map((id) => ({ id, value: true, assumption_id: premiseAssumption }));
    const exclusions = [
      'current_limiting_resistance_conductor',
      'secondary_ignition_conductor',
      'short_appliance_pigtail',
      'cranking_motor_supply',
    ].map((id) => ({ id, value: false, assumption_id: premiseAssumption }));
    const plan = {
      version: 'electrical-standards-plan.v2',
      registry_version: 'expedition-2026-12-09.v2',
      installation: { class: 'boat', country: 'US', assessment: 'new', date: '2026-12-09' },
      selections: [{ profile_id: 'us-33cfr-183-i-2025', use: 'binding' }],
      circuits: [
        {
          id: scope_id,
          scope: 'branch',
          domain: 'dc',
          premises: [...ordinary, ...exclusions],
        },
      ],
    } satisfies NonNullable<DcDesignInput['standards_plan']>;
    const result = designDcSystems({
      ...input,
      assumptions: [
        ...input.assumptions,
        {
          id: premiseAssumption,
          origin: 'project',
          statement:
            'Fictional boat manufacturing and branch classification. The independently varied exception case uses the short final appliance lead in this fixture. No new regulatory applicability is asserted outside this synthetic branch.',
        },
      ],
      installation: { ...input.installation, source_to_protector_length_m: 0.05 },
      loads: input.loads.map((load) => ({
        ...load,
        branch_length_m: 0.17,
        standards_circuit_id: scope_id,
      })),
      standards_plan: plan,
    });
    expect(result.schema_version).toBe('dc-system-design-result.v24');
    captureEngineeringProof('e8-v24-standards-dispositions', result);
    const installed = result.candidates[0]!.scenarios[0]!.recommendation.options[0]!.passport;
    const ruleId = 'us-183-455-c1-low-voltage-cap';
    const standardTrace = (proof: typeof installed) =>
      proof.decisions.find(({ id }) => id === 'installed-standards:' + cut)?.output;
    expect(standardTrace(installed)).toMatchObject({
      rule_dispositions: expect.arrayContaining([
        expect.objectContaining({
          id: ruleId,
          disposition: 'applied',
          authority: 'binding',
          adoption: expect.objectContaining({ country: 'US' }),
        }),
      ]),
    });
    const replay = (standards_plan: typeof plan) =>
      evaluateInstalledSystem(
        {
          ...installed.input,
          requirements: { ...installed.input.requirements, standards_plan },
        },
        input.catalog,
      );
    const pigtail = { ...exclusions[2]!, value: true };
    const premises = [
      ...ordinary,
      ...exclusions.map((row) => (row.id === pigtail.id ? pigtail : row)),
    ];
    const excepted = replay({ ...plan, circuits: [{ ...plan.circuits[0]!, premises }] });
    expect(standardTrace(excepted)).toMatchObject({
      rule_dispositions: expect.arrayContaining([
        expect.objectContaining({
          id: ruleId,
          disposition: 'exception_applies',
          exception_premises: [pigtail],
        }),
      ]),
    });
    const missing = replay({ ...plan, circuits: [{ ...plan.circuits[0]!, premises: ordinary }] });
    expect(standardTrace(missing)).toMatchObject({
      rule_dispositions: expect.arrayContaining([
        expect.objectContaining({ id: ruleId, disposition: 'unresolved', exception_premises: [] }),
      ]),
    });
    const unrelated = replay({ ...plan, installation: { ...plan.installation, class: 'rv' } });
    expect(standardTrace(unrelated)).toMatchObject({
      rule_dispositions: expect.arrayContaining([
        expect.objectContaining({
          id: ruleId,
          disposition: 'inapplicable',
          exception_premises: [],
        }),
      ]),
    });
  }, 90_000);

  it('reconstructs declared branch ceiling and advisory margins from the fitted legs', () => {
    const assumedBy = input.installation.assumption_id;
    const catalog = input.catalog.map((record) => {
      const spec = record.circuit_protection;
      return spec?.kind !== 'breaker'
        ? record
        : revisedFixture(record, {
            circuit_protection: {
              ...spec,
              applications: spec.applications.map((application) => ({
                ...application,
                nominal_a: application.nominal_a ?? application.continuous_a,
              })),
            },
          });
    });
    const proposed = designDcSystems({
      ...input,
      catalog,
      automatic_dc_fault_basis: {
        ...input.automatic_dc_fault_basis!,
        version: 'automatic-dc-fault-basis.v3',
      },
      loads: input.loads.map((load) => ({
        ...load,
        protection_design: {
          version: 'circuit-protection-design.v1',
          assumption_id: assumedBy,
          conductor_ampacity_above_nominal: true,
          margins: [
            { target: 'conductor', method: 'add_to_demand', fraction: 0.2 },
            { target: 'conductor', method: 'maximum_utilization', fraction: 0.8 },
            { target: 'voltage_drop', method: 'maximum_utilization', fraction: 0.001 },
          ],
        },
      })),
    });
    expect(proposed.schema_version).toBe('dc-system-design-result.v23');
    captureEngineeringProof('e8-dc-branch-protection', proposed);
    const proof = proposed.candidates[0]!.scenarios[0]!.recommendation.options[0]!.passport;
    expect(proof.evaluator_revision).toBe('installed-system-proof/1.27.0');
    const id = 'circuit:' + cut + ':project-conductor-protection-ceiling';
    const solved = proof.decisions.find((decision) => decision.id === id)!;
    expect(solved.status).toBe('satisfied');
    expect(
      proof.decisions.find(({ id }) => id === 'installed-design-margins:' + cut),
    ).toMatchObject({
      status: 'satisfied',
      inputs: {
        authority_established: true,
        margins: expect.arrayContaining([
          expect.objectContaining({ target: 'voltage_drop', recommendation: 'limited_headroom' }),
        ]),
      },
    });
    const { selected_nominal_ocpd_a: nominal } = solved.inputs as {
      selected_nominal_ocpd_a: number;
    };
    const fitted = proof.input.architecture.power_topology;
    const changed = evaluateInstalledSystem(
      {
        ...proof.input,
        architecture: {
          ...proof.input.architecture,
          power_topology: {
            ...fitted,
            installed_circuits: fitted.installed_circuits!.map((circuit) =>
              circuit.protective_edge_id !== cut
                ? circuit
                : {
                    ...circuit,
                    runs: circuit.runs.map((run) => ({
                      ...run,
                      return_leg: {
                        ...run.return_leg!,
                        thermal: { ...run.return_leg!.thermal!, ampacity_a: nominal },
                      },
                    })),
                  },
            ),
          },
        },
      },
      catalog,
    );
    expect(changed.decisions.find((decision) => decision.id === id)).toMatchObject({
      status: 'blocked',
      inputs: { corrected_ampacity_a: nominal, selected_nominal_ocpd_a: nominal },
    });
  }, 90_000);

  it('carries exact branch standards scope through requirements-driven fitting and the Passport', () => {
    const scope = 'fictional-transportable-branch';
    const declaration = designDcSystems({
      ...input,
      loads: input.loads.map((load) => ({ ...load, standards_circuit_id: scope })),
      standards_plan: {
        version: 'electrical-standards-plan.v1',
        registry_version: 'expedition-2026-12-09.v2',
        installation: { class: 'mobile_transportable_unit', assessment: 'new', date: '2026-12-09' },
        circuits: [{ id: scope, scope: 'branch', domain: 'dc' }],
        selections: [{ profile_id: 'iec-60364-7-717-2026', use: 'binding' }],
      },
    });
    const proof = declaration.candidates[0]!.scenarios[0]!.recommendation.options[0]!.passport;
    captureEngineeringProof('e8-dc-standards-applicability-hold', declaration);
    expect(proof.decisions.find(({ id }) => id === 'installed-standards:' + cut)).toMatchObject({
      status: 'unresolved',
      inputs: { scope_id: scope, scope_matches: true },
      output: {
        profiles: [{ scope: 'unresolved', adoption: null }],
        applied_rules: [],
      },
    });
  }, 90_000);

  it('qualifies independently placed line- and load-side fault connections', () => {
    const candidate = design.candidates[0]!;
    const proof = candidate.scenarios[0]!.recommendation.options[0]!.passport;
    const { decision, data } = receipt(proof);
    const extra = {
      open: data.locations.filter(({ status }) => status !== 'satisfied'),
      parts: data.physical_exposures
        .filter(({ status }) => status !== 'satisfied')
        .map(({ id, status }) => [id, status]),
      decisive: proof.decisions
        .filter(({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing')
        .map(({ id, status }) => [id, status]),
    };
    expect(decision.status, JSON.stringify(extra)).toBe('satisfied');
    expect(candidate.status, JSON.stringify(extra)).toBe('satisfied');
    expect(design.schema_version).toBe('dc-system-design-result.v16');
    const line = data.locations.find(({ location }) => location.endsWith('.line'))!;
    const load = data.locations.find(({ location }) => location.endsWith('.load'))!;
    expect(line.physical_site.positive?.point_id).toBe('line.positive');
    expect(load.physical_site.positive?.point_id).toBe('load.positive');
    expect(line.physical_site.negative).toEqual(load.physical_site.negative);
    expect(line.physical_site.return_ohm).toEqual(range(0.0001, 0.0002));
    expect(line.sources.every(({ path }) => path.every(({ id }) => !id.endsWith('.device')))).toBe(
      true,
    );
    expect(load.sources.every(({ path }) => path.some(({ id }) => id.endsWith('.device')))).toBe(
      true,
    );
    expect(line.prospective_a?.min).toBeGreaterThan(load.prospective_a!.min);
    expect(line.prospective_a?.max).toBeGreaterThan(load.prospective_a!.max);
    for (const point of [line, load]) {
      const battery = point.sources.find(
        ({ source_endpoint_id }) => source_endpoint_id === 'storage.dc',
      )!;
      const limiter = point.sources.find(
        ({ source_endpoint_id }) => source_endpoint_id === 'charging.main.dc',
      )!;
      const common = new Set(limiter.path.map(({ id }) => id));
      const sections = new Map(
        point.sections!.map(({ id, resistance_ohm }) => [id, resistance_ohm]),
      );
      const ohms = (shared: boolean, end: keyof Band) =>
        battery.path
          .filter(({ id }) => common.has(id) === shared)
          .reduce((total, { id }) => total + sections.get(id)![end], 0);
      // Kirchhoff: V = (I - Ilimiter) * Rbattery + I * Rshared.
      // Positive source voltage and the exact short return include the rail
      // spoke, while the downstream load return contributes no cable length.
      const closed = (end: keyof Band, internal: number, limit: number) => {
        const rb = internal + ohms(false, end);
        const shared = ohms(true, end) + point.physical_site.return_ohm![end];
        return (24 + limit * rb) / (rb + shared);
      };
      expect(point.prospective_a!.min).toBeLessThanOrEqual(closed('max', 0.39, 25));
      expect(point.prospective_a!.max).toBeGreaterThanOrEqual(closed('min', 0.37, 28));
      expect(point.sections!.some(({ id }) => id.endsWith('.out'))).toBe(false);
    }
    expect(site(data, 'demand.auxiliary-drive').prospective_a!.min).toBeCloseTo(77.79, 2);
    expect(site(data, 'demand.auxiliary-drive').prospective_a!.max).toBeCloseTo(85.24, 2);
    expect(site(data, 'domain.source.main').prospective_a).toEqual(range(30, 48 / 1.4));
  });

  it.each(['missing', 'incorrect point', 'incorrect owner'] as const)(
    'holds a single-pole site with %s negative attachment',
    (mutation) => {
      const study = topology.automatic_dc_faults!;
      const tap = study.branch_return_taps![0]!;
      const branch_return_taps =
        mutation === 'missing'
          ? []
          : [
              {
                ...tap,
                ...(mutation === 'incorrect point'
                  ? { negative_point_id: 'bus.negative.8' }
                  : { negative_wire_edge_id: 'e2' }),
              },
            ];
      const { decision, data } = receipt(
        reprove({ automatic_dc_faults: { ...study, branch_return_taps } }),
      );
      expect(decision.status).toBe('unresolved');
      expect(site(data, '.line')).toMatchObject({
        status: 'unresolved',
        physical_site: { positive: { point_id: 'line.positive' }, negative: null },
      });
      expect(site(data, '.load')).toMatchObject({
        status: 'unresolved',
        physical_site: { positive: { point_id: 'load.positive' }, negative: null },
      });
    },
  );

  it('loads the shared physical branch return and the shorter rail spoke with simultaneous current', () => {
    const find = (data: PhysicalReceipt) =>
      data.physical_exposures.find(
        ({ conductor, id, kind }) =>
          kind === 'conductor' && conductor === 'negative' && id.includes('auxiliary-drive.out'),
      )!;
    const baseline = reprove({});
    const accepted = faultsOf(baseline);
    expect(accepted.physical_exposures.filter(({ id }) => id === find(accepted).id)).toHaveLength(
      1,
    );
    expect(find(accepted).status).toBe('satisfied');
    expect(find(accepted).constant_current_upper_a2s).toBeCloseTo(14.53, 2);
    const returnTap = topology.automatic_dc_faults!.branch_return_taps![0]!;
    const tap = accepted.physical_exposures.find(
      ({ kind, point_id, instance_id, cases }) =>
        kind === 'rail_spoke' &&
        point_id === returnTap.negative_point_id &&
        instance_id === returnTap.negative_binding_id &&
        cases.some(({ location }) => location.endsWith('.line')),
    )!;
    expect(
      tap.cases.some(
        ({ location, feed_endpoints }) => location.endsWith('.line') && feed_endpoints.length === 2,
      ),
    ).toBe(true);
    const branchExclusive = accepted.physical_exposures.find(
      ({ kind, id }) => kind === 'conductor' && id.includes('e9.negative'),
    )!;
    const upToFault = branchExclusive.cases.filter(({ location }) => location.endsWith('.load'));
    expect(upToFault).toHaveLength(2);
    expect(
      upToFault.every(
        ({ feed_endpoints }) =>
          feed_endpoints[0] === 'charging.main.dc' && feed_endpoints.length === 1,
      ),
    ).toBe(true);

    const index = tap.relationship_id!;
    const study = topology.automatic_dc_faults!;
    const weaken = (missing: boolean) => ({
      ...study,
      basis: {
        ...study.basis,
        passive_paths: study.basis.passive_paths!.flatMap((row) =>
          row.relationship_id !== index ? [row] : missing ? [] : [{ ...row, withstand_a2s: 9 }],
        ),
      },
    });
    const excessive = reprove({ automatic_dc_faults: weaken(false) });
    const duty = faultsOf(excessive).physical_exposures.find(({ id }) => id === tap.id)!;
    expect(duty.status).toBe('blocked');
    expect(
      duty.cases
        .filter(({ feed_endpoints }) => feed_endpoints.length === 1)
        .every(({ current }) => current.max ** 2 * 0.002 < 9),
    ).toBe(true);
    const independent = excessive.decisions.filter(({ id }) =>
      id.startsWith('automatic-source-terminal:'),
    );
    expect(independent).toHaveLength(3);
    expect(independent.every(({ status }) => status === 'satisfied')).toBe(true);
    const unresolved = receipt(reprove({ automatic_dc_faults: weaken(true) }));
    expect(unresolved.decision.status).toBe('unresolved');
    expect(site(unresolved.data, '.line').physical_site.negative).toBeNull();
  });

  const narrowedExplicit = (prospective_a: Band) =>
    topology.installed_circuits!.map((circuit) => ({
      ...circuit,
      fault: {
        prospective_a,
        maximum_clearing_s: 0.002,
        dc_time_constant_ms: 1,
        basis_id: circuit.assumption_id,
        feed_endpoints: ['charging.main.dc', 'storage.dc'],
      },
    }));
  const stage = (proof: ReturnType<typeof evaluateInstalledSystem>, id: string) =>
    proof.decisions.find((decision) => decision.id === 'circuit:' + cut + ':' + id)?.status;

  it('holds an actual return conductor listed twice in its fitted branch', () => {
    const duplicated = topology.installed_circuits!.map((circuit) => ({
      ...circuit,
      runs: circuit.runs.map((run) => ({
        ...run,
        return_link_ids: [...run.return_link_ids!, ...run.return_link_ids!],
      })),
    }));
    const { decision, data } = receipt(reprove({ installed_circuits: duplicated }));
    expect(decision.status).toBe('unresolved');
    expect(site(data, 'demand.auxiliary-drive').status).toBe('unresolved');
  });

  it('carries forward aggregate parallel terminal permission separately from each physical leg', () => {
    const parallel = designDcSystems(parallelFaultReference(input)).candidates[0]!;
    const proof = parallel.scenarios[0]!.recommendation.options[0]!.passport;
    const { decision, data } = receipt(proof);
    expect(
      decision.status,
      JSON.stringify(data.physical_exposures.filter(({ status }) => status !== 'satisfied')),
    ).toBe('satisfied');
    expect(parallel.status).toBe('satisfied');
    const groups = data.physical_exposures.filter(({ kind }) => kind === 'parallel_terminal_group');
    expect(groups).toHaveLength(4);
    expect(groups.every(({ status }) => status === 'satisfied')).toBe(true);
    expect(
      data.physical_exposures.some(
        ({ kind, id, cases }) =>
          kind === 'conductor' &&
          id.includes('.parallel-negative') &&
          cases.every(({ current }) => current.min === 0),
      ),
    ).toBe(true);
  }, 60_000);

  it('compares a narrower explicit study even when the derived clearing floor is zero', () => {
    const automatic = topology.automatic_dc_faults!;
    const basis = {
      ...automatic.basis,
      sources: automatic.basis.sources.map((row) =>
        row.response.kind === 'current_limited_output'
          ? { ...row, response: { ...row.response, prospective_a: range(0, 28) } }
          : row,
      ),
    };
    const updated = {
      automatic_dc_faults: { ...automatic, basis },
      installed_circuits: narrowedExplicit(range(35, 55)),
    };
    const conflicted = reprove(updated);
    const data = faultsOf(conflicted);
    expect(data.conflicts).toContain(cut);
    expect(data.circuit_studies[0]).toMatchObject({ status: 'unresolved', derived: { min: 0 } });
    expect(data.circuit_studies[0]?.derived?.max).toBeGreaterThan(80);
    expect(stage(conflicted, 'interruption')).toBe('satisfied');
    expect(stage(conflicted, 'clearing')).toBe('unresolved');
    expect(
      data.physical_exposures.some(
        ({ conductor, id, constant_current_upper_a2s }) =>
          conductor === 'negative' &&
          id.includes('auxiliary-drive.out') &&
          constant_current_upper_a2s > 14,
      ),
    ).toBe(true);

    const protection = (max: number) =>
      input.catalog.map((record) => {
        const spec = record.circuit_protection;
        return spec?.kind === 'breaker'
          ? revisedFixture(record, {
              circuit_protection: {
                ...spec,
                applications: spec.applications.map((row) => ({
                  ...row,
                  interruption: { ...row.interruption, prospective_a: range(12, max) },
                })),
              },
            })
          : record;
      });
    expect(stage(reprove(updated, protection(50)), 'interruption')).toBe('blocked');
    expect(stage(reprove({}, protection(82)), 'interruption')).toBe('unresolved');
  });

  it('requires exact fault-study applicability and keeps the evaluated fault class visible', () => {
    const study = topology.automatic_dc_faults!;
    const baseline = faultsOf(reprove({}));
    const scope = {
      protective_edge_id: cut,
      coverage_digest: baseline.circuit_studies[0]!.coverage_digest!,
    };
    const installed_circuits = narrowedExplicit(range(20, 170));
    const applicable = receipt(
      reprove({
        installed_circuits,
        automatic_dc_faults: { ...study, explicit_circuit_scopes: [scope] },
      }),
    );
    expect(applicable.data.circuit_studies[0]?.status).toBe('satisfied');
    const wrong = receipt(
      reprove({
        installed_circuits,
        automatic_dc_faults: {
          ...study,
          explicit_circuit_scopes: [{ ...scope, coverage_digest: passportDigest('another site') }],
        },
      }),
    );
    expect(wrong.data.circuit_studies[0]?.status).toBe('unresolved');
    const resistive = receipt(
      reprove({
        automatic_dc_faults: {
          ...study,
          explicit_circuit_scopes: [scope],
          basis: {
            ...study.basis,
            fault: { kind: 'resistive_positive_to_negative', resistance_ohm: range(0.05) },
          },
        },
        installed_circuits,
      }),
    );
    expect(resistive.data.evaluated_fault).toEqual({
      kind: 'resistive_positive_to_negative',
      resistance_ohm: range(0.05),
    });
    expect(resistive.data.circuit_studies[0]?.coverage_digest).not.toBe(scope.coverage_digest);
    expect(resistive.decision.status).toBe('unresolved');
  });

  it('uses a wider exact protector study and withholds physical exposure without part bounds', () => {
    const legacy = topology.automatic_dc_faults!;
    const baseline = faultsOf(reprove({}));
    const scope = {
      protective_edge_id: cut,
      coverage_digest: baseline.circuit_studies[0]!.coverage_digest!,
    };
    const explicit = range(8, 250);
    const installed_circuits = narrowedExplicit(explicit);
    const exact = reprove({
      installed_circuits,
      automatic_dc_faults: {
        ...legacy,
        basis: { ...legacy.basis, version: 'automatic-dc-fault-basis.v3' },
        explicit_circuit_scopes: [scope],
      },
    });
    const { decision, data } = receipt(exact);
    expect(data).toMatchObject({ version: 'automatic-dc-fault-receipt.v3' });
    expect(data.circuit_studies[0]).toMatchObject({
      status: 'satisfied',
      effective: explicit,
    });
    expect(data.circuit_studies[0]!.derived!.max).toBeLessThan(180);
    expect(stage(exact, 'interruption')).toBe('unresolved');
    expect(stage(exact, 'clearing')).toBe('unresolved');
    expect(
      data.physical_exposures.some(
        (part) =>
          'effective_exposure_status' in part && part.effective_exposure_status === 'unresolved',
      ),
    ).toBe(true);
    expect(decision.status).toBe('unresolved');
  });

  it('holds an exact fitted 850 A application when 600–800 A reconstruction conflicts with 650–950 A', () => {
    const { source: _source, distribution_groups: _groups, ...base } = input;
    const bank = input.catalog.find(({ battery }) => battery)!;
    const automatic = input.automatic_dc_fault_basis!;
    const bankResponse = automatic.sources.find(({ component_id }) => component_id === bank.id)!;
    const currentBand = bankResponse.response;
    if (currentBand.kind !== 'resistive_voltage_source')
      throw new Error('Expected the fictional battery model');
    const catalog = input.catalog.map((record) => {
      const spec = record.circuit_protection;
      return spec?.kind !== 'breaker'
        ? record
        : revisedFixture(record, {
            circuit_protection: {
              ...spec,
              applications: spec.applications.map((row) => ({
                ...row,
                interruption: { ...row.interruption, prospective_a: range(12, 850) },
                total_clearing: { ...row.total_clearing!, prospective_a: range(12, 850) },
              })),
            },
          });
    });
    // The short fictional feed makes the target interval physically possible:
    // its loop resistance remains below 24 V / 800 A with positive battery resistance.
    const generated = designDcSystems({
      ...base,
      catalog,
      installation: {
        ...base.installation,
        feeder_length_m: 0.25,
        converter_lead_length_m: 0.25,
        source_to_protector_length_m: 0.05,
      },
      loads: base.loads.map((load) => ({ ...load, branch_length_m: 0.3 })),
      automatic_dc_fault_basis: {
        ...automatic,
        version: 'automatic-dc-fault-basis.v4',
        sources: [bankResponse],
        coincident: [],
      },
    });
    const proof = generated.candidates[0]!.scenarios[0]!.recommendation.options[0]!.passport;
    const installed = proof.input;
    const fitted = installed.architecture.power_topology;
    const baseline = fitted.automatic_dc_faults!;
    const contactStudy = (proof: ReturnType<typeof evaluateInstalledSystem>) =>
      faultsOf(proof).circuit_studies.find(({ id }) => id === cut)!;
    const original = contactStudy(proof).derived!;
    const volts = bankResponse.voltage_v.max;
    // Derive an independent fictional battery resistance from the stated
    // loop geometry and target currents. The production solver then reruns
    // every physical site and commits the resulting state inventory.
    const internal_resistance_ohm = range(
      currentBand.internal_resistance_ohm.min + volts / 800 - volts / original.max,
      currentBand.internal_resistance_ohm.max + volts / 600 - volts / original.min,
    );
    const basis = {
      ...baseline.basis,
      sources: [{ ...bankResponse, response: { ...currentBand, internal_resistance_ohm } }],
    };
    const evaluate = (
      automatic: typeof baseline,
      installed_circuits = fitted.installed_circuits!,
    ) =>
      evaluateInstalledSystem(
        {
          ...installed,
          architecture: {
            ...installed.architecture,
            power_topology: { ...fitted, automatic_dc_faults: automatic, installed_circuits },
          },
        },
        catalog,
      );
    const reconstructed = evaluate({ ...baseline, basis });
    const { derived, coverage_digest } = contactStudy(reconstructed);
    expect(derived?.min).toBeCloseTo(600, 9);
    expect(derived?.max).toBeCloseTo(800, 9);
    expect(stage(reconstructed, 'interruption')).toBe('satisfied');
    expect(stage(reconstructed, 'clearing')).toBe('satisfied');
    const explicit = range(650, 950);
    const changed = evaluate(
      {
        ...baseline,
        basis,
        explicit_circuit_scopes: [{ protective_edge_id: cut, coverage_digest: coverage_digest! }],
      },
      fitted.installed_circuits!.map((circuit) =>
        circuit.protective_edge_id !== cut
          ? circuit
          : {
              ...circuit,
              fault: {
                prospective_a: explicit,
                dc_time_constant_ms: 1,
                maximum_clearing_s: 0.002,
                basis_id: basis.assumption_id,
                feed_endpoints: ['storage.dc'],
              },
            },
      ),
    );
    expect(contactStudy(changed)).toMatchObject({
      status: 'unresolved',
      current_evidence_disagrees: true,
      effective: range(0, 950),
      explicit: { prospective_a: explicit },
      clearing_floor_status: 'unestablished',
      upper_interruption_obligation_a: 950,
    });
    expect(stage(changed, 'interruption')).toBe('unresolved');
    expect(stage(changed, 'clearing')).toBe('unresolved');
    expect(faultsOf(changed).physical_exposures).toContainEqual(
      expect.objectContaining({ effective_exposure_status: 'unresolved' }),
    );
  }, 90_000);

  it('reconciles partially overlapping, disjoint and stale evidence through fitted contacts', () => {
    const study = topology.automatic_dc_faults!;
    const basis = { ...study.basis, version: 'automatic-dc-fault-basis.v4' as const };
    const baseline = faultsOf(reprove({ automatic_dc_faults: { ...study, basis } }));
    const original = baseline.circuit_studies.find(({ id }) => id === cut)!;
    const derived = original.derived!;
    const upper = 250;
    const scope = { protective_edge_id: cut, coverage_digest: original.coverage_digest! };
    const scoped = (prospective: Band, coverage = scope) =>
      reprove({
        installed_circuits: narrowedExplicit(prospective),
        automatic_dc_faults: { ...study, basis, explicit_circuit_scopes: [coverage] },
      });

    for (const explicit of [range(derived.min + 1, upper), range(derived.max + 1, upper)]) {
      const proof = scoped(explicit);
      const data = faultsOf(proof);
      expect(proof.evaluator_revision).toBe('installed-system-proof/1.28.0');
      expect(data.version).toBe('automatic-dc-fault-receipt.v4');
      expect(data.circuit_studies.find(({ id }) => id === cut)).toMatchObject({
        status: 'unresolved',
        derived,
        explicit: { prospective_a: explicit },
        effective: range(0, upper),
        upper_interruption_obligation_a: upper,
        clearing_floor_status: 'unestablished',
        current_evidence_disagrees: true,
      });
      expect(stage(proof, 'interruption')).toBe('unresolved');
      expect(stage(proof, 'clearing')).toBe('unresolved');
      expect(data.physical_exposures).toContainEqual(
        expect.objectContaining({ effective_exposure_status: 'unresolved' }),
      );
    }

    const covered = faultsOf(scoped(range(8, upper)));
    expect(covered.circuit_studies.find(({ id }) => id === cut)).toMatchObject({
      status: 'satisfied',
      effective: range(8, upper),
      current_evidence_disagrees: false,
      clearing_floor_status: 'established',
    });
    const stale = scoped(range(derived.min + 1, upper), {
      ...scope,
      coverage_digest: passportDigest('stale contact and source inventory'),
    });
    expect(faultsOf(stale).circuit_studies.find(({ id }) => id === cut)).toMatchObject({
      status: 'unresolved',
      effective: derived,
      upper_interruption_obligation_a: derived.max,
      clearing_floor_status: 'established',
    });
  });

  it('checks corrected cable alternatives in fitted branches and requalifies installed conditions', () => {
    const cables: DcDesignInput['cables'] = input.cables.map(({ id, cable }) => {
      const thermal = cable.thermal!;
      const installed = {
        environment: 'fictional ventilated compartment',
        current_carrying_conductors: 1,
        insulation_temperature_c: 90,
      };
      return {
        id,
        cable: {
          ...cable,
          thermal: {
            ...thermal,
            ampacity_correction: {
              version: 'scoped-conductor-ampacity.v1',
              installed,
              publications: [
                {
                  assumption_id: thermal.assumption_id,
                  source: {
                    url: 'https://example.invalid/e8-conductor-premise',
                    locator: 'Fictional continuous-duty result',
                  },
                  material: cable.material,
                  area_mm2: cable.area_mm2,
                  insulation_type: cable.insulation_type,
                  installation: installed,
                  routing: thermal.routing,
                  bundle_size: thermal.bundle_size,
                  ambient_c: range(thermal.ambient_c),
                  conductor_temperature_c: range(cable.conductor_temperature_c!),
                  terminal_temperature_basis_c: thermal.terminal_temperature_basis_c,
                  base_ampacity_a: thermal.ampacity_a,
                  factor: thermal.ampacity_a > 8 ? 1 : 0.5,
                },
              ],
            },
          },
        },
      };
    });
    const generated = designDcSystems({ ...input, cables });
    captureEngineeringProof('e8-v24-scoped-conductor-correction', generated);
    expect(generated.schema_version).toBe('dc-system-design-result.v24');
    const candidate = generated.candidates[0]!;
    expect(candidate.status).toBe('satisfied');
    const proof = candidate.scenarios[0]!.recommendation.options[0]!.passport;
    expect(proof.evaluator_revision).toBe('installed-system-proof/1.28.0');
    const fitted = proof.input.architecture.power_topology;
    const circuit = fitted.installed_circuits!.find(
      ({ protective_edge_id }) => protective_edge_id === cut,
    )!;
    const outgoing = circuit.runs[0]!.outgoing;
    const selected = outgoing.thermal!.ampacity_correction!;
    const publication = selected.publications[0]!;
    const id = 'circuit:' + cut + ':' + circuit.runs[0]!.wire_edge_id + '-outgoing-thermal';
    expect(proof.decisions.find((row) => row.id === id)).toMatchObject({
      status: 'satisfied',
      inputs: { corrected_ampacity_a: publication.base_ampacity_a * publication.factor },
    });

    for (const correction of [
      { ...selected, publications: [] },
      { ...selected, installed: { ...selected.installed, environment: 'unmatched' } },
      { ...selected, publications: [publication, { ...publication, factor: 0.5 }] },
    ]) {
      const updated = {
        ...outgoing,
        thermal: { ...outgoing.thermal!, ampacity_correction: correction },
      };
      const run = { ...circuit.runs[0]!, outgoing: updated };
      const change = (row: typeof run) => (row.wire_edge_id === run.wire_edge_id ? run : row);
      const result = evaluateInstalledSystem(
        {
          ...proof.input,
          architecture: {
            ...proof.input.architecture,
            power_topology: {
              ...fitted,
              installed_circuits: fitted.installed_circuits!.map((row) =>
                row === circuit ? { ...row, runs: row.runs.map(change) } : row,
              ),
              fitted_conductors: fitted.fitted_conductors?.map(change),
            },
          },
        },
        input.catalog,
      );
      expect(result.decisions.find((row) => row.id === id)).toMatchObject({
        status: 'unresolved',
        inputs: { corrected_ampacity_a: null },
      });
    }
    expect(parseDcDesign(JSON.stringify(generated)).result_digest).toBe(generated.result_digest);
  }, 90_000);

  it('records nonapplicable DC series coordination and withholds it when a physical input is lost', () => {
    const automatic = topology.automatic_dc_faults!;
    const basis = {
      ...automatic.basis,
      version: 'automatic-dc-fault-basis.v4' as const,
      selectivity: {
        version: 'dc-protection-selectivity.v1',
        kind: 'required',
        assumption_id: automatic.basis.assumption_id,
        interruption: 'radial_open_only',
      } as const,
    };
    const id = 'installed-dc:protection-selectivity';
    const decision = (data: ReturnType<typeof reprove>) =>
      data.decisions.find((row) => row.id === id);
    const proof = reprove({ automatic_dc_faults: { ...automatic, basis } });
    expect(decision(proof)).toMatchObject({
      status: 'satisfied',
      inputs: {
        obligations: expect.arrayContaining([
          expect.objectContaining({ disposition: 'no_series_relationship', status: 'satisfied' }),
        ]),
      },
    });
    const held = reprove({
      automatic_dc_faults: { ...automatic, basis: { ...basis, contacts: [] } },
    });
    expect(decision(held)).toMatchObject({
      status: 'unresolved',
      inputs: {
        obligations: expect.arrayContaining([
          expect.objectContaining({ disposition: 'fault_path_unresolved', status: 'unresolved' }),
        ]),
      },
    });
    const advisory = reprove({
      automatic_dc_faults: {
        ...automatic,
        basis: { ...basis, contacts: [], selectivity: { ...basis.selectivity, kind: 'advisory' } },
      },
    });
    expect(decision(advisory)).toMatchObject({
      status: 'satisfied',
      inputs: { status: 'unresolved' },
    });
  });

  it('rejects altered physical ownership, contribution and successful receipt commitments', () => {
    const baseline = faultsOf(reprove({}));
    const { receipt_digest, expected_receipt_digest: _commitment, ...raw } = baseline;
    const study = topology.automatic_dc_faults!;
    expect(
      receipt(
        reprove({ automatic_dc_faults: { ...study, expected_receipt_digest: receipt_digest } }),
      ).decision.status,
    ).toBe('satisfied');
    const line = site(baseline, '.line');
    const replace = (row: PhysicalLocation) =>
      raw.locations.map((old) => (old === line ? row : old));
    const sharedReturn = raw.physical_exposures.find(
      ({ kind, conductor, id }) =>
        kind === 'conductor' && conductor === 'negative' && id.includes('auxiliary-drive.out'),
    )!;
    const changes = [
      {
        ...raw,
        locations: replace({
          ...line,
          physical_site: {
            ...line.physical_site,
            positive: { ...line.physical_site.positive!, point_id: 'load.positive' },
          },
        }),
      },
      {
        ...raw,
        locations: replace({ ...line, physical_site: { ...line.physical_site, negative: null } }),
      },
      {
        ...raw,
        locations: replace({
          ...line,
          physical_site: {
            ...line.physical_site,
            negative: { ...line.physical_site.negative!, point_id: 'bus.negative.8' },
          },
        }),
      },
      { ...raw, physical_exposures: raw.physical_exposures.filter((row) => row !== sharedReturn) },
      { ...raw, physical_exposures: [...raw.physical_exposures, sharedReturn] },
      {
        ...raw,
        physical_exposures: raw.physical_exposures.map((row) =>
          row === sharedReturn
            ? {
                ...row,
                cases: row.cases.filter(({ active_source_ids }) => active_source_ids.length < 2),
              }
            : row,
        ),
      },
      {
        ...raw,
        circuit_studies: [
          {
            ...raw.circuit_studies[0]!,
            status: 'satisfied',
            coverage_digest: passportDigest('incorrect'),
          },
        ],
      },
    ];
    for (const changed of changes) {
      expect(
        receipt(
          reprove({
            automatic_dc_faults: { ...study, expected_receipt_digest: passportDigest(changed) },
          }),
        ).decision.status,
      ).toBe('blocked');
    }
    const actual = JSON.stringify(design);
    expect(parseDcDesign(actual).result_digest).toBe(design.result_digest);
    const fabricated = {
      ...design,
      candidates: design.candidates.map((row) => ({ ...row, status: 'blocked' })),
    };
    expect(() => parseDcDesign(JSON.stringify(fabricated))).toThrow('does not reproduce');
  }, 90_000);
});
const findReceipt = (proof: ReturnType<typeof evaluateInstalledSystem>) => {
  const decision = proof.decisions.find(({ id }) => id === 'automatic-dc-faults')!;
  return { decision, witness: decision.inputs as Receipt };
};

describe('automatic installed DC fault loops', () => {
  let generated: ReturnType<typeof designDcSystems>;
  let installed: WholeSystemEvaluationInput;
  let topology: InstalledPowerTopology;
  let approved: Receipt;
  beforeAll(() => {
    generated = designDcSystems(reference);
    const proof = generated.candidates[0]!.scenarios[0]!.recommendation.options[0]!.passport;
    installed = proof.input;
    topology = installed.architecture.power_topology;
    approved = findReceipt(proof).witness;
  }, 60_000);
  const evaluate = (updated: InstalledPowerTopology, catalog = reference.catalog) =>
    evaluateInstalledSystem(
      { ...installed, architecture: { ...installed.architecture, power_topology: updated } },
      catalog,
    );
  it('derives the independent near and remote limits enclosing the full series loop', () => {
    const source = [
      {
        id: 'bank',
        node: 'battery',
        kind: 'resistive_voltage_source' as const,
        voltage_v: range(22, 28),
        internal_resistance_ohm: range(0.01, 0.02),
      },
    ];
    const fault = range(0);
    const first = {
      id: 'near-pair',
      parent: 'near',
      child: 'battery',
      resistance_ohm: range(0.01, 0.02),
    };
    const next = {
      id: 'remote-pair',
      parent: 'remote',
      child: 'near',
      resistance_ohm: range(0.08, 0.16),
    };
    expect(solveDcFaultNetwork('near', [first], source, fault)?.total).toEqual(range(550, 1400));
    const remote = solveDcFaultNetwork('remote', [next, first], source, fault)?.total;
    expect(remote?.min).toBeCloseTo(110);
    expect(remote?.max).toBeCloseTo(280);
  });

  it('reconstructs a production reference from requirements', () => {
    expect(generated.schema_version).toBe('dc-system-design-result.v15');
    const candidate = generated.candidates[0]!;
    const scenario = candidate.scenarios[0]!;
    const passport = scenario.recommendation.options[0]!.passport;
    const { decision, witness } = findReceipt(passport);
    expect(decision.status).toBe('satisfied');
    expect(candidate.status).toBe('satisfied');
    expect(passport.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'automatic-source-terminal:storage.dc',
          status: 'satisfied',
        }),
        expect.objectContaining({
          id: 'automatic-source-terminal:charging.main.dc',
          status: 'satisfied',
        }),
        expect.objectContaining({
          id: 'circuit:branch-protector.auxiliary-drive.device:interruption',
          status: 'satisfied',
        }),
        expect.objectContaining({
          id: 'circuit:branch-protector.auxiliary-drive.device:clearing',
          status: 'satisfied',
        }),
      ]),
    );
    const location = (id: string) => witness.locations.find(({ location }) => location === id)!;
    const near = location('storage.dc');
    const remote = location('demand.auxiliary-drive');
    const house = location('domain.distribution.house');
    // At the battery terminal the current-limited output adds 25–28 A to
    // exactly 24 V / 0.39–0.37 Ω. The ideal limiter has no shunt path.
    expect(near.prospective_a?.min).toBeCloseTo(24 / 0.39 + 25);
    expect(near.prospective_a?.max).toBeCloseTo(24 / 0.37 + 28);
    expect(location('domain.source.main').prospective_a).toEqual(range(48 / 1.6, 48 / 1.4));
    expect(remote.prospective_a?.min).toBeCloseTo(77.7900061483);
    expect(remote.prospective_a?.max).toBeCloseTo(85.2412044859);
    expect(
      remote.sections?.some(
        ({ positive, negative, return_link_ids }) =>
          positive.length > 0 && negative.length > 0 && return_link_ids.length > 0,
      ),
    ).toBe(true);
    expect(remote.interruption_states?.map(({ active_source_ids }) => active_source_ids)).toEqual([
      ['charging.main.dc'],
      ['storage.dc'],
      ['charging.main.dc', 'storage.dc'],
    ]);
    expect(
      house.sources.find(({ source_endpoint_id }) => source_endpoint_id === 'charging.main.dc')
        ?.path,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          child: 'domain.distribution.secondary.remote',
          parent: 'domain.distribution.house',
        }),
      ]),
    );
    const protectedOut = witness.withstand.find(({ edge_id }) => edge_id.endsWith('.out'))!;
    expect(protectedOut.constant_current_upper_a2s).toBeCloseTo(
      remote.prospective_a!.max ** 2 * 0.002,
    );
  });

  it('solves shared drop and changing contributions after one source opens', () => {
    // (24 - I * 0.10) / 0.40 + 25 = I. After the output opens the
    // same branch conducts only 24 / (0.40 + 0.10).
    const section = [
      { id: 'shared-pair', parent: 'fault', child: 'bus', resistance_ohm: range(0.1) },
    ];
    const battery = {
      id: 'battery',
      node: 'bus',
      kind: 'resistive_voltage_source' as const,
      voltage_v: range(24),
      internal_resistance_ohm: range(0.4),
    };
    const limiter = {
      id: 'converter',
      node: 'bus',
      kind: 'current_limited_output' as const,
      voltage_v: range(24),
      prospective_a: range(25),
      compliance_voltage_v: range(0, 20),
    };
    const result = solveDcFaultNetwork('fault', section, [battery, limiter], range(0));
    expect(result?.total.max).toBeCloseTo(68);
    expect(result?.sources[0]?.current.max).toBeCloseTo(43);
    expect(solveDcFaultNetwork('fault', section, [battery], range(0))?.total.max).toBeCloseTo(48);
    const limited = { ...limiter, compliance_voltage_v: range(0, 2) };
    expect(
      solveDcFaultNetwork('fault', section, [battery, limited], range(0))?.sources[1],
    ).toMatchObject({ compliance_unestablished: true });
  });

  it.each([
    [
      'source response for a connected zero-output charger',
      (basis: NonNullable<DcDesignInput['automatic_dc_fault_basis']>) => ({
        ...basis,
        sources: basis.sources.filter(({ port_id }) => port_id !== 'out'),
      }),
    ],
    ['simultaneous applicability', (basis) => ({ ...basis, coincident: [] })],
    ['applicable dynamics', ({ dc_time_constant_ms: _, ...basis }) => basis],
    [
      'the negative route premise',
      (basis) => ({ ...basis, fault: { kind: 'unestablished_return' as const } }),
    ],
    ['fault contact resistance', (basis) => ({ ...basis, contacts: [] })],
    ['passive relationship resistance', (basis) => ({ ...basis, passive_paths: [] })],
    [
      'applicable ambient temperature',
      (basis) => ({ ...basis, ambient_temperature_c: range(21, 23) }),
    ],
    [
      'battery impedance',
      (basis) => ({
        ...basis,
        sources: basis.sources.map((source) =>
          source.battery_state
            ? {
                ...source,
                response: {
                  kind: 'resistive_voltage_source' as const,
                  internal_resistance_ohm: range(0.4, 0.3),
                },
              }
            : source,
        ),
      }),
    ],
    [
      'the lower voltage condition',
      (basis) => ({
        ...basis,
        sources: basis.sources.map((source) =>
          source.battery_state ? { ...source, voltage_v: range(25, 27) } : source,
        ),
      }),
    ],
  ] as const)('holds when missing %s', (_, mutate) => {
    const auto = topology.automatic_dc_faults!;
    const { decision } = findReceipt(
      evaluate({ ...topology, automatic_dc_faults: { basis: mutate(auto.basis) } }),
    );
    expect(decision.status).toBe('unresolved');
  });

  it('blocks the combined duty while independently clearing both source contributions', () => {
    const auto = topology.automatic_dc_faults!;
    const limit = 9;
    const basis = {
      ...auto.basis,
      passive_paths: auto.basis.passive_paths!.map((row) =>
        row.relationship_id === 'series' ? { ...row, withstand_a2s: limit } : row,
      ),
    };
    const proof = evaluate({ ...topology, automatic_dc_faults: { basis } });
    const { decision, witness } = findReceipt(proof);
    expect(decision.status).toBe('blocked');
    const remote = witness.locations.find(({ location }) => location === 'demand.auxiliary-drive')!;
    expect(
      remote.interruption_states
        ?.filter(({ active_source_ids }) => active_source_ids.length === 1)
        .every(({ total }) => total.max ** 2 * basis.required_maximum_clearing_s < limit),
    ).toBe(true);
    expect(witness.withstand.find(({ edge_id }) => edge_id.endsWith('.device'))?.status).toBe(
      'blocked',
    );
    const independent = proof.decisions.filter(({ id }) =>
      id.startsWith('automatic-source-terminal:'),
    );
    expect(independent).toHaveLength(3);
    expect(independent.every(({ status }) => status === 'satisfied')).toBe(true);
  });

  it.each([
    ['insufficient lower clearing', 'clearing', 'blocked', { clearing: range(50, 180) }],
    ['insufficient interruption', 'interruption', 'blocked', { interruption: range(12, 60) }],
    ['missing total clearing', 'clearing', 'unresolved', { absent: true }],
    ['too slow to clear', 'clearing', 'blocked', { seconds: 0.02 }],
  ] as const)('uses the existing installed-device proof for %s', (_, check, status, mutation) => {
    const catalog = reference.catalog.map((record) => {
      const protector = record.circuit_protection;
      if (protector?.kind !== 'breaker') return record;
      return revisedFixture(record, {
        circuit_protection: {
          ...protector,
          applications: protector.applications.map(({ total_clearing, ...row }) => ({
            ...row,
            interruption: {
              ...row.interruption,
              prospective_a:
                'interruption' in mutation ? mutation.interruption : row.interruption.prospective_a,
            },
            ...('absent' in mutation
              ? {}
              : {
                  total_clearing: {
                    ...total_clearing!,
                    prospective_a:
                      'clearing' in mutation ? mutation.clearing : total_clearing!.prospective_a,
                    maximum_s: 'seconds' in mutation ? mutation.seconds : total_clearing!.maximum_s,
                  },
                }),
          })),
        },
      });
    });
    const proof = evaluate(topology, catalog);
    expect(
      proof.decisions.find(
        ({ id }) => id === 'circuit:branch-protector.auxiliary-drive.device:' + check,
      )?.status,
    ).toBe(status);
  });

  it('preserves qualification under the explicit project-study contract', () => {
    const { automatic_dc_fault_basis: _, ...input } = reference;
    const explicit = (voltage: number) => ({
      assumption_id: input.installation.assumption_id,
      prospective_a: range(20, 150),
      working_voltage_v: range(voltage),
      dc_time_constant_ms: 1,
      maximum_clearing_s: 0.002,
    });
    const result = designDcSystems({
      ...input,
      schema_version: 'dc-system-design.v11',
      source: { ...input.source!, input_fault: explicit(48), output_fault: explicit(24) },
      installation: {
        ...input.installation,
        storage_fault: explicit(24),
        combined_house_fault: explicit(24),
      },
    });
    const candidate = result.candidates[0]!;
    expect(candidate.status).toBe('satisfied');
    expect(
      candidate.scenarios[0]?.recommendation.options[0]?.passport.decisions.some(
        ({ id }) => id === 'automatic-dc-faults',
      ),
    ).toBe(false);
  }, 60_000);

  it('reconstructs distinct member and string response for a protected parallel bank', () => {
    const input = designHighDutyRequirements();
    const study = input.automatic_dc_fault_basis ?? reference.automatic_dc_fault_basis!;
    const assumption_id = input.installation.assumption_id;
    const widen = (fault: NonNullable<DcDesignInput['installation']['storage_fault']>) => ({
      ...fault,
      prospective_a: range(18, 245),
      maximum_clearing_s: 0.002,
    });
    const assembly = input.storage.assembly!;
    const bank = input.catalog.find(({ battery }) => battery)!;
    const catalog = input.catalog.map((record) => {
      const spec = record.circuit_protection;
      if (spec?.kind === 'breaker')
        return revisedFixture(record, {
          circuit_protection: {
            ...spec,
            applications: spec.applications.map((row) => ({
              ...row,
              interruption: { ...row.interruption, prospective_a: range(12, 250) },
              total_clearing: { ...row.total_clearing!, prospective_a: range(12, 250) },
            })),
          },
        });
      return record.integral_source_protection
        ? revisedFixture(record, {
            integral_source_protection: record.integral_source_protection.map((row) => ({
              ...row,
              maximum_fault_a: 250,
              minimum_fault_a: 12,
            })),
          })
        : record;
    });
    const assembled = designDcSystems({
      ...input,
      catalog,
      storage: {
        ...input.storage,
        assembly: {
          ...assembly,
          member_fault: widen(assembly.member_fault!),
          string_fault: widen(assembly.string_fault!),
        },
      },
      installation: {
        ...input.installation,
        storage_fault: widen(input.installation.storage_fault!),
        combined_house_fault: widen(input.installation.combined_house_fault!),
      },
    }).candidates[0]!.scenarios[0]!.recommendation.options[0]!.passport;
    expect(
      assembled.decisions
        .filter(({ id }) => id.startsWith('storage-string:'))
        .map(({ status }) => status),
    ).toEqual(['satisfied', 'satisfied']);
    const fitted = assembled.input.architecture.power_topology;
    const premise = (component_id: string, port_id: string, voltage: number) => ({
      component_id,
      port_id,
      assumption_id,
      voltage_v: range(voltage),
      available_s: 0.02,
      response: {
        kind: 'current_limited_output' as const,
        prospective_a: range(24, 25),
        compliance_voltage_v: range(0, voltage),
      },
    });
    const battery_state = { soc: range(0.1, 0.8), cell_temperature_c: range(10, 35) };
    const proof = evaluateInstalledSystem(
      {
        ...assembled.input,
        architecture: {
          ...assembled.input.architecture,
          power_topology: {
            ...fitted,
            automatic_dc_faults: {
              basis: {
                ...study,
                assumption_id,
                battery_state,
                sources: [
                  {
                    ...premise(bank.id, bank.ports![0]!.id, 24),
                    battery_state,
                    response: {
                      kind: 'resistive_voltage_source',
                      internal_resistance_ohm: range(0.29, 0.3),
                    },
                  },
                  ...catalog
                    .filter(
                      ({ integral_source_protection, battery }) =>
                        integral_source_protection && !battery,
                    )
                    .flatMap((record) =>
                      record.integral_source_protection!.map(({ port_id }) => {
                        const voltage = record.ports!.find(({ id }) => id === port_id)!.voltage_v!;
                        return premise(
                          record.id,
                          port_id,
                          typeof voltage === 'number' ? voltage : (voltage.min + voltage.max) / 2,
                        );
                      }),
                    ),
                ],
                coincident: [
                  {
                    source_endpoint_ids: [
                      'charging.main.dc',
                      'charging.auxiliary.dc',
                      'storage.dc',
                    ],
                    assumption_id,
                    interruption: 'open_only',
                  },
                ],
                passive_paths: catalog.flatMap((record) =>
                  (record.conductive_relationships ?? []).map(({ id }) => ({
                    component_id: record.id,
                    relationship_id: id,
                    resistance_ohm: range(0.0001, 0.0002),
                    withstand_a2s: 900,
                    maximum_clearing_s: 0.02,
                  })),
                ),
              },
            },
          },
        },
      },
      catalog,
    );
    const near = findReceipt(proof).witness.locations.find(
      ({ location }) => location === 'storage.dc',
    )!;
    expect(near.status, JSON.stringify([near.reason, near.unestablished_sections])).toBe(
      'satisfied',
    );
    expect(near.interruption_states).toHaveLength(15);
    expect(
      near.interruption_states
        ?.at(-1)
        ?.active_source_ids.filter((id) => id.includes('storage.string-')),
    ).toEqual(['storage.string-1', 'storage.string-2']);
  }, 90_000);

  it('uses the derived lower clearing bound even when a supplied study gives only an upper limit', () => {
    const intent = topology.source_protection!;
    const source = 'storage.dc';
    const wires = ['e0'];
    const manual = {
      source_endpoint_id: source,
      wire_edge_ids: wires,
      maximum_voltage_v: 24,
      prospective_fault_a: 70,
      dc_time_constant_ms: 1,
      allowable_clearing_s: 0.002,
      assumption_id: intent.assumption_id,
    };
    const catalog = reference.catalog.map((row) =>
      row.battery
        ? revisedFixture(row, {
            integral_source_protection: row.integral_source_protection!.map((publication) => ({
              ...publication,
              minimum_fault_a: 60,
            })),
          })
        : row,
    );
    const proof = evaluate(
      { ...topology, source_protection: { ...intent, integral_uses: [manual] } },
      catalog,
    );
    expect(
      proof.decisions.find(({ id }) => id === 'automatic-source-terminal:' + source)?.status,
    ).toBe('satisfied');
    const coverage = proof.decisions.find(({ id }) => id === 'source-protection:' + source)
      ?.inputs as {
      coverage: { wire_edge_id: string; status: string }[];
    };
    expect(coverage.coverage.find(({ wire_edge_id }) => wires.includes(wire_edge_id))?.status).toBe(
      'blocked',
    );
  });

  it('keeps a supplied disagreement visible', () => {
    const circuits = topology.installed_circuits!.map((circuit) => ({
      ...circuit,
      fault: {
        prospective_a: range(50, 60),
        maximum_clearing_s: 0.002,
        dc_time_constant_ms: 1,
        basis_id: circuit.assumption_id,
        feed_endpoints: ['charging.main.dc', 'storage.dc'],
      },
    }));
    const { decision, witness } = findReceipt(
      evaluate({ ...topology, installed_circuits: circuits }),
    );
    expect(decision.status).toBe('unresolved');
    expect(witness.conflicts).toContain('branch-protector.auxiliary-drive.device');
  });

  it('keeps an explicitly resistive fault distinct from the bolted case', () => {
    const auto = topology.automatic_dc_faults!;
    const basis = {
      ...auto.basis,
      fault: { kind: 'resistive_positive_to_negative' as const, resistance_ohm: range(0.05) },
    };
    const { decision, witness } = findReceipt(
      evaluate({ ...topology, automatic_dc_faults: { basis } }),
    );
    const external = witness.locations.find(({ location }) => location === 'domain.source.main')!;
    expect(decision.status).toBe('satisfied');
    expect(external.prospective_a?.min).toBeCloseTo(48 / 1.65);
    expect(external.prospective_a?.max).toBeCloseTo(48 / 1.45);
  });

  it('uses a verified open switch and retains the downstream fault site as isolated', () => {
    const edgeId = 'branch-protector.auxiliary-drive.device';
    const breaker = reference.catalog.find(({ id }) => id.endsWith('.breaker-24-27'))!;
    const opened = revisedFixture(breaker, {
      switching: {
        controlled_relationship_ids: ['series'],
        configurations: [
          { id: 'closed', active_relationship_ids: ['series'] },
          { id: 'open', active_relationship_ids: [] },
        ],
      },
    });
    const catalog = reference.catalog.map((row) => (row.id === breaker.id ? opened : row));
    const edges = topology.edges.map((row) =>
      row.id === edgeId ? { ...row, switching_configuration_id: 'open' } : row,
    );
    const { witness } = findReceipt(evaluate({ ...topology, edges }, catalog));
    expect(
      witness.locations.find(({ location }) => location === 'demand.auxiliary-drive'),
    ).toMatchObject({ status: 'satisfied', sources: [], verified_open_edges: [edgeId] });
  });

  it('holds a missing return even though the positive graph is unchanged', () => {
    const return_links = topology.return_links!.filter(({ id }) => !id.endsWith('.out'));
    const { decision, witness } = findReceipt(evaluate({ ...topology, return_links }));
    expect(decision.status).toBe('unresolved');
    expect(
      witness.locations.find(({ location }) => location === 'demand.auxiliary-drive')?.status,
    ).toBe('unresolved');
  });

  it('reconstructs the scope and rejects forged receipt commitments and result verdicts', () => {
    const auto = topology.automatic_dc_faults!;
    const { receipt_digest, expected_receipt_digest: _, ...staticReceipt } = approved;
    expect(
      findReceipt(
        evaluate({
          ...topology,
          automatic_dc_faults: { ...auto, expected_receipt_digest: receipt_digest },
        }),
      ).decision.status,
    ).toBe('satisfied');
    const remote = staticReceipt.locations.find(
      ({ location }) => location === 'demand.auxiliary-drive',
    )!;
    const replace = (row: Location) =>
      staticReceipt.locations.map((item) => (item === remote ? row : item));
    const mutations = [
      { ...staticReceipt, locations: replace({ ...remote, sources: remote.sources.slice(1) }) },
      { ...staticReceipt, locations: replace({ ...remote, location: 'different-point' }) },
      { ...staticReceipt, locations: replace({ ...remote, sections: remote.sections?.slice(1) }) },
      {
        ...staticReceipt,
        locations: replace({
          ...remote,
          interruption_states: remote.interruption_states?.slice(0, 2),
        }),
      },
      ...['negative', 'passive_paths', 'resistance_ohm', 'id'].map((field) => ({
        ...staticReceipt,
        locations: replace({
          ...remote,
          sections: remote.sections!.map((row, index) =>
            index
              ? row
              : {
                  ...row,
                  [field]:
                    field === 'id'
                      ? 'unrelated-fitted-wire'
                      : field === 'resistance_ohm'
                        ? range(0.01)
                        : [],
                },
          ),
        }),
      })),
    ];
    for (const forged of mutations) {
      const replayed = findReceipt(
        evaluate({
          ...topology,
          automatic_dc_faults: { ...auto, expected_receipt_digest: passportDigest(forged) },
        }),
      );
      expect(replayed.decision.status).toBe('blocked');
      expect(replayed.witness.receipt_digest).toBe(receipt_digest);
    }
    expect(parseDcDesign(JSON.stringify(generated)).result_digest).toBe(generated.result_digest);
    const fabricated = {
      ...generated,
      candidates: generated.candidates.map((row) => ({ ...row, status: 'blocked' })),
    };
    expect(() => parseDcDesign(JSON.stringify(fabricated))).toThrow('does not reproduce');
  }, 60_000);

  it('searches another branch protector while respecting a fixed incompatible one', () => {
    const preferred = reference.catalog.find(({ id }) => id.endsWith('.breaker-24-27'))!;
    const publication = preferred.circuit_protection!;
    if (publication.kind !== 'breaker') throw new Error('Expected fictional breaker');
    const first = revisedFixture(preferred, {
      id: 'fixture.aster.00-low-interrupting-breaker',
      circuit_protection: {
        ...publication,
        applications: publication.applications.map((row) => ({
          ...row,
          interruption: { ...row.interruption, prospective_a: range(12, 60) },
        })),
      },
    });
    const auto = reference.automatic_dc_fault_basis!;
    const passive = auto.passive_paths!.find(({ component_id }) => component_id === preferred.id)!;
    const prepared = {
      ...reference,
      catalog: [...reference.catalog, first],
      automatic_dc_fault_basis: {
        ...auto,
        passive_paths: [...auto.passive_paths!, { ...passive, component_id: first.id }],
      },
    };
    const exhausted = designDcSystems(prepared).candidates[0]!;
    expect(exhausted.status).toBe('unresolved');
    expect(exhausted.search.attempts[0]?.status).toBe('blocked');
    expect(exhausted.search.state).toBe('incomplete');
    const recovered = designDcSystems({ ...prepared, max_design_attempts: 2 }).candidates[0]!;
    expect(recovered.search.attempts.map(({ status }) => status)).toEqual(['blocked', 'satisfied']);
    const fixed = designDcSystems({
      ...prepared,
      max_design_attempts: 2,
      loads: reference.loads.map((row) => ({ ...row, fixed_protector_id: first.id })),
    }).candidates[0]!;
    expect(fixed.status).not.toBe('satisfied');
    expect(fixed.search.attempts.every(({ status }) => status === 'blocked')).toBe(true);
  }, 90_000);

  it('reuses distinct E6B parallel wire and terminal limits for fault redistribution', () => {
    const candidate = designDcSystems(parallelFaultReference(reference)).candidates[0]!;
    const proof = candidate.scenarios[0]!.recommendation.options[0]!.passport;
    const { decision, witness } = findReceipt(proof);
    expect(decision.status).toBe('satisfied');
    expect(
      witness.locations
        .flatMap(({ sections }) => sections ?? [])
        .some(({ positive, negative }) => positive.length === 2 && negative.length === 2),
    ).toBe(true);
    expect(candidate.status).toBe('satisfied');
  }, 60_000);
});

function protectedFeederReference(): DcDesignInput {
  const base = physicalFaultReference();
  const load = base.loads[0]!;
  const catalog = base.catalog.map((record) => {
    if (record.product_role !== 'distribution_panel') return record;
    return revisedFixture(record, {
      ports: record.ports?.map((port) => ({
        ...port,
        circuit_operating_envelopes: port.circuit_operating_envelopes?.flatMap((row) =>
          row.use === 'load'
            ? [row, { ...row, id: 'fixture-load-rating', continuous_w: load.running_power_w }]
            : [row],
        ),
      })),
    });
  });
  const { distribution_groups: _groups, ...radial } = base;
  const input: DcDesignInput = {
    ...radial,
    catalog,
    storage: {
      ...base.storage,
      operation: { cell_temperature_c: 20, charge_enabled: true, discharge_enabled: true },
    },
    automatic_dc_fault_basis: {
      ...base.automatic_dc_fault_basis!,
      version: 'automatic-dc-fault-basis.v4',
    },
    assumptions: [
      ...base.assumptions,
      {
        id: 'fictional.feeder-return-tap',
        origin: 'project',
        statement:
          'The exact upstream feeder negative lug is exposed beside both positive breaker terminals. The downstream paired cable is excluded from those local bolted fault paths.',
      },
    ],
    protected_feeders: [
      {
        feeder_id: 'main',
        return_tap_assumption_id: 'fictional.feeder-return-tap',
      },
    ],
    fitted_operation: {
      assumption_id: base.installation.assumption_id,
      field_contacts: [
        {
          mating_family: 'fictional compression terminal',
          material: 'copper',
          resistance_ohm: 0.0005,
        },
      ],
      passive_contacts: catalog.flatMap((record) =>
        (record.conductive_relationships ?? []).map(({ id }) => ({
          component_id: record.id,
          relationship_id: id,
          resistance_ohm: 0.00025,
        })),
      ),
      dc_loads: [
        {
          load_id: load.id,
          behaviour: 'constant_power',
          voltage_v: range(23, 25),
        },
      ],
    },
  };
  return input;
}
describe('generated protected DC feeder', () => {
  it('fits the feeder ahead of an independent branch and rechecks exact demand', () => {
    const input = protectedFeederReference();
    const load = input.loads[0]!;
    const result = designDcSystems(input);
    const candidate = result.candidates[0]!;
    expect(result.schema_version).toBe('dc-system-design-result.v25');
    if (!('scenarios' in candidate) || !candidate.scenarios?.length)
      throw new Error(
        JSON.stringify({
          status: candidate.status,
          issue: 'issue' in candidate ? candidate.issue : null,
        }),
      );
    const proof = candidate.scenarios[0]!.recommendation.options[0]!.passport;
    const feeder = proof.decisions.find(
      ({ id }) => id === 'installed-sizing:feeder-protector.main.device',
    );
    expect(feeder).toMatchObject({
      output: {
        requirements: {
          continuous_required_a: load.running_power_w / (24 - input.installation.maximum_drop_v),
        },
      },
    });
    expect(
      candidate.status,
      JSON.stringify(
        {
          adverse: proof.decisions
            .filter(({ status }) => status !== 'satisfied')
            .map(({ id, inputs, output }) => ({
              id,
              ...(id.startsWith('installed-zone:') ? { output } : {}),
              ...(id.startsWith('source-protection:')
                ? {
                    held: (
                      inputs as { coverage: { status: string; wire_edge_id: string }[] }
                    ).coverage
                      .filter(({ status }) => status !== 'satisfied')
                      .map(({ wire_edge_id }) => wire_edge_id),
                  }
                : {}),
            })),
          mission: candidate.mission?.finite_duration.status,
          physical: candidate.scenarios[0]?.physical_status,
        },
        null,
        2,
      ),
    ).toBe('satisfied');
  }, 90_000);
});

function threeLoadFeeder(interlocked: boolean): DcDesignInput {
  const input = protectedFeederReference();
  const loads = [40, 30, 10].map((amperes, index) => ({
    id: ['compressor', 'drive', 'controls'][index]!,
    voltage_v: 24,
    running_power_w: amperes * 24,
    branch_length_m: 1,
    fixed_protector_id: 'fixture.e8-branch-' + amperes,
  }));
  const basis = input.automatic_dc_fault_basis!;
  const referenceBreaker = input.catalog.find(
    (record) => record.id === 'fixture.aster.breaker-24-27',
  )!;
  const protector = referenceBreaker.circuit_protection!;
  if (protector.kind !== 'breaker') throw Error('Expected the fictional breaker publication.');
  const breaker = (id: string, amperes: number) =>
    revisedFixture(referenceBreaker, {
      id,
      model: id,
      ports: referenceBreaker.ports?.map((port) => ({ ...port, current_a: amperes })),
      connection_points: referenceBreaker.connection_points?.map((point) =>
        point.termination_rating
          ? { ...point, termination_rating: { ...point.termination_rating, continuous_a: 120 } }
          : point,
      ),
      circuit_protection: {
        ...protector,
        applications: protector.applications.map((app) => ({
          ...app,
          nominal_a: amperes,
          continuous_a: amperes,
          overload_clearing: {
            ...app.overload_clearing!,
            prospective_a: range(92, 125),
            maximum_s: 0.1,
          },
        })),
      },
    });
  const feederModels = [breaker('fixture.e8-feeder-60', 60), breaker('fixture.e8-feeder-90', 90)];
  const branchModels = [
    breaker(loads[0]!.fixed_protector_id, 45),
    breaker(loads[1]!.fixed_protector_id, 35),
    breaker(loads[2]!.fixed_protector_id, 15),
  ];
  const rail = input.catalog.find((record) => record.id.endsWith('.main-rail-24'))!;
  const loadModels = loads.map((load) =>
    revisedFixture(rail, {
      id: 'fixture.e8-appliance-' + load.id,
      model: 'Fictional load ' + load.id,
      ports: rail.ports?.map((port) => ({
        ...port,
        circuit_operating_envelopes: port.circuit_operating_envelopes?.map((row) =>
          row.id === 'fixture-load-rating' ? { ...row, continuous_w: load.running_power_w } : row,
        ),
      })),
    }),
  );
  const source = input.catalog.find((record) => record.battery)!;
  const bank = revisedFixture(source, {
    battery_discharge_service: { ...source.battery_discharge_service!, continuous_a: 100 },
    ports: source.ports?.map((port) => ({
      ...port,
      current_a: 100,
      circuit_operating_envelopes: port.circuit_operating_envelopes?.map((row) =>
        row.use === 'source' ? { ...row, continuous_a: 100 } : row,
      ),
    })),
    connection_points: source.connection_points?.map((point) =>
      point.termination_rating
        ? { ...point, termination_rating: { ...point.termination_rating, continuous_a: 120 } }
        : point,
    ),
  });
  const controllerId = 'fixture.e8-captive-key-control';
  const owner = {
    id: 'fixture.e8-captive-key-eng',
    title: 'Fictional captive-key assembly and exact mechanical couplings',
    url: 'https://example.invalid/e8/captive-key',
  };
  const links = [
    { output_id: 'enable-compressor', load_id: loads[0]!.id },
    { output_id: 'enable-drive', load_id: loads[1]!.id },
  ];
  const controller = verifySyntheticRecord({
    id: controllerId,
    manufacturer: 'Fictional Aster Circuit Works',
    model: 'CK2',
    category: 'mechanical interlock',
    source_type: 'synthetic',
    verification_status: 'verified',
    source_refs: [owner],
    operating_exclusion_controls: [
      {
        id: 'key-exchange',
        kind: 'interlock',
        source_ref_ids: [owner.id],
        captive_key: {
          couplings: links.map(({ output_id }, i) => ({
            output_id,
            component_id: branchModels[i]!.id,
            relationship_id: 'series',
          })),
        },
        states: [
          { id: 'compressor-allowed', enabled_outputs: ['enable-compressor'] },
          { id: 'drive-allowed', enabled_outputs: ['enable-drive'] },
          { id: 'key-absent', enabled_outputs: [] },
        ],
      },
    ],
  } satisfies ComponentLibraryRecord);
  const fresh = [...loadModels, ...feederModels, ...branchModels];
  const catalog = [
    ...input.catalog.filter((record) => !record.battery),
    bank,
    ...fresh,
    controller,
  ];
  const stock = input.cables.find(({ cable }) => cable.thermal?.ampacity_a === 65)!;
  const correctedStock = [
    { id: 'corrected-feeder-small', area: 16, base: 100, factor: 0.7 },
    { id: 'corrected-feeder-large', area: 25, base: 120, factor: 0.875 },
  ].map(({ id, area, base, factor }) => {
    const conductor = stock.cable;
    const thermal = conductor.thermal!;
    const installed = {
      environment: 'fictional protected underfloor chase',
      current_carrying_conductors: 2,
      insulation_temperature_c: 90,
    };
    return {
      id,
      cable: {
        ...conductor,
        area_mm2: area,
        thermal: {
          ...thermal,
          ampacity_a: base,
          ampacity_correction: {
            version: 'scoped-conductor-ampacity.v1' as const,
            installed,
            publications: [
              {
                assumption_id: thermal.assumption_id,
                source: {
                  url: 'https://example.invalid/e8/chase',
                  locator: 'Fictional independent paired-conductor test, stock ' + id,
                },
                material: conductor.material,
                area_mm2: area,
                insulation_type: conductor.insulation_type,
                installation: installed,
                routing: thermal.routing,
                bundle_size: thermal.bundle_size,
                ambient_c: range(thermal.ambient_c),
                conductor_temperature_c: range(conductor.conductor_temperature_c!),
                terminal_temperature_basis_c: thermal.terminal_temperature_basis_c,
                base_ampacity_a: base,
                factor,
              },
            ],
          },
        },
      },
    };
  });
  const proofId = 'fictional.installed-captive-key-exchange';
  const projectCeilingId = 'fictional.corrected-feeder-ceiling';
  return {
    ...input,
    id: interlocked ? 'e8-captive-key-feeder' : 'e8-coincident-feeder',
    catalog,
    loads,
    cables: [
      ...input.cables.filter(({ cable }) => cable.thermal!.ampacity_a < 60),
      ...correctedStock,
    ],
    mission: { horizon_h: 0.25 },
    assumptions: [
      ...input.assumptions,
      {
        id: proofId,
        origin: 'project',
        statement:
          'This installation mounts CK2 with the specified captive key exchanged only in the disabled position. The compressor and drive breaker actuators have independent direct mechanical connections. With the transfer key absent both controlled breakers are held open. Loss of the stated assembly conditions withholds the reduced capacity claim.',
      },
      {
        id: projectCeilingId,
        origin: 'project',
        statement:
          'This fictional project requires continuous corrected ampacity above the nominal feeder breaker current, including the protected approach conductors.',
      },
    ],
    protected_feeders: [
      {
        ...input.protected_feeders![0]!,
        protection_design: {
          version: 'circuit-protection-design.v1',
          assumption_id: projectCeilingId,
          conductor_ampacity_above_nominal: true,
        },
        ...(interlocked
          ? {
              interlock: {
                component_id: controllerId,
                control_id: 'key-exchange',
                assumption_id: proofId,
                couplings: links,
              },
            }
          : {}),
      },
    ],
    operating_cases: interlocked
      ? [
          {
            ...input.operating_cases[0]!,
            id: 'compressor-window',
            hours: 0.125,
            active_load_ids: ['compressor', 'controls'],
          },
          {
            ...input.operating_cases[0]!,
            id: 'drive-window',
            hours: 0.125,
            active_load_ids: ['drive', 'controls'],
          },
        ]
      : [{ ...input.operating_cases[0]!, hours: 0.25, active_load_ids: loads.map(({ id }) => id) }],
    installation: {
      ...input.installation,
      feeder_length_m: 0.6,
      converter_lead_length_m: 0.3,
      overload: { current_a: range(92, 125), maximum_clearing_s: 0.2 },
    },
    fitted_operation: {
      ...input.fitted_operation!,
      field_contacts: input.fitted_operation!.field_contacts.map((row) => ({
        ...row,
        resistance_ohm: 0.0001,
      })),
      passive_contacts: catalog.flatMap((record) =>
        (record.conductive_relationships ?? []).map(({ id }) => ({
          component_id: record.id,
          relationship_id: id,
          resistance_ohm: 0.00025,
        })),
      ),
      dc_loads: loads.map(({ id }) => ({
        load_id: id,
        behaviour: 'constant_power',
        voltage_v: range(23, 25),
      })),
    },
    automatic_dc_fault_basis: {
      ...basis,
      branch_return_taps: loads.map(({ id }) => ({
        load_id: id,
        assumption_id: 'fictional.branch-return-tap',
      })),
      passive_paths: [
        ...basis.passive_paths!,
        ...fresh.flatMap((record) =>
          (record.conductive_relationships ?? []).map(({ id }) => ({
            ...basis.passive_paths!.find(
              (item) =>
                item.component_id === (record.circuit_protection ? referenceBreaker.id : rail.id) &&
                item.relationship_id === id,
            )!,
            component_id: record.id,
          })),
        ),
      ],
    },
  };
}

describe('bounded production feeder demand', () => {
  it.each([false, true])(
    'qualifies a fitted feeder with interlock %s',
    async (interlocked) => {
      const input = threeLoadFeeder(interlocked);
      const result = designDcSystems(input);
      const candidate = result.candidates[0]!;
      const proof = candidate.scenarios?.[0]?.recommendation.options[0]?.passport;
      expect(
        candidate.status,
        JSON.stringify({
          issue: 'issue' in candidate ? candidate.issue : undefined,
          physical: candidate.scenarios?.[0]?.physical_status,
          adverse: proof?.decisions
            .filter(
              ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
            )
            .map(({ id, message, code, output }) => ({ id, code, message, output })),
        }),
      ).toBe('satisfied');
      captureEngineeringProof(
        interlocked ? 'e8-v25-feeder-interlocked' : 'e8-v25-feeder-coincident',
        result,
      );
      const feederSizing = proof!.decisions.find(
        ({ id }) => id === 'installed-sizing:feeder-protector.main.device',
      );
      expect(feederSizing).toMatchObject({
        status: 'satisfied',
        output: {
          selected_continuous_a: interlocked ? 60 : 90,
          requirements: { continuous_required_a: (interlocked ? 1200 : 1920) / 23.5 },
        },
      });
      expect(proof!.evaluator_revision).toBe('installed-system-proof/1.29.0');
      const topology = proof!.input.architecture.power_topology;
      const cut = 'feeder-protector.main.device';
      const feeder = topology.installed_circuits!.find(
        ({ protective_edge_id }) => protective_edge_id === cut,
      )!;
      expect(feeder.runs[0]!.outgoing.area_mm2).toBe(interlocked ? 16 : 25);
      expect(
        proof!.decisions.find(
          ({ id }) => id === 'circuit:' + cut + ':project-conductor-protection-ceiling',
        ),
      ).toMatchObject({
        status: 'satisfied',
        inputs: { corrected_ampacity_a: interlocked ? 70 : 105 },
      });
      expect(findReceipt(proof!).decision.status).toBe('satisfied');
      expect(new Set(topology.domains.map(({ nominal_voltage_v }) => nominal_voltage_v))).toEqual(
        new Set([24, 48]),
      );
      const actual = proof!.decisions.find(({ id }) => id === 'fitted-dc-operating:storage')!
        .inputs as {
        protective_contact_duty: {
          protective_edge_id: string;
          current_a: number;
          status: string;
        }[];
      };
      const feederDuty = actual.protective_contact_duty.find(
        ({ protective_edge_id }) => protective_edge_id === cut,
      )!;
      expect(feederDuty.status).toBe('satisfied');
      expect(feederDuty.current_a).toBeGreaterThan(interlocked ? 50 : 80);
      expect(feederDuty.current_a).toBeLessThan(interlocked ? 60 : 90);
      expect(parseDcDesign(JSON.stringify(result)).result_digest).toBe(result.result_digest);

      if (interlocked) {
        const forged = JSON.parse(JSON.stringify(result));
        forged.candidates[0].scenarios[0].recommendation.options[0].passport.input.architecture.power_topology.installed_circuits.find(
          ({ protective_edge_id }: { protective_edge_id: string }) => protective_edge_id === cut,
        ).sizing.feeder.captive_key.assumption_id = 'missing-assembly';
        expect(() => parseDcDesign(JSON.stringify(forged))).toThrow(/does not reproduce/);
        const withoutAuthority = evaluateInstalledSystem(
          {
            ...proof!.input,
            assumptions: proof!.input.assumptions.filter(
              ({ id }) => id !== 'fictional.installed-captive-key-exchange',
            ),
          },
          input.catalog,
        );
        expect(withoutAuthority.decisions.find(({ id }) => id === feederSizing!.id)).toMatchObject({
          status: 'unresolved',
          output: { diversity: { method: 'unverified_concurrency', design_case_maximum_a: null } },
        });
        expect(findReceipt(withoutAuthority).decision.status).toBe('satisfied');

        const rows = [
          ['Exclusion control key-exchange: control kind', 'Interlock'],
          ['Exclusion control key-exchange: state coverage', 'All permitted states'],
          ['Exclusion control key-exchange: state compressor-allowed', 'enable-compressor'],
          ['Exclusion control key-exchange: state drive-allowed', 'enable-drive'],
          ['Exclusion control key-exchange: state key-absent', 'None'],
          ...[
            ['enable-compressor', 'E8-BRANCH-40'],
            ['enable-drive', 'E8-BRANCH-30'],
          ].flatMap(([output, part]) => [
            ['Exclusion control key-exchange: coupling ' + output + ' manufacturer', 'Fixture'],
            ['Exclusion control key-exchange: coupling ' + output + ' part number', part],
            ['Exclusion control key-exchange: coupling ' + output + ' relationship', 'series'],
          ]),
        ] as readonly (readonly [string, string])[];
        const prepared = await prepareHtmlProduct(
          'Tandem Isolator Key Station',
          'E8-CAPTIVE-KEY-CONTROL',
          rows,
          'Fixture',
          'metadata',
          'engineering-ingestion-contract.v4',
        );
        const root = await mkdtemp(join(tmpdir(), 'fitted-control-source-'));
        try {
          const { unverified, verified, review } = await admitTestProduct(prepared, root, {
            approved_fields: ['operating_exclusion_controls'],
            category: 'other',
            product_role: 'other',
          });
          const current = (product: ComponentLibraryRecord) =>
            evaluateCurrentInstalledSystem(
              proof!.input,
              input.catalog.map((record) => (record.id === product.id ? product : record)),
            );
          const reviewed = current(verified);
          const pending = current(unverified);
          expect(reviewed.decisions.find(({ id }) => id === feederSizing!.id)).toMatchObject({
            status: 'satisfied',
            output: {
              selected_continuous_a: 60,
              requirements: { continuous_required_a: 1200 / 23.5 },
            },
          });
          expect(pending.decisions.find(({ id }) => id === feederSizing!.id)).toMatchObject({
            status: 'unresolved',
            output: {
              diversity: { method: 'unverified_concurrency', design_case_maximum_a: null },
            },
          });
          captureEngineeringProof('ordinary-fitted-captive-key', {
            source: rows,
            review,
            passport: reviewed,
            unverified_sizing: pending.decisions.find(({ id }) => id === feederSizing!.id),
            missing_project_sizing: withoutAuthority.decisions.find(
              ({ id }) => id === feederSizing!.id,
            ),
          });
        } finally {
          await rm(root, { recursive: true });
        }
      }
    },
    90_000,
  );
});

describe('adverse feeder requirements', () => {
  it('blocks an operating case that the installed key exchange prohibits', () => {
    const input = threeLoadFeeder(true);
    const result = designDcSystems({
      ...input,
      operating_cases: [
        {
          ...input.operating_cases[0]!,
          hours: 0.25,
          active_load_ids: input.loads.map(({ id }) => id),
        },
      ],
    });
    const candidate = result.candidates[0]!;
    expect(candidate.search.attempts[0]?.status).toBe('blocked');
    expect(
      candidate.scenarios?.[0]?.recommendation.options[0]?.passport.decisions.find(
        ({ id }) => id === 'installed-sizing:feeder-protector.main.device',
      )?.status,
    ).toBe('blocked');
  }, 90_000);

  it('preserves a fixed incompatible cable or protector in the attempted design', () => {
    const input = threeLoadFeeder(false);
    const main = input.protected_feeders![0]!;
    for (const fixed of [
      { fixed_cable_id: 'corrected-feeder-small' },
      { fixed_protector_id: 'fixture.e8-feeder-60' },
    ]) {
      const result = designDcSystems({
        ...input,
        protected_feeders: [{ ...main, ...fixed }],
      });
      const candidate = result.candidates[0]!;
      expect(candidate.status).not.toBe('satisfied');
      expect(candidate.search.attempts[0]?.status).toBe('blocked');
    }
  }, 90_000);
});

it('returns an incomplete bounded search before a compatible feeder protector is tried', () => {
  const input = threeLoadFeeder(false);
  const healthy = input.catalog.find(({ id }) => id === 'fixture.e8-feeder-90')!;
  const spec = healthy.circuit_protection!;
  if (spec.kind !== 'breaker') throw Error('Expected the fictional breaker.');
  const lowInterruption = revisedFixture(healthy, {
    id: 'fixture.e8-feeder-85-low-interruption',
    model: 'Fictional 85 A breaker with low interruption limit',
    ports: healthy.ports?.map((row) => ({ ...row, current_a: 85 })),
    circuit_protection: {
      ...spec,
      applications: spec.applications.map((row) => ({
        ...row,
        nominal_a: 85,
        continuous_a: 85,
        interruption: { ...row.interruption, prospective_a: range(12, 22) },
        total_clearing: { ...row.total_clearing!, prospective_a: range(12, 22) },
      })),
    },
  });
  const prep = {
    ...input,
    catalog: [...input.catalog, lowInterruption],
    automatic_dc_fault_basis: {
      ...input.automatic_dc_fault_basis!,
      passive_paths: [
        ...input.automatic_dc_fault_basis!.passive_paths!,
        ...input
          .automatic_dc_fault_basis!.passive_paths!.filter(
            ({ component_id }) => component_id === healthy.id,
          )
          .map((row) => ({ ...row, component_id: lowInterruption.id })),
      ],
    },
    fitted_operation: {
      ...input.fitted_operation!,
      passive_contacts: [
        ...input.fitted_operation!.passive_contacts!,
        ...input
          .fitted_operation!.passive_contacts!.filter(
            ({ component_id }) => component_id === healthy.id,
          )
          .map((row) => ({ ...row, component_id: lowInterruption.id })),
      ],
    },
  };
  const first = designDcSystems({ ...prep, max_design_attempts: 1 }).candidates[0]!;
  expect(first.status).toBe('unresolved');
  expect(first.search.state).toBe('incomplete');
  expect(first.search.attempts[0]!.status).toBe('blocked');
  const alternative = designDcSystems({ ...prep, max_design_attempts: 2 }).candidates[0]!;
  expect(alternative.status).toBe('satisfied');
  expect(alternative.search.state).toBe('qualified');
  expect(
    alternative.scenarios![0]!.recommendation.options[0]!.passport.input.architecture.installation.component_instances?.find(
      ({ id }) => id === 'feeder-protector.main',
    )?.component_id,
  ).toBe(healthy.id);
}, 90_000);

it.each(['forward', 'reverse', 'joint'] as const)(
  'qualifies generated DC feeder/branch coordination in the %s reference',
  (mode) => {
    const joint = mode === 'joint';
    const input = threeLoadFeeder(false);
    const { source, ...storageOnly } = input;
    const basis = input.automatic_dc_fault_basis!;
    const catalog = input.catalog.map((record) => {
      const spec = record.circuit_protection;
      const feeder = record.id.startsWith('fixture.e8-feeder-');
      if ((!feeder && !record.id.startsWith('fixture.e8-branch-')) || spec?.kind !== 'breaker')
        return record;
      const section = (time_s: number) => ({
        interpolation: 'linear' as const,
        points: [12, 180].map((current_a) => ({ current_a, time_s })),
      });
      return revisedFixture(record, {
        circuit_protection: {
          ...spec,
          applications: spec.applications.map((row) => ({
            ...row,
            time_current: {
              version: 'protective-device-time-current.v2',
              source_ref_ids: row.source_ref_ids,
              locator: 'Fictional specific application cold-to-fully-loaded timing envelope',
              thermal_state: 'throughout_application',
              conditions: row.interruption,
              earliest_operation: [section(feeder ? 0.0014 : 0.00045)],
              latest_total_clearing: [section(feeder ? 0.0019 : 0.00095)],
            },
          })),
        },
      });
    });
    const prepared: DcDesignInput = {
      ...storageOnly,
      ...(joint ? { source } : {}),
      protected_feeders: input.protected_feeders?.map((feeder) => ({
        ...feeder,
        supply_contact: mode === 'reverse' ? 'load' : 'line',
      })),
      catalog,
      operating_cases: input.operating_cases.map(({ source_available_w, ...point }) =>
        joint ? { ...point, source_available_w } : point,
      ),
      automatic_dc_fault_basis: {
        ...basis,
        sources: joint
          ? basis.sources
          : basis.sources.filter(({ component_id }) =>
              input.catalog.some((record) => record.id === component_id && record.battery),
            ),
        coincident: joint ? basis.coincident : [],
        selectivity: {
          version: 'dc-protection-selectivity.v1',
          kind: 'required',
          assumption_id: basis.assumption_id,
          interruption: 'radial_open_only',
        },
      },
    };
    const result = designDcSystems(prepared);
    const candidate = result.candidates[0]!;
    const proof = candidate.scenarios?.[0]?.recommendation.options[0]?.passport;
    const decision = proof?.decisions.find(
      ({ id }) => id === 'installed-dc:protection-selectivity',
    );
    expect(decision).toMatchObject({
      status: 'satisfied',
      inputs: {
        obligations: expect.arrayContaining([
          expect.objectContaining({
            comparisons: expect.arrayContaining([
              expect.objectContaining({
                upstream: expect.objectContaining({
                  contact_id: 'feeder-protector.main.device',
                  direction: mode === 'reverse' ? 'reverse' : 'forward',
                }),
                downstream: expect.objectContaining({
                  contact_id: 'branch-protector.compressor.device',
                }),
                status: 'satisfied',
              }),
            ]),
            status: 'satisfied',
          }),
        ]),
      },
    });
    expect(candidate.status).toBe('satisfied');
    if (joint) {
      const obligations = (
        decision!.inputs as {
          obligations: readonly {
            comparisons?: readonly {
              active_source_ids: readonly string[];
              source_currents: readonly { id: string; current: { min: number; max: number } }[];
              upstream: { contact_id: string; current: { min: number; max: number } };
              downstream: { contact_id: string; current: { min: number; max: number } };
              status: string;
            }[];
          }[];
        }
      ).obligations;
      const comparison = obligations
        .flatMap(({ comparisons }) => comparisons ?? [])
        .find(
          (row) =>
            row.active_source_ids.length === 2 &&
            row.downstream.contact_id === 'branch-protector.compressor.device',
        )!;
      expect(comparison).toMatchObject({
        status: 'satisfied',
        active_source_ids: expect.arrayContaining(['charging.main.dc', 'storage.dc']),
        source_currents: expect.arrayContaining([
          expect.objectContaining({ id: 'charging.main.dc', current: range(25, 28) }),
          expect.objectContaining({
            id: 'storage.dc',
            current: expect.objectContaining({ min: expect.any(Number), max: expect.any(Number) }),
          }),
        ]),
      });
      for (const contact of [comparison.upstream, comparison.downstream]) {
        expect(contact.current.min).toBeGreaterThan(80);
        expect(contact.current.max).toBeLessThan(100);
      }
      const topology = proof!.input.architecture.power_topology;
      const automatic = topology.automatic_dc_faults!;
      const held = evaluateInstalledSystem(
        {
          ...proof!.input,
          architecture: {
            ...proof!.input.architecture,
            power_topology: {
              ...topology,
              automatic_dc_faults: { basis: { ...automatic.basis, coincident: [] } },
            },
          },
        },
        prepared.catalog,
      );
      expect(held.decisions.find(({ id }) => id === decision!.id)?.status).toBe('unresolved');
    }
    captureEngineeringProof('e8-v25-dc-selectivity-' + mode, result);
  },
  90_000,
);

it('executes adopted, advisory, exception, and conflicting rules at the fitted DC feeder', () => {
  const base = threeLoadFeeder(false);
  const id = 'fictional-dc-feeder-scope';
  const premise = {
    id: 'fixture-enclosed-takeoff',
    value: false,
    assumption_id: base.installation.assumption_id,
  };
  const plan: NonNullable<DcDesignInput['standards_plan']> = {
    version: 'electrical-standards-plan.v2',
    registry_version: 'e8-fictional-fixture.v1',
    installation: {
      country: 'ZZ',
      date: '2026-04-01',
      class: 'rv',
      assessment: 'new',
      authority: 'e8-fixture-authority',
    },
    circuits: [{ id, scope: 'feeder', domain: 'dc', nominal_voltage_v: 24, premises: [premise] }],
    selections: [
      { profile_id: 'fixture-installation-base', use: 'voluntary' },
      { profile_id: 'fixture-installation-current', use: 'binding' },
    ],
    project_minimums: [
      {
        id: 'fixture-feeder-project-minimum',
        circuit_id: id,
        target: 'ocpd',
        basis: 'project_requirement',
        assumption_id: base.installation.assumption_id,
        factors: { continuous: 1.04, noncontinuous: 1.04 },
      },
    ],
    preferences: [{ circuit_id: id, fraction: 0.3, basis: 'selected_ocpd' }],
  };
  const input: DcDesignInput = {
    ...base,
    protected_feeders: base.protected_feeders!.map((row) => ({ ...row, standards_circuit_id: id })),
    standards_plan: plan,
  };
  const result = designDcSystems(input);
  const candidate = result.candidates[0]!;
  const proof = candidate.scenarios![0]!.recommendation.options[0]!.passport;
  const key = 'installed-standards:feeder-protector.main.device';
  expect(candidate.status).toBe('satisfied');
  expect(proof.decisions.find(({ id }) => id === key)).toMatchObject({
    status: 'satisfied',
    output: {
      corrected_ampacity_a: 105,
      protector_placement: { actual_m: 0.15, maximum_m: 0.2, status: 'satisfied' },
      preferred: { target_corrected_ampacity_a: 117, meets: false },
      ocpd: { project: [expect.objectContaining({ required_a: (1920 / 23.5) * 1.04 })] },
      rule_dispositions: expect.arrayContaining([
        expect.objectContaining({
          id: 'fixture-voluntary-takeoff',
          disposition: 'adoption_precedence',
        }),
        expect.objectContaining({
          id: 'fixture-mandatory-takeoff',
          disposition: 'applied',
          edition: 'fixture-2026',
        }),
      ]),
    },
  });
  const withPlan = (change: Partial<NonNullable<DcDesignInput['standards_plan']>>) =>
    evaluateInstalledSystem(
      {
        ...proof.input,
        requirements: { ...proof.input.requirements, standards_plan: { ...plan, ...change } },
      },
      base.catalog,
    ).decisions.find(({ id }) => id === key);
  expect(
    withPlan({ circuits: plan.circuits.map((scope) => ({ ...scope, premises: [] })) })?.status,
  ).toBe('unresolved');
  expect(
    withPlan({
      selections: [
        ...plan.selections,
        { profile_id: 'fixture-installation-conflict', use: 'binding' },
      ],
    }),
  ).toMatchObject({
    status: 'unresolved',
    output: {
      rule_dispositions: expect.arrayContaining([
        expect.objectContaining({
          id: 'fixture-mandatory-takeoff',
          disposition: 'conflicting_applicable_requirements',
        }),
      ]),
    },
  });
  expect(
    withPlan({
      circuits: plan.circuits.map((scope) => ({
        ...scope,
        premises: [{ ...premise, value: true }],
      })),
    }),
  ).toMatchObject({
    output: {
      rule_dispositions: expect.arrayContaining([
        expect.objectContaining({
          id: 'fixture-mandatory-takeoff',
          disposition: 'exception_applies',
        }),
      ]),
    },
  });
  captureEngineeringProof('e8-v25-feeder-standards', result);
}, 90_000);

it('grants only the exact tested backup or selective combination on the installed DC branch', async () => {
  const base = threeLoadFeeder(false);
  const first =
    designDcSystems(base).candidates[0]!.scenarios![0]!.recommendation.options[0]!.passport;
  const upstreamId = 'feeder-protector.main.device';
  const downstreamId = 'branch-protector.compressor.device';
  const applications = findReceipt(first).decision.inputs as {
    circuit_studies: {
      id: string;
      coverage_digest: string;
      status: string;
    }[];
  };
  const arrangement = (id: string) =>
    applications.circuit_studies.find((row) => row.id === id)!.coverage_digest;
  const owner = base.catalog.find(({ id }) => id === 'fixture.e8-feeder-90')!;
  const down = base.catalog.find(({ id }) => id === 'fixture.e8-branch-40')!;
  const spec = down.circuit_protection!;
  if (spec.kind !== 'breaker') throw Error('Expected the independently scoped compressor breaker.');
  const contact = (component_id: string) => ({
    component_id,
    application_index: 0,
    relationship_id: 'series',
    supplied_port_id: 'line',
    polarity: 'positive' as const,
    poles_in_series: 1,
  });
  // The fitted study digest binds the independently authored bench envelope.
  // The test numbers are fictional absolute limits, not inferred from this fit.
  const publication: NonNullable<
    ComponentLibraryRecord['tested_dc_protection_combinations']
  >[number] = {
    version: 'tested-dc-protection-combination.v1',
    id: 'fixture-compressor-backup',
    source_ref_ids: [owner.source_refs![0]!.id],
    locator:
      'Fictional paired test with the 90 A and 45 A breakers, installed runs and open-only house feed states',
    upstream: contact(owner.id),
    downstream: contact(down.id),
    fitted_arrangement_digest: passportDigest({
      upstream: arrangement(upstreamId),
      downstream: arrangement(downstreamId),
    }),
    thermal_state: 'throughout_application',
    ambient_c: range(20),
    voltage_v: range(23, 25),
    prospective_a: range(12, 180),
    dc_time_constant_ms: range(0.9, 1.1),
    behavior: 'backup',
    permits_downstream_interruption_credit: true,
    clearing: { maximum_s: 0.0015, maximum_a2s: 45 },
    let_through: { maximum_peak_a: 110, maximum_a2s: 38 },
    tested_assembly_withstand: { maximum_peak_a: 125, maximum_a2s: 50 },
  };
  const lowInterrupt = revisedFixture(down, {
    circuit_protection: {
      ...spec,
      applications: spec.applications.map((app) => ({
        ...app,
        interruption: { ...app.interruption, prospective_a: range(12, 22) },
        total_clearing: { ...app.total_clearing!, prospective_a: range(12, 22) },
      })),
    },
  });
  const catalogFor = (
    row?: NonNullable<ComponentLibraryRecord['tested_dc_protection_combinations']>[number],
  ) =>
    base.catalog.map((record) =>
      record.id === down.id
        ? lowInterrupt
        : record.id === owner.id && row
          ? revisedFixture(owner, { tested_dc_protection_combinations: [row] })
          : record,
    );
  const input: DcDesignInput = {
    ...base,
    catalog: catalogFor(publication),
    loads: base.loads.map((load) =>
      load.id === 'compressor'
        ? {
            ...load,
            tested_protection_combination: {
              feeder_id: 'main',
              combination_id: publication.id,
              assumption_id: base.installation.assumption_id,
            },
          }
        : load,
    ),
  };
  const generated = designDcSystems(input);
  const candidate = generated.candidates[0]!;
  const proof = candidate.scenarios![0]!.recommendation.options[0]!.passport;
  expect(
    candidate.status,
    JSON.stringify(
      proof.decisions
        .filter(({ status }) => status !== 'satisfied')
        .map(({ id, status }) => [id, status]),
    ),
  ).toBe('satisfied');
  const creditId = 'circuit:' + downstreamId + ':interruption';
  const comboId = 'circuit:' + downstreamId + ':tested-combination';
  expect(proof.decisions.find(({ id }) => id === creditId)).toMatchObject({
    status: 'satisfied',
    inputs: {
      standalone_interruption: 'blocked',
      combination: {
        status: 'satisfied',
        interruption_credit: true,
        behavior: 'backup',
      },
    },
  });
  const changed = (row: typeof publication | undefined, catalog = catalogFor(row)) =>
    evaluateInstalledSystem(proof.input, catalog).decisions;
  const fail = (row: typeof publication | undefined) => {
    const decisions = changed(row);
    expect(decisions.find(({ id }) => id === creditId)?.status).toBe('blocked');
    return decisions.find(({ id }) => id === comboId)?.status;
  };
  expect(fail(undefined)).toBe('unresolved');
  expect(
    fail({
      ...publication,
      downstream: { ...publication.downstream, component_id: 'fixture.wrong-device' },
    }),
  ).toBe('blocked');
  expect(fail({ ...publication, voltage_v: range(12) })).toBe('blocked');
  expect(fail({ ...publication, prospective_a: range(12, 22) })).toBe('blocked');
  expect(
    fail({
      ...publication,
      fitted_arrangement_digest: passportDigest('different fitted geometry'),
    }),
  ).toBe('blocked');
  const { clearing: _clearing, ...missingClearing } = publication;
  const { let_through: _exposure, ...missingExposure } = publication;
  expect(fail(missingClearing)).toBe('unresolved');
  expect(fail(missingExposure)).toBe('unresolved');
  const { fitted_arrangement_digest: independentStudyDigest, ...benchPublication } = publication;
  const { application_index: _upstreamIndex, ...upstreamContact } = publication.upstream;
  const { application_index: _downstreamIndex, ...downstreamContact } = publication.downstream;
  const separatelyPublished = {
    ...benchPublication,
    upstream: upstreamContact,
    downstream: downstreamContact,
    version: 'tested-dc-protection-combination.v2' as const,
    locator: 'Fictional pair-test notebook, drawing Q7 and test envelope entry',
    tested_arrangement: {
      id: 'q7',
      conditions: [
        { id: 'return', statement: 'One dedicated copper return to the supplying battery.' },
        { id: 'feed', statement: 'The house battery is the only supplying source.' },
      ],
    },
  };
  const association = {
    version: 'installed-dc-arrangement-association.v1' as const,
    publication_digest: passportDigest(separatelyPublished),
    fitted_arrangement_digest: independentStudyDigest,
    condition_evidence: [
      {
        condition_id: 'return',
        evidence_reference: 'Project as-built return drawing and continuity inspection',
        applicability: 'confirmed' as const,
      },
      {
        condition_id: 'feed',
        evidence_reference: 'Project source inventory and open-contact inspection',
        applicability: 'confirmed' as const,
      },
    ],
  };
  const assessAssociation = (
    fitted: typeof association | undefined,
    authority: string | undefined,
  ) => {
    const fittedInput = {
      ...proof.input,
      assumptions: proof.input.assumptions.map((assumption) =>
        assumption.id === base.installation.assumption_id && authority
          ? { ...assumption, tested_protection_association_digest: authority }
          : assumption,
      ),
      architecture: {
        ...proof.input.architecture,
        power_topology: {
          ...proof.input.architecture.power_topology!,
          installed_circuits: proof.input.architecture.power_topology!.installed_circuits!.map(
            (circuit) =>
              circuit.tested_protection_combination && fitted
                ? {
                    ...circuit,
                    tested_protection_combination: {
                      ...circuit.tested_protection_combination,
                      arrangement_association: fitted,
                    },
                  }
                : circuit,
          ),
        },
      },
    };
    return evaluateInstalledSystem(fittedInput, catalogFor(separatelyPublished)).decisions.find(
      ({ id }) => id === comboId,
    )?.status;
  };
  expect(assessAssociation(undefined, undefined)).toBe('unresolved');
  expect(assessAssociation(association, undefined)).toBe('unresolved');
  expect(assessAssociation(association, passportDigest(association))).toBe('satisfied');
  const partial = { ...association, condition_evidence: association.condition_evidence.slice(1) };
  expect(assessAssociation(partial, passportDigest(partial))).toBe('unresolved');
  expect(assessAssociation(partial, passportDigest(association))).toBe('blocked');

  // The independent bench publication owns the added combination. The
  // original project input still owns its wiring, fault studies and routes.
  const manufacturer = 'Fixture';
  const testedRows = [
    ['upstream manufacturer', manufacturer],
    ['upstream part number', 'E8-FEEDER-90'],
    ['upstream relationship', 'series'],
    ['upstream supplied port', 'line'],
    ['upstream polarity', 'Positive'],
    ['upstream series poles', '1'],
    ['downstream manufacturer', manufacturer],
    ['downstream part number', 'E8-BRANCH-40'],
    ['downstream relationship', 'series'],
    ['downstream supplied port', 'line'],
    ['downstream polarity', 'Positive'],
    ['downstream series poles', '1'],
    ['arrangement designation', 'Q7'],
    ['condition return', 'One dedicated copper return to the supplying battery.'],
    ['condition feed', 'The house battery is the only supplying source.'],
    ['thermal state', 'Throughout application'],
    ['ambient', '20 to 20 °C'],
    ['voltage', '23 to 25 VDC'],
    ['prospective current', '12 to 180 A'],
    ['time constant', '0.9 to 1.1 ms'],
    ['behavior', 'Backup'],
    ['downstream interruption credit', 'Permitted'],
    ['maximum clearing time', '0.0015 s'],
    ['maximum clearing integral', '45 A²s'],
    ['maximum let-through peak', '110 A'],
    ['maximum let-through integral', '38 A²s'],
    ['maximum tested assembly peak withstand', '125 A'],
    ['maximum tested assembly integral withstand', '50 A²s'],
  ].map(
    ([key, value]) => ['Tested DC combination fixture-compressor-backup: ' + key, value] as const,
  );
  const upstreamRows = [
    ['DC bidirectional port line', '18 to 60 VDC'],
    ['DC bidirectional port load', '18 to 60 VDC'],
    ['DC bidirectional port line: maximum operating current', '90 A'],
    ['DC bidirectional port load: maximum operating current', '90 A'],
    ['Conductive contact series', 'Port line to port load'],
    ['Circuit breaker protect: protected relationship', 'series'],
    ...[
      ['application use', 'Primary'],
      ['standard', 'Fictional Q7 bench protocol'],
      ['operating ambient', '0 to 40 °C'],
      ['working voltage', '60 VDC'],
      ['continuous current', '90 A'],
      ['feed direction', 'Bidirectional'],
      ['line polarity', 'Positive'],
      ['line port', 'line'],
      ['series poles', '1'],
      ['interruption prospective current', '12 to 250 A'],
      ['interruption voltage', '18 to 60 VDC'],
      ['interruption DC time constant', '0 to 4 ms'],
      ['total clearing prospective current', '12 to 250 A'],
      ['total clearing voltage', '18 to 60 VDC'],
      ['total clearing DC time constant', '0 to 4 ms'],
      ['total clearing maximum time', '0.0015 s'],
      ['total clearing maximum integral', '45 A²s'],
      ['nominal overcurrent rating', '90 A'],
      ['overload clearing prospective current', '91 to 125 A'],
      ['overload clearing voltage', '18 to 60 VDC'],
      ['overload clearing DC time constant', '0 to 4 ms'],
      ['overload clearing maximum time', '0.1 s'],
      ['overload clearing maximum integral', '1500 A²s'],
      ['ride-through tested current', '95 to 120 A'],
      ['ride-through minimum non-operation time', '0.08 s'],
    ].map(([key, value]) => ['DC breaker application q7: ' + key, value] as const),
    ...['line', 'load'].flatMap((port) => {
      const point = port + '.positive';
      return [
        ['Connection point ' + point + ' on port ' + port, 'Field conductor terminal'],
        ['Terminal ' + point + ': conductor role', 'Positive'],
        ['Terminal ' + point + ': conductor area', '1 to 25 mm²'],
        ['Terminal ' + point + ': conductor material', 'Copper'],
        ['Terminal ' + point + ': insulation type', 'fictional jacket'],
        ['Connection point ' + point + ' tightening torque', '1 to 2 N·m'],
        ['Terminal ' + point + ': working DC voltage', '60 VDC'],
        ['Terminal ' + point + ': continuous DC current', '120 A'],
        ['Terminal ' + point + ': DC fault energy withstand', '100 A²s'],
        ['Terminal ' + point + ': terminal mating family', 'fictional compression terminal'],
        ['Terminal ' + point + ': terminal rating temperature', '75 °C'],
        ['Terminal ' + point + ': maximum conductor temperature', '90 °C'],
        ['Terminal ' + point + ': operating ambient temperature', '0 to 40 °C'],
      ] as const;
    }),
    ...testedRows,
  ] as const;
  const draft = await prepareHtmlProduct(
    'Fixture Upstream Breaker',
    'E8-FEEDER-90',
    upstreamRows,
    manufacturer,
    'metadata',
    'engineering-ingestion-contract.v4',
  );
  const temporary = await mkdtemp(join(tmpdir(), 'tested-combination-source-'));
  try {
    const {
      unverified,
      verified,
      review: publicationReview,
    } = await admitTestProduct(draft, temporary, {
      approved_fields: [
        'ports',
        'connection_points',
        'physical_connection_model',
        'conductive_relationships',
        'protection',
        'circuit_protection',
        'tested_dc_protection_combinations',
      ],
      product_role: 'breaker',
      category: 'breaker',
    });
    expect(verified.id).toBe(owner.id);
    function actualCombination(
      candidate: ComponentLibraryRecord,
      review?: typeof association,
      startupPeak = 110,
      overloadMaximumS = 0.2,
    ) {
      const fittedInput = structuredClone(proof.input);
      const fittedUpstream = fittedInput.architecture.power_topology!.installed_circuits!.find(
        ({ protective_edge_id }) => protective_edge_id === upstreamId,
      )!;
      Object.assign(fittedUpstream, {
        overload: { current_a: { min: 100, max: 120 }, maximum_clearing_s: overloadMaximumS },
        inrush: { peak_a: startupPeak, duration_s: 0.05 },
      });
      Reflect.deleteProperty(fittedUpstream, 'startup_duty');
      if (review) {
        const predicate = fittedInput.assumptions.find(
          ({ id }) => id === base.installation.assumption_id,
        );
        Object.assign(predicate!, { tested_protection_association_digest: passportDigest(review) });
        const witness = fittedInput.architecture.power_topology!.installed_circuits!.find(
          ({ protective_edge_id }) => protective_edge_id === downstreamId,
        )?.tested_protection_combination;
        Object.assign(witness!, { arrangement_association: review });
      }
      const catalog = catalogFor().map((item) => (item.id === verified.id ? candidate : item));
      const result = evaluateCurrentInstalledSystem(fittedInput, catalog);
      return {
        passport: result,
        combination: result.decisions.find(({ id }) => id === comboId),
        interruption: result.decisions.find(({ id }) => id === creditId),
        overload: result.decisions.find(({ id }) => id === 'circuit:' + upstreamId + ':overload'),
        inrush: result.decisions.find(({ id }) => id === 'circuit:' + upstreamId + ':inrush'),
      };
    }
    const pending = actualCombination(verified);
    expect(pending.combination?.status).toBe('unresolved');
    const binding = pending.combination?.inputs as {
      arrangement_digest: string;
      publication_digest: string;
    };
    const fittedReview = {
      ...association,
      publication_digest: binding.publication_digest,
      fitted_arrangement_digest: binding.arrangement_digest,
    };
    expect(fittedReview.publication_digest).toBe(
      passportDigest(verified.tested_dc_protection_combinations![0]!),
    );
    const ordinary = actualCombination(verified, fittedReview);
    expect(ordinary.combination).toMatchObject({
      status: 'satisfied',
      inputs: { interruption_credit: true },
    });
    expect(ordinary.interruption).toMatchObject({
      status: 'satisfied',
      inputs: { standalone_interruption: 'blocked' },
    });
    expect(ordinary.overload?.status).toBe('satisfied');
    expect(ordinary.inrush?.status).toBe('satisfied');
    const outsideDuty = actualCombination(verified, fittedReview, 121, 0.09);
    expect(outsideDuty.overload?.status).toBe('blocked');
    expect(outsideDuty.inrush?.status).toBe('unresolved');
    const unapproved = actualCombination(unverified, fittedReview);
    expect(unapproved.interruption).toMatchObject({ status: 'unresolved' });
    expect(unapproved.combination?.status).toBe('unresolved');
    captureEngineeringProof('ordinary-fitted-tested-dc', {
      source: upstreamRows,
      product_review: publicationReview,
      project_association: fittedReview,
      passport: ordinary.passport,
      without_project_association: pending.combination,
      unverified_interruption: unapproved.interruption,
      outside_duty: { overload: outsideDuty.overload, inrush: outsideDuty.inrush },
    });
  } finally {
    await rm(temporary, { recursive: true });
  }
  const weakTerminal = revisedFixture(lowInterrupt, {
    connection_points: lowInterrupt.connection_points?.map((point) =>
      point.termination_rating
        ? { ...point, termination_rating: { ...point.termination_rating, continuous_a: 39 } }
        : point,
    ),
  });
  const weak = changed(
    publication,
    catalogFor(publication).map((record) =>
      record.id === weakTerminal.id ? weakTerminal : record,
    ),
  );
  expect(
    weak.some(
      ({ status, id }) =>
        status === 'blocked' && id.startsWith('termination:' + downstreamId + ':'),
    ),
  ).toBe(true);
  const reverse = designDcSystems({
    ...input,
    protected_feeders: input.protected_feeders!.map((row) => ({ ...row, supply_contact: 'load' })),
  }).candidates[0]!;
  expect(
    reverse.scenarios![0]!.recommendation.options[0]!.passport.decisions.find(
      ({ id }) => id === comboId,
    )?.status,
  ).toBe('blocked');
  expect(parseDcDesign(JSON.stringify(generated)).result_digest).toBe(generated.result_digest);
  captureEngineeringProof('e8-v25-tested-dc-backup', generated);
  const selectiveInput: DcDesignInput = {
    ...input,
    catalog: catalogFor({ ...publication, behavior: 'selective' }),
    automatic_dc_fault_basis: {
      ...input.automatic_dc_fault_basis!,
      selectivity: {
        version: 'dc-protection-selectivity.v1',
        kind: 'advisory',
        assumption_id: input.automatic_dc_fault_basis!.assumption_id,
        interruption: 'radial_open_only',
      },
    },
  };
  const selective = designDcSystems(selectiveInput);
  const selected = selective.candidates[0]!.scenarios![0]!.recommendation.options[0]!.passport;
  expect(selective.candidates[0]!.status).toBe('satisfied');
  expect(
    selected.decisions.find(({ id }) => id === 'installed-dc:protection-selectivity'),
  ).toMatchObject({
    status: 'satisfied',
    inputs: {
      obligations: expect.arrayContaining([
        expect.objectContaining({
          comparisons: expect.arrayContaining([
            expect.objectContaining({
              status: 'satisfied',
              tested_selectivity: expect.objectContaining({ behavior: 'selective' }),
            }),
          ]),
        }),
      ]),
    },
  });
  captureEngineeringProof('e8-v25-tested-dc-selectivity', selective);
}, 120_000);
