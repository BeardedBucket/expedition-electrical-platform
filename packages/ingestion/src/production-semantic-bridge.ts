import {
  resolveProductionCanonicalField,
  isSupportedCanonicalField,
  normalizeProductionSemanticTarget,
  validateProductionSemanticTargetContracts,
} from './field-mapping.js';
import {
  artifactDigest,
  artifactReference,
  deterministicSerialize,
  PRODUCTION_SCHEMA_VERSION,
  type QualifiedFactArtifact,
  type SemanticProposal,
  type SourceAcquisitionArtifact,
} from './production-contracts.js';
import {
  reconcileQualifiedFactsForWholeIntake,
  type QualifiedFactGroupReconciliationOutcome,
  type QualifiedFactWholeIntakeReconciliationResult,
} from './reconciliation.js';
import { reviewedSemanticContext } from './semantic-context.js';
import { deriveProductSemanticProposals } from './product-derivations.js';
import {
  buildSemanticAssertionProposals,
  PRESENTATION_BRIDGE_REVISION,
  PUBLICATION_RATING_BRIDGE_REVISION,
} from './semantic-assertion-bridge.js';
import { classifyRetainedEvidenceProposal } from './retained-evidence-rules.js';
import { SEMANTIC_RULE_INTERPRETER, type SemanticInterpreter } from './semantic-rules.js';
import { isQualificationProvenance } from './qualified-context.js';
import {
  productionPvProposals,
  isProductionPvComposition,
  PV_BASIS_COMPOSITION_REVISION,
  PV_CONTROLLER_COMPOSITION_REVISION,
} from './production-pv-composition.js';
import {
  PV_COEFFICIENT_OBSERVATION_REVISION,
  PV_POWER_COEFFICIENT_OBSERVATION_REVISION,
  PV_LIMITS_COMPOSITION_REVISION,
  PV_MEASUREMENT_CONTEXT_REVISION,
  PV_PHYSICAL_COMPOSITION_REVISION,
} from './production-pv-member-meaning.js';
import {
  productionComponentProposals,
  AC_RATING_ENVIRONMENT_REVISION,
  TERMINAL_ATTRIBUTE_SCOPE_REVISION,
  isProductionComponentStructure,
  COMPONENT_CONSTRAINTS_REVISION,
  BATTERY_BANK_COMPOSITION_REVISION,
  INDEPENDENT_CONDITIONAL_REVISION,
  DC_OPERATING_COMPOSITION_REVISION,
  INSTALLATION_PART_IDENTITY_REVISION,
  PHYSICAL_TERMINAL_COMPOSITION_REVISION,
  GENERATION_COMPOSITION_REVISION,
  STORAGE_COMPOSITION_REVISION,
  CONNECTOR_COMPOSITION_REVISION,
} from './production-component-structure.js';
import { INSTALLATION_LAYOUT_REVISION } from './production-installation-layout.js';
import { AC_OPERATION_COMPOSITION_REVISION } from './production-ac-service.js';
import { REVIEWED_STRUCTURE_COMPOSITION_REVISION } from './reviewed-structure-source.js';
import { TESTED_PROTECTION_COMPOSITION_REVISION } from './production-tested-protection.js';
import { AC_CONNECTION_COMPOSITION_REVISION } from './production-ac-connection.js';
import { BREAKER_COMPOSITION_REVISION } from './production-breaker-application.js';
import { FUSE_HOLDER_COMPOSITION_REVISION } from './production-fuse-holder.js';
import { EXCLUSION_CONTROL_COMPOSITION_REVISION } from './production-exclusion-control.js';
import {
  isNativeProfileComposition,
  PAIRED_BATTERY_OPERATING_COMPOSITION_REVISION,
  productionNativeProfileProposals,
} from './production-native-profile.js';
import type { CanonicalQualifiedValue, JsonValue } from './contracts.js';
import {
  parseContextualMeasurement,
  parseSourceObservations,
  type SourceObservation,
} from './qualified-values.js';

