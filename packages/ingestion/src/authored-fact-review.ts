import {
  parseSourceGroundedDraft,
  type SourceGroundedDraft,
  type SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import { artifactDigest } from './production-contracts.js';
import { authoredPremises } from './evidence-premises.js';
import { authoredDraftCoverage } from './source-grounded-authoring.js';
import { authoredScopeBasis } from './authored-source-inventory.js';
import type { AuthoredDraftImport, AuthoredDraftProposal } from './source-grounded-authoring.js';
import {
  installedSourceDraftQuantityUnits,
  projectProtectionTopology,
  proposedProtection,
  qualifyEngineeringProperty,
} from '@expedition/engineering-core';

import reviewReasons from '../../../data/ingestion/review-reasons.json' with { type: 'json' };
const reasonLabels = { ...reviewReasons };
type Issue = keyof typeof reasonLabels;
export interface AuthoredFactDecision {
  issue?: Issue;
  independent?: Record<string, string>;
  fact_id: string;
  outcome: 'accept' | 'correct' | 'reject' | 'defer';
  applicability: 'exact_model' | 'conditional' | 'ambiguous' | 'not_applicable';
  /** An empty string records that the reviewer supplied no clarification. */
  rationale: string;
  prior_decision_digest: string | null;
  corrected_fact?: SourceGroundedFact;
  corrected_role?: NonNullable<SourceGroundedDraft['product']['role_proposal']>;
}
export interface AuthoredFactReviewRequest {
  version: 'authored-fact-review-request.v1' | 'authored-fact-review-request.v2';
  expected_job_version: string;
  expected_snapshot: string;
  proposal_digest: string;
  actor_label: string;
  decisions: AuthoredFactDecision[];
}
export interface AuthoredFactReviewEvent {
  version: 'authored-fact-review-event.v1';
  id: string;
  job_id: string;
  recorded_at: string;
  method: 'local_operator';
  request: AuthoredFactReviewRequest;
  preparation_digest: string;
  /** Exact original fact/source evidence stays in the immutable author import. */
  items: {
    decision: AuthoredFactDecision;
    kind: 'source_assertion' | 'role_interpretation';
    original_fact_digest: string;
    source_digest: string;
    decision_digest: string;
  }[];
}
const object = (v: unknown, allowed: string[]) => {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).some((k) => !allowed.includes(k))
  )
    throw Error('Unsupported authored review member');
};
export function validateAuthoredReviewRequest(
  raw: unknown,
): asserts raw is AuthoredFactReviewRequest {
  object(raw, [
    'version',
    'expected_job_version',
    'expected_snapshot',
    'proposal_digest',
    'actor_label',
    'decisions',
  ]);
  const r = raw as AuthoredFactReviewRequest;
  if (
    (r.version !== 'authored-fact-review-request.v1' &&
      r.version !== 'authored-fact-review-request.v2') ||
    !/^[a-f0-9]{64}$/.test(r.expected_job_version) ||
    !/^sha256:[a-f0-9]{64}$/.test(r.expected_snapshot) ||
    !/^sha256:[a-f0-9]{64}$/.test(r.proposal_digest) ||
    typeof r.actor_label !== 'string' ||
    !r.actor_label.trim() ||
    !Array.isArray(r.decisions) ||
    !r.decisions.length ||
    new Set(r.decisions.map((d) => d?.fact_id)).size !== r.decisions.length
  )
    throw Error('Supply a current snapshot, real reviewer and explicit distinct decisions');
  for (const d of r.decisions) {
    object(d, [
      'fact_id',
      'outcome',
      'applicability',
      'rationale',
      'prior_decision_digest',
      'issue',
      'independent',
      'corrected_fact',
      'corrected_role',
    ]);
    if (
      (d.issue !== undefined &&
        (typeof d.issue !== 'string' ||
          !Object.hasOwn(reasonLabels, d.issue) ||
          !['reject', 'defer'].includes(d.outcome))) ||
      (d.independent !== undefined &&
        (!d.issue ||
          !d.independent ||
          typeof d.independent !== 'object' ||
          Array.isArray(d.independent) ||
          Object.values(d.independent).some((note) => typeof note !== 'string' || !note.trim()))) ||
      (r.version === 'authored-fact-review-request.v2' &&
        ['reject', 'defer'].includes(d.outcome) &&
        !d.issue) ||
      typeof d.fact_id !== 'string' ||
      !d.fact_id ||
      !['accept', 'correct', 'reject', 'defer'].includes(d.outcome) ||
      !['exact_model', 'conditional', 'ambiguous', 'not_applicable'].includes(d.applicability) ||
      typeof d.rationale !== 'string' ||
      !(
        d.prior_decision_digest === null ||
        (typeof d.prior_decision_digest === 'string' &&
          /^sha256:[a-f0-9]{64}$/.test(d.prior_decision_digest))
      ) ||
      (d.outcome === 'correct') !== !!(d.corrected_fact || d.corrected_role) ||
      (d.corrected_fact && d.corrected_role)
    )
      throw Error('Invalid attributable authored-fact decision');
    if (
      ['accept', 'correct'].includes(d.outcome) &&
      !['exact_model', 'conditional'].includes(d.applicability)
    )
      throw Error('Unproven applicability cannot be accepted');
  }
}
export const authoredReviewSnapshot = (
  jobId: string,
  entry: Pick<AuthoredDraftImport, 'proposal_digest' | 'preparation_digest'>,
  history: readonly AuthoredFactReviewEvent[],
) =>
  artifactDigest({
    version: 'authored-fact-review-snapshot.v1',
    job_id: jobId,
    proposal_digest: entry.proposal_digest,
    preparation_digest: entry.preparation_digest,
    history: history.map((e) => artifactDigest(e)),
  });
