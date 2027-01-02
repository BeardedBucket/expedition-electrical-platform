import { proposeElectricalDesign } from '@expedition/engineering-core/recommendation';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  prepareProductionIngestReview,
  productInterfaceScopes,
  previewPreparedDesign,
  validateAuthoredDraftProposal,
  publicationBindingReview,
  preparedConsumerGroups,
  composePreparedConsumerDraft,
  authoredSourceInventory,
} from '../src/index.js';
import { contrarySide } from '../src/structural-terminals.js';
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';
import { prepareHtmlProduct } from './fixtures/ordinary-product.js';

async function examine(
  labels: Parameters<typeof controllerLayoutPdf>[1],
  change?: Parameters<typeof controllerLayoutPdf>[0],
  historical = false,
) {
  const source = controllerLayoutPdf(change, labels);
  const p = await prepareProductionIngestReview({
    preparation_revision: historical
      ? 'engineering-ingestion-contract.v23'
      : 'engineering-ingestion-contract.v24',
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.interfaces',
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
        async writeSnapshot(_bytes, digest) {
          return { reference: 'snapshot://sha256/' + digest.slice(7), digest };
        },
        async readSnapshot() {
          return source.body.bytes.slice();
        },
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Expected reviewable fixture');
  const scopes = productInterfaceScopes(p);
  const bindings = publicationBindingReview(p);
  const groups = preparedConsumerGroups(p);
  return { p, scopes, groups, bindings, ports: scopes.flatMap((s) => s.ports.map((x) => x.id)) };
}

const input = 'charge_controller.input',
  battery = 'charge_controller.battery',
  load = 'charge_controller.load';
describe('source-owned product functions and interfaces', () => {
  it('keeps the old punctuation failure reproducible under the v23 selector', async () => {
    const { groups, bindings } = await examine(
      { heading: 'MPPT Solar Charge Controller:' },
      undefined,
      true,
    );
    expect(groups).toEqual([]);
    expect(bindings.filter((b) => b.kind === 'physical_port')).toEqual([]);
  });
  it.each([
    { heading: 'MPPT Solar Charge Controller:' },
    { battery: 'Battery output terminals' },
    {
      heading: 'Photovoltaic charging regulator:',
      pv: 'DC input - PV connectors',
      battery: 'Output - Battery terminals',
      load: 'Load output terminal block',
    },
    { heading: 'PWM solar charge controller' },
    { extra: 'Battery terminals' },
  ])('preserves exact group locators for equivalent labels %o', async (labels) => {
    const { ports, scopes, groups, bindings } = await examine(labels);
    expect(ports).toEqual([input, battery, load]);
    expect(scopes[0]?.evidence[0]?.text).toBe(labels.heading ?? 'MPPT Solar Charge Controller');
    expect(scopes[0]?.token).toBe(
      (labels.heading ?? 'MPPT').startsWith('MPPT') ? 'mppt' : 'solarcontroller',
    );
    expect(scopes[0]?.ports[1]?.evidence[0]).toEqual({
      text: labels.battery ?? 'Battery terminals',
      locator: '/pdf/page/1/text/3',
    });
    expect(scopes[0]?.ports.every((p) => p.domain === 'dc' && p.voltage_v === undefined)).toBe(
      true,
    );
    expect(groups[0]?.ports.map((p) => p.id)).toEqual(ports);
    expect(bindings.filter((b) => b.kind === 'physical_port').map((b) => b.evidence[0])).toEqual(
      scopes[0]?.ports.map((p) => p.evidence[0]),
    );
  });
  it('withholds contradictory or conditional battery scope without erasing the other groups', async () => {
    for (const extra of [
      'Battery input terminals',
      'Battery terminals only for CONT-413',
      'Battery AC output terminals',
    ]) {
      const { scopes, ports } = await examine({ extra });
      expect(ports).toEqual([input, load]);
      expect(scopes[0]?.holds.flatMap((h) => h.evidence.map((e) => e.text))).toContain(extra);
    }
    expect((await examine({}, 'sibling-figure')).ports).toEqual([]);
    expect((await examine({ heading: 'Adapter for MPPT solar charge controller' })).scopes).toEqual(
      [],
    );
  });
  it('keeps a second explicit function distinct and does not borrow the controller diagram', async () => {
    const { scopes } = await examine({ extra: 'Inverter / Charger' });
    expect(scopes.map((s) => s.role)).toEqual(['solar_charge_controller', 'inverter_charger']);
    expect(scopes[1]?.ports).toEqual([]);
    expect(scopes[1]?.evidence[0]?.text).toBe('Inverter / Charger');
  });
  it('recognises a literal product heading without a single mapped electrical rating', async () => {
    const read = async (heading: string) =>
      prepareHtmlProduct(
        'WA-721',
        'WA-721-L',
        [],
        'Aster Tools',
        'metadata',
        'engineering-ingestion-contract.v24',
        undefined,
        { heading, list: [] },
      );
    const battery = productInterfaceScopes(await read('WA-721 48V AGM Battery'));
    expect(battery).toMatchObject([
      { role: 'battery', ports: [], logical: [], family_review: true },
    ]);
    expect(battery[0]?.holds[0]?.reason).toContain('order code');
    for (const title of [
      'WA-721A 48V AGM Battery',
      'Cover for WA-721 48V AGM Battery',
      'WA-721 48V AGM Battery adapter',
    ])
      expect(productInterfaceScopes(await read(title))).toEqual([]);
  });
  it('keeps an exact manual model list local to its function and section', async () => {
    const see = async (additional: string) =>
      productInterfaceScopes(
        await prepareHtmlProduct(
          'WI-922',
          'WI-922',
          [],
          'Aster Tools',
          'metadata',
          'engineering-ingestion-contract.v24',
          undefined,
          { additional, list: [] },
        ),
      );
    const lead = '<p>This guide covers the following inverter/charger models:</p>';
    const list = '<ul><li>WI-923</li><li>WI-922</li></ul>';
    const [owned] = await see('<section>' + lead + list + '</section>');
    expect(owned).toMatchObject({ role: 'inverter_charger', token: 'multifunction', ports: [] });
    expect(
      owned?.identity_evidence.some((e) => e.text === 'WI-922' && e.locator.endsWith('/li[2]')),
    ).toBe(true);
    for (const additional of [
      lead + list.replace('WI-922', 'WI-922A'),
      '<section>' + lead + '</section><section>' + list + '</section>',
      lead.replace('covers', 'does not cover') + list,
      lead + list.replace('WI-923', 'WI-922'),
    ])
      expect(await see(additional)).toEqual([]);
  });
});

describe('model ownership of terminal declarations through ordinary PDF review', () => {
  it.each([
    'Load terminals are exclusive to CONT-413',
    'CONT-413 has load terminals but CONT-412 does not.',
    'CONT-413 has load terminals, CONT-412 does not.',
    'CONT-412 has load terminals but CONT-412 does not.',
    'Load terminals are not exclusive to CONT-413',
    'cont-412 has no load terminals',
    'CONT-413 provides load terminals whereas CONT-412 does not',
    'Load terminals are exclusive to CONT-412B',
    'CONT-413 has load terminals but CONT-412 does not have any',
    'CONT-412 has no load terminals',
    'CONT-412 has PV and battery terminals, no load terminals',
    'Only CONT-413 has load terminals',
    'Load terminals are not fitted on CONT-412',
    'CONT-412 lacks load connectors',
    'CONT-412 does not have load terminals',
    'Load ports are available exclusively for CONT-412B',
    'CONT-412 has battery terminals but no load terminals',
    'CONT-412 has load terminals only if equipped with accessory board',
  ])('keeps a contrary Load declaration local to the group %s', async (extra) => {
    const { p, scopes, ports, groups, bindings } = await examine({ extra });
    expect(ports).toEqual([input, battery]);
    expect(scopes[0]?.holds[0]?.evidence.map((e) => e.text)).toContain(extra);
    expect(groups[0]?.ports.map((e) => e.id)).toEqual(ports);
    expect(bindings.filter((b) => b.kind === 'physical_port')).toHaveLength(2);
    expect(() =>
      composePreparedConsumerDraft(
        p,
        {
          expected_job_version: 'old',
          group_id: groups[0]!.id,
          rating_ids: [],
          port_ids: [load],
          rationale: 'Check superseded load selection',
          withheld_reason: 'Testing just the diagram.',
        },
        authoredSourceInventory([p]),
      ),
    ).toThrow(/terminal/);
  });
  it.each([
    'CONT-413 has no load terminals but CONT-412 does.',
    'Load terminals are exclusive to CONT-412',
    'CONT-412 has load terminals but CONT-412B does not.',
    'CONT-413 has no load terminals',
    'CONT-412 has load terminals',
    'Only CONT-412 has load terminals',
    'Do not short the load terminals',
    'The battery connector may be wired to another battery.',
  ])('respects the subject and predicate %s', async (extra) => {
    expect((await examine({ extra })).ports).toEqual([input, battery, load]);
  });
  it('requires the owning subject when a sentence supplies the only witness', async () => {
    expect((await examine({ extra: 'CONT-412 has load terminals' }, 'missing-load')).ports).toEqual(
      [input, battery, load],
    );
    for (const extra of [
      'CONT-413 has load terminals',
      'The accessory has load terminals',
      'CONT-412 has an accessory with load terminals',
    ]) {
      expect((await examine({ extra }, 'missing-load')).ports).toEqual([input, battery]);
    }
  });
});

it('checks the applicable model and direction separately on DC and AC conversion diagrams', () => {
  const lines = [
    'Only DD-14 has DC output terminals',
    'DD-13 has no AC input connectors',
    'DD-14 lacks DC input terminals',
  ].map((text, i) => ({ text, locator: '/pdf/page/2/text/' + i }));
  expect(contrarySide(lines, 'DD-13', 'output', 'dc')).toEqual([lines[0]]);
  expect(contrarySide(lines, 'DD-13', 'input', 'ac')).toEqual([lines[1]]);
  expect(contrarySide(lines, 'DD-13', 'input', 'dc')).toEqual([]);
  expect(contrarySide(lines, 'DD-14', 'input', 'dc')).toEqual([lines[2]]);
});

it('distinguishes a conditional measurement location from conditional equipment', async () => {
  const { contrarySide } = await import('../src/structural-terminals.js');
  const test = (text: string) =>
    contrarySide([{ text, locator: '/pdf/page/3/text/1' }], 'WC-11', 'input', 'dc');
  for (const text of [
    'If voltage at the DC input terminals falls below 12 V',
    'when the voltage at the DC input terminals of the inverter has dropped to 10 V',
    'If the current through input terminals exceeds 10 A',
  ])
    expect(test(text)).toEqual([]);
  for (const text of [
    'If fitted, DC input terminals are available',
    'Only WC-12 has DC input terminals',
    'If voltage at optional DC input terminals drops to 11 V',
    'WC-11 has no DC input terminals',
  ])
    expect(test(text)).toHaveLength(1);
});

it('keeps a shared omitted object local to the absent model, on the reversed schedule', async () => {
  const { p, groups, ports } = await examine(
    { extra: 'CONT-413 has PV and load terminals but CONT-412 does not.' },
    'reversed',
  );
  expect(ports).toEqual([battery]);
  const proposal = composePreparedConsumerDraft(
    p,
    {
      group_id: groups[0]!.id,
      expected_job_version: 'test',
      rating_ids: [],
      port_ids: [battery],
      rationale: 'Check the unaffected charging group',
      withheld_reason: 'Only the diagram is under review.',
    },
    authoredSourceInventory([p]),
  );
  const { validateAuthoredDraftProposal } = await import('../src/source-grounded-authoring.js');
  const { projectAuthoredFunctionalComponent } =
    await import('../src/authored-component-projection.js');
  const { draft } = validateAuthoredDraftProposal(proposal, p);
  expect(projectAuthoredFunctionalComponent(draft).ports?.map((x) => x.id)).toEqual([
    'function.input',
    'source.charge_controller.battery',
  ]);
});
it('shares the grammatical subject across conversion sides without copying polarity', () => {
  const line = {
    text: 'DD-14 has DC output terminals but DD-13 does not.',
    locator: '/pdf/page/3/text/1',
  };
  expect(contrarySide([line], 'DD-13', 'output', 'dc')).toEqual([line]);
  expect(contrarySide([line], 'DD-14', 'output', 'dc')).toEqual([]);
  expect(contrarySide([line], 'DD-13', 'input', 'dc')).toEqual([]);
});

it('shortlists a manual-declared function without manufacturing a conversion topology or electronic rating', async () => {
  const root = await mkdtemp(join(tmpdir(), 'manual-scope-'));
  try {
    const prepare = (model = 'WI-922', scope = 'inverter/charger') =>
      prepareHtmlProduct(
        'WI-922',
        'WI-922',
        [],
        'Aster Tools',
        'metadata',
        'engineering-ingestion-contract.v24',
        root,
        {
          list: [],
          additional:
            '<section><p>This guide covers the following ' +
            scope +
            ' models:</p><ul><li>WI-923</li><li>' +
            model +
            '</li></ul></section>',
        },
      );
    const p = await prepare();
    const view = previewPreparedDesign(p);
    expect(view.groups, JSON.stringify(view.evidence.publications)).toHaveLength(1);
    const group = view.groups[0]!;
    expect(group).toMatchObject({
      role: 'inverter_charger',
      ratings: [],
      ports: [],
      function_only: expect.anything(),
    });
    const request = {
      group_id: group.id,
      rating_ids: [],
      port_ids: [],
      expected_job_version: 'fictional',
      rationale: 'Only the listed function',
      withheld_reason: 'Retain the connected obligations',
    };
    const compose = (p1: typeof p, extra = {}) =>
      composePreparedConsumerDraft(p1, { ...request, ...extra }, authoredSourceInventory([p1]));
    expect(() => compose(p)).toThrow();
    expect(() => compose(p, { confirm_function_only: true, rating_ids: ['unrelated'] })).toThrow();
    const { draft } = validateAuthoredDraftProposal(compose(p, { confirm_function_only: true }), p);
    expect(draft.facts).toHaveLength(1);
    expect(draft.facts[0]).toMatchObject({
      quantity: 'supported_function',
      engineering_use: 'source_support_only',
      locator: group.role_evidence[0]!.locator,
    });
    expect(draft.sources[0]!.identity_locator).toEqual(group.role_evidence[1]!.locator);
    const alternative = view.alternatives[0]!;
    expect(alternative).toHaveProperty('record');
    if ('record' in alternative) {
      expect(alternative.record.product_role).toBe('inverter_charger');
      expect(alternative.record.verification_status).toBe('unverified');
      expect(alternative.record.engineering_profile?.functional_model).toBeUndefined();
      expect(alternative.record.power_paths ?? []).toEqual([]);
      const result = proposeElectricalDesign({
        design: {
          schema_version: '2.0.0',
          assumptions: [],
          requirements: {
            id: 'shortlist',
            fixed_house_voltage_v: 12,
            storage: { required: true },
            loads: [
              { id: 'fan', domain: { kind: 'ac', nominal_voltage_v: 120, frequency_hz: 60 } },
            ],
            charging_sources: [
              {
                id: 'shore',
                kind: 'shore',
                domain: { kind: 'ac', nominal_voltage_v: 120, frequency_hz: 60 },
              },
            ],
          },
        },
        fixed: { inverter_charger: 'machine', inverter: 'machine', charger: 'machine' },
        equipment: [{ id: 'machine', record: alternative.record }],
        supply: ['shore', 'machine', 'fan'],
      });
      expect(result.alternatives.length).toBeGreaterThan(0);
      for (const attempt of result.alternatives) {
        expect(attempt.declarations).toMatchObject([
          { key: 'machine', declared: 'inverter_charger', authority: 'diagnostic_only' },
        ]);
        expect(attempt.roles.flatMap((r) => r.bindings)).toEqual([]);
        expect(attempt.links.map((l) => l.kind)).toEqual(['unbound', 'unbound']);
        expect(attempt.assembled).toBeUndefined();
      }
    }
    const changed = structuredClone(p);
    const pub = changed.bridge.publications![0]!;
    Object.assign(pub, { publisher: 'A conflicting issuer' });
    expect(preparedConsumerGroups(changed)).toEqual([]);
    expect(() =>
      validateAuthoredDraftProposal(compose(p, { confirm_function_only: true }), changed),
    ).toThrow();
    expect(previewPreparedDesign(p, ['supported_function']).alternatives[0]).toHaveProperty('hold');
    for (const changed of [await prepare('WI-922-A'), await prepare('WI-922', 'accessory')]) {
      expect(preparedConsumerGroups(changed)).toEqual([]);
      expect(() => compose(changed, { confirm_function_only: true })).toThrow();
    }
    expect(previewPreparedDesign(await prepare('WI-922', 'battery monitor')).groups[0]?.role).toBe(
      'monitor',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
