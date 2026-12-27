import { recordProof, type Observation } from '../../../scripts/architecture-proof.js';
import { describe, expect, it } from 'vitest';
import { sameEngineeringValue } from '../src/engineering-value.js';
import {
  parseSourceGroundedDraft,
  type SourceGroundedDraft,
  type SourceGroundedFact,
} from '../src/source-grounded-draft.js';
import {
  compareEngineeringProperty,
  qualifyEngineeringProperty,
  type EngineeringPropertyRequirement,
} from '../src/qualified-engineering-properties.js';
import {
  evaluateInstalledSourceDrafts,
  replayInstalledSourceDrafts,
} from '../src/installed-source-draft-bridge.js';
import {
  evaluateFunctionalDiagnostic,
  functionalCheckStatus,
  prepareFunctionalProduct,
} from '../src/engineering-functions.js';
import { evaluateFunctionalEngineering } from '../src/functional-engineering-evaluation.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { completeInstalledSystemFixture } from './fixtures/whole-system.js';

const range = { min: 10, max: 15 };
const reordered = { max: 15, min: 10 };
const digest = 'sha256:' + 'a'.repeat(64);

// Synthetic independent source rows. Only the first owns the named port.
function draft(second: typeof range): SourceGroundedDraft {
  const row: SourceGroundedFact = {
    id: 'row.a',
    quantity: 'mode_source_voltage_range',
    basis: 'operating',
    mode: 'supply',
    direction: 'output',
    electrical_domain: 'dc',
    original: {
      value: JSON.stringify(range),
      unit: 'V',
      presentation: 'source_value_reconstruction',
    },
    normalized: { value: range, unit: 'V' },
    normalization: 'identity',
    source_id: 'source',
    locator: 'Synthetic table row 1',
    context_digest: digest,
    conditions: [],
    unresolved_conditions: [],
    disposition: 'retained_source_fact',
  };
  return {
    version: 'source-grounded-draft.v2',
    authority: 'codex_prepared_unreviewed',
    product: {
      id: 'test.unit',
      manufacturer: 'Synthetic',
      model: 'EX-42',
      manufacturer_part_number: null,
      hardware_revision: null,
    },
    intended_use: 'Synthetic comparator only',
    sources: [
      {
        id: 'source',
        url: 'https://example.test/source',
        publisher: 'Synthetic',
        model: 'EX-42',
        retrieved_at: '2026-10-14T00:00:00Z',
        content_digest: digest,
        document_revision: null,
        identity_locator: 'Invented model identity',
        rights: 'metadata_and_limited_facts_only',
        redistribution_grant: 'not_established',
      },
    ],
    facts: [
      row,
      {
        ...row,
        id: 'row.b',
        locator: 'Synthetic table row 2',
        normalized: { value: second, unit: 'V' },
        original: { ...row.original, value: JSON.stringify(second) },
      },
    ],
    ports: [
      {
        id: 'source',
        label: 'DC supply',
        domain: 'dc',
        direction: 'output',
        voltage_v: second,
        source_fact_ids: [row.id],
      },
    ],
    holds: ['Human review required'],
  };
}
const requirement = (value: number): EngineeringPropertyRequirement => ({
  property_id: 'mode.source_voltage_range_v',
  mode: 'supply',
  basis: 'operating',
  direction: 'output',
  electrical_domain: 'dc',
  unit: 'V',
  value,
  predicate: 'within_range',
  conditions: [],
});

