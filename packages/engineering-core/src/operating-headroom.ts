/** Optional design preference applied to an already evaluated hard predicate.
 * A margin cannot prove a rating, clear an UNKNOWN, or change selection truth.
 * Fraction uses (limit-actual)/limit; temperature uses an absolute degC gap. */
import type { FunctionalCheckAuthority } from './engineering-functions.js';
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
