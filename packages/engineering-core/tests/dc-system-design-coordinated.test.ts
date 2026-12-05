import { describe, expect, it } from 'vitest';
import {
  designDcSystems,
  parseDcDesign,
  serializeDcDesign,
  type DcDesignInput,
} from '../src/dc-system-design.js';
import { proposeDcDispatch, type DcSourceEquipment } from '../src/dc-system-design-operating.js';
import { planDcStorageAssembly, storageAssemblyDuty } from '../src/dc-system-design-storage.js';
import { designBank, designRequirements } from './fixtures/dc-design-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

function coordinatedRequirements(): DcDesignInput {
  const base = designRequirements();
  const { fault, combined_fault_basis_id: assumption_id, ...installation } = base.installation;
  const atVoltage = (volts: number, max = 40) => ({
    ...fault!,
    prospective_a: { min: 35, max },
    working_voltage_v: { min: volts, max: volts },
    assumption_id: assumption_id!,
  });
  const source = {
    ...base.source,
    regulation: {
      voltage_target_v: 24,
      stage: 'bulk' as const,
      reverse_current_blocking: 'confirmed' as const,
    },
    input_fault: atVoltage(12),
    output_fault: atVoltage(24),
  };
  return {
    ...base,
    schema_version: 'dc-system-design.v2',
    source,
    additional_sources: [{ ...source, id: 'auxiliary', output_fault: atVoltage(24, 37) }],
    operating_cases: [
      {
        ...base.operating_cases[0]!,
        source_available_w: 100,
        additional_source_available_w: { auxiliary: 100 },
        changes: [
          { offset_h: 0.5, active_load_ids: ['light'], requested_charge_a: 1 },
          {
            offset_h: 0.75,
            source_available_w: 0,
            additional_source_available_w: { auxiliary: 0 },
          },
        ],
      },
      { ...base.operating_cases[1]!, additional_source_available_w: { auxiliary: 0 } },
    ],
    installation: {
      ...installation,
      storage_fault: atVoltage(24),
      combined_house_fault: atVoltage(24, 43),
      converter_faults: [{ load_id: 'light', output: atVoltage(12) }],
    },
  };
}

