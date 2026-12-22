import {
  artifactDigest,
  artifactReference,
  deterministicSerialize,
  validateProductionArtifactSchema,
  type ArtifactReference,
  type ProductIntake,
  type QualifiedFactArtifact,
  type ReviewedSemanticDecision,
  type ReviewedSemanticDecisionReference,
  type ReviewedSemanticInterpretation,
  type ReviewedSemanticInterpretationEntry,
  type SemanticProposal,
  type SourceAcquisitionArtifact,
} from './production-contracts.js';
import type { JsonValue } from './contracts.js';
import {
  buildProductionSemanticProposals,
  hasSourceContractV4,
  buildLegacyProductionSemanticProposals,
  hasProductionEngineeringComposition,
  hasProductionPresentationReconciliation,
  hasProductionSourceBasis,
} from './production-semantic-bridge.js';
import {
  productionSemanticFieldDescriptor,
  productionSemanticFieldDescriptors,
  productionSemanticValueMatchesTarget,
  normalizeProductionSemanticTarget,
  validateProductionSemanticTargetContracts,
  type ProductionSemanticFieldDescriptor,
} from './field-mapping.js';
import { reviewedSemanticContext } from './semantic-context.js';
import type { QualifiedFactWholeIntakeReconciliationResult } from './reconciliation.js';
import { parseExactUnitValue, resolveUnit } from './units.js';
import { recognizeSemanticAssertion } from './semantic-rules.js';
import { isQualificationProvenance } from './qualified-context.js';
import { previewHumanMapping } from './human-adjudication.js';
import { assertSemanticTargetMeaning } from './semantic-target-meaning.js';

export const REVIEWED_SEMANTIC_POLICY_VERSION = 'reviewed-semantic.v3';

export interface ReviewedSemanticInput {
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
  readonly intake: ProductIntake;
  readonly source_acquisitions: readonly SourceAcquisitionArtifact[];
  readonly facts: readonly QualifiedFactArtifact[];
  readonly reconciliation: QualifiedFactWholeIntakeReconciliationResult;
  readonly proposals: readonly SemanticProposal[];
  readonly decisions?: readonly ReviewedSemanticDecision[];
}

const sorted = <T>(items: readonly T[], key: (item: T) => string): T[] =>
  [...items].sort((left, right) => key(left).localeCompare(key(right)));
const same = (left: unknown, right: unknown): boolean =>
  deterministicSerialize(left) === deterministicSerialize(right);
export const deterministicNormalizedValuesEqual = (left: unknown, right: unknown): boolean => {
  if (typeof left === 'number' && typeof right === 'number')
    // Permit only binary floating-point conversion noise, not measurement tolerance.
    return (
      Math.abs(left - right) <= Number.EPSILON * Math.max(1, Math.abs(left), Math.abs(right)) * 4
    );
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((value, index) => deterministicNormalizedValuesEqual(value, right[index]))
    );
  if (left !== null && right !== null && typeof left === 'object' && typeof right === 'object') {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;
    const keys = Object.keys(leftRecord).sort();
    return (
      same(keys, Object.keys(rightRecord).sort()) &&
      keys.every((key) => deterministicNormalizedValuesEqual(leftRecord[key], rightRecord[key]))
    );
  }
  return same(left, right);
};
export const canonicalizeConversionNoise = (value: JsonValue): JsonValue => {
  if (typeof value === 'number') {
    // Fifteen significant decimal digits remove conversion noise only inside the existing 4-ULP allowance.
    const concise = Number(value.toPrecision(15));
    return deterministicNormalizedValuesEqual(value, concise) ? concise : value;
  }
  if (Array.isArray(value)) return value.map(canonicalizeConversionNoise);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, canonicalizeConversionNoise(item)]),
    );
  return value;
};
const refKey = (reference: ArtifactReference): string =>
  `${reference.kind}:${reference.reference ?? ''}:${reference.digest}`;
const decisionReference = (decision: ReviewedSemanticDecision): ReviewedSemanticDecisionReference =>
  artifactReference('reviewed_semantic_decision', decision, decision.id, decision.schema_version);

