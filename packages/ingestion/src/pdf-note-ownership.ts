import type { PdfRatingRelationship as Row } from './pdf-layout-qualification.js';
import {
  sameLine,
  type PdfLayoutItem as Item,
  type PdfSourceLayout,
} from './pdf-layout-structure.js';

interface NoteOwnership {
  unresolved: Item[];
  context: Item[];
  conditions: Item[];
  declaration?: string;
}

// A condition must actually name each premise. In particular, the printed
// spectrum is retained verbatim. AM 1.5 does not establish AM 1.5G for a
// consumer that requires an explicit global reference spectrum.
export function isDeclaredStc(text: string): boolean {
  return !!declaredStc(text);
}
export function declaredStc(text: string) {
  const match =
    /^\*\s*Under Standard Test Conditions \(STC\) of irradiance of (\d+(?:\.\d+)?)\s*W\/m²,\s*spectrum AM\s*(\d+(?:\.\d+)?)G? and cell temperature of ([+-]?\d+(?:\.\d+)?)\s*°C\.$/i.exec(
      text,
    );
  if (
    !!match &&
    Number(match[1]) > 0 &&
    Number(match[2]) > 0 &&
    match.slice(1).every((n) => Number.isFinite(Number(n)))
  )
    return {
      irradiance: Number(match[1]),
      temperature: Number(match[3]),
      spectrum: 'AM ' + match[2] + (/G and cell/i.test(text) ? 'G' : ''),
    };
}

const dataHeading = /^electrical data\s*\|\s*(STC|NMOT)\*$/i;
const right = (item: Item) => item.x + item.width;
// Match the repeated model-axis parser's quarter-em typesetting allowance.
// It accommodates glyph rounding at a column edge, never a quantity tolerance.
const aligned = (a: Item, b: Item) => Math.abs(a.x - b.x) <= Math.min(a.height, b.height) / 4;

/** Paragraphs can cross font runs and include a raised square-metre symbol.
 * Recover original fragments first. A new paragraph, shifted left edge,
 * overlapping glyph, intervening column or larger heading cannot complete a
 * truncated sentence. Two em is a conservative upper bound for leading of
 * these same-size wrapped lines, not a general PDF line-spacing rule. */
function paragraph(items: readonly Item[], start: Item, edge: number) {
  const parts: Item[] = [];
  let first = start;
  let text = '';
  const column = items.filter((item) => item.x >= start.x - start.height / 4 && item.x < edge);
  for (;;) {
    // Some line boxes touch on consecutive baselines. A raised glyph has
    // a smaller type size. Do not repeat a full-size preceding line.
    const line = column
      .filter(
        (item) =>
          item.y === first.y ||
          (item.y > first.y && item.height < first.height && sameLine(item, first)),
      )
      .sort((a, b) => a.x - b.x);
    if (line[0] !== first || line.some((item) => !item.upright || right(item) > edge)) return;
    for (const [index, item] of line.entries()) {
      const previous = line[index - 1];
      if (previous && right(previous) - item.x > item.height / 4) return;
      if (item.y > first.y) {
        if (!item.text.match(/^2,?$/) || !text.endsWith('W/m') || item.height >= first.height)
          return;
        text += item.text.replace('2', '²');
      } else {
        if (item.height !== start.height) return;
        if (text.endsWith('-') && !index) text = text.slice(0, -1);
        else if (text && !/^[,-]/.test(item.text)) text += ' ';
        text += item.text;
      }
      parts.push(item);
    }
    if (text.endsWith('.')) return { parts, text };
    const next = column
      .filter((item) => item.y < first.y)
      .sort((a, b) => b.y - a.y || a.x - b.x)[0];
    if (
      !next ||
      !aligned(start, next) ||
      first.y - next.y > 2 * start.height ||
      /^\*/.test(next.text)
    )
      return;
    first = next;
  }
}

/** The two printed temperatures describe a single condition. An isolated
 * number followed by "SPECIFICATIONS" is only a section number when its
 * own numbered subsection encloses this table. */
function specificationSection(items: readonly Item[], row: Row, marker: Item) {
  const chapter = /^(\d+)\.\s+(?:Electrical )?Specifications$/i.exec(marker.text)?.[1];
  const [first] = row.sections;
  const [identity] = row.identity;
  if (
    !chapter ||
    !first ||
    !identity ||
    !aligned(marker, first) ||
    marker.height <= first.height ||
    !(marker.y > first.y && first.y > identity.y) ||
    items.some((item) => item !== marker && sameLine(item, marker))
  )
    return;
  const sections = items.filter(
    (item) =>
      aligned(item, marker) && item.y < first.y && item.y > identity.y && /^\d+\./.test(item.text),
  );
  if (
    sections.length !== 1 ||
    !sections[0].text.startsWith(chapter + '.') ||
    !/^\d+\.\d+\s+(?:Electrical )?Specifications$/i.test(sections[0].text)
  )
    return;
  let declaration = '';
  for (const item of [...row.sections].sort((a, b) => a.x - b.x)) {
    if (!item.upright || !sameLine(item, first)) return;
    if (item.text === 'o' && item.height < first.height && item.y > first.y) declaration += '°';
    else declaration += (declaration && !declaration.endsWith('°') ? ' ' : '') + item.text;
  }
  const temperatures =
    /^specifications (?:are )?(?:published|rated|measured) at ([+-]?\d+(?:\.\d+)?)\s*°C\s*\/\s*([+-]?\d+(?:\.\d+)?)\s*°F$/i.exec(
      declaration,
    );
  if (
    temperatures &&
    Number.isFinite(Number(temperatures[1])) &&
    (Number(temperatures[1]) * 9) / 5 + 32 === Number(temperatures[2])
  )
    return declaration;
}

