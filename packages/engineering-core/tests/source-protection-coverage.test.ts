import { describe, expect, it } from 'vitest';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type {
  InstalledSystemRequirements,
  WholeSystemEvaluationInput,
} from '../src/engineering-passport-contracts.js';
import type { InstalledPowerTopology } from '../src/installed-power-topology.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { routedCurrent } from '../src/routed-current.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

const id = 'fixture.protection';
const project = {
  id: 'inventory',
  origin: 'project' as const,
  statement: 'Exact inventory and test operating conditions for a fictional two-domain circuit.',
};
const ownership = [{ id: 'manufacturer.manual', content_hash: 'sha256:' + 'a'.repeat(64) }];
const fixture = (id: string, attributes: Record<string, unknown>) =>
  verifySyntheticRecord({
    id: 'fixture.' + id,
    manufacturer: 'Synthetic',
    model: 'Model ' + id,
    verification_status: 'verified',
    ...attributes,
  }) as unknown as ComponentLibraryRecord;
const port = (
  id: string,
  direction: 'input' | 'output' | 'bidirectional' = 'bidirectional',
  v = 24,
) => ({ id, domain: 'dc', direction, voltage_v: v });
const battery = fixture('coverage-battery', {
  product_role: 'battery',
  ports: [port('battery.out', 'bidirectional')],
  source_refs: ownership,
});
const converter = fixture('coverage-converter', {
  product_role: 'dc_dc_converter',
  efficiency_fraction: 0.8,
  ports: [port('converter.in', 'input'), { ...port('converter.out', 'output', 12), power_w: 120 }],
  capabilities: [{ id: 'dc-conversion', type: 'dc_to_dc_conversion' }],
  power_paths: [
    {
      id: 'convert',
      capability_id: 'dc-conversion',
      from_port: 'converter.in',
      to_port: 'converter.out',
    },
  ],
});
const fuser = (kind: 'fuse' | 'fuse_holder') =>
  fixture('coverage-' + kind, {
    product_role: kind,
    ports: [port('fuse.in'), port('fuse.out')],
    conductive_relationships: [
      {
        id: 'fuse.path',
        participants: [
          { kind: 'port', id: 'fuse.in' },
          { kind: 'port', id: 'fuse.out' },
        ],
      },
    ],
  });
const fuse = fuser('fuse'),
  holder = fuser('fuse_holder');
const wire = (id: string, from: string, to: string) => ({ id, kind: 'wire' as const, from, to });
const bind = (id: string, instance_id: string, port_id: string, domain_id: string) => ({
  id,
  instance_id,
  port_id,
  domain_id,
});
const feed = (id: string, instance_id: string, from: string, to: string) => ({
  id,
  kind: 'conductive' as const,
  relationship_id: 'fuse.path',
  instance_id,
  from,
  to,
});
const domain = (id: string, nominal_voltage_v: number) => ({
  id,
  kind: 'dc' as const,
  nominal_voltage_v,
});
const sys = (
  components: [string, ComponentLibraryRecord][],
  topology: InstalledPowerTopology,
  requirements: Partial<InstalledSystemRequirements> = {},
) =>
  evaluateInstalledSystem(
    {
      assumptions: [project],
      architecture: {
        installation: {
          schema_version: '1.0.0',
          id,
          name: 'Synthetic protection',
          status: 'selected',
          component_instances: components.map(([id, r]) => ({
            id,
            status: 'selected',
            component_id: r.id,
          })),
        },
        power_topology: topology,
      },
      requirements: {
        id,
        house_domain_id: 'house',
        supplies: [],
        load_states: [],
        battery_banks: [],
        ...requirements,
      },
    } satisfies WholeSystemEvaluationInput,
    [...new Map(components.map(([, r]) => [r.id, r])).values()],
  );
const inventory = { assumption_id: 'inventory', inventory: 'complete' as const };
const coverage = (passport: ReturnType<typeof sys>, endpoint: string) =>
  passport.decisions.find((d) => d.id === 'source-protection:' + endpoint)!;

