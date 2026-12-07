import { describe, expect, it } from 'vitest';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { simulateEnergyTrajectory, type OperationalSlice } from '../src/operational-plan.js';
import { missionReference } from './fixtures/mission-design-products.js';
import {
  designHighDutyRequirements,
  designStorageRail,
  designStringProtector,
} from './fixtures/dc-design-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

function fitted(input: DcDesignInput) {
  const design = designDcSystems(input);
  const candidate = design.candidates[0]!;
  if (!('mission' in candidate) || candidate.mission?.version !== 'dc-design-mission.v2')
    throw Error(JSON.stringify({ status: candidate.status, issue: candidate.issue }));
  return { design, candidate, mission: candidate.mission };
}

function recurring(laterDifferentSourceState: boolean, required: boolean) {
  const fixture = missionReference({
    id: 'fictional-projected-cycle',
    horizon_h: laterDifferentSourceState ? 1 : 2,
    initialAboveReserveWh: 800,
    solarBusW: 100,
    repeat: true,
    sustainableRequired: required,
  });
  const [dark, daylight] = fixture.operating_cases.map((point) => ({ ...point, hours: 1 }));
  const directSolar = {
    ...daylight!,
    id: 'solar-offset',
    solar_available_fraction: daylight!.solar_available_fraction! / 2,
  };
  return {
    ...fixture,
    max_design_attempts: 2,
    operating_cases: laterDifferentSourceState
      ? [directSolar, dark!, daylight!]
      : [dark!, daylight!],
    mission: { ...fixture.mission!, repeat: { ...fixture.mission!.repeat!, maximum_cycles: 2 } },
  };
}

