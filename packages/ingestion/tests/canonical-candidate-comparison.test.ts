import { describe, expect, it } from 'vitest';
import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type {
  CanonicalQualifiedValue,
  ProductCandidate,
  ProductFact,
  ProductSource,
} from '../src/contracts.js';
import { compareProductionCandidateToCanonical } from '../src/canonical-candidate-comparison.js';
import { canonicalIdentityCollision } from '../src/promotion.js';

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
const compare = (
  value: CanonicalQualifiedValue,
  record = canonical,
  hash = publication,
  overlay: ProductCandidate['component_data'] = {},
) => {
  const fact: ProductFact = {
    id: 'fact.a',
    source_id: 'source.a',
    field: value.target,
    schema_version: '1.0',
    raw_label: value.target,
    raw_value: value.value,
    normalized_value: value.value,
    qualified_value: value,
    extraction_method: 'other',
    fact_state: 'provisional',
    source_locator: { fragment: 'Terminal diagram, drawing A' },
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
    component_data: { qualified_values: [value], ...overlay },
  };
  return compareProductionCandidateToCanonical(
    candidate,
    record,
    [fact],
    [source],
    overlay.physical_connection_model !== undefined,
  );
};

describe('canonical candidate comparison', () => {
  it('links an exact physical group to its canonical port only for a unique same-source witness', () => {
    const model = (prefix: string, factId: string) => ({
      version: 'physical-connection-model.v1' as const,
      terminals: [
        {
          point_id: prefix + '.positive',
          label: '+',
          conductor: 'positive' as const,
          source_fact_ids: [factId],
        },
        {
          point_id: prefix + '.negative',
          label: '-',
          conductor: 'negative' as const,
          source_fact_ids: [factId],
        },
      ],
      groups: [
        {
          id: prefix + '.pair',
          domain: 'dc' as const,
          port_id: prefix,
          terminal_ids: [prefix + '.positive', prefix + '.negative'],
          source_fact_ids: [factId],
        },
      ],
    });
    const old = {
      ...canonical,
      ports: [{ id: 'old-port', direction: 'bidirectional' as const, domain: 'dc' as const }],
      connection_points: [{ id: 'old-port.positive' }, { id: 'old-port.negative' }],
      physical_connection_model: model('old-port', 'historical.source'),
      source_refs: [
        {
          id: 'manual-1',
          uri: 'https://fictional.test/storage',
          content_hash: publication,
          fact_ids: ['historical.source'],
          locator: 'Terminal diagram, drawing A',
        },
      ],
    };
    const overlay = {
      ports: [{ id: 'revised-port', domain: 'dc', direction: 'bidirectional' }],
      physical_connection_model: model('revised-port', 'fact.a'),
    };
    const value = assertion('rating', 120, []);
    expect(compare(value, old, publication, overlay).physical_relationships).toMatchObject({
      preserved_connection_points: ['old-port.positive', 'old-port.negative'],
      proposed_groups: [
        {
          status: 'exact_edition_correspondence',
          correspondence: {
            port: 'old-port',
            points: [
              { proposed: 'revised-port.positive', canonical: 'old-port.positive' },
              { proposed: 'revised-port.negative', canonical: 'old-port.negative' },
            ],
          },
        },
      ],
    });
    expect(
      compare(value, old, 'sha256:' + 'b'.repeat(64), overlay).physical_relationships,
    ).toMatchObject({ proposed_groups: [{ status: 'unresolved' }] });
  });

  it('targets a legacy canonical identity when the same exact model now has an order code', () => {
    const legacy = { ...canonical, id: 'fictional-storage.storage-a', part_number: undefined };
    const candidate = {
      id: 'fictional-storage.sa-1',
      manufacturer: canonical.manufacturer,
      model: canonical.model,
      part_number: canonical.part_number,
    };
    expect(compare(assertion('a', 120, []), legacy)).toMatchObject({
      identity_matches: true,
      canonical_id: legacy.id,
    });
    expect(canonicalIdentityCollision(candidate, [{ ...legacy, part_number: null }])).toBe(true);
    expect(canonicalIdentityCollision(candidate, [{ ...legacy, part_number: 'SA-2' }])).toBe(false);
  });
  it('reports missing groups and fields by snapshot index through a reordered partial array', () => {
    const retained = [
      {
        id: 'main',
        function: 'battery' as const,
        designation: 'Main',
        notes: 'Existing installation note',
      },
      { id: 'aux', function: 'battery' as const, designation: 'Aux' },
      { function: 'chassis_ground' as const, designation: 'Bond' },
      { function: 'chassis_ground' as const, designation: 'Bond' },
    ];
    const candidate: ProductCandidate = {
      id: 'candidate.a',
      schema_version: '1.0',
      identity_status: 'verified',
      review_status: 'pending',
      promotion_status: 'review_required',
      identity: {
        manufacturer: canonical.manufacturer,
        model: canonical.model,
        manufacturer_part_number: canonical.part_number,
      },
      source_ids: [],
      identity_source_ids: [],
      fact_ids: [],
      field_evidence: { terminals: ['fact.a'] },
      component_data: {
        terminals: [retained[2]!, { id: 'main', function: 'battery', designation: 'Main' }],
      },
    };
    const compared = compareProductionCandidateToCanonical(
      candidate,
      { ...canonical, terminals: retained },
      [],
      [],
    );
    expect(compared.rows[0]?.status).toBe('different');
    expect(compared.canonical_only.filter(({ path }) => path.startsWith('terminals'))).toEqual([
      { path: 'terminals.0.notes', value: retained[0]!.notes },
      { path: 'terminals.1', value: retained[1] },
      { path: 'terminals.3', value: retained[3] },
    ]);
  });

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
    expect(compare(proposed, record).canonical_only.map((member) => member.path)).not.toContain(
      'qualified_values.canonical.peak',
    );
    expect(
      compare(assertion('candidate.other', 200, ['Peak discharge', '10 seconds']), record)
        .canonical_only,
    ).toContainEqual({ path: 'qualified_values.canonical.peak', value: existing });
  });

  it('exposes retained product members omitted by a partial same-product candidate', () => {
    const result = compare(assertion('candidate.continuous', 120, ['Continuous discharge']), {
      ...canonical,
      battery: { nominal_capacity_ah: 100, charge_current: { recommended_a: 50 } },
      weight_kg: null,
    });
    expect(result.canonical_only).toContainEqual({
      path: 'battery',
      value: { nominal_capacity_ah: 100, charge_current: { recommended_a: 50 } },
    });
    expect(result.canonical_only).toContainEqual({
      path: 'conditional_engineering.observations',
      value: ['Branches must be matched.'],
    });
    expect(result.canonical_only.map(({ path }) => path)).not.toContain(
      'conditional_engineering.continuous_discharge_a',
    );
    expect(
      compare(assertion('different', 120, []), { ...canonical, part_number: 'other' }),
    ).toMatchObject({ rows: [], canonical_only: [], identity_matches: false });
  });

  it('compares body dimensions and mass without treating packaging as the product body', () => {
    const mass: CanonicalQualifiedValue = {
      id: 'candidate.mass',
      target: 'weight_kg',
      value: 22,
      qualifiers: { kind: 'source_rating', source_conditions: ['Product body'] },
    };
    const record = { ...canonical, weight_kg: 22, dimensions_mm: { x: 260, y: 180, z: 280 } };
    const width: CanonicalQualifiedValue = {
      ...mass,
      id: 'candidate.width',
      target: 'dimensions_mm.x',
      value: 260,
      qualifiers: { kind: 'source_rating', source_conditions: ['Weights & Dimensions', 'Width'] },
    };
    expect(compare(mass, record).rows[0]).toMatchObject({
      status: 'equivalent',
      existing: [{ path: 'weight_kg', value: 22 }],
    });
    expect(compare(width, record).rows[0]?.status).toBe('equivalent');
    expect(compare({ ...width, value: 261 }, record).rows[0]?.status).toBe('different');
    expect(
      compare(
        { ...mass, qualifiers: { kind: 'source_rating', source_conditions: ['Shipping mass'] } },
        record,
      ).rows[0]?.status,
    ).toBe('no_comparable_claim');
  });

  it('recognizes the same PV reference from the same edition without removing richer evidence', () => {
    const evidence: NonNullable<ComponentLibraryRecord['engineering_profile']>['evidence'][number] =
      {
        id: 'fixture.pv.reference',
        source_url: 'https://fictional.test/pv',
        publisher: 'Fictional Modules',
        model: 'Module One',
        manufacturer_revision: null,
        retrieved_at: '2026-12-13T12:00:00Z',
        locator: 'Specifications',
        source_digest: publication.slice('sha256:'.length),
        statement: 'Reference ratings',
        conditions: [],
        origin: 'source_stated',
        rights: 'metadata_and_limited_facts_only',
      };
    const rated = <U extends string>(value: number, unit: U) => ({
      value,
      unit,
      evidence_ids: [evidence.id],
    });
    const profile: NonNullable<ComponentLibraryRecord['engineering_profile']> = {
      schema_version: 'engineering-profile.v1',
      component_id: 'fixture.panel-one',
      model: 'Module One',
      manufacturer_revision: null,
      evidence: [evidence],
      pv: {
        voc_v: rated(42, 'V'),
        reference_cell_c: rated(25, 'degC'),
        irradiance_w_m2: rated(1000, 'W/m2'),
        spectrum: { value: 'AM1.5g', evidence_ids: [evidence.id] },
      },
    };
    const record: ComponentLibraryRecord = {
      id: profile.component_id,
      manufacturer: 'Fictional Modules',
      model: profile.model,
      category: 'solar_module',
      verification_status: 'unverified',
      engineering_profile: { ...profile, pv: { ...profile.pv, max_system_v: rated(100, 'V') } },
    };
    const current = (proposed: typeof profile) =>
      compareProductionCandidateToCanonical(
        {
          schema_version: '1.0',
          id: 'candidate.pv',
          identity_status: 'verified',
          review_status: 'pending',
          promotion_status: 'review_required',
          identity: { manufacturer: record.manufacturer, model: record.model },
          source_ids: [],
          identity_source_ids: [],
          fact_ids: [],
          field_evidence: { engineering_profile: ['fixture.fact'] },
          component_data: {
            engineering_profile: proposed as unknown as ProductCandidate['component_data'],
          },
        },
        record,
        [],
        [],
      );
    expect(current(profile).rows[0]?.status).toBe('covered_by_richer_rating');
    expect(
      current({ ...profile, pv: { ...profile.pv, reference_cell_c: rated(45, 'degC') } }).rows[0]
        ?.status,
    ).toBe('different');
    expect(
      current({ ...profile, evidence: [{ ...evidence, source_digest: 'f'.repeat(64) }] }).rows[0]
        ?.status,
    ).toBe('different');
  });
});