describe('semantic engineering values and independent source boundaries', () => {
  it('retains object axes, sequence positions, type, units and exact magnitudes', () => {
    const first = { value: range, unit: 'V' };
    const second = { unit: 'V', value: reordered };
    expect(sameEngineeringValue([first, 2], [second, 2])).toBe(true);
    expect(sameEngineeringValue([first, 2], [2, second])).toBe(false);
    expect(sameEngineeringValue(first, { ...second, unit: 'mV' })).toBe(false);
    expect(sameEngineeringValue(first, { ...second, extra: 'condition' })).toBe(false);
    expect(sameEngineeringValue(range, { max: '15', min: 10 })).toBe(false);
    expect(sameEngineeringValue(range, { max: 15.0000001, min: 10 })).toBe(false);
    expect(sameEngineeringValue({ x: 1, y: 2, z: 3 }, { z: 3, x: 1, y: 2 })).toBe(true);
    expect(sameEngineeringValue({ x: 1, y: 2, z: 3 }, { z: 3, x: 2, y: 1 })).toBe(false);
    expect(sameEngineeringValue(null, Number.NaN)).toBe(false);
  });
  it('reproduces the 12 V and 16 V controls without rewriting source text or erasing competing values [equality]', ({
    task,
  }) => {
    const proof: Observation[] = [];
    for (const second of [range, reordered]) {
      const raw = draft(second);
      const snapshot = JSON.stringify(raw);
      const parsed = parseSourceGroundedDraft(raw);
      expect(parsed.facts).toHaveLength(2);
      expect(parsed.facts.every((f) => qualifyEngineeringProperty(f).typed)).toBe(true);
      const results = [12, 16].map((v) => compareEngineeringProperty(parsed, requirement(v)));
      for (const [i, r] of results.entries()) {
        const v = [12, 16][i]!;
        proof.push({
          scenario: (second === range ? 'forward' : 'reversed') + '/' + v,
          id: requirement(v).property_id,
          result: [r.comparison, r.status],
          draft: parsed,
          evidence: [...r.fact_ids],
        });
      }
      expect(results.map((r) => r.comparison)).toEqual(['SATISFIED', 'BLOCKED']);
      expect(results.map((r) => r.status)).toEqual(['UNRESOLVED', 'BLOCKED']);
      expect(results.every((r) => r.fact_ids.join(',') === 'row.a,row.b')).toBe(true);
      expect(JSON.stringify(parsed)).toBe(snapshot);
      expect(JSON.stringify(raw)).toBe(snapshot);
    }
    recordProof(task, 'equality', proof);
    const changed = draft({ min: 10, max: 14 });
    expect(() => parseSourceGroundedDraft(changed)).toThrow(
      'Unproven source port voltage/direction',
    );
    expect(
      [12, 16].map((v) => compareEngineeringProperty(changed, requirement(v)).comparison),
    ).toEqual(['UNRESOLVED', 'UNRESOLVED']);
    const held = draft(reordered);
    held.facts[0]!.conditions.push({ key: 'ambient_temperature_c', unit: 'degC', value: 25 });
    expect(() => parseSourceGroundedDraft(held)).toThrow('Unproven source port voltage/direction');
    const foreign = draft(reordered);
    foreign.facts[1]!.context_digest = 'sha256:' + 'b'.repeat(64);
    expect(() => parseSourceGroundedDraft(foreign)).toThrow(/digest/);
  });
  it('normalizes equivalent current units and keeps applicability and withdrawal local to the contact', () => {
    const source = draft(reordered);
    const contact: SourceGroundedFact = {
      ...source.facts[0]!,
      id: 'contact',
      quantity: 'contact_current',
      basis: 'continuous',
      mode: 'closed',
      direction: 'bidirectional',
      original: { value: '125', unit: 'mA', presentation: 'source_literal' },
      normalization: 'ma_to_a',
      normalized: { unit: 'A', value: 0.125 },
      locator: 'Synthetic contact row',
      conditions: [{ key: 'ambient_temperature_c', value: 25, unit: 'degC' }],
    };
    source.facts.push(contact);
    const request: EngineeringPropertyRequirement = {
      property_id: 'switch.contact_current_a',
      mode: 'closed',
      basis: 'continuous',
      direction: 'bidirectional',
      electrical_domain: 'dc',
      unit: 'A',
      value: 0.125,
      predicate: 'at_most',
      conditions: [{ key: 'ambient_temperature_c', value: 25, unit: 'degC' }],
    };
    const voltage = compareEngineeringProperty(parseSourceGroundedDraft(source), requirement(12));
    const check = (d: SourceGroundedDraft, use = request) => {
      const parsed = parseSourceGroundedDraft(d);
      expect(compareEngineeringProperty(parsed, requirement(12))).toEqual(voltage);
      return compareEngineeringProperty(parsed, use);
    };
    const baseline = check(source);
    expect(baseline).toMatchObject({
      comparison: 'SATISFIED',
      fact_ids: ['contact'],
      status: 'UNRESOLVED',
    });
    const amps = structuredClone(source);
    amps.facts[2]!.original = { value: '0.1250', unit: 'A', presentation: 'source_literal' };
    amps.facts[2]!.normalization = 'identity';
    expect(check(amps)).toEqual(baseline);
    expect(check(amps, { ...request, value: 0.126 }).comparison).toBe('BLOCKED');
    amps.facts[2]!.original.unit = 'mA';
    expect(() => parseSourceGroundedDraft(amps)).toThrow(/unit/);
    for (const changed of [
      { ...request, conditions: [] },
      { ...request, conditions: [{ key: 'ambient_temperature_c', value: 26, unit: 'degC' }] },
      { ...request, direction: 'input' as const },
      { ...request, mode: 'open' },
      { ...request, basis: 'peak' as const },
    ])
      expect(check(source, changed)).toMatchObject({ comparison: 'UNRESOLVED', fact_ids: [] });
    source.facts.pop();
    expect(check(source)).toMatchObject({ comparison: 'UNRESOLVED', fact_ids: [] });
    source.facts.push({ ...contact, basis: 'rated' });
    expect(check(source)).toMatchObject({ comparison: 'UNRESOLVED', fact_ids: [] });
    source.facts[2] = contact;
    expect(check(source)).toEqual(baseline);
    const sibling = structuredClone(source);
    sibling.sources[0]!.model = 'EX-43';
    expect(() => parseSourceGroundedDraft(sibling)).toThrow(/Foreign source/);
  });
  it('projects one functional envelope with both source IDs and withholds a common envelope on a changed endpoint', () => {
    const project = (second: typeof range) => {
      const d = draft(second);
      d.product.id = 'synthetic.monitor';
      delete d.ports;
      for (const row of d.facts)
        Object.assign(row, {
          quantity: 'input_voltage_range',
          mode: 'all',
          direction: 'input',
          disposition: 'typed_consumer',
        });
      d.facts.push({
        ...d.facts[0]!,
        id: 'function',
        quantity: 'supported_function',
        basis: 'descriptive',
        direction: 'none',
        electrical_domain: 'none',
        original: { value: 'monitor', unit: 'text', presentation: 'source_literal' },
        normalized: { value: 'monitor', unit: 'text' },
      });
      return prepareFunctionalProduct({
        id: d.product.id,
        manufacturer: d.product.manufacturer,
        model: d.product.model,
        category: 'test',
        verification_status: 'unverified',
        source_refs: [{ id: 'source', url: d.sources[0]!.url }],
        engineering_profile: {
          schema_version: 'engineering-profile.v1',
          component_id: d.product.id,
          model: d.product.model,
          manufacturer_revision: null,
          evidence: [],
          source_specification: d,
        },
      });
    };
    const record = project(reordered);
    expect(record.ports?.find((p) => p.direction === 'input')?.voltage_v).toEqual(range);
    expect(
      project({ min: 10, max: 14 }).ports?.find((p) => p.direction === 'input')?.voltage_v,
    ).toBeUndefined();
    const run = (input_voltage_v: number) =>
      evaluateFunctionalDiagnostic(
        {
          version: 'functional-engineering.v2',
          uses: [
            {
              id: 'supply',
              instance_id: 'unit',
              function_id: 'function.monitor',
              conditions: [],
              input_voltage_v,
            },
          ],
        },
        [{ id: 'unit', component_id: record.id }],
        [record],
      ).checks.find((c) => c.id === 'supply.input_voltage');
    expect(run(12)?.truth).toBe('YES');
    expect(run(16)?.truth).toBe('NO');
    expect(run(12)?.authority?.source_fact_ids).toEqual(expect.arrayContaining(['row.a', 'row.b']));
    // A source presentation change can leave both normalized endpoints
    // intact while invalidating the exact synthetic verification snapshot.
    const status = (component: typeof record) => {
      const result = evaluateFunctionalEngineering(
        {
          version: 'functional-engineering.v2',
          uses: [
            {
              id: 'supply',
              instance_id: 'unit',
              function_id: 'function.monitor',
              conditions: [],
              input_voltage_v: 12,
            },
          ],
        },
        [{ id: 'unit', component_id: component.id }],
        [component],
      );
      const check = result.checks.find((c) => c.id === 'supply.input_voltage')!;
      return functionalCheckStatus(check, result.version);
    };
    const verified = verifySyntheticRecord({ ...record, verification_status: 'verified' as const });
    expect(status(record)).toBe('unresolved');
    expect(status(verified)).toBe('satisfied');
    const reorderedKeys = structuredClone(verified);
    const first = reorderedKeys.engineering_profile!.source_specification!.facts[0]!;
    first.normalized.value = reordered;
    expect(status(reorderedKeys)).toBe('satisfied');
    first.original.value = JSON.stringify(reordered);
    expect(status(reorderedKeys)).toBe('unresolved');
    first.original.value = JSON.stringify(range);
    expect(status(reorderedKeys)).toBe('satisfied');
  });
  it('preserves installed authority and exact replay while property checks consume both rows', () => {
    const { input, catalog } = completeInstalledSystemFixture();
    const record = catalog.find((r) => r.id === 'fixture.reduce')!;
    const d = draft(reordered);
    Object.assign(d.product, {
      id: record.id,
      manufacturer: record.manufacturer,
      model: record.model,
    });
    Object.assign(d.sources[0]!, { model: record.model, publisher: record.manufacturer });
    catalog[catalog.indexOf(record)] = {
      ...record,
      engineering_profile: {
        schema_version: 'engineering-profile.v1',
        component_id: record.id,
        model: record.model,
        manufacturer_revision: null,
        evidence: [],
        source_specification: d,
        property_bindings: d.facts.map((f) => ({
          property_id: requirement(12).property_id,
          fact_id: f.id,
        })),
      },
    };
    const result = evaluateInstalledSourceDrafts(input, catalog, {
      version: 'installed-source-draft-scenario.v2',
      uses: [],
      property_uses: [{ instance_id: 'reduce', requirements: [requirement(12), requirement(16)] }],
    });
    expect(result.binding.checks.map((c) => c.status)).toEqual(['UNRESOLVED', 'BLOCKED']);
    expect(result.binding.checks[0]?.reason).toContain('SATISFIED');
    expect(result.binding.checks.every((c) => c.fact_ids.join(',') === 'row.a,row.b')).toBe(true);
    expect(replayInstalledSourceDrafts(result)).toEqual(result);
    const stale = structuredClone(result);
    stale.binding.checks[0]!.fact_ids.pop();
    expect(() => replayInstalledSourceDrafts(stale)).toThrow('replay mismatch');
  });
});

