import type {
  ComponentConnectionPoint,
  ComponentConductiveRelationship,
  ComponentLibraryRecord,
  ComponentLogicalPort,
  ComponentProtectionInstance,
} from './component-library.js';
import { qualifyEngineeringProperty } from './qualified-engineering-properties.js';
import type { SourceGroundedDraft, SourceGroundedFact } from './source-grounded-draft.js';

export function authoredProtectionPropertyId(draft: SourceGroundedDraft, fact: SourceGroundedFact) {
  const interpretation = draft.product.role_proposal?.protection;
  if (!interpretation?.property_fact_ids.includes(fact.id)) return undefined;
  const assessment = qualifyEngineeringProperty(fact, 'functional-v1');
  if (!assessment.typed || !assessment.contract?.protection_observation) return undefined;
  const basis = interpretation.interruption_bases?.find(
    (entry) => entry.fact_id === fact.id,
  )?.basis;
  if (basis === 'ultimate') return 'protection.ultimate_breaking_capacity';
  if (basis === 'ac_symmetrical_rms') return 'protection.symmetrical_rms_breaking_capacity';
  return assessment.contract.id;
}

/** Select a publication observation at an explicitly supplied context. Context
 * equality is exact, including units; this API never derives a test envelope,
 * a fitted assembly rating, or a pass/fail decision. Callers with installation
 * authority must still use the ordinary qualified circuit contracts. */
export function protectionPublicationObservations(
  record: ComponentLibraryRecord,
  propertyId: string,
  domain: SourceGroundedFact['electrical_domain'],
  context: SourceGroundedFact['conditions'],
) {
  const profile = record.engineering_profile;
  const draft = profile?.source_specification;
  const role = draft?.product.role_proposal?.protection;
  if (!profile || !draft || !role) return [];
  if (new Set(context.map((c) => c.key)).size !== context.length)
    throw Error('Competing protection observation context');
  return (profile.property_bindings ?? [])
    .filter((b) => b.property_id === propertyId && role.property_fact_ids.includes(b.fact_id))
    .flatMap((b) => {
      const fact = draft.facts.find((f) => f.id === b.fact_id);
      if (
        !fact ||
        fact.electrical_domain !== domain ||
        !qualifyEngineeringProperty(fact, 'functional-v1').typed ||
        !fact.conditions.every((p) =>
          context.some(
            (c) =>
              p.key === c.key &&
              p.unit === c.unit &&
              (typeof p.value === 'object' && 'min' in p.value && typeof c.value === 'number'
                ? c.value >= p.value.min && c.value <= p.value.max
                : c.value === p.value),
          ),
        )
      )
        return [];
      return [structuredClone(fact)];
    });
}

/** Native canonical topology, with no inferred line/load direction, polarity,
 * cable attachment to cartridge contacts, or numeric fitted circuit rating. */
