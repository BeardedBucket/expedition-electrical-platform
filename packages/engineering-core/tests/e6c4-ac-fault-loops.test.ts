import { beforeAll, describe, expect, it } from 'vitest';
import {
  designHistoricalDcSystems as designDcSystems,
  evaluateHistoricalInstalledSystem as evaluateInstalledSystem,
} from './fixtures/historical-operating-evaluation.js';
import type { InstalledAcSystem } from '../src/ac-design-contracts.js';
import type { AcAutomaticFaultBasis } from '../src/ac-fault-contracts.js';
import { parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { parseEngineeringPassport, passportDigest } from '../src/engineering-passport.js';
import type { EngineeringPassport } from '../src/engineering-passport-contracts.js';
import type {
  evaluateInstalledAcFaults,
  qualifyAcAssistBlocking,
} from '../src/installed-ac-faults.js';
import {
  acFaultBreaker,
  automaticAcReference,
  completedAcReference,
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

function disposition(passport: EngineeringPassport, id: string) {
  const matched = receipt(passport).receipt.dispositions?.find((row) => row.site_id === id);
  expect(matched, id).toBeDefined();
  return matched!;
}

function scopedStudy(
  site: ReturnType<typeof readSite>,
  study: ReturnType<typeof fixtureAcFaultStudy>,
) {
  return {
    site_id: site.site_id,
    scope_digest: site.scope_digest,
    electrical_conditions: site.study_conditions!,
    study,
  };
}

function ordinaryChecks(passport: EngineeringPassport) {
  return passport.decisions.filter(({ id }) => id.startsWith('installed-ac:operating.'));
}

const blockingId = 'installed-ac:assist-input-fault-isolation';
const effectiveInputs = (passport: EngineeringPassport) => {
  const decision = passport.decisions.find(({ id }) => id === blockingId)!;
  return {
    status: decision.status,
    ...(decision.inputs as {
      effective_input_faults: ReturnType<typeof qualifyAcAssistBlocking>['requirements'];
      output_blocking_status: EngineeringPassport['decisions'][number]['status'];
    }),
  };
};

describe('E6C4 complete physical inventory and applicable study conditions', () => {
  const input = completedAcReference('shore');
  let design: Design;
  let passport: EngineeringPassport;
  const remote = 'shore/l1_neutral/ac.outlet.ac-fan/input';
  const earth = 'shore/l1_pe/ac.outlet.ac-fan/input';
  beforeAll(() => {
    design = designDcSystems(input);
    passport = point(design);
  }, 300_000);

  it('retains a separate required bolted obligation when only a declared resistive case is present', () => {
    qualified(design);
    expect(design.schema_version).toBe('dc-system-design-result.v20');
    expect(passport.evaluator_revision).toBe('installed-system-proof/1.24.0');
    expect(readSite(passport, remote + '/short-neutral')).toMatchObject({
      status: 'satisfied',
      return: 'short-neutral',
    });
    const missing = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      return_taps: basis.return_taps?.map((tap) => ({ ...tap, case_id: 'declared-resistance' })),
      cases: basis.cases.map((row) =>
        row.id === 'l1_neutral'
          ? {
              ...row,
              id: 'declared-resistance',
              fault: { kind: 'resistive', resistance_ohm: range(0.02, 0.025) },
            }
          : row,
      ),
    }));
    expect(ordinaryChecks(missing).length).toBeGreaterThan(0);
    expect(ordinaryChecks(missing).every(({ status }) => status === 'satisfied')).toBe(true);
    expect(readSite(missing, 'shore/declared-resistance/ac.outlet.ac-fan/input').status).toBe(
      'satisfied',
    );
    expect(
      disposition(missing, 'shore/@required-bolted:l1_neutral/ac.outlet.ac-fan/input'),
    ).toMatchObject({
      disposition: 'unresolved',
      case_id: null,
      fault_kind: 'bolted',
      reason: 'required_bolted_case_missing',
    });
    expect(receipt(missing).status).toBe('unresolved');
  });

  it('rejects stale source, contact, bond and dynamic bounds on the same physical routes', () => {
    const candidates = [remote, earth].map((id) => readSite(passport, id));
    const withOriginalStudies = (basis: Basis): Basis => ({
      ...basis,
      explicit_studies: candidates.map((site) =>
        scopedStudy(site, {
          ...fixtureAcFaultStudy(basis.assumption_id),
          prospective_a: range(545, 825),
        }),
      ),
    });
    const matching = changeBasis(passport, input.catalog, withOriginalStudies);
    expect(readSite(matching, remote).study_electrical_match).toBe(true);
    const revisedSource = changeBasis(passport, input.catalog, (basis) =>
      withOriginalStudies({
        ...basis,
        sources: basis.sources.map((source) =>
          source.response.kind === 'series_voltage_source'
            ? {
                ...source,
                response: {
                  ...source.response,
                  internal: { ...source.response.internal, resistance_ohm: range(0.13, 0.17) },
                },
              }
            : source,
        ),
      }),
    );
    const revisedContact = changeBasis(passport, input.catalog, (basis) =>
      withOriginalStudies({
        ...basis,
        field_contacts: basis.field_contacts.map((row) => ({
          ...row,
          impedance: { ...row.impedance, reactance_ohm: range(0.00008, 0.00012) },
        })),
      }),
    );
    const revisedBond = changeBasis(passport, input.catalog, (basis) =>
      withOriginalStudies({
        ...basis,
        passive_paths: basis.passive_paths.map((row) =>
          row.relationship_id === 'bond'
            ? { ...row, impedance: { ...row.impedance, resistance_ohm: range(0.001, 0.002) } }
            : row,
        ),
      }),
    );
    const revisedDynamics = changeBasis(passport, input.catalog, (basis) =>
      withOriginalStudies({
        ...basis,
        sources: basis.sources.map(({ dynamics: _missing, ...row }) => row),
      }),
    );
    for (const [mutated, id] of [
      [revisedSource, remote],
      [revisedContact, remote],
      [revisedBond, earth],
      [revisedDynamics, remote],
    ] as const) {
      expect(readSite(mutated, id)).toMatchObject({
        scope_digest: readSite(passport, id).scope_digest,
        study_scope_matches: true,
        study_electrical_match: false,
        study: null,
        status: 'unresolved',
      });
      expect(receipt(mutated).status).toBe('unresolved');
    }
    const independent = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      explicit_studies: [
        scopedStudy(readSite(passport, remote), {
          ...fixtureAcFaultStudy(basis.assumption_id),
          prospective_a: range(1100, 1150),
        }),
      ],
    }));
    expect(readSite(independent, remote)).toMatchObject({
      study_electrical_match: true,
      effective: { prospective_a: { max: 1150 } },
      status: 'blocked',
    });
  });

  it('checks a fresh independent envelope with missing solver response and rejects fabricated v20 dispositions', () => {
    const incompleteBasis = (basis: Basis, required: boolean): Basis => ({
      ...basis,
      cases: basis.cases.map((item) =>
        item.id === 'l1_neutral' && !required
          ? { ...item, qualification: 'automatic_or_scoped_study' }
          : item,
      ),
      sources: basis.sources.filter(({ fault_class }) => fault_class !== 'l1_neutral'),
    });
    const unmodeled = changeBasis(passport, input.catalog, (basis) =>
      incompleteBasis(basis, false),
    );
    const sampled = readSite(unmodeled, remote);
    expect(sampled.automatic).toBeNull();
    const independentlyMeasured = (required: boolean) =>
      changeBasis(passport, input.catalog, (basis) => ({
        ...incompleteBasis(basis, required),
        // The fictional test supplies its own measured limits under the new
        // source conditions. The stale study above remains a separate record.
        explicit_studies: [
          scopedStudy(sampled, {
            ...fixtureAcFaultStudy(basis.assumption_id),
            prospective_a: range(590, 750),
          }),
        ],
      }));
    expect(readSite(independentlyMeasured(false), remote)).toMatchObject({
      automatic: null,
      study_electrical_match: true,
      effective: { prospective_a: range(590, 750) },
      status: 'satisfied',
    });
    expect(readSite(independentlyMeasured(true), remote).status).toBe('unresolved');

    const { passport_digest: _digest, ...body } = portable(passport);
    const captured = body.decisions.find(({ id }) => id === auditId)!.inputs as {
      receipt: { dispositions: { site_id: string }[] };
      receipt_digest: string;
    };
    captured.receipt.dispositions = captured.receipt.dispositions.filter(
      ({ site_id }) => site_id !== remote,
    );
    captured.receipt_digest = passportDigest(captured.receipt);
    expect(() =>
      parseEngineeringPassport(JSON.stringify({ ...body, passport_digest: passportDigest(body) })),
    ).toThrow(/does not reproduce/);
    const synthetic = portable(design);
    const decision = point(synthetic).decisions.find(({ id }) => id === auditId)!;
    (decision.inputs as { receipt: { dispositions: unknown[] } }).receipt.dispositions.pop();
    expect(() => parseDcDesign(JSON.stringify(synthetic))).toThrow(/does not reproduce/);
  }, 300_000);
});