function sourceSnapshotPrefix(
  jobId: string,
  entry: Pick<AuthoredDraftImport, 'proposal_digest' | 'preparation_digest'>,
  history: readonly AuthoredFactReviewEvent[],
  snapshot: string,
) {
  const through = history.findIndex(
    (_, at) => authoredReviewSnapshot(jobId, entry, history.slice(0, at + 1)) === snapshot,
  );
  return through < 0 ? undefined : history.slice(0, through + 1);
}

export function relatedAssertions(
  draft: SourceGroundedDraft,
  f: SourceGroundedFact,
  issue: Issue,
  preparations: AuthoredDraftImport['supporting_preparations'] = [],
) {
  return authoredPremises(draft, preparations).peers(f.id, issue);
}

export function authoredDisputePreview(entry: AuthoredDraftImport) {
  const index = authoredPremises(entry.proposal.draft, entry.supporting_preparations);
  return (id: string) => index.preview(id);
}

function boundItems(
  entry: AuthoredDraftImport,
  decisions: AuthoredFactDecision[],
  history: readonly AuthoredFactReviewEvent[],
  historical = false,
) {
  const draft = entry.proposal.draft;
  const index = decisions.some((d) => d.independent)
    ? authoredPremises(draft, entry.supporting_preparations)
    : undefined;
  return decisions.map((decision) => {
    const f = draft.facts.find((f) => f.id === decision.fact_id);
    if (!f) throw Error('Unknown authored fact identity');
    const prior = history
      .filter((e) => e.request.proposal_digest === entry.proposal_digest)
      .flatMap((e) => e.items)
      .filter((i) => i.decision.fact_id === f.id)
      .at(-1);
    if ((prior?.decision_digest ?? null) !== decision.prior_decision_digest)
      throw Error('Fact decision changed; refresh before replacing it');
    if (decision.issue && index) {
      const peers = index.peers(f.id, decision.issue);
      // Historical v2 forms offered exceptions for shared locator strings
      // and context digests. Preserve the receipt but never use this former
      // rule to decide today's dependency graph or accept a new exception.
      const priorPeer = (id: string) => {
        if (!historical || decision.issue === 'measurement' || decision.issue === 'unit')
          return false;
        const other = draft.facts.find((x) => x.id === id && x.id !== f.id);
        const bytes = draft.sources.find((s) => s.id === f.source_id)?.content_digest;
        return (
          other &&
          bytes &&
          draft.sources.find((s) => s.id === other.source_id)?.content_digest === bytes &&
          (other.locator === f.locator ||
            (f.context_digest &&
              f.context_digest !== bytes &&
              f.context_digest === other.context_digest))
        );
      };
      if (
        Object.keys(decision.independent ?? {}).some((id) => !peers.includes(id) && !priorPeer(id))
      )
        throw Error('Independent support must identify a related reading');
    }
    const corrected = decision.corrected_fact;
    const role = draft.product.role_proposal?.source_fact_ids.includes(f.id) ?? false;
    if (draft.product.role_proposal?.protection && (!role || decision.corrected_role))
      throw Error(
        'Protection interpretation revision accepts only its exact proposed role and properties',
      );
    if ((corrected && role) || (decision.corrected_role && !role))
      throw Error('Role interpretation and source statement corrections are distinct');
    if (decision.corrected_role) {
      if (
        artifactDigest(decision.corrected_role.source_fact_ids) !==
        artifactDigest(draft.product.role_proposal!.source_fact_ids)
      )
        throw Error('Role correction cannot change its source owners');
      parseSourceGroundedDraft({
        ...draft,
        product: { ...draft.product, role_proposal: decision.corrected_role },
      });
    }
    if (
      ['accept', 'correct'].includes(decision.outcome) &&
      ((corrected ?? f).unresolved_conditions.length ||
        (corrected ?? f).scope?.restrictions.length) &&
      decision.applicability !== 'conditional'
    )
      throw Error(
        'Retained unresolved source predicates require a conditional/held applicability decision',
      );
    if (corrected) {
      if (
        corrected.id !== f.id ||
        corrected.source_id !== f.source_id ||
        corrected.locator !== f.locator ||
        corrected.context_digest !== f.context_digest
      )
        throw Error('A meaning correction cannot move or crop its source proof');
      parseSourceGroundedDraft({
        ...draft,
        facts: draft.facts.map((x) => (x.id === f.id ? corrected : x)),
      });
    }
    return {
      decision,
      kind: draft.product.role_proposal?.source_fact_ids.includes(f.id)
        ? ('role_interpretation' as const)
        : ('source_assertion' as const),
      original_fact_digest: artifactDigest(f),
      source_digest: draft.sources.find((s) => s.id === f.source_id)!.content_digest,
      decision_digest: artifactDigest(decision),
    };
  });
}
export function makeAuthoredReviewEvent(
  jobId: string,
  entry: AuthoredDraftImport,
  history: readonly AuthoredFactReviewEvent[],
  request: AuthoredFactReviewRequest,
  id: string,
  now: string,
): AuthoredFactReviewEvent {
  return bindReviewEvent(jobId, entry, history, request, id, now, false);
}
function bindReviewEvent(
  jobId: string,
  entry: AuthoredDraftImport,
  history: readonly AuthoredFactReviewEvent[],
  request: AuthoredFactReviewRequest,
  id: string,
  now: string,
  historical: boolean,
): AuthoredFactReviewEvent {
  validateAuthoredReviewRequest(request);
  if (
    request.proposal_digest !== entry.proposal_digest ||
    request.expected_snapshot !== authoredReviewSnapshot(jobId, entry, history)
  )
    throw Error('Authored review snapshot is stale');
  // A review decision interprets source meaning only. It never changes the
  // immutable import, automatic preparation/candidate, product approval or write.
  return {
    version: 'authored-fact-review-event.v1',
    id,
    job_id: jobId,
    recorded_at: now,
    method: 'local_operator',
    request,
    preparation_digest: entry.preparation_digest,
    items: boundItems(entry, request.decisions, history, historical),
  };
}
export function validateAuthoredReviewHistory(
  jobId: string,
  imports: readonly AuthoredDraftImport[],
  events: readonly AuthoredFactReviewEvent[],
) {
  if (!Array.isArray(events) || new Set(events.map((e) => e.id)).size !== events.length)
    throw Error('Invalid authored review history');
  for (const [index, entry] of imports.entries()) {
    const interpretation = entry.proposal.draft.product.role_proposal?.protection;
    if (!interpretation) continue;
    const prior = imports.slice(0, index);
    const base = prior.find((i) => i.proposal_digest === interpretation.base_proposal_digest);
    const active = prior.at(-1);
    const prefix =
      base && sourceSnapshotPrefix(jobId, base, events, interpretation.source_review_snapshot);
    if (
      !base ||
      !prefix ||
      !active ||
      entry.preparation_digest !== base.preparation_digest ||
      entry.preparation_digest !== active.preparation_digest
    )
      throw Error('Protection revision source-review history or preparation is missing');
    validateProtectionSourceRevision(jobId, entry.proposal, prior, prefix);
  }
  for (const [index, e] of events.entries()) {
    object(e, [
      'version',
      'id',
      'job_id',
      'recorded_at',
      'method',
      'request',
      'preparation_digest',
      'items',
    ]);
    const entry = imports.find((i) => i.proposal_digest === e.request?.proposal_digest);
    if (
      !entry ||
      e.version !== 'authored-fact-review-event.v1' ||
      !e.id ||
      !Number.isFinite(Date.parse(e.recorded_at)) ||
      e.method !== 'local_operator' ||
      e.job_id !== jobId
    )
      throw Error('Foreign authored review history');
    const replay = bindReviewEvent(
      jobId,
      entry,
      events.slice(0, index),
      e.request,
      e.id,
      e.recorded_at,
      true,
    );
    if (artifactDigest(replay) !== artifactDigest(e))
      throw Error('Authored review source/history replay mismatch');
  }
}
/** Only this opt-in engineering amendment may retain earlier source authority.
 * Validate it against the immediately preceding import and exact source
 * snapshot. The new role itself is a distinct, initially pending decision. */
