import { describe, it, expect } from 'vitest';
import { layoutPdfSource } from './fixtures/layout-pdf.js';
import {
  prepareProductionIngestReview,
  extractPdfDocument,
  buildDocumentExtractionArtifact,
  artifactReference,
  qualifyDocumentExtraction,
} from '../src/index.js';
import { readGeometry } from '../src/pdf-geometry-encoding.js';
import { scheduleRating } from '../src/schedule-rating-meaning.js';
import { COMMON_CELL_REVIEW } from '../src/pdf-common-ratings.js';
import { prepareHtmlProduct } from './fixtures/ordinary-product.js';

type Shape = NonNullable<Parameters<typeof layoutPdfSource>[0]>['sharedController'];
const prepare = async (shape: Shape, model = 'EX-42') => {
  const source = layoutPdfSource({ sharedController: shape });
  const r = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fictional.common',
      manufacturer: 'Independent Devices',
      product_model: model,
      official_product_uri: source.requested_uri,
    },
    adapter: {
      async capture() {
        return { status: 'success', issues: [], source };
      },
    },
    policy: { max_captured_candidates: 0 },
  });
  if (r.status !== 'review_ready') throw Error('Could not prepare controller');
  return r;
};
describe('typed schedule and evidence ownership', () => {
  it('preserves the inequality and input-side no-load basis, refusing another unit or mode', async () => {
    const sample = (await prepare('center')).qualified_facts.find(
      (f) => f.metadata.source_label === 'Maximum Input Current:',
    )!;
    const read = (raw_value: string, heading: string) =>
      scheduleRating({
        ...sample,
        metadata: { ...sample.metadata, raw_value, source_label: 'DC input current at no load' },
        evidence: sample.evidence?.map((e) =>
          e.role === 'qualifier' ? { ...e, text: heading } : e,
        ),
      });
    expect(read('< 250 mA', 'Input')).toMatchObject({
      target: 'electrical.idle_current_a',
      value: 0.25,
      scope: { comparison: 'less_than', direction: 'input' },
    });
    expect(read('< 250 mA', 'Output')).toBeUndefined();
    expect(read('< 250 mV', 'Input')).toBeUndefined();
    expect(read('> 250 mA', 'Input')).toBeUndefined();
  });
  it('retains centered unruled hypotheses, source notes and questions without any variant assignment', async () => {
    const r = await prepare('center');
    const rating = r.proposals.find((p) => p.target === 'electrical.output_current_a');
    expect(rating?.semantic_assertions?.[0]).toMatchObject({
      normalized_value: 9.5,
      normalized_unit: 'A',
      review_required_reasons: [COMMON_CELL_REVIEW],
    });
    const current = r.proposals.find((p) => p.target === 'electrical.input_current_a');
    expect(current?.semantic_assertions?.[0].qualifiers.source_conditions).toContain(
      'Unlimited source. Excludes solar operation.',
    );
    expect(rating?.semantic_assertions?.[0].qualifiers.source_conditions).not.toContain(
      'Unlimited source. Excludes solar operation.',
    );
    expect(r.qualified_facts.every((f) => f.metadata.applicability.kind === 'unresolved')).toBe(
      true,
    );
    expect(r.bridge.projected_proposal_ids).toEqual([]);
    expect((await prepare('center', 'EX-4')).qualified_facts).toEqual([]);
    expect((await prepare('split')).qualified_facts).toEqual([]);
    expect((await prepare('conflicting')).qualified_facts).toEqual([]);
    expect(
      (await prepare('adjacent')).proposals.some((p) => p.target === 'electrical.output_current_a'),
    ).toBe(false);
    expect(
      (await prepare('missing-note')).proposals.some(
        (p) => p.target === 'electrical.input_current_a',
      ),
    ).toBe(false);
  });
  it('preserves all literal items and geometry under output pressure, refusing missing, edited or reordered raw text', async () => {
    const source = layoutPdfSource({ familyRules: true });
    const a = await extractPdfDocument(source);
    const limit = a.blocks.reduce((n, b) => n + b.text.length, 0) - 1;
    const limits = { max_total_text_code_units: limit, retain_partial_structure: true };
    const before = await extractPdfDocument(source, limits);
    expect(before.status).toBe('partially_extracted');
    const after = await extractPdfDocument(source, { ...limits, prioritize_rating_tables: true });
    expect(after.status).toBe('extracted');
    expect(after.blocks.reduce((n, b) => n + b.text.length, 0)).toBeLessThanOrEqual(limit);
    const document = buildDocumentExtractionArtifact(
      after,
      artifactReference('source_capture', source),
      { source_acquisition: artifactReference('source_acquisition', source) },
    );
    const block = document.blocks.find((b) => b.locator.section === 'pdf-source-layout.v1')!;
    expect(block.content).toContain('page-ordinal.v1');
    expect(readGeometry(document, block)).toEqual(
      JSON.parse(a.blocks.find((b) => b.locator.section === 'pdf-source-layout.v1')!.text),
    );
    for (const blocks of [
      document.blocks.slice(1),
      [...document.blocks].reverse(),
      document.blocks.map((b, i) => (!i ? { ...b, content: 'wrong' } : b)),
    ]) {
      expect(readGeometry({ ...document, blocks }, block)).toBeUndefined();
      expect(
        qualifyDocumentExtraction(
          { ...document, blocks },
          { product_model: 'EX-42' },
          { owned_specifications: true },
        ).facts,
      ).toEqual([]);
    }
    const bounded = await extractPdfDocument(source, {
      ...limits,
      max_table_cells: 1,
      prioritize_rating_tables: true,
    });
    expect(bounded.status).toBe('partially_extracted');
  });
  it('preserves full-load and partial-load conditions without making a curve or assuming an installed load', async () => {
    const result = await prepareHtmlProduct(
      'Switch',
      'WX-77',
      [
        ['SKU', 'WX-77'],
        [
          'Operating temperature range',
          'Full load: -35 °C to +36 °C (up to 55% of nominal load at 48 °C)',
        ],
        ['Weight', '0.4 kg 0.9 lbs'],
      ],
      'Independent Devices',
      'table',
    );
    const values = result.bridge.candidate?.component_data.qualified_values;
    expect(values).toContainEqual(
      expect.objectContaining({
        target: 'thermal.operating_temperature_range_c',
        value: { min: -35, max: 36 },
        qualifiers: expect.objectContaining({
          source_conditions: expect.arrayContaining([expect.stringContaining('55%')]),
        }),
      }),
    );
    expect(values).toContainEqual(expect.objectContaining({ target: 'weight_kg', value: 0.4 }));
    const bad = await prepareHtmlProduct(
      'Switch',
      'WX-77',
      [
        ['SKU', 'WX-77'],
        [
          'Operating temperature range',
          'Full load: -35 °C to +36 °C (up to 155% of nominal load at 48 °C)',
        ],
        ['Weight', '0.4 kg 4.9 lbs'],
      ],
      'Independent Devices',
      'table',
    );
    expect(bad.bridge.projected_proposal_ids).toEqual([]);
  });
});
