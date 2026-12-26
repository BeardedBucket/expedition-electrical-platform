import type { SourceGroundedDraft } from '@expedition/engineering-core/source-grounded-draft';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import type { AuthoredSourceProof } from './source-grounded-authoring.js';
import { artifactDigest, type QualifiedFactArtifact } from './production-contracts.js';
import { distributionBinding } from './publication-distribution.js';
import { readPdfPublisherEvidence, readPdfEditionIssuer } from './pdf-publisher-evidence.js';
import {
  hasPublicationResolution,
  preparedPublicationEvidence,
  publicationFor,
  publicationRestrictionFor,
} from './publication-resolution.js';
function publisherMatchesManufacturer(publisher: string, manufacturer: string) {
  // The authored source identity uses the intake's spelling. An official
  // capture may use the same name with a legal designator. Keep the printed
  // label for review. Two differing designators require their own resolution.
  const normalize = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
  const designator = /,? (?:corporation|corp\.?|incorporated|inc\.?|limited|ltd\.?|llc)$/;
  const declared = normalize(publisher);
  const expected = normalize(manufacturer);
  return (
    !!declared &&
    !!expected &&
    (declared === expected ||
      declared.replace(designator, '') === expected ||
      declared === expected.replace(designator, ''))
  );
}

type Ready = Extract<ProductionIngestWorkflowResult, { status: 'review_ready' }>;

function publicationCapture(preparation: Ready, captureDigest: string, documentDigest?: string) {
  const acquisition = preparation.acquisition;
  const capture = [
    acquisition.seed_capture,
    ...acquisition.candidates.flatMap((row) =>
      row.capture && row.candidate.officiality === 'official' ? [row.capture] : [],
    ),
  ].find(
    (row) => row.disposition === 'authoritative' && artifactDigest(row.artifact) === captureDigest,
  );
  if (
    !capture?.source ||
    !capture.artifact.content_digest ||
    acquisition.artifact?.officiality !== 'official' ||
    !preparation.document_extractions.some(
      (document) =>
        artifactDigest(document) === documentDigest &&
        document.source_capture.digest === captureDigest,
    )
  )
    return;
  return capture;
}

// A manual can declare a function without a single applicable numeric fact.
// A direct manufacturer label or reviewed distribution must still bind this
// exact acquisition. Separate issuers and site labels need their own proofs.
export function declarationEnvelope(
  preparation: Ready,
  captureDigest: string,
  documentDigest: string,
  identity: string,
  location: string,
  inspectPending = false,
) {
  const capture = publicationCapture(preparation, captureDigest, documentDigest);
  if (!capture?.source || !capture.artifact.content_digest || !preparation.acquisition.artifact)
    return;
  const uri = capture.artifact.final_uri ?? capture.artifact.requested_uri;
  const { manufacturer, product_model: model } = preparation.intake;
  const matches = preparedPublicationEvidence(preparation).filter(
    (p) =>
      p.capture_digest === captureDigest &&
      p.extraction_digest === documentDigest &&
      p.acquisition_digest === artifactDigest(preparation.acquisition.artifact),
  );
  const pub = matches[0];
  const pending =
    inspectPending &&
    pub &&
    !pub.publisher &&
    pub.publication_authority?.editorial === 'absent' &&
    ['absent', 'supported'].includes(pub.publication_authority.edition) &&
    !!capture.artifact.snapshot &&
    capture.artifact.retention_status === 'retained' &&
    pub.review_evidence?.eligibility !== 'conflict';
  if (
    !uri ||
    matches.length !== 1 ||
    !pub ||
    (pub.issue && !pending) ||
    pub.controlled_page ||
    pub.basis === 'source_declared_site_name' ||
    pub.model !== model ||
    pub.uri !== uri ||
    pub.content_digest !== capture.artifact.content_digest ||
    (!pending && pub.publisher !== manufacturer)
  )
    return;
  const distribution = distributionBinding(pub, manufacturer);
  const source: SourceGroundedDraft['sources'][number] = {
    id:
      'function-source.' +
      artifactDigest({
        capture: captureDigest,
        document: documentDigest,
        identity,
        location,
      }).slice(7, 31),
    publisher: pending ? 'unresolved' : manufacturer,
    ...(pending ? { publication_pending: true as const } : {}),
    url: uri,
    model,
    identity_locator: identity,
    retrieved_at: capture.artifact.retrieved_at,
    content_digest: pub.content_digest,
    document_revision: pub.edition ?? null,
    rights: 'metadata_and_limited_facts_only',
    redistribution_grant: 'not_established',
    ...(distribution ? { distribution_binding: distribution } : {}),
  };
  const proof: AuthoredSourceProof = {
    source_id: source.id,
    locator: location,
    context_digest: source.content_digest,
    start_byte: 0,
    end_byte: capture.source.body.bytes.length,
  };
  return {
    source,
    proof,
    retained: !!capture.artifact.snapshot && capture.artifact.retention_status === 'retained',
  };
}

