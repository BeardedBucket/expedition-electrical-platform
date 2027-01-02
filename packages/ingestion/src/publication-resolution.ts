import {
  artifactDigest,
  type DocumentExtractionArtifact,
  type ProductIntake,
  type QualifiedFactArtifact,
  type SourceAcquisitionArtifact,
  type SourceCaptureArtifact,
} from './production-contracts.js';
import {
  companionCover,
  datedImprint,
  editionModel,
  editionPublisher,
  explicitPublicationEdition,
  titledPublication,
} from './pdf-edition-publisher.js';
import { hasCompletePdfText } from './pdf-layout-structure.js';
import { directedPowerScope, printedChargePair } from './battery-class-scope.js';
import { ownsNotice } from './publication-applicability.js';
import { pdfPublisherEvidence, publisherFromPdfProof } from './pdf-publisher-evidence.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

export const PUBLICATION_RESOLUTION = 'engineering-ingestion-contract.v22';
export const PUBLICATION_REVIEW = 'engineering-ingestion-contract.v23';
export const PUBLICATION_AUTHORITY = 'engineering-ingestion-contract.v24';
export const hasPublicationResolution = (revision?: string) =>
  revision === PUBLICATION_RESOLUTION ||
  revision === PUBLICATION_REVIEW ||
  revision === PUBLICATION_AUTHORITY;

interface Inputs {
  readonly preparation_revision?: string;
  readonly captures: readonly SourceCaptureArtifact[];
  readonly source_acquisitions: readonly SourceAcquisitionArtifact[];
  readonly document_extractions?: readonly DocumentExtractionArtifact[];
  readonly intake: ProductIntake;
}

type Witness = { role: string; locator: string; text: string };
type TechnicalRestriction = Witness & { continuation?: Witness; limit?: string };
type Attribution = 'supported' | 'absent' | 'uninterpreted' | 'conflict';
export interface PublicationEvidence {
  readonly capture_digest: string;
  readonly content_digest: string;
  readonly extraction_digest: string;
  readonly acquisition_digest: string;
  readonly model: string;
  readonly manufacturer_part_number?: string;
  readonly uri: string;
  readonly publisher?: string;
  readonly issuer?: string;
  /** A distribution witness is neither a corporate issuer nor product approval. */
  readonly distributor?: string;
  readonly publication_authority?: {
    readonly basis:
      | 'reviewed_distribution'
      | 'reviewed_publication'
      | 'printed_issuer'
      | 'source_label'
      | 'unresolved'
      | 'conflict';
    readonly editorial: Attribution;
    readonly edition: Attribution;
    readonly technical_restrictions: readonly TechnicalRestriction[];
  };
  readonly review_evidence?: {
    readonly eligibility: 'needs_issuer' | 'needs_distribution' | 'conflict' | 'supported';
    readonly reason: string;
  };
  readonly publisher_locator?: string;
  readonly edition?: string;
  readonly controlled_page?: number;
  readonly distribution:
    'reviewed_publication' | 'reviewed_profile' | 'official_seed_anchor' | 'submitted_source';
  readonly basis: string;
  readonly issue?: string;
  readonly evidence: readonly Witness[];
}

// These statements identify the document, unlike firmware versions, standard
// citation dates or a model-specific setting. A date adjacent to a file name
// identifies that issue only when the printed name and actual basename agree.
const codeRevision = /^#?[a-z0-9]+(?:-[a-z0-9]+)+\s+rev(?:ision|\.)?\s+[a-z0-9.-]+$/i;
const fileName = /^file\s*name\s*:\s*(.+)$/i;
const version =
  /^(?:(?:document|manual)\s+)?version(?:\s+(?:number|no\.?))?\s*:?\s*(v?\d+(?:\.\d+)+)$/i;
const declaredIssuer =
  /^(?:(?:(?:this|the) (?:document|manual|publication|data\s?sheet) (?:is |was )?)?(?:published|issued) by|publisher|issuing company)\s*:?\s+(.+?)$/i;
const namedIssuer = /^(?:document\s+)?issuer\s*:\s*(.+)$/i;
const corporate =
  /,?\s+(?:co\.,?\s+)?(?:inc(?:orporated)?|ltd|limited|corp(?:oration)?|llc|gmbh|plc)\.?$/i;
const equal = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const equivalent = (a: string, b: string) =>
  equal(a, b) || equal(a.replace(corporate, ''), b) || equal(a, b.replace(corporate, ''));
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const editorialStatement =
  /\b(?:(?:co-)?published (?:by|for|on behalf of)|publisher|issued by|issuing company|(?:document )?issuer\s*:|reserves? the right to (?:change|revise|modify) this (?:publication|document|manual|data\s?sheet))\b/i;
function explicitIssuer(text: string) {
  // Distinguish the named issuing party from the customer of a publisher,
  // a copyright claimant, a reviewer and a contact for warranty matters.
  const name =
    declaredIssuer.exec(text)?.[1] ??
    namedIssuer.exec(text)?.[1] ??
    /^(?:document|manual|publication|data\s?sheet) (?:issued|published) by\s*:?\s+(.+)$/i.exec(
      text,
    )?.[1] ??
    /^(.+?) (?:publishes|issues) this (?:document|manual|publication|data\s?sheet)\.?$/i.exec(
      text,
    )?.[1];
  if (!name || /\b(?:for|on behalf of|under license|with permission)\b/i.test(name)) return;
  return name.trim().replace(/\.$/, '');
}

