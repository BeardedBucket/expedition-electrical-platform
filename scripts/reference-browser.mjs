import { journal, channel } from './reference-observer.mjs';
import { readdirSync } from 'node:fs';
import { observer, guide, practiceValidity, privatePresenter } from './reference-practice.mjs';
// Test-only dependency injection. No credentials, external service, old inventory or real journal.
import { spawn } from 'node:child_process';
import { renameSync } from 'node:fs';
import { readFileSync as read, writeFileSync as write, realpathSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Buffer } from 'node:buffer';
import { setTimeout } from 'node:timers';
/* global structuredClone, fetch, WebSocket */
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const load = (f) => import(pathToFileURL(resolve(f)));
const { createStudy, windowsExecution, planReferenceStudy } = await load(
  'packages/ingestion-runtime/dist/reference-coordinator.js',
);
const { historicalBinding } = await load('packages/ingestion-runtime/dist/publication-dispatch.js');
const { fileResearchLedger } = await load('packages/ingestion-runtime/dist/accounting-journal.js');
// Run only on freshly generated fictional fixtures in a separate archive run.
// Only the intercepted channel can be opened here. No human usability credit.
const { prepareReviewArchiveDirectory: prepare } = await load('scripts/project-review-archive.mjs');
assert.match(process.argv[3], /^[A-Za-z0-9_-]+$/);
await prepare(process.cwd(), process.argv[2] + '-' + process.argv[3]);
const root = realpathSync(resolve(process.argv[2] + '-' + process.argv[3])),
  mode = process.argv[4] ?? 'browser';
assert.equal(dirname(root), resolve('../review-archive/runs'));
const get = (p) => JSON.parse(read(join(root, p)));
const put = (p, obj) => write(join(root, p), JSON.stringify(obj, null, 2), { flag: 'wx' });
const pause = (n) => new Promise((r) => setTimeout(r, n));
const hash = (x) => createHash('sha256').update(x).digest('hex');
const replies = get('fixture/replies.json');
const desktop = mode === 'desktop';
const guided = ['guided', 'drill', 'desktop'].includes(mode);
const resume = guided && process.argv[5] === 'reopen';
const models = Object.keys(replies);
if (!guided) assert.deepEqual(models, ['T-Q', 'U-X']);
else {
  assert.match(root, /practice-[a-f0-9]{32}-(guided|drill|desktop)$/);
  assert.equal(process.argv[3], mode);
}
// Deliberately exceed the former one-hour installation limit. Only the
// automated rehearsal's own isolated host advances, never Windows or a
// person's browser. No dispatch runs during either break.
const breakMs = 2 * 3600_000;
function exerciseBreak() {
  assert(desktop || mode === 'browser');
  const now = Date.now;
  Date.now = () => now() + breakMs;
}
if (desktop && resume) exerciseBreak();
const checkpoint = readdirSync(root).filter((n) => /^mock-\d+.json$/.test(n)).length;
const previousRun = resume && checkpoint ? get('mock-' + checkpoint + '.json') : {};
const order = ['A', 'B', 'C'].flatMap((side) => models.map((model) => model + '-' + side)),
  sent = previousRun.sent ?? [],
  records = previousRun.records ?? {},
  checks = previousRun.checks ?? [];

const { mkdirSync } = await import('node:fs'),
  { basename } = await import('node:path');
const { prepareWindowsExecution } = await load(
  'packages/ingestion-runtime/dist/reference-execution.js',
);
const { researchOperator } = await load('apps/ingestion-admin/dist/server/research.js');
const pool = root + '-intercept';
if (!resume)
  assert(
    !existsSync(join(root, 'study-grant.json')) && !existsSync(join(root, 'study-1-A-raw.json')),
  );
if (!resume) mkdirSync(pool);
else {
  assert.equal(realpathSync.native(pool), pool);
  await prepare(process.cwd(), pool);
}
const ledger = fileResearchLedger(join(pool, 'research-v3'), 'intercepted');
const initial = await ledger.accounting();
const owner = 'Fictional operator';
const validity = practiceValidity(Date.now());
const spec = resume
  ? JSON.parse(read(join(pool, 'installation.json')))
  : {
      mode: 'intercepted',
      operator: owner,
      project: 'proj_intercepted_Fiction',
      tariff: 'research.standard.2026-12-28.v2',
      policy: mode === 'strict' ? 'strict' : 'provider-counted.30m.v1',
      paddingPercent: 10,
      run: basename(root),
      pin: get('fixture/pin.json').pin,
      expires: new Date(validity.expires).toISOString(),
      accounting: historicalBinding(initial),
    };
const setting = JSON.stringify(spec);
if (!resume) write(join(pool, 'installation.json'), setting, { flag: 'wx' });
function observationFixture(inspection, answer, model) {
  function row(c) {
    const v = [
      c.kind,
      c.concept,
      c.literal,
      c.scope,
      c.meaning === c.literal ? '' : c.meaning === c.literal + ' rated' ? '+rated' : c.meaning,
      c.unit,
      c.uncertainty,
    ];
    while (!v.at(-1)) v.pop();
    return {
      s: c.subject === model ? null : c.subject,
      c: c.conditions,
      r: c.restrictions,
      n: [],
      rows: [{ e: c.evidence.map((e) => [e.page, e.locator, e.passage, ...e.box]), v: [v] }],
    };
  }
  return answer.claims
    ? { inspection, absences: answer.absences, groups: answer.claims.map(row) }
    : {
        inspection,
        checks: answer.checks,
        findings: answer.findings.map((f) => ({ ...f, proposal: f.proposal && row(f.proposal) })),
      };
}
let shift = 0;
const gates = {},
  starts = previousRun.starts ?? [];
const control = observer((state) => {
  if (mode === 'practice') console.log('Held', state.waiting, '· next, play or help');
});
let during = false;
let phase = () => 'opening';
const interrupt = () =>
  renameSync(join(root, 'study-1-A-settled.json'), join(root, 'interrupted-copy.json'));
async function invoiceMismatch() {
  const { binding } = await load('packages/ingestion-runtime/dist/accounting.js');
  const item = (await ledger.accounting()).transactions[0];
  const { entry } = await ledger.record(item.id);
  assert.equal(
    await ledger.append({
      ...binding(entry),
      kind: 'bill',
      invoice_sha256: hash('conflicting invoice'),
      previous: null,
      amount: item.recognized + 1,
    }),
    'ok',
  );
}
async function adjust(fault) {
  const entry = await ledger.accounting();
  if (fault === 'fund') assert(!entry.held_micro_usd);
  const expires = fault === 'lapse' ? Date.now() - 1 : allocated.expires;
  const data = { ...allocated, expires, available: fault === 'short' ? 1 : allocated.available };
  if (fault === 'fund')
    Object.assign(data, {
      prefix: historicalBinding(entry),
      observed: Date.now(),
      available: 25000000 - entry.committed_micro_usd,
    });
  write(join(pool, 'allocation.json'), JSON.stringify(data));
}
let selectedFault;
const intercept = {
  afterReceipt: async () => {
    // Preserve only the intercepted transport's fictional continuation.
    // Windows still reconciles dispatch and settlement from its own receipts.
    if (guided)
      put('mock-' + starts.length + '.json', { sent, records, counts, countCalls, starts, checks });
    during = false;
    if (['short', 'lapse'].includes(selectedFault)) await adjust(selectedFault);
    selectedFault = undefined;
  },
  observe: (read) => {
    phase = read;
  },
  sessionTime: () => Date.now() + shift,
  pool: basename(pool),
  respond: async (raw, stage) => {
    starts.push(stage);
    during = true;
    if (
      guided ||
      mode === 'practice' ||
      mode === 'active' ||
      mode === 'lapse' ||
      mode === 'short'
    ) {
      selectedFault = await control.gate(stage);
    }
    if (
      !gates[stage] &&
      (mode === 'browser' ||
        (stage === 'count' && ['cancel', 'changed'].includes(mode)) ||
        (stage === 'generate' && mode === 'truncated'))
    )
      await new Promise((r) => (gates[stage] = r));
    return {
      status:
        mode === 'http' && stage === 'generate'
          ? 429
          : mode === 'counthttp' && stage === 'count'
            ? 403
            : 200,
      body: stage === 'count' ? await simulateCount(raw) : await send(raw),
    };
  },
};
const opts = await prepareWindowsExecution(process.cwd(), intercept),
  plan = await planReferenceStudy(opts),
  digest = plan.digest;
