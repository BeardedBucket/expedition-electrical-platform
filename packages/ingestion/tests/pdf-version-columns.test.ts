import { describe, expect, it } from 'vitest';
import {
  PDF_SOURCE_LAYOUT,
  type PdfLayoutItem,
  type PdfSourceLayout,
} from '../src/pdf-layout-structure.js';
import { isVersionedSpecification, versionColumns } from '../src/pdf-version-columns.js';
import type { PdfRule } from '../src/pdf-vector-structure.js';
import { familySection } from '../src/pdf-family-section.js';
import { surgeConditions } from '../src/pdf-layout-qualification.js';
import type { DocumentBlock } from '../src/production-contracts.js';

// Fictional PDF geometry. Each placement has its own page/item locator so
// choosing a sibling with the same magnitude is observable in the assertions.
function page() {
  const items: PdfLayoutItem[] = [],
    rules: PdfRule[] = [];
  function place(text: string, x: number, y: number, width = 20) {
    const ordinal = items.length + 1;
    const item = {
      text,
      x,
      y,
      width,
      height: 8,
      font: 'body',
      ascent: 0.8,
      descent: -0.2,
      upright: true,
      location: { kind: 'pdf' as const, page: 1, ordinal, path: '/pdf/page/1/text/' + ordinal },
    };
    items.push(item);
    return item;
  }
  function grid(edges: number[], ys: number[]) {
    for (const y of ys)
      for (const [index, x] of edges.slice(1).entries())
        rules.push({ a: [edges[index], y], b: [x, y], ink: 0.25, operator: rules.length + 1 });
  }
  const layout: PdfSourceLayout = { version: PDF_SOURCE_LAYOUT, items, rules };
  return { items, rules, place, grid, layout };
}

function versions(internalRule = false, sibling = false) {
  const { place, grid, rules, layout } = page();
  grid([10, 120, 240], [400, 380, 360, 340, 320, 300, 280, 260]);
  place('Versions', 15, 390);
  place('UV-45', 135, 390);
  place('UV-90', 205, 390);
  place('Electrical', 15, 370);
  place('Continuous Power Rating', 15, 350, 90);
  const power = place('240 Watts @ 18°C', sibling ? 125 : 155, 350, 50);
  place('Peak Power Rating (3 minutes)', 15, 330, 95);
  place('460 Watts @ 18°C', 155, 330, 50);
  place('DC Input Voltage', 15, 310);
  place('13V – 19V', 155, 310, 50);
  place('AC Output Frequency*', 15, 290);
  place('55 or 60 Hz', 155, 290, 50);
  place('Low Voltage', 15, 270);
  place('15 V or 16 V**', 155, 270, 50);
  if (internalRule)
    rules.push({ a: [180, 340], b: [180, 360], ink: 0.25, operator: rules.length + 1 });
  place('*Two separate versions available:', 270, 250);
  const note = place('105VAC at 60 Hz or 200VAC at 55 Hz', 280, 230);
  place('**User selectable on both versions.', 270, 210);
  return { layout, power, note };
}

