import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import { calculateConductor, conversionPowerToCurrent } from './calculations.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { ChooseDesignOption } from './dc-system-design-search.js';
import { checkDcAttachments } from './dc-system-design-attachments.js';
import type { DcDesignInput, DcDemandCase, DcDesignCable } from './dc-system-design-contracts.js';
import type {
  InstalledCircuitWitness,
  FittedConductorRun,
  Termination,
} from './installed-circuit.js';
import type { InstalledPowerBinding, InstalledPowerEdge } from './installed-power-topology.js';
import type { InstalledReturnLink } from './installed-return-path.js';
import type { FittedWiringHandoff, bindProductSelection } from './product-selection-handoff.js';
import type { ProductSelectionResult } from './product-selection.js';
import { rankDiscreteProtection } from './discrete-protection-selection.js';

type Wire = Extract<InstalledPowerEdge, { kind: 'wire' }>;
type Bound = ReturnType<typeof bindProductSelection>;
type Endpoint = {
  binding: InstalledPowerBinding;
  record: ComponentLibraryRecord;
};
type Lead = {
  wire: Wire;
  watts: number;
  current_a: number;
  design_current_a: number;
  design_drop_v: number | null;
  voltage_v: number;
  length_m: number;
  return_length_m: number;
  cable: DcDesignCable;
  drop_v: number | null;
  adequate?: boolean;
};
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function voltageFits(
  value: number | { min: number; max: number } | null | undefined,
  volts: number,
) {
  return typeof value === 'number'
    ? value === volts
    : value != null && value.min <= volts && value.max >= volts;
}

function pair(endpoint: Endpoint, conductor: 'positive' | 'negative') {
  const model = endpoint.record.physical_connection_model;
  const group = model?.groups.find((r) => r.port_id === endpoint.binding.port_id);
  const terminals =
    model?.terminals.filter(
      (r) => group?.terminal_ids.includes(r.point_id) && r.conductor === conductor,
    ) ?? [];
  return endpoint.record.connection_points?.find((point) =>
    terminals.some((terminal) => terminal.point_id === point.id),
  );
}

function attachment(
  endpoint: Endpoint,
  physicalId: string,
  conductor: 'positive' | 'negative',
  cable: DcDesignCable,
  volts: number,
  current: number,
  ambient: number,
): Termination {
  const point = pair(endpoint, conductor);
  const rating = point?.termination_rating;
  const leg = cable.cable;
  const applicable =
    rating &&
    hasCurrentCanonicalVerification(endpoint.record) &&
    rating.domain === 'dc' &&
    voltageFits(rating.area_mm2, leg.area_mm2) &&
    voltageFits(rating.ambient_c, ambient) &&
    rating.materials?.includes(leg.material) &&
    rating.insulation_types?.includes(leg.insulation_type) &&
    rating.working_voltage_v !== undefined &&
    volts <= rating.working_voltage_v &&
    rating.continuous_a !== undefined &&
    current <= rating.continuous_a &&
    rating.rating_temperature_c !== undefined &&
    leg.thermal?.terminal_temperature_basis_c === rating.rating_temperature_c &&
    rating.mating_family &&
    rating.torque_nm;
  return {
    endpoint_id: physicalId,
    conductor,
    ...(point ? { point_id: point.id } : {}),
    ...(applicable
      ? {
          torque_nm: (rating.torque_nm!.min + rating.torque_nm!.max) / 2,
          mating_family: rating.mating_family!,
          mating_verified: true,
        }
      : {}),
  };
}

