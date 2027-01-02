import { describe, expect, it } from 'vitest';
import {
  logicalElectricalConnections,
  evaluateInstalledConnection,
} from '../src/physical-connections.js';
import type { InstalledConnectionVerification } from '../src/physical-connections.js';
import {
  syntheticFunctionalProduct,
  completeSyntheticEnergyFixture,
} from './fixtures/operational-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { bindProductSelection, evaluateProductSelection } from '../src/product-selection.js';
import {
  evaluateInstalledSystem,
  serializeEngineeringPassport,
} from '../src/engineering-passport.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

function product(kind = 'solar', known = false) {
  const r = syntheticFunctionalProduct(kind, []);
  const port = r.ports!.find((p) => p.domain === 'dc')!;
  const ids = r.engineering_profile!.functional_model!.functions[0]!.source_fact_ids;
  return {
    ...r,
    connection_points: [{ id: 'lead.a' }, { id: 'lead.b' }],
    physical_connection_model: {
      version: 'physical-connection-model.v1' as const,
      terminals: [
        {
          point_id: 'lead.a',
          label: null,
          conductor: known ? ('positive' as const) : ('unknown' as const),
          source_fact_ids: ids,
        },
        {
          point_id: 'lead.b',
          label: null,
          conductor: known ? ('negative' as const) : ('unknown' as const),
          source_fact_ids: ids,
        },
      ],
      groups: [
        {
          id: 'pair',
          domain: 'dc' as const,
          port_id: port.id,
          terminal_ids: ['lead.a', 'lead.b'],
          source_fact_ids: ids,
        },
      ],
    },
  };
}
const proof = (): InstalledConnectionVerification => ({
  assumption_id: 'hypothetical',
  mapping_status: 'confirmed',
  assignments: [
    { conductor: 'positive', point_id: 'lead.a' },
    { conductor: 'negative', point_id: 'lead.b' },
  ],
  mating_compatibility: 'confirmed',
  conductor_termination: 'confirmed',
});

