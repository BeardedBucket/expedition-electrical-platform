import { beforeAll, describe, expect, it } from 'vitest';
import type { InstalledAcSystem } from '../src/ac-design-contracts.js';
import type { AcAutomaticFaultBasis } from '../src/ac-fault-contracts.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import {
  evaluateInstalledSystem,
  parseEngineeringPassport,
  passportDigest,
} from '../src/engineering-passport.js';
import type { EngineeringPassport } from '../src/engineering-passport-contracts.js';
import type { evaluateInstalledAcFaults } from '../src/installed-ac-faults.js';
import {
  acFaultBreaker,
  automaticAcReference,
  fixtureAcFaultStudy,
  range,
} from './fixtures/e6c4-ac-fault-products.js';
import { revisedFixture } from './fixtures/parallel-conductor-products.js';

type Design = ReturnType<typeof designDcSystems>;
type Receipt = ReturnType<typeof evaluateInstalledAcFaults>['receipt'];
type Basis = AcAutomaticFaultBasis;
const auditId = 'installed-ac:automatic-faults';
const portable = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function point(design: Design, index = 0): EngineeringPassport {
  return design.candidates[0]!.scenarios![index]!.recommendation.options[0]!.passport;
}

function receipt(passport: EngineeringPassport) {
  const decision = passport.decisions.find(({ id }) => id === auditId)!;
  return {
    status: decision.status,
    ...(decision.inputs as { receipt: Receipt; receipt_digest: string }),
  };
}

function qualified(design: Design) {
  const candidate = design.candidates[0]!;
  const holds = candidate.scenarios?.map((scenario) =>
    scenario.recommendation.options[0]?.passport.decisions
      .filter(({ status }) => status !== 'satisfied' && status !== 'informational')
      .map(({ id, status, inputs }) => ({
        id,
        status,
        sites:
          id === auditId
            ? (inputs as { receipt?: Receipt }).receipt?.sites
                .filter((site) => site.status !== 'satisfied')
                .slice(0, 4)
                .map(({ site_id, route_status, protections, exposures }) => ({
                  site_id,
                  route_status,
                  protections,
                  exposures: exposures
                    .filter(({ status }) => status !== 'satisfied')
                    .slice(0, 2)
                    .map(({ id, status }) => [id, status]),
                }))
            : undefined,
      })),
  );
  expect(candidate.status, JSON.stringify({ issue: candidate.issue, holds })).toBe('satisfied');
}

function readSite(passport: EngineeringPassport, id: string) {
  const site = receipt(passport).receipt.sites.find(({ site_id }) => site_id === id);
  expect(site, id).toBeDefined();
  return site!;
}

function change(
  passport: EngineeringPassport,
  catalog: DcDesignInput['catalog'],
  edit: (system: InstalledAcSystem) => InstalledAcSystem,
) {
  const input = passport.input;
  const topology = input.architecture.power_topology;
  return evaluateInstalledSystem(
    {
      ...input,
      architecture: {
        ...input.architecture,
        power_topology: { ...topology, ac_system: portable(edit(topology.ac_system!)) },
      },
    },
    catalog,
  );
}

function changeBasis(
  passport: EngineeringPassport,
  catalog: DcDesignInput['catalog'],
  edit: (basis: Basis) => Basis,
) {
  return change(passport, catalog, (system) => ({
    ...system,
    automatic_faults: { basis: edit(system.automatic_faults!.basis) },
  }));
}

