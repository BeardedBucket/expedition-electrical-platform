import { fictionalDistribution } from './distribution-review.js';
import { createHash } from 'node:crypto';
import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { expect } from 'vitest';
import {
  artifactReference,
  finalizeProductionIngest,
  LocalSnapshotStore,
  prepareProductionIngestReview,
  readEngineeringVerificationPreview,
  reviewPackageSnapshot,
  verifyCanonicalEngineering,
  type ProductionApproval,
} from '../../src/index.js';

type Revision = Parameters<typeof prepareProductionIngestReview>[0]['preparation_revision'];

export async function prepareHtmlProduct(
  model: string,
  code: string,
  rows: readonly (readonly [string, string])[],
  manufacturer = 'Fictional Panels',
  format: 'metadata' | 'table' = 'metadata',
  revision?: Revision,
  snapshotRoot?: string,
  publication?: {
    heading?: string;
    list: readonly (readonly [string, string])[];
    additional?: string;
    distributor?: string;
    organization?: string;
  },
) {
  const uri = 'https://panels.example.test/specification';
  const data = {
    '@type': 'Product',
    name: model,
    model,
    sku: code,
    mpn: code,
    ...(format === 'metadata'
      ? {
          additionalProperty: rows.map(([name, value]) => ({
            '@type': 'PropertyValue',
            name,
            value,
          })),
        }
      : {}),
  };
  const table =
    format === 'table'
      ? `<section><h2>Specifications</h2><table>${rows.map(([name, value]) => `<tr><th>${name}</th><td>${value}</td></tr>`).join('')}</table></section>`
      : '';
  const specifications = publication
    ? `<section><h2>Power ports</h2><ul>${publication.list.map(([name, value]) => `<li>${name}: ${value}</li>`).join('')}</ul></section>`
    : '';
  const text = `<html><body><main><h1>${publication?.heading ?? model}</h1>${table}${specifications}${publication?.additional ?? ''}</main>
    <script type="application/ld+json">${JSON.stringify(data)}</script>
    <script type="application/ld+json">${JSON.stringify({ '@type': 'Organization', name: publication?.organization ?? manufacturer, url: 'https://panels.example.test/' })}</script></body></html>`;
  const bytes = new TextEncoder().encode(text);
  const prepared = await prepareProductionIngestReview({
    preparation_revision: revision,
    ...(publication?.distributor
      ? {
          profile: fictionalDistribution({
            schema_version: '1.2',
            id: 'fixture.profile',
            manufacturer,
            publisher: publication.distributor,
            profile_status: 'reviewed' as const,
            official_domains: ['panels.example.test'],
            strategies: [],
            provenance: {
              source_artifact: 'Synthetic review',
              observed_source_content_hash: 'sha256:' + 'e'.repeat(64),
            },
          }),
        }
      : {}),
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: `fixture.${code.toLowerCase()}`,
      manufacturer,
      product_model: model,
      manufacturer_part_number: code,
      official_product_uri: uri,
    },
    adapter: {
      async capture() {
        return {
          status: 'success',
          issues: [],
          source: {
            requested_uri: uri,
            final_uri: uri,
            media_type: 'text/html',
            retrieved_at: '2026-10-07T00:00:00.000Z',
            response_status: 200,
            body: { bytes, text },
            content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
          },
        };
      },
    },
    policy: {
      max_captured_candidates: 0,
      now: () => '2026-10-07T00:00:00.000Z',
      ...(snapshotRoot
        ? { retention_status: 'retained', snapshot_store: new LocalSnapshotStore(snapshotRoot) }
        : {}),
    },
  });
  if (prepared.status !== 'review_ready') throw Error('not ready');
  return prepared;
}

export async function admitTestProduct(
  prepared: Awaited<ReturnType<typeof prepareHtmlProduct>>,
  root: string,
  promotion: Pick<
    ProductionApproval['promotion_decisions'],
    'approved_fields' | 'approved_qualified_value_ids' | 'product_role' | 'category'
  >,
) {
  const approval: ProductionApproval = {
    schema_version: '1.0',
    artifact_kind: 'approval',
    id: `approval.${prepared.intake.id}`,
    review_package: artifactReference('review_package', prepared.review_package),
    review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
    semantic_snapshot: prepared.review_package.semantic_snapshot,
    reviewer_id: 'reviewer.fictional',
    decision: 'approved',
    reviewed_at: '2026-10-08T00:00:00.000Z',
    promotion_decisions: { ...promotion, evidence_acknowledged: true },
  };
  const finalization = await finalizeProductionIngest(prepared, approval, {
    destinationRoot: root,
    write: true,
  });
  expect(
    finalization.write_result.status,
    JSON.stringify({ issues: finalization.promotion.issues, write: finalization.write_result }),
  ).toBe('written');
  const origin = { job_id: prepared.intake.id, approval, finalization };
  const preview = await readEngineeringVerificationPreview(root, origin);
  expect(preview.current).toBe(false);
  const verification = await verifyCanonicalEngineering({
    root,
    origin,
    expected_snapshot: preview.snapshot,
    operator_label: 'Fictional fixture engineering reviewer',
    recorded_at: '2026-10-09T00:00:00.000Z',
  });
  const verified = await readEngineeringVerificationPreview(root, origin);
  expect(verified.current).toBe(true);
  return {
    unverified: preview.record as ComponentLibraryRecord,
    verified: verified.record as ComponentLibraryRecord,
    review: {
      publication: prepared.acquisition.seed_capture.source?.body.text,
      capture: prepared.acquisition.seed_capture.artifact,
      approval,
      promotion: finalization.promotion,
      write_status: finalization.write_result.status,
      verification,
    },
  };
}
