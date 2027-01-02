import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { realpath } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { validateComponentLibraryRecord } from '@expedition/engineering-core';
import { parse, stringify } from 'yaml';
import {
  AUTOMATED_VERIFICATION_REVISION,
  approvedSelectionDigest,
  consumerInterpretationDigest,
  type ApprovedInterpretation,
  type AutomatedVerificationEvent,
  type VerificationPolicy,
  CANONICAL_VERIFICATION_REVISION,
  canonicalEngineeringContent,
  canonicalEngineeringDigest,
  canonicalVerificationSnapshot,
  canonicalLineageDigest,
  canonicalVerificationEventId,
  canonicalVerificationHistoryValid,
  hasCurrentCanonicalVerification,
  verificationMatchesPromotion,
  type CanonicalVerificationEvent,
  type AnyCanonicalVerificationEvent,
  CANONICAL_VERIFICATION_REVISION as PROMOTION_POLICY,
} from '@expedition/engineering-core/canonical-verification';
import { passportDigest } from '@expedition/engineering-core/engineering-passport';
import { artifactDigest, type ProductionApproval } from './production-contracts.js';
import type { ProductionIngestFinalizeResult } from './production-ingest-finalize.js';
import { canonicalProposalSchemaValid } from './promotion.js';
import { releaseAdmissionWitness } from './promotion-write.js';
import { withCanonicalRecordLock } from './canonical-record-lock.js';

export interface VerificationOrigin {
  readonly job_id: string;
  readonly approval: ProductionApproval;
  readonly finalization: ProductionIngestFinalizeResult;
}
export const verificationPromotionBinding = (
  origin: VerificationOrigin,
): CanonicalVerificationEvent['promotion_binding'] => {
  const f = origin.finalization;
  if (
    origin.approval.decision !== 'approved' ||
    f.promotion.result.status !== 'success' ||
    f.write_result.status !== 'written' ||
    f.promotion.review.id !== origin.approval.id ||
    !f.write_result.proposal ||
    artifactDigest(f.write_result.proposal) !== artifactDigest(f.promotion.result.proposal)
  )
    throw new Error(
      'Engineering verification requires a successful explicit approved promotion and completed canonical write.',
    );
  return {
    job_id: origin.job_id,
    approval_digest: artifactDigest(origin.approval),
    promotion_digest: artifactDigest(f.promotion),
    write_digest: artifactDigest(f.write_result),
  };
};

const pathFor = async (root: string, origin: VerificationOrigin): Promise<string> => {
  verificationPromotionBinding(origin);
  const id = origin.finalization.write_result.proposal!.id;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]+$/.test(id))
    throw new Error('Unsafe canonical verification identity.');
  const destination = origin.finalization.write_result.path;
  if (typeof destination !== 'string' || !isAbsolute(destination))
    throw new Error('Durable canonical write destination is missing or not absolute.');
  const configuredRoot = resolve(root),
    expected = join(configuredRoot, `${id}.yaml`);
  const within = relative(configuredRoot, resolve(destination));
  // Host path.relative owns Windows drive/case semantics. A successful durable
  // write must identify this exact leaf, not a same-ID record in a changed root.
  if (
    !within ||
    within === '..' ||
    within.startsWith(`..${sep}`) ||
    isAbsolute(within) ||
    relative(expected, resolve(destination)) !== ''
  )
    throw new Error(
      'Durable canonical write destination does not match the configured canonical root and identity.',
    );
  const physicalRoot = await realpath(configuredRoot),
    physicalDestination = await realpath(destination);
  if (relative(join(physicalRoot, `${id}.yaml`), physicalDestination) !== '')
    throw new Error('Durable canonical write destination escapes its physical canonical root.');
  return physicalDestination;
};

const readPreviewAt = async (
  path: string,
  origin: VerificationOrigin,
  approved?: ApprovedVerification,
) => {
  const record = parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  // Report the precise path even when an omission also breaks the schema.
  if (approved && record && typeof record === 'object')
    assertApprovedInterpretation(approved, record);
  if (
    !canonicalProposalSchemaValid(record as never) ||
    record.id !== origin.finalization.write_result.proposal!.id ||
    (record.engineering_verification_history !== undefined &&
      !canonicalVerificationHistoryValid(record))
  )
    throw new Error('Canonical verification record or history is invalid.');
  const history = record.engineering_verification_history as
    AnyCanonicalVerificationEvent[] | undefined;
  if (
    history?.some(
      (event) =>
        (event.policy_version === PROMOTION_POLICY ||
          event.policy_version === AUTOMATED_VERIFICATION_REVISION) &&
        !verificationMatchesPromotion(event, verificationPromotionBinding(origin)),
    )
  )
    throw new Error('Canonical verification history does not match this durable promotion.');
  return {
    record,
    snapshot: canonicalVerificationSnapshot(record),
    content_digest: canonicalEngineeringDigest(record),
    current: record.verification_status === 'verified' && hasCurrentCanonicalVerification(record),
  };
};

