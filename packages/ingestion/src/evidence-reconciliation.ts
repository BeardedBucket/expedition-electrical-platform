import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult as Preparation } from './production-ingest-workflow.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { compileEngineeringEvidence } from './production-engineering-ratings.js';
import { electricalOperand, operand as point, type Operand } from './document-reconciliation.js';
import { deterministicRestrictions } from './battery-class-scope.js';
import type { SourceGroundedFact } from '@expedition/engineering-core/source-grounded-draft';

type Rating = ReturnType<typeof compileEngineeringEvidence>['ratings'][number];
export const EVIDENCE_VERSION = 'publication-scope.v1' as const;
export type ProductScope = { manufacturer: string; model: string; part: string | null };
type Locator = { capture: string; locator: string; quote: string };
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
  const voltage = (m.conditions as { key: string; value: unknown }[]).find(
    (c) => c.key === 'battery_voltage_v',
  )?.value;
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
  publications: {
    capture: string;
    url: string;
    digest: string | null;
    edition: string | null;
    state: string;
  }[];
};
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
  for (const r of ratings) {
    const capture =
      r.declaration?.capture ??
      (p.status === 'review_ready'
        ? p.qualified_facts.find((f) => f.id === (r.anchor_id ?? r.id))?.source_capture.digest
        : undefined);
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
    if (held.includes(r.id))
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
    for (const b of doc.blocks) {
      if (!b.content || !['text_block', 'paragraph', 'list_item'].includes(b.kind)) continue;
      const quote = b.content.trim(),
        where = { quote, capture, locator: b.locator.path ?? b.id };
      const m = electricalOperand(quote, p.intake.product_model);
      if (m) add(observations, m.meaning, where);
      const axis = /\b(\d+(?:\.\d+)?)\s*V\b/i.exec(quote);
      const quantity = /\bpower\b/i.test(quote)
        ? 'charge_power_limit'
        : /\b(?:charg(?:e|ing)\s+(?:output\s+)?(?:current|row)|current\s+(?:when\s+)?charging)\b/i.test(
              quote,
            )
          ? 'rated_charge_current'
          : undefined;
      if (!quantity || /\b(?:discharge|load|accessor(?:y|ies)|input)\b/i.test(quote)) continue;
      // A named subject excludes a sibling. An unqualified publication link
      // requires the exact model on the referring document.
      const names = quote.match(/\b[A-Za-z]+[\w]*-\w+\d\w*\b/g) ?? [];
      const subject = p.intake.product_model;
      // Model codes can also be the explicit object of "for". Require
      // a whole designation, including its suffix. Other revision codes
      // in the notice must not hide the identified product.
      const explicit = quote
        .split(/\bfor\s+/i)
        .some(
          (piece) =>
            piece.startsWith(subject) &&
            /^(?:$|[\s:,;]|\.(?:\s|$))/.test(piece.slice(subject.length)),
        );
      if (!explicit && (names.length || !doc.blocks.some((x) => x.content?.trim() === subject)))
        continue;
      const scope = {
        quantity,
        ...(axis && quantity === 'charge_power_limit' ? { nominal_v: Number(axis[1]) } : {}),
      };
      if (/\b(mandatory|required|must consult|before use)\b/i.test(quote)) {
        const tokens = (quote.toLowerCase().match(/[a-z]+-?\d+|\d+-?[a-z]+/g) ?? []).filter(
          (t) => !subject.toLowerCase().includes(t),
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
            !(label && quote.toLowerCase().includes(label.toLowerCase()))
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
        if (!matched && /\b(?:correction|manual|bulletin|supplement|errat\w*)\b/i.test(quote))
          exceptions.push({
            ...where,
            ...scope,
            reason: 'missing_companion',
            dependency: artifactDigest(where),
          });
      }
      // Supersession claims are evidence, not permission to rewrite an older
      // rating. Do not infer installed revision applicability or erase conflicts.
      if (/\b(supersed\w*|corrects|replaces)\b/i.test(quote))
        exceptions.push({ ...where, ...scope, reason: 'supersession_scope_required' });
      if (/\b(must not exceed|derat\w*)\b/i.test(quote) && quantity === 'rated_charge_current')
        exceptions.push({ ...where, ...scope, reason: 'scope_disputed' });
    }
  }
  for (const r of deterministicRestrictions(p))
    exceptions.push({ ...r, quantity: 'charge_power_limit', reason: 'source_restriction' });
  return {
    product: productScope(p),
    observations: unique(observations),
    exceptions: unique(exceptions),
    publications: unique(publications),
  };
}
export function reconcilePublications(
  inventories: PublicationInventory[],
  extra: Observation[] = [],
) {
  const product = inventories[0]!.product;
  if (inventories.some((x) => artifactDigest(x.product) !== artifactDigest(product)))
    throw Error('Mixed product scopes');
  const observations = unique([...inventories.flatMap((x) => x.observations), ...extra]);
  const publications = unique(inventories.flatMap((x) => x.publications));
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
  const decisions = [...groups]
    .sort(([a], [b]) => cmp(a, b))
    .map(([id, members]) => {
      const first = members[0]!;
      // Preserve distinct points and compare possible intersections.
      // A generic charging statement covers solar charging too. Two
      // different explicit classes are disjoint. Other qualifiers stay
      // attached to the disputed evidence, never inferred as satisfied.
      const overlap = observations.flatMap((other): Exception[] => {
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
          ![first.mode, other.mode].every((m) => ['charging', 'solar_charging'].includes(m))
        )
          return [];
        return [
          {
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
            (e.nominal_v === undefined ||
              first.nominal_v === undefined ||
              first.nominal_v === e.nominal_v),
        ),
      ];
      const reasons = [
        ...new Set([
          ...(members.some((m) => m.value !== first.value) ? ['contradictory_values'] : []),
          ...issues.map((e) => e.reason),
        ]),
      ].sort();
      return {
        id: artifactDigest({ product, point: id }),
        quantity: first.quantity,
        members,
        issues,
        reasons,
        disposition: reasons.length ? ('withheld' as const) : ('uncontested' as const),
      };
    });
  const result = { version: EVIDENCE_VERSION, product, publications, exceptions, decisions };
  return { ...result, digest: artifactDigest(result) };
}
