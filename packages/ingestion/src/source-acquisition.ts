import { equivalent } from './publication-resolution.js';
import { parse } from 'parse5';
import { createHash } from 'node:crypto';
import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import {
  canonicalVerificationSnapshot,
  hasCurrentCanonicalVerification,
} from '@expedition/engineering-core/canonical-verification';
import { DEFAULT_DOCUMENT_EXTRACTION_LIMITS } from './document-extraction.js';
import type { DefaultTreeAdapterTypes } from 'parse5';
import {
  artifactDigest,
  artifactReference,
  PRODUCTION_SCHEMA_VERSION,
  type CaptureDisposition,
  type CaptureReasonCode,
  type ProductIntake,
  type SourceAcquisitionArtifact,
  type SourceAcquisitionCandidate,
  type SourceAcquisitionStatus,
  type SourceCandidateCaptureOutcome,
  type SourceDiscoveryMethod,
  type SourceDiscoveryProvenance,
  type SourceOfficiality,
  type SourceRole,
} from './production-contracts.js';
import {
  distributionScopeDigest,
  manufacturerAcquisitionProfileDigest,
  resolveManufacturerAcquisitionProfile,
  resolveManufacturerAcquisitionStrategy,
  validateManufacturerAcquisitionProfile,
  type ManufacturerAcquisitionProfile,
  type ManufacturerAcquisitionStrategy,
} from './manufacturer-acquisition.js';
import { validateCaptureUri } from './http-capture.js';
import {
  assertAcceptedSourceResolution,
  type SourceResolutionArtifact,
} from './source-resolution.js';
import type { CapturedSource, SourceCaptureAdapter } from './capture-types.js';
import { classifyCapturePriority, compareCapturePriorities } from './capture-priority.js';
import { isReadOnlyEvidenceUri } from './evidence-uri.js';
import {
  captureSourceForProduction,
  type ProductionSourceCaptureRequest,
  type ExpectedContentAssertion,
  type ProductionSourceCaptureResult,
  type SnapshotStore,
} from './source-capture.js';

type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type Document = DefaultTreeAdapterTypes.Document;
type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

export interface SourceAcquisitionPolicy {
  readonly max_discovered_candidates?: number;
  readonly max_captured_candidates?: number;
  readonly max_recursion_depth?: number;
  readonly max_acquisition_bytes?: number;
  readonly retention_status?: 'retained' | 'not_retained' | 'not_permitted' | 'unknown';
  readonly snapshot_store?: SnapshotStore;
  readonly now?: () => string;
  readonly expected_content?: readonly ExpectedContentAssertion[];
}

export interface SourceAcquisitionRequest {
  readonly intake: ProductIntake;
  readonly source_resolution?: SourceResolutionArtifact;
  readonly adapter: SourceCaptureAdapter;
  readonly profiles?: readonly ManufacturerAcquisitionProfile[];
  readonly profile?: ManufacturerAcquisitionProfile;
  /** Trusted local catalog input for exact-publication publisher attribution. */
  readonly reviewed_publisher_catalog?: readonly ComponentLibraryRecord[];
  /** Exact source reuse can establish a publisher without asserting a SKU. */
  readonly reviewed_publisher_exact_model?: boolean;
  /** Recognize reviewed source references carried by current canonical lineage. */
  readonly reviewed_publisher_source_lineage?: boolean;
  /** Preserve model-bound publishing-site statements for publication resolution.
   * Older preparations used only the site label and canonical URL. */
  readonly resolve_publication?: boolean;
  /** Also inspect official linked documents for exact verified publication
   * evidence. A submitted URI and an officiality flag are insufficient. */
  readonly review_publication?: boolean;
  /** Preserve the reviewed manufacturer's distribution mandate for the
   * exact document transport and content independently of printed claims. */
  readonly independent_publication?: boolean;
  readonly policy?: SourceAcquisitionPolicy;
  readonly expected_content?: readonly ExpectedContentAssertion[];
}

export interface SourceAcquisitionCandidateResult {
  readonly candidate: SourceAcquisitionCandidate;
  readonly capture?: ProductionSourceCaptureResult;
}

export interface SourceAcquisitionResult {
  readonly status: SourceAcquisitionStatus;
  readonly artifact?: SourceAcquisitionArtifact;
  readonly seed_capture: ProductionSourceCaptureResult;
  readonly candidates: readonly SourceAcquisitionCandidateResult[];
  readonly issues: readonly string[];
  readonly acquisition_bytes_used?: number;
  readonly acquisition_byte_limit?: number;
}

interface DiscoveredLink {
  readonly raw_uri: string;
  readonly normalized_uri: string;
  readonly method: SourceDiscoveryMethod;
  readonly locator?: string;
  readonly source_label?: string;
  readonly role_hints?: readonly { readonly pattern: string; readonly role: SourceRole }[];
  readonly profile_id?: string;
  readonly profile_rule_id?: string;
  readonly manual_document_context?: boolean;
}

interface DomainPolicy {
  readonly official_domains: readonly string[];
  readonly approved_subdomains: readonly string[];
  readonly document_domains: readonly string[];
  readonly document_subdomains: readonly string[];
  readonly seed_host: string;
}

const DEFAULT_MAX_DISCOVERED = 50;
const DEFAULT_MAX_CAPTURED = 20;
const DEFAULT_MAX_DEPTH = 0;
// A whole-run allowance for one seed and up to twenty ordinary manufacturer
// resources. It is intentionally below the sum of all PDF caps so a run
// cannot approach the per-response worst case repeatedly.
const DEFAULT_ACQUISITION_MAX_BYTES = 40_000_000;
// Retain the first eight sorted occurrences per resource per immediate parent.
// Depth one expands at most discoveredLimit parents, so retained provenance and
// pending work remain bounded without changing the durable candidate contract.
const MAX_OCCURRENCES_PER_RESOURCE_PER_PARENT = 8;
const TECHNICAL_TERMS =
  /datasheet|data[-_\s]?sheet|manual|install|technical|spec(?:ification)?|dimension|drawing|support|help|certificate|firmware|compatib|product/i;
const DOCUMENT_CONTEXT_TERMS =
  /datasheet|data[-_\s]?sheet|manual|install|technical|spec(?:ification)?|dimension|drawing|certificate|firmware|compatib/i;
const DOCUMENT_FORMAT_LABEL = /^(?:html5?|pdf)$/i;
const NON_DOCUMENT_EXTENSIONS = /\.(?:css|js|json|ico|gif|jpe?g|png|webp|svg|woff2?|zip)$/i;
const METHOD_ORDER: readonly SourceDiscoveryMethod[] = [
  'seed_page_anchor',
  'html_link_element',
  'structured_application_state',
  'profile_rule',
  'maintainer_hint',
];

const attr = (element: Element, name: string): string | undefined =>
  element.attrs.find((item) => item.name.toLowerCase() === name.toLowerCase())?.value;

const textOf = (node: ChildNode): string =>
  'value' in node ? node.value : 'childNodes' in node ? node.childNodes.map(textOf).join('') : '';

const walk = (node: ParentNode, visit: (element: Element) => void): void => {
  for (const child of node.childNodes) {
    if (!('tagName' in child)) continue;
    visit(child);
    walk(child, visit);
  }
};

/** Publisher is a source assertion, not a guessed manufacturer or hostname.
 * Same-host JSON-LD organizations are publication evidence for the publishing
 * host. Byte-backed decoding and the shared HTML input ceiling prevent metadata
 * extraction from evading ordinary parsing bounds. A unique meaning may
 * supply a label. Keep adverse declarations even when no label can be selected.
 */
