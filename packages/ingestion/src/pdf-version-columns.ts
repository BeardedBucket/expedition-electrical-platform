import { REDACTED_PDF_RUN } from './pdf-geometry-encoding.js';
import {
  sameLine,
  type PdfLayoutItem as Item,
  type PdfSourceLayout,
} from './pdf-layout-structure.js';
import type { PdfRatingRelationship as Row } from './pdf-layout-qualification.js';
import type { DocumentQualificationTarget as Target } from './production-contracts.js';

type Cell = { left: number; right: number; bottom: number; top: number; items: Item[] };
const right = (i: Item) => i.x + i.width;
const byLine = (a: Item, b: Item) => b.y - a.y || a.x - b.x;
const phrase = (a: Item[]) => a.map((i) => i.text).join(' ');
const ordinal = (a: Item) => a.location.ordinal!;
const modelToken = /^[a-z][a-z0-9._-]*\d[a-z0-9._-]*$/i;
const amps = /^\d+(?:\.\d+)?\s*A$/;

// Never select a version by position, the first matching substring or a
// numeric suffix. Keep competing headers as qualification evidence.
function column(names: string[], target: Target) {
  if (
    names.length < 2 ||
    new Set(names).size !== names.length ||
    !names.every((name) => modelToken.test(name))
  )
    return -1;
  const requested = new Set(
    [target.product_model, target.target_identifier, target.manufacturer_part_number].filter(
      Boolean,
    ),
  );
  return requested.size === 1 ? names.findIndex((name) => requested.has(name)) : -1;
}

// Repeated touching horizontal strokes define a table even when there are no
// vertical borders. The ink width permits printed joins with PDF rounding.
// Adjacent charts, crossing items and standalone underlines cannot form cells.
function segmentedTables(layout: PdfSourceLayout): Cell[][][] {
  const lines = new Map<number, PdfSourceLayout['rules'][number][]>();
  for (const r of layout.rules) {
    if (!r.ink || r.a[1] !== r.b[1] || r.a[0] >= r.b[0]) continue;
    const line = lines.get(r.a[1]) ?? [];
    line.push(r);
    lines.set(r.a[1], line);
  }
  const runs = new Map<string, PdfSourceLayout['rules'][]>();
  for (const line of lines.values()) {
    line.sort((a, b) => a.a[0] - b.a[0]);
    if (
      line.length < 2 ||
      line.some((r, n) => n && Math.abs(line[n - 1].b[0] - r.a[0]) > (r.ink + line[n - 1].ink) / 2)
    )
      continue;
    const key = JSON.stringify(line.map((r) => [r.a[0], r.b[0]]));
    const run = runs.get(key) ?? [];
    run.push(line);
    runs.set(key, run);
  }
  // Header plus two corroborating rows require at least four strokes.
  return [...runs.values()]
    .filter((run) => run.length >= 4)
    .map((run) => {
      run.sort((a, b) => b[0].a[1] - a[0].a[1]);
      return run.slice(1).map((line, n) => {
        const top = run[n][0].a[1],
          bottom = line[0].a[1];
        const occupied = layout.items.filter(
          (i) => i.y < top && i.y > bottom && right(i) > line[0].a[0] && i.x < line.at(-1)!.b[0],
        );
        const cells = line.map((r) => ({
          left: r.a[0],
          right: r.b[0],
          bottom,
          top,
          items: occupied.filter((i) => i.x >= r.a[0] && right(i) <= r.b[0]).sort(byLine),
        }));
        // A spanning caption/label excludes every cell it touches. Other
        // columns retain their own independently enclosed headers.
        const crossed = occupied.filter((i) => !cells.some((c) => c.items.includes(i)));
        return cells.map((c) =>
          crossed.some((i) => i.x < c.right && right(i) > c.left) ? { ...c, items: [] } : c,
        );
      });
    });
}