describe('coordinated requirements-driven DC design', () => {
  it('proposes distinct source interfaces and redispatches real load and source changes on one fit', () => {
    const result = designDcSystems(coordinatedRequirements());
    const candidate = result.candidates[0]!;
    expect(candidate.scenarios, candidate.issue).toHaveLength(4);
    expect(
      candidate.status,
      JSON.stringify(
        candidate.scenarios?.[0]?.recommendation.options[0]?.passport.decisions
          .filter(
            (d) =>
              d.status !== 'satisfied' &&
              /^(termination:.*light.*\.load|source-protection:storage\.dc|circuit:.*(?:clearing|overload|interruption))$/.test(
                d.id,
              ),
          )
          .map(({ id, status, inputs }) => ({ id, status, inputs })),
      ),
    ).toBe('satisfied');
    const [initial, adjusted, disabled] = candidate.scenarios!;
    expect(
      initial!.demand.source_dispatch?.map((source) => [
        source.source_id,
        source.delivered_output_w,
      ]),
    ).toEqual([
      ['vehicle', 80],
      ['auxiliary', 46],
    ]);
    expect(adjusted!.demand.source_dispatch?.map((source) => source.delivered_output_w)).toEqual([
      54, 0,
    ]);
    expect(disabled!.demand.battery_current_a).toBe(1.25);
    expect(new Set(candidate.scenarios!.map((row) => row.physical_configuration_digest)).size).toBe(
      1,
    );
    const passport = initial!.recommendation.options[0]!.passport;
    expect(passport.input.requirements.operating_point?.external_supplies).toHaveLength(2);
    expect(
      passport.input.requirements.supplies.find((route) => route.id === 'charge.auxiliary')
        ?.required_power_w,
    ).toBe(46);
    expect(
      passport.decisions.find(
        (decision) => decision.id === 'source-protection:charging.auxiliary.dc',
      ),
    ).toBeDefined();
    const shared = candidate.physical_circuits?.find((circuit) => circuit.id === 'storage-pair');
    expect(shared?.directions).toHaveLength(2);
    expect(shared?.directions[0]?.from).toBe(shared?.directions[1]?.to);
    expect(shared?.directions[0]?.to).toBe(shared?.directions[1]?.from);
    expect(initial!.fault_findings?.every((finding) => finding.status === 'established')).toBe(
      true,
    );
    expect(result.schema_version).toBe('dc-system-design-result.v3');
    expect(parseDcDesign(serializeDcDesign(result))).toEqual(result);
  });

  it('retains source-specific fault and charging-control holds when both chargers can serve the dispatch', () => {
    const base = coordinatedRequirements();
    const source = base.additional_sources![0]!;
    const { output_fault: _fault, ...auxiliary } = source;
    const { changes: _changes, ...first } = base.operating_cases[0]!;
    const candidate = designDcSystems({
      ...base,
      max_design_attempts: 1,
      operating_cases: [first],
      additional_sources: [
        {
          ...auxiliary,
          regulation: {
            ...source.regulation!,
            reverse_current_blocking: 'unresolved',
          },
        },
      ],
    }).candidates[0]!;
    const [scenario] = candidate.scenarios ?? [];
    expect(scenario?.demand.charge_output_w).toBe(126);
    expect(scenario?.charging.status).toBe('unresolved');
    expect(scenario?.fault_findings).toContainEqual({
      source_endpoint_id: 'charging.auxiliary.dc',
      premise: null,
      status: 'unresolved',
    });
    expect(scenario?.physical_status).toBe('unresolved');
    expect(candidate.status).toBe('unresolved');
  });

  it('recomputes 70 A, 50 A and 20 A across an analytical SOC boundary and subsequent load removal', () => {
    const input = coordinatedRequirements();
    const requirement = {
      ...input,
      operating_cases: [
        {
          id: 'shift',
          hours: 1,
          active_load_ids: ['ventilation'],
          source_available_w: 1200,
          additional_source_available_w: { auxiliary: 1200 },
          requested_charge_a: 40,
          changes: [{ offset_h: 0.75, active_load_ids: [] }],
        },
      ],
      source: { ...input.source, voltage_v: 48, maximum_current_a: 25 },
      additional_sources: [
        { ...input.additional_sources![0]!, voltage_v: 48, maximum_current_a: 25 },
      ],
    };
    const equipment: DcSourceEquipment[] = [
      {
        source: requirement.source,
        output_max_w: 960,
        efficiency: 0.8,
        operating_status: 'satisfied',
      },
      {
        source: requirement.additional_sources[0]!,
        output_max_w: 840,
        efficiency: 0.9,
        operating_status: 'satisfied',
      },
    ];
    const proposed = proposeDcDispatch(
      requirement,
      24,
      {
        nominal_wh: 2400,
        initial_soc: 0.2,
        minimum_soc: 0.1,
        maximum_soc: 0.8,
        usable_fraction: 1,
        voltage_v: 24,
        charge_efficiency: 0.9,
        discharge_efficiency: 0.9,
        acceptance: [
          { lower_soc: 0.1, upper_soc: 0.38, max_current_a: 40 },
          { lower_soc: 0.38, upper_soc: 0.8, max_current_a: 20 },
        ],
      },
      equipment,
      (point) => (point.active_load_ids.length ? 720 : 0),
    );
    expect(proposed.windows.map((window) => [window.start_h, window.end_h])).toEqual([
      [0, 0.5],
      [0.5, 0.75],
      [0.75, 1],
    ]);
    expect(proposed.windows.map((window) => window.charge.source_output_a)).toEqual([70, 50, 20]);
    expect(proposed.windows.map((window) => window.charge.battery_charge_a)).toEqual([40, 20, 20]);
    expect(
      proposed.windows.map((window) => window.dispatch.map((source) => source.delivered_output_w)),
    ).toEqual([
      [960, 720],
      [960, 240],
      [480, 0],
    ]);
    expect(proposed.windows.map((window) => window.charge.status)).toEqual([
      'satisfied',
      'satisfied',
      'satisfied',
    ]);
    expect(proposed.trajectory).toMatchObject({
      complete: true,
      ending_wh: 1128,
      storage_loss_wh: 72,
    });
    expect(
      proposed.trajectory.steps.every((step) => Math.abs(step.conservation_error_wh) < 1e-10),
    ).toBe(true);
  });

  it('keeps uncovered load demand separate from actual battery current at reserve or with discharge disabled', () => {
    const input = coordinatedRequirements();
    const requirement = {
      ...input,
      operating_cases: [
        {
          id: 'uncovered',
          hours: 1,
          active_load_ids: ['ventilation'],
          source_available_w: 30,
          additional_source_available_w: { auxiliary: 0 },
          requested_charge_a: 0,
        },
      ],
    };
    const equipment: DcSourceEquipment[] = [
      { source: input.source, output_max_w: 100, efficiency: 0.8, operating_status: 'satisfied' },
      {
        source: input.additional_sources![0]!,
        output_max_w: 100,
        efficiency: 0.8,
        operating_status: 'satisfied',
      },
    ];
    const store = {
      nominal_wh: 480,
      initial_soc: 0.2,
      minimum_soc: 0.2,
      maximum_soc: 0.8,
      usable_fraction: 1,
      voltage_v: 24,
      charge_efficiency: 0.9,
      discharge_efficiency: 0.9,
    };
    const reserve = proposeDcDispatch(requirement, 24, store, equipment, () => 48);
    const open = proposeDcDispatch(
      {
        ...requirement,
        storage: {
          ...input.storage,
          operation: { ...input.storage.operation!, discharge_enabled: false },
        },
      },
      24,
      { ...store, initial_soc: 0.6 },
      equipment,
      () => 48,
    );
    for (const proposed of [reserve, open]) {
      expect(proposed.windows[0]).toMatchObject({
        load: 48,
        servedLoad: 24,
        output: 24,
        unserved_wh: 24,
      });
      expect(proposed.windows[0]?.charge.battery_discharge_a).toBe(0);
      expect(proposed.trajectory.steps[0]?.battery_delta_wh).toBe(0);
    }
    expect(open.windows[0]?.dispatch_status).toBe('blocked');
  });

  it('selects a requirements-driven series bank and preserves the open member-protection and isolation decisions', () => {
    const base = coordinatedRequirements();
    const { engineering_verification_history: _prior, ...native } = designBank(12);
    const battery = verifySyntheticRecord({
      ...native,
      battery: {
        ...native.battery!,
        allowed_series_count: { min: 1, max: 2 },
        allowed_parallel_count: { min: 1, max: 1 },
      },
    });
    const { changes: _changes, ...first } = base.operating_cases[0]!;
    const selected = designDcSystems({
      ...base,
      max_design_attempts: 1,
      operating_cases: [first],
      storage: {
        ...base.storage,
        assembly: {
          assumption_id: base.installation.assumption_id,
          maximum_units: 2,
          matching: 'required',
          routing: {
            end_lead_length_m: 0.2,
            series_link_length_m: 0.15,
            maximum_string_drop_v: 0.1,
          },
        },
      },
      catalog: base.catalog.filter((component) => !component.battery).concat(battery),
    }).candidates[0]!;
    expect(selected.storage_assembly).toMatchObject({
      component_id: battery.id,
      series_count: 2,
      parallel_count: 1,
      nominal_energy_wh: 480,
    });
    expect(selected.storage_interconnections?.conductors).toHaveLength(3);
    expect(selected.storage_interconnections?.open_decisions).toContain(
      'member-and-string-protection',
    );
    expect(selected.scenarios?.[0]?.storage_member_duty?.maximum_member_current_a).toBe(2);
    expect(selected.status).toBe('unresolved');
  });

  it('retains the same string current through series members and refuses unsupported or impossible sharing', () => {
    const base = coordinatedRequirements();
    const input = {
      ...base,
      storage: {
        ...base.storage,
        assembly: {
          assumption_id: base.installation.assumption_id,
          maximum_units: 4,
          matching: 'required' as const,
          sharing: [
            {
              available_strings: 2,
              maximum_charge_fraction: 0.65,
              maximum_discharge_fraction: 0.6,
            },
          ],
        },
      },
    };
    const { engineering_verification_history: _previous, ...original } = designBank(12);
    const battery = verifySyntheticRecord({
      ...original,
      battery: {
        ...original.battery!,
        allowed_series_count: { min: 1, max: 2 },
        allowed_parallel_count: { min: 1, max: 2 },
      },
    });
    const intent = { kind: 'homogeneous' as const, component_id: battery.id };
    const port = battery.ports![0]!.id;
    const series = planDcStorageAssembly(input, battery, port, {
      ...intent,
      series_count: 2,
      parallel_count: 1,
    })!;
    const parallel = planDcStorageAssembly(input, battery, port, {
      ...intent,
      series_count: 1,
      parallel_count: 2,
    })!;
    const combined = planDcStorageAssembly(input, battery, port, {
      ...intent,
      series_count: 2,
      parallel_count: 2,
    })!;
    expect(series).toMatchObject({
      nominal_voltage_v: 24,
      nominal_energy_wh: 480,
      permission: 'satisfied',
    });
    expect(series.strings[0]!.proposed_conductors).toHaveLength(3);
    expect(parallel).toMatchObject({
      nominal_voltage_v: 12,
      nominal_energy_wh: 480,
      permission: 'satisfied',
    });
    expect(combined.permission).toBe('unresolved');
    expect(storageAssemblyDuty(series, input, 30, []).maximum_member_current_a).toBe(30);
    expect(storageAssemblyDuty(parallel, input, -40, []).maximum_member_current_a).toBe(26);
    expect(storageAssemblyDuty(parallel, input, 40, [2])).toMatchObject({
      maximum_member_current_a: 40,
      status: 'unresolved',
    });
    expect(storageAssemblyDuty(parallel, input, 40, [1, 2]).status).toBe('blocked');
    const noSharing = {
      ...input,
      storage: { ...input.storage, assembly: { ...input.storage.assembly, sharing: [] } },
    };
    expect(storageAssemblyDuty(parallel, noSharing, 40, [])).toMatchObject({
      maximum_member_current_a: null,
      status: 'unresolved',
    });
    expect(
      planDcStorageAssembly(input, battery, port, { ...intent, series_count: 3, parallel_count: 1 })
        ?.permission,
    ).toBe('blocked');
  });
});