// A directive may be embedded in warranty language. Preserve the exact
// passage for review rather than deriving a rating, observation or revised
// limit. Only the intended quantity and direction can require adjudication.
const quantities = [
  /\bvoltage\b|\d\s*(?:m?k?V(?:AC|DC)?|volts?)\b/i,
  /\bcurrent\b|\d\s*(?:m?A(?:AC|DC)?|amps?|amperes?)\b/i,
  /\bpower\b|\d\s*(?:[kM]?W|watts?|VA)\b/i,
  /\b(?:frequency|hertz)\b|\d\s*k?Hz\b/i,
  /\b(?:temperature|ambient)\b|\d\s*°[CF]\b/i,
  /\bcapacity\b|\d\s*(?:Ah|Wh)\b/i,
];
function technicalRestriction(text: string) {
  return (
    /\b(?:do not|must(?: not)?|shall(?: not)?|never|(?:use|operate|operated|operation|permitted|valid) only|(?:is |are )?(?:limited|restricted) to|not (?:for|permitted|allowed)|void (?:if|when)|prohibited)\b/i.test(
      text,
    ) &&
    (quantities.some((q) => q.test(text)) ||
      /\b(?:charg(?:e|ing)|discharg(?:e|ing)|operation|operate|duty|connection|series|parallel)\b/i.test(
        text,
      ))
  );
}

// A cross-reference ("must not exceed the controller maximum") preserves
// an installation obligation. It does not contradict a published nameplate
// or reduce every other rating of the same dimension. Only a directive
// specifying its own limit, or explicitly forbidding the operation, asks
// for reconciliation against the corresponding product statement.
function directedLimit(text: string) {
  // A parenthetical obligation has its own subject. In an accessory list
  // its directive must not turn a later descriptive number into a limit.
  for (const clause of text.split(/[.!?]\s+|[();]/)) {
    if (!technicalRestriction(clause)) continue;
    const bound =
      /(?:\b(?:above|below|over|under|beyond|up to|at|more than|less than|greater than|exceed(?:s|ing)?|limited to|restricted to|maximum(?: of)?|minimum(?: of)?|higher than|lower than|outside)|[<>≤≥])\s*(?:(?:input |output )?(?:voltage|current|power|frequency|temperature) of\s+)?[:=]?\s*[+-]?\d+(?:\.\d+)?\s*(?:[mk]?V(?:AC|DC)?|volts?|m?A(?:AC|DC)?|amps?|amperes?|[kM]?W|watts?|VA|k?Hz|°[CF]|Ah|Wh)\b/i.exec(
        clause,
      );
    if (bound) return bound[0];
    const prohibition =
      /\b(?:do not|must not|never|shall not) (charge|discharge)(?:\s+(?:this |the )?(?:battery|unit))?[.!]?$/i.exec(
        clause,
      );
    if (prohibition) return prohibition[1];
  }
}

export function publicationRestrictionFor(
  fact: QualifiedFactArtifact,
  publication?: PublicationEvidence,
): Witness[] {
  const restrictions = publication?.publication_authority?.technical_restrictions;
  if (!publication || !restrictions?.length || !publicationFor(fact, [publication])) return [];
  const m = fact.metadata;
  const wording = [m.source_label, m.source_wording, '1' + (m.source_unit ?? '')].join(' ');
  return restrictions
    .filter(({ text, limit, continuation }) => {
      if (!limit) return false;
      const directive = [text, continuation?.text].join(' ');
      const scope = directedPowerScope(directive);
      if (scope) {
        if (!ownsNotice(directive, publication.model, true)) return false;
        const pair = printedChargePair(m.source_label ?? m.source_wording, m.raw_value);
        if (pair && scope.nominal_v !== undefined && pair.voltage !== scope.nominal_v) return false;
      }
      const owner = /^(?:model\s+)?([a-z][a-z0-9-]*\d[a-z0-9-]*)\s*(?:only\b|:)/i.exec(text)?.[1];
      if (
        owner &&
        ![publication.model, publication.manufacturer_part_number].some((k) => k && equal(k, owner))
      )
        return false;
      for (const [a, b] of [
        [/\binput\b/i, /\boutput\b/i],
        [/\bcharg(?:e|ing)\b/i, /\bdischarg(?:e|ing)\b/i],
        [/\bAC\b|\d\s*VAC\b/i, /\bDC\b|\d\s*VDC\b/i],
      ] as const) {
        if (
          a.test(text) !== b.test(text) &&
          a.test(wording) !== b.test(wording) &&
          a.test(text) !== a.test(wording)
        )
          return false;
      }
      if (limit.toLowerCase() === 'charge') return /\bcharg(?:e|ing)\b/i.test(wording);
      if (limit.toLowerCase() === 'discharge') return /\bdischarg(?:e|ing)\b/i.test(wording);
      return quantities.some((q) => q.test(limit) && q.test(wording));
    })
    .flatMap(({ role, locator, text, continuation }) => [
      { role, locator, text },
      ...(continuation ? [continuation] : []),
    ]);
}

