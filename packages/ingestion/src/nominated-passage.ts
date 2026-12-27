import { artifactDigest } from './production-contracts.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { DocumentBlock, QualifiedFactEvidence } from './production-contracts.js';

// A nomination identifies a place to look. Parse the complete source unit,
// independently of both the proposed numbers and any automatic interpretation.
// A single, closed grammar for a dimension is useful across different subjects.
// No unparsed prefix, suffix, footnote, time, load or unit can disappear.
function interval(text: string) {
  const t = text
    .replace(/[–−]/g, '-')
    .replace(/[˚°]\s*/g, '°')
    .replace(/\s*(?:℃|degC)/g, '°C')
    .trim();
  const endpoints = t.split(/\s+(?:to|-)\s+/i);
  if (endpoints.length !== 2) return;
  const values = endpoints.map((end) => {
    const match = /^(?:([+-]?\d+(?:\.\d+)?)\s*°F\s+\()?([+-]?\d+(?:\.\d+)?)\s*°C(\))?$/.exec(end);
    if (!match || !!match[1] !== !!match[3]) return;
    const c = Number(match[2]);
    // Dual scales must agree exactly. Do not choose one of two contradictory
    // declarations or invent a tolerance for rounded printed data.
    if (match[1] && (Number(match[1]) - 32) * 5 !== c * 9) return;
    return Number.isFinite(c) ? c : undefined;
  });
  const [min, max] = values;
  return min !== undefined && max !== undefined && min < max ? { min, max } : undefined;
}

