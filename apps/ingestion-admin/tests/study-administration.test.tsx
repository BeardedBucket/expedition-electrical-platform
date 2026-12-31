import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { StudySetup, StudyRecovery, StudyResults } from '../src/StudyAdministration';
import type { ReferenceStudy } from '@expedition/ingestion-runtime';
type Snapshot = ReturnType<ReferenceStudy['snapshot']>;
const now = Date.parse('2026-12-31T12:00:00Z');
const source = {
  phase: 'proposed',
  plan: {
    scope: {
      tasks: ['one', 'two'].map((original) => ({
        original,
        identity: { model: original },
        side: 'A',
        pages: 2,
      })),
      cap: 25000000,
      terms: {
        expires: new Date(now + 600000).toISOString(),
        models: { A: 'reader one', B: 'reader two' },
      },
    },
  },
} as unknown as Snapshot;
afterEach(cleanup);
it('setup preserves the trusted ordered pair and prepares only a proposal', () => {
  const act = vi.fn();
  render(<StudySetup study={source} pending={false} now={now} act={act} error="" />);
  const button = screen.getByText('Prepare proposal') as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Study name'), { target: { value: 'Exercise' } });
  fireEvent.click(screen.getByText('Recoverable interruptions'));
  const amount = screen.getByLabelText(/Run limit/);
  fireEvent.change(amount, { target: { value: '25.000001' } });
  expect(button.disabled).toBe(true);
  fireEvent.change(amount, { target: { value: '1.65' } });
  fireEvent.click(button);
  expect(act.mock.calls).toEqual([
    [
      'prepare',
      {
        name: 'Exercise',
        scenario: 'recovery',
        authorization: 1650000,
        until: now + 600000,
        originals: ['one', 'two'],
      },
    ],
  ]);
});
it('separates the installed publication source from exercise selection and preserves the previous proposal', () => {
  const act = vi.fn();
  const previous = {
    name: 'First study',
    scenario: 'recovery',
    authorization: 2000000,
    until: now + 300000,
    originals: ['one', 'two'],
    owner: 'operator',
    plan: 'plan',
  } as const;
  render(
    <StudySetup
      selected="recovery"
      previous={{ ...previous, originals: [...previous.originals] }}
      study={source}
      pending={false}
      now={now}
      act={act}
      error=""
    />,
  );
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByText(/No ingestion request/)).toBeTruthy();
  expect(screen.getAllByText('Original PDF identity')).toHaveLength(2);
  expect((screen.getByLabelText('Study name') as HTMLInputElement).value).toBe('First study');
  fireEvent.change(screen.getByLabelText('Study name'), { target: { value: 'Revision' } });
  expect(act).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Prepare proposal'));
  expect(act).toHaveBeenCalledWith('prepare', {
    name: 'Revision',
    scenario: 'recovery',
    authorization: 2000000,
    until: now + 300000,
    originals: ['one', 'two'],
  });
  expect(previous.name).toBe('First study');
});
it('keeps the original shortfall distinct from a later balance and cannot start work', () => {
  const act = vi.fn();
  render(
    <StudyRecovery
      study={
        {
          ...source,
          phase: 'paused',
          reason: 'insufficient_funding',
          steps: [],
          budget: {
            maximum: 552965,
            reason: 'insufficient_funding',
            shortfall: 552965,
            limits: [{ name: 'funding', available: 0, shortfall: 552965 }],
          },
          refreshedFunds: { available: 18000000, asOf: now, expires: now + 600000 },
        } as unknown as Snapshot
      }
      pending={false}
      act={act}
    />,
  );
  expect(screen.getByText(/shortfall .*0.552965/)).toBeTruthy();
  expect(screen.getByText(/Separate funding observation .*18.00/)).toBeTruthy();
  fireEvent.click(screen.getByText('Check available funding'));
  expect(act.mock.calls).toEqual([['check-funding']]);
});
it('shows retained reasons, correction and source history without editing decisions or duplicating totals', () => {
  const original = {
    concept: 'Output',
    literal: '8 A',
    subject: 'M',
    conditions: [],
    restrictions: [],
    evidence: [{ page: 2, locator: 'Note', passage: '8 A' }],
  };
  const base = {
    model: 'M',
    publication: '2',
    original,
    readings: { A: original },
    source: 'fixture',
  };
  const findings = [
    {
      ...base,
      key: 'a',
      status: 'human_confirmed',
      action: 'correct',
      value: { ...original, concept: 'Revised output', literal: '7 A', scope: 'charge only' },
      assertion: 'same',
    },
    { ...base, key: 'b', status: 'sample_inspected', action: 'confirm', assertion: 'same' },
    { ...base, key: 'c', status: 'rejected', action: 'reject', reason: 'Wrong model' },
  ];
  const data = {
    ...source,
    phase: 'accepted',
    history: [],
    summary: { findings, assertions: 1, groups: { human_confirmed: 1 }, held: 0, rejected: 1 },
  } as unknown as Snapshot;
  const before = JSON.stringify(data);
  render(<StudyResults study={data} />);
  expect(screen.getByText(/3 of 3 rows .*1 linked/)).toBeTruthy();
  const corrected = screen.getByRole('button', { name: /Revised output/ });
  expect(corrected.textContent).toContain('7 A');
  expect(corrected.textContent).not.toContain('8 A');
  fireEvent.click(corrected);
  expect(screen.getByText('Reviewed interpretation')).toBeTruthy();
  fireEvent.click(screen.getByText('Original page 2'));
  const img = screen.getByRole('img');
  expect(img.getAttribute('src')).toBe('/api/ingestion/research/2-2.png');
  fireEvent.error(img);
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'wrong model' } });
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText(/Reason or note .*Wrong model/)).toBeTruthy();
  expect(JSON.stringify(data)).toBe(before);
});

