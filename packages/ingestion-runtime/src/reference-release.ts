import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { sha } from './accounting.js';

export const checks = [
  'build',
  'protocol',
  'installation',
  'historicalPrefix',
  'transport',
  'funding',
  'handling',
  'operatorExercise',
  'ownerRelease',
] as const;
export type Release = {
  mode: 'intercepted' | 'included';
  scope: string;
  operator: string;
  configuration: string;
  pin: string;
  accounting: string;
  expires: number;
  build: string;
};
export async function studyBuild(repository: string) {
  const hash = createHash('sha256');
  async function visit(relative: string) {
    const file = join(repository, relative);
    const stat = await lstat(file);
    if (stat.isSymbolicLink()) throw Error('Redirected study build');
    if (stat.isDirectory()) {
      if ((await realpath(file)) !== file) throw Error('Indirect study build');
      const names = (await readdir(file)).sort();
      if (!names.length) throw Error('Empty study build');
      for (const n of names)
        if (!/\.(map|ts|tsbuildinfo)$/.test(n)) await visit(relative + '/' + n);
    } else
      hash.update(
        JSON.stringify([
          relative,
          createHash('sha256')
            .update(await readFile(file))
            .digest('hex'),
        ]),
      );
  }
  for (const path of [
    'apps/ingestion-admin/dist',
    'packages/ingestion-runtime/dist',
    'packages/ingestion/dist',
    'packages/engineering-core/dist',
    'packages/ingestion-runtime/windows/Invoke-IngestionResponses.ps1',
  ])
    await visit(path);
  return hash.digest('hex');
}
// Expected receipt digest comes from the independent installer, never from
// the document being checked. This build has no production release root.
export function checkRelease(release: Release, raw: string, expected: string, now: number) {
  const ok = (v: unknown) => {
    if (!v) throw Error('Missing, changed or stale study release evidence');
  };
  ok(
    release.mode === 'intercepted' &&
      release.operator === 'Fictional operator' &&
      sha(raw) === expected,
  );
  const packet = JSON.parse(raw);
  ok(
    JSON.stringify(packet) === raw &&
      packet.version === 'offline.release.v1' &&
      JSON.stringify(packet.release) === JSON.stringify(release),
  );
  ok(
    [now, release.expires, packet.inspected].every(Number.isSafeInteger) &&
      packet.inspected <= now &&
      now < release.expires,
  );
  for (const k of ['scope', 'configuration', 'pin', 'accounting', 'build'] as const)
    ok(/^[a-f0-9]{64}$/.test(release[k]));
  ok(JSON.stringify(Object.keys(packet.proofs)) === JSON.stringify(checks));
  for (const c of checks)
    ok(packet.proofs[c] === sha(JSON.stringify([release, c, 'fictional pass'])));
}
