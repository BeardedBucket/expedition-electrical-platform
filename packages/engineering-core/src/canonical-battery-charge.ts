import {
  evaluateBatteryChargeAcceptance,
  evaluateBatteryChargePoint,
  type BatteryChargeAcceptanceInput,
  type BatteryChargeAcceptanceResult,
} from './battery-charge-acceptance.js';
import { deriveNativeBatteryUnit } from './battery-power.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { ComponentLibraryRecord } from './component-library.js';
import {
  batteryAssemblyBasis,
  batteryPureAxisPermission,
  type InstalledBatteryBasis,
} from './conditional-engineering.js';

export interface CanonicalBatteryChargeInput extends Omit<BatteryChargeAcceptanceInput, 'battery'> {
  readonly component: ComponentLibraryRecord;
  readonly instanceId: string;
  /** The production caller selects a witness whose assumption belongs to this evaluation. */
  readonly fittedBasis?: InstalledBatteryBasis;
}

export interface CanonicalBatteryChargeResult extends BatteryChargeAcceptanceResult {
  readonly canonicalAuthority: 'current_content' | 'withheld';
  readonly publicationComparison?: {
    readonly unitRecommendationA: number;
    readonly bankRecommendationA?: number;
    readonly comparedCurrentA?: number;
    readonly basis: 'source_available_if_all_reaches_bank' | 'routed_battery_charge';
    readonly status: 'within_recommendation' | 'above_recommendation' | 'unresolved';
    readonly use: 'applicable_guidance' | 'publication_observation' | 'hypothetical';
  };
}

const observedCurrentAgrees = (observed: number, actual: number) =>
  Number.isFinite(observed) &&
  observed >= 0 &&
  // This allowance only absorbs repeated watt-to-amp arithmetic rounding.
  Math.abs(observed - actual) <= Number.EPSILON * Math.max(1, observed, actual);

/** A canonical publication may be shown diagnostically before verification.
 * Only exact current authority and installed applicability may supply the
 * operational evaluator. A per-string share bound owns all parallel scaling. */
