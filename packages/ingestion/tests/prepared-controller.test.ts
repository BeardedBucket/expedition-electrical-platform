import { describe, expect, it } from 'vitest';
import {
  artifactDigest,
  consumerReviewContext,
  authoredSourceInventory,
  composePreparedConsumerDraft,
  preparedConsumerGroups,
  prepareProductionIngestReview,
  publicationBindingReview,
  validateAuthoredDraftProposal,
  type PreparedConsumerGroup,
} from '../src/index.js';
import { projectAuthoredFunctionalComponent } from '../src/authored-component-projection.js';
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';

async function preparation(
  change?: Parameters<typeof controllerLayoutPdf>[0],
  product_model = 'CONT-412',
) {
  const source = controllerLayoutPdf(change);
  const snapshots = new Map<string, Uint8Array>();
  const job = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.controller',
      manufacturer: 'Project Fixture, Inc.',
      product_model,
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
        async writeSnapshot(bytes, digest) {
          const reference = 'snapshot://sha256/' + digest.slice(7);
          snapshots.set(reference, bytes.slice());
          return { reference, digest };
        },
        async readSnapshot(reference) {
          return snapshots.get(reference)!.slice();
        },
      },
    },
  });
  if (job.status !== 'review_ready') throw Error('Expected a reviewable publication');
  return { source, job, groups: preparedConsumerGroups(job) };
}

// The fixture selects source IDs only. Neither converted values, model-column
// numbers, terminal mappings nor voltage alternatives are passed as answers.
function selection(group: PreparedConsumerGroup) {
  return {
    expected_job_version: artifactDigest(group),
    group_id: group.id,
    rating_ids: group.ratings.map((r) => r.id),
    port_ids: group.ports.map((p) => p.id),
    rationale: 'Exercise the fictional controller and its separately identified terminals.',
    withheld_reason: 'Leave anything beyond this test scope in the source inventory.',
  };
}

