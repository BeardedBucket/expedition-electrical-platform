import type { PdfRatingRelationship } from './pdf-layout-qualification.js';
import {
  sameLine,
  type PdfLayoutItem as Item,
  type PdfSourceLayout,
} from './pdf-layout-structure.js';
import type {
  DocumentQualificationTarget,
  DocumentExtractionArtifact,
} from './production-contracts.js';

const end = (item: Item) => item.x + item.width;
const line = (items: readonly Item[], anchor: Item) =>
  items.filter((item) => sameLine(anchor, item)).sort((a, b) => a.x - b.x);
const single = <T>(items: readonly T[]) => (items.length === 1 ? items[0] : undefined);
const disjoint = (row: readonly Item[]) =>
  row.every((item, index) => item.upright && (!index || end(row[index - 1]) <= item.x));

// A Battery column can also name a charger or a compatible accessory. Accept
// only a battery construction description. This is a context guard, not a
// chemistry fact, a product classification or permission to charge it.
const batteryConstruction =
  /^(?:(?:VRLA\s+)?(?:AGM|gel)|LiFePO4|lithium iron phosphate|lithium[ -]ion|flooded lead[ -]acid)(?: battery)?(?:\s*\/\s*(?:non[ -]spillable|maintenance[ -]free|sealed))*$/i;

/** A compact specification card has a labelled identity and a repeated
 * label/value seam. Follow only the uninterrupted run. An independent model
 * table further down the page cannot donate units or test conditions. */
function capacityCard(
  items: readonly Item[],
  modelLabel: Item,
  identity: Item,
  target: DocumentQualificationTarget,
): PdfRatingRelationship[] {
  const code = target.manufacturer_part_number ?? target.product_model;
  if (identity.text !== code || (target.target_identifier && target.target_identifier !== code))
    return [];
  const subject = [identity];
  if (target.product_model && target.product_model !== code) {
    // A printed order code alone cannot establish the requested family. The
    // nearest title band must independently name it as a complete token.
    const above = items
      .filter((item) => item.y > modelLabel.y && item.height > modelLabel.height)
      .sort((a, b) => a.y - b.y)[0];
    if (!above) return [];
    const titles = line(items, above).filter(
      (item) => item.height > modelLabel.height && /\d/.test(item.text),
    );
    const title = single(titles);
    if (
      !title ||
      !title.upright ||
      title.text
        .split(/\s+/)
        .filter((token) => /\d/.test(token))
        .join(' ') !== target.product_model
    )
      return [];
    subject.unshift(title);
  }
  const pairs = new Map<string, Item[]>();
  let prior = modelLabel;
  const remaining = items
    .filter((item) => item.y < modelLabel.y)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  for (const label of remaining) {
    if (sameLine(label, prior)) continue;
    // Two em bounds compact line spacing, allowing a line of leading but
    // preventing a jump to another section. The value edge is exact.
    if (
      prior.y - label.y > 2 * modelLabel.height ||
      label.font !== modelLabel.font ||
      label.height !== modelLabel.height ||
      end(label) >= identity.x
    )
      break;
    const pair = line(items, label);
    if (
      pair.length !== 2 ||
      !disjoint(pair) ||
      pair[0] !== label ||
      pair[1].x !== identity.x ||
      pair[1].height !== identity.height ||
      pair[1].font !== identity.font
    )
      return [];
    const key = label.text.toLowerCase().replace(/:$/, '');
    if (pairs.has(key) || /^(?:model|part number|sku|product (?:role|type)|battery .+)/.test(key))
      return [];
    pairs.set(key, pair);
    prior = label;
  }
  const capacity = pairs.get('capacity');
  const battery = pairs.get('battery');
  if (
    !battery ||
    !batteryConstruction.test(battery[1].text) ||
    !capacity ||
    !/^\d+(?:\.\d+)?\s*Ah\s*(?:@|at)\s*\d+(?:\.\d+)?\s*[- ]?(?:h|hrs?|hours?)$/i.test(
      capacity[1].text,
    )
  )
    return [];
  return [
    {
      label: [capacity[0]],
      value: [capacity[1]],
      identity: subject,
      ...(target.manufacturer_part_number ? { orderCode: code } : { model: code }),
      explicitRatingRow: true,
      sections: [
        ...battery,
        ...[...pairs].flatMap(([label, pair]) =>
          /^(?:test |capacity |discharge |cut[ -]?off |ambient )?(?:conditions?|temperature|voltage limit|rate|current)$/.test(
            label,
          )
            ? pair
            : [],
        ),
      ],
      proof:
        'Labelled identity and contiguous battery summary with capacity and hour rate in one cell.',
    },
  ];
}

