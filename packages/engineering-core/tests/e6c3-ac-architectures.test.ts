import { beforeAll, describe, expect, it } from 'vitest';
import {
  designHistoricalDcSystems as designDcSystems,
  evaluateHistoricalInstalledSystem as evaluateInstalledSystem,
} from './fixtures/historical-operating-evaluation.js';
import type { AcEquipmentProfile, InstalledAcSystem } from '../src/ac-design-contracts.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import { parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import type { WholeSystemEvaluationInput } from '../src/engineering-passport-contracts.js';
import { powerAssistReference, splitPhaseReference } from './fixtures/e6c3-ac-products.js';
import { revisedFixture } from './fixtures/parallel-conductor-products.js';

type Result = ReturnType<typeof designDcSystems>;
type Candidate = Result['candidates'][number];
const portable = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function pointAt(candidate: Candidate, watts: number) {
  const point = candidate.scenarios?.find((point) => point.demand.ac?.requested_w === watts);
  if (!point) throw new Error('Missing fitted operating point at ' + watts + ' W');
  return point;
}

function witness(candidate: Candidate, watts: number) {
  const passport = pointAt(candidate, watts).recommendation.options[0]!.passport;
  return passport.input as WholeSystemEvaluationInput;
}

function audit(
  request: WholeSystemEvaluationInput,
  catalog: DcDesignInput['catalog'],
  update: (system: InstalledAcSystem) => InstalledAcSystem = (system) => system,
) {
  const architecture = request.architecture;
  const topology = architecture.power_topology;
  const installed = evaluateInstalledSystem(
    {
      ...request,
      architecture: {
        ...architecture,
        power_topology: { ...topology, ac_system: portable(update(topology.ac_system!)) },
      },
    },
    catalog,
  );
  return (id: string) =>
    installed.decisions.find((decision) => decision.id === 'installed-ac:' + id);
}

function changeProfile(
  input: DcDesignInput,
  role: AcEquipmentProfile['role'],
  modify: (profile: AcEquipmentProfile) => AcEquipmentProfile,
) {
  return input.catalog.map((record) =>
    record.ac_equipment?.role === role
      ? revisedFixture(record, { ac_equipment: portable(modify(record.ac_equipment)) })
      : record,
  );
}

function expectDecision(decision: ReturnType<ReturnType<typeof audit>>, status: string) {
  expect(decision?.status, JSON.stringify(decision?.inputs)).toBe(status);
}

function expectQualified(candidate: Candidate) {
  const findings = candidate.scenarios?.flatMap(
    ({ recommendation }) =>
      recommendation.options[0]?.passport.decisions
        .filter(({ status }) => status === 'blocked' || status === 'unresolved')
        .map(({ id, status, inputs }) => [id, status, 'reason' in inputs ? inputs.reason : null]) ??
      [],
  );
  expect(
    candidate.status,
    JSON.stringify({
      issue: candidate.issue,
      findings,
      energy: candidate.fitted_energy?.map(({ balance_status }) => balance_status),
      mission: candidate.mission?.electrical_capability,
    }),
  ).toBe('satisfied');
}

