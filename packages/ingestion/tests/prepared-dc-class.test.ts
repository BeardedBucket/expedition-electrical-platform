import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  authoredSourceInventory,
  LocalSnapshotStore,
  prepareProductionIngestReview,
  composePreparedConsumerDraft,
  preparedConsumerGroups,
  preparedEngineeringRatings,
  publicationBindingReview,
  validateAuthoredDraftProposal,
} from '../src/index.js';
import { prepareHtmlProduct } from './fixtures/ordinary-product.js';

const chargerHeading = '<h3>Why Choose the Fable B2B Charger?</h3>';
const columns =
  '<tr><td>DC V (In)</td><td>DC V (Out)</td><td>Amps In</td><td>Part Number</td></tr>';
const part = '<tr><td>24</td><td>12</td><td>17</td><td>CC-412</td></tr>';
const neighbor = '<tr><td>48</td><td>12</td><td>40</td><td>CC-413</td></tr>';
function prepare(additional: string, root?: string) {
  return prepareHtmlProduct(
    'CC-412',
    'CC-412',
    [
      ['Family', 'Fable'],
      ['SKU', 'CC-412'],
      ['Nominal Input voltage (Side A)', '24 V'],
      ['Nominal output voltage (Side B)', '12 V'],
    ],
    'Fictional Panels',
    'table',
    undefined,
    root,
    { list: [], additional },
  );
}

it('binds each logical side to its matching DC column with two source locators but no inferred connection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'prepared-dc-class-'));
  try {
    const p = await prepare(
      chargerHeading + '<table>' + columns + neighbor + part + '</table>',
      root,
    );
    const [group] = preparedConsumerGroups(p);
    expect(group).toMatchObject({ role: 'charger', ports: [] });
    expect(group!.ratings).toHaveLength(3);
    const bindings = publicationBindingReview(p);
    expect(bindings.filter((b) => b.rule === 'independent-nominal-dc-side.v1')).toHaveLength(2);
    const proposal = composePreparedConsumerDraft(
      p,
      {
        expected_job_version: 'fixture',
        group_id: group!.id,
        rating_ids: group!.ratings.map((r) => r.id),
        port_ids: [],
        rationale: 'Review logical DC classes on both sides of the test charger.',
        withheld_reason: 'No terminal evidence or operating ranges.',
      },
      authoredSourceInventory([p]),
    );
    const { draft, proofs } = validateAuthoredDraftProposal(proposal, p);
    expect(draft.ports).toBeUndefined();
    for (const [side, value, label] of [
      ['input', 24, 'DC V (In)'],
      ['output', 12, 'DC V (Out)'],
    ] as const) {
      const rating = group!.ratings.find((r) => r.direction === side && r.unit === 'V')!;
      expect(rating).toMatchObject({ domain: 'dc', value, unit: 'V', basis: 'nominal' });
      expect(rating.question).toMatch(/nominal class/);
      expect(rating.evidence.map((e) => e.text)).toEqual(
        expect.arrayContaining([label, String(value), value + ' V', 'CC-412']),
      );
      const sideFacts = draft.facts.filter(
        (f) => f.direction === side && f.normalized.unit === 'V',
      );
      expect(sideFacts.map((f) => f.quantity)).toEqual([
        side + '_voltage_nominal',
        'dc_' + side + '_class_witness',
      ]);
      expect(new Set(sideFacts.map((f) => f.locator)).size).toBe(2);
      for (const f of sideFacts)
        expect(proofs.some((proof) => proof.locator === f.locator)).toBe(true);
    }
    const draw = draft.facts.filter((f) => f.normalized.unit === 'A');
    expect(draw).toHaveLength(1);
    expect(draw[0]).toMatchObject({
      engineering_use: 'source_support_only',
      direction: 'input',
      electrical_domain: 'unknown',
      normalized: { value: 17 },
      disposition: 'retained_source_fact',
    });
    expect(draw[0]?.unresolved_conditions.join(' ')).toMatch(/duty/);
    expect(
      draft.facts.some((f) => f.disposition === 'typed_consumer' && f.normalized.unit === 'A'),
    ).toBe(false);
  } finally {
    await rm(root, { recursive: true });
  }
});

it('withholds a mismatched or absent DC witness and rejects a sibling charging role', async () => {
  for (const table of [
    columns + neighbor,
    columns + part.replace('24', '48'),
    columns.replace('DC V (In)', 'AC V (In)') + part,
  ]) {
    const p = await prepare(chargerHeading + '<table>' + table + '</table>');
    expect(
      preparedEngineeringRatings(p).find((r) => r.meaning.direction === 'input')?.meaning,
    ).toMatchObject({
      use: 'reference',
      domain: 'unknown',
    });
    expect(
      publicationBindingReview(p).some((b) => b.direction === 'input' && b.domain === 'dc'),
    ).toBe(false);
  }
  const sibling = await prepare(
    chargerHeading.replace('Fable', 'Other') + '<table>' + columns + part + '</table>',
  );
  expect(preparedConsumerGroups(sibling)).toEqual([]);
});

