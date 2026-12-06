/** Installed control assumptions for a shared DC bus. These describe the
 * proposed control system, never manufacturer ratings or an automatic claim
 * that independently connected chargers will coordinate. */
export interface ChargingControlPlan {
  version: 'shared-charging-control.v1';
  bank_id: string;
  assumption_id: string;
  coordination: 'battery_current_feedback' | 'independent_voltage' | 'fixed_output';
  load_step_response: 'confirmed' | 'unresolved' | 'absent';
  bms_response: 'confirmed' | 'unresolved' | 'absent';
  sources: {
    source_id: string;
    voltage_target_v: number;
    stage: 'bulk' | 'absorption' | 'float';
    reverse_current_blocking: 'confirmed' | 'unresolved';
  }[];
  intervals: {
    start_h: number;
    end_h: number;
    battery_current_limit_a?: number;
    charge_enabled?: boolean;
  }[];
}

export interface ChargingBusPoint {
  bus_voltage_v?: number;
  source_available_w?: number;
  source_dispatched_w?: number;
  load_bus_w?: number;
  battery_current_limit_a?: number;
  /** The integrated dispatcher projected the independent A ceiling on the
   * exact bus W setpoint. Reuse that comparison through SOC arithmetic. */
  computed_bus_setpoint?: boolean;
  charge_enabled?: boolean;
  control?: ChargingControlPlan;
  active_source_ids: readonly string[];
}

export interface ChargingBusResult {
  status: 'satisfied' | 'blocked' | 'unresolved';
  checks: { id: string; status: 'satisfied' | 'blocked' | 'unresolved'; reason: string }[];
  source_available_a?: number;
  source_output_a?: number;
  load_a?: number;
  battery_charge_a?: number;
  battery_discharge_a?: number;
  curtailed_a?: number;
  formula: string;
}

/** Kirchhoff balance at the exact bank-side bus after production path losses.
 * Available source capacity is an upper bound. Actual battery current is net
 * bus current. A mathematical curtailment becomes a permissible dispatch only
 * when the declared installed regulation/coordination supports that dispatch. */
