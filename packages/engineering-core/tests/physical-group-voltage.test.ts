import { describe, expect, it } from 'vitest';
import { parseSourceGroundedDraft } from '../src/source-grounded-draft.js';
import { prepareFunctionalProduct } from '../src/engineering-functions.js';
import { syntheticFunctionalProduct } from './fixtures/operational-products.js';

// Project-authored manufacturers and geometry statements exercise the same
// authoring contract without giving real sources or test fixtures human review.
function fixture(kind: 'pv_source' | 'battery', direction: 'output' | 'bidirectional') {
  const record = syntheticFunctionalProduct(kind === 'pv_source' ? 'solar' : kind, []);
  const draft = structuredClone(record.engineering_profile!.source_specification!);
  draft.facts.push({
    ...draft.facts[0]!,
    id: 'layout',
    quantity: 'physical_terminal_group',
    normalized: { value: 'Two documented terminals form one physical DC group.', unit: 'text' },
    original: {
      value: 'Two documented terminals form one physical DC group.',
      unit: 'text',
      presentation: 'authored_summary',
    },
    disposition: 'retained_source_fact',
  });
  draft.ports = [
    { id: 'pair', label: 'Documented pair', domain: 'dc', direction, source_fact_ids: ['layout'] },
  ];
  record.engineering_profile!.source_specification = draft;
  return { record, draft };
}

describe('physical grouping with independently unknown voltage', () => {
  it.each([
    ['pv_source', 'output'],
    ['battery', 'bidirectional'],
  ] as const)(
    'retains %s geometry without manufacturing a voltage or authority',
    (kind, direction) => {
      const { record, draft } = fixture(kind, direction);
      expect(parseSourceGroundedDraft(draft)).toEqual(draft);
      const prepared = prepareFunctionalProduct(record);
      expect(prepared.verification_status).toBe('unverified');
      expect(prepared.ports?.[0]).not.toHaveProperty('voltage_v');
      expect(prepared.engineering_profile!.source_specification!.authority).toBe(
        'codex_prepared_unreviewed',
      );
      expect(
        prepared.engineering_profile!.functional_model!.functions[0]!.interfaces[0],
      ).toMatchObject({
        physical_terminal_status: 'source_grouped',
        physical_terminal_group_id: 'pair',
        source_fact_ids: ['layout'],
      });
    },
  );

  it('continues requiring owned evidence when voltage is absent', () => {
    const { draft } = fixture('pv_source', 'output');
    draft.ports![0]!.source_fact_ids = ['absent'];
    expect(() => parseSourceGroundedDraft(draft)).toThrow('Missing source port evidence');
  });

  it('continues rejecting an asserted voltage without its separate source premise', () => {
    const { draft } = fixture('pv_source', 'output');
    draft.ports![0]!.voltage_v = 12;
    expect(() => parseSourceGroundedDraft(draft)).toThrow('Unproven source port voltage/direction');
  });

  it('retains the historical v1 requirement', () => {
    const { draft } = fixture('pv_source', 'output');
    draft.version = 'source-grounded-draft.v1';
    expect(() => parseSourceGroundedDraft(draft)).toThrow('Invalid source-grounded draft schema');
  });
});
