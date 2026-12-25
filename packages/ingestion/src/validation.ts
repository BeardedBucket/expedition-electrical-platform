import Ajv2020 from 'ajv/dist/2020.js';
import { atomicProductFields } from './atomic-product-fields.js';
import {
  REVIEWED_STRUCTURE_COMPOSITION_REVISION,
  reviewedStructureView,
} from './reviewed-structure-source.js';
import { AC_CONNECTION_COMPOSITION_REVISION } from './production-ac-connection.js';
import { BATTERY_INTERFACE_COMPOSITION_REVISION } from './production-battery-interface.js';
import { checkAuthoredCandidateProof } from './authored-admission.js';
import addFormats from 'ajv-formats';
import candidateSchema from '../../../data/schemas/product-candidate.schema.json' with { type: 'json' };
import factSchema from '../../../data/schemas/product-fact.schema.json' with { type: 'json' };
import sourceSchema from '../../../data/schemas/product-source.schema.json' with { type: 'json' };
import productionSchema from '../../../data/schemas/production-ingestion.schema.json' with { type: 'json' };
import humanSchema from '../../../data/schemas/human-adjudication.schema.json' with { type: 'json' };
import {
  isCanonicalQualifiedValue,
  sourceSupportsQualifiedValue,
  qualifiedValueCollectionValid,
} from './qualified-values.js';
import {
  deterministicSerialize,
  validateQualifiedFact,
  type QualifiedFactArtifact,
} from './production-contracts.js';
import { composeAdjudicatedProfile } from './engineering-profile-adjudication.js';
import {
  composeAutomaticEngineeringProfile,
  isNativeProfileFact,
} from './production-native-profile.js';
import {
  composeComponentStructure,
  INDEPENDENT_CONDITIONAL_REVISION,
  AC_RATING_ENVIRONMENT_REVISION,
  AC_CONTACT_SCOPE_REVISION,
  DC_OPERATING_SCOPE_REVISION,
  DC_CHARGING_PATH_REVISION,
  CONDUCTIVE_GROUP_COMPOSITION_REVISION,
  INSTALLATION_THERMAL_SCOPE_REVISION,
  TERMINAL_ATTRIBUTE_SCOPE_REVISION,
  PROTECTION_ENVIRONMENT_COMPOSITION_REVISION,
  INSTALLATION_PART_IDENTITY_REVISION,
  PHYSICAL_TERMINAL_COMPOSITION_REVISION,
  GENERATION_COMPOSITION_REVISION,
  STORAGE_COMPOSITION_REVISION,
  RECURRING_DISCHARGE_COMPOSITION_REVISION,
  FITTED_DISCHARGE_COMPOSITION_REVISION,
  PUBLISHED_DISCHARGE_CONDITIONS_REVISION,
  PORT_RECOMMENDATION_COMPOSITION_REVISION,
  PURE_BATTERY_ASSEMBLY_COMPOSITION_REVISION,
  BATTERY_CHEMISTRY_COMPOSITION_REVISION,
  isComponentStructureTarget,
} from './production-component-structure.js';
import { canonicalIdFor } from './promotion.js';
import type {
  JsonObject,
  JsonValue,
  ProductCandidate,
  ProductFact,
  ProductSource,
  TopologyTarget,
} from './contracts.js';
import { isSourceApplicable } from './contracts.js';

export type IngestionIssueCategory = 'invalid' | 'unresolved';
export interface IngestionIssue {
  readonly code: string;
  readonly category: IngestionIssueCategory;
  readonly path: string;
  readonly message: string;
}
export type IngestionValidationStatus = 'valid' | 'unresolved' | 'invalid';
export interface IngestionValidation {
  readonly status: IngestionValidationStatus;
  readonly issues: readonly IngestionIssue[];
  readonly ok: boolean;
}

type Validator = ((_value: unknown) => boolean) & {
  errors?: Array<{ instancePath?: string; message?: string; keyword?: string }>;
};
const AjvCtor = Ajv2020 as unknown as new (options?: Record<string, unknown>) => {
  addSchema: (_schema: unknown) => void;
  compile: (_value: unknown) => Validator;
};
const ajv = new AjvCtor({ allErrors: true, strict: false, strictNumbers: true });
const registerFormats = addFormats as unknown as (instance: {
  addFormat?: (...args: unknown[]) => void;
}) => void;
registerFormats(ajv as unknown as { addFormat?: (...args: unknown[]) => void });
ajv.addSchema(productionSchema);
ajv.addSchema(humanSchema);
const sourceValidator = ajv.compile(sourceSchema);
const factValidator = ajv.compile(factSchema);
const candidateValidator = ajv.compile(candidateSchema);

