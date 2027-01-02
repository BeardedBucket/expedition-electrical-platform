import { pdfPrintOptions } from './pdf-print.js';
import { createHash } from 'node:crypto';
import { parse } from 'parse5';
import { hiddenRuns } from './rendered-text.js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { DefaultTreeAdapterTypes } from 'parse5';
import {
  positionedPdfSpecifications,
  type PositionedPdfItem,
} from './pdf-positioned-specifications.js';
import { pdfVectorStructure } from './pdf-vector-structure.js';
import { pdfSourceLayout, type PdfLayoutItem } from './pdf-layout-structure.js';
import { referencePageText, REDACTED_PDF_RUN } from './pdf-geometry-encoding.js';
import type {
  CapturedSource,
  DiagnosticCode,
  DocumentItemKind,
  ExtractedBlock,
  ExtractedDocument,
  ExtractionDiagnostic,
  TableCellStructure,
} from './capture-types.js';
import { replaySourceCaptureSnapshot, type SnapshotStore } from './source-capture.js';
import {
  buildDocumentExtractionArtifact,
  artifactReference,
  type ArtifactReference,
  type DocumentExtractionArtifact,
  type DocumentExtractionArtifactOptions,
  type SourceCaptureArtifact,
} from './production-contracts.js';

type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type Document = DefaultTreeAdapterTypes.Document;
type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const BOILERPLATE_TAGS = new Set([
  'script',
  'style',
  'template',
  'noscript',
  'nav',
  'footer',
  'header',
  'aside',
  'menu',
]);

export interface DocumentExtractionLimits {
  readonly max_input_bytes?: number;
  readonly max_items?: number;
  readonly max_pages?: number;
  readonly max_table_cells?: number;
  /** Historical name: JavaScript string slicing/length measures UTF-16 code units. */
  readonly max_text_length?: number;
}

export interface PdfDocumentExtractionLimits extends DocumentExtractionLimits {
  /** Sum of retained block string lengths (UTF-16 code units), after per-block
   * truncation. Internal cleaned spaces count; no inter-block separators are added.
   * HTML ignores this PDF-only output budget.
   */
  readonly max_total_text_code_units?: number;
  /** Production replay opts in by preparation revision. */
  readonly retain_partial_structure?: boolean;
  /** Current preparation only. Prioritize complete pages with a literal
   * model axis, including numbered specifications chapters in long manuals. */
  readonly prioritize_rating_tables?: boolean;
  /** Explicit catalogue mode. Retain only complete pages with this exact
   * order cell. The scan has a separate work bound from retained blocks. */
  readonly order_page_key?: string;
  readonly retain_publication_text?: boolean;
}

export const DEFAULT_DOCUMENT_EXTRACTION_LIMITS: Required<DocumentExtractionLimits> = {
  max_input_bytes: 8 * 1024 * 1024,
  max_items: 10_000,
  max_pages: 1_000,
  max_table_cells: 50_000,
  max_text_length: 100_000,
};

// Parser input is independent of transport policy, intentionally aligned today.
export const DEFAULT_PDF_EXTRACTION_MAX_INPUT_BYTES = 32_000_000;

// Extraction-owned conservative output bounds, independent of HTML's structural
// item cap. The measured 260-page technical PDF yielded 12,886 blocks / 500,972
// code units / 4.33 MB JSON; these round budgets give roughly fourfold headroom.
// Count bounds metadata overhead; total text prevents count * per-block expansion.
// Neither is a PDF.js RAM/CPU or serialized-byte quota. See docs/ARCHITECTURE.md.
// No numeric rationale was recovered for the historical shared 10,000 PDF cap.
export const DEFAULT_PDF_EXTRACTION_MAX_ITEMS = 50_000;
export const DEFAULT_PDF_EXTRACTION_MAX_TOTAL_TEXT_CODE_UNITS = 2_000_000;

const pdfSupplementCost = (block: ExtractedBlock) => {
  const geometry =
    block.kind === 'structured'
      ? (JSON.parse(block.text) as { items: unknown[]; rules: unknown[] })
      : undefined;
  return {
    cells:
      (geometry ? geometry.items.length + geometry.rules.length : 0) + (block.cells?.length ?? 0),
    text:
      block.text.length +
      (block.cells ?? []).reduce((sum, cell) => sum + cell.label.length + cell.value.length, 0),
  };
};

// Heading evidence only orders admission under pressure. It does not establish
// document or model ownership. The rest of each selected page must fit in the
// same existing budgets and the complete text stream always has first claim.
const specificationHeading =
  /^(?:(?:electrical|environmental|mechanical|general|technical) )?specifications?(?: summary)?$|^(?:technical data|electrical characteristics)$/i;

function boundedPdfSupplements(
  tables: readonly ExtractedBlock[],
  raw: readonly ExtractedBlock[],
  available: { items: number; cells: number; text: number },
  prioritizeRatings = false,
) {
  const pages = new Map<number, ExtractedBlock[]>();
  for (const table of tables) {
    const page = table.locator.page!;
    const group = pages.get(page) ?? [];
    group.push(table);
    pages.set(page, group);
  }
  const specificationPages = new Set(
    raw.filter((block) => specificationHeading.test(block.text)).map((block) => block.locator.page),
  );
  // Read order often puts the specification matrix after installation
  // chapters. A heading only changes which whole supplements fit. It never
  // establishes ownership and cannot clear the partial-context guard.
  const axes = new Set(
    prioritizeRatings
      ? raw
          .filter((block) =>
            /^(?:models?(?: no\.?| number)?|versions?)\s*:?$|^(?:section|chapter)\s+\d+(?:\.\d+)*\s*[|:\u2013-]\s*(?:technical )?specifications?$/i.test(
              block.text,
            ),
          )
          .map((block) => block.locator.page)
      : [],
  );
  const byPriority = [...pages].sort(
    ([left], [right]) =>
      Number(axes.has(right)) - Number(axes.has(left)) ||
      Number(specificationPages.has(right)) - Number(specificationPages.has(left)) ||
      left - right,
  );
  const retained = new Set<ExtractedBlock>();
  for (const [, group] of byPriority) {
    let cells = 0;
    let text = 0;
    for (const block of group) {
      const cost = pdfSupplementCost(block);
      cells += cost.cells;
      text += cost.text;
    }
    const items = group.length + cells;
    if (items > available.items || cells > available.cells || text > available.text) continue;
    available.items -= items;
    available.cells -= cells;
    available.text -= text;
    for (const block of group) retained.add(block);
  }
  // Selection priority has no effect on the original supplement order or the
  // page/item locators that source review uses to find the original text.
  return tables.filter((block) => retained.has(block));
}