describe('prepared controller terminal and rating scope', () => {
  it('composes the exact model, source terminals, class alternatives and evidence without retyping', async () => {
    const { job, source, groups } = await preparation();
    expect(groups).toHaveLength(1);
    const group = groups[0]!;
    expect(group).toMatchObject({
      model: 'CONT-412',
      role: 'solar_charge_controller',
      publisher: 'Project Fixture, Inc.',
      digest: source.content_hash,
      role_evidence: [{ text: 'MPPT Solar Charge Controller', locator: '/pdf/page/1/text/1' }],
    });
    expect(group.ports.map((p) => [p.id, p.direction, p.evidence[0]?.text])).toEqual(
      expect.arrayContaining([
        ['charge_controller.input', 'input', 'PV Terminals'],
        ['charge_controller.battery', 'output', 'Battery terminals'],
        ['charge_controller.load', 'output', 'Load terminals'],
      ]),
    );
    const bindings = publicationBindingReview(job).filter((b) => b.kind === 'physical_port');
    expect(bindings.map((b) => [b.value, b.direction, b.evidence[0]?.locator])).toEqual(
      group.ports.map((p) => [p.label, p.direction, p.evidence[0]?.locator]),
    );
    expect(
      bindings.every((b) => b.scope === 'family_review' && b.digest === source.content_hash),
    ).toBe(true);
    expect(group.ratings).toHaveLength(4);
    for (const row of group.ratings) {
      expect(row.question).toBeTruthy();
      expect(row.evidence).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            text: 'CONT-412',
            locator: expect.stringMatching(/^\/pdf\/page\/1\/text\//),
          }),
          expect.objectContaining({ text: 'Electrical Parameters' }),
        ]),
      );
    }
    const proposal = composePreparedConsumerDraft(
      job,
      selection(group),
      authoredSourceInventory([job]),
    );
    const { draft, proofs } = validateAuthoredDraftProposal(proposal, job);
    expect(draft.authority).toBe('codex_prepared_unreviewed');
    expect(draft.product.role_proposal?.product_role).toBe('solar_charge_controller');
    const rated = draft.facts.filter((f) => f.basis === 'rated');
    expect(rated).toHaveLength(4);
    for (const [quantity, mode, value, unit, volts, literal] of [
      ['charge_power_limit', 'charging', 320, 'W', 12, '320W/12V'],
      ['charge_power_limit', 'charging', 640, 'W', 24, '640W/24V'],
      ['rated_charge_current', 'charging', 25, 'A', null, '25A'],
      ['rated_discharge_current', 'load_output', 16, 'A', null, '16A'],
    ] as const) {
      const fact = rated.find((f) => f.original.source_literal === literal);
      expect(fact).toMatchObject({
        quantity,
        mode,
        normalized: { value, unit },
        direction: 'output',
        electrical_domain: 'dc',
        conditions: volts ? [{ key: 'battery_voltage_v', value: volts, unit: 'V' }] : [],
        context_digest: source.content_hash,
        disposition: 'typed_consumer',
      });
      expect(proofs).toContainEqual({
        source_id: fact!.source_id,
        locator: fact!.locator,
        context_digest: source.content_hash,
        start_byte: 0,
        end_byte: source.body.bytes.length,
      });
    }
    for (const port of draft.ports!) {
      expect(port.voltage_v).toBeUndefined();
      expect(draft.facts.find((f) => port.source_fact_ids.includes(f.id))).toMatchObject({
        quantity: 'functional_terminal_role',
        normalized: { value: port.id, unit: 'text' },
        basis: 'descriptive',
        direction: port.direction,
        electrical_domain: port.domain,
      });
    }
    const selected = selection(group);
    for (const key of ['charge_controller.load'])
      expect(() =>
        composePreparedConsumerDraft(
          job,
          {
            ...selected,
            port_ids: selected.port_ids.filter((id) => id !== key),
          },
          authoredSourceInventory([job]),
        ),
      ).toThrow();
  });

  it('preserves model evidence when columns move and refuses cross-capture and sibling IDs', async () => {
    const a = await preparation();
    const b = await preparation('reversed');
    const sibling = await preparation(undefined, 'CONT-413');
    const values = (g: PreparedConsumerGroup) =>
      g.ratings.map((r) => Number(r.value)).sort((x, y) => x - y);
    expect(values(b.groups[0]!)).toEqual([16, 25, 320, 640]);
    expect(values(sibling.groups[0]!)).toEqual([20, 35, 460, 920]);
    for (const other of [b, sibling])
      expect(() =>
        composePreparedConsumerDraft(
          other.job,
          selection(a.groups[0]!),
          authoredSourceInventory([other.job]),
        ),
      ).toThrow();
  });

  it('keeps the charging evidence when the independent load interface is withdrawn', async () => {
    const { job, groups } = await preparation('missing-load');
    const group = groups[0]!;
    expect(group.ports.map((p) => p.id)).toContain('charge_controller.battery');
    expect(group.ports.map((p) => p.id)).not.toContain('charge_controller.load');
    const inventory = authoredSourceInventory([job]);
    const request = selection(group);
    expect(() => composePreparedConsumerDraft(job, request, inventory)).toThrow();
    const proposal = composePreparedConsumerDraft(
      job,
      {
        ...request,
        rating_ids: group.ratings
          .filter((r) => r.requires_port !== 'charge_controller.load')
          .map((r) => r.id),
      },
      inventory,
    );
    const draft = validateAuthoredDraftProposal(proposal, job).draft;
    expect(draft.facts.filter((f) => f.basis === 'rated')).toHaveLength(3);
    expect(draft.facts.some((f) => f.quantity === 'rated_discharge_current')).toBe(false);
    expect(proposal.source_coverage?.dispositions).toContainEqual(
      expect.objectContaining({
        outcome: 'unresolved',
        rationale: expect.stringContaining('Pending scope review.'),
      }),
    );
  });

  it('keeps independent battery and load interfaces while rejecting a sibling figure', async () => {
    const missing = await preparation('missing-pv');
    expect(missing.groups[0]?.ports.map((p) => p.id)).toEqual([
      'charge_controller.battery',
      'charge_controller.load',
    ]);
    const sibling = await preparation('sibling-figure');
    expect(sibling.groups[0]?.ports).toEqual([]);
    expect(publicationBindingReview(sibling.job).filter((b) => b.kind === 'physical_port')).toEqual(
      [],
    );
    expect(sibling.groups[0]?.ratings).toHaveLength(4);
    expect(() =>
      composePreparedConsumerDraft(
        sibling.job,
        selection(sibling.groups[0]!),
        authoredSourceInventory([sibling.job]),
      ),
    ).toThrow(/terminal/);
  });

  it('withholds unowned cells, foreign publisher evidence and charge units of Ah', async () => {
    for (const change of ['duplicate-model', 'foreign-publisher'] as const)
      expect((await preparation(change)).groups).toEqual([]);
    const { groups } = await preparation('wrong-units');
    expect(groups[0]?.ratings.map((r) => r.quantity)).not.toContain('rated_charge_current');
    expect(groups[0]?.ratings.map((r) => r.quantity)).toContain('rated_discharge_current');
  });
});