describe('independently fitted split-phase service', () => {
  const input = splitPhaseReference();
  let result: Result;
  let selected: Candidate;
  beforeAll(() => {
    result = designDcSystems(input);
    selected = result.candidates[0]!;
  }, 300_000);

  it('resolves the known overloaded allocation through the explicitly eligible 6 A branch', () => {
    expectQualified(selected);
    expect(result.schema_version).toBe('dc-system-design-result.v17');
    expect(selected.search?.attempts[0]?.status).toBe('blocked');
    expect(selected.search?.attempts[0]?.choices['ac:line:movable']).toBe('l1_neutral');
    const request = witness(selected, 9600);
    expect(request.architecture.power_topology.ac_system?.phase_assignments?.movable).toBe(
      'l2_neutral',
    );
    const point = pointAt(selected, 9600);
    expect(point.demand.ac?.split_phase).toMatchObject({
      nominal_l1_a: 46,
      nominal_l2_a: 34,
      nominal_neutral_a: 12,
    });
    const phase = point.demand.ac!.split_phase!;
    expect(phase.l1_a.max).toBeCloseTo(4320 / 117.5 + 2400 / 237.5, 10);
    expect(phase.l2_a.max).toBeCloseTo(2880 / 117.5 + 2400 / 237.5, 10);
    expect(phase.neutral_upper_a).toBeCloseTo(4320 / 117.5 - 2880 / 122.5, 10);
    const fit = point.fitted_ac;
    if (!fit || !('sections' in fit) || !fit.sections || !fit.receiving)
      throw new Error('Missing fit');
    const feeder = fit.sections.find(({ id }) => id === 'ac.main-feeder.ac_neutral')!;
    // One metre of measured copper and exactly two 0.1 mΩ field contacts.
    expect(feeder.conductor_loss_upper_w).toBeCloseTo(phase.neutral_upper_a ** 2 * 0.001, 10);
    expect(feeder.contact_loss_upper_w).toBeCloseTo(phase.neutral_upper_a ** 2 * 0.0002, 10);
    expect(fit.sections.map(({ id }) => id)).toEqual([
      ...new Set(fit.sections.map(({ id }) => id)),
    ]);
    expect(fit.receiving.every(({ status }) => status === 'satisfied')).toBe(true);
    expect(point.demand.ac?.external_input_w).toBeCloseTo(9600 + fit.loss_upper_w!, 9);
    expect(pointAt(selected, 2400).demand.ac?.split_phase).toMatchObject({
      nominal_l1_a: 10,
      nominal_l2_a: 10,
      nominal_neutral_a: 0,
      neutral_upper_a: 0,
    });
    expect(
      selected.fitted_energy?.every(({ balance_status }) => balance_status === 'satisfied'),
    ).toBe(true);
    expect(selected.mission?.all_external_sources.status).toBe('required');
  });

  it('preserves fixed assignments on the adverse reference', () => {
    const fixed = designDcSystems(splitPhaseReference({ fixed: true })).candidates[0]!;
    expect(fixed.status).not.toBe('satisfied');
    expect(fixed.search?.attempts[0]?.status).toBe('blocked');
    expect(pointAt(fixed, 9600).demand.ac?.split_phase).toMatchObject({
      nominal_l1_a: 52,
      nominal_l2_a: 28,
      nominal_neutral_a: 24,
    });
    expect(
      witness(fixed, 9600).architecture.power_topology.ac_system?.phase_assignments?.movable,
    ).toBe('l1_neutral');
  }, 300_000);

  it('supports independently declared limited 120 V service without using the second line', () => {
    const limited = designDcSystems(splitPhaseReference({ limited: true })).candidates[0]!;
    expectQualified(limited);
    expect(limited.mission?.repeated_cycle.status).toBe('satisfied');
    expect(pointAt(limited, 4320).demand.ac?.split_phase).toMatchObject({
      nominal_l1_a: 36,
      nominal_l2_a: 0,
      nominal_neutral_a: 36,
    });
  }, 300_000);

  it('independently checks phase relationship, voltage and neutral limits', () => {
    const request = witness(selected, 9600);
    for (const change of [
      { phase_angle_degrees: 0 },
      { line_to_line_v: { min: 208, max: 208 } },
      { connection: 'l1_only' as const, line_to_line_v: undefined },
    ]) {
      expectDecision(
        audit(
          request,
          changeProfile(input, 'shore', (source) => ({
            ...source,
            split_phase: {
              ...source.split_phase!,
              supply: { ...source.split_phase!.supply!, ...change },
            },
          })),
        )('operating.split_phase_phase_relationship'),
        'blocked',
      );
    }
    expectDecision(
      audit(
        request,
        changeProfile(input, 'shore', (source) => ({
          ...source,
          split_phase: {
            ...source.split_phase!,
            supply: { ...source.split_phase!.supply!, neutral_a: 5 },
          },
        })),
      )('operating.split_phase_duty'),
      'blocked',
    );
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        requirements: {
          ...system.requirements,
          loads: system.requirements.loads.map((load) =>
            load.id === 'l1-base' ? { ...load, linear_current: undefined } : load,
          ),
        },
      }))('operating.split_phase_duty'),
      'unresolved',
    );
  });

  it('blocks a receiving-voltage limit that nominal 240 V passes but the fitted path cannot meet', () => {
    expectDecision(
      audit(witness(selected, 9600), input.catalog, (system) => ({
        ...system,
        requirements: {
          ...system.requirements,
          loads: system.requirements.loads.map((load) =>
            load.id === 'line-to-line'
              ? { ...load, operating_voltage_v: { min: 239.9, max: 241 } }
              : load,
          ),
        },
      }))('operating.split_phase_duty'),
      'blocked',
    );
  });

  it('rejects altered fixed assignment, current cancellation and conductor loss witnesses', () => {
    const request = witness(selected, 9600);
    expect(() =>
      audit(request, input.catalog, (system) => ({
        ...system,
        phase_assignments: { ...system.phase_assignments, 'l1-base': 'l2_neutral' },
      })),
    ).toThrow(/required run/);
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        requirements: {
          ...system.requirements,
          loads: system.requirements.loads.map((load) =>
            load.id === 'l1-base'
              ? { ...load, connection: { allowed: ['l2_neutral'], fixed: 'l2_neutral' } }
              : load,
          ),
        },
      }))('phase-assignments'),
      'blocked',
    );
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        flow: { ...system.flow, split_phase: { ...system.flow.split_phase!, neutral_upper_a: 0 } },
      }))('dispatch'),
      'blocked',
    );
    for (const copiedLoss of [0, 10])
      expectDecision(
        audit(request, input.catalog, (system) => ({
          ...system,
          flow: { ...system.flow, external_input_w: 9600 + copiedLoss },
        }))('dispatch'),
        'blocked',
      );
    const missing = (system: InstalledAcSystem) => ({
      ...system,
      leads: system.leads.filter(({ id }) => id !== 'ac.main-feeder.ac_neutral'),
    });
    expect(() => audit(request, input.catalog, missing)).toThrow(/leads|conductor/);
    expect(() =>
      audit(request, input.catalog, (system) => ({
        ...system,
        leads: [...system.leads, system.leads[0]!],
      })),
    ).toThrow(/leads|conductor/);
  });

  it('holds missing fault evidence and rejects missing bonding, pole interruption and wrong residual sensing', () => {
    const request = witness(selected, 9600);
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        requirements: {
          ...system.requirements,
          sources: {
            shore: {
              ...system.requirements.sources.shore!,
              line_to_line_fault: undefined,
            },
          },
        },
      }))('protection.ac.shore-protection.shore.ac_line'),
      'unresolved',
    );
    expectDecision(
      audit(
        request,
        changeProfile(input, 'shore', (profile) => ({
          ...profile,
          bond_relationship_id: undefined,
        })),
      )('bond'),
      'blocked',
    );
    expectDecision(
      audit(
        request,
        changeProfile(input, 'protection', (profile) => ({
          ...profile,
          split_phase: {
            ...profile.split_phase!,
            common_trip: ['through.ac_line', 'through.ac_neutral'],
          },
        })),
      )('protection.ac.branch-protection.line-to-line.shore.ac_line'),
      'blocked',
    );

    const requireResidual = (system: InstalledAcSystem): InstalledAcSystem => ({
      ...system,
      requirements: {
        ...system.requirements,
        installation: {
          ...system.requirements.installation,
          branch_residual_protection: 'required',
        },
      },
    });
    expectDecision(
      audit(request, input.catalog, requireResidual)('residual.ac.branch-protection.line-to-line'),
      'satisfied',
    );
    expectDecision(
      audit(
        request,
        changeProfile(input, 'protection', (profile) => ({
          ...profile,
          split_phase: {
            ...profile.split_phase!,
            residual: {
              ...profile.split_phase!.residual!,
              conductor_points: ['input.ac_line', 'input.ac_neutral'],
            },
          },
        })),
        requireResidual,
      )('residual.ac.branch-protection.line-to-line'),
      'blocked',
    );
  });

  it('rejects a fabricated positive portable result despite intact request identity', () => {
    const forged = {
      ...result,
      candidates: result.candidates.map((candidate, i) =>
        i
          ? candidate
          : {
              ...candidate,
              scenarios: candidate.scenarios?.map((scenario, j) =>
                j
                  ? scenario
                  : {
                      ...scenario,
                      demand: {
                        ...scenario.demand,
                        ac: { ...scenario.demand.ac, external_input_w: 9600 },
                      },
                    },
              ),
            },
      ),
    };
    expect(() => parseDcDesign(JSON.stringify(forged))).toThrow(/does not reproduce/);
  }, 300_000);
});

