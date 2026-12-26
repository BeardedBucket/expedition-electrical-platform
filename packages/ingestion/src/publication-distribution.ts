import type { PublicationEvidence } from './publication-resolution.js';
import { artifactDigest } from './production-contracts.js';

// The document publisher field historically labels a citation. It need not
// be an editorial attribution. Preserve the acquisition mandate separately
// so re-edition, changed scope or withdrawal requires a fresh draft.
export function distributionBinding(
  publication: PublicationEvidence | undefined,
  manufacturer: string,
) {
  if (
    publication?.publication_authority?.basis !== 'reviewed_distribution' ||
    publication.distribution !== 'reviewed_profile' ||
    !publication.publisher ||
    publication.issue ||
    !publication.distributor ||
    publication.review_evidence?.eligibility !== 'supported'
  )
    return;
  return {
    manufacturer,
    distributor: publication.distributor,
    acquisition_digest: publication.acquisition_digest,
    publication_digest: artifactDigest(publication),
  };
}
