import { distributionBinding } from './publication-distribution.js';
import {
  PDF_EDITION_PUBLISHER,
  readPdfEditionIssuer,
  readPdfPublisherEvidence,
} from './pdf-publisher-evidence.js';
import { createHash } from 'node:crypto';
import {
  parseSourceGroundedDraft,
  type SourceGroundedDraft,
} from '@expedition/engineering-core/source-grounded-draft';
import { artifactDigest } from './production-contracts.js';
import {
  hasPublicationResolution,
  PUBLICATION_AUTHORITY,
  preparedPublicationEvidence,
  publicationFor,
  resolvePublications,
} from './publication-resolution.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import {
  authoredSourceInventory,
  authoredScopeBasis,
  reconcileAuthoredSourceInventory,
  type AuthoredSourceCoverage,
  type AuthoredScopeBasis,
} from './authored-source-inventory.js';

export interface AuthoredSourceProof {
  source_id: string;
  locator: string;
  context_digest: string;
  start_byte: number;
  end_byte: number;
}
export interface AuthoredDraftProposal {
  version: 'authored-draft-proposal.v1';
  draft: SourceGroundedDraft;
  proofs: AuthoredSourceProof[];
  source_coverage?: AuthoredSourceCoverage;
}
export interface AuthoredDraftImport {
  version: 'authored-draft-import.v1' | 'authored-draft-import.v2';
  proposal: AuthoredDraftProposal;
  proposal_digest: string;
  preparation_digest: string;
  base_job_version: string;
  recorded_at: string;
  authority: 'codex_prepared_unreviewed';
  /** Owned private snapshots keep history replayable after source/semantic recovery. */
  supporting_preparations: ProductionIngestWorkflowResult[];
  source_inventory_digest?: string;
  source_inventory_basis?: AuthoredScopeBasis;
  source_comparisons?: AuthoredScopeComparison[];
}
/** A comparison carries source assertions and their provenance. Review events,
 * product authority and verification are owned by the original job. */
export interface AuthoredScopeComparison {
  job_id: string;
  job_version: string;
  proposal_digest: string;
  draft_digest: string;
  draft: SourceGroundedDraft;
}
const closed = (raw: unknown, keys: string[]) => {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !keys.includes(k))
  )
    throw Error('Invalid authored proposal member');
};
const bytesDigest = (bytes: Uint8Array) =>
  'sha256:' + createHash('sha256').update(bytes).digest('hex');

/** Reopen the exact private capture for display and on each new decision.
 * A matching URL or a second retrieval of the same publication does not
 * establish which bytes the reviewer inspected. Keep bodies out of job DTOs. */
export function retainedAuthoredSource(entry: AuthoredDraftImport, sourceId: string) {
  const source = entry.proposal.draft.sources.find((s) => s.id === sourceId);
  if (!source || artifactDigest(entry.proposal) !== entry.proposal_digest) return;
  for (const prep of entry.supporting_preparations) {
    const capture = [
      prep.acquisition.seed_capture,
      ...prep.acquisition.candidates.flatMap((candidate) =>
        candidate.capture ? [candidate.capture] : [],
      ),
    ].find(
      ({ artifact }) =>
        artifact.content_digest === source.content_digest &&
        artifact.final_uri === source.url &&
        artifact.retrieved_at === source.retrieved_at,
    );
    if (!capture) continue;
    if (
      !capture.source ||
      !capture.artifact.snapshot ||
      capture.disposition !== 'authoritative' ||
      capture.artifact.retention_status !== 'retained' ||
      bytesDigest(capture.source.body.bytes) !== source.content_digest
    )
      return;
    return { source, prep, capture: artifactDigest(capture.artifact), body: capture.source };
  }
}

/** Bind proposals to original acquisition bytes, even when zero facts were
 * extracted. A byte hash proves source/context identity, not the correctness of
 * the author's model-column interpretation. Whole PDF context is intentionally
 * permitted: human review uses its page/table locator, not an invented excerpt.
 * Source accessibility does not imply redistribution; proposal contains no body. */
