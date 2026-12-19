import { projectWitness } from './circuit-demand-evidence.js';
import { acTerminalRating } from './ac-design-fitting.js';
import {
  circuitLegResistance,
  type ConductorLeg,
  type FittedConductorRun,
  type Termination,
} from './installed-circuit.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { storagePhysicalBinding } from './installed-power-topology.js';
import { serializePassportValue } from './passport-integrity.js';
import { byKey, type RecordPracticalFinding } from './installation-placement.js';
import type {
  EquipmentInstallationPublication,
  ProposedInstallation,
} from './practical-installation-contracts.js';

type Polarity =
  'positive' | 'negative' | 'ac_line' | 'ac_line_2' | 'ac_neutral' | 'protective_earth';
type Conductor = {
  readonly id: string;
  readonly owner_id: string;
  readonly edge_ids: readonly string[];
  readonly conductor: Polarity;
  readonly leg: ConductorLeg;
  readonly ends: readonly Termination[];
  readonly cable_id?: string;
  readonly factory_assembly_id?: string;
  readonly return_link_ids?: readonly string[];
  readonly shared_fault_return_id?: string;
};

function fittedConnectionViews(context: InstalledSystemContext): Conductor[] {
  const { topology } = context;
  const dc = new Map<string, FittedConductorRun>();
  for (const run of [
    ...(topology.fitted_conductors ?? []),
    ...(topology.installed_circuits ?? []).flatMap(({ runs }) => runs),
  ]) {
    const prior = dc.get(run.wire_edge_id);
    if (prior && serializePassportValue(prior) !== serializePassportValue(run))
      throw new TypeError('Conflicting fitted conductor ownership: ' + run.wire_edge_id);
    dc.set(run.wire_edge_id, run);
  }
  const groups = new Map<string, { id: string; wire_edge_ids: readonly string[] }>();
  for (const group of topology.shared_dc_cables ?? [])
    for (const id of group.wire_edge_ids) groups.set(id, group);
  const visited = new Set<string>();
  const describe = (run: FittedConductorRun): Conductor[] => {
    const shared = groups.get(run.wire_edge_id);
    const owner_id = shared?.id ?? run.wire_edge_id;
    if (visited.has(owner_id)) return [];
    visited.add(owner_id);
    const edge_ids = shared?.wire_edge_ids ?? [run.wire_edge_id];
    const positive: Conductor = {
      id: owner_id + ':positive',
      owner_id,
      edge_ids,
      conductor: 'positive',
      leg: run.outgoing,
      ends: run.terminations ?? [],
      ...(run.cable_stock_id ? { cable_id: run.cable_stock_id } : {}),
      ...(run.fault_return_wire_edge_id
        ? { shared_fault_return_id: run.fault_return_wire_edge_id }
        : {}),
    };
    return [
      positive,
      ...(run.return_leg && !run.fault_return_wire_edge_id
        ? [
            {
              id: owner_id + ':negative',
              owner_id,
              edge_ids,
              conductor: 'negative' as const,
              leg: run.return_leg,
              ends: run.return_terminations ?? [],
              return_link_ids: run.return_link_ids ?? [],
              ...(run.cable_stock_id ? { cable_id: run.cable_stock_id } : {}),
            },
          ]
        : []),
      ...(run.parallel_feeder?.additional_legs ?? []).map(
        ({ id, conductor, leg, terminations }) => ({
          id,
          owner_id,
          edge_ids,
          conductor,
          leg,
          ends: terminations,
          ...(run.cable_stock_id ? { cable_id: run.cable_stock_id } : {}),
        }),
      ),
    ];
  };
  const arrays = topology.pv_arrays ?? (topology.pv_array ? [topology.pv_array] : []);
  return [
    ...[...dc.values()].flatMap(describe),
    ...(topology.storage_assembly?.strings ?? []).flatMap((string) =>
      string.wires.map(({ id, from, to, leg, cable_id }) => ({
        id,
        owner_id: string.id,
        edge_ids: [],
        conductor: from.conductor,
        leg,
        ends: [from, to],
        cable_id,
      })),
    ),
    ...arrays.flatMap((array) =>
      array.strings.flatMap((string) =>
        string.wires.map(({ id, from, to, leg, cable_id, connector_assembly }) => ({
          id,
          owner_id: string.id,
          edge_ids: [],
          conductor: from.conductor,
          leg,
          ends: [from, to],
          cable_id,
          ...(connector_assembly ? { factory_assembly_id: connector_assembly.instance_id } : {}),
        })),
      ),
    ),
    ...(topology.ac_system?.leads ?? []).map(({ id, conductor, from, to, leg, cable_id }) => ({
      id,
      owner_id: id.slice(0, id.lastIndexOf('.')),
      edge_ids: [],
      conductor,
      leg,
      ends: [from, to],
      cable_id,
    })),
  ];
}

