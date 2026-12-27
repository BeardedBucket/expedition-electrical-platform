import { readLayout } from './pdf-layout-qualification.js';
import type { DocumentExtractionArtifact, QualifiedFactEvidence } from './production-contracts.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { ProductInterfaceScope } from './product-interface-scope.js';

// The last pair may precede unpaired text. Whitespace and capitalization
// cannot prove a break in scope. Accept a separate section or independent
// compliance declarations only. Keep every other continuation for review.
export function contactPlate(doc: DocumentExtractionArtifact, model: string) {
  if (doc.status !== 'extracted') return;
  const pages = doc.blocks.filter((b) => b.locator.section === 'pdf-source-layout.v1');
  const page = pages.find((b) => b.locator.page === 1);
  const items = page && readLayout(doc, page)?.items;
  if (
    !items ||
    doc.blocks.filter(
      (b) =>
        b.kind === 'text_block' &&
        /^(?:max(?:imum)?\.?\s+)?(?:contact\s+)?voltage rating\b/i.test(b.content ?? ''),
    ).length !== 1
  )
    return;
  const index = items.findIndex((i) =>
    /^max(?:imum)?\.? (?:contact )?voltage rating:?$/i.test(i.text),
  );
  const spec = items.findIndex((i) => /^specifications:?$/i.test(i.text));
  const identities = items.filter((i, n) => n < spec && i.text.split(/\s*\/\s*/).includes(model));
  const identity = identities[0];
  if (
    !identity ||
    identities.length !== 1 ||
    !identity.location.path ||
    spec < 1 ||
    index <= spec ||
    !identity.text.split(/\s*\/\s*/).every((t) => /^[\w.-]+$/.test(t))
  )
    return;
  const label = items[index]!,
    value = items[index + 1];
  const match = /^(\d+(?:\.\d+)?)\s*(?:V|Volts?)\s*DC$/i.exec(value?.text ?? '');
  if (
    !value ||
    !match ||
    !Number.isFinite(Number(match[1])) ||
    Number(match[1]) <= 0 ||
    !value.location.path ||
    !label.location.path ||
    !value.upright ||
    !label.upright ||
    value.height !== label.height ||
    label.y !== value.y ||
    value.x <= label.x + label.width ||
    items[spec]!.x !== label.x
  )
    return;
  // A single aligned row is sufficient. For a longer table require the
  // same two column origins throughout. Never skip a model subheading.
  for (let n = spec + 1; n < index; n += 2) {
    const key = items[n]!,
      cell = items[n + 1]!;
    if (
      n + 1 >= index ||
      key.x !== label.x ||
      cell.x !== value.x ||
      key.y !== cell.y ||
      key.y <= label.y ||
      !key.upright ||
      !cell.upright ||
      /^(?:model|variant|part (?:number|no))\b/i.test(key.text)
    )
      return;
  }
  const rest = items.slice(index + 2);
  // Positive evidence of another subject must accompany the heading.
  // Font metrics locate a row. They cannot detach an operating condition.
  const end = rest.findIndex((x, i) => {
    const next = rest[i + 1];
    if (!next || x.x !== label.x || next.y >= x.y) return false;
    const section = rest.slice(i + 1);
    // A detached voltage note remains material even beyond an otherwise
    // valid section break. Never consume a following model's limit as ours.
    if (
      section.some((t) =>
        /\b(?:voltage|vdc|open|closed|only|no load|operating limits?)\b/i.test(t.text),
      )
    )
      return false;
    if (/^(?:agency specifications|certifications|approvals):?$/i.test(x.text))
      return section.some((t) => /\b(?:listed|certified|requirements)\b/i.test(t.text));
    if (/^dimensions:?$/i.test(x.text))
      return /(?:\b(?:width|height|depth)\b|\d\s*(?:mm|inches)\b)/i.test(next.text);
    return (
      /^installation(?: instructions)?:?$/i.test(x.text) &&
      section.some((t) => /\b(?:cables?|wires?|mounting|terminals?)\b/i.test(t.text))
    );
  });
  const tail = end < 0 ? rest : rest.slice(0, end);
  // Regulatory predicates describe the device, not operating points.
  // An isolated suffix without its predicate is not a new row.
  const after = end < 0 ? [] : rest.slice(end + 1);
  const compliance =
    tail.length > 0 &&
    tail.every(
      (t, i) =>
        t.y < label.y &&
        t.x >= label.x &&
        t.x < value.x &&
        ((/^[a-z]+ (?:protected|certified|listed)$/i.test(t.text) &&
          after.some((p) =>
            p.text.toLowerCase().includes(t.text.toLowerCase().split(' ')[0]! + ' protect'),
          )) ||
          (i > 0 && /^(?:[a-z]+ )?marked$/i.test(t.text) && t.x > label.x)),
    );
  return {
    identity: { text: identity.text, locator: identity.location.path },
    label,
    value,
    tail,
    ambiguous: tail.length > 0 && !compliance,
    volts: Number(match[1]),
  };
}
export function switchVoltage(
  doc: DocumentExtractionArtifact,
  scope: ProductInterfaceScope,
  model: string,
) {
  if (scope.token !== 'single_circuit_dc_switch' || scope.family_review || scope.holds.length)
    return [];
  const plate = contactPlate(doc, model);
  if (!plate || !scope.evidence.some((e) => e.locator === plate.identity.locator)) return [];
  const { label, value, tail, ambiguous } = plate;
  const meaning: ConsumerMeaning = {
    quantity: 'max_contact_voltage',
    target: 'switch.maximum_contact_voltage_v',
    basis: 'absolute',
    value: plate.volts,
    unit: 'V',
    mode: ambiguous ? 'unknown' : 'all',
    domain: 'dc',
    direction: 'bidirectional',
    conditions: [],
    ...(ambiguous ? { use: 'reference' as const } : {}),
    review: 'switch_voltage',
    publication_notes: tail.map((i) => i.text),
  };
  const evidence: QualifiedFactEvidence[] = [value, label, ...tail].map((v, i) => ({
    role: i === 0 ? 'value' : i === 1 ? 'label' : 'context',
    locator: v.location,
    text: v.text,
  }));
  return [
    { meaning, literal: value.text, locator: value.location.path!, evidence, conflict: ambiguous },
  ];
}