function sharedVersions(layout: PdfSourceLayout, table: Cell[][], target: Target): Row[] {
  const [heading, section, ...data] = table;
  if (
    heading.length !== 2 ||
    !/^versions?$/i.test(phrase(heading[0].items)) ||
    section.length !== 2 ||
    !/^electrical(?: specifications| parameters)?$/i.test(phrase(section[0].items)) ||
    section[1].items.length
  )
    return [];
  const axis = heading[1],
    headers = [...axis.items].sort((a, b) => a.x - b.x);
  const selected = column(
    headers.map((h) => h.text),
    target,
  );
  // With a third, middle variant, even a centered value could be a
  // single-model exception. This rule requires a gap between two headers.
  const center = (axis.left + axis.right) / 2;
  if (
    selected < 0 ||
    headers.length !== 2 ||
    right(headers[0]) >= headers[1].x ||
    (headers[0].x + right(headers[0])) / 2 >= center ||
    (headers[1].x + right(headers[1])) / 2 <= center ||
    !sameLine(headers[0], headers[1])
  )
    return [];

  // A * declaration may relate two alternatives without naming their model
  // codes. Keep the pairing and its literal alternatives together for review.
  // Do not assign the first value to the first version. ** is a separate note.
  const side = layout.items.filter((i) => i.x >= axis.right && i.y < axis.bottom).sort(byLine);
  const star = side.filter((i) => /^\*[^*]/.test(i.text));
  const double = side.filter((i) => /^\*\*[^*]/.test(i.text));
  const pair =
    star.length === 1 &&
    double.length === 1 &&
    star[0].x === double[0].x &&
    star[0].y > double[0].y &&
    /^\*\s*(?:two|\d+) separate versions available:/i.test(star[0].text)
      ? side.filter((i) => i.y <= star[0].y && i.y > double[0].y && i.x >= star[0].x)
      : [];
  const separate =
    pair.length &&
    data.some((row) => row[1]?.items.some((i) => /\*\*$/.test(i.text))) &&
    /^\*\*\s*user selectable on both versions\.?$/i.test(double[0].text)
      ? [...pair, ...double]
      : [];

  const rows: Row[] = [];
  for (const cells of data) {
    if (cells.length !== 2 || !cells[1].items.length) break;
    const label = cells[0].items;
    const title = phrase(label);
    if (
      !/^(?:continuous power rating|peak power rating(?: \(\d+ minutes?\))?|dc input voltage|ac output voltage(?: \(rms\))?\*?|ac output frequency\*?|waveform)$/i.test(
        title,
      )
    )
      break;
    const values = cells[1].items;
    const v = values[0];
    // The singleton occupies the common printed value band only if it is
    // centered and no internal rule divides it. A value displaced toward
    // one variant does not supply a common family rating.
    if (
      values.length !== 1 ||
      !sameLine(v, label[0]) ||
      v.x >= center ||
      right(v) <= center ||
      Math.abs((v.x + right(v) - axis.left - axis.right) / 2) > v.height / 4 ||
      layout.rules.some(
        (r) =>
          r.a[0] === r.b[0] &&
          r.a[0] > axis.left &&
          r.a[0] < axis.right &&
          // Horizontal strokes may overrun the vertical outer stroke by
          // the ink at the two joining ends. Ignore that inset only outside
          // both headers and the value. An isolated rule between the models
          // still vetoes sharing even when the layout omitted it.
          !(
            (r.a[0] < Math.min(headers[0].x, v.x) && r.a[0] - axis.left <= 2 * r.ink) ||
            (r.a[0] > Math.max(right(headers[1]), right(v)) && axis.right - r.a[0] <= 2 * r.ink)
          ) &&
          Math.min(r.a[1], r.b[1]) < cells[1].top &&
          Math.max(r.a[1], r.b[1]) > cells[1].bottom,
      )
    )
      continue;
    const alternative = title.endsWith('*') || /\bor\b/i.test(v.text);
    rows.push({
      label,
      value: values,
      identity: [headers[selected]],
      sections: [...section[0].items, ...(alternative ? pair : [])],
      scopedNotes: [...heading[0].items, ...headers.filter((_, n) => n !== selected), ...separate],
      explicitRatingRow: true,
      proof:
        'versions listed together in a common ruled value cell with repeated centered electrical rows',
      ...(alternative
        ? {
            unresolved:
              'Which printed voltage and frequency pair belongs to this exact version, and how does the tolerance apply?',
          }
        : {}),
    });
  }
  // Corroborate the common band with a second independent rating.
  return rows.length >= 2 ? rows : [];
}

