import { expect, it } from 'vitest';
import { resolve } from 'node:path';
import { projectAuthoredFunctionalComponent } from '../src/authored-component-projection.js';
import { loadComponentLibraryFile } from '../../engineering-core/src/component-library-loader.js';
import { proposeElectricalDesign } from '../../engineering-core/src/proposed-design.js';

it('distinguishes logical conversion, physical group knowledge, loaded output evidence and authority', async () => {
  async function read(id: string) {
    const item = await loadComponentLibraryFile(resolve('data/components', id + '.yaml'));
    if (!item.ok) throw Error(id);
    return item.value;
  }
  const storage = await read('epoch-batteries.b24100a-c');
  const converter = await read('mean-well.mean-well-ddr-120b-12');
  const draft = converter.engineering_profile!.source_specification!;
  const { ports, power_paths, ...unbound } = draft;
  expect(ports).toHaveLength(2);
  expect(power_paths).toHaveLength(1);
  const withoutGroups = unbound.facts.filter((f) => !f.quantity.endsWith('_terminal_assignments'));
  function inspect(groups: boolean, power: boolean) {
    const record = projectAuthoredFunctionalComponent({
      ...(groups ? draft : unbound),
      facts: (groups ? draft.facts : withoutGroups).filter(
        (f) => power || f.quantity !== 'output_power',
      ),
    });
    expect(record.verification_status).toBe('unverified');
    const x = proposeElectricalDesign({
      design: {
        schema_version: '2.0.0',
        assumptions: [{ id: 'design', origin: 'project', statement: 'Modeled demand only' }],
        requirements: {
          id: 'radial',
          fixed_house_voltage_v: 24,
          storage: { required: true, minimum_nominal_energy_wh: 100 },
          loads: [
            { id: 'dc', domain: { kind: 'dc', nominal_voltage_v: 12 }, required_power_w: 60 },
          ],
          charging_sources: [],
          operating_point: {
            version: 'engineering-operating-point.v1',
            coincident_load_ids: ['dc'],
            external_supplies: [],
          },
        },
      },
      equipment: [
        { id: 'first', record: storage },
        { id: 'second', record },
      ],
      fixed: {},
      radial_service: { assumption_id: 'design' },
      role_operations: {
        dc_conversion: {
          conditions: [],
          temperature_point: 'ambient',
          temperature_c: 25,
          orientation: 'vertical',
          altitude_m: 200,
          rating_basis: 'continuous',
          efficiency_assumption: { fraction: 0.8, rationale: 'Sensitivity' },
        },
      },
    }).alternatives[0]!;
    expect(x.assembled).toBeDefined();
    const checks = Object.fromEntries(x.checks.map((q) => [q.id, q.truth]));
    expect(checks['dc_conversion.authority']).toBe('UNKNOWN');
    expect(checks['dc_conversion.real_power']).toBe(power ? 'YES' : 'UNKNOWN');
    expect(checks['dc_conversion.input_voltage']).toBe('YES');
    expect(checks['dc_conversion.interface']).toBe('YES');
    if (!groups) expect(checks['dc_conversion.terminals']).toBe('UNKNOWN');
    return checks;
  }
  const full = inspect(true, true);
  const logical = inspect(false, true);
  expect(Object.entries(logical).filter(([id, v]) => full[id] !== v)).toEqual([
    ['dc_conversion.terminals', 'UNKNOWN'],
  ]);
  inspect(false, false);
  expect(inspect(true, true)).toEqual(full);
});
