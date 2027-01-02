import {
  assertEvaluationContext,
  canUseEngineeringPredicate,
  type EngineeringEvaluationContext,
} from './evaluation-authority.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import { evaluateOperatingHeadroom } from './operating-headroom.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';
import { scopeFunctionalEvidence } from './functional-evidence-scope.js';
import {
  evaluateFunctionalDiagnostic,
  batteryDirectionForMode,
  declaredFunctionalRatingDuty,
  functionalMeasurementApplicabilityBasis,
  functionalDecisionBasis,
  referencePowerDecisionBasis,
  separatePowerDecisionBasis,
  functionalRatingApplicabilityBasis,
  functionalCheckStatus,
  type FunctionalEngineeringCheck,
  type FunctionalEngineeringContext,
  type FunctionalEngineeringResult,
} from './engineering-functions.js';

export type FunctionalDutyAdmission =
  NonNullable<FunctionalEngineeringContext['duty_binding']> | 'independent-interfaces.v1' | boolean;

/** Replay a complete recorded evaluation at the newest revision it actually
 * used. Earlier independent-domain and duty rules never implied permission
 * to reinterpret the battery point in an old recommendation or bridge. */
export function recordedFunctionalAdmission(
  inputs: readonly WholeSystemEvaluationInput[],
): FunctionalDutyAdmission {
  const contexts = inputs.map((input) => input.requirements.functional_engineering);
  if (contexts.some((context) => context?.battery_point_basis || context?.solar_path_basis))
    return true;
  if (
    inputs.some((input) => input.architecture.power_topology.published_domain_basis) ||
    contexts.some((context) => context?.battery_interface_basis)
  )
    return 'independent-interfaces.v1';
  const bases = contexts.map((context) => context?.duty_binding);
  if (bases.includes('functional-rating-duty.v2')) return 'functional-rating-duty.v2';
  return bases.includes('functional-rating-duty.v1') ? 'functional-rating-duty.v1' : false;
}

/** Keep the interpretation in the request for exact selector and Passport
 * reconstruction. Older stored functional inputs retain their existing shape. */
