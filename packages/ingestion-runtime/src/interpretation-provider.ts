import type { FundingCheck } from './incremental-budget.js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import {
  charge,
  sha,
  exposure,
  makeReservation,
  binding,
  pilotMaximum,
  type Meter,
  type UsageProof,
} from './accounting.js';
import type { Ledger, Ticket } from './accounting-journal.js';
export { filePilotLedger, type Ledger } from './accounting-journal.js';
export { sha } from './accounting.js';
import {
  prepareInterpretationRequest,
  observationForm,
  productReviewPlan,
  type ProductionIngestWorkflowResult,
  type InterpretationRequest,
  type LocalInterpretation,
} from '@expedition/ingestion';

// Check the exact generated wire before the existing source, ownership
// and engineering checks. A readable envelope cannot grant eligibility.
const excerptResponse = new Ajv2020({ strict: true }).compile(observationForm('excerpt'));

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
  request_micro_usd?: number;
  period_micro_usd?: number;
  lifetime_micro_usd?: number;
  product_micro_usd: number;
  input_token_budget: number;
  output_token_limit: number;
  retries: number;
}
export type ProviderReply = {
  receipt?: UsageProof & Pick<Ticket, 'transaction' | 'attempt'> & { payload_sha256: string };
} & (
  | { status: 'incomplete'; input_tokens?: number; output_tokens?: number }
  | { status: 'complete'; text: string; input_tokens: number; output_tokens: number }
  | {
      status:
        'unavailable' | 'credential_rejected' | 'rate_limited' | 'unsupported' | 'transport_failed';
    }
);
export type ProviderPlan = {
  provider: string;
  meter?: Meter;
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
  dispatch(plan: ProviderPlan, expires: number, ticket: Ticket): Promise<ProviderReply>;
}
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const digestPattern = /^[0-9a-f]{64}$/;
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
  const plan = structuredClone(provider.plan(structuredClone(request.input), outputLimit));
  if (
    ![plan.context, plan.input_rate, plan.output_rate, plan.input_bound].every(positive) ||
    plan.output_limit !== outputLimit ||
    plan.input_bound + outputLimit > plan.context
  )
    throw Error('Unsupported provider limits');
  const quote = exposure(plan);
  const worst = quote.amount;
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
  return { request, plan, plan_sha256, key, product, worst_micro_usd: worst, quote, locators };
}
type Usage = {
  status: string;
  input_tokens?: number;
  output_tokens?: number;
  estimated_micro_usd?: number;
};
const validUsage = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function uniqueResponse(text: string) {
  const body = JSON.parse(text);
  // Elide only whitespace outside strings. Normalize individual scalar tokens
  // before comparing the tree so duplicate fields cannot disappear at parse.
  const tokens = text.match(
    /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}[\],:]/g,
  );
  if (
    !tokens ||
    tokens.map((t) => (/^[{}[\],:]$/.test(t) ? t : JSON.stringify(JSON.parse(t)))).join('') !==
      JSON.stringify(body)
  )
    throw Error('Ambiguous response');
  return body;
}
export interface InterpretationOutcome {
  status: string;
  usage: Usage[];
  accounting?: string;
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
  currentFunds?: FundingCheck,
): Promise<InterpretationOutcome> {
  const usage: Usage[] = [];
  let reserved_micro_usd = 0;
  let accounting: string | undefined;
  function result(status: string, replay?: LocalInterpretation) {
    return {
      status,
      usage,
      reserved_micro_usd,
      ...(accounting ? { accounting } : {}),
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
      [g.request_micro_usd, g.period_micro_usd, g.lifetime_micro_usd].some(
        (x) => x !== undefined && !positive(x),
      ) ||
      g.retries !== 0
    )
      return result('authorization_required');
    const attempts = 1;
    const amount = attempts * worst_micro_usd;
    if (
      plan.input_bound > g.input_token_budget ||
      amount >
        Math.min(
          g.run_micro_usd,
          g.credits_micro_usd,
          g.product_micro_usd,
          g.period_micro_usd ?? pilotMaximum,
          g.lifetime_micro_usd ?? pilotMaximum,
          g.request_micro_usd ?? pilotMaximum,
          pilotMaximum,
        )
    )
      return result('budget');
    if (!(await provider.available())) return result('unavailable');
    // A static historical grant has a cumulative credit allotment. A
    // trusted balance callback is different: the provider has already
    // deducted the settled prefix. The callback cannot widen the grant.
    const entry = makeReservation(
      plan,
      key,
      product,
      currentFunds ? { ...g, credits_micro_usd: pilotMaximum } : g,
      Date.now(),
    );
    const check: FundingCheck | undefined = currentFunds
      ? async (cp) => {
          const e = await currentFunds(cp);
          return {
            ...e,
            authorization: Math.min(e.authorization, g.run_micro_usd),
            until: Math.min(e.until, entry.expires),
            funds: { ...e.funds, available: Math.min(e.funds.available, g.credits_micro_usd) },
          };
        }
      : undefined;
    if (check) entry.incremental = true;
    const reserved = await ledger.reserve(entry, check);
    if (reserved !== 'ok') return result(reserved);
    reserved_micro_usd = amount;
    const ticket = await ledger.begin(entry, check);
    if (typeof ticket === 'string') {
      // Cancellation can win only if the dispatch event never committed.
      // A competing ticket permanently forecloses this release.
      if (ticket === 'expired') await ledger.append({ ...binding(entry), kind: 'cancel' });
      return result(ticket);
    }
    let status = 'expired',
      replay: LocalInterpretation | undefined;
    let reply: ProviderReply;
    try {
      // Recheck after the asynchronous atomic claim. The transport has
      // its own final expiry gate immediately before communication.
      reply =
        Date.now() >= entry.expires
          ? { status: 'unavailable' }
          : await provider.dispatch(structuredClone(plan), entry.expires, structuredClone(ticket));
    } catch {
      reply = { status: 'transport_failed' };
    }
    // Account first. The operation paid for provider work, not for a
    // positive engineering disposition. Invalid or missing proof is a hold.
    const proof = reply.receipt;
    if (
      proof &&
      proof.transaction === binding(entry).transaction &&
      proof.attempt === 0 &&
      proof.payload_sha256 === entry.payload_sha256 &&
      (reply.status === 'complete' || reply.status === 'incomplete') &&
      positive(reply.input_tokens ?? 0) &&
      validUsage(reply.output_tokens ?? -1)
    ) {
      accounting = await ledger.append({
        ...binding(entry),
        kind: 'usage',
        response_sha256: proof.response_sha256,
        provider_id_sha256: proof.provider_id_sha256,
        input_tokens: reply.input_tokens!,
        output_tokens: reply.output_tokens!,
      });
    }
    if (accounting !== 'ok') {
      await ledger.append({ ...binding(entry), kind: 'uncertain' });
      accounting = accounting ?? 'unconfirmed';
    }
    dispatchOnce: {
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
      if (input_tokens > Math.min(g.input_token_budget, entry.input_limit))
        status = 'input_overrun';
      else if (accounting !== 'ok') status = 'unconfirmed_usage';
      else if (Date.now() >= entry.expires) status = 'expired';
      else if (typeof reply.text === 'string' && reply.text.length <= 32768) {
        try {
          const body = uniqueResponse(reply.text);
          if (body && Array.isArray(body.suggestions) && excerptResponse(body)) {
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
    return result(status, replay);
  } catch {
    return result('unavailable');
  }
}
