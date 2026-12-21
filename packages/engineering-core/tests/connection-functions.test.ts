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
