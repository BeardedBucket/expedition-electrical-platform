import type {
  AcLoadConnection,
  AcOperatingState,
  AcSplitPhaseFlow,
  AcSplitPhaseSupply,
  InstalledAcSystem,
  AcSplitPhaseEquipment,
  AcAssistFlow,
  AcCoordinatedInverterFlow,
} from './ac-design-contracts.js';
import { acTerminal, qualifiedAcProfile } from './ac-design-fitting.js';
import type {
  ComponentLibraryRange as Range,
  ComponentLibraryRecord,
} from './component-library.js';
import { acDemand, coversAcRange, type planAcPoint } from './ac-design-operating.js';
import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { measuredAcNetwork } from './ac-measured-network.js';
import type { TerminalRatingResolver } from './terminal-rating-applicability.js';
import { statusOf } from './nominal-domain-semantics.js';
import { eventServiceInterval } from './scheduled-service-occurrence.js';
import {
  assistRoundoff,
  solveSplitAssistNetwork,
  type SignedResistiveSection,
} from './ac-assist-network.js';
import { coordinatedInverterIds, qualifyAcCoordination } from './ac-inverter-coordination.js';

type Installed = Pick<
  InstalledAcSystem,
  | 'version'
  | 'arrangement'
  | 'equipment'
  | 'leads'
  | 'requirements'
  | 'phase_assignments'
  | 'charger_assignment'
  | 'coordination_link'
>;
type Plan = NonNullable<ReturnType<typeof planAcPoint>>;
type Signal = 'ac_line' | 'ac_line_2' | 'ac_neutral';
type Section = ReturnType<typeof measuredAcNetwork>['sections'][number];
const zero = { min: 0, max: 0 };
const add = (a: Range, b: Range) => ({ min: a.min + b.min, max: a.max + b.max });
const magnitude = (r: Range) => Math.max(Math.abs(r.min), Math.abs(r.max));
const minAbs = (r: Range) => (r.min > 0 ? r.min : r.max < 0 ? -r.max : 0);
const compare = (fit: boolean | undefined): PassportStatus =>
  fit === undefined ? 'unresolved' : fit ? 'satisfied' : 'blocked';
const dutyStatus = (range: Range, limit: number | undefined): PassportStatus =>
  limit === undefined
    ? 'unresolved'
    : range.min > limit
      ? 'blocked'
      : range.max <= limit
        ? 'satisfied'
        : 'unresolved';
const contains = (range: Range | undefined, v: number) => range && range.min <= v && v <= range.max;

export const splitSignals: Readonly<Record<AcLoadConnection, readonly [Signal, Signal]>> = {
  l1_neutral: ['ac_line', 'ac_neutral'],
  l2_neutral: ['ac_line_2', 'ac_neutral'],
  l1_l2: ['ac_line', 'ac_line_2'],
};

function phaseStatus(supply: AcSplitPhaseSupply | undefined, phaseV: number, requiresL2: boolean) {
  if (!supply) return 'unresolved';
  if (supply.connection === 'l1_only') return requiresL2 ? 'blocked' : 'satisfied';
  return statusOf([
    compare(
      supply.phase_angle_degrees === undefined ? undefined : supply.phase_angle_degrees === 180,
    ),
    compare(contains(supply.line_to_line_v, phaseV)),
  ]);
}

type OperatingEvent = {
  readonly load_id: string;
  readonly start_h: number;
  readonly duration_s: number;
  readonly minimum_start_interval_s?: number;
  readonly status?: PassportStatus;
};

export function fittedSplitPhasePoint(
  system: Installed,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  measurements: DcFittedOperationBasis,
  plan: Plan,
  event?: OperatingEvent,
  bankVoltage?: number,
  dispatchedChargerW?: number,
  terminalRating?: TerminalRatingResolver,
) {
  const evaluate = (watts: number) =>
    splitPhaseDuty(
      system,
      point,
      catalog,
      measurements,
      plan,
      event,
      bankVoltage,
      watts,
      terminalRating,
    );
  if (
    (system.version !== 'installed-ac-system.v8' && system.version !== 'installed-ac-system.v9') ||
    !plan.available_charger_input_w
  )
    return evaluate(dispatchedChargerW ?? 0);

  const requested = plan.available_charger_input_w;
  let capacity = requested;
  let operating = evaluate(capacity);
  if (operating.status !== 'satisfied') {
    const unloaded = evaluate(0);
    let low = 0;
    let high = capacity;
    operating = unloaded;
    // The independently declared reduce-then-restore control keeps this
    // charger at zero whenever the fitted no-charge state needs an inverter.
    // Static split-phase limits admit a feasible prefix from zero. For the
    // nonlinear assist calculation the bracket only grants proven capacity.
    // Twenty-four subdivisions match the single-phase resolution.
    const requiresSupplement =
      'power_assist' in unloaded && unloaded.power_assist?.state === 'supplementing';
    if (unloaded.status === 'satisfied' && !requiresSupplement)
      for (let step = 0; step < 24; step++) {
        const target = (low + high) / 2;
        const proof = evaluate(target);
        if (proof.status === 'satisfied') {
          low = target;
          operating = proof;
        } else high = target;
      }
    capacity = low;
  }
  if (dispatchedChargerW !== undefined && dispatchedChargerW !== capacity)
    operating = evaluate(dispatchedChargerW);
  const checks: Record<string, PassportStatus> = {
    ...operating.checks,
    split_phase_dispatch: compare(
      dispatchedChargerW === undefined ||
        (dispatchedChargerW >= 0 && dispatchedChargerW <= capacity),
    ),
    split_phase_charge_control:
      capacity < requested && plan.charge?.shared_input_response !== 'reduce_charge'
        ? 'unresolved'
        : 'satisfied',
  };
  return {
    ...operating,
    checks,
    status: statusOf([operating.status, ...Object.values(checks)]),
    available_charger_input_w: capacity,
    available_charger_output_w: capacity * (plan.charge?.efficiency ?? 0),
  };
}

/** Nominal arithmetic is published separately from fitted RMS bounds. A
 * known linear, opposed, resistive regime allows cancellation; independent
 * current intervals enclose the residual displacement on each shared neutral. */