const terminationKey = (conductor: string, endpoint: string) =>
  JSON.stringify([conductor, endpoint]);

export function evaluatePracticalConnections(
  context: InstalledSystemContext,
  plan: ProposedInstallation,
  publications: ReadonlyMap<string, EquipmentInstallationPublication | undefined>,
  record: RecordPracticalFinding,
) {
  const conductors = byKey(fittedConnectionViews(context), ({ id }) => id, 'physical conductor');
  const routes = byKey(plan.routes, ({ conductor_id }) => conductor_id, 'proposed conductor route');
  const locationIds = new Set(plan.locations.map(({ id }) => id));
  const placed = new Map(
    plan.placements.map(({ instance_id, location_id }) => [instance_id, location_id]),
  );
  const terminals = byKey(
    plan.terminations,
    (term) => terminationKey(term.conductor_id, term.endpoint_id),
    'proposed termination',
  );
  const anchors = byKey(
    context.topology.source_protection?.physical_endpoints ?? [],
    ({ endpoint_id }) => endpoint_id,
    'physical endpoint',
  );
  const external = byKey(
    context.topology.source_protection?.external_source_bindings ?? [],
    ({ domain_id }) => domain_id,
    'physical source endpoint',
  );
  const owner = (endpoint: string) =>
    storagePhysicalBinding(
      context,
      anchors.get(endpoint)?.binding_id ?? external.get(endpoint)?.binding_id ?? endpoint,
    )?.instance_id ?? endpoint;
  for (const id of routes.keys())
    if (!conductors.has(id))
      record(
        'connection',
        id,
        'route_identity',
        'blocked',
        'The route does not identify a conductor in the actual fit.',
      );

  const bundles = new Map<string, string[]>();
  for (const route of routes.values()) {
    if (!route.bundle_id) continue;
    const peers = bundles.get(route.bundle_id) ?? [];
    peers.push(route.conductor_id);
    bundles.set(route.bundle_id, peers);
  }
  const used = new Set<string>();
  const rows = [...conductors.values()].map((conductor) => {
    const { id, leg } = conductor;
    const route = routes.get(id);
    const authorized = route && projectWitness(context, route.assumption_id);
    const proposal =
      authorized && route.length.kind !== 'unestablished' ? route.length.one_way_m : undefined;
    const installedMatches =
      proposal === leg.length_m &&
      (route?.ambient_c === undefined || route.ambient_c === leg.thermal?.ambient_c) &&
      (route?.routing === undefined || route.routing === leg.thermal?.routing) &&
      (route?.bundle_size === undefined || route.bundle_size === leg.thermal?.bundle_size) &&
      (route?.environment === undefined ||
        route.environment === leg.thermal?.ampacity_correction?.installed.environment) &&
      (route?.current_carrying_count === undefined ||
        route.current_carrying_count ===
          leg.thermal?.ampacity_correction?.installed.current_carrying_conductors) &&
      (route?.conductor_temperature_c === undefined ||
        route.conductor_temperature_c === leg.conductor_temperature_c);
    const grouping = route?.bundle_id ? bundles.get(route.bundle_id) : undefined;
    const groupMatches = grouping === undefined || grouping.length === route?.bundle_size;
    const endpointLocations = conductor.ends.map(({ endpoint_id }) =>
      placed.get(owner(endpoint_id)),
    );
    const locatedEndpoints =
      endpointLocations.length === 2 && endpointLocations.every((place) => place !== undefined);
    const endpointsAgree = endpointLocations.every(
      (place) => place !== undefined && route?.location_ids.includes(place),
    );
    const routeStatus =
      proposal === undefined || !route?.location_ids.length || !locatedEndpoints
        ? 'unresolved'
        : installedMatches &&
            groupMatches &&
            endpointsAgree &&
            route.location_ids.every((location) => locationIds.has(location))
          ? 'satisfied'
          : 'blocked';
    record(
      'connection',
      id,
      'route',
      routeStatus,
      'The proposed or measured one-way route must agree with the independently evaluated conductor and its declared grouping, environment and locations.',
    );
    if (authorized && route.length.kind === 'measured' && !installedMatches)
      context.decide(
        'measured-route:' + id,
        'blocked',
        'measured_route_conflicts_with_fit',
        'An independently measured route differs from the conductor used for the fitted electrical result.',
        {
          conductor_id: id,
          fitted_length_m: leg.length_m,
          declared_length_m: route.length.one_way_m,
        },
        [],
        [route.assumption_id],
      );
    if (conductor.ends.length !== 2)
      record(
        'connection',
        id,
        'endpoints',
        'unresolved',
        'Two independently identified physical end terminations are required.',
      );
    const endpoints = conductor.ends.map((termination) => {
      const instanceId = owner(termination.endpoint_id);
      const product = context.instances.has(instanceId)
        ? context.componentFor(instanceId)
        : undefined;
      const point = product?.connection_points?.find(({ id }) => id === termination.point_id);
      const authorities =
        publications
          .get(instanceId)
          ?.terminations?.filter(({ point_id }) => point_id === termination.point_id) ?? [];
      const requirements = authorities.length === 1 ? authorities[0] : undefined;
      const key = terminationKey(id, termination.endpoint_id);
      const proposed = terminals.get(key);
      if (proposed) used.add(key);
      const rating =
        context.currentTerminalRatings && product && point
          ? context.qualifyTerminal(
              product,
              `connection_points.${point.id}.termination_rating`,
              point.termination_rating,
              leg.thermal && projectWitness(context, leg.thermal.assumption_id)
                ? leg.thermal.ambient_c
                : undefined,
            )?.rating
          : product &&
            point &&
            context.consume(
              product,
              'connection_points.' + point.id + '.termination_rating',
              acTerminalRating(product, point),
              [],
            );
      const subject = id + ':' + termination.endpoint_id;
      const match = proposed && proposed.point_id === termination.point_id;
      record(
        'connection',
        subject,
        'termination',
        !point || !requirements || !proposed
          ? 'unresolved'
          : match && requirements.permitted_terminations.includes(proposed.construction)
            ? 'satisfied'
            : 'blocked',
        'The proposed terminal construction must match the exact fitted point and its independently permitted termination.',
      );
      if (requirements?.mating_families)
        record(
          'connection',
          subject,
          'mating',
          !proposed?.mating_family
            ? 'unresolved'
            : requirements.mating_families.includes(proposed.mating_family) &&
                termination.mating_family === proposed.mating_family &&
                termination.mating_verified === true
              ? 'satisfied'
              : 'blocked',
          'The proposed mating family must be independently supported and agree with the actual fitted connection.',
        );
      if (rating?.torque_nm && requirements?.torque_applicability !== 'not_applicable')
        record(
          'connection',
          subject,
          'torque',
          termination.torque_nm === undefined
            ? 'unresolved'
            : termination.torque_nm >= rating.torque_nm.min &&
                termination.torque_nm <= rating.torque_nm.max
              ? 'satisfied'
              : 'blocked',
          'The proposed fastening torque is checked against the applicable published range. Actual torque is a separate commissioning obligation.',
        );
      else if (requirements?.torque_applicability !== 'not_applicable')
        record(
          'connection',
          subject,
          'torque',
          'unresolved',
          'The applicability or value of installation torque is unestablished.',
        );
      if (requirements?.minimum_bend_radius_mm !== undefined)
        record(
          'connection',
          subject,
          'bend_radius',
          !authorized || route.bend_radius_mm === undefined
            ? 'unresolved'
            : route.bend_radius_mm >= requirements.minimum_bend_radius_mm
              ? 'satisfied'
              : 'blocked',
          'The proposed cable entry must meet the independent minimum bend radius.',
        );
      if (requirements?.strain_relief_required)
        record(
          'connection',
          subject,
          'strain_relief',
          !authorized || route.strain_relief === undefined
            ? 'unresolved'
            : route.strain_relief
              ? 'satisfied'
              : 'blocked',
          'The termination requires strain relief at its routed entry.',
        );
      return {
        ...termination,
        instance_id: instanceId,
        point: point ?? null,
        published_terminal_rating: rating ?? null,
        installation_requirements: requirements ?? null,
        proposal: proposed ?? null,
      };
    });
    const resistance_per_m = circuitLegResistance({ ...leg, length_m: 1 }, (id) =>
      projectWitness(context, id),
    );
    return {
      ...conductor,
      endpoints,
      route: route ?? null,
      ...(plan.version === 'proposed-installation.v2' ? { route_status: routeStatus } : {}),
      resistance_ohm_per_m: resistance_per_m ?? null,
    };
  });
  for (const [key, term] of terminals)
    if (!used.has(key))
      record(
        'connection',
        term.conductor_id,
        'unbound_termination:' + term.endpoint_id,
        'blocked',
        'The termination does not bind the exact fitted conductor end.',
      );
  return rows;
}
