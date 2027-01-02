import { useState } from 'react';
import type { ReferenceStudy } from '@expedition/ingestion-runtime';
import { dollars, localMinute, minuteLabel, runLimits, zone } from './study-terms';
import './study-admin.css';

type State = ReturnType<ReferenceStudy['snapshot']>;
type Act = (intent: string, work?: unknown) => Promise<void>;
type Props = { study: State; pending: boolean; act: Act };
type Row = NonNullable<State['summary']>['findings'][number];
export const scenarios = [
  ['standard', 'Full study', 'Run normally through the saved findings and results.'],
  [
    'recovery',
    'Recoverable interruptions',
    'Connection unavailable before authorization, then funding interrupted after the first result. Both can be restored here.',
  ],
  [
    'count-refused',
    'First count refused',
    'A simulated API refusal stops the first reading. This exercise ends with investigation and no results.',
  ],
  [
    'uncertain',
    'Missing generation reply',
    'A possible charge stays reserved. This exercise ends with investigation and no retry.',
  ],
] as const;

export function StudyOrigin({ study: s }: { study: State }) {
  const documents = s.plan.scope.tasks.filter((t) => t.side === 'A');
  return (
    <section className="exercise-origin">
      <h2>Where these products came from</h2>
      <p>
        The offline launcher generated these two fictional products and their PDFs together for this
        practice session. No ingestion request, catalog or upload supplied them. Each exercise uses
        the same two originals.
      </p>
      <p>
        Local practice generator → two original PDFs → six simulated tasks. Open the PDF identity to
        compare the exact source across studies.
      </p>
      <div className="study-grid">
        {documents.map((d) => (
          <article key={d.original}>
            <strong>{d.identity.model}</strong> · {d.pages} pages
            <p>
              {d.identity.manufacturer} {d.identity.part}
            </p>
            <details>
              <summary>Original PDF identity</summary>
              <code>{d.original}</code>
            </details>
          </article>
        ))}
      </div>
    </section>
  );
}

