// @vitest-environment node
import { it, expect } from 'vitest';
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';
import {
  prepareProductionIngestReview,
  preparePublication,
  artifactDigest,
  productReviewPlan,
  expectedPublications,
  documentReplay,
  type DiscoveryPacket,
  type DiscoveryFinding,
} from '../src/index.js';

const model = 'NOVA-704',
  publication = {
    issuer: 'Solaria Workshop, Inc.',
    host: 'solariaworkshop.test',
    models: [model, 'NOVA-705'] as [string, string],
  };
const reading = model + ' nominal battery 48 V | rated power DC charge output: 945W';
const note = model + ' nominal battery 48 V requires derating above the stated altitude.';
async function prepared(extra = reading, additionalPages: string[] = []) {
  const source = controllerLayoutPdf('reversed', { publication, extra, additionalPages });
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
  return { p, source };
}

import { electricalOperand } from '../src/document-reconciliation.js';
const finding: DiscoveryFinding = {
  subject: model,
  unit: 'W',
  concept: 'charge_power_limit',
  literal: '945W',
  conditions: ['nominal battery 48 V'],
  kind: 'assertion',
  citations: [{ location: 'page:1', quote: reading }],
};
function result(id: string, findings: DiscoveryFinding[] = []): DiscoveryPacket {
  return { id, findings, coverage: 'complete', omissions: [], previous: null, revision: 0 };
}
it('branches before qualification, attaches exact native bytes and keeps geometry local', async () => {
  const { p, source } = await prepared(reading, ['Notes', note]);
  const c = p.captures[0]!,
    doc = p.document_extractions[0]!;
  const native = preparePublication(p.intake, c, source.body.bytes);
  expect(native.packets).toHaveLength(1);
  expect(preparePublication(p.intake, c, source.body.bytes, doc).packets[0]!.id).toBe(
    native.packets[0]!.id,
  );
  const reader = native.packets[0]!.input;
  expect('attachment' in reader && reader.attachment).toEqual(Uint8Array.from(source.body.bytes));
  expect(Object.keys(reader)).toEqual([
    'identity',
    'instructions',
    'contract',
    'media',
    'attachment',
  ]);
  expect(() => preparePublication(p.intake, c, source.body.bytes.slice(1))).toThrow();
  const text = preparePublication(p.intake, c, source.body.bytes, doc, 'text');
  const serialized = JSON.stringify(text.packets);
  expect(serialized).toContain(reading);
  expect(serialized).toContain(note);
  expect(serialized).not.toMatch(
    /source-layout|vector-grid|qualified_facts|engineering_profile|prior_nominations/,
  );
  expect(() => preparePublication(p.intake, c, source.body.bytes, doc, 'text', [3, 2])).toThrow();
});
it('holds a late class restriction without removing the two independent nominal classes', async () => {
  const { p } = await prepared(reading, ['Operating notes', 'Exceptions', note]);
  const views = [{ capture: artifactDigest(p.captures[0]!), form: 'text' as const, cuts: [3] }];
  const sections = expectedPublications(p, views)[0]!.sections;
  const a = result(sections[0]!.id, [finding, finding]),
    b = result(sections[1]!.id, [
      {
        ...finding,
        kind: 'restriction',
        literal: note,
        citations: [{ location: 'page:4', quote: note }],
      },
    ]);
  const plan = (parts: DiscoveryPacket[]) =>
    productReviewPlan(p, { replay: documentReplay(p, parts, views) });
  const x = plan([b, a, a]),
    y = plan([a, b]);
  expect(x.groups).toEqual(y.groups);
  expect(x.interpretation!.coverage!.map((x) => x.status)).toEqual(['complete', 'complete']);
  expect(
    x.interpretation!.diagnostics!.some(
      (d) =>
        d.reason === 'applicability_contested' || d.reason === 'unresolved_publication_restriction',
    ),
  ).toBe(true);
  expect(x.interpretation!.incremental).toEqual([]);
  expect(
    x.groups
      .flatMap((g) => g.ratings)
      .filter((r) => r.quantity === 'charge_power_limit')
      .map((r) => r.value)
      .sort(),
  ).toEqual([320, 640]);
  for (const coverage of ['failed', 'incomplete'] as const) {
    const partial = plan([a, { ...result(b.id), coverage, omissions: ['unreadable'] }]);
    expect(partial.interpretation?.incremental).toEqual([]);
    expect(partial.interpretation?.coverage?.[1]?.status).toBe(coverage);
  }
  expect(plan([a]).interpretation?.coverage?.[1]?.status).toBe('missing');
  expect(plan([a, { ...b, previous: 'wrong' }]).interpretation?.rejected.length).toBe(1);
});
it('detects competing operands in a companion, rejects cropped ownership and preserves open concepts', async () => {
  const { p } = await prepared();
  const other = await prepared(reading.replace('945', '915'));
  const pair = {
    ...p,
    captures: [...p.captures, ...other.p.captures],
    document_extractions: [...p.document_extractions, ...other.p.document_extractions],
  };
  const list = expectedPublications(pair);
  const answers = list.map((v) =>
    result(v.sections[0]!.id, v.binding.source === artifactDigest(p.captures[0]!) ? [finding] : []),
  );
  const run = productReviewPlan(pair, { replay: documentReplay(pair, answers) });
  expect(run.interpretation?.diagnostics?.[0]?.reason).toBe('contradictory_values');
  expect(run.interpretation?.incremental).toEqual([]);
  const one = expectedPublications(p)[0]!.sections[0]!;
  const sample = (f: DiscoveryFinding) =>
    productReviewPlan(p, { replay: documentReplay(p, [result(one.id, [f])]) }).interpretation!;
  expect(sample(finding).incremental).toHaveLength(1);
  expect(
    sample({ ...finding, citations: [{ location: 'page:2', quote: reading }] }).incremental,
  ).toHaveLength(0);
  expect(
    sample({ ...finding, kind: 'unsupported', concept: 'unclassified envelope' }).leads,
  ).toHaveLength(1);
});
it('requires exact subject, unit, domain, duty and basis on independent layouts', () => {
  const parse = (line: string) => electricalOperand(line, 'RX-32')?.meaning;
  expect(parse('RX-32 operating PV input voltage DC = 14 to 60 V')).toMatchObject({
    quantity: 'input_voltage_range',
    basis: 'operating',
    value: { min: 14, max: 60 },
  });
  expect(parse('RX-32 charge DC output rated current: 37 A')).toMatchObject({
    quantity: 'rated_charge_current',
    basis: 'rated',
  });
  expect(parse('RX-32 output continuous DC charge current = 32A')).toMatchObject({
    quantity: 'charge_current',
    basis: 'continuous',
  });
  expect(parse('RX-32 load discharge current rated DC output = 2 A')).toMatchObject({
    quantity: 'rated_discharge_current',
  });
  for (const t of [
    'RX-320 continuous DC charge output current = 32 A',
    'RX-32 output peak DC charge current = 32A',
    'RX-32 output DC charge current = 32A',
    'RX-32 output continuous DC charge current = 32Ah',
    'RX-32 output continuous DC charge current = 32A at 10C',
    'RX-32 rated DC charge output power: 950W',
  ])
    expect(parse(t)).toBeUndefined();
});

