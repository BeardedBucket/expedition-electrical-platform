// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { prepareProductionIngestReview } from '../src/production-ingest-workflow.js';
import {
  artifactReference,
  buildQualifiedFactArtifact,
  type DocumentExtractionArtifact,
} from '../src/production-contracts.js';
import { PDF_RATING_SCHEDULE } from '../src/pdf-layout-qualification.js';
import { recognizeEngineeringRating } from '../src/publication-ratings.js';
import { consumerRatingMeaning } from '../src/consumer-rating-meaning.js';
import { PDF_SOURCE_LAYOUT, type PdfLayoutItem } from '../src/pdf-layout-structure.js';
import { PDF_VECTOR_STRUCTURE, type PdfRule } from '../src/pdf-vector-structure.js';
import { structuredPdfRows, STRUCTURED_RATING } from '../src/structured-rating.js';
import { commonRatings, COMMON_CELL_REVIEW } from '../src/pdf-common-ratings.js';

async function prepare(model: string, variation = '', legacy = false) {
  const text =
    '<!doctype html><html><body><main><h1>Farside</h1><table><thead><tr><th>Farside</th><th>8/200 - 110V</th><th>8/400 - 110V</th></tr></thead><tbody>' +
    '<tr><td colspan="3">INVERTER</td></tr>' +
    '<tr><td>DC Input voltage range</td><td colspan="2">8 - 12V</td></tr>' +
    '<tr><td>Cont. output power at 20°C (68°F)</td><td>175W</td><td>340W</td></tr>' +
    '<tr><td>Continuous output power at 40°C</td><td>140W</td><td>' +
    (variation === 'unit' ? '300A' : '300W') +
    '</td></tr>' +
    '<tr><td colspan="3">CHARGER</td></tr>' +
    '<tr><td>Charge current house battery (3)</td><td>6A</td><td>9A</td></tr>' +
    (variation === 'missing' ? '' : '<tr><td colspan="3">3) At 15°C only.</td></tr>') +
    '</tbody></table></main></body></html>';
  return prepareText(text, model, legacy);
}

async function prepareText(text: string, model: string, legacy = false) {
  const uri = 'https://fictional.example.test/family';
  const bytes = new TextEncoder().encode(text);
  return prepareProductionIngestReview({
    ...(legacy ? { preparation_revision: 'engineering-ingestion-contract.v23' as const } : {}),
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.column',
      manufacturer: 'Fictional',
      product_model: model,
      official_product_uri: uri,
    },
    adapter: {
      async capture() {
        return {
          status: 'success',
          issues: [],
          source: {
            requested_uri: uri,
            final_uri: uri,
            response_status: 200,
            retrieved_at: '2026-12-19T10:00:00.000Z',
            media_type: 'text/html',
            body: { text, bytes },
            content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
          },
        };
      },
    },
    policy: { max_captured_candidates: 0 },
  });
}

function item(text: string, x: number, y: number, width: number): PdfLayoutItem {
  return {
    text,
    x,
    y,
    width,
    height: 8,
    ascent: 0.8,
    descent: -0.2,
    font: 'synthetic',
    upright: true,
    location: { kind: 'pdf', page: 1, path: '/page/1/text/' + x + '-' + y },
  };
}
function frame(x: number, y: number, w: number): PdfRule[] {
  const points = [
    [x, y],
    [x + w, y],
    [x + w, y + 18],
    [x, y + 18],
    [x, y],
  ] as const;
  return points.slice(0, -1).map((a, k) => ({ a, b: points[k + 1], operator: y + x, ink: 0 }));
}
function ratings(items: PdfLayoutItem[], rules: PdfRule[], model = 'N7', cover?: PdfLayoutItem[]) {
  const target = { product_model: model };
  const layout = { version: PDF_SOURCE_LAYOUT, items, rules } as const;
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
    page_count: 1,
    blocks: [],
  };
  return structuredPdfRows(
    layout,
    rules.length ? { version: PDF_VECTOR_STRUCTURE, items, rules } : undefined,
    target,
    commonRatings(layout, target),
    (p) => (p === 1 && cover ? { ...layout, items: cover } : undefined),
    document,
  );
}

