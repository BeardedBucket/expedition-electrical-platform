import { assertActiveStorage, type ProductScope } from '@expedition/ingestion';
import { createHash, randomUUID } from 'node:crypto';
import {
  extendsDiscovery,
  validateVisualHistory,
  promoteAuthoredAdmission,
  validateAuthoredImports,
  validateAuthoredReviewHistory,
  validateProtectionSourceRevision,
} from '@expedition/ingestion';
import { mkdir, open, readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { deserializeJob, serializeJob } from './codec.js';
import { rebuildHumanPreparation } from './human-review.js';
import { validatePublicationHistory, validatePublicationTransition } from './publication-review.js';
import type { IngestionJob } from './job-service.js';
import { publishNewRecord, replaceJobRecord } from './file-replacement.js';
import { isPreparationRecoveryEligible } from './preparation-recovery.js';
import { DEFER_REASONS, isResumedPreparationRecoveryEligible } from './product-review-lifecycle.js';
import {
  HISTORICAL_REVIEW_READ_ONLY,
  isHistoricalIngestionReview,
  validStoredReview,
} from './review-compatibility.js';
import {
  artifactDigest,
  assertAcceptedSourceResolution,
  validateProductIntake,
  validateProductionArtifactSchema,
  reviewPackageSnapshot,
  validateProductionApproval,
  approvalMatchesReviewPackage,
  type ReviewedSemanticDecision,
  validateHumanAdjudicationIntent,
  replayHumanSourceFacts,
  type HumanAdjudicationEvent,
  type ReviewReadyProductionIngest,
} from '@expedition/ingestion';

export interface IngestionJobStore {
  create(job: IngestionJob): Promise<void>;
  load(id: string): Promise<IngestionJob>;
  loadVersioned(id: string): Promise<VersionedIngestionJob>;
  save(job: IngestionJob, expectedVersion: string): Promise<string>;
  withPublicationGuard?<T>(product: ProductScope, action: () => Promise<T>): Promise<T>;
  checkMembership?(product: ProductScope, witnessed: ReadonlySet<string>): Promise<void>;
  readVersion?(id: string): Promise<string>;
  listJobIds?(): Promise<readonly string[]>;
}

export interface VersionedIngestionJob {
  readonly job: IngestionJob;
  readonly version: string;
}

export class JobStoreConflictError extends Error {
  readonly status = 409;
}

export class InvalidIngestionJobRecord extends Error {}

const validId = (id: string): boolean => /^[0-9a-f-]{36}$/.test(id);
const encodeRecord = (job: IngestionJob): string => {
  const payload = serializeJob(job);
  const digest = createHash('sha256').update(payload).digest('hex');
  return JSON.stringify({ digest, payload }) + '\n';
};
/** Same serialized byte identity as the durable CAS envelope; DTOs must not use
 * a different JSON digest to label a browser's expected job version. */
export const ingestionJobVersion = (job: IngestionJob): string =>
  createHash('sha256').update(serializeJob(job)).digest('hex');
const decodeRecord = (raw: string): { readonly value: unknown; readonly version: string } => {
  const envelope = JSON.parse(raw) as { digest?: unknown; payload?: unknown };
  if (
    typeof envelope?.digest !== 'string' ||
    typeof envelope.payload !== 'string' ||
    createHash('sha256').update(envelope.payload).digest('hex') !== envelope.digest
  )
    throw new Error('Job record checksum mismatch.');
  return { value: deserializeJob(envelope.payload), version: envelope.digest };
};
const states = new Set([
  'source_resolution_required',
  'source_resolution_review',
  'created',
  'preparing',
  'review_ready',
  'preparation_failed',
  'approved',
  'review_rejected',
  'review_deferred',
  'finalizing',
  'finalized',
  'finalization_failed',
]);
/** Recovery archives are audit evidence too. Apply the same source/intent/replay
 * checks to active and archived streams; archival never legitimizes a malformed
 * proof or attaches an earlier capture's corrections to a new preparation. */
const validHumanHistory = (
  original: ReviewReadyProductionIngest,
  events: readonly HumanAdjudicationEvent[],
  effective: ReviewReadyProductionIngest,
): boolean => {
  if (
    !events.length ||
    events.some(
      (e) =>
        !validateHumanAdjudicationIntent(e.intent) ||
        e.facts.some(
          (f) =>
            !f.human_source ||
            artifactDigest(f.human_source.intake) !== artifactDigest(original.intake) ||
            f.human_source.documents.some(
              (d) =>
                !original.document_extractions.some(
                  (retained) => artifactDigest(retained) === artifactDigest(d),
                ),
            ),
        ),
    )
  )
    return false;
  replayHumanSourceFacts(original.qualified_facts, events);
  const replay = rebuildHumanPreparation(
    original,
    events,
    effective.bridge.reviewed_semantic_decisions,
  );
  return (
    artifactDigest(replay.qualified_facts) === artifactDigest(effective.qualified_facts) &&
    artifactDigest(replay.bridge) === artifactDigest(effective.bridge) &&
    artifactDigest(replay.review_package) === artifactDigest(effective.review_package)
  );
};
const validJob = (value: unknown, id: string): value is IngestionJob => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const job = value as Partial<IngestionJob>;
  if (
    job.schema_version !== '1.0' ||
    job.id !== id ||
    typeof job.state !== 'string' ||
    !states.has(job.state) ||
    typeof job.created_at !== 'string' ||
    typeof job.updated_at !== 'string' ||
    !job.intake ||
    job.intake.artifact_kind !== 'product_intake'
  )
    return false;
  if (validateProductIntake(job.intake).length) return false;
  if (
    job.batch_creation_digest !== undefined &&
    (typeof job.batch_creation_digest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(job.batch_creation_digest))
  )
    return false;
  const attempts = job.source_resolution_attempts ?? [];
  if (!Array.isArray(attempts)) return false;
  try {
    if (
      job.passage_replays !== undefined &&
      (!Array.isArray(job.passage_replays) ||
        !job.passage_replays.length ||
        job.passage_replays.some(
          (row) =>
            !row ||
            typeof row.base_version !== 'string' ||
            typeof row.preparation_digest !== 'string' ||
            row.packet_digest !== artifactDigest(row.packet),
        ))
    )
      return false;
    if (job.passage_replays?.some((r) => Object.hasOwn(r.packet, 'visual_reviews'))) return false;
    if (job.visual_reviews !== undefined) {
      if (!Array.isArray(job.visual_reviews) || !job.visual_reviews.length) return false;
      validateVisualHistory(job.visual_reviews);
    }
    validatePublicationHistory(job as IngestionJob);
    validateAuthoredReviewHistory(
      job.id!,
      job.authored_draft_imports ?? [],
      job.authored_fact_reviews ?? [],
    );
    validateAuthoredImports(job.authored_draft_imports ?? [], [
      ...(job.preparation ? [job.preparation] : []),
      ...(job.human_adjudication_original ? [job.human_adjudication_original] : []),
      ...(job.preparation_recovery_history ?? []).map((h) => h.preparation),
      ...(job.source_resolution_recovery_history ?? []).map((h) => h.preparation),
    ]);
    if (job.approved_verification) {
      const binding = job.approved_verification;
      if (
        !job.approval ||
        job.approval.decision !== 'approved' ||
        artifactDigest(job.approval) !== binding.approval_digest ||
        !['automatic', 'independent-person'].includes(binding.policy) ||
        !binding.interpretation ||
        !binding.expected
      )
        return false;
    }
    if (
      job.admission_ticket &&
      (!job.approved_verification ||
        !job.finalization_request?.write_request.write ||
        !/^[0-9a-f-]{36}$/.test(job.admission_ticket))
    )
      return false;
    if (
      job.verification_attempts &&
      (!job.approved_verification ||
        !Array.isArray(job.verification_attempts) ||
        job.state !== 'finalized' ||
        job.final_result?.write_result.status !== 'written')
    )
      return false;
    if (job.authored_admission) {
      const entry = job.authored_draft_imports?.at(-1);
      if (
        !entry ||
        job.preparation?.status !== 'review_ready' ||
        !job.approval ||
        !['approved', 'finalizing', 'finalized', 'finalization_failed'].includes(job.state) ||
        promoteAuthoredAdmission(
          {
            jobId: id,
            preparation: job.preparation,
            entry,
            imports: job.authored_draft_imports!,
            history: job.authored_fact_reviews ?? [],
            request: job.authored_admission,
          },
          job.approval,
        ).result.status !== 'success'
      )
        return false;
    }
    if (
      job.preparation_recovery_history !== undefined &&
      !Array.isArray(job.preparation_recovery_history)
    )
      return false;
    for (const [index, recovery] of (job.preparation_recovery_history ?? []).entries()) {
      if (
        recovery.human_adjudication_original &&
        (!recovery.human_adjudications ||
          !validHumanHistory(
            recovery.human_adjudication_original,
            recovery.human_adjudications,
            recovery.preparation,
          ))
      )
        return false;
      if (
        !recovery ||
        typeof recovery.requested_at !== 'string' ||
        !Number.isFinite(Date.parse(recovery.requested_at)) ||
        recovery.method !== 'local_operator' ||
        recovery.preparation?.status !== 'review_ready' ||
        !validStoredReview(recovery.preparation) ||
        artifactDigest(recovery.preparation.intake) !== artifactDigest(job.intake) ||
        (!isPreparationRecoveryEligible({
          ...job,
          state: 'review_ready',
          preparation: recovery.preparation,
          approval: undefined,
          finalization_request: undefined,
          final_result: undefined,
        }) &&
          !(job.product_review_history ?? []).some(
            (event) =>
              event.action === 'resumed' &&
              event.preparation_history_count === index &&
              event.review_snapshot === recovery.previous_review_snapshot,
          )) ||
        recovery.previous_review_snapshot !==
          reviewPackageSnapshot(recovery.preparation.review_package)
      )
        return false;
    }
    if (job.product_review_history !== undefined && !Array.isArray(job.product_review_history))
      return false;
    for (const [index, event] of (job.product_review_history ?? []).entries()) {
      if (event.revision !== index + 1) return false;
      if (event.action === 'deferred') {
        if (
          event.approval?.decision !== 'deferred' ||
          validateProductionApproval(event.approval).length ||
          (event.reason !== undefined && !DEFER_REASONS.includes(event.reason)) ||
          (index > 0 && job.product_review_history![index - 1].action !== 'resumed')
        )
          return false;
      } else if (event.action === 'resumed') {
        const prior = job.product_review_history![index - 1];
        if (
          prior?.action !== 'deferred' ||
          !event.actor_label?.trim() ||
          !Number.isFinite(Date.parse(event.recorded_at)) ||
          event.review_snapshot !== prior.approval.review_package_snapshot ||
          !Number.isSafeInteger(event.preparation_history_count) ||
          event.preparation_history_count < 0 ||
          event.preparation_history_count > (job.preparation_recovery_history?.length ?? 0)
        )
          return false;
      } else return false;
    }
    if (new Set(attempts.map((item) => item.resolution.attempt_id)).size !== attempts.length)
      return false;
    for (const { resolution, capture } of attempts) {
      if (
        validateProductionArtifactSchema(resolution).length ||
        validateProductionArtifactSchema(capture).length ||
        resolution.intake.digest !== artifactDigest(job.intake) ||
        resolution.capture.digest !== artifactDigest(capture) ||
        resolution.id !== resolution.attempt_id ||
        resolution.manufacturer !== job.intake.manufacturer ||
        resolution.product_model !== job.intake.product_model ||
        resolution.manufacturer_part_number !== job.intake.manufacturer_part_number ||
        resolution.normalized_uri !== capture.requested_uri ||
        resolution.final_uri !== capture.final_uri
      )
        return false;
    }
    const pending = attempts.filter((item) => item.resolution.disposition === 'pending');
    const accepted = attempts.filter((item) => item.resolution.disposition === 'accepted');
    const recoveries = job.source_resolution_recovery_history ?? [];
    if (!Array.isArray(recoveries)) return false;
    for (const recovery of recoveries) {
      const previousResolution = accepted.find(
        ({ resolution }) =>
          artifactDigest(resolution) === recovery.previous_source_resolution?.digest,
      )?.resolution;
      if (
        typeof recovery.requested_at !== 'string' ||
        recovery.method !== 'local_operator' ||
        recovery.previous_source_resolution.kind !== 'source_resolution' ||
        !previousResolution ||
        recovery.preparation.status !== 'preparation_failed' ||
        recovery.preparation.reason !== 'acquisition_failed' ||
        recovery.preparation.acquisition.status !== 'seed_failed' ||
        artifactDigest(recovery.preparation.intake) !== artifactDigest(job.intake) ||
        recovery.preparation.source_resolution?.id !== previousResolution.id ||
        artifactDigest(recovery.preparation.source_resolution) !==
          recovery.previous_source_resolution.digest
      )
        return false;
    }
    if (job.intake.official_product_uri && (attempts.length || job.accepted_source_resolution))
      return false;
    if (
      job.state === 'source_resolution_required' &&
      (job.intake.official_product_uri ||
        pending.length ||
        (accepted.length > 0 && !recoveries.length) ||
        (!accepted.length && job.accepted_source_resolution) ||
        job.active_source_resolution)
    )
      return false;
    if (
      job.state === 'source_resolution_review' &&
      (job.intake.official_product_uri ||
        pending.length !== 1 ||
        (accepted.length > 0 && !recoveries.length) ||
        (!accepted.length && job.accepted_source_resolution) ||
        job.active_source_resolution)
    )
      return false;
    if (
      !['source_resolution_required', 'source_resolution_review'].includes(job.state) &&
      !job.intake.official_product_uri
    ) {
      if (
        !accepted.length ||
        pending.length ||
        job.accepted_source_resolution?.kind !== 'source_resolution' ||
        !accepted.some(
          ({ resolution }) => artifactDigest(resolution) === job.accepted_source_resolution?.digest,
        )
      )
        return false;
      const activeReference =
        job.active_source_resolution ??
        (recoveries.length ? undefined : job.accepted_source_resolution);
      const activeResolution = accepted.find(
        ({ resolution }) => artifactDigest(resolution) === activeReference?.digest,
      )?.resolution;
      if (!activeResolution) return false;
      assertAcceptedSourceResolution(job.intake, activeResolution);
    }
    for (const { resolution } of accepted) assertAcceptedSourceResolution(job.intake, resolution);
    if (job.active_source_resolution) {
      const active = accepted.find(
        ({ resolution }) => artifactDigest(resolution) === job.active_source_resolution?.digest,
      )?.resolution;
      if (job.active_source_resolution.kind !== 'source_resolution' || !active) return false;
      assertAcceptedSourceResolution(job.intake, active);
    }
    if (job.preparation) {
      if (job.human_adjudications?.length) {
        const original = job.human_adjudication_original;
        if (
          !original ||
          job.preparation.status !== 'review_ready' ||
          artifactDigest(original.intake) !== artifactDigest(job.intake)
        )
          return false;
        if (!validHumanHistory(original, job.human_adjudications, job.preparation)) return false;
      }
      if (artifactDigest(job.preparation.intake) !== artifactDigest(job.intake)) return false;
      if (
        (job.active_source_resolution ?? job.accepted_source_resolution)?.digest !==
        (job.preparation.source_resolution
          ? artifactDigest(job.preparation.source_resolution)
          : undefined)
      )
        return false;
      if (
        job.preparation.status === 'review_ready' &&
        job.preparation.review_package.source_resolution?.digest !==
          (job.active_source_resolution ?? job.accepted_source_resolution)?.digest
      )
        return false;
    }
  } catch {
    return false;
  }
  if (
    [
      'review_ready',
      'approved',
      'review_rejected',
      'review_deferred',
      'finalizing',
      'finalized',
      'finalization_failed',
    ].includes(job.state) &&
    job.preparation?.status !== 'review_ready'
  )
    return false;
  if (
    job.state === 'preparation_failed' &&
    job.preparation?.status !== 'preparation_failed' &&
    !job.error
  )
    return false;
  if (
    [
      'approved',
      'review_rejected',
      'review_deferred',
      'finalizing',
      'finalized',
      'finalization_failed',
    ].includes(job.state) &&
    !job.approval
  )
    return false;
  if (job.state === 'review_rejected' && job.approval?.decision !== 'rejected') return false;
  if (job.state === 'review_deferred' && job.approval?.decision !== 'deferred') return false;
  if (job.state === 'review_deferred' && job.product_review_history?.length) {
    const last = job.product_review_history.at(-1);
    if (last?.action !== 'deferred' || serializeJob(last.approval) !== serializeJob(job.approval))
      return false;
  }
  if (
    ['approved', 'finalizing', 'finalized', 'finalization_failed'].includes(job.state) &&
    job.approval?.decision !== 'approved'
  )
    return false;
  if (
    ['finalizing', 'finalized', 'finalization_failed'].includes(job.state) &&
    (!job.finalization_request ||
      typeof job.finalization_request.requested_at !== 'string' ||
      !job.finalization_request.write_request ||
      typeof job.finalization_request.write_request.destinationRoot !== 'string')
  )
    return false;
  if (job.state === 'finalized' && !job.final_result) return false;
  return true;
};

