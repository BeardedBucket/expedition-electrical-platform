import type {
  DraftValue,
  SourceGroundedDraft,
  SourceGroundedFact,
} from './source-grounded-draft.js';
import { sameEngineeringValue } from './engineering-value.js';

import {
  qualifiedEngineeringProperties,
  type PropertyPredicate,
} from './engineering-property-definitions.js';
export {
  qualifiedEngineeringProperties,
  type PropertyPredicate,
  type EngineeringPropertyContract,
} from './engineering-property-definitions.js';

export const sourcePropertyContract = (quantity: string, unit?: string) => {
  const matches = qualifiedEngineeringProperties.filter((p) => p.quantities.includes(quantity));
  const exact = unit === undefined ? matches : matches.filter((p) => p.unit === unit);
  // Some publisher concepts (self-consumption) are stated as either current or
  // power. Exact units select their distinct typed meanings. Omitted/unsupported
  // units cannot silently select the first catalog entry in an ambiguous case.
  return exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : undefined;
};
// A time rating alone does not establish a discharge test. Both the reviewed
// publication and the project comparison must name the same protocol. Keep
// the strict per-cell endpoint separate from a pack cutoff or a BMS setting.
export function capacityTestProtocolErrors(conditions: SourceGroundedFact['conditions']) {
  const positive = (value: DraftValue) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0;
  const protocol: [string, string, (value: DraftValue) => boolean][] = [
    ['capacity_test_hours', 'h', positive],
    [
      'capacity_test_temperature_c',
      'degC',
      (value) => typeof value === 'number' && Number.isFinite(value) && value > -273.15,
    ], // Absolute zero.
    ['capacity_test_voltage_above_v_per_cell', 'V/cell', positive],
    ['capacity_test_method', 'text', (value) => value === 'constant_rate'],
    ['capacity_test_performance', 'text', (value) => value === 'peak'],
  ];
  const errors: string[] = [];
  for (const [key, unit, valid] of protocol) {
    const matches = conditions.filter((c) => c.key === key);
    if (matches.length !== 1 || matches[0]!.unit !== unit || !valid(matches[0]!.value))
      errors.push('Missing or unsupported ' + key + ' (' + unit + ')');
  }
  for (const condition of conditions)
    if (!protocol.some(([key]) => key === condition.key))
      errors.push('Additional test condition requires interpretation: ' + condition.key);
  return errors;
}

export const isInverterNoLoadMeasurement = (fact: SourceGroundedFact) =>
  fact.quantity === 'no_load_current_less_than' &&
  fact.mode === 'inversion' &&
  fact.conditions.some((c) => c.key === 'output_power_w');

// Compatibility decoder for the two historical annotations that were filed
// as unresolved_conditions. A terminal full stop is editorial. Never interpret
// arbitrary prose or use this fallback on a structured record.
function historicalScopeNotes(fact: SourceGroundedFact, guard?: string) {
  const legacy =
    guard === 'nominal_reference'
      ? 'Nominal transfer is not independently sourced measurement maximum, circuit ampacity or battery limit'
      : guard === 'nominal_clipping_power'
        ? 'Controller limits input power above nominal; not an absolute array power prohibition'
        : undefined;
  return legacy
    ? fact.unresolved_conditions.filter((text) => text === legacy || text === legacy + '.')
    : [];
}

