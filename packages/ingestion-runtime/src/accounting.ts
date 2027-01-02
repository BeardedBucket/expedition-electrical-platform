import {
  assessBudget,
  financialPosition,
  type Eligibility,
  type BudgetPosition,
} from './incremental-budget.js';
import {
  referencePolicy,
  countedPolicy,
  paddedExposure,
  longThreshold,
  researchMaximum,
  capability,
  capabilities,
  windowMaximum,
  fitsWindow,
  meteredCost,
  type CacheCounts,
} from './reference-policy.js';
import {
  benchmarkCapability,
  benchmarkPolicy,
  benchmarkMaximum,
  localCountMaximum,
} from './benchmark-policy.js';
import { createHash } from 'node:crypto';
import type { PilotGrant, ProviderPlan } from './interpretation-provider.js';

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const hash = (value: unknown) => sha(JSON.stringify(value));
const digest = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;
// One USD across the installation, not per credential, month or batch.
// Reconciliation of unused money never replenishes a one-shot permission.
export const pilotMaximum = 1_000_000;
export type Meter = {
  // A trusted transport can enforce a smaller ALL-IN input ceiling only
  // if its meter covers every billed unit including hidden framing.
  wire_sha256: string;
  input_tokens: number;
  overhead_tokens: number;
  enforcement: 'provider_hard_limit';
  contract: string;
};
type Rates = { input_rate: number; output_rate: number };
export function charge(r: Rates, input: number, output: number) {
  if (![input, output].every(valid) || ![r.input_rate, r.output_rate].every(positive))
    throw Error('Invalid meter');
  // Round once per receipt, upwards from integer nano-USD to micro-USD.
  const amount = Number(
    (BigInt(input) * BigInt(r.input_rate) + BigInt(output) * BigInt(r.output_rate) + 999n) / 1000n,
  );
  if (!valid(amount)) throw Error('Unrepresentable exposure');
  return amount;
}
export function exposure(plan: ProviderPlan) {
  return quote(plan, false);
}
function quote(plan: ProviderPlan, simulation: boolean) {
  const { context, input_bound, output_limit, input_rate, output_rate, meter } = plan;
  const payload_sha256 = sha(plan.payload);
  if (
    !plan.provider ||
    !plan.model ||
    !plan.payload ||
    ![input_bound, context, output_limit, input_rate, output_rate].every(positive) ||
    input_bound > context - output_limit
  )
    throw Error('Unsupported provider limits');
  if (
    meter &&
    (!positive(meter.input_tokens) ||
      !valid(meter.overhead_tokens) ||
      meter.wire_sha256 !== payload_sha256 ||
      !meter.contract?.trim() ||
      meter.enforcement !== 'provider_hard_limit' ||
      meter.input_tokens + meter.overhead_tokens !== input_bound)
  )
    throw Error('Unbound input meter');
  const research = simulation
    ? benchmarkCapability(plan.model)
    : Object.hasOwn(capabilities, plan.model)
      ? capability(plan.model)
      : undefined;
  if (
    research &&
    (meter ||
      context !== research.context ||
      !fitsWindow(research, input_bound, output_limit) ||
      input_rate !== research.long[2] ||
      output_rate !== research.long[4])
  )
    throw Error('Invalid research exposure');
  const input_limit = research
    ? windowMaximum(research, output_limit)
    : meter
      ? input_bound
      : context;
  const pricing = hash([
    plan.provider,
    plan.model,
    plan.destination ?? null,
    input_rate,
    output_rate,
  ]);
  return {
    payload_sha256,
    pricing,
    input_rate,
    output_rate,
    input_limit,
    output_limit,
    basis: research
      ? ('model_input_maximum' as const)
      : meter
        ? ('enforced_request' as const)
        : ('context_fallback' as const),
    // An advisory wire allowance plus the complete output limit is a
    // planning scenario. It cannot substitute for the enforced exposure.
    estimate_micro_usd: charge(plan, input_bound, output_limit),
    amount: charge(plan, input_limit, output_limit),
  };
}
type Quote = ReturnType<typeof exposure>;
type Receipt = import('./reference-count.js').CountReceipt;
type Profile = typeof referencePolicy | typeof benchmarkPolicy;
const rates = (version: Profile, model: string) =>
  version === benchmarkPolicy ? benchmarkCapability(model) : capability(model);
