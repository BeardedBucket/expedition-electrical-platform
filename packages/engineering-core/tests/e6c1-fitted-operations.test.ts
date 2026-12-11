import { describe, expect, it } from 'vitest';
import {
  designHistoricalDcSystems as designDcSystems,
  evaluateHistoricalInstalledSystem as evaluateInstalledSystem,
} from './fixtures/historical-operating-evaluation.js';
import { parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { proposeDcDispatch } from '../src/dc-system-design-operating.js';
import {
  solveFittedAcSeries,
  solveFittedDcRadial,
  solveFittedDcSeries,
} from '../src/fitted-operating-losses.js';
import { missionAcReference, missionReference } from './fixtures/mission-design-products.js';
import { currentAcReference, elevatedStartupReference } from './fixtures/ac-design-products.js';
import type { WholeSystemEvaluationInput } from '../src/engineering-passport-contracts.js';
import { revisedFixture, sharedInverterReference } from './fixtures/parallel-conductor-products.js';

const range = (min: number, max: number) => ({ min, max });
const path = {
  positive: [{ id: 'out', conductor_ohm: 0.004, contact_ohm: 0.001, maximum_current_a: 55 }],
  return: [{ id: 'return', conductor_ohm: 0.004, contact_ohm: 0.001, maximum_current_a: 55 }],
  passive_ohm: 0,
};

export function lossSensitiveReference(): DcDesignInput {
  const base = missionReference({
    id: 'fictional-fitted-loss-mission',
    horizon_h: 1,
    initialAboveReserveWh: 50.1,
  });
  const passive_contacts = base.catalog.flatMap((record) =>
    (record.conductive_relationships ?? []).map(({ id }) => ({
      component_id: record.id,
      relationship_id: id,
      resistance_ohm: 0.00025,
    })),
  );
  return {
    ...base,
    schema_version: 'dc-system-design.v13',
    max_design_attempts: 1,
    fitted_operation: {
      assumption_id: base.installation.assumption_id,
      field_contacts: [
        {
          mating_family: 'fictional compression terminal',
          material: 'copper',
          resistance_ohm: 0.0005,
        },
      ],
      passive_contacts,
      dc_loads: base.loads.map(({ id }) => ({
        load_id: id,
        behaviour: 'constant_power',
        voltage_v: range(23, 25),
      })),
    },
  };
}

export function lossBasis(base: DcDesignInput): NonNullable<DcDesignInput['fitted_operation']> {
  return {
    assumption_id: base.installation.assumption_id,
    field_contacts: [
      {
        mating_family: 'fictional compression terminal',
        material: 'copper',
        resistance_ohm: 0.0005,
      },
    ],
    passive_contacts: base.catalog.flatMap((record) =>
      (record.conductive_relationships ?? []).map(({ id }) => ({
        component_id: record.id,
        relationship_id: id,
        resistance_ohm: 0.00025,
      })),
    ),
    ac_cables: base.cables
      .filter(({ cable }) => cable.ac_impedance_ohm_per_m !== undefined)
      .map(({ id, cable }) => ({
        cable_id: id,
        real_resistance_ohm_per_m: cable.ac_impedance_ohm_per_m! * 0.6,
      })),
    dc_loads: base.loads.map(({ id, voltage_v }) => ({
      load_id: id,
      behaviour: 'constant_power',
      voltage_v: range(voltage_v - 1, voltage_v + 1),
    })),
  };
}

export function shoreFittedReference(passthroughW = 620): DcDesignInput {
  const { solar: _pv, source: _vehicle, ...base } = currentAcReference('combined');
  const ac = base.ac!;
  const storage = base.storage;
  const record = base.catalog.find((row) => row.ac_equipment?.role === 'combined')!;
  const profile = record.ac_equipment!;
  const installed = revisedFixture(record, {
    ac_equipment: {
      ...profile,
      passthrough: { ...profile.passthrough!, real_w: passthroughW },
      shared_input: { ...profile.shared_input!, real_w: 710 },
    },
  });
  const input: DcDesignInput = {
    ...base,
    id: 'fictional-loss-inclusive-shore-pass-through',
    schema_version: 'dc-system-design.v13',
    mission: { horizon_h: 0.25 },
    max_design_attempts: 1,
    loads: base.loads.filter(({ id }) => id === 'auxiliary-drive'),
    installation: {
      ...base.installation,
      converter_faults: base.installation.converter_faults?.filter(
        ({ load_id }) => load_id === 'auxiliary-drive',
      ),
    },
    catalog: base.catalog.map((row) => (row.id === record.id ? installed : row)),
    ac: {
      ...ac,
      sources: { shore: ac.sources.shore! },
      autonomous_required: false,
      conversion: { inverter: true, charger: true },
      loads: ac.loads.filter(({ id }) => id === 'service-tool'),
    },
    storage: {
      ...storage,
      initial_soc: 0.3,
      acceptance: [{ lower_soc: 0.1, upper_soc: 0.8, max_current_a: 8 }],
    },
    operating_cases: [
      {
        id: 'shore-with-service-and-charge',
        hours: 0.25,
        active_load_ids: ['auxiliary-drive'],
        requested_charge_a: 8,
        ac: {
          source: 'shore',
          available_sources: ['shore'],
          active_load_ids: ['service-tool'],
          charge_enabled: true,
        },
      },
    ],
  };
  return {
    ...input,
    fitted_operation: { ...lossBasis(input), matched_storage_voltage: 'confirmed' },
  };
}

describe('E6C1 fitted operating power', () => {
  it('qualifies fitted shore pass-through and reduces charging at the combined real-power limit', () => {
    const input = shoreFittedReference();
    const candidate = designDcSystems(input).candidates[0]!;
    const point = candidate.scenarios?.[0];
    const findings = point?.recommendation.options[0]?.passport.decisions
      .filter(({ code, status }) => status !== 'satisfied' && code !== 'project_default_missing')
      .map(({ id, status, inputs }) => [id, status, id.includes('fitted') ? inputs : null]);
    expect(candidate.status, JSON.stringify({ issue: candidate.issue, findings })).toBe(
      'satisfied',
    );
    const flow = point!.demand.ac!;
    const fit = point!.fitted_ac;
    if (!fit || !('boundaries' in fit) || !fit.boundaries?.shared || !fit.boundaries.passthrough)
      throw new Error('Missing independent AC boundary witnesses');
    const check = fit.boundaries;
    // The installed fictional copper and contacts sum to 48.4 mΩ from
    // the combined input to the outlet and 11.7 mΩ from shore to that input.
    // The declared 4 V maximum drop establishes the 116 V current basis.
    const passLoss = (750 / 116) ** 2 * 0.0484;
    const charge = 710 - 600 - passLoss;
    const sourceLoss = ((750 + charge) / 116) ** 2 * 0.0117;
    expect(flow.charger_input_w).toBeCloseTo(charge, 4);
    expect(flow.available_charger_input_w).toBeCloseTo(charge, 4);
    expect(check.shared!.real_w).toBeCloseTo(710, 4);
    expect(check.passthrough!.real_w).toBeCloseTo(600 + passLoss, 8);
    expect(flow.external_input_w).toBeCloseTo(710 + sourceLoss, 4);
    const independentlySummedLoss = fit.sections!.reduce(
      (sum, section) =>
        sum +
        section.conductor_loss_upper_w +
        section.contact_loss_upper_w +
        section.passive_loss_upper_w,
      0,
    );
    expect(flow.external_input_w).toBeCloseTo(
      600 + flow.charger_input_w + independentlySummedLoss,
      8,
    );
    const charger = input.catalog.find((row) => row.ac_equipment?.role === 'combined')!
      .ac_equipment!.charging!;
    expect(flow.charger_output_w).toBeCloseTo(flow.charger_input_w * charger.efficiency, 8);
    expect(point!.demand.battery_current_a).toBeLessThan(0);
    expect(candidate.fitted_energy?.[0]?.battery_charge_terminal_wh).toBeCloseTo(15.57057, 4);
    expect(candidate.fitted_energy?.[0]?.battery_delta_wh).toBeCloseTo(14.01351, 4);
    expect(candidate.fitted_energy?.[0]?.balance_status).toBe('satisfied');
  }, 300_000);

  it('withholds a nominally sufficient pass-through whose fitted real-loss bound crosses its limit', () => {
    const candidate = designDcSystems(shoreFittedReference(600)).candidates[0]!;
    const point = candidate.scenarios?.[0];
    expect(candidate.status).not.toBe('satisfied');
    expect(
      point?.recommendation.options[0]?.passport.decisions.find(
        ({ id }) => id === 'installed-ac:operating.fitted_passthrough_duty',
      )?.status,
    ).toBe('unresolved');
  }, 300_000);
  it('conserves sending, receiving and separately identified circuit power', () => {
    const proof = solveFittedDcSeries(
      24,
      { behaviour: 'constant_power', value: 1175, voltage_v: range(23, 25) },
      path,
    );
    expect(proof).toMatchObject({
      status: 'satisfied',
      current_a: 50,
      sending_w: 1200,
      receiving_v: 23.5,
      receiving_w: 1175,
      conductor_loss_w: 20,
      contact_loss_w: 5,
    });
  });

  it('aggregates coincident branch currents once and solves the remote net direction', () => {
    const except = { ...path, passive_ohm: 0 };
    const wires = [
      { id: 'feeder', from: 'bank', to: 'bus', sections: [{ id: 'feeder', path: except }] },
      { id: 'one', from: 'bus', to: 'one', sections: [{ id: 'one', path: except }] },
      { id: 'two', from: 'bus', to: 'two', sections: [{ id: 'two', path: except }] },
    ];
    const loads = (left: number, right: number) => [
      {
        id: 'one',
        demand: { behaviour: 'constant_current' as const, value: left, voltage_v: range(22, 26) },
      },
      {
        id: 'two',
        demand: { behaviour: 'constant_current' as const, value: right, voltage_v: range(22, 26) },
      },
    ];
    const forward = solveFittedDcRadial({ id: 'bank', voltage_v: 24 }, wires, loads(5, 7));
    expect(forward.circuits?.find(({ id }) => id === 'feeder')).toMatchObject({
      current_a: 12,
      conductor_loss_w: expect.closeTo(1.152, 10),
    });
    const reverse = solveFittedDcRadial({ id: 'bank', voltage_v: 24 }, wires, loads(5, -7));
    expect(reverse.circuits?.find(({ id }) => id === 'feeder')).toMatchObject({
      current_a: -2,
      conductor_loss_w: expect.closeTo(0.032, 10),
    });
    expect(reverse.balance_error_w).toBeCloseTo(0, 9);
  });

  it('blocks a branch above its current limit at the solved voltage', () => {
    const result = solveFittedDcSeries(
      24,
      { behaviour: 'constant_power', value: 1175, voltage_v: range(23, 25) },
      {
        ...path,
        positive: [{ ...path.positive[0]!, maximum_current_a: 49.5 }],
      },
    );
    // Nominal-voltage sizing gives 48.96 A, whereas the loaded terminal draws 50 A.
    expect(result).toMatchObject({ status: 'blocked', current_a: 50 });
  });

  it('retains unresolved operation at the constant-power collapse boundary', () => {
    const result = solveFittedDcRadial(
      { id: 'root', voltage_v: 24 },
      [
        {
          id: 'branch',
          from: 'root',
          to: 'receiving',
          sections: [{ id: 'wire', path }],
        },
      ],
      [
        {
          id: 'receiving',
          demand: { behaviour: 'constant_power', value: 14400, voltage_v: range(1, 24) },
        },
      ],
    );
    // P = V²/(4R) is the critical point, where the near-open-circuit iteration
    // converges too slowly to establish a qualified result within the fixed budget.
    expect(result).toMatchObject({
      status: 'unresolved',
      reason: 'radial_voltage_iteration_did_not_converge',
    });
  });

  it('uses real AC resistance and RMS current separately from impedance magnitude', () => {
    const base = {
      sending_v: 120,
      real_w: 600,
      apparent_va: 750,
      impedance_magnitude_ohm: 0.4,
      voltage_v: range(110, 130),
    };
    expect(solveFittedAcSeries(base).status).toBe('unresolved');
    expect(solveFittedAcSeries({ ...base, real_resistance_ohm: 0.5 }).status).toBe('blocked');
    const result = solveFittedAcSeries({ ...base, real_resistance_ohm: 0.2 });
    expect(result.status).toBe('satisfied');
    expect(result.real_loss_upper_w).toBeCloseTo(0.2 * (750 / ((120 + Math.sqrt(13200)) / 2)) ** 2);
  });

  it('integrates fitted line and neutral losses through the real inverter input and installed audit', () => {
    const base = missionAcReference('inverter');
    const result = designDcSystems({
      ...base,
      schema_version: 'dc-system-design.v13',
      mission: { horizon_h: 1 },
      fitted_operation: lossBasis(base),
      max_design_attempts: 1,
    });
    const candidate = result.candidates[0]!;
    const scenario = candidate.scenarios?.[0];
    const bad = scenario?.recommendation.options[0]?.passport.decisions.filter(
      ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
    );
    expect(
      scenario?.fitted_ac,
      JSON.stringify({ issue: candidate.issue, fitted: scenario?.fitted_ac, bad }),
    ).toMatchObject({
      status: 'satisfied',
      useful_w: 120,
      loss_upper_w: expect.any(Number),
    });
    expect(scenario?.demand.ac?.inverter_input_w).toBeGreaterThan(120 / 0.9);
    expect(scenario?.fitted_operation?.status, JSON.stringify(scenario?.fitted_operation)).toBe(
      'satisfied',
    );
    expect(scenario?.physical_status, JSON.stringify(bad)).toBe('satisfied');

    const evidence = lossBasis(base);
    const mismatch = designDcSystems({
      ...base,
      schema_version: 'dc-system-design.v13',
      mission: { horizon_h: 1 },
      max_design_attempts: 1,
      fitted_operation: {
        ...evidence,
        ac_cables: evidence.ac_cables!.map((row) => ({
          ...row,
          real_resistance_ohm_per_m: row.real_resistance_ohm_per_m * 2,
        })),
      },
    }).candidates[0]!;
    expect(mismatch.mission?.electrical_capability).toBe('blocked');
    expect(mismatch.scenarios?.[0]?.fitted_ac).toMatchObject({
      status: 'blocked',
      reason: 'real_resistance_exceeds_impedance_magnitude',
    });
  }, 300_000);

  it('splits the chronological window for an explicitly scheduled AC occurrence', () => {
    const previous = elevatedStartupReference();
    const ac = previous.ac!;
    const base: DcDesignInput = {
      ...previous,
      schema_version: 'dc-system-design.v13',
      mission: { horizon_h: 0.25 },
      max_design_attempts: 1,
      loads: previous.loads.filter(({ id }) => id === 'auxiliary-drive'),
      installation: {
        ...previous.installation,
        converter_faults: previous.installation.converter_faults?.filter(
          ({ load_id }) => load_id === 'auxiliary-drive',
        ),
      },
      ac: {
        ...ac,
        sources: {},
        arrangements: ['separate'],
        conversion: { inverter: true, charger: false },
        loads: ac.loads
          .filter(({ id }) => id === 'service-tool')
          .map((load) => ({
            ...load,
            ...(load.startup?.kind === 'event'
              ? { startup: { ...load.startup, real_w: 850, apparent_va: 1062.5 } }
              : {}),
          })),
      },
      operating_cases: [
        {
          id: 'inverter-on',
          hours: 0.25,
          active_load_ids: ['auxiliary-drive'],
          requested_charge_a: 0,
          source_available_w: 0,
          solar_available_fraction: 0,
          ac: {
            source: 'inverter',
            available_sources: [],
            active_load_ids: ['service-tool'],
            charge_enabled: false,
          },
        },
      ],
      storage: { ...previous.storage, initial_soc: 0.7 },
    };
    const result = designDcSystems({
      ...base,
      fitted_operation: {
        ...lossBasis(base),
        matched_storage_voltage: 'confirmed',
        scheduled_ac_events: [{ load_id: 'service-tool', at_h: 0.1 }],
      },
    });
    const candidate = result.candidates[0]!;
    const event = candidate.scenarios?.find(({ scheduled_event }) => scheduled_event);
    expect(
      event,
      JSON.stringify({ status: candidate.status, issue: candidate.issue }),
    ).toBeDefined();
    expect(event!.demand.ac?.requested_w).toBe(850);
    expect(event!.demand.hours * 3600).toBeCloseTo(1.25, 9);
    expect(event!.fitted_ac).toMatchObject({
      incremental_event_w: 250,
      conductor_loss_upper_w: expect.any(Number),
    });
    expect((event!.demand.ac!.requested_w - 600) * event!.demand.hours).toBeCloseTo(
      (250 * 1.25) / 3600,
      10,
    );
    const unsettled = event?.recommendation.options[0]?.passport.decisions.filter(
      ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
    );
    expect(
      event?.physical_status,
      JSON.stringify({
        proof: event?.fitted_operation?.status,
        unsettled: unsettled?.map(({ id, status, inputs }) => [
          id,
          status,
          id.includes('storage-member') ? inputs : null,
        ]),
      }),
    ).toBe('satisfied');
    expect(candidate.mission?.finite_duration.status).toBe('satisfied');
  }, 300_000);

  it('records explicit repeats and withholds overlapping, unrecovered or unsupported service', () => {
    const previous = elevatedStartupReference();
    const service = previous.ac!.loads.find(({ id }) => id === 'service-tool')!;
    const base: DcDesignInput = {
      ...previous,
      schema_version: 'dc-system-design.v13',
      mission: {
        horizon_h: 0.5,
        repeat: {
          assumption_id: previous.installation.assumption_id,
          maximum_cycles: 2,
          sustainable_required: false,
        },
      },
      ac: { ...previous.ac!, loads: [service] },
      operating_cases: [
        {
          id: 'running',
          hours: 0.25,
          active_load_ids: [],
          requested_charge_a: 0,
          ac: {
            source: 'inverter',
            active_load_ids: [service.id],
            charge_enabled: false,
            available_sources: [],
          },
        },
      ],
    };
    const store = {
      nominal_wh: 2400,
      initial_soc: 0.7,
      minimum_soc: 0.1,
      maximum_soc: 0.8,
      usable_fraction: 1,
      charge_efficiency: 1,
      discharge_efficiency: 1,
      voltage_v: 24,
    };
    const dispatch = (at: number[], load = service) =>
      proposeDcDispatch(
        {
          ...base,
          ac: { ...base.ac!, loads: [load] },
          fitted_operation: {
            ...lossBasis(base),
            scheduled_ac_events: at.map((at_h) => ({ load_id: service.id, at_h })),
          },
        },
        24,
        store,
        [],
        (point) => (point.ac?.startup_load_id ? 1100 : 600),
      );

    const qualified = dispatch([0.1]).windows.filter(({ point }) => point.scheduled_event);
    expect(qualified.map(({ point }) => point.scheduled_event?.start_h)).toEqual([0.1, 0.35]);
    expect(qualified.every(({ dispatch_status }) => dispatch_status === 'satisfied')).toBe(true);
    expect(
      dispatch([0.1, 0.11]).windows.some(({ dispatch_status }) => dispatch_status === 'blocked'),
    ).toBe(true);
    expect(
      dispatch([0.1, 0.1001]).windows.some(
        ({ point }) => point.scheduled_event?.overlapping_load_ids?.length === 2,
      ),
    ).toBe(true);
    const { startup: _missing, ...unestablished } = service;
    expect(
      dispatch([0.1], unestablished).windows.some(
        ({ dispatch_status }) => dispatch_status === 'unresolved',
      ),
    ).toBe(true);
  });

  it('qualifies distinct service occurrences and rejects an independently insufficient shared recovery interval', () => {
    const { solar: _solar, source: _vehicle, ...previous } = elevatedStartupReference();
    const ac = previous.ac!;
    const tool = ac.loads.find(({ id }) => id === 'service-tool')!;
    if (tool.startup?.kind !== 'event') throw new Error('Missing synthetic shape');
    const startup = { ...tool.startup, real_w: 850, apparent_va: 1062.5 };
    const station = { ...tool, id: 'second-tool', startup };
    const operation = {
      source: 'inverter' as const,
      available_sources: [],
      charge_enabled: false,
      active_load_ids: [tool.id],
    };
    const base: DcDesignInput = {
      ...previous,
      id: 'fictional-distinct-shared-inverter-occurrences',
      schema_version: 'dc-system-design.v13',
      mission: { horizon_h: 0.25 },
      max_design_attempts: 1,
      loads: previous.loads.filter(({ id }) => id === 'auxiliary-drive'),
      installation: {
        ...previous.installation,
        converter_faults: previous.installation.converter_faults?.filter(
          ({ load_id }) => load_id === 'auxiliary-drive',
        ),
      },
      storage: { ...previous.storage, initial_soc: 0.7 },
      ac: {
        ...ac,
        sources: {},
        arrangements: ['separate'],
        conversion: { inverter: true, charger: false },
        loads: [{ ...tool, startup }, station],
      },
      operating_cases: [
        {
          id: 'tools-sequentially',
          hours: 0.25,
          active_load_ids: ['auxiliary-drive'],
          requested_charge_a: 0,
          ac: operation,
          changes: [{ offset_h: 0.13, ac: { ...operation, active_load_ids: [station.id] } }],
        },
      ],
    };
    const first = { load_id: tool.id, at_h: 0.1 };
    const next = { load_id: station.id, at_h: 0.16 };
    const fitted = {
      ...lossBasis(base),
      matched_storage_voltage: 'confirmed' as const,
      scheduled_ac_events: [first, next],
    };
    const candidate = designDcSystems({ ...base, fitted_operation: fitted }).candidates[0]!;
    const eventCases = candidate.scenarios?.filter(({ scheduled_event }) => scheduled_event) ?? [];
    const findings = candidate.scenarios?.flatMap((row) =>
      row.recommendation.options[0]!.passport.decisions.filter(
        ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
      ).map(({ id, status }) => [id, status]),
    );
    expect(candidate.status, JSON.stringify({ issue: candidate.issue, findings })).toBe(
      'satisfied',
    );
    expect(eventCases.map(({ scheduled_event }) => scheduled_event?.load_id)).toEqual([
      tool.id,
      station.id,
    ]);
    expect(eventCases[1]!.scheduled_event?.minimum_start_interval_s).toBeCloseTo(216);
    const request = eventCases[1]!.recommendation.options[0]!.passport.input;
    const topology = request.architecture.power_topology;
    const acProof = topology.ac_system!;
    const witness = acProof.fitted_operating!;
    const second = witness.scheduled_event!;
    const tooSoon = 0.105;
    const tooSoonResult = evaluateInstalledSystem(
      {
        ...request,
        architecture: {
          ...request.architecture,
          power_topology: {
            ...topology,
            ac_system: {
              ...acProof,
              fitted_operating: {
                ...witness,
                basis: {
                  ...witness.basis,
                  scheduled_ac_events: [first, { ...next, at_h: tooSoon }],
                },
                scheduled_event: {
                  ...second,
                  start_h: tooSoon,
                  minimum_start_interval_s: (tooSoon - first.at_h) * 3600,
                },
              },
            },
          },
        },
      },
      base.catalog,
    );
    expect(
      tooSoonResult.decisions.find(
        ({ id }) => id === 'installed-ac:operating.fitted_ac_shared_recovery',
      )?.status,
    ).toBe('blocked');

    const { profile_hours: _profile, ...withoutProfile } = second;
    const missing = evaluateInstalledSystem(
      {
        ...request,
        architecture: {
          ...request.architecture,
          power_topology: {
            ...topology,
            ac_system: {
              ...acProof,
              fitted_operating: { ...witness, scheduled_event: withoutProfile },
            },
          },
        },
      },
      base.catalog,
    );
    expect(missing.decisions.find(({ id }) => id === 'installed-ac:fitted-energy')?.status).toBe(
      'unresolved',
    );

    const crossing = proposeDcDispatch(
      {
        ...base,
        fitted_operation: { ...fitted, scheduled_ac_events: [{ ...first, at_h: 0.1299 }] },
        operating_cases: [
          {
            ...base.operating_cases[0]!,
            changes: [{ offset_h: 0.13, ac: { ...operation, source: 'off' } }],
          },
        ],
      },
      24,
      {
        nominal_wh: 2400,
        initial_soc: 0.7,
        minimum_soc: 0.1,
        maximum_soc: 0.8,
        usable_fraction: 1,
        charge_efficiency: 1,
        discharge_efficiency: 1,
        voltage_v: 24,
      },
      [],
      () => 0,
    );
    expect(
      crossing.windows
        .filter(({ point }) => point.scheduled_event)
        .map(({ dispatch_status }) => dispatch_status),
    ).toEqual(['unresolved', 'unresolved']);
  }, 300_000);

  it('integrates scheduled inverter service with storage strings, independent PV and an alternate DC source', () => {
    const previous = elevatedStartupReference();
    const ac = previous.ac!;
    const { solar, ...original } = previous;
    const { minimum_delivered_energy_wh: _goal, ...array } = solar!;
    const base: DcDesignInput = {
      ...original,
      schema_version: 'dc-system-design.v13',
      mission: { horizon_h: 0.25 },
      max_design_attempts: 1,
      loads: previous.loads.filter(({ id }) => id === 'auxiliary-drive'),
      installation: {
        ...previous.installation,
        converter_faults: previous.installation.converter_faults?.filter(
          ({ load_id }) => load_id === 'auxiliary-drive',
        ),
      },
      ac: {
        ...ac,
        sources: {},
        arrangements: ['separate'],
        conversion: { inverter: true, charger: false },
        loads: ac.loads
          .filter(({ id }) => id === 'service-tool')
          .map((load) => ({
            ...load,
            ...(load.startup?.kind === 'event'
              ? { startup: { ...load.startup, real_w: 850, apparent_va: 1062.5 } }
              : {}),
          })),
      },
      storage: { ...previous.storage, initial_soc: 0.7 },
      solar_groups: [
        { ...array, id: 'roof', fixed_module_count: 4 },
        { ...array, id: 'portable', fixed_module_count: 4 },
      ],
      distribution_groups: [
        {
          id: 'remote',
          load_ids: ['auxiliary-drive'],
          feeder_length_m: 2,
          charging_source_id: 'portable',
        },
      ],
      operating_cases: [
        {
          id: 'first',
          hours: 0.25,
          active_load_ids: ['auxiliary-drive'],
          requested_charge_a: 0,
          source_available_w: 62.5,
          solar_available_fractions: { roof: 0.1, portable: 0.15625 },
          ac: {
            source: 'inverter',
            available_sources: [],
            active_load_ids: ['service-tool'],
            charge_enabled: false,
          },
        },
      ],
    };
    const result = designDcSystems({
      ...base,
      fitted_operation: {
        ...lossBasis(base),
        matched_storage_voltage: 'confirmed',
        pv_generation: ['roof', 'portable'].map((array_id) => ({
          array_id,
          sending_voltage_v: 50,
          minimum_controller_voltage_v: 30,
          maximum_controller_voltage_v: 100,
        })),
        scheduled_ac_events: [{ load_id: 'service-tool', at_h: 0.1 }],
      },
    });
    const candidate = result.candidates[0]!;
    const cases = candidate.scenarios ?? [];
    const findings = cases.flatMap((entry) =>
      entry.recommendation.options[0]!.passport.decisions.filter(
        ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
      ).map(({ id, status }) => [id, status]),
    );
    expect(
      candidate.status,
      JSON.stringify({
        issue: candidate.issue,
        findings,
        cases: cases.map((entry) => ({
          result: entry.fitted_operation?.status,
          why:
            entry.fitted_operation && 'reason' in entry.fitted_operation
              ? entry.fitted_operation.reason
              : null,
        })),
        ledger: candidate.fitted_energy?.map(({ balance_error_wh, balance_status }) => [
          balance_error_wh,
          balance_status,
        ]),
      }),
    ).toBe('satisfied');
    const before = cases[0]!,
      event = cases.find((entry) => entry.scheduled_event)!;
    expect(
      before.demand.source_dispatch?.filter(({ delivered_output_w }) => delivered_output_w > 0),
    ).toHaveLength(3);
    expect(
      event.demand.source_dispatch?.every(({ delivered_output_w }) => delivered_output_w === 0),
    ).toBe(true);
    expect(event.fitted_operation).toMatchObject({
      storage_assembly: { terminal_w: expect.any(Number) },
    });
    expect(
      candidate.fitted_energy?.find((entry) => entry.event)?.event?.incremental_useful_ac_wh,
    ).toBeCloseTo((250 * 1.25) / 3600, 10);
    expect(
      candidate.fitted_energy?.every(({ balance_status }) => balance_status === 'satisfied'),
    ).toBe(true);

    const passport = before.recommendation.options[0]!.passport;
    const request = passport.input;
    const topology = request.architecture.power_topology;
    const dispatch = topology.dc_dispatch!;
    const fit = dispatch.fitted_operating!;
    const domains = fit.domains!;
    const audit = (changed: Partial<typeof fit>, legacy = false) => {
      const witness = { ...fit, ...changed };
      const { sources: _sources, ...historical } = witness;
      const replay: WholeSystemEvaluationInput = {
        ...request,
        architecture: {
          ...request.architecture,
          power_topology: {
            ...topology,
            dc_dispatch: legacy
              ? {
                  ...dispatch,
                  version: 'installed-dc-dispatch.v4',
                  fitted_operating: { ...historical, version: 'fitted-dc-operating.v1' },
                }
              : { ...dispatch, fitted_operating: witness },
          },
        },
      };
      return evaluateInstalledSystem(replay, base.catalog).decisions.find(
        ({ code }) => code === 'fitted_dc_operating',
      )?.status;
    };
    expect(audit({})).toBe('satisfied');
    const bank = domains.find(({ root }) => root.id === 'storage.dc')!;
    const branch = bank.edges.find(({ to }) => to.startsWith('demand.'))!;
    const replaceBank = (modified: typeof bank) =>
      domains.map((domain) => (domain === bank ? modified : domain));
    const replaceBranch = (modified: typeof branch) =>
      replaceBank({
        ...bank,
        edges: bank.edges.map((edge) => (edge === branch ? modified : edge)),
      });
    const wrongIdentity = replaceBranch({ ...branch, id: 'fictional-unrelated-wire' });
    expect(audit({ domains: wrongIdentity }, true)).toBe('satisfied');
    expect(audit({ domains: wrongIdentity })).toBe('blocked');
    expect(
      audit({
        domains: [
          ...domains,
          { root: { id: 'charging.portable.dc', voltage_v: 24 }, edges: [], nodes: [] },
        ],
      }),
    ).toBe('blocked');
    expect(audit({ domains: replaceBranch({ ...branch, from: 'house' }) })).toBe('blocked');
    expect(
      audit({
        domains: replaceBank({
          ...bank,
          edges: bank.edges.filter((edge) => edge !== branch),
          nodes: bank.nodes.filter(({ id }) => id !== branch.to),
        }),
      }),
    ).toBe('blocked');
    expect(
      audit({
        domains: replaceBranch({
          ...branch,
          sections: branch.sections.map(({ passive_device: _contact, ...part }) => ({
            ...part,
            path: { ...part.path, passive_ohm: 0 },
          })),
        }),
      }),
    ).toBe('blocked');
    expect(
      audit({ domains: replaceBank({ ...bank, root: { ...bank.root, voltage_v: 24 } }) }),
    ).toBe('blocked');
    expect(
      audit({
        domains: replaceBank({
          ...bank,
          nodes: bank.nodes.map((node) =>
            node.id === branch.to
              ? { ...node, demand: { ...node.demand, value: node.demand.value - 1 } }
              : node,
          ),
        }),
      }),
    ).toBe('blocked');
    expect(
      audit({
        domains: replaceBank({
          ...bank,
          nodes: bank.nodes.filter(({ id }) => id !== 'charging.portable.dc'),
        }),
      }),
    ).toBe('blocked');
    expect(
      audit({
        sources: fit.sources!.filter(({ domain_id }) => domain_id !== 'domain.source.portable'),
      }),
    ).toBe('blocked');
    expect(
      audit({
        sources: fit.sources!.map((source) =>
          source.domain_id === 'domain.source.roof'
            ? { ...source, resource_w: source.terminal_w }
            : source,
        ),
      }),
    ).toBe('blocked');
    expect(audit({ house_adjustment_w: fit.house_adjustment_w + 1, status: 'satisfied' })).toBe(
      'blocked',
    );
  }, 900_000);

  it('retains the fixed high-current island, independent PV and bidirectional radial feeder after losses', () => {
    const previous = sharedInverterReference({ simultaneous: 'qualified' });
    // Commissioned contacts fit both polarity resistance intervals of the
    // accepted high-current harness. Array voltages below are independent
    // loaded synthetic observations at the generator side.
    const input: DcDesignInput = {
      ...previous,
      schema_version: 'dc-system-design.v13',
      fitted_operation: {
        ...lossBasis(previous),
        field_contacts: [
          {
            mating_family: 'fictional compression terminal',
            material: 'copper',
            resistance_ohm: 0.0001,
          },
        ],
        pv_generation: previous.solar_groups!.map(({ id }) => ({
          array_id: id,
          sending_voltage_v: 50,
          minimum_controller_voltage_v: 30,
          maximum_controller_voltage_v: 100,
        })),
      },
    };
    const result = designDcSystems(input);
    const c = result.candidates[0]!;
    const point = c.scenarios?.[0];
    const dc = point?.fitted_operation;
    const findings = point?.recommendation.options[0]?.passport.decisions
      .filter(({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing')
      .map(({ id, status }) => [id, status]);
    expect(
      dc?.status,
      JSON.stringify({ issue: c.issue, detail: dc && 'reason' in dc ? dc : undefined, findings }),
    ).toBe('satisfied');
    if (!dc || !('domains' in dc) || !dc.domains) throw Error('Expected the installed DC trace');
    expect(dc.pv?.map(({ id }) => id)).toEqual(['remote-array']);
    expect(dc.pv?.[0]?.resource_w).toBeGreaterThan(dc.pv![0]!.controller_terminal_w);
    expect(
      point?.demand.source_dispatch?.find(({ source_id }) => source_id === 'dark-array')
        ?.delivered_output_w,
    ).toBe(0);
    const inverter = c.physical_circuits!.find(({ parallel_feeder }) => parallel_feeder)!;
    const loop = dc.domains
      .flatMap(({ circuits }) => circuits)
      .find(({ id }) => id === inverter.id)!;
    expect(loop.positive).toHaveLength(2);
    expect(loop.returning).toHaveLength(2);
    expect(loop.positive.reduce((sum, row) => sum + row.current_a, 0)).toBeCloseTo(
      loop.current_a,
      9,
    );
    const remote = c.physical_circuits!.find(({ directions }) =>
      directions.some(({ from }) => from === 'domain.distribution.secondary.remote'),
    )!;
    expect(
      dc.domains.flatMap(({ circuits }) => circuits).find(({ id }) => id === remote.id)
        ?.receiving_w,
    ).toBeLessThan(25);
  }, 300_000);

  it('includes fitted DC loss in a generated chronological mission', () => {
    const result = designDcSystems(lossSensitiveReference());
    const candidate = result.candidates[0]!;
    const proof = candidate.scenarios?.[0]?.fitted_operation;
    expect(result.schema_version).toBe('dc-system-design-result.v14');
    const changed = {
      ...result,
      candidates: result.candidates.map((row) => ({ ...row, status: 'satisfied' })),
    };
    expect(() => parseDcDesign(JSON.stringify(changed))).toThrow(/does not reproduce/);
    expect(() =>
      designDcSystems({ ...lossSensitiveReference(), schema_version: 'dc-system-design.v12' }),
    ).toThrow(/historical replay/);
    expect(proof, JSON.stringify({ issue: candidate.issue, proof })).toMatchObject({
      status: 'satisfied',
      battery_terminal_w: expect.any(Number),
    });
    if (!proof || !('battery_terminal_w' in proof)) throw new Error('Missing fitted balance');
    expect(proof.battery_terminal_w).toBeGreaterThan(50);
    expect(candidate.mission?.finite_duration.status).toBe('blocked');
    const base = lossSensitiveReference();
    const { fitted_operation: _basis, ...original } = base;
    const historical = designDcSystems({ ...original, schema_version: 'dc-system-design.v11' })
      .candidates[0]!;
    expect(historical.mission?.finite_duration.status).toBe('satisfied');
    const better: DcDesignInput = {
      ...base,
      installation: { ...base.installation, feeder_length_m: 0.15, converter_lead_length_m: 0.15 },
      loads: base.loads.map((load) => ({ ...load, branch_length_m: 0.2 })),
      fitted_operation: {
        ...base.fitted_operation!,
        field_contacts: base.fitted_operation!.field_contacts.map((item) => ({
          ...item,
          resistance_ohm: 0.00005,
        })),
      },
    };
    const alternative = designDcSystems(better).candidates[0]!;
    expect(
      alternative.mission?.finite_duration.status,
      JSON.stringify({
        issue: alternative.issue,
        proof: alternative.scenarios?.[0]?.fitted_operation?.status,
      }),
    ).toBe('satisfied');
    expect(alternative.energy?.complete && alternative.energy.ending_wh).toBeGreaterThan(
      candidate.energy?.complete ? candidate.energy.ending_wh : 0,
    );
  }, 300_000);

  it('recomputes recurring operation and the no-charging trajectory on the same fitted system', () => {
    const base = missionReference({
      id: 'fictional-fitted-recurring-mission',
      horizon_h: 72,
      initialAboveReserveWh: 3360,
      solarBusW: 165,
      repeat: true,
      sustainableRequired: true,
    });
    const input: DcDesignInput = {
      ...base,
      schema_version: 'dc-system-design.v13',
      max_design_attempts: 1,
      fitted_operation: {
        ...lossBasis(base),
        pv_generation: [
          {
            array_id: base.solar!.id,
            sending_voltage_v: 50,
            minimum_controller_voltage_v: 30,
            maximum_controller_voltage_v: 100,
          },
        ],
      },
    };
    const candidate = designDcSystems(input).candidates[0]!;
    const mission = candidate.mission!;
    expect(
      mission.finite_duration.status,
      JSON.stringify({ issue: candidate.issue, mission }),
    ).toBe('satisfied');
    expect(mission.repeated_cycle.status).toBe('satisfied');
    expect(mission.runtime.no_charging_qualification).toMatchObject({
      status: 'unresolved',
      physical_configuration_digest: candidate.physical_configuration_digest,
    });
    expect(mission.runtime.reserve.no_charging).toEqual({ kind: 'modeled_lower_bound', hours: 60 });
    expect(mission.external_source_dependencies).toContainEqual(
      expect.objectContaining({ source_id: base.solar!.id, status: 'required' }),
    );

    const finite = designDcSystems({
      ...input,
      mission: {
        ...input.mission!,
        horizon_h: 24,
        repeat: { ...input.mission!.repeat!, sustainable_required: false },
      },
      storage: { ...input.storage, initial_soc: 0.1 + 680 / 4800 },
    }).candidates[0]!;
    expect(finite.mission?.runtime.no_charging_qualification).toMatchObject({
      status: 'satisfied',
      physical_configuration_digest: finite.physical_configuration_digest,
    });
    expect(finite.mission?.runtime.reserve.no_charging.kind).toBe('established');
    expect(finite.mission?.runtime.reserve.no_charging.hours).toBeLessThan(680 / 50);
  }, 300_000);

  it('distinguishes absent fitted resistance and a known receiving voltage violation', () => {
    const base = lossSensitiveReference();
    const absent = designDcSystems({
      ...base,
      fitted_operation: { ...base.fitted_operation!, field_contacts: [] },
    }).candidates[0]!;
    expect(absent.scenarios?.[0]?.fitted_operation?.status).toBe('unresolved');
    expect(absent.mission?.finite_duration.status).toBe('unresolved');
    expect(absent.mission?.runtime.reserve.with_charging.kind).toBe('unresolved');
    expect(absent.fitted_energy?.[0]?.balance_status).toBe('unresolved');
    const adverse = designDcSystems({
      ...base,
      fitted_operation: {
        ...base.fitted_operation!,
        dc_loads: base.fitted_operation!.dc_loads!.map((load) => ({
          ...load,
          voltage_v: range(23.999, 25),
        })),
      },
    }).candidates[0]!;
    expect(adverse.scenarios?.[0]?.fitted_operation?.status).toBe('blocked');
  }, 300_000);
});
