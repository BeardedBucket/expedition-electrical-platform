import { describe, expect, it } from 'vitest';
import { validateComponentLibraryRecord } from '../src/component-library.js';
import { passiveDisconnectWitness } from '../src/physical-connections.js';
import type { PhysicalConnectionModel } from '../src/physical-connections.js';
import { generateArchitectures } from '../src/architecture-generation.js';
import { bindProductSelection, evaluateProductSelection } from '../src/product-selection.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

const evidence = ['fixture.terminals'];
const terminal = (
  id: string,
  conductor: PhysicalConnectionModel['terminals'][number]['conductor'],
  label: string | null = id,
) => ({ point_id: id, label, conductor, source_fact_ids: evidence });
const group = (id: string, domain: 'ac' | 'dc', ids: string[], port?: string) => ({
  id,
  domain,
  terminal_ids: ids,
  source_fact_ids: evidence,
  ...(port ? { port_id: port } : {}),
});
const fixture = (
  terminals: PhysicalConnectionModel['terminals'],
  groups: PhysicalConnectionModel['groups'],
) => ({
  id: 'fixture.equipment',
  manufacturer: 'Fixture',
  model: 'Equipment',
  verification_status: 'unverified' as const,
  source_refs: [{ id: 'fixture.manual', uri: 'https://example.test/manual', fact_ids: evidence }],
  connection_points: terminals.map((t) => ({ id: t.point_id })),
  physical_connection_model: {
    version: 'physical-connection-model.v1' as const,
    terminals,
    groups,
  },
});