// A permission covers the exact margin and tariff. A count by itself is
// neither consent nor a provider-enforced generation ceiling.
export function priceCount(receipt: Receipt, percent: number) {
  const { model, output, policy } = receipt.binding;
  const caps = rates(policy, model);
  return {
    policy: countedPolicy,
    percent,
    receipt,
    tariff: hash([policy, caps, longThreshold, 'implicit 30m']),
    ...paddedExposure(caps, receipt.input, output, percent),
  };
}
function validCountedEntry(r: Reservation, time: number) {
  const risk = r.research?.risk;
  if (!risk) return r.basis !== 'provider_counted_risk';
  const { receipt, percent } = risk;
  const { digest: id, ...unsigned } = receipt;
  const { scope, binding: b } = receipt;
  const raw = JSON.parse(receipt.raw);
  return (
    r.basis === 'provider_counted_risk' &&
    receipt.channel === r.research?.channel &&
    receipt.simulation === (r.research?.channel !== 'included') &&
    r.research?.count?.digest === id &&
    r.research.count.input === receipt.input &&
    digest(scope.grant) &&
    scope.task === r.plan &&
    scope.expires === r.expires &&
    [scope.start, scope.expires, receipt.at].every(Number.isSafeInteger) &&
    scope.start <= receipt.at &&
    receipt.at <= time &&
    time < scope.expires &&
    raw.object === 'response.input_tokens' &&
    raw.input_tokens === receipt.input &&
    b.model === r.research.model &&
    b.policy === r.research.version &&
    b.output === r.output_limit &&
    b.generation_sha256 === r.payload_sha256 &&
    digest(b.count_sha256) &&
    hash(unsigned) === id &&
    hash(priceCount(receipt, percent)) === hash(risk) &&
    r.permission === hash([scope.grant, r.plan, id, countedPolicy, percent, risk.tariff]) &&
    r.amount === risk.selected &&
    risk.fallback === charge(r, r.input_limit, r.output_limit)
  );
}
type Limits = {
  request: number;
  product: number;
  batch: number;
  period: number;
  lifetime: number;
  credits: number;
};
export type Reservation = Omit<Quote, 'basis'> & {
  basis: Quote['basis'] | 'provider_counted_risk';
  incremental?: true;
  research?: {
    version: Profile;
    model: string;
    count?: { digest: string; input: number };
    risk?: ReturnType<typeof priceCount>;
    channel?: 'included' | 'intercepted';
  };
  key: string;
  plan: string;
  permission: string;
  run: string;
  product: string;
  expires: number;
  period: string;
  limits: Limits;
  input_budget: number;
  policy: string;
  attempt: 0;
};
export const month = (time: number) => new Date(time).toISOString().slice(0, 7);
type Allowance = Pick<
  PilotGrant,
  | 'request_micro_usd'
  | 'product_micro_usd'
  | 'run_micro_usd'
  | 'period_micro_usd'
  | 'lifetime_micro_usd'
  | 'credits_micro_usd'
  | 'plan_sha256'
  | 'run'
  | 'permission_receipt_sha256'
  | 'input_token_budget'
  | 'expires_utc'
  | 'project'
