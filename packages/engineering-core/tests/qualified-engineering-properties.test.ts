import { describe, expect, it } from 'vitest';
import {
  canonicalEngineeringTargetDefinitions,
  qualifiedEngineeringProperties,
} from '../src/engineering-property-definitions.js';
import {
  compareEngineeringProperty,
  qualifyEngineeringProperty,
  sourcePropertyContract,
  type EngineeringPropertyRequirement,
} from '../src/qualified-engineering-properties.js';
import { engineeringProfileErrors } from '../src/engineering-profile.js';
import type { SourceGroundedDraft, SourceGroundedFact } from '../src/source-grounded-draft.js';
import {
  bindInstalledSourceDrafts,
  evaluateInstalledSourceDrafts,
  replayInstalledSourceDrafts,
} from '../src/installed-source-draft-bridge.js';
import { completeInstalledSystemFixture } from './fixtures/whole-system.js';

// Entirely invented source facts. The live manufacturer jobs never receive
// synthetic events, altered source literals, corrected bindings or approvals.
function fixture(quantity = 'contact_current', value = 200) {
  const fact: SourceGroundedFact = {
    id: 'rating',
    quantity,
    basis: 'continuous',
    mode: 'closed',
    direction: 'bidirectional',
    electrical_domain: 'dc',
    original: { value: String(value), unit: 'A', presentation: 'source_literal' },
    normalized: { value, unit: 'A' },
    normalization: 'identity',
    source_id: 'source',
    locator: 'Invented rating row',
    context_digest: 'sha256:' + 'a'.repeat(64),
    conditions: [
      { key: 'cable_configuration', value: 'declared conductor assembly', unit: 'text' },
    ],
    unresolved_conditions: [],
    disposition: 'retained_source_fact',
  };
  const draft: SourceGroundedDraft = {
    version: 'source-grounded-draft.v2',
    authority: 'codex_prepared_unreviewed',
    product: {
      id: 'synthetic.switch',
      manufacturer: 'Synthetic',
      model: 'Switch',
      manufacturer_part_number: null,
      hardware_revision: null,
    },
    intended_use: 'Synthetic comparator only',
    sources: [
      {
        id: 'source',
        url: 'https://example.test/source',
        publisher: 'Synthetic',
        model: 'Switch',
        retrieved_at: '2026-10-14T00:00:00Z',
        content_digest: fact.context_digest,
        document_revision: null,
        identity_locator: 'Invented model identity',
        rights: 'metadata_and_limited_facts_only',
        redistribution_grant: 'not_established',
      },
    ],
    facts: [fact],
    holds: ['Human review required'],
  };
  const requirement: EngineeringPropertyRequirement = {
    property_id: 'switch.contact_current_a',
    mode: fact.mode,
    basis: fact.basis,
    direction: fact.direction,
    electrical_domain: fact.electrical_domain,
    unit: 'A',
    predicate: 'at_most',
    value,
    conditions: structuredClone(fact.conditions),
  };
  return { fact, draft, requirement };
}
describe('authoritative condition-qualified engineering properties', () => {
  it('uses an explicit battery ceiling in the installed v2 path without granting permission', () => {
    const { fact, draft, requirement } = fixture('continuous_discharge_current_ceiling', 100);
    const { input, catalog } = completeInstalledSystemFixture();
    const battery = catalog.find(({ id }) => id === 'fixture.battery')!;
    Object.assign(draft.product, {
      id: battery.id,
      manufacturer: battery.manufacturer,
      model: battery.model,
      role_proposal: { product_role: 'battery', category: 'battery', source_fact_ids: [fact.id] },
    });
    Object.assign(draft.sources[0]!, { publisher: battery.manufacturer, model: battery.model });
    Object.assign(fact, {
      basis: 'absolute',
      mode: 'discharge',
      direction: 'output',
      conditions: [],
    });
    Object.assign(requirement, {
      property_id: 'battery.continuous_discharge_current_ceiling_a',
      basis: 'absolute',
      mode: 'discharge',
      direction: 'output',
      value: 101,
      conditions: [{ key: 'duty', unit: 'text', value: 'continuous' }],
    });
    battery.engineering_profile = {
      schema_version: 'engineering-profile.v1',
      component_id: battery.id,
      model: battery.model,
      manufacturer_revision: null,
      evidence: [],
      source_specification: draft,
    };
    const scenario = {
      version: 'installed-source-draft-scenario.v2' as const,
      uses: [],
      property_uses: [{ instance_id: 'battery', requirements: [requirement] }],
    };
    const result = evaluateInstalledSourceDrafts(input, catalog, scenario);
    expect(result.binding.status).toBe('BLOCKED');
    expect(replayInstalledSourceDrafts(result)).toEqual(result);
    requirement.value = 100;
    expect(bindInstalledSourceDrafts(input, catalog, scenario).status).toBe('UNRESOLVED');
    requirement.value = 101;
    requirement.conditions = [];
    expect(bindInstalledSourceDrafts(input, catalog, scenario).status).toBe('UNRESOLVED');
  });

  it('integrates the new contracts with installed evaluation and replay only through explicit v2 opt-in', () => {
    const { draft, requirement } = fixture();
    const f = completeInstalledSystemFixture();
    const record = f.catalog.find((r) => r.id === 'fixture.reduce')!;
    Object.assign(draft.product, {
      id: record.id,
      manufacturer: record.manufacturer,
      model: record.model,
    });
    Object.assign(draft.sources[0]!, { publisher: record.manufacturer, model: record.model });
    record.engineering_profile = {
      schema_version: 'engineering-profile.v1',
      component_id: record.id,
      model: record.model,
      manufacturer_revision: null,
      evidence: [],
      source_specification: draft,
      property_bindings: [{ property_id: requirement.property_id, fact_id: 'rating' }],
    };
    const scenario = {
      version: 'installed-source-draft-scenario.v2' as const,
      uses: [],
      property_uses: [{ instance_id: 'reduce', requirements: [requirement] }],
    };
    const result = evaluateInstalledSourceDrafts(f.input, f.catalog, scenario);
    expect(result.binding.status).toBe('UNRESOLVED');
    expect(
      result.binding.checks.find((c) => c.quantity === requirement.property_id)?.reason,
    ).toContain('SATISFIED');
    expect(replayInstalledSourceDrafts(result)).toEqual(result);
    const no = structuredClone(scenario);
    no.property_uses[0]!.requirements[0]!.value = 201;
    expect(bindInstalledSourceDrafts(f.input, f.catalog, no).status).toBe('BLOCKED');
    expect(() =>
      bindInstalledSourceDrafts(f.input, f.catalog, {
        ...scenario,
        version: 'installed-source-draft-scenario.v1',
      }),
    ).toThrow();
    record.model = 'Conflicting physical model';
    expect(bindInstalledSourceDrafts(f.input, f.catalog, scenario).status).toBe('BLOCKED');
  });
  it('has unique bindings and agrees with canonical target dimensions/units', () => {
    // Published current and power are distinct self-consumption forms. The
    // discriminator must remain unique and omission must abstain, never coerce.
    const quantities = qualifiedEngineeringProperties.flatMap((p) =>
      p.quantities.map((q) => q + '\0' + p.unit),
    );
    expect(new Set(quantities).size).toBe(quantities.length);
    expect(new Set(qualifiedEngineeringProperties.map((p) => p.id)).size).toBe(
      qualifiedEngineeringProperties.length,
    );
    for (const p of qualifiedEngineeringProperties) {
      const scalar = canonicalEngineeringTargetDefinitions[p.id];
      if (scalar) expect({ dimension: p.dimension, unit: p.unit }).toEqual(scalar);
    }
  });
  it('requires exact source units for ambiguous current/power consumption forms', () => {
    expect(sourcePropertyContract('self_consumption', 'W')?.dimension).toBe('power');
    expect(sourcePropertyContract('self_consumption', 'mA')?.dimension).toBe('current');
    expect(sourcePropertyContract('self_consumption')).toBeUndefined();
    expect(sourcePropertyContract('self_consumption', 'VA')).toBeUndefined();
  });
  it.each([200, 350])(
    'compares two conditional contact ratings without granting authority (%s A)',
    (value) => {
      const { draft, requirement } = fixture('contact_current', value);
      expect(compareEngineeringProperty(draft, requirement)).toMatchObject({
        comparison: 'SATISFIED',
        status: 'UNRESOLVED',
      });
      expect(compareEngineeringProperty(draft, { ...requirement, value: value + 1 })).toMatchObject(
        { comparison: 'BLOCKED', status: 'BLOCKED' },
      );
      expect(compareEngineeringProperty(draft, { ...requirement, conditions: [] }).comparison).toBe(
        'UNRESOLVED',
      );
      expect(compareEngineeringProperty(draft, { ...requirement, basis: 'peak' }).comparison).toBe(
        'UNRESOLVED',
      );
      expect(() =>
        compareEngineeringProperty(draft, { ...requirement, predicate: 'at_least' }),
      ).toThrow();
      expect(() => compareEngineeringProperty(draft, { ...requirement, unit: 'VA' })).toThrow();
      draft.facts[0]!.normalized.value = -1;
      expect(compareEngineeringProperty(draft, requirement).comparison).toBe('UNRESOLVED');
    },
  );
  it.each([12, 15])('preserves peak converter duration and model-column holds (%s A)', (value) => {
    const { fact, draft, requirement } = fixture('output_current_peak', value);
    Object.assign(fact, { basis: 'peak', mode: 'conversion', direction: 'output' });
    Object.assign(requirement, {
      property_id: 'electrical.peak_output_current_a',
      basis: 'peak',
      mode: 'conversion',
      direction: 'output',
    });
    expect(qualifyEngineeringProperty(fact).missing).toContain('Peak duration not represented');
    fact.conditions.push({ key: 'duration_s', value: { min: 0, max: 3 }, unit: 's' });
    requirement.conditions.push({ key: 'duration_s', value: 3, unit: 's' });
    expect(compareEngineeringProperty(draft, requirement).comparison).toBe('SATISFIED');
    expect(
      compareEngineeringProperty(draft, {
        ...requirement,
        conditions: requirement.conditions.map((c) =>
          c.key === 'duration_s' ? { ...c, value: 4 } : c,
        ),
      }).comparison,
    ).toBe('UNRESOLVED');
    fact.unresolved_conditions.push('Mixed family model column');
    expect(compareEngineeringProperty(draft, requirement).comparison).toBe('UNRESOLVED');
  });
  it.each([600, 1000])(
    'represents a DC PV system ceiling without AC output substitution (%s V)',
    (value) => {
      const { fact, draft, requirement } = fixture('max_system_voltage', value);
      Object.assign(fact, {
        basis: 'absolute',
        direction: 'none',
        mode: 'all',
        normalized: { value, unit: 'V' },
      });
      Object.assign(requirement, {
        property_id: 'engineering_profile.pv.max_system_v',
        basis: 'absolute',
        direction: 'none',
        mode: 'all',
        unit: 'V',
      });
      expect(compareEngineeringProperty(draft, requirement).comparison).toBe('SATISFIED');
      fact.electrical_domain = 'ac';
      expect(compareEngineeringProperty(draft, requirement).comparison).toBe('UNRESOLVED');
    },
  );
  it('keeps unknown thermometer location, energy, shunt transfer, units and ambiguity out of a limit comparison', () => {
    const { fact } = fixture('operating_temperature_range');
    Object.assign(fact, {
      basis: 'operating',
      normalized: { value: { min: -40, max: 85 }, unit: 'degC' },
    });
    expect(qualifyEngineeringProperty(fact).typed).toBe(false);
    fact.conditions.push({ key: 'measurement_point', value: 'unknown', unit: 'text' });
    expect(qualifyEngineeringProperty(fact).typed).toBe(false);
    expect(
      qualifyEngineeringProperty({
        ...fact,
        quantity: 'energy',
        basis: 'nominal',
        normalized: { value: 2560, unit: 'Wh' },
      }).contract?.id,
    ).toBe('battery.nominal_energy_wh');
    expect(
      qualifyEngineeringProperty({ ...fact, quantity: 'reference_shunt_current' }).contract,
    ).toMatchObject({
      id: 'engineering_profile.instrumentation.shunt.nominal_current_a',
      predicate: null,
    });
    expect(
      qualifyEngineeringProperty({
        ...fact,
        quantity: 'max_system_voltage',
        normalized: { value: 1000, unit: 'degC' },
      }).typed,
    ).toBe(false);
  });
  it('validates actual canonical profile bindings and rejects energy-to-length, foreign and duplicate bindings', () => {
    const { fact, draft } = fixture();
    const profile = {
      schema_version: 'engineering-profile.v1',
      component_id: draft.product.id,
      model: draft.product.model,
      manufacturer_revision: null,
      evidence: [],
      source_specification: draft,
      property_bindings: [{ property_id: 'switch.contact_current_a', fact_id: fact.id }],
    };
    expect(engineeringProfileErrors(profile)).toEqual([]);
    expect(
      engineeringProfileErrors({
        ...profile,
        property_bindings: [{ property_id: 'dimensions_mm', fact_id: fact.id }],
      }),
    ).not.toEqual([]);
    expect(
      engineeringProfileErrors({
        ...profile,
        property_bindings: [{ property_id: 'switch.contact_current_a', fact_id: 'foreign' }],
      }),
    ).not.toEqual([]);
    expect(
      engineeringProfileErrors({
        ...profile,
        property_bindings: [...profile.property_bindings, ...profile.property_bindings],
      }),
    ).not.toEqual([]);
  });
});
