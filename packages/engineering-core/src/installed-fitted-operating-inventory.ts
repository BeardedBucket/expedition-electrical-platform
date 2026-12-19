import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { projectWitness } from './circuit-demand-evidence.js';
import { qualifiedAcProfile } from './ac-design-fitting.js';
import {
  applicableDirectionalDuty,
  directionalDcRating,
  directionalInstalledAmbient,
  hasDirectionalScope,
} from './directional-dc-conversion.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { solveFittedDcRadial, type FittedDcRadialInput } from './fitted-operating-losses.js';
import { fittedDemandBinding } from './fitted-route-refinement.js';
import { circuitLegResistance } from './installed-circuit.js';
import type { InstalledPowerEdge, InstalledPowerTopology } from './installed-power-topology.js';
import { maximum, type InstalledSystemContext } from './installed-system-context.js';
import { statusOf } from './nominal-domain-semantics.js';

type Dispatch = NonNullable<InstalledPowerTopology['dc_dispatch']>;
type Fitted = NonNullable<Dispatch['fitted_operating']>;
type Path = Extract<InstalledPowerEdge, { kind: 'power_path' }>;
type Wire = Extract<InstalledPowerEdge, { kind: 'wire' }>;
type RadialResult = ReturnType<typeof solveFittedDcRadial>;
type Solved = Extract<RadialResult, { circuits: object }>;
type ArrayFit = NonNullable<InstalledPowerTopology['pv_array']>;
type BankFit = NonNullable<InstalledPowerTopology['storage_assembly']>;
type StringFit = ArrayFit['strings'][number] | BankFit['strings'][number];

const add = (totals: Map<string, number>, id: string, value: number) =>
  totals.set(id, (totals.get(id) ?? 0) + value);
const rail = (id: string) => id === 'house' || id.startsWith('domain.distribution.');
// The voltage iteration and the meter reconciliation use distinct units.
// This accommodates accumulation across fitted sections and never changes a rating.
const near = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

function routeDuty(context: InstalledSystemContext) {
  const { edges, projectDemands, request } = context;
  const wire = new Map<string, number>();
  const outputs = new Map<string, number>();
  const routePowers = new Map<string, number>();
  const efficiency = new Map<string, number>();
  for (const route of request.requirements.supplies) {
    if (route.required_power_w === undefined) continue;
    let watts = route.required_power_w;
    for (const id of [...route.edge_ids].reverse()) {
      const edge = edges.get(id);
      if (!edge) return;
      if (edge.kind === 'wire') add(wire, id, watts);
      if (edge.kind !== 'power_path' || watts === 0) continue;
      const record = context.componentFor(edge.instance_id);
      const path = record.power_paths?.find((item) => item.id === edge.power_path_id);
      const directional =
        path && context.canUse(record, 'power_paths.' + path.id)
          ? directionalDcRating(record, path)
          : undefined;
      const eta =
        path?.dc_conversion && hasDirectionalScope(path.dc_conversion)
          ? applicableDirectionalDuty(
              directional,
              directionalInstalledAmbient(context, context.conversionPoints.get(id)),
            )?.applicable.efficiency_fraction
          : (directional?.efficiency_fraction ??
            (context.canUse(record, 'efficiency_fraction')
              ? record.efficiency_fraction
              : undefined));
      if (!eta || eta > 1) return;
      add(outputs, id, watts);
      efficiency.set(id, eta);
      watts /= eta;
    }
    routePowers.set(route.id, watts);
  }
  // Installed demand owns useful watts and the selected route owns supply.
  // A witness can neither add a demand nor change the approved coincident list.
  for (const demand of projectDemands.values()) {
    const rows = request.requirements.supplies.filter(({ to }) => to === demand.id);
    if (
      rows.length !== 1 ||
      demand.required_power_w === undefined ||
      rows[0]!.required_power_w !== demand.required_power_w
    )
      return;
  }
  return { wire, outputs, routePowers, efficiency };
}

