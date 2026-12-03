import type { ComponentLibraryRecord } from './component-library.js';
import {
  evaluateCircuitRatingWitness,
  type CircuitRatingWitness,
} from './circuit-rating-witness.js';

/** Explicit installed conductive evidence. A negative label, physical common
 * terminal, chassis body or source-side logical domain never creates an edge. */
export interface DcReturnNetwork {
  version: 'dc-return-network.v1';
  nodes: {
    id: string;
    kind: 'terminal' | 'external_terminal' | 'junction' | 'chassis';
    potential: 'dc_negative' | 'ac_neutral' | 'protective_earth' | 'unknown';
    instance_id?: string;
    terminal_id?: string;
    assumption_id?: string;
  }[];
  links: {
    id: string;
    from: string;
    to: string;
    kind: 'conductor' | 'chassis_segment' | 'bond';
    integrity: 'confirmed' | 'unresolved';
    continuous_current_a?: number;
    resistance_ohm?: number;
    assumption_id: string;
    fault_coordination: 'confirmed' | 'unresolved';
  }[];
  circuits: {
    id: string;
    from: string;
    to: string;
    link_ids: string[];
    current_a?: number;
    voltage_v?: number;
    maximum_drop_v?: number;
    protection?: CircuitRatingWitness;
  }[];
}

export interface ReturnPathResult {
  status: 'satisfied' | 'blocked' | 'unresolved';
  checks: { id: string; status: 'satisfied' | 'blocked' | 'unresolved'; reason: string }[];
  continuous_capacity_a?: number;
  total_resistance_ohm?: number;
  voltage_drop_v?: number;
  assumption_ids: string[];
  fact_ids: string[];
}

