import { createHash } from 'node:crypto';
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
const productType = /^https?:\/\/schema\.org\/Product\/?$/;
const groupType = /^https?:\/\/schema\.org\/ProductGroup\/?$/;

// Keep a value-independent label. The exact source heading and complete
// selected variant name stay attached alongside the literal amp token.
function titleRating(heading: string, name: string) {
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
  visit(parse(new TextDecoder().decode(source.body.bytes)), 'root');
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
  if (!fuse.test(heading) && !breaker.test(heading.split(/\s*\|\s*/)[0])) return [];
  const graph = ownership(source);
  if (!graph) return [];
  const { entries, products } = graph;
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
  if (rating.kind === 'circuit_breaker') {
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
