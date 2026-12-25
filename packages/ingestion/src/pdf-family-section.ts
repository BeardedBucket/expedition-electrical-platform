import {
  sameLine,
  type PdfSourceLayout,
  type PdfLayoutItem as Item,
} from './pdf-layout-structure.js';
import type { DocumentQualificationTarget } from './production-contracts.js';
import type { PdfRatingRelationship as Row } from './pdf-layout-qualification.js';

// A bare numeric suffix is unsafe as an alias. Require the literal family,
// the complete printed member list and the same member group repeated as
// the heading of an independently bounded two-column section.
export function familySection(
  cover: PdfSourceLayout,
  layout: PdfSourceLayout,
  target: DocumentQualificationTarget,
): Row[] {
  const identity = target.product_model?.match(/^(.+) ([A-Za-z0-9.-]*\d[A-Za-z0-9.-]*)$/);
  if (
    !identity ||
    [target.target_identifier, target.manufacturer_part_number].some(
      (v) => v && v !== target.product_model,
    )
  )
    return [];
  const ordered = [...cover.items].sort((a, b) => a.location.ordinal! - b.location.ordinal!);
  const starts = ordered.filter((i) => /^for models:?$/i.test(i.text));
  if (starts.length !== 1) return [];
  const index = ordered.indexOf(starts[0]);
  const family = ordered[index - 1],
    list = ordered.slice(index + 1);
  if (
    !family ||
    !family.upright ||
    !starts[0].upright ||
    family.text !== identity[1] ||
    !list.length ||
    list.some(
      (i) =>
        !i.upright ||
        !/^[A-Za-z0-9.-]*\d[A-Za-z0-9.-]*(?:\s*\/\s*[A-Za-z0-9.-]*\d[A-Za-z0-9.-]*)*$/.test(i.text),
    )
  )
    return [];
  const groups = list.map((i) => i.text.split(/\s*\/\s*/));
  if (new Set(groups.flat()).size !== groups.flat().length) return [];
  const member = groups.findIndex((g) => g.includes(identity[2]));
  if (member < 0) return [];
  const group = groups[member];
  const titles = layout.items.filter((i) => i.text.split(/\s+and\s+/i).includes(identity[2]));
  if (
    titles.length !== 1 ||
    titles[0].text.split(/\s+and\s+/i).join('/') !== group.join('/') ||
    !titles[0].upright
  )
    return [];
  const heading = titles[0];
  const sections = layout.items.filter(
    (i) => /^specifications:?$/i.test(i.text) && i.y > heading.y,
  );
  if (sections.length !== 1 || layout.items.some((i) => i !== heading && sameLine(i, heading)))
    return [];
  // An equally prominent heading or a return to the heading margin ends
  // the group, even when that next section names an unknown model.
  const below = layout.items.filter((i) => i.y < heading.y);
  const end = Math.max(
    -Infinity,
    ...below.filter((i) => i.x <= heading.x || i.height >= heading.height).map((i) => i.y),
  );
  const body = below.filter((i) => i.y > end);
  const labels = body.filter((i) =>
    /^(?:(?:typical )?supply voltage|maximum total current|maximum single individual|outlet current|weight)$/i.test(
      i.text,
    ),
  );
  if (
    !labels.length ||
    labels.some((i) => i.x !== labels[0].x || !i.upright) ||
    new Set(labels.map((i) => i.text.toLowerCase())).size !== labels.length
  )
    return [];
  const value = (l: Item) => {
    const line = body.filter((i) => sameLine(i, l) && i !== l);
    return line.length === 1 && line[0].x >= l.x + l.width ? line[0] : undefined;
  };
  const values = labels.map(value);
  if (
    values.some((v) => !v || !v.upright || v.x !== values[0]?.x) ||
    !labels.some((l) => /^maximum total current$/i.test(l.text)) ||
    !labels.some((l) => /supply voltage$/i.test(l.text))
  )
    return [];
  const rows: Row[] = [];
  for (const [n, l] of labels.entries()) {
    const v = values[n]!;
    const label = [l],
      quantity = [v];
    if (/^outlet current$/i.test(l.text)) continue;
    if (/^maximum single individual$/i.test(l.text)) {
      const tail = labels[n + 1];
      if (
        !tail ||
        !/^outlet current$/i.test(tail.text) ||
        tail.y >= l.y ||
        body.some((i) => i.y < l.y && i.y > tail.y)
      )
        continue;
      label.push(tail);
      quantity.push(values[n + 1]!);
    }
    rows.push({
      model: target.product_model,
      identity: [family, starts[0], list[member], heading],
      label,
      value: quantity,
      sections: [sections[0]],
      explicitRatingRow: true,
      useSourceOrder: true,
      proof:
        'cover family and full member group repeated under specifications, separate label and quantity columns',
    });
  }
  return rows;
}
