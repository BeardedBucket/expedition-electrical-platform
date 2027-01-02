// Intercepted execution only. Use the same count projection, risk policy,
// reservation, financial reducer and settlement rules as the application.
// No journal, account lookup, worker, transmission or live mode.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  AccountingBook,
  binding,
  charge,
  priceCount,
  sha,
  simulatedBenchmarkReservation,
} from '../packages/ingestion-runtime/dist/accounting.js';
import {
  benchmarkPolicy,
  benchmarkCapability,
  benchmarkMaximum as cap,
  localCountMaximum,
} from '../packages/ingestion-runtime/dist/benchmark-policy.js';
import { defaultAdvisory } from '../packages/ingestion-runtime/dist/incremental-budget.js';
import {
  benchmarkCountProjection,
  simulatedBenchmarkCount,
  verifyBenchmarkCount,
} from '../packages/ingestion-runtime/dist/reference-count.js';
import {
  defaultPaddingPercent,
  longThreshold,
  paddedExposure,
  referencePolicy,
  sizing,
  usageClasses,
  windowMaximum,
} from '../packages/ingestion-runtime/dist/reference-policy.js';

const input = JSON.parse(readFileSync(0, 'utf8'));
const hash = (o) => sha(JSON.stringify(o));

// Each planning curve is specified independently. No partial tariff receives
// a price. Floors and ceilings here describe scenarios, never funding evidence.
function quote(s, prices) {
  if (!prices) return null;
  const quantity = (n, out, write) => {
    const tier = n > prices.threshold ? prices.long : prices.short;
    return charge(
      {
        input_rate: write ? Math.max(tier.input, tier.write) : tier.input,
        output_rate: tier.output,
      },
      n,
      out,
    );
  };
  const limit = Math.min(prices.max_input, prices.context - s.output.limit);
  const expected = s.visible + s.reasoning;
  if (limit < s.input || s.output.limit > prices.max_output || expected > s.output.limit)
    throw Error('Proposed window cannot accommodate rehearsal');
  return {
    expected: quantity(s.input, expected, false),
    expected_all_writes: quantity(s.input, expected, true),
    output_cap_at_estimated_input: quantity(s.input, s.output.limit, true),
    maximum_input: limit,
    peak: quantity(limit, s.output.limit, true),
  };
}

// Check the dated snapshot against the pinned schedule before using it.
// The historical "write" column is 12h. Preserve that stress comparator,
// while reserving only the maximum applicable class on an implicit 30m wire.
function prepare(t) {
  const c = benchmarkCapability(t.model);
  const tier = (rates) => ({ input: rates[0], write: rates[3], output: rates[4] });
  if (t.price)
    assert.deepEqual(
      t.price,
      {
        id: t.model,
        short: tier(c.standard),
        long: tier(c.long),
        threshold: longThreshold,
        context: c.context,
        max_output: c.maxOutput,
        max_input: localCountMaximum,
      },
      'Revalidate changed benchmark terms',
    );
  const wire = {
    provider: 'openai',
    destination: 'https://api.openai.com/v1/responses',
    model: t.model,
    payload: input.requests[t.key],
    context: c.context,
    input_bound: t.input,
    output_limit: t.output.limit,
    input_rate: c.long[2],
    output_rate: c.long[4],
  };
  assert.equal(sha(wire.payload), t.key);
  const count = benchmarkCountProjection(wire);
  const document = JSON.parse(count.payload).input[0].content[0].file_data;
  assert.equal(sha(Buffer.from(document.split(',')[1], 'base64')), t.pdf_sha256);
  return { t, wire, count, c };
}

// Synthetic integer times bracket consent, count, reserve, dispatch and
// exclusive expiry. The journal orders same-tick events. They are deliberately unrelated to wall time.
const start = 1,
  observed = 2,
  reserveAt = 3,
  sendAt = 3,
  expires = 5;
function funding(book, available) {
  const report = book.report(),
    reflected = hash(report);
  return {
    funds: {
      period: 'fictional',
      starts: start,
      ends: expires,
      asOf: observed,
      expires,
      available: available ?? cap - report.recognized_micro_usd,
      reflected,
    },
    receipt: hash(['simulation', reflected]),
    until: expires,
    authorization: cap,
    advisoryPercent: defaultAdvisory,
  };
}