describe('E6C4 completion retains split-phase and electronic fault obligations', () => {
  it('accounts for a required L2-to-PE class separately from a missing neutral on a line-to-line branch', () => {
    const input = completedAcReference('split');
    const design = designDcSystems(input);
    qualified(design);
    const passport = point(design);
    expect(
      receipt(passport).receipt.dispositions?.some(
        (row) =>
          row.disposition === 'isolated' &&
          row.reason === 'confirmed_open_contacts' &&
          row.open_contacts?.length,
      ),
    ).toBe(true);
    expect(disposition(passport, 'shore/l1_neutral/ac.outlet.line-to-line/input')).toMatchObject({
      disposition: 'inapplicable',
      reason: 'conductor_pair_outside_fitted_service',
      status: 'satisfied',
    });
    const missing = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      cases: basis.cases.filter(({ fault_class }) => fault_class !== 'l2_pe'),
    }));
    expect(ordinaryChecks(missing).every(({ status }) => status === 'satisfied')).toBe(true);
    expect(
      disposition(missing, 'shore/@required-bolted:l2_pe/ac.outlet.l2-native/input'),
    ).toMatchObject({
      fault_class: 'l2_pe',
      connection: 'connected',
      disposition: 'unresolved',
      status: 'unresolved',
    });
    expect(readSite(missing, 'shore/l1_l2/ac.outlet.line-to-line/input').status).toBe('satisfied');
    expect(receipt(missing).status).toBe('unresolved');
  }, 300_000);

  it('keeps independent upper electronic exposure when the lower current is zero', () => {
    const input = completedAcReference('inverter');
    const design = designDcSystems(input);
    qualified(design);
    const passport = point(design);
    const zero = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      sources: basis.sources.map((row) =>
        row.response.kind === 'current_limited_output'
          ? { ...row, response: { ...row.response, prospective_a: range(0, 105) } }
          : row,
      ),
    }));
    const examined = readSite(zero, 'inverter/l1_neutral/ac.outlet.ac-fan/input');
    expect(examined).toMatchObject({
      effective: { prospective_a: range(0, 105) },
      effective_envelope_status: 'unresolved',
    });
    expect(examined.exposures.some(({ exposure }) => exposure?.maximum_a2s === 72)).toBe(true);
    expect(receipt(zero).status).toBe('unresolved');
  }, 300_000);
});

