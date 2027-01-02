import {
  PDF_SOURCE_LAYOUT,
  PDF_LAYOUT_COMPARISON_BUDGET,
  glyphBottom,
  glyphTop,
  sameLine,
  hasCompletePdfText,
  type PdfLayoutItem,
  type PdfSourceLayout,
} from './pdf-layout-structure.js';
import { isQualificationProvenance, qualifiedContext } from './qualified-context.js';
import { pdfGridCells, PDF_VECTOR_STRUCTURE } from './pdf-vector-structure.js';
import {
  DETAILED_RATING_ROW,
  EXPLICIT_RATING_ROW,
  PROGRESSIVE_PRODUCT_ENTRY,
} from './model-column-qualification.js';
import { parseExactUnitValue } from './units.js';
import { ratedSchedules, capacityDefinition } from './pdf-rated-schedules.js';
import {
  paintedParameters,
  versionColumns,
  isVersionedSpecification,
} from './pdf-version-columns.js';
import { resolvePublicationNotes, fusedRatingRows } from './pdf-note-ownership.js';
import { commonRatings, COMMON_CELL_REVIEW } from './pdf-common-ratings.js';
import { structuredPdfRows, STRUCTURED_RATING } from './structured-rating.js';
import { readGeometry } from './pdf-geometry-encoding.js';
import { readGrid } from './pdf-grid-qualification.js';
import {
  sharedPanelRatings,
  moduleThermalRows,
  ownedModuleSchedule,
  PDF_PV_SCOPE,
} from './pdf-module-schedule.js';
import { familySection } from './pdf-family-section.js';
import {
  artifactReference,
  buildQualifiedFactArtifact,
  type DocumentBlock,
  type DocumentExtractionArtifact,
  type DocumentQualificationTarget,
  type QualifiedFactArtifact,
  type QualifiedFactEvidence,
} from './production-contracts.js';

type Item = PdfLayoutItem;
interface Region {
  left: number;
  right: number;
  bottom: number;
  top: number;
  items: Item[];
  operators: number[];
}
export interface Relationship {
  structured?: boolean;
  uncertainOwner?: boolean;
  restrictions?: DocumentBlock[];
  adjacent?: { model: string; header: Item[]; value: Item }[];
  /** Source substrings only. Keep the entire original item in evidence. */
  literalLabel?: string;
  literalValue?: string;
  /** Markers already assigned to specific rows by a closed schedule.
   * Retain other-column evidence as provenance, never as operating terms. */
  scopedNotes?: Item[];
  label: Item[];
  value: Item[];
  identity: Item[];
  sections: Item[];
  proof: string;
  model?: string;
  orderCode?: string;
  unresolved?: string;
  useSourceOrder?: boolean;
  progressive?: boolean;
  explicitRatingRow?: boolean;
  namedSpecificationSection?: boolean;
  pairedOption?: string;
}
export type PdfRatingRelationship = Relationship;

// Reuse the qualification geometry and guards. Display neighbors only for
// complete rows with an exact point in this document, never by text proximity.
export function adjacentScheduleCells(
  document: DocumentExtractionArtifact,
  block: DocumentBlock,
  target: DocumentQualificationTarget,
) {
  const layout = readLayout(document, block);
  if (!layout) return [];
  const active = { ...layout, items: layout.items.filter((i) => i.upright) };
  return paintedParameters(active, target, rectangles(active)).flatMap((row) =>
    row.adjacent && row.value.length === 1
      ? [
          {
            path: row.value[0].location.path,
            adjacent: row.adjacent.map((c) => ({
              model: c.model,
              headers: c.header.map((h) => h.location.path),
              value: c.value.text,
              locator: c.value.location.path,
            })),
          },
        ]
      : [],
  );
}
export function surgeConditions(blocks: readonly DocumentBlock[], models: string[]) {
  if (models.length < 2) return [];
  return blocks.flatMap((b, i) => {
    const start = /^surge power ratings? of (.+?) (?:is|are) \d+(?:\.\d+)?\s*W(?:atts?)?$/i.exec(
      b.content ?? '',
    );
    if (
      !start ||
      b.kind !== 'text_block' ||
      start[1].split(/\s*\/\s*/).join(' ') !== models.join(' ')
    )
      return [];
    const result = [b];
    // Follow a single parenthesis and the duration, however PDF.js split
    // those lines. A new sentence, page or subject ends this evidence.
    for (let k = i + 1; k < blocks.length; k++) {
      const next = blocks[k];
      if (next.kind !== 'text_block' || next.locator.page !== b.locator.page) break;
      const text = next.content ?? '';
      if (/^for\s*(?:<|>|≤|≥)?\s*\d+(?:\.\d+)?\s*(?:ms|s|sec(?:ond)?s?|minutes?)\.?$/i.test(text)) {
        const aside = result
          .slice(1)
          .map((item) => item.content)
          .join(' ');
        if (
          !aside ||
          /^\(\d+(?:\.\d+)?%\s+of its rated continuous power of \d+(?:\.\d+)?\s*W(?:atts?)?\)$/i.test(
            aside,
          )
        )
          return [...result, next];
        break;
      }
      if (!text || (text.includes('.') && !/\d\.\d/.test(text)) || /^surge\b/i.test(text)) break;
      result.push(next);
    }
    return [];
  });
}
export const PDF_RATING_SCHEDULE = 'pdf-rating-schedule.v1';
export const PDF_DC_OUTPUT_SCOPE = 'pdf-dc-output-scope.v1';
export const PDF_PAINTED_SHARED_ROW_REVISION = '2.1.0';
export const PDF_ENGINEERING_RATING_MATRIX = 'pdf-engineering-rating-matrix.v1';
export const PDF_SHARED_RATING_REVIEW =
  'Confirm the centered value covers the requested model column.';
export const PDF_OWNED_SPECIFICATION_SECTION = 'pdf-owned-specification-section.v1';
export const PDF_ORDERED_VARIANT_CURRENT = 'pdf-ordered-variant-current.v1';
const matrixInputRatings = /^(?:dc input voltage range|(?:maximum|max\.?) (?:dc )?input current)$/i;
const matrixOutputRatings =
  /^(?:(?:ac )?output (?:voltage|frequency)|(?:maximum|max\.?) (?:ac )?output current|continuous (?:ac )?output power(?:\s*\(at power factor\s*=\s*[\d.]+\))?)$/i;
const paintedSharedRowProof =
  'single-operation painted shared value under explicit model and order-code columns';
export const hasScopedPdfSharedSupply = (fact: QualifiedFactArtifact) =>
  fact.qualifier === PDF_SOURCE_LAYOUT &&
  fact.qualifier_version === PDF_PAINTED_SHARED_ROW_REVISION &&
  fact.metadata.applicability.kind === 'exact_mpn_or_sku' &&
  /^supply voltage$/i.test(fact.metadata.source_label?.trim() ?? '') &&
  !fact.metadata.alternative_interpretations?.length &&
  !!fact.evidence?.some(
    (item) =>
      item.text === `${PDF_SOURCE_LAYOUT}: ${paintedSharedRowProof}` &&
      isQualificationProvenance(item, fact),
  );
export const hasScopedPdfDcOutput = (fact: QualifiedFactArtifact) =>
  fact.qualifier === PDF_SOURCE_LAYOUT &&
  !!fact.evidence?.some(
    (item) => item.note === PDF_DC_OUTPUT_SCOPE && isQualificationProvenance(item, fact),
  );
const words = (items: readonly Item[]) =>
  [...items]
    .sort((a, b) => (sameLine(a, b) ? a.x - b.x : b.y - a.y || a.x - b.x))
    .map((i) => i.text)
    .join(' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')');
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const closed = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && Object.keys(v).every((k) => keys.includes(k));

/** Revalidate complete raw-item links and the closed payload before reconstructing
 * relationships. A marker, a requested SKU or a proposed bounding box is never
 * authority. Geometry/font data belongs to the extraction artifact's digest;
 * every literal still refers to the ordinary source text item and capture.
 */
export function readLayout(
  document: DocumentExtractionArtifact,
  block: DocumentBlock,
  tolerateMissingMetrics = false,
): PdfSourceLayout | undefined {
  if (
    !hasCompletePdfText(document) ||
    block.kind !== 'structured' ||
    block.locator.kind !== 'pdf' ||
    block.locator.section !== PDF_SOURCE_LAYOUT
  )
    return undefined;
  try {
    const data = readGeometry(document, block);
    if (
      !object(data) ||
      !closed(data, ['version', 'items', 'rules']) ||
      data.version !== PDF_SOURCE_LAYOUT ||
      !Array.isArray(data.items) ||
      !Array.isArray(data.rules)
    )
      return undefined;
    const raw = document.blocks.filter(
      (b) => b.kind === 'text_block' && b.locator.page === block.locator.page,
    );
    const seen = new Set<number>();
    for (const i of data.items) {
      if (
        !object(i) ||
        !closed(i, [
          'text',
          'x',
          'y',
          'width',
          'height',
          'upright',
          'location',
          'font',
          'ascent',
          'descent',
        ]) ||
        typeof i.text !== 'string' ||
        typeof i.font !== 'string' ||
        !i.font ||
        typeof i.upright !== 'boolean' ||
        !['x', 'y', 'width', 'height', 'ascent', 'descent'].every(
          (k) => typeof i[k] === 'number' && Number.isFinite(i[k]),
        ) ||
        Number(i.width) < 0 ||
        Number(i.height) <= 0 ||
        (Number(i.ascent) <= Number(i.descent) &&
          !(tolerateMissingMetrics && i.ascent === 0 && i.descent === 0)) ||
        !object(i.location)
      )
        return undefined;
      const loc = i.location;
      if (
        loc.kind !== 'pdf' ||
        loc.page !== block.locator.page ||
        !Number.isSafeInteger(loc.ordinal) ||
        seen.has(Number(loc.ordinal))
      )
        return undefined;
      const source = raw.find((b) => b.locator.ordinal === loc.ordinal);
      if (
        !source ||
        source.content !== i.text ||
        source.locator.path !== loc.path ||
        source.locator.fragment !== loc.fragment
      )
        return undefined;
      seen.add(Number(loc.ordinal));
    }
    if (seen.size !== raw.length) return undefined;
    for (const r of data.rules) {
      if (
        !object(r) ||
        !closed(r, ['a', 'b', 'ink', 'operator']) ||
        ![r.a, r.b].every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) ||
        typeof r.ink !== 'number' ||
        !Number.isFinite(r.ink) ||
        r.ink < 0 ||
        !Number.isSafeInteger(r.operator) ||
        Number(r.operator) < 1
      )
        return undefined;
    }
    // Same conservative comparison envelope as v1: metadata is already bounded
    // by extraction, but quadratic layout work must also be bounded. Overflow
    // retains raw evidence without structural authority, never a partial table.
    if ((data.items.length + data.rules.length) ** 2 > PDF_LAYOUT_COMPARISON_BUDGET)
      return undefined;
    return data as unknown as PdfSourceLayout;
  } catch {
    return undefined;
  }
}

/** A single renderer operation's rectangle is independent evidence. Do not
 * compose unrelated edges into a convenient box. Actual font ascent/descent
 * fixes v1's baseline-plus-em rejection of otherwise enclosed source glyphs.
 * Nested paint rectangles are allowed only when their source item sets agree;
 * competing overlapping cells are excluded rather than selected by proximity.
 */
function rectangles(layout: PdfSourceLayout): Region[] {
  const groups = new Map<number, typeof layout.rules>();
  for (const r of layout.rules) groups.set(r.operator, [...(groups.get(r.operator) ?? []), r]);
  const regions: Region[] = [];
  for (const [operator, rules] of groups) {
    if (rules.length !== 4) continue;
    const horizontal = rules.filter((r) => r.a[1] === r.b[1]);
    const vertical = rules.filter((r) => r.a[0] === r.b[0]);
    if (horizontal.length !== 2 || vertical.length !== 2) continue;
    const left = Math.min(...vertical.map((r) => r.a[0])),
      right = Math.max(...vertical.map((r) => r.a[0]));
    const bottom = Math.min(...horizontal.map((r) => r.a[1])),
      top = Math.max(...horizontal.map((r) => r.a[1]));
    if (
      left === right ||
      bottom === top ||
      horizontal.some(
        (r) => Math.min(r.a[0], r.b[0]) !== left || Math.max(r.a[0], r.b[0]) !== right,
      ) ||
      vertical.some((r) => Math.min(r.a[1], r.b[1]) !== bottom || Math.max(r.a[1], r.b[1]) !== top)
    )
      continue;
    const ink = Math.max(...rules.map((r) => r.ink)) / 2;
    // Source baselines own painted rows. Font metric boxes can overhang the
    // paint by design; reject an em larger than the row, but do not truncate a
    // wrapped label merely because its font ascent crosses a background edge.
    const items = layout.items.filter(
      (i) =>
        i.x >= left - ink &&
        i.x + i.width <= right + ink &&
        i.y >= bottom - ink &&
        i.y <= top + ink &&
        glyphTop(i) - glyphBottom(i) <= top - bottom + ink * 2,
    );
    if (items.length)
      regions.push({ left, right, bottom, top, items: [...items], operators: [operator] });
  }
  return regions.filter(
    (r) =>
      !regions.some(
        (s) =>
          s !== r &&
          s.left <= r.left &&
          s.right >= r.right &&
          s.bottom <= r.bottom &&
          s.top >= r.top &&
          (s.left < r.left || s.right > r.right || s.bottom < r.bottom || s.top > r.top) &&
          s.items.length === r.items.length &&
          s.items.every((i) => r.items.includes(i)),
      ),
  );
}
const rowOverlap = (a: Region, b: Region) => Math.max(a.bottom, b.bottom) < Math.min(a.top, b.top);
const upperHeading = (s: string) =>
  /[A-Z]/.test(s) && s.replace(/\([^)]*\)/g, '') === s.replace(/\([^)]*\)/g, '').toUpperCase();
