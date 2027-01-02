import type { PdfRatingRelationship } from './pdf-layout-qualification.js';
import {
  sameLine,
  type PdfLayoutItem as Item,
  type PdfSourceLayout,
} from './pdf-layout-structure.js';
import type { DocumentQualificationTarget } from './production-contracts.js';

/** A quantity name and its printed symbol must agree. Do not use a bare
 * voltage or current as a proxy for a generating point. */
export function panelQuantity(text: string): 'pmax' | 'vmp' | 'imp' | 'voc' | 'isc' | undefined {
  const label = text.trim().replace(/:\s*$/, '');
  if (
    /^(?:Peak Power Watts\s*-\s*PMAX \(Wp\)|(?:Nominal )?Max(?:imum)?\.? Power \(Pmax\))$/i.test(
      label,
    )
  )
    return 'pmax';
  if (
    /^(?:(?:Maximum Power|(?:Opt(?:imum)?\.? )?Operating) Voltage \(Vmp\)|Maximum Power Voltage\s*-\s*VMPP? \(V\))$/i.test(
      label,
    )
  )
    return 'vmp';
  if (
    /^(?:(?:Maximum Power|(?:Opt(?:imum)?\.? )?Operating) Current \(Imp\)|Maximum Power Current\s*-\s*IMPP? \(A\))$/i.test(
      label,
    )
  )
    return 'imp';
  if (/^Open[- ]Circuit Voltage\s*(?:\(Voc\)|-\s*VOC \(V\))$/i.test(label)) return 'voc';
  if (/^Short[- ]Circuit Current\s*(?:\(Isc\)|-\s*ISC \(A\))$/i.test(label)) return 'isc';
}

export const SHARED_PANEL_REVIEW =
  'Does this single electrical schedule apply to the selected cover model as well as the other listed variants? Confirm the exact model and test conditions for this edition.';

export const PDF_PV_SCOPE = 'pdf-pv-scope.v1';
export function sharedModuleReference(text: string) {
  const reference =
    /^STC:\s*Irradiance\s+(\d+(?:\.\d+)?)\s*W\/m²,\s*Cell Temperature\s+([+-]?\d+(?:\.\d+)?)\s*°C,\s*Air Mass AM\s*=\s*(\d+(?:\.\d+)?)(G?)$/i.exec(
      text,
    );
  if (
    reference &&
    reference.slice(1, 4).every((s) => Number.isFinite(Number(s))) &&
    Number(reference[1]) > 0 &&
    Number(reference[2]) >= -273.15 &&
    Number(reference[3]) > 0
  )
    return {
      irradiance: Number(reference[1]),
      temperature: Number(reference[2]),
      spectrum: 'AM ' + reference[3] + reference[4]!.toUpperCase(),
    };
}

// A repeated electrical/physical specification column is already owned by
// the exact model. These four quantity names and a single panel heading
// establish the nameplate, not the missing test point or connector choice.
export function nameplateQuantity(label: string) {
  switch (label.trim().toLowerCase()) {
    case 'rated voltage at pmax':
      return 'vmp';
    case 'rated current at pmax':
      return 'imp';
    case 'open circuit voltage':
      return 'voc';
    case 'short circuit current':
      return 'isc';
    default:
      return panelQuantity(label);
  }
}

export function moduleTitle(text: string) {
  return /^(?:\d+(?:\.\d+)?\s*(?:W|V|Watt|Volt)\s+)*(?:(?:foldable|portable|flexible) )?(?:solar|photovoltaic) (?:panel|module)$/i.test(
    text.trim(),
  );
}

// The closed signature distinguishes a generating schedule from a charger
// specification or a list of compatible equipment. Its electrical members are
// independent of physical fit. A duplicate point leaves ownership ambiguous.
// Use the same witness when rechecking the retained headers in mapping.
export function completeModuleSchedule(labels: string[]) {
  const points = labels.map(panelQuantity).filter((q) => q !== undefined);
  const required = ['pmax', 'vmp', 'imp', 'voc', 'isc'] as const;
  return points.length === required.length && required.every((q) => points.includes(q));
}

/** Require an exact Product heading and one locally owned electrical table.
 * Mechanical rows are optional. No test condition follows from a title. */
export function ownedHtmlModule<
  T extends { label: string; path: string; label_path: string; context: string[] },
