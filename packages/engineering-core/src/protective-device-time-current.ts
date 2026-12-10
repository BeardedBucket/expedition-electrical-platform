import type { ComponentLibraryRecord } from './component-library.js';

export function hasCurrentTimeCurrentPublications(records: Iterable<ComponentLibraryRecord>) {
  for (const { circuit_protection: protection } of records) {
    if (
      protection &&
      protection.kind !== 'fuse_holder' &&
      protection.applications.some(
        (app) => app.time_current?.version === 'protective-device-time-current.v2',
      )
    )
      return true;
  }
  return false;
}

export interface TimeCurrentPoint {
  /** Prospective amperes (RMS for AC) at the installed protective contact. */
  readonly current_a: number;
  readonly time_s: number;
}

export interface TimeCurrentSection {
  /** Interpolation authority belongs to this section, independently of graph axes. */
  readonly interpolation: 'linear' | 'log_current' | 'log_time' | 'log_log' | 'knots_only';
  readonly points: readonly TimeCurrentPoint[];
}

export interface TimeCurrentBounds {
  readonly earliest_operation?: readonly TimeCurrentSection[];
  readonly latest_total_clearing?: readonly TimeCurrentSection[];
}

export interface TimeCurrentInterval {
  readonly min: number;
  readonly max: number;
}

const positive = (value: number) => Number.isFinite(value) && value > 0;
// Seconds are interpolated in binary64 or log space. Hold relative gaps within
// this numerical guard (over 4,500 binary64 epsilons) for ordinary engineering
// axes. Physical device tolerance remains part of the published envelope.
const relativeArithmeticGuard = 1e-12;

export function validTimeCurrentSections(sections: readonly TimeCurrentSection[]) {
  let previous: TimeCurrentPoint | undefined;
  if (!sections.length) return false;
  for (const { points, interpolation } of sections) {
    if (!points.length || (points.length < 2 && interpolation !== 'knots_only')) return false;
    const first = points[0]!;
    if (
      previous &&
      (first.current_a < previous.current_a ||
        (first.current_a === previous.current_a && first.time_s !== previous.time_s))
    )
      return false;
    if (
      points.some(
        ({ current_a, time_s }, i) =>
          !positive(current_a) ||
          !positive(time_s) ||
          (i > 0 && current_a <= points[i - 1]!.current_a),
      )
    )
      return false;
    previous = points[points.length - 1];
  }
  return true;
}

function boundsAt(section: TimeCurrentSection, start: number, end: number) {
  const points = section.points;
  if (section.interpolation === 'knots_only') {
    const exact = start === end && points.find(({ current_a }) => current_a === start);
    return exact ? { start: exact.time_s, end: exact.time_s, interpolation: 'linear' } : undefined;
  }
  for (let i = 1; i < points.length; ++i) {
    const left = points[i - 1]!;
    const right = points[i]!;
    if (start < left.current_a || end > right.current_a) continue;
    const logarithmicCurrent =
      section.interpolation === 'log_current' || section.interpolation === 'log_log';
    const logarithmicTime =
      section.interpolation === 'log_time' || section.interpolation === 'log_log';
    const x = (value: number) => (logarithmicCurrent ? Math.log(value) : value);
    const y = (value: number) => (logarithmicTime ? Math.log(value) : value);
    const leftX = x(left.current_a);
    const span = x(right.current_a) - leftX;
    // A log transform can collapse distinguishable floating-point knots.
    // This segment then has no reconstructable interior values.
    if (span === 0) return;
    const at = (current: number) => {
      if (current === left.current_a || left.time_s === right.time_s) return left.time_s;
      if (current === right.current_a) return right.time_s;
      const fraction = (x(current) - leftX) / span;
      const interpolated = y(left.time_s) * (1 - fraction) + y(right.time_s) * fraction;
      const seconds = logarithmicTime ? Math.exp(interpolated) : interpolated;
      return Math.min(
        Math.max(seconds, Math.min(left.time_s, right.time_s)),
        Math.max(left.time_s, right.time_s),
      );
    };
    return { start: at(start), end: at(end), interpolation: section.interpolation };
  }
}

/** Interpret the published point value inside a section. Gaps and unasserted
 * interpolation leave the time unknown. */
export function timeCurrentLowerBoundAt(
  sections: readonly TimeCurrentSection[],
  current_a: number,
) {
  if (!positive(current_a)) return;
  for (const section of sections) {
    const bound = boundsAt(section, current_a, current_a);
    if (bound) return bound.start * (1 - relativeArithmeticGuard);
  }
}

/** Both bounds describe the same device and applicable contact duty. On
 * mixed transforms, require proof of ordering or leave consistency unresolved. */
