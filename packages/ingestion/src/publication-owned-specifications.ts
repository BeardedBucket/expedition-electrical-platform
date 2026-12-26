import {
  artifactReference,
  buildQualifiedFactArtifact,
  type DocumentBlock,
  type DocumentExtractionArtifact,
  type DocumentQualificationTarget,
  type QualifiedFactArtifact,
  type QualifiedFactEvidence,
} from './production-contracts.js';
import { qualifiedContext } from './qualified-context.js';

export const PUBLICATION_SPECIFICATION_LIST = 'publication-specification-list.v1';
export const PUBLICATION_CONVERSION_DECLARATION = 'publication-conversion-declaration.v1';
const compact = (value: string | undefined) => value?.trim().replace(/\s+/g, ' ') ?? '';
const parent = (path: string) => path.slice(0, path.lastIndexOf('/'));
const pathOf = (block: DocumentBlock) => block.locator.path ?? '';
const specificationHeading =
  /^(?:(?:product |technical |electrical )?specifications|(?:electrical )?(?:power ports|ports|conversion paths|power paths))\s*:?$/i;
const adjacentList = /\/(?:ul|ol)\[\d+\]$/;
const productTitle =
  /^(?:(?:\d+(?:\.\d+)?\s*(?:W|watts?|V|volts?|A|amps?|Ah|VA)\s+)|(?:(?:foldable|portable|pure sine[- ]wave|DC[-–]AC|DC[-–]DC|lithium|rechargeable)\s+))*(?:solar panel|inverter|converter|battery|charge controller)$/i;
const publicationSection =
  /^(?:product details|technical data|important notes|test conditions)\s*:?$/i;
const modelToken = /^(?=[\w.-]*\d)[A-Za-z0-9]+(?:[-._][A-Za-z0-9]+)+$/;

/** Match a printed identifier as the entire heading or a separate trailing
 * field. A prefix or an accessory's description never owns the page. */
function exactPublicationHeading(text: string | undefined, identifier: string) {
  const literal = compact(text);
  const suffix = ' (' + identifier + ')';
  return (
    literal === identifier ||
    (literal.endsWith(suffix) && productTitle.test(literal.slice(0, -suffix.length)))
  );
}

function declaredModels(heading: string, identifier: string) {
  if (heading === identifier || modelToken.test(heading)) return [heading];
  const declared = /^models?\s*:?\s+(.+?)(?:\s+only)?$/i.exec(heading)?.[1];
  if (!declared) return [];
  const names = declared.split(/\s*(?:,|\/|&|\band\b)\s*/i);
  return names.every((name) => name === identifier || modelToken.test(name)) ? names : [];
}

/** Headings govern only the containing DOM branch and their own heading-level
 * run. Keep ancestor constraints alongside the nearest owner. A nested heading
 * cannot override a different explicitly scoped parent, and an unclassified
 * section cannot implicitly grant the page owner's authority to its children. */
function publicationScopes(
  blocks: readonly DocumentBlock[],
  identity: DocumentBlock,
  main: string,
  identifier: string,
) {
  const scopes = new Map<string, DocumentBlock[]>();
  const preceding = new Map<string, DocumentBlock[]>();
  let current = false;
  for (const block of blocks) {
    if (block === identity) current = true;
    const path = pathOf(block);
    if (!current || !path.startsWith(main + '/')) continue;
    const container = parent(path);
    const local = scopes.get(container) ?? [];
    if (block.kind === 'heading' && block !== identity && block.heading_level !== undefined) {
      while (local.length && local.at(-1)!.heading_level! >= block.heading_level) local.pop();
    }
    const ancestors: DocumentBlock[][] = [];
    for (let scope = container; scope.startsWith(main); scope = parent(scope)) {
      const entries = scopes.get(scope);
      if (entries) ancestors.push(entries);
    }
    preceding.set(block.id, ancestors.reverse().flat());
    if (block.kind === 'heading' && block !== identity && block.heading_level !== undefined) {
      local.push(block);
      scopes.set(container, local);
    }
  }
  return (block: DocumentBlock) => {
    let owner = identity;
    let shared: DocumentBlock | undefined;
    for (const heading of preceding.get(block.id) ?? []) {
      const text = compact(heading.content);
      if (specificationHeading.test(text) || publicationSection.test(text)) continue;
      const names = declaredModels(text, identifier);
      if (!names.includes(identifier)) return;
      if (names.length === 1) owner = heading;
      else shared = heading;
    }
    return { owner, shared };
  };
}

