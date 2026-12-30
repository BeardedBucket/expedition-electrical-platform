import { useState, useRef, useEffect } from 'react';
import type { ReferenceStudy } from '@expedition/ingestion-runtime';

type Snapshot = ReturnType<ReferenceStudy['snapshot']>;
const endpoint = '/api/ingestion/research';
import { dollars, allowance, deadline, wallTime, zone } from './study-terms';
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
      res.status === 403
        ? 'Session expired or access refused. Reconnect to this study. Check the saved state before acting again.'
        : res.status === 404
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
        uncertain pages on hold. Confirming all pages releases the two challenges under the existing
        limits. Any hold ends disclosure for this attempt. Unsaved choices are local to this view.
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
  const [stop, askStop] = useState<{ intent: 'pause' | 'cancel'; control: string }>();
  const [amount, changeAmount] = useState('');
  const [until, changeUntil] = useState('');
  const [successor, consent] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [risk, acceptRisk] = useState(false);
  const [counts, allowCounts] = useState(false);
  const [badDate, invalidDate] = useState(false);
  const [ready, showReady] = useState(false);
  const [dirty, markDirty] = useState(false);
  const [clock, tick] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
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
    if (!pending && (!s || s.phase === 'reading')) refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [s?.phase, pending]);
  async function act(intent: string, work?: unknown) {
    if (!s || pending) return;
    busy(true);
    message('');
    try {
      const value = await contact({
        intent,
        digest: s.plan.digest,
        revision: s.revision,
        control: stop?.intent === intent ? stop.control : s.control,
        ...(intent === 'authorize' || intent === 'successor'
          ? {
              authorization: amount
                ? allowance(amount, s.plan.scope.cap)
                : intent === 'successor'
                  ? s.authorization
                  : s.plan.scope.cap,
              until: until ? wallTime(until) : (s.until ?? Date.parse(s.plan.scope.terms.expires)),
            }
          : {}),
        ...(intent === 'authorize' && s.plan.scope.terms.countedRisk
          ? { acceptCountRisk: risk, authorizeCounts: counts }
          : {}),
        confirmed: stop?.intent === intent ? true : intent === 'successor' ? successor : confirmed,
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
      if (intent === 'save') markDirty(false);
      if (intent === 'save')
        frame.current?.contentWindow?.postMessage(
          { type: 'saved', queue: value.queue?.queue, ...value.history.at(-1) },
          location.origin,
        );
    } catch (e) {
      if (intent === 'save') {
        // No receipt could also mean an interrupted acknowledgment. Keep
        // the entered evidence visible, and require readback before edits.
        markDirty(true);
        frame.current?.contentWindow?.postMessage(
          { type: 'save-unknown', queue: s.queue?.queue },
          location.origin,
        );
      }
      message((e as Error).message);
    } finally {
      askStop(undefined);
      busy(false);
    }
  }
  useEffect(() => {
    const listen = (e: MessageEvent) => {
      if (
        e.origin !== location.origin ||
        !frame.current ||
        e.source !== frame.current.contentWindow
      )
        return;
      if (e.data?.type === 'research-ready')
        showReady(e.data.queue === s?.queue?.queue && e.data.ready === true);
      if (
        e.origin === location.origin &&
        e.source === frame.current?.contentWindow &&
        e.data?.queue === s?.queue?.queue &&
        e.data?.type === 'research-discard'
      )
        markDirty(false);
      if (
        e.origin === location.origin &&
        e.source === frame.current?.contentWindow &&
        e.data?.queue === s?.queue?.queue &&
        e.data?.type === 'research-dirty'
      )
        markDirty(true);
      if (
        e.origin === location.origin &&
        e.source === frame.current?.contentWindow &&
        e.data?.type === 'research-draft' &&
        s?.queue?.queue === e.data.queue
      ) {
        if (!ready || e.data.revision !== s?.revision || pending) {
          frame.current.contentWindow?.postMessage(
            { type: 'save-unknown', queue: s?.queue?.queue },
            location.origin,
          );
          showReady(false);
          message('Reopen the latest saved decisions before editing.');
          return;
        }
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
        {error && <a href="/pair">Reconnect to the local study</a>}
      </section>
    );
  const { scope, digest } = s.plan;
  const requested = amount ? allowance(amount, scope.cap) : (s.authorization ?? scope.cap);
  const end = until ? wallTime(until) : (s.until ?? Date.parse(scope.terms.expires));
  const lower =
    s.phase === 'paused' &&
    typeof requested === 'number' &&
    typeof end === 'number' &&
    (requested < (s.authorization ?? 0) || end < (s.until ?? 0));
  const invalid =
    badDate || !requested || !end || end <= clock || end > Date.parse(scope.terms.expires);
  const step = s.steps.at(-1);
  const position = s.liability ?? s.budget;
  const used = position?.committed ?? s.historical;
  const saved = Object.keys(s.draft?.actions ?? {}).length;
  if (s.phase === 'review' && s.queue)
    return (
      <section className="reference-work">
        <h1>
          {scope.terms.mode !== 'included' ? 'Fictional practice · ' : ''}Check manufacturer
          specifications
        </h1>
        <p>
          Research only. Save each decision as an editable draft. Finishing locks all saved choices
          for scoring. Research acceptance is separate. Neither step approves a product or
          installation.
        </p>
        <div role="status">
          <strong>
            {saved} / {s.queue.pending} decisions saved.{' '}
          </strong>
          {dirty && 'Unsaved changes. '} {error}
          {(!ready || error) && (
            <>
              {' '}
              Check that the original and decisions loaded. If interrupted, keep this view for
              comparison and{' '}
              <a href={location.href} target="_blank" rel="noreferrer">
                reopen the saved study
              </a>{' '}
              or <a href="/pair">reconnect</a>. Do not repeat a decision already saved.
            </>
          )}
        </div>
        <iframe
          title="Consolidated research review"
          ref={frame}
          src={endpoint + '/review.html'}
          onLoad={() => {
            showReady(false);
            const child = frame.current;
            if (!child?.contentDocument?.getElementById('payload')) {
              message(
                'The saved evidence is unavailable or changed. Restore matching originals before continuing.',
              );
              return;
            }
            child.contentWindow?.postMessage(
              {
                type: 'restore',
                queue: s.queue?.queue,
                pending: s.queue?.pending,
                revision: s.revision,
                actions: s.draft?.actions ?? {},
                history: s.history,
              },
              location.origin,
            );
          }}
          style={{ width: '100%', height: '86vh', border: '1px solid #cedbe0' }}
        />
        <button
          disabled={!ready || dirty || pending || !saved || saved !== s.queue.pending}
          onClick={() => void act('review', s.draft)}
        >
          Finish evidence review
        </button>
      </section>
    );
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
      {error && (
        <p role="alert">
          {error} <a href="/pair">Reconnect</a> or{' '}
          <button onClick={() => location.reload()}>Reload saved state</button>
        </p>
      )}
      <section aria-label="Study controls explained">
        <h2>{s.phase === 'proposed' ? 'Before you authorize' : 'This study'}</h2>
        <p>
          Closing the monitor leaves authorized work running. Pair again after eight hours or a lost
          session. Pairing never changes permission.
        </p>
        <p>
          One approval starts four independent full-document reads and then two challenges. A count
          shares the document before generation. Generation may use credits even if its reply is
          incomplete. Only the next affordable operation starts.
        </p>
        <p>
          Unclear page coverage stops disclosure before challenges. Inspect flagged pages to
          continue or hold. Afterward review exceptions and samples, then decide whether to accept
          the research inventory. No deadline for review. Expired permission stops new requests.
        </p>
        <p>
          There is no automatic future start. Leave this plan unsigned to do nothing. To change this
          allowance or expiry, pause first. Changes to documents or models require a new plan.
        </p>
        {scope.terms.installation && <a href="/pair">Reconnect with a new code</a>}
      </section>
      {scope.terms.installation && (
        <p>
          Windows operator {scope.terms.installation.operator} · project {scope.terms.project}.{' '}
          {scope.terms.counting
            ? 'One count and one generation per task. Counting discloses the original and continuation.'
            : 'Strict maximum. Generation only.'}{' '}
          No retries. Reconnecting shows the saved decision. Only valid, unstopped work can
          continue.
        </p>
      )}
      <div className="accounting-grid">
        <div>
          Stage
          <br />
          <strong>{s.reason === 'cancelled' ? 'cancelled' : s.phase}</strong>
        </div>
        <div>
          Sealed responses
          <br />
          <strong>
            {s.steps.filter((x) => x.seal).length} / {scope.tasks.length}
          </strong>
        </div>
        <div>
          Planning estimate / study ceiling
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
          Historical expenditure{' '}
          {s.historical === undefined ? 'unknown' : dollars(s.historical - (s.historicalHold ?? 0))}
          . Outstanding pool liabilities{' '}
          {position
            ? dollars(position.held)
            : s.openingHold === undefined
              ? 'awaiting check'
              : dollars(s.openingHold)}
          . Remaining cumulative capacity{' '}
          {used === undefined ? 'unknown' : dollars(Math.max(0, scope.limits.lifetime - used))}.
          Provider billing remains unconfirmed here.
        </p>
        <p>
          Recorded run authorization {dollars(s.authorization ?? 0)}.{' '}
          {s.phase === 'reading'
            ? 'Checking permission before each disclosure.'
            : 'No new operation is running.'}{' '}
          Maximum cumulative exposure {dollars(scope.limits.lifetime)}.{' '}
          {step && !step.seal && s.phase === 'reading' ? (
            <>
              Current reservation {step.selected === undefined ? 'pending' : dollars(step.selected)}{' '}
              · strict quote {dollars(step.reserved)}.
            </>
          ) : ['proposed', 'reading', 'paused', 'coverage'].includes(s.phase) &&
            s.reason !== 'cancelled' ? (
            'Next reservation pending a fresh admission check.'
          ) : (
            'No further operation scheduled.'
          )}
        </p>
        {s.phase === 'proposed' && (
          <p>
            Eligible funding at opening{' '}
            {s.openingFunds && s.openingFunds.expires > clock
              ? dollars(Math.max(0, s.openingFunds.available - (s.openingHold ?? 0))) +
                ' · expires ' +
                deadline(s.openingFunds.expires)
              : 'unknown or expired'}
            . Checked again before work.
          </p>
        )}
        {s.reason === 'coverage_hold' && s.coverage?.held && (
          <section>
            <h3>Recorded coverage hold</h3>
            {Object.entries(s.coverage.held).map(([name, a]) => (
              <p key={name}>
                {s.coverage!.pages[name].model} · page {s.coverage!.pages[name].page} ·{' '}
                {a.disposition} · {a.reason}{' '}
                <a href={endpoint + '/' + name} target="_blank" rel="noreferrer">
                  Inspect saved page
                </a>
              </p>
            ))}
          </section>
        )}
        {s.phase === 'blocked' && (
          <p role="alert">
            {s.issue} No automatic retry. Preserve all receipts. Reconcile open charges. No next
            operation is authorized here.
          </p>
        )}
        <p>
          The estimate assumes all tasks. It can exceed the ceiling. Each new dispatch must fit the
          remaining limits. Usage at plan rates is not a provider invoice.
        </p>
        {s.until && (
          <p>Recorded permission expiry {deadline(s.until, clock)}. Funding can expire earlier.</p>
        )}
        {s.phase === 'reading' && (
          <p role="status">
            Current step {s.steps.at(-1)?.slot} · {s.steps.at(-1)?.state ?? 'reopening saved work'}
          </p>
        )}
        <p>
          {scope.tasks.length - s.steps.filter((x) => x.seal).length} remaining ·{' '}
          {s.reason?.replaceAll('_', ' ') ?? s.phase} · hard lifetime ceiling{' '}
          {dollars(scope.limits.lifetime)} · threshold {scope.advisoryPercent}%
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
              Last funding check {new Date(s.budget.asOf).toLocaleString()} · period{' '}
              {s.budget.period} · observed eligibility ends{' '}
              {deadline(Math.min(s.budget.expires, s.budget.ends))}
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
              {s.openingFunds
                ? 'No dispatch reservation yet.'
                : 'No current financial observation.'}{' '}
              {s.phase === 'proposed' && 'An uncommitted proposal reserves no funds.'}
            </p>
          )
        )}
        {s.advisory && (
          <p role="status">
            Advisory threshold reached. {s.phase !== 'blocked' && 'Affordable work can continue.'}
          </p>
        )}
        {s.pendingStop ? (
          <p role="status">
            {s.pendingStop === 'cancel' ? 'Cancellation' : 'Pause'} pending for this study. Waiting
            for the current operation to settle. No next dispatch.
          </p>
        ) : (
          s.control &&
          (s.phase === 'reading' ||
            s.phase === 'coverage' ||
            (s.phase === 'paused' && s.reason !== 'cancelled')) && (
            <div>
              {s.phase === 'reading' && (
                <button
                  disabled={pending}
                  onClick={() => askStop({ intent: 'pause', control: s.control! })}
                >
                  Pause this study
                </button>
              )}
              <button
                disabled={pending}
                style={{ marginLeft: 12 }}
                onClick={() => askStop({ intent: 'cancel', control: s.control! })}
              >
                Cancel this study
              </button>
              {stop && (
                <fieldset>
                  <legend>
                    {stop.intent === 'pause'
                      ? 'Pause this study?'
                      : 'Permanently cancel this study?'}
                  </legend>
                  <p>
                    Work continues until confirmed. An operation already dispatched may finish and
                    use credits. Receipts and charges remain. After the stop takes effect no next
                    operation starts, including generation after a count.
                  </p>
                  <p>
                    {stop.intent === 'pause'
                      ? 'Resume later under unchanged valid permission. An expired count cannot be repeated.'
                      : 'You cannot resume this study. Other studies are unaffected.'}
                  </p>
                  <button
                    disabled={pending || stop.control !== s.control}
                    onClick={() => void act(stop.intent)}
                  >
                    {stop.intent === 'pause' ? 'Confirm pause' : 'Confirm permanent cancellation'}
                  </button>
                  <button
                    style={{ marginLeft: 12 }}
                    disabled={pending}
                    onClick={() => askStop(undefined)}
                  >
                    Keep current state
                  </button>
                  {stop.control !== s.control && <p>State changed. Check again.</p>}
                </fieldset>
              )}
            </div>
          )
        )}
        {s.reason === 'cancelled' && <p role="status">{s.issue} No resume is available.</p>}
        {(s.phase === 'proposed' || (s.phase === 'paused' && s.reason !== 'cancelled')) && (
          <div>
            <label>
              Run limit in USD (minimum $0.000001, up to six decimals){' '}
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                placeholder={dollars(s.authorization ?? scope.cap).slice(1)}
                onChange={(e) => {
                  changeAmount(e.target.value);
                  confirm(false);
                  consent(false);
                }}
              />
            </label>
            <label>
              Stop before local time in {zone()}{' '}
              <input
                type="datetime-local"
                onInput={(e) => invalidDate(e.currentTarget.validity.badInput)}
                step="0.001"
                value={until}
                onChange={(e) => {
                  invalidDate(e.target.validity.badInput);
                  changeUntil(e.target.value);
                  confirm(false);
                  consent(false);
                }}
              />
            </label>
            <p role="status">
              {lower
                ? 'You may increase a limit within this scope. Keep the saved amount and expiry or cancel remaining work.'
                : invalid
                  ? 'Enter a valid USD limit and an unambiguous future time within this plan. Avoid repeated or skipped clock times.'
                  : 'Proposed limit ' + dollars(requested) + ' · expires ' + deadline(end, clock)}
            </p>
          </div>
        )}
        {s.phase === 'paused' && s.reason !== 'cancelled' && (
          <div>
            <p>
              {s.issue}{' '}
              {s.reason === 'expired_permission' &&
                'Use a later time within the plan to approve changed limits. Expiry of the plan itself requires a new scope.'}{' '}
              Resume checks funding and permission before new work. Leave both fields empty to keep
              the saved limits. A change can increase them only within this plan.
            </p>
            <button
              disabled={
                invalid || pending || s.reason === 'expired_permission' || !!amount || !!until
              }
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
            <button
              disabled={
                pending ||
                !successor ||
                lower ||
                invalid ||
                (requested === s.authorization && end === s.until)
              }
              onClick={() => void act('successor')}
            >
              Approve changed limits and resume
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
          ceiling {dollars(scope.limits.lifetime)}. Expires{' '}
          {deadline(Date.parse(scope.terms.expires))}. Funding periods are checked independently.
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
          {s.phase === 'proposed' && (
            <p>
              First request at the strict ceiling · {dollars(scope.tasks[0]!.quote.amount)}. Recheck
              funding and authority before any disclosure.
            </p>
          )}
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
            disabled={
              invalid || !confirmed || pending || (!!scope.terms.countedRisk && !(risk && counts))
            }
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
            corroborated · {s.summary.rejected} rejected · {s.summary.held} unresolved
          </p>
          <code>{s.summary.reference}</code>
          {s.phase === 'resolved' && (
            <p>
              Acceptance records this research denominator. It cannot approve a product or start
              another study.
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
