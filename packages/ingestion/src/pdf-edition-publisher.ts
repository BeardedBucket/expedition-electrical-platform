import type { QualifiedFactArtifact, QualifiedFactEvidence } from './production-contracts.js';

type Line = Pick<QualifiedFactEvidence, 'locator' | 'text'>;
const literal = (line: Line) => line.text?.trim() ?? '';
const print = (lines: readonly Line[]) => lines.map(literal).join(' ');
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const only = <T>(rows: readonly T[]) => (rows.length === 1 ? rows[0] : undefined);
const corporate =
  /,?\s+(?:co\.,?\s+)?(?:inc(?:orporated)?|ltd|limited|corp(?:oration)?|llc|gmbh|plc)\.?$/i;
const website = /^www\.([a-z0-9-]+\.[a-z]{2,})$/i;
const email = /^[a-z0-9._%+-]+@([a-z0-9-]+\.[a-z]{2,})$/i;
const control =
  /^Control\s*(?:#|No\.?)\s*[a-z0-9-]+\s+Rev(?:ision|\.)?\s+[a-z0-9.-]+\s+(?:0?[1-9]|1[0-2])\/(\d{2}|\d{4})$/i;
const version =
  /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.? \d{4}\. All rights reserved, [a-z0-9 -]*data ?sheet V\d+(?:\.\d+)+(?:_[a-z]+)?$/i;
const declaration =
  /\b(?:copyright|reserves? the rights?|all rights reserved|policy of continuous improvement|(?:co-)?published by|publisher|issued by|edition|revision\s+[a-z0-9]|rev\.?\s+[a-z0-9]|control\s*(?:#|no\.)|data ?sheet v\d)|©|\(c\)/i;
// An explicitly numbered standard and its citation date revise the standard.
// A bare revision anywhere in the publication still competes with the imprint.
const standardCitation = /^(?:EN|IEC|UL|ISO)\s+\d+[\dA-Z:./+-]*, rev\. \d{1,2}\/\d{1,2}\/\d{2,4}$/i;

// PDF.js may leave a single empty separator between printed lines. Keep
// contiguous statements on one page. An intervening retained item becomes
// part of the statement and has to satisfy exactly the same grammar.
function adjacent(left: Line, right: Line) {
  const a = left.locator,
    b = right.locator;
  return (
    !!a &&
    a.page === b?.page &&
    a.ordinal !== undefined &&
    b?.ordinal !== undefined &&
    b.ordinal > a.ordinal &&
    b.ordinal - a.ordinal <= 2
  );
}

function passage(lines: readonly Line[], opening: RegExp, closing: RegExp) {
  const first = only(lines.filter((line) => opening.test(literal(line))));
  if (!first) return;
  const start = lines.indexOf(first);
  for (let end = start; end < lines.length; end++) {
    if (end > start && !adjacent(lines[end - 1], lines[end])) return;
    if (closing.test(literal(lines[end]))) return lines.slice(start, end + 1);
  }
}

// A dated copyright with no name cannot identify an issuer. A separate
// publication statement can establish the printed brand when warranty
// responsibility, the controlled edition and both official contacts agree.
function controlledPublication(
  page: readonly Line[],
  edition: Line,
  brand: string,
  host: string,
  publicationReview: boolean,
) {
  const policy = passage(
    page,
    /^(?:Due to|Under) .+['’]s policy of continuous improvement/i,
    /(?:accuracy|errors)\.$/i,
  );
  const warranty = passage(page, /^(?:limited |product )?warranty(?: |$)/i, /terms\.$/i);
  if (!policy || !warranty) return;
  const [scope, document, ...extra] = print(policy).split(/\.\s+/);
  // Only these two clause slots are interchangeable. Changing an actor,
  // subject, modality, negation or the checked object must still fail. Do
  // not normalize source text or join evidence across nonadjacent lines.
  const accuracy = publicationReview
    ? document?.replace(
        /\bhas been reviewed for accuracy(?=;|\.)/i,
        'has been checked for accuracy',
      )
    : document;
  const contactTerms = publicationReview
    ? print(warranty).replace(/ for ((?:full |complete )?)warranty terms\.$/i, ' for $1terms.')
    : print(warranty);
  const issuer =
    /^(?:Due to|Under) ([a-z0-9 &-]+)['’]s policy of continuous improvement, (?:product availability, features and )?specifications are subject to change without (?:prior )?notice$/i.exec(
      scope,
    )?.[1];
  if (
    extra.length ||
    !/^(?:The )?information in this (?:publication|document) has been checked for accuracy(?:; however, no responsibility is assumed for (?:typos or )?errors)?\.$/i.test(
      accuracy,
    )
  )
    return;
  const contact =
    /^(?:limited |product )?warranty (?:[a-z0-9-]+ years? warranty period\. )?Contact ([a-z0-9 &-]+) or your authorized (?:distributor|dealer) for (?:complete |full )?terms\.$/i.exec(
      contactTerms,
    )?.[1];
  const year = control.exec(literal(edition))?.[1];
  const claim = only(page.filter((line) => /^(?:©|copyright)\s*\d{4}$/i.test(literal(line))));
  const site = only(page.filter((line) => website.test(literal(line))));
  const mail = only(page.filter((line) => email.test(literal(line))));
  if (
    !issuer ||
    !contact ||
    !year ||
    !claim ||
    !site ||
    !mail ||
    !same(issuer, brand) ||
    !same(contact, issuer) ||
    !adjacent(edition, claim) ||
    !adjacent(claim, site) ||
    !literal(claim).endsWith(year)
  )
    return;
  const domain = website.exec(literal(site))![1].toLowerCase();
  const stem = issuer.toLowerCase().replaceAll(' ', '');
  if (
    domain !== host.replace(/^www\./, '') ||
    domain !== email.exec(literal(mail))![1].toLowerCase() ||
    ![stem, stem + 'corp', stem + 'inc', stem + 'ltd'].includes(domain.split('.')[0])
  )
    return;
  return {
    publisher: issuer,
    domain,
    witnesses: [...warranty, ...policy, edition, claim, site, mail],
  };
}

// A distinct company may issue a branded datasheet. Require explicit
// editorial control over this document, an independently repeated imprint
// with both contacts, and two product-brand links. This proves the literal
// publication label only. It does not assert a corporate relationship.
function brandedDatasheet(
  lines: readonly Line[],
  page: readonly Line[],
  edition: Line,
  brand: string,
  host: string,
) {
  const indirect = passage(
    page,
    /^\*?\s*(?:The )?specifications(?: and key features)? (?:contained )?in this /i,
    /notice\.$/i,
  );
  const rights = indirect ?? passage(page, /^[a-z0-9 &.,-]+ reserves the right to /i, /notice\.$/i);
  if (!rights) return;
  const text = print(rights);
  const context =
    /^\*?\s*(?:The )?specifications(?: and key features)? (?:contained )?in this data ?sheet may (?:differ|deviate) (?:slightly )?from our (?:actual )?products(?: due to [a-z -]+)?\. /i.exec(
      text,
    );
  const statement =
    /^([a-z0-9 &.,-]+) reserves the right to (?:make (?:necessary )?adjustments? to|revise|change) (.+?)(?: at any time)? without (?:further |prior )?notice\.$/i.exec(
      text.slice(context?.[0].length ?? 0),
    );
  if (!statement || (indirect && !context)) return;
  const [, publisher, scope] = statement;
  if (
    !corporate.test(publisher) ||
    !(
      /^(?:the information in )?this data ?sheet$/i.test(scope) ||
      (context && /^the information (?:described )?herein$/i.test(scope))
    )
  )
    return;
  const imprint = only(page.filter((line) => same(literal(line), publisher)));
  const address = imprint && page[page.indexOf(imprint) + 1];
  if (!imprint || !address || !adjacent(imprint, address)) return;
  const fields = literal(address).split(/,\s*/);
  const domain = website.exec(fields.at(-2) ?? '')?.[1].toLowerCase();
  if (
    !domain ||
    domain !== email.exec(fields.at(-1) ?? '')?.[1].toLowerCase() ||
    domain.split('.')[0] !== publisher.replace(corporate, '').toLowerCase().replaceAll(' ', '') ||
    !(host === domain || host.endsWith('.' + domain))
  )
    return;
  const terms = only(lines.filter((line) => /\bwarranty statement\.$/i.test(literal(line))));
  const representatives = passage(
    page,
    /^\*?\s*(?:For (?:detailed )?information, )?(?:please )?contact your local /i,
    /representatives?\.$/i,
  );
  if (!terms || !representatives) return;
  const warrantyBrand =
    /^\*?\s*(?:According to the applicable|See the) (.+) limited warranty statement\.$/i.exec(
      literal(terms),
    )?.[1];
  const salesBrand =
    /^\*?\s*(?:For (?:detailed )?information, )?(?:please )?contact your local (.+) sales (?:and technical )?representatives?\.$/i.exec(
      print(representatives),
    )?.[1];
  if (!warrantyBrand || !salesBrand || !same(warrantyBrand, brand) || !same(salesBrand, brand))
    return;
  return {
    publisher,
    domain,
    witnesses: [...rights, imprint, address, terms, ...representatives, edition],
  };
}

export function datedImprint(line: Line) {
  return control.test(literal(line)) || version.test(literal(line));
}

const titledIssue =
  /^(.+?)\s+([a-z0-9]+(?:[-.][a-z0-9]+)+)(?:\s+\(all models\))?\s+(?:manual|data\s?sheet),?\s+rev(?:ision|\.)?\s+(\d+(?:\.\d+)*)\s*\|\s*(\d{4})$/i;
const manualIssue = /^version\s+[a-z]\d+$/i;
export const explicitPublicationEdition = (text: string) =>
  titledIssue.test(text.trim()) || manualIssue.test(text.trim());

// A manual may reproduce the cover of another supplied document. A second
// version and date are separate only on a positively identified companion
// cover. A bare competing declaration remains a conflict.
export function companionCover(lines: readonly Line[], line: Line) {
  if (!manualIssue.test(literal(line)) || line.locator?.page === 1) return;
  const page = lines.filter((l) => l.locator?.page === line.locator?.page);
  const position = page.indexOf(line);
  const date = page[position + 1];
  const title = only(page.filter((l) => /^quick (?:start )?guide$/i.test(literal(l))));
  if (
    !date ||
    !title ||
    !adjacent(line, date) ||
    !/^[a-z]+ [0-3]?\d, \d{4}$/i.test(literal(date)) ||
    page.indexOf(title) <= position + 1 ||
    page.some((l) => /^(?:user|installation|operation) manual$/i.test(literal(l))) ||
    page.filter((l) => manualIssue.test(literal(l))).length !== 1
  )
    return;
  return [line, date, title];
}

/** Published title and revision statements name the document independently
 * of which table, if any, applies to a particular order code. A different
 * organization can issue a branded family publication. Require the complete
 * attribution inside each document. A related manual cannot attest a sheet
 * and a common contact domain cannot confer distribution authority. */
export function titledPublication(
  lines: readonly Line[],
  brand: string,
  model: string,
  uri: string,
) {
  const title = only(lines.filter((l) => titledIssue.test(literal(l))));
  if (title) {
    const [, label, family, , year] = titledIssue.exec(literal(title))!;
    const exact = lines.find((l) => same(literal(l).replace(/:$/, ''), model));
    if (
      !same(brand, label) ||
      !exact ||
      !(same(family, model) || model.toLowerCase().startsWith(family.toLowerCase() + '-'))
    )
      return;
    const rights = passage(
      lines,
      /^(?:copyright\s*)?©\s*\d{4}\s+.+\.\s+all rights reserved\./i,
      /\b(?:this publication|this document).*(?:without notice|without prior notice)\.$/i,
    );
    if (!rights) return;
    // The attribution must describe revision of this publication and
    // identify the same party controlling the products described in it.
    // A generic copyright notice and an email by themselves do not suffice.
    const statement = print(rights);
    const credit = /^(?:copyright\s*)?©\s*(\d{4})\s+(.+?)\.\s+all rights reserved\./i.exec(
      statement,
    );
    const control =
      /\.\s+([a-z0-9 &-]+) may (?:make changes(?: or improvements)? to|modify|revise) the products?(?:\(s\))? described in this (?:publication|document)\b/i.exec(
        statement,
      );
    if (
      !credit ||
      !control ||
      credit[1] !== year ||
      !corporate.test(credit[2]) ||
      !same(credit[2].replace(corporate, ''), control[1]) ||
      !/\b(?:information|changes)\b[^.]*\b(?:updated|revised) editions? of this (?:publication|document)\b/i.test(
        statement,
      )
    )
      return;
    const publisher = credit[2];
    const url = URL.parse(uri);
    const site = only(lines.filter((l) => /^https:\/\/[a-z0-9.-]+\/?$/i.test(literal(l))));
    if (!site || url?.protocol !== 'https:' || URL.parse(literal(site))?.origin !== url.origin)
      return;
    const domain = url.hostname.replace(/^www\./, '');
    if (domain.split('.')[0] !== publisher.toLowerCase().replace(/[^a-z0-9]/g, '')) return;
    const imprint = only(
      lines.filter((l) => same(literal(l), publisher) && l.locator?.page === title.locator?.page),
    );
    const contact = only(
      lines.filter(
        (l) =>
          email.exec(literal(l))?.[1].toLowerCase() === domain &&
          l.locator?.page === site.locator?.page,
      ),
    );
    if (!imprint && !contact) return;
    return {
      publisher,
      edition: literal(title),
      title,
      proof: [
        ...rights,
        title,
        exact,
        site,
        ...(imprint ? [imprint] : []),
        ...(contact ? [contact] : []),
      ],
    };
  }

  // A cover version applies to the manual, not to firmware or to a
  // separately marketed variant named in a purchase request.
  const cover = lines.filter((l) => l.locator?.page === 1);
  const version = only(cover.filter((l) => manualIssue.test(literal(l))));
  const manual = only(
    cover.filter((l) => /^(?:user|installation|operation) manual$/i.test(literal(l))),
  );
  const author = only(cover.filter((l) => same(literal(l), brand)));
  if (!version || !manual || !author) return;
  const date = cover[cover.indexOf(version) + 1];
  if (!date || !adjacent(version, date) || !/^[a-z]+ [0-3]?\d, \d{4}$/i.test(literal(date))) return;
  const issued = new Date(literal(date) + ' UTC');
  if (
    !Number.isFinite(issued.getTime()) ||
    issued.toLocaleDateString('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }) !== literal(date)
  )
    return;
  const statements = lines.filter((l) =>
    /^(.+?) reserves the right to change the information in the (?:user|installation|operation) manual without notice\.(?: |$)/i.test(
      literal(l),
    ),
  );
  const editor = only(statements);
  const attribution = only(
    lines.filter((l) => / manual © \d{4} .+\. All rights reserved\.$/i.test(literal(l))),
  );
  if (
    !editor ||
    !attribution ||
    editor.locator?.page !== attribution.locator?.page ||
    !literal(editor)
      .toLowerCase()
      .startsWith(
        (
          brand +
          ' reserves the right to change the information in the ' +
          literal(manual) +
          ' without notice.'
        ).toLowerCase(),
      ) ||
    !literal(attribution)
      .toLowerCase()
      .endsWith(
        (
          literal(manual) +
          ' © ' +
          issued.getUTCFullYear() +
          ' ' +
          brand +
          '. All rights reserved.'
        ).toLowerCase(),
      )
  )
    return;
  return {
    publisher: literal(author),
    edition: literal(version) + ' ' + literal(date),
    title: version,
    proof: [version, date, manual, author, editor, attribution],
  };
}

// Current interpretation of a controlled imprint. It establishes a
// publishing label only where the named party owns the specifications,
// accepts editorial responsibility for this publication and supplies
// mutually consistent contacts. Warranty providers and copyright holders
// are separate parties. Neither is a prerequisite nor a veto here.
function specificationImprint(page: readonly Line[], edition: Line, brand: string, host: string) {
  const policy = passage(
    page,
    /^(?:Due to|Under) .+['’]s policy of continuous improvement/i,
    /(?:accuracy|errors)\.$/i,
  );
  if (!policy) return;
  const issuer =
    /^(?:Due to|Under) ([a-z0-9 &-]+)['’]s policy of continuous improvement, (?:product availability, features and )?specifications are subject to change without (?:prior )?notice\. (?:The )?information in this (?:publication|document) has been (?:checked|reviewed) for accuracy(?:; however, no responsibility is assumed for (?:typos or )?errors)?\.$/i.exec(
      print(policy),
    )?.[1];
  const site = only(page.filter((line) => website.test(literal(line))));
  const mail = only(page.filter((line) => email.test(literal(line))));
  if (!issuer || !same(issuer, brand) || !site || !mail) return;
  const domain = website.exec(literal(site))![1].toLowerCase();
  const stem = issuer.toLowerCase().replaceAll(' ', '');
  if (
    domain !== host.replace(/^www\./, '') ||
    domain !== email.exec(literal(mail))![1].toLowerCase() ||
    ![stem, stem + 'corp', stem + 'inc', stem + 'ltd'].includes(domain.split('.')[0])
  )
    return;
  return { publisher: issuer, domain, witnesses: [...policy, edition, site, mail] };
}

/** Use the same parser for full-document discovery and stored proof replay.
 * Scan for competing attributions across pages before reducing to witnesses.
 * A document hash binds that scan. No other edition can supply a missing line.
 */
export function editionPublisher(
  lines: readonly Line[],
  manufacturer: string,
  uri: string,
  publicationReview = false,
  independentPublication = false,
) {
  const source = URL.parse(uri);
  const edition = only(lines.filter(datedImprint));
  const brand = manufacturer.trim();
  if (
    source?.protocol !== 'https:' ||
    !edition ||
    !brand ||
    !lines.every(
      ({ locator: l }) =>
        l?.kind === 'pdf' &&
        l.page &&
        l.ordinal &&
        l.path === '/pdf/page/' + l.page + '/text/' + l.ordinal,
    ) ||
    new Set(lines.map((line) => line.locator!.path)).size !== lines.length
  )
    return;
  const sorted = [...lines].sort(
    (a, b) => a.locator!.page! - b.locator!.page! || a.locator!.ordinal! - b.locator!.ordinal!,
  );
  const page = sorted.filter((line) => line.locator!.page === edition.locator!.page);
  const match = control.test(literal(edition))
    ? independentPublication
      ? specificationImprint(page, edition, brand, source.hostname)
      : controlledPublication(page, edition, brand, source.hostname, publicationReview)
    : brandedDatasheet(sorted, page, edition, brand, source.hostname);
  if (!match) return;
  const proof = new Set(match.witnesses);
  // v24 compares explicit editorial and edition statements independently
  // in the publication resolver, including on other pages. Preserve the
  // earlier whole-document exclusion grammar only for recorded contracts.
  for (const line of independentPublication ? [] : sorted) {
    const text = literal(line);
    if (
      !proof.has(line) &&
      ((declaration.test(text) && !standardCitation.test(text)) ||
        (publicationReview &&
          (/^(?:(?:document|manual)\s+)?version(?:\s+(?:number|no\.?))?\s*:?\s*v?\d/i.test(text) ||
            /^(?:issuer|issuing company|published (?:for|on behalf of)|(?:document|publication) issued by)\b/i.test(
              text,
            ) ||
            /^(?:(?:limited |product )?warranty )?(?:please )?contact .+\b(?:warranty (?:terms|service)|authorized (?:distributor|dealer)|full terms|complete terms)\b/i.test(
              text,
            ) ||
            /^(?:limited |product )?warranty$/i.test(text))) ||
        (corporate.test(text) && !same(text, match.publisher)))
    )
      return;
    const otherBrand = /\bcontact your local ([a-z0-9 &-]+) sales\b/i.exec(text)?.[1];
    if (otherBrand && !same(otherBrand, brand)) return;
    for (const contact of text.matchAll(/(?:www\.|[a-z0-9._%+-]@)([a-z0-9.-]+)/gi)) {
      if (!same(contact[1].replace(/\.$/, ''), match.domain)) return;
    }
  }
  return {
    publisher: match.publisher,
    edition: literal(edition),
    editionLocator: edition.locator!.path!,
    page: edition.locator!.page!,
    proof: sorted.filter((line) => proof.has(line)),
  };
}

/** Ownership was qualified independently. Recheck that the subject of the
 * exact model is printed on the controlled page, including split column axes.
 * Never extend a page imprint to a different model page or to an inferred SKU.
 */
export function editionModel(fact: QualifiedFactArtifact, page: number) {
  const applicability = fact.metadata.applicability;
  const model = applicability.value;
  const subjects = fact.evidence?.filter((e) => e.role === 'subject');
  if (
    !subjects?.length ||
    applicability.kind !== 'exact_product' ||
    !model ||
    fact.metadata.raw_identifier !== model ||
    !subjects.every(
      (e) =>
        e.locator?.kind === 'pdf' &&
        e.locator.page === page &&
        e.locator.path &&
        e.source_reference?.kind === 'source_capture' &&
        e.source_reference.digest === fact.source_capture.digest,
    )
  )
    return;
  if (subjects.length === 1 && literal(subjects[0]) === model) return model;
  if (
    subjects.length === 2 &&
    literal(subjects[1])
      .split(/\s+/)
      .filter((suffix) => literal(subjects[0]) + '-' + suffix === model).length === 1
  )
    return model;
}
