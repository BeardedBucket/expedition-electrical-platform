import {
  capabilityAllowsPathParticipants,
  type ComponentLibraryRecord,
} from './component-library.js';
import { directionalDcRating } from './directional-dc-conversion.js';
import type {
  EngineeringCalculation,
  EngineeringCheck,
  PvInstallation,
} from './engineering-envelope.js';
import type { PvControllerLimits } from './engineering-profile.js';

export interface PvTrackerOperatingCapacity {
  readonly tracker_id: string;
  readonly reference_w: number;
  readonly maximum_w: number;
}

interface PvControllerOperating {
  readonly status: 'satisfied' | 'unresolved' | 'blocked';
  readonly trackers: readonly PvTrackerOperatingCapacity[];
  readonly efficiency?: number;
  readonly input_limit_w?: number;
}

const maximum = (value: number | { max: number } | undefined | null) =>
  typeof value === 'number' ? value : value?.max;

const range = (value: number | { min: number; max: number } | undefined | null) =>
  typeof value === 'number' ? { min: value, max: value } : (value ?? undefined);

export function exactPvInputChecks(
  controller: ComponentLibraryRecord,
  string: PvInstallation['strings'][number],
  checks: readonly EngineeringCheck[],
  calculations: readonly EngineeringCalculation[],
  dropV = 0,
): EngineeringCheck[] {
  const port = controller.ports?.find((row) => row.id === string.terminal_id);
  const paths = controller.power_paths?.filter(
    (candidate) =>
      candidate.from_port === string.terminal_id &&
      controller.capabilities?.some(
        (capability) =>
          capability.id === candidate.capability_id &&
          capability.type === 'solar_energy_conversion',
      ),
  );
  const path = paths?.length === 1 ? paths[0] : undefined;
  const rating = directionalDcRating(controller, path);
  const capability = controller.capabilities?.find((row) => row.id === path?.capability_id);
  const limits = port?.pv_input_limits;
  const source =
    limits &&
    controller.source_refs?.some(
      (ref) =>
        ref.id === limits.source_ref_id &&
        typeof ref.content_hash === 'string' &&
        /^sha256:[a-f0-9]{64}$/.test(ref.content_hash),
    )
      ? limits
      : undefined;
  const current = (code: string) =>
    checks.find((row) => row.code === code && row.subject === string.terminal_id);
  const tracker = (code: string) =>
    checks.find((row) => row.code === code && row.subject === string.tracker_id);
  const calc = (suffix: string) =>
    calculations.find((row) => row.id === string.tracker_id + '.' + suffix);
  const lowers = ['cold_vmp', 'hot_vmp', 'start_vmp', 'restart_vmp'].map(calc);
  const uppers = ['cold_vmp_upper', 'hot_vmp_upper', 'start_vmp_upper', 'restart_vmp_upper'].map(
    calc,
  );
  const low = lowers.every(Boolean)
    ? Math.min(...lowers.map((row) => row!.value)) - dropV
    : undefined;
  const high = uppers.every(Boolean) ? Math.max(...uppers.map((row) => row!.value)) : undefined;
  const working = range(port?.voltage_v);
  const withinWindow = (rating: { min: number; max: number } | undefined) =>
    rating && low !== undefined && high !== undefined
      ? low >= rating.min && high <= rating.max
      : undefined;
  const isc = current('terminal_short_circuit_current');
  const imp = current('terminal_operating_current');
  const voc = tracker('absolute_cold_voc');
  const atMost = (value: number | undefined, limit: number | undefined) =>
    value === undefined || limit === undefined ? undefined : value <= limit;
  const check = (
    code: string,
    explanation: string,
    valid: boolean | undefined,
    evidence_ids: readonly string[],
  ): EngineeringCheck => ({
    code,
    subject: string.terminal_id,
    status: valid === undefined ? 'UNRESOLVED' : valid ? 'ELIGIBLE' : 'BLOCKED',
    explanation,
    evidence_ids: [...new Set(evidence_ids)],
    assumptions: [],
  });
  const pathFacts = rating ? [rating.source_ref_id] : [];
  const inputFacts = source ? [source.source_ref_id] : [];
  const windowFacts = [...lowers, ...uppers].flatMap((row) => row?.evidence_ids ?? []);
  return [
    check(
      'exact_input_applicability',
      'Exact path participants and any port conditions must be supported.',
      port && path && capability && !port.constraints?.length
        ? port.domain === 'dc' &&
            port.direction === 'input' &&
            capabilityAllowsPathParticipants(capability, path)
        : undefined,
      [...inputFacts, ...pathFacts],
    ),
    check(
      'exact_input_port_window',
      'The exact port must cover the operating envelope at the fitted input.',
      withinWindow(working),
      [...windowFacts, ...inputFacts],
    ),
    check(
      'exact_input_path_window',
      'The exact conversion path must cover the operating envelope at the fitted input.',
      withinWindow(rating?.input_voltage_v),
      [...windowFacts, ...pathFacts],
    ),
    check(
      'exact_input_absolute_voc',
      'Cold open-circuit voltage must fit the physical input absolute limit.',
      atMost(voc?.actual, source?.maximum_open_circuit_v),
      [...(voc?.evidence_ids ?? []), ...inputFacts],
    ),
    check(
      'exact_input_short_circuit',
      'The selected physical input must tolerate the available short-circuit current.',
      atMost(isc?.actual, source?.maximum_short_circuit_a),
      [...(isc?.evidence_ids ?? []), ...inputFacts],
    ),
    check(
      'exact_input_operating_current',
      'The attached array must fit the exact input operating-current limit.',
      atMost(imp?.actual, maximum(port?.current_a)),
      [...(imp?.evidence_ids ?? []), ...inputFacts],
    ),
    check(
      'exact_path_operating_current',
      'Power clipping supplies no permission to exceed the conversion path current limit.',
      atMost(imp?.actual, rating?.maximum_input_a),
      [...(imp?.evidence_ids ?? []), ...pathFacts],
    ),
  ];
}

