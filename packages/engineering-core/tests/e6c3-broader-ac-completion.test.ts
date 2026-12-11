import { beforeAll, describe, expect, it } from 'vitest';
import {
  designHistoricalDcSystems as designDcSystems,
  evaluateHistoricalInstalledSystem as evaluateInstalledSystem,
} from './fixtures/historical-operating-evaluation.js';
import type { AcEquipmentProfile, InstalledAcSystem } from '../src/ac-design-contracts.js';
import { parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import type { WholeSystemEvaluationInput } from '../src/engineering-passport-contracts.js';
import {
  nativeSplitPhaseReference,
  physicalPowerAssistReference,
  qualifiedSingleLineSplitReference,
} from './fixtures/e6c3-ac-products.js';
import { revisedFixture } from './fixtures/parallel-conductor-products.js';

type Design = ReturnType<typeof designDcSystems>;
type Candidate = Design['candidates'][number];
const portable = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function requireQualified(candidate: Candidate) {
  const scenario = candidate.scenarios?.map((point) => ({
    physical: point.physical_status,
    attachments: point.attachment_decisions
      .filter(({ status }) => status !== 'satisfied')
      .map(({ binding_id, status }) => [binding_id, status]),
    passport: point.recommendation.options[0]?.passport.decisions
      .filter(({ status }) => status !== 'satisfied')
      .map(({ id, status }) => [id, status]),
  }));
  expect(
    candidate.status,
    JSON.stringify({
      issue: candidate.issue,
      scenario,
      balances: candidate.fitted_energy?.map(({ balance_status }) => balance_status),
    }),
  ).toBe('satisfied');
}

function installed(candidate: Candidate, index: number) {
  const passport = candidate.scenarios![index]!.recommendation.options[0]!.passport;
  return passport.input as WholeSystemEvaluationInput;
}

function audit(
  request: WholeSystemEvaluationInput,
  catalog: DcDesignInput['catalog'],
  edit: (system: InstalledAcSystem) => InstalledAcSystem = (system) => system,
) {
  const architecture = request.architecture;
  const topology = architecture.power_topology;
  const proof = evaluateInstalledSystem(
    {
      ...request,
      architecture: {
        ...architecture,
        power_topology: { ...topology, ac_system: portable(edit(topology.ac_system!)) },
      },
    },
    catalog,
  );
  return (id: string) => proof.decisions.find((row) => row.id === 'installed-ac:' + id)?.status;
}

function reviseProfile(
  input: DcDesignInput,
  role: AcEquipmentProfile['role'],
  edit: (profile: AcEquipmentProfile) => AcEquipmentProfile,
) {
  return input.catalog.map((record) =>
    record.ac_equipment?.role === role
      ? revisedFixture(record, { ac_equipment: portable(edit(record.ac_equipment)) })
      : record,
  );
}

function lineNeutralOnly(profile: AcEquipmentProfile): AcEquipmentProfile {
  const split = profile.split_phase!;
  return {
    ...profile,
    split_phase: {
      ...split,
      port_operating_applications: Object.fromEntries(
        Object.entries(split.port_operating_applications!).map(([port, applications]) => [
          port,
          applications.filter(({ connection }) => connection !== 'l1_l2'),
        ]),
      ),
    },
  };
}

describe('native split-phase operating and pair-voltage qualification', () => {
  const input = nativeSplitPhaseReference();
  let design: Design;
  let selected: Candidate;
  beforeAll(() => {
    design = designDcSystems(input);
    selected = design.candidates[0]!;
  }, 300_000);

  it('independently reconciles safe fitted steady duty on shore and on the native inverter', () => {
    requireQualified(selected);
    expect(design.schema_version).toBe('dc-system-design-result.v18');
    const shore = installed(selected, 0).architecture.power_topology.ac_system!;
    const inverter = installed(selected, 1).architecture.power_topology.ac_system!;
    expect(shore.point).toMatchObject({ source: 'shore', available_sources: ['shore'] });
    expect(inverter.point).toMatchObject({ source: 'inverter', available_sources: [] });
    expect(shore.equipment).toEqual(inverter.equipment);
    expect(shore.leads).toEqual(inverter.leads);
    expect(shore.phase_assignments).toEqual(inverter.phase_assignments);
    expect(
      audit(installed(selected, 1), input.catalog)('pair-port.line-to-line.ac.transfer/output'),
    ).toBe('satisfied');
    const scenario = selected.scenarios![1]!;
    const flow = scenario.demand.ac!;
    expect(flow.split_phase).toMatchObject({
      nominal_l1_a: 5,
      nominal_l2_a: 3,
      nominal_neutral_a: 2,
    });
    expect(flow.requested_w).toBe(960);
    expect(flow.requested_va).toBe(960);
    const i1 = 360 / 117.5,
      i2 = 120 / 117.5,
      i12 = 480 / 237.5;
    const l1 = i1 + i12,
      l2 = i2 + i12,
      neutral = i1 - 120 / 122.5;
    expect(flow.split_phase!.l1_a.max).toBeCloseTo(l1, 10);
    expect(flow.split_phase!.l2_a.max).toBeCloseTo(l2, 10);
    expect(flow.split_phase!.neutral_upper_a).toBeCloseTo(neutral, 10);
    // The fictional common route has 2.1 m of copper per pole, eight
    // 0.1 mΩ field contacts and three passive contacts per pole. Each
    // branch adds 2.1 m of copper, four field contacts and two passives.
    const common = 0.0032,
      branch = 0.0027;
    const routeLoss =
      common * (l1 ** 2 + l2 ** 2 + neutral ** 2) + 2 * branch * (i1 ** 2 + i2 ** 2 + i12 ** 2);
    const fit = scenario.fitted_ac;
    if (!fit || !('receiving' in fit)) throw new Error('Missing fitted AC point');
    expect(fit.loss_upper_w).toBeCloseTo(routeLoss, 10);
    expect(fit.receiving?.find(({ id }) => id === 'l1-native')?.minimum_v).toBeCloseTo(
      120 - common * (l1 + neutral) - 2 * branch * i1,
      10,
    );
    expect(fit.receiving?.find(({ id }) => id === 'line-to-line')?.minimum_v).toBeCloseTo(
      240 - common * (l1 + l2) - 2 * branch * i12,
      10,
    );
    const inverterOutput = 960 + routeLoss;
    const inverterInput = inverterOutput / 0.9;
    expect(flow.inverter_input_w).toBeCloseTo(inverterInput, 9);
    expect(flow.inverter_loss_w).toBeCloseTo(inverterInput - inverterOutput, 9);
    // The fitted battery-to-inverter loop has 1.5 m of 16 mm² copper per
    // pole at 0.018 Ω·mm²/m and eight 0.1 mΩ field contacts.
    const dcLoop = (2 * 1.5 * 0.018) / 16 + 8 * 0.0001;
    const batteryA = (24 - Math.sqrt(24 ** 2 - 4 * dcLoop * inverterInput)) / (2 * dcLoop);
    const batteryWh = batteryA * 24 * 0.25;
    expect(selected.fitted_energy?.[1]?.battery_terminal_wh).toBeCloseTo(batteryWh, 6);
    expect(selected.fitted_energy?.[1]?.storage_loss_wh).toBeCloseTo(batteryWh * (1 / 0.94 - 1), 6);
    expect(selected.mission?.finite_duration.ending_above_reserve_wh).toBeCloseTo(
      850 - batteryWh / 0.94,
      6,
    );
    expect(
      selected.fitted_energy?.every(({ balance_status }) => balance_status === 'satisfied'),
    ).toBe(true);
    expect(
      selected.mission?.external_source_dependencies.find(({ source_id }) => source_id === 'shore'),
    ).toMatchObject({
      status: 'required',
      first_unserved_without_source_h: 0,
    });
  });

  it('blocks a fitted 120 V only transfer even with ample terminal and fault ratings', () => {
    const catalog = reviseProfile(input, 'transfer', lineNeutralOnly);
    const limited = designDcSystems({ ...input, catalog }).candidates[0]!;
    expect(limited.status).not.toBe('satisfied');
    expect(audit(installed(limited, 0), catalog)('pair-port.line-to-line.ac.transfer/output')).toBe(
      'blocked',
    );
  }, 300_000);

  it('holds missing pair applicability and supports explicitly limited single-line equipment', () => {
    const unknown = reviseProfile(input, 'transfer', (profile) => ({
      ...profile,
      split_phase: { ...profile.split_phase!, port_operating_applications: undefined },
    }));
    expect(
      audit(installed(selected, 1), unknown)('pair-port.line-to-line.ac.transfer/output'),
    ).toBe('unresolved');
    const oneLine = designDcSystems(qualifiedSingleLineSplitReference()).candidates[0]!;
    requireQualified(oneLine);
    expect(oneLine.scenarios?.[0]?.demand.ac?.split_phase?.nominal_l2_a).toBe(0);
  }, 300_000);

  it('rejects changed native phase, assignments, earth and static transfer or bonding', () => {
    const request = installed(selected, 1);
    const incorrectPhase = reviseProfile(input, 'inverter', (profile) => ({
      ...profile,
      split_phase: {
        ...profile.split_phase!,
        supply: { ...profile.split_phase!.supply!, phase_angle_degrees: 0 },
      },
    }));
    expect(audit(request, incorrectPhase)('operating.split_phase_phase_relationship')).toBe(
      'blocked',
    );
    const noAuthority = reviseProfile(input, 'inverter', (profile) => ({
      ...profile,
      split_phase: { ...profile.split_phase!, supply: undefined },
    }));
    expect(audit(request, noAuthority)('operating.split_phase')).toBe('unresolved');
    for (const conductor of ['ac_neutral', 'protective_earth'])
      expect(() =>
        audit(request, input.catalog, (system) => ({
          ...system,
          leads: system.leads.filter(({ id }) => id !== 'ac.main-feeder.' + conductor),
        })),
      ).toThrow(/installed AC leads.*route inventory/i);
    expect(() =>
      audit(request, input.catalog, (system) => ({
        ...system,
        phase_assignments: { ...system.phase_assignments, 'l1-native': 'l2_neutral' },
      })),
    ).toThrow(/required run/i);
    const connected = input.catalog.map((record) =>
      record.ac_equipment?.role === 'transfer'
        ? revisedFixture(record, {
            switching: {
              ...record.switching!,
              configurations: record.switching!.configurations.map((config) =>
                config.id === 'inverter'
                  ? {
                      ...config,
                      active_relationship_ids: [
                        ...config.active_relationship_ids,
                        'first.ac_line',
                        'first.ac_line_2',
                      ],
                    }
                  : config,
              ),
            },
          })
        : record,
    );
    expect(audit(request, connected)('isolation.shore.inverter')).toBe('blocked');
    expect(
      audit(
        request,
        reviseProfile(input, 'inverter', (profile) => ({
          ...profile,
          bond_relationship_id: undefined,
        })),
      )('bond'),
    ).toBe('blocked');
  });

  it('holds absent independent native line-to-line and line-to-neutral fault studies', () => {
    const request = installed(selected, 1);
    const noPair = audit(request, input.catalog, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        split_phase: {
          ...system.requirements.split_phase!,
          inverter_line_to_line_fault: undefined,
        },
      },
    }));
    expect(noPair('protection.ac.inverter-protection.inverter.ac_line')).toBe('unresolved');
    const noLine = audit(request, input.catalog, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        inverter_fault: undefined,
      },
    }));
    expect(noLine('fault.inverter')).toBe('unresolved');
  });

  it('checks individual inverter line, independent BMS and finite reserve limits through production design', () => {
    const line = reviseProfile(input, 'inverter', (profile) => ({
      ...profile,
      split_phase: {
        ...profile.split_phase!,
        supply: { ...profile.split_phase!.supply!, l1_a: 4 },
      },
    }));
    expect(audit(installed(selected, 1), line)('operating.split_phase_duty')).toBe('blocked');
    const battery = designDcSystems(nativeSplitPhaseReference({ batteryA: 25 })).candidates[0]!;
    expect(battery.mission?.finite_duration.first_unserved_h).toBeCloseTo(0.25);
    const reserve = designDcSystems(nativeSplitPhaseReference({ initialAboveReserveWh: 20 }))
      .candidates[0]!;
    expect(reserve.mission?.finite_duration.first_unserved_h).toBeGreaterThan(0.25);
    expect(reserve.mission?.finite_duration.first_unserved_h).toBeLessThan(0.5);
  }, 300_000);

  it('rejects an altered portable successful result', () => {
    const forged = portable(design);
    const candidate = forged.candidates[0]!;
    const modified = {
      ...forged,
      candidates: [
        {
          ...candidate,
          fitted_energy: candidate.fitted_energy?.map((row, index) =>
            index === 1 ? { ...row, battery_terminal_wh: 0 } : row,
          ),
        },
      ],
    };
    expect(() => parseDcDesign(JSON.stringify(modified))).toThrow(/does not reproduce/);
  }, 300_000);
});