const sourceDeclaredPublisher = (
  capture: ProductionSourceCaptureResult,
  intake?: ProductIntake,
  independent = false,
): ProductionSourceCaptureResult => {
  const source = capture.source;
  if (
    capture.artifact.source_provenance?.publisher ||
    capture.disposition !== 'authoritative' ||
    !source?.media_type?.includes('html') ||
    source.body.bytes.length > DEFAULT_DOCUMENT_EXTRACTION_LIMITS.max_input_bytes ||
    `sha256:${createHash('sha256').update(source.body.bytes).digest('hex')}` !==
      capture.artifact.content_digest
  )
    return capture;
  const organizations: { name: string; url: string; locator: string }[] = [];
  const unresolved: { locator: string }[] = [];
  const publishers: { locator: string; name: string; explicit: true }[] = [];
  const unrelated = new Set<string>();

  const identifiers = new Map<string, string>();
  const references = new Map<string, string>();
  // An explicit publisher edge identifies its subject even when the target's
  // type is more specific than Organization. Index every local named node,
  // but never promote a free-standing name or follow the identifier over HTTP.
  const namedNodes: { id: string; locator: string; name?: string }[] = [];
  const products: { record: Record<string, unknown>; locator: string }[] = [];
  const siteNames: { value: string; locator: string }[] = [];
  const siteUrls: { value: string; locator: string }[] = [];
  let malformed = false;
  let ordinal = 0;
  walk(parse(new TextDecoder().decode(source.body.bytes)), (node) => {
    if (
      node.tagName === 'meta' &&
      node.parentNode &&
      'tagName' in node.parentNode &&
      node.parentNode.tagName === 'head'
    ) {
      const property = attr(node, 'property'),
        value = attr(node, 'content');
      if (property === 'og:site_name' && value?.trim())
        siteNames.push({ value: value.trim(), locator: 'head/meta[property="og:site_name"]' });
      if (property === 'og:url' && value?.trim())
        siteUrls.push({ value: value.trim(), locator: 'head/meta[property="og:url"]' });
    }
    if (node.tagName !== 'script' || attr(node, 'type') !== 'application/ld+json') return;
    ordinal += 1;
    try {
      const raw: unknown = JSON.parse(textOf(node));
      const isObject = (v: unknown): v is Record<string, unknown> =>
        !!v && typeof v === 'object' && !Array.isArray(v);
      const records = Array.isArray(raw)
        ? raw
        : isObject(raw) && Array.isArray(raw['@graph'])
          ? raw['@graph']
          : [raw];
      records.forEach((record, index) => {
        if (
          intake &&
          isObject(record) &&
          ['ProductGroup', 'Product'].includes(String(record['@type']))
        )
          products.push({
            record,
            locator: 'json-ld-script[' + ordinal + ']/record[' + (index + 1) + ']',
          });
        if (!isObject(record)) return;
        const locator = 'json-ld-script[' + ordinal + ']/record[' + (index + 1) + ']';
        const types = [record['@type']].flat();
        // A seller, author or product manufacturer is not the page publisher.
        // Role references can occur in later scripts. Resolve after the walk.
        if (independent) {
          if (typeof record['@id'] === 'string' && record['@id'].trim()) {
            namedNodes.push({
              id: record['@id'],
              locator,
              ...(typeof record.name === 'string' && record.name.trim()
                ? { name: record.name.trim() }
                : {}),
            });
          }
          for (const role of [
            'seller',
            'author',
            'provider',
            'manufacturer',
            'brand',
            'sponsor',
            'offers',
          ]) {
            for (const item of [record[role]].flat()) {
              const ref = isObject(item) ? item['@id'] : undefined;
              if (typeof ref === 'string') unrelated.add(ref);
            }
          }
          if (
            types.some((t) =>
              ['WebPage', 'WebSite', 'Product', 'ProductGroup', 'Article'].includes(String(t)),
            ) &&
            record.publisher !== undefined &&
            (record.url === undefined ||
              record.url === source.final_uri ||
              (types.includes('WebSite') &&
                typeof record.url === 'string' &&
                URL.parse(record.url)?.hostname === URL.parse(source.final_uri)?.hostname))
          ) {
            const ids = [record.publisher].flat();
            ids.forEach((item, j) => {
              const at =
                locator +
                '/publisher' +
                (Array.isArray(record.publisher) ? '[' + (j + 1) + ']' : '');
              const name = isObject(item) ? item.name : item;
              const ref = isObject(item) ? item['@id'] : undefined;
              const link = typeof ref === 'string' && ref.trim() ? ref : undefined;
              if (link) references.set(at, link);
              if (typeof name === 'string' && name.trim())
                publishers.push({ name: name.trim(), locator: at, explicit: true });
              else if (!link) unresolved.push({ locator: at });
            });
          }
        }
        if (!(independent ? types.includes('Organization') : record['@type'] === 'Organization'))
          return;
        if (typeof record['@id'] === 'string') {
          identifiers.set(locator, record['@id']);
        }
        if (
          typeof record.name !== 'string' ||
          !record.name.trim() ||
          typeof record.url !== 'string'
        ) {
          malformed = true;
          unresolved.push({ locator });
          return;
        }
        const url = URL.parse(record.url);
        if (!url) {
          malformed = true;
          unresolved.push({ locator });
          return;
        }
        if (
          !['https:', 'http:'].includes(url.protocol) ||
          url.hostname !== new URL(source.final_uri).hostname
        )
          return;
        organizations.push({
          name: record.name,
          url: record.url,
          locator: `json-ld-script[${ordinal}]/record[${index + 1}]`,
        });
      });
    } catch {
      malformed = true;
      unresolved.push({ locator: 'json-ld-script[' + ordinal + ']' });
    }
  });
  if (independent) {
    const resolve = (o: { locator: string }) => identifiers.get(o.locator);
    const scoped = organizations.filter(
      (o) =>
        !unrelated.has(resolve(o) ?? '') || [...references.values()].includes(resolve(o) ?? ''),
    );
    organizations.splice(0, organizations.length, ...scoped);
    for (const [at, id] of references) {
      const matches = namedNodes.filter((o) => o.id === id);
      if (!matches.length && !publishers.some((o) => o.locator === at))
        unresolved.push({ locator: at });
      for (const o of matches) {
        if (!o.name) {
          unresolved.push({ locator: o.locator });
          continue;
        }
        // Keep both ends, including competing declarations for the same ID.
        if (!scoped.some((row) => row.locator === o.locator))
          publishers.push({ name: o.name, locator: o.locator, explicit: true });
        publishers.push({ name: o.name, locator: at, explicit: true });
      }
    }
    const claims = [
      ...scoped,
      ...publishers,
      ...unresolved.filter((q) => !unrelated.has(resolve(q) ?? '')),
    ];
    // A single organization already has an exact publisher_observation.
    // Do not alter the replay identity of that existing representation.
    if (claims.length > 1 || publishers.length || claims.length > scoped.length)
      capture = {
        ...capture,
        artifact: {
          ...capture.artifact,
          source_provenance: {
            ...capture.artifact.source_provenance,
            organization_declarations: claims,
          },
        },
      };
    if (scoped.length > 1 && scoped.every((o) => equivalent(o.name, scoped[0]!.name)))
      organizations.length = 1;
  }
  if (!malformed && !organizations.length && siteNames.length === 1 && siteUrls.length === 1) {
    try {
      if (new URL(siteUrls[0].value).href === new URL(source.final_uri).href) {
        // A site's label need not be the name of a legal entity. A separate
        // ProductGroup declaration can link that label to one exact catalog
        // model on this page. Never infer a brand from the domain or trust a
        // sibling's SKU. Multiple product records require explicit review.
        const match =
          intake && products.length === 1
            ? productPublication(products[0], intake, source.final_uri, siteNames[0].value)
            : undefined;
        // Open Graph's site_name explicitly supplies the publishing site's display
        // label (https://ogp.me/#optional). This is not a legal company identity or
        // manufacturer claim. Require the unique canonical URL to name this exact
        // captured page, and preserve both observations and their content digest.
        return {
          ...capture,
          artifact: {
            ...capture.artifact,
            source_provenance: {
              ...capture.artifact.source_provenance,
              publisher: siteNames[0].value,
              publisher_basis: 'source_declared_site_name',
              publisher_label_scope: 'publishing_site_display_name',
              publisher_observation: {
                name: siteNames[0].value,
                locator: siteNames[0].locator,
                canonical_uri: siteUrls[0].value,
                uri_locator: siteUrls[0].locator,
                ...(match
                  ? { product_binding: match }
                  : products.length
                    ? {
                        product_binding_issue:
                          'The product declaration does not uniquely establish this exact brand, model, variant SKU and canonical URL.',
                        product_binding_locator: products[0].locator,
                      }
                    : {}),
                content_digest: capture.artifact.content_digest!,
              },
            },
          },
        };
      }
    } catch {
      /* Malformed canonical URL leaves publisher unknown. */
    }
  }
  if (malformed || organizations.length !== 1) return capture;
  const publisher = organizations[0];
  return {
    ...capture,
    artifact: {
      ...capture.artifact,
      source_provenance: {
        ...capture.artifact.source_provenance,
        publisher: publisher.name,
        publisher_basis: 'source_declared_organization',
        publisher_observation: { ...publisher, content_digest: capture.artifact.content_digest! },
      },
    },
  };
};

