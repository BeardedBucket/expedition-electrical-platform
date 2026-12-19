import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { currentFittedOperatingModel } from './fitted-operating-model.js';
import { overlappingFittedReturns } from './fitted-return-ownership.js';
import {
  applicableDirectionalDuty,
  directionalDcRating,
  directionalDesignAmbient,
  hasDirectionalScope,
} from './directional-dc-conversion.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import { designTerminalRating } from './terminal-rating-applicability.js';
import type { ComponentLogicalPort } from './component-library.js';
import type { DcDemandCase, DcDesignInput } from './dc-system-design-contracts.js';
import { wirePeaks, type fitDcDesign } from './dc-system-design-fitting.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import {
  fixedConductorResistance,
  solveFittedDcRadial,
  type FittedRadialEdge,
  type FittedResistanceLeg,
  type FittedVoltageNode,
} from './fitted-operating-losses.js';
import type { ConductorLeg, Termination } from './installed-circuit.js';
import { statusOf } from './nominal-domain-semantics.js';
import type { bindProductSelection } from './product-selection-handoff.js';
import type { InstalledPvArray } from './installed-pv-array.js';
import type { InstalledStorageAssembly } from './installed-storage-assembly.js';

type Binding = ReturnType<typeof bindProductSelection>;
type Fitting = Extract<ReturnType<typeof fitDcDesign>, { handoff: object }>;

const maximum = (value: ComponentLogicalPort['current_a']) =>
  typeof value === 'number' ? value : value?.max;

