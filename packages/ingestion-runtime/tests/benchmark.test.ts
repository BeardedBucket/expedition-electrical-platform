import { it, expect } from 'vitest';
import { observationForm, observationInstructions } from '@expedition/ingestion';
import { recordProof } from '../../../scripts/architecture-proof.js';
import {
  AccountingBook,
  binding,
  priceCount,
  sha,
  simulatedBenchmarkReservation,
  type Reservation,
} from '../src/accounting.js';
import { benchmarkCapability, benchmarkPolicy } from '../src/benchmark-policy.js';
import { defaultAdvisory } from '../src/incremental-budget.js';
import {
  benchmarkCountProjection,
  countProjection,
  simulatedBenchmarkCount,
  verifyBenchmarkCount,
} from '../src/reference-count.js';
import { referencePolicy, windowMaximum } from '../src/reference-policy.js';

const fingerprint = (v: unknown) => sha(JSON.stringify(v));
const cap = 10_000_000;
const modelIds = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra'];
const grant = fingerprint(['fictional', modelIds, cap]);
function prepare(model: string) {
  const rates = benchmarkCapability(model);
  const body = {
    model,
    store: false,
    stream: false,
    service_tier: 'default',
    truncation: 'disabled',
    max_output_tokens: 49152,
    prompt_cache_options: { mode: 'implicit', ttl: '30m' },
    reasoning: { effort: 'high' },
    instructions: observationInstructions('benchmark'),
    input: [
      {
        role: 'user',
        content: [
          {
            type: 'input_file',
            filename: 'publication.pdf',
            detail: 'high',
            file_data:
              'data:application/pdf;base64,' + Buffer.from('%PDF- Fictional A').toString('base64'),
          },
        ],
      },
    ],
    text: {
      format: {
        type: 'json_schema',
        name: 'published_observations',
        strict: true,
        schema: observationForm('report'),
      },
    },
  };
  const wire = {
    provider: 'openai',
    destination: 'https://api.openai.com/v1/responses',
    input_bound: 10000,
    output_limit: body.max_output_tokens,
    input_rate: rates.long[2],
    output_rate: rates.long[4],
    context: rates.context,
    model,
    payload: JSON.stringify(body),
  };
  const projection = benchmarkCountProjection(wire);
  const key = sha(wire.payload);
  const scope = { grant, task: key, start: 1, expires: 12 };
  const count = (n: number) =>
    simulatedBenchmarkCount(
      wire,
      scope,
      JSON.stringify({ object: 'response.input_tokens', input_tokens: n }),
      2,
    );
  const receipt = count(10000);
  const risk = priceCount(receipt, 10);
  function reserve(counted: boolean) {
    return simulatedBenchmarkReservation(
      wire,
      key,
      sha('fictional'),
      {
        project: 'offline',
        run: grant,
        plan_sha256: key,
        permission_receipt_sha256: fingerprint([
          grant,
          key,
          ...(counted ? [receipt.digest, risk.policy, 10, risk.tariff] : []),
        ]),
        expires_utc: new Date(scope.expires).toISOString(),
        product_micro_usd: cap,
        run_micro_usd: cap,
        credits_micro_usd: cap,
        lifetime_micro_usd: cap,
        period_micro_usd: cap,
        request_micro_usd: cap,
        input_token_budget: windowMaximum(rates, wire.output_limit),
      },
      2,
      counted ? risk : undefined,
    );
  }
  return {
    body,
    wire,
    scope,
    projection,
    count,
    receipt,
    entry: reserve(true),
    fallback: reserve(false),
  };
}

function hold(book: AccountingBook, entry: Reservation, available = cap) {
  return {
    kind: 'reserve' as const,
    entry,
    time: 3,
    funding: {
      authorization: cap,
      receipt: grant,
      until: 12,
      advisoryPercent: defaultAdvisory,
      funds: {
        period: 'test',
        starts: 1,
        ends: 13,
        asOf: 2,
        expires: 12,
        available,
        reflected: fingerprint(book.report()),
      },
    },
  };
}