export function requiresPublicationResolution(
  capture: SourceCaptureArtifact,
  document: DocumentExtractionArtifact,
  publicationReview = false,
  independentPublication = false,
) {
  const observation = capture.source_provenance?.publisher_observation;
  return (
    (independentPublication &&
      Array.isArray(capture.source_provenance?.organization_declarations)) ||
    !!(independentPublication && document.publication_text?.length) ||
    (independentPublication &&
      document.blocks.some(
        (b) =>
          (b.kind === 'paragraph' || b.kind === 'list_item') && !!directedLimit(b.content ?? ''),
      )) ||
    (independentPublication &&
      !!capture.source_provenance?.publisher &&
      !capture.source_provenance.publisher_basis) ||
    (object(observation) &&
      (observation.product_binding !== undefined ||
        observation.linked_document === true ||
        observation.product_binding_issue !== undefined)) ||
    document.blocks.some(
      (b) =>
        b.kind === 'text_block' &&
        b.locator.kind === 'pdf' &&
        (datedImprint({ text: b.content }) ||
          (publicationReview && namedIssuer.test(b.content?.trim() ?? '')) ||
          (independentPublication &&
            (editorialStatement.test(b.content ?? '') ||
              explicitPublicationEdition(b.content ?? '') ||
              !!directedLimit(b.content ?? ''))) ||
          [codeRevision, fileName, version, declaredIssuer].some((test) =>
            test.test(b.content?.trim() ?? ''),
          )),
    )
  );
}

