import { describe, expect, it } from 'vitest';
import {
  commonRatings,
  COMMON_CELL_REVIEW,
  PANEL_POWER_REVIEW,
} from '../src/pdf-common-ratings.js';
import { PDF_SOURCE_LAYOUT, type PdfLayoutItem } from '../src/pdf-layout-structure.js';
import type { PdfRule } from '../src/pdf-vector-structure.js';

function item(text: string, x: number, y: number, width: number, height = 8): PdfLayoutItem {
  return {
    text,
    x,
    y,
    width,
    height,
    font: 'fixture',
    ascent: 0.8,
    descent: -0.2,
    upright: true,
    location: { kind: 'pdf', page: 3, path: '/pdf/page/3/text/' + x + '-' + y },
  };
}

const sheet = [
  item('Specifications:', 10, 302, 77, 12),
  item('ZX-3', 180, 300, 40),
  item('ZX-3H', 280, 299.8, 40),
  item('ZX-30', 380, 300, 40),
  item('Max Recommended', 10, 270, 70),
  item('Panel Power:', 83, 270, 50),
  item('80', 191, 270, 10),
  item('W', 203, 270, 6),
  item('110 W', 288, 270, 24),
  item('(See detail.)', 380, 270, 40),
  item('Max Input', 10, 250, 35),
  item('Voltage:', 47, 250, 35),
  item('37', 291, 250, 10),
  item('V', 303, 250, 6),
  item('Input Voltage Range:', 10.01, 230, 80),
  item('0', 280, 230, 6),
  item('–', 288, 230, 6),
  item('37', 296, 230, 12),
  item('V', 310, 230, 8),
  item('Rated Charging Current:', 10, 210, 96),
  item('6.5 A', 290, 210, 20),
  item('Max Input Current:', 10, 190, 77),
  item('2', 86.99, 193, 3, 5),
  item('15 A', 290, 190, 20),
  item('Max Input Short Circuit Current:', 10, 170, 130),
  item('1', 140, 173, 3, 5),
  item('9 A', 290, 170, 20),
  item('(1)', 10, 145, 12, 6),
  item('Panel Isc only.', 25, 145, 65, 6),
  item('(2) Unlimited source draw only. Excludes PV input.', 10, 135, 190, 6),
];

function rows(items = sheet, model = 'ZX-3', rules: PdfRule[] = []) {
  return commonRatings({ version: PDF_SOURCE_LAYOUT, items, rules }, { product_model: model });
}
const power = (items = sheet, model = 'ZX-3') =>
  rows(items, model).find((r) => r.unresolved === PANEL_POWER_REVIEW);
const replace = (text: string, edits: Partial<PdfLayoutItem>) =>
  sheet.map((i) => (i.text === text ? { ...i, ...edits } : i));

describe('variant recommendations beside unproved common ratings', () => {
  it('retains literal evidence for a recommendation distinct from controller ratings and notes', () => {
    const reversed = [...sheet].reverse();
    expect(power(reversed)?.value.map((v) => v.text)).toEqual(['80', 'W']);
    expect(power(reversed)?.label.map((v) => v.text)).toEqual(['Max Recommended', 'Panel Power:']);
    expect(power(reversed, 'ZX-3H')?.value.map((v) => v.text)).toEqual(['110 W']);
    expect(power(reversed, 'ZX-30')).toBeUndefined();
    const centered = rows(reversed).filter((r) => r.unresolved === COMMON_CELL_REVIEW);
    expect(centered).toHaveLength(5);
    expect(
      centered.find((r) => r.label[0].text === 'Input Voltage Range:')?.value.map((i) => i.text),
    ).toEqual(['0', '–', '37', 'V']);
    expect(
      centered.find((r) => r.label[0].text === 'Max Input Current:')?.sections.map((i) => i.text),
    ).toEqual(['2', '(2) Unlimited source draw only. Excludes PV input.']);
    expect(
      centered.find((r) => r.label[0].text.includes('Short Circuit'))?.sections.map((i) => i.text),
    ).toEqual(['1', '(1)', 'Panel Isc only.']);
    expect(centered.find((r) => r.label[0].text.includes('Charging'))?.sections).toEqual([]);
  });

  it('rejects unprinted aliases, ambiguous axes, foreign units and reassignment from another model', () => {
    expect(rows(sheet, 'ZX')).toEqual([]);
    expect(
      rows(sheet, 'ZX-3', [{ a: [202, 250], b: [202, 280], operator: 7, ink: 1 }]).some(
        (r) => r.unresolved === PANEL_POWER_REVIEW,
      ),
    ).toBe(false);
    expect(rows(replace('ZX-30', { text: 'ZX-3' }))).toEqual([]);
    expect(
      commonRatings(
        { version: PDF_SOURCE_LAYOUT, items: sheet, rules: [] },
        { product_model: 'ZX-3', manufacturer_part_number: 'ZX-3H' },
      ),
    ).toEqual([]);
    for (const altered of [
      replace('W', { text: 'VA' }),
      replace('W', { x: 240 }),
      replace('80', { x: 292 }),
      replace('Max Recommended', { text: 'Rated' }),
      [...sheet, item('95 W', 182, 270, 34)],
      sheet.filter((i) => i.text !== '110 W'),
    ])
      expect(power(altered)).toBeUndefined();
  });

  it('retains independent rows when a marker loses its note or its value is not a single uninterrupted quantity', () => {
    for (const altered of [
      sheet.filter((i) => !i.text.startsWith('(2)')),
      [...sheet, item('(2) Other basis.', 10, 125, 82, 6)],
      replace('15 A', { text: '15 V' }),
      [...sheet, item('6 A', 385, 190, 15)],
    ]) {
      expect(rows(altered).some((r) => r.label[0].text === 'Max Input Current:')).toBe(false);
      expect(rows(altered).some((r) => r.label[0].text.includes('Short Circuit'))).toBe(true);
      expect(power(altered)).toBeDefined();
    }
    expect(
      rows(sheet, 'ZX-3', [{ a: [235, 180], b: [235, 260], operator: 1, ink: 1 }]).map(
        (r) => r.unresolved,
      ),
    ).toEqual([PANEL_POWER_REVIEW]);
  });
});