function controller(
  change:
    | 'swap'
    | 'shift'
    | 'unit'
    | 'duplicate'
    | 'marker'
    | 'same'
    | 'single'
    | 'window'
    | 'crossing' = 'same',
) {
  const { layout, place } = page();
  const cells = [
    { left: 0, right: 90, top: 500, bottom: 470, items: [place('Parameter', 10, 480)] },
    ...[0, 1, 2, 3].map((i) => {
      const code = ['12X', '18X', '24X', '30X'][change === 'swap' ? 3 - i : i];
      return {
        left: 90 + i * 50,
        right: 140 + i * 50,
        top: 500,
        bottom: 470,
        items: [
          place('Net', 105 + i * 50, 490),
          place(change === 'duplicate' && i === 2 ? '18X' : code, 105 + i * 50, 480),
        ],
      };
    }),
    {
      left: 0,
      right: 290,
      top: 468,
      bottom: 440,
      items: [place('Electrical Parameters', 10, 450)],
    },
    { left: 0, right: 290, top: 248, bottom: 220, items: [place('Other Parameters', 10, 230)] },
  ];
  place('Voltage', 10, 430);
  if (change === 'single') place('Rated charging current', 10, 400);
  else {
    place('Rated charging', 10, 405);
    place('current', 10, 395);
  }
  place('Rated discharge', 10, 375);
  place('current', 10, 365);
  place('Max. PV open circuit', 10, 345);
  place('voltage', 10, 335);
  if (change === 'window' || change === 'crossing') {
    place('MPPT voltage range', 10, 322);
    place('(Battery voltage +3V)', 110, 326, 55);
    place('~', 165, 326, 5);
    place('38V', 130, 318);
    place('(Battery voltage +4V)', 210, 322, 35);
    place('～', 245, 322, 5);
    place('83V', change === 'crossing' ? 182 : 250, 322);
  }
  place('PV rated charge', 10, 310);
  place('power', 10, 300);
  place('Other', 10, 280);
  for (const i of [0, 1, 2, 3]) {
    place(
      10 + i + (change === 'unit' && i === 1 ? 'Ah' : 'A'),
      105 + i * 50 + (change === 'shift' && i === 1 ? 55 : 0),
      400,
    );
    place(5 + i + 'A', 105 + i * 50, 370);
    place(90 + i + 'W/12V', 105 + i * 50, 310);
    place(180 + i + 'W/24V', 105 + i * 50, 300);
  }
  for (const [i, y] of [345, 335].entries()) {
    place(i ? '49V' : '56V', 128, y);
    place(i ? '②' : '①', 148, y + 2, 4);
    place(i ? '89V' : '94V', 228, y);
    place(i ? '②' : '①', 248, y + 2, 4);
  }
  place('①', 2, 200, 4);
  place('At minimum operating environment temperature', 10, 200);
  place(change === 'marker' ? '③' : '②', 2, 190, 4);
  place('At 20 ℃ environment temperature', 10, 190);
  return { layout, cells };
}

function numbered(wrongNote = false) {
  const { place, grid, layout } = page();
  grid([0, 100, 200, 300], [450, 420, 335, 305, 275]);
  place('Table 2 Battery circuit sizing', 5, 430, 160);
  place('Model', 5, 410);
  place('No.', 5, 400);
  place('(1)', 10, 340);
  place('Rated Continuous', 108, 410, 70);
  place('DC Input', 110, 400);
  place('Current', 110, 390);
  place('(See Note 3)', 108, 380);
  place('(2)', 115, 340);
  place('Fuse size', 215, 410);
  place('(3)', 215, 340);
  place('BX-A1', 10, 315);
  const draw = place('15A', 115, 315);
  place('21A', 215, 315);
  place('BX-A2', 10, 285);
  place('26A', 115, 285);
  place('30A', 215, 285);
  place('Notes for table 2', 10, 250);
  place('3) Column ' + (wrongNote ? 3 : 2) + ' states rated continuous DC input current.', 10, 235);
  place('4) Column 3 specifies fuse rating.', 10, 210);
  return { layout, draw };
}