const { studyBuild, checks: releaseChecks } = await load(
  'packages/ingestion-runtime/dist/reference-release.js',
);
const release = {
  mode: spec.mode,
  scope: digest,
  operator: owner,
  configuration: hash(setting),
  pin: spec.pin,
  accounting: spec.accounting,
  expires: Date.parse(spec.expires),
  build: await studyBuild(process.cwd()),
};
const log = journal(root, release.build, mode !== 'guided');
let privateDisplay;
if (mode === 'browser')
  intercept.presentLocally = (value) => {
    privateDisplay = value;
  };
intercept.practiceEvent = log.effect;
if (resume) {
  const raw = read(join(pool, 'readiness.json'), 'utf8');
  assert.deepEqual(JSON.parse(raw).release, release);
  intercept.release = hash(raw);
} else {
  const inspected = Date.now();
  const proofs = Object.fromEntries(
    releaseChecks.map((c) => {
      const source = JSON.stringify({
        check: c,
        binding: hash(JSON.stringify(release)),
        decision: 'pass',
        observed: inspected,
        expires: release.expires,
        evidence: 'Simulated ' + c + ' exercise only',
      });
      write(join(pool, 'assessment-' + c + '.json'), source, { flag: 'wx' });
      return [c, hash(source)];
    }),
  );
  const readiness = JSON.stringify({
    version: 'offline.release.v1',
    release,
    inspected,
    proofs,
  });
  assert.equal(Object.keys(proofs).length, 9);
  intercept.release = hash(readiness);
  await assert.rejects(windowsExecution(process.cwd(), digest, intercept));
  write(join(pool, 'readiness.json'), readiness, { flag: 'wx' });
  const heldProof = join(pool, 'assessment-operatorExercise.json');
  renameSync(heldProof, heldProof + '.held');
  try {
    await assert.rejects(windowsExecution(process.cwd(), digest, intercept));
  } finally {
    renameSync(heldProof + '.held', heldProof);
  }
  await assert.rejects(
    windowsExecution(process.cwd(), digest, { ...intercept, release: hash('other') }),
  );
}
const allocated = resume
  ? JSON.parse(read(join(pool, 'initial-allocation.json')))
  : {
      mode: spec.mode,
      operator: owner,
      scope: digest,
      configuration: hash(setting),
      project: spec.project,
      tariff: spec.tariff,
      modelsEnabled: true,
      processingPermitted: true,
      countNoCharge: true,
      prefix: spec.accounting,
      observed: Date.now(),
      ...validity,
      exclusive: true,
      includedOnly: true,
      paidOverflowBlocked: true,
      period: 'fictional-research',
      available: mode === 'under' ? 1 : 25000000,
    };
if (!resume) {
  write(join(pool, 'allocation.json'), JSON.stringify(allocated), { flag: 'wx' });
  if (guided)
    write(join(pool, 'initial-allocation.json'), JSON.stringify(allocated), { flag: 'wx' });
}
const reopen = () => windowsExecution(process.cwd(), digest, intercept);
await assert.rejects(windowsExecution(process.cwd(), hash('foreign'), intercept));
await assert.rejects(createStudy(opts, { ledger }));

const counts = previousRun.counts ?? [],
  countCalls = previousRun.countCalls ?? [];
