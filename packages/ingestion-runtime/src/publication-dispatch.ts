import {
  documentReplay,
  expectedPublications,
  type DiscoveryMaterial,
  type DiscoveryPacket,
  type ProductionIngestWorkflowResult,
} from '@expedition/ingestion';
import {
  sha,
  binding,
  exposure,
  makeReservation,
  pilotMaximum,
  type Settlement,
  type Statement,
} from './accounting.js';
import type { Ledger, Ticket, AccountingReport } from './accounting-journal.js';
import { pricedResponse } from './openai-interpretation.js';
import { uniqueResponse } from './interpretation-provider.js';
import {
  withinDeclaredCoverage,
  planPublication,
  readerModel,
  readPublicationResponse,
  type PublicationPlan,
} from './publication-provider.js';

// These are upper ceilings from the prior pilot. They confer no permission.
// Every new batch needs an independent project, credit and transfer decision.
export const discoveryLimits = {
  batch: 613824,
  product: 306912,
  request: 306912,
  lifetime: pilotMaximum,
} as const;
export type ReaderSource = { material: DiscoveryMaterial; output: number };
type Terms = {
  project: string;
  expires: string;
  historical: string;
  comparison: string;
  batch: number;
};
export function discoverySchedule(inputs: ReaderSource[], terms: Terms) {
  const plans = inputs.map((x) => planPublication(structuredClone(x.material), x.output));
  if (
    !plans.length ||
    new Set(plans.map((p) => p.manifest.key)).size !== plans.length ||
    !terms.project.trim() ||
    ![terms.historical, terms.comparison].every((v) => /^[a-f0-9]{64}$/.test(v)) ||
    !Number.isSafeInteger(terms.batch) ||
    terms.batch <= 0 ||
    terms.batch > discoveryLimits.batch ||
    !Number.isFinite(Date.parse(terms.expires)) ||
    new Date(terms.expires).toISOString() !== terms.expires ||
    plans.some((x) => x.manifest.quote.amount > Math.min(terms.batch, discoveryLimits.request))
  )
    throw Error('Invalid discovery envelope');
  const scope = {
    version: 'complete-publication.v1',
    terms,
    limits: discoveryLimits,
    model: readerModel,
    processing: 'Standard global, store false, abuse monitoring and file safety processing apply',
    retries: 0,
    included_only: true,
    plans: plans.map(({ hash, manifest }) => ({ hash, manifest })),
  };
  return { scope, digest: sha(JSON.stringify(scope)), plans };
}
export type DiscoveryGrant = {
  enabled: true;
  authorization: string;
  receipt: string;
  included_only: true;
  available_micro_usd: number;
  historical_transition: true;
  project_confirmed: true;
  transfer_and_retention: true;
  standard_prices: true;
  retries: 0;
};
type Transport = (payload: string, ticket: Ticket, expires: number) => Promise<string>;
type Seal = (record: {
  plan: string;
  wire: string;
  transaction: string;
  raw: string;
  digest: string;
}) => Promise<string>;
export type ReadLedger = Ledger & { accounting(): Promise<AccountingReport> };
export type PublicationAttempt = {
  plan: string;
  reserved: number;
  transaction: string;
  failure?: 'dispatch_unknown' | 'seal_failed' | 'usage_unconfirmed' | 'interpretation_failed';
  raw_sha256?: string;
  usage?: Settlement;
  packet?: DiscoveryPacket;
  state?: Statement;
};
const digest = (s: Statement) => sha(JSON.stringify(s));
export const historicalBinding = digest;
const counter = (x: unknown): x is number => Number.isSafeInteger(x) && Number(x) >= 0;