export function currentFunctionalRatingContext(
  context: FunctionalEngineeringContext,
  currentRatingDuty: FunctionalDutyAdmission = true,
  operatingPoint = context.operating_point !== undefined,
  catalog: readonly ComponentLibraryRecord[] = [],
): FunctionalEngineeringContext {
  if (context.version !== 'functional-engineering.v2') return context;
  let rated: FunctionalEngineeringContext = !context.rating_applicability
    ? {
        ...context,
        rating_applicability: context.uses.some(
          ({ required_accuracy_percent }) => required_accuracy_percent !== undefined,
        )
          ? functionalMeasurementApplicabilityBasis
          : functionalRatingApplicabilityBasis,
      }
    : context;
  if (currentRatingDuty && !rated.duty_binding) {
    const separateChargeDuty =
      currentRatingDuty !== 'functional-rating-duty.v1' &&
      rated.uses.some(
        (use) =>
          use.direction === 'reverse' &&
          (use.rating_basis ?? declaredFunctionalRatingDuty(use)) === 'continuous',
      );
    if (separateChargeDuty || rated.uses.some((use) => use.rating_basis))
      rated = {
        ...rated,
        duty_binding: separateChargeDuty
          ? 'functional-rating-duty.v2'
          : 'functional-rating-duty.v1',
      };
  }
  if (
    !rated.decision_basis &&
    (rated.arrays?.length ||
      rated.uses.some(
        (use) =>
          use.frequency_hz !== undefined ||
          use.ac_relationship !== undefined ||
          use.required_rating_checks?.some(
            (check) => check === 'ac_frequency' || check === 'maximum_dc_input_current',
          ) ||
          (use.output_power_w ?? 0) > 0,
      ))
  )
    rated = {
      ...rated,
      decision_basis: rated.arrays?.some((array) => array.controller_use_id !== null)
        ? referencePowerDecisionBasis
        : rated.uses.some((use) => (use.output_power_w ?? 0) > 0)
          ? separatePowerDecisionBasis
          : functionalDecisionBasis,
    };
  // The interface is selected by the operating role, independently of
  // whether a publication happens to provide a usable terminal envelope.
  if (
    (currentRatingDuty === true || currentRatingDuty === 'independent-interfaces.v1') &&
    // An explicit legacy power request selected the original combined
    // obligation contract. Do not upgrade its revision on reconstruction.
    context.decision_basis !== functionalDecisionBasis &&
    !rated.battery_interface_basis &&
    rated.uses.some((use) => use.mode === 'charging')
  )
    rated = { ...rated, battery_interface_basis: 'battery-interface-voltage.v1' };
  // Changing the selector is material to replay. Leave a fully specified
  // two-sided point on its original rule and compare both declared voltages.
  // The evaluator, not the use name, proves there is one battery interface.
  if (
    currentRatingDuty === true &&
    operatingPoint &&
    !rated.battery_point_basis &&
    rated.uses.some(
      (use) =>
        (use.input_voltage_v === undefined || use.output_voltage_v === undefined) &&
        (batteryDirectionForMode(use.mode) === 'forward' ||
          (batteryDirectionForMode(use.mode) === 'reverse' && use.direction === 'reverse')),
    )
  )
    rated = {
      ...rated,
      operating_point: 'electrical-operating-point.v1',
      battery_point_basis: 'active-battery-point.v1',
    };
  if (
    currentRatingDuty === true &&
    !rated.solar_path_basis &&
    rated.decision_basis === referencePowerDecisionBasis &&
    rated.arrays?.length &&
    catalog.some(
      (record) =>
        record.engineering_profile?.source_specification?.power_paths?.length &&
        record.engineering_profile.functional_model?.functions.some(
          (fn) => fn.kind === 'charge_controller',
        ),
    )
  )
    rated = { ...rated, solar_path_basis: 'reviewed-solar-path.v1' };
  return !rated.nameplate_binding &&
    rated.uses.some((use) =>
      use.conditions.some(
        ({ key }) =>
          key === 'nameplate_reference_temperature_c' ||
          key === 'nameplate_reference_discharge_rate',
      ),
    )
    ? { ...rated, nameplate_binding: 'battery-nameplate-reference.v1' }
    : rated;
}

/** Backend authority boundary shared by selection and installation. Structural
 * profile validation remains browser-portable and cannot import the Node snapshot
 * verifier. Callers supply records, never a trusted/approved boolean or registry.
 * Conservatively require admission of the complete participating inventory: a
 * controller check can depend transitively on module or battery interpretations.
 * This deliberately withholds authority when even one dependency is unadmitted;
 * it does not infer approval from a status label or from numeric qualification. */
export function evaluateFunctionalEngineering(
  context: FunctionalEngineeringContext,
  instances: readonly { id: string; component_id: string }[],
  catalog: readonly ComponentLibraryRecord[],
  evaluationContext?: EngineeringEvaluationContext,
): FunctionalEngineeringResult {
  return evaluateFunctionalEngineeringEvidence(context, instances, catalog, evaluationContext)
    .result;
}

/** Installed proof resolves each diagnostic ID back to the original product
 * fact. Diagnostic aliases are never passed to the canonical verifier, and
 * sandbox grants retain their original snapshot and fact-ID contract. */
