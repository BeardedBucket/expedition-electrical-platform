import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateBatteryChargeAcceptance,
  evaluateChargingSourceScenario,
  type BatteryEngineeringInput,
  type ChargingSourceScenarioResult,
} from '../src/index.js';
import { loadComponentLibraryFile } from '../src/component-library-loader.js';
import { evaluateCanonicalBatteryChargeAcceptance } from '../src/canonical-battery-charge.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type { InstalledBatteryBasis } from '../src/conditional-engineering.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import type { ChargingBusPoint } from '../src/charging-control.js';

const battery: BatteryEngineeringInput = {
  id: 'synthetic-battery',
  nominalVoltageV: 24,
  nominalCapacityAh: 100,
  allowedSeriesCount: { min: 1, max: 2 },
  allowedParallelCount: { min: 1, max: 4 },
  chargeCurrent: { recommendedA: 50 },
};

const scenario = (
  currentA: number | undefined,
  overrides: Partial<ChargingSourceScenarioResult> = {},
): ChargingSourceScenarioResult => ({
  scenarioId: 'synthetic-source',
  batteryVoltageV: 24,
  severity: 'PASS',
  code: 'charging_sources.pass',
  message: 'resolved',
  installedCapability: {
    currentA,
    powerW: currentA === undefined ? 0 : currentA * 24,
    totalResolved: true,
    sourceIds: ['source'],
  },
  activeConfiguredCapability: {
    currentA,
    powerW: currentA === undefined ? 0 : currentA * 24,
    totalResolved: true,
    sourceIds: ['source'],
  },
  availableCapability: {
    currentA,
    powerW: currentA === undefined ? 0 : currentA * 24,
    totalResolved: true,
    sourceIds: ['source'],
  },
  contributingSources: [],
  inactiveSources: [],
  unresolvedSources: [],
  invalidSources: [],
  issues: [],
  ...overrides,
});

