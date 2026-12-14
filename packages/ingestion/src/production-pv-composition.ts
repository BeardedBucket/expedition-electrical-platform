import {
  parseEngineeringProfile,
  type EngineeringProfile,
  type PvReference,
  type PvTracker,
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
import { isQualificationProvenance } from './qualified-context.js';
import type { ProductionSemanticBridgeInput } from './production-semantic-bridge.js';

export const PV_COMPOSITION_REVISION = 'production-pv-profile.v1';

const quantities = [
  ['voc_v', 'V', /^(?:voc|(?:voltage )?open[- ]circuit(?: voltage)?(?: voc)?)(?:\s*\(v\))?$/i],
  ['vmp_v', 'V', /^(?:vmp|voltage (?:mpp|at (?:maximum power|pmax))(?: vmp)?)(?:\s*\(v\))?$/i],
  ['isc_a', 'A', /^(?:isc|(?:current )?short[- ]circuit(?: current)?(?: isc)?)(?:\s*\(a\))?$/i],
  ['imp_a', 'A', /^(?:imp|current (?:mpp|at (?:maximum power|pmax))(?: imp)?)(?:\s*\(a\))?$/i],
  ['pmax_w', 'W', /^(?:pmax|power output|(?:maximum|rated) power)(?:\s*\((?:w|pmax)\))?$/i],
] as const;

type PvQuantityKey = (typeof quantities)[number][0];
type Reference = { cell_c: number; irradiance_w_m2: number; spectrum: 'AM1.5G' };
type ModuleObservation = {
  key: PvQuantityKey;
  value: number;
  unit: 'V' | 'A' | 'W';
  reference: Reference;
};
type TrackerObservation = { key: string; tracker: string } & (
  | { member: 'terminal_ids'; terminals: string[] }
  | { member: 'absolute_voc_v' | 'max_isc_a'; value: number }
);
type Observation = ModuleObservation | TrackerObservation;
type ObservationResult = { key: string; observation?: Observation; reason?: string };

function referenceCondition(text: string): Reference | undefined {
  // Engineering values come from the three explicitly declared premises. The
  // STC abbreviation alone establishes neither their values nor their scope.
  const basis = /^(?:stc|standard test conditions)\s*:\s*(.+)$/i.exec(text);
  if (!basis) return undefined;
  const parts = basis[1].split(/[,;]/).map((part) => part.trim());
  if (parts.length !== 3) return undefined;
  const cell = parts
    .map((part) => /^(-?\d+(?:\.\d+)?)\s*(?:°\s*c|degc)\s+(?:module|cell) temperature$/i.exec(part))
    .filter(Boolean);
  const light = parts
    .map((part) => /^(\d+(?:\.\d+)?)\s*w\s*\/\s*m(?:²|2)\s+irradiance$/i.exec(part))
    .filter(Boolean);
  const spectrum = parts.filter((part) =>
    /^am\s*1\.5\s*g\s+spectrum(?: according to (?:en|iec)\s+60904-3)?$/i.test(part),
  );
  if (cell.length !== 1 || light.length !== 1 || spectrum.length !== 1) return undefined;
  const cellC = Number(cell[0]![1]);
  const irradiance = Number(light[0]![1]);
  if (!Number.isFinite(cellC) || !Number.isFinite(irradiance) || irradiance <= 0) return undefined;
  return { cell_c: cellC, irradiance_w_m2: irradiance, spectrum: 'AM1.5G' };
}

function exactSourceFact(fact: QualifiedFactArtifact) {
  const m = fact.metadata;
  return (
    ['exact', 'structurally_supported'].includes(fact.qualification_state ?? '') &&
    ['exact_product', 'exact_mpn_or_sku', 'exact_sku'].includes(m.applicability.kind) &&
    !!m.applicability.value &&
    !!fact.evidence?.some((item) => item.role === 'value' && item.locator) &&
    !m.revision_context &&
    !m.duration &&
    !m.temperature_context &&
    !m.derivation &&
    m.derived_value === undefined &&
    !fact.human_source
  );
}

function sourceConditions(fact: QualifiedFactArtifact) {
  return [
    ...(fact.metadata.conditions ?? []),
    ...(fact.evidence
      ?.filter(
        (item) =>
          (item.role === 'context' || item.role === 'qualifier') &&
          !isQualificationProvenance(item, fact),
      )
      .map((item) => item.text ?? '') ?? []),
  ];
}

function trackerObservation(
  fact: QualifiedFactArtifact,
  label: string,
): ObservationResult | undefined {
  const match =
    /^(?:pv )?tracker ([a-z0-9][a-z0-9._-]*)\s*[:–-]\s*(terminals|input terminals|(?:absolute|maximum) open[- ]circuit voltage|max(?:imum)? short[- ]circuit current)$/i.exec(
      label,
    );
  if (!match) return undefined;
  const tracker = match[1].toLowerCase();
  const name = match[2].toLowerCase();
  const member = name.endsWith('terminals')
    ? 'terminal_ids'
    : name.endsWith('voltage')
      ? 'absolute_voc_v'
      : 'max_isc_a';
  const key = `trackers.${tracker}.${member}`;
  if (
    !exactSourceFact(fact) ||
    fact.metadata.alternative_interpretations?.length ||
    sourceConditions(fact).some(
      (text) => !/^(?:pv (?:input|tracker) specifications|electrical specifications)$/i.test(text),
    )
  )
    return {
      key,
      reason: 'An exact, independently qualified and applicable tracker row is required.',
    };
  const raw = String(fact.metadata.raw_value).trim();
  if (member === 'terminal_ids') {
    const terminals = raw.split(',').map((terminal) => terminal.trim().toLowerCase());
    if (
      !terminals.every((terminal) => /^[a-z0-9][a-z0-9._-]*$/.test(terminal)) ||
      new Set(terminals).size !== terminals.length
    )
      return {
        key,
        reason: 'Exact terminal identifiers and their tracker relationship are incomplete.',
      };
    return { key, observation: { key, tracker, member, terminals: terminals.sort() } };
  }
  const number = /^(\d+(?:\.\d+)?)\s*([VA])?$/i.exec(raw);
  const unit = member === 'absolute_voc_v' ? 'V' : 'A';
  const value = Number(number?.[1]);
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    (number?.[2] ?? fact.metadata.source_unit)?.toUpperCase() !== unit ||
    (fact.metadata.source_unit && fact.metadata.source_unit.toUpperCase() !== unit)
  )
    return { key, reason: 'A positive and explicitly unit-bearing tracker limit is required.' };
  return { key, observation: { key, tracker, member, value } };
}

