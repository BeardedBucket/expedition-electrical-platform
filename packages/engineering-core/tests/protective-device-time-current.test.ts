import { beforeAll, describe, expect, it } from 'vitest';
import {
  designHistoricalDcSystems as designDcSystems,
  evaluateHistoricalInstalledSystem as evaluateInstalledSystem,
} from './fixtures/historical-operating-evaluation.js';
import { parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { currentAcReference } from './fixtures/ac-design-products.js';
import { parseEngineeringPassport, passportDigest } from '../src/engineering-passport.js';
import type { PublishedTimeCurrent } from '../src/installed-circuit.js';
import type { evaluateInstalledAcFaults } from '../src/installed-ac-faults.js';
import {
  compareTimeCurrentSelectivity,
  validTimeCurrentSections,
  type TimeCurrentSection,
} from '../src/protective-device-time-current.js';
import { fittedBasis } from './fixtures/e6c3-ac-products.js';
import { assignedChargerReference } from './fixtures/e6d-ac-products.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import { acDynamics, completedAcReference, range } from './fixtures/e6c4-ac-fault-products.js';
import { revisedFixture } from './fixtures/parallel-conductor-products.js';

const section = (
  points: readonly (readonly [number, number])[],
  interpolation: TimeCurrentSection['interpolation'] = 'linear',
): TimeCurrentSection => ({
  interpolation,
  points: points.map(([current_a, time_s]) => ({ current_a, time_s })),
});

describe('bounded time-current interpretation', () => {
  const fault = range(300, 600);
  const earliest = [
    section([
      [300, 0.08],
      [600, 0.08],
    ]),
  ];

  it('qualifies strict separation over the entire requested fault interval', () => {
    const latest = [
      section([
        [300, 0.04],
        [600, 0.04],
      ]),
    ];
    expect(compareTimeCurrentSelectivity(fault, latest, earliest)).toEqual({
      prospective_a: fault,
      status: 'full',
      intervals: [{ current_a: fault, relation: 'separated' }],
    });
    expect(compareTimeCurrentSelectivity(fault, earliest, earliest).status).toBe('overlapping');
  });

  it('reports an interior witness and only credits completely bounded subintervals', () => {
    const interior = [
      section([
        [300, 0.04],
        [450, 0.09],
        [525, 0.04],
        [600, 0.04],
      ]),
    ];
    const result = compareTimeCurrentSelectivity(fault, interior, earliest);
    expect(result.status).toBe('partial');
    expect(result.intervals.map(({ relation }) => relation)).toEqual([
      'overlap_witness',
      'overlap_witness',
      'separated',
    ]);
    const gap = [
      section([
        [300, 0.04],
        [390, 0.04],
      ]),
      section([
        [405, 0.04],
        [550, 0.04],
      ]),
    ];
    expect(compareTimeCurrentSelectivity(fault, gap, earliest)).toMatchObject({
      status: 'partial',
      intervals: expect.arrayContaining([
        { current_a: range(390, 405), relation: 'uncovered' },
        { current_a: range(550, 600), relation: 'uncovered' },
      ]),
    });
    const knots = [
      section(
        [
          [300, 0.04],
          [600, 0.04],
        ],
        'knots_only',
      ),
    ];
    expect(compareTimeCurrentSelectivity(fault, knots, earliest).status).toBe('unresolved');
  });

  it('uses explicit interpolation and keeps unsupported mixed-axis ordering unresolved', () => {
    const logarithmic = [
      section(
        [
          [100, 0.1],
          [10000, 0.001],
        ],
        'log_log',
      ),
    ];
    const limit = [section([[1000, 0.015]], 'knots_only')];
    expect(compareTimeCurrentSelectivity(range(1000, 1000), logarithmic, limit).status).toBe(
      'full',
    );
    const d = [
      section(
        [
          [300, 0.9],
          [600, 0.03],
        ],
        'log_time',
      ),
    ];
    const u = [
      section(
        [
          [300, 1],
          [600, 0.04],
        ],
        'linear',
      ),
    ];
    expect(compareTimeCurrentSelectivity(fault, d, u).intervals[0]?.relation).toBe(
      'unproven_separation',
    );
    expect(
      validTimeCurrentSections([
        section([
          [600, 0.05],
          [300, 0.04],
        ]),
      ]),
    ).toBe(false);
    expect(compareTimeCurrentSelectivity(range(0, 600), undefined, earliest).status).toBe(
      'unresolved',
    );
  });
});

type Receipt = ReturnType<typeof evaluateInstalledAcFaults>['receipt'];
const decisionId = 'installed-ac:automatic-faults';
const remoteId = 'shore/l1_neutral/ac.outlet.ac-fan/input';
const base = completedAcReference('shore');
const curveCatalog = (
  thermal_state: PublishedTimeCurrent['thermal_state'],
  input = base,
  version: PublishedTimeCurrent['version'] = 'protective-device-time-current.v1',
) =>
  input.catalog.map((record) => {
    const spec = record.circuit_protection;
    if (spec?.kind !== 'breaker' || record.ac_equipment?.role !== 'protection') return record;
    return revisedFixture(record, {
      circuit_protection: {
        ...spec,
        applications: spec.applications.map((application) => ({
          ...application,
          time_current: {
            version,
            source_ref_ids: application.source_ref_ids,
            locator: 'Synthetic test sheet, bounded protective operation',
            thermal_state,
            conditions: {
              prospective_a: range(40, 990),
              voltage_v: range(100, 260),
              ac_power_factor: range(0.45, 1),
              ac_fault_dynamics: acDynamics,
            },
            earliest_operation: [
              section([
                [200, 0.01],
                [990, 0.01],
              ]),
            ],
            latest_total_clearing: [
              section([
                [200, 0.025],
                [990, 0.025],
              ]),
            ],
          },
        })),
      },
    });
  });

describe('time-current proof from the installed AC fault path', () => {
  const currentVersion = 'protective-device-time-current.v2';
  const catalog = curveCatalog('throughout_application', base, currentVersion);
  let generated: ReturnType<typeof designDcSystems>;
  beforeAll(() => {
    generated = designDcSystems({ ...base, catalog });
    captureEngineeringProof('e8-v24-curve-only', generated);
  }, 300_000);

  const read = (passport: ReturnType<typeof evaluateInstalledSystem>) => {
    const inputs = passport.decisions.find(({ id }) => id === decisionId)?.inputs as {
      receipt: Receipt;
    };
    return inputs.receipt.sites.find(({ site_id }) => site_id === remoteId)!;
  };
  const passport = () =>
    generated.candidates[0]!.scenarios![0]!.recommendation.options[0]!.passport;

  it('retains adequate basic interruption and withstand when serial separation fails', () => {
    const site = read(passport());
    expect(generated.schema_version).toBe('dc-system-design-result.v24');
    expect(passport().evaluator_revision).toBe('installed-system-proof/1.28.0');
    expect(
      passport().input.architecture.power_topology.ac_system?.requirements.protection_selectivity,
    ).toBeUndefined();
    expect(parseEngineeringPassport(JSON.stringify(passport())).passport_digest).toBe(
      passport().passport_digest,
    );
    expect(site.status).toBe('satisfied');
    const comparison = site.time_current_coordination?.comparisons[0];
    expect(comparison).toMatchObject({
      downstream_contact_id: 'ac.branch-protection.ac-fan/through.ac_line',
      upstream_contact_id: 'ac.shore-protection/through.ac_line',
      result: { prospective_a: site.effective!.prospective_a, status: 'overlapping' },
    });
    const installed = evaluateInstalledSystem(passport().input, catalog);
    expect(read(installed).time_current_coordination).toEqual(site.time_current_coordination);
  });

  it('withholds the verdict on changed thermal authority and rejects forged portable output', () => {
    const changed = evaluateInstalledSystem(
      passport().input,
      curveCatalog('cold_start_only', base, currentVersion),
    );
    expect(read(changed).time_current_coordination?.comparisons[0]?.result?.status).toBe(
      'unresolved',
    );
    const portable = JSON.stringify(generated);
    expect(parseDcDesign(portable).result_digest).toBe(generated.result_digest);
    const { result_digest, ...body } = JSON.parse(portable) as typeof generated;
    expect(result_digest).toBe(generated.result_digest);
    const receipt = read(body.candidates[0]!.scenarios![0]!.recommendation.options[0]!.passport);
    const comparison = receipt.time_current_coordination!.comparisons[0]!;
    comparison.result!.status = 'full';
    expect(() =>
      parseDcDesign(JSON.stringify({ ...body, result_digest: passportDigest(body) })),
    ).toThrow('does not reproduce');
  }, 300_000);
});

it('reports the two fitted split-phase line paths and neutral or PE returns independently', () => {
  const input = assignedChargerReference('l1_l2');
  const catalog = curveCatalog('throughout_application', input);
  const generated = designDcSystems({
    ...input,
    catalog,
    ac: {
      ...input.ac!,
      protection_selectivity: {
        version: 'ac-protection-selectivity.v1',
        assumption_id: input.installation.assumption_id,
        kind: 'advisory',
      },
    },
  });
  const candidate = generated.candidates[0]!;
  expect(candidate.status).toBe('satisfied');
  const passport = candidate.scenarios[0]!.recommendation.options[0]!.passport;
  const { receipt } = passport.decisions.find(({ id }) => id === decisionId)!.inputs as {
    receipt: Receipt;
  };
  for (const [line, load] of [
    ['l1', 'l1-native'],
    ['l2', 'l2-native'],
  ]) {
    const neutral = receipt.sites.find(
      ({ site_id }) => site_id === 'shore/' + line + '_neutral/ac.outlet.' + load + '/input',
    );
    const pe = receipt.sites.find(
      ({ site_id }) => site_id === 'shore/' + line + '_pe/ac.outlet.' + load + '/input',
    );
    expect(neutral?.returning?.some(({ id }) => id.endsWith('.ac_neutral'))).toBe(true);
    expect(pe?.returning?.some(({ id }) => id.endsWith('.protective_earth'))).toBe(true);
    expect(neutral?.time_current_coordination?.comparisons[0]?.result?.status).toBe('overlapping');
    expect(pe?.status).toBe('satisfied');
  }
  captureEngineeringProof('e8-ac-split-phase-advisory-selectivity', generated);

  const topology = passport.input.architecture.power_topology;
  const ac = topology.ac_system!;
  const coupled = evaluateInstalledSystem(
    {
      ...passport.input,
      architecture: {
        ...passport.input.architecture,
        power_topology: {
          ...topology,
          ac_system: {
            ...ac,
            requirements: {
              ...ac.requirements,
              protection_selectivity: {
                ...ac.requirements.protection_selectivity!,
                version: 'ac-protection-selectivity.v2',
              },
            },
          },
        },
      },
    },
    catalog,
  );
  const coupledReceipt = coupled.decisions.find(({ id }) => id === decisionId)!.inputs as {
    receipt: Receipt;
  };
  expect(coupledReceipt.receipt.version).toBe('automatic-ac-fault-receipt.v3');
  const charger = coupledReceipt.receipt.sites.find(
    ({ site_id }) => site_id === 'shore/l1_l2/ac.charger/input',
  )!;
  const coordination = charger.time_current_coordination!;
  expect(coordination).toMatchObject({
    scope: 'single_feed_common_trip_series_loop',
    status: 'blocked',
  });
  expect(
    coordination.comparisons.map(({ downstream_contact_id, upstream_contact_id }) => [
      downstream_contact_id,
      upstream_contact_id,
    ]),
  ).toEqual(
    ['ac_line', 'ac_line_2'].flatMap((downstream) =>
      ['ac_line', 'ac_line_2'].map((upstream) => [
        'ac.charger-protection/through.' + downstream,
        'ac.shore-protection/through.' + upstream,
      ]),
    ),
  );
  expect(charger.status).toBe('satisfied');
}, 300_000);

describe('project selectivity through fitted equipment and independent replay', () => {
  const template = base.catalog.find((record) => record.ac_equipment?.role === 'protection')!;
  const record = curveCatalog('throughout_application').find(({ id }) => id === template.id)!;
  const spec = record.circuit_protection!;
  if (spec.kind !== 'breaker') throw new Error('Expected the fictional AC protector.');
  const protector = (position: 'source' | 'branch', earliest: number, latest: number) =>
    revisedFixture(record, {
      id: template.id + '.' + position,
      model: 'E8 fictional ' + position + ' protector',
      circuit_protection: {
        ...spec,
        applications: spec.applications.map((application) => ({
          ...application,
          time_current: {
            ...application.time_current!,
            locator: 'Synthetic test sheet for the ' + position + ' protector',
            earliest_operation: [
              section([
                [100, earliest],
                [990, earliest],
              ]),
            ],
            latest_total_clearing: [
              section([
                [100, latest],
                [990, latest],
              ]),
            ],
          },
        })),
      },
    });
  const source = protector('source', 0.018, 0.025);
  const branch = protector('branch', 0.006, 0.01);
  const alternatives = [source, branch];
  const fixed_protection = {
    'ac.shore-protection': source.id,
    'ac.branch-protection.ac-fan': branch.id,
  };
  const basis = base.automatic_ac_fault_basis!;
  const ac = base.ac!;
  const requirement = {
    version: 'ac-protection-selectivity.v1',
    assumption_id: 'synthetic-selectivity-boundary',
    kind: 'required',
  } as const;
  const proposed = {
    ...base,
    id: 'fictional-independent-source-and-branch-protection',
    assumptions: [
      ...base.assumptions,
      {
        id: requirement.assumption_id,
        origin: 'project' as const,
        statement:
          'Required continuity for the fictional shore-source service, through declared fault states.',
      },
    ],
    catalog: [...base.catalog.filter(({ id }) => id !== template.id), ...alternatives],
    ac: { ...ac, fixed_protection, protection_selectivity: requirement },
    automatic_ac_fault_basis: {
      ...basis,
      passive_paths: [
        ...basis.passive_paths.filter(({ component_id }) => component_id !== template.id),
        ...alternatives.flatMap(({ id }) =>
          basis.passive_paths
            .filter(({ component_id }) => component_id === template.id)
            .map((path) => ({ ...path, component_id: id })),
        ),
      ],
    },
  };
  let passport: ReturnType<typeof evaluateInstalledSystem>;
  beforeAll(() => {
    const generated = designDcSystems({ ...proposed, fitted_operation: fittedBasis(proposed) });
    captureEngineeringProof('e8-ac-required-selectivity', generated);
    const candidate = generated.candidates[0]!;
    passport = candidate.scenarios![0]!.recommendation.options[0]!.passport;
    const holds = passport.decisions
      .filter(({ status }) => status !== 'satisfied')
      .map(({ id, status, inputs }) => ({
        id,
        status,
        ...(id === 'installed-ac:protection-selectivity'
          ? {
              result: (
                inputs as {
                  status: string;
                  sites: { site_id: string; coordination: { status: string; scope: string } }[];
                }
              ).sites
                .filter((site) => site.coordination.status !== 'satisfied')
                .map(({ site_id, coordination }) => [
                  site_id,
                  coordination.status,
                  coordination.scope,
                ]),
            }
          : {}),
      }));
    expect(candidate.status, JSON.stringify({ issue: candidate.issue, holds })).toBe('satisfied');
  }, 300_000);

  const selectivity = (value: ReturnType<typeof evaluateInstalledSystem>) =>
    value.decisions.find(({ id }) => id === 'installed-ac:protection-selectivity');

  it('qualifies required selectivity for independently fixed source and branch devices', () => {
    expect(selectivity(passport)?.status).toBe('satisfied');
    expect(selectivity(passport)?.inputs).toMatchObject({
      sites: expect.arrayContaining([
        expect.objectContaining({
          site_id: remoteId,
          coordination: expect.objectContaining({ status: 'satisfied' }),
        }),
      ]),
    });
    const topology = passport.input.architecture.power_topology;
    expect(topology.ac_system?.equipment).toEqual(
      expect.arrayContaining(
        Object.entries(fixed_protection).map(([instance_id, component_id]) => ({
          instance_id,
          component_id,
        })),
      ),
    );
  });

  it('generates a portable v24 required-selectivity fit using the independent obligations', () => {
    const current = {
      ...proposed,
      ac: {
        ...proposed.ac,
        protection_selectivity: {
          ...requirement,
          version: 'ac-protection-selectivity.v2' as const,
        },
      },
    };
    const generated = designDcSystems({ ...current, fitted_operation: fittedBasis(current) });
    expect(generated.schema_version).toBe('dc-system-design-result.v24');
    expect(generated.candidates[0]!.status).toBe('satisfied');
    captureEngineeringProof('e8-v24-ac-required-selectivity', generated);
  }, 300_000);

  it('qualifies required AC branch selectivity under separate shore and generator operating modes', () => {
    const generator = proposed.catalog.find((row) => row.ac_equipment?.role === 'generator')!;
    const external = currentAcReference().ac!.sources.generator!;
    const shore = proposed.operating_cases[0]!;
    const modes = ['shore', 'generator'] as const;
    const input: DcDesignInput = {
      ...proposed,
      id: 'fictional-e8-ac-alternate-source-coordination',
      schema_version: 'dc-system-design.v21',
      mission: { horizon_h: 1 },
      ac: {
        ...proposed.ac,
        fixed_protection: { ...fixed_protection, 'ac.generator-protection': source.id },
        sources: { ...proposed.ac.sources, generator: external },
        protection_selectivity: { ...requirement, version: 'ac-protection-selectivity.v3' },
      },
      operating_cases: modes.map((mode) => ({
        ...shore,
        id: 'mode-' + mode,
        hours: 0.5,
        ac: {
          ...shore.ac!,
          source: mode,
          available_sources: ['shore', 'generator'],
        },
      })),
      automatic_ac_fault_basis: {
        ...proposed.automatic_ac_fault_basis,
        sources: [
          ...proposed.automatic_ac_fault_basis.sources,
          ...proposed.automatic_ac_fault_basis.sources.map((response) => ({
            ...response,
            component_id: generator.id,
            mode: 'generator' as const,
            source_instance_id: 'ac.generator',
            voltage_v: external.voltage_v,
            response: {
              kind: 'series_voltage_source' as const,
              internal: { resistance_ohm: range(0.16, 0.2), reactance_ohm: range(0.1, 0.14) },
            },
          })),
        ],
      },
    };
    const result = designDcSystems({ ...input, fitted_operation: fittedBasis(input) });
    const candidate = result.candidates[0]!;
    const checks = candidate.scenarios?.map((row) => ({
      source: row.demand.ac?.source,
      decisions: row.recommendation.options[0]?.passport.decisions
        .filter(({ status }) => status !== 'satisfied')
        .map(({ id, status }) => [id, status]),
    }));
    expect(candidate.status, JSON.stringify(checks)).toBe('satisfied');
    const proofs = candidate.scenarios!.map(
      ({ recommendation }) => recommendation.options[0]!.passport,
    );
    expect(
      proofs.map((proof) => proof.input.architecture.power_topology.ac_system?.point.source),
    ).toEqual(modes);
    expect(
      new Set(
        candidate.scenarios!.map(
          ({ physical_configuration_digest }) => physical_configuration_digest,
        ),
      ).size,
    ).toBe(1);
    for (const [index, proof] of proofs.entries()) {
      const mode = modes[index]!;
      expect(
        proof.decisions.find(({ id }) => id === 'installed-ac:protection-selectivity'),
      ).toMatchObject({
        status: 'satisfied',
        inputs: {
          obligations: expect.arrayContaining([
            expect.objectContaining({
              mode,
              disposition: 'series_comparison',
              status: 'satisfied',
            }),
          ]),
        },
      });
    }
    captureEngineeringProof('e8-v25-ac-multiple-source-modes', result);
  }, 90_000);

  it('executes the adopted sizing scope at the fitted AC branch and shore feeder', () => {
    const standards: NonNullable<DcDesignInput['standards_plan']> = {
      version: 'electrical-standards-plan.v2',
      registry_version: 'e8-fictional-fixture.v1',
      installation: {
        country: 'ZZ',
        date: '2026-04-01',
        class: 'rv',
        assessment: 'new',
        authority: 'e8-fixture-authority',
      },
      circuits: [
        { id: 'ac-shore-rule', scope: 'shore', domain: 'ac', nominal_voltage_v: 120, phases: 1 },
        { id: 'ac-branch-rule', scope: 'branch', domain: 'ac', nominal_voltage_v: 120, phases: 1 },
      ].map((scope) => ({
        ...scope,
        premises: [
          {
            id: 'fixture-enclosed-takeoff',
            value: false,
            assumption_id: proposed.installation.assumption_id,
          },
        ],
      })) as NonNullable<DcDesignInput['standards_plan']>['circuits'],
      selections: [{ profile_id: 'fixture-installation-current', use: 'binding' }],
      preferences: [{ circuit_id: 'ac-branch-rule', fraction: 0.85, basis: 'selected_ocpd' }],
    };
    const current: DcDesignInput = {
      ...proposed,
      standards_plan: standards,
      ac: {
        ...proposed.ac,
        standards_circuits: [
          {
            circuit_id: 'ac-shore-rule',
            scope: 'shore',
            protection_instance_id: 'ac.shore-protection',
          },
          {
            circuit_id: 'ac-branch-rule',
            scope: 'branch',
            protection_instance_id: 'ac.branch-protection.ac-fan',
          },
        ],
      },
    };
    const result = designDcSystems({ ...current, fitted_operation: fittedBasis(current) });
    const candidate = result.candidates[0]!;
    const proof = candidate.scenarios![0]!.recommendation.options[0]!.passport;
    const scopes = proof.decisions.filter(({ id }) => id.startsWith('installed-ac:standards:'));
    expect(candidate.status, JSON.stringify(scopes)).toBe('satisfied');
    expect(scopes.map(({ status }) => status)).toEqual(['satisfied', 'satisfied']);
    for (const scope of scopes)
      expect(scope.output).toMatchObject({
        protector_placement: { status: 'satisfied' },
        rule_dispositions: expect.arrayContaining([
          expect.objectContaining({
            id: 'fixture-dc-feeder-demand',
            disposition: 'inapplicable',
          }),
        ]),
      });
    captureEngineeringProof('e8-v25-ac-standards', result);
  }, 90_000);

  it('holds conflicting bounds from the exact fitted upstream application', () => {
    const contradictory = protector('source', 0.08, 0.025);
    const catalog = proposed.catalog.map((product) =>
      product.id === source.id ? contradictory : product,
    );
    const independentlyEvaluated = evaluateInstalledSystem(passport.input, catalog);
    expect(selectivity(independentlyEvaluated)).toMatchObject({
      status: 'unresolved',
      inputs: {
        sites: expect.arrayContaining([
          expect.objectContaining({
            site_id: remoteId,
            coordination: expect.objectContaining({
              comparisons: [
                expect.objectContaining({
                  timing_evidence_conflicts: {
                    upstream: expect.objectContaining({ latest_total_clearing_s: 0.025 }),
                    downstream: null,
                  },
                  result: expect.objectContaining({ status: 'unresolved' }),
                }),
              ],
            }),
          }),
        ]),
      },
    });
  });

  it('reconstructs coordination obligations and holds a contradiction between curves alone', () => {
    const installed = passport.input;
    const topology = installed.architecture.power_topology;
    const system = topology.ac_system!;
    const revised = {
      ...installed,
      architecture: {
        ...installed.architecture,
        power_topology: {
          ...topology,
          ac_system: {
            ...system,
            requirements: {
              ...system.requirements,
              protection_selectivity: {
                ...requirement,
                version: 'ac-protection-selectivity.v2' as const,
              },
            },
          },
        },
      },
    };
    const established = evaluateInstalledSystem(revised, proposed.catalog);
    expect(established.evaluator_revision).toBe('installed-system-proof/1.28.0');
    expect(selectivity(established)).toMatchObject({
      status: 'satisfied',
      inputs: {
        obligations: expect.arrayContaining([
          expect.objectContaining({
            site_id: remoteId,
            disposition: 'series_comparison',
            status: 'satisfied',
          }),
          expect.objectContaining({ disposition: 'no_series_relationship', status: 'satisfied' }),
          expect.objectContaining({ disposition: 'inapplicable', status: 'satisfied' }),
        ]),
      },
    });
    expect(parseEngineeringPassport(JSON.stringify(established)).passport_digest).toBe(
      established.passport_digest,
    );

    const incompatible = protector('source', 0.02, 0.019);
    const changedSpec = incompatible.circuit_protection!;
    if (changedSpec.kind !== 'breaker') throw new Error('Expected fictional breaker');
    expect(changedSpec.applications[0]!.total_clearing!.maximum_s).toBeGreaterThan(0.02);
    const catalog = proposed.catalog.map((record) =>
      record.id === source.id ? incompatible : record,
    );
    expect(selectivity(evaluateInstalledSystem(revised, catalog))).toMatchObject({
      status: 'unresolved',
      inputs: {
        obligations: expect.arrayContaining([
          expect.objectContaining({
            site_id: remoteId,
            disposition: 'series_comparison',
            status: 'unresolved',
          }),
        ]),
        sites: expect.arrayContaining([
          expect.objectContaining({
            site_id: remoteId,
            coordination: expect.objectContaining({
              comparisons: expect.arrayContaining([
                expect.objectContaining({
                  timing_evidence_conflicts: {
                    upstream: expect.objectContaining({
                      kind: 'contradictory_bounds',
                      earliest_operation_lower_s: 0.02,
                      latest_total_clearing_s: 0.019,
                      curve_locator: expect.any(String),
                    }),
                    downstream: null,
                  },
                }),
              ]),
            }),
          }),
        ]),
      },
    });

    const fitted = revised.architecture.power_topology.ac_system!;
    const missingBolted: typeof revised = {
      ...revised,
      architecture: {
        ...revised.architecture,
        power_topology: {
          ...revised.architecture.power_topology,
          ac_system: {
            ...fitted,
            automatic_faults: {
              ...fitted.automatic_faults!,
              basis: {
                ...fitted.automatic_faults!.basis,
                cases: fitted.automatic_faults!.basis.cases.filter(
                  ({ fault_class }) => fault_class !== 'l1_neutral',
                ),
              },
            },
          },
        },
      },
    };
    expect(selectivity(evaluateInstalledSystem(missingBolted, proposed.catalog))).toMatchObject({
      status: 'unresolved',
      inputs: {
        obligations: expect.arrayContaining([
          expect.objectContaining({ reason: 'required_bolted_case_missing', status: 'unresolved' }),
        ]),
      },
    });

    const noCurves = revisedFixture(incompatible, {
      circuit_protection: {
        ...changedSpec,
        applications: changedSpec.applications.map(({ time_current: _curves, ...app }) => app),
      },
    });
    const missing = proposed.catalog.map((record) => (record.id === source.id ? noCurves : record));
    expect(selectivity(evaluateInstalledSystem(revised, missing))).toMatchObject({
      status: 'unresolved',
      inputs: {
        obligations: expect.arrayContaining([
          expect.objectContaining({
            site_id: remoteId,
            disposition: 'series_comparison',
            status: 'unresolved',
          }),
        ]),
      },
    });
  });

  it('requalifies changed source behavior and applies advisory authority independently', () => {
    const changedSource = protector('source', 0.007, 0.025);
    const changedCatalog = proposed.catalog.map((product) =>
      product.id === source.id ? changedSource : product,
    );
    const required = evaluateInstalledSystem(passport.input, changedCatalog);
    expect(required.decisions.find(({ id }) => id === decisionId)?.status).toBe('satisfied');
    expect(selectivity(required)?.status).toBe('blocked');
    const input = passport.input;
    const { power_topology } = input.architecture;
    const system = power_topology.ac_system!;
    const advisory = evaluateInstalledSystem(
      {
        ...input,
        architecture: {
          ...input.architecture,
          power_topology: {
            ...power_topology,
            ac_system: {
              ...system,
              requirements: {
                ...system.requirements,
                protection_selectivity: { ...requirement, kind: 'advisory' },
              },
            },
          },
        },
      },
      changedCatalog,
    );
    expect(selectivity(advisory)).toMatchObject({
      status: 'satisfied',
      inputs: { requirement: { kind: 'advisory' }, status: 'blocked' },
    });
  });
});
