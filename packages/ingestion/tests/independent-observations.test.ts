// @vitest-environment node
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  recordProof,
  verifyObservations,
  type Observation,
} from '../../../scripts/architecture-proof.js';
import {
  artifactDigest,
  authoredSourceInventory,
  composePreparedConsumerDraft,
  documentReplay,
  expectedPublications,
  prepareProductionIngestReview,
  productReviewPlan,
  validateAuthoredDraftProposal,
  type DiscoveryFinding,
} from '../src/index.js';
import { projectAuthoredFunctionalComponent } from '../src/authored-component-projection.js';
import { deterministicRestrictions, nominalBatteryClasses } from '../src/battery-class-scope.js';
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';

const issuer = 'Quill Works, Inc.';
const host = 'quillworks.test';
const base = 'https://' + host + '/';
const model = 'AURX-412';
const nominal = 'nominal battery 48 V';
const reading = model + ' ' + nominal + ' | rated power DC charge output: 945W';
const altitude = 'above 2000 m';
const restriction = model + ' ' + nominal + ' requires derating ' + altitude + '.';

function html(path: string, body: string) {
  const text =
    '<html><body>' +
    body +
    '<script type="application/ld+json">' +
    JSON.stringify({ '@type': 'Organization', name: issuer, url: base }) +
    '</script></body></html>';
  const bytes = new TextEncoder().encode(text);
  return {
    requested_uri: base + path,
    final_uri: base + path,
    media_type: 'text/html',
    response_status: 200,
    retrieved_at: '2026-10-11T00:00:00.000Z',
    body: { bytes, text },
    content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  };
}

async function prepare(
  product_model: string,
  first: ReturnType<typeof html>,
  ...others: (ReturnType<typeof html> | ReturnType<typeof controllerLayoutPdf>)[]
) {
  const store = new Map<string, Uint8Array>();
  const result = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.quill',
      product_model,
      manufacturer: issuer,
      official_product_uri: first.requested_uri,
    },
    adapter: {
      async capture({ uri }) {
        const source = [first, ...others].find((s) => s.requested_uri === uri);
        if (!source) throw Error('Unknown fictional document');
        return { status: 'success', issues: [], source };
      },
    },
    policy: {
      now: () => first.retrieved_at,
      max_captured_candidates: 6,
      retention_status: 'retained',
      snapshot_store: {
        async writeSnapshot(bytes, digest) {
          const reference = 'snapshot://sha256/' + digest.slice(7);
          store.set(reference, bytes.slice());
          return { reference, digest };
        },
        async readSnapshot(reference) {
          return store.get(reference)?.slice();
        },
      },
    },
  });
  if (result.status !== 'review_ready') throw Error('Missing fixture preparation');
  return result;
}

const electrical = [
  ['Maximum Power (Pmax):', '110W'],
  ['Maximum Power Current (Imp):', '5.5A'],
  ['Maximum Power Voltage (Vmp):', '20V'],
  ['Short Circuit Current (Isc):', '6.1A'],
  ['Open Circuit Voltage (Voc):', '25V'],
];
function moduleFixture(mass: boolean, size: boolean) {
  const rows = [
    ...electrical,
    ...(mass ? [['Weight:', '2.3 kg']] : []),
    ...(size ? [['Dimensions:', '75 x 40 x 2 cm']] : []),
  ];
  const sku = 'FL-121',
    name = '110W Solar Panel';
  return prepare(
    sku,
    html(
      'sheet.html',
      '<main><h1>' +
        name +
        '</h1><section><h2>Specifications</h2><table>' +
        rows.map(([k, v]) => '<tr><td>' + k + '</td><td>' + v + '</td></tr>').join('') +
        '</table></section></main><script type="application/ld+json">' +
        JSON.stringify({ '@type': 'Product', name, sku }) +
        '</script>',
    ),
  );
}

async function controllerFixture(note: string) {
  const source = controllerLayoutPdf('reversed', {
    publication: { issuer, host, models: [model, 'AURX-413'] },
    extra: reading,
  });
  return prepare(
    model,
    html(
      'product',
      '<h1>' +
        model +
        '</h1><a href="' +
        base +
        'sheet.pdf">Specifications sheet.pdf</a><a href="' +
        base +
        'manual.html">Specifications manual.html</a>',
    ),
    { ...source, requested_uri: base + 'sheet.pdf', final_uri: base + 'sheet.pdf' },
    html('manual.html', '<h1>' + model + '</h1><h2>Operating manual</h2><p>' + note + '</p>'),
  );
}