>;
export function makeReservation(
  plan: ProviderPlan,
  key: string,
  product: string,
  g: Allowance,
  now: number,
): Reservation {
  return reservation(exposure(plan), key, product, g, now);
}
// No persistence or channel. The ordinary and reference journals cannot
// accept these entries, even when a model belongs to both populations.
export function simulatedBenchmarkReservation(
  plan: ProviderPlan,
  key: string,
  product: string,
  g: Allowance,
  now: number,
  risk?: ReturnType<typeof priceCount>,
): Reservation {
  const base = reservation(quote(plan, true), key, product, g, now);
  return {
    ...base,
    incremental: true,
    ...(risk ? { basis: 'provider_counted_risk' as const, amount: risk.selected } : {}),
    research: {
      version: benchmarkPolicy,
      model: plan.model,
      ...(risk ? { risk, count: { digest: risk.receipt.digest, input: risk.receipt.input } } : {}),
    },
  };
}
function reservation(
  q: Quote,
  key: string,
  product: string,
  g: Allowance,
  now: number,
): Reservation {
  const period = month(now);
  const limits = {
    request: g.request_micro_usd ?? q.amount,
    product: g.product_micro_usd,
    batch: g.run_micro_usd,
    period: g.period_micro_usd ?? pilotMaximum,
    lifetime: g.lifetime_micro_usd ?? pilotMaximum,
    credits: g.credits_micro_usd,
  };
  const time = new Date(now);
  // Do not send under one period's reservation in a later UTC month.
  // A late receipt always settles against the original admission period.
  const expires = Math.min(
    Date.parse(g.expires_utc),
    Date.UTC(time.getUTCFullYear(), time.getUTCMonth() + 1, 1),
  );
  return {
    ...q,
    key,
    product,
    plan: g.plan_sha256,
    run: sha(g.run.trim()),
    attempt: 0,
    permission: g.permission_receipt_sha256,
    policy: hash([g.project, limits.batch, limits.product, limits.credits, g.expires_utc]),
    expires,
    period,
    limits,
    input_budget: g.input_token_budget,
  };
}
export const binding = (r: Reservation) => ({
  transaction: hash(r),
  key: r.key,
  plan: r.plan,
  payload_sha256: r.payload_sha256,
  attempt: r.attempt,
  pricing: r.pricing,
});
type Match = ReturnType<typeof binding>;
export type UsageProof = { response_sha256: string; provider_id_sha256: string };
export type Settlement = Match &
  UsageProof & { kind: 'usage'; cache?: CacheCounts; input_tokens: number; output_tokens: number };
export type Billing = Match & {
  kind: 'bill';
  invoice_sha256: string;
  previous: string | null;
  amount: number;
};
export type Event =
  | { kind: 'reserve'; entry: Reservation; time: number; funding?: Eligibility }
  | (Match & { kind: 'dispatch'; time: number; nonce_sha256: string; funding?: Eligibility })
  | (Match & { kind: 'cancel' | 'uncertain' })
  | Settlement
  | Billing;
export type Decision =
  | 'ok'
  | 'duplicate'
  | 'budget'
  | 'ledger_unavailable'
  | 'expired'
  | 'invalid_receipt'
  | 'conflict'
  | 'overrun';
type Account = {
  entry: Reservation;
  budget?: BudgetPosition;
  dispatch?: string;
  uncertain?: boolean;
  cancelled?: boolean;
  usage?: Settlement;
  bill?: Billing;
  dispute?: boolean;
  overrun?: number;
  conflict?: boolean;
  countDispute?: boolean;
};
const same = (a: Settlement, b: Settlement) =>
  JSON.stringify(a.cache) === JSON.stringify(b.cache) &&
  a.input_tokens === b.input_tokens &&
  a.output_tokens === b.output_tokens &&
  a.provider_id_sha256 === b.provider_id_sha256 &&
  a.response_sha256 === b.response_sha256;
