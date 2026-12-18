import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  projectAuthoredComponent,
  projectAuthoredFunctionalComponent,
} from '../src/authored-component-projection.js';
import { parseSourceGroundedDraft } from '@expedition/engineering-core/source-grounded-draft';
import { validateComponentLibraryRecord } from '@expedition/engineering-core';

// Genuine limited-fact authored proposals, not independently verified records.
// The expectations below are pinned independently of the projection; cited
// original bytes remain private and are checked in the explicit genuine run.
const draft = (id: string) =>
  parseSourceGroundedDraft(
    JSON.parse(readFileSync(`data/ingestion/engineering-wave2/authored-drafts/${id}.json`, 'utf8')),
  );
describe('actual authored component exports', () => {
  it('new opt-in projection adds backend-owned functions without changing historical exports or source facts', () => {
    const d = {
      version: 'source-grounded-draft.v2',
      authority: 'codex_prepared_unreviewed',
      product: {
        id: 'fixture.converter',
        manufacturer: 'Project fixture',
        model: 'Synthetic converter',
        manufacturer_part_number: null,
        hardware_revision: null,
      },
      intended_use: 'Synthetic projection regression',
      sources: [
        {
          id: 'fixture',
          url: 'https://example.com/fixture',
          publisher: 'Project fixture',
          retrieved_at: '2026-10-18T00:00:00Z',
          content_digest: 'sha256:' + 'a'.repeat(64),
          document_revision: null,
          model: 'Synthetic converter',
          identity_locator: 'Project fixture',
          rights: 'metadata_and_limited_facts_only',
          redistribution_grant: 'not_established',
        },
      ],
      facts: [
        {
          id: 'fixture.role',
          quantity: 'supported_function',
          basis: 'descriptive',
          mode: 'all',
          direction: 'none',
          electrical_domain: 'none',
          original: { value: 'converter', unit: 'text', presentation: 'authored_summary' },
          normalized: { value: 'converter', unit: 'text' },
          normalization: 'identity',
          source_id: 'fixture',
          locator: 'Project fixture',
          context_digest: 'sha256:' + 'a'.repeat(64),
          conditions: [],
          unresolved_conditions: [],
          disposition: 'retained_source_fact',
        },
      ],
      holds: [],
    };
    const before = JSON.stringify(d),
      legacy = projectAuthoredComponent(d),
      functional = projectAuthoredFunctionalComponent(d);
    expect(legacy.engineering_profile!.functional_model).toBeUndefined();
    expect(functional.engineering_profile!.functional_model!.functions[0]!.kind).toBe(
      'dc_converter',
    );
    expect(functional.engineering_profile!.source_specification).toEqual(d);
    expect(functional.verification_status).toBe('unverified');
    expect(validateComponentLibraryRecord(functional).ok).toBe(true);
    expect(JSON.stringify(d)).toBe(before);
    expect(projectAuthoredComponent(d)).toEqual(legacy);
  });
  it('rejects a forged literal phase before projecting AC semantics', () => {
    const d = draft('p15'),
      fact = d.facts.find((f) => f.quantity === 'ac_phase')!;
    fact.original = { value: 'single_phase', unit: 'text', presentation: 'source_literal' };
    fact.normalized = { value: 'single_phase', unit: 'text' };
    expect(projectAuthoredComponent(d).verification_status).toBe('unverified');
    fact.original.value = 'three_phase';
    expect(() => projectAuthoredComponent(d)).toThrow();
  });
  it('rejects a foreign manufacturer on a component even when profile model/id match', () => {
    const r = { ...projectAuthoredComponent(draft('p22')), manufacturer: 'Foreign' };
    expect(validateComponentLibraryRecord(r).ok).toBe(false);
  });
  it.each(['p25', 'p26', 'p07', 'p22', 'p23', 'p24', 'p10', 'p15'])(
    'round trips %s without authority or qualifier loss',
    (id) => {
      const d = draft(id),
        r = projectAuthoredComponent(d);
      expect(validateComponentLibraryRecord(r).ok).toBe(true);
      expect(r.verification_status).toBe('unverified');
      expect(r.engineering_profile!.source_specification).toEqual(d);
      expect(r.engineering_profile!.evidence.every((e) => e.origin === 'source_stated')).toBe(true);
    },
  );
  it('keeps independent B/C input columns and real terminal labels', () => {
    const b = projectAuthoredComponent(draft('p22')),
      c = projectAuthoredComponent(draft('p23'));
    expect(b.ports![0]!.voltage_v).toEqual({ min: 16.8, max: 33.6 });
    expect(c.ports![0]!.voltage_v).toEqual({ min: 33.6, max: 67.2 });
    expect(b.ports![0]!.notes).toContain('TB1');
    expect(b.power_paths![0]!.from_port).toBe(b.ports![0]!.id);
  });
  it('does not invent beta Vmp or coefficient domains', () => {
    const p = projectAuthoredComponent(draft('p25')).engineering_profile!.pv!;
    expect(p.voc_v!.value).toBe(24.34);
    expect(p.coefficients!.voc!.value).toBe(-0.36);
    expect(p.coefficients!.vmp).toBeUndefined();
    expect(p.coefficients!.voc!.cell_domain_c).toBeUndefined();
    expect(projectAuthoredComponent(draft('p26')).engineering_profile!.pv!.voc_v!.value).toBe(
      48.68,
    );
  });
  it('does not convert reference transfer to ampacity or guess accuracy basis', () => {
    const p = projectAuthoredComponent(draft('p10')).engineering_profile!.instrumentation!;
    expect(p.shunt!.nominal_current_a).toBe(500);
    expect(p.shunt!.nominal_drop_mv).toBe(50);
    expect(p.shunt!.max_measurement_current_a).toBeUndefined();
    expect(p.accuracy![0]!.basis).toBe('unknown');
    expect(p.accuracy![0]!.required_shunt_drop_mv).toBeUndefined();
  });
  it('preserves VA and W disagreement and heater applicability', () => {
    const s = draft('p15');
    expect(s.facts.find((f) => f.quantity === 'output_apparent_power')!.normalized).toEqual({
      value: 2200,
      unit: 'VA',
    });
    expect(
      s.facts.some((f) => f.quantity === 'output_power' && f.disposition === 'evidence_ambiguity'),
    ).toBe(true);
    expect(
      projectAuthoredComponent(draft('p24')).engineering_profile!.battery_operating!.charge_range!
        .prerequisite,
    ).toBe('after_heating');
  });

  it('projects independent bank counts and body mass with source holds intact', () => {
    const d = draft('p24');
    d.facts = d.facts.filter(
      (fact) =>
        !['battery_cell_charge_range', 'mass', 'recommended_charge_current'].includes(
          fact.quantity,
        ),
    );
    const series = d.facts.find((fact) => fact.quantity === 'series_count_max')!;
    const parallel = d.facts.find((fact) => fact.quantity === 'parallel_count_max')!;
    parallel.basis = 'absolute';
    d.facts.push(
      {
        ...series,
        id: 'fixture.mass',
        quantity: 'mass',
        basis: 'body',
        mode: 'all',
        original: { value: '12', unit: 'kg', presentation: 'source_literal' },
        normalized: { value: 12, unit: 'kg' },
        conditions: [],
        unresolved_conditions: [],
      },
      {
        ...series,
        id: 'fixture.guidance',
        quantity: 'recommended_charge_current',
        basis: 'recommended',
        mode: 'charge',
        direction: 'input',
        electrical_domain: 'dc',
        original: { value: '25', unit: 'A', presentation: 'source_literal' },
        normalized: { value: 25, unit: 'A' },
        conditions: [],
        unresolved_conditions: [],
      },
    );

    const historical = projectAuthoredComponent(d);
    const updated = projectAuthoredComponent(d, 'independent-battery-members');
    expect(historical.engineering_profile?.battery_operating).toBeUndefined();
    expect(updated.engineering_profile?.battery_operating).toEqual({
      version: 'battery-operating.v1',
      series_permission: {
        max_count: 2,
        requires_matched_bank: true,
        evidence_ids: [series.id],
        unmodeled_conditions: series.unresolved_conditions,
      },
    });
    expect(updated.weight_kg).toBe(12);
    const battery = projectAuthoredComponent(
      {
        ...d,
        version: 'source-grounded-draft.v2',
        product: {
          ...d.product,
          role_proposal: {
            product_role: 'battery',
            category: 'battery',
            source_fact_ids: [series.id],
          },
        },
      },
      'independent-battery-members',
    ).battery;
    expect(battery?.charge_current).toEqual({ recommended_a: 25 });
    expect(updated.verification_status).toBe('unverified');
  });
});