describe('battery charge acceptance coordination', () => {
  it('scales recommended current by parallel count, not series count', () => {
    expect(
      evaluateBatteryChargeAcceptance({
        battery,
        selectedTopology: { seriesCount: 1, parallelCount: 2 },
        chargingScenario: scenario(30),
      }),
    ).toMatchObject({ bankRecommendedChargeA: 100 });
    expect(
      evaluateBatteryChargeAcceptance({
        battery,
        selectedTopology: { seriesCount: 2, parallelCount: 1 },
        chargingScenario: scenario(30),
      }),
    ).toMatchObject({ bankRecommendedChargeA: 50 });
  });

  it('reports current within guidance without resolving continuous acceptance', () => {
    expect(
      evaluateBatteryChargeAcceptance({
        battery,
        selectedTopology: { seriesCount: 1, parallelCount: 1 },
        chargingScenario: scenario(30),
      }),
    ).toMatchObject({
      severity: 'CONDITIONAL',
      guidanceExceeded: false,
      guidanceCompatibleChargeA: 30,
      usableContinuousChargeA: undefined,
      hardAcceptanceResolved: false,
    });
  });

  it('leaves acceptance unresolved when recommendation and maximum are both absent', () => {
    const result = evaluateBatteryChargeAcceptance({
      battery: { ...battery, chargeCurrent: undefined },
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario: scenario(30),
    });
    expect(result).toMatchObject({ severity: 'CONDITIONAL', usableContinuousChargeA: undefined });
  });

  it('makes recommendation exceedance conditional when maximum acceptance is unknown', () => {
    expect(
      evaluateBatteryChargeAcceptance({
        battery,
        selectedTopology: { seriesCount: 1, parallelCount: 1 },
        chargingScenario: scenario(80),
      }),
    ).toMatchObject({
      severity: 'CONDITIONAL',
      guidanceExceeded: true,
      hardAcceptanceResolved: false,
      usableContinuousChargeA: undefined,
    });
  });

  it('retains a control dependency when available capacity exceeds continuous acceptance', () => {
    const result = evaluateBatteryChargeAcceptance({
      battery: { ...battery, chargeCurrent: { recommendedA: 50, maximumContinuousA: 60 } },
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario: scenario(80),
    });
    expect(result).toMatchObject({
      severity: 'CONDITIONAL',
      usableContinuousChargeA: undefined,
      staticChargeCapacityBoundA: 60,
      limitingBasis: 'battery.maximum_continuous',
    });
  });

  it('does not use protection limit as normal maximum', () => {
    const result = evaluateBatteryChargeAcceptance({
      battery: {
        ...battery,
        chargeCurrent: { recommendedA: 50, maximumContinuousA: 60, protectionLimitA: 100 },
      },
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario: scenario(80),
    });
    expect(result).toMatchObject({
      bankProtectionLimitA: 100,
      staticChargeCapacityBoundA: 60,
      usableContinuousChargeA: undefined,
    });
  });

  it('propagates invalid topology and source scenario failures', () => {
    expect(
      evaluateBatteryChargeAcceptance({
        battery,
        selectedTopology: { seriesCount: 1, parallelCount: 5 },
        chargingScenario: scenario(30),
      }).severity,
    ).toBe('FAIL');
    expect(
      evaluateBatteryChargeAcceptance({
        battery,
        selectedTopology: { seriesCount: 1, parallelCount: 1 },
        chargingScenario: scenario(30, { severity: 'FAIL' }),
      }).severity,
    ).toBe('FAIL');
  });

  it('preserves known facts while propagating conditional source status', () => {
    const result = evaluateBatteryChargeAcceptance({
      battery,
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario: scenario(40, {
        severity: 'CONDITIONAL',
        availableCapability: {
          currentA: 40,
          powerW: 960,
          totalResolved: false,
          sourceIds: ['source'],
        },
      }),
    });
    expect(result).toMatchObject({
      severity: 'CONDITIONAL',
      sourceAvailableA: 40,
      bankRecommendedChargeA: 50,
    });
  });

  it('requires a proven voltage basis when only source power is available', () => {
    const result = evaluateBatteryChargeAcceptance({
      battery,
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario: scenario(undefined, {
        batteryVoltageV: undefined,
        availableCapability: { powerW: 1200, totalResolved: true, sourceIds: ['source'] },
      }),
    });
    expect(result.severity).toBe('CONDITIONAL');
  });

  it('rejects an explicitly incompatible voltage basis', () => {
    const result = evaluateBatteryChargeAcceptance({
      battery,
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario: scenario(30, { batteryVoltageV: 48 }),
    });
    expect(result.severity).toBe('FAIL');
  });

  it('uses the evaluated source capability after a configured source limit', () => {
    const sourceResult = evaluateChargingSourceScenario({
      scenarioId: 'limited-source',
      batteryVoltageV: 24,
      sources: [
        {
          id: 'source',
          sourceType: 'shore_charger',
          active: true,
          availability: 'available',
          installedCurrentA: 80,
          configuredCurrentLimitA: 50,
        },
      ],
    });
    const result = evaluateBatteryChargeAcceptance({
      battery: { ...battery, chargeCurrent: { recommendedA: 50, maximumContinuousA: 60 } },
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario: sourceResult,
    });
    expect(result).toMatchObject({
      sourceAvailableA: 50,
      staticChargeCapacityBoundA: 50,
      usableContinuousChargeA: undefined,
      severity: 'CONDITIONAL',
    });
  });

  it('coordinates the canonical Epoch battery through the component loader', async () => {
    const loaded = await loadComponentLibraryFile(
      path.resolve('data/components/epoch-batteries.b24100a-c.yaml'),
    );
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const component = loaded.value;
    const source30 = scenario(30, { batteryVoltageV: 25.6, scenarioId: 'epoch-30a' });
    const source80 = scenario(80, { batteryVoltageV: 25.6, scenarioId: 'epoch-80a' });
    expect(
      evaluateCanonicalBatteryChargeAcceptance({
        component,
        instanceId: 'storage',
        selectedTopology: { seriesCount: 1, parallelCount: 1 },
        chargingScenario: source30,
      }),
    ).toMatchObject({
      canonicalAuthority: 'current_content',
      severity: 'CONDITIONAL',
      selectedBankVoltageV: 25.6,
      publicationComparison: {
        unitRecommendationA: 50,
        bankRecommendationA: 50,
        comparedCurrentA: 30,
        status: 'within_recommendation',
        use: 'publication_observation',
      },
      hardAcceptanceResolved: false,
      usableContinuousChargeA: undefined,
    });
    expect(
      evaluateCanonicalBatteryChargeAcceptance({
        component: { ...component, verification_status: 'unverified' },
        instanceId: 'storage',
        selectedTopology: { seriesCount: 1, parallelCount: 1 },
        chargingScenario: source30,
      }),
    ).toMatchObject({
      canonicalAuthority: 'withheld',
      publicationComparison: { use: 'publication_observation' },
      hardAcceptanceResolved: false,
    });
    expect(
      evaluateCanonicalBatteryChargeAcceptance({
        component,
        instanceId: 'storage',
        selectedTopology: { seriesCount: 1, parallelCount: 2 },
        chargingScenario: source80,
      }),
    ).toMatchObject({
      severity: 'CONDITIONAL',
      publicationComparison: { unitRecommendationA: 50, status: 'unresolved' },
      hardAcceptanceResolved: false,
    });
    expect(
      evaluateCanonicalBatteryChargeAcceptance({
        component,
        instanceId: 'storage',
        selectedTopology: { seriesCount: 1, parallelCount: 1 },
        chargingScenario: source80,
      }),
    ).toMatchObject({
      severity: 'CONDITIONAL',
      publicationComparison: {
        comparedCurrentA: 80,
        status: 'above_recommendation',
        basis: 'source_available_if_all_reaches_bank',
      },
      bankMaximumContinuousChargeA: undefined,
      usableContinuousChargeA: undefined,
    });
  });
});

