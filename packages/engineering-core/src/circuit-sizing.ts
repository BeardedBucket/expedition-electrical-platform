import { storagePhysicalBinding } from './installed-storage-assembly.js';
import { fittedDemandBinding, fittedSupplyApproach } from './fitted-route-refinement.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { InstalledCircuitWitness, InterruptingApplication } from './installed-circuit.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { statusOf } from './nominal-domain-semantics.js';
import { timeCurrentLowerBoundAt } from './protective-device-time-current.js';
import { functionalUseSupportsPath } from './functional-path-use.js';
import {
  installedCaptiveKeyStates,
  projectWitness,
  verifyNoncoincidence,
  type InstalledNoncoincidence,
} from './circuit-demand-evidence.js';
import type {
  CircuitScope,
  Duty,
  ProjectDefaultPolicy,
  StandardsSizingInput,
} from './standards-policy.js';

/** This is a continuous operating envelope on one port, distinct from a
 * transient, nominal marketing number or breaking capacity. */
export interface CircuitPortEnvelope {
  readonly id: string;
  readonly use: 'source' | 'load';
  readonly source_ref_ids: readonly string[];
  readonly mode?: string;
  readonly power_path_id?: string;
  readonly voltage_v: { readonly min: number; readonly max: number };
  readonly continuous_a?: number;
  readonly continuous_w?: number;
  /** Maximum this receiver can accept. On its own, this is not demand. */
  readonly maximum_acceptance_a?: number;
  readonly minimum_pf?: number;
  readonly timed_a?: number;
  readonly timed_duration_s?: number;
  readonly timed_kind?: 'startup' | 'single_event' | 'intermittent' | 'repeating';
  readonly timed_minimum_interval_s?: number;
  readonly additional_conditions?: readonly string[];
  readonly enforced_setting?: {
    readonly id: string;
    readonly min_a: number;
    readonly max_a: number;
  };
  /** Input demand from the exact output envelope on the same directed path. */
  readonly conversion?: {
    readonly output_envelope_id: string;
    readonly minimum_efficiency: number;
  };
}

interface OperatingEndpoint {
  readonly duty?: { readonly classification: Duty; readonly assumption_id: string };
  readonly binding_id: string;
  readonly envelope_id: string;
  readonly setting?: {
    readonly id: string;
    readonly value_a: number;
    readonly installed_enforcement_id?: string;
  };
}
export interface CircuitSizingIntent {
  /** Exact physical destination of the protected conductor. The remaining
   * directed load routes behind this boundary establish demand independently. */
  readonly feeder?: {
    readonly distribution_endpoint_id: string;
    readonly return_tap_assumption_id?: string;
    readonly captive_key?: import('./circuit-demand-evidence.js').InstalledFeederInterlock;
    readonly demands: readonly {
      readonly demand_id: string;
      readonly maximum_power_w: number;
    }[];
  };
  readonly project_scope?: CircuitScope;
  readonly standards_circuit_id?: string;
  readonly noncoincidence?: InstalledNoncoincidence;
  readonly coverage_assumption_id: string;
  readonly backfeed: 'excluded' | 'unknown';
  readonly cases: readonly {
    readonly id: string;
    readonly direction: 'forward' | 'reverse';
    /** Loads in one case coincide. Separate cases need installed exclusion evidence. */
    readonly sources: readonly OperatingEndpoint[];
    readonly loads: readonly (OperatingEndpoint & { readonly project_demand_id?: string })[];
  }[];
  readonly provisional_drop?: {
    readonly kind: 'volts' | 'percent';
    readonly value: number;
    readonly basis_voltage_v: number;
    readonly assumption_id: string;
  };
}

export interface CircuitLimit {
  readonly owner: string;
  readonly current_a: number | null;
  readonly evidence_id: string;
  readonly service_transient?: ServiceTransientLimit;
}

/** A bounded normal-service withstand claim. Fault I²t and clearing data
 * cannot be consumed as a service claim. */
export interface ServiceTransientLimit {
  readonly maximum_a: number;
  readonly maximum_s: number;
  readonly minimum_repeat_interval_s?: number;
}

export interface ServiceEvent {
  readonly current_a: number;
  readonly duration_s: number;
  readonly kind?: CircuitPortEnvelope['timed_kind'];
  readonly minimum_interval_s?: number;
}