describe('single-phase fitted fault-locus and physical duty', () => {
  const input = automaticAcReference('shore');
  let design: Design;
  let passport: EngineeringPassport;
  const near = 'shore/l1_neutral/ac.shore/source';
  const far = 'shore/l1_neutral/ac.outlet.ac-fan/input';
  const farPe = 'shore/l1_pe/ac.outlet.ac-fan/input';
  beforeAll(() => {
    design = designDcSystems(input);
    passport = point(design);
  }, 300_000);

  it('calculates near-source and remote line-neutral and bonded PE faults through the fitted protection', () => {
    qualified(design);
    expect(design.schema_version).toBe('dc-system-design-result.v19');
    expect(passport.evaluator_revision).toBe('installed-system-proof/1.23.0');
    const source = readSite(passport, near);
    const remote = readSite(passport, far);
    expect(source.outgoing).toEqual([]);
    expect(source.returning).toEqual([]);
    expect(source.protections).toEqual([]);
    expect(source.exposures.every(({ exposure }) => exposure?.maximum_a2s === 65)).toBe(true);
    expect(source.automatic?.prospective_a).toEqual(range(600, 800));
    expect(source.calculated?.power_factor?.min).toBeCloseTo(0.12 / Math.hypot(0.12, 0.12), 12);
    expect(source.calculated?.power_factor?.max).toBeCloseTo(0.16 / Math.hypot(0.16, 0.09), 12);
    // Each leg is 0.1 m + 1 m + 0.1 m + 1 m. The two legs
    // include sixteen field connections and six passive contacts.
    const minR = 0.12 + 4.4 * 0.001 + 16 * 0.0001 + 6 * 0.0002;
    const maxR = 0.16 + 4.4 * 0.0015 + 16 * 0.00015 + 6 * 0.00025;
    const minX = 0.09 + 4.4 * 0.0005 + 16 * 0.00005 + 6 * 0.0001;
    const maxX = 0.12 + 4.4 * 0.0008 + 16 * 0.00007 + 6 * 0.00012;
    expect(remote.calculated?.resistance_ohm.min).toBeCloseTo(minR, 12);
    expect(remote.calculated?.reactance_ohm?.max).toBeCloseTo(maxX, 12);
    expect(remote.automatic?.prospective_a.min).toBeCloseTo(120 / Math.hypot(maxR, maxX), 10);
    expect(remote.automatic?.prospective_a.max).toBeCloseTo(120 / Math.hypot(minR, minX), 10);
    expect(remote.protections.map(({ contact_id, status }) => [contact_id, status])).toEqual([
      ['ac.branch-protection.ac-fan/through.ac_line', 'satisfied'],
      ['ac.shore-protection/through.ac_line', 'satisfied'],
    ]);
    const pe = readSite(passport, farPe);
    expect(pe.bond_id).toBe('ac.shore/bond');
    expect(pe.returning?.map(({ id }) => id)).toContain('ac.branch.ac-fan.output.protective_earth');
    expect(pe.fault_class).toBe('l1_pe');
    expect(
      remote.exposures.some(
        ({ kind, exposure, status }) =>
          kind === 'conductor' && exposure?.maximum_a2s === 85 && status === 'satisfied',
      ),
    ).toBe(true);
    expect(parseEngineeringPassport(JSON.stringify(passport)).passport_digest).toBe(
      passport.passport_digest,
    );
  }, 300_000);

  it('uses actual fitted short-return geometry and reconciles an independently scoped contradictory study', () => {
    const tap = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      return_taps: [
        {
          id: 'short-neutral',
          assumption_id: basis.assumption_id,
          mode: 'shore',
          case_id: 'l1_neutral',
          instance_id: 'ac.outlet.ac-fan',
          port_role: 'input',
          return_lead_id: 'ac.branch.ac-fan.output.ac_neutral',
          lead_end: 'from',
          length_m: 0.25,
          tap_impedance: {
            resistance_ohm: range(0.0003, 0.0004),
            reactance_ohm: range(0.0002, 0.0003),
          },
          tap_withstand_a2s: 500,
          maximum_clearing_s: 0.05,
          working_voltage_v: 150,
        },
      ],
    }));
    const regular = readSite(tap, far);
    const short = readSite(tap, far + '/short-neutral');
    expect(short.status).toBe('satisfied');
    expect(short.return).toBe('short-neutral');
    expect(short.calculated?.resistance_ohm.min).toBeCloseTo(
      regular.calculated!.resistance_ohm.min - 0.75 * 0.001 - 0.0001 + 0.0003,
      12,
    );
    expect(short.impedance_parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'short_return', id: 'short-neutral' }),
      ]),
    );
    const conflict = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      explicit_studies: [
        {
          site_id: far,
          scope_digest: readSite(passport, far).scope_digest,
          study: { ...fixtureAcFaultStudy(basis.assumption_id), prospective_a: range(1100, 1150) },
        },
      ],
    }));
    const challenged = readSite(conflict, far);
    expect(challenged.effective?.prospective_a.max).toBe(1150);
    expect(challenged.status).toBe('blocked');
    expect(challenged.study_scope_matches).toBe(true);
    const fallback = (required: boolean) =>
      changeBasis(passport, input.catalog, (basis) => ({
        ...basis,
        cases: basis.cases.map((item) =>
          item.id === 'l1_neutral' && !required
            ? { ...item, qualification: 'automatic_or_scoped_study' }
            : item,
        ),
        sources: basis.sources.filter(({ fault_class }) => fault_class !== 'l1_neutral'),
        explicit_studies: [
          {
            site_id: far,
            scope_digest: readSite(passport, far).scope_digest,
            study: fixtureAcFaultStudy(basis.assumption_id),
          },
        ],
      }));
    expect(readSite(fallback(false), far)).toMatchObject({ status: 'satisfied', automatic: null });
    expect(readSite(fallback(true), far).status).toBe('unresolved');
  });

  it('holds omitted source, missing dynamics, missing reactance and altered proof receipts', () => {
    const missing = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      sources: basis.sources.filter(({ fault_class }) => fault_class !== 'l1_neutral'),
    }));
    expect(readSite(missing, far)).toMatchObject({ status: 'unresolved', automatic: null });
    const unknownX = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      sources: basis.sources.map((row) =>
        row.response.kind === 'series_voltage_source'
          ? {
              ...row,
              response: {
                kind: 'series_voltage_source',
                internal: { resistance_ohm: row.response.internal.resistance_ohm },
              },
            }
          : row,
      ),
    }));
    const incomplete = readSite(unknownX, far);
    expect(incomplete.automatic).toBeNull();
    expect(incomplete.partial_upper?.prospective_a.min).toBe(0);
    expect(incomplete.partial_upper?.prospective_a.max).toBeGreaterThan(900);
    expect(incomplete.status).toBe('unresolved');
    const noDynamics = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      sources: basis.sources.map(({ dynamics: _dynamics, ...row }) => row),
    }));
    expect(
      readSite(noDynamics, far).protections.every(({ status }) => status === 'unresolved'),
    ).toBe(true);
    const alteredStock = change(passport, input.catalog, (system) => ({
      ...system,
      automatic_faults: {
        expected_receipt_digest: receipt(passport).receipt_digest,
        basis: {
          ...system.automatic_faults!.basis,
          cables: system.automatic_faults!.basis.cables.map((row) => ({
            ...row,
            resistance_ohm_per_m: range(0.5, 0.7),
          })),
        },
      },
    }));
    expect(readSite(alteredStock, far).calculated?.prospective_a.max).toBeLessThan(60);
    expect(receipt(alteredStock).status).toBe('blocked');
    const invalidDigest = change(passport, input.catalog, (system) => ({
      ...system,
      automatic_faults: {
        ...system.automatic_faults!,
        expected_receipt_digest: 'sha256:' + '0'.repeat(64),
      },
    }));
    expect(receipt(invalidDigest).status).toBe('blocked');
  });

  it('rejects omitted, duplicated, misplaced and mismatched conductor witnesses', () => {
    const target = 'ac.branch.ac-fan.output.ac_neutral';
    for (const conductor of ['ac_neutral', 'protective_earth']) {
      expect(() =>
        change(passport, input.catalog, (system) => ({
          ...system,
          leads: system.leads.filter(({ id }) => id !== 'ac.branch.ac-fan.output.' + conductor),
        })),
      ).toThrow(/uniquely realize/);
    }
    expect(() =>
      change(passport, input.catalog, (system) => ({
        ...system,
        leads: [...system.leads, system.leads[0]!],
      })),
    ).toThrow(/uniquely realize/);
    const moved = change(passport, input.catalog, (system) => ({
      ...system,
      leads: system.leads.map((lead) =>
        lead.id === target
          ? { ...lead, from: { ...lead.from, point_id: 'input.ac_neutral' } }
          : lead,
      ),
    }));
    expect(readSite(moved, far).route_status).toBe('unresolved');
    expect(moved.decisions.find(({ id }) => id === 'installed-ac:wire.' + target)?.status).toBe(
      'blocked',
    );
  });

  it('keeps the upstream protective ampacity ceiling when ordinary load stays within limits', () => {
    const oversized = input.catalog.map((record) => {
      const spec = record.circuit_protection;
      if (!record.ac_equipment || spec?.kind !== 'breaker') return record;
      return revisedFixture(record, {
        circuit_protection: {
          ...spec,
          applications: spec.applications.map((app) => ({ ...app, nominal_a: 60 })),
        },
      });
    });
    const evaluated = change(passport, oversized, (system) => system);
    expect(readSite(evaluated, far).status).toBe('satisfied');
    expect(
      evaluated.decisions.find(({ id }) => id === 'installed-ac:coverage.ac.main-feeder.shore'),
    ).toMatchObject({
      status: 'blocked',
      inputs: { protective_current_ceiling_a: 60 },
    });
  });

  it('reconstructs portable design and installed results before trusting a supplied success', () => {
    expect(parseDcDesign(JSON.stringify(design)).result_digest).toBe(design.result_digest);
    const altered = portable(design);
    const faultDecision = point(altered).decisions.find(({ id }) => id === auditId)!;
    const inputs = faultDecision.inputs as { receipt: { sites: { line: string }[] } };
    inputs.receipt.sites[0]!.line = 'invented/terminal';
    expect(() => parseDcDesign(JSON.stringify(altered))).toThrow(/does not reproduce/);
    const { passport_digest: _hash, ...body } = portable(passport);
    const fault = body.decisions.find(({ id }) => id === auditId)!;
    (fault.inputs as { receipt_digest: string }).receipt_digest = passportDigest({
      fabricated: true,
    });
    expect(() =>
      parseEngineeringPassport(JSON.stringify({ ...body, passport_digest: passportDigest(body) })),
    ).toThrow(/does not reproduce/);
  }, 300_000);
});