const METHOD_VERSION = 'production-semantic-bridge.v6';

export const hasSourceContractV4 = (proposals: readonly SemanticProposal[]) =>
  proposals.some(
    (proposal) =>
      proposal.provenance.rule_version === PUBLICATION_RATING_BRIDGE_REVISION ||
      proposal.provenance.rule_version === INSTALLATION_PART_IDENTITY_REVISION ||
      proposal.provenance.rule_version === PHYSICAL_TERMINAL_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === REVIEWED_STRUCTURE_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === TESTED_PROTECTION_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === AC_CONNECTION_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === BREAKER_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === FUSE_HOLDER_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === GENERATION_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === STORAGE_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === CONNECTOR_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === EXCLUSION_CONTROL_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === PV_CONTROLLER_COMPOSITION_REVISION ||
      proposal.provenance.rule_version === PAIRED_BATTERY_OPERATING_COMPOSITION_REVISION,
  );

export function hasProductionEngineeringComposition(
  proposals: readonly SemanticProposal[],
): boolean {
  return proposals.some(
    (proposal) =>
      isProductionPvComposition(proposal.provenance.rule_version) ||
      isProductionComponentStructure(proposal.provenance.rule_version),
  );
}

export const hasProductionPresentationReconciliation = (proposals: readonly SemanticProposal[]) =>
  proposals.some(
    (proposal) =>
      isNativeProfileComposition(proposal.provenance.rule_version) ||
      [
        PRESENTATION_BRIDGE_REVISION,
        PUBLICATION_RATING_BRIDGE_REVISION,
        INSTALLATION_PART_IDENTITY_REVISION,
        PHYSICAL_TERMINAL_COMPOSITION_REVISION,
        REVIEWED_STRUCTURE_COMPOSITION_REVISION,
        TESTED_PROTECTION_COMPOSITION_REVISION,
        AC_CONNECTION_COMPOSITION_REVISION,
        BREAKER_COMPOSITION_REVISION,
        FUSE_HOLDER_COMPOSITION_REVISION,
        GENERATION_COMPOSITION_REVISION,
        STORAGE_COMPOSITION_REVISION,
        CONNECTOR_COMPOSITION_REVISION,
        EXCLUSION_CONTROL_COMPOSITION_REVISION,
        PV_CONTROLLER_COMPOSITION_REVISION,
        PV_LIMITS_COMPOSITION_REVISION,
        PV_BASIS_COMPOSITION_REVISION,
        PV_MEASUREMENT_CONTEXT_REVISION,
        PV_COEFFICIENT_OBSERVATION_REVISION,
        PV_POWER_COEFFICIENT_OBSERVATION_REVISION,
        PV_PHYSICAL_COMPOSITION_REVISION,
        COMPONENT_CONSTRAINTS_REVISION,
        BATTERY_BANK_COMPOSITION_REVISION,
        INDEPENDENT_CONDITIONAL_REVISION,
        INSTALLATION_LAYOUT_REVISION,
        AC_OPERATION_COMPOSITION_REVISION,
        AC_RATING_ENVIRONMENT_REVISION,
        TERMINAL_ATTRIBUTE_SCOPE_REVISION,
        DC_OPERATING_COMPOSITION_REVISION,
      ].includes(proposal.provenance.rule_version ?? ''),
  );

