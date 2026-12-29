import {
  mkdtemp,
  writeFile,
  readFile,
  link,
  rm,
  mkdir,
  copyFile,
  realpath,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import {
  assertActiveStorage,
  isOurAdmission,
  releaseAdmissionWitness,
  withCanonicalRecordLock,
} from '@expedition/ingestion';
import { fileResearchLedger } from '../src/accounting-journal.js';
import { FileIngestionJobStore } from '../src/job-store.js';

it('preserves readback and refuses authority on relocated and partly restored stores', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'quarantine-'));
  try {
    const target = join(root, 'fixture.yaml'),
      ticket = randomUUID(),
      mark = target + '.' + ticket + '.admitting';
    const bytes = 'fictional admission';
    await writeFile(target, bytes);
    await copyFile(target, mark);
    expect(await isOurAdmission(target, ticket, bytes)).toBe(false);
    await rm(mark);
    await link(target, mark);
    const work = join(root, 'next');
    await mkdir(work);
    const journal = fileResearchLedger(join(work, 'research-v3'));
    const store = new FileIngestionJobStore(join(work, 'jobs'));
    const key = 'c'.repeat(64);
    expect(await journal.countClaim!(key, key, true)).toBe(true);
    const before = await journal.accounting();
    await writeFile(join(root, '.expedition-recovery-inactive'), '');
    expect(() => assertActiveStorage(join(work, 'missing', 'child'))).toThrow(/Inactive recovery/);
    expect(await journal.accounting()).toEqual(before);
    expect(await journal.status()).toEqual({ status: 'ledger_unavailable' });
    expect(await journal.countClaim!(key, key, false)).toBe(true);
    await expect(journal.countClaim!('d'.repeat(64), key, true)).rejects.toThrow(
      /Inactive recovery/,
    );
    await expect(store.create({} as never)).rejects.toThrow(/Inactive recovery/);
    await expect(withCanonicalRecordLock(target, async () => true)).rejects.toThrow(
      /Inactive recovery/,
    );
    await expect(releaseAdmissionWitness(target, ticket)).rejects.toThrow(/Inactive recovery/);
    expect(await isOurAdmission(target, ticket, bytes)).toBe(true);
    expect(await isOurAdmission(target, ticket, bytes + '!')).toBe(false);
    expect(await readFile(mark, 'utf8')).toBe(bytes);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