export const extractPdfDocument = async (
  source: CapturedSource,
  suppliedLimits: PdfDocumentExtractionLimits = {},
): Promise<ExtractedDocument> => {
  const limits = {
    ...DEFAULT_DOCUMENT_EXTRACTION_LIMITS,
    max_input_bytes: DEFAULT_PDF_EXTRACTION_MAX_INPUT_BYTES,
    max_items: DEFAULT_PDF_EXTRACTION_MAX_ITEMS,
    max_total_text_code_units: DEFAULT_PDF_EXTRACTION_MAX_TOTAL_TEXT_CODE_UNITS,
    ...suppliedLimits,
  };
  if (source.body.bytes.byteLength > limits.max_input_bytes) {
    const diagnostic = toDiagnostic(
      'input_limit_reached',
      `PDF input exceeded the ${limits.max_input_bytes}-byte extraction limit.`,
    );
    const diagnostics = [diagnostic];
    return {
      source,
      status: 'partially_extracted',
      capability_state: deriveCapabilityState('partially_extracted', diagnostics),
      remediation_state: deriveRemediationState('partially_extracted', diagnostics),
      blocks: [],
      warnings: [toWarning(diagnostic)],
      diagnostics,
      extractor: 'pdfjs',
      extractor_version: '5.4.149',
    };
  }
  try {
    const loadingTask = pdfjs.getDocument({
      // PDF.js rejects Node Buffers and can transfer the supplied ArrayBuffer.
      // Buffer.slice() is a shared view, so both capture and file replay require
      // an owned plain Uint8Array to preserve the retained bytes and digest.
      data: new Uint8Array(source.body.bytes),
      isEvalSupported: false,
      useWorkerFetch: false,
      verbosity: 0,
    });
    // Preserve the original text geometry and replay selectors. Resolving a
    // substitute font changes PDF.js ascent/descent and can regroup the table.
    // Load a second view only for pages needing visible-ink verification.
    let painted: ReturnType<typeof pdfjs.getDocument> | undefined;
    const rendering = async (number: number) => {
      painted ??= pdfjs.getDocument({
        data: new Uint8Array(source.body.bytes),
        ...pdfPrintOptions,
      });
      const pdf = await painted.promise;
      return { pdf, page: await pdf.getPage(number) };
    };
    try {
      const pdf = await loadingTask.promise;
      const diagnostics: ExtractionDiagnostic[] = [
        toDiagnostic(
          'table_extraction_unsupported',
          'PDF table structure is not identified by the deterministic text extractor.',
        ),
      ];
      const blocks: ExtractedBlock[] = [];
      const positionedPages: PositionedPdfItem[][] = [];
      const vectorPages: ExtractedBlock[] = [];
      const layoutPages: ExtractedBlock[] = [];
      const pageLimit = Math.min(pdf.numPages, limits.max_pages);
      if (pdf.numPages > limits.max_pages) {
        diagnostics.push(
          toDiagnostic(
            'page_limit_reached',
            `PDF page count exceeded the ${limits.max_pages}-page extraction limit.`,
          ),
        );
      }
      let itemLimitReached = false;
      let textLimitReached = false;
      let totalTextLimitReached = false;
      let retainedTextCodeUnits = 0;
      const target = limits.order_page_key?.trim();
      // Reuse the bounded scan. Keep just the locator tuple and text for
      // attribution. Other pages never enter order or layout qualification.
      const imprint: [number, number, string][] | undefined =
        target && limits.retain_publication_text ? [] : undefined;
      let scanned = 0;
      // Permit the same text scan as the opt-in dense catalogue budget, but
      // never double retained items or decode graphics for discarded pages.
      // Charge all scanned text (including omitted pages) to the text cap.
      const scanLimit = Math.min(limits.max_items * 2, DEFAULT_PDF_EXTRACTION_MAX_ITEMS * 2);
      for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
        const start = blocks.length;
        const positionedItems: PositionedPdfItem[] = [];
        const layoutItems: PdfLayoutItem[] = [];
        const fontStyles: Record<string, { ascent: number; descent: number }> = {};
        // PDF.js font names include a process-wide document counter. Preserve
        // distinct source fonts and their metrics through page-local encounter
        // identities so repeated extraction produces identical evidence digests.
        const layoutFonts = new Map<string, string>();
        let geometryComplete = true;
        positionedPages.push(positionedItems);
        const page = await pdf.getPage(pageNumber);
        try {
          const reader = page.streamTextContent().getReader();
          let ordinal = 0;
          let complete = false;
          try {
            while (!itemLimitReached && !totalTextLimitReached) {
              const chunk = await reader.read();
              if (chunk.done) {
                complete = true;
                break;
              }
              Object.assign(fontStyles, chunk.value.styles);
              for (const item of chunk.value.items) {
                ordinal += 1;
                if (!('str' in item)) continue;
                const text = clean(item.str);
                if (!text) continue;
                if (blocks.length >= limits.max_items || (target && ++scanned > scanLimit)) {
                  itemLimitReached = true;
                  break;
                }
                const boundedText = text.slice(0, limits.max_text_length);
                // Admit complete mechanically bounded blocks only. Reject the first
                // crossing block before retaining it; preserve a deterministic source
                // prefix and let the existing finally owners cancel/clean all resources.
                if (retainedTextCodeUnits + boundedText.length > limits.max_total_text_code_units) {
                  totalTextLimitReached = true;
                  break;
                }
                if (boundedText.length !== text.length) textLimitReached = true;
                retainedTextCodeUnits += boundedText.length;
                imprint?.push([pageNumber, ordinal, boundedText]);
                const locator = {
                  kind: 'pdf' as const,
                  fragment: `pdf-page-${pageNumber}-item-${ordinal}`,
                  path: `/pdf/page/${pageNumber}/text/${ordinal}`,
                  page: pageNumber,
                  ordinal,
                };
                blocks.push({
                  id: stableId('text_block', locator.fragment, locator.path),
                  kind: 'text_block',
                  text: boundedText,
                  locator,
                  source_location: locator,
                });
                // Text extraction does not depend on usable geometry. Missing
                // placement disables only this page's supplementary structure.
                if (
                  !Array.isArray(item.transform) ||
                  item.transform.length !== 6 ||
                  !item.transform.every(Number.isFinite) ||
                  !Number.isFinite(item.width) ||
                  !Number.isFinite(item.height)
                ) {
                  geometryComplete = false;
                  continue;
                }
                positionedItems.push({
                  text: boundedText,
                  x: item.transform[4],
                  y: item.transform[5],
                  width: item.width,
                  height: item.height,
                  upright:
                    item.transform.every(Number.isFinite) &&
                    item.transform[0] > 0 &&
                    item.transform[1] === 0 &&
                    item.transform[2] === 0 &&
                    item.transform[3] > 0 &&
                    Number.isFinite(item.width) &&
                    item.width >= 0 &&
                    Number.isFinite(item.height) &&
                    item.height > 0,
                  location: locator,
                });
                const style = fontStyles[item.fontName];
                if (!layoutFonts.has(item.fontName))
                  layoutFonts.set(item.fontName, `page-font-${layoutFonts.size + 1}`);
                if (style && Number.isFinite(style.ascent) && Number.isFinite(style.descent))
                  layoutItems.push({
                    ...positionedItems.at(-1)!,
                    font: layoutFonts.get(item.fontName)!,
                    ascent: style.ascent,
                    descent: style.descent,
                  });
              }
            }
          } finally {
            try {
              // PDF.js requires an Error reason before marking its stream closed.
              if (!complete)
                await reader.cancel(new Error('PDF extraction stopped before stream end.'));
            } finally {
              reader.releaseLock();
            }
          }
          if (target && (!complete || !blocks.slice(start).some((b) => b.text === target))) {
            blocks.length = start;
            positionedItems.length = 0;
          } else if (
            geometryComplete &&
            complete &&
            !textLimitReached &&
            !itemLimitReached &&
            !totalTextLimitReached
          ) {
            // Operator decoding belongs to extraction. Qualification receives the
            // retained geometry and source item links, never a fresh PDF parse.
            try {
              const operators = await page.getOperatorList();
              const hidden = await hiddenRuns(
                () => rendering(pageNumber),
                operators.fnArray,
                positionedItems,
              );
              if (hidden.size) {
                // Preserve the source locator, ordinal and geometric slot.
                // Dropping a cell would shift a neighbour into its column.
                // The original text stays recoverable in the immutable PDF.
                const paths = new Set([...hidden].map((item) => item.location.path));
                const marker = REDACTED_PDF_RUN;
                for (let i = start; i < blocks.length; i++) {
                  const block = blocks[i]!;
                  if (!paths.has(block.locator.path)) continue;
                  blocks[i] = { ...block, text: marker.slice(0, block.text.length) };
                  if (imprint) imprint[imprint.length - blocks.length + i]![2] = blocks[i]!.text;
                }
                for (const list of [positionedItems, layoutItems]) {
                  for (const item of list)
                    if (paths.has(item.location.path))
                      Object.assign(item, { text: marker.slice(0, item.text.length) });
                }
                diagnostics.push(
                  toDiagnostic(
                    'unverified_rendering',
                    'Visible support unresolved for ' +
                      hidden.size +
                      ' runs on page ' +
                      pageNumber +
                      ' including ' +
                      [...paths].slice(0, 8).join(', ') +
                      '. Inspect the original for clipping, coverage or rendering failure.',
                  ),
                );
              }
              const structure = pdfVectorStructure(
                positionedItems,
                operators,
                pdfjs.OPS,
                limits.max_table_cells,
              );
              if (structure && structure.text.length <= limits.max_text_length)
                vectorPages.push(structure);
              if (layoutItems.length === positionedItems.length) {
                const layout = pdfSourceLayout(
                  layoutItems,
                  structure ? JSON.parse(structure.text).rules : [],
                );
                if (layout && layout.text.length <= limits.max_text_length)
                  layoutPages.push(layout);
              }
            } catch {
              // Supplemental graphics failure does not destroy an already complete
              // text stream. No vector ownership is asserted for this page.
              diagnostics.push(
                toDiagnostic(
                  'table_extraction_unsupported',
                  `PDF page ${pageNumber} graphics supplement could not be decoded; ordinary text remains retained without vector ownership.`,
                ),
              );
            }
          }
        } finally {
          page.cleanup();
        }
        if (!geometryComplete) positionedItems.length = 0;
        if (itemLimitReached || totalTextLimitReached) break;
      }
      if (target)
        diagnostics.push(
          toDiagnostic(
            'partial_table_extraction',
            'Order-page scan omits tables on unselected pages.',
          ),
          toDiagnostic(
            'order_pages_only',
            (imprint
              ? 'Technical rows limited to matching pages. Publication text scan: '
              : 'Exact order page selection. Only matching pages retained. Scanned ') +
              scanned +
              (imprint
                ? ' nonempty items.'
                : ' nonempty items. Other pages and their tables are outside this extraction.'),
          ),
        );
      if (itemLimitReached)
        diagnostics.push(
          toDiagnostic(
            'item_limit_reached',
            `PDF extraction exceeded the ${limits.max_items}-item extraction limit.`,
          ),
        );
      if (textLimitReached)
        diagnostics.push(
          toDiagnostic(
            'text_limit_reached',
            `One or more items exceeded the ${limits.max_text_length}-character limit.`,
          ),
        );
      if (totalTextLimitReached)
        diagnostics.push(
          toDiagnostic(
            'total_text_limit_reached',
            `PDF extraction exceeded the ${limits.max_total_text_code_units}-UTF-16-code-unit total retained-text limit.`,
          ),
        );
      // Supplemental structure shares the existing output budgets. Never scope
      // a truncated page; charge duplicated cell text and cell metadata as output.
      if (
        pdf.numPages <= limits.max_pages &&
        !itemLimitReached &&
        !textLimitReached &&
        !totalTextLimitReached
      ) {
        const tables = positionedPages
          .map(positionedPdfSpecifications)
          .filter((table): table is ExtractedBlock => table !== undefined);
        tables.push(...vectorPages, ...layoutPages);
        // Each duplicated geometry item and vector rule consumes a metadata item,
        // just as an HTML/PDF cell does. The JSON text consumes the text budget too.
        let cellCount = 0;
        let extraText = 0;
        for (const table of tables) {
          const cost = pdfSupplementCost(table);
          cellCount += cost.cells;
          extraText += cost.text;
        }
        if (
          cellCount <= limits.max_table_cells &&
          blocks.length + tables.length + cellCount <= limits.max_items &&
          retainedTextCodeUnits + extraText <= limits.max_total_text_code_units
        ) {
          blocks.push(...tables);
          if (tables.length)
            diagnostics[0] = toDiagnostic(
              'table_extraction_unsupported',
              'General PDF layouts remain unsupported; retained vector grids, source-layout hypotheses and positioned rows require separate ownership qualification. Unassigned text and ambiguous layouts remain unqualified.',
            );
        } else if (tables.length) {
          const supplements = limits.prioritize_rating_tables
            ? tables.map(referencePageText)
            : tables;
          const retained = limits.retain_partial_structure
            ? boundedPdfSupplements(
                supplements,
                blocks,
                {
                  items: limits.max_items - blocks.length,
                  cells: limits.max_table_cells,
                  text: limits.max_total_text_code_units - retainedTextCodeUnits,
                },
                limits.prioritize_rating_tables,
              )
            : [];
          blocks.push(...retained);
          if (retained.length && limits.prioritize_rating_tables)
            diagnostics[0] = toDiagnostic(
              'table_extraction_unsupported',
              'Retained PDF geometry references the original text. Only independently qualified schedules may assign cells to models.',
            );
          if (retained.length !== tables.length)
            diagnostics.push(
              toDiagnostic(
                'partial_table_extraction',
                retained.length
                  ? `PDF structure exceeded shared output budgets. Retained ${retained.length} supplements on ${new Set(retained.map((block) => block.locator.page)).size} pages; restriction and table context across the publication requires review.`
                  : 'Positioned PDF specification structure exceeded shared output budgets; no supplemental tables retained.',
              ),
            );
        }
      }
      const status = diagnostics.some((diagnostic) =>
        [
          'page_limit_reached',
          'item_limit_reached',
          'text_limit_reached',
          'total_text_limit_reached',
          'partial_table_extraction',
          'order_pages_only',
        ].includes(diagnostic.code),
      )
        ? 'partially_extracted'
        : blocks.length === 0
          ? 'no_extractable_content'
          : 'extracted';
      if (status === 'no_extractable_content') {
        diagnostics.push(
          toDiagnostic(
            'likely_image_only',
            'PDF pages were readable, but no extractable text items were present.',
          ),
        );
      }
      return {
        source,
        status,
        capability_state: deriveCapabilityState(status, diagnostics),
        remediation_state: deriveRemediationState(status, diagnostics),
        blocks,
        page_count: pdf.numPages,
        ...(imprint?.length &&
        pageLimit === pdf.numPages &&
        scanned === imprint.length &&
        !textLimitReached &&
        !totalTextLimitReached &&
        !itemLimitReached
          ? { publication_text: imprint }
          : {}),
        warnings: diagnostics.map(toWarning),
        diagnostics,
        extractor: 'pdfjs',
        extractor_version: '5.4.149',
      };
    } finally {
      try {
        await painted?.destroy();
      } finally {
        await loadingTask.destroy();
      }
    }
  } catch (error) {
    const diagnostic = toDiagnostic(
      'parser_failure',
      `PDF parsing failed: ${error instanceof Error ? error.message : 'unknown parser error'}`,
      false,
    );
    return {
      source,
      status: 'failed',
      capability_state: deriveCapabilityState('failed', [diagnostic]),
      remediation_state: deriveRemediationState('failed', [diagnostic]),
      blocks: [],
      warnings: [toWarning(diagnostic)],
      diagnostics: [diagnostic],
      extractor: 'pdfjs',
      extractor_version: '5.4.149',
    };
  }
};

