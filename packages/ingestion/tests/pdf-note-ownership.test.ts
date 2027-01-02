import { describe, expect, it } from 'vitest';
import type { PdfRatingRelationship as Row } from '../src/pdf-layout-qualification.js';
import {
  PDF_SOURCE_LAYOUT,
  type PdfLayoutItem as Item,
  type PdfSourceLayout,
} from '../src/pdf-layout-structure.js';
import {
  fusedRatingRows,
  isDeclaredStc,
  resolvePublicationNotes,
} from '../src/pdf-note-ownership.js';

function page() {
  const items: Item[] = [];
  const put = (text: string, x: number, y: number, width: number, height = 8) => {
    const ordinal = items.length + 1;
    const item: Item = {
      text,
      x,
      y,
      width,
      height,
      font: 'example',
      upright: true,
      ascent: 0.9,
      descent: -0.2,
      location: { kind: 'pdf', page: 1, ordinal, path: '/pdf/page/1/text/' + ordinal },
    };
    items.push(item);
    return item;
  };
  const layout: PdfSourceLayout = { version: PDF_SOURCE_LAYOUT, items, rules: [] };
  return { put, layout };
}

function moduleTable(model = 'Q1-200A') {
  const { put, layout } = page();
  const sections = [put('Electrical data | STC*', 10, 590, 90)];
  const identity = [put('Q1', 10, 570, 20), put('150A 200A 250A', 150, 570, 120)];
  const n = identity[1].text.split(' ').findIndex((part) => model === 'Q1-' + part);
  const rows: Row[] = [550, 510, 470].map((y, k) => {
    const label = [put(['Pmax', 'Voc', 'Efficiency'][k], 10, y, 45)];
    const values = [150, 190, 230].map((x, i) => put((k + 1) * 10 + i + ' W', x, y, 30));
    return {
      sections,
      identity,
      model,
      label,
      value: [values[n]],
      proof: 'fixture',
      explicitRatingRow: true,
    };
  });
  return { put, layout, rows };
}