describe('native split-phase source and return ownership', () => {
  const input = automaticAcReference('split');
  let design: Design;
  beforeAll(() => {
    design = designDcSystems(input);
  }, 300_000);

  it('reuses exact fitted leads and reevaluates both source bonds, both poles and the distinct LL source envelope', () => {
    qualified(design);
    const shore = point(design);
    const inverter = point(design, 1);
    expect(shore.input.architecture.power_topology.ac_system?.leads).toEqual(
      inverter.input.architecture.power_topology.ac_system?.leads,
    );
    for (const [passport, mode] of [
      [shore, 'shore'],
      [inverter, 'inverter'],
    ] as const) {
      const rows = receipt(passport).receipt.sites;
      expect(
        new Set(rows.filter((site) => site.mode === mode).map(({ fault_class }) => fault_class)),
      ).toEqual(new Set(['l1_neutral', 'l2_neutral', 'l1_l2', 'l1_pe', 'l2_pe']));
      const ll = readSite(passport, mode + '/l1_l2/ac.outlet.line-to-line/input');
      expect(ll.line).toContain('ac_line');
      expect(ll.return).toContain('ac_line_2');
      expect(ll.returning?.some(({ id }) => id.includes('neutral'))).toBe(false);
      expect(
        ll.protections.some(
          ({ contact_id, status }) => contact_id.endsWith('ac_line_2') && status === 'satisfied',
        ),
      ).toBe(true);
      expect(
        ll.protections.some(
          ({ contact_id, status }) => contact_id.endsWith('ac_line') && status === 'satisfied',
        ),
      ).toBe(true);
      const pe = readSite(passport, mode + '/l2_pe/ac.outlet.l2-native/input');
      expect(pe.bond_id).toBe('ac.' + mode + '/bond');
      expect(
        passport.decisions.some(
          ({ id, status }) => id.startsWith('installed-ac:residual.') && status === 'satisfied',
        ),
      ).toBe(true);
    }
    const ll = readSite(shore, 'shore/l1_l2/ac.outlet.line-to-line/input');
    // Each confirmed line has 4.2 m of stock, twelve field contacts
    // and five passive relationships. No neutral contributes.
    expect(ll.automatic?.prospective_a.min).toBeCloseTo(
      240 /
        Math.hypot(
          0.25 + 8.4 * 0.0015 + 24 * 0.00015 + 10 * 0.00025,
          0.28 + 8.4 * 0.0008 + 24 * 0.00007 + 10 * 0.00012,
        ),
      10,
    );
    expect(ll.automatic?.prospective_a.max).toBeCloseTo(
      240 /
        Math.hypot(
          0.22 + 8.4 * 0.001 + 24 * 0.0001 + 10 * 0.0002,
          0.24 + 8.4 * 0.0005 + 24 * 0.00005 + 10 * 0.0001,
        ),
      10,
    );
  });

  it('rechecks modified phase, common-trip, residual and transfer publications', () => {
    const shore = point(design);
    const inverter = point(design, 1);
    const badPhase = input.catalog.map((record) => {
      const profile = record.ac_equipment;
      return profile?.role === 'inverter' && profile.split_phase?.supply
        ? revisedFixture(record, {
            ac_equipment: {
              ...profile,
              split_phase: {
                ...profile.split_phase,
                supply: { ...profile.split_phase.supply, phase_angle_degrees: 0 },
              },
            },
          })
        : record;
    });
    const phase = change(inverter, badPhase, (system) => system);
    expect(readSite(phase, 'inverter/l1_l2/ac.outlet.line-to-line/input')).toMatchObject({
      status: 'blocked',
      automatic: null,
    });
    expect(
      phase.decisions.some(
        ({ id, status }) => id.startsWith('installed-ac:') && status === 'blocked',
      ),
    ).toBe(true);
    const noTrip = input.catalog.map((record) => {
      const profile = record.ac_equipment;
      if (profile?.role !== 'protection' || !profile.split_phase) return record;
      const {
        common_trip: _trip,
        residual: _lineLineResidual,
        line_2_residual: _l2Residual,
        ...split_phase
      } = profile.split_phase;
      const { residual: _residual, ...withoutResidual } = profile;
      return revisedFixture(record, { ac_equipment: { ...withoutResidual, split_phase } });
    });
    const noTripProof = change(shore, noTrip, (system) => system);
    expect(readSite(noTripProof, 'shore/l1_l2/ac.outlet.line-to-line/input').status).toBe(
      'blocked',
    );
    expect(
      noTripProof.decisions.some(
        ({ id, status }) => id.startsWith('installed-ac:residual.') && status !== 'satisfied',
      ),
    ).toBe(true);
    const openNeutral = input.catalog.map((record) => {
      const profile = record.ac_equipment;
      if (profile?.role !== 'transfer' || !record.switching) return record;
      return revisedFixture(record, {
        switching: {
          ...record.switching,
          configurations: record.switching.configurations.map((configuration) => ({
            ...configuration,
            active_relationship_ids: configuration.active_relationship_ids.filter(
              (id) => !id.endsWith('.ac_neutral'),
            ),
          })),
        },
      });
    });
    const noReturn = change(inverter, openNeutral, (system) => system);
    expect(
      readSite(noReturn, 'inverter/l2_neutral/ac.outlet.l2-native/input').returning,
    ).toBeNull();
    expect(receipt(noReturn).status).not.toBe('satisfied');
  });

  it('holds an unestablished PE bond, and blocks a different source state against a submitted receipt', () => {
    const inverter = point(design, 1);
    const missingBond = changeBasis(inverter, input.catalog, (basis) => ({
      ...basis,
      passive_paths: basis.passive_paths.filter(
        ({ relationship_id }) => relationship_id !== 'bond',
      ),
    }));
    expect(readSite(missingBond, 'inverter/l2_pe/ac.outlet.l2-native/input').automatic).toBeNull();
    const switched = change(inverter, input.catalog, (system) => ({
      ...system,
      point: point(design).input.architecture.power_topology.ac_system!.point,
      automatic_faults: {
        ...system.automatic_faults!,
        expected_receipt_digest: receipt(inverter).receipt_digest,
      },
    }));
    expect(
      switched.decisions.some(
        ({ id, status }) => id.startsWith('installed-ac:') && status === 'blocked',
      ),
    ).toBe(true);
  });
});

