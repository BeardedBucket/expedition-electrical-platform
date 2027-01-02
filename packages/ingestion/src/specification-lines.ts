import type { DocumentBlock, DocumentExtractionArtifact } from './production-contracts.js';
import { readLayout } from './pdf-layout-qualification.js';

export interface SpecificationLine {
  label?: DocumentBlock;
  value: DocumentBlock;
  heading: boolean;
}
function pairs(block: DocumentBlock): SpecificationLine[] | undefined {
  const cells = block.cells;
  if (
    !cells?.length ||
    cells.length % 2 ||
    cells.some(
      (c) =>
        (c.colspan ?? 1) !== 1 ||
        (c.rowspan ?? 1) !== 1 ||
        !c.source_location.path ||
        !c.value.trim(),
    )
  )
    return;
  const rows: SpecificationLine[] = [];
  for (let n = 0; n < cells.length; n += 2) {
    const left = cells[n]!,
      right = cells[n + 1]!;
    if (left.row !== right.row || left.column !== 1 || right.column !== 2 || left.row !== 1 + n / 2)
      return;
    const at = (c: typeof left): DocumentBlock => ({
      id: block.id,
      kind: 'table_cell',
      locator: c.source_location,
      content: c.value,
    });
    if (right.kind === 'header') {
      if (n !== 0 || left.kind !== 'header' || !columnTitles(left.value, right.value)) return;
    } else rows.push({ label: at(left), value: at(right), heading: false });
  }
  return rows;
}
function columnTitles(label: string, value: string) {
  return (
    /^(?:parameter|property|characteristic|specification|description)$/i.test(label.trim()) &&
    /^(?:value|rating|data)$/i.test(value.trim())
  );
}

// A schedule with two columns still needs row ownership. Read the retained
// geometry rather than pairing adjacent strings in PDF content stream order.
// Multiple values, spanning cells and other pages need a separate scope proof.
function sheet(document: DocumentExtractionArtifact) {
  const layouts = document.blocks.filter((b) => b.locator.section === 'pdf-source-layout.v1');
  if (layouts.length !== 1 || layouts[0]!.locator.page !== 1) return;
  const items = readLayout(document, layouts[0]!)?.items;
  if (!items?.length || items.some((i) => !i.upright || !i.location.path)) return;
  const raw = new Map(
    document.blocks.filter((b) => b.kind === 'text_block').map((b) => [b.locator.path, b]),
  );
  if (raw.size !== items.length) return;
  const ordered = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: SpecificationLine[] = [];
  let columns: number[] | undefined;
  for (let n = 0; n < ordered.length; n++) {
    const a = ordered[n]!,
      b = ordered[n + 1],
      first = raw.get(a.location.path);
    if (!first?.content) return;
    if (!b || b.y !== a.y) {
      lines.push({ heading: true, value: first });
      continue;
    }
    const second = raw.get(b.location.path);
    if (
      !second?.content ||
      a.x + a.width >= b.x ||
      ordered[n + 2]?.y === a.y ||
      (columns && (columns[0] !== a.x || columns[1] !== b.x))
    )
      return;
    columns = [a.x, b.x];
    if (!columnTitles(a.text, b.text)) lines.push({ label: first, value: second, heading: false });
    n++;
  }
  return lines;
}
export function specificationLines(
  blocks: readonly DocumentBlock[],
  document?: DocumentExtractionArtifact,
) {
  if (blocks.some((b) => b.kind === 'text_block')) return document && sheet(document);
  const visible = blocks.filter(
    (b) =>
      b.content?.trim() && b.locator.path && b.kind !== 'document_title' && b.kind !== 'structured',
  );
  const root = visible
    .find((b) => b.kind === 'heading' && b.heading_level === 1)
    ?.locator.path?.match(/^(.*\/main\[\d+\])\//)?.[1];
  if (!root) return;
  const lines: SpecificationLine[] = [];
  for (const b of visible) {
    if (!b.locator.path?.startsWith(root + '/')) return;
    if (b.kind === 'table') {
      const rows = pairs(b);
      if (!rows) return;
      lines.push(...rows);
    } else lines.push({ value: b, heading: b.kind === 'heading' });
  }
  return lines;
}
