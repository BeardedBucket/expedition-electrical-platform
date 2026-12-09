import { describe, expect, it } from 'vitest';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import type { EngineeringPassport } from '../src/engineering-passport-contracts.js';
import type { InstalledAcSystem } from '../src/ac-design-contracts.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import {
  assignedChargerReference,
  coordinatedSplitReference,
  coordinatedParallelReference,
  limitedGeneratorReference,
  splitAssistReference,
  splitTransientReference,
} from './fixtures/e6d-ac-products.js';

function evaluate(input: DcDesignInput) {
  const result = designDcSystems(input);
  const candidate = result.candidates[0]!;
  const holds = candidate.scenarios?.flatMap((scenario) =>
    scenario.recommendation.options[0]?.passport.decisions
      .filter(({ status }) => status === 'blocked' || status === 'unresolved')
      .map(({ id, status }) => [id, status]),
  );
  return { result, candidate, holds };
}

function replayInstalledAc(
  passport: EngineeringPassport,
  edit: (system: InstalledAcSystem) => InstalledAcSystem,
) {
  const topology = passport.input.architecture.power_topology;
  return evaluateInstalledSystem(
    {
      ...passport.input,
      architecture: {
        ...passport.input.architecture,
        power_topology: { ...topology, ac_system: edit(topology.ac_system!) },
      },
    },
    passport.component_bindings.map(({ record }) => record),
  );
}

