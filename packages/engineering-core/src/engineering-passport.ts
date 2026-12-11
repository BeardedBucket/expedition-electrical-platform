export {
  createProvisionalEngineeringContext,
  engineeringPathValue,
  type EngineeringEvaluationContext,
  type ProvisionalCatalogDeclaration,
  type EvaluationProvenance,
} from './evaluation-authority.js';
export { createProvisionalCatalogReader } from './provisional-catalog-reader.js';
export {
  createProjectPolicyAuthority,
  type ProjectPolicyAuthority,
} from './project-policy-authority.js';
import type { ProjectPolicyAuthority } from './project-policy-authority.js';
import {
  assertEvaluationContext,
  type EngineeringEvaluationContext,
} from './evaluation-authority.js';
/** Node backend entry point. Kept out of the browser index and ingestion runtime. */
export * from './installed-pv-bridge.js';
export * from './installed-operating-bridge.js';
export * from './canonical-battery-charge.js';
export * from './installed-source-draft-bridge.js';
export * from './installed-power-topology.js';
export * from './engineering-passport-contracts.js';
export * from './operational-plan.js';
export * from './engineering-functions.js';
export {
  evaluateInstalledOperationalAlternatives,
  evaluateInstalledSystem,
  installedSystemRuleData,
  WHOLE_SYSTEM_EVALUATOR_REVISION,
} from './whole-system-evaluator.js';
export { passportDigest, serializePassportValue } from './passport-integrity.js';

import type { ComponentLibraryRecord } from './component-library.js';
import type { EngineeringPassport, PassportRuleData } from './engineering-passport-contracts.js';
import {
  assertPassportSchema,
  passportDigest,
  serializePassportValue,
} from './passport-integrity.js';
import { evaluateInstalledSnapshot } from './whole-system-evaluator.js';
import { installedProofRevision, installedProofRuleData } from './installed-system-context.js';

const assertReproducible = (
  value: unknown,
  evaluationContext?: EngineeringEvaluationContext,
  projectPolicyAuthority?: ProjectPolicyAuthority,
): EngineeringPassport => {
  const passport = value as EngineeringPassport;
  if (passport?.evaluation_provenance && !evaluationContext)
    throw new TypeError('Sandbox artifact cannot enter official evaluation or replay');
  assertPassportSchema(value, 'passport');
  assertEvaluationContext(
    evaluationContext,
    passport.component_bindings.map((b) => b.record),
    passport.evaluation_provenance,
  );
  const records = passport.component_bindings.map(({ record }) => record);
  const { passport_digest: digest, ...body } = passport;
  if (passportDigest(body) !== digest) throw new TypeError('Passport integrity mismatch.');
  if (passport.evaluator_revision !== installedProofRevision(passport.input, records))
    throw new TypeError('Unsupported evaluator revision.');
  if (passport.rule_data_digest !== passportDigest(installedProofRuleData(passport.input, records)))
    throw new TypeError('Unsupported rule data snapshot.');
  const reproduced = evaluateInstalledSnapshot(
    passport.input,
    records,
    evaluationContext,
    projectPolicyAuthority,
  );
  // Loading cannot turn a forged result/trace into authority even if someone
  // recomputes the envelope hash. Reconstruct using the installed implementation.
  if (serializePassportValue(reproduced) !== serializePassportValue(passport))
    throw new TypeError('Passport does not reproduce from its embedded inputs and evidence.');
  return reproduced;
};

export const serializeEngineeringPassport = (
  passport: EngineeringPassport,
  evaluationContext?: EngineeringEvaluationContext,
  projectPolicyAuthority?: ProjectPolicyAuthority,
): string =>
  serializePassportValue(assertReproducible(passport, evaluationContext, projectPolicyAuthority));
export const parseEngineeringPassport = (
  serialized: string,
  evaluationContext?: EngineeringEvaluationContext,
  projectPolicyAuthority?: ProjectPolicyAuthority,
): EngineeringPassport =>
  assertReproducible(JSON.parse(serialized) as unknown, evaluationContext, projectPolicyAuthority);

export type PassportReplayResult =
  | { readonly ok: true; readonly passport: EngineeringPassport }
  | {
      readonly ok: false;
      readonly code:
        | 'invalid_passport'
        | 'evaluator_changed'
        | 'rule_data_changed'
        | 'component_missing'
        | 'component_changed'
        | 'duplicate_component';
      readonly message: string;
      readonly component_id?: string;
    };

export const replayEngineeringPassport = (
  passport: EngineeringPassport,
  catalog: readonly ComponentLibraryRecord[],
  currentRuleData?: PassportRuleData,
  projectPolicyAuthority?: ProjectPolicyAuthority,
): PassportReplayResult => {
  const boundRecords = passport.component_bindings.map(({ record }) => record);
  // External corpus comparison is authoritative for replay. Embedded snapshots
  // support offline inspection, not permission to ignore changed live records.
  try {
    if (passport.evaluator_revision !== installedProofRevision(passport.input, boundRecords))
      return { ok: false, code: 'evaluator_changed', message: 'Evaluator revision changed.' };
    if (
      passport.rule_data_digest !==
      passportDigest(currentRuleData ?? installedProofRuleData(passport.input, boundRecords))
    )
      return {
        ok: false,
        code: 'rule_data_changed',
        message: 'Rule data identity/content changed.',
      };
  } catch (error) {
    return {
      ok: false,
      code: 'invalid_passport',
      message: error instanceof Error ? error.message : 'Invalid passport.',
    };
  }
  const records = new Map<string, ComponentLibraryRecord>();
  for (const record of catalog) {
    if (records.has(record.id))
      return {
        ok: false,
        code: 'duplicate_component',
        component_id: record.id,
        message: 'Replay catalog contains duplicate component identity.',
      };
    records.set(record.id, record);
  }
  for (const binding of passport.component_bindings) {
    const record = records.get(binding.component_id);
    if (!record)
      return {
        ok: false,
        code: 'component_missing',
        component_id: binding.component_id,
        message: 'Referenced component is absent from replay catalog.',
      };
    if (passportDigest(record) !== binding.record_digest)
      return {
        ok: false,
        code: 'component_changed',
        component_id: binding.component_id,
        message: 'Canonical record content differs from evaluated snapshot.',
      };
  }
  try {
    return { ok: true, passport: assertReproducible(passport, undefined, projectPolicyAuthority) };
  } catch (error) {
    return {
      ok: false,
      code: 'invalid_passport',
      message: error instanceof Error ? error.message : 'Invalid passport.',
    };
  }
};

export { evaluateFunctionalEngineering } from './functional-engineering-evaluation.js';
export {
  prepareProjectPolicyDecision,
  verifyProjectPolicyDeployment,
} from './project-policy-deployment.js';
