import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  LocalSnapshotStore,
  prepareProductionIngestReview,
  previewPreparedDesign,
} from '../src/index.js';

it('keeps an exact meter range when a separate native table extraction owns the row', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scope-meter-'));
  try {
    const uri = 'https://summit.test/specification';
    for (const model of ['EX-1', 'EX-2']) {
      const html =
        '<html><head><script type="application/ld+json">' +
        JSON.stringify({ '@type': 'Organization', name: 'Summit', url: 'https://summit.test/' }) +
        '</script></head><body><main><h1>Monitor products</h1><p>The Remote Meter (' +
        model +
        ') provides convenient monitoring of compatible controllers.</p><table><thead><tr><th>Model</th><th>EX-1</th></tr></thead><tfoot><tr><td></td><td>*Accessories available separately.</td></tr></tfoot><tbody><tr><th>Minimum Operating Voltage</th><td>8V</td></tr><tr><th>Operating Temperature Range</th><td>-20 C to +55 C</td></tr></tbody></table></main></body></html>';
      const bytes = new TextEncoder().encode(html);
      const src = {
        requested_uri: uri,
        final_uri: uri,
        response_status: 200,
        media_type: 'text/html',
        retrieved_at: '2026-10-01T00:00:00Z',
        body: { bytes },
        content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
      };
      const p = await prepareProductionIngestReview({
        policy: {
          retention_status: 'retained',
          snapshot_store: new LocalSnapshotStore(root),
          max_captured_candidates: 0,
        },
        intake: {
          schema_version: '1.0',
          artifact_kind: 'product_intake',
          id: 'intake.summit',
          manufacturer: 'Summit',
          product_model: 'EX-1',
          manufacturer_part_number: 'EX-1',
          official_product_uri: uri,
        },
        adapter: {
          async capture() {
            return { status: 'success', source: src, issues: [] };
          },
        },
      });
      if (p.status !== 'review_ready') throw Error(p.status);
      expect(p.document_extractions).toHaveLength(2);
      const view = previewPreparedDesign(p);
      if (model === 'EX-2') {
        expect(view.groups).toHaveLength(0);
        continue;
      }
      const group = view.groups[0];
      expect(group?.role).toBe('monitor');
      expect(group?.ports).toHaveLength(0);
      expect(group?.logical).toHaveLength(0);
      expect(group?.ratings.map((r) => r.quantity)).toEqual(['ambient_temperature_range']);
      expect(view.alternatives[0]?.record?.verification_status).toBe('unverified');
      expect(
        previewPreparedDesign(p, ['ambient_temperature_range']).alternatives[0]?.record,
      ).toBeUndefined();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
