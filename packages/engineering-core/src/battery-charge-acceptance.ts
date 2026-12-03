import {
  deriveBatteryBank,
  type BatteryEngineeringInput,
  type BatteryTopology,
  type EngineeringSeverity,
} from './battery-power.js';
import type { ChargingSourceCapability, ChargingSourceScenarioResult } from './charging-sources.js';
import {
  evaluateChargingBus,
  type ChargingBusPoint,
  type ChargingBusResult,
} from './charging-control.js';

export interface BatteryChargeAcceptanceInput {
  readonly battery: BatteryEngineeringInput;
  readonly selectedTopology: BatteryTopology;
  readonly chargingScenario: ChargingSourceScenarioResult;
  readonly operatingPoint?: Omit<ChargingBusPoint, 'source_available_w'>;
}

export type BatteryChargeAcceptanceLimitingBasis =
  'source' | 'battery.maximum_continuous' | 'battery.protection_limit' | 'unresolved';

export interface BatteryChargeAcceptanceResult {
  readonly currentBalance?: ChargingBusResult;
  readonly severity: EngineeringSeverity;
  readonly code: string;
  readonly message: string;
  readonly batteryId?: string;
  readonly sourceScenarioId?: string;
  readonly selectedTopology: BatteryTopology;
  readonly sourceAvailableCapability: ChargingSourceCapability;
  readonly sourceAvailableA?: number;
  readonly sourceAvailablePowerW?: number;
  readonly bankRecommendedChargeA?: number;
  readonly bankMaximumContinuousChargeA?: number;
  readonly bankProtectionLimitA?: number;
  readonly usableContinuousChargeA?: number;
  readonly usableContinuousChargePowerW?: number;
  /** Upper feasibility bound from independently known ceilings. It supplies no dispatch. */
  readonly staticChargeCapacityBoundA?: number;
  readonly staticChargeCapacityBoundW?: number;
  readonly selectedBankVoltageV?: number;
  readonly operatingBusVoltageV?: number;
  /** Current inside the published recommendation at the stated comparison point. */
  readonly guidanceCompatibleChargeA?: number;
  readonly hardAcceptanceResolved: boolean;
  readonly guidanceExceeded: boolean;
  readonly limitingBasis: BatteryChargeAcceptanceLimitingBasis;
  readonly unresolvedFacts: readonly string[];
  readonly issues: readonly string[];
}

const validNonNegative = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value >= 0;

const result = (
  input: BatteryChargeAcceptanceInput,
  values: Omit<
    BatteryChargeAcceptanceResult,
    'batteryId' | 'sourceScenarioId' | 'selectedTopology' | 'sourceAvailableCapability'
  >,
): BatteryChargeAcceptanceResult => ({
  batteryId: input.battery.id,
  sourceScenarioId: input.chargingScenario.scenarioId,
  selectedTopology: input.selectedTopology,
  sourceAvailableCapability: input.chargingScenario.availableCapability,
  ...values,
});

export const evaluateBatteryChargeAcceptance = (
  input: BatteryChargeAcceptanceInput,
): BatteryChargeAcceptanceResult => {
  const bank = deriveBatteryBank(input.battery, input.selectedTopology);
  if (!bank.ok) {
    const severity: EngineeringSeverity = bank.code === 'invalid_input' ? 'FAIL' : 'CONDITIONAL';
    return result(input, {
      severity,
      code: 'battery.charge_acceptance.topology_unresolved',
      message: bank.reasons[0] ?? 'Selected battery topology cannot be evaluated.',
      unresolvedFacts: bank.reasons,
      issues: bank.reasons,
      hardAcceptanceResolved: false,
      guidanceExceeded: false,
      limitingBasis: 'unresolved',
    });
  }
  return evaluateBatteryChargePoint(
    input,
    bank.value.nominalVoltageV,
    input.battery.chargeCurrent,
    input.selectedTopology.parallelCount,
  );
};

/** Shared arithmetic for explicit input and source-qualified canonical input.
 * The caller owns topology, product authority and acceptance applicability. */