import { practiceDirectory, type PracticeCollection } from '../server/host';

it('binds the directory to installed requests and keeps stale or competing starts inert', async () => {
  let phase = 'proposed',
    count = 0;
  const study = {
    snapshot: () => ({ phase, steps: [], plan: { digest: 'isolated' }, administration: {} }),
  } as unknown as ReferenceStudy;
  let request: ReturnType<PracticeCollection['assignment']>;
  const source: PracticeCollection = {
    catalog: () => ({ revision: 'initial', labels: {}, retired: new Set() }),
    size: () => 1,
    open: vi.fn(),
    original: vi.fn(),
    assignment: (_i, scenario) => {
      if (scenario) request = { scenario, scope: 'isolated', requestId: 'R1' };
      return request;
    },
  };
  const lib = practiceDirectory('unused', { study }, source);
  expect(() => lib.assigned(0)).toThrow();
  await expect(lib.open(1)).rejects.toThrow();
  await expect(lib.allocate(0, 'unknown', undefined)).rejects.toThrow();
  await expect(lib.allocate(0, 'recovery', undefined)).resolves.toEqual({ index: 0 });
  await expect(lib.allocate(0, 'standard', undefined)).rejects.toThrow();
  expect(lib.assigned(0).scenario).toBe('recovery');
  expect(source.open).not.toHaveBeenCalled();
  expect(() => lib.manage('reset', 'stale', ['isolated'], null)).toThrow();
  expect(() => lib.manage('delete', 'initial', ['another'], null)).toThrow();
  await lib.write(0, async () => {
    expect(() => lib.manage('delete', 'initial', ['isolated'], null)).toThrow();
    await expect(lib.allocate(1, 'standard', undefined)).rejects.toThrow();
  });
  expect(lib.manage('rename', 'initial', ['isolated'], 'Renamed')).toEqual({ changed: 1 });
  await lib.exclusive(async () => {
    await expect(lib.exclusive(async () => count++)).rejects.toThrow();
    phase = 'reading';
  });
  await expect(lib.exclusive(async () => count++)).rejects.toThrow();
  expect(count).toBe(0);
  expect(() => lib.manage('reset', 'initial', ['isolated'], null)).toThrow();
  phase = 'paused';
  expect(() => lib.manage('delete', 'initial', ['isolated'], null)).toThrow();
  phase = 'reading';
  expect((await lib.list())[0]?.phase).toBe('reading');
  request = { scenario: 'recovery', scope: 'substitution', requestId: 'R1' };
  await expect(lib.list()).rejects.toThrow();
  expect(() => lib.assigned(0)).toThrow();
});
