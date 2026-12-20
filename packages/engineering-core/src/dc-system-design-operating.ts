import {
  solarRequirement,
  usesCurrentAc,
  usesCompletedPracticalAc,
  usesCompleteFittedProof,
} from './dc-system-design-contracts.js';
import { applicableDirectionalDuty, directionalDcRating } from './directional-dc-conversion.js';
import { availablePvInputW } from './pv-controller-operating.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { fittedDcOperation } from './dc-design-fitted-operation.js';
import { precedingScheduledStart } from './scheduled-service-occurrence.js';
import type { missionBatteryLimit } from './mission-storage.js';
import { evaluateChargingBus, type ChargingControlPlan } from './charging-control.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type {
  DcDemandCase,
  DcDesignInput,
  DcDesignOperatingCase,
  DcDesignSource,
  DcDesignSourceDispatch,
} from './dc-system-design-contracts.js';
import {
  simulateEnergyTrajectory,
  type EnergyStore,
  type OperationalCause,
  type OperatingStoragePoint,
  type OperationalSlice,
} from './operational-plan.js';

export const designSources = (input: DcDesignInput) => [
  ...(input.source ? [input.source] : []),
  ...(input.additional_sources ?? []),
];

export const sourceAvailability = (
  input: DcDesignInput,
  source: DcDesignSource,
  point: DcDesignOperatingCase,
) =>
  solarRequirement(input, source.id)
    ? (point.additional_source_available_w?.[source.id] ?? 0)
    : source.reversible && point.active_load_ids.includes(source.reversible.load_id)
      ? 0
      : Math.min(
          source.id === input.source?.id
            ? (point.source_available_w ?? 0)
            : (point.additional_source_available_w?.[source.id] ?? 0),
          source.maximum_current_a * source.voltage_v,
        );

export type DcSourceEquipment = {
  source: DcDesignSource;
  efficiency: number;
  output_max_w: number;
  available_input_w?: (point: DcDesignOperatingCase) => number;
  solar_input_limit_w?: number;
  solar_trackers?: readonly { reference_w: number; maximum_w: number }[];
  operating_status: 'satisfied' | 'unresolved' | 'blocked';
};

const limit = (value: number | { max: number } | null | undefined) =>
  typeof value === 'number' ? value : value?.max;

export function qualifyDcSource(
  source: DcDesignSource,
  record: ComponentLibraryRecord | undefined,
  volts: number,
  forwardPathId?: string,
  solarInput?: {
    maximum_w: number | null;
    trackers: NonNullable<DcSourceEquipment['solar_trackers']>;
    status: DcSourceEquipment['operating_status'];
  },
  ambient?: number,
): DcSourceEquipment | undefined {
  const path = forwardPathId
    ? record?.power_paths?.find((candidate) => candidate.id === forwardPathId)
    : record?.power_paths?.length === 1
      ? record.power_paths[0]
      : undefined;
  const directional = directionalDcRating(record, path);
  const duty = applicableDirectionalDuty(directional, ambient);
  const efficiency = directional
    ? duty?.applicable.efficiency_fraction
    : source.reversible
      ? undefined
      : record?.efficiency_fraction;
  if (
    !record ||
    !path ||
    !hasCurrentCanonicalVerification(record) ||
    typeof efficiency !== 'number' ||
    !(efficiency > 0 && efficiency <= 1)
  )
    return;
  const input = record.ports?.find((port) => port.id === path.from_port);
  const output = record.ports?.find((port) => port.id === path.to_port);
  const inputA = limit(input?.current_a);
  const inputW = limit(input?.power_w);
  const outputA = limit(output?.current_a);
  const outputW = limit(output?.power_w);
  const range = source.voltage_range_v ?? { min: source.voltage_v, max: source.voltage_v };
  const inputVoltage = input?.voltage_v;
  const inputRange =
    directional?.input_voltage_v ??
    (typeof inputVoltage === 'number' ? { min: inputVoltage, max: inputVoltage } : inputVoltage);
  const sourceCurrentBoundW = source.maximum_current_a * range.min;
  const mode = record.engineering_profile?.functional_model?.functions.find(
    (fn) => fn.kind === 'charge_controller',
  );
  const output_max_w = Math.min(
    outputW ?? Infinity,
    (outputA ?? Infinity) * volts,
    (inputW ?? Infinity) * efficiency,
    (inputA ?? Infinity) * range.min * efficiency,
    sourceCurrentBoundW * efficiency,
    duty
      ? Math.min(
          duty.applicable.maximum_output_w ?? Infinity,
          (duty.applicable.maximum_output_a ?? Infinity) * volts,
          (duty.applicable.maximum_input_w ?? Infinity) * efficiency,
          (duty.applicable.maximum_input_a ?? Infinity) * range.min * efficiency,
        )
      : Infinity,
  );
  return {
    source,
    efficiency,
    output_max_w: duty && !duty.complete ? 0 : output_max_w,
    ...(solarInput
      ? {
          solar_input_limit_w: solarInput.maximum_w ?? 0,
          solar_trackers: solarInput.trackers,
        }
      : {}),
    operating_status:
      solarInput?.status === 'blocked' ||
      (directional &&
        (directional.mode !== 'charge' ||
          volts < directional.output_voltage_v.min ||
          volts > directional.output_voltage_v.max)) ||
      (source.regulation && source.regulation.voltage_target_v !== volts) ||
      (inputRange && (range.min < inputRange.min || range.max > inputRange.max))
        ? 'blocked'
        : !source.regulation ||
            solarInput?.status === 'unresolved' ||
            (!mode && !directional && !solarInput) ||
            (duty && !duty.complete) ||
            (source.reversible && source.reversible.source_separation !== 'confirmed') ||
            !inputRange ||
            (inputA === undefined && inputW === undefined) ||
            (outputA === undefined && outputW === undefined)
          ? 'unresolved'
          : 'satisfied',
  };
}

