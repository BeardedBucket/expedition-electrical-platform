import { assertActiveStorage } from '@expedition/ingestion';
import { workloadControl, type PauseReason } from './workload-control.js';
import type { Funds, FundingCheck, BudgetPosition } from './incremental-budget.js';
import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { link, open, readFile, realpath, lstat, unlink } from 'node:fs/promises';
import {
  sha,
  binding,
  makeReservation,
  priceCount,
  settledCharge,
  type Statement,
} from './accounting.js';
import { fileResearchLedger, type Ticket } from './accounting-journal.js';
import { pricedResponse } from './openai-interpretation.js';
import type { ReadLedger } from './publication-dispatch.js';
import { countedExposure, referencePolicy, usageClasses } from './reference-policy.js';
import {
  countProjection,
  countReceipt,
  verifyCount,
  type CountReceipt,
} from './reference-count.js';
import { openWindowsExecution } from './reference-execution.js';
import { researchModel } from './reference-plan.js';
import { uniqueResponse } from './interpretation-provider.js';
const historicalBinding = (statement: Statement) => sha(JSON.stringify(statement));
import {
  referenceSchedule,
  referenceWire,
  readStudyOutput,
  type Brief,
  type Terms,
  type Materials,
  type Prior,
} from './reference-plan.js';

const hash = (x: unknown) => sha(JSON.stringify(x));
const bytes = (data: Buffer) => createHash('sha256').update(data).digest('hex');
class StudyFailure extends Error {}
class FundingExpired extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new StudyFailure(message);
}

type Provider = (body: string, ticket: Ticket, expires: number, plan: string) => Promise<string>;
type Receipt = {
  setup?: string;
  owner: string;
  digest: string;
  confirmed: true;
  time: number;
  credits: number;
  authorization: number;
  until: number;
  version: 'incremental.v1';
  riskConsent?: string;
  initial: Statement;
};
type Declined = {
  setup?: string;
  version: 'declined.v1';
  owner: string;
  digest: string;
  time: number;
  confirmed: false;
  reason: string;
};
// Keep a short review note in the private installation only. The UI and
// service share this practical text limit. Never truncate a submitted reason.
const studyReasonLimit = 1000;
function validReason(value: unknown): value is string {
  return typeof value === 'string' && value.length <= studyReasonLimit && !!value.trim();
}
type Queue = {
  queue: string;
  view: string;
  pages: Record<string, string>;
  pending: number;
  count: number;
};
type Summary = {
  findings: Array<{
    key: string;
    publication: string;
    model: string;
    manufacturer: string;
    source: string;
    status: string;
    action: string;
    reason: string;
    issue?: string;
    disputes?: { key: string; issue: string }[];
    quality?: { cause: string }[];
    original: Finding | null;
    value: Finding | null;
    readings: Record<string, Finding>;
    page: number | null;
    assertion: string | null;
    remaining: number;
  }>;
  reference: string;
  groups: Record<string, number>;
  held: number;
  rejected: number;
  dispositions: Record<string, { action: string; status: string; remaining: number }>;
  assertions: number;
};
type Finding = {
  subject: string;
  concept: string;
  literal: string;
  unit: string;
  meaning: string;
  scope: string;
  conditions: string[];
  restrictions: string[];
  uncertainty: string;
  evidence: { page: number; locator: string; passage: string; box: number[] }[];
};
type Exercise = 'standard' | 'recovery' | 'count-refused' | 'uncertain';
type Setup = {
  name: string;
  scenario: Exercise;
  authorization: number;
  until: number;
  originals: string[];
  plan: string;
  owner: string;
};
// The publication pair and pricing policy come only from the installed
// schedule. A prepared proposal is inert, even after a process restart.
export function validateStudySetup(
  work: unknown,
  originals: string[],
  cap: number,
  expires: number,
  now: number,
) {
  const o = work as Setup;
  check(
    o &&
      typeof o.name === 'string' &&
      o.name === o.name.trim() &&
      o.name.length > 0 &&
      o.name.length <= 100 &&
      !/\p{Cc}/u.test(o.name) &&
      ['standard', 'recovery', 'count-refused', 'uncertain'].includes(o.scenario) &&
      Number.isSafeInteger(o.authorization) &&
      o.authorization > 0 &&
      o.authorization <= cap &&
      Number.isSafeInteger(o.until) &&
      o.until > now &&
      o.until <= expires &&
      Array.isArray(o.originals) &&
      hash(o.originals) === hash(originals) &&
      originals.length === 2,
    'Invalid study setup',
  );
  return {
    name: o.name,
    scenario: o.scenario,
    authorization: o.authorization,
    until: o.until,
    originals,
  };
}
type Draft = { queue: string; actions: Record<string, unknown>; effort: unknown };
// A retry cannot silently add a second decision or remove unrelated work.
export function referenceDraftChange(draft: Draft | undefined, next: Draft, saved: number) {
  check(!draft || draft.queue === next.queue, 'Wrong evidence');
  const prior = draft?.actions ?? {};
  const changed = Object.keys(next.actions).filter(
    (k) => !Object.hasOwn(prior, k) || hash(prior[k]) !== hash(next.actions[k]),
  );
  check(
    changed.length === 1 && Object.keys(prior).every((k) => Object.hasOwn(next.actions, k)),
    'Save one change without losing other decisions',
  );
  const key = changed[0]!;
  return { key, revision: saved + 1, action: next.actions[key] };
}
type Connection = {
  simulateCount?: (body: string) => Promise<string>;
  principal?: string;
  ledger: ReadLedger;
  send: Provider;
  funding: (checkpoint: string) => Promise<Funds>;
};
export type StudyOptions = { repository: string; root: string; terms: Terms };
type Step = {
  slot: string;
  state: string;
  reserved: number;
  selected?: number;
  paddedInput?: number;
  meteredInput?: number;
  meteredOutput?: number;
  count?: { input: number; allWrites: number };
  usage?: number;
  response?: string;
  seal?: string;
  context?: string;
};
type State = {
  stoppedAt?: string;
  declined?: Declined;
  reason?: PauseReason | 'uncertain_dispatch' | 'integrity_failure' | 'complete' | 'reconciliation';
  budget?: BudgetPosition;
  liability?: Pick<BudgetPosition, 'recognized' | 'runHeld' | 'charged' | 'held' | 'committed'> & {
    open: { slot: string; state: string }[];
  };
  advisory?: boolean;
  control?: string;
  pendingStop?: 'pause' | 'cancel';
  authorization?: number;
  until?: number;
  phase:
    'paused' | 'proposed' | 'declined' | 'reading' | 'blocked' | 'review' | 'resolved' | 'accepted';
  steps: Step[];
  issue?: string;
  queue?: Queue;
  summary?: Summary;
};
// A financial stop belongs to the attempted next task. Replay walks past
// earlier sealed tasks whose quotes cannot describe that shortfall. A manual
// stop can instead precede settlement of an in-flight task, so retain its
// later usage. Neither snapshot is permission for another dispatch.
export function restoredPause(saved: State, replay: State): State {
  const manual =
    saved.reason === 'connection_lost' ||
    saved.reason === 'owner_pause' ||
    saved.reason === 'cancelled';
  return {
    ...saved,
    steps: replay.steps,
    budget: manual ? (replay.budget ?? saved.budget) : saved.budget,
  };
}
// The operator stops polling at the first blocked snapshot. Finish the
// asynchronous liability read before publishing *any* terminal fields.
// A restart can have ledger evidence without a fresh funding observation.
export async function blockedStudy(
  current: State,
  failure: unknown,
  statement: () => Promise<Statement>,
  slots: ReadonlyMap<string, string>,
): Promise<State> {
  const account = await statement().catch(() => null);
  const journalState = (slot: string) => {
    const row = account?.transactions.find((t) => t.id === slots.get(slot));
    return !row
      ? 'blocked'
      : row.state === 'in_flight'
        ? 'uncertain dispatch'
        : row.state === 'reserved'
          ? 'reserved hold'
          : row.state;
  };
  const next: State = {
    ...current,
    stoppedAt: current.steps.find((s) => !s.seal)?.state,
    pendingStop: undefined,
    steps: current.steps.map((step) => {
      // A transport label describes work in progress. Once blocked, reflect
      // the durable operation for this exact task, even on an early reopen.
      if (step.seal) return step;
      return { ...step, state: journalState(step.slot) };
    }),
    phase: 'blocked',
    reason:
      failure instanceof StudyFailure && /uncertain|unconfirmed provider/i.test(failure.message)
        ? 'uncertain_dispatch'
        : 'integrity_failure',
    issue:
      failure instanceof StudyFailure
        ? failure.message
        : 'Unusable response, settlement or study record. Check the local sealed receipts.',
  };
  if (!account?.held_micro_usd) return next;
  // Pending operations in the common pool prevent another dispatch. Report
  // only this schedule's charges as run usage, including disputed overruns.
  const ids = new Set(slots.values());
  const rows = account.transactions.filter((t) => ids.has(t.id));
  const liability = {
    // A permission or custody failure can stop the replay before a task gets
    // a step. Its existing liability still belongs in the journal summary.
    open: [...slots]
      .filter(([, id]) => rows.some((t) => t.id === id && t.hold > 0))
      .map(([slot]) => ({ slot, state: journalState(slot) })),
    recognized: rows.reduce((n, t) => n + (t.recognized ?? 0), 0),
    runHeld: rows.reduce((n, t) => n + t.hold, 0),
    charged: rows.reduce((n, t) => n + t.net, 0),
    held: account.held_micro_usd,
    committed: account.committed_micro_usd,
  };
  if (liability.runHeld) {
    next.reason = rows.some((t) => t.state === 'uncertain' || t.state === 'in_flight')
      ? 'uncertain_dispatch'
      : 'reconciliation';
    if (!(failure instanceof StudyFailure) && next.reason === 'uncertain_dispatch')
      next.issue = 'Dispatch uncertain. Reconcile before any further use.';
  }
  next.liability = liability;
  if (current.budget)
    next.budget = {
      ...current.budget,
      ...liability,
      remainingAuthorization: Math.max(0, current.budget.authorization - liability.charged),
    };
  return next;
}
const pathSafe = async (p: string) => {
  check(
    (await realpath(p)) === p && !(await lstat(p)).isSymbolicLink(),
    'Redirected research path',
  );
  return p;
};

