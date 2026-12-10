import { describe, expect, it } from 'vitest';
import type { AcFaultStudy, AcFaultStudyConditions } from '../src/ac-fault-contracts.js';
import type { InstalledAcSystem } from '../src/ac-design-contracts.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type { EngineeringPassport } from '../src/engineering-passport-contracts.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import { fittedBasis } from './fixtures/e6c3-ac-products.js';
import {
  aboveContinuousNativeReference,
  assistTimedReference,
  automaticFallbackReference,
  coordinatedTimedReference,
  parallelStudyAt,
  qualifiedParallelReference,
} from './fixtures/e6d-completion-products.js';
import { fixtureAcFaultStudy, range } from './fixtures/e6c4-ac-fault-products.js';
import { revisedFixture } from './fixtures/parallel-conductor-products.js';

function evaluated(input: DcDesignInput) {
  const result = designDcSystems(input);
  const candidate = result.candidates[0]!;
  const issues = candidate.scenarios?.map((row) =>
    row.recommendation.options[0]?.passport.decisions
      .filter((item) => item.status !== 'satisfied')
      .map((item) => [item.id, item.status]),
  );
  return { candidate, issues };
}

const decision = (passport: EngineeringPassport, id: string) =>
  passport.decisions.find((row) => row.id === id);
const faultId = 'installed-ac:automatic-faults';
const fittedId = 'installed-ac:fitted-energy';

function replay(
  passport: EngineeringPassport,
  edit: (system: InstalledAcSystem) => InstalledAcSystem = (system) => system,
  recordEdit: (record: ComponentLibraryRecord) => ComponentLibraryRecord = (record) => record,
  editTopology: (
    topology: EngineeringPassport['input']['architecture']['power_topology'],
  ) => EngineeringPassport['input']['architecture']['power_topology'] = (topology) => topology,
) {
  const topology = passport.input.architecture.power_topology;
  const system = topology.ac_system!;
  // Fault mutations independently recalculate live evidence. The retained
  // receipt digest by itself would reject any input change.
  const prepared = system.automatic_faults
    ? { ...system, automatic_faults: { basis: system.automatic_faults.basis } }
    : system;
  return evaluateInstalledSystem(
    {
      ...passport.input,
      architecture: {
        ...passport.input.architecture,
        power_topology: editTopology({ ...topology, ac_system: edit(prepared) }),
      },
    },
    passport.component_bindings.map(({ record }) => recordEdit(record)),
  );
}

function editFaults(
  system: InstalledAcSystem,
  change: (
    basis: NonNullable<InstalledAcSystem['automatic_faults']>['basis'],
  ) => NonNullable<InstalledAcSystem['automatic_faults']>['basis'],
) {
  return { ...system, automatic_faults: { basis: change(system.automatic_faults!.basis) } };
}

function inputsOf(passport: EngineeringPassport, id: string) {
  return decision(passport, id)?.inputs as {
    receipt: {
      sites: readonly {
        site_id: string;
        scope_digest: string;
        instance_id: string;
        mode: string;
        status: string;
        automatic?: AcFaultStudy;
        study_conditions: AcFaultStudyConditions;
        parallel_contributions: readonly { instance_id: string; protection: { status: string } }[];
        exposures: readonly { id: string; zone: string; status: string }[];
      }[];
    };
  };
}