// A numbered column can identify a device rating even inside a cable sizing
// table. Numbered notes for other columns describe different quantities.
function numberedCurrent(layout: PdfSourceLayout, table: Cell[][], target: Target): Row[] {
  const headerIndex = table.findIndex(
    (cells) => cells[0] && /^model(?: no\.?)? \(1\)$/i.test(phrase(cells[0].items)),
  );
  if (headerIndex < 0) return [];
  const header = table[headerIndex],
    body = table.slice(headerIndex + 1);
  if (
    body.length < 2 ||
    body.some((row) => row.length !== header.length || row[0].items.length !== 1)
  )
    return [];
  const selected = column(
    body.map((row) => row[0].items[0].text),
    target,
  );
  if (selected < 0) return [];
  const noteTitle = layout.items.filter(
    (i) => i.y < body.at(-1)![0].bottom && /^notes for table [\d.]+$/i.test(i.text),
  );
  if (noteTitle.length !== 1) return [];
  const tableNumber = noteTitle[0].text.split(' ').at(-1);
  const captions = layout.items.filter(
    (i) => i.y > header[0].top && /^table ([\d.]+)\s/i.exec(i.text)?.[1] === tableNumber,
  );
  if (
    captions.length !== 1 ||
    layout.items.some((i) => i.y > header[0].top && i.y < captions[0].y && /^table\b/i.test(i.text))
  )
    return [];
  const notes = layout.items.filter((i) => i.y < noteTitle[0].y).sort(byLine);
  const markers = notes.filter(
    (i) => Math.abs(i.x - noteTitle[0].x) <= i.height / 4 && /^\d+\)/.test(i.text),
  );
  if (!markers.length) return [];
  const rows: Row[] = [];
  header.forEach((cell, index) => {
    const labels = cell.items;
    const labelEnd = labels.findIndex((i) => i.text.startsWith('('));
    const label = labels.slice(0, labelEnd);
    const ref = /^\(See Note (\d+)\) \((\d+)\)$/i.exec(phrase(labels.slice(labelEnd)));
    if (
      !ref ||
      Number(ref[2]) !== index + 1 ||
      !/^rated continuous dc input current$/i.test(phrase(label)) ||
      label.some((i, n) => n > 0 && ordinal(label[n - 1]) >= ordinal(i)) ||
      !body.every((row) => row[index].items.length === 1 && amps.test(row[index].items[0].text))
    )
      return;
    const marker = markers.filter((i) => i.text.startsWith(ref[1] + ')'));
    if (marker.length !== 1) return;
    const first = marker[0],
      next = markers[markers.indexOf(first) + 1];
    if (!next) return;
    const note = notes.filter((i) => i.y <= first.y && i.y > next.y);
    const described = /^\d+\)\s*Column (\d+)\b/i.exec(phrase(note));
    if (described?.[1] !== ref[2] || !/\brated continuous dc input current\b/i.test(phrase(note)))
      return;
    const unrelated = markers.filter((item, n) => {
      if (item === first) return false;
      const block = notes.filter((i) => i.y <= item.y && i.y > (markers[n + 1]?.y ?? -Infinity));
      const other = /^\d+\)\s*Columns? (\d+)(?: to (\d+))?\b/i.exec(phrase(block));
      return other && (Number(other[1]) > index + 1 || Number(other[2] ?? other[1]) < index + 1);
    });
    rows.push({
      label,
      value: body[selected][index].items,
      identity: body[selected][0].items,
      useSourceOrder: true,
      sections: note,
      scopedNotes: [
        ...new Set([
          ...header[0].items,
          ...labels.slice(labelEnd),
          ...captions,
          ...noteTitle,
          ...unrelated,
          ...header.flatMap((c) => c.items.filter((i) => /^Note \d+\)$/i.test(i.text))),
        ]),
      ],
      proof: 'numbered current column, explicit column note and repeated ruled model rows',
      explicitRatingRow: true,
    });
  });
  return rows;
}