export const reviewedSemanticInputSnapshot = (
  input: Omit<ReviewedSemanticInput, 'decisions'>,
): string =>
  artifactDigest({
    intake: artifactDigest(input.intake),
    source_acquisitions: sorted(input.source_acquisitions, artifactDigest).map(artifactDigest),
    reconciliation: artifactDigest(input.reconciliation),
    facts: sorted(input.facts, (fact) => fact.id).map(artifactDigest),
    proposals: sorted(input.proposals, (proposal) => proposal.id).map(artifactDigest),
  });

export const validateReviewedSemanticDecision = (
  decision: ReviewedSemanticDecision,
): readonly string[] => {
  const issues = [...validateProductionArtifactSchema(decision)];
  if (
    ![
      'reviewed-semantic.v1',
      'reviewed-semantic.v2',
      'human-adjudication.v1',
      REVIEWED_SEMANTIC_POLICY_VERSION,
    ].includes(decision.validation_policy_version)
  )
    issues.push('Unsupported reviewed semantic policy version.');
  if (decision.artifact_kind !== 'reviewed_semantic_decision')
    issues.push('Decision artifact kind is invalid.');
  if (decision.proposal_ref.kind !== 'semantic_proposal' || !decision.proposal_ref.reference)
    issues.push('Decision must identify its semantic proposal.');
  if (!Number.isSafeInteger(decision.revision) || decision.revision < 1)
    issues.push('Decision revision must be a positive safe integer.');
  if ((decision.revision === 1) !== (decision.previous_decision === undefined))
    issues.push('Revision 1 must have no predecessor; later revisions must identify one.');
  if (!decision.fact_refs.length) issues.push('Decision must bind at least one qualified fact.');
  if (
    new Set(decision.fact_refs.map(refKey)).size !== decision.fact_refs.length ||
    new Set((decision.selected_fact_refs ?? []).map(refKey)).size !==
      (decision.selected_fact_refs ?? []).length
  )
    issues.push('Decision fact references must be distinct.');
  if (
    (decision.selected_fact_refs ?? []).some(
      (reference) => !decision.fact_refs.some((bound) => same(bound, reference)),
    )
  )
    issues.push('Selected facts must be included in the decision evidence references.');
  if (
    ['map', 'reject', 'schema_gap', 'not_applicable'].includes(decision.outcome) &&
    !decision.rationale?.trim()
  )
    issues.push(`Outcome '${decision.outcome}' requires a rationale.`);
  if (decision.outcome === 'map') {
    if (decision.qualified_value && !decision.human_mapping)
      issues.push('Qualified manual mappings require an evidence-bound typed intent.');
    if (
      (decision.human_mapping || decision.qualified_value) &&
      decision.validation_policy_version !== 'human-adjudication.v1'
    )
      issues.push('Human qualified mappings require the versioned human adjudication policy.');
    if (!decision.target?.trim()) issues.push('Map decisions require a canonical target.');
    if (decision.normalized_value === undefined)
      issues.push('Map decisions require a normalized semantic value.');
  } else if (
    decision.human_mapping !== undefined ||
    decision.qualified_value !== undefined ||
    decision.target !== undefined ||
    decision.normalized_value !== undefined ||
    decision.normalized_unit !== undefined ||
    decision.source_unit !== undefined
  ) {
    issues.push(`Outcome '${decision.outcome}' cannot carry a canonical mapping.`);
  }
  if (decision.outcome === 'schema_gap') {
    if (!decision.schema_gap?.concept_key.trim() || !decision.schema_gap.explanation.trim())
      issues.push('Schema-gap decisions require a concept key and explanation.');
  } else if (decision.schema_gap !== undefined) {
    issues.push('Only schema-gap decisions may include schema-gap metadata.');
  }
  return issues;
};

const sourceUnitInRawValue = (fact: QualifiedFactArtifact): string | undefined => {
  if (typeof fact.metadata.raw_value !== 'string') return undefined;
  const match = fact.metadata.raw_value
    .trim()
    .match(/^[-+]?(?:(?:\d{1,3}(?:,\d{3})+)|(?:\d+(?:\.\d+)?)|(?:\.\d+))\s*(.+)$/);
  const unitText = match?.[1]?.trim();
  return unitText && resolveUnit(unitText) ? resolveUnit(unitText)?.symbol : undefined;
};