/** These are declared demand/availability changes inside one requirement interval.
 * The shared trajectory later adds exact SOC boundaries to this inventory. */
function operatingWindows(input: DcDesignInput, horizon?: number) {
  let elapsed = 0;
  const authored = input.operating_cases.flatMap((point) => {
    let state = {
      ...point,
      charge_enabled: input.storage.operation?.charge_enabled,
      discharge_enabled: input.storage.operation?.discharge_enabled,
    };
    const changes = point.changes ?? [];
    return [0, ...changes.map((change) => change.offset_h)].map((offset, i) => {
      const start_h = elapsed + offset;
      const end_h = elapsed + (changes[i]?.offset_h ?? point.hours);
      if (i > 0) state = { ...state, ...changes[i - 1] };
      if (i === changes.length) elapsed = end_h;
      return { state, start_h, end_h, interval_id: point.id };
    });
  });
  const ordinary = usesCompletedPracticalAc(input)
    ? automaticFallbackWindows(input, authored)
    : authored;
  const schedule = input.fitted_operation?.scheduled_ac_events;
  const events = [...(schedule ?? [])]
    .sort((a, b) => a.at_h - b.at_h)
    .map((row) => {
      const load = input.ac?.loads.find(({ id }) => id === row.load_id);
      const startup = load?.startup?.kind === 'event' ? load.startup : undefined;
      return { ...row, startup, end_h: row.at_h + (startup?.duration_s ?? 0) / 3600 };
    });
  const outsideProfile = events.some((event) => event.at_h >= elapsed || event.end_h > elapsed);
  const missingEventEvidence = events.find(({ startup }) => !startup);
  const complete = usesCompleteFittedProof(input);
  const eventWindow = (at: number) =>
    ordinary.find(({ start_h, end_h }) => start_h <= at && at < end_h);
  const stateKey = (state: (typeof ordinary)[number]['state'] | undefined) =>
    JSON.stringify([
      state?.ac?.source,
      state?.ac?.available_sources?.slice().sort(),
      state?.ac?.charge_enabled,
      state?.discharge_enabled,
      state?.unavailable_strings,
      state?.isolated_strings,
    ]);
  const profile = !events.length
    ? ordinary
    : ordinary.flatMap((window) => {
        const cuts = [
          ...new Set([
            window.start_h,
            window.end_h,
            ...events
              .flatMap((e) => [e.at_h, e.end_h])
              .filter((time) => time > window.start_h && time < window.end_h),
          ]),
        ].sort((a, b) => a - b);
        return cuts.slice(1).map((end_h, i) => {
          const start_h = cuts[i]!;
          const matches = events.filter((e) => start_h >= e.at_h && start_h < e.end_h);
          const event = matches[0];
          if (!event && !outsideProfile && !missingEventEvidence)
            return { ...window, start_h, end_h };
          const preceding =
            event &&
            [...events].reverse().find((e) => e.load_id === event.load_id && e.at_h < event.at_h);
          const last =
            event &&
            input.mission?.repeat &&
            [...events].reverse().find((e) => e.load_id === event.load_id);
          const interval = preceding
            ? event!.at_h - preceding.at_h
            : last
              ? event!.at_h + elapsed - last.at_h
              : Infinity;
          const predecessor =
            complete && event
              ? precedingScheduledStart(events, event.at_h, elapsed, !!input.mission?.repeat)
              : undefined;
          const occurrenceWindow = complete && event ? eventWindow(event.at_h) : undefined;
          const previousWindow =
            predecessor === undefined
              ? undefined
              : eventWindow(predecessor < 0 ? predecessor + elapsed : predecessor);
          // A service event spanning a state boundary requires its own
          // transfer/source response evidence. The bounded model has none.
          const unstable = !!(
            event &&
            occurrenceWindow &&
            (event.end_h > occurrenceWindow.end_h ||
              (predecessor !== undefined &&
                stateKey(previousWindow?.state) !== stateKey(occurrenceWindow.state)))
          );
          // One occurrence at a time is the installed timed proof's boundary.
          // The same separation applies across the seam of a declared recurrence.
          const status =
            outsideProfile ||
            matches.length > 1 ||
            (event && !window.state.ac?.active_load_ids.includes(event.load_id)) ||
            (event?.startup?.minimum_repeat_interval_s !== undefined &&
              interval * 3600 < event.startup.minimum_repeat_interval_s)
              ? ('blocked' as const)
              : unstable ||
                  missingEventEvidence ||
                  event?.startup?.minimum_repeat_interval_s === undefined
                ? ('unresolved' as const)
                : ('satisfied' as const);
          return {
            ...window,
            start_h,
            end_h,
            state: {
              ...window.state,
              scheduled_event: {
                load_id: event?.load_id ?? missingEventEvidence?.load_id ?? events[0]!.load_id,
                start_h: event?.at_h ?? missingEventEvidence?.at_h ?? start_h,
                duration_s: event?.startup?.duration_s ?? 0,
                status,
                ...(complete
                  ? {
                      profile_hours: elapsed,
                      repeat_profile: !!input.mission?.repeat,
                      ...(event && predecessor !== undefined
                        ? { minimum_start_interval_s: (event.at_h - predecessor) * 3600 }
                        : {}),
                    }
                  : {}),
                ...(matches.length > 1
                  ? { overlapping_load_ids: matches.map(({ load_id }) => load_id) }
                  : {}),
              },
              ...(event && window.state.ac
                ? {
                    ac: { ...window.state.ac, startup_load_id: event.load_id },
                  }
                : {}),
            },
          };
        });
      });
  if (!input.mission) return profile;
  const repeat = input.mission.repeat;
  const covered = Math.min(
    horizon ?? input.mission.horizon_h,
    elapsed * (repeat?.maximum_cycles ?? 1),
  );
  // Every cycle reuses the declared chronological profile. Neither an
  // incomplete profile nor a bounded comparison implies further generation.
  return Array.from({ length: Math.ceil(covered / elapsed) }, (_, cycle) =>
    profile.flatMap((window, index) => {
      const start_h = cycle * elapsed + window.start_h;
      const end_h = Math.min(
        covered,
        index === profile.length - 1 ? (cycle + 1) * elapsed : cycle * elapsed + window.end_h,
      );
      if (!(end_h > start_h)) return [];
      const timed = 'scheduled_event' in window.state ? window.state.scheduled_event : undefined;
      if (!timed) return [{ ...window, start_h, end_h }];
      const eventStart = timed.start_h + cycle * elapsed;
      return [
        {
          ...window,
          start_h,
          end_h,
          state: {
            ...window.state,
            scheduled_event: {
              ...timed,
              start_h: eventStart,
              status:
                eventStart + timed.duration_s / 3600 > covered && timed.status === 'satisfied'
                  ? ('unresolved' as const)
                  : timed.status,
            },
          },
        },
      ];
    }),
  ).flat();
}