function plan(p: Awaited<ReturnType<typeof prepare>>, quote: string, conditions?: string[]) {
  const rating: DiscoveryFinding = {
    subject: model,
    concept: 'charge_power_limit',
    literal: '945W',
    unit: 'W',
    conditions: [nominal],
    kind: 'assertion',
    citations: [{ location: 'page:1', quote: reading }],
  };
  const findings: DiscoveryFinding[] = conditions
    ? [
        {
          subject: model,
          concept: 'charge_power_limit',
          literal: quote,
          unit: '',
          conditions,
          kind: 'restriction',
          citations: [{ location: 'html', quote }],
        },
      ]
    : [];
  const packets = expectedPublications(p).flatMap(({ binding, sections }) => {
    const uri = p.captures.find((c) => artifactDigest(c) === binding.source)!.requested_uri;
    return sections.map(({ id }) => ({
      id,
      revision: 0,
      previous: null,
      coverage: 'complete' as const,
      omissions: [],
      findings: uri.endsWith('sheet.pdf') ? [rating] : uri.endsWith('manual.html') ? findings : [],
    }));
  });
  return productReviewPlan(p, { replay: documentReplay(p, packets) });
}

it('keeps reference test premises and conditional restrictions local to the rating [scopeproof]', async ({
  task,
}) => {
  const rows: Observation[] = [];
  let operational = 0;
  for (const [id, mass, size] of [
    ['full', true, true],
    ['noMass', false, true],
    ['noSize', true, false],
    ['bare', false, false],
  ] as const) {
    const p = await moduleFixture(mass, size);
    const [group] = productReviewPlan(p).groups;
    const points = group?.ratings.filter((x) => x.quantity.startsWith('pv_')) ?? [];
    rows.push({
      scenario: 'module',
      id,
      result: points.length,
      evidence: points.flatMap((r) => [r.id, ...r.evidence.map((e) => e.locator)]),
    });
    expect(points.map((r) => [r.quantity, r.value]).sort()).toEqual([
      ['pv_imp', 5.5],
      ['pv_isc', 6.1],
      ['pv_pmax', 110],
      ['pv_vmp', 20],
      ['pv_voc', 25],
    ]);
    if (!group) throw Error('Missing source evidence');
    const draft = validateAuthoredDraftProposal(
      composePreparedConsumerDraft(
        p,
        {
          expected_job_version: 'fixture',
          group_id: group.id,
          port_ids: [],
          rating_ids: group.ratings.map((r) => r.id),
          rationale: 'Retain printed measurements with unknown test conditions.',
          withheld_reason: 'No physical connection or electrical test basis.',
        },
        authoredSourceInventory([p]),
      ),
      p,
    ).draft;
    const printed = draft.facts.filter((x) => x.quantity.startsWith('pv_'));
    expect(printed).toHaveLength(5);
    expect(
      printed.every(
        (x) =>
          x.engineering_use === 'source_support_only' &&
          x.unresolved_conditions.some((c) => c.includes('irradiance')),
      ),
    ).toBe(true);
    const record = projectAuthoredFunctionalComponent(draft);
    if (record.engineering_profile?.pv) operational++;
    expect(record.weight_kg).toBe(mass ? 2.3 : undefined);
  }
  rows.push({
    scenario: 'module',
    id: 'ungrounded',
    result: operational,
    evidence: rows.flatMap((r) => r.evidence),
  });
  for (const [id, quote, conditions] of [
    ['standard', restriction, [nominal]],
    ['altitude', restriction, [nominal, altitude]],
    ['alias', model + ' 48 V class only: above 2000 m the rating is 700 W.', ['48 V class']],
    ['unrestricted', 'Mechanical drawing of enclosure.', undefined],
  ] as const) {
    const p = await controllerFixture(quote);
    const review = plan(p, quote, conditions ? [...conditions] : undefined);
    const offers = review.groups.flatMap((g) => g.ratings);
    const powers = offers
      .filter((x) => x.quantity === 'charge_power_limit')
      .map((x) => x.value)
      .sort();
    const restrictions = deterministicRestrictions(p);
    expect(restrictions.map((x) => [x.model, x.nominal_v, x.quote])).toEqual(
      id === 'unrestricted' ? [] : [[model, 48, quote]],
    );
    expect(powers).toEqual(id === 'unrestricted' ? [320, 640, 945] : [320, 640]);
    expect(offers.filter((x) => x.quantity === 'rated_charge_current').map((x) => x.value)).toEqual(
      [25],
    );
    expect(
      offers.filter((x) => x.quantity === 'rated_discharge_current').map((x) => x.value),
    ).toEqual([16]);
    if (conditions) {
      expect(review.interpretation?.leads).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            literal: quote,
            qualifiers: { source_conditions: [...conditions] },
          }),
        ]),
      );
    }
    rows.push({
      scenario: 'class',
      id,
      result: powers.join(','),
      evidence: [
        ...offers.map((x) => x.id),
        ...restrictions.flatMap((x) => [x.capture, x.locator, x.quote]),
      ],
    });
  }
  expect(operational).toBe(0);
  expect(() => verifyObservations('scopeproof', rows.slice(1))).toThrow();
  expect(() =>
    verifyObservations(
      'scopeproof',
      rows.map((r) => (r.id === 'altitude' ? { ...r, result: '320,640,945' } : r)),
    ),
  ).toThrow();
  recordProof(task, 'scopeproof', rows);
});