// This internal entry point has no browser route or ambient provider. The
// caller authenticates the owner receipt, pinned historical prefix and
// private append-only sink. The ledger remains the only spending authority.
export async function runPublicationDiscovery(
  input: ReaderSource[],
  terms: Terms,
  authorization: DiscoveryGrant | undefined,
  ledger: ReadLedger,
  send: Transport,
  seal: Seal,
) {
  const steps: PublicationAttempt[] = [];
  const stop = (status: string) => ({ status, steps });
  const g = structuredClone(authorization);
  if (
    !g ||
    g.enabled !== true ||
    g.included_only !== true ||
    g.transfer_and_retention !== true ||
    g.historical_transition !== true ||
    g.project_confirmed !== true ||
    g.standard_prices !== true ||
    g.retries !== 0 ||
    !/^[a-f0-9]{64}$/.test(g.receipt) ||
    !counter(g.available_micro_usd)
  )
    return stop('disabled');
  const t = structuredClone(terms);
  const { digest: scope, plans } = discoverySchedule(input, t);
  if (scope !== g.authorization) return stop('scope_changed');
  let statement = await ledger.accounting();
  if (
    statement.status !== 'available' ||
    !('transactions' in statement) ||
    digest(statement) !== t.historical
  )
    return stop('reconcile');
  if (t.batch > Math.min(statement.available_micro_usd, g.available_micro_usd))
    return stop('insufficient_capacity');
  const credits = Math.min(pilotMaximum, statement.committed_micro_usd + t.batch);
  for (const { manifest, plan, hash } of plans) {
    if (Date.now() >= Date.parse(t.expires)) return stop('expired');
    const latest = await ledger.accounting();
    if (!('transactions' in latest) || digest(latest) !== digest(statement))
      return stop('reconcile');
    const entry = makeReservation(
      plan,
      manifest.key,
      manifest.product,
      {
        project: t.project,
        run: scope,
        plan_sha256: hash,
        permission_receipt_sha256: sha(JSON.stringify([g.receipt, scope, hash])),
        expires_utc: t.expires,
        product_micro_usd: discoveryLimits.product,
        credits_micro_usd: credits,
        run_micro_usd: t.batch,
        request_micro_usd: manifest.quote.amount,
        input_token_budget: plan.context - plan.output_limit,
      },
      Date.now(),
    );
    const reserved = await ledger.reserve(entry);
    if (reserved !== 'ok') return stop(reserved);
    const match = binding(entry);
    const step: PublicationAttempt = {
      plan: hash,
      reserved: entry.amount,
      transaction: match.transaction,
    };
    steps.push(step);
    const ticket = await ledger.begin(entry);
    if (typeof ticket === 'string') {
      if (ticket === 'expired') await ledger.append({ ...match, kind: 'cancel' });
      return stop(ticket);
    }
    let settled = false;
    let received = false;
    try {
      if (
        ticket.key !== entry.key ||
        ticket.transaction !== match.transaction ||
        ticket.attempt !== 0 ||
        Date.now() >= entry.expires ||
        exposure(plan).payload_sha256 !== entry.payload_sha256
      )
        throw Error('Stale ticket');
      const raw = await send(plan.payload, ticket, entry.expires);
      received = true;
      const raw_sha256 = sha(raw);
      // The sink must close and read back the exact body before interpretation,
      // even for refusals, mixed messages, malformed JSON or interrupted replies.
      if (
        (await seal({
          plan: hash,
          wire: entry.payload_sha256,
          transaction: match.transaction,
          raw,
          digest: raw_sha256,
        })) !== raw_sha256
      )
        throw Error('Unsealed reply');
      step.raw_sha256 = raw_sha256;
      const body = pricedResponse(raw, readerModel, plan.output_limit);
      if (!body) throw Error('Uncertain usage');
      const u = body.usage;
      const usage: Settlement = {
        kind: 'usage',
        ...match,
        input_tokens: u.input_tokens,
        output_tokens: u.output_tokens,
        provider_id_sha256: sha(body.id),
        response_sha256: raw_sha256,
      };
      const applied = await ledger.append(usage);
      if (applied !== 'ok') throw Error('Uncertain settlement');
      settled = true;
      step.usage = usage;
      const after = await ledger.accounting();
      if (
        !('transactions' in after) ||
        after.status !== 'available' ||
        after.transactions.length !== statement.transactions.length + 1 ||
        after.transactions.at(-1)?.id !== entry.key ||
        after.transactions.at(-1)?.recognized === null
      )
        return stop('reconcile');
      step.state = statement = after;
      step.packet = readPublicationResponse({ manifest, plan, hash }, raw);
      if (step.packet.coverage === 'failed') return stop('unusable');
      if (body.status !== 'completed' || !withinDeclaredCoverage(step.packet, manifest))
        return stop('incomplete');
    } catch {
      // Never persist exception text. It can contain headers or raw material.
      step.failure = settled
        ? 'interpretation_failed'
        : step.raw_sha256
          ? 'usage_unconfirmed'
          : received
            ? 'seal_failed'
            : 'dispatch_unknown';
      if (!settled) await ledger.append({ ...match, kind: 'uncertain' });
      return stop(settled ? 'unusable' : 'uncertain');
    }
  }
  return stop('settled');
}