function direct(
  alt:
    | 'normal'
    | 'gap'
    | 'change-mode'
    | 'ambiguous'
    | 'outlet'
    | 'factor'
    | 'shutdown'
    | 'temp'
    | 'shift' = 'normal',
) {
  const { layout, place } = page();
  place('Technical Specifications', 5, 490);
  place('Model No.', 60, 470, 40);
  place('CN-12', 130, 470);
  place('CN-24', 240, 470);
  place('Output', 70, 450, 30);
  place('Output Voltage', 10, 430, 90);
  place('115 VAC ± 3%', 130, 430);
  place('230 VAC ± 3%', 240, 430);
  if (alt === 'change-mode') place('Bypass', 10, 414, 80);
  place('Continuous Output Power', 10, 404, 90);
  place(alt === 'factor' ? '(At Power Factor = 0.8)' : '(At Power Factor = 1)', 20, 396, 80);
  place('122 Watts', 130, 400);
  if (alt !== 'gap') place('220 Watts', 240, 400);
  if (alt === 'outlet') {
    place('AC Output Connections', 10, 384, 90);
    place('Outlet A', 130, 384);
    place('Outlet B', 240, 384);
  }
  place('Input', 80, 370, 20);
  place('Maximum DC Input Current', 10, 350, 90);
  place('27A', 130, 350);
  place('15A', 240, 350);
  place('DC Input Voltage Range', 10, 330, 90);
  place('10-16 VDC', 130, 330);
  place('21-31 VDC', 240, 330);
  if (alt === 'shutdown') {
    place('Protections', 10, 319, 90);
    place('High DC Input Voltage', 10, 308, 90);
    place('Shutdown', 10, 300, 90);
    place('16V ; Auto-reset: < 16V', 130, 304);
    place('32V ; Auto-reset: < 32V', 240, 304);
  }
  place('Notes:', 10, alt === 'shutdown' ? 285 : 310);
  place('1. All power ratings are specified for a resistive load at Power Factor = 1.', 10, 265);
  place(
    '2. All specifications above are at an ambient temperature of 18 ° C' +
      (alt === 'temp' ? ' / 10 °F.' : '.'),
    alt === 'shift' ? 125 : 10,
    245,
  );
  if (alt === 'ambiguous')
    place('3. All specifications above are at an ambient temperature of 28 ° C.', 10, 265);
  return layout;
}