/** A printed type code is not an input voltage. Require all code letters
 * to recur in each output group, and check each against the independent
 * reference-voltage cells of the input-current row before selecting a range.
 * Never calculate the output or infer the rating basis from a model string. */
function groupedOutputs(
  layout: PdfSourceLayout,
  modelLabel: Item,
  headers: Item[],
  target: DocumentQualificationTarget,
): PdfRatingRelationship[] {
  const model = target.product_model;
  if (
    !model ||
    target.manufacturer_part_number ||
    (target.target_identifier && target.target_identifier !== model)
  )
    return [];
  const { items, rules } = layout;
  const tokens = headers.flatMap((item) => item.text.split(/\s+/).map((code) => ({ item, code })));
  const subject = single(tokens.filter(({ code }) => code === model));
  if (
    !subject ||
    new Set(tokens.map(({ code }) => code)).size !== tokens.length ||
    tokens.some(({ code }) => !/^[A-Z0-9._-]+$/i.test(code) || !/\d/.test(code))
  )
    return [];
  const find = (pattern: RegExp) =>
    single(items.filter((item) => item.y < modelLabel.y && pattern.test(item.text)));
  const output = find(/^output$/i);
  const input = find(/^input$/i);
  const voltage = find(/^dc voltage$/i);
  const window = find(/^voltage range$/i);
  const reference = find(/^dc current\s*\(typ\.?\)$/i);
  if (
    !output ||
    !input ||
    !voltage ||
    !window ||
    !reference ||
    output.x !== modelLabel.x ||
    input.x !== modelLabel.x ||
    !(
      voltage.y > output.y &&
      output.y > window.y &&
      window.y > input.y &&
      sameLine(reference, input)
    ) ||
    !output.upright ||
    !input.upright ||
    !voltage.upright ||
    items.some(
      (i) =>
        i.x < voltage.x &&
        i.y < modelLabel.y &&
        i.y > input.y &&
        i !== output &&
        !sameLine(i, input) &&
        i.x < end(output),
    )
  )
    return [];
  const vertical = rules.filter(({ a, b }) => a[0] === b[0]);
  const dividers = (y: number) =>
    [
      ...new Set(
        vertical
          .filter(({ a, b }) => Math.min(a[1], b[1]) < y && Math.max(a[1], b[1]) > y)
          .map(({ a }) => a[0]),
      ),
    ].sort((a, b) => a - b);
  // Spanning vertical ink from header through the direction label proves
  // shared output cells. A rule starting below the header may subdivide an
  // individual row, so check that row separately before claiming a value.
  const seams = [
    ...new Set(
      vertical
        .filter(
          ({ a, b }) =>
            a[0] > end(voltage) &&
            Math.max(a[1], b[1]) > modelLabel.y &&
            Math.min(a[1], b[1]) < output.y,
        )
        .map(({ a }) => a[0]),
    ),
  ].sort((a, b) => a - b);
  if (
    seams.length < 2 ||
    seams[0] >= headers[0].x ||
    end(window) >= seams[0] ||
    end(reference) >= seams[0] ||
    !disjoint(line(items, window)) ||
    !disjoint(line(items, reference)) ||
    line(items, window).some((i) => i !== window && i.x < seams[0]) ||
    line(items, reference).some((i) => i !== reference && i !== input && i.x < seams[0]) ||
    headers.some((i) => seams.some((x) => x > i.x && x < end(i)))
  )
    return [];
  const group = (item: Item) => {
    const right = seams.findIndex((x) => item.x < x);
    return (right < 0 ? seams.length : right) - 1;
  };
  const groups = seams.map(() => [] as typeof tokens);
  for (const token of tokens) groups[group(token.item)].push(token);
  const cells = (anchor: Item) => line(items, anchor).filter((i) => i.x >= seams[0]);
  const ranges = cells(window).map((item) => ({
    item,
    match:
      /^([A-Z]):\s*(\d+(?:\.\d+)?)\s*[~–-]\s*(\d+(?:\.\d+)?)\s*VDC(?:\s+or\s+\d+(?:\.\d+)?\s*[~–-]\s*\d+(?:\.\d+)?\s*VAC)?$/i.exec(
        item.text,
      ),
  }));
  if (
    ranges.length < 2 ||
    ranges.some(({ match }) => !match || Number(match[2]) >= Number(match[3])) ||
    new Set(ranges.map(({ match }) => match![1])).size !== ranges.length
  )
    return [];
  const byType = new Map(
    ranges.map(({ item, match }) => [
      match![1],
      { item, min: Number(match![2]), max: Number(match![3]) },
    ]),
  );
  const refs = seams.map(() => [] as Item[]);
  for (const point of cells(reference)) refs[group(point)].push(point);
  let selected: { range: Item; point: Item } | undefined;
  for (const [index, members] of groups.entries()) {
    if (members.length !== ranges.length) return [];
    const first = members[0].code;
    const axis = single(
      [...first].map((_, i) => i).filter((i) => members.some(({ code }) => code[i] !== first[i])),
    );
    const points = refs[index];
    if (
      axis === undefined ||
      members.some(({ code }) => code.length !== first.length) ||
      points.length !== members.length
    )
      return [];
    for (const [ordinal, { code, item }] of members.entries()) {
      const range = byType.get(code[axis]);
      const point = points[ordinal];
      const value = /^\d+(?:\.\d+)?\s*A\s*\/\s*(\d+(?:\.\d+)?)\s*V(?:DC)?$/i.exec(point.text);
      if (
        !range ||
        !value ||
        Number(value[1]) < range.min ||
        Number(value[1]) > range.max ||
        [...byType.values()].some(
          (other) =>
            other !== range && Number(value[1]) >= other.min && Number(value[1]) <= other.max,
        ) ||
        point.x + point.width / 2 <= item.x ||
        point.x + point.width / 2 >= end(item)
      )
        return [];
      if (model === code) selected = { range: range.item, point };
    }
  }
  if (!selected) return [];
  const scopedNotes = items.filter((item) => {
    const marker = /^Note\.?\s*(\d+)$/i.exec(item.text);
    if (!marker) return false;
    const adjacent = single(line(items, item).filter((i) => end(i) <= item.x));
    const note = single(items.filter((i) => i.y < input.y && i.text.startsWith(marker[1] + '. ')));
    return (
      !!adjacent &&
      !!note &&
      ((/^ripple\s*&\s*noise\s*\(max\.?\)$/i.test(adjacent.text) &&
        /^\d+\.\s*ripple\s*&\s*noise\b/i.test(note.text)) ||
        (/^voltage tolerance$/i.test(adjacent.text) && /^\d+\.\s*tolerance\s*:/i.test(note.text)))
    );
  });
  const common = {
    model,
    identity: [subject.item],
    explicitRatingRow: true,
    scopedNotes,
    proof:
      'Literal model in a ruled output group and complete input-type axis corroborated by per-model input reference points.',
  };
  const test = [reference, selected.point];
  const result: PdfRatingRelationship[] = [
    {
      ...common,
      label: [window],
      value: [selected.range],
      sections: [input, ...test],
    },
  ];
  for (const [pattern, unit] of [
    [/^dc voltage$/i, /V(?:DC)?$/],
    [/^rated current$/i, /A$/],
    [/^rated power$/i, /W$/],
  ]) {
    const label = find(pattern);
    if (
      !label ||
      label.y <= output.y ||
      label.x !== voltage.x ||
      end(label) >= seams[0] ||
      !disjoint(line(items, label)) ||
      line(items, label).some((i) => i !== label && i.x < seams[0])
    )
      continue;
    const splits = dividers(label.y);
    const left = splits.filter((x) => x <= subject.item.x).at(-1);
    const right = splits.find((x) => x > subject.item.x) ?? Infinity;
    if (left === undefined || left < seams[group(subject.item)] || right < end(subject.item))
      continue;
    // Every model group must still have a cell. A shifted neighbor cannot
    // stand in for a missing observation even when it lands inside the seam.
    const row = cells(label);
    const columns = splits.filter((x) => x >= seams[0] && x < end(headers.at(-1)!));
    if (
      columns.length !== row.length ||
      row.some((i, index) => i.x < columns[index] || end(i) > (columns[index + 1] ?? Infinity))
    )
      continue;
    const values = row.filter((i) => end(i) > left && i.x < right);
    const value = single(values);
    if (
      !value ||
      value.x < left ||
      end(value) > right ||
      value.x >= end(headers.at(-1)!) ||
      !unit.test(value.text) ||
      !/^\d+(?:\.\d+)?\s*(?:V(?:DC)?|A|W)$/.test(value.text)
    )
      continue;
    result.push({
      ...common,
      label: [label],
      value: [value],
      sections: [output, ...(label === voltage ? [] : [voltage]), ...test],
    });
  }
  return result;
}