export function StudySetup({
  study: s,
  pending,
  act,
  error,
  now,
  selected,
  previous,
  origin,
  fields,
  remember,
}: Props & {
  error: string;
  now: number;
  selected?: (typeof scenarios)[number][0];
  origin?: React.ReactNode;
  fields?: { name: string; amount?: string; time?: string };
  remember?: (s: { name: string; amount?: string; time?: string }) => void;
  previous?: NonNullable<State['administration']>['setup'];
}) {
  const { scope } = s.plan;
  const documents = scope.tasks.filter((t) => t.side === 'A');
  const [name, setName] = useState(fields?.name ?? previous?.name ?? '');
  const [scenario, choose] = useState<string>(selected ?? '');
  const [amount, setAmount] = useState<string | undefined>(fields?.amount);
  const [time, setTime] = useState<string | undefined>(fields?.time);
  const expires = Date.parse(scope.terms.expires);
  const { requested, end, amountText, timeText } = runLimits(
    scope.cap,
    previous?.authorization ?? scope.cap,
    previous ? Math.min(previous.until, expires) : expires,
    amount,
    time,
  );
  const validTime = !!end && end > now && end <= expires;
  return (
    <section className="reference-work setup-work">
      <header>
        <small>OFFLINE PRACTICE · NEW STUDY</small>
        <h1>Set up a reference study</h1>
        {selected && (
          <p>
            Exercise · <strong>{scenarios.find(([id]) => id === selected)?.[1]}</strong>
          </p>
        )}
        {previous && (
          <p role="status">
            This is an editable copy. Preparing it saves a new proposal. The original study,
            previous decisions and spending stay unchanged.
          </p>
        )}
        <p>
          Use fictional publications and simulated funds. All processing stays on this computer.
          Preparing a proposal starts no work.
        </p>
      </header>
      <fieldset disabled={pending}>
        <legend>1 · Name and scope</legend>
        <label>
          Study name
          <input
            type="text"
            maxLength={100}
            placeholder="Enter a study name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              remember?.({ name: e.target.value, amount, time });
            }}
          />
        </label>
        {origin ?? <StudyOrigin study={s} />}
        <p>
          Each publication receives two independent readings and one challenge. Reader A uses{' '}
          {scope.terms.models.A}. Reader B uses {scope.terms.models.B}. All six tasks are simulated.
        </p>
      </fieldset>
      {!origin && !selected && (
        <fieldset disabled={pending}>
          <legend>2 · Choose an exercise</legend>
          {scenarios.map(([id, title, text]) => (
            <label className="practice-option" key={id}>
              <input
                type="radio"
                name="exercise"
                value={id}
                checked={scenario === id}
                onChange={() => choose(id)}
              />
              <span>
                <strong>{title}</strong>
                <br />
                {text}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <fieldset disabled={pending}>
        <legend>{origin || selected ? '2' : '3'} · Propose limits</legend>
        <div className="study-grid">
          <label>
            Run limit in simulated USD
            <input
              inputMode="decimal"
              value={amountText}
              onChange={(e) => {
                setAmount(e.target.value);
                remember?.({ name, amount: e.target.value, time });
              }}
            />
          </label>
          <label>
            Stop new requests before ({zone()})
            <input
              type="datetime-local"
              step={60}
              max={localMinute(expires)}
              value={timeText}
              onChange={(e) => {
                setTime(e.target.value);
                remember?.({ name, amount, time: e.target.value });
              }}
            />
          </label>
        </div>
        <p>
          Study ceiling {dollars(scope.cap)} · latest stop {minuteLabel(expires)}. Each operation
          must fit the available funding and authorization. Saved findings have no review deadline.
        </p>
        {!requested && (
          <p role="alert">
            Enter a positive amount up to {dollars(scope.cap)} with at most six decimal places.
          </p>
        )}
        {!validTime && (
          <p role="alert">Choose a future, unambiguous time within the study period.</p>
        )}
        <p>
          Saved proposals keep their original name and publications. You can prepare a revision
          without changing the original. Review the spending and time limits again before deciding
          whether to authorize.
        </p>
        <button
          disabled={!name.trim() || (!scenario && !origin) || !validTime || !requested || pending}
          onClick={() =>
            void act('prepare', {
              name: name.trim(),
              ...(origin ? {} : { scenario }),
              authorization: requested,
              until: end,
              originals: documents.map((d) => d.original),
            })
          }
        >
          {pending ? 'Checking originals…' : 'Prepare proposal'}
        </button>
        {error && (
          <p role="alert">
            {error} <button onClick={() => location.reload()}>Reload saved state</button>
          </p>
        )}
      </fieldset>
    </section>
  );
}

export function StudyRecovery({
  study: s,
  pending,
  act,
  recheck,
}: Props & { recheck?: () => Promise<void> }) {
  const practice = s.administration;
  const task = s.steps.find((x) => !x.seal);
  const doc = s.plan.scope.tasks.find((t) => t.key + '-' + t.side === task?.slot);
  const affected = doc
    ? doc.identity.model + ' · ' + (doc.side === 'C' ? 'Challenge' : 'Reader ' + doc.side)
    : '';
  if (
    s.phase === 'proposed' &&
    practice?.setup?.scenario === 'recovery' &&
    !practice.connectionRestored
  )
    return (
      <section role="alert">
        {recheck ? (
          <>
            <h2>Connection unavailable</h2>
            <p>
              The connection check failed before authorization. Nothing was sent or charged. Check
              again when service has been restored.
            </p>
            <button disabled={pending} onClick={() => void recheck()}>
              Check connection
            </button>
          </>
        ) : (
          <>
            <h2>Simulated connection unavailable</h2>
            <p>
              This is a local preflight failure. No authorization, count, generation or charge was
              recorded. Restoring the fictional connection only makes the proposal available for
              your decision.
            </p>
            <button disabled={pending} onClick={() => void act('check-connection')}>
              Restore simulated connection
            </button>
          </>
        )}
      </section>
    );
  if (s.phase === 'blocked') {
    const held = s.liability?.runHeld;
    const count = s.stoppedAt === 'counting' || s.stoppedAt === 'checking-count';
    return (
      <section className="study-recovery" role="alert">
        <h2>
          {held
            ? 'Unsettled generation'
            : count
              ? 'Input count could not be confirmed'
              : 'Investigation required'}
        </h2>
        {affected && <p>{affected}</p>}
        <p>{s.issue}</p>
        {held ? (
          <p>
            {dollars(held)} remains reserved for this study. A hold is a possible cost. Check the
            task receipts and reconcile the charge before any further use.
          </p>
        ) : count ? (
          <p>
            No generation was recorded for this task. A live count could disclose the document.
            Check endpoint access and the count receipt. Never resubmit an uncertain request.
          </p>
        ) : (
          <p>
            Check the saved evidence, authorization and accounting records against the last
            completed task. A missing reply does not establish zero cost.
          </p>
        )}
        <p>
          No automatic retry. Preserve all receipts. No next operation is authorized here.
          Reconnecting does not release a hold.
        </p>
        <details>
          <summary>Investigation details</summary>
          <p>
            Stop reason {s.reason} · task {task?.slot ?? 'unavailable'} ·{' '}
            {s.stoppedAt ?? 'stage unknown'}
          </p>
          <code>{s.plan.digest}</code>
        </details>
      </section>
    );
  }
  if (s.phase !== 'paused' || s.reason === 'cancelled') return null;
  const b = s.budget;
  const funding = s.reason === 'insufficient_funding' || s.reason === 'funding_expired';
  const isBudget = funding || s.reason === 'authorization_exhausted' || s.reason === 'hard_limit';
  const restore =
    practice?.setup?.scenario === 'recovery' &&
    !practice.fundsRestored &&
    s.reason === 'insufficient_funding';
  return (
    <section className="study-recovery">
      <h2>
        {funding
          ? 'Eligible funding unavailable'
          : s.reason === 'authorization_exhausted'
            ? 'Run limit reached'
            : s.reason === 'hard_limit'
              ? 'A study limit prevents the next request'
              : 'Work is paused'}
      </h2>
      {s.reason === 'connection_lost' && (
        <p role="status">
          {practice?.linkDown
            ? 'Connection interrupted. Waiting for service to return before you can resume. No new requests are being sent.'
            : 'Connection restored. Work is still paused. Resume when ready.'}
        </p>
      )}
      {isBudget && b?.reason && (
        <>
          <p>
            <strong>At the stop</strong> · next reservation {dollars(b.maximum)} · shortfall{' '}
            {dollars(b.shortfall)}
          </p>
          {b.limits
            .filter((x) => x.shortfall > 0)
            .map((x) => (
              <p key={x.name}>
                {x.name} · {dollars(x.available)} available · {dollars(x.shortfall)} missing
              </p>
            ))}
        </>
      )}
      <p>
        {funding
          ? 'Increasing authorization alone cannot supply missing funds. Restore eligible funding before resuming.'
          : s.reason === 'hard_limit'
            ? 'A higher run allowance cannot override this limit. Preserve completed work.'
            : s.reason === 'authorization_exhausted'
              ? 'A larger run allowance requires a new explicit decision within the study ceiling.'
              : s.reason === 'pool_busy'
                ? 'Reconcile the outstanding operation before resuming.'
                : 'Completed results remain saved.'}
      </p>
      {restore && !recheck ? (
        <button disabled={pending} onClick={() => void act('restore-funding')}>
          Restore simulated funding
        </button>
      ) : (
        <button disabled={pending} onClick={() => void act('check-funding')}>
          Check available funding
        </button>
      )}
      {s.refreshedFunds && (
        <p role="status">
          Separate funding observation · {dollars(s.refreshedFunds.available)} before holds, as of{' '}
          {new Date(s.refreshedFunds.asOf).toLocaleString()}.{' '}
          {s.refreshedFunds.expires <= Date.now() ? 'Expired. ' : ''}No new request started. Resume
          checks all limits again.
        </p>
      )}
    </section>
  );
}

const labels: Record<string, string> = {
  confirm: 'Confirm',
  correct: 'Correct',
  reject: 'Reject',
  insufficient: 'Unable to determine',
  human_confirmed: 'Confirmed',
  independently_corroborated: 'Corroborated',
  rejected: 'Rejected',
  unresolved: 'Unresolved',
  sample_inspected: 'Sample checked',
  automatic_absence: 'Blank notice · no assertion',
};
const text = (v: string) => labels[v] ?? v.replaceAll('_', ' ');
function Rating({ claim }: { claim: Row['value'] }) {
  if (!claim) return null;
  return (
    <article>
      <strong>
        {claim.subject} · {claim.concept}
      </strong>
      <p>
        {claim.literal} {claim.unit && !claim.literal.endsWith(claim.unit) ? claim.unit : ''} ·{' '}
        {claim.meaning} · {claim.scope}
      </p>
      {claim.conditions.length > 0 && <p>Conditions · {claim.conditions.join(' · ')}</p>}
      {claim.restrictions.length > 0 && <p>Restrictions · {claim.restrictions.join(' · ')}</p>}
      {claim.uncertainty && <p>Uncertainty · {claim.uncertainty}</p>}
      {claim.evidence.map((e, i) => (
        <blockquote key={i}>
          Page {e.page} · {e.locator}
          <br />
          {e.passage}
        </blockquote>
      ))}
    </article>
  );
}

export function StudyResults({
  study: s,
  endpoint = '/api/ingestion/research',
}: {
  study: State;
  endpoint?: string;
}) {
  const [query, search] = useState(''),
    [filter, choose] = useState(''),
    [model, select] = useState('');
  const [key, inspect] = useState('');
  const [page, show] = useState<number>();
  const [error, fail] = useState(false);
  const rows = s.summary!.findings;
  const options = [...new Set(rows.map((r) => r.publication))];
  const selected = rows.filter(
    (r) =>
      (!filter || r.action === filter || r.status === filter) &&
      (!model || r.publication === model) &&
      (!query.trim() ||
        JSON.stringify([r.model, r.original, r.value, r.reason, r.readings])
          .toLowerCase()
          .includes(query.trim().toLowerCase())),
  );
  const active = selected.find((r) => r.key === key);
  const url = active && page && active.publication + '-' + page + '.png';
  const group = active?.assertion;
  return (
    <section className="study-results">
      <h2>Decision details</h2>
      <p>
        <strong>{s.summary!.assertions} distinct specifications</strong> ·{' '}
        {s.summary!.groups.human_confirmed ?? 0} human-confirmed ·{' '}
        {s.summary!.groups.independently_corroborated ?? 0} independently corroborated ·{' '}
        {s.summary!.rejected} rejected · {s.summary!.held} unresolved
      </p>
      {s.phase === 'resolved' && (
        <a href="#inventory-decision">Go to the research acceptance decision</a>
      )}
      <p>
        Each row records a review or an independent agreement. Samples and repeated evidence can
        refer to the same specification. The supported total counts that specification once.
        Rejections and unresolved questions stay separate.
      </p>
      <div className="study-grid">
        <label>
          Publication
          <select value={model} onChange={(e) => select(e.target.value)}>
            <option value="">All publications</option>
            {options.map((id) => (
              <option key={id} value={id}>
                {rows.find((r) => r.publication === id)?.model} · Publication {id}
              </option>
            ))}
          </select>
        </label>
        <label>
          Decision or outcome
          <select value={filter} onChange={(e) => choose(e.target.value)}>
            <option value="">All outcomes</option>
            {Object.keys(labels).map((k) => (
              <option key={k} value={k}>
                {text(k)} ({rows.filter((r) => r.action === k || r.status === k).length})
              </option>
            ))}
          </select>
        </label>
        <label>
          Search findings and reasons
          <input type="search" value={query} onChange={(e) => search(e.target.value)} />
        </label>
      </div>
      <p role="status">
        {selected.length} of {rows.length} rows ·{' '}
        {new Set(selected.map((x) => x.assertion).filter(Boolean)).size} linked specifications
      </p>
      <div className="study-grid">
        <div className="results-list" aria-label="Results">
          {selected.map((r) => (
            <button
              key={r.key}
              aria-pressed={key === r.key}
              onClick={() => {
                inspect(r.key);
                show(undefined);
                fail(false);
              }}
            >
              <strong>
                {r.model} · {(r.value ?? r.original)?.concept ?? 'Page ' + r.page}
              </strong>
              <br />
              {(r.value ?? r.original)?.literal} · {text(r.status)}
              {r.action === 'correct' ? ' · Corrected' : ''}
            </button>
          ))}
        </div>
        {active ? (
          <section className="finding-detail">
            <h3>
              {active.manufacturer} · {active.model}
            </h3>
            <strong>{text(active.status)}</strong>
            {active.issue && <p>Disputed evidence · {text(active.issue)}</p>}
            {active.disputes?.map((d) => (
              <p key={d.key}>
                Held for a shared {text(d.issue)} issue with{' '}
                {rows.find((r) => r.key === d.key)?.original?.concept ?? 'another reading'}. The
                original decision is preserved.
              </p>
            ))}
            {!!active.quality?.length && (
              <p>
                Check the cited region, exact part and applicable exceptions. The reading is held
                until its supporting evidence is resolved.
              </p>
            )}
            <p>{active.reason ? 'Reason or note · ' + active.reason : ''}</p>
            {active.remaining > 0 && <p>{active.remaining} remaining questions</p>}
            {active.original && (
              <>
                <h4>Original proposal</h4>
                <Rating claim={active.original} />
              </>
            )}
            {active.value &&
              (active.action === 'correct' ||
                JSON.stringify(active.value) !== JSON.stringify(active.original)) && (
                <>
                  <h4>Reviewed interpretation</h4>
                  <Rating claim={active.value} />
                </>
              )}
            <div>
              {[
                ...new Set([
                  ...(active.page ? [active.page] : []),
                  ...Object.values(active.readings).flatMap((c) => c.evidence.map((e) => e.page)),
                  ...(active.original?.evidence ?? []).map((e) => e.page),
                ]),
              ].map((p) => (
                <button
                  key={p}
                  onClick={() => {
                    fail(false);
                    show(p);
                  }}
                >
                  Original page {p}
                </button>
              ))}
            </div>
            {url &&
              (error ? (
                <p role="alert">
                  Original could not be verified. Reopen the saved study before relying on it.
                </p>
              ) : (
                <a href={endpoint + '/' + url} target="_blank" rel="noreferrer">
                  <img
                    key={url}
                    onError={() => fail(true)}
                    src={endpoint + '/' + url}
                    alt={active.model + ' original page ' + page}
                  />
                </a>
              ))}
            <details>
              <summary>Source and decision history</summary>
              <p>Publication SHA-256</p>
              <code>{active.source}</code>
              {group && (
                <p>
                  Shares this specification with{' '}
                  {rows.filter((x) => x.assertion === group).length - 1} other rows.
                </p>
              )}
              {Object.entries(active.readings).map(([id, c]) => (
                <div key={id}>
                  <h4>Reading {id}</h4>
                  <Rating claim={c} />
                </div>
              ))}
              {s.history
                .filter((h) => h.key === active.key)
                .map((h) => {
                  const a = h.action as {
                    action: string;
                    reason: string;
                    correction: Row['value'];
                  };
                  return (
                    <div key={h.revision}>
                      Revision {h.revision} · {text(a.action)} {a.reason}
                      <Rating claim={a.correction} />
                    </div>
                  );
                })}
            </details>
          </section>
        ) : (
          <p>
            {selected.length
              ? 'Select a row to inspect evidence and decision history.'
              : 'No matching findings. Change the filter or search.'}
          </p>
        )}
      </div>
    </section>
  );
}
