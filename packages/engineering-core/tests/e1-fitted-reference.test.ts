import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import { generateArchitectures } from '../src/architecture-generation.js';
import { evaluateChargingBus, type ChargingControlPlan } from '../src/charging-control.js';
import { exactOperatingSnapshot } from '../src/fitted-operating-model.js';
import {
  evaluateInstalledSystem,
  parseEngineeringPassport,
  serializeEngineeringPassport,
} from '../src/engineering-passport.js';
import { bindProductSelection, evaluateProductSelection } from '../src/product-selection.js';
import {
  evaluateRecommendation,
  parseRecommendation,
  recommendationPolicy,
  serializeRecommendation,
  type SelectionOptionSource,
} from '../src/recommendation.js';
import {
  addFixtureTerminals,
  fittedDcProtection,
  fittedProtectionAssumption,
  fixtureTerminalEquipment,
} from './fixtures/fitted-protection.js';
import { completeSyntheticEnergyFixture } from './fixtures/operational-products.js';
import { recommendationRequest } from './fixtures/recommendation.js';
import { batteryProduct, converterProduct } from './fixtures/selection.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type { InstalledCircuitWitness, TerminalRating } from '../src/installed-circuit.js';
import type { InstalledPowerBinding, InstalledPowerEdge } from '../src/installed-power-topology.js';
import type { InstalledReturnLink } from '../src/installed-return-path.js';

function directionalSource(external = false): SelectionOptionSource {
  const battery = batteryProduct();
  const converter = converterProduct();
  const generation = generateArchitectures({
    schema_version: '2.0.0',
    assumptions: [fittedProtectionAssumption],
    requirements: {
      id: 'fixture.e1.directional',
      fixed_house_voltage_v: 24,
      storage: { required: true },
      loads: [{ id: 'load', domain: { kind: 'dc', nominal_voltage_v: 12 }, required_power_w: 60 }],
      charging_sources: [],
    },
  });
  const candidate = generation.candidates[0]!;
  const catalog = [
    addFixtureTerminals(
      {
        ...battery,
        electrical: { nominal_voltage_v: 24 },
        battery: { ...battery.battery!, nominal_energy_wh: 2400 },
        ports: [{ ...battery.ports![0]!, voltage_v: 24, current_a: 10 }],
      },
      ['battery'],
    ),
    addFixtureTerminals(
      {
        ...converter,
        efficiency_fraction: 0.8,
        ports: converter.ports!.map((port) => ({ ...port, current_a: 10 })),
      },
      ['out'],
    ),
  ].map((record) =>
    verifySyntheticRecord(
      external
        ? fittedEquipment(
            {
              ...record,
              ports: record.ports?.map((port) => ({
                ...port,
                circuit_operating_envelopes: [
                  port.direction === 'input'
                    ? envelope('demand', 'load', 24, 75)
                    : envelope('available', 'source', port.voltage_v as number),
                ],
              })),
            },
            true,
          )
        : record,
    ),
  );
  const selection = evaluateProductSelection({
    schema_version: '1.0.0',
    generation,
    candidate_id: candidate.id,
    corpus: catalog,
    fixed_existing: [],
    assemblies: [],
  });
  const bindings = candidate.topology.bindings.map((binding) => ({
    endpoint: binding.id,
    instance: binding.role_id,
    domain: binding.domain_id,
    port: binding.role_id === 'storage' ? 'battery' : binding.domain_id === 'house' ? 'in' : 'out',
  }));
  const load = candidate.demand_endpoints[0]!;
  const endpoints = [
    ...candidate.topology.domains.map((domain) => ({ endpoint: domain.id, domain: domain.id })),
    { endpoint: load.id, domain: load.domain_id },
  ].map((end) => ({ ...end, logical: true, port: 'post', instance: 'terminal.' + end.endpoint }));
  const records = candidate.topology.domains.map((domain) => {
    const record = {
      ...fixtureTerminalEquipment(domain.nominal_voltage_v!),
      id: 'fixture.e1.terminal.' + domain.id,
    };
    return verifySyntheticRecord(
      external
        ? fittedEquipment(
            {
              ...record,
              ports: record.ports?.map((port) => ({
                ...port,
                circuit_operating_envelopes: [
                  envelope('demand', 'load', domain.nominal_voltage_v!, 60),
                ],
              })),
            },
            true,
          )
        : record,
    );
  });
  const wires = candidate.topology.edges.filter((edge) => edge.kind === 'wire');
  const all = [...bindings, ...endpoints];
  const source = (domain: string, port: string, voltage: number) => ({
    endpoint: bindings.find((binding) => binding.domain === domain && binding.port === port)!
      .endpoint,
    wires: wires
      .filter((wire) => all.find((end) => end.endpoint === wire.from)?.domain === domain)
      .map((wire) => wire.id),
    voltage,
  });
  const fitted = fittedDcProtection(wires, all, [
    source('house', 'battery', 24),
    source(load.domain_id, 'out', 12),
  ]);
  return {
    selection,
    handoff: {
      evaluation_hours: 2,
      project_demand_schedules: [
        { demand_id: load.id, schedule: [{ state: 'active', duration_hours: 2 }] },
      ],
      fitted_wiring: {
        ...fitted,
        component_records: records,
        component_instances: endpoints.map((end) => ({
          id: end.instance,
          component_id: 'fixture.e1.terminal.' + end.domain,
          status: 'selected',
        })),
      },
    },
  };
}

const faultAssumption = fittedProtectionAssumption.id;
const range = (min: number, max: number) => ({ min, max });
const fixtureSource = {
  id: 'fixture.e1.fitted',
  title: 'Project-authored synthetic device and terminal envelopes',
  fact_ids: ['fixture.e1.terminals'],
};
const fixtureAmbient = range(10, 30);

