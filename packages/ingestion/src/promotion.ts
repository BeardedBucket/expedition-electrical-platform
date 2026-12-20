import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { createHash } from 'node:crypto';
import componentSchema from '../../../data/schemas/component.schema.json' with { type: 'json' };
import { validateComponentLibraryRecord } from '@expedition/engineering-core';
import { atomicProductFields } from './atomic-product-fields.js';
import type {
  JsonObject,
  JsonValue,
  ProductCandidate,
  ProductFact,
  ProductSource,
} from './contracts.js';
import { validateProductCandidate } from './validation.js';
import { isCanonicalQualifiedValue, qualifiedValueCollectionValid } from './qualified-values.js';
import { canonicalIdForIdentity, sameCanonicalProduct } from './product-canonical-identity.js';
import { AC_OPERATION_COMPOSITION_REVISION } from './production-ac-service.js';
import { BATTERY_INTERFACE_COMPOSITION_REVISION } from './production-battery-interface.js';
import {
  AC_CONNECTION_COMPOSITION_REVISION,
  acConnectionIsBound,
} from './production-ac-connection.js';
import { BREAKER_COMPOSITION_REVISION } from './production-breaker-application.js';
import { PROTECTION_ENVIRONMENT_COMPOSITION_REVISION } from './production-fuse-application.js';
import {
  BATTERY_OPERATING_COMPOSITION_REVISION,
  PAIRED_BATTERY_OPERATING_COMPOSITION_REVISION,
} from './production-native-profile.js';
import {
  INSTALLATION_PART_IDENTITY_REVISION,
  PHYSICAL_TERMINAL_COMPOSITION_REVISION,
} from './production-component-structure.js';
import { REVIEWED_STRUCTURE_COMPOSITION_REVISION } from './reviewed-structure-source.js';
export { canonicalIdForIdentity } from './product-canonical-identity.js';

export type PromotionResultStatus = 'success' | 'blocked' | 'invalid';
export type PromotionIssueCode =
  | 'promotion_review_not_approved'
  | 'promotion_candidate_conflicting'
  | 'promotion_identity_unresolved'
  | 'promotion_missing_required_field'
  | 'promotion_unresolved_field'
  | 'promotion_invalid_component'
  | 'promotion_evidence_missing'
  | 'promotion_dangling_resolution'
  | 'promotion_reviewed_evidence_missing'
  | 'promotion_reviewed_evidence_conflict'
  | 'promotion_candidate_validation_failed'
  | 'promotion_snapshot_missing'
  | 'promotion_snapshot_mismatch'
  | 'promotion_already_exists'
  | 'write_not_authorized'
  | 'write_path_invalid'
  | 'write_failed';

export interface PromotionIssue {
  readonly code: PromotionIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface PromotionFieldResolution {
  readonly selected_fact_id: string;
  readonly rationale: string;
}

export interface PromotionReview {
  readonly schema_version: string;
  readonly id: string;
  readonly candidate_id: string;
  readonly candidate_snapshot?: string;
  readonly decision: 'approved' | 'rejected';
  readonly reviewer_id: string;
  readonly reviewed_at: string;
  readonly approved_fields: readonly string[];
  readonly approved_qualified_value_ids?: readonly string[];
  readonly excluded_fields?: readonly string[];
  readonly excluded_fact_ids?: readonly string[];
  /**
   * Facts accepted as source evidence but intentionally not mapped to
   * canonical component fields.
   */
  readonly reviewed_evidence_fact_ids?: readonly string[];
  readonly field_resolutions?: Readonly<Record<string, PromotionFieldResolution>>;
  readonly topology_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly evidence_acknowledged: boolean;
  readonly product_role: string;
  readonly category: string;
  readonly notes?: string;
}

export interface PromotionCatalogContext {
  readonly components?: readonly JsonObject[];
}

export interface PromotionOptions {
  readonly allowLegacyReview?: boolean;
}

export interface PromotionAudit {
  readonly candidate_id: string;
  readonly review_id: string;
  readonly reviewer_id: string;
  readonly reviewed_at: string;
  readonly source_ids: readonly string[];
  readonly field_evidence: Readonly<Record<string, readonly string[]>>;
  readonly qualified_value_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly omitted_qualified_value_ids?: readonly string[];
  readonly topology_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly omitted_fields: readonly string[];
  readonly unverified_fact_ids: readonly string[];
  readonly reviewed_evidence_fact_ids: readonly string[];
}

export interface PromotionResult {
  readonly status: PromotionResultStatus;
  readonly issues: readonly PromotionIssue[];
  readonly proposal?: JsonObject;
  readonly audit?: PromotionAudit;
}

type Validator = ((_value: unknown) => boolean) & {
  errors?: Array<{ instancePath?: string; message?: string }>;
};
const AjvCtor = Ajv2020 as unknown as new (options?: Record<string, unknown>) => {
  compile: (_value: unknown) => Validator;
};
const ajv = new AjvCtor({ allErrors: true, strict: false });
const registerFormats = addFormats as unknown as (instance: {
  addFormat?: (...args: unknown[]) => void;
}) => void;
registerFormats(ajv as unknown as { addFormat?: (...args: unknown[]) => void });
const componentValidator = ajv.compile(componentSchema);

const issue = (code: PromotionIssueCode, path: string, message: string): PromotionIssue => ({
  code,
  path,
  message,
});

const populatedFields = (value: unknown, prefix = ''): string[] => {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return prefix ? [prefix] : [];
  return Object.entries(value).flatMap(([key, child]) =>
    populatedFields(child, prefix ? `${prefix}.${key}` : key),
  );
};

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

const setPath = (root: JsonObject, path: string, value: JsonValue): void => {
  const segments = path.split('.');
  let cursor = root as { [key: string]: JsonValue };
  segments.slice(0, -1).forEach((segment) => {
    const child = cursor[segment];
    if (child === null || typeof child !== 'object' || Array.isArray(child)) cursor[segment] = {};
    cursor = cursor[segment] as { [key: string]: JsonValue };
  });
  cursor[segments[segments.length - 1]] = value;
};

const stableValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, stableValue(child)]),
    );
  }
  return value;
};

