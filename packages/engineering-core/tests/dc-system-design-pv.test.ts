import { describe, expect, it } from 'vitest';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { designPvRequirements } from './fixtures/dc-design-products.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import {
  evaluateSolarArray,
  pvTerminalChoices,
  solarArrayChoices,
} from '../src/dc-system-design-pv.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

function withController(
  input: DcDesignInput,
  change: (controller: ComponentLibraryRecord) => void,
): DcDesignInput {
  return {
    ...input,
    catalog: input.catalog.map((record) => {
      if (record.product_role !== 'solar_charge_controller') return record;
      const { engineering_verification_history: _, ...copy } = structuredClone(record);
      change(copy);
      return verifySyntheticRecord(copy);
    }),
  };
}

describe('requirements-driven integrated PV design', () => {
  it('selects a viable two-series, two-parallel array after the cold-voltage alternative fails', () => {
    const input = designPvRequirements();
    const result = designDcSystems(input);
    expect(result.schema_version).toBe('dc-system-design-result.v5');
    const design = result.candidates[0]!;
    expect(design.search.attempts[0]?.status).toBe('blocked');
    expect(
      design.solar?.installation.strings.map((string) => string.series_count),
      JSON.stringify({
        issue: design.issue,
        attempts: design.search.attempts.map(({ status, issue }) => ({ status, issue })),
      }),
    ).toEqual([2, 2]);
    expect(design.solar).toMatchObject({
      module_count: 4,
      reference_power_w: 400,
      reference_vmp_v: 50,
      reference_imp_a: 8,
    });
    expect(design.solar?.max_voc_v).toBeCloseTo(64 * 1.105);
    expect(design.solar?.min_vmp_v).toBeCloseTo(50 * 0.86);
    expect(design.solar?.per_string_isc_a).toBe(5.5);
    expect(design.solar?.usable_input_w).toBe(300);
    expect(
      design.status,
      JSON.stringify({
        issue: design.issue,
        checks: design.solar?.electrical.filter((row) => row.status !== 'ELIGIBLE'),
        actions: design.scenarios?.map((s) => ({
          dispatch: s.demand.source_dispatch,
          results: s.recommendation.options[0]?.passport.decisions
            .filter((d) => d.status !== 'satisfied' && d.code !== 'project_default_missing')
            .map(({ id, status, inputs }) => ({
              id,
              status,
              inputs: id.startsWith('installed-pv:') ? inputs : null,
            })),
        })),
      }),
    ).toBe('satisfied');
    expect(design.storage_assembly).toMatchObject({ series_count: 1, parallel_count: 2 });
    expect(
      design.scenarios?.map((row) =>
        row.demand.source_dispatch?.map((source) => source.delivered_output_w),
      ),
    ).toEqual([
      [96, 48],
      [48, 48],
    ]);
    expect(design.scenarios?.[0]?.demand.source_dispatch?.[1]).toMatchObject({
      resource_input_w: 400,
      clipped_input_w: 100,
      available_output_w: 240,
      delivered_input_w: 60,
    });
    expect(design.solar?.delivered_energy_wh).toBeCloseTo(48);
    expect(design.energy?.ending_wh).toBeCloseTo(544.8);
    expect(design.energy?.storage_loss_wh).toBeCloseTo(7.2);
    expect(design.energy).toMatchObject({
      generation_bus_wh: 120,
      demand_bus_wh: 48,
      delivered_wh: 48,
    });
    const sourceLoss = design.scenarios!.reduce(
      (sum, row) =>
        sum +
        row.demand.hours *
          row.demand.source_dispatch!.reduce(
            (watts, source) => watts + source.conversion_loss_w,
            0,
          ),
      0,
    );
    expect(sourceLoss).toBeCloseTo(30);
    expect(design.solar?.fitted?.strings.map(({ wires }) => wires.length)).toEqual([3, 3]);
    expect(design.scenarios?.map(({ demand }) => demand.battery_current_a)).toEqual([-4, -2]);
    expect(design.energy?.unserved_wh).toBe(0);
    expect(
      new Set(design.scenarios?.map((scenario) => scenario.physical_configuration_digest)).size,
    ).toBe(1);
    expect(parseDcDesign(JSON.stringify(result)).result_digest).toBe(result.result_digest);
    const passport = design.scenarios![0]!.recommendation.options[0]!.passport;
    expect(passport.evaluator_revision).toBe('installed-system-proof/1.9.0');
    expect(passport.decisions).toContainEqual(
      expect.objectContaining({
        id: 'installed-pv:charging.solar:dispatch',
        status: 'satisfied',
        inputs: expect.objectContaining({
          raw_w: 400,
          available_input_w: 300,
          clipped_w: 100,
          delivered_output_w: 48,
        }),
      }),
    );
    expect(passport.decisions).toContainEqual(
      expect.objectContaining({
        id: 'source-protection:charging.solar.dc',
        status: 'satisfied',
      }),
    );
    const adverseInput = structuredClone(passport.input);
    const terms = adverseInput.architecture.power_topology.pv_array!.strings[0]!.wires[0]!;
    Object.assign(terms.leg, { insulation_voltage_v: 55 });
    const adverse = evaluateInstalledSystem(
      adverseInput,
      passport.component_bindings.map(({ record }) => record),
    );
    expect(adverse.decisions).toContainEqual(
      expect.objectContaining({
        id: 'installed-pv:charging.solar:pv-string-1',
        status: 'blocked',
      }),
    );
    Object.assign(terms.leg, { insulation_voltage_v: 150 });
    Object.assign(terms.from, { point_id: 'solar-b.negative' });
    const wrongTerminal = evaluateInstalledSystem(
      adverseInput,
      passport.component_bindings.map(({ record }) => record),
    );
    expect(wrongTerminal.decisions).toContainEqual(
      expect.objectContaining({
        id: 'installed-pv:charging.solar:pv-string-1',
        status: 'blocked',
      }),
    );
  });

  it('distinguishes a cold rejection from an incomplete bounded search', () => {
    const base = designPvRequirements();
    const candidate = designDcSystems({ ...base, max_design_attempts: 1 }).candidates[0]!;
    expect(candidate.search.state).toBe('incomplete');
    expect(candidate.status).toBe('unresolved');
    expect(candidate.solar?.electrical).toContainEqual(
      expect.objectContaining({
        code: 'absolute_cold_voc',
        status: 'BLOCKED',
      }),
    );
  });

  it('retains independent tracker assignments while enforcing shared input current', () => {
    const input = designPvRequirements(true);
    const result = designDcSystems(input).candidates[0]!;
    expect(
      result.status,
      JSON.stringify(result.search.attempts.map(({ status, issue }) => ({ status, issue }))),
    ).toBe('satisfied');
    expect(result.solar?.installation.strings.map((row) => row.tracker_id)).toEqual([
      'mppt-1',
      'mppt-2',
    ]);
    expect(
      result.solar?.fitted?.strings.map((row) => row.protector?.open_configuration_id),
    ).toEqual(['isolated', 'isolated']);
    const passport = result.scenarios![0]!.recommendation.options[0]!.passport;
    const withoutFault = structuredClone(passport.input);
    const pv = withoutFault.architecture.power_topology.pv_array!;
    Reflect.deleteProperty(pv, 'fault');
    const records = passport.component_bindings.map(({ record }) => record);
    const missingFault = evaluateInstalledSystem(withoutFault, records);
    expect(missingFault.decisions).toContainEqual(
      expect.objectContaining({
        id: 'installed-pv:charging.solar:pv-string-1',
        status: 'unresolved',
      }),
    );
    const reverseUnsafe = evaluateInstalledSystem(
      passport.input,
      records.map((record) => {
        if (!record.id.includes('zz-string-protector-72')) return record;
        const { engineering_verification_history: _, ...changed } = structuredClone(record);
        const breaker = changed.circuit_protection!;
        if (breaker.kind !== 'breaker') throw new Error('Expected a PV breaker fixture.');
        for (const row of breaker.applications)
          Object.assign(row.breaker!, { direction: 'line_to_load' });
        return verifySyntheticRecord(changed);
      }),
    );
    expect(reverseUnsafe.decisions).toContainEqual(
      expect.objectContaining({
        id: 'installed-pv:charging.solar:pv-string-1',
        status: 'blocked',
      }),
    );
    const over = withController(input, (record) => {
      record.engineering_profile!.pv_controller_limits!.maximum_total_isc_a.value = 10;
    });
    const adverse = designDcSystems({ ...over, max_design_attempts: 2 }).candidates[0]!;
    expect(adverse.search.attempts.some((attempt) => attempt.status === 'blocked')).toBe(true);
    expect(adverse.status).not.toBe('satisfied');
  });

  it('distinguishes hot/startup, operating current, short circuit and oversizing failures', () => {
    const input = withController(designPvRequirements(), (controller) => {
      const tracker = controller.engineering_profile!.trackers![0]!;
      tracker.operating_min_v!.value = 45;
      tracker.start_headroom_v!.value = 20;
      tracker.max_imp_a!.value = 8;
      tracker.max_isc_a!.value = 10;
      tracker.power_limits![0]!.clipping = 'prohibited';
      controller.engineering_profile!.pv_controller_limits!.output_clipping.value = false;
    });
    const array = solarArrayChoices(input).choices.find((row) => row.series_count === 2)!;
    const controller = input.catalog.find((row) => row.product_role === 'solar_charge_controller')!;
    const terminals = pvTerminalChoices(controller, array)[0]!;
    const result = evaluateSolarArray(input, array, controller, terminals, 24);
    expect(result.status).toBe('blocked');
    expect(
      result.electrical.filter((row) => row.status === 'BLOCKED').map(({ code }) => code),
    ).toEqual(
      expect.arrayContaining([
        'operating_lower_voltage',
        'start_headroom',
        'pv_operating_current',
        'pv_short_circuit_current',
        'conditional_pv_power',
        'aggregate_controller_input_power',
      ]),
    );
  });

  it('keeps unknown temperature, resource and tracker evidence distinct from a known fixed mounting conflict', () => {
    const base = designPvRequirements();
    const array = solarArrayChoices(base).choices.find((row) => row.series_count === 2)!;
    const controller = base.catalog.find((row) => row.product_role === 'solar_charge_controller')!;
    const placements = pvTerminalChoices(controller, array)[0]!;
    const { cell_conditions: _cell, ...noCell } = base.solar!;
    const unknown = evaluateSolarArray(
      { ...base, solar: noCell },
      array,
      controller,
      placements,
      24,
    );
    expect(unknown.status).toBe('unresolved');
    expect(unknown.max_voc_v).toBeNull();
    const { resource_assumption_id: _resource, ...noResource } = base.solar!;
    expect(
      evaluateSolarArray({ ...base, solar: noResource }, array, controller, placements, 24).status,
    ).toBe('unresolved');
    const unsupported = withController(base, (record) => {
      record.engineering_profile!.trackers![0]!.grouping_status = 'unresolved';
    }).catalog.find((row) => row.product_role === 'solar_charge_controller')!;
    expect(pvTerminalChoices(unsupported, array)).toEqual([]);
    const fixed = designDcSystems({ ...base, solar: { ...base.solar!, fixed_module_count: 3 } })
      .candidates[0]!;
    expect(fixed.status).toBe('blocked');
    expect(fixed.search.state).toBe('exhausted');
  });
});
