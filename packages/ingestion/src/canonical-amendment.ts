import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, win32 } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import componentSchema from '../../../data/schemas/component.schema.json' with { type: 'json' };
import type { CanonicalQualifiedValue, JsonObject, JsonValue, ProductFact } from './contracts.js';
import type { NormalizedProductFact } from './normalization-types.js';
import type { PromotionReview } from './promotion.js';
import { isSupportedCanonicalField } from './field-mapping.js';
import {
  isCanonicalQualifiedValue,
  sourceSupportsQualifiedValue,
  qualifiedValueCollectionValid,
} from './qualified-values.js';
import {
  artifactDigest,
  deterministicSerialize,
  PRODUCTION_SCHEMA_VERSION,
} from './production-contracts.js';
import { extractDocumentFromRetainedCapture } from './document-extraction.js';
import {
  applyEngineeringCorrection,
  correctionFileDigest,
  type VersionedEngineeringCorrection,
} from './canonical-engineering-correction.js';
import { canonicalEngineeringDigest } from '@expedition/engineering-core/canonical-verification';
import { validateComponentLibraryRecord } from '@expedition/engineering-core';
import { withCanonicalRecordLock } from './canonical-record-lock.js';

export type CanonicalAmendmentStatus = 'proposed' | 'blocked' | 'invalid' | 'dry_run' | 'written';

export type CanonicalAmendmentIssueCode =
  | 'amendment_review_not_approved'
  | 'amendment_missing_required_field'
  | 'amendment_missing_expected_snapshot'
  | 'amendment_field_not_approved'
  | 'amendment_action_missing'
  | 'amendment_action_without_approval'
  | 'amendment_action_conflict'
  | 'amendment_operation_state_mismatch'
  | 'amendment_identity_field_prohibited'
  | 'amendment_verification_status_prohibited'
  | 'amendment_unsupported_operation'
  | 'canonical_snapshot_mismatch'
  | 'amendment_invalid_component'
  | 'amendment_write_not_authorized'
  | 'write_path_invalid'
  | 'write_failed'
  | 'amendment_component_not_found'
  | 'amendment_target_missing'
  | 'amendment_already_applied'
  | 'amendment_missing_field_evidence'
  | 'amendment_evidence_field_mismatch'
  | 'amendment_unsafe_field_path'
  | 'amendment_unresolved_evidence'
  | 'amendment_candidate_validation_failed'
  | 'amendment_topology_invalid_id'
  | 'amendment_topology_duplicate_id'
  | 'amendment_topology_value_mismatch'
  | 'amendment_topology_missing_evidence'
  | 'amendment_topology_evidence_mismatch'
  | 'amendment_topology_evidence_conflict'
  | 'amendment_topology_invalid_reference'
  | 'amendment_constraint_invalid_reference'
  | 'amendment_constraint_duplicate_id'
  | 'amendment_constraint_missing_evidence'
  | 'amendment_constraint_evidence_mismatch'
  | 'amendment_constraint_already_exists'
  | 'amendment_constraint_missing'
  | 'amendment_qualified_value_invalid'
  | 'amendment_qualified_value_evidence_mismatch';

export interface CanonicalAmendmentIssue {
  readonly code: CanonicalAmendmentIssueCode;
  readonly path: string;
  readonly message: string;
}

export type CanonicalQualifiedValueOperation = (
  { readonly operation: 'add' } | { readonly operation: 'replace' }
) & {
  readonly id: string;
  readonly value: CanonicalQualifiedValue;
  readonly evidence?: readonly string[];
};

export interface CanonicalQualifiedValueChange {
  readonly operation: 'add' | 'replace';
  readonly id: string;
  readonly previous_value?: CanonicalQualifiedValue;
  readonly value: CanonicalQualifiedValue;
  readonly fact_ids: readonly string[];
  readonly review_id: string;
}

export interface CanonicalAmendmentReview extends PromotionReview {
  readonly engineering_correction?: VersionedEngineeringCorrection;
  readonly qualified_value_operations?: readonly CanonicalQualifiedValueOperation[];
  readonly qualified_value_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly component_id?: string;
  readonly canonical_id?: string;
  readonly expected_snapshot?: string;
  readonly expected_current_snapshot?: string;
  readonly rationale?: string;
  readonly field_actions?: Readonly<Record<string, 'add' | 'replace' | 'remove'>>;
  readonly field_changes?: Readonly<Record<string, 'add' | 'replace' | 'remove'>>;
  readonly field_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly topology_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly constraint_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly topology_operations?: readonly CanonicalTopologyAddOperation[];
  readonly constraint_operations?: readonly CanonicalConstraintOperation[];
}

export type CanonicalConstraintOperation =
  | {
      readonly operation: 'add';
      readonly port_id: string;
      readonly id: string;
      readonly value: JsonObject;
      readonly evidence?: readonly string[];
    }
  | {
      readonly operation: 'enrich';
      readonly port_id: string;
      readonly id: string;
      readonly value: JsonObject;
      readonly evidence?: readonly string[];
    };

export interface CanonicalAmendmentCandidate {
  readonly qualified_value_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly component_data?: JsonObject;
  readonly field_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly topology_evidence?: Readonly<Record<string, readonly string[]>>;
  readonly fact_ids?: readonly string[];
  readonly source_ids?: readonly string[];
  readonly facts?: readonly ProductFact[];
  readonly normalized_facts?: readonly NormalizedProductFact[];
}

export interface CanonicalAmendmentChange {
  readonly field: string;
  readonly operation: 'add' | 'replace';
  readonly previous_value?: JsonValue;
  readonly new_value: JsonValue;
  readonly review_id: string;
  readonly fact_ids: readonly string[];
}

export type CanonicalTopologyKind =
  | 'capability'
  | 'port'
  | 'power_path'
  | 'connection_point'
  | 'conductive_relationship'
  | 'switching_configuration'
  | 'protection_instance'
  | 'measurement_instance'
  | 'interaction_endpoint'
  | 'physical_connector'
  | 'physical_connector_association'
  | 'isolation_relationship';

export interface CanonicalTopologyAddOperation {
  readonly operation: 'add';
  readonly kind: CanonicalTopologyKind;
  readonly id: string;
  readonly value: JsonObject;
  readonly evidence?: readonly string[];
}

export interface CanonicalTopologyChange {
  readonly operation: 'add';
  readonly kind: CanonicalTopologyKind;
  readonly id: string;
  readonly value: JsonObject;
  readonly fact_ids: readonly string[];
  readonly review_id: string;
}

export interface CanonicalAmendmentRequest {
  readonly current: JsonObject;
  readonly current_raw?: string;
  /** Retained publisher bytes are used under the writer lock and never serialized. */
  readonly display_label_source_bytes?: Uint8Array;
  readonly candidate?: CanonicalAmendmentCandidate;
  readonly review: CanonicalAmendmentReview;
  readonly facts?: readonly ProductFact[];
  readonly write?: boolean;
  readonly destinationRoot?: string;
  readonly filename?: string;
  readonly filesystem?: CanonicalAmendmentFilesystem;
}

export interface CanonicalAmendmentFilesystem {
  readonly access: (path: string) => Promise<void>;
  readonly readFile: (path: string, encoding: 'utf8') => Promise<string>;
  readonly mkdir: (path: string, options: { recursive: true }) => Promise<void>;
  readonly writeFile: (
    path: string,
    data: string,
    options: { encoding: 'utf8'; flag: 'wx' },
  ) => Promise<void>;
  readonly rename: (oldPath: string, newPath: string) => Promise<void>;
  readonly rm: (path: string, options: { force: true }) => Promise<void>;
}

export interface CanonicalAmendmentResult {
  readonly status: CanonicalAmendmentStatus;
  readonly issues: readonly CanonicalAmendmentIssue[];
  readonly proposal?: JsonObject;
  readonly current?: JsonObject;
  readonly expected_snapshot?: string;
  readonly actual_snapshot?: string;
  readonly path?: string;
  readonly serialized?: string;
  readonly changes?: readonly CanonicalAmendmentChange[];
  readonly topology_changes?: readonly CanonicalTopologyChange[];
  readonly constraint_changes?: readonly CanonicalConstraintChange[];
  readonly qualified_value_changes?: readonly CanonicalQualifiedValueChange[];
  readonly engineering_correction?: VersionedEngineeringCorrection;
  readonly schema_valid: boolean;
}

