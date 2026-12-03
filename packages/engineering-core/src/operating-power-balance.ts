import type { BatteryChargeAcceptanceResult } from './battery-charge-acceptance.js';
import type { LoadDemandScenarioResult } from './load-demand.js';
import type { BatteryTopology, EngineeringSeverity } from './battery-power.js';

export interface OperatingPowerBalanceInput {
  readonly operatingCaseId?: string;
  readonly demandScenario: LoadDemandScenarioResult;
  readonly chargeAcceptance: BatteryChargeAcceptanceResult;
}

export type OperatingPowerBalanceState = 'charging' | 'discharging' | 'balanced';

export interface OperatingPowerBalanceResult {
  readonly operatingCaseId?: string;
  readonly demandScenarioId?: string;
  readonly sourceScenarioId?: string;
  readonly batteryId?: string;
  readonly selectedTopology: BatteryTopology;
  readonly severity: EngineeringSeverity;
  readonly code: string;
  readonly message: string;
  readonly demandBatteryPowerW?: number;
  readonly acceptedChargingPowerW?: number;
  readonly netBatteryPowerW?: number;
  readonly chargingSurplusW?: number;
  readonly dischargeDeficitW?: number;
  readonly balanceState?: OperatingPowerBalanceState;
  readonly demandCurrentA?: number;
  readonly acceptedChargeCurrentA?: number;
  readonly netBatteryCurrentA?: number;
  readonly unresolvedFacts: readonly string[];
  readonly issues: readonly string[];
  readonly provenance: {
    readonly demandSeverity: EngineeringSeverity;
    readonly chargeAcceptanceSeverity: EngineeringSeverity;
    readonly selectedBankVoltageV?: number;
    readonly sourceAvailablePowerW?: number;
    readonly sourceAvailableCapability: BatteryChargeAcceptanceResult['sourceAvailableCapability'];
    readonly demandBatteryPowerW?: number;
    readonly acceptedChargingPowerW?: number;
  };
}

const validPower = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value >= 0;

