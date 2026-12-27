import { createHash } from 'node:crypto';
import { open, mkdir, readdir, readFile, realpath, rmdir, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  prepareInterpretationRequest,
  productReviewPlan,
  type ProductionIngestWorkflowResult,
  type InterpretationRequest,
  type LocalInterpretation,
} from '@expedition/ingestion';

export type Excerpt = Pick<LocalInterpretation, 'capture' | 'locators'>;
export interface PilotGrant {
  enabled: true;
  project: string;
  run: string;
  // The backend operator binds a reviewed excerpt and pinned wire contract.
  plan_sha256: string;
  permission_receipt_sha256: string;
  included_only: true;
  pricing_confirmed: true;
  excerpt_permitted: true;
  project_key_confirmed: true;
  expires_utc: string;
  credits_micro_usd: number;
  run_micro_usd: number;
  product_micro_usd: number;
  input_token_budget: number;
  output_token_limit: number;
  retries: number;
}
export type ProviderReply =
  | { status: 'incomplete'; input_tokens?: number; output_tokens?: number }
  | { status: 'complete'; text: string; input_tokens: number; output_tokens: number }
  | {
      status:
        'unavailable' | 'credential_rejected' | 'rate_limited' | 'unsupported' | 'transport_failed';
    };
export type ProviderPlan = {
  provider: string;
  destination?: string;
  model: string;
  payload: string;
  input_bound: number;
  output_limit: number;
  context: number;
  // Integer nano-USD per token. No cache or speculative discounts.
  input_rate: number;
  output_rate: number;
};
export interface InterpretationProvider {
  plan(input: InterpretationRequest, outputLimit: number): ProviderPlan;
  available(): Promise<boolean>;
  dispatch(
    plan: ProviderPlan,
    expires: number,
    ticket: { key: string; attempt: number },
  ): Promise<ProviderReply>;
}
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const charge = (p: ProviderPlan, i: number, o: number) =>
  Math.ceil((i * p.input_rate + o * p.output_rate) / 1000);
const digestPattern = /^[0-9a-f]{64}$/;
// The optional pilot can consume at most one USD across all runs and key
// replacements, even if an operator raises a run budget. This experiment
// deliberately limits exposure below the credential's separate ceiling.
// No time-based reset and no reuse of unused or uncertain reservations.
const pilotMaximum = 1_000_000;
export function planInterpretation(
  p: ProductionIngestWorkflowResult,
  target: Excerpt,
  provider: InterpretationProvider,
  outputLimit: number,
) {
  // The wire must preserve printed order (text/10 follows text/9).
  // Do not reorder archived local packets or change their digest contract.
  if (p.status !== 'review_ready') throw Error('Unavailable excerpt');
  const doc = p.document_extractions.find((d) => d.source_capture.digest === target.capture);
  const positions = new Map(doc?.blocks.map((b, i) => [b.locator.path, i]));
  const locators = [...target.locators].sort(
    (a, b) => (positions.get(a) ?? -1) - (positions.get(b) ?? -1),
  );
  const request = prepareInterpretationRequest(p, target.capture, locators);
  const publication = p.bridge.publications?.find((pub) => pub.capture_digest === target.capture);
  if (
    !request.input.edition ||
    publication?.publication_authority?.edition !== 'supported' ||
    publication.review_evidence?.eligibility === 'conflict' ||
    !positive(outputLimit)
  )
    throw Error('Unavailable edition or token limit');
  const plan = provider.plan(request.input, outputLimit);
  if (
    ![plan.context, plan.input_rate, plan.output_rate, plan.input_bound].every(positive) ||
    plan.output_limit !== outputLimit ||
    plan.input_bound + outputLimit > plan.context
  )
    throw Error('Unsupported provider limits');
  const worst = charge(plan, plan.context, outputLimit);
  if (!positive(worst) || worst > pilotMaximum) throw Error('Unsupported cost');
  const input = request.input;
  // Duplicate identity deliberately excludes capture time, grant and retry
  // policy. Re-capture, a new run name or a larger budget cannot buy a repeat.
  const key = sha(
    JSON.stringify([
      input.publication,
      input.model,
      input.part,
      input.edition,
      [...input.excerpts].sort((a, b) =>
        a.locator < b.locator ? -1 : a.locator > b.locator ? 1 : 0,
      ),
    ]),
  );
  const product = sha(
    JSON.stringify([
      p.intake.manufacturer.trim().toLowerCase(),
      (input.part || input.model).trim().toLowerCase(),
    ]),
  );
  const plan_sha256 = sha(JSON.stringify({ digest: request.digest, plan, product }));
  return { request, plan, plan_sha256, key, product, worst_micro_usd: worst, locators };
}
type Reservation = {
  key: string;
  run: string;
  product: string;
  policy: string;
  amount: number;
  attempts: number;
  plan: string;
  permission: string;
  payload_sha256: string;
  expires: number;
};
type Usage = {
  status: string;
  input_tokens?: number;
  output_tokens?: number;
  estimated_micro_usd?: number;
};
export type Ledger = {
  reserve(
    entry: Reservation,
    grant: PilotGrant,
  ): Promise<'ok' | 'duplicate' | 'budget' | 'ledger_unavailable'>;
  finish(entry: Reservation, events: Usage[]): Promise<void>;
};

