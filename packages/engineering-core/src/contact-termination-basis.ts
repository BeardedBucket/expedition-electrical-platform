import { hasContactRatingBasis } from './conditional-engineering.js';
import type { ConditionalEngineering, InstalledContactBasis } from './conditional-engineering.js';
import type { installedContactTerminations } from './fitted-route-evidence.js';
import { awgOrder } from './fitted-route-evidence.js';

type Contact = Extract<ConditionalEngineering, { kind: 'contact_carry' }>;
const same = <T>(a: readonly T[] | undefined, b: readonly T[]) =>
  !!a && a.length === b.length && a.every((v, i) => v === b[i]);
export function reconcileContactTerminations(
  rule: Contact,
  declared: InstalledContactBasis | undefined,
  actual: ReturnType<typeof installedContactTerminations>,
) {
  const terminal = rule.terminal_compatibility;
  const maxAwg = awgOrder(terminal?.maximum_awg);
  const rows = actual.map((point) => {
    const fitted = declared?.terminals.find(
      (r) => r.binding_id === point.binding_id && r.point_id === point.point_id,
    );
    const ids = point.wires.map((w) => w.wire_edge_id).sort();
    const compatibilityKnown =
      point.wires.length > 0 &&
      point.wires.every(
        (w) =>
          (maxAwg === undefined || awgOrder(w.awg ?? undefined) !== undefined) &&
          (terminal?.maximum_area_mm2 === undefined || w.area_mm2 !== null),
      );
    const incompatibility = point.wires.some((w) => {
      const gauge = awgOrder(w.awg ?? undefined);
      return (
        (maxAwg !== undefined && gauge !== undefined && gauge < maxAwg) ||
        (terminal?.maximum_area_mm2 !== undefined &&
          w.area_mm2 !== null &&
          w.area_mm2 > terminal.maximum_area_mm2)
      );
    });
    const expectedGauge = fitted?.wire_awgs;
    const total = point.wires.reduce((count, row) => count + row.count, 0);
    const actualByGauge = new Map<string, number>();
    for (const wire of point.wires)
      if (wire.awg !== null)
        actualByGauge.set(wire.awg, (actualByGauge.get(wire.awg) ?? 0) + wire.count);
    const assertedByGauge = new Map<string, number>();
    for (const awg of expectedGauge ?? [])
      assertedByGauge.set(awg, (assertedByGauge.get(awg) ?? 0) + 1);
    const countMismatch = !!fitted?.wire_edge_ids && !same([...fitted.wire_edge_ids].sort(), ids);
    const knownGaugeMismatch =
      !!expectedGauge &&
      point.wires.length > 0 &&
      point.wires.every((row) => row.awg !== null) &&
      (total !== expectedGauge.length ||
        [...actualByGauge].some(([g, n]) => assertedByGauge.get(g) !== n));
    const inconsistent =
      point.wires.some((w) => w.conflict) ||
      countMismatch ||
      knownGaugeMismatch ||
      (!!fitted &&
        point.wires.some(
          (w) =>
            w.attachment &&
            ((w.attachment.torque_nm !== undefined &&
              fitted.torque_nm !== undefined &&
              w.attachment.torque_nm !== fitted.torque_nm) ||
              (w.attachment.terminal_stack &&
                fitted.terminal_stack &&
                !same(w.attachment.terminal_stack, fitted.terminal_stack))),
        ));
    return {
      binding_id: point.binding_id,
      point_id: point.point_id,
      wire_edge_ids: ids,
      incompatible: incompatibility,
      conflict: inconsistent,
      compatibility_known: compatibilityKnown,
      full_rating_basis:
        !!fitted &&
        same(fitted.wire_edge_ids?.slice().sort(), ids) &&
        !inconsistent &&
        !incompatibility &&
        compatibilityKnown &&
        hasContactRatingBasis(rule) &&
        total === rule.conductors_per_terminal &&
        point.wires.every((row) => row.awg === rule.wire_awg) &&
        point.wires.every(
          (w) =>
            w.material !== null &&
            w.attachment?.mating_verified === true &&
            w.attachment.torque_nm === rule.torque_nm &&
            same(w.attachment.terminal_stack, rule.terminal_stack),
        ),
    };
  });
  return {
    rows,
    blocked: rows.some((r) => r.incompatible || r.conflict),
    full_rating: rows.length === 2 && rows.every((r) => r.full_rating_basis),
  };
}
