import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  validateComponentLibraryRecord,
  type ComponentLibraryRecord,
} from '@expedition/engineering-core';
import {
  factObservation,
  authoredEvidenceDisputes,
  productScope,
  reconcilePublications,
  currentPublicationInventory,
  reconciledEngineeringEvidence,
  type PublicationInventory,
  type ProductScope,
} from '@expedition/ingestion';
import {
  bindApprovedVerification,
  assertApprovedInterpretation,
  verifyApprovedAdmission,
  type ApprovedVerification,
  InterpretationMismatch,
  promoteProductionCandidate,
  extendsDiscovery,
  visualPage,
  corroborateTable,
  validateVisualDecision,
  visualFactLocators,
  type VisualCase,
  type VisualDecision,
  type VisualEvent,
  validateAuthoredReviewRequest,
  currentPublicationMandate,
  type ManufacturerAcquisitionProfile,
  validateProtectionSourceRevision,
  makeAuthoredReviewEvent,
  authoredReviewSnapshot,
  type AuthoredFactReviewRequest,
  type AuthoredFactReviewEvent,
  assertAuthoredAdmissionRequest,
  AuthoredAdmissionError,
  previewAuthoredAdmission,
  promoteAuthoredAdmission,
  writeProductionPromotion,
  type AuthoredAdmissionRequest,
} from '@expedition/ingestion';
import {
  validateAuthoredDraftProposal,
  retainedAuthoredSource,
  authoredDraftCoverage,
  authoredSourceInventory,
  authoredScopeBasis,
  preparedEngineeringRatings,
  isConsumerDraftRequest,
  composePreparedConsumerDraft,
  preparedConsumerGroups,
  preparedProtectionRevisions,
  productReviewPlan,
  type LocalInterpretation,
  preparedAcNeutralBond,
  preparedPvHeadroomEvidence,
  bindPreparedEngineeringRatings,
  type PreparedRatingSelection,
  type AuthoredDraftImport,
  type AuthoredDraftProposal,
  type AuthoredScopeComparison,
} from '@expedition/ingestion';
import { createHumanSourceEvent, rebuildHumanPreparation } from './human-review.js';
import { sourceReviewQuestions } from './source-review-questions.js';
import { combinedConsumerSelection, preserveConsumerScope } from './prepared-consumer-extension.js';
import {
  currentSourceReviewCaptures,
  priorSourceReviewCandidate,
  sameSourceComparisonProduct,
} from './source-comparison-discovery.js';
import type {
  HumanAdjudicationIntent,
  HumanAdjudicationEvent,
  SourceRatingQualifiers,
  HumanMappingIntent,
  ProfileQuantity,
} from '@expedition/ingestion';
import {
  humanStatementFact,
  profileAdjudicationVersion,
  previewHumanMapping,
  productionSemanticFieldDescriptors,
  genericSemanticRules,
  resolveUnit,
  validateHumanAdjudicationIntent,
} from '@expedition/ingestion';

export type HumanDiscoveryRepresentation =
  | { readonly kind: 'engineering_profile_fact'; readonly quantity?: ProfileQuantity }
  | { readonly kind: 'component_structure'; readonly composition_label: string }
  | { readonly kind: 'scalar' | 'source_observation' }
  | { readonly kind: 'source_rating'; readonly qualifiers: SourceRatingQualifiers };
// Read-only discovery/preview can precede the reason field. This marker is
// server-owned, never returned as the operator reason or persisted by a save.
// Durable event creation still requires the actual supplied nonempty rationale.
const previewIntent = (intent: HumanAdjudicationIntent): HumanAdjudicationIntent => ({
  ...intent,
  rationale:
    intent.rationale.trim() || 'Read-only validation; correction reason has not been supplied.',
});
export function isHumanPreviewIntent(value: unknown): value is HumanAdjudicationIntent {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as HumanAdjudicationIntent).rationale === 'string' &&
    validateHumanAdjudicationIntent(previewIntent(value as HumanAdjudicationIntent))
  );
}
export function isHumanDiscoveryRepresentation(
  value: unknown,
): value is HumanDiscoveryRepresentation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as HumanDiscoveryRepresentation;
  if (
    ![
      'scalar',
      'source_rating',
      'source_observation',
      'engineering_profile_fact',
      'component_structure',
    ].includes(v.kind) ||
    Object.keys(v).some(
      (key) =>
        ![
          'kind',
          ...(v.kind === 'source_rating'
            ? ['qualifiers']
            : v.kind === 'engineering_profile_fact'
              ? ['quantity']
              : v.kind === 'component_structure'
                ? ['composition_label']
                : []),
        ].includes(key),
    )
  )
    return false;
  // Reuse the closed existing mapping schema for structural validation. These
  // targets are schema probes, never selections, facts or eligibility defaults.
  return validateHumanAdjudicationIntent({
    version: 'human-adjudication.v1',
    group_id: 'shape',
    replaces_fact_ids: [],
    action: 'add',
    disposition: 'ready',
    rationale: 'Shape validation',
    statements: [
      {
        label: 'shape',
        value: 'shape',
        wording: 'shape',
        citations: [],
        applicability: { relationship: 'unresolved' },
        mapping: {
          ...v,
          target:
            v.kind === 'engineering_profile_fact'
              ? 'engineering_profile'
              : v.kind === 'component_structure'
                ? 'component_structure'
                : v.kind === 'scalar'
                  ? 'weight_kg'
                  : v.kind === 'source_rating'
                    ? 'electrical.output_current_a'
                    : 'dimensions_mm',
        },
      },
    ],
  });
}
import {
  approvalMatchesReviewPackage,
  artifactDigest,
  artifactReference,
  assertAcceptedSourceResolution,
  buildProductionProductCandidate,
  buildProductionReviewPackage,
  captureSourceResolutionCandidate,
  finalizeProductionIngest,
  prepareProductionIngestReview,
  productionApprovalToPromotionReview,
  PRODUCTION_SCHEMA_VERSION,
  reviewPackageSnapshot,
  evaluateSemanticReviewCompletion,
  previewReviewedSemanticMapping,
  reviewedSemanticTargetsForFacts,
  reviewedSemanticInputSnapshot,
  REVIEWED_SEMANTIC_POLICY_VERSION,
  validateReviewedSemanticDecision,
  validateProductIntake,
  validateProductionArtifactSchema,
  validateProductionApproval,
  type CanonicalWriteRequest,
  type JsonValue,
  type ProductIntake,
  type ProductionApproval,
  type ProductionIngestFinalizeResult,
  type ProductionIngestWorkflowRequest,
  type ProductionIngestWorkflowResult,
  type PromotionCatalogContext,
  type ReviewReadyProductionIngest,
  type ReviewedSemanticDecision,
  type SourceResolutionArtifact,
  type SourceCaptureArtifact,
  type ArtifactReference,
  type ReviewedSemanticMappingPreview,
  type ReviewedSemanticTargetDescriptor,
  readEngineeringVerificationPreview,
  verifyCanonicalEngineering,
} from '@expedition/ingestion';
import { assertJsonInput, deserializeJob, serializeJob } from './codec.js';
import {
  makePublicationEvent,
  type PublicationEvent,
  type PublicationIntent,
} from './publication-review.js';
import {
  intakeScope,
  publicationWitnesses,
  JobStoreConflictError,
  type IngestionJobStore,
} from './job-store.js';
import { isPreparationRecoveryEligible, PreparationRecoveryError } from './preparation-recovery.js';
import {
  HISTORICAL_REVIEW_READ_ONLY,
  isHistoricalIngestionReview,
} from './review-compatibility.js';
import {
  DEFER_REASONS,
  isResumedPreparationRecoveryEligible,
  productReviewLifecycleSnapshot,
  ProductReviewLifecycleError,
  type ProductReviewEvent,
  type DeferReviewRequest,
  type ResumeReviewRequest,
} from './product-review-lifecycle.js';

export type IngestionJobState =
  | 'source_resolution_required'
  | 'source_resolution_review'
  | 'created'
  | 'preparing'
  | 'review_ready'
  | 'preparation_failed'
  | 'approved'
  | 'review_rejected'
  | 'review_deferred'
  | 'finalizing'
  | 'finalized'
  | 'finalization_failed';

export interface VerificationOutcome {
  readonly status:
    'verified' | 'independent_person_required' | 'content_mismatch' | 'technical_hold';
  readonly recorded_at: string;
  readonly event?: string;
  readonly differences?: string[];
  readonly reason?: string;
}
export interface FinalizationRequest {
  readonly requested_at: string;
  readonly write_request: Omit<CanonicalWriteRequest, 'promotion'>;
  readonly catalog_context?: PromotionCatalogContext;
}

interface AuthoredSupportingJob {
  id: string;
  version: string;
  purpose?: 'source_comparison';
}

function sameAuthoredComparisonSelection(
  entry: AuthoredDraftImport,
  selected: readonly AuthoredSupportingJob[],
) {
  const recorded = new Map(
    entry.source_comparisons?.map(({ job_id, job_version }) => [job_id, job_version]),
  );
  const requested = selected.filter(({ purpose }) => purpose === 'source_comparison');
  return (
    requested.length === recorded.size &&
    new Set(requested.map(({ id }) => id)).size === requested.length &&
    requested.every(({ id, version }) => recorded.get(id) === version)
  );
}

export interface IngestionJob {
  readonly visual_reviews?: readonly VisualEvent[];
  /** Local, non-authoritative proposal inputs. Never a replacement preparation. */
  readonly passage_replays?: readonly {
    base_version: string;
    preparation_digest: string;
    packet: LocalInterpretation;
    packet_digest: string;
    screening?: { id: string; result: NonNullable<VisualEvent['support']> }[];
  }[];
  publication_reviews?: readonly PublicationEvent[];
  /** Immutable selection used to reconstruct an approved authored candidate.
   * An ordinary approval never sets this member. */
  readonly authored_admission?: AuthoredAdmissionRequest;
  /** Append-only human meanings over exact authored snapshots; never product authority. */
  readonly authored_fact_reviews?: readonly AuthoredFactReviewEvent[];
  /** Append-only unreviewed proposals; never source decisions or candidate authority. */
  readonly authored_draft_imports?: readonly AuthoredDraftImport[];
  /** Never replaced by the effective review overlay. */
  readonly human_adjudication_original?: ReviewReadyProductionIngest;
  readonly human_adjudications?: readonly HumanAdjudicationEvent[];
  readonly schema_version: '1.0';
  readonly id: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly intake: ProductIntake;
  /** Original batch intake remains identifiable after a later source resolution changes the URL. */
  readonly batch_creation_digest?: string;
  readonly state: IngestionJobState;
  readonly source_resolution_attempts?: readonly {
    readonly resolution: SourceResolutionArtifact;
    readonly capture: SourceCaptureArtifact;
  }[];
  /** The first accepted reference is retained as a durable historical binding. */
  readonly accepted_source_resolution?: ArtifactReference<'source_resolution'>;
  /** Explicit source currently selected for preparation; absent during source review. */
  readonly active_source_resolution?: ArtifactReference<'source_resolution'>;
  readonly source_resolution_recovery_history?: readonly {
    readonly requested_at: string;
    readonly method: 'local_operator';
    readonly previous_source_resolution: ArtifactReference<'source_resolution'>;
    readonly preparation: ProductionIngestWorkflowResult;
  }[];
  readonly preparation?: ProductionIngestWorkflowResult;
  readonly preparation_recovery_history?: readonly {
    readonly human_adjudication_original?: ReviewReadyProductionIngest;
    readonly human_adjudications?: readonly HumanAdjudicationEvent[];
    readonly requested_at: string;
    readonly method: 'local_operator';
    readonly previous_review_snapshot: string;
    readonly preparation: ReviewReadyProductionIngest;
  }[];
  readonly approval?: ProductionApproval;
  readonly product_review_history?: readonly ProductReviewEvent[];
  readonly finalization_request?: FinalizationRequest;
  readonly approved_verification?: ApprovedVerification;
  readonly admission_ticket?: string;
  readonly verification_attempts?: readonly VerificationOutcome[];
  readonly final_result?: ProductionIngestFinalizeResult;
  readonly error?: { readonly operation: 'prepare' | 'finalize'; readonly message: string };
}

type PreparationRequest = Omit<ProductionIngestWorkflowRequest, 'intake'>;

export interface IngestionRuntimeDependencies {
  readonly store: IngestionJobStore;
  readonly preparationRequest: (
    intake: ProductIntake,
  ) => PreparationRequest | Promise<PreparationRequest>;
  readonly loadCurrentProfiles?: () => Promise<readonly ManufacturerAcquisitionProfile[]>;
  readonly loadReviewedPublisherCatalog?: () => Promise<
    ProductionIngestWorkflowRequest['reviewed_publisher_catalog']
  >;
  readonly prepare?: typeof prepareProductionIngestReview;
  readonly verificationPolicy?: ApprovedVerification['policy'];
  readonly finalize?: typeof finalizeProductionIngest;
  readonly now?: () => string;
  readonly newId?: () => string;
}

interface SemanticDecisionRequestBase {
  readonly proposal_id: string;
  readonly expected_review_snapshot: string;
  readonly selected_fact_ids?: readonly string[];
  readonly actor_label: string;
}