function exactWiring(context: InstalledSystemContext, wire: ReadonlyMap<string, number>) {
  const { topology, edges } = context;
  const refinements = topology.fitted_route_realization?.segments ?? [];
  const refinedEdgeIds = new Set(refinements.flatMap(({ edge_ids }) => edge_ids));
  const wires = [
    ...topology.edges.filter(
      (edge): edge is Wire => edge.kind === 'wire' && !refinedEdgeIds.has(edge.id),
    ),
    ...refinements.map((part): Wire => ({
      id: part.wire_edge_id,
      kind: 'wire',
      from: part.from,
      to: part.to,
    })),
  ];
  const groups = new Map<string, Wire[]>();
  const representedArrays = [
    ...(topology.pv_arrays ?? []),
    ...(topology.pv_array ? [topology.pv_array] : []),
  ];
  const dc = (id: string) => context.endpointDomain(id).kind !== 'ac';
  for (const edge of wires) {
    if (!dc(edge.from) || !dc(edge.to)) continue;
    // The aggregate PV arrow is realized by independently fitted module
    // strings. It is checked at that boundary and does not own a second wire.
    if (
      representedArrays.some(
        (array) => edge.from === array.source_domain_id && edge.to === array.input_binding_id,
      )
    )
      continue;
    const key = JSON.stringify([edge.from, edge.to].sort());
    groups.set(key, [...(groups.get(key) ?? []), edge]);
  }
  const sections = (edge: Wire) =>
    (refinements.find(({ wire_edge_id }) => wire_edge_id === edge.id)?.edge_ids ?? [edge.id]).map(
      (id) => edges.get(id),
    );
  const required = new Map<
    string,
    { views: Wire[]; sections: ReturnType<typeof sections>[]; watts: number }
  >();
  for (const [id, views] of groups) {
    const physical = views.map(sections);
    const watts = physical.reduce((sum, list, index) => {
      const run = list.find((part) => part?.kind === 'wire');
      return (
        sum + (views[index]!.from === views[0]!.from ? 1 : -1) * (wire.get(run?.id ?? '') ?? 0)
      );
    }, 0);
    const first = views[0]!;
    if (
      watts !== 0 ||
      [first.from, first.to].includes('storage.dc') ||
      (rail(first.from) && rail(first.to))
    )
      required.set(id, { views, sections: physical, watts });
  }
  return required;
}

function checkPhysicalChain(
  members: ReturnType<typeof exactWiring> extends Map<string, infer T> ? T : never,
  edge: FittedDcRadialInput['edges'][number],
) {
  if (
    !members.views.some(
      ({ id, from, to }) => id === edge.id && from === edge.from && to === edge.to,
    )
  )
    return false;
  return members.sections.some((chain) => {
    const exact: (readonly [string, string, string])[] = [];
    let contact: Extract<InstalledPowerEdge, { kind: 'conductive' }> | undefined;
    for (const part of chain) {
      if (!part || part.kind === 'power_path') return false;
      if (part.kind === 'conductive') {
        if (contact) return false;
        contact = part;
      } else {
        exact.push([part.id, contact?.instance_id ?? '', contact?.relationship_id ?? '']);
        contact = undefined;
      }
    }
    return (
      !contact &&
      exact.length === edge.sections.length &&
      exact.every((row, i) => {
        const fitted = edge.sections[i]!;
        return same(row, [
          fitted.run_id ?? '',
          fitted.passive_device?.instance_id ?? '',
          fitted.passive_device?.relationship_id ?? '',
        ]);
      })
    );
  });
}