// Printed columns can be multi-line, with unpainted body rows. The complete
// header rectangle owns the prefix and suffix, not their extraction order.
// Anchor on continuous bounds, and stop when another full-width band begins.
export function paintedParameters(
  layout: PdfSourceLayout,
  target: Target,
  cells: readonly Cell[],
): Row[] {
  const starts = cells.filter(
    (c) => c.items.length === 1 && /^parameters?$/i.test(c.items[0].text),
  );
  if (starts.length !== 1) return [];
  const start = starts[0],
    columns = cells
      .filter((c) => c.top === start.top && c.bottom === start.bottom && c.left >= start.right)
      .sort((a, b) => a.left - b.left);
  if (columns.some((c, n) => n && c.left < columns[n - 1].right)) return [];
  const ids = columns.map((c) => [...c.items].sort(byLine));
  if (
    ids.some(
      (a) =>
        a.length !== ids[0].length ||
        (a.length !== 1 &&
          !(
            a.length === 2 &&
            /^[a-z]+$/i.test(a[0].text) &&
            /^\d/.test(a[1].text) &&
            a[0].y > a[1].y &&
            a[0].text === ids[0][0].text
          )),
    )
  )
    return [];
  const names = ids.map((a) => a.map((i) => i.text).join(''));
  const selected = column(names, target);
  if (selected < 0) return [];
  const bands = cells
    .filter(
      (c) => c.left === start.left && c.right >= columns.at(-1)!.right && c.top <= start.bottom,
    )
    .sort((a, b) => b.top - a.top);
  if (!bands.length || !/^electrical parameters$/i.test(phrase(bands[0].items))) return [];
  const range = layout.items
    .filter(
      (i) =>
        i.y < bands[0].bottom &&
        i.y > (bands[1]?.top ?? -Infinity) &&
        i.x >= start.left &&
        i.x <= columns.at(-1)!.right,
    )
    .sort(byLine);
  const labels = range.filter((i) => right(i) <= start.right);
  const aligned = range.filter((i) => i.x >= columns[0].left);
  if (
    labels.length + aligned.length !== range.length ||
    labels.some((i) => /^(?:mode|model|variant|versions?|parameters?)\b/i.test(i.text))
  )
    return [];
  const identity = ids[selected],
    model = names[selected];
  const common = {
    identity,
    model,
    explicitRatingRow: true,
    sections: bands[0].items,
    scopedNotes: [...start.items, ...ids.filter((_, n) => n !== selected).flat()],
  };
  const rows: Row[] = [];
  for (let n = 0; n < labels.length; n++) {
    const label = /^rated (?:charg(?:e|ing)|discharg(?:e|ing)) current$/i.test(labels[n].text)
      ? [labels[n]]
      : [labels[n], labels[n + 1]].filter(Boolean);
    const title = phrase(label);
    const currents = /^rated (?:charg(?:e|ing)|discharg(?:e|ing)) current$/i.test(title);
    const power = /^pv rated charge power$/i.test(title);
    const operating = /^controller working voltage range$/i.test(title);
    const voc = /^max\.? pv open circuit voltage$/i.test(title);
    if (!currents && !power && !operating && !voc) continue;
    const above = labels[n - 1],
      below = labels[n + label.length],
      last = label.at(-1)!;
    if (!above || !below || (label.length === 2 && (label[0].x !== last.x || label[0].y <= last.y)))
      continue;
    const items = aligned.filter(
      (i) => i.y < (above.y + label[0].y) / 2 && i.y > (below.y + last.y) / 2,
    );
    if (operating) {
      if (items.length === 1 && centered(items, columns))
        rows.push({
          ...common,
          label,
          value: items,
          proof: 'single centered working range below the model axis',
          unresolved:
            'Does the working range cover every listed controller and which operating terminals does it constrain?',
        });
      continue;
    }
    if (voc) {
      const after = labels[n + 3];
      const next =
        after && /^mppt voltage range$/i.test(below.text) && below.x === label[0].x
          ? {
              label: below,
              items: aligned.filter(
                (i) => i.y < (last.y + below.y) / 2 && i.y > (below.y + after.y) / 2,
              ),
            }
          : undefined;
      rows.push(...voltageGroups(layout, columns, selected, items, label, common, next));
      continue;
    }
    const expected = power ? label.length : 1;
    const slots = columns.map((c) => items.filter((i) => i.x >= c.left && right(i) <= c.right));
    if (
      slots.flat().length !== items.length ||
      slots.some(
        (slot, index) =>
          slot.length !== expected ||
          slot.some(
            (i, k) =>
              // A censored slot retains its original geometry. It can
              // establish spacing but cannot lend its text to any fact.
              !centered([i], [columns[index]]) ||
              (i.text.includes(REDACTED_PDF_RUN) && i.y === label[k].y
                ? false
                : power
                  ? !/^\d+(?:\.\d+)?\s*W\s*\/\s*\d+(?:\.\d+)?\s*V$/.test(i.text) ||
                    i.y !== label[k].y
                  : !amps.test(i.text) ||
                    i.y > label[0].y ||
                    i.y < last.y ||
                    i.y !== slots[0][0].y),
          ),
      )
    )
      continue;
    for (const point of slots[selected]) {
      if (point.text.includes(REDACTED_PDF_RUN)) continue;
      rows.push({
        ...common,
        label,
        value: [point],
        // Presentation only. Keep adjacent model/value pairs on the already
        // validated axis, outside qualified facts and their replay digests.
        adjacent: [selected - 1, selected + 1].flatMap((index) =>
          slots[index] &&
          !slots[index][slots[selected].indexOf(point)]!.text.includes(REDACTED_PDF_RUN)
            ? [
                {
                  model: names[index],
                  header: ids[index],
                  value: slots[index][slots[selected].indexOf(point)],
                },
              ]
            : [],
        ),
        // Each printed operating point has its own locator. Keep the
        // neighboring alternative available as context, never as its value.
        ...(power
          ? {
              scopedNotes: [
                ...common.scopedNotes,
                ...slots[selected].filter((i) => i !== point && !i.text.includes(REDACTED_PDF_RUN)),
              ],
            }
          : {}),
        proof:
          'complete electrical row, one centered quantity per printed model column and operating point',
      });
    }
  }
  return rows;
}