function proposeLead(
  wire: Wire,
  watts: number,
  volts: number,
  length_m: number,
  cables: readonly DcDesignCable[],
  basis: DcDesignInput['installation'],
  minimumProtectedCurrent: number,
  from: Endpoint | undefined,
  to: Endpoint | undefined,
  choose: ChooseDesignOption,
  return_length_m = length_m,
): Lead {
  const candidates = cables.map((cable) => {
    const leg = cable.cable;
    const thermal = leg.thermal;
    const resistance = leg.resistance;
    const current_a = watts / volts;
    const design_current_a = watts / (volts - basis.maximum_drop_v);
    const drop =
      resistance && leg.conductor_temperature_c !== undefined
        ? calculateConductor({
            currentA: current_a,
            nominalVoltageV: volts,
            oneWayLengthM: length_m + return_length_m,
            roundTrip: false,
            resistanceOhmPerM:
              (resistance.resistivity_ohm_mm2_per_m / leg.area_mm2) *
              (1 +
                resistance.temperature_coefficient_per_c *
                  (leg.conductor_temperature_c - resistance.reference_temperature_c)),
          })
        : undefined;
    const drop_v = drop?.ok ? drop.value.voltageDropV : null;
    const design_drop_v = drop?.ok ? design_current_a * drop.value.resistanceOhm : null;
    const fit =
      from &&
      to &&
      [from, to].every(
        (side) =>
          attachment(
            side,
            side.binding.id,
            'positive',
            cable,
            volts,
            design_current_a,
            basis.ambient_c,
          ).mating_verified,
      );
    const checks = [
      thermal && thermal.ampacity_a >= Math.max(design_current_a, minimumProtectedCurrent),
      leg.insulation_voltage_v === undefined ? undefined : leg.insulation_voltage_v >= volts,
      design_drop_v === null ? undefined : design_drop_v <= basis.maximum_drop_v,
    ];
    // An absent fault premise cannot hide a known deficiency or make an
    // undersized cable preferable to a candidate with adequate known limits.
    const adequate = checks.includes(false)
      ? false
      : checks.every((check) => check === true) && fit === true && basis.fault
        ? true
        : undefined;
    return {
      wire,
      watts,
      current_a,
      design_current_a,
      design_drop_v,
      voltage_v: volts,
      length_m,
      return_length_m,
      cable,
      drop_v,
      ...(adequate === undefined ? {} : { adequate }),
    };
  });
  const rank = (fit: boolean | undefined) => (fit === true ? 0 : fit === undefined ? 1 : 2);
  candidates.sort(
    (a, b) =>
      rank(a.adequate) - rank(b.adequate) ||
      a.cable.cable.area_mm2 - b.cable.cable.area_mm2 ||
      order(a.cable.id, b.cable.id),
  );
  const viable = candidates.filter((candidate) => candidate.adequate !== false);
  return choose(
    'cable:' + wire.id,
    viable.length ? viable : candidates.slice(0, 1),
    (candidate) => candidate.cable.id,
  )!;
}

function wirePeaks(input: DcDesignInput, bound: Bound, cases: readonly DcDemandCase[]) {
  const graph = bound.input.architecture.power_topology;
  const binding = new Map(graph.bindings.map((b) => [b.id, b]));
  const instances = bound.input.architecture.installation.component_instances ?? [];
  const edges = new Map(graph.edges.map((e) => [e.id, e]));
  const peaks = new Map<string, number>();
  const flows: Map<string, number>[] = [];
  for (const point of cases) {
    const totals = new Map<string, number>();
    for (const route of bound.input.requirements.supplies) {
      const load = input.loads.find((r) => route.to === 'demand.' + r.id);
      let watts = load && point.active_load_ids.includes(load.id) ? load.running_power_w : 0;
      if (route.id === 'charge.' + input.source.id) watts = point.charge_output_w;
      if (route.id === 'storage.charge' || route.id === 'storage.supply') {
        // Both directed views share the same proposed physical battery pair.
        const bank = graph.domains.find((d) => d.id === 'house')!.nominal_voltage_v!;
        watts =
          Math.max(
            0,
            route.id === 'storage.supply' ? point.battery_current_a : -point.battery_current_a,
          ) * bank;
      }
      for (const id of [...route.edge_ids].reverse()) {
        const edge = edges.get(id)!;
        if (edge.kind === 'wire') totals.set(id, (totals.get(id) ?? 0) + watts);
        if (edge.kind === 'power_path') {
          const record = bound.catalog.find(
            (r) => r.id === instances.find((i) => i.id === edge.instance_id)?.component_id,
          );
          const efficiency = record?.efficiency_fraction;
          const volts = graph.domains.find(
            (d) => d.id === binding.get(edge.from)?.domain_id,
          )?.nominal_voltage_v;
          if (typeof efficiency !== 'number' || volts === undefined) return;
          const conversion = conversionPowerToCurrent({
            powerW: watts,
            voltageV: volts,
            efficiency,
          });
          if (!conversion.ok) return;
          watts = conversion.value.inputPowerW;
        }
      }
    }
    for (const [id, watts] of totals) peaks.set(id, Math.max(peaks.get(id) ?? 0, watts));
    flows.push(totals);
  }
  return { peaks, flows };
}

