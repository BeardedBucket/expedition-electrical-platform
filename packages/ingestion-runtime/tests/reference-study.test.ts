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
  capability,
  fitsWindow,
  maximumInput,
  researchCost,
  uncached,
  usageClasses,
} from '../src/reference-policy.js';
import { sha, exposure } from '../src/accounting.js';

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
  const observed = {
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
  const observed = {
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
