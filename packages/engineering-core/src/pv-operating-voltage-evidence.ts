import type { ComponentLibraryRecord } from './component-library.js';
import type { EngineeringProfile, PvTracker } from './engineering-profile.js';
import { serializePassportValue } from './portable-json.js';
import { verifiedPublishedProfileRows } from './reviewed-published-profile-evidence.js';
import {
  isPvTrackerSpecificationHeading,
  PV_OPERATING_BASIS_EVIDENCE,
  readPublishedPvOperatingVoltage,
} from './pv-operating-voltage-publication.js';

/** A released tracker needs the identical captured basis and interval on both
 * extrema. A source-stated enum by itself cannot authorize the comparison. */
export function verifiedPvOperatingVoltageBasis(
  record: ComponentLibraryRecord | undefined,
  profile: EngineeringProfile | undefined,
  tracker: PvTracker,
) {
  const { operating_min_v: min, operating_max_v: max, operating_max_basis: basis } = tracker;
  if (
    (basis !== 'voc_envelope' && basis !== 'vmp_envelope') ||
    tracker.operating_max_basis_evidence !== PV_OPERATING_BASIS_EVIDENCE ||
    !min ||
    !max ||
    serializePassportValue(min.evidence_ids) !== serializePassportValue(max.evidence_ids) ||
    !profile?.trackers?.some(
      (item) =>
        item.id === tracker.id && serializePassportValue(item) === serializePassportValue(tracker),
    )
  )
    return;
  const rows = verifiedPublishedProfileRows(
    record,
    profile,
    max.evidence_ids,
    isPvTrackerSpecificationHeading,
  );
  return rows?.every(({ label, raw, unit }) => {
    const published = readPublishedPvOperatingVoltage(label, raw, unit);
    return (
      published?.tracker === tracker.id &&
      published.basis === basis &&
      published.min === min.value &&
      published.max === max.value
    );
  })
    ? basis
    : undefined;
}
