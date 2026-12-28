import { useState } from 'react';
import type { AuthoredAdmissionRequest } from '@expedition/ingestion';
import { scopeReview, type OperatorJobDetail, type ReviewedSelection } from './api.js';

// The operator owns explicit judgment. The service owns the admissible
// selection, holds, exact snapshot and principal. Remount on job version
// change so no local consent or explanation can travel with a changed job.
function literal(value: unknown) {
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value);
}
export function ReviewedScope({
  job,
  onUpdate,
  client = scopeReview,
}: {
  job: OperatorJobDetail;
  onUpdate: (job: OperatorJobDetail) => void;
  client?: typeof scopeReview;
}) {
  const [shown, setShown] = useState<{
      view: ReviewedSelection;
      request: AuthoredAdmissionRequest;
    }>(),
    [reasons, setReasons] = useState<Record<string, string>>({}),
    [reload, setReload] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const review = job.authored_review!;
  const id = job.summary.id;
  const current = shown?.view;
  const ready = !!(
    current?.digest &&
    current.proposal &&
    !current.pending.length &&
    !current.checks.length &&
    !current.existing
  );
  async function preview(checks: string[] = []) {
    const request: AuthoredAdmissionRequest = {
      expected_job_version: review.job_version,
      review_snapshot: review.snapshot,
      proposal_digest: review.proposal_digest,
      ...(checks.length
        ? {
            engineering_scope: {
              version: 'reviewed-engineering-scope.v1',
              exclusions: [],
              held_checks: checks.map((check) => ({ check, rationale: reasons[check].trim() })),
            },
          }
        : {}),
    };
    setBusy(true);
    setError('');
    setConfirmed(false);
    setShown(undefined);
    try {
      setShown({ view: await client.preview(id, request), request });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot open this scope. Reload the job.');
    } finally {
      setBusy(false);
    }
  }
  async function approve() {
    if (busy || !confirmed || !ready || !shown) return;
    const { view, request } = shown;
    setBusy(true);
    setConfirmed(false);
    setError('');
    try {
      onUpdate(
        await client.approve(id, request, {
          ...view.assignment,
          schema_version: '1.0',
          artifact_kind: 'approval',
          decision: 'approved',
          reviewed_at: new Date().toISOString(),
          promotion_decisions: {
            approved_fields: view.fields,
            evidence_acknowledged: true,
            product_role: view.role,
            category: view.category,
            topology_evidence: view.topology,
          },
        }),
      );
    } catch (e) {
      // A lost response may follow a successful save. Require reloading before
      // any further intent and let the service reject stale versions.
      setShown(undefined);
      setReload(true);
      setError(
        (e instanceof Error ? e.message : 'Approval response unavailable.') +
          ' Reload the job before continuing.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="reviewed-scope" aria-label="Reviewed product scope">
      <h3>Review the selected product scope</h3>
      <p>
        Use Authored facts to inspect the original evidence, correct individual readings or leave
        them held. This preview includes only the current draft and its saved decisions.
      </p>
      <button
        type="button"
        disabled={busy || reload}
        onClick={() => {
          setReasons({});
          void preview();
        }}
      >
        Preview reviewed product
      </button>
      {error && <p role="alert">{error}</p>}
      {current && (
        <>
          <p>
            <strong>
              {job.summary.manufacturer} {job.summary.product_model}
            </strong>{' '}
            · {current.target} · {current.category} · {current.role} · reviewer{' '}
            {current.assignment.reviewer_id}
          </p>
          <p>Proposed fields · {current.fields.join(', ')}</p>
          {review.draft.holds.length > 0 && (
            <div className="remaining-holds">
              <strong>Remains unresolved</strong>
              {review.draft.holds.map((h, i) => (
                <p key={i}>{h}</p>
              ))}
            </div>
          )}
          <ul>
            {current.rows.map((row) => {
              const fact = review.facts.find((f) => f.fact.id === row.fact_id)?.effective_fact;
              return (
                <li key={row.fact_id} data-use={row.engineering_use}>
                  <div>
                    <strong>{row.quantity.replaceAll('_', ' ')}</strong> · {row.engineering_use}
                  </div>
                  <div>
                    {fact && (
                      <>
                        <b>
                          {literal(fact.normalized.value)} {fact.normalized.unit}
                        </b>{' '}
                        · {fact.basis} · {fact.mode} {fact.direction}
                        {fact.conditions.map((c, i) => (
                          <p key={i}>
                            {c.key.replaceAll('_', ' ')} · {literal(c.value)} {c.unit}
                          </p>
                        ))}
                      </>
                    )}
                    {row.reason && <p>{row.reason}</p>}
                  </div>
                  <details>
                    <summary>Evidence</summary>
                    <p>{row.locator}</p>
                    <pre>{JSON.stringify(fact, null, 2)}</pre>
                  </details>
                </li>
              );
            })}
          </ul>
          {current.pending.length > 0 && (
            <p>Return to Authored facts to resolve {current.pending.join(', ')}</p>
          )}
          {current.existing && (
            <p>An existing record requires separate comparison. Creation is unavailable.</p>
          )}
          {current.checks.map((check) => (
            <label key={check}>
              {check}
              <textarea
                aria-label={'Reason to keep unresolved · ' + check}
                value={reasons[check] ?? ''}
                onChange={(e) => setReasons({ ...reasons, [check]: e.target.value })}
              />
            </label>
          ))}
          {!!current.checks.length && (
            <button
              type="button"
              disabled={busy || current.checks.some((c) => !reasons[c]?.trim())}
              onClick={() => void preview(current.checks)}
            >
              Preview with stated holds
            </button>
          )}
          {shown?.request.engineering_scope?.held_checks?.map(({ check, rationale }) => (
            <p key={check}>
              Held · {check} · {rationale}
            </p>
          ))}
          {current.issues.length > 0 && <pre>{JSON.stringify(current.issues, null, 2)}</pre>}
          <details>
            <summary>Exact proposed record, evidence and scope</summary>
            <pre>{JSON.stringify(shown, null, 2)}</pre>
          </details>
          {ready && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I reviewed the original evidence, restrictions, conditions, selected scope and
                holds.
              </label>
              <button type="button" disabled={!confirmed || busy} onClick={() => void approve()}>
                Approve this reviewed scope
              </button>
              <p>
                Approval saves this selection only. A separate create action starts admission and
                the software check.
              </p>
            </>
          )}
        </>
      )}
    </article>
  );
}