export interface CanonicalConstraintChange {
  readonly operation: 'add' | 'enrich';
  readonly port_id: string;
  readonly id: string;
  readonly value: JsonObject;
  readonly fact_ids: readonly string[];
  readonly review_id: string;
}

const AjvCtor = Ajv2020 as unknown as new (options?: Record<string, unknown>) => {
  compile: (_value: unknown) => ((value: unknown) => boolean) & {
    errors?: Array<{ instancePath?: string; message?: string }>;
  };
};
const ajv = new AjvCtor({ allErrors: true, strict: false });
const registerFormats = addFormats as unknown as (instance: {
  addFormat?: (...args: unknown[]) => void;
}) => void;
registerFormats(ajv as unknown as { addFormat?: (...args: unknown[]) => void });
const componentValidator = ajv.compile(componentSchema);

const IDENTITY_FIELDS = new Set([
  'id',
  'manufacturer',
  'model',
  'part_number',
  'product_family',
  'product_role',
  'category',
  'verification_status',
]);

const issue = (
  code: CanonicalAmendmentIssueCode,
  path: string,
  message: string,
): CanonicalAmendmentIssue => ({ code, path, message });

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const getPath = (root: JsonObject, path: string): JsonValue | undefined =>
  path.split('.').reduce<JsonValue | undefined>((value, segment) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    return (value as JsonObject)[segment];
  }, root as JsonValue);

const hasPath = (root: JsonObject, path: string): boolean => {
  const segments = path.split('.');
  let value: JsonValue | undefined = root;
  for (const segment of segments) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    if (!Object.prototype.hasOwnProperty.call(value, segment)) return false;
    value = (value as JsonObject)[segment];
  }
  return true;
};

const setPath = (root: JsonObject, path: string, value: JsonValue): void => {
  const segments = path.split('.');
  let cursor = root as { [key: string]: JsonValue };
  for (const segment of segments.slice(0, -1)) {
    const child = cursor[segment];
    if (child === null || typeof child !== 'object' || Array.isArray(child)) cursor[segment] = {};
    cursor = cursor[segment] as { [key: string]: JsonValue };
  }
  cursor[segments[segments.length - 1]] = value;
};

// Approval/history and candidate objects can share references. They represent
// JSON values, not YAML graph identity: sorted keys must not emit an alias before
// its anchor. The verification writer uses the same value-copy convention.
const canonicalYaml = (value: JsonObject): string =>
  stringifyYaml(value, { sortMapEntries: true, aliasDuplicateObjects: false });

export const canonicalSerializedSnapshot = (current: JsonObject): string =>
  `sha256:${createHash('sha256').update(canonicalYaml(current), 'utf8').digest('hex')}`;

export const canonicalSnapshotIdentity = canonicalSerializedSnapshot;
export const canonicalComponentSnapshot = canonicalSerializedSnapshot;
export const canonicalFingerprint = canonicalSerializedSnapshot;

const candidateData = (candidate: CanonicalAmendmentCandidate | undefined): JsonObject =>
  candidate?.component_data ?? (candidate as unknown as JsonObject) ?? {};

const candidateEvidence = (
  candidate: CanonicalAmendmentCandidate | undefined,
  review: CanonicalAmendmentReview,
  field: string,
): readonly string[] => review.field_evidence?.[field] ?? candidate?.field_evidence?.[field] ?? [];

const unsafeFieldPath = (field: string): boolean =>
  field.length === 0 ||
  field
    .split('.')
    .some(
      (segment) =>
        segment.length === 0 ||
        segment === '__proto__' ||
        segment === 'prototype' ||
        segment === 'constructor',
    );

const factIndex = (
  candidate: CanonicalAmendmentCandidate | undefined,
  facts: readonly ProductFact[],
): Map<string, ProductFact> =>
  new Map([...(candidate?.facts ?? []), ...facts].map((fact) => [fact.id, fact]));

const existingAmendmentIds = (current: JsonObject): Set<string> => {
  const history = current.amendment_history;
  if (!Array.isArray(history)) return new Set();
  return new Set(
    history.flatMap((entry) =>
      entry &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      typeof entry.review_id === 'string'
        ? [entry.review_id]
        : [],
    ),
  );
};

const schemaIssues = (proposal: JsonObject): CanonicalAmendmentIssue[] => {
  componentValidator(proposal);
  return (componentValidator.errors ?? []).map((error) =>
    issue(
      'amendment_invalid_component',
      error.instancePath || '/',
      error.message ?? 'canonical component does not match the schema.',
    ),
  );
};

const safeCanonicalPath = (
  destinationRoot: string,
  filename: string,
): { path?: string; issue?: CanonicalAmendmentIssue } => {
  if (
    !filename ||
    !filename.endsWith('.yaml') ||
    isAbsolute(filename) ||
    win32.isAbsolute(filename) ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename === '.' ||
    filename === '..'
  ) {
    return {
      issue: issue(
        'write_path_invalid',
        'filename',
        'Canonical amendment filename must be a single .yaml filename.',
      ),
    };
  }
  const root = resolve(destinationRoot);
  const target = resolve(root, filename);
  const withinRoot = relative(root, target);
  if (!withinRoot || withinRoot.startsWith('..') || isAbsolute(withinRoot)) {
    return {
      issue: issue(
        'write_path_invalid',
        'filename',
        'Canonical amendment destination must remain inside the declared root directory.',
      ),
    };
  }
  return { path: target };
};

const amendmentHistoryEntry = (
  review: CanonicalAmendmentReview,
  expectedSnapshot: string,
  changes: readonly CanonicalAmendmentChange[],
  candidate: CanonicalAmendmentCandidate | undefined,
  topologyChanges: readonly CanonicalTopologyChange[] = [],
  constraintChanges: readonly CanonicalConstraintChange[] = [],
  qualifiedChanges: readonly CanonicalQualifiedValueChange[] = [],
): JsonObject => ({
  review_id: review.id,
  candidate_id: review.candidate_id,
  expected_snapshot: expectedSnapshot,
  fields: changes.map((change) => ({ ...change, fact_ids: [...change.fact_ids] })),
  source_ids: [...(candidate?.source_ids ?? [])],
  ...(qualifiedChanges.length
    ? {
        qualified_value_operations: qualifiedChanges.map((change) =>
          clone(change as unknown as JsonObject),
        ),
      }
    : {}),
  ...(topologyChanges.length > 0
    ? {
        topology_operations: topologyChanges.map((change) => ({
          operation: change.operation,
          kind: change.kind,
          id: change.id,
          value: clone(change.value),
          fact_ids: [...change.fact_ids],
          review_id: change.review_id,
        })),
      }
    : {}),
  ...(constraintChanges.length > 0
    ? {
        constraint_operations: constraintChanges.map((change) => ({
          operation: change.operation,
          port_id: change.port_id,
          id: change.id,
          value: clone(change.value),
          fact_ids: [...change.fact_ids],
          review_id: change.review_id,
        })),
      }
    : {}),
});