const schemaIssues = (validator: Validator, _value: unknown): IngestionIssue[] =>
  validator.errors?.map((error) => ({
    code: `schema_${error.keyword ?? 'invalid'}`,
    category: 'invalid',
    path: error.instancePath || '/',
    message: error.message ?? 'does not match the schema.',
  })) ?? [];

const issue = (
  code: string,
  category: IngestionIssueCategory,
  path: string,
  message: string,
): IngestionIssue => ({ code, category, path, message });

const topologyTargetKey = (target: TopologyTarget): string => {
  const base = `${target.kind}:${target.id}`;
  return target.field ? `${base}#${target.field}` : base;
};

const topologyFieldPattern = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const topologyIdPattern = /^[a-z0-9][a-z0-9._-]*$/i;

export const topologyTargetFromKey = (value: string): TopologyTarget | undefined => {
  if (!value) return undefined;
  const hashIndex = value.indexOf('#');
  const base = hashIndex >= 0 ? value.slice(0, hashIndex) : value;
  const field = hashIndex >= 0 ? value.slice(hashIndex + 1) : undefined;
  const [kind, id] = base.split(':');
  if (!kind || !id || base.split(':').length !== 2) return undefined;
  if (
    ![
      'capability',
      'port',
      'power_path',
      'connection_point',
      'conductive_relationship',
      'switching_configuration',
      'protection_instance',
      'measurement_instance',
      'interaction_endpoint',
      'physical_connector',
      'physical_connector_association',
      'isolation_relationship',
      'isolation_relationship',
    ].includes(kind)
  )
    return undefined;
  if (!topologyIdPattern.test(id) || /^\d+$/.test(id) || id.includes('[') || id.includes(']')) {
    return undefined;
  }
  if (field !== undefined && (!topologyFieldPattern.test(field) || field.includes('..'))) {
    return undefined;
  }
  return { kind: kind as TopologyTarget['kind'], id, ...(field ? { field } : {}) };
};

export const topologyTargetKeyFromTarget = topologyTargetKey;

const validateTopologyTargetShape = (
  target: TopologyTarget | undefined,
  path: string,
  componentData?: JsonObject,
): IngestionIssue[] => {
  if (!target) return [];
  const issues: IngestionIssue[] = [];
  if (
    !target.kind ||
    ![
      'capability',
      'port',
      'power_path',
      'connection_point',
      'conductive_relationship',
      'switching_configuration',
      'protection_instance',
      'measurement_instance',
      'interaction_endpoint',
      'physical_connector',
      'physical_connector_association',
      'isolation_relationship',
    ].includes(target.kind)
  ) {
    issues.push(
      issue(
        'topology_target_invalid',
        'invalid',
        path,
        'Topology target kind must be capability, port, power_path, connection_point, conductive_relationship, isolation_relationship, switching_configuration, protection_instance, measurement_instance, interaction_endpoint, physical_connector, or physical_connector_association.',
      ),
    );
  }
  if (
    typeof target.id !== 'string' ||
    !topologyIdPattern.test(target.id) ||
    /^\d+$/.test(target.id)
  ) {
    issues.push(
      issue(
        'topology_target_invalid',
        'invalid',
        path,
        'Topology target id must be a stable component-local identifier.',
      ),
    );
  }
  if (target.id && (target.id.includes('[') || target.id.includes(']'))) {
    issues.push(
      issue(
        'topology_target_invalid',
        'invalid',
        path,
        'Topology target id cannot use array-index identity.',
      ),
    );
  }
  if (
    target.field !== undefined &&
    (!topologyFieldPattern.test(target.field) || target.field.includes('..'))
  ) {
    issues.push(
      issue(
        'topology_target_invalid',
        'invalid',
        `${path}.field`,
        'Topology field must be a safe relative path.',
      ),
    );
  }
  if (!componentData) return issues;
  const refs = {
    capability: 'capabilities',
    port: 'ports',
    power_path: 'power_paths',
    connection_point: 'connection_points',
    conductive_relationship: 'conductive_relationships',
    switching_configuration: 'switching.configurations',
    protection_instance: 'protection.instances',
    measurement_instance: 'measurement.instances',
    interaction_endpoint: 'interaction_endpoints',
    physical_connector: 'physical_connectors',
    physical_connector_association: 'physical_connector_associations',
    isolation_relationship: 'isolation_relationships',
  } as const;
  const containerName = refs[target.kind as keyof typeof refs];
  const values = containerName
    .split('.')
    .reduce<JsonValue | undefined>(
      (value, segment) =>
        value && typeof value === 'object' && !Array.isArray(value) ? value[segment] : undefined,
      componentData,
    );
  const items = Array.isArray(values) ? values : [];
  const knownIds = new Set(
    items
      .filter(
        (item): item is JsonObject =>
          !!item && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string',
      )
      .map((item) => item.id as string),
  );
  if (target.kind && target.id && !knownIds.has(target.id)) {
    const mismatchedIds = new Set<string>();
    Object.entries(refs).forEach(([kind, key]) => {
      const candidateValues = key
        .split('.')
        .reduce<JsonValue | undefined>(
          (value, segment) =>
            value && typeof value === 'object' && !Array.isArray(value)
              ? value[segment]
              : undefined,
          componentData,
        );
      if (kind !== target.kind && Array.isArray(candidateValues)) {
        const ids = candidateValues
          .filter(
            (item): item is JsonObject =>
              !!item &&
              typeof item === 'object' &&
              !Array.isArray(item) &&
              typeof item.id === 'string',
          )
          .map((item) => item.id as string);
        ids.forEach((value) => mismatchedIds.add(value));
      }
    });
    if (mismatchedIds.has(target.id)) {
      issues.push(
        issue(
          'topology_target_kind_mismatch',
          'invalid',
          path,
          `Topology target '${target.id}' belongs to a different object kind.`,
        ),
      );
    } else {
      issues.push(
        issue(
          'topology_target_unknown_id',
          'invalid',
          path,
          `Topology target '${target.id}' was not found in component_data.${containerName}.`,
        ),
      );
    }
  }
  return issues;
};