const installed = (max?: number, chargeRange = true): ComponentLibraryRecord =>
  verifySyntheticRecord({
    id: 'fixture.conditional-charge',
    model: 'Synthetic Bank',
    product_role: 'battery',
    verification_status: 'verified',
    electrical: { nominal_voltage_v: 24 },
    ports: [
      {
        id: 'battery',
        domain: 'dc',
        direction: 'bidirectional',
        voltage_v: { min: 20, max: 29.2 },
      },
    ],
    battery: {
      nominal_capacity_ah: 100,
      ...(chargeRange ? { charging_voltage_range_v: { min: 22, max: 28 } } : {}),
      ...(max === undefined
        ? {}
        : {
            charge_current: { maximum_continuous_a: max },
          }),
    },
    conditional_engineering: {
      kind: 'battery_bank',
      model: 'Synthetic Bank',
      source_ref_id: 'synthetic.manual',
      locator: 'Synthetic ratings',
      dc_class_v: 24,
      continuous_discharge_a: 120,
      peak_discharge_a: 200,
      peak_duration_s: 60,
      recommended_charge_a: 50,
      max_series: 2,
      max_parallel: 4,
      observations: ['Synthetic source conditions are separate from actual installation.'],
    },
  } as const) as ComponentLibraryRecord;

const fitted = (n = 1): InstalledBatteryBasis => ({
  assumption_id: 'fitted',
  instance_id: 'storage',
  ...(n === 1 ? {} : { matched_installation: 'confirmed' }),
  members: Array.from({ length: n }, (_, i) => ({
    unit_id: 'battery.' + i,
    component_id: 'fixture.conditional-charge',
    publication_applicability: 'confirmed',
    age_group: 'same',
    capacity_ah: 100,
    state_of_charge_percent: 70,
  })),
  charge: {
    version: 'conditional-battery-charge.v1',
    operating_envelope: 'established',
    ...(n === 1 ? {} : { sharing: { basis: 'confirmed', maximum_branch_fraction: 1 / n } }),
  },
});

