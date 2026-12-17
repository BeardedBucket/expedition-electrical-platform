import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type {
  CanonicalQualifiedValue,
  ProductCandidate,
  ProductFact,
  ProductSource,
} from './contracts.js';
import { isCanonicalQualifiedValue } from './qualified-values.js';
import { artifactDigest } from './production-contracts.js';
import { deterministicNormalizedValuesEqual } from './reviewed-semantic.js';

interface ComparisonRow {
  readonly target: string;
  readonly assertion_id?: string;
  readonly fact_ids: readonly string[];
  readonly proposed: unknown;
  readonly existing: readonly { readonly path: string; readonly value: unknown }[];
  readonly status: 'equivalent' | 'covered_by_richer_rating' | 'different' | 'no_comparable_claim';
}

interface CanonicalMember {
  readonly path: string;
  readonly value: unknown;
}

const comparisonMetadata = new Set([
  'id',
  'manufacturer',
  'model',
  'part_number',
  'source_type',
  'source_refs',
  'verification_status',
  'engineering_verification_history',
  'amendment_history',
  'current_source_bindings',
  'qualified_values',
]);

function uncoveredMembers(
  candidate: ProductCandidate,
  canonical: ComponentLibraryRecord,
  rows: readonly ComparisonRow[],
): CanonicalMember[] {
  const compared = new Set(rows.flatMap((row) => row.existing.map((entry) => entry.path)));
  const uncovered: CanonicalMember[] = [];
  function visit(path: string, value: unknown, proposed: unknown) {
    if (value === undefined || value === null) return;
    if (proposed === undefined || proposed === null) {
      if (compared.has(path)) return;
      if (![...compared].some((member) => member.startsWith(path + '.'))) {
        uncovered.push({ path, value });
        return;
      }
    }
    if (Array.isArray(value)) {
      if (!Array.isArray(proposed)) return;
      // Array positions identify entries in the canonical snapshot only. Pair an
      // owned member by unique ID or consume one exact match for an anonymous
      // member. A partial or reordered proposal cannot hide retained members.
      const unmatched = new Set(proposed.keys());
      const id = (member: unknown): string | undefined => {
        const key = at(member, 'id');
        return typeof key === 'string' && key.length > 0 ? key : undefined;
      };
      for (const [index, child] of value.entries()) {
        const key = id(child);
        const unique =
          key !== undefined &&
          value.filter((entry) => id(entry) === key).length === 1 &&
          proposed.filter((entry) => id(entry) === key).length === 1;
        const match = [...unmatched].find((i) =>
          unique ? id(proposed[i]) === key : deterministicNormalizedValuesEqual(child, proposed[i]),
        );
        const childPath = `${path}.${index}`;
        if (match === undefined) uncovered.push({ path: childPath, value: child });
        else {
          unmatched.delete(match);
          if (unique) visit(childPath, child, proposed[match]);
        }
      }
      return;
    }
    if (typeof value !== 'object') return;
    for (const [member, child] of Object.entries(value))
      visit(`${path}.${member}`, child, at(proposed, member));
  }
  for (const [path, value] of Object.entries(canonical)) {
    if (!comparisonMetadata.has(path)) visit(path, value, at(candidate.component_data, path));
  }
  for (const value of canonical.qualified_values ?? []) {
    const path = `qualified_values.${value.id}`;
    if (!compared.has(path)) uncovered.push({ path, value });
  }
  return uncovered.sort((a, b) => a.path.localeCompare(b.path));
}

const at = (value: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((parent, member) => {
    if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, member)) return undefined;
    return (parent as Record<string, unknown>)[member];
  }, value);

const digest = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !/^(?:sha256:)?[a-f0-9]{64}$/i.test(value)) return undefined;
  return value.replace(/^sha256:/i, '').toLowerCase();
};

const identityToken = (value: string | null | undefined) =>
  value?.trim().toLowerCase() || undefined;

