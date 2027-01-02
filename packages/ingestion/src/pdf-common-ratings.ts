import {
  sameLine,
  type PdfLayoutItem as Item,
  type PdfSourceLayout,
} from './pdf-layout-structure.js';
import type { PdfRatingRelationship } from './pdf-layout-qualification.js';
import type { DocumentQualificationTarget } from './production-contracts.js';

const center = (i: Item) => i.x + i.width / 2;
const end = (i: Item) => i.x + i.width;
const middle = (items: Item[]) => (items[0].x + end(items.at(-1)!)) / 2;
const words = (items: Item[]) => items.map((i) => i.text).join(' ');
const contiguous = (items: Item[]) =>
  items.length > 0 &&
  items.every(
    (i, index) =>
      i.upright &&
      i.y === items[0].y &&
      (!index || (end(items[index - 1]) <= i.x && i.x - end(items[index - 1]) <= i.height)),
  );
const heading = /^(?:specifications|models?|versions?)\s*:?$/i;
const quantity =
  /^(?:rated (?:battery \(output\)|charging) current|max(?:imum)? input voltage|input voltage range|max(?:imum)? input (?:short circuit )?current|min(?:imum)? battery voltage for operation|nominal battery voltage|recommended max (?:panel )?voc at stc|max(?:imum)? full power (?:operating )?ambient|operating temperature)\s*:?$/i;
const recommendation = /^max(?:imum)? recommended panel power\s*:?$/i;
export const PANEL_POWER_REVIEW =
  'Which panel configuration and operating conditions does this recommendation cover? It is not the controller’s rated output.';
export const COMMON_CELL_REVIEW =
  'Does this single centered cell span the requested model, or only a neighboring variant? Check the table boundaries for this edition.';

/** Resolve each cell directly under its own heading, not by indexing
 * whichever numbers happen to be present. Wraps in a sibling column may
 * refer to other models but cannot supply their wattage. A one-em gap is
 * the maximum accepted gap between printed quantity fragments. Half an em
 * of centering drift accommodates typesetting, never numerical tolerance. */
function panelCell(names: Item[], owner: Item, values: Item[], label: Item[]) {
  const byModel = names.map(() => [] as Item[]);
  for (const item of values) {
    const column = names.findIndex((name) => center(item) >= name.x && center(item) <= end(name));
    if (
      column < 0 ||
      !item.upright ||
      (column && item.x <= end(names[column - 1])) ||
      (column + 1 < names.length && end(item) >= names[column + 1].x)
    )
      return;
    byModel[column].push(item);
  }
  let selected: Item[] | undefined;
  let numeric = 0;
  for (const [index, cell] of byModel.entries()) {
    const model = names[index];
    cell.sort((a, b) => b.y - a.y || a.x - b.x);
    if (!cell.length) return;
    if (/^\(see\b[^()\d]*\)$/i.test(words(cell))) continue;
    if (
      !contiguous(cell) ||
      !sameLine(label[0], cell[0]) ||
      !/^\d+(?:\.\d+)?\s*W$/.test(words(cell)) ||
      Math.abs(middle(cell) - center(model)) > cell[0].height / 2
    )
      return;
    numeric++;
    if (model === owner) selected = cell;
  }
  return numeric >= 2 ? selected : undefined;
}

const unitMatches = (label: string, value: string) =>
  /current/i.test(label)
    ? /^\d+(?:\.\d+)?\s*A$/.test(value)
    : /temperature|ambient/i.test(label)
      ? /°C$/.test(value)
      : /range/i.test(label)
        ? /^\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?\s*V$/.test(value)
        : /^\d+(?:\.\d+)?\s*V$/.test(value);

/** In an unruled table, a shared value and a value in a single middle
 * column can have identical text geometry. Preserve the hypothesis, axis
 * and footnotes for review. Do not infer sharing from centering. */