describe('matching the printed owner of PDF notes', () => {
  it('retains all glyphs of a wrapped reference without borrowing an adjacent thermal reference', () => {
    const { put, layout, rows } = moduleTable();
    const ref = [
      put('* Under Standard Test Conditions (STC) of irradiance of 990 W/m', 10, 440, 145, 6),
      put('2', 155, 442, 3, 4),
      put(', spectrum AM 1.5 and cell tempera', 158, 440, 100, 6),
      put('-', 258, 440, 3, 6),
      put('ture of 26°C.', 10, 432, 39, 6),
    ];
    const sibling = put('Electrical data | NMOT*', 10, 400, 90);
    const thermal = put(
      '* Under Nominal Module Operating Temperature (NMOT), irradiance of 700 W/m², spectrum AM 1.5, ambient temperature 22°C, wind speed 2 m/s.',
      10,
      300,
      250,
      6,
    );
    const result = resolvePublicationNotes(layout, rows[0], [ref[0], ref[2], thermal]);
    expect(result.conditions).toEqual(ref);
    expect(result.declaration).toBe(
      '* Under Standard Test Conditions (STC) of irradiance of 990 W/m², spectrum AM 1.5 and cell temperature of 26°C.',
    );
    expect(isDeclaredStc(result.declaration!)).toBe(true);
    expect(result.context).toEqual([sibling, thermal]);
    expect(result.unresolved).toEqual([]);
    const extra = put('* Output valid for the first hour only.', 10, 275, 100, 6);
    expect(resolvePublicationNotes(layout, rows[0], [ref[0], thermal, extra]).unresolved).toEqual([
      extra,
    ]);
  });

  it('withholds references with missing units, incomplete text, wrong table or conflicting declarations', () => {
    const ref =
      '* Under Standard Test Conditions (STC) of irradiance of 980 W/m², spectrum AM 1.5 and cell temperature of 20°C.';
    for (const reason of [
      'missing unit',
      'incomplete',
      'wrong table',
      'conflict',
      'continuation',
    ]) {
      const { put, layout, rows } = moduleTable();
      if (reason === 'wrong table') put('Electrical data | NMOT*', 10, 450, 70);
      const note = put(
        reason === 'missing unit'
          ? ref.replace('²', '')
          : reason === 'incomplete'
            ? ref.slice(0, -5)
            : ref,
        10,
        400,
        235,
      );
      if (reason === 'conflict') put(ref.replace('980', '900'), 10, 390, 235);
      if (reason === 'continuation') put('Applies only to the first model.', 10, 390, 100);
      expect(resolvePublicationNotes(layout, rows[0], [note])).toMatchObject({
        conditions: [],
        unresolved: [note],
      });
    }
  });

  it('separates numbered sections from conditions only when the printed temperature pair agrees', () => {
    for (const f of ['68', '77']) {
      const { put, layout, rows } = moduleTable();
      const marker = put('3. SPECIFICATIONS', 10, 690, 110, 12);
      const sections = [
        put('Specifications published at 20', 10, 660, 100),
        put('o', 110, 662, 3, 6),
        put('C / ' + f, 113, 660, 25),
        put('o', 138, 662, 3, 6),
        put('F', 141, 660, 5),
      ];
      put('3.2 Electrical Specifications', 10, 640, 90);
      const res = resolvePublicationNotes(layout, { ...rows[0], sections }, [marker]);
      expect(res.unresolved).toEqual(f === '68' ? [] : [marker]);
      expect(res.declaration).toBe(
        f === '68' ? 'Specifications published at 20°C / 68°F' : undefined,
      );
    }
  });

  it('retains a model-wide wiring condition and refuses an ambiguous second marker', () => {
    const { put, layout, rows } = moduleTable();
    const identity = [put('CC1', 150, 620, 15)];
    const title = put('Models*:', 10, 620, 30);
    const note = put('* Use appropriate conductor size in accordance with XYZ.', 10, 420, 150);
    const row = { ...rows[0], identity, sections: [] };
    const simple = {
      ...layout,
      items: layout.items.filter((item) => !rows[0].sections.includes(item)),
    };
    expect(resolvePublicationNotes(simple, row, [note])).toEqual({
      conditions: [note],
      unresolved: [],
      context: [title],
    });
    const additional = put('Peak power*', 10, 405, 40);
    expect(
      resolvePublicationNotes({ ...simple, items: [...simple.items, additional] }, row, [note])
        .unresolved,
    ).toEqual([note]);
  });
});

describe('fused glyphs on a corroborated model axis', () => {
  it.each([
    ['Q1-150A', '4 A', '21 V'],
    ['Q1-200A', '5 A', '22 V'],
    ['Q1-250A', '6 A', '23 V'],
  ])(
    'recovers the ordered %s value with the original passage and locator',
    (id, current, voltage) => {
      const { put, layout, rows } = moduleTable(id);
      const original = put('Operating Current (Imp) 4 A 5 A 6 A', 10, 530, 250);
      put('Opt. Operating Voltage (Vmp)21 V', 10, 490, 165);
      put('22 V', 190, 490, 30);
      put('23 V', 230, 490, 30);
      const found = fusedRatingRows(layout, rows);
      expect(found.map((r) => r.literalValue)).toEqual([current, voltage]);
      expect(found[0].value).toEqual([original]);
      expect(found[0].literalLabel).toBe('Operating Current (Imp)');
    },
  );

  it('abstains on missing sibling, mixed units, shifted columns, changed axis and wrong model', () => {
    for (const bad of ['missing', 'mixed', 'shifted', 'reversed', 'other']) {
      const { put, layout, rows } = moduleTable(bad === 'other' ? 'Q1-999A' : undefined);
      if (bad === 'reversed') put('250A 200A 150A', 150, 545, 120);
      put('Short Circuit Current (Isc)', 10, 530, 90);
      put(
        bad === 'mixed' ? '5 A 6 V 7 A' : bad === 'missing' ? '5 A 7 A' : '5 A 6 A 7 A',
        bad === 'shifted' ? 170 : 150,
        530,
        bad === 'shifted' ? 90 : 110,
      );
      expect(fusedRatingRows(layout, rows)).toEqual([]);
    }
  });
});