export const effectiveReviewedSemanticSourceUnit = (
  fact: QualifiedFactArtifact,
  reviewedSourceUnit?: string,
): string | undefined => {
  const retainedUnit = fact.metadata.source_unit;
  const retained = retainedUnit ? resolveUnit(retainedUnit) : undefined;
  const explicitUnit = sourceUnitInRawValue(fact);
  if (reviewedSourceUnit) {
    const requested = resolveUnit(reviewedSourceUnit);
    if (!requested) throw new Error(`Source unit '${reviewedSourceUnit}' is unsupported.`);
    if (retained && retained.id !== requested.id)
      throw new Error(`Source unit '${reviewedSourceUnit}' contradicts retained source metadata.`);
    if (!retained && (!explicitUnit || resolveUnit(explicitUnit)?.id !== requested.id))
      throw new Error('A recovered source unit must be explicit in retained raw evidence.');
    return requested.symbol;
  }
  return retained?.symbol ?? explicitUnit;
};

export type ReviewedSemanticTargetDescriptor = ProductionSemanticFieldDescriptor;

export interface ReviewedSemanticMappingPreview {
  readonly target: string;
  readonly selected_fact_ids: readonly string[];
  readonly source_assertions: readonly {
    readonly fact_id: string;
    readonly source_label?: string;
    readonly raw_value: JsonValue;
    readonly source_unit?: string;
    readonly effective_source_unit?: string;
  }[];
  readonly normalized_value: JsonValue;
  readonly normalized_unit: string;
  readonly source_unit?: string;
}

/** Selectable fields come only from explicit canonical contracts, never label aliases. */
export const reviewedSemanticTargetsForFacts = (
  selectedFacts: readonly QualifiedFactArtifact[],
  allFacts: readonly QualifiedFactArtifact[],
  acquisitions: readonly SourceAcquisitionArtifact[],
): readonly ReviewedSemanticTargetDescriptor[] => {
  const contexts = selectedFacts.map((fact) =>
    reviewedSemanticContext(fact, allFacts, acquisitions),
  );
  return productionSemanticFieldDescriptors()
    .filter((descriptor) => {
      try {
        previewReviewedSemanticMapping(
          descriptor.canonical_field,
          selectedFacts,
          allFacts,
          acquisitions,
        );
        return true;
      } catch {
        return false;
      }
    })
    .filter((descriptor) =>
      contexts.every((context) =>
        productionSemanticFieldDescriptor(
          descriptor.canonical_field,
          context?.role,
          context?.region,
        ),
      ),
    )
    .sort((left, right) => left.canonical_field.localeCompare(right.canonical_field))
    .map(
      ({
        canonical_field,
        value_shapes,
        dimension,
        unit,
        allows_unit_conversion,
        allowed_roles,
        allowed_regions,
        human_adjudication,
        normalizer_version,
      }) => ({
        canonical_field,
        value_shapes,
        dimension,
        unit,
        allows_unit_conversion,
        ...(allowed_roles ? { allowed_roles } : {}),
        ...(allowed_regions ? { allowed_regions } : {}),
        human_adjudication,
        normalizer_version,
      }),
    );
};

