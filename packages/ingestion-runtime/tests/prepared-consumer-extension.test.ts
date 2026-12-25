// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LocalSnapshotStore,
  artifactDigest,
  authoredReviewProgress,
  authoredReviewSnapshot,
  preparedConsumerGroups,
  preparedRatingFactId,
  reconcileAuthoredEngineeringScope,
  type AuthoredFactDecision,
  type AuthoredFactReviewRequest,
} from '@expedition/ingestion';
import { controllerLayoutPdf } from '../../ingestion/tests/fixtures/controller-layout-pdf.js';
import { IngestionJobService, type IngestionJob } from '../src/job-service.js';
import {
  FileIngestionJobStore,
  ingestionJobVersion,
  JobStoreConflictError,
} from '../src/job-store.js';
import { preparedConsumerExtension } from '../src/prepared-consumer-extension.js';

const roots: string[] = [];
afterEach(async () => {
  for (const path of roots.splice(0)) {
    if (
      dirname(resolve(path)) !== resolve(tmpdir()) ||
      !basename(path).startsWith('consumer-scope-')
    )
      throw Error('Unowned fixture directory');
    await rm(path, { recursive: true, force: true });
  }
});

const active = (job: IngestionJob) => job.authored_draft_imports!.at(-1)!;
const progress = (job: IngestionJob) =>
  authoredReviewProgress(active(job), job.authored_fact_reviews ?? []);
const selected = (job: IngestionJob) =>
  reconcileAuthoredEngineeringScope(active(job), job.authored_fact_reviews ?? [])
    .engineering_fact_ids;
const latest = (job: IngestionJob, id: string) => progress(job).find((r) => r.fact.id === id)!;

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'consumer-scope-'));
  roots.push(root);
  const source = controllerLayoutPdf();
  const open = () =>
    new IngestionJobService({
      store: new FileIngestionJobStore(join(root, 'jobs')),
      preparationRequest: () => ({
        adapter: {
          async capture() {
            return { status: 'success', issues: [], source };
          },
        },
        policy: {
          retention_status: 'retained',
          max_captured_candidates: 0,
          snapshot_store: new LocalSnapshotStore(join(root, 'snapshots')),
        },
      }),
    });
  const service = open();
  const { id } = await service.createJob({
    schema_version: '1.0',
    artifact_kind: 'product_intake',
    id: 'synthetic.controller',
    manufacturer: 'Project Fixture, Inc.',
    product_model: 'CONT-412',
    official_product_uri: source.requested_uri,
  });
  const initial = await service.prepareJob(id);
  const group = preparedConsumerGroups(initial.preparation!)[0]!;
  const byClass = (volts: number) =>
    group.ratings.find(
      (rating) =>
        rating.quantity === 'charge_power_limit' &&
        rating.conditions.some(
          (c) => c.key === 'battery_voltage_v' && c.value === volts && c.unit === 'V',
        ),
    )!;
  const charging = group.ratings.find((rating) => rating.quantity === 'rated_charge_current')!;
  const load = group.ratings.find((rating) => rating.quantity === 'rated_discharge_current')!;
  const add = (job: IngestionJob, rating_ids: string[], port_ids: string[], acknowledge = false) =>
    open().prepareConsumerDraft(id, {
      expected_job_version: ingestionJobVersion(job),
      group_id: group.id,
      rating_ids,
      port_ids,
      rationale: 'Inspect the selected source scope in the fictional controller.',
      withheld_reason: 'Leave other publication evidence pending.',
      ...(acknowledge ? { acknowledge_rereview: true } : {}),
    });
  const decide = (
    job: IngestionJob,
    fact_id: string,
    change: Pick<
      AuthoredFactDecision,
      'outcome' | 'rationale' | 'applicability' | 'corrected_fact'
    >,
  ) => {
    const request: AuthoredFactReviewRequest = {
      version: 'authored-fact-review-request.v1',
      actor_label: 'Synthetic fixture only',
      expected_job_version: ingestionJobVersion(job),
      expected_snapshot: authoredReviewSnapshot(id, active(job), job.authored_fact_reviews ?? []),
      proposal_digest: active(job).proposal_digest,
      decisions: [
        {
          fact_id,
          prior_decision_digest: latest(job, fact_id).review?.decision_digest ?? null,
          ...change,
        },
      ],
    };
    return open().reviewAuthoredFacts(id, request);
  };
  return { initial, group, charging, load, byClass, add, decide, reload: () => open().getJob(id) };
}

