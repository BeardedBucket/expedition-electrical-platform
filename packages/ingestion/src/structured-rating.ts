import type {
  DocumentBlock,
  DocumentExtractionArtifact,
  DocumentQualificationTarget,
} from './production-contracts.js';
import type { PdfRatingRelationship as Rating } from './pdf-layout-qualification.js';
import { pdfGridCells, type PdfCell, type PdfGrid } from './pdf-vector-structure.js';
import {
  sameLine,
  type PdfLayoutItem as Item,
  type PdfSourceLayout as Layout,
} from './pdf-layout-structure.js';
import { COMMON_CELL_REVIEW } from './pdf-common-ratings.js';

export const STRUCTURED_RATING = 'structured-rating.v1';
type Target = DocumentQualificationTarget;
type Cell = NonNullable<DocumentBlock['cells']>[number];
type HtmlRow = { identity: Cell[]; label: Cell; value: Cell; scope: Cell[]; question?: string };
const normalized = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const center = (item: Item) => item.x + item.width / 2;
const right = (item: Item) => item.x + item.width;
const words = (items: Item[]) => items.map((i) => i.text).join(' ');
const identifier = /^(?=.*\d)(?=.*[a-z])[a-z0-9][-./a-z0-9_]+$/i;

// A shortened family identifier is only a proposal for identity review. Never
// expand a regional, electrical or hardware suffix by convention. The printed
// identifier, not the intake, owns every proposed value until that review.
function identityQuestion(source: string, requested: string) {
  return (
    'Does the printed designation “' +
    source +
    '” include the requested “' +
    requested +
    '” in this edition? Confirm the variant or withhold this row.'
  );
}

/** A narrative restriction is valuable even when it lacks the complete
 * switching contract. Keep the full statement, its section and any explicit
 * scope list together. Never turn a family title or a transfer time into
 * model ownership, a fitted direction, or a confirmed transition. */
