import {
  buildReviewedSemanticInterpretation,
  deterministicSerialize,
  matchesHistoricalReviewSnapshot,
  reviewedSemanticInputSnapshot,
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
  const decisions = bridge.reviewed_semantic_decisions;
  // A present interpretation must replay from the retained inputs, including
  // proposal and decision references. Earlier records could omit the history
  // property when empty. Replay accepts that form without changing its bytes.
  if (Object.hasOwn(bridge, 'reviewed_semantic_decisions') && !Array.isArray(decisions))
    return false;
  const inputs = {
    preparation_revision: preparation.preparation_revision,
    intake: preparation.intake,
    reconciliation: preparation.reconciliation,
    source_acquisitions: preparation.source_acquisitions,
    facts: preparation.qualified_facts,
    proposals: preparation.proposals,
    decisions,
  };
  const expected = buildReviewedSemanticInterpretation(inputs);
  return (
    deterministicSerialize(bridge.reviewed_semantic_interpretation) ===
      deterministicSerialize(expected) &&
    // Package construction reads the bridge's copies. They must bind the same
    // facts and proposals that the operator view and decision service use.
    reviewedSemanticInputSnapshot({
      ...inputs,
      facts: bridge.qualified_facts,
      proposals: bridge.proposals,
    }) === expected.input_snapshot
  );
}