const dual = (output: 'none' | 'primary' | 'passive', withInputDeclaration = false) => {
  const tail =
    output === 'none'
      ? [wire('out.lead', 'converter.output', 'demand')]
      : [
          wire('out.lead', 'converter.output', 'branch.in'),
          feed('out.fuse', 'branch', 'branch.in', 'branch.out'),
          wire('out.load', 'branch.out', 'demand'),
        ];
  const graph: InstalledPowerTopology = {
    source_protection: inventory,
    domains: [domain('house', 24), domain('branch', 12)],
    bindings: [
      bind('battery.binding', 'battery', 'battery.out', 'house'),
      bind('main.in', 'main', 'fuse.in', 'house'),
      bind('main.out', 'main', 'fuse.out', 'house'),
      bind('converter.input', 'converter', 'converter.in', 'house'),
      bind('converter.output', 'converter', 'converter.out', 'branch'),
      ...(output === 'none'
        ? []
        : [
            bind('branch.in', 'branch', 'fuse.in', 'branch'),
            bind('branch.out', 'branch', 'fuse.out', 'branch'),
          ]),
    ],
    edges: [
      wire('main.lead', 'battery.binding', 'main.in'),
      feed('main.fuse', 'main', 'main.in', 'main.out'),
      wire('main.load', 'main.out', 'converter.input'),
      {
        id: 'convert',
        kind: 'power_path',
        power_path_id: 'convert',
        instance_id: 'converter',
        from: 'converter.input',
        to: 'converter.output',
      },
      ...tail,
    ],
    installed_circuits: withInputDeclaration
      ? [
          {
            supply_id: 'route',
            protective_edge_id: 'main.fuse',
            assumption_id: 'inventory',
            working_voltage_v: { min: 24, max: 24 },
            continuous_load_a: 5,
            maximum_drop_v: 1,
            runs: [],
          },
        ]
      : [],
  };
  return sys(
    [
      ['battery', battery],
      ['converter', converter],
      ['main', fuse],
      ...(output === 'none'
        ? []
        : [['branch', output === 'passive' ? holder : fuse] as [string, ComponentLibraryRecord]]),
    ],
    graph,
    {
      project_demands: [
        {
          id: 'demand',
          domain_id: 'branch',
          required_power_w: 60,
          provenance: { requirement_id: 'load', pointer: '/load' },
        },
      ],
      supplies: [
        {
          id: 'route',
          from: 'battery.binding',
          to: 'demand',
          edge_ids: graph.edges.map((e) => e.id),
          required_power_w: 60,
        },
      ],
    },
  );
};

