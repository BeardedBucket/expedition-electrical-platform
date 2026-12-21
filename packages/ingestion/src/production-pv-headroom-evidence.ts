import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

// The note distinguishes a strict measured startup threshold from the inclusive
// running minimum. A nominal array sizing guideline cannot supply either one.
const relativeVoltageNote =
  /^(?:\d+[a-z]?\)\s*)?the pv voltage must exceed (?:vbat|(?:the )?battery voltage)\s*\+\s*(\d+(?:\.\d+)?)\s*v for the controller to start\.\s*thereafter the minimum pv voltage is (?:vbat|(?:the )?battery voltage)\s*\+\s*(\d+(?:\.\d+)?)\s*v\.?$/i;

/** A shared table note is evidence for review. The author establishes its
 * covered model and edition in the ordinary authored draft. This producer
 * never extends the note to a sibling or treats the request as an identity. */
export function preparedPvHeadroomEvidence(preparation: ProductionIngestWorkflowResult) {
  const { acquisition } = preparation;
  if (preparation.status !== 'review_ready' || acquisition.artifact?.officiality !== 'official')
    return [];
  const captures = [
    acquisition.seed_capture,
    ...acquisition.candidates.flatMap(({ candidate, capture }) =>
      candidate.officiality === 'official' && capture ? [capture] : [],
    ),
  ];
  return captures.flatMap(({ artifact, disposition, source }) => {
    if (disposition !== 'authoritative' || artifact.retention_status !== 'retained' || !source)
      return [];
    const capture = artifactDigest(artifact);
    const document = preparation.document_extractions.find(
      (d) => d.source_capture.digest === capture,
    );
    if (document?.status !== 'extracted') return [];
    return document.blocks.flatMap((block) => {
      if (block.kind !== 'paragraph' || block.locator.kind !== 'html' || !block.locator.path)
        return [];
      const table = document.blocks.find(
        (candidate) =>
          candidate.kind === 'table' &&
          candidate.locator.path &&
          block.locator.path!.startsWith(candidate.locator.path + '/'),
      );
      const literal = block.content?.trim().replace(/\s+/g, ' ') ?? '';
      const values = relativeVoltageNote.exec(literal);
      if (!table || !values) return [];
      const start = Number(values[1]);
      const run = Number(values[2]);
      if (!Number.isFinite(start) || !Number.isFinite(run)) return [];
      return [
        {
          capture,
          source: {
            content_digest: artifact.content_digest,
            url: artifact.final_uri,
            retrieved_at: artifact.retrieved_at,
            document_revision: artifact.document_revision ?? null,
            length: source.body.bytes.length,
          },
          locator: block.locator,
          table_locator: table.locator,
          literal,
          ratings: [
            { quantity: 'startup_delta_exclusive_v', mode: 'startup', value: start, unit: 'V' },
            { quantity: 'running_delta_v', mode: 'running', value: run, unit: 'V' },
          ],
          question:
            'Which exact controller model and note reference establish that both thresholds apply?',
        },
      ];
    });
  });
}
