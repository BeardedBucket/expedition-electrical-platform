import reviewReasons from '../../../data/ingestion/review-reasons.json';
import { useCallback, useState } from 'react';
import type { AuthoredFactDecision } from '@expedition/ingestion';
import { OperatorApiError, type OperatorApi, type OperatorJobDetail } from './api.js';
import { intendedUse, quantityName, words } from './ConsumerEvidence.js';
import { AuthoredOriginal } from './AuthoredOriginal.js';
import { correction, FactCorrection, FactSummary, type Edits } from './FactCorrection.js';
import { decisionName, DecisionEffect } from './SpecificationReview.js';

type Review = NonNullable<OperatorJobDetail['authored_review']>;
type Row = Review['facts'][number];
type Props = {
  job: OperatorJobDetail;
  client: OperatorApi;
  onUpdate: (job: OperatorJobDetail) => void;
};

function roleOf(row: Row, view: Review) {
  if (row.representation.kind === 'role_interpretation')
    return row.review?.decision.corrected_role ?? view.draft.product.role_proposal;
}
function attention(row: Row) {
  return (
    row.effective_fact.unresolved_conditions.length ||
    row.effective_fact.scope?.restrictions.length ||
    row.effective_fact.disposition === 'evidence_ambiguity'
  );
}

/** Corrections never mutate the original proposal. On reopen the service
 * returns append-only decisions and the effective corrected reading separately. */
export function AuthoredFactReview(props: Props) {
  const view = props.job.authored_review;
  if (!view) return <p>No source-bound proposal is attached. Automatic review remains separate.</p>;
  if (!view.facts.length)
    return (
      <p role="alert">
        This preparation has no readable proposals. Reopen the source before reviewing.
      </p>
    );
  return (
    <SourceReview
      {...props}
      view={view}
      key={JSON.stringify([props.job.summary.id, view.job_version, view.snapshot])}
    />
  );
}

