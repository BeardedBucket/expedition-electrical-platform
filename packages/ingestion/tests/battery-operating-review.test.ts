import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { prepareHtmlProduct } from './fixtures/ordinary-product.js';
import { previewPreparedDesign, preparedEngineeringRatings } from '../src/index.js';
import { PUBLICATION_AUTHORITY } from '../src/publication-resolution.js';

it('reuses exactly the composed battery interval without borrowing charge limits or sibling rows', async () => {
  const root = await mkdtemp(join(tmpdir(), 'operating-review-'));
  try {
    const rows = [
      ['Battery type', 'Rechargeable LiFePO4 battery'],
      ['Operating voltage range', '18 - 26V'],
      ['Operating Voltage Range', '18.0 V to 26.0 V'],
      ['Continuous charge current', '28 A recommended / 50% charge-rate guidance'],
      ['Max continuous discharge', '89 A'],
      ['Nominal capacity', '56 Ah'],
    ] as const;
    const prepare = (items: readonly (readonly [string, string])[]) =>
      prepareHtmlProduct(
        'Marsh Storage',
        'MS-47',
        items,
        'Fictional Marsh Works',
        'metadata',
        PUBLICATION_AUTHORITY,
        root,
      );
    const distributed = (organization?: string) =>
      prepareHtmlProduct(
        'Marsh Storage',
        'MS-47',
        rows,
        'Fictional Marsh Works',
        'metadata',
        PUBLICATION_AUTHORITY,
        root,
        { list: [], distributor: 'Distribution Press', organization },
      );
    const first = await distributed();
    expect(first.document_extractions.length).toBeGreaterThan(1);
    const bound = previewPreparedDesign(first);
    expect(bound.evidence.publications.every((p) => p.distributor === 'Distribution Press')).toBe(
      true,
    );
    expect(bound.alternatives[0]?.record?.verification_status).toBe('unverified');
    const conflict = previewPreparedDesign(await distributed('Different Publisher'));
    expect(conflict.evidence.publications[0]?.publication_authority?.basis).toBe('conflict');
    expect(conflict.alternatives.some((a) => a.record)).toBe(false);
    const p = await prepare(rows);
    const current = previewPreparedDesign(p);
    const ratings = current.groups
      .flatMap((g) => g.ratings)
      .filter((r) => r.quantity === 'operating_voltage_range');
    expect(ratings).toHaveLength(1);
    expect(ratings[0]).toMatchObject({
      unit: 'V',
      direction: 'bidirectional',
      basis: 'operating',
      domain: 'dc',
      value: { min: 18, max: 26 },
    });
    expect(ratings[0]!.evidence.map((e) => e.text)).toEqual(
      expect.arrayContaining(['18 - 26V', '18.0 V to 26.0 V']),
    );
    const projected = current.alternatives[0]?.record;
    expect(projected?.verification_status).toBe('unverified');
    expect(projected?.engineering_profile?.source_specification?.facts).toContainEqual(
      expect.objectContaining({
        quantity: 'operating_voltage_range',
        disposition: 'typed_consumer',
      }),
    );
    const withdraw = previewPreparedDesign(p, ['operating_voltage_range']);
    expect(
      withdraw.alternatives[0]?.record?.engineering_profile?.source_specification?.facts.map(
        (f) => f.quantity,
      ) ?? [],
    ).not.toContain('operating_voltage_range');
    expect(previewPreparedDesign(p)).toEqual(current);
    const stale = structuredClone(p);
    const ref = stale.proposals.find((r) => r.target === 'ports')!;
    Object.assign(ref, { proposed_value: [{ voltage_v: { min: 0, max: 50 } }] });
    for (const other of [
      stale,
      await prepare([...rows, ['Operating Voltage Range', '19 - 26 V']]),
      await prepare(rows.filter((r) => r[0] !== 'Continuous charge current')),
      await prepare([
        ['Battery type', 'Compatible with rechargeable LiFePO4 battery'],
        ...rows.slice(1),
      ]),
    ])
      expect(
        preparedEngineeringRatings(other).some(
          (r) => r.meaning.quantity === 'operating_voltage_range',
        ),
      ).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