/** Pure, non-persisting normalization shared with persisted decision replay. */
export const previewReviewedSemanticMapping = (
  target: string,
  selectedFacts: readonly QualifiedFactArtifact[],
  allFacts: readonly QualifiedFactArtifact[],
  acquisitions: readonly SourceAcquisitionArtifact[],
  reviewedSourceUnit?: string,
  policyVersion: string = REVIEWED_SEMANTIC_POLICY_VERSION,
): ReviewedSemanticMappingPreview => {
  if (!selectedFacts.length) throw new Error('A map decision must select supporting evidence.');
  // Corrected source facts carry a typed, replayable meaning. Sending them back
  // through the legacy scalar route would evade the new direction/context checks.
  if (selectedFacts.some((f) => f.human_source))
    throw new Error(
      'Use Correct source information or model scope to revise this human-adjudicated engineering interpretation.',
    );
  for (const fact of selectedFacts) {
    const a = recognizeSemanticAssertion(fact, allFacts);
    if (
      fact.metadata.conditions?.length ||
      fact.metadata.duration !== undefined ||
      fact.metadata.temperature_context !== undefined ||
      fact.metadata.revision_context !== undefined ||
      fact.metadata.derivation !== undefined ||
      fact.metadata.derived_value !== undefined ||
      fact.metadata.alternative_interpretations !== undefined ||
      fact.evidence?.some(
        (e) =>
          (e.role === 'qualifier' || e.role === 'context') && !isQualificationProvenance(e, fact),
      ) ||
      (a &&
        (a.target !== target ||
          a.qualifiers.electrical_domain ||
          a.qualifiers.source_conditions ||
          a.qualifiers.comparison ||
          a.qualifiers.battery_voltage_v ||
          a.qualifiers.measurement_basis))
    )
      // The existing manual decision binds a scalar, not a condition interpreter.
      // Human intent cannot erase context. Add/review a reusable qualified rule
      // or retain an explicit unresolved/schema-gap disposition instead.
      throw new Error(
        `Retained source fact '${fact.id}' requires a qualifier-preserving semantic rule; a scalar map cannot discard source context.`,
      );
  }
  const contexts = selectedFacts.map((fact) =>
    reviewedSemanticContext(fact, allFacts, acquisitions),
  );
  if (
    contexts.some(
      (context) => !productionSemanticFieldDescriptor(target, context?.role, context?.region),
    )
  )
    throw new Error(`Canonical target '${target}' is unsupported for this fact context.`);
  const descriptor = productionSemanticFieldDescriptor(
    target,
    contexts[0]?.role,
    contexts[0]?.region,
  );
  if (!descriptor) throw new Error(`Canonical target '${target}' is not supported.`);
  if (policyVersion === 'reviewed-semantic.v3')
    for (const fact of selectedFacts) {
      if (
        !['exact', 'structurally_supported'].includes(fact.qualification_state ?? '') ||
        !fact.metadata.applicability?.value ||
        !['exact_product', 'exact_mpn_or_sku'].includes(fact.metadata.applicability.kind ?? '')
      )
        throw Error(
          'Requested-model applicability is unresolved; input shape is not semantic eligibility',
        );
      assertSemanticTargetMeaning(
        target,
        fact.metadata.raw_value,
        effectiveReviewedSemanticSourceUnit(fact, reviewedSourceUnit),
        fact.metadata.source_label ?? '',
        fact.metadata.source_wording ?? fact.metadata.source_label ?? '',
        descriptor.dimension,
      );
    }
  if (reviewedSourceUnit && !descriptor.allows_unit_conversion)
    throw new Error(`Canonical target '${target}' does not allow source-unit recovery.`);
  const targetUnit =
    descriptor.unit !== 'structured' && descriptor.unit !== 'string'
      ? resolveUnit(descriptor.unit)
      : undefined;
  const normalized = selectedFacts.map((fact, index) => {
    const sourceUnit = effectiveReviewedSemanticSourceUnit(fact, reviewedSourceUnit);
    const parsed = targetUnit
      ? parseExactUnitValue(fact.metadata.raw_value, sourceUnit)
      : undefined;
    if (targetUnit && parsed && parsed.unit.dimension !== targetUnit.dimension)
      throw new Error(
        `Source unit '${parsed.unit.symbol}' is incompatible with target '${target}'.`,
      );
    const mapped = normalizeProductionSemanticTarget(
      target,
      fact.metadata.raw_value,
      sourceUnit,
      contexts[index],
      fact.metadata.source_label ?? fact.metadata.source_wording,
    );
    if (!mapped)
      throw new Error(
        `Retained source value for '${fact.id}' cannot be normalized to '${target}'.`,
      );
    if (mapped.qualifiers)
      throw new Error(
        `Retained source value for '${fact.id}' requires qualifiers not represented by the reviewed decision.`,
      );
    if (
      targetUnit &&
      mapped.sourceUnit &&
      resolveUnit(mapped.sourceUnit)?.dimension !== targetUnit.dimension
    )
      throw new Error(`Source unit '${mapped.sourceUnit}' is incompatible with '${target}'.`);
    return {
      fact,
      sourceUnit: mapped.sourceUnit ?? sourceUnit,
      value: canonicalizeConversionNoise(mapped.value),
    };
  });
  if (
    !productionSemanticValueMatchesTarget(
      target,
      normalized[0].value,
      contexts[0]?.role,
      contexts[0]?.region,
    )
  )
    throw new Error(`Value does not satisfy canonical target '${target}'.`);
  if (
    !normalized.every((item) => deterministicNormalizedValuesEqual(item.value, normalized[0].value))
  )
    throw new Error(
      `Selected source facts do not have one consistent normalized value for '${target}'.`,
    );
  return {
    target,
    selected_fact_ids: selectedFacts.map((fact) => fact.id),
    source_assertions: normalized.map(({ fact, sourceUnit }) => ({
      fact_id: fact.id,
      ...(fact.metadata.source_label ? { source_label: fact.metadata.source_label } : {}),
      raw_value: fact.metadata.raw_value,
      ...(fact.metadata.source_unit ? { source_unit: fact.metadata.source_unit } : {}),
      ...(sourceUnit ? { effective_source_unit: sourceUnit } : {}),
    })),
    normalized_value: normalized[0].value,
    normalized_unit: descriptor.unit,
    ...(reviewedSourceUnit ? { source_unit: resolveUnit(reviewedSourceUnit)?.symbol } : {}),
  };
};