describe('source and reverse-feed obligations in the production passport', () => {
  it('discovers separate output obligations independently of installed-circuit declarations', () => {
    for (const input of [false, true]) {
      const result = dual('none', input);
      expect(coverage(result, 'battery.binding').inputs).toMatchObject({
        source_side_exposed_edge_ids: ['main.lead'],
        coverage: [
          { wire_edge_id: 'main.lead', disposition: 'source_side_exposed' },
          { wire_edge_id: 'main.load', disposition: 'unqualified_device_or_scope' },
        ],
      });
      expect(coverage(result, 'converter.output')).toMatchObject({
        status: 'blocked',
        inputs: {
          domain_id: 'branch',
          coverage: [{ wire_edge_id: 'out.lead', disposition: 'uncovered_fault_path' }],
        },
      });
    }
  });
  it('distinguishes a candidate output fuse from a holder offered as the primary device', () => {
    expect(coverage(dual('primary'), 'converter.output')).toMatchObject({
      status: 'unresolved',
      inputs: {
        source_side_exposed_edge_ids: ['out.lead'],
        coverage: [
          { wire_edge_id: 'out.lead', disposition: 'source_side_exposed' },
          {
            wire_edge_id: 'out.load',
            candidate_protective_edges: ['out.fuse'],
            qualified_protective_edges: [],
          },
        ],
      },
    });
    expect(coverage(dual('passive'), 'converter.output')).toMatchObject({
      status: 'blocked',
      inputs: { rejected_passive_protection_edges: ['out.fuse'] },
    });
  });
  it('walks both the normal and reverse wire directions for independent sources', () => {
    const result = sys(
      [
        ['product.a', battery],
        ['product.b', battery],
      ],
      {
        source_protection: inventory,
        domains: [domain('house', 24)],
        bindings: [
          bind('battery.a', 'product.a', 'battery.out', 'house'),
          bind('battery.b', 'product.b', 'battery.out', 'house'),
        ],
        edges: [wire('shared.cable', 'battery.a', 'battery.b')],
      },
    );
    expect(coverage(result, 'battery.a').inputs).toMatchObject({
      other_possible_sources: ['battery.b'],
      coverage: [{ wire_edge_id: 'shared.cable', status: 'blocked' }],
    });
    expect(coverage(result, 'battery.b').inputs).toMatchObject({
      other_possible_sources: ['battery.a'],
      coverage: [{ wire_edge_id: 'shared.cable', status: 'blocked' }],
    });
  });
  it('uses an applicable integral protection envelope and exact fitted two-leg return', () => {
    const record = fixture('integral-out', {
      product_role: 'battery',
      ports: [port('output', 'output'), port('return', 'input')],
      connection_points: [{ id: 'source.positive' }],
      source_refs: ownership,
      integral_source_protection: [
        {
          port_id: 'output',
          domain: 'dc',
          source_ref_id: 'manufacturer.manual',
          working_voltage_v: 30,
          maximum_fault_a: 50,
          maximum_clearing_s: 0.01,
          protected_conductor_minimum_a: 10,
          dc_time_constant_max_ms: 2,
        },
      ],
    });
    const load = fixture('integral-load', {
      ports: [port('load.in', 'input'), port('load.return', 'input')],
      connection_points: [{ id: 'load.positive' }],
    });
    const leg = {
      material: 'copper',
      area_mm2: 4,
      length_m: 1,
      insulation_type: 'project fixture',
      insulation_voltage_v: 30,
      thermal: {
        assumption_id: 'inventory',
        ambient_c: 20,
        routing: 'fixture',
        bundle_size: 1,
        terminal_temperature_basis_c: 60,
        ampacity_a: 14,
        maximum_clearing_s: 1,
        withstand_a2s: 30,
      },
    };
    const graph: InstalledPowerTopology = {
      domains: [domain('house', 24)],
      edges: [wire('lead', 'source.out', 'load.in')],
      bindings: [
        bind('source.out', 'source', 'output', 'house'),
        bind('load.in', 'load', 'load.in', 'house'),
        bind('source.return', 'source', 'return', 'house'),
        bind('load.return', 'load', 'load.return', 'house'),
      ],
      source_protection: {
        ...inventory,
        integral_uses: [
          {
            source_endpoint_id: 'source.out',
            wire_edge_ids: ['lead'],
            maximum_voltage_v: 24,
            prospective_fault_a: 40,
            allowable_clearing_s: 0.02,
            dc_time_constant_ms: 1,
            assumption_id: 'inventory',
          },
        ],
      },
      fitted_conductors: [
        {
          wire_edge_id: 'lead',
          outgoing: leg,
          return_leg: leg,
          return_endpoints: ['source.return', 'load.return'],
          return_link_ids: ['closed.return'],
          terminations: [
            {
              endpoint_id: 'source.out',
              point_id: 'source.positive',
              conductor: 'positive',
              mating_verified: true,
            },
            {
              endpoint_id: 'load.in',
              point_id: 'load.positive',
              conductor: 'positive',
              mating_verified: true,
            },
          ],
        },
      ],
      return_links: [
        {
          id: 'closed.return',
          from: 'source.return',
          to: 'load.return',
          potential: 'dc_negative',
          kind: 'conductor',
          assumption_id: 'inventory',
          continuity: 'confirmed',
          conductor_run_id: 'lead',
        },
      ],
    };
    expect(
      coverage(
        sys(
          [
            ['source', record],
            ['load', load],
          ],
          graph,
        ),
        'source.out',
      ),
    ).toMatchObject({
      status: 'satisfied',
      inputs: { coverage: [{ wire_edge_id: 'lead', disposition: 'qualified_integral' }] },
    });
    const actual = graph.source_protection!.integral_uses![0]!;
    const claimed = (rows: NonNullable<typeof graph.source_protection>['integral_uses']) =>
      coverage(
        sys(
          [
            ['source', record],
            ['load', load],
          ],
          { ...graph, source_protection: { ...inventory, integral_uses: rows } },
        ),
        'source.out',
      ).status;
    expect(claimed([{ ...actual, maximum_voltage_v: 12 }])).toBe('blocked');
    expect(claimed([actual, { ...actual, prospective_fault_a: 80 }])).toBe('blocked');
    const lower = fixture('integral-out', {
      product_role: 'battery',
      ports: record.ports,
      connection_points: record.connection_points,
      source_refs: ownership,
      electrical: { continuous_discharge_current_a: 10 },
    });
    expect(
      coverage(
        sys(
          [
            ['source', lower],
            ['load', load],
          ],
          graph,
        ),
        'source.out',
      ).status,
    ).toBe('unresolved');
  });
});