const clean = (value: string): string => value.replace(/\s+/g, ' ').trim();

const declaredSpan = (cell: Element, name: 'colspan' | 'rowspan'): number | undefined => {
  const raw = cell.attrs.find((attribute) => attribute.name === name)?.value.trim();
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
};

const declaredScope = (cell: Element): TableCellStructure['scope'] => {
  const value = cell.attrs.find((attribute) => attribute.name === 'scope')?.value.toLowerCase();
  return value === 'row' || value === 'col' || value === 'rowgroup' || value === 'colgroup'
    ? value
    : undefined;
};

/** Flat ordered runs, not a markup AST. Formatting wrappers do not create extra text. */
const cellInlineSegments = (
  cell: Element,
  maxTextLength: number,
): { segments?: TableCellStructure['inline_segments']; truncated: boolean } => {
  type Segment = NonNullable<TableCellStructure['inline_segments']>[number];
  const runs: { kind: Segment['kind']; text: string }[] = [];
  let hasScript = false;
  let startRun = false;
  const visit = (node: ChildNode, kind: Segment['kind']): void => {
    if ('value' in node) {
      const previous = runs.at(-1);
      if (previous?.kind === kind && !startRun) previous.text += node.value;
      else runs.push({ kind, text: node.value });
      startRun = false;
    } else if ('childNodes' in node) {
      const tag = 'tagName' in node ? node.tagName.toLowerCase() : '';
      const nextKind = tag === 'sup' ? 'superscript' : tag === 'sub' ? 'subscript' : kind;
      const isScript = tag === 'sup' || tag === 'sub';
      if (isScript) {
        hasScript = true;
        startRun = true;
      }
      for (const child of node.childNodes) visit(child, nextKind);
      if (isScript) startRun = true;
    }
  };
  visit(cell, 'text');
  if (!hasScript) return { truncated: false };
  const segments: { kind: Segment['kind']; text: string }[] = [];
  let remaining = maxTextLength;
  let truncated = false;
  for (const run of runs) {
    const text = clean(run.text);
    if (!text) continue;
    const bounded = text.slice(0, Math.max(0, remaining));
    if (bounded.length !== text.length) truncated = true;
    if (bounded) segments.push({ kind: run.kind, text: bounded });
    remaining -= bounded.length;
  }
  return { ...(segments.length ? { segments } : {}), truncated };
};
const textOf = (node: ChildNode): string =>
  'value' in node ? node.value : 'childNodes' in node ? node.childNodes.map(textOf).join(' ') : '';