describe('electrical functions independent of connector identification', () => {
  it.each(['solar', 'battery', 'converter', 'mppt', 'multifunction'])(
    'retains %s DC electrical functions without lead or connector invention',
    (kind) => {
      const p = product(kind);
      const port = p.physical_connection_model.groups[0]!.port_id;
      const before = JSON.stringify(p);
      const c = logicalElectricalConnections(p).find((c) => c.port_id === port)!;
      expect(c.conductors).toMatchObject([
        { conductor: 'positive', physical_point_id: null },
        { conductor: 'negative', physical_point_id: null },
      ]);
      expect(c.termination_family).toBeNull();
      expect(p.power_paths ?? []).not.toContainEqual(
        expect.objectContaining({ from_port: 'lead.a', to_port: 'lead.b' }),
      );
      expect(JSON.stringify(p)).toBe(before);
    },
  );
  it('holds absent physical mapping while preserving the selectable port', () => {
    const p = product();
    const port = p.ports![0]!.id;
    expect(logicalElectricalConnections(p)[0]!.port_id).toBe(port);
    expect(evaluateInstalledConnection(p, port).status).toBe('unresolved');
    expect(
      evaluateInstalledConnection(p, port, { ...proof(), mapping_status: 'unresolved' }).status,
    ).toBe('unresolved');
  });
  it('allows an explicit hypothetical mapping without claiming a source pinout', () => {
    const p = product();
    expect(evaluateInstalledConnection(p, p.ports![0]!.id, proof()).status).toBe('satisfied');
    expect(p.physical_connection_model.terminals.every((t) => t.conductor === 'unknown')).toBe(
      true,
    );
  });
  it('blocks reversed documented battery polarity', () => {
    const p = product('battery', true);
    const v = proof();
    expect(
      evaluateInstalledConnection(p, p.ports![0]!.id, {
        ...v,
        assignments: [
          { conductor: 'positive', point_id: 'lead.b' },
          { conductor: 'negative', point_id: 'lead.a' },
        ],
      }).status,
    ).toBe('blocked');
  });
  it.each(['mating_compatibility', 'conductor_termination'] as const)(
    'keeps unknown %s unresolved',
    (field) => {
      const p = product();
      expect(
        evaluateInstalledConnection(p, p.ports![0]!.id, { ...proof(), [field]: 'unresolved' })
          .status,
      ).toBe('unresolved');
    },
  );
  it('rejects a shorted or out-of-group physical mapping', () => {
    const p = product();
    for (const point of ['lead.a', 'absent'])
      expect(
        evaluateInstalledConnection(p, p.ports![0]!.id, {
          ...proof(),
          assignments: [
            { conductor: 'positive', point_id: 'lead.a' },
            { conductor: 'negative', point_id: point },
          ],
        }).status,
      ).toBe('blocked');
  });
  it('does not turn an arbitrary DC port or passive contact into a polarity pair', () => {
    const p = { ...product(), engineering_profile: undefined };
    expect(logicalElectricalConnections(p)[0]!.conductors).toEqual([]);
  });
  it('does not infer neutral or PE solely from an AC interface', () => {
    const p = product('multifunction');
    expect(
      logicalElectricalConnections(p)
        .filter((c) => c.domain === 'ac')
        .every((c) => c.conductors.length === 0),
    ).toBe(true);
  });
  it('retains an explicitly associated connector designation without inferring mating', () => {
    const p = product();
    const c = logicalElectricalConnections({
      ...p,
      physical_connectors: [{ id: 'connector', type: 'source-documented-type' }],
      physical_connector_associations: [
        {
          id: 'association',
          connector_id: 'connector',
          target: { kind: 'port', id: p.ports![0]!.id },
        },
      ],
    })[0]!;
    expect(c.termination_family).toBe('source-documented-type');
    expect(c.installation_required).toContain('mating_compatibility');
  });
  it('does not map a positive function to one of multiple source-known negative pins', () => {
    const p = product('converter', true);
    p.connection_points.push({ id: 'lead.c' });
    p.physical_connection_model.terminals.push({
      ...p.physical_connection_model.terminals[1]!,
      point_id: 'lead.c',
    });
    p.physical_connection_model.groups[0]!.terminal_ids.push('lead.c');
    const v = {
      ...proof(),
      assignments: [
        { conductor: 'positive' as const, point_id: 'lead.c' },
        { conductor: 'negative' as const, point_id: 'lead.b' },
      ],
    };
    expect(
      evaluateInstalledConnection(p, p.physical_connection_model.groups[0]!.port_id, v).status,
    ).toBe('blocked');
  });
  it('retains all published same-potential pins without calling them unidentified leads', () => {
    const p = product('converter');
    const port = p.physical_connection_model.groups[0]!.port_id;
    const assigned = {
      ...p,
      physical_connection_model: undefined,
      connection_points: [
        {
          id: 'pin.1',
          port_id: port,
          terminal_assignment: {
            group_id: 'published',
            designation: '1',
            label: '+In',
            potential: 'positive' as const,
            source_fact_id: 'fixture.pins',
          },
        },
        ...['2', '3'].map((n) => ({
          id: 'pin.' + n,
          port_id: port,
          terminal_assignment: {
            group_id: 'published',
            designation: n,
            label: '-In',
            potential: 'negative' as const,
            source_fact_id: 'fixture.pins',
          },
        })),
      ],
    };
    const c = logicalElectricalConnections(assigned).find((c) => c.port_id === port)!;
    expect(c.conductors.find((c) => c.conductor === 'negative')!.physical_point_ids).toEqual([
      'pin.2',
      'pin.3',
    ]);
    expect(c.conductors.every((c) => c.physical_point_ids.length > 0)).toBe(true);
  });
  it('retains a portable unresolved witness when its bound port lacks a connection view', () => {
    const f = completeSyntheticEnergyFixture();
    const binding = f.handoff.input.architecture.power_topology.bindings.find(
      (candidate) => candidate.instance_id === 'storage',
    )!;
    binding.connection_verification = proof();
    binding.port_id = 'unbound-source-port';
    const result = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    expect(result.decisions.find((d) => d.id === 'connection:' + binding.id)).toMatchObject({
      status: 'unresolved',
      inputs: { connection: null },
    });
  });
  it('keeps project agreement, receiver limits and fitted acceptance independent on a proposed charging link', async () => {
    const { proposeElectricalDesign } = await import('../src/proposed-design.js');
    const build = (termination?: 'unknown' | 'identified' | 'incompatible') => {
      const {
        handoff: { catalog },
      } = completeSyntheticEnergyFixture(
        8,
        20,
        100,
        24,
        { kind: 'vehicle', start_h: 0, end_h: 1, input_w: 400 },
        undefined,
        undefined,
        false,
        termination,
      );
      const byKind = (kind: string) =>
        catalog.find((c) =>
          c.engineering_profile?.functional_model?.functions.some((f) => f.kind === kind),
        )!;
      return [
        { id: 'regulator', record: byKind('charge_controller') },
        { id: 'bank', record: byKind('battery') },
      ];
    };
    const run = (
      options: {
        voltage?: number | null;
        amps?: number | null;
        direction?: string;
        sourceMode?: string;
        sourceAmps?: number;
        gap?: boolean;
        enrich?: boolean;
        physical?: 'unknown' | 'identified' | 'incompatible';
      } = {},
    ) => {
      const {
        voltage = 25,
        amps = 20,
        direction = 'charge',
        gap = false,
        enrich = false,
        physical,
      } = options;
      const design = proposeElectricalDesign({
        design: {
          schema_version: '2.0.0',
          assumptions: [],
          requirements: {
            id: 'charging',
            fixed_house_voltage_v: 24,
            storage: { required: true },
            loads: [],
            charging_sources: [
              { id: 'alternator', kind: 'vehicle', domain: { kind: 'dc', nominal_voltage_v: 12 } },
            ],
          },
        },
        fixed: { storage: 'bank', charger: 'regulator' },
        equipment: [
          ...build(physical),
          ...(gap ? [{ id: 'fuse', hold: 'No contact assignment' }] : []),
        ],
        supply: gap ? ['regulator', 'fuse', 'bank'] : ['regulator', 'bank'],
        operations: {
          regulator: {
            conditions: [],
            output_voltage_v: 25,
            current_a: options.sourceAmps ?? amps ?? 20,
            ...(options.sourceMode ? { mode: options.sourceMode } : {}),
          },
          bank: {
            conditions: [],
            mode: direction,
            rating_basis: 'continuous',
            ...(voltage === null ? {} : { input_voltage_v: voltage }),
            ...(amps === null ? {} : { current_a: amps }),
            ...(enrich
              ? {
                  temperature_c: 22,
                  temperature_point: 'battery_cell' as const,
                  series_count: 1,
                  parallel_count: 1,
                }
              : {}),
          },
        },
      });
      return design.alternatives[0]!;
    };
    const minimum = run();
    const states = (d: typeof minimum) => d.charging_scopes?.[0]?.decisions.map((c) => c.truth);
    expect(minimum.assembled).toBeDefined();
    expect(states(minimum)).toEqual(['YES', 'YES', 'YES', 'YES']);
    expect(minimum.charging_scopes![0]!.strict_receiver.truth).toBe('UNKNOWN');
    expect(minimum.charging_scopes![0]!.installation.truth).toBe('UNKNOWN');
    expect(states(run({ amps: 51 }))).toEqual(['YES', 'YES', 'YES', 'NO']);
    expect(states(run({ direction: 'discharge' }))).toEqual(['NO', 'NO', 'NO', 'NO']);
    expect(states(run({ sourceMode: 'discharge' }))).toEqual(['NO', 'NO', 'NO', 'NO']);
    expect(states(run({ sourceAmps: 21 }))).toEqual(['YES', 'YES', 'NO', 'NO']);
    expect(states(run({ direction: 'unknown' }))).toEqual([
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
    ]);
    expect(states(run({ voltage: 26 }))).toEqual(['YES', 'NO', 'NO', 'NO']);
    expect(states(run({ voltage: null }))).toEqual(['YES', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN']);
    expect(states(run({ amps: null }))).toEqual(['YES', 'YES', 'UNKNOWN', 'UNKNOWN']);
    for (const options of [
      { enrich: true },
      { physical: 'identified' as const },
      { physical: 'incompatible' as const },
    ]) {
      expect(run(options).charging_scopes?.[0]?.decisions).toEqual(
        minimum.charging_scopes![0]!.decisions,
      );
    }
    const gap = run({ gap: true });
    expect(gap.assembled).toBeUndefined();
    expect(gap.charging_scopes).toBeUndefined();
    expect(gap.links.map((l) => l.kind)).toEqual(['unbound', 'unbound']);
    expect(run()).toEqual(minimum);
    captureEngineeringProof('charge-boundary-scopes', {
      minimum,
      withdrawn: run({ voltage: null }),
      exceeded: run({ amps: 51 }),
      contradiction: run({ voltage: 26 }),
      enriched: run({ enrich: true }),
      physical: run({ physical: 'incompatible' }),
      gap,
    });
  });

  it('carries an exact required connection without transferring or fabricating a witness', () => {
    const f = completeSyntheticEnergyFixture();
    const binding = f.handoff.input.architecture.power_topology.bindings.find(
      (candidate) => candidate.instance_id === 'storage',
    )!;
    const handoff = bindProductSelection(f.selection, f.choices, {
      fitted_wiring: { connection_requirement_basis: 'bound-component-ports.v1' },
    });
    // The fixture's mission also references a fitted fuse added after selection.
    // This check exercises the connection requirement on the selected circuit.
    const requirements = { ...handoff.input.requirements };
    delete requirements.operational_plan;
    const result = evaluateInstalledSystem({ ...handoff.input, requirements }, handoff.catalog);
    const decision = result.decisions.find((d) => d.id === 'connection:' + binding.id);
    expect(decision).toMatchObject({
      status: 'unresolved',
      inputs: { binding: { id: binding.id, connection_verification_required: true } },
    });
    expect(decision?.inputs).not.toHaveProperty('binding.connection_verification');
    expect(() => serializeEngineeringPassport(result)).not.toThrow();
    expect(() =>
      bindProductSelection(f.selection, f.choices, {
        fitted_wiring: { connection_requirements: ['obsolete-binding'] },
      }),
    ).toThrow(/exact installed binding/);
  });
  it.each(['confirmed', 'unresolved'] as const)(
    'checks %s installed lead mapping through actual Phase4/5/3',
    (status) => {
      const f = completeSyntheticEnergyFixture();
      const battery = f.handoff.catalog.find((c) =>
        c.engineering_profile?.functional_model?.functions.some((fn) => fn.kind === 'battery'),
      )!;
      const layout = product('battery').physical_connection_model;
      const port = battery.ports![0]!.id;
      const ids = battery.engineering_profile!.functional_model!.functions[0]!.source_fact_ids;
      layout.groups[0]!.port_id = port;
      layout.groups[0]!.source_fact_ids = ids;
      for (const t of layout.terminals) t.source_fact_ids = ids;
      const newFixture = {
        ...battery,
        connection_points: [{ id: 'lead.a' }, { id: 'lead.b' }],
        physical_connection_model: layout,
      };
      // Deliberately construct a new synthetic content fixture after layout edits.
      // The previous fixture event cannot authorize this different content.
      delete newFixture.engineering_verification_history;
      const revised = verifySyntheticRecord(newFixture);
      const catalog = f.handoff.catalog.map((c) => (c.id === battery.id ? revised : c));
      const selected = evaluateProductSelection({
        ...f.selection.input,
        generation: f.generation,
        corpus: catalog,
      });
      expect(
        selected.roles
          .find((r) => r.role.id === 'storage')!
          .candidates.some((c) => c.component_id === revised.id),
      ).toBe(true);
      const binding = f.handoff.input.architecture.power_topology.bindings.find(
        (b) => b.port_id === port,
      )!;
      binding.connection_verification = { ...proof(), mapping_status: status };
      const result = evaluateInstalledSystem(f.handoff.input, catalog);
      expect(result.decisions.find((d) => d.id === 'connection:' + binding.id)?.status).toBe(
        status === 'confirmed' ? 'satisfied' : 'unresolved',
      );
      captureEngineeringProof('logical-connection-phase453-' + status, {
        generation: f.generation,
        selection: selected,
        input: f.handoff.input,
        catalog,
        result,
      });
    },
  );
});

it('keeps mission, selection and operation independent of physical and fitted readiness', () => {
  function scenario(layout: 'unknown' | 'identified' | 'incompatible', observed = false) {
    const f = completeSyntheticEnergyFixture(
      8,
      20,
      100,
      24,
      undefined,
      undefined,
      undefined,
      false,
      layout,
    );
    const binding = f.handoff.input.architecture.power_topology.bindings.find(
      (b) => b.instance_id === 'storage',
    )!;
    expect(binding.port_id).toBe('function.battery');
    expect(binding.connection_verification_required).toBe(true);
    if (observed) binding.connection_verification = proof();
    const result = evaluateInstalledSystem(f.handoff.input, f.handoff.catalog);
    const id = 'connection:' + binding.id;
    const connection = result.decisions.find((d) => d.id === id)!;
    expect(result.operational_adequacy).toMatchObject({
      ending_wh: 2240,
      mathematical_completeness: 'complete',
    });
    expect(result.operational_adequacy!.goals.every((g) => g.model_attainment === 'MET')).toBe(
      true,
    );
    expect(
      result.decisions.some(
        (d) => d.code === 'source_derived_protection' && d.status === 'unresolved',
      ),
    ).toBe(true);
    expect(() => serializeEngineeringPassport(result)).not.toThrow();
    return {
      id,
      connection,
      selection: f.selection,
      choices: f.choices,
      handoff: f.handoff,
      result,
    };
  }
  const cases = {
    design: scenario('unknown'),
    identified: scenario('identified'),
    fitted: scenario('identified', true),
    incompatible: scenario('incompatible', true),
    withdrawn: scenario('identified'),
    restored: scenario('identified', true),
  };
  expect(Object.values(cases).map((c) => c.connection.status)).toEqual([
    'unresolved',
    'unresolved',
    'satisfied',
    'blocked',
    'unresolved',
    'satisfied',
  ]);
  // The installed plan rolls up an incompatible fitted connection. Energy
  // remains calculable. A blocked installation cannot be reported adequate.
  const plan = 'operational-plan:synthetic.complete';
  expect(
    Object.values(cases).map((run) => run.result.decisions.find((d) => d.id === plan)?.status),
  ).toEqual(['unresolved', 'unresolved', 'unresolved', 'blocked', 'unresolved', 'unresolved']);
  const independent = (run: typeof cases.design) =>
    run.result.decisions
      .filter((d) => d.id !== run.id && d.id !== plan)
      .map((d) => [d.id, d.status])
      .sort();
  for (const run of Object.values(cases)) {
    expect(run.id).toBe(cases.design.id);
    expect(independent(run)).toEqual(independent(cases.design));
  }
  captureEngineeringProof('logical-mission-progressive', cases);
});

it('binds proposed battery flow to the explicit mode and withholds contradictory or missing flow without losing the bank', async () => {
  const { proposeElectricalDesign } = await import('../src/proposed-design.js');
  const fixture = completeSyntheticEnergyFixture();
  const record = fixture.handoff.catalog.find((c) =>
    c.engineering_profile?.functional_model?.functions.some((f) => f.kind === 'battery'),
  )!;
  const check = (mode?: string, direction?: 'forward' | 'reverse') =>
    proposeElectricalDesign({
      design: {
        schema_version: '2.0.0',
        assumptions: [],
        requirements: {
          id: 'flow',
          fixed_house_voltage_v: record.electrical!.nominal_voltage_v!,
          storage: { required: true },
          loads: [],
          charging_sources: [],
        },
      },
      equipment: [{ id: 'bank', record }],
      fixed: { storage: 'bank' },
      operations: {
        bank: {
          conditions: [],
          ...(mode ? { mode } : {}),
          ...(direction ? { direction } : {}),
          current_a: 51,
          rating_basis: 'continuous',
          series_count: 1,
          temperature_c: 22,
          temperature_point: 'battery_cell',
        },
      },
    }).alternatives[0]!;
  const value = (a: ReturnType<typeof check>, name: string) =>
    a.checks.find((c) => c.id === 'storage.' + name);
  const charge = check('charge'),
    discharge = check('discharge');
  expect(value(charge, 'current')?.truth).toBe('NO');
  expect(value(discharge, 'current')?.truth).toBe('YES');
  expect(value(charge, 'temperature')?.fact_ids).not.toEqual(
    value(discharge, 'temperature')?.fact_ids,
  );
  expect(check('charging').checks).toEqual(check('charging', 'reverse').checks);
  expect(check('discharging').checks).toEqual(check('discharging', 'forward').checks);
  expect(check(undefined, 'reverse').checks).toEqual(charge.checks);
  for (const a of [check(), check('charge', 'forward'), check('discharge', 'reverse')]) {
    expect(a.holds.some((h) => h.id === 'storage.direction')).toBe(true);
    for (const k of ['current', 'temperature', 'temperature_point'])
      expect(value(a, k)).toMatchObject({ truth: 'UNKNOWN', fact_ids: [] });
    expect(value(a, 'series')).toEqual(value(charge, 'series'));
  }
});