// Printed centers can move with rounded font advances. A quarter em matches
// the existing aligned-column guard. This never widens a column boundary.
function centered(items: Item[], cells: Cell[]) {
  const first = items[0],
    last = items.at(-1)!;
  return (
    Math.abs((first.x + right(last) - cells[0].left - cells.at(-1)!.right) / 2) <= first.height / 4
  );
}

// Some manuals group several columns under each of two voltage classes,
// then print different limits at two temperatures. Both lines must have
// the same unique partition and the same two marker-to-note links. Without
// merged-cell borders this remains a scoped question, never a port limit.
function voltageGroups(
  layout: PdfSourceLayout,
  columns: Cell[],
  selected: number,
  items: Item[],
  label: Item[],
  common: Pick<Row, 'identity' | 'model' | 'explicitRatingRow' | 'sections' | 'scopedNotes'>,
  next?: { label: Item; items: Item[] },
): Row[] {
  // A raised marker can overlap the text envelope of the previous line.
  // Its baseline must remain strictly nearer the line it would qualify.
  const middle = (label[0].y + label[1].y) / 2;
  const lines = label.map((l, n) =>
    items
      .filter((i) => sameLine(i, l) && (n ? i.y < middle : i.y > middle))
      .sort((a, b) => a.x - b.x),
  );
  if (
    items.length !== 8 ||
    lines.some(
      (line) =>
        line.length !== 4 ||
        !/^\d+V$/.test(line[0].text) ||
        !/^\d+V$/.test(line[2].text) ||
        line[1].text !== line[3].text ||
        line[1].text.length !== 1,
    ) ||
    lines[0][1].text === lines[1][1].text
  )
    return [];
  // A superscript may be centered as part of the cell or appended to the
  // centered value. Allow half an em for this secondary, guarded hypothesis.
  const marked = (number: Item, marker: Item, cells: Cell[]) =>
    Math.abs((number.x + right(marker) - cells[0].left - cells.at(-1)!.right) / 2) <=
    number.height / 2;
  const splits = columns
    .map((_, n) => n)
    .filter(
      (n) =>
        n > 0 &&
        lines.every(
          (line) =>
            right(line[1]) <= columns[n - 1].right &&
            line[2].x >= columns[n].left &&
            marked(line[0], line[1], columns.slice(0, n)) &&
            marked(line[2], line[3], columns.slice(n)),
        ),
    );
  if (splits.length !== 1) return [];
  const side = selected < splits[0] ? 0 : 2;
  const notes = lines.map((line) => {
    const matches = layout.items.filter(
      (i) => i.y < label[1].y && i.x < label[0].x && i.text === line[1].text,
    );
    if (matches.length !== 1) return [];
    const found = layout.items
      .filter((i) => i.y === matches[0].y && i.x >= matches[0].x)
      .sort((a, b) => a.x - b.x);
    return /^At (?:minimum operating|[+-]?\d+\s*℃) environment temperature\.?$/i.test(
      phrase(found.slice(1)),
    )
      ? found
      : [];
  });
  if (notes.some((a) => !a.length)) return [];
  const rows: Row[] = lines.map((line, n) => ({
    ...common,
    label,
    value: [line[side]],
    sections: [...common.sections, ...notes[n]],
    scopedNotes: [...(common.scopedNotes ?? []), line[side + 1]],
    proof: 'matching centered model group across two temperature-marked open circuit limits',
    unresolved:
      'Does the printed voltage group cover this model under the indicated temperature condition?',
  }));
  // A neighboring tracker window is a separate operating statement. Even
  // an explicit relative lower bound supplies neither a fixed floor nor
  // startup permission. Require both complete intervals to agree with the
  // same voltage groups, independent of text stream order and wrapping.
  if (!next) return rows;
  const spans = [columns.slice(0, splits[0]), columns.slice(splits[0])];
  const groups = spans.map((cells) =>
    next.items.filter((i) => i.x >= cells[0].left && right(i) <= cells.at(-1)!.right).sort(byLine),
  );
  if (
    groups.flat().length !== next.items.length ||
    groups.some(
      (group, n) =>
        !/^\(battery voltage\s*\+\s*\d+(?:\.\d+)?\s*V\)\s*[～~–]\s*\d+(?:\.\d+)?\s*V$/i.test(
          phrase(group),
        ) ||
        !group.every((i) =>
          centered(
            group.filter((other) => other.y === i.y),
            spans[n],
          ),
        ),
    )
  )
    return rows;
  const range = groups[selected < splits[0] ? 0 : 1];
  rows.push({
    ...common,
    label: [next.label],
    value: range,
    scopedNotes: [...(common.scopedNotes ?? []), ...label, ...lines.map((line) => line[side])],
    proof:
      'two battery-relative MPPT intervals centered under the same model groups as both open circuit limits',
    unresolved:
      'Does this tracker range cover the selected model, and which operating mode and PV voltage basis govern its battery-relative minimum and upper bound?',
  });
  return rows;
}

