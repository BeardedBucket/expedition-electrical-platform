// @vitest-environment node
// Only intercepted observations cross this boundary. Explicitly exercise
// reconnect, failed redaction and the limits of what the journal can infer.
import { mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { journal, request, goals } from '../../../scripts/reference-observer.mjs';
import { observer } from '../../../scripts/reference-practice.mjs';

import { recordProof, verifyObservations } from '../../../scripts/architecture-proof.js';
import { referenceDraftChange } from '../../../packages/ingestion-runtime/src/reference-coordinator.js';
describe('one operator, separate observer', () => {
  it('retains an independent attempt and never infers comprehension or approval [maintainer]', ({
    task,
  }) => {
    const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'private-practice-'));
    try {
      const o = journal(root, 'fiction', true);
      o.command('goal', 'volunteer');
      o.command('exposure', 'prior');
      expect(() => o.command('assistance', 'explanation')).toThrow();
      o.command('prediction', 'only-this-reading');
      const reopened = journal(root, 'fiction', true);
      expect(reopened.progress().goal).toBe(goals.volunteer);
      const canary = 'private note';
      writeFileSync(join(root, 'study-draft-1.json'), JSON.stringify({ why: canary }));
      reopened.effect('reject', 'review', 1);
      expect(() => reopened.command('prediction', 'unknown')).toThrow();
      expect(() => reopened.command('outcome', 'PASS')).toThrow();
      reopened.command('close');
      reopened.command('assistance', 'explanation');
      expect(() => reopened.command('outcome', 'PASS')).toThrow();
      reopened.command('goal', 'return');
      reopened.effect('connect', 'paired', 0);
      const report = journal(root, 'fiction', true).report();
      const retained = { action: 'confirm' };
      const before = { queue: 'pages', actions: { supply: retained }, effort: null };
      const after = { ...before, actions: { ...before.actions, output: { action: 'reject' } } };
      const allowed = (next: typeof before | typeof after) => {
        try {
          referenceDraftChange(before, next, 1);
          return true;
        } catch {
          return false;
        }
      };
      const results = {
        changed: referenceDraftChange(before, after, 1).key,
        lost: allowed({ ...before, actions: {} as typeof before.actions }),
        unrelated: allowed({
          ...after,
          actions: { ...after.actions, supply: { action: 'correct' } },
        }),
        stale: allowed({ ...after, queue: 'other' }),
        reopened: report[0].actualAction,
        inferred: report[0].outcome,
        leaked: JSON.stringify(report).includes(canary),
      };
      const rows = Object.entries(results).map(([id, result]) => ({
        scenario: 'review',
        id,
        result,
        evidence: [report[0].savedState.draftDigest, id],
      }));
      expect(() => verifyObservations('maintainer', rows.slice(1))).toThrow();
      expect(() =>
        verifyObservations('maintainer', [{ ...rows[0]!, result: 'other' }, ...rows.slice(1)]),
      ).toThrow();
      recordProof(task, 'maintainer', rows);
      expect(JSON.stringify(report)).not.toContain(canary);
      expect(report[0]).toMatchObject({
        actualAction: 'reject',
        prediction: 'only-this-reading',
        firstChoice: 'reject',
        outcome: 'UNVERIFIED',
        assistance: 'explanation',
        closedUnassisted: true,
      });
      expect(report[1]).toMatchObject({
        prediction: null,
        exposure: null,
        assistance: null,
        outcome: 'UNVERIFIED',
      });
      expect(() => journal(root, 'other', true)).toThrow();
      const name = join(root, 'observation-1.json');
      writeFileSync(name, readFileSync(name, 'utf8').replace('volunteer', 'access'));
      expect(() => journal(root, 'fiction', true)).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('exposes no decision, note or display authority to the observer', async () => {
    const gate = observer(() => {});
    for (const v of [
      'authorize',
      'confirm',
      'save',
      'connect',
      'pair',
      'accept',
      'approve',
      'grant',
      'cancel',
      'resume',
      'review',
      'correct',
      'hold',
      'coverage',
    ]) {
      expect(() => gate.command(v)).toThrow();
      await expect(request('practice-' + '0'.repeat(32) + '-guided', v)).rejects.toThrow();
    }
    await expect(
      request('practice-' + '0'.repeat(32) + '-guided', 'goal', 'arbitrary note'),
    ).rejects.toThrow();
    await expect(request('../outside', 'status')).rejects.toThrow();
  });
});