export const promotionCandidateSnapshot = (
  candidate: ProductCandidate,
  sources: readonly ProductSource[],
  facts: readonly ProductFact[],
): string => {
  const relevantFactIds = new Set([
    ...Object.values(candidate.field_evidence).flat(),
    ...Object.values(candidate.qualified_value_evidence ?? {}).flat(),
    ...Object.values(candidate.topology_evidence ?? {}).flat(),
  ]);
  for (const derivation of Object.values(candidate.derived_fields ?? {}))
    derivation.input_fact_ids.forEach((factId) => relevantFactIds.add(factId));
  for (const fact of facts)
    fact.derivation?.input_fact_ids.forEach((factId) => relevantFactIds.add(factId));
  const snapshot = {
    candidate: {
      id: candidate.id,
      identity: candidate.identity,
      identity_status: candidate.identity_status,
      review_status: candidate.review_status,
      promotion_status: candidate.promotion_status,
      component_data: candidate.component_data,
      fact_ids: candidate.fact_ids,
      field_evidence: candidate.field_evidence,
      ...(candidate.qualified_value_evidence
        ? { qualified_value_evidence: candidate.qualified_value_evidence }
        : {}),
      ...(candidate.topology_evidence ? { topology_evidence: candidate.topology_evidence } : {}),
      ...(candidate.derived_fields ? { derived_fields: candidate.derived_fields } : {}),
    },
    facts: facts
      .filter((fact) => relevantFactIds.has(fact.id))
      .map((fact) => ({
        id: fact.id,
        source_id: fact.source_id,
        field: fact.field,
        raw_value: fact.raw_value,
        ...(fact.qualified_value
          ? {
              qualified_value: fact.qualified_value,
              raw_unit: fact.raw_unit,
              raw_label: fact.raw_label,
              source_locator: fact.source_locator,
            }
          : {}),
        normalized_value: fact.normalized_value ?? null,
        normalized_unit: fact.normalized_unit ?? null,
        ...(fact.normalization ? { normalization: fact.normalization } : {}),
        fact_state: fact.fact_state,
        review_required: fact.review_required ?? false,
        ...(fact.derivation ? { derivation: fact.derivation } : {}),
        ...(fact.topology_target ? { topology_target: fact.topology_target } : {}),
        ...(fact.target ? { target: fact.target } : {}),
      })),
    sources: sources
      .filter((source) => candidate.source_ids.includes(source.id))
      .map((source) => ({
        id: source.id,
        content_hash: source.content_hash ?? null,
        applicability: source.applicability ?? null,
      })),
  };
  return `sha256:${createHash('sha256')
    .update(JSON.stringify(stableValue(snapshot)), 'utf8')
    .digest('hex')}`;
};

export const canonicalIdFor = (candidate: ProductCandidate): string => {
  return canonicalIdForIdentity(candidate.identity);
};

export const canonicalProposalSchemaIssues = (proposal: JsonObject): PromotionIssue[] => {
  const physical =
    proposal.physical_connection_model === undefined
      ? undefined
      : validateComponentLibraryRecord(proposal);
  componentValidator(proposal);
  const extra = qualifiedValueCollectionValid(proposal.qualified_values)
    ? []
    : [
        issue(
          'promotion_invalid_component',
          'qualified_values',
          'Invalid or duplicate qualified assertions.',
        ),
      ];
  return [
    ...extra,
    ...(physical && !physical.ok
      ? physical.errors.map((message) =>
          issue('promotion_invalid_component', 'physical_connection_model', message),
        )
      : []),
    ...(componentValidator.errors ?? []).map((error) =>
      issue(
        'promotion_invalid_component',
        error.instancePath || '/',
        error.message ?? 'canonical component does not match the schema.',
      ),
    ),
  ];
};

export const canonicalProposalSchemaValid = (proposal: JsonObject): boolean =>
  componentValidator(proposal) &&
  qualifiedValueCollectionValid(proposal.qualified_values) &&
  (proposal.physical_connection_model === undefined || validateComponentLibraryRecord(proposal).ok);

