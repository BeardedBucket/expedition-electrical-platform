import type { AcOperatingFlow } from './ac-design-contracts.js';
import type { DcDesignInput, DcDesignOperatingCase } from './dc-system-design-contracts.js';
import type { proposeDcDispatch } from './dc-system-design-operating.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

type Dispatch = ReturnType<typeof proposeDcDispatch>;
type Window = Dispatch['windows'][number];

export function missionProfileHours(input: DcDesignInput) {
  return input.operating_cases.reduce((hours, point) => hours + point.hours, 0);
}

export function unestablishedSources(input: DcDesignInput, point: DcDesignOperatingCase) {
  return [
    ...(input.source && point.source_available_w === undefined ? [input.source.id] : []),
    ...(input.additional_sources ?? []).flatMap((source) =>
      (
        source.id === input.solar?.id
          ? point.solar_available_fraction === undefined ||
            point.additional_source_available_w?.[source.id] === undefined
          : point.additional_source_available_w?.[source.id] === undefined
      )
        ? [source.id]
        : [],
    ),
    ...(point.ac &&
    (point.ac.source === 'shore' || point.ac.source === 'generator') &&
    point.ac.available_sources === undefined
      ? [point.ac.source]
      : []),
  ];
}

function trace(
  input: DcDesignInput,
  dispatch: Dispatch,
  acFlow: (window: Window) => AcOperatingFlow | undefined,
) {
  const { trajectory } = dispatch;
  const sourceTotals = new Map<
    string,
    {
      source_id: string;
      resource_input_wh: number;
      available_bus_wh: number;
      dispatched_bus_wh: number;
      curtailed_bus_wh: number;
      clipped_input_wh: number;
      conversion_loss_wh: number;
    }
  >();
  let firstUnserved: number | undefined;
  let shortageHours = 0;
  let unknownShortage = false;
  let knownShortage = false;
  let acDemandWh = 0;
  let acDeliveredWh = 0;
  let acUnservedWh = 0;
  const unknownSources = new Set<string>();
  const intervals = dispatch.windows.map((window, i) => {
    const flow = acFlow(window);
    const { hours } = window.point;
    const unknown = unestablishedSources(input, window.point);
    unknown.forEach((id) => unknownSources.add(id));
    acDemandWh += (flow?.requested_w ?? 0) * hours;
    acDeliveredWh += (flow?.delivered_w ?? 0) * hours;
    acUnservedWh += flow?.unserved_wh ?? 0;
    if (window.unserved_wh > 0 || (flow?.unserved_wh ?? 0) > 0) {
      firstUnserved ??= window.start_h;
      shortageHours += hours;
      const held = unknown.length > 0 || window.battery_limit?.status === 'unresolved';
      unknownShortage ||= held;
      knownShortage ||= !held;
    }
    for (const source of window.dispatch) {
      const total = sourceTotals.get(source.source_id) ?? {
        source_id: source.source_id,
        resource_input_wh: 0,
        available_bus_wh: 0,
        dispatched_bus_wh: 0,
        curtailed_bus_wh: 0,
        clipped_input_wh: 0,
        conversion_loss_wh: 0,
      };
      total.resource_input_wh += (source.resource_input_w ?? source.available_input_w) * hours;
      total.available_bus_wh += source.available_output_w * hours;
      total.dispatched_bus_wh += source.delivered_output_w * hours;
      total.curtailed_bus_wh += source.curtailed_output_w * hours;
      total.clipped_input_wh += (source.clipped_input_w ?? 0) * hours;
      total.conversion_loss_wh += source.conversion_loss_w * hours;
      sourceTotals.set(source.source_id, total);
    }
    return {
      interval_id: window.interval_id,
      ...trajectory.steps[i]!,
      ...(flow ? { ac: flow } : {}),
      ...(window.battery_limit
        ? {
            battery_discharge: {
              ...window.battery_limit,
              requested_bus_w: Math.max(0, window.load - window.output),
              delivered_bus_w: Math.max(0, window.servedLoad - window.output),
            },
          }
        : {}),
      unestablished_source_ids: unknown,
    };
  });
  const horizon_h = intervals.at(-1)?.end_h ?? 0;
  const first_reserve_h = trajectory.complete ? (trajectory.first_reserve_h ?? null) : null;
  const failure = Math.min(firstUnserved ?? Infinity, first_reserve_h ?? Infinity);
  return {
    ...trajectory,
    ...(trajectory.complete
      ? {
          nominal_storage_wh: null as number | null,
          usable_storage_wh: intervals[0]?.accessible_capacity_wh ?? null,
          ending_above_reserve_wh: trajectory.ending_wh - trajectory.reserve_wh,
        }
      : {}),
    horizon_h,
    intervals,
    sources: [...sourceTotals.values()],
    unestablished_source_ids: [...unknownSources],
    first_reserve_h,
    first_unserved_h: firstUnserved ?? null,
    unserved_duration_h: shortageHours,
    ac_demand_wh: acDemandWh,
    ac_delivered_wh: acDeliveredWh,
    ac_unserved_wh: acUnservedWh,
    unknown_shortage: unknownShortage,
    known_shortage: knownShortage,
    useful_runtime:
      unknownShortage || !trajectory.complete
        ? { kind: 'unresolved' as const, hours: null }
        : Number.isFinite(failure)
          ? { kind: 'established' as const, hours: failure }
          : { kind: 'modeled_lower_bound' as const, hours: horizon_h },
  };
}

