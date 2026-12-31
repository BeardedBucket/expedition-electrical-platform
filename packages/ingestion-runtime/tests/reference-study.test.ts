import { capacity, partitions, reconcilePasses } from '../src/reference-capacity.js';
import {
  assessReadiness,
  checkRelease,
  checks as releaseChecks,
} from '../src/reference-release.js';
import { packInventory } from '../src/reference-compact.js';
import { allocationBalance } from '../src/reference-execution.js';
import { countReceipt } from '../src/reference-count.js';
import { blockedStudy, restoredPause, validateStudySetup } from '../src/reference-coordinator.js';

it('keeps the attempted reservation on pause replay and later settlement on a manual stop', () => {
  const replay = {
    phase: 'reading',
    steps: [{ slot: '1-A', state: 'sealed', reserved: 500320 }],
    budget: { shortfall: 0, maximum: 500320, recognized: 14101 },
  } as unknown as Parameters<typeof restoredPause>[1];
  const paused = {
    phase: 'paused',
    steps: [],
    reason: 'insufficient_funding',
    budget: { maximum: 552965, shortfall: 552965, credits: 0 },
  } as unknown as Parameters<typeof restoredPause>[0];
  for (const reason of [
    'insufficient_funding',
    'hard_limit',
    'authorization_exhausted',
    'funding_expired',
    'pool_busy',
  ] as const) {
    const value = restoredPause({ ...paused, reason }, replay);
    expect(value.budget).toEqual(paused.budget);
    expect(value.steps).toEqual(replay.steps);
  }
  expect(restoredPause({ ...paused, reason: 'owner_pause' }, replay).budget).toEqual(replay.budget);
  expect(restoredPause({ ...paused, budget: undefined }, replay).budget).toBeUndefined();
});
it('rejects a stale setup, reordered publication, changed scenario and excessive limits', () => {
  const good = {
    name: 'Study',
    originals: ['one', 'two'],
    authorization: 4,
    until: 10,
    scenario: 'standard',
  };
  const call = (v: unknown) => validateStudySetup(v, good.originals, 5, 12, 2);
  expect(call(good)).toEqual(good);
  for (const delta of [
    { name: '  ' },
    { scenario: 'live' },
    { originals: ['two', 'one'] },
    { originals: ['one'] },
    { name: 'title\nsecond line' },
    { authorization: 6 },
    { authorization: 2.5 },
    { until: 2 },
    { until: 13 },
  ])
    expect(() => call({ ...good, ...delta })).toThrow();
});
import { it, expect } from 'vitest';
import { recordProof } from '../../../scripts/architecture-proof.js';
import {
  researchModel,
  initialCounts,
  referenceWire,
  referenceSchedule,
  readStudyOutput,
} from '../src/reference-plan.js';
import { countProjection, simulatedCount, verifyCount } from '../src/reference-count.js';
import {
  selected,
  countedExposure,
  countedPolicy,
  referencePolicy,
  capability,
  fitsWindow,
  maximumInput,
  researchCost,
  uncached,
  usageClasses,
} from '../src/reference-policy.js';
import {
  sha,
  exposure,
  priceCount,
  AccountingBook,
  makeReservation,
  binding,
  type Reservation,
} from '../src/accounting.js';

it('isolates research receipts and deducts post-observation charges only once [transport]', ({
  task,
}) => {
  const wire = referenceWire(source, '1', 'A', selected.A, undefined, 'high');
  const scope = { grant: sha('isolated'), task: sha('approved'), start: 100, expires: 200 };
  const raw = JSON.stringify({ object: 'response.input_tokens', input_tokens: 3200 });
  const dry = countReceipt(wire, scope, raw, 110, 'intercepted');
  const provider = countReceipt(wire, scope, raw, 110, 'included');
  expect(dry.digest).not.toBe(provider.digest);
  const inputs = [dry, simulatedCount(wire, scope, raw, 110), { ...provider, raw: '{}' }];
  for (const receipt of inputs)
    expect(() => verifyCount(wire, scope, receipt, 115, 'included')).toThrow();
  const base = new AccountingBook(referencePolicy).report();
  const funds = {
    period: 'independent',
    starts: 10,
    ends: 300,
    observed: 80,
    expires: 200,
    available: 7900000,
    prefix: sha(JSON.stringify(base)),
    exclusive: true,
    includedOnly: true,
    paidOverflowBlocked: true,
  };
  const active = { ...base, committed_micro_usd: 2000000, held_micro_usd: 700000 };
  for (const change of [
    { exclusive: false },
    { observed: 120 },
    { expires: 110 },
    { prefix: sha('other') },
    { paidOverflowBlocked: false },
    { includedOnly: false },
  ])
    expect(() => allocationBalance({ ...funds, ...change }, active, base, 110)).toThrow();
  const values = {
    input: verifyCount(wire, scope, provider, 115, 'included').input,
    eligible: allocationBalance(funds, active, base, 110).available,
    intercepted: dry.simulation,
    live: provider.simulation,
  };
  recordProof(
    task,
    'transport',
    Object.entries(values).map(([id, result]) => ({
      id,
      result,
      scenario: 'installation',
      evidence: [dry.digest, provider.digest, funds.prefix],
    })),
  );
});
function publication(model: string, pages: number) {
  const original = '%PDF-' + model;
  return {
    identity: { model, manufacturer: 'Fiction', part: null },
    pages,
    sha256: sha(original),
    package: sha('fixture'),
    pdf: Buffer.from(original).toString('base64'),
    render: Array.from({ length: pages }, () => sha('page')),
  };
}
const source = {
  instructions: 'Isolated. Inspect every page.',
  items: { 1: publication('Test-X', 2), 2: publication('Other', 40) },
};
const terms = {
  project: 'fixture',
  mode: 'simulation' as const,
  expires: '2030-01-01T00:00:00.000Z',
  pin: sha('v3'),
  accounting: sha('empty'),
  transition: sha('simulation'),
  models: { A: researchModel, B: researchModel },
};
const page = { page: 1, text: 'Table', visible: true, visual: 'Schematic', concern: '' };
const result = (inspection: unknown, changes: object = {}) =>
  JSON.stringify({
    status: 'completed',
    store: false,
    output: [
      {
        role: 'assistant',
        type: 'message',
        status: 'completed',
        content: [
          {
            type: 'output_text',
            text: JSON.stringify({
              inspection,
              answer: { rendered_pages: [1], absences: [], claims: [] },
            }),
          },
        ],
      },
    ],
    ...changes,
  });
