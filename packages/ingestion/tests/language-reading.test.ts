// @vitest-environment node
import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { compareEngineeringProperty } from '@expedition/engineering-core';
import { recordProof } from '../../../scripts/architecture-proof.js';
import { model, prepared } from './fixtures/document-discovery.js';
import {
  documentReplay,
  prepareProductionIngestReview,
  composePreparedConsumerDraft,
  authoredSourceInventory,
  validateAuthoredDraftProposal,
  canonicalEngineeringTerm,
  expectedPublications,
  productReviewPlan,
  type DiscoveryFinding,
  type ProductionIngestWorkflowResult,
} from '../src/index.js';

// The independent reader here is a supplied fictional response. Its explanation
// is not a template for, or an input to, deterministic extraction.
const quote = model + ' Corriente de carga de salida CC en servicio continuo: hasta 19 A';
const current = {
  subject: model,
  unit: 'A',
  concept: 'charge_current',
  literal: '19 A',
  conditions: [],
  kind: 'assertion' as const,
  citations: [{ location: 'page:1', quote }],
  interpretation: {
    language: 'es',
    product_role: '',
    explanation: 'Continuous DC charging output current for this controller.',
    basis: 'continuous',
    mode: 'all',
    direction: 'output',
    domain: 'dc',
    comparison: '<=',
    roles: ['primary'],
    clarification: '',
  },
};
function replay(p: ProductionIngestWorkflowResult, ...findings: DiscoveryFinding[]) {
  const section = expectedPublications(p)[0]!.sections[0]!;
  return documentReplay(p, [
    { id: section.id, findings, coverage: 'complete', omissions: [], previous: null, revision: 0 },
  ]);
}
function plan(p: ProductionIngestWorkflowResult, ...findings: DiscoveryFinding[]) {
  return productReviewPlan(p, { replay: replay(p, ...findings) });
}
it('offers exact non-English DC evidence for review without requiring an English parser match', async () => {
  const { p } = await prepared(quote);
  const x = plan(p, current);
  expect(
    x.groups.flatMap((g) => g.ratings).filter((r) => r.quantity === 'charge_current'),
  ).toMatchObject([{ value: 19, unit: 'A', basis: 'continuous', direction: 'output' }]);
});

it('keeps technical labels independent of quotes, units and circuit meaning', () => {
  for (const [source, canonical] of [
    ['Aluminium', 'aluminum'],
    ['centre', 'center'],
    ['behaviour', 'behavior'],
    ['protective earthing', 'protective grounding'],
  ] as const)
    expect(canonicalEngineeringTerm(source)).toBe(canonical);
  const circuits = [
    'chassis bonding',
    'neutral',
    'negative return',
    'protective earthing',
    'earthing',
  ];
  expect(new Set(circuits.map(canonicalEngineeringTerm)).size).toBe(5);
  expect(canonicalEngineeringTerm('Centre-700A')).toBe('Centre-700A');
});

it('holds a change in model, threshold, operating scope, domain, duty or interpretation individually', async () => {
  const { p } = await prepared(quote);
  const read = (finding: DiscoveryFinding) => plan(p, finding).interpretation;
  for (const change of [
    { subject: 'NOVA-705' },
    { literal: '9 A' },
    { unit: 'mA' },
    { conditions: ['≤ 25 °C'] },
    ...[
      { domain: 'ac' },
      { basis: 'peak' },
      { mode: 'standby' },
      { direction: 'input' },
      { comparison: '<' },
      { clarification: 'What duty?' },
    ].map((change) => ({ interpretation: { ...current.interpretation, ...change } })),
  ])
    expect(read({ ...current, ...change })?.incremental).toEqual([]);
  const seen = read(current)?.incremental;
  expect(seen).toHaveLength(1);
  expect(plan(p).interpretation?.incremental).toEqual([]);
  expect(read(current)?.incremental).toEqual(seen);
});

// Full HTML document with a separate exact-model heading and two columns.
// No English publication, role label, ports or deterministic ratings.
const subject = 'CL-18';
const heading = 'Temperatura ambiente de funcionamiento (°C)';
const title = subject + ' Monitor de corriente';
const cell = '−10 a 45';
const ambient = {
  subject,
  literal: cell,
  concept: 'ambient_temperature_range',
  unit: '',
  kind: 'assertion' as const,
  conditions: [],
  interpretation: {
    language: 'es',
    product_role: 'monitor',
    explanation: 'Operating ambient temperature of the current monitor.',
    basis: 'operating',
    mode: 'all',
    direction: 'none',
    domain: 'none',
    comparison: 'closed',
    roles: ['primary', 'heading', 'column', 'function'],
    clarification: '',
  },
  citations: [cell, heading, subject, title].map((text) => ({ location: 'html', quote: text })),
};