const topologyCollection = {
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

const topologyTargetKey = (kind: CanonicalTopologyKind, id: string): string => `${kind}:${id}`;

const validateProposedTopology = (proposal: JsonObject): CanonicalAmendmentIssue[] => {
  const issues: CanonicalAmendmentIssue[] = [];
  const capabilities = Array.isArray(proposal.capabilities) ? proposal.capabilities : undefined;
  const ports = Array.isArray(proposal.ports) ? proposal.ports : undefined;
  const paths = Array.isArray(proposal.power_paths) ? proposal.power_paths : undefined;
  const connectionPoints = Array.isArray(proposal.connection_points)
    ? proposal.connection_points
    : undefined;
  const physicalConnectors = Array.isArray(proposal.physical_connectors)
    ? proposal.physical_connectors
    : undefined;
  const physicalConnectorAssociations = Array.isArray(proposal.physical_connector_associations)
    ? proposal.physical_connector_associations
    : undefined;
  const conductiveRelationships = Array.isArray(proposal.conductive_relationships)
    ? proposal.conductive_relationships
    : undefined;
  const isolationRelationships = Array.isArray(proposal.isolation_relationships)
    ? proposal.isolation_relationships
    : undefined;
  const ids = (items: JsonValue[] | undefined): Set<string> =>
    new Set(
      (items ?? []).flatMap((item) =>
        item && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string'
          ? [item.id]
          : [],
      ),
    );
  const capabilityIds = ids(capabilities);
  const portDirections = new Map<string, string>(
    (ports ?? []).flatMap((item) =>
      item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      typeof item.id === 'string' &&
      typeof item.direction === 'string'
        ? [[item.id, item.direction]]
        : [],
    ),
  );
  const pathIds = ids(paths);
  const connectionPointIds = ids(connectionPoints);
  const physicalConnectorIds = ids(physicalConnectors);
  const physicalConnectorAssociationIds = ids(physicalConnectorAssociations);
  const conductiveRelationshipIds = ids(conductiveRelationships);
  const isolationRelationshipIds = ids(isolationRelationships);
  const portIds = ids(ports);
  const switching = proposal.switching;
  const switchingConfigurations =
    switching && typeof switching === 'object' && !Array.isArray(switching)
      ? Array.isArray(switching.configurations)
        ? switching.configurations
        : undefined
      : undefined;
  const switchingConfigurationIds = ids(switchingConfigurations);
  const protection = proposal.protection;
  const protectionInstances =
    protection && typeof protection === 'object' && !Array.isArray(protection)
      ? Array.isArray(protection.instances)
        ? protection.instances
        : undefined
      : undefined;
  const protectionInstanceIds = ids(protectionInstances);
  const measurement = proposal.measurement;
  const measurementInstances =
    measurement && typeof measurement === 'object' && !Array.isArray(measurement)
      ? Array.isArray(measurement.instances)
        ? measurement.instances
        : undefined
      : undefined;
  const measurementInstanceIds = ids(measurementInstances);
  if (capabilities && capabilityIds.size !== capabilities.length) {
    issues.push(
      issue('amendment_topology_duplicate_id', 'capabilities', 'Capability IDs must be unique.'),
    );
  }
  if (ports && ids(ports).size !== ports.length) {
    issues.push(issue('amendment_topology_duplicate_id', 'ports', 'Port IDs must be unique.'));
  }
  if (paths && pathIds.size !== paths.length) {
    issues.push(
      issue('amendment_topology_duplicate_id', 'power_paths', 'Power path IDs must be unique.'),
    );
  }
  if (connectionPoints && connectionPointIds.size !== connectionPoints.length) {
    issues.push(
      issue(
        'amendment_topology_duplicate_id',
        'connection_points',
        'Connection point IDs must be unique.',
      ),
    );
  }
  if (physicalConnectors && physicalConnectorIds.size !== physicalConnectors.length) {
    issues.push(
      issue(
        'amendment_topology_duplicate_id',
        'physical_connectors',
        'Physical connector IDs must be unique.',
      ),
    );
  }
  if (
    physicalConnectorAssociations &&
    physicalConnectorAssociationIds.size !== physicalConnectorAssociations.length
  ) {
    issues.push(
      issue(
        'amendment_topology_duplicate_id',
        'physical_connector_associations',
        'Physical connector association IDs must be unique.',
      ),
    );
  }
  (physicalConnectorAssociations ?? []).forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const connectorId = item.connector_id;
    const target = item.target;
    const targetKind =
      target && typeof target === 'object' && !Array.isArray(target) ? target.kind : undefined;
    const targetId =
      target && typeof target === 'object' && !Array.isArray(target) ? target.id : undefined;
    const targetIds =
      targetKind === 'interaction_endpoint'
        ? new Set(
            (Array.isArray(proposal.interaction_endpoints)
              ? proposal.interaction_endpoints
              : []
            ).flatMap((value) =>
              value &&
              typeof value === 'object' &&
              !Array.isArray(value) &&
              typeof value.id === 'string'
                ? [value.id]
                : [],
            ),
          )
        : targetKind === 'terminal'
          ? new Set(
              (Array.isArray(proposal.terminals) ? proposal.terminals : []).flatMap((value) =>
                value &&
                typeof value === 'object' &&
                !Array.isArray(value) &&
                typeof value.id === 'string'
                  ? [value.id]
                  : [],
              ),
            )
          : targetKind === 'connection_point'
            ? connectionPointIds
            : targetKind === 'port'
              ? portIds
              : undefined;
    if (
      typeof connectorId !== 'string' ||
      !physicalConnectorIds.has(connectorId) ||
      !targetIds ||
      typeof targetId !== 'string' ||
      !targetIds.has(targetId)
    ) {
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `physical_connector_associations[${index}]`,
          'Physical connector association must reference an existing connector and supported target.',
        ),
      );
    }
  });
  if (
    conductiveRelationships &&
    conductiveRelationshipIds.size !== conductiveRelationships.length
  ) {
    issues.push(
      issue(
        'amendment_topology_duplicate_id',
        'conductive_relationships',
        'Conductive relationship IDs must be unique.',
      ),
    );
  }
  if (isolationRelationships && isolationRelationshipIds.size !== isolationRelationships.length) {
    issues.push(
      issue(
        'amendment_topology_duplicate_id',
        'isolation_relationships',
        'Isolation relationship IDs must be unique.',
      ),
    );
  }
  if (
    switchingConfigurations &&
    switchingConfigurationIds.size !== switchingConfigurations.length
  ) {
    issues.push(
      issue(
        'amendment_topology_duplicate_id',
        'switching.configurations',
        'Switching configuration IDs must be unique.',
      ),
    );
  }
  if (protectionInstances && protectionInstanceIds.size !== protectionInstances.length) {
    issues.push(
      issue(
        'amendment_topology_duplicate_id',
        'protection.instances',
        'Protection instance IDs must be unique.',
      ),
    );
  }
  if (measurementInstances && measurementInstanceIds.size !== measurementInstances.length) {
    issues.push(
      issue(
        'amendment_topology_duplicate_id',
        'measurement.instances',
        'Measurement instance IDs must be unique.',
      ),
    );
  }
  (connectionPoints ?? []).forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const portId = item.port_id;
    if (typeof portId === 'string' && !portIds.has(portId)) {
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `connection_points[${index}].port_id`,
          `Unknown port '${portId}'.`,
        ),
      );
    }
  });
  (conductiveRelationships ?? []).forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const participants = item.participants;
    if (!Array.isArray(participants)) return;
    participants.forEach((participant, participantIndex) => {
      if (!participant || typeof participant !== 'object' || Array.isArray(participant)) return;
      const kind = participant.kind;
      const id = participant.id;
      const known =
        (kind === 'port' && portIds.has(id as string)) ||
        (kind === 'connection_point' && connectionPointIds.has(id as string));
      if (!known) {
        issues.push(
          issue(
            'amendment_topology_invalid_reference',
            `conductive_relationships[${index}].participants[${participantIndex}]`,
            `Unknown ${String(kind)} '${String(id)}'.`,
          ),
        );
      }
    });
    (isolationRelationships ?? []).forEach((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return;
      const participants = item.participants;
      if (!Array.isArray(participants)) return;
      participants.forEach((participant, participantIndex) => {
        if (!participant || typeof participant !== 'object' || Array.isArray(participant)) return;
        const kind = participant.kind;
        const id = participant.id;
        const known = kind === 'case' || (kind === 'port' && portIds.has(id as string));
        if (!known) {
          issues.push(
            issue(
              'amendment_topology_invalid_reference',
              `isolation_relationships[${index}].participants[${participantIndex}]`,
              `Unknown ${String(kind)} '${String(id)}'.`,
            ),
          );
        }
      });
    });
  });
  (paths ?? []).forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const capabilityId = item.capability_id;
    const fromPort = item.from_port;
    const toPort = item.to_port;
    if (typeof capabilityId === 'string' && !capabilityIds.has(capabilityId))
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `power_paths[${index}].capability_id`,
          `Unknown capability '${capabilityId}'.`,
        ),
      );
    if (typeof fromPort === 'string' && !portDirections.has(fromPort))
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `power_paths[${index}].from_port`,
          `Unknown port '${fromPort}'.`,
        ),
      );
    else if (typeof fromPort === 'string' && portDirections.get(fromPort) === 'output')
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `power_paths[${index}].from_port`,
          'from_port must be input or bidirectional.',
        ),
      );
    if (typeof toPort === 'string' && !portDirections.has(toPort))
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `power_paths[${index}].to_port`,
          `Unknown port '${toPort}'.`,
        ),
      );
    else if (typeof toPort === 'string' && portDirections.get(toPort) === 'input')
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `power_paths[${index}].to_port`,
          'to_port must be output or bidirectional.',
        ),
      );
    if (typeof fromPort === 'string' && fromPort === toPort)
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `power_paths[${index}]`,
          'A power path cannot connect a port to itself.',
        ),
      );
  });
  (protectionInstances ?? []).forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const application = item.application;
    const target = item.target;
    if (application !== 'external_circuit' && application !== 'internal_device') {
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `protection.instances[${index}].application`,
          'Protection application must be external_circuit or internal_device.',
        ),
      );
    }
    if (item.function !== 'overcurrent') {
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `protection.instances[${index}].function`,
          'Protection function must be overcurrent.',
        ),
      );
    }
    if (application === 'external_circuit' && (!target || typeof target !== 'object')) {
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `protection.instances[${index}].target`,
          'External circuit protection requires a topology target.',
        ),
      );
    }
    if (target && typeof target === 'object' && !Array.isArray(target)) {
      const targetKind = target.kind;
      const targetId = target.id;
      const known =
        typeof targetId === 'string' &&
        ((targetKind === 'conductive_relationship' && conductiveRelationshipIds.has(targetId)) ||
          (targetKind === 'connection_point' && connectionPointIds.has(targetId)) ||
          (targetKind === 'port' && portIds.has(targetId)));
      if (!known) {
        issues.push(
          issue(
            'amendment_topology_invalid_reference',
            `protection.instances[${index}].target`,
            `Unknown protection topology target '${String(targetKind)}:${String(targetId)}'.`,
          ),
        );
      }
    }
  });
  (measurementInstances ?? []).forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const quantity = item.quantity;
    const target = item.target;
    const targetKind =
      target && typeof target === 'object' && !Array.isArray(target) ? target.kind : undefined;
    const targetId =
      target && typeof target === 'object' && !Array.isArray(target) ? target.id : undefined;
    const known =
      typeof targetId === 'string' &&
      ((quantity === 'current' &&
        targetKind === 'conductive_relationship' &&
        conductiveRelationshipIds.has(targetId)) ||
        (quantity === 'voltage' &&
          targetKind === 'connection_point' &&
          connectionPointIds.has(targetId)) ||
        (quantity === 'voltage' && targetKind === 'port' && portIds.has(targetId)));
    if (!known) {
      issues.push(
        issue(
          'amendment_topology_invalid_reference',
          `measurement.instances[${index}].target`,
          `Measurement ${String(quantity)} target must reference a compatible existing topology object.`,
        ),
      );
    }
  });
  return issues;
};