function interpretation(
  label: string,
  raw: string,
  qualifiers: string[],
  model = 'N7',
  modern = false,
  review?: string,
) {
  const source = artifactReference('source_capture', {});
  const fact = buildQualifiedFactArtifact({
    source_capture: source,
    document_extraction: artifactReference('document_extraction', {}),
    qualifier: PDF_SOURCE_LAYOUT,
    qualifier_version: PDF_RATING_SCHEDULE,
    qualification_state: 'structurally_supported',
    metadata: {
      ...(review ? { alternative_interpretations: [review] } : {}),
      source_wording: label,
      source_label: label,
      raw_value: raw,
      raw_identifier: model,
      applicability: { kind: 'exact_product', value: model },
    },
    evidence: [
      { role: 'subject', text: model, locator: item(model, 130, 340, 30).location },
      { role: 'label', text: label, locator: item(label, 10, 300, 110).location },
      {
        role: 'value',
        text: raw,
        locator: item(raw, 154, 300, 50).location,
        source_reference: source,
      },
      { role: 'context', note: STRUCTURED_RATING },
      ...qualifiers.map((text, k) => ({
        role: 'qualifier' as const,
        text,
        locator: item(text, 10, 210 - k * 20, 100).location,
      })),
    ],
  });
  const assertion = recognizeEngineeringRating(fact);
  return assertion && consumerRatingMeaning(fact, assertion, undefined, modern);
}

