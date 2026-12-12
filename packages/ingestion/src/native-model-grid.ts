import { parse, type DefaultTreeAdapterTypes } from 'parse5';
type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const elements = (n: Node): Element[] =>
  'childNodes' in n ? n.childNodes.filter((x): x is Element => 'tagName' in x) : [];
const content = (n: Node): string =>
  'value' in n ? n.value : 'childNodes' in n ? n.childNodes.map(content).join('') : '';
const text = (n: Node) => content(n).replace(/\s+/g, ' ').trim();

// Numeric superscript markers remain in the retained header. They do not form
// part of an order code. Other superscript content can be part of the identity.
const headerText = (n: Node): string => {
  if ('tagName' in n && n.tagName === 'sup' && /^\(\d+\)$/.test(text(n))) return '';
  return 'value' in n ? n.value : 'childNodes' in n ? n.childNodes.map(headerText).join('') : '';
};

function orderCodeHeader(cell: Element) {
  const source = headerText(cell).replace(/\s+/g, ' ').trim();
  const parsed = /^(.+) \(([A-Z0-9-]+(?:(?:, | and )[A-Z0-9-]+)*)\)$/i.exec(source);
  return parsed && { model: parsed[1], codes: parsed[2].split(/, | and /) };
}

function columnSpan(cell: Element): number {
  const raw = cell.attrs.find((attribute) => attribute.name === 'colspan')?.value ?? '1';
  const span = Number(raw);
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(span))
    throw new Error('Malformed source span');
  return span;
}
export interface NativeModelGridObservation {
  label: string;
  value: string;
  source_literal: string;
  start_byte: number;
  end_byte: number;
  model_literal: string;
  model_start_byte: number;
  model_end_byte: number;
  table_start_byte: number;
  table_end_byte: number;
  label_start_byte: number;
  label_end_byte: number;
  source_row: number;
  value_dom_column: number;
  source_conditions: string[];
  referenced_notes?: { text: string; start_byte: number; end_byte: number }[];
}

/** Native exact-column authoring experiment v1. Only one flat table, one source
 * header row and source-declared colspan ownership are supported. A span is an
 * explicit HTML fact, unlike visually aligned PDF text. Every row is validated
 * before returning any observations; nested, repeated, ragged or rowspan axes
 * reject the whole table. This isolated API does not change archived production
 * qualifiers or expand aliases. Full table context remains a human review hold. */
