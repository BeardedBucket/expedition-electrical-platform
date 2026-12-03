import { open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, join, normalize, relative } from 'node:path';
import { parse, stringify } from 'yaml';
import {
  artifactDigest,
  canonicalProposalSchemaValid,
  describeLegacyProvenance,
  exactLegacyIdentity,
  physicalVerificationDirectory,
  readExactVerificationFile,
  validateLegacyVerificationEvidence,
  withCanonicalRecordLock,
} from '@expedition/ingestion';
import {
  canonicalEngineeringContent,
  canonicalVerificationEventId,
  canonicalVerificationHistoryValid,
  hasCurrentCanonicalVerification,
  LEGACY_VERIFICATION_CONFIRMATION,
  LEGACY_VERIFICATION_REVISION,
  legacyVerificationPreviewDigest,
  type AnyCanonicalVerificationEvent,
  type LegacyCanonicalVerificationEvent,
  type LegacyVerificationBinding,
} from '@expedition/engineering-core/canonical-verification';
import { passportDigest } from '@expedition/engineering-core/engineering-passport';
import { LegacyReviewService } from './legacy-review-service.js';

interface RelocatedCanonicalInput {
  readonly originalCanonicalTarget: string;
  readonly originalReconciliationPreview: string;
  readonly originalFileDigest: string;
  readonly ledgerDigest: string;
  readonly ledgerHead: string;
}

export interface LegacyVerificationDeployment {
  canonicalRoot: string;
  ledgerRoot: string;
  assessmentRoot: string;
  snapshotRoot: string;
  /** Deployment pins only. The caller supplies the selected ID and intent. */
  products: Record<string, string | null>;
  /** Optional owner pins for an exact copy in a physically private deployment.
   * They identify an already reconciled origin. They never authorize access or
   * publication at the original path. */
  relocatedCanonicalInputs?: Record<string, RelocatedCanonicalInput>;
  enablePublication: boolean;
  ownerLabel: string;
}

/** Shared by the owner CLI and configured deployment tests. This parses
 * archived configuration only. Windows owner/path trust stays in the launcher. */
export async function readLegacyVerificationDeployment(path: string) {
  const file = await readExactVerificationFile(path);
  const deployment = JSON.parse(file.bytes.toString('utf8')) as LegacyVerificationDeployment;
  const isMapping = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
  const sha256 = /^sha256:[a-f0-9]{64}$/;
  const pin = (value: unknown) => typeof value === 'string' && sha256.test(value);
  if (
    !isMapping(deployment) ||
    ![
      deployment.canonicalRoot,
      deployment.ledgerRoot,
      deployment.assessmentRoot,
      deployment.snapshotRoot,
    ].every((root) => typeof root === 'string' && isAbsolute(root)) ||
    !isMapping(deployment.products) ||
    typeof deployment.enablePublication !== 'boolean' ||
    typeof deployment.ownerLabel !== 'string' ||
    !deployment.ownerLabel.trim() ||
    Object.entries(deployment.products).some(
      ([id, value]) => !exactLegacyIdentity(id) || (value !== null && !pin(value)),
    )
  )
    throw new TypeError('Invalid owner maintenance deployment configuration.');
  const relocated = deployment.relocatedCanonicalInputs;
  if (
    relocated !== undefined &&
    (!isMapping(relocated) ||
      Object.keys(relocated).length !== Object.keys(deployment.products).length ||
      Object.entries(relocated).some(
        ([id, item]) =>
          !Object.hasOwn(deployment.products, id) ||
          !isMapping(item) ||
          typeof item.originalCanonicalTarget !== 'string' ||
          !isAbsolute(item.originalCanonicalTarget) ||
          ![
            item.originalReconciliationPreview,
            item.originalFileDigest,
            item.ledgerDigest,
            item.ledgerHead,
          ].every(pin),
      ))
  )
    throw new TypeError('Invalid relocated canonical input pins.');
  return { file, deployment };
}

interface ApprovalIntent {
  decision: typeof LEGACY_VERIFICATION_CONFIRMATION;
  preview_digest: string;
  rationale: string;
}

/** Internal maintenance implementation. Deliberately absent from the runtime
 * package index and operator HTTP API. The owner CLI enforces the OS boundary. */
export class LegacyContentVerification {
  private readonly deployment: LegacyVerificationDeployment;
  private readonly ledger: LegacyReviewService;

  constructor(deployment: LegacyVerificationDeployment) {
    this.deployment = structuredClone(deployment);
    this.ledger = new LegacyReviewService(deployment.canonicalRoot, deployment.ledgerRoot);
  }

