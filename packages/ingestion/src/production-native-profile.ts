import {
  BATTERY_OPERATING_SOURCE_EVIDENCE,
  PAIRED_BATTERY_OPERATING_SOURCE_EVIDENCE,
  batteryOperatingHeading,
  batteryOperatingMeaning,
  pairedBatteryChargeLabel,
  readPublishedBatteryOperating,
} from '@expedition/engineering-core';
import {
  parseEngineeringProfile,
  type EngineeringProfile,
} from '@expedition/engineering-core/engineering-profile';
import type { JsonValue, ProductFact, ProductIdentity, ProductSource } from './contracts.js';
import {
  artifactDigest,
  artifactReference,
  deterministicSerialize,
  PRODUCTION_SCHEMA_VERSION,
  validateQualifiedFact,
  type QualifiedFactArtifact,
  type SemanticProposal,
} from './production-contracts.js';
import type { ProductionSemanticBridgeInput } from './production-semantic-bridge.js';
import { isQualificationProvenance, isSourceSemanticContext } from './qualified-context.js';
import { composeProductionPvProfile } from './production-pv-composition.js';
import {
  COMMUNICATION_DEPENDENCY_COMPOSITION_REVISION,
  communicationDependencyHeading,
  communicationDependencyMeaning,
  readCommunicationDependency,
} from './production-communication-dependency.js';

export const BATTERY_OPERATING_COMPOSITION_REVISION = 'production-battery-operating.v1';
export const PAIRED_BATTERY_OPERATING_COMPOSITION_REVISION = 'production-battery-operating.v2';
export const isNativeProfileComposition = (revision: string | undefined) =>
  revision === BATTERY_OPERATING_COMPOSITION_REVISION ||
  revision === PAIRED_BATTERY_OPERATING_COMPOSITION_REVISION ||
  revision === COMMUNICATION_DEPENDENCY_COMPOSITION_REVISION;

const label = (fact: QualifiedFactArtifact) =>
  fact.metadata.source_label?.trim().replace(/\s+/g, ' ') ?? '';

function sourceMember(fact: QualifiedFactArtifact, paired = false) {
  const metadata = fact.metadata;
  const assembly = communicationDependencyMeaning(label(fact));
  const heading = assembly
    ? communicationDependencyHeading
    : (value: unknown) => batteryOperatingHeading(value, paired);
  if (
    !['exact', 'structurally_supported'].includes(fact.qualification_state ?? '') ||
    !['exact_product', 'exact_mpn_or_sku', 'exact_sku'].includes(metadata.applicability.kind) ||
    !metadata.applicability.value ||
    fact.human_source ||
    metadata.revision_context ||
    metadata.duration ||
    metadata.temperature_context ||
    metadata.derivation ||
    metadata.derived_value !== undefined ||
    metadata.alternative_interpretations?.length ||
    !fact.evidence?.some((item) => item.role === 'value' && item.locator) ||
    !(metadata.conditions ?? []).every(heading) ||
    fact.evidence?.some(
      (item) =>
        (item.role === 'context' || item.role === 'qualifier') &&
        !isQualificationProvenance(item, fact) &&
        !(isSourceSemanticContext(item) && heading(item.text)),
    )
  )
    return;
  if (assembly) {
    const requirement = readCommunicationDependency(
      label(fact),
      metadata.raw_value,
      metadata.source_unit,
    );
    return requirement ? { member: 'assembly' as const, requirement } : undefined;
  }
  return readPublishedBatteryOperating(
    label(fact),
    metadata.raw_value,
    metadata.source_unit,
    paired,
  );
}

