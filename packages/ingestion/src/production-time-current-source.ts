import {
  validTimeCurrentSections,
  type TimeCurrentPoint,
  type TimeCurrentSection,
} from '@expedition/engineering-core';
import { curveModes, protectiveQuantity } from './production-fuse-application.js';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';

type Members = Map<string, QualifiedFactArtifact>;
type Bounds = 'earliest_operation' | 'latest_total_clearing';

/** Current coordinates come from the exact value anchors and stay in amps.
 * The author must explicitly name the permitted interpolation. A log axis
 * and an applicable working range supply no interpolation authority. */
export function readTimeCurrentSections(members: Members, scope: string) {
  const keys = [...members.keys()].filter((key) => key.startsWith(scope + ' '));
  const supported =
    scope === 'ride-through service curve'
      ? ['earliest_operation']
      : ['earliest_operation', 'latest_total_clearing'];
  const modes = new Map<Bounds, TimeCurrentSection['interpolation']>();
  const points = new Map<Bounds, Map<number, TimeCurrentPoint>>();
  const locators = new Map<string, object>();
  for (const key of keys) {
    const fact = members.get(key)!;
    members.delete(key);
    const field =
      /^(earliest operation|latest total clearing) (interpolation|at (\d+(?:\.\d+)?) a)$/.exec(
        key.slice(scope.length + 1),
      );
    const location = fact.evidence?.find((item) => item.role === 'value' && item.locator)?.locator;
    if (!field || !location) return undefined;
    locators.set(deterministicSerialize(location), location);
    const kind = field[1].replaceAll(' ', '_') as Bounds;
    if (!supported.includes(kind)) return undefined;
    if (field[2] === 'interpolation') {
      const mode =
        !fact.metadata.source_unit &&
        curveModes.get(String(fact.metadata.raw_value).trim().toLowerCase());
      if (!mode || modes.has(kind)) return undefined;
      modes.set(kind, mode);
      continue;
    }
    const current_a = Number(field[3]);
    const time_s = protectiveQuantity(fact, 's');
    const series = points.get(kind) ?? new Map<number, TimeCurrentPoint>();
    if (!time_s || !Number.isFinite(current_a) || current_a <= 0 || series.has(current_a))
      return undefined;
    series.set(current_a, { current_a, time_s });
    points.set(kind, series);
  }
  if (!modes.size || modes.size !== points.size) return undefined;
  const sections: Partial<Record<Bounds, TimeCurrentSection[]>> = {};
  for (const [kind, entries] of points) {
    const interpolation = modes.get(kind);
    if (!interpolation) return undefined;
    const series = [
      { interpolation, points: [...entries.values()].sort((a, b) => a.current_a - b.current_a) },
    ];
    if (!validTimeCurrentSections(series)) return undefined;
    sections[kind] = series;
  }
  return {
    sections,
    locator: deterministicSerialize(
      [...locators].sort(([a], [b]) => a.localeCompare(b)).map(([, point]) => point),
    ),
  };
}