const stableId = (...parts: readonly string[]): string =>
  `doc.${createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16)}`;

const toDiagnostic = (
  code: DiagnosticCode,
  message: string,
  recoverable = true,
): ExtractionDiagnostic => ({
  code,
  message,
  recoverable,
});

const toWarning = (diagnostic: ExtractionDiagnostic): { code: string; message: string } => ({
  code: diagnostic.code,
  message: diagnostic.message,
});

const deriveCapabilityState = (
  status: ExtractedDocument['status'],
  diagnostics: readonly ExtractionDiagnostic[] = [],
): ExtractedDocument['capability_state'] => {
  const hasHumanReviewIndicator = diagnostics.some((diagnostic) =>
    ['likely_image_only', 'no_extractable_text'].includes(diagnostic.code),
  );
  switch (status) {
    case 'extracted':
      return 'automatic_extraction_available';
    case 'partially_extracted':
      return hasHumanReviewIndicator ? 'capability_not_enabled' : 'automatic_extraction_available';
    case 'no_extractable_content':
      return 'capability_not_enabled';
    case 'unsupported':
      return diagnostics.some((diagnostic) =>
        ['unsupported_media_type', 'pdf_unsupported'].includes(diagnostic.code),
      )
        ? 'capability_not_implemented'
        : 'capability_not_enabled';
    case 'source_unavailable':
    case 'source_empty':
      return 'no_known_automatic_path';
    case 'corrupt_source':
      return 'no_known_automatic_path';
    case 'failed':
      return diagnostics.some((diagnostic) => diagnostic.code === 'snapshot_missing')
        ? 'no_known_automatic_path'
        : hasHumanReviewIndicator
          ? 'capability_not_enabled'
          : 'capability_not_implemented';
    case 'source_non_authoritative':
      return 'automatic_extraction_available';
    default:
      return 'unknown';
  }
};