// A refused row in a recognized right-aligned matrix must not re-enter via
// an ordinary unscoped baseline match. Recognition depends on public table
// structure, independently of the requested variant or a complete note.
function detectsMatrix(layout: PdfSourceLayout): boolean {
  const anchors = layout.items.filter((i) => /^model(?: no\.?)?$/i.test(i.text));
  return anchors.some(
    (anchor) =>
      layout.items.some((i) => i.y > anchor.y && /\bspecifications$/i.test(i.text)) &&
      layout.items.some(
        (i) =>
          i.y < anchor.y &&
          /^(?:input|output)$/i.test(i.text) &&
          Math.abs(right(i) - right(anchor)) <= i.height / 4,
      ),
  );
}

// A right-aligned label may wrap around its row baseline. Require the full
// matrix of independently left-aligned quantities, and both source headings
// in the same table before attributing the applicable input/output direction.
function specificationRows(layout: PdfSourceLayout, target: Target): Row[] {
  if (!detectsMatrix(layout)) return [];
  const items = [...layout.items].sort(byLine);
  const anchors = items.filter((i) => /^model(?: no\.?)?$/i.test(i.text));
  if (anchors.length !== 1) return [];
  const anchor = anchors[0],
    headers = items
      .filter((i) => sameLine(i, anchor) && i.x > right(anchor))
      .sort((a, b) => a.x - b.x);
  const selected = column(
    headers.map((h) => h.text),
    target,
  );
  if (selected < 0 || headers.some((h, n) => n > 0 && h.x <= right(headers[n - 1]))) return [];
  const title = items.filter((i) => i.y > anchor.y && /\bspecifications$/i.test(i.text));
  const notes = items.filter((i) => i.y < anchor.y && /^notes?:$/i.test(i.text));
  if (title.length !== 1 || notes.length !== 1) return [];

  const side = items.filter(
    (i) => i.y < anchor.y && i.y > notes[0].y && Math.abs(right(i) - right(anchor)) <= i.height / 4,
  );
  const body = items.filter((i) => i.y < anchor.y && i.y > notes[0].y && i.x > right(anchor));
  const sections = items.filter(
    (i) =>
      i.y < anchor.y &&
      i.y > notes[0].y &&
      i.x <= right(anchor) &&
      !body.some((v) => sameLine(i, v)),
  );
  const outputs = sections.filter((i) => /^output$/i.test(i.text));
  const inputs = sections.filter((i) => /^input$/i.test(i.text));
  if (outputs.length !== 1 || inputs.length !== 1) return [];
  const starts = items.filter((i) => i.y < notes[0].y && /^\d+\.\s/.test(i.text));
  if (new Set(starts.map((s) => s.y)).size !== starts.length) return [];
  const marked = starts.map((s) =>
    items.filter((i) => i.y === s.y && i.x >= s.x).sort((a, b) => a.x - b.x),
  );
  const power = marked.filter((a) => /^\d+\.\s*all power ratings\b/i.test(phrase(a)));
  const ambient = marked.filter((a) => /^\d+\.\s*all specifications\b/i.test(phrase(a)));
  // The condition must be in the same numbered block and complete on the
  // printed baseline. A displaced note or conflicting units need review.
  const bound = (a: Item[]) => Math.abs(a[0].x - notes[0].x) <= a[0].height / 4;
  if (ambient.length !== 1 || !bound(ambient[0])) return [];
  const temperatures =
    /^\d+\.\s*all specifications (?:given )?above are at (?:an? )?ambient temperature of ([+-]?\d+(?:\.\d+)?)\s*°\s*C(?:\s*\/\s*([+-]?\d+(?:\.\d+)?)\s*°\s*F)?\.$/i.exec(
      phrase(ambient[0]),
    );
  if (
    !temperatures ||
    !Number.isFinite(Number(temperatures[1])) ||
    (temperatures[2] !== undefined &&
      Number(temperatures[2]) !== (Number(temperatures[1]) * 9) / 5 + 32)
  )
    return [];
  const factor =
    power.length === 1 && bound(power[0])
      ? Number(
          /^\d+\.\s*all power ratings are specified for (?:a )?resistive load at power factor\s*=\s*(\d+(?:\.\d+)?)\.$/i.exec(
            phrase(power[0]),
          )?.[1],
        )
      : NaN;
  const rows: Row[] = [];
  for (const value of body.filter((v) => Math.abs(v.x - headers[0].x) <= v.height / 4)) {
    const label = side.filter((i) => sameLine(i, value));
    const title = phrase(label);
    const heading = sections.filter((i) => i.y > value.y).at(-1);
    const input =
      heading === inputs[0] &&
      /^(?:nominal dc input voltage|dc input voltage range|maximum dc input current|dc input current at no load)$/i.test(
        title,
      );
    const output =
      heading === outputs[0] &&
      /^(?:output voltage|maximum output current|output frequency|type of output waveform|continuous output power(?: \(at power factor\s*=\s*\d+(?:\.\d+)?\))?|surge output power|peak efficiency|ac output connections)$/i.test(
        title,
      );
    // Retain independently aligned non-rating rows as source evidence with
    // their own scope. A protection trip point is not an operating range.
    const separate =
      heading &&
      ((/^protections$/i.test(heading.text) &&
        /^(?:low dc input voltage alarm|high dc input voltage shutdown)$/i.test(title)) ||
        (/^weight$/i.test(heading.text) && /^(kg|lbs)$/i.test(title)) ||
        (/^dimensions$/i.test(heading.text) && /^\(W X D X H\), (MM|INCHES)$/i.test(title)));
    if (!heading || (!input && !output && !separate)) continue;
    const line = items
      .filter((i) => sameLine(i, value) && !label.includes(i))
      .sort((a, b) => a.x - b.x);
    if (
      line.length !== headers.length ||
      line.some(
        (v, n) =>
          Math.abs(v.x - headers[n].x) > v.height / 4 || (n > 0 && right(line[n - 1]) >= v.x),
      ) ||
      label.some((i, n) => n > 0 && ordinal(label[n - 1]) >= ordinal(i))
    )
      continue;
    const watts = /\bpower\b/i.test(title);
    const pf = /power factor\s*=\s*(\d+(?:\.\d+)?)/i.exec(title);
    rows.push({
      label,
      value: [line[selected]],
      identity: [headers[selected]],
      useSourceOrder: true,
      explicitRatingRow: true,
      proof:
        'right-aligned specification, repeated left-aligned model values and independent input/output headings',
      sections: [heading, ...(watts ? power.flat() : []), ...ambient[0]],
      ...(watts && (!(factor > 0 && factor <= 1) || (pf && Number(pf[1]) !== factor))
        ? {
            unresolved:
              'Which power factor and load type apply to this specific wattage? Reconcile the row with the numbered power note.',
          }
        : {}),
      scopedNotes: [
        anchor,
        ...headers.filter((_, n) => n !== selected),
        ...power.flat(),
        ...ambient[0],
      ],
    });
  }
  // A closed interval in the engineering contract includes its endpoints.
  // The protection row can independently preclude that interpretation. Bind
  // only the matching column, never a neighboring model's reset threshold.
  const high = rows.filter((r) => /^high dc input voltage shutdown$/i.test(phrase(r.label)));
  for (const r of rows) {
    if (!/^dc input voltage range$/i.test(phrase(r.label))) continue;
    if (!side.some((i) => /^high dc input voltage(?: shutdown)?$/i.test(i.text))) continue;
    r.sections.push(...high.flatMap((h) => [...h.label, ...h.value]));
    const hi = /[-–]\s*(\d+(?:\.\d+)?)\s*V(?:DC)?$/i.exec(phrase(r.value));
    const trip = high.length === 1 && /^(\d+(?:\.\d+)?)\s*V(?:\s*;|$)/i.exec(phrase(high[0].value));
    if (!hi || !trip || Number(trip[1]) <= Number(hi[1]))
      r.unresolved =
        'Does high-input shutdown exclude the published upper endpoint? Confirm the usable interval and reset condition before operating-range use.';
  }
  // A generic OUTPUT heading alone is not an AC domain. Corroborate it
  // with two independent labels and their exact cells for this same model.
  const voltage = rows.filter(
    (r) => /^output voltage$/i.test(phrase(r.label)) && /\bVAC\b/i.test(phrase(r.value)),
  );
  const ac = rows.filter((r) => /^ac output connections$/i.test(phrase(r.label)));
  if (voltage.length === 1 && ac.length === 1) {
    for (const row of rows) {
      if (
        row.sections[0] === outputs[0] &&
        /^(?:maximum output current|output frequency|continuous output power|surge output power)\b/i.test(
          phrase(row.label),
        )
      ) {
        row.sections.push(...voltage[0].label, ...voltage[0].value, ...ac[0].label, ...ac[0].value);
      }
    }
  }
  return rows.length >= 2 ? rows : [];
}