// Visual source locators include the exact decision digest. A content-only
// acknowledgment must never stand in for inspecting the source pages.
export function visualFactLocators(record: Record<string, unknown>) {
  const profile = record.engineering_profile as
    { source_specification?: { facts?: { locator: string }[] } } | undefined;
  return [
    ...new Set(
      (profile?.source_specification?.facts ?? [])
        .map((x) => x.locator)
        .filter((x) => x?.startsWith('visual.v1/')),
    ),
  ];
}
export const readEngineeringVerificationPreview = async (
  root: string,
  origin: VerificationOrigin,
) => readPreviewAt(await pathFor(root, origin), origin);

/** Separate explicit local-human authority. Intent is bound to the WHOLE disk
 * snapshot (including history), preventing replay even when engineering content
 * is unchanged. Server owns origin and time; the caller supplies only the label
 * and snapshot they reviewed. No claim of authenticated identity is made. */
export const verifyCanonicalEngineering = async (request: {
  readonly approved?: ApprovedVerification;
  readonly inspected_visual_locators?: readonly string[];
  readonly root: string;
  readonly origin: VerificationOrigin;
  readonly expected_snapshot: string;
  readonly operator_label: string;
  readonly recorded_at: string;
}): Promise<CanonicalVerificationEvent> => {
  if (!request.operator_label.trim() || !Number.isFinite(Date.parse(request.recorded_at)))
    throw new Error('Verification needs an operator label and explicit valid timestamp.');
  const path = await pathFor(request.root, request.origin);
  return withCanonicalRecordLock(path, async () => {
    // Re-prove configuration under the lock, then read and replace the same
    // proven physical destination. A root redirect must not change the record
    // read while the write still targets a previously locked file.
    if (relative(path, await pathFor(request.root, request.origin)) !== '')
      throw new Error('Durable canonical write destination changed during verification.');
    const preview = await readPreviewAt(path, request.origin);
    const locators = visualFactLocators(preview.record);
    if (
      locators.length &&
      JSON.stringify(locators) !== JSON.stringify(request.inspected_visual_locators)
    )
      throw Error('Visual evidence inspection is missing or stale');
    if (preview.snapshot !== request.expected_snapshot)
      throw new Error('Canonical verification snapshot is stale.');
    const record = preview.record;
    if (request.approved) assertApprovedInterpretation(request.approved, record);
    if (!Array.isArray(record.source_refs) || !record.source_refs.length)
      throw new Error('Canonical source/evidence lineage is required for verification.');
    const history = (record.engineering_verification_history ?? []) as CanonicalVerificationEvent[];
    const content: Omit<CanonicalVerificationEvent, 'id'> = {
      revision: history.length + 1,
      policy_version: CANONICAL_VERIFICATION_REVISION,
      actor: { kind: 'operator_label', identifier: request.operator_label.trim() },
      authority_boundary: 'trusted_local_operator',
      recorded_at: request.recorded_at,
      component_id: String(record.id),
      content_snapshot: canonicalEngineeringContent(record),
      content_digest: preview.content_digest,
      lineage_digest: canonicalLineageDigest(record),
      promotion_binding: verificationPromotionBinding(request.origin),
      ...(history.length ? { previous_event_digest: passportDigest(history.at(-1)) } : {}),
    };
    const event = { id: canonicalVerificationEventId(content), ...content };
    await persistVerification(path, record, event, history);
    return event;
  });
};