export function evaluateFunctionalEngineeringEvidence(
  context: FunctionalEngineeringContext,
  instances: readonly { id: string; component_id: string }[],
  catalog: readonly ComponentLibraryRecord[],
  evaluationContext?: EngineeringEvaluationContext,
) {
  assertEvaluationContext(evaluationContext, catalog);
  if (evaluationContext && context.version !== 'functional-engineering.v2')
    throw new TypeError('Sandbox authority cannot enable historical functional semantics');
  const scope =
    context.version === 'functional-engineering.v2' && !evaluationContext
      ? scopeFunctionalEvidence(catalog)
      : { catalog, evidenceId: (_componentId: string, factId: string) => factId };
  const result = evaluateFunctionalDiagnostic(context, instances, scope.catalog);
  const evaluation = { result, evidenceId: scope.evidenceId };
  if (evaluationContext) result.evaluation_provenance = evaluationContext.provenance;
  if (result.version === 'functional-engineering.v1') return evaluation;
  const admitted =
    instances.length > 0 &&
    instances.every((instance) => {
      const record = catalog.find((r) => r.id === instance.component_id);
      return (
        record && hasCurrentCanonicalVerification(record as unknown as Record<string, unknown>)
      );
    });
  // Preference signals consume the same scoped authority as their exact hard
  // predicate. Diagnostic source numbers cannot become a portable positive
  // recommendation merely because a margin calculation is mathematically valid.
  const bindHeadroom = () => {
    if (!result.operating_headroom) return;
    result.operating_headroom = result.operating_headroom.map((metric) => {
      const preference = context.headroom_preferences!.find((p) => p.check_id === metric.check_id)!;
      const check = result.checks.find((c) => c.id === metric.check_id);
      const status = check
        ? scopedFunctionalCheckStatus(check, result.version, evaluationContext)
        : 'unresolved';
      return {
        ...evaluateOperatingHeadroom(preference, {
          truth: status === 'satisfied' ? 'YES' : status === 'blocked' ? 'NO' : 'UNKNOWN',
          ...(metric.actual === undefined ? {} : { actual: metric.actual }),
          ...(metric.limit === undefined ? {} : { limit: metric.limit }),
          fact_ids: metric.source_fact_ids,
        }),
        ...(check?.authority ? { authority: structuredClone(check.authority) } : {}),
      };
    });
  };
  if (!admitted && !evaluationContext) {
    bindHeadroom();
    return evaluation;
  }
  for (const check of result.checks) {
    if (check.authority?.kind !== 'provisional_source') continue;
    if (
      evaluationContext &&
      !canUseEngineeringPredicate(evaluationContext, check.id, check.fact_ids)
    )
      continue;
    check.authority.kind = evaluationContext ? 'simulation_source' : 'admitted_source';
    if (check.cause === 'AUTHORITY_NOT_ADMITTED') {
      check.truth = 'YES';
      check.cause = 'SUPPORTED_CONDITIONAL_DIAGNOSTIC';
      check.reason = evaluationContext
        ? 'Selected source predicates authorized for this immutable simulation only; not human reviewed or admitted'
        : 'All participating source records have current content-bound canonical verification';
    }
  }
  result.diagnostic_status = result.checks.some((c) => c.truth === 'NO')
    ? 'BLOCKED'
    : result.checks.some((c) => c.truth === 'UNKNOWN') || !result.checks.length
      ? 'UNRESOLVED'
      : 'SATISFIED';
  bindHeadroom();
  return evaluation;
}

/** Simulation labels are not portable authority. Only the explicit live context
 * can consume them; the browser/default status helper always withholds them. */
export function scopedFunctionalCheckStatus(
  check: FunctionalEngineeringCheck,
  version: FunctionalEngineeringResult['version'],
  context?: EngineeringEvaluationContext,
) {
  if (check.authority?.kind !== 'simulation_source') return functionalCheckStatus(check, version);
  if (!context || !canUseEngineeringPredicate(context, check.id, check.fact_ids))
    return 'unresolved' as const;
  return check.truth === 'NO'
    ? ('blocked' as const)
    : check.truth === 'YES'
      ? ('satisfied' as const)
      : ('unresolved' as const);
}
export function scopedFunctionalAuthorityStatus(
  result: FunctionalEngineeringResult,
  context?: EngineeringEvaluationContext,
) {
  const states = result.checks.map((c) => scopedFunctionalCheckStatus(c, result.version, context));
  return states.includes('blocked')
    ? ('BLOCKED' as const)
    : states.length && states.every((s) => s === 'satisfied')
      ? ('SATISFIED' as const)
      : ('UNRESOLVED' as const);
}
