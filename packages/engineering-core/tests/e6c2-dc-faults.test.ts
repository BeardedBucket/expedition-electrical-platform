import { beforeAll, describe, expect, it } from 'vitest';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { passportDigest } from '../src/portable-json.js';
import type { WholeSystemEvaluationInput } from '../src/engineering-passport-contracts.js';
import type { InstalledPowerTopology } from '../src/installed-power-topology.js';
import { solveDcFaultNetwork } from '../src/dc-fault-network.js';
import { missionReference } from './fixtures/mission-design-products.js';
import { designHighDutyRequirements } from './fixtures/dc-design-products.js';
import { fittedPort, revisedFixture } from './fixtures/parallel-conductor-products.js';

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
    const basis = reference.automatic_dc_fault_basis!;
    const cable = {
      ...reference,
      catalog: reference.catalog.map((record) =>
        record.id.endsWith('.main-rail-24') ? fittedPort(record, 'bus') : record,
      ),
      automatic_dc_fault_basis: {
        ...basis,
        parallel_fault: {
          assumption_id: basis.assumption_id,
          basis: 'full_current_on_any_surviving_leg' as const,
        },
      },
      parallel_feeders: [
        {
          feeder_id: 'remote',
          alternatives: ['parallel'] as const,
          positive_count: 2 as const,
          negative_count: 2 as const,
          assumption_id: basis.assumption_id,
        },
      ],
    };
    const candidate = designDcSystems(cable).candidates[0]!;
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