export function fittedDcOperation(
  input: DcDesignInput,
  bound: Binding,
  fitting: Fitting,
  auxiliary?: {
    readonly instances: readonly { readonly id: string; readonly component_id: string }[];
    readonly arrays: readonly { readonly id: string; readonly topology: InstalledPvArray }[];
    readonly bank?: Omit<InstalledStorageAssembly, 'point'>;
  },
) {
  const scope = input.fitted_operation!;
  const conversionAmbient = directionalDesignAmbient(input);
  const uncertainReturnOwnership =
    scope.operating_model === currentFittedOperatingModel &&
    overlappingFittedReturns(fitting.handoff).size > 0;
  const installed = bound.input.architecture;
  const graph = installed.power_topology;
  const witness = (id: string) =>
    input.assumptions.some(
      (basis) => basis.id === id && basis.origin === 'project' && !!basis.statement.trim(),
    );
  const bindings = new Map(
    [...graph.bindings, ...(fitting.handoff.bindings ?? [])].map((port) => [port.id, port]),
  );
  const instances = new Map(
    [
      ...(installed.installation.component_instances ?? []),
      ...(fitting.handoff.component_instances ?? []),
      ...(auxiliary?.instances ?? []),
    ].map(({ id, component_id }) => [id, input.catalog.find((row) => row.id === component_id)]),
  );
  const aliases = new Map([
    ...(fitting.handoff.source_protection?.physical_endpoints ?? []).map(
      ({ endpoint_id, binding_id }) => [endpoint_id, binding_id] as const,
    ),
    ...(fitting.handoff.source_protection?.external_source_bindings ?? []).map(
      ({ domain_id, binding_id }) => [domain_id, binding_id] as const,
    ),
    ...(auxiliary?.bank
      ? [[auxiliary.bank.bank_binding_id, auxiliary.bank.rail_binding_id] as const]
      : []),
  ]);
  const bindingFor = (id: string) => bindings.get(aliases.get(id) ?? id);
  const portFor = (id: string) => {
    const binding = bindingFor(id);
    const record = binding && instances.get(binding.instance_id);
    return record && hasCurrentCanonicalVerification(record)
      ? record.ports?.find((port) => port.id === binding?.port_id)
      : undefined;
  };
  const nominal = new Map(graph.domains.map((domain) => [domain.id, domain.nominal_voltage_v]));
  const voltageAt = (id: string) => nominal.get(bindingFor(id)?.domain_id ?? id);
  const powerOrigins = new Set(
    graph.edges.flatMap((edge) => (edge.kind === 'power_path' ? [edge.to] : [])),
  );
  const physical = new Map(
    (fitting.physical_circuits ?? []).flatMap((circuit) =>
      circuit.directions.map(({ wire_edge_id }) => [wire_edge_id, circuit] as const),
    ),
  );
  type Circuit = NonNullable<Fitting['physical_circuits']>[number];
  const incompatibleSharing = Symbol('incompatible fitted sharing premise');
  type CompiledSection = FittedRadialEdge['sections'][number] | typeof incompatibleSharing;

  function conduction(
    id: string,
    leg: ConductorLeg,
    terms: readonly Termination[],
  ): FittedResistanceLeg | undefined {
    const r = fixedConductorResistance(leg, witness);
    const ampacity = correctedConductorAmpacity(leg, witness, input.installation.ambient_c);
    if (
      r === undefined ||
      ampacity === undefined ||
      !leg.thermal ||
      !witness(leg.thermal.assumption_id) ||
      leg.thermal.ambient_c !== input.installation.ambient_c ||
      terms.length !== 2
    )
      return;
    let contact = 0;
    let ceiling = ampacity;
    for (const term of terms) {
      const binding = bindingFor(term.endpoint_id);
      const record = instances.get(binding?.instance_id ?? term.endpoint_id);
      const point = record?.connection_points?.find((point) => point.id === term.point_id);
      const rating =
        input.published_rating_basis === 'published-rating-applicability.v2' && record
          ? designTerminalRating(record, point, input.installation.ambient_c)
          : record && hasCurrentCanonicalVerification(record) && point?.termination_rating;
      const matches = scope.field_contacts.filter(
        (row) => row.mating_family === term.mating_family && row.material === leg.material,
      );
      if (
        !rating ||
        term.mating_verified !== true ||
        rating.continuous_a === undefined ||
        matches.length !== 1
      )
        return;
      ceiling = Math.min(ceiling, rating.continuous_a);
      contact += matches[0]!.resistance_ohm;
    }
    return { id, conductor_ohm: r, contact_ohm: contact, maximum_current_a: ceiling };
  }

  function section(
    circuit: Circuit,
    passive_ohm: number,
    passive_device?: FittedRadialEdge['sections'][number]['passive_device'],
  ): CompiledSection | undefined {
    const paired = circuit.parallel_feeder;
    const positive = [
      conduction(
        circuit.id + ':positive',
        circuit.positive_conductor,
        circuit.positive_terminations,
      ),
      ...(paired?.additional_legs ?? [])
        .filter(({ conductor }) => conductor === 'positive')
        .map(({ id, leg, terminations }) => conduction(id, leg, terminations)),
    ];
    const returning = [
      ...(circuit.negative_conductor
        ? [
            conduction(
              circuit.id + ':negative',
              circuit.negative_conductor,
              circuit.negative_terminations,
            ),
          ]
        : []),
      ...(paired?.additional_legs ?? [])
        .filter(({ conductor }) => conductor === 'negative')
        .map(({ id, leg, terminations }) => conduction(id, leg, terminations)),
    ];
    if (positive.some((leg) => !leg) || returning.some((leg) => !leg)) return;
    const single =
      !!circuit.fault_return_wire_edge_id &&
      physical.get(circuit.fault_return_wire_edge_id)?.negative_conductor;
    if (!returning.length && !single) return;
    const sharing = paired?.shared_current;
    if (sharing) {
      // An exact commissioned operating row may refine the E6B bounds.
      // Any measurement outside those bounds needs different fitted evidence.
      const withinContactBasis = (
        legs: (FittedResistanceLeg | undefined)[],
        bounds: NonNullable<typeof sharing.positive_contacts>,
      ) =>
        legs.every(
          (leg) => leg!.contact_ohm >= bounds.min_ohm && leg!.contact_ohm <= bounds.max_ohm,
        );
      const temperatures = [
        circuit.positive_conductor.conductor_temperature_c,
        circuit.negative_conductor?.conductor_temperature_c,
        ...(paired?.additional_legs ?? []).map(({ leg }) => leg.conductor_temperature_c),
      ];
      if (
        !witness(sharing.resistance_assumption_id) ||
        !sharing.positive_contacts ||
        !sharing.negative_contacts ||
        !sharing.conductor_temperature_c ||
        temperatures.some((value) => value === undefined)
      )
        return;
      const temperature = sharing.conductor_temperature_c;
      if (
        !withinContactBasis(positive, sharing.positive_contacts) ||
        !withinContactBasis(returning, sharing.negative_contacts) ||
        temperatures.some((value) => value! < temperature.min || value! > temperature.max)
      )
        return incompatibleSharing;
    }
    return {
      id: circuit.id,
      run_id: circuit.directions[0]!.wire_edge_id,
      ...(passive_device ? { passive_device } : {}),
      path: {
        positive: positive as FittedResistanceLeg[],
        return: returning as FittedResistanceLeg[],
        passive_ohm,
        ...(single ? { single_pole: true as const } : {}),
      },
    };
  }

  const compiled = graph.edges.flatMap((edge) => {
    if (edge.kind !== 'wire') return [];
    const refinement = fitting.handoff.route_refinement?.segments.find(
      ({ wire_edge_id }) => wire_edge_id === edge.id,
    );
    let passive = 0;
    let passiveDevice: FittedRadialEdge['sections'][number]['passive_device'];
    let sections: (CompiledSection | undefined)[];
    if (refinement) {
      sections = refinement.edges.flatMap((part) => {
        if (part.kind === 'conductive') {
          const product = instances.get(part.instance_id);
          const matches = scope.passive_contacts?.filter(
            (row) =>
              product &&
              row.component_id === product.id &&
              row.relationship_id === part.relationship_id,
          );
          passive = matches?.length === 1 ? matches[0]!.resistance_ohm : Number.NaN;
          passiveDevice = { instance_id: part.instance_id, relationship_id: part.relationship_id };
          return [];
        }
        if (part.kind !== 'wire') return [undefined];
        const wire = physical.get(part.id);
        const fitted = wire && section(wire, passive, passiveDevice);
        passive = 0;
        passiveDevice = undefined;
        return [fitted];
      });
    } else {
      const wire = physical.get(edge.id);
      if (!wire) return [];
      sections = [section(wire, 0)];
    }
    return [{ ...edge, sections }];
  });
  const byPhysical = new Map<string, typeof compiled>();
  for (const edge of compiled) {
    const key = JSON.stringify([edge.from, edge.to].sort());
    byPhysical.set(key, [...(byPhysical.get(key) ?? []), edge]);
  }

  function collectStrings(
    strings: readonly (
      InstalledPvArray['strings'][number] | InstalledStorageAssembly['strings'][number]
    )[],
  ) {
    return strings.map((string) => {
      const wires = string.wires.map(({ id, leg, from, to }) => conduction(id, leg, [from, to]));
      const device = string.protector && instances.get(string.protector.instance_id);
      const measured =
        string.protector &&
        scope.passive_contacts?.filter(
          (row) =>
            row.component_id === device?.id &&
            row.relationship_id === string.protector?.relationship_id,
        );
      const passive = !string.protector
        ? 0
        : measured?.length === 1
          ? measured[0]!.resistance_ohm
          : undefined;
      if (wires.some((wire) => !wire) || passive === undefined) return;
      const exact = wires as FittedResistanceLeg[];
      const resistance = exact.reduce(
        (sum, wire) => sum + wire.conductor_ohm + wire.contact_ohm,
        passive,
      );
      return { id: string.id, wires: exact, passive_ohm: passive, resistance };
    });
  }

  function parallelStringLoss(
    strings: NonNullable<ReturnType<typeof collectStrings>[number]>[],
    current: number,
  ) {
    const totalConductance = strings.reduce((sum, string) => sum + 1 / string.resistance, 0);
    const equivalent_ohm = 1 / totalConductance;
    const cases = strings.map((string) => {
      const share = equivalent_ohm / string.resistance;
      const amps = current * share;
      const wires = string.wires.map((wire) => ({
        id: wire.id,
        current_a: amps,
        conductor_w: amps ** 2 * wire.conductor_ohm,
        contact_w: amps ** 2 * wire.contact_ohm,
        status: (Math.abs(amps) <= wire.maximum_current_a
          ? 'satisfied'
          : 'blocked') as PassportStatus,
      }));
      return { id: string.id, share, wires, passive_w: amps ** 2 * string.passive_ohm };
    });
    return {
      equivalent_ohm,
      strings: cases,
      conductor_w: cases
        .flatMap(({ wires }) => wires)
        .reduce((sum, wire) => sum + wire.conductor_w, 0),
      contact_w: cases.flatMap(({ wires }) => wires).reduce((sum, wire) => sum + wire.contact_w, 0),
      passive_w: cases.reduce((sum, string) => sum + string.passive_w, 0),
      status: statusOf(cases.flatMap(({ wires }) => wires).map(({ status }) => status)),
    };
  }
  const bankStrings = auxiliary?.bank && collectStrings(auxiliary.bank.strings);
  const arrays =
    auxiliary?.arrays.map(({ id, topology }) => ({
      id,
      strings: collectStrings(topology.strings),
      maximum_drop_v: topology.maximum_string_drop_v,
    })) ?? [];

  type Activity = { readonly unavailable_strings?: readonly number[] };
  function solveOnce(
    row: DcDemandCase,
    options: Activity | undefined,
    conversionLoads: ReadonlyMap<string, number>,
  ) {
    if (!witness(scope.assumption_id))
      return { status: 'unresolved' as const, reason: 'installed_operating_measurements' };
    const flow = wirePeaks(input, bound, [{ ...row, battery_current_a: 0 }])?.flows[0];
    if (!flow) return { status: 'unresolved' as const, reason: 'exact_selected_route_demand' };
    const powers = new Map<string, number>();
    const active: FittedRadialEdge[] = [];
    for (const directions of byPhysical.values()) {
      const first = directions[0]!;
      const net = directions.reduce(
        (sum, edge) => sum + (edge.from === first.from ? 1 : -1) * (flow.get(edge.id) ?? 0),
        0,
      );
      // The storage path is the house slack connection and carries the
      // solved residual. Keep it even when nominal load and generation cancel.
      const storage = [first.from, first.to].includes('storage.dc');
      const rail = (id: string) => id === 'house' || id.startsWith('domain.distribution.');
      if (net === 0 && !storage && !(rail(first.from) && rail(first.to))) continue;
      const sections =
        (net < 0 ? directions.find((edge) => edge.from !== first.from) : undefined)?.sections ??
        first.sections;
      if (sections.includes(incompatibleSharing))
        return {
          status: 'blocked' as const,
          reason: 'fitted_resistance_outside_qualified_sharing_basis',
          edge_id: first.id,
        };
      if (sections.some((part) => !part))
        return {
          status: 'unresolved' as const,
          reason: 'applicable_conductor_contact_and_passive_resistance',
          edge_id: first.id,
        };
      active.push({
        id: first.id,
        from: first.from,
        to: first.to,
        sections: sections as FittedRadialEdge['sections'],
      });
      powers.set(first.from, (powers.get(first.from) ?? 0) - net);
      powers.set(first.to, (powers.get(first.to) ?? 0) + net);
    }
    let bankOperation:
      | (ReturnType<typeof parallelStringLoss> & {
          terminal_w: number;
          rail_voltage_v: number;
          terminal_voltage_v: number;
        })
      | undefined;
    let bankStatus: PassportStatus = 'satisfied';
    const remaining = new Map(active.map((edge) => [edge.id, edge]));
    const domains: Extract<ReturnType<typeof solveFittedDcRadial>, { circuits: object }>[] = [];
    while (remaining.size) {
      const initial = remaining.values().next().value!;
      const edges = new Map<string, FittedRadialEdge>();
      const visited = new Set([initial.from]);
      for (const id of visited) {
        for (const edge of remaining.values()) {
          if (edge.from !== id && edge.to !== id) continue;
          edges.set(edge.id, edge);
          remaining.delete(edge.id);
          visited.add(edge.from === id ? edge.to : edge.from);
        }
      }
      const ids = [...visited];
      const roots = ids.includes('storage.dc')
        ? ['storage.dc']
        : ids.filter((id) =>
            graph.domains.some(
              ({ id: domain }) => id === domain && domain.startsWith('domain.source.'),
            ),
          );
      if (!roots.length) roots.push(...ids.filter((id) => powerOrigins.has(id)));
      const root = roots.length === 1 ? roots[0] : undefined;
      const voltage = root && voltageAt(root);
      if (!root || !voltage)
        return { status: 'unresolved' as const, reason: 'exact_radial_voltage_reference' };
      const nodes: FittedVoltageNode[] = [];
      for (const id of ids) {
        const watts = (powers.get(id) ?? 0) + (conversionLoads.get(id) ?? 0);
        // Phase 4 routes label the house bus as a supply and charge sink.
        // At runtime the fitted storage connection supplies that residual.
        if (
          id === root ||
          (root === 'storage.dc' && id === 'house') ||
          Math.abs(watts) <= Number.EPSILON * Math.max(1, Math.abs(row.load_bus_w))
        )
          continue;
        const declared = id.startsWith('demand.')
          ? scope.dc_loads?.find(({ load_id }) => id === 'demand.' + load_id)
          : undefined;
        const port = portFor(id);
        const rating = port?.voltage_v;
        const ranges = port?.circuit_operating_envelopes?.filter(
          (range) =>
            range.use === (watts > 0 ? 'load' : 'source') && !range.additional_conditions?.length,
        );
        const voltage_v =
          declared?.voltage_v ??
          (rating && typeof rating === 'object'
            ? rating
            : ranges?.length === 1
              ? ranges[0]!.voltage_v
              : undefined);
        const nominal_v = voltageAt(id) ?? voltage;
        if (!voltage_v || (id.startsWith('demand.') && !declared))
          return {
            status: 'unresolved' as const,
            reason: 'exact_receiving_voltage_and_load_behaviour',
            endpoint_id: id,
          };
        nodes.push({
          id,
          demand: {
            behaviour: declared?.behaviour ?? 'constant_power',
            value: declared?.behaviour === 'constant_current' ? watts / nominal_v : watts,
            voltage_v,
          },
          ...(maximum(port?.current_a) === undefined
            ? {}
            : { current_max_a: maximum(port?.current_a)! }),
          ...(maximum(port?.power_w) === undefined ? {} : { power_max_w: maximum(port?.power_w)! }),
        });
      }
      let solved = solveFittedDcRadial(
        { id: root, voltage_v: voltage },
        [...edges.values()],
        nodes,
      );
      if (!solved.circuits) return solved;
      if (root === 'storage.dc' && bankStrings?.length) {
        const active = bankStrings.filter((_, i) => !options?.unavailable_strings?.includes(i + 1));
        if (!active.length) {
          // Existing dispatch removes accessible storage and records unmet
          // need. An open bank has no established voltage-regulating support.
          return { status: 'unresolved' as const, reason: 'connected_storage_voltage_source' };
        }
        if (
          active.some((row) => !row) ||
          (active.length > 1 && scope.matched_storage_voltage !== 'confirmed')
        )
          return {
            status: 'unresolved' as const,
            reason: 'matched_active_storage_string_resistance',
          };
        const strings = active as NonNullable<(typeof active)[number]>[];
        let rail = voltage;
        let converged = false;
        for (let i = 0; i < 40; i++) {
          const duty = parallelStringLoss(strings, solved.root_w / rail);
          const next = voltage - (solved.root_w / rail) * duty.equivalent_ohm;
          if (!(next > 0)) break;
          if (Math.abs(next - rail) <= 1e-10 * voltage) {
            bankOperation = {
              ...duty,
              rail_voltage_v: rail,
              terminal_voltage_v: voltage,
              terminal_w: (solved.root_w / rail) * voltage,
            };
            const sharing = input.storage.assembly?.sharing?.find(
              ({ available_strings }) => available_strings === active.length,
            );
            const fraction =
              active.length === 1
                ? 1
                : solved.root_w >= 0
                  ? sharing?.maximum_discharge_fraction
                  : sharing?.maximum_charge_fraction;
            const maximumDrop = auxiliary?.bank?.maximum_string_drop_v;
            bankStatus = statusOf([
              duty.status,
              fraction === undefined
                ? 'unresolved'
                : duty.strings.some(({ share }) => share > fraction)
                  ? 'blocked'
                  : 'satisfied',
              maximumDrop !== undefined && Math.abs(voltage - rail) > maximumDrop
                ? 'blocked'
                : 'satisfied',
            ]);
            converged = true;
            break;
          }
          rail = next;
          solved = solveFittedDcRadial({ id: root, voltage_v: rail }, [...edges.values()], nodes);
          if (!solved.circuits) return solved;
        }
        if (!converged)
          return { status: 'unresolved' as const, reason: 'storage_rail_voltage_did_not_converge' };
      }
      domains.push(solved);
    }
    const extraConversionLoads = new Map<string, number>();
    const conversions = [];
    for (const domain of domains) {
      const edge = graph.edges.find(
        (row) => row.kind === 'power_path' && row.to === domain.root_id,
      );
      if (edge?.kind !== 'power_path' || domain.root_w <= 0) continue;
      const record = instances.get(edge.instance_id);
      const path = record?.power_paths?.find(({ id }) => id === edge.power_path_id);
      const rating = directionalDcRating(record, path);
      const eta =
        path?.dc_conversion && hasDirectionalScope(path.dc_conversion)
          ? applicableDirectionalDuty(
              record && hasCurrentCanonicalVerification(record) ? rating : undefined,
              conversionAmbient,
            )?.applicable.efficiency_fraction
          : (rating?.efficiency_fraction ?? record?.efficiency_fraction);
      if (!eta)
        return { status: 'unresolved' as const, reason: 'applicable_fitted_conversion_efficiency' };
      const nominalOutput = -(powers.get(domain.root_id) ?? 0);
      const input = domain.root_w / eta;
      extraConversionLoads.set(
        edge.from,
        (extraConversionLoads.get(edge.from) ?? 0) + (domain.root_w - nominalOutput) / eta,
      );
      conversions.push({
        edge_id: edge.id,
        input_terminal_w: input,
        output_terminal_w: domain.root_w,
        conversion_loss_w: input - domain.root_w,
      });
    }
    const storage = domains.find(({ root_id }) => root_id === 'storage.dc');
    const pv = [];
    const source_input_w: Record<string, number> = {};
    for (const domain of domains)
      if (domain.root_id.startsWith('domain.source.'))
        source_input_w[domain.root_id.slice('domain.source.'.length)] = domain.root_w;
    for (const array of arrays) {
      const dispatch = row.source_dispatch?.find(({ source_id }) => source_id === array.id);
      if (!dispatch || dispatch.delivered_input_w <= 0) continue;
      const bounds = scope.pv_generation?.find(({ array_id }) => array_id === array.id);
      if (!bounds || !array.strings.length || array.strings.some((row) => !row))
        return {
          status: 'unresolved' as const,
          reason: 'exact_pv_loaded_voltage_and_string_resistance',
          array_id: array.id,
        };
      const branches = array.strings as NonNullable<(typeof array.strings)[number]>[];
      const { equivalent_ohm } = parallelStringLoss(branches, 0);
      const discriminant =
        bounds.sending_voltage_v ** 2 - 4 * equivalent_ohm * dispatch.delivered_input_w;
      if (discriminant < 0)
        return {
          status: 'blocked' as const,
          reason: 'no_loaded_pv_operating_voltage',
          array_id: array.id,
        };
      const receiving = (bounds.sending_voltage_v + Math.sqrt(discriminant)) / 2;
      const amps = dispatch.delivered_input_w / receiving;
      const trace = parallelStringLoss(branches, amps);
      const status: PassportStatus =
        receiving < bounds.minimum_controller_voltage_v ||
        receiving > bounds.maximum_controller_voltage_v ||
        bounds.sending_voltage_v - receiving > array.maximum_drop_v
          ? 'blocked'
          : trace.status;
      source_input_w[array.id] = bounds.sending_voltage_v * amps;
      pv.push({
        id: array.id,
        ...trace,
        status,
        sending_voltage_v: bounds.sending_voltage_v,
        receiving_v: receiving,
        resource_w: source_input_w[array.id],
        controller_terminal_w: dispatch.delivered_input_w,
      });
    }
    const losses = {
      conductor_w:
        domains.reduce((sum, { loss }) => sum + loss.conductor_w, bankOperation?.conductor_w ?? 0) +
        pv.reduce((sum, log) => sum + log.conductor_w, 0),
      contact_w:
        domains.reduce((sum, { loss }) => sum + loss.contact_w, bankOperation?.contact_w ?? 0) +
        pv.reduce((sum, log) => sum + log.contact_w, 0),
      passive_w:
        domains.reduce((sum, { loss }) => sum + loss.passive_w, bankOperation?.passive_w ?? 0) +
        pv.reduce((sum, log) => sum + log.passive_w, 0),
    };
    const status: PassportStatus = statusOf([
      bankStatus,
      ...domains.map(({ status }) => status),
      ...pv.map(({ status }) => status),
    ]);
    return {
      status,
      battery_terminal_w: bankOperation?.terminal_w ?? storage?.root_w ?? 0,
      domains,
      losses,
      source_input_w,
      pv,
      conversions,
      extraConversionLoads,
      ...(bankOperation ? { storage_assembly: bankOperation } : {}),
    };
  }
  return (row: DcDemandCase, options?: Activity) => {
    if (uncertainReturnOwnership)
      return { status: 'unresolved' as const, reason: 'overlapping_fitted_return_runs' };
    let extra = new Map<string, number>();
    // Conversion domains close in dependency order. Eight sweeps cover
    // the bounded generated DC architecture. A cross-domain feedback loop
    // outside that order needs a different operating contract.
    for (let i = 0; i < 8; i++) {
      const result = solveOnce(row, options, extra);
      if (!('extraConversionLoads' in result) || !result.extraConversionLoads) return result;
      const { extraConversionLoads: next, ...trace } = result;
      if (
        [...new Set([...extra.keys(), ...next.keys()])].every(
          (id) => Math.abs((next.get(id) ?? 0) - (extra.get(id) ?? 0)) <= 1e-9,
        )
      )
        return trace;
      extra = next;
    }
    return {
      status: 'unresolved' as const,
      reason: 'fitted_conversion_domain_balance_did_not_converge',
    };
  };
}
