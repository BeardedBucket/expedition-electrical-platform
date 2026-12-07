import { describe, expect, it } from 'vitest';
import { fitAcSystem } from '../src/ac-design-fitting.js';
import { acOperatingFlow, acPointInventory, planAcPoint } from '../src/ac-design-operating.js';
import type { AcArrangement, InstalledAcSystem } from '../src/ac-design-contracts.js';
import { evaluateInstalledAcSystem } from '../src/installed-ac-system.js';
import type { InstalledSystemContext } from '../src/installed-system-context.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type { PassportStatus } from '../src/engineering-passport-contracts.js';
import { acReference, independentlyEnergizedAcReference } from './fixtures/ac-design-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

function fittedFixture(arrangement: AcArrangement, pointIndex = 0, exact = false) {
  const fixture = exact ? independentlyEnergizedAcReference(arrangement) : acReference(arrangement);
  const requirements = fixture.ac!;
  const inverter = fixture.catalog.find(
    (r) => r.ac_equipment?.role === (arrangement === 'combined' ? 'combined' : 'inverter'),
  )!;
  const charger =
    arrangement === 'combined'
      ? inverter
      : fixture.catalog.find((r) => r.ac_equipment?.role === 'charger')!;
  const inverterId = 'ac.' + inverter.ac_equipment!.role;
  const chargerId = 'ac.' + charger.ac_equipment!.role;
  const converterRecords = new Map([
    [inverterId, inverter],
    [chargerId, charger],
  ]);
  const fitted = fitAcSystem(
    fixture,
    arrangement,
    converterRecords,
    (_key, options) => options[0],
  )!;
  const point = acPointInventory(fixture)[pointIndex]!;
  const plan = planAcPoint(
    requirements,
    point,
    24,
    inverter.ac_equipment,
    charger.ac_equipment,
    exact,
  )!;
  const system: InstalledAcSystem = {
    ...fitted,
    point,
    flow: acOperatingFlow(plan, undefined, 0, 0.2),
    hours: 0.2,
  };
  return { fixture, system, inverterId, chargerId };
}

function proof(
  { fixture, system, inverterId, chargerId }: ReturnType<typeof fittedFixture>,
  revise?: (record: ComponentLibraryRecord) => ComponentLibraryRecord,
) {
  const catalog = new Map(fixture.catalog.map((r) => [r.id, revise ? revise(r) : r]));
  const results = new Map<string, PassportStatus>();
  // The AC evaluator's context seam. Full references exercise the actual
  // Phase 3/5/6 handoffs and common DC dispatch with the same fitted inventory.
  const instances = new Map(
    system.equipment.map((e) => [
      e.instance_id,
      { id: e.instance_id, component_id: e.component_id },
    ]),
  );
  const context = {
    topology: {
      ac_system: system,
      bindings: [...new Set([inverterId, chargerId])].map((id) => ({
        id: id + '.dc',
        port_id: 'dc',
        domain_id: 'house',
      })),
      domains: [{ id: 'house', nominal_voltage_v: 24 }],
    },
    request: {
      requirements: {
        house_domain_id: 'house',
        supplies: [
          {
            id: 'ac.coupling.inversion',
            from: 'house',
            to: inverterId + '.dc',
            required_power_w: system.flow.inverter_input_w,
          },
          {
            id: 'ac.coupling.charge',
            from: chargerId + '.dc',
            to: 'house',
            required_power_w: system.flow.charger_output_w,
          },
        ],
      },
    },
    instances,
    assumptions: new Map(fixture.assumptions.map((a) => [a.id, a])),
    componentFor: (id: string) => catalog.get(instances.get(id)!.component_id)!,
    decide: (id: string, status: PassportStatus) => {
      results.set(id, status);
      return status;
    },
    consume: <T>(_: ComponentLibraryRecord, _path: string, value: T) => value,
    derive: () => {},
  } as unknown as InstalledSystemContext;
  evaluateInstalledAcSystem(context);
  return results;
}

function reviseFixture(
  record: ComponentLibraryRecord,
  role: string,
  edit: (record: ComponentLibraryRecord) => ComponentLibraryRecord,
) {
  if (record.ac_equipment?.role !== role) return record;
  const { engineering_verification_history: _, ...value } = record;
  return verifySyntheticRecord(edit(value));
}