const pageOf = (path: string) => /^\/pdf\/page\/\d+\/text\//.exec(path)?.[0];
const bullet = /^[•●]$/;
export function nominatedPassage(
  blocks: readonly DocumentBlock[],
  model: string,
  part: string | null,
  citations: readonly string[],
  identity: string,
  scope: readonly QualifiedFactEvidence[],
) {
  const lines = blocks.flatMap((b) =>
    b.kind === 'text_block' && b.locator.path && b.content
      ? [{ path: b.locator.path, text: b.content, locator: b.locator }]
      : [],
  );
  const picked = lines.filter((l) => citations.includes(l.path));
  const owner = lines.find((l) => l.path === identity);
  if (
    !owner ||
    !picked.length ||
    picked.length !== citations.length ||
    new Set(citations).size !== citations.length ||
    ![model, part].includes(owner.text.trim())
  )
    return;
  const page = pageOf(picked[0]!.path);
  if (!page || picked.some((l) => !l.path.startsWith(page))) return;
  const onPage = lines.filter((l) => l.path.startsWith(page));
  // A cited label immediately attached to the independently witnessed
  // identity is context, never an extra operand. Keep it as evidence. Do
  // not trim arbitrary citations (which could hide a competing condition).
  const identityLabels = picked.filter((l) => {
    const next = onPage[onPage.indexOf(l) + 1];
    if (!next || !picked.includes(next)) return false;
    if (next === owner) return /^model(?: name)?\s*:?$/i.test(l.text);
    return (
      !!part &&
      next.text === part &&
      /^(?:sku(?: name)?|part number|order code)\s*:?$/i.test(l.text) &&
      scope.some((e) => e.role === 'subject' && e.locator?.path === next.path)
    );
  });
  const distinct = (test: RegExp) => lines.filter((l) => test.test(l.text)).length === 1;
  const emit = (
    list: typeof lines,
    value: ReturnType<typeof interval>,
    discharge: boolean,
    question: string,
  ) => {
    const last = list.at(-1);
    // A paired battery row has no inline model. Cite the exact identity and
    // order code as well as the header and both siblings. The source order
    // of the citations is immaterial, the extracted hierarchy is not.
    if (discharge) {
      if (!picked.includes(owner)) return;
      const code =
        part &&
        lines.find(
          (l) =>
            l.text === part &&
            scope.some((e) => e.role === 'subject' && e.locator?.path === l.path),
        );
      if (part && !code) return;
      list = [...new Set([...list, owner, ...(code ? [code] : [])])];
    }
    if (discharge) list = [...list, ...identityLabels];
    if (!last || !value || list.length !== picked.length || !list.every((l) => picked.includes(l)))
      return;
    const meaning: ConsumerMeaning = {
      target: discharge ? 'battery.discharge_range_c' : 'thermal.ambient_operating_range_c',
      quantity: discharge ? 'discharge_temperature_range' : 'ambient_temperature_range',
      mode: discharge ? 'discharge' : 'all',
      basis: 'operating',
      direction: 'none',
      domain: 'none',
      value,
      unit: 'degC',
      conditions: [],
    };
    const evidence: QualifiedFactEvidence[] = [
      { role: 'subject', text: owner.text, locator: owner.locator },
      ...list.map((l, i): QualifiedFactEvidence => ({
        role: l === last ? 'value' : i === 0 ? 'label' : 'qualifier',
        locator: l.locator,
        text: l.text,
      })),
    ];
    return { meaning, evidence, question, locator: last.path, literal: last.text };
  };
  const ambient =
    'Confirm the ambient operating envelope for this exact variant. This does not establish full-load power, a heatsink limit or a fitted reading.';
  // Inspect the uncropped extraction too. A competing envelope or restriction
  // elsewhere in the source cannot be removed by shortening the excerpt.
  const ambientLabel = /\b(?:ambient\s+operating|operating\s+ambient)\b/i;
  const first = picked.find((l) => l !== owner && l.text !== part && !identityLabels.includes(l));
  if (!first) return;
  const competing = lines.filter(
    (l) =>
      !picked.includes(l) &&
      (/\b(?:ambient|operating)\b.*\btemp(?:erature)?\b.*(?:\d|range|limit)|\btemp(?:erature)?\b.*\b(?:ambient|operating)\b/i.test(
        l.text,
      ) ||
        // Do not let selecting only one row hide a second temperature
        // declaration, a duty restriction or an unowned conflicting range.
        // A graph axis naming the ambient unit is not a second limit.
        // A number with a unit can be one. A separate performance curve
        // cannot validate any load against this operating envelope.
        (/\d\s*(?:[°˚℃]|degC)/i.test(l.text) &&
          (/\b(?:ambient|operat\w*|discharg\w*|derat\w*|except|unless|restricted|limited|only|above|below|maximum|minimum)\b/i.test(
            l.text,
          ) ||
            (!!interval(l.text) && !/^storage$/i.test(lines[lines.indexOf(l) - 1]?.text ?? ''))))),
  );
  if (
    !competing.length &&
    distinct(ambientLabel) &&
    !lines.some((l) =>
      /\bambient\b.*\b(?:except|only|limited|unless|restricted|derat\w*)\b/i.test(l.text),
    )
  ) {
    // Model-led declarations do not depend on the neighbouring table's order.
    const prefix = model + ' ';
    if (first.text.startsWith(prefix)) {
      const match =
        /^(?:ambient operating|operating ambient) temp(?:erature)?(?: range)?:\s*(.+)$/i.exec(
          first.text.slice(prefix.length),
        );
      if (match) return emit([first], interval(match[1]!), false, ambient);
    }
    // A common environmental section is reviewable only with an explicit
    // versions list independently supported by this page's scope witnesses.
    // Retain all siblings. A column-specific value still needs its own owner.
    const start = onPage.indexOf(first);
    const end = onPage.findIndex(
      (l, i) => i > start && /^electrical(?: specifications)?$/i.test(l.text),
    );
    const section = onPage.findIndex((l) => /^environmental specifications$/i.test(l.text));
    const variants = onPage.slice(start + 1, end);
    const body = onPage.slice(section + 1).filter((l) => !bullet.test(l.text));
    const [title, row, next] = body;
    const match = row && /^temp(?:erature)?:\s*(.+)$/i.exec(row.text);
    if (
      /^versions$/i.test(first.text) &&
      start >= 0 &&
      end > start &&
      section > end &&
      distinct(/^versions$/i) &&
      distinct(/^environmental specifications$/i) &&
      variants.includes(owner) &&
      variants.length > 1 &&
      variants.every((v) => scope.some((e) => e.locator?.path === v.path && e.text === v.text)) &&
      !onPage.slice(end, section).some((l) => variants.some((v) => l.text.includes(v.text))) &&
      title &&
      /^(ambient operating|operating ambient)$/i.test(title.text) &&
      row &&
      match &&
      next &&
      /^storage$/i.test(next.text)
    )
      return emit(
        [first, ...variants, onPage[section]!, title, row],
        interval(match[1]!),
        false,
        'Does the separate environmental section cover every listed version? ' + ambient,
      );
  }
  // In a paired charge/discharge table the immediate parent and BOTH labelled
  // siblings are mandatory. Bind to the same model's preceding qualified row
  // inside the specification block. No assumption about cell/sensor location.
  const i = onPage.indexOf(first);
  const before = onPage[i - 1];
  if (
    !before ||
    competing.length ||
    !owner.path.startsWith(page) ||
    !scope.some(
      (e) => e.role === 'value' && e.locator?.path === before.path && e.text === before.text,
    ) ||
    !distinct(/^operating temperature(?: range)?$/i) ||
    !distinct(/^discharge$/i) ||
    lines.some((l) =>
      /\b(?:discharge (?:operating )?temp(?:erature)?|temperature (?:during|for) discharge)\b/i.test(
        l.text,
      ),
    )
  )
    return;
  const parent = /^operating temperature range$/i.test(first.text)
    ? 1
    : /^operating temperature$/i.test(first.text) && /^range$/i.test(onPage[i + 1]?.text ?? '')
      ? 2
      : 0;
  const [charge, c, discharge, d, next] = onPage.slice(i + parent);
  if (
    !parent ||
    !charge ||
    !/^charge$/i.test(charge.text) ||
    !c ||
    !interval(c.text) ||
    !discharge ||
    !/^discharge$/i.test(discharge.text) ||
    !d ||
    !next ||
    !/^(case|housing|enclosure|dimensions|mechanical specifications)$/i.test(next.text)
  )
    return;
  return emit(
    onPage.slice(i, i + parent + 4),
    interval(d.text),
    true,
    'Confirm discharge only. The neighbouring charge range is distinct. No sensor location, heating permission or ambient equivalence is specified.',
  );
}

// This key is only for duplicate detection inside one reply. A second
// citation of a printed identity label changes the evidence and therefore
// the exact proposal digest, but cannot create another engineering fact.
// Keep different owners, source rows, restrictions and quantities distinct.
export function nominatedRowKey(
  capture: string,
  model: string,
  passage: NonNullable<ReturnType<typeof nominatedPassage>>,
) {
  const { locator, literal, meaning } = passage;
  return artifactDigest({ capture, model, locator, literal, meaning });
}