export function evaluateChargingBus(point: ChargingBusPoint): ChargingBusResult {
  const checks: ChargingBusResult['checks'] = [];
  const add = (id: string, truth: boolean | undefined, reason: string) =>
    checks.push({
      id,
      status: truth === undefined ? 'unresolved' : truth ? 'satisfied' : 'blocked',
      reason,
    });
  const numeric = [
    point.source_available_w,
    point.source_dispatched_w,
    point.load_bus_w,
    point.battery_current_limit_a,
  ];
  if (
    numeric.some((n) => n !== undefined && (!Number.isFinite(n) || n < 0)) ||
    (point.bus_voltage_v !== undefined &&
      (!Number.isFinite(point.bus_voltage_v) || point.bus_voltage_v <= 0))
  )
    throw new TypeError('Invalid shared-bus operating point');
  const complete =
    point.bus_voltage_v !== undefined &&
    point.source_available_w !== undefined &&
    point.source_dispatched_w !== undefined &&
    point.load_bus_w !== undefined;
  add(
    'balance_inputs',
    complete || undefined,
    'Exact actual bus voltage, losses-inclusive demand, available source power and dispatched power are required.',
  );
  const result: Omit<ChargingBusResult, 'status'> = {
    checks,
    formula: 'I_battery = (P_sources_dispatched - P_bus_loads) / V_bus',
  };
  if (complete) {
    const voltage = point.bus_voltage_v!;
    const net = (point.source_dispatched_w! - point.load_bus_w!) / voltage;
    result.source_available_a = point.source_available_w! / voltage;
    result.source_output_a = point.source_dispatched_w! / voltage;
    result.load_a = point.load_bus_w! / voltage;
    result.battery_charge_a = Math.max(0, net);
    result.battery_discharge_a = Math.max(0, -net);
    result.curtailed_a = (point.source_available_w! - point.source_dispatched_w!) / voltage;
    add(
      'active_source_inventory',
      point.source_available_w === 0 || point.active_source_ids.length > 0 ? true : undefined,
      'Positive available bus supply needs an explicit participating-source inventory; an empty list cannot waive control checks.',
    );
    add(
      'source_budget',
      point.source_dispatched_w! <= point.source_available_w!,
      'Actual source delivery must fit available supply after conversion and source limits.',
    );
    add(
      'battery_branch_limit',
      result.battery_charge_a === 0
        ? true
        : point.battery_current_limit_a === undefined
          ? undefined
          : point.computed_bus_setpoint
            ? point.source_dispatched_w! <=
              point.load_bus_w! + voltage * point.battery_current_limit_a
            : result.battery_charge_a <= point.battery_current_limit_a,
      'Compare the actual battery branch current with its declared control ceiling. Manufacturer/BMS limits remain separate production checks.',
    );
    add(
      'bms_charge_enable',
      result.battery_charge_a === 0 ? true : point.charge_enabled,
      'A disabled charge branch receives zero current. BMS interruption is not an assumed bus regulator.',
    );
    const curtailed = point.source_dispatched_w! < point.source_available_w!;
    const control = point.control;
    if (point.active_source_ids.length) {
      add(
        'control_inventory',
        control
          ? point.active_source_ids.every((id) => control.sources.some((s) => s.source_id === id))
          : undefined,
        'Every participating charger must belong to the explicit control inventory.',
      );
      add(
        'voltage_regulation',
        control
          ? control.sources
              .filter((s) => point.active_source_ids.includes(s.source_id))
              .every((s) => s.voltage_target_v >= voltage)
          : undefined,
        'A lower regulated-voltage source cannot be credited with sourcing current into a higher-voltage bus.',
      );
      const sources = control?.sources.filter((s) => point.active_source_ids.includes(s.source_id));
      const sameTarget = sources?.length
        ? new Set(sources.map((s) => s.voltage_target_v)).size === 1
        : undefined;
      const feedback = control?.coordination === 'battery_current_feedback';
      const voltageControl =
        control?.coordination === 'independent_voltage' &&
        sameTarget &&
        sources?.every((s) => s.voltage_target_v === voltage && s.stage !== 'bulk');
      add(
        'charger_cooperation',
        sources?.every((s) => s.reverse_current_blocking === 'confirmed') &&
          (feedback || voltageControl)
          ? true
          : control?.coordination === 'fixed_output' && curtailed
            ? false
            : undefined,
        'Coordination or evidenced CV behavior must support actual allocation. Different targets, bulk stages and absent blocking cannot imply automatic cooperation.',
      );
      add(
        'load_step_response',
        control?.load_step_response === 'confirmed'
          ? true
          : control?.load_step_response === 'absent' && curtailed
            ? false
            : undefined,
        'The actual control must remain within the battery ceiling when bus loads change.',
      );
      add(
        'bms_response',
        control?.bms_response === 'confirmed'
          ? true
          : control?.bms_response === 'absent' && point.charge_enabled === false && curtailed
            ? false
            : undefined,
        'Current reduction on charge-disable requires an explicit installed response premise.',
      );
    }
  }
  return {
    ...result,
    status: checks.some((c) => c.status === 'blocked')
      ? 'blocked'
      : checks.some((c) => c.status === 'unresolved')
        ? 'unresolved'
        : 'satisfied',
  };
}

export function validateChargingControl(
  control: ChargingControlPlan,
  horizon: number,
  sources: readonly string[],
): void {
  if (
    control.version !== 'shared-charging-control.v1' ||
    !control.assumption_id.trim() ||
    !control.bank_id.trim() ||
    !['battery_current_feedback', 'independent_voltage', 'fixed_output'].includes(
      control.coordination,
    ) ||
    !['confirmed', 'unresolved', 'absent'].includes(control.load_step_response) ||
    !['confirmed', 'unresolved', 'absent'].includes(control.bms_response) ||
    new Set(control.sources.map((s) => s.source_id)).size !== control.sources.length ||
    control.sources.some(
      (s) =>
        !sources.includes(s.source_id) ||
        !(s.voltage_target_v > 0) ||
        !Number.isFinite(s.voltage_target_v) ||
        !['bulk', 'absorption', 'float'].includes(s.stage) ||
        !['confirmed', 'unresolved'].includes(s.reverse_current_blocking),
    )
  )
    throw new TypeError('Invalid shared charging-control contract');
  const ordered = [...control.intervals].sort((a, b) => a.start_h - b.start_h);
  for (const [i, state] of ordered.entries())
    if (
      ![state.start_h, state.end_h].every(Number.isFinite) ||
      state.start_h < 0 ||
      state.end_h <= state.start_h ||
      state.end_h > horizon ||
      (state.charge_enabled !== undefined && typeof state.charge_enabled !== 'boolean') ||
      (i > 0 && state.start_h < ordered[i - 1]!.end_h) ||
      (state.battery_current_limit_a !== undefined &&
        (!Number.isFinite(state.battery_current_limit_a) || state.battery_current_limit_a < 0))
    )
      throw new TypeError('Invalid charging-control state window');
}
