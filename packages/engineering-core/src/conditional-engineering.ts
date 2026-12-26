import type { ComponentLibraryRecord } from './component-library.js';

interface Publication {
  readonly source_ref_id: string;
  readonly locator: string;
  readonly model: string;
  readonly hardware_revision?: string;
  readonly publication_revision?: string;
  readonly publication_notes?: readonly string[];
}

type Regime = 'startup' | 'running' | 'overvoltage_recovery';

/** These families are dispatched by engineering semantics, independent of publisher. */
export type ConditionalEngineering =
  | (Publication & {
      readonly kind: 'contact_carry';
      readonly terminal_compatibility?: {
        readonly maximum_awg?: string;
        readonly maximum_area_mm2?: number;
      };
      readonly relationship_id: string;
      readonly continuous_a: number;
      readonly wire_awg?: string;
      readonly conductors_per_terminal?: number;
      readonly torque_nm?: number;
      readonly terminal_stack?: readonly string[];
      readonly mounting?: readonly string[];
      readonly timed_publication?: readonly {
        readonly current_a: number;
        readonly duration_s: number;
        readonly duty: 'intermittent' | 'cranking';
      }[];
    })
  | (Publication & {
      readonly kind: 'battery_bank';
      readonly dc_class_v: number;
      readonly continuous_discharge_a?: number;
      readonly peak_discharge_a?: number;
      readonly peak_duration_s?: number;
      readonly recommended_charge_a?: number;
      readonly max_series?: number;
      readonly max_parallel?: number;
      readonly combined_supported?: boolean;
      /** Exact governed conditions remain descriptive unless there is a consumer. */
      readonly observations?: readonly string[];
    })
  | (Publication & {
      readonly kind: 'pv_voltage';
      readonly path_id: string;
      readonly input_port_id: string;
      readonly battery_port_id: string;
      readonly maximum_voc_v: number;
      readonly maximum_isc_a: number;
      readonly rated_output_a: number;
      readonly rated_output_conditions?: {
        readonly operating_min_c: number;
        readonly operating_max_c: number;
        readonly operating_max_altitude_m: number;
        readonly full_output_max_c: number;
        readonly full_output_max_altitude_m: number;
      };
      readonly startup_offset_v: number;
      readonly running_offset_v: number;
      readonly recovery_offset_v: number;
      readonly nominal_power: readonly {
        readonly battery_class_v: number;
        readonly power_w: number;
      }[];
    });

export interface InstalledContactBasis {
  readonly instance_id: string;
  readonly relationship_id: string;
  readonly configuration_id: string;
  readonly hardware_revision?: string;
  readonly mounting?: string;
  readonly terminals: readonly {
    readonly binding_id: string;
    readonly point_id: string;
    readonly wire_awgs?: readonly string[];
    readonly wire_edge_ids?: readonly string[];
    readonly torque_nm?: number;
    readonly terminal_stack?: readonly string[];
  }[];
}

export interface InstalledBatteryBasis {
  readonly assumption_id: string;
  readonly instance_id: string;
  readonly members: readonly {
    readonly unit_id: string;
    readonly component_id: string;
    readonly hardware_revision?: string;
    readonly publication_applicability?: 'confirmed' | 'incompatible';
    readonly age_group?: string;
    readonly capacity_ah?: number;
    readonly state_of_charge_percent?: number;
    readonly observed_terminal_voltage_v?: number;
  }[];
  readonly matched_installation?: 'confirmed' | 'incompatible';
  readonly charge?: {
    readonly version: 'conditional-battery-charge.v1';
    readonly operating_envelope?: 'established' | 'incompatible';
    readonly observed_current_a?: number;
    readonly observed_terminal_voltage_v?: number;
    readonly sharing?: {
      readonly basis: 'confirmed' | 'hypothetical';
      /** Upper fraction of bank charge that may reach any parallel string. */
      readonly maximum_branch_fraction: number;
    };
  };
  readonly duty?: {
    readonly discharge_a: number;
    readonly duration_s?: number;
    readonly pattern: 'continuous' | 'single_peak' | 'repeated_peak';
    readonly operating_envelope?: 'established' | 'incompatible';
  };
}

