// @vitest-environment node
import { it, expect, afterEach } from 'vitest';
import { mkdtemp, realpath, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { controllerLayoutPdf } from '../../ingestion/tests/fixtures/controller-layout-pdf.js';
import {
  prepareProductionIngestReview,
  productReviewPlan,
  previewPreparedDesign,
} from '@expedition/ingestion';
import {
  filePilotLedger,
  interpretWithProvider,
  planInterpretation,
  type PilotGrant,
} from '../src/interpretation-provider.js';
import {
  planOpenAIInterpretation,
  proposeOpenAIInterpretation,
  responsesProvider,
} from '../src/openai-interpretation.js';
const temp: string[] = [];
async function storage() {
  // Windows may publish TEMP using a short or redirected path. Resolve the
  // disposable test parent once, retaining the production no-alias guard.
  const path = await mkdtemp(join(await realpath(tmpdir()), 'eep-pilot-'));
  temp.push(path);
  return { path, ledger: filePilotLedger(path) };
}
afterEach(async () => {
  for (const t of temp.splice(0)) await rm(t, { recursive: true, force: true });
});
async function prepared() {
  const source = controllerLayoutPdf(undefined, { extra: 'MK-13 Rev 2' });
  const p = await prepareProductionIngestReview({
    preparation_revision: 'engineering-ingestion-contract.v24',
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.replay',
      manufacturer: 'Project Fixture, Inc.',
      product_model: 'CONT-412',
      official_product_uri: source.requested_uri,
    },
    adapter: {
      async capture() {
        return { status: 'success', issues: [], source };
      },
    },
    policy: {
      max_captured_candidates: 0,
      retention_status: 'retained',
      snapshot_store: {
        async writeSnapshot(_bytes, digest) {
          return { reference: 'snapshot://sha256/' + digest.slice(7), digest };
        },
        async readSnapshot() {
          return source.body.bytes.slice();
        },
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Missing fictional preparation');
  return p;
}
async function scenario() {
  const p = await prepared();
  const quantity = 'rated_charge_current';
  const group = productReviewPlan(p).groups[0]!;
  const fact = p.qualified_facts.find(
    (f) => f.id === group.ratings.find((r) => r.quantity === quantity)!.id,
  )!;
  const target = {
    capture: fact.source_capture.digest,
    locators: [
      ...new Set(
        fact
          .evidence!.filter((e) =>
            ['applicability', 'label', 'value', 'qualifier'].includes(e.role),
          )
          .map((e) => e.locator!.path!),
      ),
    ],
  };
  const offer = {
    model: 'CONT-412',
    quantity,
    value: 25,
    unit: 'A',
    mode: 'charging',
    basis: 'rated',
    direction: 'output',
    domain: 'dc',
    conditions: [],
    citations: target.locators,
  };
  const plan = planOpenAIInterpretation(p, target, 1024);
  const grant: PilotGrant = {
    enabled: true,
    project: 'offline fixture',
    run: 'mock-run',
    plan_sha256: plan.plan_sha256,
    permission_receipt_sha256: 'a'.repeat(64),
    included_only: true,
    pricing_confirmed: true,
    excerpt_permitted: true,
    project_key_confirmed: true,
    expires_utc: new Date(Date.now() + 60000).toISOString(),
    credits_micro_usd: 950000,
    run_micro_usd: 850000,
    product_micro_usd: 740000,
    input_token_budget: 12000,
    output_token_limit: 1024,
    retries: 0,
  };
  const response = (text = JSON.stringify({ suggestions: [offer] }), changes: object = {}) =>
    JSON.stringify({
      model: plan.model,
      status: 'completed',
      usage: { input_tokens: 1200, output_tokens: 400 },
      output: [
        {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text }],
        },
      ],
      ...changes,
    });
  return { p, target, offer, plan, grant, response };
}

it('has no default provider action, even when a credential is available, or on missing permission, expiry, altered evidence or inadequate budgets', async () => {
  const { p, target, grant, plan } = await scenario();
  const { path, ledger } = await storage();
  const calls: string[] = [];
  const mock = responsesProvider(async (action) => {
    calls.push(action);
    return 'present_unchecked';
  });
  expect((await proposeOpenAIInterpretation(p, target)).status).toBe('disabled');
  expect(plan.request.input.edition).toBe('MK-13 Rev 2');
  expect(plan.model).toBe('gpt-5.4-mini-2026-03-17');
  expect(plan.worst_micro_usd).toBe(304608);
  for (const change of [
    { enabled: false },
    { expires_utc: new Date(0).toISOString() },
    { permission_receipt_sha256: '' },
    { project_key_confirmed: false },
    { plan_sha256: 'stale' },
    { included_only: false },
    { pricing_confirmed: false },
    { excerpt_permitted: false },
    { retries: 1 },
    { retries: 2 },
    { input_token_budget: 1 },
    { output_token_limit: 4096 },
    { product_micro_usd: 304607 },
    { run_micro_usd: 304607 },
    { credits_micro_usd: 304607 },
    { run_micro_usd: 480000, retries: 1 },
  ]) {
    const receipt = await interpretWithProvider(p, target, mock, ledger, {
      ...grant,
      ...change,
    } as PilotGrant);
    expect(receipt.usage).toEqual([]);
    expect(receipt.review).toEqual(productReviewPlan(p));
  }
  expect(calls).toEqual([]);
  expect(
    (
      await interpretWithProvider(
        p,
        target,
        responsesProvider(async () => 'unavailable'),
        ledger,
        grant,
      )
    ).status,
  ).toBe('unavailable');
  expect(await readdir(path)).toEqual([]);
});
it('replays the Responses contract against the ordinary source validator, with a durable single reservation and no implicit review', async () => {
  const { p, target, grant, response, plan } = await scenario();
  const { path, ledger } = await storage();
  const packets: string[] = [];
  const mock = responsesProvider(async (action, message) => {
    if (action === 'Status') return 'present_unchecked';
    packets.push(message!);
    return response();
  });
  const result = await interpretWithProvider(p, target, mock, ledger, grant);
  expect(result.status).toBe('review_only');
  expect(packets).toHaveLength(1);
  expect(packets.map((p) => JSON.parse(p).ticket.attempt)).toEqual([0]);
  expect(JSON.parse(packets[0]!).payload).toBe(plan.payload);
  expect(plan.destination).toBe('https://api.openai.com/v1/responses');
  expect(JSON.parse(plan.payload).instructions).not.toMatch(
    /ambient|temperature|discharge|starter_battery/i,
  );
  expect(await ledger.status()).toEqual({
    status: 'available',
    reservations: 1,
    reserved_micro_usd: 304608,
    remaining_micro_usd: 695392,
  });
  const body = JSON.parse(JSON.parse(packets[0]!).payload);
  expect(body).toMatchObject({
    model: plan.model,
    reasoning: { effort: 'none' },
    store: false,
    truncation: 'disabled',
    max_output_tokens: 1024,
    service_tier: 'default',
    text: { format: { type: 'json_schema', strict: true } },
  });
  expect(JSON.parse(body.input)).toEqual(plan.request.input);
  expect(result.reserved_micro_usd).toBe(304608);
  expect(result.usage).toEqual([
    { status: 'review_only', input_tokens: 1200, output_tokens: 400, estimated_micro_usd: 2700 },
  ]);
  expect(result.review.interpretation?.accepted).toHaveLength(1);
  expect(result.review.groups).toEqual(productReviewPlan(p).groups);
  const restored = previewPreparedDesign(p, [], {
    replay: result.replay,
    without_automatic: ['rated_charge_current'],
  });
  expect(restored.alternatives).toEqual(previewPreparedDesign(p).alternatives);
  expect(restored.alternatives[0]?.record?.verification_status).toBe('unverified');
  const repeat = await interpretWithProvider(
    p,
    { ...target, locators: [...target.locators].reverse() },
    mock,
    filePilotLedger(path),
    { ...grant, run: 'second-run' },
  );
  expect(repeat.status).toBe('duplicate');
  expect(packets).toHaveLength(1);
  for (const f of await readdir(path)) {
    const record = await readFile(join(path, f), 'utf8');
    expect(record).not.toMatch(/CONT-412|excerpts|credential|instructions|suggestions/i);
  }
});
it('reserves once across racing requests, preserves uncertain spend, and stops at the product and run caps across restarts', async () => {
  const { p, target, grant } = await scenario();
  for (const limits of [{ run_micro_usd: 480000 }, { product_micro_usd: 480000 }]) {
    const { path } = await storage();
    let calls = 0;
    const mock = responsesProvider(async (action) => {
      if (action === 'Status') return 'present_unchecked';
      calls++;
      throw Error('discarded transport detail');
    });
    const execute = (t = target) =>
      interpretWithProvider(p, t, mock, filePilotLedger(path), {
        ...grant,
        ...limits,
        plan_sha256: planInterpretation(p, t, mock, 1024).plan_sha256,
      });
    const runs = await Promise.all([execute(), execute()]);
    expect(calls).toBe(1);
    expect(runs.filter((r) => r.status === 'transport_failed')).toHaveLength(1);
    expect(await filePilotLedger(path).status()).toMatchObject({
      status: 'reconcile',
      remaining_micro_usd: 0,
    });
    expect(JSON.stringify(runs)).not.toContain('discarded transport detail');
    expect((await execute({ ...target, locators: target.locators.slice(1) })).status).toBe(
      'budget',
    );
    expect(calls).toBe(1);
  }
  const { path, ledger } = await storage();
  expect(await filePilotLedger(join(path, 'unused')).status()).toMatchObject({
    reservations: 0,
    remaining_micro_usd: 1000000,
  });
  expect(await readdir(path)).toEqual([]);
  await writeFile(join(path, 'a'.repeat(64) + '.usage'), '{}');
  expect(await ledger.status()).toEqual({ status: 'ledger_unavailable' });
  await writeFile(join(path, 'partial.reserve'), '');
  expect(
    (
      await interpretWithProvider(
        p,
        target,
        responsesProvider(async () => 'present_unchecked'),
        ledger,
        grant,
      )
    ).status,
  ).toBe('ledger_unavailable');
});
it('rejects wrong variant, missing conditions and duplicate keys, limits retries and keeps authority unchanged through provider failures and replacement', async () => {
  const { p, target, grant, response, offer } = await scenario();
  const statuses = [
    ['credential_rejected', 'credential_rejected'],
    ['unsupported', 'unsupported'],
    ['rate_limited', 'rate_limited'],
    ['timeout', 'transport_failed'],
    [response('{}', { status: 'incomplete' }), 'incomplete'],
    [response('{}', { model: 'another' }), 'incomplete'],
    [response('{}', { usage: { input_tokens: 15000, output_tokens: 20 } }), 'input_overrun'],
    [response('{}', { usage: { input_tokens: 100, output_tokens: 1025 } }), 'invalid_usage'],
    [response('{"suggestions":[],"suggestions":[]}'), 'invalid_response'],
    [
      response(
        JSON.stringify({
          suggestions: [
            { ...offer, model: 'CONT-413' },
            { ...offer, citations: [] },
            { ...offer, conditions: [{ key: 'unproved', value: 20, unit: 'V' }] },
          ],
        }),
      ),
      'review_with_rejections',
    ],
  ];
  for (const [raw, status] of statuses) {
    let calls = 0;
    const mock = responsesProvider(async (action) => {
      if (action === 'Status') return 'present_unchecked';
      calls++;
      return raw!;
    });
    const { ledger } = await storage();
    const out = await interpretWithProvider(p, target, mock, ledger, grant);
    expect(out.status).toBe(status);
    if (status === 'incomplete' && raw!.includes('incomplete'))
      expect(out.usage[0]?.estimated_micro_usd).toBe(2700);
    expect(out.review.groups).toEqual(productReviewPlan(p).groups);
    expect(out.review.interpretation?.accepted ?? []).toEqual([]);
    expect(calls).toBe(1);
  }
});

it('rechecks availability after replacement without releasing a rejected or uncertain reservation', async () => {
  const { p, target, grant, response } = await scenario();
  const { ledger } = await storage();
  let present = false,
    attempts = 0;
  const mock = responsesProvider(async (action) => {
    if (action === 'Status') return present ? 'present_unchecked' : 'unavailable';
    attempts++;
    return response();
  });
  const run = () => interpretWithProvider(p, target, mock, ledger, grant);
  expect((await run()).status).toBe('unavailable');
  present = true;
  expect((await run()).status).toBe('review_only');
  expect((await run()).status).toBe('duplicate');
  expect(attempts).toBe(1);
});

it('binds destination and private receipts to one dispatch, stops after lost receipts and does not contact another project', async () => {
  const { p, target, grant, plan, response } = await scenario();
  const { ledger } = await storage();
  let calls = 0;
  const received: unknown[] = [];
  const receipt = response();
  const mock = responsesProvider(
    async (action) => {
      if (action === 'Status') return 'present_unchecked';
      calls++;
      return receipt;
    },
    async (r) => {
      received.push(r);
      throw Error('Mock archive unavailable');
    },
  );
  const redirected = {
    ...mock,
    plan: (...args: Parameters<typeof mock.plan>) => ({
      ...mock.plan(...args),
      destination: 'https://invalid.test/',
    }),
  };
  expect((await interpretWithProvider(p, target, redirected, ledger, grant)).status).toBe(
    'authorization_required',
  );
  expect(calls).toBe(0);
  const lost = await interpretWithProvider(p, target, mock, ledger, grant);
  expect(received).toEqual([{ payload: plan.payload, response: receipt, key: plan.duplicate_key }]);
  expect(lost.status).toBe('transport_failed');
  expect(lost.review.groups).toEqual(productReviewPlan(p).groups);
  expect(await ledger.status()).toMatchObject({ status: 'reconcile', reservations: 1 });
  const next = { ...target, locators: target.locators.slice(1) };
  expect(
    (
      await interpretWithProvider(p, next, mock, ledger, {
        ...grant,
        plan_sha256: planInterpretation(p, next, mock, 1024).plan_sha256,
      })
    ).status,
  ).toBe('ledger_unavailable');
  expect(calls).toBe(1);
});
