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
    'data/ingestion/observation-contract.json',
    'packages/ingestion-runtime/windows/Invoke-IngestionResponses.ps1',
  ])
    await visit(path);
  return hash.digest('hex');
}
// Evidence is supplied separately from the installer pin. An assessment
// can diagnose a later deployment, but cannot authorize a connection.
export type ProofSet = Record<string, string>;
// Expected receipt digest comes from the independent installer, never from
// the document being checked. This build has no production release root.
export function assessReadiness(
  release: Release,
  raw: string,
  expected: string,
  evidence: ProofSet,
  now: number,
  purpose: 'recover' | 'dispatch' = 'dispatch',
) {
  const ok = (v: unknown) => {
    if (!v) throw Error('Missing, changed or stale study release evidence');
  };
  ok(
    (release.mode === 'intercepted' || release.mode === 'included') &&
      !!release.operator.trim() &&
      sha(raw) === expected,
  );
  const packet = JSON.parse(raw);
  ok(Object.keys(packet).sort().join(',') === 'inspected,proofs,release,version');
  ok(
    JSON.stringify(packet) === raw &&
      packet.version ===
        (release.mode === 'intercepted' ? 'offline.release.v1' : 'installation.assessment.v1') &&
      JSON.stringify(packet.release) === JSON.stringify(release),
  );
  ok(
    [now, release.expires, packet.inspected].every(Number.isSafeInteger) &&
      packet.inspected <= now &&
      packet.inspected < release.expires &&
      (purpose === 'recover' || now < release.expires),
  );
  for (const k of ['scope', 'configuration', 'pin', 'accounting', 'build'] as const)
    ok(/^[a-f0-9]{64}$/.test(release[k]));
  ok(JSON.stringify(Object.keys(packet.proofs)) === JSON.stringify(checks));
  ok(Object.keys(evidence).sort().join(',') === [...checks].sort().join(','));
  const binding = sha(JSON.stringify(release));
  for (const c of checks) {
    const source = evidence[c];
    ok(typeof source === 'string' && source.trim() && sha(source) === packet.proofs[c]);
    const row = JSON.parse(source);
    ok(
      JSON.stringify(row) === source &&
        Object.keys(row).sort().join(',') === 'binding,check,decision,evidence,expires,observed',
    );
    ok(
      row.check === c &&
        row.binding === binding &&
        row.decision === 'pass' &&
        typeof row.evidence === 'string' &&
        row.evidence.trim(),
    );
    ok(
      Number.isSafeInteger(row.observed) &&
        Number.isSafeInteger(row.expires) &&
        row.observed <= packet.inspected &&
        packet.inspected < row.expires &&
        (purpose === 'recover' || now < row.expires),
    );
  }
}
export function checkRelease(...args: Parameters<typeof assessReadiness>) {
  if (args[0].mode !== 'intercepted' || args[0].operator !== 'Fictional operator')
    throw Error('Live release disabled');
  assessReadiness(...args);
}
