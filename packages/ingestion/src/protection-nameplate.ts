import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { parse, type DefaultTreeAdapterTypes as Html } from 'parse5';
import type { CapturedSource } from './capture-types.js';
import { DEFAULT_DOCUMENT_EXTRACTION_LIMITS as limits } from './document-extraction.js';
import {
  artifactReference,
  buildQualifiedFactArtifact,
  type DocumentExtractionArtifact,
  type QualifiedFactArtifact,
  type QualifiedFactEvidence,
} from './production-contracts.js';

export const PROTECTION_NAMEPLATE = 'protection-nameplate.v1';
export const ORDER_MARKING = 'protection-ordering.v1';
type Entry = { node: Html.Element; path: string; scope?: Html.Element };
type Passage = { text: string; path: string };
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const attr = (e: Html.Element, key: string) => e.attrs.find((a) => a.name === key)?.value;
const text = (e: Html.ChildNode): string =>
  'value' in e ? e.value : 'childNodes' in e ? e.childNodes.map(text).join('') : '';
const hidden = new Set([
  'nav',
  'aside',
  'footer',
  'header',
  'style',
  'template',
  'noscript',
  'form',
  'script',
]);
const amp = /^(\d+(?:\.\d+)?)\s*A$/;
// Only bare markings and fuse form descriptors fit the title grammar.
// A free adjective could be a duty, time window or an interrupting value.
const fuse =
  /^(\d+(?:\.\d+)?\s*A)\s+((?:(?:micro|mini|midi|maxi|mega|blade|cartridge|anl|class [a-z])\s+)?fuse)$/i;
const breaker = /^(?:\d+[\s-]*pole\s+)?(?:outdoor |indoor )?circuit breaker(?: box)?$/i;
// A single marked breaker on a product page. Keep all fields together,
// including the curve letter. This only interprets the nominal A token.
const ratedBreaker =
  /^(circuit breaker)\s+[\w.-]+\s+\d+(?:\.\d+)?\s*V(?:DC|AC)\s+(\d+(?:\.\d+)?\s*A)\s+\d+P\s+[A-Z]$/i;
const productType = /^https?:\/\/schema\.org\/Product\/?$/;
const groupType = /^https?:\/\/schema\.org\/ProductGroup\/?$/;

// Keep a value-independent label. The exact source heading and complete
// selected variant name stay attached alongside the literal amp token.
function titleRating(heading: string, name: string) {
  const single = ratedBreaker.exec(heading);
  if (single && name === heading)
    return { kind: 'circuit_breaker' as const, raw: single[2], label: single[1] };
  const match = fuse.exec(heading);
  if (match && heading === name) return { kind: 'fuse' as const, raw: match[1], label: match[2] };
  const [label] = heading.split(/\s*\|\s*/);
  if (!breaker.test(label) || !name.startsWith(heading + ' - ')) return;
  const raw = name.slice(heading.length + 3);
  if (amp.test(raw)) return { kind: 'circuit_breaker' as const, raw, label };
}

// Read the document's primary ownership graph only. Nested recommendations,
// offers and navigation links cannot supply a SKU or the ampere field. Paths
// follow the extractor's one-based sibling and JSON-LD record convention.
function ownership(source: CapturedSource) {
  const entries: Entry[] = [];
  const products: { record: Record<string, unknown>; path: string }[] = [];
  let malformed = false;
  const visit = (parent: Html.ParentNode, path: string, scope?: Html.Element) => {
    const counts = new Map<string, number>();
    for (const node of parent.childNodes) {
      if (!('tagName' in node)) continue;
      const tag = node.tagName,
        index = (counts.get(tag) ?? 0) + 1;
      counts.set(tag, index);
      const next = path + '/' + tag + '[' + index + ']';
      if (tag === 'script' && attr(node, 'type') === 'application/ld+json') {
        try {
          const data: unknown = JSON.parse(text(node));
          const records = Array.isArray(data)
            ? data
            : object(data) && Array.isArray(data['@graph'])
              ? data['@graph']
              : [data];
          records.forEach((record, i) => {
            if (
              object(record) &&
              (record['@type'] === 'Product' || record['@type'] === 'ProductGroup')
            )
              products.push({ record, path: next + '/record[' + (i + 1) + ']' });
          });
        } catch {
          malformed = true;
        }
      }
      if (
        hidden.has(tag) ||
        attr(node, 'hidden') !== undefined ||
        attr(node, 'aria-hidden') === 'true'
      )
        continue;
      const local = attr(node, 'itemscope') !== undefined ? node : scope;
      entries.push({ node, path: next, scope: local });
      visit(node, next, local);
    }
  };
  // Some retained responses preserve transport gzip alongside decoded DOM
  // text. Verify the compressed bytes first and cap the expansion at the
  // existing parser limit. Never trust a separately supplied text body.
  let bytes = source.body.bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      bytes = gunzipSync(bytes, { maxOutputLength: limits.max_input_bytes });
    } catch {
      return;
    }
  }
  visit(parse(new TextDecoder().decode(bytes)), 'root');
  if (!malformed) return { entries, products };
}