export function projectProtectionTopology(draft: SourceGroundedDraft) {
  const role = draft.product.role_proposal;
  const interpretation = role?.protection;
  if (!interpretation || !role) return undefined;
  // Same contact-only scope as the source-draft schema: up to three phases
  // plus neutral. Do not expand arbitrary source counts into topology.
  if (
    !Number.isInteger(interpretation.poles) ||
    interpretation.poles < 1 ||
    interpretation.poles > 4
  )
    throw Error('Protection pole count exceeds the contact-only projection contract');
  const premises = draft.facts.filter((f) => interpretation.evidence_fact_ids.includes(f.id));
  const properties = premises.filter((f) => interpretation.property_fact_ids.includes(f.id));
  const publishedPoles = premises.filter((f) =>
    ['protected_poles', 'occupied_poles'].includes(f.quantity),
  );
  if (
    properties.some((f) => {
      const qualification = qualifyEngineeringProperty(f, 'functional-v1');
      return !qualification.typed || !qualification.contract?.protection_observation;
    }) ||
    !properties.some((f) => f.quantity === 'nominal_current') ||
    interpretation.domains.some(
      (domain) =>
        !properties.some((f) => f.quantity === 'voltage_rating' && f.electrical_domain === domain),
    ) ||
    (interpretation.poles > 1 && !publishedPoles.length) ||
    publishedPoles.some((f) => f.normalized.value !== interpretation.poles)
  )
    throw Error('Unqualified protection property, domain or pole count');

  const points: ComponentConnectionPoint[] = [];
  const ports: ComponentLogicalPort[] = [];
  const relationships: ComponentConductiveRelationship[] = [];
  const protection: ComponentProtectionInstance[] = [];
  const point = (
    id: string,
    connection_kind: NonNullable<ComponentConnectionPoint['connection_kind']>,
  ) => {
    const endpoints = interpretation.domains.map((domain) => ({
      id: id + '.' + domain,
      domain,
      // Topology attachment only. A reviewed fitted application owns direction.
      direction: 'bidirectional' as const,
    }));
    ports.push(...endpoints);
    points.push({
      id,
      connection_kind,
      ...(endpoints.length === 1 ? { port_id: endpoints[0]!.id } : {}),
    });
    return endpoints.map((p) => ({ kind: 'port' as const, id: p.id }));
  };
  for (let pole = 1; pole <= interpretation.poles; pole++) {
    const id = 'pole.' + pole;
    const cartridge = role.product_role !== 'breaker';
    const contactA = point(
      id + '.side_a',
      cartridge ? 'cartridge_contact' : 'field_conductor_terminal',
    );
    const contactB = point(
      id + '.side_b',
      cartridge ? 'cartridge_contact' : 'field_conductor_terminal',
    );
    if (interpretation.use === 'passive') {
      // A holder has two independent connections. The removed cartridge leaves
      // an open circuit between them, so its field terminals have no direct edge.
      const terminalA = point(id + '.terminal_a', 'field_conductor_terminal');
      const terminalB = point(id + '.terminal_b', 'field_conductor_terminal');
      relationships.push(
        { id: id + '.terminal_a', participants: [...terminalA, ...contactA] },
        { id: id + '.terminal_b', participants: [...terminalB, ...contactB] },
      );
    } else {
      relationships.push({ id, participants: [...contactA, ...contactB] });
      protection.push({
        id: id + '.overcurrent',
        application: 'external_circuit',
        function: 'overcurrent',
        target: { kind: 'conductive_relationship', id },
      });
    }
  }
  return {
    ports,
    connection_points: points,
    conductive_relationships: relationships,
    ...(protection.length ? { protection: { instances: protection } } : {}),
  };
}

export function authoredProtectionTopologyErrors(record: ComponentLibraryRecord): string[] {
  const draft = record.engineering_profile?.source_specification;
  const role = draft?.product.role_proposal;
  if (!draft || !role?.protection) return [];
  try {
    const expected = projectProtectionTopology(draft)!;
    const sort = <T extends { id: string }>(v: readonly T[] | undefined) =>
      [...(v ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    const stable = (v: unknown) =>
      JSON.stringify(v, (_, value: unknown) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value,
      );
    const matches = <T extends { id: string }>(
      actual: readonly T[] | undefined,
      required: readonly T[],
    ) => stable(sort(actual)) === stable(sort(required));
    if (
      record.product_role !== role.product_role ||
      record.category !== role.category ||
      record.circuit_protection !== undefined ||
      record.power_paths?.length ||
      record.capabilities?.length ||
      !matches(record.ports, expected.ports) ||
      !matches(record.connection_points, expected.connection_points) ||
      !matches(record.conductive_relationships, expected.conductive_relationships) ||
      !matches(record.protection?.instances, expected.protection?.instances ?? []) ||
      stable(record.engineering_profile?.property_bindings?.map((b) => b.fact_id).sort()) !==
        stable([...role.protection.property_fact_ids].sort())
    )
      return [
        'Canonical protection topology or property selection differs from its authored interpretation',
      ];
    return [];
  } catch (error) {
    return [(error as Error).message];
  }
}
