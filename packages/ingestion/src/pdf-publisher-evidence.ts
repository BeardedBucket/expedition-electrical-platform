import {
  artifactReference,
  buildQualifiedFactArtifact,
  type DocumentExtractionArtifact,
  type QualifiedFactArtifact,
  type QualifiedFactEvidence,
} from './production-contracts.js';
import { hasCompletePdfText } from './pdf-layout-structure.js';
import { datedImprint, editionModel, editionPublisher } from './pdf-edition-publisher.js';
import { isQualificationProvenance, qualifiedContext } from './qualified-context.js';

const publisherName = /^([A-Z][A-Z0-9-]*) reserves the rights?\b/i;
const website = /^www\.([a-z0-9-]+\.[a-z]{2,})$/i;
const email = /^[a-z0-9._%+-]+@([a-z0-9-]+\.[a-z]{2,})$/i;
const note = 'pdf-publisher-contact.v1';
const corporateContactNote = 'pdf-publisher-corporate-contact.v2';
export const PDF_COPYRIGHT_PUBLISHER = 'pdf-publisher-copyright.v1';
export const PDF_SCHEDULE_PUBLISHER = 'pdf-publisher-schedule.v1';
export const PDF_EDITION_PUBLISHER = 'pdf-publisher-edition.v1';
const corporateSuffix = /,?\s+(?:inc(?:orporated)?|ltd|limited|corp(?:oration)?|llc|gmbh|plc)\.?$/i;
const contactDomain = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/?$/i;
const phone = /^(?:(?:tel(?:ephone)?|phone|p)\s*:?\s*)?\+?[\d(][\d() .-]{7,}[\d)]$/i;
// A contact stack can contain a company line, street, locality, telephone
// and website with blank separators. Eight raw items keep the association
// within that stack, rather than associating an arbitrary URL on the page.
const maximumContactSpan = 8;
const label = (value: string) =>
  value.trim().replace(corporateSuffix, '').trim().replace(/\s+/g, ' ').toLowerCase();

type FooterLine = Pick<QualifiedFactEvidence, 'locator' | 'text'>;
const notice =
  /^(?:©|\(c\)|copyright)\s*\d{4}\s+([a-z][a-z0-9 &-]+,\s*(?:llc|inc|ltd|corp))\.\s+All rights reserved\./i;
const companyLine = /^[a-z][a-z0-9 &-]+\s+co\.,\s*ltd\.$/i;
const rightsClaim = /(?:©|\(c\)|\bcopyright\b)\s*\d{4}/i;

/** The two witnesses have different owners. A storage host cannot supply
 * the issuer of a publication notice. A contact-only imprint needs
 * agreement of the issuer name, both contacts and the actual source host.
 * Replay the same grammar from the original three lines on the fact. */