export function serviceStatements(document: DocumentExtractionArtifact, target: Target) {
  const requested =
    target.target_identifier ?? target.manufacturer_part_number ?? target.product_model;
  const blocks = document.blocks.filter(
    (b) =>
      b.locator.path &&
      b.content &&
      (b.locator.kind === 'html' ||
        (b.kind === 'list_item' &&
          b.locator.kind === 'generic' &&
          /\/(?:ul|ol)\[\d+\]\/li\[\d+\]$/.test(b.locator.path))),
  );
  const titles = blocks.filter((b) => b.kind === 'heading' && /\/h1\[\d+\]$/.test(b.locator.path!));
  if (!requested || titles.length !== 1 || document.status !== 'extracted') return [];
  const title = titles[0],
    family = title.content!;
  const abbreviation = requested.split('-')[0];
  const article = (b: DocumentBlock) => b.locator.path!.match(/^.*?\/article\[\d+\]\//)?.[0];
  const sections = new Map<string, DocumentBlock[]>();
  for (const b of blocks) {
    const path = article(b);
    if (!path || /\/table\[/.test(b.locator.path!)) continue;
    if (!sections.has(path)) sections.set(path, []);
    sections.get(path)!.push(b);
  }
  type Claim = {
    identity: DocumentBlock;
    label: DocumentBlock;
    value: DocumentBlock;
    context: DocumentBlock[];
    question: string;
  };
  const result: Claim[] = [];
  for (const body of sections.values()) {
    const declarations = body.filter(
      (b) =>
        b.kind === 'paragraph' &&
        /\b(?:manual|document)\s+(?:applies to|covers)\b.*\bmodels?\s*:?$/i.test(b.content!),
    );
    if (declarations.length > 1) continue;
    const scope = declarations[0];
    const scopeParent = scope?.locator.path!.split('/').slice(0, -1).join('/') + '/';
    const members = body.filter(
      (b) => b.kind === 'list_item' && b.locator.path!.startsWith(scopeParent),
    );
    const exact = members.filter((b) => b.content === requested);
    const abbreviationMention = body.find(
      (b) => b.kind === 'paragraph' && b.content!.split(/\W+/).includes(abbreviation),
    );
    if (scope) {
      if (exact.length !== 1 || body.indexOf(exact[0]) <= body.indexOf(scope)) continue;
      if (new Set(members.map((m) => m.locator.path!.split('/').slice(0, -1).join('/'))).size !== 1)
        continue;
    } else if (
      family !== requested &&
      !requested.startsWith(family + ' ') &&
      !(
        abbreviationMention &&
        /^[A-Z]+-\d/.test(requested) &&
        family.replace(/\s+\d+(?:\/\d+)*\s*V$/i, '').replace(/[^A-Z]/g, '') === abbreviation
      )
    )
      continue;
    const identity = scope ? exact[0] : title;
    const premise = scope ? [title, scope] : abbreviationMention ? [abbreviationMention] : [];
    // A manual membership list cannot override a narrower heading. Keep
    // nested headings active until an equal or higher level replaces them.
    const headings = new Map<number, DocumentBlock>();
    const sibling = (text: string) =>
      scope &&
      members.some(
        (m) =>
          m !== identity &&
          m.content &&
          (' ' + normalized(text).replace(/[,:()]/g, ' ') + ' ').includes(
            ' ' + normalized(m.content) + ' ',
          ),
      );
    let label: DocumentBlock | undefined;
    const start = scope ? body.indexOf(identity) : -1;
    for (const [i, b] of body.entries()) {
      if (b.kind === 'heading') {
        const level = Number(b.locator.path?.match(/\/h([1-6])\[/)?.[1] ?? 1);
        for (const n of headings.keys()) if (n >= level) headings.delete(n);
        headings.set(level, b);
        label = b;
        continue;
      }
      if (!label || b.kind !== 'paragraph' || i <= start) continue;
      const text = b.content!;
      if (sibling(text) || [...headings.values()].some((heading) => sibling(heading.content!)))
        continue;
      const query =
        /\bcurrent\b/i.test(text) &&
        /\bfrom (?:the )?\w+ terminal to (?:the )?\w+ terminal\b/i.test(text)
          ? 'Which terminal direction and operating mode are permitted? Preserve the reverse-current restriction.'
          : /\bAC[- ]in(?:put)?\b.*\bAC[- ]out(?:put)?\b/i.test(text) &&
              /\bswitch(?:ed|ing)?\b/i.test(text)
            ? 'Which switch state and input acceptance conditions govern this AC path?'
            : /\b(?:inverter|transfer)\b/i.test(text) &&
                /\b(?:failure|loss|disconnected)\b/i.test(text) &&
                /\d+\s*(?:ms|milliseconds?)\b/i.test(text)
              ? 'Which source-loss transitions have this interruption bound? Confirm states, isolation and readiness separately.'
              : /\b(?:up to|maximum of)\s+\d+\s+inverters?\b.*\bparallel\b/i.test(text)
                ? 'Which models, control configuration and phase topology permit these parallel units?'
                : undefined;
      if (!query) continue;
      const parent = b.locator.path!.split('/').slice(0, -1).join('/') + '/';
      if (!label.locator.path!.startsWith(parent)) continue;
      const question = scope ? query : identityQuestion(family, requested) + ' ' + query;
      // Some manuals use unnumbered paragraph captions inside one general
      // chapter. Keep a source caption and the chapter, so transfer timing
      // and parallel operation are not reconciled as competing values.
      const previous = body[i - 1];
      const caption =
        previous?.kind === 'paragraph' &&
        previous.locator.path!.startsWith(parent) &&
        /^[^.!?]+$/.test(previous.content!) &&
        /\b(?:power|parallel|transfer|current|terminals?)\b/i.test(previous.content!)
          ? previous
          : undefined;
      result.push({
        identity,
        label: caption ?? label,
        value: b,
        context: caption ? [...premise, label] : premise,
        question,
      });
    }
  }
  return result;
}

/** HTML cells have actual span coordinates. A shared row must cover the whole
 * family. A repeated label keeps its own section and temperature, and a note
 * marker must keep its own note. Never carry a mode through a later heading. */
export function structuredHtmlRows(block: DocumentBlock, target: Target): HtmlRow[] {
  const cells = block.cells,
    requested = target.target_identifier ?? target.manufacturer_part_number ?? target.product_model;
  if (
    !cells?.length ||
    !requested ||
    cells.some((c) => (c.rowspan ?? 1) !== 1 || !c.source_location.path)
  )
    return [];
  const rows = new Map<number, Cell[]>();
  for (const c of cells) {
    const line = rows.get(c.row) ?? [];
    line.push(c);
    rows.set(c.row, line);
  }
  const head = rows.get(1);
  if (
    !head ||
    head.length < 3 ||
    head.some((c, i) => c.kind !== 'header' || c.column !== i + 1 || (c.colspan ?? 1) !== 1)
  )
    return [];
  const family = head[0].value.trim();
  if (!family || !requested.startsWith(family + ' ')) return [];
  const names = head.slice(1);
  // Match the literal model core and independently printed voltage designation.
  // Never use the house voltage, charge current or power to choose a column.
  const split = /^(\S+)\s+[-–]\s+(\d+\s*V(?:ac|dc)?)$/i;
  if (
    !names.every((c) => split.test(c.value)) ||
    new Set(names.map((c) => normalized(c.value))).size !== names.length
  )
    return [];
  const matches = names.filter((c) => {
    const [, core, domain] = split.exec(c.value)!;
    const prefix = family + ' ' + core;
    return (
      (requested.startsWith(prefix + ' ') || requested.startsWith(prefix + '-')) &&
      requested.split(/\s+/).includes(domain)
    );
  });
  if (matches.length !== 1) return [];
  const owner = matches[0];
  const printed = family + ' ' + owner.value;
  if (target.product_model && target.product_model !== requested) return [];
  const question = requested === printed ? undefined : identityQuestion(printed, requested);
  const result: HtmlRow[] = [];
  let section: Cell | undefined;
  for (const [n, row] of rows) {
    if (n === 1) continue;
    const label = row[0];
    if (row.length === 1 && (label.colspan ?? 1) === head.length) {
      section = label;
      continue;
    }
    if (
      label.column !== 1 ||
      (label.colspan ?? 1) !== 1 ||
      !section ||
      !/^(?:inverter|charger)$/i.test(section.value)
    )
      continue;
    if (
      !/^(?:(?:ac|dc) (?:input|output) (?:voltage|frequency)(?: range)?|(?:cont\.?|continuous) output power at .+|peak power|charge current .+battery(?: \(\d+\))?)$/i.test(
        label.value,
      )
    )
      continue;
    const shared = row.length === 2 && row[1].column === 2 && row[1].colspan === names.length;
    if (
      !shared &&
      (row.length !== head.length ||
        row.some((c, i) => c.column !== i + 1 || (c.colspan ?? 1) !== 1))
    )
      continue;
    const value = shared ? row[1] : row[owner.column - 1];
    const marker = /\((\d+)\)$/.exec(label.value)?.[1];
    // A nested HTML table can repeat the same numbered notes in a parent
    // cell and a child row. Match the entire numbered clause. Exact repeats
    // collapse, competing wordings cannot be assigned automatically.
    const notes = marker
      ? [
          ...new Map(
            cells.flatMap((c) => {
              const text = c.value.split(/\s+(?=\d+\)\s)/).find((t) => t.startsWith(marker + ') '));
              return text ? [[text, { ...c, value: text }] as const] : [];
            }),
          ).values(),
        ]
      : [];
    if (marker && notes.length !== 1) continue;
    result.push({ identity: [head[0], owner], label, value, scope: [section, ...notes], question });
  }
  for (const r of result)
    if (
      result.some(
        (other) =>
          other !== r &&
          other.scope[0] === r.scope[0] &&
          normalized(other.label.value) === normalized(r.label.value) &&
          other.value.value !== r.value.value,
      )
    ) {
      r.question = [
        r.question,
        'This same mode and label have conflicting values. Resolve the repeated declarations.',
      ]
        .filter(Boolean)
        .join(' ');
    }
  return result;
}

type GetPage = (page: number) => Layout | undefined;
const within = (r: PdfCell, i: Item) => i.x >= r.left && right(i) <= r.right;
const onRow = (cell: PdfCell, i: Item) => i.y > cell.bottom && i.y < cell.top;
const textIn = (cell: PdfCell, items: readonly Item[]) =>
  items.filter((i) => within(cell, i) && onRow(cell, i));

/** Centering alone is not sharing. Use independently decoded, closed grid
 * cells, one per label and singleton, and require every printed model header
 * to lie inside the value cell's horizontal span. A partial vertical stroke
 * invalidates the spanning proof even when no separate cells can be read. */
function confirmedSpan(
  row: Rating,
  layout: Layout,
  grid: PdfGrid,
  cells: readonly PdfCell[],
): Rating {
  if (row.unresolved !== COMMON_CELL_REVIEW) return row;
  const axis =
    row.scopedNotes?.filter((i) => sameLine(i, row.identity[0]) && identifier.test(i.text)) ?? [];
  if (axis.length < 2 || !axis.includes(row.identity[0])) return row;
  const matches = cells.filter(
    (c) => axis.every((i) => within(c, i)) && row.value.every((i) => within(c, i) && onRow(c, i)),
  );
  if (matches.length !== 1) return row;
  const value = matches[0];
  if (
    !cells.some(
      (c) =>
        row.label.every((i) => onRow(c, i) && within(c, i)) &&
        onRow(value, row.label[0]) &&
        c.right <= value.left,
    )
  )
    return row;
  const contained = textIn(value, layout.items);
  if (contained.length !== row.value.length || !contained.every((i) => row.value.includes(i)))
    return row;
  if (
    grid.rules.some(
      ({ a, b }) =>
        a[0] === b[0] &&
        a[0] > value.left &&
        a[0] < value.right &&
        Math.min(a[1], b[1]) < value.top &&
        Math.max(a[1], b[1]) > value.bottom,
    )
  )
    return row;
  const { unresolved: _, ...proved } = row;
  return {
    ...proved,
    structured: true,
    proof:
      'Closed painted value cell spans every model in the same header axis. Grid operators ' +
      value.operators.join(', ') +
      '.',
  };
}

const parameter = /^(?:parameter(?: name)?|specifications?|models?|ratings?)\s*:?$/i;
const chargeLabel = /^(?:max(?:imum)?\.?\s+)?rated charg(?:e|ing) current$/i;
const voltageLabel = /^(?:dc )?(?:in|out)put voltage range$/i;
const powerLabel = /^max(?:imum)?\.? input power$/i;
const noLoadLabel = /^no[- ]load current(?: consumption)?$/i;
const chargerHeading =
  /^(?:\d+(?:\.\d+)?\s*A\s+)?DC(?:\s*[-–/]\s*|\s+to\s+|-to-)DC (?:battery )?charger\s*\(([^()]+)\)$/i;
const solarHeading =
  /^(?:MPPT )?Solar Charge Controllers?(?: with Maximum Power Point Tracking)?$/i;

// A unit symbol alone does not establish a DC interface. Replay the same
// model-bound function evidence at mapping and at scoped consumer review.
export function voltageOwner(notes: readonly string[], model: string | undefined) {
  if (!model) return;
  if (notes.length === 1 && chargerHeading.exec(notes[0])?.[1] === model) return 'charger';
  if (notes.length === 2 && solarHeading.test(notes[0]) && notes[1].replace(/:$/, '') === model)
    return 'solar';
}

// Only the note explicitly linked to this short-circuit cell may name the
// PV source. An additional operating caveat or contradictory clause must
// stay visible for interpretation, even when its first words match.
export function panelIscNote(notes: readonly string[]) {
  if (notes.length !== 3 || !/^[1-9]\d*$/.test(notes[0]) || notes[1] !== '(' + notes[0] + ')')
    return false;
  const [subject, ...clauses] = notes[2].split(/[.;]\s*/).filter(Boolean);
  return (
    /^(?:PV )?(?:panel|array) (?:Isc|short[- ]circuit current)$/i.test(subject) &&
    clauses.every((c) =>
      /^max(?:imum)? input (?:power|voltage)(?: and max(?:imum)? input (?:power|voltage))? requirements? must (?:also )?be respected$/i.test(
        c,
      ),
    )
  );
}

/** Read the source's closed parameter/model grid. Decode each label inside
 * its own column. Use the model's actual cell for distinct values or a single
 * cell enclosing every header, never the ordinal of surviving numbers. */
function parameterRows(
  layout: Layout,
  grid: PdfGrid,
  cells: readonly PdfCell[],
  target: Target,
  page: GetPage,
): Rating[] {
  const requested =
    target.target_identifier ?? target.manufacturer_part_number ?? target.product_model;
  if (!requested) return [];
  const heads = cells.filter((c) => c.items.length === 1 && parameter.test(c.items[0].text));
  const result: Rating[] = [];
  for (const header of heads) {
    const line = layout.items.filter((i) => onRow(header, i)).sort((a, b) => a.x - b.x);
    const names = line.slice(1);
    if (
      names.length < 2 ||
      !within(header, line[0]) ||
      !names.every((i) => identifier.test(i.text)) ||
      new Set(names.map((i) => normalized(i.text))).size !== names.length
    )
      continue;
    const owner = names.find((i) => i.text === requested);
    if (!owner || names.some((i) => i !== owner && i.text === target.product_model)) continue;
    const titles = layout.items.filter(
      (i) => i.y > header.top && names.some((n) => i.text.includes('(' + n.text + ')')),
    );
    const charger =
      titles.length === names.length &&
      names.every(
        (n) => titles.filter((i) => chargerHeading.exec(i.text)?.[1] === n.text).length === 1,
      )
        ? titles.filter((i) => chargerHeading.exec(i.text)?.[1] === requested)
        : [];
    const columns = cells
      .filter((c) => c.left > header.left && onRow(c, owner))
      .sort((a, b) => a.left - b.left);
    if (
      columns.length !== names.length ||
      columns.some((c, k) => c.items.length !== 1 || !within(c, names[k]))
    )
      continue;
    const neighbor = page(owner.location.page! + 1);
    const nextHead = neighbor?.items.find((i) => parameter.test(i.text));
    const repeated = nextHead
      ? neighbor!.items.filter((i) => sameLine(i, nextHead)).sort((a, b) => a.x - b.x)
      : [];
    const continuation =
      repeated.length === line.length && repeated.every((i, k) => i.text === line[k].text)
        ? neighbor
        : undefined;
    const restrictions: Item[] = [];
    for (const sheet of [layout, continuation]) {
      if (!sheet) continue;
      const limits = sheet.items.filter(
        (i) =>
          /^(?:operating temperature|de[- ]?rating|supported battery type)$/i.test(i.text) &&
          within(header, i),
      );
      for (const label of limits) {
        const below = sheet.items
          .filter((i) => i.y < label.y && within(header, i))
          .sort((a, b) => b.y - a.y)[0];
        const above = sheet.items
          .filter((i) => i.y > label.y && within(header, i))
          .sort((a, b) => a.y - b.y)[0];
        // Wraps belong only inside the midpoints between adjacent captions.
        const bottom = below ? (label.y + below.y) / 2 : label.y - label.height;
        const top = above ? (label.y + above.y) / 2 : label.y + label.height;
        restrictions.push(
          label,
          ...sheet.items.filter((i) => i.x > header.right && i.y > bottom && i.y < top),
        );
      }
    }
    const labels = layout.items
      .filter((i) => i.y < header.bottom && within(header, i))
      .sort((a, b) => b.y - a.y);
    for (const label of labels) {
      if (
        parameter.test(label.text) ||
        /^(?:\d+\.\s*)?(?:installation|maintenance|technical specifications)\b/i.test(label.text)
      )
        break;
      const name = label.text.replace(/:\s*$/, '').trim();
      if (
        ![chargeLabel, voltageLabel, powerLabel, noLoadLabel].some((pattern) => pattern.test(name))
      )
        continue;
      const rows = cells.filter((c) => onRow(c, label));
      const values = rows.filter((c) => c.left > header.left && within(c, owner));
      if (values.length !== 1 || !rows.some((c) => within(c, label) && c.items.length === 1))
        continue;
      const cell = values[0],
        common = names.every((i) => within(cell, i));
      if (!common && names.some((i) => i !== owner && within(cell, i))) continue;
      const peers = rows.filter((c) => c.left > header.left).sort((a, b) => a.left - b.left);
      if (
        common
          ? peers.length !== 1
          : peers.length !== names.length || peers.some((c, k) => !within(c, names[k]))
      )
        continue;
      if (peers.some((c) => textIn(c, layout.items).length !== 1 || c.items.length !== 1)) continue;
      const value = textIn(cell, layout.items)[0];
      if (
        !sameLine(label, value) ||
        grid.rules.some(
          ({ a, b }) =>
            a[0] === b[0] &&
            a[0] > cell.left &&
            a[0] < cell.right &&
            Math.min(a[1], b[1]) < value.y &&
            Math.max(a[1], b[1]) > value.y,
        )
      )
        continue;
      const sections =
        chargeLabel.test(name) || powerLabel.test(name)
          ? restrictions
          : voltageLabel.test(name)
            ? charger
            : [];
      const repeatedLabels = labels.filter((i) => normalized(i.text) === normalized(label.text));
      const competing = repeatedLabels.some(
        (other) =>
          other !== label &&
          layout.items.some((i) => sameLine(i, other) && within(cell, i) && i.text !== value.text),
      );
      // Preserve the actual order-code match. It is not evidence for every
      // regional spelling or for a hardware revision absent from this column.
      result.push({
        label: [label],
        identity: [owner],
        value: [value],
        sections,
        scopedNotes: [...line, ...(continuation ? repeated : [])],
        ...(competing
          ? {
              unresolved:
                'This column repeats the same label with different values. Which operating condition applies?',
            }
          : {}),
        ...(!common
          ? {
              adjacent: peers.flatMap((c, k) =>
                names[k] === owner
                  ? []
                  : [
                      {
                        model: names[k].text,
                        header: [names[k]],
                        value: textIn(c, layout.items)[0],
                      },
                    ],
              ),
            }
          : {}),
        ...(target.manufacturer_part_number === requested
          ? { orderCode: requested }
          : { model: requested }),
        proof:
          'Exact printed model or order-code header and ' +
          (common
            ? 'one closed cell spanning all columns'
            : 'distinct enclosed cells for all models') +
          '.',
        structured: true,
        explicitRatingRow: true,
      });
    }
  }
  return result;
}

/** A model split by font runs remains a single token only when successive
 * glyphs touch on one baseline. Half a hundredth em allows layout serialization
 * round-off, not the space between printed words, columns or model variants. */
export function coverRows(cover: Layout) {
  return [...new Set(cover.items.map((i) => i.y))].map((y) => {
    const items = cover.items.filter((i) => i.y === y).sort((a, b) => a.x - b.x);
    return {
      items,
      text: items
        .map(
          (i, k) => (k && Math.abs(i.x - right(items[k - 1])) > i.height / 200 ? ' ' : '') + i.text,
        )
        .join(''),
    };
  });
}
function loadMatrix(
  layout: Layout,
  cells: readonly PdfCell[],
  target: Target,
  page: GetPage,
): Rating[] {
  const requested =
    target.target_identifier ?? target.manufacturer_part_number ?? target.product_model;
  if (!requested || !identifier.test(requested)) return [];
  const mode = layout.items.filter((i) => /^(?:fan |motor )?speed:?$/i.test(i.text));
  if (mode.length !== 1) return [];
  const first = mode[0];
  const header = layout.items
    .filter((i) => sameLine(i, first) && i.x > right(first))
    .sort((a, b) => a.x - b.x);
  const draw = header.filter((i) =>
    /^(?:(?:current draw|current consumption|input current)(?:\s*\(?(?:A|Amps?)\)?)?|Amps?)$/i.test(
      i.text,
    ),
  );
  if (
    !/^(?:current draw|current consumption|input current)\s*\(?(?:A|Amps?)\)?$/i.test(words(draw))
  )
    return [];
  const axis = layout.items
    .filter((i) => i.y < first.y && /^\d+(?:\.\d+)?\s*V(?:olts?)?$/i.test(i.text))
    .sort((a, b) => a.x - b.x);
  if (axis.length < 2 || axis.some((i) => !sameLine(axis[0], i))) return [];
  const volts = axis.map((i) => parseFloat(i.text));
  if (new Set(volts).size !== volts.length || volts.some((v) => !Number.isFinite(v) || v <= 0))
    return [];
  const ranges = axis.flatMap((i) =>
    cells.filter((c) => onRow(c, i) && within(c, i) && c.items.length === 1),
  );
  if (
    ranges.length !== axis.length ||
    ranges.some((r, k) => !within(r, axis[k]) || (k && r.left !== ranges[k - 1].right))
  )
    return [];
  if (
    draw[0].x < ranges[0].left ||
    right(draw.at(-1)!) > ranges.at(-1)!.right ||
    header.some((i) => !draw.includes(i) && i.x < ranges.at(-1)!.right)
  )
    return [];
  const modes = layout.items.filter(
    (i) => i.y < axis[0].y && i.x < ranges[0].left && /^(?:low|medium|med\.?|high)$/i.test(i.text),
  );
  if (modes.length < 2 || new Set(modes.map((i) => normalized(i.text))).size !== modes.length)
    return [];
  const cover = page(1);
  if (!cover) return [];
  const title = coverRows(cover).filter(
    ({ text, items }) => text.startsWith(requested + ' ') && items.every((i) => i.upright),
  );
  if (title.length !== 1) return [];
  const domains = title[0].text
    .slice(requested.length)
    .trim()
    .match(/^(\d+(?:\s*\/\s*\d+)*)\s*V(?:olts?)?\b/i)?.[1]
    .split(/\s*\/\s*/)
    .map(Number);
  if (!domains || domains.length !== volts.length || !domains.every((v) => volts.includes(v)))
    return [];
  const identity = title[0].items;
  const result: Rating[] = [];
  for (const label of modes) {
    const band = cells.filter((c) => onRow(c, label) && within(c, label));
    if (band.length !== 1 || band[0].items.length !== 1 || !within(band[0], first)) return [];
    const row = layout.items.filter(
      (i) => onRow(band[0], i) && i.x >= ranges[0].left && i.x < ranges.at(-1)!.right,
    );
    if (row.length !== axis.length) return [];
    for (const [k, column] of ranges.entries()) {
      const cell = row.filter(
        (i) => within(column, i) && sameLine(i, label) && /^\d+(?:\.\d+)?$/.test(i.text),
      );
      if (cell.length !== 1) return [];
      result.push({
        identity,
        label: draw,
        value: cell,
        sections: [first, label, axis[k]],
        model: requested,
        scopedNotes: layout.items.filter((i) =>
          /^\d+\.\s+(?:specifications|care and maintenance)$/i.test(i.text),
        ),
        explicitRatingRow: true,
        structured: true,
        uncertainOwner: true,
        unresolved:
          'The cover lists this model and voltage options. Does the speed table apply to it without a separate variant restriction?',
        proof:
          'Literal cover identity with corroborating voltage columns and a complete speed/current matrix.',
      });
    }
  }
  return result;
}

function provisionalRows(
  layout: Layout,
  cells: readonly PdfCell[],
  target: Target,
  document: DocumentExtractionArtifact,
  page: GetPage,
): Rating[] {
  const requested =
    target.target_identifier ?? target.manufacturer_part_number ?? target.product_model;
  if (!requested) return [];
  const result: Rating[] = [];
  const { items } = layout;
  // A model row can share bounds between a bare component and a kit. Keep
  // both identifiers and do not convert a <= ceiling into a nominal rating.
  const heading = items.filter((i) => /^(?:product|product model|part number)$/i.test(i.text));
  for (const h of heading) {
    const headers = items.filter((i) => sameLine(i, h) && i.x > right(h)).sort((a, b) => a.x - b.x);
    if (
      headers.length < 2 ||
      !headers.every((i) =>
        /^(?:(?:current|voltage) rating|interrupt(?:ing)? capacity)$/i.test(i.text),
      )
    )
      continue;
    const names = items.filter(
      (i) =>
        i.y < h.y &&
        right(i) < headers[0].x &&
        identifier.test(i.text) &&
        requested.startsWith(i.text + '-'),
    );
    if (names.length !== 1 || items.some((i) => i.text === requested)) continue;
    const identity = names[0];
    const band = cells.filter((c) => onRow(c, identity) && headers.some((i) => within(c, i)));
    if (!band.length || !band.every((c) => c.top === band[0].top && c.bottom === band[0].bottom))
      continue;
    const line = items.filter((i) => onRow(band[0], i));
    const aliases = line.filter((i) => right(i) < headers[0].x);
    if (
      !aliases.length ||
      !aliases.every((i) => identifier.test(i.text)) ||
      line.length !== headers.length + aliases.length
    )
      continue;
    const values = headers.map((i) =>
      line.filter((v) => center(v) >= i.x && center(v) <= right(i)),
    );
    if (values.some((v) => v.length !== 1)) continue;
    const warnings = document.blocks.filter(
      (b) =>
        b.kind === 'text_block' &&
        /\b(?:lower than|less than|below)\s*\d+\s*V\b/i.test(b.content ?? ''),
    );
    const previous = page(h.location.page! - 1);
    const crossReference = previous?.items.filter((i) => i.text === identity.text);
    const priorLine =
      crossReference?.length === 1
        ? previous!.items.filter((i) => sameLine(i, crossReference[0])).sort((a, b) => a.x - b.x)
        : [];
    const marking =
      priorLine.length === 2 &&
      priorLine[1] === crossReference?.[0] &&
      /^\d+(?:\.\d+)?\s*A\s+(?:\w+[- ]+)*fuse$/i.test(priorLine[0].text)
        ? priorLine
        : [];
    for (const [k, label] of headers.entries()) {
      result.push({
        identity: [identity],
        label: [label],
        value: values[k],
        sections: [h, ...marking],
        scopedNotes: aliases,
        explicitRatingRow: true,
        structured: true,
        uncertainOwner: true,
        unresolved:
          identityQuestion(identity.text, requested) +
          (warnings.length
            ? ' Reconcile the strict voltage restriction with the table ceiling before use.'
            : ''),
        restrictions: warnings.flatMap((b) => {
          const before = document.blocks[document.blocks.indexOf(b) - 1];
          return before?.kind === 'text_block' && before.locator.page === b.locator.page
            ? [before, b]
            : [b];
        }),
        proof:
          'A closed family rating row contains the shorter printed identifier. The intake suffix is unproved.',
      });
    }
  }
  // Match a shortened product title only as an identity question. Require
  // the same equipment noun in the table and two corroborating titles. No
  // number or category alone establishes the particular product.
  const groups = items.filter((i) =>
    /^(?:battery|disconnect|isolation|selector) switch$/i.test(i.text),
  );
  if (groups.length === 1) {
    const name = groups[0];
    const titles = items.filter(
      (i) =>
        normalized(i.text).startsWith(normalized(name.text) + ' ') &&
        /^\d+\s*A$/i.test(i.text.slice(name.text.length).trim()),
    );
    const tokens = normalized(requested).split(' ');
    if (
      titles.length < 2 ||
      new Set(titles.map((i) => normalized(i.text))).size !== 1 ||
      tokens.length < 4 ||
      !normalized(requested).startsWith(normalized(name.text) + ' ') ||
      !normalized(requested)
        .replace(/\s/g, '')
        .endsWith(normalized(titles[0].text).slice(name.text.length).replace(/\s/g, ''))
    )
      return result;
    const conditions = items.filter((i) => /battery systems up|^to \d+\s*V\b/i.test(i.text));
    const labels = items.filter(
      (i) =>
        i.y < name.y &&
        i.x === name.x &&
        /^(?:max(?:imum)?\.? continuous current|maximum operating voltage|(?:one|\d+) minute rating|cranking rating)$/i.test(
          i.text,
        ),
    );
    for (const label of labels) {
      const value = items.filter((i) => sameLine(i, label) && i.x > right(label));
      if (value.length !== 1 || !/^\d+(?:\.\d+)?\s*(?:A|V)$/i.test(value[0].text)) continue;
      result.push({
        identity: titles.slice(0, 1),
        label: [label],
        value,
        sections: [name, ...conditions],
        scopedNotes: titles,
        explicitRatingRow: true,
        structured: true,
        uncertainOwner: true,
        unresolved: identityQuestion(titles[0].text, requested),
        proof:
          'Repeated source title and matching switch table. Identity remains a review question.',
      });
    }
  }
  return result;
}

/** Text geometry can surface a possible abbreviated variant for review, never
 * prove it. Require an entire contiguous axis whose expanded family initials
 * and every literal suffix correspond to distinct printed columns. A heading
 * or current alone is insufficient. Preserve the item's own note and rating
 * conditions even when the model relation is unresolved. */
function abbreviatedColumns({ items }: Layout, target: Target): Rating[] {
  const requested =
    target.target_identifier ?? target.manufacturer_part_number ?? target.product_model;
  if (!requested || !identifier.test(requested) || items.some((i) => i.text === requested))
    return [];
  const line = (label: Item) =>
    items.filter((i) => i.y === label.y && i.x >= label.x).sort((a, b) => a.x - b.x);
  const continuous = /^max(?:imum)?\.? continuous (?:load )?current\s*\*?$/i;
  const peak = /^peak current\s*\((?:during |for )?\d+(?:\.\d+)?\s*(?:s|seconds?)\)$/i;
  const labels = items.filter((i) => continuous.test(i.text));
  if (labels.length !== 1) return [];
  const first = labels[0];
  const column = items.filter((i) => i.x === first.x).sort((a, b) => b.y - a.y);
  const family = column[column.indexOf(first) - 1];
  if (!family || family.text.replace(/[^A-Z]/g, '') !== requested.split('-')[0]) return [];
  const axis = line(family).slice(1);
  const shortened = axis.map((i) => i.text.replace(/^([A-Z])[a-z]+\s+(?=[A-Z]+-\d)/, '$1'));
  if (
    axis.length < 2 ||
    shortened.some((s, k) => s === axis[k].text || !identifier.test(s)) ||
    new Set(shortened).size !== axis.length ||
    !shortened.every((s) => s.split('-')[0] === requested.split('-')[0])
  )
    return [];
  const owner = shortened.indexOf(requested);
  if (owner < 0) return [];
  const note = column.filter((i) => i.y < first.y && /^\*\s+\S/.test(i.text));
  const temperature = column.filter(
    (i) => i.y < first.y && /^operating temperature(?: range)?:?$/i.test(i.text),
  );
  const role = items.filter((i) => /\bsystem (?:on\s*\/\s*off|disconnect) switch\b/i.test(i.text));
  const sections = [family, ...role, ...temperature.flatMap(line)];
  const result: Rating[] = [];
  for (const label of column.slice(column.indexOf(first))) {
    if (!continuous.test(label.text) && !peak.test(label.text)) break;
    if (label.text.endsWith('*') && note.length !== 1) continue;
    const values = line(label).slice(1);
    if (
      values.length !== axis.length ||
      !values.every(
        (v, k) =>
          v.x >= axis[k].x && right(v) <= right(axis[k]) && /^\d+(?:\.\d+)?\s*A$/.test(v.text),
      )
    )
      continue;
    result.push({
      label: [label],
      identity: [axis[owner]],
      value: [values[owner]],
      sections: [...sections, ...(label.text.endsWith('*') ? note : [])],
      scopedNotes: axis,
      adjacent: axis.flatMap((header, k) =>
        k === owner ? [] : [{ model: header.text, header: [header], value: values[k] }],
      ),
      explicitRatingRow: true,
      structured: true,
      uncertainOwner: true,
      unresolved: identityQuestion(axis[owner].text, requested),
      proof:
        'All printed current values align individually with distinct model headers. The expanded designation is not an exact identifier.',
    });
  }
  return result;
}

export function structuredPdfRows(
  layout: Layout,
  grid: PdfGrid | undefined,
  target: Target,
  centered: Rating[],
  page: GetPage,
  document: DocumentExtractionArtifact,
) {
  if (!grid) return [...centered, ...abbreviatedColumns(layout, target)];
  const cells = pdfGridCells(grid, true);
  if (!cells.length) return centered;
  return [
    ...centered.map((row) => {
      const proved = confirmedSpan(row, layout, grid, cells);
      if (!proved.structured || !/^input voltage range:?$/i.test(words(row.label))) return proved;
      const cover = page(1);
      if (!cover) return proved;
      const roles = cover.items.filter((i) => i.upright && solarHeading.test(i.text));
      const models = cover.items.filter(
        (i) => i.upright && i.text.replace(/:$/, '') === row.identity[0]?.text,
      );
      if (roles.length !== 1 || models.length !== 1 || roles[0].y <= models[0].y) return proved;
      return { ...proved, sections: [...proved.sections, ...roles, ...models] };
    }),
    ...parameterRows(layout, grid, cells, target, page),
    ...loadMatrix(layout, cells, target, page),
    ...provisionalRows(layout, cells, target, document, page),
  ];
}