function readPvObservation(fact: QualifiedFactArtifact): ObservationResult | undefined {
  const metadata = fact.metadata;
  const label = metadata.source_label?.trim().replace(/\s+/g, ' ');
  if (!label) return undefined;
  const inline = /^(.*?)\s+\(((?:stc|standard test conditions)\s*:.+)\)$/i.exec(label);
  const quantity = quantities.find(([, , pattern]) => pattern.test(inline?.[1] ?? label));
  if (!quantity) return trackerObservation(fact, label);
  const [key, unit] = quantity;
  const scope = new Set([...sourceConditions(fact), ...(inline ? [inline[2]] : [])]);
  const references = [...scope].map(referenceCondition).filter((item): item is Reference => !!item);
  // Generic labels such as Maximum Power also occur on other equipment.
  // Only an explicit reference statement or a PV-specific quantity enters this path.
  if (key === 'pmax_w' && !references.length && !/^pmax$/i.test(label)) return undefined;
  // The PDF row qualifier flags generic publication review even when its PV
  // scope pass attaches an exact reference block. Admit only those two known
  // holds for proposal composition. The subsequent condition check still
  // withholds any actual note whose electrical meaning is unmodeled.
  const openInterpretation = metadata.alternative_interpretations?.some(
    (reason) =>
      !(
        fact.qualifier_version?.includes('pdf-pv-reference-context.v1') &&
        fact.evidence?.some(
          (item) =>
            item.context?.kind === 'source_semantic' && item.text && referenceCondition(item.text),
        ) &&
        [
          'Source note scope is unresolved.',
          'Model-owned specification row; measurement conditions and document-level applicability require review.',
        ].includes(reason)
      ),
  );
  if (!exactSourceFact(fact) || openInterpretation)
    return {
      key,
      reason:
        'Exact product scope and an independently located reference observation are required.',
    };

  if (
    !references.length ||
    references.some((ref) => deterministicSerialize(ref) !== deterministicSerialize(references[0]))
  )
    return {
      key,
      reason:
        'The published reference temperature, irradiance and spectrum are incomplete or conflicting.',
    };
  // A published revision notice remains in evidence. An unrecognized operating
  // restriction withholds the member because this reference schema cannot express it.
  if (
    [...scope].some(
      (text) =>
        !referenceCondition(text) &&
        !/^(?:(?:pv )?electrical (?:characteristics|specifications)|\*?specifications subject to technical changes and tests\.?)$/i.test(
          text,
        ),
    )
  )
    return { key, reason: 'A source condition falls outside the modeled PV reference conditions.' };

  const raw = String(metadata.raw_value).trim();
  const match = /^(\d+(?:\.\d+)?)\s*([VAW])?$/i.exec(raw);
  const nativeUnit = match?.[2] ?? metadata.source_unit;
  const value = Number(match?.[1]);
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    nativeUnit?.toUpperCase() !== unit ||
    (metadata.source_unit && metadata.source_unit.toUpperCase() !== unit)
  )
    return {
      key,
      reason: 'A positive reference quantity and an unambiguous published unit are required.',
    };
  return { key, observation: { key, unit, value, reference: references[0] } };
}

