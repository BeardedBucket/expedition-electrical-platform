import { it, expect } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { recordProof } from '../../../scripts/architecture-proof.js';
import { fileResearchLedger } from '../src/accounting-journal.js';
import { referencePolicy } from '../src/reference-policy.js';
import { makeReservation, sha, binding } from '../src/accounting.js';
import { assessBudget, financialPosition, type FundingCheck } from '../src/incremental-budget.js';
import { workloadControl } from '../src/workload-control.js';

it('admits one whole request and rechecks the current pool under contention [incremental]', async ({
  task,
}) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'budget-'));
  try {
    const hard = 25000000,
      until = Date.now() + 3600000;
    const base = { authorization: hard, receipt: sha('approval'), until, advisoryPercent: 80 };
    const request = (id: string) => {
      const entry = makeReservation(
        {
          model: 'gpt-6.2-sol',
          provider: 'offline',
          input_bound: 100,
          output_limit: 24576,
          context: 1050000,
          input_rate: 5000,
          output_rate: 15000,
          payload: id,
        },
        sha(id),
        sha('family'),
        {
          run: id,
          plan_sha256: sha(id + '-plan'),
          permission_receipt_sha256: sha(id + '-grant'),
          expires_utc: new Date(until).toISOString(),
          project: 'test',
          product_micro_usd: hard,
          run_micro_usd: hard,
          period_micro_usd: hard,
          lifetime_micro_usd: hard,
          credits_micro_usd: hard,
          input_token_budget: 922000,
        },
        Date.now(),
      );
      return {
        ...entry,
        expires: until,
        incremental: true as const,
        research: { model: 'gpt-6.2-sol', version: referencePolicy as typeof referencePolicy },
      };
    };
    const amount = request('A').amount;
    let available = 6000000;
    const check: FundingCheck = async (reflected) => ({
      ...base,
      funds: {
        reflected,
        available,
        period: 'customer anniversary',
        starts: until - 7200000,
        ends: until + 1,
        expires: until,
        asOf: Date.now(),
      },
    });
    const journal = () => fileResearchLedger(join(root, 'research-v3'));
    const a = journal(),
      b = journal();
    const one = request('A'),
      two = request('B');
    expect((await a.inspect!(one, check)).shortfall).toBe(0);
    available = amount - 1;
    const lower = await a.inspect!(one, check);
    expect(await a.reserve(one, check)).toBe('budget');
    available = amount;
    const pair = await Promise.all([a.reserve(one, check), b.reserve(two, check)]);
    expect(pair.filter((x) => x === 'ok')).toHaveLength(1);
    const winner = pair[0] === 'ok' ? one : two;
    const other = winner === one ? two : one;
    available--;
    expect(await b.begin(winner, check)).toBe('budget');
    available++;
    const ticket = await journal().begin(winner, check);
    expect(typeof ticket).toBe('object');
    if (typeof ticket === 'string') throw Error('ticket');
    expect(
      await a.append({
        ...binding(winner),
        kind: 'usage',
        provider_id_sha256: sha('paid'),
        response_sha256: sha('response'),
        input_tokens: 1000,
        output_tokens: 100,
        cache: { reads: 0, shortWrites: 0, extendedWrites: 0 },
      }),
    ).toBe('ok');
    // Equal fresh funding remains sufficient even after previous consumption.
    const fresh = await b.inspect!(other, check);
    expect(fresh.committed).toBe(3000);
    expect(fresh.shortfall).toBe(0);
    expect(
      await b.reserve(other, async (id) => ({ ...(await check(id)), authorization: amount - 1 })),
    ).toBe('budget');
    expect(await b.reserve(other, check)).toBe('ok');
    expect(
      await a.begin(other, async (id) => {
        const e = await check(id);
        e.funds.reflected = sha('stale');
        return e;
      }),
    ).toBe('ledger_unavailable');
    expect(await b.reserve(winner, check)).toBe('duplicate');
    const e = await check('history');
    const view = (spent: number, need: number, credits: number, hold = 0) =>
      financialPosition(
        { ...e, funds: { ...e.funds, available: credits } },
        'history',
        Date.now(),
        need,
        {
          charged: spent + hold,
          committed: spent + hold,
          recognized: spent,
          runHeld: hold,
          held: hold,
          ownHold: 0,
        },
        {
          request: hard,
          product: hard - spent,
          run: hard - spent,
          period: hard - spent,
          lifetime: hard - spent,
        },
      );
    const active = view(19000000, 5000000, 6000000, 1000000);
    expect(active.reason).toBeNull();
    expect(active.remainingAuthorization).toBe(5000000);
    expect(view(19000000, 1000000, 6000000).advisory).toBe(false);
    expect(view(18000000, 1000000, 6000000, 1000000).advisory).toBe(false);
    const after = view(18000000, 9000000, 50000000);
    expect(view(18000000, 9000000, 9000000).shortfall).toBe(after.shortfall);
    expect(view(19999999, 100, 50000000).advisory).toBe(false);
    const warning = view(20000000, 5000000, 5000000);
    expect(warning.reason).toBeNull();
    expect(
      assessBudget(5000001, {
        authorization: 5000000,
        run: hard,
        period: hard,
        lifetime: hard,
        request: hard,
        product: hard,
        funding: hard,
      }).reason,
    ).toBe('authorization_exhausted');
    const journalControl = () =>
      workloadControl(root, 'operator', { ...base, authorization: amount }, hard, until);
    const c = journalControl();
    const first = await c.append(base.receipt, { kind: 'advisory' });
    await expect(c.append(first.revision, { kind: 'advisory' })).rejects.toThrow();
    const stopped = await c.append(first.revision, { kind: 'pause', reason: 'deferred', view: {} });
    expect((await journalControl().inspect()).pause?.reason).toBe('deferred');
    const changed = {
      kind: 'successor' as const,
      authorization: hard,
      until,
      confirmed: true as const,
    };
    await expect(
      c.append(stopped.revision, { ...changed, authorization: hard + 1 }),
    ).rejects.toThrow();
    const successor = await c.append(stopped.revision, changed);
    const held = await c.append(successor.revision, {
      kind: 'pause',
      reason: 'owner_pause',
      view: {},
    });
    await expect(c.append(successor.revision, { kind: 'resume' })).rejects.toThrow();
    const resumed = await c.append(held.revision, { kind: 'resume' });
    expect(resumed.mandate.receipt).toBe(successor.mandate.receipt);
    const cancelled = await c.append(resumed.revision, {
      kind: 'pause',
      reason: 'cancelled',
      view: {},
    });
    await expect(journalControl().append(cancelled.revision, { kind: 'resume' })).rejects.toThrow();
    await expect(
      c.append(cancelled.revision, { kind: 'pause', reason: 'owner_pause', view: {} }),
    ).rejects.toThrow();
    await expect(c.append(stopped.revision, changed)).rejects.toThrow();
    const observed = {
      maximum: amount,
      oneOver: lower.shortfall,
      claims: pair.filter((x) => x === 'ok').length,
      renewed: fresh.shortfall,
      warning: warning.advisory,
      active: active.advisory,
      shortfall: after.shortfall,
      successor: successor.mandate.authorization,
    };
    recordProof(
      task,
      'incremental',
      Object.entries(observed).map(([id, result]) => ({
        scenario: 'funding',
        id,
        result,
        evidence: [ticket.transaction, successor.revision],
      })),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