export function productionNativeProfileProposals(
  input: ProductionSemanticBridgeInput,
  allowPairedRange = false,
): SemanticProposal[] {
  const groups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of input.facts) {
    const meaning = batteryOperatingMeaning(label(fact), allowPairedRange);
    const dependency = communicationDependencyMeaning(label(fact));
    if (!meaning && !dependency) continue;
    const peer =
      dependency &&
      readCommunicationDependency(label(fact), fact.metadata.raw_value, fact.metadata.source_unit);
    const member = dependency
      ? `assembly.${dependency.mode}.${peer ? peer.component_id : 'unresolved_peer'}`
      : `battery_operating.${
          meaning!.member === 'range'
            ? `${meaning!.operation}_range`
            : `bms_cutoffs.${meaning!.operation}`
        }`;
    groups.set(member, [...(groups.get(member) ?? []), fact]);
  }
  return [...groups].map(([member, rows]) => {
    const dependent = member.startsWith('assembly.');
    const facts = rows.sort((a, b) => a.id.localeCompare(b.id));
    const paired = allowPairedRange && facts.some((fact) => pairedBatteryChargeLabel(label(fact)));
    const values = facts.map((fact) => sourceMember(fact, paired));
    const distinct = new Set(
      values.filter((value) => value !== undefined).map(deterministicSerialize),
    );
    const mapped =
      values[0] &&
      values.every(Boolean) &&
      (!paired || facts.every((fact) => pairedBatteryChargeLabel(label(fact)))) &&
      distinct.size === 1 &&
      new Set(facts.map((fact) => fact.source_capture.digest)).size === 1 &&
      new Set(facts.map((fact) => deterministicSerialize(fact.metadata.applicability))).size === 1;
    const refs = facts.map((fact) =>
      artifactReference('qualified_fact', fact, fact.id, fact.schema_version),
    );
    const evidence = facts
      .flatMap((fact) => [
        fact.source_capture,
        fact.document_extraction,
        fact.source_acquisition,
        ...(fact.evidence ?? []).map((item) => item.source_reference),
      ])
      .filter((item) => item !== undefined);
    const proposal: Omit<SemanticProposal, 'id'> = {
      schema_version: PRODUCTION_SCHEMA_VERSION,
      artifact_kind: 'semantic_proposal',
      target: mapped ? 'engineering_profile' : `engineering_profile.${member}`,
      disposition: mapped ? 'mapped' : distinct.size > 1 ? 'conflicting' : 'unresolved',
      ...(mapped ? { proposed_value: values[0] as unknown as JsonValue } : {}),
      provenance: {
        method: 'rule',
        rule_version: dependent
          ? COMMUNICATION_DEPENDENCY_COMPOSITION_REVISION
          : paired
            ? PAIRED_BATTERY_OPERATING_COMPOSITION_REVISION
            : BATTERY_OPERATING_COMPOSITION_REVISION,
        rationale: dependent
          ? mapped
            ? 'Exact product publication identifies the accessory, count, mode and stated dependency.'
            : 'A control dependency requires one compatible source-owned accessory identity and scope.'
          : mapped
            ? 'Exact publication names the battery operation, temperature measurement point, and applicable printed limits.'
            : 'The battery temperature member requires one complete, compatible publication and a named measurement point.',
      },
      fact_refs: refs,
      evidence_refs: [
        ...new Map(evidence.map((ref) => [`${ref.kind}:${ref.digest}`, ref])).values(),
      ].sort((a, b) => a.digest.localeCompare(b.digest)),
      input_artifact_digests: [
        artifactDigest(input.reconciliation),
        ...refs.map((ref) => ref.digest),
      ].sort(),
    };
    return { ...proposal, id: `semantic-proposal.${artifactDigest(proposal).slice(7, 31)}` };
  });
}

export const isNativeProfileFact = (fact: ProductFact) =>
  !!(fact.pv_reference_source || fact.native_profile_source);