export const canonicalIdentityCollision = (
  proposal: JsonObject,
  components: readonly JsonObject[],
): boolean =>
  components.some(
    (component) =>
      component.id === proposal.id ||
      (proposal.part_number !== null &&
        proposal.part_number !== undefined &&
        component.manufacturer === proposal.manufacturer &&
        component.part_number === proposal.part_number) ||
      sameCanonicalProduct(
        {
          manufacturer:
            typeof proposal.manufacturer === 'string' ? proposal.manufacturer : undefined,
          model: typeof proposal.model === 'string' ? proposal.model : undefined,
          manufacturer_part_number:
            typeof proposal.part_number === 'string' ? proposal.part_number : undefined,
        },
        {
          manufacturer:
            typeof component.manufacturer === 'string' ? component.manufacturer : undefined,
          model: typeof component.model === 'string' ? component.model : undefined,
          part_number:
            typeof component.part_number === 'string' ? component.part_number : undefined,
        },
      ),
  );

const sourceRefsFor = (
  sources: readonly ProductSource[],
  candidate: ProductCandidate,
  review: PromotionReview,
  selectedFieldEvidence: Readonly<Record<string, readonly string[]>>,
  topologyEvidence: Readonly<Record<string, readonly string[]>>,
  qualifiedEvidence: Readonly<Record<string, readonly string[]>> = {},
  facts: readonly ProductFact[] = [],
): JsonValue[] =>
  sources
    .filter((source) => candidate.source_ids.includes(source.id))
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((source) => {
      const sourceQualifiedEvidence = Object.fromEntries(
        Object.entries(qualifiedEvidence)
          .map(
            ([id, ids]) =>
              [
                id,
                ids.filter((id) =>
                  facts.some((fact) => fact.id === id && fact.source_id === source.id),
                ),
              ] as const,
          )
          .filter(([, ids]) => ids.length > 0),
      );
      const factsById = new Map(facts.map((fact) => [fact.id, fact] as const));
      const sourceFactIds = [
        ...new Set([
          ...Object.values(selectedFieldEvidence)
            .flat()
            .filter((factId) => factsById.get(factId)?.source_id === source.id),
          ...Object.values(sourceQualifiedEvidence).flat(),
          ...Object.values(topologyEvidence).flat(),
          ...Object.values(candidate.derived_fields ?? {})
            .flatMap((derivation) =>
              derivation.input_fact_ids.filter(
                (factId) => factsById.get(factId)?.source_id === source.id,
              ),
            )
            .filter((factId) => candidate.fact_ids.includes(factId)),
        ]),
      ].sort();
      // Physical terminal ownership uses atomic qualification IDs, while the
      // review selects projected product facts. Publish the original IDs only
      // from those selected physical-model rows under their exact capture.
      const physicalWitnessIds = sourceFactIds.flatMap((id) => {
        const fact = factsById.get(id);
        return fact?.field === 'physical_connection_model' &&
          selectedFieldEvidence.physical_connection_model?.includes(id) &&
          [PHYSICAL_TERMINAL_COMPOSITION_REVISION, REVIEWED_STRUCTURE_COMPOSITION_REVISION].some(
            (revision) => fact.normalization?.method_version === revision,
          ) &&
          fact.component_structure_source
          ? [fact.component_structure_source.id]
          : [];
      });
      return {
        id: source.id,
        type: source.source_type,
        uri: source.uri,
        publisher: source.publisher,
        retrieved_at: source.retrieved_at,
        ...(source.content_hash ? { content_hash: source.content_hash } : {}),
        candidate_id: candidate.id,
        review_id: review.id,
        ...(Object.keys(sourceQualifiedEvidence).length
          ? {
              qualified_value_evidence: Object.fromEntries(
                Object.entries(sourceQualifiedEvidence).map(([id, ids]) => [id, [...ids]]),
              ),
            }
          : {}),
        fact_ids: [
          ...new Set([
            ...sourceFactIds.filter((factId) => candidate.fact_ids.includes(factId)),
            ...physicalWitnessIds,
          ]),
        ].sort(),
        // Exact rule/source lineage accompanies each selected generic assertion;
        // an ID alone would be insufficient to reproduce its normalization.
        ...(sourceFactIds.some((id) => factsById.get(id)?.semantic_source)
          ? {
              semantic_assertion_evidence: sourceFactIds.flatMap((id) => {
                const lineage = factsById.get(id)?.semantic_source;
                return lineage ? [{ fact_id: id, ...lineage }] : [];
              }) as unknown as JsonValue,
            }
          : {}),
        ...(sourceFactIds.some(
          (id) =>
            factsById.get(id)?.pv_reference_source ||
            factsById.get(id)?.native_profile_source ||
            factsById.get(id)?.component_structure_source,
        )
          ? {
              structured_source_evidence: sourceFactIds.flatMap((id) => {
                const supporting = factsById.get(id);
                const fact =
                  supporting?.pv_reference_source ??
                  supporting?.native_profile_source ??
                  supporting?.component_structure_source;
                // Duplicate capture references are JSON values in a canonical
                // record. Independent copies avoid aliases across sorted keys.
                return fact ? [{ fact_id: id, fact: JSON.parse(JSON.stringify(fact)) }] : [];
              }) as unknown as JsonValue,
            }
          : {}),
      };
    });