describe('installed AC source configuration and protection', () => {
  it.each(['combined', 'separate'] as const)(
    'qualifies the %s AC subgraph across the same terminal inventory',
    (kind) => {
      for (const index of [0, 1, 2, 3]) {
        const result = proof(fittedFixture(kind, index));
        const failed = [...result].filter(([, status]) => status !== 'satisfied');
        expect(failed).toEqual([]);
      }
    },
  );

  it('rejects a swapped neutral and exposes the missing PE path', () => {
    const initial = fittedFixture('combined');
    const edited = {
      ...initial.system,
      leads: initial.system.leads.map((lead) => {
        if (lead.id !== 'ac.branch.ac-fan.output.protective_earth') return lead;
        return { ...lead, to: { ...lead.to, point_id: 'input.ac_neutral' } };
      }),
    };
    const result = proof({ ...initial, system: edited });
    expect(result.get('installed-ac:wire.ac.branch.ac-fan.output.protective_earth')).toBe(
      'blocked',
    );
    expect(result.get('installed-ac:earth')).toBe('blocked');
  });

  it('blocks physically connected external sources even when only one is selected', () => {
    const result = proof(fittedFixture('combined'), (record) =>
      reviseFixture(record, 'selector', (selector) => ({
        ...selector,
        switching: {
          ...selector.switching!,
          configurations: selector.switching!.configurations.map((config) =>
            config.id === 'shore'
              ? {
                  ...config,
                  active_relationship_ids: [
                    ...config.active_relationship_ids,
                    'second.ac_line',
                    'second.ac_neutral',
                  ],
                }
              : config,
          ),
        },
      })),
    );
    expect(result.get('installed-ac:transfer')).toBe('blocked');
    expect(result.get('installed-ac:bond')).toBe('blocked');
  });

  it('blocks an undersized conductor at the exact fitted section', () => {
    const initial = fittedFixture('combined');
    const edited = {
      ...initial.system,
      leads: initial.system.leads.map((lead) =>
        lead.id === 'ac.main-feeder.ac_line'
          ? { ...lead, leg: { ...lead.leg, thermal: { ...lead.leg.thermal!, ampacity_a: 1 } } }
          : lead,
      ),
    };
    const result = proof({ ...initial, system: edited });
    expect(result.get('installed-ac:wire.ac.main-feeder.ac_line')).toBe('blocked');
    expect(result.get('installed-ac:coverage.ac.main-feeder')).toBe('blocked');
  });

  it.each(['combined', 'separate'] as const)(
    'proves the live unselected input and selected service in the %s layout',
    (arrangement) => {
      const initial = fittedFixture(arrangement, 0, true);
      const result = proof(initial);
      expect([...result].filter(([, status]) => status !== 'satisfied')).toEqual([]);
      expect(result.get('installed-ac:coverage.ac.generator.selected.generator')).toBe('satisfied');
      expect(result.has('installed-ac:coverage.ac.main-feeder.generator')).toBe(false);
      expect(result.get('installed-ac:earth')).toBe('satisfied');
      const { fault: _, ...generator } = initial.system.requirements.sources.generator!;
      const altered = {
        ...initial,
        system: {
          ...initial.system,
          requirements: {
            ...initial.system.requirements,
            sources: { ...initial.system.requirements.sources, generator },
          },
        },
      };
      const held = proof(altered);
      expect(held.get('installed-ac:fault.generator')).toBe('unresolved');
      expect(held.get('installed-ac:transfer')).toBe('satisfied');
      const deenergized = proof({
        ...altered,
        system: {
          ...altered.system,
          point: {
            ...altered.system.point,
            available_sources: ['shore'],
          },
          points: [
            ...altered.system.points,
            { ...altered.system.point, available_sources: ['shore'] },
          ],
        },
      });
      expect(deenergized.has('installed-ac:fault.generator')).toBe(false);
      const potentialPoint = {
        source: 'shore' as const,
        active_load_ids: initial.system.point.active_load_ids,
        charge_enabled: true,
      };
      const potential = proof({
        ...altered,
        system: {
          ...altered.system,
          point: potentialPoint,
          points: [...altered.system.points, potentialPoint],
        },
      });
      expect(potential.get('installed-ac:fault.generator')).toBe('unresolved');
    },
  );

  it('detects a source-to-source connection upstream of open service contacts', () => {
    const initial = fittedFixture('combined', 0, true);
    const point = {
      source: 'off' as const,
      available_sources: ['shore', 'generator'] as const,
      active_load_ids: [],
      charge_enabled: false,
    };
    const converter = initial.fixture.catalog.find(
      (r) => r.ac_equipment?.role === 'combined',
    )!.ac_equipment!;
    const plan = planAcPoint(initial.system.requirements, point, 24, converter, converter, true)!;
    const result = proof(
      {
        ...initial,
        system: {
          ...initial.system,
          point,
          points: [...initial.system.points, point],
          flow: acOperatingFlow(plan, undefined, 0, 0.2),
        },
      },
      (record) =>
        reviseFixture(record, 'selector', (selector) => ({
          ...selector,
          conductive_relationships: [
            ...selector.conductive_relationships!,
            {
              id: 'bypass-isolation',
              participants: [
                { kind: 'connection_point', id: 'shore.ac_line' },
                { kind: 'connection_point', id: 'generator.ac_line' },
              ],
            },
          ],
        })),
    );
    expect(result.get('installed-ac:transfer')).toBe('satisfied');
    expect(result.get('installed-ac:isolation.shore.generator')).toBe('blocked');
  });

  it('checks residual sensing, voltage and trip time independently of overcurrent', () => {
    const initial = fittedFixture('combined', 0, true);
    const residual = 'installed-ac:residual.ac.branch-protection.ac-fan';
    const edit = (
      fn: (
        record: NonNullable<ComponentLibraryRecord['ac_equipment']>['residual'],
      ) => NonNullable<ComponentLibraryRecord['ac_equipment']>['residual'],
    ) =>
      proof(initial, (record) =>
        reviseFixture(record, 'protection', (p) => ({
          ...p,
          ac_equipment: {
            ...p.ac_equipment!,
            residual: fn(p.ac_equipment!.residual),
          },
        })),
      );
    expect(
      edit((r) => ({ ...r!, application: { ...r!.application!, maximum_trip_s: 0.07 } })).get(
        residual,
      ),
    ).toBe('blocked');
    expect(
      edit((r) => ({
        ...r!,
        application: { ...r!.application!, neutral_point_id: 'input.protective_earth' },
      })).get(residual),
    ).toBe('blocked');
    expect(
      edit((r) => {
        const { application: _, ...thresholdOnly } = r!;
        return thresholdOnly;
      }).get(residual),
    ).toBe('unresolved');
  });

  it('holds nominally compatible contacts and protectors outside the entire applicable source interval', () => {
    const initial = fittedFixture('combined', 0, true);
    const shore = initial.system.requirements.sources.shore!;
    const voltage_v = { min: 119, max: 121 };
    const frequency_hz = { min: 59.5, max: 60.5 };
    const altered = {
      ...initial,
      system: {
        ...initial.system,
        requirements: {
          ...initial.system.requirements,
          sources: {
            ...initial.system.requirements.sources,
            shore: {
              ...shore,
              voltage_v,
              frequency_hz,
              fault: { ...shore.fault!, working_voltage_v: voltage_v },
            },
          },
        },
      },
    };
    const decisions = proof(altered, (record) => {
      if (record.ac_equipment?.role === 'selector')
        return reviseFixture(record, 'selector', (r) => ({
          ...r,
          ac_equipment: {
            ...r.ac_equipment!,
            contact_operating_ranges: {
              ...r.ac_equipment!.contact_operating_ranges!,
              'first.ac_line': {
                voltage_v: { min: 119.5, max: 120.5 },
                frequency_hz: { min: 59, max: 61 },
                continuous_a: 20,
              },
            },
          },
        }));
      return reviseFixture(record, 'protection', (p) => {
        const spec = p.circuit_protection!;
        if (spec.kind !== 'breaker') throw Error('Expected fixture breaker');
        return {
          ...p,
          circuit_protection: {
            ...spec,
            applications: spec.applications.map((row) => ({
              ...row,
              frequency_hz: { min: 59.9, max: 60.1 },
            })),
          },
        };
      });
    });
    expect(decisions.get('installed-ac:contact-rating.shore.ac.selector.first.ac_line')).toBe(
      'blocked',
    );
    expect(decisions.get('installed-ac:protection.ac.shore-protection.shore')).toBe('blocked');
  });

  it('preserves unresolved source faults and residual evidence independently', () => {
    const initial = fittedFixture('combined');
    const { fault: _, ...shore } = initial.system.requirements.sources.shore!;
    const result = proof(
      {
        ...initial,
        system: {
          ...initial.system,
          requirements: {
            ...initial.system.requirements,
            sources: { ...initial.system.requirements.sources, shore },
          },
        },
      },
      (record) =>
        reviseFixture(record, 'protection', (p) => {
          const { residual: _residual, ...profile } = p.ac_equipment!;
          return { ...p, ac_equipment: profile };
        }),
    );
    expect(result.get('installed-ac:fault')).toBe('unresolved');
    expect(result.get('installed-ac:protection.ac.shore-protection')).toBe('unresolved');
    expect(result.get('installed-ac:residual.ac.branch-protection.ac-fan')).toBe('unresolved');
    expect(result.get('installed-ac:transfer')).toBe('satisfied');
  });
});
