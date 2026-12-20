import { describe, expect, it } from 'vitest';
import { designDcSystems, parseDcDesign } from '../src/dc-system-design.js';
import type { DcDesignInput } from '../src/dc-system-design.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { missionAcReference, missionReference } from './fixtures/mission-design-products.js';
import { designConverter } from './fixtures/dc-design-products.js';

const fitted = (input: DcDesignInput) => {
  const artifact = designDcSystems(input);
  const candidate = artifact.candidates[0]!;
  if (
    !('mission' in candidate) ||
    candidate.mission?.version !== 'dc-design-mission.v2' ||
    !('scenarios' in candidate)
  )
    throw Error(
      JSON.stringify({
        status: candidate.status,
        issue: candidate.issue,
        attempts: candidate.search.attempts.map((a) => [a.status, a.issue]),
        pending: candidate.search.pending.length,
      }),
    );
  return { artifact, candidate, mission: candidate.mission };
};

function findings(input: ReturnType<typeof fitted>['candidate']) {
  return [
    ...new Map(
      input.scenarios.flatMap((scenario) =>
        scenario.recommendation.options[0]!.passport.decisions.filter(
          (decision) =>
            decision.status !== 'satisfied' && decision.code !== 'project_default_missing',
        ).map((d) => [d.id, [d.id, d.status, d.inputs, d.message]]),
      ),
    ).values(),
  ];
}

it('attributes missing scheduled load power to the selected conversion route', () => {
  const original = missionReference({
    id: 'fictional-converter-hold',
    horizon_h: 1,
    initialAboveReserveWh: 800,
  });
  const {
    efficiency_fraction: _,
    engineering_verification_history: _verification,
    ...published
  } = designConverter(24, 12, 'dc_to_dc_conversion');
  const converter = verifySyntheticRecord(published);
  const result = designDcSystems({
    ...original,
    loads: original.loads.map((load) => ({ ...load, voltage_v: 12 })),
    fixed_equipment: [
      ...original.fixed_equipment,
      { role: 'conversion', load_id: original.loads[0]!.id, component_id: converter.id },
    ],
    catalog: [...original.catalog.filter((record) => record.id !== converter.id), converter],
  });
  const candidate = result.candidates[0]!;
  expect(candidate).toMatchObject({
    status: 'unresolved',
    energy: {
      complete: false,
      causes: [
        {
          code: 'manufacturer_fact_missing',
          subject: converter.id,
          input: 'path.loaded_efficiency_fraction',
        },
      ],
    },
  });
  expect(parseDcDesign(JSON.stringify(result)).result_digest).toBe(result.result_digest);
});

it('evaluates an advisory storage margin on compatible fitted missions with different capacity', () => {
  const fixture = missionReference({
    id: 'fictional-storage-capacity-advice',
    horizon_h: 2,
    initialAboveReserveWh: 800,
  });
  const basis = {
    version: 'storage-reserve-margin.v1',
    assumption_id: fixture.installation.assumption_id,
    required_above_reserve_wh: 500,
    preference: { method: 'add_to_demand', fraction: 0.2 },
  } as const;
  const output = fitted({
    ...fixture,
    storage: { ...fixture.storage, reserve_margin: basis },
  });
  const { artifact, candidate } = output;
  captureEngineeringProof('e8-v24-storage-reserve-margin', artifact);
  expect(artifact.schema_version).toBe('dc-system-design-result.v24');
  expect(candidate.status).toBe('satisfied');
  const margin = candidate.storage_reserve_margin!;
  expect(margin).toMatchObject({
    unit: 'Wh',
    recommendation: 'within_preference',
    preferred_capacity: 600,
    mandatory_absolute_reserve_wh: candidate.energy.reserve_wh,
  });
  const narrowed = fitted({
    ...fixture,
    storage: {
      ...fixture.storage,
      maximum_soc: (margin.mandatory_absolute_reserve_wh! + 550) / margin.usable_storage_wh!,
      initial_soc: (margin.mandatory_absolute_reserve_wh! + 520) / margin.usable_storage_wh!,
      reserve_margin: basis,
    },
  });
  expect(narrowed.candidate.status).toBe('satisfied');
  expect(narrowed.candidate.storage_reserve_margin).toMatchObject({
    recommendation: 'limited_headroom',
    mandatory_absolute_reserve_wh: candidate.energy.reserve_wh,
  });
  expect(parseDcDesign(JSON.stringify(artifact)).result_digest).toBe(artifact.result_digest);
}, 90_000);