export const hasProductionSourceBasis = (proposals: readonly SemanticProposal[]) =>
  proposals.some(
    (proposal) =>
      isNativeProfileComposition(proposal.provenance.rule_version) ||
      [
        PUBLICATION_RATING_BRIDGE_REVISION,
        INSTALLATION_PART_IDENTITY_REVISION,
        PHYSICAL_TERMINAL_COMPOSITION_REVISION,
        REVIEWED_STRUCTURE_COMPOSITION_REVISION,
        TESTED_PROTECTION_COMPOSITION_REVISION,
        AC_CONNECTION_COMPOSITION_REVISION,
        BREAKER_COMPOSITION_REVISION,
        FUSE_HOLDER_COMPOSITION_REVISION,
        GENERATION_COMPOSITION_REVISION,
        STORAGE_COMPOSITION_REVISION,
        CONNECTOR_COMPOSITION_REVISION,
        EXCLUSION_CONTROL_COMPOSITION_REVISION,
        PV_CONTROLLER_COMPOSITION_REVISION,
        PV_BASIS_COMPOSITION_REVISION,
        PV_MEASUREMENT_CONTEXT_REVISION,
        PV_COEFFICIENT_OBSERVATION_REVISION,
        PV_POWER_COEFFICIENT_OBSERVATION_REVISION,
        PV_PHYSICAL_COMPOSITION_REVISION,
        BATTERY_BANK_COMPOSITION_REVISION,
        INDEPENDENT_CONDITIONAL_REVISION,
        INSTALLATION_LAYOUT_REVISION,
        AC_OPERATION_COMPOSITION_REVISION,
        AC_RATING_ENVIRONMENT_REVISION,
        TERMINAL_ATTRIBUTE_SCOPE_REVISION,
        DC_OPERATING_COMPOSITION_REVISION,
      ].includes(proposal.provenance.rule_version ?? ''),
  );

export const buildProductionSemanticProposals = (
  input: ProductionSemanticBridgeInput,
  interpreter: SemanticInterpreter = SEMANTIC_RULE_INTERPRETER,
  composeEngineering = false,
  reconcilePresentation = false,
  sourceBasis = false,
  sourceContractV4 = false,
  sourceContractV5 = false,
  sourceContractV7 = false,
  sourceContractV8 = false,
  retainCoefficientObservations = false,
  sourceContractV10 = false,
  sourceContractV11 = false,
  sourceContractV12 = false,
  sourceContractV13 = false,
  sourceContractV15 = false,
  sourceContractV16 = false,
  independentConditions = false,
): readonly SemanticProposal[] => {
  const reviewedStructureIds = new Set(
    input.facts
      .filter((fact) => fact.human_source?.statement.mapping?.kind === 'component_structure')
      .map((fact) => fact.id),
  );
  const proposals = buildSemanticAssertionProposals(
    input,
    buildLegacyProductionSemanticProposals(input).filter(
      (proposal) =>
        proposal.disposition !== 'mapped' ||
        !proposal.fact_refs?.some(
          (ref) => ref.reference && reviewedStructureIds.has(ref.reference),
        ),
    ),
    interpreter,
    reconcilePresentation,
    sourceContractV4,
    sourceContractV5,
    sourceContractV7,
    sourceContractV13,
    sourceContractV15,
    sourceContractV16,
  );
  const interpreted =
    interpreter === 'semantic-assertions.v2'
      ? [...proposals]
      : proposals.map((p) => {
          // Generic assertions preserve their full context. A legacy scalar
          // mapping has no such representation: new snapshots must expose any
          // remaining source/unknown context as human work, including labels
          // outside the numeric assertion catalog. Archived v6/v7 stay unchanged.
          let current = p;
          if (
            !p.derivation &&
            !p.semantic_assertions &&
            p.disposition === 'mapped' &&
            p.fact_refs?.some((ref) => {
              const fact = input.facts.find(
                (f) => f.id === ref.reference && artifactDigest(f) === ref.digest,
              );
              return fact?.evidence?.some(
                (e) =>
                  (e.role === 'context' || e.role === 'qualifier') &&
                  !isQualificationProvenance(e, fact),
              );
            })
          ) {
            const { id: ignored, ...base } = p;
            void ignored;
            const content = {
              ...base,
              disposition: 'unresolved' as const,
              provenance: {
                method: 'rule' as const,
                rule_version:
                  interpreter === 'semantic-assertions.v3'
                    ? 'production-semantic-bridge.v8'
                    : interpreter === 'semantic-assertions.v4'
                      ? 'production-semantic-bridge.v9'
                      : 'production-semantic-bridge.v10',
                rationale:
                  'Legacy interpretation lacks a complete source/unknown context representation; explicit qualifier-preserving interpretation required.',
              },
            };
            current = {
              ...content,
              id: `semantic-proposal.${artifactDigest(content).slice(7, 31)}`,
            };
          }
          return classifyRetainedEvidenceProposal(current, input.facts);
        });
  const structured = composeEngineering
    ? [
        ...productionPvProposals(
          input,
          reconcilePresentation,
          sourceBasis,
          sourceContractV4,
          retainCoefficientObservations,
          sourceContractV13,
        ),
        ...productionComponentProposals(
          input,
          reconcilePresentation,
          sourceBasis,
          sourceContractV4,
          sourceContractV5,
          sourceContractV7,
          sourceContractV8,
          sourceContractV10,
          sourceContractV11,
          sourceContractV12,
          sourceContractV13,
          independentConditions,
        ),
        ...(sourceBasis ? productionNativeProfileProposals(input, sourceContractV4) : []),
      ]
    : [];
  const interpretedFacts = new Set(
    structured.flatMap((item) => item.fact_refs?.map((fact) => fact.digest) ?? []),
  );
  return [
    ...interpreted.filter(
      (item) =>
        !(
          item.target.startsWith('source_label:') &&
          ['unsupported', 'unresolved'].includes(item.disposition) &&
          item.fact_refs?.length &&
          item.fact_refs.every((fact) => interpretedFacts.has(fact.digest))
        ),
    ),
    ...structured,
  ].sort((a, b) => a.id.localeCompare(b.id));
};