describe('structured source scope', () => {
  it('round trips general rated observations without promoting continuous, port or legacy authority', () => {
    const observed = draft(reordered);
    const row = observed.facts[0]!;
    row.basis = 'rated';
    expect(() => parseSourceGroundedDraft(observed)).toThrow(/port voltage/);
    delete observed.ports;
    expect(parseSourceGroundedDraft(observed)).toEqual(observed);
    expect(qualifyEngineeringProperty(row, 'functional-v1').typed).toBe(false);
    expect(() =>
      parseSourceGroundedDraft({ ...observed, version: 'source-grounded-draft.v1' }),
    ).toThrow();
    expect(qualifyEngineeringProperty(observed.facts[1]!, 'functional-v1').typed).toBe(true);
  });
  it('isolates historical notes, structured reasons and free explanations', () => {
    const prior =
      'Nominal transfer is not independently sourced measurement maximum, circuit ampacity or battery limit';
    const f: SourceGroundedFact = {
      ...draft(range).facts[0]!,
      quantity: 'reference_shunt_current',
      basis: 'nominal',
      mode: 'all',
      direction: 'none',
      electrical_domain: 'none',
      normalized: { unit: 'A', value: 500 },
      unresolved_conditions: [prior],
      disposition: 'evidence_ambiguity',
    };
    const accepted = () => qualifyEngineeringProperty(f, 'functional-v1').typed;
    expect(accepted()).toBe(true);
    expect(qualifyEngineeringProperty(f).typed).toBe(false);
    f.unresolved_conditions = [prior + '.'];
    expect(accepted()).toBe(true);
    f.unresolved_conditions = ['Per another model'];
    expect(accepted()).toBe(false);
    f.scope = {
      version: 'source-scope.v1',
      use: 'nominal_reference',
      explanations: [prior],
      restrictions: [],
    };
    f.unresolved_conditions = [];
    expect(accepted()).toBe(false);
    f.disposition = 'typed_consumer';
    for (const text of [prior, prior + '.', 'A different explanatory caption']) {
      f.scope.explanations = [text];
      expect(accepted()).toBe(true);
    }
    for (const reason of [
      'unresolved_duty',
      'model_conflict',
      'source_conflict',
      'missing_condition',
      'ambiguous_scope',
      'unsupported_use',
    ] as const) {
      f.scope.restrictions = [{ reason, detail: 'A human decision is needed.' }];
      expect(accepted()).toBe(false);
    }
    f.scope.restrictions = [];
    f.scope.use = 'nominal_clipping_power';
    expect(accepted()).toBe(false);
    f.scope.use = 'nominal_reference';
    f.unresolved_conditions = [prior];
    expect(accepted()).toBe(false);
  });
});