const identities = (target: DocumentQualificationTarget) =>
  [target.product_model, target.target_identifier, target.manufacturer_part_number]
    .filter((v): v is string => !!v?.trim())
    .map((v) => v.trim());
const literalIdentity = (items: readonly Item[], target: DocumentQualificationTarget) =>
  identities(target).some(
    (s) =>
      words(items) === s ||
      [...items]
        .sort((a, b) => a.x - b.x)
        .map((i) => i.text)
        .join('') === s,
  );

function paintedRelationships(
  cells: Region[],
  target: DocumentQualificationTarget,
): Relationship[] {
  const headers = cells.filter((c) => literalIdentity(c.items, target));
  const unique = [
    ...new Map(headers.map((c) => [c.items.map((i) => i.location.ordinal).join(','), c])).values(),
  ];
  if (unique.length !== 1) return [];
  const header = unique[0];
  const headerLabels = cells.filter((c) => c.right <= header.left && rowOverlap(c, header));
  if (headerLabels.length !== 1) return [];
  const labelColumn = headerLabels[0];
  const columnFits = (c: Region, h: Region) =>
    Math.abs(c.left - h.left) <= Math.min(c.items[0].height, h.items[0].height) / 4 &&
    Math.abs(c.right - h.right) <= Math.min(c.items[0].height, h.items[0].height) / 4;
  const relationships: Relationship[] = [];
  const valueOptions = cells.filter(
    (c) => c.top <= header.top && c !== header && columnFits(c, header),
  );
  const ownedValues = valueOptions.filter(
    (c) =>
      !valueOptions.some(
        (s) =>
          s !== c &&
          s.left <= c.left &&
          s.right >= c.right &&
          s.bottom <= c.bottom &&
          s.top >= c.top,
      ),
  );
  for (const value of ownedValues) {
    const options = cells.filter((c) => columnFits(c, labelColumn) && rowOverlap(c, value));
    const labels = options.filter(
      (c) =>
        !options.some(
          (s) =>
            s !== c &&
            s.left <= c.left &&
            s.right >= c.right &&
            s.bottom <= c.bottom &&
            s.top >= c.top,
        ),
    );
    if (labels.length !== 1) continue;
    const label = labels[0];
    if (label === labelColumn || value.items.some((i) => i.y >= header.items[0].y)) continue;
    if (
      label.items.some((i) => i.y > value.top || i.y < value.bottom) ||
      value.items.some((i) => i.y > label.top || i.y < label.bottom)
    )
      continue;
    const groups = cells.filter(
      (c) =>
        c.left < labelColumn.left &&
        c.right <= labelColumn.left &&
        c.bottom <= value.bottom &&
        c.top >= value.top &&
        c.items.length === 1,
    );
    const heading = cells
      .filter(
        (c) =>
          c.left <= labelColumn.left &&
          c.right >= header.right &&
          c.bottom >= value.top &&
          c.items.length === 1 &&
          upperHeading(words(c.items)),
      )
      .sort((a, b) => a.bottom - b.bottom)[0];
    const sections = [...groups, ...(heading ? [heading] : [])];
    relationships.push({
      label: label.items,
      value: value.items,
      identity: header.items,
      sections: sections.flatMap((c) => c.items),
      proof: 'single-operation painted cells and literal model column',
    });
  }
  return relationships;
}

/** Some painted matrices list the exact model and its order codes in one
 * header. A single source-painted value can serve adjacent model columns. The
 * first common bank of rows stops at the first spanning heading, so a later
 * accessory table cannot inherit the target product's header. */
function paintedSharedRelationships(
  cells: Region[],
  target: DocumentQualificationTarget,
): Relationship[] {
  const model = target.product_model?.trim();
  const orderCode = target.manufacturer_part_number?.trim();
  if (!model || !orderCode) return [];
  // Accept a separately printed structured code. Requiring two adjacent
  // digits excludes ordinary generation suffixes such as Mk2 from the code
  // list. The requested order code still has to match a complete literal.
  const code = /^[A-Z][A-Z0-9.-]*\d{2,}[A-Z0-9.-]*$/i;
  const headers = cells.filter((cell) => {
    const text = words(cell.items);
    if (!text.startsWith(model + ' ')) return false;
    const codes = text.slice(model.length + 1).split(/\s+/);
    return codes.every((entry) => code.test(entry)) && codes.includes(orderCode);
  });
  if (headers.length !== 1) return [];
  const header = headers[0];
  const siblings = cells.filter(
    (cell) =>
      cell !== header &&
      cell.top === header.top &&
      cell.bottom === header.bottom &&
      (cell.right <= header.left || cell.left >= header.right) &&
      words(cell.items)
        .split(/\s+/)
        .some((entry) => code.test(entry)),
  );
  if (!siblings.length) return [];
  const owned = [header, ...siblings];
  const start = Math.min(...owned.map((cell) => cell.left));
  const end = Math.max(...owned.map((cell) => cell.right));
  const rows = cells.flatMap((value) => {
    if (value.top > header.bottom || value.left > start || value.right < end) return [];
    const labels = cells.filter(
      (cell) =>
        cell.right <= value.left &&
        cell.top === value.top &&
        cell.bottom === value.bottom &&
        /[A-Za-z]/.test(words(cell.items)),
    );
    return labels.length === 1 ? [{ label: labels[0], value }] : [];
  });
  const first = rows.sort((a, b) => b.value.top - a.value.top)[0];
  if (!first) return [];
  // A shared value may extend just past the header's paint. A section break
  // must span the independently proved *label* column too.
  const nextHeading = cells
    .filter(
      (cell) =>
        cell.top <= header.bottom &&
        cell.left <= first.label.left &&
        cell.right >= end &&
        cell.items.length === 1,
    )
    .sort((a, b) => b.top - a.top)[0];
  return rows
    .filter(
      ({ label, value }) =>
        label.left === first.label.left && value.bottom >= (nextHeading?.top ?? -Infinity),
    )
    .map(({ label, value }) => ({
      label: label.items,
      value: value.items,
      identity: header.items,
      sections: [],
      model,
      orderCode,
      proof: paintedSharedRowProof,
    }));
}

/** Open tables require two independently painted row rules plus a repeated
 * label/value seam. A unique literal title above these rows owns this source
 * page, never a filename or model prefix. Largest text gaps are hypotheses only:
 * repeated seams, complete source row bounds and nonoverlap confirm them. A
 * second possible seam with repeated support makes the row ambiguous.
 */
function ruledRelationships(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
  allowModelAndCodeHeader: boolean,
): Relationship[] {
  const model = target.product_model?.trim();
  const modelAndCode = (item: Item) => {
    if (!allowModelAndCodeHeader || !model || !item.text.startsWith(`${model} (`)) return false;
    const code = item.text.slice(model.length + 1);
    return (
      /^\([A-Za-z0-9][A-Za-z0-9._-]*\d[A-Za-z0-9._-]*\)$/.test(code) &&
      layout.items.filter((peer) => sameLine(peer, item)).length === 2 &&
      layout.items.some(
        (peer) =>
          /^(?:model|product|type)$/i.test(peer.text) &&
          peer.x + peer.width < item.x &&
          sameLine(peer, item),
      )
    );
  };
  const titles = layout.items.filter((i) => literalIdentity([i], target) || modelAndCode(i));
  if (titles.length !== 1) return [];
  const identity = titles[0];
  const explicitHeader = modelAndCode(identity);
  const horizontal = layout.rules.filter((r) => r.ink > 0 && r.a[1] === r.b[1]);
  let rules = horizontal.filter((r) => r.a[1] < identity.y);
  if (explicitHeader) {
    const left = layout.items.find((item) => item !== identity && sameLine(item, identity))!;
    const encloses = (rule: (typeof horizontal)[number]) =>
      Math.min(rule.a[0], rule.b[0]) <= left.x &&
      Math.max(rule.a[0], rule.b[0]) >= identity.x + identity.width;
    const above = horizontal
      .filter((rule) => rule.a[1] >= glyphTop(identity) && encloses(rule))
      .sort((a, b) => a.a[1] - b.a[1])[0];
    const below = horizontal
      .filter((rule) => rule.a[1] <= glyphBottom(identity) && encloses(rule))
      .sort((a, b) => b.a[1] - a.a[1])[0];
    const width = (rule: (typeof horizontal)[number]) =>
      [Math.min(rule.a[0], rule.b[0]), Math.max(rule.a[0], rule.b[0])].join(',');
    if (!above || !below || width(above) !== width(below)) return [];
    const height = above.a[1] - below.a[1];
    rules = [below];
    const lower = horizontal
      .filter((rule) => rule.a[1] < below.a[1] && width(rule) === width(below))
      .sort((a, b) => b.a[1] - a.a[1]);
    for (const rule of lower) {
      const last = rules.at(-1)!;
      // Match the source's repeated row height within its painted line width.
      // A new inter-table gap or resized row terminates this ownership run.
      if (Math.abs(last.a[1] - rule.a[1] - height) > last.ink + rule.ink) break;
      rules.push(rule);
    }
  }
  const regions: Region[] = [];
  for (const top of rules) {
    const left = Math.min(top.a[0], top.b[0]),
      right = Math.max(top.a[0], top.b[0]);
    const below = rules
      .filter(
        (r) =>
          r.a[1] < top.a[1] &&
          Math.max(Math.min(r.a[0], r.b[0]), left) < Math.min(Math.max(r.a[0], r.b[0]), right),
      )
      .sort((a, b) => b.a[1] - a.a[1])[0];
    if (!below) continue;
    const l = Math.max(left, Math.min(below.a[0], below.b[0])),
      h = Math.min(right, Math.max(below.a[0], below.b[0]));
    const items = layout.items.filter(
      (i) =>
        i.x >= l - Math.max(top.ink, below.ink) / 2 &&
        i.x + i.width <= h + Math.max(top.ink, below.ink) / 2 &&
        glyphBottom(i) >= below.a[1] - below.ink / 2 &&
        glyphTop(i) <= top.a[1] + top.ink / 2,
    );
    if (
      items.length &&
      items.every(
        (i) => i.height < identity.height || (explicitHeader && i.height === identity.height),
      )
    )
      regions.push({
        left: l,
        right: h,
        bottom: below.a[1],
        top: top.a[1],
        items: [...items],
        operators: [top.operator, below.operator],
      });
  }
  const hypotheses = regions.flatMap((region) => {
    const row = [...region.items].sort((a, b) => a.x - b.x || b.y - a.y);
    const widest = Math.max(
      ...row
        .slice(1)
        .map((i, n) => i.x - Math.max(...row.slice(0, n + 1).map((j) => j.x + j.width))),
    );
    return row.slice(1).flatMap((i, n) => {
      const label = row.slice(0, n + 1),
        value = row.slice(n + 1);
      if (
        !/[A-Za-z]/.test(words(label)) ||
        label.some((j) => j.x + j.width >= i.x) ||
        !value.some((j) => sameLine(j, label[0]))
      )
        return [];
      if (i.x - Math.max(...label.map((j) => j.x + j.width)) !== widest) return [];
      if (!label.every((j) => sameLine(j, label[0])) && !value.every((j) => sameLine(j, value[0])))
        return [];
      return [{ region, label, value, seam: i.x }];
    });
  });
  const supported = hypotheses.filter(
    (r) =>
      hypotheses.filter(
        (s) =>
          s.region !== r.region &&
          Math.abs(s.seam - r.seam) <= Math.min(s.value[0].height, r.value[0].height) / 4 &&
          Math.abs(s.label[0].x - r.label[0].x) <=
            Math.min(s.label[0].height, r.label[0].height) / 4,
      ).length >= 2,
  );
  return supported
    .filter((r) => supported.filter((s) => s.region === r.region).length === 1)
    .map((r) => {
      const heading = regions
        .filter(
          (s) =>
            s.top >= r.region.top &&
            s.right > r.label[0].x &&
            s.left < r.value[0].x &&
            s.items.length === 1 &&
            s.items[0].x < r.value[0].x &&
            /[A-Za-z]/.test(s.items[0].text),
        )
        .sort((a, b) => a.bottom - b.bottom)[0];
      return {
        label: r.label,
        value: r.value,
        identity: [identity],
        sections: heading?.items ?? [],
        ...(explicitHeader
          ? {
              model,
              unresolved:
                'Model-owned specification row; measurement conditions and document-level applicability require review.',
            }
          : {}),
        proof: explicitHeader
          ? 'explicit model and order-code row, painted horizontal row bounds and repeated disjoint label/value seam'
          : 'unique literal page title, painted horizontal row bounds and repeated disjoint label/value seam',
      };
    });
}

/** A large literal page title and repeated painted label/value sections can
 * own a single-model datasheet with side-by-side specifications. Each cell is
 * bounded by two matching strokes. Glyph baselines must be inside the cell:
 * PDF font ascent often includes unpainted space above a rule in these tables.
 */
