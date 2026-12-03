import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { LegacyReviewService } from '../src/legacy-review-service.js';
import {
  createMaintenanceAuthority,
  LegacyReviewService as ProductionLegacyReviewService,
} from '@expedition/ingestion-runtime';
import { createOperatorApi } from '../../../apps/ingestion-admin/server/api.js';
import { once } from 'node:events';
it('persists attributable CAS-bound reconciliation without changing canonical authority', async () => {
  const root = await mkdtemp(join(tmpdir(), 'legacy-ledger-test-'));
  const file = join(root, 'fixture.product.yaml');
  const original = JSON.stringify({
    id: 'fixture.product',
    manufacturer: 'Synthetic',
    model: 'Product',
    verification_status: 'unverified',
    source_refs: [
      { id: 'manual', uri: 'https://example.test/manual', review_id: 'historical.reference.only' },
    ],
  });
  try {
    await writeFile(file, original);
    const service = new LegacyReviewService(root, join(root, 'ledger'));
    const before = await service.preview('fixture.product');
    const request = {
      expected_version: before.version,
      expected_preview: before.preview.preview_digest,
      operator_label: 'Synthetic authorized reviewer',
      rationale: 'Current content only; original approval unknown',
      reviewed_artifact_sha256: ['sha256:' + 'a'.repeat(64)],
    };
    const saved = await service.record('fixture.product', request);
    expect(saved.events).toHaveLength(1);
    expect(saved.preview.current_verified).toBe(false);
    expect(saved.event.review.reviewed_selection.operator_label).toBe(request.operator_label);
    expect(await readFile(file, 'utf8')).toBe(original);
    await expect(service.record('fixture.product', request)).rejects.toThrow('CAS');
    await expect(
      service.record('fixture.product', { ...request, expected_version: saved.version }),
    ).rejects.toThrow('already recorded');
    const reopened = new LegacyReviewService(root, join(root, 'ledger'));
    expect((await reopened.preview('fixture.product')).events[0]?.id).toBe(saved.event.id);
    await writeFile(file, original + '\n');
    await expect(
      service.record('fixture.product', { ...request, expected_version: saved.version }),
    ).rejects.toThrow('content');
    const ledger = join(root, 'ledger', 'fixture.product.json');
    const raw = JSON.parse(await readFile(ledger, 'utf8'));
    raw.events[0].review.reviewed_selection.rationale = 'tampered';
    await writeFile(ledger, JSON.stringify(raw));
    await expect(service.preview('fixture.product')).rejects.toThrow('replay');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it('serves the fresh preview and guarded current-content review through the production HTTP boundary', async () => {
  const root = await mkdtemp(join(tmpdir(), 'legacy-http-test-'));
  const original = JSON.stringify({
    id: 'fixture.http',
    manufacturer: 'Synthetic',
    model: 'HTTP',
    verification_status: 'unverified',
    source_refs: [{ id: 'manual', uri: 'https://example.test/manual' }],
  });
  await writeFile(join(root, 'fixture.http.yaml'), original);
  const ledger = new ProductionLegacyReviewService(root, join(root, 'ledger'));
  const api = createOperatorApi(
    {} as never,
    'http://127.0.0.1:5174',
    () => ({ manufacturers: [], products: [] }),
    root,
    ledger,
    {
      authority: createMaintenanceAuthority({
        corpusId: 'synthetic-legacy-http',
        principals: [
          { id: 'synthetic-maintainer', kind: 'human', auditLabel: 'Trusted synthetic reconciler' },
        ],
        grants: [
          {
            principalId: 'synthetic-maintainer',
            role: 'corpus_maintainer',
            resource: { kind: 'component', id: 'fixture.http' },
          },
        ],
      }),
      resolvePrincipal: () => 'synthetic-maintainer',
    },
  );
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  const address = api.address();
  if (!address || typeof address === 'string') throw Error('No test address');
  const url = 'http://127.0.0.1:' + address.port + '/api/ingestion/legacy/fixture.http';
  try {
    const response = await fetch(url);
    expect(response.status).toBe(200);
    const state = await response.json();
    const body = {
      expected_version: state.version,
      expected_preview: state.preview.preview_digest,
      operator_label: 'Synthetic reviewer',
      rationale: 'Current content only',
      reviewed_artifact_sha256: ['sha256:' + 'b'.repeat(64)],
    };
    const post = () =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5174' },
        body: JSON.stringify(body),
      });
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(409);
    const { events } = await (await fetch(url)).json();
    expect(events).toHaveLength(1);
    expect(events[0].review.reviewed_selection.operator_label).toBe('Trusted synthetic reconciler');
    expect(await readFile(join(root, 'fixture.http.yaml'), 'utf8')).toBe(original);
  } finally {
    api.closeAllConnections();
    await new Promise<void>((resolve) => api.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
