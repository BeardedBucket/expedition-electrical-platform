import { fictionalDistribution } from './fixtures/distribution-review.js';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type {
  SourceGroundedDraft,
  SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import {
  artifactDigest,
  auditProductionIngestCoverage,
  authoredSourceInventory,
  authoredScopeBasis,
  prepareProductionIngestReview,
  PRODUCTION_SCHEMA_VERSION,
  reconcileAuthoredSourceInventory,
  type CapturedSource,
  type ProductIntake,
  type ManufacturerAcquisitionProfile,
  type SourceCaptureAdapter,
} from '../src/index.js';

const productUri = 'https://example.test/products/ex-1';
const documentUri = 'https://example.test/docs/specifications.html';
const intake: ProductIntake = {
  schema_version: PRODUCTION_SCHEMA_VERSION,
  artifact_kind: 'product_intake',
  id: 'intake.example',
  manufacturer: 'Example Manufacturer',
  product_model: 'Example Model',
  manufacturer_part_number: 'EX-1',
  official_product_uri: productUri,
};
const modelProfile: ManufacturerAcquisitionProfile = fictionalDistribution({
  schema_version: '1.2',
  id: 'example.model.reviewed',
  profile_status: 'reviewed',
  manufacturer: intake.manufacturer,
  publisher: intake.manufacturer,
  official_domains: ['example.test'],
  strategies: [
    {
      id: 'product-pages',
      status: 'reviewed',
      path_prefix: '/products/',
      embedded_json: {
        representation: 'embedded_json',
        script: { id: 'absent', media_type: 'application/json' },
        json_path: '$.product',
        record_collection_path: '$.products',
        identity_property: 'sku',
      },
      document_link_discovery: {
        link_attribute: 'href',
        allowed_extensions: ['.html'],
        path_prefix: '/docs/',
      },
    },
  ],
  provenance: {
    source_artifact: 'offline fixture',
    observed_source_content_hash: 'sha256:' + 'a'.repeat(64),
  },
});
const productPage = (link = '') =>
  `<html><body><h1>Example Model</h1><p>Official product information for EX-1.</p>${link}</body></html>`;
const table = (label = 'nominal voltage', value = '24 V') =>
  `<html><body><h1>Specifications</h1><table><thead><tr><th>Model</th><th>${label}</th></tr></thead><tbody><tr><td>EX-1</td><td>${value}</td></tr></tbody></table></body></html>`;
const source = (uri: string, html: string): CapturedSource => {
  const bytes = new TextEncoder().encode(html);
  return {
    requested_uri: uri,
    final_uri: uri,
    retrieved_at: '2026-09-08T00:00:00.000Z',
    media_type: 'text/html',
    response_status: 200,
    body: { bytes, text: html },
    content_hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
  };
};
const adapter = (responses: Readonly<Record<string, string>>): SourceCaptureAdapter => ({
  async capture(request) {
    const html = responses[request.uri];
    return html === undefined
      ? {
          status: 'failed',
          issues: [{ code: 'network_error', message: 'offline fixture missing' }],
        }
      : { status: 'success', source: source(request.uri, html), issues: [] };
  },
});
const run = (responses: Readonly<Record<string, string>>) =>
  prepareProductionIngestReview({
    intake,
    adapter: adapter(responses),
    policy: { now: () => '2026-09-08T00:00:00.000Z' },
  });
const linked = {
  [productUri]: productPage(`<a href="${documentUri}">Specifications</a>`),
  [documentUri]: table(),
};

describe('production ingest review preparation', () => {
  it('retains the scoped sections and footnote in a variant table without inferring the order code', async () => {
    const html = `<html><body><h1>Example Series 12,8V battery manual</h1><table>
      <tr><td colspan="3">VOLTAGE AND CAPACITY</td></tr>
      <tr><td>Battery model</td><td>LFP 12,8 V/100 Ah</td><td>LFP 12,8 V/200 Ah</td></tr>
      <tr><td>Nominal voltage</td><td colspan="2">12,8 V</td></tr>
      <tr><td>Nominal capacity @ 25 °C*</td><td>100 Ah</td><td>200 Ah</td></tr>
      <tr><td colspan="3">* Discharge current ≤ 1C</td></tr>
      <tr><td colspan="3">DISCHARGE</td></tr>
      <tr><td>Max continuous discharge current (C-rate)</td><td>100 A (1C)</td><td>200 A (1C)</td></tr>
      <tr><td rowspan="2">Conformity</td><td>Statement A</td><td>Statement B</td></tr>
      <tr><td>Alternate A</td><td>Alternate B</td></tr>
    </table></body></html>`;
    const prepare = (
      product_model: string,
      preparation_revision?: 'engineering-ingestion-contract.v16',
    ) =>
      prepareProductionIngestReview({
        intake: { ...intake, product_model },
        adapter: adapter({ [productUri]: html }),
        policy: { now: () => '2026-09-08T00:00:00.000Z' },
        preparation_revision,
      });
    const matched = await prepare('Example Series 12.8 V/100 Ah');
    expect(matched.status).toBe('review_ready');
    if (matched.status !== 'review_ready') throw new Error('expected reviewable source');
    const rows = matched.qualified_facts.filter(
      ({ qualifier_version }) => qualifier_version === 'progressive-product-entry.v1',
    );
    expect(rows).toHaveLength(3);
    const capacity = rows.find((row) => row.metadata.source_label?.startsWith('Nominal capacity'));
    expect(capacity?.metadata.applicability.kind).toBe('unresolved');
    expect(capacity?.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'value', text: '100 Ah' }),
        expect.objectContaining({ role: 'qualifier', text: '* Discharge current ≤ 1C' }),
      ]),
    );
    const continuous = rows.find((row) => row.metadata.source_label?.includes('continuous'));
    expect(continuous?.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'qualifier', text: 'DISCHARGE' }),
        expect.objectContaining({ role: 'value', text: '100 A (1C)' }),
      ]),
    );
    expect(continuous?.evidence?.some(({ text }) => text === '* Discharge current ≤ 1C')).toBe(
      false,
    );
    expect(matched.bridge.candidate).toBeUndefined();
    for (const rejected of [
      await prepare('Different Family 12.8 V/100 Ah'),
      await prepare('Example Series 12.8 V/300 Ah'),
      await prepare('Example Series 12.8 V/100 Ah', 'engineering-ingestion-contract.v16'),
    ])
      expect(rejected.qualified_facts).toHaveLength(0);
  });

  it('normalizes an owned operating range without assigning an ambient point or a full-power envelope', async () => {
    const html = `<html><body><h1>Specifications</h1><table>
      <tr><th>Model</th><th>Example Model (EX-1)</th><th>Example Next (EX-2)</th></tr>
      <tr><td>Operating Temperature Range</td><td>−40 C to +55C</td><td>0 C to 40 C</td></tr>
      <tr><td>Storage Temperature Range</td><td>−50 C to +70C</td><td>−10 C to 50 C</td></tr>
      <tr><td>Operating Temperature Range</td><td>−40 C to +75C (fan running)</td><td>0 C to 40 C</td></tr>
      </table></body></html>`;
    const adapterForTable = adapter({ [productUri]: html });
    const result = await prepareProductionIngestReview({ intake, adapter: adapterForTable });
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(result.preparation_revision).toBe('engineering-ingestion-contract.v15');
    expect(
      result.proposals.filter((row) => row.target === 'thermal.operating_temperature_range_c'),
    ).toMatchObject([{ disposition: 'mapped', qualified_value: { value: { min: -40, max: 55 } } }]);
    const old = await prepareProductionIngestReview({
      intake,
      adapter: adapterForTable,
      preparation_revision: 'engineering-ingestion-contract.v14',
    });
    expect(
      old.status === 'review_ready' &&
        old.proposals.some((row) => row.target === 'thermal.operating_temperature_range_c'),
    ).toBe(false);
  });

  it('requires every linked operating choice to match its exact edition, value cell, setting and inverter scope', () => {
    const url = 'https://example.test/catalog';
    const retrieved = '2026-10-07T00:00:00.000Z';
    const digest = `sha256:${'4'.repeat(64)}`;
    const range = { unit: 'Hz', members: [50, 60] } as const;
    const inventory: ReturnType<typeof authoredSourceInventory> = {
      version: 'authored-source-inventory.v1',
      digest,
      editions: [
        { capture: 'edition', digest, uri: url, retrieved_at: retrieved, qualified_assertions: 1 },
      ],
      assertions: [
        {
          assertion: 'row',
          capture: 'edition',
          capture_digest: digest,
          locators: ['/html/spec/inverter/rated-frequency/value'],
          applicability: { kind: 'exact_product', value: 'EX-1' },
          label: 'Frequency (Configurable)',
          raw_value: '50 or 60 Hz',
          proposals: [],
          operating_choices: range,
        },
      ],
    };
    const choice = (value: number): SourceGroundedFact => ({
      id: 'setting-' + value,
      source_id: 'retained',
      quantity: 'output_frequency_hz',
      basis: 'operating',
      mode: 'inversion',
      direction: 'output',
      electrical_domain: 'ac',
      locator: inventory.assertions[0]!.locators[0]!,
      context_digest: digest,
      original: {
        value: String(value),
        unit: 'Hz',
        presentation: 'source_value_reconstruction',
        source_literal: '50 or 60 Hz',
      },
      normalized: { value, unit: 'Hz' },
      normalization: 'identity',
      disposition: 'typed_consumer',
      conditions: [{ key: 'configured_output_frequency', value, unit: 'Hz' }],
      unresolved_conditions: [],
    });
    const draft: SourceGroundedDraft = {
      version: 'source-grounded-draft.v2',
      authority: 'codex_prepared_unreviewed',
      product: {
        id: 'fixture.ex-1',
        manufacturer: 'Fixture',
        model: 'EX-1',
        manufacturer_part_number: 'EX-1',
        hardware_revision: null,
      },
      intended_use: 'Synthetic source reconciliation',
      holds: [],
      sources: [
        {
          id: 'retained',
          url,
          retrieved_at: retrieved,
          content_digest: digest,
          publisher: 'Fixture',
          model: 'EX-1',
          identity_locator: '/html/spec',
          document_revision: null,
          rights: 'metadata_and_limited_facts_only',
          redistribution_grant: 'not_established',
        },
      ],
      facts: [choice(50), choice(60)],
    };
    const complete = reconcileAuthoredSourceInventory(inventory, draft);
    expect(complete.rows[0]?.fact_ids).toEqual(['setting-50', 'setting-60']);
    expect(complete.missing).toEqual([]);
    const deceptive = [
      choice(55),
      { ...choice(60), locator: '/html/spec/inverter/rated-frequency/value/child' },
      { ...choice(60), mode: 'pass_through' },
      { ...choice(60), conditions: choice(50).conditions },
      { ...choice(60), original: { ...choice(60).original, source_literal: '60 Hz' } },
    ];
    for (const fact of deceptive) {
      const partial = reconcileAuthoredSourceInventory(inventory, {
        ...draft,
        facts: [choice(50), fact],
      });
      expect(partial.rows[0]).toMatchObject({
        fact_ids: ['setting-50'],
        unrepresented_operating_choices: [60],
      });
      expect(partial.missing).toEqual(['row']);
    }
    expect(
      reconcileAuthoredSourceInventory(inventory, {
        ...draft,
        sources: draft.sources.map((source) => ({
          ...source,
          retrieved_at: '2026-10-08T00:00:00.000Z',
        })),
      }).rows[0]?.fact_ids,
    ).toEqual([]);
    const priorScope = authoredSourceInventory([], [draft], authoredScopeBasis);
    const [earlier] = draft.facts;
    const changed = {
      ...earlier!,
      conditions: [{ key: 'configured_output_frequency', value: 60, unit: 'Hz' }],
    };
    const narrowed = reconcileAuthoredSourceInventory(priorScope, {
      ...draft,
      facts: [changed, choice(60)],
    });
    expect(narrowed.missing).toHaveLength(1);
    expect(reconcileAuthoredSourceInventory(priorScope, draft).missing).toEqual([]);
  });
  it('reports exact-edition extraction, ownership, mapping and missing material context independently', async () => {
    const result = await prepareProductionIngestReview({
      intake,
      profile: modelProfile,
      adapter: adapter(linked),
    });
    const nominal = {
      id: 'voltage',
      source: { uri: documentUri, content_digest: source(documentUri, table()).content_hash },
      assertion: { text: '24 V' },
      source_label: 'nominal voltage',
      source_value: '24 V',
      applicability: 'EX-1',
      consumer: { name: 'domain binding', target: 'electrical.nominal_voltage_v' },
    };
    const audit = auditProductionIngestCoverage(result, [
      nominal,
      { ...nominal, id: 'condition', material_context: [{ text: 'Only at full load' }] },
      { ...nominal, id: 'wrong-variant', applicability: 'EX-2' },
      {
        ...nominal,
        id: 'new-edition',
        source: { ...nominal.source, content_digest: 'sha256:' + '0'.repeat(64) },
      },
    ]);
    const [exact, restricted, wrong, changed] = audit.observations;
    expect(audit.review_snapshot).toBeDefined();
    expect(exact.acquisition).toBe('exact_edition');
    expect(exact.assertion_extracted).toBe(true);
    expect(exact.complete_context_fact_ids).toHaveLength(1);
    expect(exact.projected_to_consumer_target).toBe(true);
    expect(exact.consumer_evaluation).toBeUndefined();
    expect(restricted.exact_applicability_fact_ids).toEqual(exact.exact_applicability_fact_ids);
    expect(restricted.material_context_extracted).toEqual([false]);
    expect(restricted.complete_context_fact_ids).toEqual([]);
    expect(restricted.projected_to_consumer_target).toBe(false);
    expect(restricted.proposals[0]).toMatchObject({ projected: true, context_bound: false });
    expect(restricted.projection_findings).toMatchObject([{ issue: 'unbound_claim_context' }]);
    expect(wrong.exact_applicability_fact_ids).toEqual([]);
    expect(changed).toMatchObject({ acquisition: 'different_bytes', assertion_extracted: false });
    expect(audit.coverage.replayed_consumer).toEqual({ expected: 4, observed: 0 });
    const fragmentOnly = {
      ...result,
      qualified_facts: result.qualified_facts.map((fact) => ({
        ...fact,
        metadata: { ...fact.metadata, raw_value: '24 V 12 V' },
      })),
    };
    const fragmentAudit = auditProductionIngestCoverage(fragmentOnly, [nominal]);
    expect(fragmentAudit.observations[0].qualified_fact_ids).toEqual([]);
    expect(fragmentAudit.observations[0].produced_findings).toMatchObject([
      { issue: 'value_mismatch' },
    ]);
  });

  it('retains unrelated table context and flags overbroad variant and value claims without projection credit', async () => {
    const html = `<html><body><h1>Specifications</h1><table>
      <tr><th></th><th>Example Model (EX-1)</th><th>Example Other (EX-2)</th></tr>
      <tr><td>Supply voltage</td><td>24 VDC, only with accessory K</td><td>12 VDC</td></tr>
      <tr><td colspan="3">Fan noise measured at full load</td></tr>
      </table></body></html>`;
    const result = await run({ [productUri]: html });
    const supply = {
      id: 'inline',
      source: { uri: productUri, content_digest: source(productUri, html).content_hash },
      assertion: { text: '24 VDC' },
      source_label: 'Supply voltage',
      source_value: '24 VDC, only with accessory K',
      applicability: 'EX-1',
      material_context: [{ text: 'only with accessory K', scope: 'value' as const }],
    };
    const report = auditProductionIngestCoverage(result, [
      supply,
      { ...supply, id: 'elsewhere', material_context: [{ text: 'at full load' }] },
      { ...supply, id: 'wrong-value', source_value: '48 VDC' },
      { ...supply, id: 'wrong-variant', applicability: 'EX-2' },
    ]);
    const [inline, elsewhere, wrongValue, wrongVariant] = report.observations;
    expect(inline.complete_context_fact_ids).toHaveLength(1);
    expect(elsewhere.material_context_extracted).toEqual([true]);
    expect(elsewhere.complete_context_fact_ids).toEqual([]);
    expect(wrongValue.produced_findings).toMatchObject([{ issue: 'value_mismatch' }]);
    expect(wrongVariant.produced_findings).toMatchObject([{ issue: 'variant_mismatch' }]);
  });

  it('retains conflicting edition claims even when the newer publication explicitly names its predecessor', async () => {
    const currentUri = 'https://example.test/docs/current.html';
    const statement = 'EX-1 edition B supersedes edition A for units with suffix K.';
    const newHtml = table('nominal voltage', '12 V').replace(
      '</body>',
      `<p>${statement}</p></body>`,
    );
    const result = await prepareProductionIngestReview({
      intake,
      profile: modelProfile,
      adapter: adapter({
        [productUri]: productPage(
          `<a href="${documentUri}">Old specifications</a><a href="${currentUri}">New specifications</a>`,
        ),
        [documentUri]: table(),
        [currentUri]: newHtml,
      }),
    });
    const citation = result.document_extractions
      .flatMap((d) => d.blocks)
      .find((b) => b.content === statement);
    const older = { uri: documentUri, content_digest: source(documentUri, table()).content_hash };
    const newer = { uri: currentUri, content_digest: source(currentUri, newHtml).content_hash };
    const inventory = [
      { id: 'old', source: older, assertion: { text: '24 V' }, source_value: '24 V' },
      { id: 'new', source: newer, assertion: { text: '12 V' }, source_value: '12 V' },
    ].map((entry) => ({
      ...entry,
      source_label: 'nominal voltage',
      applicability: 'EX-1',
      comparison_key: 'nominal',
    }));
    expect(citation?.locator.path).toBeDefined();
    const report = auditProductionIngestCoverage(result, inventory, {
      revision_claims: [
        {
          older,
          newer,
          assertion: { text: statement, locator: { path: citation?.locator.path } },
          applicability: 'EX-1 suffix K',
        },
      ],
    });
    expect(report.revisions[0].status).toBe('explicit_statement_retained');
    expect(report.conflicts).toEqual([['old', 'new']]);
    expect(report.coverage.exact_publications).toEqual({ expected: 2, observed: 2 });
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(result.bridge.projected_proposal_ids).toEqual([]);
    expect(result.bridge.non_projected).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'Conflicting normalized claims for the same canonical field',
        }),
      ]),
    );
  });

  it('retains an exact order-code column with contextual review and leaves later sections unassigned', async () => {
    const html = `<html><body><h1>Specifications</h1><table>
      <tr><th></th><th>Example Model<sup>(1)</sup> (EX-1 and EX-1B)</th><th colspan="2">Example Next (EX-2)</th></tr>
      <tr><td>Supply voltage</td><td colspan="3">8 to 70 VDC</td></tr>
      <tr><td colspan="4">Accessories</td></tr>
      <tr><td>Supply voltage</td><td colspan="3">5 VDC</td></tr>
      </table><p>(1) Verify the current hardware edition.</p></body></html>`;
    const result = await run({ [productUri]: html });
    expect(result.status).toBe('review_ready');
    const owned = result.qualified_facts.filter((fact) => fact.qualifier === 'native-model-review');
    expect(owned).toHaveLength(1);
    expect(owned[0]).toMatchObject({
      qualifier_version: '3.0.0+html-supply-applicability.v1',
      metadata: { raw_value: '8 to 70 VDC', applicability: { value: 'EX-1' } },
    });
    expect(owned[0].metadata.conditions?.[0]).toContain('current hardware edition');
    if (result.status === 'review_ready') expect(result.bridge.projected_proposal_ids).toEqual([]);
    const wrong = await prepareProductionIngestReview({
      intake: { ...intake, manufacturer_part_number: 'EX-100' },
      adapter: adapter({ [productUri]: html }),
    });
    expect(wrong.qualified_facts).toHaveLength(0);
  });

  it('projects exact model evidence without fabricating MPN or rewriting intake', async () => {
    const urlOnly = { ...intake };
    delete urlOnly.manufacturer_part_number;
    const result = await prepareProductionIngestReview({
      intake: urlOnly,
      profile: modelProfile,
      adapter: adapter({
        [productUri]: table().replace('<td>EX-1</td>', '<td>Example Model</td>').repeat(2),
      }),
    });
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(result.qualified_facts.length).toBeGreaterThan(0);
    expect(
      result.qualified_facts.every((fact) => fact.metadata.applicability.kind === 'exact_product'),
    ).toBe(true);
    expect(
      result.bridge.candidate,
      JSON.stringify({ non_projected: result.bridge.non_projected, proposals: result.proposals }),
    ).toBeDefined();
    expect(result.bridge.candidate?.identity).not.toHaveProperty('manufacturer_part_number');
    expect(result.bridge.candidate?.identity_status).toBe('provisional');
    expect(result.intake).toEqual(urlOnly);
    expect(result.intake).not.toHaveProperty('manufacturer_part_number');
    expect(result.review_package.candidate).toBeDefined();
  });
  it('does not apply a similar model or ambiguous model rows', async () => {
    const urlOnly = { ...intake };
    delete urlOnly.manufacturer_part_number;
    for (const html of [
      table().replace('<td>EX-1</td>', '<td>Example Model Plus</td>'),
      table()
        .replace('<td>EX-1</td>', '<td>Example Model</td>')
        .replace('</tbody>', '<tr><td>Example Model</td><td>12 V</td></tr></tbody>'),
    ]) {
      const result = await prepareProductionIngestReview({
        intake: urlOnly,
        adapter: adapter({ [productUri]: html }),
      });
      expect(result.status).toBe('review_ready');
      if (result.status === 'review_ready') expect(result.bridge.candidate).toBeUndefined();
    }
  });
  it('explicitly stops URL-less preparation before capture', async () => {
    const mpnOnly = { ...intake };
    delete mpnOnly.official_product_uri;
    const capture = adapter({});
    await expect(
      prepareProductionIngestReview({ intake: mpnOnly, adapter: capture }),
    ).rejects.toThrow('Official source resolution required');
  });
  it('prepares a review package from a product intake through the production ingestion stages', async () => {
    const result = await run(linked);
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(result.acquisition.status).toBe('acquired');
    expect(result.document_extractions).toHaveLength(2);
    expect(result.qualified_facts.length).toBeGreaterThan(0);
    expect(result.review_package.artifact_kind).toBe('review_package');
  });

  it('preserves source capture extraction and qualified fact provenance in the prepared result', async () => {
    const result = await run(linked);
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    const fact = result.qualified_facts[0];
    expect(result.captures.map(artifactDigest)).toContain(fact.source_capture.digest);
    expect(result.document_extractions.map(artifactDigest)).toContain(
      fact.document_extraction?.digest,
    );
    expect(result.source_acquisitions.map(artifactDigest)).toContain(
      fact.source_acquisition?.digest,
    );
    expect(result.review_package.fact_refs.map((ref) => ref.digest)).toContain(
      artifactDigest(fact),
    );
  });

  it('reconciles qualified facts before semantic proposal generation', async () => {
    const result = await run(linked);
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(result.reconciliation.qualified_fact_ids).toEqual(
      result.qualified_facts.map((fact) => fact.id),
    );
    expect(
      result.proposals.every((proposal) =>
        proposal.input_artifact_digests.includes(artifactDigest(result.reconciliation)),
      ),
    ).toBe(true);
    expect(result.review_package.proposal_refs.map((ref) => ref.digest)).toEqual(
      result.proposals.map(artifactDigest),
    );
  });

  it('returns a review package when evidence is unresolved or unsupported', async () => {
    const result = await run({
      [productUri]: productPage(),
      [documentUri]: table('mystery rating', '42 V'),
    });
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(result.bridge.candidate).toBeUndefined();
    expect(result.review_package.artifact_kind).toBe('review_package');
  });

  it('does not infer canonical product semantics from unmapped manufacturer information', async () => {
    const result = await run({
      [productUri]: productPage(`<a href="${documentUri}">Specifications</a>`),
      [documentUri]: table('mystery rating', '42 V'),
    });
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(
      result.proposals.some((proposal) => proposal.target === 'source_label:mystery rating'),
    ).toBe(true);
    expect(result.proposals.every((proposal) => proposal.disposition !== 'mapped')).toBe(true);
  });

  it('does not perform approval promotion or corpus writes while preparing review', async () => {
    const result = await run(linked);
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(Object.keys(result)).not.toEqual(expect.arrayContaining(['approval', 'promotion']));
    expect(result.review_package).not.toHaveProperty('approval');
  });

  it('keeps multiple source artifacts provenance-distinct through preparation', async () => {
    const result = await run(linked);
    expect(result.status).toBe('review_ready');
    if (result.status !== 'review_ready') return;
    expect(new Set(result.captures.map(artifactDigest)).size).toBe(2);
    expect(
      new Set(result.document_extractions.map((item) => item.source_capture.digest)).size,
    ).toBe(2);
  });

  it('produces deterministic review preparation output for equivalent source inputs', async () => {
    expect(await run(linked)).toEqual(await run(linked));
  });

  it('preserves existing acquisition failure state without fabricating review data', async () => {
    const result = await run({});
    expect(result.status).toBe('preparation_failed');
    if (result.status !== 'preparation_failed') return;
    expect(result.reason).toBe('acquisition_failed');
    expect(result.acquisition.status).toBe('unresolved_officiality');
    expect(result.acquisition.artifact?.status).toBe(result.acquisition.status);
    expect(result.document_extractions).toEqual([]);
    expect(result.qualified_facts).toEqual([]);
    expect(result).not.toHaveProperty('bridge');
    expect(result).not.toHaveProperty('review_package');
  });
});
