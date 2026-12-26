import { readLayout } from './pdf-layout-qualification.js';
import { PDF_POSITIONED_SPECIFICATIONS } from './pdf-positioned-specifications.js';
import type { DocumentExtractionArtifact, QualifiedFactEvidence } from './production-contracts.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { ProductInterfaceScope } from './product-interface-scope.js';

// General table extraction deliberately drops the last pair before an
// unpaired tail (possible label or value wrap). A complete, dimensioned
// maximum at the same pitch and column origins can be proposed separately
// for a single switched circuit. Show the trailing marks for interpretation.
// Never infer contact duty, a live switching rating or a second circuit.
export function switchVoltage(doc: DocumentExtractionArtifact, scope: ProductInterfaceScope) {
  if (
    scope.token !== 'single_circuit_dc_switch' ||
    scope.family_review ||
    scope.holds.length ||
    doc.status !== 'extracted'
  )
    return [];
  const tables = doc.blocks.filter(
    (b) => b.kind === 'table' && b.locator.section === PDF_POSITIONED_SPECIFICATIONS,
  );
  if (tables.length !== 1) return [];
  const table = tables[0]!,
    cells = table.cells;
  if (!cells || !scope.evidence.some((e) => e.locator === cells[0]?.source_location.path))
    return [];
  const labels = doc.blocks.filter(
    (b) =>
      b.kind === 'text_block' &&
      /^(?:max(?:imum)?\.?\s+)?(?:contact\s+)?voltage rating\b/i.test(b.content ?? ''),
  );
  if (
    labels.length !== 1 ||
    !/^max(?:imum)?\.? (?:contact )?voltage rating:?$/i.test(labels[0]!.content!)
  )
    return [];
  const page = doc.blocks.find(
    (b) => b.locator.page === table.locator.page && b.locator.section === 'pdf-source-layout.v1',
  );
  const items = page && readLayout(doc, page)?.items;
  if (!items) return [];
  const index = items.findIndex((i) => i.location.path === labels[0]!.locator.path);
  const label = items[index],
    value = items[index + 1],
    left = items[index - 2],
    right = items[index - 1],
    above = items[index - 4];
  const match = /^(\d+(?:\.\d+)?)\s*(?:V|Volts?)\s*DC$/i.exec(value?.text ?? '');
  if (
    !label ||
    !value ||
    !left ||
    !right ||
    !above ||
    !match ||
    !Number.isFinite(Number(match[1])) ||
    Number(match[1]) <= 0 ||
    !cells.some(
      (c) => c.source_location.path === right.location.path && c.column === 2 && c.kind === 'data',
    ) ||
    ![above, left, right, label, value].every((i) => i.upright && i.height === label.height) ||
    left.x !== label.x ||
    right.x !== value.x ||
    value.x <= label.x + label.width ||
    left.y !== right.y ||
    label.y !== value.y ||
    above.y - left.y !== left.y - label.y ||
    left.y <= label.y ||
    !value.location.path
  )
    return [];
  const rest = items.slice(index + 2);
  const end = rest.findIndex((x) => x.height > label.height && x.x === label.x);
  const tail = end < 0 ? rest : rest.slice(0, end);
  if (tail.some((t) => t.y >= label.y || t.x >= value.x || t.x < label.x)) return [];
  // An unpaired continuation is safe for a provisional question only when
  // it starts another title at the label origin on the same row grid.
  if (
    tail.length &&
    (tail[0]!.x !== label.x ||
      label.y - tail[0]!.y !== left.y - label.y ||
      !/^\p{Lu}\p{L}+(?: \p{Lu}\p{L}+)+$/u.test(tail[0]!.text))
  )
    return [];
  const meaning: ConsumerMeaning = {
    quantity: 'max_contact_voltage',
    target: 'switch.maximum_contact_voltage_v',
    basis: 'absolute',
    value: Number(match[1]),
    unit: 'V',
    mode: 'all',
    domain: 'dc',
    direction: 'bidirectional',
    conditions: [],
    review: 'switch_voltage',
    publication_notes: tail.map((i) => i.text),
  };
  const evidence: QualifiedFactEvidence[] = [value, label, ...tail].map((v, i) => ({
    role: i === 0 ? 'value' : i === 1 ? 'label' : 'context',
    locator: v.location,
    text: v.text,
  }));
  return [
    { meaning, literal: value.text, locator: value.location.path, evidence, conflict: false },
  ];
}