export interface InstalledPvVoltage {
  readonly assumption_id: string;
  readonly instance_id: string;
  readonly pv_binding_id: string;
  readonly battery_binding_id: string;
  readonly hardware_revision?: string;
  readonly regime?: Regime;
  readonly fault_present?: boolean;
  readonly output_enabled?: boolean;
  readonly recovery_to?: 'startup' | 'running';
  readonly ambient_temperature_c?: number;
  readonly altitude_m?: number;
  readonly conversion_efficiency_fraction?: number;
  readonly configured_output_limit_a?: number;
  readonly terminal_pv_v?: number;
  readonly terminal_battery_v?: number;
  readonly cold_array_voc_v?: number;
  readonly array_isc_a?: number;
  readonly battery_class_v?: number;
  readonly available_pv_w?: number;
  readonly requested_output_a?: number;
}

export type ConditionalStatus = 'satisfied' | 'blocked' | 'unresolved';

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const nonnegative = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0;
const count = (n: unknown) => positive(n) && Number.isSafeInteger(n);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const wording = (values: unknown) =>
  Array.isArray(values) && values.length > 0 && values.every(text);
const names = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function conditionalEngineeringErrors(record: ComponentLibraryRecord): string[] {
  const rule = record.conditional_engineering;
  if (!rule) return rule === undefined ? [] : ['Invalid conditional engineering object'];
  const prefix = 'Conditional engineering ';
  if (
    !text(rule.locator) ||
    rule.model !== (record.part_number ?? record.model) ||
    !record.source_refs?.some((ref) => ref.id === rule.source_ref_id && text(ref.content_hash)) ||
    (rule.hardware_revision !== undefined && !text(rule.hardware_revision)) ||
    (rule.publication_revision !== undefined && !text(rule.publication_revision)) ||
    (rule.publication_notes !== undefined && !wording(rule.publication_notes))
  )
    return [prefix + 'requires exact model and digest-bound evidence'];
  if (rule.kind === 'contact_carry') {
    const relation = record.conductive_relationships?.find((r) => r.id === rule.relationship_id);
    if (
      record.product_role !== 'disconnect' ||
      !relation ||
      relation.participants.length !== 2 ||
      !relation.participants.every((entry) => entry.kind === 'connection_point') ||
      relation.constraints?.some(
        (c) => c.quantity === 'current' && c.kind === 'continuous_rating',
      ) ||
      !positive(rule.continuous_a) ||
      (rule.wire_awg !== undefined && !text(rule.wire_awg)) ||
      (rule.terminal_compatibility !== undefined &&
        ((rule.terminal_compatibility.maximum_awg === undefined &&
          rule.terminal_compatibility.maximum_area_mm2 === undefined) ||
          (rule.terminal_compatibility.maximum_awg !== undefined &&
            !/^(?:[1-9][0-9]*|[1-9][0-9]*\/0)$/.test(rule.terminal_compatibility.maximum_awg)) ||
          (rule.terminal_compatibility.maximum_area_mm2 !== undefined &&
            !positive(rule.terminal_compatibility.maximum_area_mm2)))) ||
      (rule.conductors_per_terminal !== undefined && !count(rule.conductors_per_terminal)) ||
      (rule.torque_nm !== undefined && !positive(rule.torque_nm)) ||
      (rule.terminal_stack !== undefined && !wording(rule.terminal_stack)) ||
      (rule.mounting !== undefined && !wording(rule.mounting)) ||
      (rule.timed_publication !== undefined &&
        (!Array.isArray(rule.timed_publication) ||
          !rule.timed_publication.every(
            (v) =>
              positive(v.current_a) &&
              positive(v.duration_s) &&
              ['intermittent', 'cranking'].includes(v.duty),
          )))
    )
      return [prefix + 'contact profile is invalid or duplicates a flat rating'];
    return [];
  }
  if (rule.kind === 'battery_bank') {
    if (
      record.product_role !== 'battery' ||
      !positive(rule.dc_class_v) ||
      ![
        rule.continuous_discharge_a,
        rule.peak_discharge_a,
        rule.peak_duration_s,
        rule.recommended_charge_a,
      ].every((x) => x === undefined || positive(x)) ||
      (rule.continuous_discharge_a !== undefined &&
        rule.peak_discharge_a !== undefined &&
        rule.peak_discharge_a < rule.continuous_discharge_a) ||
      (rule.max_series !== undefined && !count(rule.max_series)) ||
      (rule.max_parallel !== undefined && !count(rule.max_parallel)) ||
      (rule.observations !== undefined && !wording(rule.observations)) ||
      record.battery?.allowed_parallel_count ||
      record.battery?.allowed_series_count ||
      record.battery?.charge_current?.recommended_a !== undefined ||
      record.electrical?.continuous_discharge_current_a !== undefined ||
      record.electrical?.peak_discharge_current_a !== undefined ||
      record.electrical?.peak_discharge_duration_s !== undefined
    )
      return [prefix + 'battery profile is invalid or duplicates an executable scalar'];
    return [];
  }
  if (rule.kind === 'pv_voltage') {
    const path = record.power_paths?.find((p) => p.id === rule.path_id);
    const port = record.ports?.find((p) => p.id === rule.input_port_id);
    // Existing typed absolute publication limits remain authoritative. A new
    // regime interpretation cannot silently supersede them or loosen the output.
    const conflictingLimit = port?.constraints?.some(
      (c) =>
        c.kind === 'absolute_maximum' &&
        ((c.quantity === 'voltage' &&
          c.unit === 'V' &&
          c.basis === 'open_circuit' &&
          c.value !== rule.maximum_voc_v) ||
          (c.quantity === 'current' &&
            c.unit === 'A' &&
            c.basis === 'short_circuit' &&
            c.value !== rule.maximum_isc_a)),
    );
    const outputLimit = record.electrical?.continuous_charge_current_a;
    const conditions = rule.rated_output_conditions;
    if (
      record.product_role !== 'solar_charge_controller' ||
      conflictingLimit ||
      (outputLimit !== undefined && outputLimit !== rule.rated_output_a) ||
      (conditions !== undefined &&
        (outputLimit !== undefined ||
          !Number.isFinite(conditions.operating_min_c) ||
          !Number.isFinite(conditions.operating_max_c) ||
          !Number.isFinite(conditions.full_output_max_c) ||
          !positive(conditions.operating_max_altitude_m) ||
          !positive(conditions.full_output_max_altitude_m) ||
          conditions.operating_min_c > conditions.full_output_max_c ||
          conditions.full_output_max_c > conditions.operating_max_c ||
          conditions.full_output_max_altitude_m > conditions.operating_max_altitude_m)) ||
      path?.from_port !== rule.input_port_id ||
      path?.to_port !== rule.battery_port_id ||
      !port ||
      port.constraints?.some((v) => ['nominal_design', 'recovery_hysteresis'].includes(v.kind)) ||
      ![
        rule.maximum_voc_v,
        rule.maximum_isc_a,
        rule.rated_output_a,
        rule.startup_offset_v,
        rule.running_offset_v,
        rule.recovery_offset_v,
      ].every(positive) ||
      rule.startup_offset_v <= rule.running_offset_v ||
      rule.recovery_offset_v >= rule.maximum_voc_v ||
      !Array.isArray(rule.nominal_power) ||
      !rule.nominal_power.length ||
      new Set(rule.nominal_power.map((p) => p.battery_class_v)).size !==
        rule.nominal_power.length ||
      !rule.nominal_power.every((p) => positive(p.battery_class_v) && positive(p.power_w))
    )
      return [prefix + 'PV profile is invalid or preserves a superseded voltage predicate'];
    return [];
  }
  return [prefix + 'consumer is unsupported'];
}

