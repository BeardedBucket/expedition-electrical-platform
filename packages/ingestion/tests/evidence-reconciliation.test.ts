// @vitest-environment node
import { expect, it } from 'vitest';
import {
  recordProof,
  verifyObservations,
  type Observation,
} from '../../../scripts/architecture-proof.js';
import { reconcilePublications, reconciledEngineeringEvidence } from '../src/index.js';
import { createHash } from 'node:crypto';
import {
  artifactDigest,
  expectedPublications,
  prepareProductionIngestReview,
  productReviewPlan,
  documentReplay,
  type DiscoveryFinding,
} from '../src/index.js';
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';

const issuer = 'Quill Works, Inc.',
  model = 'AURX-412',
  host = 'quillworks.test',
  origin = 'https://' + host + '/';
const note = model + ' nominal battery 48 V | rated power DC charge output: 945W';
async function companion(instruction: string, page?: string, chargeCurrent = 25) {
  const snapshots = new Map<string, Uint8Array>();
  const pdf = controllerLayoutPdf('reversed', {
    publication: { issuer, host, models: [model, 'AURX-413'] },
    extra: note,
    chargeCurrent,
  });
  const make = (name: string, markup: string) => {
    const text =
      '<html><body><h1>' +
      model +
      '</h1>' +
      markup +
      '<script type="application/ld+json">' +
      JSON.stringify({ '@type': 'Organization', name: issuer, url: origin }) +
      '</script></body></html>';
    const uri = origin + name,
      bytes = new TextEncoder().encode(text);
    return {
      requested_uri: uri,
      final_uri: uri,
      media_type: 'text/html',
      response_status: 200,
      retrieved_at: pdf.retrieved_at,
      body: { bytes, text },
      content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
    };
  };
  const first = make(
    'product',
    '<p>' +
      instruction +
      '</p><a href="' +
      origin +
      'sheet.pdf">Datasheet</a><a href="' +
      origin +
      'q2.pdf">Technical bulletin Q2</a>',
  );
  const p = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.quill',
      product_model: model,
      manufacturer: issuer,
      official_product_uri: first.requested_uri,
    },
    adapter: {
      async capture({ uri }) {
        const source =
          uri === first.requested_uri
            ? first
            : uri.endsWith('/sheet.pdf')
              ? { ...pdf, requested_uri: uri, final_uri: uri }
              : page
                ? make('q2.pdf', '<p>' + page + '</p>')
                : undefined;
        return source
          ? { status: 'success', issues: [], source }
          : { status: 'failed', issues: [{ code: 'network_error', message: 'offline missing' }] };
      },
    },
    policy: {
      now: () => first.retrieved_at,
      max_captured_candidates: 6,
      retention_status: 'retained',
      snapshot_store: {
        async writeSnapshot(bytes, digest) {
          const reference = 'snapshot://sha256/' + digest.slice(7);
          snapshots.set(reference, bytes.slice());
          return { reference, digest };
        },
        async readSnapshot(reference) {
          return snapshots.get(reference)?.slice();
        },
      },
    },
  });
  if (p.status !== 'review_ready') throw Error(p.status);
  return p;
}
it('never releases a disputed 40 or 50 A rating by demand or apparent conservatism', async () => {
  const p = await companion('Optional data.', model + ' rated DC charge output current: 50 A', 40);
  const plan = productReviewPlan(p);
  const values = plan.evidence_reconciliation.decisions
    .find((d) => d.quantity === 'rated_charge_current')!
    .members.map((x) => x.value);
  expect([...new Set(values)].sort()).toEqual([40, 50]);
  expect(
    plan.groups.flatMap((g) => g.ratings).some((r) => r.quantity === 'rated_charge_current'),
  ).toBe(false);
  expect(watts(plan)).toContain(320);
});
it('retains revision notices with an exact object, and equivalent and competing units', async () => {
  const forModel =
    'For ' +
    model +
    ' hardware B only, this corrects and supersedes the rated charging current of 25 A in Q-100 REV A. Use 20 A.';
  for (const text of [
    forModel,
    'Hardware B only. Supersedes Q-100 REV A rated charging current for ' + model + '.',
  ]) {
    const r = productReviewPlan(await companion('Optional drawing.', text));
    expect(r.evidence_reconciliation.exceptions).toContainEqual(
      expect.objectContaining({ quote: text, reason: 'supersession_scope_required' }),
    );
    expect(
      r.groups.flatMap((g) => g.ratings).some((x) => x.quantity === 'rated_charge_current'),
    ).toBe(false);
    expect(watts(r)).toContain(320);
  }
  for (const text of [
    forModel.replace(model, model + 'X'),
    model + ' rated DC charge output current: 25000 mA',
    model + ' continuous DC charge output current: 20 A',
  ]) {
    const r = productReviewPlan(await companion('Optional drawing.', text));
    expect(
      r.groups.flatMap((g) => g.ratings).some((x) => x.quantity === 'rated_charge_current'),
    ).toBe(true);
  }
  const r = productReviewPlan(
    await companion('Optional drawing.', model + ' rated DC charge output current: 20000 mA'),
  );
  expect(
    r.groups.flatMap((g) => g.ratings).some((x) => x.quantity === 'rated_charge_current'),
  ).toBe(false);
  const earlier = nominate(
    await companion(
      'Optional drawing.',
      model + ' above 2000 m, nominal battery 48 V charge power must be derated.',
    ),
  );
  expect(watts(earlier)).toEqual([320, 640]);
});
const finding: DiscoveryFinding = {
  subject: model,
  concept: 'charge_power_limit',
  literal: '945W',
  unit: 'W',
  conditions: ['nominal battery 48 V'],
  kind: 'assertion',
  citations: [{ location: 'page:1', quote: note }],
};
function nominate(p: Awaited<ReturnType<typeof companion>>) {
  const responses = expectedPublications(p).flatMap((plan) =>
    plan.sections.map(({ id }) => ({
      id,
      revision: 0,
      previous: null,
      coverage: 'complete' as const,
      omissions: [],
      findings: p.captures.some(
        (c) => c.requested_uri.endsWith('sheet.pdf') && artifactDigest(c) === plan.binding.source,
      )
        ? [finding]
        : [],
    })),
  );
  return productReviewPlan(p, { replay: documentReplay(p, responses) });
}
const watts = (r: ReturnType<typeof nominate>) =>
  r.groups
    .flatMap((g) => g.ratings)
    .filter((f) => f.quantity === 'charge_power_limit')
    .map((f) => f.value)
    .sort();