describe('E6A exact fitted mission projections', () => {
  it('qualifies a repeatable modeled cycle and binds every point to the same physical installation', () => {
    const { design, candidate, mission } = fitted(recurring(false, true));
    expect(candidate.status).toBe('satisfied');
    expect(mission.repeated_cycle).toMatchObject({
      status: 'satisfied',
      finding: 'repeatable_state_witnessed',
      qualification: {
        status: 'satisfied',
        physical_configuration_digest: candidate.physical_configuration_digest,
      },
    });
    expect(mission.repeated_cycle.storage_cycle_endpoints_wh).toEqual([1280, 1280, 1280]);
    expect(
      mission.repeated_cycle.qualification?.points.every(
        (point) => point.passport_digest && point.path_witness_h !== null,
      ),
    ).toBe(true);
    expect(parseDcDesign(JSON.stringify(design)).result_digest).toBe(design.result_digest);
  }, 300_000);

  it('holds a later different source state even when its modeled cycle ends at equal stored energy', () => {
    const optional = fitted(recurring(true, false));
    expect(optional.mission.finite_duration.status).toBe('satisfied');
    expect(optional.candidate.status).toBe('satisfied');
    expect(optional.mission.repeated_cycle.storage_cycle_endpoints_wh).toEqual([1280, 1280, 1280]);
    expect(optional.mission.repeated_cycle.status).not.toBe('satisfied');
    expect(optional.mission.repeated_cycle.qualification?.points).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          start_h: 1,
          findings: expect.arrayContaining([
            expect.objectContaining({
              id: 'fitted_coincident_directional_envelope',
              status: 'unresolved',
            }),
          ]),
        }),
      ]),
    );
    const required = fitted(recurring(true, true));
    expect(required.candidate.status).not.toBe('satisfied');
    expect(required.candidate.physical_configuration_digest).toBe(
      optional.candidate.physical_configuration_digest,
    );
  }, 300_000);

  it('does not establish source independence when a removal reverses the battery path beyond its fitted witness', () => {
    const fixture = missionReference({
      id: 'fictional-unproved-removal',
      horizon_h: 1,
      initialAboveReserveWh: 800,
      solarBusW: 100,
    });
    const { candidate, mission } = fitted({
      ...fixture,
      max_design_attempts: 2,
      operating_cases: [{ ...fixture.operating_cases[1]!, hours: 1 }],
    });
    expect(candidate.status).toBe('satisfied');
    expect(mission.external_source_dependencies).toEqual([
      expect.objectContaining({
        source_id: 'solar',
        status: 'unresolved',
        first_unserved_without_source_h: null,
        qualification: expect.objectContaining({
          status: 'unresolved',
          physical_configuration_digest: candidate.physical_configuration_digest,
        }),
      }),
    ]);
    expect(mission.runtime.first_unserved.no_charging.kind).toBe('unresolved');
  }, 300_000);

  it('qualifies individual redundant charging sources and retains their joint dependency', () => {
    const fixture = missionReference({
      id: 'fictional-redundant-chargers',
      horizon_h: 4,
      initialAboveReserveWh: 100,
      vehicle: true,
    });
    const auxiliary = designHighDutyRequirements().additional_sources![0]!;
    const { candidate, mission } = fitted({
      ...fixture,
      max_design_attempts: 2,
      additional_sources: [auxiliary],
      operating_cases: [
        {
          ...fixture.operating_cases[1]!,
          hours: 4,
          source_available_w: 62.5,
          additional_source_available_w: { [auxiliary.id]: 62.5 },
          requested_charge_a: 3,
        },
      ],
    });
    expect(candidate.status).toBe('satisfied');
    expect(
      mission.external_source_dependencies.map(({ source_id, status, qualification }) => [
        source_id,
        status,
        qualification.status,
      ]),
      JSON.stringify(
        mission.external_source_dependencies.map(({ source_id, qualification }) => ({
          source_id,
          points: qualification.points.flatMap(({ findings }) => findings),
        })),
      ),
    ).toEqual([
      ['main', 'not_required', 'satisfied'],
      [auxiliary.id, 'not_required', 'satisfied'],
    ]);
    expect(mission.all_external_sources).toMatchObject({
      status: 'required',
      first_unserved_without_source_h: 2,
    });
    expect(mission.all_charging_sources).toMatchObject({
      status: 'required',
      first_unserved_without_source_h: 2,
    });
  }, 300_000);

  it('blocks a fitted mission whose isolated string leaves less than the required reserve without unserved load', () => {
    const fixture = missionReference({
      id: 'fictional-isolated-reserve',
      horizon_h: 2,
      initialAboveReserveWh: 500,
      bankWh: 1200,
    });
    const bank = fixture.fixed_equipment[0]!;
    const point = fixture.operating_cases[0]!;
    const { engineering_verification_history: _history, ...member } = fixture.catalog.find(
      (row) => row.id === bank.component_id,
    )!;
    const assemblyMember = verifySyntheticRecord({
      ...member,
      product_role: 'battery' as const,
      battery: { nominal_capacity_ah: 50, nominal_energy_wh: 1200, chemistry: 'lifepo4' },
      electrical: { nominal_voltage_v: 24 },
      conditional_engineering: {
        kind: 'battery_bank',
        source_ref_id: member.source_refs!.find((source) => source.content_hash)!.id,
        model: (member.part_number ?? member.model)!,
        locator: 'Fictional tested 24 V parallel assembly',
        dc_class_v: 24,
        continuous_discharge_a: 20,
        peak_discharge_a: 40,
        peak_duration_s: 5,
        recommended_charge_a: 20,
        max_series: 1,
        max_parallel: 2,
        combined_supported: false,
        observations: ['Identical members with independently protected strings.'],
      },
    });
    const storageFault = fixture.installation.storage_fault!;
    const { mission } = fitted({
      ...fixture,
      max_design_attempts: 1,
      fixed_equipment: [{ ...bank, assembly: { series_count: 1, parallel_count: 2 } }],
      storage: {
        ...fixture.storage,
        minimum_nominal_energy_wh: 2400,
        initial_soc: 0.6,
        minimum_soc: 0.2,
        assembly: {
          ...fixture.storage.assembly!,
          maximum_units: 2,
          matching: 'required',
          member_fault: storageFault,
          string_fault: storageFault,
          routing: {
            end_lead_length_m: 0.25,
            series_link_length_m: 0.15,
            maximum_string_drop_v: 0.2,
          },
          sharing: [
            {
              available_strings: 2,
              maximum_charge_fraction: 0.65,
              maximum_discharge_fraction: 0.6,
            },
          ],
        },
      },
      catalog: [
        ...new Map(
          [
            ...fixture.catalog,
            assemblyMember,
            designStorageRail(24, 60),
            designStringProtector(24, 10),
          ].map((row) => [row.id, row]),
        ).values(),
      ],
      operating_cases: [
        {
          ...point,
          hours: 2,
          changes: [
            { offset_h: 0.5, active_load_ids: [], unavailable_strings: [2], isolated_strings: [2] },
            { offset_h: 1, unavailable_strings: [], isolated_strings: [] },
          ],
        },
      ],
    });
    expect(mission.finite_duration).toMatchObject({
      complete: true,
      status: 'blocked',
      reserve_wh: 480,
      first_reserve_h: 0.5,
      first_reserve_violation_h: 0.5,
      first_unserved_h: null,
      unserved_wh: 0,
      ending_wh: 215,
    });
  }, 300_000);

  it('keeps the absolute reserve when storage is isolated and grants no energy on reconnection', () => {
    const row = (
      start_h: number,
      end_h: number,
      available_storage_fraction: number,
    ): OperationalSlice => ({
      start_h,
      end_h,
      available_storage_fraction,
      source_bus_w: 0,
      load_bus_w: 0,
      mandatory: 'satisfied',
      causes: [],
      trace: null,
    });
    const trace = simulateEnergyTrajectory([row(0, 1, 1), row(1, 2, 0.5), row(2, 3, 1)], {
      nominal_wh: 2000,
      usable_fraction: 1,
      initial_soc: 0.6,
      minimum_soc: 0.2,
      maximum_soc: 0.8,
      reserve_basis: 'full_usable_storage',
    });
    expect(trace).toMatchObject({
      complete: true,
      reserve_wh: 400,
      first_reserve_h: 1,
      first_reserve_violation_h: 1,
      ending_wh: 200,
      steps: [
        { ending_wh: 1200, reserve_shortfall_wh: 0 },
        { ending_wh: 200, excluded_storage_wh: 1000, reserve_shortfall_wh: 200 },
        { ending_wh: 200, excluded_storage_wh: 0, reserve_shortfall_wh: 200 },
      ],
    });
  });
});