const permits = (x: string) => {
  try {
    return !!readStudyOutput(x, 1, 'A');
  } catch {
    return false;
  }
};
it('binds isolated originals, exact B continuation, exposure and complete inspection [study]', ({
  task,
}) => {
  const plan = referenceSchedule(source, terms);
  const a = referenceWire(source, '1', 'A', researchModel);
  const b = referenceWire(source, '1', 'B', researchModel);
  expect(a.payload).toBe(b.payload);
  const reply = (output: string) => ({
    output,
    seal: sha(output),
    answer: {},
    request: sha('req'),
    response: sha('res'),
  });
  const prior = {
    A: reply('sealed A'),
    B: reply(' B verbatim '),
    brief: {
      instructions: 'Recheck',
      categories: [],
      sealed_pair: sha('pair'),
      first_reads: { A: {}, B: {} },
    },
  };
  const c = JSON.parse(referenceWire(source, '1', 'C', researchModel, prior).payload);
  expect(c.input[0]).toEqual(JSON.parse(b.payload).input[0]);
  expect(c.input[1].content).toBe(prior.B.output);
  expect(JSON.parse(c.input[2].content).other_reading).toBe(prior.A.output);
  expect(c.store).toBe(false);
  expect(c.tools).toBeUndefined();
  expect(permits(result([page]))).toBe(true);
  for (const inspection of [
    [],
    [page, page],
    [{ ...page, concern: 'unreadable' }],
    [{ ...page, visual: '' }],
  ])
    expect(permits(result(inspection))).toBe(false);
  expect(() =>
    referenceSchedule(source, { ...terms, models: { ...terms.models, B: 'other' } }),
  ).toThrow();
  expect(() =>
    referenceSchedule({ ...source, items: { 1: publication('oversize', 99) } }, terms),
  ).toThrow();
  expect(() =>
    referenceWire(
      { ...source, items: { 1: { ...source.items[1], pdf: 'wrong' } } },
      '1',
      'A',
      researchModel,
    ),
  ).toThrow();
  for (const change of [
    { mode: 'included' as const },
    { pin: sha('old') },
    { accounting: sha('stale') },
  ])
    expect(referenceSchedule(source, { ...terms, ...change }).digest).not.toBe(plan.digest);
  const compactWire = referenceWire(source, '1', 'A', selected.A, undefined, 'high', 'compact.v1');
  const remote = {
    page: 2,
    locator: 'Note 2',
    passage: 'Both outputs require cooling. No simultaneous operation.',
    box: [0, 0, 1, 0.1],
  };
  const local = {
    page: 1,
    locator: 'Table 1',
    passage: 'XA <5 A | XB 5 A',
    box: [0, 0.5, 0.9, 0.1],
  };
  const claim = {
    concept: 'output current',
    subject: 'XA',
    literal: '<5 A',
    unit: 'A',
    meaning: 'strict limit',
    scope: 'output',
    conditions: ['cooling'],
    restrictions: ['No simultaneous operation'],
    uncertainty: 'duty unspecified',
    kind: 'rating',
    evidence: [local, remote],
  };
  const answer = {
    rendered_pages: [1, 2],
    claims: [claim, { ...claim, subject: 'XB', literal: '5 A', meaning: 'rating' }],
    absences: [],
  };
  const compact = packInventory([page, { ...page, page: 2 }], answer);
  const unpack = (x: unknown, wire = compactWire) => {
    const message = {
      ...JSON.parse(result([page])).output[0],
      id: 'm',
      phase: 'final_answer',
      content: [{ type: 'output_text', text: JSON.stringify(x) }],
    };
    return readStudyOutput(
      result([], {
        model: selected.A,
        usage: {
          input_tokens: 60,
          output_tokens: 150,
          output_tokens_details: { reasoning_tokens: 50 },
          total_tokens: 210,
        },
        output: [{ id: 'r', type: 'reasoning', encrypted_content: 'opaque', summary: [] }, message],
      }),
      2,
      'A',
      wire,
    );
  };
  const decoded = unpack(compact).answer;
  expect(decoded).toStrictEqual(answer);
  expect(() => unpack({ ...compact, e: compact.e.slice(0, 1) })).toThrow();
  expect(() => unpack({ ...compact, d: [...compact.d, 'lost restriction'] })).toThrow();
  expect(() => unpack({ ...compact, d: [] })).toThrow();
  expect(() => unpack({ ...compact, inspection: [page] })).toThrow();
  expect(() => unpack({ ...compact, unreviewed: true })).toThrow();
  expect(compactWire.payload).not.toContain(remote.passage);
  const light = { ink: 10, runs: 2, lines: 3, height: 300, area: 120000 };
  const intense = { ...light, ink: 30000, runs: 5100, lines: 209 };
  const observedWire = referenceWire(
    { ...source, items: { 1: { ...source.items[1], layout: [light, intense] } } },
    '1',
    'A',
    selected.A,
    undefined,
    'high',
    'observations.v1',
  );
  const g = {
    s: 'XA',
    c: ['cooling'],
    r: ['No simultaneous operation'],
    n: [[2, remote.locator, remote.passage, ...remote.box]],
    rows: [
      {
        e: [[1, local.locator, local.passage, ...local.box]],
        v: [
          ['rating', 'output current', '<5 A', 'output', 'strict limit', 'A', 'duty unspecified'],
        ],
      },
    ],
  };
  const apply = (groups: unknown[]) =>
    unpack({ inspection: compact.inspection, groups, absences: [] }, observedWire)
      .answer as typeof answer;
  const observedReading = apply([g]);
  expect(observedReading.claims).toEqual([claim]);
  expect(apply([g])).toEqual(observedReading);
  const variants = apply([
    g,
    {
      ...g,
      s: 'XB',
      rows: [
        {
          ...g.rows[0],
          v: [['rating', 'output current', '5 A', 'output', 'rating', 'A', 'duty unspecified']],
        },
      ],
    },
  ]);
  expect(variants).toEqual(answer);
  const columns = {
    ...g,
    s: '',
    rows: [
      {
        ...g.rows[0],
        v: [
          [
            'rating',
            'output current',
            '<5 A',
            'output',
            'strict limit',
            'A',
            'duty unspecified',
            'XA',
          ],
          ['rating', 'output current', '5 A', 'output', 'rating', 'A', 'duty unspecified', 'XB'],
        ],
      },
    ],
  };
  expect(apply([columns])).toEqual(answer);
  expect(() => apply([{ ...columns, n: [] }])).toThrow();
  expect(apply([columns])).toEqual(answer);
  const forged = (passage: string) => ({
    ...g,
    rows: [{ ...g.rows[0], e: [[1, local.locator, passage, ...local.box]] }],
  });
  // Keep full identifiers apart even when the value and the restriction
  // are the same. The owner may be declared in a different block.
  const left = forged('XA | output | <5 A');
  const right = { ...forged('XA-0 | output | <5 A'), s: 'XA-0' };
  const ordered = apply([left, right]);
  expect(ordered.claims.map((x) => x.subject)).toEqual(['XA', 'XA-0']);
  expect(apply([right, left]).claims.reverse()).toEqual(ordered.claims);
  expect(() => apply([left, { ...right, s: 'XA' }, right])).toThrow();
  expect(() => apply([right, { ...left, s: 'XA-0' }, left])).toThrow();
  expect(apply([left, right])).toEqual(ordered);
  // A self-consistent substitution can only be disputed against the original.
  expect(apply([left, { ...left, s: 'XA' }]).claims[1]).not.toEqual(ordered.claims[1]);
  for (const change of [
    forged('Model XB: <5 A'),
    forged('XA 5 A'),
    forged('XA <5 Ah'),
    forged('XA <5 A/h'),
    forged('XA 5 A | XB <5 A'),
    { ...g, n: [[2, remote.locator, 'Model XB: ' + remote.passage, ...remote.box]] },
    { ...g, s: '', rows: g.rows },
    { ...g, s: 'XA', rows: [{ ...g.rows[0], v: [[...g.rows[0]!.v[0]!, 'XB']] }] },
    { ...g, n: [] },
    { ...g, c: ['forced cooling'] },
    { ...g, s: 0 },
    { ...g, n: [1] },
    { ...g, extra: [] },
    { ...g, rows: [{ ...g.rows[0], v: [['rating', 'x', '<5 A', 'out', '', 'W']] }] },
  ])
    expect(() => apply([change])).toThrow();
  const general = {
    s: null,
    c: [],
    r: [],
    n: [],
    rows: [
      {
        e: [[1, 'panel', '12 zorb', 0, 0, 1, 1]],
        v: [['rating', 'phase swing', '12 zorb', 'dry input']],
      },
    ],
  };
  const inferred = apply([general]).claims[0]!;
  expect(inferred.subject).toBe(source.items[1].identity.model);
  expect(inferred.meaning).toBe('12 zorb');
  expect(apply([general, g]).claims[0]).toEqual(inferred);
  expect(apply([general]).claims).toEqual([inferred]);
  expect(() =>
    apply([
      { ...general, rows: [{ ...general.rows[0], e: [[1, 'panel', '<12 zorb', 0, 0, 1, 1]] }] },
    ]),
  ).toThrow();
  expect(capacity(40, Array(40).fill(light), false).limit).toBeLessThan(
    capacity(40, Array(40).fill(intense), false).limit,
  );
  expect(capacity(7, Array(7).fill(light), true).limit).toEqual(
    capacity(9, Array(9).fill(light), true).limit,
  );
  const pair = ['left', 'right'];
  const proposal = validateStudySetup(
    { name: 'Offline', scenario: 'recovery', originals: pair, authorization: 1300000, until: 42 },
    pair,
    25000000,
    43,
    1,
  );
  const stop = restoredPause(
    {
      phase: 'paused',
      steps: [],
      reason: 'insufficient_funding',
      budget: { shortfall: 552965, recognized: 14101 },
    } as unknown as Parameters<typeof restoredPause>[0],
    {
      phase: 'reading',
      steps: [],
      budget: { shortfall: 0, recognized: 0 },
    } as unknown as Parameters<typeof restoredPause>[1],
  );
  const observed = {
    proposedLimit: proposal.authorization,
    reopenedGap: stop.budget?.shortfall,
    savedUsage: stop.budget?.recognized,
    labelledCells: ordered.claims.map((x) => x.subject).join('/'),
    constructed: observedReading.claims.length,
    novel: inferred.unit,
    separateOwners: new Set(variants.claims.map((x) => x.subject)).size,
    restored: (decoded as typeof answer).claims.length,
    remote: (decoded as typeof answer).claims[0]!.evidence[1]!.page,
    shortCap: compactWire.output_limit,
    manualCap: referenceWire(source, '2', 'A', selected.A, undefined, 'high', 'compact.v1')
      .output_limit,
    isolated: plan.scope.tasks.filter((x) => !x.template).length,
    continuations: plan.scope.tasks.filter((x) => x.template).length,
    mixed: a.payload.includes(source.items[2].pdf) || a.payload.includes('sealed A'),
    missing: permits(result([{ ...page, visible: false }])),
    truncated: permits(result([page], { status: 'incomplete' })),
    external: permits(result([page], { previous_response_id: 'external' })),
    reserved: plan.scope.total,
  };
  recordProof(
    task,
    'study',
    Object.entries(observed).map(([id, result]) => ({
      id,
      result,
      scenario: 'contexts',
      evidence: [plan.digest, sha(a.payload), id],
    })),
  );
});