// Every provider row gets a permanent position, even duplicate or defective
// findings rejected at the packet boundary. A disposition is analysis only.
export const dispositions = [
  'existing_supported',
  'new_supported',
  'corrected_scope',
  'additional_restriction',
  'unsupported_schema',
  'missing_consumer',
  'ambiguous_or_conflicting',
  'incorrect',
  'irrelevant',
] as const;
export function discoveryInventory(plan: PublicationPlan, raw: string) {
  const body = uniqueResponse(raw);
  const rows: { id: string; position: string; finding: unknown }[] = [];
  const seal = sha(raw);
  for (const [i, item] of (body.output ?? []).entries())
    for (const [j, c] of (item.content ?? []).entries()) {
      if (typeof c.text !== 'string') continue;
      let x;
      try {
        x = uniqueResponse(c.text);
      } catch {
        continue;
      }
      if (!Array.isArray(x?.findings)) continue;
      for (const [k, finding] of x.findings.entries()) {
        const position = [i, j, k].join('/');
        rows.push({
          id: sha(JSON.stringify([plan.hash, seal, position, finding])),
          position,
          finding,
        });
      }
    }
  return { plan: plan.hash, seal, rows };
}
export function dispositionAudit(
  items: ReturnType<typeof discoveryInventory>[],
  decisions: {
    id: string;
    disposition: (typeof dispositions)[number];
    evidence: string;
    reason: string;
    assertion: string;
    uses: string[];
  }[],
) {
  const ids = items.flatMap((x) => x.rows.map((r) => r.id));
  if (
    new Set(ids).size !== ids.length ||
    new Set(decisions.map((d) => d.id)).size !== decisions.length ||
    ids.length !== decisions.length ||
    decisions.some(
      (d) =>
        !ids.includes(d.id) ||
        !dispositions.includes(d.disposition) ||
        ![d.evidence, d.reason, d.assertion, ...d.uses].every(
          (s) => typeof s === 'string' && s.trim(),
        ),
    )
  )
    throw Error('Missing or invalid finding disposition');
  return {
    decisions,
    occurrences: ids.length,
    assertions: new Set(decisions.map((d) => d.assertion)).size,
    uses: new Set(decisions.flatMap((d) => d.uses.map((u) => JSON.stringify([d.assertion, u]))))
      .size,
  };
}

// Reopen the original plan and sealed receipts before constructing the
// ordinary review input. One invocation is one retained job, including all
// companions. Hold missing packets in the normal document coverage report.
export function reopenPublicationDiscovery(
  prepared: ProductionIngestWorkflowResult,
  rows: {
    source: ReaderSource;
    attempt: PublicationAttempt;
    raw: string;
  }[],
) {
  const expected = expectedPublications(prepared).flatMap((p) => p.sections.map((x) => x.id));
  const seen = new Set<string>();
  const packets = rows.map(({ source, raw, attempt }) => {
    const plan = planPublication(source.material, source.output);
    const packet = plan.manifest.binding.packet;
    const receipt = attempt.usage;
    if (
      !expected.includes(packet) ||
      seen.has(packet) ||
      plan.hash !== attempt.plan ||
      !receipt ||
      receipt.plan !== plan.hash ||
      receipt.transaction !== attempt.transaction ||
      receipt.payload_sha256 !== sha(plan.plan.payload) ||
      receipt.response_sha256 !== sha(raw) ||
      attempt.raw_sha256 !== receipt.response_sha256
    )
      throw Error('Changed, duplicate or unrelated receipt');
    seen.add(packet);
    const body = pricedResponse(raw, readerModel, source.output);
    if (
      !body ||
      sha(body.id) !== receipt.provider_id_sha256 ||
      body.usage.input_tokens !== receipt.input_tokens ||
      body.usage.output_tokens !== receipt.output_tokens
    )
      throw Error('Unmatched provider receipt');
    return readPublicationResponse(plan, raw);
  });
  if (!packets.length) throw Error('No sealed responses');
  return documentReplay(prepared, packets);
}
