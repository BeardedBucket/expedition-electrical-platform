import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { link, open, readFile, realpath, lstat, unlink } from 'node:fs/promises';
import { sha, binding, makeReservation, charge, type Statement } from './accounting.js';
import { filePilotLedger, type Ticket } from './accounting-journal.js';
import { reservedPublicationTransport, pricedResponse } from './openai-interpretation.js';
import { discoveryLimits, type ReadLedger, historicalBinding } from './publication-dispatch.js';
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
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new StudyFailure(message);
}

type Provider = (body: string, ticket: Ticket, expires: number, plan: string) => Promise<string>;
type Receipt = {
  owner: string;
  digest: string;
  confirmed: true;
  time: number;
  credits: number;
  initial: Statement;
};
type Queue = {
  queue: string;
  view: string;
  pages: Record<string, string>;
  pending: number;
  count: number;
};
type Summary = {
  reference: string;
  groups: Record<string, number>;
  held: number;
  assertions: number;
};
type Draft = { queue: string; actions: Record<string, unknown>; effort: unknown };
type Connection = { ledger: ReadLedger; send: Provider; funding: () => Promise<number> };
export type StudyOptions = { repository: string; root: string; terms: Terms };
type Step = {
  slot: string;
  state: string;
  reserved: number;
  usage?: number;
  response?: string;
  seal?: string;
  context?: string;
};
type State = {
  phase: 'proposed' | 'reading' | 'blocked' | 'review' | 'resolved' | 'accepted';
  steps: Step[];
  issue?: string;
  queue?: Queue;
  summary?: Summary;
};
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
  const config = structuredClone(options);
  const source = await material(config),
    terms = config.terms;
  const plan = referenceSchedule(source, terms);
  const { ledger, send, funding } = connection;
  const file = (name: string) => join(config.root, 'study-' + name + '.json');
  const auth = file('grant');
  let state: State = { phase: 'proposed', steps: [] };
  let busy = false;
  let draft: Draft | undefined;
  let saved = 0;
  const expires = Date.parse(terms.expires);
  async function statement() {
    const s = await ledger.accounting();
    check('transactions' in s, 'Shared accounting unavailable');
    return s;
  }
  async function checkScope(r: Receipt) {
    check(
      Number.isSafeInteger(r.time) &&
        r.time <= Date.now() &&
        Number.isSafeInteger(r.credits) &&
        r.digest === plan.digest &&
        r.confirmed === true &&
        r.owner.trim() &&
        historicalBinding(r.initial) === terms.accounting &&
        r.time < expires &&
        r.credits >= plan.scope.total,
      'Stale study permission',
    );
  }
  // Bind the provider envelopes as well as the extracted inventory. Check
  // again before cross-disclosure and owner resolution, even without restart.
  const records = new Map<string, string>();
  async function custody(r: Receipt) {
    check(hash(await existing(auth)) === hash(r), 'Authorization record changed');
    for (const [member, digest] of records)
      check(hash(await existing(member)) === digest, 'Research record changed');
    check((await bridge<string>(config, 'preflight')) === terms.pin, 'Study changed');
  }
  async function execute(r: Receipt) {
    await checkScope(r);
    const slots: Record<string, Prior> = {};
    const complete: Step[] = [];
    let briefs: Record<string, Brief> | undefined;
    for (const task of plan.scope.tasks) {
      const { side, key } = task;
      const slot = key + '-' + side;
      const step: Step = { slot, state: 'checking', reserved: task.quote.amount };
      state.steps = [...complete, step];
      if (side === 'C') {
        await custody(r);
        check(complete.length >= Object.keys(source.items).length * 2, 'First seals missing');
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
      const wire = referenceWire(source, key, side, task.model, prior);
      const body = sha(wire.payload);
      if (!prior) check(body === task.quote.payload_sha256, 'Changed initial request');
      const taskId = hash([plan.digest, slot, body, step.context ?? null]);
      const operation = sha(JSON.stringify(['reference.v3', task.original, terms.pin, side]));
      const entry = makeReservation(
        wire,
        operation,
        task.product,
        {
          project: terms.project,
          run: plan.digest,
          plan_sha256: taskId,
          permission_receipt_sha256: hash([hash(r), taskId]),
          expires_utc: terms.expires,
          product_micro_usd: discoveryLimits.product,
          run_micro_usd: plan.scope.total,
          request_micro_usd: task.quote.amount,
          credits_micro_usd: Math.min(
            discoveryLimits.lifetime,
            r.initial.committed_micro_usd + r.credits,
          ),
          input_token_budget: wire.context - wire.output_limit,
        },
        r.time,
      );
      const match = binding(entry);
      const request = {
        scope: plan.digest,
        task: taskId,
        slot,
        match,
        context: step.context ?? null,
        body: wire.payload,
      };
      await preserve(file(slot + '-request'), request);
      const current = await statement();
      check(
        hash(current.transactions.slice(0, r.initial.transactions.length)) ===
          hash(r.initial.transactions),
        'Historical statements changed',
      );
      const tail = current.transactions.slice(r.initial.transactions.length);
      check(
        tail.length >= complete.length &&
          complete.every((s, i) => tail[i]?.id === s.state && tail[i]?.recognized === s.usage),
        'Earlier settlement changed',
      );
      const found = tail[complete.length];
      check(!found || found.id === operation, 'Unexpected reservation');
      const rawPath = file(slot + '-raw');
      let reply = await existing<{ raw: string; task: string; sha256: string }>(rawPath);
      if (!reply) {
        check(
          !found || found.state === 'reserved',
          'Dispatch uncertain. Reconcile before any further use.',
        );
        check(
          tail.length === complete.length + Number(!!found) && Date.now() < entry.expires,
          'Authorization expired or journal changed',
        );
        if (side !== 'C') await custody(r);
        const available = await funding();
        check(
          Number.isSafeInteger(available) && available >= task.quote.amount,
          'Included funding unavailable',
        );
        if (!found) {
          check(
            current.status === 'available' && (await ledger.reserve(entry)) === 'ok',
            'Reservation refused',
          );
        }
        step.state = 'reserved';
        const ticket = await ledger.begin(entry);
        check(
          typeof ticket !== 'string' &&
            ticket.attempt === 0 &&
            ticket.transaction === match.transaction &&
            ticket.key === operation,
          'Dispatch claim refused',
        );
        try {
          step.state = 'dispatch';
          check(Date.now() < entry.expires, 'Expired');
          const raw = await send(wire.payload, ticket, entry.expires, taskId);
          reply = await preserve(rawPath, { raw, task: taskId, sha256: sha(raw) });
        } catch {
          await ledger.append({ ...match, kind: 'uncertain' });
          throw new StudyFailure('Dispatch or reply uncertain. Reservation held. No retries.');
        }
      }
      check(reply.task === taskId && sha(reply.raw) === reply.sha256, 'Changed response');
      records.set(file(slot + '-request'), hash(request));
      records.set(rawPath, hash(reply));
      const envelope = pricedResponse(reply.raw, task.model, wire.output_limit);
      check(envelope, 'Unconfirmed provider usage. Reservation held.');
      const { input_tokens, output_tokens } = envelope.usage;
      const usage = {
        kind: 'usage' as const,
        ...match,
        input_tokens,
        output_tokens,
        provider_id_sha256: sha(envelope.id),
        response_sha256: reply.sha256,
      };
      const priorSettlement = await existing<{ usage: typeof usage; amount: number }>(
        file(slot + '-settled'),
      );
      if (priorSettlement) {
        check(
          hash(priorSettlement.usage) === hash(usage) && found?.state === 'usage',
          'Changed settled evidence',
        );
      } else {
        const result = await ledger.append(usage);
        check(result === 'ok' || result === 'duplicate', 'Usage reconciliation required');
      }
      const amount = charge(wire, input_tokens, output_tokens);
      const settled = await statement();
      const tx = settled.transactions[r.initial.transactions.length + complete.length];
      check(
        tx?.id === operation && tx.state === 'usage' && tx.recognized === amount,
        'Settlement mismatch',
      );
      const settlement = await preserve(file(slot + '-settled'), {
        usage,
        amount,
        transaction: match.transaction,
      });
      records.set(file(slot + '-settled'), hash(settlement));
      step.usage = amount;
      step.response = reply.sha256;
      const output = (() => {
        try {
          return readStudyOutput(reply.raw, task.pages, side);
        } catch {
          // Do not surface arbitrary response content or parser stack traces.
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
              terms.mode === 'simulation'
                ? 'synthetic usage'
                : 'reported usage at pinned rates, not invoice',
          },
        },
      });
      slots[slot] = { request: taskId, response: reply.sha256, seal, ...output };
      step.seal = seal;
      step.state = operation;
      complete.push(step);
    }
    const final = await statement();
    check(
      final.status === 'available' &&
        final.transactions.length === r.initial.transactions.length + complete.length,
      'Ledger changed during study',
    );
    state.queue = await bridge<Queue>(config, 'queue');
    const reviewed = await existing<{ review: Draft; summary: Summary }>(file('resolved'));
    while (true) {
      const next = await existing<Draft>(file('draft-' + (saved + 1)));
      if (!next) break;
      draft = next;
      saved++;
    }
    if (reviewed) {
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
    busy = true;
    state = { phase: 'reading', steps: [] };
    void execute(r)
      .catch((e: unknown) => {
        state.phase = 'blocked';
        state.issue =
          e instanceof StudyFailure
            ? e.message
            : 'Unusable response, settlement or study record. Check the local sealed receipts.';
      })
      .finally(() => {
        busy = false;
      });
  }
  const initial = await existing<Receipt>(auth);
  if (initial) launch(initial);
  async function act(owner: string, input: Record<string, unknown>) {
    check(!busy && owner.trim() && input.digest === plan.digest, 'Stale or busy study');
    busy = true;
    try {
      if (input.intent === 'authorize') {
        check(
          !initial &&
            state.phase === 'proposed' &&
            input.confirmed === true &&
            Date.now() < expires,
          'Consent unavailable',
        );
        const statement0 = await statement();
        check(
          statement0.status === 'available' && historicalBinding(statement0) === terms.accounting,
          'Accounting changed',
        );
        const credits = await funding();
        check(
          Number.isSafeInteger(credits) &&
            credits >= plan.scope.total &&
            statement0.available_micro_usd >= plan.scope.total,
          'Insufficient included capacity',
        );
        const r = await preserve<Receipt>(auth, {
          owner,
          digest: plan.digest,
          confirmed: true,
          time: Date.now(),
          credits,
          initial: statement0,
        });
        launch(r);
        return;
      }
      const r = await existing<Receipt>(auth);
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
          draft = await preserve(file('draft-' + (saved + 1)), review);
          saved++;
        } else {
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
        check(reviewed && hash(reviewed.summary) === hash(state.summary), 'Changed review');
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
        plan,
        ...state,
        steps: state.steps.map((step) => ({ ...step, state: step.seal ? 'sealed' : step.state })),
        draft,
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
export type ReferenceStudy = Awaited<ReturnType<typeof createStudy>>;

// Only the trusted deployment can bind an owner session, a current attested
// included balance, and a previously reconciled installation. No environment
// default, browser-supplied ledger, credential or endpoint is accepted.
export function windowsReferenceStudy(options: StudyOptions, funding: Connection['funding']) {
  const home = process.env.LOCALAPPDATA;
  check(
    home && process.platform === 'win32' && options.terms.mode === 'included',
    'Windows study is disabled',
  );
  const seal = options.terms.transition;
  return createStudy(options, {
    funding,
    ledger: filePilotLedger(
      join(home, 'ExpeditionElectricalPlatform', 'review-archive', 'runs', 'ingestion-usage-v1'),
      seal,
    ),
    send: (payload, ticket, expires, id) =>
      reservedPublicationTransport(seal, new Map([[sha(payload), id]]))(payload, ticket, expires),
  });
}
