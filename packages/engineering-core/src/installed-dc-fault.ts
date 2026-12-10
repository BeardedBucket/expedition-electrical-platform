import { projectWitness } from './circuit-demand-evidence.js';
import { usesPhysicalDcFaultGeometry } from './dc-fault-contracts.js';
import type { ComponentLibraryRange as Range } from './component-library.js';
import type { AutomaticDcFaultBasis } from './dc-fault-contracts.js';
import {
  addFaultBands,
  conflictingCurrentDuty,
  faultBand,
  solveDcFaultNetwork,
  type FaultNetworkSource,
} from './dc-fault-network.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { fittedFaultGeometry, type QualifiedFaultSection } from './fitted-fault-geometry.js';
import type { FittedRunEvidence } from './fitted-route-evidence.js';
import type { InstalledCircuitWitness } from './installed-circuit.js';
import { passportDigest } from './portable-json.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { evaluateInstalledStorageAssembly } from './installed-storage-assembly.js';
import { statusOf } from './nominal-domain-semantics.js';
import type {
  installedFaultConnectivity,
  SourceProtectionIntent,
} from './source-protection-coverage.js';
import { parallelFaultWithstand } from './installed-parallel-conductors.js';
import { physicalFaultSites, physicalSectionParts } from './physical-dc-fault-sites.js';

type Connectivity = ReturnType<typeof installedFaultConnectivity>;
type Source = Connectivity['sources'][number];
type StudyScope = NonNullable<InstalledSystemContext['topology']['automatic_dc_faults']>;
type Geometry = ReturnType<typeof fittedFaultGeometry>;
type Exposure = {
  readonly current: Range;
  readonly voltage: Range;
  readonly seconds: number;
  readonly timeConstantMs: number;
  readonly feeds: readonly string[];
  readonly cases?: readonly Range[];
};
type SourceUse = NonNullable<SourceProtectionIntent['integral_uses']>[number];
type SourceModel = FaultNetworkSource & {
  readonly assumption_id?: string;
  readonly available_s?: number;
  readonly members?: readonly (FaultNetworkSource & { readonly terminal_prospective_a: Range })[];
  readonly string_wires?: readonly ReturnType<Geometry['leg']>[];
};
const ordered = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const zero = { min: 0, max: 0 };
const union = (bands: readonly Range[]): Range => ({
  min: Math.min(...bands.map((row) => row.min)),
  max: Math.max(...bands.map((row) => row.max)),
});
const contains = (outer: Range, inner: Range) => outer.min <= inner.min && outer.max >= inner.max;
const exactSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length &&
  [...a].sort(ordered).every((value, index) => value === [...b].sort(ordered)[index]);

function sourcePremise(
  context: InstalledSystemContext,
  basis: AutomaticDcFaultBasis,
  id: string,
  node: string,
  instance: string,
  port: string,
  nominal: number | undefined,
) {
  const record = context.componentFor(instance);
  const matches = basis.sources.filter(
    (row) =>
      row.component_id === record.id &&
      row.port_id === port &&
      (row.endpoint_id === undefined || row.endpoint_id === id),
  );
  const measured = matches.length === 1 ? matches[0] : undefined;
  if (
    !measured ||
    !projectWitness(context, measured.assumption_id) ||
    !nominal ||
    !faultBand(measured.voltage_v, Number.MIN_VALUE) ||
    measured.available_s < basis.required_maximum_clearing_s
  )
    return;
  if (nominal < measured.voltage_v.min || nominal > measured.voltage_v.max) return;
  if (record.battery) {
    const scope = basis.battery_state;
    const applied = measured.battery_state;
    const mission = context.topology.dc_dispatch?.mission_basis;
    if (
      measured.response.kind !== 'resistive_voltage_source' ||
      !scope ||
      !applied ||
      !faultBand(scope.soc, 0) ||
      !faultBand(applied.soc, 0) ||
      !faultBand(scope.cell_temperature_c, -273.15) ||
      !faultBand(applied.cell_temperature_c, -273.15) ||
      scope.soc.max > 1 ||
      applied.soc.max > 1 ||
      !contains(applied.soc, scope.soc) ||
      !contains(applied.cell_temperature_c, scope.cell_temperature_c) ||
      (mission &&
        (!contains(scope.soc, { min: mission.minimum_soc, max: mission.maximum_soc }) ||
          (mission.cell_temperature_c !== undefined &&
            !contains(scope.cell_temperature_c, {
              min: mission.cell_temperature_c,
              max: mission.cell_temperature_c,
            }))))
    )
      return;
  }
  const response = measured.response;
  if (
    response.kind === 'resistive_voltage_source' &&
    !faultBand(response.internal_resistance_ohm, Number.MIN_VALUE)
  )
    return;
  if (
    response.kind === 'current_limited_output' &&
    (!faultBand(response.prospective_a, 0) || !faultBand(response.compliance_voltage_v, 0))
  )
    return;
  return {
    ...response,
    id,
    node,
    voltage_v: measured.voltage_v,
    assumption_id: measured.assumption_id,
    available_s: measured.available_s,
  };
}

