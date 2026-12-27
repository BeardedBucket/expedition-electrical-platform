import { useEffect, useState } from 'react';
import type { AccountingReport } from '@expedition/ingestion-runtime';
import type { OperatorApi } from './api.js';
const usd = (n: number | null) => (n === null ? 'Unconfirmed' : '$' + (n / 1_000_000).toFixed(6));
const phase: Record<string, string> = {
  cancelled: 'Cancelled before dispatch',
  reserved: 'Awaiting dispatch',
  in_flight: 'Awaiting usage',
  uncertain: 'Outcome unknown',
  disputed: 'Reconciliation required',
  usage: 'Usage recognized',
  billed: 'Billing confirmed',
};
export function PilotAccounting({ read }: { read: OperatorApi['accounting'] }) {
  const [data, setData] = useState<AccountingReport>();
  const [refresh, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setData(undefined);
    const unavailable = () => {
      if (active) setData({ status: 'ledger_unavailable' });
    };
    if (!read) unavailable();
    else
      void read().then((x) => {
        if (active) setData(x);
      }, unavailable);
    return () => {
      active = false;
    };
  }, [read, refresh]);
  const report = data && 'transactions' in data ? data : undefined;
  return (
    <section aria-label="API accounting">
      <div className="eyebrow">Local ledger · Read only</div>
      <h1>API accounting</h1>
      <p>
        Amounts are in USD. Available budget is local lifetime headroom. Each purchase still needs
        its own permission and must fit the other limits.
      </p>
      <button disabled={!data} onClick={() => reload((n) => n + 1)}>
        Refresh ledger
      </button>
      {!data ? (
        <p role="status">Reading local records…</p>
      ) : data.status === 'ledger_unavailable' ? (
        <p role="alert">Ledger unavailable. Spending stays disabled.</p>
      ) : (
        <>
          <h2>Lifetime budget</h2>
          <dl className="accounting-grid">
            {[
              ['Available budget', usd(data.available_micro_usd)],
              ['Outstanding holds', usd(data.held_micro_usd)],
              ['Remaining authorization', usd(data.authorized_micro_usd)],
              ['Original reservations', usd(data.reserved_micro_usd)],
              ['Released capacity', report ? usd(report.released_micro_usd) : 'Unreconciled'],
              ['Planning estimate', report ? usd(report.estimate_micro_usd) : 'Unknown'],
              ['Recognized usage', report ? usd(report.recognized_micro_usd) : 'Unreconciled'],
              ['Confirmed billing', report ? usd(report.billed_micro_usd) : 'Unconfirmed'],
            ].map(([label, v]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {report ? (
            <>
              <p>
                The planning estimate uses the input allowance and maximum output. Usage is priced
                per receipt. A confirmed bill replaces that estimate for its transaction.{' '}
                {report.billed_transactions} of {report.reservations} transactions have a confirmed
                bill.
              </p>
              <h2>Transactions</h2>
              <p>
                {report.unresolved} unresolved · {usd(report.committed_micro_usd)} charged or held
                against {usd(report.lifetime_micro_usd)}
              </p>
              {report.unresolved > 0 && (
                <p role="status">
                  Check the original receipt before resolving outstanding holds. Do not resend a
                  request to recover a missing receipt.
                </p>
              )}
              <div className="accounting-rows">
                <table>
                  <thead>
                    <tr>
                      {[
                        'Request',
                        'UTC month',
                        'State',
                        'Reserved',
                        'Held',
                        'Usage',
                        'Billed',
                        'Released',
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {report.transactions.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <details>
                            <summary>{t.id.slice(0, 12)}</summary>
                            {t.id}
                          </details>
                        </td>
                        <td>{t.period}</td>
                        <td>{phase[t.state]}</td>
                        <td>{usd(t.reservation)}</td>
                        <td>{usd(t.hold)}</td>
                        <td>{usd(t.recognized)}</td>
                        <td>{usd(t.billed)}</td>
                        <td>{usd(t.released)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p role="status">
              Historical ledger · {data.reservations} reservations retained in full. Separate
              reconciliation is required. New purchases are disabled.
            </p>
          )}
        </>
      )}
    </section>
  );
}
