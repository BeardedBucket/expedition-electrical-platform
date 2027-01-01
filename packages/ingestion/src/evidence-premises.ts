import type { SourceGroundedDraft } from '@expedition/engineering-core/source-grounded-draft';
import type { AuthoredFactDecision } from './authored-fact-review.js';
import { artifactDigest, type QualifiedFactEvidence } from './production-contracts.js';
import type { ProductionIngestWorkflowResult as Preparation } from './production-ingest-workflow.js';
import type { VisualCase, VisualProposal } from './visual-evidence.js';
import type { compileEngineeringEvidence } from './production-engineering-ratings.js';
import { isSourceSemanticContext } from './qualified-context.js';
import type { DiscoveryFinding } from './document-reconciliation.js';

export const premiseVersion = 'evidence-premises.v1';
export type PremiseIssue = NonNullable<AuthoredFactDecision['issue']>;
export type RelatedReadings = Partial<Record<PremiseIssue, string[]>>;
export type PremiseDispute = { id: string; issue: PremiseIssue };
type Rating = ReturnType<typeof compileEngineeringEvidence>['ratings'][number];
type Decision = { issue?: PremiseIssue; independent?: Record<string, string> };

// Reopening a partial selection must identify each by the original row and
// quantity, never by a coincident number, unit or sibling model.
export const preparedRatingFactId = (fact: string, quantity: string) =>
  'prepared-rating.' + artifactDigest({ fact, quantity }).slice(7, 31);

// One index for original nominations and the later authored selection. Edges
// require the SAME typed witness. Do not take the transitive closure: two
// readings sharing a model can still rely on different limits and vice versa.
class Premises {
  private readonly witnesses = new Map<string, Set<string>>();
  private readonly readings = new Map<string, Map<PremiseIssue, Set<string>>>();
  private readonly publications = new Map<string, string>();
  constructor(private readonly preparations: readonly Preparation[]) {
    for (const p of preparations)
      for (const c of p.captures)
        if (c.content_digest) this.publications.set(artifactDigest(c), c.content_digest);
  }
  private add(id: string, issues: PremiseIssue[], evidence: unknown) {
    const witness = artifactDigest({ version: premiseVersion, evidence });
    const row = this.readings.get(id) ?? new Map<PremiseIssue, Set<string>>();
    this.readings.set(id, row);
    for (const issue of issues) {
      const key = issue + '/' + witness;
      const keys = row.get(issue) ?? new Set<string>();
      row.set(issue, keys.add(key));
      const members = this.witnesses.get(key) ?? new Set<string>();
      this.witnesses.set(key, members.add(id));
    }
  }
  publication(id: string, capture: string, bytes = this.publications.get(capture)) {
    if (capture) this.add(id, ['source'], { capture });
    if (bytes) this.add(id, ['revision'], { bytes });
  }
  // Historical authored duplicates do not necessarily have machine-owned
  // rows. Require the exact retained statement as well as its locator. Generic
  // page labels, shared context digests and a matching number are insufficient.
  duplicate(id: string, witness: unknown) {
    this.add(
      id,
      ['model', 'column', 'heading', 'applicability', 'condition', 'restriction', 'unavailable'],
      witness,
    );
  }
  qualified(
    id: string,
    evidence: readonly QualifiedFactEvidence[],
    conditions: readonly string[] = [],
  ) {
    for (const e of evidence) {
      if (
        e.source_reference?.kind !== 'source_capture' ||
        (e.role === 'context' && !isSourceSemanticContext(e))
      )
        continue;
      const capture = e.source_reference.digest;
      this.publication(id, capture);
      const path = e.locator?.path;
      if (!path || !e.text) continue;
      const anchor = { publication: this.publications.get(capture) ?? capture, path, text: e.text };
      if (e.role === 'subject' || e.role === 'applicability')
        this.add(id, ['model', 'column', 'heading', 'applicability'], anchor);
      if (e.role === 'qualifier' || e.role === 'context')
        this.add(
          id,
          conditions.includes(e.text) ? ['condition', 'restriction'] : ['heading'],
          anchor,
        );
      if (e.role === 'value') this.add(id, ['unavailable'], anchor);
    }
  }
  visual(id: string, proposal: VisualProposal, citations?: DiscoveryFinding['citations']) {
    if (!Array.isArray(proposal?.regions)) return;
    for (const r of proposal.regions) {
      if (
        !r ||
        !this.publications.has(r.capture) ||
        !Array.isArray(r.box) ||
        r.box.length !== 4 ||
        !r.box.every(Number.isFinite) ||
        !Number.isInteger(r.page) ||
        r.page < 1 ||
        r.role === 'context' ||
        !['variant', 'heading', 'condition', 'restriction', 'value'].includes(r.role)
      )
        continue;
      const [x, y, w, h] = r.box as [number, number, number, number];
      if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) continue;
      this.publication(id, r.capture);
      // A typed, exact secondary citation (including a companion or later
      // page) is a premise. Figure names and overlapping rectangles are not.
      const publication = this.publications.get(r.capture);
      const issues: PremiseIssue[] =
        r.role === 'variant' ||
        (r.role === 'heading' && !proposal.regions.some((a) => a?.role === 'variant'))
          ? ['model', 'column', 'heading', 'applicability']
          : r.role === 'value'
            ? ['unavailable']
            : [r.role];
      this.add(id, issues, { publication, page: r.page, box: r.box });
      // Join a visual citation to an extracted header only if its exact
      // independent path, quoted run, page and typed region all agree. A
      // generic page citation or another occurrence of the same model cannot
      // attach a dispute to an independently headed electrical schedule.
      if (!Array.isArray(citations)) continue;
      for (const c of citations) {
        if (c?.region !== r.box.join(',') || !c.location || !c.quote) continue;
        const linked = this.preparations.some((p) =>
          p.document_extractions.some(
            (doc) =>
              doc.source_capture.digest === r.capture &&
              doc.blocks.some(
                (b) =>
                  b.kind === 'text_block' &&
                  b.locator.page === r.page &&
                  b.locator.path === c.location &&
                  b.content === c.quote,
              ),
          ),
        );
        if (linked) this.add(id, issues, { publication, path: c.location, text: c.quote });
      }
    }
  }
  peers(id: string, issue: PremiseIssue) {
    const peers = new Set<string>();
    for (const key of this.readings.get(id)?.get(issue) ?? [])
      for (const member of this.witnesses.get(key) ?? []) if (member !== id) peers.add(member);
    return [...peers].sort();
  }
  preview(id: string): RelatedReadings {
    const related: RelatedReadings = {};
    for (const issue of this.readings.get(id)?.keys() ?? []) {
      const peers = this.peers(id, issue);
      if (peers.length) related[issue] = peers;
    }
    return related;
  }
  // Recompute from the latest decisions on every read. A later confirmation
  // of a dependent reading cannot clear someone else's outstanding dispute.
  disputes(latest: Map<string, Decision>) {
    const held = new Map<string, PremiseDispute[]>();
    for (const [id, d] of latest) {
      if (!d.issue) continue;
      for (const target of this.peers(id, d.issue)) {
        if (d.independent && Object.hasOwn(d.independent, target)) continue;
        held.set(target, [...(held.get(target) ?? []), { id, issue: d.issue }]);
      }
    }
    return held;
  }
}