describe('E6D completion qualification', () => {
  it('qualifies the exact unequal pair with independent and joint fault envelopes', () => {
    const { candidate, issues } = evaluated(qualifiedParallelReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const row = candidate.scenarios![0]!;
    const passport = row.recommendation.options[0]!.passport;
    expect(row.demand.ac?.coordinated_inverters?.map((unit) => unit.ac_output_w)).toEqual([
      expect.closeTo(288.07, 2),
      expect.closeTo(192.04, 2),
    ]);
    const sites = inputsOf(passport, faultId).receipt.sites;
    expect(sites).toHaveLength(36);
    expect(
      sites.every(
        (site) =>
          site.status === 'satisfied' &&
          site.parallel_contributions.every(
            (contributor) => contributor.protection.status === 'satisfied',
          ),
      ),
    ).toBe(true);
    expect(sites.some((site) => site.exposures.some((part) => part.zone === 'shared'))).toBe(true);
    const missing = replay(passport, (system) =>
      editFaults(system, (basis) => ({ ...basis, parallel_output_studies: [] })),
    );
    expect(decision(missing, faultId)?.status).toBe('unresolved');
    const omittedUnit = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        parallel_output_studies: basis.parallel_output_studies!.map((study) => ({
          ...study,
          contributors: study.contributors.map(() => study.contributors[0]!),
        })),
      })),
    );
    expect(decision(omittedUnit, faultId)?.status).toBe('unresolved');
    const overlapOnly = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        parallel_output_studies: basis.parallel_output_studies!.map((entry) => {
          const { let_through: _missing, ...study } = entry.study;
          return { ...entry, study };
        }),
      })),
    );
    expect(decision(overlapOnly, faultId)?.status).toBe('unresolved');
    const stale = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        cables: basis.cables.map((cable) => ({
          ...cable,
          resistance_ohm_per_m: range(
            cable.resistance_ohm_per_m.min * 2,
            cable.resistance_ohm_per_m.max * 2,
          ),
        })),
      })),
    );
    expect(decision(stale, faultId)?.status).toBe('unresolved');
    const wrongSite = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        parallel_output_studies: basis.parallel_output_studies!.map((study, index) =>
          index === 0
            ? { ...study, scope_digest: basis.parallel_output_studies![1]!.scope_digest }
            : study,
        ),
      })),
    );
    expect(decision(wrongSite, faultId)?.status).toBe('unresolved');
    const limitedWithstand = replay(passport, (system) => ({
      ...system,
      leads: system.leads.map((lead) =>
        lead.id === 'ac.main-feeder.ac_line'
          ? {
              ...lead,
              leg: { ...lead.leg, thermal: { ...lead.leg.thermal!, withstand_a2s: 100 } },
            }
          : lead,
      ),
    }));
    const failed = inputsOf(limitedWithstand, faultId).receipt.sites;
    expect(
      failed.some(
        (site) =>
          site.exposures.some(
            (part) =>
              part.id === 'ac.main-feeder.ac_line' &&
              part.zone === 'shared' &&
              part.status === 'unresolved',
          ) && site.parallel_contributions.every((unit) => unit.protection.status === 'satisfied'),
      ),
    ).toBe(true);
    const noSourceCoverage = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        sources: basis.sources.map((row) => {
          if (row.source_instance_id !== 'ac.inverter.secondary') return row;
          const { upstream_protection: _missing, ...withoutProtection } = row;
          return withoutProtection;
        }),
      })),
    );
    expect(decision(noSourceCoverage, faultId)?.status).toBe('unresolved');
    const badShare = replay(passport, (system) => ({
      ...system,
      flow: {
        ...system.flow,
        coordinated_inverters: system.flow.coordinated_inverters!.map((unit) => ({
          ...unit,
          ac_output_a: 2,
        })),
      },
    }));
    expect(decision(badShare, 'installed-ac:dispatch')?.status).toBe('blocked');
    const noLink = replay(passport, (system) => {
      const point = {
        ...system.point,
        coordination: { ...system.point.coordination!, secondary: 'unavailable' as const },
      };
      return { ...system, point, points: [...system.points, point] };
    });
    expect(decision(noLink, 'installed-ac:coordination-authority')?.status).toBe('blocked');
  }, 240_000);

  it('operates above continuous output only with applicable native timed evidence', () => {
    const { candidate, issues } = evaluated(aboveContinuousNativeReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const events = candidate.scenarios!.filter((row) => row.demand.ac?.requested_w === 1020);
    expect(events).toHaveLength(2);
    expect(events.reduce((sum, row) => sum + row.demand.hours * 60, 0)).toBeCloseTo(120 / 3600);
    const passport = events[0]!.recommendation.options[0]!.passport;
    const editInverter = (
      record: ComponentLibraryRecord,
      variant: 'missing' | 'power' | 'duration',
    ) => {
      const profile = record.ac_equipment;
      if (!profile?.split_phase?.timed_inversion || !profile.inversion?.timed) return record;
      const { timed_inversion, ...phase } = profile.split_phase;
      return revisedFixture(record, {
        ac_equipment: {
          ...profile,
          split_phase: variant === 'missing' ? phase : { ...phase, timed_inversion },
          inversion: {
            ...profile.inversion,
            timed: {
              ...profile.inversion.timed,
              ...(variant === 'power' ? { real_w: 1000 } : {}),
              ...(variant === 'duration' ? { duration_s: 0.5 } : {}),
            },
          },
        },
      });
    };
    for (const variant of ['missing', 'power', 'duration'] as const) {
      const proof = replay(passport, undefined, (record) => editInverter(record, variant));
      expect(decision(proof, fittedId)?.status).not.toBe('satisfied');
    }
  }, 240_000);

  it('uses both timed coordinated DC routes and withholds a short shared recovery', () => {
    const { candidate, issues } = evaluated(coordinatedTimedReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const events = candidate.scenarios!.filter((row) => row.demand.ac?.requested_w === 1020);
    expect(events).toHaveLength(2);
    for (const row of events) {
      const proof = row.recommendation.options[0]!.passport;
      expect(row.demand.ac?.coordinated_inverters).toHaveLength(2);
      expect(
        decision(proof, 'installed-ac:startup-dc.receiving-voltage.ac.inverter.secondary')?.status,
      ).toBe('satisfied');
    }
    const invalid = evaluated(coordinatedTimedReference(40));
    expect(invalid.candidate.status).not.toBe('satisfied');
    const ordinary = candidate.scenarios![0]!;
    const passport = ordinary.recommendation.options[0]!.passport;
    const secondary = ordinary.demand.ac!.coordinated_inverters![1]!;
    const favorableNominal = secondary.dc_input_w / 24;
    const actual = ordinary
      .fitted_operation!.domains.flatMap((domain) => domain.terminals ?? [])
      .find((terminal) => terminal.id === 'ac.inverter.secondary.dc');
    expect(actual?.current_a).toBeGreaterThan(favorableNominal);
    const next = replay(passport, undefined, (record) => {
      const profile = record.ac_equipment;
      return record.id === 'fixture.aster.e6d-secondary-inverter' && profile?.inversion
        ? revisedFixture(record, {
            ac_equipment: {
              ...profile,
              inversion: {
                ...profile.inversion,
                maximum_dc_a: (actual!.current_a + favorableNominal) / 2,
              },
            },
          })
        : record;
    });
    const boundary = next.decisions.find(
      (row) =>
        row.id.startsWith('fitted-dc-operating:') &&
        JSON.stringify(row.inputs).includes('actual fitted inverter DC terminal duty'),
    );
    expect(boundary?.status).toBe('blocked');
    const withOverlap = replay(events[0]!.recommendation.options[0]!.passport, (system) => {
      const fitted = system.fitted_operating!;
      return {
        ...system,
        fitted_operating: {
          ...fitted,
          basis: {
            ...fitted.basis,
            scheduled_ac_events: [
              ...fitted.basis.scheduled_ac_events!,
              {
                load_id: 'l2-native',
                at_h: fitted.scheduled_event!.start_h + 0.5 / 3600,
              },
            ],
          },
        },
      };
    });
    expect(decision(withOverlap, fittedId)?.status).toBe('blocked');
    const missingRecovery = replay(events[0]!.recommendation.options[0]!.passport, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        loads: system.requirements.loads.map((load) => {
          if (load.startup?.kind !== 'event') return load;
          const { minimum_repeat_interval_s: _missing, ...startup } = load.startup;
          return { ...load, startup };
        }),
      },
    }));
    expect(decision(missingRecovery, fittedId)?.status).not.toBe('satisfied');
    expect(
      ordinary.fitted_ac?.sections?.some(
        (section) =>
          section.id.startsWith('ac.inverter.secondary') &&
          section.conductor === 'ac_neutral' &&
          section.rms_current_upper_a > 0,
      ),
    ).toBe(true);
    const noCommonTrip = replay(passport, undefined, (record) => {
      const profile = record.ac_equipment;
      if (!profile?.split_phase?.common_trip) return record;
      const { common_trip: _publication, ...split } = profile.split_phase;
      return revisedFixture(record, { ac_equipment: { ...profile, split_phase: split } });
    });
    expect(decision(noCommonTrip, faultId)?.status).not.toBe('satisfied');
    const base = coordinatedTimedReference();
    const first = base.operating_cases[0]!;
    const crossesSource = evaluated({
      ...base,
      operating_cases: [
        {
          ...first,
          changes: [{ offset_h: 0.05 + 0.5 / 3600, ac: { ...first.ac!, source: 'off' } }],
        },
      ],
    });
    expect(crossesSource.candidate.status).not.toBe('satisfied');
  }, 300_000);

  it('qualifies timed assist and rejects the widened effective input fault envelope', () => {
    const { candidate, issues } = evaluated(assistTimedReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const rows = candidate.scenarios!;
    expect(rows[0]!.demand.ac?.charger_input_w).toBeGreaterThan(0);
    expect(rows[1]!.demand.ac?.charger_input_w).toBe(0);
    expect(rows.slice(2).some((row) => (row.demand.ac?.charger_input_w ?? 0) > 0)).toBe(true);
    const events = rows.filter(
      (row) =>
        row.fitted_ac &&
        'incremental_event_w' in row.fitted_ac &&
        row.fitted_ac.incremental_event_w === 60,
    );
    expect(events).toHaveLength(2);
    const proof = events[0]!.recommendation.options[0]!.passport;
    expect(events[0]!.demand.ac?.power_assist?.split_lines?.[0]?.supplemental_a).toBeGreaterThan(
      5.03,
    );
    const sourceSite = inputsOf(proof, faultId).receipt.sites.find(
      (site) =>
        site.mode === 'shore' &&
        site.instance_id === 'ac.shore' &&
        site.site_id.includes('l1_neutral'),
    );
    expect(sourceSite?.automatic).toBeTruthy();
    const changed = replay(proof, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        explicit_studies: [
          ...(basis.explicit_studies ?? []),
          {
            site_id: sourceSite!.site_id,
            scope_digest: sourceSite!.scope_digest,
            electrical_conditions: sourceSite!.study_conditions,
            study: {
              ...fixtureAcFaultStudy(basis.assumption_id, sourceSite!.automatic!.working_voltage_v),
              prospective_a: { min: sourceSite!.automatic!.prospective_a.min, max: 1050 },
            },
          },
        ],
      })),
    );
    const isolation = decision(changed, 'installed-ac:assist-input-fault-isolation');
    expect(isolation?.status).toBe('blocked');
    expect(JSON.stringify(isolation?.inputs)).toContain('"max":1050');
    const lowAggregate = replay(proof, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        sources: {
          ...system.requirements.sources,
          shore: { ...system.requirements.sources.shore!, real_w: 2500 },
        },
      },
    }));
    expect(decision(lowAggregate, fittedId)?.status).toBe('blocked');
    // The nine-window fitted mission and source-removal projections took
    // 324 seconds with concurrent local historical replay.
  }, 420_000);

  it('accounts for the automatic break-before-make interruption and rechecks authority and capacity', () => {
    const { candidate, issues } = evaluated(automaticFallbackReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const rows = candidate.scenarios!;
    const outage = rows.find((row) => row.demand.ac?.automatic_interruption);
    expect(outage?.demand.ac?.automatic_interruption?.requested_wh).toBeCloseTo(
      (480 * 18) / 3_600_000,
      10,
    );
    expect(outage?.demand.ac?.delivered_w).toBe(0);
    const continued = rows.find(
      (row) => row.demand.ac?.inverter_input_w && row.demand.ac.delivered_w === 480,
    )!;
    const passport = continued.recommendation.options[0]!.passport;
    const transition = 'installed-ac:transition.automatic-shore-loss';
    expect(decision(passport, transition)?.status).toBe('satisfied');
    const tightened = replay(passport, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        loads: system.requirements.loads.map((load) => ({
          ...load,
          maximum_interruption_ms: 17,
        })),
      },
    }));
    expect(decision(tightened, transition)?.status).toBe('blocked');
    const noPublication = replay(passport, undefined, (record) => {
      const profile = record.ac_equipment;
      return profile?.transition_service
        ? revisedFixture(record, {
            ac_equipment: {
              ...profile,
              transition_service: profile.transition_service.filter(
                (row) => row.activation === 'scheduled',
              ),
            },
          })
        : record;
    });
    expect(decision(noPublication, transition)?.status).not.toBe('satisfied');
    const unavailable = replay(passport, undefined, undefined, (topology) => ({
      ...topology,
      dc_dispatch: { ...topology.dc_dispatch!, discharge_enabled: false },
    }));
    expect(decision(unavailable, transition)?.status).toBe('blocked');
  }, 240_000);
});