function productPublication(
  { record, locator }: { record: Record<string, unknown>; locator: string },
  intake: ProductIntake,
  uri: string,
  site: string,
): Record<string, string> | undefined {
  const object = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
  const brand = (value: unknown) =>
    object(value) && value['@type'] === 'Brand' ? value.name : value;
  const model = intake.product_model;
  const sku = intake.manufacturer_part_number ?? model;
  // A standalone Product on an exact canonical page may identify the
  // subject without claiming any brand relationship to the publishing site.
  // The site name remains a display label for provisional projection only.
  if (
    record['@type'] === 'Product' &&
    /^https?:\/\/schema\.org\/?$/i.test(String(record['@context'])) &&
    record.name === model &&
    record.sku === sku &&
    (record.model === undefined || record.model === model) &&
    (record.mpn === undefined || record.mpn === sku) &&
    (record.url === undefined || record.url === uri) &&
    record.brand === undefined &&
    record.manufacturer === undefined &&
    record.publisher === undefined &&
    record.hasVariant === undefined
  )
    return { model, sku, locator, sku_locator: locator + '/sku', scope: 'page_subject_only' };
  // A standalone Product can have a descriptive page title. In that case
  // require both independent identifier fields to name the requested code.
  // Neither a variant list nor a title substring can establish ownership.
  const ordered =
    record['@type'] === 'Product' &&
    record.hasVariant === undefined &&
    typeof record.name === 'string' &&
    /\S\s+\S/.test(record.name.trim()) &&
    model === sku &&
    record.sku === sku &&
    record.mpn === sku &&
    site === intake.manufacturer;
  if (
    !/^https?:\/\/schema\.org\/?$/i.test(String(record['@context'])) ||
    record.url !== uri ||
    (record.name !== model && !ordered) ||
    (record.model !== undefined && record.model !== model) ||
    (record.mpn !== undefined && record.mpn !== sku) ||
    (record.sku !== undefined && record.sku !== sku) ||
    brand(record.brand) !== site ||
    record.publisher !== undefined ||
    record.manufacturer !== undefined
  )
    return;
  const group = record['@type'] === 'ProductGroup';
  const variants = group ? record.hasVariant : [record];
  if (
    !Array.isArray(variants) ||
    !variants.every(
      (v) =>
        object(v) &&
        v['@type'] === 'Product' &&
        (v.brand === undefined || brand(v.brand) === site) &&
        v.publisher === undefined &&
        v.manufacturer === undefined,
    )
  )
    return;
  const selected = variants.filter((v) => v.sku === sku);
  if (
    selected.length !== 1 ||
    (selected[0].model !== undefined && selected[0].model !== model) ||
    (selected[0].mpn !== undefined && selected[0].mpn !== sku) ||
    (selected[0].url !== undefined && selected[0].url !== uri)
  )
    return;
  return {
    model,
    sku,
    brand: site,
    locator,
    sku_locator:
      locator + (group ? '/hasVariant[' + (variants.indexOf(selected[0]) + 1) + ']' : '') + '/sku',
  };
}

/** Publisher attribution can reuse a verified observation of these exact bytes.
 * A catalog manufacturer label, matching hostname, or earlier publication at
 * the same URL cannot supply this evidence. This adds metadata to a capture
 * only. Existing source officiality, fact qualification and review still run. */
function publisherFromReviewedPublication(
  capture: ProductionSourceCaptureResult,
  request: Omit<SourceAcquisitionRequest, 'adapter'>,
): ProductionSourceCaptureResult {
  const { artifact } = capture;
  const catalog = request.reviewed_publisher_catalog;
  if (
    !catalog?.length ||
    capture.disposition !== 'authoritative' ||
    artifact.source_provenance?.publisher !== undefined ||
    !artifact.final_uri ||
    typeof artifact.content_digest !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(artifact.content_digest)
  )
    return capture;
  // An exact publication reference attests the final URL, never an
  // arbitrary redirector. Cross-origin delivery needs reviewed domains.
  if (request.independent_publication) {
    let current = artifact.requested_uri;
    const origin = URL.parse(artifact.final_uri);
    if (origin?.protocol !== 'https:') return capture;
    for (const hop of artifact.redirect_chain ?? []) {
      if (hop.requested_uri !== current || URL.parse(current)?.origin !== origin.origin)
        return capture;
      current = hop.destination_uri;
    }
    if (current !== artifact.final_uri) return capture;
  }
  const { intake } = request;
  const key = (value: string | null | undefined) => value?.trim().toLowerCase() || undefined;
  const manufacturerRecords = catalog.filter(
    (record) => key(record.manufacturer) === key(intake.manufacturer),
  );
  const modelOwners = manufacturerRecords.filter(
    (record) => key(record.model) === key(intake.product_model),
  );
  const orderCode = key(intake.manufacturer_part_number);
  const identity = modelOwners.filter((record) => key(record.part_number) === orderCode);
  const exactModelOnly =
    request.reviewed_publisher_exact_model &&
    identity.length === 0 &&
    modelOwners.length === 1 &&
    !!orderCode &&
    orderCode === key(intake.product_model) &&
    !key(modelOwners[0].part_number);
  // An intake can use the explicit order code as its display label, while
  // canonical retains a descriptive model. Only one exact SKU owner is
  // eligible and the bridge still needs a source-qualified SKU of its own.
  const exactSkuOwner =
    request.reviewed_publisher_source_lineage &&
    modelOwners.length === 0 &&
    orderCode &&
    orderCode === key(intake.product_model)
      ? manufacturerRecords.filter((record) => key(record.part_number) === orderCode)
      : [];
  if (identity.length !== 1 && !exactModelOnly && exactSkuOwner.length !== 1) return capture;
  // Older reviewed records sometimes establish a model without a separate
  // part number. Only the publisher of the exact verified bytes is reused.
  const record = identity[0] ?? modelOwners[0] ?? exactSkuOwner[0];
  const canonical = record as unknown as Record<string, unknown>;
  if (!hasCurrentCanonicalVerification(canonical)) return capture;
  const digest = artifact.content_digest.slice('sha256:'.length);
  const evidence = (
    exactSkuOwner.length ? [] : (record.engineering_profile?.evidence ?? [])
  ).filter(
    (item) =>
      item.origin === 'source_stated' &&
      key(item.model) === key(record.model) &&
      item.source_url === artifact.final_uri &&
      item.source_digest === digest &&
      item.publisher.trim(),
  );
  // Some reviewed publications only appear in the verified source lineage.
  // Current verification binds that lineage to this exact component. A source
  // reference must also bind a review, the facts it reviewed and captured bytes.
  const lineage = request.reviewed_publisher_source_lineage
    ? (record.source_refs ?? []).flatMap((item) =>
        /^manufacturer_(?:manual|datasheet|page|website)$/.test(item.type ?? '') &&
        item.uri === artifact.final_uri &&
        item.content_hash === artifact.content_digest &&
        typeof item.id === 'string' &&
        item.id.trim() &&
        typeof item.review_id === 'string' &&
        item.review_id.trim() &&
        Array.isArray(item.fact_ids) &&
        item.fact_ids.length &&
        item.fact_ids.every((id) => typeof id === 'string' && id.trim()) &&
        typeof item.publisher === 'string' &&
        item.publisher.trim()
          ? [{ id: item.id, publisher: item.publisher.trim() }]
          : [],
      )
    : [];
  const publishers = [
    ...new Set([
      ...evidence.map((item) => item.publisher.trim()),
      ...lineage.map((item) => item.publisher),
    ]),
  ];
  if (publishers.length !== 1) return capture;
  return {
    ...capture,
    artifact: {
      ...artifact,
      source_provenance: {
        ...artifact.source_provenance,
        publisher: publishers[0],
        publisher_basis: evidence.length
          ? exactModelOnly
            ? 'reviewed_canonical_publication.v2'
            : 'reviewed_canonical_publication.v1'
          : 'reviewed_canonical_publication.v3',
        publisher_observation: {
          canonical_component_id: record.id,
          canonical_verification_snapshot: canonicalVerificationSnapshot(canonical),
          ...(request.review_publication && artifact.source_provenance?.candidate_id
            ? { linked_document: true }
            : {}),
          ...(evidence.length
            ? { source_evidence_ids: evidence.map((item) => item.id).sort() }
            : { reviewed_source_ref_ids: lineage.map((item) => item.id).sort() }),
          canonical_uri: artifact.final_uri,
          content_digest: artifact.content_digest,
        },
      },
    },
  };
}

