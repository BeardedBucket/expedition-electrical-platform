import { describe, expect, it } from 'vitest';
import {
  bindPdfPublisherEvidence,
  pdfPublisherEvidence,
  readPdfEditionIssuer,
  readPdfPublisherEvidence,
} from '../src/pdf-publisher-evidence.js';
import {
  artifactReference,
  buildQualifiedFactArtifact,
  type DocumentExtractionArtifact,
} from '../src/production-contracts.js';

const own = 'https://www.summitcorp.test/electrical.pdf';
const partner = 'https://static.ridgetools.test/electrical.pdf';
const controlled = [
  'support@summitcorp.test',
  'Warranty',
  'Three year warranty period.',
  'Contact Summit or your authorized',
  'dealer for full terms.',
  'Under Summit’s policy of continuous improvement, specifications are subject to change without notice. Information in this',
  'document has been checked for accuracy.',
  'Control No. TX-023 Revision 9-B. 10/2024',
  'Copyright 2024',
  'www.summitcorp.test',
];
const sheet = [
  'Ridge Tools, LLC reserves the right to revise this data sheet without prior notice.',
  'Ridge Tools, LLC',
  'Industrial Park, www.ridgetools.test, desk@ridgetools.test',
  'Contact your local Summit sales representative.',
  'Mar. 2023. All rights reserved, Field Instrument Datasheet V4.1',
];
const terms = 'See the Summit Limited Warranty Statement.';
const locator = (page: number, ordinal: number) => ({
  kind: 'pdf' as const,
  page,
  ordinal,
  path: '/pdf/page/' + page + '/text/' + ordinal,
});
function fixture(
  text: string[],
  uri = own,
  cover: string[] = [],
  subjects = ['XT-4'],
  enabled = true,
) {
  const capture = artifactReference('source_capture', { uri, cover, text, subjects });
  const acquisition = artifactReference('source_acquisition', { capture });
  const document = {
    artifact_kind: 'document_extraction',
    schema_version: '1.0',
    id: 'fixture',
    source_capture: capture,
    source_acquisition: acquisition,
    page_count: 2,
    status: 'extracted',
    capability_state: 'automatic_extraction_available',
    remediation_state: 'none_required',
    extractor: 'fixture',
    extractor_version: '1',
    blocks: [cover, [...subjects, ...text]].flatMap((page, p) =>
      page.map((content, i) => ({
        kind: 'text_block',
        id: 'line.' + p + '.' + i,
        content,
        locator: locator(p + 1, i + 1),
      })),
    ),
  } as DocumentExtractionArtifact;
  const fact = buildQualifiedFactArtifact({
    source_capture: capture,
    source_acquisition: acquisition,
    document_extraction: artifactReference('document_extraction', document),
    metadata: {
      raw_identifier: 'XT-4',
      applicability: { kind: 'exact_product', value: 'XT-4', reason: 'fixture' },
      source_wording: 'Output',
      raw_value: '2 W',
    },
    evidence: subjects.map((value, index) => ({
      role: 'subject',
      text: value,
      source_reference: capture,
      locator: locator(2, index + 1),
    })),
  });
  const proof = pdfPublisherEvidence(document, 'Summit', uri, true, true, enabled);
  const bound = bindPdfPublisherEvidence(fact, proof);
  return { document, proof, bound, issuer: readPdfEditionIssuer(bound, 'Summit', uri) };
}

