import type { SourceCaptureAdapter } from './capture-types.js';
import { extractDocumentAsync } from './document-extraction.js';
import {
  artifactDigest,
  artifactReference,
  buildDocumentExtractionArtifact,
  qualifyDocumentExtraction,
  validateProductIntake,
  type DocumentExtractionArtifact,
  type DocumentQualificationResult,
  type ProductIntake,
  type QualifiedFactArtifact,
  type ReviewPackage,
  type SemanticProposal,
  type SourceAcquisitionArtifact,
  type SourceCaptureArtifact,
  type SourceAcquisitionCandidate,
} from './production-contracts.js';
import {
  acquireOfficialSources,
  type SourceAcquisitionRequest,
  type SourceAcquisitionResult,
} from './source-acquisition.js';
import {
  reconcileQualifiedFactsForWholeIntake,
  type QualifiedFactWholeIntakeReconciliationResult,
} from './reconciliation.js';
import { buildProductionSemanticProposals } from './production-semantic-bridge.js';
import {
  BATTERY_SYSTEM_NOMINAL_BRIDGE_REVISION,
  OPERATING_ROW_BRIDGE_REVISION,
  ENGINEERING_RATING_BRIDGE_REVISION,
} from './semantic-assertion-bridge.js';
import { PDF_CONNECTED_SHARED_ROW_REVISION } from './pdf-grid-qualification.js';
import { PDF_VECTOR_STRUCTURE } from './pdf-vector-structure.js';
import {
  PDF_ENGINEERING_RATING_MATRIX,
  PDF_PAINTED_SHARED_ROW_REVISION,
} from './pdf-layout-qualification.js';
import { PDF_SOURCE_LAYOUT } from './pdf-layout-structure.js';
import { BATTERY_INTERFACE_COMPOSITION_REVISION } from './production-battery-interface.js';
import {
  buildProductionProductCandidate,
  type ProductionCandidateBridgeResult,
} from './production-candidate-bridge.js';
import { buildProductionReviewPackage } from './production-review-package.js';
import { prepareProfileQualifiedEvidence } from './profile-qualified-evidence.js';
import { qualifyHtmlProduct } from './html-product-qualification.js';
import { prepareNativeModelReview } from './native-model-review.js';
import { scopeHtmlSupplyQualification } from './html-supply-applicability.js';
import {
  bindPdfPublisherEvidence,
  pdfPublisherEvidence,
  readPdfPublisherEvidence,
} from './pdf-publisher-evidence.js';
import { PROGRESSIVE_PRODUCT_ENTRY } from './model-column-qualification.js';
import {
  PV_COEFFICIENT_OBSERVATION_REVISION,
  PV_POWER_COEFFICIENT_OBSERVATION_REVISION,
} from './production-pv-member-meaning.js';
import {
  AC_RATING_ENVIRONMENT_REVISION,
  AC_CONTACT_SCOPE_REVISION,
  DC_OPERATING_SCOPE_REVISION,
  DC_CHARGING_PATH_REVISION,
  CONDUCTIVE_GROUP_COMPOSITION_REVISION,
  INSTALLATION_THERMAL_SCOPE_REVISION,
  PORT_RECOMMENDATION_COMPOSITION_REVISION,
  TERMINAL_ATTRIBUTE_SCOPE_REVISION,
  PROTECTION_ENVIRONMENT_COMPOSITION_REVISION,
  PUBLISHED_DISCHARGE_CONDITIONS_REVISION,
} from './production-component-structure.js';

export interface ProductionIngestWorkflowRequest {
  readonly intake: ProductIntake;
  readonly source_resolution?: SourceAcquisitionRequest['source_resolution'];
  readonly adapter: SourceCaptureAdapter;
  readonly profiles?: SourceAcquisitionRequest['profiles'];
  readonly profile?: SourceAcquisitionRequest['profile'];
  readonly reviewed_publisher_catalog?: SourceAcquisitionRequest['reviewed_publisher_catalog'];
  readonly policy?: SourceAcquisitionRequest['policy'];
  readonly expected_content?: SourceAcquisitionRequest['expected_content'];
  /** Explicit replay of accepted preparation rules over pinned source bytes. */
  readonly preparation_revision?:
    | 'manufacturer-reconciliation.v1'
    | 'qualification-automation.v1'
    | 'qualification-automation.v2'
    | 'review-readiness.v1'
    | 'engineering-ingestion-contract.v1'
    | 'engineering-ingestion-contract.v2'
    | 'engineering-ingestion-contract.v3'
    | 'engineering-ingestion-contract.v4'
    | 'engineering-ingestion-contract.v5'
    | 'engineering-ingestion-contract.v6'
    | 'engineering-ingestion-contract.v7'
    | 'engineering-ingestion-contract.v8'
    | 'engineering-ingestion-contract.v9'
    | 'engineering-ingestion-contract.v10'
    | 'engineering-ingestion-contract.v11'
    | 'engineering-ingestion-contract.v12'
    | 'engineering-ingestion-contract.v13'
    | 'engineering-ingestion-contract.v14'
    | 'engineering-ingestion-contract.v15'
    | 'engineering-ingestion-contract.v16'
    | 'engineering-ingestion-contract.v17';
}