export function authoredPremises(
  draft: SourceGroundedDraft,
  preparations: readonly Preparation[] = [],
) {
  const graph = new Premises(preparations);
  const captures = preparations.flatMap((p) => p.captures);
  const qualified = preparations.flatMap((p) => p.qualified_facts);
  const byAnchor = new Map<string, typeof qualified>();
  for (const q of qualified)
    for (const e of q.evidence ?? []) {
      if (e.role !== 'value' || !e.locator?.path) continue;
      const key = q.source_capture.digest + '/' + e.locator.path;
      byAnchor.set(key, [...(byAnchor.get(key) ?? []), q]);
    }
  for (const source of draft.sources) {
    const original = captures.find(
      (c) =>
        c.content_digest === source.content_digest &&
        (c.final_uri ?? c.requested_uri) === source.url &&
        c.retrieved_at === source.retrieved_at,
    );
    const capture = original ? artifactDigest(original) : '';
    for (const f of draft.facts.filter((x) => x.source_id === source.id)) {
      graph.publication(f.id, capture, source.content_digest);
      graph.duplicate(f.id, { ...f, id: undefined, source_id: source.content_digest });
      const literal = f.original.source_literal;
      if (f.locator.startsWith('visual.v1/') && literal) {
        // Visual review preserves the entire citation set with its event.
        // A malformed legacy observation cannot invent an ownership edge.
        let saved;
        try {
          saved = JSON.parse(literal);
        } catch {
          continue;
        }
        if (saved?.review && f.locator.endsWith('/event/' + saved.review))
          graph.visual(f.id, saved.source, saved.citations);
        continue;
      }
      const matches = byAnchor.get(capture + '/' + f.locator) ?? [];
      for (const q of matches)
        if (
          preparedRatingFactId(q.id, f.quantity) === f.id ||
          (matches.length === 1 &&
            literal &&
            q.evidence?.some((e) => e.role === 'value' && e.text === literal))
        )
          graph.qualified(f.id, q.evidence ?? [], q.metadata.conditions);
    }
  }
  return graph;
}

export function visualPremises(preparation: Preparation, visuals: VisualCase[], ratings: Rating[]) {
  const graph = new Premises([preparation]);
  const latest = new Map<string, Decision>();
  const conditions = new Map(preparation.qualified_facts.map((q) => [q.id, q.metadata.conditions]));
  for (const rating of ratings)
    graph.qualified(rating.id, rating.evidence, conditions.get(rating.id));
  for (const item of visuals) {
    graph.publication(item.id, item.capture);
    graph.visual(item.id, item.finding.visual, item.finding.citations);
    const d = item.history.at(-1);
    if (d && (d.action === 'hold' || d.action === 'reject')) {
      // Pre-structured history cannot establish a local-only exception. Never
      // classify human prose. Revisit the uncertain shared owner explicitly.
      latest.set(item.id, d.issue ? d : { issue: 'applicability' });
    }
  }
  const held = graph.disputes(latest);
  for (const item of visuals) {
    item.relatedByIssue = graph.preview(item.id);
    const others = new Set(Object.values(item.relatedByIssue).flat());
    item.relatedRatings = ratings
      .filter((r) => others.has(r.id))
      .map((r) => ({
        id: r.id,
        quantity: r.meaning.quantity,
        literal: r.literal,
        locator: r.proof.locator,
      }));
    const disputes = held.get(item.id);
    if (!disputes) {
      delete item.disputes;
      continue;
    }
    item.disputes = disputes;
    delete item.meaning;
    delete item.locator;
  }
  return held;
}