function segmentedSingleModelRows(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): Relationship[] {
  const titles = layout.items.filter((item) => literalIdentity([item], target));
  if (titles.length !== 1) return [];
  const [title] = titles;
  const headings = layout.items.filter(
    ({ text, y, height }) =>
      y < title.y && height < title.height && /^[A-Z]+(?: [A-Z]+)* SPECIFICATIONS$/.test(text),
  );
  if (!headings.length) return [];
  const horizontal = layout.rules
    .filter((rule) => rule.ink > 0 && rule.a[1] === rule.b[1] && rule.a[1] < title.y)
    .sort((a, b) => b.a[1] - a.a[1]);
  const rows: { label: Item[]; value: Item[]; sections: Item[]; seam: number }[] = [];
  for (const left of horizontal) {
    const adjacent = horizontal.filter(
      (rule) =>
        rule.a[1] === left.a[1] &&
        rule.b[0] > left.b[0] &&
        Math.abs(left.b[0] - rule.a[0]) <= left.ink + rule.ink,
    );
    if (adjacent.length !== 1) continue;
    const [right] = adjacent;
    const lower = horizontal.find(
      (rule) =>
        rule.a[1] < left.a[1] &&
        Math.abs(rule.a[0] - left.a[0]) <= rule.ink + left.ink &&
        Math.abs(rule.b[0] - left.b[0]) <= rule.ink + left.ink,
    );
    if (!lower) continue;
    const lowerRight = horizontal.find(
      (rule) =>
        rule.a[1] === lower.a[1] &&
        Math.abs(rule.a[0] - right.a[0]) <= rule.ink + right.ink &&
        Math.abs(rule.b[0] - right.b[0]) <= rule.ink + right.ink,
    );
    if (!lowerRight) continue;
    const items = layout.items.filter(
      ({ x, y }) => x >= left.a[0] && x < right.b[0] && y > lower.a[1] && y < left.a[1],
    );
    const label = items.filter((item) => item.x + item.width <= left.b[0]);
    const value = items.filter((item) => item.x >= right.a[0] && item.x + item.width <= right.b[0]);
    const [heading] = headings
      .filter((item) => item.x >= left.a[0] && item.x < left.b[0] && item.y > left.a[1])
      .sort((a, b) => a.y - b.y);
    if (
      !heading ||
      !label.length ||
      !value.length ||
      label.length + value.length !== items.length ||
      items.some(({ height }) => height >= title.height) ||
      !/[A-Za-z]/.test(words(label)) ||
      !/\d/.test(words(value))
    )
      continue;
    rows.push({ label, value, sections: [heading], seam: right.a[0] });
  }
  // A pair alone can be a caption. Three repeated row seams distinguish
  // specification sections before anything enters guarded review.
  return rows
    .filter(
      (row) =>
        rows.filter((other) => other.sections[0] === row.sections[0] && other.seam === row.seam)
          .length >= 3,
    )
    .map(({ label, value, sections }) => ({
      label,
      value,
      sections,
      identity: [title],
      progressive: true,
      proof: 'literal single-model page title with repeated painted two-cell specification rows',
    }));
}

/** A labelled Model/SKU pair can anchor a specification block even when
 * the publication positions the identity in a neighboring column. Only
 * repeated, same-line, unit-bearing rows inside the named block enter review.
 * This layout identifies the literal relationship. A separate rule owns
 * electrical meaning and an operator still reviews the rating's application. */
function identifiedSpecificationRows(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
  detailedPublication: boolean,
  structuredRatings: boolean,
): Relationship[] {
  const isIdentityLabel = /^(?:model(?: name| number)?|sku(?: name)?|part number)\s*:\s*$/i;
  const anchors = layout.items.filter(({ text }) => isIdentityLabel.test(text));
  const bindings = anchors.map((label) => ({
    label,
    values: layout.items.filter(
      (item) =>
        item.x >= label.x + label.width &&
        sameLine(label, item) &&
        !layout.items.some(
          (between) =>
            between !== item &&
            between.x >= label.x + label.width &&
            between.x < item.x &&
            sameLine(between, label),
        ),
    ),
  }));
  if (!bindings.length || bindings.some(({ values }) => values.length !== 1)) return [];
  const modelNames = bindings.filter(({ label }) => /^model/i.test(label.text));
  const orderCodes = bindings.filter(({ label }) => !/^model/i.test(label.text));
  if (modelNames.length !== 1 || orderCodes.length > 1) return [];
  const model = modelNames[0].values[0];
  const order = orderCodes[0]?.values[0];
  if (
    !literalIdentity([model], { product_model: target.product_model }) ||
    (order && target.manufacturer_part_number && order.text !== target.manufacturer_part_number) ||
    (target.target_identifier &&
      target.target_identifier !== model.text &&
      target.target_identifier !== order?.text)
  )
    return [];
  const headings = layout.items.filter(
    (item) => /^(?:\S+\s+)*specifications\s*:?$/i.test(item.text) && item.y < model.y,
  );
  return headings.flatMap((heading) => {
    const right = model.x > heading.x ? modelNames[0].label.x : Infinity;
    const lower =
      headings.filter((h) => h.x === heading.x && h.y < heading.y).sort((a, b) => b.y - a.y)[0]
        ?.y ?? -Infinity;
    const rows = layout.items.filter(
      (item) =>
        item.x === heading.x &&
        item.y < heading.y &&
        item.y > lower &&
        item.height < heading.height &&
        /[A-Za-z]/.test(item.text),
    );
    const pairs = rows.flatMap((label) => {
      const candidates = layout.items.filter(
        (item) =>
          item.x >= label.x + label.width &&
          item.x + item.width < right &&
          item.height < heading.height &&
          sameLine(item, label),
      );
      if (candidates.length !== 1) return [];
      // A cell count qualifies its own nameplate voltage. Retain the entire
      // cell and do not divide by the count or infer a series topology.
      const cells =
        structuredRatings &&
        /^nominal voltage$/i.test(label.text) &&
        /^\d+(?:\.\d+)?\s*V(?:olts?)?\s*,?\s*\([1-9]\d* cells?\)$/i.test(candidates[0].text);
      if (!cells && !parseExactUnitValue(candidates[0].text)) return [];
      const nextLabel = rows.filter((other) => other.y < label.y).sort((a, b) => b.y - a.y)[0];
      // A standalone measurement protocol between the capacity row and its
      // next left-aligned label is an operating condition, not a second value.
      const capacityConditions =
        detailedPublication && /^nominal (?:battery )?capacity$/i.test(label.text)
          ? layout.items.filter(
              (item) =>
                item.x === label.x &&
                item.y < label.y &&
                (!nextLabel || item === nextLabel || item.y > nextLabel.y) &&
                label.y - item.y < 3 * label.height &&
                /^\d+(?:\.\d+)?\s*[- ]?\s*(?:h|hrs?\.?|hours?)\s*\(\s*\d+(?:\.\d+)?\s*A\s+to\s+\d+(?:\.\d+)?\s*V(?:olts?)?\s*\)$/i.test(
                  item.text,
                ),
            )
          : [];
      return [
        {
          label: [label],
          value: candidates,
          identity: [model, ...(order ? [order] : [])],
          model: model.text,
          sections: [heading, ...capacityConditions],
          explicitRatingRow: true,
          proof:
            'literal labelled model and unit-bearing row inside repeated specification positions',
        },
      ];
    });
    // Require three repeated pairs before treating this region as a rating
    // block. Adjacent captions or single same-line quantities are insufficient.
    return pairs.length >= 3 ? pairs : [];
  });
}

/** A schedule with Model in the first column can own an exact variant row.
 * Admit only a complete, unmerged row directly below the header band. The
 * header carries any units, and does not establish AC/DC, duty, or a port. */
function horizontalModelSchedule(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): Relationship[] {
  if (
    target.target_identifier ||
    (target.manufacturer_part_number && target.manufacturer_part_number !== target.product_model)
  )
    return [];
  const schedules = layout.items.flatMap((model) => {
    if (!/^models?$/i.test(model.text)) return [];
    const line = layout.items.filter((item) => sameLine(item, model)).sort((a, b) => a.x - b.x);
    const heading = [model];
    // Two glyph heights bound whitespace in a compact schedule. A neighboring
    // article on the same baseline cannot become an additional column.
    for (const item of line.slice(line.indexOf(model) + 1)) {
      const prior = heading.at(-1)!;
      if (item.x - prior.x - prior.width > 2 * model.height) break;
      heading.push(item);
    }
    if (
      heading[0] !== model ||
      heading.length < 3 ||
      heading.some((item) => !/^[A-Z][A-Z /-]*$/i.test(item.text)) ||
      new Set(heading.map((item) => item.text.toLowerCase())).size !== heading.length
    )
      return [];
    const next = layout.items
      .filter(
        (item) =>
          item.y < model.y &&
          model.y - item.y <= 3 * model.height &&
          item.x + item.width / 2 >= model.x &&
          item.x + item.width / 2 <= heading.at(-1)!.x + heading.at(-1)!.width,
      )
      .sort((a, b) => b.y - a.y)[0];
    if (!next) return [];
    const row = layout.items
      .filter(
        (item) =>
          sameLine(item, next) &&
          item.x + item.width / 2 >= model.x &&
          item.x + item.width / 2 <= heading.at(-1)!.x + heading.at(-1)!.width,
      )
      .sort((a, b) => a.x - b.x);
    if (
      row.length !== heading.length ||
      row[0].text !== target.product_model ||
      row.some((item, i) => {
        const center = item.x + item.width / 2;
        return (
          center < heading[i].x ||
          center > heading[i].x + heading[i].width ||
          (i > 0 && row[i - 1].x + row[i - 1].width > item.x)
        );
      })
    )
      return [];
    return [
      heading.slice(1).map((label, i) => ({
        label: [label],
        value: [row[i + 1]],
        identity: [row[0]],
        model: row[0].text,
        sections: [],
        explicitRatingRow: true,
        proof:
          'Exact model in an aligned horizontal specification schedule with disjoint column centers.',
      })),
    ];
  });
  return schedules.length === 1 ? schedules[0] : [];
}

/** Recover the possible current associated with a compressed model list.
 * A repeated seam and an equally spaced left-hand schedule establish the
 * array's layout. They cannot prove that its textual ordering is the
 * manufacturer's intended model-to-value correspondence. */
function orderedVariantCurrent(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): Relationship[] {
  if (target.target_identifier) return [];
  const requested = target.manufacturer_part_number ?? target.product_model;
  if (!requested) return [];
  const labels = layout.items.filter((item) => item.upright && /^models?$/i.test(item.text));
  const singleValue = (label: Item) => {
    const line = layout.items.filter(
      (item) => item !== label && sameLine(item, label) && item.x >= label.x + label.width,
    );
    return line.length === 1 && line[0].upright ? line[0] : undefined;
  };
  const candidates = labels.flatMap((label) => {
    const axis = singleValue(label);
    const variants = axis?.text.split(/\s*\/\s*/) ?? [];
    if (
      !axis ||
      variants.length < 2 ||
      new Set(variants).size !== variants.length ||
      !variants.includes(requested) ||
      !variants.every((id) => /^(?=.*\d)[A-Z][A-Z0-9_.-]+$/i.test(id))
    )
      return [];
    const following = layout.items
      .filter((item) => item.upright && item.x === label.x && item.y < label.y)
      .sort((a, b) => b.y - a.y);
    const [intermediate, current] = following;
    // An eighth of the printed em admits coordinate rounding in the schedule
    // geometry. This is a parser alignment bound, independent of the rating.
    const at = (a: number, b: number) => Math.abs(a - b) <= label.height / 8;
    if (
      !intermediate ||
      !current ||
      !/^rated current$/i.test(current.text) ||
      !at(label.y - intermediate.y, intermediate.y - current.y)
    )
      return [];
    const middleValue = singleValue(intermediate);
    const vector = singleValue(current);
    if (!middleValue || !vector) return [];
    const alignedAt = (edge: (item: Item) => number) =>
      [middleValue, vector].every((item) => at(edge(item), edge(axis)));
    if (!alignedAt((item) => item.x) && !alignedAt((item) => item.x + item.width)) return [];
    const values = /^(\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)+)\s*A$/i
      .exec(vector.text)?.[1]
      .split(/\s*\/\s*/);
    if (!values || values.length !== variants.length) return [];
    return [
      {
        label: [current],
        value: [vector],
        identity: [axis],
        sections: [label],
        ...(target.manufacturer_part_number ? { orderCode: requested } : { model: requested }),
        pairedOption: values[variants.indexOf(requested)] + ' A',
        unresolved:
          'Does the printed current list follow the model order, and what duty, circuit and test conditions apply?',
        proof: 'Repeated aligned rows with equally sized printed model and current vectors.',
      },
    ];
  });
  return candidates.length === 1 ? candidates : [];
}

/** Some single-product sheets put their exact part row in the physical
 * section of the same narrow schedule column. Bound the electrical rows
 * between their own heading and the following physical heading. Both
 * sections must share the same printed label and value starts. */
