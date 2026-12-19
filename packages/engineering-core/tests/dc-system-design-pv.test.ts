import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import {
  designCorrectedPvRequirements,
  designPvRequirements,
} from './fixtures/dc-design-products.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import {
  evaluateSolarArray,
  pvTerminalChoices,
  solarArrayChoices,
} from '../src/dc-system-design-pv.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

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
    expect(passport.evaluator_revision).toBe('installed-system-proof/1.39.0');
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
        actual: 4 * 32 * 1.105,
        limit: 110,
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
    // The checkpoint replay records the original omission. Revision 2 below
    // evaluates this same mismatch as an independently inapplicable clearing row.
    const legacyMismatch = revisePvRecord(
      passport,
      (row) => row.id.includes('zz-string-protector-72'),
      (row) => {
        const rating = row.circuit_protection!;
        if (rating.kind !== 'breaker') throw new Error('Expected the fictional breaker.');
        Object.assign(rating.applications[0]!.total_clearing!, { voltage_v: { min: 12, max: 24 } });
      },
    );
    expect(pvString(evaluateInstalledSystem(passport.input, legacyMismatch))?.status).toBe(
      'satisfied',
    );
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

const pvString = (passport: ReturnType<typeof evaluateInstalledSystem>, n = 1) =>
  passport.decisions.find(({ id }) => id === 'installed-pv:charging.solar:pv-string-' + n);

function revisePvRecord(
  passport: ReturnType<typeof evaluateInstalledSystem>,
  match: (record: ComponentLibraryRecord) => boolean,
  change: (record: ComponentLibraryRecord) => void,
) {
  return passport.component_bindings.map(({ record }) => {
    if (!match(record)) return record;
    const { engineering_verification_history: _, ...copy } = structuredClone(record);
    change(copy);
    return verifySyntheticRecord(copy);
  });
}