it('recognizes an equivalent family heading without borrowing a charger from an accessory', async () => {
  const body = '<table>' + columns + part + neighbor + '</table>';
  const equivalent = await prepare('<h3>Fable battery-to-battery charger</h3>' + body);
  expect(preparedConsumerGroups(equivalent)).toHaveLength(1);
  expect(
    preparedConsumerGroups(await prepare('<h3>Fable DC-to-DC charger accessory</h3>' + body)),
  ).toEqual([]);
});

it('replays a publishing label without upgrading it to an issuer and rejects altered site witnesses', async () => {
  const root = await mkdtemp(join(tmpdir(), 'class-site-'));
  try {
    const uri = 'https://panels.example.test/specification';
    const publisher = 'Fictional Panels Products';
    const product = {
      '@context': 'https://schema.org',
      '@type': 'ProductGroup',
      name: 'CC-412',
      url: uri,
      brand: { '@type': 'Brand', name: publisher },
      hasVariant: [{ '@type': 'Product', sku: 'CC-412' }],
    };
    const text =
      '<html><head><meta property="og:site_name" content="' +
      publisher +
      '"><meta property="og:url" content="' +
      uri +
      '"><script type="application/ld+json">' +
      JSON.stringify(product) +
      '</script></head><body><main><h1>CC-412</h1><section><h2>Specifications</h2><table><tr><th>Family</th><td>Fable</td></tr><tr><th>SKU</th><td>CC-412</td></tr><tr><th>Nominal Input voltage (Side A)</th><td>24 V</td></tr><tr><th>Nominal output voltage (Side B)</th><td>12 V</td></tr></table></section>' +
      chargerHeading +
      '<table>' +
      columns +
      neighbor +
      part +
      '</table></main></body></html>';
    const bytes = new TextEncoder().encode(text);
    const p = await prepareProductionIngestReview({
      intake: {
        schema_version: '1.0',
        artifact_kind: 'product_intake',
        id: 'site.fixture',
        manufacturer: 'Fictional Panels',
        product_model: 'CC-412',
        manufacturer_part_number: 'CC-412',
        official_product_uri: uri,
      },
      adapter: {
        async capture() {
          return {
            status: 'success',
            issues: [],
            source: {
              requested_uri: uri,
              final_uri: uri,
              media_type: 'text/html',
              retrieved_at: '2026-10-07T00:00:00.000Z',
              response_status: 200,
              body: { bytes, text },
              content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
            },
          };
        },
      },
      policy: {
        max_captured_candidates: 0,
        retention_status: 'retained',
        snapshot_store: new LocalSnapshotStore(root),
      },
    });
    if (p.status !== 'review_ready') throw Error('offline fixture preparation failed');
    expect(p.bridge.sources[0]).toMatchObject({ authority: 'unknown', source_type: 'other' });
    const [g] = preparedConsumerGroups(p);
    expect(g?.ratings).toHaveLength(3);
    const proposal = composePreparedConsumerDraft(
      p,
      {
        expected_job_version: 'fixture',
        group_id: g!.id,
        rating_ids: g!.ratings.map((r) => r.id),
        port_ids: [],
        rationale: 'Fictional class comparison only.',
        withheld_reason: 'No physical terminal claim.',
      },
      authoredSourceInventory([p]),
    );
    const s = validateAuthoredDraftProposal(proposal, p).draft.sources[0]!;
    expect(s.issuer_binding).toBeUndefined();
    expect(s.site_label_binding?.sku_locator).toContain('hasVariant');
    const changed = structuredClone(proposal);
    changed.draft.sources[0]!.site_label_binding!.sku_locator = 'wrong';
    expect(() => validateAuthoredDraftProposal(changed, p)).toThrow();
    delete changed.draft.sources[0]!.site_label_binding;
    expect(() => validateAuthoredDraftProposal(changed, p)).toThrow();
  } finally {
    await rm(root, { recursive: true });
  }
});

it('binds an explicit mass header to its own model and keeps package and alternate units separate', async () => {
  const product = (heading: string, value: string, code = 'CC-412') =>
    prepare(
      chargerHeading +
        '<table>' +
        columns.replace('</tr>', '<td>' + heading + '</td></tr>') +
        neighbor.replace('</tr>', '<td>9.6</td></tr>') +
        part.replace('CC-412', code).replace('</tr>', '<td>' + value + '</td></tr>') +
        '</table>',
    );
  const masses = async (...args: Parameters<typeof product>) =>
    preparedConsumerGroups(await product(...args)).flatMap((g) =>
      g.ratings.filter((r) => r.quantity === 'mass'),
    );
  for (const name of ['Mass (kg)', 'Weight Kg', 'Net weight [kg]']) {
    const cells = await masses(name, '1.7');
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ value: 1.7, unit: 'kg', basis: 'body', use: 'physical' });
    expect(cells[0]!.evidence.map((w) => w.text)).toEqual(
      expect.arrayContaining([name, '1.7', 'CC-412']),
    );
  }
  expect(await masses('Weight Kg', '1.7 lb')).toHaveLength(0);
  expect(await masses('Packed weight kg', '1.7')).toHaveLength(0);
  expect(await masses('Weight Kg', '1.7', 'CC-415')).toHaveLength(0);
});