describe('structured rating ownership', () => {
  it('keeps a timed loss statement and a parallel limit with their explicit manual scope, never a fitted transition', async () => {
    const text =
      '<html><body><h1>North</h1><article><section><h2>Scope</h2><p>This manual covers inverter models:</p>' +
      '<ul><li>North 22</li><li>North 27</li></ul></section><section><h2>Transfer service</h2>' +
      '<p>Automatic transfer</p><p>During shore loss, the inverter transfers in less than 16 ms.</p>' +
      '<p>Parallel installation</p><p>Up to 4 inverters operate in parallel under common control.</p></section></article></body></html>';
    const p = await prepareText(text, 'North 22');
    if (p.status !== 'review_ready') throw Error(p.status);
    const claims = p.qualified_facts.filter((f) => f.qualifier_version === STRUCTURED_RATING);
    expect(claims.map((c) => c.metadata.raw_identifier)).toEqual(['North 22', 'North 22']);
    expect(claims.some((c) => String(c.metadata.raw_value).includes('less than 16 ms'))).toBe(true);
    expect(
      claims.every(
        (c) =>
          c.metadata.applicability.kind === 'unresolved' &&
          c.evidence?.some((e) => e.role === 'qualifier' && e.text?.includes('manual covers')),
      ),
    ).toBe(true);
    expect(p.proposals.map((q) => q.disposition)).toEqual(['unresolved', 'unresolved']);
    for (const denied of [
      await prepareText(
        text.replace(
          '<h2>Transfer service</h2>',
          '<h2>North 27 only</h2><h3>Transfer service</h3>',
        ),
        'North 22',
      ),
      await prepareText(text, 'North 28'),
      await prepareText(text, 'North 22', true),
    ])
      expect(denied.qualified_facts.some((f) => f.qualifier_version === STRUCTURED_RATING)).toBe(
        false,
      );
  });
  it('keeps the abbreviated current column tentative with its starred restriction and neighbor', () => {
    const family = [
      item('West Junction', 10, 340, 75),
      item('West J-42', 155, 340, 47),
      item('West J-82', 230, 340, 47),
      item('Maximum continuous load current*', 10, 320, 120),
      item('33 A', 168, 320, 26),
      item('70 A', 242, 320, 26),
      item('Peak current (for 5 s)', 10, 300, 96),
      item('45 A', 168, 300, 26),
      item('92 A', 242, 300, 26),
      item('* Forward direction only.', 10, 245, 96),
    ];
    const claims = ratings(family, [], 'WJ-42');
    expect(claims.map((c) => c.value[0].text)).toEqual(['33 A', '45 A']);
    expect(claims[0].sections.some((s) => s.text.includes('Forward direction'))).toBe(true);
    expect(claims[0].adjacent?.[0].value.text).toBe('70 A');
    expect(claims.every((c) => c.uncertainOwner && c.unresolved?.includes('West J-42'))).toBe(true);
    expect(ratings(family, [], 'WJ-48')).toEqual([]);
    expect(ratings(family.slice(0, -1), [], 'WJ-42').map((c) => c.value[0].text)).toEqual(['45 A']);
  });
  const items = [
    item('Parameter Name:', 10, 305, 60),
    item('N7', 155, 305, 18),
    item('N8', 240, 305, 18),
    item('Max. rated charging current:', 10, 285, 96),
    item('9A', 154, 285, 20),
    item('22A', 240, 285, 22),
    item('Output Voltage Range:', 10, 265, 87),
    item('11 to 16V', 185, 265, 40),
  ];
  const rules = [
    ...[300, 280].flatMap((y) => [...frame(0, y, 120), ...frame(120, y, 90), ...frame(210, y, 90)]),
    ...frame(0, 260, 120),
    ...frame(120, 260, 180),
  ];
  it('uses complete, distinct model cells or an explicitly shared cell, independently of source order', () => {
    expect(ratings([...items].reverse(), rules).map((r) => r.value[0].text)).toEqual([
      '9A',
      '11 to 16V',
    ]);
    expect(ratings(items, rules, 'N8').map((r) => r.value[0].text)).toEqual(['22A', '11 to 16V']);
    expect(ratings(items, rules, 'N9')).toEqual([]);
    expect(
      ratings(
        items.filter((i) => i.text !== '9A'),
        rules,
      ).map((r) => r.value[0].text),
    ).toEqual(['11 to 16V']);
    expect(
      ratings(
        items.map((i) => (i.text === 'N8' ? { ...i, text: 'N7' } : i)),
        rules,
      ),
    ).toEqual([]);
  });
  it('retains exact DC charger titles without borrowing a sibling, mode, or regional suffix', () => {
    const title = item('9A DC-DC Battery Charger (N7)', 10, 360, 110);
    const other = item('22A DC-DC Battery Charger (N8)', 10, 340, 110);
    const voltage = (headings: PdfLayoutItem[]) => {
      const row = ratings([...headings, ...items], rules).find((r) =>
        r.label[0].text.startsWith('Output'),
      );
      expect(row).toBeDefined();
      return interpretation(
        row!.label[0].text,
        row!.value[0].text,
        row!.sections.map((i) => i.text),
      );
    };
    expect(voltage([title, other])).toMatchObject({
      quantity: 'output_voltage_range',
      direction: 'output',
      value: { min: 11, max: 16 },
      domain: 'dc',
      mode: 'charging',
      review: 'charger_voltage',
    });
    for (const h of [
      [other],
      [title, { ...other, text: 'AC Charger (N8)' }],
      [title, other, { ...title, text: 'AC Charger (N7)' }],
    ])
      expect(voltage(h)).toBeUndefined();
    expect(
      interpretation('Output Voltage Range', '10V - 19V', [title.text], 'N7-EX'),
    ).toBeUndefined();
    expect(
      interpretation('Input Voltage Range', '10V - 19V', [title.text, 'At 20 °C only']),
    ).toBeUndefined();
  });
  it('keeps panel Isc separate from an unlimited-source maximum, conditional notes and operating voltage', () => {
    const label = 'Maximum Input Short Circuit Current:';
    const note = 'Array Isc. Maximum input voltage requirements must also be respected.';
    expect(interpretation(label, '11 A', ['3', '(3)', note])).toMatchObject({
      quantity: 'max_input_isc',
      value: 11,
      domain: 'dc',
      direction: 'input',
      mode: 'pv_input',
      review: 'panel_isc',
    });
    for (const q of [
      [],
      ['3', '(2)', note],
      ['3', '(3)', note + ' At 20 °C only.'],
      ['3', '(3)', 'Unlimited source only.'],
    ])
      expect(interpretation(label, '11 A', q)).toBeUndefined();
    expect(interpretation('Maximum Input Current', '19 A', ['3', '(3)', note])).toBeUndefined();
    expect(interpretation(label, '11 V', ['3', '(3)', note])).toBeUndefined();
  });
  it('requires independent painted span evidence and refuses a split common row', () => {
    const family = [
      item('Specifications', 10, 310, 75),
      item('N7', 160, 310, 18),
      item('N8', 260, 310, 18),
      item('Max Input Voltage:', 10, 285, 80),
      item('42 V', 200, 285, 18),
      item('Input Voltage Range:', 10, 265, 80),
      item('6 - 42 V', 190, 265, 38),
      item('Rated Charging Current:', 10, 245, 96),
      item('8 A', 200, 245, 18),
    ];
    const span = [...frame(0, 280, 120), ...frame(120, 280, 180)];
    const witnessed = ratings(family, span);
    expect(witnessed.find((r) => r.value[0].text === '42 V')?.structured).toBe(true);
    expect(witnessed.filter((r) => r.unresolved === COMMON_CELL_REVIEW)).toHaveLength(2);
    const split = ratings(family, [
      ...span,
      { a: [235, 283], b: [235, 290], operator: 1234, ink: 0 },
    ]);
    expect(split.some((r) => r.structured)).toBe(false);
    const role = item('Solar Charge Controllers with Maximum Power Point Tracking', 10, 480, 192);
    const cover = item('N7:', 10, 430, 24);
    const operating = (id: PdfLayoutItem) => {
      const row = ratings(family, [...frame(0, 260, 120), ...frame(120, 260, 180)], 'N7', [
        role,
        id,
      ]).find((r) => r.label[0].text === 'Input Voltage Range:');
      expect(row?.structured).toBe(true);
      return interpretation(
        row!.label[0].text,
        row!.value[0].text,
        row!.sections.map((i) => i.text),
      );
    };
    expect(operating(cover)).toMatchObject({
      quantity: 'input_voltage_range',
      value: { min: 6, max: 42 },
      direction: 'input',
      mode: 'charging',
      review: 'pv_input_voltage',
    });
    expect(operating({ ...cover, text: 'N8:' })).toBeUndefined();
  });
  const exact = 'Farside 8/400 - 110V',
    suffix = 'Farside 8/400-3 110V Bus';
  it('keeps repeated conditioned labels, spanning rows, modes, units and per-claim notes through ordinary HTML preparation', async () => {
    const p = await prepare(exact);
    expect(p.status).toBe('review_ready');
    if (p.status !== 'review_ready') return;
    const assertions = p.proposals.flatMap((q) => q.semantic_assertions ?? []);
    expect(
      assertions
        .filter((a) => a.target === 'electrical.continuous_power_w')
        .map((a) => [a.normalized_value, a.qualifiers.temperature_context]),
    ).toEqual(
      expect.arrayContaining([
        [340, '20 °C'],
        [300, '40 °C'],
      ]),
    );
    expect(assertions.some((a) => a.normalized_value === 175)).toBe(false);
    expect(
      assertions.find((a) => a.normalized_value === 9)?.qualifiers.source_conditions,
    ).toContain('3) At 15°C only.');
    expect(
      assertions.find((a) => a.target === 'electrical.input_voltage_v')?.normalized_value,
    ).toEqual({ min: 8, max: 12 });
    for (const variation of ['unit', 'missing']) {
      const changed = await prepare(exact, variation);
      expect(changed.status).toBe('review_ready');
      if (changed.status !== 'review_ready') continue;
      const values = changed.proposals
        .flatMap((q) => q.semantic_assertions ?? [])
        .map((a) => a.normalized_value);
      expect(values).not.toContain(variation === 'unit' ? 300 : 9);
      expect(values).toContain(340);
    }
  });
  it('does not attest an unprinted variant, a different voltage or historical coverage', async () => {
    const tentative = await prepare(suffix);
    if (tentative.status !== 'review_ready') throw Error(tentative.status);
    expect(tentative.proposals).toHaveLength(4);
    expect(tentative.proposals.every((q) => q.disposition === 'unresolved')).toBe(true);
    expect(
      tentative.qualified_facts.every((f) => f.metadata.applicability.kind === 'unresolved'),
    ).toBe(true);
    for (const p of [await prepare(suffix, '', true), await prepare('Farside 8/400 - 230V')]) {
      expect(p.qualified_facts.some((f) => f.qualifier_version === STRUCTURED_RATING)).toBe(false);
    }
  });
});

