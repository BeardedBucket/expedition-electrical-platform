import type {
  DraftValue,
  SourceGroundedDraft,
  SourceGroundedFact,
} from './source-grounded-draft.js';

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
export function qualifyEngineeringProperty(
  fact: SourceGroundedFact,
  policy: 'legacy-v1' | 'functional-v1' = 'legacy-v1',
) {
  const definition = sourcePropertyContract(fact.quantity, fact.normalized.unit);
  // Legacy preparations and replays must reproduce their original binding
  // inventory. Protection publication bindings are an explicit authored opt-in.
  const contract =
    definition?.protection_observation && policy === 'legacy-v1' ? undefined : definition;
  // These exact historical author annotations describe non-equivalence, not an
  // unknown source value. Only the explicitly versioned functional consumer may
  // use that narrower nominal meaning. Every other source/model/duty hold stays
  // mandatory; legacy comparisons and replay retain their original abstention.
  const scopeNotes =
    policy === 'functional-v1'
      ? fact.unresolved_conditions.filter(
          (c) =>
            (contract?.functional_scope_guard === 'nominal_reference' &&
              c ===
                'Nominal transfer is not independently sourced measurement maximum, circuit ampacity or battery limit') ||
            (contract?.functional_scope_guard === 'nominal_clipping_power' &&
              c ===
                'Controller limits input power above nominal; not an absolute array power prohibition'),
        )
      : [];
  const unresolved = fact.unresolved_conditions.filter((c) => !scopeNotes.includes(c));
  const missing = [...unresolved];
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
  if (contract.protection_observation && typeof value === 'number' && value <= 0)
    missing.push('Protection rating must be positive');
  if (
    contract.dimension === 'count' &&
    (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
  )
    missing.push('Permission count must be a positive safe integer');
  if (!contract.bases.includes(fact.basis)) missing.push('Source rating basis differs from target');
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
  if (fact.engineering_use === 'source_support_only')
    missing.push('Reviewed as supporting evidence only; engineering use was not selected');
  if (
    fact.disposition === 'evidence_ambiguity' &&
    !(scopeNotes.length > 0 && unresolved.length === 0)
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
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const applies = (source: DraftValue, value: DraftValue) =>
  typeof source === 'object' && 'min' in source
    ? typeof value === 'number' && value >= source.min && value <= source.max
    : same(source, value);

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
  if (new Set(matched.map((f) => JSON.stringify(f.normalized))).size !== 1)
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