export function nativeModelGridObservations(
  bytes: Uint8Array,
  exactSourceModel: string,
  exactOrderCode?: string,
  retainDeviceSections = false,
): NativeModelGridObservation[] {
  const html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const tables: Element[] = [];
  const walk = (n: Node) => {
    if ('tagName' in n && n.tagName === 'table') tables.push(n);
    elements(n).forEach(walk);
  };
  walk(doc);
  const matches = (cell: Element) => {
    if (!exactOrderCode) return text(cell) === exactSourceModel;
    const candidate = orderCodeHeader(cell);
    return candidate?.model === exactSourceModel && candidate.codes.includes(exactOrderCode);
  };
  const candidates = tables.filter((t) => {
    const first = elements(t).flatMap((e) =>
      e.tagName === 'tr' ? [e] : ['thead', 'tbody'].includes(e.tagName) ? elements(e) : [],
    )[0];
    return first && elements(first).filter(matches).length === 1;
  });
  if (candidates.length !== 1) throw new Error('Unique exact source-model header table required');
  const table = candidates[0]!;
  const descendants = (n: Node): Element[] => elements(n).flatMap((e) => [e, ...descendants(e)]);
  if (descendants(table).some((e) => e.tagName === 'table'))
    throw new Error('Nested table unsupported');
  const rows = elements(table).flatMap((e) =>
    e.tagName === 'tr' ? [e] : ['thead', 'tbody', 'tfoot'].includes(e.tagName) ? elements(e) : [],
  );
  if (!rows.length || rows.some((r) => r.tagName !== 'tr')) throw new Error('Malformed rows');
  const header = elements(rows[0]!);
  if (
    header.length < 2 ||
    header.some(
      (c) =>
        c.tagName !== 'th' ||
        c.attrs.some(
          (a) =>
            (a.name === 'rowspan' || (!exactOrderCode && a.name === 'colspan')) && a.value !== '1',
        ),
    ) ||
    new Set(header.map(text)).size !== header.length
  )
    throw new Error('Unsupported source header axis');
  // A paired header must name the device itself, not a supported accessory or
  // compatible neighbor. Keep the ordinary model-header-pair device vocabulary
  // intentionally coupled here; prefix resemblance cannot confer ownership.
  const firstLabel = text(header[0]!);
  if (
    header.length === 2
      ? !/^(?:model|product|(?:battery )?monitor|inverter(?:[ /-]charger)?|(?:solar )?charge controller|charger|converter|battery|power station)$/i.test(
          firstLabel,
        )
      : firstLabel !== '' &&
        !/^(?:models?|sku|variants?|parameters?|specifications?)$/i.test(firstLabel)
  )
    throw new Error('Non-owning or unsupported model header class');
  const index = header.findIndex(matches);
  if (
    index < 1 ||
    columnSpan(header[0]!) !== 1 ||
    (exactOrderCode &&
      header
        .flatMap((cell) => orderCodeHeader(cell)?.codes ?? [])
        .filter((code) => code === exactOrderCode).length !== 1)
  )
    throw new Error('Model must own a unique value column');
  const boundaries = [0];
  for (const cell of header) boundaries.push(boundaries.at(-1)! + columnSpan(cell));
  const width = boundaries.at(-1)!;
  if (!Number.isSafeInteger(width)) throw new Error('Invalid header width');
  const start = boundaries[index]!;
  const end = boundaries[index + 1]!;
  const model = header[index]!,
    modelLoc = model.sourceCodeLocation,
    tableLoc = table.sourceCodeLocation;
  if (!modelLoc || !tableLoc) throw new Error('Missing source offsets');
  const byte = (offset: number) => Buffer.byteLength(html.slice(0, offset), 'utf8');
  const observations: NativeModelGridObservation[] = [];
  const notes = new Map<string, { text: string; start_byte: number; end_byte: number }[]>();
  for (const row of rows.slice(1)) {
    const cells = elements(row);
    if (
      !cells.length ||
      cells.some(
        (c) =>
          !['td', 'th'].includes(c.tagName) ||
          c.attrs.some((a) => a.name === 'rowspan' && a.value !== '1'),
      )
    )
      throw new Error('Unsupported row structure');
    // Some publishers put an explicitly marked note in a two-cell row with a
    // blank label and no declared colspan. Recognize only that shape. An
    // unmarked ragged row still invalidates the table's model axis.
    const noteCell = cells.length === 2 && !text(cells[0]) ? cells[1] : undefined;
    if (retainDeviceSections && noteCell && /^\*+\S/.test(text(noteCell))) {
      const loc = noteCell.sourceCodeLocation;
      if (!loc) throw new Error('Missing footnote offsets');
      const noteText = text(noteCell);
      const markers = [...noteText.matchAll(/(?:^|\s)(\*+)(?=\S)/g)];
      markers.forEach((marker, index) => {
        const mark = marker[1];
        const record = {
          text: noteText.slice(marker.index, markers[index + 1]?.index).trim(),
          start_byte: byte(loc.startOffset),
          end_byte: byte(loc.endOffset),
        };
        notes.set(mark, [...(notes.get(mark) ?? []), record]);
      });
      continue;
    }
    let column = 0;
    let selected: Element | undefined;
    for (const c of cells) {
      const span = columnSpan(c);
      if (span > width - column) throw new Error('Span outside source columns');
      if (
        column <= start &&
        end <= column + span &&
        boundaries.includes(column) &&
        boundaries.includes(column + span)
      )
        selected = c;
      column += span;
    }
    if (column !== width) throw new Error('Ragged source row');
    const label = text(cells[0]!);
    if (
      !label ||
      header.slice(1).some((c) => text(c) === label) ||
      /^(?:models?|sku|part number)$/i.test(label)
    )
      throw new Error('Repeated/competing model axis');
    // An unlabeled full-width divider can introduce an accessory or another
    // product. The SKU-qualified shape owns only rows under its initial axis.
    // Later sections still survive in the extraction and containing context.
    if (cells.length === 1) {
      // Known device-interface headings can continue the explicit SKU axis.
      // Unrecognized dividers (including accessory product headings) close it.
      // A section title never adds peer compatibility or protocol semantics.
      if (
        retainDeviceSections &&
        /^(?:communication (?:ports|interfaces)|i\s*\/?\s*o)$/i.test(label)
      )
        continue;
      if (exactOrderCode) break;
      continue;
    }
    if (!selected || selected === cells[0]) {
      // A partial model span can leave one observation unresolved without
      // invalidating independently bounded rows under the same header.
      if (retainDeviceSections && columnSpan(cells[0]) === 1) continue;
      throw new Error('No independent value ownership');
    }
    if (retainDeviceSections && !text(selected)) continue;
    const loc = selected.sourceCodeLocation;
    const labelLoc = cells[0]!.sourceCodeLocation;
    if (!loc || !labelLoc) throw new Error('Missing value/label offsets');
    observations.push({
      label,
      value: text(selected),
      source_literal: html.slice(loc.startOffset, loc.endOffset),
      start_byte: byte(loc.startOffset),
      end_byte: byte(loc.endOffset),
      model_literal: text(model),
      model_start_byte: byte(modelLoc.startOffset),
      model_end_byte: byte(modelLoc.endOffset),
      table_start_byte: byte(tableLoc.startOffset),
      table_end_byte: byte(tableLoc.endOffset),
      label_start_byte: byte(labelLoc.startOffset),
      label_end_byte: byte(labelLoc.endOffset),
      source_row: rows.indexOf(row) + 1,
      value_dom_column: cells.indexOf(selected) + 1,
      source_conditions: [
        'Full containing table, section headings and footnotes require independent human qualification',
      ],
    });
  }
  for (const observation of observations) {
    const marks = [...`${observation.label} ${observation.value}`.matchAll(/\*+(?=\s|$)/g)];
    const linked = marks.flatMap(([mark]) => {
      const candidates = notes.get(mark);
      return candidates?.length === 1 ? candidates : [];
    });
    if (linked.length) observation.referenced_notes = linked;
  }
  return observations;
}