function splitPhaseDuty(
  system: Installed,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  measurements: DcFittedOperationBasis,
  plan: Plan,
  event: OperatingEvent | undefined,
  bankVoltage: number | undefined,
  chargerW: number,
  terminalRating?: TerminalRatingResolver,
) {
  const { requirements: design, phase_assignments: assignments } = system;
  const split = design.split_phase!;
  const completed = system.version === 'installed-ac-system.v9';
  const practical = completed || system.version === 'installed-ac-system.v8';
  const cannot = (reason: string, status: PassportStatus = 'unresolved') => ({
    ...plan,
    ...(design.coordinated_inverters
      ? { inverter_input_w: 0, inverter_input_a: 0, standby: true }
      : {}),
    checks: { ...plan.checks, split_phase: status },
    status: statusOf([plan.status, status]),
    fitted_ac: { status, reason },
  });
  const equipment = new Map(
    system.equipment.map(({ instance_id, component_id }) => [
      instance_id,
      catalog.get(component_id),
    ]),
  );
  const source =
    point.source === 'inverter'
      ? system.arrangement === 'combined'
        ? 'ac.combined'
        : 'ac.inverter'
      : 'ac.' + point.source;
  const role = point.source === 'inverter' ? 'output' : 'source';
  const record = equipment.get(source);
  const published = qualifiedAcProfile(record);
  const grid =
    point.source === 'shore' || point.source === 'generator'
      ? design.sources[point.source]
      : undefined;
  const loaders = design.loads.filter(({ id }) => point.active_load_ids.includes(id));
  if (!assignments || loaders.some(({ id }) => !assignments[id]))
    return cannot('exact load line assignments');
  const runningLoads = loaders.map((load) => {
    const relation = assignments[load.id]!;
    const startup =
      event?.load_id === load.id && load.startup?.kind === 'event' ? load.startup : undefined;
    return {
      load,
      relation,
      watts: startup ? startup.real_w : load.running_w,
      va: startup ? startup.apparent_va : load.running_w / (load.power_factor ?? 1),
    };
  });
  const chargerId = system.arrangement === 'combined' ? 'ac.combined' : 'ac.charger';
  const chargerPair = system.charger_assignment;
  const charge =
    practical && grid && !plan.standby && point.charge_enabled ? plan.charge : undefined;
  if (charge && (!chargerPair || !charge.input_connections?.includes(chargerPair)))
    return cannot(
      'the selected charger publication for the exact fitted input pair',
      charge.input_connections && chargerPair ? 'blocked' : 'unresolved',
    );
  const chargerVa = charge ? chargerW / charge.input_power_factor : 0;
  const loads = [
    ...runningLoads.map((row) => ({
      ...row,
      instance: 'ac.outlet.' + row.load.id,
      charger: false,
    })),
    ...(charge && chargerPair && chargerW > 0
      ? [
          {
            instance: chargerId,
            charger: true,
            relation: chargerPair,
            watts: chargerW,
            va: chargerVa,
            load: {
              id: chargerId,
              power_factor: charge.input_power_factor,
              linear_current: charge.linear_input_current,
              operating_voltage_v: charge.input_voltage_v,
              operating_frequency_hz: charge.input_frequency_hz,
            },
          },
        ]
      : []),
  ];
  const neutralSupported = loads.every(
    ({ load, watts, va }) =>
      load.linear_current === 'sinusoidal_in_phase_with_voltage' &&
      load.power_factor === 1 &&
      watts === va,
  );
  const starting = runningLoads.find(({ load }) => load.id === event?.load_id)?.load.startup;
  const timed =
    practical && plan.inversion && event && starting?.kind === 'event'
      ? published?.split_phase?.timed_inversion
      : undefined;
  const inverterTimed = timed && published?.inversion?.timed;
  const dcTimed = timed && published?.inversion?.timed_dc;
  const recovery =
    starting?.kind === 'event'
      ? eventServiceInterval(
          starting.minimum_repeat_interval_s,
          event?.status ? { ...event, status: event.status } : undefined,
        )
      : undefined;
  const admitsTime = (
    rating: { duration_s: number; minimum_repeat_interval_s: number } | undefined,
  ) =>
    Boolean(
      rating &&
      event &&
      recovery !== undefined &&
      event.duration_s > 0 &&
      event.duration_s <= rating.duration_s &&
      rating.minimum_repeat_interval_s > 0 &&
      recovery >= rating.minimum_repeat_interval_s,
    );
  const coordinated = practical && plan.inversion && qualifyAcCoordination(system, point, catalog);
  const primary = coordinated && coordinated.primary.profile?.inversion;
  const secondary = coordinated && coordinated.secondary.profile?.inversion;
  const groupEvents = completed &&
    event &&
    coordinated && [coordinated.primary.authority?.timed, coordinated.secondary.authority?.timed];
  const eventConnection = runningLoads.find(({ load }) => load.id === event?.load_id)?.relation;
  const simultaneousTimed =
    groupEvents &&
    [primary, secondary].every(
      (unit, index) =>
        unit &&
        unit.timed_dc &&
        admitsTime(unit.timed) &&
        admitsTime(groupEvents[index]) &&
        eventConnection &&
        groupEvents[index]?.load_connections.includes(eventConnection),
    );
  const timedAssistUnit =
    completed && grid && design.power_assist
      ? qualifiedAcProfile(equipment.get('ac.combined'))
      : undefined;
  const externalAssist = timedAssistUnit?.power_assist?.timed_split_phase;
  const assistTimedDc = externalAssist && timedAssistUnit?.inversion?.timed_dc;
  const qualifiedAssistEvent =
    externalAssist &&
    assistTimedDc &&
    eventConnection &&
    externalAssist.load_connections.includes(eventConnection) &&
    externalAssist.source === point.source &&
    externalAssist.external_response === 'continuous_source_envelope' &&
    externalAssist.charger_response === 'already_disabled' &&
    point.charge_enabled === false &&
    admitsTime(externalAssist) &&
    admitsTime(timedAssistUnit?.inversion?.timed);
  const nativeTimedAlternative =
    completed &&
    !coordinated &&
    timed &&
    inverterTimed &&
    dcTimed &&
    admitsTime(timed) &&
    admitsTime(inverterTimed);
  const effectiveTimedDc =
    nativeTimedAlternative || !completed
      ? dcTimed
      : qualifiedAssistEvent
        ? assistTimedDc
        : undefined;
  const fittedTimed = Boolean(timed || simultaneousTimed || qualifiedAssistEvent);
  const serviceTiming: PassportStatus =
    !point.startup_load_id && !event
      ? 'satisfied'
      : event?.status && event.status !== 'satisfied'
        ? event.status
        : completed && (coordinated || (grid && design.power_assist))
          ? simultaneousTimed || qualifiedAssistEvent
            ? 'satisfied'
            : 'unresolved'
          : !timed || !inverterTimed || !dcTimed || !event || recovery === undefined
            ? 'unresolved'
            : compare(
                event.duration_s <= timed.duration_s &&
                  event.duration_s <= inverterTimed.duration_s &&
                  recovery >= timed.minimum_repeat_interval_s &&
                  recovery >= inverterTimed.minimum_repeat_interval_s,
              );
  const requiresL2 =
    loads.some(({ relation }) => relation !== 'l1_neutral') ||
    Boolean(charge && chargerPair !== 'l1_neutral');
  if (coordinated && coordinated.status !== 'satisfied')
    return cannot('exact two-unit operating and communication prerequisites', coordinated.status);
  const coordinatedV =
    primary &&
    secondary &&
    primary.output_voltage_v &&
    secondary.output_voltage_v &&
    primary.output_voltage_v.min === primary.output_voltage_v.max &&
    secondary.output_voltage_v.min === secondary.output_voltage_v.max &&
    primary.output_voltage_v.min === secondary.output_voltage_v.min
      ? primary.output_voltage_v.min
      : undefined;
  const supply =
    coordinated && primary && secondary && coordinatedV
      ? {
          connection: 'split_phase' as const,
          phase_angle_degrees: 180,
          line_to_line_v: { min: 2 * coordinatedV, max: 2 * coordinatedV },
          l1_a: primary.rms_a,
          l2_a: secondary.rms_a,
          neutral_a: primary.rms_a + secondary.rms_a,
        }
      : published?.split_phase?.supply;
  const gridPhase = grid?.split_phase;
  const checks = {
    ...plan.checks,
    split_phase_phase_relationship: plan.standby
      ? ('satisfied' as const)
      : statusOf([
          phaseStatus(supply, split.line_to_line_v, requiresL2),
          grid
            ? phaseStatus(grid.split_phase, split.line_to_line_v, requiresL2)
            : ('satisfied' as const),
        ]),
    split_phase_source_configuration: compare(
      grid && supply && gridPhase
        ? gridPhase.connection === supply.connection &&
            (gridPhase.connection === 'l1_only' ||
              (supply.line_to_line_v &&
                gridPhase.line_to_line_v &&
                coversAcRange(supply.line_to_line_v, gridPhase.line_to_line_v)))
        : !grid
          ? true
          : undefined,
    ),
    split_phase_transient: practical
      ? serviceTiming
      : point.startup_load_id || event
        ? ('unresolved' as const)
        : ('satisfied' as const),
  };
  const useful = runningLoads.reduce((s, { watts }) => s + watts, 0);
  const usefulVa = runningLoads.reduce((s, { va }) => s + va, 0);
  const running = acDemand(design, point);
  if (plan.standby)
    return {
      ...plan,
      checks,
      status: statusOf(Object.values(checks)),
      fitted_ac: {
        status: 'satisfied' as const,
        useful_w: useful,
        useful_va: usefulVa,
        incremental_event_w: 0,
        incremental_event_va: 0,
        conductor_loss_upper_w: 0,
        contact_loss_upper_w: 0,
        passive_loss_upper_w: 0,
        loss_upper_w: 0,
        apparent_loss_upper_va: 0,
        receiving: [],
        sections: [],
      },
    };
  if (!practical && point.charge_enabled)
    return cannot('independently supported split-phase charging topology');
  if (!practical && system.arrangement === 'combined')
    return cannot('an independently established split-phase transfer or native source arrangement');
  const combined = qualifiedAcProfile(equipment.get('ac.combined'));
  const bypass = grid && combined?.split_phase?.passthrough;
  if (grid && system.arrangement === 'combined') {
    if (!bypass || !combined?.passthrough || !combined.shared_input)
      return cannot('independently established split-phase input, bypass and output boundaries');
    if (
      (point.source !== 'shore' && point.source !== 'generator') ||
      !bypass.external_sources.includes(point.source) ||
      (gridPhase?.connection === 'l1_only' && bypass.service !== 'split_phase_or_l1')
    )
      return cannot(
        'an independently supported external source and supplied line relationship',
        'blocked',
      );
  }
  if (!bankVoltage) return cannot('applicable system voltage');
  const supplyV = grid?.voltage_v ?? published?.inversion?.output_voltage_v;
  const lineV = grid?.split_phase?.line_to_line_v ?? supply?.line_to_line_v;
  if (!supplyV || (requiresL2 && !lineV))
    return cannot('exact source voltage envelope', checks.split_phase_phase_relationship);
  const endpoint = (instance: string, portRole: string, conductor: Signal) => {
    const product = equipment.get(instance);
    const port = qualifiedAcProfile(product)?.ports[portRole];
    const terminal = product && port && acTerminal(product, port, conductor);
    return terminal ? instance + '/' + terminal.id : undefined;
  };
  const network = measuredAcNetwork(
    system,
    point,
    catalog,
    measurements,
    fittedTimed,
    (rating) =>
      Boolean(
        rating &&
        event &&
        recovery !== undefined &&
        event.duration_s <= rating.maximum_s &&
        rating.minimum_repeat_interval_s !== undefined &&
        recovery >= rating.minimum_repeat_interval_s,
      ),
    true,
    terminalRating,
  );
  const rooted = (relation: AcLoadConnection, signal: Signal) =>
    endpoint(
      coordinated &&
        (signal === 'ac_line_2' || (signal === 'ac_neutral' && relation === 'l2_neutral'))
        ? coordinatedInverterIds[1]
        : source,
      role,
      signal,
    );
  const uniqueMeasuredPath = (from: string | undefined, to: string | undefined, signal: Signal) => {
    const route = from && to ? network.pathFor(from, to, signal) : undefined;
    if (from && to && route?.some(({ id }) => network.pathFor(from, to, signal, id)))
      return undefined;
    return route;
  };
  const routes = loads.map(({ load, relation, watts, va, instance, charger }) => {
    const ll = relation === 'l1_l2';
    const nominal = ll ? split.line_to_line_v : design.voltage_v;
    const voltage = ll ? lineV! : supplyV;
    const floor = voltage.min - design.installation.maximum_drop_v;
    const ceiling = voltage.max + design.installation.maximum_drop_v;
    const paths = splitSignals[relation].map((signal) => {
      const from = rooted(relation, signal);
      const to = endpoint(instance, 'input', signal);
      return uniqueMeasuredPath(from, to, signal);
    });
    return {
      load,
      relation,
      charger,
      watts,
      va,
      nominal,
      voltage,
      paths,
      amps: floor > 0 ? { min: watts / ceiling, max: va / floor } : null,
    };
  });
  if (checks.split_phase_phase_relationship !== 'satisfied') {
    const issue = cannot(
      'opposed source lines or an established limited-service feed',
      checks.split_phase_phase_relationship,
    );
    return { ...issue, checks: { ...issue.checks, ...checks } };
  }
  if (
    routes.some(({ paths }) =>
      paths.flatMap((path) => path ?? []).some((part) => part.incompatible_resistance),
    )
  )
    return cannot('fitted real resistance exceeds impedance magnitude', 'blocked');
  if (
    routes.some(
      ({ paths, amps }) =>
        !amps ||
        paths.some(
          (path) => !path?.length || path.some(({ impedance_ohm }) => impedance_ohm === undefined),
        ),
    )
  )
    return cannot('unique exact physical line and return routes with measured resistance');
  const resistive = routes.every(({ paths }) =>
    paths
      .flatMap((path) => path!)
      .every(
        (part) =>
          part.impedance_ohm ===
          (part.conductor_ohm ?? 0) + (part.contact_ohm ?? 0) + (part.passive_ohm ?? 0),
      ),
  );
  const cancellation = neutralSupported && resistive;
  const assistMode = practical && grid && design.power_assist;
  const assist = assistMode && combined?.power_assist;
  const linePublication = assist && assist.split_phase;
  const projectionPaths = new Map<string, Section>();
  let solution: ReturnType<typeof solveSplitAssistNetwork>;
  let assistFlow: AcAssistFlow | undefined;
  let groupFlow: readonly AcCoordinatedInverterFlow[] | undefined;
  const signedSections = (
    start: string | undefined,
    sections: readonly Section[] | undefined,
    sign: -1 | 1,
  ): SignedResistiveSection[] | undefined => {
    if (!start || !sections) return;
    const result: SignedResistiveSection[] = [];
    // The measured path API returns the walk from receiving terminal to source.
    for (const section of [...sections].reverse()) {
      const ohms =
        (section.conductor_ohm ?? 0) + (section.contact_ohm ?? 0) + (section.passive_ohm ?? 0);
      if (section.impedance_ohm !== ohms) return;
      const forward: boolean = section.from === start;
      if (!forward && section.to !== start) return;
      const direction = forward ? sign : sign === 1 ? -1 : 1;
      result.push({ id: section.id, resistance_ohm: ohms, direction });
      projectionPaths.set(section.id, section);
      start = forward ? section.to : section.from;
    }
    return result;
  };
  const measure = (
    relation: AcLoadConnection,
    paths: readonly (Section[] | undefined)[],
  ): SignedResistiveSection[] | undefined => {
    const result: SignedResistiveSection[] = [];
    for (const [index, pole] of splitSignals[relation].entries()) {
      const part = signedSections(
        rooted(relation, pole),
        paths[index],
        index === 0 ? (relation === 'l2_neutral' ? -1 : 1) : relation === 'l2_neutral' ? 1 : -1,
      );
      if (!part) return;
      result.push(...part);
    }
    return result;
  };
  if (coordinated) {
    if (
      !primary ||
      !secondary ||
      !coordinatedV ||
      !cancellation ||
      ((event || point.startup_load_id) && !simultaneousTimed) ||
      runningLoads.some(({ load }) => load.steady_power_model !== 'constant_real_power') ||
      !primary.output_frequency_hz ||
      !secondary.output_frequency_hz ||
      !coversAcRange(primary.output_frequency_hz, secondary.output_frequency_hz) ||
      !coversAcRange(secondary.output_frequency_hz, primary.output_frequency_hz)
    )
      return cannot(
        'exact opposed regulated voltage, current phase and wiring authority for both inverters',
      );
    const groupNeutral = endpoint('ac.coordination-panel', 'input', 'ac_neutral');
    const primaryNeutral = endpoint(coordinatedInverterIds[0], 'output', 'ac_neutral');
    const secondaryNeutral = endpoint(coordinatedInverterIds[1], 'output', 'ac_neutral');
    const pReturn = signedSections(
      primaryNeutral,
      uniqueMeasuredPath(primaryNeutral, groupNeutral, 'ac_neutral'),
      -1,
    );
    const sReturn = signedSections(
      secondaryNeutral,
      uniqueMeasuredPath(secondaryNeutral, groupNeutral, 'ac_neutral'),
      1,
    );
    // A 240 V load draws no downstream neutral current. In this separate
    // winding layout, it still uses both physical neutral winding returns
    // up to the installed common point. These are distinct fitted paths.
    if (
      !pReturn?.length ||
      !sReturn?.length ||
      pReturn.some(({ id }) => sReturn.some((part) => part.id === id))
    )
      return cannot('separate winding returns to one exact shared neutral point');
    const measured = routes.map((row) => measure(row.relation, row.paths));
    if (measured.some((row) => !row)) return cannot('exact signed branch resistance');
    solution = solveSplitAssistNetwork(
      routes.map((row, i) => ({
        pair: row.relation,
        watts: row.watts,
        sending_v: row.nominal,
        minimum_v: row.nominal - design.installation.maximum_drop_v,
        maximum_v: row.nominal + design.installation.maximum_drop_v,
        sections:
          row.relation === 'l1_l2' ? [...measured[i]!, ...pReturn, ...sReturn] : measured[i]!,
        charger: false,
      })),
      [[], []],
      simultaneousTimed
        ? [primary.timed!.rms_a, secondary.timed!.rms_a]
        : [primary.rms_a, secondary.rms_a],
      coordinatedV,
    );
    if (!solution) return cannot('convergent shared neutral and paired output duty');
    const actual = solution;
    if (actual.supplement.some((amps) => amps > assistRoundoff(amps)))
      return cannot('individual coordinated line capacity', 'blocked');
    const groups = [primary, secondary];
    groupFlow = coordinatedInverterIds.map((equipment_id, index) => {
      const ac_output_a = actual.loadA[index]!;
      const ac_output_w = ac_output_a * coordinatedV;
      const unit = groups[index]!;
      const dc_input_w =
        ac_output_w / (simultaneousTimed ? unit.timed_dc!.minimum_efficiency : unit.efficiency);
      return {
        equipment_id,
        ac_output_a,
        ac_output_w,
        ac_output_va: ac_output_w,
        dc_input_w,
        conversion_loss_w: dc_input_w - ac_output_w,
      };
    });
    if (
      groupFlow.some(
        (unit, index) =>
          unit.ac_output_w >
            (simultaneousTimed ? groups[index]!.timed!.real_w : groups[index]!.real_w) ||
          unit.ac_output_va >
            (simultaneousTimed ? groups[index]!.timed!.apparent_va : groups[index]!.apparent_va) ||
          unit.dc_input_w / bankVoltage >
            (simultaneousTimed
              ? groups[index]!.timed_dc!.maximum_input_a
              : groups[index]!.maximum_dc_a),
      ) ||
      groupFlow.reduce((sum, unit) => sum + unit.ac_output_w, 0) >
        (simultaneousTimed && groupEvents
          ? Math.min(...groupEvents.map((row) => row!.maximum_group_w))
          : (coordinated.maximum_group_w ?? 0)) ||
      groupFlow.reduce((sum, unit) => sum + unit.ac_output_va, 0) >
        (simultaneousTimed && groupEvents
          ? Math.min(...groupEvents.map((row) => row!.maximum_group_va))
          : (coordinated.maximum_group_va ?? 0))
    )
      return cannot('individual or aggregate coordinated inverter duty', 'blocked');
  }
  if (assistMode) {
    const injection = assist && assist.injection;
    const inverter = combined?.inversion;
    if (
      !assist ||
      !linePublication ||
      !injection ||
      !inverter ||
      !bypass ||
      !combined?.passthrough ||
      !combined.shared_input ||
      !grid?.split_phase ||
      !supply ||
      !gridPhase?.line_to_line_v ||
      !supplyV ||
      supplyV.min !== supplyV.max ||
      gridPhase.line_to_line_v.min !== 2 * supplyV.min ||
      gridPhase.line_to_line_v.max !== 2 * supplyV.min ||
      supply.l2_a === undefined ||
      gridPhase.l2_a === undefined ||
      !cancellation ||
      ((event || point.startup_load_id) && !qualifiedAssistEvent) ||
      runningLoads.some(({ load }) => load.steady_power_model !== 'constant_real_power')
    )
      return cannot(
        'opposed stiff source and independently established resistive split-phase assist',
      );
    const externalMode = point.source;
    if (
      assist.mode_id !== assistMode.mode_id ||
      assist.synchronization !== 'tracks_selected_external_source' ||
      assist.export_control !== 'prevents_reverse_power' ||
      assist.charging_response !== 'reduce_then_restore' ||
      injection.relationship !== 'in_phase_current_at_output_terminals' ||
      injection.inverter_path_id !== inverter.path_id ||
      injection.charger_path_id !== combined.charging?.path_id ||
      injection.bypass_path_id !== combined.passthrough.path_id ||
      (externalMode !== 'shore' && externalMode !== 'generator') ||
      !assist.external_sources.includes(externalMode) ||
      !coversAcRange(assist.input_frequency_hz, grid.frequency_hz)
    )
      return cannot(
        'exact synchronization, export prevention and physical injection paths',
        'blocked',
      );
    const toPort = (relation: 'l1_neutral' | 'l2_neutral', port: 'input' | 'output') =>
      measure(
        relation,
        splitSignals[relation].map((pole) =>
          uniqueMeasuredPath(
            endpoint(source, role, pole),
            endpoint('ac.combined', port, pole),
            pole,
          ),
        ),
      );
    const l1 = toPort('l1_neutral', 'output');
    const l2 = toPort('l2_neutral', 'output');
    const l1In = toPort('l1_neutral', 'input');
    const l2In = toPort('l2_neutral', 'input');
    const measured = routes.map((row) => measure(row.relation, row.paths));
    if (!l1 || !l2 || !l1In || !l2In || measured.some((row) => !row))
      return cannot('independent measured input and output conductor paths for both lines');
    const sendingV = supplyV.min;
    const cap = (pole: 'l1_a' | 'l2_a', sourceA: number, premiseA: number) =>
      Math.min(
        sourceA,
        premiseA,
        design.maximum_input_a,
        published!.continuous.rms_a,
        grid.rms_a,
        assist.external_input.rms_a,
        linePublication.external_input[pole],
        combined.shared_input!.rms_a,
        bypass.input[pole],
        bypass.bypass[pole],
        combined.passthrough!.rms_a,
      );
    solution = solveSplitAssistNetwork(
      routes.map((row, i) => ({
        pair: row.relation,
        watts: row.watts,
        sending_v: row.nominal,
        minimum_v: row.nominal - design.installation.maximum_drop_v,
        maximum_v: row.nominal + design.installation.maximum_drop_v,
        sections: measured[i]!,
        charger: row.charger,
      })),
      [l1, l2],
      [cap('l1_a', supply.l1_a, gridPhase.l1_a), cap('l2_a', supply.l2_a, gridPhase.l2_a)],
      sendingV,
    );
    if (!solution) return cannot('convergent split-phase assist with usable receiving voltage');
    if (chargerW > 0 && solution.supplement.some((amps) => amps > assistRoundoff(amps)))
      return cannot('charge must reduce before supplemental operation', 'blocked');
    const actual = solution;
    const inverterEnvelope = qualifiedAssistEvent ? inverter.timed! : inverter;
    if (qualifiedAssistEvent && chargerW > 0)
      return cannot('charger disconnected before the declared assist event', 'blocked');
    const receivingInput = [l1In, l2In].map(
      (sections) =>
        sendingV -
        sections.reduce(
          (sum, part) =>
            sum + part.direction * part.resistance_ohm * (actual.current.get(part.id) ?? 0),
          0,
        ),
    );
    const eq = (values: readonly number[]) => Math.abs(values[0]! - values[1]!);
    const max = (values: readonly number[]) => Math.max(...values);
    const outputW = actual.bypassW + actual.inverterW;
    const passes = [
      assist.external_input,
      combined.shared_input,
      ...(completed ? [grid, published!.continuous] : []),
    ].every(
      (rating) =>
        actual.externalW <= Math.min(rating.real_w, rating.apparent_va) &&
        max(actual.external) <= rating.rms_a,
    );
    if (
      !passes ||
      !receivingInput.every((v) => contains(assist.input_voltage_v, v)) ||
      !actual.output.every((v) => contains(injection.output_voltage_v, v)) ||
      eq(actual.external) > linePublication.external_input.neutral_a ||
      eq(actual.supplement) > linePublication.supplement.neutral_a ||
      eq(actual.loadA) >
        Math.min(linePublication.combined_output.neutral_a, bypass.output.neutral_a) ||
      eq(actual.bypass) > bypass.bypass.neutral_a ||
      eq(actual.external) > bypass.input.neutral_a ||
      actual.supplement[0]! > linePublication.supplement.l1_a ||
      actual.supplement[1]! > linePublication.supplement.l2_a ||
      actual.loadA[0]! > Math.min(linePublication.combined_output.l1_a, bypass.output.l1_a) ||
      actual.loadA[1]! > Math.min(linePublication.combined_output.l2_a, bypass.output.l2_a) ||
      actual.inverterW >
        Math.min(
          assist.supplement.real_w,
          assist.supplement.apparent_va,
          inverterEnvelope.real_w,
          inverterEnvelope.apparent_va,
        ) ||
      outputW >
        Math.min(
          assist.combined_output.real_w,
          assist.combined_output.apparent_va,
          combined.continuous.real_w,
          combined.continuous.apparent_va,
        ) ||
      actual.bypassW > Math.min(combined.passthrough.real_w, combined.passthrough.apparent_va) ||
      max(actual.bypass) > combined.passthrough.rms_a ||
      max(actual.supplement) > Math.min(assist.supplement.rms_a, inverterEnvelope.rms_a) ||
      max(actual.loadA) > Math.min(assist.combined_output.rms_a, combined.continuous.rms_a)
    )
      return cannot(
        'individual or aggregate assist, bypass, input, output or neutral limits',
        'blocked',
      );
    assistFlow = {
      split_lines: [0, 1].map((line) => ({
        line: line === 0 ? 'l1' : 'l2',
        external_a: actual.external[line]!,
        bypass_a: actual.bypass[line]!,
        output_a: actual.loadA[line]!,
        supplemental_a: actual.supplement[line]!,
        output_v: actual.output[line]!,
      })),
      available_external_service_w:
        sendingV *
        Math.min(
          grid.real_w / sendingV,
          grid.apparent_va / sendingV,
          cap('l1_a', supply.l1_a, gridPhase.l1_a) + cap('l2_a', supply.l2_a, gridPhase.l2_a),
        ),
      external_service_w: actual.bypassW,
      external_route_loss_w: Math.max(0, actual.externalW - actual.bypassW - chargerW),
      service_route_loss_w: Math.max(0, outputW - useful),
      inverter_output_w: actual.inverterW,
      receiving_input_v: Math.min(...receivingInput),
      external_input_a: max(actual.external),
      state: actual.inverterW > 0 ? 'supplementing' : 'charging_or_passthrough',
    };
  }
  const sectionDuty = new Map<string, { section: Section; current: Range }>();
  let l1 = zero,
    l2 = zero,
    neutral = zero;
  let nominalL1 = 0,
    nominalL2 = 0,
    nominalN = 0;
  const signedNeutral = (a: Range, relation: AcLoadConnection) =>
    cancellation && relation === 'l2_neutral' ? { min: -a.max, max: -a.min } : a;
  for (const row of routes) {
    const a = row.amps!;
    const nominal = row.va / row.nominal;
    const signals = splitSignals[row.relation];
    if (signals.includes('ac_line')) {
      l1 = add(l1, a);
      nominalL1 += nominal;
    }
    if (signals.includes('ac_line_2')) {
      l2 = add(l2, a);
      nominalL2 += nominal;
    }
    if (signals.includes('ac_neutral')) {
      neutral = add(neutral, signedNeutral(a, row.relation));
      nominalN += row.relation === 'l2_neutral' ? -nominal : nominal;
    }
    for (const section of row.paths.flatMap((path) => path!)) {
      const current = section.conductor === 'ac_neutral' ? signedNeutral(a, row.relation) : a;
      sectionDuty.set(section.id, {
        section,
        current: add(sectionDuty.get(section.id)?.current ?? zero, current),
      });
    }
  }
  if (solution) {
    const exactRange = (amps: number) => ({ min: amps, max: amps });
    sectionDuty.clear();
    for (const [id, amps] of solution.current) {
      sectionDuty.set(id, {
        section: projectionPaths.get(id)!,
        current: exactRange(Math.abs(amps)),
      });
    }
    l1 = exactRange(solution.external[0]!);
    l2 = exactRange(solution.external[1]!);
    neutral = exactRange(Math.abs(solution.external[0]! - solution.external[1]!));
    for (const [index, route] of routes.entries())
      route.amps = exactRange(solution.demandA[index]!);
  }
  const sections = [...sectionDuty.values()].map(({ section, current }) => {
    const a = magnitude(current);
    return {
      id: section.id,
      conductor: section.conductor,
      rms_current_upper_a: a,
      drop_upper_v: a * section.impedance_ohm!,
      apparent_loss_upper_va: a ** 2 * section.impedance_ohm!,
      conductor_loss_upper_w: a ** 2 * (section.conductor_ohm ?? 0),
      contact_loss_upper_w: a ** 2 * (section.contact_ohm ?? 0),
      passive_loss_upper_w: a ** 2 * (section.passive_ohm ?? 0),
      status: dutyStatus(
        { min: cancellation ? minAbs(current) : 0, max: a },
        fittedTimed ? section.timed_a : section.continuous_a,
      ),
    };
  });
  const drop = new Map(sections.map(({ id, drop_upper_v }) => [id, drop_upper_v]));
  const minimumDrop = (section: Section) =>
    minAbs(sectionDuty.get(section.id)!.current) * section.impedance_ohm!;
  const receiving = routes.map(({ load, voltage, paths, relation }, index) => {
    const delta = paths.flatMap((path) => path!).reduce((sum, { id }) => sum + drop.get(id)!, 0);
    const minimum_v = solution?.receiving[index] ?? voltage.min - delta;
    // The two line drops oppose line-to-line voltage in the supported
    // resistive regime. A neutral route can displace either way.
    const guaranteed =
      cancellation && relation === 'l1_l2'
        ? paths.flatMap((path) => path!).reduce((sum, section) => sum + minimumDrop(section), 0)
        : undefined;
    const maximum_v =
      solution?.receiving[index] ??
      (guaranteed === undefined ? voltage.max + delta : voltage.max - guaranteed);
    const allowed = load.operating_voltage_v;
    const allowedHz = load.operating_frequency_hz;
    const frequency = grid?.frequency_hz ?? published?.inversion?.output_frequency_hz;
    const status: PassportStatus =
      !allowed || !allowedHz || !frequency
        ? 'unresolved'
        : frequency.min < allowedHz.min || frequency.max > allowedHz.max
          ? 'blocked'
          : maximum_v < allowed.min || minimum_v > allowed.max
            ? 'blocked'
            : (solution || delta <= design.installation.maximum_drop_v) &&
                allowed.min <= minimum_v &&
                allowed.max >= maximum_v
              ? 'satisfied'
              : 'unresolved';
    return { id: load.id, minimum_v, maximum_v, status };
  });
  const sum = (pick: (s: (typeof sections)[number]) => number) =>
    sections.reduce((s, row) => s + pick(row), 0);
  const conductor = sum((s) => s.conductor_loss_upper_w),
    contact = sum((s) => s.contact_loss_upper_w),
    passive = sum((s) => s.passive_loss_upper_w);
  const losses = conductor + contact + passive,
    apparent = sum((s) => s.apparent_loss_upper_va);
  const split_phase: AcSplitPhaseFlow = {
    nominal_l1_a: nominalL1,
    nominal_l2_a: nominalL2,
    nominal_neutral_a: cancellation ? Math.abs(nominalN) : null,
    l1_a: cancellation ? l1 : { min: 0, max: l1.max },
    l2_a: cancellation ? l2 : { min: 0, max: l2.max },
    neutral_upper_a: magnitude(neutral),
  };
  // Native timed phase and aggregate ratings replace only the unit's output
  // envelope. The external, fitted contact and conductor limits still apply.
  const ratings = [
    ...(nativeTimedAlternative ? [] : [published?.split_phase?.supply]),
    ...(grid ? [grid.split_phase] : []),
  ];
  const timeLimits =
    timed && inverterTimed
      ? [
          dutyStatus(split_phase.l1_a, Math.min(timed.l1_a, inverterTimed.rms_a)),
          dutyStatus(split_phase.l2_a, Math.min(timed.l2_a, inverterTimed.rms_a)),
          dutyStatus(
            { min: cancellation ? minAbs(neutral) : 0, max: magnitude(neutral) },
            timed.neutral_a,
          ),
          dutyStatus({ min: useful, max: useful + losses }, inverterTimed.real_w),
          dutyStatus(
            { min: cancellation ? usefulVa : useful, max: usefulVa + apparent },
            inverterTimed.apparent_va,
          ),
        ]
      : [];
  const phaseLimits = ratings.flatMap((rating) => [
    dutyStatus(split_phase.l1_a, rating?.l1_a),
    dutyStatus(split_phase.l2_a, rating?.connection === 'l1_only' ? 0 : rating?.l2_a),
    dutyStatus(
      { min: cancellation ? minAbs(neutral) : 0, max: magnitude(neutral) },
      rating?.neutral_a,
    ),
  ]);
  const totalW = solution?.externalW ?? useful + (charge ? chargerW : 0);
  const totalVa = solution?.externalW ?? usefulVa + chargerVa;
  const sourceLossW = solution ? 0 : losses;
  const sourceLossVa = solution ? 0 : apparent;
  const aggregate = (
    coordinated
      ? []
      : [...(nativeTimedAlternative ? [] : [published?.continuous]), ...(grid ? [grid] : [])]
  ).flatMap((rating) => [
    dutyStatus({ min: totalW, max: totalW + sourceLossW }, rating?.real_w),
    dutyStatus(
      { min: cancellation ? totalVa : totalW, max: totalVa + sourceLossVa },
      rating?.apparent_va,
    ),
    ...(practical
      ? [dutyStatus(split_phase.l1_a, rating?.rms_a), dutyStatus(split_phase.l2_a, rating?.rms_a)]
      : []),
  ]);
  const chargeRoute = routes.find((row) => row.charger);
  const chargeVoltage = chargeRoute && receiving.find(({ id }) => id === chargeRoute.load.id);
  const chargeLimits =
    charge && chargeRoute
      ? [
          dutyStatus({ min: chargerW, max: chargerW }, charge.input.real_w),
          dutyStatus({ min: chargerVa, max: chargerVa }, charge.input.apparent_va),
          dutyStatus(
            cancellation ? chargeRoute.amps! : { min: 0, max: chargeRoute.amps!.max },
            charge.input.rms_a,
          ),
          compare(
            chargerW * charge.efficiency <= charge.maximum_output_w &&
              (chargerW * charge.efficiency) / bankVoltage <=
                Math.min(charge.maximum_output_a, design.maximum_charging_a),
          ),
        ]
      : [];
  const combinedLimits =
    !solution &&
    bypass &&
    combined &&
    splitPassThroughLimits(
      bypass,
      combined,
      sectionDuty,
      useful,
      usefulVa,
      totalW,
      totalVa,
      losses,
      apparent,
    );
  const inversion = solution ? combined?.inversion : published?.inversion;
  const efficiency = effectiveTimedDc?.minimum_efficiency ?? inversion?.efficiency;
  const maxDcA = effectiveTimedDc?.maximum_input_a ?? inversion?.maximum_dc_a;
  const inversionLimits = groupFlow
    ? []
    : solution && maxDcA !== undefined && efficiency
      ? [compare(solution.inverterW / efficiency / bankVoltage <= maxDcA)]
      : plan.inversion
        ? [
            dutyStatus(
              { min: useful, max: useful + losses },
              nativeTimedAlternative ? inverterTimed.real_w : published?.inversion?.real_w,
            ),
            dutyStatus(
              { min: cancellation ? usefulVa : useful, max: usefulVa + apparent },
              nativeTimedAlternative
                ? inverterTimed.apparent_va
                : published?.inversion?.apparent_va,
            ),
            dutyStatus(
              split_phase.l1_a,
              nativeTimedAlternative ? inverterTimed.rms_a : published?.inversion?.rms_a,
            ),
            dutyStatus(
              split_phase.l2_a,
              nativeTimedAlternative ? inverterTimed.rms_a : published?.inversion?.rms_a,
            ),
            compare(
              efficiency !== undefined && maxDcA !== undefined
                ? (useful + losses) /
                    efficiency /
                    (effectiveTimedDc?.voltage_v.min ?? bankVoltage) <=
                    maxDcA
                : undefined,
            ),
          ]
        : [];
  const status = statusOf([
    ...Object.values(checks),
    ...phaseLimits,
    ...aggregate,
    ...inversionLimits,
    ...timeLimits,
    ...chargeLimits,
    ...(combinedLimits || []),
    ...(grid
      ? [
          dutyStatus(split_phase.l1_a, design.maximum_input_a),
          dutyStatus(split_phase.l2_a, design.maximum_input_a),
        ]
      : []),
    ...sections.map((row) => row.status),
    ...receiving.map((row) => row.status),
    cancellation || !loads.some(({ relation }) => relation !== 'l1_l2')
      ? 'satisfied'
      : 'unresolved',
  ]);
  const inverter_input_w = groupFlow
    ? groupFlow.reduce((sum, unit) => sum + unit.dc_input_w, 0)
    : efficiency && (solution || plan.inversion)
      ? (solution?.inverterW ?? useful + losses) / efficiency
      : 0;
  return {
    ...plan,
    checks: { ...checks, split_phase_duty: status },
    status,
    demand: {
      real_w: useful,
      apparent_va: usefulVa,
      rms_a: solution ? Math.max(...solution.loadA) : Math.max(l1.max, l2.max),
    },
    ...(assistFlow ? { power_assist: assistFlow } : {}),
    ...(groupFlow ? { coordinated_inverters: groupFlow } : {}),
    inverter_input_w,
    inverter_input_a: inverter_input_w / bankVoltage,
    split_phase:
      chargeRoute && chargeVoltage && chargerPair
        ? {
            ...split_phase,
            charger: {
              connection: chargerPair,
              input_w: chargerW,
              input_va: chargerVa,
              input_a: chargeRoute.amps!,
              receiving_v: { min: chargeVoltage.minimum_v, max: chargeVoltage.maximum_v },
            },
          }
        : split_phase,
    fitted_ac_loss_w: losses,
    fitted_ac_apparent_va: apparent,
    ...(efficiency === undefined ? {} : { fitted_ac_efficiency: efficiency }),
    fitted_ac: {
      status,
      useful_w: useful,
      useful_va: usefulVa,
      incremental_event_w: event && running ? Math.max(0, useful - running.real_w) : 0,
      incremental_event_va: event && running ? Math.max(0, usefulVa - running.apparent_va) : 0,
      conductor_loss_upper_w: conductor,
      contact_loss_upper_w: contact,
      passive_loss_upper_w: passive,
      loss_upper_w: losses,
      apparent_loss_upper_va: apparent,
      receiving,
      sections,
      split_phase,
      cancellation,
    },
  };
}