export function productionPvProposals(input: ProductionSemanticBridgeInput): SemanticProposal[] {
  const groups = new Map<
    string,
    { fact: QualifiedFactArtifact; read: NonNullable<ReturnType<typeof readPvObservation>> }[]
  >();
  for (const fact of input.facts) {
    const read = readPvObservation(fact);
    if (read) groups.set(read.key, [...(groups.get(read.key) ?? []), { fact, read }]);
  }
  const scoped = [...groups.values()].flat().filter(({ read }) => read.observation);
  const referenceGroups = new Set(
    scoped.flatMap(({ read }) =>
      read.observation && 'reference' in read.observation
        ? [deterministicSerialize(read.observation.reference)]
        : [],
    ),
  );
  const editions = new Set(scoped.map(({ fact }) => fact.source_capture.digest));
  const terminalOwners = new Map<string, Set<string>>();
  for (const { read } of scoped) {
    const item = read.observation;
    if (!item || !('member' in item) || item.member !== 'terminal_ids') continue;
    for (const terminal of item.terminals) {
      const owners = terminalOwners.get(terminal) ?? new Set<string>();
      owners.add(item.tracker);
      terminalOwners.set(terminal, owners);
    }
  }
  const competingTrackers = new Set(
    [...terminalOwners.values()]
      .filter((owners) => owners.size > 1)
      .flatMap((owners) => [...owners]),
  );
  return [...groups].map(([member, entries]) => {
    const ordered = [...entries].sort((a, b) => a.fact.id.localeCompare(b.fact.id));
    const usable = ordered.filter(({ read }) => read.observation);
    const meanings = new Set(usable.map(({ read }) => deterministicSerialize(read.observation)));
    const trackerMember = member.startsWith('trackers.');
    const terminalConflict = usable.some(({ read }) => {
      const item = read.observation;
      return (
        item &&
        'member' in item &&
        item.member === 'terminal_ids' &&
        competingTrackers.has(item.tracker)
      );
    });
    const conflicting =
      meanings.size > 1 || terminalConflict || (!trackerMember && referenceGroups.size > 1);
    const canCompose = !!usable.length && !conflicting && editions.size === 1;
    const support = canCompose ? usable : ordered;
    const refs = support.map(({ fact }) =>
      artifactReference('qualified_fact', fact, fact.id, fact.schema_version),
    );
    const evidence = support.flatMap(({ fact }) =>
      [
        fact.source_capture,
        fact.document_extraction,
        fact.source_acquisition,
        ...(fact.evidence?.flatMap((item) =>
          item.source_reference ? [item.source_reference] : [],
        ) ?? []),
      ].filter((item) => item !== undefined),
    );
    const reason = conflicting
      ? 'Competing published quantities, terminal owners or reference conditions require review.'
      : editions.size > 1
        ? 'Independent publications need edition reconciliation before composition.'
        : canCompose
          ? `PV member ${member} has an exact publication owner and modeled source scope.`
          : [...new Set(support.map(({ read }) => read.reason))].join(' ');
    const body: Omit<SemanticProposal, 'id'> = {
      schema_version: PRODUCTION_SCHEMA_VERSION,
      artifact_kind: 'semantic_proposal' as const,
      target: canCompose
        ? 'engineering_profile'
        : `engineering_profile.${trackerMember ? '' : 'pv.'}${member}`,
      disposition: canCompose
        ? ('mapped' as const)
        : conflicting
          ? ('conflicting' as const)
          : ('unresolved' as const),
      ...(canCompose ? { proposed_value: usable[0].read.observation as unknown as JsonValue } : {}),
      fact_refs: refs,
      evidence_refs: [
        ...new Map(evidence.map((ref) => [`${ref.kind}:${ref.digest}`, ref])).values(),
      ].sort((a, b) => a.digest.localeCompare(b.digest)),
      input_artifact_digests: [
        artifactDigest(input.reconciliation),
        ...refs.map((ref) => ref.digest),
      ].sort(),
      provenance: {
        method: 'rule' as const,
        rule_version: PV_COMPOSITION_REVISION,
        rationale: reason,
      },
    };
    return { ...body, id: `semantic-proposal.${artifactDigest(body).slice(7, 31)}` };
  });
}

/** Replayed from atomic product facts for both candidate assembly and promotion
 * validation. Each reference value retains its own source locator and evidence ID. */
