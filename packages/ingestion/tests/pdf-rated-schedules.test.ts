import { describe, expect, it } from 'vitest';
import { capacityDefinition, ratedSchedules } from '../src/pdf-rated-schedules.js';
import { artifactReference, type DocumentExtractionArtifact } from '../src/production-contracts.js';
import {
  PDF_SOURCE_LAYOUT,
  type PdfLayoutItem,
  type PdfSourceLayout,
} from '../src/pdf-layout-structure.js';
import type { PdfRule } from '../src/pdf-vector-structure.js';

function item(text: string, x: number, y: number, width: number, height = 8): PdfLayoutItem {
  return {
    text,
    x,
    y,
    width,
    height,
    font: 'f1',
    ascent: 0.8,
    descent: -0.2,
    upright: true,
    location: { kind: 'pdf', page: 1, path: '/text/' + x + '-' + y },
  };
}

function layout(items: PdfLayoutItem[], rules: PdfRule[] = []): PdfSourceLayout {
  return { version: PDF_SOURCE_LAYOUT, items, rules };
}

function divider(x: number, top = 420, bottom = 300): PdfRule {
  return { a: [x, top], b: [x, bottom], operator: x, ink: 0.2 };
}

function card() {
  return [
    item('Product Z4', 30, 450, 105, 14),
    item('Model', 39, 410, 27),
    item('ZX-42', 75, 410, 30),
    item('Battery', 35, 395, 31),
    item('Gel', 75, 395, 27),
    item('Voltage', 35, 380, 31),
    item('9', 75, 380, 5),
    item('Capacity', 30, 365, 36),
    item('80 Ah at 12 hours', 75, 365, 87),
    item('Discharge profile', 30, 335, 100, 14),
    item('2 Hr', 35, 315, 22),
    item('68 Ah', 75, 315, 31),
  ];
}

const identity = { product_model: 'Z4', manufacturer_part_number: 'ZX-42' };

const definition =
  'The amount of amp-hours (Ah) a battery can deliver when discharged at a constant rate at 19 C to 1.6 V per cell.';
function performance(
  items: PdfLayoutItem[],
  lines = ['D.', 'Reserve minutes.', 'E.', definition, 'Test maximum only.', 'F.'],
) {
  const table = layout([...card(), ...items]);
  const [rating] = ratedSchedules(table, identity);
  const document: DocumentExtractionArtifact = {
    artifact_kind: 'document_extraction',
    schema_version: '1.0',
    id: 'fixture',
    source_capture: artifactReference('source_capture', {}),
    source_acquisition: artifactReference('source_acquisition', {}),
    status: 'extracted',
    capability_state: 'automatic_extraction_available',
    remediation_state: 'none_required',
    extractor: 'fixture',
    extractor_version: '1',
    page_count: 2,
    blocks: lines.map((content, index) => ({
      id: 'note' + index,
      kind: 'text_block',
      content,
      locator: { kind: 'pdf', page: 2, ordinal: index + 1, path: '/page/2/text/' + (index + 1) },
    })),
  };
  return capacityDefinition(rating, table, document);
}
const schedule = [
  item('Capacity', 10, 255, 36),
  item('D', 48, 257, 4, 4),
  item('Minutes', 54, 255, 36),
  item('Capacity', 100, 255, 36),
  item('E', 138, 257, 4, 4),
  item('AMP-HOURS', 146, 255, 78),
  item('(Ah)', 225, 255, 26),
  item('6-Hr', 158, 240, 20),
  item('12-Hr', 210, 240, 24),
  item('24-Hr', 265, 240, 24),
  item('75', 162, 225, 12),
  item('80', 214, 225, 12),
  item('86', 269, 225, 12),
];