it('preserves sealed reasoning and enforces research boundaries [research]', ({ task }) => {
  const { A, B } = selected;
  const plan = referenceSchedule(source, { ...terms, models: selected });
  expect(plan.scope.tasks.map((t) => t.model)).toEqual([A, A, B, B, B, B]);
  expect(plan.scope.tasks.map((t) => t.effort)).toEqual([
    'high',
    'high',
    'high',
    'high',
    'xhigh',
    'xhigh',
  ]);
  expect(plan.scope.activeAuthorization).toBe(0);
  expect(plan.scope.total).toBeGreaterThan(plan.scope.cap);
  const wire = referenceWire(source, '1', 'B', B, undefined, 'high');
  const message = { ...JSON.parse(result([page])).output[0], id: 'm', phase: 'final_answer' };
  const reason = { id: 'r', type: 'reasoning', encrypted_content: 'opaque', summary: [] };
  const phase = { ...message, id: 'before', phase: 'commentary' };
  const items = [reason, phase, { ...reason, id: 'again' }, message];
  const usage = {
    input_tokens: 60,
    output_tokens: 150,
    output_tokens_details: { reasoning_tokens: 50 },
    total_tokens: 210,
  };
  const raw = (changes: object = {}) =>
    result([page], { model: B, usage, output: items, ...changes });
  const parse = (changes: object) => readStudyOutput(raw(changes), 1, 'B', wire);
  const accepted = parse({});
  const prior = { request: sha('request'), response: sha(raw()), seal: sha('B'), ...accepted };
  const continuation = {
    A: { ...prior, output: 'private', replay: undefined },
    B: prior,
    brief: {
      instructions: 'check',
      sealed_pair: sha('pair'),
      categories: [],
      first_reads: { A: prior.answer, B: prior.answer },
    },
  };
  const challenge = () =>
    JSON.parse(referenceWire(source, '1', 'C', B, continuation, 'xhigh').payload);
  const next = challenge();
  const follow = referenceWire(source, '1', 'C', B, continuation, 'xhigh');
  const projected = JSON.parse(countProjection(follow).payload);
  expect(projected.input).toEqual(next.input);
  expect(projected.input.at(-2).text.format.strict).toBe(true);
  expect(projected.input[1].encrypted_content).toBe('opaque');
  expect(projected.input[2].phase).toBe('commentary');
  expect(() => countProjection(referenceWire(source, '1', 'C', B, undefined, 'xhigh'))).toThrow();
  const changed = { ...next, input: [...next.input] };
  changed.input.splice(1, 1);
  const authority = { grant: sha('fixture'), task: sha('C'), start: 100, expires: 200 };
  const receipt = simulatedCount(
    follow,
    authority,
    '{"object":"response.input_tokens","input_tokens":72480}',
    120,
  );
  expect(() =>
    verifyCount({ ...follow, payload: JSON.stringify(changed) }, authority, receipt, 125),
  ).toThrow();
  expect(next.input.slice(1, -2)).toEqual(items);
  expect(next.input[0]).toEqual(JSON.parse(wire.payload).input[0]);
  expect(next.input.at(-2)).toMatchObject({
    type: 'configuration_update',
    reasoning: { effort: 'xhigh' },
  });
  expect(JSON.parse(next.input.at(-1).content).other_reading).toEqual(prior.answer);
  expect(next.input.at(-1).content).not.toContain('opaque');
  expect(next.input.at(-1).content).not.toContain('private');
  for (const change of [
    { status: 'incomplete' },
    { model: A },
    { usage: { ...usage, output_tokens: wire.output_limit + 1 } },
    { usage: { ...usage, total_tokens: 1050001 } },
    { usage: { ...usage, input_tokens: 922001, total_tokens: 922151 } },
    { usage: { ...usage, input_tokens: undefined } },
    { input_transformations: [{}] },
    ...[
      [message],
      [message, reason],
      [reason, reason, message],
      [{ ...reason, status: 'incomplete' }, message],
      [{ ...reason, encrypted_content: null }, message],
      [reason, { ...message, phase: null }],
    ].map((output) => ({ output })),
  ]) {
    expect(() => parse(change)).toThrow();
  }
  prior.replay!.items.reverse();
  expect(challenge).toThrow();
  prior.replay!.items.reverse();
  prior.response = sha('unrelated');
  expect(challenge).toThrow();
  expect(() => referenceWire(source, '1', 'C', A, undefined, 'xhigh')).toThrow();
  const reads = (reads: number) => ({ ...uncached, reads });
  expect(researchCost(A, 10, 0, reads(10))).toBe(1);
  expect(researchCost(A, 11, 0, reads(11))).toBe(2);
  expect(researchCost(B, 272000, 1, uncached)).toBe(2176040);
  expect(researchCost(B, 272001, 1, reads(272001))).toBe(217661);
  expect(researchCost(A, 10, 1, { reads: 2, shortWrites: 4, extendedWrites: 4 })).toBe(41);
  expect(() => researchCost(B, 1, 0, reads(2))).toThrow();
  const u = {
    ...usage,
    input_tokens: 50,
    input_tokens_details: {
      cached_tokens: 1,
      cache_write_tokens: 2,
      cache_write_tokens_details: { ttl_30m_tokens: 2, ttl_12h_tokens: 0 },
    },
  };
  expect(usageClasses(u)).toEqual({ reads: 1, shortWrites: 2, extendedWrites: 0 });
  for (const invalid of [
    { ...u, input_tokens: 1 },
    { ...u, output_tokens: 49 },
    { ...u, input_tokens_details: undefined },
    { ...u, input_tokens_details: { ...u.input_tokens_details, cache_write_tokens: 1 } },
  ])
    expect(() => usageClasses(invalid)).toThrow();
  const observed = {
    items: next.input.length - 3,
    ceiling: plan.scope.cap,
    covered: plan.scope.completionCovered,
    long: researchCost(B, 272001, 1, uncached),
    maximum: plan.scope.tasks.at(-1)!.quote.amount,
  };
  recordProof(
    task,
    'research',
    Object.entries(observed).map(([id, result]) => ({
      id,
      result,
      scenario: 'research',
      evidence: [plan.digest, sha(wire.payload), id],
    })),
  );
});