function splitPassThroughLimits(
  publication: NonNullable<AcSplitPhaseEquipment['passthrough']>,
  profile: NonNullable<ReturnType<typeof qualifiedAcProfile>>,
  duties: ReadonlyMap<string, { section: Section; current: Range }>,
  usefulW: number,
  usefulVa: number,
  inputW: number,
  inputVa: number,
  losses: number,
  apparentLoss: number,
) {
  const at = (segment: string, conductor: Signal) =>
    duties.get(segment + '.' + conductor)?.current ?? zero;
  const port = (section: string, limits: typeof publication.input, rms: number | undefined) => [
    dutyStatus(at(section, 'ac_line'), limits.l1_a),
    dutyStatus(at(section, 'ac_line_2'), limits.l2_a),
    dutyStatus(
      { min: minAbs(at(section, 'ac_neutral')), max: magnitude(at(section, 'ac_neutral')) },
      limits.neutral_a,
    ),
    dutyStatus(at(section, 'ac_line'), rms),
    dutyStatus(at(section, 'ac_line_2'), rms),
  ];
  return [
    ...port('ac.external', publication.input, profile.shared_input?.rms_a),
    // The only load-side route out of the closed bypass is the output
    // segment. The charger branches on the input side and cannot supply it.
    ...port('ac.service.exposure', publication.bypass, profile.passthrough?.rms_a),
    ...port('ac.service.exposure', publication.output, profile.continuous.rms_a),
    dutyStatus({ min: inputW, max: inputW + losses }, profile.shared_input?.real_w),
    dutyStatus({ min: inputVa, max: inputVa + apparentLoss }, profile.shared_input?.apparent_va),
    ...[profile.passthrough, profile.continuous].flatMap((rated) => [
      dutyStatus({ min: usefulW, max: usefulW + losses }, rated?.real_w),
      dutyStatus({ min: usefulVa, max: usefulVa + apparentLoss }, rated?.apparent_va),
    ]),
  ];
}
