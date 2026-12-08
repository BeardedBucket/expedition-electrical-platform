/** Project-owned operational intent. Product ratings still come from the single
 * engineering registry and exact bound records, never from these assumptions. */
import { validateChargingControl, type ChargingControlPlan } from './charging-control.js';

export interface OperationalPlan {
  version: 'operational-plan.v1' | 'operational-plan.v2';
  id: string;
  horizon_hours: number;
  assumption_ids: string[];
  context?: { timezone?: string; season?: string; resource_label?: string };
  /** v2 makes physical current regulation explicit. Historical v1 trajectory
   * assumptions retain their replay contract and cannot silently acquire this. */
  charging_control?: ChargingControlPlan;
  loads: {
    load_id: string;
    modes: {
      id: string;
      power_w?: number;
      apparent_power_va?: number;
      power_factor?: number;
      startup?: {
        power_w: number;
        apparent_power_va?: number;
        duration_s: number;
        recovery_s?: number;
        recovery_fraction?: number;
      };
    }[];
    intervals: { start_h: number; end_h: number; mode_id: string }[];
    repeat_hours?: number;
    default_mode_id?: string;
  }[];
  sources: {
    source_id: string;
    kind: 'solar' | 'vehicle' | 'shore' | 'generator';
    outside_windows: 'unavailable' | 'unknown';
    intervals: { start_h: number; end_h: number; input_power_w?: number; stc_fraction?: number }[];
    repeat_hours?: number;
    array_id?: string;
    derate_fraction?: number;
  }[];
  device_baselines: {
    role_id: string;
    domain_id?: string;
    power_w?: number;
    assumption_id: string;
  }[];
  battery?: {
    bank_id: string;
    initial_soc?: number;
    minimum_soc?: number;
    maximum_soc?: number;
    usable_fraction?: number;
    charge_efficiency?: number;
    discharge_efficiency?: number;
    acceptance?: { lower_soc: number; upper_soc: number; max_current_a: number }[];
  };
  exclusions?: { id: string; load_ids: string[]; maximum_active: number; assumption_id: string }[];
  goals: {
    id: string;
    kind: 'service' | 'no_charge_autonomy' | 'energy_neutral' | 'recharge';
    priority: 'mandatory' | 'preferred';
    start_h: number;
    end_h: number;
    target_soc?: number;
  }[];
}
export type ObjectiveAttainment = 'MET' | 'MET_WITH_CONDITIONS' | 'NOT_MET' | 'UNDETERMINED';
export interface OperationalCause {
  code:
    | 'source_authority_pending'
    | 'manufacturer_fact_missing'
    | 'manufacturer_fact_conflict'
    | 'installed_context_missing'
    | 'user_requirement_missing'
    | 'scenario_missing'
    | 'topology_missing'
    | 'engineering_capability_missing'
    | 'mandatory_mismatch';
  owner: 'manufacturer_review' | 'installer' | 'user' | 'engineering';
  subject: string;
  input: string;
  explanation: string;
}
export interface OperationalSlice {
  start_h: number;
  end_h: number;
  load_bus_w?: number;
  source_bus_w?: number;
  /** Project control ceiling at this interval, independent of a source rating. */
  charge_limit_a?: number;
  /** An explicit open battery branch cannot serve a load deficit. */
  discharge_enabled?: boolean;
  /** Independently qualified discharge power delivered to the modeled bus. */
  maximum_discharge_bus_w?: number;
  /** Fraction of known physical storage connected for dispatch in this window. */
  available_storage_fraction?: number;
  mandatory: 'satisfied' | 'blocked' | 'unresolved';
  causes: OperationalCause[];
  trace: unknown;
}
export interface EnergyStore {
  nominal_wh?: number;
  initial_soc?: number;
  minimum_soc?: number;
  maximum_soc?: number;
  usable_fraction?: number;
  charge_efficiency?: number;
  discharge_efficiency?: number;
  voltage_v?: number;
  /** Hold the configured absolute reserve across accessible-inventory changes. */
  reserve_basis?: 'full_usable_storage';
  acceptance?: NonNullable<OperationalPlan['battery']>['acceptance'];
}
export interface EnergyStep {
  start_h: number;
  end_h: number;
  demand_wh: number;
  generation_wh: number;
  delivered_wh: number;
  unserved_wh: number;
  curtailed_wh: number;
  storage_loss_wh: number;
  battery_delta_wh: number;
  /** Isolated capacity can withhold energy without consuming it. */
  excluded_storage_wh?: number;
  accessible_capacity_wh?: number;
  starting_wh?: number;
  ending_wh: number;
  conservation_error_wh: number;
  first_reserve_h?: number;
  /** Absolute project reserve shortfall introduced by this inventory state. */
  reserve_shortfall_wh?: number;
}
export interface OperationalAdequacy {
  version: 'operational-adequacy.v1';
  plan_id: string;
  scope: 'bounded-time-resolved-electrical-and-energy-model';
  evidence_authority: 'simulation_only' | 'canonical_or_withheld';
  mandatory: 'satisfied' | 'blocked' | 'unresolved';
  mathematical_completeness: 'complete' | 'incomplete';
  conditions: string[];
  causes: OperationalCause[];
  demand_bus_wh?: number;
  generation_bus_wh?: number;
  delivered_wh?: number;
  unserved_wh?: number;
  curtailed_wh?: number;
  storage_loss_wh?: number;
  initial_wh?: number;
  ending_wh?: number;
  minimum_wh?: number;
  reserve_wh?: number;
  ending_soc?: number;
  first_reserve_h?: number;
  slices: OperationalSlice[];
  trajectory: EnergyStep[];
  dispatched_checks: {
    start_h: number;
    end_h: number;
    mandatory: 'satisfied' | 'blocked' | 'unresolved';
    trace: unknown;
  }[];
  source_metrics: {
    source_id: string;
    start_h: number;
    end_h: number;
    kind: string;
    stc_w?: number;
    resource_input_w?: number;
    available_input_w?: number;
    uncapped_bus_w?: number;
    allocated_bus_w?: number;
    linear_bus_wh_per_stc_w?: number;
    clipped: boolean;
  }[];
  capability_bounds: {
    instance_id: string;
    start_h: number;
    end_h: number;
    check_id: string;
    unit: 'W' | 'A' | 'VA';
    actual?: number;
    qualified_limit?: number;
    truth: string;
    fact_ids: string[];
  }[];
  goals: {
    id: string;
    priority: 'mandatory' | 'preferred';
    kind: string;
    no_charge_battery_checks?: import('./engineering-functions.js').FunctionalEngineeringResult;
    model_attainment: ObjectiveAttainment;
    attainment: ObjectiveAttainment;
    required_usable_wh?: number;
    available_usable_wh?: number;
    shortfall_wh?: number;
    attainable_no_charge_hours?: number;
    target_soc?: number;
    ending_soc?: number;
    supplemental_bus_wh?: number;
    conditional_minimum_stc_w?: number;
    explanation: string;
  }[];
  remedies: {
    kind:
      | 'additional_usable_storage'
      | 'reduce_demand'
      | 'supplemental_charging'
      | 'additional_pv'
      | 'reschedule_loads'
      | 'replace_bottleneck';
    value?: number;
    unit?: string;
    status: 'computed_requirement_not_a_verified_hardware_remedy';
    condition: string;
  }[];
}
// Event slicing retains exact schedule/startup boundaries. This is a CPU/artifact
// bound, not an electrical time step. Reject rather than silently truncate a plan.
// 512 boundaries accommodate bounded daily/weekly reference plans with explicit
// startup events; revisit from measured evaluation cost for larger planning jobs.
export const OPERATIONAL_EVENT_BOUND = 512;
const unique = (ids: string[]) => {
  if (new Set(ids).size !== ids.length) throw Error('Duplicate operational identity');
};
export function validateOperationalPlan(p: OperationalPlan): void {
  if (
    !['operational-plan.v1', 'operational-plan.v2'].includes(p.version) ||
    !Number.isFinite(p.horizon_hours) ||
    p.horizon_hours <= 0
  )
    throw Error('Invalid operational horizon/version');
  unique(p.loads.map((l) => l.load_id));
  unique(p.sources.map((s) => s.source_id));
  unique(p.goals.map((g) => g.id));
  unique(p.device_baselines.map((b) => b.role_id));
  if (p.charging_control) {
    if (p.version !== 'operational-plan.v2' || p.charging_control.bank_id !== p.battery?.bank_id)
      throw Error('Charging control requires the exact v2 operational bank');
    validateChargingControl(
      p.charging_control,
      p.horizon_hours,
      p.sources.map((s) => s.source_id),
    );
  }
  for (const rows of [...p.loads, ...p.sources]) {
    if (
      rows.repeat_hours !== undefined &&
      (!(rows.repeat_hours > 0) || !Number.isFinite(rows.repeat_hours))
    )
      throw Error('Invalid repeat period');
    const ordered = [...rows.intervals].sort((a, b) => a.start_h - b.start_h);
    for (const [i, s] of ordered.entries())
      if (
        !Number.isFinite(s.start_h) ||
        !Number.isFinite(s.end_h) ||
        s.start_h < 0 ||
        s.end_h <= s.start_h ||
        s.end_h > (rows.repeat_hours ?? p.horizon_hours) ||
        (i > 0 && s.start_h < ordered[i - 1]!.end_h)
      )
        throw Error('Overlapping or invalid operational window');
  }
  for (const l of p.loads) {
    unique(l.modes.map((m) => m.id));
    for (const s of l.intervals)
      if (!l.modes.some((m) => m.id === s.mode_id)) throw Error('Missing declared mode');
    if (l.default_mode_id && !l.modes.some((m) => m.id === l.default_mode_id))
      throw Error('Missing default mode');
    for (const m of l.modes) {
      for (const n of [
        m.power_w,
        m.apparent_power_va,
        m.startup?.power_w,
        m.startup?.apparent_power_va,
      ])
        if (n !== undefined && (!Number.isFinite(n) || n < 0))
          throw Error('Invalid negative/nonfinite operational power');
      if (m.power_factor !== undefined && (!(m.power_factor > 0) || m.power_factor > 1))
        throw Error('Invalid power factor');
      if (
        m.startup &&
        (!(m.startup.duration_s > 0) ||
          m.startup.duration_s / 3600 > (l.repeat_hours ?? p.horizon_hours))
      )
        throw Error('Invalid startup duration');
      if (
        m.startup &&
        ((m.startup.recovery_s !== undefined &&
          (!Number.isFinite(m.startup.recovery_s) || m.startup.recovery_s < 0)) ||
          (m.startup.recovery_fraction !== undefined &&
            (!Number.isFinite(m.startup.recovery_fraction) ||
              m.startup.recovery_fraction < 0 ||
              m.startup.recovery_fraction > 1)) ||
          l.intervals.some(
            (w) => w.mode_id === m.id && m.startup!.duration_s / 3600 > w.end_h - w.start_h,
          ))
      )
        throw Error('Invalid startup recovery or truncated startup window');
      if (
        m.power_w !== undefined &&
        m.apparent_power_va !== undefined &&
        m.power_factor !== undefined &&
        Math.abs(m.power_w - m.apparent_power_va * m.power_factor) >
          Number.EPSILON * Math.max(1, m.power_w)
      )
        throw Error('AC W/VA/PF disagreement');
    }
  }
  for (const s of p.sources) {
    for (const w of s.intervals) {
      if (
        w.input_power_w !== undefined &&
        (!Number.isFinite(w.input_power_w) || w.input_power_w < 0)
      )
        throw Error('Invalid source power');
      if (w.stc_fraction !== undefined && (!Number.isFinite(w.stc_fraction) || w.stc_fraction < 0))
        throw Error('Invalid solar fraction');
      if (w.stc_fraction !== undefined && w.input_power_w !== undefined)
        throw Error('Competing resource definitions');
    }
    if (s.derate_fraction !== undefined && (!(s.derate_fraction >= 0) || s.derate_fraction > 1))
      throw Error('Invalid source derate');
  }
  for (const b of p.device_baselines)
    if (b.power_w !== undefined && (!Number.isFinite(b.power_w) || b.power_w < 0))
      throw Error('Invalid idle demand');
  if (p.battery) {
    for (const [key, n] of Object.entries(p.battery))
      if (typeof n === 'number' && (!Number.isFinite(n) || n < 0 || n > 1))
        throw Error('Invalid battery fraction ' + key);
    const b = p.battery;
    if (
      b.minimum_soc !== undefined &&
      b.maximum_soc !== undefined &&
      b.minimum_soc >= b.maximum_soc
    )
      throw Error('Invalid SOC window');
    if (b.initial_soc !== undefined && b.minimum_soc !== undefined && b.initial_soc < b.minimum_soc)
      throw Error('Initial SOC below reserve');
    if (b.initial_soc !== undefined && b.maximum_soc !== undefined && b.initial_soc > b.maximum_soc)
      throw Error('Initial SOC above ceiling');
    for (const n of [b.charge_efficiency, b.discharge_efficiency, b.usable_fraction])
      if (n === 0) throw Error('Zero battery effectiveness');
    const a = [...(b.acceptance ?? [])].sort((x, y) => x.lower_soc - y.lower_soc);
    for (const [i, r] of a.entries())
      if (
        ![r.lower_soc, r.upper_soc].every(Number.isFinite) ||
        r.lower_soc < 0 ||
        r.upper_soc > 1 ||
        r.lower_soc >= r.upper_soc ||
        r.max_current_a < 0 ||
        !Number.isFinite(r.max_current_a) ||
        (i && r.lower_soc < a[i - 1]!.upper_soc)
      )
        throw Error('Invalid SOC charge-acceptance bands');
  }
  for (const e of p.exclusions ?? []) {
    unique(e.load_ids);
    if (
      !Number.isSafeInteger(e.maximum_active) ||
      e.maximum_active < 1 ||
      e.load_ids.some((id) => !p.loads.some((l) => l.load_id === id))
    )
      throw Error('Invalid exclusivity declaration');
  }
  for (const g of p.goals)
    if (
      ![g.start_h, g.end_h, ...(g.target_soc === undefined ? [] : [g.target_soc])].every(
        Number.isFinite,
      ) ||
      g.start_h < 0 ||
      g.end_h > p.horizon_hours ||
      g.end_h <= g.start_h ||
      (g.target_soc !== undefined && (g.target_soc < 0 || g.target_soc > 1))
    )
      throw Error('Invalid objective window');
  operationalBoundaries(p);
}
export function operationalBoundaries(p: OperationalPlan): number[] {
  const points = new Set<number>([0, p.horizon_hours]);
  const add = (n: number) => {
    if (n >= 0 && n <= p.horizon_hours) points.add(n);
    if (points.size > OPERATIONAL_EVENT_BOUND)
      throw Error('Operational event budget exceeded; no truncation');
  };
  for (const x of [...p.loads, ...p.sources]) {
    if (!x.intervals.length) continue;
    let cycle = 0,
      repetitions = 0;
    do {
      // Reuse the documented event CPU bound for repetition work as well:
      // floating-point collapsed boundaries must not evade the trace budget.
      if (++repetitions > OPERATIONAL_EVENT_BOUND)
        throw Error('Operational repetition budget exceeded; no truncation');
      for (const s of x.intervals) {
        add(cycle + s.start_h);
        add(cycle + s.end_h);
        if ('modes' in x) {
          const mode = x.modes.find((m) => m.id === (s as { mode_id: string }).mode_id);
          if (mode?.startup) add(cycle + s.start_h + mode.startup.duration_s / 3600);
        }
      }
      cycle += x.repeat_hours ?? p.horizon_hours;
    } while (cycle < p.horizon_hours);
  }
  for (const g of p.goals) {
    add(g.start_h);
    add(g.end_h);
  }
  for (const state of p.charging_control?.intervals ?? []) {
    add(state.start_h);
    add(state.end_h);
  }
  return [...points].sort((a, b) => a - b);
}
export function operationalLoadMode(l: OperationalPlan['loads'][number], t: number) {
  const local = l.repeat_hours === undefined ? t : t % l.repeat_hours;
  const interval = l.intervals.find((s) => local >= s.start_h && local < s.end_h),
    m = l.modes.find((m) => m.id === (interval?.mode_id ?? l.default_mode_id));
  const starting = !!(
    m?.startup &&
    interval &&
    local - interval.start_h < m.startup.duration_s / 3600
  );
  return {
    mode: m,
    power_w: starting ? m?.startup?.power_w : m?.power_w,
    apparent_power_va: starting ? m?.startup?.apparent_power_va : m?.apparent_power_va,
    starting,
    ...(interval
      ? {
          started_at_h: t - local + interval.start_h,
          startup_end_h: t - local + interval.start_h + (m?.startup?.duration_s ?? 0) / 3600,
        }
      : {}),
  };
}
export function deriveOperationalNeeds(p: OperationalPlan) {
  validateOperationalPlan(p);
  const times = operationalBoundaries(p);
  let wh = 0,
    peak = 0,
    complete = true;
  const coincidence: { start_h: number; end_h: number; watts?: number; active_ids: string[] }[] =
    [];
  for (let i = 0; i < times.length - 1; i++) {
    const a = times[i]!,
      b = times[i + 1]!,
      loads = p.loads.map((l) => ({ id: l.load_id, ...operationalLoadMode(l, (a + b) / 2) }));
    const known = loads.every((l) => l.power_w !== undefined),
      w = known ? loads.reduce((n, l) => n + l.power_w!, 0) : undefined;
    if (w === undefined) complete = false;
    else {
      wh += w * (b - a);
      peak = Math.max(peak, w);
    }
    coincidence.push({
      start_h: a,
      end_h: b,
      ...(w === undefined ? {} : { watts: w }),
      active_ids: loads.filter((l) => (l.power_w ?? 0) > 0).map((l) => l.id),
    });
  }
  return {
    version: 'operational-needs.v1',
    basis: 'delivered_load_lower_bound_before_path_and_storage_losses',
    complete,
    ...(complete ? { delivered_energy_wh: wh, maximum_coincident_w: peak } : {}),
    coincidence,
    goals: p.goals,
  };
}
/** Exact piecewise-constant bus balance. SOC boundaries are solved analytically,
 * not stepped/rounded to an arbitrary minute. Losses live on the storage side;
 * source-to-load offset is applied once before charge/discharge efficiency. */
