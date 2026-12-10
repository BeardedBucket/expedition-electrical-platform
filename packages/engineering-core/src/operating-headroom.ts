/** Optional design preference applied to an already evaluated hard predicate.
 * A margin cannot prove a rating, clear an UNKNOWN, or change selection truth.
 * Fraction uses (limit-actual)/limit; temperature uses an absolute degC gap. */
import type { FunctionalCheckAuthority } from './engineering-functions.js';
export type DesignCapacityMargin =
  | { readonly method: 'add_to_demand'; readonly fraction: number }
  | { readonly method: 'minimum_unused_capacity'; readonly fraction: number }
  | { readonly method: 'maximum_utilization'; readonly fraction: number };

/** Demand and capacity are numerically comparable in their supplied unit.
 * A zero capacity has undefined utilization even when demand is also zero. */
export function evaluateDesignCapacityMargin(
  preference: DesignCapacityMargin,
  demand: number | null,
  capacity: number | null,
  unit: 'A' | 'V' | 'Wh',
) {
  const fraction = preference.fraction;
  if (
    !Number.isFinite(fraction) ||
    fraction < 0 ||
    (preference.method === 'maximum_utilization' && (fraction === 0 || fraction > 1)) ||
    (preference.method === 'minimum_unused_capacity' && fraction >= 1)
  )
    throw new TypeError('Invalid design capacity margin.');
  const required =
    demand === null || !Number.isFinite(demand) || demand < 0
      ? null
      : preference.method === 'add_to_demand'
        ? demand * (1 + fraction)
        : demand / (preference.method === 'maximum_utilization' ? fraction : 1 - fraction);
  const preferred_capacity = required !== null && Number.isFinite(required) ? required : null;
  const utilization =
    demand !== null &&
    Number.isFinite(demand) &&
    demand >= 0 &&
    capacity !== null &&
    Number.isFinite(capacity) &&
    capacity > 0
      ? demand / capacity
      : null;
  return {
    preference,
    unit,
    demand,
    capacity,
    preferred_capacity,
    utilization: utilization !== null && Number.isFinite(utilization) ? utilization : null,
    recommendation:
      preferred_capacity === null || capacity === null || !Number.isFinite(capacity) || capacity < 0
        ? 'unresolved'
        : capacity >= preferred_capacity
          ? 'within_preference'
          : 'limited_headroom',
  };
}

export interface OperatingHeadroomPreference {
  check_id: string;
  minimum_fraction?: number;
  minimum_gap?: number;
}
export interface OperatingHeadroomResult {
  authority?: FunctionalCheckAuthority;
  check_id: string;
  recommendation: 'within_preference' | 'limited_headroom' | 'unresolved';
  hard_truth: 'YES' | 'NO' | 'UNKNOWN';
  actual?: number;
  limit?: number;
  gap?: number;
  fraction?: number;
  /** Preference sizing target only, in the same unit as the hard predicate.
   * Any alternative still requires a complete source-qualified evaluation. */
  preferred_limit_minimum?: number;
  source_fact_ids: string[];
}
export function evaluateOperatingHeadroom(
  preference: OperatingHeadroomPreference,
  predicate:
    | { truth: 'YES' | 'NO' | 'UNKNOWN'; actual?: number; limit?: number; fact_ids: string[] }
    | undefined,
): OperatingHeadroomResult {
  if (
    !preference.check_id.trim() ||
    (preference.minimum_fraction === undefined && preference.minimum_gap === undefined) ||
    [preference.minimum_fraction, preference.minimum_gap].some(
      (v) => v !== undefined && (!Number.isFinite(v) || v < 0),
    ) ||
    (preference.minimum_fraction !== undefined && preference.minimum_fraction > 1)
  )
    throw new TypeError('Invalid headroom preference');
  const { actual, limit } = predicate ?? {};
  const known =
    predicate?.truth === 'YES' &&
    actual !== undefined &&
    limit !== undefined &&
    Number.isFinite(actual) &&
    Number.isFinite(limit);
  const gap = known ? limit - actual : undefined;
  const fraction = gap !== undefined && limit! > 0 ? gap / limit! : undefined;
  const complete =
    gap !== undefined && (preference.minimum_fraction === undefined || fraction !== undefined);
  const targets =
    actual === undefined
      ? []
      : [
          ...(preference.minimum_gap === undefined ? [] : [actual + preference.minimum_gap]),
          ...(preference.minimum_fraction === undefined || preference.minimum_fraction === 1
            ? []
            : [actual / (1 - preference.minimum_fraction)]),
        ];
  return {
    check_id: preference.check_id,
    hard_truth: predicate?.truth ?? 'UNKNOWN',
    recommendation: !complete
      ? 'unresolved'
      : (preference.minimum_gap !== undefined && gap! < preference.minimum_gap) ||
          (preference.minimum_fraction !== undefined && fraction! < preference.minimum_fraction)
        ? 'limited_headroom'
        : 'within_preference',
    ...(actual === undefined ? {} : { actual }),
    ...(limit === undefined ? {} : { limit }),
    ...(gap === undefined ? {} : { gap }),
    ...(fraction === undefined ? {} : { fraction }),
    ...(complete && targets.length && targets.every(Number.isFinite)
      ? { preferred_limit_minimum: Math.max(...targets) }
      : {}),
    source_fact_ids: predicate?.fact_ids ?? [],
  };
}
