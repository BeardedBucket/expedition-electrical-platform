import { controllerLayoutPdf } from './controller-layout-pdf.js';
import { prepareProductionIngestReview } from '../../src/index.js';
export const model = 'NOVA-704',
  publication = {
    issuer: 'Solaria Workshop, Inc.',
    host: 'solariaworkshop.test',
    models: [model, 'NOVA-705'] as [string, string],
  };
export const reading = model + ' nominal battery 48 V | rated power DC charge output: 945W';
export const note = model + ' nominal battery 48 V requires derating above the stated altitude.';
export async function prepared(extra = reading, additionalPages: string[] = []) {
  const source = controllerLayoutPdf('reversed', { publication, extra, additionalPages });
  const p = await prepareProductionIngestReview({
    preparation_revision: 'engineering-ingestion-contract.v24',
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.replay',
      manufacturer: publication.issuer,
      product_model: model,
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
        async writeSnapshot(_bytes, digest) {
          return { reference: 'snapshot://sha256/' + digest.slice(7), digest };
        },
        async readSnapshot() {
          return source.body.bytes.slice();
        },
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Missing fictional preparation');
  return { p, source };
}