export const proposeCanonicalAmendment = ({
  current,
  current_raw,
  candidate,
  facts = [],
  review,
}: CanonicalAmendmentRequest): CanonicalAmendmentResult => {
  const issues: CanonicalAmendmentIssue[] = [];
  const actions = { ...(review.field_actions ?? {}), ...(review.field_changes ?? {}) };
  const approved = new Set(review.approved_fields ?? []);
  const expectedSnapshot = review.expected_snapshot ?? review.expected_current_snapshot;
  const componentId =
    review.component_id ??
    review.canonical_id ??
    (typeof current.id === 'string' ? current.id : '');
  const data = candidateData(candidate);
  const evidenceFacts = factIndex(candidate, facts);
  const changes: CanonicalAmendmentChange[] = [];
  const topologyChanges: CanonicalTopologyChange[] = [];
  const qualifiedChanges: CanonicalQualifiedValueChange[] = [];
  const actualSnapshot = canonicalSerializedSnapshot(current);
  for (const field of Object.keys(review.field_actions ?? {})) {
    const primary = review.field_actions?.[field];
    const alias = review.field_changes?.[field];
    if (primary && alias && primary !== alias) {
      issues.push(
        issue(
          'amendment_action_conflict',
          field,
          'Conflicting amendment action aliases are not accepted.',
        ),
      );
    }
  }

  if (
    review.decision !== 'approved' ||
    !review.id.trim() ||
    !review.reviewer_id.trim() ||
    !review.reviewed_at.trim()
  ) {
    issues.push(
      issue(
        'amendment_review_not_approved',
        'review',
        'Canonical amendment requires an explicit approved review with identity and timestamp.',
      ),
    );
  }
  if (!review.evidence_acknowledged) {
    issues.push(
      issue(
        'amendment_review_not_approved',
        'review.evidence_acknowledged',
        'Evidence must be acknowledged.',
      ),
    );
  }
  if (!componentId.trim()) {
    issues.push(
      issue(
        'amendment_missing_required_field',
        'review.component_id',
        'Canonical component ID is required.',
      ),
    );
  }
  if (current.id !== componentId) {
    issues.push(
      issue(
        'amendment_component_not_found',
        'review.component_id',
        'Review component ID does not match the current record.',
      ),
    );
  }
  if (!expectedSnapshot) {
    issues.push(
      issue(
        'amendment_missing_expected_snapshot',
        'review.expected_snapshot',
        'An explicit reviewed canonical snapshot is required.',
      ),
    );
  } else if (expectedSnapshot !== actualSnapshot) {
    issues.push(
      issue(
        'canonical_snapshot_mismatch',
        'review.expected_snapshot',
        'The reviewed snapshot does not match the current canonical snapshot.',
      ),
    );
  }
  if (existingAmendmentIds(current).has(review.id)) {
    issues.push(
      issue(
        'amendment_already_applied',
        'review.id',
        `Amendment review '${review.id}' has already been applied.`,
      ),
    );
  }

  const correction = review.engineering_correction;
  if (correction) {
    const mixed =
      approved.size ||
      Object.keys(actions).length ||
      review.topology_operations?.length ||
      review.constraint_operations?.length ||
      review.qualified_value_operations?.length;
    if (
      issues.length ||
      mixed ||
      review.component_id !== correction.component_id ||
      !Number.isFinite(Date.parse(review.reviewed_at))
    ) {
      return {
        status: 'blocked',
        schema_valid: false,
        issues: [
          ...issues,
          issue(
            'amendment_unsupported_operation',
            'engineering_correction',
            'An isolated, explicitly attributed correction review is required.',
          ),
        ],
      };
    }
    // The public preview and persistent writer both replay display evidence.
    // This synchronous internal draft only establishes closed scope and CAS.
    const preview = previewBoundEngineeringCorrection(current, current_raw, correction);
    if (preview.status !== 'proposed' || !preview.proposal) return preview;
    const proposal = {
      ...preview.proposal,
      amendment_history: [
        ...(Array.isArray(current.amendment_history) ? current.amendment_history : []),
        {
          review_id: review.id,
          candidate_id: review.candidate_id,
          expected_snapshot: actualSnapshot,
          fields: [],
          source_ids: correction.display_label
            ? [correction.display_label.source_ref_id]
            : (correction.new_source_refs?.map((ref) => ref.id) ?? []),
          engineering_correction: correction as unknown as JsonObject,
          decision_attribution: {
            reviewer_id: review.reviewer_id,
            reviewed_at: review.reviewed_at,
          },
        },
      ],
    };
    return {
      ...preview,
      proposal,
      expected_snapshot: expectedSnapshot,
      actual_snapshot: actualSnapshot,
      serialized: canonicalYaml(proposal),
    };
  }
  const proposal = clone(current) as { [key: string]: JsonValue };
  const fields = new Set([...approved, ...Object.keys(actions)]);
  for (const field of [...fields].sort()) {
    const action = actions[field];
    const isApproved = approved.has(field);
    if (!isApproved && action) {
      issues.push(
        issue('amendment_action_without_approval', field, `Action for '${field}' is not approved.`),
      );
      continue;
    }
    if (isApproved && !action) {
      issues.push(
        issue(
          'amendment_action_missing',
          field,
          `Approved field '${field}' has no explicit action.`,
        ),
      );
      continue;
    }
    if (
      /^(?:qualified_values|conditional_engineering|current_source_bindings)(?:$|[.[])/.test(
        field,
      ) ||
      unsafeFieldPath(field) ||
      !isSupportedCanonicalField(field)
    ) {
      issues.push(
        issue(
          'amendment_unsafe_field_path',
          field,
          `Amendment field '${field}' is not a safe schema-backed canonical field.`,
        ),
      );
      continue;
    }
    if (IDENTITY_FIELDS.has(field) || field.startsWith('id.') || field.includes('.id')) {
      issues.push(
        issue(
          field === 'verification_status'
            ? 'amendment_verification_status_prohibited'
            : 'amendment_identity_field_prohibited',
          field,
          `Routine amendments cannot change '${field}'.`,
        ),
      );
      continue;
    }
    if (action === 'remove') {
      issues.push(
        issue(
          'amendment_unsupported_operation',
          field,
          'Remove is not supported in this amendment workflow.',
        ),
      );
      continue;
    }
    if (action !== 'add' && action !== 'replace') {
      issues.push(
        issue(
          'amendment_unsupported_operation',
          field,
          `Unsupported amendment action '${String(action)}'.`,
        ),
      );
      continue;
    }
    const exists = hasPath(current, field);
    if ((action === 'add' && exists) || (action === 'replace' && !exists)) {
      issues.push(
        issue(
          'amendment_operation_state_mismatch',
          field,
          `Action '${action}' does not match the current field state.`,
        ),
      );
      continue;
    }
    if (!hasPath(data, field)) {
      issues.push(
        issue(
          'amendment_candidate_validation_failed',
          field,
          `Candidate value for '${field}' is missing.`,
        ),
      );
      continue;
    }
    const factIds = candidateEvidence(candidate, review, field);
    if (factIds.length === 0) {
      issues.push(
        issue(
          'amendment_missing_field_evidence',
          field,
          `Reviewed evidence is required for '${field}'.`,
        ),
      );
      continue;
    }
    const normalizedById = new Map(
      (candidate?.normalized_facts ?? []).map((normalized) => [normalized.fact.id, normalized]),
    );
    if (
      factIds.some((id) => {
        const normalized = normalizedById.get(id);
        return (
          normalized === undefined ||
          normalized.target_kind !== 'canonical' ||
          normalized.canonical_field !== field
        );
      })
    ) {
      issues.push(
        issue(
          'amendment_evidence_field_mismatch',
          field,
          `Reviewed evidence must target canonical field '${field}'.`,
        ),
      );
      continue;
    }
    if (factIds.some((id) => !evidenceFacts.has(id))) {
      issues.push(
        issue(
          'amendment_missing_field_evidence',
          field,
          `Evidence for '${field}' references an unknown fact.`,
        ),
      );
      continue;
    }
    if (
      factIds.some(
        (id) =>
          evidenceFacts.get(id)?.fact_state === 'unresolved' ||
          evidenceFacts.get(id)?.fact_state === 'conflicting',
      )
    ) {
      issues.push(
        issue(
          'amendment_unresolved_evidence',
          field,
          `Unresolved or conflicting evidence cannot amend '${field}'.`,
        ),
      );
      continue;
    }
    const newValue = getPath(data, field);
    if (newValue === undefined) continue;
    setPath(proposal, field, newValue);
    changes.push({
      field,
      operation: action,
      ...(action === 'replace' ? { previous_value: getPath(current, field) } : {}),
      new_value: newValue,
      review_id: review.id,
      fact_ids: [...factIds].sort(),
    });
  }

  const topologyOperations = review.topology_operations ?? [];
  const proposedTopologyIds = new Map<CanonicalTopologyKind, Set<string>>();
  for (const operation of topologyOperations) {
    const collection = topologyCollection[operation.kind];
    const operationPath = `topology_operations.${operation.kind}:${operation.id}`;
    if (
      !collection ||
      !/^[a-z0-9][a-z0-9._-]+$/i.test(operation.id) ||
      /^\d+$/.test(operation.id) ||
      operation.id.includes('[') ||
      operation.id.includes(']')
    ) {
      issues.push(
        issue(
          'amendment_topology_invalid_id',
          operationPath,
          'Topology operation IDs must be stable component-local identifiers, not array indexes.',
        ),
      );
      continue;
    }
    if (
      !operation.value ||
      Array.isArray(operation.value) ||
      typeof operation.value !== 'object' ||
      operation.value.id !== operation.id
    ) {
      issues.push(
        issue(
          'amendment_topology_value_mismatch',
          operationPath,
          'The topology operation ID must match the object id.',
        ),
      );
      continue;
    }
    const existing =
      operation.kind === 'switching_configuration' ||
      operation.kind === 'protection_instance' ||
      operation.kind === 'measurement_instance'
        ? (() => {
            const container =
              operation.kind === 'switching_configuration'
                ? proposal.switching
                : operation.kind === 'protection_instance'
                  ? proposal.protection
                  : proposal.measurement;
            if (!container || typeof container !== 'object' || Array.isArray(container)) return [];
            const nestedKey =
              operation.kind === 'switching_configuration' ? 'configurations' : 'instances';
            return Array.isArray(container[nestedKey]) ? container[nestedKey] : [];
          })()
        : Array.isArray(proposal[collection])
          ? proposal[collection]
          : [];
    const existingIds = new Set(
      existing.flatMap((item) =>
        item && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string'
          ? [item.id]
          : [],
      ),
    );
    const seen = proposedTopologyIds.get(operation.kind) ?? new Set<string>();
    if (existingIds.has(operation.id) || seen.has(operation.id)) {
      issues.push(
        issue(
          'amendment_topology_duplicate_id',
          operationPath,
          `Topology object '${operation.id}' already exists or is added more than once.`,
        ),
      );
      continue;
    }
    seen.add(operation.id);
    proposedTopologyIds.set(operation.kind, seen);

    const evidenceKey = topologyTargetKey(operation.kind, operation.id);
    const evidenceRepresentations = [
      operation.evidence,
      review.topology_evidence?.[evidenceKey],
      candidate?.topology_evidence?.[evidenceKey],
    ].filter((value): value is readonly string[] => value !== undefined);
    const normalizedEvidence = evidenceRepresentations.map((value) => [...new Set(value)].sort());
    if (
      normalizedEvidence.length > 1 &&
      normalizedEvidence.some(
        (value) => JSON.stringify(value) !== JSON.stringify(normalizedEvidence[0]),
      )
    ) {
      issues.push(
        issue(
          'amendment_topology_evidence_conflict',
          operationPath,
          `Evidence representations for '${evidenceKey}' must agree exactly.`,
        ),
      );
      continue;
    }
    const factIds = normalizedEvidence[0] ?? [];
    if (factIds.length === 0) {
      issues.push(
        issue(
          'amendment_topology_missing_evidence',
          operationPath,
          `Reviewed topology evidence is required for '${evidenceKey}'.`,
        ),
      );
      continue;
    }
    const invalidEvidence = factIds.some((factId) => {
      const fact = evidenceFacts.get(factId);
      return (
        !fact ||
        !candidate?.fact_ids?.includes(factId) ||
        fact.fact_state === 'unresolved' ||
        fact.fact_state === 'conflicting' ||
        fact.topology_target?.kind !== operation.kind ||
        fact.topology_target.id !== operation.id ||
        fact.topology_target.field !== undefined
      );
    });
    if (invalidEvidence) {
      issues.push(
        issue(
          'amendment_topology_evidence_mismatch',
          operationPath,
          `Evidence must target the reviewed ${evidenceKey} object exactly.`,
        ),
      );
      continue;
    }
    const nextCollection = [...existing, operation.value];
    if (
      operation.kind === 'switching_configuration' ||
      operation.kind === 'protection_instance' ||
      operation.kind === 'measurement_instance'
    ) {
      const rootKey =
        operation.kind === 'switching_configuration'
          ? 'switching'
          : operation.kind === 'protection_instance'
            ? 'protection'
            : 'measurement';
      const nestedKey =
        operation.kind === 'switching_configuration' ? 'configurations' : 'instances';
      const currentContainer =
        proposal[rootKey] &&
        typeof proposal[rootKey] === 'object' &&
        !Array.isArray(proposal[rootKey])
          ? proposal[rootKey]
          : {};
      proposal[rootKey] = { ...currentContainer, [nestedKey]: nextCollection };
    } else {
      proposal[collection] = nextCollection;
    }
    topologyChanges.push({
      operation: 'add',
      kind: operation.kind,
      id: operation.id,
      value: operation.value,
      fact_ids: [...factIds].sort(),
      review_id: review.id,
    });
  }

  const constraintChanges: CanonicalConstraintChange[] = [];
  const constraintOperations = review.constraint_operations ?? [];
  const ports = Array.isArray(proposal.ports) ? proposal.ports : [];
  const portById = new Map<string, { [key: string]: JsonValue }>(
    ports.flatMap((port) =>
      port && typeof port === 'object' && !Array.isArray(port) && typeof port.id === 'string'
        ? [[port.id, port as { [key: string]: JsonValue }]]
        : [],
    ),
  );
  const proposedConstraintIds = new Set<string>();
  for (const operation of constraintOperations) {
    const operationPath = `constraint_operations.${operation.port_id}:${operation.id}`;
    const port = portById.get(operation.port_id);
    if (!port) {
      issues.push(
        issue(
          'amendment_constraint_invalid_reference',
          operationPath,
          `Constraint operation references unknown port '${operation.port_id}'.`,
        ),
      );
      continue;
    }
    if (
      !/^[a-z0-9][a-z0-9._-]+$/i.test(operation.id) ||
      operation.id.includes('[') ||
      operation.id.includes(']')
    ) {
      issues.push(
        issue(
          'amendment_constraint_duplicate_id',
          operationPath,
          'Constraint IDs must be stable component-local identifiers.',
        ),
      );
      continue;
    }
    const constraints = Array.isArray(port.constraints) ? port.constraints : [];
    const existingIndex = constraints.findIndex(
      (constraint) =>
        constraint &&
        typeof constraint === 'object' &&
        !Array.isArray(constraint) &&
        constraint.id === operation.id,
    );
    if (
      (operation.operation === 'add' && existingIndex >= 0) ||
      (operation.operation === 'enrich' && existingIndex < 0) ||
      proposedConstraintIds.has(`${operation.port_id}:${operation.id}`)
    ) {
      issues.push(
        issue(
          operation.operation === 'add'
            ? 'amendment_constraint_already_exists'
            : 'amendment_constraint_missing',
          operationPath,
          `Constraint operation '${operation.operation}' does not match the current constraint state.`,
        ),
      );
      continue;
    }
    const evidenceRepresentations = [
      operation.evidence,
      review.constraint_evidence?.[`constraint:${operation.port_id}:${operation.id}`],
    ].filter((value): value is readonly string[] => value !== undefined);
    const normalizedEvidence = evidenceRepresentations.map((value) => [...new Set(value)].sort());
    if (
      normalizedEvidence.length > 1 &&
      normalizedEvidence.some(
        (value) => JSON.stringify(value) !== JSON.stringify(normalizedEvidence[0]),
      )
    ) {
      issues.push(
        issue(
          'amendment_constraint_evidence_mismatch',
          operationPath,
          'Constraint evidence representations must agree exactly.',
        ),
      );
      continue;
    }
    const factIds = normalizedEvidence[0] ?? [];
    if (
      factIds.length === 0 ||
      factIds.some(
        (factId) =>
          !candidate?.fact_ids?.includes(factId) ||
          !evidenceFacts.has(factId) ||
          evidenceFacts.get(factId)?.fact_state === 'unresolved' ||
          evidenceFacts.get(factId)?.fact_state === 'conflicting',
      )
    ) {
      issues.push(
        issue(
          'amendment_constraint_missing_evidence',
          operationPath,
          'Reviewed, resolved evidence is required for each constraint operation.',
        ),
      );
      continue;
    }
    const nextConstraint =
      operation.operation === 'add'
        ? operation.value
        : {
            ...(constraints[existingIndex] as { [key: string]: JsonValue }),
            ...operation.value,
          };
    if (nextConstraint.id !== operation.id) {
      issues.push(
        issue(
          'amendment_constraint_evidence_mismatch',
          operationPath,
          'Constraint operation ID must match the constraint value ID.',
        ),
      );
      continue;
    }
    const nextConstraints = [...constraints];
    if (operation.operation === 'add') nextConstraints.push(nextConstraint);
    else nextConstraints[existingIndex] = nextConstraint;
    port.constraints = nextConstraints;
    proposedConstraintIds.add(`${operation.port_id}:${operation.id}`);
    constraintChanges.push({
      operation: operation.operation,
      port_id: operation.port_id,
      id: operation.id,
      value: clone(operation.value),
      fact_ids: [...factIds].sort(),
      review_id: review.id,
    });
  }

  const qualifiedOperations = review.qualified_value_operations ?? [];
  const operationIds = new Set<string>();
  const currentQualified = Array.isArray(current.qualified_values)
    ? current.qualified_values.filter(isCanonicalQualifiedValue)
    : [];
  const nextQualified = [...currentQualified];
  if (!qualifiedValueCollectionValid(current.qualified_values))
    issues.push(
      issue(
        'amendment_qualified_value_invalid',
        'qualified_values',
        'Current qualified assertions are invalid.',
      ),
    );
  for (const operation of qualifiedOperations) {
    const path = `qualified_value_operations.${operation.id}`;
    if (
      !['add', 'replace'].includes(operation.operation) ||
      !isCanonicalQualifiedValue(operation.value) ||
      operation.id !== operation.value.id ||
      operationIds.has(operation.id)
    ) {
      issues.push(
        issue(
          'amendment_qualified_value_invalid',
          path,
          'Operation requires a distinct ID and complete target/value/qualifiers assertion.',
        ),
      );
      continue;
    }
    operationIds.add(operation.id);
    const existing = currentQualified.find((entry) => entry.id === operation.id);
    if (
      (operation.operation === 'add' && existing) ||
      (operation.operation === 'replace' &&
        (!existing || existing.target !== operation.value.target))
    ) {
      issues.push(
        issue(
          'amendment_qualified_value_invalid',
          path,
          'Add requires an absent ID; replace requires the same existing ID and target.',
        ),
      );
      continue;
    }
    const qualifiedCandidateEvidence = candidate?.qualified_value_evidence?.[operation.id];
    const factIds = [...new Set(qualifiedCandidateEvidence ?? [])].sort();
    const representations = [
      operation.evidence,
      review.qualified_value_evidence?.[operation.id],
      candidate?.qualified_value_evidence?.[operation.id],
    ]
      .filter((ids): ids is readonly string[] => ids !== undefined)
      .map((ids) => [...new Set(ids)].sort());
    if (
      !factIds.length ||
      representations.some((ids) => deterministicSerialize(ids) !== deterministicSerialize(factIds))
    ) {
      issues.push(
        issue(
          'amendment_qualified_value_evidence_mismatch',
          path,
          'ID-bound evidence must be present and all representations must agree.',
        ),
      );
      continue;
    }
    const candidateEntries = Array.isArray(data.qualified_values) ? data.qualified_values : [];
    const assertion = candidateEntries.find(
      (entry) =>
        entry && typeof entry === 'object' && !Array.isArray(entry) && entry.id === operation.id,
    );
    const sameMeaning = (left: CanonicalQualifiedValue, right: CanonicalQualifiedValue) =>
      deterministicSerialize({
        target: left.target,
        value: left.value,
        qualifiers: left.qualifiers,
      }) ===
      deterministicSerialize({
        target: right.target,
        value: right.value,
        qualifiers: right.qualifiers,
      });
    if (
      !candidate ||
      !isCanonicalQualifiedValue(assertion) ||
      deterministicSerialize(assertion) !== deterministicSerialize(operation.value) ||
      factIds.some((id) => {
        const fact = evidenceFacts.get(id);
        return (
          !fact ||
          !candidate.fact_ids?.includes(id) ||
          !candidate.source_ids?.includes(fact.source_id) ||
          !isCanonicalQualifiedValue(fact.qualified_value) ||
          fact.field !== operation.value.target ||
          !sourceSupportsQualifiedValue(fact, operation.value) ||
          !sameMeaning(fact.qualified_value, operation.value) ||
          ['unresolved', 'conflicting'].includes(fact.fact_state) ||
          Object.entries(actions).some(([field]) =>
            candidateEvidence(candidate, review, field).includes(id),
          )
        );
      })
    ) {
      issues.push(
        issue(
          'amendment_qualified_value_evidence_mismatch',
          path,
          'Each selected fact must support the complete reviewed assertion within candidate evidence.',
        ),
      );
      continue;
    }
    if (existing)
      nextQualified[nextQualified.findIndex((entry) => entry.id === operation.id)] = clone(
        operation.value,
      ) as CanonicalQualifiedValue;
    else nextQualified.push(clone(operation.value) as CanonicalQualifiedValue);
    qualifiedChanges.push({
      operation: operation.operation,
      id: operation.id,
      ...(existing ? { previous_value: clone(existing) as CanonicalQualifiedValue } : {}),
      value: clone(operation.value) as CanonicalQualifiedValue,
      fact_ids: factIds,
      review_id: review.id,
    });
  }
  if (qualifiedChanges.length) proposal.qualified_values = nextQualified;
  if (!qualifiedValueCollectionValid(proposal.qualified_values))
    issues.push(
      issue(
        'amendment_qualified_value_invalid',
        'qualified_values',
        'Proposed qualified assertions are invalid.',
      ),
    );
  issues.push(...validateProposedTopology(proposal));

  changes.sort((left, right) => left.field.localeCompare(right.field));
  if (
    (changes.length > 0 ||
      topologyChanges.length > 0 ||
      constraintChanges.length > 0 ||
      qualifiedChanges.length > 0) &&
    candidate
  ) {
    const history = Array.isArray(current.amendment_history) ? current.amendment_history : [];
    proposal.amendment_history = [
      ...history,
      amendmentHistoryEntry(
        review,
        expectedSnapshot ?? '',
        changes,
        candidate,
        topologyChanges,
        constraintChanges,
        qualifiedChanges,
      ),
    ];
  }
  issues.push(...schemaIssues(proposal));
  if (proposal.physical_connection_model !== undefined) {
    const checked = validateComponentLibraryRecord(proposal);
    if (!checked.ok)
      issues.push(
        ...checked.errors.map((message) =>
          issue('amendment_invalid_component', 'physical_connection_model', message),
        ),
      );
  }

  // Routine amendments cannot grant authority to new assertions. Retain old
  // events for audit, but require a distinct explicit verification of this
  // new content, including for legacy verified records without workflow events.
  if (
    canonicalEngineeringDigest(proposal) !== canonicalEngineeringDigest(current) &&
    current.verification_status === 'verified'
  )
    proposal.verification_status = 'unverified';

  if (issues.length > 0) {
    const blocking = issues.some((item) => item.code !== 'amendment_invalid_component');
    return {
      status: blocking ? 'blocked' : 'invalid',
      issues,
      proposal,
      current,
      expected_snapshot: expectedSnapshot,
      actual_snapshot: actualSnapshot,
      changes,
      topology_changes: topologyChanges,
      constraint_changes: constraintChanges,
      qualified_value_changes: qualifiedChanges,
      schema_valid: false,
    };
  }
  return {
    status: 'proposed',
    issues: [],
    proposal,
    current,
    expected_snapshot: expectedSnapshot,
    actual_snapshot: actualSnapshot,
    serialized: canonicalYaml(proposal),
    changes,
    topology_changes: topologyChanges,
    constraint_changes: constraintChanges,
    qualified_value_changes: qualifiedChanges,
    schema_valid: true,
  };
};

/** Read-only draft using the same checks as a guarded correction. Historical
 * reviewer attribution is appended only after a genuine approved decision. */
export function previewCanonicalEngineeringCorrection(
  current: JsonObject,
  raw: string | undefined,
  correction: VersionedEngineeringCorrection,
): CanonicalAmendmentResult {
  if (correction.version === 'canonical-display-label-correction.v1')
    return {
      status: 'blocked',
      schema_valid: false,
      issues: [
        issue(
          'amendment_unsupported_operation',
          'display_label',
          'Display-label preview requires retained source replay.',
        ),
      ],
    };
  return previewBoundEngineeringCorrection(current, raw, correction);
}

function previewBoundEngineeringCorrection(
  current: JsonObject,
  raw: string | undefined,
  correction: VersionedEngineeringCorrection,
): CanonicalAmendmentResult {
  try {
    const next = applyEngineeringCorrection(current, raw, correction);
    const proposal = {
      ...next,
      ...(current.verification_status === 'verified' &&
      canonicalEngineeringDigest(next) !== canonicalEngineeringDigest(current)
        ? { verification_status: 'unverified' }
        : {}),
    };
    const checked = validateComponentLibraryRecord(proposal);
    const issues = schemaIssues(proposal);
    if (!checked.ok)
      issues.push(
        ...checked.errors.map((message) =>
          issue('amendment_invalid_component', 'engineering_correction', message),
        ),
      );
    if (issues.length) return { status: 'invalid', schema_valid: false, issues };
    return {
      status: 'proposed',
      schema_valid: true,
      issues,
      current,
      proposal,
      actual_snapshot: canonicalSerializedSnapshot(current),
      engineering_correction: correction,
      serialized: canonicalYaml(proposal),
    };
  } catch (error) {
    return {
      status: 'blocked',
      schema_valid: false,
      issues: [issue('canonical_snapshot_mismatch', 'engineering_correction', String(error))],
    };
  }
}

async function replayDisplayLabel(
  current: JsonObject,
  correction: VersionedEngineeringCorrection,
  bytes: Uint8Array | undefined,
): Promise<void> {
  const label = correction.display_label;
  const refs = Array.isArray(current.source_refs) ? current.source_refs : [];
  const ref = refs.find(
    (r): r is JsonObject =>
      !!r && typeof r === 'object' && !Array.isArray(r) && r.id === label?.source_ref_id,
  );
  const uri = ref?.uri ?? ref?.url;
  if (
    !label ||
    !bytes ||
    typeof uri !== 'string' ||
    new URL(uri).protocol !== 'https:' ||
    typeof ref?.retrieved_at !== 'string' ||
    !Number.isFinite(Date.parse(ref.retrieved_at)) ||
    'sha256:' + createHash('sha256').update(bytes).digest('hex') !== label.source_digest
  )
    throw new TypeError(
      'The exact retained display-label source bytes or capture identity are missing.',
    );
  const reference = 'snapshot://sha256/' + label.source_digest.slice(7);
  const document = await extractDocumentFromRetainedCapture(
    {
      schema_version: PRODUCTION_SCHEMA_VERSION,
      artifact_kind: 'source_capture',
      id: label.source_ref_id,
      requested_uri: uri,
      final_uri: uri,
      retrieved_at: ref.retrieved_at,
      media_type:
        Buffer.from(bytes.subarray(0, 5)).toString() === '%PDF-' ? 'application/pdf' : 'text/html',
      disposition: 'authoritative',
      retention_status: 'retained',
      content_digest: label.source_digest,
      snapshot: {
        reference,
        digest: label.source_digest,
        kind: 'source_capture',
        reference_schema_version: '1.0',
        digest_algorithm: 'sha256',
      },
    },
    {
      async readSnapshot(address) {
        if (address !== reference) throw new TypeError('Display-label snapshot address changed.');
        return Uint8Array.from(bytes);
      },
      async writeSnapshot() {
        throw new TypeError('Display-label replay is read-only.');
      },
    },
  );
  const blocks = document.blocks.filter((b) =>
    ['text_block', 'heading', 'document_title', 'paragraph'].includes(b.kind),
  );
  const title = label.title_blocks;
  const start = blocks.findIndex((b) => b.id === title[0]?.id);
  const group = blocks.slice(start, start + title.length + 1);
  const idBlock = group.at(-1);
  const titleText = group
    .slice(0, -1)
    .map((b) => b.text.trim())
    .join(' ')
    .replace(/\b([A-Za-z])\s+(-[A-Za-z])/g, '$1$2')
    .replace(/\s+/g, ' ');
  // A title and exact standalone part number must occupy one adjacent source
  // group. This excludes a family table assembled from unrelated model rows.
  if (
    document.status !== 'extracted' ||
    start < 0 ||
    group.length !== title.length + 1 ||
    !idBlock ||
    idBlock.id !== label.part_number_block.id ||
    artifactDigest(idBlock) !== label.part_number_block.digest ||
    idBlock.text.trim().replace(/^(?:PN|part number|model)\s*:?\s*/i, '') !== label.part_number ||
    titleText !== label.replacement ||
    !title.every(
      (b, i) =>
        group[i]?.id === b.id &&
        artifactDigest(group[i]) === b.digest &&
        (idBlock.locator.page === undefined || group[i]?.locator.page === idBlock.locator.page),
    )
  )
    throw new TypeError('Retained title and exact part-number adjacency did not replay.');
}

export async function previewCanonicalDisplayLabelCorrection(
  current: JsonObject,
  raw: string | undefined,
  correction: VersionedEngineeringCorrection,
  bytes: Uint8Array,
): Promise<CanonicalAmendmentResult> {
  try {
    if (correction.version !== 'canonical-display-label-correction.v1')
      throw new TypeError('Expected a display-label correction.');
    const proposed = previewBoundEngineeringCorrection(current, raw, correction);
    if (proposed.status !== 'proposed') return proposed;
    await replayDisplayLabel(current, correction, bytes);
    return proposed;
  } catch (error) {
    return {
      status: 'blocked',
      schema_valid: false,
      issues: [issue('amendment_unsupported_operation', 'display_label', String(error))],
    };
  }
}

export const proposedAmendedCanonicalComponent = (
  request: CanonicalAmendmentRequest,
): CanonicalAmendmentResult => proposeCanonicalAmendment(request);

const writeCanonicalAmendmentUnlocked = async (
  request: CanonicalAmendmentRequest,
): Promise<CanonicalAmendmentResult> => {
  const proposalResult = proposeCanonicalAmendment(request);
  if (proposalResult.status !== 'proposed') return proposalResult;
  const correction = request.review.engineering_correction;
  if (correction?.version === 'canonical-display-label-correction.v1') {
    const verified = await previewCanonicalDisplayLabelCorrection(
      request.current,
      request.current_raw,
      correction,
      request.display_label_source_bytes ?? new Uint8Array(),
    );
    if (verified.status !== 'proposed') return verified;
  }
  const destinationRoot = request.destinationRoot ?? process.cwd();
  const componentId = String(
    request.review.component_id ?? request.review.canonical_id ?? proposalResult.proposal?.id ?? '',
  );
  const targetFilename = request.filename ?? `${componentId}.yaml`;
  if (targetFilename !== `${componentId}.yaml`) {
    return {
      ...proposalResult,
      status: 'blocked',
      issues: [
        issue(
          'write_path_invalid',
          'filename',
          `Amendment filename must be '${componentId}.yaml'.`,
        ),
      ],
    };
  }
  const safePath = safeCanonicalPath(destinationRoot, targetFilename);
  if (safePath.issue || !safePath.path) {
    return { ...proposalResult, status: 'blocked', issues: safePath.issue ? [safePath.issue] : [] };
  }
  const targetPath = safePath.path;
  const filesystem = request.filesystem ?? {
    access,
    readFile: async (path: string, encoding: 'utf8') => readFile(path, encoding),
    mkdir,
    writeFile,
    rename,
    rm,
  };
  if (!request.write) {
    return {
      ...proposalResult,
      status: 'dry_run',
      path: targetPath,
      serialized: proposalResult.serialized,
      issues: [
        issue(
          'amendment_write_not_authorized',
          'write',
          'Explicit write authorization is required.',
        ),
      ],
    };
  }

  let diskCurrent: JsonObject;
  let diskRaw: string;
  try {
    await filesystem.access(targetPath);
    diskRaw = await filesystem.readFile(targetPath, 'utf8');
    const parsed = parseYaml(diskRaw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('Canonical target is not an object.');
    diskCurrent = parsed as JsonObject;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      ...proposalResult,
      status: 'blocked',
      issues: [
        issue(
          'amendment_target_missing',
          'path',
          code === 'ENOENT' ? 'Canonical amendment target does not exist.' : String(error),
        ),
      ],
    };
  }
  if (diskCurrent.id !== componentId) {
    return {
      ...proposalResult,
      status: 'blocked',
      issues: [
        issue(
          'amendment_component_not_found',
          'path',
          'On-disk component ID does not match the review.',
        ),
      ],
    };
  }
  const diskSnapshot = canonicalSerializedSnapshot(diskCurrent);
  const expected = request.review.expected_snapshot ?? request.review.expected_current_snapshot;
  if (diskSnapshot !== expected || canonicalSerializedSnapshot(request.current) !== diskSnapshot) {
    return {
      ...proposalResult,
      status: 'blocked',
      actual_snapshot: diskSnapshot,
      issues: [
        issue(
          'canonical_snapshot_mismatch',
          'expected_snapshot',
          'The on-disk canonical snapshot is stale relative to the reviewed and supplied records.',
        ),
      ],
    };
  }
  const diskProposal = proposeCanonicalAmendment({
    ...request,
    current: diskCurrent,
    current_raw: diskRaw,
  });
  if (diskProposal.status !== 'proposed' || !diskProposal.proposal) return diskProposal;
  const schemaErrors = schemaIssues(diskProposal.proposal);
  if (schemaErrors.length > 0) return { ...diskProposal, status: 'invalid', issues: schemaErrors };
  const serialized = canonicalYaml(diskProposal.proposal);
  const tempPath = join(dirname(targetPath), `.${targetFilename}.${process.pid}.${Date.now()}.tmp`);
  const backupPath = `${targetPath}.${process.pid}.${Date.now()}.bak`;
  let backupCreated = false;
  let replacementCompleted = false;
  const removeTempSafely = async (): Promise<void> => {
    try {
      await filesystem.rm(tempPath, { force: true });
    } catch {
      // A failed temporary cleanup must not obscure the canonical recovery state.
    }
  };
  try {
    await filesystem.mkdir(dirname(targetPath), { recursive: true });
    await filesystem.writeFile(tempPath, serialized, { encoding: 'utf8', flag: 'wx' });
    await filesystem.rename(targetPath, backupPath);
    backupCreated = true;
    try {
      await filesystem.rename(tempPath, targetPath);
      replacementCompleted = true;
      await filesystem.access(targetPath);
      if (
        request.review.engineering_correction &&
        correctionFileDigest(await filesystem.readFile(targetPath, 'utf8')) !==
          correctionFileDigest(serialized)
      )
        throw new Error('Independent saved correction readback differs. Backup retained.');
      await filesystem.rm(backupPath, { force: true });
    } catch (error) {
      if (backupCreated && !replacementCompleted) {
        try {
          await filesystem.rename(backupPath, targetPath);
          backupCreated = false;
          await removeTempSafely();
          return {
            ...diskProposal,
            status: 'blocked',
            issues: [
              issue(
                'write_failed',
                'path',
                `Canonical replacement failed; rollback restored the original target: ${error instanceof Error ? error.message : String(error)}`,
              ),
            ],
          };
        } catch (rollbackError) {
          await removeTempSafely();
          return {
            ...diskProposal,
            status: 'blocked',
            issues: [
              issue(
                'write_failed',
                'path',
                `Canonical replacement failed and rollback also failed. Backup preserved at '${backupPath}' for recovery. Replacement error: ${error instanceof Error ? error.message : String(error)}. Rollback error: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`,
              ),
            ],
          };
        }
      }
      throw error;
    }
  } catch (error) {
    await removeTempSafely();
    return {
      ...diskProposal,
      status: 'blocked',
      issues: [
        issue(
          'write_failed',
          'path',
          `Unable to atomically replace canonical component: ${error instanceof Error ? error.message : String(error)}`,
        ),
      ],
    };
  }
  return { ...diskProposal, status: 'written', path: targetPath, serialized, issues: [] };
};

export const writeCanonicalAmendment = async (
  request: CanonicalAmendmentRequest,
): Promise<CanonicalAmendmentResult> => {
  // Injected filesystems are isolated adapter/test ownership; production default
  // writes share the verification lock. Dry runs perform no authority transition.
  if (!request.write || request.filesystem) return writeCanonicalAmendmentUnlocked(request);
  const proposal = proposeCanonicalAmendment(request);
  if (proposal.status !== 'proposed') return proposal;
  const id = String(proposal.proposal?.id ?? '');
  const safe = safeCanonicalPath(
    request.destinationRoot ?? process.cwd(),
    request.filename ?? `${id}.yaml`,
  );
  if (!safe.path || safe.issue) return writeCanonicalAmendmentUnlocked(request);
  return withCanonicalRecordLock(safe.path, () => writeCanonicalAmendmentUnlocked(request));
};

export const applyCanonicalAmendment = writeCanonicalAmendment;