export function commonRatings(
  { items, rules }: PdfSourceLayout,
  target: DocumentQualificationTarget,
): PdfRatingRelationship[] {
  const model = target.manufacturer_part_number ?? target.product_model;
  if (
    !model ||
    (target.target_identifier && target.target_identifier !== model) ||
    (target.product_model && target.product_model !== model)
  )
    return [];
  const owners = items.filter((i) => i.text === model);
  if (owners.length !== 1) return [];
  const owner = owners[0];
  const axis = items.filter((i) => sameLine(i, owner)).sort((a, b) => a.x - b.x);
  // A large heading can reach into the axis. It must be the only heading.
  const names = axis.filter((i) => !heading.test(i.text));
  if (
    names.length < 2 ||
    !names.includes(owner) ||
    new Set(names.map((n) => n.text)).size !== names.length ||
    names.some(
      (n, index) =>
        !n.upright ||
        !/^[a-z][a-z0-9._-]*\d[a-z0-9._-]*$/i.test(n.text) ||
        (index && names[index - 1].x + names[index - 1].width >= n.x),
    )
  )
    return [];
  const headings = items.filter(
    (i) =>
      heading.test(i.text) && i.x + i.width < names[0].x && Math.abs(i.y - owner.y) <= i.height,
  );
  if (headings.length !== 1) return [];
  const first = names[0],
    last = names.at(-1)!;
  // Require an otherwise unobstructed label column and repeated common
  // placements. Unequal model spans can move the axis center. Require
  // alignment to a second row instead of assuming equal column widths.
  const labels = items.flatMap((start) => {
    if (start.y >= owner.y || end(start) >= first.x || !/^[a-z]/i.test(start.text)) return [];
    const left = items
      .filter((i) => sameLine(i, start) && end(i) < first.x)
      .sort((a, b) => a.x - b.x);
    if (left[0] !== start) return [];
    const label = left.filter((i) => i.height === start.height);
    const name = words(label);
    if (!contiguous(label) || (!quantity.test(name) && !recommendation.test(name))) return [];
    return [{ start, label, name }];
  });
  if (
    !labels.length ||
    // As in the model-column reader, a quarter em absorbs rounding of
    // printed label origins, never differences between rating values.
    labels.some(
      ({ start }) =>
        Math.abs(start.x - labels[0].start.x) > Math.min(start.height, labels[0].start.height) / 4,
    ) ||
    new Set(labels.map((i) => i.name.toLowerCase().replace(/:$/, ''))).size !== labels.length
  )
    return [];
  if (
    items.some(
      (i) =>
        i.y < owner.y &&
        !axis.includes(i) &&
        i.y >= Math.min(...labels.map((l) => l.start.y)) &&
        (heading.test(i.text) ||
          (i.height >= owner.height &&
            i.x >= first.x &&
            /^[a-z][a-z0-9._-]*\d[a-z0-9._-]*$/i.test(i.text))),
    )
  )
    return [];
  const bottom = Math.min(...labels.map((l) => l.start.y));
  const markers = items.filter(
    (i) => i.y < bottom && i.x < first.x && /^\(\d+\)(?:\s|$)/.test(i.text),
  );
  const notes = markers
    .map((i) => items.filter((j) => j.y === i.y).sort((a, b) => a.x - b.x))
    .filter(
      (group) =>
        group.every((i) => i.upright) &&
        /^\(\d+\)\s+\S.+[.!?]$/.test(words(group)) &&
        markers.filter((i) => i.text.split(/\s+/)[0] === group[0].text.split(/\s+/)[0]).length ===
          1,
    );
  const exact: PdfRatingRelationship[] = [];
  const rows = labels.flatMap(({ start, label, name }): PdfRatingRelationship[] => {
    const line = items
      .filter((i) => sameLine(i, start) && !label.includes(i))
      .sort((a, b) => a.x - b.x);
    const marker = line.filter(
      (i) =>
        // Superscript ink may kern slightly into the final label glyph.
        // Its center must still fall after that label in its own column.
        center(i) >= end(label.at(-1)!) &&
        i.x < first.x &&
        i.height < start.height &&
        i.y > start.y &&
        /^\d+$/.test(i.text),
    );
    if (marker.length > 1) return [];
    const referenced = marker.length
      ? notes.filter((n) => words(n).startsWith('(' + marker[0].text + ') '))
      : [];
    if (marker.length && referenced.length !== 1) return [];
    const values = line.filter((i) => !marker.includes(i));
    const evidence = {
      label,
      identity: [owner],
      sections: [...marker, ...referenced.flat()],
      scopedNotes: [...headings, ...names, ...notes.flat()],
      explicitRatingRow: true,
    };
    if (recommendation.test(name)) {
      const value = panelCell(names, owner, values, label);
      // Even two apparently adjacent glyphs cannot be recombined across
      // an actual divider. This also covers a seam cutting the header.
      if (
        value &&
        !rules.some(
          ({ a, b }) =>
            a[0] === b[0] &&
            a[0] > Math.min(value[0].x, owner.x) &&
            a[0] < Math.max(end(value.at(-1)!), end(owner)) &&
            Math.min(a[1], b[1]) < owner.y &&
            Math.max(a[1], b[1]) > value[0].y,
        )
      )
        exact.push({
          ...evidence,
          value,
          unresolved: PANEL_POWER_REVIEW,
          proof:
            'Complete disjoint panel recommendation columns with individually centered printed wattages.',
        });
      return [];
    }
    if (!contiguous(values) || !unitMatches(name, words(values))) return [];
    if (
      values[0].x < first.x ||
      end(values.at(-1)!) > end(last) ||
      middle(values) <= center(first) ||
      middle(values) >= center(last) ||
      rules.some(
        ({ a, b }) =>
          a[0] === b[0] &&
          a[0] > center(first) &&
          a[0] < center(last) &&
          Math.min(a[1], b[1]) < values[0].y &&
          Math.max(a[1], b[1]) > values[0].y,
      )
    )
      return [];
    return [
      {
        ...evidence,
        value: values,
        unresolved: COMMON_CELL_REVIEW,
        proof: 'Literal model axis and repeated centered singletons without shared-cell proof.',
      },
    ];
  });
  // Three independent placements protect against a caption and a stray
  // value suggesting a repeated seam. No number of placements proves scope.
  // Half an em admits printed center rounding, never a column assignment.
  return exact.concat(
    rows.filter(
      (row) =>
        rows.filter(
          (other) =>
            Math.abs(middle(row.value) - middle(other.value)) <=
            Math.min(row.value[0].height, other.value[0].height) / 2,
        ).length >= 3,
    ),
  );
}
