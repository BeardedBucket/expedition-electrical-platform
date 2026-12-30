import type { SourceGroundedFact } from './source-grounded-draft.js';
import { qualifyEngineeringProperty } from './qualified-engineering-properties.js';
import {
  digestPortableText,
  isOwnedPortableSnapshot,
  passportDigest,
  serializePassportValue,
} from './portable-json.js';

export const CANONICAL_VERIFICATION_REVISION = 'canonical-engineering-verification.v1';
export const LEGACY_VERIFICATION_REVISION = 'canonical-engineering-verification.v2';
export const LEGACY_VERIFICATION_CONFIRMATION = 'approve_exact_legacy_content_verification';
export interface CanonicalVerificationEvent {
  readonly id: string;
  readonly revision: number;
  readonly policy_version: typeof CANONICAL_VERIFICATION_REVISION;
  readonly actor: { readonly kind: 'operator_label'; readonly identifier: string };
  readonly authority_boundary: 'trusted_local_operator';
  readonly recorded_at: string;
  readonly component_id: string;
  readonly content_digest: string;
  readonly content_snapshot: Record<string, unknown>;
  readonly lineage_digest: string;
  readonly promotion_binding: {
    readonly job_id: string;
    readonly approval_digest: string;
    readonly promotion_digest: string;
    readonly write_digest: string;
  };
  readonly previous_event_digest?: string;
}

export interface LegacyVerificationBinding {
  readonly component_id: string;
  readonly leaf: string;
  readonly target_generation: string;
  readonly file_digest: string;
  readonly snapshot: string;
  readonly content_digest: string;
  readonly lineage_digest: string;
  readonly reconciliation_id: string;
  readonly reconciliation_head: string;
  readonly evidence_digest: string;
  readonly prior_status: 'unverified' | 'verified' | null;
}

export interface LegacyVerificationApproval {
  readonly decision: typeof LEGACY_VERIFICATION_CONFIRMATION;
  readonly actor: CanonicalVerificationEvent['actor'];
  readonly recorded_at: string;
  readonly rationale: string;
  readonly binding: LegacyVerificationBinding;
  readonly preview_digest: string;
}

export interface LegacyCanonicalVerificationEvent extends Omit<
  CanonicalVerificationEvent,
  'policy_version' | 'promotion_binding'
> {
  readonly policy_version: typeof LEGACY_VERIFICATION_REVISION;
  readonly origin: {
    readonly kind: 'legacy_current_content';
    readonly approval: LegacyVerificationApproval;
    readonly approval_digest: string;
  };
}
export const AUTOMATED_VERIFICATION_REVISION = 'canonical-engineering-verification.v3';
export type VerificationPolicy = 'automatic' | 'independent-person';
export interface ApprovedInterpretation {
  readonly approved_digest: string;
  readonly consumer_digest: string;
  readonly scope_digest: string;
  readonly selection_digest: string;
}
// No operator identity is minted. The event is a replay receipt rooted in a
// distinct, pre-write human approval held by the trusted ingestion job.
export interface AutomatedVerificationEvent extends Omit<
  CanonicalVerificationEvent,
  'actor' | 'authority_boundary' | 'policy_version'
> {
  readonly policy_version: typeof AUTOMATED_VERIFICATION_REVISION;
  readonly authority_boundary: 'approved_content_replay';
  readonly approved_content: Record<string, unknown>;
  readonly interpretation: ApprovedInterpretation;
}

export type AnyCanonicalVerificationEvent =
  CanonicalVerificationEvent | LegacyCanonicalVerificationEvent | AutomatedVerificationEvent;

/** Conservative whole-record binding: only authority state and its own history
 * are excluded to avoid a self-referential digest. Evidence, amendments, model
 * identity and all unknown future engineering fields participate. Even a metadata
 * change may require reauthorization; no blacklist of engineering fields can
 * silently miss a future assertion. Hashes provide identity, not authentication. */
export const canonicalEngineeringContent = (
  record: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(record).filter(
      ([k]) => !['verification_status', 'engineering_verification_history'].includes(k),
    ),
  );
export const canonicalEngineeringDigest = (record: Record<string, unknown>): string =>
  passportDigest(canonicalEngineeringContent(record));
export const canonicalVerificationSnapshot = (record: Record<string, unknown>): string =>
  passportDigest(record);
export const canonicalLineageDigest = (record: Record<string, unknown>): string =>
  passportDigest({
    source_refs: record.source_refs ?? null,
    amendment_history: record.amendment_history ?? null,
    ...(record.current_source_bindings
      ? { current_source_bindings: record.current_source_bindings }
      : {}),
  });
// Bind the interpretation used by ordinary consumers, including withheld
// properties. Never turn eligibility into a presumption of operating fit.
// A change in qualification results invalidates automatic authority.
export function consumerInterpretationDigest(record: Record<string, unknown>) {
  const profile = record.engineering_profile as
    { source_specification?: { facts: SourceGroundedFact[] } } | undefined;
  const properties = (profile?.source_specification?.facts ?? []).map((fact) => {
    const q = qualifyEngineeringProperty(fact, 'functional-v1');
    return { fact, typed: q.typed, missing: q.missing, errors: q.representation_errors };
  });
  return passportDigest({
    properties,
    profile: profile ?? null,
    interfaces: record.ports ?? null,
    paths: record.power_paths ?? null,
    role: record.product_role ?? null,
  });
}

