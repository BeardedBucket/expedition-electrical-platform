// @vitest-environment node
import { afterEach, it, expect } from 'vitest';
import { mkdtemp, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { discoveryMaterial, documentReplay, productReviewPlan } from '@expedition/ingestion';
import { prepared, reading, model } from '../../ingestion/tests/fixtures/document-discovery.js';
import { recordProof } from '../../../scripts/architecture-proof.js';
import { sha, AccountingBook } from '../src/accounting.js';
import { filePilotLedger } from '../src/accounting-journal.js';
import { freezeOperatingRequest, compareOperatingRequests } from '../src/operating-comparison.js';
import {
  reopenPublicationDiscovery,
  discoverySchedule,
  dispositionAudit,
  discoveryInventory,
  historicalBinding,
  runPublicationDiscovery,
} from '../src/publication-dispatch.js';
import {
  planPublication,
  readerModel,
  readPublicationResponse,
} from '../src/publication-provider.js';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
const sample = {
  subject: model,
  concept: 'charge_power_limit',
  literal: '945W',
  conditions: ['nominal battery 48 V'],
  unit: 'W',
  kind: 'assertion',
  citations: [{ location: 'page:1', quote: reading, region: '' }],
  visual: null,
  interpretation: null,
};
async function fixture() {
  const { p, source } = await prepared();
  const root = await mkdtemp(join(await realpath(tmpdir()), 'reader-'));
  roots.push(root);
  const ledger = filePilotLedger(join(root, 'ledger'));
  const material = await discoveryMaterial(p.intake, p.captures[0]!, source.body.bytes);
  const inputs = [{ material, output: 12288 }];
  const terms = {
    project: 'offline',
    expires: new Date(Date.now() + 3600000).toISOString(),
    batch: 613824,
    comparison: sha('frozen fixture'),
    historical: historicalBinding(new AccountingBook().report()),
  };
  const schedule = discoverySchedule(inputs, terms);
  const g = {
    enabled: true,
    authorization: schedule.digest,
    receipt: sha('fictional'),
    available_micro_usd: 613824,
    historical_transition: true,
    project_confirmed: true,
    transfer_and_retention: true,
    standard_prices: true,
    included_only: true,
    retries: 0,
  } as const;
  const reply = (findings: unknown[] = [sample], modify: object = {}, change: object = {}) =>
    JSON.stringify({
      id: 'resp_isolated',
      object: 'response',
      model: readerModel,
      status: 'completed',
      service_tier: 'default',
      tools: [],
      max_output_tokens: 12288,
      usage: { input_tokens: 4000, output_tokens: 400, total_tokens: 4400 },
      output: [
        {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [
            {
              type: 'output_text',
              text: JSON.stringify({
                coverage: 'complete',
                omissions: [],
                inspected: schedule.plans[0]!.manifest.inventory,
                findings,
                ...change,
              }),
            },
          ],
        },
      ],
      ...modify,
    });
  return { p, inputs, terms, ledger, material, grant: g, reply, plan: schedule.plans[0]! };
}
const sink = async (x: { raw: string }) => sha(x.raw);
it('sends intact bytes to isolated transport and preserves new and unsupported evidence [publication]', async ({
  task,
}) => {
  const f = await fixture(),
    { p, plan } = f;
  const raw = f.reply([
    sample,
    { ...sample, concept: 'surface reflectance', kind: 'unsupported', literal: 'inspect finish' },
  ]);
  let attached = false;
  const events: string[] = [];
  const r = await runPublicationDiscovery(
    f.inputs,
    f.terms,
    f.grant,
    f.ledger,
    async (wire) => {
      const { input, model, store, max_output_tokens, truncation } = JSON.parse(wire);
      const [identity, file] = input[0].content;
      expect(Object.keys(JSON.parse(identity.text))).toEqual(['manufacturer', 'model', 'part']);
      expect(JSON.stringify(input)).not.toMatch(
        /prior|review_package|nominations|diagnostics|answer_key/,
      );
      expect([model, store, max_output_tokens, truncation, file.detail]).toEqual([
        'gpt-5.4-nano-2026-03-17',
        false,
        12288,
        'disabled',
        'high',
      ]);
      attached = Buffer.from(file.file_data.split(',')[1], 'base64').equals(f.material.original);
      events.push('dispatch');
      return raw;
    },
    async (record) => {
      events.push('seal');
      expect(record.raw).toEqual(raw);
      return sink(record);
    },
  );
  expect(events).toEqual(['dispatch', 'seal']);
  expect(r.status).toBe('settled');
  const packet = r.steps[0]!.packet!;
  const inventory = discoveryInventory(plan, raw);
  const analysis = dispositionAudit(
    [inventory],
    inventory.rows.map((item, i) => ({
      id: item.id,
      disposition: i ? 'unsupported_schema' : 'new_supported',
      assertion: item.id,
      reason: 'Fictional test classification',
      evidence: reading,
      uses: [],
    })),
  );
  expect(() => dispositionAudit([inventory], analysis.decisions.slice(1))).toThrow();
  expect(r.steps[0]?.state).toMatchObject({
    recognized_micro_usd: 1300,
    unresolved: 0,
    billed_micro_usd: null,
  });
  const selected = { source: f.inputs[0]!, attempt: r.steps[0]!, raw };
  const replay = reopenPublicationDiscovery(p, [selected]);
  expect(() => reopenPublicationDiscovery(p, [selected, selected])).toThrow();
  expect(() => reopenPublicationDiscovery(p, [{ ...selected, raw: raw + ' ' }])).toThrow();
  const ordinary = productReviewPlan(p, { replay });
  expect(ordinary.interpretation!.diagnostics!.length).toBeGreaterThanOrEqual(2);
  expect(ordinary.interpretation!.incremental).toEqual([]);
  // An unrelated unknown interpretation cannot confer authority. Remove it
  // in a separate synthetic reader reply to observe ordinary scoped recovery.
  const independent = readPublicationResponse(plan, f.reply());
  const recovered = productReviewPlan(p, { replay: documentReplay(p, [independent]) });
  const offer = recovered.groups.flatMap((g) => g.ratings).find((o) => o.value === 945);
  expect(offer?.quantity).toBe('charge_power_limit');
  expect(recovered.interpretation?.incremental).toContain(offer!.id);
  const frozen = (current: number) =>
    freezeOperatingRequest({
      project: { voltage: 48 },
      operation: { current, watts: 960 },
      equipment: [model],
    });
  expect(() => compareOperatingRequests(frozen(20), frozen(30))).toThrow();
  const observed = {
    mode: r.status,
    attached,
    nomination: packet.findings[0]!.literal,
    condition: packet.findings[0]!.conditions[0],
    disposition: analysis.decisions[1]!.disposition,
    retained: analysis.occurrences,
    unmatched: compareOperatingRequests(frozen(20), frozen(30), 'current').attributable,
  };
  recordProof(
    task,
    'publication',
    Object.entries(observed).map(([id, result]) => ({
      scenario: 'reader',
      id,
      result,
      evidence: [reading, plan.hash],
    })),
  );
});
it('separates coverage, truncation and unknown billing, never redispatching a stale reservation', async () => {
  const f = await fixture();
  for (const body of [
    f.reply(undefined, {}, { inspected: [] }),
    f.reply(undefined, { status: 'incomplete' }),
    f.reply([]),
  ])
    expect(readPublicationResponse(f.plan, body).coverage).toBe('incomplete');
  for (const row of [
    { ...sample, actor: 'approver' },
    { ...sample, citations: [] },
    { ...sample, unit: null },
    { ...sample, citations: [{ location: 'page:300', quote: 'x', region: '' }] },
  ])
    expect(readPublicationResponse(f.plan, f.reply([row])).coverage).toBe('failed');
  let sends = 0;
  const send = async () => {
    sends++;
    return f.reply(undefined, { status: 'incomplete' });
  };
  const submit = (terms = f.terms, grant: typeof f.grant | undefined = f.grant) =>
    runPublicationDiscovery(f.inputs, terms, grant, f.ledger, send, sink);
  expect(
    (await runPublicationDiscovery(f.inputs, f.terms, undefined, f.ledger, send, sink)).status,
  ).toBe('disabled');
  expect((await submit({ ...f.terms, project: 'other' })).status).toBe('scope_changed');
  // New scoring evidence invalidates an earlier grant even with identical
  // manufacturer bytes, model, request limits and transition history.
  const successor = { ...f.terms, comparison: sha('separately sealed reference') };
  const next = discoverySchedule(f.inputs, successor);
  expect(next.plans[0]!.hash).toBe(f.plan.hash);
  expect(next.digest).not.toBe(f.grant.authorization);
  expect((await submit(successor)).status).toBe('scope_changed');
  expect(sends).toBe(0);
  expect((await submit(f.terms, { ...f.grant, available_micro_usd: 0 })).status).toBe(
    'insufficient_capacity',
  );
  for (const t of [
    { ...f.terms, batch: 1 },
    { ...f.terms, expires: new Date(1).toISOString() },
  ]) {
    if (t.batch === 1) {
      expect(() => discoverySchedule(f.inputs, t)).toThrow();
      continue;
    }
    expect(
      (await submit(t, { ...f.grant, authorization: discoverySchedule(f.inputs, t).digest }))
        .status,
    ).toBe('expired');
  }
  expect(sends).toBe(0);
  const done = await submit();
  expect(done.status).toBe('incomplete');
  expect(done.steps[0]?.usage?.output_tokens).toBe(400);
  expect((await submit()).status).toBe('reconcile');
  expect(sends).toBe(1);
});
it.each(['malformed', 'tier', 'interrupted', 'seal', 'truncated'])(
  'holds or reconciles %s without a retry',
  async (mode) => {
    const f = await fixture();
    let calls = 0,
      saved = '';
    const r = await runPublicationDiscovery(
      f.inputs,
      f.terms,
      f.grant,
      f.ledger,
      async () => {
        calls++;
        if (mode === 'interrupted') throw Error('interrupted');
        return mode === 'malformed'
          ? '{'
          : mode === 'tier'
            ? f.reply(undefined, { service_tier: 'priority' })
            : mode === 'truncated'
              ? f.reply(undefined, { status: 'incomplete', output: [] })
              : f.reply();
      },
      async (s) => {
        saved = s.raw;
        return mode === 'seal' ? '' : sink(s);
      },
    );
    expect(calls).toBe(1);
    expect(!!saved).toBe(mode !== 'interrupted');
    expect(r.status).toBe(mode === 'truncated' ? 'unusable' : 'uncertain');
    expect((await f.ledger.accounting()).status).toBe(
      mode === 'truncated' ? 'available' : 'reconcile',
    );
  },
);
it('preserves original markup and binds exact assets without fetching links', async () => {
  const { p } = await fixture();
  const bytes = Buffer.from(
    '<html><img src="diagram.png"><img src="other.png"><script>doNotRun()</script></html>',
  );
  const digest = (b: Buffer) => 'sha256:' + createHash('sha256').update(b).digest('hex');
  const c = {
    ...p.captures[0]!,
    content_digest: digest(bytes),
    media_type: 'text/html',
    final_uri: 'https://example.test/a',
  };
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2xd8AAAAASUVORK5CYII=',
    'base64',
  );
  const asset = {
    parent: c.content_digest,
    uri: 'https://example.test/diagram.png',
    digest: digest(image),
    media: 'image/png' as const,
    bytes: image,
  };
  const m = await discoveryMaterial(p.intake, c, bytes, [asset]);
  expect(m.missing.map((x) => x.uri)).toEqual(['https://example.test/other.png']);
  const data = JSON.parse(planPublication(m, 8192).plan.payload).input[0].content;
  expect(data[1].text).toBe(bytes.toString());
  expect(data[3].image_url).toBe('data:image/png;base64,' + image.toString('base64'));
  await expect(
    discoveryMaterial(p.intake, c, bytes, [{ ...asset, parent: 'other' }]),
  ).rejects.toThrow();
  expect(() => planPublication(m, 2048)).toThrow();
  expect(() => planPublication(m, 100000)).toThrow();
});

