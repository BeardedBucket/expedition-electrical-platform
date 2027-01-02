import { functionalCheckStatus } from '../../engineering-core/src/engineering-functions.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, afterAll } from 'vitest';
import {
  authoredSourceInventory,
  authoredScopeBasis,
  preparedConsumerGroups,
  composePreparedConsumerDraft,
  validateAuthoredDraftProposal,
} from '../src/index.js';
import { prepareHtmlProduct } from './fixtures/ordinary-product.js';
import { projectAuthoredFunctionalComponent } from '../src/authored-component-projection.js';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import { captureEngineeringProof } from '../../engineering-core/tests/fixtures/engineering-proof.js';
import {
  evaluateFunctionalEngineering,
  currentFunctionalRatingContext,
} from '../../engineering-core/src/functional-engineering-evaluation.js';

const snapshots = await mkdtemp(join(tmpdir(), 'fan-review-'));
afterAll(() => rm(snapshots, { recursive: true }));
const read = (
  voltage = '12V/36V DC',
  high = '0.6A (12V) · 0.22A (36V)',
  name = 'FA-724',
  type = 'Cabin fan',
) =>
  prepareHtmlProduct(
    'FA-724',
    'FA-724',
    [
      ['Model', name],
      ['Type', type],
      ['Voltage', voltage],
      ['Current draw, high', high],
      ['Current draw, low', '0.08A (36V) and 0.18A (12V)'],
    ],
    'Fixture',
    'table',
    'engineering-ingestion-contract.v24',
    snapshots,
  );
it('keeps paired draw points distinct and compares only the declared speed and voltage', async () => {
  const p = await read();
  const [g] = preparedConsumerGroups(p);
  expect(g?.role, JSON.stringify(p.proposals.map((q) => [q.target, q.disposition]))).toBe('load');
  expect(g!.ratings).toHaveLength(4);
  expect(g!.ports).toEqual([]);
  const compare = (
    speed: string | undefined,
    volts = 12,
    budget = 0.6,
    remove = false,
    verified = true,
  ) => {
    const selection = g!.ratings.filter((r) => !remove || r.value !== 0.6);
    const receipt = validateAuthoredDraftProposal(
      composePreparedConsumerDraft(
        p,
        {
          expected_job_version: 'test',
          group_id: g!.id,
          rating_ids: selection.map((r) => r.id),
          port_ids: [],
          rationale: 'Exercise fictional speed and voltage observations only.',
          withheld_reason: 'No fitted terminals or continuous duty.',
        },
        authoredSourceInventory([p], [], authoredScopeBasis),
      ),
      p,
    );
    const record = projectAuthoredFunctionalComponent(receipt.draft);
    const context = currentFunctionalRatingContext({
      version: 'functional-engineering.v2',
      uses: [
        {
          id: 'vent',
          instance_id: 'load',
          function_id: record.engineering_profile!.functional_model!.functions[0]!.id,
          input_voltage_v: volts,
          conditions: [
            { key: 'load_draw_budget_a', unit: 'A', value: budget },
            ...(speed ? [{ key: 'speed', unit: 'text', value: speed }] : []),
          ],
        },
      ],
    });
    const result = evaluateFunctionalEngineering(
      context,
      [{ id: 'load', component_id: record.id }],
      [verified ? verifySyntheticRecord({ ...record, verification_status: 'verified' }) : record],
    );
    const check = result.checks.find((c) => c.id === 'vent.load_draw_budget')!;
    return {
      receipt,
      context,
      check,
      status: functionalCheckStatus(check, result.version),
      checks: result.checks,
    };
  };
  const tests = {
    exact: compare('high'),
    over: compare('high', 12, 0.59),
    other: compare('low', 36, 0.08, true),
    unknown: compare(undefined),
    withdraw: compare('high', 12, 0.6, true),
    restore: compare('high'),
    unverified: compare('high', 12, 0.6, false, false),
    different: compare('high', 24),
  };
  expect(tests.exact.check).toMatchObject({ truth: 'YES', inputs: { draw_a: 0.6 } });
  expect(tests.over.check?.truth).toBe('NO');
  expect(tests.other.check).toMatchObject({ truth: 'YES', inputs: { draw_a: 0.08 } });
  for (const t of [tests.unknown, tests.withdraw, tests.different])
    expect(t.check?.truth).toBe('UNKNOWN');
  expect(tests.unverified.status).toBe('unresolved');
  expect(tests.exact.status).toBe('satisfied');
  expect(tests.over.status).toBe('blocked');
  expect(tests.restore.check).toEqual(tests.exact.check);
  captureEngineeringProof(
    'load-point',
    tests,
    'Functional consumer control. Fictional verification fixture only. No fitted terminal or maximum draw.',
  );
});
it('does not borrow another device, infer DC or pair mismatched voltage alternatives', async () => {
  for (const p of [
    await read('12/36V AC'),
    await read(undefined, undefined, undefined, '12V/24V Cabin fan'),
    await read(undefined, undefined, 'FA-724B'),
    await read(undefined, undefined, undefined, 'Fan adapter'),
  ])
    expect(
      preparedConsumerGroups(p)
        .flatMap((g) => g.ratings)
        .filter((r) => r.quantity === 'dc_load_draw'),
    ).toEqual([]);
  for (const bad of [
    '0.2A (12V) and 0.7A (12V)',
    '0.2A (12V) and 0.7A (24V)',
    '0.2A peak (12V) and 0.7A (36V)',
  ]) {
    const p = await read(undefined, bad);
    const all = preparedConsumerGroups(p).flatMap((g) => g.ratings);
    expect(all.map((r) => r.value).sort()).toEqual([0.08, 0.18]);
  }
});