// Monospaced PDFs can emit each word (even the "No." of "Model No.")
// separately. Only regroup a split anchor's matrix. A word space is at
// most one em. Larger gaps, different fonts or nonsequential ordinals
// cannot join a neighboring cell. Return the actual source pieces, so
// neither the normalized phrase nor the first word replaces its proof.
function wordMatrix(layout: PdfSourceLayout) {
  const pieces = new Map<Item, Item[]>();
  const runs: Item[] = [];
  if (!layout.items.some((i) => /^no\.?$/i.test(i.text))) return { layout, pieces };
  for (const i of [...layout.items].sort(byLine)) {
    const prior = runs.at(-1);
    const last = prior && (pieces.get(prior)?.at(-1) ?? prior);
    if (
      !prior ||
      !last ||
      last.y !== i.y ||
      last.height !== i.height ||
      last.font !== i.font ||
      ordinal(last) >= ordinal(i) ||
      right(last) > i.x ||
      i.x - right(last) > i.height ||
      !last.upright ||
      !i.upright
    ) {
      runs.push(i);
      continue;
    }
    const run = pieces.get(prior) ?? [prior];
    const combined = run.length === 1 ? { ...prior } : prior;
    run.push(i);
    Object.assign(combined, { text: combined.text + ' ' + i.text, width: right(i) - prior.x });
    runs[runs.length - 1] = combined;
    pieces.set(combined, run);
  }
  return runs.some((i) => pieces.has(i) && /^model no\.?$/i.test(i.text))
    ? { layout: { ...layout, items: runs }, pieces }
    : { layout, pieces: new Map<Item, Item[]>() };
}

