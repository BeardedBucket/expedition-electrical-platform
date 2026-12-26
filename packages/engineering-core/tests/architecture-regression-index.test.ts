import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const text = (file: string) => readFileSync(resolve(root, file), 'utf8');
const directive = 'docs/ENGINEERING_INPUT_DEVELOPMENT.md';

// Check the policy entry points and the consumer references. Proof of an
// actual engineering dependency belongs in the corresponding behavioral test.
describe('architecture regression guidance', () => {
  it('has one governing section and a working route from each development and handoff entry', () => {
    expect(text(directive).match(/^## Architecture Regression Prevention\s*$/gim)).toHaveLength(1);
    for (const path of [
      'PROJECT_CHARTER.md',
      'AGENTS.md',
      'packages/ingestion/AGENTS.md',
      '.github/copilot-instructions.md',
      'CONTRIBUTING.md',
      'docs/ENGINEERING_MILESTONE_ROADMAP.md',
      'docs/OWNER_HANDOFF.md',
      '.github/pull_request_template.md',
    ]) {
      const link = text(path).match(/\]\(([^)#]+)#architecture-regression-prevention\)/i);
      expect(link?.[1], path).toBeTruthy();
      expect(resolve(root, dirname(path), link![1]), path).toBe(resolve(root, directive));
    }
  });

  it('indexes each family once with populated stages and an existing production consumer', () => {
    const rows = text('docs/ENGINEERING_EVIDENCE_DEPENDENCIES.md')
      .split(/\r?\n/)
      .filter((r) => /^\| [a-z]+\./.test(r))
      .map((r) =>
        r
          .split('|')
          .slice(1, -1)
          .map((s) => s.trim()),
      );
    // PR #91 starts with the 36 requirement families in the integrated audit.
    // Add future families without dropping any of these scopes silently.
    expect(rows.length).toBeGreaterThanOrEqual(36);
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length);
    for (const row of rows) {
      expect(row.every(Boolean), row[0]).toBe(true);
      const consumer = row.at(-1)!.replaceAll('`', '');
      expect(consumer, row[0]).toMatch(/^[\w-]+\.ts$/);
      expect(statSync(resolve(root, 'packages/engineering-core/src', consumer)).isFile()).toBe(
        true,
      );
    }
  });
});

it('keeps the logical and installed evidence boundary in acceptance and continuation', () => {
  for (const file of [
    'AGENTS.md',
    'docs/ARCHITECTURE.md',
    'docs/ENGINEERING_INPUT_DEVELOPMENT.md',
    'docs/ENGINEERING_MILESTONE_ROADMAP.md',
    'docs/OWNER_HANDOFF.md',
  ]) {
    expect(text(file), file).toContain('## Logical design and installation evidence');
  }
});