// Product-level retention and proposed isolation do not establish the
// attachment basis for carrying the full rated current. In particular two
// missing torque or gauge fields cannot be treated as matching evidence.
type ContactRule = Extract<ConditionalEngineering, { kind: 'contact_carry' }>;
export function hasContactRatingBasis(
  rule: ContactRule,
): rule is ContactRule &
  Required<
    Pick<
      ContactRule,
      'mounting' | 'terminal_stack' | 'torque_nm' | 'conductors_per_terminal' | 'wire_awg'
    >
  > {
  return (
    !!rule.mounting &&
    !!rule.terminal_stack &&
    rule.torque_nm !== undefined &&
    rule.conductors_per_terminal !== undefined &&
    rule.wire_awg !== undefined
  );
}
export function applicableContactCarry(
  rule: Extract<ConditionalEngineering, { kind: 'contact_carry' }>,
  witness: InstalledContactBasis | undefined,
  use: {
    readonly instance_id: string;
    readonly relationship_id: string;
    readonly configuration_id?: string;
    readonly closed: boolean;
    readonly endpoints: readonly { readonly binding_id: string; readonly point_id: string }[];
  },
): number | undefined {
  if (
    !hasContactRatingBasis(rule) ||
    !use.closed ||
    witness?.instance_id !== use.instance_id ||
    witness.relationship_id !== use.relationship_id ||
    witness.configuration_id !== use.configuration_id ||
    (rule.hardware_revision !== undefined &&
      witness.hardware_revision !== rule.hardware_revision) ||
    !witness.mounting ||
    !rule.mounting.includes(witness.mounting) ||
    witness.terminals.length !== 2 ||
    use.endpoints.length !== 2 ||
    new Set(use.endpoints.map((e) => e.point_id)).size !== 2 ||
    !Array.isArray(witness.terminals)
  )
    return undefined;
  const eligible = use.endpoints.every(({ binding_id, point_id }) =>
    witness.terminals.some(
      (t) =>
        t.binding_id === binding_id &&
        t.point_id === point_id &&
        t.wire_awgs?.length === rule.conductors_per_terminal &&
        t.wire_awgs.every((awg) => awg === rule.wire_awg) &&
        t.torque_nm === rule.torque_nm &&
        t.terminal_stack &&
        names(t.terminal_stack, rule.terminal_stack),
    ),
  );
  return eligible ? rule.continuous_a : undefined;
}