describe('electronically limited inverter and independent clearing', () => {
  const input = automaticAcReference('inverter');
  let design: Design;
  beforeAll(() => {
    design = designDcSystems(input);
  }, 300_000);

  it('checks compliance and duration, and keeps upper interruption and energy when the lower bound is zero', () => {
    qualified(design);
    const passport = point(design);
    const far = 'inverter/l1_neutral/ac.outlet.ac-fan/input';
    const normal = readSite(passport, far);
    expect(normal.automatic?.prospective_a).toEqual(range(80, 105));
    expect(normal.calculated?.terminal_voltage_v?.max).toBeLessThan(8);
    expect(normal.automatic?.maximum_clearing_s).toBe(0.04);
    const alter = (amps: { min: number; max: number }, seconds = 0.04) =>
      readSite(
        changeBasis(passport, input.catalog, (basis) => ({
          ...basis,
          sources: basis.sources.map((row) =>
            row.response.kind === 'current_limited_output'
              ? { ...row, available_s: seconds, response: { ...row.response, prospective_a: amps } }
              : row,
          ),
        })),
        far,
      );
    expect(alter(range(10, 18)).status).toBe('blocked');
    expect(alter(range(80, 105), 0.01).status).toBe('blocked');
    const zero = alter(range(0, 105));
    expect(zero.status).toBe('unresolved');
    expect(zero.effective?.prospective_a).toEqual(range(0, 105));
    expect(zero.exposures.some(({ exposure }) => exposure?.maximum_a2s === 72)).toBe(true);
    const noPf = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      sources: basis.sources.map((row) => {
        if (row.response.kind !== 'current_limited_output') return row;
        const { power_factor: _pf, ...response } = row.response;
        return { ...row, response };
      }),
    }));
    expect(readSite(noPf, far).protections.every(({ status }) => status === 'unresolved')).toBe(
      true,
    );
    const unsupported = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      sources: basis.sources.map((row) =>
        row.response.kind === 'current_limited_output'
          ? { ...row, response: { ...row.response, compliance_voltage_v: range(0, 0.01) } }
          : row,
      ),
    }));
    expect(readSite(unsupported, far)).toMatchObject({
      status: 'unresolved',
      calculated: { applicable: false },
      automatic: null,
    });
  });
});

