import { fictionalDistribution } from './fixtures/distribution-review.js';
import { describe, expect, it } from 'vitest';
import {
  artifactDigest,
  authoredSourceInventory,
  composePreparedConsumerDraft,
  preparedConsumerGroups,
  prepareProductionIngestReview,
  validateAuthoredDraftProposal,
} from '../src/index.js';
import { controllerLayoutPdf } from './fixtures/controller-layout-pdf.js';

const mandate = fictionalDistribution({
  id: 'test.profile',
  schema_version: '1.2',
  profile_status: 'reviewed' as const,
  manufacturer: 'Project Fixture, Inc.',
  publisher: 'Independent Press',
  official_domains: ['projectfixture.test'],
  strategies: [],
  provenance: { source_artifact: 'test', observed_source_content_hash: 'sha256:' + 'a'.repeat(64) },
});

async function prepare(edition = 'DOC-11 REV A', withdrawn = false, foreignContact = false) {
  const source = controllerLayoutPdf(foreignContact ? 'foreign-publisher' : undefined, {
    extra: edition,
  });
  const job = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.controller',
      manufacturer: mandate.manufacturer,
      product_model: 'CONT-412',
      official_product_uri: source.requested_uri,
    },
    profiles: withdrawn ? [] : [mandate],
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
  if (job.status !== 'review_ready') throw Error('Expected the synthetic controller publication');
  return job;
}

function compose(job: Awaited<ReturnType<typeof prepare>>) {
  const group = preparedConsumerGroups(job)[0]!;
  expect(group.ratings).toHaveLength(4);
  const proposal = composePreparedConsumerDraft(
    job,
    {
      expected_job_version: artifactDigest(group),
      group_id: group.id,
      port_ids: group.ports.map((p) => p.id),
      rating_ids: group.ratings.map((r) => r.id),
      rationale: 'Exercise the fictional controller with the selected scope.',
      withheld_reason: 'Other statements remain outside this comparison.',
    },
    authoredSourceInventory([job]),
  );
  return validateAuthoredDraftProposal(proposal, job);
}
describe('distribution proof through ordinary prepared consumer composition', () => {
  it('retains an independent issuer, withholds stale scope and rejects altered bindings', async () => {
    const job = await prepare();
    const proposal = compose(job);
    expect(proposal.draft.sources).toHaveLength(1);
    expect(proposal.draft.sources[0]).toMatchObject({
      publisher: mandate.manufacturer,
      document_revision: 'DOC-11 REV A',
      distribution_binding: {
        manufacturer: mandate.manufacturer,
        distributor: mandate.publisher,
        publication_digest: artifactDigest(job.bridge.publications![0]),
        acquisition_digest: artifactDigest(job.acquisition.artifact),
      },
    });
    expect(proposal.draft.authority).toBe('codex_prepared_unreviewed');
    const withdrawn = await prepare(undefined, true);
    const after = compose(withdrawn);
    expect(after.draft.sources[0]!.distribution_binding).toBeUndefined();
    expect(after.draft.sources[0]!.publisher).toBe(mandate.manufacturer);
    expect(() => validateAuthoredDraftProposal(proposal, withdrawn, [job])).toThrow();
    expect(() => validateAuthoredDraftProposal(after, job)).toThrow();
    const next = await prepare('DOC-11 REV B');
    expect(compose(next).draft.sources[0]!.document_revision).toBe('DOC-11 REV B');
    expect(() => validateAuthoredDraftProposal(proposal, next)).toThrow();
    for (const key of ['publication_digest', 'acquisition_digest', 'distributor'] as const) {
      const altered = structuredClone(proposal);
      altered.draft.sources[0]!.distribution_binding![key] = 'sha256:' + 'b'.repeat(64);
      expect(() => validateAuthoredDraftProposal(altered, job)).toThrow();
    }
    const removed = structuredClone(proposal);
    delete removed.draft.sources[0]!.distribution_binding;
    expect(() => validateAuthoredDraftProposal(removed, job)).toThrow();
    const stripped = { ...job, captures: [], bridge: { ...job.bridge, publications: [] } };
    expect(() => validateAuthoredDraftProposal(removed, stripped)).toThrow();
    expect(() => validateAuthoredDraftProposal(proposal, stripped, [job])).toThrow();
    expect(() =>
      validateAuthoredDraftProposal(removed, {
        ...job,
        preparation_revision: 'engineering-ingestion-contract.v21',
      }),
    ).toThrow();
  });
  it('treats a contact as neither a competing editor nor a substitute distributor', async () => {
    const job = await prepare(undefined, false, true);
    const proposal = compose(job);
    expect(job.bridge.publications?.[0]?.issuer).toBeUndefined();
    expect(proposal.draft.sources[0]!.publisher).toBe(mandate.publisher);
    expect(proposal.draft.sources[0]!.issuer_binding).toBeUndefined();
    const withdrawn = await prepare(undefined, true, true);
    expect(preparedConsumerGroups(withdrawn)).toEqual([]);
    expect(() => validateAuthoredDraftProposal(proposal, withdrawn)).toThrow();
    const forged = structuredClone(proposal);
    delete forged.draft.sources[0]!.distribution_binding;
    forged.draft.sources[0]!.publisher = mandate.manufacturer;
    expect(() => validateAuthoredDraftProposal(forged, job)).toThrow();
  });
});