const deriveRemediationState = (
  status: ExtractedDocument['status'],
  diagnostics: readonly ExtractionDiagnostic[] = [],
): ExtractedDocument['remediation_state'] => {
  const hasHumanReviewIndicator = diagnostics.some((diagnostic) =>
    ['likely_image_only', 'no_extractable_text'].includes(diagnostic.code),
  );
  switch (status) {
    case 'extracted':
      return 'none_required';
    case 'partially_extracted':
      return hasHumanReviewIndicator ? 'human_review_required' : 'none_required';
    case 'no_extractable_content':
      return 'human_review_required';
    case 'unsupported':
      return diagnostics.some((diagnostic) =>
        ['unsupported_media_type', 'pdf_unsupported'].includes(diagnostic.code),
      )
        ? 'implementation_required'
        : hasHumanReviewIndicator
          ? 'human_review_required'
          : 'enable_capability';
    case 'source_unavailable':
    case 'source_empty':
      return 'source_reacquisition_required';
    case 'corrupt_source':
      return 'source_repair_required';
    case 'failed':
      return diagnostics.some((diagnostic) => diagnostic.code === 'snapshot_missing')
        ? 'source_reacquisition_required'
        : hasHumanReviewIndicator
          ? 'human_review_required'
          : 'implementation_required';
    case 'source_non_authoritative':
      return 'none_required';
    default:
      return 'human_review_required';
  }
};

const element = (node: ChildNode, name: string): node is Element =>
  'tagName' in node && node.tagName.toLowerCase() === name.toLowerCase();

