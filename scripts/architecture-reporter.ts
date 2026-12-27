import type { Traces } from './architecture-evidence.js';
import { readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import assert from 'node:assert/strict';
import type { Reporter } from 'vitest/reporters';
import {
  obligations,
  verifyObservations,
  type Observation,
  type Proof,
} from './architecture-proof.js';

const read = (file: string) => readFileSync(resolve(file), 'utf8');
export const dependencyPath = 'docs/ENGINEERING_EVIDENCE_DEPENDENCIES.md';
export function architectureIndex(document = read(dependencyPath)) {
  const rows = document
    .split(/\r?\n/)
    .filter((line) => /^\| (?:[a-z]+\.|@)/.test(line))
    .map((r) =>
      r
        .split('|')
        .slice(1, -1)
        .map((s) => s.trim()),
    );
  const families = new Set<string>();
  const anchors = new Map<Proof, string>();
  for (const row of rows) {
    const [name] = row;
    if (name!.startsWith('@')) continue;
    assert(
      row.length === 7 && row.every(Boolean) && !families.has(name!),
      'invalid dependency ' + name,
    );
    families.add(name!);
    const consumer = row.at(-1)!.replaceAll('`', '');
    assert.match(consumer, /^[\w-]+\.ts$/);
    assert(read('packages/engineering-core/src/' + consumer).trim());
  }
  assert(families.size >= 36, 'missing engineering families');
  for (const [name, refs, rule, consumer, test, ...extra] of rows) {
    if (!name!.startsWith('@')) continue;
    const key = name!.slice(1) as Proof;
    assert(
      Object.hasOwn(obligations, key) && !anchors.has(key) && !extra.length,
      'invalid proof ' + name,
    );
    for (const ref of refs!.split(',')) assert(families.has(ref.trim()), 'invalid family ' + ref);
    for (const entry of [rule, consumer]) {
      assert.match(entry!, /^packages\/[\w-]+\/src\/[\w-]+\.ts#\w+$/);
      const [file, symbol] = entry!.split('#');
      assert.match(
        read(file!),
        new RegExp('^export (?:async )?(?:function|const) ' + symbol + '\\b', 'm'),
        entry,
      );
    }
    assert.match(test!, /^(apps|packages)\/[\w-]+\/tests\/[\w-]+\.test\.tsx?$/);
    assert(read(test!).includes('[' + key + ']'), 'missing test tag ' + key);
    anchors.set(key, test!);
  }
  assert.deepEqual(
    [...anchors.keys()].sort(),
    Object.keys(obligations).sort(),
    'missing obligations',
  );
  return { anchors, families };
}
type Executed = { file: string; name: string; passed: boolean; meta: object };
export function auditExecution(anchors: Map<Proof, string>, executed: Executed[], focused = false) {
  let count = 0,
    tests = 0;
  for (const [key, file] of anchors) {
    const run = executed.filter((t) => t.file === file);
    if (focused && !run.length) continue;
    const found = run.filter((t) => t.name.includes('[' + key + ']'));
    assert.equal(found.length, 1, 'undiscovered or duplicate required test ' + key);
    assert(found[0]!.passed, 'skipped or unsuccessful required test ' + key);
    const rows = (found[0]!.meta as Record<string, Observation[]>)[key]!;
    verifyObservations(key, rows, (found[0]!.meta as Record<string, Traces>)[key + 'Origins']);
    count += rows.length;
    tests++;
  }
  return { tests, count };
}

// Consume the actual runner result once, after execution. Never infer a
// pass from source text, a previous run's report, or test collection alone.
export function architectureReporter(focused: boolean): Reporter {
  return {
    onFinished(files = []) {
      const start = performance.now();
      try {
        const { anchors, families } = architectureIndex();
        const targets = new Set(anchors.values());
        const executed: Executed[] = [];
        for (const f of files) {
          const file = relative(process.cwd(), f.filepath).replaceAll('\\', '/');
          if (!targets.has(file)) continue;
          const visit = (node: (typeof f.tasks)[number]) => {
            if (node.type === 'suite') node.tasks.forEach(visit);
            else
              executed.push({
                file,
                name: node.name,
                passed:
                  node.result?.state === 'pass' && node.mode !== 'skip' && node.mode !== 'todo',
                meta: node.meta,
              });
          };
          f.tasks.forEach(visit);
        }
        const result = auditExecution(anchors, executed, focused);
        console.log(
          '[architecture]',
          focused ? 'focused' : 'full',
          families.size,
          'families indexed,',
          result.tests,
          'proofs,',
          result.count,
          'outcomes checked in',
          (performance.now() - start).toFixed(1),
          'ms',
        );
      } catch (error) {
        process.exitCode = 1;
        console.error('[architecture] verification failed', error);
      }
    },
  };
}
