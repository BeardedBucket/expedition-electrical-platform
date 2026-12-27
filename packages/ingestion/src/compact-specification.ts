import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { DocumentBlock, QualifiedFactEvidence } from './production-contracts.js';
import type { ProductInterfaceScope } from './product-interface-scope.js';

import { isDeepStrictEqual } from 'node:util';
import type { DocumentExtractionArtifact } from './production-contracts.js';
import { specificationLines, type SpecificationLine } from './specification-lines.js';

// Anchored functions are evidence of logical topology only. Never infer
// contact count from a generic switch or a DC supply from the measured unit.
function functionRole(raw: string): ProductInterfaceScope['role'] | undefined {
  const s = raw
    .toLowerCase()
    .trim()
    .replace(/[–‑-]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*\/\s*/g, '/');
  if (/^(?:dc (?:storage )?battery|storage battery \(dc\))$/.test(s)) return 'battery';
  if (/^dc(?: to | |\/)dc (?:power )?converter$/.test(s)) return 'dc_dc_converter';
  if (
    /^(?:single circuit (?:on\/off dc|dc on\/off) switch|dc switch, single circuit on\/off)$/.test(
      s,
    )
  )
    return 'disconnect';
  if (/^(?:dc )?circuit breaker$/.test(s)) return 'breaker';
  if (/^(?:dc )?fuse$/.test(s)) return 'fuse';
  if (/^(?:dc )?fuse ?holder$/.test(s)) return 'fuse_holder';
}
function fields({ value, label }: SpecificationLine) {
  const raw = value.content!.trim();
  if (label) return [label.content!.trim(), raw] as const;
  const pair = /^([^:]+):\s*(.+)$/.exec(raw);
  return pair ? ([pair[1]!.trim(), pair[2]!.trim()] as const) : undefined;
}
const passage = (b: DocumentBlock) => ({ locator: b.locator.path!, text: b.content! });
const readModel = (s: string) => s.replace(/^model(?: number)?\s*:\s*/i, '');
const modelKey = /^(?:model(?: number)?|variant)$/i;
const orderKey = /^(?:order code|part number)$/i;
function nameOf(s: string) {
  const key = s.toLowerCase().replace(/\s+/g, ' ').trim();
  // Normalize qualifier position independently from row geometry. Never
  // collapse maximum, nominal, rated and continuous into a common basis.
  return key
    .replace(/^(.+?)(?:,\s*|\s+\()(nominal|rated|maximum|continuous)\)?$/, '$2 $1')
    .replace(/^operating voltage range$/, 'operating voltage')
    .replace(/^rated voltage$/, 'voltage rating')
    .replace(/^contact voltage limit$/, 'maximum contact voltage')
    .replace(/^number of (.+ poles)$/, '$1')
    .replace(/^series of (recommended )?fuse$/, '$1fuse series');
}
function scopeOf(text: string): RegExp | undefined {
  const terms: string[] = [];
  if (/\b(?:current|amps?)\b|\d\s*a\b/i.test(text)) terms.push('current');
  if (/\b(?:power|watts?|w)\b/i.test(text)) terms.push('power');
  if (/\b(?:voltage|volts?|vdc)\b/i.test(text)) terms.push('voltage');
  if (/\bcapacity\b/i.test(text)) terms.push('capacity');
  if (/\b(?:class|geometry|series|poles?)\b/i.test(text)) terms.push('class|geometry|series|poles');
  if (terms.length) return new RegExp(terms.join('|'));
}

