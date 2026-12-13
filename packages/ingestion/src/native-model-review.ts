import { createHash } from 'node:crypto';
import { parse } from 'parse5';
import { nativeModelGridObservations } from './native-model-grid.js';
import { DEFAULT_DOCUMENT_EXTRACTION_LIMITS } from './document-extraction.js';
import { qualifiedContext } from './qualified-context.js';
import {
  artifactDigest,
  artifactReference,
  buildDocumentExtractionArtifact,
  buildQualifiedFactArtifact,
  type DocumentExtractionArtifact,
  type ProductIntake,
  type SourceCaptureArtifact,
  type SourceAcquisitionArtifact,
  type QualifiedFactEvidence,
} from './production-contracts.js';
import type { CapturedSource } from './capture-types.js';
import type { SourceOwnedSpecification } from './source-owned-specification.js';
import { parseContextualMeasurement } from './qualified-values.js';

/** Native HTML spans assert source column membership; they do not assert tracker
 * grouping, hardware revision or engineering meaning. This independently versioned
 * review adapter retains the complete table and source document alongside each
 * selected row. It never repairs PDF geometry or aliases an intake to a header. */
export function prepareNativeModelReview(input: {
  source: CapturedSource;
  capture: SourceCaptureArtifact;
  acquisition: SourceAcquisitionArtifact;
  document: DocumentExtractionArtifact;
  intake: ProductIntake;
  qualifySupplyRange?: boolean;
}) {
  const { source, capture, acquisition, document, intake } = input;
  const captureRef = artifactReference('source_capture', capture);
  const acquisitionRef = artifactReference('source_acquisition', acquisition);
  if (
    !source.media_type?.includes('html') ||
    capture.disposition !== 'authoritative' ||
    acquisition.officiality !== 'official' ||
    acquisition.intake.digest !== artifactDigest(intake) ||
    document.source_capture.digest !== captureRef.digest ||
    document.source_acquisition.digest !== acquisitionRef.digest ||
    document.status !== 'extracted' ||
    document.diagnostics?.some((d) => /limit_reached|partial|snapshot/.test(d.code)) ||
    source.body.bytes.length > DEFAULT_DOCUMENT_EXTRACTION_LIMITS.max_input_bytes ||
    source.content_hash !== capture.content_digest ||
    `sha256:${createHash('sha256').update(source.body.bytes).digest('hex')}` !==
      capture.content_digest ||
    source.requested_uri !== capture.requested_uri ||
    source.final_uri !== capture.final_uri ||
    !(
      acquisition.seed_capture.digest === captureRef.digest ||
      acquisition.candidates.some(
        (c) =>
          c.capture?.digest === captureRef.digest &&
          c.officiality === 'official' &&
          c.capture_outcome === 'authoritative',
      )
    )
  )
    return undefined;
  let observations: ReturnType<typeof nativeModelGridObservations>;
  let orderCode: string | undefined;
  try {
    observations = nativeModelGridObservations(
      source.body.bytes,
      intake.product_model,
      undefined,
      input.qualifySupplyRange,
    );
  } catch {
    orderCode = intake.manufacturer_part_number;
    if (!orderCode) return undefined;
    try {
      observations = nativeModelGridObservations(
        source.body.bytes,
        intake.product_model,
        orderCode,
        input.qualifySupplyRange,
      );
    } catch {
      return undefined;
    }
  }
  if (!observations.length) return undefined;
  const sourceText = (n: unknown): string => {
    const node = n as { value?: string; childNodes?: unknown[]; tagName?: string };
    if (['script', 'style'].includes(node.tagName ?? '')) return '';
    return node.value ?? node.childNodes?.map(sourceText).join(' ') ?? '';
  };
  const table = source.body.bytes.subarray(
    observations[0].table_start_byte,
    observations[0].table_end_byte,
  );
  const containing = sourceText(parse(new TextDecoder('utf-8', { fatal: true }).decode(table)))
    .replace(/\s+/g, ' ')
    .trim();
  // The complete retained document remains available for all headings/outside
  // notes. Include these conservatively: no guessed backward footnote scope.
  const surrounding = document.blocks
    .filter((b) => b.kind !== 'table')
    .map((b) => b.content ?? '')
    .filter(Boolean);
  const context = [containing, ...surrounding].join('\n');
  if (
    observations.length * 2 > DEFAULT_DOCUMENT_EXTRACTION_LIMITS.max_items ||
    [context, ...observations.flatMap((o) => [o.label, o.value])].some(
      (s) => s.length > DEFAULT_DOCUMENT_EXTRACTION_LIMITS.max_text_length,
    )
  )
    return undefined;
  const compact = (text: string) => text.replace(/\s+/g, '');
  const sourceTables = document.blocks.filter(
    (b) =>
      b.kind === 'table' &&
      b.cells?.some(
        (c) =>
          c.row === 1 &&
          c.kind === 'header' &&
          (input.qualifySupplyRange
            ? compact(c.value) === compact(observations[0].model_literal)
            : c.value.trim() === observations[0].model_literal),
      ),
  );
  const specification = sourceTables.length === 1 ? sourceTables[0] : undefined;
  const markers = (text: string) =>
    [...text.matchAll(/\(([1-9]\d*)\)|\[([1-9]\d*)\]/g)].map((m) => m[1] ?? m[2]);
  const isolatedSupplyRow = (record: SourceOwnedSpecification, row: number, column: number) => {
    const qualifiers = parseContextualMeasurement(
      'electrical.input_voltage_range_v',
      record.value,
    )?.qualifiers;
    if (
      !input.qualifySupplyRange ||
      !specification?.locator.path ||
      !/^supply voltage$/i.test(record.label) ||
      !qualifiers ||
      !('electrical_domain' in qualifiers) ||
      qualifiers.electrical_domain !== 'dc'
    )
      return false;
    const tablePath = specification.locator.path;
    const sectionPath = tablePath.replace(/\/div\[\d+\]\/table\[\d+\]$/, '');
    if (sectionPath === tablePath) return false;
    const cells = specification.cells ?? [];
    const labelCell = cells.find((cell) => cell.row === row && cell.column === 1);
    const valueCell = cells.find((cell) => cell.row === row && cell.column === column);
    if (
      labelCell?.value !== record.label ||
      valueCell?.value !== record.value ||
      [labelCell, valueCell].some((cell) =>
        cell.inline_segments?.some((segment) => segment.kind !== 'text'),
      )
    )
      return false;
    const headerMarkers = cells
      .filter((cell) => cell.row === 1)
      .flatMap((cell) => markers(cell.value));
    const otherMarkers = cells
      .filter((cell) => cell.row !== 1 && cell.row !== row)
      .flatMap((cell) => markers(cell.value));
    const paragraphs = document.blocks.filter(
      (block) => block.locator.path?.startsWith(`${sectionPath}/p[`) && block.content?.trim(),
    );
    // A marked note attached to a different row keeps that row's condition.
    // Only a closed navigation sentence can clear a header-level note. Free
    // prose or a note without an explicit row/header link blocks normalization.
    const linkedNotes = new Set<string>();
    for (const paragraph of paragraphs) {
      const note = /^\s*\(([1-9]\d*)\)\s+(.+)$/.exec(paragraph.content!);
      if (!note || linkedNotes.has(note[1])) return false;
      linkedNotes.add(note[1]);
      if (headerMarkers.includes(note[1])) {
        if (
          !/^For more (?:detailed )?information about [\w /-]+, please (?:visit|see) the [\w /-]+\s*\.$/i.test(
            note[2],
          )
        )
          return false;
      } else if (!otherMarkers.includes(note[1])) return false;
    }
    return headerMarkers.every((marker) => linkedNotes.has(marker));
  };
  const records: SourceOwnedSpecification[] = observations.map((o) => ({
    version: 'source-owned-specification.v1',
    label: o.label,
    value: o.value,
    statement: `${o.label} ${o.value}`,
    identity: orderCode ?? o.model_literal,
    identity_kind: orderCode ? 'exact_mpn_or_sku' : 'exact_product',
    label_locator: `utf8:${o.label_start_byte}:${o.label_end_byte}`,
    // Bridge native byte ownership to the ordinary extractor's already retained
    // DOM coordinates. Row and DOM-cell ordinal come from the source tree, not
    // matching labels/values or an oracle; ambiguity retains the byte locator.
    value_locator:
      sourceTables.length === 1
        ? (sourceTables[0].cells?.find(
            (c) => c.row === o.source_row && c.column === o.value_dom_column && c.value === o.value,
          )?.source_location.path ?? `utf8:${o.start_byte}:${o.end_byte}`)
        : `utf8:${o.start_byte}:${o.end_byte}`,
    value_byte_locator: `utf8:${o.start_byte}:${o.end_byte}`,
    identity_locator: `utf8:${o.model_start_byte}:${o.model_end_byte}`,
    containing_context: context,
    unresolved_context: [],
  }));
  // JSON escaping and locator metadata count toward the same per-block text cap.
  if (
    records.some(
      (r) => JSON.stringify(r).length > DEFAULT_DOCUMENT_EXTRACTION_LIMITS.max_text_length,
    )
  )
    return undefined;
  const supplemental = buildDocumentExtractionArtifact(
    {
      source,
      status: 'extracted',
      warnings: [],
      extractor: 'native-model-review',
      extractor_version: input.qualifySupplyRange ? '3.0.0' : orderCode ? '2.0.0' : '1.0.0',
      blocks: records.map((r) => ({
        id: `native-model-row.${artifactDigest(r).slice(7, 31)}`,
        kind: 'structured',
        text: JSON.stringify(r),
        locator: { fragment: r.value_locator, path: r.value_locator },
        source_location: { kind: 'html', path: r.value_locator },
      })),
    },
    captureRef,
    {
      source_acquisition: acquisitionRef,
      acquisition_candidate_id: document.acquisition_candidate_id,
    },
  );
  const documentRef = artifactReference('document_extraction', supplemental);
  const evidence = (
    role: QualifiedFactEvidence['role'],
    text: string,
    path: string,
    cell?: { row: number; column: number },
  ): QualifiedFactEvidence => ({
    role,
    text,
    locator: { kind: 'html', path, ...cell },
    source_reference: captureRef,
    ...(role === 'qualifier'
      ? { context: qualifiedContext('source_semantic', 'document-qualification') }
      : {}),
  });
  const facts = records.map((r, index) => {
    const observation = observations[index];
    const row = observation.source_row;
    const supply = isolatedSupplyRow(r, row, observation.value_dom_column);
    return buildQualifiedFactArtifact({
      source_capture: captureRef,
      source_acquisition: acquisitionRef,
      document_extraction: documentRef,
      acquisition_candidate_id: document.acquisition_candidate_id,
      metadata: {
        source_label: r.label,
        source_wording: r.label,
        raw_value: r.value,
        raw_identifier: r.identity,
        applicability: {
          kind: r.identity_kind,
          value: r.identity,
          reason: orderCode
            ? 'native-model-review.v2: model and exact order code in source header; full context retained, hardware applicability and semantic interpretation require review'
            : 'native-model-review.v1: literal exact header and source-declared HTML spans; full context retained, retail MPN/revision and semantic interpretation unresolved',
        },
        ...(supply ? {} : { conditions: [r.containing_context] }),
      },
      evidence: [
        evidence('subject', observations[0].model_literal, r.identity_locator),
        evidence('applicability', observations[0].model_literal, r.identity_locator),
        evidence(
          'label',
          r.label,
          r.label_locator,
          input.qualifySupplyRange ? { row, column: 1 } : undefined,
        ),
        evidence(
          'value',
          r.value,
          r.value_locator,
          input.qualifySupplyRange ? { row, column: observation.value_dom_column } : undefined,
        ),
        ...(observations[index].referenced_notes ?? []).map((note) =>
          evidence('qualifier', note.text, `utf8:${note.start_byte}:${note.end_byte}`),
        ),
        ...(supply
          ? []
          : [
              evidence(
                'qualifier',
                r.containing_context,
                `utf8-table:${observations[0].table_start_byte}:${observations[0].table_end_byte}`,
              ),
            ]),
      ],
      qualifier: 'native-model-review',
      qualifier_version: input.qualifySupplyRange ? '3.0.0' : orderCode ? '2.0.0' : '1.0.0',
      qualification_state: 'structurally_supported',
    });
  });
  return {
    document: supplemental,
    qualification: {
      outcome: 'qualified' as const,
      completeness: 'complete' as const,
      diagnostics: [],
      facts,
    },
  };
}