describe('exact E4 PV correction revision', () => {
  // The ordinary source replaces one stock assembly within the full routed
  // system. Keep the other exact component and project premises independent.
  it('binds a published keyed PV cable and withholds only its condition-dependent contact duty', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ordinary-keyed-pv-rating-'));
    const reference = designCorrectedPvRequirements(false, true);
    const originalId = 'fixture.aster.e4-keyed-cable-positive-positive';
    const product = (ambientMaximum: number, voltage: number) =>
      prepareHtmlProduct(
        'Junco Keyed Array Lead',
        'JKL-20',
        [
          ['Factory DC cable ends', 'end-a, end-b'],
          ['Factory DC cable length', '2 m'],
          ['Factory DC cable conductor area', '4 mm²'],
          ['Factory DC cable conductor material', 'Copper'],
          ['Factory DC cable insulation type', 'fictional-jacket'],
          ...['end-a', 'end-b'].flatMap((id): [string, string][] => [
            ['DC bidirectional power port ' + id, '10 to 150 VDC'],
            ['Connection point ' + id + ' on port ' + id, 'Mating connector'],
            ['Terminal ' + id + ': DC mating interface', 'aster-e4-keyed-positive-cable'],
            ['Terminal ' + id + ': accepted mates', 'aster-e4-keyed-positive-equipment'],
            ['Terminal ' + id + ': DC polarity', 'Positive'],
            ['Terminal ' + id + ': DC mating working voltage', voltage + ' VDC'],
            [
              'Terminal ' + id + ': DC mating continuous current at ambient',
              '20 A at 0 to ' + ambientMaximum + ' °C',
            ],
            ['Terminal ' + id + ': DC mating fault energy withstand', '25 A²s'],
            ['Terminal ' + id + ': DC mating maximum conductor temperature', '90 °C'],
          ]),
        ],
        'Fictional Junco Wireworks',
      );
    const admit = async (folder: string, maximum: number, voltage: number) => {
      const directory = join(root, folder);
      await mkdir(directory);
      const prepared = await product(maximum, voltage);
      expect(prepared.preparation_revision).toBe('engineering-ingestion-contract.v12');
      return admitTestProduct(prepared, directory, {
        approved_fields: ['ports', 'connection_points', 'preterminated_dc_cable'],
        product_role: 'other',
        category: 'other',
      });
    };
    try {
      const ordinary = await admit('covered', 40, 150);
      const narrow = await admit('outside', 10, 150);
      const underVoltage = await admit('adverse', 10, 60);
      expect(ordinary.verified.connection_points?.map(({ dc_mating }) => dc_mating)).toEqual(
        ['end-a', 'end-b'].map(() =>
          expect.objectContaining({
            conductor: 'positive',
            continuous_a: 20,
            attribute_conditions: { continuous_a: { ambient_c: { min: 0, max: 40 } } },
          }),
        ),
      );
      const generated = designDcSystems({
        ...reference,
        catalog: reference.catalog.map((record) =>
          record.id === originalId ? ordinary.verified : record,
        ),
        cables: reference.cables.map((cable) =>
          cable.assembly_component_id === originalId
            ? {
                ...cable,
                assembly_component_id: ordinary.verified.id,
                cable: { ...cable.cable, insulation_type: 'fictional-jacket' },
              }
            : cable,
        ),
      }).candidates[0]!;
      const covered = generated.scenarios?.[0]?.recommendation.options[0]?.passport;
      expect(
        covered,
        JSON.stringify(
          generated.search.attempts.map(({ choices, status, issue }) => ({
            status,
            issue,
            mating: Object.entries(choices).filter(([key]) => key.startsWith('pv-mating:')),
          })),
        ),
      ).toBeDefined();
      const strings = covered!.input.architecture.power_topology.pv_array!.strings;
      const fitted = new Set(
        covered!.input.architecture.installation.component_instances!.flatMap(
          ({ id, component_id }) => (component_id === ordinary.verified.id ? [id] : []),
        ),
      );
      const index = strings.findIndex(({ wires }) =>
        wires.some(
          ({ connector_assembly }) =>
            connector_assembly && fitted.has(connector_assembly.instance_id),
        ),
      );
      expect(
        index,
        JSON.stringify({
          fitted: [...fitted],
          strings: strings.map(({ wires }) =>
            wires.map(({ connector_assembly }) => connector_assembly ?? null),
          ),
          attempts: generated.search.attempts,
        }),
      ).toBeGreaterThanOrEqual(0);
      const fittedId = strings[index]!.wires.find(
        ({ connector_assembly }) =>
          connector_assembly && fitted.has(connector_assembly.instance_id),
      )!.connector_assembly!.instance_id;
      expect(pvString(covered!, index + 1)?.status).toBe('satisfied');
      const recheck = (replacement: ComponentLibraryRecord) =>
        evaluateInstalledSystem(
          covered!.input,
          covered!.component_bindings.map(({ record }) =>
            record.id === ordinary.verified.id ? replacement : record,
          ),
        );
      const outside = recheck(narrow.verified);
      const adverse = recheck(underVoltage.verified);
      const unverified = recheck(ordinary.unverified);
      expect(pvString(outside, index + 1)?.status).toBe('unresolved');
      expect(pvString(adverse, index + 1)?.status).toBe('blocked');
      expect(pvString(unverified, index + 1)?.status).toBe('unresolved');
      const checks = (passport: typeof outside, current: string, voltage: string) =>
        expect(pvString(passport, index + 1)?.inputs).toMatchObject({
          mating_checks: expect.arrayContaining([
            expect.objectContaining({
              instance_id: fittedId,
              point_id: 'end-a',
              result: expect.objectContaining({
                checks: expect.arrayContaining([
                  expect.objectContaining({ attribute: 'continuous_a', status: current }),
                  expect.objectContaining({ attribute: 'working_voltage_v', status: voltage }),
                ]),
              }),
            }),
          ]),
        });
      checks(covered!, 'satisfied', 'satisfied');
      checks(outside, 'unresolved', 'satisfied');
      checks(adverse, 'unresolved', 'blocked');
      checks(unverified, 'unresolved', 'unresolved');
      captureEngineeringProof('ordinary-fitted-pv-connector-rating-scope', {
        reviewed_publications: [ordinary.review, narrow.review, underVoltage.review],
        covered,
        outside,
        adverse,
        unverified,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 120_000);

  it('independently applies clearing current, voltage, time constant and sustained reverse duty', () => {
    const design = designDcSystems(designCorrectedPvRequirements(true)).candidates[0]!;
    expect(
      design.status,
      JSON.stringify(design.search.attempts.map(({ status, issue }) => [status, issue])),
    ).toBe('satisfied');
    const passport = design.scenarios![0]!.recommendation.options[0]!.passport;
    expect(passport.evaluator_revision).toBe('installed-system-proof/1.39.0');
    expect(pvString(passport)?.inputs).toMatchObject({
      reverse_current_a: 12,
      protection_checks: {
        application: 'satisfied',
        interruption: 'satisfied',
        total_clearing: 'satisfied',
        reverse_continuity: 'satisfied',
        reverse_withstand: 'satisfied',
      },
    });
    const variants = [
      ['voltage_v', { min: 12, max: 24 }, 'blocked'],
      ['dc_time_constant_ms', { min: 3, max: 4 }, 'blocked'],
      ['prospective_a', { min: 10, max: 12 }, 'blocked'],
      ['dc_time_constant_ms', undefined, 'unresolved'],
    ] as const;
    for (const [key, value, expected] of variants) {
      const records = revisePvRecord(
        passport,
        (row) => row.id.includes('zz-string-protector-72'),
        (row) => {
          const rating = row.circuit_protection!;
          if (rating.kind !== 'breaker') throw new Error('Expected the fictional breaker.');
          const clearing = rating.applications[0]!.total_clearing!;
          if (value === undefined) Reflect.deleteProperty(clearing, key);
          else Object.assign(clearing, { [key]: value });
        },
      );
      const decision = pvString(evaluateInstalledSystem(passport.input, records));
      expect(decision?.status, key).toBe(expected);
      expect(decision?.inputs).toMatchObject({
        protection_checks: { interruption: 'satisfied', total_clearing: expected },
      });
    }
    for (const [field, change] of [
      ['time', { maximum_s: 0.02 }],
      ['reverse_withstand', { maximum_a2s: 1.1 }],
    ] as const) {
      const records = revisePvRecord(
        passport,
        (row) => row.id.includes('zz-string-protector-72'),
        (row) => {
          const rating = row.circuit_protection!;
          if (rating.kind !== 'breaker') throw new Error('Expected the fictional breaker.');
          Object.assign(rating.applications[0]!.total_clearing!, change);
        },
      );
      const excessive = pvString(evaluateInstalledSystem(passport.input, records));
      expect(excessive?.status).toBe('blocked');
      expect(excessive?.inputs).toMatchObject({
        protection_checks: {
          interruption: 'satisfied',
          total_clearing: 'satisfied',
          [field]: 'blocked',
        },
      });
    }
    const conditioned = revisePvRecord(
      passport,
      (row) => row.id.includes('zz-string-protector-72'),
      (row) => {
        const rating = row.circuit_protection!;
        if (rating.kind !== 'breaker') throw new Error('Expected the fictional breaker.');
        Object.assign(rating.applications[0]!, {
          additional_conditions: ['requires fictional enclosed assembly'],
        });
      },
    );
    expect(pvString(evaluateInstalledSystem(passport.input, conditioned))?.status).toBe(
      'unresolved',
    );

    const gap = structuredClone(passport.input);
    Object.assign(gap.architecture.power_topology.pv_array!.fault!.prospective_a, { min: 10 });
    const decision = pvString(
      evaluateInstalledSystem(
        gap,
        passport.component_bindings.map(({ record }) => record),
      ),
    );
    expect(decision?.status).toBe('unresolved');
    expect(decision?.inputs).toMatchObject({
      protection_checks: {
        interruption: 'satisfied',
        total_clearing: 'satisfied',
        reverse_continuity: 'unresolved',
      },
    });
  });

  it('qualifies generated keyed cable assemblies and preserves known physical mate failures and unknowns', () => {
    const result = designDcSystems(designCorrectedPvRequirements(false, true));
    const design = result.candidates[0]!;
    expect(
      design.status,
      JSON.stringify(design.search.attempts.map(({ status, issue }) => [status, issue])),
    ).toBe('satisfied');
    expect(result.schema_version).toBe('dc-system-design-result.v6');
    expect(
      design.solar?.fitted?.strings.map((s) =>
        s.wires.map((w) => w.connector_assembly?.instance_id),
      ),
    ).toEqual([
      ['pv-string-1.wire.1.assembly', 'pv-string-1.wire.2.assembly', 'pv-string-1.wire.3.assembly'],
      ['pv-string-2.wire.1.assembly', 'pv-string-2.wire.2.assembly', 'pv-string-2.wire.3.assembly'],
    ]);
    expect(design.solar?.max_voc_v).toBeCloseTo(70.72);
    expect(design.solar?.min_vmp_v).toBeCloseTo(43);
    expect(design.solar?.electrical).toContainEqual(
      expect.objectContaining({
        code: 'aggregate_tracker_short_circuit_current',
        actual: 11,
        status: 'ELIGIBLE',
      }),
    );
    expect(design.solar?.delivered_energy_wh).toBeCloseTo(48);
    expect(design.energy?.ending_wh).toBeCloseTo(544.8);
    expect(new Set(design.scenarios?.map((s) => s.physical_configuration_digest)).size).toBe(1);
    expect(parseDcDesign(JSON.stringify(result)).result_digest).toBe(result.result_digest);

    const passport = design.scenarios![0]!.recommendation.options[0]!.passport;
    const restrictive = revisePvRecord(
      passport,
      (row) => row.product_role === 'solar_charge_controller',
      (row) => {
        const exact = row.power_paths!.find((path) => path.from_port === 'solar-b')!;
        Object.assign(exact.dc_conversion!, { input_voltage_v: { min: 20, max: 55 } });
      },
    );
    const exactRecheck = pvString(evaluateInstalledSystem(passport.input, restrictive), 2);
    expect(exactRecheck?.status).toBe('blocked');
    expect(exactRecheck?.inputs).toMatchObject({
      exact_input_checks: expect.arrayContaining([
        expect.objectContaining({
          code: 'exact_input_path_window',
          subject: 'solar-b',
          status: 'BLOCKED',
        }),
      ]),
    });
    for (const state of [
      'incompatible',
      'unknown-mating',
      'unknown-rating',
      'underrated',
    ] as const) {
      const records = revisePvRecord(
        passport,
        (record) => record.product_role === 'solar_charge_controller',
        (record) => {
          const point = record.connection_points!.find(({ id }) => id === 'solar-a.negative')!;
          const joint = point.dc_mating!;
          if (state === 'incompatible')
            Object.assign(joint, { accepted_mate_interface_ids: ['other-key'] });
          if (state === 'unknown-mating')
            Reflect.deleteProperty(joint, 'accepted_mate_interface_ids');
          if (state === 'unknown-rating') Reflect.deleteProperty(joint, 'continuous_a');
          if (state === 'underrated') Object.assign(joint, { continuous_a: 4 });
        },
      );
      const replay = evaluateInstalledSystem(passport.input, records);
      expect(pvString(replay)?.status, state).toBe(
        state.startsWith('unknown') ? 'unresolved' : 'blocked',
      );
      expect(
        replay.input.architecture.power_topology.pv_array!.strings[0]!.wires[0]!.from.point_id,
      ).toBe('solar-a.negative');
    }
  });

  it('rejects restrictive exact limits on the non-representative physical input and conversion path', () => {
    const base = designCorrectedPvRequirements(true);
    const input = withController(base, (controller) => {
      const port = controller.ports!.find((row) => row.id === 'solar-b')!;
      Object.assign(port, {
        current_a: 4,
        pv_input_limits: {
          ...port.pv_input_limits!,
          maximum_open_circuit_v: 65,
          maximum_short_circuit_a: 5,
        },
      });
      const path = controller.power_paths!.find((row) => row.from_port === 'solar-b')!;
      Object.assign(path.dc_conversion!, {
        input_voltage_v: { min: 20, max: 55 },
        maximum_input_a: 4,
      });
    });
    const array = solarArrayChoices(input).choices.find((row) => row.series_count === 2)!;
    const controller = input.catalog.find((row) => row.product_role === 'solar_charge_controller')!;
    const placements = pvTerminalChoices(controller, array)[0]!;
    const report = evaluateSolarArray(input, array, controller, placements, 24);
    expect(report.status).toBe('blocked');
    expect(
      report.electrical
        .filter((row) => row.status === 'BLOCKED')
        .map(({ subject, code }) => [subject, code]),
    ).toEqual([
      ['solar-b', 'exact_input_path_window'],
      ['solar-b', 'exact_input_absolute_voc'],
      ['solar-b', 'exact_input_short_circuit'],
      ['solar-b', 'exact_input_operating_current'],
      ['solar-b', 'exact_path_operating_current'],
    ]);
  });

  it('applies a second tracker path power limit only as authorized clipping', () => {
    const base = designCorrectedPvRequirements(true);
    const checked = (allow: boolean) => {
      const input = withController(base, (controller) => {
        const path = controller.power_paths!.find((row) => row.from_port === 'solar-b')!;
        Object.assign(path.dc_conversion!, { maximum_input_w: 80 });
        controller.engineering_profile!.trackers![1]!.power_limits![0]!.clipping = allow
          ? 'permitted'
          : 'prohibited';
      });
      const controller = input.catalog.find(
        (row) => row.product_role === 'solar_charge_controller',
      )!;
      const array = solarArrayChoices(input).choices.find((row) => row.series_count === 2)!;
      return evaluateSolarArray(
        input,
        array,
        controller,
        pvTerminalChoices(controller, array)[0]!,
        24,
      );
    };
    expect(checked(true)).toMatchObject({ status: 'satisfied', usable_input_w: 280 });
    expect(checked(false)).toMatchObject({
      status: 'blocked',
      controller_operating_status: 'blocked',
    });
  });

  it('retains fault coverage while dark and retains energy and coordination failures', () => {
    const base = designCorrectedPvRequirements();
    const point = base.operating_cases[0]!;
    const input: DcDesignInput = {
      ...base,
      max_design_attempts: 2,
      operating_cases: [
        {
          ...point,
          changes: [{ ...point.changes![0]!, solar_available_fraction: 0, requested_charge_a: 0 }],
        },
      ],
      solar: { ...base.solar!, minimum_delivered_energy_wh: 0 },
    };
    const dark = designDcSystems(input).candidates[0]!;
    expect(dark.status).toBe('satisfied');
    const later = dark.scenarios!.at(-1)!;
    expect(
      later.demand.source_dispatch!.find((s) => s.source_id === 'solar')?.delivered_output_w,
    ).toBe(0);
    expect(later.recommendation.options[0]!.passport.decisions).toContainEqual(
      expect.objectContaining({
        id: 'source-protection:charging.solar.dc',
        status: 'satisfied',
      }),
    );
    expect(new Set(dark.scenarios!.map((s) => s.physical_configuration_digest)).size).toBe(1);
    const unmet = designDcSystems({
      ...input,
      solar: { ...input.solar!, minimum_delivered_energy_wh: 49 },
    }).candidates[0]!;
    expect(unmet.search.attempts).toContainEqual(
      expect.objectContaining({
        status: 'blocked',
        issue: expect.stringContaining('solar-energy-goal'),
      }),
    );
    const open = designDcSystems({
      ...input,
      max_design_attempts: 1,
      solar: { ...input.solar!, minimum_reference_power_w: 200, fixed_module_count: 2 },
      charging_control: { ...input.charging_control!, coordination: 'fixed_output' },
    }).candidates[0]!;
    expect(open.scenarios?.[0]?.charging.status).toBe('blocked');
    expect(open.scenarios?.[0]?.dispatch_status).toBe('unresolved');
    expect(open.status).not.toBe('satisfied');
  });
});
