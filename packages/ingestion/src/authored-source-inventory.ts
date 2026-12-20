import type { SourceGroundedDraft } from '@expedition/engineering-core/source-grounded-draft';
import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

export interface AuthoredSourceCoverage {
  inventory_digest: string;
  dispositions: {
    assertion: string;
    outcome: 'informational' | 'out_of_scope' | 'unresolved' | 'withheld';
    rationale: string;
  }[];
}

/** Inventory precedes authoring. Derive its assertions from the owned source
 * preparation, including facts with no automatic proposal or projection. Keep
 * capture/extraction gaps visible even when there are no qualified assertions.
 * A source review remains responsible for text that qualification cannot read. */
export function authoredSourceInventory(
  preparations: readonly ProductionIngestWorkflowResult[],
  earlierDrafts: readonly SourceGroundedDraft[] = [],
) {
  const assertions = new Map<string, AuthoredInventoryAssertion>();
  const editions = new Map<string, AuthoredInventoryEdition>();
  for (const prepared of preparations) {
    const proposals = new Map<string, string[]>();
    for (const proposal of prepared.status === 'review_ready' ? prepared.proposals : [])
      for (const fact of proposal.fact_refs ?? []) {
        const ids = proposals.get(fact.digest) ?? [];
        proposals.set(fact.digest, [...ids, proposal.id]);
      }
    for (const capture of prepared.captures) {
      const captureRef = artifactDigest(capture);
      if (!capture.content_digest) continue;
      const source = prepared.document_extractions.find(
        (extraction) => extraction.source_capture.digest === captureRef,
      );
      const facts = prepared.qualified_facts.filter(
        (fact) => fact.source_capture.digest === captureRef,
      );
      editions.set(captureRef, {
        capture: captureRef,
        digest: capture.content_digest,
        uri: capture.final_uri ?? capture.requested_uri,
        retrieved_at: capture.retrieved_at,
        ...(source ? { extraction: artifactDigest(source) } : {}),
        qualified_assertions: facts.length,
      });
      for (const fact of facts) {
        const assertion = artifactDigest(fact);
        const prior = assertions.get(assertion);
        assertions.set(assertion, {
          assertion,
          capture: captureRef,
          capture_digest: capture.content_digest,
          locators: [
            ...new Set(
              (fact.evidence ?? [])
                .filter((entry) => entry.role === 'value')
                .flatMap((entry) => [entry.locator?.path, entry.locator?.fragment])
                .filter((entry): entry is string => !!entry),
            ),
          ].sort(),
          applicability: fact.metadata.applicability,
          ...(fact.metadata.source_label ? { label: fact.metadata.source_label } : {}),
          raw_value: fact.metadata.raw_value,
          proposals: [
            ...new Set([...(prior?.proposals ?? []), ...(proposals.get(assertion) ?? [])]),
          ].sort(),
        });
      }
    }
  }
  for (const draft of earlierDrafts) {
    for (const fact of draft.facts) {
      if (draft.product.role_proposal?.source_fact_ids.includes(fact.id)) continue;
      const source = draft.sources.find((entry) => entry.id === fact.source_id)!;
      const existing = [...editions.values()].find(
        (edition) =>
          edition.digest === source.content_digest &&
          edition.uri === source.url &&
          edition.retrieved_at === source.retrieved_at,
      );
      const capture = existing?.capture ?? artifactDigest(source);
      if (!existing)
        editions.set(capture, {
          capture,
          digest: source.content_digest,
          uri: source.url,
          retrieved_at: source.retrieved_at,
          qualified_assertions: 0,
        });
      const assertion = artifactDigest({ source, fact });
      assertions.set(assertion, {
        assertion,
        capture,
        capture_digest: source.content_digest,
        locators: [fact.locator],
        applicability: {
          kind: 'unresolved',
          reason: 'Earlier authored assertion requires its own current disposition.',
        },
        label: fact.quantity,
        raw_value: fact.original.value,
        proposals: [],
        prior_quantity: fact.quantity,
      });
    }
  }
  const inventory = {
    version: 'authored-source-inventory.v1' as const,
    editions: [...editions.values()].sort((a, b) => a.capture.localeCompare(b.capture)),
    assertions: [...assertions.values()].sort((a, b) => a.assertion.localeCompare(b.assertion)),
  };
  return { ...inventory, digest: artifactDigest(inventory) };
}