export function validateAuthoredDraftProposal(
  raw: unknown,
  preparation: ProductionIngestWorkflowResult,
  supporting: readonly ProductionIngestWorkflowResult[] = [],
  purpose?: 'inspection',
): AuthoredDraftProposal {
  closed(raw, ['version', 'draft', 'proofs', 'source_coverage']);
  const p = raw as AuthoredDraftProposal;
  if (p.version !== 'authored-draft-proposal.v1' || !Array.isArray(p.proofs))
    throw Error('Unsupported authored proposal');
  const draft = parseSourceGroundedDraft(p.draft);
  if (purpose !== 'inspection' && draft.sources.some((s) => s.publication_pending))
    throw Error('Resolve publication authority before import');
  if (
    draft.product.model !== preparation.intake.product_model ||
    draft.product.manufacturer !== preparation.intake.manufacturer ||
    (preparation.intake.manufacturer_part_number !== undefined &&
      draft.product.manufacturer_part_number !== preparation.intake.manufacturer_part_number)
  )
    throw Error('Foreign authored product identity');
  const preparations = [preparation, ...supporting];
  if (
    preparations.some(
      (p) =>
        p.intake.manufacturer !== draft.product.manufacturer ||
        p.intake.product_model !== draft.product.model,
    )
  )
    throw Error('Foreign supporting source job');
  const acquired = (p: ProductionIngestWorkflowResult) => [
    p.acquisition.seed_capture,
    ...p.acquisition.candidates.flatMap((c) => (c.capture ? [c.capture] : [])),
  ];
  const captures = preparations.flatMap(acquired);
  const sourceBytes = new Map<string, Uint8Array>();
  // Review is an independent trust boundary. Rebuild once from the input
  // documents, never accept a publisher or revision changed on a bridge.
  const publications = preparations.flatMap((prep) => {
    if (prep.status !== 'review_ready' || !hasPublicationResolution(prep.preparation_revision))
      return [];
    const resolved = resolvePublications(prep);
    if (artifactDigest(resolved) !== artifactDigest(preparedPublicationEvidence(prep)))
      throw Error('Publication evidence differs from the retained acquisition');
    return [{ prep, resolved }];
  });
  for (const s of draft.sources) {
    const c = captures.find(
      (c) =>
        c.artifact.content_digest === s.content_digest &&
        c.artifact.final_uri === s.url &&
        c.artifact.retrieved_at === s.retrieved_at,
    );
    if (
      !c?.source?.body.bytes ||
      c.disposition !== 'authoritative' ||
      c.artifact.retention_status !== 'retained' ||
      !c.artifact.snapshot ||
      bytesDigest(c.source.body.bytes) !== s.content_digest
    )
      throw Error('Missing original retained source bytes/identity');
    // Check the actual preparation, independently of the draft's optional
    // binding. Removing it and relabelling an issuer as the manufacturer
    // must not discard a v21 printed edition or an exact third-party issuer.
    const captureDigest = artifactDigest(c.artifact);
    let resolvedBinding = false;
    let pendingMatched = false;
    let distributionMatched = false;
    const attested = c.artifact.source_provenance?.manufacturer_distribution !== undefined;
    if (
      attested &&
      preparations.some(
        (prep) =>
          acquired(prep).some((item) => artifactDigest(item.artifact) === captureDigest) &&
          (prep.status !== 'review_ready' ||
            prep.preparation_revision !== PUBLICATION_AUTHORITY ||
            !prep.captures.some((item) => artifactDigest(item) === captureDigest)),
      )
    )
      throw Error('Missing exact distribution authority for the retained source.');
    for (const { prep, resolved } of publications) {
      if (!prep.captures.some((capture) => artifactDigest(capture) === captureDigest)) continue;
      // A visible page and its structured product table can have the same
      // capture and different extraction digests. Bind the source through
      // the cited fact, never the first extraction in array order.
      const candidates = resolved.filter((item) => item.capture_digest === captureDigest);
      const proof = s.issuer_binding ?? s.site_label_binding;
      const anchor =
        proof && prep.qualified_facts.find((f) => artifactDigest(f) === proof.fact_digest);
      // A reviewed distributor may support a structured HTML extraction
      // alongside the visible page. Bind the exact extraction already named
      // in the source receipt. Never accept the first matching URL alone.
      const row = anchor
        ? publicationFor(anchor, candidates)
        : s.distribution_binding
          ? candidates.find(
              (item) => artifactDigest(item) === s.distribution_binding?.publication_digest,
            )
          : candidates[0];
      if (
        (anchor || s.distribution_binding || s.publication_pending) &&
        candidates.some(
          (c) =>
            c.publisher !== row?.publisher ||
            c.edition !== row?.edition ||
            c.content_digest !== row?.content_digest,
        )
      )
        throw Error('Competing publication evidence for one capture');
      const expected = distributionBinding(row, prep.intake.manufacturer);
      // Each corroborating preparation must establish its own mandate.
      // Matching an earlier receipt cannot authorize another acquisition.
      const current = !!(
        expected &&
        s.distribution_binding &&
        prep.preparation_revision === PUBLICATION_AUTHORITY &&
        prep.acquisition.artifact &&
        artifactDigest(prep.acquisition.artifact) === expected.acquisition_digest &&
        artifactDigest(expected) === artifactDigest(s.distribution_binding)
      );
      if (current) distributionMatched = true;
      if (
        s.publication_pending &&
        purpose === 'inspection' &&
        row &&
        !row.publisher &&
        row.publication_authority?.editorial === 'absent' &&
        ['absent', 'supported'].includes(row.publication_authority.edition) &&
        row.model === s.model &&
        row.content_digest === s.content_digest &&
        row.uri === s.url &&
        (row.edition ?? null) === s.document_revision
      ) {
        pendingMatched = true;
        continue;
      }
      if (
        !row?.publisher ||
        (expected && !current) ||
        !!s.distribution_binding !== !!expected ||
        (!!expected &&
          !!s.issuer_binding !== !!(row.issuer && row.publisher !== prep.intake.manufacturer)) ||
        row.publisher !== s.publisher ||
        row.model !== s.model ||
        row.content_digest !== s.content_digest ||
        row.uri !== s.url ||
        (row.edition ?? null) !== s.document_revision ||
        (row.publisher !== prep.intake.manufacturer &&
          !s.issuer_binding &&
          !s.site_label_binding &&
          !current) ||
        (row.basis === 'source_declared_site_name') !== !!s.site_label_binding ||
        (s.issuer_binding && s.site_label_binding)
      )
        throw Error('Draft conflicts with retained publication issuer or edition');
      if (s.issuer_binding || s.site_label_binding) {
        const binding = s.issuer_binding ?? s.site_label_binding!;
        if (
          s.site_label_binding &&
          (!row.evidence.some(
            (e) =>
              e.role === 'product_brand' &&
              e.text === s.publisher &&
              e.locator === s.site_label_binding!.brand_locator,
          ) ||
            !row.evidence.some(
              (e) =>
                e.role === 'sku' &&
                e.text === (prep.intake.manufacturer_part_number ?? prep.intake.product_model) &&
                e.locator === s.site_label_binding!.sku_locator,
            ))
        )
          throw Error('Missing exact publishing-site, brand and variant evidence');
        if (
          binding.manufacturer !== prep.intake.manufacturer ||
          binding.publisher_locator !== row.publisher_locator ||
          !prep.qualified_facts.some(
            (f) => artifactDigest(f) === binding.fact_digest && publicationFor(f, resolved) === row,
          ) ||
          !prep.bridge.sources.some(
            (source) =>
              source.content_hash === s.content_digest &&
              source.uri === s.url &&
              source.publisher === s.publisher &&
              (source.document_revision ?? null) === s.document_revision,
          )
        )
          throw Error('Missing exact publication issuer proof for this product and edition');
        resolvedBinding = true;
      }
    }
    for (const prep of preparations) {
      if (
        prep.status !== 'review_ready' ||
        prep.preparation_revision !== 'engineering-ingestion-contract.v21'
      )
        continue;
      for (const fact of prep.qualified_facts) {
        if (
          fact.source_capture.digest !== captureDigest ||
          !fact.evidence?.some((e) => e.note === PDF_EDITION_PUBLISHER)
        )
          continue;
        const edition = readPdfEditionIssuer(fact, prep.intake.manufacturer, s.url);
        if (
          !edition ||
          edition.model !== s.model ||
          edition.publisher !== s.publisher ||
          edition.edition !== s.document_revision ||
          (edition.publisher !== prep.intake.manufacturer && !s.issuer_binding)
        )
          throw Error('Draft conflicts with retained publication issuer or edition');
      }
    }
    // A distinct printed issuer cannot be authorized by changing a name in
    // a draft. Replay the actual issuer proof on this capture, target and edition.
    // Check the original capture even if the optional draft member and
    // publication index were both stripped or a historical selector was
    // substituted. A historical acquisition never had a v24 mandate.
    if (s.publication_pending && !pendingMatched)
      throw Error('Missing publication inspection binding');
    if ((attested || s.distribution_binding) && !distributionMatched)
      throw Error('Missing exact distribution authority for the retained source.');
    if (s.site_label_binding && !resolvedBinding)
      throw Error('Missing capture-specific site label evidence');
    if (s.issuer_binding && !resolvedBinding) {
      const binding = s.issuer_binding;
      const matches = preparations.some(
        (prep) =>
          prep.status === 'review_ready' &&
          prep.qualified_facts.some((fact) => {
            if (
              artifactDigest(fact) !== binding.fact_digest ||
              fact.source_capture.digest !== captureDigest ||
              !fact.evidence?.some(
                (e) =>
                  e.note?.startsWith('pdf-publisher-') &&
                  e.locator?.path === binding.publisher_locator &&
                  e.text?.includes(s.publisher),
              )
            )
              return false;
            const v21 = prep.preparation_revision === 'engineering-ingestion-contract.v21';
            const edition = v21
              ? readPdfEditionIssuer(fact, prep.intake.manufacturer, s.url)
              : undefined;
            return (
              readPdfPublisherEvidence(fact, prep.intake.manufacturer, s.url, true, v21) ===
                s.publisher &&
              (!edition || edition.model === s.model) &&
              s.document_revision === (c.artifact.document_revision ?? edition?.edition ?? null) &&
              prep.bridge.sources.some(
                (source) =>
                  source.content_hash === s.content_digest &&
                  source.uri === s.url &&
                  source.publisher === s.publisher,
              )
            );
          }),
      );
      if (!matches)
        throw Error('Missing exact publication issuer proof for this product and edition');
    }
    sourceBytes.set(s.id, c.source.body.bytes);
  }
  const proofIds = new Set<string>();
  // Repeated whole-document locators share byte identity, not semantic meaning.
  // Cache byte-region hashes only within this validation call; no mutable global
  // state or cross-source reuse can turn a changed body into an accepted proof.
  const regions = new Map<string, string>();
  for (const proof of p.proofs) {
    closed(proof, ['source_id', 'locator', 'context_digest', 'start_byte', 'end_byte']);
    const bytes = sourceBytes.get(proof.source_id);
    const id = JSON.stringify([proof.source_id, proof.locator, proof.context_digest]);
    // Direct-authoring context is the complete retained document. Page/column
    // locators navigate that context; they never license a field-only crop.
    if (proofIds.has(id) || !bytes || proof.start_byte !== 0 || proof.end_byte !== bytes.length)
      throw Error('Foreign, cropped or tampered source context proof');
    const region = JSON.stringify([proof.source_id, proof.start_byte, proof.end_byte]);
    const digest =
      regions.get(region) ?? bytesDigest(bytes.subarray(proof.start_byte, proof.end_byte));
    regions.set(region, digest);
    if (digest !== proof.context_digest)
      throw Error('Foreign, cropped or tampered source context proof');
    proofIds.add(id);
  }
  if (
    draft.facts.some(
      (f) => !proofIds.has(JSON.stringify([f.source_id, f.locator, f.context_digest])),
    )
  )
    throw Error('Missing authored fact proof');
  if (
    p.proofs.some(
      (proof) =>
        !draft.facts.some(
          (f) =>
            f.source_id === proof.source_id &&
            f.locator === proof.locator &&
            f.context_digest === proof.context_digest,
        ),
    )
  )
    throw Error('Unused source proof');
  return JSON.parse(JSON.stringify({ ...p, draft })) as AuthoredDraftProposal;
}

