import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';

export const coincidentDcOperatingPoint = 'engineering-operating-point.v2' as const;

/** An instantaneous operating point asserts simultaneous delivered power, not a
 * time horizon, battery autonomy, recharge trajectory or zero idle consumption.
 * This contract is shared by official and sandbox evaluation; authority is a
 * separate injected concern. Default callers retain the scheduled proof scope. */
export interface OperatingPointIntent {
  readonly version: 'engineering-operating-point.v1' | typeof coincidentDcOperatingPoint;
  readonly ac_supply?: 'inversion' | 'shore_transfer';
  readonly coincident_load_ids: readonly string[];
  readonly external_supplies: readonly {
    readonly domain_id: string;
    readonly voltage_v: number;
    readonly current_limit_a: number;
    readonly power_limit_w: number;
    readonly assumption_id: string;
  }[];
}

/** Only shared DC conversion changes interpretation. Stamp the admitted point
 * so exact replay can preserve the original per-route and output-power proof. */
export function currentCoincidentDcInput(input: WholeSystemEvaluationInput) {
  const { operating_point: point, supplies } = input.requirements;
  if (point?.version !== 'engineering-operating-point.v1') return input;
  const topology = input.architecture.power_topology;
  const dcDomains = new Set(
    topology.domains.filter(({ kind }) => kind === 'dc').map(({ id }) => id),
  );
  const dcBindings = new Set(
    topology.bindings.filter(({ domain_id }) => dcDomains.has(domain_id)).map(({ id }) => id),
  );
  const converterEdges = new Set(
    topology.edges
      .filter(
        (edge) =>
          edge.kind === 'power_path' && dcBindings.has(edge.from) && dcBindings.has(edge.to),
      )
      .map(({ id }) => id),
  );
  const used = new Set<string>();
  for (const route of supplies) {
    for (const edge of new Set(route.edge_ids)) {
      if (!converterEdges.has(edge)) continue;
      if (used.has(edge)) {
        return {
          ...input,
          requirements: {
            ...input.requirements,
            operating_point: { ...point, version: coincidentDcOperatingPoint },
          },
        };
      }
      used.add(edge);
    }
  }
  return input;
}
