import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  artifactDigest,
  LocalSnapshotStore,
  preparedEngineeringRatings,
  preparedPublicationEvidence,
} from '@expedition/ingestion';
import { layoutPdfSource } from '../../ingestion/tests/fixtures/layout-pdf.js';
import { FileIngestionJobStore } from '../src/job-store.js';
import { IngestionJobService } from '../src/job-service.js';
import { makePublicationEvent, publicationReviewScope } from '../src/publication-review.js';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

// The synthetic source is prepared through the ordinary runtime. The review
// actor can choose how to use the publication for comparison, but cannot
// assert an unobserved issuing organization or change the source document.
async function run(publicationLines: readonly string[]) {
  const root = await mkdtemp(join(tmpdir(), 'publication-review-'));
  roots.push(root);
  const store = new FileIngestionJobStore(join(root, 'jobs'));
  const source = layoutPdfSource({ publicationLines });
  const service = new IngestionJobService({
    store,
    preparationRequest: () => ({
      adapter: {
        async capture() {
          return { status: 'success', issues: [], source };
        },
      },
      policy: {
        retention_status: 'retained',
        snapshot_store: new LocalSnapshotStore(join(root, 'snapshots')),
      },
    }),
  });
  const { id } = await service.createJob({
    schema_version: '1.0',
    artifact_kind: 'product_intake',
    id: 'intake.publication-review',
    manufacturer: 'Example',
    product_model: 'EX-42',
    official_product_uri: source.final_uri,
  });
  await service.prepareJob(id);
  const { job, version } = await store.loadVersioned(id);
  const p = job.preparation;
  if (p?.status !== 'review_ready')
    throw Error(job.error?.message ?? 'Expected the fixture to prepare');
  const rows = preparedPublicationEvidence(p);
  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  const view = publicationReviewScope(job, row);
  if (!view) throw Error('Expected a scoped publication question');
  const intent = {
    expected_job_version: version,
    scope: view.scope,
    decision: 'retain_for_comparison' as const,
    rationale:
      'The printed model and document number identify the table for comparison. Distribution remains unresolved.',
  };
  return { root, service, store, job, id, p, row, view, intent };
}