const reviewedSemanticDecisionHistory = (
  job: IngestionJob,
): readonly ReviewedSemanticDecision[] => [
  ...(job.preparation_recovery_history ?? []).flatMap(
    (entry) => entry.preparation.bridge.reviewed_semantic_decisions ?? [],
  ),
  ...(job.preparation?.status === 'review_ready'
    ? (job.preparation.bridge.reviewed_semantic_decisions ?? [])
    : []),
];

export function intakeScope({ intake }: IngestionJob): ProductScope {
  return {
    manufacturer: intake.manufacturer,
    model: intake.product_model,
    part: intake.manufacturer_part_number ?? null,
  };
}
const prefix = (product: ProductScope) =>
  '.publication-' + artifactDigest(product).split(':').at(-1);
// Original publications survive a legitimate re-preparation in the recovery
// history. A disappearing job or rollback must not lift an objection. Pin
// append-only reader entries independently from the mutable review state.
export function publicationWitnesses(job: IngestionJob) {
  const previous = [
    ...(job.source_resolution_recovery_history ?? []),
    ...(job.preparation_recovery_history ?? []),
  ].map((x) => x.preparation);
  const sources = [...previous, ...(job.preparation ? [job.preparation] : [])].map((p) =>
    artifactDigest([p.captures, p.document_extractions, p.acquisition]),
  );
  const entries = [
    ...sources,
    ...(job.passage_replays ?? []).map((p) => p.packet_digest),
    ...(job.visual_reviews ?? []).map((v) => artifactDigest(v)),
  ];
  return entries.map((entry) => job.id + '-' + entry.split(':').at(-1));
}

