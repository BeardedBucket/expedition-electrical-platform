import { replayInstalledSourceDrafts } from '@expedition/engineering-core/engineering-passport';
import { artifactDigest, deterministicSerialize } from './production-contracts.js';
import type { ExpectedProductionFact } from './production-coverage.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import { bindProductionSupply } from './production-supply-draft.js';

const equal = (a: unknown, b: unknown) => deterministicSerialize(a) === deterministicSerialize(b);

/** Credit exact execution only when the independently specified source claim
 * and installed relationship both survive the engineering consumer's replay.
 * A replay can be reproducible while evaluating a different premise. */
export function verifiedInstalledCoverageCheck(
  receipt: ReturnType<typeof replayInstalledSourceDrafts>,
  expected: ExpectedProductionFact,
  preparation?: ProductionIngestWorkflowResult,
) {
  const selector = expected.consumer?.check;
  const witness = selector?.installed_witness;
  if (!selector || !witness) return undefined;
  const { binding } = receipt;
  const { instance_id, quantity, source_fact_id } = selector;
  const instance = binding.original_input.architecture.installation.component_instances?.find(
    (entry) => entry.id === instance_id,
  );
  if (!instance || instance.component_id !== witness.component_id) return undefined;
  const record = binding.catalog.find((entry) => entry.id === instance.component_id);
  const draft = record?.engineering_profile?.source_specification;
  if (
    !draft ||
    (record.part_number ?? null) !== witness.part_number ||
    draft.product.model !== witness.model ||
    draft.product.manufacturer_part_number !== witness.part_number ||
    draft.product.hardware_revision !== witness.hardware_revision ||
    expected.applicability !== (witness.part_number ?? witness.model)
  )
    return undefined;
  const fact = draft.facts.find((entry) => entry.id === source_fact_id);
  const source = draft.sources.find((entry) => entry.id === fact?.source_id);
  if (
    !fact ||
    source?.url !== expected.source.uri ||
    source.content_digest !== expected.source.content_digest ||
    fact.context_digest !== expected.source.content_digest ||
    fact.locator !== witness.locator ||
    source.identity_locator !== witness.identity_locator ||
    fact.quantity !== quantity ||
    fact.basis !== witness.basis ||
    fact.mode !== witness.mode ||
    fact.direction !== witness.direction ||
    fact.electrical_domain !== witness.electrical_domain ||
    !equal(fact.original, witness.original) ||
    (fact.original.source_literal ?? fact.original.value).replace(/\s+/g, ' ').trim() !==
      expected.source_value.replace(/\s+/g, ' ').trim() ||
    !equal(fact.normalized, witness.normalized) ||
    (expected.semantic &&
      (!equal(fact.normalized.value, expected.semantic.value) ||
        expected.semantic.target !== 'electrical.input_voltage_range_v' ||
        quantity !== 'input_voltage_range' ||
        fact.direction !== 'input' ||
        fact.normalized.unit !== 'V' ||
        !equal(expected.semantic.qualifiers, { electrical_domain: fact.electrical_domain }))) ||
    !equal(fact.conditions, witness.conditions) ||
    !equal(fact.unresolved_conditions, witness.unresolved_conditions) ||
    !binding.scenario.uses
      .find((use) => use.instance_id === instance_id)
      ?.requirements.some(
        (requirement) =>
          requirement.quantity === quantity && equal(requirement, witness.requirement),
      )
  )
    return undefined;
  const matches = binding.checks.filter(
    (entry) => entry.instance_id === instance_id && entry.quantity === quantity,
  );
  if (matches.length !== 1 || !matches[0].fact_ids.includes(source_fact_id)) return undefined;
  const requirement = witness.requirement;
  if (
    !requirement ||
    typeof requirement !== 'object' ||
    Array.isArray(requirement) ||
    requirement.mode !== fact.mode ||
    requirement.direction !== fact.direction ||
    requirement.electrical_domain !== fact.electrical_domain ||
    requirement.unit !== fact.normalized.unit
  )
    return undefined;
  const outcome = { status: matches[0].status, evaluation_digest: receipt.digest };
  if (!selector.production_proposal_id) {
    // Flat historical drafts retain a source path, independently authored
    // conditions and a replay result. They carry no production lineage.
    const row = /\/tr\[(\d+)\]\/cell\[(\d+)\]$/.exec(fact.locator);
    const page = /^\/pdf\/page\/(\d+)\//.exec(fact.locator);
    const location = expected.assertion.locator;
    if (
      expected.material_context?.length ||
      (location?.path !== undefined && location.path !== fact.locator) ||
      (location?.row !== undefined && location.row !== Number(row?.[1])) ||
      (location?.column !== undefined && location.column !== Number(row?.[2])) ||
      (location?.page !== undefined && location.page !== Number(page?.[1]))
    )
      return undefined;
    return { ...outcome, origin: 'independent_replay' as const };
  }
  if (preparation?.status !== 'review_ready') return undefined;
  const production = bindProductionSupply(
    preparation,
    selector.production_proposal_id,
    instance.component_id,
  );
  if (!production || !equal(production.draft, draft)) return undefined;
  const qualifiedFact = preparation.qualified_facts.find((item) => item.id === fact.id);
  const proposal = preparation.proposals.find((item) => item.id === production.proposal_id);
  const assertion = proposal?.qualified_value;
  const sourceValue = qualifiedFact?.evidence?.find((item) => item.role === 'value');
  const location = expected.assertion.locator;
  if (
    !qualifiedFact ||
    !assertion ||
    !expected.semantic ||
    assertion.target !== expected.semantic.target ||
    (expected.consumer?.target !== undefined && assertion.target !== expected.consumer.target) ||
    qualifiedFact.metadata.source_label !== expected.source_label ||
    qualifiedFact.metadata.applicability.value !== expected.applicability ||
    sourceValue?.locator?.path !== witness.locator ||
    !sourceValue.text
      ?.replace(/\s+/g, ' ')
      .includes(expected.assertion.text.replace(/\s+/g, ' ').trim()) ||
    (location &&
      Object.entries(location).some(
        ([key, value]) =>
          value !== undefined && !equal(sourceValue.locator?.[key as keyof typeof location], value),
      )) ||
    expected.material_context?.length ||
    !equal(assertion.value, expected.semantic.value) ||
    !equal(assertion.qualifiers, expected.semantic.qualifiers)
  )
    return undefined;
  const { draft: _draft, ...lineage } = production;
  return {
    ...outcome,
    origin: 'production_candidate' as const,
    lineage: {
      ...lineage,
      qualified_fact_id: qualifiedFact.id,
      qualified_fact_digest: artifactDigest(qualifiedFact),
    },
  };
}
