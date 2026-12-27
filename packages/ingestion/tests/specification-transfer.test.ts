import { mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import {
  LocalSnapshotStore,
  prepareProductionIngestReview,
  previewPreparedDesign,
} from '../src/index.js';
import { positionedPdfSource } from './fixtures/positioned-pdf.js';
import { fictionalDistribution } from './fixtures/distribution-review.js';

// Independent synthetic designs. Expected values and roles are never passed to preparation.
const books: [string, string, string, [string, string][]][] = [
  [
    'battery',
    'AQ-71',
    'Storage battery (DC)',
    [
      ['Discharge current, continuous', '140 A'],
      ['Capacity (nominal)', '110 Ah'],
      ['Operating voltage range', '19 - 30 V DC'],
      ['Voltage, nominal', '25.6 V DC'],
    ],
  ],
  [
    'disconnect',
    'RX-90',
    'DC switch, single circuit ON/OFF',
    [['Contact voltage, maximum', '50 V DC']],
  ],
  [
    'dc_dc_converter',
    'PL-23',
    'DC to DC power converter',
    [
      ['Output power, rated', '60 W'],
      ['Input voltage range', '18 - 35 V DC'],
      ['Adjustable output range', '10 - 13 V DC'],
      ['Output current, rated', '5 A'],
      ['Output voltage, nominal', '12 V DC'],
    ],
  ],
  [
    'fuse',
    'FL-45',
    'DC fuse',
    [
      ['Series of fuse', 'KTZ'],
      ['Current, nominal', '15 A'],
      ['Rated voltage', '150 V DC'],
      ['Fuse class', 'Class CC'],
    ],
  ],
  [
    'fuse_holder',
    'CO-65',
    'Fuseholder',
    [
      ['Series of recommended fuse', 'KTZ'],
      ['Holder geometry', 'Class CC'],
      ['Number of occupied poles', '1'],
      ['Rated voltage', '200 V DC'],
      ['Current, nominal', '25 A'],
    ],
  ],
  [
    'breaker',
    'GP-51',
    'DC circuit breaker',
    [
      ['Rated voltage', '100 V DC'],
      ['Current, nominal', '6 A'],
      ['Number of DC protected poles', '1'],
    ],
  ],
];

it('keeps exact identity, function and individual claims across document presentations', async () => {
  const root = await mkdtemp(join(tmpdir(), 'specification-'));
  try {
    for (const [role, model, title, rows] of books) {
      const order = 'ZZ-' + model;
      const table =
        '<table><tr><th>Property</th><th>Value</th></tr>' +
        rows.map(([k, v]) => '<tr><th>' + k + '</th><td>' + v + '</td></tr>').join('') +
        '</table>';
      const read = async (body: string, pdf = false, code = order) => {
        const bytes = Buffer.from(
          '<html><body><main><article><h1>Model: ' +
            model +
            '</h1><p>Part number: ' +
            code +
            '</p><h2>' +
            title +
            '</h2>' +
            body +
            '</article></main></body></html>',
        );
        const uri = 'https://manufacturer.example/' + model;
        const source = pdf
          ? positionedPdfSource({
              sheet: [
                [40, 755, 16, title],
                [40, 720, 14, 'Model: ' + model],
                [40, 690, 9, 'Order code: ' + code],
                ...rows.flatMap(([k, v], i) => [
                  [40, 640 - i * 20, 8, k] as const,
                  [310, 640 - i * 20, 9, v] as const,
                ]),
                [40, 490, 8, 'Finish: Silver'],
              ],
            })
          : {
              requested_uri: uri,
              final_uri: uri,
              response_status: 200,
              media_type: 'text/html',
              retrieved_at: '2026-10-03T00:00:00Z',
              body: { bytes },
              content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
            };
        const p = await prepareProductionIngestReview({
          intake: {
            schema_version: '1.0',
            artifact_kind: 'product_intake',
            id: 'fixture.transfer',
            product_model: model,
            manufacturer: 'Example',
            manufacturer_part_number: order,
            official_product_uri: source.requested_uri,
          },
          profiles: [
            fictionalDistribution({
              schema_version: '1.2',
              id: 'fixture.transfer',
              profile_status: 'reviewed',
              manufacturer: 'Example',
              publisher: 'Example',
              official_domains: ['manufacturer.example'],
              strategies: [],
              provenance: {
                source_artifact: 'fixture',
                observed_source_content_hash: 'sha256:' + 'a'.repeat(64),
              },
            }),
          ],
          adapter: { capture: async () => ({ status: 'success', source, issues: [] }) },
          policy: {
            max_captured_candidates: 0,
            retention_status: 'retained',
            snapshot_store: new LocalSnapshotStore(root),
          },
        });
        if (p.status !== 'review_ready') throw Error('Unavailable');
        return previewPreparedDesign(p);
      };
      const prose = rows.map(([k, v]) => '<p>' + k + ': ' + v + '</p>').join('');
      const baseline = await read(prose);
      const expected = baseline.groups[0]!.ratings;
      expect(expected.length).toBe(
        rows.length + Number(['fuse', 'fuse_holder', 'breaker'].includes(role)),
      );
      const values = (v: typeof expected) =>
        v.map(({ quantity, value, unit, basis }) => ({ quantity, value, unit, basis }));
      for (const v of [
        await read(table),
        await read('<section>' + prose + '</section>'),
        await read(prose + '<p>Colour: Black</p>'),
        await read(prose + '<p>This product carries a five-year limited warranty.</p>'),
        await read('', true),
        await read(
          table +
            '<section><h3>Model: ' +
            model +
            'B</h3><p>' +
            rows[0]![0] +
            ': 999 A</p></section>',
        ),
      ]) {
        expect(v.groups[0]?.role).toBe(role);
        expect(values(v.groups[0]!.ratings)).toEqual(values(expected));
        expect(v.alternatives[0]?.record?.verification_status).toBe('unverified');
        expect(
          v.groups[0]?.ratings.every((r) =>
            r.evidence.some((e) => e.text.endsWith(order) && e.locator),
          ),
        ).toBe(true);
      }
      expect((await read(table, false, order + 'B')).groups).toEqual([]);
      if (role === 'dc_dc_converter') {
        for (const suffix of [
          '<p>Power only below 30 C</p>',
          '<p>Rated output power: 80 W</p>',
          '<p>* Power requires vertical installation.</p>',
        ]) {
          const v = await read(table + suffix);
          expect(values(v.groups[0]!.ratings)).toEqual(
            values(expected.filter((r) => r.quantity !== 'output_power')),
          );
        }
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
