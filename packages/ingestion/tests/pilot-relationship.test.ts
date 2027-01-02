import { recordProof, type Observation } from '../../../scripts/architecture-proof.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import {
  LocalSnapshotStore,
  prepareProductionIngestReview,
  previewPreparedDesign,
  prepareInterpretationRequest,
  productReviewPlan,
} from '../src/index.js';

it('holds a scoped question without converting an unfamiliar clause into power authority [pilot]', async ({
  task,
}) => {
  const tmp = await mkdtemp(join(tmpdir(), 'held-pilot-'));
  const rows: Observation[] = [];
  try {
    const revision = '<p>Document revision: T4</p>';
    const uri = 'https://www.fiction.test/HX-34';
    for (const [id, imprint] of Object.entries({
      source_relationship: revision,
      unversioned: '',
      competing_editions: revision + '<p>Document edition: T5</p>',
      crossed_section: revision,
    })) {
      const bytes = Buffer.from(
        `<html><head><script type="application/ld+json">{"@type":"Organization","name":"Fiction","url":"https://www.fiction.test/"}</script></head><body><main><article><h1>Model: HX-34</h1><p>Order code: ZZ-HX-34</p><p>Finish: Blue</p>${imprint}<h2>DC to DC power converter</h2><section><h3>Electrical characteristics</h3><p>Continuous output power at 24 VDC input: 60 W</p><p>Input voltage range: 18 - 35 V DC</p><p>Adjustable output range: 10 - 13 V DC</p><p>Output current, rated: 5 A</p><p>Output voltage, nominal: 12 V DC</p>${id === 'crossed_section' ? '<h3>Different assembly</h3>' : ''}<p>Additional limits apply wherever endpoint D is supplied through the shared feed.</p></section></article></main></body></html>`,
      );
      const source = {
        requested_uri: uri,
        final_uri: uri,
        response_status: 200,
        media_type: 'text/html',
        retrieved_at: '2026-10-03T00:00:00Z',
        body: { bytes },
        content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
      };
      const p = await prepareProductionIngestReview({
        intake: {
          schema_version: '1.0',
          artifact_kind: 'product_intake',
          id: 'intake.fiction',
          manufacturer: 'Fiction',
          product_model: 'HX-34',
          manufacturer_part_number: 'ZZ-HX-34',
          official_product_uri: uri,
        },
        profiles: [],
        adapter: { capture: async () => ({ status: 'success', source, issues: [] }) },
        policy: {
          max_captured_candidates: 0,
          retention_status: 'retained',
          snapshot_store: new LocalSnapshotStore(tmp),
          now: () => source.retrieved_at,
        },
      });
      if (p.status !== 'review_ready') throw Error(p.status);
      const before = productReviewPlan(p);
      const pub = before.evidence.publications[0]!;
      const capture = pub.capture_digest;
      const locators = p.document_extractions[0]!.blocks.filter((b) =>
        ['paragraph', 'heading'].includes(b.kind),
      ).map((b) => b.locator.path!);
      const req = prepareInterpretationRequest(p, capture, locators);
      const citations = ['Continuous', 'Additional', 'Model:', 'Order code:'].map(
        (label) => req.input.excerpts.find((x) => x.text.startsWith(label))!.locator,
      );
      const packet = (model = 'HX-34', refs = citations) => ({
        kind: 'local-replay.v1' as const,
        capture,
        locators,
        response: JSON.stringify({
          version: 'interpretation.v1',
          request_digest: req.digest,
          suggestions: [
            {
              model,
              quantity: 'source_relationship',
              value: 'scope',
              unit: 'text',
              mode: 'all',
              basis: 'descriptive',
              direction: 'none',
              domain: 'none',
              conditions: [],
              citations: refs,
            },
          ],
        }),
      });
      const replay = packet();
      const after = productReviewPlan(p, { replay });
      const lead = after.interpretation?.leads[0];
      const count = (plan: typeof before) =>
        plan.evidence.pending_meanings.filter((x) => x.target === 'source_relationship').length;
      const observation = (id: string, result: unknown, evidence = [req.digest]) =>
        rows.push({ scenario: 'HX-34', id, result, evidence });
      expect(after.groups).toEqual(before.groups);
      expect(after.interpretation?.accepted).toEqual([]);
      expect(previewPreparedDesign(p, [], { replay }).alternatives).toEqual(
        previewPreparedDesign(p).alternatives,
      );
      if (id === 'source_relationship') {
        expect(req.input.edition).toBe('T4');
        expect(lead).toBeDefined();
        expect(count(after)).toBe(1);
        observation(
          id,
          [lead!.label, lead!.projected, lead!.qualifiers.source_conditions?.[1]],
          lead!.evidence.map((t) => t.text),
        );
        observation('withdrawn', count(productReviewPlan(p)));
        const restored = productReviewPlan(p, { replay: JSON.parse(JSON.stringify(replay)) });
        observation(
          'restored',
          count(restored),
          restored.interpretation!.leads[0]!.evidence.map((t) => t.text),
        );
        observation('foreign_model', count(productReviewPlan(p, { replay: packet('HX-35') })));
        observation(
          'missing_operand',
          count(productReviewPlan(p, { replay: packet(undefined, citations.slice(1)) })),
        );
      } else {
        if (id === 'competing_editions')
          expect(pub.publication_authority?.edition).toBe('conflict');
        observation(id, count(after));
      }
    }
    recordProof(task, 'pilot', rows);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