function fittedEquipment(
  record: ComponentLibraryRecord,
  withReturns: boolean,
): ComponentLibraryRecord {
  const terminalDomain = record.ports?.[0]?.domain === 'ac' ? 'ac' : 'dc';
  const terminal: TerminalRating = {
    source_ref_ids: [fixtureSource.id],
    ambient_c: fixtureAmbient,
    materials: ['copper'],
    area_mm2: range(2, 6),
    insulation_types: ['fixture insulation'],
    torque_nm: range(1, 2),
    rating_temperature_c: 60,
    maximum_temperature_c: 75,
    mating_family: 'fixture lug',
    working_voltage_v: 60,
    domain: terminalDomain,
    continuous_a: 14,
    withstand_a2s: 60,
  };
  const base = record.ports!;
  const ports = withReturns
    ? [
        ...base,
        ...base.map((port) => ({
          id: port.id + '.return',
          domain: 'dc' as const,
          direction: 'input' as const,
          voltage_v: port.voltage_v,
        })),
      ]
    : base;
  return {
    ...record,
    source_refs: [...(record.source_refs ?? []), fixtureSource],
    ports,
    connection_points: ports.map((port) => ({
      id: port.id + '.terminal',
      port_id: port.id,
      termination_rating: terminal,
    })),
    physical_connection_model: {
      version: 'physical-connection-model.v1',
      terminals: ports.map((port) => ({
        point_id: port.id + '.terminal',
        conductor:
          terminalDomain === 'ac'
            ? 'ac_line'
            : port.id.endsWith('.return')
              ? 'negative'
              : 'positive',
        label: port.id,
        source_fact_ids: ['fixture.e1.terminals'],
      })),
      groups: ports.map((port) => ({
        id: port.id,
        domain: terminalDomain,
        port_id: port.id,
        terminal_ids: [port.id + '.terminal'],
        source_fact_ids: ['fixture.e1.terminals'],
      })),
    },
  };
}
const envelope = (id: string, use: 'source' | 'load', voltage: number, watts?: number) => ({
  id,
  use,
  source_ref_ids: [fixtureSource.id],
  voltage_v: range(voltage - 1, voltage + 1),
  ...(watts === undefined ? { continuous_a: 10 } : { continuous_w: watts }),
});
function breaker(
  voltage: number,
  variant: 'primary' | 'supplemental' | 'ac' | 'passive' | 'unverified',
) {
  const domain = variant === 'ac' ? 'ac' : 'dc';
  const fault = {
    prospective_a: range(30, 50),
    voltage_v: range(voltage - 1, voltage + 1),
    ...(domain === 'dc'
      ? { dc_time_constant_ms: range(0, 2) }
      : { ac_power_factor: range(0.8, 1) }),
  };
  return verifySyntheticRecord(
    fittedEquipment(
      {
        id: 'fixture.e1.breaker.' + voltage,
        manufacturer: 'Project-authored fixture',
        model: 'Synthetic breaker ' + voltage,
        verification_status: variant === 'unverified' ? 'unverified' : 'verified',
        product_role: variant === 'passive' ? 'fuse_holder' : 'breaker',
        ports: ['line', 'load'].map((id) => ({
          id,
          domain,
          direction: 'bidirectional',
          voltage_v: voltage,
        })),
        conductive_relationships: [
          {
            id: 'series',
            participants: [
              { kind: 'port', id: 'line' },
              { kind: 'port', id: 'load' },
            ],
          },
        ],
        ...(variant === 'passive'
          ? {}
          : {
              protection: {
                instances: [
                  {
                    id: 'primary',
                    function: 'overcurrent',
                    application: 'external_circuit',
                    target: { kind: 'conductive_relationship', id: 'series' },
                  },
                ],
              },
              circuit_protection: {
                kind: 'breaker',
                protection_id: 'primary',
                applications: [
                  {
                    domain,
                    source_ref_ids: [fixtureSource.id],
                    ambient_c: fixtureAmbient,
                    working_voltage_v: voltage + 1,
                    continuous_a: 10,
                    standard: 'Synthetic operating envelope',
                    use: variant === 'supplemental' ? 'supplemental' : 'primary',
                    interruption: fault,
                    total_clearing: { ...fault, maximum_s: 0.01, maximum_a2s: 20 },
                    overload_clearing: {
                      ...fault,
                      prospective_a: range(11, 30),
                      maximum_s: 0.1,
                      maximum_a2s: 45,
                    },
                    ride_through: { tested_current_a: range(5, 10), minimum_s: 0.04 },
                    breaker: {
                      poles_in_series: 1,
                      direction: 'line_to_load',
                      ...(domain === 'dc' ? { polarity: 'positive' as const } : {}),
                      line_port_id: 'line',
                    },
                  },
                ],
              },
            }),
      },
      false,
    ),
  );
}

