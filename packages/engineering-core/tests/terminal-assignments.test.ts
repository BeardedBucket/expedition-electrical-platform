import { describe, expect, it } from 'vitest';
import { publishedTerminalAssignments } from '../src/terminal-assignments.js';
import type { SourceGroundedDraft, SourceGroundedFact } from '../src/source-grounded-draft.js';

// Synthetic transcriptions exercise the closed table grammar. Actual job
// lifecycle, reviewed sources and canonical validation are tested separately.
const port = {
  id: 'X3',
  label: 'Synthetic output',
  domain: 'dc',
  direction: 'output',
  source_fact_ids: ['fixture.terminals'],
  voltage_v: 18,
} as const;
const decode = (value: string, factOverrides: Partial<SourceGroundedFact> = {}) =>
  publishedTerminalAssignments(
    {
      facts: [
        {
          id: 'fixture.terminals',
          quantity: 'output_terminal_assignments',
          normalized: { value, unit: 'text' },
          conditions: [],
          unresolved_conditions: [],
          disposition: 'retained_source_fact',
          ...factOverrides,
        },
      ],
    } as unknown as SourceGroundedDraft,
    { ...port, source_fact_ids: [...port.source_fact_ids] },
  );

describe('published DC terminal assignments', () => {
  it('retains explicit discrete pins, polarity and independent ground without inventing connectivity', () => {
    expect(decode('X3: 1, 4 = -Out; 2 = +Out; 3 = PE')).toEqual([
      {
        group_id: 'X3',
        designation: '1',
        label: '-Out',
        potential: 'negative',
        source_fact_id: 'fixture.terminals',
      },
      {
        group_id: 'X3',
        designation: '4',
        label: '-Out',
        potential: 'negative',
        source_fact_id: 'fixture.terminals',
      },
      {
        group_id: 'X3',
        designation: '2',
        label: '+Out',
        potential: 'positive',
        source_fact_id: 'fixture.terminals',
      },
      {
        group_id: 'X3',
        designation: '3',
        label: 'PE',
        potential: 'protective_earth',
        source_fact_id: 'fixture.terminals',
      },
    ]);
  });

  it.each([
    'X1 1=-Out;2=+Out',
    'X3 1=-Out;1=+Out',
    'X3 1-2=-Out;3=+Out',
    'X3 1=-Out;2=unknown',
    'X3 1=-Out;2=+Out;ground beside 2',
  ])('withholds the entire group for foreign, competing or partial expressions %s', (table) => {
    expect(decode(table)).toEqual([]);
  });

  it('withholds assignments if publication conditions or ambiguity are retained', () => {
    expect(
      decode('X3 1=-Out;2=+Out', { unresolved_conditions: ['installed edition unknown'] }),
    ).toEqual([]);
    expect(decode('X3 1=-Out;2=+Out', { disposition: 'evidence_ambiguity' })).toEqual([]);
  });
});