export function assessDesignMission(
  input: DcDesignInput,
  operating: Dispatch,
  replay: (options: {
    horizon_h: number;
    disable_charging?: boolean;
    exclude_source_id?: string;
  }) => Dispatch,
  acFlow: (window: Window, exclude_source_id?: string) => AcOperatingFlow | undefined,
  sourceIds: readonly string[],
  storageNominalWh: number | undefined,
  electrical: PassportStatus,
) {
  const mission = input.mission!;
  const profileHours = missionProfileHours(input);
  const repeat = mission.repeat;
  const projectionHours = repeat ? profileHours * repeat.maximum_cycles : mission.horizon_h;
  const actual = trace(input, operating, (window) => acFlow(window));
  if ('nominal_storage_wh' in actual) actual.nominal_storage_wh = storageNominalWh ?? null;
  const modeled =
    projectionHours === mission.horizon_h
      ? actual
      : trace(input, replay({ horizon_h: projectionHours }), (window) => acFlow(window));
  const noCharging = trace(
    input,
    replay({ horizon_h: projectionHours, disable_charging: true }),
    (window) => acFlow(window),
  );
  const adequacy = (row: ReturnType<typeof trace>, required: number): PassportStatus =>
    row.known_shortage
      ? 'blocked'
      : row.unknown_shortage || !row.complete || row.horizon_h < required
        ? 'unresolved'
        : 'satisfied';
  const finiteStatus = adequacy(actual, mission.horizon_h);
  const atBoundaries =
    repeat && modeled.complete
      ? [
          modeled.initial_wh,
          ...modeled.intervals.flatMap((row) =>
            row.end_h % profileHours === 0 ? [row.ending_wh] : [],
          ),
        ]
      : [];
  const canRepeat =
    repeat &&
    modeled.complete &&
    modeled.first_unserved_h === null &&
    modeled.unestablished_source_ids.length === 0 &&
    !input.operating_cases.some(
      (point) =>
        point.unavailable_strings?.length ||
        point.changes?.some((change) => change.unavailable_strings?.length),
    ) &&
    atBoundaries.some((ending, i) => i > 0 && ending === atBoundaries[i - 1]);
  const declines = atBoundaries.some((ending, i) => i > 0 && ending < atBoundaries[i - 1]!);
  const repeatStatus: PassportStatus = canRepeat
    ? 'satisfied'
    : repeat && modeled.known_shortage
      ? 'blocked'
      : 'unresolved';
  const dependency = [...new Set(sourceIds)].map((id) => {
    if (actual.unestablished_source_ids.includes(id))
      return { source_id: id, status: 'unresolved' as const };
    const counterfactual = trace(
      input,
      replay({ horizon_h: mission.horizon_h, exclude_source_id: id }),
      (window) => acFlow(window, id),
    );
    return {
      source_id: id,
      status:
        finiteStatus !== 'satisfied'
          ? ('unresolved' as const)
          : counterfactual.known_shortage
            ? ('required' as const)
            : adequacy(counterfactual, mission.horizon_h) === 'satisfied'
              ? ('not_required' as const)
              : ('unresolved' as const),
      first_unserved_without_source_h: counterfactual.first_unserved_h,
    };
  });
  // Removing normal charging may increase battery feeder duty. This replay
  // can claim runtime only within the discharge power already covered by the
  // same installation. Source availability never changes the physical graph.
  const fittedDischarge =
    electrical === 'satisfied'
      ? Math.max(0, ...actual.intervals.map((row) => row.battery_discharge?.delivered_bus_w ?? 0))
      : 0;
  const coversFittedDischarge = (projection: ReturnType<typeof trace>) =>
    projection.intervals.every(
      (row) =>
        (row.battery_discharge?.delivered_bus_w ?? 0) <=
        fittedDischarge + Number.EPSILON * Math.max(1, fittedDischarge),
    );
  const withChargingRuntime = coversFittedDischarge(modeled)
    ? modeled.useful_runtime
    : { kind: 'unresolved' as const, hours: null };
  const noChargingRuntime = coversFittedDischarge(noCharging)
    ? noCharging.useful_runtime
    : { kind: 'unresolved' as const, hours: null };
  return {
    version: 'dc-design-mission.v1' as const,
    electrical_capability: electrical,
    finite_duration: { required_h: mission.horizon_h, status: finiteStatus, ...actual },
    repeated_cycle: {
      required: repeat?.sustainable_required ?? false,
      status: repeat ? repeatStatus : ('not_requested' as const),
      finding: !repeat
        ? ('profile_not_declared' as const)
        : canRepeat
          ? ('repeatable_state_witnessed' as const)
          : declines
            ? ('storage_depletion' as const)
            : ('inconclusive' as const),
      storage_cycle_endpoints_wh: atBoundaries,
    },
    external_source_dependencies: dependency,
    runtime: {
      with_charging: withChargingRuntime,
      no_charging: noChargingRuntime,
      extension_h:
        withChargingRuntime.kind === 'established' && noChargingRuntime.kind === 'established'
          ? withChargingRuntime.hours - noChargingRuntime.hours
          : null,
      modeled_profile_h: projectionHours,
      fitted_discharge_bound_w: fittedDischarge,
      no_charging_trajectory: noCharging,
    },
    advisories:
      repeat &&
      declines &&
      !repeat.sustainable_required &&
      !canRepeat &&
      modeled.unestablished_source_ids.length === 0
        ? ['recurring_generation_does_not_replenish_storage']
        : [],
  };
}
