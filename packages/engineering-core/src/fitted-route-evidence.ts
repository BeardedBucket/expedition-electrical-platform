import type { FittedConductorRun } from './installed-circuit.js';
import type { InstalledPowerEdge } from './installed-power-topology.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { projectWitness } from './circuit-demand-evidence.js';
import { passportDigest } from './portable-json.js';

export interface FittedRunEvidence {
  readonly run: FittedConductorRun;
  readonly conflict: boolean;
}

/** Explicit installation runs and the runs repeated in fitted zone proofs
 * describe the same physical wire. An inconsistent repeated declaration
 * never supplies a rating, even if one copy alone looks adequate. */
export function fittedRunEvidence(context: InstalledSystemContext) {
  const evidence = new Map<string, FittedRunEvidence>();
  const rows = [
    ...(context.topology.fitted_conductors ?? []),
    ...(context.topology.installed_circuits ?? []).flatMap((c) => c.runs),
  ];
  for (const run of rows) {
    const edge = context.edges.get(run.wire_edge_id);
    if (edge?.kind !== 'wire')
      throw new TypeError('Fitted conductor must reference an exact wire edge');
    const old = evidence.get(run.wire_edge_id);
    const physical = (r: FittedConductorRun) => ({
      outgoing: r.outgoing,
      return_leg: r.return_leg ?? null,
      ...(r.fault_return_wire_edge_id === undefined
        ? {}
        : { fault_return_wire_edge_id: r.fault_return_wire_edge_id }),
      ...(r.parallel_feeder === undefined ? {} : { parallel_feeder: r.parallel_feeder }),
      ...(r.fault_exposure === undefined ? {} : { fault_exposure: r.fault_exposure }),
      terminations: r.terminations ?? [],
      return_terminations: r.return_terminations ?? [],
      return_endpoints: r.return_endpoints ?? [],
      return_link_ids: r.return_link_ids ?? [],
    });
    evidence.set(run.wire_edge_id, {
      run: old?.run ?? run,
      conflict:
        !!old &&
        (old.conflict || passportDigest(physical(old.run)) !== passportDigest(physical(run))),
    });
  }
  return evidence;
}

/** AWG is a size designation. Lower numbered and additional-aught
 * designations are larger. No ampacity or metric conversion is inferred. */
function normalizedAwg(awg: string | undefined) {
  // The retained conductor table spells aught gauges with repeated zeroes.
  // Vendors often use the equivalent N/0 designation. Preserve the actual
  // conductor area separately because this normalization is only a gauge ID.
  return awg && /^0+$/.test(awg) ? String(awg.length) + '/0' : awg;
}

export function awgOrder(rawAwg: string | undefined): number | undefined {
  const awg = normalizedAwg(rawAwg);
  if (awg === undefined) return undefined;
  if (/^[1-9][0-9]*$/.test(awg)) return Number.isSafeInteger(Number(awg)) ? Number(awg) : undefined;
  const aught = /^([1-9][0-9]*)\/0$/.exec(awg);
  return aught && Number.isSafeInteger(Number(aught[1])) ? 1 - Number(aught[1]) : undefined;
}

export function installedContactTerminations(
  context: InstalledSystemContext,
  edge: Extract<InstalledPowerEdge, { kind: 'conductive' }>,
  endpoints: readonly { readonly binding_id: string; readonly point_id: string }[],
  runs: ReadonlyMap<string, FittedRunEvidence>,
) {
  return endpoints.map(({ binding_id, point_id }) => ({
    binding_id,
    point_id,
    wires: [...context.edges.values()]
      .filter((row) => row.kind === 'wire' && [row.from, row.to].includes(binding_id))
      .map((row) => {
        const evidence = runs.get(row.id);
        const conductor = evidence?.run.outgoing;
        const termination = evidence?.run.terminations?.filter((t) => t.endpoint_id === binding_id);
        const attachment = termination?.length === 1 ? termination[0] : undefined;
        const count = conductor?.parallel_count ?? 1;
        const nativeGauge = conductor?.table_installation;
        const explicitGauge = normalizedAwg(conductor?.size_awg);
        const tableGauge = normalizedAwg(nativeGauge?.awg);
        const gauge =
          explicitGauge ??
          (nativeGauge && projectWitness(context, nativeGauge.assumption_id)
            ? tableGauge
            : undefined);
        const conflict =
          !!evidence?.conflict ||
          (attachment?.point_id !== undefined && attachment.point_id !== point_id) ||
          (tableGauge !== undefined && explicitGauge !== undefined && tableGauge !== explicitGauge);
        return {
          wire_edge_id: row.id,
          conflict,
          count,
          area_mm2: conductor?.area_mm2 ?? null,
          awg: gauge ?? null,
          material: conductor?.material ?? null,
          attachment:
            attachment?.point_id === point_id &&
            (attachment.conductor === 'positive' || attachment.conductor === 'negative')
              ? attachment
              : null,
        };
      }),
    relationship_id: edge.relationship_id,
  }));
}