const manualDocumentContextFor = (anchor: Element): string => {
  let parent = anchor.parentNode;
  while (parent && 'tagName' in parent) {
    if (parent.tagName === 'li') {
      const itemText = textOf(parent).replace(textOf(anchor), '');
      const list = parent.parentNode;
      if (list && 'tagName' in list && (list.tagName === 'ul' || list.tagName === 'ol')) {
        const container = list.parentNode;
        if (container && 'childNodes' in container) {
          const siblings = container.childNodes;
          const listIndex = siblings.indexOf(list);
          const preceding = siblings
            .slice(0, listIndex)
            .reverse()
            .find((node) => 'tagName' in node);
          if (preceding && 'tagName' in preceding && /^h[1-6]$/.test(preceding.tagName)) {
            return `${itemText} ${textOf(preceding)}`;
          }
        }
      }
      return itemText;
    }
    parent = parent.parentNode;
  }
  return '';
};

const normalizeUri = (raw: string, parent?: string): string | undefined => {
  try {
    const value = new URL(raw, parent);
    if (value.protocol !== 'http:' && value.protocol !== 'https:') return undefined;
    value.hash = '';
    if (
      (value.protocol === 'https:' && value.port === '443') ||
      (value.protocol === 'http:' && value.port === '80')
    ) {
      value.port = '';
    }
    return value.toString();
  } catch {
    return undefined;
  }
};

const hostname = (uri: string): string | undefined => {
  try {
    return new URL(uri).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return undefined;
  }
};

const hostAllowed = (
  value: string,
  exact: readonly string[],
  subdomains: readonly string[],
): boolean => {
  const normalized = value.toLowerCase().replace(/\.$/, '');
  return (
    exact.some((host) => normalized === host.toLowerCase().replace(/\.$/, '')) ||
    subdomains.some((host) => {
      const root = host.toLowerCase().replace(/^\./, '').replace(/\.$/, '');
      return normalized === root || normalized.endsWith(`.${root}`);
    })
  );
};

const profilePolicy = (
  intake: ProductIntake,
  profile?: ManufacturerAcquisitionProfile,
  resolvedSeed?: string,
): DomainPolicy => {
  const seedHost =
    (resolvedSeed
      ? hostname(resolvedSeed)
      : intake.official_product_uri
        ? hostname(intake.official_product_uri)
        : undefined) ?? '';
  return {
    official_domains: profile?.official_domains ?? [seedHost],
    approved_subdomains: profile?.approved_subdomains ?? [],
    document_domains: profile?.allowed_document_domains ?? [],
    document_subdomains: profile?.allowed_document_subdomains ?? [],
    seed_host: seedHost,
  };
};

const seedOfficial = (uri: string, policy: DomainPolicy): boolean => {
  const host = hostname(uri);
  return (
    host !== undefined && hostAllowed(host, policy.official_domains, policy.approved_subdomains)
  );
};

const candidateOfficiality = (uri: string, policy: DomainPolicy): SourceOfficiality => {
  const host = hostname(uri);
  if (!host) return 'unresolved';
  if (hostAllowed(host, policy.official_domains, policy.approved_subdomains)) return 'official';
  if (hostAllowed(host, policy.document_domains, policy.document_subdomains)) return 'official';
  if (!policy.document_domains.length && host === policy.seed_host) return 'official';
  return 'blocked';
};

// Trusted configuration, never a claim obtained from a document or an
// operator-submitted URI. Reuse the normal reviewed-profile lifecycle. A
// domain-only profile can have no extraction strategies. Unlike the
// executable profile digest, this receipt binds provenance too. The
// observation that supported domain review need not be this new edition.
function hasDistributionProof(p: ManufacturerAcquisitionProfile) {
  // A legacy review may record only discovery configuration. The all-zero
  // sentinel has no observed digest. Do not repair it from the new capture,
  // nor prevent an independent printed or page label from being resolved.
  return (
    p.provenance?.distribution_review?.decision === 'manufacturer_distribution' &&
    p.provenance.distribution_review.scope_digest === distributionScopeDigest(p) &&
    !!p.provenance?.source_artifact?.trim() &&
    /^sha256:[0-9a-f]{64}$/.test(p.provenance.observed_source_content_hash) &&
    [
      p.provenance.distribution_review.reviewer,
      p.provenance.distribution_review.review_id,
      p.provenance.distribution_review.locator,
      p.provenance.distribution_review.basis,
    ].every((v) => typeof v === 'string' && v.trim()) &&
    !/^sha256:0{64}$/.test(p.provenance.observed_source_content_hash)
  );
}
function bindReviewedDistribution(
  result: ProductionSourceCaptureResult,
  profile: ManufacturerAcquisitionProfile | undefined,
  request: Omit<SourceAcquisitionRequest, 'adapter'>,
  policy: DomainPolicy,
): ProductionSourceCaptureResult {
  const c = result.artifact;
  if (
    !request.independent_publication ||
    !profile ||
    c.disposition !== 'authoritative' ||
    !c.content_digest ||
    !c.final_uri ||
    !validateManufacturerAcquisitionProfile(profile).ok ||
    !hasDistributionProof(profile) ||
    !profile.publisher.trim() ||
    resolveManufacturerAcquisitionProfile([profile], request.intake).status !== 'resolved'
  )
    return result;
  // A reviewed start and end cannot bless a detour through an unreviewed
  // origin. Follow every retained hop under the same document domain policy.
  const allowed = (uri: string) =>
    URL.parse(uri)?.protocol === 'https:' && candidateOfficiality(uri, policy) === 'official';
  let target = c.requested_uri;
  for (const hop of c.redirect_chain ?? []) {
    if (target !== hop.requested_uri || !allowed(target)) return result;
    target = hop.destination_uri;
  }
  if (!allowed(target) || target !== c.final_uri) return result;
  // The transport label was populated before reading HTML. Inspect the
  // original page as well. Distribution cannot erase a competing identity.
  const declared = result.source?.media_type?.includes('html')
    ? sourceDeclaredPublisher(
        { ...result, artifact: { ...c, source_provenance: {} } },
        request.intake,
        true,
      ).artifact.source_provenance
    : undefined;
  const receipt = {
    profile_id: profile.id,
    profile_digest: manufacturerAcquisitionProfileDigest(profile),
    provenance_digest: artifactDigest(profile.provenance),
    observed_source_content_hash: profile.provenance.observed_source_content_hash,
    manufacturer: request.intake.manufacturer,
    distributor: profile.publisher,
    requested_uri: c.requested_uri,
    final_uri: c.final_uri,
    content_digest: c.content_digest,
    scope: seedOfficial(target, policy) ? 'manufacturer_domain' : 'approved_document_domain',
  };
  return {
    ...result,
    artifact: {
      ...c,
      source_provenance: {
        ...c.source_provenance,
        manufacturer_distribution: receipt,
        ...(declared?.publisher || declared?.organization_declarations
          ? { distribution_page_declaration: declared }
          : {}),
      },
    },
  };
}

/** Recheck a new action without touching historical jobs or re-fetching
 * sources. Only the same resolver can renew its receipt. A different kind
 * of authority requires new preparation even when labels are identical. */
export function currentPublicationMandate(
  capture: ProductionSourceCaptureResult,
  intake: ProductIntake,
  profiles: readonly ManufacturerAcquisitionProfile[],
  catalog: SourceAcquisitionRequest['reviewed_publisher_catalog'],
) {
  const p = capture.artifact.source_provenance;
  if (!p) return true;
  if (
    p.manufacturer_distribution ||
    String(p.publisher_basis).startsWith('reviewed_canonical_publication.')
  ) {
    const source = capture.source;
    if (
      !source ||
      source.final_uri !== capture.artifact.final_uri ||
      source.requested_uri !== capture.artifact.requested_uri ||
      'sha256:' + createHash('sha256').update(source.body.bytes).digest('hex') !==
        capture.artifact.content_digest
    )
      return false;
  }
  if (p.manufacturer_distribution) {
    const resolved = resolveManufacturerAcquisitionProfile(profiles, intake);
    if (resolved.status !== 'resolved') return false;
    const { manufacturer_distribution, ...rest } = p;
    const renewed = bindReviewedDistribution(
      { ...capture, artifact: { ...capture.artifact, source_provenance: rest } },
      resolved.profile,
      { intake, independent_publication: true },
      profilePolicy(intake, resolved.profile),
    );
    const mandate = renewed.artifact.source_provenance?.manufacturer_distribution;
    return !!mandate && artifactDigest(mandate) === artifactDigest(manufacturer_distribution);
  }
  if (String(p.publisher_basis).startsWith('reviewed_canonical_publication.')) {
    const { publisher, publisher_observation, publisher_basis, ...rest } = p;
    const renewed = publisherFromReviewedPublication(
      { ...capture, artifact: { ...capture.artifact, source_provenance: rest } },
      {
        intake,
        independent_publication: true,
        reviewed_publisher_catalog: catalog,
        reviewed_publisher_exact_model: true,
        reviewed_publisher_source_lineage: true,
        review_publication: true,
      },
    ).artifact.source_provenance;
    return (
      !!renewed?.publisher_observation &&
      renewed.publisher === publisher &&
      renewed.publisher_basis === publisher_basis &&
      artifactDigest(renewed.publisher_observation) === artifactDigest(publisher_observation)
    );
  }
  return true;
}