export function protectorNonoperationTime(
  protector: InterruptingApplication | undefined,
  current_a: number,
): {
  minimum_s?: number;
  service_curve?: { source_ref_ids: readonly string[]; locator: string; minimum_s: number };
} {
  const basis = protector?.ride_through;
  if (!basis || current_a < basis.tested_current_a.min || current_a > basis.tested_current_a.max)
    return {};
  const service = basis.service_curve;
  const curveMinimum = service && timeCurrentLowerBoundAt(service.earliest_operation, current_a);
  // Each asserted time is an independent lower bound on the same application.
  // Preserve the uniform guarantee, including in gaps in the service curve.
  return {
    minimum_s: Math.max(basis.minimum_s, curveMinimum ?? basis.minimum_s),
    ...(curveMinimum !== undefined
      ? {
          service_curve: {
            source_ref_ids: service!.source_ref_ids,
            locator: service!.locator,
            minimum_s: curveMinimum,
          },
        }
      : {}),
  };
}

export function evaluateCircuitServiceEvent(
  event: ServiceEvent,
  limits: readonly CircuitLimit[],
  protector: InterruptingApplication | undefined,
) {
  const continuous = protector?.continuous_a;
  const nonoperation = protector?.ride_through;
  const protectionTime = protectorNonoperationTime(protector, event.current_a);
  const coveredRecovery = (minimum: number | undefined) =>
    event.kind === 'single_event' ||
    (minimum !== undefined &&
      event.minimum_interval_s !== undefined &&
      event.minimum_interval_s >= minimum);
  const equipment = limits.map((limit) => {
    const timed = limit.service_transient;
    return {
      owner: limit.owner,
      evidence_id: limit.evidence_id,
      covered:
        (limit.current_a !== null && event.current_a <= limit.current_a) ||
        (!!timed &&
          event.current_a <= timed.maximum_a &&
          event.duration_s <= timed.maximum_s &&
          coveredRecovery(timed.minimum_repeat_interval_s)),
    };
  });
  const protectorCovered =
    (continuous !== undefined && event.current_a <= continuous) ||
    (!!nonoperation &&
      protectionTime.minimum_s !== undefined &&
      event.duration_s < protectionTime.minimum_s &&
      coveredRecovery(nonoperation.minimum_repeat_interval_s));
  return {
    event,
    protector: protectorCovered ? ('satisfied' as const) : ('unresolved' as const),
    ...(protectionTime.service_curve ? { protector_nonoperation: protectionTime } : {}),
    equipment,
    status:
      protectorCovered && equipment.length && equipment.every((item) => item.covered)
        ? ('satisfied' as const)
        : ('unresolved' as const),
  };
}

/** This verdict distinguishes a documented service-envelope violation from
 * missing evidence. The legacy service consumer keeps its historical result. */
export function qualifyCircuitServiceEvent(
  event: ServiceEvent,
  limits: readonly CircuitLimit[],
  protection?: { readonly application?: InterruptingApplication },
) {
  const result = evaluateCircuitServiceEvent(event, limits, protection?.application);
  const rate = (timed: ServiceTransientLimit | undefined): PassportStatus => {
    if (!timed) return 'unresolved';
    if (event.current_a > timed.maximum_a || event.duration_s > timed.maximum_s) return 'blocked';
    if (event.kind === 'single_event') return 'satisfied';
    if (event.minimum_interval_s === undefined || timed.minimum_repeat_interval_s === undefined)
      return 'unresolved';
    return event.minimum_interval_s >= timed.minimum_repeat_interval_s ? 'satisfied' : 'blocked';
  };
  const equipment = limits.map((limit, i) => ({
    ...result.equipment[i]!,
    status: result.equipment[i]!.covered ? ('satisfied' as const) : rate(limit.service_transient),
  }));
  const nonoperation = protection?.application?.ride_through;
  const minimum_s = result.protector_nonoperation?.minimum_s ?? nonoperation?.minimum_s;
  const protectiveStatus = !protection
    ? 'satisfied'
    : result.protector === 'satisfied'
      ? 'satisfied'
      : nonoperation &&
          (event.current_a < nonoperation.tested_current_a.min ||
            event.duration_s >= (minimum_s ?? nonoperation.minimum_s))
        ? 'blocked'
        : rate(
            nonoperation && {
              maximum_a: nonoperation.tested_current_a.max,
              maximum_s: minimum_s ?? nonoperation.minimum_s,
              ...(nonoperation.minimum_repeat_interval_s === undefined
                ? {}
                : {
                    minimum_repeat_interval_s: nonoperation.minimum_repeat_interval_s,
                  }),
            },
          );
  return {
    event,
    equipment,
    protector: protectiveStatus,
    status:
      limits.length || protection
        ? statusOf([...equipment.map((row) => row.status), protectiveStatus])
        : ('unresolved' as const),
  };
}

