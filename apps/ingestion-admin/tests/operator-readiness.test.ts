import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { it, expect } from 'vitest';

it('requires a release inventory for operator surfaces including read-only and embedded views', () => {
  const root = process.cwd();
  const guide = readFileSync(resolve(root, 'docs/OPERATOR_READINESS.md'), 'utf8');
  const [interventions, index] = guide.split('## Screen ownership index');
  const rows = new Map(Array.from(index!.matchAll(/^\* `([^`]+)` → (.+)$/gm), (x) => [x[1], x[2]]));
  const visit = (path: string): string[] =>
    readdirSync(path, { withFileTypes: true }).flatMap((e) => {
      const full = resolve(path, e.name);
      if (e.isDirectory())
        return ['node_modules', 'dist', 'coverage', 'tests', 'build'].includes(e.name)
          ? []
          : visit(full);
      return /^(?!.*\.test\.).*\.tsx$/.test(e.name)
        ? [relative(root, full).replaceAll('\\', '/')]
        : [];
    });
  const actual = visit(resolve(root, 'apps'));
  expect([...rows.keys()].sort()).toEqual(actual.sort());
  for (const key of rows.values()) expect(interventions).toContain(key);
  for (const risk of [
    'Coverage before challenge',
    'Pause this study',
    'Cancel this study',
    'Independent task protocol',
    'expired code',
    'read-only inspection',
  ])
    expect(interventions).toContain(risk);
});

it('requires reinspection for changed intervention behavior even at unchanged paths', () => {
  const root = process.cwd();
  // LF normalization is only for this change detector. Never normalize
  // transport, executable, decision or authority hashes.
  function collect(name: string): string[] {
    return readdirSync(resolve(root, name), { withFileTypes: true }).flatMap((e) => {
      const file = name + '/' + e.name;
      if (e.isDirectory())
        return ['node_modules', 'dist', 'coverage', 'tests', 'build'].includes(e.name)
          ? []
          : collect(file);
      return !/\.test\./.test(file) && /\.(?:tsx?|mjs|html|css)$/.test(e.name) ? [file] : [];
    });
  }
  const members = [
    ...collect('apps'),
    'scripts/benchmark.py',
    'scripts/benchmark_admin.py',
    'scripts/benchmark_plan.py',
    'scripts/benchmark_scoring.py',
    'scripts/benchmark-budget.mjs',
    'scripts/benchmark-browser.mjs',
    'packages/ingestion/src/visual-evidence.ts',
    'packages/ingestion/src/evidence-premises.ts',
    'packages/ingestion/src/printed-lines.ts',
    'packages/ingestion/src/rendered-text.ts',
    'packages/ingestion/src/current-rendering.ts',
    'packages/ingestion/src/pdf-print.ts',
    'packages/ingestion/src/document-extraction.ts',
    'packages/ingestion/src/rendered-dependencies.ts',
    'packages/ingestion/src/document-reconciliation.ts',
    'packages/ingestion/src/interpretation-contract.ts',
    'packages/ingestion/src/interpreted-observation.ts',
    'packages/ingestion/src/prepared-consumer-review.ts',
    'packages/ingestion/src/reconcile-evidence-packet.ts',
    'packages/ingestion-runtime/src/benchmark-policy.ts',
    'packages/ingestion-runtime/src/reference-count.ts',
    'packages/ingestion-runtime/src/reference-plan.ts',
    'packages/ingestion-runtime/src/reference-observations.ts',
    'packages/ingestion-runtime/src/reference-policy.ts',
    'packages/ingestion-runtime/src/accounting.ts',
    'scripts/benchmark_calibration.py',
    'scripts/observation_contract.py',
    'data/ingestion/observation-contract.json',
    'packages/ingestion/src/observation-contract.ts',
    'scripts/reference_queue.html',
    'scripts/operator-acceptance.ts',
    'docs/operator-acceptance.json',
    'scripts/reference_regions.py',
    'data/ingestion/review-reasons.json',
    'packages/ingestion/src/authored-fact-review.ts',
    'packages/ingestion/src/authored-admission.ts',
    'scripts/reference-practice.mjs',
    'scripts/reference-observer.mjs',
    'scripts/reference_fixture.py',
    'scripts/reference_inventory.py',
    'scripts/reference_study.py',
    'scripts/reference-browser.mjs',
    'scripts/Start-ReferencePractice.ps1',
    'scripts/reference_service.py',
    'scripts/reference-page.mjs',
    'packages/ingestion-runtime/src/reference-coordinator.ts',
    'packages/ingestion-runtime/src/reference-execution.ts',
    'packages/ingestion-runtime/src/workload-control.ts',
  ];
  const pending = Object.fromEntries(
    members.sort().map((name) => [
      name,
      createHash('sha256')
        .update(readFileSync(resolve(root, name), 'utf8').replaceAll('\r\n', '\n'))
        .digest('hex'),
    ]),
  );
  const accepted = JSON.parse(readFileSync(resolve(root, 'docs/operator-inventory.json'), 'utf8'));
  expect(pending).toEqual(accepted);
});

import entries from '../../../docs/operator-acceptance.json';
import { impact, effort } from '../../../scripts/operator-acceptance.js';

it('requires targeted verification on any changed consequence and never grades a passive wait', () => {
  expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  for (const entry of entries) {
    expect(readFileSync(resolve(entry.automation), 'utf8')).toBeTruthy();
    expect(impact(entry, false).reusable).toBe(false);
  }
  expect(entries.filter((e) => impact(e, true).reusable).map((e) => e.id)).toEqual([
    'navigate',
    'help',
    'inspect',
    'submit',
  ]);
  for (const k of Object.keys(entries[0]!.contract)) {
    const changed = structuredClone(entries[0]!);
    Object.assign(changed.contract, { [k]: 'altered' });
    expect(impact(changed, true)).toMatchObject({
      material: [k],
      reusable: false,
      needsPerson: true,
    });
  }
  expect(effort({ waiting: 25, setup: 0 })).toMatchObject({
    waiting: 25,
    activeReview: null,
    setup: 0,
    resourceIncident: null,
  });
  expect(() => effort({ activeReview: -1 })).toThrow();
});