describe('physical equipment interfaces', () => {
  it('retains a shared DC return and independent functional ground without an internal path', () => {
    const record = fixture(
      [
        terminal('dc.in', 'positive'),
        terminal('dc.out', 'positive'),
        terminal('dc.gnd', 'dc_common_return'),
        terminal('chassis.fg', 'functional_ground'),
      ],
      [group('dc.source', 'dc', ['dc.in', 'dc.gnd']), group('dc.load', 'dc', ['dc.out', 'dc.gnd'])],
    );
    const result = validateComponentLibraryRecord(record);
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.power_paths).toBeUndefined();
    expect(result.ok && result.value.conductive_relationships).toBeUndefined();
    const [input, output, ret, fg] = record.physical_connection_model.terminals;
    expect(
      validateComponentLibraryRecord({
        ...record,
        physical_connection_model: {
          ...record.physical_connection_model,
          terminals: [input!, output!, { ...ret!, conductor: 'negative' }, fg!],
        },
      }).ok,
    ).toBe(false);
  });

  it('keeps AC grid, generator, and load groups distinct without inferring a neutral bond', () => {
    const names = ['grid', 'generator', 'load'];
    const record = fixture(
      names.flatMap((id) => [
        terminal(id + '.line', 'ac_line', 'L'),
        terminal(id + '.neutral', 'ac_neutral', 'N'),
        terminal(id + '.ground', 'equipment_ground', 'G'),
      ]),
      names.map((id) =>
        group(
          id,
          'ac',
          ['line', 'neutral', 'ground'].map((c) => id + '.' + c),
        ),
      ),
    );
    const checked = validateComponentLibraryRecord(record);
    expect(checked.ok).toBe(true);
    expect(checked.ok && checked.value.conductive_relationships).toBeUndefined();
  });

  it('can retain two unmarked module leads and rejects an unowned fact', () => {
    const record = fixture(
      [terminal('lead.one', 'unknown', null), terminal('lead.two', 'unknown', null)],
      [group('junction.box', 'dc', ['lead.one', 'lead.two'])],
    );
    expect(validateComponentLibraryRecord(record).ok).toBe(true);
    expect(validateComponentLibraryRecord({ ...record, source_refs: [] }).ok).toBe(false);
  });

  it('requires distinct documented contacts and selectable states for isolation', () => {
    const record = {
      ...fixture(
        [terminal('contact.a', 'switch_contact'), terminal('contact.b', 'switch_contact')],
        [
          group('side.a', 'dc', ['contact.a'], 'port.a'),
          group('side.b', 'dc', ['contact.b'], 'port.b'),
        ],
      ),
      product_role: 'disconnect' as const,
      ports: ['port.a', 'port.b'].map((id) => ({
        id,
        domain: 'dc' as const,
        direction: 'bidirectional' as const,
        voltage_v: 24,
      })),
      capabilities: [
        {
          id: 'fixture.distribution',
          type: 'distribution' as const,
          port_ids: ['port.a', 'port.b'],
        },
      ],
      conductive_relationships: [
        {
          id: 'contact.channel',
          participants: ['contact.a', 'contact.b'].map((id) => ({
            kind: 'connection_point' as const,
            id,
          })),
          constraints: [
            {
              id: 'contact.voltage',
              domain: 'dc' as const,
              kind: 'absolute_maximum' as const,
              quantity: 'voltage' as const,
              unit: 'V' as const,
              value: 48,
            },
            {
              id: 'contact.carry',
              domain: 'dc' as const,
              kind: 'continuous_rating' as const,
              quantity: 'current' as const,
              unit: 'A' as const,
              value: 20,
            },
          ],
        },
      ],
      switching: {
        controlled_relationship_ids: ['contact.channel'],
        configurations: [
          { id: 'switch.on', active_relationship_ids: ['contact.channel'] },
          { id: 'switch.off', active_relationship_ids: [] },
        ],
      },
    };
    const checked = validateComponentLibraryRecord(record);
    expect(checked.ok).toBe(true);
    if (!checked.ok) throw Error(JSON.stringify(checked.errors));
    expect(passiveDisconnectWitness(checked.value, 'port.b', 'port.a')?.open.id).toBe('switch.off');
    expect(passiveDisconnectWitness(checked.value, 'port.a', 'port.a')).toBeUndefined();
    expect(
      passiveDisconnectWitness(
        {
          ...checked.value,
          switching: {
            ...record.switching,
            configurations: record.switching.configurations.slice(0, 1),
          },
        },
        'port.a',
        'port.b',
      ),
    ).toBeUndefined();
    expect(checked.value.power_paths).toBeUndefined();

    const generation = generateArchitectures({
      schema_version: '2.0.0',
      assumptions: [],
      requirements: {
        id: 'fixture.isolation',
        fixed_house_voltage_v: 24,
        loads: [],
        charging_sources: [],
        storage: { required: false },
        functional_requirements: {
          version: 'functional-engineering.v1',
          roles: [{ id: 'isolator', kind: 'disconnect' }],
        },
      },
    });
    for (const verified of [false, true]) {
      const product = verified
        ? verifySyntheticRecord({ ...record, verification_status: 'verified' as const })
        : record;
      const selection = evaluateProductSelection({
        schema_version: '1.0.0',
        generation,
        candidate_id: generation.candidates[0]!.id,
        corpus: [product],
        fixed_existing: [],
        assemblies: [],
      });
      const role = selection.roles[0]!;
      const binding = role.candidates[0]!.bindings.find(
        (b) => b.witness.interfaces.input === 'port.a' && b.witness.interfaces.output === 'port.b',
      )!;
      expect(
        binding.gates.find((g) => g.constraint.kind === 'functional_relationship')?.truth,
      ).toBe(verified ? 'YES' : 'UNKNOWN');
      const handoff = bindProductSelection(selection, [
        { role_id: role.role.id, component_id: product.id, binding_id: binding.id },
      ]);
      // Selecting the exact contact does not install it or assign a switch state.
      expect(handoff.input.architecture.power_topology.edges).toEqual([]);
      expect(evaluateInstalledSystem(handoff.input, handoff.catalog).result.status).toBe(
        'unresolved',
      );
      const directProduct = {
        ...record,
        verification_status: verified ? ('verified' as const) : ('unverified' as const),
        // The manufacturer-independent passive contact offers limits on the
        // contact as a whole. Neither terminal supplies a nominal voltage.
        ports: record.ports.map(({ id, domain, direction }) => ({ id, domain, direction })),
      };
      const directCatalog = [verifySyntheticRecord(directProduct)];
      for (const [state, voltage, current, basis, expected] of [
        ['switch.on', 30, 12, 'confirmed', 'satisfied'],
        ['switch.off', 30, 12, 'confirmed', 'blocked'],
        ['switch.on', 49, 12, 'unresolved', 'blocked'],
        ['switch.on', 30, 21, 'confirmed', 'blocked'],
        ['switch.on', 30, 1, 'confirmed', 'blocked'],
        ['switch.on', 30, 12, 'unresolved', 'unresolved'],
        ['switch.on', 20, 12, 'confirmed', 'unresolved'],
      ] as const) {
        const input = {
          ...handoff.input,
          requirements: {
            ...handoff.input.requirements,
            supplies: [
              ...handoff.input.requirements.supplies,
              {
                id: 'fixture.contact.supply',
                from: handoff.input.architecture.power_topology.bindings[0]!.id,
                to: handoff.input.architecture.power_topology.bindings[1]!.id,
                edge_ids: ['fixture.contact.edge'],
                required_power_w: 60,
              },
            ],
          },
          assumptions: [
            {
              id: 'fixture.contact.point',
              origin: 'project' as const,
              statement: 'Explicit synthetic worst-case continuous current and voltage.',
            },
          ],
          architecture: {
            ...handoff.input.architecture,
            power_topology: {
              ...handoff.input.architecture.power_topology,
              edges: [
                {
                  id: 'fixture.contact.edge',
                  kind: 'conductive' as const,
                  from: handoff.input.architecture.power_topology.bindings[0]!.id,
                  to: handoff.input.architecture.power_topology.bindings[1]!.id,
                  instance_id: role.role.id,
                  relationship_id: 'contact.channel',
                  switching_configuration_id: state,
                  contact_operating_point: {
                    maximum_voltage_v: voltage,
                    maximum_continuous_current_a: current,
                    assumption_id: 'fixture.contact.point',
                    continuous_rating_applicability: basis,
                  },
                },
              ],
            },
          },
        };
        const installed = evaluateInstalledSystem(input, directCatalog);
        expect(installed.decisions.find((d) => d.id === 'edge:fixture.contact.edge')?.status).toBe(
          verified ? expected : 'unresolved',
        );
      }
    }
  });
});
