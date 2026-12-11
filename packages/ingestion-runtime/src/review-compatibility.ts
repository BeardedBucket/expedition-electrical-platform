import {
  matchesHistoricalReviewSnapshot,
  type ReviewReadyProductionIngest,
} from '@expedition/ingestion';
import type { IngestionJob } from './job-service.js';

export const HISTORICAL_REVIEW_READ_ONLY =
  'This historical preparation lacks a current semantic interpretation. Review and publication are unavailable.';

/** Called on a job already validated by the store. Absence alone is never
 * sufficient at the durable boundary, where the original snapshot is checked. */
export function isHistoricalIngestionReview(job: IngestionJob): boolean {
  return (
    job.preparation?.status === 'review_ready' &&
    !Object.hasOwn(job.preparation.bridge, 'reviewed_semantic_interpretation')
  );
}

export function validStoredReview(preparation: ReviewReadyProductionIngest): boolean {
  const { bridge, review_package: review } = preparation;
  if (!Object.hasOwn(bridge, 'reviewed_semantic_interpretation'))
    return matchesHistoricalReviewSnapshot(preparation, review);
  const interpretation = bridge.reviewed_semantic_interpretation;
  return (
    !!interpretation &&
    typeof interpretation.input_snapshot === 'string' &&
    // Some producers stored the interpretation before writing optional
    // decision history. Those jobs still have a current interpretation.
    (!Object.hasOwn(bridge, 'reviewed_semantic_decisions') ||
      Array.isArray(bridge.reviewed_semantic_decisions)) &&
    Array.isArray(interpretation.stale_decision_refs) &&
    Array.isArray(interpretation.entries) &&
    interpretation.entries.every(
      (entry) =>
        entry &&
        typeof entry.proposal_id === 'string' &&
        typeof entry.automatic_target === 'string' &&
        typeof entry.automatic_disposition === 'string' &&
        typeof entry.state === 'string',
    )
  );
}