function schedulePublisher(lines: readonly FooterLine[], manufacturer: string, uri: string) {
  const source = URL.parse(uri);
  const brand = manufacturer.trim().toLowerCase();
  if (source?.protocol !== 'https:' || lines.length !== 3) return;
  const [declaration, corroboration, websiteLine] = lines;
  const first = declaration.locator;
  if (
    !first?.page ||
    !lines.every(
      ({ locator }) =>
        !!locator && locator.page === first.page && locator.path && locator.ordinal !== undefined,
    ) ||
    new Set(lines.map(({ locator }) => locator?.path)).size !== 3
  )
    return;
  const [a, b, c] = lines.map(({ locator }) => locator!.ordinal!);
  if (!(a < b && b < c && c - a <= maximumContactSpan)) return;
  const issuer = declaration.text?.trim() ?? '';
  const body = corroboration.text?.trim() ?? '';
  const site = websiteLine.text?.trim() ?? '';
  // A cover may end its contact stack with the publisher's full copyright
  // notice. Require the exact manufacturer and a matching site, mail and
  // publication host. A year alone or an attributed asset is insufficient.
  const coverOwner =
    /^(?:©|copyright)\s*\d{4}\s+([a-z][a-z0-9 -]+)[.,]\s+all rights reserved\.$/i.exec(site)?.[1];
  if (coverOwner) {
    const domain = website.exec(issuer)?.[1]?.toLowerCase();
    if (
      first.page === 1 &&
      a === 1 &&
      domain &&
      coverOwner.toLowerCase() === brand &&
      domain.split('.')[0] === brand.replaceAll(' ', '') &&
      domain === email.exec(body)?.[1]?.toLowerCase() &&
      domain === source.hostname.toLowerCase().replace(/^www\./, '')
    )
      return coverOwner;
    return;
  }
  if (!/^[a-z][a-z0-9-]*$/.test(brand)) return;
  const owner = notice.exec(issuer)?.[1];
  if (owner) {
    const stem = label(owner);
    const domain = stem.replace(/\s+company$/, '').replaceAll(' ', '');
    const contacts = site.split(/\s+\/\s+/);
    const host = website.exec('www.' + (contacts.at(-1) ?? ''))?.[1]?.toLowerCase();
    // The statement must claim control over this publication. Drawing or
    // image copyright alone has no authority over the surrounding text.
    if (
      stem.split(' ')[0] === brand &&
      body
        .toLowerCase()
        .split(/\.\s+/)
        .some((sentence) =>
          sentence.startsWith(stem + ' reserves the right to make adjustments to this publication'),
        ) &&
      contacts.length >= 2 &&
      contacts.slice(0, -1).every((entry) => phone.test(entry)) &&
      host?.split('.')[0] === domain
    )
      return owner;
    return;
  }
  const domain = website.exec(site.replace(/^website:\s*/i, ''))?.[1]?.toLowerCase();
  if (
    companyLine.test(issuer) &&
    issuer.toLowerCase().split(/\s+/).includes(brand) &&
    /^e-?mail:/i.test(body) &&
    /^website:/i.test(site) &&
    domain?.split('.')[0] === brand &&
    domain === source.hostname.toLowerCase().replace(/^www\./, '') &&
    email.exec(body.replace(/^e-?mail:\s*/i, ''))?.[1]?.toLowerCase() === domain
  )
    return issuer;
}