export function circuitDrop(
  intent: CircuitSizingIntent,
  fittedDropV: number | undefined,
  hasAssumption: (id: string) => boolean,
) {
  if (fittedDropV !== undefined && Number.isFinite(fittedDropV))
    return { kind: 'fitted' as const, volts: fittedDropV };
  const estimated = intent.provisional_drop;
  if (!estimated || !hasAssumption(estimated.assumption_id))
    return { kind: 'unknown' as const, volts: null };
  return {
    kind: 'provisional' as const,
    volts:
      estimated.kind === 'volts'
        ? estimated.value
        : (estimated.basis_voltage_v * estimated.value) / 100,
    basis_voltage_v: estimated.basis_voltage_v,
    assumption_id: estimated.assumption_id,
  };
}

export interface EndpointBound {
  readonly duty?: Duty;
  readonly duty_assumption_id?: string;
  readonly endpoint: string;
  readonly evidence_id: string;
  readonly source_ref_ids: readonly string[];
  readonly current_a: number | null;
  readonly maximum_acceptance_a?: number;
  readonly timed_a?: number;
  readonly timed_duration_s?: number;
  readonly timed_kind?: CircuitPortEnvelope['timed_kind'];
  readonly timed_minimum_interval_s?: number;
  readonly terminal_voltage_v: number;
  readonly ac_real_power_w?: number;
  readonly ac_source_max_voltage_v?: number;
  readonly ac_drop_v?: number;
  readonly applied_setting_a?: number;
  readonly enforcement_assumption_id?: string;
}

/** Convert an applicable continuous envelope at this terminal only. The
 * lower qualified efficiency is used on the input side of the selected
 * conversion; it never derates the output side a second time. */
export function currentAtCircuitPort(
  continuousA: number | undefined,
  continuousW: number | undefined,
  terminalVoltageV: number,
  powerFactor: number | undefined,
  convertedOutput?: { readonly continuous_w: number; readonly minimum_efficiency: number },
) {
  const watts = convertedOutput
    ? convertedOutput.continuous_w / convertedOutput.minimum_efficiency
    : continuousW;
  const amperesFromPower =
    watts !== undefined && powerFactor !== undefined
      ? watts / (terminalVoltageV * powerFactor)
      : undefined;
  if (continuousA === undefined) return amperesFromPower;
  return amperesFromPower === undefined ? continuousA : Math.min(continuousA, amperesFromPower);
}

/** Keep source capability and load demand separate. Only actually coincident
 * loads sum. A capacity deficit cannot become a smaller wiring requirement. */
