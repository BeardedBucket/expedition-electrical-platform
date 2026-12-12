import {
  artifactDigest,
  reviewPackageSnapshot,
  type DocumentSourceLocation,
  type QualifiedFactArtifact,
} from './production-contracts.js';
import type { JsonValue } from './contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import { isSourceSemanticContext } from './qualified-context.js';
import { replayInstalledSourceDrafts } from '@expedition/engineering-core/engineering-passport';
import { verifiedInstalledCoverageCheck } from './production-coverage-consumer.js';

export interface ExpectedSourceText {
  readonly text: string;
  readonly locator?: Pick<DocumentSourceLocation, 'page' | 'path' | 'row' | 'column'>;
}

export interface ExpectedPublication {
  readonly uri: string;
  readonly content_digest: string;
}

export interface ExpectedMaterialContext extends ExpectedSourceText {
  /** Inline restrictions belong to an exact label or value. Separate notes need an
   * independent source locator and an explicit claim-level evidence link. */
  readonly scope?: 'label' | 'value' | 'qualifier';
}

/** Independent, edition-bound inventory authored against the publication.
 * An omitted target means the observation is currently for source review only. */
export interface ExpectedProductionFact {
  readonly id: string;
  readonly source: ExpectedPublication;
  readonly assertion: ExpectedSourceText;
  readonly source_label: string;
  readonly source_value: string;
  /** Optional independent reconstruction for a deliberately structured source value. */
  readonly source_structure?: JsonValue;
  readonly applicability: string;
  readonly material_context?: readonly ExpectedMaterialContext[];
  readonly comparison_key?: string;
  readonly semantic?: {
    readonly target: string;
    readonly value: JsonValue;
    readonly qualifiers?: JsonValue;
  };
  readonly consumer?: {
    readonly name: string;
    readonly target?: string;
    readonly check?: {
      readonly instance_id: string;
      readonly quantity: string;
      readonly source_fact_id: string;
      /** Claim automatic credit only for this proposal in the audited preparation. */
      readonly production_proposal_id?: string;
      /** Independent execution witness. The historical inventory deliberately
       * remains immutable and its selector-only results are a separate baseline. */
      readonly installed_witness?: {
        readonly component_id: string;
        readonly model: string;
        readonly part_number: string | null;
        readonly hardware_revision: string | null;
        readonly locator: string;
        readonly identity_locator: string;
        readonly mode: string;
        readonly direction: string;
        readonly electrical_domain: string;
        readonly original: JsonValue;
        readonly normalized: JsonValue;
        readonly basis: string;
        readonly conditions: JsonValue;
        readonly unresolved_conditions: JsonValue;
        readonly requirement: JsonValue;
      };
    };
  };
}

export interface CoverageAuditOptions {
  readonly required_publications?: readonly ExpectedPublication[];
  /** A required publication can lack a trusted digest, for example after a
   * transport hold. Its availability still belongs in the denominator. */
  readonly required_uris?: readonly string[];
  readonly revision_claims?: readonly {
    readonly older: ExpectedPublication;
    readonly newer: ExpectedPublication;
    readonly assertion: ExpectedSourceText;
    readonly applicability: string;
  }[];
  /** The operator adapter may supply observations from a successfully replayed
   * consumer artifact. Inventory fields alone carry no execution evidence. */
  readonly replayedConsumerCheck?: (
    expected: ExpectedProductionFact,
  ) => { readonly status: string; readonly evaluation_digest: string } | undefined;
  readonly installedReceipt?: unknown;
}

const clean = (value: string) => value.replace(/\s+/g, ' ').trim();

function contains(text: string, expected: string) {
  return clean(text).includes(clean(expected));
}

function sameValue(left: unknown, right: unknown) {
  if (left === undefined || right === undefined) return left === right;
  return artifactDigest(left) === artifactDigest(right);
}

function ownsExpectedModel(fact: QualifiedFactArtifact, expected: ExpectedProductionFact) {
  return (
    ['exact_product', 'exact_mpn_or_sku'].includes(fact.metadata.applicability.kind) &&
    fact.metadata.applicability.value === expected.applicability &&
    ['exact', 'structurally_supported'].includes(fact.qualification_state ?? '')
  );
}