const validateMappedDecision = (
  decision: ReviewedSemanticDecision,
  selectedFacts: readonly QualifiedFactArtifact[],
  allFacts: readonly QualifiedFactArtifact[],
  acquisitions: readonly SourceAcquisitionArtifact[],
): void => {
  if (decision.human_mapping) {
    const previews = selectedFacts.map((f) => previewHumanMapping(f, decision.human_mapping!));
    if (
      !previews.length ||
      previews.some(
        (p) =>
          p.target !== decision.target ||
          !same(p.normalized_value, decision.normalized_value) ||
          p.normalized_unit !== decision.normalized_unit ||
          !same(p.qualified_value, decision.qualified_value),
      )
    )
      throw new Error('Human mapping does not replay from retained source proof.');
    return;
  }
  const contexts = selectedFacts.map((fact) =>
    reviewedSemanticContext(fact, allFacts, acquisitions),
  );
  const descriptor = productionSemanticFieldDescriptor(
    decision.target!,
    contexts[0]?.role,
    contexts[0]?.region,
  );
  if (!descriptor) throw new Error(`Canonical target '${decision.target}' is not supported.`);
  if (
    !productionSemanticValueMatchesTarget(
      decision.target!,
      decision.normalized_value!,
      contexts[0]?.role,
      contexts[0]?.region,
    )
  )
    throw new Error(`Value does not satisfy canonical target '${decision.target}'.`);
  const targetUnit =
    descriptor.unit !== 'structured' && descriptor.unit !== 'string'
      ? resolveUnit(descriptor.unit)
      : undefined;
  if (
    targetUnit &&
    (!decision.normalized_unit || resolveUnit(decision.normalized_unit)?.id !== targetUnit.id)
  )
    throw new Error(`Canonical target '${decision.target}' requires unit '${descriptor.unit}'.`);
  if (
    !targetUnit &&
    decision.normalized_unit !== undefined &&
    decision.normalized_unit !== descriptor.unit
  )
    throw new Error(
      `Canonical target '${decision.target}' does not accept unit '${decision.normalized_unit}'.`,
    );
  if (decision.source_unit && !descriptor.allows_unit_conversion)
    throw new Error(`Canonical target '${decision.target}' does not allow unit conversion.`);

  const preview = previewReviewedSemanticMapping(
    decision.target!,
    selectedFacts,
    allFacts,
    acquisitions,
    decision.source_unit,
    decision.validation_policy_version,
  );
  if (!deterministicNormalizedValuesEqual(preview.normalized_value, decision.normalized_value))
    throw new Error(
      `Reviewed value for '${decision.target}' is not supported by retained source fact '${preview.selected_fact_ids[0]}'.`,
    );
};