it('calculates the actual shared feeder scenario from simultaneous routes, independent of fuse labels', () => {
  const topology: InstalledPowerTopology = {
    domains: [domain('house', 24)],
    bindings: [
      bind('main.in', 'main', 'fuse.in', 'house'),
      bind('main.out', 'main', 'fuse.out', 'house'),
    ],
    edges: [
      wire('feed', 'house', 'main.in'),
      feed('main.fuse', 'main', 'main.in', 'main.out'),
      wire('branch.one', 'main.out', 'load.one'),
      wire('branch.two', 'main.out', 'load.two'),
    ],
    installed_circuits: [
      {
        supply_id: 'one',
        protective_edge_id: 'main.fuse',
        assumption_id: 'inventory',
        working_voltage_v: { min: 24, max: 24 },
        continuous_load_a: 9,
        maximum_drop_v: 1,
        runs: [],
      },
    ],
  };
  const result = sys([['main', fuse]], topology, {
    operating_point: {
      version: 'engineering-operating-point.v1',
      coincident_load_ids: ['load.one', 'load.two'],
      external_supplies: [
        {
          domain_id: 'house',
          voltage_v: 24,
          current_limit_a: 30,
          power_limit_w: 720,
          assumption_id: 'inventory',
        },
      ],
    },
    supplies: [
      {
        id: 'one',
        from: 'house',
        to: 'load.one',
        edge_ids: ['feed', 'main.fuse', 'branch.one'],
        required_power_w: 120,
      },
      {
        id: 'two',
        from: 'house',
        to: 'load.two',
        edge_ids: ['feed', 'main.fuse', 'branch.two'],
        required_power_w: 120,
      },
    ],
    project_demands: ['load.one', 'load.two'].map((id) => ({
      id,
      domain_id: 'house',
      required_power_w: 120,
      provenance: { requirement_id: id, pointer: '/loads' },
    })),
  });
  expect(result.decisions.find((d) => d.id === 'shared-feeder-demand:main.fuse')).toMatchObject({
    status: 'blocked',
    inputs: { point: { amps: 10, watts: 240, basis: 'explicit_coincident_point' } },
  });
  const rows = [
    { route_id: 'a', source_endpoint_id: 'battery', demand_endpoint_id: 'x', watts: 75 },
    { route_id: 'b', source_endpoint_id: 'battery', demand_endpoint_id: 'y', watts: 24 },
  ];
  expect(routedCurrent(rows, false, 24, 1)).toMatchObject({
    amps: null,
    known_individual_max_a: 3.125,
  });
  expect(routedCurrent([{ ...rows[0]!, watts: 60 }], true, 12, 1).amps).toBe(5);
});