it('accounts for a required companion before filtering failed captures [companion]', async ({
  task,
}) => {
  const p = await companion('See mandatory Q2 correction for 48 V rated power before use.');
  const plan = nominate(p);
  const other = nominate(await companion('Optional dimensions and mounting hardware.'));
  console.log(
    'coverage',
    p.acquisition.candidates.map((c) => [
      c.candidate.capture_outcome,
      c.candidate.discovery.source_label,
    ]),
    plan.interpretation?.coverage?.map((c) => c.status),
    watts(plan),
    watts(other),
  );
  expect(watts(other)).toEqual([320, 640, 945]);
  expect(watts(plan)).toEqual([320, 640]);
  const data = plan.evidence_reconciliation;
  const coverage = plan.interpretation?.coverage?.some((c) => c.status === 'missing') === true;
  const offer = plan.interpretation?.diagnostics?.some((c) => c.decision === 'offered') === true;
  const evidence = data.exceptions.map((e) => e.locator + ' ' + e.quote);
  const rows: Observation[] = Object.entries({
    missing: watts(plan).join(','),
    optional: watts(other).join(','),
    coverage,
    offer,
  }).map(([id, result]) => ({ scenario: 'publication', id, result, evidence }));
  expect(() => verifyObservations('companion', rows.slice(1))).toThrow();
  expect(() =>
    verifyObservations(
      'companion',
      rows.map((r) => (r.id === 'offer' ? { ...r, result: true } : r)),
    ),
  ).toThrow();
  recordProof(task, 'companion', rows);
  expect(data.publications.some((x) => x.url.endsWith('q2.pdf'))).toBe(true);
  expect(data.exceptions.some((x) => x.reason === 'missing_companion' && x.dependency)).toBe(true);
});
it('reconciles original readings with absent, partial and empty replies and preserves scoped supersession questions', async () => {
  const main = await companion('Optional data.', model + ' rated DC charge output current: 20 A');
  const { inventory } = reconciledEngineeringEvidence(main);
  const original = reconcilePublications([inventory]);
  const alternative = { ...inventory, observations: inventory.observations.slice().reverse() };
  expect(reconcilePublications([alternative, inventory])).toEqual(original);
  for (const replay of [
    undefined,
    documentReplay(main, []),
    documentReplay(
      main,
      expectedPublications(main)[0]!.sections.map(({ id }) => ({
        id,
        revision: 0,
        previous: null,
        coverage: 'complete' as const,
        omissions: [],
        findings: [],
      })),
    ),
  ]) {
    const r = productReviewPlan(main, replay ? { replay } : undefined);
    const hold = r.evidence_reconciliation.decisions.find(
      (d) => d.quantity === 'rated_charge_current',
    );
    expect(hold?.reasons).toContain('contradictory_values');
    expect(
      r.groups.flatMap((g) => g.ratings).some((r) => r.quantity === 'rated_charge_current'),
    ).toBe(false);
    expect(watts(r)).toContain(320);
  }
  const other = await companion('Optional data.', 'AURX-413 rated DC charge output current: 20 A');
  const clean = reconciledEngineeringEvidence(other).inventory;
  expect(reconcilePublications([clean]).decisions.some((d) => d.reasons.length)).toBe(false);
  expect(reconcilePublications([inventory, clean])).toEqual(
    reconcilePublications([clean, inventory]),
  );
  const changed = await companion(
    model + ' nominal battery 48 V rated power replaces earlier ratings for hardware R2.',
  );
  expect(
    nominate(changed).evidence_reconciliation.exceptions.some(
      (x) => x.reason === 'supersession_scope_required',
    ),
  ).toBe(true);
  expect(watts(nominate(changed))).toEqual([320, 640]);
  expect(watts(nominate(await companion('Optional installation drawing.')))).toEqual([
    320, 640, 945,
  ]);
  expect(watts(nominate(changed))).toEqual([320, 640]);
});

