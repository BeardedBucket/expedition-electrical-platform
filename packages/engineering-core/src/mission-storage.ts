import type { ComponentLibraryRecord, ComponentLibraryRange } from './component-library.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { publishedRatingApplicability } from './published-rating-applicability.js';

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

export interface MissionBatteryLimit {
  readonly status: PassportStatus;
  readonly reason: string;
  readonly maximum_bus_w: number;
  readonly maximum_bank_a: number | null;
  readonly member_a: number | null;
  readonly logical_port_ceiling_a?: number;
  readonly native_member_service_a?: number;
  readonly circuit_service_a?: number;
  readonly circuit_service_envelope_ids?: readonly string[];
  readonly timed_circuit_evidence_holds_below_w?: number;
  readonly receiving_floor_v?: number;
  readonly rating_applicability?: ReturnType<typeof dischargeRatingApplicability>;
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

type BatteryDischargeService = NonNullable<ComponentLibraryRecord['battery_discharge_service']>;

export function dischargeRatingApplicability(
  service: BatteryDischargeService,
  point: Pick<MissionBatteryPoint, 'cell_temperature_c' | 'soc'>,
) {
  return publishedRatingApplicability([
    {
      dimension: 'cell temperature (°C)',
      published: service.cell_temperature_c,
      operating: point.cell_temperature_c,
    },
    { dimension: 'state of charge (fraction)', published: service.soc, operating: point.soc },
  ]);
}

/** Current on the logical port describes its published operating maximum.
 * Circuit envelopes independently establish supported service. Their
 * continuous capability can support an event below that bound, but an
 * unsupported higher timed draw is an evidence hold, not a hard prohibition. */
export function batteryDischargePortLimits(
  record: ComponentLibraryRecord,
  service: BatteryDischargeService,
  event?: MissionBatteryPoint['timed'],
) {
  const port = record.ports?.find(
    ({ id, domain, direction }) =>
      id === service.port_id && domain === 'dc' && direction !== 'input',
  );
  if (!port) return undefined;
  const maximum = (value: number | ComponentLibraryRange | null | undefined) =>
    typeof value === 'number' ? value : value?.max;
  const absolute = [
    maximum(port.current_a),
    ...(port.constraints ?? [])
      .filter(
        (c) =>
          c.kind === 'absolute_maximum' &&
          c.quantity === 'current' &&
          c.unit === 'A' &&
          (c.domain === undefined || c.domain === 'dc') &&
          (c.basis === undefined || c.basis === 'operating') &&
          !c.conditions?.length &&
          !c.reference,
      )
      .map((c) => c.value ?? c.range?.max),
  ].filter((a): a is number => a !== undefined);
  const absolute_a = absolute.length ? Math.min(...absolute) : undefined;
  const sourceEnvelopes = (port.circuit_operating_envelopes ?? []).filter(
    (row) =>
      row.use === 'source' &&
      (row.mode === undefined || row.mode === 'discharge') &&
      !row.power_path_id &&
      !row.additional_conditions?.length &&
      !row.enforced_setting &&
      !row.conversion &&
      (row.continuous_a !== undefined ||
        row.continuous_w !== undefined ||
        row.timed_a !== undefined) &&
      row.source_ref_ids.length > 0 &&
      row.source_ref_ids.every((id) => record.source_refs?.some((ref) => ref.id === id)),
  );
  const envelopes = sourceEnvelopes.filter((row) =>
    covers(row.voltage_v, service.terminal_voltage_v),
  );
  const bounds = envelopes.map((row) => {
    const continuous = [
      row.continuous_a,
      row.continuous_w === undefined
        ? undefined
        : row.continuous_w / service.terminal_voltage_v.max,
    ].filter((a): a is number => a !== undefined);
    const safe = continuous.length ? Math.min(...continuous) : undefined;
    if (!event) return safe;
    const timed =
      row.timed_kind !== 'single_event' &&
      row.timed_a !== undefined &&
      row.timed_duration_s !== undefined &&
      row.timed_duration_s >= event.duration_s &&
      row.timed_minimum_interval_s !== undefined &&
      event.minimum_repeat_interval_s !== undefined &&
      event.minimum_repeat_interval_s >= row.timed_minimum_interval_s
        ? row.timed_a
        : undefined;
    return timed === undefined ? safe : Math.max(safe ?? 0, timed);
  });
  // A declared source circuit duty cannot be dropped if its voltage or timing
  // does not qualify the operation. Native service can stand alone only where
  // no independently asserted circuit duty applies at this boundary.
  const applicableBounds = bounds.filter((value): value is number => value !== undefined);
  return {
    absolute_a,
    circuit_a: applicableBounds.length ? Math.min(...applicableBounds) : undefined,
    circuit_duty_unestablished:
      sourceEnvelopes.length > 0 &&
      (envelopes.length === 0 || applicableBounds.length !== bounds.length),
    envelope_ids: envelopes.map(({ id }) => id),
  };
}

/** Published SOC and temperature conditions limit rating credit. Series
 * members carry string current. A parallel bank credits only the independently
 * bounded largest string share. */
export function missionBatteryLimit(
  record: ComponentLibraryRecord,
  point: MissionBatteryPoint,
): MissionBatteryLimit {
  const noCredit = (
    status: PassportStatus,
    reason: string,
    rating_applicability?: MissionBatteryLimit['rating_applicability'],
    logical_port_ceiling_a?: number,
  ) => ({
    status,
    reason,
    maximum_bus_w: 0,
    maximum_bank_a: null,
    member_a: null,
    ...(rating_applicability ? { rating_applicability } : {}),
    ...(logical_port_ceiling_a === undefined ? {} : { logical_port_ceiling_a }),
  });
  if (point.active_strings === 0) return noCredit('satisfied', 'no_active_storage_strings');
  const service = record.battery_discharge_service;
  if (
    !hasCurrentCanonicalVerification(record) ||
    !service ||
    service.port_id !== point.port_id ||
    (!service.condition_basis && service.additional_conditions?.length) ||
    !service.source_ref_ids.length ||
    service.source_ref_ids.some((id) => !record.source_refs?.some((ref) => ref.id === id)) ||
    (!service.condition_basis && point.cell_temperature_c === undefined)
  )
    return noCredit('unresolved', 'applicable_member_discharge_evidence_missing');
  const bms = dischargeBmsPermission(service.bms, point.bms_discharge_permission);
  const applicability = service.condition_basis
    ? dischargeRatingApplicability(service, point)
    : undefined;
  const timed = point.timed;
  const fitted = service.fitted_limit_version === 'battery-discharge-fitted-limits.v1';
  const limits = fitted ? batteryDischargePortLimits(record, service, timed) : undefined;
  // A verified absolute port ceiling still constrains independently known
  // current when permission or the native service envelope is unresolved.
  const hold = (status: PassportStatus, reason: string) =>
    noCredit(status, reason, applicability, applicability ? limits?.absolute_a : undefined);
  if (applicability && (bms === false || point.bms_discharge_permission === 'inhibited'))
    return hold('blocked', 'member_bms_discharge_inhibited');
  if (bms === undefined) return hold('unresolved', 'member_bms_permission_missing');
  const fraction = point.active_strings === 1 ? 1 : point.maximum_string_fraction;
  if (fraction === undefined) return noCredit('unresolved', 'member_current_sharing_missing');
  const nominalMemberV = point.nominal_bank_voltage_v / point.series_count;
  const receivingV =
    service.terminal_voltage_v.min * point.series_count - point.maximum_feeder_drop_v;
  if (
    !covers(service.terminal_voltage_v, { min: nominalMemberV, max: nominalMemberV }) ||
    (!service.condition_basis &&
      (!covers(service.soc, point.soc) ||
        !covers(service.cell_temperature_c, {
          min: point.cell_temperature_c!,
          max: point.cell_temperature_c!,
        }))) ||
    !bms ||
    fraction <= 0 ||
    fraction > 1 ||
    !(receivingV > 0) ||
    point.active_strings * fraction < 1 - Number.EPSILON
  )
    return hold('blocked', 'incompatible_member_discharge_conditions');

  if (service.additional_conditions?.length)
    return hold('unresolved', 'applicable_member_discharge_evidence_missing');

  if (
    timed &&
    (!service.timed ||
      timed.minimum_repeat_interval_s === undefined ||
      service.timed.minimum_repeat_interval_s === undefined)
  )
    return hold('unresolved', 'applicable_timed_member_discharge_evidence_missing');
  if (
    timed &&
    (timed.duration_s > service.timed!.maximum_s ||
      timed.minimum_repeat_interval_s! < service.timed!.minimum_repeat_interval_s!)
  )
    return hold('blocked', 'member_discharge_event_outside_recovery_or_duration');
  const dischargeA = timed ? service.timed!.maximum_a : service.continuous_a;
  if (fitted && !limits) return noCredit('unresolved', 'supplying_port_evidence_missing');
  const logicalPortCurrent =
    !fitted && point.enforce_port_current_limit
      ? record.ports?.find(({ id }) => id === point.port_id)?.current_a
      : undefined;
  const portCeiling = fitted
    ? limits?.absolute_a
    : typeof logicalPortCurrent === 'number'
      ? logicalPortCurrent
      : logicalPortCurrent?.max;
  if (applicability && applicability.status !== 'applicable')
    return hold('unresolved', `member_discharge_rating_${applicability.status}`);
  // The discharge publication establishes service at the stated conditions.
  // An independently applicable absolute port limit still bounds each member
  // before its current is projected through the supported string share.
  const hardMemberA = Math.min(dischargeA, portCeiling ?? dischargeA);
  if (limits?.circuit_duty_unestablished)
    return hold('unresolved', 'applicable_supplying_circuit_duty_missing');
  const member = Math.min(hardMemberA, limits?.circuit_a ?? hardMemberA);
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
    ...(fitted
      ? {
          native_member_service_a: dischargeA,
          ...(limits?.circuit_a === undefined
            ? {}
            : {
                circuit_service_a: limits.circuit_a,
                circuit_service_envelope_ids: limits.envelope_ids,
              }),
          ...(timed && member < hardMemberA
            ? {
                timed_circuit_evidence_holds_below_w: (hardMemberA / fraction) * receivingV,
              }
            : {}),
        }
      : {}),
    receiving_floor_v: receivingV,
    ...(applicability ? { rating_applicability: applicability } : {}),
  };
}
