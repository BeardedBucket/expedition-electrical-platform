import { fictionalDistribution } from './fixtures/distribution-review.js';
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import {
  artifactDigest,
  artifactReference,
  type DocumentExtractionArtifact,
  type SourceAcquisitionArtifact,
  type SourceCaptureArtifact,
} from '../src/production-contracts.js';
import { prepareProductionIngestReview } from '../src/production-ingest-workflow.js';
import { preparedPublicationEvidence, resolvePublications } from '../src/publication-resolution.js';
import { layoutPdfSource } from './fixtures/layout-pdf.js';

const intake = {
  schema_version: '1.0',
  artifact_kind: 'product_intake',
  id: 'fictional.review',
  manufacturer: 'Summit',
  product_model: 'XT-1',
  official_product_uri: 'https://www.summit.test/product',
} as const;
const imprint = [
  'North Summit Engineering Co., Ltd.',
  'Tel: +1 555 123 4567',
  'Email: info@summit.test',
  'Website: www.summit.test',
];
function pdf(
  pages: string[][],
  path = 'guide-V3.6.pdf',
  revision?: string,
  profile = false,
  preparation_revision = 'engineering-ingestion-contract.v23',
  host = 'www.summit.test',
) {
  const uri = 'https://' + host + '/' + path;
  const capture = {
    artifact_kind: 'source_capture',
    schema_version: '1.0',
    id: 'fixture.capture',
    requested_uri: uri,
    final_uri: uri,
    disposition: 'authoritative',
    content_digest: artifactDigest(pages),
    retrieved_at: '2026-05-01T19:00:00Z',
    retention_status: 'retained',
    ...(revision ? { document_revision: revision } : {}),
    ...(profile ? { source_provenance: { publisher: 'Summit' } } : {}),
  } as SourceCaptureArtifact;
  const base = {
    artifact_kind: 'source_acquisition',
    schema_version: '1.0',
    id: 'fixture.acquisition',
    intake: artifactReference('product_intake', intake),
    seed_capture: artifactReference('source_capture', capture),
    officiality: 'official',
    status: 'acquired',
    candidates: [],
    ...(profile
      ? {
          profile_binding: {
            profile_id: 'fixture.reviewed',
            profile_schema_version: '1.0',
            profile_digest: artifactDigest({ id: 'fixture.reviewed' }),
          },
        }
      : {}),
  };
  const acquisition = {
    ...base,
    deterministic_snapshot: artifactDigest(base),
  } as SourceAcquisitionArtifact;
  const doc = {
    artifact_kind: 'document_extraction',
    schema_version: '1.0',
    id: 'fixture.extraction',
    page_count: pages.length,
    status: 'extracted',
    capability_state: 'automatic_extraction_available',
    remediation_state: 'none_required',
    source_capture: base.seed_capture,
    source_acquisition: artifactReference('source_acquisition', acquisition),
    extractor: 'fixture',
    extractor_version: '1',
    blocks: pages.flatMap((lines, page) =>
      lines.map((content, i) => ({
        kind: 'text_block',
        id: 'line.' + page + '.' + i,
        content,
        locator: {
          kind: 'pdf',
          page: page + 1,
          ordinal: i + 1,
          path: '/pdf/page/' + (page + 1) + '/text/' + (i + 1),
        },
      })),
    ),
  } as DocumentExtractionArtifact;
  return resolvePublications({
    preparation_revision,
    captures: [capture],
    source_acquisitions: [acquisition],
    document_extractions: [doc],
    intake,
  })[0]!;
}
describe('one publication decision per capture, independently of model ratings', () => {
  it('keeps a corroborated document imprint when a printed edition is absent', () => {
    const cover = [
      'www.summit.test',
      'info@summit.test',
      '©2026 Summit, All rights reserved.',
      'XT-1',
    ];
    const resolve = (text: string[]) =>
      pdf([text], 'document.pdf', undefined, false, 'engineering-ingestion-contract.v24');
    expect(resolve(cover)).toMatchObject({
      issuer: 'Summit',
      publisher: 'Summit',
      publication_authority: { basis: 'printed_issuer', edition: 'absent' },
    });
    expect(resolve(cover.slice(2)).publisher).toBeUndefined();
    expect(resolve(['XT-1', 'Published by Summit']).publisher).toBeUndefined();
  });
  it('separates a manual edition from a positively titled companion cover', () => {
    const cover = ['VERSION A7', 'March 3, 2025', 'Summit', 'XT-1', 'USER MANUAL'];
    const control = [
      'Summit reserves the right to change the information in the user manual without notice.',
      'Summit Systems User Manual © 2025 Summit. All rights reserved.',
    ];
    const other = ['VERSION A7', 'March 2, 2025', 'XT-1', 'QUICK GUIDE'];
    const resolve = (pages: string[][]) =>
      pdf(pages, 'manual.pdf', undefined, false, 'engineering-ingestion-contract.v24');
    const issued = resolve([cover, control, other]);
    expect(issued).toMatchObject({ edition: 'VERSION A7 March 3, 2025', publisher: 'Summit' });
    expect(
      issued.evidence.filter((w) => w.role === 'companion_edition').map((w) => w.text),
    ).toEqual([other[0], other[1], other[3]]);
    expect(resolve([cover, control, other.slice(0, 3)]).publication_authority?.edition).toBe(
      'conflict',
    );
    expect(
      resolve([cover, control, ['VERSION A8', 'March 4, 2025', 'USER MANUAL']]).publisher,
    ).toBeUndefined();
    expect(resolve([cover, [control[1]!], other]).issuer).toBeUndefined();
  });
  it('requires the exact subject, dated title, named product responsibility and issuer contacts in each branded document', () => {
    const title = 'Summit XT-1 DATA SHEET, REVISION 1.7 | 2024';
    const sheet = [
      'XT-1',
      title,
      'Copyright © 2024 Alpine LLC. All rights reserved. Changes to the information appear in revised editions of this document.',
      'Alpine may modify the products described in this document without notice.',
      'https://alpinellc.test',
      'help@alpinellc.test',
    ];
    const resolve = (lines: string[]) =>
      pdf(
        [lines],
        'sheet.pdf',
        undefined,
        false,
        'engineering-ingestion-contract.v24',
        'alpinellc.test',
      );
    expect(resolve(sheet)).toMatchObject({
      publisher: 'Alpine LLC',
      issuer: 'Alpine LLC',
      edition: title,
      distribution: 'submitted_source',
    });
    for (const [from, to] of [
      ['Alpine may', 'Another may'],
      ['2024 Alpine', '2023 Alpine'],
      ['Summit XT-1', 'Summit XT-12'],
      ['help@', 'help@another.'],
    ] as const)
      expect(resolve(sheet.map((t) => t.replace(from, to))).publisher).toBeUndefined();
    expect(resolve(sheet.slice(1)).publisher).toBeUndefined();
    expect(resolve([...sheet, 'Issued by Other']).publication_authority?.basis).toBe('conflict');
  });
  const controlled = [
    'XT-1',
    'support@summit.test',
    'Warranty',
    'Three year warranty period.',
    'Contact Summit or your authorized',
    'dealer for full terms.',
    'Under Summit’s policy of continuous improvement, specifications are subject to change without notice. Information in this',
    'document has been checked for accuracy.',
    'Control No. TX-023 Revision 9-B. 10/2024',
    'Copyright 2024',
    'www.summit.test',
  ];
  it('projects the same ratings from ordinary PDF preparation while explicit historical replay retains its limits', async () => {
    const prepare = async (publicationLines: readonly string[], historical = false) => {
      const uri = 'https://www.summit.test/guide.pdf';
      const source = {
        ...layoutPdfSource({ publicationLines }),
        requested_uri: uri,
        final_uri: uri,
      };
      const p = await prepareProductionIngestReview({
        intake: { ...intake, product_model: 'EX-42', official_product_uri: uri },
        preparation_revision: historical ? 'engineering-ingestion-contract.v22' : undefined,
        adapter: {
          async capture() {
            return { status: 'success', issues: [], source };
          },
        },
      });
      if (p.status !== 'review_ready') throw Error('The synthetic rating table did not prepare');
      return p;
    };
    // Built-in PDF Helvetica uses an ASCII apostrophe in this fixture.
    const original = controlled.slice(1).map((line) => line.replace('’', "'"));
    const equivalent = original.map((text) =>
      text
        .replace('full terms', 'full warranty terms')
        .replace('checked for accuracy', 'reviewed for accuracy'),
    );
    const baseline = await prepare(original);
    const current = await prepare(equivalent);
    expect(current.bridge.projected_proposal_ids).toHaveLength(3);
    expect(current.bridge.facts.map((f) => [f.field, f.raw_value]).sort()).toEqual(
      baseline.bridge.facts.map((f) => [f.field, f.raw_value]).sort(),
    );
    expect(preparedPublicationEvidence(current)[0]).toMatchObject({
      edition: controlled[8],
      issuer: 'Summit',
      review_evidence: { eligibility: 'supported' },
    });
    const historical = await prepare(equivalent, true);
    expect(historical.bridge.projected_proposal_ids).toEqual([]);
    expect(preparedPublicationEvidence(historical)[0]?.review_evidence).toBeUndefined();
    const conflicting = await prepare([...equivalent, 'Issued by Other']);
    expect(conflicting.bridge.projected_proposal_ids).toEqual([]);
    expect(preparedPublicationEvidence(conflicting)[0]?.review_evidence?.eligibility).toBe(
      'conflict',
    );
  });
  it.each([
    ['full terms', 'reviewed for accuracy'],
    ['full warranty terms', 'checked for accuracy'],
    ['full warranty terms', 'reviewed for accuracy'],
    ['complete warranty terms', 'reviewed for accuracy'],
  ])(
    'preserves the literal controlled warranty and editorial statements for %s / %s',
    (warranty, accuracy) => {
      const lines = controlled.map((text) =>
        text.replace('full terms', warranty).replace('checked for accuracy', accuracy),
      );
      const row = pdf([lines], 'sheet.pdf');
      expect(row).toMatchObject({
        issuer: 'Summit',
        publisher: 'Summit',
        edition: controlled[8],
        controlled_page: 1,
        distribution: 'submitted_source',
        review_evidence: { eligibility: 'supported' },
      });
      expect(row.distributor).toBeUndefined();
      expect(row.evidence.filter((w) => w.role === 'imprint').map((w) => w.text)).toEqual(
        lines.slice(1),
      );
      expect(row.evidence).toContainEqual({
        role: 'imprint',
        locator: '/pdf/page/1/text/6',
        text: lines[5],
      });
      expect(row.evidence).toContainEqual({
        role: 'imprint',
        locator: '/pdf/page/1/text/8',
        text: lines[7],
      });
      const archived = pdf(
        [lines],
        'sheet.pdf',
        undefined,
        false,
        'engineering-ingestion-contract.v22',
      );
      expect(archived.publisher).toBeUndefined();
      expect(archived.review_evidence).toBeUndefined();
      const changed = lines.map((text) => text.replace('9-B', '9-C'));
      const next = pdf([changed], 'sheet.pdf');
      expect(next.edition).toBe(changed[8]);
      expect(next.capture_digest).not.toBe(row.capture_digest);
      expect(pdf([changed], 'sheet.pdf', row.edition).review_evidence?.eligibility).toBe(
        'conflict',
      );
    },
  );
  it('keeps different owners, conflicting editions and changed statements out of publication reuse', () => {
    const lines = controlled.map((text) =>
      text
        .replace('full terms', 'full warranty terms')
        .replace('checked for accuracy', 'reviewed for accuracy'),
    );
    for (const pages of [
      ...[
        'Published by Other',
        'Issuer: Other',
        'Revision 10',
        'Version number: V9.0',
        'Contact Other or your authorized distributor for full warranty terms.',
      ].map((line) => [[line], lines]),
      ...[
        ['Contact Summit', 'Contact Other'],
        ['Summit’s policy', 'Rival’s policy'],
        ['been reviewed', 'not been reviewed'],
        ['document has', 'illustration has'],
        ['full warranty terms', 'unrelated warranty terms'],
        ['Copyright 2024', 'Copyright 2023'],
        ['support@summit', 'support@other'],
      ].map(([from, to]) => [lines.map((line) => line.replace(from, to))]),
      [lines.slice(0, 5), lines.slice(5)],
    ]) {
      const row = pdf(pages, 'sheet.pdf', undefined, true);
      expect(row.publisher).toBeUndefined();
      expect(row.review_evidence?.eligibility).toBe('conflict');
      expect(row.distributor).toBe('Summit');
    }
  });
  it('shows exact model, referred publications and competing contact roles without issuing or distributing a document', () => {
    const row = pdf([
      [
        'XT-1 XT-2',
        'QA-103 REV F',
        'Delta Ltd.',
        'Email: desk@summit.test',
        '© 2025 Other. Trademarks belong to Delta and',
        'its affiliates.',
        'For warranty information consult the separate',
        'Warranty policy.',
      ],
    ]);
    expect(row).toMatchObject({
      distribution: 'submitted_source',
      review_evidence: { eligibility: 'needs_distribution' },
    });
    expect(row.publisher).toBeUndefined();
    expect(row.issuer).toBeUndefined();
    expect(row.distributor).toBeUndefined();
    expect(row.evidence.map((w) => w.role)).toEqual([
      'printed_model',
      'edition',
      'contact',
      'contact_email',
      'copyright',
      'copyright_continuation',
      'reference_to_other_publication',
      'reference_to_other_publication',
    ]);
    expect(pdf([['XT-10', 'QA-103 REV F']]).evidence.map((w) => w.role)).not.toContain(
      'printed_model',
    );
  });
  it.each(['Publisher: Summit', 'Issued by Summit', 'This document was published by Summit'])(
    'binds equivalent direct declarations with a controlled revision: %s',
    (declaration) => {
      const row = pdf([['XT-1', 'AB-123 REV C', declaration]]);
      expect(row).toMatchObject({
        publisher: 'Summit',
        issuer: 'Summit',
        edition: 'AB-123 REV C',
        distribution: 'submitted_source',
        publisher_locator: '/pdf/page/1/text/3',
      });
      const changed = pdf([['XT-1', 'AB-123 REV D', declaration]]);
      expect(changed.edition).toBe('AB-123 REV D');
      expect(changed.content_digest).not.toBe(row.content_digest);
      expect(
        pdf([['XT-1', 'AB-123 REV D', declaration]], 'guide.pdf', 'AB-123 REV C').publisher,
      ).toBeUndefined();
      for (const extra of ['Issued by Other', 'AB-123 REV D'])
        expect(pdf([['XT-1', 'AB-123 REV C', declaration, extra]]).publisher).toBeUndefined();
    },
  );
  it('distinguishes reviewed distribution from a submitted seed, brand and copyright', () => {
    const text = [
      ['File Name: XT', '2026-05-02', 'Summit', '© 2026 Alpine', 'https://www.summit.test/terms'],
    ];
    const bare = pdf(text, 'XT.pdf');
    expect(bare.publisher).toBeUndefined();
    expect(bare.edition).toBe('File Name: XT 2026-05-02');
    expect(bare.evidence.map((w) => w.role)).toContain('copyright');
    const reviewed = pdf(text, 'XT.pdf', undefined, true);
    expect(reviewed).toMatchObject({ distribution: 'reviewed_profile', publisher: 'Summit' });
    expect(reviewed.issuer).toBeUndefined();
    expect(
      pdf([text[0].concat('Issued by Other')], 'XT.pdf', undefined, true).publisher,
    ).toBeUndefined();
    expect(pdf(text, 'sibling.pdf', undefined, true).publisher).toBeUndefined();
  });
  it('binds a manual closing version after a general notice independently of an annex model', () => {
    const cover = ['User Manual', 'Model', 'XT-1/XT-2'];
    const annex = ['Model: XT-2', 'Any changes without prior notice!', 'Version number: V3.6'];
    for (const version of ['Version number: V3.6', 'Manual version No. 3.6']) {
      const row = pdf([cover, [...annex.slice(0, -1), version], imprint]);
      expect(row).toMatchObject({
        edition: version,
        publisher: imprint[0],
        publisher_locator: '/pdf/page/3/text/1',
      });
    }
    for (const pages of [
      [cover, [annex[0], annex[2]], imprint],
      [['User Manual', 'Model', 'XT-2'], annex, imprint],
      [cover, annex.concat('Model: XT-2'), imprint],
      [cover, annex, ['Other Engineering Co., Ltd.', ...imprint.slice(1)]],
    ])
      expect(pdf(pages).publisher).toBeUndefined();
    expect(pdf([cover, annex, imprint], 'guide-V3.7.pdf').publisher).toBeUndefined();
  });
  it('requires consistent dated version footers on every page', () => {
    const footer = ['Updated 04/05/2026 5:40 PM', 'Version 3.0'];
    expect(
      pdf([
        ['XT-1', ...footer],
        ['Specifications', ...footer],
      ]).edition,
    ).toBe(footer.join(' '));
    expect(
      pdf([
        ['XT-1', ...footer],
        ['Specifications', footer[0], 'Version 3.1'],
      ]).issue,
    ).toContain('Competing');
    expect(pdf([['XT-1', ...footer], ['Specifications']]).edition).toBeUndefined();
  });
  it('prepares unrelated batch children without inheriting a foreign reviewed distribution profile', async () => {
    const text = '<html><body><h1>XT-1</h1><p>DC output voltage: 24 VDC</p></body></html>';
    const bytes = new TextEncoder().encode(text);
    const hash = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
    const run = (manufacturer: string, domain = 'www.summit.test', historical = false) =>
      prepareProductionIngestReview({
        intake,
        preparation_revision: historical ? 'engineering-ingestion-contract.v21' : undefined,
        profile: fictionalDistribution({
          id: 'test.profile',
          schema_version: '1.2',
          profile_status: 'reviewed',
          manufacturer,
          publisher: manufacturer,
          official_domains: [domain],
          strategies: [],
          provenance: { source_artifact: 'test', observed_source_content_hash: hash },
        }),
        adapter: {
          async capture({ uri }) {
            return {
              status: 'success',
              issues: [],
              source: {
                requested_uri: uri,
                final_uri: uri,
                retrieved_at: '2026-05-01T19:00:00Z',
                media_type: 'text/html',
                response_status: 200,
                body: { bytes, text },
                content_hash: hash,
              },
            };
          },
        },
      });
    const other = await run('Other');
    expect(other.status).toBe('review_ready');
    expect(other.acquisition.artifact?.profile_binding).toBeUndefined();
    const row = preparedPublicationEvidence(other)[0];
    expect(row?.distribution).toBe('submitted_source');
    expect(row?.publisher).toBeUndefined();
    expect(preparedPublicationEvidence(await run('Summit'))[0]?.distribution).toBe(
      'reviewed_profile',
    );
    expect((await run('Summit', 'outside.test')).status).toBe('preparation_failed');
    expect(
      (await run('Other', 'www.summit.test', true)).acquisition.artifact?.profile_binding,
    ).toBeDefined();
  });
  it('records a model-bound site display label separately from the issuer, rejects other SKUs and preserves older snapshots', async () => {
    const uri = intake.official_product_uri;
    const site = 'Summit Products';
    const prepare = async (sku: string, brand = site, historical = false, variant = {}) => {
      const group = {
        '@context': 'https://schema.org',
        '@type': 'ProductGroup',
        name: 'XT-1',
        url: uri,
        brand: { '@type': 'Brand', name: brand },
        hasVariant: [{ '@type': 'Product', sku, ...variant }],
      };
      const html =
        '<html><head><meta property="og:site_name" content="' +
        site +
        '"><meta property="og:url" content="' +
        uri +
        '"><script type="application/ld+json">' +
        JSON.stringify(group) +
        '</script></head><body><main><h1>XT-1</h1><p>DC output voltage: 24 VDC</p></main></body></html>';
      const bytes = new TextEncoder().encode(html);
      const source = {
        requested_uri: uri,
        final_uri: uri,
        retrieved_at: '2026-05-01T19:00:00Z',
        media_type: 'text/html',
        response_status: 200,
        body: { bytes, text: html },
        content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
      };
      const p = await prepareProductionIngestReview({
        intake,
        preparation_revision: historical ? 'engineering-ingestion-contract.v21' : undefined,
        adapter: {
          async capture() {
            return { status: 'success', issues: [], source };
          },
        },
      });
      if (p.status !== 'review_ready') throw Error('test page did not prepare');
      return p;
    };
    const good = await prepare('XT-1');
    expect(good.preparation_revision).toBe('engineering-ingestion-contract.v24');
    const rows = preparedPublicationEvidence(good);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      publisher: site,
      basis: 'source_declared_site_name',
      distribution: 'submitted_source',
    });
    expect(rows[0]?.issuer).toBeUndefined();
    expect(rows[0]?.evidence.map((w) => w.role)).toContain('sku');
    for (const wrong of [
      await prepare('XT-2'),
      await prepare('XT-1', 'Other'),
      await prepare('XT-1', site, false, { mpn: 'XT-2' }),
      await prepare('XT-1', site, false, { url: uri + '/other' }),
    ]) {
      expect(preparedPublicationEvidence(wrong)[0]?.publisher).toBeUndefined();
      expect(wrong.bridge.projected_proposal_ids).toHaveLength(0);
    }
    const legacy = await prepare('XT-1', site, true);
    expect(legacy.bridge.publications).toBeUndefined();
    expect(legacy.captures[0]?.source_provenance?.publisher_observation).not.toHaveProperty(
      'product_binding',
    );
    expect(preparedPublicationEvidence(legacy)[0]?.publisher).toBeUndefined();
  });
});
