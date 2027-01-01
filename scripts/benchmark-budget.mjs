// Connected only to the deterministic arithmetic and admission functions.
// Deliberately no account, transport, environment lookup, persistent book or
// switch to live mode. All amounts are micro-USD and all times synthetic.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { charge, sha } from '../packages/ingestion-runtime/dist/accounting.js';
import {
  defaultAdvisory,
  financialPosition,
} from '../packages/ingestion-runtime/dist/incremental-budget.js';
import { sizing } from '../packages/ingestion-runtime/dist/reference-policy.js';

const cap = 10_000_000; // Proposed four-arm limit, entirely outside other books.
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

function exercise(tasks) {
  // This is a finite scripted sequence applied to the shared reservation
  // gates. The synthetic clock tests the exclusive expiry without scheduling
  // work or invoking a real funding check.
  let state = { completed: [], held: 0, pending: null, spent: 0 };
  const events = [];
  function check(key, maximum, asOf, current = false, available = cap - state.spent) {
    const checkpoint = hash(state);
    const balance = cap - state.spent;
    return financialPosition(
      {
        funds: {
          period: 'fictional',
          starts: 1,
          ends: 6,
          asOf: 2,
          expires: 5,
          available,
          reflected: checkpoint,
        },
        receipt: hash([key, checkpoint]),
        until: 5,
        authorization: cap,
        advisoryPercent: defaultAdvisory,
      },
      checkpoint,
      asOf,
      maximum,
      {
        charged: state.spent + state.held,
        held: state.held,
        runHeld: state.held,
        recognized: state.spent,
        committed: state.spent + state.held,
        ownHold: current ? state.held : 0,
      },
      { request: cap, product: balance, run: balance, period: balance, lifetime: balance },
    );
  }
  function reserve(key, amount) {
    assert(!state.held && !state.pending, 'Unsettled request');
    assert(!state.completed.includes(key), 'Already reconciled');
    assert.equal(check(key, amount, 2).reason, null);
    state.held = amount;
    state.pending = key;
  }
  function reconcile(key, amount) {
    assert.equal(state.pending, key, 'No matching hold');
    assert(Number.isSafeInteger(amount) && amount > 0 && amount <= state.held);
    state.spent += amount;
    state.held = 0;
    state.pending = null;
    state.completed.push(key);
  }
  // Separate the price of actual modeled consumption from a strict maximum.
  // In particular an inexpensive generation can be impossible to reserve.
  for (const task of tasks) {
    const { priced, key } = task;
    if (!priced) {
      events.push({ key, stop: 'tariff_or_limits_unknown' });
      continue;
    }
    const maximum = priced.peak;
    const decision = check(key, maximum, 2);
    if (decision.reason) {
      events.push({
        key,
        stop: decision.reason,
        limits: decision.limits,
        shortfall: decision.shortfall,
      });
      continue;
    }
    reserve(key, maximum);
    const approved = check(key, maximum, 3, true);
    assert.equal(approved.reason, null);
    const held = hash(state);
    const before = JSON.stringify(state);
    // An absent reply survives restart as a liability. The peer cannot start
    // until recovery supplies the original matching settlement.
    state = JSON.parse(before);
    assert.equal(hash(state), held);
    assert.throws(() => reserve(key, maximum), /Unsettled/);
    assert.throws(() => reserve('another', 1), /Unsettled/);
    assert.throws(() => reconcile('another', 1), /matching hold/);
    assert.throws(() => reconcile(key, null));
    assert.throws(() => reconcile(key, maximum + 1));
    assert.equal(hash(state), held);
    assert.throws(() => check(key, maximum, 5, true), /Expired/);
    const completed = hash(state.completed);
    const expected = priced.expected;
    reconcile(key, expected);
    assert.throws(() => reserve(key, maximum), /Already reconciled/);
    assert.throws(() => reconcile(key, expected), /matching hold/);
    assert.equal(hash(state.completed.slice(0, -1)), completed);
    events.push({
      key,
      simulatedSettlement: expected,
      maximum,
      held,
      prefix: completed,
      stoppedPendingMatchingReceipt: true,
      restored: hash(state),
      expiredDispatchRejected: true,
    });
  }
  assert(state.spent + state.held <= cap);
  // Explicitly require the final micro-dollar, even where a tariff is missing
  // and no planning curve could be rehearsed.
  const snapshot = state;
  state = { completed: [], held: 0, pending: null, spent: 0 };
  assert.equal(check('probe', 1, 3, false, 0).reason, 'insufficient_funding');
  assert.equal(check('probe', 1, 3, false, 1).reason, null);
  assert.equal(check('too-large', cap + 1, 3).reason, 'hard_limit');
  reserve('smaller', 1);
  reconcile('smaller', 1);
  return {
    simulation: true,
    state: snapshot,
    events,
    liveAuthority: 0,
    proposedCap: cap,
    independentBoundaryProbe: state,
  };
}

if (input.mode === 'size') {
  // Use the existing compact inventory headroom for hidden reasoning and
  // visible output. A cap is shared and never promises completion.
  console.log(JSON.stringify(input.pages.map((n) => sizing(n, false, true))));
} else {
  assert.equal(input.mode, 'exercise');
  const tasks = input.tasks.map((s) => ({
    key: s.key,
    priced: quote(s, s.price),
    sensitivity: input.scenarios.map((p) => ({ id: p.id, cost: quote(s, p) })),
  }));
  assert.equal(new Set(tasks.map((t) => t.key)).size, tasks.length);
  console.log(JSON.stringify({ tasks, sequence: exercise(tasks) }));
}
