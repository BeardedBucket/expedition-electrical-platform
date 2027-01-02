import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { scenarios, StudySetup, StudyRecovery, StudyResults } from './StudyAdministration';
import type { ReferenceStudy } from '@expedition/ingestion-runtime';

type Snapshot = ReturnType<ReferenceStudy['snapshot']>;
const pairLink = document.querySelector('meta[name="exercise-library"]')
  ? '/operator-pair'
  : '/pair';
const discardMessage =
  'Leave this finding and discard unsaved edits? Saved decisions will stay unchanged.';
const endpoint = '/api/ingestion/research';
import { dollars, deadline, localMinute, minuteLabel, runLimits, zone } from './study-terms';
async function contact(url: string, data?: object): Promise<Snapshot> {
  const res = await fetch(url, {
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

// The response counter measures sealed tasks, the money bar measures recorded
// usage. Neither estimates elapsed work or implies a provider heartbeat.
function StudyProgress({
  study: s,
  disconnected = false,
}: {
  study: Snapshot;
  disconnected?: boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  // An explicit transition may originate far below the fold. Announce the
  // result once without moving the operator on subsequent status polls.
  useEffect(() => {
    const target = panel.current?.closest('.study-frame') ?? panel.current;
    target?.scrollIntoView?.({ block: 'start' });
  }, [s.phase]);
  const total = s.plan.scope.tasks.length;
  const sealed = s.steps.filter((step) => step.seal).length;
  const step = s.steps.at(-1);
  const usage = s.liability?.recognized ?? s.steps.reduce((n, x) => n + (x.usage ?? 0), 0);
  const amount = s.authorization;
  const active = s.phase === 'reading';
  const finalizing = sealed === total && active;
  const stop = s.reason === 'cancelled';
  const labels: Record<string, string> = {
    checking: 'Checking evidence and permission',
    counting: 'Waiting for the input count',
    'checking-count': 'Checking the saved count receipt',
    counted: 'Checking the cost against your limits',
    reserved: 'Reservation saved. Checking permission',
    dispatch: 'Waiting for the response',
    validating: 'Checking the result and saving evidence',
  };
  const task = step && s.plan.scope.tasks.find((item) => item.key + '-' + item.side === step.slot);
  const stage = disconnected
    ? 'Connection lost · current activity unknown'
    : s.pendingStop
      ? 'Stopping after the current operation'
      : finalizing
        ? 'Preparing your review'
        : active
          ? 'Working · no action needed'
          : stop
            ? 'Cancelled permanently'
            : s.phase === 'paused'
              ? 'Paused · no new requests'
              : s.phase === 'blocked'
                ? 'Stopped · investigation needed'
                : s.phase === 'review'
                  ? 'AI work complete · ready for your review'
                  : s.phase === 'resolved'
                    ? 'Review saved · research acceptance pending'
                    : 'Research accepted';
  const fictional = s.plan.scope.terms.mode !== 'included';
  return (
    <section ref={panel} className="study-progress" aria-label="Study progress">
      <h2 role="status">{stage}</h2>
      {active && !disconnected && !s.pendingStop && (
        <p>
          {finalizing ? (
            'All responses saved. Building the local evidence list.'
          ) : task && step && !step.seal ? (
            <>
              {task.side === 'C' ? 'Comparing readings' : 'Independent reading ' + task.side} ·
              document {task.key} · {labels[step.state] ?? 'Checking saved work'}
            </>
          ) : (
            'Checking saved work and preparing the next task.'
          )}{' '}
          You can leave this window.
        </p>
      )}
      <div className="study-meters">
        <div>
          <strong>
            {sealed} of {total} responses saved · {Math.floor((100 * sealed) / total)}%
          </strong>
          <progress aria-label="Responses saved" max={total} value={sealed} />
        </div>
        {amount !== undefined && amount > 0 && (
          <div>
            <strong>
              {fictional ? 'Simulated usage' : 'Usage at plan rates'} · {dollars(usage)} of{' '}
              {dollars(amount)} · {Math.floor((100 * usage) / amount)}%
            </strong>
            <progress
              aria-label="Recorded usage against authorized amount"
              max={amount}
              value={usage}
            />
          </div>
        )}
      </div>
      {active && (
        <p>
          Local worker last checked {new Date(s.observedAt).toLocaleTimeString()}. This checks the
          local worker. An outstanding reply can take longer. Usage updates after settlement.{' '}
          {s.until && <>No new requests at or after {deadline(s.until)}.</>}
        </p>
      )}
      {s.phase === 'review' && (
        <p>
          No AI work or spending is pending. Review at your own pace. The spending deadline does not
          limit this review.
        </p>
      )}
    </section>
  );
}
type Handoff = {
  requestId: string;
  requester?: string;
  requestedFor: string;
  origin: string;
  schedule: string;
  scenario: string;
  scope: string;
  previous: string | null;
  sources: {
    number: string;
    plan: string;
    model: string;
    manufacturer: string;
    part: string | null;
    revision: string | null;
    pages: number;
    source: string;
  }[];
};
type Entry = {
  index: number;
  request?: Handoff;
  originals?: Handoff['sources'];
  intake?: { digest: string; jobs: string[] };
  comparison?: { reference: string; assertions: number; held: number };
  reason?: string;
  simulation?: {
    label?: string;
    revision: string;
    control?: string;
    setup?: string;
    down?: boolean;
    task?: string;
    stop?: string;
    amount?: number;
    held?: number;
    limit?: number;
  };
  restore?: 'check-connection' | 'restore-funding';
  name?: string;
  phase: string;
  sealed: number;
  saved: number;
  total?: number;
  digest: string;
};
const listUrl = endpoint + '/exercises';
const address = (n: number) => (n === 0 ? endpoint : listUrl + '/' + n);
const home = '#/research';
const studyLink = (n: number) => home + '/study/' + n;
const requestLink = (n: number) => home + '/request/' + n;
const setupLink = (n: number) => home + '/setup/' + n;
const description = (e: Entry) =>
  !e.name
    ? 'New request'
    : e.phase === 'proposed'
      ? 'Awaiting decision'
      : e.phase === 'review'
        ? 'Ready for review'
        : e.phase === 'reading'
          ? 'Processing'
          : e.phase === 'blocked'
            ? 'Investigation needed'
            : e.phase;
const openLink = (e: Entry) => (e.name ? studyLink(e.index) : requestLink(e.index));
type SetupInputs = { name: string; amount?: string; time?: string };
const title = (e: Entry) => e.name || e.request?.sources.map((x) => x.model).join(' and ');

// Only navigation enters browser history. No decisions or contact data
// travel in a URL. Returning to a saved study always refetches its state.
export function ReferenceStudies() {
  if (!document.querySelector('meta[name="exercise-library"]')) return <StudyScreen />;
  if (document.querySelector('meta[name="simulator"]')) return <SimulatorPanel />;
  return <PracticeNavigation />;
}
// The switch is owned by the static shell. Move the same element and
// listeners into the study header, without remounting a review on theme change.
function StudyHeader({
  page,
  index,
  phase,
  blocked,
}: {
  page?: string;
  index: number;
  phase?: Snapshot['phase'];
  blocked: string;
}) {
  const mount = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const button = document.getElementById('study-theme');
    if (!button || !mount.current) return;
    const parent = button.parentNode,
      next = button.nextSibling;
    mount.current.append(button);
    return () => {
      parent?.insertBefore(button, next);
    };
  }, []);
  const locked = !!blocked && blocked !== discardMessage;
  const trail = [{ label: 'Work queue', route: home }];
  if (page) trail.push({ label: 'Request', route: requestLink(index) });
  if (page === 'study' || page === 'scope')
    trail.push({ label: 'Study setup', route: home + '/scope/' + index });
  if (page === 'source') trail.push({ label: 'Publication', route: location.hash });
  if (page === 'setup' || page === 'edit')
    trail.push({ label: page === 'edit' ? 'Revise setup' : 'Study setup', route: location.hash });
  if (page === 'study') {
    const label =
      phase === 'review'
        ? 'Review'
        : phase === 'resolved' || phase === 'accepted'
          ? 'Results'
          : phase === 'proposed'
            ? 'Proposal'
            : phase === 'declined'
              ? 'Decision'
              : phase === 'reading' || phase === 'paused' || phase === 'blocked'
                ? 'Progress'
                : 'Study';
    trail.push({ label, route: studyLink(index) });
  }
  return (
    <>
      <header className="research-bar">
        <div className="research-brand">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 6C9 4 5.5 4 2 4.5v14c3.5-.5 7-.5 10 1.5 3-2 6.5-2 10-1.5v-14C18.5 4 15 4 12 6v14" />
          </svg>
          Research
        </div>
        <nav aria-label="Study navigation">
          <ol>
            {trail.map(({ label, route }, i) => (
              <li key={route}>
                {i === trail.length - 1 ? (
                  <span aria-current="page">{label}</span>
                ) : (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      location.hash = route;
                    }}
                  >
                    {label}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <div className="research-display" ref={mount} />
      </header>
      {blocked && (
        <div className="navigation-status" role="status">
          {blocked === discardMessage
            ? 'Unsaved edit. Leaving this finding will ask whether to discard it.'
            : blocked}
        </div>
      )}
    </>
  );
}
function PracticeNavigation() {
  const [phase, showPhase] = useState<Snapshot['phase']>();
  const [route, visit] = useState(location.hash);
  const [blocked, protect] = useState('');
  const fields = useRef(new Map<string, SetupInputs>());
  useEffect(() => {
    function changed() {
      if (blocked && (blocked !== discardMessage || !confirm(discardMessage))) {
        history.replaceState(null, '', route);
        return;
      }
      protect('');
      visit(location.hash);
      window.scrollTo(0, 0);
    }
    function warn(e: BeforeUnloadEvent) {
      if (blocked === discardMessage) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener('hashchange', changed);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('hashchange', changed);
      window.removeEventListener('beforeunload', warn);
    };
  }, [blocked, route]);
  const match =
    /^#\/research\/(study|request|scope|source|setup|edit)\/(0|[1-9]\d*)(?:\/(1|2))?$/.exec(route);
  const page = match?.[1],
    index = Number(match?.[2] ?? 0);
  return (
    <div className="study-frame">
      <StudyHeader page={page} index={index} phase={phase} blocked={blocked} />
      {page === 'study' ? (
        <StudyScreen
          onPhase={showPhase}
          key={route}
          url={address(index)}
          protect={protect}
          index={index}
        />
      ) : (
        <PracticePage
          key={route}
          index={index}
          source={match?.[3]}
          page={page}
          protect={protect}
          fields={fields.current}
          onPrepared={(slot) => {
            // Commit the saved route and the component together. An
            // asynchronous hashchange can still see the old save guard.
            history.replaceState(null, '', home + '/edit/' + slot);
            history.pushState(null, '', studyLink(slot));
            visit(studyLink(slot));
            window.scrollTo(0, 0);
          }}
        />
      )}
    </div>
  );
}
async function directory(body?: object) {
  const r = await fetch(
    listUrl,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { cache: 'no-store' },
  );
  if (!r.ok)
    throw Error(
      'Check the saved request list before trying again. If access has expired, reconnect.',
    );
  return r.json();
}
// The simulator and the operator share a paired session, never a route or
// selected record. Polls observe one installation at a time without replacing
// a name being edited or issuing any request on the operator's behalf.
function SimulatorPanel() {
  const [list, setList] = useState<Entry[]>([]);
  const [pending, busy] = useState(false);
  const [notice, say] = useState('');
  const [error, fail] = useState('');
  const [reload, refresh] = useState(0);
  const [names, name] = useState<Record<string, string>>({});
  const [confirming, ask] = useState<{
    intent: 'delete' | 'reset' | 'restart';
    target?: Entry;
    revision: string;
    scopes: string[];
    message: string;
  }>();
  const confirmation = useRef<HTMLElement>(null);
  useEffect(() => {
    if (confirming) confirmation.current?.scrollIntoView({ block: 'center' });
  }, [confirming]);
  const [editing, edit] = useState<string>();
  const [updated, stamp] = useState<number>();
  useEffect(() => {
    if (pending) return;
    let active = true,
      timer: number;
    async function poll() {
      try {
        const rows: Entry[] = await directory();
        if (!active) return;
        if (!rows.every((e) => e.simulation)) throw Error('Simulator unavailable.');
        setList(rows);
        stamp(Date.now());
        // Status only. Serial polling backs off when no operator is processing.
        timer = window.setTimeout(poll, rows.some((e) => e.phase === 'reading') ? 1000 : 3000);
      } catch (e) {
        if (active) fail((e as Error).message);
      }
    }
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [pending, reload]);
  const entries = list.filter((e) => e.request);
  const running = entries.some((e) => e.phase === 'reading');
  const protectedRow = (e: Entry) =>
    e.phase === 'reading' || (e.phase === 'paused' && e.reason !== 'cancelled');
  const display = (e: Entry) => e.simulation?.label || e.name || 'Scenario ' + (e.index + 1);
  const revision = list[0]?.simulation?.revision;
  async function perform(action: () => Promise<void>, result: string) {
    if (pending) return;
    busy(true);
    fail('');
    say('');
    try {
      await action();
      setList(await directory());
      stamp(Date.now());
      say(result);
      ask(undefined);
      edit(undefined);
    } catch {
      fail(
        'Action could not be confirmed. Refresh scenarios and check the saved state before acting again.',
      );
    } finally {
      busy(false);
    }
  }
  function dispatch(e: Entry, intent: string) {
    const data = e.simulation!;
    void perform(
      async () => {
        await contact(address(e.index), {
          intent,
          digest: e.digest,
          confirmed: false,
          setup: data.setup,
          control: data.control,
        });
      },
      intent === 'disconnect'
        ? 'Interruption recorded. Waiting for any request already sent to settle.'
        : 'Service restored. The operator controls whether work continues.',
    );
  }
  function removal(e?: Entry, restart = false) {
    if (!revision) return;
    ask({
      intent: restart ? 'restart' : e ? 'delete' : 'reset',
      target: e,
      scopes: (e ? [e] : entries).map((x) => x.digest),
      revision,
      message:
        e && restart
          ? 'Reset “' +
            display(e) +
            '” as a fresh request with the same starting condition? No permissions, spending or decisions carry over.'
          : e
            ? 'Delete “' + display(e) + '” from both active lists?'
            : 'Reset the queue and remove all ' +
              entries.length +
              ' scenarios from both active lists?',
    });
  }
  return (
    <section className="reference-work setup-work simulator">
      <header>
        <h1>Test admin</h1>
        <p>Offline simulator · fictional requests and funding</p>
      </header>
      <p>
        Keep this tab open alongside the operator. Only this panel controls the exercise. Changes to
        the connection never start work.
      </p>
      <div className="sim-actions">
        <a href={'/' + home} target="_blank" rel="noopener">
          Open operator in a separate tab
        </a>
        <button
          disabled={pending}
          onClick={() => {
            fail('');
            refresh((x) => x + 1);
          }}
        >
          Refresh scenarios
        </button>
        <button
          disabled={pending || !entries.length || entries.some(protectedRow)}
          onClick={() => removal()}
        >
          Reset queue
        </button>
      </div>
      <p>
        {updated
          ? 'Last checked ' + new Date(updated).toLocaleTimeString()
          : 'Opening saved scenarios…'}{' '}
        · {entries.length} in queue
      </p>
      {entries.some(protectedRow) && (
        <p>
          Finish or cancel active and paused studies in the operator before clearing the queue. An
          interruption preserves requests already sent.
        </p>
      )}
      {error && (
        <p role="alert">
          {error} <a href="/pair">Reconnect</a>
        </p>
      )}
      <p role="status">{pending ? 'Saving…' : notice}</p>
      {confirming && (
        <section ref={confirmation} className="study-recovery" role="alert">
          <strong>{confirming.message}</strong>
          <p>
            Unsaved edits can no longer be submitted. Saved evidence, judgments and liabilities
            remain archived. Open a fresh request to start again.
          </p>
          <button disabled={pending} onClick={() => ask(undefined)}>
            Keep scenarios
          </button>
          <button
            disabled={pending}
            onClick={() =>
              void perform(
                async () => {
                  if (confirming.intent === 'restart' && confirming.target) {
                    const e = confirming.target;
                    await directory({
                      revision: confirming.revision,
                      cursor: entries.length,
                      replacing: e.digest,
                      scenario: e.request!.scenario,
                      label: display(e),
                    });
                    return;
                  }
                  await directory({
                    manage: confirming.intent,
                    revision: confirming.revision,
                    scopes: confirming.scopes,
                  });
                },
                confirming.intent === 'restart'
                  ? 'Fresh request created. Open the new study in the operator.'
                  : 'Removed from the active queue. Saved evidence preserved.',
              )
            }
          >
            {confirming.intent === 'restart'
              ? 'Confirm new run'
              : confirming.intent === 'reset'
                ? 'Confirm reset'
                : 'Confirm delete'}
          </button>
        </section>
      )}
      <h2>Active scenarios</h2>
      {!entries.length && <p>Create a scenario below to place a request in the operator queue.</p>}
      <div className="sim-list">
        {entries.map((e) => {
          const m = e.simulation!;
          return (
            <article key={e.digest} data-slot={e.index}>
              <div>
                <small>
                  Study {e.index + 1} · {e.request!.requestId}
                </small>
                <h3>{display(e)}</h3>
                <p>
                  {scenarios.find((x) => x[0] === e.request!.scenario)?.[1]}
                  {e.name ? ' · ' + e.name : ''}
                </p>
                <a href={'/' + openLink(e)} target="_blank" rel="noopener">
                  Open in operator
                </a>
              </div>
              <div>
                <strong>
                  {description(e)} · {e.sealed}/6 tasks
                </strong>
                <progress max={6} value={e.sealed} aria-label="Saved tasks" />
                <p>
                  {m.stop ? 'Stopping after settlement' : m.task || e.reason?.replaceAll('_', ' ')}
                </p>
                {m.limit !== undefined && (
                  <p>
                    {m.amount === undefined ? 'Usage pending' : dollars(m.amount) + ' used'} of{' '}
                    {dollars(m.limit)}
                    {m.held ? ' · ' + dollars(m.held) + ' reserved' : ''}
                  </p>
                )}
                {e.total !== undefined && (
                  <p>
                    {e.saved}/{e.total} decisions saved
                  </p>
                )}
              </div>
              <div className="sim-actions">
                {e.phase === 'reading' && !m.stop && e.sealed < 6 && (
                  <button
                    disabled={pending || !m.control}
                    onClick={() => dispatch(e, 'disconnect')}
                  >
                    Interrupt connection
                  </button>
                )}
                {m.down && e.phase === 'paused' && (
                  <button disabled={pending} onClick={() => dispatch(e, 'reconnect')}>
                    Reconnect successfully
                  </button>
                )}
                {e.reason === 'connection_lost' && !m.down && (
                  <strong>Connected · awaiting operator resume</strong>
                )}
                {e.restore && (
                  <button disabled={pending} onClick={() => dispatch(e, e.restore!)}>
                    {e.restore === 'check-connection'
                      ? 'Restore simulated connection'
                      : 'Restore simulated funding'}
                  </button>
                )}
                {editing === e.digest ? (
                  <>
                    <label>
                      Scenario name
                      <input
                        maxLength={80}
                        value={names[e.digest] ?? ''}
                        onChange={(ev) => name({ ...names, [e.digest]: ev.target.value })}
                      />
                    </label>
                    <button
                      disabled={pending || !names[e.digest]?.trim()}
                      onClick={() =>
                        void perform(async () => {
                          await directory({
                            manage: 'rename',
                            revision: m.revision,
                            scopes: [e.digest],
                            label: names[e.digest],
                          });
                        }, 'Scenario renamed. Operator request unchanged.')
                      }
                    >
                      Save name
                    </button>
                    <button onClick={() => edit(undefined)}>Keep name</button>
                  </>
                ) : (
                  <button
                    disabled={pending}
                    onClick={() => {
                      name({ ...names, [e.digest]: display(e) });
                      edit(e.digest);
                    }}
                  >
                    Rename
                  </button>
                )}
                <button
                  disabled={pending || running || protectedRow(e)}
                  onClick={() => removal(e, true)}
                >
                  Reset scenario
                </button>
                <button disabled={pending || protectedRow(e)} onClick={() => removal(e)}>
                  Delete scenario
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <h2>Scenario builder</h2>
      <p>
        Choose a starting condition. You can interrupt the provider connection during processing on
        any run. Each new request starts with independent decisions and funding.
      </p>
      {running && <p>New scenarios can be created when processing stops.</p>}
      <div className="study-grid">
        {scenarios.map(([id, label, details]) => (
          <article key={id}>
            <h3>{label}</h3>
            <p>{details}</p>
            <label>
              Scenario name
              <input
                maxLength={80}
                value={names[id] ?? ''}
                placeholder={label}
                onChange={(e) => name({ ...names, [id]: e.target.value })}
              />
            </label>
            <button
              data-exercise={id}
              disabled={!updated || pending || running || !!confirming}
              onClick={() =>
                void perform(async () => {
                  await directory({
                    cursor: entries.length,
                    scenario: id,
                    label: names[id]?.trim() || label,
                    revision,
                  });
                  name({ ...names, [id]: '' });
                }, 'New request ready. Open it in the operator.')
              }
            >
              Add to work queue
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
function IngestionRequest({
  originals,
  count,
  disabled,
}: {
  originals: Handoff['sources'];
  count: number;
  disabled: boolean;
}) {
  const [chosen, select] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <details className="study-origin">
      <summary>New ingestion request</summary>
      <h2>Select original publications</h2>
      <p>
        Independent comparison is optional. Ordinary ingestion can continue without it. This
        fictional comparison requires both complete originals. Creating the request saves the intake
        jobs and their source versions. It starts no processing.
      </p>
      {originals.some((d) => !d.part) && (
        <p>
          An ordering code is missing. Provide the complete source identity before creating an
          intake here.
        </p>
      )}
      {originals.map((d) => (
        <label key={d.source}>
          <input
            type="checkbox"
            disabled={busy || !d.part}
            checked={chosen.includes(d.source)}
            onChange={(e) =>
              select(
                e.target.checked ? [...chosen, d.source] : chosen.filter((x) => x !== d.source),
              )
            }
          />
          {d.manufacturer} · {d.model} {d.part} · {d.pages} pages ·{' '}
          {d.revision ?? 'Edition not stated'}
          <small> Retained version {d.source.slice(0, 12)}</small>
        </label>
      ))}
      {error && <p role="alert">{error}</p>}
      <button
        disabled={disabled || busy || chosen.length !== originals.length}
        onClick={async () => {
          setBusy(true);
          try {
            const result = await directory({
              cursor: count,
              intake: originals.map((d) => d.source),
            });
            location.hash = requestLink(result.index);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        Create intake and request independent review
      </button>
    </details>
  );
}
function PracticePage({
  index,
  source,
  page,
  protect,
  onPrepared,
  fields,
}: {
  index: number;
  source?: string;
  page?: string;
  protect: (s: string) => void;
  onPrepared: (slot: number) => void;
  fields: Map<string, SetupInputs>;
}) {
  const [list, setList] = useState<Entry[]>();
  const [base, show] = useState<Snapshot>();
  const [error, fail] = useState('');
  const [working, setWorking] = useState(false);
  const [now, tick] = useState(Date.now);
  const [reload, refresh] = useState(0);

  useEffect(() => {
    let current = true;
    let timer: number;
    async function read() {
      try {
        const entries: Entry[] = await directory();
        const item = page ? await contact(address(index)) : undefined;
        if (!current) return;
        if (item && item.plan.digest !== entries[index]?.digest)
          throw Error('Study identity changed.');
        setList(entries);
        show(item);
        if (entries.some((x) => x.phase === 'reading')) timer = window.setTimeout(read, 3000);
      } catch (e) {
        if (current) fail((e as Error).message);
      }
    }
    void read();
    // New requests arrive in another window. Read them back on focus.
    const focus = () => {
      if (!working && !page) refresh((x) => x + 1);
    };
    window.addEventListener('focus', focus);
    const t = window.setInterval(() => tick(Date.now()), 15000);
    return () => {
      current = false;
      window.clearInterval(t);
      window.clearTimeout(timer);
      window.removeEventListener('focus', focus);
    };
  }, [index, page, reload, working]);
  const entries = list?.filter((x) => x.request) ?? [];
  const active = entries.find((x) => x.phase === 'reading');
  const key = page + '/' + index;
  async function submit(action: { proposal: object }) {
    if (!list || working) return;
    protect('Saving. Please wait.');
    setWorking(true);
    try {
      {
        if (!base) throw Error();
        const slot = base.administration?.setup
          ? (await directory({ cursor: entries.length, from: index })).index
          : index;
        const url = address(slot);
        const blank = await contact(url);
        if (
          !blank.administration ||
          blank.administration.setup ||
          blank.phase !== 'proposed' ||
          blank.plan.scope.terms.pin !== base.plan.scope.terms.pin
        )
          throw Error('Study changed. Reopen the queue.');
        const next = await contact(url, {
          intent: 'prepare',
          digest: blank.plan.digest,
          work: action.proposal,
          confirmed: false,
          revision: blank.revision,
          control: blank.control,
        });
        if (!next.administration?.setup)
          throw Error('Check the work queue before preparing again.');
        fields.delete(key);
        onPrepared(slot);
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      protect('');
      setWorking(false);
    }
  }
  if (error)
    return (
      <section className="reference-work">
        <h1>Check saved work</h1>
        <p role="alert">{error}</p>
        <button onClick={() => location.reload()}>Reload</button> · <a href={pairLink}>Reconnect</a>
      </section>
    );
  if (!list)
    return (
      <section className="reference-work">
        <p role="status">Opening local requests…</p>
      </section>
    );
  const saved = (
    <>
      <h2>Research requests</h2>
      {!entries.length && <p>No requests are waiting.</p>}
      <div className="study-grid">
        {entries.map((e) => (
          <article key={e.digest}>
            <small>
              {e.request!.requestId} · Study {e.index + 1}
            </small>
            <h3>{title(e)}</h3>
            <p>{e.request!.requester || 'Requester not recorded'}</p>
            <p>
              {description(e)} · {e.sealed}/6 tasks{' '}
              {e.total !== undefined && '· ' + e.saved + '/' + e.total + ' decisions saved'}
            </p>
            <a href={requestLink(e.index)}>Request details</a>
            {e.name && (
              <>
                {' '}
                · <a href={studyLink(e.index)}>Open study {e.index + 1}</a>
              </>
            )}
          </article>
        ))}
      </div>
    </>
  );
  if (!page)
    return (
      <section className="reference-work setup-work">
        <h1>Work queue</h1>
        {list[0]?.originals && (
          <IngestionRequest
            originals={list[0].originals}
            count={entries.length}
            disabled={!!active || working}
          />
        )}
        <p>
          Requests for independent checks of product evidence. Review the originating request before
          preparing a study.
        </p>
        <button onClick={() => refresh((x) => x + 1)}>Refresh queue</button>
        {saved}
      </section>
    );
  const row = list[index],
    r = row?.request;
  if (!base || !row || !r || r.scope !== base.plan.digest)
    return <p role="alert">Request unavailable. Return to the work queue.</p>;
  const prior = base.administration?.setup;
  const documents = base.plan.scope.tasks.filter((t) => t.side === 'A');
  if (
    r.sources.length !== documents.length ||
    documents.some(
      (d, i) =>
        d.identity.model !== r.sources[i]?.model ||
        d.pages !== r.sources[i]?.pages ||
        d.original !== r.sources[i]?.source,
    )
  )
    return (
      <p role="alert">
        The original request does not match these publications. Stop and check the request.
      </p>
    );
  const heading = (
    <>
      <small>
        {r.requestId} · Study {index + 1}
      </small>
      <h1>{title(row)}</h1>
      <p>
        Requested by <strong>{r.requester || 'Requester not recorded'}</strong>
      </p>
      <p>{r.requestedFor}</p>
    </>
  );
  const links = (
    <ul>
      {r.sources.map((item) => (
        <li key={item.plan}>
          <a href={home + '/source/' + index + '/' + item.number}>
            {item.model} · Original publication {item.number}
          </a>{' '}
          · {item.pages} pages
        </li>
      ))}
    </ul>
  );
  const onward = prior ? (
    <a href={studyLink(index)}>Return to study</a>
  ) : (
    <a href={setupLink(index)}>Set up study</a>
  );
  const parent = entries.find((x) => x.digest === r.previous);
  if (page === 'request')
    return (
      <section className="reference-work setup-work">
        {heading}
        <h2>Where the request started</h2>
        {row.intake && (
          <>
            <h3>Originating ingestion request</h3>
            {r.sources.map((doc, i) => (
              <details key={doc.source}>
                <summary>
                  {doc.manufacturer} · {doc.model} {doc.part} ·{' '}
                  {doc.revision ?? 'Edition not stated'}
                </summary>
                <p>Ingestion job {row.intake!.jobs[i]}</p>
                <p>
                  Retained version <code>{doc.source}</code>
                </p>
              </details>
            ))}
            {row.comparison ? (
              <section>
                <h3>Accepted reference available for independent scoring</h3>
                <p>
                  {row.comparison.assertions} distinct specifications · {row.comparison.held}{' '}
                  unresolved. The comparison must use these exact versions after discovery is
                  sealed.
                </p>
                <code>{row.comparison.reference}</code>
                <p>
                  <a href={studyLink(index)}>Inspect accepted research results</a>
                </p>
              </section>
            ) : (
              <p>
                No accepted reference for this request yet. Saved research cannot authorize a
                product.
              </p>
            )}
          </>
        )}
        <p>{r.origin} → Selected original publications → Independent evidence review</p>
        <p>
          The requester selected the complete publications for an independent comparison. The study
          compares the original evidence. It does not publish product data or approve equipment.
        </p>
        {links}
        <details>
          <summary>Discovery proposal identifier</summary>
          <code>{r.schedule}</code>
        </details>
        {parent && (
          <p>
            Based on <a href={studyLink(parent.index)}>study {parent.index + 1}</a>. Its decisions
            remain separate.
          </p>
        )}
        <p>{onward}</p>
      </section>
    );
  if (page === 'source') {
    const item = r.sources.find((x) => x.number === source);
    return (
      <section className="reference-work setup-work">
        {item && (
          <>
            <small>
              {r.requestId} · Discovery proposal entry {item.number}
            </small>
            <h1>{item.model}</h1>
            <p>
              {documents[Number(source) - 1]?.identity.manufacturer} · Original PDF · {item.pages}{' '}
              pages
            </p>
            <p>
              Selected for this request by {r.requester || 'an unrecorded requester'}. The original
              publication is the input to both readings.
            </p>
            <p>
              <a
                href={address(index) + '/original-' + item.number + '.pdf'}
                target="_blank"
                rel="noopener"
              >
                Open original PDF in another tab
              </a>
            </p>
            <h3>Original PDF · SHA-256</h3>
            <code>{item.source}</code>
            <h3>Discovery plan · SHA-256</h3>
            <code>{item.plan}</code>
            <p>
              <a href={requestLink(index)}>Back to request</a> · {onward}
            </p>
          </>
        )}
      </section>
    );
  }
  if (page === 'scope' && prior)
    return (
      <section className="reference-work setup-work">
        {heading}
        <p>
          Original proposal {dollars(prior.authorization)} · {minuteLabel(prior.until)}
        </p>
        {base.authorization !== undefined && base.until !== undefined && (
          <p>
            Authorized {dollars(base.authorization)} · {minuteLabel(base.until)}
          </p>
        )}
        {links}
        <p>
          Saved decisions and spending stay with this study. A revised proposal needs a separate
          decision.
        </p>
        <button
          type="button"
          onClick={() => {
            location.hash = studyLink(index);
          }}
        >
          Return to study
        </button>{' '}
        <a href={home + '/edit/' + index}>
          {base.phase === 'proposed' ? 'Revise as a new proposal' : 'Use this setup in a new study'}
        </a>
      </section>
    );
  if (active)
    return (
      <section className="reference-work">
        <p>
          One study is processing. <a href={studyLink(active.index)}>View progress</a>
        </p>
      </section>
    );
  return (
    <StudySetup
      study={base}
      pending={working}
      now={now}
      error=""
      previous={prior}
      fields={fields.get(key)}
      remember={(data) => fields.set(key, data)}
      origin={
        <>
          <p>
            <a href={requestLink(index)}>{r.requestId}</a> · Requested by {r.requester || 'Unknown'}
          </p>
          {links}
        </>
      }
      act={async (_, work) => submit({ proposal: work as object })}
    />
  );
}
function StudyScreen({
  url = endpoint,
  protect,
  index,
  onPhase,
}: {
  onPhase?: (phase?: Snapshot['phase']) => void;
  url?: string;
  protect?: (reason: string) => void;
  index?: number;
}) {
  const [s, set] = useState<Snapshot>();
  useEffect(() => {
    onPhase?.(s?.phase);
  }, [s?.phase, onPhase]);
  const [notice, connectionStatus] = useState('');
  const [error, message] = useState('');
  const [pending, busy] = useState(false);
  const [stop, askStop] = useState<{ intent: 'pause' | 'cancel'; control: string }>();
  const [amount, changeAmount] = useState<string>();
  const [until, changeUntil] = useState<string>();
  const [successor, consent] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [risk, acceptRisk] = useState(false);
  const [counts, allowCounts] = useState(false);
  const [declineReason, explainDecline] = useState<string>();
  const [badDate, invalidDate] = useState(false);
  const limits =
    s &&
    runLimits(
      s.plan.scope.cap,
      s.authorization ?? s.administration?.setup?.authorization ?? s.plan.scope.cap,
      s.until ?? s.administration?.setup?.until ?? Date.parse(s.plan.scope.terms.expires),
      amount,
      until,
    );
  function resetAcknowledgments() {
    confirm(false);
    consent(false);
    acceptRisk(false);
    allowCounts(false);
  }
  function restoreLimits() {
    resetAcknowledgments();
    invalidDate(false);
    changeAmount(undefined);
    changeUntil(undefined);
  }
  const [ready, showReady] = useState(false);
  const [dirty, markDirty] = useState(false);
  useEffect(() => {
    protect?.(
      pending
        ? 'Saving. Please wait.'
        : s?.phase === 'reading' && s.steps.filter((x) => x.seal).length < s.plan.scope.tasks.length
          ? 'Processing is active. Pause or cancel to go back. Pause keeps saved work and allows resume within the limits. Cancel permanently ends this run. Requests already sent can still finish and incur charges.'
          : dirty
            ? discardMessage
            : '',
    );
  }, [pending, dirty, protect, s]);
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
      void contact(url)
        .then((snapshot) => {
          if (!active) return;
          set(snapshot);
          // Presentation refresh only. The backend runs and persists independently.
          if (snapshot.phase === 'reading' || snapshot.administration?.linkDown)
            timer = window.setTimeout(refresh, 1000);
        })
        .catch((e) => {
          if (active) message(e.message);
        });
    }
    if (!pending && (!s || s.phase === 'reading' || s.administration?.linkDown)) refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [s?.phase, s?.administration?.linkDown, pending, url]);
  async function act(intent: string, work?: unknown, decision?: 'accept-displayed-terms') {
    if (!s || !limits || pending) return;
    // Only the explicit button under the complete displayed statement
    // submits this bundle. No default selection or inferred grant on open.
    const joint = s.plan.scope.terms.mode === 'intercepted' && !!s.studyReasonLimit;
    const accepted = joint && decision === 'accept-displayed-terms' && intent === 'authorize';
    if (joint && intent === 'authorize' && (!accepted || declineReason !== undefined)) return;
    if (intent === 'decline' && (!joint || !declineReason?.trim())) return;
    if (
      (intent === 'authorize' || intent === 'successor') &&
      (badDate ||
        !limits.requested ||
        !limits.end ||
        limits.end <= Date.now() ||
        limits.end > Date.parse(s.plan.scope.terms.expires))
    ) {
      tick(Date.now());
      return;
    }
    busy(true);
    message('');
    connectionStatus('');
    try {
      const value = await contact(url, {
        intent,
        setup: s.administration?.digest,
        digest: s.plan.digest,
        revision: s.revision,
        control: stop?.intent === intent ? stop.control : s.control,
        ...(intent === 'authorize' || intent === 'successor'
          ? {
              authorization: limits.requested,
              until: limits.end,
            }
          : {}),
        ...(intent === 'authorize' && s.plan.scope.terms.countedRisk
          ? { acceptCountRisk: accepted || risk, authorizeCounts: accepted || counts }
          : {}),
        ...(intent === 'decline' ? { reason: declineReason?.trim() } : {}),
        confirmed:
          intent === 'decline'
            ? false
            : stop?.intent === intent || accepted
              ? true
              : intent === 'successor'
                ? successor
                : confirmed,
        work,
        reference: s.summary?.reference,
      });
      set(value);
      if (intent === 'prepare' || intent === 'review') window.scrollTo(0, 0);
      explainDecline(undefined);
      restoreLimits();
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
  if (!s || !limits)
    return (
      <section>
        <h1>Independent reference studies</h1>
        <p role="status">{error || 'Opening study…'}</p>
        {error && <a href={pairLink}>Reconnect to the local study</a>}
      </section>
    );
  const { scope, digest } = s.plan;
  if (s.phase === 'proposed' && s.administration && !s.administration.setup)
    return index !== undefined ? (
      <section className="reference-work">
        <a href={requestLink(index)}>Return to the request to set up a study</a>
      </section>
    ) : (
      <StudySetup study={s} pending={pending} act={act} now={clock} error={error} />
    );
  if (s.phase === 'declined' && s.declined)
    return (
      <section className="reference-work">
        <h1>Proposal rejected</h1>
        <p>
          Fictional practice · This decision is saved. No work was authorized. This proposal cannot
          start.
        </p>
        <h2>Reason for review</h2>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{s.declined.reason}</p>
        <p>
          Recorded {minuteLabel(s.declined.time)} for proposal <code>{digest}</code>.
        </p>
      </section>
    );
  const { requested, end, amountText, timeText } = limits;
  const editable = s.phase === 'proposed' || (s.phase === 'paused' && s.reason !== 'cancelled');
  const unchanged = requested === s.authorization && end === s.until;
  const ceiling = Date.parse(scope.terms.expires);
  const lower =
    s.phase === 'paused' &&
    typeof requested === 'number' &&
    typeof end === 'number' &&
    (requested < (s.authorization ?? 0) || end < (s.until ?? 0));
  const invalid = badDate || !requested || !end || end <= clock || end > ceiling;
  const runSummary = (
    <>
      <strong>{requested ? dollars(requested) : 'Invalid run limit'}</strong>
      {' · Stop before '}
      <strong>{end && !badDate ? minuteLabel(end) : 'Choose a valid local time'}</strong>
    </>
  );
  const step = s.steps.at(-1);
  const position = s.liability ?? s.budget;
  const used = position?.committed ?? s.historical;
  const saved = Object.keys(s.draft?.actions ?? {}).length;
  if (s.phase === 'review' && s.queue)
    return (
      <section className="reference-work review-work">
        <h1>
          {scope.terms.mode !== 'included' ? 'Fictional practice · ' : ''}Check manufacturer
          specifications
        </h1>
        <StudyProgress study={s} />
        <div className="review-state">
          <div role="status">
            <strong>
              {saved} / {s.queue.pending} decisions saved.{' '}
            </strong>
            {!s.queue.pending && (
              <p>
                No reviewable findings. Compare the originals with the recorded coverage. Restore
                missing evidence or prepare a replacement. No judgment or product approval has been
                recorded.
              </p>
            )}
            {dirty && 'Unsaved changes. '} {error}
            {(!ready || error) && (
              <>
                {' '}
                Check that the original and decisions loaded. If interrupted, keep this view for
                comparison and{' '}
                <a href={location.href} target="_blank" rel="noreferrer">
                  reopen the saved study
                </a>{' '}
                or <a href={pairLink}>reconnect</a>. Do not repeat a decision already saved.
              </>
            )}
          </div>
          <details>
            <summary>How saved decisions are used</summary>
            <p>
              Each saved decision is an editable draft. Finishing locks all choices for research
              scoring. Acceptance is separate. Neither step approves a product or installation.
            </p>
          </details>
        </div>
        <iframe
          title="Consolidated research review"
          ref={frame}
          src={url + '/review.html'}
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
      {s.administration?.setup && (
        <p>
          <strong>{s.administration.setup.name}</strong> · Fictional practice
          {index !== undefined && s.phase === 'proposed' && (
            <>
              <br />
              <a href={home + '/edit/' + index}>Revise setup</a> · Changes are saved as a separate
              proposal. This proposal stays available.
            </>
          )}
        </p>
      )}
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
          {error} <a href={pairLink}>Reconnect</a> or{' '}
          <button onClick={() => location.reload()}>Reload saved state</button>
        </p>
      )}
      {s.phase !== 'proposed' && (
        <StudyProgress study={s} disconnected={!!error && s.phase === 'reading'} />
      )}
      {notice && <p role="status">{notice}</p>}
      <StudyRecovery
        study={s}
        act={act}
        pending={pending}
        recheck={
          index === undefined
            ? undefined
            : async () => {
                busy(true);
                try {
                  const state = await contact(url);
                  set(state);
                  message('');
                  connectionStatus(
                    state.administration?.connectionRestored
                      ? 'Connection available. No work has started.'
                      : 'Connection remains unavailable. No request was sent.',
                  );
                } catch (e) {
                  message((e as Error).message);
                } finally {
                  busy(false);
                }
              }
        }
      />
      {s.summary && <StudyResults study={s} endpoint={url} />}
      {s.pendingStop ? (
        <p role="status">
          {s.pendingStop === 'cancel' ? 'Cancellation' : 'Pause'} pending for this study. Waiting
          for the current operation to settle. No next dispatch.
        </p>
      ) : (
        s.control &&
        ((s.phase === 'reading' && s.steps.filter((x) => x.seal).length < scope.tasks.length) ||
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
                  {stop.intent === 'pause' ? 'Pause this study?' : 'Permanently cancel this study?'}
                </legend>
                <p>
                  Work continues until confirmed. An operation already dispatched may finish and use
                  credits. Receipts and charges remain. After the stop takes effect no next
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
      <details open={s.phase === 'proposed'}>
        <summary>Study scope and processing terms</summary>
        <section aria-label="Study controls explained">
          <h2>{s.phase === 'proposed' ? 'Before you authorize' : 'This study'}</h2>
          {editable && (
            <p aria-label="Proposed run limits" data-run-preview="top">
              Proposed for this run · {runSummary}
              {invalid || lower ? ' · Check the limits below.' : ' · Not yet submitted.'}
            </p>
          )}
          <p>
            Closing the monitor leaves authorized work running. Pair again after eight hours or a
            lost session. Pairing never changes permission.
          </p>
          <p>
            One approval starts four independent full-document reads and then two challenges. A
            count shares the document before generation. Generation may use credits even if its
            reply is incomplete. Only the next affordable operation starts.
          </p>
          <p>
            You do not need to monitor the study. After four independent readings, each second
            reader compares its findings with the other reading of the same document. Questions are
            saved for review together after processing. Incomplete or unsafe inputs, funding limits
            and expired permission stop new requests. Review has no deadline.
          </p>
          <p>
            There is no automatic future start. Leaving without a decision keeps the proposal open.
            Once running, pause before changing the allowance or expiry. Changes to documents or
            models require a new plan.
          </p>
          {scope.terms.installation && <a href={pairLink}>Reconnect with a new code</a>}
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
      </details>
      <div className="accounting-grid">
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
          Recorded run authorization{' '}
          {s.authorization === undefined ? 'pending' : dollars(s.authorization)}.{' '}
          {s.phase === 'reading'
            ? 'Checking permission before each disclosure.'
            : 'No new operation is running.'}{' '}
          Maximum cumulative exposure {dollars(scope.limits.lifetime)}.{' '}
          {step && !step.seal && s.phase === 'reading' ? (
            <>
              Current reservation {step.selected === undefined ? 'pending' : dollars(step.selected)}{' '}
              · strict quote {dollars(step.reserved)}.
            </>
          ) : ['proposed', 'reading', 'paused'].includes(s.phase) && s.reason !== 'cancelled' ? (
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
        <p>
          The estimate assumes all tasks. It can exceed the ceiling. Each new dispatch must fit the
          remaining limits. Usage at plan rates is not a provider invoice.
        </p>
        {s.until && (
          <p>Recorded permission expiry {deadline(s.until, clock)}. Funding can expire earlier.</p>
        )}
        <p>
          Lifetime ceiling {dollars(scope.limits.lifetime)} · advisory at {scope.advisoryPercent}%
          of this run’s approved amount.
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
        {s.reason === 'cancelled' && <p role="status">{s.issue} No resume is available.</p>}
        {editable && (
          <fieldset disabled={pending || declineReason !== undefined}>
            <legend>
              {s.phase === 'proposed' ? 'Proposed run limits' : 'Review saved run limits'}
            </legend>
            <p>
              These limits apply to this run. The study ceiling, available funding and recorded
              decisions stay separate.
            </p>
            <label>
              Run limit in USD (minimum $0.000001, up to six decimals){' '}
              <input
                type="text"
                inputMode="decimal"
                value={amountText}
                onChange={(e) => {
                  changeAmount(e.target.value);
                  resetAcknowledgments();
                }}
              />
            </label>
            <label>
              Stop before local time in {zone()}{' '}
              <input
                type="datetime-local"
                onInput={(e) => {
                  invalidDate(e.currentTarget.validity.badInput);
                  resetAcknowledgments();
                }}
                step="60"
                max={localMinute(ceiling)}
                value={timeText}
                onChange={(e) => {
                  invalidDate(e.target.validity.badInput);
                  changeUntil(e.target.value);
                  resetAcknowledgments();
                }}
              />
            </label>
            <button type="button" onClick={restoreLimits}>
              {s.phase === 'proposed' ? 'Restore proposed limits' : 'Restore saved limits'}
            </button>
            <p role="status" data-run-preview="fields">
              {runSummary}
              {' · '}
              {lower
                ? 'You may increase a limit within this scope. Keep the saved amount and expiry or cancel remaining work.'
                : invalid
                  ? 'Enter a valid USD limit and an unambiguous future time within this plan. Avoid repeated or skipped clock times.'
                  : until === undefined
                    ? 'The prefilled time keeps the exact deadline. An edit stops at the start of the selected minute.'
                    : 'Edited time stops at the start of the selected minute.'}
            </p>
            {end && !badDate && (
              <details>
                <summary>Exact stop time</summary>
                {deadline(end, clock)}
              </details>
            )}
          </fieldset>
        )}
        {s.phase === 'paused' && s.reason !== 'cancelled' && (
          <fieldset disabled={s.administration?.linkDown}>
            <p>
              {s.reason === 'connection_lost' && !s.administration?.linkDown
                ? 'Connection restored.'
                : s.issue}{' '}
              {s.reason === 'expired_permission' &&
                'Use a later time within the plan to approve changed limits. Expiry of the plan itself requires a new scope.'}{' '}
              Resume checks funding and permission before new work. Keep the prefilled values to
              resume under the saved limits. A change can increase them only within this plan.
            </p>
            <button
              disabled={invalid || pending || s.reason === 'expired_permission' || !unchanged}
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
              disabled={pending || !successor || lower || invalid || unchanged}
              onClick={() => void act('successor')}
            >
              Approve changed limits and resume
            </button>
          </fieldset>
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
          ceiling {dollars(scope.limits.lifetime)}. Plan expires {minuteLabel(ceiling)}. Funding
          periods are checked independently.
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
      {s.phase === 'proposed' && (
        <fieldset
          disabled={
            pending ||
            (s.administration?.setup?.scenario === 'recovery' &&
              !s.administration.connectionRestored)
          }
        >
          <legend>Decision for this run</legend>
          <p data-run-preview="decision">{runSummary}</p>
          {scope.terms.mode === 'intercepted' && s.studyReasonLimit ? (
            declineReason !== undefined ? (
              <>
                <label>
                  Why are you rejecting this proposal?
                  <textarea
                    rows={4}
                    maxLength={s.studyReasonLimit}
                    value={declineReason}
                    onChange={(e) => explainDecline(e.target.value)}
                    aria-describedby="rejection-note"
                  />
                </label>
                <p id="rejection-note">
                  Required for private review. Leave out personal details and access codes.
                  Recording the rejection closes this proposal without starting work.
                </p>
                <button
                  type="button"
                  disabled={!declineReason.trim()}
                  onClick={() => void act('decline')}
                >
                  Record rejection
                </button>{' '}
                <button type="button" onClick={() => explainDecline(undefined)}>
                  Back without saving
                </button>
              </>
            ) : (
              <>
                <p id="study-decision">
                  <strong>
                    By selecting Authorize bounded study, I agree to all of the following and start
                    this fictional study now.
                  </strong>
                </p>
                <ul id="study-terms">
                  <li>
                    I authorize this exact study under the limits shown and confirm handling rights,
                    isolated processing, retention, rates and included-only funding.
                  </li>
                  {scope.terms.countedRisk && (
                    <>
                      <li>
                        I authorize separate count disclosures, including when the strict fallback
                        cannot fit.
                      </li>
                      <li>
                        I accept the {scope.terms.countedRisk.paddingPercent}% padded count policy
                        and the risk that actual usage may exceed the reservation.
                      </li>
                    </>
                  )}
                </ul>
                <p>
                  Rejecting opens a reason prompt for private review. Nothing is recorded until you
                  submit the reason.
                </p>
                <button
                  type="button"
                  aria-describedby="study-decision study-terms"
                  disabled={invalid}
                  onClick={() => void act('authorize', undefined, 'accept-displayed-terms')}
                >
                  Authorize bounded study
                </button>{' '}
                <button type="button" onClick={() => explainDecline('')}>
                  Reject proposal
                </button>
              </>
            )
          ) : (
            <>
              <p>
                {scope.terms.countedRisk
                  ? 'All three acknowledgments below are required for this proposal. They form one decision.'
                  : 'This acknowledgment is required for this proposal.'}{' '}
                Editing the limits clears the acknowledgments.
              </p>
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
                  invalid ||
                  !confirmed ||
                  pending ||
                  (!!scope.terms.countedRisk && !(risk && counts))
                }
                onClick={() => void act('authorize')}
              >
                Authorize bounded study
              </button>
            </>
          )}
        </fieldset>
      )}
      {s.summary && (
        <>
          <h2 id="inventory-decision">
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
          {index !== undefined && (
            <p>
              <a href={requestLink(index)}>Return to originating ingestion request</a>
            </p>
          )}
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
