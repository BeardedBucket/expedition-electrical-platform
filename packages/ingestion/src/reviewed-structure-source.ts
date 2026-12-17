import {
  humanSourceContext,
  humanStatementFact,
  type HumanSourceStatement,
} from './human-adjudication.js';
import {
  deterministicSerialize,
  type DocumentExtractionArtifact,
  type QualifiedFactArtifact,
} from './production-contracts.js';
import { readSourceOwnedSpecification } from './source-owned-specification.js';

export const REVIEWED_STRUCTURE_COMPOSITION_REVISION = 'reviewed-component-structure.v1';

/** The reviewer selects the meaning of a complete claim. The interpreted
 * label targets the shared composition vocabulary, while the retained
 * publication owns every value and its unit. The full proof survives approval
 * and is replayed when the canonical object is rebuilt. */
export interface ReviewedStructureMapping {
  readonly kind: 'component_structure';
  readonly target: 'component_structure';
  readonly composition_label: string;
}

const compact = (value: string) => value.trim().replace(/\s+/g, ' ');

export function validateReviewedStructureSource(
  statement: HumanSourceStatement,
  mapping: ReviewedStructureMapping,
  documents: readonly DocumentExtractionArtifact[],
) {
  if (
    mapping.target !== 'component_structure' ||
    !mapping.composition_label.trim() ||
    compact(mapping.composition_label) !== mapping.composition_label ||
    [...mapping.composition_label].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    }) ||
    statement.conditions?.length ||
    statement.duration !== undefined ||
    statement.temperature !== undefined ||
    statement.revision !== undefined
  )
    throw Error(
      'Choose one complete source claim and retain any modeled condition in its source value.',
    );
  const original = compact(statement.wording).replace(/[.!]$/, '');
  const literal = compact(statement.value).replace(/[.!]$/, '');
  const originalLabel = compact(statement.label).replace(/[:=]$/, '').trimEnd();
  const fullClaim = [
    literal,
    `${originalLabel} ${literal}`,
    `${originalLabel}: ${literal}`,
    `${originalLabel} = ${literal}`,
  ].includes(original);
  if (!fullClaim) throw Error('The complete source wording must retain the full label and value.');
  const context = humanSourceContext(statement, documents);
  if (context.uncertain)
    throw Error(
      'Unresolved source or section applicability cannot populate a canonical structure.',
    );
  if (statement.applicability.relationship === 'source_record') {
    const row = readSourceOwnedSpecification(statement.citations[0]!, documents);
    if (
      compact(row.containing_context) !== compact(row.statement) ||
      compact(row.label) !== originalLabel
    )
      throw Error('The complete owner region must contain this independent reviewed source claim.');
  } else {
    const labelCited = statement.citations.some((ref) => ref.quote.includes(statement.label));
    const supported = context.entries.every(
      ({ text }) =>
        text.trim() === statement.wording.trim() ||
        (statement.applicability.relationship === 'text_heading' &&
          text.trim() === statement.applicability.citation?.quote.trim()),
    );
    if (!labelCited || !supported)
      throw Error(
        'Additional or detached source context requires a more specific composition contract.',
      );
  }
}

export function reviewedStructureView(fact: QualifiedFactArtifact): QualifiedFactArtifact {
  const proof = fact.human_source;
  const mapping = proof?.statement.mapping;
  if (!proof || mapping?.kind !== 'component_structure') return fact;
  if (deterministicSerialize(humanStatementFact(proof)) !== deterministicSerialize(fact))
    throw Error('Reviewed structure observation cannot reconstruct its exact source evidence.');
  validateReviewedStructureSource(proof.statement, mapping, proof.documents);
  // Existing production composers interpret a label and a complete literal.
  // This transient view removes only the proof wrapper and the context already
  // checked above. Durable fact references still point to the unmodified proof.
  const { human_source: source, ...rest } = fact;
  const { conditions, ...metadata } = rest.metadata;
  void source;
  void conditions;
  return {
    ...rest,
    metadata: { ...metadata, source_label: mapping.composition_label },
    evidence: rest.evidence?.filter((entry) => entry.role !== 'context'),
  };
}