function pvReferenceCoverage(proposed: unknown, canonical: ComponentLibraryRecord) {
  const profile = canonical.engineering_profile;
  const published = at(proposed, 'pv') as Record<string, unknown> | undefined;
  if (
    !profile?.pv ||
    !published ||
    !proposed ||
    typeof proposed !== 'object' ||
    (at(proposed, 'manufacturer_revision') ?? null) !== profile.manufacturer_revision ||
    Object.keys(proposed).some(
      (key) =>
        ![
          'schema_version',
          'component_id',
          'model',
          'manufacturer_revision',
          'evidence',
          'pv',
        ].includes(key),
    )
  )
    return undefined;
  const memberKeys = [
    'voc_v',
    'vmp_v',
    'isc_a',
    'imp_a',
    'pmax_w',
    'reference_cell_c',
    'irradiance_w_m2',
    'spectrum',
  ];
  if (Object.keys(published).some((key) => !memberKeys.includes(key))) return undefined;
  const assertedEvidence = at(proposed, 'evidence');
  if (!Array.isArray(assertedEvidence) || !assertedEvidence.length) return undefined;
  const exactSources = new Set(
    profile.evidence
      .filter((evidence) => evidence.origin === 'source_stated')
      .map((evidence) => `${evidence.source_url} ${digest(evidence.source_digest)}`),
  );
  if (
    assertedEvidence.some(
      (evidence) =>
        typeof evidence?.source_url !== 'string' ||
        !digest(evidence?.source_digest) ||
        !exactSources.has(`${evidence.source_url} ${digest(evidence.source_digest)}`),
    )
  )
    return undefined;
  const keys = Object.keys(published).sort();
  for (const basis of ['reference_cell_c', 'irradiance_w_m2', 'spectrum'])
    if (!keys.includes(basis)) return undefined;
  const meaning = (member: unknown) => {
    const value = at(member, 'value');
    return typeof value === 'string' && /^am\s*1\.5\s*g$/i.test(value)
      ? { value: 'AM1.5G' }
      : { value, unit: at(member, 'unit') };
  };
  const existing = keys.map((key) => ({
    path: `engineering_profile.pv.${key}`,
    value: at(profile.pv, key),
  }));
  if (existing.some((entry) => entry.value === undefined)) return undefined;
  // Provenance IDs differ when the same edition is extracted again. They own
  // citations and do not change a typed STC value or the full reference basis.
  return {
    status: keys.every((key) =>
      deterministicNormalizedValuesEqual(meaning(published[key]), meaning(at(profile.pv, key))),
    )
      ? ('covered_by_richer_rating' as const)
      : ('different' as const),
    existing,
  };
}

function bodyMeasurementScope(assertion: CanonicalQualifiedValue) {
  const q = assertion.qualifiers;
  if (!('kind' in q) || q.kind !== 'source_rating') return false;
  const axis = {
    'dimensions_mm.x': 'width',
    'dimensions_mm.y': 'depth',
    'dimensions_mm.z': 'height',
    weight_kg: undefined,
  } as const;
  if (
    !Object.hasOwn(axis, assertion.target) ||
    Object.keys(q).some((key) => key !== 'kind' && key !== 'source_conditions')
  )
    return false;
  const label = axis[assertion.target as keyof typeof axis];
  const headings =
    /^(?:product body|weights?\s*(?:&|and)\s*dimensions|dimensions\s*(?:&|and)\s*weights?)$/i;
  const conditions = q.source_conditions ?? [];
  return (
    conditions.some((text) => headings.test(text.trim())) &&
    conditions.every((text) => headings.test(text.trim()) || text.trim().toLowerCase() === label)
  );
}

function sameNominalScope(assertion: CanonicalQualifiedValue) {
  const q = assertion.qualifiers;
  return (
    ['battery.nominal_capacity_ah', 'battery.nominal_energy_wh'].includes(assertion.target) &&
    'kind' in q &&
    q.kind === 'source_rating' &&
    (!q.rating_basis || q.rating_basis === 'nominal') &&
    Object.keys(q).every((key) =>
      ['kind', 'rating_basis', 'product_role', 'source_conditions'].includes(key),
    ) &&
    (q.source_conditions ?? []).every((text) =>
      /^(?:voltage and capacity|battery capacity)$/i.test(text.trim()),
    )
  );
}