const accepted = {
  outcome: 'accept',
  applicability: 'exact_model',
  rationale: 'Checked the selected fictional model column.',
} as const;

describe('append-only review of prepared source groups', () => {
  // This multi-revision test reloads the retained PDF and job after durable
  // writes. It reached 5.28 s in the Windows suite. Allow roughly three times
  // that elapsed time for shared disk scheduling. Keep the default for single
  // revisions and revisit if the workflow no longer reopens each snapshot.
  it('extends a partial scope with new IDs only, preserving proofs, prior history and the re-review boundary', async () => {
    const { initial, group, charging, byClass, add, decide, reload } = await fixture();
    const battery = charging.electrical_interface!;
    await expect(add(initial, [], [])).rejects.toThrow();
    await expect(add(initial, [charging.id], ['unidentified'])).rejects.toThrow(/terminal/i);
    const first = await add(initial, [charging.id], [battery]);
    expect(active(first).proposal.source_coverage!.dispositions).toHaveLength(3);
    expect(
      active(first).proposal.source_coverage!.dispositions.every((d) => d.outcome === 'unresolved'),
    ).toBe(true);
    expect(selected(first)).toEqual([]);
    expect(preparedConsumerExtension(first)).toEqual({
      group_id: group.id,
      rating_ids: [charging.id],
      port_ids: [battery],
      requires_rereview: false,
    });
    // Even a freshly digested custom proposal with these exact rating IDs
    // cannot be treated as the replayed preparation when its scope differs.
    const prior = active(first);
    const altered = structuredClone(prior.proposal);
    altered.draft.facts.find((f) => f.quantity === charging.quantity)!.conditions = [
      { key: 'battery_voltage_v', unit: 'V', value: 24 },
    ];
    expect(
      preparedConsumerExtension({
        ...first,
        authored_draft_imports: [
          { ...prior, proposal: altered, proposal_digest: artifactDigest(altered) },
        ],
      }),
    ).toBeUndefined();
    await expect(add(initial, [byClass(12).id], [battery])).rejects.toBeInstanceOf(
      JobStoreConflictError,
    );
    await expect(add(first, [charging.id], [])).rejects.toThrow(/additional/i);
    await expect(add(first, ['another-publication'], [])).rejects.toThrow(/foreign/i);
    const second = await add(first, [byClass(12).id], []);
    const terminal = group.ports.find((p) => p.direction === 'input')!;
    const third = await add(second, [], [terminal.id]);
    expect(active(third).proposal.draft.facts).toEqual(
      expect.arrayContaining(active(first).proposal.draft.facts),
    );
    expect(active(third).proposal.proofs).toEqual(
      expect.arrayContaining(active(first).proposal.proofs),
    );
    expect(active(third).proposal.draft.ports?.map((p) => p.id)).toContain(terminal.id);
    expect(third.authored_fact_reviews).toBeUndefined();
    const charge = preparedRatingFactId(charging.id, charging.quantity);
    const reviewed = await decide(third, charge, accepted);
    expect(selected(reviewed)).toEqual([charge]);
    expect(preparedConsumerExtension(reviewed)?.requires_rereview).toBe(true);
    await expect(add(reviewed, [byClass(24).id], [])).rejects.toThrow(/fresh review/i);
    const expanded = await add(reviewed, [byClass(24).id], [], true);
    expect(expanded.authored_fact_reviews).toEqual(reviewed.authored_fact_reviews);
    expect(expanded.authored_draft_imports!.slice(0, -1)).toEqual(reviewed.authored_draft_imports);
    expect(active(expanded).proposal.draft.facts).toEqual(
      expect.arrayContaining(active(reviewed).proposal.draft.facts),
    );
    expect(progress(expanded).every((item) => item.review === null)).toBe(true);
    expect(selected(expanded)).toEqual([]);
    expect(
      active(expanded)
        .proposal.draft.facts.filter((f) => f.quantity === 'charge_power_limit')
        .map((f) => [f.normalized.value, f.conditions[0]?.value]),
    ).toEqual([
      [320, 12],
      [640, 24],
    ]);
    expect(artifactDigest((await reload()).preparation)).toBe(artifactDigest(initial.preparation));
    expect(expanded.approval).toBeUndefined();
    expect(expanded.finalization_request).toBeUndefined();
  }, 15_000);

  it('narrows, rejects and withdraws one premise at a time without changing the other decisions', async () => {
    const { initial, group, charging, load, byClass, add, decide, reload } = await fixture();
    const draft = await add(
      initial,
      group.ratings.map((r) => r.id),
      group.ports.map((p) => p.id),
    );
    const id = (r: typeof charging) => preparedRatingFactId(r.id, r.quantity);
    const keep = id(charging),
      exclude = id(load),
      twelve = id(byClass(12)),
      twentyFour = id(byClass(24));
    const acceptedCurrent = await decide(draft, keep, accepted);
    const acceptedClass = await decide(acceptedCurrent, twelve, accepted);
    const stable = latest(acceptedClass, keep);
    const published = latest(draft, twentyFour).fact;
    const narrow = {
      outcome: 'correct',
      applicability: 'conditional',
      rationale: 'Confirm the second voltage class separately before use.',
      corrected_fact: {
        ...published,
        unresolved_conditions: ['Check the second test configuration.'],
      },
    } satisfies Parameters<typeof decide>[2];
    await expect(
      decide(acceptedClass, twentyFour, {
        ...narrow,
        corrected_fact: {
          ...published,
          original: { ...published.original, source_literal: 'Sibling model value' },
        },
      }),
    ).rejects.toThrow(/literal/i);
    const corrected = await decide(acceptedClass, twentyFour, narrow);
    expect(latest(corrected, twentyFour).effective_fact).toEqual(narrow.corrected_fact);
    expect(latest(corrected, twelve)).toEqual(latest(acceptedClass, twelve));
    const rejected = await decide(corrected, exclude, {
      outcome: 'reject',
      applicability: 'not_applicable',
      rationale: 'Load output outside this charging-only scope.',
    });
    expect(latest(rejected, exclude).review?.decision.outcome).toBe('reject');
    expect(selected(rejected)).toEqual([keep, twelve].sort());
    const withdrawn = await decide(rejected, twelve, {
      outcome: 'defer',
      applicability: 'ambiguous',
      rationale: 'Withdraw acceptance pending a check of the system class.',
    });
    expect(latest(withdrawn, twelve).review?.decision).toMatchObject({
      outcome: 'defer',
      prior_decision_digest: latest(acceptedClass, twelve).review!.decision_digest,
    });
    expect(selected(withdrawn)).toEqual([keep]);
    for (const revision of [corrected, rejected, withdrawn, await reload()]) {
      expect(latest(revision, keep)).toEqual(stable);
      expect(latest(revision, twentyFour)).toEqual(latest(corrected, twentyFour));
      expect(
        progress(revision).filter(
          (r) => r.fact.quantity === 'functional_terminal_role' && !r.review,
        ),
      ).toHaveLength(3);
      expect(revision.authored_draft_imports).toEqual(draft.authored_draft_imports);
      expect(revision.approval).toBeUndefined();
      expect(revision.final_result).toBeUndefined();
    }
  });
});

it('starts with one witnessed terminal without preselecting or importing a rating', async () => {
  const { initial, charging, add, reload } = await fixture();
  const battery = charging.electrical_interface!;
  const first = await add(initial, [], [battery]);
  expect(active(first).proposal.draft.facts.map((f) => f.quantity)).toEqual([
    'supported_function',
    'functional_terminal_role',
  ]);
  expect(selected(first)).toEqual([]);
  const saved = await reload();
  expect(preparedConsumerExtension(saved)).toMatchObject({ port_ids: [battery], rating_ids: [] });
  await expect(add(initial, [charging.id], [])).rejects.toThrow(/stale/);
  const second = await add(saved, [charging.id], []);
  expect(active(second).proposal.draft.facts.map((f) => f.quantity)).toContain(charging.quantity);
  expect(selected(second)).toEqual([]);
});