it('separates exact catalogued asset reports from new gaps [assetgap]', async ({ task }) => {
  const known = 'https://example.test/missing.png';
  async function exercise(omissions: string[], coverage = 'incomplete') {
    const f = await fixture();
    const bytes = Buffer.from('<img src="missing.png">');
    const capture = {
      ...f.p.captures[0]!,
      content_digest: 'sha256:' + sha(bytes.toString()),
      media_type: 'text/html',
      final_uri: 'https://example.test/index',
    };
    const material = await discoveryMaterial(f.p.intake, capture, bytes);
    const inputs = [{ material, output: 12288 }],
      plan = discoverySchedule(inputs, f.terms);
    const raw = f.reply(
      [{ ...sample, citations: [{ location: 'html', quote: reading, region: '' }] }],
      {},
      { coverage, omissions, inspected: ['html'] },
    );
    const trial = await runPublicationDiscovery(
      inputs,
      f.terms,
      { ...f.grant, authorization: plan.digest },
      f.ledger,
      async () => raw,
      sink,
    );
    expect(trial.steps[0]?.packet?.coverage).toBe('incomplete');
    return trial.status;
  }
  const observed = {
    known: await exercise([known]),
    repeated: await exercise(['Image outside retained material: ' + known, known]),
    unreported: await exercise([]),
    mixed: await exercise([known, 'unreadable table']),
    similar: await exercise([known + '?edited'], 'complete'),
  };
  expect(observed).toEqual({
    known: 'settled',
    repeated: 'settled',
    unreported: 'incomplete',
    mixed: 'incomplete',
    similar: 'incomplete',
  });
  recordProof(
    task,
    'assetgap',
    Object.entries(observed).map(([id, result]) => ({
      scenario: 'html',
      id,
      result,
      evidence: [known, id],
    })),
  );
});