export type ProductionIngestWorkflowResult =
  | {
      readonly status: 'review_ready';
      readonly preparation_revision?:
        | 'engineering-ingestion-contract.v5'
        | 'engineering-ingestion-contract.v6'
        | 'engineering-ingestion-contract.v7'
        | 'engineering-ingestion-contract.v8'
        | 'engineering-ingestion-contract.v9'
        | 'engineering-ingestion-contract.v10'
        | 'engineering-ingestion-contract.v11'
        | 'engineering-ingestion-contract.v12'
        | 'engineering-ingestion-contract.v13'
        | 'engineering-ingestion-contract.v14'
        | 'engineering-ingestion-contract.v15'
        | 'engineering-ingestion-contract.v16'
        | 'engineering-ingestion-contract.v17';
      readonly source_resolution?: SourceAcquisitionRequest['source_resolution'];
      readonly intake: ProductIntake;
      readonly acquisition: SourceAcquisitionResult;
      readonly source_acquisitions: readonly SourceAcquisitionArtifact[];
      readonly captures: readonly SourceCaptureArtifact[];
      readonly document_extractions: readonly DocumentExtractionArtifact[];
      readonly qualifications: readonly DocumentQualificationResult[];
      readonly qualified_facts: readonly QualifiedFactArtifact[];
      readonly reconciliation: QualifiedFactWholeIntakeReconciliationResult;
      readonly proposals: readonly SemanticProposal[];
      readonly bridge: ProductionCandidateBridgeResult;
      readonly review_package: ReviewPackage;
    }
  | {
      readonly status: 'preparation_failed';
      readonly source_resolution?: SourceAcquisitionRequest['source_resolution'];
      readonly intake: ProductIntake;
      readonly acquisition: SourceAcquisitionResult;
      readonly source_acquisitions: readonly SourceAcquisitionArtifact[];
      readonly captures: readonly SourceCaptureArtifact[];
      readonly document_extractions: readonly DocumentExtractionArtifact[];
      readonly qualifications: readonly DocumentQualificationResult[];
      readonly qualified_facts: readonly QualifiedFactArtifact[];
      readonly reason: 'acquisition_failed' | 'extraction_failed';
    };