export function calculateCircuitRequirements(
  cases: readonly {
    id: string;
    sources: readonly (EndpointBound | undefined)[];
    loads: readonly (EndpointBound | undefined)[];
  }[],
  limits: readonly CircuitLimit[],
  complete: boolean,
) {
  const evaluations = cases.map(({ id, sources, loads }) => {
    // Parallel sources require dispatch and fault/backfeed coordination before
    // summing. A single source is the supported exact dispatch boundary.
    const sourceBound = sources.length === 1 ? sources[0] : undefined;
    const source = sourceBound?.current_a ?? undefined;
    const one = loads.length === 1 ? loads[0] : undefined;
    const regulatedReceiver =
      one?.current_a === null &&
      one.maximum_acceptance_a !== undefined &&
      sourceBound?.enforcement_assumption_id !== undefined &&
      sourceBound.applied_setting_a !== undefined;
    const configured = regulatedReceiver ? source : undefined;
    const demand =
      loads.length && loads.every((l) => l?.current_a != null)
        ? loads.reduce((n, l) => n + l!.current_a!, 0)
        : configured;
    const acceptanceExceeded = loads.some(
      (l) =>
        l?.maximum_acceptance_a !== undefined &&
        (l.current_a ?? configured ?? 0) > l.maximum_acceptance_a,
    );
    const sourceWatts = sourceBound?.ac_real_power_w;
    const loadWatts =
      loads.length && loads.every((l) => l?.ac_real_power_w !== undefined)
        ? loads.reduce((sum, l) => sum + l!.ac_real_power_w!, 0)
        : undefined;
    const acVoltage = sourceBound?.ac_source_max_voltage_v;
    // Unity PF bounds real power by apparent power. Where all load watt
    // envelopes are independently known, adding I × drop also bounds source
    // real power without assuming a power factor or a lossless feeder.
    const apparent =
      demand !== undefined && acVoltage !== undefined ? demand * acVoltage : undefined;
    const drop = one?.ac_drop_v;
    const withLoss =
      demand !== undefined && loadWatts !== undefined && drop !== undefined
        ? loadWatts + demand * drop
        : undefined;
    const powerRequired =
      apparent === undefined
        ? withLoss
        : withLoss === undefined
          ? apparent
          : Math.min(apparent, withLoss);
    const powerStatus: PassportStatus =
      sourceWatts === undefined
        ? 'satisfied'
        : loadWatts !== undefined && loadWatts > sourceWatts
          ? 'blocked'
          : powerRequired !== undefined && powerRequired <= sourceWatts
            ? 'satisfied'
            : 'unresolved';
    const timed =
      one?.timed_a !== undefined && one.timed_duration_s !== undefined
        ? {
            current_a: one.timed_a,
            duration_s: one.timed_duration_s,
            ...(one.timed_kind === undefined ? {} : { kind: one.timed_kind }),
            ...(one.timed_minimum_interval_s === undefined
              ? {}
              : { minimum_interval_s: one.timed_minimum_interval_s }),
          }
        : null;
    const timedSource =
      sources.length === 1 &&
      timed &&
      sources[0] &&
      sources[0]!.timed_duration_s !== undefined &&
      sources[0]!.timed_duration_s! >= timed.duration_s
        ? sources[0]!.timed_a
        : undefined;
    const timedResult =
      !timed || (source !== undefined && timed.current_a <= source)
        ? 'satisfied'
        : timedSource === undefined
          ? 'unresolved'
          : timed.current_a <= timedSource
            ? timed.kind === undefined || timed.kind === 'single_event'
              ? 'satisfied'
              : timed.minimum_interval_s !== undefined &&
                  sources[0]?.timed_minimum_interval_s !== undefined &&
                  timed.minimum_interval_s >= sources[0].timed_minimum_interval_s
                ? 'satisfied'
                : 'unresolved'
            : 'blocked';
    const status: PassportStatus =
      timedResult === 'blocked' ||
      powerStatus === 'blocked' ||
      acceptanceExceeded ||
      (source !== undefined && demand !== undefined && demand > source)
        ? 'blocked'
        : source === undefined ||
            demand === undefined ||
            timedResult === 'unresolved' ||
            powerStatus === 'unresolved' ||
            (loads.length > 1 && loads.some((l) => l?.timed_a !== undefined))
          ? 'unresolved'
          : 'satisfied';
    return {
      id,
      status,
      sources: sources.map((s) => s ?? null),
      loads: loads.map((l) => l ?? null),
      source_capacity_a: source ?? null,
      load_demand_a: demand ?? null,
      source_ac_power_capacity_w: sourceWatts ?? null,
      load_ac_power_demand_w: loadWatts ?? null,
      source_ac_power_required_upper_bound_w: powerRequired ?? null,
      source_regulated_receiver: regulatedReceiver,
      acceptance_exceeded: acceptanceExceeded,
      timed,
    };
  });
  const current =
    complete && evaluations.length && evaluations.every((e) => e.load_demand_a !== null)
      ? Math.max(...evaluations.map((e) => e.load_demand_a!))
      : null;
  const limited = limits
    .filter((l) => l.current_a !== null)
    .reduce<CircuitLimit | null>(
      (m, l) => (m === null || l.current_a! < m.current_a! ? l : m),
      null,
    );
  const ceiling =
    limits.length && limits.every((l) => l.current_a !== null)
      ? (limited?.current_a ?? null)
      : null;
  const status = statusOf([
    ...evaluations.map((e) => e.status),
    current !== null && limited !== null && current > limited.current_a!
      ? 'blocked'
      : current === null || ceiling === null
        ? 'unresolved'
        : 'satisfied',
    ...(!complete ? ['unresolved' as const] : []),
  ]);
  return {
    status,
    continuous_required_a: current,
    protected_ceiling_a: ceiling,
    weakest_known: limited,
    all_limits: limits,
    evaluations,
  };
}

/** Resolve only authoritative ports on the selected physical side. The design
 * intent selects an envelope and installed setting, it supplies no rating. */