function breakerOptions(
  catalog: readonly ComponentLibraryRecord[],
  volts: number,
  ambient: number,
) {
  return catalog
    .flatMap((record) => {
      const protection = record.circuit_protection;
      if (!hasCurrentCanonicalVerification(record) || protection?.kind !== 'breaker') return [];
      return protection.applications.flatMap((rating) => {
        const map = rating.breaker;
        if (
          rating.domain !== 'dc' ||
          rating.use !== 'primary' ||
          !map ||
          map.poles_in_series !== 1 ||
          (map.polarity !== undefined && map.polarity !== 'positive') ||
          !voltageFits(rating.ambient_c, ambient) ||
          rating.working_voltage_v < volts
        )
          return [];
        const instance = record.protection?.instances.find(
          (r) => r.id === protection.protection_id,
        );
        const relationship = record.conductive_relationships?.find(
          (r) =>
            instance?.target?.kind === 'conductive_relationship' && r.id === instance.target.id,
        );
        const ports = record.ports?.filter((p) => p.domain === 'dc');
        const line = ports?.find((p) => p.id === map.line_port_id);
        const load = ports?.find((p) => p.id !== line?.id);
        return relationship && line && load && ports?.length === 2
          ? [{ record, rating, line: line.id, load: load.id, relationship_id: relationship.id }]
          : [];
      });
    })
    .sort(
      (a, b) => a.rating.continuous_a - b.rating.continuous_a || order(a.record.id, b.record.id),
    );
}

function emitRun(
  lead: Lead,
  from: Endpoint | undefined,
  to: Endpoint | undefined,
  basis: DcDesignInput['installation'],
  returnFrom = from,
  returnTo = to,
): { run: FittedConductorRun; returnLink?: InstalledReturnLink } {
  const leg = { ...lead.cable.cable, length_m: lead.length_m };
  const ends = [
    [lead.wire.from, from],
    [lead.wire.to, to],
  ] as const;
  const terminations = ends.flatMap(([id, endpoint]) =>
    endpoint
      ? [
          attachment(
            endpoint,
            id,
            'positive',
            lead.cable,
            lead.voltage_v,
            lead.design_current_a,
            basis.ambient_c,
          ),
        ]
      : [],
  );
  const fromId = returnFrom?.binding.id,
    toId = returnTo?.binding.id;
  const id = 'return.' + lead.wire.id;
  const run = {
    wire_edge_id: lead.wire.id,
    outgoing: leg,
    return_leg: { ...leg, length_m: lead.return_length_m },
    terminations,
    return_basis_id: basis.assumption_id,
  };
  if (!returnFrom || !returnTo || !fromId || !toId || fromId === toId) return { run };
  const returnTerminations = [returnFrom, returnTo].map((p) =>
    attachment(
      p,
      p.binding.id,
      'negative',
      lead.cable,
      lead.voltage_v,
      lead.design_current_a,
      basis.ambient_c,
    ),
  );
  // Actual point fit is qualified by the attachment allocator after all
  // conductors competing for the same positions are known.
  return {
    run: {
      ...run,
      return_endpoints: [fromId, toId],
      return_link_ids: [id],
      return_terminations: returnTerminations,
    },
    returnLink: {
      id,
      from: fromId,
      to: toId,
      potential: 'dc_negative',
      // Continuity asserts the generated conductor in the proposed graph. A
      // completed design still needs field confirmation outside this proof.
      continuity: 'confirmed',
      assumption_id: basis.assumption_id,
      kind: 'conductor',
      conductor_run_id: lead.wire.id,
    },
  };
}

