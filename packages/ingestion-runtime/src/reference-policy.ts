// Source and planning assumptions: docs/REFERENCE_PREPARATION.md.
// Rates in nano-USD per token. Neither registration nor a planning ceiling
// authorizes any spend. The pilot and historical discovery keep their own book.
export const referencePolicy = 'research.standard.2026-12-28.v2';
export const researchMaximum = 25_000_000;
export const selected = {
  A: 'gpt-6.2-sol',
  B: 'gpt-6.3-astra',
  efforts: { A: 'high', B: 'high', C: 'xhigh' },
} as const;
export const longThreshold = 272_000;
export const capabilities = {
  'gpt-6.2-sol': {
    context: 1_050_000,
    maxInput: 922_000,
    maxOutput: 128000,
    efforts: ['high'],
    standard: [2000, 100, 2500, 5000, 10000],
    long: [4000, 200, 5000, 10000, 15000],
  },
  'gpt-6.3-astra': {
    context: 1_050_000,
    maxInput: 922_000,
    maxOutput: 128000,
    efforts: ['high', 'xhigh'],
    standard: [8000, 400, 10000, 20000, 40000],
    long: [16000, 800, 20000, 40000, 60000],
  },
} as const;
export function capability(model: string) {
  if (!Object.hasOwn(capabilities, model)) throw Error('Unsupported research model');
  return capabilities[model as keyof typeof capabilities];
}
// These limits constrain different quantities. Never price input using total
// context or let spare output capacity increase the input allowance.
export type TokenWindow = { maxInput: number; maxOutput: number; context: number };
export function fitsWindow(limits: TokenWindow, input: number, output: number) {
  return (
    [input, output, limits.maxInput, limits.maxOutput, limits.context].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    ) &&
    input <= limits.maxInput &&
    output <= limits.maxOutput &&
    input <= limits.context - output
  );
}
export function maximumInput(model: string, output: number) {
  return windowMaximum(capability(model), output);
}
export function windowMaximum(limits: TokenWindow, output: number) {
  const max = Math.min(limits.maxInput, limits.context - output);
  if (!fitsWindow(limits, max, output)) throw Error('Unsupported research allowance');
  return max;
}
// The counted option is a disclosed source of residual risk, never a meter.
// Pin the policy and permitted cache class independently of the model table.
export const countedPolicy = 'provider-counted.30m.v1';
export const defaultPaddingPercent = 10; // Owner's initial margin, not a confidence bound.
export function padding(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid input padding');
  return value;
}
export function countedExposure(
  model: string,
  input: number,
  output: number,
  percent = defaultPaddingPercent,
) {
  return paddedExposure(capability(model), input, output, percent);
}
type TokenRates = { standard: readonly number[]; long: readonly number[] };
export function paddedExposure(
  c: TokenWindow & TokenRates,
  input: number,
  output: number,
  percent: number,
) {
  if (!fitsWindow(c, input, output)) throw Error('Invalid count window');
  const maximum = windowMaximum(c, output);
  // Integer ceiling first. Cap only at the independent physical model limit.
  const padded = BigInt(input) * (100n + BigInt(padding(percent)));
  const tokens = Math.min(maximum, Number((padded + 99n) / 100n));
  const writes = (n: number) =>
    meteredCost(c, n, output, { reads: 0, shortWrites: n, extendedWrites: 0 });
  return {
    tokens,
    maximum,
    selected: writes(tokens),
    fallback: writes(maximum),
    observed: writes(input),
  };
}
// Keep price evaluation defined beyond the operational limits. An overrun
// must still be measured and quarantined by accounting, never discarded.
export type CacheCounts = { reads: number; shortWrites: number; extendedWrites: number };
export const uncached = { reads: 0, shortWrites: 0, extendedWrites: 0 };
export function researchCost(model: string, input: number, output: number, cache: CacheCounts) {
  return meteredCost(capability(model), input, output, cache);
}
export function meteredCost(caps: TokenRates, input: number, output: number, cache: CacheCounts) {
  const { reads, shortWrites, extendedWrites } = cache;
  const tokens = [
    input - reads - shortWrites - extendedWrites,
    reads,
    shortWrites,
    extendedWrites,
    output,
  ];
  if (![input, ...tokens].every((x) => Number.isSafeInteger(x) && x >= 0))
    throw Error('Inconsistent cache usage');
  // All inputs count toward the break, including billed cache reads. Every
  // token belongs to exactly one class. Reasoning is already part of output.
  const rates = input > longThreshold ? caps.long : caps.standard;
  const nano = tokens.reduce((sum, value, i) => sum + BigInt(value) * BigInt(rates[i]!), 0n);
  const result = Number((nano + 999n) / 1000n);
  if (!Number.isSafeInteger(result)) throw Error('Unrepresentable exposure');
  return result;
}
export function usageClasses(usage: {
  input_tokens: number;
  output_tokens: number;
  input_tokens_details?: {
    cached_tokens?: number;
    cache_write_tokens?: number;
    cache_write_tokens_details?: { ttl_30m_tokens?: number; ttl_12h_tokens?: number };
  };
  output_tokens_details?: { reasoning_tokens?: number };
}) {
  const i = usage.input_tokens_details,
    w = i?.cache_write_tokens_details;
  const [reads, writes, shortWrites, extendedWrites, reasoning] = [
    i?.cached_tokens,
    i?.cache_write_tokens,
    w?.ttl_30m_tokens,
    w?.ttl_12h_tokens,
    usage.output_tokens_details?.reasoning_tokens,
  ];
  if (
    reads == null ||
    shortWrites == null ||
    extendedWrites == null ||
    reasoning == null ||
    ![reads, writes, shortWrites, extendedWrites, reasoning].every(
      (x) => Number.isSafeInteger(x) && Number(x) >= 0,
    ) ||
    writes !== shortWrites + extendedWrites ||
    reads + writes > usage.input_tokens ||
    extendedWrites !== 0 ||
    reasoning > usage.output_tokens
  )
    throw Error('Missing or unexpected research meter');
  return { reads, shortWrites, extendedWrites };
}
export function sizing(pages: number, challenge: boolean, compact = false) {
  // V8 sensitivity envelope, including reasoning. Allow 32k visible,
  // above the observed 23,059 non-reasoning failure prefix on short
  // sheets. Double for multi-page tables. Challenges retain at least their original
  // reasoning space plus larger correction space. These are shared caps,
  // never a completeness promise or permission to shorten the inventory.
  if (compact) {
    const visible = pages > 8 ? 65536 : 32768;
    const reasoning = pages > 8 ? 32768 : 16384;
    return { visible, reasoning, limit: visible + reasoning };
  }
  // Preserve the original structured inventory space. Add planning space
  // for hidden output. These are sensitivity cases, not guaranteed splits.
  const manual = pages > 8;
  const visible = challenge ? (manual ? 12288 : 8192) : manual ? 18432 : 12288;
  const reasoning = challenge ? (manual ? 24576 : 16384) : visible;
  return { visible, reasoning, limit: visible + reasoning };
}
