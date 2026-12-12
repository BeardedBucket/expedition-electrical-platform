import {
  artifactDigest,
  reviewPackageSnapshot,
  type DocumentSourceLocation,
} from './production-contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

export interface ExpectedSourceText {
  readonly text: string;
  readonly locator?: Pick<DocumentSourceLocation, 'page' | 'path' | 'row' | 'column'>;
}

/** Independent, edition-bound inventory authored against the publication.
 * An omitted target means the observation is currently for source review only. */
export interface ExpectedProductionFact {
  readonly id: string;
  readonly source: { readonly uri: string; readonly content_digest: string };
  readonly assertion: ExpectedSourceText;
  readonly source_label: string;
  readonly source_value: string;
  readonly applicability: string;
  readonly material_context?: readonly ExpectedSourceText[];
  readonly consumer?: { readonly name: string; readonly target: string };
}

const clean = (value: string) => value.replace(/\s+/g, ' ').trim();

function contains(text: string, expected: string) {
  return clean(text).includes(clean(expected));
}

function locatorMatches(
  actual: DocumentSourceLocation | undefined,
  expected: ExpectedSourceText['locator'],
) {
  return (
    !expected ||
    Object.entries(expected).every(
      ([key, value]) => actual?.[key as keyof DocumentSourceLocation] === value,
    )
  );
}

function countBy<T>(items: readonly T[], key: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const name = key(item);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

export function productionPreparationCounts(result: ProductionIngestWorkflowResult) {
  const review = result.status === 'review_ready' ? result : undefined;
  return {
    acquisition: countBy(result.captures, (capture) => capture.disposition),
    extraction: countBy(result.document_extractions, (document) => document.status),
    qualification: countBy(result.qualifications, (qualification) => qualification.outcome),
    applicability: countBy(result.qualified_facts, (fact) => fact.metadata.applicability.kind),
    proposals: countBy(review?.proposals ?? [], (proposal) => proposal.disposition),
    projected_proposals: review?.bridge.projected_proposal_ids?.length,
  };
}

/** Coverage diagnoses a preparation, preserving its review snapshot and source
 * edition. It does not relabel publisher text, merge revisions or grant engineering
 * authority. A projected field still needs an actual consumer evaluation. */
export function auditProductionIngestCoverage(
  result: ProductionIngestWorkflowResult,
  inventory: readonly ExpectedProductionFact[],
) {
  const review = result.status === 'review_ready' ? result : undefined;
  const interpretation = new Map(
    review?.bridge.reviewed_semantic_interpretation?.entries.map((entry) => [
      entry.proposal_id,
      entry,
    ]),
  );
  const projected = new Set(review?.bridge.projected_proposal_ids);
  const projectionHolds = new Map(
    review?.bridge.non_projected?.map(({ proposal_id, reason }) => [proposal_id, reason]),
  );
  const ids = new Set<string>();
  const observations = inventory.map((expected) => {
    if (
      !expected.id.trim() ||
      ids.has(expected.id) ||
      [expected.assertion, ...(expected.material_context ?? [])].some(
        (item) => !item.text.trim(),
      ) ||
      [expected.source_label, expected.source_value, expected.applicability].some(
        (value) => !value.trim(),
      )
    )
      throw new Error('Coverage inventory requires unique IDs and nonempty source observations.');
    ids.add(expected.id);
    const capturesAtUri = result.captures.filter(
      (capture) => (capture.final_uri ?? capture.requested_uri) === expected.source.uri,
    );
    const captures = capturesAtUri.filter(
      (capture) =>
        capture.disposition === 'authoritative' &&
        capture.content_digest === expected.source.content_digest,
    );
    const digests = new Set(captures.map((capture) => artifactDigest(capture)));
    const documents = result.document_extractions.filter((document) =>
      digests.has(document.source_capture.digest),
    );
    const hasExtracted = (observation: ExpectedSourceText) =>
      documents.some((document) =>
        document.blocks.some(
          (block) =>
            (locatorMatches(block.source_location ?? block.locator, observation.locator) &&
              contains(block.content ?? '', observation.text)) ||
            block.rows?.some(
              (row) =>
                locatorMatches(block.locator, observation.locator) &&
                contains(`${row.label} ${row.value}`, observation.text),
            ) ||
            block.cells?.some(
              (cell) =>
                locatorMatches(cell.source_location, observation.locator) &&
                contains(cell.value, observation.text),
            ),
        ),
      );
    const facts = result.qualified_facts.filter(
      (fact) =>
        digests.has(fact.source_capture.digest) &&
        clean(fact.metadata.source_label ?? fact.metadata.source_wording) ===
          clean(expected.source_label) &&
        (clean(String(fact.metadata.raw_value)) === clean(expected.source_value) ||
          (fact.metadata.source_unit !== undefined &&
            clean(`${fact.metadata.raw_value} ${fact.metadata.source_unit}`) ===
              clean(expected.source_value)) ||
          fact.evidence?.some(
            (item) =>
              item.role === 'value' && clean(item.text ?? '') === clean(expected.source_value),
          )) &&
        locatorMatches(
          fact.evidence?.find((item) => item.role === 'value')?.locator,
          expected.assertion.locator,
        ),
    );
    const applicable = facts.filter(
      (fact) =>
        ['exact_product', 'exact_mpn_or_sku'].includes(fact.metadata.applicability.kind) &&
        fact.metadata.applicability.value === expected.applicability &&
        ['exact', 'structurally_supported'].includes(fact.qualification_state ?? ''),
    );
    // All material observations must be retained together with one applicable
    // fact. Separate incomplete facts cannot be combined into a complete claim.
    const withContext = applicable.filter((fact) =>
      (expected.material_context ?? []).every((observation) =>
        fact.evidence?.some(
          (item) =>
            (item.role === 'qualifier' || item.role === 'context') &&
            locatorMatches(item.locator, observation.locator) &&
            contains(item.text ?? '', observation.text),
        ),
      ),
    );
    const completeRefs = new Map(withContext.map((fact) => [fact.id, artifactDigest(fact)]));
    const supportingProposals = (review?.proposals ?? []).flatMap((proposal) => {
      const entry = interpretation.get(proposal.id);
      const refs = entry?.selected_fact_refs ?? proposal.fact_refs ?? [];
      if (!refs.some((ref) => ref.reference && completeRefs.get(ref.reference) === ref.digest))
        return [];
      return [
        {
          id: proposal.id,
          disposition: proposal.disposition,
          state: entry?.state,
          target: entry?.target ?? proposal.target,
          projected: projected.has(proposal.id),
          projection_hold: projectionHolds.get(proposal.id),
        },
      ];
    });
    return {
      id: expected.id,
      acquisition: captures.length
        ? 'exact_edition'
        : capturesAtUri.some((capture) => capture.disposition === 'authoritative')
          ? 'different_bytes'
          : 'unavailable',
      assertion_extracted: hasExtracted(expected.assertion),
      material_context_extracted: (expected.material_context ?? []).map(hasExtracted),
      qualified_fact_ids: facts.map((fact) => fact.id),
      exact_applicability_fact_ids: applicable.map((fact) => fact.id),
      complete_context_fact_ids: [...completeRefs.keys()],
      proposals: supportingProposals,
      consumer: expected.consumer?.name,
      projected_to_consumer_target: expected.consumer
        ? supportingProposals.some(
            (proposal) => proposal.target === expected.consumer?.target && proposal.projected,
          )
        : undefined,
    };
  });
  return {
    review_snapshot: review && reviewPackageSnapshot(review.review_package),
    counts: productionPreparationCounts(result),
    observations,
  };
}