function externalSource(
  variant:
    | 'primary'
    | 'supplemental'
    | 'ac'
    | 'passive'
    | 'unverified'
    | 'missing-output'
    | 'reverse'
    | 'missing-fault' = 'primary',
): SelectionOptionSource {
  const source = directionalSource(true);
  const { selection } = source;
  const candidate = selection.input.generation.candidates[0]!;
  const topology = candidate.topology;
  const demand = candidate.demand_endpoints[0]!;
  const converter = topology.bindings.find((b) => b.domain_id === demand.domain_id)!;
  const input = topology.bindings.find(
    (b) => b.role_id === converter.role_id && b.domain_id === 'house',
  )!;
  const battery = topology.bindings.find((b) => b.role_id === 'storage')!;
  const end = (binding: typeof battery, port: string) => ({
    endpoint: binding.id,
    instance: binding.role_id,
    port,
    domain: binding.domain_id,
  });
  const logical = [
    ...topology.domains.map((d) => ({ endpoint: d.id, domain: d.id })),
    {
      endpoint: demand.id,
      domain: demand.domain_id,
    },
  ].map((entry) => ({
    ...entry,
    logical: true,
    port: 'post',
    instance: 'terminal.' + entry.endpoint,
  }));
  const circuitRoute = topology.routes.find((route) => route.to === demand.id)!;
  const originalWires = topology.edges.filter((edge) => edge.kind === 'wire');
  const zones = [
    {
      id: 'input',
      voltage: 24,
      domain_id: 'house',
      source: end(battery, 'battery'),
      sink: end(input, 'in'),
      continuous: 3.2,
    },
    {
      id: 'output',
      voltage: 12,
      domain_id: demand.domain_id,
      source: end(converter, 'out'),
      sink: logical.find((x) => x.endpoint === demand.id)!,
      continuous: 5.1,
    },
  ];
  const devices = zones
    .filter((zone) => zone.id !== 'output' || variant !== 'missing-output')
    .map((zone) => {
      const orig = originalWires.find((w) => w.to === zone.sink.endpoint)!;
      const record = breaker(
        zone.voltage,
        zone.id === 'input' || ['missing-output', 'reverse', 'missing-fault'].includes(variant)
          ? 'primary'
          : (variant as 'primary' | 'supplemental' | 'ac' | 'passive' | 'unverified'),
      );
      const instance = 'fitted.breaker.' + zone.id;
      const reverse = variant === 'reverse' && zone.id === 'output';
      const bindings = [reverse ? 'load' : 'line', reverse ? 'line' : 'load'].map((port) => ({
        id: instance + '.' + port,
        instance_id: instance,
        port_id: port,
        domain_id: zone.domain_id,
      }));
      const [line, load] = bindings;
      const edges: Exclude<InstalledPowerEdge, { kind: 'power_path' }>[] = [
        { id: instance + '.before', kind: 'wire', from: orig.from, to: line!.id },
        {
          id: instance + '.device',
          kind: 'conductive',
          from: line!.id,
          to: load!.id,
          instance_id: instance,
          relationship_id: 'series',
        },
        { id: instance + '.after', kind: 'wire', from: load!.id, to: orig.to },
      ];
      return {
        ...zone,
        instance,
        record,
        bindings,
        wire_edge_id: orig.id,
        from: orig.from,
        to: orig.to,
        edges,
      };
    });
  const baseEndpoints = [
    end(battery, 'battery'),
    end(input, 'in'),
    end(converter, 'out'),
    ...logical,
  ];
  const newPorts = devices.flatMap((device) =>
    device.bindings.map((b) => ({
      endpoint: b.id,
      port: b.port_id,
      instance: b.instance_id,
      domain: b.domain_id,
    })),
  );
  const wires = [
    ...originalWires.filter((wire) => !devices.some((d) => d.wire_edge_id === wire.id)),
    ...devices.flatMap((device) => device.edges.filter((edge) => edge.kind === 'wire')),
  ];
  const downstreamWireIds = new Set(devices.map((device) => device.edges[2]!.id));
  const endpointDomain = (endpoint: string) =>
    [...baseEndpoints, ...newPorts].find((e) => e.endpoint === endpoint)?.domain;
  const fitted = fittedDcProtection(
    wires,
    [...baseEndpoints, ...newPorts],
    zones
      .map((zone) => ({
        endpoint: zone.source.endpoint,
        voltage: zone.voltage,
        wires: wires
          .filter(
            (w) =>
              endpointDomain(w.from) === zone.domain_id &&
              !downstreamWireIds.has(w.id) &&
              (variant !== 'missing-output' || zone.id === 'input'),
          )
          .map((w) => w.id),
      }))
      .filter((use) => use.wires.length),
  );
  const returnBindings: InstalledPowerBinding[] = [];
  const downstreamReturns: InstalledReturnLink[] = [];
  const circuits: InstalledCircuitWitness[] = devices.map((device) => {
    const wireId = device.edges[2]!.id;
    const run = fitted.fitted_conductors.find((item) => item.wire_edge_id === wireId)!;
    const terminal = (
      endpoint_id: string,
      point_id: string,
      conductor: 'positive' | 'negative',
    ) => ({
      endpoint_id,
      point_id,
      conductor,
      torque_nm: 1.5,
      mating_family: 'fixture lug',
      mating_verified: true,
    });
    // The outgoing and return conductors in this hypothetical run have separate
    // terminal points. Both use the same explicit material and ambient premise.
    const returnEnds = [device.source, device.sink].map((end) => {
      const port = end.port + '.return';
      const id = 'return.' + end.endpoint;
      returnBindings.push({ id, instance_id: end.instance, port_id: port, domain_id: end.domain });
      return terminal(id, port + '.terminal', 'negative');
    });
    const link = 'pair.' + wireId;
    downstreamReturns.push({
      id: link,
      from: returnEnds[0]!.endpoint_id,
      to: returnEnds[1]!.endpoint_id,
      potential: 'dc_negative',
      kind: 'conductor',
      assumption_id: faultAssumption,
      continuity: 'confirmed',
      conductor_run_id: wireId,
    });
    const leg = {
      ...run.outgoing,
      conductor_temperature_c: 30,
      resistance: {
        assumption_id: faultAssumption,
        reference_temperature_c: 20,
        resistivity_ohm_mm2_per_m: 0.018,
        temperature_coefficient_per_c: 0.004,
      },
      thermal: { ...run.outgoing.thermal!, withstand_a2s: 60 },
    };
    return {
      supply_id: circuitRoute.id,
      protective_edge_id: device.edges[1]!.id,
      assumption_id: faultAssumption,
      working_voltage_v: range(device.voltage, device.voltage),
      continuous_load_a: device.continuous,
      maximum_drop_v: 0.2,
      ambient_c: 20,
      ...(variant === 'missing-fault' && device.id === 'output'
        ? {}
        : {
            fault: {
              prospective_a: range(35, 45),
              dc_time_constant_ms: 1,
              maximum_clearing_s: 0.02,
              basis_id: faultAssumption,
              feed_endpoints: [device.source.endpoint],
            },
          }),
      overload: { current_a: range(12, 20), maximum_clearing_s: 0.2 },
      inrush: { peak_a: 8, duration_s: 0.02 },
      breaker: { poles_in_series: 1, polarity: 'positive' },
      sizing: {
        coverage_assumption_id: faultAssumption,
        backfeed: 'excluded',
        cases: [
          {
            id: 'steady',
            direction: 'forward',
            sources: [{ binding_id: device.source.endpoint, envelope_id: 'available' }],
            loads: [
              {
                binding_id: ('logical' in device.sink ? 'fitted.' : '') + device.sink.endpoint,
                envelope_id: 'demand',
              },
            ],
          },
        ],
      },
      runs: [
        {
          ...run,
          outgoing: leg,
          return_leg: leg,
          return_basis_id: faultAssumption,
          return_endpoints: returnEnds.map((t) => t.endpoint_id),
          return_link_ids: [link],
          return_terminations: returnEnds,
          terminations: run.terminations?.map((t) =>
            terminal(t.endpoint_id, t.point_id!, 'positive'),
          ),
        },
      ],
    };
  });
  return {
    selection,
    handoff: {
      ...source.handoff,
      fitted_wiring: {
        ...source.handoff.fitted_wiring,
        ...fitted,
        bindings: [...fitted.bindings, ...devices.flatMap((d) => d.bindings), ...returnBindings],
        component_records: [
          ...source.handoff.fitted_wiring!.component_records!,
          ...devices.map((d) => d.record),
        ],
        component_instances: [
          ...source.handoff.fitted_wiring!.component_instances!,
          ...devices.map((d) => ({
            id: d.instance,
            component_id: d.record.id,
            status: 'installed' as const,
          })),
        ],
        fitted_conductors: fitted.fitted_conductors.filter(
          (run) => !downstreamWireIds.has(run.wire_edge_id),
        ),
        return_links: [
          ...fitted.return_links.filter((link) => !downstreamWireIds.has(link.conductor_run_id!)),
          ...downstreamReturns,
        ],
        installed_circuits: circuits,
        route_refinement: {
          version: 'fitted-route-refinement.v1',
          selection_digest: selection.result_digest,
          candidate_id: candidate.id,
          segments: devices.map(({ wire_edge_id, from, to, domain_id, edges }) => ({
            wire_edge_id,
            from,
            to,
            domain_id,
            edges,
          })),
        },
      },
    },
  };
}