describe('E6C4 completion checks effective synchronous-assist blocking', () => {
  const input = completedAcReference('assist');
  let design: Design;
  let passport: EngineeringPassport;
  const source = 'shore/l1_neutral/ac.shore/source';
  const downstream = 'shore/l1_neutral/ac.outlet.base/input/joint';
  beforeAll(() => {
    design = designDcSystems(input);
    passport = point(design);
  }, 300_000);

  it('blocks the exact 600–950 A effective duty even when the 600–800 A automatic range and interruption fit', () => {
    qualified(design);
    const normal = effectiveInputs(passport);
    expect(normal.status).toBe('satisfied');
    expect(
      normal.effective_input_faults.every(({ blocking_status }) => blocking_status === 'satisfied'),
    ).toBe(true);
    const protectedInput = 'shore/l1_neutral/ac.shore-protection/output';
    const wider = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      explicit_studies: [source, protectedInput].map((id) =>
        scopedStudy(readSite(passport, id), {
          ...fixtureAcFaultStudy(basis.assumption_id, range(120, 120)),
          prospective_a: range(650, 950),
        }),
      ),
    }));
    const exact = readSite(wider, source);
    expect(exact.automatic?.prospective_a).toEqual(range(600, 800));
    expect(exact.effective?.prospective_a).toEqual(range(600, 950));
    expect(readSite(wider, protectedInput).protections).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 'satisfied' })]),
    );
    expect(ordinaryChecks(wider).every(({ status }) => status === 'satisfied')).toBe(true);
    expect(effectiveInputs(wider)).toMatchObject({
      status: 'blocked',
      output_blocking_status: 'satisfied',
      effective_input_faults: expect.arrayContaining([
        expect.objectContaining({
          site_id: source,
          blocking_status: 'blocked',
          effective: expect.objectContaining({ prospective_a: range(600, 950) }),
        }),
      ]),
    });
  }, 300_000);

  it('uses a separately established updated joint study and input fallback under missing automatic response', () => {
    const withoutResponse = (basis: Basis): Basis => ({
      ...basis,
      cases: basis.cases.map((item) =>
        item.id === 'l1_neutral' ? { ...item, qualification: 'automatic_or_scoped_study' } : item,
      ),
      sources: basis.sources.filter(
        (row) => row.mode !== 'shore' || row.fault_class !== 'l1_neutral',
      ),
    });
    const stale = changeBasis(passport, input.catalog, withoutResponse);
    const original = receipt(passport).receipt;
    const missing = receipt(stale).receipt;
    expect(missing.joint_scope_digest).toBe(original.joint_scope_digest);
    expect(missing.joint_study_conditions?.source_response_digest).not.toBe(
      original.joint_study_conditions?.source_response_digest,
    );
    expect(readSite(stale, downstream).study).toBeNull();
    expect(effectiveInputs(stale).effective_input_faults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          site_id: source,
          effective: null,
          blocking_status: 'unresolved',
        }),
      ]),
    );
    const updated = changeBasis(passport, input.catalog, (basis) => ({
      ...withoutResponse(basis),
      explicit_studies: missing.sites
        .filter(
          (row) =>
            row.fault_class === 'l1_neutral' &&
            row.interruption_state === 'independent_static_feed' &&
            row.mode === 'shore',
        )
        .map((site) =>
          scopedStudy(site, {
            ...fixtureAcFaultStudy(basis.assumption_id, range(120, 120)),
            prospective_a: range(580, 780),
          }),
        ),
      // Independently established synthetic test of the revised source state.
      // A fresh fault envelope and let-through are supplied for this condition.
      assist_output_study: {
        ...basis.assist_output_study!,
        electrical_conditions: missing.joint_study_conditions!,
        study: {
          ...fixtureAcFaultStudy(basis.assumption_id, range(116, 124), 145),
          prospective_a: range(560, 890),
        },
      },
    }));
    expect(readSite(updated, source)).toMatchObject({ automatic: null, status: 'satisfied' });
    expect(readSite(updated, downstream).study?.prospective_a).toEqual(range(560, 890));
    expect(effectiveInputs(updated)).toMatchObject({
      status: 'satisfied',
      effective_input_faults: expect.arrayContaining([
        expect.objectContaining({
          site_id: source,
          blocking_status: 'satisfied',
          effective: expect.objectContaining({ prospective_a: range(580, 780) }),
        }),
      ]),
    });
  }, 300_000);

  it('retains an inactive energized branch, incomplete input upper duty, and separate shared withstand', () => {
    const ac = passport.input.architecture.power_topology.ac_system!;
    const inactive = ac.requirements.loads.find(
      ({ id }) => !ac.point.active_load_ids.includes(id),
    )!;
    expect(inactive).toBeDefined();
    const id = 'shore/l1_pe/ac.outlet.' + inactive.id + '/input/joint';
    expect(disposition(passport, id)).toMatchObject({
      connection: 'connected',
      disposition: 'qualified',
    });
    const broken = change(passport, input.catalog, (system) => ({
      ...system,
      leads: system.leads.map((lead) =>
        lead.id === 'ac.branch.' + inactive.id + '.output.protective_earth'
          ? { ...lead, to: { ...lead.to, point_id: 'unmapped-protective-return' } }
          : lead,
      ),
    }));
    expect(ordinaryChecks(broken).every(({ status }) => status === 'satisfied')).toBe(true);
    expect(disposition(broken, id)).toMatchObject({
      connection: 'connected',
      disposition: 'unresolved',
      reason: 'return_or_unique_loop_unestablished',
    });
    expect(receipt(broken).status).not.toBe('satisfied');
    const missingLine = change(passport, input.catalog, (system) => ({
      ...system,
      leads: system.leads.map((lead) =>
        lead.id === 'ac.branch.' + inactive.id + '.output.ac_line'
          ? { ...lead, to: { ...lead.to, point_id: 'unmapped-live-terminal' } }
          : lead,
      ),
    }));
    expect(ordinaryChecks(missingLine).every(({ status }) => status === 'satisfied')).toBe(true);
    const missingSite = disposition(missingLine, id);
    expect(missingSite).toMatchObject({
      connection: 'unestablished',
      disposition: 'unresolved',
      reason: 'supply_path_unestablished',
    });
    expect(receipt(missingLine).receipt.sites.some(({ site_id }) => site_id === id)).toBe(false);
    expect(receipt(missingLine).status).not.toBe('satisfied');

    const partial = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      sources: basis.sources.map((row) =>
        row.mode === 'shore' &&
        row.fault_class === 'l1_neutral' &&
        row.response.kind === 'series_voltage_source'
          ? {
              ...row,
              response: {
                kind: 'series_voltage_source',
                internal: { resistance_ohm: range(0.12, 0.16) },
              },
            }
          : row,
      ),
    }));
    expect(effectiveInputs(partial).effective_input_faults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          site_id: source,
          status: 'unresolved',
          blocking_status: 'blocked',
          effective: expect.objectContaining({ prospective_a: range(0, 1000) }),
        }),
      ]),
    );

    const weak = changeBasis(passport, input.catalog, (basis) => ({
      ...basis,
      passive_paths: basis.passive_paths.map((row) =>
        row.relationship_id === 'branch.1.ac_line' ? { ...row, withstand_a2s: 100 } : row,
      ),
    }));
    expect(readSite(weak, downstream).study).not.toBeNull();
    expect(
      readSite(weak, downstream).exposures.find(({ id }) => id === 'ac.panel/branch.1.ac_line'),
    ).toMatchObject({ status: 'unresolved', zone: 'shared', exposure: { maximum_a2s: 140 } });
    expect(effectiveInputs(weak).status).toBe('satisfied');
    expect(receipt(weak).status).toBe('unresolved');
  }, 300_000);
});