export const canonicalVerificationEventId = (
  event:
    | Omit<CanonicalVerificationEvent, 'id'>
    | Omit<LegacyCanonicalVerificationEvent, 'id'>
    | Omit<AutomatedVerificationEvent, 'id'>,
): string => `engineering-verification.${passportDigest(event).slice(7)}`;

export const canonicalVerificationHistoryValid = (record: Record<string, unknown>): boolean => {
  const history = record.engineering_verification_history;
  // A status string carries no content-bound authority. Absence is normal for
  // an unverified record, but it is not a valid verification history.
  if (history === undefined) return false;
  if (!Array.isArray(history) || !history.length) return false;
  try {
    const approvals = new Set<string>();
    for (const [i, raw] of history.entries()) {
      const e = raw as AnyCanonicalVerificationEvent;
      if (
        !e ||
        ![
          CANONICAL_VERIFICATION_REVISION,
          LEGACY_VERIFICATION_REVISION,
          AUTOMATED_VERIFICATION_REVISION,
        ].includes(e.policy_version) ||
        e.revision !== i + 1 ||
        e.component_id !== record.id ||
        (e.policy_version === AUTOMATED_VERIFICATION_REVISION
          ? !automatedEventValid(e)
          : e.actor?.kind !== 'operator_label' ||
            !e.actor.identifier.trim() ||
            e.authority_boundary !== 'trusted_local_operator') ||
        !Number.isFinite(Date.parse(e.recorded_at)) ||
        e.content_digest !== passportDigest(e.content_snapshot) ||
        e.content_snapshot.id !== e.component_id ||
        e.lineage_digest !== canonicalLineageDigest(e.content_snapshot) ||
        e.previous_event_digest !== (i ? passportDigest(history[i - 1]) : undefined)
      )
        return false;
      if (e.policy_version === CANONICAL_VERIFICATION_REVISION) {
        if (
          'origin' in e ||
          Object.keys(e.promotion_binding ?? {})
            .sort()
            .join(',') !== 'approval_digest,job_id,promotion_digest,write_digest' ||
          !e.promotion_binding.job_id ||
          ![
            e.promotion_binding.approval_digest,
            e.promotion_binding.promotion_digest,
            e.promotion_binding.write_digest,
          ].every(isVerificationDigest)
        )
          return false;
      } else if (e.policy_version === LEGACY_VERIFICATION_REVISION) {
        if (
          !legacyEventValid(e, history.slice(0, i)) ||
          approvals.has(e.origin.approval.preview_digest)
        )
          return false;
        approvals.add(e.origin.approval.preview_digest);
      }
      const { id, ...content } = e;
      if (
        id !== canonicalVerificationEventId(content) ||
        serializePassportValue(e.content_snapshot) !==
          serializePassportValue(canonicalEngineeringContent(e.content_snapshot))
      )
        return false;
    }
    return true;
  } catch {
    return false;
  }
};

const isVerificationDigest = (value: unknown) =>
  typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