const roleFromText = (
  uri: string,
  label: string,
  mediaType?: string,
): { role: SourceRole; evidence: string[] } => {
  const value = `${label} ${uri}`.toLowerCase();
  const evidence: string[] = [];
  if (/\binstallation(?:[-_\s]?manual)?\b|\binstall(?:ation)?[-_\s]?guide\b/.test(value)) {
    evidence.push('installation wording');
    return { role: 'installation_manual', evidence };
  }
  if (/\btechnical[-_\s]?manual\b/.test(value)) {
    evidence.push('technical manual wording');
    return { role: 'technical_manual', evidence };
  }
  if (/\bdatasheet\b|\bdata[-_\s]?sheet\b/.test(value)) {
    evidence.push('datasheet wording');
    return { role: 'datasheet', evidence };
  }
  if (/\bspec(?:ification)?(?:[-_\s]?sheet)?\b/.test(value)) {
    evidence.push('specification wording');
    return { role: 'specification_sheet', evidence };
  }
  if (/\bdimensional?[-_\s]?drawing\b|\bdimension(?:s)?\b/.test(value)) {
    evidence.push('dimensional drawing wording');
    return { role: 'dimensional_drawing', evidence };
  }
  if (/\btechnical[-_\s]?drawing\b/.test(value) || /\bdrawing\b/.test(value)) {
    evidence.push('drawing wording');
    return { role: 'technical_drawing', evidence };
  }
  if (/\bmanual\b|\buser[-_\s]?guide\b|\bguide\b/.test(value)) {
    evidence.push('manual wording');
    return { role: 'manual', evidence };
  }
  if (/\bsupport\b|\bhelp\b|\bfaq\b/.test(value) && !/\.(?:pdf)\b/.test(value)) {
    evidence.push('support wording');
    return { role: 'support_article', evidence };
  }
  if (/\bcertificate\b|\bcertification\b/.test(value)) {
    evidence.push('certificate wording');
    return { role: 'certificate', evidence };
  }
  if (/\bfirmware\b|\bhardware[-_\s]?compatib/.test(value)) {
    evidence.push('firmware or compatibility wording');
    return { role: 'firmware_document', evidence };
  }
  if (mediaType?.includes('html') && /\bproduct\b/.test(value)) {
    evidence.push('product-page wording');
    return { role: 'product_page', evidence };
  }
  return { role: 'unknown', evidence };
};

const classifyRole = (
  link: DiscoveredLink,
  strategy?: ManufacturerAcquisitionStrategy,
): { role: SourceRole; evidence: string[] } => {
  const hints = [
    ...(link.role_hints ?? []),
    ...(strategy?.document_link_discovery.role_hints ?? []),
  ];
  for (const hint of hints.sort((left, right) => left.pattern.localeCompare(right.pattern))) {
    try {
      if (new RegExp(hint.pattern, 'i').test(`${link.source_label ?? ''} ${link.normalized_uri}`)) {
        return { role: hint.role, evidence: [`profile rule: ${hint.pattern}`] };
      }
    } catch {
      // Invalid proposed hints are never executed; reviewed profiles are schema validated.
    }
  }
  return roleFromText(link.normalized_uri, link.source_label ?? '');
};

const roleHintFor = (strategy?: ManufacturerAcquisitionStrategy) =>
  strategy?.document_link_discovery.role_hints;

const profileExpectedContent = (
  strategy?: ManufacturerAcquisitionStrategy,
): readonly ExpectedContentAssertion[] =>
  (strategy?.document_link_discovery.expected_content ?? []) as readonly ExpectedContentAssertion[];

const isTechnicalCandidate = (
  rawUri: string,
  label: string,
  strategy?: ManufacturerAcquisitionStrategy,
  structuralContext = '',
): boolean => {
  if (NON_DOCUMENT_EXTENSIONS.test(rawUri)) return false;
  if (strategy) return true;
  return (
    TECHNICAL_TERMS.test(`${rawUri} ${label}`) ||
    (DOCUMENT_FORMAT_LABEL.test(label) &&
      TECHNICAL_TERMS.test(structuralContext) &&
      DOCUMENT_CONTEXT_TERMS.test(structuralContext))
  );
};

const collectStructuredLinks = (
  value: unknown,
  parentPath: string,
  output: DiscoveredLink[],
  parentUri: string,
  profile: ManufacturerAcquisitionProfile,
  strategy: ManufacturerAcquisitionStrategy,
): void => {
  if (typeof value === 'string') {
    const normalized = /^(?:https?:\/\/|\/|\.\/|\.\.\/)/i.test(value)
      ? normalizeUri(value, parentUri)
      : undefined;
    if (normalized && (TECHNICAL_TERMS.test(parentPath) || TECHNICAL_TERMS.test(value))) {
      output.push({
        raw_uri: value,
        normalized_uri: normalized,
        method: 'structured_application_state',
        locator: parentPath,
        profile_id: profile.id,
        profile_rule_id: strategy.id,
        role_hints: roleHintFor(strategy),
      });
    }
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((child, index) =>
      collectStructuredLinks(
        child,
        `${parentPath}[${index}]`,
        output,
        parentUri,
        profile,
        strategy,
      ),
    );
    return;
  }
  Object.entries(value as Record<string, unknown>).forEach(([key, child]) =>
    collectStructuredLinks(child, `${parentPath}.${key}`, output, parentUri, profile, strategy),
  );
};

const discoverLinks = (
  captured: CapturedSource,
  intake: ProductIntake,
  profile: ManufacturerAcquisitionProfile | undefined,
  strategy: ManufacturerAcquisitionStrategy | undefined,
  includeSeedLinks = true,
): readonly DiscoveredLink[] => {
  const output: DiscoveredLink[] = [];
  const base = captured.final_uri;
  for (const raw of (includeSeedLinks ? strategy?.document_link_discovery.document_urls : []) ??
    []) {
    const normalized = normalizeUri(raw, base);
    if (!normalized) continue;
    output.push({
      raw_uri: raw,
      normalized_uri: normalized,
      method: 'profile_rule',
      locator: 'strategies[].document_urls',
      profile_id: profile?.id,
      profile_rule_id: strategy?.id,
      role_hints: roleHintFor(strategy),
    });
  }
  if (captured.body.text) {
    const document = parse(captured.body.text) as Document;
    let linkIndex = 0;
    walk(document, (element) => {
      if (element.tagName !== 'a' && element.tagName !== 'link') return;
      const raw = attr(element, 'href');
      if (!raw) return;
      const label =
        textOf(element).replace(/\s+/g, ' ').trim() ||
        attr(element, 'aria-label') ||
        attr(element, 'title');
      const structuralContext = element.tagName === 'a' ? manualDocumentContextFor(element) : '';
      const manualDocumentContext =
        TECHNICAL_TERMS.test(structuralContext) && DOCUMENT_CONTEXT_TERMS.test(structuralContext);
      if (!isTechnicalCandidate(raw, label ?? '', strategy, structuralContext)) return;
      const normalized = normalizeUri(raw, base);
      if (!normalized) return;
      output.push({
        raw_uri: raw,
        normalized_uri: normalized,
        method: element.tagName === 'a' ? 'seed_page_anchor' : 'html_link_element',
        locator: `href[${linkIndex}]`,
        source_label: label,
        profile_id: profile?.id,
        profile_rule_id: strategy?.id,
        role_hints: roleHintFor(strategy),
        ...(manualDocumentContext ? { manual_document_context: true } : {}),
      });
      linkIndex += 1;
    });
    if (profile && strategy) {
      let rawJson: string | undefined;
      walk(document, (element) => {
        if (
          element.tagName === 'script' &&
          attr(element, 'id') === strategy.embedded_json.script.id
        ) {
          rawJson = textOf(element);
        }
      });
      if (rawJson) {
        try {
          collectStructuredLinks(
            JSON.parse(rawJson) as unknown,
            '$',
            output,
            base,
            profile,
            strategy,
          );
        } catch {
          // Discovery remains conservative when a reviewed state payload is malformed.
        }
      }
    }
  }
  (includeSeedLinks ? (intake.additional_official_source_uris ?? []) : []).forEach((raw) => {
    const normalized = normalizeUri(raw, base);
    if (!normalized) return;
    output.push({
      raw_uri: raw,
      normalized_uri: normalized,
      method: 'maintainer_hint',
      locator: 'ProductIntake.additional_official_source_uris',
    });
  });
  return output;
};