export class FileIngestionJobStore implements IngestionJobStore {
  readonly root: string;
  constructor(root: string) {
    if (!root) throw new Error('Job storage root is required.');
    this.root = resolve(root);
  }

  async withPublicationGuard<T>(product: ProductScope, action: () => Promise<T>) {
    assertActiveStorage(this.root);
    const path = join(this.root, prefix(product) + '.lock');
    let lock;
    // Allow a short competing local write (100 waits of 30 ms) before
    // returning a retryable conflict. This is a UI latency budget, never
    // a lease. A timeout cannot transfer ownership or remove a lock.
    for (let retry = 0; !lock; retry++) {
      try {
        lock = await open(path, 'wx');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (retry >= 100)
          throw new JobStoreConflictError(
            'Publication review is busy. Reload before retrying. Inspect abandoned locks offline.',
          );
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }
    try {
      return await action();
    } finally {
      await lock.close();
      await rm(path);
    }
  }

  async checkMembership(product: ProductScope, witnessed: ReadonlySet<string>) {
    const start = prefix(product) + '-';
    const missing = new Set(witnessed);
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      const name = entry.name;
      if (!name.toLowerCase().startsWith(start.toLowerCase())) continue;
      // On NTFS a case-only rename must never hide a member. A backup that
      // copied the JSON files but dropped hidden members is incomplete too.
      if (
        !entry.isFile() ||
        !name.startsWith(start) ||
        !name.endsWith('.member') ||
        !missing.delete(name.slice(start.length, -7))
      )
        throw new JobStoreConflictError(
          'Related publication missing or changed. Restore the original job and its history before retrying.',
        );
    }
    if (missing.size)
      throw new JobStoreConflictError(
        'Publication membership is incomplete. Restore the hidden files or reconcile a legacy inventory against its preserved original.',
      );
  }