export function composeAutomaticEngineeringProfile(
  identity: ProductIdentity,
  componentId: string,
  facts: readonly ProductFact[],
  sources: readonly ProductSource[],
): EngineeringProfile {
  const pvFacts = facts.filter((fact) => fact.pv_reference_source);
  const nativeFacts = facts.filter((fact) => fact.native_profile_source);
  if (!nativeFacts.length)
    return composeProductionPvProfile(identity, componentId, pvFacts, sources);
  if (!identity.model || pvFacts.length + nativeFacts.length !== facts.length)
    throw Error('Automatic profile members require exact disjoint publication ownership.');
  const profile: EngineeringProfile = pvFacts.length
    ? composeProductionPvProfile(identity, componentId, pvFacts, sources)
    : {
        schema_version: 'engineering-profile.v1',
        model: identity.model,
        component_id: componentId,
        manufacturer_revision: null,
        evidence: [],
      };
  const battery: NonNullable<EngineeringProfile['battery_operating']> = {
    version: 'battery-operating.v1',
  };
  const evidence = new Map<string, string[]>();
  const meanings = new Map<string, NonNullable<ReturnType<typeof sourceMember>>>();
  const editions = new Map<string, string>();
  const pairedMembers = new Set<string>();
  for (const fact of nativeFacts) {
    const retained = fact.native_profile_source!;
    const source = sources.find((item) => item.id === fact.source_id);
    const paired =
      fact.normalization?.method_version === PAIRED_BATTERY_OPERATING_COMPOSITION_REVISION;
    const value = sourceMember(retained, paired);
    const owner = retained.metadata.applicability;
    const locator = retained.evidence?.find(
      (item) => item.role === 'value' && item.locator,
    )?.locator;
    if (
      validateQualifiedFact(retained).length ||
      !value ||
      (paired && !pairedBatteryChargeLabel(label(retained))) ||
      !locator ||
      owner.value !==
        (owner.kind === 'exact_product' ? identity.model : identity.manufacturer_part_number) ||
      source?.applicability !== 'direct_identity' ||
      source.id !== `production-source.${retained.source_capture.digest.slice(7, 31)}` ||
      !source.content_hash
    )
      throw Error('Native profile fact cannot replay its publication and product ownership.');
    const key =
      value.member === 'assembly'
        ? `assembly.${value.requirement.modes[0]}.${value.requirement.component_id}`
        : `${value.operation}.${value.member}`;
    const family = value.member === 'assembly' ? key : 'battery-operating';
    if (paired) pairedMembers.add(key);
    const previous = meanings.get(key);
    if (
      (editions.has(family) && editions.get(family) !== retained.source_capture.digest) ||
      (previous && deterministicSerialize(previous) !== deterministicSerialize(value)) ||
      profile.evidence.some((row) => row.id === retained.id)
    )
      throw Error('Competing or duplicate native profile publication evidence.');
    editions.set(family, retained.source_capture.digest);
    meanings.set(key, value);
    evidence.set(key, [...(evidence.get(key) ?? []), retained.id]);
    profile.evidence.push({
      id: retained.id,
      source_url: source.uri,
      publisher: source.publisher,
      model: identity.model,
      manufacturer_revision: null,
      retrieved_at: source.retrieved_at,
      locator: deterministicSerialize(locator),
      source_digest: source.content_hash.replace(/^sha256:/, ''),
      statement: retained.metadata.source_wording,
      conditions: [...(retained.metadata.conditions ?? [])],
      origin: 'source_stated',
      rights: 'metadata_and_limited_facts_only',
    });
  }
  for (const [key, value] of [...meanings].sort(([a], [b]) => a.localeCompare(b))) {
    const evidence_ids = evidence.get(key)!.sort();
    if (value.member === 'assembly') {
      profile.assembly ??= [];
      profile.assembly.push({ ...value.requirement, evidence_ids });
      continue;
    }
    if (value.member === 'range') {
      const target = value.operation === 'charge' ? 'charge_range' : 'discharge_range';
      battery[target] = {
        min_c: value.min_c,
        max_c: value.max_c,
        measurement_point: value.measurement_point,
        prerequisite: value.prerequisite,
        unit: 'degC',
        evidence_ids,
        source_basis_evidence: pairedMembers.has(key)
          ? PAIRED_BATTERY_OPERATING_SOURCE_EVIDENCE
          : BATTERY_OPERATING_SOURCE_EVIDENCE,
      };
    } else {
      const { operation, threshold_c, recovery_c, measurement_point } = value;
      battery.bms_cutoffs ??= [];
      battery.bms_cutoffs.push({
        operation,
        threshold_c,
        ...(recovery_c === undefined ? {} : { recovery_c }),
        measurement_point,
        evidence_ids,
      });
    }
  }
  profile.evidence.sort((a, b) => a.id.localeCompare(b.id));
  if (battery.charge_range || battery.discharge_range || battery.bms_cutoffs?.length)
    profile.battery_operating = battery;
  return parseEngineeringProfile(profile);
}
