import type { SourceGroundedDraft, SourceGroundedFact } from './source-grounded-draft.js';
import {
  sourcePropertyContract,
  qualifyEngineeringProperty,
} from './qualified-engineering-properties.js';

/** One source-owned transfer mode. Physical port reversibility supplies no
 * permission without this mode's independent enablement and source predicates. */
export interface ConditionalOperatingMode {
  version: 'conditional-operating-mode.v1';
  id: string;
  path_id: string;
  direction: 'forward' | 'reverse';
  from_port_id: string;
  to_port_id: string;
  source_fact_ids: string[];
  maximum_current_fact_id?: string;
  maximum_input_current_fact_id?: string;
  /** Named device settings may jointly cap receiving current even when their
   * labels describe normal-operation input/output. Do not confuse that source
   * relationship with the actual source branch's separate I=Pin/Vin limit. */
  receiving_current_settings?: { fact_id: string; operation: 'minimum'; setting_ids: string[] };
  source_floor_fact_id?: string;
  receiver_ceiling_fact_id?: string;
  source_voltage_range_fact_id?: string;
  receiver_voltage_range_fact_id?: string;
  maximum_duration_fact_id?: string;
  recovery_duration_fact_id?: string;
  recovery_policy?: { fact_id: string; after: 'completed' | 'all_exits' };
  firmware_min_fact_id?: string;
  software_min_fact_id?: string;
  hardware_revision_fact_id?: string;
  /** Each member is a conjunction. Alternatives inside one member are OR.
   * This retains lockout OR stopped-engine conditions without demanding both. */
  interlocks: { fact_id: string; any_of: string[] }[];
  requires_return_path: boolean;
}

export interface InstalledModeState {
  enabled?: boolean;
  firmware_version?: string;
  software_version?: string;
  hardware_revision?: string;
  interlocks?: Record<string, boolean>;
  entry?: 'initial' | 'after_mode';
  previous?: { mode_id: string; completed: boolean; resting_s?: number };
  input_current_limit_a?: number;
  output_current_limit_a?: number;
  settings_a?: Record<string, number>;
}

export interface ModeCheck {
  id: string;
  truth: boolean | undefined;
  reason: string;
  fact_ids: string[];
  inputs?: unknown;
}

const fieldProperties = {
  maximum_current_fact_id: 'mode.maximum_current_a',
  maximum_input_current_fact_id: 'mode.maximum_input_current_a',
  source_floor_fact_id: 'mode.minimum_source_voltage_v',
  receiver_ceiling_fact_id: 'mode.maximum_receiving_voltage_v',
  source_voltage_range_fact_id: 'mode.source_voltage_range_v',
  receiver_voltage_range_fact_id: 'mode.receiving_voltage_range_v',
  maximum_duration_fact_id: 'mode.maximum_duration_s',
  recovery_duration_fact_id: 'mode.recovery_duration_s',
  firmware_min_fact_id: 'mode.minimum_firmware_version',
  software_min_fact_id: 'mode.minimum_control_software_version',
  hardware_revision_fact_id: 'mode.hardware_revision',
} as const;

/** Version components are integers. 1.9 precedes 1.15 and never becomes a
 * floating-point comparison. A missing or unsupported version is unresolved. */
export function compareModeVersions(
  actual: string | undefined,
  required: string,
): boolean | undefined {
  const parse = (s: string | undefined) => {
    const m = s && /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(s);
    const parts = m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : undefined;
    return parts?.every(Number.isSafeInteger) ? parts : undefined;
  };
  const a = parse(actual),
    b = parse(required);
  if (!a || !b) return undefined;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return true;
}