it('checks applicable sets against retained prose with and without nominations [applicability]', async ({
  task,
}) => {
  const observations: Observation[] = [];
  for (const [id, text, expected] of [
    ['forward', '12 V and 48 V', [640]],
    ['reverse', '48 V and 12 V', [640]],
    ['scaled', '0.048 kV / 12000 mV', [640]],
    ['except', 'all battery classes except 24 V', [640]],
    ['range', '12 through 48 V battery classes', []],
    ['ambiguous', '42 V terminal', []],
    ['roles', '40 V array input and nominal battery 12 V', [640, 945]],
    ['combined', '12 V charging power and 48 V load current', [640, 945]],
    ['sibling', 'AURX-413 12 V', [320, 640, 945]],
    ['mixed', '12 V battery class above 35 degC or 48 V battery class below 0 degC', [640]],
    ['clauses', '12 V rated power and 48 V rated power', [640]],
  ] as const) {
    const instruction =
      'Consult mandatory Q2 bulletin for ' +
      text +
      (/power/.test(text) ? '' : ' rated power') +
      ' before use.';
    const p = await companion(instruction);
    const plan = nominate(p);
    expect(watts(plan), id).toEqual(expected);
    expect(watts(productReviewPlan(p)), id).toEqual(expected.filter((x) => x !== 945));
    for (const review of [plan, productReviewPlan(p)])
      expect(
        review.groups
          .flatMap((g) => g.ratings)
          .some((r) => r.quantity === 'rated_charge_current' && r.value === 25),
      ).toBe(true);
    const evidence = plan.evidence_reconciliation.exceptions.flatMap((e) => [
      e.capture,
      e.locator,
      e.quote,
    ]);
    observations.push({
      id,
      scenario: 'notice',
      result: watts(plan).join(',') || 'held',
      evidence: evidence.length ? evidence : [instruction, artifactDigest(p.captures)],
    });
  }
  expect(() =>
    verifyObservations(
      'applicability',
      observations.map((r) => (r.id === 'reverse' ? { ...r, result: '320,640' } : r)),
    ),
  ).toThrow();
  expect(() => verifyObservations('applicability', observations.slice(1))).toThrow();
  recordProof(task, 'applicability', observations);
}, 30000);
