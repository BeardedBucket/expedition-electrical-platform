import { radialDemand } from '../src/proposed-radial.js';
import { recordProof, type Observation } from '../../../scripts/architecture-proof.js';
import {
  evaluateInstalledSystem,
  evaluateInstalledSnapshot,
} from '../src/whole-system-evaluator.js';
import { parseEngineeringPassport } from '../src/engineering-passport.js';
import type { FunctionalEngineeringUse } from '../src/engineering-functions.js';
import { it, expect, describe } from 'vitest';
import { resolve } from 'node:path';
import { loadComponentLibraryFile } from '../src/component-library-loader.js';
import { proposeElectricalDesign, type ProposedDesignRequest } from '../src/proposed-design.js';
import { syntheticFunctionalProduct } from './fixtures/operational-products.js';
import { singleStorageInterface } from '../src/system-option-construction.js';

// Product allow-list only. No selected IDs, port names, path, route or instance
// witnesses enter the proposal. These files are existing content-bound records.
const files = [
  'epoch-batteries.b24100a-c',
  'littelfuse.kldr015-txp',
  'littelfuse.l60030c1c',
  'blue-sea-systems.6006',
  'mean-well.mean-well-ddr-120b-12',
  'schneider-electric.a9n61506',
];
async function position(id: string) {
  const r = await loadComponentLibraryFile(resolve('data/components', id + '.yaml'));
  if (!r.ok) throw Error(id);
  return { id, record: r.value };
}
async function service(): Promise<ProposedDesignRequest> {
  return {
    design: {
      schema_version: '2.0.0',
      assumptions: [
        {
          id: 'design',
          origin: 'project',
          statement: 'Modeled load and circuit budgets, without fitted evidence.',
        },
      ],
      requirements: {
        id: 'service',
        fixed_house_voltage_v: 24,
        storage: { required: true, minimum_nominal_energy_wh: 100 },
        loads: [{ id: 'out', domain: { kind: 'dc', nominal_voltage_v: 12 }, required_power_w: 60 }],
        charging_sources: [],
        operating_point: {
          version: 'engineering-operating-point.v1',
          coincident_load_ids: ['out'],
          external_supplies: [],
        },
      },
    },
    equipment: await Promise.all(files.map(position)),
    fixed: {},
    role_operations: {
      dc_conversion: {
        conditions: [],
        efficiency_assumption: { fraction: 0.8, rationale: 'Project sensitivity only' },
        orientation: 'vertical',
        altitude_m: 200,
        temperature_c: 25,
        temperature_point: 'ambient',
        rating_basis: 'continuous',
      },
    },
    radial_service: {
      assumption_id: 'design',
      duration_h: 1,
      isolation: 'closed',
      input: {
        device: 'fuse',
        holder_mounting: 'modeled',
        budget_a: 3.2,
        maximum_drop_v: 0.5,
        working_voltage_v: { min: 24, max: 29.2 },
      },
      output: {
        device: 'breaker',
        budget_a: 5,
        poles_in_series: 1,
        maximum_drop_v: 0.3,
        working_voltage_v: { min: 12, max: 12 },
      },
    },
  };
}
async function inversionService() {
  const r = await service();
  r.equipment = await Promise.all(
    ['battle-born-batteries.bb10012', 'samlex-america.samlex-america-evo-2212'].map(position),
  );
  r.design = {
    ...r.design,
    requirements: {
      ...r.design.requirements,
      fixed_house_voltage_v: 12,
      loads: [
        {
          id: 'out',
          domain: { kind: 'ac', nominal_voltage_v: 120, frequency_hz: 60 },
          required_power_w: 60,
        },
      ],
      operating_point: {
        version: 'engineering-operating-point.v1',
        coincident_load_ids: ['out'],
        external_supplies: [],
        ac_supply: 'inversion',
      },
    },
  };
  r.radial_service = { assumption_id: 'design', operating_voltage_v: 12.5 };
  r.role_operations = {
    inverter: {
      conditions: [],
      efficiency_assumption: { fraction: 0.8, rationale: 'Sensitivity only' },
    },
  };
  return r;
}
const option = (r: ProposedDesignRequest) => proposeElectricalDesign(r).alternatives[0]!;
describe('ordinary protected conversion request', () => {
  it('uses one active battery terminal without transferring voltage across missing or competing uses [battery-point]', async ({
    task,
  }) => {
    const request = await inversionService();
    const catalog = request.equipment.map(({ record }) => record!);
    const original = option(request).assembled!.input;
    const observations: Observation[] = [];
    const run = (
      id: string,
      change: (use: FunctionalEngineeringUse) => void,
      historical = false,
    ) => {
      const input = structuredClone(original);
      const context = input.requirements.functional_engineering!;
      const use = context.uses.find((u) => u.id === 'storage')!;
      expect(use).toMatchObject({
        mode: 'discharge',
        direction: 'forward',
        input_voltage_v: 12.5,
        output_voltage_v: 12.5,
        series_count: 1,
        parallel_count: 1,
      });
      delete use.input_voltage_v;
      change(use);
      const published = (historical ? evaluateInstalledSnapshot : evaluateInstalledSystem)(
        input,
        catalog,
      );
      const passport = parseEngineeringPassport(JSON.stringify(published));
      expect(passport.passport_digest).toBe(published.passport_digest);
      const point = passport.decisions.find((d) => d.id === 'functional:storage.terminal_point')!;
      const series = passport.decisions.find((d) => d.id === 'functional:storage.series')!;
      expect(series.status).toBe('satisfied');
      const capture = (key: string, row: typeof point) =>
        observations.push({
          scenario: 'battery',
          id: key,
          result: row.status,
          evidence: [passport.passport_digest, row.id, JSON.stringify(row.inputs)],
        });
      capture(id, point);
      if (id === 'absent') capture('preserved', series);
      return passport;
    };
    const unchanged = () => undefined;
    const first = run('discharge', unchanged);
    expect(first.evaluator_revision).toBe('installed-system-proof/1.44.0');
    expect(
      first.input.requirements.functional_engineering!.uses.find((u) => u.id === 'storage'),
    ).not.toHaveProperty('input_voltage_v');
    run('charge', (use) => {
      use.mode = 'charge';
      use.direction = 'reverse';
      use.input_voltage_v = 12.5;
      delete use.output_voltage_v;
    });
    run('absent', (use) => {
      delete use.output_voltage_v;
    });
    run('inactive', (use) => {
      use.input_voltage_v = 12.5;
      delete use.output_voltage_v;
    });
    run('disputed', (use) => {
      use.direction = 'reverse';
    });
    run('conflict', (use) => {
      use.input_voltage_v = 13;
    });
    run('historical', unchanged, true);
    expect(run('restored', unchanged)).toEqual(first);
    recordProof(task, 'battery-point', observations);
  });
  it('keeps alternatives, conflicts and uncertainty independent under reordering and bounds the full product', async () => {
    const r = await service();
    r.equipment.push(await position('schneider-electric.m9f17116'));
    r.equipment.push({
      id: 'fixture.switch',
      record: {
        id: 'fixture.switch',
        manufacturer: 'Fictional',
        model: 'Two state',
        product_role: 'disconnect',
        verification_status: 'unverified',
        ports: ['aa', 'bb'].map((id) => ({ id, direction: 'bidirectional', domain: 'dc' })),
        conductive_relationships: [
          {
            id: 'main',
            participants: [
              { id: 'aa', kind: 'port' },
              { id: 'bb', kind: 'port' },
            ],
          },
        ],
        switching: {
          controlled_relationship_ids: ['main'],
          configurations: [
            { id: 'off', label: 'Open', active_relationship_ids: [] },
            { id: 'on', label: 'Closed', active_relationship_ids: ['main'] },
          ],
        },
      },
    });
    const partial = structuredClone(r.equipment[5]!);
    partial.id = 'fixture.partial';
    // A fictional unresolved record carries no copied receipt or authority.
    partial.record = {
      id: partial.id,
      manufacturer: 'Fictional',
      model: 'Known type only',
      product_role: 'breaker',
      verification_status: 'unverified',
    };
    r.equipment.push(partial);
    expect(option(r).assembled).toBeUndefined();
    r.inventory_mode = 'competing';
    const result = proposeElectricalDesign(r);
    expect(result.alternatives).toHaveLength(6);
    expect(result.alternatives.filter((a) => a.assembled)).toHaveLength(2);
    for (const truth of ['YES', 'UNKNOWN', 'NO'])
      expect(
        result.alternatives.filter(
          (a) => a.radial?.decisions.find((d) => d.id === 'output-protection')?.truth === truth,
        ),
      ).toHaveLength(2);
    r.equipment.reverse();
    expect(proposeElectricalDesign(r)).toEqual(result);
    const opened = await service();
    opened.equipment[3] = r.equipment.find((e) => e.id === 'fixture.switch')!;
    opened.radial_service!.isolation = 'open';
    expect(option(opened).radial?.decisions).toContainEqual(
      expect.objectContaining({ id: 'disconnect.requested_continuity', truth: 'NO' }),
    );
    // Independent synthetic switch voltage. The load side is only 12 V.
    // Carry and live switching remain unsupported at every voltage.
    const sw = opened.equipment[3]!;
    for (const [ceiling, expected] of [
      [29.2, 'YES'],
      [29, 'NO'],
      [undefined, 'UNKNOWN'],
      [29.2, 'YES'],
    ] as const) {
      const facts =
        ceiling === undefined
          ? []
          : [
              {
                quantity: 'max_contact_voltage',
                unit: 'V',
                value: ceiling,
                basis: 'absolute' as const,
                direction: 'bidirectional' as const,
              },
            ];
      const product = syntheticFunctionalProduct('disconnect', facts);
      opened.equipment[3] = {
        ...sw,
        record: {
          ...sw.record!,
          id: product.id,
          model: product.model,
          manufacturer: product.manufacturer,
          source_refs: product.source_refs,
          engineering_profile: product.engineering_profile,
        },
      };
      const checks = option(opened).radial!.decisions;
      expect(checks).toContainEqual(
        expect.objectContaining({ id: 'disconnect.marking.max_contact_voltage', truth: expected }),
      );
      expect(checks).toContainEqual(
        expect.objectContaining({ id: 'disconnect.requested_continuity', truth: 'NO' }),
      );
    }
    opened.equipment[3] = sw;
    opened.equipment[1] = await position('littelfuse.klkd015-t');
    expect(option(opened).radial?.decisions).toContainEqual(
      expect.objectContaining({ id: 'input-protection', truth: 'NO' }),
    );
    for (let j = 0; j < 65; j++) {
      const id = 'partial.' + j;
      r.equipment.push({ ...partial, id, record: { ...partial.record, id } });
    }
    expect(() => proposeElectricalDesign(r)).toThrow(/budget/);
  }, 120_000);
  it('binds the selected single bank and modeled terminal once, retaining contradictions', async () => {
    const r = await inversionService();
    const x = option(r);
    const use = x.assembled!.input.requirements.functional_engineering!.uses.find(
      (u) => u.id === 'storage',
    )!;
    expect(use).toMatchObject({
      series_count: 1,
      parallel_count: 1,
      input_voltage_v: 12.5,
      output_voltage_v: 12.5,
    });
    expect(x.assembled!.decisions).toContainEqual(
      expect.objectContaining({ id: 'functional:storage.terminal_point', status: 'satisfied' }),
    );
    expect(x.checks.find((c) => c.id === 'storage.temperature_point')?.truth).toBe('UNKNOWN');
    r.role_operations!.storage = { conditions: [], input_voltage_v: 12 };
    expect(option(r).assembled!.decisions).toContainEqual(
      expect.objectContaining({ id: 'functional:storage.terminal_point', status: 'blocked' }),
    );
    r.role_operations!.storage = { conditions: [], parallel_count: 2 };
    expect(() => option(r)).toThrow('Conflicting radial bank declaration parallel_count');
  });
  it('places independent devices and holder on the generated conversion boundaries', async () => {
    const input = await service();
    const x = option(input);
    expect(x.radial?.point).toMatchObject({
      input_current_a: 3.125,
      input_power_w: 75,
      output_current_a: 5,
      modeled_conversion_input_wh: 75,
    });
    const bound = x.assembled!.input;
    expect(
      bound.architecture.installation.component_instances?.map((i) => i.component_id).sort(),
    ).toEqual([...files].sort());
    const edges = bound.architecture.power_topology.edges;
    const path = bound.requirements.supplies.find((s) => s.required_power_w === 60)!;
    expect(
      path.edge_ids
        .map((id) => edges.find((e) => e.id === id)!)
        .filter((e) => e.kind !== 'wire')
        .map((e) => (e.kind === 'conductive' ? e.id : e.kind)),
    ).toEqual(['input-protection', 'disconnect', 'power_path', 'output-protection']);
    expect(bound.architecture.power_topology.installed_circuits?.[0]?.holder?.instance_id).toBe(
      'input-holder',
    );
    expect(x.assembled?.status).toBe('unresolved');
    expect(x.assembled?.safety).toBe('not_evaluated');
    expect(x.radial?.decisions.find((d) => d.id === 'mission.endurance')?.truth).toBe('UNKNOWN');
    expect(x.checks.find((c) => c.id === 'dc_conversion.real_power')?.truth).toBe('YES');
    input.equipment.reverse();
    expect(option(input).assembled?.input.architecture.power_topology.edges).toEqual(edges);
  });
  it('keeps nominal class and applies minimum voltage independently of loaded output evidence', async () => {
    const input = await service();
    input.radial_service!.operating_voltage_v = 20;
    const low = option(input);
    expect(low.radial?.point).toMatchObject({
      input_current_a: 3.75,
      house_class_v: 24,
      output_current_a: 5,
    });
    expect(low.assembled?.decisions).toContainEqual(
      expect.objectContaining({
        id: 'supply:supply.out:input-protection:circuit-demand',
        status: 'blocked',
      }),
    );
    expect(low.checks.find((c) => c.id === 'dc_conversion.real_power')?.truth).toBe('UNKNOWN');
    delete input.role_operations!.dc_conversion!.efficiency_assumption;
    const unknown = option(input);
    expect(unknown.radial?.point.input_current_a).toBeUndefined();
    expect(unknown.radial?.decisions.find((d) => d.id === 'input.budget')?.truth).toBe('UNKNOWN');
    expect(unknown.radial?.point.output_current_a).toBe(5);
  });
  it('leaves blocked operating paths inspectable, never routes around a missing position', async () => {
    const r = await service();
    r.radial_service!.isolation = 'open';
    const opened = option(r);
    expect(opened.assembled?.decisions).toContainEqual(
      expect.objectContaining({ id: 'edge:disconnect', status: 'blocked' }),
    );
    expect(opened.checks.find((c) => c.id === 'dc_conversion.real_power')?.truth).toBe('YES');
    r.radial_service!.isolation = 'closed';
    for (const role of ['disconnect', 'fuse', 'fuse_holder', 'breaker']) {
      const missing = option({
        ...r,
        equipment: r.equipment.filter((e) => e.record?.product_role !== role),
      });
      expect(missing.assembled).toBeUndefined();
      expect(missing.radial?.intermediaries_resolved).toBe(false);
    }
    r.equipment[5] = await position('schneider-electric.m9f17116');
    const ac = option(r);
    expect(ac.assembled).toBeUndefined();
    expect(ac.radial?.decisions.find((d) => d.id === 'output-protection')?.truth).toBe('NO');
  });
  it('does not promote a unique bank port to a verified assignment or guess among two', async () => {
    const r = await service(),
      bank = r.equipment[0]!.record!;
    expect(singleStorageInterface(bank)).toBe(bank.ports![0]!.id);
    expect(
      singleStorageInterface({
        ...bank,
        ports: [...bank.ports!, { ...bank.ports![0]!, id: 'spare' }],
      }),
    ).toBeUndefined();
    expect(singleStorageInterface({ ...bank, part_number: 'different' })).toBeUndefined();
    const req = r.design.requirements;
    r.design = {
      ...r.design,
      requirements: { ...req, loads: [{ ...req.loads[0]!, required_power_w: 121 }] },
    };
    const high = option(r);
    expect(high.assembled?.status).toBe('blocked');
    expect(high.checks.find((c) => c.id === 'dc_conversion.real_power')?.truth).toBe('NO');
  });
});

it('retains modeled watts and energy without establishing input amps or endurance', async () => {
  const request = await service();
  const initial = radialDemand(request, 24);
  const open = radialDemand(request, undefined);
  expect(open.point.input_current_a).toBeUndefined();
  expect(open.point.input_power_w).toBe(75);
  expect(open.point.modeled_conversion_input_wh).toBe(75);
  expect(open.decisions.map((q) => [q.id, q.truth])).toEqual([
    ['input.budget', 'UNKNOWN'],
    ['output.budget', 'YES'],
    ['mission.endurance', 'UNKNOWN'],
  ]);
  expect(radialDemand(request, 24).point).toEqual(initial.point);
  delete request.role_operations!.dc_conversion!.efficiency_assumption;
  expect(radialDemand(request, undefined).point.input_power_w).toBeUndefined();
  expect(radialDemand(request, undefined).point.modeled_conversion_input_wh).toBeUndefined();
});