async function persistVerification(
  path: string,
  record: Record<string, unknown>,
  event: AnyCanonicalVerificationEvent,
  history: AnyCanonicalVerificationEvent[],
) {
  const proposal = {
    ...record,
    verification_status: 'verified',
    engineering_verification_history: [...history, event],
  };
  if (
    !canonicalProposalSchemaValid(proposal as never) ||
    !hasCurrentCanonicalVerification(proposal)
  )
    throw new Error('Engineering verification failed reconstruction.');
  const temp = `${path}.${randomUUID()}.tmp`;
  // One canonical replacement persists state and its event together. Cleanup
  // owns only our unique temporary file; the previous canonical file is never
  // unlinked before replacement. All supported real writers share the lock.
  // Snapshot values may share in-memory references with the live record.
  // Emit value copies: sorted YAML aliases can otherwise precede their anchors,
  // and content identity is a JSON value identity, not object-reference identity.
  try {
    await writeFile(
      temp,
      stringify(proposal, { sortMapEntries: true, aliasDuplicateObjects: false }),
      { flag: 'wx' },
    );
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
export interface ApprovedVerification {
  readonly policy: VerificationPolicy;
  readonly approval_digest: string;
  readonly expected: Record<string, unknown>;
  readonly interpretation: ApprovedInterpretation;
}

// Exact content comes from the proposal at approval, never the writer's
// return value. Re-run the ordinary loader and property qualifications on
// the separately reopened content. No assumptions about installed fit.
export function bindApprovedVerification(
  approval: ProductionApproval,
  proposal: Record<string, unknown>,
  scope: string,
  policy: VerificationPolicy,
): ApprovedVerification {
  if (
    approval.decision !== 'approved' ||
    !approval.reviewer_id.trim() ||
    proposal.verification_status !== 'unverified' ||
    proposal.engineering_verification_history !== undefined
  )
    throw Error('Missing independent human approval or unexpected prior authority');
  const expected = canonicalEngineeringContent(proposal);
  return {
    policy,
    approval_digest: artifactDigest(approval),
    expected,
    interpretation: {
      approved_digest: canonicalEngineeringDigest(proposal),
      consumer_digest: consumerInterpretationDigest(proposal),
      scope_digest: scope,
      selection_digest: approvedSelectionDigest(artifactDigest(approval), scope, expected),
    },
  };
}

export class InterpretationMismatch extends Error {
  constructor(readonly differences: string[]) {
    super('Approved content differs at ' + differences.join(', '));
  }
}
// Preserve decision-local corrections. Never return values or document
// excerpts in transport errors. Arrays retain order and missing keys matter.
function differences(a: unknown, b: unknown, root = ''): string[] {
  if (a === b) return [];
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return [root || '/'];
  const l = a as Record<string, unknown>,
    r = b as Record<string, unknown>;
  return [...new Set([...Object.keys(l), ...Object.keys(r)])].sort().flatMap((k) => {
    const path = root + '/' + k.replaceAll('~', '~0').replaceAll('/', '~1');
    return !Object.hasOwn(l, k) || !Object.hasOwn(r, k) ? [path] : differences(l[k], r[k], path);
  });
}
export function assertApprovedInterpretation(
  binding: ApprovedVerification,
  record: Record<string, unknown>,
) {
  const delta = differences(binding.expected, canonicalEngineeringContent(record));
  if (delta.length) throw new InterpretationMismatch(delta);
  const loaded = validateComponentLibraryRecord(record);
  if (!loaded.ok) throw new InterpretationMismatch(['/component']);
  const decoded = loaded.value as unknown as Record<string, unknown>;
  if (
    binding.interpretation.approved_digest !== canonicalEngineeringDigest(record) ||
    binding.interpretation.approved_digest !== canonicalEngineeringDigest(decoded) ||
    binding.interpretation.consumer_digest !== consumerInterpretationDigest(decoded)
  )
    throw new InterpretationMismatch(['/engineering_profile']);
}

// Run only after the successful admission receipt has been durably saved.
// The second read under the same lock also reconciles an interruption
// between the canonical replacement and saving its job-side acknowledgement.
export async function verifyApprovedAdmission(
  root: string,
  origin: VerificationOrigin,
  binding: ApprovedVerification,
  recorded_at: string,
  strict: boolean,
  ticket?: string,
  previousEvent?: string,
) {
  const path = await pathFor(root, origin);
  const promotion = verificationPromotionBinding(origin);
  if (promotion.approval_digest !== binding.approval_digest)
    throw new InterpretationMismatch(['/approval']);
  assertApprovedInterpretation(binding, origin.finalization.promotion.result.proposal!);
  return withCanonicalRecordLock(path, async () => {
    if (relative(path, await pathFor(root, origin)) !== '')
      throw Error('Verification destination changed');
    const preview = await readPreviewAt(path, origin, binding);
    if (ticket) await releaseAdmissionWitness(path, ticket);
    const history = preview.record.engineering_verification_history as
      AnyCanonicalVerificationEvent[] | undefined;
    if (previousEvent && history?.at(-1)?.id !== previousEvent)
      throw new InterpretationMismatch(['/engineering_verification_history']);
    if (history) {
      const last = history.at(-1)!;
      if (
        !preview.current ||
        (last.policy_version === AUTOMATED_VERIFICATION_REVISION
          ? strict ||
            binding.policy !== 'automatic' ||
            passportDigest(binding.interpretation) !== passportDigest(last.interpretation)
          : !strict ||
            last.policy_version !== PROMOTION_POLICY ||
            last.actor.identifier === origin.approval.reviewer_id)
      )
        throw new InterpretationMismatch(['/engineering_verification_history']);
      return last.id;
    }
    if (
      preview.record.verification_status !== 'unverified' ||
      !Array.isArray(preview.record.source_refs) ||
      !preview.record.source_refs.length
    )
      throw new InterpretationMismatch(['/verification_status', '/source_refs']);
    if (strict || binding.policy === 'independent-person') return null;
    const content: Omit<AutomatedVerificationEvent, 'id'> = {
      policy_version: AUTOMATED_VERIFICATION_REVISION,
      revision: 1,
      authority_boundary: 'approved_content_replay',
      component_id: String(preview.record.id),
      content_snapshot: canonicalEngineeringContent(preview.record),
      content_digest: preview.content_digest,
      lineage_digest: canonicalLineageDigest(preview.record),
      promotion_binding: promotion,
      recorded_at,
      approved_content: binding.expected,
      interpretation: binding.interpretation,
    };
    const event = { id: canonicalVerificationEventId(content), ...content };
    await persistVerification(path, preview.record, event, []);
    const reopened = await readPreviewAt(path, origin);
    assertApprovedInterpretation(binding, reopened.record);
    if (
      !reopened.current ||
      passportDigest(reopened.record.engineering_verification_history) !== passportDigest([event])
    )
      throw Error('Persisted verification receipt changed');
    return event.id;
  });
}