function adjacentOwnedSpecificationSection(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): Relationship[] {
  const nameRows = layout.items.filter((item) =>
    /^(?:part number|order code|model name)$/i.test(item.text),
  );
  if (nameRows.length !== 1 || target.target_identifier) return [];
  const [part] = nameRows;
  const values = layout.items.filter(
    (item) => item.x >= part.x + part.width && sameLine(item, part),
  );
  const identifier = target.manufacturer_part_number ?? target.product_model;
  if (values.length !== 1 || values[0].text !== identifier) return [];

  const owner = values[0];
  const section = (name: RegExp) =>
    layout.items.filter(
      (item) =>
        name.test(item.text) &&
        item.x >= part.x &&
        item.x < owner.x &&
        item.y > owner.y &&
        item.height > part.height,
    );
  const physical = section(/^physical (?:characteristics|specifications)$/i);
  const electrical = section(/^electrical (?:characteristics|specifications)$/i);
  if (physical.length !== 1 || electrical.length !== 1 || physical[0].y >= electrical[0].y)
    return [];

  // Text extractors can report small font-relative differences in the
  // repeated left edge. Require the value run to align to the explicit part
  // row, and side text cannot be paired through an occupied column.
  const at = (value: number, expected: number) => Math.abs(value - expected) <= part.height / 2;
  const labels = layout.items.filter(
    (item) =>
      item.y < electrical[0].y &&
      item.y > physical[0].y &&
      at(item.x, part.x) &&
      /[A-Za-z]/.test(item.text),
  );
  if (labels.length < 3) return [];
  const rows = labels.map((label): Relationship | undefined => {
    const matches = layout.items.filter(
      (item) => at(item.x, owner.x) && sameLine(item, label) && item.x >= label.x + label.width,
    );
    if (
      matches.length !== 1 ||
      !parseExactUnitValue(matches[0].text) ||
      layout.items.some(
        (item) =>
          item !== matches[0] &&
          sameLine(item, label) &&
          item.x >= label.x + label.width &&
          item.x < matches[0].x + matches[0].width,
      )
    )
      return;
    return {
      label: [label],
      value: matches,
      identity: [owner],
      sections: electrical,
      ...(target.manufacturer_part_number ? { orderCode: owner.text } : { model: owner.text }),
      namedSpecificationSection: true,
      proof:
        'Exact part or model row in an adjacent section of the same aligned specification schedule.',
    };
  });
  return rows.every((row): row is Relationship => row !== undefined) ? rows : [];
}

/** Follow the repeated full rows beneath a literal model axis. Printed
 * order codes on a separate line and parenthesized model codes remain exact
 * evidence, rather than blanketing the whole document with one model name. */
function labelledVariantAxisRows(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): Relationship[] {
  const token = /^[A-Z][A-Z0-9.-]*\d[A-Z0-9.-]*$/i;
  const name = (item: Item) =>
    token.test(item.text)
      ? item.text
      : /\(([A-Z][A-Z0-9.-]*\d[A-Z0-9.-]*)(?:\s+to\s+\d+(?:\.\d+)?\s*V(?:DC)?)?\)$/i.exec(
          item.text,
        )?.[1];
  const matched = layout.items.filter((item) => {
    const value = name(item);
    return (
      value !== undefined &&
      [target.product_model?.trim(), target.target_identifier?.trim()].includes(value)
    );
  });
  const ownerAxes = matched.flatMap((identity) => {
    const headers = layout.items
      .filter((item) => name(item) && sameLine(identity, item))
      .sort((a, b) => a.x - b.x);
    if (headers.length < 2 || new Set(headers.map(name)).size !== headers.length) return [];
    const first = headers[0];
    // A left-hand heading can be vertically centered beside a two-line
    // model/order-code axis. Use the surrounding printed glyph ranges and a
    // closed heading grammar, never a nearest heading elsewhere on the page.
    const left = layout.items.filter(
      (item) =>
        /^(?:models?|versions?|(?:electrical )?spec(?:ification)?s?)\*?\s*:?$/i.test(item.text) &&
        item.x + item.width < first.x &&
        item.y <= glyphTop(first) &&
        item.y >= glyphBottom(first) - first.height,
    );
    return left.length === 1 ? [{ identity, headers, heading: left[0] }] : [];
  });
  if (ownerAxes.length !== 1) return [];
  const { identity, headers, heading } = ownerAxes[0];
  const centers = headers.map((item) => item.x + item.width / 2);
  const separators = centers.slice(1).map((center, index) => (centers[index] + center) / 2);
  if (
    headers
      .slice(1)
      .some((item, i) => item.x < separators[i] || headers[i].x + headers[i].width > separators[i])
  )
    return [];
  const high = headers.at(-1)!.x + headers.at(-1)!.width + (centers.at(-1)! - separators.at(-1)!);
  const slot = (item: Item) => {
    const index = separators.findIndex((boundary) => item.x < boundary);
    const i = index === -1 ? headers.length - 1 : index;
    return item.x >= (i === 0 ? heading.x + heading.width : separators[i - 1]) &&
      item.x + item.width <= (separators[i] ?? high)
      ? i
      : -1;
  };
  const requested = headers.indexOf(identity);
  const codes = layout.items.filter(
    (item) =>
      /^\d+[A-Z0-9]*-[A-Z0-9-]+$/i.test(item.text) &&
      item.y < identity.y &&
      item.y >= identity.y - identity.height * 2 &&
      slot(item) >= 0,
  );
  if (
    codes.length &&
    (codes.length !== headers.length || new Set(codes.map(slot)).size !== headers.length)
  )
    return [];
  const order = codes.find((item) => slot(item) === requested);
  if (target.manufacturer_part_number && order?.text !== target.manufacturer_part_number.trim())
    return [];
  const lower = Math.min(identity.y, ...codes.map((item) => item.y));
  const notes = layout.items.filter(
    (item) =>
      /^specifications (?:are )?(?:published|rated|measured)\s+at\b/i.test(item.text) &&
      item.y > identity.y &&
      item.x < headers[0].x,
  );
  const conditions =
    notes.length === 1
      ? layout.items.filter((item) => item.x >= notes[0].x && sameLine(item, notes[0]))
      : [];
  const rows = layout.items.filter(
    (item) =>
      item.y < lower &&
      Math.abs(item.x - heading.x) <= Math.min(item.height, heading.height) / 2 &&
      /[A-Za-z]/.test(item.text) &&
      item.x + item.width < centers[0],
  );
  const qualified = rows.flatMap((label) => {
    const line = layout.items.filter((item) => item !== label && sameLine(item, label));
    const left = line.filter((item) => item.x < centers[0] && slot(item) < 0);
    const columns = headers.map((_, index) => line.filter((item) => slot(item) === index));
    if (left.length || columns.some((column) => column.length !== 1)) return [];
    const values = columns.map((column) => column[0]);
    // A value must follow the printed column anchor. The half-gap bounds how
    // far a centered cell may extend; an overlapping example or summary row
    // supplies no value to any model.
    if (
      values.some(
        (item, index) =>
          !/\d/.test(item.text) ||
          Math.abs(item.x + item.width / 2 - centers[index]) >
            (index === 0 ? separators[0] - centers[0] : centers[index] - separators[index - 1]),
      )
    )
      return [];
    return [
      {
        label: [label],
        value: [values[requested]],
        identity: [identity, ...(order ? [order] : [])],
        model: name(identity),
        orderCode: order?.text,
        sections: conditions,
        explicitRatingRow: true,
        proof: 'literal model axis and repeated complete disjoint printed rating rows',
      },
    ];
  });
  return qualified.length >= 3 ? qualified : [];
}

/** Some publications print a shared prefix followed by one ordered run of
 * model suffixes. A row can be partitioned only if every model has its own
 * retained value glyph item. A fused value run remains in the document. */
function compressedVariantRows(layout: PdfSourceLayout, target: DocumentQualificationTarget) {
  const requested = target.target_identifier ?? target.product_model;
  if (!requested || target.manufacturer_part_number) return [];
  const columns = layout.items.filter((item) =>
    /^(?:\d+[A-Z][A-Z0-9]* ){2,}\d+[A-Z][A-Z0-9]*$/.test(item.text),
  );
  const qualified: Relationship[] = [];
  for (const numbered of columns) {
    const prefixes = layout.items.filter(
      (item) =>
        /^[A-Z][A-Z0-9]*\d[A-Z0-9]*$/i.test(item.text) &&
        item.x + item.width < numbered.x &&
        sameLine(item, numbered),
    );
    if (prefixes.length !== 1) continue;
    const [prefix] = prefixes;
    const identifiers = numbered.text.split(' ').map((suffix) => prefix.text + '-' + suffix);
    const index = identifiers.indexOf(requested);
    if (index < 0 || new Set(identifiers).size !== identifiers.length) continue;
    const headings = layout.items
      .filter(
        (item) =>
          item.x === prefix.x && /^electrical data\s*\|\s*(?:STC|NMOT)\*?$/i.test(item.text),
      )
      .sort((a, b) => b.y - a.y);
    const above = headings.filter((item) => item.y > prefix.y).at(-1);
    if (!above) continue;
    const below = headings.find((item) => item.y < prefix.y)?.y ?? -Infinity;
    const positionTolerance = numbered.height / 4;
    const observations: { label: Item; values: Item[] }[] = [];
    for (const label of layout.items.filter(
      (item) =>
        Math.abs(item.x - prefix.x) <= positionTolerance &&
        item.y < prefix.y &&
        item.y > below &&
        item.x + item.width < numbered.x &&
        /[A-Za-z]/.test(item.text),
    )) {
      const values = layout.items
        .filter(
          (item) =>
            item.x >= numbered.x - positionTolerance &&
            item.x + item.width <= numbered.x + numbered.width + positionTolerance &&
            sameLine(label, item),
        )
        .sort((a, b) => a.x - b.x);
      if (
        values.length !== identifiers.length ||
        values.some(
          (item, i) =>
            !/\d/.test(item.text) || (i > 0 && values[i - 1].x + values[i - 1].width >= item.x),
        )
      )
        continue;
      observations.push({ label, values });
    }
    // Three complete rows must independently repeat the same column positions.
    // The em fraction only accommodates layout rounding; it never compares ratings.
    const repeated = observations.filter(
      ({ values }) =>
        observations.filter((other) =>
          other.values.every((item, i) => Math.abs(item.x - values[i].x) <= positionTolerance),
        ).length >= 3,
    );
    for (const row of repeated)
      qualified.push({
        label: [row.label],
        value: [row.values[index]],
        identity: [prefix, numbered],
        model: requested,
        sections: [above],
        explicitRatingRow: true,
        proof: 'literal prefix and ordered suffix axis with repeated independent glyph columns',
      });
  }
  return qualified;
}

/** Layout hypotheses use common glyph intervals, never nearest-y assignment.
 * Confirmation requires literal model ownership, disjoint printed model headers,
 * a persistent label edge, and at least three complete independently repeated
 * rows. Three is a conservative structural operating choice to reject a single
 * coincidence or a two-line caption; it is not a measurement tolerance. Every
 * confirmed row must populate every model column, with no crossing item. Shared
 * spans and partial rows remain provisional instead of borrowing a sibling.
 */