export interface ProductionSemanticBridgeInput {
  readonly facts: readonly QualifiedFactArtifact[];
  readonly source_acquisitions: readonly SourceAcquisitionArtifact[];
  readonly reconciliation: QualifiedFactWholeIntakeReconciliationResult;
}

/** F outcomes are evidence comparisons, never approval or canonical truth. */
export const buildLegacyProductionSemanticProposals = (
  input: ProductionSemanticBridgeInput,
): readonly SemanticProposal[] => {
  validateProductionSemanticTargetContracts();
  const expected = reconcileQualifiedFactsForWholeIntake({
    facts: input.facts,
    source_acquisitions: input.source_acquisitions,
  });
  if (deterministicSerialize(expected) !== deterministicSerialize(input.reconciliation)) {
    throw new Error('Semantic bridge received an F result inconsistent with its supplied inputs.');
  }

  const factsById = new Map(input.facts.map((fact) => [fact.id, fact]));
  const acquisitionDigests = input.source_acquisitions.map(artifactDigest);
  const reconciliationDigest = artifactDigest(input.reconciliation);

  const propose = (
    ids: readonly string[],
    outcome: QualifiedFactGroupReconciliationOutcome,
    reason: string,
    selectedObservation?: SourceObservation,
  ): readonly SemanticProposal[] => {
    const facts = [...ids].sort().map((id) => {
      const fact = factsById.get(id);
      if (!fact) throw new Error(`Semantic bridge cannot resolve qualified fact '${id}'.`);
      return fact;
    });
    const label = facts[0]?.metadata.source_label;
    const contexts = facts.map((fact) =>
      reviewedSemanticContext(fact, input.facts, input.source_acquisitions),
    );
    const context =
      contexts[0] &&
      contexts.every((item) => deterministicSerialize(item) === deterministicSerialize(contexts[0]))
        ? contexts[0]
        : undefined;
    // Legacy direct normalization retains body-axis aliases for historical
    // pilots. Production proposals require an attested body region, since the
    // same words can describe a cable, package, or installation clearance.
    const bodyAxis = label && /^(?:width|length|depth|height)$/i.test(label.trim());
    const mapping =
      label && (!bodyAxis || context?.region === 'body_dimensions')
        ? resolveProductionCanonicalField(label, context)
        : undefined;
    const target =
      mapping?.canonical_field ??
      (label
        ? `source_label:${label.trim().replace(/\s+/g, ' ').toLowerCase()}`
        : 'source_label:unavailable');
    const supportingFactIds = [...new Set(facts.map((fact) => fact.id))].sort();
    const unsafe = facts.some(
      (fact) =>
        (fact.qualification_state !== 'exact' &&
          fact.qualification_state !== 'structurally_supported') ||
        fact.metadata.conditions !== undefined ||
        fact.metadata.duration !== undefined ||
        fact.metadata.temperature_context !== undefined ||
        fact.metadata.revision_context !== undefined ||
        fact.metadata.derived_value !== undefined ||
        fact.metadata.derivation !== undefined ||
        fact.metadata.alternative_interpretations !== undefined ||
        fact.evidence?.some((evidence) => evidence.role === 'qualifier') ||
        ((/\b(?:vac|vdc)\b/i.test(fact.metadata.source_unit ?? '') ||
          /\b(?:vac|vdc)\b/i.test(String(fact.metadata.raw_value))) &&
          !parseSourceObservations(
            target,
            fact.metadata.source_label ?? '',
            String(fact.metadata.raw_value),
            fact.metadata.source_unit,
          )?.every((observation) => observation.qualifiers)),
    );

    let disposition: SemanticProposal['disposition'] = 'unresolved';
    let proposedValue: JsonValue | undefined;
    let qualifiedValue: CanonicalQualifiedValue | undefined;
    let rationale = reason;
    if (outcome === 'conflict') {
      disposition = 'conflicting';
    } else if (outcome === 'agreement' || outcome === 'single_observation') {
      if (unsafe) {
        rationale = `${reason}; contextual or qualification information requires review`;
      } else if (!mapping) {
        disposition = 'unsupported';
        rationale = `${reason}; no explicit canonical field mapping`;
      } else if (mapping.target_kind === 'evidence') {
        disposition = 'evidence_only';
        rationale = `${reason}; mapping explicitly targets evidence`;
      } else if (!isSupportedCanonicalField(mapping.canonical_field)) {
        disposition = 'unsupported';
        rationale = `${reason}; canonical target is not supported`;
      } else {
        if (mapping.normalize_observations && !selectedObservation) {
          const observations = facts.map((fact) =>
            mapping.normalize_observations!(
              fact.metadata.source_label!,
              String(fact.metadata.raw_value),
              fact.metadata.source_unit,
            ),
          );
          if (
            observations[0]?.length &&
            observations.every(
              (items) => deterministicSerialize(items) === deterministicSerialize(observations[0]),
            )
          )
            return observations[0].flatMap((observation) =>
              propose(ids, outcome, reason, observation),
            );
          rationale = `${reason}; complete source observations cannot be safely normalized`;
        } else {
          const values = facts.map((fact) => {
            if (selectedObservation) return selectedObservation.value;
            return normalizeProductionSemanticTarget(
              mapping.canonical_field,
              fact.metadata.raw_value,
              fact.metadata.source_unit,
              reviewedSemanticContext(fact, input.facts, input.source_acquisitions),
              fact.metadata.source_label ?? fact.metadata.source_wording,
            )?.value;
          });
          if (
            values.every((value) => value !== undefined) &&
            (mapping.value_kind !== 'structured' ||
              values.every(
                (value) => deterministicSerialize(value) === deterministicSerialize(values[0]),
              ))
          ) {
            disposition = 'mapped';
            proposedValue = values[0];
            const contexts = facts.map(
              (fact) =>
                selectedObservation ??
                parseContextualMeasurement(
                  target,
                  String(fact.metadata.raw_value),
                  fact.metadata.source_unit,
                ),
            );
            if (contexts[0]?.qualifiers) {
              if (
                !contexts.every(
                  (context) =>
                    deterministicSerialize(context?.qualifiers) ===
                    deterministicSerialize(contexts[0]?.qualifiers),
                )
              ) {
                disposition = 'unresolved';
                proposedValue = undefined;
              } else {
                qualifiedValue = {
                  id: `qualified-value.${artifactDigest({ target, value: proposedValue, qualifiers: contexts[0].qualifiers, fact_ids: supportingFactIds }).slice(7, 31)}`,
                  target,
                  value: proposedValue,
                  qualifiers: contexts[0].qualifiers,
                } as CanonicalQualifiedValue;
              }
            }
            rationale = `${reason}; explicit source-label mapping and safely qualified values`;
          } else {
            rationale = `${reason}; mapped values cannot be safely normalized to one value`;
          }
        }
      }
    }

    const factRefs = facts.map((fact) =>
      artifactReference('qualified_fact', fact, fact.id, fact.schema_version),
    );
    const evidenceRefs = facts.flatMap((fact) => [
      fact.source_capture,
      ...(fact.source_acquisition ? [fact.source_acquisition] : []),
      ...(fact.document_extraction ? [fact.document_extraction] : []),
      ...(fact.evidence?.flatMap((evidence) =>
        evidence.source_reference ? [evidence.source_reference] : [],
      ) ?? []),
    ]);
    const stableRefs = [
      ...new Map(evidenceRefs.map((ref) => [`${ref.kind}:${ref.digest}`, ref] as const)).values(),
    ].sort((left, right) =>
      `${left.kind}:${left.digest}`.localeCompare(`${right.kind}:${right.digest}`),
    );
    const inputDigests = [
      ...new Set([
        ...factRefs.map((ref) => ref.digest),
        ...acquisitionDigests,
        reconciliationDigest,
        ...(context ? [context.vocabulary_digest] : []),
      ]),
    ].sort();
    const alternatives =
      disposition === 'conflicting' || disposition === 'unresolved'
        ? facts.map((fact) => ({
            value: fact.metadata.raw_value,
            rationale:
              `Qualified fact ${fact.id}; state=${fact.qualification_state ?? 'unknown'}; ` +
              `source wording=${fact.metadata.source_wording}; ` +
              `context=${deterministicSerialize({
                source_unit: fact.metadata.source_unit,
                conditions: fact.metadata.conditions,
                duration: fact.metadata.duration,
                temperature_context: fact.metadata.temperature_context,
                revision_context: fact.metadata.revision_context,
                derived_value: fact.metadata.derived_value,
                derivation: fact.metadata.derivation,
                alternative_interpretations: fact.metadata.alternative_interpretations,
              })}`,
          }))
        : undefined;
    const content = {
      target,
      disposition,
      ...(proposedValue !== undefined ? { proposed_value: proposedValue } : {}),
      ...(qualifiedValue ? { qualified_value: qualifiedValue } : {}),
      ...(alternatives ? { alternatives } : {}),
      fact_refs: factRefs,
      evidence_refs: stableRefs,
      provenance: {
        method: 'rule' as const,
        rule_version: METHOD_VERSION,
        rationale: context
          ? `${rationale}; reviewed ${context.role}/${context.region} vocabulary ${context.vocabulary_version}`
          : rationale,
      },
      input_artifact_digests: inputDigests,
    };
    return [
      {
        schema_version: PRODUCTION_SCHEMA_VERSION,
        artifact_kind: 'semantic_proposal',
        id: `semantic-proposal.${artifactDigest(content).slice('sha256:'.length, 'sha256:'.length + 24)}`,
        ...content,
      },
    ];
  };

  const proposals = input.reconciliation.group_reconciliations.flatMap((result) =>
    propose(result.qualified_fact_ids, result.outcome, `F group ${result.outcome}`),
  );
  for (const [reason, ids] of [
    ['unscoped', input.reconciliation.unscoped_qualified_fact_ids],
    ['scope-inconsistent', input.reconciliation.scope_inconsistent_qualified_fact_ids],
    ['label-unavailable', input.reconciliation.label_unavailable_qualified_fact_ids],
  ] as const) {
    proposals.push(...ids.flatMap((id) => propose([id], 'unresolved', `F ${reason} fact`)));
  }
  proposals.push(
    ...deriveProductSemanticProposals(proposals, input.facts, input.source_acquisitions),
  );
  return proposals.sort((left, right) => left.id.localeCompare(right.id));
};