function issueEvidence(
  document: DocumentExtractionArtifact,
  uri: string,
  intake: ProductIntake,
  publicationReview: boolean,
  independentPublication: boolean,
) {
  // An order-page scan can keep the complete text stream under the
  // existing scan budget. It is deliberately invisible to technical
  // qualifiers. Historical segmented runs have no such stream.
  const stream =
    independentPublication &&
    document.publication_text?.length &&
    document.diagnostics?.some((d) => d.code === 'order_pages_only') &&
    document.diagnostics.every((d) =>
      ['order_pages_only', 'partial_table_extraction', 'table_extraction_unsupported'].includes(
        d.code,
      ),
    )
      ? document.publication_text
      : undefined;
  const lines = stream
    ? stream.map(([page, ordinal, text]) => ({
        text,
        locator: {
          kind: 'pdf' as const,
          page,
          ordinal,
          path: '/pdf/page/' + page + '/text/' + ordinal,
        },
      }))
    : document.blocks.flatMap(({ kind, locator, content }) =>
        kind === 'text_block' && locator.kind === 'pdf' && locator.path && content?.trim()
          ? [{ locator, text: content.trim() }]
          : [],
      );
  const evidence: Witness[] = [];
  const witness = (role: string, line: (typeof lines)[number]) => {
    evidence.push({ role, locator: line.locator.path!, text: line.text });
  };
  const issues: string[] = [];
  const technical_restrictions: TechnicalRestriction[] = [];
  const editions = new Set<string>();
  const name =
    URL.parse(uri)
      ?.pathname.split('/')
      .at(-1)
      ?.replace(/\.pdf$/i, '') ?? '';
  const issuerName = (line: string) =>
    independentPublication
      ? explicitIssuer(line)
      : (declaredIssuer.exec(line)?.[1] ??
        (publicationReview ? namedIssuer.exec(line)?.[1] : undefined));
  const explicit = lines.filter((l) => issuerName(l.text));
  const declarants = new Set(explicit.map((l) => issuerName(l.text)!));
  const controlled = lines.some(datedImprint);
  const titled = independentPublication
    ? titledPublication(lines, intake.manufacturer, intake.product_model, uri)
    : undefined;
  // Identical update/version footers on every page bind a document-wide
  // version independently of a possibly undated filename. Keep the literal
  // update (including the publisher's local date order), never infer a date.
  const versions = lines.flatMap((l, i) => (version.test(l.text) ? [i] : []));
  const modelText = intake.product_model.trim().toLowerCase();
  const part = intake.manufacturer_part_number?.trim().toLowerCase();
  // A matching token embedded in a URL or email is still a contact, not
  // a second, independent naming statement.
  const brand = intake.manufacturer.trim().replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const brandStatement = new RegExp(
    '(?:^|[^\\p{L}\\p{N}])' + brand + '(?:$|[^\\p{L}\\p{N}])',
    'iu',
  );
  const mentionsBrand = (text: string) =>
    publicationReview
      ? brandStatement.test(
          text
            .split(/\s+/)
            .filter((token) => !/(?:https?:\/\/|www\.|@)/i.test(token))
            .join(' '),
        )
      : text.toLowerCase().includes(intake.manufacturer.toLowerCase());
  const identifier = (line: string, expected: string) =>
    line
      .toLowerCase()
      .split(/[\s|,;:/()[\]]+/)
      .includes(expected) || line.trim().toLowerCase() === expected;
  // A printed identity is a useful review locator. An occurrence alone
  // cannot transfer model ownership to another statement or edition.
  const subject =
    publicationReview &&
    lines.find(({ text }) => identifier(text, modelText) && (!part || identifier(text, part)));
  const repeated =
    versions.length > 1 &&
    versions.length === document.page_count &&
    versions.every(
      (index, i) =>
        lines[index].locator.page === i + 1 &&
        lines[index + 1]?.locator.page !== i + 1 &&
        lines[index - 1]?.locator.page === i + 1 &&
        /^updated\s+\d{1,2}\/\d{1,2}\/\d{4}(?:\s+\d{1,2}:\d{2}(?:\s+[ap]m)?)?$/i.test(
          lines[index - 1].text,
        ),
    );
  for (const [i, line] of lines.entries()) {
    if (independentPublication) {
      if (technicalRestriction(line.text)) {
        witness('technical_restriction', line);
        const statement = evidence.at(-1)!;
        const next = lines[i + 1];
        // Only join an unfinished bound to its immediately adjacent
        // numeric continuation. PDF extraction can retain one intervening
        // blank item. Keep both literal locators in the review and hold.
        if (
          next &&
          next.locator.page === line.locator.page &&
          next.locator.ordinal !== undefined &&
          line.locator.ordinal !== undefined &&
          next.locator.ordinal > line.locator.ordinal &&
          next.locator.ordinal - line.locator.ordinal <= 2 &&
          /\b(?:above|below|over|under|exceed|to|at|than)$/i.test(line.text) &&
          /^[+-]?\d/.test(next.text)
        ) {
          const limit = directedLimit(line.text + ' ' + next.text);
          witness('restriction_continuation', next);
          technical_restrictions.push({
            ...statement,
            continuation: evidence.at(-1)!,
            ...(limit ? { limit } : {}),
          });
        } else {
          const limit = directedLimit(line.text);
          technical_restrictions.push({ ...statement, ...(limit ? { limit } : {}) });
        }
      }
      if (!issuerName(line.text) && editorialStatement.test(line.text))
        witness('unresolved_editorial_statement', line);
    }
    if (publicationReview) {
      if (line === subject) witness('printed_model', line);
      // Adjacent headings and continuation lines keep contact, legal and
      // referred-document statements in context. These are review witnesses,
      // never sufficient by themselves to assert publication or distribution.
      const previous = lines[i - 1]?.locator.page === line.locator.page ? lines[i - 1] : undefined;
      const next = lines[i + 1]?.locator.page === line.locator.page ? lines[i + 1] : undefined;
      if (
        codeRevision.test(line.text) &&
        previous &&
        /^(?:0?[1-9]|1[0-2])\/\d{4}$/.test(previous.text)
      )
        witness('printed_date', previous);
      if (/^(?:e-?mail\s*:\s*)?[\w.%+-]+@[\w.-]+\.[a-z]+$/i.test(line.text))
        witness('contact_email', line);
      if (
        /^(?:©|copyright|\(c\))\s*\d{4}/i.test(line.text) &&
        next &&
        /\b(?:and|or|of)$/i.test(line.text)
      )
        witness('copyright_continuation', next);
      if (
        /^(?:for warranty information|for (?:more )?information .* (?:website|site))/i.test(
          line.text,
        )
      ) {
        witness('reference_to_other_publication', line);
        if (next && !/[.!?]$/.test(line.text) && /\b(?:policy|manual|guide)\.$/i.test(next.text))
          witness('reference_to_other_publication', next);
      }
      if (mentionsBrand(line.text) && /(?:www\.|https?:\/\/)/i.test(line.text)) {
        witness('brand_reference', line);
        if (previous && /\b(?:manual|guide|data\s?sheet)$/i.test(previous.text))
          witness('reference_context', previous);
        if (next && /^for (?:help|support|assistance)\./i.test(next.text))
          witness('reference_context', next);
      }
      if (/^https?:\/\/\S+$/i.test(line.text)) {
        const heading = lines[i - 2];
        if (
          previous &&
          /\brefer to$/i.test(previous.text) &&
          heading?.locator.page === line.locator.page &&
          /\b(?:disclaimer|warranty|notice|manual)$/i.test(heading.text)
        )
          witness('reference_context', heading);
        if (previous) witness('reference_context', previous);
        witness('referenced_site', line);
      }
      if (previous && /^\(?\s*(?:as )?available (?:at|on) https?:\/\//i.test(line.text))
        witness('reference_context', previous);
    }
    if (independentPublication && explicitPublicationEdition(line.text)) {
      const companion = titled && companionCover(lines, line);
      if (companion) {
        for (const item of companion)
          evidence.push({
            role: 'companion_edition',
            locator: item.locator!.path!,
            text: item.text!,
          });
      } else {
        editions.add(titled?.title === line ? titled.edition : line.text);
        witness('edition', line);
      }
    } else if (datedImprint(line) || codeRevision.test(line.text)) {
      editions.add(line.text);
      witness('edition', line);
    } else if (fileName.test(line.text)) {
      const date = lines[i + 1];
      witness('file_name', line);
      if (
        date?.locator.page === line.locator.page &&
        /^\d{4}-\d{2}-\d{2}$/.test(date.text) &&
        equal(fileName.exec(line.text)![1].replace(/\.pdf$/i, ''), name) &&
        Number.isFinite(Date.parse(date.text)) &&
        new Date(date.text).toISOString().startsWith(date.text)
      ) {
        editions.add(line.text + ' ' + date.text);
        witness('file_date', date);
      } else
        issues.push('The printed file name and issue date do not match the captured publication.');
    } else if (version.test(line.text)) {
      witness('version', line);
      if (repeated) {
        const update = lines[i - 1];
        witness('updated', update);
        editions.add(update.text + ' ' + line.text);
        continue;
      }
      // A general notice ending the manual separates a publication version
      // from nearby variant plots. Require a manual cover naming this model
      // and independent agreement with the issued file version. An isolated
      // version label near a sibling heading cannot transfer to this model.
      const printed = version.exec(line.text)![1].replace(/^v/i, '');
      const notice = lines[i - 1];
      const closed =
        notice?.locator.page === line.locator.page &&
        /^(?:any changes|(?:specifications|contents?) (?:are )?subject to change) without (?:prior )?notice[.!]?$/i.test(
          notice.text,
        );
      const manual = lines.find(
        (l) =>
          l.locator.page === 1 &&
          /^(?:(?:user['’]?s?|operation|instruction|installation) )?manual$/i.test(l.text),
      );
      const model = lines.find(
        (l) => l.locator.page === 1 && l.text.split(/[\s,|/]+/).includes(intake.product_model),
      );
      const fileVersion = /(?:^|[-_])v(\d+(?:\.\d+)+)$/i.exec(name)?.[1];
      if (
        versions.length !== 1 ||
        !manual ||
        !model ||
        !closed ||
        fileVersion !== printed ||
        lines[i + 1]?.locator.page === line.locator.page ||
        lines.slice(i + 1).some((l) => l.locator.page !== document.page_count)
      )
        issues.push(
          'The version is not independently bound to the exact manual, model list and captured file.',
        );
      else {
        witness('manual', manual);
        witness('models', model);
        witness('closing_notice', notice);
        editions.add(line.text);
      }
    } else if (issuerName(line.text)) witness('issuer_statement', line);
    else if (/^(?:©|copyright|\(c\))\s*\d{4}/i.test(line.text)) witness('copyright', line);
    else if (
      corporate.test(line.text) ||
      /^(?:inc|ltd|corp|llc|gmbh|plc)\.?$/i.test(line.text.split(',').at(-1)!.replaceAll(/\s/g, ''))
    )
      witness('contact', line);
    else if (
      /https?:\/\/|^www\./i.test(line.text) &&
      !evidence.some((w) => w.role === 'referenced_site')
    )
      witness('referenced_site', line);
    else if (mentionsBrand(line.text) && !evidence.some((w) => w.role === 'brand_mention'))
      witness('brand_mention', line);
  }
  const edition = editions.size === 1 ? [...editions][0] : undefined;
  const editionUnclear = issues.length > 0;
  if (editions.size > 1)
    issues.push('Competing edition declarations require a scoped publication review.');
  const complete = !!stream || hasCompletePdfText(document);
  if (!complete) issues.push('Incomplete PDF text cannot exclude another issuer or edition.');
  const match =
    complete && controlled
      ? editionPublisher(lines, intake.manufacturer, uri, publicationReview, independentPublication)
      : undefined;
  const proof =
    complete && !controlled
      ? pdfPublisherEvidence(document, intake.manufacturer, uri, true, true)
      : [];
  const imprint =
    match?.publisher ??
    publisherFromPdfProof(proof, intake.manufacturer, uri) ??
    (complete ? titled?.publisher : undefined);
  if (controlled && !match && !independentPublication) {
    issues.push('The controlled edition lacks consistent issuer, brand and publication evidence.');
    if (publicationReview)
      for (const line of lines) {
        if (
          /\b(?:issued|publisher|published|warranty|terms|accuracy|edition|revision|version number|policy of continuous improvement|reserves the right)\b/i.test(
            line.text,
          )
        )
          witness('unresolved_statement', line);
      }
  }
  for (const item of match?.proof ?? (titled && complete ? titled.proof : proof))
    if (item.locator?.path && item.text)
      evidence.push({ role: 'imprint', locator: item.locator.path, text: item.text });
  const first = [...declarants][0];
  const direct =
    declarants.size === 1 ||
    (independentPublication && first && [...declarants].every((d) => equivalent(d, first)))
      ? first
      : undefined;
  const contradictory =
    !!explicit.length && (!direct || !equivalent(direct, imprint ?? intake.manufacturer));
  if (contradictory)
    issues.push('The declared issuer conflicts with this manufacturer or publication imprint.');
  if (!independentPublication && direct && !edition)
    issues.push('Bind this issuer statement to an unambiguous printed edition.');
  if (publicationReview) {
    // References may point backwards to a heading or forwards to the rest
    // of a sentence. Restore document order without conflating distinct roles.
    const order = new Map(lines.map((line, i) => [line.locator.path, i]));
    evidence.sort((a, b) => order.get(a.locator)! - order.get(b.locator)!);
  }
  return {
    edition,
    evidence,
    issues,
    issuer: imprint ?? direct,
    controlled_page: match?.page,
    technical_restrictions,
    competingEditions: editions.size > 1,
    contradictory,
    editionUnclear,
    directOnly: !!direct && !imprint,
  };
}

/** Resolve the whole document once before projecting any field. Distribution
 * can be attested by a reviewed acquisition profile or an exact reviewed
 * publication. An operator-supplied URL, a copyright holder, a brand, and an
 * observed site display label each have different, narrower meanings. */
export function resolvePublications(input: Inputs): PublicationEvidence[] {
  const { intake } = input;
  const independentPublication = input.preparation_revision === PUBLICATION_AUTHORITY;
  const publicationReview =
    input.preparation_revision === undefined ||
    input.preparation_revision === PUBLICATION_REVIEW ||
    independentPublication;
  return (input.document_extractions ?? []).flatMap((document): PublicationEvidence[] => {
    const digest = document.source_capture.digest;
    const c = input.captures.find((c) => artifactDigest(c) === digest);
    const acquisition = input.source_acquisitions.find(
      (a) => artifactDigest(a) === document.source_acquisition?.digest,
    );
    if (
      !c?.content_digest ||
      c.disposition !== 'authoritative' ||
      !c.final_uri ||
      acquisition?.officiality !== 'official' ||
      acquisition.intake.digest !== artifactDigest(intake) ||
      !(
        acquisition.seed_capture.digest === digest ||
        acquisition.candidates.some(
          (x) =>
            x.capture?.digest === digest &&
            x.capture_outcome === 'authoritative' &&
            x.officiality === 'official',
        )
      )
    )
      return [];
    const uri = c.final_uri,
      p = c.source_provenance;
    const basis = typeof p?.publisher_basis === 'string' ? p.publisher_basis : '';
    const declared = typeof p?.publisher === 'string' ? p.publisher : undefined;
    const o = object(p?.publisher_observation) ? p.publisher_observation : undefined;
    const contentBound = !!o && o.content_digest === c.content_digest;
    const canonical = contentBound && o.canonical_uri === uri;
    const verified =
      canonical &&
      /^reviewed_canonical_publication\.v[123]$/.test(basis) &&
      !!o.canonical_verification_snapshot &&
      !!o.canonical_component_id &&
      [o.source_evidence_ids, o.reviewed_source_ref_ids].some((x) => Array.isArray(x) && x.length);
    const anchor =
      basis === 'same_origin_official_seed_anchor' &&
      p?.publisher_seed_capture_digest === acquisition.seed_capture.digest &&
      input.captures.some(
        (seed) =>
          artifactDigest(seed) === acquisition.seed_capture.digest &&
          seed.source_provenance?.publisher === declared &&
          seed.source_provenance?.publisher_basis === 'source_declared_organization' &&
          seed.final_uri &&
          URL.parse(seed.final_uri)?.origin === URL.parse(uri)?.origin,
      );
    // The acquisition gate checks the seed and the final URL (including
    // redirects) against reviewed domains. Require its full digest-bound
    // officiality receipt for this exact capture, not a profile ID alone.
    const { deterministic_snapshot, ...snapshot } = acquisition;
    const profile = acquisition.profile_binding;
    const pdf = document.blocks.some((b) => b.kind === 'text_block' && b.locator.kind === 'pdf');
    const receipt = object(p?.manufacturer_distribution) ? p.manufacturer_distribution : undefined;
    const boundReceipt =
      receipt &&
      receipt.profile_id === profile?.profile_id &&
      receipt.profile_digest === profile?.profile_digest &&
      receipt.manufacturer === intake.manufacturer &&
      receipt.distributor === declared &&
      receipt.content_digest === c.content_digest &&
      receipt.requested_uri === c.requested_uri &&
      receipt.final_uri === c.final_uri &&
      [receipt.provenance_digest, receipt.observed_source_content_hash].every(
        (v) => typeof v === 'string' && /^sha256:[0-9a-f]{64}$/.test(v),
      );
    const reviewed =
      profile?.profile_id &&
      profile.profile_schema_version &&
      /^sha256:[0-9a-f]{64}$/.test(profile.profile_digest) &&
      artifactDigest(snapshot) === deterministic_snapshot &&
      URL.parse(c.requested_uri)?.protocol === 'https:' &&
      URL.parse(uri)?.protocol === 'https:' &&
      declared &&
      (independentPublication ? boundReceipt : equivalent(declared, intake.manufacturer));
    const distribution = verified
      ? 'reviewed_publication'
      : reviewed
        ? 'reviewed_profile'
        : anchor
          ? 'official_seed_anchor'
          : 'submitted_source';
    const details = pdf
      ? issueEvidence(document, uri, intake, publicationReview, independentPublication)
      : undefined;
    const {
      issuer,
      edition: pdfEdition,
      evidence,
      issues,
      controlled_page,
    } = details ?? {
      issuer: undefined,
      edition: undefined,
      evidence: [] as Witness[],
      issues: [] as string[],
      controlled_page: undefined,
    };
    const restrictions = details?.technical_restrictions ?? [];
    // A dedicated document-level imprint is distinct from a product or
    // firmware revision, URL, copyright or retrieval time. Keep competing
    // declarations as evidence without choosing the more convenient one.
    const revisions = new Set<string>();
    let unclear = false;
    if (independentPublication && !pdf) {
      for (const block of document.blocks) {
        if (block.kind !== 'paragraph' && block.kind !== 'list_item') continue;
        const text = block.content?.trim();
        const locator = block.locator.path ?? block.source_location?.path;
        if (text && locator && /^document\s+(?:revision|edition)\s*:/i.test(text)) {
          evidence.push({ role: 'edition', locator, text });
          const code = /^document\s+(?:revision|edition)\s*:\s*([A-Za-z0-9][\w.-]*)$/i.exec(
            text,
          )?.[1];
          if (code && /\d/.test(code)) revisions.add(code);
          else unclear = true;
        }
        if (!text || !locator || !technicalRestriction(text)) continue;
        const statement = { role: 'technical_restriction', locator, text };
        const limit = directedLimit(text);
        evidence.push(statement);
        restrictions.push({ ...statement, ...(limit ? { limit } : {}) });
      }
    }
    const competingEditions = details?.competingEditions || revisions.size > 1;
    if (revisions.size > 1 || unclear)
      issues.push('Resolve the document revision declarations before use.');
    const edition =
      pdfEdition ?? (!unclear && revisions.size === 1 ? [...revisions][0] : undefined);
    const editionConflict = !!(edition && c.document_revision && c.document_revision !== edition);
    if (editionConflict) issues.push('The printed edition conflicts with the captured revision.');
    const distributed = !!(reviewed || verified);
    if (independentPublication && reviewed && receipt)
      evidence.push({
        role: 'reviewed_distribution',
        locator: '/source_provenance/manufacturer_distribution/profile_id',
        text: String(receipt.profile_id),
      });

    const page = p?.distribution_page_declaration;
    let competingOrganization = false;
    // An independent mandate establishes distribution. It cannot resolve
    // contradictory statements by the page itself. Keep each locator even
    // when the organization names are semantically equivalent.
    const claims = object(page) ? page : p;
    const declarations = claims?.organization_declarations;
    if (independentPublication && Array.isArray(declarations)) {
      const names: string[] = [];
      for (const entry of declarations) {
        if (!object(entry) || typeof entry.locator !== 'string') continue;
        if (typeof entry.name !== 'string') {
          evidence.push({
            role: 'unreadable_declaration',
            locator: entry.locator,
            text: 'Publisher identity cannot be resolved',
          });
          issues.push('Resolve incomplete organization evidence at ' + entry.locator + '.');
          continue;
        }
        evidence.push({
          role: entry.explicit ? 'explicit_page_publisher' : 'source_declared_organization',
          locator: entry.locator,
          text: entry.name,
        });
        if (
          names.some((n) => !equivalent(n, entry.name as string)) ||
          (!equivalent(entry.name, intake.manufacturer) &&
            !(distributed && declared && equivalent(entry.name, declared)))
        )
          competingOrganization = true;
        names.push(entry.name);
      }
      if (competingOrganization)
        issues.push(
          'The page declares competing publisher identities. Resolve the cited organizations before using this source.',
        );
    }
    if (
      independentPublication &&
      reviewed &&
      object(page) &&
      typeof page.publisher === 'string' &&
      object(page.publisher_observation)
    ) {
      const witness = page.publisher_observation;
      if (typeof witness.locator === 'string')
        evidence.push({
          role: String(page.publisher_basis),
          locator: witness.locator,
          text: page.publisher,
        });
      competingOrganization ||=
        page.publisher_basis === 'source_declared_organization' &&
        !equivalent(page.publisher, intake.manufacturer) &&
        (!declared || !equivalent(page.publisher, declared));
      if (competingOrganization)
        issues.push(
          'The page declares a different organization from the manufacturer and reviewed distributor.',
        );
      if (typeof witness.product_binding_issue === 'string') {
        issues.push(witness.product_binding_issue);
        evidence.push({
          role: 'product_binding_issue',
          locator: String(witness.product_binding_locator),
          text: witness.product_binding_issue,
        });
      }
    }
    let label: string | undefined;
    if (declared) {
      const locator = typeof o?.locator === 'string' ? o.locator : '/source_provenance/publisher';
      evidence.push({ role: basis || 'distribution', locator, text: declared });
      if (distribution !== 'submitted_source') label = declared;
      else if (
        contentBound &&
        o.name === declared &&
        basis === 'source_declared_organization' &&
        typeof o.url === 'string' &&
        URL.parse(o.url)?.hostname === URL.parse(uri)?.hostname &&
        equivalent(declared, intake.manufacturer)
      )
        label = declared;
      else if (canonical && o.name === declared && basis === 'source_declared_site_name') {
        const binding = o.product_binding;
        if (typeof o.product_binding_issue === 'string') {
          issues.push(o.product_binding_issue);
          evidence.push({
            role: 'product_binding_issue',
            locator: String(o.product_binding_locator),
            text: o.product_binding_issue,
          });
        } else if (
          object(binding) &&
          binding.scope === 'page_subject_only' &&
          binding.model === intake.product_model &&
          binding.sku === (intake.manufacturer_part_number ?? intake.product_model) &&
          typeof binding.locator === 'string' &&
          typeof binding.sku_locator === 'string'
        ) {
          evidence.push(
            {
              role: 'page_subject_only',
              locator: binding.locator + '/name',
              text: intake.product_model,
            },
            { role: 'sku', locator: binding.sku_locator, text: String(binding.sku) },
          );
          label = declared;
        } else if (
          object(binding) &&
          binding.brand === declared &&
          binding.model === intake.product_model &&
          binding.sku === (intake.manufacturer_part_number ?? intake.product_model) &&
          typeof binding.locator === 'string' &&
          typeof binding.sku_locator === 'string'
        ) {
          evidence.push(
            { role: 'product_brand', locator: binding.locator + '/brand', text: declared },
            { role: 'model', locator: binding.locator + '/name', text: intake.product_model },
            { role: 'sku', locator: binding.sku_locator, text: String(binding.sku) },
          );
          // Product/site agreement permits the display label's ordinary
          // catalog suffix. It never grants a corporate alias or authority.
          if (
            equivalent(declared, intake.manufacturer) ||
            equal(declared, intake.manufacturer + ' Products')
          )
            label = declared;
        } else if (equivalent(declared, intake.manufacturer)) label = declared;
      }
      // An independently evidenced editorial imprint can be a different
      // organization from the manufacturer's reviewed distributor. A second
      // issuer declaration still competes with the imprint inside the PDF.
      if (
        (!label && !(independentPublication && issuer && !basis)) ||
        (issuer &&
          label &&
          !equivalent(issuer, label) &&
          !(publicationReview && reviewed && controlled_page) &&
          !(independentPublication && distributed))
      )
        issues.push(
          'The publication label needs an exact model and manufacturer binding consistent with the issuer.',
        );
    }
    const publisher = issuer ?? label;
    // A bare issuer declaration still needs a scoped edition. A corroborated
    // imprint can identify the exact captured publication without inventing
    // a release number. Its authority never transfers to different bytes.
    if (
      independentPublication &&
      details?.directOnly &&
      !edition &&
      !distributed &&
      !c.document_revision
    )
      issues.push('Bind this issuer statement to an unambiguous printed edition.');
    const conflicting = independentPublication
      ? !!(
          competingOrganization ||
          details?.contradictory ||
          competingEditions ||
          editionConflict ||
          // An incomplete site product binding is a gap, not evidence of
          // contradictory issuers. Competing positive declarations are adverse.
          (issuer && label && !equivalent(issuer, label) && !distributed)
        )
      : issues.length > 0;
    if (!publisher)
      issues.push(
        'Identify the issuer for ' +
          intake.product_model +
          (edition ? ' in ' + edition : '') +
          ' or bind a reviewed manufacturer distribution of these exact bytes. A submitted URL, brand or copyright alone cannot establish publication.',
      );
    const publisher_locator =
      evidence.find(
        (w) =>
          publisher &&
          ['imprint', 'issuer_statement', basis || 'distribution'].includes(w.role) &&
          w.text.includes(publisher),
      )?.locator ??
      // The validated imprint can split a legal name at a line break. Point
      // at its opening line and retain the complete ordered witnesses.
      (issuer ? evidence.find((w) => w.role === 'imprint')?.locator : undefined);
    const reason = [...new Set(issues)].join(' ');
    const review_evidence: PublicationEvidence['review_evidence'] = conflicting
      ? { eligibility: 'conflict', reason }
      : !publisher || (independentPublication && issues.length)
        ? { eligibility: edition ? 'needs_distribution' : 'needs_issuer', reason }
        : {
            eligibility: 'supported',
            reason: issuer
              ? 'The issuer is supported by the retained publication. Distribution and product approval require separate evidence.'
              : distribution === 'submitted_source'
                ? 'The source declares its publishing label. This does not identify a corporate issuer or reviewed distributor.'
                : 'The acquisition supports this publishing label. It does not establish the printed issuer or grant product approval.',
          };
    return [
      {
        capture_digest: digest,
        content_digest: c.content_digest,
        uri,
        model: intake.product_model,
        ...(intake.manufacturer_part_number
          ? { manufacturer_part_number: intake.manufacturer_part_number }
          : {}),
        extraction_digest: artifactDigest(document),
        acquisition_digest: artifactDigest(acquisition),
        distribution,
        ...(independentPublication
          ? {
              publication_authority: {
                basis: conflicting
                  ? 'conflict'
                  : issues.length
                    ? 'unresolved'
                    : verified
                      ? 'reviewed_publication'
                      : reviewed
                        ? 'reviewed_distribution'
                        : issuer
                          ? 'printed_issuer'
                          : 'source_label',
                editorial:
                  competingOrganization || details?.contradictory
                    ? 'conflict'
                    : issuer
                      ? 'supported'
                      : evidence.some(
                            (w) =>
                              w.role === 'unresolved_editorial_statement' ||
                              w.role === 'unreadable_declaration',
                          )
                        ? 'uninterpreted'
                        : 'absent',
                edition:
                  competingEditions || editionConflict
                    ? 'conflict'
                    : unclear || details?.editionUnclear
                      ? 'uninterpreted'
                      : edition || c.document_revision
                        ? 'supported'
                        : 'absent',
                technical_restrictions: restrictions,
              },
            }
          : {}),
        ...(publicationReview
          ? { review_evidence, ...(reviewed ? { distributor: declared } : {}) }
          : {}),
        basis: issuer ? 'printed_issuer' : basis || distribution,
        ...(issuer ? { issuer } : {}),
        ...(controlled_page && !(independentPublication && distributed) ? { controlled_page } : {}),
        ...(edition || c.document_revision ? { edition: edition ?? c.document_revision } : {}),
        ...(issues.length ? { issue: reason } : { publisher, publisher_locator }),
        evidence,
      },
    ];
  });
}

export function preparedPublicationEvidence(
  preparation: ProductionIngestWorkflowResult,
): readonly PublicationEvidence[] {
  // Historical projection remains immutable. A current inspection can still
  // distinguish recorded distribution, contact and edition evidence without
  // upgrading the stored qualifications or re-authorizing an old rating.
  if (preparation.status !== 'review_ready') return [];
  return hasPublicationResolution(preparation.preparation_revision)
    ? (preparation.bridge.publications ?? [])
    : resolvePublications(preparation);
}

/** A document-wide publisher does not confer model ownership on a fact. */
export function publicationFor(
  fact: QualifiedFactArtifact,
  publications: readonly PublicationEvidence[],
) {
  const { kind, value } = fact.metadata.applicability;
  if (!value) return;
  return publications.find(
    (p) =>
      ((kind === 'exact_product' && equal(value, p.model)) ||
        ((kind === 'exact_mpn_or_sku' || kind === 'exact_sku') &&
          p.manufacturer_part_number &&
          equal(value, p.manufacturer_part_number))) &&
      p.capture_digest === fact.source_capture.digest &&
      p.extraction_digest === fact.document_extraction?.digest &&
      p.acquisition_digest === fact.source_acquisition?.digest &&
      (!p.controlled_page || editionModel(fact, p.controlled_page) === p.model),
  );
}