function batteryDischargeMeaning(proposal: CanonicalQualifiedValue) {
  const q = proposal.qualifiers;
  if (
    proposal.target !== 'electrical.discharge_current_a' ||
    !('kind' in q) ||
    q.kind !== 'source_rating' ||
    q.comparison ||
    q.temperature_context ||
    q.revision_context ||
    q.battery_voltage_v !== undefined ||
    q.measurement_basis ||
    (q.electrical_domain && q.electrical_domain !== 'dc') ||
    (q.direction && q.direction !== 'output')
  )
    return undefined;

  // Only a closed vocabulary of quantity labels, headers and exact time literals
  // can collapse to the existing typed member. Any other wording could limit use.
  const clauses = (q.source_conditions ?? []).map((clause) => clause.trim().toLowerCase());
  const continuousLabel =
    /^(?:max(?:imum)?\.? )?continuous (?:battery )?discharge(?: current)?(?: amps)?$/;
  const peakLabel =
    /^(?:max(?:imum)?\.? )?(?:discharge peak|peak discharge)(?: current)?(?: amps)?$/;
  const heading = /^(?:battery )?(?:current ratings|discharge ratings)$/;
  const durationLiteral = /^(\d+(?:\.\d+)?)\s*(s|sec\.?|seconds?|min\.?|minutes?)$/;
  const times = [
    ...clauses.filter((text) => durationLiteral.test(text)),
    ...(q.duration ? [q.duration.trim().toLowerCase()] : []),
  ];
  if (
    (q.rating_basis === 'continuous' ||
      (['maximum', 'rated_maximum'].includes(q.rating_basis ?? '') &&
        clauses.some((text) => continuousLabel.test(text)))) &&
    !times.length &&
    clauses.every((text) => continuousLabel.test(text) || heading.test(text))
  )
    return { basis: 'continuous' as const };

  if (
    (q.rating_basis === 'peak' ||
      (['maximum', 'rated_maximum'].includes(q.rating_basis ?? '') &&
        clauses.some((text) => peakLabel.test(text)))) &&
    times.length &&
    clauses.every(
      (text) => peakLabel.test(text) || heading.test(text) || durationLiteral.test(text),
    )
  ) {
    const seconds = times.map((text) => {
      const match = durationLiteral.exec(text);
      return match && Number(match[1]) * (match[2].startsWith('m') ? 60 : 1);
    });
    if (typeof seconds[0] === 'number' && seconds[0] > 0 && seconds.every((v) => v === seconds[0]))
      return { basis: 'peak' as const, duration_s: seconds[0] };
  }
  return undefined;
}

/** Comparison is a read-only review aid bound to a particular canonical snapshot.
 * A richer match needs the same exact publication and modeled quantity, duration
 * and applicability. The existing executable conditions stay on the canonical record. */
