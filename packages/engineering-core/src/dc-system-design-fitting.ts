import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { captiveKeyStates } from './circuit-demand-evidence.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import { calculateConductor, conversionPowerToCurrent } from './calculations.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { ChooseDesignOption } from './dc-system-design-search.js';
import { checkDcAttachments } from './dc-system-design-attachments.js';
import { currentFittedOperatingModel } from './fitted-operating-model.js';
import {
  applicableDirectionalDuty,
  directionalDcRating,
  directionalDesignAmbient,
  hasDirectionalScope,
} from './directional-dc-conversion.js';
import { designSources } from './dc-system-design-operating.js';
import { designTerminalRating } from './terminal-rating-applicability.js';
import {
  appliesToParallelStock,
  parallelPoleBounds,
  type FittedParallelSharing,
} from './parallel-conductor-bounds.js';
import {
  isInstalledDesign,
  usesExactPv,
  usesExpandedFit,
  usesAutomaticDcFaults,
} from './dc-system-design-contracts.js';
import type { DcSolarArrayChoice, evaluateSolarArray } from './dc-system-design-pv.js';
import type { InstalledPvArray } from './installed-pv-array.js';
import { type planDcStorageAssembly, storageAssemblyDuty } from './dc-system-design-storage.js';
import type {
  DcDesignFault,
  DcDesignInput,
  DcDemandCase,
  DcDesignCable,
} from './dc-system-design-contracts.js';
import type {
  ConductorLeg,
  InstalledCircuitWitness,
  FittedConductorRun,
  Termination,
} from './installed-circuit.js';
import { circuitLegResistance, dcFaultQualification } from './installed-circuit.js';
import { publishedProtectionEnvironment } from './published-rating-applicability.js';
import type { InstalledPowerBinding, InstalledPowerEdge } from './installed-power-topology.js';
import type { InstalledStorageAssembly } from './installed-storage-assembly.js';
import type { InstalledReturnLink } from './installed-return-path.js';
import type { FittedWiringHandoff, bindProductSelection } from './product-selection-handoff.js';
import type { ProductSelectionResult } from './product-selection.js';
import { rankDiscreteProtection } from './discrete-protection-selection.js';
import { usesPhysicalDcFaultGeometry } from './dc-fault-contracts.js';
import {
  matingPoint,
  pvCableAssemblyFit,
  pvCableEndFit,
  type FittedDcCableAssembly,
} from './pv-mating-assembly.js';
import { statusOf } from './nominal-domain-semantics.js';
import { applyPhysicalRoute, declaredPhysicalRoute } from './physical-route.js';

type Wire = Extract<InstalledPowerEdge, { kind: 'wire' }>;
type Bound = ReturnType<typeof bindProductSelection>;
type Endpoint = {
  binding: InstalledPowerBinding;
  record: ComponentLibraryRecord;
  occupied_points?: ReadonlySet<string>;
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
  fitted_positive?: ConductorLeg;
  fitted_negative?: ConductorLeg;
  cable_stock_id?: string;
  cable: DcDesignCable;
  drop_v: number | null;
  adequate?: boolean;
  positive_current_a?: number | null;
  negative_current_a?: number | null;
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
  currentTerminalRatings = false,
): Termination {
  const point = pair(endpoint, conductor);
  const rating = currentTerminalRatings
    ? designTerminalRating(endpoint.record, point, ambient)
    : point?.termination_rating;
  const leg = cable.cable;
  const applicable =
    rating &&
    (currentTerminalRatings || hasCurrentCanonicalVerification(endpoint.record)) &&
    rating.domain === 'dc' &&
    voltageFits(rating.area_mm2, leg.area_mm2) &&
    (currentTerminalRatings || voltageFits(rating.ambient_c, ambient)) &&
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
    ...(currentTerminalRatings && rating?.torque_nm
      ? { torque_nm: (rating.torque_nm.min + rating.torque_nm.max) / 2 }
      : {}),
    ...(applicable
      ? {
          torque_nm: (rating.torque_nm!.min + rating.torque_nm!.max) / 2,
          mating_family: rating.mating_family!,
          mating_verified: true,
        }
      : {}),
  };
}

const correctionAuthority = (input: DcDesignInput, id: string) =>
  input.assumptions.some(
    (row) => row.id === id && row.origin === 'project' && row.statement.trim(),
  );

