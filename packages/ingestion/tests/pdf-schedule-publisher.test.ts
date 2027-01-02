import { describe, expect, it } from 'vitest';
import {
  pdfPublisherEvidence,
  readPdfPublisherEvidence,
  PDF_SCHEDULE_PUBLISHER,
} from '../src/pdf-publisher-evidence.js';
import {
  artifactReference,
  type DocumentExtractionArtifact,
  type QualifiedFactArtifact,
} from '../src/production-contracts.js';

const official = 'https://www.summit.test/guide.pdf';
const hosting = 'https://assets.example.test/guide.pdf';
const imprint = [
  'NORTH SUMMIT ENGINEERING CO., LTD.',
  'Tel: +1 555 123 4567',
  'Email: info@summit.test',
  'Website: www.summit.test',
];
const rights = [
  '© 2024 Summit Cells Company, LLC. All rights reserved.',
  'Terms apply. Summit Cells Company reserves the right to make adjustments to this publication.',
  '555.123.4567 / summitcells.test',
];
function extract(
  lines: string[],
  uri = official,
  brand = 'Summit',
  enabled = true,
  pageCount = 2,
  page = 2,
) {
  const document = {
    artifact_kind: 'document_extraction',
    schema_version: '1.0',
    id: 'fixture',
    source_capture: artifactReference('source_capture', {}),
    source_acquisition: artifactReference('source_acquisition', {}),
    page_count: pageCount,
    status: 'extracted',
    capability_state: 'automatic_extraction_available',
    remediation_state: 'none_required',
    extractor: 'fixture',
    extractor_version: '1',
    blocks: lines.map((content, i) => ({
      kind: 'text_block',
      id: 'line.' + i,
      content,
      locator: { kind: 'pdf', page, ordinal: i + 1, path: '/page/' + page + '/text/' + (i + 1) },
    })),
  } as DocumentExtractionArtifact;
  const evidence = pdfPublisherEvidence(document, brand, uri, true, enabled);
  const fact = {
    document_extraction: artifactReference('document_extraction', document),
    evidence,
  } as QualifiedFactArtifact;
  return { fact, evidence, issuer: readPdfPublisherEvidence(fact, brand, uri) };
}

describe('issuer scoped to a PDF schedule', () => {
  it('rechecks a bounded cover contact and full issuer across all three domains', () => {
    const brand = 'Hill Instruments',
      site = 'https://www.hillinstruments.test/guide.pdf';
    const stack = [
      'www.hillinstruments.test',
      '234 Industrial Road',
      'Little Town, ME 12345',
      '555-222-3333',
      'sales@hillinstruments.test',
      '©2023 Hill Instruments, All rights reserved.',
    ];
    const read = (lines = stack, uri = site, issuer = brand) =>
      extract(lines, uri, issuer, true, 3, 1);
    const { issuer, fact } = read();
    expect(issuer).toBe(brand);
    expect(
      read([...stack, 'Connector® is a registered trademark of Socket Supply, Inc.']).issuer,
    ).toBe(brand);
    expect(read([...stack, 'Co-published with Socket Supply, Inc.']).issuer).toBeUndefined();
    expect(readPdfPublisherEvidence(fact, brand, hosting)).toBeUndefined();
    expect(extract(stack, site, brand).issuer).toBeUndefined();
    expect(read(stack, site, 'Hill')).toMatchObject({ issuer: undefined });
    expect(read(stack, hosting).issuer).toBeUndefined();
    for (const lines of [
      ['Results', ...stack],
      [...stack, 'Copyright 2010 Other'],
      stack.map((s, i) => (i === 4 ? 'user@other.test' : s)),
      stack.map((s, i) => (i === 1 ? 'Photograph 123' : s)),
      stack.map((s, i) => (i === 5 ? '©2023 Hill Instruments, drawing only.' : s)),
      stack.map((s, i) => (i === 0 ? 'www.other.test' : s)),
    ])
      expect(read(lines).issuer).toBeUndefined();
  });
  it('requires agreement of the terminal legal imprint, brand, website, email and source', () => {
    const proof = extract(imprint);
    expect(proof.issuer).toBe(imprint[0]);
    expect(proof.evidence.map((e) => e.note)).toEqual(Array(3).fill(PDF_SCHEDULE_PUBLISHER));
    expect(extract(imprint, official, 'Summit', false).issuer).toBeUndefined();
    expect(extract(imprint, official, 'Sum').issuer).toBeUndefined();
    expect(extract(imprint, hosting).issuer).toBeUndefined();
    expect(extract(imprint, official, 'Summit', true, 3).issuer).toBeUndefined();
    for (const lines of [
      ['Dealer', ...imprint],
      ['NORTH SUMMITPLUS ENGINEERING CO., LTD.', ...imprint.slice(1)],
      [...imprint.slice(0, 2), 'E-mail: help@foreign.test', imprint[3]],
      [...imprint.slice(0, 3), 'Website: www.summit.test.invalid'],
      [...imprint, 'Another Ltd.'],
    ])
      expect(extract(lines).issuer).toBeUndefined();
  });
  it('distinguishes control over this publication from an unrelated copyright or domain', () => {
    expect(extract(rights, hosting).issuer).toBe('Summit Cells Company, LLC');
    expect(extract(rights, hosting, 'Summit', false).issuer).toBeUndefined();
    for (const lines of [
      [...rights, 'Copyright 2025 Other'],
      [...rights, 'Another LLC'],
      [rights[0], rights[1].replace('publication', 'drawing'), rights[2]],
      [rights[0], rights[1].replace('Summit', 'Other Summit'), rights[2]],
      [rights[0], rights[1], rights[2].replace('summitcells', 'summit')],
    ])
      expect(extract(lines, hosting).issuer).toBeUndefined();
  });
  it('checks the stored declaration, source reference and locators again on replay', () => {
    const { fact, evidence } = extract(imprint);
    for (const replacement of [
      { source_reference: artifactReference('document_extraction', { other: true }) },
      { locator: evidence[0].locator },
      { text: 'Website: www.foreign.test' },
      { locator: { ...evidence[2].locator!, page: 1 } },
    ])
      expect(
        readPdfPublisherEvidence(
          { ...fact, evidence: [evidence[0], evidence[1], { ...evidence[2], ...replacement }] },
          'Summit',
          official,
        ),
      ).toBeUndefined();
  });
});
