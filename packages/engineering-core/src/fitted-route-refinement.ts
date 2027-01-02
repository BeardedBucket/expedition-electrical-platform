import type { ComponentLibraryRecord } from './component-library.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';
import type { InstalledPowerEdge, InstalledPowerTopology } from './installed-power-topology.js';
import { storagePhysicalBinding } from './installed-power-topology.js';

type PassiveEdge = Exclude<InstalledPowerEdge, { kind: 'power_path' }>;

interface Segment {
  readonly wire_edge_id: string;
  readonly from: string;
  readonly to: string;
  readonly domain_id: string;
  /** A v2 radial DC distribution boundary retains its distinct domain ID.
   * Only the final wire crosses it; all in-line contacts stay source-side. */
  readonly to_domain_id?: string;
}

interface RouteOwner {
  readonly version: 'fitted-route-refinement.v1' | 'fitted-route-refinement.v2';
  readonly selection_digest: string;
  readonly candidate_id: string;
}

export interface FittedRouteRefinement extends RouteOwner {
  readonly segments: readonly (Segment & { readonly edges: readonly PassiveEdge[] })[];
}

export interface FittedRouteRealization extends RouteOwner {
  readonly segments: readonly (Segment & { readonly edge_ids: readonly string[] })[];
}

const fail = (id: string, reason: string): never => {
  throw new TypeError('Fitted route refinement ' + id + ': ' + reason + '.');
};

const requireClosed = (value: object, keys: readonly string[], id: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail(id, 'expected a closed object');
  if (Object.keys(value).some((key) => !keys.includes(key))) fail(id, 'unexpected field');
};

/** A requirement-owned load stays the route endpoint. Its fitted terminal
 * only provides the equipment identity needed for conductor and load evidence.
 * The source coverage consumer validates unique, unused, non-supplying anchors. */
export function fittedDemandBinding(context: InstalledSystemContext, endpoint: string) {
  if (!context.topology.fitted_route_realization || !context.projectDemands.has(endpoint))
    return undefined;
  const anchor = context.topology.source_protection?.physical_endpoints?.find(
    (entry) => entry.endpoint_id === endpoint,
  );
  return context.bindings.get(anchor?.binding_id ?? '');
}

/** Resolve the field anchor of the exact distribution boundary. */
export function fittedDistributionBinding(context: InstalledSystemContext, endpoint: string) {
  if (!context.topology.fitted_route_realization || !context.domains.has(endpoint))
    return undefined;
  const anchor = context.topology.source_protection?.physical_endpoints?.find(
    (entry) => entry.endpoint_id === endpoint,
  );
  const binding = context.bindings.get(anchor?.binding_id ?? '');
  return binding?.domain_id === endpoint ? binding : undefined;
}

/** A Phase 4 load route can start at a bus while its storage feed is a
 * separate directed route. An exact, unique passive approach to that bus can
 * establish source and return ownership. The integrated AC proof can use the
 * exact source binding retained by circuit sizing to identify its physical
 * return approach. Other approaches remain independent fault-feed obligations. */
export function fittedSupplyApproach(
  context: InstalledSystemContext,
  bus: string,
  sizingSources?: readonly string[],
) {
  if (!context.topology.fitted_route_realization || !context.domains.has(bus)) return [];
  const approaches = context.request.requirements.supplies.filter(
    (route) => route.to === bus && context.bindings.has(route.from) && route.edge_ids.length,
  );
  const selected =
    context.topology.ac_system && sizingSources?.length
      ? approaches.filter((route) =>
          sizingSources.includes(storagePhysicalBinding(context, route.from)?.id ?? route.from),
        )
      : approaches;
  if (selected.length !== 1) return [];
  const route = selected[0]!;
  let cursor = route.from;
  const visited = new Set([cursor]);
  const edges = [];
  for (const id of route.edge_ids) {
    const edge = context.edges.get(id);
    if (
      !edge ||
      edge.kind !== 'wire' ||
      edge.from !== cursor ||
      visited.has(edge.to) ||
      context.endpointDomain(edge.from).id !== bus ||
      context.endpointDomain(edge.to).id !== bus
    )
      return [];
    visited.add(edge.to);
    edges.push(edge);
    cursor = edge.to;
  }
  return cursor === bus ? edges : [];
}

