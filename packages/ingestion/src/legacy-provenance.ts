import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { validateComponentLibraryRecord } from '@expedition/engineering-core';
import {
  canonicalEngineeringDigest,
  canonicalLineageDigest,
  canonicalVerificationSnapshot,
  hasCurrentCanonicalVerification,
} from '@expedition/engineering-core/canonical-verification';
import { artifactDigest } from './production-contracts.js';

/** Read-only legacy evidence receipt. Historical review IDs are assertions in
 * the file's lineage, not proof of a successful guarded write. */
export async function previewLegacyProvenance(root: string, componentId: string) {
  if (!/^[a-z0-9][a-z0-9._-]+$/.test(componentId))
    throw Error('Invalid canonical identity for legacy reconciliation');
  const folder = await realpath(resolve(root));
  const name = componentId + '.yaml';
  const target = await realpath(join(folder, name));
  if (dirname(target) !== folder || basename(target) !== name)
    throw Error('Legacy reconciliation target does not match its exact canonical leaf');
  return describeLegacyProvenance(target, componentId, await readFile(target));
}

/** Shared digest domain for the reconciliation ledger and opened-file preview. */
export function describeLegacyProvenance(target: string, componentId: string, bytes: Buffer) {
  const raw: unknown = parse(bytes.toString('utf8'));
  const validated = validateComponentLibraryRecord(raw);
  if (!validated.ok || validated.value.id !== componentId)
    throw Error('Invalid canonical content for legacy reconciliation');
  const record = raw as Record<string, unknown>;
  const refs = validated.value.source_refs ?? [];
  const sources = refs.map((s) => ({
    id: s.id ?? null,
    source: s.uri ?? s.url ?? null,
    content_hash: typeof s.content_hash === 'string' ? s.content_hash : null,
    record_reference: typeof s.candidate_id === 'string' ? s.candidate_id : null,
    historical_review_reference: typeof s.review_id === 'string' ? s.review_id : null,
  }));
  const body = {
    version: 'legacy-canonical-provenance-preview.v1' as const,
    identity: componentId,
    physical_target: target,
    file_digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
    content_digest: canonicalEngineeringDigest(record),
    lineage_digest: canonicalLineageDigest(record),
    snapshot: canonicalVerificationSnapshot(record),
    current_verified: hasCurrentCanonicalVerification(record),
    sources,
  };
  return { ...body, preview_digest: artifactDigest(body) };
}

export type LegacyProvenancePreview = Awaited<ReturnType<typeof previewLegacyProvenance>>;

export interface LegacyReviewSelection {
  readonly expected_preview: string;
  readonly component_id: string;
  readonly operator_label: string;
  readonly reviewed_at: string;
  readonly rationale: string;
  /** Exact independently reviewed historical or contemporaneous source records. */
  readonly reviewed_artifact_sha256: readonly string[];
}

/** Prepare the durable reconciliation record for explicit authorized storage.
 * This is a new attributable review of existing content, with no original
 * historical approval claim and no canonical verification authority.
 * The caller must reload the exact preview before accepting a selection. */
export function prepareLegacyProvenanceReview(
  preview: LegacyProvenancePreview,
  selection: LegacyReviewSelection,
) {
  const { preview_digest, ...body } = preview;
  if (
    artifactDigest(body) !== preview_digest ||
    selection.expected_preview !== preview_digest ||
    selection.component_id !== preview.identity
  )
    throw Error('Legacy provenance selection does not match the exact preview');
  if (
    !selection.operator_label.trim() ||
    !selection.rationale.trim() ||
    !Number.isFinite(Date.parse(selection.reviewed_at)) ||
    !preview.sources.length ||
    preview.sources.some((s) => !s.source) ||
    !selection.reviewed_artifact_sha256.length ||
    new Set(selection.reviewed_artifact_sha256).size !==
      selection.reviewed_artifact_sha256.length ||
    selection.reviewed_artifact_sha256.some((d) => !/^sha256:[0-9a-f]{64}$/.test(d))
  )
    throw Error('Explicit operator attribution and reviewed evidence are required');
  const output = {
    version: 'legacy-canonical-provenance-reconciliation.v1' as const,
    kind: 'new_reconciliation_of_existing_record' as const,
    binding: structuredClone(preview),
    reviewed_selection: structuredClone(selection),
  };
  return { ...output, record_digest: artifactDigest(output) };
}