// Prepare a separate unreviewed revision only from the exact decisions on
// the active source-only snapshot. The browser may name a proposal digest,
// never supply a contact, premise, or decision as part of that selection.
export function preparedProtectionRevisions(
  jobId: string,
  imports: readonly AuthoredDraftImport[],
  history: readonly AuthoredFactReviewEvent[],
) {
  const base = imports.at(-1);
  if (
    !base ||
    base.proposal.draft.product.role_proposal ||
    base.proposal.draft.sources.some((s) => s.publication_pending)
  )
    return [];
  const progress = authoredReviewProgress(base, history);
  const accepted = progress
    .filter(
      (p) =>
        p.review?.kind === 'source_assertion' &&
        ['accept', 'correct'].includes(p.review.decision.outcome) &&
        !p.disputes?.length &&
        p.review.decision.applicability === 'exact_model',
    )
    .map((p) => p.effective_fact);
  const source = accepted.find((f) => f.quantity === 'device_function');
  if (!source) return [];
  const suggestion = proposedProtection({ ...base.proposal.draft, facts: accepted });
  if (!suggestion?.topology || typeof suggestion.poles !== 'number') return [];
  const { role, poles, domains } = suggestion;
  const properties = accepted
    .filter((f) => {
      const candidate = qualifyEngineeringProperty(f, 'functional-v1');
      return candidate.typed && candidate.contract?.protection_observation && !f.conditions.length;
    })
    .map((f) => f.id);
  const premises = accepted
    .filter(
      (f) =>
        properties.includes(f.id) ||
        ['device_function', 'fuse_class', 'fuse_series'].includes(f.quantity),
    )
    .map((f) => f.id);
  const options: ('primary' | 'supplemental' | 'passive')[] =
    role === 'fuse_holder' ? ['passive'] : ['primary', 'supplemental'];
  return options.flatMap((use) => {
    const proposal = structuredClone(base.proposal);
    const owner: SourceGroundedFact = {
      id: 'proposed.contact.function',
      quantity: 'supported_function',
      source_id: source.source_id,
      locator: source.locator,
      context_digest: source.context_digest,
      mode: 'all',
      basis: 'descriptive',
      direction: 'none',
      electrical_domain: 'none',
      disposition: 'retained_source_fact',
      normalized: { value: role, unit: 'text' },
      original: { value: role, unit: 'text', presentation: 'authored_summary' },
      normalization: 'identity',
      conditions: [],
      unresolved_conditions: [],
    };
    proposal.draft.facts = [...progress.map((p) => structuredClone(p.effective_fact)), owner];
    proposal.draft.product.role_proposal = {
      category: 'protection',
      product_role: role,
      source_fact_ids: [owner.id],
      protection: {
        version: 'authored-protection.v1',
        base_proposal_digest: base.proposal_digest,
        source_review_snapshot: authoredReviewSnapshot(jobId, base, history),
        use,
        poles,
        domains,
        property_fact_ids: properties,
        evidence_fact_ids: premises,
      },
    };
    // Adding the source-only draft to history changes the inventory.
    // Carry unresolved scope forward against the new exact digest, without
    // reusing a decision for a newly surfaced assertion.
    const preparation = base.supporting_preparations[0];
    if (!preparation || artifactDigest(preparation) !== base.preparation_digest) return [];
    delete proposal.source_coverage;
    const coverage = authoredDraftCoverage(
      proposal,
      preparation,
      base.supporting_preparations,
      imports,
      authoredScopeBasis,
    );
    proposal.source_coverage = {
      inventory_digest: coverage.digest,
      dispositions: coverage.missing.map((assertion) => ({
        assertion,
        outcome: 'unresolved',
        rationale:
          base.proposal.source_coverage?.dispositions.find((row) => row.assertion === assertion)
            ?.rationale ??
          'Outside the exact contact interpretation. Review the retained assertion independently.',
      })),
    };
    // Incomplete or inconsistent source decisions cannot be offered. The
    // import service independently revalidates the same content and history.
    try {
      parseSourceGroundedDraft(proposal.draft);
      validateProtectionSourceRevision(jobId, proposal, imports, history);
    } catch {
      return [];
    }
    return [
      {
        proposal,
        choice: { digest: artifactDigest(proposal), role, use, poles, domains, premises },
      },
    ];
  });
}