function shoreSource(loadA: number, batteryA: number, dispatchedA?: number): SelectionOptionSource {
  const fixture = completeSyntheticEnergyFixture(2, 60, 100, 12, {
    kind: 'shore',
    start_h: 0,
    end_h: 2,
    input_w: 400,
  });
  const req = fixture.requirements.requirements;
  const { operational_plan: _plan, ...pointRequirements } = req;
  // This is a new instantaneous operating case. The fixture's separate time
  // series and modified wiring are intentionally outside this handoff.
  const generation = generateArchitectures({
    ...fixture.requirements,
    requirements: {
      ...pointRequirements,
      loads: loadA === 0 ? [] : [{ ...req.loads[0]!, required_power_w: 12 * loadA }],
      charging_sources: req.charging_sources.map(
        ({ required_output_power_w: _initial, ...source }) => ({
          ...source,
          ...(dispatchedA === undefined ? {} : { required_output_power_w: 12 * dispatchedA }),
        }),
      ),
      operating_point: {
        ...req.operating_point,
        coincident_load_ids: loadA === 0 ? [] : ['load'],
      },
    },
  });
  const upstream = fixture.selection.input.functional_engineering!;
  const functional = {
    ...upstream.context,
    uses: upstream.context.uses.map((use) => {
      if (use.id === 'battery-use')
        return { ...use, mode: 'charge', direction: 'reverse' as const, current_a: batteryA };
      const { current_a: _i, output_power_w: _p, charger_input_a: _ac, ...charger } = use;
      return {
        ...charger,
        ...(dispatchedA === undefined
          ? {}
          : {
              current_a: dispatchedA,
              output_power_w: 12 * dispatchedA,
              charger_input_a: (12 * dispatchedA) / (0.8 * 120),
            }),
      };
    }),
  };
  const selection = evaluateProductSelection({
    ...fixture.selection.input,
    generation,
    candidate_id: generation.candidates[0]!.id,
    functional_engineering: { ...upstream, context: functional },
  });
  return {
    selection,
    handoff: {
      functional_engineering: functional,
      installed_operating: {
        version: 'installed-operating-scenario.v1',
        uses: [{ instance_id: 'storage', battery: { operation: 'charge' } }],
      },
    },
  };
}