function SourceReview({ job, client, onUpdate, view }: Props & { view: Review }) {
  const [reason, setReason] = useState(''),
    [query, setQuery] = useState('');
  const [issue, setIssue] = useState<keyof typeof reviewReasons | ''>('');
  const [exceptions, setExceptions] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<AuthoredFactDecision['outcome'] | ''>('');
  const [applicability, setApplicability] = useState<AuthoredFactDecision['applicability'] | ''>(
    '',
  );
  const [selected, setSelected] = useState<string[]>([]),
    [current, setCurrent] = useState(view.facts[0]!.fact.id);
  const [edits, setEdits] = useState<Record<string, Edits>>({});
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [stale, setStale] = useState(false);
  const [error, setError] = useState(''),
    [saved, setSaved] = useState('');
  const onRead = useCallback((id: string, ready: boolean) => {
    setOpened((previous) => {
      const next = new Set(previous);
      if (ready) next.add(id);
      else next.delete(id);
      return next;
    });
    if (!ready) setConfirmed(false);
  }, []);
  const { product } = view.draft;
  const visible = view.facts.filter((f) =>
    [
      quantityName(f.fact.quantity),
      f.fact.quantity,
      f.fact.locator,
      f.review ? decisionName(f.review.decision.outcome) : 'unreviewed',
      JSON.stringify(f.effective_fact.normalized),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const chosen = view.facts.filter((f) => selected.includes(f.fact.id));
  const active = view.facts.find((f) => f.fact.id === current)!;
  const fact = active.fact;
  const related = view.facts.filter(
    (f) => f.fact.id !== current && f.fact.quantity === fact.quantity,
  );
  const group = visible.filter(
    (f) =>
      !f.review &&
      f.representation.kind === 'source_assertion' &&
      !attention(f) &&
      !view.facts.some(
        (other) => other.fact.id !== f.fact.id && other.fact.quantity === f.fact.quantity,
      ),
  );
  const awaiting = chosen.filter((f) => !opened.has(f.fact.id));
  const locked = busy || stale || !view.editable;
  const canCorrect = chosen.every(
    (row) =>
      !row.fact.locator.startsWith('visual.v1/') && !view.draft.product.role_proposal?.protection,
  );
  const peers = (row: Row) =>
    !issue || issue === 'measurement' || issue === 'unit'
      ? []
      : ((issue === 'revision' ? row.publicationPeers : row.related) ?? []);
  const negative = outcome === 'reject' || outcome === 'defer';
  const taking = outcome === 'accept' || outcome === 'correct';
  const decisions: AuthoredFactDecision[] = [];
  let problem = '';
  if (outcome && applicability) {
    try {
      for (const row of chosen) {
        const id = row.fact.id;
        const role = roleOf(row, view);
        const decision: AuthoredFactDecision = {
          fact_id: id,
          outcome,
          applicability,
          rationale: reason.trim(),
          ...(negative && issue
            ? {
                issue,
                independent: Object.fromEntries(
                  peers(row)
                    .filter((k) => exceptions[k]?.trim())
                    .map((k) => [k, exceptions[k]!.trim()]),
                ),
              }
            : {}),
          prior_decision_digest: row.review?.decision_digest ?? null,
          ...(outcome === 'correct' ? correction(row.effective_fact, role, edits[id] ?? {}) : {}),
        };
        if (
          outcome === 'correct' &&
          (row.fact.locator.startsWith('visual.v1/') || product.role_proposal?.protection)
        )
          problem =
            'This reading needs a new source review before it can be corrected. The existing source and scope stay fixed.';
        else if (
          outcome === 'correct' &&
          JSON.stringify(decision.corrected_fact ?? decision.corrected_role) ===
            JSON.stringify(role ?? row.effective_fact)
        )
          problem = 'Make a change to each selected reading before saving a correction.';
        const proposed = decision.corrected_fact ?? row.fact;
        if (
          taking &&
          (proposed.unresolved_conditions.length || proposed.scope?.restrictions.length) &&
          applicability !== 'conditional'
        )
          problem =
            'Retain the conditions and unresolved limits by choosing conditional applicability.';
        decisions.push(decision);
      }
    } catch (e) {
      problem = e instanceof Error ? e.message : 'Check the corrected fields.';
    }
  }
  const canSave =
    !locked &&
    outcome &&
    applicability &&
    decisions.length > 0 &&
    (!negative || !!issue) &&
    confirmed &&
    !problem &&
    (!taking || ['exact_model', 'conditional'].includes(applicability)) &&
    (outcome === 'defer' || !awaiting.length);

  function choose(ids: string[], focus?: string) {
    setSelected(ids);
    setExceptions({});
    setIssue('');
    setOutcome('');
    if (focus) setCurrent(focus);
    setConfirmed(false);
    setSaved('');
  }
  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError('');
    setSaved('');
    setConfirmed(false);
    try {
      const next = await client.authoredFactReview(job.summary.id, {
        version: 'authored-fact-review-request.v2',
        expected_job_version: view.job_version,
        expected_snapshot: view.snapshot,
        proposal_digest: view.proposal_digest,
        decisions,
      });
      setSaved(
        'Source decisions saved. Inspect the proposed scope in Reviewable fields before approving it.',
      );
      onUpdate(next);
    } catch (e) {
      const uncertain = !(e instanceof OperatorApiError && e.status === 400);
      setStale(uncertain);
      setError(
        (e instanceof Error ? e.message : 'Save could not be confirmed.') +
          (uncertain
            ? ' Reopen the current evidence and check saved history before deciding again. Your unsaved changes are still shown here.'
            : ' Check your entries and try again.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Authored manufacturer fact review"
      className="visual-review product-readings"
    >
      <h2>
        {product.manufacturer} {product.model} · Check the manufacturer’s specification
      </h2>
      <p>
        {product.manufacturer_part_number && <>Part {product.manufacturer_part_number} · </>}
        {product.hardware_revision && <>Revision {product.hardware_revision} · </>}
        {view.facts.filter((f) => f.review).length} of {view.facts.length} readings saved.
      </p>
      <p>
        Compare the proposed reading with its original. Select only the readings you want to decide
        together. Saving keeps a revisable draft. Product approval happens once on the final scope.
        Admission and the automatic content check are separate.
      </p>
      {!view.editable && (
        <p role="alert">
          This review is closed. Saved readings and original evidence remain available.
        </p>
      )}
      <details>
        <summary>Product-level holds and coverage</summary>
        <p>
          {view.automatic_fact_count} automatic observations · {view.source_assertion_count}{' '}
          authored source assertions · {view.role_interpretation_count} role interpretations.
        </p>
        <ul>
          {view.draft.holds.map((h, i) => (
            <li key={i}>{h}</li>
          ))}
        </ul>
      </details>
      <label>
        Search readings by quantity, status, location or value
        <input value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <p>
        {visible.length} of {view.facts.length} shown. Search does not change your selection. The
        preview lists every selected reading.
      </p>
      <div className="reading-list">
        {visible.map((f, i) => (
          <div key={f.fact.id}>
            <label>
              <input
                type="checkbox"
                aria-label={'Select ' + quantityName(f.fact.quantity) + ' · ' + f.fact.locator}
                disabled={locked}
                checked={selected.includes(f.fact.id)}
                onChange={(e) =>
                  choose(
                    e.target.checked
                      ? [...selected, f.fact.id]
                      : selected.filter((id) => id !== f.fact.id),
                    f.fact.id,
                  )
                }
              />
              {quantityName(f.fact.quantity)} ·{' '}
              {f.review ? decisionName(f.review.decision.outcome) : 'Open'} · {f.fact.locator}
            </label>
            <button
              type="button"
              aria-pressed={current === f.fact.id}
              disabled={busy}
              onClick={() => setCurrent(f.fact.id)}
            >
              Inspect reading {i + 1}
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        disabled={locked || !group.length}
        onClick={() =>
          choose(
            group.map((f) => f.fact.id),
            group[0]?.fact.id,
          )
        }
      >
        Select prepared non-exception source facts ({group.length})
      </button>{' '}
      <button type="button" disabled={locked} onClick={() => choose([])}>
        Clear source-fact selection
      </button>
      <p>
        Grouped selection skips saved readings, role proposals, competing quantities and unresolved
        limits. You must inspect each reading separately.
      </p>
      <div className="visual-grid">
        <AuthoredOriginal
          key={current}
          job={job.summary.id}
          view={view}
          row={active}
          onRead={onRead}
        />
        <aside>
          <h3>{product.model} · Original proposal</h3>
          {fact.original.source_literal ? (
            <p>
              Quoted passage · <mark>{fact.original.source_literal}</mark>
            </p>
          ) : (
            <p>Proposed interpretation only. Check the full source for the exact wording.</p>
          )}
          <FactSummary fact={fact} />
          {active.representation.kind === 'role_interpretation' && (
            <p>
              Proposed function · {words(product.role_proposal?.product_role ?? 'unknown')}. This is
              an interpretation.
            </p>
          )}
          <p>{intendedUse(fact.quantity)}</p>
          {active.review && (
            <section>
              <h4>Saved · {decisionName(active.review.decision.outcome)}</h4>
              {active.review.decision.corrected_fact && (
                <FactSummary fact={active.effective_fact} />
              )}
              {active.review.decision.corrected_role && (
                <p>
                  {words(active.review.decision.corrected_role.product_role)} ·{' '}
                  {active.review.decision.corrected_role.category}
                </p>
              )}
              <p>{active.review.decision.rationale}</p>
            </section>
          )}
          {related.length > 0 && (
            <div>
              <h4>Other readings to compare</h4>
              {related.map((f) => (
                <section key={f.fact.id}>
                  <FactSummary fact={f.effective_fact} />
                  <p>
                    {f.fact.locator} · {f.review ? decisionName(f.review.decision.outcome) : 'Open'}
                  </p>
                  <button type="button" onClick={() => setCurrent(f.fact.id)}>
                    Inspect this alternative
                  </button>
                </section>
              ))}
            </div>
          )}
          {!selected.includes(current) && (
            <button type="button" disabled={locked} onClick={() => choose([...selected, current])}>
              Select this reading
            </button>
          )}
        </aside>
      </div>
      <fieldset disabled={locked}>
        <legend>Decide for {chosen.length} selected reading(s)</legend>
        <p>Your authorized operator identity is recorded with each saved decision.</p>
        <label>
          Source-meaning decision
          <select
            value={outcome}
            onChange={(e) => {
              setOutcome(e.target.value as typeof outcome);
              setIssue('');
              setExceptions({});
              setConfirmed(false);
            }}
          >
            <option value="">Choose an outcome</option>
            <option value="accept">Confirm</option>
            {canCorrect && <option value="correct">Correct</option>}
            <option value="reject">Reject</option>
            <option value="defer">Unable to determine</option>
          </select>
        </label>
        {!canCorrect && (
          <p>
            This selection needs a new source inspection to change its meaning. Keep the original or
            leave a disputed reading out.
          </p>
        )}
        {negative && (
          <label>
            What is in doubt? (required)
            <select
              value={issue}
              onChange={(e) => {
                setIssue(e.target.value as typeof issue);
                setExceptions({});
                setConfirmed(false);
              }}
            >
              <option value="">Choose a reason</option>
              {Object.entries(reviewReasons).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Applicability decision
          <select
            value={applicability}
            onChange={(e) => {
              setApplicability(e.target.value as typeof applicability);
              setConfirmed(false);
            }}
          >
            <option value="">Choose applicability</option>
            <option value="ambiguous">Ambiguous or unresolved</option>
            <option value="conditional">Exact model with retained conditions or limits</option>
            <option value="exact_model">Exact model statement</option>
            <option value="not_applicable">Not applicable to this model</option>
          </select>
        </label>
        {taking && ['ambiguous', 'not_applicable'].includes(applicability) && (
          <p>Only confirm or correct a reading that applies to this exact model.</p>
        )}
        {chosen.map((row, i) => {
          const id = row.fact.id;
          const entry = decisions[i];
          const ports = view.draft.ports
            ?.filter((p) => p.source_fact_ids.includes(id))
            .map((p) => p.label);
          const paths = view.draft.power_paths
            ?.filter((p) => p.source_fact_ids.includes(id))
            .map((p) => p.from_port + ' → ' + p.to_port);
          return (
            <article key={id}>
              <h4>Before saving · {row.fact.locator}</h4>
              {row.disputes?.map((d) => (
                <p key={d.id}>
                  Engineering use on hold · {reviewReasons[d.issue]} disputed for {d.id}. Resolve
                  that decision first.
                </p>
              ))}
              {negative && peers(row).length > 0 && (
                <div>
                  <strong>These readings share the disputed evidence</strong>
                  <p>
                    Saving suspends their engineering use. Existing decisions remain saved. Identify
                    separate support to keep an independent reading available.
                  </p>
                  {view.facts
                    .filter((f) => peers(row).includes(f.fact.id) && !selected.includes(f.fact.id))
                    .map((f) => (
                      <details key={f.fact.id}>
                        <summary>
                          {quantityName(f.fact.quantity)} · {f.fact.locator} ·{' '}
                          {f.review ? decisionName(f.review.decision.outcome) : 'Open'}
                        </summary>
                        <FactSummary fact={f.effective_fact} />
                        <button type="button" onClick={() => setCurrent(f.fact.id)}>
                          Inspect related evidence
                        </button>
                        <label>
                          Independent passage and explanation, if applicable
                          <textarea
                            value={exceptions[f.fact.id] ?? ''}
                            onChange={(e) => {
                              setExceptions({ ...exceptions, [f.fact.id]: e.target.value });
                              setConfirmed(false);
                            }}
                          />
                        </label>
                      </details>
                    ))}
                </div>
              )}
              <FactSummary fact={row.effective_fact} />
              <button type="button" onClick={() => setCurrent(id)}>
                Review evidence for {quantityName(row.fact.quantity)}
              </button>
              {outcome === 'correct' &&
                !row.fact.locator.startsWith('visual.v1/') &&
                !product.role_proposal?.protection && (
                  <FactCorrection
                    fact={row.effective_fact}
                    role={roleOf(row, view)}
                    edits={edits[id] ?? {}}
                    onChange={(value) => {
                      setEdits((old) => ({ ...old, [id]: value }));
                      setConfirmed(false);
                    }}
                  />
                )}
              {outcome && (
                <DecisionEffect
                  choice={outcome}
                  model={product.model}
                  quantity={row.fact.quantity}
                />
              )}
              {ports?.length ? <p>Affected connections · {ports.join(', ')}</p> : null}
              {paths?.length ? <p>Affected paths · {paths.join(', ')}</p> : null}
              {outcome === 'accept' && row.review?.decision.corrected_fact && (
                <FactSummary fact={row.fact} />
              )}
              {entry?.corrected_fact && (
                <>
                  <h4>After correction</h4>
                  <FactSummary fact={entry.corrected_fact} />
                </>
              )}
              {entry?.corrected_role && (
                <p>
                  After correction · {words(entry.corrected_role.product_role)} ·{' '}
                  {entry.corrected_role.category}
                </p>
              )}
            </article>
          );
        })}
        {problem && <p>{problem}</p>}
        {awaiting.length > 0 && outcome !== 'defer' && (
          <p>
            Open the original for {awaiting.length} remaining reading(s) before saving. If the
            evidence cannot be checked, choose Unable to determine.
          </p>
        )}
        <label>
          Clarification (optional)
          <textarea
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setConfirmed(false);
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          {outcome === 'defer'
            ? 'I want to leave the selected readings unresolved without relying on them.'
            : 'I inspected the selected source meanings, model association and all retained conditions.'}{' '}
          This saves source decisions only.
        </label>
        <button type="button" disabled={!canSave} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save selected source decisions'}
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {stale && (
        <button
          type="button"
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
      {saved && <p role="status">{saved}</p>}
      <details>
        <summary>Saved history · {view.history.length} events</summary>
        {view.history.map((event) => (
          <section key={event.id}>
            <h4>
              {event.request.actor_label} · {event.recorded_at}
            </h4>
            {event.items.map(({ decision: d }) => {
              const matched =
                event.request.proposal_digest === view.proposal_digest
                  ? view.facts.find((row) => row.fact.id === d.fact_id)
                  : undefined;
              return (
                <div key={d.fact_id}>
                  <p>
                    {matched
                      ? quantityName(matched.fact.quantity) + ' · ' + matched.fact.locator
                      : 'Earlier proposal'}{' '}
                    · {decisionName(d.outcome)} · {words(d.applicability)} · {d.rationale}
                  </p>
                  {d.corrected_fact && <FactSummary fact={d.corrected_fact} />}
                  {d.corrected_role && (
                    <p>
                      {words(d.corrected_role.product_role)} · {d.corrected_role.category}
                    </p>
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </details>
    </section>
  );
}
