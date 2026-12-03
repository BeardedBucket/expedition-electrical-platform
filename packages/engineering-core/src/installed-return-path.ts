import type { InstalledSystemContext } from './installed-system-context.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

export interface InstalledReturnLink {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly potential: 'dc_negative' | 'dc_positive' | 'ac_neutral' | 'protective_earth';
  readonly kind: 'conductor' | 'chassis' | 'bond';
  readonly assumption_id: string;
  readonly continuity: 'confirmed' | 'unresolved';
  readonly conductor_run_id?: string;
  readonly continuous_a?: number;
  readonly resistance_ohm?: number;
  readonly withstand_a2s?: number;
  readonly maximum_clearing_s?: number;
}

/** Return links are a separate edge kind of the installed graph. Link order
 * and endpoint identity establish continuity, never a port label or a bus. */
export function validateInstalledReturn(
  context: InstalledSystemContext,
  endpoints: readonly string[] | undefined,
  selected: readonly string[] | undefined,
  wireId: string,
  potential: InstalledReturnLink['potential'],
  continuous: number,
  clearingA2s: number | undefined,
  clearingS: number | undefined,
  used: Set<string>,
): { status: PassportStatus; additional_resistance_ohm?: number; links: string[]; reason: string } {
  const held = (reason: string) => ({
    status: 'unresolved' as const,
    links: [...(selected ?? [])],
    reason,
  });
  const blocked = (reason: string) => ({
    status: 'blocked' as const,
    links: [...(selected ?? [])],
    reason,
  });
  if (
    !selected?.length ||
    endpoints?.length !== 2 ||
    !endpoints.every((id) => context.bindings.has(id))
  )
    return held('An exact installed route between two physical return bindings is required.');
  const available = context.topology.return_links ?? [];
  if (new Set(available.map((l) => l.id)).size !== available.length)
    throw new TypeError('Duplicate installed return link identity');
  const rows = selected.map((id) => available.find((x) => x.id === id));
  if (rows.some((r) => !r)) return held('Return graph does not contain every selected link.');
  if (new Set(selected).size !== selected.length || selected.some((id) => used.has(id)))
    return held(
      'Shared return links need an independently rated aggregate current and fault witness.',
    );
  let cursor = endpoints[0]!;
  const visited = new Set([cursor]);
  let additional = 0;
  let cableCount = 0;
  let unknown = false;
  for (const link of rows as InstalledReturnLink[]) {
    const next = link.from === cursor ? link.to : link.to === cursor ? link.from : undefined;
    if (!next || visited.has(next))
      return blocked('Selected return links are disconnected or cyclic.');
    if (
      link.potential !== potential ||
      potential === 'protective_earth' ||
      (potential === 'ac_neutral' && link.kind !== 'conductor')
    )
      return blocked('Return potential or conductive function does not match this circuit.');
    cursor = next;
    visited.add(next);
    unknown ||= link.continuity !== 'confirmed' || !context.assumptions.has(link.assumption_id);
    if (link.kind === 'conductor') {
      if (link.conductor_run_id !== wireId)
        return held('Return conductor belongs to a different fitted run.');
      cableCount++;
    } else {
      // Chassis/bond segments do not inherit the nearby cable's capacity.
      if (link.continuity !== 'confirmed' || !context.assumptions.has(link.assumption_id)) {
        unknown = true;
        continue;
      }
      if (
        (link.continuous_a !== undefined && continuous > link.continuous_a) ||
        (link.withstand_a2s !== undefined &&
          clearingA2s !== undefined &&
          clearingA2s > link.withstand_a2s) ||
        (link.maximum_clearing_s !== undefined &&
          clearingS !== undefined &&
          clearingS > link.maximum_clearing_s)
      )
        return blocked('A qualified chassis or bond limit is exceeded.');
      unknown ||=
        link.continuous_a === undefined ||
        link.resistance_ohm === undefined ||
        link.withstand_a2s === undefined ||
        clearingA2s === undefined ||
        link.maximum_clearing_s === undefined ||
        clearingS === undefined;
      additional += link.resistance_ohm ?? 0;
    }
  }
  if (cursor !== endpoints[1])
    return blocked('Return route does not reach the exact declared terminal.');
  selected.forEach((id) => used.add(id));
  if (unknown || cableCount !== 1)
    return held(
      'Return continuity, cable ownership, or applicable chassis/bond capacity and fault evidence are missing.',
    );
  return {
    status: 'satisfied',
    additional_resistance_ohm: additional,
    links: [...selected],
    reason: 'Exact installed return route is continuous within the selected ratings.',
  };
}