const chainForProposal = (
  proposalId: string,
  decisions: readonly ReviewedSemanticDecision[],
): readonly ReviewedSemanticDecision[] => {
  const chain = decisions
    .filter((decision) => decision.proposal_ref.reference === proposalId)
    .sort((left, right) => left.revision - right.revision);
  if (!chain.length) return chain;
  for (let index = 0; index < chain.length; index++) {
    const decision = chain[index];
    if (decision.revision !== index + 1)
      throw new Error(`Decision history for '${proposalId}' has a revision gap or duplicate.`);
    if (
      index === 0
        ? decision.previous_decision !== undefined
        : !decision.previous_decision ||
          decision.previous_decision.digest !== artifactDigest(chain[index - 1]) ||
          decision.previous_decision.reference !== chain[index - 1].id
    )
      throw new Error(`Decision history for '${proposalId}' has an invalid predecessor link.`);
  }
  return chain;
};

/** Replays decisions against current immutable inputs; stale events remain visible but inert. */
export const buildReviewedSemanticInterpretation = (
  input: ReviewedSemanticInput,
): ReviewedSemanticInterpretation => {
  validateProductionSemanticTargetContracts();
  const expected = buildAutomatic(input);
  if (
    !same(
      expected,
      sorted(input.proposals, (proposal) => proposal.id),
    )
  )
    throw new Error(
      'Reviewed semantic interpretation received stale or foreign automatic proposals.',
    );
  const baseInput = {
    intake: input.intake,
    source_acquisitions: input.source_acquisitions,
    facts: input.facts,
    reconciliation: input.reconciliation,
    proposals: input.proposals,
  };
  const inputSnapshot = reviewedSemanticInputSnapshot(baseInput);
  const proposals = sorted(input.proposals, (proposal) => proposal.id);
  const decisions = input.decisions ?? [];
  if (new Set(decisions.map((decision) => decision.id)).size !== decisions.length)
    throw new Error('Reviewed semantic decision IDs must be unique.');
  for (const decision of decisions) {
    const issues = validateReviewedSemanticDecision(decision);
    if (issues.length) throw new Error(issues.join('; '));
  }
  const factByDigest = new Map(input.facts.map((fact) => [artifactDigest(fact), fact]));
  const entries: ReviewedSemanticInterpretationEntry[] = [];
  const staleReferences: ReviewedSemanticDecisionReference[] = [];
  for (const proposal of proposals) {
    const chain = chainForProposal(proposal.id, decisions);
    if (chain.length && proposal.derivation)
      throw new Error('Reviewed semantic decisions apply only to source semantic proposals.');
    if (!chain.length) {
      entries.push({
        proposal_id: proposal.id,
        automatic_target: proposal.target,
        automatic_disposition: proposal.disposition,
        ...(proposal.proposed_value !== undefined
          ? { automatic_value: proposal.proposed_value }
          : {}),
        state: 'automatic',
      });
      continue;
    }
    const active = chain[chain.length - 1];
    const reference = decisionReference(active);
    const currentFactRefs = proposal.fact_refs ?? [];
    const currentBinding =
      active.proposal_ref.reference === proposal.id &&
      active.proposal_ref.digest === artifactDigest(proposal) &&
      active.input_snapshot === inputSnapshot;
    if (!currentBinding) {
      const stale = chain.map(decisionReference);
      staleReferences.push(...stale);
      entries.push({
        proposal_id: proposal.id,
        automatic_target: proposal.target,
        automatic_disposition: proposal.disposition,
        ...(proposal.proposed_value !== undefined
          ? { automatic_value: proposal.proposed_value }
          : {}),
        state: 'stale',
        stale_decision_refs: stale,
      });
      continue;
    }
    if (!same(sorted(active.fact_refs, refKey), sorted(currentFactRefs, refKey)))
      throw new Error(
        `Decision '${active.id}' contains foreign or incomplete qualified-fact references.`,
      );
    const selectedRefs = active.selected_fact_refs ?? active.fact_refs;
    const selectedFacts = selectedRefs.map((ref) => factByDigest.get(ref.digest));
    if (
      !selectedFacts.length ||
      selectedFacts.some((fact, index) => !fact || fact.id !== selectedRefs[index].reference)
    )
      throw new Error(`Decision '${active.id}' selects missing or foreign qualified facts.`);
    const facts = selectedFacts as QualifiedFactArtifact[];
    if (active.outcome === 'map')
      validateMappedDecision(active, facts, input.facts, input.source_acquisitions);
    entries.push({
      proposal_id: proposal.id,
      automatic_target: proposal.target,
      automatic_disposition: proposal.disposition,
      ...(proposal.proposed_value !== undefined
        ? { automatic_value: proposal.proposed_value }
        : {}),
      state: active.outcome === 'map' ? 'human_mapped' : active.outcome,
      decision_ref: reference,
      ...(active.human_mapping ? { human_mapping: active.human_mapping } : {}),
      ...(active.qualified_value ? { qualified_value: active.qualified_value } : {}),
      ...(active.target ? { target: active.target } : {}),
      ...(active.normalized_value !== undefined ? { value: active.normalized_value } : {}),
      ...(active.normalized_unit ? { normalized_unit: active.normalized_unit } : {}),
      ...(active.source_unit ? { source_unit: active.source_unit } : {}),
      ...(selectedRefs.length ? { selected_fact_refs: selectedRefs } : {}),
    });
  }
  const unknownProposalIds = [
    ...new Set(
      decisions
        .map((decision) => decision.proposal_ref.reference)
        .filter((id): id is string => !!id)
        .filter((id) => !proposals.some((proposal) => proposal.id === id)),
    ),
  ];
  for (const id of unknownProposalIds) {
    const chain = chainForProposal(id, decisions);
    if (!/^semantic-proposal\.[a-f0-9]{24}$/.test(id))
      throw new Error('Reviewed semantic decision references a foreign proposal.');
    const refs = chain.map(decisionReference);
    staleReferences.push(...refs);
    entries.push({
      proposal_id: id,
      automatic_target: '',
      automatic_disposition: 'unresolved',
      state: 'stale',
      stale_decision_refs: refs,
    });
  }
  return {
    input_snapshot: inputSnapshot,
    entries,
    stale_decision_refs: sorted(staleReferences, refKey),
  };
};

