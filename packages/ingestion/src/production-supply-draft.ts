import {
  parseSourceGroundedDraft,
  type SourceGroundedDraft,
} from '@expedition/engineering-core/source-grounded-draft';
import {
  artifactDigest,
  deterministicSerialize,
  reviewPackageSnapshot,
} from './production-contracts.js';
import { buildProductionProductCandidate } from './production-candidate-bridge.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import { parseContextualMeasurement } from './qualified-values.js';
import { hasScopedHtmlSupply } from './html-supply-applicability.js';
import { hasScopedPdfSharedSupply } from './pdf-layout-qualification.js';

/** Bind a projected, explicit DC input envelope to the existing installed
 * source-draft consumer. The project still owns the instance and applied
 * voltage. No port, operating demand or reviewed product status is inferred. */
export function bindProductionSupplyDraft(
  preparation: ProductionIngestWorkflowResult,
  proposalId: string,
  componentId: string,
): SourceGroundedDraft | undefined {
  return bindProductionSupply(preparation, proposalId, componentId)?.draft;
}

/** The replay compares the full draft and the candidate-owned lineage together.
 * Neither a coincidentally identical manufacturer range nor a project instance
 * ID supplies a publication, model or order-code relationship. */
export function bindProductionSupply(
  preparation: ProductionIngestWorkflowResult,
  proposalId: string,
  componentId: string,
) {
  if (preparation.status !== 'review_ready') return undefined;
  const { intake, proposals, captures, reconciliation, source_acquisitions, qualified_facts } =
    preparation;
  const rebuilt = buildProductionProductCandidate({
    preparation_revision: preparation.preparation_revision,
    document_extractions: preparation.document_extractions,
    intake,
    proposals,
    captures,
    reconciliation,
    source_acquisitions,
    facts: qualified_facts,
  });
  if (
    artifactDigest(rebuilt) !== artifactDigest(preparation.bridge) ||
    !rebuilt.candidate ||
    !rebuilt.projected_proposal_ids.includes(proposalId)
  )
    return undefined;

  const proposal = proposals.find((item) => item.id === proposalId);
  const assertion = proposal?.qualified_value;
  const candidateFacts = assertion && rebuilt.candidate.qualified_value_evidence?.[assertion.id];
  if (
    proposal?.disposition !== 'mapped' ||
    assertion?.target !== 'electrical.input_voltage_range_v' ||
    assertion.qualifiers.electrical_domain !== 'dc' ||
    !proposal.fact_refs?.length ||
    !candidateFacts?.length ||
    deterministicSerialize(candidateFacts) !==
      deterministicSerialize(rebuilt.proposal_fact_ids[proposalId]) ||
    !Array.isArray(rebuilt.candidate.component_data.qualified_values) ||
    !rebuilt.candidate.component_data.qualified_values.some(
      (value) => deterministicSerialize(value) === deterministicSerialize(assertion),
    )
  )
    return undefined;

  const sources = new Map<string, SourceGroundedDraft['sources'][number]>();
  const facts: SourceGroundedDraft['facts'] = [];
  const applicability = new Set<string>();
  for (const reference of proposal.fact_refs) {
    const fact = qualified_facts.find((item) => item.id === reference.reference);
    const original = fact?.metadata.raw_value;
    // This adapter supports source endpoints already expressed in volts.
    // The consumer draft has no contextual range conversion for mV or kV.
    if (
      !fact ||
      artifactDigest(fact) !== reference.digest ||
      !(hasScopedHtmlSupply(fact) || hasScopedPdfSharedSupply(fact)) ||
      !preparation.qualifications.some((result) =>
        result.facts.some(
          (qualified) => qualified.id === fact.id && artifactDigest(qualified) === reference.digest,
        ),
      ) ||
      typeof original !== 'string' ||
      !/\d\s*V\s*DC$/i.test(original) ||
      fact.metadata.conditions?.length ||
      fact.evidence?.some((item) => item.role === 'qualifier')
    )
      return undefined;
    const binding = fact.metadata.applicability;
    if (binding.kind === 'exact_product' && binding.value === intake.product_model)
      applicability.add('model');
    else if (
      (binding.kind === 'exact_mpn_or_sku' || binding.kind === 'exact_sku') &&
      binding.value === intake.manufacturer_part_number &&
      !!binding.value
    )
      applicability.add('order_code');
    else return undefined;
    const measurement = parseContextualMeasurement(
      assertion.target,
      original,
      fact.metadata.source_unit,
    );
    if (deterministicSerialize(measurement?.value) !== deterministicSerialize(assertion.value))
      return undefined;
    const capture = captures.find((item) => artifactDigest(item) === fact.source_capture.digest);
    const uri = capture?.final_uri ?? capture?.requested_uri;
    const subject = fact.evidence?.find((item) => item.role === 'subject')?.locator?.path;
    const locator = fact.evidence?.find((item) => item.role === 'value')?.locator?.path;
    if (
      !capture?.content_digest ||
      !uri ||
      !subject ||
      !locator ||
      !preparation.document_extractions.some(
        (document) =>
          artifactDigest(document) === fact.document_extraction?.digest &&
          document.source_capture.digest === fact.source_capture.digest,
      ) ||
      capture.source_provenance?.publisher !== intake.manufacturer
    )
      return undefined;
    const sourceId = `production-supply.${artifactDigest({ capture: fact.source_capture.digest, subject }).slice(7, 31)}`;
    sources.set(sourceId, {
      id: sourceId,
      url: uri,
      publisher: intake.manufacturer,
      retrieved_at: capture.retrieved_at,
      content_digest: capture.content_digest,
      document_revision: null,
      model: intake.product_model,
      identity_locator: subject,
      rights: 'metadata_and_limited_facts_only',
      redistribution_grant: 'not_established',
    });
    facts.push({
      id: fact.id,
      quantity: 'input_voltage_range',
      basis: 'operating',
      mode: 'supply',
      direction: 'input',
      electrical_domain: 'dc',
      original: {
        value: deterministicSerialize(assertion.value),
        unit: 'V',
        presentation: 'source_value_reconstruction',
        source_literal: original,
      },
      normalized: { value: assertion.value, unit: 'V' },
      normalization: 'identity',
      source_id: sourceId,
      locator,
      context_digest: capture.content_digest,
      conditions: [],
      unresolved_conditions: [],
      disposition: 'typed_consumer',
    });
  }
  // A mixed model/code proposal does not establish that its model-level
  // observations belong to the same order code as its variant-level evidence.
  if (applicability.size !== 1) return undefined;
  const draft = parseSourceGroundedDraft({
    version: 'source-grounded-draft.v2',
    authority: 'codex_prepared_unreviewed',
    product: {
      id: componentId,
      manufacturer: intake.manufacturer,
      model: intake.product_model,
      manufacturer_part_number: applicability.has('order_code')
        ? intake.manufacturer_part_number!
        : null,
      hardware_revision: null,
    },
    intended_use: 'Provisional installed DC supply comparison from a production candidate',
    sources: [...sources.values()],
    facts,
    holds: ['Source review and installed circuit qualification remain required.'],
  });
  return {
    draft,
    preparation_snapshot: reviewPackageSnapshot(preparation.review_package),
    proposal_id: proposal.id,
    proposal_digest: artifactDigest(proposal),
    candidate_digest: artifactDigest(rebuilt.candidate),
    candidate_fact_ids: candidateFacts,
  };
}
