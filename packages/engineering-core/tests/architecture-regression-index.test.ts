import {
  architectureIndex,
  auditExecution,
  dependencyPath,
} from '../../../scripts/architecture-reporter.js';
import { readFileSync } from 'node:fs';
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

  it('rejects missing obligations, stale production symbols, family or test references', () => {
    expect(text('vitest.config.ts')).toMatch(/reporters:\s*\[[^\]]*architectureReporter\(/);
    const doc = text(dependencyPath);
    const { anchors, families } = architectureIndex(doc);
    expect(families.size).toBeGreaterThanOrEqual(36);
    expect(anchors.size).toBeGreaterThan(0);
    for (const mutation of [
      doc.replace(/^\| @witness .+$/m, ''),
      doc.replace('#compareEngineeringProperty', '#absentConsumer'),
      doc.replace(/@transfer +\| +conversion\.dc-duty/, '@transfer | other.family'),
      doc.replace(/^\| @pilot .+$/m, ''),
      doc.replace('#reconcileInterpretation', '#absentPilotConsumer'),
      doc.replace('sparse-system.test.ts', 'missing.test.ts'),
      doc.replace('sparse-system.test.ts', 'prepared-controller-lifecycle.test.ts'),
      doc.replace(/^(\| conversion\.dc-duty +\|)[^|]*/m, '$1 '),
    ]) {
      expect(mutation).not.toBe(doc);
      expect(() => architectureIndex(mutation)).toThrow();
    }
  });

  it('rejects undiscovered or skipped tests, empty executions and partial proof even after a green test', () => {
    const { anchors } = architectureIndex();
    const one = new Map([['equality' as const, anchors.get('equality')!]]);
    const test = { name: 'voltage [equality]', file: one.get('equality')!, meta: {}, passed: true };
    expect(() => auditExecution(one, [])).toThrow(/undiscovered/);
    expect(() => auditExecution(one, [{ ...test, passed: false }])).toThrow(/skipped/);
    expect(() => auditExecution(one, [test])).toThrow(/missing consumer/);
    const observation = {
      scenario: 'forward/12',
      id: 'mode.source_voltage_range_v',
      result: ['SATISFIED', 'UNRESOLVED'],
      evidence: ['row.a', 'row.b'],
    };
    for (const [rows, error] of [
      [[observation], /missing/],
      [[observation, observation], /duplicate/],
      [[{ ...observation, evidence: [] }], /empty evidence/],
      [[{ ...observation, result: ['SATISFIED', 'SATISFIED'] }], /wrong result/],
      [[{ ...observation, id: 'other' }], /unexpected/],
    ] as const)
      expect(() => auditExecution(one, [{ ...test, meta: { equality: rows } }])).toThrow(error);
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