/** Prepare production evidence for human review without recording a decision or writing a corpus. */
export const prepareProductionIngestReview = async (
  request: ProductionIngestWorkflowRequest,
): Promise<ProductionIngestWorkflowResult> => {
  const intakeIssues = validateProductIntake(request.intake);
  if (intakeIssues.length) throw new Error(`Invalid product intake: ${intakeIssues.join('; ')}`);

  if (!request.intake.official_product_uri && !request.source_resolution)
    throw new Error(
      'Official source resolution required: supply a verified official product URI before preparation.',
    );
  const archived = request.preparation_revision === 'manufacturer-reconciliation.v1';
  const progressive =
    request.preparation_revision === undefined ||
    request.preparation_revision === 'engineering-ingestion-contract.v17';
  const sourceContractV16 =
    progressive || request.preparation_revision === 'engineering-ingestion-contract.v16';
  const sourceContractV15 =
    sourceContractV16 || request.preparation_revision === 'engineering-ingestion-contract.v15';
  const sourceContractV14 =
    sourceContractV15 || request.preparation_revision === 'engineering-ingestion-contract.v14';
  const sourceContractV13 =
    sourceContractV14 || request.preparation_revision === 'engineering-ingestion-contract.v13';
  const sourceContractV12 =
    sourceContractV13 || request.preparation_revision === 'engineering-ingestion-contract.v12';
  const sourceContractV11 =
    sourceContractV12 || request.preparation_revision === 'engineering-ingestion-contract.v11';
  const sourceContractV10 =
    sourceContractV11 || request.preparation_revision === 'engineering-ingestion-contract.v10';
  const sourceContractV9 =
    sourceContractV10 || request.preparation_revision === 'engineering-ingestion-contract.v9';
  const sourceContractV8 =
    sourceContractV9 || request.preparation_revision === 'engineering-ingestion-contract.v8';
  const sourceContractV7 =
    sourceContractV8 || request.preparation_revision === 'engineering-ingestion-contract.v7';
  const sourceContractV6 =
    sourceContractV7 || request.preparation_revision === 'engineering-ingestion-contract.v6';
  const sourceContractV5 =
    sourceContractV6 || request.preparation_revision === 'engineering-ingestion-contract.v5';
  const inheritedRevision = sourceContractV8
    ? 'engineering-ingestion-contract.v8'
    : sourceContractV7
      ? 'engineering-ingestion-contract.v7'
      : sourceContractV6
        ? 'engineering-ingestion-contract.v6'
        : sourceContractV5
          ? 'engineering-ingestion-contract.v5'
          : undefined;
  const sourceContractV4 =
    sourceContractV5 || request.preparation_revision === 'engineering-ingestion-contract.v4';
  const sourceBasis =
    sourceContractV4 || request.preparation_revision === 'engineering-ingestion-contract.v3';
  const reconcilePresentation =
    sourceBasis || request.preparation_revision === 'engineering-ingestion-contract.v2';
  const composeEngineering =
    reconcilePresentation || request.preparation_revision === 'engineering-ingestion-contract.v1';
  const retainPartialStructure =
    composeEngineering || request.preparation_revision === 'review-readiness.v1';
  const acquisition = await acquireOfficialSources({
    ...request,
    reviewed_publisher_catalog: composeEngineering ? request.reviewed_publisher_catalog : undefined,
    reviewed_publisher_exact_model: sourceBasis,
    reviewed_publisher_source_lineage: sourceContractV4,
  });
  const source_acquisitions = acquisition.artifact ? [acquisition.artifact] : [];
  const captured = [
    acquisition.seed_capture,
    ...acquisition.candidates.flatMap((item) => (item.capture ? [item.capture] : [])),
  ];
  const captures = captured.map((item) => item.artifact);
  const document_extractions: DocumentExtractionArtifact[] = [];
  const qualifications: DocumentQualificationResult[] = [];
  const qualified_facts: QualifiedFactArtifact[] = [];
  const common = {
    intake: request.intake,
    ...(request.source_resolution ? { source_resolution: request.source_resolution } : {}),
    acquisition,
    source_acquisitions,
    captures,
    document_extractions,
    qualifications,
    qualified_facts,
  };

  if (
    !acquisition.artifact ||
    acquisition.seed_capture.disposition !== 'authoritative' ||
    acquisition.artifact.officiality !== 'official'
  ) {
    return { status: 'preparation_failed', reason: 'acquisition_failed', ...common };
  }

  const acquisitionReference = artifactReference('source_acquisition', acquisition.artifact);
  const extractable: {
    readonly capture?: SourceAcquisitionResult['seed_capture'];
    readonly candidateId?: string;
    readonly candidate?: SourceAcquisitionCandidate;
  }[] = [
    { capture: acquisition.seed_capture, candidateId: undefined },
    ...acquisition.candidates.map((item) => ({
      capture: item.capture,
      candidateId: item.candidate.id,
      candidate: item.candidate,
    })),
  ];
  let boundPdfPublisher = false;
  for (const item of extractable) {
    if (!item.capture?.source || item.capture.disposition !== 'authoritative') continue;
    if (
      item.candidate &&
      (item.candidate.officiality !== 'official' ||
        item.candidate.capture_outcome !== 'authoritative')
    )
      continue;
    const document = await extractDocumentAsync(item.capture.source, {
      retain_partial_structure: retainPartialStructure,
    });
    const extraction = buildDocumentExtractionArtifact(
      document,
      artifactReference('source_capture', item.capture.artifact),
      {
        source_acquisition: acquisitionReference,
        ...(item.candidateId ? { acquisition_candidate_id: item.candidateId } : {}),
      },
    );
    document_extractions.push(extraction);
    const scopeSupply =
      !archived &&
      request.preparation_revision !== 'qualification-automation.v1' &&
      item.capture.source.media_type?.includes('html')
        ? scopeHtmlSupplyQualification(item.capture.source, extraction, retainPartialStructure)
        : undefined;
    const original = qualifyDocumentExtraction(
      extraction,
      {
        ...(request.intake.manufacturer_part_number
          ? { manufacturer_part_number: request.intake.manufacturer_part_number }
          : {}),
        product_model: request.intake.product_model,
      },
      {
        pdf_layout_version: archived ? '1.0.0' : '2.0.0',
        retain_pdf_conditional_context: retainPartialStructure,
        qualify_pdf_dc_output: sourceBasis,
        qualify_shared_pdf_rows: sourceContractV13,
        qualify_engineering_ratings: sourceContractV16,
        progressive_product_entry: progressive,
      },
    );
    const publisherEvidence =
      sourceContractV14 && !item.capture.artifact.source_provenance?.publisher
        ? pdfPublisherEvidence(
            extraction,
            request.intake.manufacturer,
            progressive ? item.capture.artifact.final_uri : undefined,
          )
        : [];
    const scoped = scopeSupply?.(original) ?? original;
    const qualification = publisherEvidence.length
      ? {
          ...scoped,
          facts: scoped.facts.map((fact) => {
            const bound = bindPdfPublisherEvidence(fact, publisherEvidence);
            if (bound !== fact) boundPdfPublisher = true;
            return bound;
          }),
        }
      : scoped;
    qualifications.push(qualification);
    qualified_facts.push(...qualification.facts);
    // Keep native correction records even when ordinary qualification produced
    // observations. Add native facts only for an otherwise empty qualification:
    // two independent producers must not double-count the same source rows.
    {
      const nativeReview = prepareNativeModelReview({
        source: item.capture.source,
        capture: item.capture.artifact,
        acquisition: acquisition.artifact,
        document: extraction,
        intake: request.intake,
        qualifySupplyRange: !archived,
        qualifySupplyMinimum: sourceBasis,
      });
      if (nativeReview) {
        document_extractions.push(nativeReview.document);
        const native = scopeSupply?.(nativeReview.qualification) ?? nativeReview.qualification;
        qualifications.push(native);
        if (!qualification.facts.length) qualified_facts.push(...native.facts);
      }
    }
    const sourceOwned = qualifyHtmlProduct({
      source: item.capture.source,
      capture: item.capture.artifact,
      acquisition: acquisition.artifact,
      document: extraction,
      intake: request.intake,
    });
    if (sourceOwned) {
      document_extractions.push(sourceOwned.document);
      const owned = scopeSupply?.(sourceOwned.qualification) ?? sourceOwned.qualification;
      qualifications.push(owned);
      qualified_facts.push(...owned.facts);
    }
    const profile =
      request.profile ??
      request.profiles?.find(
        (item) => item.id === acquisition.artifact?.profile_binding?.profile_id,
      );
    const supplemental = prepareProfileQualifiedEvidence({
      source: item.capture.source,
      capture: item.capture.artifact,
      acquisition: acquisition.artifact,
      document: extraction,
      intake: request.intake,
      profile,
    });
    if (supplemental) {
      document_extractions.push(supplemental.document);
      const profileFacts = scopeSupply?.(supplemental.qualification) ?? supplemental.qualification;
      qualifications.push(profileFacts);
      qualified_facts.push(...profileFacts.facts);
    }
  }
  qualified_facts.sort((left, right) => left.id.localeCompare(right.id));

  if (
    !document_extractions.length ||
    document_extractions.every((item) =>
      ['failed', 'source_unavailable', 'corrupt_source'].includes(item.status),
    )
  ) {
    return { status: 'preparation_failed', reason: 'extraction_failed', ...common };
  }

  const reconciliation = reconcileQualifiedFactsForWholeIntake({
    facts: qualified_facts,
    source_acquisitions,
  });
  const proposals = buildProductionSemanticProposals(
    { facts: qualified_facts, source_acquisitions, reconciliation },
    archived ? 'semantic-assertions.v7' : undefined,
    composeEngineering,
    reconcilePresentation,
    sourceBasis,
    sourceContractV4,
    sourceContractV5,
    sourceContractV7,
    sourceContractV8,
    sourceContractV9,
    sourceContractV10,
    sourceContractV11,
    sourceContractV12,
    sourceContractV13,
    sourceContractV15,
    sourceContractV16,
  );
  // Record a newer rule only when it affects this package or was explicitly
  // selected for replay. Older packages retain their preparation identity.
  const previousRevision =
    request.preparation_revision === 'engineering-ingestion-contract.v13' ||
    qualified_facts.some(
      ({ qualifier, qualifier_version }) =>
        (qualifier === PDF_VECTOR_STRUCTURE &&
          qualifier_version?.split('+')[0] === PDF_CONNECTED_SHARED_ROW_REVISION) ||
        (qualifier === PDF_SOURCE_LAYOUT &&
          qualifier_version?.split('+')[0] === PDF_PAINTED_SHARED_ROW_REVISION),
    ) ||
    proposals.some(({ provenance }) =>
      [
        BATTERY_SYSTEM_NOMINAL_BRIDGE_REVISION,
        BATTERY_INTERFACE_COMPOSITION_REVISION,
        PV_POWER_COEFFICIENT_OBSERVATION_REVISION,
      ].includes(provenance.rule_version ?? ''),
    )
      ? 'engineering-ingestion-contract.v13'
      : request.preparation_revision === 'engineering-ingestion-contract.v12' ||
          proposals.some(
            ({ provenance }) =>
              provenance.rule_version === TERMINAL_ATTRIBUTE_SCOPE_REVISION ||
              provenance.rule_version === AC_CONTACT_SCOPE_REVISION ||
              provenance.rule_version === DC_OPERATING_SCOPE_REVISION ||
              provenance.rule_version === DC_CHARGING_PATH_REVISION ||
              provenance.rule_version === CONDUCTIVE_GROUP_COMPOSITION_REVISION ||
              provenance.rule_version === INSTALLATION_THERMAL_SCOPE_REVISION ||
              provenance.rule_version === PROTECTION_ENVIRONMENT_COMPOSITION_REVISION,
          )
        ? 'engineering-ingestion-contract.v12'
        : request.preparation_revision === 'engineering-ingestion-contract.v11' ||
            proposals.some(
              ({ provenance }) => provenance.rule_version === AC_RATING_ENVIRONMENT_REVISION,
            )
          ? 'engineering-ingestion-contract.v11'
          : request.preparation_revision === 'engineering-ingestion-contract.v10' ||
              proposals.some(
                ({ provenance }) =>
                  provenance.rule_version === PUBLISHED_DISCHARGE_CONDITIONS_REVISION ||
                  provenance.rule_version === PORT_RECOMMENDATION_COMPOSITION_REVISION,
              )
            ? 'engineering-ingestion-contract.v10'
            : request.preparation_revision === 'engineering-ingestion-contract.v9' ||
                proposals.some(
                  ({ provenance }) =>
                    provenance.rule_version === PV_COEFFICIENT_OBSERVATION_REVISION,
                )
              ? 'engineering-ingestion-contract.v9'
              : inheritedRevision;
  const needsProgressiveReview =
    progressive &&
    qualified_facts.some(
      (fact) =>
        fact.qualifier_version === PROGRESSIVE_PRODUCT_ENTRY ||
        (!captures.find((capture) => artifactDigest(capture) === fact.source_capture.digest)
          ?.source_provenance?.publisher &&
          !readPdfPublisherEvidence(fact, request.intake.manufacturer) &&
          fact.evidence?.some(({ locator }) => locator?.kind === 'pdf')),
    );
  const revision =
    request.preparation_revision === 'engineering-ingestion-contract.v17' || needsProgressiveReview
      ? 'engineering-ingestion-contract.v17'
      : request.preparation_revision === 'engineering-ingestion-contract.v16' ||
          qualified_facts.some((fact) => fact.qualifier === PDF_ENGINEERING_RATING_MATRIX) ||
          proposals.some(
            ({ provenance }) => provenance.rule_version === ENGINEERING_RATING_BRIDGE_REVISION,
          )
        ? 'engineering-ingestion-contract.v16'
        : request.preparation_revision === 'engineering-ingestion-contract.v15' ||
            proposals.some(
              ({ provenance }) => provenance.rule_version === OPERATING_ROW_BRIDGE_REVISION,
            )
          ? 'engineering-ingestion-contract.v15'
          : boundPdfPublisher ||
              request.preparation_revision === 'engineering-ingestion-contract.v14'
            ? 'engineering-ingestion-contract.v14'
            : previousRevision;
  const bridge = buildProductionProductCandidate({
    preparation_revision: revision,
    intake: request.intake,
    captures,
    source_acquisitions,
    facts: qualified_facts,
    reconciliation,
    proposals,
  });
  const review_package = buildProductionReviewPackage({
    intake: request.intake,
    ...(request.source_resolution ? { source_resolution: request.source_resolution } : {}),
    reconciliation,
    bridge,
  });
  // The explicit generation survives human source review and store replay.
  // Earlier preparations keep their original shape and interpretation.
  return {
    status: 'review_ready',
    ...(revision ? { preparation_revision: revision } : {}),
    ...common,
    reconciliation,
    proposals,
    bridge,
    review_package,
  };
};