function request(row, grant, receipt) {
  const { t, wire, c } = row;
  const risk = receipt && priceCount(receipt, defaultPaddingPercent);
  return simulatedBenchmarkReservation(
    wire,
    t.key,
    t.pdf_sha256,
    {
      project: 'simulation',
      run: grant,
      plan_sha256: t.key,
      permission_receipt_sha256: hash([
        grant,
        t.key,
        ...(risk ? [receipt.digest, risk.policy, risk.percent, risk.tariff] : []),
      ]),
      expires_utc: new Date(expires).toISOString(),
      product_micro_usd: cap,
      lifetime_micro_usd: cap,
      period_micro_usd: cap,
      run_micro_usd: cap,
      request_micro_usd: cap,
      credits_micro_usd: cap,
      input_token_budget: windowMaximum(c, wire.output_limit),
    },
    observed,
    risk,
  );
}

const counted = (wire, scope, n) =>
  simulatedBenchmarkCount(
    wire,
    scope,
    JSON.stringify({ object: 'response.input_tokens', input_tokens: n }),
    observed,
  );
const reserve = (book, entry) => ({
  kind: 'reserve',
  entry,
  funding: funding(book),
  time: reserveAt,
});
const dispatch = (book, entry) => ({
  kind: 'dispatch',
  ...binding(entry),
  funding: funding(book),
  nonce_sha256: hash(['claim', entry.plan]),
  time: sendAt,
});

function usage(entry, n, output, reasoning, mode) {
  const details = {
    input_tokens: n,
    output_tokens: output,
    input_tokens_details: {
      cached_tokens: mode === 'reads' ? n : 0,
      cache_write_tokens: mode === 'writes' ? n : 0,
      cache_write_tokens_details: { ttl_30m_tokens: mode === 'writes' ? n : 0, ttl_12h_tokens: 0 },
    },
    output_tokens_details: { reasoning_tokens: reasoning },
  };
  return {
    kind: 'usage',
    ...binding(entry),
    response_sha256: hash([entry.plan, details]),
    provider_id_sha256: hash(['simulated', entry.plan]),
    input_tokens: n,
    output_tokens: output,
    cache: usageClasses(details),
  };
}

// Reopen the same saved event prefix in a fresh reducer. A response lost
// before persistence must leave its exact hold outstanding, not mint a retry.
function replay(raw) {
  const book = new AccountingBook(benchmarkPolicy);
  for (const event of JSON.parse(raw)) assert.equal(book.apply(event), 'ok');
  return book;
}
function reopen(prefix, expected) {
  const book = replay(JSON.stringify(prefix));
  assert.deepEqual(book.report(), expected.report());
  return book;
}

