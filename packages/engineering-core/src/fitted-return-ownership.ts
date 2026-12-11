import type { FittedConductorRun } from './installed-circuit.js';
import type { InstalledPowerTopology } from './installed-power-topology.js';

type FittedWiring = Pick<InstalledPowerTopology, 'fitted_conductors' | 'installed_circuits'>;

/** Separate same-direction return runs between the same endpoints are not
 * independent radial currents. Explicit parallel legs on a single fitted run
 * have their own sharing contract. Opposite directed views of reversible runs
 * are also a different case. Retain the physical IDs of these unresolved runs. */
export function overlappingFittedReturns(wiring: FittedWiring): ReadonlySet<string> {
  const groups = new Map<string, FittedConductorRun[]>();
  const runs = [
    ...(wiring.fitted_conductors ?? []),
    ...(wiring.installed_circuits ?? []).flatMap(({ runs }) => runs),
  ];
  for (const run of runs) {
    if (!run.return_leg || !run.return_endpoints || run.return_link_ids?.length !== 1) continue;
    const key = JSON.stringify(run.return_endpoints);
    groups.set(key, [...(groups.get(key) ?? []), run]);
  }
  return new Set(
    [...groups.values()].flatMap((group) =>
      new Set(group.map(({ return_link_ids }) => return_link_ids![0])).size > 1
        ? group.map(({ wire_edge_id }) => wire_edge_id)
        : [],
    ),
  );
}