export function sizeInstalledCircuit(
  context: InstalledSystemContext,
  circuit: InstalledCircuitWitness,
  fittedDropV: number | undefined,
  limits: readonly CircuitLimit[],
  selected: InterruptingApplication | undefined,
  sharedSupply: boolean,
  defaultDrop?: NonNullable<ProjectDefaultPolicy['scopes'][number]['provisional_drop']> & {
    policy_id: string;
    version: string;
  },
) {
  const intent = circuit.sizing;
  if (!intent) return undefined;
  const supply = context.request.requirements.supplies.find((s) => s.id === circuit.supply_id)!;
  const index = supply.edge_ids.indexOf(circuit.protective_edge_id);
  const path = supply.edge_ids.map((id) => context.edges.get(id)!);
  const protect = path[index]!;
  const feeder = intent.feeder;
  const feederRoutes = feeder
    ? context.request.requirements.supplies.filter((route) =>
        route.edge_ids.includes(circuit.protective_edge_id),
      )
    : [];
  const feederDemands = new Map(feeder?.demands.map((row) => [row.demand_id, row.maximum_power_w]));
  const feederBindings = new Set(
    feederRoutes.flatMap((route) => {
      const binding = fittedDemandBinding(context, route.to);
      return binding ? [binding.id] : [];
    }),
  );
  const feederComplete =
    !feeder ||
    (intent.project_scope === 'feeder' &&
      feederRoutes.length > 0 &&
      feederRoutes.length === feederBindings.size &&
      feederRoutes.length === feederDemands.size &&
      feederRoutes.length === feeder.demands.length &&
      feederRoutes.every((route) => {
        const maximum = feederDemands.get(route.to);
        const demand = context.projectDemands.get(route.to);
        const tail = route.edge_ids
          .slice(route.edge_ids.indexOf(protect.id) + 1)
          .map((id) => context.edges.get(id));
        return (
          maximum !== undefined &&
          demand?.required_power_w !== undefined &&
          demand.required_power_w === route.required_power_w &&
          demand.required_power_w <= maximum &&
          tail.some((edge) => edge?.to === feeder.distribution_endpoint_id) &&
          tail.some((edge) =>
            (context.topology.installed_circuits ?? []).some(
              (branch) => branch.protective_edge_id === edge?.id && branch.supply_id === route.id,
            ),
          ) &&
          tail.every((edge) => edge && edge.kind !== 'power_path') &&
          tail.at(-1)?.to === route.to &&
          tail.every((edge, i) => edge?.from === (i === 0 ? protect.to : tail[i - 1]?.to))
        );
      }) &&
      intent.cases.every(({ loads }) =>
        loads.every(({ binding_id }) => feederBindings.has(binding_id)),
      ) &&
      new Set(intent.cases.flatMap(({ loads }) => loads.map(({ binding_id }) => binding_id)))
        .size === feederBindings.size);
  const domain = context.endpointDomain(protect.from);
  const assumptions = (id: string) => context.assumptions.has(id);
  const fittedDrop = circuitDrop(intent, fittedDropV, assumptions);
  // A project estimate fills an absent design premise. It never replaces an
  // explicit unresolved estimate or establishes fitted loop impedance.
  const drop =
    fittedDrop.kind === 'unknown' && !intent.provisional_drop && defaultDrop
      ? {
          kind: 'provisional' as const,
          volts:
            defaultDrop.kind === 'volts'
              ? defaultDrop.value
              : (defaultDrop.basis_voltage_v * defaultDrop.value) / 100,
          basis_voltage_v: defaultDrop.basis_voltage_v,
          project_default_id: defaultDrop.policy_id,
          project_default_version: defaultDrop.version,
        }
      : fittedDrop;
  const evidence: string[] = [];
  const upstream = new Set([supply.from, protect.from]);
  const downstream = new Set([protect.to]);
  const before = path.slice(0, index);
  if (before.every((edge) => edge.kind !== 'power_path'))
    for (const edge of fittedSupplyApproach(
      context,
      supply.from,
      intent.cases.flatMap((point) => point.sources.map((binding) => binding.binding_id)),
    ))
      upstream.add(edge.from);
  for (const p of before.reverse()) {
    if (p.kind === 'power_path') {
      upstream.add(p.to);
      break;
    }
    upstream.add(p.from);
    upstream.add(p.to);
  }
  for (const id of [...upstream]) {
    const physical = storagePhysicalBinding(context, id);
    if (physical) upstream.add(physical.id);
  }
  for (const p of path.slice(index + 1)) {
    if (p.kind === 'power_path') {
      downstream.add(p.from);
      break;
    }
    downstream.add(p.from);
    downstream.add(p.to);
  }
  // A fitted load terminal supplies the equipment envelope, while the
  // requirement-owned endpoint still supplies route demand and provenance.
  for (const endpoint of [...downstream]) {
    const fitted = fittedDemandBinding(context, endpoint);
    if (fitted) downstream.add(fitted.id);
  }
  feederBindings.forEach((id) => downstream.add(id));
  const contiguous =
    path.every((edge, i) => edge.from === (i === 0 ? supply.from : path[i - 1]!.to)) &&
    path.at(-1)?.to === supply.to;
  let blocked = !contiguous;
  const checkedCases = intent.cases.map((c) => {
    // The directed input route is not evidence of an installed reverse route.
    const side = (use: 'source' | 'load') =>
      c.direction === 'forward' ? (use === 'source' ? upstream : downstream) : new Set<string>();
    const resolve = (
      s: OperatingEndpoint & { readonly project_demand_id?: string },
      use: 'source' | 'load',
    ): EndpointBound | undefined => {
      const binding = context.bindings.get(s.binding_id);
      if (!binding || !side(use).has(s.binding_id)) return undefined;
      const record = context.componentFor(binding.instance_id);
      const port = context.getPort(binding);
      const path = `ports.${binding.port_id}`;
      const known = context.consume(record, path, port, evidence);
      const env = known?.circuit_operating_envelopes?.find(
        (e) => e.id === s.envelope_id && e.use === use,
      );
      if (!env || !known || env.additional_conditions?.length) return undefined;
      if (
        (use === 'source' && known.direction === 'input') ||
        (use === 'load' && known.direction === 'output') ||
        known.domain !== (domain.kind === 'ac' ? 'ac' : 'dc')
      ) {
        blocked = true;
        return undefined;
      }
      const activePath = env.power_path_id
        ? context.consume(
            record,
            `power_paths.${env.power_path_id}`,
            record.power_paths?.find((p) => p.id === env.power_path_id),
            evidence,
          )
        : undefined;
      if (env.mode || env.power_path_id) {
        const uses =
          context.request.requirements.functional_engineering?.uses.filter(
            (u) =>
              u.instance_id === binding.instance_id &&
              u.mode === env.mode &&
              (!env.power_path_id ||
                (u.power_path_id === env.power_path_id &&
                  u.direction !== 'reverse' &&
                  functionalUseSupportsPath(u, record, env.power_path_id))),
          ) ?? [];
        if (uses.length !== 1) return undefined;
        if (
          env.power_path_id &&
          (!activePath ||
            (use === 'source' ? activePath.to_port : activePath.from_port) !== known.id ||
            !context.topology.edges.some(
              (e) =>
                e.kind === 'power_path' &&
                e.instance_id === binding.instance_id &&
                e.power_path_id === activePath.id &&
                (use === 'source' ? e.to : e.from) === binding.id,
            ))
        )
          return undefined;
      }
      const minV =
        use === 'source'
          ? circuit.working_voltage_v.min
          : feeder
            ? circuit.working_voltage_v.min - circuit.maximum_drop_v
            : drop.volts === null
              ? undefined
              : circuit.working_voltage_v.min - drop.volts;
      if (minV === undefined) return undefined;
      if (
        minV <= 0 ||
        minV < env.voltage_v.min ||
        circuit.working_voltage_v.max > env.voltage_v.max
      ) {
        blocked = true;
        return undefined;
      }
      let convertedOutput: Parameters<typeof currentAtCircuitPort>[4];
      if (env.conversion) {
        if (use !== 'load' || !activePath) return undefined;
        const output = record.ports?.find((p) => p.id === activePath.to_port);
        const ratedOutput = context
          .consume(record, `ports.${activePath.to_port}`, output, evidence)
          ?.circuit_operating_envelopes?.find(
            (e) =>
              e.id === env.conversion!.output_envelope_id &&
              e.use === 'source' &&
              e.mode === env.mode &&
              e.power_path_id === env.power_path_id,
          );
        if (ratedOutput?.continuous_w === undefined || ratedOutput.additional_conditions?.length)
          return undefined;
        convertedOutput = {
          continuous_w: ratedOutput.continuous_w,
          minimum_efficiency: env.conversion.minimum_efficiency,
        };
      }
      // Source W capability at minimum voltage is not a maximum fault current.
      // For source capacity, A is the independently supported delivery bound.
      const factor = known.domain === 'ac' ? env.minimum_pf : 1;
      if (known.domain === 'ac' && circuit.ac?.phases !== 1) return undefined;
      if (use === 'source' && known.domain === 'ac' && env.continuous_a === undefined)
        return undefined;
      // PF qualifies a load's real-power conversion. Do not use a guessed PF
      // to infer AC source capacity; use the independently published amperes.
      const powerA = currentAtCircuitPort(
        undefined,
        env.continuous_w,
        minV,
        factor,
        convertedOutput,
      );
      let current = currentAtCircuitPort(
        env.continuous_a,
        use === 'source' && known.domain === 'ac' ? undefined : env.continuous_w,
        minV,
        factor,
        convertedOutput,
      );
      if (s.project_demand_id !== undefined) {
        // The design owns delivered W. The selected terminal owns voltage and
        // current acceptance. Require the same route target, fitted port and
        // demand value before translating that exact request into amperes.
        const demand = context.projectDemands.get(s.project_demand_id);
        if (
          use !== 'load' ||
          known.domain !== 'dc' ||
          (feeder
            ? !feederComplete ||
              env.continuous_w !== feederDemands.get(s.project_demand_id) ||
              known.circuit_operating_envelopes?.filter(
                (row) =>
                  row.use === 'load' &&
                  row.continuous_w !== undefined &&
                  !row.additional_conditions?.length,
              ).length !== 1 ||
              env.continuous_a !== undefined ||
              env.conversion !== undefined
            : s.project_demand_id !== supply.to) ||
          fittedDemandBinding(context, s.project_demand_id)?.id !== binding.id ||
          demand?.required_power_w === undefined ||
          (!feeder &&
            (demand.required_power_w !== supply.required_power_w || current !== undefined)) ||
          env.maximum_acceptance_a === undefined ||
          s.setting
        )
          return undefined;
        current = currentAtCircuitPort(
          undefined,
          feeder ? feederDemands.get(s.project_demand_id) : demand.required_power_w,
          minV,
          1,
        );
      }
      if (
        current === undefined ? env.maximum_acceptance_a === undefined : !Number.isFinite(current)
      )
        return undefined;
      if (s.setting) {
        const proof = s.setting.installed_enforcement_id;
        if (!proof || !projectWitness(context, proof) || env.enforced_setting?.id !== s.setting.id)
          return undefined;
        if (
          s.setting.value_a < env.enforced_setting.min_a ||
          s.setting.value_a > env.enforced_setting.max_a
        ) {
          blocked = true;
          return undefined;
        }
        if (current === undefined) return undefined;
        current = Math.min(current, s.setting.value_a);
      } else if (env.enforced_setting && current !== undefined)
        current = Math.min(current, env.enforced_setting.max_a);
      const acPower =
        known.domain !== 'ac'
          ? undefined
          : use === 'source'
            ? env.continuous_w
            : powerA !== undefined && current === powerA
              ? convertedOutput
                ? convertedOutput.continuous_w / convertedOutput.minimum_efficiency
                : env.continuous_w
              : undefined;
      return {
        endpoint: binding.id,
        evidence_id: record.id + ':' + known.id + ':' + env.id,
        source_ref_ids: env.source_ref_ids,
        current_a: current ?? null,
        ...(env.maximum_acceptance_a === undefined
          ? {}
          : { maximum_acceptance_a: env.maximum_acceptance_a }),
        terminal_voltage_v: minV,
        ...(s.duty && projectWitness(context, s.duty.assumption_id)
          ? { duty: s.duty.classification, duty_assumption_id: s.duty.assumption_id }
          : {}),
        ...(acPower !== undefined ? { ac_real_power_w: acPower } : {}),
        ...(known.domain === 'ac' && use === 'source'
          ? { ac_source_max_voltage_v: circuit.working_voltage_v.max }
          : {}),
        ...(known.domain === 'ac' && use === 'load' && drop.volts !== null
          ? { ac_drop_v: drop.volts }
          : {}),
        ...(s.setting
          ? {
              applied_setting_a: s.setting.value_a,
              enforcement_assumption_id: s.setting.installed_enforcement_id,
            }
          : {}),
        ...(env.timed_a !== undefined
          ? {
              timed_a: env.timed_a,
              timed_duration_s: env.timed_duration_s,
              ...(env.timed_kind === undefined ? {} : { timed_kind: env.timed_kind }),
              ...(env.timed_minimum_interval_s === undefined
                ? {}
                : { timed_minimum_interval_s: env.timed_minimum_interval_s }),
            }
          : {}),
      };
    };
    const distinct = [...c.sources, ...c.loads].map((x) => x.binding_id);
    if (new Set(distinct).size !== distinct.length)
      throw new TypeError('A binding can only contribute once per circuit case');
    return {
      id: c.id,
      sources: c.sources.map((s) => resolve(s, 'source')),
      loads: c.loads.map((s) => resolve(s, 'load')),
    };
  });
  const captiveKey = feeder?.captive_key;
  const keyed =
    captiveKey && feederComplete
      ? installedCaptiveKeyStates(
          context,
          captiveKey,
          [...feederDemands.keys()],
          protect.id,
          evidence,
        )
      : undefined;
  const keyedCasesExact =
    keyed &&
    keyed.states.length === intent.cases.length &&
    keyed.states.every((state) => {
      const entry = intent.cases.find(({ id }) => id === state.id);
      return (
        entry?.direction === 'forward' &&
        entry.loads.length === state.demandIds.length &&
        state.demandIds.every((id) => entry.loads.some((load) => load.project_demand_id === id))
      );
    });
  if (keyed) {
    const active = [...feederDemands.keys()].filter(
      (id) => (context.projectDemands.get(id)?.required_power_w ?? 0) > 0,
    );
    if (!keyed.states.some((state) => active.every((id) => state.demandIds.includes(id))))
      blocked = true;
  }
  const concurrency = captiveKey
    ? keyed && keyedCasesExact
      ? { kind: 'interlock' as const, ...keyed, installed_assumption_id: captiveKey.assumption_id }
      : undefined
    : verifyNoncoincidence(context, intent.noncoincidence, intent.cases, downstream, evidence);
  const covered =
    projectWitness(context, intent.coverage_assumption_id) &&
    !sharedSupply &&
    feederComplete &&
    intent.backfeed === 'excluded' &&
    new Set(intent.cases.map((c) => c.id)).size === intent.cases.length;
  const complete = covered && concurrency !== undefined;
  const requirement = calculateCircuitRequirements(checkedCases, limits, complete);
  const completeDemand = requirement.evaluations.every((c) => c.load_demand_a !== null);
  const modeLoads = requirement.evaluations.map((c) => ({
    id: c.id,
    loads: c.loads.map((l) => ({
      current_a: l?.current_a ?? c.load_demand_a!,
      duty: l?.duty ?? ('unknown' as const),
    })),
  }));
  // Connected demand is a conservative union of the largest witnessed current
  // at each load binding. It never authorizes a smaller fitted circuit.
  const connected = new Map<string, { current_a: number; duty: Duty }>();
  if (completeDemand)
    for (const [i, mode] of modeLoads.entries())
      for (const [j, load] of mode.loads.entries()) {
        const binding = intent.cases[i]!.loads[j]!.binding_id;
        const previous = connected.get(binding);
        connected.set(
          binding,
          previous
            ? {
                current_a: Math.max(previous.current_a, load.current_a),
                duty: previous.duty === load.duty ? load.duty : 'unknown',
              }
            : load,
        );
      }
  const connectedDemand = completeDemand
    ? [...connected.values()].reduce((sum, l) => sum + l.current_a, 0)
    : null;
  const designCases: StandardsSizingInput['cases'] =
    !covered || !completeDemand
      ? null
      : concurrency
        ? modeLoads
        : [{ id: 'conservative-connected-envelope', loads: [...connected.values()] }];
  const required = requirement.continuous_required_a;
  const priorLimit = requirement.weakest_known?.current_a ?? null;
  const selectedContinuousA = selected?.continuous_a;
  const selectedNominalA = selected?.nominal_a ?? selectedContinuousA;
  // The clearing upper bound cannot prove that a protector will stay closed.
  // Use an applicable non-operation envelope, and hold unsupported timed
  // coordination, including operation beyond the protected continuous ceiling.
  const serviceEvents = requirement.evaluations.flatMap((e) =>
    e.timed ? [{ case_id: e.id, ...evaluateCircuitServiceEvent(e.timed, limits, selected) }] : [],
  );
  const timedOutside = serviceEvents.some((event) => event.status !== 'satisfied');
  const status: PassportStatus =
    blocked ||
    (required !== null && required > circuit.continuous_load_a) ||
    (selectedContinuousA !== undefined && required !== null && selectedContinuousA < required) ||
    (selectedNominalA !== undefined && priorLimit !== null && selectedNominalA > priorLimit)
      ? 'blocked'
      : selectedContinuousA === undefined || drop.kind !== 'fitted' || timedOutside
        ? statusOf([requirement.status, 'unresolved'])
        : requirement.status;
  return {
    status,
    requirements: requirement,
    voltage_drop: drop,
    drop_budget_v: circuit.maximum_drop_v,
    selected_continuous_a: selectedContinuousA ?? null,
    evidence,
    designCases,
    serviceEvents,
    ...(intent.cases.length > 1
      ? {
          diversity: {
            method: concurrency?.kind ?? 'unverified_concurrency',
            connected_load_a: connectedDemand,
            design_case_maximum_a: required,
            evidence: concurrency ?? null,
            outstanding: concurrency
              ? []
              : ['establish_exact_as_installed_noncoincidence_or_coincident_demand'],
          },
        }
      : {}),
  };
}