describe('bounded fault equipment search', () => {
  it('checks the fitted weak protector, tries the qualified alternative, and respects fixed and pending choices', () => {
    const input = automaticAcReference('shore');
    const first = input.catalog.find((record) => record.ac_equipment?.role === 'protection')!;
    const weak = revisedFixture(acFaultBreaker(first, 525), { id: 'fixture.aster.ac-fault-weak' });
    const basis = input.automatic_ac_fault_basis!;
    const withChoice = {
      ...input,
      max_design_attempts: 8,
      catalog: [weak, ...input.catalog],
      automatic_ac_fault_basis: {
        ...basis,
        passive_paths: [
          ...basis.passive_paths,
          ...basis.passive_paths
            .filter(({ component_id }) => component_id === first.id)
            .map((row) => ({ ...row, component_id: weak.id })),
        ],
      },
    };
    const result = designDcSystems(withChoice);
    qualified(result);
    const trial = result.candidates[0]!.search!;
    expect(trial.state).toBe('qualified');
    expect(trial.attempts[0]).toMatchObject({
      status: 'blocked',
      choices: { 'ac:equipment:ac.shore-protection': weak.id },
    });
    expect(trial.selected['ac:equipment:ac.shore-protection']).toBe(first.id);
    const fixed = designDcSystems({
      ...withChoice,
      max_design_attempts: 1,
      ac: { ...input.ac!, fixed_equipment: { protection: weak.id } },
    }).candidates[0]!;
    expect(fixed.search?.attempts[0]).toMatchObject({
      status: 'blocked',
      choices: { 'ac:equipment:ac.shore-protection': weak.id },
    });
    const bounded = designDcSystems({ ...withChoice, max_design_attempts: 1 }).candidates[0]!;
    expect(bounded.search?.state).toBe('incomplete');
    expect(
      bounded.search?.pending.some(
        ({ prefix }) => prefix['ac:equipment:ac.shore-protection'] === first.id,
      ),
    ).toBe(true);
  }, 300_000);
});

