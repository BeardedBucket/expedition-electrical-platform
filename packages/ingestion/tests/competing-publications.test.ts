import { createHash } from 'node:crypto';
import { it, expect } from 'vitest';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import { currentPublicationMandate } from '../src/source-acquisition.js';
import { prepareProductionIngestReview } from '../src/index.js';
import { preparedPublicationEvidence } from '../src/publication-resolution.js';
import { fictionalDistribution } from './fixtures/distribution-review.js';
const domain = 'summit.test';
const profile = fictionalDistribution({
  id: 'fixture.domain',
  schema_version: '1.2',
  profile_status: 'reviewed',
  manufacturer: 'Summit',
  publisher: 'Summit',
  official_domains: [domain],
  allowed_document_domains: ['docs.summit.test'],
  strategies: [],
  provenance: {
    source_artifact: 'domain register',
    observed_source_content_hash: 'sha256:' + 'b'.repeat(64),
  },
});
const org = (name: string) => ({ '@type': 'Organization', name, url: 'https://summit.test/' });
const outside = org('Other Press'),
  issuer = org('Summit');
async function prepare(scripts: unknown[], catalog = false, model = 'EX-1', host = domain) {
  const uri = 'https://' + domain + '/specification';
  const bytes = new TextEncoder().encode(
    '<!doctype html><html><head>' +
      scripts
        .map(
          (data) =>
            '<script type="application/ld+json">' +
            (typeof data === 'string' ? data : JSON.stringify(data)) +
            '</script>',
        )
        .join('') +
      '</head><body><main><h1>' +
      model +
      '</h1><p>DC output voltage: 12 VDC</p></main></body></html>',
  );
  const hash = createHash('sha256').update(bytes).digest('hex');
  const retrieved_at = '2026-10-01T00:00:00Z';
  const intake = {
    schema_version: '1.0',
    artifact_kind: 'product_intake',
    id: 'fixture.publication',
    manufacturer: 'Summit',
    product_model: model,
    manufacturer_part_number: model,
    official_product_uri: uri,
  } as const;
  const final_uri = uri.replace(domain, host);
  const verified = catalog
    ? [
        verifySyntheticRecord({
          id: 'fixture.example',
          manufacturer: 'Summit',
          model,
          part_number: model,
          verification_status: 'verified',
          category: 'test',
          engineering_profile: {
            schema_version: 'engineering-profile.v1',
            component_id: 'fixture.example',
            model,
            manufacturer_revision: null,
            evidence: [
              {
                id: 'fixture.evidence',
                source_url: uri,
                publisher: 'Summit',
                model,
                manufacturer_revision: null,
                retrieved_at,
                locator: 'Heading',
                source_digest: hash,
                statement: 'Technical publication',
                conditions: [],
                origin: 'source_stated',
                rights: 'metadata_and_limited_facts_only',
              },
            ],
          },
        }),
      ]
    : [];
  const p = await prepareProductionIngestReview({
    intake,
    profiles: catalog ? [] : [profile],
    reviewed_publisher_catalog: verified,
    adapter: {
      async capture() {
        return {
          status: 'success',
          issues: [],
          source: {
            requested_uri: uri,
            final_uri,
            retrieved_at,
            media_type: 'text/html',
            body: { bytes },
            content_hash: 'sha256:' + hash,
            response_status: 200,
            ...(uri === final_uri
              ? {}
              : {
                  redirect_chain: [
                    {
                      requested_uri: uri,
                      response_status: 302,
                      location: final_uri,
                      destination_uri: final_uri,
                    },
                  ],
                }),
          },
        };
      },
    },
  });
  if (p.status !== 'review_ready') throw Error(p.status);
  return { capture: p.acquisition.seed_capture, intake, row: preparedPublicationEvidence(p)[0]! };
}
it('binds all competing page identities to their own locations including catalog matches', async () => {
  for (const scripts of [
    [outside],
    [[issuer, outside]],
    [[outside, issuer]],
    [[outside, org('Third Press')]],
    [issuer, outside],
    [{ '@graph': [issuer, outside] }],
    [issuer, { '@type': 'WebPage', publisher: outside }],
  ]) {
    const { row } = await prepare(scripts);
    expect(row.review_evidence?.eligibility).toBe('conflict');
    expect(
      row.evidence.some((w) => w.text === outside.name && w.locator.startsWith('json-ld-script[')),
    ).toBe(true);
    expect(row.publisher).toBeUndefined();
  }
  const cat = await prepare([[issuer, outside]], true);
  expect(cat.capture.artifact.source_provenance?.publisher_basis).toMatch(
    /^reviewed_canonical_publication/,
  );
  expect(cat.row.review_evidence?.eligibility).toBe('conflict');
});
it('separates missing declarations, equivalent names and unrelated parties from unreadable evidence', async () => {
  for (const scripts of [
    [],
    [issuer, org('Summit Inc.')],
    [{ ...outside, url: 'https://another.test/' }, issuer],
    [
      { ...outside, '@id': '#seller' },
      { '@type': 'Product', seller: { '@id': '#seller' } },
      issuer,
    ],
  ]) {
    expect((await prepare(scripts)).row.review_evidence?.eligibility).toBe('supported');
  }
  for (const script of [
    '{',
    { '@type': 'Organization', url: issuer.url },
    { '@type': 'WebPage', publisher: { '@id': '#unresolved' } },
  ]) {
    const { row } = await prepare([script]);
    expect(row.issue).toMatch(/incomplete organization/);
    expect(row.publisher).toBeUndefined();
  }
});
it('binds a reviewed mandate across products and approved document redirects only until it changes', async () => {
  const { capture, intake, row } = await prepare([], false, 'EY-2', 'docs.summit.test');
  expect(row.distribution).toBe('reviewed_profile');
  expect(currentPublicationMandate(capture, intake, [profile], [])).toBe(true);
  for (const profiles of [
    [],
    [{ ...profile, publisher: 'Other' }],
    [{ ...profile, allowed_document_domains: [] }],
    [
      {
        ...profile,
        provenance: {
          ...profile.provenance,
          distribution_review: { ...profile.provenance.distribution_review, review_id: 'new' },
        },
      },
    ],
  ]) {
    expect(currentPublicationMandate(capture, intake, profiles, [])).toBe(false);
  }
});

