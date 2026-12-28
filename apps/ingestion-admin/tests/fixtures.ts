import { fictionalDistribution } from '../../../packages/ingestion/tests/fixtures/distribution-review.js';
import { createHash } from 'node:crypto';
import {
  prepareProductionIngestReview,
  type ManufacturerAcquisitionProfile,
  type ProductIntake,
  type SourceCaptureAdapter,
} from '@expedition/ingestion';
import {
  createMaintenanceAuthority,
  IngestionJobService,
  FileIngestionJobStore,
  type MaintenanceGrant,
} from '@expedition/ingestion-runtime';
import { operatorPolicy } from '../server/runtime.js';

export function maintenanceFixture(resolvePrincipal = (): string | undefined => 'test-human') {
  const roles: MaintenanceGrant['role'][] = [
    'source_reviewer',
    'product_reviewer',
    'corpus_maintainer',
    'engineering_verifier',
    'ingestion_worker',
  ];
  return {
    authority: createMaintenanceAuthority({
      corpusId: 'synthetic-operator-api',
      principals: [
        { id: 'test-human', kind: 'human', auditLabel: 'Authenticated test owner' },
        { id: 'test-worker', kind: 'automation', auditLabel: 'Synthetic ingestion worker' },
      ],
      // A worker cannot acquire human powers even if a deployment misassigns a role.
      grants: roles.flatMap((role) =>
        ['test-human', 'test-worker'].map((principalId) => ({
          principalId,
          role,
          resource: { kind: 'job' as const },
        })),
      ),
    }),
    resolvePrincipal,
  };
}

export const input = {
  manufacturer: 'Example Manufacturer',
  product_model: 'Example Model',
  manufacturer_part_number: 'EX-1',
  official_product_uri: 'https://example.test/products/ex-1',
};
export const intake: ProductIntake = {
  schema_version: '1.0',
  artifact_kind: 'product_intake',
  id: 'intake.test',
  ...input,
};
export const profile: ManufacturerAcquisitionProfile = fictionalDistribution({
  schema_version: '1.2',
  id: 'example.admin.reviewed',
  profile_status: 'reviewed',
  manufacturer: input.manufacturer,
  publisher: input.manufacturer,
  official_domains: ['example.test'],
  allowed_document_domains: ['example.test'],
  strategies: [
    {
      id: 'product-pages',
      status: 'reviewed',
      reference_uri: input.official_product_uri,
      path_prefix: '/products/',
      embedded_json: {
        representation: 'embedded_json',
        script: { id: 'absent', media_type: 'application/json' },
        json_path: '$.product',
        record_collection_path: '$.documents',
        identity_property: 'sku',
      },
      document_link_discovery: {
        link_attribute: 'href',
        allowed_extensions: ['.html'],
        path_prefix: '/docs/',
        role_hints: [{ pattern: 'specifications', role: 'specification_sheet' }],
      },
    },
  ],
  provenance: {
    source_artifact: 'synthetic admin test fixture',
    observed_source_content_hash: `sha256:${'a'.repeat(64)}`,
  },
});
export function fixtureAdapter(
  withCandidate: boolean | 'qualified' | 'mixed' | 'semantic' | 'provenance' = true,
  failedCapture = false,
): SourceCaptureAdapter {
  return {
    async capture(request) {
      if (failedCapture) {
        return {
          status: 'failed',
          issues: [{ code: 'http_status', message: 'HTTP 403' }],
          source: {
            requested_uri: request.uri,
            final_uri: request.uri,
            retrieved_at: '2026-09-08T00:00:00.000Z',
            response_status: 403,
            media_type: 'text/html',
            body: { text: '', bytes: new Uint8Array() },
          },
        };
      }
      const provenanceTable =
        '<html><body><h1>Specifications</h1><table><thead><tr><th>Model</th><th>Outer dimensions (h x w x d)</th><th>Weight</th><th>Nominal voltage</th><th>Continuous current</th></tr></thead><tbody><tr><td>EX-1</td><td>12 x 18 x 3 cm</td><td>80.8 lb</td><td>12 V</td><td>150 A</td></tr></tbody></table></body></html>';
      const qualifiedTable =
        '<html><body><h1>Specifications</h1><table><thead><tr><th>Model</th><th>Supply voltage</th><th>Outer dimensions (h x w x d)</th>' +
        (withCandidate === 'mixed' ? '<th>nominal voltage</th>' : '') +
        '</tr></thead><tbody><tr><td>Example Model</td><td>8–70 VDC</td><td>124 x 187 x 29.8 mm | 4.88 x 7.36 x 1.17 in (without connectors and mounting accessories)</td>' +
        (withCandidate === 'mixed' ? '<td>24 V</td>' : '') +
        '</tr></tbody></table></body></html>';
      const semanticColumn =
        // Source meaning is explicit even though the vendor prefix is outside
        // automatic grammar. New review must not infer output/duty from amps.
        withCandidate === 'semantic' ? '<th>Vendor continuous output current</th>' : '';
      const semanticValue = withCandidate === 'semantic' ? '<td>150 A</td>' : '';
      const html =
        request.uri.includes('/docs/') && withCandidate === 'provenance'
          ? provenanceTable
          : request.uri.includes('/docs/') &&
              (withCandidate === 'qualified' || withCandidate === 'mixed')
            ? qualifiedTable
            : request.uri.includes('/docs/')
              ? `<html><body><h1>Specifications</h1><table><thead><tr><th>Model</th><th>nominal voltage</th><th>continuous current</th>${semanticColumn}</tr></thead><tbody><tr><td>EX-1</td><td>24 V</td><td>10 A</td>${semanticValue}</tr></tbody></table><table><thead><tr><th>Model</th><th>nominal voltage</th><th>continuous current</th>${semanticColumn}</tr></thead><tbody><tr><td>EX-1</td><td>24.0 V</td><td>10.0 A</td>${semanticValue}</tr></tbody></table></body></html>`
              : `<html><body><h1>Example Model</h1><p>Official product information for EX-1. RAW_BODY_MARKER</p>${withCandidate ? '<a href="https://example.test/docs/specifications.html">Specifications</a>' : ''}</body></html>`;
      const bytes = new TextEncoder().encode(html);
      return {
        status: 'success',
        issues: [],
        source: {
          requested_uri: request.uri,
          final_uri: request.uri,
          retrieved_at: '2026-09-08T00:00:00.000Z',
          media_type: 'text/html',
          response_status: 200,
          body: { text: html, bytes },
          content_hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
        },
      };
    },
  };
}
export function fixtureService(
  root: string,
  withCandidate: boolean | 'qualified' | 'mixed' | 'semantic' | 'provenance' = true,
  failedCapture = false,
  preparationRevision?: Parameters<typeof prepareProductionIngestReview>[0]['preparation_revision'],
  verificationPolicy: 'automatic' | 'independent-person' = 'automatic',
) {
  return new IngestionJobService({
    verificationPolicy,
    store: new FileIngestionJobStore(root),
    preparationRequest: () => ({
      adapter: fixtureAdapter(withCandidate, failedCapture),
      profile,
      policy: operatorPolicy,
      ...(preparationRevision ? { preparation_revision: preparationRevision } : {}),
    }),
  });
}
export async function fixturePreparation(withCandidate = true) {
  return prepareProductionIngestReview({
    intake,
    adapter: fixtureAdapter(withCandidate),
    profile,
    policy: operatorPolicy,
  });
}
