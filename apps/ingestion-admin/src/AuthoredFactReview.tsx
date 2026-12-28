import { useEffect, useState } from 'react';
import type { AuthoredFactDecision } from '@expedition/ingestion';
import type { OperatorApi, OperatorJobDetail } from './api.js';
import { intendedUse } from './ConsumerEvidence.js';
import { OperatorApiError } from './api.js';

/** Interactive source meanings, separate from automatic mappings and later
 * product approval. Nothing is selected or accepted by rendering the panel. */
export function AuthoredFactReview({
  job,
  client,
  onUpdate,
}: {
  job: OperatorJobDetail;
  client: OperatorApi;
  onUpdate: (job: OperatorJobDetail) => void;
}) {
  const view = job.authored_review;
  const [actor, setActor] = useState(''),
    [reason, setReason] = useState(''),
    [query, setQuery] = useState(''),
    [outcome, setOutcome] = useState<AuthoredFactDecision['outcome'] | ''>(''),
    [applicability, setApplicability] = useState<AuthoredFactDecision['applicability'] | ''>('');
  const [selected, setSelected] = useState<string[]>([]),
    [narrowing, setNarrowing] = useState<Record<string, string>>({}),
    [corrections, setCorrections] = useState<Record<string, string>>({}),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [stale, setStale] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState('');
  useEffect(() => {
    setSelected([]);
    setCorrections({});
    setNarrowing({});
    setConfirmed(false);
    setReason('');
    setOutcome('');
    setApplicability('');
    setStale(false);
  }, [view?.snapshot]);
  if (!view)
    return <p>No source-bound authored proposal is attached. Automatic review remains separate.</p>;
  const visible = view.facts.filter((f) =>
    `${f.fact.quantity} ${f.fact.source_id} ${f.fact.locator} ${f.review?.decision.outcome ?? 'unreviewed'} ${JSON.stringify(f.effective_fact.normalized)}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const chosen = view.facts.filter((f) => selected.includes(f.fact.id));
  const preparedSourceGroup = view.facts.filter(
    (f) =>
      f.representation.kind === 'source_assertion' &&
      !f.review &&
      !f.effective_fact.unresolved_conditions.length &&
      f.effective_fact.disposition !== 'evidence_ambiguity',
  );
  const canSave =
    view.editable &&
    !stale &&
    !busy &&
    outcome &&
    applicability &&
    actor.trim() &&
    reason.trim() &&
    selected.length &&
    confirmed &&
    (!['accept', 'correct'].includes(outcome) ||
      ['exact_model', 'conditional'].includes(applicability));
  async function save() {
    if (!canSave || !view || !outcome || !applicability) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const decisions = chosen.map((f) => ({
        fact_id: f.fact.id,
        outcome,
        applicability,
        rationale: reason.trim(),
        prior_decision_digest: f.review?.decision_digest ?? null,
        ...(outcome === 'correct'
          ? f.representation.kind === 'role_interpretation'
            ? {
                corrected_role: JSON.parse(
                  corrections[f.fact.id] ??
                    JSON.stringify(
                      f.review?.decision.corrected_role ?? view.draft.product.role_proposal,
                    ),
                ),
              }
            : {
                corrected_fact: narrowing[f.fact.id]?.trim()
                  ? {
                      ...f.effective_fact,
                      unresolved_conditions: [
                        ...f.effective_fact.unresolved_conditions,
                        narrowing[f.fact.id].trim(),
                      ],
                    }
                  : JSON.parse(corrections[f.fact.id] ?? JSON.stringify(f.effective_fact)),
              }
          : {}),
      }));
      const next = await client.authoredFactReview(job.summary.id, {
        version: 'authored-fact-review-request.v1',
        expected_job_version: view.job_version,
        expected_snapshot: view.snapshot,
        proposal_digest: view.proposal_digest,
        actor_label: actor.trim(),
        decisions,
      });
      onUpdate(next);
      setSaved(
        `Saved ${decisions.length} explicit source-meaning decision(s). Product approval and canonical admission remain unchanged.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.');
      if (e instanceof OperatorApiError && e.status === 409) setStale(true);
    } finally {
      setBusy(false);
    }
  }
  function exportHistory() {
    if (!view) return;
    const blob = new Blob(
      [
        JSON.stringify(
          {
            version: 'authored-source-review-export.v1',
            job_id: job.summary.id,
            proposal_digest: view.proposal_digest,
            snapshot: view.snapshot,
            history: view.history,
            authority: 'Source meaning decisions only; no product approval or admission',
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob),
      link = document.createElement('a');
    link.href = url;
    link.download = `authored-source-decisions.${job.summary.id}.${view.history.length}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <section aria-label="Authored manufacturer fact review">
      <h2>Authored manufacturer facts — durable human review</h2>
      <p>
        {view.automatic_fact_count} automatic observations · {view.source_assertion_count} authored
        source assertions · {view.role_interpretation_count} separate role interpretations.{' '}
        {view.facts.filter((f) => f.review).length} have a saved source-meaning decision.
      </p>
      <p>
        Accepting a source meaning does not approve this product, authenticate the publisher,
        certify an installation or replace the automatic candidate. Unknowns and conflicts remain
        held. Role/category interpretations are distinct from manufacturer statements.
      </p>
      <p>
        Active proposal {view.proposal_digest} · review snapshot {view.snapshot}
      </p>
      <fieldset disabled={!view.editable || stale || busy}>
        <legend>Product source-fact review group</legend>
        <p>
          Review the complete prepared product and its source snapshots, then explicitly select its
          non-exception source facts together. This changes selection only. Saved history, role
          interpretations and material source exceptions are excluded. Engineering mappings are
          prepared by the backend; source review does not ask you to design them.
        </p>
        <ul>
          {view.draft.sources.map((s) => (
            <li key={s.id}>
              {s.id} · {s.content_digest} · edition {s.document_revision ?? 'unknown'}
            </li>
          ))}
        </ul>
        <button
          disabled={!preparedSourceGroup.length}
          onClick={() => {
            setSelected(preparedSourceGroup.map((f) => f.fact.id));
            setConfirmed(false);
          }}
        >
          Select prepared non-exception source facts ({preparedSourceGroup.length})
        </button>{' '}
        <button
          onClick={() => {
            setSelected([]);
            setConfirmed(false);
          }}
        >
          Clear source-fact selection
        </button>
        <p>
          {selected.length} exact fact IDs selected under snapshot {view.snapshot}. Reviewer,
          outcome, applicability, reason and evidence acknowledgement are still required before
          saving.
        </p>
      </fieldset>
      {!view.editable && (
        <p role="alert">
          This preparation is historical or not editable. Retained facts/history remain visible; no
          source decision can be saved.
        </p>
      )}
      <details>
        <summary>Product-level source and installation holds</summary>
        <ul>
          {view.draft.holds.map((h, i) => (
            <li key={i}>{h}</li>
          ))}
        </ul>
      </details>
      <label>
        Search quantity, source, status or value{' '}
        <input value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <p>
        {visible.length} of {view.facts.length} authored proposals displayed. Hidden facts are never
        selected by searching. The explicit product-group button covers the complete product,
        including facts outside the current search.
      </p>
      {visible.map((f) => {
        const source = view.draft.sources.find((s) => s.id === f.fact.source_id)!;
        return (
          <article key={f.fact.id} className="source-evidence">
            <h3>
              {f.fact.quantity} ·{' '}
              {f.representation.kind === 'role_interpretation'
                ? 'ROLE INTERPRETATION'
                : f.review
                  ? `Human source meaning: ${f.review.decision.outcome}`
                  : 'UNREVIEWED SOURCE ASSERTION'}
            </h3>
            <label>
              <input
                type="checkbox"
                checked={selected.includes(f.fact.id)}
                disabled={!view.editable || stale || busy}
                onChange={(e) => {
                  setSelected((ids) =>
                    e.target.checked ? [...ids, f.fact.id] : ids.filter((id) => id !== f.fact.id),
                  );
                  setConfirmed(false);
                }}
              />
              Select {f.fact.id}
            </label>
            <div className="scope-rating">
              <div>
                <small>
                  {source.model} · {source.document_revision ?? 'Unknown edition'}
                </small>
                <p>
                  Printed evidence ·{' '}
                  <q>{f.fact.original.source_literal ?? f.fact.original.value}</q>
                </p>
                <small>{f.fact.locator}</small>
              </div>
              <div className="scope-source">
                <p>
                  Normalized / converted: {JSON.stringify(f.fact.normalized.value)}{' '}
                  {f.fact.normalized.unit} · {f.fact.normalization}
                </p>
                <p>
                  {f.fact.basis} · {f.fact.electrical_domain} · {f.fact.direction} · {f.fact.mode}
                  <br />
                  {f.fact.conditions.map((c) => (
                    <span key={c.key}>
                      {c.key === 'battery_voltage_v'
                        ? 'Nominal battery class'
                        : c.key.replaceAll('_', ' ')}{' '}
                      <strong>
                        {String(c.value)} {c.unit === 'text' ? '' : c.unit}
                      </strong>
                      <br />
                    </span>
                  ))}
                  <br />
                  Unresolved:{' '}
                  {f.fact.unresolved_conditions.join('; ') ||
                    'none declared; human applicability review pending'}
                </p>
              </div>
              <div>
                <small>Decision needed</small>
                <p>{intendedUse(f.fact.quantity)}</p>
                <p>Does this meaning apply to {source.model} under all stated conditions?</p>
              </div>
            </div>
            <details>
              <summary>Source, representation and audit trail</summary>
              <p>Original expression · {JSON.stringify(f.fact.original)}</p>
              <p>
                Proposed representation: {f.representation.target}
                <br />
                {f.representation.declared_consumer}
                <br />
                {f.representation.typed_projection}
                <br />
                {f.representation.schema_classification}
                {!!f.representation.existing_typed_proposal_paths?.length && (
                  <span>
                    {' '}
                    · Existing typed proposal storage:{' '}
                    {f.representation.existing_typed_proposal_paths.join(', ')}; unreviewed
                  </span>
                )}
                {!!f.representation.qualification_gaps?.length && (
                  <span>
                    {' '}
                    · Missing typed prerequisites: {f.representation.qualification_gaps.join('; ')}
                  </span>
                )}
                <br />
                {f.representation.applicability}
              </p>
              <p>Automatic path: {f.automatic_outcome}</p>
              {f.representation.kind === 'role_interpretation' && (
                <p>
                  Role/category proposal:{' '}
                  {JSON.stringify(
                    f.review?.decision.corrected_role ?? view.draft.product.role_proposal,
                  )}
                  . This interpretation is not source-stated.
                </p>
              )}
              <p>
                Exact model {source.model} · document revision{' '}
                {source.document_revision ?? 'unknown'} · {source.content_digest}
                <br />
                {f.fact.locator}
              </p>
              <p>
                <a
                  href={`/api/ingestion/jobs/${encodeURIComponent(job.summary.id)}/authored-source/${encodeURIComponent(view.proposal_digest)}/${encodeURIComponent(source.id)}`}
                >
                  Download retained {source.id}
                </a>{' '}
                ·{' '}
                <a href={source.url} target="_blank" rel="noreferrer">
                  Publisher locator
                </a>
              </p>
            </details>
            {f.review && (
              <p>
                Saved rationale: {f.review.decision.rationale}. Applicability:{' '}
                {f.review.decision.applicability}. Previous decision {f.review.decision_digest};
                revisions are append-only.
              </p>
            )}
            {f.review?.decision.corrected_fact && (
              <p>
                Human-corrected meaning: {f.effective_fact.quantity} ·{' '}
                {JSON.stringify(f.effective_fact.normalized.value)}{' '}
                {f.effective_fact.normalized.unit} · {f.effective_fact.mode} ·{' '}
                {f.effective_fact.direction}. Retained conditions:{' '}
                {JSON.stringify(f.effective_fact.conditions)}. Unresolved:{' '}
                {f.effective_fact.unresolved_conditions.join('; ') ||
                  'none declared in this explicit correction'}
              </p>
            )}
            {selected.includes(f.fact.id) && outcome === 'correct' && (
              <>
                {f.representation.kind !== 'role_interpretation' && (
                  <label>
                    Add an unresolved condition to this meaning
                    <input
                      disabled={
                        corrections[f.fact.id] !== undefined && corrections[f.fact.id] !== ''
                      }
                      onChange={(e) => {
                        setConfirmed(false);
                        setNarrowing((c) => ({ ...c, [f.fact.id]: e.target.value }));
                      }}
                      value={narrowing[f.fact.id] ?? ''}
                    />
                  </label>
                )}
                <details>
                  <summary>Other corrections to the proposed meaning</summary>
                  <label>
                    Correct this prepopulated meaning (JSON; source identity and locus stay fixed)
                    <textarea
                      rows={12}
                      disabled={!!narrowing[f.fact.id]?.trim()}
                      value={
                        corrections[f.fact.id] ??
                        JSON.stringify(
                          f.representation.kind === 'role_interpretation'
                            ? (f.review?.decision.corrected_role ??
                                view.draft.product.role_proposal)
                            : f.effective_fact,
                          null,
                          2,
                        )
                      }
                      onChange={(e) => {
                        setConfirmed(false);
                        setCorrections((c) => ({ ...c, [f.fact.id]: e.target.value }));
                      }}
                    />
                  </label>
                </details>
              </>
            )}
          </article>
        );
      })}
      <h3>Explicit decisions for selected proposals</h3>
      <p>
        {selected.length} selected: {chosen.map((f) => f.fact.quantity).join(', ') || 'none'}. There
        is no default accept-all action.
      </p>
      <label>
        Actual reviewer label{' '}
        <input
          value={actor}
          onChange={(e) => {
            setConfirmed(false);
            setActor(e.target.value);
          }}
        />
      </label>
      <label>
        Source-meaning decision{' '}
        <select
          value={outcome}
          onChange={(e) => {
            setOutcome(e.target.value as typeof outcome);
            setConfirmed(false);
          }}
        >
          <option value="">Choose an outcome</option>
          <option value="defer">Defer / withdraw previous meaning</option>
          <option value="accept">Accept proposed meaning</option>
          <option value="correct">Correct proposed meaning</option>
          <option value="reject">Reject proposed meaning</option>
        </select>
      </label>
      <label>
        Applicability decision{' '}
        <select
          value={applicability}
          onChange={(e) => {
            setApplicability(e.target.value as typeof applicability);
            setConfirmed(false);
          }}
        >
          <option value="">Choose applicability</option>
          <option value="ambiguous">Ambiguous / held</option>
          <option value="conditional">
            Exact model with retained conditions / unresolved holds
          </option>
          <option value="exact_model">Exact model statement</option>
          <option value="not_applicable">Not applicable to this model</option>
        </select>
      </label>
      {outcome === 'accept' && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setConfirmed(false);
            setReason(
              'The selected source passages support this exact model and the proposed meaning with the printed conditions retained.',
            );
          }}
        >
          Use the printed model and conditions as my reason
        </button>
      )}
      <label>
        Reason / correction explanation{' '}
        <textarea
          value={reason}
          onChange={(e) => {
            setConfirmed(false);
            setReason(e.target.value);
          }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        I inspected the selected source meanings, model association and all retained conditions;
        this is a source decision, not product approval.
      </label>
      <button disabled={!canSave} onClick={() => void save()}>
        {busy ? 'Saving source decisions…' : 'Save selected source decisions'}
      </button>
      {stale && (
        <button
          onClick={() =>
            void client
              .get(job.summary.id)
              .then(onUpdate)
              .catch((e) => setError(String(e)))
          }
        >
          Reload current authored review
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {saved && (
        <p role="status">
          {saved} Open Reviewable fields to inspect the proposed scope before product approval.
        </p>
      )}
      <button disabled={!view.history.length} onClick={exportHistory}>
        Export saved source-decision worksheet
      </button>
      <details>
        <summary>
          Durable human decision history and incremental export data ({view.history.length} events)
        </summary>
        <p>
          Save/copy this JSON as an incremental worksheet. Durable events are already in the
          ordinary job store; this export grants no product approval.
        </p>
        <pre>{JSON.stringify(view.history, null, 2)}</pre>
      </details>
    </section>
  );
}
