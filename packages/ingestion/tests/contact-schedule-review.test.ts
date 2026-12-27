import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import {
  LocalSnapshotStore,
  prepareProductionIngestReview,
  previewPreparedDesign,
} from '../src/index.js';
import { PUBLICATION_AUTHORITY } from '../src/publication-resolution.js';
import { positionedPdfSource } from './fixtures/positioned-pdf.js';

it('preserves the other DC witness when a timed or continuous contact marking is withheld', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dc-switch-'));
  try {
    const prepare = async (
      continuous = true,
      model = 'ZS-7',
      title = 'Single Circuit ON/OFF',
      timing = '2 min.',
      timedValue = '390 A DC',
      voltage?: string,
      tail: string[] = [],
      sparse = false,
      heading = 8,
    ) => {
      const rows = [
        ...(sparse
          ? []
          : [
              ['Intermittent Rating: ' + timing + ' (test point)', timedValue],
              ...(continuous ? [['Continuous Rating:', '110 A DC']] : []),
              ['Cable Size to Meet Ratings*', '2/0 AWG'],
            ]),
        ...(voltage ? [['Maximum Voltage Rating', voltage]] : []),
      ];
      const captured = positionedPdfSource({
        sheet: [
          [40, 763, 16, 'Example Electrical'],
          [40, 738, 12, title],
          [40, 714, 12, 'Battery Switch'],
          [40, 692, 12, 'ZS-7 / ZS-9'],
          [40, 660, 10, 'Specifications'],
          ...rows.flatMap(
            ([key, v], i) =>
              [
                [40, 640 - i * 20, 8, key!],
                [300, 640 - i * 20, 8, v!],
              ] as const,
          ),
          ...tail.map((line, i) => [40, 560 - 15 * i, i === 0 ? heading : 8, line] as const),
          [40, 500, 10, 'Installation'],
          [40, 480, 8, '*'],
          [40, 460, 8, 'Reducing cable sizes will reduce current ratings'],
        ],
      });
      const p = await prepareProductionIngestReview({
        intake: {
          schema_version: '1.0',
          artifact_kind: 'product_intake',
          id: 'intake.switch-use',
          manufacturer: 'Example Electrical',
          product_model: model,
          manufacturer_part_number: model,
          official_product_uri: captured.requested_uri,
        },
        preparation_revision: PUBLICATION_AUTHORITY,
        adapter: {
          async capture() {
            return { status: 'success', source: captured, issues: [] };
          },
        },
        policy: {
          now: () => '2026-10-07T00:00:00Z',
          max_captured_candidates: 0,
          retention_status: 'retained',
          snapshot_store: new LocalSnapshotStore(dir),
        },
      });
      if (p.status !== 'review_ready') throw Error('unavailable');
      return (drop: string[] = []) => previewPreparedDesign(p, drop, { inspect_pending: true });
    };
    for (const heading of [8, 10, 12]) {
      for (const tail of [
        ['When Open', 'Only'],
        ['Operating Limit', 'Only when open'],
        ['ZS-9 only', 'When open'],
        ['Installation', 'When open', 'Only'],
      ]) {
        const result = (
          await prepare(
            true,
            undefined,
            undefined,
            undefined,
            undefined,
            '48 VDC',
            tail,
            false,
            heading,
          )
        )();
        const value = result.groups[0]?.ratings.find((x) => x.quantity === 'max_contact_voltage');
        expect(value).toMatchObject({ use: 'reference', mode: 'unknown' });
        expect(value?.evidence.map((e) => e.text)).toEqual(expect.arrayContaining(tail));
      }
      const separate = (
        await prepare(
          true,
          undefined,
          undefined,
          undefined,
          undefined,
          '48 VDC',
          ['Dimensions', 'Width: 38 mm'],
          false,
          heading,
        )
      )();
      expect(
        separate.groups[0]?.ratings.find((x) => x.quantity === 'max_contact_voltage')?.mode,
      ).toBe('all');
    }
    for (const tail of [
      ['No Load Only'],
      ['no load only'],
      ['WHEN OPEN', 'ONLY'],
      ['ZS-9 only'],
      ['At zero current'],
    ]) {
      const check = (
        await prepare(true, undefined, undefined, undefined, undefined, '48 VDC', tail)
      )();
      const row = check.groups[0]?.ratings.find((f) => f.quantity === 'max_contact_voltage');
      expect(row?.use).toBe('reference');
      expect(row?.evidence.map((e) => e.text)).toEqual(expect.arrayContaining(tail));
      expect(
        check.alternatives[0]?.record?.engineering_profile?.source_specification?.facts.find(
          (f) => f.quantity === 'max_contact_voltage',
        ),
      ).toMatchObject({
        engineering_use: 'source_support_only',
        disposition: 'evidence_ambiguity',
      });
    }
    const sparse = (
      await prepare(true, undefined, undefined, undefined, undefined, '48 VDC', [], true)
    )();
    expect(sparse.groups[0]?.ratings.map((f) => f.quantity)).toEqual(['max_contact_voltage']);
    expect(sparse.alternatives[0]?.record?.switching?.configurations).toHaveLength(2);
    const paired = await prepare(true, undefined, undefined, undefined, undefined, '32 VDC');
    const ceiling = paired().groups[0]?.ratings.find((r) => r.quantity === 'max_contact_voltage');
    expect(ceiling).toMatchObject({ value: 32, basis: 'absolute', domain: 'dc' });
    expect(paired(['max_contact_voltage']).alternatives[0]?.record?.switching).toBeDefined();
    for (const v of ['32 VAC', '32 VDC at idle', '32 VDC/48 VDC', '32 A DC']) {
      const changed = await prepare(true, undefined, undefined, undefined, undefined, v);
      expect(
        changed()
          .groups.flatMap((g) => g.ratings)
          .some((r) => r.quantity === 'max_contact_voltage'),
      ).toBe(false);
    }
    const both = await prepare();
    const entire = both();
    const ratings = entire.groups.flatMap((g) => g.ratings);
    expect(ratings.map((r) => r.quantity).sort()).toEqual([
      'contact_current',
      'timed_contact_current',
    ]);
    const timed = ratings.find((r) => r.quantity === 'timed_contact_current')!;
    expect(timed.conditions).toEqual([
      { key: 'duty', value: 'intermittent', unit: 'text' },
      { key: 'duration', value: 120, unit: 's' },
    ]);
    expect(timed.evidence.map((e) => e.text)).toEqual(
      expect.arrayContaining(['2/0 AWG', '390 A DC', 'Intermittent Rating: 2 min. (test point)']),
    );
    for (const v of [
      both(['contact_current']),
      both(['timed_contact_current']),
      (await prepare(false))(),
    ]) {
      const r = v.alternatives[0]?.record;
      expect(r?.switching?.configurations).toHaveLength(2);
      expect(r?.verification_status).toBe('unverified');
      expect(
        r?.engineering_profile?.source_specification?.facts
          .filter((f) => f.quantity.endsWith('contact_current'))
          .map((f) => f.engineering_use),
      ).toEqual(['source_support_only']);
    }
    expect(
      both(['contact_current', 'timed_contact_current']).alternatives[0]?.record,
    ).toBeUndefined();
    expect(both()).toEqual(entire);
    for (const adverse of [
      await prepare(false, 'ZS-1'),
      await prepare(false, undefined, 'Two circuits'),
      await prepare(false, undefined, undefined, '0 s'),
      await prepare(false, undefined, undefined, undefined, '390 A AC'),
    ])
      expect(adverse().alternatives.some((a) => a.record?.switching)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
