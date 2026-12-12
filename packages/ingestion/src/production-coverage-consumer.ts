import { replayInstalledSourceDrafts } from '@expedition/engineering-core/engineering-passport';
import { deterministicSerialize } from './production-contracts.js';
import type { ExpectedProductionFact } from './production-coverage.js';

const equal = (a: unknown, b: unknown) => deterministicSerialize(a) === deterministicSerialize(b);

/** Credit exact execution only when the independently specified source claim
 * and installed relationship both survive the engineering consumer's replay.
 * A replay can be reproducible while evaluating a different premise. */
export function verifiedInstalledCoverageCheck(
  receipt: ReturnType<typeof replayInstalledSourceDrafts>,
  expected: ExpectedProductionFact,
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
    draft.product.model !== witness.model ||
    draft.product.manufacturer_part_number !== witness.part_number ||
    draft.product.hardware_revision !== witness.hardware_revision ||
    (expected.applicability !== witness.model && expected.applicability !== witness.part_number)
  )
    return undefined;
  const fact = draft.facts.find((entry) => entry.id === source_fact_id);
  const source = draft.sources.find((entry) => entry.id === fact?.source_id);
  if (
    !fact ||
    source?.url !== expected.source.uri ||
    source.content_digest !== expected.source.content_digest ||
    fact.context_digest !== expected.source.content_digest ||
    fact.quantity !== quantity ||
    fact.basis !== witness.basis ||
    !equal(fact.original, witness.original) ||
    (fact.original.source_literal ?? fact.original.value).replace(/\s+/g, ' ').trim() !==
      expected.source_value.replace(/\s+/g, ' ').trim() ||
    !equal(fact.normalized, witness.normalized) ||
    (expected.semantic && !equal(fact.normalized.value, expected.semantic.value)) ||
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
  return matches.length === 1 && matches[0].fact_ids.includes(source_fact_id)
    ? { status: matches[0].status, evaluation_digest: receipt.digest }
    : undefined;
}
