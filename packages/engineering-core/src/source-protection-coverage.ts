import {
  storagePhysicalBinding,
  type evaluateInstalledStorageAssembly,
} from './installed-storage-assembly.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { evaluateInstalledCircuits } from './installed-circuit.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { FittedRunEvidence } from './fitted-route-evidence.js';
import type { InstalledPowerEdge } from './installed-power-topology.js';
import { statusOf } from './nominal-domain-semantics.js';
import { validateInstalledReturn } from './installed-return-path.js';
import { projectWitness } from './circuit-demand-evidence.js';

export interface IntegralSourceProtection {
  readonly port_id: string;
  readonly source_ref_id: string;
  readonly domain: 'dc' | 'ac';
  readonly working_voltage_v: number;
  readonly maximum_fault_a: number;
  readonly maximum_clearing_s: number;
  readonly protected_conductor_minimum_a: number;
  readonly dc_time_constant_max_ms?: number;
}

export interface SourceProtectionIntent {
  readonly inventory: 'partial' | 'complete';
  readonly resolve_exposed_zones?: 'exact_source_coverage';
  readonly assumption_id: string;
  /** A logical bus or end-use endpoint may have one explicitly fitted terminal binding.
   * This describes where its wires terminate without creating an extra conductive edge. */
  readonly physical_endpoints?: readonly {
    readonly endpoint_id: string;
    readonly binding_id: string;
  }[];
  /** A declared external DC source can own the bus boundary through one
   * exact selected generating port. The binding is an alias, not a second feed. */
  readonly external_source_bindings?: readonly {
    readonly domain_id: string;
    readonly binding_id: string;
  }[];
  readonly integral_uses?: readonly {
    readonly source_endpoint_id: string;
    readonly wire_edge_ids: readonly string[];
    readonly maximum_voltage_v: number;
    readonly prospective_fault_a: number;
    readonly dc_time_constant_ms?: number;
    readonly allowable_clearing_s: number;
    readonly assumption_id: string;
  }[];
}

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
export function integralSourceProtectionErrors(record: ComponentLibraryRecord): string[] {
  const rows = record.integral_source_protection;
  if (rows === undefined) return [];
  if (!Array.isArray(rows) || !rows.length)
    return ['Integral protection needs a port-specific published interruption envelope'];
  const seen = new Set<string>();
  for (const p of rows) {
    const port = record.ports?.find((v) => v.id === p.port_id);
    if (
      seen.has(p.port_id) ||
      !port ||
      port.direction === 'input' ||
      port.domain !== p.domain ||
      !record.source_refs?.some(
        (r) =>
          r.id === p.source_ref_id &&
          typeof r.content_hash === 'string' &&
          /^sha256:[a-f0-9]{64}$/.test(r.content_hash),
      ) ||
      ![
        p.working_voltage_v,
        p.maximum_fault_a,
        p.maximum_clearing_s,
        p.protected_conductor_minimum_a,
      ].every(positive) ||
      (p.domain === 'dc'
        ? !positive(p.dc_time_constant_max_ms)
        : p.dc_time_constant_max_ms !== undefined)
    )
      return [
        'Integral protection requires an exact supplying port, retained source and complete electrical rating',
      ];
    seen.add(p.port_id);
  }
  return [];
}

interface Source {
  readonly endpoint: string;
  readonly origin: string;
  readonly instance?: string;
  readonly published_binding?: string;
  readonly certain: boolean;
  readonly evidence: string[];
}

interface Hop {
  readonly edge: InstalledPowerEdge;
  readonly other: string;
  readonly uncertain: boolean;
}

