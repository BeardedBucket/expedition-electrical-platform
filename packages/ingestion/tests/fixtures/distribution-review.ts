import {
  distributionScopeDigest,
  type ManufacturerAcquisitionProfile,
} from '../../src/manufacturer-acquisition.js';
// Fictional trust fixture. Production ingestion must never make this decision.
export function fictionalDistribution<T extends ManufacturerAcquisitionProfile>(p: T): T {
  return {
    ...p,
    provenance: {
      ...p.provenance,
      distribution_review: {
        decision: 'manufacturer_distribution',
        review_id: 'fixture.authorization',
        reviewer: 'Synthetic custodian',
        locator: 'Synthetic domain register section 1',
        basis: 'Fictional review of distribution on these exact hosts',
        scope_digest: distributionScopeDigest(p),
      },
    },
  };
}