it('resolves every publisher identity by exact graph edge, regardless of node type or script order', async () => {
  const ref = { '@id': 'https://summit.test/#owner' };
  const store = { '@type': 'OnlineStore', ...ref, name: 'Summit', url: 'https://summit.test/' };
  const site = { '@type': 'WebSite', url: store.url, publisher: ref };
  const competing = { ...store, name: 'Third Press' };
  for (const scripts of [
    [{ '@graph': [store, site] }],
    [site, store],
    [store, site],
    [site, store, { ...competing, '@id': '#elsewhere' }],
  ]) {
    const { row } = await prepare(scripts);
    expect(row.review_evidence?.eligibility).toBe('supported');
    expect(
      row.evidence.filter((e) => e.text === 'Summit' && e.locator.startsWith('json-ld-script['))
        .length,
    ).toBeGreaterThanOrEqual(2);
  }
  for (const scripts of [
    [store, competing, site],
    [site, competing, store],
    [site, competing],
    [{ ...site, publisher: { ...ref, name: 'Summit' } }, competing],
  ]) {
    expect((await prepare(scripts)).row.review_evidence?.eligibility).toBe('conflict');
  }
  for (const scripts of [
    [site],
    [site, { ...store, name: '' }],
    [site, { ...store, '@id': '#other' }],
  ]) {
    expect((await prepare(scripts)).row.issue).toMatch(/incomplete organization/);
  }
});