  /** Explicit offline migration only. The expected set must be obtained from
   * an independently retained complete inventory, never inferred from gaps.
   * No existing marker is removed. A partial migration remains fail closed. */
  async registerRetainedWitnesses(product: ProductScope, expected: ReadonlyMap<string, string>) {
    return this.withPublicationGuard(product, async () => {
      const seen = new Set<string>();
      const matched = new Set<string>();
      for (const id of await this.listJobIds()) {
        const { job, version } = await this.loadVersioned(id);
        if (prefix(intakeScope(job)) !== prefix(product)) continue;
        if (expected.get(id) !== version)
          throw new JobStoreConflictError('Legacy inventory differs');
        matched.add(id);
        for (const w of publicationWitnesses(job)) seen.add(w);
      }
      if (!matched.size || expected.size !== matched.size)
        throw new JobStoreConflictError('Legacy inventory incomplete');
      for (const key of seen) await this.addWitness(product, key);
      await this.checkMembership(product, seen);
    });
  }

  private async addWitness(product: ProductScope, key: string) {
    const path = join(this.root, prefix(product) + '-' + key + '.member');
    const marker = await open(path, 'ax').catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'EEXIST') throw e;
      return undefined;
    });
    if (!marker) return;
    try {
      await marker.sync();
    } finally {
      await marker.close();
    }
    return path;
  }

  private async publishEvidence<T>(
    job: IngestionJob,
    prior: IngestionJob | undefined,
    write: () => Promise<T>,
  ) {
    const before = new Set(prior ? publicationWitnesses(prior) : []);
    const after = new Set(publicationWitnesses(job));
    if ([...before].some((w) => !after.has(w)))
      throw new JobStoreConflictError('Cannot remove a retained publication witness.');
    if (after.size === before.size) return write();
    const product = intakeScope(job);
    return this.withPublicationGuard(product, async () => {
      // Publish the witness first. An interrupted replacement leaves a
      // detectable gap, never an apparently clean inventory.
      const created: string[] = [];
      try {
        for (const key of after) {
          if (before.has(key)) continue;
          const path = await this.addWitness(product, key);
          if (path) created.push(path);
        }
        return await write();
      } catch (error) {
        // Roll back only markers created by this live attempt when the old
        // durable record is provably still in place. Ambiguous or interrupted
        // writes keep their markers for independent recovery, even on Windows.
        const actual = await readFile(this.path(job.id), 'utf8').catch(
          (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : undefined),
        );
        if (prior ? actual === encodeRecord(prior) : actual === null) {
          for (const path of created) await rm(path);
        }
        throw error;
      }
    });
  }
  async readVersion(id: string) {
    // Cheap freshness check for a previously validated envelope. Scope is
    // cached only for these exact bytes. Never trust the stored digest alone.
    const raw = await readFile(this.path(id), 'utf8');
    const { digest, payload } = JSON.parse(raw);
    if (
      typeof payload !== 'string' ||
      createHash('sha256').update(payload).digest('hex') !== digest
    )
      throw new InvalidIngestionJobRecord('Corrupt ingestion job ' + id);
    return digest as string;
  }

  private path(id: string): string {
    if (!validId(id)) throw new Error(`Invalid ingestion job ID: ${id}`);
    return join(this.root, `${id}.json`);
  }

  private lockPath(id: string): string {
    this.path(id);
    return join(this.root, `.${id}.lock`);
  }

  async listJobIds(): Promise<readonly string[]> {
    try {
      const entries = await readdir(this.root, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => entry.name.slice(0, -5))
        .filter(validId)
        .sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async create(job: IngestionJob): Promise<void> {
    assertActiveStorage(this.root);
    if (
      !validJob(job, job.id) ||
      (job.preparation?.status === 'review_ready' &&
        (!validStoredReview(job.preparation) || isHistoricalIngestionReview(job)))
    )
      throw new Error('Invalid job schema or state.');
    const path = this.path(job.id);
    await mkdir(this.root, { recursive: true });
    return this.publishEvidence(job, undefined, async () => {
      if (job.batch_creation_digest) {
        await publishNewRecord(path, encodeRecord(job));
        return;
      }
      const file = await open(path, 'wx');
      try {
        await file.writeFile(encodeRecord(job), 'utf8');
        await file.sync();
      } finally {
        await file.close();
      }
    });
  }

  async load(id: string): Promise<IngestionJob> {
    return (await this.loadVersioned(id)).job;
  }

  async loadVersioned(id: string): Promise<VersionedIngestionJob> {
    let raw: string;
    try {
      raw = await readFile(this.path(id), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new Error(`Unknown ingestion job ID: ${id}`);
      throw error;
    }
    try {
      const { value, version } = decodeRecord(raw);
      if (!validJob(value, id)) throw new Error('Invalid job schema or state.');
      if (value.preparation?.status === 'review_ready' && !validStoredReview(value.preparation))
        throw new Error('Invalid stored review interpretation or historical review snapshot.');
      return { job: value, version };
    } catch (error) {
      throw new InvalidIngestionJobRecord(
        `Corrupt ingestion job ${id}: ${(error as Error).message}`,
      );
    }
  }

  async save(job: IngestionJob, expectedVersion: string): Promise<string> {
    assertActiveStorage(this.root);
    if (!validJob(job, job.id) || isHistoricalIngestionReview(job))
      throw new Error('Invalid job schema or state.');
    await mkdir(this.root, { recursive: true });
    let lock;
    try {
      lock = await open(this.lockPath(job.id), 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new JobStoreConflictError(`Ingestion job ${job.id} is being updated.`);
      throw error;
    }
    try {
      // Never steal an existing lock: a crashed writer fails closed until an
      // operator verifies the process is gone and removes its orphaned lock.
      const previous = await this.loadVersioned(job.id);
      if (previous.version !== expectedVersion)
        throw new JobStoreConflictError(
          `Ingestion job ${job.id} changed since it was loaded; reload before updating.`,
        );
      validatePublicationTransition(previous.job, job, expectedVersion);
      const past = previous.job.visual_reviews ?? [],
        current = job.visual_reviews ?? [];
      if (serializeJob(past) !== serializeJob(current)) {
        const last = current.at(-1),
          replay = previous.job.passage_replays?.at(-1);
        if (
          !last ||
          replay?.packet.kind !== 'document-replay.v1' ||
          !previous.job.preparation ||
          replay.preparation_digest !== artifactDigest(previous.job.preparation) ||
          last.packet !==
            artifactDigest({ capture: replay.packet.capture, response: replay.packet.response }) ||
          last.expected_job_version !== expectedVersion ||
          previous.job.state !== 'review_ready' ||
          previous.job.authored_draft_imports?.length ||
          previous.job.approval ||
          previous.job.finalization_request ||
          serializeJob(past) !== serializeJob(current.slice(0, -1)) ||
          serializeJob({ ...previous.job, updated_at: job.updated_at, visual_reviews: current }) !==
            serializeJob(job)
        )
          throw new JobStoreConflictError('Cannot rewrite or combine visual review history');
      }
      const earlier = previous.job.passage_replays ?? [],
        next = job.passage_replays ?? [];
      if (serializeJob(earlier) !== serializeJob(next)) {
        const entry = next.at(-1);
        if (
          !entry ||
          serializeJob(earlier) !== serializeJob(next.slice(0, -1)) ||
          !previous.job.preparation ||
          previous.job.state !== 'review_ready' ||
          previous.job.authored_draft_imports?.length ||
          previous.job.approval ||
          previous.job.finalization_request ||
          entry.base_version !== expectedVersion ||
          entry.preparation_digest !== artifactDigest(previous.job.preparation) ||
          (entry.preparation_digest === earlier.at(-1)?.preparation_digest &&
            !extendsDiscovery(earlier.at(-1)?.packet, entry.packet)) ||
          serializeJob({ ...previous.job, updated_at: job.updated_at, passage_replays: next }) !==
            serializeJob(job)
        )
          throw new JobStoreConflictError(
            'Cannot rewrite or combine passage replay history with a decision',
          );
      }
      if (previous.job.batch_creation_digest !== job.batch_creation_digest)
        throw new Error('Job batch creation binding is immutable.');
      // The existing archive transition is the only write allowed on a
      // historical preparation. The CAS and recovery check below still require
      // the exact stored preparation, review snapshot and an eligible state.
      if (
        isHistoricalIngestionReview(previous.job) &&
        (job.state !== 'created' ||
          (job.preparation_recovery_history?.length ?? 0) !==
            (previous.job.preparation_recovery_history?.length ?? 0) + 1)
      )
        throw new JobStoreConflictError(HISTORICAL_REVIEW_READ_ONLY);
      if (previous.job.approved_verification) {
        if (
          !job.approved_verification ||
          artifactDigest(previous.job.approved_verification) !==
            artifactDigest(job.approved_verification) ||
          serializeJob(job.approval) !== serializeJob(previous.job.approval) ||
          (previous.job.finalization_request &&
            serializeJob(job.finalization_request) !==
              serializeJob(previous.job.finalization_request)) ||
          (previous.job.admission_ticket &&
            job.admission_ticket !== previous.job.admission_ticket) ||
          (previous.job.final_result?.write_result.status === 'written' &&
            serializeJob(previous.job.final_result) !== serializeJob(job.final_result))
        )
          throw new JobStoreConflictError('Approved scope and durable admission cannot be edited');
      } else if (
        job.approved_verification &&
        (previous.job.state !== 'review_ready' || job.state !== 'approved')
      )
        throw new JobStoreConflictError('A verification basis requires fresh approval');
      const pastChecks = previous.job.verification_attempts ?? [],
        checks = job.verification_attempts ?? [];
      if (
        checks.length > pastChecks.length + 1 ||
        serializeJob(checks.slice(0, pastChecks.length)) !== serializeJob(pastChecks)
      )
        throw new JobStoreConflictError('Verification attempts must be appended');
      if (previous.job.authored_admission) {
        if (
          serializeJob(previous.job.authored_admission) !== serializeJob(job.authored_admission) ||
          serializeJob(previous.job.approval) !== serializeJob(job.approval)
        )
          throw new JobStoreConflictError('Approved authored admission binding is immutable');
      } else if (
        job.authored_admission &&
        (previous.job.state !== 'review_ready' ||
          job.state !== 'approved' ||
          job.authored_admission.expected_job_version !== expectedVersion ||
          serializeJob(previous.job.preparation) !== serializeJob(job.preparation))
      )
        throw new JobStoreConflictError(
          'Authored admission must bind the current unmodified preparation',
        );
      const oldEvents = previous.job.product_review_history ?? [];
      const oldAuthoredReviews = previous.job.authored_fact_reviews ?? [];
      const authoredReviews = job.authored_fact_reviews ?? [];
      if (
        oldAuthoredReviews.length > authoredReviews.length ||
        oldAuthoredReviews.some((e, i) => serializeJob(e) !== serializeJob(authoredReviews[i]))
      )
        throw Error('Authored human review history is immutable and append-only');
      if (
        authoredReviews.length > oldAuthoredReviews.length &&
        (authoredReviews.length !== oldAuthoredReviews.length + 1 ||
          authoredReviews.at(-1)!.request.expected_job_version !== previous.version ||
          authoredReviews.at(-1)!.request.proposal_digest !==
            previous.job.authored_draft_imports?.at(-1)?.proposal_digest ||
          !previous.job.preparation ||
          artifactDigest(previous.job.preparation) !==
            previous.job.authored_draft_imports?.at(-1)?.preparation_digest ||
          previous.job.approval ||
          previous.job.finalization_request ||
          !['review_ready', 'preparation_failed'].includes(previous.job.state) ||
          serializeJob({
            ...previous.job,
            updated_at: undefined,
            authored_fact_reviews: undefined,
          }) !== serializeJob({ ...job, updated_at: undefined, authored_fact_reviews: undefined }))
      )
        throw Error('Authored fact review cannot replace source/candidate/product authority');
      const oldDrafts = previous.job.authored_draft_imports ?? [];
      const drafts = job.authored_draft_imports ?? [];
      if (
        oldDrafts.length > drafts.length ||
        oldDrafts.some((d, i) => serializeJob(d) !== serializeJob(drafts[i]))
      )
        throw Error('Authored proposal history is immutable and append-only');
      if (
        drafts.length > oldDrafts.length &&
        (drafts.length !== oldDrafts.length + 1 ||
          job.approval ||
          !['review_ready', 'preparation_failed'].includes(job.state) ||
          serializeJob({
            ...previous.job,
            updated_at: undefined,
            authored_draft_imports: undefined,
          }) !== serializeJob({ ...job, updated_at: undefined, authored_draft_imports: undefined }))
      )
        throw Error('Authoring cannot mutate review or product authority');
      if (drafts.length > oldDrafts.length) {
        const draft = drafts.at(-1)!;
        if (draft.version !== 'authored-draft-import.v2')
          throw Error('New authored imports require the retained source inventory');
        if (draft.proposal.draft.product.role_proposal?.protection) {
          const active = oldDrafts.at(-1);
          if (
            !active ||
            draft.base_job_version !== previous.version ||
            draft.preparation_digest !== active.preparation_digest ||
            artifactDigest(previous.job.preparation) !== active.preparation_digest ||
            serializeJob(draft.supporting_preparations) !==
              serializeJob(active.supporting_preparations)
          )
            throw Error('Protection revision must retain the current exact source preparations');
          validateProtectionSourceRevision(job.id, draft.proposal, oldDrafts, oldAuthoredReviews);
        }
      }
      const events = job.product_review_history ?? [];
      if (
        oldEvents.length > events.length ||
        oldEvents.some((event, index) => serializeJob(event) !== serializeJob(events[index]))
      )
        throw new Error('Product review history is immutable and append-only.');
      const addedEvents = events.slice(oldEvents.length);
      const lifecyclePayload = (value: IngestionJob) =>
        serializeJob({
          ...value,
          state: undefined,
          updated_at: undefined,
          approval: undefined,
          product_review_history: undefined,
        });
      if (addedEvents.length) {
        const last = events.at(-1)!;
        if (last.action === 'deferred') {
          if (
            addedEvents.length !== 1 ||
            previous.job.state !== 'review_ready' ||
            job.state !== 'review_deferred' ||
            previous.job.approval ||
            job.finalization_request ||
            job.final_result ||
            previous.job.preparation?.status !== 'review_ready' ||
            !approvalMatchesReviewPackage(last.approval, previous.job.preparation.review_package) ||
            !last.approval.reviewed_decisions?.some((rationale) => rationale.trim()) ||
            lifecyclePayload(previous.job) !== lifecyclePayload(job)
          )
            throw new Error('Deferral must preserve the exact current review.');
        } else {
          const legacy = !oldEvents.length;
          if (
            addedEvents.length !== (legacy ? 2 : 1) ||
            (legacy &&
              (addedEvents[0].action !== 'deferred' ||
                serializeJob(addedEvents[0].approval) !== serializeJob(previous.job.approval))) ||
            previous.job.state !== 'review_deferred' ||
            job.state !== 'review_ready' ||
            previous.job.preparation?.status !== 'review_ready' ||
            previous.job.approval?.decision !== 'deferred' ||
            job.approval ||
            previous.job.finalization_request ||
            previous.job.final_result ||
            last.review_snapshot !==
              reviewPackageSnapshot(previous.job.preparation.review_package) ||
            last.preparation_history_count !==
              (previous.job.preparation_recovery_history?.length ?? 0) ||
            lifecyclePayload(previous.job) !== lifecyclePayload(job)
          )
            throw new Error('Resume must preserve the exact deferred review.');
        }
      } else if (
        (previous.job.state === 'review_deferred' &&
          serializeJob(previous.job) !== serializeJob(job)) ||
        (previous.job.state !== 'review_deferred' && job.state === 'review_deferred')
      )
        throw new Error('Deferral and resume require append-only product review events.');
      if (previous.job.state === 'review_rejected' && job.state !== 'review_rejected')
        throw new Error('Rejected product reviews are terminal.');
      const previousDecisions = reviewedSemanticDecisionHistory(previous.job);
      const oldHuman = [
        ...(previous.job.preparation_recovery_history ?? []).flatMap(
          (e) => e.human_adjudications ?? [],
        ),
        ...(previous.job.human_adjudications ?? []),
      ];
      const newHuman = [
        ...(job.preparation_recovery_history ?? []).flatMap((e) => e.human_adjudications ?? []),
        ...(job.human_adjudications ?? []),
      ];
      if (
        oldHuman.length > newHuman.length ||
        oldHuman.some((e, index) => artifactDigest(e) !== artifactDigest(newHuman[index]))
      )
        throw new Error('Human source adjudication history is immutable and append-only.');
      const archivedHuman = job.preparation_recovery_history?.at(-1);
      const archivingHuman =
        (job.preparation_recovery_history?.length ?? 0) ===
          (previous.job.preparation_recovery_history?.length ?? 0) + 1 &&
        serializeJob(archivedHuman?.human_adjudication_original) ===
          serializeJob(previous.job.human_adjudication_original) &&
        serializeJob(archivedHuman?.human_adjudications) ===
          serializeJob(previous.job.human_adjudications);
      if (
        previous.job.human_adjudication_original &&
        serializeJob(previous.job.human_adjudication_original) !==
          serializeJob(job.human_adjudication_original) &&
        !archivingHuman
      )
        throw new Error('Original automated preparation is immutable.');
      if (
        !previous.job.human_adjudication_original &&
        job.human_adjudication_original &&
        serializeJob(job.human_adjudication_original) !== serializeJob(previous.job.preparation)
      )
        throw new Error('Human correction must preserve the original automated preparation.');
      if (
        newHuman.length > oldHuman.length &&
        (previous.job.state !== 'review_ready' ||
          previous.job.approval ||
          previous.job.final_result ||
          previous.job.finalization_request)
      )
        throw new Error('Human source corrections cannot inherit approval or finalized authority.');
      const nextDecisions = reviewedSemanticDecisionHistory(job);
      if (
        previousDecisions.length > nextDecisions.length ||
        previousDecisions.some(
          (decision, index) => artifactDigest(decision) !== artifactDigest(nextDecisions[index]),
        )
      )
        throw new Error('Reviewed semantic decision history is immutable and append-only.');
      if (job.preparation?.status === 'review_ready' && !validStoredReview(job.preparation))
        throw new Error('Invalid stored review interpretation or historical review snapshot.');
      if (artifactDigest(previous.job.intake) !== artifactDigest(job.intake))
        throw new Error('Original product intake is immutable.');
      const previousPreparations = previous.job.preparation_recovery_history ?? [];
      const nextPreparations = job.preparation_recovery_history ?? [];
      if (
        previousPreparations.length > nextPreparations.length ||
        previousPreparations.some(
          (entry, index) => serializeJob(entry) !== serializeJob(nextPreparations[index]),
        )
      )
        throw new Error('Preparation recovery history is immutable and append-only.');
      if (nextPreparations.length > previousPreparations.length) {
        const entry = nextPreparations[previousPreparations.length];
        if (
          nextPreparations.length !== previousPreparations.length + 1 ||
          (!isPreparationRecoveryEligible(previous.job) &&
            !isResumedPreparationRecoveryEligible(previous.job)) ||
          serializeJob(entry.preparation) !== serializeJob(previous.job.preparation) ||
          entry.previous_review_snapshot !==
            reviewPackageSnapshot(entry.preparation.review_package) ||
          job.state !== 'created' ||
          job.preparation !== undefined ||
          job.approval ||
          job.finalization_request ||
          job.final_result
        )
          throw new Error('Preparation recovery is not valid for the current job state.');
      } else if (
        previous.job.preparation &&
        !job.preparation &&
        (job.source_resolution_recovery_history?.length ?? 0) ===
          (previous.job.source_resolution_recovery_history?.length ?? 0)
      )
        throw new Error('Clearing preparation requires an append-only recovery record.');
      const previousRecoveries = previous.job.source_resolution_recovery_history ?? [];
      const nextRecoveries = job.source_resolution_recovery_history ?? [];
      if (
        previousRecoveries.length > nextRecoveries.length ||
        previousRecoveries.some(
          (recovery, index) => serializeJob(recovery) !== serializeJob(nextRecoveries[index]),
        )
      )
        throw new Error('Source-resolution recovery history is immutable and append-only.');
      if (nextRecoveries.length > previousRecoveries.length) {
        const previousSource =
          previous.job.active_source_resolution ??
          (previousRecoveries.length ? undefined : previous.job.accepted_source_resolution);
        const recovery = nextRecoveries[previousRecoveries.length];
        if (
          nextRecoveries.length !== previousRecoveries.length + 1 ||
          previous.job.state !== 'preparation_failed' ||
          previous.job.preparation?.status !== 'preparation_failed' ||
          previous.job.preparation.reason !== 'acquisition_failed' ||
          previous.job.preparation.acquisition.status !== 'seed_failed' ||
          !previousSource ||
          previousSource.kind !== 'source_resolution' ||
          recovery.previous_source_resolution.digest !== previousSource.digest ||
          serializeJob(recovery.preparation) !== serializeJob(previous.job.preparation) ||
          job.state !== 'source_resolution_required' ||
          job.preparation !== undefined ||
          job.active_source_resolution !== undefined
        )
          throw new Error('Source-selection recovery is not valid for the current job state.');
      }
      const attempts = job.source_resolution_attempts ?? [];
      for (const old of previous.job.source_resolution_attempts ?? []) {
        const next = attempts.find(
          (item) => item.resolution.attempt_id === old.resolution.attempt_id,
        );
        if (
          !next ||
          artifactDigest(old.capture) !== artifactDigest(next.capture) ||
          (old.resolution.disposition !== 'pending' &&
            artifactDigest(old.resolution) !== artifactDigest(next.resolution)) ||
          artifactDigest({ ...old.resolution, disposition: 'pending', review: undefined }) !==
            artifactDigest({ ...next.resolution, disposition: 'pending', review: undefined })
        )
          throw new Error('Source resolution history is immutable.');
      }
      if (
        previous.job.accepted_source_resolution &&
        artifactDigest(previous.job.accepted_source_resolution) !==
          artifactDigest(job.accepted_source_resolution)
      )
        throw new Error('Accepted source resolution is immutable.');
      if (nextRecoveries.length === previousRecoveries.length) {
        const previousActive =
          previous.job.active_source_resolution ??
          (previousRecoveries.length ? undefined : previous.job.accepted_source_resolution);
        const nextActive =
          job.active_source_resolution ??
          (nextRecoveries.length ? undefined : job.accepted_source_resolution);
        if (
          previousActive?.digest !== nextActive?.digest &&
          (!nextActive ||
            previous.job.state !== 'source_resolution_review' ||
            !(job.source_resolution_attempts ?? []).some(
              ({ resolution }) =>
                resolution.disposition === 'accepted' &&
                artifactDigest(resolution) === nextActive.digest &&
                (previous.job.source_resolution_attempts ?? []).some(
                  (old) =>
                    old.resolution.attempt_id === resolution.attempt_id &&
                    old.resolution.disposition === 'pending',
                ),
            ))
        )
          throw new Error(
            'The active source can change only through source acceptance or recovery.',
          );
      }
      return await this.publishEvidence(job, previous.job, () => this.writeReplacement(job));
    } finally {
      try {
        await lock.close();
      } finally {
        await rm(this.lockPath(job.id), { force: true });
      }
    }
  }

  private async writeReplacement(job: IngestionJob): Promise<string> {
    const payload = serializeJob(job);
    const temporary = join(this.root, `.${job.id}.${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, 'wx');
      try {
        await file.writeFile(encodeRecord(job), 'utf8');
        await file.sync();
      } finally {
        await file.close();
      }
      await replaceJobRecord(temporary, this.path(job.id));
    } finally {
      await rm(temporary, { force: true });
    }
    return createHash('sha256').update(payload).digest('hex');
  }
}