const compareLinks = (left: DiscoveredLink, right: DiscoveredLink): number => {
  const normalized = left.normalized_uri.localeCompare(right.normalized_uri);
  if (normalized) return normalized;
  const method = METHOD_ORDER.indexOf(left.method) - METHOD_ORDER.indexOf(right.method);
  if (method) return method;
  return (
    left.raw_uri.localeCompare(right.raw_uri) ||
    (left.source_label ?? '').localeCompare(right.source_label ?? '') ||
    (left.locator ?? '').localeCompare(right.locator ?? '')
  );
};

const captureReasonCodes = (result: ProductionSourceCaptureResult): readonly CaptureReasonCode[] =>
  result.reasons.map((reason) => reason.code as CaptureReasonCode);

const captureOutcomeFor = (disposition: CaptureDisposition): SourceCandidateCaptureOutcome =>
  disposition === 'authoritative'
    ? 'authoritative'
    : disposition === 'non_authoritative'
      ? 'non_authoritative'
      : 'failed';

const makeCandidateId = (intakeId: string, index: number): string =>
  `${intakeId}.source.${index + 1}`;

const emptySeedResult = (
  intake: ProductIntake,
  message: string,
  reasonCode: CaptureReasonCode = 'invalid_uri',
  resolvedSeed?: string,
): ProductionSourceCaptureResult => ({
  disposition: 'failed',
  artifact: {
    schema_version: PRODUCTION_SCHEMA_VERSION,
    artifact_kind: 'source_capture',
    id: `${intake.id}.seed`,
    requested_uri: resolvedSeed ?? intake.official_product_uri!,
    retrieved_at: '1970-01-01T00:00:00.000Z',
    disposition: 'failed',
    reason_codes: [reasonCode],
    retention_status: 'unknown',
    source_provenance: { validation_error: message },
  },
  reasons: [{ code: reasonCode, message }],
});

const statusFor = (
  seed: ProductionSourceCaptureResult,
  candidates: readonly SourceAcquisitionCandidateResult[],
  seedOfficiality: SourceOfficiality,
): SourceAcquisitionStatus => {
  if (seedOfficiality !== 'official') return 'unresolved_officiality';
  if (seed.disposition !== 'authoritative') return 'seed_failed';
  const selected = candidates.filter(({ candidate }) => candidate.selection_status === 'selected');
  const authoritative = selected.filter(
    ({ candidate }) => candidate.capture_outcome === 'authoritative',
  );
  const attempted = selected.filter(
    ({ candidate }) => candidate.capture_outcome !== 'not_attempted',
  );
  const unattempted = selected.some(
    ({ candidate }) => candidate.capture_outcome === 'not_attempted',
  );
  const unresolved = candidates.some(({ candidate }) => candidate.officiality === 'unresolved');
  const blocked = candidates.some(({ candidate }) => candidate.officiality === 'blocked');
  if (!selected.length && unresolved) return 'unresolved_officiality';
  if (!selected.length && blocked) return 'blocked';
  if (!selected.length) return 'insufficient_sources';
  if (unresolved && !authoritative.length) return 'unresolved_officiality';
  if (!authoritative.length) {
    if (!attempted.length) return 'insufficient_sources';
    return attempted.every(({ candidate }) => candidate.capture_outcome === 'failed')
      ? 'failed'
      : 'partially_acquired';
  }
  return candidates.some(
    ({ candidate }) =>
      candidate.capture_outcome === 'failed' ||
      candidate.capture_outcome === 'non_authoritative' ||
      unattempted,
  )
    ? 'partially_acquired'
    : 'acquired';
};

const createAcquisitionArtifact = (
  intake: ProductIntake,
  seed: ProductionSourceCaptureResult,
  profile: ManufacturerAcquisitionProfile | undefined,
  status: SourceAcquisitionStatus,
  officiality: SourceOfficiality,
  candidates: readonly SourceAcquisitionCandidate[],
  resolution?: SourceResolutionArtifact,
): SourceAcquisitionArtifact => {
  const seedReference = artifactReference(
    'source_capture',
    seed.artifact,
    seed.artifact.id,
    seed.artifact.schema_version,
  );
  const candidateIds = (officiality: SourceOfficiality) =>
    candidates
      .filter((candidate) => candidate.officiality === officiality)
      .map((candidate) => candidate.id);
  const baseArtifact = {
    schema_version: PRODUCTION_SCHEMA_VERSION as typeof PRODUCTION_SCHEMA_VERSION,
    artifact_kind: 'source_acquisition' as const,
    id: `${intake.id}.source-acquisition`,
    intake: artifactReference('product_intake', intake),
    ...(resolution
      ? {
          source_resolution: artifactReference(
            'source_resolution',
            resolution,
            resolution.id,
            resolution.schema_version,
          ),
        }
      : {}),
    seed_capture: seedReference,
    ...(profile
      ? {
          profile_binding: {
            profile_id: profile.id,
            profile_schema_version: profile.schema_version,
            profile_digest: manufacturerAcquisitionProfileDigest(profile),
          },
        }
      : {}),
    officiality,
    status,
    candidates,
    ...(candidateIds('unresolved').length
      ? { unresolved_candidate_ids: candidateIds('unresolved') }
      : {}),
    ...(candidateIds('blocked').length ? { blocked_candidate_ids: candidateIds('blocked') } : {}),
  };
  return { ...baseArtifact, deterministic_snapshot: artifactDigest(baseArtifact) };
};

