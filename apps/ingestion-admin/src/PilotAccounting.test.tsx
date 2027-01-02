import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { PilotAccounting } from './PilotAccounting.js';
import type { AccountingReport } from '@expedition/ingestion-runtime';

afterEach(cleanup);
it('shows holds and usage independently of bills and execution rights, and clears stale amounts on failure', async () => {
  const statement: AccountingReport = {
    status: 'reconcile',
    held_micro_usd: 300,
    billed_micro_usd: null,
    recognized_micro_usd: 70,
    committed_micro_usd: 370,
    available_micro_usd: 630,
    estimate_micro_usd: 600,
    reservations: 2,
    reserved_micro_usd: 600,
    lifetime_micro_usd: 1000,
    billed_transactions: 0,
    released_micro_usd: 230,
    authorized_micro_usd: 0,
    unresolved: 1,
    transactions: [
      {
        id: 'a'.repeat(64),
        period: '2026-12',
        reservation: 300,
        net: 300,
        hold: 300,
        state: 'uncertain',
        recognized: null,
        billed: null,
        released: 0,
      },
      {
        id: 'b'.repeat(64),
        period: '2026-12',
        reservation: 300,
        net: 70,
        hold: 0,
        state: 'usage',
        recognized: 70,
        billed: null,
        released: 230,
      },
    ],
  };
  const read = vi
    .fn()
    .mockResolvedValueOnce(statement)
    .mockRejectedValueOnce(Error('private diagnostic'));
  render(<PilotAccounting read={read} />);
  expect(await screen.findByText('Outcome unknown')).toBeVisible();
  expect(screen.getByText('Usage recognized')).toBeVisible();
  for (const [label, value] of [
    ['Confirmed billing', 'Unconfirmed'],
    ['Remaining authorization', '$0.000000'],
    ['Recognized usage', '$0.000070'],
    ['Available budget', '$0.000630'],
  ]) {
    expect(screen.getByText(label!).parentElement).toHaveTextContent(value!);
  }
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh ledger' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Ledger unavailable');
  expect(screen.queryByText('$0.000630')).toBeNull();
  expect(screen.queryByText('private diagnostic')).toBeNull();
});
it('blocks the historical format without assuming a releasable balance', async () => {
  render(
    <PilotAccounting
      read={async () => ({
        status: 'legacy',
        reserved_micro_usd: 150,
        held_micro_usd: 150,
        available_micro_usd: 999850,
        reservations: 1,
        authorized_micro_usd: 0,
      })}
    />,
  );
  expect(await screen.findByText(/New purchases are disabled/)).toBeVisible();
});