  private async target(id: string) {
    if (!exactLegacyIdentity(id) || !Object.hasOwn(this.deployment.products, id))
      throw Error('Canonical identity is outside the deployment allowlist');
    return join(await physicalVerificationDirectory(this.deployment.canonicalRoot), id + '.yaml');
  }

  private async read(id: string) {
    const path = await this.target(id);
    const file = await readExactVerificationFile(path);
    const record = parse(file.bytes.toString('utf8')) as Record<string, unknown>;
    if (!canonicalProposalSchemaValid(record as never) || record.id !== id)
      throw Error('Canonical verification target has invalid schema or identity');
    if (
      record.engineering_verification_history !== undefined &&
      !canonicalVerificationHistoryValid(record)
    )
      throw Error('Existing verification history is invalid');
    return { path, file, record, state: describeLegacyProvenance(path, id, file.bytes) };
  }

  async preview(id: string) {
    const { record, state, file } = await this.read(id);
    const blockers: string[] = [];
    const ledger = await this.ledger.verificationHistory(id);
    const reconciliation = ledger.events.at(-1);
    const relocationPins = this.deployment.relocatedCanonicalInputs;
    if (relocationPins !== undefined) {
      const pin =
        relocationPins && Object.hasOwn(relocationPins, id) ? relocationPins[id] : undefined;
      const originalTarget = pin?.originalCanonicalTarget;
      const original = reconciliation?.review.binding;
      const { preview_digest: _, ...privateBinding } = state;
      if (
        !pin ||
        typeof originalTarget !== 'string' ||
        !isAbsolute(originalTarget) ||
        normalize(originalTarget) !== originalTarget ||
        basename(originalTarget) !== id + '.yaml' ||
        relative(originalTarget, state.physical_target) === '' ||
        !original ||
        originalTarget !== original.physical_target ||
        pin.originalFileDigest !== state.file_digest ||
        pin.originalReconciliationPreview !== original.preview_digest ||
        pin.ledgerHead !== ledger.version ||
        artifactDigest({ ...privateBinding, physical_target: originalTarget }) !==
          original.preview_digest
      ) {
        blockers.push('Private copy does not match the owner-pinned canonical reconciliation');
      } else {
        // Exact copied bytes protect historical formatting/bytes in addition
        // to the ledger service's semantic chain validation. Never read from
        // originalTarget. The approval generation must be the private file.
        const copiedLedger = await readExactVerificationFile(
          join(await physicalVerificationDirectory(this.deployment.ledgerRoot), id + '.json'),
        );
        if (copiedLedger.digest !== pin.ledgerDigest)
          blockers.push('Private ledger bytes differ from the owner-pinned copy');
      }
    } else if (
      !reconciliation ||
      reconciliation.review.binding.preview_digest !== state.preview_digest
    ) {
      blockers.push('Missing or stale exact current-content reconciliation');
    }
    if (state.current_verified) blockers.push('Content already carries current verification');
    const pin = this.deployment.products[id];
    let evidence: Awaited<ReturnType<typeof validateLegacyVerificationEvidence>> | undefined;
    if (!pin) blockers.push('Missing independently reviewed deployment evidence packet');
    else {
      try {
        evidence = await validateLegacyVerificationEvidence(
          { ...this.deployment, assessmentDigest: pin },
          record,
          reconciliation?.review.reviewed_selection.reviewed_artifact_sha256 ?? [],
        );
      } catch (error) {
        blockers.push(error instanceof Error ? error.message : String(error));
      }
    }
    const binding: LegacyVerificationBinding | null =
      reconciliation && evidence && !blockers.length
        ? {
            component_id: id,
            leaf: id + '.yaml',
            target_generation: file.generation,
            file_digest: file.digest,
            snapshot: state.snapshot,
            content_digest: state.content_digest,
            lineage_digest: state.lineage_digest,
            reconciliation_id: reconciliation.id,
            reconciliation_head: ledger.version,
            evidence_digest: evidence.digest,
            prior_status: (record.verification_status ??
              null) as LegacyVerificationBinding['prior_status'],
          }
        : null;
    return {
      state,
      record,
      reconciliation: reconciliation ?? null,
      reconciliation_head: ledger.version,
      evidence: evidence ?? null,
      blockers,
      binding,
      eligible: binding !== null,
      origin: 'legacy_current_content' as const,
      target_generation: file.generation,
      publication_enabled: this.deployment.enablePublication === true,
      approval_preview_digest: binding ? legacyVerificationPreviewDigest(binding) : null,
    };
  }