const exactKeys = (value: object, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

export const legacyVerificationPreviewDigest = (binding: LegacyVerificationBinding) =>
  passportDigest({ kind: 'legacy-current-content-preview.v1', binding });

// Bind the selection before admission. A downstream reader can compare this
// commitment without depending on a live job store. Ordinary recovery also
// checks the independent job, even when the file's own hashes are coherent.
export function approvedSelectionDigest(
  approval: string,
  scope: string,
  expected: Record<string, unknown>,
) {
  return passportDigest({ approval, scope, expected });
}
function automatedEventValid(event: AutomatedVerificationEvent) {
  const x = event.interpretation,
    b = event.promotion_binding;
  return (
    event.revision === 1 &&
    event.authority_boundary === 'approved_content_replay' &&
    exactKeys(event, [
      'id',
      'revision',
      'authority_boundary',
      'policy_version',
      'recorded_at',
      'component_id',
      'content_snapshot',
      'content_digest',
      'lineage_digest',
      'promotion_binding',
      'interpretation',
      'approved_content',
    ]) &&
    exactKeys(x, ['approved_digest', 'consumer_digest', 'scope_digest', 'selection_digest']) &&
    exactKeys(b, ['job_id', 'approval_digest', 'promotion_digest', 'write_digest']) &&
    typeof b.job_id === 'string' &&
    !!b.job_id.trim() &&
    [b.approval_digest, b.promotion_digest, b.write_digest, x.scope_digest].every(
      isVerificationDigest,
    ) &&
    // A correctly rehashed disk snapshot still cannot grant authority to
    // changes outside the separately retained pre-admission selection.
    serializePassportValue(event.approved_content) ===
      serializePassportValue(event.content_snapshot) &&
    x.selection_digest ===
      approvedSelectionDigest(b.approval_digest, x.scope_digest, event.content_snapshot) &&
    x.approved_digest === event.content_digest &&
    x.consumer_digest === consumerInterpretationDigest(event.content_snapshot)
  );
}

function legacyEventValid(event: LegacyCanonicalVerificationEvent, prior: unknown[]) {
  const { origin, content_snapshot: content } = event;
  const approval = origin?.approval;
  const binding = approval?.binding;
  const keys = [
    'component_id',
    'leaf',
    'target_generation',
    'file_digest',
    'snapshot',
    'content_digest',
    'lineage_digest',
    'reconciliation_id',
    'reconciliation_head',
    'evidence_digest',
    'prior_status',
  ];
  const eventKeys = [
    'id',
    'revision',
    'policy_version',
    'actor',
    'authority_boundary',
    'recorded_at',
    'component_id',
    'content_digest',
    'content_snapshot',
    'lineage_digest',
    'origin',
    ...(prior.length ? ['previous_event_digest'] : []),
  ];
  if (
    !binding ||
    !exactKeys(event, eventKeys) ||
    !exactKeys(event.actor, ['kind', 'identifier']) ||
    !exactKeys(binding, keys) ||
    !exactKeys(origin, ['kind', 'approval', 'approval_digest']) ||
    !exactKeys(approval, [
      'decision',
      'actor',
      'recorded_at',
      'rationale',
      'binding',
      'preview_digest',
    ]) ||
    origin.kind !== 'legacy_current_content' ||
    'promotion_binding' in event ||
    approval.decision !== LEGACY_VERIFICATION_CONFIRMATION ||
    typeof approval.rationale !== 'string' ||
    !approval.rationale.trim() ||
    approval.recorded_at !== event.recorded_at ||
    passportDigest(approval.actor) !== passportDigest(event.actor) ||
    passportDigest(approval) !== origin.approval_digest ||
    approval.preview_digest !== legacyVerificationPreviewDigest(binding) ||
    binding.component_id !== event.component_id ||
    !/^[a-z0-9][a-z0-9._-]+$/.test(binding.component_id) ||
    binding.leaf !== binding.component_id + '.yaml' ||
    binding.content_digest !== event.content_digest ||
    binding.lineage_digest !== event.lineage_digest ||
    typeof binding.reconciliation_id !== 'string' ||
    !binding.reconciliation_id.trim() ||
    !keys
      .slice(2)
      .filter((key) => !['reconciliation_id', 'prior_status'].includes(key))
      .every((key) => isVerificationDigest(binding[key as keyof LegacyVerificationBinding])) ||
    ![null, 'verified', 'unverified'].includes(binding.prior_status)
  )
    return false;
  const previous = { ...content };
  if (binding.prior_status !== null) previous.verification_status = binding.prior_status;
  if (prior.length) previous.engineering_verification_history = prior;
  return canonicalVerificationSnapshot(previous) === binding.snapshot;
}

function checkCurrentVerification(record: Record<string, unknown>): boolean {
  if (record.verification_status !== 'verified') return false;
  if (!canonicalVerificationHistoryValid(record)) return false;
  const history = record.engineering_verification_history;
  const last = (history as CanonicalVerificationEvent[]).at(-1)!;
  // Compare approval to the original content. A new use-only suspension
  // never rewrites history or supplies authority. Keep it in all ordinary
  // Passport digests and out of this one comparison with the sealed original.
  const original = canonicalEngineeringContent(record);
  if (
    !Object.hasOwn(last.content_snapshot, 'evidence_reconciliation') &&
    (original.evidence_reconciliation as { version?: unknown } | undefined)?.version ===
      'publication-scope.v1'
  )
    delete original.evidence_reconciliation;
  const current = serializePassportValue(original);
  return (
    last.content_digest === digestPortableText(current) &&
    serializePassportValue(last.content_snapshot) === current
  );
}

// Each key is an exact JSON copy owned by the current selection or installed
// evaluator. Weak ownership releases the answer with that snapshot. The
// record includes its full publication, lineage and event versions. Canonical
// verification supplies record authority only; each application still checks
// its own operating conditions, evidence grants and fitted installation.
const checkedSnapshots = new WeakMap<Record<string, unknown>, boolean>();

export function hasCurrentCanonicalVerification(record: Record<string, unknown>): boolean {
  if (
    !isOwnedPortableSnapshot(record) ||
    !Object.hasOwn(record, 'verification_status') ||
    !Object.hasOwn(record, 'engineering_verification_history')
  )
    return checkCurrentVerification(record);
  const checked = checkedSnapshots.get(record);
  if (checked !== undefined) return checked;
  const current = checkCurrentVerification(record);
  checkedSnapshots.set(record, current);
  return current;
}

/** Replay compares against the actual durable promotion, not an event's own
 * editable claim about its origin. The trusted filesystem is still an authority
 * boundary; coherently forged authoritative inputs are not authenticated by hashes. */
export const verificationMatchesPromotion = (
  event: CanonicalVerificationEvent | AutomatedVerificationEvent,
  expected: CanonicalVerificationEvent['promotion_binding'],
): boolean => serializePassportValue(event.promotion_binding) === serializePassportValue(expected);
