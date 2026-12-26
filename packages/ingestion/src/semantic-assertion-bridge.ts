import {
  artifactDigest,
  artifactReference,
  deterministicSerialize,
  PRODUCTION_SCHEMA_VERSION,
  type SemanticProposal,
} from './production-contracts.js';
import {
  semanticRulesFor,
  SEMANTIC_RULE_INTERPRETER,
  PRESENTATION_SEMANTIC_INTERPRETER,
  BATTERY_NAMEPLATE_INTERPRETER,
  type SemanticInterpreter,
  reconcilesSourcePresentation,
  recognizeSemanticAssertion,
  recognizeBatteryNameplate,
  semanticAssertionComparisonKey,
  assertionQualifiedValue,
} from './semantic-rules.js';
import {
  BATTERY_SYSTEM_NOMINAL_INTERPRETER,
  OPERATING_ROW_INTERPRETER,
  ENGINEERING_RATING_INTERPRETER,
  DETAILED_RATING_INTERPRETER,
  isPublicationRatingInterpreter,
  publicationRatingContext,
  recognizeBatteryProtectionRating,
  recognizeBatterySystemNominal,
  recognizePublicationRating,
  recognizeOperatingRow,
  recognizeEngineeringRating,
} from './publication-ratings.js';
import type { ProductionSemanticBridgeInput } from './production-semantic-bridge.js';

export const SEMANTIC_BRIDGE_REVISION = 'production-semantic-bridge.v13';
export const PRESENTATION_BRIDGE_REVISION = 'production-semantic-bridge.v14';
export const PUBLICATION_RATING_BRIDGE_REVISION = 'production-semantic-bridge.v15';
export const BATTERY_NAMEPLATE_BRIDGE_REVISION = 'production-semantic-bridge.v16';
export const BATTERY_SYSTEM_NOMINAL_BRIDGE_REVISION = 'production-semantic-bridge.v17';
export const OPERATING_ROW_BRIDGE_REVISION = 'production-semantic-bridge.v18';
export const ENGINEERING_RATING_BRIDGE_REVISION = 'production-semantic-bridge.v19';

/** Source-native F remains immutable diagnostic evidence. This comparison is a
 * separately versioned semantic comparison: it knows the concept, applicability
 * and full conditions before comparing values. Neither comparison approves truth. */