const buildAutomatic = (input: ReviewedSemanticInput): readonly SemanticProposal[] =>
  buildAutomaticForSemanticRevision(
    input.preparation_revision === 'engineering-ingestion-contract.v14' ||
      input.preparation_revision === 'engineering-ingestion-contract.v15' ||
      input.preparation_revision === 'engineering-ingestion-contract.v16' ||
      input.preparation_revision === 'engineering-ingestion-contract.v17'
      ? { ...input, preparation_revision: 'engineering-ingestion-contract.v13' }
      : input,
    input.preparation_revision === 'engineering-ingestion-contract.v15' ||
      input.preparation_revision === 'engineering-ingestion-contract.v16' ||
      input.preparation_revision === 'engineering-ingestion-contract.v17',
    input.preparation_revision === 'engineering-ingestion-contract.v16' ||
      input.preparation_revision === 'engineering-ingestion-contract.v17',
  );

// V14 adds citation-bound publication metadata. The semantic interpretation
// uses the V13 vocabulary with an explicit additional interpreter in V15.
const buildAutomaticForSemanticRevision = (
  input: ReviewedSemanticInput,
  mapOperatingRows: boolean,
  mapEngineeringRatings: boolean,
): readonly SemanticProposal[] =>
  input.preparation_revision === 'engineering-ingestion-contract.v5' ||
  input.preparation_revision === 'engineering-ingestion-contract.v6' ||
  input.preparation_revision === 'engineering-ingestion-contract.v7' ||
  input.preparation_revision === 'engineering-ingestion-contract.v8' ||
  input.preparation_revision === 'engineering-ingestion-contract.v9' ||
  input.preparation_revision === 'engineering-ingestion-contract.v10' ||
  input.preparation_revision === 'engineering-ingestion-contract.v11' ||
  input.preparation_revision === 'engineering-ingestion-contract.v12' ||
  input.preparation_revision === 'engineering-ingestion-contract.v13'
    ? buildProductionSemanticProposals(
        input,
        undefined,
        true,
        true,
        true,
        true,
        true,
        input.preparation_revision === 'engineering-ingestion-contract.v7' ||
          input.preparation_revision === 'engineering-ingestion-contract.v8' ||
          input.preparation_revision === 'engineering-ingestion-contract.v9' ||
          input.preparation_revision === 'engineering-ingestion-contract.v10' ||
          input.preparation_revision === 'engineering-ingestion-contract.v11' ||
          input.preparation_revision === 'engineering-ingestion-contract.v12' ||
          input.preparation_revision === 'engineering-ingestion-contract.v13',
        input.preparation_revision === 'engineering-ingestion-contract.v8' ||
          input.preparation_revision === 'engineering-ingestion-contract.v9' ||
          input.preparation_revision === 'engineering-ingestion-contract.v10' ||
          input.preparation_revision === 'engineering-ingestion-contract.v11' ||
          input.preparation_revision === 'engineering-ingestion-contract.v12' ||
          input.preparation_revision === 'engineering-ingestion-contract.v13',
        input.preparation_revision === 'engineering-ingestion-contract.v9' ||
          input.preparation_revision === 'engineering-ingestion-contract.v10' ||
          input.preparation_revision === 'engineering-ingestion-contract.v11' ||
          input.preparation_revision === 'engineering-ingestion-contract.v12' ||
          input.preparation_revision === 'engineering-ingestion-contract.v13',
        input.preparation_revision === 'engineering-ingestion-contract.v10' ||
          input.preparation_revision === 'engineering-ingestion-contract.v11' ||
          input.preparation_revision === 'engineering-ingestion-contract.v12' ||
          input.preparation_revision === 'engineering-ingestion-contract.v13',
        input.preparation_revision === 'engineering-ingestion-contract.v11' ||
          input.preparation_revision === 'engineering-ingestion-contract.v12' ||
          input.preparation_revision === 'engineering-ingestion-contract.v13',
        input.preparation_revision === 'engineering-ingestion-contract.v12' ||
          input.preparation_revision === 'engineering-ingestion-contract.v13',
        input.preparation_revision === 'engineering-ingestion-contract.v13',
        mapOperatingRows,
        mapEngineeringRatings,
      )
    : hasProductionPresentationReconciliation(input.proposals)
      ? buildProductionSemanticProposals(
          input,
          undefined,
          true,
          true,
          hasProductionSourceBasis(input.proposals),
          hasSourceContractV4(input.proposals),
        )
      : hasProductionEngineeringComposition(input.proposals)
        ? buildProductionSemanticProposals(input, undefined, true)
        : input.proposals.some(
              (p) => p.provenance.rule_version === 'production-semantic-bridge.v13',
            )
          ? buildProductionSemanticProposals(input)
          : input.proposals.some(
                (p) => p.provenance.rule_version === 'production-semantic-bridge.v12',
              )
            ? buildProductionSemanticProposals(input, 'semantic-assertions.v7')
            : input.proposals.some(
                  (p) => p.provenance.rule_version === 'production-semantic-bridge.v11',
                )
              ? buildProductionSemanticProposals(input, 'semantic-assertions.v6')
              : input.proposals.some(
                    (p) => p.provenance.rule_version === 'production-semantic-bridge.v10',
                  )
                ? buildProductionSemanticProposals(input, 'semantic-assertions.v5')
                : input.proposals.some(
                      (p) => p.provenance.rule_version === 'production-semantic-bridge.v9',
                    )
                  ? buildProductionSemanticProposals(input, 'semantic-assertions.v4')
                  : input.proposals.some(
                        (p) => p.provenance.rule_version === 'production-semantic-bridge.v8',
                      )
                    ? buildProductionSemanticProposals(input, 'semantic-assertions.v3')
                    : input.proposals.some(
                          (p) => p.provenance.rule_version === 'production-semantic-bridge.v7',
                        )
                      ? buildProductionSemanticProposals(input, 'semantic-assertions.v2')
                      : buildLegacyProductionSemanticProposals(input);