export function authoredDraftCoverage(
  proposal: AuthoredDraftProposal,
  preparation: ProductionIngestWorkflowResult,
  supporting: readonly ProductionIngestWorkflowResult[],
  prior: readonly AuthoredDraftImport[] = [],
  basis?: AuthoredScopeBasis,
  comparisons: readonly AuthoredScopeComparison[] = [],
) {
  return reconcileAuthoredSourceInventory(
    authoredSourceInventory(
      [preparation, ...supporting],
      [...prior.map((entry) => entry.proposal.draft), ...comparisons.map(({ draft }) => draft)],
      basis,
    ),
    proposal.draft,
    proposal.source_coverage,
  );
}

export function validateAuthoredImports(
  imports: readonly AuthoredDraftImport[],
  preparations: readonly ProductionIngestWorkflowResult[],
) {
  if (
    !Array.isArray(imports) ||
    new Set(imports.map((i) => i.proposal_digest)).size !== imports.length
  )
    throw Error('Duplicate/invalid authored history');
  for (const [index, i] of imports.entries()) {
    closed(i, [
      'version',
      'proposal',
      'proposal_digest',
      'preparation_digest',
      'base_job_version',
      'recorded_at',
      'authority',
      'supporting_preparations',
      'source_inventory_digest',
      'source_inventory_basis',
      'source_comparisons',
    ]);
    if (!Array.isArray(i.supporting_preparations))
      throw Error('Missing owned source preparation snapshots');
    const p = [...preparations, ...i.supporting_preparations].find(
      (p) => artifactDigest(p) === i.preparation_digest,
    );
    if (
      !p ||
      !/^[a-f0-9]{64}$/.test(i.base_job_version) ||
      !['authored-draft-import.v1', 'authored-draft-import.v2'].includes(i.version) ||
      i.authority !== 'codex_prepared_unreviewed' ||
      !Number.isFinite(Date.parse(i.recorded_at)) ||
      artifactDigest(validateAuthoredDraftProposal(i.proposal, p, i.supporting_preparations)) !==
        i.proposal_digest
    )
      throw Error('Invalid authored history binding');
    if (i.version === 'authored-draft-import.v2') {
      const knownBasis =
        i.source_inventory_basis === 'review-scope-continuity.v1' ||
        i.source_inventory_basis === authoredScopeBasis;
      if (
        (i.source_inventory_basis !== undefined && !knownBasis) ||
        (i.source_comparisons !== undefined &&
          (!knownBasis ||
            !Array.isArray(i.source_comparisons) ||
            i.source_comparisons.some((comparison: AuthoredScopeComparison) => {
              closed(comparison, [
                'job_id',
                'job_version',
                'proposal_digest',
                'draft_digest',
                'draft',
              ]);
              const { product } = parseSourceGroundedDraft(comparison.draft);
              const current = i.proposal.draft.product;
              return (
                !comparison.job_id ||
                !/^[a-f0-9]{64}$/.test(comparison.job_version) ||
                !/^sha256:[a-f0-9]{64}$/.test(comparison.proposal_digest) ||
                artifactDigest(comparison.draft) !== comparison.draft_digest ||
                product.id !== current.id ||
                product.model !== current.model ||
                product.manufacturer !== current.manufacturer ||
                product.manufacturer_part_number !== current.manufacturer_part_number ||
                product.hardware_revision !== current.hardware_revision
              );
            })))
      )
        throw Error('Invalid authored source comparison');
      const coverage = authoredDraftCoverage(
        i.proposal,
        p,
        i.supporting_preparations,
        imports.slice(0, index),
        i.source_inventory_basis,
        i.source_comparisons,
      );
      if (
        coverage.digest !== i.source_inventory_digest ||
        (i.proposal.draft.product.role_proposal && coverage.missing.length)
      )
        throw Error('Authored draft no longer reconciles its retained source inventory');
    } else if (
      i.source_inventory_digest !== undefined ||
      i.source_inventory_basis !== undefined ||
      i.source_comparisons !== undefined
    )
      throw Error('Unexpected historical inventory');
  }
}
