import { describe, expect, it } from 'vitest';
import { designDcSystems, parseDcDesign } from '../src/dc-system-design.js';
import { currentAcReference as acReference } from './fixtures/ac-design-products.js';

describe('requirements-driven single-phase AC design', () => {
  it('blocks conflicting fixed equipment before constructing a physical proposal', () => {
    const fixture = acReference('separate');
    const design = designDcSystems({
      ...fixture,
      ac: {
        ...fixture.ac!,
        fixed_equipment: { combined: 'fixture.aster.e5-combined' },
      },
    });
    expect(design.candidates[0]).toMatchObject({
      status: 'blocked',
      search: { state: 'exhausted' },
    });
  });
  it.each(['combined', 'separate'] as const)(
    'qualifies one integrated fitted %s design',
    (arrangement) => {
      const design = designDcSystems(acReference(arrangement));
      const candidate = design.candidates[0]!;
      const findings =
        'scenarios' in candidate
          ? candidate.scenarios.flatMap((scenario) =>
              scenario.recommendation.options[0]!.passport.decisions.filter(
                (check) => check.status !== 'satisfied',
              ).map((check) => [check.id, check.status]),
            )
          : [];
      expect(
        candidate.status,
        JSON.stringify({
          issue: candidate.issue,
          search:
            'search' in candidate
              ? candidate.search.attempts.map(({ status, issue }) => ({ status, issue }))
              : [],
          findings: [...new Set(findings.map((check) => check.join(' ')))],
          operating:
            'scenarios' in candidate
              ? candidate.scenarios.map((scenario) => ({
                  id: scenario.demand.id,
                  status: scenario.physical_status,
                  dispatch: scenario.dispatch_status,
                  delivered_ac: scenario.demand.ac?.delivered_w,
                  available: scenario.demand.source_dispatch?.map((source) => [
                    source.source_id,
                    source.available_output_w,
                    source.delivered_output_w,
                  ]),
                  charge_a: scenario.charging.battery_charge_a,
                  limit_a: scenario.demand.requested_charge_a,
                  holds: scenario.charging.checks
                    .filter((c) => c.status !== 'satisfied')
                    .map(({ id, status }) => [id, status]),
                }))
              : [],
          energy:
            'energy' in candidate
              ? candidate.energy?.steps.map((step) => ({
                  end: step.ending_wh,
                  unserved: step.unserved_wh,
                  curtailed: step.curtailed_wh,
                }))
              : [],
          solar: candidate.solar?.delivered_energy_wh,
          shortfalls:
            'scenarios' in candidate
              ? candidate.scenarios
                  .filter((scenario) => scenario.shortfall)
                  .map((scenario) => ({
                    id: scenario.demand.interval_id,
                    requested_charge_a: scenario.demand.requested_charge_a,
                    unserved_wh: scenario.demand.unserved_load_wh,
                  }))
              : [],
        }),
      ).toBe('satisfied');
      if (!('ac' in candidate) || !candidate.ac || !('scenarios' in candidate))
        throw Error('Missing fitted AC system');
      expect(candidate.ac.arrangement).toBe(arrangement);
      const inversion = candidate.scenarios.find(
        (scenario) => scenario.demand.ac?.inverter_input_w,
      );
      expect(inversion?.demand.ac).toMatchObject({
        requested_w: 600,
        requested_va: 750,
        load_a: 6.25,
      });
      expect(inversion?.demand.ac?.inverter_input_w).toBeCloseTo(600 / 0.9);
      expect(inversion?.demand.ac?.inverter_input_a).toBeCloseTo(600 / 0.9 / 24);
      expect(
        new Set(candidate.scenarios.map((scenario) => scenario.physical_configuration_digest)).size,
      ).toBe(1);
      const light = candidate.scenarios.find((scenario) => scenario.demand.ac?.requested_w === 120);
      const heavy = candidate.scenarios.find((scenario) => scenario.demand.ac?.requested_w === 720);
      expect(light?.demand.ac?.available_charger_input_w).toBe(960);
      expect(heavy?.demand.ac?.available_charger_input_w).toBe(210);
      expect(light?.demand.ac?.charger_input_w).toBeCloseTo((48 + 8 * 24) / 0.8);
      expect(heavy?.demand.ac?.charger_input_w).toBeCloseTo(210);
      expect(
        heavy?.demand.source_dispatch?.find((source) => source.source_id === 'main')
          ?.delivered_output_w,
      ).toBeCloseTo(72);
      expect(
        inversion?.demand.source_dispatch?.find((source) => source.source_id === 'solar')
          ?.delivered_output_w,
      ).toBeCloseTo(96);
      expect(candidate.ac_energy?.delivered_ac_wh).toBeCloseTo(435.6);
      expect(candidate.ac_energy?.inverter_input_wh).toBeCloseTo(200);
      expect(candidate.ac_energy?.inverter_loss_wh).toBeCloseTo(20);
      const acceptanceChangeHours = (2400 * 0.235 - 480) / (8 * 24 * 0.9);
      const storedAfterCharging = 2400 * 0.235 + (0.88 - acceptanceChangeHours) * 2 * 24 * 0.9;
      expect(candidate.energy.ending_wh).toBeCloseTo(
        storedAfterCharging - ((600 / 0.9 + 24 - 96) * 0.3) / 0.9,
      );
      expect(design.installation_safety).toBe('not_evaluated');
      if (arrangement === 'combined')
        expect(parseDcDesign(JSON.stringify(design)).result_digest).toBe(design.result_digest);
    },
    900_000,
  );
});