const factsForCandidateValidation = (
  candidate: ProductCandidate,
  facts: readonly ProductFact[],
): ProductFact[] => {
  const fieldByFactId = new Map(
    Object.entries(candidate.field_evidence).flatMap(([field, factIds]) =>
      factIds.map((factId) => [factId, field] as const),
    ),
  );
  return facts.map((fact) => {
    const field = fieldByFactId.get(fact.id);
    return field ? { ...fact, field } : fact;
  });
};

const topologyEvidenceForField = (
  field: string,
  topologyEvidence: Readonly<Record<string, readonly string[]>>,
): readonly string[] => {
  const prefixes: Readonly<Record<string, string>> = {
    capabilities: 'capability:',
    ports: 'port:',
    isolation_relationships: 'isolation_relationship:',
    power_paths: 'power_path:',
  };
  const prefix = prefixes[field];
  if (!prefix) return [];
  return [
    ...new Set(
      Object.entries(topologyEvidence)
        .filter(([target]) => target.startsWith(prefix))
        .flatMap(([, factIds]) => factIds),
    ),
  ].sort();
};

const topologyCollectionForKind: Readonly<Record<string, string>> = {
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
};

const topologyDataFor = (
  componentData: JsonObject,
  topologyEvidence: Readonly<Record<string, readonly string[]>>,
): JsonObject => {
  const selected: Record<string, JsonValue> = {};
  Object.keys(topologyEvidence)
    .sort()
    .forEach((key) => {
      const target = key.split(':');
      const kind = target[0];
      const id = target.slice(1).join(':');
      const collectionPath = topologyCollectionForKind[kind];
      if (!collectionPath) return;
      const items = collectionPath
        .split('.')
        .reduce<JsonValue | undefined>(
          (value, segment) =>
            value && typeof value === 'object' && !Array.isArray(value)
              ? value[segment]
              : undefined,
          componentData,
        );
      if (!Array.isArray(items)) return;
      const item = items.find(
        (value): value is JsonObject =>
          value !== null && typeof value === 'object' && !Array.isArray(value) && value.id === id,
      );
      if (!item) return;
      const canonicalItem =
        kind === 'conductive_relationship'
          ? Object.fromEntries(
              Object.entries(item)
                .filter(([field]) => field !== 'directional')
                .map(([field, value]) => [
                  field,
                  field === 'constraints' && Array.isArray(value)
                    ? value.map((constraint) => {
                        if (
                          constraint === null ||
                          typeof constraint !== 'object' ||
                          Array.isArray(constraint)
                        )
                          return constraint;
                        return Object.fromEntries(
                          Object.entries(constraint).filter(
                            ([constraintField]) => constraintField !== 'target',
                          ),
                        );
                      })
                    : value,
                ]),
            )
          : item;
      const [root, ...path] = collectionPath.split('.');
      const existing = selected[root];
      if (path.length === 0) {
        const values: JsonValue[] = Array.isArray(existing) ? existing : [];
        selected[root] = [...values, canonicalItem];
        return;
      }
      const nested =
        existing && typeof existing === 'object' && !Array.isArray(existing)
          ? (existing as JsonObject)
          : {};
      const nestedValues: JsonValue[] = Array.isArray(nested[path[0]])
        ? (nested[path[0]] as JsonValue[])
        : [];
      selected[root] = { ...nested, [path[0]]: [...nestedValues, canonicalItem] };
    });
  const switching = componentData.switching;
  const projectedSwitching = selected.switching;
  if (
    switching &&
    typeof switching === 'object' &&
    !Array.isArray(switching) &&
    projectedSwitching &&
    typeof projectedSwitching === 'object' &&
    !Array.isArray(projectedSwitching)
  ) {
    const sourceControlled = switching.controlled_relationship_ids;
    const configurations = projectedSwitching.configurations;
    if (Array.isArray(sourceControlled) && Array.isArray(configurations)) {
      selected.switching = {
        ...(projectedSwitching as JsonObject),
        controlled_relationship_ids: sourceControlled,
      };
    }
  }
  return selected;
};

const topologyProjectionIssues = (
  componentData: JsonObject,
  projected: JsonObject,
): PromotionIssue[] => {
  const switching = projected.switching;
  if (!switching || typeof switching !== 'object' || Array.isArray(switching)) return [];
  const controlled = switching.controlled_relationship_ids;
  const configurations = switching.configurations;
  const relationships = projected.conductive_relationships;
  if (!Array.isArray(controlled) || !Array.isArray(configurations) || !Array.isArray(relationships))
    return [];
  const relationshipIds = new Set(
    relationships
      .filter(
        (item): item is JsonObject =>
          item !== null && typeof item === 'object' && !Array.isArray(item),
      )
      .map((item) => item.id)
      .filter((id): id is string => typeof id === 'string'),
  );
  const controlledIds = new Set(controlled.filter((id): id is string => typeof id === 'string'));
  const issues: PromotionIssue[] = [];
  for (const id of controlledIds) {
    if (!relationshipIds.has(id))
      issues.push(
        issue(
          'promotion_invalid_component',
          'switching.controlled_relationship_ids',
          `Controlled relationship '${id}' was not approved for promotion.`,
        ),
      );
  }
  for (const configuration of configurations) {
    if (configuration === null || typeof configuration !== 'object' || Array.isArray(configuration))
      continue;
    const activeIds = configuration.active_relationship_ids;
    if (!Array.isArray(activeIds)) continue;
    for (const id of activeIds) {
      if (typeof id === 'string' && !controlledIds.has(id))
        issues.push(
          issue(
            'promotion_invalid_component',
            'switching.configurations.active_relationship_ids',
            `Active relationship '${id}' is not controlled by the projected switching parent.`,
          ),
        );
    }
  }
  return issues;
};