describe('PDF version ownership and independent rating conditions', () => {
  it('retains only the corresponding shutdown threshold and refuses the inclusive endpoint', () => {
    const read = (product_model: string) =>
      versionColumns(direct('shutdown'), { product_model }).find(
        (r) => r.label[0].text === 'DC Input Voltage Range',
      );
    expect(read('CN-12')?.unresolved).toMatch(/upper endpoint/);
    expect(read('CN-12')?.sections.at(-1)?.text).toContain('16V');
    expect(read('CN-24')?.sections.at(-1)?.text).toContain('32V');
    expect(read('CN-24')?.unresolved).toBeUndefined();
  });
  it('keeps the strict surge duration on the exact model group, refusing another page or changed subject', () => {
    const blocks = [
      'Surge power ratings of TX-1/ TX-2 are 800W',
      '(200% of its rated continuous',
      'power of 400W)',
      'for < 2 sec.',
    ].map(
      (content, i) =>
        ({
          kind: 'text_block',
          content,
          locator: { kind: 'pdf', page: 2, ordinal: i + 1 },
        }) as DocumentBlock,
    );
    const models = ['TX-1', 'TX-2'];
    expect(surgeConditions(blocks, models)).toEqual(blocks);
    expect(surgeConditions(blocks, ['TX-1', 'TX-20'])).toEqual([]);
    expect(
      surgeConditions(
        blocks.map((b, i) => (i === 2 ? { ...b, content: 'Accessory:' } : b)),
        models,
      ),
    ).toEqual([]);
    expect(
      surgeConditions(
        blocks.map((b, i) => (i === 3 ? { ...b, locator: { ...b.locator, page: 3 } } : b)),
        models,
      ),
    ).toEqual([]);
  });
  it('requires a literal cover family and repeated group before selecting supply and fuse-limited outlet rows', () => {
    const cover = page(),
      body = page();
    cover.place('Power Rail', 30, 290);
    cover.place('For models', 30, 270);
    cover.place('400 / 400H', 30, 250);
    cover.place('800', 30, 230);
    body.place('Specifications', 10, 400);
    body.place('400 and 400H', 10, 380, 80);
    for (const [n, [label, value]] of [
      ['Supply voltage', 'Positive up to 16 VDC'],
      ['Maximum total current', '38 amps'],
      ['Maximum single individual', '24 amps (fuse'],
      ['outlet current', 'protected)'],
    ].entries()) {
      const l = body.place(label, 15, 360 - n * 12),
        v = body.place(value, 140, 360 - n * 12);
      Object.assign(l, { height: 6 });
      Object.assign(v, { height: 6 });
    }
    body.place('800', 10, 310);
    body.place('Supply voltage', 15, 280);
    body.place('32V', 140, 280);
    const read = (product_model: string) =>
      familySection(cover.layout, body.layout, { product_model });
    expect(read('Power Rail 400').map((r) => r.value.map((v) => v.text))).toEqual([
      ['Positive up to 16 VDC'],
      ['38 amps'],
      ['24 amps (fuse', 'protected)'],
    ]);
    expect(read('Power Rail 400H')).toHaveLength(3);
    expect(read('Power Rail 40')).toEqual([]);
    expect(read('Power Rail 800')).toEqual([]);
    expect(read('Different 400')).toEqual([]);
    cover.place('400', 30, 210);
    expect(read('Power Rail 400')).toEqual([]);
  });
  it('distinguishes a shared printed band, conditioned duty and unassigned alternatives', () => {
    const { layout, power, note } = versions();
    for (const product_model of ['UV-45', 'UV-90']) {
      const rows = versionColumns(layout, { product_model });
      expect(rows).toHaveLength(4);
      expect(rows[0].value).toEqual([power]);
      expect(rows[0].identity[0].text).toBe(product_model);
      expect(rows[1].label[0].text).toContain('3 minutes');
      expect(rows[3].unresolved).toContain('voltage and frequency');
      expect(rows[3].sections).toContain(note);
      expect(rows[0].sections).not.toContain(note);
    }
    expect(versionColumns(layout, { product_model: 'UV-4' })).toEqual([]);
    expect(versionColumns(layout, { product_model: 'UV-45', target_identifier: 'UV-90' })).toEqual(
      [],
    );
  });
  it('separates inset outer borders from internal model dividers in the original grid', () => {
    const { layout, power } = versions();
    const rule = (x: number) => ({ a: [x, 340], b: [x, 360], ink: 0.25, operator: 1 }) as PdfRule;
    const read = (...xs: number[]) =>
      versionColumns(layout, { product_model: 'UV-45' }, [], xs.map(rule)).flatMap((r) => r.value);
    expect(read(120.26, 239.74)).toContain(power);
    expect(read(120.26, 180, 239.74)).not.toContain(power);
    expect(read(232)).not.toContain(power);
    expect(versionColumns(layout, { product_model: 'UV-45' }, [], null)).toEqual([]);
  });
  it('does not borrow displaced or divided values for a second model', () => {
    for (const { layout, power } of [versions(false, true), versions(true)]) {
      const rows = versionColumns(layout, { product_model: 'UV-90' });
      expect(rows).toHaveLength(3);
      expect(rows.flatMap((r) => r.value)).not.toContain(power);
    }
  });
  it('tracks the printed header after a column move and keeps operating pairs distinct', () => {
    for (const change of ['same', 'swap', 'single'] as const) {
      const { layout, cells } = controller(change);
      const rows = versionColumns(layout, { product_model: 'Net18X' }, cells);
      expect(rows.map((r) => r.literalValue ?? r.value[0].text)).toEqual(
        change !== 'swap'
          ? ['11A', '6A', '56V', '49V', '91W/12V', '181W/24V']
          : ['12A', '7A', '94V', '89V', '92W/12V', '182W/24V'],
      );
      expect(rows[2].unresolved).toBeTruthy();
      expect(rows[3].sections.at(-1)?.text).toContain('20 ℃');
      expect(rows[4].value).toHaveLength(1);
      expect(rows[4].scopedNotes).toContain(rows[5].value[0]);
      expect(rows[5].scopedNotes).toContain(rows[4].value[0]);
      expect(rows[0].identity.map((i) => i.text)).toEqual(['Net', '18X']);
    }
  });
  it('withholds malformed columns independently from supported rows', () => {
    for (const change of ['duplicate', 'shift', 'unit', 'marker'] as const) {
      const { layout, cells } = controller(change);
      const rows = versionColumns(layout, { product_model: 'Net18X' }, cells);
      if (change === 'duplicate') expect(rows).toEqual([]);
      else {
        expect(rows.some((r) => r.value[0].text === '6A')).toBe(true);
        if (change === 'marker') expect(rows.some((r) => r.value[0].text === '49V')).toBe(false);
        else expect(rows.some((r) => r.label[0].text === 'Rated charging')).toBe(false);
      }
    }
  });
  it('keeps current separate from fuse and sibling even under a tall numbered heading', () => {
    const { layout, draw } = numbered();
    const rows = versionColumns(layout, { product_model: 'BX-A1' });
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toEqual([draw]);
    expect(rows[0].sections[0].text).toContain('Column 2');
    expect(versionColumns(numbered(true).layout, { product_model: 'BX-A1' })).toEqual([]);
  });
  it('keeps grouped battery-relative windows distinct from cold open circuit limits', () => {
    const { layout, cells } = controller('window');
    for (const [product_model, interval] of [
      ['Net18X', '(Battery voltage +3V) ~ 38V'],
      ['Net24X', '(Battery voltage +4V) ～ 83V'],
    ]) {
      const rows = versionColumns(layout, { product_model }, cells);
      const window = rows.find((r) => r.label[0].text === 'MPPT voltage range');
      expect(window?.value.map((i) => i.text).join(' ')).toBe(interval);
      expect(window?.unresolved).toContain('operating mode');
    }
    const crossed = controller('crossing');
    const rows = versionColumns(crossed.layout, { product_model: 'Net24X' }, crossed.cells);
    expect(rows.some((r) => r.label[0].text === 'MPPT voltage range')).toBe(false);
    expect(rows.some((r) => r.value[0].text === '94V')).toBe(true);
  });
  it('joins a wrapped label, keeps the owning section and attaches only applicable notes', () => {
    const rows = versionColumns(direct(), { product_model: 'CN-24' });
    expect(rows.map((r) => r.value[0].text)).toEqual([
      '230 VAC ± 3%',
      '220 Watts',
      '15A',
      '21-31 VDC',
    ]);
    expect(rows[1].label).toHaveLength(2);
    expect(rows[1].sections.map((s) => s.text).join(' ')).toContain('resistive load');
    expect(rows[2].sections[0].text).toBe('Input');
    expect(rows[2].sections.map((s) => s.text).join(' ')).not.toContain('resistive load');
    expect(rows[2].sections.at(-1)?.text).toContain('18 ° C');
  });
  it('will not inherit a different mode, missing value or duplicate global condition', () => {
    for (const change of ['gap', 'change-mode', 'ambiguous', 'temp', 'shift'] as const) {
      expect(isVersionedSpecification(direct(change))).toBe(true);
      expect(
        versionColumns(direct(change), { product_model: 'CN-24' }).some(
          (row) => row.value[0].text === '220 Watts',
        ),
      ).toBe(false);
    }
  });
  it('holds conflicting power factors independently and cites AC corroboration only for the selected column', () => {
    const target = { product_model: 'CN-24' };
    const pf = versionColumns(direct('factor'), target);
    expect(pf[1].unresolved).toContain('power factor');
    expect(pf[2].unresolved).toBeUndefined();
    const outlet = versionColumns(direct('outlet'), target);
    const scope = outlet[1].sections.map((i) => i.text);
    expect(scope).toContain('Outlet B');
    expect(scope).not.toContain('Outlet A');
    expect(scope).toContain('230 VAC ± 3%');
  });
});