const conversions = new Set([
  'inversion',
  'charging',
  'dc_to_dc_conversion',
  'solar_energy_conversion',
]);
const autonomous = new Set(['energy_storage', 'generation']);
function discoverSources(
  context: InstalledSystemContext,
  assembly: ReturnType<typeof evaluateInstalledStorageAssembly>,
) {
  const { request, bindings, edges, componentFor, consume, canUse } = context;
  const sources = new Map<string, Source>();
  const add = (source: Source) => {
    const before = sources.get(source.endpoint);
    if (!before || (!before.certain && source.certain)) sources.set(source.endpoint, source);
  };
  const external = request.requirements.operating_point?.external_supplies ?? [];
  const aliases = new Map<string, string>();
  for (const alias of context.topology.source_protection?.external_source_bindings ?? []) {
    const binding = bindings.get(alias.binding_id);
    const record = binding && componentFor(binding.instance_id);
    const port = record?.ports?.find((p) => p.id === binding?.port_id);
    if (
      !external.some((ext) => ext.domain_id === alias.domain_id) ||
      !binding ||
      binding.domain_id !== alias.domain_id ||
      binding.binding_scope !== undefined ||
      port?.domain !== 'dc' ||
      port.direction !== 'output' ||
      !record?.capabilities?.some(
        (c) => c.type === 'generation' && c.port_ids?.includes(port.id),
      ) ||
      aliases.has(alias.domain_id) ||
      [...aliases.values()].includes(binding.id) ||
      [...edges.values()].some((e) => e.from === binding.id || e.to === binding.id)
    )
      throw new TypeError(
        'External source alias requires a unique exact generating port at its declared DC boundary.',
      );
    aliases.set(alias.domain_id, binding.id);
  }
  for (const ext of external) {
    const alias = aliases.get(ext.domain_id),
      binding = alias && bindings.get(alias);
    const record = binding ? componentFor(binding.instance_id) : undefined;
    const facts: string[] = [];
    const port = record?.ports?.find((p) => binding && p.id === binding.port_id);
    const generation = record?.capabilities?.find(
      (c) => c.type === 'generation' && port && c.port_ids?.includes(port.id),
    );
    const voltage = port?.voltage_v;
    const matches =
      typeof voltage === 'number'
        ? voltage === ext.voltage_v
        : !!voltage && voltage.min <= ext.voltage_v && voltage.max >= ext.voltage_v;
    add({
      endpoint: ext.domain_id,
      origin: 'explicit_external_boundary',
      ...(binding ? { instance: binding.instance_id, published_binding: binding.id } : {}),
      certain:
        !record ||
        !!(
          matches &&
          port &&
          generation &&
          consume(record, 'ports.' + port.id, port, facts) &&
          consume(record, 'capabilities.' + generation.id, generation, facts)
        ),
      evidence: facts,
    });
  }
  for (const ext of request.requirements.source_availability ?? [])
    add({
      endpoint: ext.domain_id,
      origin: 'potential_external_boundary',
      certain: false,
      evidence: [],
    });
  for (const binding of bindings.values()) {
    // Series members are evaluated by the exact installed PV circuit contract.
    // A membership binding is not a parallel feeder from each member to a bus.
    if (binding.binding_scope === 'pv_series_member' || [...aliases.values()].includes(binding.id))
      continue;
    if (binding.id === context.topology.storage_assembly?.bank_binding_id) {
      if (assembly?.open_string_ids.length === context.topology.storage_assembly.strings.length)
        continue;
      add({
        endpoint: binding.id,
        origin: 'storage_assembled_output',
        instance: binding.instance_id,
        certain: assembly?.status === 'satisfied',
        evidence: assembly?.evidence ?? [],
      });
      continue;
    }
    if (binding.id === context.topology.storage_assembly?.rail_binding_id) continue;
    const record = componentFor(binding.instance_id);
    const port = record.ports?.find((p) => p.id === binding.port_id);
    const acSystem = context.topology.ac_system;
    const acOwner = acSystem?.equipment.some(
      (entry) => entry.instance_id === binding.instance_id && entry.component_id === record.id,
    );
    if (acOwner && port?.domain === 'ac') continue;
    const acProfile = acOwner && record.ac_equipment;
    const acPath =
      acProfile &&
      record.power_paths?.find(
        (path) =>
          path.id === acProfile.charging?.path_id &&
          path.from_port === acProfile.ports.input &&
          path.to_port === binding.port_id &&
          path.to_port === acProfile.ports.dc &&
          record.capabilities?.some(
            (cap) => cap.id === path.capability_id && cap.type === 'charging',
          ),
      );
    if (acPath && port?.domain === 'dc' && port.direction !== 'input') {
      const evidence: string[] = [];
      const certain =
        !!consume(record, 'ac_equipment', record.ac_equipment, evidence) &&
        !!consume(record, 'power_paths.' + acPath.id, acPath, evidence) &&
        !!consume(record, 'ports.' + port.id, port, evidence);
      add({
        endpoint: binding.id,
        origin: 'conversion_output',
        instance: binding.instance_id,
        certain,
        evidence,
      });
      continue;
    }
    const bank =
      context.banksByInstance.has(binding.instance_id) || record.product_role === 'battery';
    const membership =
      record.capabilities?.filter(
        (c) =>
          autonomous.has(c.type) &&
          (c.port_ids === undefined || c.port_ids.includes(binding.port_id)),
      ) ?? [];
    const model =
      record.engineering_profile?.functional_model?.functions.filter(
        (f) => f.kind === 'pv_source' && f.interfaces.some((i) => i.port_id === binding.port_id),
      ) ?? [];
    const potentialConversion = record.power_paths?.some(
      (path) =>
        path.to_port === binding.port_id &&
        record.capabilities?.some(
          (cap) => cap.id === path.capability_id && conversions.has(cap.type),
        ),
    );
    if (
      !port ||
      port.direction === 'input' ||
      (!bank && !membership.length && !model.length && !potentialConversion)
    )
      continue;
    const evidence: string[] = [];
    const portProof = consume(record, 'ports.' + port.id, port, evidence);
    const roleProof =
      bank && consume(record, 'product_role', record.product_role, evidence) === 'battery';
    const capabilityProof = membership.some(
      (c) => !!consume(record, 'capabilities.' + c.id, c, evidence),
    );
    const modelProof =
      model.length > 0 &&
      !!consume(
        record,
        'engineering_profile.functional_model',
        record.engineering_profile?.functional_model,
        evidence,
      );
    add({
      endpoint: binding.id,
      origin: bank
        ? 'storage_output'
        : potentialConversion && !membership.length && !model.length
          ? 'unresolved_conversion_configuration'
          : 'generation_output',
      instance: binding.instance_id,
      certain: !!portProof && (roleProof || capabilityProof || modelProof),
      evidence,
    });
  }
  for (const edge of edges.values()) {
    if (edge.kind !== 'power_path') continue;
    const from = bindings.get(edge.from),
      to = bindings.get(edge.to);
    if (from?.instance_id !== edge.instance_id || to?.instance_id !== edge.instance_id) continue;
    const record = componentFor(edge.instance_id);
    const path = record.power_paths?.find(
      (p) =>
        p.id === edge.power_path_id && p.from_port === from.port_id && p.to_port === to.port_id,
    );
    const cap = record.capabilities?.find((c) => c.id === path?.capability_id);
    if (cap?.type === 'ac_transfer') continue;
    if (path && cap && !conversions.has(cap.type)) continue;
    const port = record.ports?.find((p) => p.id === to.port_id);
    if (port?.direction === 'input') continue;
    const evidence: string[] = [];
    const certain = !!(
      path &&
      cap &&
      conversions.has(cap.type) &&
      consume(record, 'power_paths.' + path.id, path, evidence) &&
      consume(record, 'capabilities.' + cap.id, cap, evidence) &&
      canUse(record, 'ports.' + to.port_id)
    );
    // An unmatched declared reverse path remains a potential feed only. A
    // bidirectional port alone never establishes a reverse conversion route.
    add({
      endpoint: edge.to,
      origin: path ? 'conversion_output' : 'unresolved_conversion_direction',
      instance: edge.instance_id,
      certain,
      evidence,
    });
    for (const opposite of [from, to]) {
      const p = record.ports?.find((row) => row.id === opposite.port_id);
      if (
        p?.direction === 'bidirectional' &&
        !Array.from(edges.values()).some(
          (row) => row.kind === 'power_path' && row.to === opposite.id,
        )
      )
        add({
          endpoint: opposite.id,
          origin: 'unresolved_reverse_fault_feed',
          instance: edge.instance_id,
          certain: false,
          evidence: [],
        });
    }
  }
  return [...sources.values()].sort((a, b) => a.endpoint.localeCompare(b.endpoint));
}

