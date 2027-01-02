import { isDeepStrictEqual } from 'node:util';
import { observationForm, observationInstructions } from '@expedition/ingestion';
import { sha } from './accounting.js';
import { benchmarkCapability, benchmarkPolicy, localCountMaximum } from './benchmark-policy.js';
import { uniqueResponse, type ProviderPlan } from './interpretation-provider.js';
import { capability, fitsWindow, referencePolicy, meteredCost } from './reference-policy.js';

// Responses input-token counting is a separate data disclosure. This module
// prepares bytes and verifies receipts. No network or authority.
// The documented count result carries neither a price lock nor a hard meter.
export const countEndpoint = 'https://api.openai.com/v1/responses/input_tokens';
const generationOnly = [
  'max_output_tokens',
  'prompt_cache_options',
  'service_tier',
  'store',
  'stream',
];
const counted = ['model', 'instructions', 'input', 'reasoning', 'text', 'truncation'];
const exact = (v: unknown, keys: string[]) =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const hash = (v: unknown) => sha(JSON.stringify(v));
export function countProjection(plan: ProviderPlan) {
  return project(plan, referencePolicy);
}
export function benchmarkCountProjection(plan: ProviderPlan) {
  return project(plan, benchmarkPolicy);
}
type Profile = typeof referencePolicy | typeof benchmarkPolicy;
function project(plan: ProviderPlan, policy: Profile) {
  const w = uniqueResponse(plan.payload);
  const benchmark = policy === benchmarkPolicy;
  const limits = benchmark ? benchmarkCapability(plan.model) : capability(plan.model);
  const first = w.input?.[0],
    pdf = first?.content?.[benchmark ? 0 : 1];
  if (
    plan.provider !== 'openai' ||
    plan.destination !== 'https://api.openai.com/v1/responses' ||
    plan.context !== limits.context ||
    plan.meter ||
    !fitsWindow(limits, plan.input_bound, plan.output_limit) ||
    !exact(w, [...counted, ...generationOnly]) ||
    w.model !== plan.model ||
    w.max_output_tokens !== plan.output_limit ||
    w.store !== false ||
    w.stream !== false ||
    w.service_tier !== 'default' ||
    w.truncation !== 'disabled' ||
    !exact(w.prompt_cache_options, ['mode', 'ttl']) ||
    w.prompt_cache_options.mode !== 'implicit' ||
    w.prompt_cache_options.ttl !== '30m' ||
    !exact(w.reasoning, benchmark ? ['effort'] : ['effort', 'context']) ||
    (!benchmark && w.reasoning.context !== 'all_turns') ||
    w.reasoning.effort !== 'high' ||
    !exact(w.text, ['format']) ||
    w.text.format?.type !== 'json_schema' ||
    w.text.format.strict !== true ||
    !w.text.format.schema ||
    typeof w.instructions !== 'string' ||
    !w.instructions.trim() ||
    !Array.isArray(w.input) ||
    first?.role !== 'user' ||
    !Array.isArray(first.content) ||
    (benchmark
      ? !exact(first, ['role', 'content']) ||
        w.input.length !== 1 ||
        first.content.length !== 1 ||
        !exact(w.text.format, ['type', 'name', 'strict', 'schema']) ||
        !isDeepStrictEqual(w.text.format.schema, observationForm('report')) ||
        w.instructions !== observationInstructions('benchmark') ||
        w.text.format.name !== 'published_observations' ||
        pdf?.filename !== 'publication.pdf'
      : first.content.length !== 2 || first.content[0]?.type !== 'input_text') ||
    !exact(pdf, ['type', 'detail', 'filename', 'file_data']) ||
    pdf.type !== 'input_file' ||
    pdf.detail !== 'high' ||
    typeof pdf.file_data !== 'string' ||
    !pdf.file_data.startsWith('data:application/pdf;base64,') ||
    !Buffer.from(pdf.file_data.split(',')[1], 'base64').subarray(0, 5).equals(Buffer.from('%PDF-'))
  )
    throw Error('Uncountable research request');
  // The generator validates the actual sealed prefix. Do not turn a planning
  // placeholder, partial replay or foreign message into a countable challenge.
  if (w.input.length !== 1) {
    const update = w.input.at(-2),
      last = w.input.at(-1);
    if (
      w.input.length < 5 ||
      !(limits.efforts as readonly string[]).includes('xhigh') ||
      !w.input
        .slice(1, -2)
        .every(
          (
            item: { type: string; encrypted_content?: string; role?: string; phase?: string },
            i: number,
          ) =>
            item.type === 'reasoning'
              ? !!item.encrypted_content
              : item.type === 'message' &&
                item.role === 'assistant' &&
                item.phase === (i === w.input.length - 4 ? 'final_answer' : 'commentary'),
        ) ||
      !w.input.slice(1, -2).some((item: { type: string }) => item.type === 'reasoning') ||
      w.input.at(-3)?.phase !== 'final_answer' ||
      update?.type !== 'configuration_update' ||
      update.reasoning?.effort !== 'xhigh' ||
      update.text?.format?.strict !== true ||
      update.text.format.type !== 'json_schema' ||
      last?.role !== 'user' ||
      typeof last.content !== 'string'
    )
      throw Error('Unsealed challenge cannot be counted');
  }
  const payload = JSON.stringify(Object.fromEntries(counted.map((k) => [k, w[k]])));
  const binding = {
    endpoint: countEndpoint,
    method: 'POST',
    model: plan.model,
    policy,
    generation_sha256: sha(plan.payload),
    count_sha256: sha(payload),
    output: plan.output_limit,
    omitted: generationOnly.slice(),
    bytes: Buffer.byteLength(payload),
  };
  return { payload, binding };
}