function scheduleImprint(
  lines: readonly FooterLine[],
  manufacturer: string,
  uri: string,
  pageCount?: number,
) {
  const claims = lines.filter((line) => rightsClaim.test(line.text ?? ''));
  const companies = lines.filter((line) => companyLine.test(line.text?.trim() ?? ''));
  if (claims.length + companies.length !== 1) return;
  const first = claims[0] ?? companies[0];
  const owner = notice.exec(first.text?.trim() ?? '')?.[1];
  if (
    lines.some(
      (line) =>
        line !== first &&
        corporateSuffix.test(line.text?.trim() ?? '') &&
        // A complete mark registration credits the mark only. A bare
        // company, another issuer or an incomplete attribution still vetoes.
        !/^[\p{L}\d.-]+[®™] is a registered trademark of [\p{L}\d &.,-]+\.$/iu.test(
          line.text?.trim() ?? '',
        ) &&
        !(
          owner &&
          line.text?.trim().toLowerCase() ===
            'confidential information of ' + owner.toLowerCase() + '.'
        ),
    )
  )
    return;
  const page = lines
    .filter((line) => line.locator?.page === first.locator?.page)
    .sort((a, b) => (a.locator?.ordinal ?? 0) - (b.locator?.ordinal ?? 0));
  if (claims.length) {
    const start = page.indexOf(first);
    if (
      start >= 2 &&
      website.test(page[0].text?.trim() ?? '') &&
      email.test(page[start - 1].text?.trim() ?? '')
    ) {
      const stack = [page[0], page[start - 1], first];
      // Allow a postal address and phone, but no intervening authorship,
      // asset credit, second site, or competing contact in the stack.
      const address = page.slice(1, start - 1).map((line) => line.text?.trim() ?? '');
      if (
        (!address.length ||
          (address.length === 1 && phone.test(address[0])) ||
          (address.length === 3 &&
            /^\d+\s+[\p{L} .'-]+$/u.test(address[0]) &&
            /^[\p{L} .'-]+,\s+[\p{L} ]+\s+\d+(?:-\d+)?$/u.test(address[1]) &&
            phone.test(address[2]))) &&
        schedulePublisher(stack, manufacturer, uri)
      )
        return stack;
    }
    const proof = page.slice(start, start + 3);
    return schedulePublisher(proof, manufacturer, uri) ? proof : undefined;
  }
  // Contact-only identification is restricted to a stand-alone closing
  // imprint, never an address in distributor or service-provider listings.
  if (
    !pageCount ||
    first.locator?.page !== pageCount ||
    page[0] !== first ||
    page.length !== 4 ||
    !phone.test(page[1].text?.trim() ?? '')
  )
    return;
  const proof = [first, page[2], page[3]];
  return schedulePublisher(proof, manufacturer, uri) ? proof : undefined;
}
const copyrightStart = /(?:©|\(c\)|copyright)\s*\d{4}[. ]+([A-Z][\w &.,-]+)$/i;
const copyrightEnd = /^([A-Z][\w &.,-]+)\.\s+All rights reserved\b/i;

function copyrightIssuer(first: FooterLine, second: FooterLine) {
  const head = copyrightStart.exec(first.text?.trim() ?? '')?.[1];
  const tail = copyrightEnd.exec(second.text?.trim() ?? '')?.[1];
  const before = first.locator;
  const after = second.locator;
  if (
    !head ||
    !tail ||
    !before ||
    !after ||
    before.page !== after.page ||
    before.ordinal === undefined ||
    after.ordinal === undefined ||
    after.ordinal - before.ordinal > 2 ||
    after.ordinal <= before.ordinal
  )
    return undefined;
  const issuer = head + (head.endsWith('-') ? '' : ' ') + tail;
  return corporateSuffix.test(issuer) ? issuer : undefined;
}

function copyrightPublisher(
  declaration: FooterLine,
  continuation: FooterLine,
  site: FooterLine,
  manufacturer: string,
  uri: string,
) {
  const issuer = copyrightIssuer(declaration, continuation);
  const source = URL.parse(uri);
  return issuer &&
    /\bour (?:web ?site|official site)\b/i.test(declaration.text ?? '') &&
    source?.protocol === 'https:' &&
    label(issuer) === label(manufacturer) &&
    website.exec(site.text?.trim() ?? '')?.[1].toLowerCase() ===
      source.hostname.toLowerCase().replace(/^www\./, '')
    ? issuer
    : undefined;
}

function corporatePublisher(
  declaration: string,
  contact: string,
  manufacturer: string,
  uri: string,
) {
  const parsed = URL.parse(uri);
  if (parsed?.protocol !== 'https:') return undefined;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const publishedHost = contactDomain.exec(contact)?.[1]?.toLowerCase();
  const names = label(manufacturer).split(' ');
  const prefix = names.slice(0, 2).join('');
  const hostBrand = publishedHost?.split('.')[0]?.replaceAll('-', '');
  return corporateSuffix.test(declaration.trim()) &&
    label(declaration) === label(manufacturer) &&
    !!publishedHost &&
    (publishedHost === host || (names.length >= 2 && hostBrand === prefix))
    ? declaration.trim()
    : undefined;
}

function sameCorporateContactStack(
  declaration: { locator: { page?: number; ordinal?: number }; text?: string },
  site: { locator: { page?: number; ordinal?: number }; text?: string },
  telephone: { locator: { page?: number; ordinal?: number }; text?: string },
) {
  const first = declaration.locator.ordinal;
  const last = site.locator.ordinal;
  const middle = telephone.locator.ordinal;
  return (
    first !== undefined &&
    last !== undefined &&
    middle !== undefined &&
    declaration.locator.page === site.locator.page &&
    declaration.locator.page === telephone.locator.page &&
    first < middle &&
    middle < last &&
    last - first <= maximumContactSpan &&
    phone.test(telephone.text?.trim() ?? '')
  );
}

function matchingPublisher(
  declaration: string,
  homepage: string,
  contact: string,
  manufacturer: string,
) {
  const name = publisherName.exec(declaration)?.[1];
  const domain = website.exec(homepage)?.[1].toLowerCase();
  return name &&
    name.toLowerCase() === manufacturer.trim().toLowerCase() &&
    domain?.split('.')[0] === name.toLowerCase() &&
    email.exec(contact)?.[1].toLowerCase() === domain
    ? name
    : undefined;
}

/** An already-authoritative PDF can declare its publishing label in its own
 * footer. Require one rights declaration and corroborating standalone website
 * and email on that page. A hosting domain, brand mention or standalone URL
 * supplies no publisher. The ordinary exact-model and official-source gates
 * remain independent, and a partial extraction cannot exclude competing labels.
 */
export function pdfPublisherEvidence(
  document: DocumentExtractionArtifact,
  manufacturer: string,
  corporateSourceUri?: string,
  qualifyCopyright = false,
  qualifySchedulePublisher = false,
  qualifyEditionPublisher = false,
): readonly QualifiedFactEvidence[] {
  if (!hasCompletePdfText(document)) return [];
  const text = document.blocks.filter(
    (block) => block.kind === 'text_block' && block.locator.kind === 'pdf',
  );
  if (qualifyEditionPublisher && corporateSourceUri) {
    const lines = text.map((block) => ({ locator: block.locator, text: block.content }));
    if (lines.some(datedImprint)) {
      // A disputed publication statement cannot fall back to a narrower
      // legacy contact-only rule. Persist the witnesses on the qualified fact.
      const match = editionPublisher(lines, manufacturer, corporateSourceUri);
      if (!match) return [];
      const reference = artifactReference('document_extraction', document);
      return match.proof.map((line) => ({
        role: 'context',
        text: line.text,
        locator: line.locator,
        source_reference: reference,
        context: qualifiedContext('qualification_provenance', 'document-qualification'),
        note: PDF_EDITION_PUBLISHER,
      }));
    }
  }
  const declarations = text.filter((block) => publisherName.test(block.content ?? ''));
  if (declarations.length === 0 && corporateSourceUri) {
    if (qualifySchedulePublisher) {
      const proof = scheduleImprint(
        text.map((block) => ({ locator: block.locator, text: block.content })),
        manufacturer,
        corporateSourceUri,
        document.page_count,
      );
      if (proof) {
        const reference = artifactReference('document_extraction', document);
        return proof.map((line) => ({
          role: 'context',
          ...line,
          source_reference: reference,
          context: qualifiedContext('qualification_provenance', 'document-qualification'),
          note: PDF_SCHEDULE_PUBLISHER,
        }));
      }
    }
    if (qualifyCopyright) {
      const lines = text.map((block) => ({ locator: block.locator, text: block.content }));
      const opening = lines.filter((line) => copyrightStart.test(line.text?.trim() ?? ''));
      const index = new Map(
        lines.map((line) => [`${line.locator.page}|${line.locator.ordinal}`, line]),
      );
      const claims = opening.map((first) => ({
        first,
        continuations: [1, 2].flatMap((offset) => {
          const next = index.get(`${first.locator.page}|${(first.locator.ordinal ?? 0) + offset}`);
          return next && copyrightIssuer(first, next) ? [next] : [];
        }),
      }));
      const issuers = claims.map(({ first, continuations }) =>
        continuations.length === 1 ? copyrightIssuer(first, continuations[0]) : undefined,
      );
      // Repeated page footers may corroborate the same issuer. A partly read or
      // competing copyright claim cannot establish the publisher.
      if (issuers.length && issuers.every((issuer) => issuer && issuer === issuers[0])) {
        const { first, continuations } = claims[0];
        const site = lines.find((line) =>
          copyrightPublisher(first, continuations[0], line, manufacturer, corporateSourceUri),
        );
        if (site) {
          const reference = artifactReference('document_extraction', document);
          return [first, continuations[0], site].map((line) => ({
            role: 'context',
            ...line,
            source_reference: reference,
            context: qualifiedContext('qualification_provenance', 'document-qualification'),
            note: PDF_COPYRIGHT_PUBLISHER,
          }));
        }
      }
    }
    const corporate = text.filter((block) => corporateSuffix.test(block.content?.trim() ?? ''));
    // The full name must be an independent printed declaration. An official
    // acquisition and a domain alone do not identify the document's publisher.
    const matches = corporate.flatMap((declaration) =>
      text
        .filter(
          (block) =>
            block.locator.page === declaration.locator.page &&
            corporatePublisher(
              declaration.content!,
              block.content ?? '',
              manufacturer,
              corporateSourceUri,
            ),
        )
        .flatMap((site) =>
          text
            .filter((telephone) =>
              sameCorporateContactStack(declaration, site, {
                ...telephone,
                text: telephone.content,
              }),
            )
            .map((telephone) => [declaration, site, telephone]),
        ),
    );
    if (corporate.length !== 1 || matches.length !== 1) return [];
    const reference = artifactReference('document_extraction', document);
    return matches[0].map((block) => ({
      role: 'context',
      text: block.content,
      locator: block.locator,
      source_reference: reference,
      context: qualifiedContext('qualification_provenance', 'document-qualification'),
      note: corporateContactNote,
    }));
  }
  if (declarations.length !== 1) return [];
  const [declaration] = declarations;
  const page = text.filter((block) => block.locator.page === declaration.locator.page);
  const sites = page.filter((block) => website.test(block.content ?? ''));
  const contacts = page.filter((block) => email.test(block.content ?? ''));
  if (
    sites.length !== 1 ||
    contacts.length !== 1 ||
    !matchingPublisher(declaration.content!, sites[0].content!, contacts[0].content!, manufacturer)
  )
    return [];
  const reference = artifactReference('document_extraction', document);
  return [declaration, sites[0], contacts[0]].map((block) => ({
    role: 'context',
    text: block.content,
    locator: block.locator,
    source_reference: reference,
    context: qualifiedContext('qualification_provenance', 'document-qualification'),
    note,
  }));
}

export function bindPdfPublisherEvidence(
  fact: QualifiedFactArtifact,
  evidence: readonly QualifiedFactEvidence[],
): QualifiedFactArtifact {
  if (
    !evidence.length ||
    fact.source_capture.kind !== 'source_capture' ||
    fact.source_acquisition?.kind !== 'source_acquisition' ||
    fact.document_extraction?.kind !== 'document_extraction' ||
    !['exact_product', 'exact_mpn_or_sku', 'exact_sku'].includes(
      fact.metadata.applicability.kind,
    ) ||
    !fact.metadata.applicability.value ||
    fact.document_extraction?.digest !== evidence[0].source_reference?.digest
  )
    return fact;
  if (evidence[0].note === PDF_EDITION_PUBLISHER) {
    const page = evidence.find(datedImprint)?.locator?.page;
    if (!page || !editionModel(fact, page)) return fact;
  }
  return buildQualifiedFactArtifact({
    ...fact,
    source_capture: { ...fact.source_capture, kind: 'source_capture' },
    source_acquisition: { ...fact.source_acquisition, kind: 'source_acquisition' },
    document_extraction: { ...fact.document_extraction, kind: 'document_extraction' },
    evidence: [...(fact.evidence ?? []), ...evidence],
  });
}

export function readPdfEditionIssuer(
  fact: QualifiedFactArtifact,
  manufacturer: string,
  uri: string,
) {
  if (
    fact.human_source ||
    fact.source_capture.kind !== 'source_capture' ||
    fact.source_acquisition?.kind !== 'source_acquisition' ||
    fact.document_extraction?.kind !== 'document_extraction'
  )
    return;
  const proof = (fact.evidence ?? []).filter((e) => e.note?.startsWith('pdf-publisher-'));
  if (
    !proof.length ||
    !proof.every(
      (e) =>
        e.note === PDF_EDITION_PUBLISHER &&
        e.source_reference?.kind === 'document_extraction' &&
        e.context?.producer === 'document-qualification' &&
        isQualificationProvenance(e, fact),
    )
  )
    return;
  const match = editionPublisher(proof, manufacturer, uri);
  if (!match || match.proof.length !== proof.length || match.proof.some((e, i) => e !== proof[i]))
    return;
  const model = editionModel(fact, match.page);
  if (!model) return;
  const { publisher, edition, editionLocator } = match;
  return { model, publisher, edition, editionLocator };
}

export function readPdfPublisherEvidence(
  fact: QualifiedFactArtifact,
  manufacturer: string,
  corporateSourceUri?: string,
  qualifyCopyright = false,
  qualifyEditionPublisher = false,
) {
  if (fact.human_source) return;
  if (
    qualifyEditionPublisher &&
    corporateSourceUri &&
    fact.evidence?.some((entry) => entry.note === PDF_EDITION_PUBLISHER)
  )
    return readPdfEditionIssuer(fact, manufacturer, corporateSourceUri)?.publisher;
  const proof = (fact.evidence ?? []).filter(
    (entry) =>
      (entry.note === note ||
        (corporateSourceUri && entry.note === PDF_SCHEDULE_PUBLISHER) ||
        (corporateSourceUri && entry.note === corporateContactNote) ||
        (qualifyCopyright && entry.note === PDF_COPYRIGHT_PUBLISHER)) &&
      entry.locator?.kind === 'pdf' &&
      entry.locator.path &&
      entry.source_reference?.kind === 'document_extraction' &&
      isQualificationProvenance(entry, fact),
  );
  return publisherFromPdfProof(proof, manufacturer, corporateSourceUri);
}

/** Publication review uses these already validated witnesses once, independent
 * of how many measurement rows the same document supplies. Legacy per-fact
 * replay still checks qualification provenance before applying this grammar. */
export function publisherFromPdfProof(
  proof: readonly QualifiedFactEvidence[],
  manufacturer: string,
  corporateSourceUri?: string,
) {
  if (!proof.every((entry) => entry.note === proof[0]?.note)) return;
  const corporation = proof[0]?.note === corporateContactNote;
  if (proof.length !== 3) return;
  if (proof[0].note === PDF_SCHEDULE_PUBLISHER && corporateSourceUri)
    return schedulePublisher(proof, manufacturer, corporateSourceUri);
  const [declaration, homepage, contact] = proof;
  if (
    proof[0]?.note === PDF_COPYRIGHT_PUBLISHER &&
    corporateSourceUri &&
    new Set(proof.map((entry) => entry.locator?.path)).size === proof.length
  )
    return copyrightPublisher(declaration, homepage, contact, manufacturer, corporateSourceUri);
  const page = declaration.locator?.page;
  if (!page || proof.some((entry) => entry.locator?.page !== page)) return;
  if (new Set(proof.map((entry) => entry.locator?.path)).size !== proof.length) return;
  if (corporation && corporateSourceUri)
    return declaration.locator &&
      homepage.locator &&
      contact.locator &&
      sameCorporateContactStack(
        { ...declaration, locator: declaration.locator },
        { ...homepage, locator: homepage.locator },
        { ...contact, locator: contact.locator },
      )
      ? corporatePublisher(
          declaration.text ?? '',
          homepage.text ?? '',
          manufacturer,
          corporateSourceUri,
        )
      : undefined;
  return matchingPublisher(
    declaration.text ?? '',
    homepage.text ?? '',
    contact.text ?? '',
    manufacturer,
  );
}