it('qualifies shared and contributor AC contact duties on the generated coordinated output', () => {
  const base = qualifiedParallelReference();
  const existing = base.catalog.find(
    (record) =>
      record.ac_equipment?.role === 'protection' && record.circuit_protection?.kind === 'breaker',
  )!;
  const spec = existing.circuit_protection!;
  if (spec.kind !== 'breaker') throw Error('Expected the fictional coordinated breaker.');
  const qualify = (id: string, first: number, last: number) =>
    revisedFixture(existing, {
      id,
      model: id,
      circuit_protection: {
        ...spec,
        applications: spec.applications.map((app) => {
          const endpoint = (time_s: number) => ({
            interpolation: 'linear' as const,
            points: [40, 990].map((current_a) => ({ current_a, time_s })),
          });
          return {
            ...app,
            time_current: {
              version: 'protective-device-time-current.v2',
              source_ref_ids: app.source_ref_ids,
              locator: 'Independent fictional AC timing tests for ' + id,
              thermal_state: 'throughout_application',
              conditions: app.interruption,
              earliest_operation: [endpoint(first)],
              latest_total_clearing: [endpoint(last)],
            },
          };
        }),
      },
    });
  const upstream = qualify(existing.id, 0.014, 0.021);
  const branch = qualify('fixture.e8-parallel-branch-breaker', 0.005, 0.009);
  const ac = base.ac!;
  const plan: DcDesignInput = {
    ...base,
    id: 'fictional-ac-coordinated-contact-duty',
    catalog: [...base.catalog.map((row) => (row.id === upstream.id ? upstream : row)), branch],
    ac: {
      ...ac,
      fixed_protection: Object.fromEntries(
        ac.loads.map(({ id }) => ['ac.branch-protection.' + id, branch.id]),
      ),
      protection_selectivity: {
        version: 'ac-protection-selectivity.v3',
        // Continuity on the load branches is a preference here. The source
        // terminal paths can feed through peer output breakers in either order.
        kind: 'advisory',
        assumption_id: base.installation.assumption_id,
      },
    },
    automatic_ac_fault_basis: {
      ...base.automatic_ac_fault_basis!,
      parallel_output_studies: [],
      passive_paths: [
        ...base.automatic_ac_fault_basis!.passive_paths,
        ...base
          .automatic_ac_fault_basis!.passive_paths.filter(
            ({ component_id }) => component_id === existing.id,
          )
          .map((row) => ({ ...row, component_id: branch.id })),
      ],
    },
  };
  // Only the locator commitment is derived from the fit. The independent
  // synthetic study supplies both the aggregate and contributor envelopes.
  const provisional = designDcSystems({
    ...plan,
    fitted_operation: fittedBasis(plan),
  }).candidates[0]!;
  const held = provisional.scenarios![0]!.recommendation.options[0]!.passport;
  const sites = inputsOf(held, faultId).receipt.sites;
  const input: DcDesignInput = {
    ...plan,
    fitted_operation: fittedBasis(plan),
    automatic_ac_fault_basis: {
      ...plan.automatic_ac_fault_basis!,
      parallel_output_studies: sites.map((site) =>
        parallelStudyAt(base.installation.assumption_id, {
          site_id: site.site_id,
          scope_digest: site.scope_digest,
          electrical_conditions: site.study_conditions,
        }),
      ),
    },
  };
  const generated = designDcSystems(input);
  const candidate = generated.candidates[0]!;
  const proof = candidate.scenarios![0]!.recommendation.options[0]!.passport;
  const selectivity = decision(proof, 'installed-ac:protection-selectivity');
  expect(
    candidate.status,
    JSON.stringify(
      proof.decisions
        .filter(({ status }) => status !== 'satisfied')
        .map(({ id, status }) => [id, status]),
    ),
  ).toBe('satisfied');
  expect(selectivity).toMatchObject({
    status: 'satisfied',
    inputs: {
      sites: expect.arrayContaining([
        expect.objectContaining({
          coordination: expect.objectContaining({
            scope: 'exact_parallel_output_studies',
            comparisons: expect.arrayContaining([
              expect.objectContaining({
                status: 'satisfied',
                upstream_duty: expect.objectContaining({ prospective_a: range(150, 625) }),
                downstream_duty: expect.objectContaining({ prospective_a: range(300, 900) }),
              }),
            ]),
          }),
        }),
      ]),
    },
  });
  expect(parseDcDesign(JSON.stringify(generated)).result_digest).toBe(generated.result_digest);
  captureEngineeringProof('e8-v25-ac-parallel-selectivity', generated);
  const lost = replay(proof, (system) =>
    editFaults(system, (fitted) => ({
      ...fitted,
      parallel_output_studies: fitted.parallel_output_studies!.map((study) => ({
        ...study,
        contributors: study.contributors.map(() => study.contributors[0]!),
      })),
    })),
  );
  expect(decision(lost, faultId)?.status).toBe('unresolved');
  expect(decision(lost, 'installed-ac:protection-selectivity')?.inputs).toMatchObject({
    status: 'unresolved',
  });
}, 300_000);
