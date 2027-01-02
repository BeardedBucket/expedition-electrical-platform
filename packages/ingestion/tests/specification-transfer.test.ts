import {
  recordProof,
  verifyObservations,
  type Observation,
} from '../../../scripts/architecture-proof.js';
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

it('keeps exact identity, function and individual claims across document presentations [transfer]', async ({
  task,
}) => {
  const observations: Observation[] = [];
  const root = await mkdtemp(join(tmpdir(), 'specification-'));
  try {
    for (const [role, model, title, rows] of books) {
      const order = 'ZZ-' + model;
      const table =
        '<table><tr><th>Property</th><th>Value</th></tr>' +
        rows.map(([k, v]) => '<tr><th>' + k + '</th><td>' + v + '</td></tr>').join('') +
        '</table>';
      const read = async (body: string, pdf = false, code = order, note = 'Finish: Silver') => {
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
                [40, 490, 8, note],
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
        const result = previewPreparedDesign(p);
        for (const group of result.groups) expect(group.digest).toBe(source.content_hash);
        return result;
      };
      const prose = rows.map(([k, v]) => '<p>' + k + ': ' + v + '</p>').join('');
      const baseline = await read(prose);
      const expected = baseline.groups[0]!.ratings;
      expect(expected.length).toBe(
        rows.length + Number(['fuse', 'fuse_holder', 'breaker'].includes(role)),
      );
      const values = (v: typeof expected) =>
        v.map(({ quantity, value, unit, basis }) => ({ quantity, value, unit, basis }));
      const presentations = {
        prose: baseline,
        table: await read(table),
        nested: await read('<section>' + prose + '</section>'),
        cosmetic: await read(prose + '<p>Colour: Black</p>'),
        warranty: await read(prose + '<p>This product carries a five-year limited warranty.</p>'),
        pdf: await read('', true),
        sibling: await read(
          table +
            '<section><h3>Model: ' +
            model +
            'B</h3><p>' +
            rows[0]![0] +
            ': 999 A</p></section>',
        ),
      };
      for (const [layout, v] of Object.entries(presentations)) {
        expect(v.groups).toHaveLength(1);
        const group = v.groups[0]!;
        expect([group.role, group.model]).toEqual([role, model]);
        expect(v.alternatives[0]?.record?.verification_status).toBe('unverified');
        for (const r of group.ratings) {
          const words = r.evidence.map((e) => e.text);
          expect(words).toContain('Model: ' + model);
          expect(words).toContain(title);
          expect(words).toContain((layout === 'pdf' ? 'Order code: ' : 'Part number: ') + order);
          const row =
            rows[
              group.ratings.indexOf(r) - Number(['fuse', 'fuse_holder', 'breaker'].includes(role))
            ];
          if (row) {
            if (['table', 'pdf', 'sibling'].includes(layout))
              expect(words).toEqual(expect.arrayContaining(row));
            else expect(words).toContain(row.join(': '));
          } else expect(r.quantity).toBe('device_function');
          observations.push({
            scenario: model + '/' + layout,
            id: r.quantity,
            result: [r.value, r.unit, r.basis, r.domain, r.direction, r.mode, r.use, r.conditions],
            review: { model: group.model, role: group.role, digest: group.digest, rating: r },
            evidence: [group.digest, group.role, group.model, ...r.evidence.map((e) => e.locator)],
          });
        }
        // Retain layout equivalence as a secondary check only.
        expect(values(group.ratings)).toEqual(values(baseline.groups[0]!.ratings));
      }
      if (role === 'battery') {
        for (const [text, held] of [
          ['110Ah only at 25 V nominal voltage.', ['capacity']],
          ['110 Ah capacity requires 25 V input.', ['capacity']],
          ['25 V is necessary for 110 Ah capacity.', ['capacity']],
          ['For 140 A discharge current, 25 V is required.', ['discharge_current']],
          ['140000 mA only above 25 V.', ['discharge_current']],
          ['Nominal voltage only at 25 °C.', ['nominal_voltage']],
          ['140 A and 110 Ah only above 25 V.', ['discharge_current', 'capacity']],
        ] as const) {
          const v = await read(table + '<p>' + text + '</p>');
          expect(
            v.groups[0]!.ratings.map((r) => r.quantity),
            text,
          ).toEqual(
            ['discharge_current', 'capacity', 'operating_voltage_range', 'nominal_voltage'].filter(
              (k) => !(held as readonly string[]).includes(k),
            ),
          );
        }
      }
      if (role === 'dc_dc_converter') {
        for (const [note, held] of [
          ['60W only at 20 V input voltage.', ['output_power']],
          ['To deliver 60 W output power, the input must be 20 V.', ['output_power']],
          ['For 60W output the required input voltage is 20 V.', ['output_power']],
          ['An input of 20 V is required to operate at 60 W.', ['output_power']],
          [
            '20V input is required for 60 W output and 22V input is required for 5A output current.',
            ['output_power', 'output_current'],
          ],
          ['60 W output power requires a 20 V input.', ['output_power']],
          ['The input must be 20 V for 60 W output power.', ['output_power']],
          ['A 20 V input is a prerequisite for 60 W output power.', ['output_power']],
          ['An input of 20 V is required at 60 W output power.', ['output_power']],
          ['The input is 20 V for a 60 W output.', ['output_power']],
          ['Only with a 20 V input can 60 W output power be delivered.', ['output_power']],
          ['20 V input is required in order to deliver 60 W output power.', ['output_power']],
          ['20 V input is required only for the 60 W output.', ['output_power']],
          ['60 W output power can only be delivered with 20 V input.', ['output_power']],
          [
            'An input voltage range of 18-35 V is required for this configuration.',
            ['input_voltage_range'],
          ],
          [
            'The 20 V input that is required for 60 W output power applies at 25 °C.',
            ['output_power'],
          ],
          ['A 20 V input is required for 60 W output power.', ['output_power']],
          ['An input of 20V is needed to deliver 60W output power.', ['output_power']],
          ['20 V input is essential for 5 A output current.', ['output_current']],
          ['A 5 A output is required for the input voltage range.', ['input_voltage_range']],
          ['Input voltage range requires 5 A output current.', ['input_voltage_range']],
          [
            '20 V input is required for 60 W output power and 5 A output current.',
            ['output_power', 'output_current'],
          ],
          [
            '60W only at 20 V input voltage and 5 A only at 25 V.',
            ['output_power', 'output_current'],
          ],
          ['Current only below 20 V, power only below 21 V.', ['output_current', 'output_power']],
          ['Input voltage 20 V: 60W only.', ['output_power']],
          ['Power limited to 20 V input voltage.', ['output_power']],
          ['0.06 kW only at 25 °C.', ['output_power']],
          ['5A only at 60 W output power.', ['output_current']],
          ['Output voltage range only at 20 V input.', ['output_voltage_range']],
          ['60-W and 5 A only above 18 V.', ['output_power', 'output_current']],
          ['Input voltage range only below 5 A.', ['input_voltage_range']],
          ['When input voltage is 20 V, 60 watts only.', ['output_power']],
          ['60W @ 20V. 5A only above 24V.', ['output_power', 'output_current']],
        ] as const) {
          for (const v of [
            await read('<section>' + prose + '<p>' + note + '</p></section>'),
            await read(table + '<p>' + note + '</p>'),
            await read('', true, order, note.replace('°', '')),
          ]) {
            const group = v.groups[0]!;
            expect(
              group.ratings.map((r) => r.quantity),
              note,
            ).toEqual(
              [
                'output_power',
                'input_voltage_range',
                'output_voltage_range',
                'output_current',
                'output_voltage_nominal',
              ].filter((k) => !(held as readonly string[]).includes(k)),
            );
            expect(v.evidence.interfaces[0]!.holds).toHaveLength(held.length);
            for (const hold of v.evidence.interfaces[0]!.holds)
              expect(
                hold.evidence.some(
                  (e) => e.locator && [note, note.replace('°', '')].includes(e.text),
                ),
              ).toBe(true);
          }
        }
        const split = await read(table + '<p>60W</p><p>Only at 20 V input voltage.</p>');
        expect(split.groups[0]?.ratings.map((r) => r.quantity)).toEqual([
          'input_voltage_range',
          'output_voltage_range',
          'output_current',
          'output_voltage_nominal',
        ]);
        expect(split.evidence.interfaces[0]?.holds[0]?.evidence.map((e) => e.text)).toEqual(
          expect.arrayContaining(['60W', 'Only at 20 V input voltage.']),
        );
        const mechanical = await read(table + '<p>Package dimensions: 60 W x 20 H mm.</p>');
        expect(values(mechanical.groups[0]!.ratings)).toEqual(
          values(presentations.table.groups[0]!.ratings),
        );
        const adjacent = await read(
          table +
            '<section><h3>Model: PL-23B</h3><h4>DC to DC power converter</h4><p>Power only below 10 V.</p></section>',
        );
        expect(adjacent.groups[0]?.ratings).toHaveLength(5);
        expect((await read(table + '<h3>DC to DC power converter</h3>')).groups).toEqual([]);
        const ambiguous = await read(table + '<p>A 20 V input is required for this rating.</p>');
        expect(ambiguous.groups.flatMap((g) => g.ratings)).toEqual([]);
        expect(ambiguous.evidence.interfaces[0]?.holds).toHaveLength(5);
        expect(ambiguous.evidence.interfaces[0]!.holds[0]!.reason).toMatch(/\?/);
        expect(await read(prose)).toEqual(baseline);
        const unclear = await read(table + '<p>Only at 20 V input voltage.</p>');
        expect(unclear.groups.flatMap((g) => g.ratings)).toEqual([]);
        expect(
          (
            await read(
              table +
                '<section><h3>Model: PL-23B</h3><p>60W only at 20 V input voltage.</p></section>',
            )
          ).groups[0]?.ratings,
        ).toHaveLength(5);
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
    // Uniformly misreading 60 W as 600 W agrees across all presentations.
    // The printed plate contract must reject it, even with complete evidence.
    const wrong = observations.map((row) =>
      row.id === 'output_power'
        ? { ...row, result: [600, ...(row.result as unknown[]).slice(1)] }
        : row,
    );
    expect(wrong.filter((row) => row.id === 'output_power')).toHaveLength(7);
    expect(() => verifyObservations('transfer', wrong)).toThrow(/wrong result.*output_power/);
    const swapped = structuredClone(observations);
    swapped[0]!.evidence = swapped[1]!.evidence;
    expect(() => verifyObservations('transfer', swapped)).toThrow();
    recordProof(task, 'transfer', observations);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