it('binds each benchmark count and resumes only after settlement [benchmark]', ({ task }) => {
  const rows = modelIds.map(prepare);
  const [a, , , d] = rows;
  const { entry, fallback } = d!;
  for (const r of rows) {
    expect(() => countProjection(r.wire)).toThrow();
    expect(JSON.parse(r.projection.payload)).toEqual({
      instructions: r.body.instructions,
      input: r.body.input,
      text: r.body.text,
      reasoning: r.body.reasoning,
      model: r.body.model,
      truncation: 'disabled',
    });
    expect(verifyBenchmarkCount(r.wire, r.scope, r.receipt, 3)).toEqual(r.receipt);
    expect(() => verifyBenchmarkCount(r.wire, r.scope, r.receipt, 12)).toThrow();
    expect(() =>
      verifyBenchmarkCount(r.wire, r.scope, d!.receipt === r.receipt ? a!.receipt : d!.receipt, 3),
    ).toThrow();
    for (const patch of [
      { tools: [] },
      { instructions: 'different instructions' },
      { prompt_cache_options: { mode: 'implicit', ttl: '12h' } },
      { input: [] },
      { text: { format: { ...r.body.text.format, schema: {} } } },
    ])
      expect(() =>
        benchmarkCountProjection({ ...r.wire, payload: JSON.stringify({ ...r.body, ...patch }) }),
      ).toThrow();
    const changed = {
      ...r.wire,
      payload: r.wire.payload.replace(
        Buffer.from('%PDF- Fictional A').toString('base64'),
        Buffer.from('%PDF- Fictional B').toString('base64'),
      ),
    };
    expect(() => verifyBenchmarkCount(changed, r.scope, r.receipt, 3)).toThrow();
    expect(() => r.count(922001)).toThrow();
  }
  expect(priceCount(d!.count(272000), 0).selected).toBe(4686080);
  expect(priceCount(d!.count(272001), 0).selected).toBe(8389140);
  expect(priceCount(d!.count(250000), 10).selected).toBe(8449120);
  const fresh = () => new AccountingBook(benchmarkPolicy);
  const book = fresh();
  const strictAstra = book.apply(hold(book, fallback));
  for (const foreign of [new AccountingBook(), new AccountingBook(referencePolicy)])
    expect(foreign.apply(hold(foreign, entry))).toBe('budget');
  expect(
    book.apply(hold(book, { ...entry, research: { ...entry.research!, channel: 'included' } })),
  ).toBe('budget');
  expect(book.apply(hold(book, { ...entry, permission: sha('substituted') }))).toBe('budget');
  expect(book.apply(hold(book, entry, entry.amount - 1))).toBe('budget');
  const reserved = hold(book, entry);
  expect(book.apply(reserved)).toBe('ok');
  const claim = {
    kind: 'dispatch' as const,
    ...binding(entry),
    time: 3,
    nonce_sha256: sha('claim'),
    funding: hold(book, entry).funding,
  };
  expect(book.apply({ ...claim, time: 12 })).toBe('expired');
  expect(book.apply({ ...claim, funding: hold(book, entry, 0).funding })).toBe('budget');
  expect(book.apply(claim)).toBe('ok');
  const lost = { kind: 'uncertain' as const, ...binding(entry) };
  expect(book.apply(lost)).toBe('ok');
  const outstanding = book.apply(hold(book, a!.entry));
  const clone = fresh();
  for (const row of [reserved, claim, lost]) expect(clone.apply(structuredClone(row))).toBe('ok');
  expect(clone.report()).toEqual(book.report());
  expect(clone.apply(claim)).toBe('duplicate');
  const meter = {
    kind: 'usage' as const,
    ...binding(entry),
    provider_id_sha256: sha('reply'),
    response_sha256: sha('body'),
    input_tokens: 10000,
    output_tokens: 10000,
    cache: { reads: 0, shortWrites: 10000, extendedWrites: 0 },
  };
  expect(() => book.apply({ ...meter, cache: undefined })).toThrow();
  expect(book.report().held_micro_usd).toBe(2076080);
  const disputed = book.apply({ ...meter, input_tokens: 10001 });
  expect(book.apply(hold(book, a!.entry))).toBe('ledger_unavailable');
  expect(clone.apply(meter)).toBe('ok');
  expect(clone.apply(meter)).toBe('duplicate');
  expect(clone.report().recognized_micro_usd).toBe(500000);
  const resumed = clone.apply(hold(clone, a!.entry, cap - 500000));
  const observed = {
    selected: rows.map((r) => r.entry.amount),
    strict: rows.map((r) => r.fallback.amount),
    strictAstra,
    outstanding,
    resumed,
    disputed,
    authority: clone.report().authorized_micro_usd,
  };
  recordProof(
    task,
    'benchmark',
    Object.entries(observed).map(([id, result]) => ({
      id,
      result,
      scenario: 'intercepted',
      evidence: [fingerprint(rows.map((r) => r.receipt)), fingerprint(clone.report()), id],
    })),
  );
});
