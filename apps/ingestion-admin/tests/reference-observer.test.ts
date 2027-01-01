// @vitest-environment node
// Only intercepted observations cross this boundary. Explicitly exercise
// reconnect, failed redaction and the limits of what the journal can infer.
import { mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { listenForResearch } from '../server/research.js';
import { journal, request, goals } from '../../../scripts/reference-observer.mjs';
import {
  observer,
  practiceValidity,
  privatePresenter,
} from '../../../scripts/reference-practice.mjs';

import { recordProof, verifyObservations } from '../../../scripts/architecture-proof.js';
import { referenceDraftChange } from '../../../packages/ingestion-runtime/src/reference-coordinator.js';

it('rebinds only on a browser-refused port, before sharing any origin', async () => {
  const server = createServer((_, res) => {
    res.writeHead(403);
    res.end();
  });
  const refused = new TypeError('fetch failed', { cause: Error('bad port') });
  const probe = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(refused);
  try {
    const origin = await listenForResearch(server);
    expect(probe.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect((await fetch(origin + '/api/ingestion/research')).status).toBe(403);
    for (const [url] of probe.mock.calls) expect(new URL(String(url)).hostname).toBe('127.0.0.1');
    await new Promise<void>((resolve) => server.close(() => resolve()));
    probe.mockClear().mockRejectedValueOnce(Error('unavailable'));
    await expect(listenForResearch(server)).rejects.toThrow('unavailable');
    expect(probe).toHaveBeenCalledTimes(1);
    expect(server.listening).toBe(false);
    probe.mockClear().mockRejectedValue(refused);
    await expect(listenForResearch(server)).rejects.toThrow('No session opened');
    expect(probe).toHaveBeenCalledTimes(4);
    expect(server.listening).toBe(false);
  } finally {
    probe.mockRestore();
    if (server.listening) server.close();
  }
});

// Use an inert value on a separate, never activated desktop. The child
// has a 30-second acknowledgement limit. Allow teardown and startup too.
it.runIf(process.platform === 'win32')(
  'checks the topmost Windows copy control in memory and returns only a redacted acknowledgement',
  async () => {
    const display = privatePresenter(true);
    try {
      const receipt = await display.show('0'.repeat(32));
      expect(receipt).toEqual({
        inheritedHidden: expect.any(Boolean),
        visible: true,
        layout: true,
        topmost: true,
        transferRehearsedInMemory: true,
      });
    } finally {
      display.dismiss();
    }
  },
  45_000,
);

// These records exist only in a disposable journal. Model the observer
// issuing a verdict, never a person operating the actual release.
function trial({
  goal = 'volunteer',
  prediction = 'only-this-reading',
  action = 'confirm',
  actual = 'review',
  revision = 1,
  grade = 'PASS',
  exposure = 'fresh-example',
  reason = 'matched',
  material = false,
  afterHelp = false,
  lost = false,
  second = false,
  simulated = false,
} = {}) {
  const folder = mkdtempSync(join(realpathSync.native(tmpdir()), 'observer-test-'));
  try {
    for (let i = 1; i <= revision; i++)
      writeFileSync(
        join(folder, 'study-draft-' + i + '.json'),
        JSON.stringify({
          queue: 'fixture',
          actions: { one: { action: i === revision ? 'confirm' : 'insufficient' } },
        }),
      );
    const records = journal(folder, 'fixture', simulated);
    records.command('goal', goal);
    records.command('exposure', exposure);
    records.command('prediction', prediction);
    records.effect(action, actual, revision);
    if (second) records.effect('connect', 'paired', 0);
    if (material) records.command('confusion', 'material');
    records.command('close');
    if (reason) records.command('reason', reason);
    if (afterHelp) records.command('assistance', 'explanation');
    if (lost) writeFileSync(join(folder, 'study-draft-1.json'), '{}');
    const reopened = journal(folder, 'fixture', simulated);
    try {
      reopened.command('outcome', grade);
    } catch {
      return false;
    }
    return reopened.report()[0].outcome === grade;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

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
      const unscoped = journal(root, 'fiction', true);
      unscoped.command('close');
      unscoped.command('goal', 'coverage');
      unscoped.command('close');
      unscoped.effect('coverage', 'reading', 0);
      const missing = unscoped.report();
      const decision = { scope: 'isolated', resolution: { reason: canary } };
      const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
      writeFileSync(join(root, 'study-coverage-decision.json'), JSON.stringify(decision));
      unscoped.effect('coverage', 'reading', 0);
      unscoped.effect('coverage', 'refused', 0);
      const observed = journal(root, 'fiction', true).report();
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
      const created = Date.UTC(2026, 10, 1);
      const scope = practiceValidity(created);
      const afterBreak = created + 2 * 3600_000;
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
        leaked: JSON.stringify(observed).includes(canary),
        linked: observed.at(-2).savedState.receipt === hash(decision),
        borrowed: observed.at(-1).savedState.receipt !== null,
        late: missing[2].firstSubmittedAction !== null || missing[3].goal !== null,
        goalMismatch: trial({
          action: 'connect',
          actual: 'paired',
          revision: 0,
          prediction: 'access-only',
        }),
        predictionMismatch: trial({ prediction: 'permanent' }),
        validPass: trial(),
        ordinaryBreak:
          scope.starts <= created && afterBreak < scope.expires && scope.expires === scope.ends,
        materialPass: trial({ material: true, reason: 'material-misunderstanding' }),
        reasonMissing: trial({ reason: '' }),
        revisedPass: trial({ lost: true }),
      };
      const rows = Object.entries(results).map(([id, result]) => ({
        scenario: 'review',
        id,
        result,
        evidence: [report[0].savedState.draftDigest, observed.at(-2).savedState.receipt, id],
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
        firstSubmittedAction: 'reject',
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
  it('requires compatible goals, predictions, effects and a reason for both grades', () => {
    for (const [grade, reason] of [
      ['PASS', 'matched'],
      ['PASS WITH OBSERVATION', 'minor-friction'],
    ] as const) {
      const options = { grade, reason };
      const pair = { action: 'connect', actual: 'paired', revision: 0 };
      expect(trial(options)).toBe(true);
      expect(trial({ ...options, ...pair, goal: 'access', prediction: 'access-only' })).toBe(true);
      expect(trial({ ...options, ...pair })).toBe(false);
      expect(trial({ ...options, ...pair, goal: 'access', prediction: 'cost' })).toBe(false);
      expect(
        trial({ ...options, ...pair, goal: 'access', prediction: 'access-only', actual: 'review' }),
      ).toBe(false);
      expect(trial({ ...options, goal: 'access' })).toBe(false);
      expect(trial({ ...options, prediction: 'permanent' })).toBe(false);
      expect(trial({ ...options, actual: 'refused' })).toBe(false);
      expect(trial({ ...options, actual: 'accepted' })).toBe(false);
      expect(trial({ ...options, revision: 0 })).toBe(false);
      expect(trial({ ...options, revision: 2 })).toBe(false);
      expect(trial({ ...options, revision: 2, goal: 'revise' })).toBe(true);
      expect(trial({ ...options, action: 'reject' })).toBe(false);
      expect(
        trial({
          ...options,
          action: 'accept',
          goal: 'accept',
          prediction: 'research-only',
          actual: 'accepted',
        }),
      ).toBe(false);
      expect(trial({ ...options, second: true })).toBe(false);
      expect(trial({ ...options, exposure: 'unknown' })).toBe(false);
      expect(trial({ ...options, prediction: 'unknown' })).toBe(false);
      expect(trial({ ...options, afterHelp: true })).toBe(false);
      expect(trial({ ...options, reason: 'insufficient-evidence' })).toBe(false);
      expect(trial({ ...options, material: true, reason: 'material-misunderstanding' })).toBe(
        false,
      );
      expect(trial({ ...options, simulated: true })).toBe(false);
    }
    expect(
      trial({ grade: 'CORRECTION REQUIRED', reason: 'material-misunderstanding', material: true }),
    ).toBe(true);
    expect(trial({ grade: 'UNVERIFIED', reason: 'insufficient-evidence', revision: 0 })).toBe(true);
    expect(trial({ grade: 'PASS WITH OBSERVATION' })).toBe(false);
    expect(trial({ grade: 'PASS', reason: 'minor-friction' })).toBe(false);
  });
  it('links the closed assessment, preserves subsequent assistance and flags changed evidence', () => {
    const folder = mkdtempSync(join(realpathSync.native(tmpdir()), 'observer-record-'));
    try {
      const records = journal(folder, 'fiction');
      const file = join(folder, 'study-coverage-decision.json');
      writeFileSync(
        file,
        JSON.stringify({
          resolution: {
            actions: { page: { disposition: 'unresolved', reason: 'private testimony' } },
          },
        }),
      );
      records.command('goal', 'coverage');
      records.command('exposure', 'prior');
      records.command('prediction', 'open-question');
      records.effect('coverage', 'reading', 0);
      expect(() => records.command('reason', 'matched')).toThrow();
      records.command('close');
      expect(() => records.command('reason', 'private testimony')).toThrow();
      records.command('reason', 'matched');
      records.command('outcome', 'PASS');
      records.command('assistance', 'walkthrough');
      const r = journal(folder, 'fiction').report()[0];
      expect(r).toMatchObject({
        outcome: 'PASS',
        reasoning: 'matched',
        neutralTask: goals.coverage,
        firstSubmittedAction: 'coverage',
        assessment: {
          goal: 1,
          exposure: 2,
          prediction: 3,
          submitted: 4,
          closed: 5,
          evidence: { held: true },
        },
        afterClosure: [{ number: 8, value: 'walkthrough' }],
      });
      expect(JSON.stringify(r)).not.toContain('private testimony');
      writeFileSync(file, '{}');
      expect(journal(folder, 'fiction').report()[0]).toMatchObject({
        recordedOutcome: 'PASS',
        outcome: 'UNVERIFIED',
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  it('binds the submitted transition even when a later pause or derived receipt exists', () => {
    const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'private-practice-'));
    try {
      const log = journal(root, 'fiction', true);
      const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
      const prior = hash('previous');
      const row = { previous: prior, change: { kind: 'resume' } };
      const stop = { previous: hash(row), change: { kind: 'pause', reason: 'owner_pause' } };
      for (const [i, entry] of [row, stop].entries())
        writeFileSync(
          join(root, 'workload-' + (i + 1) + '.json'),
          JSON.stringify({ row: entry, digest: hash(entry) }),
        );
      log.effect('resume', 'reading', 0, prior);
      log.effect('pause', 'reading', 0, hash(row));
      log.effect('cancel', 'paused', 0, hash(row));
      writeFileSync(join(root, 'reference.json'), '{}');
      log.effect('accept', 'refused', 0);
      const accepted = { reference: hash({}) };
      writeFileSync(join(root, 'study-accepted.json'), JSON.stringify(accepted));
      log.effect('accept', 'accepted', 0);
      expect(
        log.report().map((e: { savedState: { receipt: string | null } }) => e.savedState.receipt),
      ).toEqual([hash(row), hash(stop), null, null, hash(accepted)]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('binds a proposal refusal to its receipt without copying the reason into observation history', () => {
    const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'private-practice-'));
    try {
      const log = journal(root, 'fiction');
      const record = {
        version: 'declined.v1',
        time: 4,
        owner: 'operator',
        digest: 'scope',
        confirmed: false,
        reason: 'private explanation',
      };
      const file = join(root, 'study-declined.json');
      writeFileSync(file, JSON.stringify(record));
      log.command('goal', 'administration');
      log.command('exposure', 'prior');
      log.command('prediction', 'permanent');
      log.effect('decline', 'declined', 0);
      log.command('close');
      log.command('reason', 'matched');
      log.command('outcome', 'PASS');
      expect(log.report()[0].outcome).toBe('PASS');
      expect(JSON.stringify(log.report())).not.toContain(record.reason);
      writeFileSync(file, JSON.stringify({ ...record, reason: 'different' }));
      expect(log.report()[0].outcome).toBe('UNVERIFIED');
      writeFileSync(file, JSON.stringify(record));
      writeFileSync(join(root, 'study-grant.json'), '{}');
      expect(log.report()[0].outcome).toBe('UNVERIFIED');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('exposes no decision, note or display authority to the observer', async () => {
    const gate = observer(() => {});
    for (const v of [
      'authorize',
      'decline',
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