function primaryCandidate(context: InstalledSystemContext, edge: InstalledPowerEdge) {
  if (edge.kind !== 'conductive') return false;
  const record = context.componentFor(edge.instance_id);
  const role = record.engineering_profile?.source_specification?.product.role_proposal?.protection;
  return (
    ['fuse', 'breaker'].includes(record.product_role ?? '') &&
    role?.use !== 'supplemental' &&
    record.circuit_protection?.kind !== 'fuse_holder' &&
    !!record.conductive_relationships?.some((r) => r.id === edge.relationship_id)
  );
}

function hopIndex(context: InstalledSystemContext) {
  const adjacency = new Map<string, Hop[]>();
  for (const edge of context.edges.values()) {
    const pv = context.topology.pv_array;
    // The PV array expands this particular aggregate route into independently
    // evaluated module, return and protection obligations. It owns no extra
    // physical feeder, so the generic wire walker must not count one.
    if (
      pv &&
      edge.kind === 'wire' &&
      edge.from === pv.source_domain_id &&
      edge.to === pv.input_binding_id
    )
      continue;
    let uncertain = false;
    if (edge.kind !== 'wire') {
      const record = context.componentFor(edge.instance_id);
      if (edge.kind === 'power_path') {
        const path = record.power_paths?.find((p) => p.id === edge.power_path_id);
        const transfer = record.capabilities?.some(
          (c) => c.id === path?.capability_id && c.type === 'ac_transfer',
        );
        if (!transfer) continue; // Conversion supplies a new source zone.
        // An AC bypass may conduct in either fault-feed direction. A nominal
        // transfer state alone does not establish isolation in another mode.
        uncertain = true;
      } else {
        const config = record.switching?.configurations.find(
          (c) => c.id === edge.switching_configuration_id,
        );
        if (record.switching?.controlled_relationship_ids.includes(edge.relationship_id)) {
          if (
            config &&
            context.canUse(record, 'switching') &&
            !config.active_relationship_ids.includes(edge.relationship_id)
          )
            continue;
          uncertain = !(config && context.canUse(record, 'switching'));
        }
      }
    }
    if (context.endpointDomain(edge.from).kind !== context.endpointDomain(edge.to).kind) continue;
    for (const [end, other] of [
      [edge.from, edge.to],
      [edge.to, edge.from],
    ] as const)
      adjacency.set(end, [...(adjacency.get(end) ?? []), { edge, other, uncertain }]);
  }
  return adjacency;
}

