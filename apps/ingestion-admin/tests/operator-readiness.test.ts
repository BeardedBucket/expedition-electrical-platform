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
