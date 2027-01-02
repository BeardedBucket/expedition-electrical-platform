import { describe, expect, it } from 'vitest';
import {
  artifactDigest,
  bindPreparedEngineeringRatings,
  preparedEngineeringRatings,
  prepareProductionIngestReview,
} from '../src/index.js';
import { layoutPdfSource } from './fixtures/layout-pdf.js';

type Card = NonNullable<Parameters<typeof layoutPdfSource>[0]>['testedCapacity'];
async function prepare(testedCapacity: Card = 'complete', model = 'Z4', part = 'ZX-42') {
  // The capture is the only product evidence. No earlier draft or hand-written
  // qualification is passed to preparation or to the rating selection.
  const source = layoutPdfSource({ testedCapacity });
  const job = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.card',
      manufacturer: 'Summit',
      product_model: model,
      manufacturer_part_number: part,
      official_product_uri: source.requested_uri,
    },
    adapter: {
      async capture() {
        return { status: 'success', issues: [], source };
      },
    },
    policy: { max_captured_candidates: 0 },
  });
  if (job.status !== 'review_ready') throw Error('Expected a prepared publication');
  const rows = preparedEngineeringRatings(job).filter(
    (row) => row.meaning.quantity === 'tested_capacity',
  );
  return { source, job, rows };
}

describe('prepared capacity under an explicit discharge test', () => {
  it('carries the exact card, rate column, note and legal publisher into ordinary authored review', async () => {
    const { source, job, rows } = await prepare();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    const claim = job.qualified_facts.find((f) => f.id === row.id)!;
    expect(claim.metadata.applicability).toMatchObject({
      kind: 'exact_mpn_or_sku',
      value: 'ZX-42',
    });
    expect(row.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'subject', text: 'Product Z4' }),
        expect.objectContaining({ role: 'subject', text: 'ZX-42' }),
        expect.objectContaining({ role: 'value', text: '80 Ah at 12 hours' }),
        expect.objectContaining({ role: 'qualifier', text: '12-Hr' }),
        expect.objectContaining({ role: 'qualifier', text: '80' }),
        expect.objectContaining({ role: 'qualifier', text: 'E.' }),
        expect.objectContaining({
          role: 'qualifier',
          text: expect.stringContaining('68°F (20°C) and maintain a voltage above 1.6 V/cell.'),
          locator: expect.objectContaining({ page: 2 }),
        }),
        expect.objectContaining({
          role: 'qualifier',
          text: 'Capacities are based on peak performance.',
        }),
      ]),
    );
    const locator = row.evidence.find((e) => e.role === 'value')!.locator!.path;
    const publisher = row.evidence.find((e) => e.text?.includes('All rights reserved'))!.locator!
      .path;
    expect(row.source).toMatchObject({
      model: 'Z4',
      publisher: 'Summit Cells Company, LLC',
      issuer_binding: {
        manufacturer: 'Summit',
        fact_digest: artifactDigest(claim),
        publisher_locator: publisher,
      },
      content_digest: source.content_hash,
    });
    expect(row.proof).toMatchObject({
      locator,
      source_id: row.source.id,
      context_digest: source.content_hash,
      start_byte: 0,
      end_byte: source.body.bytes.length,
    });
    const bound = bindPreparedEngineeringRatings(job, [{ fact_id: row.id }]);
    expect(bound.decisions[0]?.evidence).toEqual(row.evidence);
    expect(bound.sources).toEqual([row.source]);
    expect(bound.proofs).toEqual([row.proof]);
    expect(bound.facts).toHaveLength(1);
    expect(bound.facts[0]).toMatchObject({
      quantity: 'tested_capacity',
      direction: 'output',
      mode: 'discharge',
      basis: 'measurement',
      electrical_domain: 'dc',
      disposition: 'typed_consumer',
      normalized: { value: 80, unit: 'Ah' },
      original: { source_literal: '80 Ah at 12 hours' },
      locator,
      context_digest: source.content_hash,
      conditions: expect.arrayContaining([
        { key: 'capacity_test_hours', value: 12, unit: 'h' },
        { key: 'capacity_test_temperature_c', value: 20, unit: 'degC' },
        { key: 'capacity_test_voltage_above_v_per_cell', value: 1.6, unit: 'V/cell' },
        { key: 'capacity_test_method', value: 'constant_rate', unit: 'text' },
        { key: 'capacity_test_performance', value: 'peak', unit: 'text' },
      ]),
    });
    expect(bound.facts[0]!.conditions).toHaveLength(5);
  });
  it('cannot borrow a sibling card, changed table, missing cutoff or unsupported issuer', async () => {
    const { rows } = await prepare();
    const selected = [{ fact_id: rows[0]!.id }];
    for (const args of [
      ['complete', 'Z44', 'ZX-42'],
      ['complete', 'Z4', 'ZX-4'],
      ['wrong_capacity'],
      ['missing_note'],
      ['missing_cutoff'],
      ['foreign_site'],
    ] as const) {
      const next = await prepare(args[0], args[1], args[2]);
      expect(next.rows).toEqual([]);
      expect(() => bindPreparedEngineeringRatings(next.job, selected)).toThrow();
      if (args[0] === 'complete') expect(next.job.qualified_facts).toEqual([]);
      else
        expect(
          next.job.qualified_facts.some((f) => f.metadata.raw_value === '80 Ah at 12 hours'),
        ).toBe(true);
    }
  });
});