const modeled = [24366, 296744, 24366, 296744, 77683, 374637];
async function simulateCount(raw) {
  const wire = JSON.parse(raw);
  assert.deepEqual(Object.keys(wire), [
    'model',
    'instructions',
    'input',
    'reasoning',
    'text',
    'truncation',
  ]);
  const model = JSON.parse(wire.input[0].content[0].text).model;
  const id = order[sent.length];
  assert.equal(id.slice(0, -2), model);
  assert(!countCalls.includes(id));
  const pages = model === models[0] ? 2 : 40;
  const challenge = wire.input.length > 1;
  assert.equal(wire.input[0].content[1].detail, 'high');
  if (challenge) {
    for (const k of ['1-A', '2-A', '1-B', '2-B']) assert.ok(get(k + '.seal'));
    assert.equal(wire.input.at(-2).type, 'configuration_update');
    assert.deepEqual(wire.input.slice(1, -2), records[model + '-B'].items);
  }
  const input =
    mode === 'budget'
      ? 900000
      : mode === 'modeled'
        ? modeled[sent.length]
        : 1000 + pages * 1100 + (challenge ? 7000 : 0);
  counts.push({ id, input, digest: hash(raw) });
  countCalls.push(id);
  if (mode === 'countlost') throw Error('no count response');
  if (mode === 'countstale') {
    const t = Date.parse(opts.terms.expires) + 1;
    Date.now = () => t;
  }
  if (mode === 'countempty') return '{}';
  return JSON.stringify({
    object: 'response.input_tokens',
    input_tokens: mode === 'countlarge' ? 922001 : input,
  });
}
async function send(payload) {
  const w = JSON.parse(payload),
    id = order[sent.length],
    model = JSON.parse(w.input[0].content[0].text).model;
  const projected = Object.fromEntries(
    ['model', 'instructions', 'input', 'reasoning', 'text', 'truncation'].map((k) => [k, w[k]]),
  );
  if (mode === 'strict') {
    counts.push({ id, input: 10000, digest: hash(JSON.stringify(projected)) });
  }
  assert.equal(counts.at(-1).id, id);
  assert.equal(counts.at(-1).digest, hash(JSON.stringify(projected)));
  const side = id.slice(-1);
  assert.equal(id, model + '-' + side);
  const key = model === models[0] ? 1 : 2;
  const brief = side === 'C' ? JSON.parse(w.input.at(-1).content) : null;
  assert.equal(w.input.length, brief ? 7 : 1);
  assert.equal(w.store, false);
  assert.equal(w.tools, undefined);
  assert.equal(
    w.input[0].content[1].file_data.split(',')[1],
    read(join(root, 'fixture', key + '.pdf')).toString('base64'),
  );
  if (brief) {
    for (const k of ['1-A', '2-A', '1-B', '2-B']) assert.ok(get(k + '.seal'));
    assert.deepEqual(w.input[0], records[model + '-B'].original);
    assert.deepEqual(w.input.slice(1, -2), records[model + '-B'].items);
    assert.equal(w.input.at(-2).reasoning.effort, 'xhigh');
    assert.equal(w.input.at(-2).type, 'configuration_update');
    assert.deepEqual(brief.other_reading, records[model + '-A'].answer);
    assert(!JSON.stringify(brief).includes('opaque'));
    assert.equal(brief.sealed_pair, get(key + '-challenge.json').sealed_pair);
    checks.push({
      id,
      original: hash(JSON.stringify(w.input[0])),
      B: hash(JSON.stringify(w.input.slice(1, -2))),
      A: hash(JSON.stringify(brief.other_reading)),
      sealed: brief.sealed_pair,
    });
  }
  const value = structuredClone(replies[model][side]);
  if (brief) value.answer.sealed_pair = brief.sealed_pair;
  if (mode === 'ambiguity' && sent.length === 3) {
    value.answer.claims.pop();
    value.answer.absences = [
      { page: 40, locator: 'whole page', reason: 'Uncertain variant coverage' },
    ];
  }
  if (mode === 'render') value.inspection[0].visible = false;
  if (mode === 'contamination') value.inspection[0].concern = 'Another inventory visible';
  if (mode === 'empty') value.answer.claims = [];
  const text = JSON.stringify(observationFixture(value.inspection, value.answer, model));
  records[id] = { text, answer: value.answer, original: w.input[0] };
  sent.push(id);

  if ((selectedFault ?? mode) === 'expired') {
    const t = Date.now() + 11 * 60000;
    Date.now = () => t;
  }
  if (mode === 'missing') {
    const key = (await ledger.accounting()).transactions[0].id;
    write(join(pool, key + '.generate.received'), 'interrupted sealed receipt', { flag: 'wx' });
  }
  if ((selectedFault ?? mode) === 'uncertain') {
    during = false;
    throw Error('test interruption');
  }
  const input_tokens =
      mode === 'overrun'
        ? 922001
        : (selectedFault ?? mode) === 'different'
          ? counts.at(-1).input + 1
          : counts.at(-1).input,
    output_tokens = mode === 'modeled' ? w.max_output_tokens : Math.ceil(text.length / 3);
  const envelope = {
    id: 'resp_Fiction_' + id,
    object: 'response',
    model: w.model,
    service_tier: 'default',
    store: false,
    status: (selectedFault ?? mode) === 'truncated' ? 'incomplete' : 'completed',
    ...((selectedFault ?? mode) === 'truncated'
      ? { incomplete_details: { reason: 'max_output_tokens' } }
      : {}),
    error: null,
    max_output_tokens: w.max_output_tokens,
    tools: [],
    usage: {
      input_tokens_details: {
        cached_tokens: 10,
        cache_write_tokens: 20,
        cache_write_tokens_details: { ttl_30m_tokens: 20, ttl_12h_tokens: 0 },
      },
      output_tokens_details: { reasoning_tokens: 100 },
      input_tokens,
      output_tokens,
      total_tokens: input_tokens + output_tokens,
    },
    output: [
      { type: 'reasoning', summary: [], id: 'rs1', encrypted_content: 'opaque-' + id },
      {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        phase: 'commentary',
        status: 'completed',
        content: [{ type: 'output_text', text: 'Fictional page inspection' }],
      },
      {
        type: 'reasoning',
        summary: [],
        id: 'rs2',
        status: 'completed',
        encrypted_content: 'opaque2-' + id,
      },
      {
        type: 'message',
        id: 'msg_2',
        phase: 'final_answer',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text, annotations: [] }],
      },
    ],
  };
  if (mode === 'modeled')
    envelope.usage.input_tokens_details = {
      cached_tokens: 0,
      cache_write_tokens: 0,
      cache_write_tokens_details: { ttl_30m_tokens: 0, ttl_12h_tokens: 0 },
    };
  records[id].items = envelope.output;
  if (['strict', 'refuse'].includes(mode))
    envelope.output.at(-1).content = [{ type: 'refusal', refusal: 'Fictional refusal' }];
  if (mode === 'opaque') delete envelope.output[2].encrypted_content;
  if (mode === 'broken') envelope.output[2].status = 'incomplete';
  if (mode === 'phase') delete envelope.output[1].phase;
  if (mode === 'meter') delete envelope.usage.input_tokens_details;
  if (mode === 'mismatch') envelope.model = 'replacement';
  if (mode === 'foreign') envelope.previous_response_id = 'not-authorized';
  if (mode === 'invalid') return '';
  return JSON.stringify(envelope);
}
async function idle(t) {
  for (let i = 0; i < 600; i++) {
    const s = t.snapshot();
    if (s.phase !== 'reading') return s;
    await pause(200);
  }
  throw Error('stalled');
}
async function summarize(t) {
  const snap = await idle(t);
  return {
    phase: snap.phase,
    coverage: snap.coverage,
    liability: snap.liability,
    budget: snap.budget,
    reason: snap.reason,
    steps: snap.steps,
    summary: snap.summary,
    issue: snap.issue,
    accounting: await ledger.accounting(),
    count: sent.length,
  };
}
if (guided) {
  // No display is ever opened by preparation. Even a local code requires
  // an explicit same-origin request from the person's private tab.
  const display = privatePresenter(desktop);
  let failOnce = desktop;
  const displayed = [];
  intercept.presentLocally = async (value) => {
    if (mode === 'drill') throw Error('Display disabled in observer drills');
    if (failOnce) {
      failOnce = false;
      privateDisplay = value;
      throw Error('Simulated display fault');
    }
    const info = await display.show(value);
    if (desktop) {
      // Disposable pairing only. No channel back to the observer,
      // no desktop screenshot and no retained value.
      displayed.push(info);
      privateDisplay = value;
    }
  };
  const start = () => researchOperator(process.cwd(), digest, intercept);
  let host = await start();
  const status = () => ({
    session: basename(root),
    operator: host.origin + '/pair',
    stage: phase(),
    barrier: control.status(),
    dispatched: starts.length,
    simulated: mode !== 'guided',
  });
  let close;
  async function manage(verb) {
    if (verb === 'session') {
      shift += 9 * 3600_000;
      return;
    }
    if (['restart', 'invoice', 'interrupt', 'fund', 'shutdown'].includes(verb)) {
      assert(!control.status().waiting && !during && phase() !== 'reading');
      if (verb === 'fund') {
        assert.equal(phase(), 'paused');
        return adjust('fund');
      }
      if (verb === 'interrupt' || verb === 'invoice') {
        assert(phase() === 'paused' && existsSync(join(root, 'study-1-A-settled.json')));
        if (verb === 'interrupt') {
          assert(!existsSync(join(root, 'interrupted-copy.json')));
          interrupt();
        } else await invoiceMismatch();
      }
      display.dismiss();
      host.server.closeAllConnections();
      await new Promise((r) => host.server.close(r));
      if (verb === 'shutdown') {
        close();
        return;
      }
      host = await start();
      return;
    }
    control.command(verb);
  }
  close = channel(root, log, status, manage);
  if (desktop) {
    try {
      await browser(host, displayed);
    } finally {
      display.dismiss();
      close();
    }
  }
} else if (mode === 'practice') {
  const display = privatePresenter(false);
  intercept.presentLocally = async (value) => {
    await display.show(value);
  };
  let host = await researchOperator(process.cwd(), digest, intercept);
  const show = () => console.log(guide, host.origin + '/pair');
  show();
  const { createInterface } = await import('node:readline');
  const terminal = createInterface({ input: process.stdin });
  for await (const line of terminal) {
    const command = line.trim().toLowerCase();
    try {
      if (command === '') console.log('Request pairing privately in the operator when ready.');
      else if (command === 'status')
        console.log(phase(), control.status(), starts, host.origin + '/pair');
      else if (command === 'help') show();
      else if (command === 'code' || command === 'session') {
        shift += command === 'code' ? 301000 : 9 * 3600000;
        display.dismiss();
        console.log('Fictional access clock advanced. Reconnect through the operator.');
      } else if (command === 'quit' || command === 'reset') {
        display.dismiss();
        host.server.closeAllConnections();
        host.server.close();
        process.exit(command === 'quit' ? 0 : 22);
      } else if (['restart', 'interrupt', 'invoice', 'fund'].includes(command)) {
        assert(!control.status().waiting && !during, 'Finish the simulated operation first');
        if (command !== 'restart' && phase() !== 'paused') throw Error('Pause first');
        if (phase() === 'reading') throw Error('Wait for durable settlement');
        if (
          (command === 'interrupt' || command === 'invoice') &&
          !existsSync(join(root, 'study-1-A-settled.json'))
        )
          throw Error('Finish one generation first');
        if (command === 'interrupt' && existsSync(join(root, 'interrupted-copy.json')))
          throw Error('Already exercised');
        if (command === 'fund') {
          await adjust('fund');
          console.log('Fictional funding updated. Resume in operator.');
          continue;
        }
        if (command === 'interrupt') interrupt();
        if (command === 'invoice') await invoiceMismatch();
        display.dismiss();
        host.server.closeAllConnections();
        host.server.close();
        host = await researchOperator(process.cwd(), digest, intercept);
        show();
      } else {
        control.command(command);
        console.log(control.status());
      }
    } catch {
      console.log('Action unavailable. Check status and help.');
    }
  }
} else if (
  ![
    'short',
    'lapse',
    'active',
    'browser',
    'truncated',
    'cancel',
    'expired',
    'changed',
    'uncertain',
    'pagehold',
  ].includes(mode)
) {
  const s = await reopen();
  const authorize = async (change = {}) =>
    s.act(owner, {
      intent: 'authorize',
      confirmed: true,
      digest,
      authorizeCounts: true,
      acceptCountRisk: true,
      ...change,
    });
  await assert.rejects(authorize({ digest: hash('stale') }));
  if (mode !== 'strict') await assert.rejects(authorize({ acceptCountRisk: false }));
  assert.deepEqual(await ledger.accounting(), initial);

  await authorize();
  await assert.rejects(authorize());
  const first = await summarize(s);
  console.log(mode, first.phase, first.issue, first.count, first.accounting.held_micro_usd);
  const second = await summarize(await reopen());
  assert.deepEqual(second.accounting, first.accounting);
  assert.equal(first.phase, mode === 'under' ? 'paused' : 'blocked');
  if (['strict', 'truncated', 'refuse', 'opaque'].includes(mode))
    assert.equal(first.accounting.held_micro_usd, 0);
  if (['different', 'missing', 'uncertain', 'meter', 'http', 'invalid'].includes(mode))
    assert(first.accounting.held_micro_usd > 0);
  if (mode === 'different') assert.equal(first.accounting.transactions[0].state, 'disputed');
  if (mode === 'strict') counts.length = 0;
  assert.equal(countCalls.length, ['under', 'strict'].includes(mode) ? 0 : 1);
  assert.equal(sent.length, mode === 'under' || mode.startsWith('count') ? 0 : 1);
  put('test.json', { observations: log.report(), mode, first, second, sent, checks, counts });
} else await browser();
async function browser(existingHost, displayed) {
  const site = resolve('apps/ingestion-admin/dist/browser');
  let {
    server,
    origin: base,
    issuePairing,
  } = existingHost ?? (await researchOperator(process.cwd(), digest, intercept));
  assert.equal((await fetch(base + '/api/ingestion/research')).status, 403);
  assert.equal(
    (
      await fetch(base + '/api/ingestion/research', {
        headers: { cookie: 'research=' + hash('foreign') },
      })
    ).status,
    403,
  );
  assert.equal((await fetch(base + '/api/ingestion/jobs')).status, 403);
  const profile = join(root, resume ? 'reopened-test-profile' : 'isolated-test-profile');
  const edge = spawn(
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    [
      '--headless=new',
      '--inprivate',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-sync',
      '--disable-extensions',
      '--disable-gpu',
      '--hide-scrollbars',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  let ws, evalUi;
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 120 && !existsSync(portFile); i++) await pause(150);
    const port = parseInt(read(portFile, 'utf8'));
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    let tab = tabs.find((x) => x.type === 'page' && x.url === 'about:blank');
    async function connect() {
      const url = tab.webSocketDebuggerUrl;
      assert(url.startsWith('ws://127.0.0.1:' + port + '/'));
      ws = new WebSocket(url);
      await new Promise((r) => (ws.onopen = r));

      ws.onmessage = (e) => {
        const x = JSON.parse(e.data);
        if (pending.has(x.id)) {
          pending.get(x.id)(x);
          pending.delete(x.id);
        }
      };
    }
    let seq = 0;
    const pending = new Map();
    await connect();
    function rpc(method, params = {}) {
      return new Promise((ok, fail) => {
        const id = ++seq;
        pending.set(id, (x) => (x.error ? fail(Error(method)) : ok(x.result)));
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
    await rpc('Emulation.setDeviceMetricsOverride', {
      width: 1540,
      height: 1160,
      mobile: false,
      deviceScaleFactor: 1,
    });
    const js = (evalUi = async (code) => {
      const result = await rpc('Runtime.evaluate', {
        expression:
          '(()=>{const d=document,f=d.querySelector("iframe")?.contentDocument,g=id=>f?.getElementById(id),b=text=>[...d.querySelectorAll("button")].find(x=>x.textContent===text);' +
          code +
          '})()',
        returnByValue: true,
      });
      if (result.exceptionDetails)
        throw Error(result.exceptionDetails.exception?.description ?? 'browser exception');
      return result.result.value;
    });
    async function wait(cond) {
      for (let i = 0; i < 500; i++) {
        if (await js('return !!(' + cond + ')').catch(() => false)) return;
        await pause(100);
      }
      throw Error('timeout ' + cond);
    }
    async function capture(file) {
      await pause(140);
      const r = await rpc('Page.captureScreenshot', { format: 'png' });
      write(join(root, file + '.png'), Buffer.from(r.data, 'base64'), { flag: 'wx' });
    }

    const go = async () => {
      await rpc('Page.navigate', { url: base + '/#/research' });
      await wait('d.querySelector(".reference-work")');
    };
    shift += 24 * 3600_000;
    async function submitPairing(value) {
      // Keep the value out of evaluated JavaScript, diagnostic error
      // text, screenshots and assertion diffs. The observer has no RPC.
      await js('d.querySelector("[name=code]").focus()');
      await rpc('Input.insertText', { text: value });
      await js('d.querySelector("[name=code]").form.requestSubmit()');
    }
    async function localDisplay() {
      privateDisplay = undefined;
      await js('d.body.dataset.requested="yes";d.forms[0].querySelector("button").click()');
      await wait('!d.body.dataset.requested && d.querySelector("[name=code]")');
      assert(privateDisplay);
    }
    async function pair(bad = false) {
      await rpc('Page.navigate', { url: base + '/pair' });
      await wait('d.querySelector("[name=code]")');
      if (mode === 'browser' || desktop) await localDisplay();
      const code = mode === 'browser' || desktop ? privateDisplay : issuePairing();
      privateDisplay = undefined;
      if (bad) shift += 301000;
      if (bad) await capture('00-pair');
      await submitPairing(code);
      if (bad) {
        await wait('d.body.innerText.includes("Code expired")');
        await capture('00-expired');
        return;
      }
      await wait('d.querySelector(".reference-work")');
    }
    if (desktop) {
      const runNumber = resume ? 2 : 1;
      if (resume) {
        assert.equal(log.progress().open, 'return');
        assert.equal(log.progress().latest.prediction, 'access-only');
        assert.equal(get('desktop-1.json').scope, digest);
      } else {
        log.command('goal', 'access');
        log.command('exposure', 'fresh-example');
        log.command('prediction', 'access-only');
      }
      // This mode uses the actual supervised desktop launcher. The
      // browser remains headless and the isolated display is never
      // switched to the user's input desktop.
      await rpc('Emulation.setDeviceMetricsOverride', {
        width: 1093,
        height: 614,
        mobile: false,
        deviceScaleFactor: 1.25,
      });
      await rpc('Page.navigate', { url: base + '/pair' });
      await wait('d.querySelector("[name=code]")');
      const timing = await js('return d.body.innerText');
      assert(timing.includes('five minutes') && timing.includes('eight-hour'));
      await capture('desktop-' + runNumber + '-pair');
      await js('d.forms[0].querySelector("button").click()');
      await wait('d.body.innerText.includes("Private display unavailable")');
      await capture('desktop-' + runNumber + '-recovery');
      assert(privateDisplay);
      await js('d.querySelector("a").click()');
      await wait('d.querySelector("[name=code]")');
      await submitPairing(privateDisplay);
      privateDisplay = undefined;
      await wait('d.body.innerText.includes("Code expired")');
      await pair();
      assert(displayed.length === 1 && displayed[0].visible && displayed[0].layout);
      await wait('b("Authorize bounded study")?.disabled');
      const proposal = await js('return d.body.innerText');
      assert(
        proposal.includes('Intercepted transport') &&
          !proposal.includes('No current financial observation'),
      );
      await capture('desktop-' + runNumber + '-monitor');
      assert(!existsSync(join(root, 'study-grant.json')) && !starts.length);
      log.command('close');
      log.command('reason', 'insufficient-evidence');
      log.command('outcome', 'UNVERIFIED');
      if (!resume) {
        log.command('goal', 'return');
        log.command('exposure', 'prior');
        log.command('prediction', 'access-only');
      }
      const grant = JSON.parse(read(join(pool, 'allocation.json')));
      assert(grant.expires === release.expires && grant.ends === release.expires);
      assert(Date.now() < release.expires);
      put('desktop-' + runNumber + '.json', {
        scope: digest,
        build: release.build,
        simulated: true,
        unverified: true,
        realWinFormsOnSeparateDesktop: displayed[0],
        fontPoints: 20,
        browser: await js('return navigator.userAgent'),
        browserMode: 'headless',
        cssViewport: [1093, 614],
        deviceScaleFactor: 1.25,
        failureExplained: true,
        failedPairingInvalidated: true,
        advancedMs: resume ? breakMs : 0,
        restarted: resume,
        installation: hash(setting),
        expires: release.expires,
        dispatches: starts.length,
        grant: false,
        observation: log.report(),
      });
      return;
    }
    await pair(true);
    await pair();
    await wait('b("Authorize bounded study")?.disabled');
    const shown = await js('return d.body.innerText');
    assert(shown.includes('Intercepted transport'));
    await capture('01-proposal');
    assert(!shown.includes('No current financial observation'));
    await js('b("Authorize bounded study").scrollIntoView({block:"end"})');
    await capture('01-terms');
    const enterLimit = async (n) =>
      js(
        'const x=d.querySelector(".reference-work input[inputmode=decimal]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(x,"' +
          n +
          '");x.dispatchEvent(new Event("input",{bubbles:true}))',
      );
    if (mode === 'short') await enterLimit('20.000001');
    if (mode === 'expired')
      await js(
        'const x=d.querySelector(".reference-work input[type=datetime-local]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(x,new Date(Date.now()+600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,-1));x.dispatchEvent(new Event("input",{bubbles:true}))',
      );
    await js('d.querySelectorAll(".reference-work input[type=checkbox]").forEach(x=>x.click())');
    await wait('!b("Authorize bounded study").disabled');
    await js('b("Authorize bounded study").click()');
    const states = [];
    const see = (str) => 'd.body.innerText.includes(' + JSON.stringify(str) + ')';
    const click = async (name) => {
      await wait('b(' + JSON.stringify(name) + ')&&!b(' + JSON.stringify(name) + ').disabled');
      await js('b(' + JSON.stringify(name) + ').click()');
    };
    async function held(stage, action = 'pause') {
      for (let i = 0; i < 650 && !gates[stage]; i++) await pause(100);
      assert(gates[stage], 'missing interception ' + stage);
      await click(action === 'pause' ? 'Pause this study' : 'Cancel this study');
      await wait(see('Work continues until confirmed'));
      await js('d.querySelector("legend").scrollIntoView({block:"center"})');
      if (stage === 'count') await capture('07-confirm');
      await click('Keep current state');
      await click(action === 'pause' ? 'Pause this study' : 'Cancel this study');
      await js(
        'window.tryOld=async()=>{let v=await (await fetch("/api/ingestion/research")).json();window.attempt=async()=>{let r=await fetch("/api/ingestion/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({intent:"pause",confirmed:true,digest:v.plan.digest,control:v.control})});window.old=r.status}};window.tryOld()',
      );
      await wait('window.attempt');
      await click(action === 'pause' ? 'Confirm pause' : 'Confirm permanent cancellation');
      await wait(see('pending for this study'));
      await js('window.attempt()');
      await wait('window.old>=400');
      states.push({
        stage,
        action,
        pending: true,
        stale: await js('return window.old'),
        dispatches: starts.slice(),
      });
      await capture('08-' + stage);
      gates[stage]();
    }
    async function closeMonitor() {
      const previous = tab.id;
      tab = await (
        await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })
      ).json();
      ws.close();
      await fetch('http://127.0.0.1:' + port + '/json/close/' + previous);
      await connect();
      await pause(350);
      assert(
        !(await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).some(
          (item) => item.id === previous,
        ),
      );
    }
    async function barrier(stage) {
      for (let i = 0; i < 1200 && control.status().waiting !== stage; i++) await pause(100);
      assert.equal(control.status().waiting, stage);
    }
    if (['active', 'short', 'lapse'].includes(mode)) {
      await barrier('count');
      await capture('02-running');
      await closeMonitor();
      control.command('next');
      await barrier('generate');
      assert.deepEqual(starts, ['count', 'generate']);
      await pair();
      await wait(see('Reading and settling'));
      if (mode === 'active') {
        await closeMonitor();
        control.command('next');
        await barrier('count');
        assert.equal((await ledger.accounting()).transactions[0].state, 'usage');
        await pair();
        await click('Pause this study');
        await click('Confirm pause');
        await wait(see('pending for this study'));
        control.command('next');
        await wait(see('Paused by owner'));
      } else {
        control.command(mode);
        await wait(see('Resume existing authorization') + '||' + see('No automatic retry'));
      }
      const paused = await summarize(await reopen());
      assert.equal(paused.phase, 'paused', JSON.stringify([paused.reason, paused.issue]));
      if (mode !== 'active') {
        assert.equal(paused.reason, mode === 'lapse' ? 'funding_expired' : 'insufficient_funding');
        await capture('15-funding-stop');
        await adjust('fund');
        if (mode === 'short') {
          assert.equal(get('study-grant.json').authorization, 20000001);
          await enterLimit('23.25');
          await js('d.querySelector(".reference-work input[type=checkbox]").click()');
          await click('Approve changed limits and resume');
        } else await click('Resume existing authorization');
        await barrier('count');
        await click('Cancel this study');
        await click('Confirm permanent cancellation');
        await wait(see('pending for this study'));
        control.command('next');
        await wait(see('Cancelled permanently'));
      }
      put('test.json', {
        observations: log.report(),
        mode,
        starts,
        paused,
        sent,
        activeClosure: true,
      });
      return;
    }
    if (mode === 'browser' || mode === 'cancel' || mode === 'changed') {
      await held('count', mode === 'cancel' ? 'cancel' : 'pause');
      await wait(see(mode === 'cancel' ? 'Cancelled permanently' : 'Paused by owner'));
      assert.deepEqual(starts, ['count']);
      const grant = hash(read(join(root, 'study-grant.json')));
      const countDigest = hash(read(join(root, 'study-1-A-count.json')));
      if (mode === 'cancel') {
        const again = await reopen();
        const second = await summarize(again);
        assert.equal(second.reason, 'cancelled');
        await assert.rejects(
          again.act(owner, { digest, intent: 'resume', control: again.snapshot().control }),
        );
        assert.deepEqual(initial, second.accounting);
        await capture('09-cancel');
        put('test.json', { observations: log.report(), mode, states, starts, second });
        return;
      }
      if (mode === 'changed') {
        const altered = get('study-grant.json');
        altered.authorization--;
        write(join(root, 'study-grant.json'), JSON.stringify(altered));
        await click('Resume existing authorization');
        await wait(see('refused'));
        await assert.rejects(reopen());
        assert.deepEqual(initial, await ledger.accounting());
        await capture('09-changed');
        put('test.json', { observations: log.report(), mode, states, starts, refused: true });
        return;
      }
      // A closed monitor and lost browser session must not consume a grant.
      await closeMonitor();
      states.push({ closedAndReopened: true });
      // A fresh private window can discard the prior session cookie.
      // Exercise reconnect explicitly. No grant goes through the browser.
      await pair();
      await wait(see('Paused by owner'));
      shift += 9 * 3600_000;
      await click('Resume existing authorization');
      await wait(see('Session expired'));
      await capture('09-session');
      await pair();
      await wait(see('Paused by owner'));
      assert.equal(await js('return !!b("Authorize bounded study")'), false);
      await click('Resume existing authorization');
      await held('generate');
      await wait(see('Paused by owner'));
      assert.deepEqual(starts, ['count', 'generate']);
      assert.equal(hash(read(join(root, 'study-1-A-count.json'))), countDigest);
      assert.equal((await ledger.accounting()).transactions[0].state, 'usage');
      // Shut down both the monitor and its server, reconnect the same private
      // installation without a second authorization. Rebuild after interruption.
      const before = await ledger.accounting();
      await rpc('Page.navigate', { url: 'about:blank' });
      server.closeAllConnections();
      server.close();
      // Simulate loss between the durable charge and local settlement copy.
      // Move only the derived receipt in this disposable fixture. Keep
      // both the original and the recovered bytes for direct comparison.
      const settledPath = join(root, 'study-1-A-settled.json');
      const original = hash(read(settledPath));
      interrupt();
      ({
        server,
        origin: base,
        issuePairing,
      } = await researchOperator(process.cwd(), digest, intercept));
      await pair();
      await wait(see('Paused by owner'));
      assert.equal(hash(read(join(root, 'study-grant.json'))), grant);
      assert.deepEqual(await ledger.accounting(), before);
      assert.equal(hash(read(settledPath)), original);
      states.push({
        restart: true,
        reconstructedSettlement: original,
        grant,
        countDigest,
        sessionExpired: true,
        pairedAgain: true,
        settled: before.transactions.length,
      });
      await capture('10-restart');
      await click('Resume existing authorization');
    } else if (['truncated', 'uncertain', 'expired'].includes(mode)) {
      if (mode === 'truncated') await held('generate');
      await wait(
        see(mode === 'expired' ? 'Refresh eligible funding' : 'No automatic retry') +
          '||' +
          see('Permission expired'),
      );
      if (mode === 'truncated') await wait(see('Output limit reached'));
      if (mode !== 'expired') await wait(see('No next operation is authorized here.'));
      assert(!(await js('return d.body.innerText.includes("Proposed next maximum")')));
      await capture('11-' + mode);
      const first = await ledger.accounting();
      const second = await summarize(await reopen());
      assert.deepEqual(first, second.accounting);
      assert.deepEqual(starts, ['count', 'generate']);
      assert.equal(second.phase, mode === 'expired' ? 'paused' : 'blocked');
      assert.equal(first.held_micro_usd > 0, mode === 'uncertain');
      if (mode === 'truncated') assert.equal(first.transactions[0].state, 'usage');
      if (mode === 'expired') {
        // Fictional accounting only. A confirmed invoice must neither
        // displace the pause nor double count the exact same debit.
        const { binding } = await load('packages/ingestion-runtime/dist/accounting.js');
        const item = first.transactions[0];
        const { entry } = await ledger.record(item.id);
        const invoice = {
          ...binding(entry),
          kind: 'bill',
          invoice_sha256: hash('fictional exact invoice'),
          previous: null,
          amount: item.recognized,
        };
        assert.equal(await ledger.append(invoice), 'ok');
        const matched = await summarize(await reopen());
        assert.equal(matched.reason, 'expired_permission');
        assert.equal(matched.accounting.committed_micro_usd, first.committed_micro_usd);
        assert.equal(
          await ledger.append({
            ...invoice,
            previous: invoice.invoice_sha256,
            invoice_sha256: hash('fictional changed invoice'),
            amount: invoice.amount + 1,
          }),
          'ok',
        );
        const disputed = await summarize(await reopen());
        assert.equal(disputed.phase, 'blocked');
        assert.match(disputed.issue, /Billing and usage differ/);
        assert.deepEqual(starts, ['count', 'generate']);
        states.push({ matched, disputed });
      }
      put('test.json', { observations: log.report(), mode, states, starts, first, second });
      return;
    }
    await wait(
      'b("Confirm coverage and continue")||d.body.innerText.includes("No automatic retry")',
    );
    assert.equal(sent.length, 4);
    const priorSeals = ['1-A', '2-A', '1-B', '2-B'].map((k) => hash(read(join(root, k + '.seal'))));
    await wait('d.querySelector("fieldset img")?.naturalWidth>0');
    await js(
      'd.querySelector("fieldset").scrollIntoView();const s=d.querySelector("fieldset select");s.value="blank";s.dispatchEvent(new Event("change",{bubbles:true}))',
    );
    await js(
      'const a=d.querySelector("fieldset textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(a,"Inspected full page two. White image with no marks.");a.dispatchEvent(new Event("input",{bubbles:true}))',
    );
    if (mode === 'pagehold') {
      await js(
        'const s=d.querySelector("fieldset select");s.value="unresolved";s.dispatchEvent(new Event("change",{bubbles:true}))',
      );
      await js(
        'const a=d.querySelector("fieldset textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(a,"Cannot resolve whether the blank page is intentional.");a.dispatchEvent(new Event("input",{bubbles:true}))',
      );
      await click('Record hold and stop');
      await wait(see('No automatic retry'));
      await wait(see('Recorded coverage hold'));
      await capture('12-held');
      const first = await ledger.accounting();
      const second = await summarize(await reopen());
      assert.equal(second.phase, 'blocked');
      assert.equal(second.reason, 'coverage_hold');
      assert.equal(
        second.coverage.held['1-2.png'].reason,
        'Cannot resolve whether the blank page is intentional.',
      );
      server.closeAllConnections();
      server.close();
      ({
        server,
        origin: base,
        issuePairing,
      } = await researchOperator(process.cwd(), digest, intercept));
      await pair();
      await wait(see('Cannot resolve whether the blank page is intentional.'));
      await capture('13-reopened');
      const altered = get('coverage-resolution.json');
      altered.actions['1-2.png'].reason = 'replacement';
      write(join(root, 'coverage-resolution.json'), JSON.stringify(altered));
      assert.equal((await summarize(await reopen())).reason, 'integrity_failure');
      assert.equal(sent.length, 4);
      assert.equal(counts.length, 4);
      assert.deepEqual(first, second.accounting);
      put('test.json', {
        observations: log.report(),
        mode,
        states,
        starts,
        first,
        second,
        priorSeals,
      });
      return;
    }
    await wait('!b("Confirm coverage and continue").disabled');
    await capture('06-blank');
    await js('b("Confirm coverage and continue").click()');
    await wait('g("list")?.options.length>1 && g("pdf")?.naturalWidth');
    const count = await js('return g("list").options.length');
    const events = [{ pairing: 'same-origin request and isolated test display', human: false }];
    const screen = async (width, height, deviceScaleFactor) => {
      await rpc('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        mobile: false,
        deviceScaleFactor,
      });
      events.push({ cssViewport: [width, height], deviceScaleFactor });
      await pause(220);
    };
    // Click at the actual hit-tested position. Hidden labels, disabled
    // fields, sticky bars covering the editor and clipped frames must fail.
    async function hit(expr, execute = true) {
      const point = await js(
        'const n=' +
          expr +
          '; if(!n||n.disabled) return false; n.scrollIntoView({block:"center",inline:"nearest"});const r=n.getBoundingClientRect(),fr=d.querySelector("iframe"),inFrame=n.ownerDocument!==d,p=inFrame?fr.getBoundingClientRect():null;const a=r.left+r.width/2,v=r.top+r.height/2,x=a+(p?p.left+fr.clientLeft:0),y=v+(p?p.top+fr.clientTop:0);return {x,y,ok:(!inFrame||d.elementFromPoint(x,y)===fr)&&n.contains(n.ownerDocument.elementFromPoint(a,v))}',
      );
      assert(point?.ok, expr + ' inaccessible ' + JSON.stringify(point));
      const { x, y } = point;
      if (execute)
        for (const type of ['mousePressed', 'mouseReleased'])
          await rpc('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
    async function type(field, value) {
      await hit('g("' + field + '")');
      await rpc('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'a',
        code: 'KeyA',
        windowsVirtualKeyCode: 65,
        modifiers: 2,
      });
      await rpc('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'a',
        code: 'KeyA',
        windowsVirtualKeyCode: 65,
        modifiers: 2,
      });
      await rpc('Input.insertText', { text: value });
      assert.equal(await js('return g("' + field + '").value'), value);
    }
    const choice = (a) => hit('f.querySelector("[name=action][value=' + a + ']")');
    const ready = 'g("save")&&!g("save").disabled&&g("pdf").naturalWidth>0';
    const saved = 'g("msg")?.textContent==="Saved in this study."';
    const align = () =>
      js('d.querySelector("iframe").scrollIntoView({block:"start"}); f.defaultView.scrollTo(0,0)');
    await screen(1366, 768, 1);
    await wait(ready);
    await align();
    await capture('02-queue');
    await hit('g("larger")');
    await hit('g("fit")');
    const critical = Object.keys(get('pages.json'))[0];
    // Withhold the current checked page in this fresh fictional store.
    const current =
      (await js('return g("model").textContent.includes("T-Q")?1:2')) +
      '-' +
      (await js('return g("page").value')) +
      '.png';
    assert(Object.hasOwn(get('pages.json'), current) && critical);
    const path = join(root, current);
    renameSync(path, path + '.held');
    try {
      await rpc('Page.reload');
      await wait('g("sourceError")&&!g("sourceError").hidden');
      assert(
        await js(
          'return g("decisions").disabled&&g("save").disabled&&b("Finish evidence review").disabled',
        ),
      );
      await capture('15-missing');
    } finally {
      renameSync(path + '.held', path);
    }
    await hit('g("retry")');
    await wait(ready);
    events.push({ missingRejected: true, restored: current });
    let revision = 0;
    for (let i = 0; i < count; i++) {
      await wait(ready + '&&g("list").selectedIndex===' + i);
      const title = await js('return g("list").selectedOptions[0].text');
      const edit = title.includes('T-Q') && title.includes('Output 41');
      const sibling = await js(
        'return g("citations").querySelector("button")?.textContent.includes("sibling row")??false',
      );
      const dispute = await js('return !!f.querySelector("[name=option]")');
      const shared = /Shared supply/i.test(title);
      if (shared) {
        assert(dispute);
        // Only the fictional test driver knows the expected heading. The
        // operator offers both unselected readings and requires a choice.
        assert(await js('return !f.querySelector("[name=option]:checked")'));
        await hit(
          '[...f.querySelectorAll("[name=option]")].find(n=>n.parentNode.textContent.includes("Shared supply current"))',
        );
        await wait(ready);
      }
      const held = (dispute && !shared) || /Remote enable/i.test(title);
      const action = edit ? 'correct' : sibling ? 'reject' : held ? 'insufficient' : 'confirm';
      if (title.includes('Output 01 current') && !sibling)
        assert((await js('return g("claim").innerText')).includes('5 A'));
      if (sibling || dispute || /Shared supply/i.test(title)) {
        await align();
        await capture('16-context-' + i);
      }
      if (edit) {
        await choice('confirm');
        await hit('g("save")');
        assert.match(await js('return g("msg").textContent'), /Printed endpoint/);
        await screen(1093, 614, 1.25);
        await choice('correct');
        await type('edit-concept', 'Output 04 current');
        assert(
          await js(
            'const box=g("region").getBoundingClientRect(),p=g("source").getBoundingClientRect();return box.top>=p.top&&box.bottom<=p.bottom&&box.height>0',
          ),
        );
        await capture('03-correct');
        await hit('g("impact")', false);
        await capture('03-impact');
      } else await choice(action);
      if (i === 0) {
        // Drop only the acknowledgment in the page. The server must
        // retain the append. No automatic resubmission is permitted.
        await js(
          'const send=window.fetch;window.fetch=async(...a)=>{const r=await send(...a);if(a[1]?.method==="POST"){window.fetch=send;throw Error("lost reply")}return r}',
        );
      }
      await hit('g("save")');
      revision++;
      if (i === 0) {
        await wait('g("msg")?.textContent.includes("Save unconfirmed")');
        assert(await js('return g("save").disabled&&b("Finish evidence review").disabled'));
        await capture('14-interrupt');
        await rpc('Page.navigate', { url: 'about:blank' });
        await pause(200);
        await go();
        await wait('g("progress")?.textContent.startsWith("1 of ")&&' + ready);
        await hit('g("prev")');
        await wait(ready);
        assert(await js('return g("past").innerText.includes("1 saved")'));
        await type('reason', 'unsaved edit');
        await wait(see('Unsaved changes'));
        await capture('14-unsaved');
        // A break after the first persisted judgment must preserve the
        // original permission, draft, funding and prior dispatches. The
        // input count is not being reused for an outstanding generation.
        const snapshot = () => ({
          scope: digest,
          approval: hash(read(join(root, 'study-grant.json'))),
          work: hash(read(join(root, 'study-draft-1.json'))),
          readiness: hash(read(join(pool, 'readiness.json'))),
          funding: hash(read(join(pool, 'allocation.json'))),
          starts: [...starts],
        });
        const beforeBreak = snapshot();
        await rpc('Page.navigate', { url: 'about:blank' });
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        exerciseBreak();
        assert(
          Date.now() <
            Math.min(
              release.expires,
              allocated.ends,
              allocated.expires,
              get('study-grant.json').until,
            ),
        );
        ({
          server,
          origin: base,
          issuePairing,
        } = await researchOperator(process.cwd(), digest, intercept));
        await pair();
        await wait('g("progress")?.textContent.startsWith("1 of ")&&' + ready);
        assert.deepEqual(snapshot(), beforeBreak);
        assert(!existsSync(join(root, 'study-draft-2.json')));
        states.push({ restartAfterSave: true, advancedMs: breakMs, readback: beforeBreak });
        await hit('g("prev")');
        await wait(ready);
        assert.equal(await js('return g("reason").value'), '');
      } else await wait(saved);
      if (edit) {
        await type('reason', 'Fictional revision after checking the printed channel.');
        await hit('g("save")');
        await wait(saved);
        revision++;
        await hit('g("past").querySelector("summary")');
        assert(await js('return g("past").innerText.includes("2 saved")'));
        await capture('03-history');
        await screen(1024, 768, 1);
      }
      const durable = get('study-draft-' + revision + '.json');
      assert.equal(Object.keys(durable.actions).length, i + 1);
      events.push({ title, action, revision, saved: i + 1, edit, sibling, dispute });
      if (i + 1 < count) await hit('g("next")');
    }
    for (const name of ['confirm', 'correct', 'reject', 'insufficient'])
      assert(
        events.some((e) => e.action === name),
        name,
      );
    assert(events.some((e) => e.dispute) && events.some((e) => e.sibling));
    await js(
      'window.stale=0; (async()=>{const x=await(await fetch("/api/ingestion/research")).json();const r=await fetch("/api/ingestion/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({intent:"save",digest:x.plan.digest,revision:0,work:x.draft})});window.stale=r.status})()',
    );
    await wait('window.stale===409');
    assert(!existsSync(join(root, 'study-draft-' + (revision + 1) + '.json')));
    events.push({ staleRejected: true, interruptionRecovered: true });
    await screen(1366, 880, 1);
    await wait('!b("Finish evidence review").disabled');
    // An authenticated stale client may submit an internally valid but
    // unsaved judgment. Reject it without changing the final denominator.
    await js(
      'window.forged=0; (async()=>{const x=await(await fetch("/api/ingestion/research")).json();x.draft.effort.basis="unsaved";const r=await fetch("/api/ingestion/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({intent:"review",digest:x.plan.digest,revision:x.revision,work:x.draft})});window.forged=r.status})()',
    );
    await wait('window.forged>=400');
    assert(!existsSync(join(root, 'study-resolved.json')));
    events.push({ unsavedFinishRejected: await js('return window.forged') });
    await hit('b("Finish evidence review")');
    await wait('b("Accept research inventory")');
    await js('b("Accept research inventory").scrollIntoView({block:"center"})');
    await capture('04-resolved');
    await hit('b("Accept research inventory")');
    await wait('d.body.innerText.includes("Research inventory accepted")');
    await js(
      'd.querySelector(".reference-work h2:last-of-type")?.scrollIntoView({block:"center"});window.scrollTo(0,d.body.scrollHeight)',
    );
    await capture('05-accepted');
    assert.deepEqual(
      priorSeals,
      ['1-A', '2-A', '1-B', '2-B'].map((k) => hash(read(join(root, k + '.seal')))),
    );
    const snap = await js('return d.body.innerText');
    assert(!JSON.stringify(snap).includes('opaque-'));
    const restored = await reopen();
    const first = await summarize(restored);
    const second = await summarize(await reopen());
    assert.equal(second.phase, 'accepted');
    assert.deepEqual(first, second);
    assert.equal(first.summary.rejected, 2);
    assert.equal(first.summary.held, 4);
    assert.equal(first.summary.assertions, 52);
    assert.equal(
      first.summary.dispositions && Object.keys(first.summary.dispositions).length,
      count,
    );
    assert.deepEqual(sent, order);
    assert.equal(get('reference.json').challenge_outcomes.confirmed_shared_omissions, 2);
    assert.equal(first.accounting.held_micro_usd, 0);
    await assert.rejects(
      restored.act(owner, { digest, intent: 'accept', reference: second.summary.reference }),
    );
    await assert.rejects(restored.act(owner, { digest, intent: 'authorize', confirmed: true }));
    assert.equal(sent.length, 6);
    assert.deepEqual(countCalls, order);
    put('test.json', {
      observations: log.report(),
      mode,
      starts,
      delayedPairing: true,
      expiredCodeRefused: true,
      simulation: true,
      counts,
      states,
      guard: {
        unrelatedProductRoutes: 403,
        anonymous: 403,
        foreign: 403,
        originalSeals: priorSeals,
      },
      built: hash(read(join(site, 'index.html'))),
      browser: await js('return navigator.userAgent'),
      events,
      checks,
      sent,
      first,
      second,
    });
    console.log(
      'Browser',
      count,
      second.phase,
      JSON.stringify(second.summary.groups),
      first.accounting.recognized_micro_usd,
    );
  } catch (e) {
    if (evalUi)
      console.error(
        await evalUi(
          'return [d.body.innerText.slice(-260),g("msg")?.textContent,f?.body.innerText.slice(0,240)]',
        ).catch(() => ''),
      );
    throw e;
  } finally {
    ws?.close();
    edge.kill();
    server.closeAllConnections();
    server.close();
  }
}
