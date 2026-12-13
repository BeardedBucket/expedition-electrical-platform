import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { CapturedSource } from './capture-types.js';
import { walkHtmlElements } from './document-extraction.js';
import {
  buildQualifiedFactArtifact,
  type DocumentExtractionArtifact,
  type DocumentQualificationResult,
  type DocumentSourceLocation,
  type QualifiedFactArtifact,
} from './production-contracts.js';
import { isQualificationProvenance, qualifiedContext } from './qualified-context.js';

const revision = 'html-supply-applicability.v1';
const namedSectionRevision = 'html-supply-applicability.v2';
export const hasScopedHtmlSupply = (fact: QualifiedFactArtifact) =>
  [revision, namedSectionRevision].some(
    (policy) =>
      fact.qualifier_version?.endsWith(`+${policy}`) &&
      fact.evidence?.some((item) => item.note === policy && isQualificationProvenance(item, fact)),
  );

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;
const clean = (value: string) => value.replace(/\s+/g, ' ').trim();
const inert = new Set(['script', 'style', 'template', 'noscript']);
const elements = (node: Element) =>
  node.childNodes.filter((child): child is Element => 'tagName' in child);
const text = (node: Node): string =>
  'value' in node
    ? node.value
    : 'childNodes' in node && (!('tagName' in node) || !inert.has(node.tagName))
      ? node.childNodes.map(text).join(' ')
      : '';
const navigation =
  /^For more (?:detailed )?information about [\w /-]+, please (?:visit|see) the [\w /-]+\s*\.$/i;
const caption = /^(?:technical |electrical |product )?specifications?$/i;
const sectionLabel =
  /^(?:general|electrical|power|communication (?:ports|interfaces)|i\s*\/?\s*o|display|dimensions|other|standards)$/i;
const accessory = /^(?:(?:optional |included |compatible )?accessories|accessory [\w-]+)$/i;
const condition =
  /\b(?:conditions? of use|operating conditions?|supply (?:voltage|range|limits?)|input voltage|derat\w*|(?:all|every) (?:ratings?|specifications?|parameters?)|(?:valid|applicable|applies) (?:if|only|when|to))\b/i;
const numericMarker = /^(?:\([1-9]\d*\)|\[[1-9]\d*\])$/;
const noteMarker = /^\s*(\([1-9]\d*\)|\[[1-9]\d*\])\s+(.+)$/;

interface Context {
  readonly text?: string;
  readonly note?: string;
  readonly locator: DocumentSourceLocation;
}

/** Tighten existing HTML qualification at its common boundary. Source table and
 * cell ownership still come from the original qualifiers. This pass may retain
 * a hold, or record why that exact row passed the scope checks. It does neither
 * source aliasing nor engineering interpretation of a restriction. */
