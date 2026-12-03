import type { BatteryEngineeringInput } from '../../src/battery-power.js';

/** Explicit hypothetical permissions for arithmetic and topology tests. The
 * real Epoch record keeps its current and assembly limits conditional. */
export const syntheticAuthorizedBankUnit = {
  id: 'fixture.explicit-bank-permissions',
  nominalVoltageV: 25.6,
  nominalCapacityAh: 100,
  nominalEnergyWh: 2560,
  continuousDischargeCurrentA: 120,
  peakDischargeCurrentA: 200,
  peakDischargeDurationS: 60,
  allowedSeriesCount: { min: 1, max: 2 },
  allowedParallelCount: { min: 1, max: 4 },
} satisfies BatteryEngineeringInput;