describe('physically constrained synchronous assist', () => {
  const input = physicalPowerAssistReference();
  let selected: Candidate;
  beforeAll(() => {
    selected = designDcSystems(input).candidates[0]!;
  }, 300_000);

  it('reconciles exact concurrent input, bypass, charger, injection and branch duty', () => {
    requireQualified(selected);
    const flows = selected.scenarios!.map(({ demand }) => demand.ac!);
    expect(flows.map(({ requested_w }) => requested_w)).toEqual([300, 1740, 2400, 300, 300]);
    expect(flows[0]!.charger_input_w).toBeCloseTo(720, 8);
    // At the 15 A limit the lone 1,740 W branch traverses 15.2 mΩ
    // after the input node. Its high-voltage root leaves the charger
    // only the unused input current at the same input voltage.
    const clippedV = 120 - 15 * 0.0034;
    const clippedBypass = (2 * 1740) / (clippedV + Math.sqrt(clippedV ** 2 - 4 * 0.0152 * 1740));
    expect(flows[1]!.charger_input_w).toBeCloseTo(clippedV * (15 - clippedBypass), 8);
    expect(flows[2]!.charger_input_w).toBe(0);
    expect(flows[3]!.charger_input_w).toBeCloseTo(720, 8);
    for (const ac of flows.slice(0, 4)) {
      const assist = ac.power_assist!;
      const node = assist.electrical_point!;
      expect(ac.external_input_a).toBeCloseTo(node.bypass_a + node.charger_a, 9);
      expect(node.output_a).toBeCloseTo(node.bypass_a + node.supplement_a, 9);
      expect(assist.receiving_input_v).toBeCloseTo(120 - ac.external_input_a * 0.0034, 9);
      expect(node.output_v).toBeCloseTo(assist.receiving_input_v - node.bypass_a * 0.0002, 9);
      expect(ac.charger_input_w).toBeCloseTo(assist.receiving_input_v * node.charger_a, 9);
      expect(node.output_w).toBeCloseTo(ac.requested_w + assist.service_route_loss_w, 9);
      expect(ac.external_input_w).toBeCloseTo(
        node.input_loss_w + node.bypass_loss_w + assist.external_service_w + ac.charger_input_w,
        9,
      );
    }
    const peak = flows[2]!;
    const node = peak.power_assist!.electrical_point!;
    expect(peak.external_input_a).toBe(15);
    expect(peak.external_input_w).toBe(1800);
    expect(peak.external_input_va).toBe(1800);
    // Independently solve each 9.6 mΩ branch through its high-voltage
    // quadratic root and the common 5.4 mΩ output path via KCL.
    const branchA = (volts: number, watts: number) =>
      (2 * watts) / (volts + Math.sqrt(volts ** 2 - 4 * 0.0096 * watts));
    let low = 20,
      high = 21;
    for (let step = 0; step < 45; step++) {
      const trial = (low + high) / 2;
      const sharedV = 120 - 15 * (0.0034 + 0.0002) - 0.0054 * trial;
      const required = [300, 1740, 360].reduce((n, watts) => n + branchA(sharedV, watts), 0);
      if (required > trial) low = trial;
      else high = trial;
    }
    const outputA = (low + high) / 2;
    expect(node.output_a).toBeCloseTo(outputA, 10);
    const supplementW = (120 - 15 * (0.0034 + 0.0002)) * (outputA - 15);
    expect(peak.power_assist?.inverter_output_w).toBeCloseTo(supplementW, 9);
    expect(peak.inverter_input_w).toBeCloseTo(supplementW / 0.9, 9);
    const batteryLoop = (2 * 1.5 * 0.018) / 16 + 8 * 0.0001;
    const batteryA =
      (24 - Math.sqrt(24 ** 2 - (4 * batteryLoop * supplementW) / 0.9)) / (2 * batteryLoop);
    expect(selected.fitted_energy?.[2]?.battery_discharge_terminal_wh).toBeCloseTo(
      (24 * batteryA) / 4,
      6,
    );
    expect(
      selected.fitted_energy?.every(({ balance_status }) => balance_status === 'satisfied'),
    ).toBe(true);
    expect(flows[4]).toMatchObject({ external_input_w: 0, delivered_w: 300 });
    expect(selected.mission?.finite_duration.ac_delivered_wh).toBe(1260);
    expect(selected.mission?.all_external_sources).toMatchObject({
      status: 'required',
      first_unserved_without_source_h: 0,
    });
  });

  it('recomputes electrical flows and refuses unsupported injection and bypass limits', () => {
    const request = installed(selected, 2);
    for (const field of ['bypass_a', 'supplement_a', 'bypass_loss_w'] as const)
      expect(
        audit(request, input.catalog, (system) => ({
          ...system,
          flow: {
            ...system.flow,
            power_assist: {
              ...system.flow.power_assist!,
              electrical_point: {
                ...system.flow.power_assist!.electrical_point!,
                [field]: 1,
              },
            },
          },
        }))('dispatch'),
      ).toBe('blocked');
    const noInjection = reviseProfile(input, 'combined', (profile) => ({
      ...profile,
      power_assist: { ...profile.power_assist!, injection: undefined },
    }));
    expect(audit(request, noInjection)('operating.power_assist')).toBe('unresolved');
    const limited = reviseProfile(input, 'combined', (profile) => ({
      ...profile,
      passthrough: { ...profile.passthrough!, rms_a: 12 },
    }));
    expect(audit(request, limited)('operating.assist_pass_through')).toBe('blocked');
    const voltage = reviseProfile(input, 'combined', (profile) => ({
      ...profile,
      power_assist: {
        ...profile.power_assist!,
        injection: {
          ...profile.power_assist!.injection!,
          output_voltage_v: { min: 120, max: 126 },
        },
      },
    }));
    expect(audit(request, voltage)('operating.assist_common_output')).toBe('blocked');
  });

  it('holds complete qualification without independent synchronized input fault blocking', () => {
    const request = installed(selected, 2);
    expect(audit(request, input.catalog)('assist-input-fault-isolation')).toBe('satisfied');
    const noIsolation = reviseProfile(input, 'combined', (profile) => ({
      ...profile,
      power_assist: { ...profile.power_assist!, input_fault_isolation: undefined },
    }));
    const held = audit(request, noIsolation);
    expect(held('dispatch')).toBe('satisfied');
    expect(held('assist-output-fault')).toBe('satisfied');
    expect(held('assist-input-fault-isolation')).toBe('unresolved');
    const wrongReturn = reviseProfile(input, 'combined', (profile) => ({
      ...profile,
      power_assist: {
        ...profile.power_assist!,
        input_fault_isolation: {
          ...profile.power_assist!.input_fault_isolation!,
          relationship_ids: ['bypass.ac_line', 'pe.protective_earth'],
        },
      },
    }));
    expect(audit(request, wrongReturn)('assist-input-fault-isolation')).toBe('blocked');
    const noOutput = audit(request, input.catalog, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        power_assist: { ...system.requirements.power_assist!, combined_fault: undefined },
      },
    }));
    expect(noOutput('assist-output-fault')).toBe('unresolved');
    expect(noOutput('assist-input-fault-isolation')).toBe('unresolved');
  });
});