it('keeps the distribution total separate from outlet duty and earlier preparation', () => {
  const q = (label: string, raw: string, modern = true) =>
    interpretation(label, raw, ['Specifications'], 'N7', modern);
  expect(q('Maximum total current', '36 amps')).toMatchObject({
    quantity: 'maximum_total_current',
    value: 36,
    basis: 'absolute',
    review: 'aggregate_output',
  });
  expect(q('Maximum total current', '36 amps', false)).toBeUndefined();
  expect(q('Maximum single individual outlet current', '36 amps (fuse protected)')).toBeUndefined();
  expect(q('Maximum total current', '36 Ah')).toBeFalsy();
});
it('retains model group and exact temperature for an open-circuit ceiling only', () => {
  const q = (text: string, label = 'Max. PV open circuit voltage') =>
    interpretation(
      label,
      '84V',
      ['Electrical Parameters', '①', text],
      'N7',
      true,
      'Confirm the indicated group',
    );
  expect(q('At 19 ℃ environment temperature')).toMatchObject({
    quantity: 'max_input_voc',
    value: 84,
    conditions: [{ key: 'ambient_temperature_c', value: 19, unit: 'degC' }],
  });
  expect(q('At minimum operating environment temperature')).toMatchObject({
    conditions: [{ key: 'temperature_basis', value: 'minimum_operating_environment' }],
  });
  expect(q('At 19 ℃ environment temperature, model N8 only')).toBeUndefined();
  expect(q('At 19 ℃ module temperature')).toBeUndefined();
  expect(q('At 19 ℃ environment temperature', 'Max. input voltage')).toBeUndefined();
});
it('exposes only the charge nameplate under contradictory thermal ranges', () => {
  const notes = [
    'Supported Battery Type',
    'Starter battery: Gel',
    'Operating Temperature',
    '32°F to 140°F (-25°C to 60°C)',
    'Derating',
    '< 43°C: Full load;',
  ];
  const q = interpretation('Maximum Rated Charge Current', '17A', notes, 'N7', true);
  expect(q).toMatchObject({
    quantity: 'rated_charge_current',
    review: 'restricted_charge_plate',
    basis: 'rated',
    value: 17,
  });
  expect(interpretation('Maximum Rated Charge Current', '17A', notes, 'N7')).toBeUndefined();
});
