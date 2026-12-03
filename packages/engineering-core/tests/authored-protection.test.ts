import { describe, expect, it } from 'vitest';
import { qualifyEngineeringProperty } from '../src/qualified-engineering-properties.js';
import {
  authoredProtectionPropertyId,
  protectionPublicationObservations,
} from '../src/authored-protection.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type { SourceGroundedDraft, SourceGroundedFact } from '../src/source-grounded-draft.js';

function observation(
  quantity: string,
  unit: string,
  attributes: Partial<SourceGroundedFact> = {},
): SourceGroundedFact {
  return {
    id: 'fixture.' + quantity,
    quantity,
    basis: 'protection',
    mode: 'published test',
    direction: 'none',
    electrical_domain: 'ac',
    original: { value: '100', unit, presentation: 'source_value_reconstruction' },
    normalized: { value: 100, unit },
    normalization: 'identity',
    source_id: 'fixture.publication',
    locator: 'Synthetic rating test row',
    context_digest: 'sha256:' + 'a'.repeat(64),
    conditions: [],
    unresolved_conditions: [],
    disposition: 'retained_source_fact',
    ...attributes,
  };
}

describe('closed protection publication properties', () => {
  it.each([
    ['breaking_capacity', 'A'],
    ['ultimate_breaking_capacity', 'A'],
    ['symmetrical_rms_breaking_capacity', 'A'],
    ['service_breaking_capacity', 'A'],
    ['holder_family_sccr', 'A'],
    ['pre_arcing_i2t', 'A²s'],
    ['total_clearing_i2t', 'A²s'],
  ])('qualifies %s with its own meaning and legacy isolation', (quantity, unit) => {
    const f = observation(quantity!, unit!);
    expect(qualifyEngineeringProperty(f, 'functional-v1')).toMatchObject({
      typed: true,
      contract: { id: 'protection.' + quantity, predicate: null },
    });
    expect(qualifyEngineeringProperty(f).typed).toBe(false);
    expect(
      qualifyEngineeringProperty(
        { ...f, unresolved_conditions: ['Boundary not given'] },
        'functional-v1',
      ).typed,
    ).toBe(false);
  });
  it('keeps a nameplate, family observation and curve references out of fitted envelopes', () => {
    const nominal = observation('nominal_current', 'A', {
      basis: 'nominal',
      electrical_domain: 'none',
    });
    expect(qualifyEngineeringProperty(nominal, 'functional-v1').contract).toMatchObject({
      id: 'protection.nominal_current',
      predicate: null,
    });
    expect(
      qualifyEngineeringProperty({ ...nominal, basis: 'continuous' }, 'functional-v1').typed,
    ).toBe(false);
    expect(
      qualifyEngineeringProperty(observation('time_current_curve', 'text'), 'functional-v1').typed,
    ).toBe(false);
    expect(
      qualifyEngineeringProperty(
        observation('symmetrical_rms_breaking_capacity', 'A', {
          electrical_domain: 'dc',
        }),
        'functional-v1',
      ).typed,
    ).toBe(false);
  });
  it('matches exact product-local interruption contexts and never fills gaps between points', () => {
    const at = (value: number) => [{ key: 'voltage', value, unit: 'V' }];
    const facts = [
      observation('breaking_capacity', 'A', { id: 'fixture.first', conditions: at(110) }),
      observation('breaking_capacity', 'A', { id: 'fixture.second', conditions: at(220) }),
      observation('holder_family_sccr', 'A', {
        unresolved_conditions: ['Requires a specific fitted pairing'],
      }),
    ];
    const ids = facts.map((f) => f.id);
    const draft = {
      product: {
        role_proposal: {
          protection: {
            property_fact_ids: ids,
            interruption_bases: facts
              .slice(0, 2)
              .map((f) => ({ fact_id: f.id, basis: 'ultimate' })),
          },
        },
      },
      facts,
    } as SourceGroundedDraft;
    const record = {
      engineering_profile: {
        source_specification: draft,
        property_bindings: facts.slice(0, 2).map((f) => ({
          fact_id: f.id,
          property_id: authoredProtectionPropertyId(draft, f)!,
        })),
      },
    } as ComponentLibraryRecord;
    const match = (voltage: number, domain: 'ac' | 'dc' = 'ac') =>
      protectionPublicationObservations(
        record,
        'protection.ultimate_breaking_capacity',
        domain,
        at(voltage),
      );
    expect(match(110).map((f) => f.id)).toEqual(['fixture.first']);
    expect(match(220).map((f) => f.id)).toEqual(['fixture.second']);
    expect(match(165)).toEqual([]);
    expect(match(110, 'dc')).toEqual([]);
    expect(authoredProtectionPropertyId(draft, facts[2]!)).toBeUndefined();
  });
});