describe('E6A fitted mission adequacy', () => {
  it('fits battery and DC distribution without any charging equipment', () => {
    const { artifact, candidate, mission } = fitted(
      missionReference({ id: 'fictional-battery-only', horizon_h: 6, initialAboveReserveWh: 800 }),
    );
    expect(mission.finite_duration.status).toBe('satisfied');
    expect(mission.finite_duration.ending_above_reserve_wh).toBeCloseTo(500);
    expect(mission.external_source_dependencies).toEqual([]);
    expect(candidate.scenarios[0]!.demand.source_dispatch).toEqual([]);
    expect(candidate.status, JSON.stringify(findings(candidate))).toBe('satisfied');
    expect(parseDcDesign(JSON.stringify(artifact)).result_digest).toBe(artifact.result_digest);
    expect(artifact.mission_recommendation?.[0]).toMatchObject({
      electrical_capability: 'satisfied',
      finite_duration: 'satisfied',
    });
  }, 300_000);

  it('A: qualifies finite solar-offset trips and retains chronological depletion', () => {
    const result = (horizon_h: number, sustainableRequired = false) =>
      fitted(
        missionReference({
          id: 'fictional-solar-offset',
          horizon_h,
          initialAboveReserveWh: 3000,
          solarBusW: 50,
          repeat: true,
          sustainableRequired,
        }),
      );
    const three = result(72);
    const four = result(96);
    const extended = result(132);
    const recurring = result(72, true);
    expect(three.candidate.status, JSON.stringify(findings(three.candidate))).toBe('satisfied');
    expect(four.candidate.status).toBe('satisfied');
    expect(extended.mission.finite_duration.status).toBe('blocked');
    expect(extended.mission.finite_duration.first_unserved_h).toBeCloseTo(120);
    expect(recurring.mission.repeated_cycle.status).toBe('blocked');
    expect(extended.candidate.status).not.toBe('satisfied');
    expect(recurring.candidate.status).not.toBe('satisfied');
    expect(three.mission.finite_duration.ending_above_reserve_wh).toBeCloseTo(1200);
    expect(four.mission.finite_duration.ending_above_reserve_wh).toBeCloseTo(600);
    expect(three.mission.advisories).toContain('recurring_generation_does_not_replenish_storage');
    expect(three.mission.runtime.reserve.with_charging.kind).toBe('established');
    expect(three.mission.runtime.reserve.with_charging.hours).toBeCloseTo(108);
    expect(three.mission.runtime.reserve.no_charging.kind).toBe('established');
    expect(three.mission.runtime.reserve.no_charging.hours).toBeCloseTo(60);
    expect(three.mission.runtime.reserve.extension_h).toBeCloseTo(48);
    expect(three.mission.runtime.first_unserved.with_charging.hours).toBeCloseTo(120);
    expect(three.mission.runtime.first_unserved.no_charging.hours).toBeCloseTo(60);
    expect(three.mission.runtime.first_unserved.extension_h).toBeCloseTo(60);
    expect(three.mission.runtime.with_charging_qualification.status).toBe('satisfied');
    expect(three.mission.runtime.no_charging_qualification.status).toBe('satisfied');
    expect(
      [three, four, extended, recurring].map(
        (entry) => entry.candidate.physical_configuration_digest,
      ),
    ).toEqual(
      [three, three, three, three].map((entry) => entry.candidate.physical_configuration_digest),
    );
  }, 900_000);

  it('B: caps actual delivery at the fixed bank limit and credits qualified concurrent solar', () => {
    const result = (batteryA: number, daytime: boolean) => {
      const fixture = missionReference({
        id: 'fictional-discharge-limit',
        horizon_h: daytime ? 12 : 4,
        initialAboveReserveWh: 3000,
        solarBusW: 50,
        loadW: 100,
        batteryA,
      });
      const point = fixture.operating_cases[daytime ? 1 : 0]!;
      return fitted({
        ...fixture,
        operating_cases: [
          daytime
            ? {
                ...point,
                changes: [
                  { offset_h: 4, active_load_ids: [], solar_available_fraction: 200 / (400 * 0.8) },
                ],
              }
            : point,
        ],
      });
    };
    const tooSmall = result(2, true);
    const supportedDay = result(3, true);
    const unsupportedNight = result(3, false);
    expect(
      tooSmall.mission.electrical_capability,
      JSON.stringify(findings(tooSmall.candidate)),
    ).toBe('blocked');
    const interval = tooSmall.mission.finite_duration.intervals[0]!;
    expect(interval.battery_discharge?.requested_bus_w).toBeCloseTo(50);
    expect(interval.battery_discharge?.delivered_bus_w).toBeCloseTo(47);
    expect(interval.unserved_wh).toBeCloseTo(12);
    expect(interval.battery_delta_wh).toBeCloseTo(-188);
    expect(interval.delivery_basis).toBe('diagnostic_partial_supply_bound');
    expect(tooSmall.mission.finite_duration.sources[0]?.available_bus_wh).toBeCloseTo(1800);
    expect(supportedDay.candidate.status, JSON.stringify(findings(supportedDay.candidate))).toBe(
      'satisfied',
    );
    expect(unsupportedNight.mission.finite_duration.status).toBe('blocked');
  }, 900_000);

  it('C: detects the overnight shortfall before sufficient daily solar arrives', () => {
    const result = (initialAboveReserveWh: number) =>
      fitted(
        missionReference({
          id: 'fictional-overnight',
          horizon_h: 24,
          initialAboveReserveWh,
          solarBusW: 200,
          loadW: 100,
          bankWh: initialAboveReserveWh === 800 ? 1200 : 4800,
        }),
      );
    const short = result(800);
    expect(short.mission.finite_duration.status).toBe('blocked');
    expect(short.mission.finite_duration.first_reserve_h).toBeCloseTo(8);
    expect(short.mission.finite_duration.first_unserved_h).toBeCloseTo(8);
    expect(short.mission.finite_duration.unserved_duration_h).toBeCloseTo(4);
    expect(
      short.mission.finite_duration.complete && short.mission.finite_duration.unserved_wh,
    ).toBeCloseTo(400);
    expect(short.mission.finite_duration.sources[0]?.available_bus_wh).toBeCloseTo(2400);
    expect(short.mission.finite_duration.sources[0]?.curtailed_bus_wh).toBeCloseTo(360);
    const enough = result(1300);
    expect(enough.candidate.status, JSON.stringify(findings(enough.candidate))).toBe('satisfied');
  }, 900_000);

  it('D: fits shore charging without an inverter and distinguishes shore availability', () => {
    const connected = fitted(missionAcReference('shore-charge'));
    expect(connected.candidate.status, JSON.stringify(findings(connected.candidate))).toBe(
      'satisfied',
    );
    expect(connected.mission.external_source_dependencies).toContainEqual(
      expect.objectContaining({ source_id: 'shore', status: 'required' }),
    );
    const disconnected = fitted(missionAcReference('shore-charge', 'disconnected'));
    expect(disconnected.mission.finite_duration.status).toBe('blocked');
    expect(disconnected.mission.finite_duration.first_unserved_h).toBeCloseTo(2);
    expect(disconnected.candidate.physical_configuration_digest).toBe(
      connected.candidate.physical_configuration_digest,
    );
    const unknown = fitted(missionAcReference('shore-charge', 'unknown'));
    expect(unknown.mission.finite_duration.status).toBe('unresolved');
    expect(unknown.candidate.status).toBe('unresolved');
  }, 900_000);

  it('qualifies vehicle charging and bounds runtime when recurrence is unestablished', () => {
    const { candidate, mission } = fitted(
      missionReference({
        id: 'fictional-vehicle-mission',
        horizon_h: 18,
        initialAboveReserveWh: 850,
        vehicle: true,
      }),
    );
    expect(candidate.status, JSON.stringify(findings(candidate))).toBe('satisfied');
    expect(mission.repeated_cycle.status).toBe('not_requested');
    expect(mission.runtime.reserve.with_charging).toEqual({
      kind: 'modeled_lower_bound',
      hours: 18,
    });
    expect(mission.external_source_dependencies).toContainEqual(
      expect.objectContaining({ source_id: 'main', status: 'required' }),
    );
  }, 300_000);

  it('retains unresolved battery evidence and gives no unsupported discharge credit', () => {
    const input = missionReference({
      id: 'fictional-unestablished-battery',
      horizon_h: 1,
      initialAboveReserveWh: 800,
    });
    const output = fitted({
      ...input,
      catalog: input.catalog.map((record) => {
        if (!record.battery_discharge_service) return record;
        const {
          battery_discharge_service: _service,
          engineering_verification_history: _verification,
          ...body
        } = record;
        return verifySyntheticRecord(body);
      }),
    });
    expect(output.mission.electrical_capability).toBe('unresolved');
    expect(output.mission.finite_duration.status).toBe('unresolved');
    expect(
      output.mission.finite_duration.complete && output.mission.finite_duration.delivered_wh,
    ).toBe(0);
    expect(output.mission.runtime.reserve.with_charging.kind).toBe('unresolved');
    expect(output.candidate.scenarios[0]?.recommendation.options[0]?.passport.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'mission-battery-discharge:storage', status: 'unresolved' }),
        expect.objectContaining({ id: 'mission-delivery:storage', status: 'unresolved' }),
      ]),
    );
  }, 300_000);

  it('limits a mission without declared recurrence to the supplied schedule', () => {
    const result = fitted(
      missionReference({
        id: 'fictional-unscheduled-extension',
        horizon_h: 30,
        initialAboveReserveWh: 3000,
      }),
    );
    expect(result.mission.finite_duration.status).toBe('unresolved');
    expect(result.mission.finite_duration.horizon_h).toBe(24);
    expect(result.mission.runtime.reserve.with_charging).toEqual({
      kind: 'modeled_lower_bound',
      hours: 24,
    });
  }, 300_000);

  it('retains an unevaluated alternative and selects it when the search budget permits', () => {
    const source = missionAcReference('generator-assisted');
    const fixture: DcDesignInput = {
      ...source,
      catalog: source.catalog.filter((record) => record.ac_equipment?.role !== 'combined'),
      ac: {
        ...source.ac!,
        arrangements: ['combined', 'separate'],
        conversion: { inverter: true, charger: true },
        loads: [
          {
            id: 'ac-fan',
            running_w: 120,
            power_factor: 1,
            lead_length_m: 1,
            startup: { kind: 'steady_only' },
            operating_voltage_v: { min: 110, max: 126 },
            operating_frequency_hz: { min: 59, max: 61 },
          },
        ],
      },
      operating_cases: source.operating_cases.map((row) => ({
        ...row,
        ac: { ...row.ac!, active_load_ids: ['ac-fan'] },
      })),
      max_design_attempts: 1,
    };
    const bounded = designDcSystems(fixture).candidates[0]!;
    expect(bounded.search.state).toBe('incomplete');
    expect(bounded.status).toBe('unresolved');
    const completed = fitted({ ...fixture, max_design_attempts: 2 });
    expect(completed.candidate.status, JSON.stringify(findings(completed.candidate))).toBe(
      'satisfied',
    );
    expect(completed.candidate.ac?.arrangement).toBe('separate');
  }, 300_000);

  it.each(['inverter', 'shore-service', 'generator-assisted'] as const)(
    'fits the optional AC inventory for %s',
    (mode) => {
      const output = fitted(missionAcReference(mode));
      expect(output.candidate.status, JSON.stringify(findings(output.candidate))).toBe('satisfied');
      const roles = output.candidate.ac?.equipment.map((row) => row.instance_id);
      expect(roles?.includes('ac.inverter')).toBe(mode === 'inverter');
      expect(roles?.includes('ac.charger')).toBe(mode === 'generator-assisted');
      expect(roles?.includes('ac.generator')).toBe(mode === 'generator-assisted');
      if (mode === 'shore-service') {
        expect(output.mission.all_charging_sources).toMatchObject({
          status: 'not_required',
          qualification: { status: 'satisfied' },
        });
        expect(output.mission.all_external_sources).toMatchObject({
          status: 'required',
          first_unserved_without_source_h: 0,
        });
        expect(output.mission.runtime.first_unserved.no_charging).toEqual({
          kind: 'modeled_lower_bound',
          hours: 4,
        });
      }
      if (mode === 'generator-assisted')
        expect(output.mission.external_source_dependencies).toContainEqual(
          expect.objectContaining({ source_id: 'generator', status: 'required' }),
        );
    },
    300_000,
  );
});