export function validateProtectionSourceRevision(
  jobId: string,
  proposal: AuthoredDraftProposal,
  imports: readonly AuthoredDraftImport[],
  history: readonly AuthoredFactReviewEvent[],
) {
  const draft = proposal.draft;
  const role = draft.product.role_proposal;
  const interpretation = role?.protection;
  if (!interpretation || !role) return undefined;
  const active = imports.at(-1);
  const base = imports.find((v) => v.proposal_digest === interpretation.base_proposal_digest);
  const activeProtection = active?.proposal.draft.product.role_proposal?.protection;
  if (
    !base ||
    base.proposal.draft.product.role_proposal ||
    (active !== base && activeProtection?.base_proposal_digest !== base.proposal_digest) ||
    authoredReviewSnapshot(
      jobId,
      base,
      history.filter(
        (e) =>
          !imports.some(
            (i) =>
              i.proposal_digest === e.request.proposal_digest &&
              i.proposal.draft.product.role_proposal?.protection,
          ),
      ),
    ) !== interpretation.source_review_snapshot
  )
    throw Error('Protection revision requires the exact current source-only review snapshot');

  const baseDraft = base.proposal.draft;
  const progress = authoredReviewProgress(base, history);
  const priorFacts = draft.facts.filter((f) => !role.source_fact_ids.includes(f.id));
  const unchanged = (a: unknown, b: unknown) => artifactDigest(a) === artifactDigest(b);
  const { role_proposal: _role, ...identity } = draft.product;
  if (
    !unchanged(identity, baseDraft.product) ||
    !unchanged(draft.sources, baseDraft.sources) ||
    !unchanged(proposal.proofs, base.proposal.proofs) ||
    !unchanged(draft.holds, baseDraft.holds) ||
    draft.intended_use !== baseDraft.intended_use ||
    !unchanged(
      priorFacts,
      progress.map((row) => row.effective_fact),
    ) ||
    role.source_fact_ids.some((id) => baseDraft.facts.some((f) => f.id === id))
  )
    throw Error(
      'Protection revision changed a retained source, exact fact, hold or evidence proof',
    );
  for (const id of interpretation.evidence_fact_ids) {
    const reviewed = progress.find((row) => row.fact.id === id);
    if (
      reviewed?.review?.kind !== 'source_assertion' ||
      reviewed.disputes?.length ||
      !['accept', 'correct'].includes(reviewed.review.decision.outcome)
    )
      throw Error('Protection interpretation requires an accepted source premise: ' + id);
    if (
      interpretation.property_fact_ids.includes(id) &&
      reviewed.review.decision.applicability === 'conditional' &&
      !reviewed.effective_fact.conditions.length
    )
      throw Error('Protection property has no modeled condition for its source review: ' + id);
  }
  projectProtectionTopology(draft);
  return base;
}