export const buildSemanticAssertionProposals = (
  input: ProductionSemanticBridgeInput,
  legacy: readonly SemanticProposal[],
  interpreter: SemanticInterpreter = SEMANTIC_RULE_INTERPRETER,
  normalizePresentation = false,
  preserveLocalRatings = false,
  admitBatteryProtection = false,
  admitBatteryNameplate = false,
  admitBatterySystemNominal = false,
  mapOperatingRows = false,
  mapEngineeringRatings = false,
): readonly SemanticProposal[] => {
  const rules = semanticRulesFor(interpreter);
  const scoped = new Map(
    input.reconciliation.groups.flatMap((g) =>
      g.qualified_fact_ids.map((id) => [id, g.key.reconciliation_scope] as const),
    ),
  );
  const groups = new Map<
    string,
    {
      fact: (typeof input.facts)[number];
      assertion: NonNullable<ReturnType<typeof recognizeSemanticAssertion>>;
    }[]
  >();
  const covered = new Set<string>();
  const rangeProposals = new Set<string>();
  for (const fact of input.facts) {
    if (fact.human_source?.statement.mapping?.kind === 'component_structure') continue;
    const recognized = recognizeSemanticAssertion(fact, input.facts, rules, interpreter);
    const assertion =
      (mapEngineeringRatings ? recognizeEngineeringRating(fact) : undefined) ??
      (mapOperatingRows ? recognizeOperatingRow(fact) : undefined) ??
      (admitBatterySystemNominal ? recognizeBatterySystemNominal(fact, input.facts) : undefined) ??
      (admitBatteryNameplate ? recognizeBatteryNameplate(fact, input.facts) : undefined) ??
      (admitBatteryProtection ? recognizeBatteryProtectionRating(fact, input.facts) : undefined) ??
      (preserveLocalRatings ? recognizePublicationRating(fact, input.facts) : undefined) ??
      (normalizePresentation && recognized && reconcilesSourcePresentation(recognized.target)
        ? recognizeSemanticAssertion(fact, input.facts, rules, PRESENTATION_SEMANTIC_INTERPRETER)
        : recognized);
    if (!assertion || !scoped.has(fact.id)) continue;
    // Retain existing reviewed battery vocabulary and already-safe direct scalar
    // mappings. New rules handle otherwise unsupported/contextual observations.
    const prior = legacy.find(
      (p) => !p.derivation && p.fact_refs?.some((r) => r.reference === fact.id),
    );
    const qualifiers = prior?.qualified_value?.qualifiers;
    // The existing structured target preserves both endpoints and explicit
    // electrical domain. The generic input-voltage assertion uses a different
    // target. Prefer the exact DC range only after ordinary qualification and
    // reconciliation have already produced its context-preserving proposal.
    if (
      interpreter === SEMANTIC_RULE_INTERPRETER &&
      prior?.disposition === 'mapped' &&
      assertion.rule.interpreter !== PRESENTATION_SEMANTIC_INTERPRETER &&
      prior.target === 'electrical.input_voltage_range_v' &&
      qualifiers &&
      'electrical_domain' in qualifiers &&
      qualifiers.electrical_domain === 'dc' &&
      /^supply voltage$/i.test(fact.metadata.source_label ?? '') &&
      assertion.review_required_reasons.every((reason) => reason === 'value_or_unit_unresolved')
    ) {
      rangeProposals.add(prior.id);
      continue;
    }
    const legacyEquivalent =
      prior?.target === assertion.target &&
      (assertion.projection === 'scalar' ||
        assertion.concept === 'nominal_voltage' ||
        rules.find((r) => r.id === assertion.rule.id)?.required_role === 'battery');
    // Only an equivalent legacy quantity may retain its reviewed representation.
    // In particular, legacy aliases for MAXIMUM charge current must not silently
    // turn a maximum basis into a continuous rating. Unrepresentable context
    // always blocks retention. Other generic role reasons do not invalidate an
    // independently reviewed legacy battery interpretation in this branch.
    if (
      prior?.disposition === 'mapped' &&
      assertion.rule.interpreter !== BATTERY_NAMEPLATE_INTERPRETER &&
      assertion.rule.interpreter !== BATTERY_SYSTEM_NOMINAL_INTERPRETER &&
      assertion.rule.interpreter !== OPERATING_ROW_INTERPRETER &&
      assertion.rule.interpreter !== ENGINEERING_RATING_INTERPRETER &&
      assertion.rule.interpreter !== DETAILED_RATING_INTERPRETER &&
      !assertion.review_required_reasons.includes('qualifier_context_unresolved') &&
      !assertion.review_required_reasons.includes('battery_property_owner_required') &&
      !assertion.review_required_reasons.includes('competing_source_units') &&
      !assertion.review_required_reasons.includes('secondary_quantity_requires_comparison') &&
      legacyEquivalent &&
      !assertion.qualifiers.source_conditions &&
      !assertion.qualifiers.duration &&
      !assertion.qualifiers.temperature_context &&
      !assertion.qualifiers.revision_context &&
      !assertion.qualifiers.comparison &&
      !assertion.qualifiers.electrical_domain
    )
      continue;
    const scope = scoped.get(fact.id)!;
    const intake = scope.kind === 'product_intake' ? scope.digest : scope.intake_digest;
    const key = semanticAssertionComparisonKey(assertion, fact, intake);
    const entries = groups.get(key) ?? [];
    entries.push({ fact, assertion });
    groups.set(key, entries);
    covered.add(fact.id);
  }
  const proposals: SemanticProposal[] = [];
  for (const entries of groups.values()) {
    entries.sort((a, b) => a.fact.id.localeCompare(b.fact.id));
    const assertions = entries.map((e) => e.assertion),
      a = assertions[0];
    const localRating = isPublicationRatingInterpreter(a.rule.interpreter);
    const reasons = [...new Set(assertions.flatMap((a) => a.review_required_reasons))];
    const same = assertions.every(
      (b) =>
        deterministicSerialize(b.normalized_value) === deterministicSerialize(a.normalized_value),
    );
    const comparison = reasons.length
      ? 'unresolved'
      : same
        ? entries.length === 1
          ? 'single_observation'
          : 'agreement'
        : a.qualifiers.comparison
          ? 'unresolved'
          : 'conflict';
    const disposition =
      comparison === 'conflict'
        ? 'conflicting'
        : comparison === 'unresolved'
          ? 'unresolved'
          : 'mapped';
    const ids = entries.map((e) => e.fact.id);
    const factRefs = entries.map(({ fact }) =>
      artifactReference('qualified_fact', fact, fact.id, fact.schema_version),
    );
    const evidenceRefs = entries.flatMap(({ fact }) => [
      fact.source_capture,
      ...(fact.source_acquisition ? [fact.source_acquisition] : []),
      ...(fact.document_extraction ? [fact.document_extraction] : []),
    ]);
    const content = {
      target: a.target,
      disposition,
      semantic_assertions: assertions,
      ...(disposition === 'mapped'
        ? {
            proposed_value: a.normalized_value,
            ...(a.projection === 'qualified'
              ? { qualified_value: assertionQualifiedValue(a, ids) }
              : {}),
          }
        : {}),
      fact_refs: factRefs,
      evidence_refs: [
        ...new Map(evidenceRefs.map((r) => [`${r.kind}:${r.digest}`, r])).values(),
      ].sort((a, b) => a.digest.localeCompare(b.digest)),
      provenance: {
        method: 'rule' as const,
        rule_version:
          a.rule.interpreter === ENGINEERING_RATING_INTERPRETER ||
          a.rule.interpreter === DETAILED_RATING_INTERPRETER
            ? ENGINEERING_RATING_BRIDGE_REVISION
            : a.rule.interpreter === OPERATING_ROW_INTERPRETER
              ? OPERATING_ROW_BRIDGE_REVISION
              : a.rule.interpreter === BATTERY_SYSTEM_NOMINAL_INTERPRETER
                ? BATTERY_SYSTEM_NOMINAL_BRIDGE_REVISION
                : localRating
                  ? PUBLICATION_RATING_BRIDGE_REVISION
                  : a.rule.interpreter === BATTERY_NAMEPLATE_INTERPRETER
                    ? BATTERY_NAMEPLATE_BRIDGE_REVISION
                    : a.rule.interpreter === PRESENTATION_SEMANTIC_INTERPRETER
                      ? PRESENTATION_BRIDGE_REVISION
                      : interpreter === 'semantic-assertions.v2'
                        ? 'production-semantic-bridge.v7'
                        : interpreter === 'semantic-assertions.v3'
                          ? 'production-semantic-bridge.v8'
                          : interpreter === 'semantic-assertions.v4'
                            ? 'production-semantic-bridge.v9'
                            : interpreter === 'semantic-assertions.v5'
                              ? 'production-semantic-bridge.v10'
                              : interpreter === 'semantic-assertions.v6'
                                ? 'production-semantic-bridge.v11'
                                : interpreter === 'semantic-assertions.v7'
                                  ? 'production-semantic-bridge.v12'
                                  : SEMANTIC_BRIDGE_REVISION,
        rationale: `Semantic comparison ${comparison}; F retained independently; ${reasons.join('; ') || 'exact concept, unit dimension, applicability and source conditions preserved'}`,
      },
      input_artifact_digests: [
        ...new Set([
          ...factRefs.map((r) => r.digest),
          ...(localRating
            ? entries.flatMap(({ fact }) =>
                publicationRatingContext(fact, input.facts).map(artifactDigest),
              )
            : []),
          artifactDigest(input.reconciliation),
          artifactDigest(rules),
          ...assertions.map((a) => a.rule.digest),
          ...input.source_acquisitions.map(artifactDigest),
        ]),
      ].sort(),
    };
    proposals.push({
      schema_version: PRODUCTION_SCHEMA_VERSION,
      artifact_kind: 'semantic_proposal',
      id: `semantic-proposal.${artifactDigest(content).slice(7, 31)}`,
      ...content,
    } as SemanticProposal);
  }
  // If a legacy group contains both replaced and unsupported observations, the
  // entire source group remains visible instead of silently discarding a member.
  return [
    ...legacy
      .filter(
        (p) =>
          p.derivation ||
          !p.fact_refs?.length ||
          !p.fact_refs.every((r) => covered.has(r.reference ?? '')),
      )
      .map((p) => {
        if (!rangeProposals.has(p.id)) return p;
        const { id, ...previous } = p;
        const content = {
          ...previous,
          provenance: {
            ...p.provenance,
            rule_version: SEMANTIC_BRIDGE_REVISION,
            rationale: `${p.provenance.rationale}; exact DC supply uses the structured input-range target`,
          },
        };
        void id;
        return { ...content, id: `semantic-proposal.${artifactDigest(content).slice(7, 31)}` };
      }),
    ...proposals,
  ].sort((a, b) => a.id.localeCompare(b.id));
};
