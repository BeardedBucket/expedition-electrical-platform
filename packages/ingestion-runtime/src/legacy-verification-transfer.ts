import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parse, stringify } from 'yaml';
import {
  canonicalProposalSchemaValid,
  describeLegacyProvenance,
  exactLegacyIdentity,
  physicalVerificationDirectory,
  readExactVerificationFile,
  validateLegacyVerificationEvidence,
  verificationFileDigest,
  withCanonicalRecordLock,
} from '@expedition/ingestion';
import {
  canonicalVerificationSnapshot,
  hasCurrentCanonicalVerification,
  LEGACY_VERIFICATION_REVISION,
  type LegacyCanonicalVerificationEvent,
} from '@expedition/engineering-core/canonical-verification';
import {
  passportDigest,
  serializePassportValue,
} from '@expedition/engineering-core/engineering-passport';
import { LegacyReviewService } from './legacy-review-service.js';

export interface LegacyVerificationTransferRoots {
  readonly canonicalRoot: string;
  readonly privateCanonicalRoot: string;
  readonly ledgerRoot: string;
  readonly assessmentRoot: string;
  readonly snapshotRoot: string;
  readonly enablePublication: boolean;
}

type RecordObject = Record<string, unknown>;
const equal = (a: unknown, b: unknown) => serializePassportValue(a) === serializePassportValue(b);
const validRecord = (value: unknown): value is RecordObject =>
  canonicalProposalSchemaValid(value as Parameters<typeof canonicalProposalSchemaValid>[0]);

interface VerifiedTransferInput {
  readonly authorityDigest: string;
  readonly reviewedArtifactDigests: readonly string[];
  eventFrom(
    record: RecordObject,
    file: Awaited<ReturnType<typeof readExactVerificationFile>>,
  ): LegacyCanonicalVerificationEvent;
}

/** The transfer has no public request surface. Each host supplies a trusted
 * authority adapter, and the shared writer independently replays the record,
 * reconciliation and evidence. The canonical lock precedes the ledger lease. */