const point = (outputA: number, loadA: number): Omit<ChargingBusPoint, 'source_available_w'> => ({
  bus_voltage_v: 24,
  source_dispatched_w: outputA * 24,
  load_bus_w: loadA * 24,
  battery_current_limit_a: 55,
  charge_enabled: true,
  active_source_ids: ['source'],
  control: {
    version: 'shared-charging-control.v1',
    assumption_id: 'installed-control',
    bank_id: 'bank',
    coordination: 'battery_current_feedback',
    load_step_response: 'confirmed',
    bms_response: 'confirmed',
    intervals: [],
    sources: [
      {
        source_id: 'source',
        voltage_target_v: 28,
        stage: 'bulk',
        reverse_current_blocking: 'confirmed',
      },
    ],
  },
});

const qualified = (
  opts: Partial<Parameters<typeof evaluateCanonicalBatteryChargeAcceptance>[0]> = {},
) =>
  evaluateCanonicalBatteryChargeAcceptance({
    component: installed(),
    instanceId: 'storage',
    selectedTopology: { seriesCount: 1, parallelCount: 1 },
    chargingScenario: scenario(80),
    fittedBasis: fitted(),
    ...opts,
  });

describe('canonical conditional charge qualification', () => {
  it('compares the bound terminal voltage with the charge window and the separate port range', () => {
    const at = (
      v: number,
      n = 1,
      component = installed(55),
      observed?: number,
      memberVoltages?: readonly number[],
    ) => {
      const p = point(30, 0);
      const fittedBasis = fitted(n);
      return qualified({
        component,
        selectedTopology: { seriesCount: n, parallelCount: 1 },
        fittedBasis: {
          ...fittedBasis,
          members: fittedBasis.members.map((member, i) => ({
            ...member,
            observed_terminal_voltage_v: memberVoltages?.[i],
          })),
          charge: { ...fittedBasis.charge!, observed_terminal_voltage_v: observed },
        },
        chargingScenario: scenario(30, {
          batteryVoltageV: v,
          availableCapability: {
            currentA: 30,
            powerW: 30 * v,
            totalResolved: true,
            sourceIds: ['source'],
          },
        }),
        operatingPoint: {
          ...p,
          bus_voltage_v: v,
          source_dispatched_w: 30 * v,
          control: {
            ...p.control!,
            sources: [{ ...p.control!.sources[0]!, voltage_target_v: 60 }],
          },
        },
      });
    };
    expect(at(48)).toMatchObject({ severity: 'FAIL', hardAcceptanceResolved: false });
    expect(at(48, 1, installed(55, false)).severity).toBe('FAIL');
    expect(at(21)).toMatchObject({ severity: 'FAIL', hardAcceptanceResolved: false });
    expect(at(22).hardAcceptanceResolved).toBe(true);
    expect(at(28).hardAcceptanceResolved).toBe(true);
    expect(at(28.01).severity).toBe('FAIL');
    expect(at(24, 1, installed(55, false))).toMatchObject({
      severity: 'CONDITIONAL',
      hardAcceptanceResolved: false,
    });
    expect(at(48, 2).hardAcceptanceResolved).toBe(false);
    expect(at(48, 2, installed(55), undefined, [24, 24]).hardAcceptanceResolved).toBe(true);
    expect(at(48, 2, installed(55), undefined, [21, 27]).severity).toBe('FAIL');
    expect(at(43, 2).severity).toBe('FAIL');
    expect(at(24, 1, installed(55), 26)).toMatchObject({
      code: 'battery.charge_acceptance.voltage_incompatible',
      hardAcceptanceResolved: false,
    });
  });
  it('keeps one-unit recommendation separate from a hard charge ceiling', () => {
    expect(qualified({ chargingScenario: scenario(30) })).toMatchObject({
      canonicalAuthority: 'current_content',
      severity: 'CONDITIONAL',
      guidanceCompatibleChargeA: 30,
      bankRecommendedChargeA: 50,
      hardAcceptanceResolved: false,
      publicationComparison: { use: 'applicable_guidance', status: 'within_recommendation' },
    });
    const missing = fitted();
    expect(
      qualified({
        fittedBasis: {
          ...missing,
          members: [{ ...missing.members[0]!, publication_applicability: undefined }],
        },
      }),
    ).toMatchObject({
      severity: 'CONDITIONAL',
      bankRecommendedChargeA: undefined,
      publicationComparison: { use: 'publication_observation' },
    });
  });

  it('allows qualified parallel guidance and keeps hypothetical sharing outside authority', () => {
    const topology = { seriesCount: 1, parallelCount: 2 };
    expect(qualified({ selectedTopology: topology, fittedBasis: fitted(2) })).toMatchObject({
      bankRecommendedChargeA: 100,
      severity: 'CONDITIONAL',
      hardAcceptanceResolved: false,
    });
    const basis = fitted(2);
    expect(
      qualified({
        selectedTopology: topology,
        fittedBasis: {
          ...basis,
          charge: {
            ...basis.charge!,
            sharing: { basis: 'hypothetical', maximum_branch_fraction: 0.5 },
          },
        },
      }),
    ).toMatchObject({
      bankRecommendedChargeA: undefined,
      publicationComparison: { bankRecommendationA: 100, use: 'hypothetical' },
    });
    expect(
      qualified({
        selectedTopology: topology,
        fittedBasis: {
          ...basis,
          charge: {
            ...basis.charge!,
            sharing: { basis: 'confirmed', maximum_branch_fraction: 0.625 },
          },
        },
      }),
    ).toMatchObject({ bankRecommendedChargeA: 80 });
    expect(qualified({ selectedTopology: topology })).toMatchObject({
      severity: 'CONDITIONAL',
      publicationComparison: { status: 'unresolved' },
    });
    expect(
      qualified({
        selectedTopology: { seriesCount: 2, parallelCount: 4 },
        fittedBasis: fitted(8),
        chargingScenario: scenario(80, { batteryVoltageV: 48 }),
      }),
    ).toMatchObject({ severity: 'CONDITIONAL', publicationComparison: { status: 'unresolved' } });
    expect(
      qualified({ selectedTopology: { seriesCount: 1, parallelCount: 5 }, fittedBasis: fitted(5) })
        .severity,
    ).toBe('FAIL');
  });

  it('uses actual bus current and independently evaluates load loss and control response', () => {
    const component = installed(55);
    expect(qualified({ component, operatingPoint: point(80, 30) })).toMatchObject({
      severity: 'PASS',
      hardAcceptanceResolved: true,
      bankMaximumContinuousChargeA: 55,
      currentBalance: {
        source_output_a: 80,
        load_a: 30,
        battery_charge_a: 50,
        battery_discharge_a: 0,
      },
    });
    expect(qualified({ component, operatingPoint: point(80, 0) })).toMatchObject({
      severity: 'FAIL',
      hardAcceptanceResolved: false,
      currentBalance: { battery_charge_a: 80 },
    });
    expect(qualified({ component, operatingPoint: point(50, 0) })).toMatchObject({
      severity: 'PASS',
      hardAcceptanceResolved: true,
      currentBalance: { battery_charge_a: 50, curtailed_a: 30 },
    });
    const uncertain = point(50, 0);
    expect(
      qualified({
        component,
        operatingPoint: {
          ...uncertain,
          control: { ...uncertain.control!, load_step_response: 'unresolved' },
        },
      }),
    ).toMatchObject({ severity: 'CONDITIONAL', hardAcceptanceResolved: false });
    expect(qualified({ component, operatingPoint: point(20, 30) })).toMatchObject({
      currentBalance: { battery_charge_a: 0, battery_discharge_a: 10 },
    });
    const basis = fitted();
    expect(
      qualified({
        component,
        fittedBasis: { ...basis, charge: { ...basis.charge!, observed_current_a: 30 } },
        operatingPoint: point(80, 30),
      }),
    ).toMatchObject({
      severity: 'FAIL',
      code: 'battery.charge_acceptance.branch_current_conflict',
    });
  });
});