describe('publication disposition for one exact captured edition', () => {
  it('records one comparison choice covering the statements, without changing projection or approving a product', async () => {
    const { root, service, store, id, p, row, view, intent } = await run(['QA-009 REV G']);
    expect(row).toMatchObject({
      model: 'EX-42',
      edition: 'QA-009 REV G',
      distribution: 'submitted_source',
      review_evidence: { eligibility: 'needs_distribution' },
    });
    expect(row.publisher).toBeUndefined();
    expect(row.issuer).toBeUndefined();
    expect(row.distributor).toBeUndefined();
    expect(view.can_retain).toBe(true);
    expect(view.fact_ids).toHaveLength(3);
    expect(view.proposal_ids.toSorted()).toEqual(p.proposals.map((q) => q.id).sort());
    expect(view.fact_ids.toSorted()).toEqual(p.qualified_facts.map((f) => f.id).sort());
    expect(p.bridge.projected_proposal_ids).toEqual([]);
    expect(preparedEngineeringRatings(p)).toEqual([]);
    for (const change of [
      { issuer: 'Example' },
      { decision: 'approve' },
      { decision: 'withdraw' },
      { rationale: '  ' },
    ]) {
      await expect(
        service.reviewPublication(id, { ...intent, ...change }, 'fixture reviewer'),
      ).rejects.toThrow();
    }
    await expect(service.reviewPublication(id, intent, '')).rejects.toThrow();
    await service.reviewPublication(id, intent, 'fixture reviewer');
    const restarted = new FileIngestionJobStore(join(root, 'jobs'));
    const { job, version } = await restarted.loadVersioned(id);
    expect(job.publication_reviews).toHaveLength(1);
    expect(job.publication_reviews![0]).toMatchObject({
      decision: 'retain_for_comparison',
      actor_label: 'fixture reviewer',
      scope: view.scope,
      binding: { job_id: id, publication: row },
    });
    expect(publicationReviewScope(job, row)?.current).toBe('retain_for_comparison');
    expect(job.state).toBe('review_ready');
    expect(job.preparation).toEqual(p);
    expect(job.authored_draft_imports).toBeUndefined();
    expect(job.approval).toBeUndefined();
    await expect(service.reviewPublication(id, intent, 'fixture reviewer')).rejects.toThrow(
      /stale/i,
    );
    await expect(store.save({ ...job, publication_reviews: [] }, version)).rejects.toThrow();
    const withdrawn = await service.reviewPublication(
      id,
      {
        ...intent,
        decision: 'withdraw',
        expected_job_version: version,
        rationale: 'The comparison is withdrawn pending independent evidence.',
      },
      'fixture reviewer',
    );
    expect(withdrawn.publication_reviews).toHaveLength(2);
    expect(withdrawn.publication_reviews![1]!.previous).toBe(
      artifactDigest(job.publication_reviews![0]),
    );
    expect(publicationReviewScope(withdrawn, row)?.current).toBeUndefined();
    expect(withdrawn.preparation).toEqual(p);
    expect((await restarted.load(id)).publication_reviews).toEqual(withdrawn.publication_reviews);
  });

  it.each([
    { footer: ['Issued by Example'] },
    { footer: ['QA-009 REV G', 'QA-009 REV H'] },
    { footer: ['QA-009 REV G', 'Issuer: Other'] },
  ])('preserves missing or conflicting evidence for $footer', async ({ footer }) => {
    const { id, service, row, view, intent, p } = await run(footer);
    expect(view.can_retain).toBe(false);
    expect(row.publisher).toBeUndefined();
    await expect(service.reviewPublication(id, intent, 'fixture reviewer')).rejects.toThrow();
    const held = await service.reviewPublication(
      id,
      {
        ...intent,
        decision: 'seek_proof',
        rationale: 'Obtain a controlled edition and consistent issuer declaration.',
      },
      'fixture reviewer',
    );
    expect(publicationReviewScope(held, row)?.current).toBe('seek_proof');
    expect(held.preparation).toEqual(p);
    expect(held.approval).toBeUndefined();
  });

  it('refuses transfer to different bytes, an amended edition or modified statements', async () => {
    const { job, p, intent } = await run(['QA-009 REV G']);
    for (const footer of [['QA-009 REV H'], ['QA-009 REV G', 'See also the accessory manual.']]) {
      const other = await run(footer);
      expect(other.row.content_digest).not.toBe(preparedPublicationEvidence(p)[0]!.content_digest);
      expect(() =>
        makePublicationEvent(
          { ...job, preparation: other.p },
          intent,
          'fixture reviewer',
          job.updated_at,
        ),
      ).toThrow();
    }
    const mutate = (preparation: typeof p) =>
      makePublicationEvent({ ...job, preparation }, intent, 'fixture reviewer', job.updated_at);
    const damaged = structuredClone(p);
    damaged.acquisition.seed_capture.source!.body.bytes[0] ^= 1;
    expect(() => mutate(damaged)).toThrow(/bytes/i);
    expect(() => mutate({ ...p, qualified_facts: p.qualified_facts.slice(1) })).toThrow();
    expect(() => mutate({ ...p, bridge: { ...p.bridge, publications: [] } })).toThrow();
  });
});

it('binds a comparison to the retained bytes without supplying a release or conferring authority', async () => {
  const { view, intent, service, id, p, store, row } = await run(['Issued by Example']);
  expect(row.edition).toBeUndefined();
  expect(view.can_retain).toBe(false);
  expect(view.can_compare_capture).toBe(true);
  const decision = {
    ...intent,
    decision: 'compare_capture_only' as const,
    rationale: 'Compare these exact captured bytes pending a dated imprint.',
  };
  await service.reviewPublication(id, decision, 'fixture reviewer');
  const reopened = await store.load(id);
  expect(publicationReviewScope(reopened, row)?.current).toBe('compare_capture_only');
  expect(reopened.preparation).toEqual(p);
  expect(reopened.approval).toBeUndefined();
  await expect(service.reviewPublication(id, decision, 'fixture reviewer')).rejects.toThrow();
  const competing = await run(['QA-009 REV G', 'QA-009 REV H']);
  expect(competing.view.can_compare_capture).toBeUndefined();
  await expect(
    competing.service.reviewPublication(
      competing.id,
      { ...competing.intent, decision: 'compare_capture_only' },
      'fixture reviewer',
    ),
  ).rejects.toThrow();
});