describe('capacity card and cross-page test definition', () => {
  it('binds the corresponding unit, hour column, printed quantity and complete footnote only', () => {
    const bound = performance(schedule);
    expect(bound?.evidence.map((part) => part.content)).toEqual([
      'Capacity',
      'E',
      'AMP-HOURS',
      '(Ah)',
      '12-Hr',
      '80',
      'E.',
      definition,
      'Test maximum only.',
    ]);
    expect(bound?.evidence.slice(-3).map((part) => part.locator.path)).toEqual([
      '/page/2/text/3',
      '/page/2/text/4',
      '/page/2/text/5',
    ]);
  });
  it('withholds an inconsistent quantity, a different rate, or absent, ambiguous or truncated definition', () => {
    for (const candidate of [
      performance(schedule.map((i) => (i.text === '80' ? { ...i, text: '81' } : i))),
      performance(schedule.map((i) => (i.text === '12-Hr' ? { ...i, text: '10-Hr' } : i))),
      performance(schedule.map((i) => (i.text === '12-Hr' ? { ...i, upright: false } : i))),
      performance(schedule.filter((i) => i.text !== '80')),
      performance([...schedule, item('12-Hr', 180, 240, 24)]),
      performance(schedule, ['D.', definition, 'F.']),
      performance(schedule, ['E.', definition, 'E.', definition, 'F.']),
      performance(schedule, ['E.', definition]),
      performance(schedule, ['E.', 'The number of minutes at a specified load.', 'F.']),
    ])
      expect(candidate).toMatchObject({ evidence: [], question: expect.any(String) });
  });
});

describe('compact rated capacity summary', () => {
  it('keeps the hour rate, heading and order code, without borrowing unitless voltage or another schedule', () => {
    const [fact, other] = ratedSchedules(layout(card().reverse()), identity);
    expect(other).toBeUndefined();
    expect(fact.orderCode).toBe('ZX-42');
    expect(fact.identity.map((i) => i.text)).toEqual(['Product Z4', 'ZX-42']);
    expect(fact.sections.map((i) => i.text)).toEqual(['Battery', 'Gel']);
    expect(fact.value[0]).toMatchObject({
      text: '80 Ah at 12 hours',
      location: { path: '/text/75-365' },
    });
  });

  it('rejects sibling, disconnected, displaced and wrong-dimension readings', () => {
    for (const candidate of [
      { ...identity, product_model: 'Z42' },
      { ...identity, manufacturer_part_number: 'ZX-4' },
    ])
      expect(ratedSchedules(layout(card()), candidate)).toEqual([]);
    for (const replacement of [{ text: '80 A at 12 hours' }, { x: 152 }, { y: 339 }])
      expect(
        ratedSchedules(
          layout(card().map((i) => (i.text.startsWith('80') ? { ...i, ...replacement } : i))),
          identity,
        ),
      ).toEqual([]);
    expect(
      ratedSchedules(layout([...card(), item('Other variant', 10, 372, 50, 12)]), identity),
    ).toEqual([]);
    expect(
      ratedSchedules(
        layout([...card(), item('Capacity', 30, 350, 36), item('75 Ah @ 12h', 75, 350, 62)]),
        identity,
      ),
    ).toEqual([]);
  });
  it('requires a direct battery description and upright subject, rating and qualifiers', () => {
    for (const [name, change] of [
      ['Battery', { text: 'Battery charger' }],
      ['Gel', { text: 'Gel charger' }],
      ['Gel', { text: 'Gel / Charger' }],
      ['Product Z4', { upright: false }],
      ['ZX-42', { upright: false }],
      ['Gel', { upright: false }],
      ['80 Ah at 12 hours', { upright: false }],
      ['Voltage', { text: 'Product type' }],
    ] as const)
      expect(
        ratedSchedules(
          layout(card().map((i) => (i.text === name ? { ...i, ...change } : i))),
          identity,
        ),
      ).toEqual([]);
    const [withTemperature] = ratedSchedules(
      layout([...card(), item('Test temperature', 7, 350, 59), item('15 C', 75, 350, 29)]),
      identity,
    );
    expect(withTemperature.sections.map((i) => i.text)).toEqual([
      'Battery',
      'Gel',
      'Test temperature',
      '15 C',
    ]);
  });
});

// Fictional, two input types by two output groups. One model header contains
// two complete identifiers in one item. The row split may differ from the
// model split. Deliberately unrelated model digits cannot encode voltage.
function grouped(): PdfSourceLayout {
  return layout(
    [
      item('Model', 10, 410, 28),
      item('K7G K7J', 125, 410, 78),
      item('K8G', 225, 410, 32),
      item('K8J', 265, 410, 32),
      item('DC voltage', 45, 390, 50),
      item('17 V', 125, 390, 25),
      item('9 V', 225, 390, 25),
      item('Rated current', 45, 370, 64),
      item('4A', 125, 370, 21),
      item('2A', 225, 370, 21),
      item('Rated power', 45, 350, 60),
      item('68W', 125, 350, 21),
      item('18W', 225, 350, 21),
      item('Output', 10, 320, 28),
      item('Voltage range', 45, 280, 64),
      item('J:20 ~ 29VDC', 125, 280, 80),
      item('G:9 ~ 15VDC', 225, 280, 70),
      item('Input', 10, 260, 28),
      item('DC current (Typ.)', 45, 260, 70),
      item('7A/12V', 125, 260, 32),
      item('3A/24V', 165, 260, 32),
      item('2A/12V', 225, 260, 32),
      item('1A/24V', 265, 260, 32),
    ],
    [divider(120), divider(220)],
  );
}
const inspect = (data: PdfSourceLayout, product_model = 'K7J') =>
  ratedSchedules(data, { product_model });