/** Classify only positively linked markers. The legacy page-level collector
 * can mix two adjacent columns and omit superscripts. A successful join
 * retains all original fragments and the readable condition. Unknown markers
 * stay unresolved even if a different note has an established owner. */
export function resolvePublicationNotes(
  layout: PdfSourceLayout,
  row: Row,
  unknown: readonly Item[],
): NoteOwnership {
  const result: NoteOwnership = { unresolved: [...unknown], conditions: [], context: [] };
  if (!row.explicitRatingRow || !unknown.length) return result;
  const { items } = layout;
  const [identity, axis] = row.identity;
  if (!identity) return result;
  const marker = unknown[0];
  if (unknown.length === 1) {
    const declaration = specificationSection(items, row, marker);
    if (declaration) return { unresolved: [], conditions: [], context: [marker], declaration };
    const marks = items.filter((item) => item.text.includes('*'));
    const headers = marks.filter(
      (item) =>
        /^models?\*\s*:?$/i.test(item.text) && sameLine(item, identity) && right(item) < identity.x,
    );
    if (
      marks.length === 2 &&
      headers.length === 1 &&
      marker.y < row.label[0].y &&
      !items.some((item) => item !== marker && sameLine(item, marker)) &&
      /^\*\s*Use appropriate (?:wire|conductor) size in accordance with [A-Z]+\.$/.test(marker.text)
    )
      return { unresolved: [], context: headers, conditions: [marker] };
  }
  const [heading] = row.sections;
  if (
    !heading ||
    !axis ||
    dataHeading.exec(heading.text)?.[1].toUpperCase() !== 'STC' ||
    !sameLine(identity, axis) ||
    !aligned(heading, identity)
  )
    return result;
  const edge = right(axis) + axis.height / 4;
  const headings = items
    .filter((item) => dataHeading.test(item.text) && aligned(item, heading))
    .sort((a, b) => b.y - a.y);
  const owner = (item: Item) => headings.filter((h) => h.y > item.y).at(-1);
  if (owner(identity) !== heading || owner(row.label[0]) !== heading) return result;
  const stars = items.filter((item) => /^\*/.test(item.text));
  const declarations = stars.filter(
    (item) =>
      aligned(item, heading) &&
      owner(item) === heading &&
      /^\*\s*Under Standard Test Conditions\b/i.test(item.text),
  );
  if (declarations.length !== 1 || declarations[0].y >= row.label[0].y) return result;
  const note = paragraph(items, declarations[0], edge);
  if (!note || !isDeclaredStc(note.text)) return result;
  // A period may be followed by another restriction on the next line.
  // Refuse the join if a same-size continuation falls within the paragraph
  // leading envelope but was not part of the complete reference grammar.
  const end = note.parts.at(-1)!;
  if (
    items.some(
      (item) =>
        aligned(item, heading) &&
        item.height === end.height &&
        item.y < end.y &&
        end.y - item.y <= 2 * end.height &&
        !/^\*/.test(item.text),
    )
  )
    return result;
  result.conditions.push(...note.parts);
  result.declaration = note.text;
  for (const star of stars) {
    if (star === declarations[0]) continue;
    const adjacent = star.x >= edge;
    const other = paragraph(items, star, adjacent ? Infinity : edge);
    if (!other) continue;
    const section = owner(star);
    if (
      aligned(star, heading) &&
      section &&
      section !== heading &&
      dataHeading.exec(section.text)?.[1].toUpperCase() === 'NMOT' &&
      /^\*\s*Under Nominal Module Operating Temperature \(NMOT\), irradiance of \d+(?:\.\d+)?\s*W\/m²,\s*spectrum AM\s*\d+(?:\.\d+)?G?,\s*ambient temperature [+-]?\d+(?:\.\d+)?\s*°C, wind speed \d+(?:\.\d+)?\s*m\/s\.$/i.test(
        other.text,
      )
    ) {
      result.context.push(section, ...other.parts);
    } else if (
      adjacent &&
      /^\*\s*For (?:more|detailed) information, please contact (?:[\p{L}-]+ )+representatives\.$/iu.test(
        other.text,
      )
    ) {
      result.context.push(...other.parts);
    } else if (
      aligned(star, heading) &&
      section &&
      star.y < note.parts.at(-1)!.y &&
      /^\*\s*(?:the )?specifications\b[^0-9]*\bmay (?:deviate|change)\b[^0-9]*\bwithout (?:further )?notice\.$/i.test(
        other.text,
      )
    ) {
      // Publication variability remains a source caveat, even though it
      // supplies no alternative numerical value or operating reference.
      result.conditions.push(...other.parts);
    }
  }
  const linked = new Set([...result.conditions, ...result.context]);
  result.unresolved = unknown.filter((item) => !linked.has(item));
  return result;
}

