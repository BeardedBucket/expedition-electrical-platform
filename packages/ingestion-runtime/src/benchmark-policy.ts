// Simulation only. Keep the four-arm tariff outside the two-model research
// allowlist, the persistent journal and every transport. See docs/BENCHMARK.md
// for Standard pricing, count limitations and the source of each model limit.
import { capabilities } from './reference-policy.js';

export const benchmarkPolicy = 'fictional.benchmark.standard.v1';
export const benchmarkMaximum = 10_000_000; // Proposed aggregate micro-USD.

// No separate published input limit on the two smaller models. For the
// strict financial bound, windowMaximum subtracts this request's full
// output allowance from context. The lower local count screen below must
// never stand in for an enforceable limit on the later generation.
const small = { context: 1_050_000, maxInput: 1_050_000, maxOutput: 128_000, efforts: ['high'] };
export const localCountMaximum = small.context - small.maxOutput;
export const benchmarkModels = {
  'gpt-6-luna': {
    ...small,
    standard: [100, 10, 125, 250, 500],
    long: [200, 20, 250, 500, 750],
  },
  'gpt-6.1-terra': {
    ...small,
    standard: [1000, 50, 1250, 2500, 5000],
    long: [2000, 100, 2500, 5000, 7500],
  },
  ...capabilities,
} as const;

export function benchmarkCapability(model: string) {
  if (!Object.hasOwn(benchmarkModels, model)) throw Error('Unsupported benchmark model');
  return benchmarkModels[model as keyof typeof benchmarkModels];
}
