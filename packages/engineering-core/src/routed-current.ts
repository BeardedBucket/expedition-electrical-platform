import type { InstalledSystemContext } from './installed-system-context.js';

/** Route watts are the same loss-inclusive reverse-walk contributions consumed
 * by installed power evaluation. They remain scenario demand until the
 * independent, two-ended fitted circuit sizing proves its full design cases. */
export interface RoutePower {
  readonly route_id: string;
  readonly source_endpoint_id: string;
  readonly demand_endpoint_id: string;
  readonly watts: number | null;
}

export interface RoutedCurrent {
  readonly watts: number | null;
  readonly amps: number | null;
  readonly known_individual_max_a: number | null;
  readonly basis:
    'single_route' | 'explicit_coincident_point' | 'unresolved_concurrency_or_duplicate_endpoint';
  readonly routes: readonly RoutePower[];
}

export function routedCurrent(
  rows: readonly RoutePower[],
  coincident: boolean,
  voltage: number | undefined,
  powerFactor: number | undefined,
): RoutedCurrent {
  const uniqueDemands = new Set(rows.map((r) => r.demand_endpoint_id)).size === rows.length;
  const combine = rows.length === 1 || (coincident && rows.length > 1 && uniqueDemands);
  const watts =
    combine && rows.every((r) => r.watts !== null) ? rows.reduce((n, r) => n + r.watts!, 0) : null;
  const divisor =
    voltage !== undefined && voltage > 0 && powerFactor !== undefined && powerFactor > 0
      ? voltage * powerFactor
      : null;
  const known = rows.flatMap((r) =>
    r.watts !== null && divisor !== null ? [r.watts / divisor] : [],
  );
  if (known.some((x) => !Number.isFinite(x)) || (watts !== null && !Number.isFinite(watts)))
    throw new TypeError('Nonfinite routed current requirement');
  return {
    watts,
    amps: watts !== null && divisor !== null ? watts / divisor : null,
    known_individual_max_a: known.length ? Math.max(...known) : null,
    basis:
      rows.length === 1
        ? 'single_route'
        : combine
          ? 'explicit_coincident_point'
          : 'unresolved_concurrency_or_duplicate_endpoint',
    routes: rows,
  };
}

export function batteryRouteCurrent(
  context: InstalledSystemContext,
  bank: InstalledSystemContext['request']['requirements']['battery_banks'][number],
  sources: readonly RoutePower[],
): RoutedCurrent {
  const sameDomainBanks = context.request.requirements.battery_banks.filter(
    (b) => b.domain_id === bank.domain_id,
  );
  const outbound = sources.filter(
    (r) =>
      context.bindings.get(r.source_endpoint_id)?.instance_id === bank.instance_id ||
      (r.source_endpoint_id === bank.domain_id &&
        sameDomainBanks.length === 1 &&
        !context.request.requirements.operating_point?.external_supplies.some(
          (s) => s.domain_id === bank.domain_id,
        )),
  );
  const exactUses =
    context.request.requirements.functional_engineering?.uses.filter(
      (u) => u.instance_id === bank.instance_id,
    ) ?? [];
  const voltage =
    exactUses.length === 1 && exactUses[0]?.direction !== 'reverse'
      ? exactUses[0]?.output_voltage_v
      : undefined;
  // Generation receipts are never subtracted here. A specific supported,
  // enforced transfer/noncoincidence case belongs to the fitted sizing engine.
  return routedCurrent(
    outbound,
    !!context.request.requirements.operating_point,
    voltage ?? context.endpointDomain(bank.domain_id).nominal_voltage_v,
    1,
  );
}