function alignedRelationships(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): Relationship[] {
  const lines: Item[][] = [];
  for (const i of [...layout.items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const matching = lines.filter((line) => line.every((j) => sameLine(i, j)));
    // An overlapping caption remains outside this row grammar. It must not
    // invalidate a separately bounded table elsewhere on the same page.
    if (matching.length > 1) continue;
    if (matching.length) matching[0].push(i);
    else lines.push([i]);
  }
  const modelLine = lines.filter(
    (line) =>
      line.some((i) => literalIdentity([i], target)) &&
      line.filter((i) => /^[A-Za-z][A-Za-z0-9._-]*\d[A-Za-z0-9._-]*$/.test(i.text)).length >= 2,
  );
  if (modelLine.length !== 1) return [];
  const line = modelLine[0].sort((a, b) => a.x - b.x);
  const headers = line.filter((i) => /^[A-Za-z][A-Za-z0-9._-]*\d[A-Za-z0-9._-]*$/.test(i.text));
  const selected = headers.filter((i) => literalIdentity([i], target));
  if (
    selected.length !== 1 ||
    headers.some((h, n) => n > 0 && headers[n - 1].x + headers[n - 1].width >= h.x)
  )
    return [];
  const first = headers[0];
  const headerLeft = line.filter((i) => i.x + i.width < first.x);
  if (headerLeft.length !== 1) return [];
  const boundaries = headers.slice(1).map((h, n) => (headers[n].x + headers[n].width + h.x) / 2);
  const rows: Relationship[] = [];
  for (const row of lines.filter((r) => r.every((i) => i.y < first.y))) {
    const labels = row.filter((i) => i.x + i.width < first.x);
    const values = row.filter((i) => i.x + i.width >= first.x);
    if (!labels.length || !values.length) continue;
    const labelEdge = Math.max(...labels.map((i) => i.x + i.width));
    const columns = headers.map((h, n) =>
      values.filter(
        (i) =>
          i.x >= (n ? boundaries[n - 1] : labelEdge) &&
          i.x + i.width <= (boundaries[n] ?? Infinity),
      ),
    );
    if (columns.some((c) => !c.length) || columns.flat().length !== values.length) continue;
    if (columns.some((c) => c.some((i, n) => n > 0 && c[n - 1].x + c[n - 1].width > i.x))) continue;
    const label = labels.sort((a, b) => a.x - b.x);
    // A competing group heading on the same line is not a quantity label.
    if (
      label.length > 1 &&
      label.some((i, n) => n > 0 && label[n - 1].x + label[n - 1].width >= i.x)
    )
      continue;
    rows.push({
      label,
      value: columns[headers.indexOf(selected[0])],
      identity: [selected[0]],
      sections: [],
      proof: 'literal model matrix and independently repeated disjoint aligned columns',
    });
  }
  const edge = (r: Relationship) => r.label.at(-1)!.x + r.label.at(-1)!.width;
  // A quarter of the smaller source em admits a label-edge hypothesis despite
  // PDF justification/rounding. This conservative layout heuristic is independent
  // of all value-column boundaries (which must remain disjoint without tolerance).
  // It cannot resolve crossing values or attest a quantity/engineering tolerance.
  const anchored = rows.filter(
    (r) =>
      rows.filter(
        (s) =>
          s.label[0].x === r.label[0].x ||
          Math.abs(edge(s) - edge(r)) <=
            Math.min(s.label.at(-1)!.height, r.label.at(-1)!.height) / 4,
      ).length >= 3,
  );
  if (anchored.length < 3) return [];
  const headings = layout.items
    .filter(
      (i) =>
        i.x < first.x &&
        upperHeading(i.text) &&
        Math.abs(i.x - headerLeft[0].x) <= Math.min(i.height, headerLeft[0].height) / 4,
    )
    .map((i) => [i]);
  const sourceCells = pdfGridCells({
    version: PDF_VECTOR_STRUCTURE,
    items: layout.items,
    rules: layout.rules,
  });
  for (const row of anchored) {
    const section = headings
      .filter((r) => r[0].y >= row.label[0].y && r[0].y <= first.y)
      .sort((a, b) => a[0].y - b[0].y)[0];
    if (section) row.sections.push(...section);
    else if (upperHeading(words(headerLeft)) && !/^(?:models?|products?)$/i.test(words(headerLeft)))
      row.sections.push(...headerLeft);
    const sourceGroups = sourceCells.filter(
      (c) =>
        c.items.length === 1 &&
        c.right <= row.label[0].x &&
        c.bottom <= row.label[0].y &&
        c.top >= row.label[0].y &&
        upperHeading(c.items[0].text),
    );
    for (const group of sourceGroups) row.sections.push(...(group.items as Item[]));
  }
  return anchored;
}

/** Establish scope with the printed matrix headings and source order. A
 * centered singleton supplies a reviewable value. Text alignment alone
 * cannot establish that the cell spans every model. */
function engineeringRatingMatrix(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
  aligned: readonly Relationship[],
) {
  const items = layout.items.filter((item) => item.upright);
  const anchors = items.filter((item) => /^model(?:\s+(?:no\.?|numbers?))?$/i.test(item.text));
  if (anchors.length !== 1) return [];
  const anchor = anchors[0]!;
  const headers = items
    .filter((item) => item.x > anchor.x + anchor.width && sameLine(item, anchor))
    .sort((a, b) => a.x - b.x);
  if (
    headers.length < 2 ||
    headers.some(
      (item, index) =>
        !/^[a-z][a-z0-9._-]*\d[a-z0-9._-]*$/i.test(item.text) ||
        (index > 0 && headers[index - 1]!.x + headers[index - 1]!.width >= item.x),
    ) ||
    new Set(headers.map((item) => item.text)).size !== headers.length
  )
    return [];
  const selected = headers.filter((item) => literalIdentity([item], target));
  if (selected.length !== 1) return [];
  const header = selected[0]!;
  const first = headers[0]!;
  const ordinal = (item: Item) => item.location.ordinal!;
  const headings = items.filter(
    (item) =>
      /^(?:input|output)$/i.test(item.text) &&
      item.x + item.width < anchor.x &&
      item.y < anchor.y &&
      ordinal(item) > ordinal(header),
  );
  if (headings.length !== 2 || new Set(headings.map((item) => item.text.toLowerCase())).size !== 2)
    return [];
  const section = headings.find((item) => /^output$/i.test(item.text))!;
  const input = headings.find((item) => /^input$/i.test(item.text))!;
  if (ordinal(section) >= ordinal(input) || section.y <= input.y) return [];
  const functionHeadings = items.filter(
    (item) => /^dc\s*(?:to|[-–/])\s*ac\s+inverter$/i.test(item.text) && item.y > anchor.y,
  );
  if (functionHeadings.length !== 1) return [];
  const functionHeading = functionHeadings[0]!;
  const notesHeadings = items.filter((item) => /^notes?:$/i.test(item.text) && item.y < input.y);
  if (notesHeadings.length !== 1) return [];
  const notesHeading = notesHeadings[0]!;
  const noteStarts = items.filter(
    (item) =>
      /^\d+\.\s/.test(item.text) &&
      item.x > notesHeading.x + notesHeading.width &&
      item.x < first.x &&
      item.y <= notesHeading.y,
  );
  if (
    !noteStarts.some((item) => sameLine(item, notesHeading)) ||
    new Set(noteStarts.map((item) => /^\d+/.exec(item.text)![0])).size !== noteStarts.length
  )
    return [];
  const notes = noteStarts.map((start) => {
    const line = items
      // Adjacent notes can have overlapping font envelopes. The printed
      // baseline keeps their conditions from becoming one obligation.
      .filter((item) => item.x >= start.x && item.y === start.y)
      .sort((a, b) => a.x - b.x);
    // A one-em word gap accommodates split unit glyphs. An isolated footer
    // identifier across the page is not a continuation of the note.
    const breakAt = line.findIndex(
      (item, index) =>
        index > 0 &&
        item.x - line[index - 1]!.x - line[index - 1]!.width > Math.max(start.height, item.height),
    );
    return breakAt < 0 ? line : line.slice(0, breakAt);
  });
  const noteItems = notes.flat();
  const noteLeft = Math.min(...noteStarts.map((item) => item.x));
  const noteRight = Math.max(...noteItems.map((item) => item.x + item.width));
  const lastNote = Math.min(...noteStarts.map((item) => item.y));
  // The same note block can contain an unnumbered continuation. Preserve the
  // raw passage but abstain from a closed rating if it exceeds this grammar.
  const noteLineHeight = Math.max(...noteStarts.map((item) => item.height));
  if (
    items.some(
      (item) =>
        !noteItems.includes(item) &&
        item.x >= noteLeft &&
        item.x < noteRight &&
        item.y < notesHeading.y &&
        item.y >= lastNote - noteLineHeight,
    )
  )
    return [];
  // Three repeated full rows corroborate the per-model columns and a printed
  // section marker inside their vertical run. Ordinal alone is insufficient.
  const inputRows = aligned
    .map((row) => ({ ...row, label: row.label.filter((item) => item !== input) }))
    .filter(
      (row) =>
        row.label.length > 0 &&
        row.identity[0] === header &&
        ordinal(row.label[0]!) > ordinal(input) &&
        /^(?:nominal dc input voltage|dc input voltage range|(?:maximum|max\.?) (?:dc )?input current|dc input current at no load)$/i.test(
          words(row.label),
        ),
    );
  if (
    inputRows.length < 3 ||
    !inputRows.some((row) => row.label[0]!.y >= input.y) ||
    !inputRows.some((row) => row.label[0]!.y <= input.y) ||
    !inputRows.some((row) => /^dc input voltage range$/i.test(words(row.label)))
  )
    return [];
  const rated = inputRows
    .filter((row) => matrixInputRatings.test(words(row.label)))
    .map((row) => ({
      ...row,
      sections: [input],
      proof: 'exact model column in a source-labeled rating matrix',
    }));
  const sectionRows = items.filter(
    (item) => ordinal(item) > ordinal(section) && ordinal(item) < ordinal(input),
  );
  if (
    sectionRows.some(
      (item) =>
        item.x + item.width < anchor.x &&
        /^(?:ac\s+)?(?:pass.through|transfer|bypass|charging)(?: mode)?$/i.test(item.text),
    )
  )
    return [];
  const central = (first.x + headers.at(-1)!.x + headers.at(-1)!.width) / 2;
  const outputRows = sectionRows.flatMap((item): Relationship[] => {
    if (!matrixOutputRatings.test(item.text) || item.x + item.width >= first.x) return [];
    const row = sectionRows.filter((member) => sameLine(member, item));
    const label = row.filter((member) => member.x + member.width < first.x);
    const values = row.filter((member) => !label.includes(member));
    if (!matrixOutputRatings.test(words(label)) || values.length !== 1) return [];
    const value = values[0]!;
    // Half an em bounds rounding in the centered text hypothesis. This is a
    // review queue trigger, never proof of a shared cell boundary.
    if (
      Math.abs(value.x + value.width / 2 - central) > value.height / 2 ||
      value.x + value.width > headers.at(-1)!.x + headers.at(-1)!.width
    )
      return [];
    return [
      {
        label,
        value: values,
        identity: [header],
        sections: [section],
        proof: 'centered output value under the retained model axis',
        unresolved: PDF_SHARED_RATING_REVIEW,
      },
    ];
  });
  if (
    !outputRows.some((row) => row.label[0]!.y >= section.y) ||
    !outputRows.some((row) => row.label[0]!.y <= section.y)
  )
    return [];
  return [...rated, ...outputRows].map((row) => ({
    row,
    notes,
    notesHeading,
    headers,
    functionHeading,
  }));
}

const inputDeratingCaption = /^output derating\s+vs\.?\s+input voltage$/i;

/** Repeated, segmented horizontal rules can enclose wrapped labels without
 * requiring a word to share the value's baseline. Exact printed columns and
 * competitive model headers own the observation. Footnotes and cross-page
 * restrictions still require review, including when every cell is retained. */
function ruledSummaryRelationships(layout: PdfSourceLayout, target: DocumentQualificationTarget) {
  const headings = layout.items.filter((item) => /^specification summary$/i.test(item.text));
  if (headings.length !== 1) return [];
  const heading = headings[0];
  const byY = new Map<number, PdfSourceLayout['rules'][number][]>();
  for (const rule of layout.rules) {
    if (rule.a[1] !== rule.b[1] || rule.a[0] >= rule.b[0] || rule.a[1] >= heading.y) continue;
    const row = byY.get(rule.a[1]) ?? [];
    row.push(rule);
    byY.set(rule.a[1], row);
  }
  const candidates = [...byY.values()]
    .map((row) => row.sort((left, right) => left.a[0] - right.a[0]))
    .filter(
      (row) =>
        row.length >= 3 &&
        row[0].a[0] <= heading.x &&
        row.at(-1)!.b[0] >= heading.x + heading.width &&
        row.every((rule, index) => index === 0 || rule.a[0] >= row[index - 1].b[0]),
    )
    .sort((upper, lower) => lower[0].a[1] - upper[0].a[1]);
  const first = candidates[0];
  if (!first) return [];
  const boundaries = candidates.filter(
    (row) =>
      row.length === first.length &&
      row.every(
        (rule, column) => rule.a[0] === first[column].a[0] && rule.b[0] === first[column].b[0],
      ),
  );
  // Two data rows distinguish a repeated grid from an isolated label/value
  // box. Identical horizontal spans define the columns without a tolerance.
  if (boundaries.length < 4 || candidates.length !== boundaries.length) return [];
  const cells = boundaries.slice(1).map((bottom, index) => {
    const top = boundaries[index];
    const items = layout.items.filter(
      (item) =>
        item.y > bottom[0].a[1] &&
        item.y < top[0].a[1] &&
        item.x >= top[0].a[0] &&
        item.x < top.at(-1)!.b[0],
    );
    const slots = top.map((rule) =>
      items.filter(
        (item) =>
          item.upright &&
          glyphBottom(item) >= bottom[0].a[1] &&
          glyphTop(item) <= top[0].a[1] &&
          item.x >= rule.a[0] &&
          item.x + item.width <= rule.b[0],
      ),
    );
    return slots.flat().length === items.length ? slots : [];
  });
  const [header, ...rows] = cells;
  const models = header.slice(1).map(words);
  if (
    header[0]?.length !== 0 ||
    models.length < 2 ||
    new Set(models).size !== models.length ||
    models.some((name) => !/^[A-Za-z][A-Za-z0-9._-]*\d[A-Za-z0-9._-]*$/.test(name))
  )
    return [];
  const column = header.findIndex((items, index) => index > 0 && literalIdentity(items, target));
  if (column < 1 || header.filter((items) => literalIdentity(items, target)).length !== 1)
    return [];
  return rows.flatMap((row): Relationship[] =>
    row.length === header.length && row.every((cell) => cell.length)
      ? [
          {
            label: row[0],
            value: row[column],
            identity: header[column],
            sections: [heading],
            proof: 'repeated segmented row rules and literal model column',
            useSourceOrder: true,
            unresolved:
              'Review the specification summary against scope and restrictions in the full publication.',
          },
        ]
      : [],
  );
}

/** Bind the printed type axis by both endpoints of the model-owned voltage range.
 * Nearby values are axis labels only. The layout reader has no curve-line or
 * axis-intersection proof, so the labels cannot establish any load fraction. */
function inputDeratingAxis(document: DocumentExtractionArtifact, minimum: number, maximum: number) {
  const captions = document.blocks.filter(
    (block) => block.kind === 'text_block' && inputDeratingCaption.test(block.content ?? ''),
  );
  if (captions.length !== 1) return [];
  const page = captions[0].locator.page;
  const block = document.blocks.find(
    (item) => item.locator.page === page && item.locator.section === PDF_SOURCE_LAYOUT,
  );
  const layout = block && readLayout(document, block);
  if (!layout) return [];
  const select = (predicate: (item: Item) => boolean) => {
    const matches = layout.items.filter(predicate);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const caption = select((item) => item.upright && inputDeratingCaption.test(item.text));
  const horizontal = select((item) => item.upright && /^input voltage$/i.test(item.text));
  if (!caption || !horizontal) return [];
  const axes = layout.items
    .filter(
      (item) =>
        item.upright &&
        /^[A-Z] type:$/i.test(item.text) &&
        item.y > horizontal.y &&
        item.y < caption.y &&
        item.x < horizontal.x,
    )
    .map((type) => ({
      type,
      ticks: layout.items
        .filter(
          (item) =>
            item.upright &&
            /^\d+(?:\.\d+)?$/.test(item.text) &&
            sameLine(type, item) &&
            item.x >= type.x + type.width,
        )
        .sort((left, right) => left.x - right.x),
    }))
    .filter(
      ({ ticks }) =>
        ticks.length >= 3 &&
        Number(ticks[0].text) === minimum &&
        Number(ticks.at(-1)!.text) === maximum,
    );
  if (axes.length !== 1) return [];
  const [{ type, ticks }] = axes;
  const vertical = layout.items.filter(
    (item) =>
      !item.upright &&
      /^load \(%\)$/i.test(item.text) &&
      item.x >= type.x &&
      item.x < horizontal.x &&
      item.y > type.y &&
      item.y < caption.y,
  );
  // Three ticks establish a printed increasing axis row rather than one
  // isolated value or an isolated endpoint pair beside a different chart.
  if (
    vertical.length !== 1 ||
    ticks[0].x >= horizontal.x ||
    ticks.at(-1)!.x <= horizontal.x ||
    ticks.some((tick, index) => index > 0 && Number(tick.text) <= Number(ticks[index - 1].text))
  )
    return [];
  return [caption, horizontal, vertical[0], type, ...ticks];
}

function pvReferenceContext(layout: PdfSourceLayout, relationships: readonly Relationship[]) {
  const headings = layout.items.filter(
    (item) => item.upright && /^electrical characteristics$/i.test(item.text),
  );
  const declarations = layout.items.filter((item) =>
    /^STC:\s*\d+(?:\.\d+)?\s*W\s*\/\s*m²\s+irradiance,\s*-?\d+(?:\.\d+)?\s*°C\s+module temperature,\s*AM\s*\d+(?:\.\d+)?g?\s+spectrum(?: according to [\w .-]+)?$/i.test(
      item.text,
    ),
  );
  if (headings.length !== 1 || declarations.length !== 1) return undefined;
  const [heading] = headings;
  const [declaration] = declarations;
  const rows = relationships.filter(
    (row) =>
      row.identity.every((item) => glyphTop(item) < glyphBottom(heading)) &&
      [...row.label, ...row.value].every(
        (item) =>
          glyphBottom(item) > glyphTop(declaration) && glyphTop(item) < glyphBottom(heading),
      ),
  );
  if (!rows.length || new Set(rows.flatMap((row) => row.identity)).size !== 1) return undefined;
  const cells = rows.flatMap((row) => [...row.label, ...row.value]);
  const bottom = cells.reduce((last, cell) =>
    glyphBottom(cell) < glyphBottom(last) ? cell : last,
  );
  const left = Math.min(...cells.map((cell) => cell.x));
  const right = Math.max(...cells.map((cell) => cell.x + cell.width));
  // A horizontally stretched footer need not be upright according to PDF.js.
  // Its extent and the clear gap under the table bind it to the printed rows.
  if (
    declaration.x > left + declaration.height ||
    declaration.x + declaration.width < right ||
    layout.items.some(
      (peer) =>
        peer !== declaration &&
        peer.x < right &&
        peer.x + peer.width > left &&
        peer.y > declaration.y &&
        peer.y < bottom.y,
    )
  )
    return undefined;
  return { heading, declaration, rows };
}

/**
 * A vertically centered section label can sit below its first specification
 * rows. Bind it using the literal model matrix, the next input group, and the
 * ordered output/adjustment rows in the same repeated label column.
 */
function dcOutputSection(row: Relationship, rows: readonly Relationship[], items: readonly Item[]) {
  if (!/^(?:dc voltage|rated current|rated power)$/i.test(words(row.label))) return;
  const label = row.label[0];
  const identity = row.identity[0];
  if (!label || !identity) return;
  const headings = items.filter(
    (item) =>
      item.upright && item.x + item.width < label.x && /^(?:input|output)$/i.test(item.text),
  );
  const output = headings.find((item) => /^output$/i.test(item.text));
  const input = headings.find((item) => /^input$/i.test(item.text));
  if (headings.length !== 2 || !output || !input || output.x !== input.x || input.y >= output.y)
    return;
  const column = rows.filter(
    (item) => item.identity[0] === identity && item.label[0]?.x === label.x,
  );
  const find = (pattern: RegExp) => {
    const matches = column.filter((item) => pattern.test(words(item.label)));
    return matches.length === 1 ? matches[0]!.label[0] : undefined;
  };
  const dc = find(/^dc voltage$/i);
  const ratedI = find(/^rated current$/i);
  const ratedW = find(/^rated power$/i);
  const adjust = find(/^voltage adj(?:ustment)?\.? range$/i);
  const supply = find(/^(?:input )?voltage range(?: Note\.?\s*\d+)?$/i);
  if (
    !dc ||
    !ratedI ||
    !ratedW ||
    !adjust ||
    !supply ||
    !(
      identity.y > dc.y &&
      dc.y > ratedI.y &&
      ratedI.y > ratedW.y &&
      ratedW.y > output.y &&
      output.y > adjust.y &&
      adjust.y > supply.y &&
      supply.y > input.y
    )
  )
    return;
  return output;
}

export function qualifyPdfLayout(
  document: DocumentExtractionArtifact,
  block: DocumentBlock,
  target: DocumentQualificationTarget,
  version: '1.0.0' | '2.0.0' = '2.0.0',
  retainConditionalContext = false,
  qualifyDcOutput = false,
  qualifySharedRows = false,
  qualifyEngineeringRatings = false,
  progressiveProductEntry = false,
  explicitRatingRows = false,
  detailedPublication = false,
  ownedSpecifications = false,
  publicationReview = false,
  structuredRatings = false,
): readonly QualifiedFactArtifact[] {
  const layout = readLayout(document, block, ownedSpecifications);
  if (!layout || !document.source_acquisition || document.source_capture.kind !== 'source_capture')
    return [];
  // Rotated drawing annotations stay raw source evidence. They cannot supply an
  // upright table quantity, nor invalidate an independently bounded page column.
  // A rotated anchor inside a proposed row rejects that row conservatively.
  // Zero ascent and descent on e.g. a unit glyph or footer cannot supply
  // overlap evidence. Only allow ruled schedules whose own rows have real
  // metrics, and reject a missing-metric glyph crossing a quantity band.
  const noMetrics = layout.items.filter((i) => i.ascent === i.descent);
  const active = {
    ...layout,
    items: noMetrics.length ? [] : layout.items.filter((i) => i.upright),
  };
  const cells = rectangles(active);
  const painted = paintedRelationships(cells, target);
  const shared = qualifySharedRows ? paintedSharedRelationships(cells, target) : [];
  const coverBlock =
    ownedSpecifications &&
    block.locator.page !== 1 &&
    ((document.page_count === 2 && block.locator.page === 2) ||
      active.items.some((i) => /^maximum total current$/i.test(i.text)))
      ? document.blocks.find((b) => b.locator.page === 1 && b.locator.section === PDF_SOURCE_LAYOUT)
      : undefined;
  const coverLayout = coverBlock && readLayout(document, coverBlock);
  const sharedModule =
    coverLayout && document.page_count === 2 ? sharedPanelRatings(coverLayout, layout, target) : [];
  const companion = publicationReview
    ? [...sharedModule, ...moduleThermalRows(layout, sharedModule)]
    : sharedModule;
  // The bounded layout supplement omits isolated strokes. Such a stroke
  // cannot prove a table but can disprove a common value spanning two
  // variants. Older revisions consult the grid solely for that negative test.
  // The structured reader also requires independently closed grid cells for
  // positive proof that a common value spans the complete model axis.
  const vector =
    ownedSpecifications &&
    active.items.some((i) => /^(?:versions?|specifications|models?)\s*:?$/i.test(i.text))
      ? document.blocks.find(
          (b) =>
            b.locator.page === block.locator.page && b.locator.section === PDF_VECTOR_STRUCTURE,
        )
      : undefined;
  const grid = vector && readGrid(document, vector);
  const extraVector =
    structuredRatings &&
    !vector &&
    document.blocks.find(
      (b) => b.locator.page === block.locator.page && b.locator.section === PDF_VECTOR_STRUCTURE,
    );
  const structuredGrid = grid || (extraVector ? readGrid(document, extraVector) : undefined);
  const divisions = grid?.rules.filter((r) => r.a[0] === r.b[0]) ?? active.rules;
  const allowShared =
    !vector || (!!grid && divisions.length * active.items.length <= PDF_LAYOUT_COMPARISON_BUDGET);
  const centered =
    ownedSpecifications && allowShared
      ? commonRatings({ ...active, rules: divisions }, target)
      : [];
  const structured =
    structuredRatings && !noMetrics.length
      ? structuredPdfRows(
          active,
          structuredGrid,
          target,
          centered,
          (page) => {
            const other = document.blocks.find(
              (b) => b.locator.page === page && b.locator.section === PDF_SOURCE_LAYOUT,
            );
            return other ? readLayout(document, other) : undefined;
          },
          document,
        )
      : centered;
  // A cell may also be recognized by the early painted-table reader.
  // Reconcile by the original glyphs on all three axes. Comparing labels
  // alone discarded the order code and nearby function heading, and could
  // hide a second statement in another mode. Never drop an older qualifier.
  for (const [index, prior] of painted.entries()) {
    const same = (a: readonly PdfLayoutItem[], b: readonly PdfLayoutItem[]) =>
      a.length === b.length && a.every((x, k) => x === b[k]);
    const matches = structured.filter(
      (r) =>
        r.structured &&
        same(prior.identity, r.identity) &&
        same(prior.label, r.label) &&
        same(prior.value, r.value),
    );
    if (matches.length === 1) {
      const next = matches[0]!;
      painted[index] = {
        ...prior,
        ...next,
        sections: [...new Set([...prior.sections, ...next.sections])],
      };
    }
  }
  const specific = ownedSpecifications
    ? [
        ...ratedSchedules(layout, target).filter(
          (row) =>
            ![...row.identity, ...row.label, ...row.value].some((i) =>
              noMetrics.some((b) => b === i || Math.abs(b.y - i.y) <= Math.max(i.height, b.height)),
            ),
        ),
        ...versionColumns(active, target, cells, allowShared ? divisions : null),
        ...(coverLayout ? familySection(coverLayout, active, target) : []),
        ...structured,
        ...companion,
      ]
    : [];
  // A refused row in this schedule cannot fall back to the older layout
  // interpreter, which does not know right-aligned sections or their notes.
  const aligned =
    ownedSpecifications && isVersionedSpecification(active)
      ? []
      : alignedRelationships(active, target).filter(
          (row) =>
            !specific.some(
              (other) =>
                row.identity.some((id) => other.identity.includes(id)) &&
                row.value.some((item) => other.value.includes(item)),
            ),
        );
  const matrix = qualifyEngineeringRatings ? engineeringRatingMatrix(active, target, aligned) : [];
  // A name printed in a model axis cannot also own the entire page as a
  // standalone title. Otherwise the open-table seam joins all sibling cells
  // into one exact value. Recognize the axis even when its rows cannot be
  // partitioned. The original glyphs and sibling cells remain in extraction.
  const familyAxis =
    version === '2.0.0' &&
    active.items.some(
      (identity) =>
        literalIdentity([identity], target) &&
        active.items.some(
          (peer) =>
            peer !== identity &&
            sameLine(peer, identity) &&
            /^[A-Za-z][A-Za-z0-9._-]*\d[A-Za-z0-9._-]*$/.test(peer.text),
        ),
    );
  const ruled =
    painted.length || familyAxis ? [] : ruledRelationships(active, target, version === '2.0.0');
  const segmented =
    progressiveProductEntry && !painted.length && !familyAxis && !aligned.length
      ? segmentedSingleModelRows(active, target).filter(
          ({ label }) => !ruled.some((row) => words(row.label) === words(label)),
        )
      : [];
  const summary =
    retainConditionalContext && !painted.length && !aligned.length
      ? ruledSummaryRelationships(active, target)
      : [];
  const compressed = explicitRatingRows ? compressedVariantRows(active, target) : [];
  const fused = ownedSpecifications ? fusedRatingRows(active, compressed) : [];
  const owned =
    ownedSpecifications && explicitRatingRows
      ? adjacentOwnedSpecificationSection(active, target)
      : [];
  const moduleRows = publicationReview ? ownedModuleSchedule(layout, owned) : undefined;
  const pvRows = moduleRows ? [...moduleRows, ...moduleThermalRows(layout, moduleRows)] : [];
  const commonController =
    publicationReview &&
    specific.some((r) => r.unresolved === COMMON_CELL_REVIEW) &&
    document.blocks.some(
      (b) =>
        b.kind === 'text_block' &&
        b.locator.page === 1 &&
        /^solar charge controllers with maximum power point tracking$/i.test(b.content ?? ''),
    );
  const explicit = explicitRatingRows
    ? [
        ...identifiedSpecificationRows(active, target, detailedPublication, structuredRatings),
        ...(detailedPublication ? horizontalModelSchedule(active, target) : []),
        ...(moduleRows ? pvRows : owned),
        ...(ownedSpecifications ? orderedVariantCurrent(active, target) : []),
        ...labelledVariantAxisRows(active, target),
        ...compressed,
        ...fused,
        ...specific,
      ].filter(
        (row) =>
          ![...painted, ...shared, ...ruled, ...segmented, ...summary, ...aligned].some(
            (existing) =>
              row.structured
                ? existing.label.some((l) => row.label.includes(l)) &&
                  existing.value.some((v) => row.value.includes(v))
                : words(existing.label) === words(row.label),
          ),
      )
    : [];
  const relationships = [
    ...painted,
    ...shared.filter((row) => !painted.some((prior) => words(prior.label) === words(row.label))),
    ...ruled,
    ...segmented,
    ...summary,
    ...aligned.filter((r) => !painted.some((p) => words(p.label) === words(r.label))),
    ...explicit,
  ].filter((r) => {
    const row = [...r.label, ...r.value];
    return !layout.items.some(
      (i) =>
        !i.upright &&
        i.x >= Math.min(...row.map((j) => j.x)) &&
        i.x <= Math.max(...row.map((j) => j.x + j.width)) &&
        i.y >= Math.min(...row.map(glyphBottom)) &&
        i.y <= Math.max(...row.map(glyphTop)),
    );
  });
  if (!relationships.length && !matrix.length) return [];
  const used = new Set(
    relationships.flatMap((r) => [...r.label, ...r.value, ...r.identity, ...r.sections]),
  );
  const pvContext = retainConditionalContext
    ? pvReferenceContext(layout, relationships)
    : undefined;
  // Only actual note markers propose note scope. Other page text is retained in
  // extraction, not appended as an invented engineering condition on every row.
  const notes = layout.items.filter(
    (i) =>
      !used.has(i) &&
      !(
        ownedSpecifications &&
        /^\(\d{3}\)\s*\d{3}-\d{4}$/.test(i.text) &&
        layout.items.some((j) => j.y === i.y && /@\S+\.\w+$/.test(j.text))
      ) &&
      !/^notes?:?$/i.test(i.text) &&
      /^(?:notes?\b|\(?\d+\)[ .]|\d+\.\s|\*)/i.test(i.text),
  );
  const noteGroups = notes.map((note) => {
    const next = notes.filter((i) => i.y < note.y).sort((a, b) => b.y - a.y)[0];
    const items = layout.items.filter(
      (i) =>
        !used.has(i) &&
        i.x >= note.x &&
        i.y <= note.y &&
        i.y > (next?.y ?? -Infinity) &&
        i.height === note.height &&
        (sameLine(i, note) || i.font === note.font || (ownedSpecifications && i.y === note.y)),
    );
    // A complete paragraph is bounded by the next explicit note marker. Without
    // another marker only the same printed line is provable; footer prose cannot
    // be silently appended to the final note by vertical proximity.
    if (next) return { note, items };
    const lines = [...new Set(items.map((i) => i.y))].sort((a, b) => b - a);
    const complete: Item[] = [];
    for (const y of lines) {
      const line = items.filter((i) => i.y === y);
      complete.push(...line);
      if (/[.!?]["”']?\)?$/.test(words(line))) return { note, items: complete };
    }
    return {
      note,
      items: items.filter((i) => sameLine(i, note) || (ownedSpecifications && i.y === note.y)),
    };
  });
  const ref = artifactReference('document_extraction', document);
  const evidence = (
    role: QualifiedFactEvidence['role'],
    i: Item,
    kind?: 'source_semantic' | 'qualification_provenance' | 'unresolved',
  ): QualifiedFactEvidence => ({
    role,
    text: i.text,
    source_reference: document.source_capture,
    locator: i.location,
    ...(kind ? { context: qualifiedContext(kind, 'document-qualification') } : {}),
  });
  const ordinary = relationships.flatMap((r, index) => {
    // Wrapped cells have independent successive source items. Overlapping
    // font envelopes cannot reorder a continuation ahead of its first line.
    const rowText = (items: Item[]) =>
      r.useSourceOrder
        ? [...items]
            .sort((a, b) => a.location.ordinal! - b.location.ordinal!)
            .map((i) => i.text)
            .join(' ')
        : words(items);
    const label = rowText(r.label),
      value = rowText(r.value);
    const relevant: Item[] = [],
      unknown: Item[] = [];
    let deratingAxis: Item[] = [];
    const outputRow =
      qualifyDcOutput && aligned.includes(r) && !r.unresolved
        ? dcOutputSection(r, aligned, layout.items)
        : undefined;
    const referenceStc =
      pvContext?.rows.includes(r) &&
      /^(?:voltage open circuit voc\s*\(v\)|short circuit current isc\s*\(a\)|voltage mpp vmp\s*\(v\)|current mpp imp\s*\(a\)|power output\s*\(w\))$/i.test(
        label,
      )
        ? [pvContext.heading, pvContext.declaration]
        : undefined;
    for (const group of noteGroups) {
      if (r.scopedNotes?.includes(group.note)) continue;
      const note = words(group.items);
      const number = /^\(?([1-9]\d*)(?:\)|\.)/.exec(note)?.[1];
      const marker = number ? new RegExp(`\\bNote\\.?\\s*${number}\\b`, 'i') : undefined;
      if (/specifications?\s*(?:are\s*)?subject to change/i.test(note)) continue;
      const asterisk =
        r.progressive &&
        /^\*\s*\S/.test(note) &&
        noteGroups.filter(({ note: anchor }) => /^\*/.test(anchor.text)).length === 1 &&
        relationships.filter((row) => /\*$/.test(words(row.label))).length === 1;
      const referred =
        asterisk &&
        /^\*\s*refer to\s+([a-z]+\s+[a-z]+?)(?:s)?\s+(?:below|above|at)\b/i.exec(note)?.[1];
      if (referred) {
        const phrase = new RegExp(`\\b${referred.replace(/\s+/g, '\\s+')}s?\\b`, 'i');
        if (/\*$/.test(label) || phrase.test(label)) relevant.push(...group.items);
        continue;
      }
      if (
        /(?:all\s+(?:specifications|parameters|ratings)|unless\s+otherwise\s+(?:specified|mentioned))/i.test(
          note,
        )
      )
        relevant.push(...group.items);
      else if (marker && layout.items.some((i) => marker.test(i.text))) {
        if (marker.test(label)) relevant.push(...group.items);
      } else if (
        /^\d+\.\s*The power supply is considered as an independent unit, but the final equipment/i.test(
          note,
        ) &&
        /whole system complies with.*EMC directives/i.test(note)
      ) {
        if (/\bEM[CI]\b/i.test(label)) relevant.push(...group.items);
      } else if (
        /^\d+\.\s*The ambient temperature derating/i.test(note) &&
        /operating altitude higher than/i.test(note) &&
        /\d+\s*m\s*\(/i.test(note)
      ) {
        // Explicit altitude-dependent thermal derating constrains performance,
        // not mechanical dimensions. Preserve the complete statement without
        // inventing a derating calculation or a universal ambient limit.
        if (!/^(?:dimensions?|weight|mass|packing)$/i.test(label)) relevant.push(...group.items);
      } else if (/in the (.+?) section/i.test(note)) {
        const section = /in the (.+?) section/i.exec(note)![1];
        if (
          r.sections.some((s) => s.text.toLowerCase() === section.toLowerCase()) &&
          /power/i.test(label)
        )
          relevant.push(...group.items);
      } else unknown.push(...group.items);
    }
    if (
      version === '2.0.0' &&
      aligned.includes(r) &&
      (/^(?:nominal |rated )power$/i.test(label) || (outputRow && /^rated current$/i.test(label)))
    ) {
      // Close the cross-reference through another row in the same model column
      // and a caption in the same captured edition. The graph itself remains
      // unparsed. Its threshold, applicable operating domain and available
      // reduced power cannot be recovered from the caption or note alone.
      const inputNotes = aligned
        .filter((row) => row.identity[0] === r.identity[0])
        .map((row) => /^(?:input )?voltage range Note\.?\s*(\d+)$/i.exec(words(row.label))?.[1])
        .filter(Boolean);
      const candidates = noteGroups.filter(({ items }) => {
        const note =
          /^(\d+)\.\s*Derating may be needed under low input voltage\.\s*Please check the derating curve for more details\.$/i.exec(
            words(items),
          );
        return note && inputNotes.includes(note[1]);
      });
      if (
        candidates.length === 1 &&
        !r.sections.some((section) => /^input$/i.test(section.text)) &&
        aligned.some(
          (row) => row.identity[0] === r.identity[0] && /^DC VOLTAGE$/i.test(words(row.label)),
        ) &&
        document.blocks.some(
          (item) =>
            item.locator.kind === 'pdf' && inputDeratingCaption.test(item.content?.trim() ?? ''),
        )
      ) {
        relevant.push(...candidates[0].items);
        const inputRanges = aligned
          .filter(
            (row) =>
              row.identity[0] === r.identity[0] &&
              /^(?:input )?voltage range Note\.?\s*\d+$/i.test(words(row.label)),
          )
          .map((row) => ({
            row,
            range: /^(\d+(?:\.\d+)?)\s*(?:~|–|-)\s*(\d+(?:\.\d+)?)\s*V(?:dc)?$/i.exec(
              words(row.value),
            ),
          }))
          .filter(({ range }) => range !== null);
        if (retainConditionalContext && inputRanges.length === 1 && /power$/i.test(label)) {
          const [{ row, range }] = inputRanges;
          const chart = inputDeratingAxis(document, Number(range![1]), Number(range![2]));
          if (chart.length) deratingAxis = [...row.label, ...row.value, ...chart];
        }
        for (const item of candidates[0].items) {
          const index = unknown.indexOf(item);
          if (index >= 0) unknown.splice(index, 1);
        }
      }
    }
    const adjacentMarkers: Item[] = [];
    if (outputRow) {
      for (const item of unknown) {
        const number = /^Note\.?\s*(\d+)$/i.exec(item.text)?.[1];
        if (!number || r.label.some((labelItem) => sameLine(labelItem, item))) continue;
        const rows = layout.items.filter(
          (candidate) =>
            candidate.upright &&
            candidate.x === r.label[0]?.x &&
            candidate.x + candidate.width < item.x &&
            sameLine(candidate, item),
        );
        const notes = noteGroups.filter((group) => words(group.items).startsWith(`${number}.`));
        const sibling = rows.length === 1 ? rows[0].text : '';
        const note = notes.length === 1 ? words(notes[0].items) : '';
        if (
          (/^ripple\s*&\s*noise/i.test(sibling) && /ripple\s*&\s*noise are measured/i.test(note)) ||
          (/^voltage tolerance/i.test(sibling) && /tolerance\s*:\s*includes/i.test(note)) ||
          (/^peak (?:current|power)/i.test(sibling) &&
            /please refer to peak loading curves/i.test(note))
        )
          adjacentMarkers.push(item);
      }
    }
    const unbound = unknown.filter(
      (item) => !adjacentMarkers.includes(item) && !r.scopedNotes?.includes(item),
    );
    const resolved = ownedSpecifications ? resolvePublicationNotes(active, r, unbound) : undefined;
    const unresolved = resolved?.unresolved ?? unbound;
    // An exact order/model pair must recur as one complete entry under the
    // document's own battery heading. Neither a product name nor capacity
    // units prove the equipment role of a connected battery.
    const cover =
      ownedSpecifications &&
      r.orderCode &&
      r.model &&
      /^(?:energy|capacity\s+\d+\s*hr)$/i.test(label)
        ? document.blocks.filter((b) => b.kind === 'text_block' && b.locator.page === 1)
        : [];
    const entries = cover.filter(
      (b) =>
        b.content?.split(/\s*\|\s*/).length === 2 && b.content.split(/\s*\|\s*/)[0] === r.model,
    );
    const at = cover.findIndex((b) => /^battery models$/i.test(b.content ?? ''));
    const role =
      at >= 0 &&
      entries.length === 1 &&
      cover.indexOf(entries[0]) > at &&
      cover
        .slice(at + 1, cover.indexOf(entries[0]) + 1)
        .every((b) => /^\S+\s*\|\s*\S+$/.test(b.content ?? '')) &&
      entries[0].content?.split(/\s*\|\s*/)[1] === r.orderCode
        ? [cover[at], entries[0]]
        : [];
    const revised =
      role.length > 0 ||
      !!r.structured ||
      specific.includes(r) ||
      fused.includes(r) ||
      !!resolved?.declaration ||
      !!resolved?.conditions.length ||
      !!resolved?.context.length;
    const definition = specific.includes(r) ? capacityDefinition(r, layout, document) : undefined;
    const temperatureClause =
      revised && r.sections.findIndex((i) => /^\d+\.\s*all specifications\b/i.test(i.text));
    const joinedTemperature =
      typeof temperatureClause === 'number' && temperatureClause >= 0
        ? r.sections
            .slice(temperatureClause)
            .map((i) => i.text)
            .join(' ')
            .match(/^\d+\.\s*all specifications\b.*?°\s*C(?:\s*\/\s*[+-]?[\d.]+\s*°\s*F)?\./i)?.[0]
        : undefined;
    // A right-aligned I/O schedule alone says nothing about the function.
    // Require a cover naming the function and exactly this matrix's model
    // list, in the same order. Do not transfer it to a second operating mode.
    const front =
      joinedTemperature && r.scopedNotes?.length && /^(?:input|output)$/i.test(r.sections[0]?.text)
        ? document.blocks.filter((b) => b.kind === 'text_block' && b.locator.page === 1)
        : [];
    const axis = [
      r.identity[0],
      ...(r.scopedNotes ?? []).filter(
        (i) =>
          i !== r.identity[0] &&
          sameLine(i, r.identity[0]) &&
          /^[A-Za-z][A-Za-z0-9._-]*\d[A-Za-z0-9._-]*$/.test(i.text),
      ),
    ].sort((a, b) => a.x - b.x);
    const split =
      /^dc[-–/]ac$/i.test(front[0]?.content ?? '') && /^power$/i.test(front[1]?.content ?? '');
    const functionEnd = split ? 3 : 2;
    const functionHeading = front
      .slice(0, functionEnd)
      .map((b) => b.content)
      .join(' ');
    const coverEnd =
      functionEnd + (front[functionEnd]?.content?.toLowerCase() === 'pure sine wave' ? 1 : 0);
    // Restrictive prose is independent of the table. Keep a literal, complete
    // model list and its duration clause. Never infer an inclusive duration
    // from a strict bound, or borrow a sibling's pulse rating.
    const surge = specific.includes(r) && /^surge output power$/i.test(label);
    const restriction = surge
      ? surgeConditions(
          document.blocks,
          axis.map((i) => i.text),
        )
      : [];
    if (surge) {
      r.unresolved ??= restriction.length
        ? 'Which load pulse satisfies the published surge duration restriction? A strict limit excludes equality.'
        : 'What supported surge duration and recovery conditions apply to this load?';
    }
    const functionProof =
      /^dc[-–/]ac power inverter$/i.test(functionHeading) &&
      axis.length >= 2 &&
      axis.every((id, i) => id.text === front[coverEnd + i]?.content) &&
      !/^[A-Za-z][A-Za-z0-9._-]*\d[A-Za-z0-9._-]*$/.test(
        front[coverEnd + axis.length]?.content ?? '',
      ) &&
      !relevant.length &&
      !unresolved.length &&
      !r.unresolved
        ? front.slice(0, coverEnd + axis.length)
        : [];
    // The measurement note independently binds the printed output rating at
    // the reference input, load and ambient conditions. The original chart
    // remains attached with its locators. Its unread curve cannot supply a
    // lower-input available-power estimate or expand the rated reference point.
    const referenceRating =
      outputRow &&
      deratingAxis.length &&
      noteGroups.some(
        (group) =>
          group.items.every((item) => relevant.includes(item)) &&
          /\bmeasured at normal input\b.*\brated load\b.*\bambient temperature\b/i.test(
            words(group.items),
          ),
      );
    const base = buildQualifiedFactArtifact({
      source_capture: document.source_capture,
      source_acquisition: document.source_acquisition,
      document_extraction: ref,
      acquisition_candidate_id: document.acquisition_candidate_id,
      metadata: {
        source_wording: label,
        source_label: r.literalLabel ?? label,
        raw_value: r.literalValue ?? r.pairedOption ?? value,
        raw_identifier: r.orderCode ?? (revised ? r.model : undefined) ?? words(r.identity),
        ...(functionProof.length && joinedTemperature
          ? {
              conditions: [
                r.sections[0].text,
                functionHeading,
                joinedTemperature,
                ...r.sections
                  .filter((i) => /^\d+\.\s*all power ratings\b/i.test(i.text))
                  .map((i) =>
                    r.sections
                      .filter((j) => j.y === i.y && j.location.page === i.location.page)
                      .map((j) => j.text)
                      .join(' '),
                  ),
              ],
            }
          : {}),
        applicability:
          r.unresolved &&
          (r.uncertainOwner || r.unresolved === COMMON_CELL_REVIEW || companion.includes(r))
            ? { kind: 'unresolved', reason: r.unresolved }
            : r.orderCode
              ? {
                  kind: 'exact_mpn_or_sku',
                  value: r.orderCode,
                  reason: `${PDF_SOURCE_LAYOUT}: ${r.proof}`,
                }
              : {
                  kind: 'exact_product',
                  value: r.model ?? words(r.identity),
                  reason: `${PDF_SOURCE_LAYOUT}: ${r.proof}; no SKU attestation`,
                },
        ...(value.match(/\((\d+(?:\.\d+)?\s*(?:seconds?|minutes?|ms))\)$/i)
          ? { duration: value.match(/\((\d+(?:\.\d+)?\s*(?:seconds?|minutes?|ms))\)$/i)![1] }
          : {}),
        ...(unresolved.length || r.unresolved || definition?.question
          ? {
              alternative_interpretations: [
                ...(unresolved.length ? ['Source note scope is unresolved.'] : []),
                ...(r.unresolved ? [r.unresolved] : []),
                ...(definition?.question ? [definition.question] : []),
              ],
            }
          : {}),
      },
      evidence: [
        ...r.identity.map((i) => evidence('subject', i)),
        ...r.identity.map((i) => evidence('applicability', i)),
        ...r.label.map((i) => evidence('label', i)),
        ...r.value.map((i) => evidence('value', i)),
        ...functionProof.map((b) => ({
          role: 'context' as const,
          text: b.content,
          source_reference: document.source_capture,
          locator: b.locator,
          context: qualifiedContext('qualification_provenance', 'document-qualification'),
        })),
        ...r.sections.map((i) => evidence('qualifier', i, 'source_semantic')),
        ...(joinedTemperature && typeof temperatureClause === 'number'
          ? [
              {
                ...evidence('qualifier', r.sections[temperatureClause], 'source_semantic'),
                text: joinedTemperature,
              },
            ]
          : []),
        ...[
          ...role,
          ...(definition?.evidence ?? []),
          ...restriction,
          ...(r.restrictions ?? []),
        ].map((b) => ({
          role: 'qualifier' as const,
          text: b.content,
          source_reference: document.source_capture,
          locator: b.locator,
          context: qualifiedContext('source_semantic', 'document-qualification'),
        })),
        ...(r.scopedNotes ?? [])
          .filter((i) => !r.sections.includes(i))
          .map((i) => evidence('context', i, 'qualification_provenance')),
        ...(resolved?.context ?? []).map((i) => evidence('context', i, 'qualification_provenance')),
        ...(resolved?.conditions ?? []).map((i) => evidence('qualifier', i, 'source_semantic')),
        ...(resolved?.declaration && (resolved.conditions[0] ?? r.sections[0])
          ? [
              {
                ...evidence(
                  'qualifier',
                  resolved.conditions[0] ?? r.sections[0],
                  'source_semantic',
                ),
                text: resolved.declaration,
              },
            ]
          : []),
        ...(outputRow
          ? [
              {
                ...evidence('context', outputRow, 'qualification_provenance'),
                note: PDF_DC_OUTPUT_SCOPE,
              },
            ]
          : []),
        ...adjacentMarkers.map((i) => evidence('context', i, 'qualification_provenance')),
        ...(referenceStc?.map((item) => evidence('qualifier', item, 'source_semantic')) ?? []),
        ...relevant.map((i) => evidence('qualifier', i, 'source_semantic')),
        // Keep the complete scoped paragraph as well as every original fragment
        // locator. Sorting semantic condition strings must not detach a unit
        // glyph from its number or reorder a wrapped engineering constraint.
        ...noteGroups
          .filter((g) => g.items.length > 1 && g.items.every((i) => relevant.includes(i)))
          .map((g) => ({
            ...evidence('qualifier', g.items[0], 'source_semantic'),
            text: words(g.items),
          })),
        ...unresolved.map((i) => evidence('qualifier', i, 'unresolved')),
        ...deratingAxis.map((i) => ({
          ...evidence(
            referenceRating ? 'context' : 'qualifier',
            i,
            referenceRating ? 'qualification_provenance' : 'unresolved',
          ),
          note: 'Printed input derating axes and type applicability. Curve coordinates, available output and full operating limits require review.',
        })),
        {
          role: 'context',
          text: `${PDF_SOURCE_LAYOUT}: ${r.proof}`,
          ...(r.structured ? { note: STRUCTURED_RATING } : {}),
          source_reference: ref,
          locator: { ...block.locator, row: index + 1 },
          context: qualifiedContext('qualification_provenance', 'document-qualification'),
        },
      ],
      qualifier: PDF_SOURCE_LAYOUT,
      qualifier_version:
        publicationReview &&
        (pvRows.includes(r) ||
          companion.includes(r) ||
          (commonController && r.unresolved === COMMON_CELL_REVIEW))
          ? PDF_PV_SCOPE
          : revised
            ? PDF_RATING_SCHEDULE
            : r.pairedOption
              ? PDF_ORDERED_VARIANT_CURRENT
              : r.namedSpecificationSection
                ? PDF_OWNED_SPECIFICATION_SECTION
                : r.explicitRatingRow
                  ? detailedPublication
                    ? DETAILED_RATING_ROW
                    : EXPLICIT_RATING_ROW
                  : r.progressive
                    ? PROGRESSIVE_PRODUCT_ENTRY
                    : r.orderCode
                      ? PDF_PAINTED_SHARED_ROW_REVISION
                      : deratingAxis.length
                        ? `${version}+pdf-input-derating-axis.v1`
                        : referenceStc
                          ? `${version}+pdf-pv-reference-context.v1`
                          : version,
      qualification_state:
        r.uncertainOwner || r.unresolved === COMMON_CELL_REVIEW || companion.includes(r)
          ? 'ambiguous'
          : 'structurally_supported',
    });
    // Literal tuple fan-out is source selection, not a calculated dimension or
    // guessed orientation. Consume the entire one-unit tuple and its explicit
    // W/D/H permutation; alternate units, L axes, multipart/installed scopes and
    // incomplete declarations remain the original unsplit qualified evidence.
    const tuple =
      /^(\d+(?:\.\d+)?)\s*[x*×]\s*(\d+(?:\.\d+)?)\s*[x*×]\s*(\d+(?:\.\d+)?)\s*(mm|cm|in|inch)\s*\(\s*([WDH])\s*[x*×]\s*([WDH])\s*[x*×]\s*([WDH])\s*\)$/i.exec(
        value,
      );
    if (
      !/^dimensions?$/i.test(label) ||
      !tuple ||
      new Set(tuple.slice(5, 8).map((s) => s.toUpperCase())).size !== 3 ||
      r.sections.some((i) => /accessor|shunt|installed|mounting/i.test(i.text))
    )
      return [base];
    const axes: Readonly<Record<string, string>> = { W: 'Width', D: 'Depth', H: 'Height' };
    return [
      base,
      ...tuple.slice(5, 8).map((axis, n) =>
        buildQualifiedFactArtifact({
          ...base,
          source_capture: document.source_capture,
          metadata: {
            ...base.metadata,
            source_label: axes[axis.toUpperCase()],
            source_wording: label,
            raw_value: `${tuple[n + 1]} ${tuple[4]}`,
          },
          evidence: [
            ...(base.evidence ?? []),
            {
              ...evidence('qualifier', r.value[0], 'source_semantic'),
              text: value,
              context: {
                ...qualifiedContext('source_semantic', 'document-qualification'),
                physical_scope: 'product_body',
              },
            },
          ],
        }),
      ),
    ];
  });
  const ratings = matrix.map(({ row, notes, notesHeading, headers, functionHeading }) => {
    const label = words(row.label);
    const raw = words(row.value);
    return buildQualifiedFactArtifact({
      source_capture: document.source_capture,
      source_acquisition: document.source_acquisition,
      document_extraction: ref,
      acquisition_candidate_id: document.acquisition_candidate_id,
      metadata: {
        source_wording: label,
        source_label: label,
        raw_value: raw,
        raw_identifier: words(row.identity),
        applicability: row.unresolved
          ? { kind: 'unresolved', reason: row.unresolved }
          : { kind: 'exact_product', value: words(row.identity), reason: row.proof },
        conditions: [
          ...row.sections.map((item) => item.text),
          functionHeading.text,
          ...notes.map(words),
        ],
        ...(row.unresolved ? { alternative_interpretations: [row.unresolved] } : {}),
      },
      evidence: [
        ...row.identity.map((item) => evidence('subject', item)),
        ...row.identity.map((item) => evidence('applicability', item)),
        ...headers.map((item) => evidence('context', item, 'qualification_provenance')),
        ...row.label.map((item) => evidence('label', item)),
        ...row.value.map((item) => evidence('value', item)),
        ...row.sections.map((item) => evidence('qualifier', item, 'source_semantic')),
        evidence('qualifier', functionHeading, 'source_semantic'),
        evidence('context', notesHeading, 'qualification_provenance'),
        ...notes.flatMap((line) =>
          line.map((item) => evidence('qualifier', item, 'source_semantic')),
        ),
      ],
      qualifier: PDF_ENGINEERING_RATING_MATRIX,
      qualifier_version: '1.0.0',
      qualification_state: row.unresolved ? 'ambiguous' : 'structurally_supported',
    });
  });
  return [...ordinary, ...ratings];
}
