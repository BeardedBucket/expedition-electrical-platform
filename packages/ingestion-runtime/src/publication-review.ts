import {
  artifactDigest,
  preparedPublicationEvidence,
  publicationFor,
  resolvePublications,
  type PublicationEvidence,
} from '@expedition/ingestion';
import type { IngestionJob } from './job-service.js';
import { serializeJob } from './codec.js';
import { createHash } from 'node:crypto';

// This event answers whether the cited edition may be kept for source
// comparison. It must never appear as an issuer, a distribution attestation,
// a fact acceptance or a substitute for the canonical admission gates.
const actions = [
  'retain_for_comparison',
  'compare_capture_only',
  'seek_proof',
  'exclude',
  'withdraw',
] as const;
export type PublicationIntent = {
  expected_job_version: string;
  scope: string;
  decision: (typeof actions)[number];
  rationale: string;
};
type Preparation = Extract<NonNullable<IngestionJob['preparation']>, { status: 'review_ready' }>;

function coverage(id: string, p: Preparation, row: PublicationEvidence) {
  const facts = p.qualified_facts.filter((f) => publicationFor(f, [row]));
  const proposals = p.proposals.filter((q) =>
    q.fact_refs?.some((ref) => facts.some((f) => artifactDigest(f) === ref.digest)),
  );
  const binding = {
    job_id: id,
    manufacturer: p.intake.manufacturer,
    publication: row,
    facts: facts.map((f) => ({ id: f.id, digest: artifactDigest(f) })),
    proposals: proposals.map((q) => ({ id: q.id, digest: artifactDigest(q) })),
  };
  return { binding, scope: artifactDigest(binding) };
}
export type PublicationEvent = ReturnType<typeof coverage> &
  PublicationIntent & {
    version: 'publication-review.v1';
    actor_label: string;
    recorded_at: string;
    previous: string | null;
  };

export function publicationReviewScope(job: IngestionJob, row: PublicationEvidence) {
  const p = job.preparation;
  if (p?.status !== 'review_ready' || !row.review_evidence || !row.issue) return;
  const { binding, scope } = coverage(job.id, p, row);
  if (!binding.facts.length) return;
  // A snapshot is comparable by content without inventing a printed release.
  // Require a retained, exact model witness. This disposition never unlocks
  // an issuer, technical projection, product selection or cross-edition reuse.
  const snapshot =
    !row.edition &&
    row.publication_authority?.edition === 'absent' &&
    row.review_evidence.eligibility !== 'conflict' &&
    p.captures.some(
      (c) =>
        artifactDigest(c) === row.capture_digest &&
        c.content_digest === row.content_digest &&
        c.disposition === 'authoritative' &&
        c.retention_status === 'retained' &&
        c.snapshot?.digest === row.content_digest,
    ) &&
    p.qualified_facts.some(
      (f) =>
        binding.facts.some((item) => item.id === f.id) &&
        f.metadata.applicability.kind === 'exact_product' &&
        f.metadata.applicability.value === row.model &&
        f.evidence?.some(
          (e) => e.role === 'subject' && e.locator?.path && e.text?.includes(row.model),
        ),
    );
  if (!row.evidence.length && !snapshot) return;
  const history = (job.publication_reviews ?? []).filter((e) => e.scope === scope);
  const current = history.at(-1);
  return {
    scope,
    fact_ids: binding.facts.map((f) => f.id),
    proposal_ids: binding.proposals.map((q) => q.id),
    reason: row.review_evidence.reason,
    ...(snapshot ? { can_compare_capture: true } : {}),
    can_retain:
      !!row.edition &&
      row.review_evidence.eligibility !== 'conflict' &&
      row.evidence.some((e) => e.role === 'printed_model'),
    history: history.map(({ actor_label, recorded_at, decision, rationale }) => ({
      actor_label,
      recorded_at,
      decision,
      rationale,
    })),
    current: current?.decision === 'withdraw' ? undefined : current?.decision,
  };
}