export function compareProductionCandidateToCanonical(
  candidate: ProductCandidate,
  canonical: ComponentLibraryRecord,
  facts: readonly ProductFact[],
  sources: readonly ProductSource[],
) {
  const candidateIdentity = candidate.identity;
  const requestedName = identityToken(candidateIdentity.model);
  const canonicalName = identityToken(canonical.model);
  const requestedOrderCode = identityToken(candidateIdentity.manufacturer_part_number);
  const canonicalOrderCode = identityToken(canonical.part_number);
  const identityMatches =
    identityToken(candidateIdentity.manufacturer) === identityToken(canonical.manufacturer) &&
    requestedOrderCode === canonicalOrderCode &&
    (requestedName === canonicalName ||
      (!!canonicalOrderCode &&
        (requestedName === canonicalOrderCode || canonicalName === canonicalOrderCode)));
  const rows: ComparisonRow[] = [];
  const result = {
    version: 'canonical-candidate-comparison.v4' as const,
    candidate_id: candidate.id,
    canonical_id: canonical.id,
    canonical_snapshot: artifactDigest(canonical),
    identity_matches: identityMatches,
    rows,
    canonical_only: [] as CanonicalMember[],
  };
  if (!identityMatches) return result;

  for (const [target, factIds] of Object.entries(candidate.field_evidence).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const proposed = at(candidate.component_data, target);
    const existing = at(canonical, target);
    const pv =
      target === 'engineering_profile' ? pvReferenceCoverage(proposed, canonical) : undefined;
    rows.push({
      target,
      fact_ids: factIds,
      proposed,
      existing: pv?.existing ?? (existing === undefined ? [] : [{ path: target, value: existing }]),
      status:
        pv?.status ??
        (existing === undefined
          ? 'no_comparable_claim'
          : deterministicNormalizedValuesEqual(proposed, existing)
            ? 'equivalent'
            : 'different'),
    });
  }

  const qualified = Array.isArray(candidate.component_data.qualified_values)
    ? candidate.component_data.qualified_values.filter(isCanonicalQualifiedValue)
    : [];
  const canonicalQualified = (canonical.qualified_values ?? []).filter(isCanonicalQualifiedValue);
  const factsById = new Map(facts.map((fact) => [fact.id, fact]));
  const sourcesById = new Map(sources.map((source) => [source.id, source]));
  const conditional = canonical.conditional_engineering;
  for (const assertion of qualified) {
    const factIds = candidate.qualified_value_evidence?.[assertion.id] ?? [];
    const comparable = canonicalQualified.filter(
      (claim) =>
        claim.target === assertion.target &&
        (deterministicNormalizedValuesEqual(claim.qualifiers, assertion.qualifiers) ||
          (bodyMeasurementScope(claim) && bodyMeasurementScope(assertion))),
    );
    const matchingQualified = comparable.some((claim) =>
      deterministicNormalizedValuesEqual(claim.value, assertion.value),
    );
    let status: ComparisonRow['status'] = matchingQualified
      ? 'equivalent'
      : comparable.length
        ? 'different'
        : 'no_comparable_claim';
    const existing: { path: string; value: unknown }[] = comparable.map((claim) => ({
      path: `qualified_values.${claim.id}`,
      value: claim,
    }));
    if (sameNominalScope(assertion) || bodyMeasurementScope(assertion)) {
      const canonicalValue = at(canonical, assertion.target);
      if (typeof canonicalValue === 'number' && Number.isFinite(canonicalValue)) {
        existing.push({ path: assertion.target, value: canonicalValue });
        status =
          deterministicNormalizedValuesEqual(canonicalValue, assertion.value) &&
          status !== 'different'
            ? 'equivalent'
            : 'different';
      }
    }
    const rating = conditional?.kind === 'battery_bank' && batteryDischargeMeaning(assertion);
    if (
      rating &&
      conditional?.kind === 'battery_bank' &&
      [canonicalName, canonicalOrderCode].includes(identityToken(conditional.model)) &&
      !conditional.hardware_revision
    ) {
      const ref = canonical.source_refs?.find((source) => source.id === conditional.source_ref_id);
      const raw = digest(ref?.source_digest ?? ref?.content_hash);
      const matchingPublication =
        raw &&
        factIds.length > 0 &&
        factIds.every((id) => {
          const fact = factsById.get(id);
          const source = fact && sourcesById.get(fact.source_id);
          return source?.applicability === 'direct_identity' && digest(source.content_hash) === raw;
        });
      if (
        matchingPublication &&
        (rating.basis === 'continuous' || rating.duration_s === conditional.peak_duration_s)
      ) {
        const path = rating.basis === 'continuous' ? 'continuous_discharge_a' : 'peak_discharge_a';
        const value = conditional[path];
        existing.push({ path: `conditional_engineering.${path}`, value });
        status = deterministicNormalizedValuesEqual(value, assertion.value)
          ? 'covered_by_richer_rating'
          : 'different';
      }
    }
    rows.push({
      target: assertion.target,
      assertion_id: assertion.id,
      fact_ids: factIds,
      proposed: assertion,
      existing,
      status,
    });
  }
  // Reviewers need to see gaps even when a candidate lacks a comparable
  // assertion. Keep this structural view out of the candidate and review IDs.
  return { ...result, canonical_only: uncoveredMembers(candidate, canonical, rows) };
}