function exercise(rows, mode) {
  const strict = mode === 'strict';
  const scope = {
    profile: benchmarkPolicy,
    version: input.version,
    start,
    expires,
    cap,
    countedRisk: strict ? null : { percent: defaultPaddingPercent, retention: '30m' },
    schedule: rows.map(({ t, count, c }) => ({
      request: t.key,
      count: strict ? null : count.binding.count_sha256,
      limits: c,
    })),
  };
  const grant = hash(scope);
  let book = new AccountingBook(benchmarkPolicy);
  const events = [],
    prefix = [];
  const commit = (event) => {
    assert.equal(book.apply(event), 'ok');
    prefix.push(event);
  };
  for (const row of rows) {
    const { t, wire, c } = row,
      key = t.key;
    if (!t.price) {
      events.push({ key, stop: 'tariff_or_limits_unknown' });
      continue;
    }
    const provisional = request(row, grant);
    // The cheapest valid counted request is only a pre-disclosure screen.
    // Neither that floor nor a local byte estimate may enter a reservation.
    const floor = strict
      ? provisional.amount
      : paddedExposure(c, 1, wire.output_limit, defaultPaddingPercent).selected;
    const early = book.position({ ...provisional, amount: floor }, funding(book), reserveAt);
    if (early.reason) {
      events.push({
        key,
        stop: early.reason,
        stage: strict ? 'strict' : 'before_count',
        maximum: floor,
        shortfall: early.shortfall,
      });
      continue;
    }
    const n = mode === 'double_image' ? t.double_image_input : t.input;
    const countScope = { grant, task: key, start, expires };
    const receipt = strict ? null : counted(wire, countScope, n);
    if (receipt) verifyBenchmarkCount(wire, countScope, receipt, reserveAt);
    const entry = request(row, grant, receipt);
    const gate = book.position(entry, funding(book), reserveAt);
    const details = {
      key,
      maximum: entry.amount,
      strictMaximum: provisional.amount,
      count: receipt?.input,
      padded: entry.research.risk?.tokens,
      receipt: receipt?.digest,
      before: book.report().committed_micro_usd,
    };
    if (gate.reason) {
      assert.equal(book.apply(reserve(book, entry)), 'budget');
      events.push({
        ...details,
        stop: gate.reason,
        stage: 'after_count',
        shortfall: gate.shortfall,
      });
      continue;
    }
    commit(reserve(book, entry));
    if (receipt) verifyBenchmarkCount(wire, countScope, receipt, sendAt);
    const claim = dispatch(book, entry);
    commit(claim);
    if (mode === 'baseline') {
      commit({ kind: 'uncertain', ...binding(entry) });
      book = reopen(prefix, book);
      assert.equal(book.report().held_micro_usd, entry.amount);
      assert.equal(book.apply(claim), 'duplicate');
    }
    // Even an incomplete output is chargeable. Full-cap rows are a stress
    // test, not evidence of a successful reading or permission for repair.
    const full = mode === 'full_cap';
    const output = full ? wire.output_limit : t.visible + t.reasoning;
    const reasoning = full ? t.output.reasoning : t.reasoning;
    const meter = usage(entry, n, output, reasoning, full ? 'writes' : mode);
    commit(meter);
    assert.equal(book.apply(meter), 'duplicate');
    assert.equal(book.apply(reserve(book, entry)), 'duplicate');
    events.push({
      ...details,
      output,
      reasoning,
      outcome: full ? 'incomplete' : 'simulated_usage',
      simulatedSettlement: book.report().recognized_micro_usd - details.before,
      released: entry.amount - (book.report().recognized_micro_usd - details.before),
      checkpoint: hash(book.report()),
    });
  }
  const report = reopen(prefix, book).report();
  assert(report.committed_micro_usd <= cap && !report.unresolved);
  const completed = events.filter((e) => !e.stop).map((e) => e.key);
  return {
    simulation: true,
    mode,
    grant,
    scope: mode === 'baseline' ? JSON.stringify(scope) : undefined,
    state: {
      completed,
      spent: report.recognized_micro_usd,
      held: report.held_micro_usd,
      pending: null,
    },
    settled: completed.length,
    skipped: events.length - completed.length,
    incomplete: events.filter((e) => e.outcome === 'incomplete').length,
    greatestCommitment: Math.max(
      0,
      ...events.filter((e) => !e.stop).map((e) => e.before + e.maximum),
    ),
    events,
    // Outer Python receipts sort object keys. Preserve the exact JS bytes
    // for replay because the shared transaction hashes bind insertion order.
    history: mode === 'baseline' ? JSON.stringify(prefix) : undefined,
    history_sha256: mode === 'baseline' ? hash(prefix) : undefined,
    final: hash(report),
    liveAuthority: 0,
    proposedCap: cap,
  };
}