function validSegmentDomains(
  topology: InstalledPowerTopology,
  version: RouteOwner['version'],
  segment: Segment,
) {
  if (segment.to_domain_id === undefined) return true;
  if (version !== 'fitted-route-refinement.v2') return false;
  const source = topology.domains.find(({ id }) => id === segment.domain_id);
  const destination = topology.domains.find(({ id }) => id === segment.to_domain_id);
  return (
    source?.kind === 'dc' &&
    destination?.kind === 'dc' &&
    source.id !== destination.id &&
    source.nominal_voltage_v !== undefined &&
    source.nominal_voltage_v === destination.nominal_voltage_v &&
    destination.id === segment.to &&
    source.id === segment.from
  );
}

function checkFittedReferences(
  topology: InstalledPowerTopology,
  supplies: WholeSystemEvaluationInput['requirements']['supplies'],
) {
  const edges = new Map(topology.edges.map((edge) => [edge.id, edge]));
  const wire = (id: string, owner: string) => {
    if (edges.get(id)?.kind !== 'wire') fail(owner, 'expected a concrete wire: ' + id);
  };
  const runs = new Set<string>();
  const run = (id: string) => {
    wire(id, 'conductor');
    if (runs.has(id)) fail(id, 'duplicate fitted conductor ownership');
    runs.add(id);
  };
  for (const conductor of topology.fitted_conductors ?? []) run(conductor.wire_edge_id);
  for (const circuit of topology.installed_circuits ?? []) {
    const route = supplies.find((supply) => supply.id === circuit.supply_id);
    if (
      edges.get(circuit.protective_edge_id)?.kind !== 'conductive' ||
      !route?.edge_ids.includes(circuit.protective_edge_id)
    )
      fail(circuit.protective_edge_id, 'protection witness must name its concrete route and edge');
    for (const conductor of circuit.runs) run(conductor.wire_edge_id);
  }
  for (const use of topology.source_protection?.integral_uses ?? [])
    for (const id of use.wire_edge_ids) wire(id, use.source_endpoint_id);
  for (const link of topology.return_links ?? [])
    if (link.conductor_run_id !== undefined) wire(link.conductor_run_id, link.id);
}

/** Provenance records the actual mapping and has no proof authority. A
 * standalone passport still requires agreement with the graph and route. */
export function assertFittedRouteRealization(
  topology: InstalledPowerTopology,
  supplies: WholeSystemEvaluationInput['requirements']['supplies'],
  domainOf: (id: string) => string,
): void {
  const realization = topology.fitted_route_realization;
  if (!realization) return;
  const edges = new Map(topology.edges.map((edge) => [edge.id, edge]));
  const originals = new Set<string>();
  const concrete = new Set<string>();
  for (const segment of realization.segments) {
    const id = segment.wire_edge_id;
    if (originals.has(id) || edges.has(id))
      fail(id, 'removed abstract edge cannot remain in the graph');
    originals.add(id);
    if (!validSegmentDomains(topology, realization.version, segment))
      fail(id, 'invalid equal-voltage radial distribution boundary');
    const chainIds = new Set(segment.edge_ids);
    if (
      topology.edges.some(
        (edge) =>
          edge.kind === 'wire' &&
          !chainIds.has(edge.id) &&
          ((edge.from === segment.from && edge.to === segment.to) ||
            (edge.from === segment.to && edge.to === segment.from)),
      )
    )
      fail(id, 'direct wire bypasses the realized chain');
    let endpoint = segment.from;
    for (const [index, key] of segment.edge_ids.entries()) {
      const edge = edges.get(key);
      if (
        !edge ||
        concrete.has(key) ||
        edge.from !== endpoint ||
        edge.kind !== (index % 2 === 0 ? 'wire' : 'conductive') ||
        domainOf(edge.from) !== segment.domain_id ||
        domainOf(edge.to) !==
          (index === segment.edge_ids.length - 1
            ? (segment.to_domain_id ?? segment.domain_id)
            : segment.domain_id)
      )
        fail(id, 'provenance disagrees with the concrete chain');
      concrete.add(key);
      endpoint = edge!.to;
    }
    if (endpoint !== segment.to || segment.edge_ids.length % 2 === 0)
      fail(id, 'provenance disagrees with directed endpoints');
    const touching = supplies.filter(
      (route) =>
        route.edge_ids.includes(id) ||
        segment.edge_ids.some((edge) => route.edge_ids.includes(edge)),
    );
    if (
      !touching.length ||
      touching.some((route) => {
        const start = route.edge_ids.indexOf(segment.edge_ids[0]!);
        return (
          route.edge_ids.includes(id) ||
          start === -1 ||
          !segment.edge_ids.every((edge, index) => route.edge_ids[start + index] === edge)
        );
      })
    )
      fail(id, 'provenance disagrees with the route references');
  }
  checkFittedReferences(topology, supplies);
}

