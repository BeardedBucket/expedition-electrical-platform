import { describe, expect, it } from 'vitest';
import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type {
  CanonicalQualifiedValue,
  ProductCandidate,
  ProductFact,
  ProductSource,
} from '../src/contracts.js';
import { compareProductionCandidateToCanonical } from '../src/canonical-candidate-comparison.js';

const publication = 'sha256:' + 'a'.repeat(64);
const canonical: ComponentLibraryRecord = {
  id: 'fixture.storage-a',
  manufacturer: 'Fictional Storage',
  model: 'Storage A',
  part_number: 'SA-1',
  category: 'battery',
  verification_status: 'unverified',
  conditional_engineering: {
    kind: 'battery_bank',
    source_ref_id: 'manual-1',
    locator: 'Table 1',
    model: 'Storage A',
    dc_class_v: 24,
    continuous_discharge_a: 120,
    peak_discharge_a: 200,
    peak_duration_s: 60,
    recommended_charge_a: 50,
    max_series: 2,
    max_parallel: 4,
    observations: ['Branches must be matched.'],
  },
  source_refs: [{ id: 'manual-1', source_digest: publication }],
};
const assertion = (
  id: string,
  value: number,
  sourceConditions: string[],
): CanonicalQualifiedValue => ({
  id,
  target: 'electrical.discharge_current_a',
  value,
  qualifiers: {
    kind: 'source_rating',
    rating_basis: 'maximum',
    source_conditions: sourceConditions,
  },
});
const compare = (value: CanonicalQualifiedValue, record = canonical, hash = publication) => {
  const fact: ProductFact = {
    id: 'fact.a',
    source_id: 'source.a',
    field: value.target,
    schema_version: '1.0',
    raw_label: 'Discharge',
    raw_value: value.value,
    normalized_value: value.value,
    qualified_value: value,
    extraction_method: 'other',
    fact_state: 'provisional',
  };
  const source: ProductSource = {
    schema_version: '1.0',
    id: 'source.a',
    uri: 'https://fictional.test/storage',
    source_type: 'manufacturer_manual',
    authority: 'manufacturer_technical',
    applicability: 'direct_identity',
    content_hash: hash,
    publisher: 'Fictional Storage',
    retrieved_at: '2026-12-13T12:00:00Z',
  };
  const candidate: ProductCandidate = {
    schema_version: '1.0',
    id: 'candidate.a',
    identity_status: 'verified',
    review_status: 'pending',
    promotion_status: 'review_required',
    identity: {
      manufacturer: 'Fictional Storage',
      model: 'Storage A',
      manufacturer_part_number: 'SA-1',
    },
    source_ids: [source.id],
    identity_source_ids: [source.id],
    fact_ids: [fact.id],
    field_evidence: {},
    qualified_value_evidence: { [value.id]: [fact.id] },
    component_data: { qualified_values: [value] },
  };
  return compareProductionCandidateToCanonical(candidate, record, [fact], [source]);
};

describe('canonical candidate comparison', () => {
  it('recognizes conditional battery ratings from the exact supporting edition', () => {
    const continuous = assertion('candidate.continuous', 120, [
      'Current ratings',
      'Maximum continuous discharge current',
    ]);
    const peak = assertion('candidate.peak', 200, ['Max discharge peak current amps', '1 minute']);
    expect(compare(continuous).rows[0]).toMatchObject({
      status: 'covered_by_richer_rating',
      existing: [{ path: 'conditional_engineering.continuous_discharge_a', value: 120 }],
    });
    expect(compare(peak).rows[0]).toMatchObject({
      status: 'covered_by_richer_rating',
      existing: [{ path: 'conditional_engineering.peak_discharge_a', value: 200 }],
    });
    expect(compare({ ...continuous, value: 130 }).rows[0]?.status).toBe('different');
    expect(compare(continuous, { ...canonical, part_number: 'SA-2' })).toMatchObject({
      identity_matches: false,
      rows: [],
    });
    expect(compare(continuous, canonical, 'sha256:' + 'b'.repeat(64)).rows[0]?.status).toBe(
      'no_comparable_claim',
    );
    expect(
      compare(assertion('candidate.short', 200, ['Peak discharge', '30 seconds'])).rows[0]?.status,
    ).toBe('no_comparable_claim');
    expect(
      compare(
        assertion('candidate.restricted', 120, [
          'Continuous discharge',
          'Only when forced air cooling is active',
        ]),
      ).rows[0]?.status,
    ).toBe('no_comparable_claim');
  });

  it('compares qualified meanings independently of IDs and preserves distinct bases', () => {
    const proposed = assertion('candidate.peak', 200, ['Peak discharge', '30 seconds']);
    const existing = { ...proposed, id: 'canonical.peak' };
    const record = { ...canonical, qualified_values: [existing] };
    expect(compare(proposed, record).rows[0]?.status).toBe('equivalent');
    expect(
      compare(assertion('candidate.other', 200, ['Peak discharge', '10 seconds']), record).rows[0]
        ?.status,
    ).toBe('no_comparable_claim');
  });
});