it('counts complete inputs separately from exposure and execution [counting]', ({ task }) => {
  const { A, B } = selected;
  const scoped = { ...terms, models: selected };
  const plan = referenceSchedule(source, scoped),
    counts = initialCounts(source, scoped);
  const x = referenceWire(source, '1', 'A', A, undefined, 'high');
  const body = JSON.parse(x.payload);
  const projection = countProjection(x);
  expect(counts.scope.initial[0]!.request).toEqual(projection.binding);
  expect(counts.scope.authorized).toBe(false);
  expect(counts.scope.generation).toBe(false);
  const sent = JSON.parse(projection.payload);
  expect(sent).toEqual({
    model: A,
    instructions: body.instructions,
    input: body.input,
    reasoning: body.reasoning,
    text: body.text,
    truncation: 'disabled',
  });
  expect(sent.input[0].content[1].detail).toBe('high');
  expect(sent.text.format.strict).toBe(true);
  expect(sent.max_output_tokens).toBeUndefined();
  for (const model of [A, B]) {
    const limits = capability(model);
    expect(fitsWindow(limits, 922000, 128000)).toBe(true);
    expect(fitsWindow(limits, 922001, 1)).toBe(false);
    expect(fitsWindow(limits, 1, 128001)).toBe(false);
    expect(fitsWindow({ ...limits, context: 1049999 }, 922000, 128000)).toBe(false);
    expect(maximumInput(model, 1)).toBe(922000);
    expect(() => maximumInput(model, 128001)).toThrow();
  }
  expect(() => exposure({ ...x, input_bound: 922001 })).toThrow();
  expect(() => exposure({ ...x, output_limit: 128001 })).toThrow();
  expect(() => exposure({ ...x, context: 1050001 })).toThrow();
  expect(() =>
    exposure({
      ...x,
      meter: {
        wire_sha256: sha(x.payload),
        input_tokens: x.input_bound,
        overhead_tokens: 0,
        enforcement: 'provider_hard_limit',
        contract: 'response.input_tokens',
      },
    }),
  ).toThrow();
  const grant = { grant: sha('fiction'), task: sha('first'), start: 100, expires: 200 };
  const raw = '{"object":"response.input_tokens","input_tokens":272001}';
  const result = simulatedCount(x, grant, raw, 110);
  expect(verifyCount(x, grant, result, 115)).toEqual(result);
  expect(result.allWrites).toBe(1728645);
  expect(exposure(x).amount).toBe(4978640);
  for (const reply of [
    '{}',
    raw.replace('272001', '0'),
    raw.replace('272001', '922001'),
    raw.replace('272001', '12.3'),
    raw.replace('response.input_tokens', 'response'),
    raw.replace('272001', '2,"input_tokens":3'),
  ])
    expect(() => simulatedCount(x, grant, reply, 111)).toThrow();
  for (const changes of [
    { model: B },
    { store: true },
    { tools: [] },
    { unknown_option: true },
    { max_output_tokens: 1 },
    { prompt_cache_options: { mode: 'implicit', ttl: '12h' } },
    { truncation: 'auto' },
  ])
    expect(() =>
      countProjection({ ...x, payload: JSON.stringify({ ...body, ...changes }) }),
    ).toThrow();
  const edited = structuredClone(body);
  edited.text.format.schema.description = 'different';
  const alternate = referenceWire(source, '1', 'B', B, undefined, 'high');
  for (const wire of [
    alternate,
    { ...x, payload: JSON.stringify(edited) },
    { ...x, payload: x.payload.replace('Test-X', 'Changed') },
    { ...x, payload: x.payload.replace(source.items[1].pdf, source.items[2].pdf) },
    { ...x, payload: x.payload.replace('Inspect', 'Recheck') },
  ])
    expect(() => verifyCount(wire, grant, result, 120)).toThrow();
  for (const now of [109, 200, 201]) expect(() => verifyCount(x, grant, result, now)).toThrow();
  expect(() => verifyCount(x, { ...grant, task: sha('second') }, result, 111)).toThrow();
  expect(() => verifyCount(x, grant, { ...result, input: 1 }, 115)).toThrow();
  expect(() =>
    referenceSchedule(source, { ...scoped, mode: 'included', counting: 'simulation' }),
  ).toThrow();
  const counted = {
    ...scoped,
    counting: 'simulation' as const,
    countedRisk: { policy: countedPolicy },
  };
  const risk = referenceSchedule(source, counted);
  expect(risk.digest).not.toBe(
    referenceSchedule(source, { ...scoped, counting: 'simulation' }).digest,
  );
  expect(risk.scope.terms.countedRisk?.paddingPercent).toBe(10);
  expect(() =>
    referenceSchedule(source, { ...scoped, countedRisk: counted.countedRisk }),
  ).toThrow();
  for (const paddingPercent of [NaN, -1, 0.5]) {
    expect(() =>
      referenceSchedule(source, {
        ...counted,
        countedRisk: { policy: countedPolicy, paddingPercent },
      }),
    ).toThrow();
  }
  const sample = [24366, 296744, 24366, 296744, 77683, 374637].map((input, i) =>
    countedExposure(i < 2 ? A : B, input, i % 2 ? 36864 : 24576),
  );
  const lower = countedExposure(A, 247272, 24576);
  const upper = countedExposure(A, 247273, 24576);
  expect(lower.selected).toBe(925760);
  expect(upper.selected).toBe(1728645);
  expect(countedExposure(A, 922000, 24576).selected).toBe(4978640);
  const observed = {
    lower: lower.tokens,
    upper: upper.tokens,
    unpadded: sample.reduce((s, x) => s + x.observed, 0),
    padded: sample.reduce((s, x) => s + x.selected, 0),
    known: counts.scope.initial.length,
    input: plan.scope.tasks[0]!.quote.input_limit,
    full: plan.scope.total,
    manual: plan.scope.tasks.at(-1)!.quote.amount,
    disclosure: counts.scope.generation,
    overLimit: fitsWindow(capability(A), 922001, 1),
  };
  recordProof(
    task,
    'counting',
    Object.entries(observed).map(([id, result]) => ({
      id,
      result,
      scenario: 'counting',
      evidence: [counts.digest, projection.binding.generation_sha256, id],
    })),
  );
});

