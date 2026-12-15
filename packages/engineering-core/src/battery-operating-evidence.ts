import type { ComponentLibraryRecord } from './component-library.js';
import type { BatteryTemperatureRange, EngineeringProfile } from './engineering-profile.js';
import { serializePassportValue } from './portable-json.js';
import { verifiedPublishedProfileRows } from './reviewed-published-profile-evidence.js';
import {
  BATTERY_OPERATING_SOURCE_EVIDENCE,
  batteryOperatingHeading,
  readPublishedBatteryOperating,
} from './battery-operating-publication.js';

export function verifiedPublishedBatteryTemperature(
  record: ComponentLibraryRecord,
  profile: EngineeringProfile,
  range: BatteryTemperatureRange,
  operation: 'charge' | 'discharge',
) {
  const stored =
    operation === 'charge'
      ? profile.battery_operating?.charge_range
      : profile.battery_operating?.discharge_range;
  if (
    record.product_role !== 'battery' ||
    range.source_basis_evidence !== BATTERY_OPERATING_SOURCE_EVIDENCE ||
    !stored ||
    serializePassportValue(stored) !== serializePassportValue(range)
  )
    return false;
  return (
    verifiedPublishedProfileRows(
      record,
      profile,
      range.evidence_ids,
      batteryOperatingHeading,
    )?.every(({ label, raw, unit }) => {
      const read = readPublishedBatteryOperating(label, raw, unit);
      return (
        read?.member === 'range' &&
        read.operation === operation &&
        read.measurement_point === range.measurement_point &&
        read.min_c === range.min_c &&
        read.max_c === range.max_c &&
        read.prerequisite === range.prerequisite
      );
    }) === true
  );
}