export function conditionalModeErrors(
  draft: SourceGroundedDraft,
  mode: ConditionalOperatingMode,
): string[] {
  const errors: string[] = [];
  if (
    mode.version !== 'conditional-operating-mode.v1' ||
    !mode.id.trim() ||
    !mode.path_id.trim() ||
    mode.from_port_id === mode.to_port_id ||
    !mode.source_fact_ids.length ||
    !['forward', 'reverse'].includes(mode.direction) ||
    typeof mode.requires_return_path !== 'boolean'
  )
    errors.push('Invalid conditional mode identity or direction');
  const fact = (id: string) => draft.facts.find((f) => f.id === id);
  const nominated = [
    ...mode.source_fact_ids,
    ...Object.keys(fieldProperties).flatMap((k) => {
      const id = mode[k as keyof typeof fieldProperties];
      return id ? [id] : [];
    }),
    ...mode.interlocks.map((i) => i.fact_id),
    ...(mode.recovery_policy ? [mode.recovery_policy.fact_id] : []),
    ...(mode.receiving_current_settings ? [mode.receiving_current_settings.fact_id] : []),
  ];
  if (nominated.some((id) => !fact(id) || fact(id)!.mode !== mode.id))
    errors.push('Mode lacks exact source/mode ownership');
  for (const [key, property] of Object.entries(fieldProperties)) {
    const id = mode[key as keyof typeof fieldProperties];
    const f = id ? fact(id) : undefined;
    if (
      f &&
      (sourcePropertyContract(f.quantity, f.normalized.unit)?.id !== property ||
        qualifyEngineeringProperty(f, 'functional-v1').representation_errors.length)
    )
      errors.push('Mode limit uses a different authoritative property: ' + key);
    if (
      f &&
      typeof f.normalized.value === 'number' &&
      (!(f.normalized.value > 0) || !Number.isFinite(f.normalized.value))
    )
      errors.push('Invalid conditional mode limit');
  }
  const current = fact(mode.maximum_current_fact_id ?? '');
  const settingRule = mode.receiving_current_settings;
  if (
    settingRule &&
    (settingRule.operation !== 'minimum' ||
      !settingRule.setting_ids.length ||
      new Set(settingRule.setting_ids).size !== settingRule.setting_ids.length ||
      settingRule.setting_ids.some((id) => !id.trim()) ||
      sourcePropertyContract(fact(settingRule.fact_id)?.quantity ?? '', 'text')?.id !==
        'mode.receiving_current_setting_rule')
  )
    errors.push('Invalid source-owned receiving-current setting relationship');
  if (current && current.basis !== 'continuous' && !mode.maximum_duration_fact_id)
    errors.push('A non-continuous mode current requires a source-owned maximum duration');
  if (
    mode.recovery_duration_fact_id &&
    (!mode.recovery_policy ||
      !['completed', 'all_exits'].includes(mode.recovery_policy.after) ||
      sourcePropertyContract(fact(mode.recovery_policy.fact_id)?.quantity ?? '', 'text')?.id !==
        'mode.recovery_policy')
  )
    errors.push('Recovery requires its source-owned transition policy');
  for (const i of mode.interlocks) {
    const f = fact(i.fact_id);
    if (
      !i.any_of.length ||
      new Set(i.any_of).size !== i.any_of.length ||
      !f ||
      sourcePropertyContract(f.quantity, f.normalized.unit)?.id !== 'mode.required_interlock' ||
      f.normalized.value !== true
    )
      errors.push('Invalid source-owned mode interlock');
  }
  return errors;
}

