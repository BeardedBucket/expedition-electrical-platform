import type { ComponentLibraryRecord } from './component-library.js';
import { directionalDcRating } from './directional-dc-conversion.js';
import type { EngineeringCheck, PvInstallation } from './engineering-envelope.js';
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

/** The bounded producer uses one regulated output with identical efficiency on
 * each explicitly selected solar path. The limits for each input still apply
 * independently, and only the controller-wide rating supplies shared credit. */
export function pvControllerOperating(
  controller: ComponentLibraryRecord,
  profile: PvControllerLimits | undefined,
  pv: PvInstallation,
  checks: readonly EngineeringCheck[],
  volts: number,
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
    !profile ||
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
        ...paths.map(({ rating, inputPort }) => {
          const inputA = maximum(inputPort?.current_a);
          const portPower = maximum(inputPort?.power_w);
          return Math.min(
            rating!.maximum_input_w,
            portPower ?? Infinity,
            Math.min(inputA ?? Infinity, rating!.maximum_input_a) * rating!.input_voltage_v.min,
          );
        }),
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
