// Conditions use canonical units in their keys. A scope describes a set of
// possible points. It never authorizes a rating, opinion or publication.
export type Axis =
  | 'battery_voltage_v'
  | 'ambient_temperature_c'
  | 'altitude_m'
  | 'duration_s'
  | 'mode'
  | 'duty'
  | 'hardware_revision'
  | 'firmware_revision'
  | 'part'
  | 'interface'
  | 'circuit'
  | 'direction'
  | 'quantity'
  | 'basis'
  | 'unit'
  | 'model'
  | 'manufacturer'
  | 'domain';
type Scalar = string | number;
export type ApplicationPoint = Partial<Record<Axis, Scalar | null | undefined>>;
export type Constraint =
  | { axis: Axis; op: 'in' | 'except'; values: Scalar[] }
  | { axis: Axis; op: 'lt' | 'le' | 'gt' | 'ge'; value: number };
export interface Applicability {
  version: 'applicability.v1';
  // Union of alternatives, each an intersection. Lists stay on one axis.
  any: Constraint[][];
  unresolved: string[];
}
export type Coverage = 'inside' | 'outside' | 'unknown';

export function intervalContains(x: number, bounds: { min: number; max: number }) {
  return x >= bounds.min && x <= bounds.max;
}
function matches(test: Constraint, value: Scalar) {
  if ('values' in test) {
    if (typeof test.values[0] !== typeof value) return undefined;
    return test.values.includes(value) === (test.op === 'in');
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  switch (test.op) {
    case 'gt':
      return value > test.value;
    case 'ge':
      return value >= test.value;
    case 'lt':
      return value < test.value;
    case 'le':
      return value <= test.value;
  }
}
const key = (x: unknown) => JSON.stringify(x);
function ordered<T>(items: T[]) {
  return [...new Map(items.map((x) => [key(x), x])).entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, x]) => x);
}
// Reject malformed portable exclusions instead of using an empty or
// non-numeric constraint as evidence of disjointness.
export function validConstraint(test: Constraint) {
  const numeric = [
    'battery_voltage_v',
    'ambient_temperature_c',
    'altitude_m',
    'duration_s',
  ].includes(test.axis);
  const valid = (x: Scalar) =>
    numeric ? typeof x === 'number' && Number.isFinite(x) : typeof x === 'string' && !!x.trim();
  return 'values' in test
    ? test.values.length > 0 && test.values.every(valid)
    : numeric && valid(test.value);
}
export function applicability(any: Constraint[][], unresolved: string[] = []): Applicability {
  if (!any.length || any.some((branch) => branch.some((c) => !validConstraint(c))))
    throw Error('Invalid applicability');
  return {
    version: 'applicability.v1',
    any: ordered(
      any.map((branch) =>
        ordered(
          branch.map((c): Constraint =>
            'values' in c
              ? { axis: c.axis, op: c.op, values: ordered(c.values) }
              : { axis: c.axis, op: c.op, value: c.value },
          ),
        ),
      ),
    ),
    unresolved: ordered(unresolved),
  };
}
// A false conjunct proves separation even if another axis is missing.
// Only a fully established branch can prove positive coverage.
export function covers(scope: Applicability, point: ApplicationPoint): Coverage {
  let possible = false;
  for (const branch of scope.any) {
    let unknown = scope.unresolved.length > 0,
      disjoint = false;
    for (const c of branch) {
      const x = point[c.axis];
      const match = x == null ? undefined : matches(c, x);
      if (match === false) {
        disjoint = true;
        break;
      }
      if (match === undefined) unknown = true;
    }
    if (!disjoint && !unknown) return 'inside';
    if (!disjoint) possible = true;
  }
  return possible ? 'unknown' : 'outside';
}

// Intersect closed lists by filtering the smallest candidate domain. For
// continuous axes only a shared endpoint can be removed by a finite exclusion.
// Never expand the cartesian product of independent operating dimensions.
function intersects(a: Constraint[], b: Constraint[]) {
  const axes = new Map<Axis, Constraint[]>();
  for (const c of [...a, ...b]) {
    if (!axes.has(c.axis)) axes.set(c.axis, []);
    axes.get(c.axis)!.push(c);
  }
  for (const tests of axes.values()) {
    let domain: Scalar[] | undefined,
      low = -Infinity,
      high = Infinity;
    for (const c of tests) {
      if ('values' in c) {
        if (c.op === 'in' && (!domain || domain.length > c.values.length)) domain = c.values;
      } else if (c.op === 'gt' || c.op === 'ge') low = Math.max(low, c.value);
      else high = Math.min(high, c.value);
    }
    if (low > high) return false;
    if (low === high) domain = [low];
    if (domain && !domain.some((x) => tests.every((c) => matches(c, x) !== false))) return false;
  }
  return true;
}
export function mayOverlap(a: Applicability, b: Applicability) {
  return a.any.some((left) => b.any.some((right) => intersects(left, right)));
}