export function evaluateDcReturn(
  network: DcReturnNetwork | undefined,
  circuitId: string | undefined,
  instances: readonly { id: string; component_id: string }[] = [],
  catalog: readonly ComponentLibraryRecord[] = [],
  requiredCurrentA?: number,
): ReturnPathResult {
  const checks: ReturnPathResult['checks'] = [];
  const add = (id: string, truth: boolean | undefined, reason: string) =>
    checks.push({
      id,
      status: truth === undefined ? 'unresolved' : truth ? 'satisfied' : 'blocked',
      reason,
    });
  const circuit = network?.circuits.find((c) => c.id === circuitId);
  add(
    'circuit',
    circuit ? true : undefined,
    'The exact return circuit requires an explicit installed network and selected link sequence.',
  );
  const result: Omit<ReturnPathResult, 'status'> = { checks, assumption_ids: [], fact_ids: [] };
  if (network && circuit) {
    const nodes = new Map(network.nodes.map((n) => [n.id, n]));
    const links = circuit.link_ids.map((id) => network.links.find((l) => l.id === id));
    if (
      new Set(network.nodes.map((n) => n.id)).size !== network.nodes.length ||
      new Set(network.links.map((l) => l.id)).size !== network.links.length ||
      new Set(network.circuits.map((c) => c.id)).size !== network.circuits.length ||
      new Set(circuit.link_ids).size !== circuit.link_ids.length
    )
      throw new TypeError('Duplicate return-network identity or reused circuit link');
    let next = circuit.from;
    const visited = [next];
    const ordered =
      links.length > 0 &&
      links.every((link) => {
        if (!link) return false;
        const destination = link.from === next ? link.to : link.to === next ? link.from : undefined;
        if (destination === undefined || visited.includes(destination)) return false;
        next = destination;
        visited.push(next);
        return true;
      });
    add(
      'connected',
      ordered && next === circuit.to && circuit.from !== circuit.to,
      'Only the declared conductive links establish continuity between the exact terminal nodes.',
    );
    const potentials = visited.map((id) => nodes.get(id)?.potential);
    add(
      'dc_negative',
      potentials.some((p) => p === 'ac_neutral' || p === 'protective_earth')
        ? false
        : potentials.every((p) => p === 'dc_negative')
          ? true
          : undefined,
      'DC return is distinct from AC neutral and protective earth. Chassis nodes require their explicit electrical role.',
    );
    const ends = [nodes.get(circuit.from), nodes.get(circuit.to)];
    const terminalStates = ends.map((node) => {
      if (node?.kind === 'external_terminal') return node.assumption_id?.trim() ? true : undefined;
      if (node?.kind !== 'terminal') return false;
      const record = catalog.find(
        (r) => r.id === instances.find((i) => i.id === node.instance_id)?.component_id,
      );
      const terminal = record?.physical_connection_model?.terminals.find(
        (t) => t.point_id === node.terminal_id,
      );
      result.fact_ids.push(...(terminal?.source_fact_ids ?? []));
      return terminal ? ['negative', 'dc_common_return'].includes(terminal.conductor) : undefined;
    });
    add(
      'terminal_ownership',
      terminalStates.includes(false)
        ? false
        : terminalStates.every((v) => v === true)
          ? true
          : undefined,
      'The circuit must reach source-backed component negative terminals or explicit external terminal assumptions.',
    );
    const defined = links.filter((l): l is NonNullable<typeof l> => !!l);
    const numeric = defined.flatMap((l) => [l.continuous_current_a, l.resistance_ohm]);
    if (
      numeric.some((v) => v !== undefined && (!Number.isFinite(v) || v < 0)) ||
      [circuit.current_a, circuit.maximum_drop_v, circuit.voltage_v, requiredCurrentA].some(
        (v) => v !== undefined && (!Number.isFinite(v) || v < 0),
      )
    )
      throw new TypeError('Invalid return-network electrical quantity');
    add(
      'integrity',
      links.every((l) => l?.integrity === 'confirmed') ? true : undefined,
      'Every installed conductor, chassis segment and bond needs connection-integrity evidence.',
    );
    const complete = links.length > 0 && defined.length === links.length;
    if (complete && defined.every((l) => l.continuous_current_a !== undefined))
      result.continuous_capacity_a = Math.min(...defined.map((l) => l.continuous_current_a!));
    if (complete && defined.every((l) => l.resistance_ohm !== undefined))
      result.total_resistance_ohm = defined.reduce((n, l) => n + l.resistance_ohm!, 0);
    if (result.total_resistance_ohm !== undefined && circuit.current_a !== undefined)
      result.voltage_drop_v = result.total_resistance_ohm * circuit.current_a;
    add(
      'current_capacity',
      circuit.current_a === undefined || result.continuous_capacity_a === undefined
        ? undefined
        : circuit.current_a <= result.continuous_capacity_a,
      'All return-path segments must carry the actual return current.',
    );
    add(
      'operating_current',
      requiredCurrentA === undefined || circuit.current_a === undefined
        ? undefined
        : requiredCurrentA <= circuit.current_a,
      'The return design envelope must cover its direction-specific actual source or receiver current.',
    );
    add(
      'voltage_drop',
      result.voltage_drop_v === undefined || circuit.maximum_drop_v === undefined
        ? undefined
        : result.voltage_drop_v <= circuit.maximum_drop_v,
      'The full conductor/chassis loop must fit the declared return-voltage budget.',
    );
    const protection = evaluateCircuitRatingWitness(
      circuit.protection,
      circuit.voltage_v,
      circuit.current_a,
      instances,
      catalog,
    );
    result.fact_ids = [...new Set([...result.fact_ids, ...protection.fact_ids])].sort();
    add(
      'fault_coordination',
      protection.supported === false
        ? false
        : protection.supported &&
            defined.length === links.length &&
            links.length > 0 &&
            defined.every((l) => l.fault_coordination === 'confirmed')
          ? true
          : undefined,
      'Fault coordination requires the explicit circuit fault assumption and a qualified installed protection/return premise. A chassis supplies neither.',
    );
    result.assumption_ids = [
      ...new Set([
        ...defined.map((l) => l.assumption_id),
        ...ends.flatMap((n) => (n?.assumption_id ? [n.assumption_id] : [])),
      ]),
    ];
    if (result.assumption_ids.some((id) => !id.trim()))
      throw new TypeError('Return evidence requires explicit assumption references');
  }
  return {
    ...result,
    status: checks.some((c) => c.status === 'blocked')
      ? 'blocked'
      : checks.some((c) => c.status === 'unresolved')
        ? 'unresolved'
        : 'satisfied',
  };
}