// Accept equivalent printed forms in a closed declaration grammar. Compare
// the quantities, subject and duty across repeated cards instead of comparing
// wording. Similar numbers with another subject, unit or duty do not agree.
const conversionStatement =
  /^((?:This|The)(?:\s+([\w.-]+))?\s+(?:high[- ]efficiency\s+)?(?:DC[-–]AC|DC to AC) inverter converts (\d+(?:\.\d+)?\s*(?:V|volts?))\s*DC to (\d+(?:\.\d+)?\s*(?:W|watts?))(?:\s+(peak|continuous))? of (pure sine[- ]wave )?AC power at (\d+(?:\.\d+)?\s*(?:V|volts?))(?:,\s*|\s+at\s+)(\d+(?:\.\d+)?\s*(?:Hz|hertz)))(?:\.(?:\s|$)|$)/i;

function parseConversion(block: DocumentBlock, model: string) {
  const match = conversionStatement.exec(compact(block.content));
  if (!match) return;
  const [, wording, subject, input, power, duty, waveform, output, frequency] = match;
  if (subject && subject !== model) return;
  const values = [input, power, output, frequency];
  const basis = duty?.toLowerCase();
  const signature = JSON.stringify([
    values.map((value) => Number(/^\d+(?:\.\d+)?/.exec(value)?.[0])),
    basis,
    !!waveform,
  ]);
  return { block, wording, values, basis, signature };
}

