import type {
  SourceGroundedDraft,
  SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import { OPERATING_ROW_INTERPRETER } from './publication-ratings.js';
import { preparedAcNeutralBond } from './production-ac-bond-evidence.js';

export const authoredScopeBasis = 'review-scope-continuity.v2';
export type AuthoredScopeBasis = 'review-scope-continuity.v1' | typeof authoredScopeBasis;

const assertionScope = (fact: SourceGroundedFact) =>
  artifactDigest({
    quantity: fact.quantity,
    basis: fact.basis,
    mode: fact.mode,
    direction: fact.direction,
    domain: fact.electrical_domain,
    normalized: fact.normalized,
    ...(fact.scope ? { scope: fact.scope } : {}),
    conditions: [...fact.conditions].sort((a, b) => a.key.localeCompare(b.key)),
    unresolved: [...fact.unresolved_conditions].sort(),
  });

const namedPorts = (draft: SourceGroundedDraft, factId: string) =>
  (draft.ports ?? [])
    .filter((port) => port.source_fact_ids.includes(factId))
    .map((port) => port.id)
    .sort();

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
  scopeBasis?: AuthoredScopeBasis,
) {
  const assertions = new Map<string, AuthoredInventoryAssertion>();
  const editions = new Map<string, AuthoredInventoryEdition>();
  for (const prepared of preparations) {
    const proposals = new Map<string, string[]>();
    const choices = new Map<string, NonNullable<AuthoredInventoryAssertion['operating_choices']>>();
    for (const proposal of prepared.status === 'review_ready' ? prepared.proposals : [])
      for (const fact of proposal.fact_refs ?? []) {
        const ids = proposals.get(fact.digest) ?? [];
        proposals.set(fact.digest, [...ids, proposal.id]);
        const statement = proposal.semantic_assertions?.find(
          (assertion) =>
            assertion.source_fact_digest === fact.digest &&
            assertion.rule.interpreter === OPERATING_ROW_INTERPRETER,
        );
        const members = statement?.normalized_value;
        if (
          Array.isArray(members) &&
          members.every((value) => typeof value === 'number') &&
          (statement?.target === 'electrical.ac_output_voltage_options_v' ||
            statement?.target === 'electrical.ac_output_frequency_options_hz')
        )
          choices.set(fact.digest, {
            unit: statement.target === 'electrical.ac_output_voltage_options_v' ? 'V' : 'Hz',
            members,
          });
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
          ...(choices.has(assertion) ? { operating_choices: choices.get(assertion)! } : {}),
          proposals: [
            ...new Set([...(prior?.proposals ?? []), ...(proposals.get(assertion) ?? [])]),
          ].sort(),
        });
      }
    }
    if (scopeBasis)
      for (const { source, facts } of preparedAcNeutralBond(prepared)) {
        const edition = [...editions.values()].find(
          ({ digest, uri, retrieved_at }) =>
            digest === source.content_digest &&
            uri === source.url &&
            retrieved_at === source.retrieved_at,
        );
        if (!edition) continue;
        for (const fact of facts) {
          const scope = assertionScope(fact);
          const assertion = artifactDigest({
            capture: edition.capture,
            locator: fact.locator,
            scope,
          });
          assertions.set(assertion, {
            assertion,
            capture: edition.capture,
            capture_digest: edition.digest,
            locators: [fact.locator],
            applicability: {
              kind: 'exact_product',
              value: source.model,
              reason:
                'Retained model cover and mode-specific publication statement require review.',
            },
            label: fact.quantity,
            raw_value: fact.original.source_literal ?? fact.original.value,
            proposals: [],
            scope,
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
        ...(scopeBasis ? { scope: assertionScope(fact) } : {}),
        ...(scopeBasis === authoredScopeBasis
          ? {
              prior_document_revision: source.document_revision,
              prior_port_ids: namedPorts(draft, fact.id),
            }
          : {}),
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
  prior_document_revision?: string | null;
  prior_port_ids?: string[];
  scope?: string;
  operating_choices?: { unit: 'V' | 'Hz'; members: readonly number[] };
}

type Inventory = ReturnType<typeof authoredSourceInventory>;
const publicationText = (value: unknown) =>
  (typeof value === 'string' ? value : JSON.stringify(value))
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ');

function linksOperatingChoice(statement: AuthoredInventoryAssertion, fact: SourceGroundedFact) {
  const choices = statement.operating_choices;
  if (!choices) return true;
  const voltage = choices.unit === 'V';
  const value = fact.normalized.value;
  // Covering a compound row requires the literal cell and an actual member in
  // its published mode. A sibling mode, interpolated value or arbitrary source
  // summary can never stand in for a reviewed setting.
  return (
    fact.original.source_literal !== undefined &&
    publicationText(fact.original.source_literal) === publicationText(statement.raw_value) &&
    fact.quantity === (voltage ? 'output_voltage_nominal' : 'output_frequency_hz') &&
    fact.direction === 'output' &&
    fact.electrical_domain === 'ac' &&
    fact.mode === 'inversion' &&
    fact.normalized.unit === choices.unit &&
    typeof value === 'number' &&
    choices.members.includes(value) &&
    fact.conditions.some(
      (condition) =>
        condition.key === (voltage ? 'configured_output_voltage' : 'configured_output_frequency') &&
        condition.unit === choices.unit &&
        condition.value === value,
    )
  );
}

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
  const scopes = inventory.assertions.some(({ scope }) => scope !== undefined)
    ? new Map(draft.facts.map((fact) => [fact.id, assertionScope(fact)]))
    : undefined;
  const rows = inventory.assertions.map((assertion) => {
    const edition = inventory.editions.find((entry) => entry.capture === assertion.capture)!;
    const matchingFacts = draft.facts.filter((fact) => {
      const source = sources.get(fact.source_id);
      // Alternate captures can reconcile an earlier typed assertion only when
      // the bytes, edition label, exact locator, wording and named scope agree.
      // A port alias with different names needs its own review disposition.
      const captureScope =
        assertion.prior_document_revision === undefined
          ? source?.url === edition.uri && source.retrieved_at === edition.retrieved_at
          : source?.document_revision === assertion.prior_document_revision &&
            JSON.stringify(assertion.prior_port_ids) === JSON.stringify(namedPorts(draft, fact.id));
      return (
        !roleIds.has(fact.id) &&
        source?.content_digest === edition.digest &&
        captureScope &&
        linksOperatingChoice(assertion, fact) &&
        (assertion.scope === undefined || assertion.scope === scopes?.get(fact.id)) &&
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
    });
    const fact_ids = matchingFacts.map((fact) => fact.id).sort();
    const unrepresented = assertion.operating_choices?.members.filter(
      (choice) => !matchingFacts.some((fact) => fact.normalized.value === choice),
    );
    const partial = !!unrepresented?.length;
    const disposition = dispositions.get(assertion.assertion);
    dispositions.delete(assertion.assertion);
    if (fact_ids.length && !partial && disposition)
      throw Error('Source assertion already represented in the draft: ' + assertion.assertion);
    return {
      ...assertion,
      fact_ids,
      ...(partial ? { unrepresented_operating_choices: unrepresented } : {}),
      ...(disposition ? { disposition } : {}),
    };
  });
  if (dispositions.size)
    throw Error('Source inventory contains an unrecognized assertion disposition');
  return {
    digest: inventory.digest,
    editions: inventory.editions,
    rows,
    missing: rows
      .filter(
        (row) => (!row.fact_ids.length || row.unrepresented_operating_choices) && !row.disposition,
      )
      .map((row) => row.assertion),
  };
}