it('rechecks the next request against the settled batch and stops before exceeding it', async () => {
  const f = await fixture();
  const alt = await prepared('Other model, second publication');
  const material = await discoveryMaterial(alt.p.intake, alt.p.captures[0]!, alt.source.body.bytes);
  const inputs = [...f.inputs, { material, output: 12288 }];
  const terms = { ...f.terms, batch: f.plan.manifest.quote.amount };
  const { digest } = discoverySchedule(inputs, terms);
  let count = 0;
  const r = await runPublicationDiscovery(
    inputs,
    terms,
    { ...f.grant, authorization: digest },
    f.ledger,
    async () => {
      count++;
      return f.reply();
    },
    sink,
  );
  expect([count, r.status]).toEqual([1, 'budget']);
  expect(() => discoverySchedule([...f.inputs, ...f.inputs], terms)).toThrow();
  expect(() =>
    planPublication({ ...material, original: material.original.slice(1) }, 12288),
  ).toThrow();
  expect(
    (
      await runPublicationDiscovery(
        f.inputs,
        f.terms,
        { ...f.grant, authorization: 'changed' },
        f.ledger,
        async () => {
          throw Error();
        },
        sink,
      )
    ).status,
  ).toBe('scope_changed');
});
it('preserves a page image nomination without granting the reader inspection authority', async () => {
  const f = await fixture();
  const v = {
    ...sample,
    citations: [{ quote: 'cell', location: 'page:1', region: '0.1,0.1,0.2,0.1' }],
    visual: {
      medium: 'table',
      nature: 'rating',
      basis: 'rated',
      mode: 'charging',
      direction: 'output',
      domain: 'dc',
      measurement: 'charge_power_limit',
      uncertainty: 'inspect',
      regions: [{ role: 'value', page: 1, box: [0.1, 0.1, 0.2, 0.1], figure: 'table' }],
    },
  };
  const packet = readPublicationResponse(f.plan, f.reply([v]));
  expect(packet.findings[0]?.visual?.regions[0]?.capture).toBe(f.material.binding.capture);
  const report = productReviewPlan(f.p, { replay: documentReplay(f.p, [packet]) });
  expect(report.interpretation?.incremental).toEqual([]);
  expect(report.interpretation?.visuals?.length).toBe(1);
  v.visual.regions[0]!.box[0] = 1.5;
  expect(readPublicationResponse(f.plan, f.reply([v])).coverage).toBe('failed');
});
it('guards every supplied project and operating input and ordered binding', () => {
  const base = {
    project: { topology: ['a', 'b'], mission: { use: 3 } },
    equipment: ['one', 'two'],
    operation: { amps: 20, currentFactor: 1 },
  };
  const same = { ...base, operation: { currentFactor: 1, amps: 20 } };
  expect(
    compareOperatingRequests(freezeOperatingRequest(base), freezeOperatingRequest(same))
      .attributable,
  ).toBe(true);
  for (const item of [
    { ...base, operation: { amps: 20 } },
    { ...base, equipment: ['two', 'one'] },
    { ...base, project: { ...base.project, mission: { use: 4 } } },
  ])
    expect(() =>
      compareOperatingRequests(freezeOperatingRequest(item), freezeOperatingRequest(base)),
    ).toThrow();
});

