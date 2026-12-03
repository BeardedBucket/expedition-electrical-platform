import type { SourceGroundedDraft, SourceGroundedFact } from './source-grounded-draft.js';
import { qualifyEngineeringProperty } from './qualified-engineering-properties.js';

/** A source-stated straight-line continuous-power derating graph. Anchors are
 * original load fractions; watts are calculated from the nominated rated power.
 * No graph digitization, extrapolation, default slope or peak permission occurs. */
export interface ThermalRatingCurve {
  version: 'continuous-power-thermal-curve.v1';
  function_kind: 'dc_converter' | 'charge_controller' | 'inverter_charger';
  source_id: string;
  context_digest: string;
  model: string;
  base_rating_fact_id: string;
  fraction_fact_ids: string[];
  interpolation_fact_id: string;
  altitude_correction?: 'source_ambient_shift';
}
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, canonical(x)]),
        )
      : v;
const same = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const common = (f: SourceGroundedFact) =>
  f.conditions
    .filter((c) => c.key !== 'ambient_temperature_c')
    .map((c) => JSON.stringify(canonical(c)))
    .sort();
const coordinate = (f: SourceGroundedFact) =>
  f.conditions.find((c) => c.key === 'ambient_temperature_c' && c.unit === 'degC')?.value;
export function thermalCurveErrors(
  draft: SourceGroundedDraft,
  curve: ThermalRatingCurve,
): string[] {
  const keys = [
    'version',
    'function_kind',
    'source_id',
    'context_digest',
    'model',
    'base_rating_fact_id',
    'fraction_fact_ids',
    'interpolation_fact_id',
    'altitude_correction',
  ];
  if (
    Object.keys(curve).some((k) => !keys.includes(k)) ||
    curve.version !== 'continuous-power-thermal-curve.v1' ||
    !['dc_converter', 'charge_controller', 'inverter_charger'].includes(curve.function_kind) ||
    (curve.altitude_correction !== undefined &&
      curve.altitude_correction !== 'source_ambient_shift') ||
    !Array.isArray(curve.fraction_fact_ids) ||
    curve.fraction_fact_ids.length < 2
  )
    return ['Invalid closed continuous thermal curve'];
  const source = draft.sources.find((s) => s.id === curve.source_id);
  const ids = [curve.base_rating_fact_id, curve.interpolation_fact_id, ...curve.fraction_fact_ids];
  const facts = ids.map((id) => draft.facts.find((f) => f.id === id));
  if (
    !source ||
    source.model !== curve.model ||
    draft.product.model !== curve.model ||
    source.content_digest !== curve.context_digest ||
    new Set(ids).size !== ids.length ||
    facts.some(
      (f) =>
        !f ||
        f.source_id !== source.id ||
        f.context_digest !== source.content_digest ||
        !qualifyEngineeringProperty(f, 'functional-v1').typed,
    )
  )
    return ['Thermal curve lacks exact qualified source/model/anchor ownership'];
  const base = facts[0]!,
    relationship = facts[1]!,
    points = facts.slice(2) as SourceGroundedFact[];
  const region = coordinate(base);
  if (
    base.quantity !== 'output_power' ||
    base.basis !== 'continuous' ||
    base.normalized.unit !== 'W' ||
    typeof base.normalized.value !== 'number' ||
    base.normalized.value <= 0 ||
    new Set(base.conditions.map((c) => c.key)).size !== base.conditions.length ||
    base.conditions.filter((c) => c.key === 'ambient_temperature_c').length !== 1 ||
    !region ||
    typeof region !== 'object' ||
    !('min' in region) ||
    relationship.quantity !== 'rating_curve_interpolation' ||
    relationship.normalized.value !== 'linear' ||
    relationship.normalized.unit !== 'text' ||
    relationship.conditions.length
  )
    return [
      'Continuous rated base, full-rating region and explicit source linear relationship required',
    ];
  const xs = points.map(coordinate),
    ys = points.map((f) => f.normalized.value);
  if (
    points.some(
      (f) =>
        new Set(f.conditions.map((c) => c.key)).size !== f.conditions.length ||
        f.quantity !== 'continuous_power_fraction' ||
        f.basis !== 'continuous' ||
        f.normalized.unit !== 'fraction' ||
        f.mode !== base.mode ||
        f.direction !== base.direction ||
        f.electrical_domain !== base.electrical_domain ||
        !same(common(f), common(base)) ||
        f.conditions.filter((c) => c.key === 'ambient_temperature_c').length !== 1,
    ) ||
    xs.some((x) => typeof x !== 'number' || !Number.isFinite(x)) ||
    ys.some((y) => typeof y !== 'number' || !Number.isFinite(y) || y < 0 || y > 1) ||
    xs[0] !== region.max ||
    ys[0] !== 1 ||
    xs.some((x, i) => i > 0 && (x as number) <= (xs[i - 1] as number)) ||
    ys.some((y, i) => i > 0 && (y as number) > (ys[i - 1] as number))
  )
    return [
      'Ordered source anchors must continue the same full-power base and conditions without increasing the derating fraction',
    ];
  return [];
}

/** Qualification and actual-condition matching remain owned by the caller's
 * normal functional consumer. Removing the coordinate here only selects a
 * source graph segment; every other source prerequisite remains conjunctive. */
export function evaluateThermalRatingCurve(
  draft: SourceGroundedDraft,
  curve: ThermalRatingCurve,
  coordinateC: number | undefined,
  applies: (fact: SourceGroundedFact) => boolean,
) {
  if (thermalCurveErrors(draft, curve).length) throw new TypeError('Invalid source thermal curve');
  if (coordinateC === undefined || !Number.isFinite(coordinateC)) return undefined;
  const base = draft.facts.find((f) => f.id === curve.base_rating_fact_id)!;
  const points = curve.fraction_fact_ids.map((id) => draft.facts.find((f) => f.id === id)!);
  if (
    !applies({
      ...base,
      conditions: base.conditions.filter((c) => c.key !== 'ambient_temperature_c'),
    }) ||
    points.some(
      (f) =>
        !applies({
          ...f,
          conditions: f.conditions.filter((c) => c.key !== 'ambient_temperature_c'),
        }),
    )
  )
    return undefined;
  const right = points.findIndex((f, i) => i > 0 && coordinateC <= (coordinate(f) as number));
  if (right < 1 || coordinateC < (coordinate(points[0]!) as number)) return undefined;
  const left = points[right - 1]!,
    upper = points[right]!,
    x0 = coordinate(left) as number,
    x1 = coordinate(upper) as number,
    y0 = left.normalized.value as number,
    y1 = upper.normalized.value as number;
  const fraction = y0 + ((y1 - y0) * (coordinateC - x0)) / (x1 - x0),
    power = (base.normalized.value as number) * fraction;
  if (!Number.isFinite(power)) throw new TypeError('Nonfinite source thermal interpolation');
  return {
    value: power,
    fraction,
    inputs: {
      base_power_w: base.normalized.value as number,
      coordinate_c: coordinateC,
      left_c: x0,
      right_c: x1,
      left_fraction: y0,
      right_fraction: y1,
    },
    fact_ids: [base.id, curve.interpolation_fact_id, left.id, upper.id],
  };
}