/** The bounded producer uses one regulated output with identical efficiency on
 * each explicitly selected solar path. The limits for each input still apply
 * independently, and only the controller-wide rating supplies shared credit. */
export function pvControllerOperating(
  controller: ComponentLibraryRecord,
  profile: PvControllerLimits | undefined,
  pv: PvInstallation,
  checks: readonly EngineeringCheck[],
  volts: number,
  exact = false,
): PvControllerOperating {
  const groups = new Map<string, PvInstallation['strings']>();
  for (const string of pv.strings) {
    const group = groups.get(string.tracker_id) ?? [];
    group.push(string);
    groups.set(string.tracker_id, group);
  }
  const assigned = pv.strings.map((string) => {
    const paths = controller.power_paths?.filter(
      (path) =>
        path.from_port === string.terminal_id &&
        controller.capabilities?.some(
          (entry) => entry.id === path.capability_id && entry.type === 'solar_energy_conversion',
        ),
    );
    const path = paths?.length === 1 ? paths[0] : undefined;
    const rating = directionalDcRating(controller, path);
    const inputPort = controller.ports?.find((port) => port.id === string.terminal_id);
    return { string, path, rating, inputPort };
  });
  const incomplete = {
    status: 'unresolved' as const,
    trackers: [] as PvTrackerOperatingCapacity[],
  };
  if (
    !profile?.maximum_total_input_w ||
    !profile.output_clipping ||
    !assigned.length ||
    assigned.some(({ rating, inputPort, path }) => !rating || !inputPort || !path)
  )
    return incomplete;
  const efficiency = assigned[0]!.rating!.efficiency_fraction;
  const outputId = assigned[0]!.path!.to_port;
  const output = controller.ports?.find((port) => port.id === outputId);
  const outputA = maximum(output?.current_a);
  const outputW = maximum(output?.power_w);
  if (outputA === undefined || outputW === undefined || pv.battery_max_v === undefined)
    return incomplete;
  const batteryMaximum = pv.battery_max_v;
  const outputVoltage = range(output?.voltage_v);
  if (
    exact &&
    (!outputVoltage ||
      output?.constraints?.length ||
      assigned.some(({ inputPort }) => maximum(inputPort?.power_w) === undefined))
  )
    return incomplete;
  if (
    assigned.some(
      ({ rating, path }) =>
        rating!.efficiency_fraction !== efficiency || path!.to_port !== outputId,
    )
  )
    return incomplete;
  const open = [...groups.entries()].map(([tracker_id, strings]) => {
    const power = checks.find(
      (check) => check.code === 'conditional_pv_power' && check.subject === tracker_id,
    );
    const paths = assigned.filter((entry) => strings.includes(entry.string));
    if (power?.actual === undefined || power.limit === undefined) return;
    return {
      tracker_id,
      reference_w: power.actual,
      maximum_w: Math.min(
        power.limit,
        Math.min(
          ...paths.map(({ rating, inputPort }) => {
            const inputA = maximum(inputPort?.current_a);
            const portPower = maximum(inputPort?.power_w);
            return Math.min(
              rating!.maximum_input_w,
              portPower ?? Infinity,
              Math.min(inputA ?? Infinity, rating!.maximum_input_a) * rating!.input_voltage_v.min,
            );
          }),
        ) * (exact ? strings.length : 1),
      ),
    };
  });
  if (open.some((row) => row === undefined)) return incomplete;
  const trackers = open.filter((row) => row !== undefined);
  const outputLimit = Math.min(
    outputW,
    outputA * volts,
    ...assigned.flatMap(({ rating }) => [
      rating!.maximum_output_w,
      rating!.maximum_output_a * volts,
    ]),
  );
  const inputLimit = Math.min(profile.maximum_total_input_w.value, outputLimit / efficiency);
  const incompatible =
    (exact &&
      outputVoltage !== undefined &&
      (volts < outputVoltage.min || batteryMaximum > outputVoltage.max)) ||
    (exact &&
      trackers.some(
        (row) =>
          row.reference_w > row.maximum_w &&
          controller.engineering_profile?.trackers
            ?.find((tracker) => tracker.id === row.tracker_id)
            ?.power_limits?.find((limit) => limit.battery_nominal_v.value === volts)?.clipping !==
            'permitted',
      )) ||
    assigned.some(
      ({ rating }) =>
        rating!.mode !== 'charge' ||
        volts < rating!.output_voltage_v.min ||
        batteryMaximum < volts ||
        batteryMaximum > rating!.output_voltage_v.max,
    ) ||
    (!profile.output_clipping.value &&
      (trackers.some((tracker) => tracker.reference_w > tracker.maximum_w) ||
        trackers.reduce((sum, row) => sum + row.reference_w, 0) > inputLimit));
  return {
    status: incompatible ? ('blocked' as const) : ('satisfied' as const),
    trackers,
    efficiency,
    input_limit_w: inputLimit,
  };
}

export function availablePvInputW(
  resourceW: number,
  ceilingW: number,
  trackers: readonly Pick<PvTrackerOperatingCapacity, 'reference_w' | 'maximum_w'>[],
) {
  const reference = trackers.reduce((sum, tracker) => sum + tracker.reference_w, 0);
  if (!(reference > 0)) return 0;
  // The single homogeneous project resource fraction applies proportionally
  // before each tracker's own clipping. Unused headroom on an independent
  // tracker cannot absorb another tracker's PV input.
  return Math.min(
    ceilingW,
    trackers.reduce(
      (sum, tracker) =>
        sum + Math.min((resourceW * tracker.reference_w) / reference, tracker.maximum_w),
      0,
    ),
  );
}