it('keeps a second printed voltage and a different duty through ordinary review without enabling a peak', async () => {
  for (const [label, literal, unit, concept, basis] of [
    ['PV operating input voltage DC', '14 to 62 V', 'V', 'input_voltage_range', 'operating'],
    ['charge continuous output DC current', '19 A', 'A', 'charge_current', 'continuous'],
  ] as const) {
    const quote = model + ' ' + label + ': ' + literal;
    const { p } = await prepared(quote);
    const section = expectedPublications(p)[0]!.sections[0]!;
    const packet = result(section.id, [
      {
        subject: model,
        unit,
        concept,
        kind: 'assertion' as const,
        conditions: [],
        literal,
        citations: [{ location: 'page:1', quote }],
      },
    ]);
    const plan = productReviewPlan(p, { replay: documentReplay(p, [packet]) });
    const offered = plan.groups.flatMap((g) => g.ratings).filter((r) => r.quantity === concept);
    expect(offered.map((r) => [r.unit, r.basis])).toEqual([[unit, basis]]);
    expect(plan.interpretation?.incremental).toContain(offered[0]!.id);
    const absent = productReviewPlan(p);
    expect(absent.groups.flatMap((g) => g.ratings).some((x) => x.id === offered[0]!.id)).toBe(
      false,
    );
  }
});
