import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import { artifactDigest, type DocumentBlock } from './production-contracts.js';
import { adjacentScheduleCells } from './pdf-layout-qualification.js';
import type { PreparedConsumerGroup } from './prepared-consumer-review.js';

type Passage = { text: string; locator: string };
// These are reader aids for a common publication, never extra qualifiers.
// Include differing descriptions and their exact lines without using any
// threshold, elapsed time or inferred protection behavior as a rating.
function applicationNotes(blocks: readonly DocumentBlock[], quantities: Set<string>) {
  const patterns: [string, RegExp][] = [];
  if (quantities.has('rated_discharge_current'))
    patterns.push([
      'Load cutoff timing and threshold',
      /\bload current\b.*(?:exceed|reach|higher|times|cut.?off|overload)/i,
    ]);
  if (quantities.has('charge_power_limit') || quantities.has('rated_charge_current')) {
    patterns.push(
      [
        'Charging limit and reverse polarity',
        /rated (?:charging current or power|power).*(?:charge|damag)|(?:reversed|exceed).*(?:power|current)/i,
      ],
      [
        'System voltage identification',
        /system voltage.*(?:identif|recogn)|(?:identif|recogn).*system voltage/i,
      ],
      [
        'Temperature and charging power',
        /(?:reduc\w* charging power|charging power (?:automatic )?(?:is )?reduc|derat\w*.*charging)/i,
      ],
    );
  }
  const sections = new Map<string, Map<string, Passage>>();
  if (patterns.length) {
    const pages = new Map<number, Passage[]>();
    for (const b of blocks) {
      if (b.kind !== 'text_block' || !b.locator.path || !b.content || !b.locator.page) continue;
      const page = pages.get(b.locator.page) ?? [];
      page.push({ text: b.content, locator: b.locator.path });
      pages.set(b.locator.page, page);
    }
    // Bound the contextual preview to the same PDF page, up to two printed
    // lines before and four after the match. This accommodates split sentences
    // and separate unit glyphs while avoiding attributing a whole section.
    for (const page of pages.values())
      for (const [title, pattern] of patterns) {
        page.forEach((entry, i) => {
          if (!pattern.test(entry.text)) return;
          const matches = sections.get(title) ?? new Map();
          const first = title.startsWith('Load cutoff') ? i : Math.max(0, i - 2);
          for (const item of page.slice(first, i + 5)) {
            if (item.text.length > 1 || /[°℃%]/.test(item.text)) matches.set(item.locator, item);
            if (title.startsWith('Load cutoff') && /[.!?](?:\s|$)/.test(item.text)) break;
          }
          sections.set(title, matches);
        });
      }
  }
  return [...sections].map(([title, items]) => ({ title, passages: [...items.values()] }));
}

export function consumerReviewContext(
  p: Extract<ProductionIngestWorkflowResult, { status: 'review_ready' }>,
  group: PreparedConsumerGroup,
) {
  const ids = new Set(group.ratings.map((r) => r.id));
  const claims = p.qualified_facts.filter((f) => ids.has(f.id));
  const first = claims[0];
  const doc =
    first &&
    p.document_extractions.find(
      (d) =>
        d.source_capture.digest === first.source_capture.digest &&
        artifactDigest(d) === first.document_extraction?.digest,
    );
  if (
    !doc ||
    claims.some(
      (f) =>
        f.document_extraction?.digest !== first.document_extraction?.digest ||
        f.source_capture.digest !== first.source_capture.digest,
    )
  )
    return;
  const pages = new Set(
    claims.flatMap(
      (f) => f.evidence?.filter((e) => e.role === 'value').map((e) => e.locator?.page) ?? [],
    ),
  );
  const rows = doc.blocks.flatMap((b) =>
    b.kind === 'structured' && b.locator.page && pages.has(b.locator.page)
      ? adjacentScheduleCells(doc, b, p.intake)
      : [],
  );
  const ratings = claims.map((f) => {
    const paths = f.evidence
      ?.filter((e) => e.role === 'value')
      .map((e) => e.locator?.path)
      .filter(Boolean);
    const matches = rows.filter((row) => row.path && paths?.includes(row.path));
    const proposals = p.proposals.filter((item) =>
      item.fact_refs?.some((ref) => ref.reference === f.id && ref.digest === artifactDigest(f)),
    );
    return {
      id: f.id,
      source_label: f.metadata.source_label,
      raw_value: f.metadata.raw_value,
      model_scope: f.metadata.applicability,
      qualifier: f.qualifier_version,
      source_conditions: f.metadata.conditions,
      alternatives: f.metadata.alternative_interpretations,
      related_conflicts: p.reconciliation.group_reconciliations
        .filter(
          (g) =>
            g.qualified_fact_ids.includes(f.id) && ['conflict', 'unresolved'].includes(g.outcome),
        )
        .map((g) => ({
          id: g.id,
          outcome: g.outcome,
          related: g.qualified_fact_ids,
          comparisons: g.comparisons,
        })),
      proposals: proposals.map((q) => ({
        id: q.id,
        target: q.target,
        disposition: q.disposition,
        projected: p.bridge.projected_proposal_ids.includes(q.id),
        rules: q.semantic_assertions?.filter((a) => a.source_fact_id === f.id).map((a) => a.rule),
      })),
      adjacent: matches.length === 1 ? matches[0].adjacent : [],
      evidence: (f.evidence ?? []).flatMap((e) =>
        e.text && e.locator?.path
          ? [{ role: e.role, text: e.text, locator: e.locator.path, note: e.note }]
          : [],
      ),
    };
  });
  return {
    capture: first.source_capture.digest,
    document: first.document_extraction?.digest,
    revision: p.preparation_revision,
    ratings,
    notes: applicationNotes(doc.blocks, new Set(group.ratings.map((r) => r.quantity))),
  };
}