describe('single-phase synchronous assist', () => {
  const input = powerAssistReference();
  let selected: Candidate;
  beforeAll(() => {
    selected = designDcSystems(input).candidates[0]!;
  }, 300_000);

  it('reconciles clipped charging, supplemental service, recharge and autonomous shore-loss operation', () => {
    expectQualified(selected);
    const ac = selected.scenarios!.map(({ demand }) => demand.ac!);
    expect(ac.map(({ requested_w }) => requested_w)).toEqual([300, 1740, 2400, 300, 300]);
    const [charging, clipping, assist, recovery, island] = ac;
    expect(charging!.charger_input_w).toBeCloseTo(720, 6);
    expect(clipping!.charger_input_w).toBeGreaterThan(0);
    expect(clipping!.charger_input_w).toBeLessThan(60);
    expect(assist!.charger_input_w).toBe(0);
    const assisted = assist!.power_assist!;
    expect(assisted.state).toBe('supplementing');
    expect(assist!.external_input_a).toBeCloseTo(15, 8);
    // The two installed 0.6 m incoming runs and two bypass contacts give
    // 3.6 mΩ from source to output. Both sides carry 15 A at the cap.
    expect(assisted.external_service_w).toBeCloseTo(1800 - 15 ** 2 * 0.0036, 8);
    expect(assisted.inverter_output_w).toBeCloseTo(
      600 + 15 ** 2 * 0.0036 + assisted.service_route_loss_w,
      8,
    );
    expect(assist!.inverter_input_w).toBeCloseTo(assisted.inverter_output_w / 0.9, 10);
    expect(assist!.inverter_input_a).toBeGreaterThan(600 / 0.9 / 24);
    expect(
      assist!.external_input_w + assist!.delivered_inverter_input_w - assist!.inverter_loss_w,
    ).toBeCloseTo(2400 + assisted.external_route_loss_w + assisted.service_route_loss_w, 8);
    expect(recovery!.charger_input_w).toBeCloseTo(charging!.charger_input_w, 9);
    expect(island!.external_input_w).toBe(0);
    expect(island!.delivered_w).toBe(300);
    expect(island!.inverter_input_w).toBeGreaterThan(300 / 0.9);
    expect(
      selected.fitted_energy?.every(({ balance_status }) => balance_status === 'satisfied'),
    ).toBe(true);
    expect(selected.fitted_energy?.[2]?.battery_discharge_terminal_wh).toBeGreaterThan(666.666 / 4);
    expect(selected.fitted_energy?.[3]?.battery_charge_terminal_wh).toBeGreaterThan(0);
    expect(
      selected.mission?.external_source_dependencies.find(({ source_id }) => source_id === 'shore')
        ?.status,
    ).toBe('required');
  });

  it('independently checks submitted assist current, supplementation and authority', () => {
    const request = witness(selected, 2400);
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        flow: { ...system.flow, external_input_a: 16 },
      }))('dispatch'),
      'blocked',
    );
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        flow: {
          ...system.flow,
          power_assist: { ...system.flow.power_assist!, inverter_output_w: 600 },
        },
      }))('dispatch'),
      'blocked',
    );
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        requirements: {
          ...system.requirements,
          power_assist: { ...system.requirements.power_assist!, mode_id: 'unrelated-mode' },
        },
      }))('operating.power_assist'),
      'unresolved',
    );
    expectDecision(
      audit(
        request,
        changeProfile(input, 'combined', (profile) => ({
          ...profile,
          power_assist: undefined,
        })),
      )('operating.power_assist'),
      'unresolved',
    );
    for (const missing of ['synchronization', 'export_control', 'charging_response'] as const) {
      const catalog = changeProfile(input, 'combined', (profile) => ({
        ...profile,
        power_assist: {
          ...profile.power_assist!,
          [missing]: undefined,
        } as unknown as AcEquipmentProfile['power_assist'],
      }));
      expect(() => audit(request, catalog)).toThrow(new RegExp('required property.*' + missing));
    }
  });

  it('holds unsupported transfer, fault, measurement and transient conditions', () => {
    const request = witness(selected, 2400);
    const replaceCombined = (
      edit: (record: ComponentLibraryRecord) => Partial<ComponentLibraryRecord>,
    ) =>
      input.catalog.map((record) =>
        record.ac_equipment?.role === 'combined' ? revisedFixture(record, edit(record)) : record,
      );
    expectDecision(
      audit(
        request,
        replaceCombined((record) => ({
          switching: {
            ...record.switching!,
            configurations: record.switching!.configurations.map((row) =>
              row.id === 'shore'
                ? {
                    ...row,
                    active_relationship_ids: row.active_relationship_ids.filter(
                      (id) => id !== 'bypass.ac_line',
                    ),
                  }
                : row,
            ),
          },
        })),
      )('transfer'),
      'blocked',
    );
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        requirements: {
          ...system.requirements,
          power_assist: { ...system.requirements.power_assist!, combined_fault: undefined },
        },
      }))('assist-output-fault'),
      'unresolved',
    );
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        fitted_operating: {
          ...system.fitted_operating!,
          basis: { ...system.fitted_operating!.basis, ac_cables: [] },
        },
      }))('fitted-energy'),
      'unresolved',
    );
    expectDecision(
      audit(request, input.catalog, (system) => ({
        ...system,
        point: { ...system.point, startup_load_id: 'added' },
      }))('operating.power_assist'),
      'unresolved',
    );
  });

  it('checks independent VA, transfer, supplement and combined-output limits', () => {
    const request = witness(selected, 2400);
    const va = audit(request, input.catalog, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        sources: { shore: { ...system.requirements.sources.shore!, apparent_va: 1500 } },
      },
    }));
    expectDecision(va('dispatch'), 'blocked');
    const transfer = audit(
      request,
      changeProfile(input, 'combined', (profile) => ({
        ...profile,
        passthrough: { ...profile.passthrough!, rms_a: 12 },
      })),
    );
    expectDecision(transfer('dispatch'), 'blocked');
    for (const [bound, check] of [
      ['supplement', 'assist_supplement'],
      ['combined_output', 'assist_combined_output'],
    ] as const)
      expectDecision(
        audit(
          request,
          changeProfile(input, 'combined', (profile) => ({
            ...profile,
            power_assist: {
              ...profile.power_assist!,
              [bound]: { ...profile.power_assist![bound], real_w: 500 },
            },
          })),
        )('operating.' + check),
        'blocked',
      );
    expectDecision(
      audit(
        request,
        changeProfile(input, 'combined', (profile) => ({
          ...profile,
          power_assist: { ...profile.power_assist!, input_frequency_hz: { min: 49, max: 51 } },
        })),
      )('operating.power_assist'),
      'blocked',
    );
  });

  it('rejects discharge when the submitted storage operating state disables it', () => {
    const request = witness(selected, 2400);
    const architecture = request.architecture;
    const topology = architecture.power_topology;
    const report = evaluateInstalledSystem(
      {
        ...request,
        architecture: {
          ...architecture,
          power_topology: {
            ...topology,
            dc_dispatch: { ...topology.dc_dispatch!, discharge_enabled: false },
          },
        },
      },
      input.catalog,
    );
    expect(
      report.decisions.find(({ code }) => code === 'explicit_operating_bank_balance')?.status,
    ).toBe('blocked');
  });

  it('reports insufficient energy above reserve with the same supported assist hardware', () => {
    const reserve = designDcSystems(powerAssistReference({ initialAboveReserveWh: 1 }))
      .candidates[0]!;
    expect(reserve.status).not.toBe('satisfied');
    expect(reserve.mission?.finite_duration.first_unserved_h).toBeGreaterThanOrEqual(0.5);
    expect(reserve.mission?.finite_duration.first_unserved_h).toBeLessThan(0.75);
  }, 300_000);

  it('reports first unserved within a battery-limited mission', () => {
    const result = designDcSystems(powerAssistReference({ batteryA: 20 })).candidates[0]!;
    expect(result.status).not.toBe('satisfied');
    const assist = pointAt(result, 2400);
    expect(assist.demand.ac?.unserved_wh).toBeGreaterThan(0);
    expect(assist.demand.ac?.delivered_w).toBeLessThan(2400);
  }, 300_000);
});