export type CountScope = { grant: string; task: string; start: number; expires: number };
export function countReceipt(
  plan: ProviderPlan,
  scope: CountScope,
  raw: string,
  at: number,
  channel: 'simulation' | 'included' | 'intercepted',
) {
  return observed(plan, scope, raw, at, channel, referencePolicy);
}
// A separate entry point prevents a benchmark count from requesting a
// real channel, or a reference grant from silently acquiring new models.
export function simulatedBenchmarkCount(
  plan: ProviderPlan,
  scope: CountScope,
  raw: string,
  at: number,
) {
  return observed(plan, scope, raw, at, 'simulation', benchmarkPolicy);
}
function observed(
  plan: ProviderPlan,
  scope: CountScope,
  raw: string,
  at: number,
  channel: 'simulation' | 'included' | 'intercepted',
  policy: Profile,
) {
  const { binding } = project(plan, policy);
  const benchmark = policy === benchmarkPolicy;
  const limits = benchmark ? benchmarkCapability(plan.model) : capability(plan.model);
  const body = uniqueResponse(raw),
    input = body.input_tokens;
  if (
    !exact(body, ['object', 'input_tokens']) ||
    body.object !== 'response.input_tokens' ||
    !fitsWindow(limits, input, plan.output_limit) ||
    (benchmark && input > localCountMaximum) ||
    ![scope.grant, scope.task].every((k) => /^[a-f0-9]{64}$/.test(k)) ||
    ![scope.start, scope.expires, at].every(Number.isSafeInteger) ||
    scope.start > at ||
    at >= scope.expires
  )
    throw Error('Unusable count or stale scope');
  const value = {
    simulation: channel !== 'included',
    ...(channel === 'simulation' ? {} : { channel }),
    scope: { ...scope },
    binding,
    raw,
    at,
    input,
    // Sensitivity at the observed volume only. Never supply this to exposure().
    allWrites: meteredCost(limits, input, plan.output_limit, {
      reads: 0,
      shortWrites: input,
      extendedWrites: 0,
    }),
  };
  return { ...value, digest: hash(value) };
}
export function simulatedCount(plan: ProviderPlan, scope: CountScope, raw: string, at: number) {
  return countReceipt(plan, scope, raw, at, 'simulation');
}
export type CountReceipt = ReturnType<typeof countReceipt>;
export function verifyCount(
  plan: ProviderPlan,
  scope: CountScope,
  receipt: CountReceipt,
  now: number,
  channel: 'simulation' | 'included' | 'intercepted' = 'simulation',
) {
  const expected = countReceipt(plan, scope, receipt.raw, receipt.at, channel);
  return verify(scope, receipt, now, expected);
}
export function verifyBenchmarkCount(
  plan: ProviderPlan,
  scope: CountScope,
  receipt: CountReceipt,
  now: number,
) {
  return verify(scope, receipt, now, simulatedBenchmarkCount(plan, scope, receipt.raw, receipt.at));
}
function verify(scope: CountScope, receipt: CountReceipt, now: number, expected: CountReceipt) {
  if (
    !Number.isSafeInteger(now) ||
    receipt.at > now ||
    now >= scope.expires ||
    hash(receipt) !== hash(expected)
  )
    throw Error('Count does not bind this generation');
  return expected;
}