export function createLegacyVerificationTransfer<Decision>(
  configured: LegacyVerificationTransferRoots,
  authorize: (
    id: string,
    decision: Decision,
  ) => VerifiedTransferInput | Promise<VerifiedTransferInput>,
) {
  const roots = { ...configured };
  const ledger = new LegacyReviewService(roots.canonicalRoot, roots.ledgerRoot);

  async function pathsFor(id: string) {
    if (!exactLegacyIdentity(id))
      throw new TypeError('Exact canonical product identity is required.');
    const live = await physicalVerificationDirectory(roots.canonicalRoot);
    const privateRoot = await physicalVerificationDirectory(roots.privateCanonicalRoot);
    if (relative(live, privateRoot) === '')
      throw new TypeError('Independent private canonical root required.');
    return { live: join(live, id + '.yaml'), private: join(privateRoot, id + '.yaml') };
  }

  async function examine(id: string, decision: Decision) {
    const authorization = await authorize(id, decision);
    const paths = await pathsFor(id);
    const [before, privateResult, history] = await Promise.all([
      readExactVerificationFile(paths.live),
      readExactVerificationFile(paths.private),
      ledger.verificationHistory(id),
    ]);
    const original = parse(before.bytes.toString('utf8'));
    const result = parse(privateResult.bytes.toString('utf8'));
    if (!validRecord(original) || !validRecord(result))
      throw new TypeError(
        'Original or private verification record failed canonical schema validation.',
      );
    const event = authorization.eventFrom(result, privateResult);
    if (
      event?.policy_version !== LEGACY_VERIFICATION_REVISION ||
      event.component_id !== id ||
      !hasCurrentCanonicalVerification(result)
    )
      throw new TypeError(
        'The private record does not contain a current legacy verification for this identity.',
      );
    const binding = event.origin.approval.binding;
    const latest = history.events.at(-1);
    if (
      latest?.id !== binding.reconciliation_id ||
      history.version !== binding.reconciliation_head ||
      latest.review.binding.physical_target !== paths.live ||
      latest.review.binding.file_digest !== binding.file_digest ||
      latest.review.binding.snapshot !== binding.snapshot ||
      latest.review.binding.content_digest !== binding.content_digest ||
      latest.review.binding.lineage_digest !== binding.lineage_digest ||
      !equal(
        latest.review.reviewed_selection.reviewed_artifact_sha256,
        authorization.reviewedArtifactDigests,
      )
    )
      throw new TypeError(
        'Verification decision does not match exact current reconciliation and evidence.',
      );

    const alreadyPresent = equal(original, result);
    const prior = (original.engineering_verification_history ?? []) as unknown[];
    const evidenceInput = { ...original };
    if (alreadyPresent) {
      delete evidenceInput.verification_status;
      delete evidenceInput.engineering_verification_history;
      if (binding.prior_status !== null) evidenceInput.verification_status = binding.prior_status;
      if (prior.length > 1) evidenceInput.engineering_verification_history = prior.slice(0, -1);
    } else if (
      before.digest !== binding.file_digest ||
      describeLegacyProvenance(paths.live, id, before.bytes).preview_digest !==
        latest.review.binding.preview_digest
    )
      throw new TypeError(
        'Live artifact, snapshot or prior verification history is stale or conflicting.',
      );
    if (canonicalVerificationSnapshot(evidenceInput) !== binding.snapshot)
      throw new TypeError('Completed decision does not bind to the original canonical snapshot.');
    const proposal = alreadyPresent
      ? original
      : {
          ...original,
          verification_status: 'verified',
          engineering_verification_history: [...prior, event],
        };
    if (
      !validRecord(proposal) ||
      !hasCurrentCanonicalVerification(proposal) ||
      !equal(proposal, result)
    )
      throw new TypeError('Only the exact verification status and event append are permitted.');

    await validateLegacyVerificationEvidence(
      {
        assessmentRoot: roots.assessmentRoot,
        snapshotRoot: roots.snapshotRoot,
        assessmentDigest: binding.evidence_digest,
      },
      evidenceInput,
      authorization.reviewedArtifactDigests,
    );
    const data = Buffer.from(
      stringify(proposal, { sortMapEntries: true, aliasDuplicateObjects: false }),
    );
    const state = {
      component_id: id,
      destination: paths.live,
      current_file_digest: before.digest,
      live_generation: before.generation,
      original_file_digest: binding.file_digest,
      original_snapshot: binding.snapshot,
      content_digest: binding.content_digest,
      lineage_digest: binding.lineage_digest,
      prior_history_digest: passportDigest(evidenceInput.engineering_verification_history ?? []),
      reconciliation_id: binding.reconciliation_id,
      reconciliation_head: binding.reconciliation_head,
      assessment_digest: binding.evidence_digest,
      reviewed_artifact_sha256: [...authorization.reviewedArtifactDigests],
      private_file_digest: privateResult.digest,
      private_approval_preview_digest: event.origin.approval.preview_digest,
      event_id: event.id,
      event_digest: passportDigest(event),
      recorded_at: event.recorded_at,
      decision_binding_digest: authorization.authorityDigest,
      proposed_file_digest: verificationFileDigest(data),
      already_present: alreadyPresent,
    };
    return {
      paths,
      data,
      before,
      alreadyPresent,
      proposal,
      preview: {
        ...state,
        preview_digest: passportDigest({ kind: 'legacy-verification-transfer-preview.v1', state }),
        publication_enabled: roots.enablePublication === true,
      },
    };
  }

  return {
    async preview(id: string, decision: Decision) {
      return (await examine(id, decision)).preview;
    },
    async publish(
      id: string,
      decision: Decision,
      expected: { generation: string; preview?: string },
    ) {
      if (roots.enablePublication !== true) throw new Error('Verification transfer is disabled.');
      await authorize(id, decision);
      const paths = await pathsFor(id);
      return withCanonicalRecordLock(paths.live, () =>
        ledger.withVerificationLease(id, async () => {
          const p = await examine(id, decision);
          if (p.paths.live !== paths.live)
            throw new Error('Live target changed under the record lock.');
          if (expected.preview !== undefined && p.preview.preview_digest !== expected.preview)
            throw new Error('Transfer decision is stale. Obtain a new guarded preview.');
          if (p.alreadyPresent)
            return {
              status: 'already_present' as const,
              event_id: p.preview.event_id,
              file_digest: p.before.digest,
            };
          if (p.before.generation !== expected.generation)
            throw new Error('Live file generation changed. Obtain a new guarded preview.');

          // The lease and record lock cover replay and one replacement. The
          // temporary file belongs only to this invocation and cannot be input.
          const temporary = paths.live + '.' + randomUUID() + '.tmp';
          const handle = await open(temporary, 'wx', 0o600);
          let published = false;
          try {
            try {
              await handle.writeFile(p.data);
              await handle.sync();
            } finally {
              await handle.close();
            }
            const current = await examine(id, decision);
            const staged = await readExactVerificationFile(temporary);
            const last = await readExactVerificationFile(paths.live);
            if (
              current.preview.preview_digest !== p.preview.preview_digest ||
              last.generation !== expected.generation ||
              last.digest !== p.before.digest ||
              !staged.bytes.equals(p.data)
            )
              throw new Error('Guarded publication inputs changed before replacement.');
            await rename(temporary, paths.live);
            published = true;
            const saved = await readExactVerificationFile(paths.live);
            const reloaded = parse(saved.bytes.toString('utf8'));
            if (
              !saved.bytes.equals(p.data) ||
              !validRecord(reloaded) ||
              !hasCurrentCanonicalVerification(reloaded) ||
              !equal(p.proposal, reloaded)
            )
              throw new Error('Independent published byte or authority readback failed.');
            return {
              status: 'committed' as const,
              event_id: p.preview.event_id,
              file_digest: saved.digest,
            };
          } finally {
            if (!published) await unlink(temporary).catch(() => {});
          }
        }),
      );
    },
  };
}