export function batteryAssemblyPermission(
  rule: Extract<ConditionalEngineering, { kind: 'battery_bank' }>,
  series: number,
  parallel: number,
): ConditionalStatus {
  if (
    !count(series) ||
    !count(parallel) ||
    (rule.max_series !== undefined && series > rule.max_series) ||
    (rule.max_parallel !== undefined && parallel > rule.max_parallel)
  )
    return 'blocked';
  if (series > 1 && parallel > 1 && rule.combined_supported !== true)
    return rule.combined_supported === false ? 'blocked' : 'unresolved';
  // A single unit does not use a stacking permission on that axis.
  if (
    (series > 1 && rule.max_series === undefined) ||
    (parallel > 1 && rule.max_parallel === undefined)
  )
    return 'unresolved';
  return 'satisfied';
}

type PureAxisPermissions = NonNullable<
  NonNullable<ComponentLibraryRecord['battery']>['pure_axis_permissions']
>;

/** Compare the selected topology, not a possible future arrangement. A
 * count of one is explicit project input and provides a singleton arithmetic
 * bound only for that inactive axis. The pure product permissions cannot
 * establish simultaneous multi-axis operation. */
export function batteryPureAxisPermission(
  permission: PureAxisPermissions,
  series: number | undefined,
  parallel: number | undefined,
) {
  if ((series !== undefined && !count(series)) || (parallel !== undefined && !count(parallel)))
    return { status: 'blocked' as const };
  if (series === undefined || parallel === undefined) return { status: 'unresolved' as const };
  if (series > 1 && parallel > 1) return { status: 'unresolved' as const };
  const range = (n: number, published: PureAxisPermissions['series']) =>
    n === 1 ? { min: 1, max: 1 } : published;
  const seriesRange = range(series, permission.series);
  const parallelRange = range(parallel, permission.parallel);
  if (
    seriesRange === false ||
    parallelRange === false ||
    (seriesRange && (series < seriesRange.min || series > seriesRange.max)) ||
    (parallelRange && (parallel < parallelRange.min || parallel > parallelRange.max))
  )
    return { status: 'blocked' as const };
  if (!seriesRange || !parallelRange) return { status: 'unresolved' as const };
  return { status: 'satisfied' as const, series: seriesRange, parallel: parallelRange };
}