>(heading: string, pairs: T[]) {
  const fields = heading.split('|').map((t) => t.trim());
  const titled =
    moduleTitle(fields[0]!) ||
    (fields.length > 1 &&
      /^[A-Z0-9][A-Z0-9_.-]*(?: [A-Z0-9_.-]+)*$/.test(fields[0]!) &&
      fields[0]!.includes(' ') &&
      /\d/.test(fields[0]!) &&
      moduleTitle(fields[1]!));
  if (!titled) return;
  const points = pairs.filter((p) => panelQuantity(p.label));
  if (!completeModuleSchedule(points.map((p) => p.label))) return;
  const table = /^(.*\/table\[\d+\]\/)(?:tbody\[\d+\]\/)?tr\[\d+\]\/cell\[2\]$/.exec(
    points[0]!.path,
  )?.[1];
  if (!table || !points.every((p) => p.path.startsWith(table))) return;
  const local = pairs.filter((p) => p.path.startsWith(table));
  const labels = local.map((p) => p.label.trim().toLowerCase().replace(/:$/, ''));
  if (
    local.some((p) => p.context.length) ||
    labels.length !== new Set(labels).size ||
    local.some(
      (p) =>
        !panelQuantity(p.label) &&
        !/^(?:maximum system voltage(?: \(vmax\))?|temperature range|dimensions|weight):?$/i.test(
          p.label,
        ),
    )
  )
    return;
  return local;
}

export function ownedModuleSchedule(layout: PdfSourceLayout, rows: PdfRatingRelationship[]) {
  if (rows.length !== 4) return;
  const names = rows.map((r) => nameplateQuantity(r.label[0]!.text));
  if (!(['vmp', 'imp', 'voc', 'isc'] as const).every((q) => names.includes(q))) return;
  const heading = rows[0]!.sections[0]!;
  const titles = layout.items.filter((i) => moduleTitle(i.text));
  const title = titles.find((i) => i.upright && i.y > heading.y && i.height > heading.height);
  if (!title || titles.some((t) => t.text !== title.text)) return;
  return rows.map((row) => ({
    ...row,
    scopedNotes: [title],
    proof: row.proof + ' Explicit module heading and complete electrical point labels.',
  }));
}

// Accept a single bounded thermal table in the same column as a proven
// module schedule. An exact label and repeated right edge are required.
// Bare Power and Voltage labels remain unassigned. They do not establish
// Pmax and Vmp, and a temperature slope never defines its validity domain.
export function moduleThermalRows(
  layout: PdfSourceLayout,
  rows: PdfRatingRelationship[],
): PdfRatingRelationship[] {
  if (!rows.length) return [];
  const owner = rows[0]!,
    left = owner.label[0]!;
  const thermal = layout.items.filter((i) =>
    /^(?:thermal characteristics|temperature ratings)$/i.test(i.text),
  );
  if (thermal.length !== 1) return [];
  const heading = thermal[0]!;
  if (
    !heading.upright ||
    heading.y >= Math.min(...rows.map((r) => r.label[0]!.y)) ||
    heading.height <= left.height ||
    !(
      aligned(left, heading) ||
      Math.abs(heading.x + right(heading) - (owner.sections[0]!.x + right(owner.sections[0]!))) <=
        left.height
    )
  )
    return [];
  const endings = layout.items.filter(
    (i) =>
      i.y < heading.y &&
      i.height === heading.height &&
      /^(?:connectors|curves of pv module)$/i.test(i.text) &&
      // The doubled center difference allows half a heading em, as for the
      // repeated model axis. It cannot justify a shifted value cell.
      (aligned(heading, i) ||
        Math.abs(heading.x + right(heading) - (i.x + right(i))) <= heading.height),
  );
  if (endings.length !== 1) return [];
  const labels = layout.items.filter(
    (i) => i.y < heading.y && i.y > endings[0]!.y && aligned(i, left),
  );
  const expressions = labels.map((i) =>
    /^temperature coefficient (?:of|for) (voc|isc|pmax|voltage|power)$/i
      .exec(i.text)?.[1]
      ?.toLowerCase(),
  );
  if (
    labels.length !== 4 ||
    !expressions.includes('voc') ||
    !expressions.includes('isc') ||
    new Set(expressions).size !== labels.length ||
    labels.some(
      (l, i) => !expressions[i] && !/^nominal module operating temperature \(NMOT\)$/i.test(l.text),
    )
  )
    return [];
  // Adjacent columns can overlap a baseline. A value needs matching
  // typography or it cannot define the repeated right edge. The rectangle
  // check below rejects any other text crossing the actual table.
  const pairs = labels.map((l) =>
    layout.items.filter((i) => sameLine(i, l) && i.x >= right(l) && i.height === l.height),
  );
  if (
    pairs.some(
      (pair, i) =>
        pair.length !== 1 ||
        !pair[0]!.upright ||
        !labels[i]!.upright ||
        pair[0]!.height !== labels[i]!.height ||
        Math.abs(right(pair[0]!) - right(pairs[0]![0]!)) > labels[i]!.height / 4 ||
        (expressions[i] && !/^[−+-]?\s*\d+(?:\.\d+)?\s*(?:%\/°C|\(%\/C\))$/i.test(pair[0]!.text)),
    )
  )
    return [];
  const bound = Math.max(...pairs.map((p) => right(p[0]!)));
  if (
    layout.items.some(
      (i) =>
        i.y < heading.y &&
        i.y > endings[0]!.y &&
        i.x < bound &&
        right(i) > left.x &&
        !labels.includes(i) &&
        !pairs.some((p) => p.includes(i)),
    )
  )
    return [];
  return labels.flatMap((label, index) =>
    expressions[index]
      ? [
          {
            ...owner,
            label: [label],
            value: pairs[index]!,
            sections: [heading],
            proof:
              owner.proof +
              ' Bounded module thermal table with a distinct label and aligned value on each line.',
          },
        ]
      : [],
  );
}

