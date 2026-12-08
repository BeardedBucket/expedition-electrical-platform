import { circuitLegResistance, type ConductorLeg } from './installed-circuit.js';

export interface ParallelContactBounds {
  /** Resistance of both installed contacts on one physical leg, in ohms.
   * A common interval encloses either leg over its full service conditions. */
  readonly min_ohm: number;
  readonly max_ohm: number;
}

export interface ParallelSharingBasis {
  readonly resistance_assumption_id: string;
  /** Controlled thermal interval covering either physical leg in service. */
  readonly conductor_temperature_c?: { readonly min: number; readonly max: number };
  /** Cross-section, construction and routing of the characterized contact
   * and conductor system. The designer fills actual lengths and positions. */
  readonly conductor_profile?: {
    readonly area_mm2: number;
    readonly material: string;
    readonly insulation_type: string;
    readonly routing: string;
    readonly bundle_size: number;
  };
  readonly positive_contacts?: ParallelContactBounds;
  readonly negative_contacts?: ParallelContactBounds;
  /** Installation-specific demonstration of the selected port's latched
   * interruption, including wired detection of either open conductor. */
  readonly loss_of_leg_assumption_id?: string;
}

export interface FittedParallelSharing extends ParallelSharingBasis {
  readonly equipment_binding_id?: string;
  readonly aggregate_current_a: number;
  readonly sending_voltage_v: number;
  readonly maximum_drop_v: number;
  readonly ambient_c: number;
}

/** Joint project fault-loop bound. Source values are not added automatically.
 * Peak current is an upper bound at any one leg/terminal for the entire
 * clearing window, including current redistribution after first interruption. */
export interface SimultaneousDcFault {
  readonly assumption_id: string;
  readonly source_contributions: readonly {
    readonly source_endpoint_id: string;
    readonly prospective_a: { readonly min: number; readonly max: number };
  }[];
  readonly working_voltage_v: { readonly min: number; readonly max: number };
  readonly prospective_a: { readonly min: number; readonly max: number };
  readonly dc_time_constant_ms: number;
  readonly maximum_clearing_s: number;
}

export function appliesToParallelStock(
  leg: Omit<ConductorLeg, 'length_m'>,
  profile: ParallelSharingBasis['conductor_profile'],
) {
  return (
    !!profile &&
    profile.area_mm2 === leg.area_mm2 &&
    profile.material === leg.material &&
    profile.insulation_type === leg.insulation_type &&
    profile.routing === leg.thermal?.routing &&
    profile.bundle_size === leg.thermal?.bundle_size &&
    (leg.parallel_count ?? 1) === 1
  );
}

export function parallelPoleBounds(
  legs: readonly ConductorLeg[],
  contacts: ParallelContactBounds | undefined,
  temperatures: ParallelSharingBasis['conductor_temperature_c'],
  hasProjectBasis: (id: string) => boolean,
) {
  if (
    !contacts ||
    !temperatures ||
    contacts.min_ohm < 0 ||
    contacts.max_ohm < contacts.min_ohm ||
    temperatures.max < temperatures.min ||
    !legs.length ||
    legs.length > 2
  )
    return;
  const intervals = legs.map((leg) => {
    const a = circuitLegResistance(
      { ...leg, conductor_temperature_c: temperatures.min },
      hasProjectBasis,
    );
    const b = circuitLegResistance(
      { ...leg, conductor_temperature_c: temperatures.max },
      hasProjectBasis,
    );
    if (a === undefined || b === undefined) return;
    return { min: Math.min(a, b) + contacts.min_ohm, max: Math.max(a, b) + contacts.max_ohm };
  });
  const [first, second] = intervals;
  if (!first || (legs.length === 2 && !second)) return;
  if (!second)
    return { fractions: [1], maximum_equivalent_ohm: first.max, maximum_single_leg_ohm: first.max };
  return {
    fractions: [second.max / (first.min + second.max), first.max / (second.min + first.max)],
    maximum_equivalent_ohm: 1 / (1 / first.max + 1 / second.max),
    maximum_single_leg_ohm: Math.max(first.max, second.max),
  };
}