function sourceModels(
  context: InstalledSystemContext,
  source: Source,
  basis: AutomaticDcFaultBasis,
  geometry: Geometry,
  assemblyProof: ReturnType<typeof evaluateInstalledStorageAssembly>,
): readonly (SourceModel | undefined)[] | undefined {
  if (!source.certain || !source.instance) return;
  const { topology, bindings } = context;
  const assembly = topology.storage_assembly;
  if (source.origin === 'storage_assembled_output' && assembly) {
    if (assemblyProof?.status !== 'satisfied' || !assembly.member_fault || !assembly.string_fault)
      return;
    const connected = assembly.strings.filter(
      ({ id }) => !assemblyProof.open_string_ids.includes(id),
    );
    if (!connected.length) return;
    return connected.map((string) => {
      const members = string.members.map(({ instance_id, port_id }) => {
        const record = context.componentFor(instance_id);
        const rating = record.electrical?.nominal_voltage_v;
        const portRating = record.ports?.find(({ id }) => id === port_id)?.voltage_v;
        const nominal =
          typeof rating === 'number'
            ? rating
            : rating?.length === 1
              ? rating[0]
              : typeof portRating === 'number'
                ? portRating
                : undefined;
        return sourcePremise(
          context,
          basis,
          instance_id,
          source.endpoint,
          instance_id,
          port_id,
          nominal,
        );
      });
      if (members.some((row) => row?.kind !== 'resistive_voltage_source')) return;
      const wires = string.wires.map((row) => geometry.leg(row.id, row.leg, [row.from, row.to]));
      const protectedBy = string.protector;
      const contact =
        protectedBy &&
        geometry.passive(
          context.componentFor(protectedBy.instance_id).id,
          protectedBy.relationship_id,
        );
      if (wires.some((row) => !row) || (protectedBy && !contact)) return;
      const memberRows = members as (Extract<
        FaultNetworkSource,
        { kind: 'resistive_voltage_source' }
      > & { assumption_id: string; available_s: number })[];
      const terminalCases = memberRows.map((member) => ({
        ...member,
        terminal_prospective_a: {
          min: member.voltage_v.min / member.internal_resistance_ohm.max,
          max: member.voltage_v.max / member.internal_resistance_ohm.min,
        },
      }));
      const publishedMember = assembly.member_fault!;
      if (
        publishedMember.dc_time_constant_ms !== basis.dc_time_constant_ms ||
        terminalCases.some(
          ({ voltage_v, terminal_prospective_a }) =>
            !contains(publishedMember.working_voltage_v, voltage_v) ||
            !contains(publishedMember.prospective_a, terminal_prospective_a),
        )
      )
        return;
      return {
        kind: 'resistive_voltage_source' as const,
        id: string.id,
        node: source.endpoint,
        voltage_v: memberRows.map(({ voltage_v }) => voltage_v).reduce(addFaultBands, zero),
        internal_resistance_ohm: [
          ...memberRows.map(({ internal_resistance_ohm }) => internal_resistance_ohm),
          ...wires.map((row) => row!.resistance_ohm),
          ...(contact ? [contact.resistance_ohm] : []),
        ].reduce(addFaultBands, zero),
        members: terminalCases,
        string_wires: wires,
        ...(contact && protectedBy ? { string_protection: { ...protectedBy, contact } } : {}),
      };
    });
  }
  const binding = bindings.get(source.published_binding ?? source.endpoint);
  if (!binding) return;
  const model = sourcePremise(
    context,
    basis,
    source.endpoint,
    source.endpoint,
    binding.instance_id,
    binding.port_id,
    context.endpointDomain(source.endpoint).nominal_voltage_v,
  );
  return model ? [model] : undefined;
}

function mergeExposure(previous: Exposure | undefined, next: Exposure): Exposure {
  return previous
    ? {
        ...next,
        current: union([previous.current, next.current]),
        voltage: union([previous.voltage, next.voltage]),
        feeds: [...new Set([...previous.feeds, ...next.feeds])].sort(ordered),
        ...(next.cases ? { cases: [...(previous.cases ?? []), ...next.cases] } : {}),
      }
    : next;
}

/** Scope is reconstructed from the existing installed source walk. Logical
 * reciprocal wire views are collapsed only under installed shared ownership. */
