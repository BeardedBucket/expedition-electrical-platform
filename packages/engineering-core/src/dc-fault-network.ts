import type { ComponentLibraryRange as Range } from './component-library.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

export interface FaultNetworkSection {
  readonly id: string;
  /** Parent is nearer the fault. Both physical polarities are represented in R. */
  readonly parent: string;
  readonly child: string;
  readonly resistance_ohm: Range;
}

export type FaultNetworkSource = {
  readonly id: string;
  readonly node: string;
  readonly voltage_v: Range;
} & (
  | { readonly kind: 'resistive_voltage_source'; readonly internal_resistance_ohm: Range }
  | {
      readonly kind: 'current_limited_output';
      readonly prospective_a: Range;
      readonly compliance_voltage_v: Range;
    }
);

const zero = { min: 0, max: 0 };
export const addFaultBands = (a: Range, b: Range): Range => ({
  min: a.min + b.min,
  max: a.max + b.max,
});
const difference = (a: Range, b: Range): Range => ({ min: a.min - b.max, max: a.max - b.min });
const product = (a: Range, b: Range): Range => ({ min: a.min * b.min, max: a.max * b.max });
const quotient = (a: Range, b: Range): Range => ({
  min: Math.min(a.min / b.min, a.min / b.max),
  max: Math.max(a.max / b.min, a.max / b.max),
});
export const faultBand = (value: Range | undefined, minimum: number): value is Range =>
  value !== undefined &&
  Number.isFinite(value.min) &&
  Number.isFinite(value.max) &&
  value.min >= minimum &&
  value.min <= value.max;
const sum = (values: readonly Range[]) => values.reduce(addFaultBands, zero);

/** Disjoint state envelopes establish an adverse application. A partly
 * overlapping enclosure can only withhold qualification. Interruption owns
 * the upper duty, while total clearing also owns operation at the low end. */
export function faultEnclosureStatus(
  allowed: Range | undefined,
  cases: readonly Range[],
  needsClearingFloor: boolean,
): PassportStatus {
  if (!allowed || !cases.length) return 'unresolved';
  if (
    cases.some(
      (row) =>
        row.min > allowed.max || (needsClearingFloor && row.max > 0 && row.max < allowed.min),
    )
  )
    return 'blocked';
  return cases.some(
    (row) =>
      row.max > allowed.max || (needsClearingFloor && (row.min <= 0 || row.min < allowed.min)),
  )
    ? 'unresolved'
    : 'satisfied';
}
/** Conflicting exact observations still establish an upper interruption
 * obligation. Zero is an enclosure sentinel for an unestablished floor. */
export const conflictingCurrentDuty = (derived: Range, explicit: Range): Range => ({
  min: 0,
  max: Math.max(derived.max, explicit.max),
});
const inside = (inner: Range, outer: Range) => inner.min >= outer.min && inner.max <= outer.max;

const norton = (source: FaultNetworkSource) => {
  const conductance =
    source.kind === 'resistive_voltage_source'
      ? { min: 1 / source.internal_resistance_ohm.max, max: 1 / source.internal_resistance_ohm.min }
      : zero;
  return {
    conductance,
    injection:
      source.kind === 'resistive_voltage_source'
        ? product(source.voltage_v, conductance)
        : source.prospective_a,
  };
};
const rootVoltage = (current: Range, fault: Range) => product(current, fault);
const pathTo = (byChild: ReadonlyMap<string, FaultNetworkSection>, node: string) => {
  const path: FaultNetworkSection[] = [];
  for (let section = byChild.get(node); section; section = byChild.get(section.parent))
    path.push(section);
  return path;
};

/** The installed evaluator owns topology and ordering. This arithmetic
 * takes a tree ordered from the fault outwards. The return path is already
 * represented by its exact fitted resistance in each section.
 *
 * A single series voltage source retains its correlated exact V/R bounds.
 * A combined case reduces each subtree to a Norton relation I = J - G V.
 * The calculation uses interval enclosure through shared sections, then
 * propagates node-voltage bounds back to the independent source terminals. */
export function solveDcFaultNetwork(
  root: string,
  sections: readonly FaultNetworkSection[],
  sources: readonly FaultNetworkSource[],
  faultResistance: Range,
) {
  const byChild = new Map(sections.map((row) => [row.child, row]));
  if (!sources.length) return;
  if (sources.length === 1) {
    const source = sources[0]!;
    const path = pathTo(byChild, source.node);
    const loop = addFaultBands(
      sum(path.map(({ resistance_ohm }) => resistance_ohm)),
      faultResistance,
    );
    const total =
      source.kind === 'resistive_voltage_source'
        ? quotient(source.voltage_v, addFaultBands(loop, source.internal_resistance_ohm))
        : source.prospective_a;
    const terminalVoltage = product(total, loop);
    const pathIds = new Set(path.map(({ id }) => id));
    return {
      total,
      sources: [
        {
          id: source.id,
          current: total,
          voltage: terminalVoltage,
          ...(source.kind === 'current_limited_output' &&
          !inside(terminalVoltage, source.compliance_voltage_v)
            ? { compliance_unestablished: true }
            : {}),
        },
      ],
      branches: sections.map(({ id }) => ({ id, current: pathIds.has(id) ? total : zero })),
    };
  }
  const reduced = new Map<string, ReturnType<typeof norton>>();
  const assign = (node: string, conductance: Range, injection: Range) => {
    const before = reduced.get(node);
    reduced.set(node, {
      conductance: addFaultBands(before?.conductance ?? zero, conductance),
      injection: addFaultBands(before?.injection ?? zero, injection),
    });
  };
  for (const source of sources) {
    const { conductance, injection } = norton(source);
    assign(source.node, conductance, injection);
  }
  const denominator = (conductance: Range, resistance: Range) =>
    addFaultBands({ min: 1, max: 1 }, product(conductance, resistance));
  for (const { parent, child, resistance_ohm } of [...sections].reverse()) {
    const row = reduced.get(child);
    if (!row) continue;
    const { conductance: g, injection } = row;
    assign(
      parent,
      {
        min: g.min / (1 + g.min * resistance_ohm.max),
        max: g.max / (1 + g.max * resistance_ohm.min),
      },
      quotient(injection, denominator(g, resistance_ohm)),
    );
  }
  const atFault = reduced.get(root);
  if (!atFault) return;
  const total = quotient(atFault.injection, denominator(atFault.conductance, faultResistance));
  const voltages = new Map([[root, rootVoltage(total, faultResistance)]]);
  const branches = sections.map(({ id, parent, child, resistance_ohm }) => {
    const v = voltages.get(parent)!;
    const row = reduced.get(child);
    if (!row) {
      voltages.set(child, v);
      return { id, current: zero };
    }
    const { conductance, injection } = row;
    const d = denominator(conductance, resistance_ohm);
    const current = quotient(difference(injection, product(conductance, v)), d);
    voltages.set(child, quotient(addFaultBands(v, product(injection, resistance_ohm)), d));
    return { id, current };
  });
  return {
    total,
    branches,
    sources: sources.map((source) => {
      const voltage = voltages.get(source.node)!;
      const current =
        source.kind === 'resistive_voltage_source'
          ? quotient(difference(source.voltage_v, voltage), source.internal_resistance_ohm)
          : source.prospective_a;
      return {
        id: source.id,
        current,
        voltage,
        ...(source.kind === 'current_limited_output' &&
        !inside(voltage, source.compliance_voltage_v)
          ? { compliance_unestablished: true }
          : {}),
      };
    }),
  };
}