export function evaluateCanonicalBatteryChargeAcceptance(
  input: CanonicalBatteryChargeInput,
): CanonicalBatteryChargeResult {
  const { component, instanceId, selectedTopology } = input;
  const basis =
    input.fittedBasis?.instance_id === instanceId && input.fittedBasis.assumption_id.trim()
      ? input.fittedBasis
      : undefined;
  const { seriesCount, parallelCount } = selectedTopology;
  const charge =
    basis?.charge?.version === 'conditional-battery-charge.v1' ? basis.charge : undefined;
  const trusted = hasCurrentCanonicalVerification(component);
  const canonicalAuthority = trusted ? ('current_content' as const) : ('withheld' as const);
  const rule =
    component.conditional_engineering?.kind === 'battery_bank'
      ? component.conditional_engineering
      : undefined;
  const pure = component.battery?.pure_axis_permissions;
  const nativeOnly =
    component.battery_discharge_service?.fitted_limit_version &&
    seriesCount === 1 &&
    parallelCount === 1;
  const nominalVoltage = component.electrical?.nominal_voltage_v;
  const limits = component.battery?.charge_current;
  const direct = {
    recommendedA: limits?.recommended_a ?? undefined,
    maximumContinuousA: limits?.maximum_continuous_a ?? undefined,
    protectionLimitA: limits?.protection_limit_a ?? undefined,
  };
  const battery = {
    id: component.id,
    nominalVoltageV: typeof nominalVoltage === 'number' ? nominalVoltage : NaN,
    nominalCapacityAh: component.battery?.nominal_capacity_ah ?? NaN,
    nominalEnergyWh: component.battery?.nominal_energy_wh ?? undefined,
    allowedSeriesCount: trusted
      ? (component.battery?.allowed_series_count ?? undefined)
      : undefined,
    allowedParallelCount: trusted
      ? (component.battery?.allowed_parallel_count ?? undefined)
      : undefined,
    chargeCurrent: trusted ? direct : undefined,
  };
  const evaluationInput = { ...input, battery };
  if (!rule && !pure && !nativeOnly)
    return { ...evaluateBatteryChargeAcceptance(evaluationInput), canonicalAuthority };

  const holds: string[] = [];
  const pureStatus = pure
    ? batteryPureAxisPermission(pure, seriesCount, parallelCount).status
    : undefined;
  const assembly = rule
    ? batteryAssemblyBasis(rule, component.id, instanceId, seriesCount, parallelCount, basis)
    : pureStatus === 'blocked' || basis?.matched_installation === 'incompatible'
      ? 'blocked'
      : nativeOnly || (pureStatus === 'satisfied' && basis?.matched_installation === 'confirmed')
        ? 'satisfied'
        : 'unresolved';
  const hardwareRevision = rule?.hardware_revision;
  const applicableMembers =
    basis?.members.length === seriesCount * parallelCount &&
    (rule || new Set(basis.members.map(({ unit_id }) => unit_id)).size === basis.members.length) &&
    basis.members.every(
      (member) =>
        member.component_id === component.id &&
        !!member.unit_id.trim() &&
        member.publication_applicability === 'confirmed' &&
        (hardwareRevision === undefined || hardwareRevision === member.hardware_revision),
    );
  const incompatibleMembers = basis?.members.some(
    (member) =>
      member.component_id !== component.id || member.publication_applicability === 'incompatible',
  );
  const sharing = charge?.sharing;
  const fraction = sharing?.maximum_branch_fraction;
  const shareBound =
    parallelCount === 1
      ? 1
      : fraction !== undefined &&
          Number.isFinite(fraction) &&
          fraction >= 1 / parallelCount &&
          fraction <= 1
        ? fraction
        : undefined;
  const hypothetical = parallelCount > 1 && sharing?.basis === 'hypothetical';
  if (!trusted)
    holds.push('Conditional manufacturer evidence lacks current canonical content authority.');
  if (assembly !== 'satisfied')
    holds.push('Separate series/parallel permissions and matched assembly must be established.');
  if (!applicableMembers)
    holds.push('Publication applicability to every installed unit is unresolved.');
  if (shareBound === undefined || hypothetical)
    holds.push('Actual maximum current share of every parallel string is unresolved.');
  if (charge?.operating_envelope !== 'established')
    holds.push('Installed charging temperature, state and BMS operating envelope are unresolved.');

  const native = deriveNativeBatteryUnit(battery);
  const nominal = native.ok ? native.value.nominalVoltageV * seriesCount : undefined;
  // An operating bus voltage is a measurement/model basis, independent of the
  // nominal battery class. The common evaluator needs a like-for-like basis.
  const busVoltage = input.operatingPoint?.bus_voltage_v;
  const voltage = busVoltage ?? nominal ?? input.chargingScenario.batteryVoltageV;
  const terminalVoltage = charge?.observed_terminal_voltage_v;
  const busVoltageConflict =
    busVoltage !== undefined &&
    terminalVoltage !== undefined &&
    !observedCurrentAgrees(terminalVoltage, busVoltage);
  const chargingRange = component.battery?.charging_voltage_range_v;
  const dcPorts = (component.ports ?? []).filter(
    (p) => p.domain === 'dc' && (p.direction === 'input' || p.direction === 'bidirectional'),
  );
  // A direct port range is a separate absolute operating constraint. It
  // cannot supply the missing, charge-specific acceptance range.
  const generalRange = dcPorts.length === 1 ? dcPorts[0]?.voltage_v : undefined;
  const independentWindow = (range: unknown): range is { min: number; max: number } =>
    !!range &&
    typeof range === 'object' &&
    'min' in range &&
    'max' in range &&
    typeof range.min === 'number' &&
    typeof range.max === 'number' &&
    Number.isFinite(range.min) &&
    Number.isFinite(range.max) &&
    range.min > 0 &&
    range.max >= range.min;
  const outside = (range: unknown) =>
    busVoltage !== undefined &&
    independentWindow(range) &&
    (busVoltage < range.min * seriesCount || busVoltage > range.max * seriesCount);
  const measuredSeriesVoltages = basis?.members.flatMap((m) =>
    typeof m.observed_terminal_voltage_v === 'number' &&
    Number.isFinite(m.observed_terminal_voltage_v) &&
    m.observed_terminal_voltage_v > 0
      ? [m.observed_terminal_voltage_v]
      : [],
  );
  const seriesMeasured =
    seriesCount > 1 &&
    parallelCount === 1 &&
    busVoltage !== undefined &&
    measuredSeriesVoltages?.length === seriesCount;
  const voltageConflict =
    busVoltageConflict ||
    (seriesMeasured &&
      !observedCurrentAgrees(
        measuredSeriesVoltages.reduce((sum, v) => sum + v, 0),
        busVoltage,
      ));
  // String voltage cannot prove that every member stays within its range.
  // The existing combined-bank witness does not identify which members form
  // each string, so it cannot qualify positive charge for an actual 2SxP bank.
  if (input.operatingPoint && seriesCount > 1 && !seriesMeasured)
    holds.push(
      'The series charge point requires every member terminal voltage on the exact string.',
    );
  const memberOutside = (range: unknown) =>
    independentWindow(range) && measuredSeriesVoltages?.some((v) => v < range.min || v > range.max);
  const voltageOutside =
    trusted &&
    (outside(generalRange) ||
      outside(chargingRange) ||
      memberOutside(generalRange) ||
      memberOutside(chargingRange));
  if (input.operatingPoint && (!independentWindow(chargingRange) || busVoltage === undefined))
    holds.push(
      'An applicable charge-specific voltage window and actual terminal voltage are required.',
    );
  if (!native.ok) holds.push('Battery native voltage and capacity are unresolved.');
  const qualified = holds.length === 0 && !voltageOutside && !voltageConflict;
  const recommendation = rule?.recommended_charge_a ?? direct.recommendedA;
  const availableSemantics = qualified ? { ...direct, recommendedA: recommendation } : undefined;
  const calculated = evaluateBatteryChargePoint(
    evaluationInput,
    voltage ?? NaN,
    availableSemantics,
    qualified && shareBound !== undefined ? 1 / shareBound : 1,
    holds,
  );
  const actual = calculated.currentBalance?.battery_charge_a;
  const observed = charge?.observed_current_a;
  const witnessConflict =
    actual !== undefined && observed !== undefined && !observedCurrentAgrees(observed, actual);
  const blocked =
    witnessConflict ||
    voltageOutside ||
    voltageConflict ||
    !Number.isInteger(seriesCount) ||
    seriesCount < 1 ||
    !Number.isInteger(parallelCount) ||
    parallelCount < 1 ||
    (trusted &&
      (assembly === 'blocked' ||
        incompatibleMembers ||
        charge?.operating_envelope === 'incompatible'));
  const publishedBank =
    assembly === 'satisfied' && shareBound !== undefined && recommendation !== undefined
      ? recommendation / shareBound
      : undefined;
  const compared = input.operatingPoint ? actual : calculated.sourceAvailableA;
  const publicationComparison: CanonicalBatteryChargeResult['publicationComparison'] =
    recommendation === undefined
      ? undefined
      : {
          unitRecommendationA: recommendation,
          ...(publishedBank === undefined ? {} : { bankRecommendationA: publishedBank }),
          ...(compared === undefined ? {} : { comparedCurrentA: compared }),
          basis: input.operatingPoint
            ? 'routed_battery_charge'
            : 'source_available_if_all_reaches_bank',
          use:
            qualified && !blocked
              ? 'applicable_guidance'
              : hypothetical
                ? 'hypothetical'
                : 'publication_observation',
          status:
            compared === undefined ||
            publishedBank === undefined ||
            witnessConflict ||
            voltageConflict ||
            voltageOutside
              ? 'unresolved'
              : compared <= publishedBank
                ? 'within_recommendation'
                : 'above_recommendation',
        };
  const message = voltageConflict
    ? 'The battery terminal-voltage witness conflicts with the routed operating voltage.'
    : voltageOutside
      ? 'Actual battery voltage is outside an authoritative applicable voltage window.'
      : witnessConflict
        ? 'The declared battery charge witness conflicts with the routed branch current.'
        : 'The selected battery assembly or installed charging envelope conflicts with applicable evidence.';
  return {
    ...calculated,
    hardAcceptanceResolved: calculated.hardAcceptanceResolved && actual !== undefined,
    canonicalAuthority,
    ...(publicationComparison === undefined ? {} : { publicationComparison }),
    ...(nominal !== undefined && Number.isFinite(nominal) ? { selectedBankVoltageV: nominal } : {}),
    ...(blocked
      ? {
          severity: 'FAIL' as const,
          hardAcceptanceResolved: false,
          code:
            voltageConflict || voltageOutside
              ? 'battery.charge_acceptance.voltage_incompatible'
              : witnessConflict
                ? 'battery.charge_acceptance.branch_current_conflict'
                : 'battery.charge_acceptance.applicability_conflict',
          message,
          issues: [...calculated.issues, message],
        }
      : {}),
  };
}