describe('synchronous assist scoped participant and shared exposure', () => {
  const input = automaticAcReference('assist');
  let design: Design;
  beforeAll(() => {
    design = designDcSystems(input);
  }, 300_000);

  it('qualifies automatic input duty and a jointly scoped downstream case on the same fit', () => {
    qualified(design);
    const passport = point(design);
    const incoming = readSite(passport, 'shore/l1_neutral/ac.combined/input');
    const downstream = readSite(passport, 'shore/l1_neutral/ac.outlet.base/input/joint');
    expect(incoming.automatic?.prospective_a.max).toBeLessThan(800);
    expect(downstream.automatic).toBeNull();
    expect(downstream.study?.prospective_a).toEqual(range(550, 900));
    expect(downstream.contributors.map(({ instance_id }) => instance_id)).toEqual([
      'ac.shore',
      'ac.combined',
    ]);
    expect(
      downstream.exposures.some(
        ({ zone, exposure }) => zone === 'shared' && exposure?.maximum_a2s === 140,
      ),
    ).toBe(true);
    expect(
      downstream.exposures.some(
        ({ zone, exposure }) => zone === 'contributor' && exposure?.maximum_a2s === 90,
      ),
    ).toBe(true);
    expect(
      passport.decisions.find(({ id }) => id === 'installed-ac:assist-input-fault-isolation')
        ?.status,
    ).toBe('satisfied');
  });

  it('holds a failed common withstand and cannot borrow an omitted, stale or unsupported joint proof', () => {
    const passport = point(design);
    const weak = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      passive_paths: basis.passive_paths.map((row) =>
        row.relationship_id === 'branch.1.ac_line' ? { ...row, withstand_a2s: 100 } : row,
      ),
    }));
    const common = readSite(weak, 'shore/l1_neutral/ac.outlet.base/input/joint');
    expect(common.protections.every(({ status }) => status === 'satisfied')).toBe(true);
    expect(common.exposures.find(({ id }) => id === 'ac.panel/branch.1.ac_line')).toMatchObject({
      status: 'unresolved',
      exposure: { maximum_a2s: 140 },
      zone: 'shared',
    });
    const independent = receipt(weak).receipt.sites.filter(
      ({ mode, interruption_state }) =>
        mode === 'shore' && interruption_state === 'independent_static_feed',
    );
    expect(independent.every(({ status }) => status === 'satisfied')).toBe(true);
    const without = changeBasis(
      passport,
      input.catalog,
      ({ assist_output_study: _study, ...basis }) => basis,
    );
    expect(readSite(without, 'shore/l1_neutral/ac.outlet.base/input/joint').study).toBeNull();
    expect(receipt(without).status).toBe('unresolved');
    const stale = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      assist_output_study: {
        ...basis.assist_output_study!,
        scope_digest: 'sha256:' + '0'.repeat(64),
      },
    }));
    expect(readSite(stale, 'shore/l1_neutral/ac.outlet.base/input/joint').study).toBeNull();
    expect(receipt(stale).status).toBe('unresolved');
    const noIsolation = input.catalog.map((record) => {
      const profile = record.ac_equipment;
      if (!profile?.power_assist) return record;
      const { input_fault_isolation: _missing, ...power_assist } = profile.power_assist;
      return revisedFixture(record, { ac_equipment: { ...profile, power_assist } });
    });
    const audit = change(passport, noIsolation, (system) => system);
    expect(
      audit.decisions.find(({ id }) => id === 'installed-ac:assist-input-fault-isolation')?.status,
    ).toBe('unresolved');
  }, 300_000);
});