export const acquireOfficialSources = async (
  request: SourceAcquisitionRequest,
): Promise<SourceAcquisitionResult> => {
  const policy = request.policy ?? {};
  const buildAcquisitionArtifact = (
    ...args: [
      ProductIntake,
      ProductionSourceCaptureResult,
      ManufacturerAcquisitionProfile | undefined,
      SourceAcquisitionStatus,
      SourceOfficiality,
      readonly SourceAcquisitionCandidate[],
    ]
  ) => createAcquisitionArtifact(...args, request.source_resolution);
  if (request.source_resolution)
    assertAcceptedSourceResolution(request.intake, request.source_resolution);
  const effectiveSeed = request.source_resolution?.final_uri ?? request.intake.official_product_uri;
  if (!effectiveSeed)
    throw new Error('Official source resolution required before source acquisition.');
  const maxDiscovered = policy.max_discovered_candidates ?? DEFAULT_MAX_DISCOVERED;
  const maxCaptured = policy.max_captured_candidates ?? DEFAULT_MAX_CAPTURED;
  const maxDepth = policy.max_recursion_depth ?? DEFAULT_MAX_DEPTH;
  const requestedAcquisitionLimit = policy.max_acquisition_bytes;
  const acquisitionLimit =
    typeof requestedAcquisitionLimit === 'number' &&
    Number.isInteger(requestedAcquisitionLimit) &&
    requestedAcquisitionLimit > 0
      ? requestedAcquisitionLimit
      : DEFAULT_ACQUISITION_MAX_BYTES;
  const selectedProfile =
    request.profile ??
    (request.profiles
      ? (() => {
          const resolved = resolveManufacturerAcquisitionProfile(
            request.profiles ?? [],
            request.intake,
          );
          return resolved.status === 'resolved' ? resolved.profile : undefined;
        })()
      : undefined);
  const reviewedProfile =
    selectedProfile?.profile_status === 'reviewed' ? selectedProfile : undefined;
  // A batch may provide the same optional profile for different makes. Use
  // the generic capture policy for unrelated products, exactly as a miss in
  // the profile catalog does. No foreign publisher or selector is inherited.
  const profile =
    request.resolve_publication &&
    reviewedProfile &&
    resolveManufacturerAcquisitionProfile([reviewedProfile], request.intake).status !== 'resolved'
      ? undefined
      : reviewedProfile;
  const domain = profilePolicy(request.intake, profile, effectiveSeed);
  const publisherProfile =
    profile && (!request.independent_publication || hasDistributionProof(profile))
      ? profile
      : undefined;
  const seedUri = validateCaptureUri(effectiveSeed);
  if (!(seedUri instanceof URL)) {
    const seed = emptySeedResult(
      request.intake,
      seedUri.issues.map((item) => item.message).join('; '),
      (seedUri.issues[0]?.code as CaptureReasonCode | undefined) ?? 'invalid_uri',
      effectiveSeed,
    );
    const status = 'seed_failed' as const;
    return {
      status,
      artifact: buildAcquisitionArtifact(request.intake, seed, profile, status, 'unresolved', []),
      seed_capture: seed,
      candidates: [],
      issues: seed.reasons.map((item) => item.message),
      acquisition_bytes_used: 0,
      acquisition_byte_limit: acquisitionLimit,
    };
  }
  if (!seedOfficial(seedUri.toString(), domain)) {
    const seed = emptySeedResult(
      request.intake,
      'The seed URI is outside the reviewed official-domain policy.',
      'invalid_uri',
      effectiveSeed,
    );
    const status = 'unresolved_officiality' as const;
    return {
      status,
      artifact: buildAcquisitionArtifact(request.intake, seed, profile, status, 'unresolved', []),
      seed_capture: seed,
      candidates: [],
      issues: ['seed officiality unresolved'],
      acquisition_bytes_used: 0,
      acquisition_byte_limit: acquisitionLimit,
    };
  }
  const strategy = profile
    ? (() => {
        const resolved = resolveManufacturerAcquisitionStrategy(profile, seedUri.toString());
        return resolved.status === 'resolved' ? resolved.strategy : undefined;
      })()
    : undefined;
  const seedRequest: ProductionSourceCaptureRequest = {
    ...(request.independent_publication
      ? { public_table_model: request.intake.product_model }
      : {}),
    capture_id: `${request.intake.id}.seed`,
    uri: seedUri.toString(),
    retention_status: policy.retention_status ?? 'not_retained',
    max_bytes: acquisitionLimit,
    expected_content: [
      ...profileExpectedContent(strategy),
      ...(policy.expected_content ?? []),
      ...(request.expected_content ?? []),
    ],
    source_provenance: {
      acquisition_stage: 'source_acquisition',
      source_role: 'product_page',
      ...(publisherProfile ? { publisher: publisherProfile.publisher } : {}),
    },
  };
  const declaredSeed = sourceDeclaredPublisher(
    await captureSourceForProduction(request.adapter, seedRequest, {
      snapshot_store: policy.snapshot_store,
      now: policy.now,
    }),
    request.resolve_publication ? request.intake : undefined,
    request.independent_publication,
  );
  const seed = bindReviewedDistribution(
    publisherFromReviewedPublication(declaredSeed, request),
    profile,
    request,
    domain,
  );
  const seedObservedBytes = seed.bytes_observed ?? seed.source?.body.bytes.byteLength ?? 0;
  const seedFinalOfficiality =
    seed.source && candidateOfficiality(seed.source.final_uri, domain) === 'official'
      ? 'official'
      : 'unresolved';
  if (seed.disposition !== 'authoritative' || seedFinalOfficiality !== 'official') {
    const status =
      seedFinalOfficiality === 'official'
        ? ('seed_failed' as const)
        : ('unresolved_officiality' as const);
    return {
      status,
      artifact: buildAcquisitionArtifact(
        request.intake,
        seed,
        profile,
        status,
        seedFinalOfficiality,
        [],
      ),
      seed_capture: seed,
      candidates: [],
      issues: seed.reasons.map((item) => item.message),
      acquisition_bytes_used: seedObservedBytes,
      acquisition_byte_limit: acquisitionLimit,
    };
  }
  const seedSource = seed.source;
  let acquisitionBytesUsed = seedObservedBytes;
  if (!seedSource) {
    const status = 'seed_failed' as const;
    return {
      status,
      artifact: buildAcquisitionArtifact(request.intake, seed, profile, status, 'unresolved', []),
      seed_capture: seed,
      candidates: [],
      issues: ['authoritative seed capture did not include source content'],
      acquisition_bytes_used: seedObservedBytes,
      acquisition_byte_limit: acquisitionLimit,
    };
  }
  if (maxDepth < 0 || maxDepth > 1 || !Number.isInteger(maxDepth)) {
    const status = 'blocked' as const;
    return {
      status,
      artifact: buildAcquisitionArtifact(request.intake, seed, profile, status, 'official', []),
      seed_capture: seed,
      candidates: [],
      issues: ['source discovery supports only depth 0 or 1'],
      acquisition_bytes_used: seedObservedBytes,
      acquisition_byte_limit: acquisitionLimit,
    };
  }
  const discoveredLimit =
    Number.isInteger(maxDiscovered) && maxDiscovered >= 0 ? maxDiscovered : DEFAULT_MAX_DISCOVERED;
  const discoveredResources = new Set<string>();
  const provenanceIssues: string[] = [];
  const boundedLinks = (links: readonly DiscoveredLink[]): DiscoveredLink[] => {
    const occurrences = new Map<string, number>();
    let newResources = 0;
    let truncated = false;
    const retained = [...links].sort(compareLinks).filter((link) => {
      if (
        link.normalized_uri === seedSource.final_uri ||
        link.normalized_uri === seedUri.toString()
      )
        return false;
      const count = occurrences.get(link.normalized_uri) ?? 0;
      if (!count && !discoveredResources.has(link.normalized_uri)) {
        if (newResources >= discoveredLimit) return false;
        newResources += 1;
      }
      occurrences.set(link.normalized_uri, count + 1);
      if (count >= MAX_OCCURRENCES_PER_RESOURCE_PER_PARENT) {
        truncated = true;
        return false;
      }
      return true;
    });
    if (truncated)
      provenanceIssues.push(
        'Discovery provenance limited to eight occurrences per resource per parent.',
      );
    return retained;
  };
  const links = boundedLinks(discoverLinks(seedSource, request.intake, profile, strategy));
  const byUri = new Map<string, string>();
  const candidateResults: SourceAcquisitionCandidateResult[] = [];
  const digestOwners = new Map<string, string>();
  const pending: {
    link: DiscoveredLink;
    parent: CapturedSource;
    parentCaptureId: string;
    depth: 0 | 1;
  }[] = links.map((link) => ({
    link,
    parent: seedSource,
    parentCaptureId: seed.artifact.id,
    depth: 0,
  }));
  let capturedCount = 0;
  while (pending.length) {
    // Provenance occurrences have no independent priority. Choose one stable
    // representative per normalized resource, then compare unique resources.
    // Children are inserted at the front, preserving child-first ownership when
    // occurrence metadata ties. The queue retains its existing bounded shape.
    const owners = new Map<string, number>();
    let next = pending.findIndex((work) => byUri.has(work.link.normalized_uri));
    if (next < 0) {
      pending.forEach((work, index) => {
        const previous = owners.get(work.link.normalized_uri);
        if (previous === undefined) owners.set(work.link.normalized_uri, index);
      });
      const priorityFor = (index: number) => {
        const work = pending[index];
        return classifyCapturePriority(
          {
            ...work.link,
            role: classifyRole(work.link, work.depth === 0 ? strategy : undefined).role,
            parent_uri: work.parent.final_uri,
            depth: work.depth,
            max_depth: maxDepth,
          },
          request.intake,
        );
      };
      for (const index of owners.values()) {
        if (next < 0) {
          next = index;
          continue;
        }
        const officialOrder =
          Number(candidateOfficiality(pending[index].link.normalized_uri, domain) !== 'official') -
          Number(candidateOfficiality(pending[next].link.normalized_uri, domain) !== 'official');
        const comparison =
          officialOrder ||
          compareCapturePriorities(priorityFor(index), priorityFor(next)) ||
          compareLinks(pending[index].link, pending[next].link);
        if (comparison < 0) next = index;
      }
    }
    const { link, parent, parentCaptureId, depth } = pending.splice(next, 1)[0];
    if (link.normalized_uri === seedSource.final_uri || link.normalized_uri === seedUri.toString())
      continue;
    if (!discoveredResources.has(link.normalized_uri)) {
      if (discoveredResources.size >= discoveredLimit) continue;
      discoveredResources.add(link.normalized_uri);
    }
    const id = makeCandidateId(request.intake.id, candidateResults.length);
    const remainingBudget = Math.max(0, acquisitionLimit - acquisitionBytesUsed);
    const officiality = candidateOfficiality(link.normalized_uri, domain);
    const duplicateOf = byUri.get(link.normalized_uri);
    const provenance: SourceDiscoveryProvenance = {
      parent_capture_id: parentCaptureId,
      parent_uri: parent.final_uri,
      raw_discovered_uri: link.raw_uri,
      normalized_uri: link.normalized_uri,
      method: link.method,
      ...(link.locator ? { locator: link.locator } : {}),
      ...(link.source_label ? { source_label: link.source_label } : {}),
      ...(link.profile_id ? { profile_id: link.profile_id } : {}),
      ...(link.profile_rule_id ? { profile_rule_id: link.profile_rule_id } : {}),
    };
    const classified = classifyRole(link, depth === 0 ? strategy : undefined);
    let candidate: SourceAcquisitionCandidate = {
      id,
      raw_discovered_uri: link.raw_uri,
      normalized_uri: link.normalized_uri,
      discovery: provenance,
      officiality,
      role: classified.role,
      ...(classified.evidence.length ? { role_evidence: classified.evidence } : {}),
      selection_status: duplicateOf
        ? 'duplicate_uri'
        : officiality === 'official' && isReadOnlyEvidenceUri(link.normalized_uri)
          ? 'discovered'
          : 'excluded_by_policy',
      capture_outcome: 'not_attempted',
      content_equivalence: 'unknown',
      ...(duplicateOf ? { duplicate_of_candidate_id: duplicateOf } : {}),
    };
    if (!duplicateOf) byUri.set(link.normalized_uri, id);
    if (!duplicateOf && !isReadOnlyEvidenceUri(link.normalized_uri))
      provenanceIssues.push(
        `Capture excluded for ${id}: URI identifies an action rather than read-only evidence.`,
      );
    if (candidate.selection_status === 'discovered' && capturedCount < maxCaptured) {
      const maxCandidateBytes = Math.max(0, remainingBudget);
      if (maxCandidateBytes <= 0) {
        candidateResults.push({ candidate });
        provenanceIssues.push(
          `Capture skipped for ${id}: the aggregate acquisition byte budget is exhausted.`,
        );
        continue;
      }
      capturedCount += 1;
      candidate = { ...candidate, selection_status: 'selected' };
      let capture = sourceDeclaredPublisher(
        await captureSourceForProduction(
          request.adapter,
          {
            capture_id: `${id}.capture`,
            uri: link.normalized_uri,
            retention_status: policy.retention_status ?? 'not_retained',
            max_bytes: maxCandidateBytes,
            expected_content: [
              ...(policy.expected_content ?? []),
              ...(request.expected_content ?? []),
            ],
            source_provenance: {
              acquisition_stage: 'source_acquisition',
              candidate_id: id,
              source_role: classified.role,
              ...(publisherProfile ? { publisher: publisherProfile.publisher } : {}),
            },
          },
          { snapshot_store: policy.snapshot_store, now: policy.now },
        ),
        request.resolve_publication ? request.intake : undefined,
        request.independent_publication,
      );
      const finalOfficiality = capture.source
        ? candidateOfficiality(capture.source.final_uri, domain)
        : 'official';
      // A manual discovered from the seed is its own acquisition. Prefer
      // the exact current reviewed publication over a seed's attribution.
      // The same identity, verified snapshot, URL and byte checks as a
      // submitted PDF apply to the child. A changed edition cannot inherit.
      if (request.review_publication && finalOfficiality === 'official')
        capture = publisherFromReviewedPublication(capture, request);
      capture = bindReviewedDistribution(capture, profile, request, domain);
      // A direct official seed anchor can attest the publisher of a same-origin
      // document even when that PDF contains no machine-readable publisher tag.
      // This is source attribution, never model applicability. Redirected origins,
      // maintainer hints, indirect links and guessed intake manufacturers do not
      // inherit publisher metadata. Preserve the seed digest and anchor locator.
      const seedPublisher = seed.artifact.source_provenance?.publisher;
      if (
        !capture.artifact.source_provenance?.publisher &&
        typeof seedPublisher === 'string' &&
        (!request.independent_publication ||
          ![seed.artifact.source_provenance?.organization_declarations].some(
            (v) =>
              Array.isArray(v) &&
              v.some(
                (o) =>
                  !o ||
                  typeof o !== 'object' ||
                  Array.isArray(o) ||
                  typeof o.name !== 'string' ||
                  !seedPublisher ||
                  !equivalent(o.name, seedPublisher),
              ),
          )) &&
        seed.artifact.source_provenance?.publisher_basis === 'source_declared_organization' &&
        depth === 0 &&
        parentCaptureId === seed.artifact.id &&
        link.method === 'seed_page_anchor' &&
        capture.disposition === 'authoritative' &&
        finalOfficiality === 'official' &&
        capture.source &&
        new URL(capture.source.requested_uri).origin === new URL(seedSource.final_uri).origin &&
        new URL(capture.source.final_uri).origin === new URL(seedSource.final_uri).origin
      ) {
        capture = {
          ...capture,
          artifact: {
            ...capture.artifact,
            source_provenance: {
              ...capture.artifact.source_provenance,
              publisher: seedPublisher,
              publisher_basis: 'same_origin_official_seed_anchor',
              publisher_seed_capture_digest: artifactDigest(seed.artifact),
              publisher_anchor_locator: link.locator ?? '',
            },
          },
        };
      }
      const observedRole =
        candidate.role === 'unknown' && capture.source
          ? roleFromText(link.normalized_uri, link.source_label ?? '', capture.source.media_type)
          : undefined;
      candidate = {
        ...candidate,
        ...(observedRole
          ? {
              role: observedRole.role,
              ...(observedRole.evidence.length ? { role_evidence: observedRole.evidence } : {}),
            }
          : {}),
        officiality: finalOfficiality,
        capture_outcome: captureOutcomeFor(capture.disposition),
        capture: artifactReference(
          'source_capture',
          capture.artifact,
          capture.artifact.id,
          capture.artifact.schema_version,
        ),
        capture_disposition: capture.disposition,
        ...(capture.reasons.length ? { capture_reason_codes: captureReasonCodes(capture) } : {}),
        ...(capture.artifact.content_digest
          ? {
              content_digest: capture.artifact.content_digest,
              content_equivalence: 'unique' as const,
            }
          : {}),
      };
      const digest = capture.artifact.content_digest;
      if (digest && digestOwners.has(digest)) {
        candidate = {
          ...candidate,
          content_equivalence: 'equivalent',
          equivalent_content_of_candidate_id: digestOwners.get(digest),
        };
      } else if (digest) {
        digestOwners.set(digest, id);
      }
      if (capture.source) {
        const finalUri = normalizeUri(capture.source.final_uri);
        if (finalUri && !byUri.has(finalUri)) byUri.set(finalUri, id);
      }
      acquisitionBytesUsed += capture.bytes_observed ?? capture.source?.body.bytes.byteLength ?? 0;
      candidateResults.push({ candidate, capture });
      if (
        depth === 0 &&
        maxDepth === 1 &&
        link.manual_document_context &&
        capture.disposition === 'authoritative' &&
        capture.source &&
        capture.source.media_type?.toLowerCase().includes('html') &&
        finalOfficiality === 'official'
      ) {
        const childParent = capture.source;
        const children = boundedLinks(
          discoverLinks(childParent, request.intake, profile, undefined, false),
        );
        pending.unshift(
          ...children.map((child) => ({
            link: child,
            parent: childParent,
            parentCaptureId: capture.artifact.id,
            depth: 1 as const,
          })),
        );
      }
      continue;
    }
    candidateResults.push({ candidate });
  }
  const status = statusFor(seed, candidateResults, seedFinalOfficiality);
  const artifact = buildAcquisitionArtifact(
    request.intake,
    seed,
    profile,
    status,
    seedFinalOfficiality,
    candidateResults.map(({ candidate }) => candidate),
  );
  return {
    status,
    artifact,
    seed_capture: seed,
    candidates: candidateResults,
    issues: [
      ...provenanceIssues,
      ...candidateResults.flatMap(
        ({ capture }) => capture?.reasons.map((reason) => reason.message) ?? [],
      ),
    ],
    acquisition_bytes_used: acquisitionBytesUsed,
    acquisition_byte_limit: acquisitionLimit,
  };
};

export const acquireSourceAcquisition = acquireOfficialSources;
export const runSourceAcquisition = acquireOfficialSources;
