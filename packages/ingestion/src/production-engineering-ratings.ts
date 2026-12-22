import type {
  SourceGroundedDraft,
  SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import type { AuthoredSourceProof } from './source-grounded-authoring.js';
import {
  engineeringRatingMeaning,
  type EngineeringRatingMeaning,
} from './engineering-rating-meaning.js';
import { artifactDigest, deterministicSerialize } from './production-contracts.js';
import {
  ENGINEERING_RATING_INTERPRETER,
  OPERATING_ROW_INTERPRETER,
} from './publication-ratings.js';
import { replaySemanticAssertion } from './semantic-rules.js';
import { readPdfPublisherEvidence } from './pdf-publisher-evidence.js';

type ReviewScope = NonNullable<EngineeringRatingMeaning['review']>;
const reviewQuestions: Record<ReviewScope, string> = {
  shared_model_cell:
    'Does the printed value cell span the exact selected model? Check borders, blank sibling cells and edition.',
  charging_output:
    'Does this continuous current describe the DC charging output, rather than another device state or port?',
  battery_terminal:
    'Is this the connected battery terminal operating range for the function under review?',
  ambient_point:
    'Does this operating temperature describe ambient at the proposed component, with any stated limits preserved?',
};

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

/** A snapshot-bound preview for ordinary authored review. It can return
 * numeric suggestions with an explicit scope question. Only the reviewed
 * draft and its independent approval can add a value to a product record. */
export function preparedEngineeringRatings(preparation: ProductionIngestWorkflowResult) {
  if (preparation.status !== 'review_ready') return [];
  return preparation.proposals.flatMap((proposal) => {
    if (!['mapped', 'unresolved'].includes(proposal.disposition)) return [];
    return (proposal.semantic_assertions ?? []).flatMap((assertion) => {
      const fact = preparation.qualified_facts.find((item) => item.id === assertion.source_fact_id);
      if (
        !fact ||
        !proposal.fact_refs?.some(
          (claim) => claim.reference === fact.id && claim.digest === artifactDigest(fact),
        )
      )
        return [];
      let meaning =
        assertion.rule.interpreter === ENGINEERING_RATING_INTERPRETER
          ? engineeringRatingMeaning(fact)
          : undefined;
      if (
        assertion.rule.interpreter === OPERATING_ROW_INTERPRETER &&
        assertion.target === 'thermal.operating_temperature_range_c' &&
        typeof assertion.normalized_value === 'object' &&
        assertion.normalized_value &&
        !Array.isArray(assertion.normalized_value) &&
        typeof assertion.normalized_value.min === 'number' &&
        typeof assertion.normalized_value.max === 'number'
      ) {
        meaning = {
          target: assertion.target,
          quantity: 'ambient_temperature_range',
          value: { min: assertion.normalized_value.min, max: assertion.normalized_value.max },
          unit: 'degC',
          mode: 'all',
          basis: 'operating',
          conditions: [],
          review: 'ambient_point',
        };
      }
      if (
        !meaning ||
        !preparation.qualifications.some((q) =>
          q.facts.some(
            (row) => row.id === fact.id && artifactDigest(row) === assertion.source_fact_digest,
          ),
        ) ||
        deterministicSerialize(assertion) !==
          deterministicSerialize(
            replaySemanticAssertion(fact, preparation.qualified_facts, assertion),
          ) ||
        deterministicSerialize(meaning.value) !== deterministicSerialize(assertion.normalized_value)
      )
        return [];
      const guarded = meaning.review === 'shared_model_cell';
      if (
        guarded
          ? proposal.disposition !== 'unresolved' ||
            assertion.review_required_reasons.length !== 1 ||
            proposal.semantic_assertions?.some(
              (peer) =>
                deterministicSerialize(peer.normalized_value) !==
                deterministicSerialize(meaning.value),
            )
          : proposal.disposition !== 'mapped' ||
            !preparation.bridge.projected_proposal_ids.includes(proposal.id)
      )
        return [];
      const intake = preparation.intake;
      const applicable = fact.metadata.applicability;
      if (
        guarded
          ? fact.metadata.raw_identifier !== intake.product_model &&
            fact.metadata.raw_identifier !== intake.manufacturer_part_number
          : applicable.kind === 'exact_product'
            ? applicable.value !== intake.product_model
            : !['exact_mpn_or_sku', 'exact_sku'].includes(applicable.kind) ||
              !intake.manufacturer_part_number ||
              applicable.value !== intake.manufacturer_part_number
      )
        return [];
      const acquisition = preparation.acquisition;
      const capture = [
        acquisition.seed_capture,
        ...acquisition.candidates.flatMap((row) =>
          row.capture && row.candidate.officiality === 'official' ? [row.capture] : [],
        ),
      ].find(
        (row) =>
          row.disposition === 'authoritative' &&
          artifactDigest(row.artifact) === fact.source_capture.digest,
      );
      if (
        !capture?.source ||
        !capture.artifact.content_digest ||
        acquisition.artifact?.officiality !== 'official' ||
        !preparation.document_extractions.some(
          (document) =>
            artifactDigest(document) === fact.document_extraction?.digest &&
            document.source_capture.digest === fact.source_capture.digest,
        )
      )
        return [];
      const identity = fact.evidence?.find((entry) => entry.role === 'subject')?.locator?.path;
      const location = fact.evidence?.find((entry) => entry.role === 'value')?.locator?.path;
      const uri = capture.artifact.final_uri ?? capture.artifact.requested_uri;
      const publisher =
        capture.artifact.source_provenance?.publisher ??
        readPdfPublisherEvidence(
          fact,
          intake.manufacturer,
          preparation.preparation_revision === 'engineering-ingestion-contract.v17'
            ? uri
            : undefined,
        );
      if (
        !identity ||
        !location ||
        !uri ||
        typeof publisher !== 'string' ||
        !publisherMatchesManufacturer(publisher, intake.manufacturer) ||
        typeof fact.metadata.raw_value !== 'string'
      )
        return [];
      const source: SourceGroundedDraft['sources'][number] = {
        id: 'rating-source.' + artifactDigest({ capture: fact.source_capture.digest }).slice(7, 31),
        url: uri,
        publisher: intake.manufacturer,
        model: intake.product_model,
        identity_locator: identity,
        retrieved_at: capture.artifact.retrieved_at,
        content_digest: capture.artifact.content_digest,
        document_revision: capture.artifact.document_revision ?? null,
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
      return [
        {
          id: fact.id,
          proposal_id: proposal.id,
          source,
          declared_publisher: publisher,
          proof,
          meaning,
          literal: fact.metadata.raw_value,
          evidence: fact.evidence ?? [],
          ...(meaning.review ? { question: reviewQuestions[meaning.review] } : {}),
        },
      ];
    });
  });
}

export interface PreparedRatingSelection {
  fact_id: string;
  interpretation?: { scope: ReviewScope; rationale: string };
}

/** Copies only production-owned values/conditions into the existing authored
 * contract. The caller answers the exact printed scope question and uses the
 * normal fact review, admission and separate engineering verification steps. */
export function bindPreparedEngineeringRatings(
  preparation: ProductionIngestWorkflowResult,
  selected: readonly PreparedRatingSelection[],
) {
  if (new Set(selected.map((row) => row.fact_id)).size !== selected.length)
    throw Error('Duplicate prepared engineering rating');
  const previews = preparedEngineeringRatings(preparation);
  const decisions = selected.map(({ fact_id, interpretation }) => {
    const matches = previews.filter((item) => item.id === fact_id);
    if (matches.length !== 1)
      throw Error('Prepared engineering rating is no longer uniquely available: ' + fact_id);
    const row = matches[0]!;
    const m = row.meaning;
    if (
      m.review
        ? interpretation?.scope !== m.review || !interpretation.rationale.trim()
        : interpretation !== undefined
    )
      throw Error(row.question ?? 'This rating has no unresolved scope question');
    const source = row.source;
    const make = (
      quantity: string,
      value: EngineeringRatingMeaning['value'],
      basis: SourceGroundedFact['basis'],
    ): SourceGroundedFact => ({
      id: 'prepared-rating.' + artifactDigest({ fact: row.id, quantity }).slice(7, 31),
      source_id: source.id,
      quantity,
      basis,
      mode: m.mode,
      direction: m.direction ?? (m.review === 'ambient_point' ? 'none' : 'output'),
      electrical_domain: m.domain ?? (m.review === 'ambient_point' ? 'none' : 'dc'),
      locator: row.proof.locator,
      context_digest: source.content_digest,
      original: {
        value: deterministicSerialize(value),
        unit: m.unit,
        presentation: 'source_value_reconstruction',
        source_literal: row.literal,
      },
      normalized: { value, unit: m.unit },
      normalization: 'identity',
      conditions: m.conditions,
      unresolved_conditions: [],
      disposition: 'typed_consumer',
    });
    const facts = [make(m.quantity, m.value, m.basis)];
    if (m.nominal !== undefined) facts.push(make('output_voltage_nominal', m.nominal, 'nominal'));
    return { ...row, ...(interpretation ? { interpretation } : {}), facts };
  });
  return {
    sources: [...new Map(decisions.map((row) => [row.source.id, row.source])).values()],
    proofs: [
      ...new Map(
        decisions.map((row) => [row.proof.source_id + ' ' + row.proof.locator, row.proof]),
      ).values(),
    ],
    facts: decisions.flatMap((row) => row.facts),
    decisions,
  };
}
