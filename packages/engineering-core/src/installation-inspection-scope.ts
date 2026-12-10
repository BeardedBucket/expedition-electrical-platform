import {
  acInstallationInventory,
  acSegmentConductors,
  acTerminal,
  qualifiedAcProfile,
} from './ac-design-fitting.js';
import type { AcSourceMode } from './ac-design-contracts.js';
import type { InstalledSystemContext } from './installed-system-context.js';

/** Service inventory has stable modes even when a chronological evaluation
 * selects only one operating point or changes the current on the same route. */
export function acInspectionScope(context: InstalledSystemContext) {
  const ac = context.topology.ac_system;
  if (!ac) return undefined;
  const { requirements, arrangement } = ac;
  const inventory = acInstallationInventory(requirements, arrangement);
  const equipment = new Set(ac.equipment.map(({ instance_id }) => instance_id));
  const roles = inventory.roles.filter(({ id }) => equipment.has(id));
  const modes = new Set<AcSourceMode>();
  for (const { id, kind } of roles) {
    if (kind === 'shore' || kind === 'generator' || kind === 'inverter') modes.add(kind);
    if (kind === 'combined' && requirements.conversion?.inverter !== false) modes.add('inverter');
    if (context.componentFor(id).ac_equipment?.mode_configurations?.off) modes.add('off');
  }
  const sources = (['shore', 'generator'] as const).flatMap((mode) => {
    const supply = requirements.sources[mode];
    if (!supply) return [];
    const { assumption_id, bonding, split_phase, voltage_v, frequency_hz } = supply;
    return [{ mode, assumption_id, bonding, split_phase, voltage_v, frequency_hz }];
  });
  const switching = roles.flatMap(({ id, kind }) => {
    const record = context.componentFor(id);
    const profile = qualifiedAcProfile(record);
    const { switching } = record;
    if (!profile?.bond_relationship_id && !['selector', 'transfer', 'combined'].includes(kind))
      return [];
    return [
      {
        id,
        modes: [...modes].map((mode) => ({
          mode,
          configuration:
            switching?.configurations.find(
              ({ id }) => id === profile?.mode_configurations?.[mode],
            ) ?? null,
        })),
        controlled_relationship_ids: switching?.controlled_relationship_ids ?? [],
        bond_relationship_id: profile?.bond_relationship_id ?? null,
        switched_neutral: profile?.switched_neutral ?? null,
        reverse_feed_isolation: profile?.reverse_feed_isolation ?? null,
      },
    ];
  });
  const segments = inventory.segments.map(({ length: _designLength, ...segment }) => ({
    ...segment,
    conductors: acSegmentConductors(
      requirements,
      segment.duty,
      ac.phase_assignments,
      ac.charger_assignment,
    ),
  }));
  const leads = new Map(ac.leads.map((lead) => [lead.id, lead]));
  const protection = roles
    .filter(({ kind }) => kind === 'protection')
    .map(({ id }) => {
      const positions = segments
        .filter(({ from, to }) => from.instance === id || to.instance === id)
        .map((segment) => {
          const fitted_lead_ids = segment.conductors.flatMap((conductor) => {
            const lead = leads.get(segment.id + '.' + conductor);
            const binds = (
              terminal: NonNullable<typeof lead>['from'],
              endpoint: typeof segment.from,
            ) => {
              if (terminal.endpoint_id !== endpoint.instance || !equipment.has(endpoint.instance))
                return false;
              const point = acTerminal(
                context.componentFor(endpoint.instance),
                endpoint.port,
                conductor,
              );
              return point !== undefined && terminal.point_id === point.id;
            };
            return lead &&
              lead.conductor === conductor &&
              binds(lead.from, segment.from) &&
              binds(lead.to, segment.to)
              ? [lead.id]
              : [];
          });
          return { ...segment, fitted_lead_ids };
        });
      return {
        id,
        positions,
        scope_established:
          positions.length > 0 &&
          positions.every(
            ({ conductors, fitted_lead_ids }) =>
              conductors.length > 0 && fitted_lead_ids.length === conductors.length,
          ),
      };
    });
  return {
    arrangement,
    modes: [...modes].sort(),
    equipment: ac.equipment,
    phase_assignments: ac.phase_assignments ?? null,
    charger_assignment: ac.charger_assignment ?? null,
    coordination_link: ac.coordination_link ?? null,
    coordination: requirements.coordinated_inverters ?? null,
    transitions: requirements.transitions ?? [],
    sources,
    installation: {
      assumption_id: requirements.installation.assumption_id,
      bonding: requirements.installation.bonding,
      branch_residual_protection: requirements.installation.branch_residual_protection,
      residual_limit_ma: requirements.installation.residual_limit_ma ?? null,
      residual_trip: requirements.installation.residual_trip ?? null,
      external_grounding: requirements.installation.external_grounding,
      voltage_v: requirements.voltage_v,
      line_to_line_v: requirements.split_phase?.line_to_line_v ?? null,
      frequency_hz: requirements.frequency_hz,
    },
    standards_circuits: requirements.standards_circuits ?? [],
    protection,
    switching,
    segments,
  };
}

export function stableInspectionTopology(
  context: InstalledSystemContext,
  ac: ReturnType<typeof acInspectionScope>,
) {
  const { topology } = context;
  return {
    domains: topology.domains,
    bindings: topology.bindings,
    edges: topology.edges.map((edge) => {
      // These two numerical operating premises can vary while the actual
      // switching position, terminals, and selected relationships stay fixed.
      if (edge.kind === 'conductive') {
        const { contact_operating_point: _, ...physical } = edge;
        return physical;
      }
      if (edge.kind === 'power_path') {
        const { pv_voltage_basis: _, ...physical } = edge;
        return physical;
      }
      return edge;
    }),
    bonding_contexts: topology.bonding_contexts ?? [],
    source_connections: {
      endpoints: topology.source_protection?.physical_endpoints ?? [],
      bindings: topology.source_protection?.external_source_bindings ?? [],
      integral:
        topology.source_protection?.integral_uses?.map(({ source_endpoint_id, wire_edge_ids }) => ({
          source_endpoint_id,
          wire_edge_ids,
        })) ?? [],
    },
    protection:
      topology.installed_circuits?.map((circuit) => ({
        supply_id: circuit.supply_id,
        protective_edge_id: circuit.protective_edge_id,
        holder: circuit.holder ?? null,
        breaker: circuit.breaker ?? null,
        tested_protection_combination: circuit.tested_protection_combination ?? null,
        conductor_edges: circuit.runs.map(({ wire_edge_id }) => wire_edge_id),
      })) ?? [],
    ac: ac ?? null,
  };
}