export function batteryAssemblyBasis(
  rule: Extract<ConditionalEngineering, { kind: 'battery_bank' }>,
  componentId: string,
  instanceId: string,
  series: number,
  parallel: number,
  basis?: InstalledBatteryBasis,
): ConditionalStatus {
  const permission = batteryAssemblyPermission(rule, series, parallel);
  if (permission !== 'satisfied' || (series === 1 && parallel === 1)) return permission;
  if (
    basis?.instance_id !== instanceId ||
    basis.members.length !== series * parallel ||
    new Set(basis.members.map((m) => m.unit_id)).size !== basis.members.length
  )
    return 'unresolved';
  const members = basis.members;
  if (
    basis.matched_installation === 'incompatible' ||
    members.some(
      (m) => m.component_id !== componentId || m.publication_applicability === 'incompatible',
    )
  )
    return 'blocked';
  if (
    basis.matched_installation !== 'confirmed' ||
    members.some(
      (m) =>
        !text(m.unit_id) ||
        m.publication_applicability !== 'confirmed' ||
        (rule.hardware_revision !== undefined && m.hardware_revision !== rule.hardware_revision) ||
        !text(m.age_group) ||
        !positive(m.capacity_ah) ||
        !nonnegative(m.state_of_charge_percent) ||
        m.state_of_charge_percent > 100,
    )
  )
    return 'unresolved';
  const [first] = members;
  return members.every(
    (m) =>
      m.age_group === first!.age_group &&
      m.capacity_ah === first!.capacity_ah &&
      m.state_of_charge_percent === first!.state_of_charge_percent,
  )
    ? 'satisfied'
    : 'unresolved';
}

export function batteryDischargeBasis(
  rule: Extract<ConditionalEngineering, { kind: 'battery_bank' }>,
  componentId: string,
  instanceId: string,
  basis?: InstalledBatteryBasis,
): ConditionalStatus {
  const duty = basis?.duty;
  const member = basis?.members[0];
  if (
    !duty ||
    basis?.instance_id !== instanceId ||
    basis.members.length !== 1 ||
    member?.component_id !== componentId ||
    member.publication_applicability !== 'confirmed' ||
    (rule.hardware_revision !== undefined && member.hardware_revision !== rule.hardware_revision) ||
    !nonnegative(duty.discharge_a)
  )
    return 'unresolved';
  if (duty.operating_envelope === 'incompatible') return 'blocked';
  if (duty.operating_envelope !== 'established') return 'unresolved';
  if (duty.pattern === 'continuous')
    return rule.continuous_discharge_a === undefined
      ? 'unresolved'
      : duty.discharge_a <= rule.continuous_discharge_a
        ? 'satisfied'
        : 'blocked';
  if (rule.peak_discharge_a === undefined) return 'unresolved';
  if (duty.discharge_a > rule.peak_discharge_a) return 'blocked';
  if (
    rule.peak_duration_s === undefined ||
    duty.pattern !== 'single_peak' ||
    !positive(duty.duration_s)
  )
    return 'unresolved';
  return duty.duration_s <= rule.peak_duration_s ? 'satisfied' : 'blocked';
}