export const validateTopologyTarget = (
  target: TopologyTarget | undefined,
  componentData: JsonObject = {},
  path = 'topology_target',
): IngestionIssue[] => validateTopologyTargetShape(target, path, componentData);

const result = (issues: IngestionIssue[]): IngestionValidation => ({
  status: issues.some((item) => item.category === 'invalid')
    ? 'invalid'
    : issues.length > 0
      ? 'unresolved'
      : 'valid',
  issues,
  ok: !issues.some((item) => item.category === 'invalid'),
});

const duplicateIds = <T extends { id: string }>(
  items: readonly T[],
  collection: string,
): IngestionIssue[] => {
  const seen = new Set<string>();
  const issues: IngestionIssue[] = [];
  items.forEach((item, index) => {
    if (seen.has(item.id)) {
      issues.push(
        issue(
          'duplicate_id',
          'invalid',
          `${collection}[${index}].id`,
          `duplicate ID '${item.id}'.`,
        ),
      );
    }
    seen.add(item.id);
  });
  return issues;
};

export const validateProductSources = (sources: readonly ProductSource[]): IngestionValidation => {
  const issues = duplicateIds(sources, 'sources');
  sources.forEach((source, index) => {
    if (!sourceValidator(source))
      issues.push(
        ...schemaIssues(sourceValidator, source).map((item) => ({
          ...item,
          path: `sources[${index}]${item.path === '/' ? '' : item.path}`,
        })),
      );
  });
  return result(issues);
};