export function fitDcDesign(
  input: DcDesignInput,
  selection: ProductSelectionResult,
  bound: Bound,
  cases: readonly DcDemandCase[],
  choose: ChooseDesignOption,
) {
  const graph = bound.input.architecture.power_topology;
  const requirements = bound.input.requirements;
  const { fault, ...installation } = input.installation;
  const basis = {
    ...installation,
    ...(fault &&
    input.assumptions.some(
      (a) =>
        a.id === installation.combined_fault_basis_id &&
        a.origin === 'project' &&
        a.statement.trim(),
    )
      ? { fault }
      : {}),
  };
  const routed = wirePeaks(input, bound, cases);
  if (!routed) return { issue: 'Circuit demand cannot be propagated through every selected path.' };
  const { peaks, flows } = routed;
  const original = graph.edges.filter((e): e is Wire => e.kind === 'wire');
  const domainIds = new Map(graph.domains.map((d) => [d.id, d]));
  const baseBindings = new Map(graph.bindings.map((b) => [b.id, b]));
  const domain = (id: string) =>
    domainIds.get(
      baseBindings.get(id)?.domain_id ??
        requirements.project_demands?.find((r) => r.id === id)?.domain_id ??
        id,
    )!;
  const instances = bound.input.architecture.installation.component_instances ?? [];
  const endpoints = new Map<string, Endpoint>();
  for (const binding of graph.bindings) {
    const record = input.catalog.find(
      (r) => r.id === instances.find((i) => i.id === binding.instance_id)?.component_id,
    );
    if (record) endpoints.set(binding.id, { binding, record });
  }
  const bindings: InstalledPowerBinding[] = [];
  const fittedInstances: NonNullable<FittedWiringHandoff['component_instances']>[number][] = [];
  const physical_endpoints: { endpoint_id: string; binding_id: string }[] = [];
  const externalDomain = 'domain.source.' + input.source.id;
  const external = input.catalog.find((r) => r.id === input.source.component_id);
  const externalPort = external?.ports?.find(
    (port) =>
      port.domain === 'dc' &&
      port.direction === 'output' &&
      voltageFits(port.voltage_v, input.source.voltage_v) &&
      external.capabilities?.some((c) => c.type === 'generation' && c.port_ids?.includes(port.id)),
  );
  const externalSource =
    external && externalPort
      ? {
          binding: {
            id: 'external.' + input.source.id,
            instance_id: 'external.' + input.source.id,
            port_id: externalPort.id,
            domain_id: externalDomain,
          },
          record: external,
        }
      : undefined;
  if (externalSource) {
    const binding = externalSource.binding;
    bindings.push(binding);
    fittedInstances.push({
      id: binding.instance_id,
      component_id: externalSource.record.id,
      status: 'selected',
    });
    endpoints.set(externalDomain, externalSource);
  }
  const domainsAndLoads = [
    ...graph.domains.filter((d) => !externalSource || d.id !== externalDomain).map((d) => d.id),
    ...(requirements.project_demands ?? []).map((d) => d.id),
  ];
  for (const id of domainsAndLoads) {
    const point = domain(id);
    const panels = [...input.catalog]
      .sort((a, b) => order(a.id, b.id))
      .filter(
        (r) =>
          r.product_role === 'distribution_panel' &&
          hasCurrentCanonicalVerification(r) &&
          r.ports?.some(
            (p) =>
              p.domain === 'dc' &&
              p.direction === 'input' &&
              voltageFits(p.voltage_v, point.nominal_voltage_v!),
          ),
      );
    const record = choose('distribution:' + id, panels, (panel) => panel.id);
    const port = record?.ports?.find(
      (p) =>
        p.domain === 'dc' &&
        p.direction === 'input' &&
        voltageFits(p.voltage_v, point.nominal_voltage_v!),
    );
    if (!record || !port)
      return { issue: 'No exact physical terminal or distribution product for ' + id };
    const instance_id = 'anchor.' + id;
    const binding = { id: instance_id, instance_id, port_id: port.id, domain_id: point.id };
    fittedInstances.push({ id: instance_id, status: 'selected', component_id: record.id });
    bindings.push(binding);
    endpoints.set(id, { binding, record });
    physical_endpoints.push({ endpoint_id: id, binding_id: binding.id });
  }

  const sources = graph.bindings.filter((b) =>
    endpoints.get(b.id)?.record.ports?.some((p) => p.id === b.port_id && p.direction !== 'input'),
  );
  const segments: NonNullable<FittedWiringHandoff['route_refinement']>['segments'][number][] = [];
  const fitted_conductors: FittedConductorRun[] = [],
    return_links: InstalledReturnLink[] = [];
  const connection_verifications: NonNullable<
    FittedWiringHandoff['connection_verifications']
  >[number][] = [];
  const installed_circuits: InstalledCircuitWitness[] = [];
  // Conductive continuity can join generated nominal bus boundaries. A
  // converter path is deliberately absent from this connected component.
  const connected = (start: string, end: string) => {
    const seen = new Set([start]),
      queue = [start];
    for (const node of queue)
      for (const wire of original) {
        const next = wire.from === node ? wire.to : wire.to === node ? wire.from : undefined;
        if (next && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    return seen.has(end);
  };
  const publishedIntegral = [
    ...sources,
    ...(externalSource ? [{ ...externalSource.binding, id: externalDomain }] : []),
  ].flatMap((source) => {
    const r = endpoints.get(source.id)?.record;
    const value = r?.integral_source_protection?.find((p) => p.port_id === source.port_id);
    return value ? [{ source, value }] : [];
  });
  const proposed: (Omit<Lead, 'cable'> & {
    cable_id: string;
    physical_id: string;
    case_currents_a: number[];
  })[] = [];
  const mirrored = original.filter(
    (wire) => [wire.from, wire.to].includes('storage.dc') && [wire.from, wire.to].includes('house'),
  );
  const pairedCable = new Map<string, DcDesignCable>();
  const wirePhysicalId = (wire: Wire) =>
    mirrored.some((mirror) => mirror.id === wire.id) ? 'storage-pair' : wire.id;
  const addLead = (
    lead: Lead,
    from: Endpoint | undefined,
    to: Endpoint | undefined,
    returnFrom = from,
    returnTo = to,
    demandWire = lead.wire,
  ) => {
    const { run, returnLink } = emitRun(lead, from, to, basis, returnFrom, returnTo);
    if (returnLink) return_links.push(returnLink);
    const { cable, ...parameters } = lead;
    proposed.push({
      ...parameters,
      cable_id: cable.id,
      physical_id: wirePhysicalId(lead.wire),
      case_currents_a: flows.map(
        (flow) => (flow.get(demandWire.id) ?? 0) / (lead.voltage_v - basis.maximum_drop_v),
      ),
    });
    return run;
  };

  for (const wire of original) {
    const d = domain(wire.from),
      volts = d.nominal_voltage_v!;
    const mirroredWire = wirePhysicalId(wire) === 'storage-pair';
    const watts = mirroredWire
      ? Math.max(...mirrored.map((mirror) => peaks.get(mirror.id) ?? 0))
      : (peaks.get(wire.id) ?? 0);
    const from = endpoints.get(wire.from),
      to = endpoints.get(wire.to);
    const load = input.loads.find((r) => wire.to === 'demand.' + r.id);
    const length =
      load?.branch_length_m ??
      (wire.to === 'domain.distribution.house'
        ? basis.feeder_length_m
        : wire.from === 'domain.source.' + input.source.id
          ? basis.source_lead_length_m
          : wire.from === 'storage.dc' || wire.to === 'storage.dc'
            ? basis.feeder_length_m
            : basis.converter_lead_length_m);
    const integralFloor = Math.max(
      0,
      ...publishedIntegral
        .filter((p) => connected(p.source.id, wire.from))
        .map(({ value }) => value.protected_conductor_minimum_a),
    );
    const available = load ? breakerOptions(input.catalog, volts, basis.ambient_c) : [];
    const receivingVoltage = volts - basis.maximum_drop_v;
    if (receivingVoltage <= 0)
      return {
        status: 'blocked' as const,
        issue: 'Voltage-drop budget leaves no positive receiving voltage.',
      };
    // At the far end a constant-power load draws more current as voltage
    // falls. Use the declared drop budget before choosing the protector.
    const current = watts / receivingVoltage;
    const cableCeiling = Math.max(
      0,
      ...input.cables.map(({ cable }) => cable.thermal?.ampacity_a ?? 0),
    );
    const screening = rankDiscreteProtection(
      available.map(({ rating }, index) => {
        const fault = basis.fault,
          interruption = rating.interruption;
        const suitable =
          fault &&
          interruption &&
          fault.prospective_a.min >= interruption.prospective_a.min &&
          fault.prospective_a.max <= interruption.prospective_a.max &&
          voltageFits(interruption.voltage_v, volts) &&
          voltageFits(interruption.dc_time_constant_ms, fault.dc_time_constant_ms);
        return {
          id: String(index),
          selected_rating_a: rating.nominal_a ?? rating.continuous_a,
          continuous_required_a: current,
          protected_ceiling_a: cableCeiling || null,
          fitted_status: suitable ? 'satisfied' : fault && interruption ? 'blocked' : 'unresolved',
        };
      }),
    );
    // Screening proposes a part. Full fit, clearing and alternate feeds are
    // independently evaluated on the resulting exact graph. Preserve a known
    // adverse candidate for that evaluation if the inventory has no fit.
    const viable = screening.options.filter((candidate) => candidate.status !== 'blocked');
    const device = choose(
      'protector:' + wire.id,
      (viable.length ? viable : screening.options.slice(0, 1)).map(
        (option) => available[Number(option.id)]!,
      ),
      (option) =>
        JSON.stringify([
          option.record.id,
          option.line,
          option.load,
          option.relationship_id,
          option.rating,
        ]),
    );
    if (!device || !load || length <= basis.source_to_protector_length_m) {
      const reused = mirroredWire ? pairedCable.get('storage-pair') : undefined;
      const lead = proposeLead(
        wire,
        watts,
        volts,
        length,
        reused ? [reused] : input.cables,
        basis,
        integralFloor,
        from,
        to,
        choose,
      );
      if (mirroredWire) pairedCable.set('storage-pair', lead.cable);
      fitted_conductors.push(addLead(lead, from, to));
      continue;
    }
    const instance_id = 'branch-protector.' + load.id;
    const line = { id: instance_id + '.line', instance_id, domain_id: d.id, port_id: device.line };
    const output = {
      id: instance_id + '.load',
      instance_id,
      domain_id: d.id,
      port_id: device.load,
    };
    const lineEnd = { binding: line, record: device.record };
    const outputEnd = { binding: output, record: device.record };
    fittedInstances.push({ id: instance_id, status: 'selected', component_id: device.record.id });
    bindings.push(line, output);
    const before = { id: instance_id + '.in', kind: 'wire' as const, from: wire.from, to: line.id };
    const after = { id: instance_id + '.out', kind: 'wire' as const, from: output.id, to: wire.to };
    const contact = {
      id: instance_id + '.device',
      instance_id,
      kind: 'conductive' as const,
      from: line.id,
      to: output.id,
      relationship_id: device.relationship_id,
    };
    segments.push({
      wire_edge_id: wire.id,
      domain_id: d.id,
      from: wire.from,
      to: wire.to,
      edges: [before, contact, after],
    });
    const supply_id = 'supply.' + load.id;
    const route = requirements.supplies.find((s) => s.id === supply_id)!;
    const upstream =
      [...route.edge_ids].reverse().reduce<Endpoint | undefined>((prior, id) => {
        const edge = graph.edges.find((e) => e.id === id);
        return prior ?? (edge?.kind === 'power_path' ? endpoints.get(edge.to) : undefined);
      }, undefined) ??
      sources
        .map((source) => endpoints.get(source.id))
        .find((endpoint) => endpoint && connected(endpoint.binding.id, wire.from));
    const upstreamLength =
      upstream?.binding.id === 'storage.dc'
        ? basis.feeder_length_m + basis.converter_lead_length_m
        : basis.converter_lead_length_m;
    const beforeLead = proposeLead(
      before,
      watts,
      volts,
      basis.source_to_protector_length_m,
      input.cables,
      basis,
      integralFloor,
      from,
      lineEnd,
      choose,
      upstreamLength,
    );
    const afterLead = proposeLead(
      after,
      watts,
      volts,
      length - basis.source_to_protector_length_m,
      input.cables,
      basis,
      device.rating.continuous_a,
      outputEnd,
      to,
      choose,
      length + upstreamLength,
    );
    const linePoint = pair(lineEnd, 'positive');
    const compatibleLine =
      beforeLead.adequate === true &&
      attachment(lineEnd, line.id, 'positive', beforeLead.cable, volts, current, basis.ambient_c)
        .mating_verified;
    if (linePoint)
      connection_verifications.push({
        binding_id: line.id,
        verification: {
          assumption_id: basis.assumption_id,
          mapping_status: 'confirmed',
          mating_compatibility: compatibleLine ? 'confirmed' : 'unresolved',
          conductor_termination: compatibleLine ? 'confirmed' : 'unresolved',
          assignments: [{ point_id: linePoint.id, conductor: 'positive' }],
        },
      });
    // A single-pole breaker has no negative field terminal. Its paired return
    // reaches the upstream equipment through the specified routing corridor.
    fitted_conductors.push(addLead(beforeLead, from, lineEnd, upstream, from, wire));
    const run = addLead(afterLead, outputEnd, to, upstream, to, wire);
    const sourceEnvelope = upstream?.record.ports
      ?.find((p) => p.id === upstream.binding.port_id)
      ?.circuit_operating_envelopes?.find(
        (e) => e.use === 'source' && !e.additional_conditions?.length,
      );
    const loadEnvelope = to?.record.ports
      ?.find((p) => p.id === to.binding.port_id)
      ?.circuit_operating_envelopes?.find(
        (e) => e.use === 'load' && !e.additional_conditions?.length,
      );
    const feed_endpoints = sources.filter((s) => connected(s.id, wire.from)).map((s) => s.id);
    installed_circuits.push({
      supply_id,
      protective_edge_id: contact.id,
      assumption_id: basis.assumption_id,
      working_voltage_v: { min: volts, max: volts },
      continuous_load_a: current,
      maximum_drop_v: basis.maximum_drop_v,
      ambient_c: basis.ambient_c,
      ...(basis.fault
        ? {
            fault: {
              ...basis.fault,
              basis_id: basis.combined_fault_basis_id!,
              ...(feed_endpoints.length ? { feed_endpoints } : {}),
            },
          }
        : {}),
      ...(basis.overload ? { overload: basis.overload } : {}),
      ...(basis.startup.kind === 'single_event'
        ? { inrush: { peak_a: basis.startup.peak_a, duration_s: basis.startup.duration_s } }
        : { startup_duty: 'no_additional_demand' as const }),
      breaker: { poles_in_series: 1, polarity: 'positive' },
      runs: [run],
      ...(upstream && sourceEnvelope && to && loadEnvelope
        ? {
            sizing: {
              project_scope: 'branch',
              coverage_assumption_id: basis.assumption_id,
              backfeed: 'excluded',
              cases: [
                {
                  id: 'continuous-envelope',
                  direction: 'forward',
                  sources:
                    upstream && sourceEnvelope
                      ? [{ binding_id: upstream.binding.id, envelope_id: sourceEnvelope.id }]
                      : [],
                  loads: [
                    {
                      binding_id: to.binding.id,
                      envelope_id: loadEnvelope.id,
                      project_demand_id: wire.to,
                    },
                  ],
                },
              ],
            },
          }
        : {}),
    });
  }
  const protectedRuns = new Set(
    installed_circuits.flatMap((circuit) => circuit.runs.map((run) => run.wire_edge_id)),
  );
  const wires = proposed.filter((row) => !protectedRuns.has(row.wire.id));
  const integral_uses = basis.fault
    ? publishedIntegral
        .map(({ source }) => ({
          source_endpoint_id: source.id,
          wire_edge_ids: wires
            .filter((r) => connected(source.id, r.wire.from) || connected(source.id, r.wire.to))
            .map((r) => r.wire.id),
          maximum_voltage_v: domain(source.id).nominal_voltage_v!,
          prospective_fault_a: basis.fault!.prospective_a.max,
          allowable_clearing_s: basis.fault!.maximum_clearing_s,
          dc_time_constant_ms: basis.fault!.dc_time_constant_ms,
          assumption_id: basis.combined_fault_basis_id!,
        }))
        .filter((row) => row.wire_edge_ids.length > 0)
    : [];
  const candidate = selection.input.generation.candidates[0]!;
  const handoff: FittedWiringHandoff = {
    bindings,
    component_instances: fittedInstances,
    fitted_conductors,
    return_links,
    installed_circuits,
    connection_verifications,
    ...(segments.length
      ? {
          route_refinement: {
            version: 'fitted-route-refinement.v1',
            selection_digest: selection.result_digest,
            candidate_id: candidate.id,
            segments,
          },
        }
      : {}),
    source_protection: {
      inventory: basis.fault ? 'complete' : 'partial',
      resolve_exposed_zones: 'exact_source_coverage',
      assumption_id: basis.assumption_id,
      physical_endpoints,
      integral_uses,
      ...(externalSource
        ? {
            external_source_bindings: [
              { domain_id: externalDomain, binding_id: externalSource.binding.id },
            ],
          }
        : {}),
    },
  };
  const records = new Map(
    [...instances, ...fittedInstances].map((i) => [
      i.id,
      input.catalog.find((r) => r.id === i.component_id)!,
    ]),
  );
  const designCurrent = new Map(proposed.map((wire) => [wire.wire.id, wire]));
  const allocated = checkDcAttachments(
    handoff,
    endpoints,
    [...graph.bindings, ...bindings],
    records,
    designCurrent,
    basis,
    choose,
  );
  return {
    handoff: allocated.handoff,
    proposed,
    attachment_decisions: allocated.decisions,
    envelope_declared: input.assumptions.some(
      (a) =>
        a.origin === 'project' &&
        a.id === basis.operating_case_limit?.assumption_id &&
        a.statement.trim(),
    ),
  };
}
