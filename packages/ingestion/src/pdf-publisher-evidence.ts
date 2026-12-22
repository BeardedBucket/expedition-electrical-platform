import {
  artifactReference,
  buildQualifiedFactArtifact,
  type DocumentExtractionArtifact,
  type QualifiedFactArtifact,
  type QualifiedFactEvidence,
} from './production-contracts.js';
import { hasCompletePdfText } from './pdf-layout-structure.js';
import { isQualificationProvenance, qualifiedContext } from './qualified-context.js';

const publisherName = /^([A-Z][A-Z0-9-]*) reserves the rights?\b/i;
const website = /^www\.([a-z0-9-]+\.[a-z]{2,})$/i;
const email = /^[a-z0-9._%+-]+@([a-z0-9-]+\.[a-z]{2,})$/i;
const note = 'pdf-publisher-contact.v1';
const corporateContactNote = 'pdf-publisher-corporate-contact.v2';
const corporateSuffix = /,?\s+(?:inc(?:orporated)?|ltd|limited|corp(?:oration)?|llc|gmbh|plc)\.?$/i;
const contactDomain = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/?$/i;
const phone = /^(?:(?:tel(?:ephone)?|phone|p)\s*:?\s*)?\+?[\d(][\d() .-]{7,}[\d)]$/i;
// A contact stack can contain a company line, street, locality, telephone
// and website with blank separators. Eight raw items keep the association
// within that stack, rather than associating an arbitrary URL on the page.
const maximumContactSpan = 8;
const label = (value: string) =>
  value.trim().replace(corporateSuffix, '').trim().replace(/\s+/g, ' ').toLowerCase();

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
): readonly QualifiedFactEvidence[] {
  if (!hasCompletePdfText(document)) return [];
  const text = document.blocks.filter(
    (block) => block.kind === 'text_block' && block.locator.kind === 'pdf',
  );
  const declarations = text.filter((block) => publisherName.test(block.content ?? ''));
  if (declarations.length === 0 && corporateSourceUri) {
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
  return buildQualifiedFactArtifact({
    ...fact,
    source_capture: { ...fact.source_capture, kind: 'source_capture' },
    source_acquisition: { ...fact.source_acquisition, kind: 'source_acquisition' },
    document_extraction: { ...fact.document_extraction, kind: 'document_extraction' },
    evidence: [...(fact.evidence ?? []), ...evidence],
  });
}

export function readPdfPublisherEvidence(
  fact: QualifiedFactArtifact,
  manufacturer: string,
  corporateSourceUri?: string,
) {
  if (fact.human_source) return;
  const proof = (fact.evidence ?? []).filter(
    (entry) =>
      (entry.note === note || (corporateSourceUri && entry.note === corporateContactNote)) &&
      entry.locator?.kind === 'pdf' &&
      entry.locator.path &&
      entry.source_reference?.kind === 'document_extraction' &&
      isQualificationProvenance(entry, fact),
  );
  if (!proof.every((entry) => entry.note === proof[0]?.note)) return;
  const corporation = proof[0]?.note === corporateContactNote;
  if (proof.length !== 3) return;
  const [declaration, homepage, contact] = proof;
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