const right = (item: Item) => item.x + item.width;
// Use the same sub-em rounding allowance as the repeated PDF model axis.
// Both sides of the schedule must repeat. No nearest-row or column fallback.
const aligned = (a: Item, b: Item) => Math.abs(a.x - b.x) <= Math.min(a.height, b.height) / 4;

function coverModels(cover: PdfSourceLayout, target: DocumentQualificationTarget) {
  const requested = target.product_model;
  if (
    !requested ||
    target.manufacturer_part_number ||
    (target.target_identifier && target.target_identifier !== requested)
  )
    return;
  const captions = cover.items
    .filter((item) => /\bmodel\b/i.test(item.text))
    .sort((a, b) => a.x - b.x);
  if (captions.length < 2) return;
  const codes = captions.map((item) => /^(.+?)\s+\(model:\s*([A-Z0-9._-]+)\)$/i.exec(item.text));
  const names = codes.map((code) => code?.[1]);
  const models = codes.map((code) => code?.[2]);
  const index = models.indexOf(requested);
  if (
    index < 0 ||
    codes.some((code) => !code) ||
    new Set(models).size !== models.length ||
    new Set(names).size !== names.length ||
    captions.some(
      (item, i) =>
        !item.upright ||
        !sameLine(item, captions[0]) ||
        (i > 0 && right(captions[i - 1]) >= item.x),
    )
  )
    return;
  const titles = cover.items.filter(
    (item) =>
      item.upright &&
      item.y > captions[0].y &&
      item.height > captions[0].height &&
      item.text === names.join(' / '),
  );
  const subjects = cover.items.filter(
    (item) =>
      item.upright &&
      item.y > captions[0].y &&
      item.height > captions[0].height &&
      /^(?:\d+(?:\.\d+)?\s*[WV]\s+)*(?:solar|photovoltaic) (?:panel|module)s?$/i.test(item.text),
  );
  if (titles.length !== 1 || subjects.length !== 1) return;
  return {
    owner: captions[index],
    model: requested,
    cover: [...titles, ...subjects, ...captions],
    codes: models,
  };
}

const declaration =
  /^STC:\s*Irradiance\s+\d+(?:\.\d+)?\s*W\/m²,\s*Cell Temperature\s+[+-]?\d+(?:\.\d+)?\s*°C,\s*Air Mass AM\s*=\s*\d+(?:\.\d+)?$/i;

