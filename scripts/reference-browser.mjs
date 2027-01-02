import { clearTimeout } from 'node:timers';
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
import { randomUUID, createHash } from 'node:crypto';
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
let shift = 0,
  privateDisplay;
const pause = (n) => new Promise((r) => setTimeout(r, n));
const hash = (x) => createHash('sha256').update(x).digest('hex');
const guided = ['guided', 'drill', 'desktop'].includes(mode);
const desktop = mode === 'desktop';
const resume = guided && process.argv[5] === 'reopen';
const { researchOperator } = await load('apps/ingestion-admin/dist/server/research.js');
const { basename } = await import('node:path');
const { mkdirSync } = await import('node:fs');
async function installation(root, resume, child = false) {
  const get = (p) => JSON.parse(read(join(root, p)));
  const put = (p, obj) => write(join(root, p), JSON.stringify(obj, null, 2), { flag: 'wx' });
  const replies = get('fixture/replies.json');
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
  if (!child && desktop && resume) exerciseBreak();
  const checkpoint = readdirSync(root).filter((n) => /^mock-\d+.json$/.test(n)).length;
  const previousRun = resume && checkpoint ? get('mock-' + checkpoint + '.json') : {};
  const order = ['A', 'B', 'C'].flatMap((side) => models.map((model) => model + '-' + side)),
    sent = previousRun.sent ?? [],
    records = previousRun.records ?? {},
    checks = previousRun.checks ?? [];

  const { prepareWindowsExecution } = await load(
    'packages/ingestion-runtime/dist/reference-execution.js',
  );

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

  const gates = {},
    starts = previousRun.starts ?? [];
  const control = observer((state) => {
    if (mode === 'practice') console.log('Held', state.waiting, '· next, play or help');
  });
  // Guided work must never depend on an observer releasing each reply.
  // Only intercepted replies *after* actual authorization reach this control.
  if (mode === 'guided' || mode === 'navigation') control.command('play');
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
  // Only a local fictional launch may opt in. Reopening retains the same
  // exercise without treating a staged failure as another permission.
  const adminPath = join(pool, 'practice-administration.json');
  const administer =
    child ||
    ['navigation', 'browser', 'short', 'refused', 'uncertain', 'recover'].includes(mode) ||
    (guided && (resume ? existsSync(adminPath) : process.argv.includes('administration')));
  if (administer && !resume) write(adminPath, JSON.stringify({ scope: spec.pin }), { flag: 'wx' });
  if (administer) assert.equal(JSON.parse(read(adminPath)).scope, spec.pin);
  let scenario = 'standard';
  const intercept = {
    ...(administer
      ? {
          administration: {
            select(value) {
              scenario = value;
            },
            restore() {
              return adjust('fund');
            },
          },
        }
      : {}),
    afterReceipt: async () => {
      // Preserve only the intercepted transport's fictional continuation.
      // Windows still reconciles dispatch and settlement from its own receipts.
      if (guided || mode === 'navigation')
        put('mock-' + starts.length + '.json', {
          sent,
          records,
          counts,
          countCalls,
          starts,
          checks,
        });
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
      if (scenario === 'recovery' && mode !== 'short' && stage === 'count' && starts.length === 3)
        selectedFault = 'short';
      if (scenario === 'uncertain' && stage === 'generate') selectedFault = 'uncertain';
      return {
        status:
          mode === 'http' && stage === 'generate'
            ? 429
            : (mode === 'counthttp' || scenario === 'count-refused') && stage === 'count'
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
    if (guided || mode === 'navigation')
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
  return {
    get,
    put,
    order,
    sent,
    checks,
    starts,
    initial,
    ledger,
    owner,
    setting,
    gates,
    control,
    interrupt,
    invoiceMismatch,
    adjust,
    administer,
    intercept,
    digest,
    release,
    log,
    allocated,
    reopen,
    counts,
    countCalls,
    idle,
    summarize,
    phase: () => phase(),
    breakMs,
    exerciseBreak,
    pool,
    inFlight: () => during,
  };
}

// A paired practice window can own multiple independent intercepted studies.
// Reuse only the two generated publications, frozen protocol and fictional
// replies. A sibling never inherits consent, accounting, results or judgments.
// The host generates every path. Browsers may select only an installed index.
function practiceCollection(primary, root, create) {
  const runs = [primary];
  const saved = () => readdirSync(root).filter((x) => /^exercise-\d+\.json$/.test(x)).length;
  const loadRow = (index) => JSON.parse(read(join(root, 'exercise-' + index + '.json')));
  const siblings = new Set();
  // The generated source package explicitly prints the fictional ordering
  // code and edition. Never copy the marketing name into an absent part field.
  function edition(row, number) {
    const bytes = read(join(root, 'fixture', number + '.pdf'));
    assert.equal(hash(bytes), row.sha256);
    const item = primary.get('fixture/PROPOSED.json').scope.plans[Number(number) - 1];
    assert.equal(hash(JSON.stringify(item.manifest)), row.plan);
    assert.deepEqual(item.manifest.binding.identity, row.identity);
    return item.manifest.edition;
  }
  const assets = [
    '1.zip',
    '2.zip',
    'study.json',
    'fixture/1.pdf',
    'fixture/2.pdf',
    'fixture/1-request.json',
    'fixture/2-request.json',
    'fixture/PROPOSED.json',
    'fixture/pin.json',
    'fixture/replies.json',
  ];
  async function loadRun(index, fresh) {
    const name = fresh
      ? 'practice-' + randomUUID().replaceAll('-', '') + '-' + mode
      : loadRow(index).name;
    assert.match(name, /^practice-[0-9a-f]{32}-(guided|navigation|browser)$/);
    assert(name.endsWith('-' + mode) && !siblings.has(name) && name !== basename(root));
    const folder = join(dirname(root), name);
    if (fresh) {
      assert(!existsSync(folder));
      await prepare(process.cwd(), folder);
      mkdirSync(folder);
      mkdirSync(join(folder, 'fixture'));
    }
    await prepare(process.cwd(), folder);
    assert.equal(realpathSync.native(folder), folder);
    assert.equal(realpathSync.native(join(folder, 'fixture')), join(folder, 'fixture'));
    for (const path of assets) {
      const from = join(root, path),
        to = join(folder, path);
      assert.equal(realpathSync.native(from), from);
      if (fresh) write(to, read(from), { flag: 'wx' });
      assert.equal(realpathSync.native(to), to);
      assert.equal(hash(read(from)), hash(read(to)));
    }
    const run = await create(folder, !fresh);
    const row = { index, name, source: primary.digest, digest: run.digest };
    if (fresh)
      write(join(root, 'exercise-' + index + '.json'), JSON.stringify(row), { flag: 'wx' });
    else assert.deepEqual(loadRow(index), row);
    siblings.add(name);
    runs.push(run);
    return run;
  }
  return {
    // The index is append-only. Never recycle an address or unlink a paired
    // study when the instructor removes a scenario from the active queue.
    catalog(change) {
      let prior = primary.digest;
      const labels = {},
        retired = new Set();
      const count = readdirSync(root).filter((x) => /^scenario-index-\d+\.json$/.test(x)).length;
      for (let n = 1; n <= count + Number(!!change); n++) {
        const name = 'scenario-index-' + n + '.json';
        const row = n <= count ? primary.get(name) : { prior, ...change };
        assert.equal(row.prior, prior);
        for (const scope of row.scopes) {
          assert(runs.some((x) => x.digest === scope) && !retired.has(scope));
          if (row.label === null) retired.add(scope);
          else {
            assert.equal(typeof row.label, 'string');
            labels[scope] = row.label;
          }
        }
        if (row.replacing !== undefined) {
          assert(
            runs.some((x) => x.digest === row.replacing) &&
              !retired.has(row.replacing) &&
              !row.scopes.includes(row.replacing),
          );
          retired.add(row.replacing);
        }
        if (n > count) primary.put(name, row);
        prior = hash(JSON.stringify(row));
      }
      return { revision: prior, labels, retired };
    },
    ready: () =>
      runs.every((r) => r.phase() !== 'reading' && (!r.inFlight() || r.phase() === 'blocked')),
    states: () =>
      runs.map(({ phase, starts, log }, index) => ({
        index,
        stage: phase(),
        dispatched: starts.length,
        events: log.progress().events,
      })),
    // On restart the operator reopens only siblings linked by the local
    // installation. Never infer an attachment from other archive runs.
    async open(index, fresh) {
      assert(Number.isSafeInteger(index) && index > 0);
      if (index < runs.length) {
        assert(!fresh);
        return runs[index];
      }
      assert(index === runs.length && (fresh ? index === saved() + 1 : index <= saved()));
      return loadRun(index, fresh);
    },
    // This simulated intake is upstream of the operator. No submitted actor,
    // identity, PDF, URL or budget can be supplied by a browser window.
    intake: {
      folder(index) {
        return join(dirname(root), runs[index].intercept.pool.slice(0, -'-intercept'.length));
      },
      publications() {
        return Object.entries(primary.get('study.json').items).map(([number, row]) => ({
          number,
          plan: row.plan,
          model: row.identity.model,
          manufacturer: row.identity.manufacturer,
          part: row.identity.part,
          revision: edition(row, number),
          pages: row.pages,
          source: row.sha256,
        }));
      },
    },
    assignment(index, choice, copy, preview = false, requester) {
      const entry = runs[index];
      const folder = join(dirname(root), entry.intercept.pool.slice(0, -'-intercept'.length));
      const path = join(folder, 'practice-request.json');
      const original = entry.get('study.json');
      const parent = entry.get('fixture/PROPOSED.json');
      assert.equal(original.prior, parent.digest);
      const data = (scenario, requestId, previous, requester) => ({
        scenario,
        requestId,
        previous,
        scope: entry.digest,
        requester,
        requestedFor:
          'Independently check product specifications before comparing the discovery results.',
        origin: 'Ingestion',
        schedule: original.prior,
        sources: Object.entries(original.items).map(([number, row]) => {
          assert.equal(parent.scope.plans[Number(number) - 1].hash, row.plan);
          assert.equal(hash(read(join(folder, 'fixture', number + '.pdf'))), row.sha256);
          return {
            number,
            plan: row.plan,
            model: row.identity.model,
            manufacturer: row.identity.manufacturer,
            part: row.identity.part,
            revision: edition(row, number),
            pages: row.pages,
            source: row.sha256,
          };
        }),
      });
      if (choice !== undefined) {
        assert(['standard', 'recovery', 'uncertain', 'count-refused'].includes(choice));
        const basis = copy === undefined ? undefined : runs[copy].get('practice-request.json');
        const row = data(
          choice,
          basis?.requestId ?? 'REQ-' + hash(entry.digest).slice(0, 10).toUpperCase(),
          basis?.scope ?? null,
          basis?.requester ?? requester ?? 'Jordan Lee · Product research',
        );
        if (preview) return row;
        entry.put('practice-request.json', row);
        entry.put('request-binding.json', hash(JSON.stringify(row)));
      }
      if (!existsSync(path)) return undefined;
      const row = entry.get('practice-request.json');
      assert.equal(entry.get('request-binding.json'), hash(JSON.stringify(row)));
      assert.deepEqual(row, data(row.scenario, row.requestId, row.previous, row.requester));
      return row;
    },
    original(index, number) {
      assert(/^[12]$/.test(number));
      const run = runs[index],
        member = join(
          dirname(root),
          run.intercept.pool.slice(0, -'-intercept'.length),
          'fixture',
          number + '.pdf',
        );
      assert.equal(realpathSync.native(member), member);
      const payload = read(member);
      assert.equal(hash(payload), run.get('study.json').items[number].sha256);
      return payload;
    },
    size: () => saved() + 1,
  };
}
const main = await installation(root, resume);
const {
  get,
  put,
  order,
  sent,
  checks,
  starts,
  initial,
  ledger,
  owner,
  setting,
  gates,
  control,
  interrupt,
  invoiceMismatch,
  adjust,
  administer,
  intercept,
  digest,
  release,
  log,
  allocated,
  reopen,
  counts,
  countCalls,
  summarize,
  phase,
  breakMs,
  exerciseBreak,
  pool,
  inFlight,
} = main;
const library =
  administer && (mode === 'guided' || mode === 'navigation' || mode === 'browser')
    ? practiceCollection(main, root, (folder, existing) => installation(folder, existing, true))
    : undefined;
if (guided) {
  // No display is ever opened by preparation. Even a local code requires
  // an explicit same-origin request from the person's private tab.
  const display = privatePresenter(desktop);
  intercept.practiceEvent = (choice, actual, revision, prior) => {
    if (choice === 'connect' && actual === 'paired') display.dismiss();
    log.effect(choice, actual, revision, prior);
  };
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
  const start = () => researchOperator(process.cwd(), digest, intercept, library);
  let host = await start();
  const status = () => ({
    session: basename(root),
    operator: host.origin + '/pair',
    stage: phase(),
    exercises: library?.states(),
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
      // A refused simulated request may have no afterReceipt callback.
      // The coordinator settles or quarantines it before publishing blocked.
      assert(
        (!library || library.ready()) &&
          !control.status().waiting &&
          (!inFlight() || phase() === 'blocked') &&
          phase() !== 'reading',
      );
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
  let host = await researchOperator(process.cwd(), digest, intercept, library);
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
        assert(!control.status().waiting && !inFlight(), 'Finish the simulated operation first');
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
        host = await researchOperator(process.cwd(), digest, intercept, library);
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
    'navigation',
    'recover',
    'refused',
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
    'unattended',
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
  } = existingHost ?? (await researchOperator(process.cwd(), digest, intercept, library));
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
    // The isolated Windows profile can outlive the old 18-second startup
    // check under memory pressure. Use the supervisor's two-minute diagnostic
    // window. This does not change pairing lifetime or any spending limit.
    // Windows may hand the private profile to a child and exit the launcher.
    // Only the profile-specific endpoint demonstrates readiness.
    for (let i = 0; i < 800 && !existsSync(portFile); i++) await pause(150);
    assert(existsSync(portFile), 'Isolated Edge did not provide a test endpoint');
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
        // Bound a lost automation command by the same two-minute window
        // used for Edge startup. A blocked driver must yield its test profile.
        const watchdog = setTimeout(() => {
          pending.delete(id);
          fail(Error('No test browser reply: ' + method));
        }, 120000);
        pending.set(id, (x) => {
          clearTimeout(watchdog);
          if (x.error) fail(Error(method));
          else ok(x.result);
        });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
    await rpc('Emulation.setDeviceMetricsOverride', {
      width: 1540,
      height: 1160,
      mobile: false,
      deviceScaleFactor: 1,
    });
    const js = (evalUi = async (code, awaitPromise = false) => {
      const result = await rpc('Runtime.evaluate', {
        expression:
          '(()=>{const d=document,f=d.querySelector("iframe")?.contentDocument,g=id=>f?.getElementById(id),b=text=>[...d.querySelectorAll("button")].find(x=>x.textContent===text);' +
          code +
          '})()',
        awaitPromise,
        returnByValue: true,
      });
      if (result.exceptionDetails)
        throw Error(result.exceptionDetails.exception?.description ?? 'browser exception');
      return result.result.value;
    });
    async function wait(cond, polls = 500) {
      for (let i = 0; i < polls; i++) {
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
      await rpc('Page.navigate', {
        url: base + (mode === 'browser' ? '/#/research/study/0' : '/#/research'),
      });
      await wait('d.querySelector(".reference-work")');
    };
    shift += 24 * 3600_000;
    async function submitPairing(value) {
      // Keep the value out of evaluated JavaScript, diagnostic error
      // text, screenshots and assertion diffs. The observer has no RPC.
      await js('d.querySelector("[name=code]").focus()');
      await rpc('Input.insertText', { text: value });
      if (desktop) {
        // Rehearse visibility only with the disposable desktop control.
        // No clipboard read, code echo, screenshot or browser storage.
        assert(
          await js(`
            const entry = d.getElementById("entry"), toggle = d.getElementById("visibility");
            if (entry.type !== "password" || toggle.type !== "button") return false;
            toggle.click();
            if (entry.type !== "text" || toggle.textContent !== "Hide code") return false;
            toggle.click();
            if (entry.type !== "password" || toggle.textContent !== "Show code") return false;
            toggle.click();
            window.dispatchEvent(new Event("blur"));
            return entry.type === "password" && entry.value.length === 32;
          `),
        );
      }
      await js('d.querySelector("[name=code]").form.requestSubmit()');
    }
    async function localDisplay() {
      privateDisplay = undefined;
      await js('d.body.dataset.requested="yes";d.forms[0].querySelector("button").click()');
      await wait('!d.body.dataset.requested && d.querySelector("[name=code]")');
      assert(privateDisplay);
    }
    async function pair(bad = false) {
      await rpc('Page.navigate', { url: base + (mode === 'browser' ? '/operator-pair' : '/pair') });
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
      if (mode === 'browser' && existsSync(join(root, 'study-setup.json'))) {
        await wait(`d.querySelector('a[href="#/research/study/0"]')`);
        await js(`d.querySelector('a[href="#/research/study/0"]').click()`);
      }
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
      await wait('b("Reject proposal") && !b("Authorize bounded study").disabled');
      const proposal = await js('return d.body.innerText');
      assert(
        proposal.includes('Intercepted transport') &&
          !proposal.includes('No current financial observation'),
      );
      // This isolated copy never submits the proposal. Check actual
      // Chromium control values, live summaries, reset and stale consent.
      const defaults = await js(`
        const amount=d.querySelector('input[inputmode=decimal]'), until=d.querySelector('input[type=datetime-local]');
        return [amount.value, until.value, until.max, until.step];
      `);
      assert(
        defaults[0] &&
          defaults[1] === defaults[2] &&
          defaults[1].length === 16 &&
          defaults[3] === '60',
      );
      async function edit(selector, text) {
        await js(`
          const x=d.querySelector(${JSON.stringify(selector)});
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,${JSON.stringify(text)});
          x.dispatchEvent(new Event('input',{bubbles:true}));
        `);
      }
      const summaries = async () =>
        js(
          `return [...d.querySelectorAll('[data-run-preview]')].map(p=>[...p.querySelectorAll('strong')].map(n=>n.textContent))`,
        );
      const initialSummary = await summaries();
      assert(initialSummary.length === 3 && initialSummary.every(([n]) => n === '$' + defaults[0]));
      assert(
        await js(
          'return d.querySelectorAll("#study-terms li").length===3 && !d.querySelector(".reference-work input[type=checkbox]")',
        ),
      );
      await edit('input[inputmode=decimal]', '1.25');
      await wait(
        '!b("Authorize bounded study").disabled && !d.querySelector(".reference-work input:checked")',
      );
      assert((await summaries()).every(([n, t]) => n === '$1.25' && t === initialSummary[0][1]));
      const previousDay = new Date(Date.parse(defaults[1] + 'Z') - 86400000)
        .toISOString()
        .slice(0, 16);
      await edit('input[type=datetime-local]', previousDay);
      const edited = await summaries();
      assert(
        edited.every(([n, t]) => n === '$1.25' && t === edited[0][1] && t !== initialSummary[0][1]),
      );
      await edit('input[type=datetime-local]', '');
      await wait('b("Authorize bounded study").disabled');
      assert((await summaries()).every(([, t]) => t === 'Choose a valid local time'));
      await js('b("Restore proposed limits").click()');
      await wait('d.querySelector("input[type=datetime-local]").value !== ""');
      assert.deepEqual(await summaries(), initialSummary);
      await capture('desktop-' + runNumber + '-monitor');
      await js('b("Reject proposal").click()');
      await wait('b("Record rejection")?.disabled && !b("Authorize bounded study")');
      await js('b("Back without saving").click()');
      await wait('b("Reject proposal")');
      assert(!existsSync(join(root, 'study-declined.json')));
      assert(!existsSync(join(root, 'study-grant.json')) && !starts.length);
      log.command('close');
      log.command('reason', 'insufficient-evidence');
      log.command('outcome', 'UNVERIFIED');
      if (!resume) {
        log.command('goal', 'return');
        log.command('exposure', 'prior');
        log.command('prediction', 'access-only');
      } else {
        // Only this disposable host gets a scripted refusal. Exercise
        // readback on another coordinator and a competing stale action.
        const stale = await reopen();
        const decline = {
          intent: 'decline',
          digest,
          confirmed: false,
          reason: 'Fictional scope mismatch',
        };
        for (const change of [
          { reason: '  ' },
          { digest: 'wrong' },
          { confirmed: true },
          { authorizeCounts: true },
        ]) {
          await assert.rejects(stale.act(owner, { ...decline, ...change }));
        }
        log.command('goal', 'administration');
        log.command('exposure', 'prior');
        log.command('prediction', 'permanent');
        await js('b("Reject proposal").click()');
        await wait('b("Record rejection")?.disabled');
        await js('d.querySelector("textarea").focus()');
        await rpc('Input.insertText', { text: decline.reason });
        await wait('!b("Record rejection").disabled');
        await js('b("Record rejection").click()');
        await wait('d.body.innerText.includes("Proposal rejected")');
        await rpc('Page.reload', { ignoreCache: true });
        await wait(
          'd.body.innerText.includes("Fictional scope mismatch") && !b("Authorize bounded study")',
        );
        await capture('desktop-2-refused');
        const rejection = get('study-declined.json');
        assert.equal(rejection.reason, decline.reason);
        assert.equal(rejection.digest, digest);
        assert.equal(rejection.confirmed, false);
        await assert.rejects(
          stale.act(owner, {
            intent: 'authorize',
            digest,
            confirmed: true,
            authorizeCounts: true,
            acceptCountRisk: true,
          }),
        );
        const later = await reopen();
        assert.equal(later.snapshot().phase, 'declined');
        assert.deepEqual(later.snapshot().declined, rejection);
        await assert.rejects(later.act(owner, { ...decline, reason: 'replacement' }));
        assert(!existsSync(join(root, 'study-grant.json')) && !starts.length);
        assert.deepEqual(await ledger.accounting(), initial);
        log.command('close');
        log.command('reason', 'insufficient-evidence');
        log.command('outcome', 'UNVERIFIED');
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
        maskedRevealHideAndBlur: true,
        limits: {
          defaults,
          initial: initialSummary,
          edited,
          clearedTimeHeld: true,
          noPreselection: true,
          jointDecision: true,
          cancellationInert: true,
          refusalReopened: resume,
          restored: true,
        },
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
    if (mode === 'navigation') {
      const see = (t) => 'd.body.innerText.includes(' + JSON.stringify(t) + ')';
      const button = async (name) => {
        const expr = 'b(' + JSON.stringify(name) + ')';
        // Disabled fieldsets apply even if the button has no local attribute.
        await wait(expr + '&&' + expr + '.matches(":enabled")');
        await js(expr + '.click()');
      };
      const link = async (name) => {
        const expr = 'Array.from(d.links).find(x=>x.textContent===' + JSON.stringify(name) + ')';
        await wait(expr);
        await js(expr + '.click()');
      };
      let queued = 0;
      const builderTab = tab;
      let pilot;
      async function fillName(selector, name) {
        await js(
          'const x=' +
            selector +
            ';Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(x,' +
            JSON.stringify(name) +
            ');x.dispatchEvent(new Event("input",{bubbles:true}))',
        );
      }
      async function selectTab(target) {
        ws.close();
        tab = target;
        await connect();
        await rpc('Page.bringToFront');
        await rpc('Emulation.setDeviceMetricsOverride', {
          width: 1370,
          height: 980,
          mobile: false,
          deviceScaleFactor: 1,
        });
      }
      async function select(id) {
        if (queued > 0) {
          await selectTab(builderTab);
          await button('Refresh scenarios');
        }
        const selector = 'd.querySelector("[data-exercise=' + id + ']")';
        await wait(selector + '&&!' + selector + '.disabled');
        if (!queued)
          await fillName(
            selector + '.closest("article").querySelector("input")',
            'Two station test',
          );
        await js(selector + '.click()');
        queued++;
        await wait('d.querySelectorAll("a[target=_blank]").length>=' + (queued + 1), 1500);
        const dest = await js('return Array.from(d.links).at(-1).hash');
        assert.match(dest, /^#\/research\/request\/\d+$/);
        if (queued === 1) {
          // Follow a genuine new-tab link inside this disposable private
          // Edge profile. A disconnected actor must pair, not gain access
          // from the fragment or a browsing-context opener.
          await hit('Array.from(d.links).at(-1)');
          const listing = async () =>
            (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).filter(
              (t) => t.type === 'page',
            );
          let operator;
          for (let i = 0; i < 100 && !operator; i++) {
            await pause(100);
            operator = (await listing()).find(
              (t) => t.url === base + '/' + dest && t.id !== tab.id,
            );
          }
          assert(
            operator,
            'Independent operator tab did not open. Local pages ' +
              (await listing())
                .map((t) => (t.url.startsWith(base) ? t.url.slice(base.length) : 'unknown'))
                .join(', '),
          );
          ws.close();
          tab = operator;
          pilot = tab;
          await connect();
          await rpc('Emulation.setDeviceMetricsOverride', {
            width: 1450,
            height: 1050,
            mobile: false,
            deviceScaleFactor: 1,
          });
          assert(await js('return window.opener===null'));
        } else {
          await selectTab(pilot);
          await js('location.hash=' + JSON.stringify(dest));
        }
        await wait(see('Where the request started'));
        assert(
          await js(
            'return !d.querySelector("[data-exercise],a[href*=simulator],a[href*=scenarios]")&&' +
              see('Jordan Lee'),
          ),
        );
        assert.equal(
          await js(
            'return fetch("/api/ingestion/research/exercises",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({cursor:1,scenario:"standard"})}).then(r=>r.status)',
            true,
          ),
          409,
        );
        if (queued === 1) {
          await capture('01-request');
          await js('d.querySelector("a[href*=source]").click()');
          await wait(see('Discovery plan'));
          await capture('01-publication');
          assert.equal(
            await js(
              'return fetch(d.querySelector("a[href$=pdf]").href).then(async r=>r.status===200 && r.headers.get("Content-Type")==="application/pdf" && (await r.arrayBuffer()).byteLength)',
              true,
            ),
            read(join(root, 'fixture', '1.pdf')).length,
          );
          await link('Back to request');
        }
        await link('Set up study');
        await wait('b("Prepare proposal") && d.querySelector(".setup-work input[type=text]")');
        assert(
          await js(
            'return !d.querySelector(".setup-work input[type=radio]") && ' + see('Requested by'),
          ),
        );
      }
      async function propose(name) {
        await js(
          'const x=d.querySelector(".setup-work input[type=text]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(x,' +
            JSON.stringify(name) +
            ');x.dispatchEvent(new Event("input",{bubbles:true}))',
        );
        await button('Prepare proposal');
        // A new isolated installation must pass its own local readiness checks.
        await wait('b("Reject proposal")&&' + see(name), 1500);
      }
      await wait(see('Scenario builder'));
      await wait('d.querySelector("[data-exercise=standard]:enabled")');
      await capture('01-exercises');
      await select('standard');
      await js('history.back()');
      await wait(see('Where the request started'));
      await js('history.forward()');
      await wait('b("Prepare proposal")');
      await capture('02-source');
      await propose('First example');
      await js('history.back()');
      await wait('d.querySelector(".setup-work input[type=text]")?.value==="First example"');
      await capture('03-edit');
      queued++;
      await propose('Corrected example');
      assert.equal(starts.length, 0);
      await button('Study setup');
      await wait(see('Corrected example'));
      await button('Return to study');
      await button('Authorize bounded study');
      await wait(see('Pause or cancel to go back') + '&& b("Work queue").disabled');
      await js('history.back()');
      await pause(250);
      assert(await js('return location.hash==="#/research/study/1"&&!!b("Work queue")?.disabled'));
      await capture('11-running');
      await selectTab(builderTab);
      await wait(see('Two station test'));
      await button('Refresh scenarios');
      await wait('b("Interrupt connection")?.matches(":enabled")');
      await js('b("Interrupt connection").scrollIntoView({block:"center"})');
      await capture('12-admin');
      await button('Interrupt connection');
      await wait('b("Reconnect successfully")');
      await selectTab(pilot);
      await wait(
        see('Waiting for service to return') +
          '&&!b("Work queue").disabled&&b("Resume existing authorization").matches(":disabled")',
      );
      await capture('13-paused');
      const down = await js(
        'return fetch("/api/ingestion/research/exercises/1").then(r=>r.json())',
        true,
      );
      const resumeAttempt = {
        intent: 'resume',
        setup: down.administration.digest,
        control: down.control,
        confirmed: true,
        digest: down.plan.digest,
        revision: down.revision,
      };
      assert.equal(
        await js(
          'return fetch("/api/ingestion/research/exercises/1",{method:"POST",headers:{"Content-Type":"application/json"},body:' +
            JSON.stringify(JSON.stringify(resumeAttempt)) +
            '}).then(r=>r.status)',
          true,
        ),
        409,
      );
      await button('Study setup');
      await wait(see('Corrected example'));
      await button('Return to study');
      await wait(see('Waiting for service to return'));
      await selectTab(builderTab);
      await button('Reconnect successfully');
      await wait(see('awaiting operator resume'));
      await selectTab(pilot);
      await wait(see('Connection restored. Work is still paused.'));
      await capture('14-restored');
      await button('Resume existing authorization');
      await wait('g("list")?.options.length>1 && g("pdf")?.naturalWidth', 7 * 500);
      // The image can decode before its digest and saved state have
      // both been checked. Wait for the actual enabled decision.
      await wait('!g("save").disabled && f.querySelector("[name=action][value=confirm]:enabled")');
      await wait('d.querySelector(".research-bar [aria-current=page]")?.textContent==="Review"');
      await js('window.scrollTo(0,0)');
      await capture('20-header');
      const theme = 'd.querySelector(".research-bar #study-theme")';
      await hit(theme);
      await wait('f.documentElement.dataset.studyTheme==="dark"');
      await capture('20-header-dark');
      await rpc('Emulation.setDeviceMetricsOverride', {
        width: 412,
        height: 820,
        mobile: false,
        deviceScaleFactor: 1,
      });
      await pause(220);
      assert(
        await js(
          'return d.querySelector(".research-bar").scrollWidth<=d.querySelector(".research-bar").clientWidth && f.getElementById("findings").scrollWidth<=f.documentElement.clientWidth',
        ),
      );
      await capture('20-header-narrow');
      await rpc('Emulation.setDeviceMetricsOverride', {
        width: 1370,
        height: 980,
        mobile: false,
        deviceScaleFactor: 1,
      });
      await hit(theme);
      await wait('f.documentElement.dataset.studyTheme==="light"');
      await js('f.querySelector("[name=action][value=confirm]").click()');
      await wait(see('Unsaved edit.') + '&&!b("Work queue").disabled&&!g("save").disabled');
      await js('window.confirm=()=>false;history.back()');
      await pause(220);
      await wait('f.querySelector("[name=action]:checked")&&!g("save").disabled');
      await js('delete window.confirm');
      await js('g("save").click()');
      await wait(see('1 / ') + '&&' + see('decisions saved') + '&&!b("Work queue").disabled');
      await capture('04-review');
      const sibling = (i) => join(dirname(root), get('exercise-' + i + '.json').name);
      const marker = () =>
        ['study-grant.json', 'study-draft-1.json', 'queue.json', '1-A.seal', '2-C.seal'].map((n) =>
          hash(read(join(sibling(1), n))),
        );
      const before = marker();
      await button('Work queue');
      await select('count-refused');
      await propose('Early stop');
      await button('Authorize bounded study');
      await wait(see('No automatic retry'));
      await button('Work queue');
      await select('uncertain');
      await propose('Missing reply');
      await button('Authorize bounded study');
      await wait(see('No automatic retry'));
      await button('Work queue');
      await select('recovery');
      await propose('Funding and availability');
      const operatorTab = tab;
      await wait('b("Check connection")');
      assert(
        await js(
          'return !b("Restore simulated connection") && b("Authorize bounded study").matches(":disabled")',
        ),
      );
      await button('Check connection');
      await wait(see('Connection remains unavailable'));
      await capture('07-connection');
      await selectTab(builderTab);
      await button('Refresh scenarios');
      await button('Restore simulated connection');
      await wait('!b("Restore simulated connection")');
      await selectTab(operatorTab);
      await button('Check connection');
      await button('Authorize bounded study');
      await wait(see('Eligible funding unavailable'), 1500);
      assert(await js('return !b("Restore simulated funding") && !!b("Check available funding")'));
      await capture('08-operator-gap');
      const gap = hash(read(join(sibling(4), 'workload-1.json')));
      const initialGrant = hash(read(join(sibling(4), 'study-grant.json')));
      await selectTab(builderTab);
      await button('Refresh scenarios');
      await wait('b("Restore simulated funding")');
      await capture('09-builder-event');
      await button('Restore simulated funding');
      await wait('!b("Restore simulated funding")');
      await selectTab(operatorTab);
      await button('Check available funding');
      await wait(see('Separate funding observation'));
      await capture('10-operator-check');
      await button('Resume existing authorization');
      await wait('g("list")?.options.length>1 && g("pdf")?.naturalWidth', 7 * 500);
      assert.equal(gap, hash(read(join(sibling(4), 'workload-1.json'))));
      assert.equal(initialGrant, hash(read(join(sibling(4), 'study-grant.json'))));
      await button('Work queue');
      await wait(see('Open study 5'));
      await capture('05-library');
      const records = await js(
        'return fetch("/api/ingestion/research/exercises").then(r=>r.json())',
        true,
      );
      assert.deepEqual(
        records.map((x) => x.phase),
        ['proposed', 'review', 'blocked', 'blocked', 'review'],
      );
      assert.equal(new Set(records.map((x) => x.digest)).size, 5);
      assert.equal(records[0].request.requestId, records[1].request.requestId);
      assert.deepEqual(records[0].request.sources, records[4].request.sources);
      assert.equal(
        await js('return fetch("/api/ingestion/research/exercises/99").then(r=>r.status)', true),
        409,
      );
      assert.equal(
        await js(
          'return fetch("/api/ingestion/research/exercises",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({cursor:1})}).then(r=>r.status)',
          true,
        ),
        409,
      );
      await link('Open study 1');
      await wait(see('First example'));
      assert.equal(starts.length, 0);
      assert(!existsSync(join(root, 'study-grant.json')));
      await pair();
      await go();
      await link('Open study 2');
      await wait(see('1 / ') + '&&' + see('decisions saved') + ' && g("pdf")?.naturalWidth');
      assert.deepEqual(marker(), before);
      await capture('06-return');
      const states = library.states();
      assert.deepEqual(
        states.map((x) => x.dispatched),
        [0, 12, 1, 2, 12],
      );
      await selectTab(builderTab);
      await button('Rename');
      await fillName('d.querySelector(".sim-actions input")', 'Retained original');
      await button('Save name');
      await wait(see('Retained original'));
      await button('Delete scenario');
      await button('Keep scenarios');
      await wait(see('5 in queue'));
      await button('Delete scenario');
      await button('Confirm delete');
      await wait(see('4 in queue'));
      assert.equal(
        await js('return fetch("/api/ingestion/research").then(r=>r.status)', true),
        409,
      );
      await button('Reset scenario');
      await button('Confirm new run');
      await wait(see('Fresh request created') + ' && ' + see('4 in queue'), 1500);
      const replacement = await js(
        'return fetch("/api/ingestion/research/exercises").then(r=>r.json()).then(rows=>rows.at(-1))',
        true,
      );
      assert.equal(replacement.index, 5);
      assert.equal(replacement.request.scenario, records[1].request.scenario);
      assert.notEqual(replacement.request.requestId, records[1].request.requestId);
      assert.equal(replacement.phase, 'proposed');
      assert(
        !existsSync(join(sibling(5), 'study-grant.json')) &&
          !existsSync(join(sibling(5), 'study-draft-1.json')),
      );
      assert.equal(
        await js('return fetch("/api/ingestion/research/exercises/1").then(r=>r.status)', true),
        409,
      );
      await button('Reset queue');
      await capture('15-reset');
      await button('Confirm reset');
      await wait(see('0 in queue'));
      await selectTab(pilot);
      await button('Work queue');
      await wait(see('No requests are waiting'));
      assert.deepEqual(marker(), before);
      put('test.json', {
        mode,
        replacement,
        liveFault: {
          reason: down.reason,
          revision: down.control,
          settled: down.steps.filter((t) => t.seal).length,
          preventedResume: true,
          reconnectedWhilePaused: true,
        },
        management: {
          named: true,
          renamed: true,
          deleteCancelled: true,
          removed: 1,
          reset: 4,
          preserved: true,
        },
        records,
        states,
        before,
        after: marker(),
        separateTab: true,
        gap,
        initialGrant,
        reconnected: true,
        origins: true,
        separate: true,
      });
      return;
    }

    if (mode === 'browser') {
      await wait('d.querySelector(".study-origin")');
      await js('d.querySelector(".study-origin summary").click()');
      assert(await js('return b("Create intake and request independent review").disabled'));
      await js('d.querySelector(".study-origin input").click()');
      assert(await js('return b("Create intake and request independent review").disabled'));
      await js('d.querySelector(".study-origin input:not(:checked)").click()');
      await capture('00-ingestion');
      await js('b("Create intake and request independent review").click()');
      await wait('d.body.innerText.includes("Originating ingestion request")');
      assert.equal(starts.length, 0);
      assert.equal(get('ingestion/request.json').jobs.length, 2);
      await capture('00-request');
      await js(`[...d.links].find(x=>x.textContent==="Set up study").click()`);
    }
    if (administer) {
      await wait('b("Prepare proposal")?.disabled');
      assert.equal(starts.length, 0);
      const exercise =
        mode === 'short' || mode === 'recover'
          ? 'recovery'
          : mode === 'refused'
            ? 'count-refused'
            : mode === 'uncertain'
              ? 'uncertain'
              : 'standard';
      await js(
        `const x=d.querySelector('.setup-work input[type=text]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,'Practice administration');x.dispatchEvent(new Event('input',{bubbles:true}));d.querySelector('input[value="${exercise}"]')?.click()`,
      );
      await wait('!b("Prepare proposal").disabled');
      await capture('00-setup');
      await js('b("Prepare proposal").click()');
      await wait('b("Reject proposal")');
      assert.equal(get('study-setup.json').name, 'Practice administration');
      assert(!existsSync(join(root, 'study-grant.json')) && !starts.length);
      await pair();
      await wait('d.body.innerText.includes("Practice administration")');
      if (exercise === 'recovery') {
        await wait('b("Restore simulated connection")');
        assert(await js('return b("Authorize bounded study").matches(":disabled")'));
        assert.equal(starts.length, 0);
        await capture('00-interruption');
        await js('b("Restore simulated connection").click()');
        await wait('!b("Restore simulated connection")');
        assert.equal(starts.length, 0);
      }
    }
    await wait('b("Reject proposal") && !b("Authorize bounded study").disabled');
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
    if (mode === 'expired' || mode === 'browser')
      await js(
        'const x=d.querySelector(".reference-work input[type=datetime-local]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(x,new Date(Date.now()+600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16));x.dispatchEvent(new Event("input",{bubbles:true}))',
      );
    assert(await js('return !d.querySelector(".reference-work input[type=checkbox]")'));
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
    async function separateMonitor() {
      // Preserve the unconfirmed tab exactly as the operator is instructed
      // to do. Inspect the saved state in another tab without dismissing a
      // discard warning. Both tabs share only this disposable test profile.
      ws.close();
      tab = await (
        await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })
      ).json();
      await connect();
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
      await wait(see('Working · no action needed'));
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
        if (mode === 'short') {
          const stopped = get('workload-1.json').row.change.view.budget;
          assert(stopped.shortfall > 0);
          assert.deepEqual(paused.budget, stopped);
          assert.equal(paused.accounting.held_micro_usd, 0);
        }
        if (mode === 'short') {
          const before = [...starts];
          await click('Restore simulated funding');
          await wait(see('Separate funding observation'));
          assert.deepEqual(starts, before);
          assert(await js('return d.body.innerText.includes("At the stop")'));
          await capture('15-separate-funding');
        } else await adjust('fund');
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
      } = await researchOperator(process.cwd(), digest, intercept, library));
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
    } else if (['truncated', 'uncertain', 'expired', 'refused'].includes(mode)) {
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
      if (mode === 'refused') await wait(see('Input count could not be confirmed'));
      const first = await ledger.accounting();
      const second = await summarize(await reopen());
      assert.deepEqual(first, second.accounting);
      assert.deepEqual(starts, mode === 'refused' ? ['count'] : ['count', 'generate']);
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
    if (mode === 'recover') {
      await wait(see('Eligible funding unavailable'));
      const grant = hash(read(join(root, 'study-grant.json')));
      assert.deepEqual(starts, ['count', 'generate', 'count']);
      await click('Restore simulated funding');
      await wait(see('Separate funding observation'));
      await capture('15-refreshed');
      await click('Check available funding');
      await wait('!b("Resume existing authorization").disabled');
      assert.deepEqual(starts, ['count', 'generate', 'count']);
      await click('Resume existing authorization');
      await wait(see('Working · no action needed'));
      assert.equal(hash(read(join(root, 'study-grant.json'))), grant);
      states.push({ unchangedPermission: grant, recoveredAfterCount: true });
    }
    const away = mode === 'unattended' || mode === 'pagehold' || mode === 'recover';
    if (away) {
      await wait(see('Working · no action needed'));
      // The initial receipt can reach the browser before the worker has
      // reconstructed the current spending mandate. Wait for both readings.
      await wait('d.querySelectorAll(".study-meters progress").length===2');
      assert(
        await js(
          'return d.querySelector(".study-progress").getBoundingClientRect().top>=-1 && d.querySelector(".study-progress").getBoundingClientRect().bottom<=innerHeight',
        ),
      );
      await capture('02-working');
      await closeMonitor();
      for (let i = 0; i < 1200 && !existsSync(join(root, 'review.html')); i++) await pause(100);
      assert(existsSync(join(root, 'review.html')), 'No unattended review');
      states.push({ closedUntilReview: true, dispatches: starts.slice() });
      await pair();
    }
    // The remaining reads, both challenges and every page hash must finish
    // before this one transition. A slow Windows rehearsal reached settlement
    // but missed the last seal under the single-interaction wait. Allow up to
    // one ordinary wait for each of six tasks plus local queue construction.
    // This is a test polling bound only. No worker deadline or grant changes.
    await wait('g("list")?.options.length>1 && g("pdf")?.naturalWidth', 7 * 500);
    assert.equal(sent.length, 6);
    assert.equal(countCalls.length, 6);
    assert.equal(checks.length, 2);
    assert(
      !existsSync(join(root, 'study-coverage-decision.json')) &&
        !existsSync(join(root, 'coverage-resolution.json')),
    );
    assert(!existsSync(join(root, 'study-draft-1.json')));
    assert(
      await js(
        'return !b("Pause this study") && !b("Cancel this study") && d.body.innerText.includes("AI work complete") && d.body.innerText.includes("6 of 6 responses saved")',
      ),
    );
    const priorSeals = ['1-A', '2-A', '1-B', '2-B'].map((k) => hash(read(join(root, k + '.seal'))));
    const queue = get('queue.json');
    const deferred = Object.values(queue.rows).filter((r) => r.page_question);
    const pageCheck = queue.diagnostics['1'].page_checks['2'];
    assert.equal(pageCheck.no_marks, mode === 'pagehold');
    assert.equal(deferred.length, mode === 'pagehold' ? 0 : 1);
    if (mode === 'pagehold')
      assert(!Object.values(queue.rows).some((r) => r.publication === '1' && r.page === 2));
    else assert.deepEqual(Object.keys(deferred[0].absences).sort(), ['A', 'B']);
    await capture('06-review-ready');
    if (away) {
      const first = await ledger.accounting();
      const second = await summarize(await reopen());
      assert.equal(second.phase, 'review');
      assert.deepEqual(second.accounting, first);
      assert.equal(starts.length, 12);
      put('test.json', {
        mode,
        states,
        starts,
        priorSeals,
        first,
        second,
        checks,
        pageCheck,
        deferred: deferred.length,
        observations: log.report(),
      });
      return;
    }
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
      return { x, y };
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
    // Corroborated readings may belong to another publication even when
    // each document calls its first page "1". Inspect both without leaving
    // the current decision, and compare the image to the pinned bytes.
    const audit = Object.values(queue.rows).filter((r) => !r.reasons.length);
    const required = Object.values(queue.rows).filter((r) => r.reasons.length);
    assert.equal(required.length, count);
    const view = async (entry, source, trigger, label) => {
      const prior = await js('return [g("list").value,g("pdf").src,g("progress").textContent]');
      await hit(trigger);
      await wait('g("inspect").open&&!g("inspectZoom").disabled');
      assert.equal(await js('return g("inspectPassage").textContent'), source.passage);
      const facts = await js(
        'const n=g("inspectPage"),region=g("inspectBox"),p=region.parentElement.parentElement;return [n.naturalWidth,n.naturalHeight,region.style.top,p.scrollTop,g("inspectTitle").textContent]',
      );
      assert(facts[0] && facts[1] && facts[4].includes(entry.binding.identity.model));
      assert(Math.abs(parseFloat(facts[2]) - 100 * source.box[1]) < 0.001);
      const actual = await js(
        'const n=g("inspectPage");return fetch(n.src).then(r=>r.arrayBuffer()).then(v=>crypto.subtle.digest("SHA-256",v)).then(v=>Array.from(new Uint8Array(v), x=>x.toString(16).padStart(2,"0")).join(""))',
        true,
      );
      assert.equal(actual, queue.rendered_pages[entry.publication + '-' + source.page + '.png']);
      await hit('g("inspectZoom")');
      assert.equal(await js('return g("inspectSheet").style.width'), '200%');
      await capture('19-' + label);
      await hit('g("dismiss")');
      await wait('!g("inspect").open');
      assert.deepEqual(
        await js('return [g("list").value,g("pdf").src,g("progress").textContent]'),
        prior,
      );
      events.push({ inspected: label, page: source.page, publication: entry.publication, actual });
    };
    await hit('g("audit").querySelector("summary")');
    // All routine corroborations can come from one long document.
    // Use the two documents' related readings to prove source isolation.
    const indices = [0, audit.length - 1];
    assert(indices[1] > 0);
    for (const j of indices) {
      const entry = audit[j];
      const item = 'g("audit").querySelectorAll("details")[' + j + ']';
      await hit(item + '.querySelector("summary")');
      await view(entry, entry.claim.evidence[0], item + '.querySelector("button")', 'audit-' + j);
    }
    await hit('g("audit").querySelector("summary")');
    await align();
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
      const question = title.includes('Check applicability');
      if (question) {
        assert(
          await js(
            'return g("claim").innerText.includes("Harness option") && !f.querySelector("[name=action]:checked")',
          ),
        );
        await capture('17-deferred');
      }
      const held = question || (dispute && !shared) || /Remote enable/i.test(title);
      if (sibling) {
        const row = required[i];
        const other = queue.rows[row.publication + '-' + row.related[0]];
        assert(other && other.claim);
        await view(
          other,
          other.claim.evidence[0],
          'g("compare").querySelector("button")',
          'related-' + i,
        );
      }
      const action = edit ? 'correct' : sibling ? 'reject' : held ? 'insufficient' : 'confirm';
      if (title.includes('Output 01 current') && !sibling) {
        assert((await js('return g("claim").innerText')).includes('5 A'));
        // Check that one model dispute previews the shared voltage but
        // a local transcription problem does not, before saving anything.
        await choice('reject');
        await js(
          'g("issue").value="model";g("issue").dispatchEvent(new Event("change",{bubbles:true}))',
        );
        assert(await js('return g("linked").textContent.includes("Output 01 voltage")'));
        await capture('21-scope-' + i);
        await js(
          'g("issue").value="measurement";g("issue").dispatchEvent(new Event("change",{bubbles:true}))',
        );
        assert(await js('return !g("linked").querySelector("[data-peer]")'));
      }
      if (sibling || dispute || /Shared supply/i.test(title)) {
        await align();
        await capture('16-context-' + i);
      }
      if (edit) {
        assert(
          await js(
            `return f.querySelector('[name=action][value=confirm]').disabled && g("ownershipStatus").textContent.includes("printed endpoint")`,
          ),
        );
        await screen(1093, 614, 1.25);
        await choice('correct');
        assert(
          await js(
            'return !g("edit-subject") && g("fixedModel").textContent==="T-Q" && !g("ownershipHelp").title && g("ownershipNote").textContent.includes("Incorrect part or model")',
          ),
        );
        await type('edit-concept', 'Output 04 current');
        assert(
          await js(
            'const box=g("region").getBoundingClientRect(),p=g("source").getBoundingClientRect();return box.top>=p.top&&box.bottom<=p.bottom&&box.height>0',
          ),
        );
        await capture('03-correct');
        await hit('g("impact")', false);
        await capture('03-impact');
      } else if (sibling) {
        // Exercise the actual neutral help, including the first untouched
        // finding. Opening it cannot substitute a judgment or a reason.
        const untouched =
          '!f.querySelector("[name=action]:checked")&&!g("reason").value&&!g("wrongModel")&&!g("edit-subject")';
        const shown =
          '!g("ownershipNote").hidden && g("ownershipHelp").getAttribute("aria-expanded")==="true"';
        const hidden =
          'g("ownershipNote").hidden && g("ownershipHelp").getAttribute("aria-expanded")==="false"';
        const beforeHelp = await js('return g("msg").textContent');
        await rpc('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
        const point = await hit('g("ownershipHelp")', false);
        await wait(hidden + '&&' + untouched);
        await capture('19-closed-' + i);
        await rpc('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
        await wait(shown + '&&' + untouched);
        assert(
          await js(
            'const r=g("ownershipNote").getBoundingClientRect(); return r.top>=0 && r.left>=0 && r.bottom<=f.documentElement.clientHeight && r.right<=f.documentElement.clientWidth',
          ),
        );
        await capture('19-ownership-' + i);
        await rpc('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
        await wait(hidden);
        await hit('g("ownershipHelp")');
        await wait(shown);
        await rpc('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
        await wait(shown);
        await hit('g("ownershipHelp")');
        await wait(hidden);
        // Tab away and back using native input. Escape must only dismiss.
        for (const modifiers of [0, 8]) {
          for (const type of ['keyDown', 'keyUp'])
            await rpc('Input.dispatchKeyEvent', {
              type,
              key: 'Tab',
              code: 'Tab',
              windowsVirtualKeyCode: 9,
              modifiers,
            });
        }
        await wait(shown + '&&f.activeElement===g("ownershipHelp")');
        for (const type of ['keyDown', 'keyUp'])
          await rpc('Input.dispatchKeyEvent', {
            type,
            key: 'Escape',
            code: 'Escape',
            windowsVirtualKeyCode: 27,
          });
        await wait(hidden + '&&' + untouched);
        assert.equal(await js('return g("msg").textContent'), beforeHelp);
        assert(!existsSync(join(root, 'study-draft-' + (revision + 1) + '.json')));
        events.push({
          neutralHelp: true,
          item: i,
          hover: true,
          click: true,
          keyboard: true,
          untouched: true,
        });
        await choice(action);
        assert(await js('return !g("reason").value'));
      } else await choice(action);
      if (action === 'reject' || action === 'insufficient') {
        assert(
          await js('return g("issue").required && !g("issue").value && !g("reason").required'),
        );
        await hit('g("save")');
        await wait('g("msg").textContent.includes("what is in doubt")');
        assert(!existsSync(join(root, 'study-draft-' + (revision + 1) + '.json')));
        await js(
          'g("issue").value=' +
            JSON.stringify(sibling ? 'model' : 'applicability') +
            ';g("issue").dispatchEvent(new Event("change",{bubbles:true}))',
        );
        const why = sibling ? 'Different model' : 'Cannot establish applicability';
        await type('reason', why);
        if (sibling) {
          await hit('g("ownershipHelp")');
          await wait('!g("ownershipNote").hidden');
          await hit('g("fixedModel")');
          assert(
            await js(
              'return g("ownershipNote").hidden && f.querySelector("[name=action]:checked")?.value==="reject" && g("reason").value==="Different model"',
            ),
          );
        }
        if (!dispute) {
          await choice('confirm');
          assert(await js('return !g("reason").required && !g("reason").value'));
          await choice(action);
          assert.equal(await js('return g("reason").value'), why);
        }
        await capture('18-required-' + action + '-' + i);
      } else assert(await js('return !g("reason").required'));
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
        if (mode === 'browser') await separateMonitor();
        else await rpc('Page.navigate', { url: 'about:blank' });
        await go();
        await wait('g("progress")?.textContent.startsWith("1 of ")&&' + ready);
        await hit('g("prev")');
        await wait(ready);
        assert(await js('return g("past").innerText.includes("1 saved")'));
        await type('reason', 'unsaved edit');
        await wait(see(mode === 'browser' ? 'Unsaved edit.' : 'Unsaved changes'));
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
        if (mode === 'browser') await separateMonitor();
        else await rpc('Page.navigate', { url: 'about:blank' });
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        exerciseBreak();
        // The original, deliberately short spending permission is now
        // expired. Reconstruct saved review without any renewed authority.
        assert(Date.now() > get('study-grant.json').until);
        assert(Date.now() < Math.min(release.expires, allocated.ends, allocated.expires));
        states.push({ reviewAfterSpendingDeadline: true, dispatches: starts.length });
        ({
          server,
          origin: base,
          issuePairing,
        } = await researchOperator(process.cwd(), digest, intercept, library));
        await pair();
        await wait('g("progress")?.textContent.startsWith("1 of ")&&' + ready);
        assert.deepEqual(snapshot(), beforeBreak);
        assert(!existsSync(join(root, 'study-draft-2.json')));
        states.push({ restartAfterSave: true, advancedMs: breakMs, readback: beforeBreak });
        await hit('g("prev")');
        await wait(ready);
        assert.equal(await js('return g("reason").value'), '');
      } else {
        await wait(ready + '&&g("receipt").textContent.startsWith("Saved item ' + (i + 1) + ' ·")');
        assert.equal(await js('return g("list").selectedIndex'), Math.min(i + 1, count - 1));
        if (i + 1 < count) {
          assert(await js('return !f.querySelector("[name=action]:checked")&&!g("reason").value'));
          if (i === 1) {
            await align();
            await capture('20-advanced');
          }
        } else
          assert(await js('return g("receipt").innerText.includes("All draft decisions saved")'));
      }
      if (edit) {
        if (i > 0 && i + 1 < count) {
          await hit('g("prev")');
          await wait(ready);
        }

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
      if ((i === 0 || edit) && i + 1 < count) await hit('g("next")');
    }
    for (const name of ['confirm', 'correct', 'reject', 'insufficient'])
      assert(
        events.some((e) => e.action === name),
        name,
      );
    assert(events.some((e) => e.dispute) && events.some((e) => e.sibling));
    assert.equal(new Set(events.filter((e) => e.inspected).map((e) => e.publication)).size, 2);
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
    await wait('d.querySelector(".results-list button")');
    const findings = get('study-resolved.json').summary.findings;
    assert.equal(findings.length, Object.keys(queue.rows).length);
    for (const verb of ['correct', 'reject', 'insufficient']) {
      const expected = findings.filter((x) => x.action === verb);
      assert(expected.length > 0);
      await js(
        `const filter=d.querySelectorAll('.study-results select')[1];filter.value="${verb}";filter.dispatchEvent(new Event("change",{bubbles:true}))`,
      );
      await wait('d.querySelectorAll(".results-list button").length===' + expected.length);
      await js('d.querySelector(".results-list button").click()');
      await wait('d.querySelector(".finding-detail")');
      if (verb === 'correct') {
        const listTitle = await js(
          'return d.querySelector(".results-list button strong").textContent',
        );
        assert.equal(listTitle, expected[0].model + ' · ' + expected[0].value.concept);
        await wait(
          'd.querySelector(".finding-detail").innerText.includes("Reviewed interpretation")',
        );
        await js('d.querySelector(".finding-detail button").click()');
        await wait('d.querySelector(".finding-detail img")?.naturalWidth>0');
      } else {
        await wait(
          'd.querySelector(".finding-detail").innerText.includes(' +
            JSON.stringify(expected[0].reason) +
            ')',
        );
      }
      await js('d.querySelector(".study-results").scrollIntoView({block:"start"})');
      await capture('04-detail-' + verb);
    }
    await js('b("Accept research inventory").scrollIntoView({block:"center"})');
    await capture('04-resolved');
    await hit('b("Accept research inventory")');
    await wait('d.body.innerText.includes("Research inventory accepted")');
    assert(await js('return !!d.querySelector(".study-results")&&!b("Finish evidence review")'));
    await js(
      'd.querySelector(".reference-work h2:last-of-type")?.scrollIntoView({block:"center"});window.scrollTo(0,d.body.scrollHeight)',
    );
    await capture('05-accepted');
    if (mode === 'browser') {
      await js(
        `[...d.links].find(x=>x.textContent==="Return to originating ingestion request").click()`,
      );
      await wait(
        'd.body.innerText.includes("Accepted reference available for independent scoring")',
      );
      await capture('06-back-to-ingestion');
      await js(`[...d.links].find(x=>x.textContent==="Inspect accepted research results").click()`);
      await wait('d.body.innerText.includes("Research inventory accepted")');
    }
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
    const explained = Object.values(get('actions.json').actions).filter(
      (x) => x.action === 'reject' || x.action === 'insufficient',
    );
    assert.equal(explained.length, 7);
    assert(
      explained.every(
        (x) =>
          x.reason ===
          (x.action === 'reject' ? 'Different model' : 'Cannot establish applicability'),
      ),
    );
    assert.equal(first.summary.rejected, 2);
    assert.equal(first.summary.held, 5);
    assert(
      events.some((e) => e.title?.includes('Check applicability') && e.action === 'insufficient'),
    );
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
    if (evalUi && !String(e).includes('No test browser reply'))
      console.error(
        await evalUi(
          'return [d.body.innerText.slice(-260),g("msg")?.textContent,f?.body.innerText.slice(0,240)]',
        ).catch(() => ''),
      );
    throw e;
  } finally {
    // The isolated launcher PID can be gone while its browser is still running.
    // Allow up to 1.5 s for local shutdown before launcher cleanup. This small
    // grace period only bounds teardown, never participant access or startup.
    // Ask that exact loopback test session to close before releasing its launcher.
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ id: -1, method: 'Browser.close' }));
      await Promise.race([
        new Promise((done) => ws.addEventListener('close', done, { once: true })),
        pause(1500),
      ]);
    }
    ws?.close();
    edge.kill();
    server.closeAllConnections();
    server.close();
  }
}