function microdata(entries: Entry[], h1: Entry, model: string) {
  const owner = h1.scope;
  if (
    !owner ||
    !productType.test(attr(owner, 'itemtype') ?? '') ||
    attr(owner, 'itemref') !== undefined
  )
    return;
  const fields = (key: string) =>
    entries.filter(
      (e) => e.scope === owner && attr(e.node, 'itemprop')?.split(/\s+/).includes(key),
    );
  const [sku, ...others] = fields('sku');
  const [title, ...titles] = fields('name');
  const container = h1.path.slice(0, h1.path.lastIndexOf('/'));
  if (
    !sku ||
    others.length ||
    !title ||
    titles.length ||
    !(title === h1 || title.path.startsWith(h1.path + '/')) ||
    !sku.path.startsWith(container + '/') ||
    /\/(?:section|article|li|table)\[/.test(sku.path.slice(container.length)) ||
    entries.some((e) => e.path.startsWith(container + '/') && /^h[2-6]$/.test(e.node.tagName)) ||
    clean(text(sku.node)) !== model ||
    attr(sku.node, 'content') !== undefined ||
    attr(title.node, 'content') !== undefined ||
    clean(text(title.node)) !== clean(text(h1.node)) ||
    [...fields('mpn'), ...fields('model')].some(
      (e) => (attr(e.node, 'content') ?? clean(text(e.node))) !== model,
    )
  )
    return;
  const name = { text: clean(text(title.node)), path: title.path };
  if (!fuse.test(name.text)) return;
  return {
    sku: { text: clean(text(sku.node)), path: sku.path },
    name,
    comparison: [] as Passage[],
  };
}

function group(
  owner: { record: Record<string, unknown>; path: string },
  heading: string,
  uri: string,
  model: string,
) {
  const { record, path } = owner;
  if (
    record['@type'] === 'Product' &&
    ratedBreaker.test(heading) &&
    record.name === heading &&
    /^https?:\/\/schema\.org\/?$/i.test(String(record['@context'])) &&
    record.sku === model &&
    (record.model === undefined || record.model === model) &&
    (record.mpn === undefined || record.mpn === model) &&
    record.hasVariant === undefined &&
    (record.url === undefined || record.url === uri)
  ) {
    return {
      sku: { text: model, path: path + '/sku' },
      name: { text: heading, path: path + '/name' },
      comparison: [] as Passage[],
    };
  }
  if (
    record['@type'] !== 'ProductGroup' ||
    !/^https?:\/\/schema\.org\/?$/.test(String(record['@context'])) ||
    record.url !== uri ||
    record.name !== heading ||
    !Array.isArray(record.hasVariant) ||
    record.sku !== undefined ||
    record.mpn !== undefined ||
    record.model !== undefined ||
    record.additionalProperty !== undefined ||
    record.hasVariant.length > limits.max_items
  )
    return;
  // A chooser is a set, not a mapping by position. Require its complete
  // one-to-one agreement with the variant suffixes, regardless of order.
  const [title, ...details] = heading.split(/\s*\|\s*/);
  if (!breaker.test(title)) return;
  let choices: number[] | undefined;
  for (const part of details) {
    const alternatives = /^(?:(?:choose|select) )?(?:amps?|amperage|current)\s*:\s*(.+)$/i.exec(
      part,
    );
    if (alternatives) {
      if (choices) return;
      choices = alternatives[1].split(/\s*[,/]\s*/).map((s) => Number(amp.exec(s)?.[1]));
      if (
        choices.some((n) => !Number.isFinite(n) || n <= 0) ||
        new Set(choices).size !== choices.length
      )
        return;
    } else if (!/\bcircuit breaker\b/i.test(part) || /\d\s*A\b/i.test(part)) return;
  }
  const currents = new Set<number>(),
    identities = new Set<string>();
  const comparison: Passage[] = [];
  let selected: { sku: Passage; name: Passage } | undefined;
  for (const [i, v] of record.hasVariant.entries()) {
    if (
      !object(v) ||
      v['@type'] !== 'Product' ||
      typeof v.name !== 'string' ||
      typeof v.sku !== 'string' ||
      !v.sku.trim() ||
      v.sku !== v.sku.trim() ||
      identities.has(v.sku) ||
      [v.mpn, v.model].some((item) => item !== undefined && item !== v.sku) ||
      v.isVariantOf !== undefined ||
      v.brand !== undefined ||
      v.manufacturer !== undefined ||
      v.additionalProperty !== undefined ||
      v.hasVariant !== undefined ||
      v.name.length > limits.max_text_length
    )
      return;
    const rating = titleRating(heading, v.name);
    const amps = Number(amp.exec(rating?.raw ?? '')?.[1]);
    if (!Number.isFinite(amps) || amps <= 0 || currents.has(amps)) return;
    currents.add(amps);
    identities.add(v.sku);
    const local = path + '/hasVariant[' + (i + 1) + ']';
    const sku = { text: v.sku, path: local + '/sku' },
      name = { text: v.name, path: local + '/name' };
    if (v.sku === model) selected = { sku, name };
    else comparison.push(sku, name);
  }
  if (
    !selected ||
    currents.size < 2 ||
    (choices && (choices.length !== currents.size || choices.some((n) => !currents.has(n))))
  )
    return;
  return { ...selected, comparison: [{ text: heading, path: path + '/name' }, ...comparison] };
}

/** Preserve only the nameplate current on an expressly identified protective
 * device. Its interruption capability, load duty, poles and application remain
 * independent design inputs. No SKU digits or surrounding prose supply amps. */
export function qualifyProtectionNameplate(
  source: CapturedSource,
  d: DocumentExtractionArtifact,
  model: string,
): QualifiedFactArtifact[] {
  if (
    !model ||
    !source.media_type?.includes('html') ||
    !d.source_acquisition ||
    d.status !== 'extracted' ||
    d.diagnostics?.some((x) => /limit_reached|partial|snapshot/.test(x.code)) ||
    source.body.bytes.length > limits.max_input_bytes ||
    'sha256:' + createHash('sha256').update(source.body.bytes).digest('hex') !== source.content_hash
  )
    return [];
  const headings = d.blocks.filter(
    (b) => b.kind === 'heading' && b.heading_level === 1 && b.locator.kind === 'html',
  );
  if (headings.length !== 1 || !headings[0].content || !headings[0].locator.path) return [];
  const heading = clean(headings[0].content);
  if (
    !fuse.test(heading) &&
    !breaker.test(heading.split(/\s*\|\s*/)[0]) &&
    !ratedBreaker.test(heading)
  )
    return [];
  const graph = ownership(source);
  if (!graph) return [];
  const { entries, products } = graph;
  if (ratedBreaker.test(heading)) {
    const canonical = entries.filter(
      (e) => e.node.tagName === 'link' && attr(e.node, 'rel') === 'canonical',
    );
    if (canonical.length !== 1 || attr(canonical[0]!.node, 'href') !== source.final_uri) return [];
  }
  const titles = entries.filter((e) => e.node.tagName === 'h1');
  const scopes = entries.filter(
    (e) =>
      e.scope === e.node &&
      [productType, groupType].some((re) => re.test(attr(e.node, 'itemtype') ?? '')),
  );
  if (
    titles.length !== 1 ||
    titles[0].path !== headings[0].locator.path ||
    clean(text(titles[0].node)) !== heading ||
    products.length + scopes.length !== 1
  )
    return [];
  const selected = products.length
    ? group(products[0], heading, source.final_uri, model)
    : microdata(entries, titles[0], model);
  if (!selected) return [];
  const { sku, name, comparison } = selected;
  const rating = titleRating(heading, name.text);
  const amps = Number(amp.exec(rating?.raw ?? '')?.[1]);
  if (!rating || !Number.isFinite(amps) || amps <= 0) return [];
  const { raw, label } = rating;
  const witness = (role: QualifiedFactEvidence['role'], p: Passage): QualifiedFactEvidence => ({
    role,
    text: p.text,
    locator: { kind: 'html', path: p.path },
    source_reference: d.source_capture,
  });
  return [
    buildQualifiedFactArtifact({
      source_capture: d.source_capture,
      source_acquisition: d.source_acquisition,
      document_extraction: artifactReference('document_extraction', d),
      acquisition_candidate_id: d.acquisition_candidate_id,
      qualifier: 'source-product-html',
      qualifier_version: PROTECTION_NAMEPLATE,
      qualification_state: 'structurally_supported',
      metadata: {
        source_wording: name.text,
        source_label: label,
        raw_identifier: sku.text,
        raw_value: raw,
        source_unit: 'A',
        applicability: {
          kind: 'exact_product',
          value: sku.text,
          reason:
            'The product heading and its exact source SKU establish only the printed ampere option.',
        },
      },
      evidence: [
        witness('subject', sku),
        witness('applicability', { text: heading, path: titles[0].path }),
        witness('label', { text: label, path: titles[0].path }),
        witness('value', { text: raw, path: name.path }),
        witness('context', name),
        ...comparison.map((p) => witness('context', p)),
      ],
    }),
  ];
}

export function protectionNameplateMeaning(f: QualifiedFactArtifact) {
  if (f.qualifier_version === ORDER_MARKING) return orderingMeaning(f);
  const m = f.metadata;
  if (
    f.human_source ||
    f.qualifier !== 'source-product-html' ||
    f.qualifier_version !== PROTECTION_NAMEPLATE ||
    f.qualification_state !== 'structurally_supported' ||
    m.applicability.kind !== 'exact_product' ||
    !m.raw_identifier ||
    m.raw_identifier !== m.applicability.value ||
    m.source_unit !== 'A' ||
    m.conditions?.length ||
    m.alternative_interpretations?.length ||
    m.duration ||
    m.temperature_context
  )
    return;
  const exact = (role: QualifiedFactEvidence['role']) => {
    const matches = f.evidence?.filter((e) => e.role === role);
    return matches?.length === 1 ? matches[0] : undefined;
  };
  const heading = exact('applicability'),
    sku = exact('subject'),
    value = exact('value');
  if (
    !heading?.text ||
    !heading.locator?.path?.endsWith('/h1[1]') ||
    !sku?.locator?.path ||
    sku.text !== m.raw_identifier ||
    !value?.locator?.path ||
    value.text !== m.raw_value ||
    f.evidence?.some(
      (e) =>
        !e.locator?.path ||
        e.locator.kind !== 'html' ||
        e.source_reference?.digest !== f.source_capture.digest,
    ) ||
    !f.evidence?.some(
      (e) =>
        e.role === 'context' &&
        e.text === m.source_wording &&
        e.locator?.path === value.locator?.path,
    )
  )
    return;
  const rating = titleRating(heading.text, m.source_wording);
  if (
    !rating ||
    rating.raw !== m.raw_value ||
    rating.label !== m.source_label ||
    exact('label')?.text !== rating.label ||
    exact('label')?.locator?.path !== heading.locator.path
  )
    return;
  if (ratedBreaker.test(heading.text)) {
    if (
      !sku.locator.path.endsWith('/sku') ||
      sku.locator.path.slice(0, -4) + '/name' !== value.locator.path
    )
      return;
  } else if (rating.kind === 'circuit_breaker') {
    const prefix = sku.locator.path.match(/^(.+)\/hasVariant\[\d+\]\/sku$/)?.[1];
    if (
      !prefix ||
      sku.locator.path.slice(0, -4) + '/name' !== value.locator.path ||
      !f.evidence?.some(
        (e) =>
          e.role === 'context' && e.text === heading.text && e.locator?.path === prefix + '/name',
      )
    )
      return;
  } else if (
    !value.locator.path.startsWith(heading.locator.path) ||
    !sku.locator.path.startsWith(
      heading.locator.path.slice(0, heading.locator.path.lastIndexOf('/') + 1),
    )
  )
    return;
  const amps = Number(amp.exec(rating.raw)?.[1]);
  if (Number.isFinite(amps) && amps > 0)
    return { kind: rating.kind, value: amps, unit: 'A' as const };
}

// Ordering tables can split one fuse marking over multiple packaging rows.
// A local ampere cell must agree with the product marking and the catalog
// stem. For blocks, accept only the first fully specified row under a pair
// of explicitly labeled class columns. Never fill down an omitted cell.
type Piece = { text: string; path: string };
// A product title and a catalogue rating cell express the same markings.
// Keep voltage, domain, current, protected pole count and curve indivisible
// when parsing. No suffix establishes interruption or a usable series path.
export function breakerLegend(s: string) {
  return /^(?:circuit breaker\s+[\w.-]+\s+)?(\d+(?:\.\d+)?)\s*V(DC|AC)\s+(\d+(?:\.\d+)?)\s*A\s+([1-4])P\s+([A-Z])$/i.exec(
    s,
  );
}
function breakerWindow(parts: Piece[], model: string) {
  const [code, description, rating, subject, ...rest] = parts;
  const value = rest.pop();
  const label = rest.at(-1);
  if (
    !code ||
    !description ||
    !rating ||
    !subject ||
    !label ||
    !value ||
    !/^catalog(?:ue)? (?:no\.?|number)$/i.test(code.text) ||
    !/^description$/i.test(description.text) ||
    !/^ratings?$/i.test(rating.text) ||
    subject.text !== model ||
    !/^([\w.-]+\s+)?(?:(AC|DC)\s+)?(?:MCB|circuit breaker)$/i.test(
      rest
        .map((x) => x.text)
        .join(' ')
        .replace(/\s*-\s*/g, '-')
        .replace(/-(DC|AC) /i, ' $1 '),
    ) ||
    new Set(parts.map((p) => p.path)).size !== parts.length
  )
    return;
  const mark = breakerLegend(value.text);
  if (
    !mark ||
    rest.some((x) =>
      new RegExp('\\b' + (mark[2]!.toUpperCase() === 'DC' ? 'AC' : 'DC') + '\\b', 'i').test(x.text),
    )
  )
    return;
  return {
    kind: 'circuit_breaker' as const,
    value: { ...value, text: mark[3]! },
    label,
    subject,
    window: parts,
  };
}
// Column-major PDF text order is not row ownership. Require an upright
// vector witness, exact column starts and one common data baseline. The
// header band tolerates small font offsets only inside half a glyph height.
// A conflicting, split or unlocated cell leaves the row unqualified.
function positionedBreaker(
  doc: DocumentExtractionArtifact,
  cells: Piece[],
  model: string,
  page: number,
) {
  const grids = doc.blocks.filter(
    (b) =>
      b.kind === 'structured' &&
      b.locator.page === page &&
      b.content?.includes('"pdf-vector-grid.v1"'),
  );
  if (grids.length !== 1 || doc.status !== 'extracted') return;
  let grid: import('./pdf-vector-structure.js').PdfGrid;
  try {
    grid = JSON.parse(grids[0]!.content!);
  } catch {
    return;
  }
  if (grid.version !== 'pdf-vector-grid.v1' || !Array.isArray(grid.items)) return;
  const items = grid.items;
  const find = (pattern: RegExp) => {
    const matches = items.filter((i) => pattern.test(i.text));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const h = find(/^catalog(?:ue)? (?:no\.?|number)$/i),
    label = find(/^description$/i),
    rated = find(/^ratings?$/i);
  const exact = items.filter((i) => i.text === model);
  const key = exact[0];
  if (
    exact.length !== 1 ||
    !key ||
    !h ||
    !label ||
    !rated ||
    !(h.x < label.x && label.x < rated.x && h.x === key.x && h.y > key.y) ||
    ![label, rated].every((x) => Math.abs(x.y - h.y) < Math.min(h.height, x.height) / 2)
  )
    return;
  const row = items
    .filter((i) => Math.abs(i.y - key.y) < Math.max(i.height, key.height) / 2)
    .sort((a, b) => a.x - b.x);
  if (
    row[0] !== key ||
    row[1]?.x !== label.x ||
    row.at(-1)?.x !== rated.x ||
    row.some((x) => x.y !== key.y)
  )
    return;
  const selected = [h, label, rated, ...row];
  const pieces = selected.flatMap((i) =>
    i.upright && i.location?.page === page
      ? cells.filter((c) => c.path === i.location.path && c.text === i.text)
      : [],
  );
  if (pieces.length === selected.length) return breakerWindow(pieces, model);
}
function lastMatching(rows: Piece[], test: (p: Piece) => boolean) {
  for (let i = rows.length - 1; i >= 0; i--) if (test(rows[i]!)) return i;
  return -1;
}
function orderRow(lines: Piece[], model: string) {
  const exact = lines.filter((r) => r.text === model);
  if (exact.length !== 1) return;
  const index = lines.indexOf(exact[0]!);
  const start = lastMatching(lines.slice(0, index), (r) => /^ordering information$/i.test(r.text));
  if (start < 0) return;
  const before = lines.slice(start, index);
  const heading = before
    .map((r) => r.text)
    .join(' ')
    .replace(/\s+/g, ' ');
  if (
    /^ordering information ampere rating catalog number product marking pack quantity ordering number\b/i.test(
      heading,
    )
  ) {
    const title = lines.slice(0, start).filter((l) => /^class [a-z]+ fuses$/i.test(l.text));
    if (title.length !== 1) return;
    const stem = lastMatching(
      before,
      (l) =>
        /^[A-Z0-9.-]+$/i.test(l.text) && /[A-Z]/i.test(l.text) && model.startsWith(l.text + '.'),
    );
    if (stem < 1) return;
    const [value, code, mark] = before.slice(stem - 1);
    const current = mark?.text.match(/^([a-z][a-z0-9.-]*)\s+(\d+(?:\.\d+)?)\s*A$/i);
    if (
      !value ||
      !current ||
      current[2] !== value.text ||
      !code?.text.startsWith(current[1]!) ||
      !/^\d+(?:\.\d+)?$/.test(value.text) ||
      !before
        .slice(stem + 2)
        .every((l) => /^\d+$/.test(l.text) || l.text.startsWith(code.text + '.'))
    )
      return;
    const end = before.findIndex((p) => /^UPC$/i.test(p.text));
    if (end < 0 || end >= stem - 1) return;
    return {
      kind: 'fuse' as const,
      value,
      label: title[0]!,
      subject: exact[0]!,
      window: [title[0]!, ...before.slice(0, end + 1), ...before.slice(stem - 1), exact[0]!],
    };
  }
  if (
    !/^ordering information .*amp rating poles class [a-z]+ ordering number midget ordering number /i.test(
      heading,
    )
  )
    return;
  const title = lines.slice(0, start).find((l) => /\bfuse (?:blocks|holders)\b/i.test(l.text));
  const value = before.at(-2);
  const options = lines.slice(index, index + 4);
  if (
    !title ||
    !value ||
    !amp.test(value.text + 'A') ||
    !/^[1-9]\d*$/.test(before.at(-1)!.text) ||
    !/non-din\*? dinr non-din\*? dinr \d+(?:\.\d+)? \d+$/i.test(heading) ||
    before.filter((l) => /^poles$/i.test(l.text)).length !== 1 ||
    options.length !== 4 ||
    new Set(options.map((x) => x.text)).size !== 4 ||
    options[1]!.text !== model + 'DINR' ||
    options[3]!.text !== options[2]!.text + 'DINR'
  )
    return;
  return {
    kind: 'fuse_holder' as const,
    value,
    label: title,
    subject: exact[0]!,
    window: [title, ...before, ...options],
  };
}
export function qualifyOrderingMarking(
  d: DocumentExtractionArtifact,
  model: string,
): QualifiedFactArtifact[] {
  if (!model || !d.source_acquisition || !['extracted', 'partially_extracted'].includes(d.status))
    return [];
  const cells = d.blocks.flatMap((b) =>
    b.kind === 'text_block' &&
    b.locator.kind === 'pdf' &&
    b.locator.path &&
    b.locator.page &&
    b.content
      ? [{ path: b.locator.path, page: b.locator.page, text: clean(b.content) }]
      : [],
  );
  const hits = cells.filter((c) => c.text === model);
  if (hits.length !== 1) return [];
  const page = hits[0]!.page;
  // Completed page only. A truncated later page remains explicitly partial.
  const segmented = d.diagnostics?.some((x) => x.code === 'order_pages_only');
  if (segmented && d.diagnostics?.some((x) => x.code.endsWith('limit_reached'))) return [];
  if (d.status !== 'extracted' && !segmented && !cells.some((c) => c.page > page)) return [];
  const local = cells.filter((c) => c.page === page);
  const row = orderRow(local, model) ?? positionedBreaker(d, local, model, page);
  if (!row || !(Number(row.value.text) > 0)) return [];
  const witness = (role: QualifiedFactEvidence['role'], p: Piece): QualifiedFactEvidence => ({
    role,
    text: p.text,
    locator: { kind: 'pdf', page, path: p.path },
    source_reference: d.source_capture,
  });
  return [
    buildQualifiedFactArtifact({
      source_capture: d.source_capture,
      source_acquisition: d.source_acquisition,
      document_extraction: artifactReference('document_extraction', d),
      acquisition_candidate_id: d.acquisition_candidate_id,
      qualifier: 'pdf-ordering',
      qualifier_version: ORDER_MARKING,
      qualification_state: 'structurally_supported',
      metadata: {
        source_wording: row.label.text,
        source_label: row.label.text,
        raw_identifier: model,
        raw_value: row.value.text,
        source_unit: 'A',
        applicability: {
          kind: 'exact_product',
          value: model,
          reason:
            'Exact local order row. Printed ampere marking only, subject to table, family and application review.',
        },
      },
      evidence: [
        witness('subject', row.subject),
        witness('applicability', row.subject),
        witness('label', row.label),
        witness('value', row.value),
        ...row.window.map((c) => witness('context', c)),
      ],
    }),
  ];
}

function orderingMeaning(f: QualifiedFactArtifact) {
  const m = f.metadata;
  if (
    m.conditions?.length ||
    m.alternative_interpretations?.length ||
    m.duration ||
    m.temperature_context ||
    f.human_source ||
    f.qualifier !== 'pdf-ordering' ||
    f.qualification_state !== 'structurally_supported' ||
    m.applicability.kind !== 'exact_product' ||
    !m.raw_identifier ||
    m.raw_identifier !== m.applicability.value ||
    m.source_unit !== 'A' ||
    !f.evidence?.length ||
    new Set(f.evidence.map((e) => e.locator?.page)).size !== 1 ||
    f.evidence.some(
      (e) =>
        e.locator?.kind !== 'pdf' ||
        !e.locator.path ||
        !e.text ||
        e.source_reference?.digest !== f.source_capture.digest,
    )
  )
    return;
  const scope = f.evidence
    .filter((e) => e.role === 'context')
    .map((e) => ({ text: e.text!, path: e.locator!.path! }));
  const row = orderRow(scope, m.raw_identifier) ?? breakerWindow(scope, m.raw_identifier);
  if (
    !row ||
    row.label.text !== m.source_wording ||
    row.value.text !== m.raw_value ||
    m.source_label !== m.source_wording
  )
    return;
  for (const [role, piece] of [
    ['subject', row.subject],
    ['value', row.value],
    ['label', row.label],
    ['applicability', row.subject],
  ] as const) {
    const match = f.evidence.filter((e) => e.role === role);
    if (
      match.length !== 1 ||
      match[0]!.locator?.path !== piece.path ||
      match[0]!.text !== piece.text
    )
      return;
  }
  const value = Number(row.value.text);
  if (Number.isFinite(value) && value > 0) return { kind: row.kind, value, unit: 'A' as const };
}