export function qualifyEngineeringProperty(
  fact: SourceGroundedFact,
  policy: 'legacy-v1' | 'functional-v1' = 'legacy-v1',
) {
  const definition = sourcePropertyContract(fact.quantity, fact.normalized.unit);
  // Legacy preparations and replays must reproduce their original binding
  // inventory. Protection publication bindings are an explicit authored opt-in.
  const contract =
    definition?.protection_observation && policy === 'legacy-v1' ? undefined : definition;
  const legacyNotes =
    policy === 'functional-v1' && !fact.scope
      ? historicalScopeNotes(fact, contract?.functional_scope_guard)
      : [];
  const scopeNotes = fact.scope?.explanations ?? legacyNotes;
  const unresolved = [
    ...fact.unresolved_conditions.filter((c) => !legacyNotes.includes(c)),
    ...(fact.scope?.restrictions.map((r) => r.reason + ': ' + r.detail) ?? []),
  ];
  const missing = [...unresolved];
  if (
    fact.scope &&
    fact.scope.use !== 'declared' &&
    (policy !== 'functional-v1' || contract?.functional_scope_guard !== fact.scope.use)
  )
    missing.push('Scope does not authorize this property use');
  if (!contract)
    return {
      contract: null,
      missing: ['No authoritative typed engineering contract; retained source assertion'],
      representation_errors: ['No authoritative typed engineering contract'],
      typed: false,
    };
  const value = fact.normalized.value;
  const shape =
    typeof value === 'object'
      ? 'min' in value
        ? 'range'
        : 'dimensions'
      : typeof value === 'string'
        ? 'text'
        : typeof value;
  if (fact.normalized.unit !== contract.unit)
    missing.push('Exact contract unit not provided; no implicit conversion');
  if (shape !== contract.shape) missing.push('Source value shape differs from target');
  const scoped = (keys: string[], mode: string) => {
    if (
      fact.mode !== mode ||
      fact.conditions.length !== keys.length ||
      keys.some((key) => !fact.conditions.some((c) => c.key === key))
    )
      missing.push('Exact instruction mode and condition set required');
  };
  const condition = (key: string, unit: string) =>
    fact.conditions.find((c) => c.key === key && c.unit === unit)?.value;
  switch (fact.quantity) {
    case 'cycle_reference_capacity':
      scoped([], 'charge');
      if (typeof value !== 'number' || !(value > 0))
        missing.push('Positive charge-specific capacity required');
      break;
    case 'initial_charge_current_lt_c_over':
    case 'cycle_charge_voltage_window': {
      scoped(['reference_temperature_c', 'monobloc_class_v'], 'charge');
      const pack = condition('monobloc_class_v', 'V');
      if (typeof pack !== 'number' || pack <= 0) missing.push('Positive monobloc class required');
      if (
        typeof condition('reference_temperature_c', 'degC') !== 'number' ||
        (typeof value === 'number'
          ? value <= 0
          : typeof value !== 'object' ||
            !('min' in value) ||
            value.min <= 0 ||
            value.max < value.min)
      )
        missing.push('Valid reference temperature and positive charge limit required');
      break;
    }
    case 'charger_start_voltage':
    case 'charger_stop_voltage': {
      const start = fact.quantity === 'charger_start_voltage';
      scoped(
        ['alternator_type', 'ign_required', ...(start ? ['minimum_duration_s'] : [])],
        'charging',
      );
      const dwell = condition('minimum_duration_s', 's');
      if (
        !['conventional', 'smart'].includes(String(condition('alternator_type', 'text'))) ||
        typeof condition('ign_required', 'boolean') !== 'boolean' ||
        typeof value !== 'number' ||
        value <= 0 ||
        (start && !(typeof dwell === 'number' && dwell > 0))
      )
        missing.push(
          'Explicit alternator class, ignition dependency and trigger conditions required',
        );
      break;
    }
    case 'starter_battery_type':
      scoped([], 'charging');
      if (typeof value !== 'string' || !/^[a-z][a-z0-9-]*$/.test(value))
        missing.push('A single explicitly supported starter type is required');
      break;
    case 'charge_program_by_jumper':
      scoped(
        ['jumper_state', ...(value === 'flooded' ? ['includes_equalization'] : [])],
        'charging',
      );
      if (
        !['installed', 'removed'].includes(String(condition('jumper_state', 'text'))) ||
        !['sealed', 'flooded'].includes(String(value)) ||
        (value === 'flooded' && condition('includes_equalization', 'boolean') !== true)
      )
        missing.push('Jumper state and complete published program restrictions required');
      break;
  }
  if (contract.protection_observation && typeof value === 'number' && value <= 0)
    missing.push('Protection rating must be positive');
  if (
    contract.dimension === 'count' &&
    (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
  )
    missing.push('Permission count must be a positive safe integer');
  if (!contract.bases.includes(fact.basis)) missing.push('Source rating basis differs from target');
  if (
    ['charge_power_limit', 'rated_charge_current', 'rated_discharge_current'].includes(
      fact.quantity,
    )
  ) {
    const load = fact.quantity === 'rated_discharge_current';
    if (
      !(load ? fact.mode === 'load_output' : ['charging', 'solar_charging'].includes(fact.mode)) ||
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      fact.conditions.some(
        (c) => c.key === 'function_scope' && (c.unit !== 'text' || c.value !== 'charge_controller'),
      )
    )
      missing.push('A positive controller output rating requires its exact charging or load mode');
    const voltage = fact.conditions.find((c) => c.key === 'battery_voltage_v');
    if (
      (fact.quantity === 'charge_power_limit' || voltage !== undefined) &&
      (voltage?.unit !== 'V' ||
        typeof voltage.value !== 'number' ||
        !Number.isFinite(voltage.value) ||
        voltage.value <= 0)
    )
      missing.push('The controller rating requires one positive nominal battery class in V');
  }
  if (fact.quantity === 'continuous_dc_draw' || fact.quantity === 'supply_voltage_ceiling') {
    const supply = fact.quantity === 'supply_voltage_ceiling';
    const scopes = supply ? ['distribution'] : ['inverter', 'inverter_charger'];
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      fact.mode !== (supply ? 'all' : 'inversion') ||
      fact.conditions.some(
        (c) =>
          c.key === 'function_scope' &&
          (c.unit !== 'text' || typeof c.value !== 'string' || !scopes.includes(c.value)),
      )
    )
      missing.push('A positive DC input publication requires its exact function and mode');
  }
  // A conditional inverter measurement opts in via the explicit output point.
  // Existing state-only current publications keep their historical contract.
  if (
    isInverterNoLoadMeasurement(fact) &&
    (fact.electrical_domain !== 'dc' ||
      fact.direction !== 'input' ||
      fact.basis !== 'measurement' ||
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      !fact.conditions.some((c) => c.key === 'output_power_w' && c.unit === 'W' && c.value === 0) ||
      !fact.conditions.some(
        (c) =>
          c.key === 'ambient_temperature_c' &&
          c.unit === 'degC' &&
          typeof c.value === 'number' &&
          Number.isFinite(c.value),
      ))
  )
    missing.push(
      'The measured inverter no-load bound needs zero output watts and its explicit ambient temperature',
    );
  if (contract.specialized_consumer === 'batteryFunctionalCeiling') {
    const modes: Record<string, string> = {
      continuous_charge_current_ceiling: 'charge',
      continuous_discharge_current_ceiling: 'discharge',
      series_count_ceiling: 'series_bank',
      parallel_count_ceiling: 'parallel_bank',
    };
    if (
      fact.mode !== modes[fact.quantity] ||
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      fact.conditions.some(
        (c) => c.key !== 'function_scope' || c.unit !== 'text' || c.value !== 'battery',
      )
    )
      missing.push(
        'Battery outer ceiling requires a positive unconditional value within its exact mode',
      );
  }
  if (
    fact.quantity === 'dc_terminal_tightening_torque_range' &&
    (fact.mode !== 'all' ||
      typeof value !== 'object' ||
      !('min' in value) ||
      value.min <= 0 ||
      fact.conditions.length !== 1 ||
      fact.conditions[0]?.key !== 'connection_point_id' ||
      fact.conditions[0]?.unit !== 'text' ||
      typeof fact.conditions[0]?.value !== 'string')
  )
    missing.push('Tightening torque requires its exact connection point');
  if (contract.domains && !contract.domains.includes(fact.electrical_domain))
    missing.push('Electrical domain unproven or incompatible');
  if (contract.directions && !contract.directions.includes(fact.direction))
    missing.push('Port direction unproven or incompatible');
  if (
    ['voltage', 'current', 'power', 'apparent_power'].includes(contract.dimension) &&
    fact.direction === 'unknown'
  )
    missing.push('Port direction unproven or incompatible');
  // Representation and qualification are separate. A typed binding may retain
  // a source hold; the consumer cannot treat that binding as an applicable YES.
  const representation_errors = missing.slice(unresolved.length);
  if (fact.quantity === 'dc_load_draw') {
    const speed = fact.conditions.filter((c) => c.key === 'speed');
    const voltage = fact.conditions.filter((c) => c.key === 'input_voltage_v');
    if (
      typeof value !== 'number' ||
      value <= 0 ||
      !Number.isFinite(value) ||
      speed.length !== 1 ||
      speed[0]!.unit !== 'text' ||
      typeof speed[0]!.value !== 'string' ||
      !speed[0]!.value.trim() ||
      voltage.length !== 1 ||
      voltage[0]!.unit !== 'V' ||
      typeof voltage[0]!.value !== 'number' ||
      voltage[0]!.value <= 0
    )
      missing.push(
        'A draw comparison requires a positive input current, supply voltage and named speed',
      );
  }
  if (contract.specialized_consumer === 'batteryTestedCapacity') {
    if (fact.mode !== 'discharge' || fact.disposition !== 'typed_consumer')
      missing.push('An explicit discharge test interpretation is required');
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
      missing.push('Tested capacity must be positive in Ah');
    missing.push(
      ...capacityTestProtocolErrors(
        fact.conditions.filter(
          (c) => !(c.key === 'function_scope' && c.unit === 'text' && c.value === 'battery'),
        ),
      ),
    );
  }
  if (fact.engineering_use === 'source_support_only')
    missing.push('Reviewed as supporting evidence only; engineering use was not selected');
  if (
    fact.disposition === 'evidence_ambiguity' &&
    !(legacyNotes.length > 0 && unresolved.length === 0)
  )
    missing.push('Source disposition is ambiguous');
  // A negative signed observation is not a modeled demand-magnitude ceiling or
  // minimum clearance. Preserve it as source evidence without inventing a NO.
  if (
    contract.predicate &&
    contract.dimension !== 'temperature' &&
    typeof value === 'number' &&
    value < 0
  )
    missing.push('Signed source value is not a modeled magnitude limit');
  if (
    fact.basis === 'peak' &&
    !fact.conditions.some((c) => ['duration', 'duration_s'].includes(c.key) && c.unit === 's')
  )
    missing.push('Peak duration not represented');
  if (
    contract.dimension === 'temperature' &&
    !(policy === 'functional-v1' && contract.temperature_point) &&
    !fact.conditions.some(
      (c) =>
        c.key === 'measurement_point' &&
        c.unit === 'text' &&
        typeof c.value === 'string' &&
        c.value !== 'unknown',
    )
  )
    missing.push('Temperature measurement point unproven');
  if (
    policy === 'functional-v1' &&
    contract.temperature_point &&
    fact.conditions.some(
      (c) => c.key === 'measurement_point' && c.value !== contract.temperature_point,
    )
  )
    missing.push('Explicit temperature location contradicts the authoritative property meaning');
  if (['pv_voc', 'pv_vmp', 'pv_isc', 'pv_imp', 'pv_pmax'].includes(fact.quantity)) {
    for (const [key, unit] of [
      ['module_temperature_c', 'degC'],
      ['irradiance_w_m2', 'W/m2'],
      ['spectrum', 'text'],
    ])
      if (!fact.conditions.some((c) => c.key === key && c.unit === unit))
        missing.push('PV reference condition missing: ' + key);
  }
  if (
    ['beta_voc', 'alpha_isc', 'gamma_pmax'].includes(fact.quantity) &&
    !fact.conditions.some(
      (c) =>
        c.key === 'coefficient_temperature_c' &&
        c.unit === 'degC' &&
        typeof c.value === 'object' &&
        'min' in c.value,
    )
  )
    missing.push('Coefficient temperature validity domain unproven; no extrapolation');
  return {
    contract,
    missing,
    representation_errors,
    typed: missing.length === 0,
    scope_notes: scopeNotes,
  };
}

