import { describe, expect, it } from 'vitest';
import {
  panelQuantity,
  moduleThermalRows,
  SHARED_PANEL_REVIEW,
  sharedPanelRatings,
} from '../src/pdf-module-schedule.js';
import {
  PDF_SOURCE_LAYOUT,
  type PdfLayoutItem as Item,
  type PdfSourceLayout,
} from '../src/pdf-layout-structure.js';

function family() {
  const pages = [1, 2].map((page) => {
    const items: Item[] = [];
    const layout: PdfSourceLayout = { version: PDF_SOURCE_LAYOUT, items, rules: [] };
    return {
      layout,
      put(text: string, x: number, y: number, width: number, height = 8) {
        items.push({
          text,
          x,
          y,
          width,
          height,
          ascent: 0.9,
          descent: -0.2,
          upright: true,
          font: 'test',
          location: { kind: 'pdf', page, ordinal: items.length + 1 },
        });
      },
    };
  });
  const [cover, second] = pages;
  cover.put('Test Panel / Test Panel Plus', 50, 700, 450, 18);
  cover.put('Solar Modules', 130, 665, 130, 18);
  cover.put('Test Panel (Model: EX-31)', 35, 460, 120);
  cover.put('Test Panel Plus (Model: EX-31B)', 210, 460, 145);
  second.put('Electrical Data (STC)', 120, 680, 130, 13);
  second.put('STC: Irradiance 990 W/m², Cell Temperature 22 °C, Air Mass AM = 1.5', 120, 460, 255);
  // Source item order, section order and label style are independent of
  // the positions. The low-value first row is an adjacent drawing label.
  second.put('5 V', 20, 620, 25);
  const rows = [
    ['Maximum Power Current-IMPP (A)', '4.2 A'],
    ['Open Circuit Voltage-VOC (V)', '23 V'],
    ['Power Output Tolerance-PMAX (W)', '0~+3 W'],
    ['Peak Power Watts-PMAX (Wp)', '75 W'],
    ['Maximum Power Voltage-VMPP (V)', '17.9 V'],
    ['Short Circuit Current-ISC (A)', '5.8 A'],
  ];
  rows.forEach(([label], i) => second.put(label, 120, 650 - i * 30, 150));
  rows.forEach(([, value], i) => second.put(value, 350, 650 - i * 30, 35));
  return { cover, second };
}

describe('two-page family scope', () => {
  it.each(['EX-31', 'EX-31B'])('keeps %s as guarded pending shared-table confirmation', (model) => {
    const { cover, second } = family();
    const rows = sharedPanelRatings(cover.layout, second.layout, { product_model: model });
    expect(rows.map((r) => [panelQuantity(r.label[0].text), r.value[0].text])).toEqual([
      ['imp', '4.2 A'],
      ['voc', '23 V'],
      ['pmax', '75 W'],
      ['vmp', '17.9 V'],
      ['isc', '5.8 A'],
    ]);
    expect(
      rows.every(
        (row) =>
          row.unresolved === SHARED_PANEL_REVIEW && row.identity[0].text.endsWith(model + ')'),
      ),
    ).toBe(true);
    expect(rows[2].sections.map((i) => i.text)).toContain('0~+3 W');
    expect(rows[2].identity[0].location.page).toBe(1);
    expect(rows[2].value[0].location.page).toBe(2);
    expect(rows[2].sections[1].text).toContain('990 W/m²');
  });
  it('does not infer a sibling, an order code or a scope from a second table', () => {
    const { cover, second } = family();
    expect(sharedPanelRatings(cover.layout, second.layout, { product_model: 'EX-3' })).toEqual([]);
    expect(
      sharedPanelRatings(cover.layout, second.layout, {
        product_model: 'EX-31B',
        manufacturer_part_number: 'OTHER',
      }),
    ).toEqual([]);
    second.put('EX-31 only', 300, 715, 105);
    expect(sharedPanelRatings(cover.layout, second.layout, { product_model: 'EX-31B' })).toEqual(
      [],
    );
  });
  it('rejects a second value, mixed units, a missing temperature or a shifted column', () => {
    for (const defect of ['extra', 'unit', 'condition', 'column']) {
      const { cover, second } = family();
      if (defect === 'extra') second.put('7.0 A', 280, 650, 30);
      const modified = second.layout.items.map((item) => {
        if (item.text === '4.2 A' && defect === 'unit') return { ...item, text: '4.2 V' };
        if (item.text === '4.2 A' && defect === 'column') return { ...item, x: item.x + 10 };
        if (item.text.startsWith('STC:') && defect === 'condition')
          return { ...item, text: 'STC: Irradiance 990 W/m²' };
        return item;
      });
      expect(
        sharedPanelRatings(
          cover.layout,
          { ...second.layout, items: modified },
          { product_model: 'EX-31B' },
        ),
      ).toEqual([]);
    }
  });
  it('keeps quantity, subject and symbol together', () => {
    expect(panelQuantity('Maximum Power Current (Imp):')).toBe('imp');
    expect(panelQuantity('Opt. Operating Voltage (Vmp)')).toBe('vmp');
    expect(panelQuantity('Short Circuit Current (Imp)')).toBeUndefined();
    expect(panelQuantity('Maximum Power Voltage-IMPP (A)')).toBeUndefined();
    expect(panelQuantity('Connected module Open Circuit Voltage (Voc)')).toBeUndefined();
  });

  it('retains grouped temperature rows independently without borrowing a formula or cross-column value', () => {
    const { cover, second } = family();
    second.put('Temperature ratings', 120, 400, 150, 13);
    second.put('Curves of PV module', 120, 275, 150, 13);
    const entries = [
      ['Temperature coefficient of ISC', '0.09%/°C'],
      ['Nominal Module Operating Temperature (NMOT)', '45 °C'],
      ['Temperature coefficient of PMAX', '-0.21%/°C'],
      ['Temperature coefficient of VOC', '-0.22%/°C'],
    ];
    for (const [i, [label, value]] of entries.entries()) {
      second.put(label, 120, 380 - i * 25, 155);
      second.put(value, 350, 380 - i * 25, 42);
    }
    const ratings = sharedPanelRatings(cover.layout, second.layout, { product_model: 'EX-31B' });
    const read = (items = second.layout.items) =>
      moduleThermalRows({ ...second.layout, items }, ratings);
    expect(read().map((r) => r.value[0]!.text)).toEqual(['0.09%/°C', '-0.21%/°C', '-0.22%/°C']);
    expect(
      read().every(
        (r) =>
          r.unresolved === SHARED_PANEL_REVIEW &&
          r.identity[0]!.text.endsWith('EX-31B)') &&
          r.sections[0]?.text === 'Temperature ratings',
      ),
    ).toBe(true);
    expect(
      read(second.layout.items.map((i) => (i.text === '-0.22%/°C' ? { ...i, x: i.x + 10 } : i))),
    ).toEqual([]);
    expect(
      read(
        second.layout.items.map((i) => (i.text === '-0.21%/°C' ? { ...i, text: '-0.21 V/°C' } : i)),
      ),
    ).toEqual([]);
    expect(read(second.layout.items.filter((i) => !i.text.includes('Curves')))).toEqual([]);
    second.put('0.05%/°C', 281, 380, 48);
    expect(read()).toEqual([]);
    expect(moduleThermalRows(second.layout, [])).toEqual([]);
  });
});
