import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import {
  LocalSnapshotStore,
  previewPreparedDesign,
  authoredReviewSnapshot,
  preparedProtectionRevisions,
  validateAuthoredDraftProposal,
  composePreparedConsumerDraft,
  authoredSourceInventory,
} from '@expedition/ingestion';
import { FileIngestionJobStore, IngestionJobService } from '../src/index.js';

it.each([true, false])(
  'derives provisional contact scope independently of issuer authority (%s)',
  async (known) => {
    const root = await mkdtemp(join(tmpdir(), 'contact-review-'));
    try {
      const uri = 'https://www.summit.test/catalog/device';
      const name = 'Circuit Breaker XG 120VDC 8A 1P C';
      const sku = 'XT-19';
      const text =
        '<!doctype html><html><head><link rel="canonical" href="' +
        uri +
        '">' +
        (known
          ? '<script type="application/ld+json">{"@type":"Organization","name":"Summit","url":"https://www.summit.test/"}</script>'
          : '') +
        '</head><body><main><h1>' +
        name +
        '</h1><script type="application/ld+json">' +
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'Product',
          name,
          sku,
          url: uri,
        }) +
        '</script></main></body></html>';
      const bytes = new TextEncoder().encode(text);
      const store = new FileIngestionJobStore(join(root, 'jobs'));
      const runtime = new IngestionJobService({
        store,
        now: () => '2026-10-01T00:00:00Z',
        preparationRequest: () => ({
          policy: {
            retention_status: 'retained',
            snapshot_store: new LocalSnapshotStore(join(root, 'snapshots')),
          },
          adapter: {
            async capture() {
              return {
                status: 'success',
                issues: [],
                source: {
                  requested_uri: uri,
                  final_uri: uri,
                  retrieved_at: '2026-05-01T12:00:00Z',
                  media_type: 'text/html',
                  response_status: 200,
                  body: { bytes, text },
                  content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
                },
              };
            },
          },
        }),
      });
      const { id } = await runtime.createJob({
        schema_version: '1.0',
        artifact_kind: 'product_intake',
        id: 'fixture.breaker',
        manufacturer: 'Summit',
        product_model: sku,
        manufacturer_part_number: sku,
        official_product_uri: uri,
      });
      const p = (await runtime.prepareJob(id)).preparation!;
      const read = () => store.loadVersioned(id);
      const { version } = await read();
      const view = (withdraw: string[] = []) =>
        previewPreparedDesign(p, withdraw, { inspect_pending: true });
      const [group] = view().groups;
      expect(group?.ratings.map((r) => r.quantity)).toEqual([
        'nominal_current',
        'device_function',
        'voltage_rating',
        'protected_poles',
        'trip_characteristic',
      ]);
      const contacts = (w: string[] = []) => view(w).alternatives[0]?.record?.ports;
      expect(contacts()?.map((p) => p.domain)).toEqual(['dc', 'dc']);
      for (const key of ['nominal_current', 'trip_characteristic'])
        expect(contacts([key])).toEqual(contacts());
      for (const key of ['device_function', 'voltage_rating', 'protected_poles'])
        expect(contacts([key])).toBeUndefined();
      const input = {
        expected_job_version: version,
        group_id: group!.id,
        rating_ids: group!.ratings.map((r) => r.id),
        port_ids: [],
        rationale: 'Fictional marked values only.',
        withheld_reason: 'No fitted use, polarity or interruption basis.',
      };
      if (!known) {
        expect(group?.publication_pending).toBe(true);
        const pending = composePreparedConsumerDraft(
          p,
          input,
          authoredSourceInventory([p]),
          undefined,
          true,
        );
        expect(() => validateAuthoredDraftProposal(pending, p)).toThrow(/authority/);
        await expect(runtime.prepareConsumerDraft(id, input)).rejects.toThrow();
        expect((await read()).version).toBe(version);
        return;
      }
      await runtime.prepareConsumerDraft(id, input);
      const first = await read();
      const base = first.job.authored_draft_imports![0]!;
      const choices = async () => {
        const { job } = await read();
        return preparedProtectionRevisions(
          id,
          job.authored_draft_imports!,
          job.authored_fact_reviews ?? [],
        );
      };
      expect(await choices()).toEqual([]);
      await runtime.reviewAuthoredFacts(id, {
        version: 'authored-fact-review-request.v1',
        expected_job_version: first.version,
        expected_snapshot: authoredReviewSnapshot(id, base, []),
        proposal_digest: base.proposal_digest,
        actor_label: 'Fictional control',
        decisions: base.proposal.draft.facts.map((f) => ({
          fact_id: f.id,
          outcome: 'accept',
          applicability: 'exact_model',
          rationale: 'Synthetic control for this exact SKU.',
          prior_decision_digest: null,
        })),
      });
      const rows = await choices();
      expect(rows.map((r) => r.choice.use)).toEqual(['primary', 'supplemental']);
      const version2 = (await read()).version;
      const intent = {
        expected_job_version: version2,
        protection_revision: rows[0]!.choice.digest,
      };
      await expect(
        runtime.prepareConsumerDraft(id, { ...intent, protection_revision: 'unbound' }),
      ).rejects.toThrow();
      await runtime.prepareConsumerDraft(id, intent);
      const { job } = await read();
      expect(
        job.authored_draft_imports?.[1]?.proposal.draft.product.role_proposal?.protection,
      ).toMatchObject({ domains: ['dc'], poles: 1, use: 'primary' });
      expect(job.authored_fact_reviews).toHaveLength(1);
      expect(job.approval).toBeUndefined();
      await expect(runtime.prepareConsumerDraft(id, intent)).rejects.toThrow(/stale/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