export function checkTimeCurrentConsistency(
  { min, max }: TimeCurrentInterval,
  { earliest_operation: earliest, latest_total_clearing: latest }: TimeCurrentBounds,
) {
  if (!earliest || !latest) return;
  if (!validTimeCurrentSections(earliest) || !validTimeCurrentSections(latest)) {
    return { kind: 'invalid_sections' as const };
  }
  const knots = [...earliest, ...latest].flatMap(({ points }) =>
    points.map(({ current_a }) => current_a).filter((a) => min < a && a < max),
  );
  const boundaries = [...new Set([min, ...knots, max])].sort((a, b) => a - b);
  const bound = (sections: readonly TimeCurrentSection[], start: number, end: number) =>
    sections.map((section) => boundsAt(section, start, end)).find(Boolean);
  const guardedLower = (seconds: number) => seconds * (1 - relativeArithmeticGuard);
  for (const current_a of boundaries) {
    const lower = bound(earliest, current_a, current_a)?.start;
    const upper = bound(latest, current_a, current_a)?.start;
    if (lower !== undefined && upper !== undefined && guardedLower(lower) > upper)
      return {
        kind: 'contradictory_bounds' as const,
        current_a,
        earliest_operation_lower_s: lower,
        latest_total_clearing_s: upper,
      };
  }
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1]!;
    const end = boundaries[i]!;
    const lower = bound(earliest, start, end);
    const upper = bound(latest, start, end);
    if (!lower || !upper) continue;
    // Identical transforms preserve the sign of the endpoint differences.
    // Different transforms can cross within a span despite ordered endpoints.
    if (
      lower.interpolation !== upper.interpolation &&
      Math.max(lower.start, lower.end) > Math.min(upper.start, upper.end)
    )
      return { kind: 'ordering_unestablished' as const, current_a: { min: start, max: end } };
  }
}

/** Complete extrema across a single contact's independent prospective band.
 * Interpolation is monotone within each supported segment. */
export function timeCurrentExtrema(
  { min, max }: TimeCurrentInterval,
  sections: readonly TimeCurrentSection[] | undefined,
) {
  if (!sections || !validTimeCurrentSections(sections) || !positive(min) || max < min) return;
  const knots = sections.flatMap(({ points }) =>
    points.map(({ current_a }) => current_a).filter((a) => min < a && a < max),
  );
  const boundaries = [...new Set([min, ...knots, max])].sort((a, b) => a - b);
  let earliest = Infinity;
  let latest = 0;
  for (let i = 0; i < Math.max(1, boundaries.length - 1); i++) {
    const start = boundaries[i]!;
    const end = boundaries[i + 1] ?? start;
    const bound = sections.map((section) => boundsAt(section, start, end)).find(Boolean);
    if (!bound) return;
    earliest = Math.min(earliest, bound.start, bound.end);
    latest = Math.max(latest, bound.start, bound.end);
  }
  return {
    min: earliest * (1 - relativeArithmeticGuard),
    max: latest * (1 + relativeArithmeticGuard),
  };
}

export type TimeCurrentRelation =
  'separated' | 'overlap_witness' | 'unproven_separation' | 'uncovered';

function relation(
  downstream: readonly TimeCurrentSection[],
  upstream: readonly TimeCurrentSection[],
  start: number,
  end: number,
): TimeCurrentRelation {
  const d = downstream.map((s) => boundsAt(s, start, end)).find((s) => s !== undefined);
  const u = upstream.map((s) => boundsAt(s, start, end)).find((s) => s !== undefined);
  if (!d || !u) return 'uncovered';

  // Hold near equality within the relative arithmetic resolution of the
  // supported interpolation operations. This guard is for numeric roundoff,
  // independent of physical tolerances already included in the curves.
  const separated = (clearing: number, operation: number) =>
    clearing < operation * (1 - relativeArithmeticGuard);
  if (d.start >= u.start || d.end >= u.end) return 'overlap_witness';
  // At each joint knot both curves are monotone. With identical transforms
  // their transformed difference is affine. For mixed transforms, use
  // independent extrema rather than assuming favorable endpoint ordering.
  return (
    d.interpolation === u.interpolation
      ? separated(d.start, u.start) && separated(d.end, u.end)
      : separated(Math.max(d.start, d.end), Math.min(u.start, u.end))
  )
    ? 'separated'
    : 'unproven_separation';
}

/** This comparison grants selectivity only for the stated electrical conditions
 * and prospective-current interval. A bound overlap is evidence against a
 * claimed guarantee of separation and carries no prediction of actual trips. */
export function compareTimeCurrentSelectivity(
  prospective_a: TimeCurrentInterval,
  downstream: readonly TimeCurrentSection[] | undefined,
  upstream: readonly TimeCurrentSection[] | undefined,
) {
  const { min, max } = prospective_a;
  const usableDownstream = !!downstream && validTimeCurrentSections(downstream);
  const usableUpstream = !!upstream && validTimeCurrentSections(upstream);
  const assessable =
    Number.isFinite(min) &&
    min >= 0 &&
    positive(max) &&
    max >= min &&
    usableDownstream &&
    usableUpstream;
  const intervals: { current_a: TimeCurrentInterval; relation: TimeCurrentRelation }[] = [];
  if (assessable) {
    const knots = [...downstream!, ...upstream!].flatMap(({ points }) =>
      points.map(({ current_a }) => current_a).filter((a) => min < a && a < max),
    );
    const boundaries = [...new Set([min, ...knots, max])].sort((a, b) => a - b);
    for (let i = 0; i < Math.max(1, boundaries.length - 1); i++) {
      const start = boundaries[i]!;
      const end = boundaries[i + 1] ?? start;
      intervals.push({
        current_a: { min: start, max: end },
        relation: relation(downstream!, upstream!, start, end),
      });
    }
  }
  const status =
    intervals.length && intervals.every((row) => row.relation === 'separated')
      ? 'full'
      : intervals.some((row) => row.relation === 'separated')
        ? 'partial'
        : intervals.some((row) => row.relation === 'overlap_witness')
          ? 'overlapping'
          : 'unresolved';
  return { prospective_a, status, intervals };
}