it('replays counted decisions with exact price, count and funding proof and freezes discrepancies [recovery]', async ({
  task,
}) => {
  const wire = referenceWire(source, '1', 'A', selected.A, undefined, 'high');
  const scope = { grant: sha('count-grant'), task: sha('task'), start: 100, expires: 500 };
  const receipt = simulatedCount(
    wire,
    scope,
    JSON.stringify({ object: 'response.input_tokens', input_tokens: 24366 }),
    120,
  );
  const risk = priceCount(receipt, 10);
  const hash = (v: unknown) => sha(JSON.stringify(v));
  const entry: Reservation = {
    ...makeReservation(
      wire,
      sha('slot'),
      sha('product'),
      {
        project: 'test',
        run: 'counted',
        expires_utc: new Date(500).toISOString(),
        run_micro_usd: 25000000,
        product_micro_usd: 25000000,
        period_micro_usd: 25000000,
        lifetime_micro_usd: 25000000,
        credits_micro_usd: 25000000,
        input_token_budget: 922000,
        plan_sha256: scope.task,
        permission_receipt_sha256: hash([
          scope.grant,
          scope.task,
          receipt.digest,
          countedPolicy,
          10,
          risk.tariff,
        ]),
      },
      100,
    ),
    incremental: true,
    basis: 'provider_counted_risk',
    amount: risk.selected,
    research: {
      model: wire.model,
      version: referencePolicy,
      count: { input: receipt.input, digest: receipt.digest },
      risk,
    },
  };
  const trial = (candidate: Reservation, actual = 24366, stop?: 'reserve' | 'dispatch') => {
    const book = new AccountingBook(referencePolicy);
    const funding = () => ({
      authorization: 25000000,
      until: 500,
      receipt: scope.grant,
      advisoryPercent: 80,
      funds: {
        reflected: hash(book.report()),
        period: 'simulation',
        starts: 1,
        asOf: 120,
        expires: 500,
        ends: 500,
        available: risk.selected,
      },
    });
    const decision = book.apply({
      kind: 'reserve',
      entry: candidate,
      time: 125,
      funding: funding(),
    });
    if (decision !== 'ok' || stop === 'reserve') return { decision, report: book.report() };
    const match = binding(candidate);
    expect(
      book.apply({
        kind: 'dispatch',
        ...match,
        time: 126,
        nonce_sha256: sha('once'),
        funding: funding(),
      }),
    ).toBe('ok');
    if (stop === 'dispatch') return { decision, report: book.report() };
    const outcome = book.apply({
      kind: 'usage',
      ...match,
      input_tokens: actual,
      output_tokens: wire.output_limit,
      provider_id_sha256: sha('id'),
      response_sha256: sha('raw'),
      cache: { reads: 0, shortWrites: actual, extendedWrites: 0 },
    });
    return { decision: outcome, report: book.report() };
  };
  expect(trial(entry).report.recognized_micro_usd).toBe(306675);
  const inside = trial(entry, 24367);
  expect(inside.decision).toBe('conflict');
  expect(inside.report.recognized_micro_usd).toBe(306678);
  expect(inside.report.held_micro_usd).toBe(312768);
  const above = trial(entry, 350000);
  expect(above.decision).toBe('overrun');
  expect(above.report.recognized_micro_usd).toBe(2118640);
  expect(above.report.held_micro_usd).toBe(2118640);
  // Hold the journal read across a poll. A terminal snapshot ends polling.
  const pending = {
    phase: 'reading' as const,
    steps: [{ slot: '1-A', state: 'checking', reserved: entry.amount }],
  };
  const ids = new Map([['1-A', entry.key]]);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocked = blockedStudy(
    pending,
    Error('internal'),
    async () => {
      await gate;
      return above.report;
    },
    ids,
  );
  await Promise.resolve();
  expect(pending.steps[0]!.state).toBe('checking');
  release();
  const terminal = await blocked;
  expect(terminal).toMatchObject({
    phase: 'blocked',
    reason: 'reconciliation',
    liability: { recognized: 2118640, runHeld: 2118640, charged: 2118640 },
  });
  expect(terminal.issue).toBeTruthy();
  expect(terminal.budget).toBeUndefined();
  const other = await blockedStudy(pending, Error(), async () => above.report, new Map());
  const early = await blockedStudy(
    { ...pending, steps: [] },
    Error(),
    async () => above.report,
    ids,
  );
  expect(early.liability?.open).toEqual([{ slot: '1-A', state: 'disputed' }]);
  const interrupted = async (stop: 'reserve' | 'dispatch') =>
    blockedStudy(pending, Error(), async () => trial(entry, 24366, stop).report, ids);
  const observed = {
    dispute: terminal.steps[0]!.state,
    net: terminal.liability!.charged,
    unknown: (await interrupted('dispatch')).steps[0]!.state,
    reservation: (await interrupted('reserve')).steps[0]!.state,
    unrelated: other.steps[0]!.state,
  };
  recordProof(
    task,
    'recovery',
    Object.entries(observed).map(([id, result]) => ({
      scenario: 'journal',
      id,
      result,
      evidence: [entry.key, hash(above.report), id],
    })),
  );
  expect(other.liability).toMatchObject({ runHeld: 0, recognized: 0, held: 2118640 });
  expect(other.reason).toBe('integrity_failure');
  for (const replacement of [
    { tariff: sha('stale') },
    { percent: 5 },
    { receipt: { ...receipt, at: 510 } },
    { receipt: { ...receipt, input: 1 } },
  ]) {
    expect(
      trial({ ...entry, research: { ...entry.research!, risk: { ...risk, ...replacement } } })
        .decision,
    ).toBe('budget');
  }
  expect(trial({ ...entry, permission: sha('different') }).decision).toBe('budget');
  const missing = structuredClone(entry);
  delete missing.research!.count;
  expect(trial(missing).decision).toBe('budget');
});