it('admits an affordable publication under a larger schedule and recovers a sealed interrupted settlement', async () => {
  const f = await fixture();
  const amount = f.plan.manifest.quote.amount;
  const g = { ...f.grant, available_micro_usd: amount };
  let sent = 0,
    raw = '';
  const send = async () => {
    sent++;
    return f.reply();
  };
  const seal = async (x: { raw: string }) => {
    raw = x.raw;
    return sha(raw);
  };
  const until = Date.parse(f.terms.expires);
  const continuation = {
    funding: async (reflected: string) => ({
      authorization: f.terms.batch,
      receipt: g.receipt,
      until,
      advisoryPercent: 80,
      funds: {
        period: 'cycle',
        starts: 0,
        ends: until,
        asOf: Date.now(),
        expires: until,
        available: amount,
        reflected,
      },
    }),
    reopen: async () => raw,
  };
  const failed = await runPublicationDiscovery(
    f.inputs,
    f.terms,
    g,
    { ...f.ledger, append: async () => 'ledger_unavailable' },
    send,
    seal,
    continuation,
  );
  expect(failed.status).toBe('uncertain');
  const recovered = await runPublicationDiscovery(
    f.inputs,
    f.terms,
    g,
    f.ledger,
    send,
    seal,
    continuation,
  );
  expect(recovered.status).toBe('settled');
  expect(
    (await runPublicationDiscovery(f.inputs, f.terms, g, f.ledger, send, seal, continuation))
      .status,
  ).toBe('settled');
  expect(
    (
      await runPublicationDiscovery(f.inputs, f.terms, g, f.ledger, send, seal, {
        ...continuation,
        reopen: async () => raw + ' ',
      })
    ).status,
  ).toBe('reconcile');
  expect(sent).toBe(1);
  const separate = await fixture();
  expect(
    (
      await runPublicationDiscovery(
        separate.inputs,
        separate.terms,
        { ...separate.grant, available_micro_usd: amount },
        separate.ledger,
        send,
        seal,
      )
    ).status,
  ).toBe('settled');
});