// One persistent, local backend ledger across invocations. The caller supplies
// a trusted, private directory, never a request parameter or a browser path.
// Refuse a redirected component before creating any missing directory.
export function filePilotLedger(path: string): Ledger & {
  status(): Promise<{
    status: 'available' | 'reconcile' | 'ledger_unavailable';
    reserved_micro_usd?: number;
    remaining_micro_usd?: number;
    reservations?: number;
  }>;
} {
  const root = resolve(path);
  async function directory(create = true) {
    let d = root;
    const chain = [];
    while (true) {
      chain.unshift(d);
      const parent = resolve(d, '..');
      if (d === parent) break;
      d = parent;
    }
    for (const [i, component] of chain.entries()) {
      if (create && i >= chain.length - 2)
        await mkdir(component).catch((e) => {
          if (e.code !== 'EEXIST') throw e;
        });
      const stat = await lstat(component).catch((e) => {
        if (!create && component === root && e.code === 'ENOENT') return undefined;
        throw e;
      });
      if (!stat) return false;
      if (
        stat.isSymbolicLink() ||
        !stat.isDirectory() ||
        resolve(await realpath(component)).toLowerCase() !== component.toLowerCase()
      )
        throw Error('Unsafe ledger path');
    }
    return true;
  }
  async function exclusive(file: string, data: unknown) {
    const stream = await open(join(root, file), 'wx', 0o600);
    try {
      await stream.writeFile(JSON.stringify(data));
      await stream.sync();
    } finally {
      await stream.close();
    }
  }
  // Reservations survive failures. A missing or ambiguous receipt stops
  // the next plan, even if there would be room to pay for both attempts.
  async function inventory(locked: boolean) {
    const names = new Set(await readdir(root));
    if (locked) names.delete('.reserving');
    const entries: Reservation[] = [];
    let pending = false;
    for (const name of names) {
      const key = name.split('.')[0]!;
      if (
        !digestPattern.test(key) ||
        !names.has(key + '.reserve') ||
        !/^[a-f0-9]{64}\.(?:reserve|usage|[01]\.sent)$/.test(name) ||
        !(await lstat(join(root, name))).isFile()
      )
        throw Error('Invalid ledger member');
    }
    for (const name of names) {
      if (!name.endsWith('.reserve')) continue;
      const old: Reservation = JSON.parse(await readFile(join(root, name), 'utf8'));
      if (
        old.key + '.reserve' !== name ||
        !positive(old.amount) ||
        ![1, 2].includes(old.attempts) ||
        ![old.run, old.product, old.policy, old.plan, old.permission, old.payload_sha256].every(
          (d) => typeof d === 'string' && digestPattern.test(d),
        ) ||
        !positive(old.expires)
      )
        throw Error('Invalid reservation');
      entries.push(old);
      const receipt = old.key + '.usage';
      if (!names.has(receipt)) {
        pending = true;
        continue;
      }
      const usage = JSON.parse(await readFile(join(root, receipt), 'utf8'));
      const [event] = usage.events;
      if (
        usage.plan !== old.plan ||
        !Array.isArray(usage.events) ||
        usage.events.length !== 1 ||
        old.attempts !== 1 ||
        names.has(old.key + '.1.sent') ||
        !['review_only', 'review_with_rejections'].includes(event?.status) ||
        !positive(event.input_tokens) ||
        !validUsage(event.output_tokens) ||
        !positive(event.estimated_micro_usd) ||
        event.estimated_micro_usd > old.amount
      )
        pending = true;
    }
    return { entries, pending };
  }
  return {
    async status() {
      try {
        const { entries, pending } = (await directory(false))
          ? await inventory(false)
          : { entries: [], pending: false };
        const reserved = entries.reduce((n, e) => n + e.amount, 0);
        if (!Number.isSafeInteger(reserved) || reserved > pilotMaximum)
          throw Error('Invalid total');
        return {
          status: pending ? 'reconcile' : 'available',
          reserved_micro_usd: reserved,
          remaining_micro_usd: pending ? 0 : pilotMaximum - reserved,
          reservations: entries.length,
        };
      } catch {
        return { status: 'ledger_unavailable' };
      }
    },
    async reserve(entry, grant) {
      const lock = join(root, '.reserving');
      try {
        await directory();
        // Never delete another process's lock. A crash requires reconciliation.
        await mkdir(lock);
        try {
          let run = 0,
            product = 0,
            total = 0;
          const { entries, pending } = await inventory(true);
          for (const old of entries) {
            if (old.key === entry.key) return 'duplicate';
            total += old.amount;
            if (old.run !== entry.run) continue;
            if (old.policy !== entry.policy) return 'budget';
            run += old.amount;
            if (old.product === entry.product) product += old.amount;
          }
          if (
            total + entry.amount > Math.min(pilotMaximum, grant.credits_micro_usd) ||
            run + entry.amount > grant.run_micro_usd ||
            product + entry.amount > grant.product_micro_usd
          )
            return 'budget';
          if (pending) return 'ledger_unavailable';
          await exclusive(entry.key + '.reserve', entry);
          return 'ok';
        } finally {
          await rmdir(lock);
        }
      } catch {
        return 'ledger_unavailable';
      }
    },
    async finish(entry, events) {
      await directory();
      await exclusive(entry.key + '.usage', { plan: entry.plan, events });
    },
  };
}
const validUsage = (n: number) => Number.isSafeInteger(n) && n >= 0;
export interface InterpretationOutcome {
  status: string;
  usage: Usage[];
  reserved_micro_usd: number;
  review: ReturnType<typeof productReviewPlan>;
  replay?: LocalInterpretation;
}
export async function interpretWithProvider(
  p: ProductionIngestWorkflowResult,
  target: Excerpt,
  provider: InterpretationProvider,
  ledger: Ledger,
  grant?: Readonly<PilotGrant>,
): Promise<InterpretationOutcome> {
  const usage: Usage[] = [];
  let reserved_micro_usd = 0;
  function result(status: string, replay?: LocalInterpretation) {
    return {
      status,
      usage,
      reserved_micro_usd,
      review: productReviewPlan(p, replay ? { replay } : undefined),
      ...(replay ? { replay } : {}),
    };
  }
  if (grant?.enabled !== true) return result('disabled');
  try {
    const g = { ...grant };
    const capture = target.capture;
    const { request, plan, key, product, locators, plan_sha256, worst_micro_usd } =
      planInterpretation(p, { capture, locators: target.locators }, provider, g.output_token_limit);
    const expires = Date.parse(g.expires_utc);
    if (
      g.plan_sha256 !== plan_sha256 ||
      g.project_key_confirmed !== true ||
      g.included_only !== true ||
      g.pricing_confirmed !== true ||
      g.excerpt_permitted !== true ||
      typeof g.permission_receipt_sha256 !== 'string' ||
      !digestPattern.test(g.permission_receipt_sha256) ||
      !g.project.trim() ||
      !g.run.trim() ||
      !Number.isFinite(expires) ||
      expires <= Date.now() ||
      ![g.run_micro_usd, g.credits_micro_usd, g.product_micro_usd, g.input_token_budget].every(
        positive,
      ) ||
      !g.expires_utc.endsWith('Z') ||
      g.retries !== 0
    )
      return result('authorization_required');
    const attempts = 1;
    const amount = attempts * worst_micro_usd;
    if (
      plan.input_bound > g.input_token_budget ||
      amount > Math.min(g.run_micro_usd, g.credits_micro_usd, g.product_micro_usd, pilotMaximum)
    )
      return result('budget');
    if (!(await provider.available())) return result('unavailable');
    const entry: Reservation = {
      key,
      plan: plan_sha256,
      run: sha(g.run.trim()),
      product,
      amount,
      attempts,
      permission: g.permission_receipt_sha256,
      payload_sha256: sha(plan.payload),
      expires,
      policy: sha(
        JSON.stringify([
          g.project,
          g.run_micro_usd,
          g.product_micro_usd,
          g.credits_micro_usd,
          g.expires_utc,
        ]),
      ),
    };
    const reserved = await ledger.reserve(entry, g);
    if (reserved !== 'ok') return result(reserved);
    reserved_micro_usd = amount;
    let status = 'expired',
      replay: LocalInterpretation | undefined;
    dispatchOnce: {
      if (Date.now() >= expires) {
        status = 'expired';
        break dispatchOnce;
      }
      let reply: ProviderReply;
      try {
        reply = await provider.dispatch(plan, expires, { key, attempt: 0 });
      } catch {
        reply = { status: 'transport_failed' };
      }
      if (reply.status !== 'complete') {
        // Incomplete generations may still consume input and reasoning tokens.
        // Retain known usage even though their text cannot nominate anything.
        if (
          reply.status === 'incomplete' &&
          positive(reply.input_tokens ?? 0) &&
          validUsage(reply.output_tokens ?? -1) &&
          reply.input_tokens! <= plan.context &&
          reply.output_tokens! <= plan.output_limit
        ) {
          status = reply.status;
          usage.push({
            status,
            input_tokens: reply.input_tokens,
            output_tokens: reply.output_tokens,
            estimated_micro_usd: charge(plan, reply.input_tokens!, reply.output_tokens!),
          });
          break dispatchOnce;
        }
        status = [
          'unavailable',
          'credential_rejected',
          'rate_limited',
          'unsupported',
          'incomplete',
          'transport_failed',
        ].includes(reply.status)
          ? reply.status
          : 'transport_failed';
        usage.push({ status });
        break dispatchOnce;
      }
      const { input_tokens, output_tokens } = reply;
      if (
        !positive(input_tokens) ||
        !validUsage(output_tokens) ||
        input_tokens > plan.context ||
        output_tokens > plan.output_limit
      ) {
        status = 'invalid_usage';
        usage.push({ status });
        break dispatchOnce;
      }
      const event = {
        input_tokens,
        output_tokens,
        estimated_micro_usd: charge(plan, input_tokens, output_tokens),
      };
      status = 'invalid_response';
      if (input_tokens > g.input_token_budget) status = 'input_overrun';
      else if (Date.now() >= expires) status = 'expired';
      else if (typeof reply.text === 'string' && reply.text.length <= 32768) {
        try {
          const body = JSON.parse(reply.text);
          // Elide only whitespace outside strings. Normalize individual scalar tokens
          // before comparing the tree so duplicate fields cannot disappear at parse.
          const tokens = reply.text.match(
            /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}[\],:]/g,
          );
          if (
            !tokens ||
            tokens
              .map((t) => (/^[{}[\],:]$/.test(t) ? t : JSON.stringify(JSON.parse(t))))
              .join('') !== JSON.stringify(body)
          )
            throw Error('Ambiguous response');
          if (body && Array.isArray(body.suggestions) && Object.keys(body).length === 1) {
            const response = JSON.stringify({
              version: 'interpretation.v1',
              request_digest: request.digest,
              suggestions: body.suggestions,
            });
            const candidate = { kind: 'local-replay.v1', capture, locators, response } as const;
            const report = productReviewPlan(p, { replay: candidate }).interpretation;
            if (report && report.rejected.every((r) => r.index >= 0)) {
              status = report.rejected.length ? 'review_with_rejections' : 'review_only';
              replay = candidate;
            }
          }
        } catch {
          /* Malformed replies cannot replace the ordinary result. */
        }
      }
      usage.push({ ...event, status });
    }
    await ledger.finish(entry, usage);
    return result(status, replay);
  } catch {
    return result('unavailable');
  }
}