function proposeLead(
  wire: Wire,
  watts: number,
  volts: number,
  length_m: number,
  cables: readonly DcDesignCable[],
  basis: DcDesignInput['installation'] & {
    readonly automaticFaultProof?: boolean;
    readonly strictProtectionFloor?: boolean;
    readonly correctionAuthority: (id: string) => boolean;
    readonly practicalRoute?: (id: string) => ReturnType<typeof declaredPhysicalRoute>;
    readonly physicalKey?: string;
    readonly singleConductor?: boolean;
    readonly currentTerminalRatings?: boolean;
  },
  minimumProtectedCurrent: number,
  from: Endpoint | undefined,
  to: Endpoint | undefined,
  choose: ChooseDesignOption,
  return_length_m = length_m,
  terminalPoles: readonly ['positive' | 'negative', 'positive' | 'negative'] = [
    'positive',
    'positive',
  ],
  parallel?: {
    sharing: FittedParallelSharing;
    positive_count: number;
    negative_count: number;
    hasProjectBasis: (id: string) => boolean;
  },
): Lead {
  const key = basis.physicalKey ?? wire.id;
  const positiveRoute = basis.practicalRoute?.(basis.singleConductor ? key : key + ':positive');
  const negativeRoute = return_length_m > 0 ? basis.practicalRoute?.(key + ':negative') : undefined;
  const applicableStock =
    parallel &&
    cables.filter(({ cable }) => appliesToParallelStock(cable, parallel.sharing.conductor_profile));
  const candidates = (applicableStock && applicableStock.length ? applicableStock : cables).map(
    (cable) => {
      const stock = cable.cable;
      const fittedPositive =
        positiveRoute && applyPhysicalRoute({ ...stock, length_m }, positiveRoute);
      const fittedNegative =
        negativeRoute && applyPhysicalRoute({ ...stock, length_m: return_length_m }, negativeRoute);
      const leg = fittedPositive ?? stock;
      const positiveLength = fittedPositive?.length_m ?? length_m;
      const negativeLength = fittedNegative?.length_m ?? return_length_m;
      const ampacity = correctedConductorAmpacity(leg, basis.correctionAuthority, basis.ambient_c);
      const negativeAmpacity =
        return_length_m > 0 && (fittedPositive || fittedNegative)
          ? correctedConductorAmpacity(
              fittedNegative ?? stock,
              basis.correctionAuthority,
              basis.ambient_c,
            )
          : ampacity;
      const resistance = leg.resistance;
      const current_a = watts / volts;
      const design_current_a = watts / (volts - basis.maximum_drop_v);
      const changedFit = fittedPositive || fittedNegative;
      const positiveResistance = changedFit
        ? circuitLegResistance({ ...leg, length_m: positiveLength }, basis.correctionAuthority)
        : undefined;
      const negativeResistance = changedFit
        ? negativeLength === 0
          ? 0
          : circuitLegResistance(
              { ...(fittedNegative ?? stock), length_m: negativeLength },
              basis.correctionAuthority,
            )
        : undefined;
      const fittedLoop =
        positiveResistance !== undefined && negativeResistance !== undefined
          ? positiveResistance + negativeResistance
          : null;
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
      const pole = (conductor: 'positive' | 'negative', length: number) => {
        if (!parallel || !parallel.hasProjectBasis(parallel.sharing.resistance_assumption_id))
          return;
        const primary = conductor === 'positive' ? leg : (fittedNegative ?? stock);
        const count = conductor === 'positive' ? parallel.positive_count : parallel.negative_count;
        const designLength = conductor === 'positive' ? length_m : return_length_m;
        const legs = Array.from({ length: count }, (_, index) =>
          index === 0 || !basis.practicalRoute
            ? { ...primary, length_m: length }
            : applyPhysicalRoute(
                { ...stock, length_m: designLength },
                basis.practicalRoute(key + '.parallel-' + conductor),
              ),
        );
        if (
          legs.some(
            (leg) =>
              !appliesToParallelStock(leg, parallel.sharing.conductor_profile) ||
              leg.thermal?.ambient_c !== parallel.sharing.ambient_c,
          )
        )
          return;
        return parallelPoleBounds(
          legs,
          conductor === 'positive'
            ? parallel.sharing.positive_contacts
            : parallel.sharing.negative_contacts,
          parallel.sharing.conductor_temperature_c,
          parallel.hasProjectBasis,
        );
      };
      const positive = pole('positive', positiveLength);
      const negative = pole('negative', negativeLength);
      const positiveA = design_current_a * Math.max(...(positive?.fractions ?? [1]));
      const negativeA = design_current_a * Math.max(...(negative?.fractions ?? [1]));
      const loop =
        positive && negative && positive.maximum_equivalent_ohm + negative.maximum_equivalent_ohm;
      const drop_v = parallel
        ? loop
          ? current_a * loop
          : null
        : changedFit
          ? fittedLoop === null
            ? null
            : current_a * fittedLoop
          : drop?.ok
            ? drop.value.voltageDropV
            : null;
      const design_drop_v = parallel
        ? loop
          ? design_current_a * loop
          : null
        : changedFit
          ? fittedLoop === null
            ? null
            : design_current_a * fittedLoop
          : drop?.ok
            ? design_current_a * drop.value.resistanceOhm
            : null;
      const fit =
        from &&
        to &&
        [from, to].every(
          (side, index) =>
            attachment(
              side,
              side.binding.id,
              terminalPoles[index]!,
              cable,
              volts,
              terminalPoles[index] === 'negative' ? negativeA : positiveA,
              basis.ambient_c,
              basis.currentTerminalRatings,
            ).mating_verified,
        );
      const checks = [
        ampacity !== undefined && negativeAmpacity !== undefined
          ? Math.min(ampacity, negativeAmpacity) < minimumProtectedCurrent ||
            (basis.strictProtectionFloor && ampacity === minimumProtectedCurrent) ||
            ((!parallel || positive) && ampacity < positiveA) ||
            ((!parallel || negative) && negativeAmpacity < negativeA)
            ? false
            : !parallel || (positive && negative)
              ? true
              : undefined
          : undefined,
        leg.insulation_voltage_v === undefined ? undefined : leg.insulation_voltage_v >= volts,
        design_drop_v === null ? undefined : design_drop_v <= basis.maximum_drop_v,
      ];
      // An absent fault premise cannot hide a known deficiency or make an
      // undersized cable preferable to a candidate with adequate known limits.
      const adequate = checks.includes(false)
        ? false
        : checks.every((check) => check === true) &&
            fit === true &&
            (basis.fault || basis.automaticFaultProof)
          ? true
          : undefined;
      return {
        wire,
        watts,
        current_a,
        design_current_a,
        design_drop_v,
        voltage_v: volts,
        length_m: positiveLength,
        return_length_m: negativeLength,
        ...(fittedPositive ? { fitted_positive: fittedPositive } : {}),
        ...(fittedNegative ? { fitted_negative: fittedNegative } : {}),
        ...(basis.practicalRoute ? { cable_stock_id: cable.id } : {}),
        cable,
        drop_v,
        ...(parallel
          ? {
              positive_current_a: positive ? positiveA : null,
              negative_current_a: negative ? negativeA : null,
            }
          : {}),
        ...(adequate === undefined ? {} : { adequate }),
      };
    },
  );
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

export function wirePeaks(input: DcDesignInput, bound: Bound, cases: readonly DcDemandCase[]) {
  const ambient = directionalDesignAmbient(input);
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
      if (route.id === 'ac.coupling.inversion')
        watts = point.ac?.coordinated_inverters?.[0]?.dc_input_w ?? point.ac?.inverter_input_w ?? 0;
      if (route.id === 'ac.coupling.inversion.secondary')
        watts = point.ac?.coordinated_inverters?.[1]?.dc_input_w ?? 0;
      if (route.id === 'ac.coupling.charge') watts = point.ac?.charger_output_w ?? 0;
      const supply = point.source_dispatch?.find(
        (source) => route.id === 'charge.' + source.source_id,
      );
      if (supply) watts = supply.delivered_output_w;
      else if (route.id === 'charge.' + input.source?.id) watts = point.charge_output_w;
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
          const path = record?.power_paths?.find((row) => row.id === edge.power_path_id);
          const rating = directionalDcRating(record, path);
          const efficiency =
            path?.dc_conversion && hasDirectionalScope(path.dc_conversion)
              ? applicableDirectionalDuty(
                  record && hasCurrentCanonicalVerification(record) ? rating : undefined,
                  ambient,
                )?.applicable.efficiency_fraction
              : (rating?.efficiency_fraction ?? record?.efficiency_fraction);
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
    if (input.distribution_groups?.some(({ charging_source_id }) => charging_source_id)) {
      // Opposing contributions on the same two-terminal radial feeder cancel
      // at the node in each coincident window. The two logical directions still
      // retain separate witnesses for fault feeds and projected operation.
      for (const edge of graph.edges) {
        if (
          edge.kind !== 'wire' ||
          !(edge.from === 'house' || edge.from.startsWith('domain.distribution.')) ||
          !(edge.to === 'house' || edge.to.startsWith('domain.distribution.'))
        )
          continue;
        const opposite = graph.edges.find(
          (candidate) =>
            candidate.kind === 'wire' && candidate.from === edge.to && candidate.to === edge.from,
        );
        if (!opposite || edge.id > opposite.id) continue;
        const forward = totals.get(edge.id) ?? 0;
        const reverse = totals.get(opposite.id) ?? 0;
        totals.set(edge.id, Math.max(0, forward - reverse));
        totals.set(opposite.id, Math.max(0, reverse - forward));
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
  input: DcDesignInput,
  assumptionId: string,
) {
  const current = input.published_rating_basis === 'published-rating-applicability.v2';
  const establishedAmbient = correctionAuthority(input, assumptionId) ? ambient : undefined;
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
          (current || rating.rating_environment_basis
            ? publishedProtectionEnvironment(rating, establishedAmbient).status !== 'applicable'
            : !voltageFits(rating.ambient_c, ambient)) ||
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
  currentTerminalRatings = false,
): { run: FittedConductorRun; returnLink?: InstalledReturnLink } {
  const leg = lead.fitted_positive ?? { ...lead.cable.cable, length_m: lead.length_m };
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
            lead.positive_current_a ?? lead.design_current_a,
            basis.ambient_c,
            currentTerminalRatings,
          ),
        ]
      : [],
  );
  const fromId = returnFrom?.binding.id,
    toId = returnTo?.binding.id;
  const id = 'return.' + lead.wire.id;
  const run = {
    wire_edge_id: lead.wire.id,
    ...(lead.cable_stock_id ? { cable_stock_id: lead.cable_stock_id } : {}),
    outgoing: leg,
    return_leg: lead.fitted_negative ?? { ...lead.cable.cable, length_m: lead.return_length_m },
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
      lead.negative_current_a ?? lead.design_current_a,
      basis.ambient_c,
      currentTerminalRatings,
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
  installedStorage?: NonNullable<ReturnType<typeof fitDcStorageInterconnections>>['installed'],
) {
  const graph = bound.input.architecture.power_topology;
  const requirements = bound.input.requirements;
  const { fault, ...installation } = input.installation;
  const basis = {
    ...installation,
    currentTerminalRatings: input.published_rating_basis === 'published-rating-applicability.v2',
    ...(input.active_installation
      ? { practicalRoute: (id: string) => declaredPhysicalRoute(input, id) }
      : {}),
    correctionAuthority: (id: string) => correctionAuthority(input, id),
    automaticFaultProof: usesAutomaticDcFaults(input),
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
  const coordinated = input.schema_version !== 'dc-system-design.v1';
  const sourceDesigns = designSources(input);
  const applicableFault = (fault: DcDesignFault | undefined, volts: number) =>
    fault &&
    voltageFits(fault.working_voltage_v, volts) &&
    input.assumptions.some(
      (a) => a.id === fault.assumption_id && a.origin === 'project' && a.statement.trim(),
    )
      ? fault
      : undefined;
  // Explore the project's physical feeder alternatives before stock cables
  // and terminals, and reuse the choice for both directions of one feeder.
  const feederModes = new Map(
    (input.parallel_feeders ?? []).map((feeder) => [
      feeder.feeder_id,
      choose('feeder-conductors:' + feeder.feeder_id, feeder.alternatives, (value) => value),
    ]),
  );
  const routed = wirePeaks(input, bound, cases);
  if (!routed) return { issue: 'Circuit demand cannot be propagated through every selected path.' };
  const { peaks, flows } = routed;
  // The selected solar supply retains the logical source route. Its input
  // segment is realized by the installed PV array's two-pole string network.
  const solarDomains = new Set(
    (input.solar_groups ?? (input.solar ? [input.solar] : [])).map(
      ({ id }) => 'domain.source.' + id,
    ),
  );
  const original = graph.edges.filter(
    (edge): edge is Wire => edge.kind === 'wire' && !solarDomains.has(edge.from),
  );
  const missingEquipment = input.parallel_feeders?.find(
    ({ equipment_binding }) =>
      equipment_binding &&
      !original.some(({ from, to }) => from === equipment_binding || to === equipment_binding),
  );
  if (missingEquipment)
    return {
      issue:
        'The selected architecture has no exact equipment supply connection for ' +
        missingEquipment.equipment_binding,
      status: 'blocked' as const,
    };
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
  if (installedStorage) {
    const bank = baseBindings.get('storage.dc')!;
    const binding = { ...installedStorage.rail, domain_id: bank.domain_id };
    bindings.push(binding);
    fittedInstances.push(...installedStorage.instances);
    const occupied_points = new Set(
      installedStorage.topology.strings.flatMap((string) =>
        string.wires.flatMap((wire) =>
          [wire.from, wire.to].flatMap((term) =>
            term.endpoint_id === binding.instance_id && term.point_id ? [term.point_id] : [],
          ),
        ),
      ),
    );
    endpoints.set(bank.id, {
      binding: { ...binding, id: bank.id },
      record: input.catalog.find((row) => row.id === installedStorage.rail_component_id)!,
      occupied_points,
    });
  }
  const physical_endpoints: { endpoint_id: string; binding_id: string }[] = [];
  const externalSources = new Map<string, Endpoint>();
  for (const source of sourceDesigns) {
    const domain_id = 'domain.source.' + source.id;
    const record = input.catalog.find((r) => r.id === source.component_id);
    const port = record?.ports?.find(
      (p) =>
        p.domain === 'dc' &&
        p.direction === 'output' &&
        voltageFits(p.voltage_v, source.voltage_v) &&
        record.capabilities?.some((c) => c.type === 'generation' && c.port_ids?.includes(p.id)),
    );
    if (!record || !port) continue;
    const id = 'external.' + source.id;
    const binding = { id, instance_id: id, port_id: port.id, domain_id };
    const endpoint = { binding, record };
    bindings.push(binding);
    fittedInstances.push({ id, component_id: record.id, status: 'selected' });
    externalSources.set(domain_id, endpoint);
    endpoints.set(domain_id, endpoint);
  }
  const domainsAndLoads = [
    ...graph.domains
      .filter((d) => d.kind !== 'ac' && !solarDomains.has(d.id) && !externalSources.has(d.id))
      .map((d) => d.id),
    ...(requirements.project_demands ?? []).map((d) => d.id),
  ];
  for (const id of domainsAndLoads) {
    const point = domain(id);
    const group = input.distribution_groups?.find(
      (entry) => id === 'domain.distribution.secondary.' + entry.id,
    );
    const ratedLoad = input.protected_feeders?.length
      ? input.loads.find(
          (load) => id === 'demand.' + load.id && load.voltage_v === point.nominal_voltage_v,
        )
      : undefined;
    const fitPort = (port: NonNullable<ComponentLibraryRecord['ports']>[number]) =>
      port.domain === 'dc' &&
      port.direction === 'input' &&
      voltageFits(port.voltage_v, point.nominal_voltage_v!) &&
      (!ratedLoad ||
        port.circuit_operating_envelopes?.some(
          (row) =>
            row.use === 'load' &&
            row.continuous_w === ratedLoad.running_power_w &&
            !row.additional_conditions?.length &&
            !row.conversion,
        ));
    const panels = [...input.catalog]
      .sort((a, b) => order(a.id, b.id))
      .filter(
        (r) =>
          r.product_role === 'distribution_panel' &&
          (!group?.fixed_panel_id || group.fixed_panel_id === r.id) &&
          hasCurrentCanonicalVerification(r) &&
          r.ports?.some(fitPort),
      );
    const record = choose('distribution:' + id, panels, (panel) => panel.id);
    const port = record?.ports?.find(fitPort);
    if (!record || !port) {
      const fixedPanel =
        group?.fixed_panel_id && input.catalog.find(({ id }) => id === group.fixed_panel_id);
      return {
        issue:
          'No exact physical terminal or distribution product for ' +
          id +
          (group?.fixed_panel_id ? ' with fixed panel ' + group.fixed_panel_id : ''),
        ...(fixedPanel &&
        hasCurrentCanonicalVerification(fixedPanel) &&
        ((fixedPanel.product_role !== undefined &&
          fixedPanel.product_role !== 'distribution_panel') ||
          (fixedPanel.ports?.length && fixedPanel.ports.every((port) => port.voltage_v != null)))
          ? { status: 'blocked' as const }
          : {}),
      };
    }
    const instance_id = 'anchor.' + id;
    const binding = { id: instance_id, instance_id, port_id: port.id, domain_id: point.id };
    fittedInstances.push({ id: instance_id, status: 'selected', component_id: record.id });
    bindings.push(binding);
    endpoints.set(id, { binding, record });
    physical_endpoints.push({ endpoint_id: id, binding_id: binding.id });
  }

  const sources = graph.bindings.filter(
    (b) =>
      (installedStorage && b.id === 'storage.dc') ||
      endpoints
        .get(b.id)
        ?.record.ports?.some(
          (p) => p.id === b.port_id && p.domain !== 'ac' && p.direction !== 'input',
        ),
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
    ...Array.from(externalSources, ([id, endpoint]) => ({ ...endpoint.binding, id })),
  ].flatMap((source) => {
    const r =
      installedStorage && source.id === 'storage.dc'
        ? input.catalog.find(
            (row) =>
              row.id ===
              instances.find((instance) => instance.id === source.instance_id)?.component_id,
          )
        : endpoints.get(source.id)?.record;
    const value = r?.integral_source_protection?.find((p) => p.port_id === source.port_id);
    return value ? [{ source, value }] : [];
  });
  const sourceFaults = new Map<string, DcDesignFault>();
  const ownFault = (id: string, fault: DcDesignFault | undefined) => {
    const volts = domain(id)?.nominal_voltage_v;
    const known = volts === undefined ? undefined : applicableFault(fault, volts);
    if (known) sourceFaults.set(id, known);
  };
  if (coordinated) {
    ownFault('storage.dc', basis.storage_fault);
    if (input.ac)
      for (const id of ['ac.combined.dc', 'ac.charger.dc']) {
        if (baseBindings.has(id)) ownFault(id, input.ac.charger_dc_fault);
      }
    for (const source of sourceDesigns) {
      ownFault('domain.source.' + source.id, source.input_fault);
      ownFault('charging.' + source.id + '.dc', source.output_fault);
      if (source.reversible)
        ownFault('charging.' + source.id + '.input', source.reversible.reverse_fault);
    }
    for (const entry of basis.converter_faults ?? []) {
      const supply = requirements.supplies.find((route) => route.to === 'demand.' + entry.load_id);
      const conversion = supply?.edge_ids
        .map((id) => graph.edges.find((edge) => edge.id === id))
        .reverse()
        .find((edge) => edge?.kind === 'power_path');
      if (conversion) ownFault(conversion.to, entry.output);
    }
  }
  const physicalSources = [
    ...sources.map(({ id }) => id),
    ...sourceDesigns
      .filter(({ id }) => !solarDomains.has('domain.source.' + id))
      .map(({ id }) => 'domain.source.' + id),
  ];
  const completeFaults =
    usesAutomaticDcFaults(input) ||
    (coordinated ? physicalSources.every((id) => sourceFaults.has(id)) : !!basis.fault);
  const proposed: (Omit<Lead, 'cable'> & {
    cable_id: string;
    physical_id: string;
    case_currents_a: number[];
    fault?: DcDesignFault;
  })[] = [];
  const mirrored = original.filter(
    (wire) => [wire.from, wire.to].includes('storage.dc') && [wire.from, wire.to].includes('house'),
  );
  const pairedCable = new Map<string, DcDesignCable>();
  const selectedFeederRatings = new Map<string, { nominal: number; strict: boolean }>();

  const wireFaults = new Map<string, DcDesignFault>();
  const reversePair = (wire: Wire) =>
    isInstalledDesign(input)
      ? original.find((other) => wire.from === other.to && wire.to === other.from)
      : undefined;
  const wirePhysicalId = (wire: Wire) =>
    mirrored.some((mirror) => mirror.id === wire.id)
      ? 'storage-pair'
      : reversePair(wire)
        ? [wire.id, reversePair(wire)!.id].sort().join('.')
        : wire.id;
  const addLead = (
    lead: Lead,
    from: Endpoint | undefined,
    to: Endpoint | undefined,
    returnFrom = from,
    returnTo = to,
    demandWire = lead.wire,
    faultReturnWire?: string,
  ) => {
    const { run, returnLink } = emitRun(
      lead,
      from,
      to,
      basis,
      returnFrom,
      returnTo,
      basis.currentTerminalRatings,
    );
    if (returnLink && !faultReturnWire) return_links.push(returnLink);
    const { cable, ...parameters } = lead;
    const fault = wireFaults.get(demandWire.id);
    proposed.push({
      ...parameters,
      cable_id: cable.id,
      physical_id: wirePhysicalId(lead.wire),
      ...(fault ? { fault } : {}),
      case_currents_a: flows.map(
        (flow) => (flow.get(demandWire.id) ?? 0) / (lead.voltage_v - basis.maximum_drop_v),
      ),
    });
    if (faultReturnWire) {
      const {
        return_leg: _leg,
        return_terminations: _terms,
        return_endpoints: _ends,
        return_link_ids: _links,
        ...positive
      } = run;
      return { ...positive, fault_return_wire_edge_id: faultReturnWire };
    }
    return run;
  };

  for (const wire of original) {
    const d = domain(wire.from),
      volts = d.nominal_voltage_v!;
    const physicalId = wirePhysicalId(wire);
    const mirroredWire = physicalId === 'storage-pair' || reversePair(wire) !== undefined;
    const paired = original.filter((other) => wirePhysicalId(other) === physicalId);
    const from = endpoints.get(wire.from),
      to = endpoints.get(wire.to);
    const load = input.loads.find((r) => wire.to === 'demand.' + r.id);
    // A declared load owns its branch duty even if its first scheduled use
    // falls after the finite mission. This sizes the physical branch only
    // and gives no operating credit to the untested upstream route.
    let watts = Math.max(
      ...paired.map((other) => peaks.get(other.id) ?? 0),
      input.schema_version === 'dc-system-design.v9' || usesExpandedFit(input)
        ? (load?.running_power_w ?? 0)
        : 0,
    );
    const remoteGroup = input.distribution_groups?.find(
      ({ id }) =>
        (wire.to === 'domain.distribution.secondary.' + id &&
          wire.from === 'domain.distribution.house') ||
        (wire.from === 'domain.distribution.secondary.' + id &&
          wire.to === 'domain.distribution.house'),
    );
    const mainFeeder = wire.from === 'house' && wire.to === 'domain.distribution.house';
    const feeder = input.protected_feeders?.find(
      ({ feeder_id }) => feeder_id === (mainFeeder ? 'main' : remoteGroup?.id),
    );
    const routes = feeder
      ? requirements.supplies.filter((route) => route.edge_ids.includes(wire.id))
      : [];
    const feedersLoads = routes.flatMap((route) => {
      const demand = input.loads.find(({ id }) => route.to === 'demand.' + id);
      return demand ? [{ route, demand }] : [];
    });
    const interlock = feeder?.interlock;
    const controller = interlock && input.catalog.find(({ id }) => id === interlock.component_id);
    const mechanicalControl =
      controller &&
      hasCurrentCanonicalVerification(controller) &&
      correctionAuthority(input, interlock!.assumption_id)
        ? controller.operating_exclusion_controls?.find(({ id }) => id === interlock!.control_id)
        : undefined;
    const couplings = interlock?.couplings.map(({ output_id, load_id }) => ({
      output_id,
      demand_id: 'demand.' + load_id,
    }));
    const keyedStates =
      interlock &&
      captiveKeyStates(
        mechanicalControl,
        routes.map(({ to }) => to),
        couplings!,
      );
    if (feeder) {
      if (
        mirroredWire ||
        !feedersLoads.length ||
        feedersLoads.length !== routes.length ||
        feedersLoads.some(
          ({ route, demand }) =>
            demand.voltage_v !== volts ||
            route.edge_ids
              .slice(route.edge_ids.indexOf(wire.id) + 1)
              .some((id) => graph.edges.find((edge) => edge.id === id)?.kind !== 'wire'),
        )
      )
        return {
          status: 'unresolved' as const,
          issue:
            'Protected feeder needs exact same-voltage radial load routes at ' + feeder.feeder_id,
        };
      // The operating schedule can exercise the feeder, but only the entire
      // connected demand envelope can establish its coincident sizing duty.
      if (interlock && !keyedStates)
        return {
          status: 'unresolved' as const,
          issue:
            'Feeder reduction needs exact fitted captive-key compatibility at ' + feeder.feeder_id,
        };
      watts = Math.max(
        ...(keyedStates ?? [{ demandIds: routes.map(({ to }) => to) }]).map(({ demandIds }) =>
          feedersLoads.reduce(
            (total, { route, demand }) =>
              total + (demandIds.includes(route.to) ? demand.running_power_w : 0),
            0,
          ),
        ),
      );
    }
    const length =
      remoteGroup?.feeder_length_m ??
      load?.branch_length_m ??
      (wire.to === 'domain.distribution.house' ||
      (wire.from === 'domain.distribution.house' && wire.to === 'house')
        ? basis.feeder_length_m
        : sourceDesigns.some(
              (source) =>
                wire.from === 'domain.source.' + source.id ||
                (source.reversible && wire.to === 'domain.source.' + source.id),
            )
          ? basis.source_lead_length_m
          : wire.from === 'storage.dc' || wire.to === 'storage.dc'
            ? basis.feeder_length_m
            : basis.converter_lead_length_m);
    const integralFloor = Math.max(
      0,
      ...publishedIntegral
        .filter((p) => connected(p.source.id, wire.from))
        .map(({ source, value }) =>
          source.id === 'storage.dc' && installedStorage
            ? Math.max(
                value.protected_conductor_minimum_a,
                installedStorage.series_protection_floor_a,
              )
            : value.protected_conductor_minimum_a,
        ),
    );
    const reachableFeeds = physicalSources.filter((endpoint) => connected(endpoint, wire.from));
    const feed_endpoints = isInstalledDesign(input)
      ? reachableFeeds
      : sources.filter((s) => connected(s.id, wire.from)).map((s) => s.id);
    const reversibleDomain = sourceDesigns.find(
      (source) => source.reversible && d.id === 'domain.source.' + source.id,
    );
    const localFault = coordinated
      ? reachableFeeds.length > 1
        ? applicableFault(
            reversibleDomain?.reversible?.combined_fault ?? basis.combined_house_fault,
            volts,
          )
        : sourceFaults.get(reachableFeeds[0] ?? '')
      : undefined;
    if (localFault) wireFaults.set(wire.id, localFault);
    // The generated radial feeder precedes its branch wiring. Use the last
    // already selected feeder on each route to size its line-side approaches.
    const upstreamFeeders = selectedFeederRatings.size
      ? requirements.supplies.flatMap((route) => {
          const wirePosition = route.edge_ids.indexOf(wire.id);
          if (wirePosition < 0) return [];
          return route.edge_ids
            .slice(0, wirePosition)
            .flatMap((id) => selectedFeederRatings.get(id) ?? [])
            .slice(-1);
        })
      : [];
    const approachFloor = Math.max(integralFloor, ...upstreamFeeders.map(({ nominal }) => nominal));
    const strictApproach = upstreamFeeders.some(
      ({ nominal, strict }) => nominal === approachFloor && strict,
    );
    const branchFault = coordinated ? localFault : basis.fault;
    const wireBasis = localFault ? { ...basis, fault: localFault } : basis;
    const fixed =
      feeder?.fixed_protector_id ??
      (usesAutomaticDcFaults(input) ? load?.fixed_protector_id : undefined);
    const inventory = fixed ? input.catalog.filter(({ id }) => id === fixed) : input.catalog;
    const reverseContact = feeder?.supply_contact === 'load';
    const available =
      load || feeder
        ? breakerOptions(inventory, volts, basis.ambient_c, input, basis.assumption_id).filter(
            ({ rating }) => !reverseContact || rating.breaker?.direction === 'bidirectional',
          )
        : [];
    const cableStock = feeder?.fixed_cable_id
      ? input.cables.filter(({ id }) => id === feeder.fixed_cable_id)
      : input.cables;
    if (!cableStock.length)
      return {
        status: 'unresolved' as const,
        issue: 'No stock evidence for fixed feeder cable ' + feeder?.fixed_cable_id,
      };
    if (fixed && (!available.length || length <= basis.source_to_protector_length_m)) {
      const record = inventory[0];
      return {
        issue: 'Retained protector cannot be fitted at ' + wire.id + ': ' + fixed,
        status:
          record && hasCurrentCanonicalVerification(record)
            ? ('blocked' as const)
            : ('unresolved' as const),
      };
    }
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
      ...cableStock.map(
        ({ cable }) =>
          correctedConductorAmpacity(cable, basis.correctionAuthority, basis.ambient_c) ?? 0,
      ),
    );
    const screening = rankDiscreteProtection(
      available.map(({ rating }, index) => {
        const fault = branchFault,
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
    if (!device || (!load && !feeder) || length <= basis.source_to_protector_length_m) {
      if (feeder || load?.protection_design || load?.standards_circuit_id)
        return {
          status: 'unresolved' as const,
          issue:
            'No exact fitted protection position for declared circuit requirements at ' +
            (feeder?.feeder_id ?? load?.id),
        };
      const pairedMainFeeder = paired.some(
        (edge) => edge.from === 'house' && edge.to === 'domain.distribution.house',
      );
      const parallel = input.parallel_feeders?.find((entry) =>
        entry.equipment_binding
          ? [wire.from, wire.to].includes(entry.equipment_binding)
          : entry.feeder_id === (pairedMainFeeder ? 'main' : remoteGroup?.id),
      );
      const mode = parallel && feederModes.get(parallel.feeder_id);
      const sharing =
        mode === 'parallel' && parallel?.shared_current
          ? {
              ...parallel.shared_current,
              ...(parallel.equipment_binding
                ? { equipment_binding_id: parallel.equipment_binding }
                : {}),
              aggregate_current_a: watts / (volts - basis.maximum_drop_v),
              sending_voltage_v: volts,
              maximum_drop_v: basis.maximum_drop_v,
              ambient_c: basis.ambient_c,
            }
          : undefined;
      const reused = mirroredWire ? pairedCable.get(physicalId) : undefined;
      const lead = proposeLead(
        wire,
        watts,
        volts,
        length,
        reused ? [reused] : input.cables,
        {
          ...wireBasis,
          ...(strictApproach ? { strictProtectionFloor: true } : {}),
          ...(input.active_installation ? { physicalKey: physicalId } : {}),
        },
        approachFloor,
        from,
        to,
        choose,
        length,
        undefined,
        sharing && parallel
          ? {
              sharing,
              positive_count: parallel.positive_count,
              negative_count: parallel.negative_count,
              hasProjectBasis: (id) =>
                input.assumptions.some(
                  (a) => a.id === id && a.origin === 'project' && !!a.statement.trim(),
                ),
            }
          : undefined,
      );
      if (mirroredWire) pairedCable.set(physicalId, lead.cable);
      const fitted = addLead(lead, from, to);
      const run: FittedConductorRun =
        parallel &&
        (input.schema_version === 'dc-system-design.v11' ||
          input.schema_version === 'dc-system-design.v12' ||
          input.schema_version === 'dc-system-design.v13' ||
          usesAutomaticDcFaults(input))
          ? {
              ...fitted,
              fault_exposure: {
                scope: 'concurrent_feeds',
                ...(parallel.simultaneous_fault
                  ? { simultaneous: parallel.simultaneous_fault }
                  : {}),
              },
            }
          : fitted;
      fitted_conductors.push(
        parallel && mode === 'parallel' && run.return_leg
          ? {
              ...run,
              parallel_feeder: {
                assumption_id: parallel.assumption_id,
                sharing_basis: sharing
                  ? 'bounded_resistance_sharing'
                  : 'full_circuit_current_per_leg',
                ...(sharing ? { shared_current: sharing } : {}),
                additional_legs: [
                  ...(parallel.positive_count === 2
                    ? [
                        {
                          id: physicalId + '.parallel-positive',
                          conductor: 'positive' as const,
                          leg: applyPhysicalRoute(
                            input.active_installation
                              ? { ...lead.cable.cable, length_m: length }
                              : run.outgoing,
                            declaredPhysicalRoute(input, physicalId + '.parallel-positive'),
                          ),
                          terminations: (run.terminations ?? []).map((term) => ({ ...term })),
                        },
                      ]
                    : []),
                  ...(parallel.negative_count === 2
                    ? [
                        {
                          id: physicalId + '.parallel-negative',
                          conductor: 'negative' as const,
                          leg: applyPhysicalRoute(
                            input.active_installation
                              ? { ...lead.cable.cable, length_m: length }
                              : run.return_leg,
                            declaredPhysicalRoute(input, physicalId + '.parallel-negative'),
                          ),
                          terminations: (run.return_terminations ?? []).map((term) => ({
                            ...term,
                          })),
                        },
                      ]
                    : []),
                ],
              },
            }
          : run,
      );
      continue;
    }
    const strictFeeder =
      !!feeder?.protection_design?.conductor_ampacity_above_nominal &&
      correctionAuthority(input, feeder.protection_design.assumption_id);
    if (feeder)
      selectedFeederRatings.set(wire.id, {
        nominal: device.rating.nominal_a ?? device.rating.continuous_a,
        strict: strictFeeder,
      });
    const controllerId = interlock && 'feeder-interlock.' + feeder!.feeder_id;
    if (controller && controllerId)
      fittedInstances.push({ id: controllerId, status: 'selected', component_id: controller.id });
    const instance_id = feeder
      ? 'feeder-protector.' + feeder.feeder_id
      : 'branch-protector.' + load!.id;
    const line = {
      id: instance_id + '.line',
      instance_id,
      domain_id: d.id,
      port_id: reverseContact ? device.load : device.line,
    };
    const output = {
      id: instance_id + '.load',
      instance_id,
      domain_id: d.id,
      port_id: reverseContact ? device.line : device.load,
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
      ...(feeder ? { to_domain_id: domain(wire.to).id } : {}),
      edges: [before, contact, after],
    });
    const supply_id = feeder ? feedersLoads[0]!.route.id : 'supply.' + load!.id;
    const route = requirements.supplies.find((s) => s.id === supply_id)!;
    const precedingEdges = feeder
      ? route.edge_ids.slice(0, route.edge_ids.indexOf(wire.id))
      : route.edge_ids;
    const upstream =
      [...precedingEdges].reverse().reduce<Endpoint | undefined>((prior, id) => {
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
    // The negative branch terminates at the exact upstream rail in v14,
    // including branches on the main distribution. The single-pole breaker
    // does not gain a second negative return to the remote supplying source.
    const radialBranch =
      usesAutomaticDcFaults(input) ||
      input.distribution_groups?.some(({ load_ids }) => !!load && load_ids.includes(load.id));
    const beforeLead = proposeLead(
      before,
      watts,
      volts,
      basis.source_to_protector_length_m,
      input.cables,
      strictApproach ? { ...wireBasis, strictProtectionFloor: true } : wireBasis,
      approachFloor,
      from,
      lineEnd,
      choose,
      radialBranch ? 0 : upstreamLength,
    );
    const afterLead = proposeLead(
      after,
      watts,
      volts,
      length - basis.source_to_protector_length_m,
      cableStock,
      strictFeeder ? { ...wireBasis, strictProtectionFloor: true } : wireBasis,
      feeder ? (device.rating.nominal_a ?? device.rating.continuous_a) : device.rating.continuous_a,
      outputEnd,
      to,
      choose,
      radialBranch ? length : length + upstreamLength,
    );
    const linePoint = pair(lineEnd, 'positive');
    const compatibleLine =
      beforeLead.adequate === true &&
      attachment(
        lineEnd,
        line.id,
        'positive',
        beforeLead.cable,
        volts,
        current,
        basis.ambient_c,
        basis.currentTerminalRatings,
      ).mating_verified;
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
    fitted_conductors.push(
      addLead(beforeLead, from, lineEnd, upstream, from, wire, radialBranch ? after.id : undefined),
    );
    const run = addLead(afterLead, outputEnd, to, radialBranch ? from : upstream, to, wire);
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
    const feederLoads = feedersLoads.flatMap(({ route, demand }) => {
      const endpoint = endpoints.get(route.to);
      const envelope = endpoint?.record.ports
        ?.find(({ id }) => id === endpoint.binding.port_id)
        ?.circuit_operating_envelopes?.find(
          (row) =>
            row.use === 'load' &&
            !row.additional_conditions?.length &&
            row.continuous_w === demand.running_power_w &&
            !row.conversion,
        );
      return endpoint && envelope
        ? [
            {
              binding_id: endpoint.binding.id,
              envelope_id: envelope.id,
              project_demand_id: route.to,
            },
          ]
        : [];
    });
    if (feeder && (!sourceEnvelope || !upstream || feederLoads.length !== feedersLoads.length))
      return {
        status: 'unresolved' as const,
        issue:
          'Feeder sizing needs exact source and connected load envelopes at ' + feeder.feeder_id,
      };
    if (load?.standards_circuit_id && (!sourceEnvelope || !loadEnvelope))
      return {
        status: 'unresolved' as const,
        issue:
          'Applicable standards sizing needs established branch operating envelopes at ' + load.id,
      };
    installed_circuits.push({
      supply_id,
      protective_edge_id: contact.id,
      assumption_id: basis.assumption_id,
      working_voltage_v:
        coordinated && branchFault && 'working_voltage_v' in branchFault
          ? (branchFault.working_voltage_v as DcDesignFault['working_voltage_v'])
          : { min: volts, max: volts },
      continuous_load_a: current,
      ...(load?.tested_protection_combination
        ? {
            tested_protection_combination: {
              combination_id: load.tested_protection_combination.combination_id,
              upstream_protective_edge_id:
                'feeder-protector.' + load.tested_protection_combination.feeder_id + '.device',
              assumption_id: load.tested_protection_combination.assumption_id,
              ...(load.tested_protection_combination.arrangement_association
                ? {
                    arrangement_association:
                      load.tested_protection_combination.arrangement_association,
                  }
                : {}),
            },
          }
        : {}),
      ...((feeder ?? load)?.protection_design
        ? { protection_design: (feeder ?? load)!.protection_design }
        : {}),
      maximum_drop_v: basis.maximum_drop_v,
      ambient_c: basis.ambient_c,
      ...(branchFault
        ? {
            fault: {
              prospective_a: branchFault.prospective_a,
              dc_time_constant_ms: branchFault.dc_time_constant_ms,
              maximum_clearing_s: branchFault.maximum_clearing_s,
              basis_id:
                coordinated && 'assumption_id' in branchFault
                  ? (branchFault.assumption_id as string)
                  : basis.combined_fault_basis_id!,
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
      ...(feeder
        ? {
            sizing: {
              project_scope: 'feeder' as const,
              feeder: {
                distribution_endpoint_id: wire.to,
                ...(feeder.return_tap_assumption_id
                  ? { return_tap_assumption_id: feeder.return_tap_assumption_id }
                  : {}),
                ...(interlock && controllerId
                  ? {
                      captive_key: {
                        controller_instance_id: controllerId,
                        control_id: interlock.control_id,
                        assumption_id: interlock.assumption_id,
                        couplings: couplings!.map((spec) => ({
                          ...spec,
                          protective_edge_id:
                            'branch-protector.' +
                            spec.demand_id.slice('demand.'.length) +
                            '.device',
                        })),
                      },
                    }
                  : {}),
                demands: feedersLoads.map(({ route, demand }) => ({
                  demand_id: route.to,
                  maximum_power_w: demand.running_power_w,
                })),
              },
              ...(feeder.standards_circuit_id
                ? { standards_circuit_id: feeder.standards_circuit_id }
                : {}),
              coverage_assumption_id: basis.assumption_id,
              backfeed: 'excluded' as const,
              cases: (
                keyedStates ?? [
                  { id: 'coincident-envelope', demandIds: routes.map(({ to }) => to) },
                ]
              ).map(({ id, demandIds }) => ({
                id,
                direction: 'forward' as const,
                sources: [
                  {
                    binding_id:
                      installedStorage && upstream!.binding.id === 'storage.dc'
                        ? installedStorage.rail.id
                        : upstream!.binding.id,
                    envelope_id: sourceEnvelope!.id,
                  },
                ],
                loads: feederLoads.filter(({ project_demand_id }) =>
                  demandIds.includes(project_demand_id),
                ),
              })),
            },
          }
        : upstream && sourceEnvelope && to && loadEnvelope
          ? {
              sizing: {
                project_scope: 'branch' as const,
                ...(load?.standards_circuit_id
                  ? { standards_circuit_id: load.standards_circuit_id }
                  : {}),
                coverage_assumption_id: basis.assumption_id,
                backfeed: 'excluded',
                cases: [
                  {
                    id: 'continuous-envelope',
                    direction: 'forward',
                    sources:
                      upstream && sourceEnvelope
                        ? [
                            {
                              binding_id:
                                installedStorage && upstream.binding.id === 'storage.dc'
                                  ? installedStorage.rail.id
                                  : upstream.binding.id,
                              envelope_id: sourceEnvelope.id,
                            },
                          ]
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
  const fault_findings:
    | {
        source_endpoint_id: string;
        premise: DcDesignFault | NonNullable<InstalledCircuitWitness['fault']> | null;
        status: 'established' | 'unresolved';
      }[]
    | undefined =
    coordinated && !usesAutomaticDcFaults(input)
      ? [
          ...physicalSources.map((source_endpoint_id) => ({
            source_endpoint_id,
            premise: sourceFaults.get(source_endpoint_id) ?? null,
            status: sourceFaults.has(source_endpoint_id)
              ? ('established' as const)
              : ('unresolved' as const),
          })),
          ...installed_circuits.map((circuit) => ({
            source_endpoint_id: circuit.supply_id,
            premise: circuit.fault ?? null,
            status: circuit.fault ? ('established' as const) : ('unresolved' as const),
          })),
        ]
      : undefined;
  const integral_uses = publishedIntegral.flatMap(({ source }) => {
    const sourceFault = sourceFaults.get(source.id);
    const envelope = coordinated ? sourceFault : basis.fault;
    if (!envelope) return [];
    const wire_edge_ids = wires
      .filter((r) => connected(source.id, r.wire.from) || connected(source.id, r.wire.to))
      .map((r) => r.wire.id);
    return wire_edge_ids.length
      ? [
          {
            source_endpoint_id: source.id,
            wire_edge_ids,
            maximum_voltage_v:
              sourceFault?.working_voltage_v.max ?? domain(source.id).nominal_voltage_v!,
            prospective_fault_a: envelope.prospective_a.max,
            ...(input.schema_version === 'dc-system-design.v11' ||
            input.schema_version === 'dc-system-design.v12' ||
            input.schema_version === 'dc-system-design.v13' ||
            usesAutomaticDcFaults(input)
              ? { minimum_prospective_fault_a: envelope.prospective_a.min }
              : {}),
            allowable_clearing_s: envelope.maximum_clearing_s,
            dc_time_constant_ms: envelope.dc_time_constant_ms,
            assumption_id: sourceFault?.assumption_id ?? basis.combined_fault_basis_id!,
          },
        ]
      : [];
  });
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
            version: input.protected_feeders
              ? 'fitted-route-refinement.v2'
              : 'fitted-route-refinement.v1',
            selection_digest: selection.result_digest,
            candidate_id: candidate.id,
            segments,
          },
        }
      : {}),
    ...(input.automatic_dc_fault_basis
      ? { automatic_dc_faults: { basis: input.automatic_dc_fault_basis } }
      : {}),
    source_protection: {
      inventory: completeFaults ? 'complete' : 'partial',
      resolve_exposed_zones: 'exact_source_coverage',
      assumption_id: basis.assumption_id,
      physical_endpoints,
      integral_uses,
      ...(externalSources.size
        ? {
            external_source_bindings: Array.from(externalSources, ([domain_id, endpoint]) => ({
              domain_id,
              binding_id: endpoint.binding.id,
            })),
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
    usesAutomaticDcFaults(input),
    input.fitted_operation?.operating_model === currentFittedOperatingModel,
    basis.currentTerminalRatings,
  );
  const physical_circuits = coordinated
    ? Array.from(new Set(proposed.map((lead) => lead.physical_id)), (physical_id) => {
        const routes = proposed.filter((lead) => lead.physical_id === physical_id);
        const owner = routes[0]!;
        const run = [
          ...(allocated.handoff.fitted_conductors ?? []),
          ...(allocated.handoff.installed_circuits ?? []).flatMap((circuit) => circuit.runs),
        ].find((entry) => entry.wire_edge_id === owner.wire.id)!;
        const modelResistance = (conductor: 'positive' | 'negative') => {
          const primary = conductor === 'positive' ? run.outgoing : run.return_leg;
          if (!primary) return;
          const legs = [
            primary,
            ...run
              .parallel_feeder!.additional_legs.filter((item) => item.conductor === conductor)
              .map(({ leg }) => leg),
          ];
          const resistances = legs.map((leg) =>
            circuitLegResistance(leg, (id) =>
              input.assumptions.some(
                (basis) => basis.id === id && basis.origin === 'project' && basis.statement.trim(),
              ),
            ),
          );
          return resistances.every((resistance) => resistance !== undefined && resistance > 0)
            ? 1 / resistances.reduce<number>((sum, resistance) => sum + 1 / resistance!, 0)
            : undefined;
        };
        const positiveOhms = run.parallel_feeder ? modelResistance('positive') : undefined;
        const negativeOhms = run.parallel_feeder ? modelResistance('negative') : undefined;
        return {
          id: physical_id,
          cable_id: owner.cable_id,
          ...(positiveOhms !== undefined && negativeOhms !== undefined
            ? { modeled_conductor_loop_ohm: positiveOhms + negativeOhms }
            : {}),
          positive_conductor: run.outgoing,
          ...(run.return_leg ? { negative_conductor: run.return_leg } : {}),
          ...(run.fault_return_wire_edge_id
            ? { fault_return_wire_edge_id: run.fault_return_wire_edge_id }
            : {}),
          ...(run.parallel_feeder ? { parallel_feeder: run.parallel_feeder } : {}),
          ...(run.fault_exposure ? { fault_exposure: run.fault_exposure } : {}),
          positive_terminations: run.terminations ?? [],
          negative_terminations: run.return_terminations ?? [],
          directions: routes.map((lead) => ({
            wire_edge_id: lead.wire.id,
            from: lead.wire.from,
            to: lead.wire.to,
            continuous_case_currents_a: lead.case_currents_a,
          })),
        };
      })
    : undefined;
  const shared = isInstalledDesign(input)
    ? physical_circuits?.flatMap((circuit) =>
        circuit.directions.length === 2
          ? [
              {
                id: circuit.id,
                wire_edge_ids: [
                  circuit.directions[0]!.wire_edge_id,
                  circuit.directions[1]!.wire_edge_id,
                ] as const,
              },
            ]
          : [],
      )
    : undefined;
  const physicalStudy = allocated.handoff.automatic_dc_faults;
  const tapBindings =
    physicalStudy && usesPhysicalDcFaultGeometry(physicalStudy.basis)
      ? (allocated.handoff.installed_circuits ?? []).flatMap((circuit) => {
          const declaration = physicalStudy.basis.branch_return_taps?.filter(
            ({ load_id }) =>
              circuit.protective_edge_id === 'branch-protector.' + load_id + '.device',
          );
          const assumptionId =
            circuit.sizing?.feeder?.return_tap_assumption_id ??
            (declaration?.length === 1 ? declaration[0]!.assumption_id : undefined);
          if (!assumptionId) return [];
          const run = circuit.runs[0];
          const terminal = run?.return_terminations?.find(
            ({ endpoint_id }) => endpoint_id === run.return_endpoints?.[0],
          );
          return run && terminal?.point_id
            ? [
                {
                  protective_edge_id: circuit.protective_edge_id,
                  negative_wire_edge_id: run.wire_edge_id,
                  negative_binding_id: terminal.endpoint_id,
                  negative_point_id: terminal.point_id,
                  assumption_id: assumptionId,
                },
              ]
            : [];
        })
      : undefined;
  return {
    handoff: {
      ...allocated.handoff,
      ...(shared?.length ? { shared_dc_cables: shared } : {}),
      ...(physicalStudy && tapBindings
        ? {
            automatic_dc_faults: { ...physicalStudy, branch_return_taps: tapBindings },
          }
        : {}),
    },
    proposed,
    ...(physical_circuits ? { physical_circuits } : {}),
    ...(fault_findings ? { fault_findings } : {}),
    attachment_decisions: allocated.decisions,
    envelope_declared: input.assumptions.some(
      (a) =>
        a.origin === 'project' &&
        a.id === basis.operating_case_limit?.assumption_id &&
        a.statement.trim(),
    ),
  };
}

/** PV input strings have different potentials within the same source domain.
 * Use the common conductor and field attachment selectors while keeping the
 * emitted sections on their exact physical poles. */
export function fitDcPvArray(
  input: DcDesignInput,
  choice: DcSolarArrayChoice,
  envelope: ReturnType<typeof evaluateSolarArray>,
  controller: ComponentLibraryRecord,
  controllerBinding: InstalledPowerBinding,
  choose: ChooseDesignOption,
) {
  const solar = input.solar!;
  const exact = usesExactPv(input);
  const domain_id = controllerBinding.domain_id;
  const routing = solar.routing;
  const volts = envelope.max_voc_v ?? choice.reference_vmp_v;
  const current = envelope.per_string_isc_a ?? choice.reference_imp_a / choice.parallel_count;
  if (volts <= routing.maximum_string_drop_v) return;
  const basis = {
    ...(input.active_installation
      ? { practicalRoute: (id: string) => declaredPhysicalRoute(input, id), singleConductor: true }
      : {}),
    ...input.installation,
    currentTerminalRatings: input.published_rating_basis === 'published-rating-applicability.v2',
    correctionAuthority: (id: string) => correctionAuthority(input, id),
    assumption_id: routing.assumption_id,
    maximum_drop_v: routing.maximum_string_drop_v,
  };
  const instances: NonNullable<FittedWiringHandoff['component_instances']>[number][] = [];
  const endpoints = new Map<string, Endpoint>();
  const designCurrent = new Map<
    string,
    ReturnType<typeof proposeLead> & {
      physical_id: string;
      case_currents_a: readonly number[];
    }
  >();
  const fitted: FittedConductorRun[] = [];
  const connectorRuns = new Map<
    string,
    { run: FittedConductorRun; assembly?: FittedDcCableAssembly }
  >();
  const ordinaryCables = exact
    ? input.cables.filter((cable) => !cable.assembly_component_id)
    : input.cables;
  if (!ordinaryCables.length) return;
  const endpoint = (instance_id: string, port_id: string, record: ComponentLibraryRecord) => {
    const id = instance_id + ':' + port_id;
    const value = { binding: { id, instance_id, port_id, domain_id }, record };
    endpoints.set(id, value);
    return value;
  };
  const strings = envelope.installation.strings.map((string) => {
    const controllerEnd = endpoint(controllerBinding.instance_id, string.terminal_id, controller);
    const members = Array.from({ length: string.series_count }, (_, index) => {
      const id = string.id + '.module.' + (index + 1);
      instances.push({ id, component_id: choice.module.id, status: 'selected' });
      return endpoint(id, choice.port_id, choice.module);
    });
    const routes: {
      from: Endpoint;
      to: Endpoint;
      poles: readonly ['positive' | 'negative', 'positive' | 'negative'];
      length: number;
    }[] = [
      {
        from: controllerEnd,
        to: members[0]!,
        poles: ['negative', 'negative'],
        length: routing.string_home_run_length_m,
      },
      ...members.slice(1).map((member, j) => ({
        from: members[j]!,
        to: member,
        poles: ['positive', 'negative'] as const,
        length: routing.intermodule_length_m,
      })),
    ];
    const priority = (rating: import('./installed-circuit.js').InterruptingApplication) =>
      rating.additional_conditions?.length ||
      dcFaultQualification(rating.interruption, solar.string_fault) !== 'satisfied' ||
      dcFaultQualification(rating.total_clearing, solar.string_fault) !== 'satisfied'
        ? 1
        : 0;
    const selected =
      solar.string_fault && routing.string_home_run_length_m > basis.source_to_protector_length_m
        ? choose(
            'pv-protector:' + string.id,
            breakerOptions(input.catalog, volts, basis.ambient_c, input, basis.assumption_id)
              .filter(
                (row) =>
                  row.rating.continuous_a >= current &&
                  row.rating.breaker?.direction === 'bidirectional' &&
                  row.record.switching?.controlled_relationship_ids.includes(row.relationship_id) &&
                  (choice.module.engineering_profile?.pv?.max_series_fuse_a?.value ?? Infinity) >=
                    (row.rating.nominal_a ?? row.rating.continuous_a),
              )
              .sort((a, b) => (exact ? priority(a.rating) - priority(b.rating) : 0)),
            ({ record, rating }) =>
              exact && record.circuit_protection?.kind === 'breaker'
                ? record.id + ':' + record.circuit_protection.applications.indexOf(rating)
                : record.id,
          )
        : undefined;
    let protector: InstalledPvArray['strings'][number]['protector'];
    if (selected) {
      const id = string.id + '.protector';
      const { line, load, record, relationship_id } = selected;
      const lineEnd = endpoint(id, line, record);
      const loadEnd = endpoint(id, load, record);
      const closed = record.switching?.configurations.find((row) =>
        row.active_relationship_ids.includes(relationship_id),
      );
      const open = record.switching?.configurations.find(
        (row) => !row.active_relationship_ids.includes(relationship_id),
      );
      protector = {
        instance_id: id,
        relationship_id,
        line_port_id: line,
        load_port_id: load,
        ...(exact && record.circuit_protection?.kind === 'breaker'
          ? { application_index: record.circuit_protection.applications.indexOf(selected.rating) }
          : {}),
        ...(closed ? { closed_configuration_id: closed.id } : {}),
        ...(open ? { open_configuration_id: open.id } : {}),
      };
      instances.push({ id, component_id: record.id, status: 'selected' });
      routes.push(
        {
          from: members.at(-1)!,
          to: lineEnd,
          poles: ['positive', 'positive'],
          length: basis.source_to_protector_length_m,
        },
        {
          from: loadEnd,
          to: controllerEnd,
          poles: ['positive', 'positive'],
          length: routing.string_home_run_length_m - basis.source_to_protector_length_m,
        },
      );
    } else {
      routes.push({
        from: members.at(-1)!,
        to: controllerEnd,
        poles: ['positive', 'positive'],
        length: routing.string_home_run_length_m,
      });
    }
    const wireIds = routes.map(({ from, to, poles, length }, index) => {
      const id = string.id + '.wire.' + (index + 1);
      const wire = { id, kind: 'wire' as const, from: from.binding.id, to: to.binding.id };
      const points = [pair(from, poles[0]), pair(to, poles[1])] as const;
      const mating = exact && points.some((point) => point?.connection_kind === 'mating_connector');
      const ends = [matingPoint(from.record, points[0]), matingPoint(to.record, points[1])];
      const options = mating
        ? input.cables.flatMap((cable) => {
            const record = input.catalog.find((row) => row.id === cable.assembly_component_id);
            const published = record?.preterminated_dc_cable;
            if (
              !record ||
              !hasCurrentCanonicalVerification(record) ||
              !published ||
              published.length_m !== length
            )
              return [];
            const [first, second] = published.end_point_ids;
            return [
              [first, second],
              [second, first],
            ].map(([from_point_id, to_point_id]) => {
              const joint = { from_point_id: from_point_id!, to_point_id: to_point_id! };
              const cableEnds = [joint.from_point_id, joint.to_point_id].map((id) =>
                matingPoint(
                  record,
                  record.connection_points?.find((point) => point.id === id),
                ),
              );
              const state = statusOf([
                pvCableAssemblyFit(record, joint, { ...cable.cable, length_m: length }),
                pvCableEndFit(
                  record,
                  joint.from_point_id,
                  points[0],
                  ends[0],
                  cableEnds[0],
                  poles[0],
                  !!input.solar_groups,
                ),
                pvCableEndFit(
                  record,
                  joint.to_point_id,
                  points[1],
                  ends[1],
                  cableEnds[1],
                  poles[1],
                  !!input.solar_groups,
                ),
              ]);
              return { record, cable, joint, state };
            });
          })
        : [];
      const rank = { satisfied: 0, unresolved: 1, blocked: 2 };
      const joint = mating
        ? choose(
            'pv-mating:' + id,
            options.sort(
              (a, b) =>
                rank[a.state] - rank[b.state] ||
                order(a.cable.id, b.cable.id) ||
                order(a.joint.from_point_id, b.joint.from_point_id),
            ),
            (option) => option.cable.id + ':' + option.joint.from_point_id,
          )
        : undefined;
      const lead = proposeLead(
        wire,
        current * volts,
        volts,
        length,
        joint ? [joint.cable] : ordinaryCables,
        joint ? { ...basis, practicalRoute: undefined } : basis,
        selected?.rating.continuous_a ?? 0,
        from,
        to,
        choose,
        0,
        poles,
      );
      designCurrent.set(id, { ...lead, physical_id: id, case_currents_a: [lead.design_current_a] });
      if (mating) {
        const instance_id = id + '.assembly';
        if (joint)
          instances.push({ id: instance_id, component_id: joint.record.id, status: 'selected' });
        connectorRuns.set(id, {
          run: {
            wire_edge_id: id,
            outgoing: { ...lead.cable.cable, length_m: length },
            terminations: [from, to].map(({ binding }, i) => ({
              endpoint_id: binding.id,
              conductor: poles[i]!,
              ...(points[i] ? { point_id: points[i]!.id } : {}),
              ...(input.solar_groups &&
              joint?.record.preterminated_dc_cable?.field_end &&
              joint.record.preterminated_dc_cable.field_end.point_id ===
                (i === 0 ? joint.joint.from_point_id : joint.joint.to_point_id)
                ? attachment(
                    i === 0 ? from : to,
                    binding.id,
                    poles[i]!,
                    lead.cable,
                    volts,
                    lead.design_current_a,
                    basis.ambient_c,
                    basis.currentTerminalRatings,
                  )
                : {}),
            })),
          },
          ...(joint ? { assembly: { instance_id, ...joint.joint } } : {}),
        });
        return id;
      }
      fitted.push({
        wire_edge_id: id,
        outgoing: lead.fitted_positive ?? { ...lead.cable.cable, length_m: length },
        terminations: [from, to].map((point, i) =>
          attachment(
            point,
            point.binding.id,
            poles[i]!,
            lead.cable,
            volts,
            lead.positive_current_a ?? lead.design_current_a,
            basis.ambient_c,
            basis.currentTerminalRatings,
          ),
        ),
      });
      return id;
    });
    return {
      id: string.id,
      module_port_id: choice.port_id,
      module_instance_ids: members.map((member) => member.binding.instance_id),
      ...(protector ? { protector } : {}),
      wireIds,
    };
  });
  const allocated = checkDcAttachments(
    { fitted_conductors: fitted },
    endpoints,
    Array.from(endpoints.values(), ({ binding }) => binding),
    new Map(Array.from(endpoints, ([id, row]) => [id, row.record])),
    designCurrent,
    basis,
    choose,
    // The installed string proof owns the applicable current-limited or
    // protective-device withstand basis for each physical leg.
    true,
    false,
    basis.currentTerminalRatings,
  );
  const topology: InstalledPvArray = {
    version: usesExactPv(input) ? 'installed-pv-array.v2' : 'installed-pv-array.v1',
    source_domain_id: domain_id,
    input_binding_id: controllerBinding.id,
    controller_instance_id: controllerBinding.instance_id,
    installation: envelope.installation,
    assumption_id: routing.assumption_id,
    ...(solar.cell_conditions ? { cell_assumption_id: solar.cell_conditions.assumption_id } : {}),
    ambient_c: basis.ambient_c,
    maximum_string_drop_v: routing.maximum_string_drop_v,
    ...(solar.string_fault ? { fault: solar.string_fault } : {}),
    ...(solar.require_string_isolation === undefined
      ? {}
      : { require_string_isolation: solar.require_string_isolation }),
    strings: strings.map(({ wireIds, ...string }) => ({
      ...string,
      wires: wireIds.map((id) => {
        const connectorRun = connectorRuns.get(id);
        const run =
          connectorRun?.run ??
          allocated.handoff.fitted_conductors!.find((row) => row.wire_edge_id === id)!;
        const [from, to] = run.terminations!.map((term) => ({
          ...term,
          endpoint_id: endpoints.get(term.endpoint_id)!.binding.instance_id,
        }));
        return {
          id,
          cable_id: designCurrent.get(id)!.cable.id,
          leg: run.outgoing,
          from: from!,
          to: to!,
          ...(connectorRun?.assembly ? { connector_assembly: connectorRun.assembly } : {}),
        };
      }),
    })),
  };
  return { topology, instances, attachment_decisions: allocated.decisions };
}

/** Internal interconnects are actual individual conductors. A series midpoint
 * joins opposite terminal polarities at one physical connection. It is not a
 * second full-bank DC domain or a parallel return cable. */
export function fitDcStorageInterconnections(
  input: DcDesignInput,
  bank: ComponentLibraryRecord,
  proposal: NonNullable<ReturnType<typeof planDcStorageAssembly>>,
  cases: readonly { current_a: number; unavailable_strings: readonly number[] }[],
  choose: ChooseDesignOption,
) {
  const routing = input.storage.assembly?.routing;
  const volts = proposal.nominal_voltage_v;
  if (!routing || volts === null || volts <= routing.maximum_string_drop_v) return;
  const domain_id = 'storage.assembly';
  const installed = isInstalledDesign(input);
  const memberFault = input.storage.assembly?.member_fault;
  const stringFault = input.storage.assembly?.string_fault;
  const combinedFault = input.installation.combined_house_fault;
  const endpoints = new Map<string, Endpoint>();
  for (const member of proposal.strings.flatMap((entry) => entry.members)) {
    if (!member.port_id) return;
    const id = member.unit_id;
    endpoints.set(id, {
      binding: { id, instance_id: id, port_id: member.port_id, domain_id },
      record: bank,
    });
  }
  const panels = input.catalog
    .flatMap((record) => {
      if (record.product_role !== 'distribution_panel' || !hasCurrentCanonicalVerification(record))
        return [];
      const port = record.ports?.find(
        (entry) =>
          entry.domain === 'dc' &&
          (entry.direction === 'input' || (installed && entry.direction === 'bidirectional')) &&
          voltageFits(entry.voltage_v, volts),
      );
      return port ? [{ record, port }] : [];
    })
    .sort((a, b) => order(a.record.id, b.record.id));
  const selected = choose('storage:internal-rail', panels, (panel) => panel.record.id);
  if (!selected) return;
  const hub = 'storage.bank-rail';
  const terminal = {
    binding: { id: hub, instance_id: hub, port_id: selected.port.id, domain_id },
    record: selected.record,
  };
  endpoints.set(hub, terminal);
  const basis = {
    ...(input.active_installation
      ? { practicalRoute: (id: string) => declaredPhysicalRoute(input, id), singleConductor: true }
      : {}),
    ...input.installation,
    currentTerminalRatings: input.published_rating_basis === 'published-rating-applicability.v2',
    correctionAuthority: (id: string) => correctionAuthority(input, id),
    maximum_drop_v: routing.maximum_string_drop_v,
    ...(installed && combinedFault ? { fault: combinedFault } : {}),
  };
  const devices = new Map<
    string,
    NonNullable<InstalledStorageAssembly['strings'][number]['protector']>
  >();
  let series_protection_floor_a = 0;
  const paths = new Map<string, string[]>();
  const addedInstances: NonNullable<FittedWiringHandoff['component_instances']>[number][] = [
    { id: hub, component_id: terminal.record.id, status: 'selected' },
    ...proposal.strings.flatMap((string) =>
      string.members.map((member) => ({
        id: member.unit_id,
        component_id: member.component_id,
        status: 'selected' as const,
      })),
    ),
  ];
  const duties = cases.map((row) =>
    storageAssemblyDuty(proposal, input, row.current_a, row.unavailable_strings),
  );
  const leads = new Map<
    string,
    Omit<Lead, 'cable'> & {
      cable_id: string;
      physical_id: string;
      case_currents_a: number[];
    }
  >();
  const fitted: FittedConductorRun[] = [];
  for (const string of proposal.strings) {
    const currents = duties.map((row) =>
      row.available_string_ids.includes(string.id) ? row.maximum_member_current_a : 0,
    );
    const peak = Math.max(0, ...currents.map((current) => current ?? 0));
    const options = installed
      ? breakerOptions(input.catalog, volts, basis.ambient_c, input, basis.assumption_id)
      : [];
    const eligible = options.filter(
      (row) =>
        row.rating.breaker?.direction === 'bidirectional' &&
        row.rating.continuous_a >= peak &&
        // A PV-rated protector can coexist in the E4 catalog. Its high
        // working voltage alone cannot rate interruption in the house loop.
        (!(input.solar || input.solar_groups) ||
          voltageFits(row.rating.interruption?.voltage_v, volts)) &&
        row.record.switching?.controlled_relationship_ids.includes(row.relationship_id),
    );
    const selectedProtection =
      installed && routing.end_lead_length_m > basis.source_to_protector_length_m
        ? choose(
            'storage:protector:' + string.id,
            eligible.length ? eligible : options.slice(0, 1),
            (row) => row.record.id,
          )
        : undefined;
    const designPath = [...string.proposed_conductors];
    if (selectedProtection) {
      const instance_id = string.id + '.protector';
      const { record, line, load, relationship_id } = selectedProtection;
      series_protection_floor_a += selectedProtection.rating.continuous_a;
      const lineup = record.switching?.configurations;
      const closed = lineup?.find((row) => row.active_relationship_ids.includes(relationship_id));
      const opened = lineup?.find((row) => !row.active_relationship_ids.includes(relationship_id));
      const lineId = instance_id + '.line',
        loadId = instance_id + '.load';
      for (const [id, port_id] of [
        [lineId, line],
        [loadId, load],
      ] as const)
        endpoints.set(id, { binding: { id, instance_id, port_id, domain_id }, record });
      addedInstances.push({ id: instance_id, component_id: record.id, status: 'selected' });
      const outgoing = designPath.pop()!;
      designPath.push(
        { ...outgoing, id: outgoing.id + '.before', to: { owner_id: lineId, point_id: null } },
        { ...outgoing, id: outgoing.id + '.after', from: { owner_id: loadId, point_id: null } },
      );
      devices.set(string.id, {
        instance_id,
        relationship_id,
        line_port_id: line,
        load_port_id: load,
        ...(closed ? { closed_configuration_id: closed.id } : {}),
        ...(opened ? { open_configuration_id: opened.id } : {}),
      });
    }
    paths.set(
      string.id,
      designPath.map((wire) => wire.id),
    );
    for (const conductor of designPath) {
      const endpoint = (ownerId: string) => endpoints.get(ownerId) ?? terminal;
      const from = endpoint(conductor.from.owner_id);
      const to = endpoint(conductor.to.owner_id);
      const endLead = from === terminal || to === terminal || conductor.id.includes('.outgoing.');
      const returnLead = conductor.id.endsWith('.return');
      const poles = returnLead
        ? (['negative', 'negative'] as const)
        : endLead
          ? (['positive', 'positive'] as const)
          : (['positive', 'negative'] as const);
      const wire = {
        id: conductor.id,
        kind: 'wire' as const,
        from: from.binding.id,
        to: to.binding.id,
      };
      const lead = proposeLead(
        wire,
        peak * volts,
        volts,
        conductor.id.endsWith('.before')
          ? basis.source_to_protector_length_m
          : conductor.id.endsWith('.after')
            ? routing.end_lead_length_m - basis.source_to_protector_length_m
            : endLead
              ? routing.end_lead_length_m
              : routing.series_link_length_m,
        input.cables,
        basis,
        selectedProtection?.rating.continuous_a ?? 0,
        from,
        to,
        choose,
        0,
        poles,
      );
      const { cable, ...values } = lead;
      const coefficient = volts / (volts - basis.maximum_drop_v);
      leads.set(wire.id, {
        ...values,
        cable_id: cable.id,
        physical_id: wire.id,
        case_currents_a: currents.map((current) => (current ?? 0) * coefficient),
      });
      const terminations = [from, to].map((point, index) =>
        attachment(
          point,
          point.binding.id,
          poles[index]!,
          cable,
          volts,
          lead.design_current_a,
          basis.ambient_c,
          basis.currentTerminalRatings,
        ),
      );
      fitted.push({
        wire_edge_id: wire.id,
        outgoing: lead.fitted_positive ?? { ...cable.cable, length_m: lead.length_m },
        terminations,
      });
    }
  }
  const allocated = checkDcAttachments(
    { fitted_conductors: fitted },
    endpoints,
    Array.from(endpoints.values(), ({ binding }) => binding),
    new Map(Array.from(endpoints, ([id, row]) => [id, row.record])),
    leads,
    basis,
    choose,
    false,
    false,
    basis.currentTerminalRatings,
  );
  const drops = proposal.strings.map((string) => {
    const values = paths.get(string.id)!.map((id) => leads.get(id)?.design_drop_v ?? null);
    return {
      string_id: string.id,
      maximum_drop_v: values.includes(null)
        ? null
        : values.reduce<number>((sum, value) => sum + (value ?? 0), 0),
    };
  });
  const topology: Omit<InstalledStorageAssembly, 'point'> | undefined = installed
    ? {
        version: 'installed-storage-assembly.v1',
        bank_binding_id: 'storage.dc',
        rail_binding_id: hub,
        assumption_id: proposal.basis.assumption_id,
        maximum_string_drop_v: routing.maximum_string_drop_v,
        ambient_c: basis.ambient_c,
        matching: proposal.matching,
        ...(memberFault ? { member_fault: memberFault } : {}),
        ...(stringFault ? { string_fault: stringFault } : {}),
        ...(combinedFault ? { combined_fault: combinedFault } : {}),
        ...(basis.overload ? { overload: basis.overload } : {}),
        strings: proposal.strings.map((string) => {
          const protector = devices.get(string.id);
          return {
            id: string.id,
            members: string.members.map((member) => ({
              instance_id: member.unit_id,
              port_id: member.port_id!,
            })),
            ...(protector ? { protector } : {}),
            wires: paths.get(string.id)!.map((id) => {
              const fitted = allocated.handoff.fitted_conductors!.find(
                (row) => row.wire_edge_id === id,
              )!;
              const [from, to] = fitted.terminations!.map((term) => ({
                ...term,
                endpoint_id: endpoints.get(term.endpoint_id)!.binding.instance_id,
              }));
              return {
                id,
                leg: fitted.outgoing,
                cable_id: leads.get(id)!.cable_id,
                from: from!,
                to: to!,
              };
            }),
          };
        }),
      }
    : undefined;
  return {
    ...(topology
      ? {
          installed: {
            topology,
            rail: terminal.binding,
            rail_component_id: terminal.record.id,
            instances: addedInstances,
            series_protection_floor_a,
          },
        }
      : {}),
    distribution: { instance_id: hub, component_id: selected.record.id, port_id: selected.port.id },
    conductors: allocated.handoff.fitted_conductors!.map((run) => ({
      ...run,
      cable_id: leads.get(run.wire_edge_id)!.cable_id,
    })),
    routing_drops: drops,
    attachment_decisions: allocated.decisions,
    status:
      Array.from(leads.values()).some((lead) => lead.adequate === false) ||
      allocated.decisions.some((row) => row.status === 'blocked') ||
      drops.some(
        (row) => row.maximum_drop_v !== null && row.maximum_drop_v > routing.maximum_string_drop_v,
      )
        ? ('blocked' as const)
        : ('unresolved' as const),
    open_decisions: [
      'bank-terminal-application',
      'member-and-string-protection',
      'string-isolation',
    ],
  };
}