function stringNetwork(
  context: InstalledSystemContext,
  fit: Fitted,
  strings: readonly StringFit[],
) {
  if (!fit.basis || !strings.length) return;
  const basis = fit.basis;
  const rows = [];
  for (const string of strings) {
    const wireRows = [];
    for (const { leg, from, to } of string.wires) {
      const conductor = circuitLegResistance(leg, (id) => projectWitness(context, id));
      const ampacity = correctedConductorAmpacity(leg, (id) => projectWitness(context, id));
      const contact = [from, to].map((term) =>
        basis.field_contacts.filter(
          (row) =>
            term.mating_verified &&
            row.mating_family === term.mating_family &&
            row.material === leg.material,
        ),
      );
      const caps = [from, to].map((term) => {
        const binding = context.bindings.get(term.endpoint_id);
        const instance = binding?.instance_id ?? term.endpoint_id;
        const record = context.instances.has(instance) && context.componentFor(instance);
        const point = record && record.connection_points?.find(({ id }) => id === term.point_id);
        if (!record || !point) return;
        if (!context.currentTerminalRatings) return point.termination_rating?.continuous_a;
        const ambient =
          leg.thermal && projectWitness(context, leg.thermal.assumption_id)
            ? leg.thermal.ambient_c
            : undefined;
        return context.qualifyTerminal(
          record,
          `connection_points.${point.id}.termination_rating`,
          point.termination_rating,
          ambient,
        )?.rating.continuous_a;
      });
      if (
        conductor === undefined ||
        ampacity === undefined ||
        !leg.thermal ||
        !projectWitness(context, leg.thermal.assumption_id) ||
        contact.some((hits) => hits.length !== 1) ||
        caps.some((cap) => typeof cap !== 'number')
      )
        return;
      const contacts = contact.reduce((sum, hits) => sum + hits[0]!.resistance_ohm, 0);
      wireRows.push({
        resistance: conductor + contacts,
        capacity: Math.min(ampacity, ...(caps as number[])),
      });
    }
    const protector = string.protector;
    const passive =
      protector &&
      basis.passive_contacts?.filter(
        (row) =>
          row.component_id === context.componentFor(protector.instance_id).id &&
          row.relationship_id === protector.relationship_id,
      );
    if (protector && passive?.length !== 1) return;
    const resistance = wireRows.reduce(
      (sum, row) => sum + row.resistance,
      passive?.[0]?.resistance_ohm ?? 0,
    );
    if (!(resistance > 0) || !wireRows.length) return;
    rows.push({ resistance, capacity: Math.min(...wireRows.map(({ capacity }) => capacity)) });
  }
  const resistance = 1 / rows.reduce((sum, row) => sum + 1 / row.resistance, 0);
  return { resistance, rows };
}

function expectedTerminal(context: InstalledSystemContext, fit: Fitted, id: string, watts: number) {
  const demand = context.projectDemands.get(id);
  const load =
    demand &&
    fit.basis?.dc_loads?.find(({ load_id }) => load_id === demand.provenance.requirement_id);
  const binding = fittedDemandBinding(context, id) ?? context.bindings.get(id);
  const component = binding && context.componentFor(binding.instance_id);
  const port =
    binding && component && context.canUse(component, 'ports.' + binding.port_id)
      ? context.getPort(binding)
      : undefined;
  const rating = port?.voltage_v;
  const ranges = port?.circuit_operating_envelopes?.filter(
    (range) =>
      range.use === (watts > 0 ? 'load' : 'source') && !range.additional_conditions?.length,
  );
  const voltage =
    load?.voltage_v ??
    (rating && typeof rating === 'object'
      ? rating
      : ranges?.length === 1
        ? ranges[0]!.voltage_v
        : undefined);
  if (!voltage || (demand && !load)) return;
  const nominal = context.endpointDomain(id).nominal_voltage_v;
  if (load?.behaviour === 'constant_current' && !nominal) return;
  return {
    voltage,
    behaviour: load?.behaviour ?? 'constant_power',
    value: load?.behaviour === 'constant_current' ? watts / nominal! : watts,
    currentMax: maximum(port?.current_a),
    powerMax: maximum(port?.power_w),
  };
}

function checkPvInputs(
  context: InstalledSystemContext,
  fit: Fitted,
  paths: readonly Path[],
  duty: NonNullable<ReturnType<typeof routeDuty>>,
  expected: Map<string, { terminal_w: number; resource_w: number }>,
): PassportStatus {
  const arrays = [
    ...(context.topology.pv_arrays ?? []),
    ...(context.topology.pv_array ? [context.topology.pv_array] : []),
  ];
  for (const array of arrays) {
    const path = paths.find(
      ({ from, instance_id }) =>
        from === array.input_binding_id && instance_id === array.controller_instance_id,
    );
    const output = path && duty.outputs.get(path.id);
    if (!output || !path) continue;
    const scope = fit.basis?.pv_generation?.filter(
      ({ array_id }) => 'domain.source.' + array_id === array.source_domain_id,
    );
    const eta = duty.efficiency.get(path.id);
    const network = stringNetwork(context, fit, array.strings);
    if (scope?.length !== 1 || !eta || !network) return 'unresolved';
    const measurement = scope[0]!;
    const terminal = output / eta;
    const discriminant = measurement.sending_voltage_v ** 2 - 4 * network.resistance * terminal;
    if (discriminant < 0) return 'blocked';
    const receiving = (measurement.sending_voltage_v + Math.sqrt(discriminant)) / 2;
    const current = terminal / receiving;
    const resource = measurement.sending_voltage_v * current;
    const source = context.request.requirements.operating_point?.external_supplies.find(
      ({ domain_id }) => domain_id === array.source_domain_id,
    );
    if (!source || !projectWitness(context, source.assumption_id)) return 'unresolved';
    if (
      receiving < measurement.minimum_controller_voltage_v ||
      receiving > measurement.maximum_controller_voltage_v ||
      measurement.sending_voltage_v - receiving > array.maximum_string_drop_v ||
      (source.power_limit_w !== undefined &&
        resource > source.power_limit_w &&
        !near(resource, source.power_limit_w)) ||
      (source.current_limit_a !== undefined && current > source.current_limit_a) ||
      network.rows.some((row) => (current * network.resistance) / row.resistance > row.capacity)
    )
      return 'blocked';
    expected.set(array.source_domain_id, { terminal_w: terminal, resource_w: resource });
  }
  return 'satisfied';
}

