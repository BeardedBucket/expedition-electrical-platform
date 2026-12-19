import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import { designDcSystems, parseDcDesign } from '../src/dc-system-design.js';
import {
  evaluateInstalledSystem,
  parseEngineeringPassport,
  serializeEngineeringPassport,
} from '../src/engineering-passport.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import { currentAcReference as acReference } from './fixtures/ac-design-products.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

describe('requirements-driven single-phase AC design', () => {
  // Two source admissions, a full physical design, and three receipt replays
  // share this test budget. Concurrent CI regression workers can slow the design.
  it('admits the published AC service when no extra ambient condition is stated', async () => {
    const rows = [
      ['AC output port source', '110 to 125 VAC'],
      ['Single-phase AC service: Equipment role', 'Generator'],
      ['Single-phase AC service: Waveform', 'Pure sine wave'],
      ['Single-phase AC service: Voltage range', '110 to 125 VAC'],
      ['Single-phase AC service: Frequency range', '59 to 61 Hz'],
      ['Single-phase AC service: Continuous real power', '1200 W'],
      ['Single-phase AC service: Continuous apparent power', '1200 VA'],
      ['Single-phase AC service: Continuous RMS current', '10 A'],
      ['Single-phase AC service: Output port', 'source'],
    ] as const;
    const root = await mkdtemp(join(tmpdir(), 'ordinary-ac-service-rating-'));
    try {
      const previous = await prepareHtmlProduct(
        'Plover Generator',
        'PG-24',
        rows,
        'Fictional Plover Supply',
        'metadata',
        'engineering-ingestion-contract.v10',
      );
      expect(previous.bridge.candidate?.component_data.ac_equipment).toBeUndefined();
      const current = await prepareHtmlProduct(
        'Plover Generator',
        'PG-24',
        rows,
        'Fictional Plover Supply',
      );
      expect(current.preparation_revision).toBe('engineering-ingestion-contract.v11');
      const admission = {
        approved_fields: ['ports', 'ac_equipment'],
        product_role: 'other',
        category: 'other',
      } as const;
      const admitted = await admitTestProduct(current, root, {
        ...admission,
        approved_fields: [...admission.approved_fields],
      });
      const narrow = await admitTestProduct(
        await prepareHtmlProduct(
          'Plover Enclosed Generator',
          'PG-25',
          [...rows, ['Single-phase AC service: Ambient temperature', '0 to 10 °C']],
          'Fictional Plover Supply',
        ),
        root,
        { ...admission, approved_fields: [...admission.approved_fields] },
      );
      const candidate = designDcSystems(acReference()).candidates[0]!;
      const fixture = candidate.scenarios?.find(
        ({ recommendation }) =>
          recommendation.options[0]?.passport.input.architecture.power_topology.ac_system?.point
            .source === 'generator',
      )?.recommendation.options[0]?.passport;
      expect(fixture).toBeDefined();
      const baseline = fixture!.input.architecture.power_topology.ac_system!.equipment.find(
        ({ instance_id }) => instance_id === 'ac.generator',
      )!;
      const fitted = (record: ComponentLibraryRecord) =>
        evaluateInstalledSystem(
          JSON.parse(
            JSON.stringify(fixture!.input, (_key, value) =>
              value === baseline.component_id ? record.id : value,
            ),
          ),
          fixture!.component_bindings.map((binding) =>
            binding.record.id === baseline.component_id ? record : binding.record,
          ),
        );
      const exact = fitted(admitted.verified);
      const blocked = fitted(narrow.verified);
      const pending = fitted(admitted.unverified);
      const service = (passport: typeof exact) =>
        passport.decisions.find(({ id }) => id === 'installed-ac:equipment.ac.generator');
      expect(admitted.verified.ac_equipment?.ambient_c).toBeUndefined();
      expect(service(exact)?.status).toBe('satisfied');
      expect(service(blocked)?.status).toBe('blocked');
      expect(service(pending)?.status).toBe('unresolved');
      expect(exact.result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'published_rating_conditions_unstated',
          instance_id: 'ac.generator',
        }),
      );
      expect(exact.result.status).not.toBe('satisfied');
      expect(parseEngineeringPassport(serializeEngineeringPassport(exact))).toEqual(exact);
      captureEngineeringProof('ordinary-ac-service-rating-applicability', {
        unconditioned: admitted.review,
        conditioned: narrow.review,
        pre_change: { revision: previous.preparation_revision, composed_service: false },
        exact,
        blocked,
        pending,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 90_000);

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
