import { createHash } from 'node:crypto';
import {
  artifactDigest,
  authoredScopeBasis,
  authoredSourceInventory,
  type ProductIntake,
  type ProductionIngestWorkflowResult,
} from '@expedition/ingestion';
import type { IngestionJob } from './job-service.js';
import type { VersionedIngestionJob } from './job-store.js';

export const sameSourceComparisonProduct = (left: ProductIntake, right: ProductIntake) =>
  left.manufacturer === right.manufacturer &&
  left.product_model === right.product_model &&
  left.manufacturer_part_number === right.manufacturer_part_number;

function retainedCaptureIdentities(preparation: ProductionIngestWorkflowResult) {
  const { seed_capture, candidates } = preparation.acquisition;
  return [seed_capture, ...candidates.flatMap(({ capture }) => (capture ? [capture] : []))].flatMap(
    ({ artifact, disposition, source }) => {
      const bytes = source?.body.bytes;
      const digest = artifact.content_digest;
      if (
        disposition !== 'authoritative' ||
        artifact.retention_status !== 'retained' ||
        !artifact.snapshot ||
        !bytes ||
        !digest ||
        'sha256:' + createHash('sha256').update(bytes).digest('hex') !== digest
      )
        return [];
      return [
        {
          capture: artifactDigest(artifact),
          content_digest: digest,
          requested_uri: artifact.requested_uri,
          uri: artifact.final_uri ?? artifact.requested_uri,
          retrieved_at: artifact.retrieved_at,
        },
      ];
    },
  );
}

export function priorSourceReviewCandidate(
  current: IngestionJob,
  currentCaptures: ReturnType<typeof retainedCaptureIdentities>,
  { job, version }: VersionedIngestionJob,
) {
  if (job.id === current.id || !sameSourceComparisonProduct(job.intake, current.intake)) return;
  const imports = job.authored_draft_imports ?? [];
  const drafts = imports.map(({ proposal }) => proposal.draft);
  const preparations = [
    job.preparation,
    ...imports.flatMap(({ supporting_preparations }) => supporting_preparations),
    ...(job.preparation_recovery_history ?? []).map(({ preparation }) => preparation),
    ...(job.source_resolution_recovery_history ?? []).map(({ preparation }) => preparation),
  ].filter((item): item is ProductionIngestWorkflowResult => !!item);
  const distinctPreparations = [
    ...new Map(preparations.map((p) => [artifactDigest(p), p])).values(),
  ];
  if (!distinctPreparations.length) return;
  const distinctCaptures = new Map(
    distinctPreparations
      .flatMap(retainedCaptureIdentities)
      .map((capture) => [capture.capture, capture]),
  );
  return {
    job_id: job.id,
    job_version: version,
    job_state: job.state,
    captures: [...distinctCaptures.values()].map((capture) => ({
      ...capture,
      same_bytes_in_current: currentCaptures
        .filter((current) => current.content_digest === capture.content_digest)
        .map(({ capture }) => capture),
    })),
    inventory: authoredSourceInventory(distinctPreparations, drafts, authoredScopeBasis),
    authored_assertions: imports.map(({ proposal, proposal_digest }) => ({
      proposal_digest,
      product: proposal.draft.product,
      sources: proposal.draft.sources,
      facts: proposal.draft.facts,
      ports: proposal.draft.ports,
    })),
    prepared_profiles: distinctPreparations.flatMap((preparation) => {
      if (preparation.status !== 'review_ready') return [];
      const profile = preparation.bridge.candidate?.component_data.engineering_profile;
      return profile ? [{ preparation_digest: artifactDigest(preparation), profile }] : [];
    }),
    ...(drafts.length
      ? { selectable_comparison: { id: job.id, version, purpose: 'source_comparison' as const } }
      : {}),
  };
}

export function currentSourceReviewCaptures(job: IngestionJob) {
  return job.preparation ? retainedCaptureIdentities(job.preparation) : [];
}