const children = (node: ParentNode, name: string): Element[] =>
  node.childNodes.filter((child): child is Element => element(child, name));

export const walkHtmlElements = (
  node: ParentNode,
  visit: (node: Element, path: string) => void,
  path = 'root',
): void => {
  const siblingOrdinals = new Map<string, number>();
  for (const child of node.childNodes) {
    if (!('tagName' in child)) continue;
    if (BOILERPLATE_TAGS.has(String(child.tagName).toLowerCase())) continue;
    const tagName = String(child.tagName).toLowerCase();
    const ordinal = (siblingOrdinals.get(tagName) ?? 0) + 1;
    siblingOrdinals.set(tagName, ordinal);
    const nextPath = `${path}/${tagName}[${ordinal}]`;
    visit(child, nextPath);
    walkHtmlElements(child, visit, nextPath);
  }
};

const pickTitle = (node: ParentNode): string | undefined => {
  for (const child of node.childNodes) {
    if (!('tagName' in child)) continue;
    if (child.tagName.toLowerCase() === 'title') {
      const text = clean(textOf(child));
      if (text) return text;
    }
    const nested = pickTitle(child as ParentNode);
    if (nested) return nested;
  }
  return undefined;
};

const compactTableRows = (
  rowCells: readonly { label: string; value: string }[],
): { label: string; value: string }[] =>
  rowCells.filter((row) => row.label || row.value).map(({ label, value }) => ({ label, value }));