  async publish(id: string, intent: ApprovalIntent) {
    if (this.deployment.enablePublication !== true)
      throw Error('Legacy verification publication is disabled');
    if (
      !intent ||
      Object.keys(intent).sort().join(',') !== 'decision,preview_digest,rationale' ||
      intent.decision !== LEGACY_VERIFICATION_CONFIRMATION ||
      typeof intent.rationale !== 'string' ||
      !intent.rationale.trim() ||
      typeof intent.preview_digest !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(intent.preview_digest) ||
      !this.deployment.ownerLabel.trim()
    )
      throw Error('Explicit exact-content approval and rationale required');
    const selected = { ...intent, rationale: intent.rationale.trim() };
    const path = await this.target(id);
    const committed = async () => {
      const { record } = await this.read(id);
      const history = record.engineering_verification_history as
        AnyCanonicalVerificationEvent[] | undefined;
      return history?.find(
        (event): event is LegacyCanonicalVerificationEvent =>
          event.policy_version === LEGACY_VERIFICATION_REVISION &&
          event.origin.approval.preview_digest === selected.preview_digest &&
          event.origin.approval.rationale === selected.rationale &&
          event.actor.identifier === this.deployment.ownerLabel,
      );
    };
    try {
      return await withCanonicalRecordLock(path, () =>
        this.ledger.withVerificationLease(id, async () => {
          const existing = await committed();
          if (existing) return { status: 'already_committed' as const, event: existing };
          const preview = await this.preview(id);
          if (!preview.binding || preview.approval_preview_digest !== selected.preview_digest)
            throw Error(
              'Legacy approval preview is stale or blocked: ' + preview.blockers.join('; '),
            );
          const history = (preview.record.engineering_verification_history ??
            []) as AnyCanonicalVerificationEvent[];
          const actor = { kind: 'operator_label' as const, identifier: this.deployment.ownerLabel };
          const recorded_at = new Date().toISOString();
          const approval = { ...selected, actor, recorded_at, binding: preview.binding };
          const content: Omit<LegacyCanonicalVerificationEvent, 'id'> = {
            revision: history.length + 1,
            policy_version: LEGACY_VERIFICATION_REVISION,
            actor,
            authority_boundary: 'trusted_local_operator',
            recorded_at,
            component_id: id,
            content_digest: preview.binding.content_digest,
            lineage_digest: preview.binding.lineage_digest,
            content_snapshot: canonicalEngineeringContent(preview.record),
            origin: {
              kind: 'legacy_current_content',
              approval,
              approval_digest: passportDigest(approval),
            },
            ...(history.length ? { previous_event_digest: passportDigest(history.at(-1)) } : {}),
          };
          const event = { ...content, id: canonicalVerificationEventId(content) };
          const proposal = {
            ...preview.record,
            verification_status: 'verified',
            engineering_verification_history: [...history, event],
          };
          if (
            !canonicalProposalSchemaValid(proposal as never) ||
            !hasCurrentCanonicalVerification(proposal)
          )
            throw Error('Legacy verification event failed reconstruction');
          const serialized = stringify(proposal, {
            sortMapEntries: true,
            aliasDuplicateObjects: false,
          });
          // Only this invocation owns this exclusive temporary name. Abandoned
          // siblings never become inputs. The flush precedes a single publication.
          const temp = path + '.' + randomUUID() + '.tmp';
          const handle = await open(temp, 'wx', 0o600);
          let published = false;
          try {
            try {
              await handle.writeFile(serialized);
              await handle.sync();
            } finally {
              await handle.close();
            }
            const current = await this.preview(id);
            if (
              current.approval_preview_digest !== selected.preview_digest ||
              (await this.target(id)) !== path
            )
              throw Error('Legacy verification inputs changed before publication');
            const final = await readExactVerificationFile(path);
            if (
              final.generation !== preview.binding.target_generation ||
              final.digest !== preview.binding.file_digest
            )
              throw Error('Canonical file changed before publication');
            await rename(temp, path);
            published = true;
            const persisted = await this.read(id);
            if (
              !persisted.file.bytes.equals(Buffer.from(serialized)) ||
              !hasCurrentCanonicalVerification(persisted.record)
            )
              throw Error('Published verification readback differed from the intended record');
            return { status: 'committed' as const, event };
          } finally {
            if (!published) await unlink(temp).catch(() => {});
          }
        }),
      );
    } catch (error) {
      // Cleanup failure or a lost rename acknowledgement cannot justify a
      // second append. Recover only the exact persisted decision.
      const existing = await committed().catch(() => undefined);
      if (existing) return { status: 'already_committed' as const, event: existing };
      throw error;
    }
  }
}