describe('E1 fitted reference subproofs', () => {
  // This exercises two complete admissions and several strict recommendation
  // and Passport replays. The budget is for the fixture, not an engineering bound.
  it('binds an ordinary fixed conversion efficiency to the installed forward power balance', async () => {
    const rows = [
      ['DC input port in', '23 to 25 VDC'],
      ['DC output port out', '11 to 13 VDC'],
      ['DC input port in: maximum operating current', '10 A'],
      ['DC output port out: maximum operating current', '9 A'],
      ['DC output port out: maximum operating power', '120 W'],
      ['DC conversion path convert', 'From in to out; isolated'],
      ['Fixed efficiency on DC conversion path convert', '80 % across the stated operating range'],
      ['Connection point in.terminal on port in', 'Field conductor terminal'],
      ['Connection point out.terminal on port out', 'Field conductor terminal'],
    ] as const;
    const prepare = (
      model: string,
      code: string,
      entries: readonly (readonly [string, string])[],
    ) => prepareHtmlProduct(model, code, entries, 'Fictional Loon Equipment', 'table');
    const root = await mkdtemp(join(tmpdir(), 'ordinary-dc-power-balance-'));
    try {
      const direct = await admitTestProduct(
        await prepare('Loon Regulated Converter', 'LC-26', rows),
        root,
        {
          approved_fields: [
            'ports',
            'power_paths',
            'connection_points',
            'capabilities',
            'efficiency_fraction',
          ],
          category: 'other',
          product_role: 'dc_dc_converter',
        },
      );
      const typical = await prepare(
        'Loon Conversion Observation',
        'LC-27',
        rows.map(([label, value]) => [
          label,
          label.startsWith('Fixed efficiency') ? '80 % typical' : value,
        ]),
      );
      expect(typical.bridge.candidate?.component_data).not.toHaveProperty('efficiency_fraction');
      const baseline = evaluateRecommendation(recommendationRequest([directionalSource()]))
        .options[0]!.passport;
      const fitted = (replacement: ComponentLibraryRecord) => {
        const input = JSON.parse(
          JSON.stringify(baseline.input, (_key, value) =>
            value === 'fixture.converter' ? replacement.id : value,
          ),
        ) as typeof baseline.input;
        return evaluateInstalledSystem(
          input,
          baseline.component_bindings.map(({ record }) =>
            record.id === 'fixture.converter' ? replacement : record,
          ),
        );
      };
      const passport = fitted(direct.verified);
      const pending = fitted(direct.unverified);
      const conversion = (proof: typeof passport) =>
        proof.calculations.find(({ id }) => id.startsWith('conversion:supply.'));
      expect(conversion(passport)?.output).toMatchObject({ inputPowerW: 75, currentA: 3.125 });
      expect(conversion(pending)).toBeUndefined();
      const inputLimited = await admitTestProduct(
        await prepare(
          'Loon Input-limited Converter',
          'LC-28',
          rows.map(([label, value]) => [
            label,
            label === 'DC input port in: maximum operating current' ? '5 A' : value,
          ]),
        ),
        root,
        {
          approved_fields: [
            'ports',
            'power_paths',
            'connection_points',
            'capabilities',
            'efficiency_fraction',
          ],
          category: 'other',
          product_role: 'dc_dc_converter',
        },
      );
      const sharedConverter = (
        powers: readonly number[],
        record = direct.verified,
        historical?: typeof exactOperatingSnapshot,
      ) => {
        const original = directionalSource().selection.input;
        const generation = generateArchitectures({
          ...original.generation.input,
          requirements: {
            ...original.generation.input.requirements,
            loads: powers.map((power, index) => ({
              id: `branch-${index + 1}`,
              domain: { kind: 'dc', nominal_voltage_v: 12 },
              required_power_w: power,
            })),
            operating_point: {
              version: 'engineering-operating-point.v1',
              coincident_load_ids: powers.map((_, index) => `branch-${index + 1}`),
              external_supplies: [],
            },
          },
        });
        const selection = evaluateProductSelection({
          ...original,
          generation,
          candidate_id: generation.candidates[0]!.id,
          corpus: original.corpus.map((candidate) =>
            candidate.id === 'fixture.converter' ? record : candidate,
          ),
        });
        return evaluateRecommendation(
          recommendationRequest([{ selection, handoff: {} }]),
          undefined,
          historical,
        );
      };
      const shared = (proof: typeof passport) =>
        proof.decisions.find(({ id }) => id.startsWith('shared:'));
      const positive = sharedConverter([60, 48]);
      const outputBlocked = sharedConverter([60, 60]);
      const inputBlocked = sharedConverter([60, 48], inputLimited.verified);
      const historical = sharedConverter([60, 60], direct.verified, exactOperatingSnapshot);
      expect(positive.engine_revision).toBe('recommendation/1.4.0');
      expect(shared(positive.options[0]!.passport)).toMatchObject({
        status: 'satisfied',
        inputs: {
          total_output_w: 108,
          limits: expect.arrayContaining([
            { quantity: 'output_a', known_minimum: 9, port_limit: 9, path_limit: null },
            { quantity: 'input_w', known_minimum: 135, port_limit: null, path_limit: null },
          ]),
        },
      });
      expect(outputBlocked.options[0]!.engineering_status).toBe('blocked');
      expect(shared(outputBlocked.options[0]!.passport)).toMatchObject({
        status: 'blocked',
        inputs: {
          total_output_w: 120,
          limits: expect.arrayContaining([
            { quantity: 'output_a', known_minimum: 10, port_limit: 9, path_limit: null },
          ]),
        },
      });
      expect(shared(inputBlocked.options[0]!.passport)).toMatchObject({
        status: 'blocked',
        inputs: {
          total_output_w: 108,
          limits: expect.arrayContaining([
            { quantity: 'input_a', known_minimum: 5.625, port_limit: 5, path_limit: null },
          ]),
        },
      });
      const positivePassport = positive.options[0]!.passport;
      const missingRequest = JSON.parse(
        JSON.stringify(positivePassport.input),
      ) as typeof positivePassport.input;
      const lastDemand = missingRequest.requirements.project_demands!.at(-1)!;
      const withoutPower = <T extends { readonly required_power_w?: number }>({
        required_power_w: _power,
        ...rest
      }: T) => rest;
      const missing = evaluateInstalledSystem(
        {
          ...missingRequest,
          requirements: {
            ...missingRequest.requirements,
            project_demands: missingRequest.requirements.project_demands!.map((demand) =>
              demand.id === lastDemand.id ? withoutPower(demand) : demand,
            ),
            supplies: missingRequest.requirements.supplies.map((supply) =>
              supply.to === lastDemand.id ? withoutPower(supply) : supply,
            ),
          },
        },
        positivePassport.component_bindings.map(({ record }) => record),
      );
      expect(shared(missing)?.status).toBe('unresolved');
      expect(shared(historical.options[0]!.passport)?.status).toBe('satisfied');
      expect(historical.engine_revision).toBe('recommendation/1.3.1');
      expect(parseRecommendation(serializeRecommendation(historical))).toEqual(historical);
      expect(parseRecommendation(serializeRecommendation(outputBlocked))).toEqual(outputBlocked);
      expect(parseEngineeringPassport(serializeEngineeringPassport(positivePassport))).toEqual(
        positivePassport,
      );
      captureEngineeringProof('ordinary-fitted-fixed-dc-efficiency', {
        review: direct.review,
        typical_efficiency: typical.proposals.filter(
          ({ target }) => target === 'efficiency_fraction',
        ),
        passport,
        conversion: conversion(passport),
        pre_verification_conversion: conversion(pending) ?? null,
      });
      captureEngineeringProof('ordinary-coincident-dc-conversion', {
        review: direct.review,
        input_limited_review: inputLimited.review,
        positive,
        output_blocked: outputBlocked,
        input_blocked: inputBlocked,
        missing,
        historical,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 30_000);

  it('keeps a published directed limit adverse while source separation remains unresolved', async () => {
    const model = 'Fictional Brant Directed Converter';
    const rows = [
      ['DC input port in', '23 to 25 VDC'],
      ['DC output port out', '11 to 13 VDC'],
      ['DC input port in: maximum operating current', '5 A'],
      ['DC output port out: maximum operating power', '120 W'],
      ['DC conversion path convert', 'From in to out; isolated'],
      ['DC conversion path convert: Mode', 'Supply'],
      ['DC conversion path convert: Input voltage range', '23 to 25 VDC'],
      ['DC conversion path convert: Output voltage range', '11 to 13 VDC'],
      ['DC conversion path convert: Maximum input current', '5 A'],
      ['DC conversion path convert: Maximum input power', '80 W'],
      ['DC conversion path convert: Maximum output current', '10 A'],
      ['DC conversion path convert: Maximum output power', '120 W'],
      ['DC conversion path convert: Fixed efficiency', '80 %'],
    ] as const;
    const root = await mkdtemp(join(tmpdir(), 'ordinary-dc-rating-applicability-'));
    try {
      const published = await admitTestProduct(
        await prepareHtmlProduct(model, 'BR-24', rows, 'Fictional Brant Controls'),
        root,
        {
          approved_fields: ['ports', 'power_paths', 'capabilities'],
          category: 'other',
          product_role: 'dc_dc_converter',
        },
      );
      expect(published.verified.power_paths?.[0]?.dc_conversion?.maximum_input_w).toBe(80);
      const base = directionalSource().selection.input;
      const run = (
        watts: number,
        source_separation: 'confirmed' | 'unresolved',
        record = published.verified,
        historical?: typeof exactOperatingSnapshot,
        ambient?: number,
      ) => {
        const generation = generateArchitectures({
          ...base.generation.input,
          requirements: {
            ...base.generation.input.requirements,
            loads: base.generation.input.requirements.loads.map((row) => ({
              ...row,
              required_power_w: watts,
            })),
            operating_point: {
              version: 'engineering-operating-point.v1',
              coincident_load_ids: ['load'],
              external_supplies: [],
            },
          },
        });
        const candidate = generation.candidates[0]!;
        const edge = candidate.topology.edges.find(({ kind }) => kind === 'required_power_path')!;
        const selection = evaluateProductSelection({
          ...base,
          generation,
          candidate_id: candidate.id,
          corpus: base.corpus.map((value) => (value.id === 'fixture.converter' ? record : value)),
        });
        const recommendation = evaluateRecommendation(
          recommendationRequest([
            {
              selection,
              handoff: {
                fitted_wiring: {
                  directional_dc_conversion: [
                    {
                      edge_id: edge.id,
                      mode: 'supply',
                      enabled: true,
                      assumption_id: fittedProtectionAssumption.id,
                      source_separation,
                      ...(ambient === undefined
                        ? {}
                        : {
                            ambient_c: ambient,
                            ambient_assumption_id: fittedProtectionAssumption.id,
                          }),
                    },
                  ],
                },
              },
            },
          ]),
          undefined,
          historical,
        );
        return { selection, recommendation };
      };
      const exact = (proof: ReturnType<typeof run>) => proof.recommendation.options[0]!.passport;
      const check = (proof: ReturnType<typeof run>) =>
        exact(proof).decisions.find(({ code }) => code === 'independent_directional_dc_conversion');
      const positive = run(60, 'confirmed');
      const held = run(60, 'unresolved');
      const adverse = run(65, 'unresolved');
      const withheld = run(60, 'confirmed', published.unverified);
      const historical = run(65, 'unresolved', published.verified, exactOperatingSnapshot);
      expect(
        positive.selection.roles.every(({ candidates }) =>
          candidates.some(({ status }) => status === 'ELIGIBLE'),
        ),
      ).toBe(true);
      expect(check(positive)).toMatchObject({ status: 'satisfied', inputs: { input_power_w: 75 } });
      expect(check(held)?.status).toBe('unresolved');
      expect(check(adverse)).toMatchObject({ status: 'blocked', inputs: { input_power_w: 81.25 } });
      expect(check(withheld)?.status).toBe('unresolved');
      expect(check(historical)?.status).toBe('unresolved');
      expect(exact(positive).result.warnings).toContainEqual(
        expect.objectContaining({ code: 'published_directional_rating_conditions_unstated' }),
      );
      expect(parseRecommendation(serializeRecommendation(adverse.recommendation))).toEqual(
        adverse.recommendation,
      );
      expect(parseRecommendation(serializeRecommendation(historical.recommendation))).toEqual(
        historical.recommendation,
      );
      captureEngineeringProof('ordinary-directional-rating-applicability', {
        review: published.review,
        positive,
        held,
        adverse,
        withheld,
        historical,
      });
      const scopedRoot = join(root, 'scoped');
      await mkdir(scopedRoot);
      const scoped = await admitTestProduct(
        await prepareHtmlProduct(
          model,
          'BR-24',
          rows.map(([name, value]) =>
            name === 'DC conversion path convert: Maximum output power'
              ? [name + ' at ambient', '120 W at 0 to 40 °C']
              : [name, value],
          ),
          'Fictional Brant Controls',
        ),
        scopedRoot,
        {
          approved_fields: ['ports', 'power_paths', 'capabilities'],
          category: 'other',
          product_role: 'dc_dc_converter',
        },
      );
      expect(scoped.verified.power_paths?.[0]?.dc_conversion?.attribute_conditions).toEqual({
        maximum_output_w: { ambient_c: { min: 0, max: 40 } },
      });
      const inScope = run(60, 'confirmed', scoped.verified, undefined, 20);
      const missingAmbient = run(60, 'confirmed', scoped.verified);
      const outside = run(60, 'confirmed', scoped.verified, undefined, 50);
      const independent = run(65, 'unresolved', scoped.verified, undefined, 50);
      const pending = run(60, 'confirmed', scoped.unverified, undefined, 20);
      expect(check(inScope)?.status).toBe('satisfied');
      expect(check(missingAmbient)?.status).toBe('unresolved');
      expect(check(outside)).toMatchObject({
        status: 'unresolved',
        inputs: {
          input_power_w: 75,
          rating_applicability: expect.arrayContaining([
            expect.objectContaining({ attribute: 'maximum_output_w', status: 'outside_scope' }),
          ]),
        },
      });
      expect(check(independent)).toMatchObject({
        status: 'blocked',
        inputs: { input_power_w: 81.25 },
      });
      expect(check(pending)?.status).toBe('unresolved');
      expect(parseEngineeringPassport(serializeEngineeringPassport(exact(outside)))).toEqual(
        exact(outside),
      );
      captureEngineeringProof('ordinary-fitted-directed-dc-ambient', {
        review: scoped.review,
        in_scope: exact(inScope),
        missing_ambient: exact(missingAmbient),
        outside_scope: exact(outside),
        independent_input_limit: exact(independent),
        pending_authority: exact(pending),
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 30_000);

  it('carries separate 24 V and 12 V protection scopes and a 60 W forward point through recommendation', () => {
    const source = directionalSource();
    const request = recommendationRequest([source]);
    const result = evaluateRecommendation(request);
    const { passport } = result.options[0]!;
    expect(
      passport.calculations.find((c) => c.id.startsWith('conversion:supply.'))?.output,
    ).toMatchObject({ inputPowerW: 75, currentA: 3.125 });
    const zones = passport.decisions.filter((d) => d.code === 'source_derived_protection');
    expect(zones).toHaveLength(2);
    expect(zones.map((zone) => zone.status)).toEqual(['satisfied', 'satisfied']);
    expect(passport.result.installation_safety).toBe('not_evaluated');
    expect(parseEngineeringPassport(serializeEngineeringPassport(passport))).toEqual(passport);
    expect(parseRecommendation(serializeRecommendation(result))).toEqual(result);

    const input = passport.input;
    const topology = input.architecture.power_topology;
    const incomplete = evaluateInstalledSystem(
      {
        ...input,
        architecture: {
          ...input.architecture,
          power_topology: {
            ...topology,
            source_protection: { ...topology.source_protection!, inventory: 'partial' },
          },
        },
      },
      passport.component_bindings.map((p) => p.record),
    );
    expect(incomplete.decisions.filter((d) => d.code === 'source_derived_protection')).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 'unresolved' })]),
    );
  });

  it.each([
    { load: 5, battery: 10, dispatched: 15, status: 'satisfied' },
    { load: 0, battery: 10, dispatched: 10, status: 'satisfied' },
    { load: 0, battery: 10, dispatched: 15, status: 'blocked' },
    { load: 0, battery: 10, dispatched: undefined, status: 'unresolved' },
  ])('evaluates a $load A coincident load and $dispatched A shore delivery', (point) => {
    const source = shoreSource(point.load, point.battery, point.dispatched);
    const choices = source.selection.roles.map((role) => {
      const product = role.candidates.find((candidate) =>
        candidate.bindings.some((binding) => binding.status !== 'BLOCKED'),
      )!;
      const binding = product.bindings.find((candidate) => candidate.status !== 'BLOCKED')!;
      return { role_id: role.role.id, component_id: product.component_id!, binding_id: binding.id };
    });
    const { input, catalog } = bindProductSelection(source.selection, choices, source.handoff);
    const passport = evaluateInstalledSystem(input, catalog);
    const recommendation = evaluateRecommendation({
      ...recommendationRequest([source]),
      construction: {
        mode: 'explicit',
        choices: [{ selection_digest: source.selection.result_digest, bindings: choices }],
      },
    });
    expect(recommendation.options[0]?.passport).toEqual(passport);
    expect(parseRecommendation(serializeRecommendation(recommendation))).toEqual(recommendation);
    expect(passport.decisions.find((d) => d.id === 'operating-bank-balance:storage')).toMatchObject(
      {
        status: point.status,
        inputs: {
          net_required_w:
            point.dispatched === undefined ? null : 12 * (point.load - point.dispatched),
          declared_battery_w: -12 * point.battery,
        },
      },
    );
  });

  it('materializes a specific abstract conductor and removes the nominal shortcut', () => {
    const { selection } = directionalSource();
    const candidate = selection.input.generation.candidates.find(
      (entry) => entry.id === selection.input.candidate_id,
    )!;
    const demand = candidate.demand_endpoints[0]!;
    const wire = candidate.topology.edges.find(
      (edge) => edge.kind === 'wire' && edge.to === demand.id,
    )!;
    const source: SelectionOptionSource = {
      selection,
      handoff: {
        fitted_wiring: {
          route_refinement: {
            version: 'fitted-route-refinement.v1',
            selection_digest: selection.result_digest,
            candidate_id: candidate.id,
            segments: [
              {
                wire_edge_id: wire.id,
                from: wire.from,
                to: wire.to,
                domain_id: demand.domain_id,
                edges: [{ id: 'fitted.load-wire', kind: 'wire', from: wire.from, to: wire.to }],
              },
            ],
          },
        },
      },
    };
    const baseline = evaluateRecommendation(recommendationRequest([{ selection, handoff: {} }]));
    const bound = bindProductSelection(
      selection,
      baseline.options[0]!.choice.bindings,
      source.handoff,
    );
    expect(bound.input.architecture.power_topology.edges.map((edge) => edge.id)).toContain(
      'fitted.load-wire',
    );
    expect(bound.input.architecture.power_topology.edges.map((edge) => edge.id)).not.toContain(
      wire.id,
    );
    expect(
      bound.input.requirements.supplies.some((route) =>
        route.edge_ids.includes('fitted.load-wire'),
      ),
    ).toBe(true);
  });

  it('replays two independent external protection devices on the actual fitted route', () => {
    const source = externalSource();
    const rec = evaluateRecommendation(recommendationRequest([source]));
    const option = rec.options[0]!;
    const direct = bindProductSelection(source.selection, option.choice.bindings, source.handoff);
    expect(option.passport).toEqual(evaluateInstalledSystem(direct.input, direct.catalog));
    const graph = option.passport.input.architecture.power_topology;
    expect(graph.fitted_route_realization?.segments).toHaveLength(2);
    const coverage = option.passport.decisions.filter(
      (decision) => decision.code === 'source_derived_protection',
    );
    for (const zone of ['input', 'output']) {
      const protector = 'fitted.breaker.' + zone + '.device';
      const wire = 'fitted.breaker.' + zone + '.after';
      expect(
        option.passport.decisions.find((d) => d.id === 'circuit:' + protector + ':clearing')
          ?.status,
      ).toBe('satisfied');
      expect(
        option.passport.decisions.find(
          (d) => d.id === 'circuit:' + protector + ':' + wire + '-return-path',
        )?.status,
      ).toBe('satisfied');
      const sizing = option.passport.decisions.find(
        (d) => d.id === 'installed-sizing:' + protector,
      );
      expect(sizing, JSON.stringify(sizing?.output)).toMatchObject({ status: 'satisfied' });
      expect(coverage.map((d) => d.inputs)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            coverage: expect.arrayContaining([
              expect.objectContaining({
                wire_edge_id: wire,
                disposition: 'qualified_external',
                qualified_protective_edges: [protector],
              }),
            ]),
          }),
        ]),
      );
    }
    expect(parseRecommendation(serializeRecommendation(rec))).toEqual(rec);
  });

  it.each([
    ['missing-output', undefined],
    ['passive', 'clearing'],
    ['supplemental', 'interruption'],
    ['ac', 'domain'],
    ['reverse', 'breaker'],
    ['missing-fault', 'clearing'],
    ['unverified', 'clearing'],
  ] as const)('preserves a %s downstream protection result', (variant, check) => {
    const source = externalSource(variant);
    const { passport } = evaluateRecommendation(recommendationRequest([source])).options[0]!;
    const coverage = passport.decisions.filter((d) => d.code === 'source_derived_protection');
    expect(coverage.some((d) => d.status !== 'satisfied')).toBe(true);
    if (check) {
      const decision = passport.decisions.find(
        (d) => d.id === 'circuit:fitted.breaker.output.device:' + check,
      );
      expect(decision?.status).toBe(
        ['ac', 'supplemental', 'reverse'].includes(variant) ? 'blocked' : 'unresolved',
      );
    }
  });

  it('rewrites every route sharing an abstract wire and refuses a separately directed shortcut', () => {
    const starting = directionalSource().selection.input;
    const original = starting.generation.input;
    const generation = generateArchitectures({
      ...original,
      requirements: {
        ...original.requirements,
        loads: [
          ...original.requirements.loads,
          { ...original.requirements.loads[0]!, id: 'other' },
        ],
      },
    });
    const candidate = generation.candidates[0]!;
    const selection = evaluateProductSelection({
      ...starting,
      generation,
      candidate_id: candidate.id,
    });
    const shared = candidate.topology.edges.find(
      (edge) =>
        edge.kind === 'wire' &&
        candidate.topology.routes.filter((route) => route.edge_ids.includes(edge.id)).length === 2,
    )!;
    const refine = (wire: typeof shared): SelectionOptionSource => ({
      selection,
      handoff: {
        fitted_wiring: {
          route_refinement: {
            version: 'fitted-route-refinement.v1',
            selection_digest: selection.result_digest,
            candidate_id: candidate.id,
            segments: [
              {
                wire_edge_id: wire.id,
                from: wire.from,
                to: wire.to,
                domain_id: 'house',
                edges: [{ id: 'fitted.shared', kind: 'wire', from: wire.from, to: wire.to }],
              },
            ],
          },
        },
      },
    });
    const result = evaluateRecommendation(recommendationRequest([refine(shared)]));
    const routes = result.options[0]!.passport.input.requirements.supplies;
    expect(routes.filter((route) => route.edge_ids.includes('fitted.shared'))).toHaveLength(2);
    expect(routes.some((route) => route.edge_ids.includes(shared.id))).toBe(false);
    const storageWire = candidate.topology.edges.find((edge) =>
      candidate.topology.routes
        .find((route) => route.id === 'storage.supply')
        ?.edge_ids.includes(edge.id),
    )!;
    expect(() => evaluateRecommendation(recommendationRequest([refine(storageWire)]))).toThrow(
      'reverse abstract wire',
    );
  });

  it.each([
    'stale',
    'wrong-domain',
    'existing-id',
    'reverse-chain',
    'repeated',
    'removed-wire-reference',
  ] as const)('rejects a %s refinement before evaluation', (variant) => {
    const source = externalSource();
    const fitted = source.handoff.fitted_wiring!;
    const refinement = fitted.route_refinement!;
    const first = refinement.segments[0]!;
    const segments =
      variant === 'repeated'
        ? [...refinement.segments, first]
        : [
            {
              ...first,
              domain_id:
                variant === 'wrong-domain' ? refinement.segments[1]!.domain_id : first.domain_id,
              edges:
                variant === 'reverse-chain'
                  ? [...first.edges].reverse()
                  : variant === 'existing-id'
                    ? [{ ...first.edges[0]!, id: first.wire_edge_id }, ...first.edges.slice(1)]
                    : first.edges,
            },
            ...refinement.segments.slice(1),
          ];
    const changed = {
      ...source,
      handoff: {
        ...source.handoff,
        fitted_wiring: {
          ...fitted,
          ...(variant === 'removed-wire-reference'
            ? {
                fitted_conductors: [
                  { ...fitted.fitted_conductors![0]!, wire_edge_id: first.wire_edge_id },
                ],
              }
            : {}),
          route_refinement: {
            ...refinement,
            segments,
            selection_digest:
              variant === 'stale' ? 'sha256:' + '0'.repeat(64) : refinement.selection_digest,
          },
        },
      },
    };
    expect(() => evaluateRecommendation(recommendationRequest([changed]))).toThrow(
      /duplicate|stale|unique|preserve|concrete wire/,
    );
  });

  it('keeps an unisolated peer feed adverse and only cuts it on an exact source-owned open switch', () => {
    const source = externalSource();
    const { passport } = evaluateRecommendation(recommendationRequest([source])).options[0]!;
    const input = passport.input;
    const graph = input.architecture.power_topology;
    const components = passport.component_bindings.map((binding) => binding.record);
    const storage = components.find((record) => record.id === 'fixture.battery')!;
    const disconnect = verifySyntheticRecord(
      fittedEquipment(
        {
          id: 'fixture.e1.peer-disconnect',
          manufacturer: 'Project fixture',
          model: 'Synthetic isolator',
          product_role: 'disconnect',
          verification_status: 'verified',
          ports: ['line', 'load'].map((id) => ({
            id,
            domain: 'dc',
            direction: 'bidirectional',
            voltage_v: 24,
          })),
          conductive_relationships: [
            {
              id: 'contact',
              participants: [
                { kind: 'port', id: 'line' },
                { kind: 'port', id: 'load' },
              ],
            },
          ],
          switching: {
            controlled_relationship_ids: ['contact'],
            configurations: [
              { id: 'open', active_relationship_ids: [] },
              { id: 'closed', active_relationship_ids: ['contact'] },
            ],
          },
        },
        false,
      ),
    );
    const load = graph.edges.find((edge) => edge.id === 'fitted.breaker.input.after')!;
    const wire = {
      id: 'peer.before',
      kind: 'wire' as const,
      from: 'peer.out',
      to: 'peer.switch.line',
    };
    const terminal = components.find((record) => record.id === 'fixture.e1.terminal.house')!;
    const peerFitting = fittedDcProtection(
      [wire],
      [
        { endpoint: wire.from, instance: 'peer', port: 'battery', domain: 'house' },
        { endpoint: wire.to, instance: 'peer.switch', port: 'line', domain: 'house' },
      ],
      [{ endpoint: wire.from, wires: [wire.id], voltage: 24 }],
    );
    for (const config of ['open', 'closed', undefined] as const) {
      const proof = evaluateInstalledSystem(
        {
          ...input,
          architecture: {
            installation: {
              ...input.architecture.installation,
              component_instances: [
                ...input.architecture.installation.component_instances!,
                { id: 'peer', status: 'installed', component_id: storage.id },
                { id: 'peer.switch', status: 'installed', component_id: disconnect.id },
                { id: 'peer.receiver', status: 'installed', component_id: terminal.id },
              ],
            },
            power_topology: {
              ...graph,
              bindings: [
                ...graph.bindings,
                { id: 'peer.out', instance_id: 'peer', port_id: 'battery', domain_id: 'house' },
                {
                  id: 'peer.sink',
                  instance_id: 'peer.receiver',
                  port_id: 'post',
                  domain_id: 'house',
                },
                ...['line', 'load'].map((port) => ({
                  id: 'peer.switch.' + port,
                  instance_id: 'peer.switch',
                  port_id: port,
                  domain_id: 'house',
                })),
              ],
              edges: [
                ...graph.edges,
                wire,
                {
                  id: 'peer.switch.contact',
                  kind: 'conductive',
                  from: 'peer.switch.line',
                  to: 'peer.switch.load',
                  instance_id: 'peer.switch',
                  relationship_id: 'contact',
                  ...(config ? { switching_configuration_id: config } : {}),
                },
                { id: 'peer.after', kind: 'wire', from: 'peer.switch.load', to: load.to },
                { id: 'peer.uncovered', kind: 'wire', from: 'peer.switch.load', to: 'peer.sink' },
              ],
              source_protection: {
                ...graph.source_protection!,
                integral_uses: [
                  ...graph.source_protection!.integral_uses!,
                  ...peerFitting.source_protection.integral_uses!,
                ],
              },
              fitted_conductors: [...graph.fitted_conductors!, ...peerFitting.fitted_conductors],
              return_links: [...graph.return_links!, ...peerFitting.return_links],
            },
          },
        },
        [...components, disconnect],
      );
      const peer = proof.decisions.find(
        (decision) => decision.id === 'source-protection:peer.out',
      )!;
      expect(peer.inputs).toMatchObject({ source_authority: 'established' });
      if (config === 'open') {
        expect(peer.status).toBe('satisfied');
        expect(peer.inputs).toMatchObject({
          coverage: [
            expect.objectContaining({
              wire_edge_id: wire.id,
              disposition: 'qualified_integral',
            }),
          ],
        });
      } else {
        expect(peer.status, 'switch: ' + config).toBe('blocked');
        expect(peer.inputs).toMatchObject({
          coverage: expect.arrayContaining([
            expect.objectContaining({ wire_edge_id: load.id, qualified_protective_edges: [] }),
            expect.objectContaining({
              wire_edge_id: 'peer.uncovered',
              disposition: 'uncovered_fault_path',
            }),
          ]),
        });
      }
    }
  });

  it('rejects foreign operating ownership, host authority payloads, and over-budget nested fitted inputs', () => {
    const source = shoreSource(5, 10, 15);
    const request = recommendationRequest([source]);
    const foreign = {
      ...source,
      handoff: {
        ...source.handoff,
        installed_operating: {
          version: 'installed-operating-scenario.v1' as const,
          uses: [{ instance_id: 'foreign', battery: { operation: 'charge' as const } }],
        },
      },
    };
    expect(() => evaluateRecommendation({ ...request, sources: [foreign] })).toThrow(
      'foreign instance',
    );
    expect(() =>
      evaluateRecommendation({
        ...request,
        sources: [
          {
            ...source,
            handoff: { ...source.handoff, evaluation_context: {} },
          },
        ],
      } as typeof request),
    ).toThrow('additional properties');
    expect(() =>
      evaluateRecommendation(request, {
        ...recommendationPolicy,
        bounds: { ...recommendationPolicy.bounds, max_observations: 8 },
      }),
    ).toThrow('observation bound');
  });

  it('allocates 70 A only when the 30 A DC demand and 40 A charge acceptance coexist', () => {
    const control: ChargingControlPlan = {
      version: 'shared-charging-control.v1',
      bank_id: 'synthetic.bank',
      assumption_id: 'synthetic.feedback',
      coordination: 'battery_current_feedback',
      load_step_response: 'confirmed',
      bms_response: 'confirmed',
      sources: [
        {
          source_id: 'shore',
          voltage_target_v: 12,
          stage: 'bulk',
          reverse_current_blocking: 'confirmed',
        },
      ],
      intervals: [],
    };
    const point = {
      bus_voltage_v: 12,
      source_available_w: 840,
      source_dispatched_w: 840,
      load_bus_w: 360,
      battery_current_limit_a: 40,
      charge_enabled: true,
      control,
      active_source_ids: ['shore'],
    };
    expect(evaluateChargingBus(point)).toMatchObject({
      status: 'satisfied',
      source_output_a: 70,
      load_a: 30,
      battery_charge_a: 40,
    });
    expect(evaluateChargingBus({ ...point, load_bus_w: 0 })).toMatchObject({ status: 'blocked' });
    expect(
      evaluateChargingBus({ ...point, load_bus_w: 0, source_dispatched_w: 480 }),
    ).toMatchObject({ status: 'satisfied', source_output_a: 40, battery_charge_a: 40 });
    expect(evaluateChargingBus({ ...point, battery_current_limit_a: 20 })).toMatchObject({
      status: 'blocked',
    });
    expect(evaluateChargingBus({ ...point, battery_current_limit_a: undefined })).toMatchObject({
      status: 'unresolved',
    });
  });
});
