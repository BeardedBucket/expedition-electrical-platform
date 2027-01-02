import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm, readdir, readFile, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { intakeRequest } from '../server/ingestion-research.js';
import { FileIngestionJobStore } from '@expedition/ingestion-runtime';

import { recordProof, verifyObservations } from '../../../scripts/architecture-proof.js';
it('binds requester and exact copies without authorizing product or study [intake]', async ({
  task,
}) => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'request-')));
  const original = (n: string) => Buffer.from('%PDF-1.7 fictional page ' + n);
  const digest = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const sources = ['1', '2'].map((number, i) => ({
    number,
    plan: digest(Buffer.from(number)),
    model: 'K-4' + number,
    manufacturer: 'Test instruments',
    part: i ? 'A.1' : 'B.3',
    revision: i ? 'Edition 7' : null,
    pages: 1,
    source: digest(original(number)),
  }));
  const request = {
    requestId: 'origin-A',
    scope: 'scope-A',
    requester: 'Synthetic operator',
    previous: null,
    schedule: 'proposal',
    sources,
  };
  try {
    await expect(
      intakeRequest(
        temp,
        { ...request, sources: sources.map((s) => ({ ...s, part: null })) },
        original,
        true,
      ),
    ).rejects.toThrow(/part|ordering/);
    const first = await intakeRequest(temp, request, original, true);
    expect(new Set(first.jobs).size).toEqual(2);
    expect(await intakeRequest(temp, request, original, true)).toEqual(first);
    const store = new FileIngestionJobStore(join(temp, 'ingestion', 'jobs'));
    expect(await store.listJobIds()).toHaveLength(2);
    for (const id of first.jobs)
      expect((await store.load(id)).state).toEqual('source_resolution_required');
    for (const changed of [
      { requester: 'Other' },
      { scope: 'replaced' },
      { sources: [...sources].reverse() },
      { sources: sources.slice(0, 1) },
      { sources: sources.map((s) => ({ ...s, revision: 'other' })) },
    ]) {
      await expect(intakeRequest(temp, { ...request, ...changed }, original)).rejects.toThrow();
    }
    const file = join(temp, 'ingestion', sources[0]!.source + '.pdf');
    await rename(file, file + '.prior');
    await expect(intakeRequest(temp, request, original)).rejects.toThrow();
    await writeFile(file, original('2'));
    await expect(intakeRequest(temp, request, original)).rejects.toThrow();
    await writeFile(file, await readFile(file + '.prior'));
    expect(await intakeRequest(temp, request, original)).toEqual(first);
    const latest = await intakeRequest(temp, request, original);
    const rows = Object.entries({
      jobs: latest.jobs.length,
      exact: first.digest === latest.digest,
      product: !!(await store.load(latest.jobs[0]!)).approval,
      authorization: (await readdir(temp)).some((x) => x.includes('grant')),
    }).map(([id, result]) => ({
      scenario: 'reopened',
      id,
      result,
      evidence: [latest.digest, ...latest.jobs],
    }));
    expect(() => verifyObservations('intake', rows.slice(1))).toThrow();
    expect(() =>
      verifyObservations(
        'intake',
        rows.map((r) => ({ ...r, result: true })),
      ),
    ).toThrow();
    recordProof(task, 'intake', rows);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