const check = (r: Reservation) => {
  if (
    ![r.key, r.product, r.plan, r.run, r.permission, r.policy, r.payload_sha256, r.pricing].every(
      digest,
    ) ||
    r.attempt !== 0 ||
    !positive(r.expires) ||
    !positive(r.input_budget) ||
    !positive(r.input_limit) ||
    !positive(r.output_limit) ||
    ![
      r.limits.request,
      r.limits.product,
      r.limits.batch,
      r.limits.period,
      r.limits.lifetime,
      r.limits.credits,
    ].every(positive) ||
    !(r.research
      ? r.basis === (r.research.risk ? 'provider_counted_risk' : 'model_input_maximum')
      : ['context_fallback', 'enforced_request'].includes(r.basis)) ||
    r.amount !== (r.research?.risk?.selected ?? charge(r, r.input_limit, r.output_limit)) ||
    !positive(r.estimate_micro_usd) ||
    r.estimate_micro_usd > (r.research?.risk?.fallback ?? r.amount) ||
    !/^\d{4}-\d{2}$/.test(r.period)
  )
    throw Error('Invalid reservation');
};
export function settledCharge(r: Reservation, u: Settlement) {
  if (r.research) {
    if (!u.cache || u.cache.extendedWrites !== 0)
      throw Error('Missing or unauthorized cache classes');
    return meteredCost(
      rates(r.research.version, r.research.model),
      u.input_tokens,
      u.output_tokens,
      u.cache,
    );
  }
  if (u.cache) throw Error('Unexpected pilot usage classes');
  return charge(r, u.input_tokens, u.output_tokens);
}
function measure(a: Account) {
  const r = a.entry;
  const recognized = a.usage ? settledCharge(r, a.usage) : null;
  const billed = a.bill?.amount ?? null;
  const paid = billed ?? recognized;
  const hold = a.cancelled
    ? 0
    : a.dispute || paid === null
      ? Math.max(r.amount, a.overrun ?? 0, paid ?? 0)
      : 0;
  const net = a.cancelled ? 0 : hold || paid || 0;
  const state = a.cancelled
    ? 'cancelled'
    : a.dispute
      ? 'disputed'
      : billed !== null
        ? 'billed'
        : recognized !== null
          ? 'usage'
          : a.uncertain
            ? 'uncertain'
            : a.dispatch
              ? 'in_flight'
              : 'reserved';
  return { state, net, hold, recognized, billed, released: Math.max(0, r.amount - net) };
}
export function totals(accounts: Account[], lifetime: number) {
  let original = 0,
    estimate = 0,
    held = 0,
    recognized = 0,
    confirmed = 0,
    released = 0,
    net = 0,
    bills = 0;
  const transactions = accounts.map((a) => {
    const f = measure(a);
    original += a.entry.amount;
    estimate += a.entry.estimate_micro_usd;
    held += f.hold;
    recognized += f.recognized ?? 0;
    confirmed += f.billed ?? 0;
    released += f.released;
    net += f.net;
    if (f.billed !== null) bills++;
    return { id: a.entry.key, period: a.entry.period, reservation: a.entry.amount, ...f };
  });
  if (![original, estimate, held, recognized, confirmed, released, net].every(valid))
    throw Error('Invalid totals');
  const pending = transactions.filter((t) => t.hold > 0).length;
  return {
    status: pending || net > lifetime ? ('reconcile' as const) : ('available' as const),
    reservations: transactions.length,
    reserved_micro_usd: original,
    estimate_micro_usd: estimate,
    held_micro_usd: held,
    recognized_micro_usd: recognized,
    billed_micro_usd: bills ? confirmed : null,
    billed_transactions: bills,
    released_micro_usd: released,
    committed_micro_usd: net,
    available_micro_usd: Math.max(0, lifetime - net),
    lifetime_micro_usd: lifetime,
    authorized_micro_usd: 0,
    unresolved: pending,
    transactions,
  };
}
export type Statement = ReturnType<typeof totals>;
// Pure replay reducer. Only the backend transport or an authenticated
// reconciliation adapter owns receipt creation. Never expose these mutation
// methods on an operator endpoint. The unique payment ID is installation-wide.
export class AccountingBook {
  private readonly accounts = new Map<string, Account>();
  private readonly receipts = new Map<string, string>();
  private lifetime: number;
  constructor(private readonly study?: Profile) {
    this.lifetime =
      study === benchmarkPolicy
        ? benchmarkMaximum
        : study === referencePolicy
          ? researchMaximum
          : pilotMaximum;
  }
  private lastTime = 0;
  record(key: string) {
    const a = this.accounts.get(key);
    return a
      ? structuredClone({
          entry: a.entry,
          usage: a.usage,
          budget: a.budget,
          state: measure(a).state,
        })
      : undefined;
  }
  report() {
    return totals([...this.accounts.values()], this.lifetime);
  }
  // The same reducer evaluates the pre-disclosure view and both serialized
  // journal gates. Exclude only this exact still-unsent hold from the next
  // request comparison. It remains visible in the totals.
  position(r: Reservation, e: Eligibility, time: number) {
    const rows = [...this.accounts.values()];
    const own = this.accounts.get(r.key);
    if (own && (hash(own.entry) !== hash(r) || measure(own).state !== 'reserved'))
      throw Error('Not a pending reservation');
    const ownHold = own ? r.amount : 0;
    const sum = (match: (x: Reservation) => boolean) =>
      rows.reduce((n, a) => n + (match(a.entry) ? measure(a).net : 0), 0);
    const run = rows.filter((a) => a.entry.run === r.run);
    const s = this.report();
    const charged = sum((x) => x.run === r.run);
    return financialPosition(
      e,
      hash(s),
      time,
      r.amount,
      {
        charged,
        held: s.held_micro_usd,
        ownHold,
        committed: s.committed_micro_usd,
        runHeld: run.reduce((n, a) => n + measure(a).hold, 0),
        recognized: run.reduce((n, a) => n + (measure(a).recognized ?? 0), 0),
      },
      {
        request: r.limits.request,
        run: r.limits.batch - (charged - ownHold),
        lifetime: Math.min(this.lifetime, r.limits.lifetime) - (s.committed_micro_usd - ownHold),
        product: r.limits.product - (sum((x) => x.product === r.product) - ownHold),
        period: r.limits.period - (sum((x) => x.period === r.period) - ownHold),
      },
    );
  }
  private permits(r: Reservation, event: { funding?: Eligibility; time: number }) {
    if (!r.incremental) return !event.funding;
    const e = event.funding;
    if (
      !e ||
      e.authorization > r.limits.batch ||
      e.until > r.expires ||
      !validCountedEntry(r, event.time)
    )
      return false;
    return !this.position(r, e, event.time).reason;
  }
  apply(event: Event): Decision {
    if (event.kind === 'reserve') {
      const r = event.entry;
      check(r);
      if (this.study) {
        if (
          !r.incremental ||
          !r.research ||
          r.research.version !== this.study ||
          (this.study === benchmarkPolicy &&
            (r.research.channel !== undefined ||
              (r.research.count?.input ?? 0) > localCountMaximum))
        )
          return 'budget';
        const c = rates(this.study, r.research.model);
        if (
          !fitsWindow(c, r.input_limit, r.output_limit) ||
          (r.research.count !== undefined &&
            (!digest(r.research.count.digest) ||
              !fitsWindow(c, r.research.count.input, r.output_limit))) ||
          r.input_limit !== windowMaximum(c, r.output_limit) ||
          r.input_budget !== r.input_limit ||
          r.input_rate !== c.long[2] ||
          r.output_rate !== c.long[4] ||
          r.output_limit > c.maxOutput ||
          r.limits.lifetime !== this.lifetime ||
          r.limits.batch > this.lifetime ||
          r.limits.product > this.lifetime
        )
          return 'budget';
      } else if (r.research) return 'budget';
      if (this.accounts.has(r.key)) return 'duplicate';
      if (
        !positive(event.time) ||
        event.time < this.lastTime ||
        event.time >= r.expires ||
        (!r.incremental && month(event.time) !== r.period)
      )
        return 'expired';
      const limits = r.limits;
      let product = 0,
        batch = 0,
        total = 0,
        period = 0,
        pending = false;
      for (const a of this.accounts.values()) {
        const prev = a.entry;
        if (prev.plan === r.plan || prev.permission === r.permission) return 'duplicate';
        if (
          (prev.product === r.product && prev.limits.product !== limits.product) ||
          (prev.run === r.run && prev.policy !== r.policy) ||
          prev.limits.lifetime !== limits.lifetime ||
          (prev.period === r.period && prev.limits.period !== limits.period)
        )
          return 'budget';
        const { net } = measure(a);
        total += net;
        if (prev.product === r.product) product += net;
        if (prev.run === r.run) batch += net;
        if (prev.period === r.period) period += net;
        if (a.dispute || a.uncertain || (this.study && measure(a).hold > 0)) pending = true;
      }
      const ceiling = Math.min(this.lifetime, limits.lifetime);
      // Older entries have a cumulative credit allotment baked into the
      // signed policy. Never reinterpret that number as a fresh balance.
      if (
        !this.permits(r, event) ||
        assessBudget(r.amount, {
          request: limits.request,
          authorization: limits.batch - batch,
          run: limits.batch - batch,
          product: limits.product - product,
          period: limits.period - period,
          lifetime: ceiling - total,
          funding: (r.incremental ? ceiling : limits.credits) - total,
        }).reason
      )
        return 'budget';
      if (pending) return 'ledger_unavailable';
      this.accounts.set(r.key, { entry: structuredClone(r) });
      this.lifetime = ceiling;
      this.lastTime = event.time;
      return 'ok';
    }
    const a = this.accounts.get(event.key);
    if (!a) return 'invalid_receipt';
    const r = a.entry;
    const expected = binding(r);
    if (!Object.entries(expected).every(([k, v]) => event[k as keyof Match] === v))
      return 'invalid_receipt';
    if (event.kind === 'cancel') {
      if (a.dispatch || a.cancelled) return 'duplicate';
      a.cancelled = true;
      return 'ok';
    }
    if (a.cancelled) return 'duplicate';
    if (event.kind === 'dispatch') {
      if (a.dispatch) return 'duplicate';
      if (
        !positive(event.time) ||
        event.time < this.lastTime ||
        event.time >= r.expires ||
        (!r.incremental && month(event.time) !== r.period)
      )
        return 'expired';
      if (!digest(event.nonce_sha256)) throw Error('Missing worker claim');
      // An invoice correction can land between reservation and claim.
      let total = 0,
        product = 0,
        batch = 0,
        period = 0;
      for (const t of this.accounts.values()) {
        if (t.dispute || t.uncertain) return 'ledger_unavailable';
        const { net } = measure(t);
        total += net;
        if (t.entry.period === r.period) period += net;
        if (t.entry.run === r.run) batch += net;
        if (t.entry.product === r.product) product += net;
      }
      if (
        !this.permits(r, event) ||
        total > Math.min(this.lifetime, r.incremental ? this.lifetime : r.limits.credits) ||
        product > r.limits.product ||
        batch > r.limits.batch ||
        period > r.limits.period
      )
        return 'budget';
      if (event.funding) a.budget = this.position(r, event.funding, event.time);
      a.dispatch = event.nonce_sha256;
      this.lastTime = event.time;
      return 'ok';
    }
    if (!a.dispatch) return 'invalid_receipt';
    if (event.kind === 'uncertain') {
      if (a.uncertain || a.usage || a.bill) return 'duplicate';
      a.uncertain = true;
      return 'ok';
    }
    if (event.kind === 'usage') {
      if (
        !digest(event.provider_id_sha256) ||
        !digest(event.response_sha256) ||
        !positive(event.input_tokens) ||
        !valid(event.output_tokens)
      )
        return 'invalid_receipt';
      const ids = [event.provider_id_sha256, event.response_sha256];
      if (ids.some((id) => this.receipts.has(id) && this.receipts.get(id) !== event.transaction))
        return 'invalid_receipt';
      if (a.usage) {
        if (same(a.usage, event) || a.bill) return 'duplicate';
        const adverse = settledCharge(r, event);
        // The first contradiction quarantines settlement. Subsequent
        // evidence can increase exposure, never silently reduce it.
        if (a.conflict && adverse <= (a.overrun ?? 0)) return 'duplicate';
        for (const id of ids) this.receipts.set(id, event.transaction);
        a.conflict = true;
        a.dispute = true;
        a.overrun = Math.max(a.overrun ?? 0, adverse);
        return 'conflict';
      }
      const cost = settledCharge(r, event);
      if (
        r.research?.risk &&
        (event.input_tokens !== r.research.count?.input ||
          event.output_tokens > r.output_limit ||
          cost > r.amount)
      ) {
        // A real charge is evidence even above the selected exposure. Retain
        // the complete meter and freeze this pool, also inside the margin.
        a.usage = structuredClone(event);
        a.dispute = true;
        a.countDispute = true;
        a.overrun = cost;
        for (const id of ids) this.receipts.set(id, event.transaction);
        return cost > r.amount ? 'overrun' : 'conflict';
      }
      if (
        (r.research &&
          !fitsWindow(
            rates(r.research.version, r.research.model),
            event.input_tokens,
            r.output_limit,
          )) ||
        event.input_tokens > Math.min(r.input_budget, r.input_limit) ||
        event.output_tokens > r.output_limit ||
        cost > r.amount
      ) {
        if (a.bill || (a.dispute && cost <= (a.overrun ?? 0))) return 'duplicate';
        for (const id of ids) this.receipts.set(id, event.transaction);
        a.overrun = cost;
        a.dispute = true;
        return 'overrun';
      }
      a.usage = structuredClone(event);
      a.uncertain = false;
      for (const id of ids) this.receipts.set(id, event.transaction);
      return 'ok';
    }
    if (event.kind !== 'bill' || !digest(event.invoice_sha256) || !valid(event.amount))
      return 'invalid_receipt';
    // Corrections replace one cumulative bill, never add the same invoice
    // twice. The prior digest prevents out-of-order or forked adjustments.
    if (this.receipts.has(event.invoice_sha256)) return 'duplicate';
    if (event.previous !== (a.bill?.invoice_sha256 ?? null)) return 'conflict';
    a.bill = structuredClone(event);
    a.dispute = !!a.countDispute || event.amount > r.amount;
    a.uncertain = false;
    this.receipts.set(event.invoice_sha256, event.transaction);
    return 'ok';
  }
}