it('uses printed battery classes only and keeps omitted altitude qualifications visible', async () => {
  const p = await controllerFixture(restriction);
  const powers = (review: ReturnType<typeof productReviewPlan>) =>
    review.groups
      .flatMap((g) => g.ratings)
      .filter((r) => r.quantity === 'charge_power_limit')
      .map((r) => r.value)
      .sort();
  const nominalOnly = plan(p, restriction, [nominal]);
  const mixed = plan(p, restriction, [altitude, nominal]);
  const local = productReviewPlan(p);
  expect(powers(local)).toEqual([320, 640]);
  const omitted = plan(p, restriction);
  expect(powers(omitted)).toEqual([320, 640]);
  expect(omitted.interpretation?.incremental).toEqual([]);
  for (const review of [local, omitted, mixed]) {
    const affected = review.evidence_reconciliation.decisions.filter(
      (x) => x.disposition === 'withheld',
    );
    expect(affected).toHaveLength(1);
    expect(affected[0]).toMatchObject({
      quantity: 'charge_power_limit',
      reasons: expect.arrayContaining(['source_restriction']),
    });
    expect(affected[0]!.issues).toContainEqual(
      expect.objectContaining({ nominal_v: 48, quote: restriction }),
    );
    expect(affected[0]!.members.every((x) => x.nominal_v === 48 && x.value === 945)).toBe(true);
  }
  const low = restriction.replace('48 V', '12 V');
  const changed = await controllerFixture(low);
  expect(powers(productReviewPlan(changed))).toEqual([640]);
  expect(powers(plan(changed, low))).toEqual([640, 945]);
  expect(powers(plan(changed, low, [altitude, 'nominal battery 12 V']))).toEqual([640, 945]);
  const ambiguous = restriction.replace('48 V', '24 V to 48 V');
  const ambiguousPlan = productReviewPlan(await controllerFixture(ambiguous));
  expect(powers(ambiguousPlan)).toEqual([]);
  expect(ambiguousPlan.evidence_reconciliation.exceptions).toContainEqual(
    expect.objectContaining({
      reason: 'source_restriction',
      quantity: 'charge_power_limit',
      quote: ambiguous,
    }),
  );
  expect(
    ambiguousPlan.groups
      .flatMap((g) => g.ratings)
      .filter((x) => x.quantity === 'rated_charge_current')
      .map((x) => x.value),
  ).toEqual([25]);
  expect(powers(nominalOnly)).toEqual([320, 640]);
  expect(powers(mixed)).toEqual(powers(nominalOnly));
  expect(powers(plan(p, restriction, []))).toEqual([320, 640]);
  expect(powers(plan(p, restriction, ['nominal battery 24 V']))).toEqual([320, 640]);
  expect(mixed.interpretation?.leads.some((lead) => lead.literal === restriction)).toBe(true);
  const observed = deterministicRestrictions(p)[0]!;
  expect(observed.capture).toBe(
    artifactDigest(p.captures.find((c) => c.requested_uri.endsWith('manual.html'))!),
  );
  expect(observed.locator).not.toEqual('html');
  for (const text of [
    restriction.replace(model, model + 'S'),
    restriction.replace(model, 'AURX-413'),
    model + ' input voltage 48 V requires derating above 2000 m.',
    model + ' nominal battery 48 V load output requires derating above 2000 m.',
    model + ' nominal battery 48 V charging current requires derating above 2000 m.',
    model + ' nominal battery 48 V see mandatory Q2 rating correction before use.',
  ])
    expect(deterministicRestrictions(await controllerFixture(text))).toEqual([]);
  expect(nominalBatteryClasses('48.0 V class and 24 V class only')).toEqual([24, 48]);
  expect(nominalBatteryClasses('48 V class and above 2000 m')).toEqual([48]);
  expect(nominalBatteryClasses('nominal battery 24 V to 48 V')).toEqual([]);
  expect(nominalBatteryClasses('Nominal battery voltage: 48 V only')).toEqual([48]);
  expect(nominalBatteryClasses('except 48 V class')).toEqual([]);
});
