import {
  composePreparedConsumerDraft,
  preparedConsumerGroups,
  authoredSourceInventory,
  artifactDigest,
  validateAuthoredDraftProposal,
} from '../src/index.js';
import { createHash } from 'node:crypto';
import { protectionObservations } from '../src/protection-observations.js';
import { describe, expect, it } from 'vitest';
import { prepareProductionIngestReview } from '../src/production-ingest-workflow.js';
import type { DocumentExtractionArtifact } from '../src/production-contracts.js';
import {
  PROTECTION_NAMEPLATE,
  qualifyOrderingMarking,
  protectionNameplateMeaning,
} from '../src/protection-nameplate.js';

const uri = 'https://www.summit.test/catalog/device';
const micro =
  '<main itemscope itemtype="https://schema.org/Product"><div><h1><span itemprop="name">48 A MIDI Fuse</span></h1><div><b>SKU</b><span itemprop="sku">XT-19</span></div></div><p>For use with the 19A charger and a 90A feed.</p></main>';
const heading = '3 Pole Outdoor Circuit Breaker Box | Choose Amp: 7A, 17A, 31A';
const variants = [
  ['XT-18', '7A'],
  ['XT-19', '17A'],
  ['XT-20', '31A'],
];
function group(rows = variants, title = heading) {
  const declaration = {
    '@context': 'https://schema.org/',
    '@type': 'ProductGroup',
    name: heading,
    url: uri,
    hasVariant: rows.map(([sku, current]) => ({
      '@type': 'Product',
      sku,
      name: heading + ' - ' + current,
    })),
  };
  return (
    '<main><div><h1>' +
    title +
    '</h1></div><p>Opening current 1700A. Recommended for a 19A supply.</p><script type="application/ld+json">' +
    JSON.stringify(declaration) +
    '</script></main>'
  );
}
async function prepare(body: string, model = 'XT-19', legacy = false, standalone = false) {
  const html =
    '<!doctype html><html><head>' +
    (standalone ? '<link rel="canonical" href="' + uri + '">' : '') +
    '<script type="application/ld+json">{"@type":"Organization","name":"Summit","url":"https://www.summit.test/"}</script></head><body>' +
    body +
    '</body></html>';
  const bytes = new TextEncoder().encode(html);
  const source = {
    requested_uri: uri,
    final_uri: uri,
    retrieved_at: '2026-05-01T12:00:00Z',
    media_type: 'text/html',
    response_status: 200,
    body: { bytes, text: html },
    content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  };
  const p = await prepareProductionIngestReview({
    policy: {
      retention_status: 'retained',
      snapshot_store: {
        async writeSnapshot(_, digest) {
          return { reference: 'snapshot://sha256/' + digest.slice(7), digest };
        },
        async readSnapshot() {
          return bytes.slice();
        },
      },
    },
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.protection',
      manufacturer: 'Summit',
      product_model: model,
      ...(standalone ? { manufacturer_part_number: model } : {}),
      official_product_uri: uri,
    },
    preparation_revision: legacy ? 'engineering-ingestion-contract.v22' : undefined,
    adapter: {
      async capture() {
        return { status: 'success', issues: [], source };
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Expected ordinary HTML preparation');
  const facts = p.qualified_facts.filter((f) => f.qualifier_version === PROTECTION_NAMEPLATE);
  const mapped = p.proposals.filter(
    (q) => q.target === 'protection.nominal_current' && q.disposition === 'mapped',
  );
  return { p, facts, mapped };
}
describe('SKU-owned protective device amp markings', () => {
  it('uses the product microdata and heading, never a connected charger or the digits of its own SKU', async () => {
    const { p, facts, mapped } = await prepare(micro);
    expect(facts).toHaveLength(1);
    const fact = facts[0]!;
    expect(fact.metadata).toMatchObject({
      source_wording: '48 A MIDI Fuse',
      source_label: 'MIDI Fuse',
      raw_identifier: 'XT-19',
      raw_value: '48 A',
    });
    expect(fact.evidence?.find((e) => e.role === 'subject')?.locator?.path).toMatch(
      /div\[1\]\/span\[1\]$/,
    );
    expect(protectionNameplateMeaning(fact)).toEqual({ kind: 'fuse', value: 48, unit: 'A' });
    expect(mapped.map((q) => q.proposed_value)).toEqual([48]);
    expect(p.bridge.projected_proposal_ids).toEqual([]);
    expect(
      p.bridge.non_projected.some(
        (entry) => entry.proposal_id === mapped[0]!.id && /nominal/i.test(entry.reason),
      ),
    ).toBe(true);
    expect(
      protectionNameplateMeaning({ ...fact, metadata: { ...fact.metadata, raw_value: '19A' } }),
    ).toBeUndefined();
    expect((await prepare(micro, 'XT-19', true)).facts).toHaveLength(0);
  });
  it('follows the exact variant SKU after reordering and retains the other choices for comparison', async () => {
    const reversed = [variants[1]!, variants[2]!, variants[0]!];
    const { p, facts, mapped } = await prepare(group(reversed));
    const fact = facts[0]!;
    expect(protectionNameplateMeaning(fact)).toEqual({
      kind: 'circuit_breaker',
      value: 17,
      unit: 'A',
    });
    expect(fact.metadata.source_wording).toBe(heading + ' - 17A');
    expect(fact.evidence?.find((e) => e.role === 'subject')?.locator?.path).toMatch(
      /hasVariant\[1\]\/sku$/,
    );
    expect(fact.evidence?.find((e) => e.role === 'value')?.locator?.path).toMatch(
      /hasVariant\[1\]\/name$/,
    );
    expect(fact.evidence?.some((e) => e.text === heading + ' - 31A')).toBe(true);
    expect(mapped.map((q) => q.proposed_value)).toEqual([17]);
    expect(p.bridge.projected_proposal_ids).toEqual([]);
    const sibling = await prepare(group(), 'XT-20');
    expect(sibling.mapped.map((q) => q.proposed_value)).toEqual([31]);
    const evidence = fact.evidence?.map((e) =>
      e.role === 'subject'
        ? {
            ...e,
            locator: { ...e.locator!, path: e.locator!.path!.replace('Variant[1]', 'Variant[2]') },
          }
        : e,
    );
    expect(protectionNameplateMeaning({ ...fact, evidence })).toBeUndefined();
  });
  it('withholds missing, conflicting, foreign, accessory and incomplete ownership', async () => {
    for (const body of [
      micro.replace('XT-19', 'XT-190'),
      micro.replace('48 A MIDI Fuse', '48 A MIDI Fuse holder'),
      micro.replace('48 A MIDI Fuse', 'Replacement for a 48 A MIDI Fuse'),
      micro.replace('48 A MIDI Fuse', '48 Ah MIDI Fuse'),
      micro.replace('48 A MIDI Fuse', '48 A PEAK Fuse'),
      micro.replace('48 A MIDI Fuse', '48 A INTERRUPTING Fuse'),
      micro
        .replace('<div><b>SKU</b>', '<section><b>SKU</b>')
        .replace('</span></div></div>', '</span></section></div>'),
      micro.replace('itemprop="sku"', 'hidden itemprop="sku"'),
      micro.replace('<b>SKU', '<h2>Accessories</h2><b>SKU'),
      micro.replace('itemprop="name"', 'itemprop="description"'),
      micro.replace('</main>', '<span itemprop="sku">XT-21</span></main>'),
      group(variants.slice(1)),
      group([...variants, ['XT-19', '19A']]),
      group(variants, '3 Pole Outdoor Circuit Breaker Box'),
      group().replace(' - 17A', ' - 19A'),
      group().replace(' - 17A', ' - 17A interrupting'),
      group().replace(' - 17A', ' - 17V'),
      group().replace(' - 17A', ' - 7A'),
      group().replace('"sku":"XT-19"', '"sku":"XT-19","model":"Other"'),
      group().replace('"sku":"XT-19"', '"sku":"XT-19","isVariantOf":"Other"'),
      group().replace('"sku":"XT-19"', '"sku":"XT-19","additionalProperty":{"amp":"22A"}'),
      group().replace(uri, uri + '/other'),
    ]) {
      const { facts, mapped } = await prepare(body);
      expect(facts).toHaveLength(0);
      expect(mapped).toHaveLength(0);
    }
    expect((await prepare(group(), 'XT-2')).mapped).toHaveLength(0);
  });
});

it('retains a marking as an observation without inventing a protection role or ports', async () => {
  const { p } = await prepare(micro);
  const [g] = preparedConsumerGroups(p);
  expect(g?.source_only).toBe(true);
  const proposal = composePreparedConsumerDraft(
    p,
    {
      expected_job_version: artifactDigest(p),
      group_id: g!.id,
      port_ids: [],
      rating_ids: g!.ratings.map((r) => r.id),
      rationale: 'Retain the marked value only.',
      withheld_reason: 'Interrupting capability is unknown.',
    },
    authoredSourceInventory([p]),
  );
  const d = validateAuthoredDraftProposal(proposal, p).draft;
  expect(d.product.role_proposal).toBeUndefined();
  expect(d.ports).toBeUndefined();
  expect(d.facts).toMatchObject([
    {
      quantity: 'nominal_current',
      basis: 'nominal',
      normalized: { value: 48, unit: 'A' },
      engineering_use: 'source_support_only',
    },
  ]);
});

it('checks the full primary breaker name, canonical location and order code', async () => {
  const title = 'Circuit Breaker CX 90VDC 8A 1P C';
  const source = (sku: string, name = title) =>
    '<main><h1>' +
    title +
    '</h1><script type="application/ld+json">' +
    JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name, sku, url: uri }) +
    '</script></main>';
  const primary = await prepare(source('XT-19'), 'XT-19', false, true);
  expect(primary.mapped.map((r) => r.proposed_value)).toEqual([8]);
  expect(preparedConsumerGroups(primary.p)[0]?.source_only).toBe(true);
  const conflict = await prepare(
    source('XT-19').replace('</main>', '<p>Rated 45VAC 2P only</p></main>'),
    'XT-19',
    false,
    true,
  );
  expect(preparedConsumerGroups(conflict.p)[0]?.ratings.map((x) => x.quantity)).not.toContain(
    'voltage_rating',
  );
  for (const body of [
    source('XT-190'),
    source('XT-19', title.replace('8A', '6A')),
    source('XT-19') + source('XT-20'),
  ]) {
    expect((await prepare(body, 'XT-19', false, true)).mapped).toHaveLength(0);
  }
});

it('binds a column-major declaration only on the exact order baseline with intact geometry', async () => {
  const { p } = await prepare(micro);
  const read = (shift = 0, conflict = false, domain = 'DC') => {
    const items = [
      ['Catalogue No', 12, 100],
      ['Description', 110, 100],
      ['Ratings', 330, 100],
      ['XC-8', 12, 78],
      ['XC-9', 12, 66],
      ['CB ' + domain + ' MCB', 110, 78],
      ['CB DC MCB', 110, 66],
      ['130Vdc 8A 1P C', 330, 78 + shift],
      ['130Vdc 9A 2P C', 330, 66],
      ...(conflict ? [['except on DC', 470, 78]] : []),
    ].map(([text, x, y], i) => ({
      text,
      x,
      y,
      height: 8,
      upright: true,
      location: { kind: 'pdf', page: 1, path: '/pdf/page/1/text/' + (i + 1) },
    }));
    return {
      ...p.document_extractions[0],
      status: 'extracted',
      blocks: [
        ...items.map((i) => ({ kind: 'text_block', content: i.text, locator: i.location })),
        {
          kind: 'structured',
          locator: { kind: 'pdf', page: 1 },
          content: JSON.stringify({ version: 'pdf-vector-grid.v1', items }),
        },
      ],
    } as DocumentExtractionArtifact;
  };
  const d = read();
  const f = qualifyOrderingMarking(d, 'XC-8')[0]!;
  expect(protectionNameplateMeaning(f)).toMatchObject({ kind: 'circuit_breaker', value: 8 });
  expect(protectionObservations(d, f).map((t) => t.meaning.value)).toEqual([
    'breaker',
    130,
    1,
    'C',
  ]);
  expect(qualifyOrderingMarking(d, 'XC')).toEqual([]);
  expect(protectionNameplateMeaning(qualifyOrderingMarking(d, 'XC-9')[0]!)?.value).toBe(9);
  for (const changed of [read(1), read(0, true), read(0, false, 'AC')])
    expect(qualifyOrderingMarking(changed, 'XC-8')).toEqual([]);
});
it('retains only complete local table evidence before a truncation and rechecks the locator, model and marking', async () => {
  const { p } = await prepare(micro);
  const extract = p.document_extractions[0]!;
  const row = (text: string, n: number, page = 1) => ({
    kind: 'text_block',
    content: text,
    locator: { kind: 'pdf', page, path: '/pdf/page/' + page + '/block/' + (n + 1) },
  });
  function read(cells: string[], model = 'FZ09.A', next = true) {
    const doc = {
      ...extract,
      status: 'partially_extracted',
      blocks: [...cells.map((s, n) => row(s, n)), ...(next ? [row('another section', 0, 2)] : [])],
    } as DocumentExtractionArtifact;
    return qualifyOrderingMarking(doc, model);
  }
  const fuse = [
    'Class G Fuses',
    'Ordering Information',
    'Ampere',
    'Rating',
    'Catalog',
    'Number',
    'Product',
    'Marking',
    'Pack',
    'Quantity',
    'Ordering',
    'Number',
    'UPC',
    '9',
    'FZ09',
    'FZ 9A',
    '12',
    'FZ09.A',
  ];
  const [fact] = read(fuse);
  expect(protectionNameplateMeaning(fact!)).toEqual({ kind: 'fuse', value: 9, unit: 'A' });
  expect(
    protectionNameplateMeaning({ ...fact!, metadata: { ...fact!.metadata, raw_value: '8' } }),
  ).toBeUndefined();
  expect(read(fuse, 'FZ09.A', false)).toEqual([]);
  expect(read([...fuse, 'FZ09.A'])).toEqual([]);
  expect(read(fuse.map((v) => (v === '9' ? '6' : v)))).toEqual([]);
  expect(read(fuse, 'FZ09')).toEqual([]);
  const holder = [
    'Fuse Blocks and Holders',
    'Ordering Information',
    '(Class G and Midget)',
    'Amp Rating',
    'Poles',
    'Class G Ordering Number',
    'Midget Ordering Number',
    'Non-DIN',
    'DINR',
    'Non-DIN',
    'DINR',
    '22',
    '1',
    'X1',
    'X1DINR',
    'Y1',
    'Y1DINR',
  ];
  expect(protectionNameplateMeaning(read(holder, 'X1')[0]!)).toEqual({
    kind: 'fuse_holder',
    value: 22,
    unit: 'A',
  });
  expect(read(holder, 'Y1')).toEqual([]);
  expect(read(holder.slice(0, -1), 'X1')).toEqual([]);
});