/** One Phase 5 realization owns both the actual graph and every use of the old
 * edge. No evidence is guessed onto replacement wires; Phase 3 independently
 * tests the exact conductors, terminal pair, interruption and alternate feeds. */
export function realizeFittedRoutes(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  refinement: FittedRouteRefinement,
  owner: Omit<RouteOwner, 'version'>,
  addedInstances: ReadonlySet<string>,
  addedBindings: ReadonlySet<string>,
): WholeSystemEvaluationInput {
  requireClosed(refinement, ['version', 'selection_digest', 'candidate_id', 'segments'], 'request');
  if (
    (refinement.version !== 'fitted-route-refinement.v1' &&
      refinement.version !== 'fitted-route-refinement.v2') ||
    refinement.selection_digest !== owner.selection_digest ||
    refinement.candidate_id !== owner.candidate_id
  )
    fail('request', 'stale selection or candidate identity');
  // Independent of the recommendation budget: standalone Phase 5 permits up
  // to 64 segments, each with at most seven in-line devices and eight wires.
  // These conservative input bounds cover E1 without general graph refinement.
  if (
    !Array.isArray(refinement.segments) ||
    !refinement.segments.length ||
    refinement.segments.length > 64
  )
    fail('request', 'expected 1–64 segments');

  const { architecture, requirements } = input;
  const topology = architecture.power_topology;
  const original = new Map(topology.edges.map((edge) => [edge.id, edge]));
  const bindings = new Map(topology.bindings.map((binding) => [binding.id, binding]));
  const domains = new Set(topology.domains.map((domain) => domain.id));
  const demands = new Map(
    requirements.project_demands?.map((demand) => [demand.id, demand.domain_id]),
  );
  const instances = new Map(
    architecture.installation.component_instances?.map((instance) => [instance.id, instance]),
  );
  const records = new Map(catalog.map((record) => [record.id, record]));
  const usedEdges = new Set(original.keys());
  const usedPorts = new Set<string>();
  const usedDevices = new Set<string>();
  const replacements = new Map<string, (typeof refinement.segments)[number]>();
  const domainOf = (id: string) =>
    domains.has(id) ? id : (bindings.get(id)?.domain_id ?? demands.get(id));

  for (const segment of refinement.segments) {
    const id = segment.wire_edge_id;
    requireClosed(
      segment,
      ['wire_edge_id', 'from', 'to', 'domain_id', 'to_domain_id', 'edges'],
      id,
    );
    const edge = original.get(id);
    if (
      !edge ||
      edge.kind !== 'wire' ||
      replacements.has(id) ||
      edge.from !== segment.from ||
      edge.to !== segment.to ||
      !domains.has(segment.domain_id) ||
      domainOf(edge.from) !== segment.domain_id ||
      domainOf(edge.to) !== (segment.to_domain_id ?? segment.domain_id) ||
      !validSegmentDomains(topology, refinement.version, segment)
    )
      fail(id, 'expected a unique original wire with exact directed endpoints and domain');
    if (!requirements.supplies.some((route) => route.edge_ids.includes(id)))
      fail(id, 'wire has no original route owner');
    // A separately directed legacy wire would be a physical shortcut around
    // inserted equipment. E1 has no bidirectional realization contract.
    if (
      topology.edges.some(
        (other) =>
          other.id !== id &&
          other.kind === 'wire' &&
          ((other.from === segment.to && other.to === segment.from) ||
            (other.from === segment.from && other.to === segment.to)),
      )
    )
      fail(
        id,
        'parallel or reverse abstract wire requires a separate physical realization contract',
      );
    const chain = segment.edges;
    if (!Array.isArray(chain) || !chain.length || chain.length > 15 || chain.length % 2 === 0)
      fail(id, 'expected a bounded alternating chain of wires and in-line relationships');
    if (chain[0]?.from !== segment.from || chain.at(-1)?.to !== segment.to)
      fail(id, 'replacement must preserve the original directed endpoints');

    for (const [index, part] of chain.entries()) {
      if (usedEdges.has(part.id)) fail(id, 'duplicate or pre-existing edge ID: ' + part.id);
      usedEdges.add(part.id);
      if (
        (index > 0 && chain[index - 1]?.to !== part.from) ||
        domainOf(part.from) !== segment.domain_id ||
        domainOf(part.to) !==
          (index === chain.length - 1
            ? (segment.to_domain_id ?? segment.domain_id)
            : segment.domain_id) ||
        part.kind !== (index % 2 === 0 ? 'wire' : 'conductive')
      )
        fail(id, 'replacement must be continuous and stay in the original domain');
      if (part.kind !== 'conductive') continue;
      const a = bindings.get(part.from);
      const b = bindings.get(part.to);
      const record = records.get(instances.get(part.instance_id)?.component_id ?? '');
      if (
        !a ||
        !b ||
        a.id === b.id ||
        a.instance_id !== part.instance_id ||
        b.instance_id !== part.instance_id ||
        !addedInstances.has(part.instance_id) ||
        !addedBindings.has(a.id) ||
        !addedBindings.has(b.id) ||
        usedDevices.has(part.instance_id) ||
        usedPorts.has(a.id) ||
        usedPorts.has(b.id) ||
        a.binding_scope !== undefined ||
        b.binding_scope !== undefined ||
        !record?.ports?.some((port) => port.id === a.port_id) ||
        !record.ports.some((port) => port.id === b.port_id) ||
        a.port_id === b.port_id
      )
        fail(id, 'in-line device must own two distinct new fitted bindings');
      if (!passiveRelationshipMatches(record!, a!.port_id, b!.port_id, part.relationship_id))
        fail(
          id,
          'in-line device must declare the exact two-port passive relationship and no other supply path',
        );
      usedDevices.add(part.instance_id);
      usedPorts.add(a!.id);
      usedPorts.add(b!.id);
    }
    replacements.set(id, segment);
  }

  const segments = topology.edges.flatMap((edge) => {
    const segment = replacements.get(edge.id);
    if (!segment) return [];
    const { edges, ...identity } = segment;
    return [{ ...identity, edge_ids: edges.map((piece) => piece.id) }];
  });
  const supplies = requirements.supplies.map((route) => ({
    ...route,
    edge_ids: route.edge_ids.flatMap(
      (id) => replacements.get(id)?.edges.map((edge) => edge.id) ?? [id],
    ),
  }));
  const realized: InstalledPowerTopology = {
    ...topology,
    edges: topology.edges.flatMap<InstalledPowerEdge>(
      (edge) => replacements.get(edge.id)?.edges ?? [edge],
    ),
    fitted_route_realization: { ...owner, version: refinement.version, segments },
  };
  checkFittedReferences(realized, supplies);
  const result = {
    ...input,
    architecture: { ...architecture, power_topology: realized },
    requirements: { ...requirements, supplies },
  };
  return result;
}

