import { useState, useRef, useEffect } from 'react';
import type { ReferenceStudy } from '@expedition/ingestion-runtime';

type Snapshot = ReturnType<ReferenceStudy['snapshot']>;
const endpoint = '/api/ingestion/research';
const dollars = (n: number) => '$' + (n / 1e6).toFixed(6);
async function contact(data?: object): Promise<Snapshot> {
  const res = await fetch(endpoint, {
    cache: 'no-store',
    ...(data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
      : {}),
  });
  if (!res.ok)
    throw Error(
      res.status === 404
        ? 'No study configured. Deterministic ingestion remains available.'
        : 'Study unavailable or action refused. Reopen to check scope and saved decisions.',
    );
  return res.json();
}

function Coverage({
  gate,
  save,
  pending,
}: {
  gate: NonNullable<Snapshot['coverage']>;
  save: (work: unknown) => void;
  pending: boolean;
}) {
  const [loaded, mark] = useState<Record<string, boolean>>({});
  const [actions, set] = useState<
    Record<string, { page_hash: string; reason: string; disposition: string }>
  >({});
  const entries = Object.entries(gate.pages);
  const hold = Object.values(actions).some((a) =>
    ['missing', 'unreadable', 'incomplete', 'contamination', 'unresolved'].includes(a.disposition),
  );
  return (
    <section>
      <h2>Inspect coverage before disclosure</h2>
      <p>
        Both original inventories remain sealed. A page finding grants no technical credit. Leave
        uncertain pages on hold.
      </p>
      {entries.map(([name, page]) => {
        const value = actions[name] ?? { page_hash: page.sha256, reason: '', disposition: '' };
        return (
          <fieldset key={name}>
            <legend>
              {page.model} · page {page.page}
            </legend>
            <a href={endpoint + '/' + name} target="_blank" rel="noreferrer">
              <img
                style={{ maxHeight: 380, maxWidth: '100%' }}
                src={endpoint + '/' + name}
                alt={page.model + ' inspection page ' + page.page}
                onLoad={() => mark((old) => ({ ...old, [name]: true }))}
              />
            </a>
            <p>
              Original page rendering · <code>{page.sha256}</code>
            </p>
            <label>
              Finding{' '}
              <select
                aria-label="Coverage finding"
                value={value.disposition}
                onChange={(e) =>
                  set({ ...actions, [name]: { ...value, disposition: e.target.value } })
                }
              >
                <option value="">Choose after inspection</option>
                {page.white ? (
                  <option value="blank">Inspected blank page</option>
                ) : (
                  <>
                    <option value="irrelevant">Irrelevant content</option>
                    <option value="no_applicable_evidence">No applicable evidence</option>
                  </>
                )}
                <option value="missing">Missing applicable evidence</option>
                <option value="unreadable">Unreadable</option>
                <option value="incomplete">Incomplete rendering</option>
                <option value="contamination">Contamination</option>
                <option value="unresolved">Unresolved concern</option>
              </select>
            </label>
            <label>
              Evidence and reason{' '}
              <textarea
                value={value.reason}
                onChange={(e) => set({ ...actions, [name]: { ...value, reason: e.target.value } })}
              />
            </label>
          </fieldset>
        );
      })}
      <button
        disabled={
          pending ||
          !entries.every(
            ([name]) => loaded[name] && actions[name]?.reason.trim() && actions[name]?.disposition,
          )
        }
        onClick={() => save({ scope: gate.scope, actions })}
      >
        {hold ? 'Record hold and stop' : 'Confirm coverage and continue'}
      </button>
    </section>
  );
}
export function ReferenceStudies() {
  const [s, set] = useState<Snapshot>();
  const [error, message] = useState('');
  const [pending, busy] = useState(false);
  const [amount, changeAmount] = useState('');
  const [until, changeUntil] = useState('');
  const [successor, consent] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [risk, acceptRisk] = useState(false);
  const [counts, allowCounts] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let active = true,
      timer: number;
    function refresh() {
      void contact()
        .then((snapshot) => {
          if (!active) return;
          set(snapshot);
          // Presentation refresh only. The backend runs and persists independently.
          if (snapshot.phase === 'reading') timer = window.setTimeout(refresh, 1000);
        })
        .catch((e) => {
          if (active) message(e.message);
        });
    }
    if (!s || s.phase === 'reading') refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [s?.phase]);
  async function act(intent: string, work?: unknown) {
    if (!s || pending) return;
    busy(true);
    message('');
    try {
      const value = await contact({
        intent,
        digest: s.plan.digest,
        revision: s.revision,
        control: s.control,
        ...(intent === 'authorize' || intent === 'successor'
          ? {
              authorization: amount
                ? Number(amount)
                : intent === 'successor'
                  ? s.authorization
                  : s.plan.scope.cap,
              until: until ? Date.parse(until) : Date.parse(s.plan.scope.terms.expires),
            }
          : {}),
        ...(intent === 'authorize' && s.plan.scope.terms.countedRisk
          ? { acceptCountRisk: risk, authorizeCounts: counts }
          : {}),
        confirmed: intent === 'successor' ? successor : confirmed,
        work,
        reference: s.summary?.reference,
      });
      set(value);
      consent(false);
      acceptRisk(false);
      allowCounts(false);
      confirm(false);
      changeAmount('');
      changeUntil('');
      if (intent === 'save')
        frame.current?.contentWindow?.postMessage(
          { type: 'saved', queue: value.queue?.queue },
          location.origin,
        );
    } catch (e) {
      message((e as Error).message);
    } finally {
      busy(false);
    }
  }
  useEffect(() => {
    const listen = (e: MessageEvent) => {
      if (
        e.origin === location.origin &&
        e.source === frame.current?.contentWindow &&
        e.data?.type === 'research-draft' &&
        s?.queue?.queue === e.data.queue
      ) {
        void act('save', {
          queue: e.data.queue,
          actions: e.data.actions,
          effort: { seconds: null, micro_usd: null, basis: 'unmeasured' },
        });
      }
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  });
  if (!s)
    return (
      <section>
        <h1>Independent reference studies</h1>
        <p role="status">{error || 'Opening study…'}</p>
      </section>
    );
  const { scope, digest } = s.plan;
  const saved = Object.keys(s.draft?.actions ?? {}).length;
  return (
    <section className="reference-work">
      <h1>Independent reference studies</h1>
      <p>
        <strong>
          {scope.terms.mode === 'simulation'
            ? 'Offline simulation · fictional evidence'
            : scope.terms.mode === 'intercepted'
              ? 'Intercepted transport · fictional evidence'
              : 'Included-only research · OpenAI Responses'}
        </strong>{' '}
        · Research decisions grant no product authority.
      </p>
      {error && <p role="alert">{error}</p>}
      {scope.terms.installation && (
        <p>
          Windows operator {scope.terms.installation.operator} · project {scope.terms.project}.{' '}
          {scope.terms.counting
            ? 'One count and one generation per task. Counting discloses the original and continuation.'
            : 'Strict maximum. Generation only.'}{' '}
          No retries. Reopening this installation can continue authorized work.
        </p>
      )}
      <div className="accounting-grid">
        <div>
          Stage
          <br />
          <strong>{s.phase}</strong>
        </div>
        <div>
          Sealed responses
          <br />
          <strong>
            {s.steps.filter((x) => x.seal).length} / {scope.tasks.length}
          </strong>
        </div>
        <div>
          Estimated / study ceiling
          <br />
          <strong>
            {dollars(scope.estimate)} / {dollars(scope.cap)}
          </strong>
        </div>
        <div>
          Usage at plan rates
          <br />
          <strong>
            {dollars(s.liability?.recognized ?? s.steps.reduce((n, x) => n + (x.usage ?? 0), 0))}
          </strong>
        </div>
      </div>
      <section aria-label="Incremental spending">
        <h2>Work and financial status</h2>
        <p>
          {scope.tasks.length - s.steps.filter((x) => x.seal).length} remaining ·{' '}
          {s.reason ?? s.phase} · hard lifetime ceiling {dollars(scope.limits.lifetime)} · threshold{' '}
          {scope.advisoryPercent}%
        </p>
        {s.liability && (
          <p>
            {s.budget ? 'Journal' : 'Reopened journal'} · run commitment{' '}
            {dollars(s.liability.charged)} including run holds {dollars(s.liability.runHeld)}. Pool
            holds {dollars(s.liability.held)} include this run. Disputed usage counts once.{' '}
            {s.liability.open.map((x) => (
              <strong key={x.slot}>
                {x.slot} · {x.state}{' '}
              </strong>
            ))}
            {!s.budget && 'No current funding assessment.'}
          </p>
        )}
        {s.budget ? (
          <>
            <p>
              Last funding check {new Date(s.budget.asOf).toISOString()} · period {s.budget.period}{' '}
              through {new Date(s.budget.ends).toISOString()}
            </p>
            {!s.liability && (
              <p>
                Run usage {dollars(s.budget.recognized)} · run holds {dollars(s.budget.runHeld)} ·
                pool holds {dollars(s.budget.held)} · observed eligible credits{' '}
                {dollars(s.budget.credits)}
              </p>
            )}
            <p>
              Authorized {dollars(s.budget.authorization)} · remaining authorization{' '}
              {dollars(s.budget.remainingAuthorization)} · shortfall {dollars(s.budget.shortfall)}
            </p>
            <details>
              <summary>Limits at the last admission check</summary>
              {s.budget.limits.map((x) => (
                <p key={x.name}>
                  {x.name} · available {dollars(x.available)} · shortfall {dollars(x.shortfall)}
                </p>
              ))}
            </details>
          </>
        ) : (
          !s.liability && (
            <p>
              No current financial observation.{' '}
              {s.phase === 'proposed' && 'An uncommitted proposal reserves no funds.'}
            </p>
          )
        )}
        {s.advisory && (
          <p role="status">
            Advisory threshold reached. {s.phase !== 'blocked' && 'Affordable work can continue.'}
          </p>
        )}
        {s.phase === 'reading' && s.control && (
          <button disabled={pending} onClick={() => void act('defer')}>
            Defer after current operation
          </button>
        )}
        {(s.phase === 'proposed' || s.phase === 'paused') && (
          <div>
            <label>
              Run authorization in micro-USD{' '}
              <input
                type="number"
                min="1"
                max={scope.cap}
                value={amount}
                placeholder={String(s.authorization ?? scope.cap)}
                onChange={(e) => {
                  changeAmount(e.target.value);
                  confirm(false);
                  consent(false);
                }}
              />
            </label>
            <label>
              Exclusive expiry in UTC{' '}
              <input
                type="text"
                value={until}
                placeholder={scope.terms.expires}
                onChange={(e) => {
                  changeUntil(e.target.value);
                  confirm(false);
                  consent(false);
                }}
              />
            </label>
          </div>
        )}
        {s.phase === 'paused' && (
          <div>
            <p>{s.issue} Review the limits before continuing.</p>
            <button
              disabled={pending || s.reason === 'expired_permission' || !!amount || !!until}
              onClick={() => void act('resume')}
            >
              Resume existing authorization
            </button>
            <label>
              <input
                type="checkbox"
                checked={successor}
                onChange={(e) => consent(e.target.checked)}
              />
              I approve the new allowance and expiry for this unchanged work. Prior spending and
              attempts remain in force.
            </label>
            <button disabled={pending || !successor} onClick={() => void act('successor')}>
              Approve successor and resume
            </button>
          </div>
        )}
      </section>
      <details open={s.phase === 'proposed'}>
        <summary>Publications, permissions and spending limits</summary>
        <p>
          {scope.terms.project} · {scope.destination} · {scope.handling}. Independent first reads
          use separate contexts. Only the corresponding B history and sealed A reading cross into
          each challenge. {scope.disclosure} {scope.settings}.
          {scope.terms.models.A === scope.terms.models.B &&
            ' Same model on both sides. Shared errors remain possible.'}
        </p>
        <p>
          Included funding only. No paid fallback or retries. Sequential settlement. Shared lifetime
          ceiling {dollars(scope.limits.lifetime)}. Expires {scope.terms.expires}. Funding periods
          are checked independently.
        </p>
        <table>
          <thead>
            <tr>
              {[
                'Publication',
                'Pass',
                'Model',
                'Input limit / planned output cap',
                'Simulated input count',
                'Estimate',
                'Strict fallback',
                'Padded tokens',
                'Selected reservation',
                'Generation meter (input / output)',
                'Usage at tariff',
                'State',
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {scope.tasks.map((x, i) => (
              <tr key={x.key + x.side}>
                <td>
                  {x.identity.manufacturer} {x.identity.model} · {x.pages} pp.
                </td>
                <td>{x.side === 'C' ? 'Challenge B' : 'Reader ' + x.side}</td>
                <td>
                  {x.model} · {x.effort}
                </td>
                <td>
                  {x.quote.input_limit} / {x.quote.output_limit}
                </td>
                <td>
                  {s.steps[i]?.count?.input ??
                    (x.template ? 'Requires both sealed readings' : 'Unmeasured')}
                </td>
                <td>{dollars(x.quote.estimate_micro_usd)}</td>
                <td>{dollars(x.quote.amount)}</td>
                <td>{s.steps[i]?.paddedInput ?? '—'}</td>
                <td>
                  {s.steps[i]?.selected === undefined ? 'Pending' : dollars(s.steps[i]!.selected!)}
                </td>
                <td>
                  {s.steps[i]?.meteredInput === undefined
                    ? '—'
                    : s.steps[i]?.meteredInput + ' / ' + s.steps[i]?.meteredOutput}
                </td>
                <td>{s.steps[i]?.usage === undefined ? '—' : dollars(s.steps[i]!.usage!)}</td>
                <td>
                  {s.liability?.open.find((row) => row.slot === x.key + '-' + x.side)?.state ??
                    s.steps[i]?.state ??
                    'Waiting'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Authorization digest <code>{digest}</code>
        </p>
        <details>
          <summary>Bound study, original and request hashes</summary>
          <pre>{JSON.stringify(scope, null, 2)}</pre>
        </details>
      </details>
      {scope.tariff && (
        <div>
          {Object.entries(scope.tariff.capabilities).map(([model, c]) => (
            <p key={model}>
              {model} · {c.maxInput.toLocaleString('en-US')} maximum input ·{' '}
              {c.maxOutput.toLocaleString('en-US')} maximum output including reasoning ·{' '}
              {c.context.toLocaleString('en-US')} total context
            </p>
          ))}
          <p>
            Counting is separate from generation.{' '}
            {scope.terms.countedRisk
              ? 'Provider-counted risk with ' +
                scope.terms.countedRisk.paddingPercent +
                '% padding. Actual charges could exceed the selected reservation and remaining ceiling. No enforced meter. Differences suspend the study.'
              : 'Strict maximum input. Counts cannot lower this reservation.'}{' '}
            Counts do not establish completeness.
          </p>
          <p>
            Proposed next maximum ·{' '}
            {s.steps.filter((x) => x.seal).length === scope.tasks.length
              ? 'No remaining request'
              : dollars(scope.tasks[s.steps.filter((x) => x.seal).length]!.quote.amount)}
            . Funding and authority are checked before dispatch.
          </p>
        </div>
      )}
      {!scope.completionCovered && (
        <p>
          Advisory forecast · full reservations total {dollars(scope.total)}. Completion is
          uncertain. Stop before a reservation would exceed the remaining ceiling.
        </p>
      )}
      {s.phase === 'coverage' && s.coverage && (
        <Coverage
          key={s.coverage.scope}
          gate={s.coverage}
          pending={pending}
          save={(work) => void act('coverage', work)}
        />
      )}
      {s.phase === 'proposed' && (
        <div>
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => confirm(e.target.checked)}
            />{' '}
            I authorize this exact{' '}
            {scope.terms.mode === 'simulation' ? 'simulation' : 'research study'} and confirm
            handling rights, isolated processing, retention, rates and included-only funding.
          </label>
          {scope.terms.countedRisk && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={counts}
                  onChange={(e) => allowCounts(e.target.checked)}
                />{' '}
                I authorize the separate count disclosures, including when the strict fallback
                cannot fit.
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={risk}
                  onChange={(e) => acceptRisk(e.target.checked)}
                />{' '}
                I accept this exact padded count policy and the risk of actual usage above the
                reservation.
              </label>
            </>
          )}
          <button
            disabled={!confirmed || pending || (!!scope.terms.countedRisk && !(risk && counts))}
            onClick={() => void act('authorize')}
          >
            Authorize bounded study
          </button>
        </div>
      )}
      {s.phase === 'reading' && (
        <p role="status">
          Reading and settling each response. Closing this view will not cancel work.
        </p>
      )}
      {s.phase === 'blocked' && (
        <p role="alert">{s.issue} No automatic retry. Preserve all receipts.</p>
      )}
      {s.phase === 'review' && s.queue && (
        <>
          <p>
            {saved} / {s.queue.pending} decisions saved. Inspect the original before confirming each
            interpretation.
          </p>
          <iframe
            title="Consolidated research review"
            ref={frame}
            src={endpoint + '/review.html'}
            onLoad={() =>
              frame.current?.contentWindow?.postMessage(
                { type: 'restore', queue: s.queue?.queue, actions: s.draft?.actions ?? {} },
                location.origin,
              )
            }
            style={{ width: '100%', height: '76vh', border: '1px solid #cedbe0' }}
          />
          <button
            disabled={pending || saved !== s.queue.pending}
            onClick={() => void act('review', s.draft)}
          >
            Finish evidence review
          </button>
        </>
      )}
      {s.summary && (
        <>
          <h2>
            {s.phase === 'accepted'
              ? 'Research inventory accepted'
              : 'Review the research inventory'}
          </h2>
          <p>
            {s.summary.assertions} distinct assertions · {s.summary.groups.human_confirmed ?? 0}{' '}
            human-confirmed · {s.summary.groups.independently_corroborated ?? 0} independently
            corroborated · {s.summary.held} unresolved
          </p>
          <code>{s.summary.reference}</code>
          {s.phase === 'resolved' && (
            <p>
              <button disabled={pending} onClick={() => void act('accept')}>
                Accept research inventory
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}