function reachable(
  adjacency: ReadonlyMap<string, readonly Hop[]>,
  start: string,
  cut: ReadonlySet<string>,
) {
  const nodes = new Set([start]),
    traversed = new Set<string>(),
    previous = new Map<string, { end: string; edge: string }>();
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const end = queue[i]!;
    for (const hop of adjacency.get(end) ?? []) {
      if (cut.has(hop.edge.id)) continue;
      traversed.add(hop.edge.id);
      if (nodes.has(hop.other)) continue;
      nodes.add(hop.other);
      queue.push(hop.other);
      previous.set(hop.other, { end, edge: hop.edge.id });
    }
  }
  return { nodes, traversed, previous };
}

function integralCheck(
  context: InstalledSystemContext,
  source: Source,
  id: string,
  runs: ReadonlyMap<string, FittedRunEvidence>,
  physicalEndpoints: ReadonlyMap<string, string>,
  assembly: ReturnType<typeof evaluateInstalledStorageAssembly>,
): PassportStatus | undefined {
  const claims =
    context.topology.source_protection?.integral_uses?.filter(
      (x) => x.source_endpoint_id === source.endpoint && x.wire_edge_ids.includes(id),
    ) ?? [];
  if (claims.length > 1) return 'blocked';
  const claim = claims[0];
  if (!claim || !source.instance) return undefined;
  if (!source.certain || context.topology.source_protection?.inventory !== 'complete')
    return 'unresolved';
  const record = context.componentFor(source.instance),
    port = context.bindings.get(source.published_binding ?? source.endpoint);
  const assemblySource = source.origin === 'storage_assembled_output';
  const published = assemblySource
    ? assembly?.fault &&
      assembly.maximum_clearing_s !== undefined &&
      assembly.protected_conductor_minimum_a !== undefined
      ? {
          domain: 'dc' as const,
          working_voltage_v: assembly.fault.working_voltage_v.max,
          maximum_clearing_s: assembly.maximum_clearing_s,
          maximum_fault_a: assembly.fault.prospective_a.max,
          dc_time_constant_max_ms: assembly.fault.dc_time_constant_ms,
          protected_conductor_minimum_a: assembly.protected_conductor_minimum_a,
        }
      : undefined
    : record.integral_source_protection?.find((p) => p.port_id === port?.port_id);
  if (
    !published ||
    (!assemblySource && !context.canUse(record, 'integral_source_protection')) ||
    !projectWitness(context, claim.assumption_id)
  )
    return 'unresolved';
  const conductor = runs.get(id),
    current = conductor?.run.outgoing,
    returning = conductor?.run.return_leg;
  const faultLimit =
    claim.maximum_voltage_v >= (context.endpointDomain(source.endpoint).nominal_voltage_v ?? 0) &&
    claim.maximum_voltage_v <= published.working_voltage_v &&
    claim.prospective_fault_a <= published.maximum_fault_a &&
    published.maximum_clearing_s <= claim.allowable_clearing_s;
  if (!faultLimit || conductor?.conflict) return 'blocked';
  if (
    published.domain === 'dc' &&
    (claim.dc_time_constant_ms === undefined ||
      claim.dc_time_constant_ms > published.dc_time_constant_max_ms!)
  )
    return claim.dc_time_constant_ms === undefined ? 'unresolved' : 'blocked';
  if (
    !current?.thermal ||
    !returning?.thermal ||
    !conductor?.run.return_link_ids?.length ||
    !projectWitness(context, current.thermal.assumption_id) ||
    !projectWitness(context, returning.thermal.assumption_id)
  )
    return 'unresolved';
  const run = conductor.run;
  const wire = context.edges.get(id);
  const used = new Set(
    [...runs.values()]
      .filter((r) => r.run.wire_edge_id !== id)
      .flatMap((r) => r.run.return_link_ids ?? []),
  );
  const returnProof = validateInstalledReturn(
    context,
    run.return_endpoints,
    run.return_link_ids,
    id,
    published.domain === 'dc' ? 'dc_negative' : 'ac_neutral',
    published.protected_conductor_minimum_a,
    claim.prospective_fault_a ** 2 * published.maximum_clearing_s,
    published.maximum_clearing_s,
    used,
  );
  if (returnProof.status !== 'satisfied') return returnProof.status;
  if (
    !wire ||
    ![wire.from, wire.to].every((end) => {
      const binding = storagePhysicalBinding(
        context,
        (end === source.endpoint ? source.published_binding : undefined) ??
          physicalEndpoints.get(end) ??
          (context.topology.directional_dc_conversion
            ? context.topology.source_protection?.external_source_bindings?.find(
                (row) => row.domain_id === end,
              )?.binding_id
            : undefined) ??
          end,
      );
      if (!binding) return false;
      const component = context.componentFor(binding.instance_id);
      if (
        physicalEndpoints.has(end) &&
        (!component.ports?.some(
          (port) => port.id === binding.port_id && port.direction !== 'output',
        ) ||
          !context.canUse(component, 'ports.' + binding.port_id))
      )
        return false;
      const group = component.physical_connection_model?.groups.find(
        (g) => g.port_id === binding.port_id,
      );
      return run.terminations?.some((t) => {
        if (
          t.endpoint_id !== end ||
          !t.point_id ||
          t.mating_verified !== true ||
          (published.domain === 'dc' ? t.conductor !== 'positive' : t.conductor !== 'ac_line')
        )
          return false;
        const point = component.connection_points?.find((p) => p.id === t.point_id);
        return (
          !!point &&
          context.canUse(component, 'connection_points.' + point.id) &&
          (point.port_id === undefined || point.port_id === binding.port_id) &&
          (!group || group.terminal_ids.includes(point.id))
        );
      });
    })
  )
    return 'unresolved';
  const legs = [current, returning];
  if (legs.some((leg) => leg.insulation_voltage_v === undefined)) return 'unresolved';
  return legs.every(
    (leg) =>
      leg.thermal!.ampacity_a >= published.protected_conductor_minimum_a &&
      leg.insulation_voltage_v! >= claim.maximum_voltage_v &&
      leg.thermal!.maximum_clearing_s >= published.maximum_clearing_s &&
      leg.thermal!.withstand_a2s >= claim.prospective_fault_a ** 2 * published.maximum_clearing_s,
  )
    ? 'satisfied'
    : 'blocked';
}

