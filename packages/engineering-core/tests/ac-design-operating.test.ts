import { describe, expect, it } from 'vitest';
import { acDemand, acOperatingFlow, planAcPoint } from '../src/ac-design-operating.js';
import type { AcEquipmentProfile } from '../src/ac-design-contracts.js';
import { searchDcDesign } from '../src/dc-system-design-search.js';
import { acFaultQualification } from '../src/installed-circuit.js';
import { acReference } from './fixtures/ac-design-products.js';

const fixture = acReference();
const requirements = fixture.ac!;
const inverter = fixture.catalog.find(
  (record) => record.ac_equipment?.role === 'combined',
)!.ac_equipment!;
const shore = fixture.operating_cases[1]!.ac!;
const autonomous = fixture.operating_cases[2]!.changes![0]!.ac!;
const plan = (equipment: AcEquipmentProfile = inverter) =>
  planAcPoint(requirements, autonomous, 24, equipment, equipment)!;

describe('bounded AC operating envelopes', () => {
  it('distinguishes watts, VA, current, conversion loss and shared-input reduction', () => {
    expect(acDemand(requirements, autonomous)).toEqual({
      real_w: 600,
      apparent_va: 750,
      rms_a: 6.25,
    });
    const inversion = plan();
    expect(inversion.inverter_input_w).toBeCloseTo(600 / 0.9);
    expect(inversion.inverter_input_a).toBeCloseTo(600 / 0.9 / 24);
    expect(inversion.available_charger_output_w).toBe(0);
    const concurrent = planAcPoint(requirements, shore, 24, inverter, inverter)!;
    expect(concurrent.demand).toEqual({ real_w: 720, apparent_va: 870, rms_a: 7.25 });
    expect(concurrent.available_charger_input_w).toBe(9 * 120 - 870);
    expect(concurrent.available_charger_output_w).toBe(168);
    const flow = acOperatingFlow(
      concurrent,
      {
        source_id: 'ac-charger',
        available_input_w: 210,
        available_output_w: 168,
        delivered_input_w: 210,
        delivered_output_w: 168,
        conversion_loss_w: 42,
        curtailed_output_w: 0,
      },
      0,
      0.25,
    );
    expect(flow.external_input_va).toBe(1080);
    expect(flow.external_input_w).toBe(930);
    expect(flow.external_input_a).toBe(9);
    expect(flow.inverter_input_w).toBe(0);
    expect(flow.charger_loss_w).toBe(42);
    const lower = {
      ...requirements,
      sources: {
        ...requirements.sources,
        shore: { ...requirements.sources.shore!, voltage_v: { min: 118, max: 120 } },
      },
    };
    const conservative = planAcPoint(lower, shore, 24, inverter, inverter)!;
    expect(acOperatingFlow(conservative, undefined, 0, 0.25).external_input_a).toBeCloseTo(
      870 / 118,
    );
    expect(conservative.available_charger_input_w).toBe(9 * 118 - 870);
  });

  it('independently rejects excessive watts or VA and retains unknown load PF', () => {
    expect(
      plan({ ...inverter, inversion: { ...inverter.inversion!, real_w: 599 } }).checks.supply,
    ).toBe('blocked');
    expect(
      plan({ ...inverter, inversion: { ...inverter.inversion!, apparent_va: 749 } }).checks.supply,
    ).toBe('blocked');
    const noPf = {
      ...requirements,
      loads: requirements.loads.map(({ power_factor: _, ...load }) => load),
    };
    expect(acDemand(noPf, autonomous)).toBeUndefined();
    const disabled = acOperatingFlow(plan(), undefined, 200, 0.25);
    expect(disabled.unserved_wh).toBeCloseTo(200 * 0.9 * 0.25);
    expect(disabled.delivered_inverter_input_w).toBeCloseTo(600 / 0.9 - 200);
  });

  it('makes known source mismatch adverse and missing reduction evidence unresolved', () => {
    const altered = {
      ...requirements,
      sources: {
        ...requirements.sources,
        shore: { ...requirements.sources.shore!, frequency_hz: { min: 50, max: 50 } },
      },
    };
    expect(planAcPoint(altered, shore, 24, inverter, inverter)?.checks.source_nominal).toBe(
      'blocked',
    );
    const { shared_input_response: _, ...charging } = inverter.charging!;
    expect(
      planAcPoint(requirements, shore, 24, inverter, { ...inverter, charging })?.checks
        .charge_reduction,
    ).toBe('unresolved');
  });

  it('distinguishes unavailable, missing and explicitly disabled charger operation', () => {
    const noGenerator = { ...requirements, sources: { shore: requirements.sources.shore } };
    expect(
      planAcPoint(noGenerator, { ...shore, source: 'generator' }, 24, inverter, inverter),
    ).toBeUndefined();
    const lost = planAcPoint(
      requirements,
      { ...shore, available_sources: [] },
      24,
      inverter,
      inverter,
    )!;
    expect(lost.checks.source_availability).toBe('blocked');
    expect(acOperatingFlow(lost, undefined, 0, 0.25).unserved_wh).toBe(180);
    const disabled = planAcPoint(
      requirements,
      { ...shore, charge_enabled: false },
      24,
      inverter,
      inverter,
    )!;
    expect(disabled.available_charger_output_w).toBe(0);
    expect(acOperatingFlow(disabled, undefined, 0, 0.25).external_input_w).toBe(720);
  });

  it('tries a viable inverter after an initial VA failure and preserves an incomplete bound', () => {
    const low = { ...inverter, inversion: { ...inverter.inversion!, apparent_va: 749 } };
    const search = (budget: number) =>
      searchDcDesign(budget, (choose) => {
        const option = choose(
          'inverter',
          [
            { id: 'limited', rating: low },
            { id: 'suitable', rating: inverter },
          ],
          (entry) => entry.id,
        )!;
        return { status: plan(option.rating).status };
      });
    expect(search(1)).toMatchObject({ status: 'unresolved', search: { state: 'incomplete' } });
    expect(search(2)).toMatchObject({
      status: 'satisfied',
      search: { state: 'qualified', selected: { inverter: 'suitable' } },
    });
  });

  it('keeps timed demand separate and requires duration and recovery', () => {
    const event = {
      kind: 'event' as const,
      real_w: 700,
      apparent_va: 820,
      duration_s: 1,
      minimum_repeat_interval_s: 60,
    };
    const apply = (startup: (typeof requirements.loads)[number]['startup']) =>
      planAcPoint(
        {
          ...requirements,
          loads: requirements.loads.map((load) =>
            load.id === 'service-tool' ? { ...load, startup } : load,
          ),
        },
        { ...autonomous, startup_load_id: 'service-tool' },
        24,
        inverter,
        inverter,
      )!;
    expect(apply(event).checks.startup).toBe('satisfied');
    expect(apply(event).checks.startup_dc_supply).toBe('unresolved');
    expect(apply({ ...event, real_w: 600 }).status).toBe('satisfied');
    expect(apply({ ...event, duration_s: 3 }).checks.startup).toBe('blocked');
    expect(apply({ ...event, minimum_repeat_interval_s: undefined }).checks.startup).toBe(
      'unresolved',
    );
    expect(apply(event).inverter_input_w).toBeCloseTo(600 / 0.9);
  });

  it('applies interruption and total clearing independently to the source loop', () => {
    const application = fixture.catalog.find(
      (record) => record.ac_equipment?.role === 'protection',
    )!.circuit_protection!;
    if (application.kind !== 'breaker') throw Error('Fixture requires a breaker');
    const row = application.applications[0]!;
    const fault = { ...requirements.sources.shore!.fault!, prospective_a: { min: 150, max: 780 } };
    expect(acFaultQualification(row.interruption, fault)).toBe('satisfied');
    expect(acFaultQualification(row.total_clearing, fault)).toBe('blocked');
    expect(acFaultQualification(undefined, fault)).toBe('unresolved');
    expect(acFaultQualification(row.total_clearing, undefined)).toBe('unresolved');
  });
});