export function qualifyPublicationSpecificationLists(
  document: DocumentExtractionArtifact,
  target: DocumentQualificationTarget,
): QualifiedFactArtifact[] {
  if (
    document.status !== 'extracted' ||
    document.source_capture.kind !== 'source_capture' ||
    document.source_acquisition?.kind !== 'source_acquisition' ||
    target.target_identifier ||
    document.diagnostics?.some(({ code }) => /limit_reached|partial|snapshot/.test(code))
  )
    return [];

  const identifiers = [target.manufacturer_part_number ?? target.product_model].filter(
    (id): id is string => !!id,
  );
  const headings = document.blocks.filter(
    (block) =>
      block.kind === 'heading' &&
      block.heading_level === 1 &&
      block.locator.kind === 'html' &&
      /\/main\[\d+\]\//.test(pathOf(block)),
  );
  if (!headings.length) return [];
  const identity = headings[0];
  const identifier =
    headings.length === 1
      ? identifiers.find((id) => exactPublicationHeading(identity.content, id))
      : undefined;
  const ref = artifactReference('document_extraction', document);
  const evidence = (
    role: QualifiedFactEvidence['role'],
    block: DocumentBlock,
    text = compact(block.content),
  ): QualifiedFactEvidence => ({
    role,
    text,
    locator: block.locator,
    source_reference: document.source_capture,
    ...(role === 'qualifier'
      ? { context: qualifiedContext('source_semantic', 'model-column-qualification') }
      : {}),
  });
  if (!identifier) {
    const model = identifiers[0];
    if (
      !model ||
      !productTitle.test(compact(identity.content)) ||
      !/\binverter$/i.test(compact(identity.content))
    )
      return [];
    // Limit reconstruction to the stand-alone conversion sentence in the
    // model card. The prose supplies nameplate points, not fitted ports,
    // continuous output or tolerances. Subsequent marketing claims are excluded.
    const sameDeclaration = headings.map((title) => {
      if (compact(title.content) !== compact(identity.content)) return;
      const owner = parent(pathOf(title));
      const subtitles = document.blocks.filter(
        (block) =>
          block.kind === 'heading' &&
          block.heading_level === 2 &&
          parent(parent(pathOf(block))) === owner,
      );
      if (subtitles.length !== 1 || compact(subtitles[0].content) !== model) return;
      const scopeOf = publicationScopes(document.blocks, subtitles[0], owner, model);
      const passages = document.blocks
        .filter(
          (block) =>
            block.kind === 'paragraph' &&
            parent(parent(pathOf(block))) === owner &&
            scopeOf(block)?.owner === subtitles[0] &&
            !scopeOf(block)?.shared,
        )
        .flatMap((block) => parseConversion(block, model) ?? []);
      return passages.length === 1 ? { identity: subtitles[0], ...passages[0] } : undefined;
    });
    // Responsive copies may repeat an identical product card, but an
    // incomplete or competing copy defeats ownership rather than voting.
    const declaration = sameDeclaration[0];
    if (
      !declaration ||
      sameDeclaration.some((copy) => !copy || copy.signature !== declaration.signature)
    )
      return [];
    const { block, wording, values, basis } = declaration;
    return [
      'Declared conversion input voltage',
      'Declared conversion AC power',
      'Declared conversion output voltage',
      'Declared conversion output frequency',
    ].map((label, index) =>
      buildQualifiedFactArtifact({
        source_capture: { ...document.source_capture, kind: 'source_capture' },
        source_acquisition: { ...document.source_acquisition!, kind: 'source_acquisition' },
        document_extraction: ref,
        acquisition_candidate_id: document.acquisition_candidate_id,
        metadata: {
          source_wording: wording,
          source_label: label,
          raw_value: values[index],
          ...(index === 1 && basis ? { conditions: [basis] } : {}),
          raw_identifier: model,
          applicability: {
            kind: model === target.manufacturer_part_number ? 'exact_mpn_or_sku' : 'exact_product',
            value: model,
            reason:
              'Exact model subheading in the same titled product card as the direct conversion statement.',
          },
        },
        evidence: [
          evidence('subject', declaration.identity),
          evidence('applicability', declaration.identity),
          evidence('label', block, label),
          evidence('value', block, values[index]),
          evidence('context', block, wording),
          ...sameDeclaration
            .slice(1)
            .flatMap((copy) =>
              copy
                ? [
                    evidence('subject', copy.identity),
                    evidence('value', copy.block, copy.values[index]),
                    evidence('context', copy.block, copy.wording),
                  ]
                : [],
            ),
        ],
        qualifier: 'source-product-html',
        qualifier_version: PUBLICATION_CONVERSION_DECLARATION,
        qualification_state: 'structurally_supported',
      }),
    );
  }
  const main = /^(.*?\/main\[\d+\])\//.exec(pathOf(identity))![1];
  const scopeOf = publicationScopes(document.blocks, identity, main, identifier);
  const typicalUnderLoad = document.blocks.filter(
    (block) =>
      block.kind === 'paragraph' &&
      pathOf(block).startsWith(main + '/') &&
      !!scopeOf(block) &&
      !scopeOf(block)?.shared &&
      /^Operating Voltage and Current are typical values when tested under load at AM\s*\d+(?:\.\d+)? lighting conditions\./i.test(
        compact(block.content),
      ),
  );
  const known = new Set<string>();
  return document.blocks.flatMap((heading, index) => {
    const list = document.blocks[index + 1];
    if (
      heading.kind !== 'heading' ||
      !pathOf(heading).startsWith(main + '/') ||
      !specificationHeading.test(compact(heading.content)) ||
      list?.kind !== 'list' ||
      !adjacentList.test(pathOf(list)) ||
      parent(pathOf(list)) !== parent(pathOf(heading))
    )
      return [];
    const scope = scopeOf(heading);
    if (!scope) return [];
    const sharedQuestion = scope.shared
      ? 'Does this specification apply to each named model or only to a subset?'
      : undefined;
    // Read only direct items of the list immediately owned by the printed
    // heading. Nested accessories, secondary tables and repeated paragraph
    // extraction cannot donate values or widen the product scope.
    const items = document.blocks.filter(
      (block) => block.kind === 'list_item' && parent(pathOf(block)) === pathOf(list),
    );
    return items.flatMap((item) => {
      const match = /^([A-Za-z][^:;]{0,95}):\s*(\S.*)$/.exec(compact(item.content));
      if (
        !match ||
        known.has(pathOf(item)) ||
        document.blocks.some(
          (block) => block.kind === 'list' && pathOf(block).startsWith(pathOf(item) + '/'),
        )
      )
        return [];
      const [, label, value] = match;
      const note =
        !scope.shared &&
        typicalUnderLoad.length === 1 &&
        scopeOf(typicalUnderLoad[0])?.owner === scope.owner &&
        /^(?:operating voltage|current)$/i.test(label)
          ? typicalUnderLoad[0]
          : undefined;
      known.add(pathOf(item));
      return [
        buildQualifiedFactArtifact({
          source_capture: { ...document.source_capture, kind: 'source_capture' },
          source_acquisition: { ...document.source_acquisition!, kind: 'source_acquisition' },
          document_extraction: ref,
          acquisition_candidate_id: document.acquisition_candidate_id,
          metadata: {
            source_wording: compact(item.content),
            source_label: label,
            raw_value: value,
            raw_identifier: identifier,
            ...(note ? { conditions: [compact(note.content)] } : {}),
            ...(sharedQuestion ? { alternative_interpretations: [sharedQuestion] } : {}),
            applicability: {
              kind: scope.shared
                ? 'unresolved'
                : identifier === target.manufacturer_part_number
                  ? 'exact_mpn_or_sku'
                  : 'exact_product',
              value: identifier,
              reason:
                sharedQuestion ??
                'Nearest applicable model and section own this direct specification list item.',
            },
          },
          evidence: [
            evidence('subject', scope.owner),
            evidence('applicability', scope.shared ?? scope.owner),
            evidence('label', item, label),
            evidence('value', item, value),
            evidence('qualifier', heading, compact(heading.content).replace(/:$/, '')),
            ...(note ? [evidence('context', note)] : []),
          ],
          qualifier: 'source-product-html',
          qualifier_version: PUBLICATION_SPECIFICATION_LIST,
          qualification_state: scope.shared ? 'ambiguous' : 'structurally_supported',
        }),
      ];
    });
  });
}
