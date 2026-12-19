import { correctedConductorAmpacity } from './conductor-ampacity.js';
import type { evaluateInstalledStorageAssembly } from './installed-storage-assembly.js';
import { storagePhysicalBinding } from './installed-power-topology.js';
import type { ComponentLibraryRecord } from './component-library.js';
import { circuitTerminationChecks, type evaluateInstalledCircuits } from './installed-circuit.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { AutomaticDcFaultEvaluation } from './installed-dc-fault.js';
import type { FittedRunEvidence } from './fitted-route-evidence.js';
import type { InstalledPowerEdge } from './installed-power-topology.js';
import { statusOf } from './nominal-domain-semantics.js';
import { faultEnclosureStatus } from './dc-fault-network.js';
import { validateInstalledReturn } from './installed-return-path.js';
import { projectWitness } from './circuit-demand-evidence.js';
import {
  parallelFaultWithstand,
  parallelPhysicalBinding,
  qualifiedSharedCurrent,
} from './installed-parallel-conductors.js';

export interface IntegralSourceProtection {
  readonly port_id: string;
  readonly source_ref_id: string;
  readonly domain: 'dc' | 'ac';
  readonly working_voltage_v: number;
  readonly maximum_fault_a: number;
  /** Lower prospective current boundary of the published clearing interval. */
  readonly minimum_fault_a?: number;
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
    readonly minimum_prospective_fault_a?: number;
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
      (p.minimum_fault_a !== undefined &&
        (!positive(p.minimum_fault_a) || p.minimum_fault_a > p.maximum_fault_a)) ||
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

function hopIndex(context: InstalledSystemContext, verifiedOpen?: Set<string>) {
  const adjacency = new Map<string, Hop[]>();
  for (const edge of context.edges.values()) {
    const arrays =
      context.topology.pv_arrays ?? (context.topology.pv_array ? [context.topology.pv_array] : []);
    // The PV array expands this particular aggregate route into independently
    // evaluated module, return and protection obligations. It owns no extra
    // physical feeder, so the generic wire walker must not count one.
    if (
      edge.kind === 'wire' &&
      arrays.some((pv) => edge.from === pv.source_domain_id && edge.to === pv.input_binding_id)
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
          ) {
            verifiedOpen?.add(edge.id);
            continue;
          }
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

function integralPublication(
  context: InstalledSystemContext,
  source: Source,
  assembly: ReturnType<typeof evaluateInstalledStorageAssembly>,
) {
  if (!source.instance) return;
  const record = context.componentFor(source.instance);
  const port = context.bindings.get(source.published_binding ?? source.endpoint);
  if (source.origin !== 'storage_assembled_output')
    return context.canUse(record, 'integral_source_protection')
      ? record.integral_source_protection?.find((row) => row.port_id === port?.port_id)
      : undefined;
  if (
    !assembly?.fault ||
    assembly.maximum_clearing_s === undefined ||
    assembly.protected_conductor_minimum_a === undefined
  )
    return;
  // The independent assembly proof owns string protection. E6C2 checks
  // the output of the complete assembly against its qualified aggregate study.
  const envelope = context.topology.automatic_dc_faults
    ? context.topology.storage_assembly?.combined_fault
    : assembly.fault;
  if (!envelope) return;
  return {
    domain: 'dc' as const,
    working_voltage_v: envelope.working_voltage_v.max,
    maximum_clearing_s: assembly.maximum_clearing_s,
    maximum_fault_a: envelope.prospective_a.max,
    minimum_fault_a: envelope.prospective_a.min,
    dc_time_constant_max_ms: envelope.dc_time_constant_ms,
    protected_conductor_minimum_a: assembly.protected_conductor_minimum_a,
  };
}

function sourceEnclosureStatus(
  publication: ReturnType<typeof integralPublication>,
  duty: NonNullable<ReturnType<AutomaticDcFaultEvaluation['sourceTerminal']['get']>>,
  clearingSeconds: number | undefined,
): PassportStatus {
  if (!publication || !duty.cases) return 'unresolved';
  const current = duty.cases;
  const upper = faultEnclosureStatus({ min: 0, max: publication.maximum_fault_a }, current, false);
  const full =
    publication.minimum_fault_a === undefined
      ? 'unresolved'
      : faultEnclosureStatus(
          { min: publication.minimum_fault_a, max: publication.maximum_fault_a },
          current,
          true,
        );
  return statusOf([
    upper,
    full,
    publication.domain !== 'dc' ||
    publication.working_voltage_v < duty.voltage.max ||
    (clearingSeconds !== undefined && clearingSeconds > duty.seconds)
      ? 'blocked'
      : 'satisfied',
    publication.dc_time_constant_max_ms === undefined
      ? 'unresolved'
      : publication.dc_time_constant_max_ms < duty.timeConstantMs
        ? 'blocked'
        : 'satisfied',
  ]);
}

function integralCheck(
  context: InstalledSystemContext,
  source: Source,
  id: string,
  runs: ReadonlyMap<string, FittedRunEvidence>,
  physicalEndpoints: ReadonlyMap<string, string>,
  assembly: ReturnType<typeof evaluateInstalledStorageAssembly>,
  derived?: NonNullable<SourceProtectionIntent['integral_uses']>[number],
  establishedDuty?: NonNullable<ReturnType<AutomaticDcFaultEvaluation['sourceTerminal']['get']>>,
  verifiedShortReturns?: ReadonlySet<string>,
): PassportStatus | undefined {
  const claims =
    context.topology.source_protection?.integral_uses?.filter(
      (x) => x.source_endpoint_id === source.endpoint && x.wire_edge_ids.includes(id),
    ) ?? [];
  if (claims.length > 1) return 'blocked';
  const claim = establishedDuty ? derived : (claims[0] ?? derived);
  if (!claim || !source.instance) return undefined;
  if (!source.certain || context.topology.source_protection?.inventory !== 'complete')
    return 'unresolved';
  const published = integralPublication(context, source, assembly);
  if (!published || !projectWitness(context, claim.assumption_id)) return 'unresolved';
  const conductor = runs.get(id);
  const parallel = conductor?.run.parallel_feeder;
  const physicalQualification = establishedDuty?.cases
    ? sourceEnclosureStatus(published, establishedDuty, published.maximum_clearing_s)
    : undefined;
  if (physicalQualification && physicalQualification !== 'satisfied') return physicalQualification;
  if (
    !physicalQualification &&
    (derived ||
      parallel?.sharing_basis === 'bounded_resistance_sharing' ||
      conductor?.run.fault_exposure?.scope === 'concurrent_feeds')
  ) {
    // Explicit upper-only studies can be supplemented by the exact fitted
    // lower bound. Their presence cannot bypass the applicable clearing floor.
    const minimum = claim.minimum_prospective_fault_a ?? derived?.minimum_prospective_fault_a;
    if (published.minimum_fault_a === undefined || minimum === undefined) return 'unresolved';
    if (minimum < published.minimum_fault_a || minimum > claim.prospective_fault_a)
      return 'blocked';
  }
  const wire = context.edges.get(id);
  const current = conductor?.run.outgoing;
  const returnId = conductor?.run.fault_return_wire_edge_id;
  const usesShortReturn = !!(establishedDuty && returnId);
  if (usesShortReturn && !verifiedShortReturns?.has(returnId!)) return 'unresolved';
  const pairedReturn = returnId ? runs.get(returnId) : conductor;
  if (returnId) {
    const returnWire = context.edges.get(returnId);
    // A shared fault return only applies across the exact single-pole
    // protective boundary of this branch, back to its upstream panel.
    const protector =
      wire?.kind === 'wire' &&
      returnWire?.kind === 'wire' &&
      [...context.edges.values()].find(
        (edge) =>
          edge.kind === 'conductive' && edge.from === wire.to && edge.to === returnWire.from,
      );
    if (
      !protector ||
      !context.topology.installed_circuits?.some(
        (c) =>
          c.protective_edge_id === protector.id && c.runs.some((r) => r.wire_edge_id === returnId),
      ) ||
      pairedReturn?.run.return_endpoints?.[0] !== physicalEndpoints.get(wire!.from) ||
      pairedReturn?.run.fault_return_wire_edge_id !== undefined
    )
      return 'unresolved';
  }
  const returning = pairedReturn?.run.return_leg;
  const faultLimit =
    claim.maximum_voltage_v >= (context.endpointDomain(source.endpoint).nominal_voltage_v ?? 0) &&
    claim.maximum_voltage_v <= published.working_voltage_v &&
    (physicalQualification === 'satisfied' ||
      claim.prospective_fault_a <= published.maximum_fault_a) &&
    published.maximum_clearing_s <= claim.allowable_clearing_s;
  if (!faultLimit || conductor?.conflict || pairedReturn?.conflict) return 'blocked';
  if (
    published.domain === 'dc' &&
    (claim.dc_time_constant_ms === undefined ||
      claim.dc_time_constant_ms > published.dc_time_constant_max_ms!)
  )
    return claim.dc_time_constant_ms === undefined ? 'unresolved' : 'blocked';
  if (
    !current?.thermal ||
    !projectWitness(context, current.thermal.assumption_id) ||
    (!usesShortReturn &&
      (!returning?.thermal ||
        !pairedReturn?.run.return_link_ids?.length ||
        !projectWitness(context, returning.thermal.assumption_id)))
  )
    return 'unresolved';
  const run = conductor!.run;
  // The short return uses the separately qualified negative lug and rail
  // spoke. The downstream cable's duty belongs to its own fault sites.
  if (!usesShortReturn) {
    if (!pairedReturn) return 'unresolved';
    const returnRun = pairedReturn.run;
    const used = new Set(
      [...runs.values()]
        .filter((r) => r.run.wire_edge_id !== returnRun.wire_edge_id)
        .flatMap((r) => r.run.return_link_ids ?? []),
    );
    const returnProof = validateInstalledReturn(
      context,
      returnRun.return_endpoints,
      returnRun.return_link_ids,
      returnRun.wire_edge_id,
      published.domain === 'dc' ? 'dc_negative' : 'ac_neutral',
      published.protected_conductor_minimum_a,
      claim.prospective_fault_a ** 2 * published.maximum_clearing_s,
      published.maximum_clearing_s,
      used,
    );
    if (returnProof.status !== 'satisfied') return returnProof.status;
  }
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
  const legs = usesShortReturn ? [current] : [current, returning!];
  if (legs.some((leg) => leg.insulation_voltage_v === undefined)) return 'unresolved';
  const ampacities = legs.map((leg) =>
    correctedConductorAmpacity(leg, (id) => projectWitness(context, id)),
  );
  if (ampacities.some((limit) => limit === undefined)) return 'unresolved';
  const primaryStatus = legs.every(
    (leg, index) =>
      ampacities[index]! >= published.protected_conductor_minimum_a &&
      leg.insulation_voltage_v! >= claim.maximum_voltage_v &&
      leg.thermal!.maximum_clearing_s >= published.maximum_clearing_s &&
      leg.thermal!.withstand_a2s >= claim.prospective_fault_a ** 2 * published.maximum_clearing_s,
  )
    ? 'satisfied'
    : 'blocked';
  if (primaryStatus !== 'satisfied') return primaryStatus;
  if (
    run.parallel_feeder?.sharing_basis === 'bounded_resistance_sharing' ||
    (run.fault_exposure && !run.parallel_feeder)
  ) {
    const geometry = fullDutyParallelFit(
      context,
      run,
      runs,
      physicalEndpoints,
      claim.maximum_voltage_v,
      published.protected_conductor_minimum_a,
      0,
      0,
      true,
    );
    const poles = parallelFaultWithstand(
      context,
      run,
      physicalEndpoints,
      {
        voltage: claim.maximum_voltage_v,
        energy: claim.prospective_fault_a ** 2 * published.maximum_clearing_s,
        seconds: published.maximum_clearing_s,
        timeConstantMs: claim.dc_time_constant_ms!,
      },
      [],
    );
    return statusOf([
      geometry,
      ...poles.flatMap(({ legs, terminations }) =>
        [...legs, ...terminations].map(({ status }) => status),
      ),
    ]);
  }
  return fullDutyParallelFit(
    context,
    run,
    runs,
    physicalEndpoints,
    claim.maximum_voltage_v,
    published.protected_conductor_minimum_a,
    claim.prospective_fault_a ** 2 * published.maximum_clearing_s,
    published.maximum_clearing_s,
  );
}

// Installed electrical predicates also load in the browser. These are
// schema-validated physical values. Normalize key order for equality without
// importing the Node-only Passport hash.
const physicalValue = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

function fullDutyParallelFit(
  context: InstalledSystemContext,
  run: FittedRunEvidence['run'],
  allRuns: ReadonlyMap<string, FittedRunEvidence>,
  physicalEndpoints: ReadonlyMap<string, string>,
  voltage: number,
  protectedCurrent: number,
  faultEnergy: number,
  clearingSeconds: number,
  geometryOnly = false,
): PassportStatus {
  const parallel = run.parallel_feeder;
  if (!parallel) return 'satisfied';
  if (!projectWitness(context, parallel.assumption_id)) return 'unresolved';
  if (run.fault_return_wire_edge_id || !run.return_leg) return 'blocked';
  if (
    new Set(parallel.additional_legs.map(({ conductor }) => conductor)).size !==
    parallel.additional_legs.length
  )
    return 'blocked';
  const physicalId = (endpoint: string) =>
    geometryOnly
      ? parallelPhysicalBinding(context, physicalEndpoints, endpoint)
      : storagePhysicalBinding(context, physicalEndpoints.get(endpoint) ?? endpoint);
  const sharingGroup = context.topology.shared_dc_cables?.find(({ wire_edge_ids }) =>
    wire_edge_ids.includes(run.wire_edge_id),
  );
  if (geometryOnly) {
    for (const term of [...(run.terminations ?? []), ...(run.return_terminations ?? [])]) {
      const binding = physicalId(term.endpoint_id);
      if (!binding || !term.point_id) continue;
      if (
        [...allRuns.values()].some(
          ({ run: other }) =>
            other.wire_edge_id !== run.wire_edge_id &&
            !sharingGroup?.wire_edge_ids.includes(other.wire_edge_id) &&
            [
              ...(other.terminations ?? []),
              ...(other.return_terminations ?? []),
              ...(other.parallel_feeder?.additional_legs ?? []).flatMap(
                ({ terminations }) => terminations,
              ),
            ].some(
              (used) =>
                used.point_id === term.point_id &&
                physicalId(used.endpoint_id)?.instance_id === binding.instance_id,
            ),
        )
      )
        return 'blocked';
    }
  }
  const legEnds = (terms: FittedRunEvidence['run']['terminations']) =>
    (terms ?? [])
      .map((term) =>
        JSON.stringify([
          physicalId(term.endpoint_id)?.id ?? null,
          term.point_id ?? null,
          term.conductor,
        ]),
      )
      .sort();
  const seen = new Set(parallel.additional_legs.map(({ id }) => id));
  if (seen.size !== parallel.additional_legs.length) return 'blocked';
  return statusOf(
    parallel.additional_legs.flatMap((extra) => {
      const isPositive = extra.conductor === 'positive';
      const original = isPositive ? run.outgoing : run.return_leg!;
      const reference = (isPositive ? run.terminations : run.return_terminations) ?? [];
      // The supported alternative uses the same qualified stock and routing in
      // each direction. Every leg keeps its full-current and individual fault duty.
      if (physicalValue(extra.leg) !== physicalValue(original) || extra.terminations.length !== 2)
        return ['blocked' as const];
      const endpoints = extra.terminations.map(({ endpoint_id }) => physicalId(endpoint_id)?.id);
      if (endpoints.includes(undefined)) return ['unresolved' as const];
      if (
        new Set(endpoints).size !== endpoints.length ||
        !endpoints.every((id) =>
          reference.some(({ endpoint_id }) => physicalId(endpoint_id)?.id === id),
        )
      )
        return ['blocked' as const];
      if (
        [...allRuns.values()].some(
          ({ run: other }) =>
            other.wire_edge_id !== run.wire_edge_id &&
            other.parallel_feeder?.additional_legs.some(
              (leg) =>
                leg.id === extra.id &&
                (!sharingGroup?.wire_edge_ids.includes(other.wire_edge_id) ||
                  leg.conductor !== extra.conductor ||
                  physicalValue(leg.leg) !== physicalValue(extra.leg) ||
                  physicalValue(legEnds(leg.terminations)) !==
                    physicalValue(legEnds(extra.terminations))),
            ),
        )
      )
        return ['blocked' as const];
      if (!original.thermal) return ['unresolved' as const];
      return extra.terminations.flatMap((term) => {
        const binding = physicalId(term.endpoint_id);
        const baseline = reference.find((r) => physicalId(r.endpoint_id)?.id === binding?.id);
        if (!binding || !baseline?.point_id || !term.point_id) return ['unresolved' as const];
        if (term.conductor !== extra.conductor || term.point_id === baseline.point_id)
          return ['blocked' as const];
        const duplicate = [...allRuns.values()].some(({ run: other }) =>
          [
            ...(other.terminations ?? []),
            ...(other.return_terminations ?? []),
            ...(other.parallel_feeder?.additional_legs ?? [])
              .filter(({ id }) => id !== extra.id)
              .flatMap(({ terminations }) => [...terminations]),
          ].some(
            (t) =>
              t.point_id === term.point_id &&
              physicalId(t.endpoint_id)?.instance_id === binding.instance_id,
          ),
        );
        if (duplicate) return ['blocked' as const];
        const record = context.componentFor(binding.instance_id);
        const point = record.connection_points?.find(({ id }) => id === term.point_id);
        const group = record.physical_connection_model?.groups.find(
          ({ port_id }) => port_id === binding.port_id,
        );
        if (
          !point ||
          (!context.currentTerminalRatings &&
            (!point.termination_rating ||
              point.termination_rating.additional_conditions?.length)) ||
          !group ||
          !context.canUse(record, 'connection_points.' + point.id) ||
          !context.canUse(record, 'physical_connection_model') ||
          !context.canUse(record, 'conductive_relationships')
        )
          return ['unresolved' as const];
        const assigned = record.physical_connection_model?.terminals.some(
          ({ point_id, conductor }) => point_id === point.id && conductor === extra.conductor,
        );
        if (
          !assigned ||
          !group.terminal_ids.includes(point.id) ||
          !group.terminal_ids.includes(baseline.point_id)
        )
          return ['blocked' as const];
        if (geometryOnly) return ['satisfied' as const];
        const transfer = record.conductive_relationships?.find(({ participants }) =>
          [point.id, baseline.point_id].every((id) =>
            participants.some((member) => member.kind === 'connection_point' && member.id === id),
          ),
        );
        const railCurrent = transfer?.constraints?.find(
          ({ kind, quantity, unit, domain, conditions }) =>
            kind === 'continuous_rating' &&
            quantity === 'current' &&
            unit === 'A' &&
            domain === 'dc' &&
            !conditions?.length,
        )?.value;
        const railVoltage = transfer?.constraints?.find(
          ({ kind, quantity, unit, domain, conditions }) =>
            kind === 'absolute_maximum' &&
            quantity === 'voltage' &&
            unit === 'V' &&
            domain === 'dc' &&
            !conditions?.length,
        )?.value;
        const ambient = original.thermal!.ambient_c;
        const rating = context.currentTerminalRatings
          ? context.qualifyTerminal(
              record,
              `connection_points.${point.id}.termination_rating`,
              point.termination_rating,
              projectWitness(context, original.thermal!.assumption_id) ? ambient : undefined,
            )?.rating
          : point.termination_rating;
        const ampacity = correctedConductorAmpacity(original, (id) => projectWitness(context, id));
        if (ampacity === undefined) return ['unresolved' as const];
        const maximumNormal = Math.max(protectedCurrent, ampacity);
        return [
          typeof railCurrent === 'number' && typeof railVoltage === 'number'
            ? railCurrent >= maximumNormal && railVoltage >= voltage
              ? ('satisfied' as const)
              : ('blocked' as const)
            : ('unresolved' as const),
          ...(original.thermal!.maximum_clearing_s < clearingSeconds ? ['blocked' as const] : []),
          ...Object.values(
            circuitTerminationChecks(
              extra.leg,
              term,
              rating,
              voltage,
              'dc',
              ambient,
              faultEnergy,
              maximumNormal,
              context.currentTerminalRatings,
            ),
          ),
        ];
      });
    }),
  );
}

export function installedFaultConnectivity(
  context: InstalledSystemContext,
  assembly?: ReturnType<typeof evaluateInstalledStorageAssembly>,
) {
  const verifiedOpen = new Set<string>();
  return {
    graph: hopIndex(context, verifiedOpen),
    sources: discoverSources(context, assembly),
    verifiedOpen,
  };
}

/** The same feeder may protect conductors up to the next branch contact.
 * The v4 fault proof owns the exact physical exposure of each section. The
 * local short return of a positive line lead is a separate verified tap. */
function feederApproachFit(
  context: InstalledSystemContext,
  automatic: AutomaticDcFaultEvaluation,
  proof: NonNullable<ReturnType<ReturnType<typeof evaluateInstalledCircuits>['get']>>,
  wireId: string,
  runs: ReadonlyMap<string, FittedRunEvidence>,
  physicalEndpoints: ReadonlyMap<string, string>,
) {
  const { run, conflict } = runs.get(wireId) ?? {};
  const wire = context.edges.get(wireId);
  const application = proof.protection_application?.application;
  const workingVoltage = proof.circuit.fault && proof.circuit.working_voltage_v.max;
  const nominal = application?.nominal_a ?? application?.continuous_a;
  const dropScope = proof.circuit.sizing?.feeder?.distribution_endpoint_id;
  if (
    !dropScope ||
    !run ||
    conflict ||
    wire?.kind !== 'wire' ||
    run.parallel_feeder ||
    workingVoltage === undefined ||
    nominal === undefined ||
    context.decisions.find(({ id }) => id === 'automatic-dc-faults')?.status !== 'satisfied'
  )
    return false;
  const byCut = context.topology.installed_circuits ?? [];
  const inScope = context.request.requirements.supplies.some(({ edge_ids }) => {
    const feeder = edge_ids.indexOf(proof.circuit.protective_edge_id);
    const at = edge_ids.indexOf(wireId);
    if (feeder < 0 || at <= feeder) return false;
    const approach = edge_ids.slice(feeder + 1, at + 1).map((id) => context.edges.get(id));
    const next = edge_ids.slice(at + 1).find((id) => context.edges.get(id)?.kind !== 'wire');
    return (
      approach.every(
        (edge, index) =>
          edge?.kind === 'wire' && (index === 0 || edge.from === approach[index - 1]?.to),
      ) &&
      approach[0]?.to === dropScope &&
      byCut.some((branch) => branch.protective_edge_id === next && !branch.sizing?.feeder)
    );
  });
  if (!inScope) return false;
  // Require actual fault exposure for the wire rather than borrowing the
  // overall receipt from a graph whose fault sites do not include this run.
  if (
    !automatic.coordination_locations.some(
      (site) =>
        site.status === 'satisfied' &&
        site.sources.some(({ path }) => path.some(({ id }) => id === wireId)),
    )
  )
    return false;

  const legFits = (
    leg: typeof run.outgoing,
    terminations: typeof run.terminations,
    endIds: readonly string[],
    conductor: 'positive' | 'negative',
  ) => {
    const ampacity = correctedConductorAmpacity(
      leg,
      (id) => projectWitness(context, id),
      proof.circuit.ambient_c,
    );
    if (
      ampacity === undefined ||
      ampacity < nominal ||
      (proof.circuit.protection_design?.conductor_ampacity_above_nominal && ampacity === nominal) ||
      (leg.insulation_voltage_v ?? 0) < workingVoltage ||
      endIds.length !== 2 ||
      terminations?.length !== 2
    )
      return false;
    return endIds.every((id) => {
      const binding = context.bindings.get(physicalEndpoints.get(id) ?? id);
      const attachment = terminations.find(
        ({ endpoint_id, conductor: pole }) => endpoint_id === id && pole === conductor,
      );
      if (!binding || !attachment?.point_id) return false;
      const model = context.componentFor(binding.instance_id);
      const point = model.connection_points?.find(({ id }) => id === attachment.point_id);
      const rating =
        context.currentTerminalRatings && point
          ? context.qualifyTerminal(
              model,
              `connection_points.${point.id}.termination_rating`,
              point.termination_rating,
              proof.circuit.ambient_c,
            )?.rating
          : point?.termination_rating;
      const physical = model.physical_connection_model;
      return !!(
        point &&
        rating &&
        rating.source_ref_ids.every((id) => model.source_refs?.some((ref) => ref.id === id)) &&
        !rating.additional_conditions?.length &&
        context.canUse(model, 'connection_points.' + point.id) &&
        context.canUse(model, 'physical_connection_model') &&
        physical?.groups.some(
          ({ port_id, terminal_ids }) =>
            port_id === binding.port_id && terminal_ids.includes(point.id),
        ) &&
        physical?.terminals.some(
          ({ point_id, conductor: pole }) => point_id === point.id && pole === conductor,
        ) &&
        Object.entries(
          circuitTerminationChecks(
            leg,
            attachment,
            rating,
            workingVoltage,
            'dc',
            proof.circuit.ambient_c,
            undefined,
            nominal,
            context.currentTerminalRatings,
          ),
        ).every(([key, status]) => key === 'fault_withstand' || status === 'satisfied')
      );
    });
  };
  if (!legFits(run.outgoing, run.terminations, [wire.from, wire.to], 'positive')) return false;
  if (run.fault_return_wire_edge_id) {
    const branch = byCut.find((row) =>
      row.runs.some(({ wire_edge_id }) => wire_edge_id === run.fault_return_wire_edge_id),
    );
    const branchEdge = context.edges.get(branch?.protective_edge_id ?? '');
    return (
      branchEdge?.kind === 'conductive' &&
      branchEdge.from === wire.to &&
      automatic.verifiedShortReturns.has(run.fault_return_wire_edge_id)
    );
  }
  return !!(
    run.return_leg &&
    run.return_endpoints &&
    legFits(run.return_leg, run.return_terminations, run.return_endpoints, 'negative')
  );
}

export function evaluateSourceProtectionCoverage(
  context: InstalledSystemContext,
  fitted: ReturnType<typeof evaluateInstalledCircuits>,
  runs: ReadonlyMap<string, FittedRunEvidence>,
  assembly?: ReturnType<typeof evaluateInstalledStorageAssembly>,
  automatic?: AutomaticDcFaultEvaluation,
  connectivity?: ReturnType<typeof installedFaultConnectivity>,
) {
  const { topology, edges, request, decide } = context;
  const intent = topology.source_protection;
  if (intent && !projectWitness(context, intent.assumption_id))
    throw new TypeError('Source inventory requires an exact project witness');
  const complete = intent?.inventory === 'complete';
  const { graph, sources } = connectivity ?? installedFaultConnectivity(context, assembly);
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
  const nested =
    topology.fitted_route_realization?.version === 'fitted-route-refinement.v2' &&
    topology.automatic_dc_faults?.basis.version === 'automatic-dc-fault-basis.v4' &&
    automatic;
  const qualifiedLineLeads = new Map<string, boolean>();
  const sideOf = new Map<string, ReturnType<typeof reachable>>();
  const beforeContact = (endpoint: string, contact: string) => {
    const key = JSON.stringify([endpoint, contact]);
    const cached = sideOf.get(key);
    if (cached) return cached;
    const result = reachable(graph, endpoint, new Set([contact]));
    sideOf.set(key, result);
    return result;
  };
  for (const item of reachableSources) {
    const { source, traversed } = item;
    const wires = [...traversed].filter((id) => edges.get(id)?.kind === 'wire').sort();
    if (!wires.length && !automatic?.sourceTerminal.has(source.endpoint)) continue;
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
      const contacts = nested
        ? [...candidates].filter((edgeId) => traversed.has(edgeId)).sort()
        : frontier;
      const proven = new Set(
        contacts.filter((edgeId) => {
          const proof = fitted.get(edgeId),
            edge = edges.get(edgeId)!;
          const nearSide = nested ? beforeContact(source.endpoint, edgeId) : before;
          const unexplainedFeed = nested
            ? reachableSources.some(
                ({ source: other }) =>
                  beforeContact(other.endpoint, edgeId).nodes.has(edge.from) &&
                  !proof?.circuit.fault?.feed_endpoints?.includes(other.endpoint),
              )
            : possibleSources.some(
                (s) =>
                  s.nodes.has(edge.from) &&
                  !proof?.circuit.fault?.feed_endpoints?.includes(s.endpoint),
              );
          if (
            !complete ||
            !proof ||
            proof.status !== 'satisfied' ||
            proof.sizing !== 'satisfied' ||
            !source.certain ||
            !proof.circuit.fault?.feed_endpoints?.includes(source.endpoint) ||
            unexplainedFeed
          )
            return false;
          const route = request.requirements.supplies.find((s) => s.id === proof.circuit.supply_id);
          const owned = proof.circuit.runs.some((r) => r.wire_edge_id === id);
          if (!owned) {
            if (!nested || !proof.circuit.sizing?.feeder) return false;
            const key = JSON.stringify([edgeId, id]);
            if (!qualifiedLineLeads.has(key))
              qualifiedLineLeads.set(
                key,
                feederApproachFit(context, nested, proof, id, runs, physicalEndpoints),
              );
            if (!qualifiedLineLeads.get(key)) return false;
          }
          // A route fitted in one direction is no proof of the opposite fault
          // supply. Any alternate uncut route will still appear in the BFS.
          return (
            nearSide.nodes.has(edge.from) &&
            !nearSide.nodes.has(edge.to) &&
            (owned
              ? !!route && route.edge_ids.indexOf(id) > route.edge_ids.indexOf(edgeId)
              : request.requirements.supplies.some(
                  (path) =>
                    path.edge_ids.includes(edgeId) &&
                    path.edge_ids.indexOf(id) > path.edge_ids.indexOf(edgeId),
                ))
          );
        }),
      );
      const integral = integralCheck(
        context,
        source,
        id,
        runs,
        physicalEndpoints,
        assembly,
        automatic?.claims.get(source.endpoint)?.get(id),
        automatic?.sourceDuties.get(source.endpoint)?.get(id),
        automatic?.verifiedShortReturns,
      );
      // Per-leg protection is established only for the independently
      // evaluated integral-source application in this feeder contract.
      const parallel = runs.get(id)?.run.parallel_feeder !== undefined;
      const coverage = !parallel && !reachable(graph, source.endpoint, proven).traversed.has(id);
      const uncut = before.traversed.has(id);
      const conflicted = runs.get(id)?.conflict === true;
      const status: PassportStatus =
        conflicted || integral === 'blocked'
          ? 'blocked'
          : integral === 'satisfied' || coverage
            ? 'satisfied'
            : parallel ||
                !uncut ||
                exposed.has(id) ||
                !complete ||
                !source.certain ||
                integral === 'unresolved'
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
        candidate_protective_edges: contacts,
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
    const sourceFault = automatic?.sourceTerminal.get(source.endpoint);
    if (sourceFault) {
      const publication = integralPublication(context, source, assembly);
      const status: PassportStatus = sourceFault.cases
        ? sourceEnclosureStatus(publication, sourceFault, publication?.maximum_clearing_s)
        : !publication || publication.minimum_fault_a === undefined || sourceFault.current.min <= 0
          ? 'unresolved'
          : publication.domain !== 'dc' ||
              publication.minimum_fault_a > sourceFault.current.min ||
              publication.maximum_fault_a < sourceFault.current.max ||
              publication.working_voltage_v < sourceFault.voltage.max ||
              (publication.dc_time_constant_max_ms ?? 0) < sourceFault.timeConstantMs ||
              publication.maximum_clearing_s > sourceFault.seconds
            ? 'blocked'
            : 'satisfied';
      decide(
        'automatic-source-terminal:' + source.endpoint,
        status,
        'automatic_source_terminal_clearing',
        'A fault at the supplying terminal precedes external protection. The applicable integral publication owns interruption and clearing.',
        { sourceFault, publication: publication ?? null },
        source.evidence,
        topology.automatic_dc_faults
          ? [topology.automatic_dc_faults.basis.assumption_id].filter((basis) =>
              projectWitness(context, basis),
            )
          : [],
      );
    }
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
  for (const [id, { run, conflict }] of runs) {
    const parallel = run.parallel_feeder;
    if (!parallel && !run.fault_exposure) continue;
    const geometry = fullDutyParallelFit(context, run, runs, physicalEndpoints, 0, 0, 0, 0, true);
    const record = (decision_id: string, status: PassportStatus) => {
      const previous = wireCoverage.get(id) ?? [];
      wireCoverage.set(id, [...previous, { decision_id, status }]);
    };
    if (parallel?.sharing_basis === 'bounded_resistance_sharing') {
      const evidence: string[] = [];
      const proof = qualifiedSharedCurrent(context, run, physicalEndpoints, evidence);
      const status = statusOf([proof.status, conflict ? 'blocked' : geometry]);
      const decision_id = 'parallel-normal-and-leg-loss:' + id;
      decide(
        decision_id,
        status,
        'parallel_normal_and_leg_loss',
        'Fitted resistance bounds establish normal duty. A separately established latched response bounds full duty on a surviving leg.',
        { ...proof, wire_edge_id: id },
        [...new Set(evidence)],
        [
          parallel.assumption_id,
          parallel.shared_current?.resistance_assumption_id,
          parallel.shared_current?.loss_of_leg_assumption_id,
        ].filter((basis): basis is string => basis !== undefined && projectWitness(context, basis)),
      );
      record(decision_id, status);
    }
    if (!run.fault_exposure && parallel?.sharing_basis !== 'bounded_resistance_sharing') continue;
    const feeds = reachableSources
      .filter(({ traversed }) => traversed.has(id))
      .map(({ source }) => source);
    // Opening, low output and zero generation do not establish isolation. The
    // graph already applies independently proved isolation and direction.
    const premise = run.fault_exposure?.simultaneous;
    if (automatic && !premise) continue; // The complete automatic receipt owns combined withstand.
    if (complete && feeds.length === 1 && feeds[0]!.certain && !premise) continue;
    const listed = new Map(
      premise?.source_contributions.map((row) => [row.source_endpoint_id, row]),
    );
    const matches =
      listed.size === premise?.source_contributions.length &&
      listed.size === feeds.length &&
      feeds.every(({ endpoint }) => listed.has(endpoint));
    const voltage = premise?.working_voltage_v.max;
    const timeConstant = premise?.dc_time_constant_ms;
    const seconds = premise?.maximum_clearing_s;
    const energy = premise && premise.prospective_a.max ** 2 * premise.maximum_clearing_s;
    const publications = feeds.map((source) => {
      const published = integralPublication(context, source, assembly);
      const claim = intent?.integral_uses?.find(
        (row) => row.source_endpoint_id === source.endpoint && row.wire_edge_ids.includes(id),
      );
      const contribution = listed.get(source.endpoint)?.prospective_a;
      return {
        source_endpoint_id: source.endpoint,
        source_instance_id: source.instance ?? null,
        concurrent_contribution_a: contribution ?? null,
        individual_maximum_fault_a: claim?.prospective_fault_a ?? null,
        source_protection_current_a: published
          ? {
              min: published.minimum_fault_a ?? null,
              max: published.maximum_fault_a,
            }
          : null,
        maximum_clearing_s: published?.maximum_clearing_s ?? null,
        status:
          !published ||
          published.minimum_fault_a === undefined ||
          !claim ||
          !source.certain ||
          !premise ||
          !contribution
            ? ('unresolved' as const)
            : published.domain !== 'dc' ||
                published.working_voltage_v < voltage! ||
                (published.dc_time_constant_max_ms ?? 0) < timeConstant! ||
                published.maximum_clearing_s > seconds! ||
                contribution.min > contribution.max ||
                contribution.min < published.minimum_fault_a ||
                contribution.max > published.maximum_fault_a ||
                contribution.max > claim.prospective_fault_a ||
                contribution.max > premise.prospective_a.max
              ? ('blocked' as const)
              : ('satisfied' as const),
      };
    });
    const wire = edges.get(id);
    const nominal = wire && context.endpointDomain(wire.from).nominal_voltage_v;
    const premiseStatus =
      !premise ||
      !complete ||
      !matches ||
      !projectWitness(context, premise.assumption_id) ||
      nominal == null
        ? ('unresolved' as const)
        : premise.working_voltage_v.min > nominal ||
            premise.working_voltage_v.max < nominal ||
            premise.prospective_a.min > premise.prospective_a.max
          ? ('blocked' as const)
          : ('satisfied' as const);
    const combinedEvidence: string[] = [];
    const withstand =
      premiseStatus === 'satisfied'
        ? parallelFaultWithstand(
            context,
            run,
            physicalEndpoints,
            {
              voltage: voltage!,
              seconds: seconds!,
              energy: energy!,
              timeConstantMs: timeConstant!,
            },
            combinedEvidence,
          )
        : [];
    const status = statusOf([
      premiseStatus,
      conflict ? 'blocked' : geometry,
      // A rejected or mismatched project premise cannot establish adverse
      // exposure. Independent source decisions remain unchanged.
      ...(premiseStatus === 'satisfied' ? publications.map((row) => row.status) : []),
      ...withstand.flatMap(({ legs, terminations }) =>
        [...legs, ...terminations].map((row) => row.status),
      ),
    ]);
    const decision_id = 'dc-simultaneous-fault:' + id;
    decide(
      decision_id,
      status,
      'dc_simultaneous_fault',
      'A separate joint fault bound covers current and clearing energy on any affected conductor, terminal and conductive relationship.',
      {
        wire_edge_id: id,
        discovered_sources: publications,
        premise: premise ?? null,
        worst_case_a2s: energy ?? null,
        withstand,
      },
      [...new Set(combinedEvidence)],
      premise && projectWitness(context, premise.assumption_id) ? [premise.assumption_id] : [],
    );
    record(decision_id, status);
  }
  return wireCoverage;
}
