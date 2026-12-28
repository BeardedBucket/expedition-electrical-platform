import { it, expect } from 'vitest';
import { recordProof } from '../../../scripts/architecture-proof.js';
import {
  researchModel,
  referenceWire,
  referenceSchedule,
  readStudyOutput,
} from '../src/reference-plan.js';
import { sha } from '../src/accounting.js';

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
