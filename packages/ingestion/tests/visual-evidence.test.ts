// @vitest-environment node
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';
import {
  recordProof,
  verifyObservations,
  type Observation,
} from '../../../scripts/architecture-proof.js';
import { beforeAll, it, expect } from 'vitest';
import { restrictionFailure } from '../src/rendered-dependencies.js';
import { artwork, visualManual, visualNominations } from './fixtures/visual-publication.js';
import {
  artifactDigest,
  corroborateTable,
  matchesRenderedSupport,
  currentPublicationInventory,
  prepareProductionIngestReview,
  expectedPublications,
  documentReplay,
  productReviewPlan,
  visualPage,
  validateVisualHistory,
  type VisualEvent,
  type DiscoveryFinding,
  type DiscoveryPacket,
  type ProductionIngestWorkflowResult,
} from '../src/index.js';

async function prepare(rotate = 0, source = visualManual(rotate)) {
  const p = await prepareProductionIngestReview({
    preparation_revision: 'engineering-ingestion-contract.v24',
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.visual',
      manufacturer: 'Project Fixture, Inc.',
      product_model: 'CONT-412',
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
        async writeSnapshot(_, digest) {
          return { reference: 'snapshot://sha256/' + digest.slice(7), digest };
        },
        async readSnapshot() {
          return source.body.bytes.slice();
        },
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Missing fixture');
  return p;
}
let p: Awaited<ReturnType<typeof prepare>>;
let cap: string;
beforeAll(async () => {
  p = await prepare();
  cap = expectedPublications(p)[0]!.binding.source;
});
function testView(
  rows: DiscoveryFinding[],
  prep: ProductionIngestWorkflowResult = p,
  capture = cap,
) {
  const plan = expectedPublications(prep).find((x) => x.binding.source === capture)!;
  const reply: DiscoveryPacket = {
    id: plan.sections[0]!.id,
    coverage: 'complete',
    omissions: [],
    revision: 0,
    previous: null,
    findings: rows,
  };
  const input = documentReplay(prep, [reply]);
  const result = productReviewPlan(prep, { replay: input });
  return { input, reply, result, items: result.interpretation!.visuals! };
}
it('rejects unverifiable geometry, hidden context, sibling and missing publication bytes', async () => {
  for (const mutate of [
    (f: DiscoveryFinding) => {
      f.visual!.regions = [];
    },
    (f: DiscoveryFinding) => {
      f.visual!.regions = f.visual!.regions.slice(0, 1);
    },
    (f: DiscoveryFinding) => {
      f.visual!.regions[0]!.page = 88;
    },
    (f: DiscoveryFinding) => {
      f.visual!.regions[1]!.box = [0, 0, 0, 1];
    },
    (f: DiscoveryFinding) => {
      f.visual!.regions[1]!.box = [0.99, 0, 0.1, 0.1];
    },
    (f: DiscoveryFinding) => {
      f.visual!.regions[1]!.capture = 'missing';
    },
    (f: DiscoveryFinding) => {
      f.subject = 'CONT-413';
    },
    (f: DiscoveryFinding) => {
      f.citations[0]!.region = 'cropped';
    },
  ]) {
    const f = visualNominations(cap)[0]!;
    mutate(f);
    const { items, result } = testView([f]);
    expect(items[0]!.problem).toBeTruthy();
    expect(result.interpretation!.incremental).toEqual([]);
  }
  const broken = structuredClone(p);
  broken.acquisition.seed_capture.source!.body.bytes[0] = 0;
  await expect(visualPage(broken, cap, 2)).rejects.toThrow(/source/);
  await expect(visualPage(p, cap, 55)).rejects.toThrow(/Outside/);
});
it('renders the full rotated page, with no extracted substitute or alias of the original', async () => {
  const other = await prepare(90),
    key = expectedPublications(other)[0]!.binding.source;
  const a = await visualPage(p, cap, 2),
    b = await visualPage(other, key, 2);
  expect([a.width, a.height, a.rotation]).toEqual([1600, 1200, 0]);
  expect([b.width, b.height, b.rotation]).toEqual([1200, 1600, 90]);
  expect(a.stamp).not.toBe(b.stamp);
  expect((await visualPage(p, cap, 2)).stamp).toBe(a.stamp);
  await expect(visualPage(other, cap, 2)).rejects.toThrow();
});
it('retains visual interpretations without upgrading examples, axis errors, interpolations, recommendations, drawings or uncertain wiring', () => {
  for (const f of visualNominations(cap)) {
    const { result } = testView([f]);
    expect(result.interpretation!.incremental).toEqual([]);
  }
  const cases: DiscoveryFinding[] = [];
  for (const nature of [
    'example',
    'alternative',
    'requirement',
    'recommendation',
    'unknown',
    'approximate',
  ] as const) {
    const f = visualNominations(cap)[0]!;
    f.visual!.nature = nature;
    cases.push(f);
  }
  for (const medium of ['graph', 'diagram', 'drawing', 'photograph', 'scan'] as const) {
    const f = visualNominations(cap)[0]!;
    f.visual!.medium = medium;
    f.visual!.uncertainty = 'Unknown axis, scale, curve, terminal junction or location';
    cases.push(f);
  }
  const wrong = visualNominations(cap)[0]!;
  wrong.unit = 'kWh';
  cases.push(wrong);
  for (const f of cases) {
    const { input, items } = testView([f]);
    const event = fictionalEvent(input, items[0]!.id);
    const view = productReviewPlan(p, { replay: { ...input, visual_reviews: [event] } });
    const fact = view.interpretation!.visuals![0]!.meaning!;
    expect(fact.quantity).toBe('visual_observation');
    expect(fact.use).toBe('reference');
    expect(
      view.groups
        .flatMap((g) => g.ratings)
        .some((r) => r.quantity === 'charge_power_limit' && r.value === 1190),
    ).toBe(false);
  }
});
// Isolated source interpretation fixtures only. The permission boundary,
// per-page stamp comparison and independent actor are tested through HTTP.
function fictionalEvent(input: ReturnType<typeof documentReplay>, id: string): VisualEvent {
  const e = {
    expected_job_version: 'test-only',
    previous: artifactDigest([]),
    id,
    actor: 'fictional',
    time: 'test',
    packet: artifactDigest({ capture: input.capture, response: input.response }),
    action: 'confirm' as const,
    rationale: 'Test isolated projection only',
    inspected: ['fictional'],
  };
  return { ...e, digest: artifactDigest(e) };
}
it('withholds a late conflict and invalidates consent for a changed nomination', async () => {
  const f = visualNominations(cap)[0]!;
  f.literal = '960';
  const { input, items, reply } = testView([f]);
  const event = fictionalEvent(input, items[0]!.id);
  expect(() => validateVisualHistory([{ ...event, actor: 'changed' }])).toThrow();
  expect(
    productReviewPlan(p, { replay: { ...input, visual_reviews: [event] } }).interpretation!
      .incremental,
  ).toEqual([]);
  const supported = async (e: VisualEvent, item: (typeof items)[number]) => {
    const { digest, ...rest } = e;
    expect(digest).toBe(artifactDigest(rest));
    rest.inspected = [];
    for (const page of new Set(item.finding.visual.regions.map((r) => r.page)))
      rest.inspected.push((await visualPage(p, cap, page)).stamp);
    const support = await corroborateTable(p, item);
    expect(support?.state).toBe('supported');
    return { ...rest, support, digest: artifactDigest({ ...rest, support }) };
  };
  const checked = await supported(event, items[0]!);
  const active = productReviewPlan(p, { replay: { ...input, visual_reviews: [checked] } });
  expect(active.interpretation!.incremental).toHaveLength(1);
  const observations = checked.support!.observations.filter((x) => !x.includes(' page context '));
  const legacyProof = {
    ...checked.support!,
    version: 'rendered.v1' as const,
    observations,
    binding: artifactDigest({
      id: items[0]!.id,
      literal: f.literal,
      unit: f.unit,
      conditions: f.conditions,
      pages: [...checked.inspected!].sort(),
      observations,
      state: 'supported',
    }),
  };
  const { digest: currentDigest, ...entry } = checked;
  expect(currentDigest).toBe(artifactDigest(entry));
  const legacy = {
    ...entry,
    support: legacyProof,
    digest: artifactDigest({ ...entry, support: legacyProof }),
  };
  const reopened = await currentPublicationInventory(p, { ...input, visual_reviews: [legacy] });
  expect(reopened.visual_support).toHaveLength(1);
  const matches = (event: VisualEvent, proof = checked.support!) =>
    matchesRenderedSupport(items[0]!, event, proof);
  expect(matches(legacy)).toBe(true);
  const earlier = { ...checked, support: { ...checked.support!, version: 'rendered.v2' as const } };
  expect(matches(earlier)).toBe(true);
  expect(matches(earlier, { ...checked.support!, state: 'unresolved' })).toBe(false);
  expect(matches({ ...earlier, support: { ...earlier.support, observations } })).toBe(false);
  expect(matches({ ...legacy, inspected: ['changed'] })).toBe(false);
  expect(matches(legacy, { ...checked.support!, state: 'unresolved' })).toBe(false);
  expect(matches(legacy, { ...checked.support!, binding: 'changed' })).toBe(false);
  expect(matches({ ...legacy, support: { ...legacyProof, observations: [] } })).toBe(false);
  const conflict = structuredClone(f);
  conflict.kind = 'restriction';
  conflict.literal = 'Withdrawn';
  const revised = documentReplay(p, [
    reply,
    { ...reply, revision: 1, previous: artifactDigest(reply), findings: [f, conflict] },
  ]);
  const after = productReviewPlan(p, { replay: { ...revised, visual_reviews: [checked] } });
  expect(after.interpretation!.incremental).toHaveLength(0);
  expect(after.groups.flatMap((g) => g.ratings).map((v) => v.value)).toEqual(
    expect.arrayContaining([390, 780, 30]),
  );
  const amended = fictionalEvent(
    revised,
    after.interpretation!.visuals!.find((v) => v.finding.kind === 'assertion')!.id,
  );
  const contested = productReviewPlan(p, {
    replay: {
      ...revised,
      visual_reviews: [
        await supported(
          amended,
          after.interpretation!.visuals!.find((v) => v.id === amended.id)!,
        ),
      ],
    },
  });
  expect(contested.interpretation!.incremental).toEqual([]);
  expect(
    contested.interpretation!.diagnostics!.some((r) => r.reason === 'applicability_contested'),
  ).toBe(true);
});
it('rejects a restriction context borrowed from another edition', async () => {
  const other = await prepare(180);
  const prep = {
    ...p,
    captures: [...p.captures, ...other.captures],
    document_extractions: [...p.document_extractions, ...other.document_extractions],
    bridge: {
      ...p.bridge,
      publications: [
        ...p.bridge.publications!.map((x) => ({ ...x, edition: 'A' })),
        ...other.bridge.publications!.map((x) => ({ ...x, edition: 'B' })),
      ],
    },
  };
  const f = visualNominations(cap)[0]!;
  f.visual!.regions.at(-1)!.capture = expectedPublications(other)[0]!.binding.source;
  expect(testView([f], prep).items[0]!.problem).toMatch(/edition/);
  // Independently captured companion with matching edition can supply
  // context, but it remains a separate page and needs its own inspection.
  prep.bridge.publications.at(-1)!.edition = 'A';
  const uri = 'https://fixture.invalid/context.pdf';
  const combined = {
    ...prep,
    acquisition: {
      ...prep.acquisition,
      candidates: [
        ...prep.acquisition.candidates,
        {
          candidate: {
            id: 'fixture-context',
            raw_discovered_uri: uri,
            normalized_uri: uri,
            discovery: {
              parent_capture_id: p.acquisition.seed_capture.artifact.id,
              parent_uri: p.intake.official_product_uri!,
              raw_discovered_uri: uri,
              normalized_uri: uri,
              method: 'maintainer_hint',
            },
            officiality: 'official',
            role: 'manual',
            selection_status: 'selected',
            capture_outcome: 'authoritative',
            content_equivalence: 'unique',
          } as const,
          capture: other.acquisition.seed_capture,
        },
      ],
    },
  };
  expect(testView([f], combined).items[0]!.problem).toBeUndefined();
});

// A display-only partial cover must not move another printed operating
// class into the missing slot, or disable the independent schedule.
it('checks actual page contributions and exact reviewed readings [renderedsupport]', async ({
  task,
}) => {
  const rows: Observation[] = [];
  for (const [id, painting] of [
    ['plain', ''],
    ['covered', 'q 1 g 275 516 50 17 re f Q'],
    ['clipped', 'clip'],
    ['invisible', 'hide'],
  ] as const) {
    const source = controllerLayoutPdf('equal-outputs', { display: painting });
    const ready = await prepare(0, source);
    const ratings = productReviewPlan(ready).groups.flatMap((g) => g.ratings.map((r) => r.value));
    expect(ratings).toEqual(expect.arrayContaining([780, 30]));
    rows.push({
      scenario: 'schedule',
      id,
      result: ratings.includes(390),
      evidence: [source.content_hash, JSON.stringify(ratings)],
    });
  }
  const f = visualNominations(cap)[0]!;
  const { items } = testView([f]);
  for (const [id, alter] of Object.entries({
    error: { literal: '1190' },
    corrected: { literal: '960' },
    class: { literal: '960', conditions: ['nominal battery 24 V'] },
    wrongUnit: { literal: '960', unit: 'A' },
    adjacent: { literal: '1190' },
    margin: { literal: '960' },
    missingNotes: { literal: '960' },
    unrelated: { literal: '960' },
  })) {
    const item = structuredClone(items[0]!);
    const regions = item.finding.visual.regions;
    if (id === 'adjacent') {
      regions[0]!.box = [0.71, 0.37, 0.22, 0.18];
      regions[1]!.box = [0.71, 0.22, 0.22, 0.14];
    }
    if (id === 'margin') regions[0]!.box = [0.72, 0.94, 0.12, 0.04];
    if (id === 'missingNotes') regions.pop();
    if (id === 'unrelated') regions.at(-1)!.box = [0.02, 0.7, 0.96, 0.1];
    const support = await corroborateTable(p, item, {
      unit: 'W',
      conditions: ['nominal battery 48 V'],
      ...alter,
    });
    rows.push({
      scenario: 'raster',
      id,
      result: support?.state,
      evidence: [cap, support!.binding],
    });
  }
  expect(() => verifyObservations('renderedsupport', rows.slice(1))).toThrow();
  expect(() =>
    verifyObservations(
      'renderedsupport',
      rows.map((r) => ({ ...r, result: true })),
    ),
  ).toThrow();
  recordProof(task, 'renderedsupport', rows);
}, 30000);

// The expected disposition is independent of the geometry used to cite a note.
// Keep the original source and region receipts for each of these interventions.
it('reconstructs all linked premises instead of voting on region labels [dependency]', async ({
  task,
}) => {
  const rows: Observation[] = [];
  for (const id of [
    'exact',
    'shift',
    'other',
    'extra',
    'borrow',
    'mixed',
    'repeated',
    'overlap',
    'unrelated',
    'heading',
    'remote',
    'cropped',
    'omitted',
    'restored',
    'condition',
  ]) {
    const f = visualNominations(cap)[0]!;
    f.literal = '960';
    const regions = f.visual!.regions;
    const row = regions[2]!,
      note = regions.at(-1)!;
    const extra = { ...row, role: 'restriction' as const };
    if (id === 'exact') Object.assign(note, extra);
    if (id === 'shift') Object.assign(note, extra, { box: [0.037, 0.35, 0.4, 0.22] });
    if (id === 'other') Object.assign(note, { page: 3, box: [0.49, 0.77, 0.46, 0.2] });
    if (id === 'extra') regions.push(extra);
    if (id === 'borrow') regions.push({ ...note, role: 'condition', page: 3 });
    if (id === 'mixed') regions.push({ ...regions[1]!, box: [0.71, 0.22, 0.22, 0.14] });
    if (id === 'repeated') regions.push({ ...note });
    if (id === 'overlap') regions.push({ ...note, box: [0.03, 0.2, 0.93, 0.15] });
    if (id === 'unrelated') regions.push({ ...note, box: [0.02, 0.65, 0.95, 0.18] });
    if (id === 'heading') regions.push({ ...regions[1]!, role: 'heading' });
    if (id === 'omitted') regions.pop();
    if (id === 'condition') regions.push({ ...row, box: [0.04, 0.54, 0.39, 0.18] });
    let prep = p;
    if (['remote', 'cropped', 'restored'].includes(id)) {
      const source = controllerLayoutPdf('equal-outputs', {
        raster: [2, 3, 4].map((n) => ({
          stream: artwork(n, { direct: true, cap: id !== 'restored' }),
          rotate: 0,
        })),
      });
      prep = await prepare(0, source);
      const sourceId = expectedPublications(prep)[0]!.binding.source;
      for (const r of regions) r.capture = sourceId;
      if (id === 'remote') Object.assign(note, extra, { capture: sourceId });
    }
    const item = testView([f], prep, regions[0]!.capture).items[0]!;
    expect(item.problem).toBeUndefined();
    const support = await corroborateTable(prep, item);
    rows.push({
      scenario: 'linked',
      id,
      result: support?.state,
      evidence: [support!.binding, support!.reason, regions[0]!.capture],
    });
  }
  expect(() => verifyObservations('dependency', rows.slice(1))).toThrow();
  expect(() =>
    verifyObservations(
      'dependency',
      rows.map((r) => ({ ...r, result: 'supported' })),
    ),
  ).toThrow();
  recordProof(task, 'dependency', rows);
}, 30000);

it('accounts for additional scope outside a selected positive note [context]', async ({ task }) => {
  const rows: Observation[] = [];
  const extras = {
    affirmed: '48 V CONT-412 rating is valid.',
    dispute: '48 V CONT-412 rating is not valid.',
    withdrawn: '48 V CONT-412 nameplate is void.',
    novel: 'CONT-412 48 V operation sous reserve.',
    adjacent: '48 V CONT-413 rating is not valid.',
    mixed: 'CONT-413 and CONT-412 ratings suspended.',
    tail: '48 V CONT-412 rating is valid. See page 8.',
    implicit: '48 V rating superseded.',
    unrelated: 'CONT-412 signal wiring J2 and J3',
    restored: '',
  };
  for (const [id, extra] of Object.entries(extras)) {
    const source = controllerLayoutPdf('equal-outputs', {
      raster: [2, 3, 4].map((n) => ({
        stream: artwork(n, { direct: true, cap: false, extra }),
        rotate: 0,
      })),
    });
    const prep = await prepare(0, source);
    const sourceId = expectedPublications(prep)[0]!.binding.source;
    const f = visualNominations(sourceId)[0]!;
    f.literal = '960';
    const item = testView([f], prep, sourceId).items[0]!;
    expect(item.problem).toBeUndefined();
    const support = await corroborateTable(prep, item);
    if (extra)
      expect(
        support!.observations.some(
          (s) => s.includes('/4 page context ') && s.split('|').length >= 7,
        ),
      ).toBe(true);
    rows.push({
      scenario: 'account',
      id,
      result: support!.state,
      evidence: [
        support!.binding,
        support!.observations.find((x) => x.includes('/4 page context '))!,
        support!.reason,
      ],
    });
  }
  expect(() => verifyObservations('context', rows.slice(1))).toThrow(/missing/);
  expect(() =>
    verifyObservations(
      'context',
      rows.map((r) => ({ ...r, result: 'supported' })),
    ),
  ).toThrow(/wrong result/);
  recordProof(task, 'context', rows);
}, 30000);

it('bounds owner, quantity and condition on an independently arranged charger note', () => {
  const read = (extra: string, positive: string) => {
    const location = { capture: cap, page: 7, role: 'restriction' as const };
    return restrictionFailure({
      model: 'XA-980',
      quantity: 'rated_charge_current',
      nominal: undefined,
      primary: { capture: cap, page: 1, role: 'value' },
      pages: new Map([
        [cap + '/1', ['Apply conditions on page 7', 'Rated charge current 19 A']],
        [cap + '/7', ['XA-980 Notes', positive, extra]],
      ]),
      notes: [{ location, lines: [positive] }],
    });
  };
  const note = 'XA-980 retains its printed charge current.';
  expect(read('Page layout 3', note)).toBeUndefined();
  expect(read('XA-980 output power 140 W', note)).toBeUndefined();
  expect(read('XA-980 shift operation', note)).toContain('printed line 3');
  expect(read('No exception', note + ' On test only.')).toContain('selected note');
  expect(read('Current deferred to annex', note)).toMatch(/rated charging current/);
  expect(read('Supplement', note.replace('980', '981'))).toContain('selected note');
});