export function evaluateAutomaticDcFaults(
  context: InstalledSystemContext,
  fitted: StudyScope,
  connectivity: Connectivity,
  runs: ReadonlyMap<string, FittedRunEvidence>,
  assembly: ReturnType<typeof evaluateInstalledStorageAssembly>,
) {
  const { topology, edges, decide } = context;
  const { basis } = fitted;
  const geometry = fittedFaultGeometry(context, basis, runs);
  const retainsConflictingUpper = basis.version === 'automatic-dc-fault-basis.v4';
  const reconcilesExplicitEnvelope =
    retainsConflictingUpper || basis.version === 'automatic-dc-fault-basis.v3';
  const sites = usesPhysicalDcFaultGeometry(basis)
    ? physicalFaultSites(context, fitted, geometry, runs)
    : undefined;
  const seconds = basis.required_maximum_clearing_s;
  const tau = basis.dc_time_constant_ms;
  const scopeQualified =
    projectWitness(context, basis.assumption_id) &&
    Number.isFinite(seconds) &&
    seconds > 0 &&
    tau !== undefined &&
    Number.isFinite(tau) &&
    tau > 0 &&
    faultBand(basis.conductor_temperature_c, -273.15) &&
    faultBand(basis.ambient_temperature_c, -273.15) &&
    [
      ...(topology.installed_circuits ?? []).map(({ ambient_c }) => ambient_c),
      context.request.requirements.environment?.temperature_c,
    ]
      .filter((value): value is number => value !== undefined)
      .every((value) => contains(basis.ambient_temperature_c, { min: value, max: value }));
  const resistance =
    basis.fault.kind === 'bolted_positive_to_negative'
      ? zero
      : basis.fault.kind === 'resistive_positive_to_negative' &&
          faultBand(basis.fault.resistance_ohm, Number.MIN_VALUE)
        ? basis.fault.resistance_ohm
        : undefined;
  const shared = new Map(
    (topology.shared_dc_cables ?? []).flatMap(({ wire_edge_ids }) =>
      wire_edge_ids.map((id) => [id, wire_edge_ids[0]!] as const),
    ),
  );
  const sources = connectivity.sources.filter(
    ({ endpoint }) => context.endpointDomain(endpoint).kind !== 'ac',
  );
  const model = new Map(
    sources.map((source) => [
      source.endpoint,
      sourceModels(context, source, basis, geometry, assembly),
    ]),
  );
  const results = new Map<
    string,
    QualifiedFaultSection | { status: PassportStatus; reason: string }
  >(
    [...edges]
      .filter(
        ([id, edge]) =>
          edge.kind !== 'power_path' &&
          context.endpointDomain(edge.from).kind !== 'ac' &&
          (shared.get(id) ?? id) === id,
      )
      .map(([id, edge]) => [id, geometry.resolve(edge)] as const),
  );
  const circuitInputs = new Map<string, Exposure>();
  type Part = ReturnType<typeof physicalSectionParts>[number];
  type ExposureCase = {
    readonly location: string;
    readonly active_source_ids: readonly string[];
    readonly feed_endpoints: readonly string[];
    readonly current: Range;
  };
  const physicalDuty = new Map<string, { part: Part; voltage: number; cases: ExposureCase[] }>();
  const physicalFacts: string[] = [];
  const circuitCases = new Map<string, { location_digest: string; cases: ExposureCase[] }[]>();
  const wireExposure = new Map<string, Exposure>();
  const sourceInputs = new Map<string, Map<string, Exposure>>();
  const sourceTerminal = new Map<string, Exposure>();
  const verifiedShortReturns = new Set<string>();
  const protective = new Set(
    (topology.installed_circuits ?? []).map(({ protective_edge_id }) => protective_edge_id),
  );
  const fittedSites = [...connectivity.verifiedOpen].flatMap((id) => {
    const section = edges.get(id)!;
    return [section.from, section.to];
  });
  const locations = [
    ...new Set([
      ...connectivity.graph.keys(),
      ...fittedSites,
      ...sources.map(({ endpoint }) => endpoint),
    ]),
  ]
    .filter((endpoint) => context.endpointDomain(endpoint).kind !== 'ac')
    .sort(ordered);
  const trace = locations.map((location) => {
    const byChild = new Map<
      string,
      { id: string; parent: string; child: string; uncertain: boolean }
    >();
    const known = new Set([location]);
    const usedEdges = new Set<string>();
    const queue = [location];
    let cycle = false;
    for (const parent of queue) {
      for (const { edge, other, uncertain } of connectivity.graph.get(parent) ?? []) {
        const id = shared.get(edge.id) ?? edge.id;
        if (usedEdges.has(id)) continue;
        usedEdges.add(id);
        if (known.has(other)) {
          cycle = true;
          continue;
        }
        known.add(other);
        queue.push(other);
        byChild.set(other, { id, parent, child: other, uncertain });
      }
    }
    const supplied = sources.filter(({ endpoint }) => known.has(endpoint));
    const sourceIds = supplied.map(({ endpoint }) => endpoint);
    const paths = supplied.map((source) => {
      const sequence = [];
      for (let row = byChild.get(source.endpoint); row; row = byChild.get(row.parent))
        sequence.push(row);
      const firstProtection = sequence.findIndex(({ id }) => protective.has(id));
      return {
        source_endpoint_id: source.endpoint,
        path: sequence,
        protective_edge_id: sequence[firstProtection]?.id ?? null,
        source_side_wire_ids: sequence
          .slice(0, firstProtection < 0 ? sequence.length : firstProtection)
          .map(({ id }) => id)
          .filter((id) => edges.get(id)?.kind === 'wire'),
      };
    });
    const physicalSite = sites?.at(location);
    const base = {
      location,
      ...(physicalSite ? { physical_site: physicalSite } : {}),
      domain_id: context.endpointDomain(location).id,
      fault_class: basis.fault.kind,
      fault_resistance_ohm: resistance ?? null,
      sources: paths,
      verified_open_edges: [...connectivity.verifiedOpen]
        .filter((id) => {
          const edge = edges.get(id)!;
          return [edge.from, edge.to].some((endpoint) => known.has(endpoint));
        })
        .sort(ordered),
    };
    const opened = (reason: string, status: PassportStatus = 'unresolved') => ({
      ...base,
      status,
      reason,
    });
    if (
      physicalSite &&
      (!physicalSite.positive || !physicalSite.negative || !physicalSite.return_ohm)
    )
      return opened('exact positive and negative fault-site connections are required');
    if (physicalSite?.tap && edges.get(physicalSite.tap.protective_edge_id)?.from === location)
      verifiedShortReturns.add(physicalSite.tap.negative_wire_edge_id);
    if (!supplied.length)
      return topology.source_protection?.inventory === 'complete'
        ? opened('no supplying connection on the selected isolated network', 'satisfied')
        : opened('source inventory unestablished');
    if (!scopeQualified || !resistance)
      return opened('applicable fault resistance, dynamic or operating state missing');
    if (cycle || paths.some(({ path }) => path.some(({ uncertain }) => uncertain)))
      return opened('nonradial or unestablished switching continuity');
    const active = new Set(paths.flatMap(({ path }) => path.map(({ id }) => id)));
    const sections = [...byChild.values()]
      .filter(({ id }) => active.has(id))
      .map((section) => ({
        ...section,
        fit: results.get(section.id),
      }));
    const incomplete = sections.filter(({ fit }) => !fit || !('resistance_ohm' in fit));
    if (incomplete.length)
      return {
        ...opened(
          'incomplete fitted positive and negative loop',
          statusOf(incomplete.map(({ fit }) => fit?.status ?? 'unresolved')),
        ),
        unestablished_sections: incomplete.map(({ id, fit }) => ({ id, fit: fit ?? null })),
      };
    const partSections = physicalSite
      ? sections.map(({ id, fit }) => ({
          id,
          parts: physicalSectionParts(
            context,
            fit as QualifiedFaultSection,
            runs.get(id)?.run,
            geometry.aliases,
            physicalFacts,
          ),
        }))
      : [];
    if (physicalSite) {
      const owners = [...physicalSite.parts, ...partSections.flatMap(({ parts }) => parts)].map(
        ({ id }) => id,
      );
      const returns = sections.flatMap(({ fit }) => (fit as QualifiedFaultSection).return_link_ids);
      if (new Set(owners).size !== owners.length || new Set(returns).size !== returns.length)
        return opened('physical section ownership cannot be reduced to one paired radial tree');
    }
    const members = supplied.flatMap(({ endpoint }) => model.get(endpoint) ?? [undefined]);
    if (members.some((item) => !item))
      return opened('exact connected source fault response missing or inapplicable');
    const all = members as NonNullable<(typeof members)[number]>[];
    // Four simultaneous source ports or independently fed strings bound the
    // complete set of nonempty interruption states to fifteen radial solves.
    const coincidence = basis.coincident?.filter(({ source_endpoint_ids }) =>
      exactSet(source_endpoint_ids, sourceIds),
    );
    if (
      all.length > 4 ||
      (sourceIds.length > 1 &&
        (coincidence?.length !== 1 || !projectWitness(context, coincidence[0]!.assumption_id)))
    )
      return opened('simultaneous contribution or redistribution scope unestablished');
    const physical = sections.map(({ id, parent, child, fit }) => ({
      id,
      parent,
      child,
      resistance_ohm: (fit as QualifiedFaultSection).resistance_ohm,
    }));
    const states = Array.from({ length: (1 << all.length) - 1 }, (_, index) => {
      const activeSources = all.filter((_, i) => ((index + 1) & (1 << i)) !== 0);
      return {
        activeSources,
        result: solveDcFaultNetwork(
          location,
          physical,
          activeSources,
          physicalSite?.return_ohm
            ? addFaultBands(resistance, physicalSite.return_ohm)
            : resistance,
        ),
      };
    });
    if (
      states.some(
        ({ result }) =>
          !result ||
          !faultBand(result.total, 0) ||
          result.sources.some((row) => row.compliance_unestablished || row.current.min < 0),
      )
    )
      return opened(
        'source compliance or forward fault contribution unestablished for an interruption state',
      );
    const stringFault = topology.storage_assembly?.string_fault;
    if (
      stringFault &&
      all.some(
        (model) =>
          model.members &&
          (!contains(stringFault.working_voltage_v, model.voltage_v) ||
            stringFault.dc_time_constant_ms !== tau ||
            states.some(({ result }) =>
              result!.sources.some(
                (row) => row.id === model.id && !contains(stringFault.prospective_a, row.current),
              ),
            )),
      )
    )
      return opened(
        'derived string contribution falls outside the independently qualified string study',
      );
    const last = states.at(-1)!.result!;
    const prospective = last.total;
    const voltage = union(all.map(({ voltage_v }) => voltage_v));
    const exposure = (
      current: Range,
      feeds: readonly string[],
      cases?: readonly Range[],
    ): Exposure => ({
      current,
      voltage,
      seconds,
      timeConstantMs: tau!,
      feeds,
      ...(cases ? { cases } : {}),
    });
    const applicableFeeds = (id?: string) =>
      paths
        .filter(({ path }) => id === undefined || path.some((entry) => entry.id === id))
        .map(({ source_endpoint_id }) => source_endpoint_id);
    const physicalCases = (id?: string): ExposureCase[] => {
      const feedEndpoints = applicableFeeds(id);
      return states.flatMap(({ result, activeSources }) => {
        const current =
          id === undefined ? result!.total : result!.branches.find((row) => row.id === id)?.current;
        const possible = activeSources.filter(({ node }) => feedEndpoints.includes(node));
        return current && current.max > 0 && possible.length
          ? [
              {
                location,
                current: { min: Math.max(0, current.min), max: current.max },
                active_source_ids: possible.map(({ id }) => id),
                feed_endpoints: [...new Set(possible.map(({ node }) => node))].sort(ordered),
              },
            ]
          : [];
      });
    };
    if (physicalSite) {
      const locationDigest = passportDigest({
        location,
        physical_site: physicalSite,
        fault: basis.fault,
        path: sections,
        sources: all,
        interruption: states.map(({ activeSources }) => activeSources.map(({ id }) => id)),
        voltage,
        seconds,
        time_constant_ms: tau,
      });
      const scopes = [...partSections, { id: undefined, parts: physicalSite.parts }];
      for (const { id, parts } of scopes) {
        const cases = physicalCases(id);
        for (const part of parts) {
          if (!cases.length) continue;
          const actual =
            'full_current_only' in part && part.full_current_only
              ? cases.map((row) => ({
                  ...row,
                  current: { min: 0, max: row.current.max },
                }))
              : cases;
          const old = physicalDuty.get(part.id);
          if (old) {
            old.cases.push(...actual);
            old.voltage = Math.max(old.voltage, voltage.max);
          } else physicalDuty.set(part.id, { part, voltage: voltage.max, cases: [...actual] });
        }
        if (
          id !== undefined &&
          cases.length &&
          (retainsConflictingUpper
            ? protective.has(id)
            : paths.some(({ protective_edge_id }) => protective_edge_id === id))
        ) {
          const studies = circuitCases.get(id) ?? [];
          studies.push({ location_digest: locationDigest, cases });
          circuitCases.set(id, studies);
          // Coordination requires duty at every fitted protective contact.
          // Source coverage below still owns its nearest cut independently.
          if (retainsConflictingUpper) {
            const current = union(cases.map((row) => row.current));
            circuitInputs.set(
              id,
              mergeExposure(circuitInputs.get(id), exposure(current, applicableFeeds(id))),
            );
          }
        }
      }
    }
    for (const row of sections) {
      const bounds = states.flatMap(({ result }) =>
        result!.branches
          .filter(({ id, current }) => id === row.id && current.max > 0)
          .map(({ current }) => current),
      );
      if (!bounds.length) continue;
      const combined = exposure(union(bounds), sourceIds);
      wireExposure.set(row.id, mergeExposure(wireExposure.get(row.id), combined));
    }
    for (const path of paths) {
      const ids = all.filter(({ node }) => node === path.source_endpoint_id).map(({ id }) => id);
      const measures = states.flatMap(({ result }) => {
        const found = result!.sources.filter(({ id }) => ids.includes(id));
        return found.length
          ? [found.map(({ current }) => current).reduce(addFaultBands, zero)]
          : [];
      });
      const sourceBound = exposure(
        union(measures),
        [path.source_endpoint_id],
        sites ? measures : undefined,
      );
      if (!path.path.length)
        sourceTerminal.set(
          path.source_endpoint_id,
          mergeExposure(sourceTerminal.get(path.source_endpoint_id), sourceBound),
        );
      if (path.protective_edge_id && !retainsConflictingUpper) {
        const current = states.flatMap(({ result }) =>
          result!.branches
            .filter(({ id, current }) => id === path.protective_edge_id && current.max > 0)
            .map(({ current }) => current),
        );
        if (current.length) {
          const old = circuitInputs.get(path.protective_edge_id);
          circuitInputs.set(
            path.protective_edge_id,
            mergeExposure(old, exposure(union(current), [path.source_endpoint_id])),
          );
        }
      }
      const scopes = sourceInputs.get(path.source_endpoint_id) ?? new Map<string, Exposure>();
      for (const id of path.source_side_wire_ids)
        scopes.set(id, mergeExposure(scopes.get(id), sourceBound));
      sourceInputs.set(path.source_endpoint_id, scopes);
    }
    return {
      ...base,
      status: 'satisfied' as const,
      prospective_a: prospective,
      dc_time_constant_ms: tau,
      maximum_permitted_clearing_s: seconds,
      sections: sections.map(({ id, parent, child, fit }) => ({ id, parent, child, ...fit })),
      models: all,
      interruption_states: states.map(({ activeSources, result }) => ({
        active_source_ids: activeSources.map(({ id }) => id),
        ...result,
      })),
    };
  });

  const conflicts: string[] = [];
  const widerStudyLocations = new Set<string>();
  const overrides = new Map<string, InstalledCircuitWitness>();
  const prospectiveCases = new Map<string, readonly Range[]>();
  const studyAssessments: {
    id: string;
    status: PassportStatus;
    coverage_digest: string | null;
    explicit: unknown;
    derived: Range | null;
    effective?: Range | null;
    current_evidence_disagrees?: boolean;
    clearing_deadline_disagrees?: boolean;
    upper_interruption_obligation_a?: number;
    clearing_floor_status?: 'established' | 'unestablished';
    reason: string;
    cases?: unknown;
  }[] = [];
  for (const circuit of topology.installed_circuits ?? []) {
    const selected = circuitInputs.get(circuit.protective_edge_id);
    if (sites) {
      const id = circuit.protective_edge_id;
      const edge = edges.get(id);
      if (!edge || context.endpointDomain(edge.from).kind === 'ac') continue;
      const studies = circuitCases.get(id);
      const cases = studies?.flatMap((row) => row.cases);
      const coverage = studies
        ? passportDigest({ protective_edge_id: id, locations: studies })
        : null;
      const declared = fitted.explicit_circuit_scopes?.filter(
        ({ protective_edge_id }) => protective_edge_id === id,
      );
      const explicit = circuit.fault ?? null;
      const bounds = cases?.length ? union(cases.map(({ current }) => current)) : null;
      const currentDisagrees = !!(
        explicit &&
        bounds &&
        selected &&
        !contains(explicit.prospective_a, bounds)
      );
      const contactScopeDisagrees = !!(
        explicit &&
        bounds &&
        selected &&
        (!contains(circuit.working_voltage_v, selected.voltage) ||
          explicit.dc_time_constant_ms !== selected.timeConstantMs ||
          selected.feeds.some((source) => !explicit.feed_endpoints?.includes(source)) ||
          (retainsConflictingUpper &&
            explicit.feed_endpoints?.some((source) => !selected.feeds.includes(source))))
      );
      const clearingDisagrees = !!(
        explicit &&
        bounds &&
        selected &&
        explicit.maximum_clearing_s > selected.seconds
      );
      const conflict = currentDisagrees || contactScopeDisagrees || clearingDisagrees;
      if (conflict) conflicts.push(id);
      const exact = !!(
        coverage &&
        declared?.length === 1 &&
        declared[0]!.coverage_digest === coverage &&
        explicit &&
        projectWitness(context, explicit.basis_id)
      );
      const applied = reconcilesExplicitEnvelope && exact && !conflict ? explicit : null;
      // Exact contact and feed coverage can establish a larger interruption
      // obligation while current evidence disagrees. Retain both observations.
      // The resulting enclosure supplies neither a clearing floor nor a
      // distribution of the additional duty to physical parts.
      const conflictingDuty =
        retainsConflictingUpper &&
        exact &&
        !contactScopeDisagrees &&
        (currentDisagrees || clearingDisagrees)
          ? explicit
          : null;
      const effective =
        conflictingDuty && bounds
          ? conflictingCurrentDuty(bounds, conflictingDuty.prospective_a)
          : applied && bounds
            ? union([bounds, applied.prospective_a])
            : bounds;
      const widened = applied && bounds && !contains(bounds, applied.prospective_a);
      if (widened || conflictingDuty)
        for (const { location } of cases ?? []) widerStudyLocations.add(location);
      const isolated = !explicit && !bounds && connectivity.verifiedOpen.has(id);
      const held = !isolated && (!bounds || bounds.min <= 0 || conflict || (explicit && !exact));
      studyAssessments.push({
        id,
        status: held ? 'unresolved' : 'satisfied',
        coverage_digest: coverage,
        explicit,
        derived: bounds,
        ...(reconcilesExplicitEnvelope ? { effective } : {}),
        ...(retainsConflictingUpper
          ? {
              current_evidence_disagrees: currentDisagrees,
              clearing_deadline_disagrees: clearingDisagrees,
              ...(effective ? { upper_interruption_obligation_a: effective.max } : {}),
              clearing_floor_status:
                effective && effective.min > 0 ? 'established' : 'unestablished',
            }
          : {}),
        ...(studies ? { cases: studies } : {}),
        reason: isolated
          ? 'verified open protector intersects no supplying path'
          : conflictingDuty
            ? 'exact study disagrees with the derived current or clearing deadline; the larger interruption obligation is retained'
            : conflict
              ? 'supplied and reconstructed interruption states disagree'
              : explicit && !exact
                ? 'supplied study has no exact fitted fault-site and source scope'
                : !bounds || bounds.min <= 0
                  ? 'lower clearing current is unestablished'
                  : widened
                    ? 'applicable explicit study widens the reconstructed branch envelope'
                    : 'derived current bounds cover all represented source states',
      });
      if (effective && selected && cases) {
        const original = cases.map(({ current }) => current);
        prospectiveCases.set(
          id,
          conflictingDuty
            ? [...original, effective]
            : widened
              ? [...original, applied.prospective_a]
              : original,
        );
        overrides.set(id, {
          ...circuit,
          working_voltage_v: selected.voltage,
          fault: {
            prospective_a: effective,
            dc_time_constant_ms: selected.timeConstantMs,
            maximum_clearing_s: Math.min(
              selected.seconds,
              applied?.maximum_clearing_s ?? selected.seconds,
            ),
            basis_id: basis.assumption_id,
            feed_endpoints: selected.feeds,
          },
        });
      }
      continue;
    }
    if (!selected || !(selected.current.min > 0)) continue;
    const explicit = circuit.fault;
    if (
      explicit &&
      (!contains(explicit.prospective_a, selected.current) ||
        !contains(circuit.working_voltage_v, selected.voltage) ||
        explicit.dc_time_constant_ms !== selected.timeConstantMs ||
        explicit.maximum_clearing_s > selected.seconds ||
        selected.feeds.some((id) => !explicit.feed_endpoints?.includes(id)))
    ) {
      conflicts.push(circuit.protective_edge_id);
      continue;
    }
    if (explicit) continue;
    overrides.set(circuit.protective_edge_id, {
      ...circuit,
      working_voltage_v: selected.voltage,
      fault: {
        prospective_a: selected.current,
        dc_time_constant_ms: selected.timeConstantMs,
        maximum_clearing_s: selected.seconds,
        basis_id: basis.assumption_id,
        feed_endpoints: selected.feeds,
      },
    });
  }
  const claims = new Map<string, Map<string, SourceUse>>();
  const sourceDuties = new Map<string, Map<string, Exposure>>();
  for (const [source, wires] of sourceInputs) {
    const use = new Map<string, SourceUse>();
    const duties = new Map<string, Exposure>();
    for (const [id, selected] of wires) {
      const views = [
        id,
        ...[...shared].filter(([view, base]) => base === id && view !== id).map(([view]) => view),
      ];
      for (const view of views) {
        const terminal = sourceTerminal.get(source);
        const scope = terminal ? mergeExposure(selected, terminal) : selected;
        const manual = topology.source_protection?.integral_uses?.find(
          ({ source_endpoint_id, wire_edge_ids }) =>
            source_endpoint_id === source && wire_edge_ids.includes(view),
        );
        if (
          manual &&
          (manual.prospective_fault_a < scope.current.max ||
            (manual.minimum_prospective_fault_a ?? 0) > scope.current.min ||
            manual.maximum_voltage_v < scope.voltage.max ||
            manual.dc_time_constant_ms !== scope.timeConstantMs ||
            manual.allowable_clearing_s > scope.seconds)
        )
          conflicts.push(source + '/' + view);
        if (!sites && !(scope.current.min > 0)) continue;
        if (sites) duties.set(view, scope);
        use.set(view, {
          source_endpoint_id: source,
          wire_edge_ids: [view],
          maximum_voltage_v: scope.voltage.max,
          prospective_fault_a: scope.current.max,
          minimum_prospective_fault_a: scope.current.min,
          allowable_clearing_s: scope.seconds,
          dc_time_constant_ms: scope.timeConstantMs,
          assumption_id: basis.assumption_id,
        });
      }
    }
    claims.set(source, use);
    if (sites) sourceDuties.set(source, duties);
  }
  const withstand = (sites ? [] : [...wireExposure]).map(([id, selected]) => {
    const run = runs.get(id)?.run;
    const current = Math.max(Math.abs(selected.current.min), Math.abs(selected.current.max));
    const energy = current ** 2 * selected.seconds;
    const evidence: string[] = [];
    const poles = run
      ? parallelFaultWithstand(
          context,
          run,
          geometry.aliases,
          {
            voltage: selected.voltage.max,
            seconds: selected.seconds,
            energy,
            timeConstantMs: selected.timeConstantMs,
          },
          evidence,
        )
      : [];
    const section = results.get(id);
    const passive =
      section && 'passive_paths' in section
        ? section.passive_paths.map(({ instance_id, relationship_id, evidence }) => {
            const status: PassportStatus =
              (evidence.withstand_a2s !== undefined && energy > evidence.withstand_a2s) ||
              (evidence.maximum_clearing_s !== undefined &&
                selected.seconds > evidence.maximum_clearing_s)
                ? 'blocked'
                : evidence.withstand_a2s === undefined || evidence.maximum_clearing_s === undefined
                  ? 'unresolved'
                  : 'satisfied';
            return {
              instance_id,
              relationship_id,
              status,
              withstand_a2s: evidence.withstand_a2s ?? null,
              maximum_clearing_s: evidence.maximum_clearing_s ?? null,
            };
          })
        : [];
    const status = statusOf([
      ...passive.map(({ status }) => status),
      ...poles.flatMap(({ legs, terminations }) =>
        [...legs, ...terminations].map(({ status }) => status),
      ),
    ]);
    return {
      edge_id: id,
      feeds: selected.feeds,
      prospective_a: selected.current,
      constant_current_upper_a2s: energy,
      maximum_permitted_clearing_s: seconds,
      status,
      poles,
      passive,
      fact_ids: [...new Set(evidence)],
    };
  });
  const physicalExposures = [...physicalDuty.values()].map(({ part, voltage, cases }) => {
    const prospective = union(cases.map(({ current }) => current));
    const energy = prospective.max ** 2 * seconds;
    const limits = part.withstand_a2s;
    // An exact protector study carries aggregate current bounds at its contact.
    // Its expanded range supplies no per-part distribution or let-through claim.
    const widerProtectorStudy = cases.some(({ location }) => widerStudyLocations.has(location));
    const energyStatus: PassportStatus =
      limits === undefined
        ? 'unresolved'
        : energy <= limits
          ? 'satisfied'
          : cases.some(({ current }) => current.min ** 2 * seconds > limits)
            ? 'blocked'
            : 'unresolved';
    const status = statusOf([
      energyStatus,
      ...(widerProtectorStudy ? ['unresolved' as const] : []),
      part.geometry_status ?? 'satisfied',
      ...(part.kind === 'parallel_terminal_group'
        ? [
            part.maximum_dc_time_constant_ms === undefined
              ? ('unresolved' as const)
              : tau! <= part.maximum_dc_time_constant_ms
                ? ('satisfied' as const)
                : ('blocked' as const),
          ]
        : []),
      part.working_voltage_v === undefined
        ? ('unresolved' as const)
        : voltage <= part.working_voltage_v
          ? ('satisfied' as const)
          : ('blocked' as const),
      ...(part.kind === 'field_contact' || part.kind === 'fault_terminal'
        ? []
        : [
            part.maximum_clearing_s === undefined
              ? ('unresolved' as const)
              : seconds <= part.maximum_clearing_s
                ? ('satisfied' as const)
                : ('blocked' as const),
          ]),
    ]);
    return {
      ...part,
      prospective_a: prospective,
      working_duty_v: voltage,
      maximum_permitted_clearing_s: seconds,
      constant_current_upper_a2s: energy,
      ...(widerProtectorStudy ? { effective_exposure_status: 'unresolved' as const } : {}),
      cases,
      status,
    };
  });
  const receipt = {
    version: retainsConflictingUpper
      ? 'automatic-dc-fault-receipt.v4'
      : reconcilesExplicitEnvelope
        ? 'automatic-dc-fault-receipt.v3'
        : sites
          ? 'automatic-dc-fault-receipt.v2'
          : 'automatic-dc-fault-receipt.v1',
    ...(sites
      ? {
          evaluated_fault: basis.fault,
          physical_exposures: physicalExposures,
          circuit_studies: studyAssessments,
        }
      : {}),
    basis_id: basis.assumption_id,
    locations: trace,
    circuits: [...overrides.values()].map(({ protective_edge_id, fault }) => ({
      protective_edge_id,
      fault,
    })),
    source_uses: [...claims.values()].flatMap((rows) => [...rows.values()]),
    ...(sites ? {} : { withstand }),
    conflicts,
  };
  const digest = passportDigest(receipt);
  const status = statusOf([
    ...(trace.length && topology.source_protection?.inventory === 'complete'
      ? trace.map(({ status }) => status)
      : ['unresolved' as const, ...trace.map(({ status }) => status)]),
    ...(sites
      ? physicalExposures.map(({ status }) => status)
      : withstand.map(({ status }) => status)),
    ...studyAssessments.map(({ status }) => status),
    ...(conflicts.length ? ['unresolved' as const] : []),
    ...(fitted.expected_receipt_digest !== undefined && fitted.expected_receipt_digest !== digest
      ? ['blocked' as const]
      : []),
  ]);
  decide(
    'automatic-dc-faults',
    status,
    'automatic_dc_fault_inventory',
    'The independently reconstructed installed fault inventory supplies prospective bounds and withstand duties. Existing protection checks own interruption and total clearing.',
    {
      ...receipt,
      receipt_digest: digest,
      expected_receipt_digest: fitted.expected_receipt_digest ?? null,
    },
    [...new Set(sites ? physicalFacts : withstand.flatMap(({ fact_ids }) => fact_ids))],
    [basis.assumption_id].filter((id) => projectWitness(context, id)),
  );
  return {
    overrides,
    claims,
    sourceTerminal,
    withstand,
    prospectiveCases,
    coordination_locations: trace,
    coordination_studies: studyAssessments,
    sourceDuties,
    verifiedShortReturns,
    receipt_digest: digest,
  };
}

export type AutomaticDcFaultEvaluation = ReturnType<typeof evaluateAutomaticDcFaults>;
