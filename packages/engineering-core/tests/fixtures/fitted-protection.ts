import type { ComponentLibraryRecord } from '../../src/component-library.js';
import type { FittedWiringHandoff } from '../../src/product-selection-handoff.js';
import type { InstalledPowerEdge } from '../../src/installed-power-topology.js';
import { passportDigest } from '../../src/portable-json.js';

// Hypothetical test ratings for producing a complete, independently bounded
// DC fault loop. Each run can withstand the entire stated duty on either leg.
const envelope = {
  working_voltage_v: 60,
  maximum_fault_a: 50,
  maximum_clearing_s: 0.01,
  protected_conductor_minimum_a: 10,
  dc_time_constant_max_ms: 2,
};
const sourceRef = {
  id: 'fixture.integral-protection',
  title: 'Project-authored synthetic protection and terminal specifications',
  content_hash: passportDigest(envelope),
};

export const fittedProtectionAssumption = {
  id: 'fixture.fault-loop',
  origin: 'project' as const,
  statement:
    'Synthetic fitted terminals and independent copper pairs. Each pair is rated for the full modeled load and 40 A fault envelope without current sharing credit.',
};

export const addFixtureTerminals = (
  record: ComponentLibraryRecord,
  protectedPorts: readonly string[] = [],
): ComponentLibraryRecord => {
  const ports = record.ports ?? [];
  return {
    ...record,
    source_refs: [...(record.source_refs ?? []), sourceRef],
    connection_points: ports.map((port) => ({ id: `${port.id}.terminal`, port_id: port.id })),
    ...(protectedPorts.length
      ? {
          integral_source_protection: protectedPorts.map((port_id) => ({
            ...envelope,
            port_id,
            domain: 'dc' as const,
            source_ref_id: sourceRef.id,
          })),
        }
      : {}),
  };
};

export const fixtureTerminalEquipment = (voltage: number): ComponentLibraryRecord =>
  addFixtureTerminals({
    id: 'fixture.fitted-termination',
    manufacturer: 'Project-authored fixture',
    model: 'Synthetic termination pair',
    category: 'synthetic',
    source_type: 'synthetic',
    verification_status: 'verified',
    electrical: { power_consumption_w: 0 },
    ports: [{ id: 'post', domain: 'dc', direction: 'input', voltage_v: voltage }],
  });

type FittedEndpoint = {
  readonly endpoint: string;
  readonly port: string;
  readonly instance: string;
  readonly domain: string;
  readonly logical?: boolean;
};

export function fittedDcProtection(
  wires: readonly Extract<InstalledPowerEdge, { kind: 'wire' }>[],
  endpoints: readonly FittedEndpoint[],
  sources: readonly { endpoint: string; wires: readonly string[]; voltage: number }[],
): Required<
  Pick<FittedWiringHandoff, 'bindings' | 'source_protection' | 'fitted_conductors' | 'return_links'>
> {
  const assumption_id = fittedProtectionAssumption.id;
  const leg = {
    material: 'copper',
    area_mm2: 4,
    length_m: 1,
    insulation_type: 'fixture insulation',
    insulation_voltage_v: envelope.working_voltage_v,
    thermal: {
      assumption_id,
      ambient_c: 20,
      routing: 'fixture, independently routed',
      bundle_size: 1,
      terminal_temperature_basis_c: 60,
      ampacity_a: 14,
      maximum_clearing_s: 1,
      withstand_a2s: 30,
    },
  };
  const physicalId = (endpoint: string) => `fitted.${endpoint}`;
  const anchors = new Map(endpoints.map((end) => [end.endpoint, end]));
  // Each logical fixture port denotes the fitted pair. Return continuity has
  // its own graph and cable ownership even though it uses the same port IDs.
  const returnId = (endpoint: string) =>
    anchors.get(endpoint)!.logical ? physicalId(endpoint) : endpoint;
  return {
    bindings: endpoints
      .filter((end) => end.logical)
      .map(({ endpoint, port, instance, domain }) => ({
        id: physicalId(endpoint),
        instance_id: instance,
        port_id: port,
        domain_id: domain,
      })),
    source_protection: {
      inventory: 'complete',
      assumption_id,
      physical_endpoints: endpoints
        .filter((end) => end.logical)
        .map((end) => ({ endpoint_id: end.endpoint, binding_id: physicalId(end.endpoint) })),
      integral_uses: sources.map((source) => ({
        source_endpoint_id: source.endpoint,
        wire_edge_ids: source.wires,
        maximum_voltage_v: source.voltage,
        prospective_fault_a: 40,
        allowable_clearing_s: 0.02,
        dc_time_constant_ms: 1,
        assumption_id,
      })),
    },
    fitted_conductors: wires.map((wire) => ({
      wire_edge_id: wire.id,
      outgoing: leg,
      return_leg: leg,
      return_endpoints: [returnId(wire.from), returnId(wire.to)],
      return_link_ids: [`pair.${wire.id}`],
      terminations: [wire.from, wire.to].map((endpoint) => ({
        endpoint_id: endpoint,
        point_id: `${anchors.get(endpoint)!.port}.terminal`,
        conductor: 'positive' as const,
        mating_verified: true,
      })),
    })),
    return_links: wires.map((wire) => ({
      id: `pair.${wire.id}`,
      from: returnId(wire.from),
      to: returnId(wire.to),
      potential: 'dc_negative',
      kind: 'conductor',
      assumption_id,
      continuity: 'confirmed',
      conductor_run_id: wire.id,
    })),
  };
}