export function proposedEngineeringPropertyBindings(draft: SourceGroundedDraft) {
  return draft.facts.flatMap((f) => {
    const assessment = qualifyEngineeringProperty(f);
    return f.engineering_use !== 'source_support_only' &&
      assessment.contract &&
      !assessment.representation_errors.length
      ? [{ property_id: assessment.contract.id, fact_id: f.id }]
      : [];
  });
}

/** A ceiling must qualify independently of the operating rating. A competing
 * claim for the same ceiling keeps the assertion held. */
export function readAuthoredBatteryCeiling(claims: readonly SourceGroundedFact[]) {
  const ceiling = claims[0]?.normalized.value;
  if (
    typeof ceiling !== 'number' ||
    !claims.every((f) => {
      const property = qualifyEngineeringProperty(f, 'functional-v1');
      return (
        property.contract?.specialized_consumer === 'batteryFunctionalCeiling' &&
        property.typed &&
        f.normalized.value === ceiling
      );
    })
  )
    return undefined;
  return { ceiling, ids: claims.map((f) => f.id) };
}

/** Inspect actual typed profile projections, not a second property catalog.
 * Source retention and evidence records themselves are excluded: their mere
 * presence cannot be reported as an already populated typed canonical field. */
export function engineeringPropertyEvidencePaths(profile: unknown, factId: string): string[] {
  const paths: string[] = [];
  const visit = (value: unknown, path: string) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((v, i) => visit(v, `${path}[${i}]`));
      return;
    }
    const object = value as Record<string, unknown>;
    if (Array.isArray(object.evidence_ids) && object.evidence_ids.includes(factId))
      paths.push(path);
    for (const [key, child] of Object.entries(object))
      if (!['source_specification', 'evidence', 'property_bindings', 'evidence_ids'].includes(key))
        visit(child, `${path}.${key}`);
  };
  visit(profile, 'engineering_profile');
  return paths;
}