export function composeProductionPvProfile(
  identity: ProductIdentity,
  componentId: string,
  facts: readonly ProductFact[],
  sources: readonly ProductSource[],
): EngineeringProfile {
  if (!identity.model || !facts.length)
    throw Error('PV reference requires an exact product and source facts.');
  const model = identity.model;
  const pv: PvReference = {};
  const profile: EngineeringProfile = {
    schema_version: 'engineering-profile.v1',
    component_id: componentId,
    model,
    manufacturer_revision: null,
    evidence: [],
  };
  const members = new Map<string, Observation>();
  const trackers = new Map<string, PvTracker>();
  const referenceEvidence: string[] = [];
  const sourceEditions = new Set<string>();
  let reference: Reference | undefined;
  for (const fact of facts) {
    const qualified = fact.pv_reference_source;
    const source = sources.find((item) => item.id === fact.source_id);
    const observation = qualified && readPvObservation(qualified)?.observation;
    const owner = qualified?.metadata.applicability;
    const expected = owner?.kind === 'exact_product' ? model : identity.manufacturer_part_number;
    const cited = qualified?.evidence?.find((item) => item.role === 'value' && item.locator);
    if (
      !qualified ||
      validateQualifiedFact(qualified).length ||
      !observation ||
      !source ||
      source.applicability !== 'direct_identity' ||
      typeof source.content_hash !== 'string' ||
      owner?.value !== expected ||
      !cited ||
      source.id !== `production-source.${qualified.source_capture.digest.slice(7, 31)}`
    )
      throw Error('PV member could not replay its exact publication and product scope.');
    const earlier = members.get(observation.key);
    sourceEditions.add(qualified.source_capture.digest);
    if (sourceEditions.size !== 1)
      throw Error('PV reference cannot combine independently scoped publications.');
    if (
      (earlier && deterministicSerialize(earlier) !== deterministicSerialize(observation)) ||
      ('reference' in observation &&
        reference &&
        deterministicSerialize(reference) !== deterministicSerialize(observation.reference))
    )
      throw Error('Competing reference observations require source review.');
    members.set(observation.key, observation);
    const id = qualified.id;
    if (profile.evidence.some((entry) => entry.id === id))
      throw Error('Duplicate PV reference evidence.');
    profile.evidence.push({
      id,
      source_url: source.uri,
      publisher: source.publisher,
      model,
      manufacturer_revision: null,
      retrieved_at: source.retrieved_at,
      locator: deterministicSerialize(cited.locator),
      source_digest: source.content_hash.replace(/^sha256:/, ''),
      statement: qualified.metadata.source_wording,
      conditions: [
        ...new Set([
          ...(qualified.metadata.conditions ?? []),
          ...(qualified.evidence
            ?.filter((e) => e.role === 'qualifier' && e.text)
            .map((e) => e.text!) ?? []),
        ]),
      ],
      origin: 'source_stated',
      rights: 'metadata_and_limited_facts_only',
    });
    if ('reference' in observation) {
      reference = observation.reference;
      referenceEvidence.push(id);
      // The closed quantity table couples each canonical member with its unit.
      Object.assign(pv, {
        [observation.key]: {
          value: observation.value,
          unit: observation.unit,
          evidence_ids: [...(pv[observation.key]?.evidence_ids ?? []), id].sort(),
        },
      });
    } else {
      const entry: PvTracker = trackers.get(observation.tracker) ?? {
        id: observation.tracker,
        grouping_status: 'unresolved',
        evidence_ids: [],
      };
      if (observation.member === 'terminal_ids') {
        entry.terminal_ids = [...observation.terminals];
        entry.grouping_status = 'source_supported';
      } else if (observation.member === 'absolute_voc_v') {
        entry.absolute_voc_v = {
          value: observation.value,
          unit: 'V',
          evidence_ids: [...(entry.absolute_voc_v?.evidence_ids ?? []), id].sort(),
        };
      } else {
        entry.max_isc_a = {
          value: observation.value,
          unit: 'A',
          evidence_ids: [...(entry.max_isc_a?.evidence_ids ?? []), id].sort(),
        };
      }
      entry.evidence_ids.push(id);
      trackers.set(entry.id, entry);
    }
  }
  profile.evidence.sort((a, b) => a.id.localeCompare(b.id));
  if (reference) {
    const evidenceIds = referenceEvidence.sort();
    // The canonical writer sorts mapping keys. Independent arrays keep YAML
    // serialization from ordering aliases before their anchors.
    pv.reference_cell_c = { value: reference.cell_c, unit: 'degC', evidence_ids: [...evidenceIds] };
    pv.irradiance_w_m2 = {
      value: reference.irradiance_w_m2,
      unit: 'W/m2',
      evidence_ids: [...evidenceIds],
    };
    pv.spectrum = { value: reference.spectrum, evidence_ids: [...evidenceIds] };
    profile.pv = pv;
  }
  if (trackers.size) {
    profile.trackers = [...trackers.values()].sort((a, b) => a.id.localeCompare(b.id));
    for (const tracker of profile.trackers) tracker.evidence_ids.sort();
  }
  return parseEngineeringProfile(profile);
}