export interface AuthoredInventoryEdition {
  capture: string;
  digest: string;
  uri: string;
  retrieved_at?: string;
  extraction?: string;
  qualified_assertions: number;
}

export interface AuthoredInventoryAssertion {
  assertion: string;
  capture: string;
  capture_digest: string;
  locators: string[];
  applicability: ProductionIngestWorkflowResult['qualified_facts'][number]['metadata']['applicability'];
  label?: string;
  raw_value: ProductionIngestWorkflowResult['qualified_facts'][number]['metadata']['raw_value'];
  proposals: string[];
  prior_quantity?: string;
}

type Inventory = ReturnType<typeof authoredSourceInventory>;
const publicationText = (value: unknown) =>
  (typeof value === 'string' ? value : JSON.stringify(value))
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ');

export function reconcileAuthoredSourceInventory(
  inventory: Inventory,
  draft: SourceGroundedDraft,
  coverage?: AuthoredSourceCoverage,
) {
  if (
    coverage !== undefined &&
    (!coverage ||
      Object.keys(coverage).some((key) => !['inventory_digest', 'dispositions'].includes(key)) ||
      coverage.inventory_digest !== inventory.digest ||
      !Array.isArray(coverage.dispositions) ||
      coverage.dispositions.some(
        (row) =>
          !row ||
          Object.keys(row).some((key) => !['assertion', 'outcome', 'rationale'].includes(key)) ||
          typeof row.assertion !== 'string' ||
          typeof row.rationale !== 'string' ||
          !row.rationale.trim() ||
          !['informational', 'out_of_scope', 'unresolved', 'withheld'].includes(row.outcome),
      ) ||
      new Set(coverage.dispositions.map((row) => row.assertion)).size !==
        coverage.dispositions.length)
  )
    throw Error('Invalid or stale authored source inventory disposition');
  const dispositions = new Map(coverage?.dispositions.map((entry) => [entry.assertion, entry]));
  const sources = new Map(draft.sources.map((entry) => [entry.id, entry]));
  const roleIds = new Set(draft.product.role_proposal?.source_fact_ids);
  const rows = inventory.assertions.map((assertion) => {
    const edition = inventory.editions.find((entry) => entry.capture === assertion.capture)!;
    const fact_ids = draft.facts
      .filter((fact) => {
        const source = sources.get(fact.source_id);
        return (
          !roleIds.has(fact.id) &&
          source?.content_digest === edition.digest &&
          source.url === edition.uri &&
          source.retrieved_at === edition.retrieved_at &&
          (assertion.prior_quantity === undefined || assertion.prior_quantity === fact.quantity) &&
          [
            fact.original.source_literal,
            fact.original.value,
            fact.original.value + ' ' + fact.original.unit,
          ]
            .filter((value) => value !== undefined)
            .some((value) => publicationText(value) === publicationText(assertion.raw_value)) &&
          assertion.locators.includes(fact.locator)
        );
      })
      .map((fact) => fact.id)
      .sort();
    const disposition = dispositions.get(assertion.assertion);
    dispositions.delete(assertion.assertion);
    if (fact_ids.length && disposition)
      throw Error('Source assertion already represented in the draft: ' + assertion.assertion);
    return { ...assertion, fact_ids, ...(disposition ? { disposition } : {}) };
  });
  if (dispositions.size)
    throw Error('Source inventory contains an unrecognized assertion disposition');
  return {
    digest: inventory.digest,
    editions: inventory.editions,
    rows,
    missing: rows
      .filter((row) => !row.fact_ids.length && !row.disposition)
      .map((row) => row.assertion),
  };
}