export const evaluateOperatingPowerBalance = (
  input: OperatingPowerBalanceInput,
): OperatingPowerBalanceResult => {
  const demand = input.demandScenario;
  const acceptance = input.chargeAcceptance;
  const unresolvedFacts: string[] = [];
  const issues = [...demand.unresolvedInputs, ...acceptance.issues];
  const demandPower = demand.totalBatterySidePowerW;
  const bus = acceptance.currentBalance;
  const busVoltage = acceptance.operatingBusVoltageV;
  const demandVoltage = demand.batteryVoltageV ?? demand.designVoltageV;
  let acceptedPower: number | undefined;

  if (demandPower !== undefined && !validPower(demandPower)) {
    issues.push('Evaluated demand contains invalid battery-side power.');
  }
  if (demandPower === undefined) {
    unresolvedFacts.push('Evaluated demand did not resolve total battery-side power.');
  }
  let actualNetPower: number | undefined;
  if (bus) {
    const samePoint =
      busVoltage !== undefined &&
      busVoltage === demandVoltage &&
      bus.load_a !== undefined &&
      demandPower !== undefined &&
      // Binary watt/amp conversions need roundoff allowance, not an engineering tolerance.
      Math.abs(bus.load_a * busVoltage - demandPower) <= Number.EPSILON * Math.max(1, demandPower);
    if (!samePoint)
      unresolvedFacts.push(
        'Actual bus load and the separate demand case do not bind the same operating point.',
      );
    else if (
      bus.status === 'satisfied' &&
      bus.battery_charge_a !== undefined &&
      bus.battery_discharge_a !== undefined &&
      (acceptance.hardAcceptanceResolved || bus.battery_charge_a === 0)
    ) {
      acceptedPower = bus.battery_charge_a * busVoltage;
      // The routed branch already subtracts the coincident load. Never subtract it again.
      actualNetPower = (bus.battery_charge_a - bus.battery_discharge_a) * busVoltage;
    }
  }
  if (acceptedPower === undefined) {
    unresolvedFacts.push(
      'Accepted charging power requires a qualified routed operating point and compatible battery-side voltage.',
    );
  }

  const hasFailedInput = demand.severity === 'FAIL' || acceptance.severity === 'FAIL';
  const hasInvalidInput = issues.some((issue) => issue.includes('invalid'));
  const netPower = hasFailedInput || hasInvalidInput ? undefined : actualNetPower;
  const resolvedBalance = netPower !== undefined && !hasFailedInput && !hasInvalidInput;
  const balanceState: OperatingPowerBalanceState | undefined =
    netPower === undefined
      ? undefined
      : netPower > 0
        ? 'charging'
        : netPower < 0
          ? 'discharging'
          : 'balanced';

  let severity: EngineeringSeverity;
  if (hasFailedInput || hasInvalidInput) {
    severity = 'FAIL';
  } else if (
    !resolvedBalance ||
    acceptance.severity === 'CONDITIONAL' ||
    demand.severity === 'CONDITIONAL'
  ) {
    severity = 'CONDITIONAL';
  } else if (acceptance.severity === 'WARNING' || demand.severity === 'WARNING') {
    severity = 'WARNING';
  } else {
    severity = 'PASS';
  }

  const acceptedVoltage = bus ? busVoltage : acceptance.selectedBankVoltageV;
  const compatibleVoltage =
    demandVoltage !== undefined &&
    acceptedVoltage !== undefined &&
    demandVoltage === acceptedVoltage;
  const demandCurrent =
    compatibleVoltage && demandPower !== undefined ? demandPower / demandVoltage : undefined;
  const acceptedCurrent =
    compatibleVoltage && acceptedPower !== undefined ? acceptedPower / acceptedVoltage : undefined;
  const netCurrent =
    bus && actualNetPower !== undefined && busVoltage !== undefined
      ? actualNetPower / busVoltage
      : demandCurrent !== undefined && acceptedCurrent !== undefined
        ? acceptedCurrent - demandCurrent
        : undefined;

  return {
    operatingCaseId: input.operatingCaseId,
    demandScenarioId: demand.scenarioId,
    sourceScenarioId: acceptance.sourceScenarioId,
    batteryId: acceptance.batteryId,
    selectedTopology: acceptance.selectedTopology,
    severity,
    code:
      severity === 'FAIL'
        ? 'operating_power_balance.failed'
        : severity === 'CONDITIONAL'
          ? 'operating_power_balance.unresolved'
          : severity === 'WARNING'
            ? 'operating_power_balance.warning'
            : 'operating_power_balance.pass',
    message:
      severity === 'PASS'
        ? 'Operating power balance is resolved.'
        : severity === 'WARNING'
          ? 'Operating power balance is resolved with upstream guidance warnings.'
          : severity === 'FAIL'
            ? 'Operating power balance cannot be evaluated because an upstream input failed.'
            : 'Operating power balance retains known facts but has unresolved inputs.',
    demandBatteryPowerW: demandPower,
    acceptedChargingPowerW: acceptedPower,
    netBatteryPowerW: netPower,
    chargingSurplusW: netPower !== undefined ? Math.max(netPower, 0) : undefined,
    dischargeDeficitW: netPower !== undefined ? Math.max(-netPower, 0) : undefined,
    balanceState,
    demandCurrentA: demandCurrent,
    acceptedChargeCurrentA: acceptedCurrent,
    netBatteryCurrentA: netCurrent,
    unresolvedFacts: [...new Set(unresolvedFacts)],
    issues: [...new Set(issues)],
    provenance: {
      demandSeverity: demand.severity,
      chargeAcceptanceSeverity: acceptance.severity,
      selectedBankVoltageV: acceptedVoltage,
      sourceAvailablePowerW: acceptance.sourceAvailablePowerW,
      sourceAvailableCapability: acceptance.sourceAvailableCapability,
      demandBatteryPowerW: demandPower,
      acceptedChargingPowerW: acceptedPower,
    },
  };
};