it.each([undefined, 'reversed'] as const)(
  'shows only same-point sibling evidence in either order (%s)',
  async (change) => {
    const { job, groups } = await preparation(change);
    const context = consumerReviewContext(job, groups[0]!)!;
    for (const [value, neighbor] of [
      ['320W/12V', '460W/12V'],
      ['640W/24V', '920W/24V'],
      ['16A', '20A'],
      ['25A', '35A'],
    ]) {
      const row = context.ratings.find((t) => t.raw_value === value)!;
      expect(row.adjacent).toMatchObject([{ model: 'CONT-413', value: neighbor }]);
      expect(row.evidence.filter((e) => e.role === 'value').map((e) => e.text)).toEqual([value]);
      expect(row.adjacent[0].locator).not.toEqual(
        row.evidence.find((e) => e.role === 'value')?.locator,
      );
    }
  },
);

it('retains the terminal binding independently of all four ratings, or withholds only the unbound statement', async () => {
  const {
    job,
    groups: [group],
  } = await preparation('missing-load');
  const base = selection(group!);
  const inventory = authoredSourceInventory([job]);
  const validate = (options: Partial<typeof base> & { retain_unbound_ids?: string[] }) => {
    const proposal = composePreparedConsumerDraft(job, { ...base, ...options }, inventory);
    return validateAuthoredDraftProposal(proposal, job).draft;
  };
  const terminals = validate({ rating_ids: [] });
  expect(terminals.ports).toHaveLength(2);
  expect(terminals.facts.map((f) => f.quantity)).toEqual([
    'supported_function',
    'functional_terminal_role',
    'functional_terminal_role',
  ]);
  const load = group!.ratings.find((r) => r.quantity === 'rated_discharge_current')!;
  const scoped = validate({ retain_unbound_ids: [load.id] });
  expect(scoped.facts.find((f) => f.quantity === load.quantity)).toMatchObject({
    engineering_use: 'source_support_only',
    scope: {
      restrictions: [
        { reason: 'missing_condition', detail: expect.stringContaining('charge_controller.load') },
      ],
    },
  });
  expect(scoped.facts.filter((f) => f.basis === 'rated' && !f.engineering_use)).toHaveLength(3);
  expect(() => validate({ retain_unbound_ids: ['missing'] })).toThrow();
  expect(() => validate({ rating_ids: [], port_ids: [] })).toThrow();
});

it('binds only intrinsic charging, rejects crossed scope and preserves the historical interpretation', async () => {
  const {
    job,
    groups: [group],
  } = await preparation('sibling-figure');
  const charging = group!.ratings.filter(
    (r) => r.electrical_interface === 'charge_controller.battery',
  );
  expect(charging.length).toBe(3);
  const proposal = composePreparedConsumerDraft(
    job,
    { ...selection(group!), port_ids: [], rating_ids: charging.map((r) => r.id) },
    authoredSourceInventory([job]),
  );
  const { draft } = validateAuthoredDraftProposal(proposal, job);
  const actual = projectAuthoredFunctionalComponent(draft);
  expect(actual.ports!.map((p) => p.id)).toEqual(['function.input', 'function.battery']);
  expect(actual.power_paths).toHaveLength(1);
  expect(
    actual.engineering_profile!.functional_model!.functions[0]!.interfaces.every(
      (i) => i.physical_terminal_status === 'unknown',
    ),
  ).toBe(true);
  const crossed = structuredClone(draft);
  crossed.facts.find((f) => f.quantity === 'rated_charge_current')!.scope!.electrical_interface =
    'inverter.input';
  expect(() => projectAuthoredFunctionalComponent(crossed)).toThrow(/Electrical role/);
  const prior = structuredClone(draft);
  for (const f of prior.facts) delete f.scope;
  expect(projectAuthoredFunctionalComponent(prior).power_paths ?? []).toHaveLength(0);
});