export type SemanticDecisionRequest =
  | (SemanticDecisionRequestBase & {
      readonly outcome: 'map';
      readonly target: string;
      readonly normalized_value: JsonValue;
      readonly normalized_unit?: string;
      readonly source_unit?: string;
      readonly rationale: string;
    })
  | (SemanticDecisionRequestBase & {
      readonly outcome: 'schema_gap';
      readonly schema_gap: { readonly concept_key: string; readonly explanation: string };
      readonly rationale: string;
    })
  | (SemanticDecisionRequestBase & {
      readonly outcome: 'reject' | 'not_applicable';
      readonly rationale: string;
    })
  | (SemanticDecisionRequestBase & {
      readonly outcome: 'evidence_only' | 'unresolved';
      readonly rationale?: string;
    });

export interface SemanticTargetDiscoveryRequest {
  readonly expected_review_snapshot: string;
  readonly selected_fact_ids?: readonly string[];
}

export interface SemanticMapPreviewRequest {
  readonly expected_review_snapshot: string;
  readonly selected_fact_ids?: readonly string[];
  readonly target: string;
  readonly source_unit?: string;
}

export interface SemanticTargetDiscovery {
  readonly proposal_id: string;
  readonly targets: readonly ReviewedSemanticTargetDescriptor[];
}

export class SemanticDecisionError extends Error {
  constructor(
    readonly status: 400 | 409,
    message: string,
  ) {
    super(message);
  }
}

export class SemanticReviewIncompleteError extends Error {
  readonly status = 409;
  constructor(readonly proposal_ids: readonly string[]) {
    super(
      `Semantic review is incomplete; disposition is required for proposal(s): ${proposal_ids.join(', ')}.`,
    );
  }
}

export class SourceResolutionError extends Error {
  constructor(
    readonly status: 400 | 409,
    message: string,
  ) {
    super(message);
  }
}

const acceptedResolutionForReference = (
  job: IngestionJob,
  reference: ArtifactReference<'source_resolution'> | undefined,
): SourceResolutionArtifact | undefined =>
  reference
    ? job.source_resolution_attempts?.find(
        ({ resolution }) =>
          resolution.disposition === 'accepted' && artifactDigest(resolution) === reference.digest,
      )?.resolution
    : undefined;

const currentSourceResolutionReference = (
  job: IngestionJob,
): ArtifactReference<'source_resolution'> | undefined => {
  if (job.active_source_resolution) return job.active_source_resolution;
  // Older jobs used the immutable first-accepted reference as their active source.
  // Recovery history makes an absent active pointer an intentional unselected state.
  if (job.source_resolution_recovery_history?.length) return undefined;
  return job.accepted_source_resolution;
};

export const isSourceSelectionRecoveryEligible = (job: IngestionJob): boolean => {
  const currentReference = currentSourceResolutionReference(job);
  return (
    job.state === 'preparation_failed' &&
    job.preparation?.status === 'preparation_failed' &&
    job.preparation.reason === 'acquisition_failed' &&
    job.preparation.acquisition.status === 'seed_failed' &&
    !job.approval &&
    !job.finalization_request &&
    !!currentReference &&
    !!acceptedResolutionForReference(job, currentReference)
  );
};

// Stale packets remain inspectable in history. Only a packet for this exact
// preparation may contribute to a new selection. Admission owns a separate
// snapshot of the selected evidence and cannot be amended by this replay.
export function activePassageReplay(job: IngestionJob) {
  const entry = job.passage_replays?.at(-1);
  return entry &&
    job.preparation &&
    entry.preparation_digest === artifactDigest(job.preparation) &&
    entry.packet_digest === artifactDigest(entry.packet)
    ? job.visual_reviews?.length && entry.packet.kind === 'document-replay.v1'
      ? { ...entry.packet, visual_reviews: job.visual_reviews }
      : entry.packet
    : undefined;
}

