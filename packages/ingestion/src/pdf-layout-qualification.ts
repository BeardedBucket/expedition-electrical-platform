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
import { PROGRESSIVE_PRODUCT_ENTRY } from './model-column-qualification.js';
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
interface Relationship {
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
}
export const PDF_DC_OUTPUT_SCOPE = 'pdf-dc-output-scope.v1';
export const PDF_PAINTED_SHARED_ROW_REVISION = '2.1.0';
export const PDF_ENGINEERING_RATING_MATRIX = 'pdf-engineering-rating-matrix.v1';
export const PDF_SHARED_RATING_REVIEW =
  'Confirm the centered value covers the requested model column.';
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
function readLayout(
  document: DocumentExtractionArtifact,
  block: DocumentBlock,
): PdfSourceLayout | undefined {
  if (
    !hasCompletePdfText(document) ||
    block.kind !== 'structured' ||
    block.locator.kind !== 'pdf' ||
    block.locator.section !== PDF_SOURCE_LAYOUT
  )
    return undefined;
  try {
    const data: unknown = JSON.parse(block.content ?? '');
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
        Number(i.ascent) <= Number(i.descent) ||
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
): readonly QualifiedFactArtifact[] {
  const layout = readLayout(document, block);
  if (!layout || !document.source_acquisition || document.source_capture.kind !== 'source_capture')
    return [];
  // Rotated drawing annotations stay raw source evidence. They cannot supply an
  // upright table quantity, nor invalidate an independently bounded page column.
  // A rotated anchor inside a proposed row rejects that row conservatively.
  const active = { ...layout, items: layout.items.filter((i) => i.upright) };
  const cells = rectangles(active);
  const painted = paintedRelationships(cells, target);
  const shared = qualifySharedRows ? paintedSharedRelationships(cells, target) : [];
  const aligned = alignedRelationships(active, target);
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
  const relationships = [
    ...painted,
    ...shared.filter((row) => !painted.some((prior) => words(prior.label) === words(row.label))),
    ...ruled,
    ...segmented,
    ...summary,
    ...aligned.filter((r) => !painted.some((p) => words(p.label) === words(r.label))),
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
        (sameLine(i, note) || i.font === note.font),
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
    return { note, items: items.filter((i) => sameLine(i, note)) };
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
    const unresolved = unknown.filter((item) => !adjacentMarkers.includes(item));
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
        source_label: label,
        raw_value: value,
        raw_identifier: r.orderCode ?? words(r.identity),
        applicability: r.orderCode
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
        ...(unresolved.length || r.unresolved
          ? {
              alternative_interpretations: [
                ...(unresolved.length ? ['Source note scope is unresolved.'] : []),
                ...(r.unresolved ? [r.unresolved] : []),
              ],
            }
          : {}),
      },
      evidence: [
        ...r.identity.map((i) => evidence('subject', i)),
        ...r.identity.map((i) => evidence('applicability', i)),
        ...r.label.map((i) => evidence('label', i)),
        ...r.value.map((i) => evidence('value', i)),
        ...r.sections.map((i) => evidence('qualifier', i, 'source_semantic')),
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
          source_reference: ref,
          locator: { ...block.locator, row: index + 1 },
          context: qualifiedContext('qualification_provenance', 'document-qualification'),
        },
      ],
      qualifier: PDF_SOURCE_LAYOUT,
      qualifier_version: r.progressive
        ? PROGRESSIVE_PRODUCT_ENTRY
        : r.orderCode
          ? PDF_PAINTED_SHARED_ROW_REVISION
          : deratingAxis.length
            ? `${version}+pdf-input-derating-axis.v1`
            : referenceStc
              ? `${version}+pdf-pv-reference-context.v1`
              : version,
      qualification_state: 'structurally_supported',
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