function valueMatches(fact: QualifiedFactArtifact, expected: ExpectedProductionFact) {
  const { raw_value, source_unit } = fact.metadata;
  // A value citation may point to one fragment of a compound PDF row. Only the
  // fact's asserted value can match the expected assertion. In particular, a
  // single correct fragment does not validate a multi-model concatenation.
  if (expected.source_structure !== undefined)
    return sameValue(raw_value, expected.source_structure);
  if (raw_value === null || typeof raw_value === 'object') return false;
  const raw = clean(String(raw_value));
  const value = clean(expected.source_value);
  return (
    raw === value ||
    (source_unit !== undefined &&
      (clean(`${raw} ${source_unit}`) === value || clean(`${raw}${source_unit}`) === value))
  );
}

function hasClaimContext(fact: QualifiedFactArtifact, observation: ExpectedMaterialContext) {
  return fact.evidence?.some((item) => {
    const owner = item.source_reference;
    if (
      !owner ||
      ![fact.source_capture, fact.document_extraction].some(
        (reference) => reference?.kind === owner.kind && reference.digest === owner.digest,
      ) ||
      !locatorMatches(item.locator, observation.locator)
    )
      return false;
    if (observation.scope === 'label' || observation.scope === 'value')
      return item.role === observation.scope && contains(item.text ?? '', observation.text);
    // Exact, independently located qualifier text is required. Full-table
    // excerpts, loose excerpts without a locator and provenance never qualify.
    return (
      !!observation.locator &&
      Object.values(observation.locator).some((value) => value !== undefined) &&
      !item.locator?.path?.startsWith('utf8-table:') &&
      item.role === 'qualifier' &&
      isSourceSemanticContext(item) &&
      clean(item.text ?? '') === clean(observation.text)
    );
  });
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
  options: CoverageAuditOptions = {},
) {
  const installed =
    options.installedReceipt === undefined
      ? undefined
      : replayInstalledSourceDrafts(options.installedReceipt);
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
  const editionKey = ({ uri, content_digest }: ExpectedPublication) =>
    JSON.stringify([uri, content_digest]);
  const publicationEvidence = new Map<string, ReturnType<typeof inspectPublication>>();
  const inspect = (source: ExpectedPublication) => {
    const key = editionKey(source);
    if (!publicationEvidence.has(key)) publicationEvidence.set(key, inspectPublication(source));
    return publicationEvidence.get(key)!;
  };
  function inspectPublication(source: ExpectedPublication) {
    if (!source.uri.trim() || !/^sha256:[0-9a-f]{64}$/.test(source.content_digest))
      throw new Error('Coverage publication must identify a URI and exact SHA-256 digest.');
    const capturesAtUri = result.captures.filter(
      (capture) => (capture.final_uri ?? capture.requested_uri) === source.uri,
    );
    const captures = capturesAtUri.filter(
      (capture) =>
        capture.disposition === 'authoritative' && capture.content_digest === source.content_digest,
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
    return {
      source,
      digests,
      hasExtracted,
      acquisition: captures.length
        ? ('exact_edition' as const)
        : capturesAtUri.some((capture) => capture.disposition === 'authoritative')
          ? ('different_bytes' as const)
          : ('unavailable' as const),
    };
  }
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
    const { digests, hasExtracted, acquisition } = inspect(expected.source);
    const sameSlot = result.qualified_facts.filter(
      (fact) =>
        digests.has(fact.source_capture.digest) &&
        clean(fact.metadata.source_label ?? fact.metadata.source_wording) ===
          clean(expected.source_label) &&
        (!expected.assertion.locator ||
          fact.evidence?.some(
            (item) =>
              item.role === 'value' && locatorMatches(item.locator, expected.assertion.locator),
          )),
    );
    const facts = sameSlot.filter((fact) => valueMatches(fact, expected));
    const applicable = facts.filter((fact) => ownsExpectedModel(fact, expected));
    // All material observations must be retained together with one applicable
    // fact. Separate incomplete facts cannot be combined into a complete claim.
    const withContext = applicable.filter((fact) =>
      (expected.material_context ?? []).every((observation) => hasClaimContext(fact, observation)),
    );
    const matchingRefs = new Map(facts.map((fact) => [fact.id, artifactDigest(fact)]));
    const completeRefs = new Map(withContext.map((fact) => [fact.id, artifactDigest(fact)]));
    const supportingProposals = (review?.proposals ?? []).flatMap((proposal) => {
      const entry = interpretation.get(proposal.id);
      const refs = entry?.selected_fact_refs ?? proposal.fact_refs ?? [];
      if (!refs.some((ref) => ref.reference && matchingRefs.get(ref.reference) === ref.digest))
        return [];
      const claimRefs = refs.filter(
        (ref) => ref.reference && matchingRefs.get(ref.reference) === ref.digest,
      );
      const context_bound = claimRefs.every(
        (ref) => completeRefs.get(ref.reference!) === ref.digest,
      );
      const target = entry?.target ?? proposal.target;
      const qualified =
        entry?.state === 'human_mapped' ? entry.qualified_value : proposal.qualified_value;
      const value = qualified
        ? qualified.value
        : entry?.state === 'human_mapped'
          ? entry.value
          : proposal.proposed_value;
      const qualifiers = qualified?.qualifiers;
      const mapped =
        entry?.state === 'human_mapped' ||
        ((!entry || entry.state === 'automatic') && proposal.disposition === 'mapped');
      const semantic_matches = expected.semantic
        ? mapped &&
          context_bound &&
          target === expected.semantic.target &&
          sameValue(value, expected.semantic.value) &&
          sameValue(qualifiers, expected.semantic.qualifiers)
        : undefined;
      return [
        {
          id: proposal.id,
          disposition: proposal.disposition,
          state: entry?.state,
          target,
          context_bound,
          semantic_matches,
          projected: projected.has(proposal.id),
          projection_hold: projectionHolds.get(proposal.id),
        },
      ];
    });
    const interpretation_states = [
      ...new Set(
        supportingProposals.map((proposal) =>
          proposal.state === 'automatic' || proposal.state === undefined
            ? proposal.disposition
            : proposal.state,
        ),
      ),
    ];
    return {
      id: expected.id,
      acquisition,
      assertion_extracted: hasExtracted(expected.assertion),
      material_context_extracted: (expected.material_context ?? []).map(hasExtracted),
      qualified_fact_ids: facts.map((fact) => fact.id),
      exact_applicability_fact_ids: applicable.map((fact) => fact.id),
      complete_context_fact_ids: [...completeRefs.keys()],
      produced_findings: sameSlot.flatMap<{
        fact_id: string;
        issue: 'value_mismatch' | 'variant_mismatch';
      }>((fact) => {
        if (!valueMatches(fact, expected) && ownsExpectedModel(fact, expected))
          return [{ fact_id: fact.id, issue: 'value_mismatch' as const }];
        if (
          valueMatches(fact, expected) &&
          !ownsExpectedModel(fact, expected) &&
          ['exact_product', 'exact_mpn_or_sku'].includes(fact.metadata.applicability.kind)
        )
          return [{ fact_id: fact.id, issue: 'variant_mismatch' as const }];
        return [];
      }),
      proposals: supportingProposals,
      interpretation_states,
      projection_findings: supportingProposals
        .filter(
          (proposal) =>
            proposal.projected &&
            (!proposal.context_bound ||
              (proposal.target === expected.semantic?.target &&
                proposal.semantic_matches === false)),
        )
        .map((proposal) => ({
          proposal_id: proposal.id,
          issue: proposal.context_bound ? 'normalization_differs' : 'unbound_claim_context',
        })),
      evidence_scope: expected.semantic
        ? 'normalized_claim_expected'
        : expected.consumer
          ? 'consumer_trace_expected'
          : 'source_only',
      consumer_evaluation:
        expected.consumer &&
        (installed
          ? verifiedInstalledCoverageCheck(installed, expected, review)
          : expected.consumer.check?.production_proposal_id
            ? undefined
            : options.replayedConsumerCheck?.(expected)),
      consumer: expected.consumer?.name,
      projected_to_consumer_target: expected.consumer?.target
        ? supportingProposals.some(
            (proposal) =>
              proposal.target === expected.consumer?.target &&
              proposal.projected &&
              proposal.context_bound &&
              proposal.semantic_matches !== false,
          )
        : undefined,
    };
  });
  const publications = [
    ...new Map(
      [...inventory.map((item) => item.source), ...(options.required_publications ?? [])].map(
        (source) => [editionKey(source), source],
      ),
    ).values(),
  ].map((source) => ({ ...source, acquisition: inspect(source).acquisition }));
  const requiredUris = [
    ...new Set([...publications.map((source) => source.uri), ...(options.required_uris ?? [])]),
  ].map((uri) => ({
    uri,
    acquired: result.captures.some(
      (capture) =>
        capture.disposition === 'authoritative' &&
        (capture.final_uri ?? capture.requested_uri) === uri,
    ),
  }));
  const comparisonGroups = new Map<string, number[]>();
  inventory.forEach((expected, index) => {
    if (!expected.comparison_key || !observations[index].complete_context_fact_ids.length) return;
    const key = JSON.stringify([expected.comparison_key, expected.applicability]);
    comparisonGroups.set(key, [...(comparisonGroups.get(key) ?? []), index]);
  });
  const conflicts = [...comparisonGroups.values()].flatMap((indices) => {
    const rows = indices.map((index) => inventory[index]);
    if (
      new Set(rows.map((row) => editionKey(row.source))).size < 2 ||
      new Set(
        rows.map((row) =>
          row.semantic ? artifactDigest(row.semantic.value) : clean(row.source_value),
        ),
      ).size < 2
    )
      return [];
    return [rows.map((row) => row.id)];
  });
  const revisions = (options.revision_claims ?? []).map((claim) => ({
    ...claim,
    status:
      editionKey(claim.older) !== editionKey(claim.newer) &&
      !!claim.assertion.locator &&
      Object.values(claim.assertion.locator).some((value) => value !== undefined) &&
      claim.applicability.trim() &&
      claim.assertion.text.trim() &&
      inspect(claim.older).acquisition === 'exact_edition' &&
      inspect(claim.newer).hasExtracted(claim.assertion)
        ? 'explicit_statement_retained'
        : 'unresolved',
  }));
  const measure = (inScope: (index: number) => boolean, matched: (index: number) => boolean) => {
    let expected = 0;
    let observed = 0;
    observations.forEach((_, index) => {
      if (!inScope(index)) return;
      expected++;
      if (matched(index)) observed++;
    });
    return { expected, observed };
  };
  return {
    review_snapshot: review && reviewPackageSnapshot(review.review_package),
    counts: productionPreparationCounts(result),
    publications,
    acquisition_requirements: requiredUris,
    conflicts,
    revisions,
    coverage: {
      acquired_publications: {
        expected: requiredUris.length,
        observed: requiredUris.filter((publication) => publication.acquired).length,
      },
      exact_publications: {
        expected: publications.length,
        observed: publications.filter((p) => p.acquisition === 'exact_edition').length,
      },
      extracted: measure(
        () => true,
        (i) => observations[i].assertion_extracted,
      ),
      exact_ownership: measure(
        () => true,
        (i) => !!observations[i].exact_applicability_fact_ids.length,
      ),
      material_context: measure(
        (i) => !!inventory[i].material_context?.length,
        (i) => !!observations[i].complete_context_fact_ids.length,
      ),
      interpreted: measure(
        (i) => !!inventory[i].semantic || !!inventory[i].consumer,
        (i) => !!observations[i].interpretation_states.length,
      ),
      normalization: measure(
        (i) => !!inventory[i].semantic,
        (i) => observations[i].proposals.some((p) => p.semantic_matches === true),
      ),
      projection: measure(
        (i) => !!inventory[i].consumer?.target,
        (i) => observations[i].projected_to_consumer_target === true,
      ),
      replayed_consumer: measure(
        (i) => !!inventory[i].consumer,
        (i) => !!observations[i].consumer_evaluation,
      ),
      automatic_consumer: measure(
        (i) => !!inventory[i].consumer,
        (i) => {
          const execution = observations[i].consumer_evaluation;
          return (
            !!execution && 'origin' in execution && execution.origin === 'production_candidate'
          );
        },
      ),
    },
    observations,
  };
}
