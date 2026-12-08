import { describe, expect, it } from 'vitest';
import { designDcSystems, type DcDesignInput } from '../src/dc-system-design.js';
import { proposeDcDispatch } from '../src/dc-system-design-operating.js';
import {
  solveFittedAcSeries,
  solveFittedDcRadial,
  solveFittedDcSeries,
} from '../src/fitted-operating-losses.js';
import { missionAcReference, missionReference } from './fixtures/mission-design-products.js';
import { elevatedStartupReference } from './fixtures/ac-design-products.js';
import { sharedInverterReference } from './fixtures/parallel-conductor-products.js';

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
    schema_version: 'dc-system-design.v12',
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

describe('E6C1 fitted operating power', () => {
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
      schema_version: 'dc-system-design.v12',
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
      schema_version: 'dc-system-design.v12',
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
      schema_version: 'dc-system-design.v12',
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
      schema_version: 'dc-system-design.v12',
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

  it('integrates scheduled inverter service with storage strings, independent PV and an alternate DC source', () => {
    const previous = elevatedStartupReference();
    const ac = previous.ac!;
    const { solar, ...original } = previous;
    const { minimum_delivered_energy_wh: _goal, ...array } = solar!;
    const base: DcDesignInput = {
      ...original,
      schema_version: 'dc-system-design.v12',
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
  }, 300_000);

  it('retains the fixed high-current island, independent PV and bidirectional radial feeder after losses', () => {
    const previous = sharedInverterReference({ simultaneous: 'qualified' });
    // Commissioned contacts fit both polarity resistance intervals of the
    // accepted high-current harness. Array voltages below are independent
    // loaded synthetic observations at the generator side.
    const input: DcDesignInput = {
      ...previous,
      schema_version: 'dc-system-design.v12',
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
    expect(result.schema_version).toBe('dc-system-design-result.v13');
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
      schema_version: 'dc-system-design.v12',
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