export const extractHtmlDocument = (
  source: CapturedSource,
  suppliedLimits: DocumentExtractionLimits = {},
): ExtractedDocument => {
  const limits = { ...DEFAULT_DOCUMENT_EXTRACTION_LIMITS, ...suppliedLimits };
  if (source.body.bytes.byteLength > limits.max_input_bytes) {
    const diagnostic = toDiagnostic(
      'input_limit_reached',
      `HTML input exceeded the ${limits.max_input_bytes}-byte extraction limit.`,
    );
    const diagnostics = [diagnostic];
    return {
      source,
      status: 'partially_extracted',
      capability_state: deriveCapabilityState('partially_extracted', diagnostics),
      remediation_state: deriveRemediationState('partially_extracted', diagnostics),
      blocks: [],
      warnings: [toWarning(diagnostic)],
      diagnostics,
      extractor: 'html-parser',
      extractor_version: '1.2.0',
    };
  }
  if (!source.media_type?.includes('html')) {
    const diagnostics = [
      toDiagnostic(
        source.media_type === 'application/pdf' ? 'pdf_unsupported' : 'unsupported_media_type',
        source.media_type === 'application/pdf'
          ? 'PDF extraction is not implemented in this phase.'
          : `No HTML extractor supports '${source.media_type ?? 'unknown'}'.`,
      ),
    ];
    return {
      source,
      status: 'unsupported',
      capability_state: deriveCapabilityState('unsupported', diagnostics),
      remediation_state: deriveRemediationState('unsupported', diagnostics),
      blocks: [],
      warnings: diagnostics.map(toWarning),
      diagnostics,
      extractor: 'html-parser',
      extractor_version: '1.0.0',
    };
  }
  if (source.body.text === undefined && source.body.bytes?.byteLength) {
    const bodyText = new TextDecoder('utf-8', { fatal: false }).decode(source.body.bytes);
    source = {
      ...source,
      body: { ...source.body, text: bodyText },
    };
  }
  if (source.body.text === undefined) {
    const diagnostic = toDiagnostic(
      'missing_text_body',
      'HTML extraction requires a text body.',
      true,
    );
    const diagnostics = [diagnostic];
    return {
      source,
      status: 'source_unavailable',
      capability_state: deriveCapabilityState('source_unavailable', diagnostics),
      remediation_state: deriveRemediationState('source_unavailable', diagnostics),
      blocks: [],
      warnings: [toWarning(diagnostic)],
      diagnostics,
      extractor: 'html-parser',
      extractor_version: '1.0.0',
    };
  }

  const document = parse(source.body.text) as Document;
  const blocks: ExtractedBlock[] = [];
  let section: string | undefined;
  let tableNumber = 0;
  let paragraphNumber = 0;
  let listNumber = 0;
  let definitionNumber = 0;
  let itemLimitReached = false;
  let textLimitReached = false;
  let tableCellLimitReached = false;

  const addBlock = (
    kind: DocumentItemKind,
    text: string,
    locator: ExtractedBlock['locator'],
    rows?: readonly { label: string; value: string; row?: number; column?: number }[],
    cells?: ExtractedBlock['cells'],
    sourceLocation?: {
      kind: 'html' | 'pdf' | 'generic';
      path?: string;
      section?: string;
      page?: number;
      row?: number;
      column?: number;
    },
    headingLevel?: number,
  ): void => {
    if (!text) return;
    if (blocks.length >= limits.max_items) {
      itemLimitReached = true;
      return;
    }
    const boundedText = text.slice(0, limits.max_text_length);
    if (boundedText.length !== text.length) textLimitReached = true;
    const id = stableId(kind, locator.fragment, locator.path ?? '');
    blocks.push({
      id,
      kind,
      text: boundedText,
      ...(headingLevel !== undefined ? { heading_level: headingLevel } : {}),
      section,
      locator,
      ...(rows && rows.length ? { rows } : {}),
      ...(cells && cells.length ? { cells } : {}),
      ...(sourceLocation ? { source_location: sourceLocation } : {}),
    });
  };

  walkHtmlElements(document, (node, path) => {
    const tag = String(node.tagName).toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      const text = clean(textOf(node));
      if (text) {
        section = text;
        const locator = { fragment: `heading-${blocks.length + 1}`, section, path };
        addBlock(
          'heading',
          text,
          locator,
          undefined,
          undefined,
          { kind: 'html', path, section },
          Number(tag.slice(1)),
        );
      }
      return;
    }
    if (tag === 'p') {
      const text = clean(textOf(node));
      if (text) {
        paragraphNumber += 1;
        const locator = { fragment: `paragraph-${paragraphNumber}`, section, path };
        addBlock('paragraph', text, locator, undefined, undefined, { kind: 'html', path, section });
      }
      return;
    }
    if (tag === 'table') {
      tableNumber += 1;
      const rowNodes = [] as Array<{ label: string; value: string; row: number; column: number }>;
      const cellNodes: Array<NonNullable<ExtractedBlock['cells']>[number]> = [];
      const tableRows: Element[] = [];
      const collectRows = (current: ParentNode): void => {
        for (const child of current.childNodes) {
          if (!('tagName' in child)) continue;
          const tag = String(child.tagName).toLowerCase();
          if (tag === 'tr') {
            tableRows.push(child as Element);
          }
          if ('childNodes' in child && child.childNodes) {
            collectRows(child as ParentNode);
          }
        }
      };
      collectRows(node);
      tableRows.forEach((row, rowIndex) => {
        const cells = Array.from(row.childNodes).filter(
          (child): child is Element =>
            'tagName' in child && ['th', 'td'].includes(String(child.tagName).toLowerCase()),
        );
        const cellTexts = cells.map((cell) => clean(textOf(cell)));
        if (!cellTexts.some(Boolean)) return;
        cellTexts.forEach((cellText, cellIndex) => {
          if (!cellText) return;
          if (cellNodes.length >= limits.max_table_cells) {
            tableCellLimitReached = true;
            return;
          }
          const cell = cells[cellIndex];
          const colspan = declaredSpan(cell, 'colspan');
          const rowspan = declaredSpan(cell, 'rowspan');
          const scope = declaredScope(cell);
          const inline = cellInlineSegments(cell, limits.max_text_length);
          if (inline.truncated) textLimitReached = true;
          cellNodes.push({
            label: cellText,
            value: cellText,
            kind: cell.tagName.toLowerCase() === 'th' ? 'header' : 'data',
            ...(colspan !== undefined ? { colspan } : {}),
            ...(rowspan !== undefined ? { rowspan } : {}),
            ...(scope !== undefined ? { scope } : {}),
            ...(inline.segments ? { inline_segments: inline.segments } : {}),
            row: rowIndex + 1,
            column: cellIndex + 1,
            source_location: {
              kind: 'html',
              path: `${path}/tr[${rowIndex + 1}]/cell[${cellIndex + 1}]`,
              section,
              table: `table-${tableNumber}`,
              row: rowIndex + 1,
              column: cellIndex + 1,
            },
          });
        });
        if (cellTexts.length >= 2) {
          rowNodes.push({
            label: cellTexts[0],
            value: cellTexts.slice(1).join(' '),
            row: rowIndex + 1,
            column: 1,
          });
        } else if (cellTexts.length === 1) {
          rowNodes.push({
            label: cellTexts[0],
            value: cellTexts[0],
            row: rowIndex + 1,
            column: 1,
          });
        }
      });
      const tableText = clean(textOf(node));
      if (tableText) {
        addBlock(
          'table',
          tableText,
          { fragment: `table-${tableNumber}`, table: `table-${tableNumber}`, section, path },
          compactTableRows(rowNodes),
          cellNodes,
          { kind: 'html', path, section },
        );
      }
      return;
    }
    if (tag === 'dl') {
      definitionNumber += 1;
      const pairs: { label: string; value: string }[] = [];
      const terms = children(node, 'dt');
      for (const term of terms) {
        const termText = clean(textOf(term));
        if (!termText) continue;
        const siblings = node.childNodes;
        const nextIndex = siblings.indexOf(term);
        const definition = siblings.slice(nextIndex + 1).find((child) => element(child, 'dd'));
        if (!definition || !element(definition, 'dd')) continue;
        const value = clean(textOf(definition));
        if (!value) continue;
        pairs.push({ label: termText, value });
      }
      if (pairs.length) {
        addBlock(
          'definition',
          pairs.map((pair) => `${pair.label}: ${pair.value}`).join(' '),
          { fragment: `definition-${definitionNumber}`, section, path },
          pairs,
          undefined,
          { kind: 'html', path, section },
        );
      }
      return;
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = children(node, 'li')
        .map((item) => clean(textOf(item)))
        .filter(Boolean);
      if (items.length) {
        listNumber += 1;
        addBlock(
          'list',
          items.join(' '),
          { fragment: `list-${listNumber}`, section, path },
          undefined,
          undefined,
          {
            kind: 'html',
            path,
            section,
          },
        );
      }
      return;
    }
    if (tag === 'figcaption' || tag === 'caption') {
      const text = clean(textOf(node));
      if (text) {
        addBlock(tag === 'figcaption' ? 'figure_caption' : 'table_caption', text, {
          fragment: `${tag}-${blocks.length + 1}`,
          section,
          path,
        });
      }
      return;
    }
    if (tag === 'note') {
      const text = clean(textOf(node));
      if (text) {
        addBlock(
          'note',
          text,
          { fragment: `note-${blocks.length + 1}`, section, path },
          undefined,
          undefined,
          {
            kind: 'html',
            path,
            section,
          },
        );
      }
      return;
    }
    if (tag === 'li') {
      const text = clean(textOf(node));
      if (text) {
        addBlock('list_item', text, { fragment: `list-item-${blocks.length + 1}`, section, path });
      }
    }
  });

  const title = pickTitle(document) ?? undefined;
  const diagnostics: ExtractionDiagnostic[] = [];
  if (itemLimitReached)
    diagnostics.push(
      toDiagnostic(
        'item_limit_reached',
        `HTML extraction reached the ${limits.max_items}-item limit.`,
      ),
    );
  if (tableCellLimitReached)
    diagnostics.push(
      toDiagnostic(
        'table_cell_limit_reached',
        `Table extraction reached the ${limits.max_table_cells}-cell limit.`,
      ),
    );
  if (textLimitReached)
    diagnostics.push(
      toDiagnostic(
        'text_limit_reached',
        `One or more items exceeded the ${limits.max_text_length}-character limit.`,
      ),
    );
  if (!blocks.length && diagnostics.length === 0)
    diagnostics.push(
      toDiagnostic('no_extractable_text', 'The HTML document contained no extractable text.', true),
    );
  const status = blocks.length && diagnostics.length === 0 ? 'extracted' : 'partially_extracted';
  return {
    source,
    ...(title ? { title } : {}),
    status,
    capability_state: deriveCapabilityState(status, diagnostics),
    remediation_state: deriveRemediationState(status, diagnostics),
    blocks,
    warnings: diagnostics.map(toWarning),
    diagnostics,
    extractor: 'html-parser',
    extractor_version: '1.2.0',
  };
};