// Each durable state change publishes a closed, synced file without replacement.
// A matching entry may be replayed, but never changed under the old consent.
async function existing<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(await pathSafe(path), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
}
async function preserve<T>(path: string, value: T) {
  const tmp = path + '.' + randomUUID() + '.partial';
  const file = await open(tmp, 'wx', 0o600);
  try {
    await file.writeFile(JSON.stringify(value));
    await file.sync();
  } finally {
    await file.close();
  }
  try {
    await link(tmp, path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  } finally {
    await unlink(tmp);
  }
  const reopened = await existing<T>(path);
  check(reopened !== undefined && hash(reopened) === hash(value), 'Changed research receipt');
  return reopened;
}

// Reuse the exact Python research implementation. No interpreter, source, path
// or execution options come from a browser or from provider output.
function bridge<T>(config: StudyOptions, step: string, payload: unknown = {}): Promise<T> {
  return new Promise((done, fail) => {
    const child = spawn(
      process.platform === 'win32' ? 'python' : 'python3',
      ['-B', '-X', 'utf8', 'scripts/reference_service.py', config.root, config.terms.pin, step],
      { cwd: config.repository, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const chunks: Buffer[] = [];
    child.stdout.on('data', (x: Buffer) => chunks.push(x));
    child.stdin.on('error', () => fail(new StudyFailure('Research input failed')));
    child.on('error', () => fail(new StudyFailure('Research dependencies unavailable')));
    child.on('close', (code) => {
      if (code !== 0)
        return fail(
          new StudyFailure(
            step === 'screen'
              ? 'Incomplete or ambiguous coverage. No challenge released.'
              : 'Research readback refused at ' + step,
          ),
        );
      try {
        done(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        fail(new StudyFailure('Invalid research readback'));
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}
async function material(config: StudyOptions) {
  check(
    resolve(config.root, '..') === resolve(config.repository, '../review-archive/runs'),
    'Use a private run',
  );
  await pathSafe(config.root);
  return bridge<Materials>(config, 'open');
}
export async function planReferenceStudy(config: StudyOptions) {
  return referenceSchedule(await material(config), config.terms);
}

// Only an explicitly configured backend may supply the installation-wide
// ledger. Simulation has a disjoint grant namespace and an isolated journal.
export async function createStudy(options: StudyOptions, connection: Connection) {
  check(options.terms.mode === 'simulation', 'Reference processing is not activated');
  return coordinate(options, connection);
}

// Only the fixed Windows installation can supply these ports. In particular a
// generic Connection, including its caller-provided funding, is simulation-only.
type Admission = { operation: string; slot: string; grant: string; until: number; plan: string };
type NativeStudy = {
  decisionPath: string;
  admission: (owner: string) => Promise<void>;
  count: (payload: string, admission: Admission & { claim: string }) => Promise<string>;
  generate: (payload: string, admission: Admission & { ticket: Ticket }) => Promise<string>;
  attest: (
    operation: string,
    stage: 'count' | 'generate',
    payload: string,
    raw: string,
  ) => Promise<void>;
};
async function coordinate(
  options: StudyOptions,
  connection: Pick<Connection, 'principal' | 'ledger' | 'funding'> & Partial<Connection>,
  native?: NativeStudy,
  administration?: import('./reference-execution.js').Interception['administration'],
) {
  assertActiveStorage(options.root);
  assertActiveStorage(options.repository);
  const config = structuredClone(options);
  const source = await material(config),
    terms = config.terms;
  const plan = referenceSchedule(source, terms);
  const { ledger, send, funding } = connection;

  const { limits, cap } = plan.scope;
  const riskPolicy = plan.scope.terms.countedRisk;
  const riskConsent = riskPolicy
    ? hash([plan.digest, riskPolicy, 'count-disclosure', 'accept-meter-risk'])
    : undefined;
  check(
    !!terms.counting === (native ? terms.counting === 'provider' : !!connection.simulateCount),
    'Missing or unexpected counting installation',
  );
  check(
    native ? terms.mode !== 'simulation' : terms.mode === 'simulation',
    'Installation mismatch',
  );
  const file = (name: string) => join(config.root, 'study-' + name + '.json');
  const auth = file('grant');
  let state: State = { phase: 'proposed', steps: [] };
  let busy = false;
  let draft: Draft | undefined;
  let saved = 0;
  // Each append edits one judgment. Keep previous revisions inspectable
  // without treating a correction as a second specification.
  const history: { key: string; revision: number; action: unknown }[] = [];
  async function validateDraft(review: Draft) {
    const result = await bridge<{ queue: string; saved: number }>(config, 'draft', { review });
    check(
      result.queue === review.queue && result.saved === Object.keys(review.actions).length,
      'Saved evidence changed',
    );
  }
  const expires = Date.parse(terms.expires);
  const originals = plan.scope.tasks.filter((t) => t.side === 'A').map((t) => t.original);
  const setupFile = file('setup');
  let setup = await existing<Setup>(setupFile);
  let setupDigest = setup ? hash(setup) : undefined;
  check(!administration || (native && terms.mode === 'intercepted'), 'Practice only');
  if (setup) {
    check(
      administration && setup.owner === connection.principal && setup.plan === plan.digest,
      'Wrong study setup',
    );
    validateStudySetup(setup, originals, cap, expires, 0);
    administration.select(setup.scenario);
  }
  let connectionRestored = false;
  // An intercepted disconnect stops at the ordinary dispatch boundary. Restoring
  // the simulated link is scoped to exactly one pause and grants no permission.
  let restoredLink: string | undefined;
  const linkFile = (revision: string) => file('link-restored-' + revision);
  let fundsRestored = false;
  let refreshedFunds: Funds | undefined;
  if (setup?.scenario === 'recovery') {
    connectionRestored = (await existing<string>(file('connection-restored'))) === setupDigest;
    fundsRestored = (await existing<string>(file('funding-restored'))) === setupDigest;
  }
  async function verifySetup(id: unknown) {
    check(
      id === setupDigest &&
        (!administration || (setup && hash(await existing(setupFile)) === setupDigest)),
      'Study setup changed',
    );
  }
  async function statement() {
    const s = await ledger.accounting();
    check('transactions' in s, 'Shared accounting unavailable');
    return s;
  }
  // Order stop receipts against the last reversible point. Release the
  // boundary once a single worker promise exists, never wait for its reply
  // while holding it. Each following disclosure crosses the boundary anew.
  let tail = Promise.resolve();
  function serialized<T>(work: () => Promise<T>) {
    const next = tail.then(work);
    tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  async function verifyDecision(r: Receipt) {
    await verifySetup(r.setup);
    if (native)
      check(hash(await existing(native.decisionPath)) === hash(r), 'Unmatched owner decision');
  }
  async function checkScope(r: Receipt) {
    await native?.admission(r.owner);
    await verifyDecision(r);
    check(
      Number.isSafeInteger(r.time) &&
        r.time <= Date.now() &&
        Number.isSafeInteger(r.credits) &&
        r.digest === plan.digest &&
        r.confirmed === true &&
        r.owner.trim() &&
        (!connection.principal || connection.principal === r.owner) &&
        historicalBinding(r.initial) === terms.accounting &&
        r.time < expires &&
        r.version === 'incremental.v1' &&
        r.riskConsent === riskConsent &&
        r.credits >= 0 &&
        Number.isSafeInteger(r.authorization) &&
        r.authorization > 0 &&
        r.authorization <= cap &&
        Number.isSafeInteger(r.until) &&
        r.time < r.until &&
        r.until <= expires,
      'Stale study permission',
    );
  }
  const controls = (r: Receipt) =>
    workloadControl<State>(
      config.root,
      r.owner,
      {
        receipt: hash(r),
        until: r.until,
        authorization: r.authorization,
        advisoryPercent: plan.scope.advisoryPercent,
      },
      cap,
      expires,
    );
  const showControl = (c: Awaited<ReturnType<ReturnType<typeof controls>['inspect']>>) => {
    state.control = c.revision;
    state.authorization = c.mandate.authorization;
    state.until = c.mandate.until;
  };

  class Stopped extends Error {}
  async function pause(r: Receipt, reason: PauseReason, issue: string) {
    const chain = controls(r);
    const c = await chain.inspect();
    if (!c.pause) {
      const view: State = { ...state, phase: 'paused', reason, issue };
      const stop = await chain.append(c.revision, { kind: 'pause', reason, view });
      state = view;
      showControl(stop);
    } else {
      state = restoredPause(c.pause.view, state);
      showControl(c);
    }
    throw new Stopped();
  }
  async function permission(r: Receipt) {
    const c = await controls(r).inspect();
    if (c.pause) {
      state = restoredPause(c.pause.view, state);
      showControl(c);
      throw new Stopped();
    }
    showControl(c);
    if (Date.now() >= c.mandate.until)
      await pause(r, 'expired_permission', 'Permission expired before the next operation.');
    return c;
  }
  function guard(r: Receipt): FundingCheck {
    return async (checkpoint) => {
      const c = await permission(r);
      const funds = await funding(checkpoint);
      if (funds.expires <= Date.now() || funds.ends <= Date.now()) throw new FundingExpired();
      const current = await permission(r);
      check(c.mandate.receipt === current.mandate.receipt, 'Changed workload permission');
      return { ...c.mandate, funds };
    };
  }
  async function affordable(r: Receipt, entry: ReturnType<typeof makeReservation>) {
    check(ledger.inspect, 'Shared accounting inspection unavailable');
    const b = await ledger.inspect(entry, guard(r));
    state.budget = b;
    const c = await permission(r);
    if (b.advisory && !c.warned) {
      showControl(await controls(r).append(c.revision, { kind: 'advisory' }));
      state.advisory = true;
    }
    const current = await statement();
    if (current.transactions.some((t) => t.id !== entry.key && t.hold > 0))
      await pause(r, 'pool_busy', 'Another liability requires settlement before this request.');
    if (b.reason) await pause(r, b.reason, 'Insufficient capacity for the next whole reservation.');
  }
  // Bind the provider envelopes as well as the extracted inventory. Check
  // again before cross-disclosure and owner resolution, even without restart.
  const records = new Map<string, string>();
  async function custody(r: Receipt) {
    await verifyDecision(r);
    check(hash(await existing(auth)) === hash(r), 'Authorization record changed');
    for (const [member, digest] of records)
      check(hash(await existing(member)) === digest, 'Research record changed');
    check((await bridge<string>(config, 'preflight')) === terms.pin, 'Study changed');
  }
  async function execute(r: Receipt) {
    await checkScope(r);
    const initialControl = await controls(r).inspect();
    if (r.initial.transactions.length > 0)
      check(await ledger.prefix?.(terms.accounting), 'Stale historical accounting');
    // Reopen saved responses even under a stop. A lost settlement,
    // incomplete reply or uncertain attempt takes priority over a pause.
    showControl(initialControl);

    const slots: Record<string, Prior> = {};
    const complete: Step[] = [];
    let briefs: Record<string, Brief> | undefined;
    for (const task of plan.scope.tasks) {
      const { side, key } = task;
      const slot = key + '-' + side;
      const stopped = await controls(r).inspect();
      if (
        stopped.pause &&
        !(await existing(file(slot + '-count-claim'))) &&
        !(await existing(file(slot + '-request')))
      ) {
        state = restoredPause(stopped.pause.view, {
          ...state,
          steps: complete.length ? complete : stopped.pause.view.steps,
        });
        showControl(stopped);
        return;
      }
      const step: Step = { slot, state: 'checking', reserved: task.quote.amount };
      state.steps = [...complete, step];
      if (side === 'C') {
        await custody(r);
        check(complete.length >= Object.keys(source.items).length * 2, 'First seals missing');
        // v10 validates all original seals and page accounting before sharing
        // any reading. A bounded absence is carried to the ordinary review
        // queue. No judgment, grant or extra dispatch is manufactured here.
        check(
          !(await existing(file('coverage-decision'))) &&
            !(await existing(join(config.root, 'coverage-resolution.json'))),
          'Cannot mix coverage protocols',
        );
        briefs = await bridge<Record<string, Brief>>(config, 'screen');
      }
      const prior =
        side === 'C'
          ? { A: slots[key + '-A'], B: slots[key + '-B'], brief: briefs![key] }
          : undefined;
      if (prior) {
        // Compare normalized objects within the same sealed pair. A session name
        // cannot replace exact prior wires and the original assistant text.
        check(
          prior.A &&
            prior.B &&
            prior.brief &&
            hash(prior.brief.first_reads.A) === hash(prior.A.answer) &&
            hash(prior.brief.first_reads.B) === hash(prior.B.answer),
          'Continuation does not match both readings',
        );
        step.context = hash(prior);
      }
      const wire = referenceWire(
        source,
        key,
        side,
        task.model,
        prior,
        task.effort,
        terms.inventory,
      );
      const body = sha(wire.payload);
      if (!prior) check(body === task.quote.payload_sha256, 'Changed initial request');
      const taskId = hash([plan.digest, slot, body, step.context ?? null]);
      const operation = sha(JSON.stringify([plan.scope.version, task.original, terms.pin, side]));
      const prepare = (counted?: CountReceipt) => {
        const risk =
          counted && riskPolicy ? priceCount(counted, riskPolicy.paddingPercent!) : undefined;
        const base = {
          ...makeReservation(
            wire,
            operation,
            task.product,
            {
              project: terms.project,
              run: plan.digest,
              plan_sha256: taskId,
              permission_receipt_sha256: hash([
                hash(r),
                taskId,
                ...(counted ? [counted.digest] : []),
                ...(risk ? [risk.policy, risk.percent, risk.tariff] : []),
              ]),
              expires_utc: terms.expires,
              product_micro_usd: limits.product,
              lifetime_micro_usd: limits.lifetime,
              period_micro_usd: limits.lifetime,
              run_micro_usd: cap,
              request_micro_usd: task.quote.amount,
              credits_micro_usd: limits.lifetime,
              input_token_budget:
                task.model === researchModel
                  ? wire.context - wire.output_limit
                  : task.quote.input_limit,
            },
            r.time,
          ),
          incremental: true as const,
          expires,
        };
        return task.model !== researchModel
          ? {
              ...base,
              ...(risk ? { basis: 'provider_counted_risk' as const, amount: risk.selected } : {}),
              research: {
                ...(terms.mode === 'simulation' ? {} : { channel: terms.mode }),
                ...(risk ? { risk } : {}),
                version: referencePolicy as typeof referencePolicy,
                model: task.model,
                ...(counted ? { count: { digest: counted.digest, input: counted.input } } : {}),
              },
              estimate_micro_usd: task.quote.estimate_micro_usd,
            }
          : base;
      };
      // The separate one-shot count claim cannot release funds or establish
      // an enforced bound. Never count a challenge before the actual seals and
      // coverage gate. A crash after the claim cannot mint another attempt.
      const countScope = {
        grant: hash(r),
        task: taskId,
        start: r.time,
        expires,
      };
      let counted: CountReceipt | undefined;
      const admission = () => ({
        operation,
        slot,
        grant: hash(r),
        until: Math.min(state.until ?? 0, expires),
        plan: taskId,
      });
      if (terms.counting) {
        const claimPath = file(slot + '-count-claim'),
          resultPath = file(slot + '-count');
        const { payload, binding: countBinding } = countProjection(wire);
        if (!prior) check(hash(task.count) === hash(countBinding), 'Count request drift');
        const claim = { scope: countScope, binding: countBinding };
        const savedClaim = await existing<typeof claim>(claimPath);
        // Reconstruct the phase of a lost count from its one-shot claim.
        // Refuse to imply that no generation occurred if a request exists.
        if (savedClaim && !(await existing(file(slot + '-request')))) step.state = 'checking-count';
        counted = await existing<CountReceipt>(resultPath);
        const rawPath = file(slot + '-count-raw');
        let savedRaw = await existing<{ claim: string; raw: string; at: number; digest: string }>(
          rawPath,
        );
        if (!savedClaim) {
          // A result below the minimum valid input is impossible. Only a
          // separately accepted risk scope may disclose against this floor.
          // No provisional floor ever enters the reservation journal.
          const preflight = prepare();
          if (riskPolicy)
            preflight.amount = countedExposure(
              task.model,
              1,
              wire.output_limit,
              riskPolicy.paddingPercent,
            ).selected;
          await affordable(r, preflight);
          // A lost claim is not evidence of an unsent request. Look for
          // independent traces before creating the only allowed attempt.
          check(
            !counted &&
              Date.now() < countScope.expires &&
              !(await existing(file(slot + '-count-raw'))) &&
              !(await existing(file(slot + '-request'))) &&
              !(await statement()).transactions.some((t) => t.id === operation),
            'Foreign, missing or expired count',
          );
          const countDispatch = await serialized(async () => {
            await custody(r);
            await permission(r);
            check(
              await ledger.countClaim?.(operation, hash(claim), true),
              'Count already claimed in pool',
            );
            // Exclusive create is intentional. A partial claim also fails closed.
            const handle = await open(claimPath, 'wx', 0o600);
            try {
              await handle.writeFile(JSON.stringify(claim));
              await handle.sync();
            } finally {
              await handle.close();
            }
            check(
              Date.now() < Math.min(state.until ?? 0, countScope.expires),
              'Expired before count',
            );
            await custody(r);
            await affordable(r, preflight);
            step.state = 'counting';
            return {
              waiting: native
                ? native.count(payload, { ...admission(), claim: hash(claim) })
                : connection.simulateCount!(payload),
            };
          });
          const raw = await countDispatch.waiting.catch(() => {
            throw new StudyFailure('Count dispatch uncertain. No retry.');
          });
          const at = Date.now();
          savedRaw = await preserve(rawPath, {
            claim: hash(claim),
            raw,
            at,
            digest: hash([hash(claim), raw, at]),
          });
        }
        check(
          (await ledger.countClaim?.(operation, hash(claim), false)) &&
            hash(await existing(claimPath)) === hash(claim) &&
            savedRaw &&
            savedRaw.claim === hash(claim) &&
            savedRaw.digest === hash([savedRaw.claim, savedRaw.raw, savedRaw.at]) &&
            savedRaw.at <= Date.now(),
          'Missing or uncertain count. No retry.',
        );
        // The completed raw reply is the durable boundary. Rebuild a lost
        // derived count only from the original grant, wire and receipt time.
        await native?.attest(operation, 'count', payload, savedRaw.raw);
        if (!counted)
          counted = await preserve(
            resultPath,
            countReceipt(wire, countScope, savedRaw.raw, savedRaw.at, terms.mode),
          );
        check(counted.raw === savedRaw.raw && counted.at === savedRaw.at, 'Changed count response');
        // A settled generation may reopen after expiry. A saved count alone
        // never extends the time to dispatch a new request.
        verifyCount(wire, countScope, counted, counted.at, terms.mode);
        records.set(claimPath, hash(claim));
        records.set(resultPath, hash(counted));
        records.set(file(slot + '-count-raw'), hash(savedRaw));
        step.state = 'counted';
        step.count = { input: counted.input, allWrites: counted.allWrites };
      }
      check(!riskPolicy || counted, 'Missing authorized count');
      const entry = prepare(counted);
      step.selected = entry.amount;
      if (riskPolicy && counted)
        step.paddedInput = countedExposure(
          task.model,
          counted.input,
          wire.output_limit,
          riskPolicy.paddingPercent,
        ).tokens;
      const match = binding(entry);
      const request = {
        scope: plan.digest,
        task: taskId,
        slot,
        match,
        context: step.context ?? null,
        ...(counted ? { count: counted.digest } : {}),
        body: wire.payload,
      };

      const current = await statement();
      check(
        r.initial.transactions.every(
          (row, i) =>
            current.transactions[i]?.id === row.id &&
            current.transactions[i]?.reservation === row.reservation,
        ),
        'Historical transactions changed',
      );
      // Preserve original history while permitting unrelated valid appends.
      // The journal identifies a transaction by immutable operation, not index.
      for (const prior of complete) {
        const row = current.transactions.find((t) => t.id === prior.state);
        check(
          row && row.recognized === prior.usage && row.hold === 0,
          'Earlier settlement changed',
        );
      }
      const found = current.transactions.find((t) => t.id === operation);
      const rawPath = file(slot + '-raw');
      const savedRequest = await existing(file(slot + '-request'));
      if (savedRequest || found)
        check(hash(savedRequest) === hash(request), 'Request binding changed');
      let reply = await existing<{ raw: string; task: string; sha256: string }>(rawPath);
      if (reply) check(found && savedRequest, 'Missing response authority');
      if (!reply) {
        check(
          !found || found.state === 'reserved',
          'Dispatch uncertain. Reconcile before any further use.',
        );
        const dispatch = await serialized(async () => {
          await affordable(r, entry);
          if (counted) verifyCount(wire, countScope, counted, Date.now(), terms.mode);
          await custody(r);
          await preserve(file(slot + '-request'), request);
          if (!found) {
            const reserved = await ledger.reserve(entry, guard(r));
            if (reserved !== 'ok') {
              await affordable(r, entry);
              throw new StudyFailure('Reservation refused');
            }
          }
          step.state = 'reserved';
          await affordable(r, entry);
          const ticket = await ledger.begin(entry, async (checkpoint) => {
            const current = await guard(r)(checkpoint);
            if (counted) {
              await custody(r);
              verifyCount(wire, countScope, counted, Date.now(), terms.mode);
            }
            return current;
          });
          if (typeof ticket === 'string') await affordable(r, entry);
          check(
            typeof ticket !== 'string' &&
              ticket.attempt === 0 &&
              ticket.transaction === match.transaction &&
              ticket.key === operation,
            'Dispatch claim refused',
          );
          try {
            step.state = 'dispatch';
            check(Date.now() < Math.min(state.until ?? 0, entry.expires), 'Expired');
            if (counted) {
              await custody(r);
              verifyCount(wire, countScope, counted, Date.now(), terms.mode);
            }
            return {
              waiting: native
                ? native.generate(wire.payload, { ...admission(), ticket })
                : send!(wire.payload, ticket, entry.expires, taskId),
            };
          } catch {
            await ledger.append({ ...match, kind: 'uncertain' });
            throw new StudyFailure('Dispatch or reply uncertain. Reservation held. No retries.');
          }
        });
        try {
          const raw = await dispatch.waiting;
          reply = await preserve(rawPath, { raw, task: taskId, sha256: sha(raw) });
        } catch {
          await ledger.append({ ...match, kind: 'uncertain' });
          throw new StudyFailure('Dispatch or reply uncertain. Reservation held. No retries.');
        }
      }
      check(reply.task === taskId && sha(reply.raw) === reply.sha256, 'Changed response');
      await native?.attest(operation, 'generate', wire.payload, reply.raw);
      records.set(file(slot + '-request'), hash(request));
      records.set(rawPath, hash(reply));
      const envelope = pricedResponse(reply.raw, task.model, wire.output_limit);
      check(envelope, 'Unconfirmed provider usage. Reservation held.');
      const { input_tokens, output_tokens } = envelope.usage;
      const usage = {
        kind: 'usage' as const,
        ...(task.model !== researchModel ? { cache: usageClasses(envelope.usage) } : {}),
        ...match,
        input_tokens,
        output_tokens,
        provider_id_sha256: sha(envelope.id),
        response_sha256: reply.sha256,
      };
      step.meteredInput = input_tokens;
      step.meteredOutput = output_tokens;
      step.usage = settledCharge(entry, usage);
      const priorSettlement = await existing<{ usage: typeof usage; amount: number }>(
        file(slot + '-settled'),
      );
      if (priorSettlement) {
        check(
          hash(priorSettlement.usage) === hash(usage) &&
            (found?.state === 'usage' || found?.state === 'billed'),
          'Changed settled evidence',
        );
      } else {
        const result = await ledger.append(usage);
        if (
          riskPolicy &&
          (result === 'conflict' || result === 'overrun' || found?.state === 'disputed')
        )
          throw new StudyFailure(
            'Count and generation meter require reconciliation. Full reported cost and liability preserved.',
          );
        check(result === 'ok' || result === 'duplicate', 'Usage reconciliation required');
      }
      const amount = settledCharge(entry, usage);
      const settled = await statement();
      const tx = settled.transactions.find((t) => t.id === operation);
      // A later matching invoice changes the journal state, not the usage
      // receipt. Require equality even when rebuilding the local receipt.
      check(
        tx?.state !== 'billed' || tx.billed === amount,
        'Billing and usage differ. Reconcile before further work.',
      );
      check(
        tx?.id === operation &&
          (tx.state === 'usage' || tx.state === 'billed') &&
          tx.recognized === amount,
        'Settlement mismatch',
      );
      const settlement = await preserve(file(slot + '-settled'), {
        usage,
        amount,
        transaction: match.transaction,
      });
      records.set(file(slot + '-settled'), hash(settlement));
      step.usage = amount;
      const record = await ledger.record?.(operation);
      check(
        record?.budget &&
          binding(record.entry).transaction === match.transaction &&
          hash(record.usage) === hash(usage),
        'Wrong persisted transaction',
      );
      {
        const b = record.budget;
        const ids = new Set([...complete.map((t) => t.state), operation]);
        const rows = settled.transactions.filter((t) => ids.has(t.id));
        const charged = rows.reduce((n, t) => n + t.net, 0);
        const recognized = rows.reduce((n, t) => n + (t.recognized ?? 0), 0);
        const c = await controls(r).inspect();
        state.budget = {
          ...b,
          recognized,
          charged,
          authorization: c.mandate.authorization,
          until: c.mandate.until,
          remainingAuthorization: Math.max(0, c.mandate.authorization - charged),
          ownHold: 0,
          runHeld: 0,
          held: settled.held_micro_usd,
          committed: settled.committed_micro_usd,
        };
      }
      step.response = reply.sha256;
      check(
        !counted || counted.input === input_tokens,
        'Count and settled input disagree. Investigate before continuing.',
      );
      step.state = 'validating';
      const output = (() => {
        try {
          return readStudyOutput(reply.raw, task.pages, side, wire);
        } catch {
          // Do not surface arbitrary response content or parser stack traces.
          // Only a metered, settled envelope can reach this branch.
          const envelope = uniqueResponse(reply.raw);
          if (
            envelope.status === 'incomplete' &&
            envelope.incomplete_details?.reason === 'max_output_tokens'
          )
            throw new StudyFailure(
              'Output limit reached for ' +
                slot +
                '. Usage settled. Attempt exhausted. No reading sealed.',
            );
          throw new StudyFailure(
            'Invalid, contaminated or incomplete response or page inspection in ' +
              slot +
              '. Usage settled.',
          );
        }
      })();
      const seal = await bridge<string>(config, 'seal', {
        key,
        side,
        answer: JSON.stringify(output.answer),
        meta: {
          session: prior ? prior.B.request : taskId,
          environment: JSON.stringify({
            model: task.model,
            scope: plan.digest,
            wire: body,
            response: reply.sha256,
            transaction: match.transaction,
            context: step.context ?? null,
          }),
          attestation: prior ? 'challenged_after_seals' : 'isolated_all_pages_rendered',
          effort: {
            seconds: null,
            micro_usd: amount,
            basis:
              terms.mode !== 'included'
                ? 'synthetic usage'
                : 'reported usage at pinned rates, not invoice',
          },
        },
      });
      if (output.replay && side === 'B') {
        const path = file(slot + '-continuation');
        records.set(path, hash(await preserve(path, output.replay)));
      }
      slots[slot] = { request: taskId, response: reply.sha256, seal, ...output };
      step.seal = seal;
      step.state = operation;
      complete.push(step);
      const c = await controls(r).inspect();
      if (c.pause) {
        // A restart can have multiple sealed replies before the actual
        // interrupted slot. Walk through all of them without redispatch.
        const next = plan.scope.tasks[complete.length];
        if (
          next &&
          ((await existing(file(next.key + '-' + next.side + '-request'))) ||
            (await existing(file(next.key + '-' + next.side + '-count-claim'))))
        )
          continue;
        state = restoredPause(c.pause.view, { ...state, steps: complete });
        showControl(c);
        return;
      }
      if (
        !c.warned &&
        state.budget &&
        BigInt(state.budget.charged) * 100n >=
          BigInt(c.mandate.authorization) * BigInt(c.mandate.advisoryPercent)
      ) {
        showControl(await controls(r).append(c.revision, { kind: 'advisory' }));
        state.advisory = true;
      }
    }
    const final = await statement();
    check(
      complete.every((step) =>
        final.transactions.some(
          (t) => t.id === step.state && t.hold === 0 && t.recognized === step.usage,
        ),
      ),
      'Ledger changed during study',
    );
    state.reason = 'complete';
    state.steps = complete;
    state.queue = await bridge<Queue>(config, 'queue');
    const reviewed = await existing<{ review: Draft; summary: Summary }>(file('resolved'));
    while (true) {
      const next = await existing<Draft>(file('draft-' + (saved + 1)));
      if (!next) break;
      check(
        next.queue === state.queue.queue &&
          (next as Draft & { reviewer?: string }).reviewer === r.owner,
        'Saved research work changed scope',
      );
      history.push(referenceDraftChange(draft, next, saved));
      draft = next;
      saved++;
    }
    if (draft) await validateDraft(draft);
    if (reviewed) {
      check(
        draft && hash(reviewed.review) === hash(draft),
        'Resolved scope changed from saved work',
      );
      const result = await bridge<Summary>(config, 'review', { review: reviewed.review });
      check(hash(result) === hash(reviewed.summary), 'Changed research outcome');
      state.summary = result;
      const acceptance = await existing<{ owner: string; reference: string; scope: string }>(
        file('accepted'),
      );
      if (acceptance) {
        check(
          acceptance.owner === r.owner &&
            acceptance.scope === plan.digest &&
            acceptance.reference === result.reference,
          'Stale acceptance',
        );
        await bridge(config, 'accept', { review: reviewed.review, reference: result.reference });
      }
      state.phase = acceptance ? 'accepted' : 'resolved';
    } else state.phase = 'review';
  }

  function launch(r: Receipt) {
    refreshedFunds = undefined;
    busy = true;
    state = { phase: 'reading', steps: [] };
    void execute(r)
      .catch(async (e: unknown) => {
        if (e instanceof Stopped) return;
        if (e instanceof FundingExpired) {
          try {
            await pause(r, 'funding_expired', 'Refresh eligible funding evidence.');
          } catch (err) {
            if (err instanceof Stopped) return;
          }
        }
        const ids = new Map(
          plan.scope.tasks.map((t) => [
            t.key + '-' + t.side,
            hash([plan.scope.version, t.original, terms.pin, t.side]),
          ]),
        );
        state = await blockedStudy(state, e, statement, ids);
      })
      .finally(async () => {
        await serialized(async () => {
          if (state.pendingStop && state.phase !== 'blocked') {
            const c = await controls(r).inspect();
            if (c.pause) {
              state = restoredPause(c.pause.view, state);
              showControl(c);
            }
          }
        }).catch(() => {
          state = {
            phase: 'blocked',
            steps: state.steps,
            issue: 'Review stop receipt before reopening.',
          };
        });
        busy = false;
      });
  }
  // The backend-owned receipt is authoritative across browsers and restarts.
  // Recreate only a missing local copy after interruption, never accept a
  // supplied browser receipt, changed copy, or generic chat confirmation.
  const opening = await statement().catch(() => undefined);
  // This read-only indication is never used for admission. Show the
  // observation separately from the fresh guard at each dispatch.
  const preview =
    native && opening
      ? await funding(historicalBinding(opening)).catch(() => undefined)
      : undefined;
  // A refusal competes for the SAME exclusive backend slot as a grant.
  // A second tab cannot turn it into permission. Only a matching local
  // refusal may be reconstructed, and it can never enter the grant path.
  const refusal = file('declined');
  async function showDecline(record: Declined) {
    await verifySetup(record.setup);
    check(
      native &&
        terms.mode === 'intercepted' &&
        record.confirmed === false &&
        record.digest === plan.digest &&
        record.owner === connection.principal &&
        Number.isSafeInteger(record.time) &&
        validReason(record.reason) &&
        !(await existing(auth)),
      'Conflicting or stale refusal',
    );
    state = { phase: 'declined', steps: [], declined: await preserve(refusal, record) };
  }
  const decision = await existing<Receipt | Declined>(native?.decisionPath ?? auth);
  const initial = decision?.version === 'incremental.v1' ? decision : undefined;
  if (decision?.version === 'declined.v1') {
    await showDecline(decision);
  } else {
    check((!decision || initial) && !(await existing(refusal)), 'Missing or unknown decision');
  }
  if (initial) {
    if (native) await preserve(auth, initial);
    if (administration) {
      const c = await controls(initial).inspect();
      if (
        c.pause?.reason === 'connection_lost' &&
        (await existing<string>(linkFile(c.revision))) === setupDigest
      )
        restoredLink = c.revision;
    }
    launch(initial);
  } else if (native) check(!(await existing(auth)), 'Missing authenticated decision');
  async function act(owner: string, input: Record<string, unknown>) {
    assertActiveStorage(config.root);
    if (input.intent === 'pause' || input.intent === 'cancel' || input.intent === 'disconnect') {
      const intent = input.intent;
      return serialized(async () => {
        const r = await existing<Receipt>(auth);
        const running = state.phase === 'reading';
        check(
          (intent === 'disconnect'
            ? !!administration &&
              !!setupDigest &&
              input.setup === setupDigest &&
              input.confirmed === false
            : input.confirmed === true) &&
            r &&
            r.owner === owner &&
            r.digest === input.digest &&
            r.digest === plan.digest &&
            (running || (intent === 'cancel' && !busy && state.phase === 'paused')) &&
            (!connection.principal || connection.principal === owner),
          'Cannot stop this study',
        );
        await verifyDecision(r);
        const chain = controls(r);
        const c = await chain.inspect();
        check(
          (!c.pause || (!running && intent === 'cancel')) && input.control === c.revision,
          'Stale control',
        );
        const reason =
          intent === 'cancel'
            ? 'cancelled'
            : intent === 'disconnect'
              ? 'connection_lost'
              : 'owner_pause';
        const view: State = {
          ...state,
          phase: 'paused',
          reason,
          pendingStop: undefined,
          issue:
            reason === 'cancelled'
              ? 'Cancelled permanently. Receipts and liabilities remain.'
              : reason === 'connection_lost'
                ? 'Provider connection interrupted. No new requests will start. Completed work and charges remain saved.'
                : 'Paused by owner. No further dispatch until resumed.',
        };
        const savedControl = await chain.append(c.revision, { kind: 'pause', reason, view });
        if (state.phase === 'reading') state.pendingStop = intent === 'cancel' ? 'cancel' : 'pause';
        else if (state.phase !== 'blocked')
          state = { ...view, steps: state.steps, budget: state.budget };
        showControl(savedControl);
      });
    }
    check(
      !busy &&
        owner.trim() &&
        (!connection.principal || connection.principal === owner) &&
        input.digest === plan.digest,
      'Stale or busy study',
    );
    busy = true;
    try {
      if (input.intent === 'prepare') {
        check(
          administration &&
            !setup &&
            !decision &&
            state.phase === 'proposed' &&
            input.confirmed === false &&
            owner === connection.principal &&
            input.work &&
            typeof input.work === 'object' &&
            Object.keys(input.work).sort().join(',') ===
              'authorization,name,originals,scenario,until',
          'Setup requires an undecided isolated installation',
        );
        const data = validateStudySetup(input.work, originals, cap, expires, Date.now());
        check((await bridge<string>(config, 'preflight')) === terms.pin, 'Changed source');
        setup = await preserve(setupFile, { ...data, plan: plan.digest, owner });
        setupDigest = hash(setup);
        administration.select(setup.scenario);
        return;
      }
      if (administration) await verifySetup(input.setup);
      if (input.intent === 'reconnect') {
        const grant = await existing<Receipt>(auth);
        check(
          administration &&
            setupDigest &&
            input.confirmed === false &&
            grant &&
            grant.owner === owner &&
            state.phase === 'paused' &&
            state.reason === 'connection_lost' &&
            state.control &&
            state.control === input.control &&
            restoredLink !== state.control,
          'No link interruption',
        );
        await verifyDecision(grant);
        const c = await controls(grant).inspect();
        check(c.revision === input.control && c.pause?.reason === 'connection_lost', 'Stale link');
        await preserve(linkFile(c.revision), setupDigest);
        restoredLink = c.revision;
        return;
      }
      if (input.intent === 'check-connection') {
        check(
          administration &&
            !decision &&
            state.phase === 'proposed' &&
            setup?.scenario === 'recovery' &&
            !connectionRestored,
          'No setup interruption',
        );
        await preserve(file('connection-restored'), setupDigest);
        connectionRestored = true;
        return;
      }
      if (input.intent === 'restore-funding') {
        const grant = await existing<Receipt>(auth);
        check(
          administration &&
            setup?.scenario === 'recovery' &&
            !fundsRestored &&
            grant &&
            grant.owner === owner &&
            state.phase === 'paused' &&
            state.reason === 'insufficient_funding' &&
            state.control === input.control,
          'No simulated funding interruption',
        );
        await verifyDecision(grant);
        const c = await controls(grant).inspect();
        check(
          c.revision === input.control && c.pause?.reason === state.reason,
          'Stale funding stop',
        );
        await administration.restore();
        await preserve(file('funding-restored'), setupDigest);
        fundsRestored = true;
        refreshedFunds = await funding(historicalBinding(await statement()));
        return;
      }
      if (input.intent === 'check-funding') {
        const grant = await existing<Receipt>(auth);
        check(
          grant &&
            grant.owner === owner &&
            state.phase === 'paused' &&
            state.reason !== 'cancelled' &&
            state.control === input.control,
          'Funding check unavailable',
        );
        await verifyDecision(grant);
        const c = await controls(grant).inspect();
        check(
          c.revision === input.control && c.pause?.reason === state.reason,
          'Stale funding check',
        );
        refreshedFunds = await funding(historicalBinding(await statement()));
        return;
      }
      if (input.intent === 'decline') {
        check(
          native &&
            terms.mode === 'intercepted' &&
            !decision &&
            state.phase === 'proposed' &&
            input.confirmed === false &&
            validReason(input.reason) &&
            owner === connection.principal &&
            input.authorizeCounts === undefined &&
            input.acceptCountRisk === undefined &&
            input.until === undefined &&
            input.authorization === undefined &&
            !(await existing(auth)),
          'Refusal unavailable',
        );
        await native.admission(owner);
        const rejected = await preserve<Declined>(native.decisionPath, {
          ...(setupDigest ? { setup: setupDigest } : {}),
          version: 'declined.v1',
          owner,
          digest: plan.digest,
          time: Date.now(),
          confirmed: false,
          reason: input.reason.trim(),
        });
        await showDecline(rejected);
        return;
      }
      if (input.intent === 'authorize') {
        check(
          setup?.scenario !== 'recovery' || connectionRestored,
          'Simulated connection unavailable',
        );
        check(
          !decision &&
            !(await existing(refusal)) &&
            state.phase === 'proposed' &&
            input.confirmed === true &&
            (!riskPolicy || (input.acceptCountRisk === true && input.authorizeCounts === true)) &&
            Date.now() < expires,
          'Consent unavailable',
        );
        const current = await statement();
        const statement0 =
          historicalBinding(current) === terms.accounting
            ? current
            : await ledger.prefix?.(terms.accounting);
        check(statement0, 'Missing authorized accounting prefix');
        check(
          statement0.status === 'available' && historicalBinding(statement0) === terms.accounting,
          'Accounting changed',
        );
        const authorization = input.authorization === undefined ? cap : Number(input.authorization);
        const until = input.until === undefined ? expires : Number(input.until);
        check(
          Number.isSafeInteger(authorization) &&
            authorization > 0 &&
            authorization <= cap &&
            Number.isSafeInteger(until) &&
            until > Date.now() &&
            until <= expires,
          'Invalid grant terms',
        );
        // A long-open review can outlive the exact signed materials. Refuse
        // stale consent before recording a grant, then recheck at disclosure.
        if (native) {
          await native.admission(owner);
          check((await bridge<string>(config, 'preflight')) === terms.pin, 'Study changed');
        }
        const observed = await funding(historicalBinding(current));
        const credits = observed.available;
        check(Number.isSafeInteger(credits) && credits >= 0, 'Invalid funding');
        check(Date.now() < until && Date.now() < observed.expires, 'Expired consent or allocation');
        const r = await preserve<Receipt>(native?.decisionPath ?? auth, {
          ...(setupDigest ? { setup: setupDigest } : {}),
          owner,
          digest: plan.digest,
          confirmed: true,
          time: Date.now(),
          credits,
          authorization,
          until,
          version: 'incremental.v1',
          ...(riskConsent ? { riskConsent } : {}),
          initial: statement0,
        });
        if (native) await preserve(auth, r);
        launch(r);
        return;
      }
      const r = await existing<Receipt>(auth);
      if (input.intent === 'resume' || input.intent === 'successor') {
        check(
          state.phase === 'paused' && r && r.owner === owner && input.digest === r.digest,
          'Wrong pause scope',
        );
        await checkScope(r);
        const c = await controls(r).inspect();
        check(
          c.pause &&
            c.pause.reason !== 'cancelled' &&
            c.revision === input.control &&
            (c.pause.reason !== 'connection_lost' ||
              (administration &&
                restoredLink === c.revision &&
                (await existing<string>(linkFile(c.revision))) === setupDigest)),
          'Stale control',
        );
        check(hash(await existing(auth)) === hash(r), 'Changed initial authorization');
        const change =
          input.intent === 'successor'
            ? {
                kind: 'successor' as const,
                authorization: Number(input.authorization),
                until: Number(input.until),
                confirmed: input.confirmed === true ? (true as const) : undefined,
              }
            : { kind: 'resume' as const };
        if (change.kind === 'successor') {
          check(change.confirmed, 'Explicit successor consent required');
          await controls(r).append(c.revision, { ...change, confirmed: true });
        } else {
          check(Date.now() < c.mandate.until, 'Expired permission');
          await controls(r).append(c.revision, change);
        }
        launch(r);
        return;
      }
      check(
        r && r.owner === owner && r.digest === plan.digest && state.queue,
        'Wrong owner or scope',
      );
      if (input.intent !== 'save') await custody(r);
      if (input.intent === 'save' || input.intent === 'review') {
        const work = input.work as Draft;
        check(
          state.phase === 'review' && work.queue === state.queue.queue && input.revision === saved,
          'Stale review version',
        );
        const review = {
          queue: work.queue,
          actions: work.actions,
          effort: work.effort,
          reviewer: owner,
        };
        if (input.intent === 'save') {
          const change = referenceDraftChange(draft, review, saved);
          if (draft)
            check(
              hash(await existing(file('draft-' + saved))) === hash(draft),
              'Reopen saved decisions',
            );
          await validateDraft(review);
          const path = file('draft-' + (saved + 1));
          await preserve(path, review);
          const reopened = await existing<Draft>(path);
          check(reopened && hash(reopened) === hash(review), 'Saved work could not be confirmed');
          draft = reopened;
          history.push(change);
          saved++;
        } else {
          // A caller cannot finalize edits that are absent from the copy
          // just displayed as saved. Verify both memory and durable bytes.
          check(
            draft &&
              hash(review) === hash(draft) &&
              hash(await existing(file('draft-' + saved))) === hash(review),
            'Save this exact review before finishing',
          );
          const summary = await bridge<Summary>(config, 'review', { review });
          await preserve(file('resolved'), { review, summary });
          state.summary = summary;
          state.phase = 'resolved';
        }
      } else {
        check(
          input.intent === 'accept' &&
            state.phase === 'resolved' &&
            state.summary &&
            input.reference === state.summary.reference,
          'Stale or incomplete acceptance',
        );
        const reviewed = await existing<{ review: Draft; summary: Summary }>(file('resolved'));
        check(
          reviewed &&
            draft &&
            hash(reviewed.review) === hash(draft) &&
            hash(await existing(file('draft-' + saved))) === hash(draft) &&
            hash(reviewed.summary) === hash(state.summary),
          'Changed review',
        );
        await bridge(config, 'accept', {
          review: reviewed.review,
          reference: state.summary.reference,
        });
        await preserve(file('accepted'), {
          owner,
          reference: state.summary.reference,
          scope: plan.digest,
        });
        state.phase = 'accepted';
      }
    } finally {
      if (state.phase !== 'reading') busy = false;
    }
  }
  return {
    act,
    snapshot: () =>
      structuredClone({
        observedAt: Date.now(),
        administration: administration
          ? {
              setup,
              digest: setupDigest,
              connectionRestored,
              fundsRestored,
              linkDown:
                state.reason === 'connection_lost' &&
                (!state.control || restoredLink !== state.control),
            }
          : undefined,
        refreshedFunds: state.phase === 'paused' ? refreshedFunds : undefined,
        plan,
        ...(native && terms.mode === 'intercepted' ? { studyReasonLimit } : {}),
        openingFunds: preview,
        openingHold: opening?.held_micro_usd,
        historical: initial?.initial.committed_micro_usd ?? opening?.committed_micro_usd,
        historicalHold: initial?.initial.held_micro_usd ?? opening?.held_micro_usd,
        ...state,
        steps: state.steps.map((step) => ({ ...step, state: step.seal ? 'sealed' : step.state })),
        draft,
        history,
        revision: saved,
      }),
    async view(name: string) {
      const q = state.queue;
      check(q && ['review', 'resolved', 'accepted'].includes(state.phase), 'Evidence unavailable');
      const html = name === 'review.html';
      check(html || (/^\d+-\d+\.png$/.test(name) && Object.hasOwn(q.pages, name)), 'Unknown page');
      const raw = await readFile(await pathSafe(join(config.root, name)));
      check(bytes(raw) === (html ? q.view : q.pages[name]), 'Evidence changed');
      return raw;
    },
  };
}
export async function windowsExecution(...args: Parameters<typeof openWindowsExecution>) {
  const session = await openWindowsExecution(...args);
  const { options, ledger, principal, funding, transport } = session;
  check((await planReferenceStudy(options)).digest === args[1], 'Unapproved execution scope');
  return coordinate(options, { ledger, principal, funding }, transport, args[2]?.administration);
}
export type ReferenceStudy = Awaited<ReturnType<typeof createStudy>>;

// The application binds a private installation, authenticated owner and
// freshly vouched included-only funds. No supplied field grants live access.
export type ResearchInstallation = {
  simulateCount?: (body: string) => Promise<string>;
  owner: string;
  project: string;
  installation: string;
  // A single trusted directory and balance source per installation, shared
  // by every work root. The browser supplies neither path nor identity.
  poolRoot: string;
  funding: (checkpoint: string) => Promise<
    Funds & {
      project: string;
      installation: string;
      asOf: number;
      expires: number;
      available: number;
      includedOnly: boolean;
      paidOverflowBlocked: boolean;
    }
  >;
  simulate: (payload: string) => Promise<string>;
};
export async function windowsReferenceStudy(options: StudyOptions, session: ResearchInstallation) {
  const { terms, root } = options;
  check(
    process.platform === 'win32' &&
      terms.mode === 'simulation' &&
      terms.models.A !== researchModel &&
      session.owner.trim() &&
      session.project === terms.project &&
      session.installation === terms.transition,
    'Unbound Windows study',
  );
  const pool = await pathSafe(session.poolRoot);
  check(
    resolve(pool, '..') === resolve(root, '..') && sha(pool) === session.installation,
    'Unbound funding pool',
  );
  const ledgerRoot = join(pool, 'research-v3');
  return createStudy(options, {
    ledger: fileResearchLedger(ledgerRoot),
    principal: session.owner,
    ...(session.simulateCount ? { simulateCount: session.simulateCount } : {}),
    funding: async (checkpoint) => {
      // Require a new attestation at each decision, including on resume.
      const since = Date.now();
      const f = await session.funding(checkpoint);
      if (Date.now() >= f.expires || Date.now() >= f.ends) throw new FundingExpired();
      check(
        f.includedOnly === true &&
          f.paidOverflowBlocked === true &&
          f.project === terms.project &&
          f.installation === terms.transition &&
          Number.isSafeInteger(f.expires) &&
          Number.isSafeInteger(f.asOf) &&
          since <= f.asOf &&
          f.asOf <= Date.now() &&
          Date.now() < f.expires &&
          f.reflected === checkpoint &&
          f.period.trim() &&
          Number.isSafeInteger(f.starts) &&
          Number.isSafeInteger(f.ends) &&
          f.starts <= f.asOf &&
          f.expires <= f.ends,
        'Missing fresh funding evidence',
      );
      const { period, starts, ends, asOf, expires, available, reflected } = f;
      return { period, starts, ends, asOf, expires, available, reflected };
    },
    send: async (payload, ticket, expires, plan) => {
      // Drive the native one-shot worker guard before the fake transport. This
      // action cannot execute the credential or network branch, even on error.
      const input = {
        intent: 'simulation.research.v3',
        payload,
        ticket,
        expires,
        plan,
        root: pool,
      };
      const approved = await new Promise<boolean>((done) => {
        const child = spawn(
          'pwsh',
          [
            '-NoLogo',
            '-NoProfile',
            '-NonInteractive',
            '-File',
            'packages/ingestion-runtime/windows/Invoke-IngestionResponses.ps1',
            '-Action',
            'RehearseResearch',
          ],
          { cwd: options.repository, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
        );
        let result = '';
        child.stdout.on('data', (x) => {
          result += x;
        });
        child.stdin.on('error', () => done(false));
        child.on('error', () => done(false));
        child.on('close', (code) => done(code === 0 && result === sha(payload)));
        child.stdin.end(JSON.stringify(input));
      });
      check(approved && Date.now() < expires, 'Worker rejected research envelope');
      return session.simulate(payload);
    },
  });
}