export const evaluateBatteryChargePoint = (
  input: BatteryChargeAcceptanceInput,
  nominalVoltageV: number,
  semantics: BatteryEngineeringInput['chargeCurrent'],
  currentMultiplier: number,
  applicabilityHolds: readonly string[] = [],
): BatteryChargeAcceptanceResult => {
  const invalidSemantics =
    semantics !== undefined &&
    [semantics.recommendedA, semantics.maximumContinuousA, semantics.protectionLimitA].some(
      (value) => value !== undefined && !validNonNegative(value),
    );
  if (invalidSemantics) {
    const issue = 'Battery charge-current semantics contain an invalid value.';
    return result(input, {
      severity: 'FAIL',
      code: 'battery.charge_acceptance.invalid_battery_semantics',
      message: issue,
      unresolvedFacts: [],
      issues: [issue],
      hardAcceptanceResolved: false,
      guidanceExceeded: false,
      limitingBasis: 'unresolved',
    });
  }

  const bankRecommendedChargeA =
    semantics?.recommendedA === undefined ? undefined : semantics.recommendedA * currentMultiplier;
  const bankMaximumContinuousChargeA =
    semantics?.maximumContinuousA === undefined
      ? undefined
      : semantics.maximumContinuousA * currentMultiplier;
  const bankProtectionLimitA =
    semantics?.protectionLimitA === undefined
      ? undefined
      : semantics.protectionLimitA * currentMultiplier;

  const scenario = input.chargingScenario;
  const sourceVoltageV = scenario.batteryVoltageV ?? scenario.designVoltageV;
  const issues: string[] = [];
  const unresolvedFacts: string[] = [...applicabilityHolds];
  let sourceAvailableA = scenario.availableCapability.currentA;
  const sourceAvailablePowerW = scenario.availableCapability.powerW;

  if (sourceAvailableA === undefined && sourceAvailablePowerW !== undefined) {
    if (sourceVoltageV !== undefined && validNonNegative(sourceVoltageV) && sourceVoltageV > 0) {
      sourceAvailableA = sourceAvailablePowerW / sourceVoltageV;
    } else {
      unresolvedFacts.push(
        'An explicit source voltage basis is required to derive current from power.',
      );
    }
  }

  if (sourceVoltageV === undefined) {
    unresolvedFacts.push(
      'An explicit source voltage basis is required for charge-current coordination.',
    );
  } else if (sourceVoltageV !== nominalVoltageV) {
    const issue = `Charging source voltage basis ${sourceVoltageV}V does not match selected bank voltage ${nominalVoltageV}V.`;
    return result(input, {
      severity: 'FAIL',
      code: 'battery.charge_acceptance.voltage_incompatible',
      message: issue,
      ...(bankRecommendedChargeA === undefined ? {} : { bankRecommendedChargeA }),
      ...(bankMaximumContinuousChargeA === undefined ? {} : { bankMaximumContinuousChargeA }),
      ...(bankProtectionLimitA === undefined ? {} : { bankProtectionLimitA }),
      unresolvedFacts: [],
      issues: [issue],
      hardAcceptanceResolved: false,
      guidanceExceeded: false,
      limitingBasis: 'unresolved',
    });
  }

  if (sourceAvailableA === undefined) {
    unresolvedFacts.push(
      'Resolved source available current is required for charge acceptance coordination.',
    );
  }
  if (bankRecommendedChargeA === undefined && bankMaximumContinuousChargeA === undefined) {
    unresolvedFacts.push(
      'A battery recommended or maximum continuous charge acceptance fact is required.',
    );
  }
  if (bankMaximumContinuousChargeA === undefined)
    unresolvedFacts.push(
      'A qualified maximum continuous battery charge acceptance is unavailable.',
    );
  if (scenario.severity === 'FAIL') {
    issues.push('The charging-source scenario failed and cannot be treated as usable input.');
  }
  if (!scenario.availableCapability.totalResolved) {
    unresolvedFacts.push('The charging-source scenario does not prove total available capability.');
  }

  const currentBalance = input.operatingPoint
    ? evaluateChargingBus({
        ...input.operatingPoint,
        source_available_w:
          sourceAvailablePowerW ??
          (sourceAvailableA !== undefined && sourceVoltageV !== undefined
            ? sourceAvailableA * sourceVoltageV
            : undefined),
      })
    : undefined;
  const coordinatedA = currentBalance ? currentBalance.battery_charge_a : sourceAvailableA;
  if (currentBalance?.status === 'unresolved')
    unresolvedFacts.push('Actual shared-bus delivery/control is unresolved.');
  const guidanceExceeded =
    coordinatedA !== undefined &&
    bankRecommendedChargeA !== undefined &&
    coordinatedA > bankRecommendedChargeA;
  if (guidanceExceeded) {
    issues.push('The compared current exceeds the battery manufacturer recommended charge target.');
  }

  const exceedsProtection =
    coordinatedA !== undefined &&
    bankProtectionLimitA !== undefined &&
    coordinatedA > bankProtectionLimitA;
  const exceedsMaximum =
    coordinatedA !== undefined &&
    bankMaximumContinuousChargeA !== undefined &&
    coordinatedA > bankMaximumContinuousChargeA;
  // A capability above a branch limit is a control dependency, not evidence
  // that that current flows into the battery. Hard failures require an actual
  // operating point (or an independently failed source scenario).
  if (!currentBalance && (exceedsMaximum || exceedsProtection))
    unresolvedFacts.push(
      'Source capacity exceeds the bank limit; actual current distribution and control are required.',
    );
  // Caps constrain the feasible point independently. In particular a
  // protection ceiling does not throttle a charger to that current.
  const knownCaps = [
    sourceAvailableA,
    bankMaximumContinuousChargeA,
    bankProtectionLimitA,
    input.operatingPoint?.battery_current_limit_a,
  ].filter(validNonNegative);
  const staticChargeCapacityBoundA = knownCaps.length ? Math.min(...knownCaps) : undefined;
  if (!currentBalance)
    unresolvedFacts.push(
      'An actual routed battery operating point is required to resolve charging power.',
    );
  const guidanceCompatibleChargeA =
    coordinatedA !== undefined && bankRecommendedChargeA !== undefined && !guidanceExceeded
      ? coordinatedA
      : undefined;

  if (exceedsProtection) {
    const issue = 'Source capability exceeds the battery protection limit.';
    issues.push(issue);
  }
  if (exceedsMaximum) {
    issues.push('Source capability exceeds the battery maximum continuous charge acceptance.');
  }

  let severity: EngineeringSeverity;
  let code: string;
  let message: string;
  let limitingBasis: BatteryChargeAcceptanceLimitingBasis;
  if (
    scenario.severity === 'FAIL' ||
    currentBalance?.status === 'blocked' ||
    (currentBalance && (exceedsProtection || exceedsMaximum))
  ) {
    severity = 'FAIL';
    code =
      scenario.severity === 'FAIL'
        ? 'battery.charge_acceptance.source_scenario_failed'
        : currentBalance?.status === 'blocked'
          ? 'battery.charge_acceptance.current_balance_failed'
          : exceedsProtection
            ? 'battery.charge_acceptance.protection_limit_exceeded'
            : 'battery.charge_acceptance.maximum_continuous_exceeded';
    message = issues[issues.length - 1] ?? 'Charge acceptance coordination failed.';
    limitingBasis = exceedsMaximum
      ? 'battery.maximum_continuous'
      : exceedsProtection
        ? 'battery.protection_limit'
        : 'unresolved';
  } else if (
    unresolvedFacts.length > 0 ||
    (guidanceExceeded && bankMaximumContinuousChargeA === undefined)
  ) {
    severity = 'CONDITIONAL';
    code = 'battery.charge_acceptance.unresolved';
    message =
      'Charge acceptance coordination retains known facts but has unresolved capability or acceptance facts.';
    limitingBasis = 'unresolved';
    if (exceedsMaximum) limitingBasis = 'battery.maximum_continuous';
    else if (exceedsProtection) limitingBasis = 'battery.protection_limit';
  } else if (guidanceExceeded) {
    severity = 'WARNING';
    code = 'battery.charge_acceptance.recommended_exceeded';
    message =
      'Source capability exceeds the recommended charge target but remains below the known continuous limit.';
    limitingBasis = 'source';
  } else {
    severity = 'PASS';
    code = 'battery.charge_acceptance.pass';
    message =
      'Source capability is coordinated against the selected battery charge acceptance semantics.';
    limitingBasis = 'source';
  }

  const hardAcceptanceResolved =
    currentBalance?.status === 'satisfied' &&
    coordinatedA !== undefined &&
    (severity === 'PASS' || severity === 'WARNING') &&
    bankMaximumContinuousChargeA !== undefined &&
    sourceAvailableA !== undefined &&
    scenario.availableCapability.totalResolved &&
    unresolvedFacts.length === 0;
  const usableContinuousChargeA = hardAcceptanceResolved ? coordinatedA : undefined;
  const wattsBasis = input.operatingPoint?.bus_voltage_v ?? nominalVoltageV;
  const usableContinuousChargePowerW =
    usableContinuousChargeA !== undefined ? usableContinuousChargeA * wattsBasis : undefined;
  return result(input, {
    severity,
    code,
    message,
    sourceAvailableA,
    sourceAvailablePowerW,
    bankRecommendedChargeA,
    bankMaximumContinuousChargeA,
    bankProtectionLimitA,
    usableContinuousChargeA,
    guidanceCompatibleChargeA,
    usableContinuousChargePowerW,
    staticChargeCapacityBoundA,
    ...(staticChargeCapacityBoundA !== undefined && Number.isFinite(wattsBasis)
      ? { staticChargeCapacityBoundW: staticChargeCapacityBoundA * wattsBasis }
      : {}),
    selectedBankVoltageV: nominalVoltageV,
    ...(input.operatingPoint?.bus_voltage_v === undefined
      ? {}
      : { operatingBusVoltageV: input.operatingPoint.bus_voltage_v }),
    hardAcceptanceResolved,
    guidanceExceeded,
    limitingBasis,
    unresolvedFacts,
    issues,
    ...(currentBalance ? { currentBalance } : {}),
  });
};