export function evaluateConditionalMode(
  draft: SourceGroundedDraft,
  modes: readonly ConditionalOperatingMode[],
  selected: string | undefined,
  direction: 'forward' | 'reverse' | undefined,
  installed: InstalledModeState | undefined,
  point: {
    current_a?: number;
    input_current_a?: number;
    input_voltage_v?: number;
    output_voltage_v?: number;
    duration_s?: number;
    return_path_satisfied?: boolean;
  },
  factApplies?: (fact: SourceGroundedFact) => boolean,
): ModeCheck[] {
  const mode = modes.find((m) => m.id === selected);
  const checks: ModeCheck[] = [];
  const add = (
    id: string,
    truth: boolean | undefined,
    reason: string,
    ids: string[] = [],
    inputs?: unknown,
  ) => checks.push({ id, truth, reason, fact_ids: ids, inputs });
  add(
    'declared_mode',
    mode
      ? direction === undefined
        ? undefined
        : direction === mode.direction
      : selected === undefined
        ? undefined
        : false,
    'The actual direction and selected mode must match one exact source-owned mode.',
    mode?.source_fact_ids ?? modes.flatMap((m) => m.source_fact_ids),
  );
  if (!mode) return checks;
  const fact = (id: string | undefined): SourceGroundedFact | undefined =>
    id ? draft.facts.find((f) => f.id === id) : undefined;
  const usable = (f: SourceGroundedFact | undefined) =>
    f &&
    qualifyEngineeringProperty(f, 'functional-v1').typed &&
    (factApplies ? factApplies(f) : !f.conditions.length)
      ? f
      : undefined;
  add(
    'enabled',
    installed?.enabled,
    'Manual or configured mode enablement is an installed input.',
    mode.source_fact_ids,
  );
  for (const [key, actual] of [
    ['firmware_min_fact_id', installed?.firmware_version],
    ['software_min_fact_id', installed?.software_version],
  ] as const) {
    const f = fact(mode[key]);
    if (!f) continue;
    const q = usable(f);
    add(
      key,
      q && typeof q.normalized.value === 'string'
        ? compareModeVersions(actual, q.normalized.value)
        : undefined,
      'Installed firmware/control software must satisfy the source version predicate.',
      [f.id],
      { actual: actual ?? null, source: f.normalized.value },
    );
  }
  const hardware = fact(mode.hardware_revision_fact_id);
  if (hardware)
    add(
      'hardware_revision',
      usable(hardware) && installed?.hardware_revision !== undefined
        ? installed.hardware_revision === hardware.normalized.value
        : undefined,
      'A documented hardware restriction requires an exact installed match.',
      [hardware.id],
    );
  for (const [key, actual] of [
    ['source_voltage_range_fact_id', point.input_voltage_v],
    ['receiver_voltage_range_fact_id', point.output_voltage_v],
  ] as const) {
    const f = fact(mode[key]),
      q = usable(f),
      range = q?.normalized.value;
    add(
      key,
      actual !== undefined && range && typeof range === 'object' && 'min' in range
        ? actual >= range.min && actual <= range.max
        : undefined,
      'Directional terminal operating ranges require exact source evidence. A floor, ceiling or normal opposite-direction adjustment range supplies no missing range.',
      f ? [f.id] : mode.source_fact_ids,
    );
  }
  for (const i of mode.interlocks) {
    const values = i.any_of.map((key) => installed?.interlocks?.[key]);
    add(
      'interlock.' + i.fact_id,
      usable(fact(i.fact_id))
        ? values.includes(true)
          ? true
          : values.every((v) => v === false)
            ? false
            : undefined
        : undefined,
      'At least one documented alternative must satisfy each required interlock.',
      [i.fact_id],
      { alternatives: i.any_of, actual: values.map((v) => v ?? null) },
    );
  }
  const current = fact(mode.maximum_current_fact_id);
  const sourceCurrent = usable(fact(mode.maximum_input_current_fact_id));
  add(
    'source_current',
    sourceCurrent &&
      typeof sourceCurrent.normalized.value === 'number' &&
      point.input_current_a !== undefined
      ? point.input_current_a <= sourceCurrent.normalized.value
      : undefined,
    'The actual direction-specific source current also needs its own manufacturer ceiling; receiving current is not source current.',
    sourceCurrent ? [sourceCurrent.id] : mode.source_fact_ids,
  );
  if (!current)
    add(
      'current',
      undefined,
      'A direction-specific current rating is required; physical reversibility provides no rating.',
      mode.source_fact_ids,
    );
  if (current) {
    const q = usable(current),
      caps = [q?.normalized.value, installed?.output_current_limit_a];
    const complete = caps.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    add(
      'current',
      complete && point.current_a !== undefined
        ? point.current_a <= Math.min(...(caps as number[]))
        : undefined,
      'The direction-specific output ceiling and configured output limit constrain delivered current.',
      [current.id],
      {
        actual: point.current_a ?? null,
        source: current.normalized.value,
        configured: caps.slice(1).map((v) => v ?? null),
      },
    );
    add(
      'configured_input_current',
      point.input_current_a === undefined || installed?.input_current_limit_a === undefined
        ? undefined
        : point.input_current_a <= installed.input_current_limit_a,
      'Input current is Pin/Vin and is not interchangeable with receiving current.',
      [current.id],
      {
        actual: point.input_current_a ?? null,
        configured: installed?.input_current_limit_a ?? null,
      },
    );
  }
  if (mode.receiving_current_settings) {
    const rule = mode.receiving_current_settings;
    const settings = rule.setting_ids.map((id) => installed?.settings_a?.[id]);
    const complete =
      !!usable(fact(rule.fact_id)) &&
      settings.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    add(
      'receiving_current_settings',
      complete && point.current_a !== undefined
        ? point.current_a <= Math.min(...(settings as number[]))
        : undefined,
      'Apply the exact source-owned minimum of named settings to receiving current, separately from actual input current.',
      [rule.fact_id],
      {
        receiving_current_a: point.current_a ?? null,
        setting_ids: rule.setting_ids,
        settings_a: settings.map((v) => v ?? null),
      },
    );
  }
  for (const [key, actual, predicate] of [
    ['maximum_duration_fact_id', point.duration_s, 'max'],
    ['receiver_ceiling_fact_id', point.output_voltage_v, 'max'],
    ['source_floor_fact_id', point.input_voltage_v, 'floor'],
  ] as const) {
    const f = fact(mode[key]);
    if (!f) continue;
    const q = usable(f);
    const truth =
      q && typeof q.normalized.value === 'number' && actual !== undefined
        ? predicate === 'floor'
          ? point.current_a === 0 || actual > q.normalized.value
          : actual <= q.normalized.value
        : undefined;
    add(
      key,
      truth,
      'Actual source/receiver voltage and duration must satisfy the selected mode limits.',
      [f.id],
      { actual: actual ?? null, source: f.normalized.value },
    );
  }
  if (mode.requires_return_path)
    add(
      'return_path',
      point.return_path_satisfied,
      'The shared return requires its exact installed conductive path and current capacity.',
      mode.source_fact_ids,
    );
  if (modes.some((m) => m.recovery_duration_fact_id)) {
    const previous = installed?.previous;
    const old = modes.find((m) => m.id === previous?.mode_id);
    const recovery = fact(old?.recovery_duration_fact_id);
    add(
      'recovery',
      installed?.entry === 'initial'
        ? true
        : installed?.entry !== 'after_mode' || !previous || !old
          ? undefined
          : !previous.completed &&
              old.recovery_policy?.after === 'completed' &&
              usable(fact(old.recovery_policy.fact_id))
            ? true
            : !recovery
              ? true
              : usable(recovery) &&
                  typeof recovery.normalized.value === 'number' &&
                  previous.resting_s !== undefined
                ? previous.resting_s >= recovery.normalized.value
                : undefined,
      'A completed timed transfer requires its published recovery before the next transfer. Cancellation remains a distinct transition.',
      recovery ? [recovery.id] : mode.source_fact_ids,
    );
  }
  return checks;
}