describe('edition and issuer evidence for authoritative product sheets', () => {
  it('preserves the policy owner, full control line and source locations, keeping historical behavior', () => {
    const { issuer, proof, bound } = fixture(controlled, own, ['ISO 1234:2023, rev. 12/2/23']);
    expect(issuer).toEqual({
      model: 'XT-4',
      publisher: 'Summit',
      edition: controlled[7],
      editionLocator: '/pdf/page/2/text/9',
    });
    expect(proof.map((line) => line.text)).toEqual(controlled);
    expect(fixture(controlled, own, [], ['XT-4'], false).proof).toEqual([]);
    expect(readPdfPublisherEvidence(bound, 'Summit', own, true)).toBeUndefined();
    expect(readPdfPublisherEvidence(bound, 'Summit', own, true, true)).toBe('Summit');
    expect(readPdfPublisherEvidence(bound, 'Summit', partner, true, true)).toBeUndefined();
  });
  it('rejects other policies, incomplete contacts, ambiguity and edition conflicts', () => {
    for (const [from, to] of [
      ['Summit’s', 'Other’s'],
      ['Contact Summit', 'Contact Other'],
      ['document', 'photo'],
      ['Copyright 2024', 'Copyright 2023'],
      ['Copyright 2024', '© 2024 Other.'],
      ['10/2024', '13/2024'],
      ['support@summitcorp', 'support@other'],
      ['www.summitcorp.test', 'www.summitcorp.test.invalid'],
    ])
      expect(fixture(controlled.map((s) => s.replace(from, to))).issuer).toBeUndefined();
    for (const extra of [
      'Published by Other',
      'Other Corporation',
      'Copyright 2024',
      'Revision 4',
      'desk@competing.test',
    ])
      expect(fixture(controlled, own, [extra]).issuer).toBeUndefined();
    expect(fixture(controlled.slice(7)).issuer).toBeUndefined();
    expect(fixture(controlled, partner).issuer).toBeUndefined();
    expect(fixture(controlled, own, [], ['XT-5']).issuer).toBeUndefined();
    const { document } = fixture(controlled);
    expect(
      pdfPublisherEvidence(
        { ...document, status: 'partially_extracted' },
        'Summit',
        own,
        true,
        true,
        true,
      ),
    ).toEqual([]);
  });
  it('keeps a named issuer distinct from the warranty and sales brand, including split model axes', () => {
    const { issuer, bound } = fixture(sheet, partner, [terms], ['XT', '3 4 5']);
    expect(issuer).toEqual({
      model: 'XT-4',
      publisher: 'Ridge Tools, LLC',
      edition: sheet[4],
      editionLocator: '/pdf/page/2/text/7',
    });
    expect(readPdfEditionIssuer(bound, 'Ridge Tools', partner)).toBeUndefined();
    expect(fixture(sheet, partner, [terms], ['XT', '3 40 5']).issuer).toBeUndefined();
    const wrapped = [
      'Specifications in this datasheet may differ from our products. Ridge Tools, LLC reserves the',
      'right to change the information herein without notice.',
      ...sheet.slice(1),
    ];
    expect(fixture(wrapped, partner, [terms]).issuer?.publisher).toBe('Ridge Tools, LLC');
    expect(fixture(wrapped.slice(1), partner, [terms]).issuer).toBeUndefined();
  });
  it('does not borrow an imprint, product identity, sales label, or copyright from another source', () => {
    for (const cover of [
      [],
      [terms.replace('Summit', 'Other')],
      [terms, 'Please contact your local Other sales representative.'],
      [terms, 'Other Inc.'],
      [terms, sheet[4]],
    ])
      expect(fixture(sheet, partner, cover).issuer).toBeUndefined();
    for (const [from, to] of [
      ['Summit sales', 'Other sales'],
      ['data sheet', 'warranty'],
      ['Ridge Tools, LLC reserves', 'Other, LLC reserves'],
      ['desk@ridgetools', 'desk@summit'],
      ['V4.1', 'Draft'],
    ])
      expect(
        fixture(
          sheet.map((s) => s.replace(from, to)),
          partner,
          [terms],
        ).issuer,
      ).toBeUndefined();
    expect(
      fixture(sheet, 'https://ridgetools.test.invalid/doc.pdf', [terms]).issuer,
    ).toBeUndefined();
  });
  it('replays the proof by content, exact model, page, ordering and document identity', () => {
    const { bound, proof } = fixture(controlled);
    const [subject] = bound.evidence!;
    for (const evidence of [
      [subject, ...proof.slice(1)],
      [subject, ...proof, proof[0]],
      [subject, ...proof.slice().reverse()],
      [{ ...subject, locator: locator(1, 1) }, ...proof],
      [
        subject,
        {
          ...proof[0],
          source_reference: artifactReference('document_extraction', { other: true }),
        },
        ...proof.slice(1),
      ],
      [subject, { ...proof[0], text: 'desk@other.test' }, ...proof.slice(1)],
      [subject, { ...proof[0], locator: proof[1].locator }, ...proof.slice(1)],
      [subject, { ...proof[0], locator: locator(1, 2) }, ...proof.slice(1)],
    ])
      expect(readPdfEditionIssuer({ ...bound, evidence }, 'Summit', own)).toBeUndefined();
    expect(
      readPdfEditionIssuer(
        { ...bound, metadata: { ...bound.metadata, raw_identifier: 'XT-5' } },
        'Summit',
        own,
      ),
    ).toBeUndefined();
  });
});
