import {
  covers,
  applicability,
  mayOverlap,
  type Applicability,
  type Constraint,
} from '@expedition/engineering-core';
import {
  noticeClauses,
  noticeQuantity,
  ownsNotice,
  scopedNotice,
} from './publication-applicability.js';
import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult as Preparation } from './production-ingest-workflow.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { compileEngineeringEvidence } from './production-engineering-ratings.js';
import { electricalOperand, operand as point, type Operand } from './document-reconciliation.js';
import { deterministicRestrictions } from './battery-class-scope.js';
import type { SourceGroundedFact } from '@expedition/engineering-core/source-grounded-draft';
import { authoredReviewProgress, type AuthoredFactReviewEvent } from './authored-fact-review.js';
import { premiseVersion, type PremiseIssue } from './evidence-premises.js';
import type { VisualCase } from './visual-evidence.js';
import type { AuthoredDraftImport } from './source-grounded-authoring.js';

type Rating = ReturnType<typeof compileEngineeringEvidence>['ratings'][number];
export const EVIDENCE_VERSION = 'publication-scope.v1' as const;
export type ProductScope = { manufacturer: string; model: string; part: string | null };
type Locator = { capture: string; locator: string; quote: string };
type ReviewDispute = {
  version: typeof premiseVersion;
  digest: string;
  locator: string;
  quantity: string;
  issue: PremiseIssue;
  decision: string;
};
type Observation = Locator & {
  applicability: readonly unknown[];
  maximum: boolean;
  mode: string;
  basis: string;
  point: string;
  quantity: string;
  value: number;
  unit: string;
  nominal_v?: number;
  id?: string;
  source: 'table_or_statement' | 'retained_passage' | 'approved';
};
type Exception = Locator & {
  scope?: Applicability;
  context?: Locator;
  quantity: string;
  reason:
    | 'missing_companion'
    | 'source_restriction'
    | 'unresolved_interpretation'
    | 'supersession_scope_required'
    | 'approved_publication_missing'
    | 'overlapping_conditions'
    | 'scope_disputed';
  solar_only?: boolean;
  nominal_v?: number;
  point?: string;
  dependency?: string;
};
export function productScope(p: Preparation): ProductScope {
  return {
    manufacturer: p.intake.manufacturer,
    model: p.intake.product_model,
    part: p.intake.manufacturer_part_number ?? null,
  };
}
function observation(
  m: Operand,
  value: unknown,
  witness: Locator,
  source: Observation['source'],
  id?: string,
): Observation | undefined {
  if (
    typeof value !== 'number' ||
    m.basis !== 'rated' ||
    m.direction !== 'output' ||
    m.domain !== 'dc' ||
    !['rated_charge_current', 'charge_power_limit', 'rated_discharge_current'].includes(m.quantity)
  )
    return;
  const classes = new Set(
    (m.conditions as { key: string; unit: string; value: unknown }[]).flatMap((c) =>
      c.key === 'battery_voltage_v' && c.unit === 'V' && typeof c.value === 'number'
        ? [c.value]
        : [],
    ),
  );
  const voltage = classes.size === 1 ? [...classes][0] : undefined;
  return {
    ...witness,
    source,
    applicability: m.conditions,
    maximum: m.maximum ?? false,
    mode: m.mode,
    basis: m.basis,
    quantity: m.quantity,
    value,
    unit: m.unit,
    point: point(m),
    ...(typeof voltage === 'number' ? { nominal_v: voltage } : {}),
    ...(id ? { id } : {}),
  };
}
export function factObservation(f: SourceGroundedFact) {
  if (f.disposition !== 'typed_consumer' || !f.normalized) return;
  return observation(
    { ...f, domain: f.electrical_domain, unit: f.normalized.unit },
    f.normalized.value,
    {
      locator: f.locator,
      capture: f.context_digest,
      quote: f.original.source_literal ?? String(f.original.value),
    },
    'approved',
    f.id,
  );
}
const cmp = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
function unique<T>(items: T[]) {
  return [...new Map(items.map((x) => [artifactDigest(x), x])).entries()]
    .sort(([a], [b]) => cmp(a, b))
    .map(([, x]) => x);
}
export type PublicationInventory = {
  product: ProductScope;
  observations: Observation[];
  exceptions: Exception[];
  disputes?: ReviewDispute[];
  visual_support?: { digest: string; locator: string; point: string; value: number }[];
  publications: {
    capture: string;
    url: string;
    digest: string | null;
    edition: string | null;
    state: string;
  }[];
};
// Cross-job objections attach to the disputed witness, never to every
// publication of the same quantity or to an independently headed schedule.
// Keep the exact decision receipt. A replacement decision is evaluated from
// the current snapshot, leaving the original consent and record untouched.
export function authoredEvidenceDisputes(
  entry: AuthoredDraftImport,
  history: readonly AuthoredFactReviewEvent[],
): ReviewDispute[] {
  const progress = authoredReviewProgress(entry, history);
  const reviews = new Map(progress.map((x) => [x.fact.id, x.review]));
  return progress.flatMap(({ fact, review, disputes }) => {
    const source = entry.proposal.draft.sources.find((s) => s.id === fact.source_id);
    if (!source || !factObservation(fact)) return [];
    const shared = [...(disputes ?? [])];
    if (review?.decision.issue) shared.push({ id: fact.id, issue: review.decision.issue });
    return shared.map(({ id, issue }) => ({
      version: premiseVersion,
      digest: source.content_digest,
      locator: fact.locator,
      quantity: fact.quantity,
      issue,
      decision: reviews.get(id)!.decision_digest,
    }));
  });
}
function add(rows: Observation[], m: ConsumerMeaning, where: Locator, id?: string) {
  const row = observation(m, m.value, where, id ? 'table_or_statement' : 'retained_passage', id);
  if (row) rows.push(row);
}
// Optional reader replies can never define which documents were expected.
// Register even the unsuccessful link, then narrow its *effect* by the
// printed reference and quantity. No failure supplies a technical value.
export function publicationInventory(
  p: Preparation,
  ratings: Rating[],
  held: string[] = [],
  visuals: VisualCase[] = [],
): PublicationInventory {
  const observations: Observation[] = [],
    exceptions: Exception[] = [];
  const captures = new Map(p.captures.map((c) => [artifactDigest(c), c]));
  const publications: PublicationInventory['publications'] = [...captures].map(([capture, c]) => ({
    capture,
    url: c.requested_uri,
    digest: c.content_digest ?? null,
    edition:
      c.document_revision ??
      (p.status === 'review_ready'
        ? p.bridge.publications?.find((x) => x.capture_digest === capture)?.edition
        : undefined) ??
      null,
    state:
      c.disposition === 'authoritative' && c.snapshot && c.retention_status === 'retained'
        ? 'retained'
        : c.disposition,
  }));
  const missing = new Set<string>();
  for (const { candidate: c } of p.acquisition.candidates) {
    const capture = c.capture?.digest;
    if (
      capture &&
      publications.some((x) => x.capture === capture && x.state === 'retained') &&
      p.document_extractions.some((d) => d.source_capture.digest === capture && d.blocks.length)
    )
      continue;
    if (!capture || !captures.has(capture))
      publications.push({
        capture: c.id,
        url: c.normalized_uri,
        digest: c.content_digest ?? null,
        edition: null,
        state: c.capture_outcome,
      });
    missing.add(c.id);
  }
  const anchors = new Map(
    p.status === 'review_ready'
      ? p.qualified_facts.map((f) => [f.id, f.source_capture.digest])
      : [],
  );
  const unresolved = new Set(held);
  for (const r of ratings) {
    const capture = r.declaration?.capture ?? anchors.get(r.anchor_id ?? r.id);
    const witness = {
      capture: capture ?? r.source.content_digest,
      quote:
        r.evidence
          .map((e) => e.text)
          .filter(Boolean)
          .join(' · ') || String(r.literal),
      locator: r.proof.locator,
    };
    add(observations, r.meaning, witness, r.id);
    if (unresolved.has(r.id))
      exceptions.push({
        ...witness,
        quantity: r.meaning.quantity,
        point: point(r.meaning),
        reason: 'unresolved_interpretation',
      });
  }
  for (const doc of p.document_extractions) {
    const capture = doc.source_capture.digest;
    const item = captures.get(capture);
    if (
      item?.disposition !== 'authoritative' ||
      item.retention_status !== 'retained' ||
      !item.snapshot
    )
      continue;
    const model = p.intake.product_model;
    const documentMatches = doc.blocks.some((b) => b.content?.trim() === model);
    let previous: Locator | undefined;
    for (const b of doc.blocks) {
      if (
        !b.content ||
        ![
          'text_block',
          'paragraph',
          'list_item',
          'note',
          'heading',
          'table',
          'table_row',
          'table_header',
          'table_cell',
        ].includes(b.kind)
      )
        continue;
      const quote = b.content.trim(),
        where = { quote, capture, locator: b.locator.path ?? b.id };
      const prior = previous;
      previous = where;
      if (['text_block', 'paragraph', 'list_item'].includes(b.kind)) {
        const m = electricalOperand(quote, model);
        if (m) add(observations, m.meaning, where);
      }
      // A remote antecedent must be explicit and adjacent. Never inherit
      // across documents or substitute nearby operating values.
      const context =
        prior &&
        /\b(?:their|those|these|above classes)\b/i.test(quote) &&
        /\b(?:battery classes|battery class|nominal battery)\b/i.test(prior.quote) &&
        ownsNotice(prior.quote, model, documentMatches)
          ? prior
          : undefined;
      const clauses = noticeClauses(quote);
      // Bind a reference to the sentence that cites it. A second
      // independent sentence cannot inherit a mandatory instruction.
      for (const { clause, sentence } of clauses) {
        const quantity = noticeQuantity(clause);
        if (!quantity || !ownsNotice(clause, model, documentMatches)) continue;
        const scope = {
          quantity,
          ...scopedNotice((context ? context.quote + ' ' : '') + clause),
          ...(context ? { context } : {}),
        };
        if (/\b(mandatory|required|must consult|before use)\b/i.test(sentence)) {
          const tokens = (sentence.toLowerCase().match(/[a-z]+-?\d+|\d+-?[a-z]+/g) ?? []).filter(
            (t) => !model.toLowerCase().includes(t),
          );
          let matched = false;
          for (const { candidate: c } of p.acquisition.candidates) {
            const label = c.discovery.source_label ?? '';
            if (
              !tokens.some((t) =>
                label
                  .toLowerCase()
                  .split(/[^a-z0-9-]+/)
                  .includes(t),
              ) &&
              !(label && sentence.toLowerCase().includes(label.toLowerCase()))
            )
              continue;
            matched = true;
            // A successful download proves availability only. A referenced correction
            // still requires a supported disposition of the exact revision and scope.
            exceptions.push({
              ...where,
              ...scope,
              reason: missing.has(c.id) ? 'missing_companion' : 'scope_disputed',
              dependency: c.id,
            });
          }
          if (!matched && /\b(?:correction|manual|bulletin|supplement|errat\w*)\b/i.test(sentence))
            exceptions.push({
              ...where,
              ...scope,
              reason: 'missing_companion',
              dependency: artifactDigest(where),
            });
        }
        // Supersession claims are evidence, not permission to rewrite an older
        // rating. Do not infer installed revision applicability or erase conflicts.
        if (/\b(supersed\w*|corrects|replaces)\b/i.test(sentence))
          exceptions.push({ ...where, ...scope, reason: 'supersession_scope_required' });
        if (/\b(must not exceed|derat\w*)\b/i.test(clause) && quantity === 'rated_charge_current')
          exceptions.push({ ...where, ...scope, reason: 'scope_disputed' });
      }
    }
  }
  for (const r of deterministicRestrictions(p))
    exceptions.push({ ...r, quantity: 'charge_power_limit', reason: 'source_restriction' });
  const support = visuals.flatMap((v) => {
    if (
      !v.locator ||
      !v.meaning ||
      typeof v.meaning.value !== 'number' ||
      v.history.at(-1)?.support?.state !== 'supported'
    )
      return [];
    return [
      { digest: v.digest, locator: v.locator, point: point(v.meaning), value: v.meaning.value },
    ];
  });
  const disputes: ReviewDispute[] = [];
  for (const item of visuals) {
    const event = item.history.at(-1);
    if (!event || !['hold', 'reject'].includes(event.action)) continue;
    const issue = event.issue ?? 'applicability';
    for (const id of item.relatedByIssue?.[issue] ?? []) {
      if (event.independent && Object.hasOwn(event.independent, id)) continue;
      const row = ratings.find((r) => r.id === id);
      if (row)
        disputes.push({
          version: premiseVersion,
          digest: row.source.content_digest,
          locator: row.proof.locator,
          quantity: row.meaning.quantity,
          issue,
          decision: event.digest,
        });
    }
  }
  return {
    product: productScope(p),
    observations: unique(observations),
    exceptions: unique(exceptions),
    publications: unique(publications),
    ...(support.length ? { visual_support: unique(support) } : {}),
    ...(disputes.length ? { disputes: unique(disputes) } : {}),
  };
}
// The same canonical operating axes apply to proposed and approved rows.
// Ignore unmodelled conditions only for proving disjointness. They remain
// part of the immutable operand, never evidence of positive coverage.
function observationScope(row: Observation) {
  const constraints: Constraint[] = [];
  for (const c of row.applicability as { key: string; unit: string; value: unknown }[]) {
    if (typeof c.value !== 'number' || !Number.isFinite(c.value)) continue;
    const k = c.key;
    if (
      (k === 'altitude_m' && c.unit === 'm') ||
      (k === 'ambient_temperature_c' && c.unit === 'degC')
    )
      constraints.push({ axis: k, op: 'in', values: [c.value] });
    if (k === 'ambient_max_c' && c.unit === 'degC')
      constraints.push({ axis: 'ambient_temperature_c', op: 'le', value: c.value });
    if ((k === 'duration_s' || k === 'duration') && c.unit === 's')
      constraints.push({ axis: 'duration_s', op: 'le', value: c.value });
  }
  if (row.nominal_v !== undefined)
    constraints.push({ axis: 'battery_voltage_v', op: 'in', values: [row.nominal_v] });
  if (['solar_charging', 'vehicle_charging'].includes(row.mode))
    constraints.push({ axis: 'mode', op: 'in', values: [row.mode] });
  return applicability([constraints]);
}
export function reconcilePublications(
  inventories: PublicationInventory[],
  extra: Observation[] = [],
) {
  if (!inventories.length) throw Error('Missing publication inventory');
  const product = inventories[0]!.product;
  if (inventories.some((x) => artifactDigest(x.product) !== artifactDigest(product)))
    throw Error('Mixed product scopes');
  const observations = unique([...inventories.flatMap((x) => x.observations), ...extra]);
  const publications = unique(inventories.flatMap((x) => x.publications));
  const disputes = unique(inventories.flatMap((x) => x.disputes ?? []));
  const supports = unique(inventories.flatMap((x) => x.visual_support ?? []));
  const reviewed = (row: Observation) => {
    const digest = publications.find((x) => x.capture === row.capture)?.digest ?? row.capture;
    const linked = disputes.filter(
      (d) => d.digest === digest && d.quantity === row.quantity && d.locator === row.locator,
    );
    // A historic visual approval remains replayable but can never substitute
    // for the still-active event and its rendered, content-bound support.
    const stale =
      row.source === 'approved' &&
      row.locator.startsWith('visual.v1/') &&
      !supports.some(
        (s) =>
          s.digest === digest &&
          s.locator === row.locator &&
          s.point === row.point &&
          s.value === row.value,
      );
    return {
      ...row,
      ...(linked.length ? { disputes: linked } : {}),
      ...(stale ? { stale_visual: true as const } : {}),
    };
  };
  const exceptions = unique<Exception>([
    ...inventories.flatMap((x) => x.exceptions),
    ...extra.flatMap((x): Exception[] =>
      publications.some((p) => p.digest === x.capture && p.state === 'retained')
        ? []
        : [
            {
              capture: x.capture,
              quote: x.quote,
              locator: x.locator,
              quantity: x.quantity,
              point: x.point,
              reason: 'approved_publication_missing',
            },
          ],
    ),
  ]);
  const groups = new Map<string, Observation[]>();
  for (const row of observations) {
    if (!groups.has(row.point)) groups.set(row.point, []);
    groups.get(row.point)!.push(row);
  }
  const scopes = new Map([...groups].map(([id, rows]) => [id, observationScope(rows[0]!)]));
  const byQuantity = new Map<string, Observation[]>();
  for (const row of observations) {
    if (!byQuantity.has(row.quantity)) byQuantity.set(row.quantity, []);
    byQuantity.get(row.quantity)!.push(row);
  }
  const decisions = [...groups]
    .sort(([a], [b]) => cmp(a, b))
    .map(([id, members]) => {
      const first = members[0]!;
      // Preserve distinct points and compare possible intersections.
      // A generic charging statement covers solar charging too. Two
      // different explicit classes are disjoint. Other qualifiers stay
      // attached to the disputed evidence, never inferred as satisfied.
      const overlap = byQuantity.get(first.quantity)!.flatMap((other): Exception[] => {
        if (
          other.point === id ||
          first.quantity !== other.quantity ||
          first.unit !== other.unit ||
          first.maximum !== other.maximum ||
          other.value === first.value ||
          (first.nominal_v !== undefined &&
            other.nominal_v !== undefined &&
            first.nominal_v !== other.nominal_v)
        )
          return [];
        if (
          first.mode !== other.mode &&
          ![first.mode, other.mode].every((m) =>
            ['charging', 'solar_charging', 'vehicle_charging'].includes(m),
          )
        )
          return [];
        const scope = scopes.get(other.point)!;
        if (!mayOverlap(scopes.get(id)!, scope)) return [];
        return [
          {
            ...(scope.any[0]!.length ? { scope } : {}),
            capture: other.capture,
            locator: other.locator,
            quote: other.quote,
            quantity: other.quantity,
            reason: 'overlapping_conditions',
            ...(other.nominal_v !== undefined ? { nominal_v: other.nominal_v } : {}),
            ...(other.mode === 'solar_charging' ? { solar_only: true } : {}),
          },
        ];
      });
      const issues = [
        ...overlap,
        ...exceptions.filter(
          (e) =>
            e.quantity === first.quantity &&
            (!e.point || e.point === id) &&
            (!e.scope ||
              (covers(e.scope, { part: product.part, battery_voltage_v: first.nominal_v }) !==
                'outside' &&
                mayOverlap(e.scope, scopes.get(id)!))) &&
            (e.nominal_v === undefined ||
              first.nominal_v === undefined ||
              first.nominal_v === e.nominal_v),
        ),
      ];
      const bound = members.map(reviewed);
      const reasons = [
        ...new Set([
          ...(members.some((m) => m.value !== first.value) ? ['contradictory_values'] : []),
          ...issues.map((e) => e.reason),
          ...(bound.every((m) => m.disputes?.length || m.stale_visual) ? ['scope_disputed'] : []),
        ]),
      ].sort();
      return {
        id: artifactDigest({ product, point: id }),
        quantity: first.quantity,
        members: bound,
        issues,
        reasons,
        disposition: reasons.length ? ('withheld' as const) : ('uncontested' as const),
      };
    });
  const result = { version: EVIDENCE_VERSION, product, publications, exceptions, decisions };
  return { ...result, digest: artifactDigest(result) };
}
