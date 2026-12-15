import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { EngineeringProfile } from './engineering-profile.js';
import { serializePassportValue } from './portable-json.js';

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Replay the exact ordinary-qualified field witnesses kept by verified
 * promotion. Each caller defines its own harmless publication headings and
 * must still interpret and compare the quantities against the profile member. */
export function verifiedPublishedProfileRows(
  record: ComponentLibraryRecord | undefined,
  profile: EngineeringProfile | undefined,
  evidenceIds: readonly string[],
  allowContext: (value: unknown) => boolean,
) {
  if (
    !record ||
    !profile ||
    !evidenceIds.length ||
    profile.model !== record.model ||
    profile.component_id !== record.id ||
    profile.manufacturer_revision !== (record.manufacturer_revision ?? null) ||
    !hasCurrentCanonicalVerification(record) ||
    serializePassportValue(profile) !== serializePassportValue(record.engineering_profile ?? null)
  )
    return;
  const observations: { label: string; raw: unknown; unit?: string }[] = [];
  for (const id of evidenceIds) {
    const evidence = profile.evidence.find((item) => item.id === id);
    if (
      !evidence ||
      evidence.origin !== 'source_stated' ||
      evidence.model !== record.model ||
      evidence.manufacturer_revision !== profile.manufacturer_revision ||
      !/^[a-f0-9]{64}$/.test(evidence.source_digest ?? '')
    )
      return;
    const rows = (record.source_refs ?? []).flatMap((source) => {
      const factIds = source.fact_ids;
      if (
        source.uri !== evidence.source_url ||
        source.content_hash !== `sha256:${evidence.source_digest}` ||
        typeof source.review_id !== 'string' ||
        !source.review_id ||
        !Array.isArray(factIds) ||
        !Array.isArray(source.structured_source_evidence)
      )
        return [];
      return source.structured_source_evidence.map(object).flatMap((entry) => {
        const fact = object(entry?.fact);
        return fact?.id === id && factIds.includes(entry?.fact_id)
          ? [{ fact, sourceId: source.id }]
          : [];
      });
    });
    if (rows.length !== 1) return;
    const { fact, sourceId } = rows[0]!;
    const metadata = object(fact.metadata);
    const owner = object(metadata?.applicability);
    const capture = object(fact.source_capture)?.digest;
    if (
      !metadata ||
      !owner ||
      !['exact', 'structurally_supported'].includes(String(fact.qualification_state)) ||
      (owner.kind === 'exact_product'
        ? owner.value !== record.model
        : !['exact_mpn_or_sku', 'exact_sku'].includes(String(owner.kind)) ||
          !record.part_number ||
          owner.value !== record.part_number) ||
      typeof capture !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(capture) ||
      sourceId !== `production-source.${capture.slice(7, 31)}` ||
      metadata.source_wording !== evidence.statement ||
      metadata.revision_context !== undefined ||
      metadata.duration !== undefined ||
      metadata.temperature_context !== undefined ||
      metadata.derivation !== undefined ||
      metadata.derived_value !== undefined ||
      fact.human_source !== undefined ||
      !Array.isArray(fact.evidence) ||
      !fact.evidence
        .map(object)
        .some(
          (row) =>
            row?.role === 'value' &&
            row.locator &&
            serializePassportValue(row.locator) === evidence.locator,
        ) ||
      fact.evidence.some((row: unknown) => !isSupportingContext(row, fact, allowContext)) ||
      (metadata.conditions !== undefined &&
        (!Array.isArray(metadata.conditions) || !metadata.conditions.every(allowContext))) ||
      (metadata.alternative_interpretations !== undefined &&
        (!Array.isArray(metadata.alternative_interpretations) ||
          metadata.alternative_interpretations.length)) ||
      !evidence.conditions.every(allowContext) ||
      typeof metadata.source_label !== 'string' ||
      (metadata.source_unit !== undefined && typeof metadata.source_unit !== 'string')
    )
      return;
    observations.push({
      label: metadata.source_label.trim().replace(/\s+/g, ' '),
      raw: metadata.raw_value,
      ...(metadata.source_unit ? { unit: metadata.source_unit } : {}),
    });
  }
  return observations;
}

// This check replays persisted qualification context without importing the
// ingestion package into the engineering core. Ambiguous scope withholds use.
function isSupportingContext(
  value: unknown,
  fact: Record<string, unknown>,
  allowContext: (value: unknown) => boolean,
) {
  const row = object(value);
  if (!row) return false;
  if (['value', 'subject', 'applicability', 'label'].includes(String(row.role))) {
    const capture = object(fact.source_capture);
    const reference = object(row.source_reference);
    return (
      !!reference &&
      !!capture &&
      reference.kind === capture.kind &&
      reference.digest === capture.digest
    );
  }
  const context = object(row.context);
  if (!context) return row.role === 'qualifier' && allowContext(row.text);
  if (
    context.policy_version !== 'qualified-context.v1' ||
    context.producer_revision !== 2 ||
    ![
      'profile-qualified-evidence',
      'document-qualification',
      'model-column-qualification',
    ].includes(String(context.producer))
  )
    return false;
  if (context.kind === 'source_semantic') return allowContext(row.text);
  const reference = object(row.source_reference);
  return (
    row.role === 'context' &&
    context.kind === 'qualification_provenance' &&
    !!reference &&
    [object(fact.document_extraction), object(fact.source_capture)].some(
      (owner) => owner?.kind === reference.kind && owner?.digest === reference.digest,
    )
  );
}