export function ratedSchedules(
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): PdfRatingRelationship[] {
  const model = single(layout.items.filter((item) => /^model:?$/i.test(item.text)));
  if (!model) return [];
  const heading = line(layout.items, model);
  if (heading[0] !== model || heading.length < 2 || !disjoint(heading)) return [];
  return heading.length === 2
    ? capacityCard(layout.items, model, heading[1], target)
    : groupedOutputs(layout, model, heading.slice(1), target);
}

/** When a card also has a lettered Ah performance schedule, bind the
 * definition via that same rate and printed amount. No transfer from
 * reserve minutes, a different test rate or the adjacent energy column. */
export function capacityDefinition(
  row: PdfRatingRelationship,
  layout: PdfSourceLayout,
  doc: DocumentExtractionArtifact,
) {
  if (!/^capacity$/i.test(row.label[0]?.text ?? '')) return;
  const capacity =
    /^(\d+(?:\.\d+)?)\s*Ah\s*(?:@|at)\s*(\d+(?:\.\d+)?)\s*[- ]?(?:h|hrs?|hours?)$/i.exec(
      row.value[0].text,
    );
  if (!capacity) return;
  const heads = layout.items.filter((i) => i !== row.label[0] && /^capacity$/i.test(i.text));
  const bands = heads.flatMap((head) => {
    const cells = line(layout.items, head).filter((i) => i.x >= head.x);
    const marker = cells[1];
    if (
      !marker ||
      marker.height >= head.height ||
      marker.y <= head.y ||
      !/^[A-Z]$/.test(marker.text)
    )
      return [];
    const parts = cells.slice(2);
    for (let i = 0; i < parts.length; i++) {
      const unit = parts.slice(0, i + 1);
      if (
        /^amp-hours\(ah\)$/i.test(
          unit
            .map((p) => p.text)
            .join('')
            .replace(/\s/g, ''),
        )
      )
        return [{ head, marker, unit }];
    }
    return [];
  });
  if (!bands.length) return;
  const failed = {
    evidence: [],
    question:
      'Which amp-hour definition and cutoff apply to the printed capacity at this hour rate? Reconcile the summary against the test table.',
  };
  if (bands.length !== 1) return failed;
  const [{ head, marker, unit }] = bands;
  const rates = layout.items.filter(
    (i) =>
      i.y < head.y &&
      i.x >= head.x &&
      i.x < end(unit.at(-1)!) &&
      new RegExp('^' + capacity[2].replace('.', '\\.') + '[- ]?Hrs?$', 'i').test(i.text),
  );
  if (rates.length !== 1) return failed;
  const [rate] = rates;
  // Adjacent header and data baselines must both be within the compact
  // schedule's two lines plus leading. No nearest numeric row fallback.
  const values = layout.items.filter(
    (i) => i.y < rate.y && rate.y - i.y <= 3 * rate.height && i.x < end(rate) && end(i) > rate.x,
  );
  if (
    head.y - rate.y > 3 * head.height ||
    values.length !== 1 ||
    values[0].x + values[0].width / 2 < rate.x ||
    values[0].x + values[0].width / 2 > end(rate) ||
    layout.items.some(
      (i) => i !== rate && sameLine(i, rate) && i.x < end(values[0]) && end(i) > values[0].x,
    ) ||
    values[0].text !== capacity[1] ||
    ![head, marker, ...unit, rate, ...values].every((i) => i.upright)
  )
    return failed;
  const text = doc.blocks.filter((b) => b.kind === 'text_block');
  const notes = text.filter((b) => b.content === marker.text + '.');
  if (notes.length !== 1) return failed;
  const start = text.indexOf(notes[0]);
  const stop = text.findIndex((b, i) => i > start && /^[A-Z]\.$/.test(b.content ?? ''));
  const note = text.slice(start, stop);
  if (
    stop < 0 ||
    note.some((b) => b.locator.page !== notes[0].locator.page) ||
    !/^The amount of amp-hours \(Ah\) a battery can deliver when discharged at a constant rate\b.+\.$/i.test(
      note
        .slice(1)
        .map((b) => b.content)
        .join(' '),
    )
  )
    return failed;
  return {
    question: undefined,
    evidence: [
      ...[head, marker, ...unit, rate, ...values].map((i) => ({
        locator: i.location,
        content: i.text,
      })),
      ...note,
    ],
  };
}