type FallbackWindow = {
  readonly state: DcDesignOperatingCase & { readonly discharge_enabled?: boolean };
  readonly start_h: number;
  readonly end_h: number;
  readonly interval_id: string;
};

/** Only a loss of the same requested external source triggers this bounded
 * model. A deliberate source selection is an authored transition. The absent
 * delivery occupies real time in the existing mission rather than reducing its
 * demand or applying the inverter to the interruption interval. */
function automaticFallbackWindows<T extends FallbackWindow>(
  input: DcDesignInput,
  authored: readonly T[],
) {
  const result: T[] = [];
  let latched: NonNullable<NonNullable<T['state']['ac']>['automatic_fallback']> | undefined;
  let prior: T | undefined;
  for (const window of authored) {
    const state = window.state;
    const ac = state.ac;
    const requested = ac?.source;
    if (!ac || (requested !== 'shore' && requested !== 'generator')) {
      latched = undefined;
      result.push(window);
      prior = window;
      continue;
    }
    const transitions = (input.ac?.transitions ?? []).filter(
      (row) =>
        row.activation === 'automatic_on_source_loss' &&
        row.from === requested &&
        row.to === 'inverter' &&
        row.automatic_operation?.readiness === 'battery_and_inverter_ready' &&
        row.automatic_operation.restoration === 'explicit_selection' &&
        row.load_ids.length === ac.active_load_ids.length &&
        row.load_ids.every((id) => ac.active_load_ids.includes(id)),
    );
    const transition = transitions.length === 1 ? transitions[0] : undefined;
    const publishedBound = transition?.automatic_operation?.maximum_interruption_ms;
    const lost = ac.available_sources && !ac.available_sources.includes(requested);
    const previous = prior?.state.ac;
    const previouslyAvailable =
      previous?.source === requested && previous.available_sources?.includes(requested);
    const validBound =
      publishedBound !== undefined &&
      publishedBound > 0 &&
      window.start_h + publishedBound / 3_600_000 < window.end_h;
    if (
      !input.mission ||
      input.mission.repeat ||
      !transition ||
      !ac.available_sources ||
      state.discharge_enabled !== true ||
      ac.startup_load_id ||
      (latched && latched.transition_id !== transition.id)
    )
      latched = undefined;
    else if (!latched && lost && previouslyAvailable && validBound) {
      latched = {
        transition_id: transition.id,
        phase: 'inverter',
        triggered_h: window.start_h,
        interruption_ms: publishedBound,
        prior_available_sources: previous.available_sources!,
      };
      result.push({
        ...window,
        end_h: window.start_h + publishedBound / 3_600_000,
        state: {
          ...state,
          ac: {
            ...ac,
            source: 'off',
            active_load_ids: [],
            charge_enabled: false,
            automatic_fallback: { ...latched, phase: 'interruption' },
          },
        },
      });
    }
    if (latched) {
      const boundary = latched.triggered_h + latched.interruption_ms / 3_600_000;
      result.push({
        ...window,
        start_h: Math.max(window.start_h, boundary),
        state: {
          ...state,
          ac: { ...ac, source: 'inverter', charge_enabled: false, automatic_fallback: latched },
        },
      });
    } else result.push(window);
    prior = window;
  }
  return result;
}