export const validateProductFacts = (
  facts: readonly ProductFact[],
  sources: readonly ProductSource[] = [],
): IngestionValidation => {
  const issues = duplicateIds(facts, 'facts');
  const sourceIds = new Set(sources.map((source) => source.id));
  const sourcesById = new Map(sources.map((source) => [source.id, source]));
  facts.forEach((fact, index) => {
    if (!factValidator(fact))
      issues.push(
        ...schemaIssues(factValidator, fact).map((item) => ({
          ...item,
          path: `facts[${index}]${item.path === '/' ? '' : item.path}`,
        })),
      );
    if (sources.length > 0 && !sourceIds.has(fact.source_id)) {
      issues.push(
        issue(
          'dangling_source_reference',
          'invalid',
          `facts[${index}].source_id`,
          `source '${fact.source_id}' does not exist.`,
        ),
      );
    }
    if (fact.fact_state === 'verified' && fact.normalized_value === undefined) {
      issues.push(
        issue(
          'verified_fact_missing_normalized_value',
          'invalid',
          `facts[${index}].normalized_value`,
          'verified facts require a normalized value.',
        ),
      );
    }
    if (fact.fact_state === 'unresolved' && fact.normalized_value !== undefined) {
      issues.push(
        issue(
          'unresolved_fact_has_normalized_value',
          'invalid',
          `facts[${index}].normalized_value`,
          'unresolved facts cannot contain a selected normalized value.',
        ),
      );
    }
    if (fact.fact_state === 'conflicting' && fact.review_required !== true) {
      issues.push(
        issue(
          'conflicting_fact_requires_review',
          'unresolved',
          `facts[${index}].review_required`,
          'conflicting facts require review.',
        ),
      );
    }
    if (fact.fact_state === 'provisional' && fact.review_required !== true) {
      issues.push(
        issue(
          'provisional_fact_requires_review',
          'unresolved',
          `facts[${index}].review_required`,
          'provisional facts require review.',
        ),
      );
    }
    if (fact.review_required === true) {
      issues.push(
        issue(
          'fact_review_required',
          'unresolved',
          `facts[${index}].review_required`,
          'fact is explicitly marked for review.',
        ),
      );
    }
    if (fact.extraction_method === 'ai_assisted' && fact.fact_state === 'verified') {
      issues.push(
        issue(
          'ai_assisted_fact_not_verified',
          'unresolved',
          `facts[${index}].fact_state`,
          'AI-assisted extraction cannot establish verification by itself.',
        ),
      );
    }
    const source = sourcesById.get(fact.source_id);
    if (source?.authority === 'community_or_social' && fact.fact_state === 'verified') {
      issues.push(
        issue(
          'community_fact_not_verified',
          'unresolved',
          `facts[${index}].fact_state`,
          'community or social evidence cannot establish a verified manufacturer specification.',
        ),
      );
    }
    if (fact.topology_target) {
      issues.push(
        ...validateTopologyTargetShape(fact.topology_target, `facts[${index}].topology_target`),
      );
    }
  });
  return result(issues);
};