/** A model named on the preceding cover can explain *why* this family
 * schedule is relevant for review. Even a complete STC statement does not
 * prove that every variant shares the single value column. Keep that
 * uncertainty in every row. Only the caller's validated two-page layout
 * pair from one source edition is eligible. */
export function sharedPanelRatings(
  cover: PdfSourceLayout,
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): PdfRatingRelationship[] {
  if (
    cover.items.some((i) => i.location.page !== 1) ||
    layout.items.some((i) => i.location.page !== 2 || /\bmodels?\b/i.test(i.text))
  )
    return [];
  const selected = coverModels(cover, target);
  if (!selected) return [];
  const { items } = layout;
  const headings = items.filter((item) => /^electrical data\s*\(STC\)$/i.test(item.text));
  const references = items.filter((item) => /^STC:/i.test(item.text));
  const [heading] = headings,
    [ref] = references;
  if (
    headings.length !== 1 ||
    references.length !== 1 ||
    !heading.upright ||
    !ref.upright ||
    !declaration.test(ref.text) ||
    !aligned(heading, ref) ||
    heading.y <= ref.y ||
    heading.height <= ref.height ||
    items.some(
      (item) =>
        selected.codes.some((code) => code && item.text.includes(code)) ||
        (right(item) > heading.x &&
          ((item !== heading && (sameLine(item, heading) || item.y > heading.y)) ||
            (item !== ref && sameLine(item, ref)))),
    )
  )
    return [];
  const body = items.filter(
    (item) => item.y < heading.y && item.y > ref.y && right(item) > ref.x - ref.height / 4,
  );
  const labels = body.filter((item) => aligned(item, ref));
  const pairs = labels.map((label) => ({
    label,
    values: body.filter((item) => item !== label && sameLine(item, label)),
  }));
  if (
    !labels.length ||
    labels.length * 2 !== body.length ||
    pairs.some(
      ({ label, values }) =>
        values.length !== 1 ||
        right(label) >= values[0].x ||
        !label.upright ||
        !values[0].upright ||
        label.height !== values[0].height ||
        Math.abs(right(values[0]) - right(pairs[0].values[0])) > label.height / 4,
    ) ||
    new Set(pairs.map(({ values }) => values[0])).size !== labels.length
  )
    return [];
  const points = pairs.map(({ label, values }) => ({
    key: panelQuantity(label.text),
    label,
    value: values[0],
  }));
  const ratings = points.filter((point) => point.key);
  // Require the full five distinct photovoltaic nameplate quantities.
  // No inference about a missing member or an unnamed neighboring row.
  if (ratings.length !== 5 || new Set(ratings.map((point) => point.key)).size !== 5) return [];
  const tolerances = points.filter(({ label }) =>
    /^Power Output Tolerance\s*-\s*PMAX \(W\)$/i.test(label.text),
  );
  if (
    tolerances.length > 1 ||
    points.some(
      ({ key, label }) =>
        !key &&
        !tolerances.some((entry) => entry.label === label) &&
        !/^(?:Maximum System Voltage|Temperature Range|Maximum Series Fuse Rating|Module Efficiency η m \(%\))$/i.test(
          label.text,
        ),
    )
  )
    return [];
  const units = { pmax: 'W', vmp: 'V', imp: 'A', voc: 'V', isc: 'A' };
  if (
    ratings.some(
      ({ key, value }) =>
        !key || !/^\d+(?:\.\d+)?\s*[VAW]$/.test(value.text) || !value.text.endsWith(units[key]),
    )
  )
    return [];
  const dimensionNotes = items.filter(
    (item) =>
      right(item) < heading.x &&
      /^\*\s*Actual dimensions may vary by ±\d+(?:\.\d+)?\s*(?:in|mm)\.$/i.test(item.text),
  );
  return ratings.map(({ key, label, value }) => ({
    label: [label],
    value: [value],
    identity: [selected.owner],
    model: selected.model,
    sections: [
      heading,
      ref,
      ...(key === 'pmax' ? tolerances.flatMap((row) => [row.label, row.value]) : []),
    ],
    scopedNotes: [...selected.cover.filter((item) => item !== selected.owner), ...dimensionNotes],
    explicitRatingRow: true,
    unresolved: SHARED_PANEL_REVIEW,
    proof:
      'Cover designations and literal model codes followed by a single unpartitioned PV reference schedule.',
  }));
}