export function passiveRelationshipMatches(
  record: ComponentLibraryRecord,
  first: string,
  second: string,
  relationshipId: string,
) {
  if (first === second || ![first, second].every((id) => record.ports?.some((p) => p.id === id)))
    return false;
  // Structural ownership is evaluated within the declared logical domain.
  // A fuse may expose alternate AC/DC interpretations of the same pole.
  // A switch may name physical contact points rather than logical ports.
  // Neither shape grants a rating or introduces another conducting path.
  const [relationship, ...others] = record.conductive_relationships ?? [];
  const portA = record.ports!.find((port) => port.id === first)!;
  const portB = record.ports!.find((port) => port.id === second)!;
  const portDomain = portA.domain;
  const localPorts = record.ports!.filter((port) => port.domain === portDomain);
  const participants =
    relationship?.participants.filter(
      (participant) =>
        participant.kind !== 'port' ||
        record.ports!.some((port) => port.id === participant.id && port.domain === portDomain),
    ) ?? [];
  const owns = (portId: string, participant: (typeof participants)[number]) =>
    participant.kind === 'port'
      ? participant.id === portId
      : record.connection_points?.some(
          (point) =>
            point.id === participant.id &&
            (point.port_id === portId ||
              record.physical_connection_model?.groups.some(
                (group) => group.port_id === portId && group.terminal_ids.includes(point.id),
              )),
        ) === true;
  return !(
    portB.domain !== portDomain ||
    localPorts.length !== 2 ||
    (record.ports!.length !== 2 && !['fuse', 'breaker'].includes(record.product_role ?? '')) ||
    record.power_paths?.length ||
    record.product_role === 'battery' ||
    record.capabilities?.some((cap) => ['energy_storage', 'generation'].includes(cap.type)) ||
    record.integral_source_protection?.length ||
    !relationship ||
    others.length ||
    relationship.id !== relationshipId ||
    participants.length !== 2 ||
    participants.some(
      (participant) => owns(portA.id, participant) === owns(portB.id, participant),
    ) ||
    ![portA.id, portB.id].every((port) =>
      participants.some((participant) => owns(port, participant)),
    )
  );
}