export function scopeHtmlSupplyQualification(
  source: CapturedSource,
  document: DocumentExtractionArtifact,
  allowNamedDisplaySections = false,
) {
  let paths: Map<Element, string> | undefined;
  const locate = (path: string) => {
    if (!paths) {
      paths = new Map();
      // Inspect captured bytes using the same element coordinates as the ordinary
      // extractor. Its per-block limits still govern eligibility and retained text.
      const html = new TextDecoder().decode(source.body.bytes);
      if (source.body.text === undefined || source.body.text === html)
        walkHtmlElements(parse(html), (node, locator) => paths!.set(node, locator));
    }
    return [...paths].find(([, locator]) => locator === path)?.[0];
  };
  function inspect(
    fact: QualifiedFactArtifact,
    value: DocumentSourceLocation,
  ): { holds: Context[]; separateDisplays: Context[] } | undefined {
    const tablePath = value.path?.replace(/\/tr\[\d+\]\/cell\[\d+\]$/, '');
    if (
      !value.row ||
      !value.column ||
      !tablePath ||
      tablePath === value.path ||
      document.status !== 'extracted' ||
      document.diagnostics?.some((item) => /limit_reached|partial|snapshot/.test(item.code))
    )
      return undefined;
    const verified = document.blocks.filter(
      (block) => block.kind === 'table' && block.locator.path === tablePath,
    );
    const table = locate(tablePath);
    if (verified.length !== 1 || !table || table.tagName !== 'table') return undefined;
    const cells = verified[0].cells ?? [];
    const label = fact.evidence?.find((item) => item.role === 'label')?.locator;
    const sameColumn = label?.row === 1 && label.column === value.column;
    if (
      !cells.some(
        (cell) =>
          cell.source_location.path === value.path && cell.value === fact.metadata.raw_value,
      ) ||
      !label ||
      !(sameColumn || label.row === value.row) ||
      !cells.some(
        (cell) =>
          cell.value === fact.metadata.source_label &&
          (cell.source_location.path === label.path ||
            (label.path?.startsWith('utf8:') &&
              cell.row === label.row &&
              cell.column === label.column)),
      )
    )
      return undefined;
    const held: Context[] = [];
    const separateDisplays: Context[] = [];
    const add = (value: string, path: string) =>
      held.push({ text: value, locator: { kind: 'html', path } });
    const hold = (note: string, path: string) =>
      held.push({ note, locator: { kind: 'html', path } });
    // Explicit cross-references on this table, identity axis or supply row may
    // reach beyond the local section. Unmodeled targets cannot clear the hold.
    const referenced = (node: Element | undefined): boolean =>
      !node ||
      node.attrs.some(
        (attr) =>
          ['aria-describedby', 'aria-details', 'headers'].includes(attr.name) ||
          (attr.name === 'href' && attr.value.includes('#')),
      ) ||
      elements(node).some(referenced);
    const rawRows = elements(table).flatMap((child) =>
      child.tagName === 'tr' ? [child] : elements(child).filter((row) => row.tagName === 'tr'),
    );
    if (!rawRows[0] || !rawRows[value.row - 1]) return undefined;
    const axisWidth = elements(rawRows[0]).reduce(
      (sum, cell) => sum + Number(cell.attrs.find((attr) => attr.name === 'colspan')?.value ?? 1),
      0,
    );
    if (
      table.attrs.some((attr) => ['aria-describedby', 'aria-details'].includes(attr.name)) ||
      rawRows.filter((_, index) => index === 0 || index === value.row! - 1).some(referenced)
    )
      hold('Source references require applicability review.', tablePath);
    for (const node of elements(table).filter((child) => child.tagName === 'caption')) {
      const wording = clean(text(node));
      if (wording && !caption.test(wording)) add(wording, paths!.get(node) ?? tablePath);
    }
    if (sameColumn) {
      // In a model-row table, a dedicated condition column qualifies the
      // selected row even though the supply label lives on the header axis.
      for (const heading of cells.filter(
        (cell) =>
          cell.row === 1 &&
          /^(?:(?:general|table-wide|operating) )?(?:conditions?|restrictions?|notes?|applicability|validity)\b/i.test(
            cell.value,
          ),
      )) {
        const restriction = cells.find(
          (cell) => cell.row === value.row && cell.column === heading.column,
        );
        add(restriction?.value ?? heading.value, restriction?.source_location.path ?? tablePath);
      }
    }

    const anchors = new Map<string, Set<number>>();
    for (const cell of cells) {
      for (const segment of cell.inline_segments ?? []) {
        if (segment.kind !== 'superscript') continue;
        // Exact marker notation matters. A naked superscript digit on another
        // row may be a unit exponent and supplies no link to a bracketed note.
        if (numericMarker.test(segment.text)) {
          const marker = segment.text;
          const rows = anchors.get(marker) ?? new Set();
          rows.add(cell.row);
          anchors.set(marker, rows);
        } else if (cell.row === 1 || cell.row === value.row) {
          add(segment.text, cell.source_location.path ?? tablePath);
        }
      }
    }
    const rowCells = new Map<number, (typeof cells)[number][]>();
    for (const cell of cells) {
      const row = rowCells.get(cell.row) ?? [];
      row.push(cell);
      rowCells.set(cell.row, row);
    }
    let foreignSection = false;
    let namedDisplaySection = false;
    const orderedRows = [...rowCells];
    for (const [index, [row, members]] of orderedRows.entries()) {
      if (row === 1 || row === value.row) continue;
      const [lead] = members;
      if (members.length === 1 && lead.column === 1 && lead.colspan === axisWidth) {
        // A full-width accessory heading gives the following rows independent
        // scope. A list of names can still describe an applicability split.
        foreignSection = accessory.test(lead.value);
        namedDisplaySection = false;
        if (
          allowNamedDisplaySections &&
          row > value.row &&
          !foreignSection &&
          !condition.test(lead.value)
        ) {
          const names = lead.value.split('/').map((name) => name.trim());
          const distinctlyNamed =
            names.length > 1 &&
            new Set(names).size === names.length &&
            names.every(
              (name) =>
                /^[\w][\w -]*\d[\w -]*$/.test(name) &&
                !cells.some((cell) => cell.row === 1 && cell.value.includes(name)),
            );
          // A second row must name every display before a following divider.
          // Slash-delimited headings alone cannot exclude source restrictions.
          // Use rendered DOM cells; no product name or connector implies compatibility.
          if (distinctlyNamed && !referenced(rawRows[row - 1])) {
            for (const [displayRow, group] of orderedRows.slice(index + 1)) {
              if (group.length < 2) break;
              if (
                /^display resolution$/i.test(group[0].value) &&
                group.some((cell) => names.every((name) => cell.value.includes(`${name}:`))) &&
                !referenced(rawRows[displayRow - 1])
              ) {
                namedDisplaySection = true;
                separateDisplays.push({ text: lead.value, locator: lead.source_location });
                separateDisplays.push({ text: group[0].value, locator: group[0].source_location });
                break;
              }
            }
          }
        }
        if (foreignSection || namedDisplaySection || sectionLabel.test(lead.value)) continue;
      }
      if (
        !foreignSection &&
        (members.length === 1 ||
          /^(?:(?:general|table-wide) )?(?:operating )?(?:conditions?|restrictions?|notes?|applicability|validity)\b/i.test(
            lead.value,
          ) ||
          members.some((cell) => condition.test(cell.value)) ||
          (namedDisplaySection && referenced(rawRows[row - 1])))
      )
        add(members.map((cell) => cell.value).join(' '), lead.source_location.path ?? tablePath);
    }

    // The nearest authored owner defines the local note scope. Descendant
    // wrappers do not erase notes. Only an explicitly headed accessory
    // section has independent ownership; unattached local prose keeps a hold.
    let owner = table.parentNode;
    while (
      owner &&
      (!('tagName' in owner) || !/^(?:section|article|main|body)$/.test(owner.tagName))
    )
      owner = 'parentNode' in owner ? owner.parentNode : null;
    if (!owner || !('tagName' in owner)) return undefined;
    for (let node = table.parentNode; node && 'tagName' in node; node = node.parentNode) {
      if (node.attrs.some((attr) => ['aria-describedby', 'aria-details'].includes(attr.name)))
        hold(
          'The table owner references external applicability evidence.',
          paths!.get(node) ?? tablePath,
        );
      if (node === owner) break;
    }
    const notes = new Map<string, (Context & { text: string })[]>();
    const visit = (node: Element, fallback: string) => {
      if (node === table || inert.has(node.tagName)) return;
      const path = paths!.get(node) ?? fallback;
      const children = elements(node);
      if (
        node !== owner &&
        node.tagName === 'section' &&
        children.some(
          (child) => /^h[1-6]$/.test(child.tagName) && accessory.test(clean(text(child))),
        ) &&
        !tablePath.startsWith(`${path}/`) &&
        !referenced(node) &&
        !fact.evidence?.some(
          (item) => item.role === 'subject' && item.text && clean(text(node)).includes(item.text),
        )
      )
        return;
      if (/^(?:p|li|dt|dd|note|figcaption|h[1-6])$/.test(node.tagName) || !children.length) {
        const wording = clean(text(node));
        if (!wording) return;
        if (
          /^h[1-6]$/.test(node.tagName) &&
          (caption.test(wording.replace(/^[\d.\s]+/, '')) ||
            wording === fact.metadata.applicability.value)
        )
          return;
        const marker = noteMarker.exec(wording);
        if (!marker) add(wording, path);
        else {
          const id = marker[1];
          notes.set(id, [
            ...(notes.get(id) ?? []),
            { text: marker[2], locator: { kind: 'html', path } },
          ]);
        }
        return;
      }
      const loose = clean(
        node.childNodes
          .filter((child) => 'value' in child)
          .map(text)
          .join(' '),
      );
      if (loose) add(loose, path);
      for (const child of children) visit(child, path);
    };
    visit(owner, tablePath);
    for (const [marker, descriptions] of notes) {
      const rows = anchors.get(marker);
      const note = descriptions[0];
      const scoped =
        descriptions.length === 1 &&
        !!rows &&
        (rows.has(1)
          ? rows.size === 1 && navigation.test(note.text)
          : rows.size === 1 && !rows.has(value.row) && !condition.test(note.text));
      if (!scoped) held.push(...descriptions);
    }
    for (const [marker, rows] of anchors)
      if ((rows.has(1) || rows.has(value.row)) && !notes.has(marker))
        hold('Source note applicable to the identity or supply row is unresolved.', tablePath);
    return { holds: held, separateDisplays };
  }

  return (qualification: DocumentQualificationResult): DocumentQualificationResult => ({
    ...qualification,
    facts: qualification.facts.map((fact) => {
      if (!/^supply voltage$/i.test(fact.metadata.source_label ?? '')) return fact;
      const value = fact.evidence?.find((item) => item.role === 'value')?.locator;
      const context = value && inspect(fact, value);
      const evidence = [...(fact.evidence ?? [])];
      const policy = context?.separateDisplays.length ? namedSectionRevision : revision;
      if (context?.holds.length === 0) {
        evidence.push({
          role: 'context',
          source_reference: document.source_capture,
          locator: value,
          note: policy,
          context: qualifiedContext('qualification_provenance', 'document-qualification'),
        });
        evidence.push(
          ...context.separateDisplays.map((item) => ({
            ...item,
            role: 'context' as const,
            source_reference: document.source_capture,
            context: qualifiedContext('qualification_provenance', 'document-qualification'),
          })),
        );
      } else if (context)
        evidence.push(
          ...context.holds.map((item) => ({
            ...item,
            role: 'qualifier' as const,
            source_reference: document.source_capture,
            context: qualifiedContext('unresolved', 'document-qualification'),
          })),
        );
      return buildQualifiedFactArtifact({
        ...fact,
        source_capture: document.source_capture,
        qualifier_version: `${fact.qualifier_version}+${policy}`,
        evidence,
        metadata:
          context?.holds.length === 0
            ? fact.metadata
            : {
                ...fact.metadata,
                alternative_interpretations: [
                  ...(fact.metadata.alternative_interpretations ?? []),
                  'Supply-range source scope or restrictions require review.',
                ],
              },
      });
    }),
  });
}