export const isVersionedSpecification = (layout: PdfSourceLayout) =>
  detectsMatrix(wordMatrix(layout).layout);

function matrixSourceRows(source: PdfSourceLayout, target: Target) {
  const { layout, pieces } = wordMatrix(source);
  const rows = specificationRows(layout, target);
  if (!pieces.size) return rows;
  const original = (items: Item[]) => items.flatMap((i) => pieces.get(i) ?? [i]);
  return rows.map((r) => ({
    ...r,
    literalLabel: phrase(r.label),
    literalValue: phrase(r.value),
    label: original(r.label),
    value: original(r.value),
    identity: original(r.identity),
    sections: original(r.sections),
    scopedNotes: original(r.scopedNotes ?? []),
  }));
}

export function versionColumns(
  layout: PdfSourceLayout,
  target: Target,
  cells: readonly Cell[] = [],
  divisions: PdfSourceLayout['rules'] | null = layout.rules,
): Row[] {
  return [
    ...paintedParameters(layout, target, cells),
    ...matrixSourceRows(layout, target),
    ...segmentedTables(layout).flatMap((table) =>
      table[0].length === 2
        ? divisions
          ? sharedVersions({ ...layout, rules: divisions }, table, target)
          : []
        : numberedCurrent(layout, table, target),
    ),
  ];
}