export interface EngineeringPropertyRequirement {
  property_id: string;
  mode: string;
  basis: SourceGroundedFact['basis'];
  direction: SourceGroundedFact['direction'];
  electrical_domain: SourceGroundedFact['electrical_domain'];
  unit: string;
  value: number | string;
  predicate: PropertyPredicate;
  conditions: SourceGroundedFact['conditions'];
}
const applies = (source: DraftValue, value: DraftValue) =>
  typeof source === 'object' && 'min' in source
    ? typeof value === 'number' && value >= source.min && value <= source.max
    : sameEngineeringValue(source, value);

/** Additive backend consumer for condition-qualified canonical properties.
 * A comparison can prove a bounded NO; a successful provisional comparison
 * remains UNRESOLVED overall. No source decision, product approval, physical
 * installation or full supported-function completeness is fabricated here. */
export function compareEngineeringProperty(
  draft: SourceGroundedDraft,
  requirement: EngineeringPropertyRequirement,
) {
  const contract = qualifiedEngineeringProperties.find((p) => p.id === requirement.property_id);
  if (
    !contract ||
    !contract.predicate ||
    requirement.predicate !== contract.predicate ||
    requirement.unit !== contract.unit
  )
    throw Error('Unknown/incompatible authoritative property requirement');
  if (!Number.isFinite(requirement.value) && typeof requirement.value !== 'string')
    throw Error('Nonfinite property requirement');
  if (
    typeof requirement.value === 'number' &&
    requirement.value < 0 &&
    contract.dimension !== 'temperature'
  )
    throw Error('Demand must be a nonnegative magnitude');
  if (new Set(requirement.conditions.map((c) => c.key)).size !== requirement.conditions.length)
    throw Error('Competing requirement predicates');
  const facts = draft.facts.filter(
    (f) =>
      contract.quantities.includes(f.quantity) &&
      f.mode === requirement.mode &&
      f.basis === requirement.basis &&
      f.direction === requirement.direction &&
      f.electrical_domain === requirement.electrical_domain,
  );
  const matched = facts.filter(
    (f) =>
      qualifyEngineeringProperty(f).typed &&
      f.conditions.every((c) => {
        // This generic comparison has no canonical function binding. A
        // requested condition cannot select another function's authority.
        if (c.key === 'function_scope') return false;
        const provided = requirement.conditions.find((v) => v.key === c.key && v.unit === c.unit);
        return provided !== undefined && applies(c.value, provided.value);
      }),
  );
  const output = (comparison: 'BLOCKED' | 'SATISFIED' | 'UNRESOLVED', reason: string) => ({
    version: 'engineering-property-comparison.v1' as const,
    property_id: contract.id,
    comparison,
    status: comparison === 'BLOCKED' ? ('BLOCKED' as const) : ('UNRESOLVED' as const),
    reason,
    fact_ids: matched.map((f) => f.id),
    authority:
      'Unreviewed source diagnostic; product/source/installation authority remains required',
  });
  if (!matched.length)
    return output('UNRESOLVED', 'Exact rating meaning or all source conditions unproven');
  if (contract.specialized_consumer === 'batteryFunctionalCeiling') {
    const scope =
      contract.dimension === 'current'
        ? { key: 'duty', value: 'continuous', unit: 'text' }
        : {
            key: requirement.mode === 'series_bank' ? 'parallel_count' : 'series_count',
            value: 1,
            unit: 'count',
          };
    const ceiling =
      matched.length === facts.length ? readAuthoredBatteryCeiling(matched) : undefined;
    if (
      draft.product.role_proposal?.product_role !== 'battery' ||
      !requirement.conditions.some(
        (condition) =>
          condition.key === scope.key &&
          condition.unit === scope.unit &&
          condition.value === scope.value,
      ) ||
      !ceiling ||
      typeof requirement.value !== 'number' ||
      (contract.dimension === 'count' &&
        (!Number.isSafeInteger(requirement.value) || requirement.value < 1))
    )
      return output(
        'UNRESOLVED',
        'A unique source ceiling and an explicit battery duty or arrangement are required',
      );
    return requirement.value > ceiling.ceiling
      ? output('BLOCKED', 'Demand exceeds the established battery outer ceiling')
      : output(
          'UNRESOLVED',
          'Within the outer ceiling; an applicable operating rating is still required',
        );
  }
  // Preserve every applicable source ID, including corroborating statements.
  // The scope and predicate filters above must run before comparing values.
  if (!matched.every((f) => sameEngineeringValue(f.normalized, matched[0]!.normalized)))
    return output('UNRESOLVED', 'Competing applicable ratings require human reconciliation');
  const value = matched[0]!.normalized.value;
  const okay =
    contract.predicate === 'within_range' &&
    typeof value === 'object' &&
    'min' in value &&
    typeof requirement.value === 'number'
      ? requirement.value >= value.min && requirement.value <= value.max
      : contract.predicate === 'at_most' &&
          typeof value === 'number' &&
          typeof requirement.value === 'number'
        ? requirement.value <= value
        : contract.predicate === 'at_least' &&
            typeof value === 'number' &&
            typeof requirement.value === 'number'
          ? requirement.value >= value
          : contract.predicate === 'equals'
            ? value === requirement.value
            : undefined;
  return output(
    okay === undefined ? 'UNRESOLVED' : okay ? 'SATISFIED' : 'BLOCKED',
    okay === undefined
      ? 'Incompatible scalar/range'
      : 'Compared exact source rating with every retained predicate',
  );
}