// A new labelled property and a complete independent sentence may coexist
// with ratings. Fragments, conditions and markers have no such boundary.
// Keep the original locations in either case for interpretation.
function independent(line: SpecificationLine, text: string) {
  if (
    /[*†‡⁰¹²³⁴⁵⁶⁷⁸⁹]|\[\d+\]|\d\s*(?:A(?:h)?|V(?:DC)?|W|°C|seconds?|minutes?|hours?|s|ms|min|h)\b|\b(?:no|not|only|except|if|when|unless|at|above|below|under|over|limit|limits|note|subject|must|may|requires?|derat\w*|maximum|minimum|continuous|peak|ratings?|load|open|closed|duty|operation|operating|temperature|altitude|discharge|charge|model|variant|accessory|optional|setting|intermittent)\b/i.test(
      text,
    )
  )
    return false;
  return (
    !!fields(line) ||
    // The sentence must establish an independent subject. A period
    // alone never detaches a technical fragment from the preceding row.
    /^(?!for\b|with\b|without\b|during\b|use\b|do\b|in\b)[^:;]+(?:\s+(?:includes|has|carries|comes with|contains|is|are)\s+[^:;]+)[.!]?$/i.test(
      text,
    ) ||
    /^(?:a\s+)?[\w-]+[ -]years?\s+[a-z ]+[.!]?$/i.test(text) ||
    /^(?:specifications|electrical (?:data|characteristics)|technical data)$/i.test(text)
  );
}
export function compactSpecification(
  blocks: readonly DocumentBlock[],
  model: string,
  order?: string,
  document?: DocumentExtractionArtifact,
) {
  const lines = specificationLines(blocks, document);
  if (!lines?.length) return;
  const identities = lines.filter(
    (l) => l.heading && !l.label && readModel(l.value.content!.trim()) === model,
  );
  const titles = lines.filter((l) => l.heading && !l.label && functionRole(l.value.content!));
  const id = identities[0]?.value,
    title = titles[0]?.value;
  if (!id || !title || identities.length !== 1 || titles.length !== 1) return;
  const role = functionRole(title.content!)!;
  const protection = ['breaker', 'fuse', 'fuse_holder'].includes(role);
  const body: SpecificationLine[] = [];
  const codes: DocumentBlock[] = [];
  let identitySeen = false,
    roleSeen = false;
  // An explicitly nested sibling is outside the local scope. Without a
  // recoverable boundary, a second subject invalidates this ownership proof.
  let sibling: string | undefined;
  for (const line of lines) {
    const b = line.value;
    if (sibling && b.locator.path!.startsWith(sibling + '/')) continue;
    sibling = undefined;
    if (b === id) {
      identitySeen = true;
      continue;
    }
    if (b === title) {
      roleSeen = true;
      continue;
    }
    const [key, val] = fields(line) ?? [];
    if (key && orderKey.test(key)) {
      if (val !== (order ?? model) || codes.length) return;
      if (line.label) codes.push(line.label);
      codes.push(b);
      continue;
    }
    const text = b.content!.trim();
    if (
      (key && modelKey.test(key)) ||
      (line.heading && (/^(?:model|variant)\b/i.test(text) || /^[\w]+[-.]\w*\d[\w.-]*$/.test(text)))
    ) {
      const nested = b.locator.path!.match(/^(.*\/(?:section|article)\[\d+\])\/h\d\[\d+\]$/)?.[1];
      if (
        !identitySeen ||
        !roleSeen ||
        !nested ||
        id.locator.path!.startsWith(nested + '/') ||
        title.locator.path!.startsWith(nested + '/')
      )
        return;
      sibling = nested;
      continue;
    }
    if (!identitySeen || !roleSeen) {
      if (!independent(line, text) || scopeOf(text)) return;
    }
    body.push(line);
  }
  if (order && order !== model && !codes.length) return;
  const evidence = [title, id, ...codes].map(passage);
  const context: ReturnType<typeof passage>[] = [];
  const issues: { reason: string; evidence: ReturnType<typeof passage>[] }[] = [];
  const notes: { applies?: RegExp; blocks: DocumentBlock[] }[] = [];
  let label: DocumentBlock | undefined;
  type Statement = {
    literal: string;
    locator: string;
    evidence: QualifiedFactEvidence[];
    meaning: ConsumerMeaning;
    question: string;
  };
  const statements: Statement[] = [];
  function add(
    b: DocumentBlock,
    quantity: string,
    value: ConsumerMeaning['value'],
    unit: string,
    basis: ConsumerMeaning['basis'],
    domain: ConsumerMeaning['domain'] = 'none',
    direction: ConsumerMeaning['direction'] = 'none',
    mode = 'all',
    operation?: ConsumerMeaning['conditions'],
  ) {
    const meaning: ConsumerMeaning = {
      quantity,
      target: (protection ? 'protection.' : 'electrical.') + quantity,
      value,
      unit,
      basis,
      domain,
      direction,
      mode,
      conditions:
        operation ?? (basis === 'continuous' ? [{ key: 'duty', value: basis, unit: 'text' }] : []),
      ...(role === 'dc_dc_converter' && basis !== 'nominal' && !operation
        ? {
            review:
              basis === 'rated'
                ? ('converter_plate' as const)
                : direction === 'input'
                  ? ('converter_window' as const)
                  : ('converter_adjustment' as const),
            use: 'reference' as const,
          }
        : {}),
      ...(protection
        ? { review: 'protection_marking' as const, use: 'reference' as const }
        : quantity === 'max_contact_voltage'
          ? { review: 'switch_voltage' as const }
          : {}),
    };
    statements.push({
      literal: b.content!,
      locator: b.locator.path!,
      meaning,
      question: protection
        ? 'Confirm the stated device marking for this order code only. Application, interruption and installed contact assignments are separate.'
        : 'Confirm the stated ' +
          basis +
          ' ' +
          quantity.replaceAll('_', ' ') +
          ' on this exact ' +
          title!.content +
          '. No fitted observation follows.',
      evidence: [id!, title!, ...codes, ...(label ? [label] : []), b].map((v, i) => ({
        role: i === 0 ? 'subject' : v === b ? 'value' : 'label',
        locator: v.locator,
        text: v.content!,
      })),
    });
  }
  if (protection) add(title, 'device_function', role, 'text', 'descriptive');

  for (const line of body) {
    label = line.label;
    const b = line.value;
    const parts = fields(line);
    const k = nameOf(parts?.[0] ?? ''),
      v = (parts?.[1] ?? '').replace(/V\s+DC$/i, 'VDC');
    // Operating claims require their own printed basis. A plate interval
    // does not establish regulation, nor can nominal output supply Vin.
    const duty = /^continuous output (current|power) at (\d+(?:\.\d+)?)\s*v\s*dc input$/.exec(k);
    const window = /^(input|output) operating voltage range$/.exec(k);
    const scalar = /^(\d+(?:\.\d+)?)\s*(VDC|A|Ah|W)$/i.exec(v);
    const n = Number(scalar?.[1]),
      u = scalar?.[2]?.toLowerCase();
    if (scalar && (!Number.isFinite(n) || n <= 0)) {
      notes.push({ applies: scopeOf(k), blocks: label ? [label, b] : [b] });
      continue;
    }
    const range = /^(\d+(?:\.\d+)?)\s*(?:to|–|-)\s*(\d+(?:\.\d+)?)\s*VDC$/i.exec(v);
    if (
      role === 'battery' &&
      k === 'operating voltage' &&
      range &&
      +range[1]! > 0 &&
      +range[2]! > +range[1]! &&
      Number.isFinite(+range[2]!)
    )
      add(
        b,
        'operating_voltage_range',
        { min: +range[1]!, max: +range[2]! },
        'V',
        'operating',
        'dc',
        'bidirectional',
      );
    else if (role === 'battery' && k === 'nominal voltage' && u === 'vdc')
      add(b, 'nominal_voltage', n, 'V', 'nominal', 'dc', 'bidirectional');
    else if (role === 'battery' && k === 'nominal capacity' && u === 'ah')
      add(b, 'capacity', n, 'Ah', 'nominal', 'dc');
    else if (role === 'battery' && k === 'continuous discharge current' && u === 'a')
      add(b, 'discharge_current', n, 'A', 'continuous', 'dc', 'output', 'discharge');
    else if (role === 'disconnect' && k === 'maximum contact voltage' && u === 'vdc')
      add(b, 'max_contact_voltage', n, 'V', 'absolute', 'dc', 'bidirectional');
    else if (
      role === 'dc_dc_converter' &&
      duty &&
      ((duty[1] === 'current' && u === 'a') || (duty[1] === 'power' && u === 'w')) &&
      Number.isFinite(+duty[2]!) &&
      +duty[2]! > 0
    )
      add(
        b,
        'output_' + duty[1],
        n,
        u === 'a' ? 'A' : 'W',
        'continuous',
        'dc',
        'output',
        'dc_conversion',
        [{ key: 'input_voltage_v', value: +duty[2]!, unit: 'V' }],
      );
    else if (role === 'dc_dc_converter' && k === 'nominal output voltage' && u === 'vdc')
      add(b, 'output_voltage_nominal', n, 'V', 'nominal', 'dc', 'output', 'dc_conversion');
    else if (
      role === 'dc_dc_converter' &&
      ((k === 'rated output power' && u === 'w') || (k === 'rated output current' && u === 'a'))
    )
      add(
        b,
        u === 'w' ? 'output_power' : 'output_current',
        n,
        u === 'w' ? 'W' : 'A',
        'rated',
        'dc',
        'output',
        'dc_conversion',
      );
    else if (
      role === 'dc_dc_converter' &&
      (k === 'input voltage range' || k === 'adjustable output range' || window) &&
      range &&
      +range[1]! > 0 &&
      +range[2]! > +range[1]! &&
      Number.isFinite(+range[2]!)
    )
      add(
        b,
        k.startsWith('input') ? 'input_voltage_range' : 'output_voltage_range',
        { min: +range[1]!, max: +range[2]! },
        'V',
        'operating',
        'dc',
        k.startsWith('input') ? 'input' : 'output',
        'dc_conversion',
        window ? [] : undefined,
      );
    else if (protection && k === 'voltage rating' && u === 'vdc')
      add(b, 'voltage_rating', n, 'V', 'nominal', 'dc');
    else if (protection && k === 'nominal current' && u === 'a')
      add(b, 'nominal_current', n, 'A', 'nominal');
    else if (
      ((role === 'breaker' && /^(?:dc )?protected poles$/.test(k)) ||
        (role === 'fuse_holder' && k === 'occupied poles')) &&
      /^[1-9]\d*$/.test(v) &&
      Number.isSafeInteger(+v)
    )
      add(
        b,
        k.replace(/^dc /, '').replace(' ', '_'),
        +v,
        'count',
        'descriptive',
        k.startsWith('dc ') ? 'dc' : 'none',
      );
    else if (
      ((role === 'fuse' && k === 'fuse class') ||
        (role === 'fuse_holder' && k === 'holder geometry')) &&
      /^Class [A-Z]{1,3}$/i.test(v)
    )
      add(b, k.replace(' ', '_'), v, 'text', 'descriptive');
    else if (
      ((role === 'fuse' && k === 'fuse series') ||
        (role === 'fuse_holder' && k === 'recommended fuse series')) &&
      /^[A-Z][A-Z0-9-]*$/.test(v)
    )
      add(b, k.replaceAll(' ', '_'), v, 'text', 'descriptive');
    else {
      const text = [label?.content, b.content].filter(Boolean).join(' ');
      const applies = scopeOf(text);
      if (!applies && independent(line, text)) {
        context.push(...(label ? [label, b] : [b]).map(passage));
        continue;
      }
      notes.push({ applies, blocks: label ? [label, b] : [b] });
    }
  }
  const accepted: Statement[] = [];
  for (const quantity of new Set(statements.map((s) => s.meaning.quantity))) {
    const siblings = statements.filter((s) => s.meaning.quantity === quantity);
    const first = siblings[0]!;
    const contexts = notes.filter(
      (x) => quantity !== 'device_function' && (!x.applies || x.applies.test(quantity)),
    );
    const conflicts = siblings.some((s) => !isDeepStrictEqual(s.meaning, first.meaning));
    if (conflicts || contexts.length) {
      issues.push({
        reason:
          'Resolve ' +
          quantity.replaceAll('_', ' ') +
          (conflicts ? ' competing values' : ' applicability') +
          ' for ' +
          model +
          ' before use.',
        evidence: [
          ...siblings.flatMap((s) =>
            s.evidence.flatMap((e) =>
              e.locator?.path && e.text ? [{ text: e.text, locator: e.locator.path }] : [],
            ),
          ),
          ...contexts.flatMap((x) => x.blocks.map(passage)),
        ],
      });
      continue;
    }
    accepted.push({ ...first, evidence: siblings.flatMap((s) => s.evidence) });
  }
  const included = new Set(issues.flatMap((i) => i.evidence.map((e) => e.locator)));
  for (const note of notes) {
    if (!note.blocks.some((b) => included.has(b.locator.path!)))
      issues.push({
        reason: 'Identify the affected property and operating scope for ' + model + '.',
        evidence: note.blocks.map(passage),
      });
  }
  return { role, evidence, statements: accepted, protection, issues, context };
}