function validIntent(e: PublicationIntent) {
  return (
    typeof e.expected_job_version === 'string' &&
    /^[a-f0-9]{64}$/.test(e.expected_job_version) &&
    actions.includes(e.decision) &&
    typeof e.rationale === 'string' &&
    !!e.rationale.trim()
  );
}
export function makePublicationEvent(
  job: IngestionJob,
  intent: PublicationIntent,
  actor: string,
  at: string,
): PublicationEvent {
  const p = job.preparation;
  if (
    !intent ||
    !actor.trim() ||
    !validIntent(intent) ||
    Object.keys(intent).sort().join(',') !== 'decision,expected_job_version,rationale,scope' ||
    p?.status !== 'review_ready' ||
    job.state !== 'review_ready' ||
    job.approval ||
    job.finalization_request
  )
    throw Error('Expected an editable publication, one scoped disposition and a reason.');
  const resolved = resolvePublications(p);
  if (artifactDigest(resolved) !== artifactDigest(preparedPublicationEvidence(p)))
    throw Error('Publication evidence changed.');
  const rows = resolved.filter((row) => publicationReviewScope(job, row)?.scope === intent.scope);
  const row = rows[0];
  if (!row || rows.length !== 1) throw Error('Publication, edition or source statements changed.');
  const view = publicationReviewScope(job, row)!;
  const a = p.acquisition;
  const source = [a.seed_capture, ...a.candidates.map((c) => c.capture)].find(
    (c) => c && artifactDigest(c.artifact) === row.capture_digest,
  );
  const bytes = source?.source?.body.bytes;
  if (!bytes || 'sha256:' + createHash('sha256').update(bytes).digest('hex') !== row.content_digest)
    throw Error('Missing retained publication bytes.');
  if (
    (intent.decision === 'compare_capture_only' && !view.can_compare_capture) ||
    (intent.decision === 'retain_for_comparison' && !view.can_retain) ||
    (intent.decision === 'withdraw' && !view.current)
  )
    throw Error(
      'This edition has conflicting or insufficient evidence for the requested disposition.',
    );
  return {
    version: 'publication-review.v1',
    ...intent,
    ...coverage(job.id, p, row),
    actor_label: actor,
    recorded_at: at,
    previous: job.publication_reviews?.length
      ? artifactDigest(job.publication_reviews.at(-1)!)
      : null,
  };
}

export function validatePublicationHistory(job: IngestionJob) {
  if (job.publication_reviews === undefined) return;
  if (!Array.isArray(job.publication_reviews)) throw Error('Invalid publication history.');
  let previous: string | null = null;
  for (const e of job.publication_reviews) {
    if (
      e.version !== 'publication-review.v1' ||
      !validIntent(e) ||
      !e.actor_label.trim() ||
      e.previous !== previous ||
      e.binding.job_id !== job.id ||
      artifactDigest(e.binding) !== e.scope ||
      !Number.isFinite(Date.parse(e.recorded_at))
    )
      throw Error('Invalid publication scope or history.');
    previous = artifactDigest(e);
  }
}

// Use the same compare-and-swap as other review decisions. No review can
// simultaneously change a preparation, grant authority or edit prior events.
export function validatePublicationTransition(
  old: IngestionJob,
  job: IngestionJob,
  version: string,
) {
  const before = old.publication_reviews ?? [],
    after = job.publication_reviews ?? [];
  if (serializeJob(before) === serializeJob(after)) return;
  const event = after.at(-1);
  if (
    !event ||
    event.expected_job_version !== version ||
    serializeJob({ ...old, updated_at: job.updated_at, publication_reviews: after }) !==
      serializeJob(job)
  )
    throw Error('Publication review requires the current unmodified job.');
  const { decision, expected_job_version, rationale, scope } = event;
  const expected = makePublicationEvent(
    old,
    { decision, expected_job_version, rationale, scope },
    event.actor_label,
    event.recorded_at,
  );
  if (serializeJob([...before, expected]) !== serializeJob(after))
    throw Error('Publication decisions must append the exact current source scope.');
}