async function sheet(label = heading, note = '') {
  const manufacturer = 'Fábrica Ilustrativa';
  const uri = 'https://ilustrativa.test/manual';
  const text =
    '<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body><main>' +
    '<h1>' +
    title +
    '</h1><table><tr><th>Modelo</th><th>CL-19</th><th>' +
    subject +
    '</th></tr>' +
    '<tr><th>' +
    label +
    '</th><td>0 a 38</td><td>' +
    cell +
    '</td></tr></table>' +
    (note ? '<p>' + note + '</p>' : '') +
    '</main>' +
    '<script type="application/ld+json">' +
    JSON.stringify({
      '@type': 'Organization',
      name: manufacturer,
      url: 'https://ilustrativa.test/',
    }) +
    '</script>' +
    '<script type="application/ld+json">' +
    JSON.stringify({
      '@type': 'Product',
      name: subject,
      model: subject,
      sku: subject,
      mpn: subject,
    }) +
    '</script></body></html>';
  const bytes = new TextEncoder().encode(text);
  const source = {
    requested_uri: uri,
    final_uri: uri,
    media_type: 'text/html',
    retrieved_at: '2026-12-01T00:00:00.000Z',
    response_status: 200,
    body: { text, bytes },
    content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  };
  const p = await prepareProductionIngestReview({
    preparation_revision: 'engineering-ingestion-contract.v24',
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.lengua',
      manufacturer,
      product_model: subject,
      manufacturer_part_number: subject,
      official_product_uri: uri,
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
          return bytes.slice();
        },
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Incomplete fictional acquisition');
  return p;
}

it('binds omitted symbols and original table ownership, preserving an external negative statement', async () => {
  const note = 'No válido para funcionamiento bajo carga.';
  const p = await sheet(heading, note);
  const another = {
    ...ambient,
    literal: '0 a 38',
    citations: [{ location: 'html', quote: '0 a 38' }, ...ambient.citations.slice(1)],
  };
  expect(plan(p, another).interpretation?.incremental).toEqual([]);
  const restricted = plan(p, ambient, {
    ...ambient,
    kind: 'restriction',
    literal: note,
    citations: [{ location: 'html', quote: note }],
    interpretation: {
      ...ambient.interpretation,
      roles: ['exception'],
      explanation: 'Not valid under load.',
    },
  });
  expect(restricted.interpretation?.incremental).toEqual([]);
  expect(restricted.interpretation?.leads.flatMap((l) => l.evidence.map((e) => e.text))).toContain(
    note,
  );
  const changed = (a: Partial<typeof ambient.interpretation>) => ({
    ...ambient,
    interpretation: { ...ambient.interpretation, ...a },
  });
  for (const sample of [
    changed({ basis: 'storage' }),
    changed({ comparison: 'open' }),
    { ...ambient, literal: '10 a 45' },
  ])
    expect(plan(p, sample).interpretation?.incremental).toEqual([]);
  for (const label of ['Temperatura ambiente', 'Temperatura (°F/°C)', 'Tasa (C-rate)']) {
    const changed = await sheet(label);
    const replaced = {
      ...ambient,
      citations: ambient.citations.map((c) => (c.quote === heading ? { ...c, quote: label } : c)),
    };
    expect(plan(changed, replaced).interpretation?.incremental).toEqual([]);
  }
});

it('uses the same consumer with a mixed-language table heading and the original non-Latin script', async () => {
  const label = '動作周囲温度 (°C)';
  const p = await sheet(label);
  const translated = {
    ...ambient,
    citations: ambient.citations.map((c) => (c.quote === heading ? { ...c, quote: label } : c)),
    interpretation: { ...ambient.interpretation, language: 'mul' },
  };
  const { draft, rating } = inspect(p, translated);
  expect(rating.evidence.map((e) => e.text)).toContain(label);
  expect(
    compareEngineeringProperty(draft, {
      property_id: 'thermal.ambient_operating_range_c',
      mode: 'all',
      basis: 'operating',
      direction: 'none',
      electrical_domain: 'none',
      unit: 'degC',
      value: 46,
      predicate: 'within_range',
      conditions: [{ key: 'measurement_point', unit: 'text', value: 'ambient' }],
    }).comparison,
  ).toBe('BLOCKED');
});

function inspect(p: ProductionIngestWorkflowResult, finding: DiscoveryFinding) {
  const result = plan(p, finding);
  const group = result.groups.find((g) => g.ratings.some((r) => r.quantity === finding.concept));
  expect(
    group,
    JSON.stringify({
      diagnoses: result.interpretation?.diagnostics,
      publication: p.status === 'review_ready' ? p.bridge.publications : [],
      blocks: p.document_extractions[0]?.blocks.filter((b) => b.kind === 'table').slice(0, 1),
    }),
  ).toBeDefined();
  const rating = group!.ratings.find((r) => r.quantity === finding.concept)!;
  expect(rating.question).toContain(finding.interpretation?.explanation);
  const proposal = composePreparedConsumerDraft(
    p,
    {
      expected_job_version: 'read-only',
      group_id: group!.id,
      rating_ids: [rating.id],
      port_ids: [],
      rationale: 'Fictional diagnostic comparison only.',
      withheld_reason: 'No other statements in comparison.',
    },
    authoredSourceInventory([p]),
    replay(p, finding),
  );
  const { draft } = validateAuthoredDraftProposal(proposal, p);
  expect(draft.authority).toBe('codex_prepared_unreviewed');
  return { draft, rating };
}

it('retains different originals through review and equivalent engineering comparisons [language]', async ({
  task,
}) => {
  const sources = [
    current,
    {
      ...current,
      literal: '19.0 A',
      citations: [
        {
          location: 'page:1',
          quote: model + ' DC maximum continuous charging output current: 19.0 A',
        },
      ],
      interpretation: { ...current.interpretation, language: 'en-GB' },
    },
    {
      ...current,
      literal: '19000 mA',
      unit: 'mA',
      citations: [
        {
          location: 'page:1',
          quote: model + ' Courant maximal de charge en sortie CC en service continu: 19000 mA',
        },
      ],
      interpretation: { ...current.interpretation, language: 'fr' },
    },
  ];
  const readings = [];
  for (const input of sources) {
    const { p } = await prepared(input.citations[0]!.quote);
    const { draft, rating } = inspect(p, input);
    const compare = (value: number) =>
      compareEngineeringProperty(draft, {
        property_id: 'electrical.qualified_charge_current_a',
        mode: 'all',
        basis: 'continuous',
        direction: 'output',
        electrical_domain: 'dc',
        unit: 'A',
        value,
        predicate: 'at_most',
        conditions: [],
      });
    expect(compare(19)).toMatchObject({ comparison: 'SATISFIED', status: 'UNRESOLVED' });
    expect(compare(19.01).comparison).toBe('BLOCKED');
    readings.push({ id: rating.id, value: rating.value });
  }
  expect(new Set(readings.map((x) => x.id)).size).toBe(3);
  const p = await sheet();
  const { draft, rating } = inspect(p, ambient);
  expect(rating.evidence.map((e) => e.text)).toEqual([cell, heading, subject, title]);
  const compare = (value: number, point = 'ambient') =>
    compareEngineeringProperty(draft, {
      property_id: 'thermal.ambient_operating_range_c',
      mode: 'all',
      basis: 'operating',
      direction: 'none',
      electrical_domain: 'none',
      unit: 'degC',
      value,
      predicate: 'within_range',
      conditions: point ? [{ key: 'measurement_point', unit: 'text', value: point }] : [],
    }).comparison;
  expect(compare(-10)).toBe('SATISFIED');
  expect(compare(-11)).toBe('BLOCKED');
  expect(compare(20, 'case')).toBe('UNRESOLVED');
  expect(compare(20, '')).toBe('UNRESOLVED');
  const held = (kind: 'unsupported' | 'uncertain') => {
    const report = plan(p, {
      ...ambient,
      kind,
      interpretation: {
        ...ambient.interpretation,
        clarification: 'Is the printed interval a storage rating?',
      },
    });
    expect(report.interpretation?.leads[0]?.question).toContain('storage rating');
    expect(report.interpretation?.leads[0]?.evidence.map((s) => s.text)).toContain(heading);
    return report.groups.flatMap((g) => g.ratings).some((r) => r.quantity === ambient.concept);
  };
  const results = {
    current_amps: readings.map((r) => r.value),
    ambient: rating.value,
    inside: compare(45),
    outside: compare(46),
    unsupported: held('unsupported'),
    unresolved: held('uncertain'),
  };
  recordProof(
    task,
    'language',
    Object.entries(results).map(([id, result]) => ({
      scenario: 'equivalence',
      id,
      result,
      evidence:
        id === 'current_amps'
          ? sources.map((s) => s.citations[0]!.quote)
          : [cell, heading, subject, title],
    })),
  );
});
