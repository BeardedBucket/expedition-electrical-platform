// @vitest-environment node
import { recordProof, type Observation } from '../../../scripts/architecture-proof.js';
import { it, expect } from 'vitest';
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';
import {
  prepareProductionIngestReview,
  prepareInterpretationContract,
  previewPreparedDesign,
  bindInterpretationReply,
  planDiscoveryWindows,
  type LocalInterpretation,
} from '../src/index.js';

const model = 'NOVA-704',
  publication = {
    issuer: 'Solaria Workshop, Inc.',
    host: 'solariaworkshop.test',
    models: [model, 'NOVA-705'] as [string, string],
  };
const reading = model + ' Ambient air temperature window during operation: -18 degC to +49 degC';
const restriction = 'Operating range restricted above 30 degC.';
const unsupported = model + ' echo recovery index: 77 spu';
async function prepared(extra = reading, footer?: string[]) {
  const source = controllerLayoutPdf('reversed', { publication, extra, footer });
  const p = await prepareProductionIngestReview({
    preparation_revision: 'engineering-ingestion-contract.v24',
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.replay',
      manufacturer: publication.issuer,
      product_model: model,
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
type Prepared = Awaited<ReturnType<typeof prepared>>;
function packet(p: Prepared, patch = {}, second?: object) {
  const doc = p.document_extractions[0]!;
  const locators = doc.blocks
    .filter((b) => b.kind === 'text_block' && b.content?.includes(': '))
    .slice(0, 1)
    .map((b) => b.locator.path!);
  const capture = doc.source_capture.digest;
  const env = prepareInterpretationContract(p, capture, locators);
  const row = {
    label: 'ambient thermal band',
    property: 'unclassified',
    unit: 'degC',
    value: { max: 49, min: -18 },
    scope: 'asserted',
    conditions: [],
    evidence: env.input.evidence.map((e) => e.id),
    ...patch,
  };
  const response = bindInterpretationReply(env, {
    suggestions: second ? [row, { ...row, ...second }] : [row],
  });
  return { kind: 'local-replay.v2', capture, locators, response } satisfies LocalInterpretation;
}
function read(p: Prepared, replay?: LocalInterpretation) {
  const plan = previewPreparedDesign(p, [], replay ? { replay } : undefined);
  const draft = plan.alternatives[0];
  const rows = plan.groups.flatMap((g) => g.ratings);
  const ambient = rows.filter((r) => r.quantity === 'ambient_temperature_range');
  if (ambient.length) expect(JSON.stringify(draft)).toContain('ambient_temperature_range');
  expect(rows.find((r) => r.quantity === 'rated_charge_current')?.value).toBe(25);
  return { count: ambient.length, rating: ambient[0], report: plan.interpretation };
}
it('binds an unclassified description through an independent document reader [contract]', async ({
  task,
}) => {
  const p = await prepared(),
    rows: Observation[] = [];
  const add = (id: string, result: unknown, evidence = [reading]) =>
    rows.push({ scenario: model, id, result, evidence });
  const input = packet(p),
    active = read(p, input);
  const row = active.rating;
  expect(row, JSON.stringify(active.report)).toBeDefined();
  const trace = active.report!.diagnostics![0]!;
  add(
    'offered',
    [row!.value, row!.unit, row!.basis, row!.mode],
    [...trace.provider, ...trace.local].map((e) => e.text),
  );
  add('automatic', read(p).count);
  add('withdrawn', read(p).count);
  add('restored', read(p, JSON.parse(JSON.stringify(input))).count);
  for (const [id, text, footer] of [
    ['sibling', reading.replace(model, 'NOVA-705'), undefined],
    ['missing_owner', reading.slice(model.length + 1), undefined],
    ['restriction', reading, [restriction]],
  ] as const) {
    const other = await prepared(text, footer ? [...footer] : undefined);
    const check = read(other, packet(other));
    add(id, check.count, [text, ...(footer ?? [])]);
    if (footer) expect(check.report?.leads[0]?.evidence.map((e) => e.text)).toContain(restriction);
  }
  const firstEdition = await prepared(reading, ['DOC-11 REV A']);
  const changed = await prepared(reading, ['DOC-11 REV B']);
  const bound = packet(firstEdition);
  const edition = (prep: Prepared) =>
    prepareInterpretationContract(prep, packet(prep).capture, packet(prep).locators).input.edition;
  expect(edition(firstEdition)).toBeTruthy();
  expect(edition(firstEdition)).not.toBe(edition(changed));
  expect(read(firstEdition, bound).count).toBe(1);
  add('wrong_edition', read(changed, bound).count, [bound.capture, packet(changed).capture]);
  expect(packet(changed).capture).not.toBe(input.capture);
  const unknown = await prepared(unsupported);
  const held = read(
    unknown,
    packet(unknown, { label: 'echo recovery index', value: 77, unit: 'spu', scope: 'unsupported' }),
  );
  expect(held.count).toBe(0);
  const question = held.report!.leads[0]!;
  add(
    'unsupported',
    [question.reason, question.projected],
    question.evidence.map((e) => e.text),
  );
  add('wrong_reference', read(p, packet(p, { evidence: ['outside'] })).count);
  add('duplicate', read(p, packet(p, {}, {})).count);
  add('conflicting', read(p, packet(p, {}, { scope: 'conflict' })).count);
  add('scope', read(p, packet(p, { scope: 'uncertain' })).count);
  for (const [id, value] of [
    ['mode', 'storage'],
    ['location', 'cell'],
  ] as const) {
    add(
      id,
      read(
        p,
        packet(p, {
          conditions: [{ key: id === 'location' ? 'measurement_point' : id, unit: 'text', value }],
        }),
      ).count,
    );
  }
  for (const patch of [
    { unit: 'V' },
    { value: { min: -18, max: 50 } },
    { label: 'ambient storage temperature' },
    { property: 'thermal.storage_range_c' },
    { conditions: [{ key: 'duty', unit: 'text', value: 'continuous' }] },
  ]) {
    expect(read(p, packet(p, patch)).count).toBe(0);
  }
  recordProof(task, 'contract', rows);
}, 90000);
it('accounts for every block and boundary before semantic filtering', async () => {
  const doc = (await prepared()).document_extractions[0]!;
  const input = {
    ...doc,
    blocks: [
      ...doc.blocks,
      ...doc.blocks,
      { ...doc.blocks[0]!, content: 'x'.repeat(6143) + '🚐' },
      { ...doc.blocks[0]!, content: undefined },
    ],
  };
  const { windows, fragments } = planDiscoveryWindows(input);
  expect(windows.length).toBeGreaterThan(1);
  expect(windows.flatMap((w) => fragments.slice(w.first, w.first + w.count))).toEqual(fragments);
  expect(new Set(fragments.map((f) => f.id)).size).toBe(fragments.length);
  input.blocks.forEach((b, index) => {
    const slices = fragments
      .filter((f) => f.index === index)
      .map((f) => b.content?.slice(f.start, f.end) ?? '');
    expect(slices.join('')).toBe(b.content ?? '');
    expect(slices.every((t) => Buffer.from(t).toString() === t)).toBe(true);
  });
  expect(windows[1]!.before.at(-1)).toBe(fragments[windows[1]!.first - 1]!.id);
});