// Independent branches from the first affordable pair. Each branch uses
// intercepted usage only. Never mark a missing or disputed attempt complete.
function controls(rows, grant) {
  const [first, peer] = rows
    .filter((r) => r.t.price)
    .map((row) => {
      const scope = { grant, task: row.t.key, start, expires };
      const receipt = counted(row.wire, scope, row.t.input);
      return { ...row, scope, receipt, entry: request(row, grant, receipt) };
    })
    .filter((row) => row.entry.amount <= cap / 2);
  if (!peer) return { unavailable: 'Two independently affordable priced requests required' };
  const { entry, wire, t, scope, receipt } = first;
  const original = new AccountingBook(benchmarkPolicy);
  const hold = { ...reserve(original, entry), funding: funding(original, entry.amount) };
  assert.equal(new AccountingBook().apply(hold), 'budget');
  assert.equal(new AccountingBook(referencePolicy).apply(hold), 'budget');
  assert.throws(() => verifyBenchmarkCount(peer.wire, scope, receipt, sendAt));
  assert.throws(() => verifyBenchmarkCount(wire, scope, receipt, expires));
  assert.equal(original.apply({ ...hold, funding: funding(original, entry.amount - 1) }), 'budget');
  assert.equal(original.apply(hold), 'ok');
  const claim = dispatch(original, entry);
  const pending = reopen([hold], original);
  assert.equal(pending.apply({ ...claim, time: expires }), 'expired');
  assert.equal(pending.apply({ ...claim, funding: funding(pending, 0) }), 'budget');
  assert.equal(pending.apply({ kind: 'cancel', ...binding(entry) }), 'ok');
  assert.equal(pending.report().held_micro_usd, 0);
  assert.equal(original.apply(claim), 'ok');
  const unknown = { kind: 'uncertain', ...binding(entry) };
  assert.equal(original.apply(unknown), 'ok');
  const restore = () => reopen([hold, claim, unknown], original);
  const after = (book) => book.apply(reserve(book, peer.entry));
  const interrupted = restore();
  assert.equal(after(interrupted), 'ledger_unavailable');
  assert.equal(interrupted.apply(claim), 'duplicate');
  const settlement = usage(entry, t.input, t.visible + t.reasoning, t.reasoning, 'writes');
  assert.equal(interrupted.apply({ ...settlement, transaction: peer.t.key }), 'invalid_receipt');
  assert.throws(() => interrupted.apply({ ...settlement, cache: undefined }));
  assert.throws(() =>
    interrupted.apply({ ...settlement, cache: { ...settlement.cache, extendedWrites: 1 } }),
  );
  assert.equal(interrupted.report().held_micro_usd, entry.amount);
  assert.equal(interrupted.apply(settlement), 'ok');
  const recovered = interrupted.report().recognized_micro_usd;
  assert.equal(after(interrupted), 'ok');
  const controls = {
    uncertainHold: entry.amount,
    interruptedSettlement: recovered,
    duplicateDispatch: 'refused',
    expiredOrUnfundedClaim: 'refused',
    staleCount: 'refused',
    unpricedFailure: 'held',
    nextAfterSettlement: 'admitted',
    cancelledBeforeSend: pending.report().held_micro_usd,
  };
  for (const [label, n, output] of [
    ['insideMargin', t.input + 1, t.visible + t.reasoning],
    ['aboveMargin', entry.research.risk.tokens + 1, entry.output_limit],
    ['failedWithMeter', t.input, 0],
  ]) {
    const book = restore();
    const result = book.apply(usage(entry, n, output, 0, 'writes'));
    const report = book.report();
    const next = after(book);
    if (label === 'failedWithMeter') {
      assert.equal(result, 'ok');
      assert(report.recognized_micro_usd > 0);
      assert.equal(next, 'ok');
    } else {
      assert(['conflict', 'overrun'].includes(result));
      assert(report.held_micro_usd >= entry.amount);
      assert.equal(next, 'ledger_unavailable');
    }
    controls[label] = {
      result,
      next,
      held: report.held_micro_usd,
      measured: report.recognized_micro_usd,
    };
  }
  return controls;
}

if (input.mode === 'replay') {
  const { history, history_sha256, scope, grant, final } = input.sequence;
  assert.equal(sha(scope), grant);
  assert.equal(sha(history), history_sha256);
  const report = replay(history).report();
  assert.equal(hash(report), final);
  console.log(JSON.stringify(report));
} else if (input.mode === 'size') {
  console.log(JSON.stringify(input.pages.map((n) => sizing(n, false, true))));
} else {
  assert.equal(input.mode, 'exercise');
  const rows = input.tasks.map(prepare);
  const tasks = rows.map(({ t, count, c }) => ({
    key: t.key,
    count_binding: count.binding,
    priced: quote(t, t.price),
    stress: quote({ ...t, input: t.double_image_input }, t.price),
    sensitivity: input.scenarios.map((p) => ({ id: p.id, cost: quote(t, p) })),
    applicable: t.price && {
      rates: c,
      strictMaximum: windowMaximum(c, t.output.limit),
      aroundThreshold: [
        Math.floor((longThreshold * 100) / (100 + defaultPaddingPercent)),
        longThreshold,
        longThreshold + 1,
      ].map((n) => ({
        input: n,
        ...paddedExposure(c, n, t.output.limit, defaultPaddingPercent),
      })),
    },
  }));
  assert.equal(new Set(tasks.map((t) => t.key)).size, tasks.length);
  const counts = Object.fromEntries(rows.map((r) => [r.t.key, r.count.payload]));
  const sequence = exercise(rows, 'baseline');
  const variations = ['strict', 'double_image', 'writes', 'reads', 'full_cap'].map((m) =>
    exercise(rows, m),
  );
  const safeguards = controls(rows, sequence.grant);
  console.log(JSON.stringify({ tasks, counts, sequence, variations, safeguards }));
}
