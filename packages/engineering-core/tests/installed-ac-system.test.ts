import { describe, expect, it } from 'vitest';
import { fitAcSystem } from '../src/ac-design-fitting.js';
import { acOperatingFlow, acPointInventory, planAcPoint } from '../src/ac-design-operating.js';
import type { AcArrangement, InstalledAcSystem } from '../src/ac-design-contracts.js';
import { evaluateInstalledAcSystem } from '../src/installed-ac-system.js';
import type { InstalledSystemContext } from '../src/installed-system-context.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type { PassportStatus } from '../src/engineering-passport-contracts.js';
import { acReference } from './fixtures/ac-design-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

function fittedFixture(arrangement: AcArrangement, pointIndex = 0) {
  const fixture = acReference(arrangement);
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
  const plan = planAcPoint(requirements, point, 24, inverter.ac_equipment, charger.ac_equipment)!;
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
