import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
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

  // Three publications pass through independent capture, review, write and
  // content verification before the same fitted residual path is evaluated.
  it('applies ordinary residual-contact carry independently of the published trip test', async () => {
    const initial = fittedFixture('combined', 0, true);
    const owner = initial.fixture.catalog.find(
      ({ ac_equipment }) => ac_equipment?.role === 'protection',
    )!;
    const residualId = 'installed-ac:residual.ac.branch-protection.ac-fan';
    const source = (ambient: number, trip: string): [string, string][] => [
      ['AC bidirectional port input', '112 to 126 VAC'],
      ['AC bidirectional port output', '112 to 126 VAC'],
      ['Circuit breaker protect: protected relationship', 'through.ac_line'],
      ...[
        ['operating ambient', '0 to 40 °C'],
        ['standard', 'Fictional Ibis evaluated AC application'],
        ['application use', 'Primary'],
        ['working voltage', '150 VAC'],
        ['continuous current', '20 A'],
        ['feed direction', 'Line to load'],
        ['line port', 'input'],
        ['series poles', '1'],
        ['phases', '1'],
        ['frequency', '59 to 61 Hz'],
        ['interruption prospective current', '50 to 800 A'],
        ['interruption voltage', '118 to 122 VAC'],
        ['interruption power factor', '0.4 to 0.95 PF'],
        ['interruption test basis', 'Published RMS power-factor test'],
        ['total clearing prospective current', '50 to 750 A'],
        ['total clearing voltage', '118 to 122 VAC'],
        ['total clearing power factor', '0.45 to 0.9 PF'],
        ['total clearing test basis', 'Published RMS power-factor test'],
        ['total clearing maximum time', '0.03 s'],
        ['total clearing maximum integral', '90 A²s'],
      ].map(
        ([name, value]) => ['AC breaker application branch: ' + name, value] as [string, string],
      ),
      ...[
        ['equipment role', 'protection'],
        ['input port', 'input'],
        ['output port', 'output'],
        ['voltage range', '112 to 126 VAC'],
        ['frequency range', '59 to 61 Hz'],
        ['ambient temperature', '0 to 40 °C'],
        ['waveform', 'Sinusoidal'],
        ['continuous real power', '2400 W'],
        ['continuous apparent power', '2400 VA'],
        ['continuous RMS current', '20 A'],
      ].map(([name, value]) => ['Single-phase AC service: ' + name, value] as [string, string]),
      ...(
        [
          ['ac_line', 'Line'],
          ['ac_neutral', 'Neutral'],
          ['protective_earth', 'Protective earth'],
        ] as const
      ).flatMap(([conductor, label]): [string, string][] => [
        [
          `Conductive contact through.${conductor}`,
          `Connection point input.${conductor} to connection point output.${conductor}`,
        ],
        [
          `AC contact through.${conductor}: operating limits`,
          '112 to 126 VAC; 59 to 61 Hz; 20 A RMS',
        ],
        ...['input', 'output'].flatMap((port): [string, string][] => [
          [`Connection point ${port}.${conductor} on port ${port}`, 'Field conductor terminal'],
          [`Terminal ${port}.${conductor}: conductor role`, label],
          [`Connection point ${port}.${conductor} tightening torque`, '1 to 2 N·m'],
          [
            `Terminal ${port}.${conductor}: continuous AC current at ambient`,
            '20 A RMS at 0 to 40 °C',
          ],
        ]),
      ]),
      ...[
        ['opened line contact', 'through.ac_line'],
        ['opened neutral contact', 'through.ac_neutral'],
        ['sensed line terminal', 'input.ac_line'],
        ['sensed neutral terminal', 'input.ac_neutral'],
        ['operating voltage', '112 to 126 VAC'],
        ['operating frequency', '59 to 61 Hz'],
        ['continuous current', '20 A RMS; ambient 0 to ' + ambient + ' °C'],
        ['maximum trip current', '12 mA'],
        ['test current window', '12 to 40 mA'],
        ['maximum trip time', trip],
        ['sensor wiring', 'Differential line and neutral'],
        ['test waveform', 'Sinusoidal AC'],
      ].map(
        ([name, value]) =>
          ['AC differential protection line 1: ' + name, value] as [string, string],
      ),
    ];
    const root = await mkdtemp(join(tmpdir(), 'ordinary-ac-residual-'));
    const admit = async (name: string, maximum: number, trip: string) => {
      const destination = join(root, name);
      await mkdir(destination);
      return admitTestProduct(
        await prepareHtmlProduct(
          'Ibis Residual Contact',
          'IRC-20',
          source(maximum, trip),
          'Fictional Ibis Switchgear',
        ),
        destination,
        {
          approved_fields: [
            'ports',
            'connection_points',
            'physical_connection_model',
            'conductive_relationships',
            'ac_equipment',
            'protection',
            'circuit_protection',
          ],
          category: 'breaker',
          product_role: 'breaker',
        },
      );
    };
    try {
      const ordinary = await admit('in-scope', 40, '0.05 s');
      const restricted = await admit('outside', 10, '0.05 s');
      const slow = await admit('adverse', 10, '0.07 s');
      expect(ordinary.verified.ac_equipment?.residual?.application?.continuous_conditions).toEqual({
        ambient_c: { min: 0, max: 40 },
      });
      const evaluate = (record: ComponentLibraryRecord) =>
        Object.fromEntries(
          proof({
            ...initial,
            fixture: {
              ...initial.fixture,
              catalog: initial.fixture.catalog.map((item) =>
                item.id === owner.id ? record : item,
              ),
            },
            system: {
              ...initial.system,
              equipment: initial.system.equipment.map((item) =>
                item.component_id === owner.id ? { ...item, component_id: record.id } : item,
              ),
            },
          }),
        );
      const covered = evaluate(ordinary.verified);
      const outside = evaluate(restricted.verified);
      const adverse = evaluate(slow.verified);
      const pending = evaluate(ordinary.unverified);
      expect(covered[residualId]).toBe('satisfied');
      expect(outside[residualId]).toBe('unresolved');
      expect(adverse[residualId]).toBe('blocked');
      expect(pending['installed-ac:equipment.ac.branch-protection.ac-fan']).toBe('unresolved');
      expect(pending[residualId]).toBeUndefined();
      captureEngineeringProof('ordinary-fitted-ac-residual-scope', {
        reviews: [ordinary.review, restricted.review, slow.review],
        covered,
        outside,
        adverse,
        pending,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 30_000);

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
