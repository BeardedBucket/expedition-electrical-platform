import {
  artifactDigest,
  authoredScopeBasis,
  authoredSourceInventory,
  composePreparedConsumerDraft,
  preparedConsumerGroups,
  preparedRatingFactId,
  type AuthoredDraftProposal,
  type ConsumerDraftRequest,
} from '@expedition/ingestion';
import { activePassageReplay, type IngestionJob } from './job-service.js';
import { JobStoreConflictError } from './job-store.js';

/** The operator may add to a partial prepared selection. This is deliberately
 * narrower than editing an arbitrary authored proposal. Reproduce the active
 * structural facts, ports and proofs from this one preparation before offering
 * that action. A matching model, quantity or source hash alone is insufficient.
 */
export function preparedConsumerExtension(job: IngestionJob) {
  const entry = job.authored_draft_imports?.at(-1);
  const p = job.preparation;
  if (
    !entry ||
    entry.version !== 'authored-draft-import.v2' ||
    job.state !== 'review_ready' ||
    job.approval ||
    job.finalization_request ||
    p?.status !== 'review_ready' ||
    !p.bridge.candidate ||
    entry.preparation_digest !== artifactDigest(p) ||
    entry.source_comparisons?.length ||
    entry.supporting_preparations.length !== 1 ||
    entry.source_inventory_basis !== authoredScopeBasis ||
    entry.proposal_digest !== artifactDigest(entry.proposal)
  )
    return;
  const { draft, proofs, source_coverage } = entry.proposal;
  const [source] = draft.sources;
  if (
    !source ||
    draft.sources.length !== 1 ||
    !source_coverage ||
    source_coverage.dispositions.some((d) => !['unresolved', 'withheld'].includes(d.outcome))
  )
    return;
  const group = preparedConsumerGroups(p, activePassageReplay(job)).find(
    (g) =>
      (g.id === source.id || g.id.startsWith(source.id + '.')) &&
      g.role === draft.product.role_proposal?.product_role,
  );
  if (!group || group.retention_hold) return;
  const ratingByFact = new Map(
    group.ratings.map((r) => [preparedRatingFactId(r.id, r.quantity), r.id]),
  );
  const rating_ids = draft.facts.flatMap((f) => {
    const id = ratingByFact.get(f.id);
    return id ? [id] : [];
  });
  const retained = draft.facts.flatMap((f) => {
    const id = ratingByFact.get(f.id);
    return id &&
      f.engineering_use === 'source_support_only' &&
      f.scope?.restrictions.some((r) => r.reason === 'missing_condition')
      ? [id]
      : [];
  });
  const port_ids = (draft.ports ?? []).map((port) => port.id);
  if (
    (!rating_ids.length && !group.independent_interfaces) ||
    (rating_ids.length === group.ratings.length && port_ids.length === group.ports.length)
  )
    return;
  const inventory = authoredSourceInventory(
    [p],
    job.authored_draft_imports!.slice(0, -1).map((item) => item.proposal.draft),
    authoredScopeBasis,
  );
  if (
    inventory.digest !== source_coverage.inventory_digest ||
    inventory.digest !== entry.source_inventory_digest
  )
    return;
  try {
    const replay = composePreparedConsumerDraft(
      p,
      {
        expected_job_version: entry.base_job_version,
        group_id: group.id,
        ...(retained.length ? { retain_unbound_ids: retained } : {}),
        rating_ids,
        port_ids,
        rationale: draft.intended_use,
        withheld_reason: draft.holds[0] ?? '',
      },
      inventory,
      activePassageReplay(job),
    );
    // Free text remains owned by the earlier operator. It is preserved, never
    // parsed as engineering evidence or treated as an approval.
    if (
      artifactDigest(replay.proofs) !== artifactDigest(proofs) ||
      artifactDigest({ ...replay.draft, intended_use: draft.intended_use, holds: draft.holds }) !==
        artifactDigest(draft)
    )
      return;
  } catch {
    // An older contract or a custom authored proposal requires ordinary
    // explicit reconciliation. Its read-only audit trail stays available.
    return;
  }
  return {
    group_id: group.id,
    rating_ids,
    port_ids,
    ...(retained.length ? { retain_unbound_ids: retained } : {}),
    requires_rereview: !!job.authored_fact_reviews?.some(
      (event) => event.request.proposal_digest === entry.proposal_digest,
    ),
  };
}

export function combinedConsumerSelection(
  job: IngestionJob,
  request: ConsumerDraftRequest,
): ConsumerDraftRequest {
  if (!job.authored_draft_imports?.length) {
    if (request.acknowledge_rereview)
      throw new JobStoreConflictError('No prior review is available to replace');
    return request;
  }
  const current = preparedConsumerExtension(job);
  if (!current || current.group_id !== request.group_id)
    throw new JobStoreConflictError('Existing review requires explicit reconciliation');
  if (current.requires_rereview !== !!request.acknowledge_rereview)
    throw new JobStoreConflictError(
      'Confirm fresh review of the expanded draft. Earlier decisions apply only to the earlier proposal.',
    );
  if (
    request.rating_ids.some((id) => current.rating_ids.includes(id)) ||
    request.port_ids.some((id) => current.port_ids.includes(id))
  )
    throw new JobStoreConflictError('Select additional pending ratings or terminals only');
  return {
    ...request,
    ...(current.retain_unbound_ids
      ? {
          retain_unbound_ids: [
            ...current.retain_unbound_ids,
            ...(request.retain_unbound_ids ?? []),
          ],
        }
      : {}),
    rating_ids: [...current.rating_ids, ...request.rating_ids],
    port_ids: [...current.port_ids, ...request.port_ids],
  };
}

/** The replacement is a new unreviewed import. Preserve every existing source
 * fact and terminal exactly, and leave the old event stream bound to the old
 * digest. Corrections and decisions require their own fresh review. */
export function preserveConsumerScope(job: IngestionJob, next: AuthoredDraftProposal) {
  const previous = job.authored_draft_imports?.at(-1)?.proposal;
  if (!previous) return next;
  const prior = previous.draft;
  const draft = next.draft;
  const includes = (before: readonly unknown[], after: readonly unknown[]) => {
    const digests = new Set(after.map(artifactDigest));
    return before.every((item) => digests.has(artifactDigest(item)));
  };
  if (
    !includes(prior.facts, draft.facts) ||
    !includes(prior.ports ?? [], draft.ports ?? []) ||
    !includes(previous.proofs, next.proofs) ||
    artifactDigest(draft.product) !== artifactDigest(prior.product)
  )
    throw new JobStoreConflictError('The proposed extension would change existing evidence');
  const earlier = new Set(prior.intended_use.split('\n'));
  return {
    ...next,
    draft: {
      ...draft,
      holds: [...new Set([...prior.holds, ...draft.holds])],
      intended_use: [
        prior.intended_use,
        ...draft.intended_use.split('\n').filter((line) => !earlier.has(line)),
      ].join('\n'),
    },
  };
}
