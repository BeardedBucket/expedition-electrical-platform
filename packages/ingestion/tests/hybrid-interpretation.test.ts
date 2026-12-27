// @vitest-environment node
import { nominatedPassage, nominatedRowKey } from '../src/nominated-passage.js';
import { editionQuestions } from '../src/edition-questions.js';
import { it, expect } from 'vitest';
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';
import {
  prepareProductionIngestReview,
  productReviewPlan,
  previewPreparedDesign,
  prepareInterpretationRequest,
  interpretationLimits,
  type LocalInterpretation,
} from '../src/index.js';
import { proposeElectricalDesign } from '../../engineering-core/src/recommendation.js';
import { chargingPassages } from '../src/charging-passages.js';
import type { DocumentBlock } from '../src/production-contracts.js';

async function prepared(
  change?: 'reversed' | 'wrong-units' | 'starter-list',
  extra?: string,
  footer?: string[],
) {
  const source = controllerLayoutPdf(change, { extra, footer });
  const p = await prepareProductionIngestReview({
    preparation_revision: 'engineering-ingestion-contract.v24',
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.replay',
      manufacturer: 'Project Fixture, Inc.',
      product_model: change === 'starter-list' ? 'DD-130-A' : 'CONT-412',
      ...(change === 'starter-list' ? { manufacturer_part_number: 'DD-130' } : {}),
      official_product_uri: source.requested_uri,
    },
    adapter: {
      async capture() {
        return { status: 'success', issues: [], source };
      },
    },
    policy: {
      max_captured_candidates: 0,
      retention_status: 'retained',
      snapshot_store: {
        async writeSnapshot(_bytes, digest) {
          return { reference: 'snapshot://sha256/' + digest.slice(7), digest };
        },
        async readSnapshot() {
          return source.body.bytes.slice();
        },
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Missing fictional preparation');
  return p;
}
it('accepts only exact local evidence, with empty authority, and restores a single withheld review proposal through ordinary projection', async () => {
  const p = await prepared();
  const group = productReviewPlan(p).groups[0]!;
  const quantity = 'rated_charge_current';
  const fact = p.qualified_facts.find(
    (f) => f.id === group.ratings.find((r) => r.quantity === quantity)?.id,
  )!;
  const capture = fact.source_capture.digest;
  const locators = [
    ...new Set(
      fact
        .evidence!.filter((e) => ['applicability', 'label', 'value', 'qualifier'].includes(e.role))
        .map((e) => e.locator!.path!),
    ),
  ];
  const { input, digest } = prepareInterpretationRequest(p, capture, locators);
  expect(Object.keys(input).sort()).toEqual([
    'edition',
    'excerpts',
    'model',
    'part',
    'publication',
    'version',
  ]);
  expect(interpretationLimits).toMatchObject({
    attempts: 0,
    retries: 0,
    network: false,
    spend: 0,
    default_enabled: false,
  });
  const original = JSON.stringify(p);
  const suggestion = {
    model: 'CONT-412',
    quantity,
    value: 25,
    unit: 'A',
    mode: 'charging',
    basis: 'rated',
    direction: 'output',
    domain: 'dc',
    conditions: [],
    citations: locators,
  };
  const packet = (patch: object = {}): LocalInterpretation => ({
    kind: 'local-replay.v1',
    capture,
    locators,
    response: JSON.stringify({
      version: 'interpretation.v1',
      request_digest: digest,
      suggestions: [{ ...suggestion, ...patch }],
    }),
  });
  const options = { without_automatic: [quantity] };
  const fallback = previewPreparedDesign(p);
  expect(fallback.interpretation).toBeUndefined();
  const missing = previewPreparedDesign(p, [], options);
  const restored = previewPreparedDesign(p, [], { ...options, replay: packet() });
  expect(restored.interpretation).toMatchObject({
    incremental: [],
    restored: [fact.id],
    rejected: [],
  });
  expect(restored.alternatives).toEqual(fallback.alternatives);
  expect(productReviewPlan(p, { replay: packet() }).interpretation?.incremental).toEqual([]);
  const evaluate = (v: typeof fallback, amps: number) => {
    const record = v.alternatives[0]?.record;
    if (!record) throw Error('Missing projection');
    expect(record.verification_status).toBe('unverified');
    return proposeElectricalDesign({
      design: {
        schema_version: '2.0.0',
        assumptions: [],
        requirements: {
          id: 'ctrl.trigger',
          fixed_house_voltage_v: 12,
          storage: { required: false },
          loads: [],
          charging_sources: [
            { id: 'roof', kind: 'solar', domain: { kind: 'pv_dc' }, required_output_power_w: 50 },
          ],
        },
      },
      equipment: [{ id: 'unit', record }],
      fixed: {},
      role_operations: {
        solar_charge_control: {
          conditions: [],
          mode: 'charging',
          current_a: amps,
          required_rating_checks: ['rated_charging_current', 'charge_operating_envelope'],
        },
      },
    }).alternatives[0]!.checks;
  };
  const gate = 'solar_charge_control.rated_charging_current';
  const rule = (v: typeof fallback, n: number) => evaluate(v, n).find((c) => c.id === gate)?.truth;
  for (const preview of [restored, missing])
    expect(
      evaluate(preview, 26).find((c) => c.id === 'solar_charge_control.operating_envelope'),
    ).toMatchObject({ truth: 'UNKNOWN', cause: 'SOURCE_NOT_ESTABLISHED' });
  expect(rule(missing, 26)).toBe('UNKNOWN');
  expect(rule(restored, 25)).toBe('YES');
  expect(rule(restored, 26)).toBe('NO');
  expect(rule(previewPreparedDesign(p, [quantity], { replay: packet() }), 26)).toBe('UNKNOWN');
  for (const patch of [
    { model: 'CONT-413' },
    { value: 35 },
    { quantity: 'interrupt_rating' },
    { unit: 'Ah' },
    { conditions: [{ key: 'ambient', value: 25, unit: 'degC' }] },
    { citations: [] },
    { approval: true },
  ]) {
    const denied = productReviewPlan(p, { ...options, replay: packet(patch) });
    expect(denied.interpretation?.accepted).toEqual([]);
    expect(denied.groups).toEqual(missing.groups);
  }
  const originalPacket = packet();
  const body = JSON.parse(originalPacket.response);
  for (const response of [
    JSON.stringify({ ...body, suggestions: [...body.suggestions, ...body.suggestions] }),
    JSON.stringify({ ...body, request_digest: 'another' }),
    originalPacket.response.replace('{', '{"version":"prior",'),
    originalPacket.response + ' '.repeat(32768),
  ]) {
    const refused = productReviewPlan(p, { replay: { ...originalPacket, response } });
    expect(refused.groups).toEqual(fallback.groups);
    expect(refused.interpretation?.accepted).toEqual([]);
    expect(refused.interpretation?.leads).toEqual([]);
  }
  const stale = await prepared('reversed');
  expect(productReviewPlan(stale, { replay: packet() }).interpretation?.accepted).toEqual([]);
  expect(productReviewPlan(p, { replay: { ...packet(), response: '{}' } }).groups).toEqual(
    fallback.groups,
  );
  expect(() => prepareInterpretationRequest(p, capture, ['/missing'])).toThrow();
  expect(JSON.stringify(p)).toBe(original);
});
function instructions(
  lines: string[],
  role: 'charger' | 'battery' | 'solar_charge_controller',
  model = 'KC-50',
) {
  const blocks: DocumentBlock[] = lines.map((content, i) => ({
    id: 'printed.' + i,
    kind: 'text_block',
    locator: { path: '/pdf/page/1/text/' + i, kind: 'pdf', page: 1 },
    content,
  }));
  const evidence = [{ text: 'KC-50', locator: '/pdf/page/1/text/1' }];
  return chargingPassages(blocks, { role, identity_evidence: evidence, evidence }, model);
}
it('binds an explicitly scoped controller without borrowing a sibling, incomplete dwell or contradictory timing', () => {
  const chapter = 'Working Logic for KC-50';
  const line =
    'Smart DC Alternator (IGN connection required): The starter battery begins charging the auxiliary battery when its voltage reaches 14V for 9s and stops charging when the voltage drops to 12.2V.';
  expect(instructions([chapter, line], 'charger').map((a) => a.meaning.value)).toEqual([14, 12.2]);
  expect(instructions([chapter.replace('50', '51'), line], 'charger')).toEqual([]);
  expect(instructions([chapter, chapter.replace('50', '51'), line], 'charger')).toEqual([]);
  expect(instructions([chapter, line.replace('for 9s', '')], 'charger')).toEqual([]);
  const conflict = instructions([chapter, line, line.replace('9s', '11s')], 'charger');
  expect(conflict.filter((c) => c.conflict).map((c) => c.meaning.quantity)).toEqual([
    'charger_start_voltage',
    'charger_start_voltage',
  ]);
});
it('retains the strict charging divisor independently of float and refuses a different rate relation', () => {
  const cycle = [
    'Charging',
    'Cycle Applications: Apply constant voltage charge at 3.4 VPC - 3.5 VPC (13.6 to 14 volts for 12V Monobloc) at 19°C.',
  ];
  const relation = 'The initial charging current should be set below C/5 A.';
  const id = ['Model name:', 'KC-50'];
  const rows = instructions([...cycle, relation, ...id], 'battery');
  expect(rows.map((a) => a.meaning.value)).toEqual([{ min: 13.6, max: 14 }, 5]);
  expect(
    instructions([...cycle, relation.replace('below', 'at most'), ...id], 'battery'),
  ).toHaveLength(1);
  expect(instructions([...cycle, relation, ...id], 'battery', 'KC-500')).toHaveLength(0);
  expect(instructions(['Float', ...cycle, relation, ...id], 'battery')).toHaveLength(0);
});
it('preserves program alternatives and their restrictions, and rejects changed model or conflicting instruction', () => {
  const passage =
    'Your KC-50 controller is supplied set to the "SEALED" charging profile. The "FLOODED" setting includes equalization charging. To change your KC-50 controller to the "FLOODED" setting, install the supplied jumper. For sealed batteries, do not install the jumper.';
  const parse = (s: string) => instructions([s], 'solar_charge_controller');
  expect(parse(passage).map((c) => c.meaning.value)).toEqual(['flooded', 'sealed']);
  expect(parse(passage.replace('KC-50', 'KC-5'))).toEqual([]);
  expect(parse(passage.replace('includes', 'excludes'))).toEqual([]);
  expect(parse(passage.replace('install the supplied', 'do not install the supplied'))).toEqual([]);
});

it('shows an independently nominated starter row and variant neighbours without projecting it or borrowing auxiliary scope', async () => {
  const p = await prepared('starter-list');
  const doc = p.document_extractions[0]!;
  const capture = doc.source_capture.digest;
  const locators = doc.blocks.flatMap((b) =>
    b.kind === 'text_block' &&
    [
      'DD-130',
      'DD-170',
      'Supported Battery Type',
      'Starter battery: AGM',
      'Auxiliary battery: Gel',
    ].includes(b.content ?? '')
      ? [b.locator.path!]
      : [],
  );
  const { input, digest } = prepareInterpretationRequest(p, capture, locators);
  const lead = {
    quantity: 'starter_battery_type',
    model: input.model,
    value: 'agm',
    unit: 'text',
    mode: 'charging',
    basis: 'descriptive',
    domain: 'dc',
    direction: 'input',
    conditions: [],
    citations: locators,
  };
  const preview = (change: object = {}) =>
    previewPreparedDesign(p, [], {
      replay: {
        kind: 'local-replay.v1',
        capture,
        locators,
        response: JSON.stringify({
          version: 'interpretation.v1',
          request_digest: digest,
          suggestions: [{ ...lead, ...change }],
        }),
      },
    });
  const original = previewPreparedDesign(p);
  const offered = preview();
  expect(offered.interpretation?.leads).toHaveLength(1);
  expect(offered.evidence.pending_meanings.at(-1)).toMatchObject({
    value: 'agm',
    projected: false,
    evidence: expect.arrayContaining([expect.objectContaining({ text: 'DD-170' })]),
  });
  expect(offered.alternatives).toEqual(original.alternatives);
  for (const change of [
    { value: 'gel' },
    { citations: locators.slice(1) },
    { model: 'DD-170' },
    { conditions: [{ key: 'mode', value: 'all', unit: 'text' }] },
  ])
    expect(preview(change).interpretation?.leads).toEqual([]);
});

it('grounds a missed model-specific range in original source text without trusting the nominee or a prior rating', async () => {
  const text = 'CONT-412 Operating ambient temperature: -8 degC to +33 degC';
  const p = await prepared('reversed', text);
  const make = (prep: typeof p, patch = {}, duplicate = false) => {
    const doc = prep.document_extractions[0]!,
      capture = doc.source_capture.digest;
    const locator = doc.blocks.find(
      (b) => b.kind === 'text_block' && b.content?.includes('ambient temperature:'),
    )!.locator.path!;
    const locators = [locator],
      { digest } = prepareInterpretationRequest(prep, capture, locators);
    const assertion = {
      model: 'CONT-412',
      quantity: 'ambient_temperature_range',
      value: { max: 33, min: -8 },
      unit: 'degC',
      domain: 'none',
      mode: 'all',
      basis: 'operating',
      direction: 'none',
      conditions: [],
      citations: locators,
      ...patch,
    };
    const response = JSON.stringify({
      version: 'interpretation.v1',
      request_digest: digest,
      suggestions: duplicate ? [assertion, assertion] : [assertion],
    });
    return { kind: 'local-replay.v1' as const, capture, locators, response };
  };
  const base = previewPreparedDesign(p),
    replay = make(p);
  const withPassage = previewPreparedDesign(p, [], { replay });
  expect(withPassage.interpretation?.incremental).toHaveLength(1);
  const row = withPassage.groups[0]!.ratings.at(-1)!;
  expect(row.quantity).toBe('ambient_temperature_range');
  expect(row.evidence).toContainEqual({ text, locator: replay.locators[0] });
  expect(base.groups[0]!.ratings.some((r) => r.quantity === row.quantity)).toBe(false);
  expect(withPassage.alternatives[0]?.record?.verification_status).toBe('unverified');
  expect(previewPreparedDesign(p, [row.quantity], { replay }).alternatives[0]?.record).toEqual(
    base.alternatives[0]?.record,
  );
  for (const patch of [
    { domain: 'dc' },
    { unit: 'degF' },
    { basis: 'continuous' },
    { mode: 'charging' },
    { model: 'CONT-413' },
    { value: { min: -8, max: 34 } },
    { conditions: [{ key: 'assumed', value: 1, unit: 'text' }] },
    { citations: [] },
  ]) {
    const denied = productReviewPlan(p, { replay: make(p, patch) });
    expect(denied.interpretation?.accepted).toEqual([]);
    expect(denied.groups).toEqual(base.groups);
  }
  expect(productReviewPlan(p, { replay: make(p, {}, true) }).interpretation?.accepted).toEqual([]);
  for (const line of [
    text.replace('412', '413'),
    text + ' at half load',
    text.replace('33 degC', '33 degF'),
    text.replace('-8', '38'),
  ]) {
    const altered = await prepared('reversed', line);
    expect(productReviewPlan(altered, { replay: make(altered) }).interpretation?.accepted).toEqual(
      [],
    );
    expect(productReviewPlan(altered, { replay }).interpretation?.accepted).toEqual([]);
  }
  // An empty automatic interpretation list still has original identity,
  // extraction and publication witnesses. No compiled rating is necessary.
  const none = { ...p, proposals: [] };
  expect(productReviewPlan(none).groups).toEqual([]);
  expect(productReviewPlan(none, { replay }).interpretation?.incremental).toHaveLength(1);
});

it('binds paired scales and shared environmental sections without borrowing another model or dropping a competing condition', () => {
  const probe = (lines: string[], ids: number[], roles: number[]) => {
    const blocks: DocumentBlock[] = lines.map((content, i) => ({
      id: 'b' + i,
      content,
      kind: 'text_block',
      locator: { kind: 'pdf', page: 9, path: '/pdf/page/9/text/' + i },
    }));
    return nominatedPassage(
      blocks,
      'BQ-8',
      null,
      ids.map((i) => blocks[i]!.locator.path!),
      blocks.find((b) => b.content === 'BQ-8')!.locator.path!,
      roles.map((i) => ({ role: 'value', text: lines[i]!, locator: blocks[i]!.locator })),
    );
  };
  const schedule = [
    'BQ-8',
    '60A',
    'Operating temperature range',
    'Charge',
    '41°F (5°C) to 104°F (40°C)',
    'Discharge',
    '-22°F (-30°C) to 122°F (50°C)',
    'Housing',
  ];
  const ids = [0, 2, 3, 4, 5, 6];
  expect(probe(schedule, ids, [1])?.meaning).toMatchObject({
    quantity: 'discharge_temperature_range',
    value: { min: -30, max: 50 },
    conditions: [],
  });
  const labelled = [0, ...ids.map((i) => i + 1)];
  expect(probe(['Model Name:', ...schedule], labelled, [2])?.evidence.map((e) => e.text)).toContain(
    'Model Name:',
  );
  const same = ['Model Name:', ...schedule];
  const full = probe(same, labelled, [2])!;
  const short = probe(same, labelled.slice(1), [2])!;
  expect(full.evidence).not.toEqual(short.evidence);
  const key = nominatedRowKey('capture', 'BQ-8', full);
  expect(nominatedRowKey('capture', 'BQ-8', short)).toBe(key);
  expect(nominatedRowKey('other', 'BQ-8', short)).not.toBe(key);
  expect(nominatedRowKey('capture', 'BQ-9', short)).not.toBe(key);
  expect(nominatedRowKey('capture', 'BQ-8', { ...short, locator: '/pdf/page/9/text/99' })).not.toBe(
    key,
  );
  expect(
    nominatedRowKey('capture', 'BQ-8', {
      ...short,
      meaning: { ...short.meaning, mode: 'charging' },
    }),
  ).not.toBe(key);
  for (const label of ['For other models:', 'Model BQ-9:', 'Use only below 30°C'])
    expect(probe([label, ...schedule], labelled, [2])).toBeUndefined();
  for (const lost of ids)
    expect(
      probe(
        schedule,
        ids.filter((i) => i !== lost),
        [1],
      ),
    ).toBeUndefined();
  for (const [i, change] of [
    [4, '50°F (5°C) to 104°F (40°C)'],
    [6, '-22°F (-30°C) to 122°F (50°C) at half load'],
    [3, 'BQ-9 charge'],
    [5, 'Discharge*'],
  ] as const) {
    const altered = schedule.slice();
    altered[i] = change;
    expect(probe(altered, ids, [1])).toBeUndefined();
  }
  expect(probe([...schedule, 'Discharge temperature: -10°C to 40°C'], ids, [1])).toBeUndefined();
  expect(probe([...schedule, 'Do not discharge above 40°C'], ids, [1])).toBeUndefined();
  const shared = [
    'Versions',
    'BQ-9',
    'BQ-8',
    'Electrical',
    'Environmental specifications',
    'Ambient operating',
    'Temp: -30°C to 70°C',
    'Storage',
  ];
  const citations = [0, 1, 2, 4, 5, 6];
  expect(probe(shared, citations, [1, 2])?.meaning.value).toEqual({ min: -30, max: 70 });
  expect(probe(shared, citations, [2])).toBeUndefined();
  expect(
    probe(
      shared,
      citations.filter((i) => i !== 1),
      [1, 2],
    ),
  ).toBeUndefined();
  expect(
    probe([...shared, 'Operating ambient temperature: -30°C to 40°C'], citations, [1, 2]),
  ).toBeUndefined();
  expect(probe([...shared, 'Ambient limited to 30°C'], citations, [1, 2])).toBeUndefined();
  expect(probe([...shared, 'Ambient Temperature (˚C)'], citations, [1, 2])?.meaning.value).toEqual({
    min: -30,
    max: 70,
  });
  expect(probe([...shared, 'Ambient: 35˚C maximum'], citations, [1, 2])).toBeUndefined();
});

it('shows split revision witnesses together without assigning an edition, trusting a drawing code or borrowing a different capture', async () => {
  const parts = ['Z51MN03', '9', 'Rev0', '1'];
  const job = await prepared('reversed', undefined, parts);
  const snapshot = structuredClone(job.bridge.publications);
  const issues = editionQuestions(job);
  expect(issues).toHaveLength(1);
  expect(issues[0]!.passages.map((x) => x.text)).toEqual(parts);
  expect(new Set(issues[0]!.passages.map((x) => x.locator)).size).toBe(4);
  expect(issues[0]!.passages.every((x) => x.content_digest === snapshot![0]!.content_digest)).toBe(
    true,
  );
  expect(job.bridge.publications).toEqual(snapshot);
  expect(editionQuestions(await prepared('reversed', undefined, ['Z51MN039']))).toEqual([]);
});