// One authority boundary for automatic and independently nominated evidence.
// This proves a publication witness. It does not give another row the
// witness's value, meaning, role, applicability, authority or decision.
export function publicationEnvelope(
  preparation: Extract<ProductionIngestWorkflowResult, { status: 'review_ready' }>,
  fact: QualifiedFactArtifact,
  inspectPending = false,
) {
  const intake = preparation.intake;
  const capture = publicationCapture(
    preparation,
    fact.source_capture.digest,
    fact.document_extraction?.digest,
  );
  if (!capture?.source || !capture.artifact.content_digest) return;
  const identity = fact.evidence?.find((entry) => entry.role === 'subject')?.locator?.path;
  const location = fact.evidence?.find((entry) => entry.role === 'value')?.locator?.path;
  const uri = capture.artifact.final_uri ?? capture.artifact.requested_uri;
  const editionAware = preparation.preparation_revision === 'engineering-ingestion-contract.v21';
  const edition =
    editionAware && uri ? readPdfEditionIssuer(fact, intake.manufacturer, uri) : undefined;
  const publication = hasPublicationResolution(preparation.preparation_revision)
    ? publicationFor(fact, preparedPublicationEvidence(preparation))
    : undefined;
  // A separate, read-only capture envelope may describe an exact technical
  // statement before distribution is established. Never assign the submitted
  // brand, host or rights holder as publisher. Contradictions still stop.
  const pending =
    inspectPending &&
    publication &&
    !publication.publisher &&
    publication.publication_authority?.editorial === 'absent' &&
    ['absent', 'supported'].includes(publication.publication_authority.edition) &&
    !!capture.artifact.snapshot &&
    capture.artifact.retention_status === 'retained' &&
    publication.capture_digest === fact.source_capture.digest &&
    publication.extraction_digest === fact.document_extraction?.digest;
  if (
    hasPublicationResolution(preparation.preparation_revision) &&
    ((!publication?.publisher && !pending) ||
      !publication ||
      publicationRestrictionFor(fact, publication).length > 0 ||
      publication.model !== intake.product_model ||
      publication.content_digest !== capture.artifact.content_digest ||
      publication.uri !== uri)
  )
    return;
  const publisher =
    (pending ? 'unresolved' : publication?.publisher) ??
    capture.artifact.source_provenance?.publisher ??
    readPdfPublisherEvidence(
      fact,
      intake.manufacturer,
      editionAware ||
        preparation.preparation_revision === 'engineering-ingestion-contract.v17' ||
        preparation.preparation_revision === 'engineering-ingestion-contract.v18' ||
        preparation.preparation_revision === 'engineering-ingestion-contract.v19' ||
        preparation.preparation_revision === 'engineering-ingestion-contract.v20'
        ? uri
        : undefined,
      editionAware ||
        preparation.preparation_revision === 'engineering-ingestion-contract.v19' ||
        preparation.preparation_revision === 'engineering-ingestion-contract.v20',
      editionAware,
    );
  const imprint =
    publication?.publisher_locator ??
    fact.evidence?.find(
      (e) =>
        e.note?.startsWith('pdf-publisher-') &&
        e.locator?.path &&
        typeof publisher === 'string' &&
        e.text?.includes(publisher),
    )?.locator?.path;
  const printed =
    typeof publisher === 'string' &&
    imprint &&
    (publication || !capture.artifact.source_provenance?.publisher) &&
    preparation.bridge.sources.some(
      (s) =>
        s.content_hash === capture.artifact.content_digest &&
        s.uri === uri &&
        s.publisher === publisher,
    );
  const siteLabel = publication?.basis === 'source_declared_site_name';
  const brand = publication?.evidence.find((e) => e.role === 'product_brand');
  const sku = publication?.evidence.find((e) => e.role === 'sku');
  if (siteLabel && (!brand || !sku || !printed)) return;
  const distribution = distributionBinding(publication, intake.manufacturer);
  const separateIssuer =
    !siteLabel &&
    printed &&
    publisher !== intake.manufacturer &&
    (!distribution || !!publication?.issuer);
  if (
    !identity ||
    !location ||
    !uri ||
    typeof publisher !== 'string' ||
    (!pending &&
      !printed &&
      !distribution &&
      !publisherMatchesManufacturer(publisher, intake.manufacturer)) ||
    typeof fact.metadata.raw_value !== 'string'
  )
    return;
  const source: SourceGroundedDraft['sources'][number] = {
    id: 'rating-source.' + artifactDigest({ capture: fact.source_capture.digest }).slice(7, 31),
    url: uri,
    publisher:
      pending || siteLabel || separateIssuer || distribution ? publisher : intake.manufacturer,
    ...(pending ? { publication_pending: true as const } : {}),
    ...(distribution ? { distribution_binding: distribution } : {}),
    ...(siteLabel
      ? {
          site_label_binding: {
            manufacturer: intake.manufacturer,
            fact_digest: artifactDigest(fact),
            publisher_locator: imprint!,
            brand_locator: brand!.locator,
            sku_locator: sku!.locator,
          },
        }
      : {}),
    ...(separateIssuer
      ? {
          issuer_binding: {
            manufacturer: intake.manufacturer,
            fact_digest: artifactDigest(fact),
            publisher_locator: imprint!,
          },
        }
      : {}),
    model: intake.product_model,
    identity_locator: identity,
    retrieved_at: capture.artifact.retrieved_at,
    content_digest: capture.artifact.content_digest,
    document_revision:
      capture.artifact.document_revision ?? publication?.edition ?? edition?.edition ?? null,
    rights: 'metadata_and_limited_facts_only',
    redistribution_grant: 'not_established',
  };
  const proof: AuthoredSourceProof = {
    source_id: source.id,
    locator: location,
    context_digest: source.content_digest,
    start_byte: 0,
    end_byte: capture.source.body.bytes.length,
  };
  return { source, declared_publisher: publisher, proof, literal: fact.metadata.raw_value };
}