export function authoredReviewProgress(
  entry: AuthoredDraftImport,
  events: readonly AuthoredFactReviewEvent[],
) {
  const latest = new Map<string, AuthoredFactReviewEvent['items'][number]>();
  const role = entry.proposal.draft.product.role_proposal;
  const interpretation = role?.protection;
  if (interpretation && events.length) {
    const sourceBase = interpretation.base_proposal_digest;
    const boundEvents = sourceSnapshotPrefix(
      events[0]!.job_id,
      { proposal_digest: sourceBase, preparation_digest: entry.preparation_digest },
      events,
      interpretation.source_review_snapshot,
    );
    const inherited = new Map<string, AuthoredFactReviewEvent['items'][number]>();
    for (const event of boundEvents?.filter((e) => e.request.proposal_digest === sourceBase) ?? [])
      for (const item of event.items) inherited.set(item.decision.fact_id, item);
    for (const fact of entry.proposal.draft.facts) {
      const item = inherited.get(fact.id);
      if (
        item?.kind === 'source_assertion' &&
        (entry.version === 'authored-draft-import.v2' ||
          ['accept', 'correct'].includes(item.decision.outcome)) &&
        (item.decision.corrected_fact
          ? artifactDigest(item.decision.corrected_fact)
          : item.original_fact_digest) === artifactDigest(fact)
      )
        latest.set(fact.id, item);
    }
  }
  for (const e of events.filter((e) => e.request.proposal_digest === entry.proposal_digest))
    for (const item of e.items) latest.set(item.decision.fact_id, item);
  const disputes = new Map(
    entry.proposal.draft.facts.flatMap((fact) => {
      const decision = latest.get(fact.id)?.decision;
      return decision?.issue ? [[fact.id, decision] as const] : [];
    }),
  );
  const held = disputes.size
    ? authoredPremises(entry.proposal.draft, entry.supporting_preparations).disputes(disputes)
    : undefined;
  return entry.proposal.draft.facts.map((f) => ({
    ...(held?.has(f.id) ? { disputes: held.get(f.id) } : {}),
    fact: f,
    review: latest.get(f.id) ?? null,
    effective_fact: latest.get(f.id)?.decision.corrected_fact ?? f,
  }));
}
// Meaning remains in the existing source-specification contract. No rich fact
// is coerced into a legacy scalar, and this descriptor grants no eligibility.
export function authoredFactRepresentation(
  draft: SourceGroundedDraft,
  f: SourceGroundedFact,
  existingTypedPaths: string[] = [],
) {
  const role = draft.product.role_proposal?.source_fact_ids.includes(f.id) ?? false;
  const assessment = qualifyEngineeringProperty(
    f,
    draft.product.role_proposal?.protection ? 'functional-v1' : 'legacy-v1',
  );
  const definition = assessment.contract;
  const consumer =
    installedSourceDraftQuantityUnits[f.quantity] === f.normalized.unit
      ? 'bindInstalledSourceDrafts'
      : definition?.specialized_consumer &&
          !['startup_headroom', 'running_headroom'].includes(f.quantity)
        ? definition.specialized_consumer
        : definition?.predicate
          ? 'compareEngineeringProperty'
          : null;
  return {
    target: role
      ? 'product.role_proposal'
      : (definition?.id ?? `engineering_profile.source_specification.facts[${f.id}]`),
    quantity: f.quantity,
    kind: role ? 'role_interpretation' : 'source_assertion',
    representation: 'source-grounded-draft.v2 closed conditional fact',
    existing_typed_proposal_paths: existingTypedPaths,
    typed_projection: definition
      ? `engineering_profile.property_bindings -> ${definition.id}; source fact ${f.id}; all source predicates retained`
      : null,
    property_contract: definition,
    qualification_gaps: assessment.missing,
    schema_classification: role
      ? 'distinct role interpretation'
      : !definition
        ? existingTypedPaths.length
          ? 'existing typed canonical profile projection; source/consumer prerequisites remain held'
          : 'flexible source retention only; no typed engineering target asserted'
        : definition.legacy_installed ||
            definition.id.startsWith('engineering_profile.') ||
            [
              'battery.nominal_energy_wh',
              'battery.nominal_capacity_ah',
              'electrical.nominal_voltage_v',
              'dimensions_mm',
              'weight_kg',
              'electrical.peak_output_current_a',
            ].includes(definition.id)
          ? 'existing canonical engineering concept; condition-preserving backend binding'
          : 'generic conditional-property extension; backend typed binding and bounded comparison',
    consumer: !role ? consumer : null,
    declared_consumer:
      !role && consumer
        ? `${consumer} bounded contract; ${assessment.typed ? 'source shape/meaning represented; applicability still requires human review' : 'HELD: ' + assessment.missing.join('; ')}; product and installation authority remain separate`
        : 'source-retained / typed storage only; no executable consumer asserted',
    applicability:
      f.unresolved_conditions.length || f.scope?.restrictions.length
        ? 'ambiguous/held — unresolved source predicates'
        : 'proposed exact-model association — human review required',
    conditions: f.conditions,
    unresolved: [
      ...f.unresolved_conditions,
      ...(f.scope?.restrictions.map((r) => r.reason + ' · ' + r.detail) ?? []),
    ],
    ...(f.scope ? { scope: f.scope } : {}),
    authority: 'UNREVIEWED SOURCE MEANING; NOT PRODUCT APPROVAL',
  };
}