type FittedOperation = ReturnType<typeof fittedDcOperation>;
type FittedPoint = ReturnType<FittedOperation>;
const batteryWatts = (point: FittedPoint) =>
  'battery_terminal_w' in point ? point.battery_terminal_w : undefined;

export interface MissionDispatchOptions {
  readonly fitted_operation?: FittedOperation;
  readonly inverter_power?: (point: DcDesignOperatingCase) => number;
  readonly coordinated_inverter_power?: (
    point: DcDesignOperatingCase,
  ) => NonNullable<DcDemandCase['ac']>['coordinated_inverters'];
  readonly charger_power?: (point: DcDesignOperatingCase) => number;

  readonly horizon_h?: number;
  readonly disable_charging?: boolean;
  readonly exclude_source?: (sourceId: string, point: DcDesignOperatingCase) => boolean;
  readonly normal_state?: (
    point: ReturnType<typeof operatingWindows>[number]['state'],
  ) => ReturnType<typeof operatingWindows>[number]['state'];
  readonly battery_limit: (point: DcDesignOperatingCase) => ReturnType<typeof missionBatteryLimit>;
}

export function proposeDcDispatch(
  input: DcDesignInput,
  volts: number,
  store: EnergyStore,
  sources: readonly DcSourceEquipment[],
  loadPower: (
    point: DcDesignOperatingCase,
    onUnavailable?: (cause: OperationalCause) => void,
  ) => number | undefined,
  storageStrings?: number,
  mission?: MissionDispatchOptions,
) {
  const assistTimed = usesCompletedPracticalAc(input) && !!input.ac?.power_assist;
  const windows = operatingWindows(input, mission?.horizon_h).map((window) => {
    const state = mission?.normal_state?.(window.state) ?? window.state;
    const causes: OperationalCause[] = [];
    const load_bus_w = loadPower(
      state,
      input.dispatch_diagnostic_basis ? (cause) => causes.push(cause) : undefined,
    );
    const activeStartup =
      state.scheduled_event && (state.ac?.source === 'inverter' || assistTimed)
        ? input.ac?.loads.find(({ id }) => id === state.scheduled_event?.load_id)?.startup
        : undefined;
    const timedBatteryOnly =
      activeStartup?.kind === 'event' && activeStartup.dc_supply?.contribution === 'battery_only';
    const capacity = sources.map(
      ({
        source,
        efficiency,
        output_max_w,
        solar_input_limit_w,
        solar_trackers,
        available_input_w,
      }) => {
        const resource =
          mission?.disable_charging || mission?.exclude_source?.(source.id, state)
            ? 0
            : (available_input_w?.(state) ?? sourceAvailability(input, source, state));
        const inputW =
          solar_input_limit_w === undefined
            ? resource
            : availablePvInputW(
                resource,
                Math.min(solar_input_limit_w, output_max_w / efficiency),
                solar_trackers ?? [],
              );
        return {
          available_input_w: inputW,
          // This service mode has separately evidenced battery response.
          // Connected DC generators retain their electrical fault inventory.
          available_output_w: timedBatteryOnly ? 0 : Math.min(inputW * efficiency, output_max_w),
          ...(solar_input_limit_w === undefined
            ? {}
            : {
                resource_input_w: resource,
                clipped_input_w: resource - inputW,
              }),
        };
      },
    );
    const available = capacity.reduce((sum, row) => sum + row.available_output_w, 0);
    const batteryLimit = mission?.battery_limit(state);
    const availableStorage =
      storageStrings === undefined
        ? undefined
        : (storageStrings - Math.min(storageStrings, state.unavailable_strings?.length ?? 0)) /
          storageStrings;
    const chargeLimit =
      state.charge_enabled === false || availableStorage === 0 ? 0 : state.requested_charge_a;
    const proposed =
      load_bus_w === undefined ? undefined : Math.min(available, load_bus_w + chargeLimit * volts);
    const slice: OperationalSlice = {
      start_h: window.start_h,
      end_h: window.end_h,
      ...(load_bus_w === undefined ? {} : { load_bus_w }),
      ...(proposed === undefined ? {} : { source_bus_w: proposed }),
      charge_limit_a: chargeLimit,
      ...(state.discharge_enabled === false || availableStorage === 0
        ? { discharge_enabled: false }
        : {}),
      ...(availableStorage === undefined ? {} : { available_storage_fraction: availableStorage }),
      ...(batteryLimit ? { maximum_discharge_bus_w: batteryLimit.maximum_bus_w } : {}),
      mandatory: 'satisfied',
      causes,
      trace: window.interval_id,
    };
    return {
      ...window,
      state,
      capacity,
      available,
      slice,
      batteryLimit,
      ...(activeStartup?.kind === 'event' && !timedBatteryOnly
        ? { timed_source_status: 'unresolved' as const }
        : {}),
    };
  });
  const dispatchAt = (capacity: (typeof windows)[number]['capacity'], output: number) =>
    sources.map(({ source, efficiency }, i): DcDesignSourceDispatch => {
      const available = capacity[i]!;
      const delivered_output_w = Math.min(available.available_output_w, output);
      output -= delivered_output_w;
      const delivered_input_w = delivered_output_w / efficiency;
      return {
        source_id: source.id,
        ...available,
        delivered_output_w,
        delivered_input_w,
        conversion_loss_w: delivered_input_w - delivered_output_w,
        curtailed_output_w: available.available_output_w - delivered_output_w,
      };
    });
  const bySlice = new Map(windows.map((window) => [window.slice, window]));
  const solved = new Map<number, { proof: FittedPoint; dispatch?: DcDesignSourceDispatch[] }>();
  const resolvePoint = (slice: OperationalSlice, time: number, storage: OperatingStoragePoint) => {
    const window = bySlice.get(slice)!;
    const load = slice.load_bus_w!;
    const limit = storage.charge_limit_a ?? slice.charge_limit_a!;
    const target = -volts * limit;
    const unitPower = mission?.coordinated_inverter_power?.(window.state);
    const solve = (dispatch: DcDesignSourceDispatch[]) =>
      mission!.fitted_operation!(
        {
          id: window.interval_id,
          hours: slice.end_h - slice.start_h,
          active_load_ids: window.state.active_load_ids,
          source_available_w: dispatch.reduce((sum, row) => sum + row.available_input_w, 0),
          requested_charge_a: limit,
          charge_output_w: dispatch.reduce((sum, row) => sum + row.delivered_output_w, 0),
          charger_input_w: dispatch.reduce((sum, row) => sum + row.delivered_input_w, 0),
          battery_current_a: 0,
          load_bus_w: load,
          source_dispatch: dispatch,
          ...(window.state.ac
            ? {
                ac: {
                  inverter_input_w: mission?.inverter_power?.(window.state) ?? 0,
                  ...(unitPower ? { coordinated_inverters: unitPower } : {}),
                  charger_output_w:
                    dispatch.find(({ source_id }) => source_id === 'ac-charger')
                      ?.delivered_output_w ??
                    mission?.charger_power?.(window.state) ??
                    0,
                } as NonNullable<import('./dc-system-design-contracts.js').DcDemandCase['ac']>,
              }
            : {}),
        },
        { unavailable_strings: window.state.unavailable_strings ?? [] },
      );
    let capacity = window.capacity;
    const evaluate = (output: number) => {
      const dispatch = dispatchAt(capacity, output);
      const proof = solve(dispatch);
      const sourceW = 'source_input_w' in proof ? proof.source_input_w : undefined;
      return {
        proof,
        dispatch: dispatch.map((row) => {
          const supplied = sourceW?.[row.source_id];
          return supplied === undefined
            ? row
            : {
                ...row,
                fitted_source_input_w: supplied,
                fitted_source_loss_w: Math.max(0, supplied - row.delivered_input_w),
              };
        }),
      };
    };
    let answer = evaluate(window.available);
    const exceedsResource = () =>
      answer.dispatch.some(
        (row) =>
          row.fitted_source_input_w !== undefined &&
          row.fitted_source_input_w > (row.resource_input_w ?? row.available_input_w) + 1e-9,
      );
    // Reserve the fitted sending-side loss observed at the larger trial
    // output. This monotonically reduces available terminal dispatch. The
    // bounded loop handles several independent source paths in one interval.
    for (let cycle = 0; cycle < 12 && exceedsResource(); cycle++) {
      capacity = capacity.map((row, i) => {
        const inputW = answer.dispatch[i]?.fitted_source_input_w;
        if (inputW === undefined || inputW <= (row.resource_input_w ?? row.available_input_w))
          return row;
        const delivery = answer.dispatch[i]!;
        const allowance = Math.max(
          0,
          (row.resource_input_w ?? row.available_input_w) - (inputW - delivery.delivered_input_w),
        );
        return {
          ...row,
          available_output_w: Math.min(row.available_output_w, allowance * sources[i]!.efficiency),
        };
      });
      answer = evaluate(capacity.reduce((sum, row) => sum + row.available_output_w, 0));
    }
    if (exceedsResource()) {
      solved.set(time, {
        proof: { status: 'unresolved', reason: 'fitted_source_dispatch_did_not_converge' },
      });
      return {};
    }
    const initial = answer.proof;
    const initialBattery = batteryWatts(initial);
    if (initialBattery !== undefined && initialBattery < target) {
      let lo = 0;
      let hi = capacity.reduce((sum, row) => sum + row.available_output_w, 0);
      // With fixed priority and a bounded radial solution, use the lower
      // dispatch bracket so the terminal charge limit cannot be exceeded.
      // 40 binary divisions bound output resolution relative to available W.
      answer = evaluate(lo);
      for (let n = 0; n < 40; n++) {
        const mid = (lo + hi) / 2;
        const candidate = evaluate(mid);
        const candidateBattery = batteryWatts(candidate.proof);
        if (candidateBattery === undefined) {
          answer = candidate;
          break;
        }
        if (candidateBattery < target) hi = mid;
        else {
          lo = mid;
          answer = candidate;
        }
      }
    }
    const battery = batteryWatts(answer.proof);
    if (battery === undefined) {
      solved.set(time, { proof: answer.proof });
      return {};
    }
    solved.set(time, answer);
    const source_w = answer.dispatch.reduce((sum, row) => sum + row.delivered_output_w, 0);
    return { source_bus_w: source_w, load_bus_w: Math.max(0, source_w + battery) };
  };
  const simulation = simulateEnergyTrajectory(
    windows.map((window) => window.slice),
    store,
    mission?.fitted_operation ? resolvePoint : undefined,
  );
  const missingWindows = windows.filter(
    ({ slice }) => slice.load_bus_w === undefined || slice.source_bus_w === undefined,
  );
  const diagnosed = missingWindows.flatMap(({ slice }) => slice.causes);
  // Keep unrelated storage and acceptance causes. Only replace the generic
  // window diagnostic if each missing window has its originating route cause.
  const trajectory =
    !simulation.complete &&
    diagnosed.length &&
    missingWindows.every(({ slice }) => slice.causes.length)
      ? {
          ...simulation,
          causes: [
            ...diagnosed,
            ...simulation.causes.filter(
              ({ input }) => input !== 'complete_demand_and_source_windows',
            ),
          ],
        }
      : simulation;
  const usableWh =
    store.nominal_wh === undefined || store.usable_fraction === undefined
      ? undefined
      : store.nominal_wh * store.usable_fraction;
  const settings = input.charging_control;
  const control: ChargingControlPlan | undefined = settings && {
    version: settings.version,
    bank_id: 'storage',
    assumption_id: settings.assumption_id,
    coordination: settings.coordination,
    load_step_response: settings.load_step_response,
    bms_response: settings.bms_response,
    sources: sources.flatMap(({ source }) =>
      source.regulation ? [{ source_id: source.id, ...source.regulation }] : [],
    ),
    intervals: [],
  };

  let windowIndex = 0;
  return {
    trajectory,
    windows: trajectory.steps.map((step, index) => {
      while (windows[windowIndex]!.end_h <= step.start_h && windowIndex + 1 < windows.length)
        windowIndex++;
      const window = windows[windowIndex]!;
      const hours = step.end_h - step.start_h;
      const lossOperation = solved.get(step.start_h);
      const load = lossOperation?.dispatch ? step.demand_wh / hours : window.slice.load_bus_w!;
      const servedLoad = step.unserved_wh > 0 ? step.delivered_wh / hours : load;
      const initialWh =
        step.starting_wh ??
        (index === 0 && 'initial_wh' in trajectory
          ? trajectory.initial_wh
          : trajectory.steps[index - 1]?.ending_wh);
      const accessibleWh = step.accessible_capacity_wh ?? usableWh;
      const band =
        accessibleWh !== undefined && initialWh !== undefined
          ? store.acceptance?.find(
              (candidate) =>
                initialWh >= accessibleWh * candidate.lower_soc &&
                initialWh < accessibleWh * candidate.upper_soc,
            )
          : undefined;
      const chargeAcceptance =
        accessibleWh !== undefined &&
        initialWh !== undefined &&
        store.maximum_soc !== undefined &&
        initialWh >= accessibleWh * store.maximum_soc
          ? 0
          : band
            ? Math.min(window.slice.charge_limit_a!, band.max_current_a)
            : undefined;
      // Use the modeled acceptance as the independent limit. Its finite
      // confirmation comes from the trajectory and must not be inferred from
      // the commanded dispatch when sources cannot meet a charge objective.
      const limit = chargeAcceptance ?? window.slice.charge_limit_a!;
      // Dispatch generation actually consumed at this SOC, then allocate it
      // to explicit controller priorities. Availability is never a command.
      // Reprojecting energy to power after an SOC split can round above
      // the exact bus setpoint. Retain the independently authorized load
      // plus acceptance ceiling for the integrated dispatcher.
      const busCeiling = input.ac ? servedLoad + volts * limit : Number.POSITIVE_INFINITY;
      const remaining = Math.min(
        window.available,
        (step.generation_wh - step.curtailed_wh) / hours,
        busCeiling,
      );
      const dispatch = lossOperation?.dispatch ?? dispatchAt(window.capacity, remaining);
      const output = Math.min(
        lossOperation?.dispatch ? Infinity : busCeiling,
        dispatch.reduce((sum, source) => sum + source.delivered_output_w, 0),
      );
      const charge = evaluateChargingBus({
        bus_voltage_v: volts,
        source_available_w: window.available,
        source_dispatched_w: output,
        load_bus_w: servedLoad,
        battery_current_limit_a: limit,
        ...(input.ac ? { computed_bus_setpoint: true } : {}),
        ...(window.state.charge_enabled === undefined
          ? {}
          : { charge_enabled: window.state.charge_enabled }),
        ...(control ? { control } : {}),
        active_source_ids: dispatch
          .filter((row) => row.available_output_w > 0)
          .map((row) => row.source_id),
      });
      return {
        point: { ...window.state, id: 'operating-point-' + (index + 1), hours },
        ...(input.storage.operation &&
        initialWh !== undefined &&
        accessibleWh !== undefined &&
        accessibleWh > 0
          ? {
              memberDischarge: {
                assumption_id:
                  input.storage.assembly?.assumption_id ?? input.installation.assumption_id,
                ...(input.storage.operation.cell_temperature_c === undefined
                  ? {}
                  : { cell_temperature_c: input.storage.operation.cell_temperature_c }),
                soc: {
                  min: Math.min(initialWh, step.ending_wh) / accessibleWh,
                  max: Math.max(initialWh, step.ending_wh) / accessibleWh,
                },
                ...(input.storage.operation.bms_discharge_permission === undefined
                  ? {}
                  : { bms_discharge_permission: input.storage.operation.bms_discharge_permission }),
              },
            }
          : {}),
        ...(usesCurrentAc(input) &&
        (window.state.ac?.source === 'inverter' || assistTimed) &&
        window.state.ac?.startup_load_id &&
        input.storage.operation &&
        initialWh !== undefined &&
        accessibleWh !== undefined
          ? {
              startupStorage: {
                starting_wh: initialWh,
                ending_wh: step.ending_wh,
                accessible_capacity_wh: accessibleWh,
                reserve_wh:
                  trajectory.complete && store.reserve_basis === 'full_usable_storage'
                    ? trajectory.reserve_wh
                    : accessibleWh * input.storage.minimum_soc,
                discharge_efficiency: input.storage.discharge_efficiency,
                ...(input.storage.operation.cell_temperature_c === undefined
                  ? {}
                  : { cell_temperature_c: input.storage.operation.cell_temperature_c }),
                ...(input.storage.operation.bms_discharge_permission === undefined
                  ? {}
                  : { bms_discharge_permission: input.storage.operation.bms_discharge_permission }),
                ...(input.storage.operation.member_discharge_observations === undefined
                  ? {}
                  : {
                      member_discharge_observations:
                        input.storage.operation.member_discharge_observations,
                    }),
              },
            }
          : {}),
        interval_id: window.interval_id,
        start_h: step.start_h,
        end_h: step.end_h,
        dispatch,
        charge,
        chargeLimit: limit,
        load,
        ...(lossOperation ? { unfitted_load_w: window.slice.load_bus_w! } : {}),
        servedLoad,
        output,
        unserved_wh: step.unserved_wh,
        available_storage_fraction: window.slice.available_storage_fraction,
        discharge_enabled: window.slice.discharge_enabled,
        ...(window.batteryLimit ? { battery_limit: window.batteryLimit } : {}),
        charge_shortfall:
          !mission &&
          window.available > 0 &&
          chargeAcceptance !== undefined &&
          // In an AC outage a partially available DC source can offset
          // inverter duty while the battery supplies the remaining load.
          // A zero requested charge current makes no charging claim.
          (input.ac === undefined || chargeAcceptance > 0) &&
          window.available < load + chargeAcceptance * volts,
        ...(lossOperation ? { fitted_operation: lossOperation.proof } : {}),
        dispatch_status:
          window.state.scheduled_event?.status === 'blocked' ||
          lossOperation?.proof.status === 'blocked' ||
          sources.some((source) => source.operating_status === 'blocked') ||
          (window.state.discharge_enabled === false && load > output) ||
          (window.batteryLimit?.status === 'blocked' && load > output) ||
          (window.batteryLimit?.status === 'satisfied' &&
            load - window.available > window.batteryLimit.maximum_bus_w &&
            (window.batteryLimit.timed_circuit_evidence_holds_below_w === undefined ||
              load - window.available > window.batteryLimit.timed_circuit_evidence_holds_below_w) &&
            step.unserved_wh > 0)
            ? ('blocked' as const)
            : window.timed_source_status === 'unresolved' ||
                window.state.scheduled_event?.status === 'unresolved' ||
                lossOperation?.proof.status === 'unresolved' ||
                (window.batteryLimit?.status === 'unresolved' && load > output) ||
                (window.batteryLimit?.timed_circuit_evidence_holds_below_w !== undefined &&
                  load - window.available > window.batteryLimit.maximum_bus_w &&
                  step.unserved_wh > 0) ||
                sources.some((source) => source.operating_status === 'unresolved') ||
                (control &&
                  control.coordination !== 'battery_current_feedback' &&
                  sources.length > 1)
              ? ('unresolved' as const)
              : ('satisfied' as const),
      };
    }),
  };
}