const values = (data: PdfSourceLayout, model?: string) =>
  inspect(data, model).map((r) => r.value[0].text);
const change = (text: string, edits: Partial<PdfLayoutItem>) => {
  const data = grouped();
  return { ...data, items: data.items.map((i) => (i.text === text ? { ...i, ...edits } : i)) };
};

describe('two independent printed rating axes', () => {
  it('binds the full code to a ruled output and a corroborated type-specific input, regardless of extraction order', () => {
    const original = grouped();
    const reverse = { ...original, items: [...original.items].reverse() };
    expect(values(reverse)).toEqual(['J:20 ~ 29VDC', '17 V', '4A', '68W']);
    expect(values(reverse, 'K7G')).toEqual(['G:9 ~ 15VDC', '17 V', '4A', '68W']);
    expect(values(reverse, 'K8J')).toEqual(['J:20 ~ 29VDC', '9 V', '2A', '18W']);
    expect(values(reverse, 'K8G')).toEqual(['G:9 ~ 15VDC', '9 V', '2A', '18W']);
    expect(inspect(reverse)[0].sections.map((i) => i.text)).toEqual([
      'Input',
      'DC current (Typ.)',
      '3A/24V',
    ]);
    expect(inspect(reverse)[1].identity[0].text).toBe('K7G K7J');
    expect(values(reverse, 'K7')).toEqual([]);
  });

  it('rejects a broken axis instead of picking another variant by distance, order or similarity', () => {
    expect(values({ ...grouped(), rules: [divider(120)] })).toEqual([]);
    expect(values(change('K7G K7J', { width: 97 }))).toEqual([]);
    expect(values(change('K7G K7J', { text: 'K7J K7G' }))).toEqual([]);
    expect(values(change('K8G', { text: 'K7G' }))).toEqual([]);
    expect(values(change('3A/24V', { text: '3A/12V' }))).toEqual([]);
    expect(values(change('3A/24V', { x: 142 }))).toEqual([]);
    expect(values(change('3A/24V', { upright: false }))).toEqual([]);
    expect(values(change('K7G K7J', { upright: false }))).toEqual([]);
    expect(values(change('J:20 ~ 29VDC', { x: 150 }))).toEqual([]);
    expect(values(change('Input', { upright: false }))).toEqual([]);
    expect(values(change('J:20 ~ 29VDC', { text: 'J:10 ~ 29VDC' }))).toEqual([]);
    expect(values(change('Output', { text: 'Load' }))).toEqual([]);
  });

  it('withholds a displaced, conflicting, substituted or split rating independently', () => {
    const data = grouped();
    for (const modified of [
      change('68W', { x: 225 }),
      change('68W', { upright: false }),
      {
        ...data,
        items: data.items
          .filter((i) => i.text !== '68W')
          .map((i) => (i.text === '18W' ? { ...i, x: 125 } : i)),
      },
      change('68W', { text: '68 VA' }),
      change('Rated power', { text: 'Peak power' }),
      { ...data, items: [...data.items, item('71W', 170, 350, 23)] },
      { ...data, items: [...data.items, item('peak', 100, 350, 15)] },
      { ...data, rules: [...data.rules, divider(160, 365, 340)] },
    ])
      expect(values(modified)).toEqual(['J:20 ~ 29VDC', '17 V', '4A']);
    const altered = {
      ...data,
      items: [...data.items, item('22W', 265, 350, 21)],
      rules: [...data.rules, divider(260, 365, 340)],
    };
    expect(values(altered, 'K8G').at(-1)).toBe('18W');
    expect(values(altered, 'K8J').at(-1)).toBe('22W');
  });
});
