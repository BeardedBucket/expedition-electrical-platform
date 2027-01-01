import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult as Preparation } from './production-ingest-workflow.js';
import { extractPdfDocument } from './document-extraction.js';
import { REDACTED_PDF_RUN } from './pdf-geometry-encoding.js';
import { premiseVersion } from './evidence-premises.js';
import { corroborateTable, retainedPdf } from './visual-evidence.js';
import { reconciledEngineeringEvidence } from './production-engineering-ratings.js';

// Current-use overlay only. A versioned historical interpretation stays
// intact. A saved pre-screening job cannot grandfather a covered rating.
// The job service caches the derived inventory by exact validated version.
export async function currentPublicationInventory(
  p: Preparation,
  replay?: Parameters<typeof reconciledEngineeringEvidence>[1],
) {
  const { inventory, evidence, reconciliation } = reconciledEngineeringEvidence(p, replay);
  if (p.status !== 'review_ready') return inventory;
  const support = inventory.visual_support;
  if (support) {
    const current: typeof support = [];
    for (const row of support) {
      const item = reconciliation?.visuals?.find((v) => v.locator === row.locator);
      const event = item?.history.at(-1);
      if (!item || !event?.support) continue;
      const fresh = await corroborateTable(p, item, event.correction);
      if (fresh?.state === 'supported' && artifactDigest(fresh) === artifactDigest(event.support))
        current.push(row);
    }
    inventory.visual_support = current;
  }
  for (const doc of p.document_extractions) {
    const capture = doc.source_capture.digest;
    const pub = inventory.publications.find((x) => x.capture === capture);
    if (
      !pub?.digest ||
      pub.state !== 'retained' ||
      !doc.blocks.some((b) => b.locator.kind === 'pdf')
    )
      continue;
    const rows = inventory.observations.filter(
      (row) =>
        (row.capture === capture || row.capture === pub.digest) && row.locator.startsWith('/pdf/'),
    );
    if (!rows.length) continue;
    const source = retainedPdf(p, capture);
    const fresh = await extractPdfDocument(source.source!);
    const visible = new Map(
      fresh.blocks
        .filter((b) => b.kind === 'text_block' && !b.text.includes(REDACTED_PDF_RUN))
        .map((b) => [b.locator.path, b.text]),
    );
    const old = new Map(
      doc.blocks.filter((b) => b.kind === 'text_block').map((b) => [b.locator.path, b.content]),
    );
    for (const row of rows) {
      const rating = evidence.ratings.find((r) => r.id === row.id);
      const paths = [
        row.locator,
        ...(rating?.evidence.flatMap((e) =>
          e.role === 'context' || !e.locator?.path ? [] : [e.locator.path],
        ) ?? []),
      ];
      const lost = paths.filter(
        (k) =>
          /^\/pdf\/page\/\d+\/text\/\d+$/.test(k) &&
          (!visible.has(k) || visible.get(k) !== old.get(k)),
      );
      if (!lost.length) continue;
      (inventory.disputes ??= []).push({
        version: premiseVersion,
        digest: pub.digest,
        locator: row.locator,
        quantity: row.quantity,
        issue: 'measurement',
        decision: artifactDigest({ capture, lost, rule: 'current-render.v1' }),
      });
    }
  }
  return inventory;
}