export interface OperatingStoragePoint {
  readonly energy_wh: number;
  readonly capacity_wh: number;
  readonly reserve_wh: number;
  readonly ceiling_wh: number;
  readonly charge_limit_a: number | undefined;
}

export function simulateEnergyTrajectory(
  slices: readonly OperationalSlice[],
  store: EnergyStore,
  resolveBus?: (
    slice: OperationalSlice,
    start_h: number,
    storage: OperatingStoragePoint,
  ) => Pick<OperationalSlice, 'load_bus_w' | 'source_bus_w'>,
) {
  for (const k of ['nominal_wh', 'voltage_v'] as const)
    if (store[k] !== undefined && (!(store[k]! > 0) || !Number.isFinite(store[k])))
      throw Error('Invalid storage magnitude');
  for (const k of [
    'initial_soc',
    'minimum_soc',
    'maximum_soc',
    'usable_fraction',
    'charge_efficiency',
    'discharge_efficiency',
  ] as const)
    if (store[k] !== undefined && (!Number.isFinite(store[k]) || store[k]! < 0 || store[k]! > 1))
      throw Error('Invalid storage fraction');
  if (
    store.usable_fraction === 0 ||
    store.charge_efficiency === 0 ||
    store.discharge_efficiency === 0
  )
    throw Error('Invalid zero storage effectiveness');
  for (const s of slices)
    if (
      !(s.end_h > s.start_h) ||
      (s.available_storage_fraction !== undefined &&
        (!Number.isFinite(s.available_storage_fraction) ||
          s.available_storage_fraction < 0 ||
          s.available_storage_fraction > 1)) ||
      [s.load_bus_w, s.source_bus_w, s.charge_limit_a, s.maximum_discharge_bus_w].some(
        (w) => w !== undefined && (!Number.isFinite(w) || w < 0),
      )
    )
      throw Error('Invalid trajectory power/time');
  if (
    store.minimum_soc !== undefined &&
    store.maximum_soc !== undefined &&
    store.minimum_soc >= store.maximum_soc
  )
    throw Error('Invalid reserve window');
  if (
    store.initial_soc !== undefined &&
    ((store.minimum_soc !== undefined && store.initial_soc < store.minimum_soc) ||
      (store.maximum_soc !== undefined && store.initial_soc > store.maximum_soc))
  )
    throw Error('Initial SOC outside permitted window');
  for (let i = 1; i < slices.length; i++)
    if (slices[i]!.start_h !== slices[i - 1]!.end_h)
      throw Error('Trajectory windows must be ordered and contiguous');
  const bands = [...(store.acceptance ?? [])].sort((a, b) => a.lower_soc - b.lower_soc);
  for (const [i, b] of bands.entries())
    if (
      ![b.lower_soc, b.upper_soc, b.max_current_a].every(Number.isFinite) ||
      b.lower_soc < 0 ||
      b.upper_soc > 1 ||
      b.lower_soc >= b.upper_soc ||
      b.max_current_a < 0 ||
      (i > 0 && b.lower_soc < bands[i - 1]!.upper_soc)
    )
      throw Error('Invalid charge-acceptance trajectory bands');
  const causes: OperationalCause[] = [];
  const missing = (input: string) =>
    causes.push({
      code: 'scenario_missing',
      owner: 'user',
      subject: 'storage',
      input,
      explanation:
        'Explicit storage/SOC/efficiency input is required; no full-SOC, zero-reserve or unity-efficiency fallback',
    });
  for (const k of [
    'nominal_wh',
    'initial_soc',
    'minimum_soc',
    'maximum_soc',
    'usable_fraction',
  ] as const)
    if (store[k] === undefined) missing(k);
  if (slices.some((s) => s.load_bus_w === undefined || s.source_bus_w === undefined))
    missing('complete_demand_and_source_windows');
  if (
    slices.some(
      (s) =>
        s.discharge_enabled !== false &&
        s.load_bus_w !== undefined &&
        s.source_bus_w !== undefined &&
        s.load_bus_w > s.source_bus_w,
    ) &&
    store.discharge_efficiency === undefined
  )
    missing('discharge_efficiency');
  if (
    slices.some(
      (s) =>
        s.load_bus_w !== undefined && s.source_bus_w !== undefined && s.source_bus_w > s.load_bus_w,
    ) &&
    (store.charge_efficiency === undefined || !store.acceptance || store.voltage_v === undefined)
  )
    missing('charge_efficiency_and_acceptance');
  if (causes.length) return { complete: false as const, causes, steps: [] as EnergyStep[] };
  const totalCapacity = store.nominal_wh! * store.usable_fraction!;
  let capacity = totalCapacity * (slices[0]?.available_storage_fraction ?? 1);
  let energy = capacity * store.initial_soc!,
    minEnergy = energy;
  const initial = energy,
    steps: EnergyStep[] = [];
  let firstReserve: number | undefined;
  let firstReserveViolation: number | undefined;
  const absoluteReserve =
    store.reserve_basis === 'full_usable_storage' ? totalCapacity * store.minimum_soc! : undefined;
  // Binary64 comparison at exact reserve boundaries. This grants no energy.
  const reserveUnit = Number.EPSILON * Math.max(1, totalCapacity);
  for (const s of slices) {
    const nextCapacity = totalCapacity * (s.available_storage_fraction ?? 1);
    // A reduced inventory can strand up to the full lost nameplate capacity.
    // Reconnection without per-string SOC evidence grants no new energy.
    const previous = energy;
    if (nextCapacity < capacity) energy = Math.max(0, energy - (capacity - nextCapacity));
    capacity = nextCapacity;
    let excluded = previous - energy;
    const floor = absoluteReserve ?? capacity * store.minimum_soc!;
    const ceiling = capacity * store.maximum_soc!;
    let time = s.start_h;
    if (absoluteReserve !== undefined) {
      if (energy <= floor + reserveUnit) firstReserve ??= time;
      if (energy < floor - reserveUnit) firstReserveViolation ??= time;
    }
    while (time < s.end_h) {
      const remaining = s.end_h - time;
      const band =
        resolveBus &&
        bands.find(
          (row) => energy >= capacity * row.lower_soc && energy < capacity * row.upper_soc,
        );
      const operating = resolveBus?.(s, time, {
        energy_wh: energy,
        capacity_wh: capacity,
        reserve_wh: floor,
        ceiling_wh: ceiling,
        charge_limit_a:
          energy >= ceiling
            ? 0
            : band
              ? Math.min(band.max_current_a, s.charge_limit_a ?? Infinity)
              : undefined,
      });
      const load = operating?.load_bus_w ?? s.load_bus_w!,
        generation = operating?.source_bus_w ?? s.source_bus_w!,
        net = generation - load;
      let hours = remaining,
        accepted = 0,
        withdraw = 0,
        delivered = load,
        curtail = 0,
        loss = 0;
      if (s.mandatory === 'blocked') {
        delivered = 0;
        curtail = generation;
      } else if (net < 0 && s.discharge_enabled === false) {
        delivered = generation;
      } else if (net < 0) {
        const need = -net,
          available = Math.max(0, energy - floor),
          allowed = Math.min(need, s.maximum_discharge_bus_w ?? need),
          requested = allowed / store.discharge_efficiency!;
        if (available <= 0) {
          delivered = Math.min(load, generation);
          if (firstReserve === undefined) firstReserve = time;
        } else if (allowed === 0) {
          delivered = generation;
        } else {
          hours = Math.min(hours, available / requested);
          withdraw = requested;
          loss = withdraw - allowed;
          if (allowed < need) delivered = generation + allowed;
        }
      } else if (net > 0) {
        const soc = energy / capacity,
          band = store.acceptance!.find((b) => soc >= b.lower_soc && soc < b.upper_soc);
        if (energy < ceiling && !band)
          return {
            complete: false as const,
            causes: [
              {
                code: 'scenario_missing' as const,
                owner: 'user' as const,
                subject: 'storage',
                input: 'acceptance at SOC ' + soc,
                explanation:
                  'Charge acceptance/taper band absent; no constant-current extrapolation',
              },
            ],
            steps,
          };
        const busAccepted =
          energy >= ceiling
            ? 0
            : Math.min(
                net,
                Math.min(band!.max_current_a, s.charge_limit_a ?? Number.POSITIVE_INFINITY) *
                  store.voltage_v!,
              );
        accepted = busAccepted * store.charge_efficiency!;
        curtail = net - busAccepted;
        loss = busAccepted - accepted;
        if (accepted > 0)
          hours = Math.min(
            hours,
            (Math.min(ceiling, capacity * band!.upper_soc) - energy) / accepted,
          );
      }
      if (!(hours > 0) || !Number.isFinite(hours))
        throw Error('Nonprogressing operational SOC boundary');
      const start = energy,
        delta = (accepted - withdraw) * hours;
      energy = Math.max(
        s.available_storage_fraction === undefined && absoluteReserve === undefined ? floor : 0,
        Math.min(ceiling, energy + delta),
      );
      minEnergy = Math.min(minEnergy, energy);
      // Error allowance scales only with binary64 arithmetic and table length;
      // it is an audit tolerance, never additional capacity or an electrical margin.
      const error =
        generation * hours - delivered * hours - curtail * hours - loss * hours - (energy - start);
      const tolerance =
        Number.EPSILON *
        Math.max(1, capacity, generation * hours, load * hours) *
        OPERATIONAL_EVENT_BOUND;
      if (Math.abs(error) > tolerance) throw Error('Operational energy conservation failed');
      if (
        energy <= floor + Number.EPSILON * Math.max(1, capacity) &&
        firstReserve === undefined &&
        s.discharge_enabled !== false &&
        net < 0
      )
        firstReserve = time + hours;
      const step: EnergyStep = {
        start_h: time,
        end_h: time + hours,
        demand_wh: load * hours,
        generation_wh: generation * hours,
        delivered_wh: delivered * hours,
        unserved_wh: (load - delivered) * hours,
        curtailed_wh: curtail * hours,
        storage_loss_wh: loss * hours,
        battery_delta_wh: energy - start,
        ...(s.available_storage_fraction === undefined
          ? {}
          : {
              starting_wh: start,
              accessible_capacity_wh: capacity,
              excluded_storage_wh: excluded,
            }),
        ending_wh: energy,
        conservation_error_wh: error,
        ...(firstReserve === undefined ? {} : { first_reserve_h: firstReserve }),
        ...(absoluteReserve === undefined
          ? {}
          : {
              reserve_shortfall_wh: Math.max(0, absoluteReserve - Math.min(start, energy)),
            }),
      };
      steps.push(step);
      excluded = 0;
      if (steps.length > OPERATIONAL_EVENT_BOUND * OPERATIONAL_EVENT_BOUND)
        throw Error('SOC trace budget exceeded');
      time += hours;
    }
  }
  const sum = (
    k:
      | 'demand_wh'
      | 'generation_wh'
      | 'delivered_wh'
      | 'unserved_wh'
      | 'curtailed_wh'
      | 'storage_loss_wh',
  ) => steps.reduce((n, s) => n + s[k], 0);
  return {
    complete: true as const,
    causes,
    steps,
    initial_wh: initial,
    ending_wh: energy,
    minimum_wh: minEnergy,
    reserve_wh: absoluteReserve ?? capacity * store.minimum_soc!,
    ...(firstReserveViolation === undefined
      ? {}
      : { first_reserve_violation_h: firstReserveViolation }),
    ...(capacity === 0 ? {} : { ending_soc: energy / capacity }),
    ...(firstReserve === undefined ? {} : { first_reserve_h: firstReserve }),
    demand_bus_wh: sum('demand_wh'),
    generation_bus_wh: sum('generation_wh'),
    delivered_wh: sum('delivered_wh'),
    unserved_wh: sum('unserved_wh'),
    curtailed_wh: sum('curtailed_wh'),
    storage_loss_wh: sum('storage_loss_wh'),
  };
}