export const validateProductCandidate = (
  candidate: ProductCandidate,
  sources: readonly ProductSource[],
  facts: readonly ProductFact[],
  authoredPreview = false,
): IngestionValidation => {
  const issues = candidateValidator(candidate) ? [] : schemaIssues(candidateValidator, candidate);
  const sourceIds = new Set(sources.map((source) => source.id));
  const factById = new Map(facts.map((fact) => [fact.id, fact]));
  const candidateFactIds = new Set(candidate.fact_ids);
  const fieldPath = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/;
  const fieldEvidence = candidate.field_evidence ?? {};
  const getPath = (root: JsonObject, path: string): JsonValue | undefined =>
    path
      .split('.')
      .reduce<JsonValue | undefined>(
        (value, segment) =>
          value && typeof value === 'object' && !Array.isArray(value)
            ? (value as JsonObject)[segment]
            : undefined,
        root,
      );

  const validateDerivation = (
    derivation: ProductFact['derivation'] | undefined,
    path: string,
  ): void => {
    if (!derivation) return;
    for (const factId of derivation.input_fact_ids) {
      if (!factById.has(factId) || !candidateFactIds.has(factId))
        issues.push(
          issue(
            'dangling_derivation_input_reference',
            'invalid',
            `${path}.input_fact_ids`,
            `derived input fact '${factId}' does not exist in the candidate.`,
          ),
        );
    }
  };
  facts.forEach((fact) => validateDerivation(fact.derivation, `facts.${fact.id}.derivation`));
  for (const [field, derivation] of Object.entries(candidate.derived_fields ?? {})) {
    if (getPath(candidate.component_data, field) === undefined)
      issues.push(
        issue(
          'derived_field_missing',
          'invalid',
          `derived_fields.${field}`,
          `derived field '${field}' is not present in component data.`,
        ),
      );
    validateDerivation(derivation, `derived_fields.${field}`);
  }

  candidate.source_ids.forEach((sourceId, index) => {
    if (!sourceIds.has(sourceId))
      issues.push(
        issue(
          'dangling_source_reference',
          'invalid',
          `source_ids[${index}]`,
          `source '${sourceId}' does not exist.`,
        ),
      );
  });
  candidate.identity_source_ids.forEach((sourceId, index) => {
    if (!sourceIds.has(sourceId))
      issues.push(
        issue(
          'dangling_identity_source_reference',
          'invalid',
          `identity_source_ids[${index}]`,
          `source '${sourceId}' does not exist.`,
        ),
      );
    if (!candidate.source_ids.includes(sourceId))
      issues.push(
        issue(
          'identity_source_not_in_candidate',
          'invalid',
          `identity_source_ids[${index}]`,
          `source '${sourceId}' is not listed in source_ids.`,
        ),
      );
  });
  candidate.fact_ids.forEach((factId, index) => {
    if (!factById.has(factId))
      issues.push(
        issue(
          'dangling_fact_reference',
          'invalid',
          `fact_ids[${index}]`,
          `fact '${factId}' does not exist.`,
        ),
      );
  });

  const qualified = candidate.component_data.qualified_values;
  const qualifiedEvidence = candidate.qualified_value_evidence ?? {};
  if (!qualifiedValueCollectionValid(qualified))
    issues.push(
      issue(
        'invalid_qualified_values',
        'invalid',
        'qualified_values',
        'Qualified assertions require unique IDs and valid target/value/qualifiers.',
      ),
    );
  const assertions = Array.isArray(qualified) ? qualified.filter(isCanonicalQualifiedValue) : [];
  const qualifiedFactIds = new Set<string>();
  if (Object.keys(qualifiedEvidence).some((id) => !assertions.some((a) => a.id === id)))
    issues.push(
      issue(
        'dangling_qualified_value_evidence',
        'invalid',
        'qualified_value_evidence',
        'Evidence ID has no assertion.',
      ),
    );
  for (const assertion of assertions) {
    const ids = qualifiedEvidence[assertion.id] ?? [];
    if (!ids.length)
      issues.push(
        issue(
          'missing_qualified_value_evidence',
          'invalid',
          assertion.id,
          'Assertion requires ID-bound evidence.',
        ),
      );
    for (const id of ids) {
      const fact = factById.get(id);
      const source = fact ? sources.find((source) => source.id === fact.source_id) : undefined;
      if (
        !fact ||
        !candidateFactIds.has(id) ||
        !candidate.source_ids.includes(fact.source_id) ||
        !isSourceApplicable(source) ||
        qualifiedFactIds.has(id) ||
        fact.field !== assertion.target ||
        !sourceSupportsQualifiedValue(fact, assertion) ||
        deterministicSerialize(fact.qualified_value) !== deterministicSerialize(assertion) ||
        Object.values(fieldEvidence).some((directIds) => directIds.includes(id))
      ) {
        issues.push(
          issue(
            'qualified_value_evidence_mismatch',
            'invalid',
            assertion.id,
            'Evidence must support the complete assertion and cannot also back a direct field.',
          ),
        );
      } else if (fact.review_required || fact.fact_state !== 'verified')
        issues.push(
          issue(
            'fact_requires_review',
            'unresolved',
            assertion.id,
            'Qualified assertion requires review.',
          ),
        );
      qualifiedFactIds.add(id);
    }
  }
  const referencedFactIds = new Set<string>();
  if (candidate.component_data.engineering_profile !== undefined) {
    try {
      const ids = fieldEvidence.engineering_profile ?? [];
      const support = ids.map((id) => factById.get(id)).filter((f): f is ProductFact => Boolean(f));
      if (!support.length || support.length !== ids.length)
        throw new Error('Atomic profile needs complete source support');
      if (!checkAuthoredCandidateProof(candidate, sources, facts, authoredPreview)) {
        const proof = support[0]!.human_source?.human_source;
        const automatic = support.every(isNativeProfileFact);
        if (!automatic && !proof)
          throw new Error('Atomic profile requires source-adjudication proof');
        if (
          proof &&
          (proof.intake.manufacturer !== candidate.identity.manufacturer ||
            proof.intake.product_model !== candidate.identity.model ||
            proof.intake.manufacturer_part_number !== candidate.identity.manufacturer_part_number)
        )
          throw new Error('Atomic profile intake/identity mismatch');
        const rebuilt = automatic
          ? composeAutomaticEngineeringProfile(
              candidate.identity,
              canonicalIdFor(candidate),
              support,
              sources,
            )
          : composeAdjudicatedProfile(proof!.intake, canonicalIdFor(candidate), support, sources);
        if (
          deterministicSerialize(rebuilt) !==
          deterministicSerialize(candidate.component_data.engineering_profile)
        )
          throw new Error('Atomic profile differs from complete source proof replay');
        if (
          support.some(
            (f) => deterministicSerialize(f.normalized_value) !== deterministicSerialize(rebuilt),
          )
        )
          throw new Error('Atomic support value changed');
      }
    } catch (error) {
      issues.push(
        issue(
          'profile_source_support_invalid',
          'invalid',
          'engineering_profile',
          error instanceof Error ? error.message : 'Invalid atomic profile',
        ),
      );
    }
  }
  for (const [field, factIds] of Object.entries(fieldEvidence)) {
    const support = factIds.map((id) => factById.get(id));
    if (support.some((fact) => fact?.component_structure_source)) {
      const matched = support.every((fact) => {
        const qf = fact?.component_structure_source;
        const source = sources.find((item) => item.id === fact?.source_id);
        const expected =
          qf?.metadata.applicability.kind === 'exact_product'
            ? candidate.identity.model
            : candidate.identity.manufacturer_part_number;
        if (
          !qf ||
          expected !== qf.metadata.applicability.value ||
          source?.applicability !== 'direct_identity' ||
          source.id !== `production-source.${qf.source_capture.digest.slice(7, 31)}`
        )
          return false;
        if (qf.human_source?.statement.mapping?.kind === 'component_structure') {
          if (
            fact.normalization?.method_version !== REVIEWED_STRUCTURE_COMPOSITION_REVISION &&
            (field !== 'battery.pure_axis_permissions' ||
              fact.normalization?.method_version !== PURE_BATTERY_ASSEMBLY_COMPOSITION_REVISION) &&
            (field !== 'battery.chemistry' ||
              fact.normalization?.method_version !== BATTERY_CHEMISTRY_COMPOSITION_REVISION) &&
            (field !== 'ports' ||
              fact.normalization?.method_version !== PORT_RECOMMENDATION_COMPOSITION_REVISION) &&
            (field !== 'connection_points' ||
              fact.normalization?.method_version !== TERMINAL_ATTRIBUTE_SCOPE_REVISION) &&
            (field !== 'circuit_protection' ||
              fact.normalization?.method_version !== PROTECTION_ENVIRONMENT_COMPOSITION_REVISION) &&
            (field !== 'ac_equipment' ||
              fact.normalization?.method_version !== AC_CONTACT_SCOPE_REVISION) &&
            (field !== 'power_paths' ||
              fact.normalization?.method_version !== DC_OPERATING_SCOPE_REVISION) &&
            ((field !== 'power_paths' && field !== 'capabilities') ||
              fact.normalization?.method_version !== DC_CHARGING_PATH_REVISION) &&
            (field !== 'conductive_relationships' ||
              fact.normalization?.method_version !== CONDUCTIVE_GROUP_COMPOSITION_REVISION) &&
            (field !== 'installation_requirements' ||
              fact.normalization?.method_version !== INSTALLATION_THERMAL_SCOPE_REVISION) &&
            (field !== 'battery_discharge_service' ||
              (fact.normalization?.method_version !== RECURRING_DISCHARGE_COMPOSITION_REVISION &&
                fact.normalization?.method_version !== FITTED_DISCHARGE_COMPOSITION_REVISION &&
                fact.normalization?.method_version !== PUBLISHED_DISCHARGE_CONDITIONS_REVISION))
          )
            return false;
          try {
            return reviewedStructureView(qf) !== qf;
          } catch {
            return false;
          }
        }
        return validateQualifiedFact(qf).length === 0;
      });
      const rebuilt =
        matched && isComponentStructureTarget(field)
          ? composeComponentStructure(
              field,
              support.map((fact) => fact!.component_structure_source as QualifiedFactArtifact),
              [
                INSTALLATION_PART_IDENTITY_REVISION,
                INSTALLATION_THERMAL_SCOPE_REVISION,
                PHYSICAL_TERMINAL_COMPOSITION_REVISION,
                REVIEWED_STRUCTURE_COMPOSITION_REVISION,
                AC_CONNECTION_COMPOSITION_REVISION,
                AC_RATING_ENVIRONMENT_REVISION,
                AC_CONTACT_SCOPE_REVISION,
                DC_OPERATING_SCOPE_REVISION,
                DC_CHARGING_PATH_REVISION,
                TERMINAL_ATTRIBUTE_SCOPE_REVISION,
                GENERATION_COMPOSITION_REVISION,
                STORAGE_COMPOSITION_REVISION,
              ].some((revision) =>
                support.every((fact) => fact?.normalization?.method_version === revision),
              ),
              support.every(
                (fact) =>
                  fact?.normalization?.method_version ===
                    RECURRING_DISCHARGE_COMPOSITION_REVISION ||
                  fact?.normalization?.method_version === FITTED_DISCHARGE_COMPOSITION_REVISION ||
                  fact?.normalization?.method_version === PUBLISHED_DISCHARGE_CONDITIONS_REVISION,
              ),
              support.every(
                (fact) =>
                  fact?.normalization?.method_version === FITTED_DISCHARGE_COMPOSITION_REVISION ||
                  fact?.normalization?.method_version === PUBLISHED_DISCHARGE_CONDITIONS_REVISION ||
                  fact?.normalization?.method_version ===
                    PURE_BATTERY_ASSEMBLY_COMPOSITION_REVISION ||
                  fact?.normalization?.method_version === BATTERY_CHEMISTRY_COMPOSITION_REVISION,
              ),
              support.every(
                (fact) =>
                  fact?.normalization?.method_version === PUBLISHED_DISCHARGE_CONDITIONS_REVISION ||
                  fact?.normalization?.method_version === PORT_RECOMMENDATION_COMPOSITION_REVISION,
              ),
              support.every(
                (fact) =>
                  fact?.normalization?.method_version === AC_RATING_ENVIRONMENT_REVISION ||
                  fact?.normalization?.method_version === AC_CONTACT_SCOPE_REVISION,
              ),
              support.every(
                (fact) =>
                  fact?.normalization?.method_version === TERMINAL_ATTRIBUTE_SCOPE_REVISION ||
                  fact?.normalization?.method_version === AC_CONTACT_SCOPE_REVISION ||
                  fact?.normalization?.method_version === DC_OPERATING_SCOPE_REVISION ||
                  fact?.normalization?.method_version === DC_CHARGING_PATH_REVISION ||
                  fact?.normalization?.method_version === CONDUCTIVE_GROUP_COMPOSITION_REVISION ||
                  fact?.normalization?.method_version === INSTALLATION_THERMAL_SCOPE_REVISION ||
                  fact?.normalization?.method_version ===
                    PROTECTION_ENVIRONMENT_COMPOSITION_REVISION,
              ),
              support.every(
                (fact) =>
                  fact?.normalization?.method_version === BATTERY_INTERFACE_COMPOSITION_REVISION,
              ),
              support.every(
                (f) => f?.normalization?.method_version === INDEPENDENT_CONDITIONAL_REVISION,
              ),
            )
          : undefined;
      if (
        rebuilt === undefined ||
        deterministicSerialize(rebuilt) !==
          deterministicSerialize(getPath(candidate.component_data, field)) ||
        support.some(
          (fact) =>
            deterministicSerialize(fact?.normalized_value) !== deterministicSerialize(rebuilt),
        )
      )
        issues.push(
          issue(
            'component_structure_source_invalid',
            'invalid',
            field,
            'The canonical structure does not reproduce its exact source members.',
          ),
        );
    }
    if (!fieldPath.test(field))
      issues.push(
        issue(
          'malformed_field_path',
          'invalid',
          `field_evidence.${field}`,
          'must be a dot-separated canonical field path.',
        ),
      );
    if (factIds.length === 0)
      issues.push(
        issue(
          'empty_field_evidence',
          'invalid',
          `field_evidence.${field}`,
          'must reference at least one fact.',
        ),
      );
    factIds.forEach((factId, index) => {
      if (referencedFactIds.has(factId))
        issues.push(
          issue(
            'duplicate_fact_evidence_reference',
            'invalid',
            `field_evidence.${field}[${index}]`,
            `fact '${factId}' is referenced more than once.`,
          ),
        );
      referencedFactIds.add(factId);
      const fact = factById.get(factId);
      if (!fact) {
        issues.push(
          issue(
            'dangling_fact_reference',
            'invalid',
            `field_evidence.${field}[${index}]`,
            `fact '${factId}' does not exist.`,
          ),
        );
      } else {
        if (fact.field !== field)
          issues.push(
            issue(
              'fact_field_mismatch',
              'invalid',
              `field_evidence.${field}[${index}]`,
              `fact '${factId}' targets '${fact.field}', not '${field}'.`,
            ),
          );
        if (!candidateFactIds.has(factId))
          issues.push(
            issue(
              'fact_not_in_candidate',
              'invalid',
              `field_evidence.${field}[${index}]`,
              `fact '${factId}' is not listed in fact_ids.`,
            ),
          );
        if (fact.fact_state === 'conflicting' || fact.review_required === true) {
          issues.push(
            issue(
              'fact_requires_review',
              'unresolved',
              `field_evidence.${field}[${index}]`,
              `fact '${factId}' requires review.`,
            ),
          );
        }
        if (fact.fact_state === 'unresolved') {
          issues.push(
            issue(
              'unresolved_fact_evidence',
              'unresolved',
              `field_evidence.${field}[${index}]`,
              `fact '${factId}' is unresolved.`,
            ),
          );
        }
      }
    });
  }

  for (const [key, factIds] of Object.entries(candidate.topology_evidence ?? {})) {
    const target = topologyTargetFromKey(key);
    if (!target) {
      issues.push(
        issue(
          'topology_target_invalid',
          'invalid',
          `topology_evidence.${key}`,
          'Topology evidence keys must encode a stable topology target.',
        ),
      );
      continue;
    }
    issues.push(
      ...validateTopologyTargetShape(target, `topology_evidence.${key}`, candidate.component_data),
    );
    if (factIds.length === 0) {
      issues.push(
        issue(
          'empty_topology_evidence',
          'invalid',
          `topology_evidence.${key}`,
          'Topology evidence must reference at least one fact.',
        ),
      );
    }
    factIds.forEach((factId, index) => {
      const fact = factById.get(factId);
      if (!fact) {
        issues.push(
          issue(
            'topology_fact_missing',
            'invalid',
            `topology_evidence.${key}[${index}]`,
            `fact '${factId}' does not exist.`,
          ),
        );
        return;
      }
      if (!candidateFactIds.has(factId)) {
        issues.push(
          issue(
            'topology_fact_not_in_candidate',
            'invalid',
            `topology_evidence.${key}[${index}]`,
            `fact '${factId}' is not listed in fact_ids.`,
          ),
        );
      }
      if (fact.topology_target && topologyTargetKeyFromTarget(fact.topology_target) !== key) {
        issues.push(
          issue(
            'topology_target_fact_mismatch',
            'invalid',
            `topology_evidence.${key}[${index}]`,
            `fact '${factId}' targets a different topology identity.`,
          ),
        );
      }
    });
  }

  const populatedFields = (value: unknown, prefix = ''): string[] => {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      return prefix ? [prefix] : [];
    return Object.entries(value).flatMap(([key, child]) =>
      populatedFields(child, prefix ? `${prefix}.${key}` : key),
    );
  };
  populatedFields(candidate.component_data).forEach((field) => {
    const base = field.split('.')[0];
    if (
      [
        'qualified_values',
        'capabilities',
        'ports',
        'power_paths',
        'connection_points',
        'conductive_relationships',
        'switching',
        'protection',
        'measurement',
        'isolation_relationships',
        'interaction_endpoints',
      ].includes(base)
    )
      return;
    // A structured field (for example a voltage range) is one atomic source
    // assertion. Its parent evidence covers both members; it must not require
    // fictitious independent min/max source facts.
    // Historical direct-ingestion artifacts retain their existing replay
    // report shape. Atomic structures also own literal keys such as branch.1.
    // Their schema validates those keys without treating them as review paths.
    const supportedByParent =
      candidate.id.startsWith('production-candidate.') &&
      Object.keys(fieldEvidence).some(
        (path) => atomicProductFields.has(path) && field.startsWith(`${path}.`),
      );
    if (!supportedByParent && !fieldPath.test(field))
      issues.push(
        issue(
          'malformed_field_path',
          'invalid',
          `component_data.${field}`,
          'must be a dot-separated canonical field path.',
        ),
      );
    if (!fieldEvidence[field] && !supportedByParent) {
      issues.push(
        issue(
          'missing_field_evidence',
          'unresolved',
          `component_data.${field}`,
          'populated proposed fields require fact evidence.',
        ),
      );
    }
  });
  if (candidate.identity_status === 'unresolved' || candidate.identity_status === 'conflicting') {
    issues.push(
      issue(
        'identity_not_resolved',
        'unresolved',
        'identity_status',
        `identity status is '${candidate.identity_status}'.`,
      ),
    );
  }
  if (candidate.identity_source_ids.length === 0) {
    issues.push(
      issue(
        'missing_identity_evidence',
        'unresolved',
        'identity_source_ids',
        'candidate identity has no supporting source.',
      ),
    );
  }
  if (candidate.promotion_status === 'eligible' && issues.length > 0) {
    issues.push(
      issue(
        'ineligible_candidate_marked_eligible',
        'invalid',
        'promotion_status',
        'a candidate with unresolved or invalid conditions cannot be marked eligible.',
      ),
    );
  }
  if (
    candidate.review_status === 'not_required' &&
    candidate.promotion_status === 'review_required'
  ) {
    issues.push(
      issue(
        'review_status_contradiction',
        'invalid',
        'review_status',
        'review_required promotion status cannot have not_required review status.',
      ),
    );
  }
  return result(issues);
};

export const validateIngestionArtifacts = (
  sources: readonly ProductSource[],
  facts: readonly ProductFact[],
  candidate: ProductCandidate,
): IngestionValidation => {
  const sourceResult = validateProductSources(sources);
  const factResult = validateProductFacts(facts, sources);
  const candidateResult = validateProductCandidate(candidate, sources, facts);
  return result([...sourceResult.issues, ...factResult.issues, ...candidateResult.issues]);
};