export const extractDocument = (
  source: CapturedSource,
  limits: DocumentExtractionLimits = {},
): ExtractedDocument => {
  const mediaType = source.media_type ?? 'unknown';
  if (source.body.bytes?.byteLength === 0) {
    const diagnostic = toDiagnostic(
      'source_empty',
      'The source body was empty and cannot be extracted.',
      true,
    );
    const diagnostics = [diagnostic];
    return {
      source,
      status: 'source_empty',
      capability_state: deriveCapabilityState('source_empty', diagnostics),
      remediation_state: deriveRemediationState('source_empty', diagnostics),
      blocks: [],
      warnings: [toWarning(diagnostic)],
      diagnostics,
      extractor: 'generic',
      extractor_version: '1.0.0',
    };
  }
  if (source.media_type?.includes('html')) return extractHtmlDocument(source, limits);
  const diagnostic = toDiagnostic(
    'unsupported_media_type',
    `The synchronous extractor supports HTML only; use extractDocumentAsync for '${mediaType}'.`,
  );
  return {
    source,
    status: 'unsupported',
    capability_state: deriveCapabilityState('unsupported', [diagnostic]),
    remediation_state: deriveRemediationState('unsupported', [diagnostic]),
    blocks: [],
    warnings: [toWarning(diagnostic)],
    diagnostics: [diagnostic],
    extractor: 'generic',
    extractor_version: '1.0.0',
  };
};

export const extractDocumentAsync = async (
  source: CapturedSource,
  limits: PdfDocumentExtractionLimits = {},
): Promise<ExtractedDocument> => {
  // Dispatch does not authenticate a publisher or classify capture authority.
  // Generic binary PDF attachments retain their real MIME type in evidence;
  // signature dispatch also works when replay has no response-header metadata.
  const binaryPdf =
    source.media_type === 'application/octet-stream' &&
    new TextDecoder().decode(source.body.bytes.subarray(0, 5)) === '%PDF-';
  if (source.media_type === 'application/pdf' || binaryPdf)
    return extractPdfDocument(source, limits);
  return extractDocument(source, limits);
};

export const extractDocumentFromRetainedCapture = async (
  capture: SourceCaptureArtifact,
  snapshotStore: SnapshotStore,
  limits: PdfDocumentExtractionLimits = {},
): Promise<ExtractedDocument> => {
  const replay = await replaySourceCaptureSnapshot(capture, snapshotStore);
  if (replay.status !== 'replayed' || !replay.bytes) {
    const code = replay.issue?.code;
    const diagnosticCode: DiagnosticCode =
      code === 'snapshot_missing'
        ? 'source_unavailable'
        : code === 'snapshot_digest_mismatch'
          ? 'corrupt_source'
          : 'failed';
    const diagnostic = toDiagnostic(
      diagnosticCode,
      replay.issue?.message ?? 'Retained source replay failed.',
      false,
    );
    return {
      source: {
        requested_uri: capture.requested_uri,
        final_uri: capture.final_uri ?? capture.requested_uri,
        media_type: capture.media_type,
        retrieved_at: capture.retrieved_at,
        body: { bytes: new Uint8Array() },
        content_hash: capture.content_digest,
      },
      status: diagnosticCode,
      capability_state: deriveCapabilityState(diagnosticCode, [diagnostic]),
      remediation_state: deriveRemediationState(diagnosticCode, [diagnostic]),
      blocks: [],
      warnings: [toWarning(diagnostic)],
      diagnostics: [diagnostic],
      extractor: 'retained-source-replay',
      extractor_version: '1.0.0',
    };
  }
  const source: CapturedSource = {
    requested_uri: capture.requested_uri,
    final_uri: capture.final_uri ?? capture.requested_uri,
    media_type: capture.media_type,
    retrieved_at: capture.retrieved_at,
    body: { bytes: replay.bytes },
    content_hash: capture.content_digest,
  };
  return extractDocumentAsync(source, limits);
};

export const extractDocumentArtifactFromRetainedCapture = async (
  capture: SourceCaptureArtifact,
  sourceAcquisition: ArtifactReference<'source_acquisition'>,
  snapshotStore: SnapshotStore,
  options: Omit<DocumentExtractionArtifactOptions, 'source_acquisition'> = {},
  limits: PdfDocumentExtractionLimits = {},
): Promise<DocumentExtractionArtifact> => {
  const document = await extractDocumentFromRetainedCapture(capture, snapshotStore, limits);
  const captureReference = artifactReference('source_capture', capture, capture.id);
  return buildDocumentExtractionArtifact(document, captureReference, {
    ...options,
    source_acquisition: sourceAcquisition,
  });
};
