import type {
  FunctionalEngineeringCheck,
  FunctionalEngineeringUse,
} from './engineering-functions.js';
import type { SourceGroundedFact as Fact } from './source-grounded-draft.js';
import { qualifyEngineeringProperty } from './qualified-engineering-properties.js';

// These predicates answer narrow questions about a *proposed* control point.
// They neither operate equipment nor substitute for verified charging settings.
export function chargingInstructionChecks(
  kind: string,
  use: FunctionalEngineeringUse,
  facts: Fact[],
) {
  const checks: {
    cause?: FunctionalEngineeringCheck['cause'];
    suffix: string;
    truth: boolean | undefined;
    reason: string;
    ids: string[];
    inputs: Record<string, unknown>;
  }[] = [];
  const get = (rows: Fact['conditions'], key: string, unit = 'text') =>
    rows.find((c) => c.key === key && c.unit === unit)?.value;
  const project = (key: string, unit?: string) => get(use.conditions, key, unit);
  const emit = (
    suffix: string,
    truth: boolean | undefined,
    reason: string,
    source: Fact[],
    inputs: Record<string, unknown>,
    missing?: FunctionalEngineeringCheck['cause'],
  ) => {
    // The generic installed-input default cannot diagnose a missing source.
    const cause = truth === undefined ? missing : undefined;
    checks.push({ suffix, truth, reason, cause, ids: source.map((f) => f.id), inputs });
  };
  // Require exactly one active assertion, even for NO. Competing instructions
  // must not be resolved by document order. The authoring gate deduplicates
  // repeated statements on the same publication before selection.
  function one(rows: Fact[]) {
    const f = rows.length === 1 ? rows[0] : undefined;
    return f?.disposition === 'typed_consumer' &&
      qualifyEngineeringProperty(f, 'functional-v1').typed
      ? f
      : undefined;
  }
  if (
    kind === 'battery' &&
    use.mode === 'charge' &&
    use.direction !== 'forward' &&
    project('cycle_phase') === 'initial'
  ) {
    const temp = project('cycle_reference_c', 'degC');
    const pack = project('monobloc_class_v', 'V');
    const atReference = (quantity: string) => facts.filter((f) => f.quantity === quantity);
    const voltage = atReference('cycle_charge_voltage_window'),
      rule = atReference('initial_charge_current_lt_c_over');
    const atPoint = (rows: Fact[]) =>
      rows.filter(
        (f) =>
          get(f.conditions, 'reference_temperature_c', 'degC') === temp &&
          get(f.conditions, 'monobloc_class_v', 'V') === pack,
      );
    const applicable = (rows: Fact[]) => {
      const f = one(atPoint(rows));
      return f &&
        typeof pack === 'number' &&
        get(f.conditions, 'monobloc_class_v', 'V') === pack &&
        typeof temp === 'number' &&
        get(f.conditions, 'reference_temperature_c', 'degC') === temp
        ? f.normalized.value
        : undefined;
    };
    const range = applicable(voltage),
      divisor = applicable(rule);
    const demand = use.input_voltage_v;
    emit(
      'cycle_voltage',
      demand !== undefined && demand > 0 && typeof range === 'object' && 'min' in range
        ? demand >= range.min && demand <= range.max
        : undefined,
      !voltage.length
        ? 'Cycle charge voltage evidence missing.'
        : !range
          ? 'Establish the monobloc class and published temperature reference and resolve any conflicting window.'
          : demand === undefined
            ? 'Provide the proposed constant voltage.'
            : 'Compare the proposed cycle voltage at the published reference only. Float service and actual temperature remain separate.',
      voltage,
      {
        requested_v: demand ?? null,
        window_v: range ?? null,
        reference_c: temp ?? null,
        monobloc_class_v: pack ?? null,
      },
      !voltage.length
        ? 'SOURCE_NOT_ESTABLISHED'
        : !range && temp !== undefined && pack !== undefined
          ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
          : undefined,
    );
    // C is the specific manufacturer reference for this instruction. A nominal
    // discharge capacity, user-entered number or different protocol cannot fill it.
    const capacity = atReference('cycle_reference_capacity');
    const rating = one(capacity);
    const ah =
      rating && rating.source_id === one(atPoint(rule))?.source_id
        ? rating.normalized.value
        : undefined;
    const actual = use.current_a;
    const limit =
      typeof ah === 'number' &&
      typeof divisor === 'number' &&
      divisor > 0 &&
      Number.isFinite(ah / divisor)
        ? ah / divisor
        : undefined;
    emit(
      'initial_cycle_current',
      limit !== undefined && actual !== undefined && actual >= 0 ? actual < limit : undefined,
      !rule.length
        ? 'No published initial-cycle inequality.'
        : !divisor
          ? 'Confirm the C-rate instruction, monobloc class and reference temperature.'
          : !limit
            ? 'The same publication must identify the Ah basis of C for initial charging. A printed discharge capacity cannot supply it.'
            : actual === undefined
              ? 'Provide initial charging current.'
              : 'Initial current must be strictly below the stated capacity divided by the specified hours.',
      [...rule, ...capacity],
      {
        comparison: 'strictly_less',
        current_a: actual ?? null,
        divisor_h: divisor ?? null,
        reference_ah: ah ?? null,
        limit_a: limit ?? null,
      },
      !rule.length || !capacity.length
        ? 'SOURCE_NOT_ESTABLISHED'
        : !limit && temp !== undefined && pack !== undefined
          ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
          : undefined,
    );
  }
  if (kind !== 'charge_controller' || use.mode !== 'charging' || use.direction === 'reverse')
    return checks;
  // A listed starter type is positive evidence only. Another type, a
  // configured profile or the auxiliary list cannot establish exclusion.
  const starter = project('starter_chemistry');
  if (starter !== undefined) {
    const rows = facts.filter((f) => f.quantity === 'starter_battery_type');
    const listed = one(rows)?.normalized.value;
    const supported = typeof listed === 'string' && listed === starter;
    emit(
      'starter_chemistry',
      supported ? true : undefined,
      supported
        ? 'Published starter type matches the proposed source. Auxiliary chemistry remains independent.'
        : 'Establish exact model and starter input support for the requested chemistry. Absence is not an exclusion.',
      rows,
      { requested: starter, listed: listed ?? null },
      rows.length && !listed ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE' : 'SOURCE_NOT_ESTABLISHED',
    );
  }
  const type = project('alternator_type');
  if (type !== undefined) {
    for (const [suffix, quantity] of [
      ['start_condition', 'charger_start_voltage'],
      ['above_stop_voltage', 'charger_stop_voltage'],
    ] as const) {
      const rows = facts.filter(
        (f) => f.quantity === quantity && get(f.conditions, 'alternator_type') === type,
      );
      const f = one(rows),
        threshold = f?.normalized.value;
      const ignition = f && get(f.conditions, 'ign_required', 'boolean');
      const seconds = f && get(f.conditions, 'minimum_duration_s', 's');
      const ign = project('ign_asserted', 'boolean');
      const voltage = use.input_voltage_v;
      const start = quantity === 'charger_start_voltage';
      const missing = !f
        ? 'No unique qualified control instruction for the requested alternator and mode.'
        : use.source_present !== true
          ? 'An applied source is needed for this voltage probe.'
          : voltage === undefined
            ? 'Specify the sensed starter voltage.'
            : ignition === true && ign === undefined
              ? 'The selected mode requires the ignition signal state.'
              : start && use.duration_s === undefined
                ? 'Specify the sustained interval at the sensed voltage.'
                : undefined;
      const test =
        missing || typeof voltage !== 'number' || typeof threshold !== 'number'
          ? undefined
          : (!ignition || ign === true) &&
            (start
              ? typeof seconds === 'number' && use.duration_s! >= seconds && voltage >= threshold
              : voltage > threshold);
      emit(
        suffix,
        test,
        missing ??
          (start
            ? 'Start threshold and required dwell at the proposed point. This does not establish delivered current.'
            : 'Check that the applied voltage remains above the stop point. No latched state is inferred.'),
        rows,
        {
          alternator_type: type,
          sensed_v: voltage ?? null,
          threshold_v: threshold ?? null,
          required_s: seconds ?? null,
          duration_s: use.duration_s ?? null,
          ign_required: ignition ?? null,
          ign_asserted: ign ?? null,
          source_present: use.source_present ?? null,
        },
        !rows.length
          ? 'SOURCE_NOT_ESTABLISHED'
          : !f
            ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
            : undefined,
      );
    }
  }
  const state = project('jumper_state');
  if (state !== undefined) {
    const rows = facts.filter(
      (f) =>
        f.quantity === 'charge_program_by_jumper' && get(f.conditions, 'jumper_state') === state,
    );
    const f = one(rows),
      selected = f?.normalized.value;
    const desired = project('requested_program');
    emit(
      'program_selection',
      f && typeof selected === 'string' ? desired === undefined || desired === selected : undefined,
      !['installed', 'removed'].includes(String(state))
        ? 'Confirm the proposed jumper state. No default is assumed.'
        : !f
          ? 'The selected publication needs an unambiguous profile for this state.'
          : 'Proposed state identifies a published program only. Verify battery suitability, equalization and actual configuration separately.',
      rows,
      {
        proposed_state: state,
        program: selected ?? null,
        requested_program: desired ?? null,
        equalization: f ? (get(f.conditions, 'includes_equalization', 'boolean') ?? null) : null,
      },
      !['installed', 'removed'].includes(String(state))
        ? undefined
        : !rows.length
          ? 'SOURCE_NOT_ESTABLISHED'
          : !f
            ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
            : undefined,
    );
  }
  return checks;
}
