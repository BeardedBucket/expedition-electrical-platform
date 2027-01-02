import { fictionalDistribution } from './fixtures/distribution-review.js';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { layoutPdfSource } from './fixtures/layout-pdf.js';
import { prepareProductionIngestReview } from '../src/production-ingest-workflow.js';
import {
  buildProposedManufacturerAcquisitionProfile,
  validateManufacturerAcquisitionProfile,
  type ManufacturerAcquisitionProfile,
} from '../src/manufacturer-acquisition.js';
import {
  preparedPublicationEvidence,
  publicationRestrictionFor,
  PUBLICATION_AUTHORITY,
  PUBLICATION_REVIEW,
} from '../src/publication-resolution.js';

const uri = 'https://www.summit.test/guide.pdf';
const intake = {
  schema_version: '1.0',
  artifact_kind: 'product_intake',
  id: 'intake.publication',
  manufacturer: 'Summit',
  product_model: 'EX-42',
  official_product_uri: uri,
} as const;
// A reviewed distribution mandate contains no product answers, selectors
// or mapping logic. The original domain-review observation is independent
// from each edition subsequently acquired under the reviewed scope.
const profile: ManufacturerAcquisitionProfile = fictionalDistribution({
  id: 'test.profile',
  schema_version: '1.2',
  profile_status: 'reviewed',
  manufacturer: 'Summit',
  publisher: 'Summit',
  official_domains: ['www.summit.test'],
  strategies: [],
  provenance: { source_artifact: 'test', observed_source_content_hash: 'sha256:' + 'a'.repeat(64) },
});
const imprint = [
  'support@summit.test',
  'Warranty',
  'Three year warranty period.',
  'Contact Summit or your authorized',
  'dealer for full warranty terms.',
  "Under Summit's policy of continuous improvement, specifications are subject to change without notice. Information in this",
  'document has been reviewed for accuracy.',
  'Control No. TX-023 Revision 9-B. 10/2024',
  'Copyright 2024',
  'www.summit.test',
];
const edition = imprint[7];
async function prepare(
  publicationLines: readonly string[],
  options: {
    historical?: boolean;
    profiles?: readonly ManufacturerAcquisitionProfile[];
    missingIdentity?: boolean;
    redirected?: boolean;
  } = {},
) {
  const source = {
    ...layoutPdfSource({ publicationLines, missingIdentity: options.missingIdentity }),
    requested_uri: uri,
    final_uri: uri,
    ...(options.redirected
      ? {
          redirect_chain: [
            {
              requested_uri: uri,
              response_status: 302,
              location: 'https://outside.test/file',
              destination_uri: 'https://outside.test/file',
            },
            {
              requested_uri: 'https://outside.test/file',
              response_status: 302,
              location: uri,
              destination_uri: uri,
            },
          ],
        }
      : {}),
  };
  const p = await prepareProductionIngestReview({
    intake,
    profiles: options.profiles ?? [profile],
    preparation_revision: options.historical ? PUBLICATION_REVIEW : undefined,
    adapter: {
      async capture() {
        return { status: 'success', issues: [], source };
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Fictional publication failed to prepare');
  const row = preparedPublicationEvidence(p)[0]!;
  return {
    p,
    row,
    bytes: source.body.bytes.byteLength,
    counts: [p.qualified_facts.length, p.proposals.length, p.bridge.projected_proposal_ids.length],
    projected: p.bridge.facts.map((f) => [f.field, f.raw_value]).sort(),
  };
}

describe('publication distribution and editorial authority through ordinary acquisition', () => {
  it.each([
    [
      'baseline',
      imprint,
      3,
      1880,
      '49be7f9a0aefa420a4720f811d528babf4fe8054f336805c77eb0791fd4386ac',
    ],
    [
      'spelling',
      imprint.map((s) => s.replace('authorized', 'authorised')),
      0,
      1880,
      '21696ab33b862bee54721525c8a8a272795ad47d2814d402983858891231880d',
    ],
    [
      'no warranty',
      [imprint[0], ...imprint.slice(5)],
      0,
      1625,
      '4c44e71018edcfe1db6b1e4c55beffb714bd06bf5f0249ad8314d887089bd83f',
    ],
    [
      'matching attribution',
      [...imprint, 'Published by Summit'],
      0,
      1938,
      '6fd6f1d9d6a2e603cf4c941ef5c0fef0a394b59d2fb623824a98aaaba20d11ae',
    ],
  ] as const)(
    'retains historical %s and projects the same facts on identical bytes',
    async (_, lines, count, bytes, hash) => {
      const before = await prepare(lines, { historical: true });
      const after = await prepare(lines);
      expect(before.bytes).toBe(bytes);
      expect(before.row.content_digest).toBe('sha256:' + hash);
      expect(after.row.content_digest).toBe(before.row.content_digest);
      expect(before.counts).toEqual([3, 3, count]);
      expect(before.row.review_evidence?.eligibility).toBe(count ? 'supported' : 'conflict');
      expect(before.row.publication_authority).toBeUndefined();
      expect(after.p.preparation_revision).toBe(PUBLICATION_AUTHORITY);
      expect(after.counts).toEqual([3, 3, 3]);
      expect(after.projected).toEqual((await prepare(imprint)).projected);
      expect(after.row).toMatchObject({
        issuer: 'Summit',
        edition,
        distribution: 'reviewed_profile',
        publication_authority: {
          basis: 'reviewed_distribution',
          editorial: 'supported',
          edition: 'supported',
        },
        review_evidence: { eligibility: 'supported' },
      });
    },
  );
  it('requires no ancillary assertions, preserves unsupported wording and separates distributor, issuer and ownership', async () => {
    const distributor = fictionalDistribution({ ...profile, publisher: 'Authorized Press' });
    for (const lines of [
      [edition],
      [edition, 'Copyright 2024 Third Party', 'Warranty service at www.example.test'],
      [edition, 'Published for Summit'],
    ]) {
      const { row, counts } = await prepare(lines, { profiles: [distributor] });
      expect(row).toMatchObject({
        distributor: 'Authorized Press',
        distribution: 'reviewed_profile',
        publication_authority: { basis: 'reviewed_distribution' },
      });
      expect(row.issuer).toBeUndefined();
      expect(row.publication_authority?.editorial).toBe(
        lines.includes('Published for Summit') ? 'uninterpreted' : 'absent',
      );
      expect(counts).toEqual([3, 3, 3]);
    }
    const distinct = await prepare([edition, 'Published by Summit'], { profiles: [distributor] });
    expect(distinct.row).toMatchObject({ issuer: 'Summit', distributor: 'Authorized Press' });
    expect(distinct.counts).toEqual([3, 3, 3]);
    const sibling = await prepare([edition], { missingIdentity: true });
    expect(sibling.counts).toEqual([0, 0, 0]);
  });
  it('binds provenance and content, invalidates withdrawn and ambiguous scopes and rejects unreviewed detours', async () => {
    expect(
      buildProposedManufacturerAcquisitionProfile({ ...profile, profile_status: 'proposed' }).ok,
    ).toBe(true);
    expect(validateManufacturerAcquisitionProfile(profile).ok).toBe(true);
    expect(validateManufacturerAcquisitionProfile({ ...profile, provenance: {} }).ok).toBe(false);
    const original = await prepare([edition]);
    const next = await prepare([edition.replace('9-B', '9-C')]);
    expect(next.row.edition).not.toBe(original.row.edition);
    expect(next.row.content_digest).not.toBe(original.row.content_digest);
    const amended = await prepare([edition], {
      profiles: [{ ...profile, provenance: { ...profile.provenance, source_artifact: 'renewed' } }],
    });
    expect(amended.row.distribution).toBe('submitted_source');
    expect(amended.row.content_digest).toBe(original.row.content_digest);
    expect(amended.row.capture_digest).not.toBe(original.row.capture_digest);
    for (const result of [
      await prepare([edition], { profiles: [] }),
      await prepare([edition], {
        profiles: [
          {
            ...profile,
            provenance: {
              source_artifact: 'test',
              observed_source_content_hash: 'sha256:' + 'a'.repeat(64),
            },
          },
        ],
      }),
      await prepare([edition], {
        profiles: [
          {
            ...profile,
            provenance: {
              ...profile.provenance,
              observed_source_content_hash: 'sha256:' + 'b'.repeat(64),
            },
          },
        ],
      }),
      await prepare([edition], {
        profiles: [{ ...profile, allowed_document_domains: ['different.test'] }],
      }),
      await prepare([edition], {
        profiles: [
          {
            ...profile,
            provenance: {
              ...profile.provenance,
              observed_source_content_hash: 'sha256:' + '0'.repeat(64),
            },
          },
        ],
      }),
      await prepare([edition], { profiles: [{ ...profile, profile_status: 'proposed' }] }),
      await prepare([edition], { profiles: [profile, { ...profile, id: 'conflicting.profile' }] }),
      await prepare([edition], { profiles: [{ ...profile, manufacturer: 'Other' }] }),
      await prepare([edition], { redirected: true }),
    ]) {
      expect(result.row.distribution).toBe('submitted_source');
      expect(result.row.issuer).toBeUndefined();
      expect(result.row.publisher).toBeUndefined();
      expect(result.row.publication_authority?.basis).toBe('unresolved');
      expect(result.counts).toEqual([3, 3, 0]);
    }
  });
  it('separates contradiction from absent proof and refuses competing editions even under reviewed distribution', async () => {
    for (const lines of [
      ['Published by Other'],
      ['Published by Summit', 'Issued by Other'],
      ['QA-009 REV H'],
    ]) {
      const { row, counts } = await prepare([...imprint, ...lines]);
      expect(counts).toEqual([3, 3, 0]);
      expect(row).toMatchObject({
        distribution: 'reviewed_profile',
        publication_authority: { basis: 'conflict' },
        review_evidence: { eligibility: 'conflict' },
      });
      expect(row.evidence.some((e) => e.text === lines.at(-1))).toBe(true);
    }
  });
  it('retains technical limitations inside HTML administration separately from distribution', async () => {
    const text =
      '<html><body><main><h1>EX-42</h1><p>DC output voltage: 24 VDC</p><h2>Warranty</h2><p>Do not operate above 16 V.</p></main></body></html>';
    const bytes = new TextEncoder().encode(text);
    const htmlUri = 'https://www.summit.test/product';
    const p = await prepareProductionIngestReview({
      intake: { ...intake, official_product_uri: htmlUri },
      profile,
      adapter: {
        async capture() {
          return {
            status: 'success',
            issues: [],
            source: {
              requested_uri: htmlUri,
              final_uri: htmlUri,
              media_type: 'text/html',
              retrieved_at: '2026-10-07T00:00:00.000Z',
              response_status: 200,
              body: { bytes, text },
              content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
            },
          };
        },
      },
    });
    expect(preparedPublicationEvidence(p)[0]?.publication_authority).toMatchObject({
      basis: 'reviewed_distribution',
      technical_restrictions: [{ limit: 'above 16 V', text: 'Do not operate above 16 V.' }],
    });
  });
  it('keeps restrictions local to the applicable quantity even inside administrative prose', async () => {
    const directive = 'Do not operate above 16 V.';
    const { p, row, counts } = await prepare([
      ...imprint.slice(0, 4),
      directive,
      ...imprint.slice(4),
    ]);
    expect(counts).toEqual([3, 3, 2]);
    expect(row.review_evidence?.eligibility).toBe('supported');
    const affected = p.qualified_facts.filter((f) => publicationRestrictionFor(f, row).length);
    expect(affected.map((f) => f.metadata.source_wording).join(' ')).toMatch(/voltage/i);
    expect(row.publication_authority?.technical_restrictions).toEqual([
      {
        role: 'technical_restriction',
        text: directive,
        limit: 'above 16 V',
        locator: expect.stringContaining('/pdf/page/1/text/'),
      },
    ]);
    const split = await prepare([...imprint, 'Do not operate above', '16 V.']);
    expect(split.counts).toEqual([3, 3, 2]);
    expect(split.row.publication_authority?.technical_restrictions[0]?.continuation?.text).toBe(
      '16 V.',
    );
    expect((await prepare([...imprint, 'Do not exceed output voltage of 16 V.'])).counts).toEqual([
      3, 3, 2,
    ]);
    for (const unrelated of [
      'Model EX-99 only: ' + directive,
      'Do not exceed input voltage of 16 V.',
      'The array voltage must not exceed the maximum controller input voltage.',
      'Extension lead (must match the system current) supports equipment up to 30 V.',
      'Do not install equipment inside an enclosure during operation.',
    ])
      expect((await prepare([...imprint, unrelated])).counts).toEqual([3, 3, 3]);
  });
});