export function evaluatePvVoltageBasis(
  rule: Extract<ConditionalEngineering, { kind: 'pv_voltage' }>,
  point: InstalledPvVoltage | undefined,
  expected: Readonly<
    Pick<InstalledPvVoltage, 'instance_id' | 'pv_binding_id' | 'battery_binding_id'>
  > & { readonly battery_domain_nominal_v?: number },
) {
  const installed =
    point?.instance_id === expected.instance_id &&
    point.pv_binding_id === expected.pv_binding_id &&
    point.battery_binding_id === expected.battery_binding_id &&
    (rule.hardware_revision === undefined || point.hardware_revision === rule.hardware_revision)
      ? point
      : undefined;
  const pv = installed?.terminal_pv_v;
  const battery = installed?.terminal_battery_v;
  const voc = installed?.cold_array_voc_v;
  const isc = installed?.array_isc_a;
  const output = installed?.requested_output_a;
  const gate = (known: boolean, yes: boolean): ConditionalStatus =>
    !known ? 'unresolved' : yes ? 'satisfied' : 'blocked';
  const regime = installed?.regime;
  const clearing = gate(nonnegative(pv), pv! <= rule.maximum_voc_v - rule.recovery_offset_v);
  const chargeMode = regime === 'overvoltage_recovery' ? installed?.recovery_to : regime;
  const headroom =
    nonnegative(pv) && positive(battery) && (chargeMode === 'startup' || chargeMode === 'running')
      ? gate(
          true,
          chargeMode === 'startup'
            ? pv > battery + rule.startup_offset_v
            : pv >= battery + rule.running_offset_v,
        )
      : regime === 'overvoltage_recovery' &&
          nonnegative(pv) &&
          positive(battery) &&
          pv < battery + rule.running_offset_v
        ? 'blocked'
        : 'unresolved';
  const voltage = regime === 'overvoltage_recovery' ? clearing : headroom;
  const fault = installed?.fault_present;
  const enabled = installed?.output_enabled;
  const rated = rule.rated_output_conditions;
  const ambient = installed?.ambient_temperature_c;
  const altitude = installed?.altitude_m;
  const absoluteEnvironment: ConditionalStatus = !rated
    ? 'satisfied'
    : (ambient !== undefined &&
          (ambient < rated.operating_min_c || ambient > rated.operating_max_c)) ||
        (altitude !== undefined && altitude > rated.operating_max_altitude_m)
      ? 'blocked'
      : ambient === undefined || altitude === undefined
        ? 'unresolved'
        : 'satisfied';
  const fullOutput: ConditionalStatus = !rated
    ? 'unresolved'
    : absoluteEnvironment === 'blocked'
      ? 'blocked'
      : absoluteEnvironment === 'satisfied' &&
          ambient! <= rated.full_output_max_c &&
          altitude! <= rated.full_output_max_altitude_m
        ? 'satisfied'
        : 'unresolved';
  // Clearing is an upper-voltage predicate. It cannot satisfy a positive-power
  // request without a separately established startup or running state.
  const operation: ConditionalStatus =
    output === 0
      ? voltage
      : regime === 'overvoltage_recovery' && clearing !== 'satisfied'
        ? clearing
        : fault === true || enabled === false
          ? 'blocked'
          : headroom !== 'satisfied'
            ? headroom
            : enabled === true && fault === false
              ? 'satisfied'
              : 'unresolved';
  const available = installed?.available_pv_w;
  const efficiency = installed?.conversion_efficiency_fraction;
  const configured = installed?.configured_output_limit_a;
  const capacity: ConditionalStatus =
    output === 0
      ? 'satisfied'
      : !nonnegative(output) || !positive(battery) || !nonnegative(available)
        ? 'unresolved'
        : output * battery > available
          ? 'blocked'
          : !positive(efficiency) || efficiency > 1
            ? 'unresolved'
            : gate(true, output * battery <= available * efficiency);
  const selectedClass =
    installed && (expected.battery_domain_nominal_v ?? installed.battery_class_v);
  const classDisagrees =
    installed?.battery_class_v !== undefined &&
    expected.battery_domain_nominal_v !== undefined &&
    installed.battery_class_v !== expected.battery_domain_nominal_v;
  const power = !classDisagrees
    ? rule.nominal_power.find((r) => r.battery_class_v === selectedClass)
    : undefined;
  return {
    voltage,
    operation,
    headroom,
    fault_clearance: regime === 'overvoltage_recovery' ? clearing : undefined,
    absolute_environment: absoluteEnvironment,
    full_output_applicability: fullOutput,
    available_power: capacity,
    battery_class: gate(selectedClass !== undefined, power !== undefined),
    voc: gate(
      nonnegative(voc) || (nonnegative(pv) && pv > rule.maximum_voc_v),
      (!nonnegative(voc) || voc <= rule.maximum_voc_v) &&
        (!nonnegative(pv) || pv <= rule.maximum_voc_v),
    ),
    isc: gate(nonnegative(isc), isc! <= rule.maximum_isc_a),
    output: gate(
      nonnegative(output),
      output! <= rule.rated_output_a && (!nonnegative(configured) || output! <= configured),
    ),
    clipping_reference_w: power?.power_w ?? null,
    available_above_nominal:
      power && nonnegative(installed?.available_pv_w)
        ? installed.available_pv_w > power.power_w
        : null,
  };
}
