// Micro-USD only. Forecasts and raw input counts deliberately have no place
// in admission. A renewed provider balance already reflects the settled prefix.
// Only unretired holds compete for those funds. Owner and application limits
// must still include the complete net history.
export type Funds = {
  period: string;
  starts: number;
  ends: number;
  asOf: number;
  expires: number;
  available: number;
  reflected: string;
};
export type Mandate = {
  authorization: number;
  receipt: string;
  until: number;
  advisoryPercent: number;
};
export type Eligibility = Mandate & { funds: Funds };
export type FundingCheck = (checkpoint: string) => Promise<Eligibility>;
export const defaultAdvisory = 80; // Owner's advance warning, never a stop.
export function threshold(value: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 100)
    throw Error('Invalid advisory percentage');
  return value;
}
export type Constraints = {
  request: number;
  authorization: number;
  product: number;
  run: number;
  period: number;
  lifetime: number;
  funding: number;
};
export function assessBudget(maximum: number, remaining: Constraints) {
  if (!Number.isSafeInteger(maximum) || maximum < 0) throw Error('Invalid maximum');
  const limits = Object.entries(remaining).map(([name, value]) => {
    if (!Number.isSafeInteger(value)) throw Error('Invalid budget');
    const available = Math.max(0, value);
    return { name, available, shortfall: Math.max(0, maximum - available) };
  });
  const shortfall = Math.max(...limits.map((x) => x.shortfall));
  const failures = limits.filter((x) => x.shortfall > 0);
  // An independent hard stop remains visible even when more than one
  // constraint binds. Raising authority can never clear a product limit.
  const reason = failures.some((x) => x.name !== 'authorization' && x.name !== 'funding')
    ? 'hard_limit'
    : failures.some((x) => x.name === 'authorization')
      ? 'authorization_exhausted'
      : shortfall
        ? 'insufficient_funding'
        : null;
  return { maximum, limits, shortfall, reason } as const;
}
export function financialPosition(
  e: Eligibility,
  checkpoint: string,
  time: number,
  maximum: number,
  history: {
    charged: number;
    held: number;
    runHeld: number;
    recognized: number;
    committed: number;
    ownHold: number;
  },
  hard: Omit<Constraints, 'authorization' | 'funding'>,
) {
  const f = e.funds;
  if (
    ![
      time,
      e.until,
      e.authorization,
      f.starts,
      f.ends,
      f.asOf,
      f.expires,
      f.available,
      ...Object.values(history),
    ].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    e.authorization === 0 ||
    !/^[a-f0-9]{64}$/.test(e.receipt) ||
    !f.period.trim() ||
    f.reflected !== checkpoint ||
    f.starts > f.asOf ||
    f.asOf > time ||
    f.expires > f.ends ||
    time >= f.expires ||
    time >= e.until
  )
    throw Error('Expired, unbound or stale funding');
  const { charged, held, runHeld, recognized, committed, ownHold } = history;
  const thresholdPercent = threshold(e.advisoryPercent);
  const remainingAuthorization = Math.max(0, e.authorization - charged);
  const funding = Math.max(0, f.available - (held - ownHold));
  return {
    ...assessBudget(maximum, {
      ...hard,
      authorization: e.authorization - (charged - ownHold),
      funding,
    }),
    authorization: e.authorization,
    remainingAuthorization,
    recognized,
    charged,
    held,
    runHeld,
    ownHold,
    committed,
    credits: f.available,
    period: f.period,
    starts: f.starts,
    ends: f.ends,
    asOf: f.asOf,
    expires: f.expires,
    until: e.until,
    thresholdPercent,
    // charged already includes this run's unsettled liabilities once. Quotes
    // are outside the book, including during the pre-count affordability check.
    advisory: BigInt(charged) * 100n >= BigInt(e.authorization) * BigInt(thresholdPercent),
  };
}
export type BudgetPosition = ReturnType<typeof financialPosition>;
