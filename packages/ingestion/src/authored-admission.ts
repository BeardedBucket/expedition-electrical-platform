import { projectionForPreparation, supportsPreparation } from './preparation-revision.js';
import {
  prepareFunctionalProduct,
  isPowerTerminal,
  publishedTerminalAssignments,
  qualifyEngineeringProperty,
  validateComponentLibraryRecord,
  type ComponentLibraryRecord,
  type FunctionalProductPreparation,
} from '@expedition/engineering-core';
import {
  restrictedSourceFact,
  type SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import { projectAuthoredComponent } from './authored-component-projection.js';
import { compareProductionCandidateToCanonical } from './canonical-candidate-comparison.js';
import { canonicalFieldMappings } from './field-mapping.js';
import type { NormalizedProductFact } from './normalization-types.js';
import {
  authoredReviewProgress,
  authoredReviewSnapshot,
  validateAuthoredReviewHistory,
} from './authored-fact-review.js';
import type { AuthoredFactReviewEvent } from './authored-fact-review.js';
import { validateAuthoredImports, type AuthoredDraftImport } from './source-grounded-authoring.js';
import type {
  JsonObject,
  JsonValue,
  ProductCandidate,
  ProductFact,
  ProductSource,
} from './contracts.js';
import {
  artifactDigest,
  artifactReference,
  reviewPackageSnapshot,
  validateProductionApprovalForPromotion,
  approvalMatchesReviewPackage,
  type ProductionApproval,
  type ReviewPackage,
} from './production-contracts.js';
import type { ReviewReadyProductionIngest } from './production-ingest-finalize.js';
import {
  canonicalIdForIdentity,
  previewCandidatePromotion,
  promoteCandidate,
  promotionCandidateSnapshot,
  type PromotionCatalogContext,
} from './promotion.js';

const batteryPublicationFields = [
  'battery.charging_voltage_range_v',
  'battery.float_voltage_range_v',
  'battery.charge_current.recommended_a',
  'battery.charge_current.maximum_continuous_a',
  'battery.charge_current.protection_limit_a',
  'battery.allowed_series_count',
  'battery.allowed_parallel_count',
  'conditional_engineering',
] as const;

export interface AuthoredAdmissionRequest {
  /** Explicit proposed interpretation of accepted physical source statements.
   * No numeric ratings, power paths or role permission are admitted here. The
   * later product approval must bind the resulting complete candidate content. */
  physical_layout?: {
    rationale: string;
    model: NonNullable<ComponentLibraryRecord['physical_connection_model']>;
  };
  /** Selects existing core interpretations and the already reviewed source
   * facts they require. The core revalidates every nominated relationship. */
  functional_preparation?: {
    rationale: string;
    supporting_fact_ids: string[];
    contracts: FunctionalProductPreparation;
  };
  /** Additional published functions on this same product. Each selected ID must
   * identify a separate accepted source assertion, outside the catalog role. */
  auxiliary_function_fact_ids?: string[];
  /** Select already composed facts from the same prepared publication for
   * the battery profile's final product approval. No value is caller supplied. */
  battery_publication_fields?: (typeof batteryPublicationFields)[number][];
  expected_job_version: string;
  proposal_digest: string;
  review_snapshot: string;
  /** Historical selections supplied the complete explicit list. New reviews
   * derive it from the owned source review, with optional exact confirmation. */
  engineering_fact_ids?: string[];
  /** Reconcile every reviewed assertion with the current engineering contract.
   * Deliberately narrower approval requires a reason for each eligible omission. */
  engineering_scope?: {
    version: 'reviewed-engineering-scope.v1';
    exclusions: { fact_id: string; rationale: string }[];
    held_checks?: { check: string; rationale: string }[];
  };
  /** The runtime sets this on new approvals. An absent basis replays earlier
   * approvals with their original candidate and evidence identities. */
  fact_usage_basis?: 'selected-engineering-facts.v1';
}

export class AuthoredAdmissionError extends Error {
  constructor(
    readonly status: 400 | 409,
    message: string,
  ) {
    super(message);
  }
}

export function reconcileAuthoredEngineeringScope(
  entry: AuthoredDraftImport,
  history: readonly AuthoredFactReviewEvent[],
  exclusions: NonNullable<AuthoredAdmissionRequest['engineering_scope']>['exclusions'] = [],
) {
  const role = entry.proposal.draft.product.role_proposal;
  const excluded = new Map(exclusions.map(({ fact_id, rationale }) => [fact_id, rationale]));
  const rows = authoredReviewProgress(entry, history).map(
    ({ fact, effective_fact, review, disputes }) => {
      const qualification = qualifyEngineeringProperty(effective_fact, 'functional-v1');
      const id = fact.id;
      let reason: string | undefined;
      if (role?.source_fact_ids.includes(id)) reason = 'Role interpretation has its own review.';
      else if (disputes?.length)
        reason =
          'Shared evidence disputed by ' +
          disputes.map((x) => x.id + ' (' + x.issue + ')').join(', ');
      else if (!review) reason = 'Source assertion review is pending.';
      else if (review.kind !== 'source_assertion')
        reason = 'Relationship review has its own approval.';
      else if (!['accept', 'correct'].includes(review.decision.outcome))
        // The disposition withholds this assertion even when the reviewer added
        // no free text. Never use the presence of a note as engineering consent.
        reason = review.decision.rationale.trim()
          ? review.decision.rationale
          : review.decision.outcome === 'reject'
            ? 'Rejected for this model. Original evidence retained.'
            : 'Unable to determine. Evidence remains unresolved.';
      else if (role?.protection && !role.protection.property_fact_ids.includes(id))
        reason = 'Outside the reviewed protection property scope.';
      else if (review.decision.applicability === 'conditional' && !effective_fact.conditions.length)
        reason = 'Conditional review has no evaluable source predicate.';
      else if (!qualification.typed)
        reason = qualification.missing.join('; ') || 'No applicable typed engineering contract.';

      const exclusion = excluded.get(id);
      if (exclusion !== undefined) {
        if (reason || role?.protection)
          throw new AuthoredAdmissionError(400, 'Invalid engineering scope exclusion: ' + id);
        excluded.delete(id);
      }
      return {
        fact_id: id,
        quantity: effective_fact.quantity,
        locator: effective_fact.locator,
        fact_digest: artifactDigest(effective_fact),
        pending_review: !review,
        ...(qualification.contract ? { contract: qualification.contract.id } : {}),
        engineering_use:
          reason || exclusion !== undefined ? ('withheld' as const) : ('selected' as const),
        ...(reason || exclusion !== undefined ? { reason: reason ?? exclusion } : {}),
      };
    },
  );
  if (excluded.size)
    throw new AuthoredAdmissionError(
      400,
      'Unknown engineering scope exclusions: ' + [...excluded.keys()].join(', '),
    );
  return {
    rows,
    engineering_fact_ids: rows
      .filter((row) => row.engineering_use === 'selected')
      .map((row) => row.fact_id)
      .sort(),
  };
}

export function assertAuthoredAdmissionRequest(
  raw: unknown,
): asserts raw is AuthoredAdmissionRequest {
  const r = raw as AuthoredAdmissionRequest;
  if (
    !r ||
    typeof r !== 'object' ||
    Array.isArray(r) ||
    Object.keys(r).some(
      (k) =>
        ![
          'expected_job_version',
          'proposal_digest',
          'review_snapshot',
          'engineering_fact_ids',
          'engineering_scope',
          'fact_usage_basis',
          'physical_layout',
          'functional_preparation',
          'auxiliary_function_fact_ids',
          'battery_publication_fields',
        ].includes(k),
    ) ||
    !/^[0-9a-f]{64}$/.test(r.expected_job_version) ||
    !/^sha256:[0-9a-f]{64}$/.test(r.proposal_digest) ||
    !/^sha256:[0-9a-f]{64}$/.test(r.review_snapshot) ||
    (r.engineering_fact_ids !== undefined &&
      (!Array.isArray(r.engineering_fact_ids) ||
        !r.engineering_fact_ids.length ||
        r.engineering_fact_ids.some((id) => typeof id !== 'string' || !id.trim()) ||
        new Set(r.engineering_fact_ids).size !== r.engineering_fact_ids.length)) ||
    (r.fact_usage_basis !== undefined && r.fact_usage_basis !== 'selected-engineering-facts.v1')
  )
    throw new AuthoredAdmissionError(400, 'Invalid authored admission selection');
  const scope = r.engineering_scope;
  if (
    scope !== undefined &&
    (!scope ||
      scope.version !== 'reviewed-engineering-scope.v1' ||
      Object.keys(scope).some((key) => !['version', 'exclusions', 'held_checks'].includes(key)) ||
      !Array.isArray(scope.exclusions) ||
      scope.exclusions.some(
        (row) =>
          !row ||
          typeof row.fact_id !== 'string' ||
          !row.fact_id.trim() ||
          typeof row.rationale !== 'string' ||
          !row.rationale.trim() ||
          Object.keys(row).some((key) => !['fact_id', 'rationale'].includes(key)),
      ) ||
      new Set(scope.exclusions.map((row) => row.fact_id)).size !== scope.exclusions.length ||
      (scope.held_checks !== undefined &&
        (!Array.isArray(scope.held_checks) ||
          scope.held_checks.some(
            (row) =>
              !row ||
              typeof row.check !== 'string' ||
              !row.check.trim() ||
              typeof row.rationale !== 'string' ||
              !row.rationale.trim() ||
              Object.keys(row).some((key) => !['check', 'rationale'].includes(key)),
          ) ||
          new Set(scope.held_checks.map((row) => row.check)).size !== scope.held_checks.length)))
  )
    throw new AuthoredAdmissionError(400, 'Invalid reviewed engineering scope or exclusion');
  if (
    r.physical_layout &&
    (!r.physical_layout.rationale?.trim() ||
      !r.physical_layout.model ||
      Object.keys(r.physical_layout).some((k) => !['model', 'rationale'].includes(k)) ||
      !Array.isArray(r.physical_layout.model.terminals) ||
      !Array.isArray(r.physical_layout.model.groups))
  )
    throw new AuthoredAdmissionError(400, 'Invalid proposed physical layout');
  if (
    r.auxiliary_function_fact_ids !== undefined &&
    (!Array.isArray(r.auxiliary_function_fact_ids) ||
      !r.auxiliary_function_fact_ids.length ||
      r.auxiliary_function_fact_ids.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(r.auxiliary_function_fact_ids).size !== r.auxiliary_function_fact_ids.length)
  )
    throw new AuthoredAdmissionError(400, 'Invalid auxiliary function selection');
  if (r.functional_preparation !== undefined) {
    const proposed = r.functional_preparation;
    const contracts = proposed?.contracts;
    if (
      !proposed ||
      typeof proposed.rationale !== 'string' ||
      !proposed.rationale.trim() ||
      Object.keys(proposed).some(
        (key) => !['contracts', 'rationale', 'supporting_fact_ids'].includes(key),
      ) ||
      !Array.isArray(proposed.supporting_fact_ids) ||
      !proposed.supporting_fact_ids.length ||
      proposed.supporting_fact_ids.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(proposed.supporting_fact_ids).size !== proposed.supporting_fact_ids.length ||
      contracts?.version !== 'functional-product-preparation.v2' ||
      Object.keys(contracts).some(
        (key) =>
          ![
            'version',
            'peak_duties',
            'altitude_duties',
            'thermal_curves',
            'operating_modes',
          ].includes(key),
      ) ||
      !Array.isArray(contracts.peak_duties) ||
      [contracts.altitude_duties, contracts.thermal_curves, contracts.operating_modes].some(
        (part) => part !== undefined && !Array.isArray(part),
      ) ||
      !(
        contracts.peak_duties.length ||
        contracts.altitude_duties?.length ||
        contracts.thermal_curves?.length ||
        contracts.operating_modes?.length
      )
    )
      throw new AuthoredAdmissionError(400, 'Invalid proposed functional preparation');
  }
  if (
    r.battery_publication_fields !== undefined &&
    (!Array.isArray(r.battery_publication_fields) ||
      !r.battery_publication_fields.length ||
      new Set(r.battery_publication_fields).size !== r.battery_publication_fields.length ||
      r.battery_publication_fields.some((name) => !batteryPublicationFields.includes(name)))
  )
    throw new AuthoredAdmissionError(400, 'Invalid selected battery publication fields');
}

function selectBatteryPublicationFields(
  preparation: ReviewReadyProductionIngest,
  requested: NonNullable<AuthoredAdmissionRequest['battery_publication_fields']>,
  identity: ProductCandidate['identity'],
  data: Record<string, JsonValue>,
  sources: ProductSource[],
  facts: ProductFact[],
  fieldEvidence: Record<string, string[]>,
) {
  const ordinary = preparation.bridge.candidate;
  if (
    !ordinary ||
    ordinary.identity.manufacturer !== identity.manufacturer ||
    ordinary.identity.model !== identity.model ||
    ordinary.identity.manufacturer_part_number !== identity.manufacturer_part_number
  )
    throw new AuthoredAdmissionError(
      409,
      'The selected battery publication has a different identity',
    );
  for (const field of [...requested].sort()) {
    const path = field.split('.');
    const value = path.reduce<JsonValue | undefined>(
      (root, key) =>
        root && typeof root === 'object' && !Array.isArray(root) ? root[key] : undefined,
      ordinary.component_data,
    );
    const support = ordinary.field_evidence?.[field]?.map((id) =>
      preparation.bridge.facts.find((fact) => fact.id === id && fact.field === field),
    );
    if (
      value === undefined ||
      (field === 'conditional_engineering' &&
        (!value ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          value.kind !== 'battery_bank')) ||
      !support?.length ||
      !support.every((fact): fact is ProductFact => fact !== undefined)
    )
      throw new AuthoredAdmissionError(409, 'The current publication does not support ' + field);
    let target = data;
    for (const key of path.slice(0, -1)) {
      target[key] ??= {};
      const child = target[key];
      if (!child || typeof child !== 'object' || Array.isArray(child))
        throw Error('Authored battery projection conflicts with publication field ' + field);
      target = child as Record<string, JsonValue>;
    }
    const key = path.at(-1)!;
    if (Object.hasOwn(target, key))
      throw Error('Authored battery projection already owns publication field ' + field);
    target[key] = structuredClone(value);
    for (const fact of support) {
      const source = preparation.bridge.sources.find((item) => item.id === fact.source_id);
      if (!source || source.applicability !== 'direct_identity')
        throw new AuthoredAdmissionError(409, 'Missing exact publication source for ' + field);
      const prior = sources.find(({ id }) => id === source.id);
      if (
        (prior && artifactDigest(prior) !== artifactDigest(source)) ||
        facts.some(({ id }) => id === fact.id)
      )
        throw new AuthoredAdmissionError(409, 'Conflicting source identity for ' + field);
      if (!prior) sources.push(source);
      facts.push(fact);
    }
    fieldEvidence[field] = support.map(({ id }) => id);
  }
}

export interface AuthoredAdmissionInput {
  jobId: string;
  preparation: ReviewReadyProductionIngest;
  entry: AuthoredDraftImport;
  imports: readonly AuthoredDraftImport[];
  history: readonly AuthoredFactReviewEvent[];
  request: AuthoredAdmissionRequest;
}

// Reconstructed objects carry an in-process proof only. Serialization/cloning
// drops it, so a saved approval always rebuilds from the durable job and source
// history. Ordinary candidate JSON cannot assert authored admission authority.
const replayed = new WeakMap<ProductCandidate, { digest: string; blockers: string[] }>();
export function checkAuthoredCandidateProof(
  candidate: ProductCandidate,
  sources: readonly ProductSource[],
  facts: readonly ProductFact[],
  preview: boolean,
) {
  const proof = replayed.get(candidate);
  if (!proof) return false;
  if (proof.digest !== artifactDigest({ candidate, sources, facts }))
    throw Error('Replayed authored engineering evidence changed');
  if (!preview && proof.blockers.length)
    throw Error('Authored engineering candidate remains blocked: ' + proof.blockers.join('; '));
  return true;
}

/** Called from the versioned store, whose decoder already replays source bytes,
 * proof locators, immutable reviews and all archived imports. Callers may select
 * IDs but cannot supply a projected record, field values, source or review events. */
export function buildAuthoredAdmission({
  jobId,
  preparation,
  entry,
  imports,
  history,
  request,
}: AuthoredAdmissionInput) {
  assertAuthoredAdmissionRequest(request);
  validateAuthoredImports(imports, [preparation]);
  validateAuthoredReviewHistory(jobId, imports, history);
  if (
    imports.at(-1) !== entry ||
    entry.preparation_digest !== artifactDigest(preparation) ||
    entry.proposal_digest !== request.proposal_digest ||
    entry.proposal_digest !== artifactDigest(entry.proposal) ||
    authoredReviewSnapshot(jobId, entry, history) !== request.review_snapshot
  )
    throw new AuthoredAdmissionError(409, 'Authored admission source/review snapshot is stale');

  const draft = entry.proposal.draft;
  const { ports: proposedPorts, power_paths: proposedPaths, ...sourceContent } = draft;
  const role = draft.product.role_proposal;
  if (!role?.source_fact_ids.length) throw Error('An explicit role interpretation is required');
  const progress = authoredReviewProgress(entry, history);
  const byId = new Map(progress.map((row) => [row.fact.id, row]));
  const exactAccepted = (row: (typeof progress)[number] | undefined) =>
    row?.review &&
    !row.disputes?.length &&
    ['accept', 'correct'].includes(row.review.decision.outcome);

  const pendingRoles: string[] = [];
  const roles = role.source_fact_ids.map((id) => {
    const row = byId.get(id)!;
    if (row.review && row.review.kind !== 'role_interpretation')
      throw Error('Mismatched engineering-role evidence: ' + id);
    if (!exactAccepted(row)) pendingRoles.push(id);
    return row.review?.decision.corrected_role ?? role;
  });
  if (new Set(roles.map(artifactDigest)).size !== 1)
    throw Error('Conflicting engineering role interpretations');
  const resolvedRole = roles[0]!;
  if (request.battery_publication_fields && resolvedRole.product_role !== 'battery')
    throw new AuthoredAdmissionError(
      400,
      'Battery publication fields require the reviewed battery role',
    );
  const protection = resolvedRole.protection;
  const wholeProduct = entry.version === 'authored-draft-import.v2';
  const engineeringScope =
    wholeProduct || request.engineering_scope
      ? reconcileAuthoredEngineeringScope(entry, history, request.engineering_scope?.exclusions)
      : undefined;
  const engineeringIds = request.engineering_fact_ids ?? engineeringScope?.engineering_fact_ids;
  // A reviewed logical function can own a topology without owning an
  // operational limit. Require its own accepted role evidence and the full
  // current scope reconciliation. An empty scalar selection alone cannot
  // authorize it. The functional projection below must still succeed.
  const logicalOnly =
    wholeProduct &&
    supportsPreparation(preparation.preparation_revision, 24) &&
    !protection &&
    !pendingRoles.length &&
    !!engineeringScope &&
    !request.engineering_fact_ids &&
    resolvedRole.source_fact_ids.length === 1 &&
    resolvedRole.source_fact_ids.every((id) => {
      const f = byId.get(id)?.effective_fact;
      return (
        f?.quantity === 'supported_function' &&
        !f.engineering_use &&
        !f.unresolved_conditions.length &&
        !f.scope?.restrictions.length &&
        ['single_circuit_dc_switch', 'battery', 'converter'].includes(String(f.normalized.value))
      );
    });
  if (!engineeringIds || (!engineeringIds.length && !logicalOnly))
    throw new AuthoredAdmissionError(400, 'No reviewed engineering facts for the approval scope');
  if (
    protection &&
    (request.physical_layout ||
      request.functional_preparation ||
      request.auxiliary_function_fact_ids ||
      artifactDigest([...engineeringIds].sort()) !==
        artifactDigest([...protection.property_fact_ids].sort()))
  )
    throw new AuthoredAdmissionError(
      400,
      'Protection admission must use the exact role-bound property and connection interpretation',
    );

  const engineering = engineeringIds.map((id) => {
    const row = byId.get(id);
    if (!row || !exactAccepted(row) || row.review?.kind !== 'source_assertion')
      throw new AuthoredAdmissionError(
        409,
        'Engineering field requires accepted source fact: ' + id,
      );
    const fact = row.effective_fact;
    const qualification = qualifyEngineeringProperty(fact, 'functional-v1');
    if (!qualification.typed || !qualification.contract)
      throw new AuthoredAdmissionError(
        400,
        `Unsupported engineering interpretation for ${id}: ${qualification.missing.join('; ')}`,
      );
    // The human may narrow publication applicability independently of parsed
    // source predicates. An unexplained conditional review cannot become a
    // direct engineering rating.
    if (row.review.decision.applicability === 'conditional' && !fact.conditions.length)
      throw Error('Conditional source acceptance has no evaluable predicates: ' + id);
    return fact;
  });
  if (
    engineeringScope &&
    artifactDigest([...engineeringIds].sort()) !==
      artifactDigest(engineeringScope.engineering_fact_ids)
  )
    throw new AuthoredAdmissionError(
      409,
      'Engineering selection differs from the reviewed scope. Reconcile the complete scope before approval.',
    );
  // Representations with different rating bases or modes stay independent. A
  // caller selecting two competing values for the exact same predicate must
  // resolve the source scope before either can be promoted in that selection.
  const predicate = (f: SourceGroundedFact) => {
    const terminalRole = f.quantity === 'functional_terminal_role';
    const group = terminalRole
      ? draft.ports?.filter(({ source_fact_ids }) => source_fact_ids.includes(f.id))
      : undefined;
    if (terminalRole && group?.length !== 1)
      throw Error('A functional terminal role must name one exact source group: ' + f.id);
    return artifactDigest({
      property: qualifyEngineeringProperty(f, 'functional-v1').contract!.id,
      basis: f.basis,
      mode: f.mode,
      direction: f.direction,
      domain: f.electrical_domain,
      conditions: [...f.conditions].sort((a, b) => a.key.localeCompare(b.key)),
      // Two directions can share the same electrical class. The declaration
      // is owned by its physical group, not by the product-wide rating basis.
      ...(terminalRole
        ? {
            terminal_group: group![0]!.id,
            terminal_function: String(f.normalized.value).split('.')[0],
          }
        : {}),
    });
  };
  const predicates = new Map<string, SourceGroundedFact[]>();
  const accepted = wholeProduct
    ? [
        ...reconcileAuthoredEngineeringScope(entry, history).engineering_fact_ids.map(
          (id) => byId.get(id)!.effective_fact,
        ),
        ...progress.flatMap(({ effective_fact, review }) =>
          review?.kind === 'source_assertion' &&
          review.decision.outcome === 'defer' &&
          effective_fact.quantity !== 'functional_terminal_role' &&
          qualifyEngineeringProperty(effective_fact, 'functional-v1').contract
            ? [effective_fact]
            : [],
        ),
      ]
    : engineering;
  for (const f of accepted) {
    const key = predicate(f);
    predicates.set(key, [...(predicates.get(key) ?? []), f]);
  }
  const selectedIds = new Set(engineeringIds);
  for (const rows of predicates.values()) {
    if (new Set(rows.map((fact) => artifactDigest(fact.normalized))).size <= 1) continue;
    const selected = rows.filter((fact) => selectedIds.has(fact.id));
    if (selected.length && !wholeProduct)
      throw Error('Competing selected ratings at the same operating point: ' + selected.at(-1)!.id);
    if (selected.length > 0 && selected.length < rows.length)
      throw Error('Competing source assertions must be retained together for this predicate');
  }
  const sourceFacts = [
    ...engineering,
    ...role.source_fact_ids.map((id) => byId.get(id)!.fact),
  ].sort((a, b) => a.id.localeCompare(b.id));
  if (protection) {
    // Source-only retention is independent of selected typed properties. Keep
    // the complete accepted publication history in the projected profile.
    for (const row of progress)
      if (
        row.review?.kind === 'source_assertion' &&
        exactAccepted(row) &&
        !sourceFacts.some((f) => f.id === row.fact.id)
      )
        sourceFacts.push(row.effective_fact);
  }
  // Whole-product consent covers the reviewed source snapshot as well
  // as the smaller engineering selection. Losing a plate at this boundary
  // made the same diagnostic disappear after verification. Retain accepted
  // reference-only declarations in the consent digest, never in engineeringIds.
  // Deferred, rejected and unreviewed statements remain in review history.
  if (wholeProduct && !protection && supportsPreparation(preparation.preparation_revision, 24)) {
    for (const row of progress) {
      const fact = row.effective_fact;
      if (
        row.review?.kind === 'source_assertion' &&
        exactAccepted(row) &&
        fact.engineering_use === 'source_support_only' &&
        (fact.disposition === 'evidence_ambiguity' ||
          fact.scope?.restrictions.some((x) => x.reason === 'marking_only')) &&
        !sourceFacts.some((x) => x.id === fact.id)
      )
        sourceFacts.push(fact);
    }
  }
  const available = new Set(sourceFacts.map((f) => f.id));
  const reviewedSource = (id: string, geometryOnly = false) => {
    const row = byId.get(id);
    return (
      !!row &&
      row.review?.kind === 'source_assertion' &&
      !!exactAccepted(row) &&
      !restrictedSourceFact(row.effective_fact) &&
      (geometryOnly || !row.effective_fact.unresolved_conditions.length) &&
      artifactDigest(row.fact) === artifactDigest(row.effective_fact)
    );
  };
  const auxiliaryIds = request.auxiliary_function_fact_ids ?? [];
  for (const id of auxiliaryIds) {
    const fact = byId.get(id)?.effective_fact;
    if (
      !reviewedSource(id) ||
      fact?.quantity !== 'supported_function' ||
      fact.mode !== 'all' ||
      fact.conditions.length ||
      fact.disposition !== 'retained_source_fact'
    )
      throw new AuthoredAdmissionError(
        400,
        'Auxiliary function requires exact reviewed evidence: ' + id,
      );
    sourceFacts.push(fact);
    available.add(id);
  }
  const proposedFunction = request.functional_preparation;
  for (const id of proposedFunction?.supporting_fact_ids ?? []) {
    const row = byId.get(id);
    if (
      !row ||
      !exactAccepted(row) ||
      restrictedSourceFact(row.effective_fact) ||
      row.review?.kind !== 'source_assertion' ||
      (row.review.decision.applicability === 'conditional' &&
        !row.effective_fact.conditions.length &&
        !row.effective_fact.unresolved_conditions.length)
    )
      throw new AuthoredAdmissionError(
        400,
        'Functional preparation needs a reviewed source assertion: ' + id,
      );
    if (!available.has(id)) {
      sourceFacts.push(row.effective_fact);
      available.add(id);
    }
  }
  // Use the existing author-owned physical group only if its premises survived
  // review independently. A logical interface never proves a pinout.
  // A reviewed publication can establish a physical group while installed
  // hardware, polarity or mating remain unresolved. Preserve those source
  // qualifications in sourceFacts. Numeric ratings and conversion paths still
  // require the stricter predicate; geometry never supplies their permission.
  const ports = proposedPorts?.filter((port) =>
    port.source_fact_ids.every((id) => reviewedSource(id, port.voltage_v === undefined)),
  );
  const portIds = new Set(ports?.map((port) => port.id));
  const paths = proposedPaths?.filter(
    (path) =>
      portIds.has(path.from_port) &&
      portIds.has(path.to_port) &&
      path.source_fact_ids.every((id) => reviewedSource(id)),
  );
  const groupIds = new Set(
    [...(ports ?? []), ...(paths ?? [])].flatMap((item) => item.source_fact_ids),
  );
  for (const id of groupIds) if (!available.has(id)) sourceFacts.push(byId.get(id)!.effective_fact);
  // Accepted configuration availability belongs in the catalog even when no
  // guaranteed delivered-current or installed acceptance-window assertion is
  // selected. Preserve every qualifier. The backend configuration contracts
  // can only constrain settings; they cannot supply a missing output rating.
  const configurations = draft.facts.filter(
    (f) =>
      ['current_setting_range', 'ac_input_acceptance_programming_range'].includes(f.quantity) &&
      reviewedSource(f.id, true),
  );
  for (const f of configurations) if (!sourceFacts.some((v) => v.id === f.id)) sourceFacts.push(f);
  const layout = request.physical_layout?.model;
  const layoutIds = layout
    ? [...new Set([...layout.terminals, ...layout.groups].flatMap((item) => item.source_fact_ids))]
    : [];
  for (const id of layoutIds) {
    if (!reviewedSource(id, true))
      throw new AuthoredAdmissionError(
        400,
        'Physical layout lacks an unchanged accepted current source assertion: ' + id,
      );
    if (!sourceFacts.some((f) => f.id === id)) sourceFacts.push(byId.get(id)!.effective_fact);
  }
  if (request.fact_usage_basis && !protection) {
    const engineeringUses = new Set([
      ...engineeringIds,
      ...role.source_fact_ids,
      ...auxiliaryIds,
      ...(proposedFunction?.supporting_fact_ids ?? []),
      ...configurations.map((f) => f.id),
    ]);
    // The same source assertion can witness a terminal group without making
    // its numeric rating part of the approved engineering selection. Retain
    // the fact and its original review, and record that narrower use only on
    // the candidate projection. Protection has a separate exact role-bound
    // property selection which is validated as a complete contract above.
    for (const [index, fact] of sourceFacts.entries())
      if (
        !engineeringUses.has(fact.id) &&
        qualifyEngineeringProperty(fact, 'functional-v1').contract
      )
        sourceFacts[index] = { ...fact, engineering_use: 'source_support_only' };
  }
  sourceFacts.sort((a, b) => a.id.localeCompare(b.id));
  const sourceDraft = {
    ...sourceContent,
    ...(wholeProduct ? { assertion_basis: 'reviewed-source-assertions.v1' as const } : {}),
    product: { ...draft.product, role_proposal: resolvedRole },
    facts: sourceFacts,
    // The source schema omits unknown topology. Missing reviewed groups stay
    // visible in the physical-evidence holds on the candidate.
    ...(ports?.length ? { ports } : {}),
    ...(paths?.length ? { power_paths: paths } : {}),
  };
  const currentProjection = supportsPreparation(preparation.preparation_revision, 6);
  const authored = projectAuthoredComponent(
    sourceDraft,
    projectionForPreparation(preparation.preparation_revision),
  );
  const functional = protection
    ? authored
    : prepareFunctionalProduct(authored, proposedFunction?.contracts);
  const model = functional.engineering_profile?.functional_model;
  if (!protection && !model?.functions.length)
    throw Error('No supported engineering function on the selected role');
  const functions = model?.functions ?? [];
  if (proposedFunction) {
    const { contracts } = proposedFunction;
    const present = (contract: unknown, projections: unknown[]) =>
      projections.some((item) => item && artifactDigest(contract) === artifactDigest(item));
    if (
      contracts.peak_duties.some(
        (entry) =>
          !present(
            entry,
            functions.map((f) => f.peak_duty),
          ),
      ) ||
      contracts.altitude_duties?.some(
        (entry) =>
          !present(
            entry,
            functions.map((f) => ('altitude_thermal' in f ? f.altitude_thermal : undefined)),
          ),
      ) ||
      contracts.thermal_curves?.some(
        (entry) =>
          !present(
            entry,
            functions.map((f) => ('thermal_curve' in f ? f.thermal_curve : undefined)),
          ),
      ) ||
      contracts.operating_modes?.some(
        ({ function_kind, modes }) =>
          !present(
            modes,
            functions
              .filter((f) => f.kind === function_kind)
              .map((f) => ('operating_modes' in f ? f.operating_modes : undefined)),
          ),
      )
    )
      throw new AuthoredAdmissionError(
        400,
        'The selected engineering function does not own the nominated publication contract',
      );
  }
  type PortOwner = (typeof functions)[number]['interfaces'][number];
  const interfaces = functions.flatMap<PortOwner>((f) => f.interfaces);
  const connectionPoints = (ports ?? []).flatMap((port) => {
    const bindings = interfaces.filter(
      (i) =>
        i.physical_terminal_group_id === port.id && i.physical_terminal_status === 'source_grouped',
    );
    const logical = bindings[0];
    if (!logical || bindings.some((binding) => binding.port_id !== logical.port_id)) return [];
    return publishedTerminalAssignments(sourceDraft, port).map((assignment) => ({
      id: logical.port_id + '.terminal.' + assignment.designation,
      ...(isPowerTerminal(assignment) ? { port_id: logical.port_id } : {}),
      terminal_assignment: assignment,
    }));
  });
  const torqueRatings = new Map<
    string,
    { factId: string; sourceId: string; portId: string; torque: { min: number; max: number } }
  >();
  for (const fact of engineering.filter(
    (f) => f.quantity === 'dc_terminal_tightening_torque_range',
  )) {
    const scope = fact.conditions.find((c) => c.key === 'connection_point_id' && c.unit === 'text');
    const pointId = typeof scope?.value === 'string' ? scope.value : undefined;
    const point = layout?.terminals.find((t) => t.point_id === pointId);
    const groups = layout?.groups.filter((g) => pointId && g.terminal_ids.includes(pointId));
    const portId =
      groups?.length === 1 && groups[0]!.domain === 'dc' ? groups[0]!.port_id : undefined;
    const torque = fact.normalized.value;
    if (
      !pointId ||
      !point ||
      !['positive', 'negative', 'unknown'].includes(point.conductor) ||
      !point.source_fact_ids.some((id) => id !== fact.id) ||
      !portId ||
      !functional.ports?.some((port) => port.id === portId && port.domain === 'dc') ||
      fact.conditions.length !== 1 ||
      typeof torque !== 'object' ||
      !('min' in torque) ||
      torque.min <= 0 ||
      torqueRatings.has(pointId)
    )
      throw new AuthoredAdmissionError(
        400,
        'Torque requires a unique reviewed DC terminal and its exact source scope: ' + fact.id,
      );
    torqueRatings.set(pointId, { factId: fact.id, sourceId: fact.source_id, portId, torque });
  }
  // The request owns geometry and explicit source selection. The captured
  // fact owns the rating. Bind at the exact point so one terminal's torque
  // cannot satisfy the installation checks for another terminal or port.
  const layoutPoints = layout?.terminals.map((t) => {
    const previous = connectionPoints.find((p) => p.id === t.point_id);
    const rating = torqueRatings.get(t.point_id);
    return {
      id: t.point_id,
      ...previous,
      ...(rating
        ? {
            port_id: rating.portId,
            connection_kind: 'field_conductor_terminal' as const,
            termination_rating: { torque_nm: rating.torque, source_ref_ids: [rating.sourceId] },
          }
        : {}),
    };
  });
  const projected = {
    ...functional,
    ...(connectionPoints.length ? { connection_points: connectionPoints } : {}),
    ...(layout
      ? {
          physical_connection_model: structuredClone(layout),
          connection_points: [
            ...connectionPoints.map((p) => layoutPoints?.find(({ id }) => id === p.id) ?? p),
            ...(layoutPoints ?? []).filter((t) => !connectionPoints.some((p) => p.id === t.id)),
          ],
        }
      : {}),
    ports: protection
      ? functional.ports
      : functional.ports?.map((port) =>
          interfaces.some(
            (i) => i.port_id === port.id && i.physical_terminal_status === 'source_grouped',
          )
            ? {
                ...port,
                notes: connectionPoints.some((p) => p.port_id === port.id)
                  ? 'Source-backed terminal group with published assignments; installed wiring is unverified.'
                  : 'Source-backed terminal group; individual terminal assignments remain unresolved.',
              }
            : port,
        ),
  };
  for (const evidence of projected.engineering_profile!.evidence) {
    if (role.source_fact_ids.includes(evidence.id)) {
      evidence.origin = 'engineering_interpretation';
      evidence.statement = 'Engineering-role interpretation supported by the cited publication.';
    }
  }
  const approvedModes = new Set<string>();
  const primaryFunctions = functions.filter((f) =>
    f.source_fact_ids.some((id) => role.source_fact_ids.includes(id)),
  );
  if (!protection && !primaryFunctions.length)
    throw Error('The reviewed catalog role must own a supported primary function');
  if (functions.length > 1 || auxiliaryIds.length) {
    // The primary catalog role identifies the product. Auxiliary functions are
    // separately reviewed source assertions and each selected property needs
    // a publication-owned scope before a fitted evaluator may use it.
    const auxiliaryOwners = functions
      .filter((f) => !primaryFunctions.includes(f))
      .flatMap((f) => f.source_fact_ids)
      .sort();
    if (artifactDigest(auxiliaryOwners) !== artifactDigest([...auxiliaryIds].sort()))
      throw Error('Auxiliary functions differ from the exact reviewed selection');
    for (const f of sourceFacts)
      if (
        f.quantity !== 'functional_terminal_role' &&
        f.quantity !== 'supported_function' &&
        qualifyEngineeringProperty(f, 'functional-v1').typed &&
        !f.conditions.some(
          (condition) =>
            condition.key === 'function_scope' &&
            condition.unit === 'text' &&
            functions.some((fn) => fn.kind === condition.value),
        )
      )
        throw Error('A multi-function property needs an exact published function scope: ' + f.id);
  }
  for (const f of functions) {
    if (approvedModes.has(f.kind)) throw Error('Competing supported-function interpretations');
    approvedModes.add(f.kind);
    const roles: Record<typeof f.kind, readonly string[]> = {
      battery: ['battery'],
      dc_converter: ['dc_dc_converter'],
      pv_source: ['other'],
      charge_controller: ['charger', 'solar_charge_controller'],
      inverter: ['inverter'],
      inverter_charger: ['inverter_charger'],
      disconnect: ['disconnect'],
      monitor: ['monitor'],
      load: ['load'],
      distribution: ['distribution_panel'],
    };
    if (primaryFunctions.includes(f) && !roles[f.kind].includes(resolvedRole.product_role))
      throw Error('Engineering function and reviewed catalog role disagree: ' + f.kind);
  }
  const validation = validateComponentLibraryRecord(projected);
  if (!validation.ok)
    throw Error('Invalid authored engineering model: ' + validation.errors.join('; '));
  const identity = {
    manufacturer: draft.product.manufacturer,
    model: draft.product.model,
    ...(draft.product.manufacturer_part_number
      ? { manufacturer_part_number: draft.product.manufacturer_part_number }
      : {}),
  };
  if (canonicalIdForIdentity(identity) !== draft.product.id)
    throw Error('Authored product identity and canonical naming differ');

  const sourceIds = new Set(sourceFacts.map((f) => f.source_id));
  const sources: ProductSource[] = draft.sources
    .filter((s) => sourceIds.has(s.id))
    .map((s) => ({
      id: s.id,
      schema_version: '1.0',
      uri: s.url,
      source_type: 'other',
      // A source-meaning decision never promotes a site's display label
      // into evidence of manufacturer distribution.
      authority: s.site_label_binding ? 'unknown' : 'manufacturer_technical',
      publisher: s.publisher,
      retrieved_at: s.retrieved_at,
      content_hash: s.content_digest,
      ...(s.document_revision ? { document_revision: s.document_revision } : {}),
      redistribution_status: 'link_only',
      applicability: 'direct_identity',
      product_identity_claim: identity,
    }));
  const facts: ProductFact[] = sourceFacts.map((f) => ({
    schema_version: '1.0',
    id: f.id,
    source_id: f.source_id,
    field: 'engineering_profile',
    raw_label: f.quantity,
    raw_value: f.original.value,
    raw_unit: f.original.unit,
    normalized_value: f.normalized.value,
    normalized_unit: f.normalized.unit,
    source_locator: { fragment: f.locator },
    extraction_method: 'manual',
    fact_state: 'provisional',
  }));
  const fieldEvidence: Record<string, string[]> = { engineering_profile: facts.map((f) => f.id) };
  const normalizedProjections: NormalizedProductFact[] = [];
  if (layout) {
    // Keep each historical source fact on engineering_profile. Promotion owns
    // one field per evidence ID, so the proposed geometry needs distinct derived
    // projection IDs. These are explicitly interpreted, provisional proposal
    // evidence, not additional manufacturer statements or live source reviews.
    const projections = layoutIds.map((id) => {
      const source = facts.find((f) => f.id === id)!;
      return {
        ...source,
        id: id + '.projection.physical_connection_model',
        field: 'physical_connection_model',
        normalized_value: JSON.parse(JSON.stringify(layout)) as ProductFact['normalized_value'],
        normalized_unit: 'structured',
        transformation_notes:
          'Proposed physical interpretation of ' + id + ': ' + request.physical_layout!.rationale,
      };
    });
    facts.push(...projections);
    fieldEvidence.physical_connection_model = projections.map((f) => f.id);
  }
  // Materialized fields need their own evidence path for ordinary promotion.
  // Preserve the original, condition-bearing profile facts separately.
  const addProjection = (field: string, quantity: string, value: unknown) => {
    if (value === undefined || value === null) return;
    const matches = engineering.filter(
      (f) =>
        f.quantity === quantity &&
        artifactDigest(f.normalized.value) === artifactDigest(value) &&
        f.conditions.every(
          (c) => c.key === 'function_scope' && c.unit === 'text' && c.value === 'battery',
        ),
    );
    if (matches.length !== 1) throw Error('Ambiguous source ownership for ' + field);
    const source = facts.find((f) => f.id === matches[0]!.id)!;
    const projection = {
      ...source,
      id: source.id + '.projection.' + field,
      field,
      transformation_notes: 'Identity projection of ' + source.id,
    };
    facts.push(projection);
    fieldEvidence[field] = [projection.id];
    const mapping = canonicalFieldMappings.find(
      (rule) => rule.canonical_field === field && rule.target_kind !== 'evidence',
    );
    const publication = sources.find((item) => item.id === projection.source_id);
    // The guarded projection already checked the effective fact, units, value
    // and scope. Re-parsing its source wording would lose the authored meaning.
    if (mapping && publication && projection.normalized_value !== undefined)
      normalizedProjections.push({
        fact: projection,
        source: publication,
        canonical_field: field,
        normalized_value: projection.normalized_value,
        normalized_unit: projection.normalized_unit ?? mapping.unit,
        dimension: mapping.dimension,
        source_authority: publication.authority,
        target_kind: 'canonical',
      });
  };
  const nominalVoltage = projected.electrical?.nominal_voltage_v;
  if (typeof nominalVoltage === 'number')
    addProjection('electrical.nominal_voltage_v', 'nominal_voltage', nominalVoltage);
  addProjection('battery.nominal_capacity_ah', 'capacity', projected.battery?.nominal_capacity_ah);
  addProjection('battery.nominal_energy_wh', 'energy', projected.battery?.nominal_energy_wh);
  if (currentProjection) {
    addProjection('weight_kg', 'mass', projected.weight_kg);
    if (resolvedRole.product_role === 'battery') {
      addProjection('dimensions_mm', 'body_size', projected.dimensions_mm);
      addProjection('battery.chemistry', 'chemistry', projected.battery?.chemistry);
      addProjection(
        'battery.charge_current.recommended_a',
        'recommended_charge_current',
        projected.battery?.charge_current?.recommended_a,
      );
    }
  }
  const capabilityOwners = (id: string) =>
    auxiliaryIds.length
      ? (functions.find((f) => id === f.id || id.startsWith(f.id + '.'))?.source_fact_ids ??
        role.source_fact_ids)
      : role.source_fact_ids;
  const topologyEvidence = Object.fromEntries([
    ...(layout?.terminals.map(
      (t) => [`connection_point:${t.point_id}`, t.source_fact_ids] as const,
    ) ?? []),
    ...connectionPoints.map(
      (p) => [`connection_point:${p.id}`, [p.terminal_assignment.source_fact_id]] as const,
    ),
    ...(projected.capabilities ?? []).map(
      (item) => [`capability:${item.id}`, capabilityOwners(item.id)] as const,
    ),
    ...(projected.ports ?? []).map(
      (item) =>
        [
          `port:${item.id}`,
          [
            ...new Set(
              functions.flatMap((f) =>
                f.interfaces.filter((i) => i.port_id === item.id).flatMap((i) => i.source_fact_ids),
              ),
            ),
          ],
        ] as const,
    ),
    ...(projected.power_paths ?? []).map(
      (item) =>
        [
          `power_path:${item.id}`,
          [...new Set([...capabilityOwners(item.capability_id), ...groupIds])],
        ] as const,
    ),
  ]);
  for (const [id, rating] of torqueRatings) {
    const point = 'connection_point:' + id;
    topologyEvidence[point] = [...new Set([...(topologyEvidence[point] ?? []), rating.factId])];
    topologyEvidence[point + '#termination_rating.torque_nm'] = [rating.factId];
  }
  if (protection) {
    const owners = [...role.source_fact_ids, ...protection.evidence_fact_ids];
    for (const [kind, elements] of [
      ['port', projected.ports],
      ['connection_point', projected.connection_points],
      ['conductive_relationship', projected.conductive_relationships],
      ['protection_instance', projected.protection?.instances],
    ] as const) {
      for (const element of elements ?? []) topologyEvidence[kind + ':' + element.id] = owners;
    }
  }
  // Preserve the function's own reviewed contact and both configurations.
  // The two logical ports alone cannot express a closed or open circuit.
  // Include each topology decision in the exact approval snapshot.
  const switched =
    supportsPreparation(preparation.preparation_revision, 24) &&
    resolvedRole.product_role === 'disconnect' &&
    projected.switching;
  if (switched) {
    for (const relationship of projected.conductive_relationships ?? [])
      topologyEvidence['conductive_relationship:' + relationship.id] = [...role.source_fact_ids];
    for (const config of switched.configurations)
      topologyEvidence['switching_configuration:' + config.id] = [...role.source_fact_ids];
  }
  const componentData = JSON.parse(
    JSON.stringify({
      engineering_profile: projected.engineering_profile,
      electrical: projected.electrical,
      battery: projected.battery,
      ...(currentProjection
        ? {
            weight_kg: projected.weight_kg,
            ...(resolvedRole.product_role === 'battery'
              ? { dimensions_mm: projected.dimensions_mm }
              : {}),
          }
        : {}),
      capabilities: projected.capabilities,
      ports: projected.ports,
      power_paths: projected.power_paths,
      ...(switched
        ? { switching: switched, conductive_relationships: projected.conductive_relationships }
        : {}),
      connection_points: projected.connection_points,
      ...(protection
        ? {
            conductive_relationships: projected.conductive_relationships,
            protection: projected.protection,
          }
        : {}),
      ...(layout ? { physical_connection_model: projected.physical_connection_model } : {}),
    }),
  ) as JsonObject;
  if (request.battery_publication_fields)
    selectBatteryPublicationFields(
      preparation,
      request.battery_publication_fields,
      identity,
      componentData,
      sources,
      facts,
      fieldEvidence,
    );
  const bindings = {
    job_id: jobId,
    proposal_digest: request.proposal_digest,
    preparation_digest: entry.preparation_digest,
    review_snapshot: request.review_snapshot,
    fact_decisions: sourceFacts.map((f) => [f.id, byId.get(f.id)?.review?.decision_digest ?? null]),
    ...(request.fact_usage_basis ? { fact_usage_basis: request.fact_usage_basis } : {}),
    ...(request.engineering_scope ? { engineering_scope: request.engineering_scope } : {}),
    ...(wholeProduct
      ? {
          source_inventory: entry.source_inventory_digest,
          selected_engineering_fact_ids: [...engineeringIds].sort(),
        }
      : {}),
    ...(request.physical_layout ? { physical_layout: request.physical_layout } : {}),
    ...(proposedFunction ? { functional_preparation: proposedFunction } : {}),
    ...(auxiliaryIds.length ? { auxiliary_function_fact_ids: [...auxiliaryIds].sort() } : {}),
    ...(request.battery_publication_fields
      ? { battery_publication_fields: [...request.battery_publication_fields].sort() }
      : {}),
  };
  const candidate: ProductCandidate = {
    schema_version: '1.0',
    id: 'production-candidate.authored.' + artifactDigest(bindings).slice(7, 31),
    identity_status: 'provisional',
    identity,
    review_status: 'pending',
    promotion_status: 'review_required',
    source_ids: sources.map((s) => s.id),
    identity_source_ids: sources.map((s) => s.id),
    fact_ids: facts.map((f) => f.id),
    component_data: componentData,
    field_evidence: fieldEvidence,
    topology_evidence: topologyEvidence,
  };
  const candidateSnapshot = promotionCandidateSnapshot(candidate, sources, facts);
  const semanticSnapshot = artifactDigest({ bindings, candidateSnapshot });
  const reviewPackage: ReviewPackage = {
    schema_version: '1.0',
    artifact_kind: 'review_package',
    id: 'review-package.authored.' + semanticSnapshot.slice(7, 31),
    intake: preparation.review_package.intake,
    ...(preparation.review_package.source_resolution
      ? { source_resolution: preparation.review_package.source_resolution }
      : {}),
    candidate: artifactReference(
      'product_candidate',
      candidate,
      candidate.id,
      candidate.schema_version,
    ),
    source_refs: sources.map((s) => artifactReference('product_source', s, s.id)),
    fact_refs: facts.map((f) => artifactReference('product_fact', f, f.id, f.schema_version)),
    proposal_refs: [],
    semantic_snapshot: semanticSnapshot,
  };
  const selection = {
    schema_version: '1.0',
    id: 'approval.authored.' + semanticSnapshot.slice(7, 31),
    candidate_id: candidate.id,
    candidate_snapshot: candidateSnapshot,
    approved_fields: Object.keys(fieldEvidence).sort(),
    topology_evidence: topologyEvidence,
    evidence_acknowledged: true,
    product_role: resolvedRole.product_role,
    category: resolvedRole.category,
  };
  const physicalHolds = functions.flatMap((f) =>
    f.interfaces
      .filter((i) => i.physical_terminal_status !== 'source_grouped')
      .map((i) => `${f.id}/${i.role}: exact physical terminal grouping not established`),
  );
  const engineeringHolds = functions.flatMap((f) => {
    const belongs = (fact: SourceGroundedFact) => {
      const scope = fact.conditions.find((condition) => condition.key === 'function_scope');
      return scope === undefined || (scope.unit === 'text' && scope.value === f.kind);
    };
    const has = (quantity: string, domain?: string, basis?: string) =>
      engineering.some(
        (fact) =>
          belongs(fact) &&
          fact.quantity === quantity &&
          (!domain || fact.electrical_domain === domain) &&
          (!basis || fact.basis === basis),
      );
    const hasConfiguration = (quantity: string) =>
      configurations.some((fact) => belongs(fact) && fact.quantity === quantity);
    const missing = (quantities: string[]) => quantities.filter((q) => !has(q));
    switch (f.kind) {
      case 'pv_source':
        return missing(['pv_voc', 'pv_vmp', 'pv_isc', 'pv_imp', 'pv_pmax']);
      case 'battery':
        return missing(['nominal_voltage', 'capacity']);
      case 'dc_converter':
        return [
          ...missing(['input_voltage_range', 'output_voltage_range']),
          ...(has('output_current_range') || has('output_current', 'dc', 'continuous')
            ? []
            : ['continuous DC output current']),
          ...(paths?.length ? [] : ['source-bound directed power path']),
        ];
      case 'charge_controller':
        return [
          ...missing(['output_voltage_range']),
          ...(has('charge_current') ||
          has('current_setting_range') ||
          hasConfiguration('current_setting_range')
            ? []
            : ['battery charging current']),
          ...(resolvedRole.product_role === 'solar_charge_controller'
            ? missing(['max_input_voc', 'max_input_isc'])
            : missing(['input_voltage_range'])),
        ];
      case 'inverter_charger':
        return [
          ...missing(['output_voltage_nominal', 'output_apparent_power']),
          ...(has('charge_current') || hasConfiguration('current_setting_range')
            ? []
            : ['battery charging current or documented configuration range']),
          ...['ac', 'dc']
            .filter(
              (domain) =>
                !has('input_voltage_range', domain) &&
                !(domain === 'ac' && hasConfiguration('ac_input_acceptance_programming_range')),
            )
            .map((domain) => domain + ' input_voltage_range'),
        ];
      case 'inverter':
        return missing(['input_voltage_range', 'output_voltage_nominal', 'output_apparent_power']);
      case 'load':
        return has('input_voltage_range') || has('nominal_voltage') ? [] : ['load supply voltage'];
      case 'disconnect':
        return missing(['max_contact_voltage', 'contact_current']);
      // No nominal contact or conversion is inferred for auxiliary equipment.
      case 'monitor':
      case 'distribution':
        return [];
    }
  });
  const pendingFacts = wholeProduct
    ? (engineeringScope?.rows ?? []).filter((row) => row.pending_review).map((row) => row.fact_id)
    : [];
  // A reviewed typed interpretation can fail the authoritative property
  // contract. Keep that reason visible and require acknowledgement on new
  // preparations instead of silently reducing the approved engineering scope.
  const interpretationHolds = supportsPreparation(preparation.preparation_revision, 15)
    ? (engineeringScope?.rows ?? []).flatMap((row) => {
        const reviewed = byId.get(row.fact_id);
        return exactAccepted(reviewed) &&
          reviewed?.review?.kind === 'source_assertion' &&
          reviewed.effective_fact.disposition === 'typed_consumer' &&
          row.engineering_use === 'withheld'
          ? [`reviewed source fact ${row.fact_id}: ${row.reason}`]
          : [];
      })
    : [];
  const openChecks = [
    ...new Set([...physicalHolds, ...engineeringHolds, ...interpretationHolds]),
  ].sort();
  const acceptedChecks = request.engineering_scope?.held_checks;
  if (
    acceptedChecks &&
    (!wholeProduct || acceptedChecks.some(({ check }) => !openChecks.includes(check)))
  )
    throw Error('Held decision review differs from the exact candidate premises');
  const unacknowledgedChecks = openChecks.filter(
    (check) => !acceptedChecks?.some((entry) => entry.check === check),
  );
  replayed.set(candidate, {
    digest: artifactDigest({ candidate, sources, facts }),
    blockers: [...pendingRoles, ...pendingFacts, ...unacknowledgedChecks],
  });
  return {
    candidate,
    facts,
    sources,
    reviewPackage,
    selection,
    pendingRoles,
    pendingFacts,
    unacknowledgedChecks,
    physicalHolds,
    engineeringHolds,
    ...(interpretationHolds.length ? { interpretationHolds } : {}),
    bindings,
    normalizedProjections,
    ...(engineeringScope ? { engineeringScope } : {}),
  };
}

export function previewAuthoredAdmission(
  input: AuthoredAdmissionInput,
  catalog?: PromotionCatalogContext,
) {
  const binding = buildAuthoredAdmission(input);
  const proposedId = canonicalIdForIdentity(binding.candidate.identity);
  const canonicalComparisons = (catalog?.components ?? []).flatMap((record) => {
    const loaded = validateComponentLibraryRecord(record);
    if (!loaded.ok) return [];
    const comparison = compareProductionCandidateToCanonical(
      binding.candidate,
      loaded.value,
      binding.facts,
      binding.sources,
      input.entry.version === 'authored-draft-import.v2',
    );
    return comparison.identity_matches ? [comparison] : [];
  });
  const preview = previewCandidatePromotion(
    binding.candidate,
    binding.sources,
    binding.facts,
    binding.selection,
    catalog,
  );
  return {
    ...binding,
    preview,
    content_digest: preview.proposal ? artifactDigest(preview.proposal) : null,
    target_filename:
      (canonicalComparisons.length === 1 ? canonicalComparisons[0]!.canonical_id : proposedId) +
      '.yaml',
    ...(canonicalComparisons.length ? { canonicalComparisons } : {}),
    ...(canonicalComparisons.length === 1
      ? {
          amendmentCandidate: {
            ...binding.candidate,
            facts: binding.facts,
            normalized_facts: binding.normalizedProjections,
          },
        }
      : {}),
  };
}

export function promoteAuthoredAdmission(
  input: AuthoredAdmissionInput,
  approval: ProductionApproval,
  catalog?: PromotionCatalogContext,
) {
  const b = buildAuthoredAdmission(input);
  if (b.pendingRoles.length)
    throw Error('Pending engineering-role interpretations: ' + b.pendingRoles.join(', '));
  if (b.pendingFacts.length)
    throw Error('Pending source assertion dispositions: ' + b.pendingFacts.join(', '));
  if (b.unacknowledgedChecks.length) {
    const physical = b.physicalHolds.filter((check) => b.unacknowledgedChecks.includes(check));
    if (physical.length) throw Error('Missing physical terminal evidence: ' + physical.join(', '));
    throw Error('Missing engineering premises: ' + b.unacknowledgedChecks.join(', '));
  }
  const errors = validateProductionApprovalForPromotion(approval);
  const d = approval.promotion_decisions;
  if (
    errors.length ||
    !d ||
    !approvalMatchesReviewPackage(approval, b.reviewPackage) ||
    approval.review_package_snapshot !== reviewPackageSnapshot(b.reviewPackage) ||
    approval.id !== b.selection.id ||
    artifactDigest(d) !==
      artifactDigest({
        approved_fields: b.selection.approved_fields,
        topology_evidence: b.selection.topology_evidence,
        evidence_acknowledged: true,
        product_role: b.selection.product_role,
        category: b.selection.category,
      })
  )
    throw new AuthoredAdmissionError(
      409,
      'Product approval does not bind the exact authored engineering selection',
    );
  const review = {
    ...b.selection,
    decision: 'approved' as const,
    reviewer_id: approval.reviewer_id,
    reviewed_at: approval.reviewed_at,
  };
  return { review, result: promoteCandidate(b.candidate, b.sources, b.facts, review, catalog) };
}