// Current views are disposable. A cached or saved record is only an input
// snapshot. Never copy an old release decision onto a newly edited product.
export function currentEngineeringRecord(
  record: ComponentLibraryRecord,
  inventory: PublicationInventory[],
) {
  const draft = record.engineering_profile?.source_specification;
  const facts = draft?.facts.flatMap((f) => factObservation(f) ?? []) ?? [];
  if (!facts.length) return record;
  if (
    !inventory.length ||
    !inventory.some((i) => i.publications.some((p) => p.state === 'retained'))
  )
    throw new Error(
      'Missing current evidence for the controller. A saved component alone supports historical replay only.',
    );
  const result = reconcilePublications(inventory, facts);
  type Guard = NonNullable<ComponentLibraryRecord['evidence_reconciliation']>;
  const holds = new Map<string, Guard['holds'][number]>();
  const retain = (h: Guard['holds'][number]) => holds.set(artifactDigest(h), h);
  // A previous objection cannot be cleared by losing its publication.
  // Releasing a disputed record requires the original adjudicated scope,
  // never a pruned inventory or an old cached list of selectable rows.
  for (const prior of record.evidence_reconciliation?.holds ?? []) retain(prior);
  for (const d of result.decisions) {
    for (const m of d.members) {
      if (m.source === 'approved' && m.id && (m.disputes?.length || m.stale_visual))
        retain({ fact_id: m.id, reasons: ['scope_disputed'] });
    }
    if (d.disposition !== 'withheld') continue;
    const first = d.members[0]!;
    // A disputed row omitted from a partial approval has no fact ID.
    // Explain the resulting gap without creating a synthetic approved fact.
    if (
      !facts.some(
        (f) =>
          f.quantity === d.quantity &&
          (first.nominal_v === undefined ||
            f.nominal_v === undefined ||
            first.nominal_v === f.nominal_v),
      )
    ) {
      retain({
        withheld_quantity: d.quantity,
        reasons: d.reasons,
        ...(first.nominal_v !== undefined ? { nominal_v: first.nominal_v } : {}),
        ...(first.mode === 'solar_charging' ? { solar_only: true as const } : {}),
      });
    }
    for (const m of d.members) {
      if (m.source !== 'approved' || !m.id) continue;
      if (d.reasons.includes('contradictory_values'))
        retain({ fact_id: m.id, reasons: ['contradictory_values'] });
      for (const issue of d.issues)
        retain({
          fact_id: m.id,
          reasons: [issue.reason],
          ...(issue.scope ? { scope: issue.scope } : {}),
          ...(issue.nominal_v !== undefined ? { nominal_v: issue.nominal_v } : {}),
          ...(issue.solar_only ? { solar_only: true as const } : {}),
        });
    }
  }
  if (!holds.size) return record;
  const exclusions = [...holds.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, h]) => h);
  return {
    ...record,
    evidence_reconciliation: {
      version: result.version,
      digest: artifactDigest({ evidence: result.digest, exclusions }),
      holds: exclusions,
    },
  };
}
// Bind consent to complete rendered pages, not to client-provided crops.
// Re-render at each authority boundary. A missing page or changed renderer
// invalidates the observation and requires a fresh inspection.
async function checkVisualPages(
  p: ProductionIngestWorkflowResult,
  items: VisualCase[],
  inspected?: string[],
) {
  const stamps = new Set<string>();
  // Rendering is shared. Consent must be checked for each fact separately.
  const visited = new Map<string, string>();
  for (const item of items)
    for (const r of item.finding.visual.regions) {
      const key = r.capture + '/' + r.page;
      const stamp = visited.get(key) ?? (await visualPage(p, r.capture, r.page)).stamp;
      visited.set(key, stamp);
      if (item.locator && !item.history.at(-1)?.inspected?.includes(stamp))
        throw Error('Visual page has changed');
      stamps.add(stamp);
    }
  if (
    !inspected ||
    inspected.length !== stamps.size ||
    [...stamps].some((s) => !inspected.includes(s))
  )
    throw Error('Inspect the original pages and verify the highlighted evidence');
  for (const item of items) {
    if (!item.locator) continue;
    const event = item.history.at(-1)!;
    const support = await corroborateTable(p, item, event.correction);
    if (
      support &&
      (support.state !== 'supported' ||
        !event.support ||
        artifactDigest(support) !== artifactDigest(event.support))
    )
      throw Error('Rendered table support has changed. Check the original and current reading.');
  }
}
function visualScope(job: IngestionJob, record: Record<string, unknown>) {
  const locators = visualFactLocators(record);
  if (!locators.length) return [];
  const replay = activePassageReplay(job);
  if (!job.preparation || !replay) throw Error('Missing original visual evidence');
  const items = productReviewPlan(job.preparation, { replay }).interpretation?.visuals ?? [];
  return locators.map((loc) => {
    const item = items.find((v) => v.locator === loc);
    if (!item || item.problem || !item.meaning)
      throw Error('Visual fact has no current source interpretation');
    return item;
  });
}
export class IngestionJobService {
  async visualEvidencePage(id: string, capture: string, page: number) {
    const job = await this.dependencies.store.load(id);
    if (!job.preparation) throw Error('Missing preparation');
    // A second publication can belong to the active authored product. Its
    // capture must be an exact member, not just a matching page or file name.
    const entry = job.authored_draft_imports?.at(-1);
    if (entry)
      for (const source of entry.proposal.draft.sources) {
        const retained = retainedAuthoredSource(entry, source.id);
        if (retained?.capture === capture) return visualPage(retained.prep, capture, page);
      }
    return visualPage(job.preparation, capture, page);
  }
  async reviewVisual(id: string, raw: unknown, actor: string) {
    const intent = structuredClone(raw) as VisualDecision;
    return this.exclusiveSemanticDecision(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      const replay = activePassageReplay(job);
      if (
        !intent ||
        intent.expected_job_version !== version ||
        job.state !== 'review_ready' ||
        job.preparation?.status !== 'review_ready' ||
        job.authored_draft_imports?.length ||
        job.approval ||
        job.finalization_request ||
        replay?.kind !== 'document-replay.v1'
      )
        throw new JobStoreConflictError(
          'Visual review is stale or closed. Reopen the current publication.',
        );
      let support: VisualEvent['support'];
      try {
        validateVisualDecision(intent);
        const item = productReviewPlan(job.preparation, { replay }).interpretation?.visuals?.find(
          (v) => v.id === intent.id,
        );
        if (!item || !actor.trim()) throw Error('Missing bound visual finding or reviewer');
        if (
          intent.issue &&
          Object.keys(intent.independent ?? {}).some(
            (id) => !item.relatedByIssue?.[intent.issue!]?.includes(id),
          )
        )
          throw Error('Independent support must identify a related reading');
        if (['confirm', 'correct'].includes(intent.action)) {
          if (item.problem) throw Error(item.problem);
          if (
            intent.correction &&
            artifactDigest(intent.correction) ===
              artifactDigest({
                literal: item.finding.literal,
                unit: item.finding.unit,
                conditions: item.finding.conditions,
              })
          )
            throw Error('Describe the actual correction');
          await this.requireCurrentAttribution([job.preparation]);
          // A replacement is evaluated independently of the previous reading.
          await checkVisualPages(
            job.preparation,
            [{ ...item, locator: undefined }],
            intent.inspected,
          );
          support = await corroborateTable(job.preparation, item, intent.correction);
        }
      } catch (e) {
        throw new SemanticDecisionError(400, (e as Error).message);
      }
      const history = job.visual_reviews ?? [];
      const event = {
        ...intent,
        ...(support ? { support } : {}),
        actor,
        time: this.timestamp(),
        previous: history.at(-1)?.digest ?? artifactDigest([]),
        packet: artifactDigest({ capture: replay.capture, response: replay.response }),
      };
      const updated = {
        ...job,
        visual_reviews: [...history, { ...event, digest: artifactDigest(event) }],
        updated_at: event.time,
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }

  // Backend only. Serialize against edits, bind the unreviewed input by value
  // before awaiting anything, and re-run the ordinary validator on each use.
  async stagePassageReplay(id: string, expected: string, input: LocalInterpretation) {
    const packet = structuredClone(input);
    if (Object.hasOwn(packet, 'visual_reviews'))
      throw new JobStoreConflictError('A nomination cannot contain human decisions');
    return this.exclusiveSemanticDecision(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (
        version !== expected ||
        job.state !== 'review_ready' ||
        job.preparation?.status !== 'review_ready' ||
        job.authored_draft_imports?.length ||
        job.approval ||
        job.finalization_request ||
        (activePassageReplay(job) && !extendsDiscovery(activePassageReplay(job), packet))
      )
        throw new JobStoreConflictError(
          'Passage replay requires a current, unselected preparation',
        );
      const report = productReviewPlan(job.preparation, { replay: packet }).interpretation;
      if (
        !report ||
        (!report.coverage?.length &&
          !report.recovered.length &&
          !(packet.kind === 'local-replay.v2' && report.leads.length)) ||
        report.rejected.length ||
        !report.recovered.every((id) => report.offered.includes(id))
      )
        throw new AuthoredAdmissionError(
          400,
          'No complete, independently grounded offer or question',
        );
      // This receipt routes empty referrals away from human work. Positive
      // screens have no authority. Reconstruct support independently after
      // a decision and at admission, even on exact replay.
      const screening: { id: string; result: NonNullable<VisualEvent['support']> }[] = [];
      for (const row of report.visuals ?? []) {
        if (row.problem) continue;
        const result = await corroborateTable(job.preparation, row);
        if (result && result.state !== 'supported') screening.push({ id: row.id, result });
      }
      const entry = {
        ...(screening.length ? { screening } : {}),
        base_version: version,
        preparation_digest: artifactDigest(job.preparation),
        packet,
        packet_digest: artifactDigest(packet),
      };
      await this.dependencies.store.save(
        {
          ...job,
          updated_at: this.timestamp(),
          passage_replays: [...(job.passage_replays ?? []), entry],
        },
        version,
      );
    });
  }
  async reviewPublication(id: string, raw: unknown, actor: string) {
    const intent = structuredClone(raw) as PublicationIntent;
    return this.exclusiveSemanticDecision(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (!intent || intent.expected_job_version !== version)
        throw new JobStoreConflictError('Publication review is stale. Reload before deciding.');
      let event: PublicationEvent;
      try {
        event = makePublicationEvent(job, intent, actor, this.timestamp());
      } catch (error) {
        throw new SemanticDecisionError(400, (error as Error).message);
      }
      const updated = {
        ...job,
        publication_reviews: [...(job.publication_reviews ?? []), event],
        updated_at: this.timestamp(),
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }
  // The canonical and profile directories are mutable outside the store CAS.
  // Snapshot each once per decision. Retractions and historical reads do
  // not require renewed authority. Scope this check to cited publications
  // so changes to unrelated companions do not defeat an independent draft.
  private async requireCurrentAttribution(
    preparations: readonly ProductionIngestWorkflowResult[],
    proposal?: AuthoredDraftProposal,
  ) {
    const captures = preparations.flatMap((preparation) => {
      const a = preparation.acquisition;
      if (!a) return [];
      return [a.seed_capture, ...a.candidates.flatMap((c) => (c.capture ? [c.capture] : []))]
        .filter(
          (c) =>
            !proposal ||
            proposal.draft.sources.some(
              (s) =>
                s.content_digest === c.artifact.content_digest &&
                s.url === c.artifact.final_uri &&
                s.retrieved_at === c.artifact.retrieved_at,
            ),
        )
        .map((c) => ({ c, intake: preparation.intake }));
    });
    const { loadCurrentProfiles, loadReviewedPublisherCatalog } = this.dependencies;
    const checkProfiles = captures.some(
      ({ c }) => !!c.artifact.source_provenance?.manufacturer_distribution,
    );
    const checkCatalog = captures.some(({ c }) =>
      String(c.artifact.source_provenance?.publisher_basis).startsWith(
        'reviewed_canonical_publication.',
      ),
    );
    if (!checkCatalog && !checkProfiles) return;
    const request =
      (checkProfiles && !loadCurrentProfiles) || (checkCatalog && !loadReviewedPublisherCatalog)
        ? await this.dependencies.preparationRequest(captures[0]!.intake)
        : undefined;
    const profiles = checkProfiles
      ? loadCurrentProfiles
        ? await loadCurrentProfiles()
        : request?.profile
          ? [request.profile]
          : request?.profiles
      : undefined;
    const catalog = checkCatalog
      ? loadReviewedPublisherCatalog
        ? await loadReviewedPublisherCatalog()
        : request?.reviewed_publisher_catalog
      : undefined;
    for (const { c, intake } of captures) {
      if (!currentPublicationMandate(c, intake, profiles ?? [], catalog))
        throw new JobStoreConflictError(
          'Publication authority changed or cannot be re-established. Prepare the source again before continuing.',
        );
    }
  }

  async reviewAuthoredFacts(id: string, raw: unknown): Promise<IngestionJob> {
    // Own JSON intent before awaiting locks/reads. This is the ordinary store's
    // CAS transaction, not a second worksheet or a mutation of the author import.
    const request = deserializeJob(serializeJob(raw)) as AuthoredFactReviewRequest;
    try {
      validateAuthoredReviewRequest(request);
    } catch (e) {
      throw new SemanticDecisionError(400, (e as Error).message);
    }
    return this.exclusiveSemanticDecision(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      const entry = job.authored_draft_imports?.at(-1);
      if (
        version !== request.expected_job_version ||
        !entry ||
        request.proposal_digest !== entry.proposal_digest ||
        request.expected_snapshot !==
          authoredReviewSnapshot(id, entry, job.authored_fact_reviews ?? [])
      )
        throw new JobStoreConflictError(
          'Authored review changed; reload the current facts and decisions. Unsaved selections have not been recorded.',
        );
      if (
        !['review_ready', 'preparation_failed'].includes(job.state) ||
        job.approval ||
        job.finalization_request ||
        !job.preparation ||
        artifactDigest(job.preparation) !== entry.preparation_digest
      )
        throw new SemanticDecisionError(
          409,
          'This authored source preparation is no longer the active editable review.',
        );
      if (request.decisions.some((d) => d.outcome === 'accept' || d.outcome === 'correct'))
        await this.requireCurrentAttribution(entry.supporting_preparations, entry.proposal);
      let event: AuthoredFactReviewEvent;
      try {
        // The human may correct the interpretation of a retained passage.
        // Replacing the passage itself requires new evidence, never an edit to
        // the interpretation under its old capture and locator.
        const inspected = new Set<string>();
        for (const { fact_id, corrected_fact, outcome } of request.decisions) {
          const original = entry.proposal.draft.facts.find((fact) => fact.id === fact_id);
          if (original && outcome !== 'defer' && !inspected.has(original.source_id)) {
            if (!retainedAuthoredSource(entry, original.source_id))
              throw Error(
                'Original publication unavailable or changed. Reopen the source before deciding.',
              );
            inspected.add(original.source_id);
          }
          if (!corrected_fact) continue;
          if (
            original?.locator.startsWith('visual.v1/') ||
            corrected_fact.locator?.startsWith('visual.v1/')
          )
            throw Error(
              'Review a new visual reading against the original pages before preparing a replacement draft',
            );
          if (
            original?.original.source_literal !== undefined &&
            corrected_fact.original?.source_literal !== original.original.source_literal
          )
            throw Error('A correction cannot replace the retained source literal');
        }
        event = makeAuthoredReviewEvent(
          id,
          entry,
          job.authored_fact_reviews ?? [],
          request,
          this.dependencies.newId?.() ?? randomUUID(),
          this.timestamp(),
        );
      } catch (e) {
        throw new SemanticDecisionError(400, (e as Error).message);
      }
      const updated = {
        ...job,
        updated_at: this.timestamp(),
        authored_fact_reviews: [...(job.authored_fact_reviews ?? []), event],
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }
  async authoredSourceBytes(id: string, proposalDigest: string, sourceId: string) {
    const job = await this.dependencies.store.load(id);
    const entry = job.authored_draft_imports?.find((i) => i.proposal_digest === proposalDigest);
    const retained = entry && retainedAuthoredSource(entry, sourceId);
    if (!retained) throw Error('Exact retained authored source unavailable');
    // Owned bytes from sealed private snapshots; never fetch a live URL or open
    // a browser-selected path. Local review access grants no redistribution right.
    return {
      source: retained.source,
      media_type: retained.body.media_type,
      bytes: new Uint8Array(retained.body.body.bytes),
    };
  }
  /** Source preparation and authoring snapshots are distinct. Any source review
   * or recovery invalidates the active proposal binding, preserving old history.
   * Caller must reload the exact job version; store CAS owns cross-process safety. */
  async previewAuthoredSourceInventory(
    id: string,
    expectedJobVersion: string,
    supportingJobs: readonly AuthoredSupportingJob[] = [],
  ) {
    const { job, version } = await this.readVersionedJob(id);
    if (version !== expectedJobVersion)
      throw new JobStoreConflictError('Authored source inventory snapshot is stale');
    if (!job.preparation) throw Error('Source inventory requires retained preparation');
    const { supporting, comparisons } = await this.authoredSupportingPreparations(
      job,
      supportingJobs,
    );
    return authoredSourceInventory(
      [job.preparation, ...supporting],
      [
        ...(job.authored_draft_imports ?? []).map((entry) => entry.proposal.draft),
        ...comparisons.map(({ draft }) => draft),
      ],
      authoredScopeBasis,
    );
  }

  /** Search the configured job store. The caller starts with only the current
   * job and explicitly chooses which versioned prior scope to bring to review. */
  async discoverSourceComparisons(id: string, expectedJobVersion: string) {
    const { job, version } = await this.readVersionedJob(id);
    if (version !== expectedJobVersion)
      throw new JobStoreConflictError('Source comparison snapshot is stale');
    if (!job.preparation || !['review_ready', 'preparation_failed'].includes(job.state))
      throw Error('Source comparison discovery requires a current retained preparation');
    const store = this.dependencies.store;
    if (!store.listJobIds) throw Error('Job listing is not supported.');
    const captures = currentSourceReviewCaptures(job);
    const candidates = [];
    for (const priorId of [...(await store.listJobIds())].sort()) {
      if (priorId === id) continue;
      const prior = await store.loadVersioned(priorId);
      const candidate = priorSourceReviewCandidate(job, captures, prior);
      if (candidate) candidates.push(candidate);
    }
    return {
      version: 'source-comparison-discovery.v1' as const,
      expected_job_version: version,
      authority: 'comparison_only' as const,
      captures,
      candidates,
    };
  }

  /** Review existing preparation evidence without changing the job or
   * authorizing a fact. Composition uses the same immutable snapshot. */
  async previewPreparedEngineeringRatings(
    id: string,
    expectedJobVersion: string,
  ): Promise<ReturnType<typeof preparedEngineeringRatings>> {
    return preparedEngineeringRatings(await this.editableSourcePreparation(id, expectedJobVersion));
  }

  async composePreparedEngineeringRatings(
    id: string,
    expectedJobVersion: string,
    selected: readonly PreparedRatingSelection[],
  ): Promise<ReturnType<typeof bindPreparedEngineeringRatings>> {
    return bindPreparedEngineeringRatings(
      await this.editableSourcePreparation(id, expectedJobVersion),
      selected,
    );
  }

  async previewPreparedAcNeutralBond(id: string, expectedJobVersion: string) {
    return preparedAcNeutralBond(await this.editableSourcePreparation(id, expectedJobVersion));
  }

  async previewPreparedPvHeadroom(id: string, expectedJobVersion: string) {
    return preparedPvHeadroomEvidence(await this.editableSourcePreparation(id, expectedJobVersion));
  }

  private exclusiveReview<T>(id: string, work: () => Promise<T>) {
    return this.exclusive(id, () => this.guardPublications(id, work));
  }
  private async guardPublications<T>(id: string, work: () => Promise<T>) {
    const store = this.dependencies.store;
    if (!store.withPublicationGuard) return work();
    const job = await store.load(id);
    if (!job.preparation) return work();
    return store.withPublicationGuard(intakeScope(job), work);
  }
  async prepareConsumerDraft(id: string, input: unknown) {
    const request = structuredClone(input);
    return this.guardPublications(id, () => this.selectConsumerDraft(id, request));
  }
  private async selectConsumerDraft(id: string, input: unknown) {
    if (input && typeof input === 'object' && 'protection_revision' in input) {
      if (
        Object.keys(input).length !== 2 ||
        !('expected_job_version' in input) ||
        typeof input.expected_job_version !== 'string' ||
        typeof input.protection_revision !== 'string'
      )
        throw new AuthoredAdmissionError(400, 'Expected an exact contact revision');
      const { job, version } = await this.readVersionedJob(id);
      if (
        version !== input.expected_job_version ||
        job.state !== 'review_ready' ||
        job.approval ||
        job.finalization_request
      )
        throw new JobStoreConflictError('Protection source review is stale or closed');
      const current = preparedProtectionRevisions(
        id,
        job.authored_draft_imports ?? [],
        job.authored_fact_reviews ?? [],
      ).find((r) => r.choice.digest === input.protection_revision);
      if (!current)
        throw new AuthoredAdmissionError(
          400,
          'Review the exact source premises before proposing a contact role',
        );
      return this.importAuthoredDraft(id, version, current.proposal);
    }
    if (!isConsumerDraftRequest(input))
      throw new AuthoredAdmissionError(
        400,
        'Select exact prepared evidence and provide scope and withholding reasons',
      );
    const selection = structuredClone(input);
    const expected = selection.expected_job_version;
    const { job, version } = await this.readVersionedJob(id);
    const preparation = job.preparation;
    if (
      version !== expected ||
      preparation?.status !== 'review_ready' ||
      job.state !== 'review_ready' ||
      job.approval ||
      job.finalization_request
    )
      throw new JobStoreConflictError(
        'Prepared engineering evidence snapshot is stale or no longer editable',
      );
    const request = combinedConsumerSelection(job, selection);
    const related = await this.currentReviewEvidence(job);
    if (related.length) {
      const review = reconciledEngineeringEvidence(
        preparation,
        activePassageReplay(job),
        false,
        related,
      );
      if (
        review.result.decisions.some((d) =>
          d.members.some(
            (m) =>
              (d.disposition === 'withheld' || m.disputes?.length) &&
              m.id &&
              request.rating_ids.includes(m.id),
          ),
        )
      )
        throw new JobStoreConflictError(
          'Conflicting publication evidence. Reload the affected rating before continuing.',
        );
    }
    const replay = activePassageReplay(job);
    const hold = preparedConsumerGroups(preparation, replay).find(
      (group) => group.id === request.group_id,
    )?.retention_hold;
    if (hold) throw new AuthoredAdmissionError(400, hold);
    const inventory = await this.previewAuthoredSourceInventory(id, expected);
    let proposal;
    try {
      proposal = composePreparedConsumerDraft(preparation, request, inventory, replay);
    } catch (error) {
      throw new AuthoredAdmissionError(
        400,
        error instanceof Error ? error.message : 'Invalid rating selection',
      );
    }
    return this.importAuthoredDraft(id, expected, preserveConsumerScope(job, proposal));
  }

  private async editableSourcePreparation(id: string, expectedJobVersion: string) {
    const { job, version } = await this.readVersionedJob(id);
    if (version !== expectedJobVersion)
      throw new JobStoreConflictError('Prepared engineering evidence snapshot is stale');
    if (job.preparation?.status !== 'review_ready' || job.state !== 'review_ready')
      throw Error('Prepared engineering evidence requires an editable preparation');
    return job.preparation;
  }

  private async authoredSupportingPreparations(
    job: IngestionJob,
    supportingJobs: readonly AuthoredSupportingJob[],
  ) {
    const requested = supportingJobs.map((source) => ({ ...source }));
    if (
      new Set(requested.map((s) => s.id)).size !== requested.length ||
      requested.some(
        (s) => s.id === job.id || (s.purpose !== undefined && s.purpose !== 'source_comparison'),
      )
    )
      throw Error('Ambiguous supporting source jobs');
    const supporting: ProductionIngestWorkflowResult[] = [];
    const comparisons: AuthoredScopeComparison[] = [];
    for (const source of requested) {
      const loaded = await this.dependencies.store.loadVersioned(source.id);
      if (loaded.version !== source.version)
        throw new JobStoreConflictError('Supporting source job changed');
      if (source.purpose === 'source_comparison') {
        const prior = loaded.job;
        if (
          !sameSourceComparisonProduct(prior.intake, job.intake) ||
          !prior.authored_draft_imports?.length
        )
          throw Error('Source comparison requires an exact product and retained authored scope');
        for (const entry of prior.authored_draft_imports) {
          const { draft } = entry.proposal;
          comparisons.push({
            job_id: prior.id,
            job_version: loaded.version,
            proposal_digest: entry.proposal_digest,
            draft_digest: artifactDigest(draft),
            draft,
          });
        }
        continue;
      }
      if (
        !loaded.job.preparation ||
        loaded.job.approval ||
        loaded.job.finalization_request ||
        !['review_ready', 'preparation_failed'].includes(loaded.job.state)
      )
        throw Error('Supporting job must retain unapproved source preparation');
      supporting.push(loaded.job.preparation);
    }
    return { supporting, comparisons };
  }

  async previewAuthoredDraft(
    id: string,
    expectedJobVersion: string,
    proposal: unknown,
    supportingJobs: readonly AuthoredSupportingJob[] = [],
  ) {
    proposal = deserializeJob(serializeJob(proposal));
    supportingJobs = deserializeJob(serializeJob(supportingJobs)) as AuthoredSupportingJob[];
    const { job, version } = await this.readVersionedJob(id);
    if (version !== expectedJobVersion)
      throw new JobStoreConflictError('Authored proposal snapshot is stale');
    if (
      !job.preparation ||
      !['review_ready', 'preparation_failed'].includes(job.state) ||
      job.approval ||
      job.finalization_request
    )
      throw Error('Authoring requires an unapproved retained preparation');
    const { supporting, comparisons } = await this.authoredSupportingPreparations(
      job,
      supportingJobs,
    );
    if (
      (proposal as Partial<AuthoredDraftProposal> | null)?.draft?.product?.role_proposal?.protection
    ) {
      if (supportingJobs.length)
        throw Error('A protection interpretation must reuse its accepted source preparations');
      const active = job.authored_draft_imports?.at(-1);
      if (!active || active.preparation_digest !== artifactDigest(job.preparation))
        throw Error('Protection interpretation requires the current retained preparation');
      supporting.push(...active.supporting_preparations);
    }
    const validated = validateAuthoredDraftProposal(proposal, job.preparation, supporting);
    await this.requireCurrentAttribution([job.preparation, ...supporting], validated);
    if (
      comparisons.some(
        ({ draft }) =>
          draft.product.id !== validated.draft.product.id ||
          draft.product.hardware_revision !== validated.draft.product.hardware_revision ||
          draft.product.manufacturer_part_number !==
            validated.draft.product.manufacturer_part_number,
      )
    )
      throw Error('Foreign product revision in authored source comparison');
    // A new import must not borrow a named sibling order code through a
    // matching family/model name. Older imports replay with their original
    // byte and decision checks, independently of this admission guard.
    if (
      supporting.some(
        ({ intake }) =>
          intake.manufacturer_part_number !== undefined &&
          intake.manufacturer_part_number !== validated.draft.product.manufacturer_part_number,
      )
    )
      throw Error('Foreign supporting source job order code');
    const protectionBase = validateProtectionSourceRevision(
      id,
      validated,
      job.authored_draft_imports ?? [],
      job.authored_fact_reviews ?? [],
    );
    const sourceCoverage = authoredDraftCoverage(
      validated,
      job.preparation,
      supporting,
      job.authored_draft_imports,
      authoredScopeBasis,
      comparisons,
    );
    return {
      version: 'authored-draft-preview.v1' as const,
      expected_job_version: version,
      preparation_digest: artifactDigest(job.preparation),
      proposal_digest: artifactDigest(validated),
      proposal: validated,
      authority: 'codex_prepared_unreviewed' as const,
      source_coverage: sourceCoverage,
      source_comparisons: comparisons,
      supporting_preparations: deserializeJob(
        serializeJob(protectionBase ? supporting : [job.preparation, ...supporting]),
      ) as ProductionIngestWorkflowResult[],
    };
  }
  async importAuthoredDraft(
    id: string,
    expectedJobVersion: string,
    proposal: unknown,
    supportingJobs: readonly AuthoredSupportingJob[] = [],
  ) {
    // Submission owns copies before its first await. Caller edits cannot change
    // the saved draft, its idempotency identity, or supporting source selection.
    proposal = deserializeJob(serializeJob(proposal));
    supportingJobs = deserializeJob(serializeJob(supportingJobs)) as AuthoredSupportingJob[];
    return this.exclusiveSemanticDecision(id, async () => {
      const initial = await this.readVersionedJob(id);
      // Exact retry after a successful atomic write is idempotent only while its
      // source preparation is still current. Stale different edits remain 409.
      if (
        initial.job.authored_draft_imports?.some(
          (i) =>
            i.base_job_version === expectedJobVersion &&
            i.proposal_digest === artifactDigest(proposal) &&
            i.preparation_digest === artifactDigest(initial.job.preparation) &&
            sameAuthoredComparisonSelection(i, supportingJobs),
        ) &&
        !initial.job.approval &&
        !initial.job.finalization_request &&
        ['review_ready', 'preparation_failed'].includes(initial.job.state)
      )
        return initial.job;
      const preview = await this.previewAuthoredDraft(
        id,
        expectedJobVersion,
        proposal,
        supportingJobs,
      );
      if (preview.proposal.draft.product.role_proposal && preview.source_coverage.missing.length)
        throw new AuthoredAdmissionError(
          409,
          'Whole-product draft omits retained source assertions: ' +
            preview.source_coverage.missing.join(', '),
        );
      const { job, version } = await this.readVersionedJob(id);
      if (version !== expectedJobVersion)
        throw new JobStoreConflictError('Authored proposal snapshot is stale');
      const existing = job.authored_draft_imports?.find(
        (i) => i.proposal_digest === preview.proposal_digest,
      );
      if (existing) {
        if (!sameAuthoredComparisonSelection(existing, supportingJobs))
          throw new JobStoreConflictError(
            'Authored proposal already has a different comparison scope',
          );
        return job;
      }
      const entry: AuthoredDraftImport = {
        version: 'authored-draft-import.v2',
        proposal: preview.proposal,
        proposal_digest: preview.proposal_digest,
        preparation_digest: preview.preparation_digest,
        base_job_version: expectedJobVersion,
        recorded_at: this.timestamp(),
        authority: 'codex_prepared_unreviewed',
        supporting_preparations: preview.supporting_preparations,
        source_inventory_digest: preview.source_coverage.digest,
        source_inventory_basis: authoredScopeBasis,
        ...(preview.source_comparisons.length
          ? { source_comparisons: preview.source_comparisons }
          : {}),
      };
      const updated = {
        ...job,
        updated_at: this.timestamp(),
        authored_draft_imports: [...(job.authored_draft_imports ?? []), entry],
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }
  private requiresIndependentPerson(job: IngestionJob) {
    return (
      !job.approved_verification ||
      job.approved_verification.policy === 'independent-person' ||
      this.dependencies.verificationPolicy === 'independent-person'
    );
  }

  // This contract is saved in the human approval transaction, before the
  // writer ever sees the proposal. Retain the whole selected projection and
  // the supporting judgments, including exclusions and explicit holds.
  private expectation(
    job: IngestionJob,
    approval: ProductionApproval,
    authored: AuthoredAdmissionRequest | undefined,
    policy: ApprovedVerification['policy'],
  ) {
    const p = job.preparation;
    if (p?.status !== 'review_ready') throw Error('No approved preparation');
    const promotion = authored
      ? promoteAuthoredAdmission(this.authoredAdmissionInput(job, authored), approval)
      : promoteProductionCandidate(approval, p.review_package, p.bridge);
    if (promotion.result.status !== 'success' || !promotion.result.proposal) return undefined;
    const scope = artifactDigest({
      job: job.id,
      policy,
      approval,
      authored: authored ?? null,
      preparation: artifactDigest(p),
      publications: job.publication_reviews ?? [],
      source_reviews: job.authored_fact_reviews ?? [],
      visual: job.visual_reviews ?? [],
      nomination: job.passage_replays?.at(-1)?.packet_digest ?? null,
    });
    return bindApprovedVerification(approval, promotion.result.proposal, scope, policy);
  }
  private async replayExpectation(job: IngestionJob) {
    const binding = job.approved_verification;
    if (!binding || !job.approval || job.preparation?.status !== 'review_ready')
      throw new InterpretationMismatch(['/approval']);
    const entry = job.authored_admission ? job.authored_draft_imports?.at(-1) : undefined;
    await this.requireCurrentAttribution(
      entry?.supporting_preparations ?? [job.preparation],
      entry?.proposal,
    );
    const replay = this.expectation(job, job.approval, job.authored_admission, binding.policy);
    if (!replay) throw new InterpretationMismatch(['/promotion']);
    assertApprovedInterpretation(binding, {
      ...replay.expected,
      verification_status: 'unverified',
    });
    if (artifactDigest(replay) !== artifactDigest(binding))
      throw new InterpretationMismatch(['/approved_scope']);
    const items = visualScope(job, binding.expected);
    if (items.length) {
      // Reopen the reviewed originals. These are machine comparisons with
      // existing source inspection stamps, never a second person's signature.
      const inspected = [...new Set(items.flatMap((x) => x.history.at(-1)!.inspected ?? []))];
      await checkVisualPages(job.preparation, items, inspected);
    }
    return binding;
  }

  private async reconcileAdmission(id: string, root: string) {
    // The write result, job and canonical file are reopened independently.
    // A crash after recording the canonical event is idempotent on recovery.
    const { job, version } = await this.readVersionedJob(id);
    const origin = this.verificationOrigin(job);
    const recorded_at = this.timestamp();
    let outcome: VerificationOutcome;
    try {
      const binding = await this.replayExpectation(job);
      const strict = this.requiresIndependentPerson(job);
      await this.requireUncontested(binding, true);
      const event = await verifyApprovedAdmission(
        root,
        origin,
        binding,
        recorded_at,
        strict,
        job.admission_ticket,
        job.verification_attempts?.filter((x) => x.status === 'verified').at(-1)?.event,
      );
      outcome = event
        ? { status: 'verified', event, recorded_at }
        : { status: 'independent_person_required', recorded_at };
    } catch (e) {
      outcome =
        e instanceof InterpretationMismatch
          ? { status: 'content_mismatch', differences: e.differences, recorded_at }
          : {
              status: 'technical_hold',
              reason:
                'Could not validate the original sources, write destination or canonical receipt. Inspect local storage and locks before retrying.',
              recorded_at,
            };
    }
    const prior = job.verification_attempts ?? [];
    if (
      outcome.status === 'verified' &&
      prior.at(-1)?.event === outcome.event &&
      prior.at(-1)?.status === 'verified'
    )
      return job;
    const updated = { ...job, verification_attempts: [...prior, outcome], updated_at: recorded_at };
    await this.dependencies.store.save(updated, version);
    return updated;
  }
  private verificationOrigin(job: IngestionJob) {
    if (job.state !== 'finalized' || !job.approval || !job.final_result)
      throw new Error(
        'Engineering verification is available only after completed canonical promotion/write.',
      );
    return { job_id: job.id, approval: job.approval, finalization: job.final_result };
  }
  // Always take a fresh membership snapshot. A warm service, a restart and
  // a cached component all follow the same read path. An unavailable member
  // is an error, never evidence that the last contradiction disappeared.
  async currentReviewEvidence(job: IngestionJob) {
    const p = job.preparation;
    if (p?.status !== 'review_ready' || isHistoricalIngestionReview(job)) return [];
    const local = reconciledEngineeringEvidence(p, activePassageReplay(job), true).inventory;
    if (!local.observations.length) return [];
    return this.relatedEvidence(local.product);
  }
  // Cache derived observations only. Membership, file checksums, job
  // validity, authority and all decisions are checked afresh on every read.
  private readonly derived = new Map<string, PublicationInventory[]>();
  // Exact checksummed versions let a long-lived operator skip expensive
  // interpretation of unchanged unrelated records. Bound only the small
  // routing hints. Eviction always falls back to full validation.
  private readonly routing = new Map<string, { version: string; scope: string }>();
  private async relatedEvidence(product: ProductScope) {
    const store = this.dependencies.store;
    if (!store.listJobIds) throw new Error('Current evidence needs an enumerable job store');
    const result: PublicationInventory[] = [];
    const ids = [...(await store.listJobIds())].sort();
    const versions = new Map<string, string>();
    const witnessed = new Set<string>();
    const target = artifactDigest(product);
    for (const id of ids) {
      const prior = this.routing.get(id);
      if (
        prior &&
        prior.scope !== target &&
        store.readVersion &&
        (await store.readVersion(id)) === prior.version
      )
        continue;
      const { job, version } = await store.loadVersioned(id);
      // At most 1,024 short routing entries per service, for interactive fleet
      // reviews. No cached authority, assertion or publication contents.
      if (this.routing.size >= 1024) this.routing.delete(this.routing.keys().next().value!);
      this.routing.set(id, { version, scope: artifactDigest(intakeScope(job)) });
      const p = job.preparation;
      if (
        job.intake.manufacturer !== product.manufacturer ||
        job.intake.product_model !== product.model ||
        (job.intake.manufacturer_part_number ?? null) !== product.part
      )
        continue;
      versions.set(id, version);
      if (store.checkMembership) for (const w of publicationWitnesses(job)) witnessed.add(w);
      const cacheKey = id + ':' + version;
      const cached = this.derived.get(cacheKey);
      if (cached) {
        result.push(...structuredClone(cached));
        continue;
      }
      const local: PublicationInventory[] = [];
      // Reopening a preparation is not a publisher retraction. Keep the
      // earlier witness even if a later extraction loses a restriction.
      for (const entry of [
        ...(job.source_resolution_recovery_history ?? []),
        ...(job.preparation_recovery_history ?? []),
      ]) {
        if (artifactDigest(productScope(entry.preparation)) === artifactDigest(product))
          local.push(await currentPublicationInventory(entry.preparation));
      }
      if (p && artifactDigest(productScope(p)) === artifactDigest(product)) {
        const inventory = await currentPublicationInventory(p, activePassageReplay(job));
        const active = job.authored_draft_imports?.at(-1);
        if (active && job.authored_fact_reviews?.length) {
          const disputes = authoredEvidenceDisputes(active, job.authored_fact_reviews);
          if (disputes.length) inventory.disputes = [...(inventory.disputes ?? []), ...disputes];
        }
        local.push(inventory);
      }
      result.push(...local);
      // Bound the worker cache to 8.2 million serialized UTF-16 units
      // (32 jobs). A tuning budget only. Large records are recomputed.
      if (JSON.stringify(local).length <= 256_000) {
        if (this.derived.size >= 32) this.derived.delete(this.derived.keys().next().value!);
        this.derived.set(cacheKey, structuredClone(local));
      }
    }
    await store.checkMembership?.(product, witnessed);
    for (const [id, version] of versions)
      if (
        (store.readVersion
          ? await store.readVersion(id)
          : (await store.loadVersioned(id)).version) !== version
      )
        throw new JobStoreConflictError('Related publication changed during reconciliation');
    if (artifactDigest([...(await store.listJobIds())].sort()) !== artifactDigest(ids))
      throw new JobStoreConflictError('Publication inventory changed');
    return result;
  }
  async currentEngineeringRecord(input: unknown): Promise<ComponentLibraryRecord> {
    const checked = validateComponentLibraryRecord(input);
    if (!checked.ok) throw new Error('Invalid saved component: ' + checked.errors.join(', '));
    const record = checked.value;
    const draft = record.engineering_profile?.source_specification;
    if (!draft?.facts.some((f) => factObservation(f))) return record;
    const { manufacturer, model, manufacturer_part_number } = draft.product;
    const inventory = await this.relatedEvidence({
      manufacturer,
      model,
      part: manufacturer_part_number ?? null,
    });
    return currentEngineeringRecord(record, inventory);
  }
  private async requireUncontested(binding: ApprovedVerification, automatic = false) {
    const checked = await this.currentEngineeringRecord({
      ...binding.expected,
      verification_status: 'unverified',
    });
    const conflicts = checked.evidence_reconciliation?.holds.filter((h) => h.fact_id !== undefined);
    if (conflicts?.length && !automatic)
      throw new JobStoreConflictError(
        'The selected evidence is disputed. Reload related publications and review the affected facts again.',
      );
    if (conflicts?.length)
      throw new InterpretationMismatch(
        conflicts.map((h) => '/engineering_profile/source_specification/facts/' + h.fact_id),
      );
  }
  async engineeringVerificationPreview(id: string, canonicalRoot: string) {
    const job = await this.dependencies.store.load(id);
    const preview = await readEngineeringVerificationPreview(
      canonicalRoot,
      this.verificationOrigin(job),
    );
    if (job.approved_verification) {
      const binding = await this.replayExpectation(job);
      assertApprovedInterpretation(binding, preview.record);
      const prior = job.verification_attempts?.filter((x) => x.status === 'verified').at(-1)?.event;
      if (
        prior &&
        (!preview.current ||
          (preview.record.engineering_verification_history as { id: string }[]).at(-1)?.id !==
            prior)
      )
        throw new InterpretationMismatch(['/engineering_verification_history']);
      if (preview.current) {
        const events = preview.record.engineering_verification_history as {
          interpretation?: unknown;
          actor?: { identifier: string };
        }[];
        const last = events.at(-1)!;
        if (
          this.requiresIndependentPerson(job)
            ? !last.actor || last.actor.identifier === job.approval?.reviewer_id
            : !last.interpretation ||
              artifactDigest(last.interpretation) !== artifactDigest(binding.interpretation)
        )
          throw Error('Verification event differs from the approved policy or scope');
      }
    }
    const visuals = visualScope(job, preview.record);
    const view = await this.currentEngineeringRecord(preview.record);
    return {
      ...preview,
      ...(view.evidence_reconciliation
        ? { record: { ...preview.record, evidence_reconciliation: view.evidence_reconciliation } }
        : {}),
      ...(visuals.length ? { visuals } : {}),
    };
  }
  async verifyEngineering(
    id: string,
    canonicalRoot: string,
    expectedSnapshot: string,
    operatorLabel: string,
    inspected?: string[],
  ) {
    const stamps = inspected?.slice();
    return this.exclusiveReview(id, async () => {
      const job = await this.dependencies.store.load(id);
      const preview = await readEngineeringVerificationPreview(
        canonicalRoot,
        this.verificationOrigin(job),
      );
      if (!this.requiresIndependentPerson(job))
        throw new JobStoreConflictError(
          'Automatic scope cannot receive a human verification event',
        );
      if (job.approved_verification) {
        if (operatorLabel.trim() === job.approval?.reviewer_id.trim())
          throw Error('Independent verifier required by policy');
        await this.requireUncontested(await this.replayExpectation(job));
      }
      const items = visualScope(job, preview.record);
      if (items.length) {
        if (items.some((i) => i.history.some((h) => h.actor === operatorLabel)))
          throw Error('Independent visual verification required');
        await checkVisualPages(job.preparation!, items, stamps);
      }
      await verifyCanonicalEngineering({
        ...(items.length ? { inspected_visual_locators: items.map((v) => v.locator!) } : {}),
        root: canonicalRoot,
        origin: this.verificationOrigin(job),
        approved: job.approved_verification,
        expected_snapshot: expectedSnapshot,
        operator_label: operatorLabel,
        recorded_at: this.timestamp(),
      });
      if (job.approved_verification) await this.reconcileAdmission(id, canonicalRoot);
      return this.engineeringVerificationPreview(id, canonicalRoot);
    });
  }
  private readonly busy = new Set<string>();
  // This queue reduces same-process contention; durable store CAS is authoritative.
  private readonly decisionTails = new Map<string, Promise<void>>();
  constructor(private readonly dependencies: IngestionRuntimeDependencies) {
    if (
      dependencies.verificationPolicy !== undefined &&
      !['automatic', 'independent-person'].includes(dependencies.verificationPolicy)
    )
      throw Error('Invalid verification policy');
  }

  private timestamp(): string {
    return (this.dependencies.now ?? (() => new Date().toISOString()))();
  }

  private async exclusive<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (this.busy.has(id))
      throw new Error(`Ingestion job ${id} already has an operation in progress.`);
    this.busy.add(id);
    try {
      return await work();
    } finally {
      this.busy.delete(id);
    }
  }

  private async readVersionedJob(id: string) {
    const record = await this.dependencies.store.loadVersioned(id);
    if (isHistoricalIngestionReview(record.job))
      throw new JobStoreConflictError(HISTORICAL_REVIEW_READ_ONLY);
    return record;
  }

  private semanticProposalFacts(
    preparation: ReviewReadyProductionIngest,
    proposalId: string,
    selectedFactIds?: readonly string[],
  ) {
    const proposal = preparation.proposals.find((item) => item.id === proposalId);
    if (!proposal)
      throw new SemanticDecisionError(400, 'The requested semantic proposal is not current.');
    if (proposal.derivation)
      throw new SemanticDecisionError(
        400,
        'Calculated or derived semantic proposals cannot receive human decisions.',
      );
    const factsById = new Map(preparation.qualified_facts.map((fact) => [fact.id, fact]));
    const factsByDigest = new Map(
      preparation.qualified_facts.map((fact) => [artifactDigest(fact), fact]),
    );
    const boundFacts = (proposal.fact_refs ?? []).map((reference) => {
      const fact = factsByDigest.get(reference.digest);
      if (
        reference.kind !== 'qualified_fact' ||
        !reference.reference ||
        !fact ||
        fact.id !== reference.reference ||
        factsById.get(fact.id) !== fact
      )
        throw new Error(
          'The current semantic proposal contains a foreign or stale fact reference.',
        );
      return fact;
    });
    if (!boundFacts.length)
      throw new SemanticDecisionError(
        400,
        'The current semantic proposal has no supporting facts.',
      );
    const selectedIds = selectedFactIds ?? boundFacts.map((fact) => fact.id);
    if (
      !Array.isArray(selectedIds) ||
      selectedIds.length === 0 ||
      new Set(selectedIds).size !== selectedIds.length
    )
      throw new SemanticDecisionError(400, 'Select one or more distinct supporting facts.');
    const boundFactIds = new Set(boundFacts.map((fact) => fact.id));
    const selectedFacts = selectedIds.map((factId) => {
      const fact = factsById.get(factId);
      if (!fact || !boundFactIds.has(factId))
        throw new SemanticDecisionError(
          400,
          `Selected qualified fact '${factId}' does not support this proposal.`,
        );
      return fact;
    });
    return { proposal, boundFacts, selectedFacts };
  }

  private assertSemanticReviewEditable(
    job: IngestionJob,
    expectedReviewSnapshot: string,
  ): ReviewReadyProductionIngest {
    if (isHistoricalIngestionReview(job))
      throw new SemanticDecisionError(409, HISTORICAL_REVIEW_READ_ONLY);
    if (
      job.state !== 'review_ready' ||
      job.preparation?.status !== 'review_ready' ||
      job.approval ||
      job.finalization_request ||
      job.final_result
    )
      throw new SemanticDecisionError(
        409,
        `Semantic decisions are only editable before approval while the job is review_ready (current state: ${job.state}).`,
      );
    const preparation = job.preparation;
    if (expectedReviewSnapshot !== reviewPackageSnapshot(preparation.review_package))
      throw new SemanticDecisionError(409, 'The reviewed package changed; reload before editing.');
    return preparation;
  }

  async discoverSemanticTargets(
    id: string,
    proposalId: string,
    request: SemanticTargetDiscoveryRequest,
  ): Promise<SemanticTargetDiscovery> {
    const job = await this.getJob(id);
    const preparation = this.assertSemanticReviewEditable(job, request.expected_review_snapshot);
    const proposal = preparation.proposals.find((item) => item.id === proposalId);
    if (!proposal)
      throw new SemanticDecisionError(400, 'The requested semantic proposal is not current.');
    if (proposal.derivation) return { proposal_id: proposalId, targets: [] };
    const { selectedFacts } = this.semanticProposalFacts(
      preparation,
      proposalId,
      request.selected_fact_ids,
    );
    return {
      proposal_id: proposalId,
      targets: reviewedSemanticTargetsForFacts(
        selectedFacts,
        preparation.qualified_facts,
        preparation.source_acquisitions,
      ),
    };
  }

  async previewSemanticMapping(
    id: string,
    proposalId: string,
    request: SemanticMapPreviewRequest,
  ): Promise<ReviewedSemanticMappingPreview> {
    const job = await this.getJob(id);
    const preparation = this.assertSemanticReviewEditable(job, request.expected_review_snapshot);
    const { selectedFacts } = this.semanticProposalFacts(
      preparation,
      proposalId,
      request.selected_fact_ids,
    );
    try {
      const preview = previewReviewedSemanticMapping(
        request.target,
        selectedFacts,
        preparation.qualified_facts,
        preparation.source_acquisitions,
        request.source_unit,
      );
      return preview;
    } catch (error) {
      throw new SemanticDecisionError(
        400,
        error instanceof Error ? error.message : 'Semantic mapping preview is invalid.',
      );
    }
  }

  private async exclusiveSemanticDecision<T>(id: string, work: () => Promise<T>): Promise<T> {
    const predecessor = this.decisionTails.get(id) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = predecessor.then(() => gate);
    this.decisionTails.set(id, tail);
    await predecessor;
    try {
      return await this.exclusive(id, work);
    } finally {
      release();
      if (this.decisionTails.get(id) === tail) this.decisionTails.delete(id);
    }
  }

  async createJob(
    intake: ProductIntake,
    reservation?: { readonly id: string; readonly batchId: string; readonly createdAt: string },
  ): Promise<IngestionJob> {
    const issues = validateProductIntake(intake);
    if (issues.length) throw new Error(`Invalid product intake: ${issues.join('; ')}`);
    assertJsonInput(intake);
    const now = reservation?.createdAt ?? this.timestamp();
    const digest = reservation
      ? createHash('sha256').update(serializeJob({ reservation, intake })).digest('hex')
      : undefined;
    const job: IngestionJob = {
      schema_version: '1.0',
      id: reservation?.id ?? (this.dependencies.newId ?? randomUUID)(),
      created_at: now,
      updated_at: now,
      intake,
      ...(digest === undefined ? {} : { batch_creation_digest: digest }),
      state: intake.official_product_uri ? 'created' : 'source_resolution_required',
    };
    serializeJob(job);
    try {
      await this.dependencies.store.create(job);
    } catch (error) {
      if (!reservation || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const existing = await this.getJob(reservation.id);
      if (existing.batch_creation_digest !== digest)
        throw new Error(`Job ${reservation.id} belongs to a different creation request.`);
      return existing;
    }
    return job;
  }

  getJob(id: string): Promise<IngestionJob> {
    return this.dependencies.store.load(id);
  }

  async listJobs(): Promise<readonly IngestionJob[]> {
    if (!this.dependencies.store.listJobIds) throw new Error('Job listing is not supported.');
    const jobs: IngestionJob[] = [];
    for (const id of await this.dependencies.store.listJobIds()) jobs.push(await this.getJob(id));
    return jobs.sort((left, right) =>
      left.updated_at === right.updated_at
        ? left.id < right.id
          ? -1
          : left.id > right.id
            ? 1
            : 0
        : left.updated_at > right.updated_at
          ? -1
          : 1,
    );
  }

  async submitSourceResolutionCandidate(id: string, uri: string): Promise<IngestionJob> {
    return this.exclusive(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (job.state !== 'source_resolution_required' || job.intake.official_product_uri)
        throw new SourceResolutionError(
          409,
          `Cannot submit a source candidate in state ${job.state}.`,
        );
      if (typeof uri !== 'string' || !uri.trim() || uri.length > 4096)
        throw new SourceResolutionError(
          400,
          'Provide a candidate HTTP(S) URL of at most 4096 characters.',
        );
      let attempt: Awaited<ReturnType<typeof captureSourceResolutionCandidate>>;
      try {
        attempt = await captureSourceResolutionCandidate(
          {
            ...(await this.dependencies.preparationRequest(job.intake)),
            intake: job.intake,
          },
          uri.trim(),
          `resolution.${randomUUID()}`,
        );
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.startsWith('Invalid source resolution candidate:')
        )
          throw new SourceResolutionError(400, error.message);
        throw error;
      }
      const updated: IngestionJob = {
        ...job,
        state: 'source_resolution_review',
        updated_at: this.timestamp(),
        source_resolution_attempts: [...(job.source_resolution_attempts ?? []), attempt],
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }

  async decideSourceResolution(
    id: string,
    attemptId: string,
    decision: 'accepted' | 'rejected',
  ): Promise<IngestionJob> {
    return this.exclusive(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (job.state !== 'source_resolution_review' || job.intake.official_product_uri)
        throw new SourceResolutionError(
          409,
          `Cannot review a source candidate in state ${job.state}.`,
        );
      const attempt = job.source_resolution_attempts?.find(
        (item) => item.resolution.attempt_id === attemptId,
      );
      if (!attempt || attempt.resolution.disposition !== 'pending')
        throw new SourceResolutionError(409, 'The requested source attempt is not pending review.');
      if (decision !== 'accepted' && decision !== 'rejected')
        throw new SourceResolutionError(400, 'Unknown source resolution decision.');
      const resolved: SourceResolutionArtifact = {
        ...attempt.resolution,
        disposition: decision,
        review: { reviewed_at: this.timestamp(), method: 'local_operator' },
      };
      if (decision === 'accepted') {
        if (!resolved.final_uri)
          throw new SourceResolutionError(409, 'A final URL is required to accept a source.');
        assertAcceptedSourceResolution(job.intake, resolved);
      }
      const updated: IngestionJob = {
        ...job,
        state: decision === 'accepted' ? 'created' : 'source_resolution_required',
        updated_at: this.timestamp(),
        source_resolution_attempts: job.source_resolution_attempts!.map((item) =>
          item === attempt ? { ...item, resolution: resolved } : item,
        ),
        ...(decision === 'accepted'
          ? {
              ...(job.accepted_source_resolution
                ? {}
                : {
                    accepted_source_resolution: artifactReference(
                      'source_resolution',
                      resolved,
                      resolved.id,
                      resolved.schema_version,
                    ),
                  }),
              active_source_resolution: artifactReference(
                'source_resolution',
                resolved,
                resolved.id,
                resolved.schema_version,
              ),
            }
          : {}),
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }

  async reopenSourceSelection(id: string): Promise<IngestionJob> {
    return this.exclusive(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (!isSourceSelectionRecoveryEligible(job) || !job.preparation)
        throw new SourceResolutionError(
          409,
          'Source selection can only be reopened after an accepted source fails during acquisition.',
        );
      const previousSource = currentSourceResolutionReference(job);
      if (!previousSource)
        throw new SourceResolutionError(409, 'No active accepted source is available to recover.');
      const requestedAt = this.timestamp();
      const updated: IngestionJob = {
        ...job,
        state: 'source_resolution_required',
        updated_at: requestedAt,
        active_source_resolution: undefined,
        preparation: undefined,
        error: undefined,
        source_resolution_recovery_history: [
          ...(job.source_resolution_recovery_history ?? []),
          {
            requested_at: requestedAt,
            method: 'local_operator',
            previous_source_resolution: previousSource,
            preparation: job.preparation,
          },
        ],
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }

  async reopenPreparation(
    id: string,
    expectedReviewSnapshot: string,
    expectedLifecycleSnapshot?: string,
  ): Promise<IngestionJob> {
    return this.exclusive(id, async () => {
      // Recovery archives the exact old preparation. It does not reinterpret
      // it or start capture and still requires the existing lifecycle binding.
      const { job, version } = await this.dependencies.store.loadVersioned(id);
      if (
        (!isPreparationRecoveryEligible(job) && !isResumedPreparationRecoveryEligible(job)) ||
        job.preparation?.status !== 'review_ready' ||
        reviewPackageSnapshot(job.preparation.review_package) !== expectedReviewSnapshot ||
        (expectedLifecycleSnapshot !== undefined &&
          expectedLifecycleSnapshot !== productReviewLifecycleSnapshot(job)) ||
        (isResumedPreparationRecoveryEligible(job) && !expectedLifecycleSnapshot)
      )
        throw new PreparationRecoveryError(
          'Only the current empty review or explicitly resumed review can be reopened for preparation.',
        );
      const requestedAt = this.timestamp();
      const updated: IngestionJob = {
        ...job,
        state: 'created',
        updated_at: requestedAt,
        preparation: undefined,
        error: undefined,
        human_adjudication_original: undefined,
        human_adjudications: undefined,
        preparation_recovery_history: [
          ...(job.preparation_recovery_history ?? []),
          {
            requested_at: requestedAt,
            method: 'local_operator',
            previous_review_snapshot: expectedReviewSnapshot,
            preparation: job.preparation,
            ...(job.human_adjudication_original
              ? {
                  human_adjudication_original: job.human_adjudication_original,
                  human_adjudications: job.human_adjudications,
                }
              : {}),
          },
        ],
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }

  async prepareJob(id: string): Promise<IngestionJob> {
    return this.exclusive(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (job.state !== 'created') throw new Error(`Cannot prepare job in state ${job.state}.`);
      const sourceReference = currentSourceResolutionReference(job);
      const resolution = acceptedResolutionForReference(job, sourceReference);
      if (!job.intake.official_product_uri) {
        if (!resolution)
          throw new SourceResolutionError(409, 'Accept a source resolution before preparation.');
        assertAcceptedSourceResolution(job.intake, resolution);
      }
      const preparingJob: IngestionJob = {
        ...job,
        state: 'preparing',
        updated_at: this.timestamp(),
      };
      const currentVersion = await this.dependencies.store.save(preparingJob, version);
      let preparation: ProductionIngestWorkflowResult;
      try {
        const reviewedPublisherCatalog = await this.dependencies.loadReviewedPublisherCatalog?.();
        preparation = await (this.dependencies.prepare ?? prepareProductionIngestReview)({
          ...(await this.dependencies.preparationRequest(job.intake)),
          intake: job.intake,
          ...(reviewedPublisherCatalog
            ? { reviewed_publisher_catalog: reviewedPublisherCatalog }
            : {}),
          ...(resolution ? { source_resolution: resolution } : {}),
        });
      } catch (error) {
        const updated: IngestionJob = {
          ...preparingJob,
          state: 'preparation_failed',
          updated_at: this.timestamp(),
          error: { operation: 'prepare', message: String(error) },
        };
        await this.dependencies.store.save(updated, currentVersion);
        return updated;
      }
      const updated: IngestionJob = {
        ...preparingJob,
        state: preparation.status,
        preparation,
        updated_at: this.timestamp(),
      };
      await this.dependencies.store.save(updated, currentVersion);
      return updated;
    });
  }

  private authoredAdmissionInput(job: IngestionJob, request: AuthoredAdmissionRequest) {
    const entry = job.authored_draft_imports?.at(-1);
    if (!entry || job.preparation?.status !== 'review_ready')
      throw new AuthoredAdmissionError(409, 'No active prepared authored attachment');
    if (job.preparation.source_resolution)
      assertAcceptedSourceResolution(job.preparation.intake, job.preparation.source_resolution);
    return {
      jobId: job.id,
      preparation: job.preparation,
      entry,
      imports: job.authored_draft_imports!,
      history: job.authored_fact_reviews ?? [],
      request,
    };
  }

  async previewAuthoredProductAdmission(
    id: string,
    selection: unknown,
    catalogContext?: PromotionCatalogContext,
  ) {
    const request = deserializeJob(serializeJob(selection));
    assertAuthoredAdmissionRequest(request);
    const { job, version } = await this.readVersionedJob(id);
    if (version !== request.expected_job_version)
      throw new JobStoreConflictError('Authored admission job version is stale');
    if (job.state !== 'review_ready' || job.approval || job.finalization_request)
      throw Error('Authored admission preview requires an unapproved review-ready job');
    const current = job.authored_draft_imports?.at(-1);
    if (current)
      await this.requireCurrentAttribution(current.supporting_preparations, current.proposal);
    return previewAuthoredAdmission(
      this.authoredAdmissionInput(job, {
        ...request,
        fact_usage_basis: 'selected-engineering-facts.v1',
      }),
      catalogContext,
    );
  }

  async submitApproval(
    id: string,
    approval: ProductionApproval,
    deferral?: DeferReviewRequest,
    authoredSelection?: AuthoredAdmissionRequest,
    catalogContext?: PromotionCatalogContext,
  ): Promise<IngestionJob> {
    const authored =
      authoredSelection === undefined ? undefined : structuredClone(authoredSelection);
    approval = structuredClone(approval);
    return this.exclusiveReview(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (job.state !== 'review_ready' || job.preparation?.status !== 'review_ready')
        throw new Error(`Cannot approve job in state ${job.state}.`);
      const issues = validateProductionApproval(approval);
      if (issues.length) throw new Error(`Invalid production approval: ${issues.join('; ')}`);
      if (approval.decision === 'approved') {
        const entry = authored ? job.authored_draft_imports?.at(-1) : undefined;
        await this.requireCurrentAttribution(
          entry?.supporting_preparations ?? [job.preparation],
          entry?.proposal,
        );
      }
      if (authored) {
        assertAuthoredAdmissionRequest(authored);
        authored.fact_usage_basis = 'selected-engineering-facts.v1';
        if (authored.expected_job_version !== version)
          throw new JobStoreConflictError('Authored admission job version is stale');
        if (approval.decision !== 'approved' || deferral)
          throw Error('Authored admission requires an explicit product approval');
        const promotion = promoteAuthoredAdmission(
          this.authoredAdmissionInput(job, authored),
          approval,
          catalogContext,
        );
        if (promotion.result.status !== 'success')
          throw Error(
            'Authored product promotion is blocked: ' +
              promotion.result.issues.map((i) => i.message).join('; '),
          );
      } else if (!approvalMatchesReviewPackage(approval, job.preparation.review_package))
        throw new Error('Production approval does not match the exact review package.');
      if (approval.decision === 'deferred') {
        if (!approval.reviewed_decisions?.some((rationale) => rationale.trim()))
          throw new ProductReviewLifecycleError(400, 'Deferral requires a human rationale.');
        if (
          !deferral ||
          deferral.expected_lifecycle_snapshot !== productReviewLifecycleSnapshot(job)
        )
          throw new ProductReviewLifecycleError(
            409,
            'The product-review lifecycle changed; reload before deferring.',
          );
        if (deferral.reason !== undefined && !DEFER_REASONS.includes(deferral.reason))
          throw new ProductReviewLifecycleError(400, 'Unknown deferral reason.');
      }
      if (approval.decision === 'approved' && !authored)
        productionApprovalToPromotionReview(
          approval,
          job.preparation.review_package,
          job.preparation.bridge,
        );
      if (approval.decision === 'approved' && !authored) {
        // Imports are review attachments, not ordinary adjudicated candidate
        // support. Never approve an older automatic candidate as though it
        // included these new meanings. Human source/candidate integration is a
        // distinct explicit action; no imported proposal grants that authority.
        if (
          job.authored_draft_imports?.some(
            (i) => i.preparation_digest === artifactDigest(job.preparation),
          )
        )
          throw new SemanticReviewIncompleteError(['unreviewed_authored_draft_proposal']);
        // Evaluate the review artifacts loaded with this CAS version; the caller cannot assert
        // completion, and no transition is saved unless these current bindings pass.
        const completion = evaluateSemanticReviewCompletion(
          job.preparation.proposals,
          job.preparation.bridge.reviewed_semantic_interpretation,
        );
        if (!completion.complete)
          throw new SemanticReviewIncompleteError(
            completion.required_dispositions.map((requirement) => requirement.proposal_id),
          );
      }
      const binding =
        approval.decision === 'approved'
          ? this.expectation(
              job,
              approval,
              authored,
              this.dependencies.verificationPolicy ?? 'automatic',
            )
          : undefined;
      if (binding) await this.requireUncontested(binding);
      const updated: IngestionJob = {
        ...job,
        ...(binding ? { approved_verification: binding } : {}),
        state:
          approval.decision === 'approved'
            ? 'approved'
            : approval.decision === 'rejected'
              ? 'review_rejected'
              : 'review_deferred',
        approval,
        ...(authored ? { authored_admission: authored } : {}),
        ...(approval.decision === 'deferred'
          ? {
              product_review_history: [
                ...(job.product_review_history ?? []),
                {
                  action: 'deferred' as const,
                  revision: (job.product_review_history?.length ?? 0) + 1,
                  approval,
                  ...(deferral?.reason ? { reason: deferral.reason } : {}),
                },
              ],
            }
          : {}),
        updated_at: this.timestamp(),
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }

  async resumeDeferredReview(id: string, request: ResumeReviewRequest): Promise<IngestionJob> {
    return this.exclusive(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (
        job.state !== 'review_deferred' ||
        job.approval?.decision !== 'deferred' ||
        job.preparation?.status !== 'review_ready' ||
        job.finalization_request ||
        job.final_result ||
        !approvalMatchesReviewPackage(job.approval, job.preparation.review_package) ||
        request.expected_lifecycle_snapshot !== productReviewLifecycleSnapshot(job)
      )
        throw new ProductReviewLifecycleError(
          409,
          'Only the current deferred review may be explicitly resumed.',
        );
      if (typeof request.actor_label !== 'string' || !request.actor_label.trim())
        throw new ProductReviewLifecycleError(400, 'An operator label is required.');
      // Older terminal-defer records have no event stream. Preserve their exact
      // bound decision as the baseline, without inventing a reason or rationale.
      const history: readonly ProductReviewEvent[] = job.product_review_history?.length
        ? job.product_review_history
        : [{ action: 'deferred', revision: 1, approval: job.approval }];
      const recordedAt = this.timestamp();
      const updated: IngestionJob = {
        ...job,
        state: 'review_ready',
        approval: undefined,
        updated_at: recordedAt,
        product_review_history: [
          ...history,
          {
            action: 'resumed',
            revision: history.length + 1,
            recorded_at: recordedAt,
            actor_label: request.actor_label.trim(),
            review_snapshot: reviewPackageSnapshot(job.preparation.review_package),
            preparation_history_count: job.preparation_recovery_history?.length ?? 0,
          },
        ],
      };
      await this.dependencies.store.save(updated, version);
      return updated;
    });
  }

  async recordSemanticDecision(
    id: string,
    request: SemanticDecisionRequest,
  ): Promise<IngestionJob> {
    return this.exclusiveSemanticDecision(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      const preparation = this.assertSemanticReviewEditable(job, request.expected_review_snapshot);
      if (typeof request.actor_label !== 'string' || !request.actor_label.trim())
        throw new SemanticDecisionError(400, 'An operator label is required.');

      const { proposal, boundFacts, selectedFacts } = this.semanticProposalFacts(
        preparation,
        request.proposal_id,
        request.selected_fact_ids,
      );

      const decisions: readonly ReviewedSemanticDecision[] =
        preparation.bridge.reviewed_semantic_decisions ?? [];
      const history = decisions
        .filter((decision) => decision.proposal_ref.reference === proposal.id)
        .sort((left, right) => left.revision - right.revision);
      const previous = history[history.length - 1];
      const recordedAt = this.timestamp();
      const decision: ReviewedSemanticDecision = {
        schema_version: PRODUCTION_SCHEMA_VERSION,
        artifact_kind: 'reviewed_semantic_decision',
        id: `reviewed-semantic-decision.${randomUUID()}`,
        revision: history.length + 1,
        ...(previous
          ? {
              previous_decision: artifactReference(
                'reviewed_semantic_decision',
                previous,
                previous.id,
                previous.schema_version,
              ),
            }
          : {}),
        proposal_ref: artifactReference(
          'semantic_proposal',
          proposal,
          proposal.id,
          proposal.schema_version,
        ),
        fact_refs: boundFacts.map((fact) =>
          artifactReference('qualified_fact', fact, fact.id, fact.schema_version),
        ),
        selected_fact_refs: selectedFacts.map((fact) =>
          artifactReference('qualified_fact', fact, fact.id, fact.schema_version),
        ),
        input_snapshot: reviewedSemanticInputSnapshot({
          intake: preparation.intake,
          source_acquisitions: preparation.source_acquisitions,
          facts: preparation.qualified_facts,
          reconciliation: preparation.reconciliation,
          proposals: preparation.proposals,
        }),
        outcome: request.outcome,
        actor: { kind: 'operator_label', identifier: request.actor_label.trim() },
        recorded_at: recordedAt,
        validation_policy_version: REVIEWED_SEMANTIC_POLICY_VERSION,
        ...(request.outcome === 'map'
          ? {
              target: request.target,
              normalized_value: request.normalized_value,
              ...(request.normalized_unit ? { normalized_unit: request.normalized_unit } : {}),
              ...(request.source_unit ? { source_unit: request.source_unit } : {}),
              rationale: request.rationale,
            }
          : {}),
        ...(request.outcome === 'schema_gap'
          ? { schema_gap: request.schema_gap, rationale: request.rationale }
          : {}),
        ...(request.outcome === 'reject' || request.outcome === 'not_applicable'
          ? { rationale: request.rationale }
          : {}),
        ...(request.outcome === 'evidence_only' || request.outcome === 'unresolved'
          ? request.rationale
            ? { rationale: request.rationale }
            : {}
          : {}),
      };
      const decisionIssues = validateReviewedSemanticDecision(decision);
      if (decisionIssues.length) throw new SemanticDecisionError(400, decisionIssues.join('; '));
      const nextDecisions = [...decisions, decision];
      const bridgeInput = {
        document_extractions: preparation.document_extractions,
        preparation_revision: preparation.preparation_revision,
        intake: preparation.intake,
        captures: preparation.captures,
        source_acquisitions: preparation.source_acquisitions,
        facts: preparation.qualified_facts,
        reconciliation: preparation.reconciliation,
        proposals: preparation.proposals,
        reviewed_semantic_decisions: nextDecisions,
      };
      let bridge: ReturnType<typeof buildProductionProductCandidate>;
      if (request.outcome === 'map') {
        try {
          bridge = buildProductionProductCandidate(bridgeInput);
        } catch (error) {
          // Map input is accepted only when deterministic replay can normalize retained evidence.
          throw new SemanticDecisionError(
            400,
            error instanceof Error ? error.message : 'Semantic decision is invalid.',
          );
        }
      } else {
        bridge = buildProductionProductCandidate(bridgeInput);
      }
      const review_package = buildProductionReviewPackage({
        intake: preparation.intake,
        ...(preparation.source_resolution
          ? { source_resolution: preparation.source_resolution }
          : {}),
        reconciliation: preparation.reconciliation,
        bridge,
      });
      const changedArtifacts = [decision, review_package];
      const schemaIssues = changedArtifacts.flatMap((artifact) =>
        validateProductionArtifactSchema(artifact).map(
          (issue) => `${artifact.artifact_kind}: ${issue}`,
        ),
      );
      if (schemaIssues.length)
        throw new Error(
          `Rebuilt semantic review artifacts are invalid: ${schemaIssues.join('; ')}`,
        );

      const updated: IngestionJob = {
        ...job,
        preparation: { ...preparation, bridge, review_package },
        updated_at: recordedAt,
      };
      try {
        await this.dependencies.store.save(updated, version);
      } catch (error) {
        if (error instanceof JobStoreConflictError)
          throw new SemanticDecisionError(409, error.message);
        throw error;
      }
      return updated;
    });
  }

  async previewHumanAdjudication(
    id: string,
    request: {
      expected_review_snapshot: string;
      actor_label: string;
      intent: HumanAdjudicationIntent;
    },
  ) {
    const job = await this.getJob(id);
    const preparation = this.assertSemanticReviewEditable(job, request.expected_review_snapshot);
    try {
      const event = createHumanSourceEvent(
        preparation,
        job.human_adjudications ?? [],
        previewIntent(request.intent),
        request.actor_label,
        'human-adjudication.preview',
        this.timestamp(),
        request.expected_review_snapshot,
      );
      const next = rebuildHumanPreparation(
        job.human_adjudication_original ?? preparation,
        [...(job.human_adjudications ?? []), event],
        preparation.bridge.reviewed_semantic_decisions,
        () => `reviewed-semantic-decision.${randomUUID()}`,
        this.timestamp(),
      );
      return {
        version: 'human-adjudication.v1' as const,
        input_digest: artifactDigest(request.intent),
        disposition: request.intent.disposition,
        assertions: event.facts.map((f) => ({
          id: f.id,
          label: f.metadata.source_label,
          source_value: f.metadata.raw_value,
          source_unit: f.metadata.source_unit,
          mapping: f.human_source?.statement.mapping,
          projected: next.proposals.some(
            (proposal) =>
              proposal.fact_refs?.some((ref) => ref.reference === f.id) &&
              next.bridge.projected_proposal_ids.includes(proposal.id),
          ),
          restriction_reasons: next.bridge.non_projected
            .filter((diagnostic) =>
              next.proposals.some(
                (proposal) =>
                  proposal.id === diagnostic.proposal_id &&
                  proposal.fact_refs?.some((ref) => ref.reference === f.id),
              ),
            )
            .map((diagnostic) => diagnostic.reason),
          ...(f.human_source?.statement.mapping
            ? (() => {
                const result = previewHumanMapping(f, f.human_source!.statement.mapping!);
                return {
                  normalized_value: result.normalized_value,
                  normalized_unit: result.normalized_unit,
                  qualified_value: result.qualified_value,
                };
              })()
            : {}),
        })),
        candidate: next.bridge.candidate?.component_data,
        non_projected: next.bridge.non_projected,
      };
    } catch (error) {
      throw new SemanticDecisionError(
        400,
        error instanceof Error ? error.message : 'Source correction could not be validated.',
      );
    }
  }

  async humanEvidence(
    id: string,
    request: {
      expected_review_snapshot: string;
      document_id: string;
      offset: number;
      query?: string;
      review_questions_only?: boolean;
    },
  ) {
    const job = await this.getJob(id);
    const preparation = this.assertSemanticReviewEditable(job, request.expected_review_snapshot);
    const document = preparation.document_extractions.find((d) => d.id === request.document_id);
    if (!document || !Number.isSafeInteger(request.offset) || request.offset < 0)
      throw new SemanticDecisionError(400, 'Choose a retained document and valid evidence page.');
    if (
      request.review_questions_only !== undefined &&
      typeof request.review_questions_only !== 'boolean'
    )
      throw new SemanticDecisionError(400, 'Choose a valid source review filter.');
    const capture = preparation.captures.find(
      (item) => artifactDigest(item) === document.source_capture.digest,
    );
    const documentDigest = artifactDigest(document);
    const locatedFacts = new Map<string, string[]>();
    for (const fact of preparation.qualified_facts) {
      if (fact.document_extraction?.digest !== documentDigest) continue;
      for (const evidence of fact.evidence ?? []) {
        const path = evidence.locator?.path;
        if (evidence.role !== 'value' || !path) continue;
        const ids = locatedFacts.get(path) ?? [];
        if (!ids.includes(fact.id)) ids.push(fact.id);
        locatedFacts.set(path, ids);
      }
    }
    const entries = document.blocks.flatMap((block) => [
      ...(block.content
        ? [
            {
              document_id: document.id,
              block_id: block.id,
              text: block.content,
              kind: block.kind,
              locator: block.locator,
            },
          ]
        : []),
      ...(block.cells ?? []).map((cell) => ({
        document_id: document.id,
        block_id: block.id,
        cell_id: `${cell.row}:${cell.column}`,
        text: cell.value,
        kind: cell.kind,
        locator: cell.source_location,
      })),
    ]);
    // Fifty entries is a presentation page, not an evidence/extraction quota. All
    // retained entries remain reachable, and long text is never truncated here.
    const pageSize = 50;
    if (request.query !== undefined && typeof request.query !== 'string')
      throw new SemanticDecisionError(400, 'Source search must be text.');
    const terms = (request.query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matching = entries.filter((entry) => {
      const searchable =
        `${entry.text} ${entry.kind} ${JSON.stringify(entry.locator)}`.toLowerCase();
      return (
        terms.every((term) => searchable.includes(term)) &&
        (!request.review_questions_only || sourceReviewQuestions(entry.kind, entry.text).length > 0)
      );
    });
    return {
      document_id: document.id,
      publication: capture && {
        uri: capture.final_uri ?? capture.requested_uri,
        content_digest: capture.content_digest,
        retrieved_at: capture.retrieved_at,
        revision: capture.document_revision,
      },
      document_total: entries.length,
      total: matching.length,
      offset: request.offset,
      next_offset:
        request.offset + pageSize < matching.length ? request.offset + pageSize : undefined,
      entries: matching.slice(request.offset, request.offset + pageSize).map((entry) => ({
        ...entry,
        review_questions: sourceReviewQuestions(entry.kind, entry.text),
        qualified_fact_ids: locatedFacts.get(entry.locator.path ?? '') ?? [],
      })),
    };
  }

  async humanProperties(
    id: string,
    request: {
      expected_review_snapshot: string;
      actor_label: string;
      intent: HumanAdjudicationIntent;
      statement_index: number;
      representation?: HumanDiscoveryRepresentation;
    },
  ) {
    const job = await this.getJob(id);
    const preparation = this.assertSemanticReviewEditable(job, request.expected_review_snapshot);
    try {
      const statement = request.intent.statements[request.statement_index];
      const mapping = statement?.mapping ?? request.representation;
      if (
        !statement ||
        !mapping ||
        (request.representation && !isHumanDiscoveryRepresentation(request.representation))
      )
        throw new Error('Choose the engineering representation and provide its source context.');
      const sourceIntent = {
        ...previewIntent(request.intent),
        statements: request.intent.statements.map((s) => ({ ...s, mapping: undefined })),
      };
      // Undefined members are absent from the transport JSON, not invented source values.
      const detached = JSON.parse(JSON.stringify(sourceIntent)) as HumanAdjudicationIntent;
      const event = createHumanSourceEvent(
        preparation,
        job.human_adjudications ?? [],
        detached,
        request.actor_label,
        'human-adjudication.discovery',
        this.timestamp(),
        request.expected_review_snapshot,
      );
      const fact = event.facts[request.statement_index];
      if (!fact) throw new Error('Draft corrections have no engineering eligibility.');
      const fields =
        mapping.kind === 'engineering_profile_fact'
          ? ['engineering_profile']
          : mapping.kind === 'component_structure'
            ? ['component_structure']
            : mapping.kind === 'scalar'
              ? productionSemanticFieldDescriptors().map((d) => d.canonical_field)
              : mapping.kind === 'source_rating'
                ? [...new Set(genericSemanticRules.map((r) => r.target))]
                : [
                    'electrical.input_voltage_range_v',
                    'electrical.power_consumption_w',
                    'dimensions_mm',
                  ];
      const targets = fields.flatMap((target) => {
        try {
          const intent = { ...mapping, target } as HumanMappingIntent;
          const corrected = humanStatementFact({
            ...fact.human_source!,
            statement: { ...fact.human_source!.statement, mapping: intent },
          });
          const preview = previewHumanMapping(corrected, intent, true);
          return [
            {
              canonical_field: target,
              value_shapes: ['number', 'object'] as const,
              dimension: resolveUnit(preview.normalized_unit)?.dimension ?? 'structured',
              unit: preview.normalized_unit,
              allows_unit_conversion:
                mapping.kind !== 'engineering_profile_fact' &&
                mapping.kind !== 'component_structure',
              human_adjudication:
                mapping.kind === 'scalar' ? ('source_fact' as const) : ('qualified_only' as const),
              normalizer_version:
                mapping.kind === 'engineering_profile_fact'
                  ? profileAdjudicationVersion(mapping.quantity)
                  : 'human-adjudication.v1',
            },
          ];
        } catch {
          return [];
        }
      });
      return { proposal_id: request.intent.group_id, targets };
    } catch (error) {
      throw new SemanticDecisionError(
        400,
        error instanceof Error ? error.message : 'Evidence eligibility could not be established.',
      );
    }
  }

  async recordHumanAdjudication(
    id: string,
    request: {
      expected_review_snapshot: string;
      actor_label: string;
      intent: HumanAdjudicationIntent;
    },
  ): Promise<IngestionJob> {
    return this.exclusiveSemanticDecision(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      const preparation = this.assertSemanticReviewEditable(job, request.expected_review_snapshot);
      const recordedAt = this.timestamp();
      let updated: IngestionJob;
      try {
        const event = createHumanSourceEvent(
          preparation,
          job.human_adjudications ?? [],
          request.intent,
          request.actor_label,
          `human-adjudication.${randomUUID()}`,
          recordedAt,
          request.expected_review_snapshot,
        );
        const history = [...(job.human_adjudications ?? []), event];
        const original = job.human_adjudication_original ?? preparation;
        const next =
          request.intent.disposition === 'draft'
            ? preparation
            : rebuildHumanPreparation(
                original,
                history,
                preparation.bridge.reviewed_semantic_decisions,
                () => `reviewed-semantic-decision.${randomUUID()}`,
                recordedAt,
              );
        updated = {
          ...job,
          human_adjudication_original: original,
          human_adjudications: history,
          preparation: next,
          updated_at: recordedAt,
        };
      } catch (error) {
        throw new SemanticDecisionError(
          400,
          error instanceof Error ? error.message : 'Source correction is invalid.',
        );
      }
      try {
        await this.dependencies.store.save(updated, version);
      } catch (error) {
        if (error instanceof JobStoreConflictError)
          throw new SemanticDecisionError(409, error.message);
        throw error;
      }
      return updated;
    });
  }

  async finalizeJob(
    id: string,
    writeRequest: Omit<CanonicalWriteRequest, 'promotion'>,
    catalogContext?: PromotionCatalogContext,
  ): Promise<IngestionJob> {
    return this.exclusiveReview(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      if (job.state !== 'approved' || job.preparation?.status !== 'review_ready' || !job.approval)
        throw new Error(`Cannot finalize job in state ${job.state}.`);
      // Reconstruct and validate before consuming the one-shot finalization. The
      // approval's old CAS was checked when it was saved. The new CAS below
      // protects finalization and the proposal/history snapshots still bind replay.
      const entry = job.authored_admission ? job.authored_draft_imports?.at(-1) : undefined;
      await this.requireCurrentAttribution(
        entry?.supporting_preparations ?? [job.preparation],
        entry?.proposal,
      );
      const authored = job.authored_admission
        ? promoteAuthoredAdmission(
            this.authoredAdmissionInput(job, job.authored_admission),
            job.approval,
            catalogContext,
          )
        : undefined;
      if (authored && authored.result.status !== 'success')
        throw Error('Authored promotion no longer passes finalization checks');
      // Validate and detach the attempt before persisting or invoking any writer.
      const finalization_request = deserializeJob(
        serializeJob({
          requested_at: this.timestamp(),
          write_request: writeRequest,
          ...(catalogContext === undefined ? {} : { catalog_context: catalogContext }),
        }),
      ) as FinalizationRequest;
      if (job.approved_verification)
        await this.requireUncontested(await this.replayExpectation(job));
      const finalizingJob: IngestionJob = {
        ...job,
        state: 'finalizing',
        finalization_request,
        ...(job.approved_verification &&
        finalization_request.write_request.write === true &&
        !this.dependencies.finalize
          ? { admission_ticket: randomUUID() }
          : {}),
        updated_at: this.timestamp(),
      };
      const finalizingVersion = await this.dependencies.store.save(finalizingJob, version);
      return this.finishAdmission(finalizingJob, finalizingVersion, authored);
    });
  }
  // Recovery accepts no replacement scope, identity, destination or new
  // authority. Only a previously authorized create or its receipt is replayed.
  async recoverAdmission(id: string, root: string): Promise<IngestionJob> {
    return this.exclusiveReview(id, async () => {
      const { job, version } = await this.readVersionedJob(id);
      const req = job.finalization_request;
      if (
        !job.approved_verification ||
        !req ||
        !req.write_request.write ||
        req.write_request.overwrite ||
        resolve(root) !== resolve(req.write_request.destinationRoot)
      )
        throw new JobStoreConflictError('No matching authorized write to recover');
      if (job.state === 'finalized' && job.final_result?.write_result.status === 'written') {
        return this.reconcileAdmission(id, root);
      }
      if (
        !job.admission_ticket ||
        !job.approval ||
        !(
          ['finalizing', 'finalization_failed'].includes(job.state) ||
          (job.state === 'finalized' &&
            job.final_result?.write_result.issues.some((x) => x.code === 'write_failed'))
        )
      )
        throw new JobStoreConflictError('No interrupted admission to recover');
      await this.requireUncontested(await this.replayExpectation(job));
      const authored = job.authored_admission
        ? promoteAuthoredAdmission(
            this.authoredAdmissionInput(job, job.authored_admission),
            job.approval,
            req.catalog_context,
          )
        : undefined;
      const retry: IngestionJob = {
        ...job,
        state: 'finalizing',
        error: undefined,
        final_result: undefined,
        updated_at: this.timestamp(),
      };
      const locked = await this.dependencies.store.save(retry, version);
      return this.finishAdmission(retry, locked, authored);
    });
  }
  private async finishAdmission(
    finalizingJob: IngestionJob,
    finalizingVersion: string,
    authored: ReturnType<typeof promoteAuthoredAdmission> | undefined,
  ) {
    const job = finalizingJob,
      finalization_request = job.finalization_request!;
    let final_result: ProductionIngestFinalizeResult;
    try {
      final_result = authored
        ? {
            promotion: authored,
            write_result: await writeProductionPromotion(
              authored,
              finalization_request.write_request,
              finalizingJob.admission_ticket,
            ),
          }
        : await (this.dependencies.finalize ?? finalizeProductionIngest)(
            job.preparation as ReviewReadyProductionIngest,
            job.approval!,
            finalization_request.write_request,
            finalization_request.catalog_context,
            ...(this.dependencies.finalize || !finalizingJob.admission_ticket
              ? []
              : ([finalizingJob.admission_ticket] as const)),
          );
    } catch (error) {
      const updated: IngestionJob = {
        ...finalizingJob,
        state: 'finalization_failed',
        finalization_request,
        updated_at: this.timestamp(),
        error: { operation: 'finalize', message: String(error) },
      };
      await this.dependencies.store.save(updated, finalizingVersion);
      return updated;
    }
    const updated: IngestionJob = {
      ...finalizingJob,
      state: 'finalized',
      finalization_request,
      final_result,
      updated_at: this.timestamp(),
    };
    await this.dependencies.store.save(updated, finalizingVersion);
    if (updated.approved_verification && final_result.write_result.status === 'written') {
      return this.reconcileAdmission(
        updated.id,
        finalization_request.write_request.destinationRoot,
      );
    }
    return updated;
  }
}