describe('practical AC architectures', () => {
  it('clips a fixed L1 charger against coincident L1 duty and restores it on the same fit', () => {
    const { result, candidate, holds } = evaluate(assignedChargerReference('l1_neutral'));
    expect(candidate.status, JSON.stringify({ issue: candidate.issue, holds })).toBe('satisfied');
    const [peak, recovered] = candidate.scenarios!;
    expect(peak!.demand.ac?.split_phase?.charger?.connection).toBe('l1_neutral');
    // Ideal pre-loss currents are 8 A and 4 A. The 3 A request can
    // use only the remaining 2 A of L1 capacity before fitted losses.
    expect(peak!.demand.ac?.charger_input_w).toBeLessThan(240);
    expect(peak!.demand.ac?.charger_input_w).toBeGreaterThan(200);
    expect(peak!.demand.ac?.split_phase?.l1_a.max).toBeCloseTo(10);
    expect(recovered!.demand.ac?.charger_input_w).toBeCloseTo(360);
    expect(parseDcDesign(JSON.stringify(result)).result_digest).toBe(result.result_digest);
    const passport = peak!.recommendation.options[0]!.passport;
    expect(() =>
      replayInstalledAc(passport, (system) => ({
        ...system,
        charger_assignment: 'l2_neutral',
      })),
    ).toThrow(/fitted AC conductor/);
    expect(() =>
      replayInstalledAc(passport, (system) => ({
        ...system,
        leads: system.leads.slice(1),
      })),
    ).toThrow(/conductor|route inventory/);
  }, 300_000);

  it('retains the L2 circuit as a different fixed fit with greater input power', () => {
    const { candidate, holds } = evaluate(assignedChargerReference('l2_neutral'));
    expect(candidate.status, JSON.stringify({ issue: candidate.issue, holds })).toBe('satisfied');
    const ac = candidate.scenarios![0]!.demand.ac!;
    expect(ac.split_phase?.charger?.connection).toBe('l2_neutral');
    expect(ac.charger_input_w).toBeCloseTo(360);
    expect(ac.split_phase?.nominal_neutral_a).toBeCloseTo(1);
  }, 300_000);

  it('accounts for independently supported line-to-line charging on both lines and off neutral', () => {
    const { candidate, holds } = evaluate(assignedChargerReference('l1_l2'));
    expect(candidate.status, JSON.stringify(holds)).toBe('satisfied');
    const actual = candidate.scenarios![0]!.demand.ac!;
    expect(actual.split_phase?.charger?.receiving_v.min).toBeGreaterThan(230);
    expect(actual.split_phase?.nominal_l1_a).toBeCloseTo(9.5);
    expect(actual.split_phase?.nominal_l2_a).toBeCloseTo(5.5);
    expect(actual.split_phase?.nominal_neutral_a).toBeCloseTo(4);
  }, 300_000);

  it('selects an independently supported alternative after rejecting the first permitted input', () => {
    const { candidate, holds } = evaluate(
      assignedChargerReference(undefined, { inputPairs: ['l2_neutral'] }),
    );
    expect(candidate.status, JSON.stringify({ issue: candidate.issue, holds })).toBe('satisfied');
    expect(candidate.scenarios![0]!.demand.ac?.split_phase?.charger?.connection).toBe('l2_neutral');
    expect(candidate.search.attempts.length).toBeGreaterThan(1);
  }, 300_000);

  it('follows combined bypass and autonomous inversion on one physical fit', () => {
    const { candidate, holds } = evaluate(
      assignedChargerReference('l1_neutral', { combined: true }),
    );
    expect(candidate.status, JSON.stringify({ issue: candidate.issue, holds })).toBe('satisfied');
    const [coincident, recovered, inversion] = candidate.scenarios!;
    expect(coincident!.demand.ac?.delivered_w).toBe(1320);
    expect(coincident!.demand.ac?.charger_input_w).toBeGreaterThan(0);
    expect(recovered!.demand.ac?.charger_input_w).toBeGreaterThan(
      coincident!.demand.ac!.charger_input_w,
    );
    expect(inversion!.demand.ac?.delivered_w).toBe(480);
    expect(inversion!.demand.ac?.inverter_input_w).toBeGreaterThan(480 / 0.9);
    const decision = inversion!.recommendation.options[0]!.passport.decisions.find(
      ({ id }) => id === 'installed-ac:transition.scheduled-inversion',
    );
    expect(decision?.status).toBe('satisfied');
    const restrictive = replayInstalledAc(
      inversion!.recommendation.options[0]!.passport,
      (system) => ({
        ...system,
        requirements: {
          ...system.requirements,
          loads: system.requirements.loads.map((load) =>
            load.id === 'line-to-line' ? { ...load, maximum_interruption_ms: 17 } : load,
          ),
        },
      }),
    );
    expect(restrictive.decisions.find(({ id }) => id === decision?.id)?.status).toBe('blocked');
  }, 300_000);

  it('uses L1 supplementation even when L2 has spare external capacity', () => {
    const { candidate, holds } = evaluate(splitAssistReference());
    const flow = candidate.scenarios![0]!.demand.ac!;
    expect(
      flow.power_assist?.split_lines,
      JSON.stringify(candidate.scenarios![0]!.fitted_ac),
    ).toEqual([
      expect.objectContaining({
        line: 'l1',
        external_a: 15,
        supplemental_a: expect.any(Number),
      }),
      expect.objectContaining({ line: 'l2', supplemental_a: 0 }),
    ]);
    expect(flow.power_assist?.inverter_output_w).toBeGreaterThan(600);
    expect(flow.power_assist?.inverter_output_w).toBeLessThan(615);
    expect(flow.inverter_input_w).toBeGreaterThan(600 / 0.9);
    expect(flow.charger_input_w).toBe(0);
    expect(candidate.status, JSON.stringify(holds)).toBe('satisfied');
    const passport = candidate.scenarios![0]!.recommendation.options[0]!.passport;
    const topology = passport.input.architecture.power_topology;
    const ac = topology.ac_system!;
    const fault = ac.automatic_faults!;
    const { assist_output_study: _removedStudy, ...rest } = fault.basis;
    const altered = evaluateInstalledSystem(
      {
        ...passport.input,
        architecture: {
          ...passport.input.architecture,
          power_topology: {
            ...topology,
            ac_system: { ...ac, automatic_faults: { ...fault, basis: rest } },
          },
        },
      },
      passport.component_bindings.map(({ record }) => record),
    );
    const proof = altered.decisions;
    expect(proof.find(({ id }) => id === 'installed-ac:automatic-faults')?.status).not.toBe(
      'satisfied',
    );
  }, 300_000);

  it('accounts for a scheduled native split-phase event and shared recovery between loads', () => {
    const { candidate, holds } = evaluate(splitTransientReference());
    expect(candidate.status, JSON.stringify({ issue: candidate.issue, holds })).toBe('satisfied');
    const increments = candidate.scenarios!.filter(({ demand }) => demand.ac?.requested_w === 1020);
    expect(increments).toHaveLength(2);
    expect(increments.reduce((sum, scenario) => sum + scenario.demand.hours * 60, 0)).toBeCloseTo(
      120 / 3600,
    );
    const moved = replayInstalledAc(
      increments[0]!.recommendation.options[0]!.passport,
      (system) => {
        const fitted = system.fitted_operating!;
        const event = fitted.scheduled_event!;
        return {
          ...system,
          fitted_operating: {
            ...fitted,
            scheduled_event: { ...event, start_h: event.start_h + 0.005 },
          },
        };
      },
    );
    expect(moved.decisions.find(({ id }) => id === 'installed-ac:fitted-energy')?.status).toBe(
      'blocked',
    );
    const held = evaluate(splitTransientReference(40));
    expect(held.candidate.status).not.toBe('satisfied');
  }, 300_000);

  it('retains two separately wired DC inverter loads and distinct line duties', () => {
    const { candidate, holds } = evaluate(coordinatedSplitReference());
    const scenario = candidate.scenarios?.[0];
    const units = scenario?.demand.ac?.coordinated_inverters;
    expect(
      units,
      JSON.stringify({ issue: candidate.issue, holds, ac: scenario?.fitted_ac }),
    ).toHaveLength(2);
    expect(candidate.status, JSON.stringify(holds)).toBe('satisfied');
    expect(units![0]?.ac_output_w).toBeGreaterThan(600);
    expect(units![1]?.ac_output_w).toBeGreaterThan(360);
    expect(units![0]?.ac_output_a).toBeGreaterThan(units![1]!.ac_output_a);
    expect(candidate.fitted_inventory?.equipment.map(({ instance_id }) => instance_id)).toEqual(
      expect.arrayContaining(['ac.inverter', 'ac.inverter.secondary', 'ac.coordination-link']),
    );
    const passport = scenario!.recommendation.options[0]!.passport;
    expect(() =>
      replayInstalledAc(passport, (system) => ({
        ...system,
        equipment: system.equipment.filter(
          ({ instance_id }) => instance_id !== 'ac.inverter.secondary',
        ),
      })),
    ).toThrow(/equipment identities/);
    const altered = replayInstalledAc(passport, (system) => ({
      ...system,
      flow: {
        ...system.flow,
        coordinated_inverters: system.flow.coordinated_inverters!.map((unit) => ({
          ...unit,
          ac_output_a: 4,
        })),
      },
    }));
    expect(altered.decisions.find(({ id }) => id === 'installed-ac:dispatch')?.status).toBe(
      'blocked',
    );
    const unavailable = evaluate(coordinatedSplitReference(false));
    expect(unavailable.candidate.status).not.toBe('satisfied');
  }, 300_000);

  it('uses the published unequal normal shares and holds an unsupported parallel fault response', () => {
    const { candidate } = evaluate(coordinatedParallelReference());
    const scenario = candidate.scenarios![0]!;
    const units = scenario.demand.ac?.coordinated_inverters;
    expect(units, JSON.stringify(scenario.fitted_ac)).toHaveLength(2);
    expect(
      units![0]!.ac_output_a / units!.reduce((sum, unit) => sum + unit.ac_output_a, 0),
    ).toBeCloseTo(0.6);
    expect(
      scenario.recommendation.options[0]!.passport.decisions.find(
        ({ id }) => id === 'installed-ac:coordination-fault-response',
      )?.status,
    ).toBe('unresolved');
  }, 300_000);

  it('qualifies explicitly supported L1-only generator charging and holds an unsupported bypass mode', () => {
    const { candidate, holds } = evaluate(limitedGeneratorReference());
    expect(candidate.status, JSON.stringify(holds)).toBe('satisfied');
    const source = candidate.scenarios![0]!.demand.ac!;
    expect(source.split_phase?.l2_a.max).toBe(0);
    expect(source.delivered_w).toBe(840);
    expect(evaluate(limitedGeneratorReference(false)).candidate.status).not.toBe('satisfied');
  }, 300_000);

  it('withholds a clipped charging configuration without applicable charge-control authority', () => {
    const { candidate } = evaluate(
      assignedChargerReference('l1_neutral', { missingControl: true }),
    );
    expect(candidate.status).toBe('unresolved');
  }, 300_000);
});
