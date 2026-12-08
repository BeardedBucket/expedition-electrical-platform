import type {
  DcDesignOperatingCase,
  DcFittedOperationBasis,
} from './dc-system-design-contracts.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

type Occurrence = NonNullable<DcDesignOperatingCase['scheduled_event']>;
type Schedule = NonNullable<DcFittedOperationBasis['scheduled_ac_events']>;

export function precedingScheduledStart(
  events: Schedule,
  phase: number,
  hours: number,
  repeat: boolean,
) {
  const starts = events.map(({ at_h }) => at_h).sort((a, b) => b - a);
  const previous = starts.find((time) => time < phase);
  return previous ?? (repeat && starts.length ? starts[0]! - hours : undefined);
}

export function eventServiceInterval(declared: number | undefined, event?: Occurrence) {
  if (declared === undefined || event?.minimum_start_interval_s === undefined) return declared;
  return Math.min(declared, event.minimum_start_interval_s);
}

/** The installed snapshot carries the schedule plus its profile span. The
 * nominated occurrence and its predecessor are reidentified from that
 * inventory before any shared equipment receives timed-service credit. */
export function verifyOccurrence(
  event: Occurrence | undefined,
  schedule: Schedule | undefined,
  duration: number | undefined,
): PassportStatus {
  if (!event) return 'satisfied';
  if (event.status !== 'satisfied') return event.status;
  if (
    event.profile_hours === undefined ||
    event.repeat_profile === undefined ||
    !schedule ||
    duration === undefined
  )
    return 'unresolved';
  const hours = event.profile_hours;
  const cycle = Math.floor(event.start_h / hours);
  // Calendar subtraction can round at a cycle seam. This allowance only
  // identifies the original occurrence; recovery limits retain their exact values.
  const timeTolerance = 8 * Number.EPSILON * Math.max(1, event.start_h, hours);
  const exact = schedule.filter(
    (row) =>
      row.load_id === event.load_id &&
      Math.abs(row.at_h + cycle * hours - event.start_h) <= timeTolerance,
  );
  if (
    exact.length !== 1 ||
    event.duration_s !== duration ||
    (!event.repeat_profile && cycle !== 0) ||
    exact[0]!.at_h + duration / 3600 > hours
  )
    return 'blocked';
  const phase = exact[0]!.at_h;
  if (
    schedule.some(
      (row) => row !== exact[0] && row.at_h >= phase && row.at_h < phase + duration / 3600,
    )
  )
    return 'blocked';
  const previous = precedingScheduledStart(schedule, phase, hours, event.repeat_profile);
  const gap = previous === undefined ? undefined : (phase - previous) * 3600;
  return gap === event.minimum_start_interval_s ? 'satisfied' : 'blocked';
}