export function evaluateSourceProtectionCoverage(
  context: InstalledSystemContext,
  fitted: ReturnType<typeof evaluateInstalledCircuits>,
  runs: ReadonlyMap<string, FittedRunEvidence>,
  assembly?: ReturnType<typeof evaluateInstalledStorageAssembly>,
) {
  const { topology, edges, request, decide } = context;
  const intent = topology.source_protection;
  if (intent && !projectWitness(context, intent.assumption_id))
    throw new TypeError('Source inventory requires an exact project witness');
  const complete = intent?.inventory === 'complete';
  const graph = hopIndex(context);
  const sources = discoverSources(context, assembly);
  const physicalEndpoints = new Map<string, string>();
  const occupiedBindings = new Set(sources.map((s) => s.endpoint));
  for (const edge of edges.values()) {
    occupiedBindings.add(edge.from);
    occupiedBindings.add(edge.to);
  }
  for (const { endpoint_id, binding_id } of intent?.physical_endpoints ?? []) {
    const binding = context.bindings.get(binding_id);
    if (
      physicalEndpoints.has(endpoint_id) ||
      occupiedBindings.has(binding_id) ||
      context.bindings.has(endpoint_id) ||
      !graph.has(endpoint_id) ||
      !binding ||
      binding.binding_scope !== undefined ||
      binding.domain_id !== context.endpointDomain(endpoint_id).id
    )
      throw new TypeError(
        'Fitted endpoint requires one distinct, local, non-supplying port binding.',
      );
    physicalEndpoints.set(endpoint_id, binding_id);
    occupiedBindings.add(binding_id);
  }
  const reachableSources = sources.map((s) => ({
    source: s,
    ...reachable(graph, s.endpoint, new Set()),
  }));
  const disqualified = new Set(
    context.decisions
      .filter(
        (d) =>
          d.status === 'blocked' &&
          /:(?:device|domain|breaker|voltage)$/.test(d.id) &&
          d.id.startsWith('circuit:'),
      )
      .map((d) => d.id.split(':').slice(1, -1).join(':')),
  );
  const candidates = new Set(
    [...edges.values()]
      .filter((e) => primaryCandidate(context, e) && !disqualified.has(e.id))
      .map((e) => e.id),
  );
  const possibleSources = reachableSources.map((r) => ({
    endpoint: r.source.endpoint,
    nodes: reachable(graph, r.source.endpoint, candidates).nodes,
  }));
  const wireCoverage = new Map<string, { status: PassportStatus; decision_id: string }[]>();
  for (const item of reachableSources) {
    const { source, traversed } = item;
    const wires = [...traversed].filter((id) => edges.get(id)?.kind === 'wire').sort();
    if (!wires.length) continue;
    const before = reachable(graph, source.endpoint, candidates);
    const frontier = [...candidates]
      .filter((id) => {
        const e = edges.get(id)!;
        return before.nodes.has(e.from) || before.nodes.has(e.to);
      })
      .sort();
    const exposed = new Set<string>();
    for (const id of frontier) {
      const e = edges.get(id)!;
      for (const end of [e.from, e.to]) {
        let cursor = end;
        for (let last = before.previous.get(cursor); last; last = before.previous.get(cursor)) {
          exposed.add(last.edge);
          cursor = last.end;
        }
      }
    }
    const feeds = reachableSources
      .filter((x) => x !== item && wires.some((w) => x.traversed.has(w)))
      .map((x) => x.source.endpoint);
    const rows = wires.map((id) => {
      const proven = new Set(
        frontier.filter((edgeId) => {
          const proof = fitted.get(edgeId),
            edge = edges.get(edgeId)!;
          if (
            !complete ||
            !proof ||
            proof.status !== 'satisfied' ||
            proof.sizing !== 'satisfied' ||
            !source.certain ||
            !proof.circuit.fault?.feed_endpoints?.includes(source.endpoint) ||
            possibleSources.some(
              (s) =>
                s.nodes.has(edge.from) &&
                !proof.circuit.fault!.feed_endpoints!.includes(s.endpoint),
            ) ||
            !proof.circuit.runs.some((r) => r.wire_edge_id === id)
          )
            return false;
          const route = request.requirements.supplies.find((s) => s.id === proof.circuit.supply_id);
          // A route fitted in one direction is no proof of the opposite fault
          // supply. Any alternate uncut route will still appear in the BFS.
          return (
            !!route &&
            before.nodes.has(edge.from) &&
            !before.nodes.has(edge.to) &&
            route.edge_ids.indexOf(id) > route.edge_ids.indexOf(edgeId)
          );
        }),
      );
      const integral = integralCheck(context, source, id, runs, physicalEndpoints, assembly);
      const coverage = !reachable(graph, source.endpoint, proven).traversed.has(id);
      const uncut = before.traversed.has(id);
      const conflicted = runs.get(id)?.conflict === true;
      const status: PassportStatus =
        conflicted || integral === 'blocked'
          ? 'blocked'
          : integral === 'satisfied' || coverage
            ? 'satisfied'
            : !uncut || exposed.has(id) || !complete || !source.certain || integral === 'unresolved'
              ? 'unresolved'
              : 'blocked';
      return {
        wire_edge_id: id,
        status,
        disposition: conflicted
          ? 'conflicting_fitted_conductor'
          : integral === 'satisfied'
            ? 'qualified_integral'
            : coverage
              ? 'qualified_external'
              : exposed.has(id)
                ? 'source_side_exposed'
                : uncut
                  ? 'uncovered_fault_path'
                  : 'unqualified_device_or_scope',
        candidate_protective_edges: frontier,
        qualified_protective_edges: [...proven],
        shared_fault_sources: feeds.filter((f) =>
          reachableSources.find((r) => r.source.endpoint === f)!.traversed.has(id),
        ),
        length_m: runs.get(id)?.run.outgoing.length_m ?? null,
        fitted_conductor_functions: [
          ...new Set(runs.get(id)?.run.terminations?.map((t) => t.conductor) ?? []),
        ],
        installed_return_link_ids: runs.get(id)?.run.return_link_ids ?? [],
      };
    });
    const decision_id = 'source-protection:' + source.endpoint;
    for (const row of rows) {
      const prior = wireCoverage.get(row.wire_edge_id) ?? [];
      wireCoverage.set(row.wire_edge_id, [...prior, { status: row.status, decision_id }]);
    }
    const status = statusOf(rows.map((r) => r.status));
    decide(
      'source-protection:' + source.endpoint,
      status,
      'source_derived_protection',
      'Each supplying connection needs independent fault-feed coverage. Pre-device exposure, alternate feeds and unknown placement remain separate.',
      {
        source_endpoint_id: source.endpoint,
        source_instance_id: source.instance ?? null,
        origin: source.origin,
        ...(source.origin === 'storage_assembled_output'
          ? {
              constituent_string_ids: context.topology
                .storage_assembly!.strings.filter(
                  ({ id }) => !assembly?.open_string_ids.includes(id),
                )
                .map((row) => row.id),
            }
          : {}),
        source_authority: source.certain ? 'established' : 'potential',
        domain_id: context.endpointDomain(source.endpoint).id,
        inventory: complete ? 'complete' : 'partial',
        source_side_exposed_edge_ids: [...exposed].sort(),
        other_possible_sources: feeds,
        branch_endpoints: [...item.nodes].filter((n) => (graph.get(n)?.length ?? 0) > 2).sort(),
        uncertain_continuity: [...item.nodes]
          .flatMap((n) => (graph.get(n) ?? []).filter((h) => h.uncertain).map((h) => h.edge.id))
          .filter((e, i, a) => a.indexOf(e) === i)
          .sort(),
        rejected_passive_protection_edges: [...traversed]
          .filter((id) => {
            const e = edges.get(id)!;
            return (
              e.kind === 'conductive' &&
              !candidates.has(id) &&
              ['fuse', 'fuse_holder', 'breaker'].includes(
                context.componentFor(e.instance_id).product_role ?? '',
              )
            );
          })
          .sort(),
        coverage: rows,
      },
      source.evidence,
      intent ? [intent.assumption_id] : [],
    );
  }
  return wireCoverage;
}