/** The existing radial engine solves the submitted network. The installed
 * route, terminal and source inventory independently establish its boundary
 * conditions and the complete physical sections it has to contain. */
export function checkFittedOperatingInventory(
  context: InstalledSystemContext,
  dispatch: Dispatch,
  fit: Fitted,
  domains: readonly FittedDcRadialInput[],
  solved: readonly RadialResult[],
  finding: (issue: string) => void,
): PassportStatus {
  const fail = (issue: string, status: PassportStatus = 'blocked') => {
    finding(issue);
    return status;
  };
  const duty = routeDuty(context);
  if (!duty || !context.request.requirements.operating_point || !fit.sources)
    return fail('unestablished routed demand or source inventory', 'unresolved');
  const physical = exactWiring(context, duty.wire);
  const sharedWireViews = context.topology.shared_dc_cables ?? [];
  const terminal = new Map<string, number>();
  const paths = context.topology.edges.filter((edge): edge is Path => edge.kind === 'power_path');
  const results = new Map<string, Solved>();
  const vertexOwner = new Set<string>();
  for (const [i, domain] of domains.entries()) {
    const found = solved[i]!;
    if (!found.circuits || !found.terminals) return fail('radial operating solution', found.status);
    const vertices = new Set(domain.edges.flatMap(({ from, to }) => [from, to]));
    if (!vertices.has(domain.root.id) || [...vertices].some((id) => vertexOwner.has(id)))
      return fail('radial voltage domains must partition the connected fitted conductors');
    for (const vertex of vertices) vertexOwner.add(vertex);
    const external = context.request.requirements.operating_point.external_supplies
      .filter(({ domain_id }) => vertices.has(domain_id))
      .map(({ domain_id }) => domain_id);
    const references = vertices.has('storage.dc')
      ? ['storage.dc']
      : external.length
        ? external
        : [
            ...new Set(
              paths
                .filter(({ id, to }) => vertices.has(to) && duty.outputs.has(id))
                .map(({ to }) => to),
            ),
          ];
    if (!references.length)
      return fail('unestablished fitted island voltage reference', 'unresolved');
    if (references.length !== 1 || references[0] !== domain.root.id)
      return fail('incorrect fitted island voltage reference at ' + domain.root.id);
    results.set(domain.root.id, found);
    for (const edge of domain.edges) {
      const id = JSON.stringify([edge.from, edge.to].sort());
      const required = physical.get(id);
      if (!required || !checkPhysicalChain(required, edge))
        return fail('incorrect physical chain at ' + edge.id);
      if (
        required.views.length > 1 &&
        !sharedWireViews.some(({ wire_edge_ids }) =>
          same([...wire_edge_ids].sort(), required.views.map(({ id }) => id).sort()),
        )
      )
        return fail('unestablished reciprocal conductor ownership at ' + edge.id, 'unresolved');
      physical.delete(id);
      const view = required.views[0]!;
      add(terminal, view.from, -required.watts);
      add(terminal, view.to, required.watts);
    }
  }
  if (physical.size)
    return fail(
      'missing required physical chains ' +
        [...physical.values()].map(({ views }) => views[0]!.id).join(', '),
    );

  const bankResult = results.get('storage.dc');
  if (!bankResult) return fail('missing storage rail solution');
  const bankVoltage = context.endpointDomain('storage.dc').nominal_voltage_v;
  if (!bankVoltage) return fail('unestablished battery terminal voltage', 'unresolved');
  const rootCurrent = bankResult.root_w / bankResult.replay_input.root.voltage_v;
  const assembly = context.topology.storage_assembly;
  let expectedRail = bankVoltage;
  if (assembly) {
    const active = assembly.strings.filter(({ id }) =>
      assembly.point.active_string_ids.includes(id),
    );
    if (active.length > 1 && fit.basis?.matched_storage_voltage !== 'confirmed')
      return fail('unestablished matched battery string voltage', 'unresolved');
    if (assembly.point.terminal_voltage_v !== bankVoltage)
      return fail('battery terminal voltage disagrees with its installed domain');
    const network = stringNetwork(context, fit, active);
    if (!network) return fail('unestablished fitted active storage string network', 'unresolved');
    expectedRail -= rootCurrent * network.resistance;
    const share = active.length === 1 ? 1 : assembly.point.maximum_string_fraction;
    if (share === undefined) return fail('unestablished fitted string share', 'unresolved');
    if (
      Math.abs(bankVoltage - expectedRail) > assembly.maximum_string_drop_v ||
      network.rows.some(
        (row) =>
          network.resistance / row.resistance > share ||
          (Math.abs(rootCurrent) * network.resistance) / row.resistance > row.capacity,
      )
    )
      return fail('active storage exceeds its installed string duty');
  }
  if (!near(bankResult.replay_input.root.voltage_v, expectedRail))
    return fail('incorrect fitted storage rail voltage');

  const sources = new Map<string, { terminal_w: number; resource_w: number }>();
  for (const path of paths) {
    const output = results.get(path.to);
    if (!output || output.root_w <= 0) continue;
    const eta = duty.efficiency.get(path.id);
    if (!eta)
      return fail('unestablished applicable conversion efficiency at ' + path.id, 'unresolved');
    add(terminal, path.from, (output.root_w - (duty.outputs.get(path.id) ?? 0)) / eta);
  }
  for (const domain of domains) {
    const root = domain.root.id;
    if (root !== 'storage.dc') {
      const nominal = context.endpointDomain(root).nominal_voltage_v;
      if (!nominal) return fail('unestablished voltage reference at ' + root, 'unresolved');
      if (!near(domain.root.voltage_v, nominal))
        return fail('incorrect voltage reference at ' + root);
      const point = context.request.requirements.operating_point.external_supplies.find(
        ({ domain_id }) => domain_id === root,
      );
      const converter = paths.find(
        (path) => path.from !== root && domain.nodes.some(({ id }) => id === path.from),
      );
      if (point) {
        if (!projectWitness(context, point.assumption_id) || !converter)
          return fail('unestablished source route at ' + root, 'unresolved');
        if (!near(point.voltage_v, nominal))
          return fail('source voltage contradicts its domain at ' + root);
        const power = results.get(root)!.root_w;
        const useful = results
          .get(root)!
          .terminals.find(({ id }) => id === converter.from)?.power_w;
        if (useful === undefined)
          return fail('unestablished actual conversion input at ' + root, 'unresolved');
        if (
          (point.power_limit_w !== undefined &&
            power > point.power_limit_w &&
            !near(power, point.power_limit_w)) ||
          (point.current_limit_a !== undefined && power / nominal > point.current_limit_a)
        )
          return fail('available source resource limit at ' + root);
        sources.set(root, { terminal_w: useful, resource_w: power });
      } else if (!paths.some(({ to }) => to === root))
        return fail('unexpected source or regulated reference at ' + root);
    }
    const connected = new Set(domain.edges.flatMap(({ from, to }) => [from, to]));
    const expected = [...connected].filter(
      (id) =>
        id !== root &&
        !(root === 'storage.dc' && id === 'house') &&
        Math.abs(terminal.get(id) ?? 0) > Number.EPSILON * Math.max(1, dispatch.requested_load_w),
    );
    if (!same(expected.sort(), domain.nodes.map(({ id }) => id).sort()))
      return fail('incomplete terminal inventory at ' + root);
    for (const { id, demand, current_max_a, power_max_w } of domain.nodes) {
      const contract = expectedTerminal(context, fit, id, terminal.get(id)!);
      if (!contract)
        return fail('unestablished terminal operating contract at ' + id, 'unresolved');
      if (
        contract.behaviour !== demand.behaviour ||
        !near(contract.value, demand.value) ||
        contract.voltage.min !== demand.voltage_v.min ||
        contract.voltage.max !== demand.voltage_v.max ||
        contract.currentMax !== current_max_a ||
        contract.powerMax !== power_max_w
      )
        return fail('terminal duty or rating differs from exact installed contract at ' + id);
    }
  }
  const ac = context.topology.ac_system;
  if (ac) {
    const combined = ac.arrangement === 'combined';
    const houseTerminals = bankResult.terminals;
    const interval = ac.fitted_operating?.scheduled_event;
    const check = (role: string) => ({
      terminal: houseTerminals.find(({ id }) => id === role + '.dc'),
      profile: context.instances.has(role)
        ? qualifiedAcProfile(context.componentFor(role))
        : undefined,
    });
    if (ac.flow.charger_output_w > 0) {
      const { terminal, profile } = check(combined ? 'ac.combined' : 'ac.charger');
      const charger = profile?.charging;
      if (!terminal || !charger)
        return fail('unestablished fitted charger DC output', 'unresolved');
      if (
        !near(-terminal.power_w, ac.flow.charger_output_w) ||
        -terminal.current_a >
          Math.min(charger.maximum_output_a, ac.requirements.maximum_charging_a) ||
        -terminal.power_w > charger.maximum_output_w ||
        terminal.voltage_v < charger.dc_voltage_v.min ||
        terminal.voltage_v > charger.dc_voltage_v.max
      )
        return fail('actual fitted charger DC terminal duty');
    }
    const requestedInverters = ac.flow.coordinated_inverters?.map(
      ({ equipment_id, dc_input_w }) => ({ equipment_id, dc_input_w }),
    ) ?? [
      {
        equipment_id: combined ? 'ac.combined' : 'ac.inverter',
        dc_input_w: ac.flow.inverter_input_w,
      },
    ];
    for (const { equipment_id, dc_input_w } of requestedInverters) {
      if (dc_input_w <= 0) continue;
      const { terminal, profile } = check(equipment_id);
      const inverter = profile?.inversion;
      const timed = interval?.status === 'satisfied' ? inverter?.timed_dc : undefined;
      const voltage = timed?.voltage_v ?? inverter?.dc_voltage_v;
      if (!terminal || !inverter || !voltage || (interval?.status === 'satisfied' && !timed))
        return fail('unestablished fitted inverter DC input', 'unresolved');
      if (
        !near(terminal.power_w, dc_input_w) ||
        terminal.current_a > (timed?.maximum_input_a ?? inverter.maximum_dc_a) ||
        terminal.voltage_v < voltage.min ||
        terminal.voltage_v > voltage.max
      )
        return fail('actual fitted inverter DC terminal duty');
    }
  }
  const pv = checkPvInputs(context, fit, paths, duty, sources);
  if (pv !== 'satisfied') return fail('PV string resource-to-controller reconciliation', pv);
  if (
    fit.sources.length !== sources.size ||
    new Set(fit.sources.map(({ domain_id }) => domain_id)).size !== sources.size ||
    fit.sources.some((source) => {
      const exact = sources.get(source.domain_id);
      return (
        !exact ||
        !near(exact.terminal_w, source.terminal_w) ||
        !near(exact.resource_w, source.resource_w)
      );
    })
  )
    return fail('source input and resource power do not reconcile');

  const house = context.request.requirements.house_domain_id ?? 'house';
  const supplies = context.request.requirements.supplies.filter(
    ({ required_power_w }) => required_power_w !== undefined,
  );
  const outgoing = supplies
    .filter(({ from }) => from === house)
    .reduce((sum, route) => sum + duty.routePowers.get(route.id)!, 0);
  const incoming = supplies
    .filter(({ to }) => to === house)
    .reduce((sum, route) => sum + route.required_power_w!, 0);
  const terminalPower = rootCurrent * bankVoltage;
  const adjustment = terminalPower + incoming - outgoing;
  if (
    (dispatch.delivered_load_w === dispatch.requested_load_w &&
      !near(rootCurrent, dispatch.storage_current_a)) ||
    !near(adjustment, fit.house_adjustment_w)
  )
    return fail('unsupported house power adjustment or storage dispatch current');
  return statusOf(solved.map(({ status }) => status));
}
