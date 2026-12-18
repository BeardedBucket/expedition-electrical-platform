import type { ComponentLibraryRecord, ComponentLibraryRange } from './component-library.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

export interface MissionBatteryPoint {
  readonly port_id: string;
  readonly enforce_port_current_limit?: boolean;
  readonly cell_temperature_c?: number;
  /** Project observation for all active members in this service interval. */
  readonly bms_discharge_permission?: 'confirmed' | 'inhibited';
  readonly soc: ComponentLibraryRange;
  readonly nominal_bank_voltage_v: number;
  readonly maximum_feeder_drop_v: number;
  readonly series_count: number;
  readonly active_strings: number;
  readonly maximum_string_fraction?: number;
  readonly timed?: { readonly duration_s: number; readonly minimum_repeat_interval_s?: number };
}

const covers = (published: ComponentLibraryRange, actual: ComponentLibraryRange) =>
  published.min <= actual.min && published.max >= actual.max;

/** Keep historical service assertions replayable. New conditional service
 * can qualify only when its independently reported prerequisite is met. */
export function dischargeBmsPermission(
  published: NonNullable<ComponentLibraryRecord['battery_discharge_service']>['bms'],
  observed: MissionBatteryPoint['bms_discharge_permission'],
): boolean | undefined {
  if (published !== 'requires_observed_permission') return published === 'permits_discharge';
  return observed === undefined ? undefined : observed === 'confirmed';
}

/** The declared operating SOC range and member temperature must be covered by
 * the exact published member rating. Series members carry string current.
 * A parallel bank credits only the independently bounded largest string share. */
export function missionBatteryLimit(record: ComponentLibraryRecord, point: MissionBatteryPoint) {
  const noCredit = (status: PassportStatus, reason: string) => ({
    status,
    reason,
    maximum_bus_w: 0,
    maximum_bank_a: null,
    member_a: null,
  });
  if (point.active_strings === 0) return noCredit('satisfied', 'no_active_storage_strings');
  const service = record.battery_discharge_service;
  if (
    !hasCurrentCanonicalVerification(record) ||
    !service ||
    service.port_id !== point.port_id ||
    service.additional_conditions?.length ||
    !service.source_ref_ids.length ||
    service.source_ref_ids.some((id) => !record.source_refs?.some((ref) => ref.id === id)) ||
    point.cell_temperature_c === undefined
  )
    return noCredit('unresolved', 'applicable_member_discharge_evidence_missing');
  const bms = dischargeBmsPermission(service.bms, point.bms_discharge_permission);
  if (bms === undefined) return noCredit('unresolved', 'member_bms_permission_missing');
  const fraction = point.active_strings === 1 ? 1 : point.maximum_string_fraction;
  if (fraction === undefined) return noCredit('unresolved', 'member_current_sharing_missing');
  const nominalMemberV = point.nominal_bank_voltage_v / point.series_count;
  const receivingV =
    service.terminal_voltage_v.min * point.series_count - point.maximum_feeder_drop_v;
  if (
    !covers(service.terminal_voltage_v, { min: nominalMemberV, max: nominalMemberV }) ||
    !covers(service.soc, point.soc) ||
    !covers(service.cell_temperature_c, {
      min: point.cell_temperature_c,
      max: point.cell_temperature_c,
    }) ||
    !bms ||
    fraction <= 0 ||
    fraction > 1 ||
    !(receivingV > 0) ||
    point.active_strings * fraction < 1 - Number.EPSILON
  )
    return noCredit('blocked', 'incompatible_member_discharge_conditions');

  const timed = point.timed;
  if (
    timed &&
    (!service.timed ||
      timed.minimum_repeat_interval_s === undefined ||
      service.timed.minimum_repeat_interval_s === undefined)
  )
    return noCredit('unresolved', 'applicable_timed_member_discharge_evidence_missing');
  if (
    timed &&
    (timed.duration_s > service.timed!.maximum_s ||
      timed.minimum_repeat_interval_s! < service.timed!.minimum_repeat_interval_s!)
  )
    return noCredit('blocked', 'member_discharge_event_outside_recovery_or_duration');
  const dischargeA = timed ? service.timed!.maximum_a : service.continuous_a;
  const logicalPortCurrent = point.enforce_port_current_limit
    ? record.ports?.find(({ id }) => id === point.port_id)?.current_a
    : undefined;
  const portCeiling =
    typeof logicalPortCurrent === 'number' ? logicalPortCurrent : logicalPortCurrent?.max;
  // The discharge publication establishes service at the stated conditions.
  // An independently applicable absolute port limit still bounds each member
  // before its current is projected through the supported string share.
  const member = portCeiling === undefined ? dischargeA : Math.min(dischargeA, portCeiling);
  const maximum_bank_a = member / fraction;
  // Energy dispatch credits the receiving side at the published minimum loaded
  // member voltage, less the project's fitted feeder drop allowance. Terminal
  // limits and the realized pair's drop still require the exact circuit proof.
  return {
    status: 'satisfied' as const,
    reason: timed ? 'reviewed_timed_member_discharge' : 'reviewed_continuous_member_discharge',
    maximum_bus_w: maximum_bank_a * receivingV,
    maximum_bank_a,
    member_a: member,
    ...(portCeiling === undefined ? {} : { logical_port_ceiling_a: portCeiling }),
    receiving_floor_v: receivingV,
  };
}