/** A flattened text run has no per-token coordinates. Partition it only
 * inside an independently established axis, between complete rows in that
 * same table. Every sibling must contribute one positive, unit-bearing
 * quantity. The evidence keeps the full original run, not a fabricated
 * cell locator. */
export function fusedRatingRows(layout: PdfSourceLayout, repeated: readonly Row[]): Row[] {
  const result: Row[] = [];
  const axes = new Set(repeated.map((row) => row.identity[1]));
  for (const axis of axes) {
    const peers = repeated.filter((row) => row.identity[1] === axis);
    if (!axis || peers.length < 3) continue; // Same independent-row proof as compressedVariantRows.
    const { identity, model, sections } = peers[0];
    const [prefix] = identity;
    const names = axis.text.split(' ').map((part) => prefix.text + '-' + part);
    if (!model) continue;
    const index = names.indexOf(model);
    if (index < 0 || new Set(names).size !== names.length) continue;
    const top = Math.max(...peers.map((row) => row.label[0].y));
    const bottom = Math.min(...peers.map((row) => row.label[0].y));
    const edge = right(axis) + axis.height / 4;
    const anchors = layout.items
      .filter(
        (item) =>
          sameLine(item, peers[0].label[0]) &&
          item.x >= axis.x - axis.height / 4 &&
          right(item) <= edge,
      )
      .sort((a, b) => a.x - b.x);
    if (anchors.length !== names.length || anchors[index] !== peers[0].value[0]) continue;
    const within = layout.items.filter(
      (item) =>
        item.y > bottom && item.y < top && item.x >= prefix.x - axis.height / 4 && item.x < edge,
    );
    const fusedLabel =
      /^(?:(?:Opt(?:imum)?\.? )?Operating (?:Current \(Imp\)|Voltage \(Vmp\))|Short Circuit Current \(Isc\))(?=\s|\d|$)/i;
    // A second model axis can change the column order within one section.
    // A fused row cannot prove equivalence to the preceding axis.
    if (
      within.some(
        (item) =>
          (aligned(item, axis) &&
            /^(?:\d+[A-Z][A-Z0-9]* ){2,}\d+[A-Z][A-Z0-9]*$/.test(item.text)) ||
          (aligned(item, prefix) &&
            !peers.some((row) => row.label.includes(item)) &&
            !fusedLabel.test(item.text)),
      )
    )
      continue;
    for (const first of within.filter((item) => aligned(item, prefix))) {
      const label = fusedLabel.exec(first.text)?.[0];
      if (!label || peers.some((row) => row.label.includes(first))) continue;
      const cells = within.filter((item) => sameLine(item, first)).sort((a, b) => a.x - b.x);
      if (
        cells[0] !== first ||
        cells.some(
          (item, i) =>
            !item.upright ||
            item.height !== first.height ||
            right(item) > edge ||
            (i > 0 && right(cells[i - 1]) >= item.x),
        )
      )
        continue;
      // Only the label may be fused to a number. Never join partial units,
      // missing decimal points or separated digit fragments across items.
      const unit = /Voltage/i.test(label) ? 'V' : 'A';
      const values = cells.flatMap((item, i) => {
        const literal = (i ? item.text : item.text.slice(label.length)).trim();
        if (!literal) return [];
        const tokens = literal.match(/\d+(?:\.\d+)?\s*[VA]/g);
        if (
          !tokens ||
          tokens.join(' ') !== literal ||
          tokens.some(
            (t) =>
              !t.endsWith(unit) ||
              !Number.isFinite(Number.parseFloat(t)) ||
              Number.parseFloat(t) <= 0,
          )
        )
          return [{ item, token: '' }];
        return tokens.map((token) => ({ item, token }));
      });
      if (
        values.length !== names.length ||
        values.some((v) => !v.token) ||
        (new Set(values.map((v) => v.item)).size === names.length && values[0].item !== first)
      )
        continue;
      // Check the start and end of every surviving glyph run against the
      // printed model slots. The label can consume the first anchor only.
      // Each run must cover its last slot but end before the next one.
      if (
        values.some(
          ({ item }, n) =>
            (item !== first && item !== values[n - 1]?.item && !aligned(item, anchors[n])) ||
            (item !== values[n + 1]?.item &&
              (right(item) <= anchors[n].x || right(item) > (anchors[n + 1]?.x ?? edge))),
        )
      )
        continue;
      result.push({
        label: [first],
        value: [values[index].item],
        literalLabel: label,
        literalValue: values[index].token,
        identity,
        model,
        sections,
        explicitRatingRow: true,
        proof: 'Complete ordered unit vector within repeated independent model columns.',
      });
    }
  }
  return result;
}