const evaluateCandidatePromotion = (
  candidate: ProductCandidate,
  sources: readonly ProductSource[],
  facts: readonly ProductFact[],
  review: PromotionReview,
  catalogContext: PromotionCatalogContext = {},
  options: PromotionOptions = {},
  preview = false,
): PromotionResult => {
  const issues: PromotionIssue[] = [];
  const snapshot = promotionCandidateSnapshot(candidate, sources, facts);
  if (!review.candidate_snapshot) {
    if (!options.allowLegacyReview || candidate.component_data.qualified_values !== undefined) {
      issues.push(
        issue(
          'promotion_snapshot_missing',
          'review.candidate_snapshot',
          'New promotion reviews must bind the exact reviewed candidate snapshot.',
        ),
      );
    }
  } else if (review.candidate_snapshot !== snapshot) {
    issues.push(
      issue(
        'promotion_snapshot_mismatch',
        'review.candidate_snapshot',
        'The candidate or promotion-relevant evidence changed after review.',
      ),
    );
  }
  const candidateValidation = validateProductCandidate(
    candidate,
    sources,
    factsForCandidateValidation(candidate, facts),
    preview,
  );
  if (candidateValidation.status === 'invalid') {
    issues.push(
      ...candidateValidation.issues
        .filter((item) => item.category === 'invalid')
        .map((item) => issue('promotion_candidate_validation_failed', item.path, item.message)),
    );
    return { status: 'invalid', issues };
  }
  if (review.candidate_id !== candidate.id || (!preview && review.decision !== 'approved')) {
    issues.push(
      issue(
        'promotion_review_not_approved',
        'review',
        'Promotion requires an explicit approved review for this candidate.',
      ),
    );
  }
  if (
    !review.id.trim() ||
    (!preview && (!review.reviewer_id.trim() || !review.reviewed_at.trim()))
  ) {
    issues.push(
      issue(
        'promotion_review_not_approved',
        'review',
        'Approved reviews require an ID, reviewer, and explicit review timestamp.',
      ),
    );
  }
  if (candidate.identity_status === 'unresolved') {
    issues.push(
      issue(
        'promotion_identity_unresolved',
        'identity_status',
        'Candidate identity is unresolved.',
      ),
    );
  } else if (candidate.identity_status === 'conflicting') {
    issues.push(
      issue(
        'promotion_candidate_conflicting',
        'identity_status',
        'Candidate identity contains conflicting claims.',
      ),
    );
  }
  if (!review.evidence_acknowledged) {
    issues.push(
      issue(
        'promotion_evidence_missing',
        'review.evidence_acknowledged',
        'The review must explicitly acknowledge the candidate evidence.',
      ),
    );
  }
  const sourceIds = new Set(sources.map((source) => source.id));
  if (candidate.identity_source_ids.some((sourceId) => !sourceIds.has(sourceId))) {
    issues.push(
      issue(
        'promotion_evidence_missing',
        'identity_source_ids',
        'Candidate identity evidence references a missing source.',
      ),
    );
  }

  const candidateFields = [
    ...new Set([
      ...populatedFields(candidate.component_data).filter(
        (field) =>
          !candidate.id.startsWith('production-candidate.') ||
          !Object.keys(candidate.field_evidence).some(
            (path) => atomicProductFields.has(path) && field.startsWith(`${path}.`),
          ),
      ),
      ...Object.keys(candidate.field_evidence).filter(
        (field) => getPath(candidate.component_data, field) !== undefined,
      ),
    ]),
  ];
  const approvedFields = new Set(review.approved_fields);
  if ([...approvedFields].some((field) => /^qualified_values(?:$|[.[])/.test(field)))
    issues.push(
      issue(
        'promotion_unresolved_field',
        'approved_fields',
        'Qualified assertions require explicit ID selection.',
      ),
    );
  const selectedQualifiedEvidence: Record<string, readonly string[]> = {};
  const qualifiedEntries = Array.isArray(candidate.component_data.qualified_values)
    ? candidate.component_data.qualified_values.filter(isCanonicalQualifiedValue)
    : [];
  const selectedIds = review.approved_qualified_value_ids ?? [];
  if (new Set(selectedIds).size !== selectedIds.length)
    issues.push(
      issue(
        'promotion_unresolved_field',
        'approved_qualified_value_ids',
        'Duplicate qualified IDs.',
      ),
    );
  const selectedAssertions = [];
  for (const id of [...selectedIds].sort()) {
    const assertion = qualifiedEntries.find((entry) => entry.id === id);
    const evidence = candidate.qualified_value_evidence?.[id];
    if (
      !assertion ||
      !evidence?.length ||
      evidence.some((factId) => {
        const fact = facts.find((fact) => fact.id === factId);
        return (
          !fact ||
          ['unresolved', 'conflicting'].includes(fact.fact_state) ||
          (review.excluded_fact_ids ?? []).includes(factId) ||
          (review.reviewed_evidence_fact_ids ?? []).includes(factId)
        );
      })
    )
      issues.push(
        issue(
          'promotion_evidence_missing',
          id,
          'Qualified selection requires complete eligible ID-bound evidence.',
        ),
      );
    else {
      selectedAssertions.push(assertion);
      selectedQualifiedEvidence[id] = [...evidence].sort();
    }
  }
  const resolutions = review.field_resolutions ?? {};
  const factById = new Map(facts.map((fact) => [fact.id, fact]));
  const selectedFieldEvidence: Record<string, readonly string[]> = {};
  const omittedFields = candidateFields
    .filter((field) => field !== 'qualified_values' && !approvedFields.has(field))
    .sort();
  const proposalData: JsonObject = {};
  if (selectedAssertions.length)
    (proposalData as { [key: string]: JsonValue }).qualified_values = selectedAssertions;

  candidateFields
    .filter((field) => approvedFields.has(field) && !/^qualified_values(?:$|[.[])/.test(field))
    .sort()
    .forEach((field) => {
      const evidenceIds =
        candidate.field_evidence[field] ??
        topologyEvidenceForField(
          field,
          review.topology_evidence ?? candidate.topology_evidence ?? {},
        );
      if (!evidenceIds || evidenceIds.length === 0) {
        issues.push(
          issue(
            'promotion_evidence_missing',
            `field_evidence.${field}`,
            `Approved field '${field}' has no evidence.`,
          ),
        );
        return;
      }
      const resolution = resolutions[field];
      const selectedFactIds = resolution ? [resolution.selected_fact_id] : evidenceIds;
      if (
        resolution &&
        (!resolution.rationale.trim() || !factById.has(resolution.selected_fact_id))
      ) {
        issues.push(
          issue(
            'promotion_dangling_resolution',
            `field_resolutions.${field}`,
            `Resolution for '${field}' must select an existing fact and include rationale.`,
          ),
        );
        return;
      }
      if (selectedFactIds.some((factId) => !candidate.fact_ids.includes(factId))) {
        issues.push(
          issue(
            'promotion_dangling_resolution',
            `field_resolutions.${field}`,
            `Resolution for '${field}' references a fact outside the candidate.`,
          ),
        );
        return;
      }
      const selectedFacts = selectedFactIds
        .map((factId) => factById.get(factId))
        .filter((fact): fact is ProductFact => fact !== undefined);
      if (selectedFacts.some((fact) => fact.fact_state === 'unresolved')) {
        issues.push(
          issue(
            'promotion_unresolved_field',
            field,
            `Approved field '${field}' selects unresolved evidence.`,
          ),
        );
        return;
      }
      selectedFieldEvidence[field] = [...selectedFactIds].sort();
      const value = getPath(candidate.component_data, field);
      if (value !== undefined) setPath(proposalData, field, value);
    });

  const manufacturer = candidate.identity.manufacturer;
  const model = candidate.identity.model;
  if (!manufacturer)
    issues.push(
      issue('promotion_missing_required_field', 'manufacturer', 'Manufacturer is required.'),
    );
  if (!model) issues.push(issue('promotion_missing_required_field', 'model', 'Model is required.'));
  if (!review.category.trim())
    issues.push(
      issue('promotion_missing_required_field', 'review.category', 'Category is required.'),
    );
  if (!review.product_role.trim())
    issues.push(
      issue('promotion_missing_required_field', 'review.product_role', 'Product role is required.'),
    );

  const canonicalManufacturer = manufacturer ?? '';
  const canonicalModel = model ?? '';
  const canonicalId = canonicalIdFor(candidate);
  const proposalIdentity: JsonObject = {
    id: canonicalId,
    manufacturer: canonicalManufacturer,
    model: canonicalModel,
    ...(candidate.identity.manufacturer_part_number !== undefined
      ? { part_number: candidate.identity.manufacturer_part_number }
      : {}),
  };
  if (canonicalIdentityCollision(proposalIdentity, catalogContext.components ?? [])) {
    issues.push(
      issue(
        'promotion_already_exists',
        'catalogContext.components',
        `A canonical component already exists for '${canonicalId}'.`,
      ),
    );
  }

  if (issues.length > 0)
    return {
      status: issues.some((item) => item.code === 'promotion_candidate_validation_failed')
        ? 'invalid'
        : 'blocked',
      issues,
    };

  const topologyEvidence = review.topology_evidence ?? candidate.topology_evidence ?? {};
  const approvedTopologyData = topologyDataFor(candidate.component_data, topologyEvidence);
  const topologyIssues = topologyProjectionIssues(candidate.component_data, approvedTopologyData);
  if (topologyIssues.length > 0) return { status: 'invalid', issues: topologyIssues };
  const reviewedEvidenceFactIds = (review.reviewed_evidence_fact_ids ?? []).filter((factId) =>
    candidate.fact_ids.includes(factId),
  );
  const requestedReviewedEvidenceFactIds = review.reviewed_evidence_fact_ids ?? [];
  requestedReviewedEvidenceFactIds
    .filter((factId) => !candidate.fact_ids.includes(factId))
    .forEach((factId) =>
      issues.push(
        issue(
          'promotion_reviewed_evidence_missing',
          'review.reviewed_evidence_fact_ids',
          `Reviewed evidence fact '${factId}' is not present in the candidate.`,
        ),
      ),
    );
  const approvedFactIds = new Set(Object.values(selectedFieldEvidence).flat());
  reviewedEvidenceFactIds
    .filter((factId) => approvedFactIds.has(factId))
    .forEach((factId) =>
      issues.push(
        issue(
          'promotion_reviewed_evidence_conflict',
          'review.reviewed_evidence_fact_ids',
          `Fact '${factId}' cannot be both canonical-approved and evidence-only.`,
        ),
      ),
    );
  const selectedDerivations = Object.fromEntries(
    Object.entries(candidate.derived_fields ?? {}).filter(
      ([field]) => selectedFieldEvidence[field] !== undefined,
    ),
  );
  const proposal: JsonObject = {
    id: canonicalId,
    manufacturer: canonicalManufacturer,
    model: canonicalModel,
    ...(candidate.identity.manufacturer_part_number !== undefined
      ? { part_number: candidate.identity.manufacturer_part_number }
      : {}),
    product_role: review.product_role,
    category: review.category,
    product_family: candidate.identity.product_family ?? null,
    verification_status: 'unverified',
    source_refs: sourceRefsFor(
      sources,
      candidate,
      review,
      selectedFieldEvidence,
      topologyEvidence,
      selectedQualifiedEvidence,
      facts,
    ),
    ...proposalData,
    ...(Object.keys(selectedDerivations).length
      ? { derived_fields: selectedDerivations as unknown as JsonValue }
      : {}),
    ...approvedTopologyData,
  };
  if (!canonicalProposalSchemaValid(proposal))
    return { status: 'invalid', issues: canonicalProposalSchemaIssues(proposal) };

  const approvedStructure = facts.some(
    (fact) =>
      fact.component_structure_source && selectedFieldEvidence[fact.field]?.includes(fact.id),
  );
  const approvedBy = (revision: string) =>
    facts.some(
      (fact) =>
        fact.normalization?.method_version === revision &&
        selectedFieldEvidence[fact.field]?.includes(fact.id),
    );
  if (approvedBy(BATTERY_INTERFACE_COMPOSITION_REVISION) && review.product_role !== 'battery')
    return {
      status: 'invalid',
      issues: [
        issue(
          'promotion_invalid_component',
          'review.product_role',
          'A product-owned storage interface requires an explicitly approved battery role.',
        ),
      ],
    };
  if (
    (approvedBy(BATTERY_OPERATING_COMPOSITION_REVISION) ||
      approvedBy(PAIRED_BATTERY_OPERATING_COMPOSITION_REVISION)) &&
    review.product_role !== 'battery'
  )
    return {
      status: 'invalid',
      issues: [
        issue(
          'promotion_invalid_component',
          'engineering_profile.battery_operating',
          'A product-owned battery temperature profile requires an explicitly approved battery role.',
        ),
      ],
    };
  if (approvedStructure) {
    // Explicit field selection can omit a prerequisite from a complete
    // candidate. Validate the exact record selected for writing as well.
    const validated = validateComponentLibraryRecord(proposal);
    if (!validated.ok)
      return {
        status: 'invalid',
        issues: validated.errors.map((message) =>
          issue('promotion_invalid_component', 'component_structure', message),
        ),
      };
    const service = validated.value.battery_discharge_service;
    const ac = validated.value.ac_equipment;
    const breaker = validated.value.circuit_protection;
    if (
      validated.value.installation_requirements?.version ===
        'equipment-installation-requirements.v2' &&
      validated.value.installation_requirements.settings?.some(
        ({ electrical_binding }) =>
          electrical_binding?.kind === 'switch_configuration' &&
          !validated.value.switching?.controlled_relationship_ids.includes(
            electrical_binding.relationship_id,
          ),
      )
    )
      return {
        status: 'invalid',
        issues: [
          issue(
            'promotion_invalid_component',
            'installation_requirements.settings',
            'Approve the named switched contact with the setting that depends on its installed state.',
          ),
        ],
      };
    if (
      breaker?.kind === 'breaker' &&
      (approvedBy(BREAKER_COMPOSITION_REVISION) ||
        approvedBy(PROTECTION_ENVIRONMENT_COMPOSITION_REVISION) ||
        approvedBy(REVIEWED_STRUCTURE_COMPOSITION_REVISION))
    ) {
      const protection = validated.value.protection?.instances.find(
        ({ id }) => id === breaker.protection_id,
      );
      const contact = validated.value.conductive_relationships?.find(
        ({ id }) =>
          protection?.target?.kind === 'conductive_relationship' && id === protection.target.id,
      );
      if (
        !contact ||
        !breaker.applications.every((entry) =>
          validated.value.ports?.some(
            ({ id, domain }) => id === entry.breaker?.line_port_id && domain === entry.domain,
          ),
        )
      )
        return {
          status: 'invalid',
          issues: [
            issue(
              'promotion_invalid_component',
              'circuit_protection',
              'Approve the exact line ports and protected relationship alongside the breaker application.',
            ),
          ],
        };
    }
    if (
      validated.value.tested_dc_protection_combinations?.some(
        (entry) =>
          entry.version === 'tested-dc-protection-combination.v2' &&
          entry.upstream.component_id !== validated.value.id,
      )
    )
      return {
        status: 'invalid',
        issues: [
          issue(
            'promotion_invalid_component',
            'tested_dc_protection_combinations',
            'The tested combination belongs to the exact upstream component named by the publication.',
          ),
        ],
      };
    if (
      (approvedBy(INSTALLATION_PART_IDENTITY_REVISION) ||
        approvedBy(REVIEWED_STRUCTURE_COMPOSITION_REVISION)) &&
      !(validated.value.installation_requirements?.terminations ?? []).every(({ point_id }) =>
        validated.value.connection_points?.some((point) => point.id === point_id),
      )
    )
      return {
        status: 'invalid',
        issues: [
          issue(
            'promotion_invalid_component',
            'installation_requirements.terminations',
            'Approve the named connection points with their published installation termination requirements.',
          ),
        ],
      };
    if (
      ac &&
      (approvedBy(AC_OPERATION_COMPOSITION_REVISION) ||
        approvedBy(AC_CONNECTION_COMPOSITION_REVISION) ||
        approvedBy(PHYSICAL_TERMINAL_COMPOSITION_REVISION) ||
        approvedBy(REVIEWED_STRUCTURE_COMPOSITION_REVISION))
    ) {
      const pathIds = [ac.inversion?.path_id, ac.charging?.path_id, ac.passthrough?.path_id].filter(
        (pathId) => pathId !== undefined,
      );
      if (
        !acConnectionIsBound(ac, validated.value) ||
        !Object.values(ac.ports).every((id) =>
          validated.value.ports?.some((port) => port.id === id),
        ) ||
        pathIds.some(
          (id) =>
            !validated.value.power_paths?.some(
              (path) =>
                path.id === id &&
                validated.value.capabilities?.some(
                  (capability) => capability.id === path.capability_id,
                ),
            ),
        ) ||
        !Object.values(ac.mode_configurations ?? {}).every((id) =>
          validated.value.switching?.configurations.some(
            (configuration) => configuration.id === id,
          ),
        ) ||
        (Object.keys(ac.mode_configurations ?? {}).length > 0 &&
          !validated.value.switching?.controlled_relationship_ids.every((id) =>
            validated.value.conductive_relationships?.some(
              (relationship) => relationship.id === id,
            ),
          ))
      )
        return {
          status: 'invalid',
          issues: [
            issue(
              'promotion_invalid_component',
              'ac_equipment',
              'Approve the named ports, capabilities, paths and any declared switching states with the AC operating publication.',
            ),
          ],
        };
    }
    if (
      service &&
      !validated.value.ports?.some(
        (port) => port.id === service.port_id && port.domain === 'dc' && port.direction !== 'input',
      )
    )
      return {
        status: 'invalid',
        issues: [
          issue(
            'promotion_invalid_component',
            'battery_discharge_service',
            'Approve the exact DC service port with the battery discharge service.',
          ),
        ],
      };
  }

  const audit: PromotionAudit = {
    candidate_id: candidate.id,
    review_id: review.id,
    reviewer_id: review.reviewer_id,
    reviewed_at: review.reviewed_at,
    source_ids: [...candidate.source_ids].sort(),
    field_evidence: selectedFieldEvidence,
    ...(Object.keys(selectedQualifiedEvidence).length
      ? { qualified_value_evidence: selectedQualifiedEvidence }
      : {}),
    ...(qualifiedEntries.length
      ? {
          omitted_qualified_value_ids: qualifiedEntries
            .filter((entry) => !selectedIds.includes(entry.id))
            .map((entry) => entry.id)
            .sort(),
        }
      : {}),
    ...(Object.keys(topologyEvidence).length > 0 ? { topology_evidence: topologyEvidence } : {}),
    omitted_fields: omittedFields,
    unverified_fact_ids: facts
      .filter((fact) => fact.fact_state !== 'verified')
      .map((fact) => fact.id)
      .sort(),
    reviewed_evidence_fact_ids: [...reviewedEvidenceFactIds].sort(),
  };
  return { status: 'success', issues: [], proposal, audit };
};

export const promoteCandidate = (
  candidate: ProductCandidate,
  sources: readonly ProductSource[],
  facts: readonly ProductFact[],
  review: PromotionReview,
  catalogContext?: PromotionCatalogContext,
  options?: PromotionOptions,
): PromotionResult =>
  evaluateCandidatePromotion(candidate, sources, facts, review, catalogContext, options);

/** Same proposal/validation path as promotion. The result deliberately cannot
 * be passed to the canonical writer as a successful promotion. */
export const previewCandidatePromotion = (
  candidate: ProductCandidate,
  sources: readonly ProductSource[],
  facts: readonly ProductFact[],
  selection: Omit<PromotionReview, 'decision' | 'reviewer_id' | 'reviewed_at'>,
  catalogContext?: PromotionCatalogContext,
) => {
  const result = evaluateCandidatePromotion(
    candidate,
    sources,
    facts,
    { ...selection, decision: 'rejected', reviewer_id: '', reviewed_at: '' },
    catalogContext,
    {},
    true,
  );
  return {
    status: result.status === 'success' ? ('preview' as const) : result.status,
    issues: result.issues,
    ...(result.proposal ? { proposal: result.proposal } : {}),
  };
};
