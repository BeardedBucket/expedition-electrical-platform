import { describe, expect, it } from 'vitest';
import { evaluateBatteryBankFeasibility, evaluateEnergyStorageRequirement } from '../src/index.js';
import { syntheticAuthorizedBankUnit as battery } from './fixtures/battery-bank.js';

const storageRequirement = (requiredUsableEnergyWh = 3000) =>
  evaluateEnergyStorageRequirement({
    requirementId: 'storage-3c',
    requiredUsableEnergyWh,
    autonomyPeriodCount: 2,
    usableFractionOfNominal: 0.8,
    basis: { kind: 'explicit', sourceId: 'test' },
  });

describe('battery bank feasibility integration', () => {
  it('bridges Phase 3B energy and keeps the selected topology separate', () => {
    const result = evaluateBatteryBankFeasibility({
      battery,
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      storageRequirement: storageRequirement(),
      electricalRequirements: { nominalVoltageV: 25.6 },
    });

    expect(result.status).toBe('FAIL');
    expect(result.requirements.nominalEnergyWh).toBe(7500);
    expect(result.selected.requestedTopology).toEqual({ seriesCount: 1, parallelCount: 1 });
    expect(result.selected.requirementResults.nominalEnergy?.severity).toBe('FAIL');
    expect(result.feasibleAlternatives).toEqual([
      { seriesCount: 1, parallelCount: 3 },
      { seriesCount: 1, parallelCount: 4 },
    ]);
  });

  it('enforces voltage, continuous current, and peak duration through the kernel', () => {
    const input = {
      battery,
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      storageRequirement: storageRequirement(),
      electricalRequirements: {
        nominalVoltageV: 25.6,
        continuousDischargeCurrentA: 145,
        peakDischarge: { currentA: 180, durationSeconds: 30 },
      },
    };

    const result = evaluateBatteryBankFeasibility(input);
    expect(result.feasibleAlternatives).toEqual([
      { seriesCount: 1, parallelCount: 3 },
      { seriesCount: 1, parallelCount: 4 },
    ]);
    expect(
      evaluateBatteryBankFeasibility({
        ...input,
        electricalRequirements: {
          ...input.electricalRequirements,
          peakDischarge: { currentA: 180, durationSeconds: 90 },
        },
      }).selected.requirementResults.peakDischarge?.code,
    ).toBe('battery.bank.surge_duration_insufficient');
  });

  it('supports exact series voltage constraints and zero energy without creating 0S0P', () => {
    const result = evaluateBatteryBankFeasibility({
      battery,
      selectedTopology: { seriesCount: 2, parallelCount: 1 },
      storageRequirement: storageRequirement(),
      electricalRequirements: { nominalVoltageV: 51.2 },
    });
    expect(result.feasibleAlternatives).toEqual([
      { seriesCount: 2, parallelCount: 2 },
      { seriesCount: 2, parallelCount: 3 },
      { seriesCount: 2, parallelCount: 4 },
    ]);

    const zero = evaluateBatteryBankFeasibility({
      battery,
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      storageRequirement: storageRequirement(0),
    });
    expect(zero.status).toBe('PASS');
    expect(zero.selected.bank).toMatchObject({ seriesCount: 1, parallelCount: 1 });
    expect(zero.feasibleAlternatives).not.toContainEqual({ seriesCount: 0, parallelCount: 0 });
  });

  it('propagates failed storage requirements and excludes unresolved or illegal alternatives', () => {
    const failed = evaluateBatteryBankFeasibility({
      battery,
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      storageRequirement: evaluateEnergyStorageRequirement({
        requiredUsableEnergyWh: 3000,
        autonomyPeriodCount: 2,
        usableFractionOfNominal: 0,
      }),
    });
    expect(failed.status).toBe('FAIL');
    expect(failed.feasibleAlternatives).toEqual([]);
    expect(
      failed.issues.some(
        (issue) => issue.code === 'energy.storage_requirement.invalid_usable_fraction_of_nominal',
      ),
    ).toBe(true);

    const unresolved = evaluateBatteryBankFeasibility({
      battery: { ...battery, continuousDischargeCurrentA: undefined },
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      storageRequirement: storageRequirement(0),
      electricalRequirements: { continuousDischargeCurrentA: 145 },
    });
    expect(unresolved.status).toBe('CONDITIONAL');
    expect(unresolved.feasibleAlternatives).toEqual([]);

    const illegal = evaluateBatteryBankFeasibility({
      battery,
      selectedTopology: { seriesCount: 3, parallelCount: 1 },
      storageRequirement: storageRequirement(),
    });
    expect(illegal.status).toBe('FAIL');
    expect(illegal.selected.topologyLegal).toBe(false);
    expect(illegal.feasibleAlternatives).not.toContainEqual({ seriesCount: 3, parallelCount: 1 });
  });

  it('does not accept a second nominal energy source', () => {
    const battery = {
      nominalVoltageV: 24,
      nominalCapacityAh: 100,
      allowedSeriesCount: { min: 1, max: 1 },
      allowedParallelCount: { min: 1, max: 1 },
    };
    const result = evaluateBatteryBankFeasibility({
      battery,
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      storageRequirement: storageRequirement(),
      electricalRequirements: { nominalVoltageV: 24 },
    });
    expect(result.requirements.nominalEnergyWh).toBe(7500);
    expect(result.requirements.nominalVoltageV).toBe(24);
  });
});
