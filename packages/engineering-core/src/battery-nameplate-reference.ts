import type { ComponentLibraryRecord } from './component-library.js';
import type { EngineeringEvaluationContext } from './evaluation-authority.js';
import type { FunctionalEngineeringContext } from './engineering-functions.js';
import {
  evaluateFunctionalEngineeringEvidence,
  scopedFunctionalCheckStatus,
} from './functional-engineering-evaluation.js';

/** Reuse the existing publication reference predicate for exactly one fitted
 * battery. The comparison is nameplate-only. It grants neither a usable SOC
 * interval nor permission for any installed duty or assembly. */
export function evaluateBatteryNameplateReference(
  context: FunctionalEngineeringContext | undefined,
  instance: { id: string; component_id: string },
  catalog: readonly ComponentLibraryRecord[],
  evaluationContext?: EngineeringEvaluationContext,
) {
  if (context?.version !== 'functional-engineering.v2' || !context.nameplate_binding)
    return undefined;
  const record = catalog.find(({ id }) => id === instance.component_id);
  const profile = record?.engineering_profile;
  const uses = context.uses.filter(
    (use) =>
      use.instance_id === instance.id &&
      profile?.functional_model?.functions.some(
        (fn) => fn.id === use.function_id && fn.kind === 'battery',
      ) &&
      use.conditions.some(({ key }) =>
        ['nameplate_reference_temperature_c', 'nameplate_reference_discharge_rate'].includes(key),
      ),
  );
  if (uses.length !== 1) return undefined;
  const use = uses[0]!;
  const { result, evidenceId } = evaluateFunctionalEngineeringEvidence(
    {
      version: context.version,
      uses: [use],
      ...(context.operating_point ? { operating_point: context.operating_point } : {}),
      ...(context.rating_applicability
        ? { rating_applicability: context.rating_applicability }
        : {}),
    },
    [instance],
    catalog,
    evaluationContext,
  );
  const check = result.checks.find(({ id }) => id === `${use.id}.nameplate_reference`);
  if (!check) return undefined;
  const sourceFacts = (profile?.source_specification?.facts ?? []).filter((fact) =>
    check.fact_ids.includes(evidenceId(instance.component_id, fact.id)),
  );
  const calculation = result.calculations.find(
    ({ id }) => id === `${use.id}.reference_nameplate_energy`,
  );
  const nominal =
    calculation &&
    scopedFunctionalCheckStatus(check, result.version, evaluationContext) === 'satisfied'
      ? { energyWh: calculation.value, capacityAh: calculation.inputs.Ahunit! }
      : undefined;
  return { check, useId: use.id, sourceFacts, nominal };
}
