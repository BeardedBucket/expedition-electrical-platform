import { describe, it, expect } from 'vitest';
import {
  parseSourceGroundedDraft,
  type SourceGroundedDraft,
} from '../src/source-grounded-draft.js';
import { bindInstalledSourceDrafts } from '../src/installed-source-draft-bridge.js';
import { completeInstalledSystemFixture } from './fixtures/whole-system.js';

// Invented values/hashes test unit and authority boundaries, never product truth.
function fixture() {
  const f = completeInstalledSystemFixture();
  const record = f.catalog.find((r) => r.id === 'fixture.reduce')!;
  const digest = 'sha256:' + 'a'.repeat(64);
  const draft: SourceGroundedDraft = {
    version: 'source-grounded-draft.v2',
    authority: 'codex_prepared_unreviewed',
    product: {
      id: record.id,
      manufacturer: record.manufacturer,
      model: record.model,
      manufacturer_part_number: null,
      hardware_revision: null,
      role_proposal: {
        product_role: 'dc_dc_converter',
        category: 'converter',
        source_fact_ids: ['temperature'],
      },
    },
    intended_use: 'Synthetic thermal range comparison',
    sources: [
      {
        id: 'source',
        url: 'https://example.test/source',
        publisher: record.manufacturer,
        model: record.model,
        retrieved_at: '2026-10-14T00:00:00Z',
        content_digest: digest,
        document_revision: null,
        identity_locator: 'Invented heading',
        rights: 'metadata_and_limited_facts_only',
        redistribution_grant: 'not_established',
      },
    ],
    facts: [
      {
        id: 'temperature',
        quantity: 'ambient_temperature_range',
        basis: 'operating',
        mode: 'all',
        direction: 'none',
        electrical_domain: 'none',
        original: {
          value: '{"min":32,"max":212}',
          unit: 'degF',
          presentation: 'source_value_reconstruction',
          source_literal: '32 to 212 degrees F',
        },
        normalized: { value: { min: 0, max: 100 }, unit: 'degC' },
        normalization: 'fahrenheit_to_celsius',
        source_id: 'source',
        locator: 'Invented thermal row',
        context_digest: digest,
        conditions: [],
        unresolved_conditions: [],
        disposition: 'typed_consumer',
      },
    ],
    holds: ['Human review and installed feasibility remain separate'],
  };
  record.verification_status = 'unverified';
  record.engineering_profile = {
    schema_version: 'engineering-profile.v1',
    component_id: record.id,
    model: record.model,
    manufacturer_revision: null,
    evidence: [],
    source_specification: draft,
  };
  return { ...f, record, draft };
}
describe('v2 source authoring lexical and unit boundaries', () => {
  it('preserves wording and conversion through actual consumer positive, negative and unknown boundaries', () => {
    const f = fixture();
    expect(parseSourceGroundedDraft(f.draft)).toEqual(f.draft);
    const evaluate = (value: number) =>
      bindInstalledSourceDrafts(f.input, f.catalog, {
        version: 'installed-source-draft-scenario.v1',
        uses: [
          {
            instance_id: 'reduce',
            requirements: [
              {
                quantity: 'ambient_temperature_range',
                mode: 'all',
                direction: 'none',
                electrical_domain: 'none',
                unit: 'degC',
                value,
                predicate: 'within_range',
                conditions: [],
              },
            ],
          },
        ],
      }).checks;
    expect(evaluate(0).find((c) => c.quantity === 'ambient_temperature_range')?.status).toBe(
      'ELIGIBLE',
    );
    expect(evaluate(100).find((c) => c.quantity === 'ambient_temperature_range')?.status).toBe(
      'ELIGIBLE',
    );
    expect(evaluate(100.01).find((c) => c.quantity === 'ambient_temperature_range')?.status).toBe(
      'BLOCKED',
    );
    f.draft.facts[0]!.unresolved_conditions = ['Measurement location unknown'];
    expect(evaluate(-1).find((c) => c.quantity === 'ambient_temperature_range')?.status).toBe(
      'UNRESOLVED',
    );
    expect(evaluate(50).some((c) => c.status === 'UNRESOLVED')).toBe(true);
  });
  it('rejects changed conversions, unsupported normalizers, dangling role proof and v1 additions', () => {
    const f = fixture();
    const changed = structuredClone(f.draft);
    changed.facts[0]!.normalized.value = { min: 1, max: 100 };
    expect(() => parseSourceGroundedDraft(changed)).toThrow();
    const openRange = structuredClone(f.draft);
    openRange.facts[0]!.original.value = '{"min":32,"max":212,"unmodeled":1}';
    expect(() => parseSourceGroundedDraft(openRange)).toThrow('Unreproducible Fahrenheit');
    const foreign = structuredClone(f.draft);
    foreign.product.role_proposal!.source_fact_ids = ['foreign'];
    expect(() => parseSourceGroundedDraft(foreign)).toThrow();
    const legacy = structuredClone(f.draft);
    legacy.version = 'source-grounded-draft.v1';
    expect(() => parseSourceGroundedDraft(legacy)).toThrow();
  });
  it('supports explicit dimension conversion without redefining v1 scalar normalization', () => {
    const f = fixture(),
      fact = f.draft.facts[0]!;
    fact.original = {
      value: '{"x":1,"y":2,"z":3}',
      unit: 'in',
      presentation: 'source_value_reconstruction',
      source_literal: '1 x 2 x 3 inches',
    };
    fact.normalized = { value: { x: 25.4, y: 50.8, z: 3 * 25.4 }, unit: 'mm' };
    fact.normalization = 'in_to_mm';
    expect(parseSourceGroundedDraft(f.draft).facts[0]!.original.unit).toBe('in');
    const legacy = structuredClone(f.draft);
    legacy.version = 'source-grounded-draft.v1';
    delete legacy.product.role_proposal;
    delete legacy.facts[0]!.original.source_literal;
    expect(() => parseSourceGroundedDraft(legacy)).toThrow('Unreproducible normalization');
  });
});
