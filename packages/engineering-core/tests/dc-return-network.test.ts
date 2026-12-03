import { it, expect } from 'vitest';
import { evaluateDcReturn, type DcReturnNetwork } from '../src/dc-return-network.js';
import { completeSyntheticEnergyFixture } from './fixtures/operational-products.js';
function fixture() {
  const f = completeSyntheticEnergyFixture();
  const network: DcReturnNetwork = {
    version: 'dc-return-network.v1',
    nodes: [
      {
        id: 'a',
        kind: 'external_terminal',
        potential: 'dc_negative',
        assumption_id: 'hypothetical',
      },
      { id: 'body', kind: 'chassis', potential: 'dc_negative' },
      {
        id: 'b',
        kind: 'external_terminal',
        potential: 'dc_negative',
        assumption_id: 'hypothetical',
      },
    ],
    links: [
      {
        id: 'bond',
        from: 'a',
        to: 'body',
        kind: 'bond',
        integrity: 'confirmed',
        continuous_current_a: 100,
        resistance_ohm: 0.001,
        assumption_id: 'hypothetical',
        fault_coordination: 'confirmed',
      },
      {
        id: 'chassis',
        from: 'body',
        to: 'b',
        kind: 'chassis_segment',
        integrity: 'confirmed',
        continuous_current_a: 100,
        resistance_ohm: 0.001,
        assumption_id: 'hypothetical',
        fault_coordination: 'confirmed',
      },
    ],
    circuits: [
      {
        id: 'return',
        from: 'a',
        to: 'b',
        link_ids: ['bond', 'chassis'],
        current_a: 20,
        voltage_v: 24,
        maximum_drop_v: 0.2,
        protection: {
          version: 'circuit-rating-witness.v1',
          protective_instance_id: 'fuse',
          relationship_id: 'branch',
          protection_id: 'oc',
          domain: 'dc',
          prospective_fault_a: 500,
          conductor_ampacity_a: 100,
          conductor_voltage_rating_v: 120,
          loop_resistance_ohm: 0.002,
          maximum_drop_v: 0.2,
          assumption_id: 'hypothetical',
          rationale: 'Synthetic installed witness',
        },
      },
    ],
  };
  const instances = f.handoff.input.architecture.installation.component_instances!.map((i) => ({
    id: i.id,
    component_id: i.component_id!,
  }));
  // The protection identity is read from the existing generic synthetic record.
  const fuse = f.handoff.catalog.find((r) =>
    r.protection?.instances.some((p) => p.function === 'overcurrent'),
  )!;
  network.circuits[0]!.protection!.protection_id = fuse.protection!.instances[0]!.id;
  return { network, instances, catalog: f.handoff.catalog };
}
it('evaluates an explicit hypothetical chassis path with fitted fault protection', () => {
  const f = fixture();
  expect(evaluateDcReturn(f.network, 'return', f.instances, f.catalog, 20)).toMatchObject({
    status: 'satisfied',
    voltage_drop_v: 0.04,
  });
});
it('does not infer continuity from negative labels or chassis existence', () => {
  const f = fixture();
  f.network.links = [];
  expect(evaluateDcReturn(f.network, 'return', f.instances, f.catalog, 20).status).toBe('blocked');
});
it('keeps missing integrity and protection genuinely unknown', () => {
  const f = fixture();
  f.network.links[0]!.integrity = 'unresolved';
  delete f.network.circuits[0]!.protection;
  expect(evaluateDcReturn(f.network, 'return', f.instances, f.catalog, 20).status).toBe(
    'unresolved',
  );
});
it('blocks undersized paths and a false current envelope', () => {
  const f = fixture();
  f.network.links[0]!.continuous_current_a = 10;
  expect(evaluateDcReturn(f.network, 'return', f.instances, f.catalog, 20).status).toBe('blocked');
  f.network.links[0]!.continuous_current_a = 100;
  expect(evaluateDcReturn(f.network, 'return', f.instances, f.catalog, 30).status).toBe('blocked');
});
it('never borrows AC neutral or PE for the DC return', () => {
  const f = fixture();
  f.network.nodes[1]!.potential = 'protective_earth';
  expect(evaluateDcReturn(f.network, 'return', f.instances, f.catalog, 20).status).toBe('blocked');
});