it('retains full page context across disjoint offline reservations and rejects missing work', () => {
  const pages = 80,
    all = Array.from({ length: pages }, (_, i) => i + 1);
  const ranges = partitions(
    all.map(() => ({ ink: 24000, runs: 3400, area: 90000, lines: 180, height: 300 })),
    true,
  );
  expect(ranges.length).toBeGreaterThan(1);
  const passes = ranges.map((range) => ({
    range,
    scope: 'scope',
    full: 'source',
    inspected: all,
    claims: all
      .slice(range.first - 1, range.last)
      .map((page) => ({ evidence: [{ page }, { page: 80 }] })),
    absent: [],
    status: 'completed',
  }));
  const result = (v: typeof passes) => reconcilePasses('scope', 'source', pages, ranges, v);
  expect(result(passes).map((x) => x.evidence[0].page)).toEqual(all);
  for (const mutate of [
    { status: 'incomplete' },
    { claims: [] },
    { scope: 'stale' },
    { full: 'other' },
    { inspected: [1] },
    { absent: [1] },
    { range: ranges[1] },
  ])
    expect(() => result([{ ...passes[0], ...mutate }, ...passes.slice(1)])).toThrow();
  expect(() => result(passes.slice(1))).toThrow();
});
it('requires pinned independent installation checks on an intercepted release only', () => {
  const release = {
    mode: 'intercepted' as const,
    scope: sha('a'),
    configuration: sha('b'),
    operator: 'Fictional operator',
    accounting: sha('c'),
    pin: sha('d'),
    expires: 200,
    build: sha('e'),
  };
  const sources = Object.fromEntries(
    releaseChecks.map((check) => [
      check,
      JSON.stringify({
        binding: sha(JSON.stringify(release)),
        decision: 'pass',
        check,
        evidence: 'fixture',
        observed: 20,
        expires: 200,
      }),
    ]),
  );
  const packet = {
    version: 'offline.release.v1',
    release,
    inspected: 40,
    proofs: Object.fromEntries(releaseChecks.map((c) => [c, sha(sources[c])])),
  };
  const raw = JSON.stringify(packet),
    grant = sha(raw);
  checkRelease(release, raw, grant, sources, 60);
  // Even complete installation evidence cannot turn the rehearsal into a release.
  const installation = { ...release, mode: 'included' as const, operator: 'test identity' };
  const binding = sha(JSON.stringify(installation));
  const receipts = Object.fromEntries(
    releaseChecks.map((k) => [k, JSON.stringify({ ...JSON.parse(sources[k]), binding })]),
  );
  const assessment = JSON.stringify({
    ...packet,
    version: 'installation.assessment.v1',
    release: installation,
    proofs: Object.fromEntries(releaseChecks.map((c) => [c, sha(receipts[c])])),
  });
  assessReadiness(installation, assessment, sha(assessment), receipts, 60);
  expect(() => checkRelease(installation, assessment, sha(assessment), receipts, 60)).toThrow();
  checkRelease(release, raw, grant, sources, 200, 'recover');
  const augmented = JSON.stringify({ ...packet, notReviewed: true });
  expect(() => checkRelease(release, augmented, sha(augmented), sources, 60)).toThrow();
  for (const field of Object.keys(release))
    expect(() =>
      checkRelease({ ...release, [field]: 'changed' }, raw, grant, sources, 60),
    ).toThrow();
  for (const proof of releaseChecks) {
    const changed = JSON.stringify({ ...packet, proofs: { ...packet.proofs, [proof]: undefined } });
    expect(() => checkRelease(release, changed, sha(changed), sources, 60)).toThrow();
  }
  for (const delta of [
    { binding: sha('other') },
    { check: 'ownerRelease' },
    { decision: 'deferred' },
    { observed: 41 },
    { expires: 60 },
    { evidence: ' ' },
  ]) {
    const source = JSON.stringify({ ...JSON.parse(sources.build), ...delta });
    const modified = JSON.stringify({
      ...packet,
      proofs: { ...packet.proofs, build: sha(source) },
    });
    expect(() =>
      checkRelease(release, modified, sha(modified), { ...sources, build: source }, 60),
    ).toThrow();
  }
  expect(() =>
    checkRelease(release, raw, grant, { ...sources, build: sources.transport }, 60),
  ).toThrow();
  for (const t of [39, 200]) expect(() => checkRelease(release, raw, grant, sources, t)).toThrow();
  expect(() => checkRelease(release, raw, sha('other'), sources, 60)).toThrow();
  expect(() => checkRelease({ ...release, mode: 'included' }, raw, grant, sources, 60)).toThrow();
});
