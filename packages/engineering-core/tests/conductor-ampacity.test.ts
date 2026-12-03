import { expect, it } from 'vitest';
import {
  coastGuardTable5,
  evaluateTable5Conductor,
  type TableConductor,
} from '../src/conductor-ampacity.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

const wire: TableConductor = {
  id: 'fixture.feed',
  material: 'copper',
  witness: {
    assumption_id: 'wire-review',
    awg: '10',
    insulation_temperature_c: 105,
    stranded: true,
    engine_space: true,
    routing: 'separate',
    section_425: 'applies',
  },
};
const evaluate = (
  changes: Partial<NonNullable<TableConductor['witness']>> = {},
  id = coastGuardTable5.id,
) =>
  evaluateTable5Conductor(
    id,
    { ...wire, witness: { ...wire.witness!, ...changes } },
    (a) => a === 'wire-review',
  );

it('uses the exact federal edition, both table notes and the 60 A × 0.85 correction', () => {
  const installed = evaluate();
  expect(coastGuardTable5.rows).toHaveLength(15);
  expect(coastGuardTable5.temperature_c).toEqual([60, 75, 80, 90, 105, 125, 200]);
  expect(coastGuardTable5.group_factors).toEqual([
    [3, 0.7],
    [4, 0.6],
    [7, 0.5],
    [25, 0.4],
  ]);
  expect(installed).toMatchObject({
    status: 'satisfied',
    base_a: 60,
    factor: 0.85,
    corrected_a: 51,
  });
  expect(evaluate({ engine_space: false }).corrected_a).toBe(60);
  expect(evaluate({}, 'different-table-edition')).toMatchObject({
    status: 'unresolved',
    base_a: null,
  });
  captureEngineeringProof('federal-table-5-installed-gauge', {
    installed,
    unadjusted: evaluate({ engine_space: false }),
    missing_engine_space: evaluate({ engine_space: undefined }),
  });
});

it('holds missing or unsupported gauge, temperature and location without a default', () => {
  expect(evaluate({ insulation_temperature_c: 106 }).corrected_a).toBeNull();
  expect(evaluate({ insulation_temperature_c: undefined }).status).toBe('unresolved');
  expect(evaluate({ awg: '11' }).status).toBe('unresolved');
  expect(evaluate({ engine_space: undefined })).toMatchObject({
    status: 'unresolved',
    base_a: 60,
    corrected_a: null,
  });
  expect(evaluate({ assumption_id: 'untrusted' }).base_a).toBeNull();
});

it('checks stranded construction, minimum sizes, sheath extension and explicit section exclusions', () => {
  expect(evaluate({ stranded: false }).status).toBe('blocked');
  expect(evaluate({ awg: '18' }).status).toBe('blocked');
  expect(evaluate({ awg: '18', routing: 'multiconductor_sheath' }).status).toBe('unresolved');
  expect(
    evaluate({ awg: '18', routing: 'multiconductor_sheath', exposed_extension_in: 30 }).status,
  ).toBe('satisfied');
  expect(
    evaluate({ awg: '18', routing: 'multiconductor_sheath', exposed_extension_in: 31 }).status,
  ).toBe('blocked');
  expect(evaluate({ section_425: 'excluded' })).toMatchObject({
    status: 'out_of_scope',
    base_a: null,
  });
});
