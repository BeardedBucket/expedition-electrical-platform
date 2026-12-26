import { fictionalDistribution } from '../../ingestion/tests/fixtures/distribution-review.js';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FileIngestionJobStore,
  IngestionJobService,
  type SemanticDecisionRequest,
  productReviewLifecycleSnapshot,
} from '../src/index.js';
import { serializeJob } from '../src/codec.js';
import { validateComponentLibraryRecord } from '@expedition/engineering-core';
import {
  functionalCheckStatus,
  type FunctionalEngineeringResult,
} from '../../engineering-core/src/engineering-functions.js';
import { evaluateFunctionalEngineering } from '../../engineering-core/src/functional-engineering-evaluation.js';
import { evaluateFunctionalPortRequirement } from '../../engineering-core/src/functional-port-evaluation.js';
import { compareEngineeringProperty } from '../../engineering-core/src/qualified-engineering-properties.js';
import { evaluateInstalledSystem } from '../../engineering-core/src/engineering-passport.js';
import { generateArchitectures } from '../../engineering-core/src/architecture-generation.js';
import { evaluateProductSelection } from '../../engineering-core/src/product-selection.js';
import { bindProductSelection } from '../../engineering-core/src/product-selection-handoff.js';
import type { FunctionalEngineeringContext } from '../../engineering-core/src/engineering-functions.js';
import { captureEngineeringProof } from '../../engineering-core/tests/fixtures/engineering-proof.js';
import { completeSyntheticEnergyFixture } from '../../engineering-core/tests/fixtures/operational-products.js';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import type { ComponentLibraryRecord } from '../../engineering-core/src/component-library.js';
import { prepareHtmlProduct } from '../../ingestion/tests/fixtures/ordinary-product.js';
import { loadComponentLibraryFile } from '@expedition/engineering-core/component-library-loader';
import type { SourceGroundedFact } from '@expedition/engineering-core/source-grounded-draft';
import * as replacement from '../src/file-replacement.js';
import type { IngestionJob } from '../src/job-service.js';
import type { IngestionJobStore } from '../src/job-store.js';
import {
  artifactReference,
  artifactDigest,
  distributionBinding,
  authoredReviewSnapshot,
  authoredReviewProgress,
  reconcileAuthoredEngineeringScope,
  type AuthoredDraftProposal,
  type AuthoredFactDecision,
  promoteCandidate,
  LocalSnapshotStore,
  buildProductionSemanticProposals,
  deterministicSerialize,
  finalizeProductionIngest,
  evaluateSemanticReviewCompletion,
  prepareProductionIngestReview,
  PRODUCTION_SCHEMA_VERSION,
  reviewPackageSnapshot,
  type CapturedSource,
  type ManufacturerAcquisitionProfile,
  type ProductIntake,
  type PromotionCatalogContext,
  type ProductionApproval,
  type ReviewReadyProductionIngest,
  type SourceCaptureAdapter,
} from '@expedition/ingestion';

const productUri = 'https://example.test/products/ex-1';
const documentUri = 'https://example.test/docs/specifications.html';
const intake: ProductIntake = {
  schema_version: PRODUCTION_SCHEMA_VERSION,
  artifact_kind: 'product_intake',
  id: 'intake.finalize',
  manufacturer: 'Example Manufacturer',
  product_model: 'Example Model',
  manufacturer_part_number: 'EX-1',
  official_product_uri: productUri,
};
const specifications = (voltage: string, current: string): string =>
  `<table><thead><tr><th>Model</th><th>nominal voltage</th><th>continuous current</th></tr></thead><tbody><tr><td>EX-1</td><td>${voltage}</td><td>${current}</td></tr></tbody></table>`;
const responses: Readonly<Record<string, string>> = {
  [productUri]: `<html><body><h1>Example Model</h1><p>Official product information for EX-1.</p><a href="${documentUri}">Specifications</a></body></html>`,
  [documentUri]: `<html><body><h1>Specifications</h1>${specifications('24 V', '10 A')}${specifications('24.0 V', '10.0 A')}</body></html>`,
};
const publisher = 'Example Manufacturer Publications';
const profile: ManufacturerAcquisitionProfile = fictionalDistribution({
  schema_version: '1.2',
  id: 'example.finalize.reviewed',
  profile_status: 'reviewed',
  manufacturer: 'Example Manufacturer',
  publisher,
  official_domains: ['example.test'],
  approved_subdomains: ['www.example.test'],
  allowed_document_domains: ['example.test'],
  strategies: [
    {
      id: 'product-pages',
      status: 'reviewed',
      reference_uri: productUri,
      path_prefix: '/products/',
      embedded_json: {
        representation: 'embedded_json',
        script: { id: 'not-present', media_type: 'application/json' },
        json_path: '$.product',
        record_collection_path: '$.documents',
        identity_property: 'sku',
      },
      document_link_discovery: {
        link_attribute: 'href',
        allowed_extensions: ['.html'],
        path_prefix: '/docs/',
        role_hints: [{ pattern: 'specifications', role: 'specification_sheet' }],
        expected_content: [{ kind: 'text_includes', value: 'EX-1' }],
      },
    },
  ],
  provenance: {
    source_artifact: 'packages/ingestion/tests/production-ingest-finalize.test.ts',
    observed_source_content_hash: `sha256:${createHash('sha256').update(new TextEncoder().encode(responses[productUri])).digest('hex')}`,
  },
});
const source = (uri: string, html: string): CapturedSource => {
  const bytes = new TextEncoder().encode(html);
  return {
    requested_uri: uri,
    final_uri: uri,
    retrieved_at: '2026-09-08T00:00:00.000Z',
    media_type: 'text/html',
    response_status: 200,
    body: { bytes, text: html },
    content_hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
  };
};
const adapter: SourceCaptureAdapter = {
  async capture(request) {
    const html = responses[request.uri];
    return html === undefined
      ? {
          status: 'failed',
          issues: [{ code: 'network_error', message: 'offline fixture missing' }],
        }
      : { status: 'success', source: source(request.uri, html), issues: [] };
  },
};
const prepare = async (
  current = '10 A',
  additionalTable = '',
  snapshotRoot?: string,
  pageSupplement = '',
): Promise<ReviewReadyProductionIngest> => {
  const fixtureAdapter: SourceCaptureAdapter = {
    async capture(request) {
      const html =
        request.uri === documentUri
          ? `<html><body>${specifications('24 V', current)}${specifications('24.0 V', current)}${additionalTable}</body></html>`
          : request.uri === productUri
            ? responses[productUri].replace('</body>', pageSupplement + '</body>')
            : responses[request.uri];
      return html === undefined
        ? {
            status: 'failed',
            issues: [{ code: 'network_error', message: 'offline fixture missing' }],
          }
        : { status: 'success', source: source(request.uri, html), issues: [] };
    },
  };
  const result = await prepareProductionIngestReview({
    intake,
    profile,
    adapter: fixtureAdapter,
    policy: {
      now: () => '2026-09-08T00:00:00.000Z',
      ...(snapshotRoot
        ? {
            retention_status: 'retained',
            snapshot_store: new LocalSnapshotStore(snapshotRoot),
          }
        : {}),
    },
  });
  expect(result.status).toBe('review_ready');
  if (result.status !== 'review_ready')
    throw new Error('Offline preparation did not become review-ready.');
  const diagnostics = JSON.stringify({
    facts: result.qualified_facts.map((fact) => ({
      id: fact.id,
      label: fact.metadata.source_label,
      qualification_state: fact.qualification_state,
    })),
    reconciliation: result.reconciliation.group_reconciliations.map((group) => ({
      ids: group.qualified_fact_ids,
      outcome: group.outcome,
    })),
    proposals: result.proposals.map((proposal) => ({
      target: proposal.target,
      disposition: proposal.disposition,
    })),
    projected_proposal_ids: result.bridge.projected_proposal_ids,
    non_projected: result.bridge.non_projected,
    publishers: result.captures.map((capture) => capture.source_provenance?.publisher),
  });
  expect(
    result.captures.some((capture) => capture.source_provenance?.publisher === publisher),
    diagnostics,
  ).toBe(true);
  expect(result.qualified_facts.length, diagnostics).toBeGreaterThan(0);
  expect(result.reconciliation.qualified_fact_ids, diagnostics).toEqual(
    result.qualified_facts.map((fact) => fact.id),
  );
  expect(
    result.proposals.some((proposal) => proposal.disposition === 'mapped'),
    diagnostics,
  ).toBe(true);
  expect(result.bridge.candidate, diagnostics).toBeDefined();
  expect(
    Object.keys(result.bridge.candidate?.field_evidence ?? {}).length,
    diagnostics,
  ).toBeGreaterThan(0);
  expect(result.review_package.candidate, diagnostics).toBeDefined();
  return result;
};
const approvalFor = (prepared: ReviewReadyProductionIngest): ProductionApproval => ({
  schema_version: PRODUCTION_SCHEMA_VERSION,
  artifact_kind: 'approval',
  id: 'approval.finalize',
  review_package: artifactReference('review_package', prepared.review_package),
  review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
  semantic_snapshot: prepared.review_package.semantic_snapshot,
  reviewer_id: 'reviewer.human',
  decision: 'approved',
  reviewed_at: '2026-09-09T00:00:00.000Z',
  promotion_decisions: {
    approved_fields: Object.keys(prepared.bridge.candidate?.field_evidence ?? {}).sort(),
    evidence_acknowledged: true,
    product_role: 'solar_charge_controller',
    category: 'solar_charge_controller',
  },
});

const temporaryRoots: string[] = [];
const root = async (): Promise<string> => {
  const value = await mkdtemp(join(tmpdir(), 'expedition-job-runtime-'));
  temporaryRoots.push(value);
  return value;
};
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryRoots.splice(0).map((value) => rm(value, { recursive: true })));
});

const service = (storageRoot: string, prepared: ReviewReadyProductionIngest) => {
  const prepareSpy = vi.fn(async () => prepared);
  const runtime = new IngestionJobService({
    store: new FileIngestionJobStore(storageRoot),
    preparationRequest: () => ({ adapter }),
    loadCurrentProfiles: async () => [profile],
    prepare: prepareSpy,
    now: () => '2026-09-10T00:00:00.000Z',
  });
  return { runtime, prepareSpy };
};

const mysteryRatingTable =
  // The vendor prefix remains outside automatic label grammar, while the
  // invented source now establishes the meaning these lifecycle tests review.
  '<table><thead><tr><th>Model</th><th>Vendor continuous output current</th></tr></thead><tbody><tr><td>EX-1</td><td>150 A</td></tr></tbody></table>';
const unknownProposal = (prepared: ReviewReadyProductionIngest) => {
  const proposal = prepared.proposals.find(
    (item) => item.target === 'source_label:vendor continuous output current',
  );
  if (!proposal) throw new Error('Fixture has no unsupported mystery-rating proposal.');
  return proposal;
};
const semanticRequestBase = (prepared: ReviewReadyProductionIngest) => {
  const proposal = unknownProposal(prepared);
  const selected_fact_ids = (proposal.fact_refs ?? [])
    .map((reference) => reference.reference)
    .filter((reference): reference is string => !!reference);
  return {
    proposal_id: proposal.id,
    expected_review_snapshot: reviewPackageSnapshot(prepared.review_package),
    selected_fact_ids,
    actor_label: 'operator.test',
  };
};
const mapRequest = (prepared: ReviewReadyProductionIngest): SemanticDecisionRequest => ({
  ...semanticRequestBase(prepared),
  outcome: 'map',
  target: 'electrical.continuous_output_current_a',
  normalized_value: 150,
  normalized_unit: 'A',
  rationale: 'The retained row explicitly identifies the continuous output current.',
});
const dispositionRequest = (
  prepared: ReviewReadyProductionIngest,
  outcome: 'evidence_only' | 'schema_gap' | 'reject' | 'not_applicable' | 'unresolved',
): SemanticDecisionRequest => {
  const base = semanticRequestBase(prepared);
  if (outcome === 'schema_gap')
    return {
      ...base,
      outcome,
      schema_gap: {
        concept_key: 'electrical.mystery_rating',
        explanation: 'The production schema has no reviewed meaning for this source label.',
      },
      rationale: 'The source meaning is not represented by a supported canonical target.',
    };
  if (outcome === 'reject' || outcome === 'not_applicable')
    return {
      ...base,
      outcome,
      rationale: 'The retained evidence does not support applying this assertion.',
    };
  return { ...base, outcome };
};
const createReviewReady = async (runtime: IngestionJobService) => {
  const created = await runtime.createJob(intake);
  const ready = await runtime.prepareJob(created.id);
  assertReviewReady(ready);
  return ready;
};

async function accountForFixtureSource(
  runtime: IngestionJobService,
  jobId: string,
  version: string,
  proposal: AuthoredDraftProposal,
) {
  const { source_coverage } = await runtime.previewAuthoredDraft(jobId, version, proposal);
  proposal.source_coverage = {
    inventory_digest: source_coverage.digest,
    dispositions: source_coverage.missing.map((assertion) => ({
      assertion,
      outcome: 'withheld',
      rationale:
        'The fictional fixture tests the explicitly authored scope; keep the separate prepared observation out of this approval.',
    })),
  };
}

// A reviewed acquisition profile licenses its citation label. These
// fixtures have no printed issuer to substitute for that label.
function fixtureCitation(prepared: ReviewReadyProductionIngest) {
  const digest = artifactDigest(prepared.acquisition.seed_capture.artifact);
  const source = prepared.bridge.publications?.find((row) => row.capture_digest === digest);
  const binding = distributionBinding(source, prepared.intake.manufacturer);
  if (!binding || !source?.publisher)
    throw new Error('Expected the retained distribution evidence');
  expect(source.publisher).toBe(publisher);
  expect(source.issuer).toBeUndefined();
  return { publisher: source.publisher, distribution_binding: binding };
}

async function admitAuthoredFixture(
  prepared: ReviewReadyProductionIngest,
  proposal: AuthoredDraftProposal,
  batteryPublicationFields?: import('@expedition/ingestion').AuthoredAdmissionRequest['battery_publication_fields'],
  auxiliaryFactIds: string[] = [],
  withheldFactIds: string[] = [],
  completeReview = false,
) {
  const storage = await root();
  const { runtime } = service(storage, prepared);
  const store = new FileIngestionJobStore(storage);
  const created = await runtime.createJob(prepared.intake);
  const job = await runtime.prepareJob(created.id);
  assertReviewReady(job);
  const before = await store.loadVersioned(job.id);
  if (completeReview) {
    await expect(runtime.importAuthoredDraft(job.id, before.version, proposal)).rejects.toThrow(
      'Whole-product draft omits retained source assertions',
    );
  }
  await accountForFixtureSource(runtime, job.id, before.version, proposal);
  let operatorImport: { preview: unknown; attachment: unknown } | undefined;
  if (batteryPublicationFields) {
    const file = join(await root(), 'source-interpretation.json');
    await writeFile(file, JSON.stringify({ proposal }));
    const script = resolve('scripts/import-authored-source.mjs');
    const operator = async (...args: string[]) =>
      JSON.parse(
        (
          await promisify(execFile)(process.execPath, [script, ...args], {
            env: { ...process.env, INGESTION_JOB_ROOT: storage },
          })
        ).stdout,
      );
    const preview = await operator('preview', job.id, file);
    expect(preview).toMatchObject({
      authority: 'codex_prepared_unreviewed',
      expected_job_version: before.version,
      proposal_digest: artifactDigest(proposal),
    });
    expect((await store.loadVersioned(job.id)).version).toBe(before.version);
    await expect(
      operator('import', job.id, file, preview.expected_job_version, 'sha256:' + '0'.repeat(64)),
    ).rejects.toThrow('The previewed authored request changed');
    expect((await store.loadVersioned(job.id)).version).toBe(before.version);
    const attachment = await operator(
      'import',
      job.id,
      file,
      preview.expected_job_version,
      preview.request_digest,
    );
    expect(attachment).toMatchObject({
      state: 'review_ready',
      proposal_digest: preview.proposal_digest,
    });
    operatorImport = { preview, attachment };
  } else {
    await runtime.importAuthoredDraft(job.id, before.version, proposal);
  }
  const facts = proposal.draft.facts;
  const selected = async () => {
    const { job: saved, version } = await store.loadVersioned(job.id);
    const entry = saved.authored_draft_imports!.at(-1)!;
    const options = withheldFactIds.map((fact_id) => ({
      fact_id,
      rationale: 'Deliberately withheld from this approved comparison.',
    }));
    const scope = completeReview
      ? reconcileAuthoredEngineeringScope(entry, saved.authored_fact_reviews ?? [], options)
      : undefined;
    return {
      expected_job_version: version,
      proposal_digest: entry.proposal_digest,
      review_snapshot: authoredReviewSnapshot(job.id, entry, saved.authored_fact_reviews ?? []),
      engineering_fact_ids:
        scope?.engineering_fact_ids ??
        facts
          .filter(
            ({ id, quantity }) =>
              quantity !== 'supported_function' && !withheldFactIds.includes(id),
          )
          .map(({ id }) => id),
      ...(scope
        ? {
            engineering_scope: {
              version: 'reviewed-engineering-scope.v1' as const,
              exclusions: options,
            },
          }
        : {}),
      ...(batteryPublicationFields ? { battery_publication_fields: batteryPublicationFields } : {}),
      ...(auxiliaryFactIds.length ? { auxiliary_function_fact_ids: auxiliaryFactIds } : {}),
    };
  };
  const { job: importedJob, version: importedVersion } = await store.loadVersioned(job.id);
  const importedEntry = importedJob.authored_draft_imports!.at(-1)!;
  await runtime.reviewAuthoredFacts(job.id, {
    version: 'authored-fact-review-request.v1',
    expected_job_version: importedVersion,
    expected_snapshot: authoredReviewSnapshot(
      job.id,
      importedEntry,
      importedJob.authored_fact_reviews ?? [],
    ),
    proposal_digest: importedEntry.proposal_digest,
    actor_label: 'Fictional publication reviewer',
    decisions: facts.map(({ id }) => ({
      fact_id: id,
      outcome: 'accept',
      applicability: 'exact_model',
      rationale: 'Exact model and operating conditions are established in the retained source.',
      prior_decision_digest: null,
    })),
  });
  let selection = await selected();
  if (completeReview && selection.engineering_fact_ids.length > 1) {
    await expect(
      runtime.previewAuthoredProductAdmission(job.id, {
        ...selection,
        engineering_fact_ids: selection.engineering_fact_ids.slice(1),
      }),
    ).rejects.toThrow('Engineering selection differs from the reviewed scope');
    await expect(
      runtime.previewAuthoredProductAdmission(job.id, {
        ...selection,
        engineering_scope: undefined,
        engineering_fact_ids: selection.engineering_fact_ids.slice(1),
      }),
    ).rejects.toThrow('Engineering selection differs from the reviewed scope');
    const derived = await runtime.previewAuthoredProductAdmission(job.id, {
      ...selection,
      engineering_fact_ids: undefined,
    });
    expect(derived.engineeringScope?.engineering_fact_ids).toEqual(
      [...selection.engineering_fact_ids].sort(),
    );
    const withdrawn = selection.engineering_fact_ids.at(-1)!;
    const reviseSource = async (outcome: 'accept' | 'reject') => {
      const snapshot = await selected();
      const saved = await store.load(job.id);
      const progress = authoredReviewProgress(
        saved.authored_draft_imports!.at(-1)!,
        saved.authored_fact_reviews ?? [],
      );
      await runtime.reviewAuthoredFacts(job.id, {
        version: 'authored-fact-review-request.v1',
        expected_job_version: snapshot.expected_job_version,
        expected_snapshot: snapshot.review_snapshot,
        proposal_digest: snapshot.proposal_digest,
        actor_label: 'Synthetic source revision reviewer',
        decisions: [
          {
            fact_id: withdrawn,
            outcome,
            applicability: outcome === 'accept' ? 'exact_model' : 'not_applicable',
            rationale:
              'Exercise explicit withdrawal and replacement of the exact fictional source decision.',
            prior_decision_digest: progress.find((row) => row.fact.id === withdrawn)!.review!
              .decision_digest,
          },
        ],
      });
    };
    await reviseSource('reject');
    await expect(runtime.previewAuthoredProductAdmission(job.id, selection)).rejects.toThrow(
      /job version is stale/,
    );
    const afterWithdrawal = await runtime.previewAuthoredProductAdmission(job.id, {
      ...(await selected()),
      engineering_fact_ids: undefined,
    });
    expect(afterWithdrawal.engineeringScope?.engineering_fact_ids).not.toContain(withdrawn);
    await reviseSource('accept');
    selection = await selected();
  }
  if (auxiliaryFactIds.length) {
    await expect(
      runtime.previewAuthoredProductAdmission(job.id, {
        ...selection,
        auxiliary_function_fact_ids: [
          facts.find(({ quantity }) => quantity !== 'supported_function')!.id,
        ],
      }),
    ).rejects.toThrow('Auxiliary function requires exact reviewed evidence');
  }
  const candidate = await runtime.previewAuthoredProductAdmission(job.id, selection);
  const approval: ProductionApproval = {
    ...approvalFor(prepared),
    id: candidate.selection.id,
    review_package: artifactReference('review_package', candidate.reviewPackage),
    review_package_snapshot: reviewPackageSnapshot(candidate.reviewPackage),
    semantic_snapshot: candidate.reviewPackage.semantic_snapshot,
    promotion_decisions: {
      approved_fields: candidate.selection.approved_fields,
      evidence_acknowledged: true,
      product_role: candidate.selection.product_role,
      category: candidate.selection.category,
      topology_evidence: candidate.selection.topology_evidence,
    },
  };
  const destinationRoot = await root();
  await runtime.submitApproval(job.id, approval, undefined, selection);
  const finished = await runtime.finalizeJob(job.id, { destinationRoot, write: true });
  expect(finished.final_result?.write_result.status).toBe('written');
  const pending = await runtime.engineeringVerificationPreview(job.id, destinationRoot);
  expect(pending.current).toBe(false);
  await runtime.verifyEngineering(
    job.id,
    destinationRoot,
    pending.snapshot,
    'Fictional engineering verifier',
  );
  const verified = await runtime.engineeringVerificationPreview(job.id, destinationRoot);
  const product = validateComponentLibraryRecord(verified.record);
  const previous = validateComponentLibraryRecord(pending.record);
  if (!product.ok || !previous.ok) throw Error('Invalid authored fictional product');
  return {
    verified: product.value,
    unverified: previous.value,
    comparisonFixture: { runtime, store, jobId: job.id, intake: prepared.intake },
    review: {
      publication: prepared.acquisition.seed_capture.source?.body.text,
      proposal,
      ...(operatorImport ? { operator_import: operatorImport } : {}),
      approval,
      verification: verified.snapshot,
    },
  };
}

type PublishedFunctionalFact = readonly [
  id: string,
  quantity: string,
  value: SourceGroundedFact['normalized']['value'],
  unit: string,
  basis: SourceGroundedFact['basis'],
  direction: SourceGroundedFact['direction'],
  conditions?: SourceGroundedFact['conditions'],
  domain?: SourceGroundedFact['electrical_domain'],
];

async function admitAuthoredHtmlFixture({
  manufacturer,
  model,
  code,
  role,
  rows,
  fields,
  ports,
  format,
  auxiliaryFactIds = [],
  localFunctionId,
  withheldFactIds = [],
  completeReview = false,
}: {
  manufacturer: string;
  model: string;
  code: string;
  role: NonNullable<AuthoredDraftProposal['draft']['product']['role_proposal']>['product_role'];
  rows: readonly (readonly [string, string])[];
  fields: readonly PublishedFunctionalFact[];
  ports: NonNullable<AuthoredDraftProposal['draft']['ports']>;
  format: 'table' | 'metadata';
  auxiliaryFactIds?: string[];
  localFunctionId?: string;
  withheldFactIds?: string[];
  completeReview?: boolean;
}) {
  const prepared = await prepareHtmlProduct(
    model,
    code,
    rows,
    manufacturer,
    format,
    undefined,
    await root(),
  );
  const capture = prepared.acquisition.seed_capture;
  const contentDigest = capture.artifact.content_digest!;
  const sourceId = code.toLowerCase() + '.publication';
  const locator = 'Exact model specifications and installation instructions';
  const factId = (id: string) =>
    id === 'function' && localFunctionId ? localFunctionId : code.toLowerCase() + '.' + id;
  const facts = fields.map(
    ([id, quantity, value, unit, basis, direction, conditions, domain]): SourceGroundedFact => ({
      id: factId(id),
      quantity,
      basis,
      direction,
      mode: 'all',
      electrical_domain: domain ?? (direction === 'none' ? 'none' : 'dc'),
      original: { value: JSON.stringify(value), unit, presentation: 'source_value_reconstruction' },
      normalized: { value, unit },
      normalization: 'identity',
      source_id: sourceId,
      locator,
      context_digest: contentDigest,
      conditions: conditions ?? [],
      unresolved_conditions: [],
      disposition: 'retained_source_fact',
    }),
  );
  const proposal: AuthoredDraftProposal = {
    version: 'authored-draft-proposal.v1',
    draft: {
      version: 'source-grounded-draft.v2',
      authority: 'codex_prepared_unreviewed',
      product: {
        id: manufacturer.toLowerCase().replaceAll(' ', '-') + '.' + code.toLowerCase(),
        manufacturer,
        model,
        manufacturer_part_number: code,
        hardware_revision: null,
        role_proposal: {
          product_role: role,
          category: 'other',
          source_fact_ids: [factId('function')],
        },
      },
      intended_use: 'Fictional fitted equipment with named terminals',
      sources: [
        {
          id: sourceId,
          url: capture.artifact.final_uri!,
          publisher: manufacturer,
          model,
          retrieved_at: capture.artifact.retrieved_at!,
          content_digest: contentDigest,
          document_revision: null,
          identity_locator: locator,
          rights: 'metadata_and_limited_facts_only',
          redistribution_grant: 'not_established',
        },
      ],
      facts,
      ports: ports.map((port) => ({ ...port, source_fact_ids: port.source_fact_ids.map(factId) })),
      holds: [],
    },
    proofs: [
      {
        source_id: sourceId,
        context_digest: contentDigest,
        locator,
        start_byte: 0,
        end_byte: capture.source!.body.bytes.length,
      },
    ],
  };
  return admitAuthoredFixture(
    prepared,
    proposal,
    undefined,
    auxiliaryFactIds.map(factId),
    withheldFactIds.map(factId),
    completeReview,
  );
}

describe('authored engineering admission using a synthetic manufacturer', () => {
  it('requires a disposition for an omitted assertion from a versioned prior review', async () => {
    const previous = await admitAuthoredHtmlFixture({
      manufacturer: 'Fictional Bench Storage',
      model: 'Bank 12',
      code: 'BANK-12',
      role: 'battery',
      format: 'metadata',
      rows: [
        ['Battery role', 'Battery'],
        ['Continuous discharge in the specified mode', '12 A'],
      ],
      fields: [
        ['function', 'supported_function', 'battery', 'text', 'descriptive', 'none'],
        ['nominal', 'nominal_voltage', 12, 'V', 'nominal', 'bidirectional'],
        ['capacity', 'capacity', 24, 'Ah', 'nominal', 'bidirectional'],
        ['service', 'discharge_current', 12, 'A', 'continuous', 'output'],
      ],
      ports: [
        {
          id: 'pair',
          label: 'Battery terminals',
          domain: 'dc',
          direction: 'bidirectional',
          source_fact_ids: ['nominal'],
        },
      ],
    });
    const { runtime, store, jobId, intake: nextIntake } = previous.comparisonFixture;
    const prior = await store.loadVersioned(jobId);
    const created = await runtime.createJob(nextIntake);
    const next = await runtime.prepareJob(created.id);
    const { version } = await store.loadVersioned(next.id);
    const proposal = structuredClone(previous.review.proposal);
    delete proposal.source_coverage;
    proposal.draft.facts = proposal.draft.facts.filter(
      (fact) => fact.quantity !== 'discharge_current',
    );
    const comparison = [
      { id: jobId, version: prior.version, purpose: 'source_comparison' as const },
    ];
    const { source_coverage: coverage } = await runtime.previewAuthoredDraft(
      next.id,
      version,
      proposal,
      comparison,
    );
    const omitted = coverage.rows.find((row) => row.prior_quantity === 'discharge_current')!;
    expect(omitted.fact_ids).toEqual([]);
    expect(coverage.missing).toContain(omitted.assertion);
    await expect(
      runtime.importAuthoredDraft(next.id, version, proposal, comparison),
    ).rejects.toThrow(/omits retained/);
    await expect(
      runtime.previewAuthoredSourceInventory(next.id, version, [
        { ...comparison[0]!, version: '0'.repeat(64) },
      ]),
    ).rejects.toThrow(/changed/);
    proposal.source_coverage = {
      inventory_digest: coverage.digest,
      dispositions: coverage.missing.map((assertion) => ({
        assertion,
        outcome: 'withheld',
        rationale: 'The prior scope stays visible for a separate current review.',
      })),
    };
    await runtime.importAuthoredDraft(next.id, version, proposal, comparison);
    await expect(
      runtime.importAuthoredDraft(next.id, version, proposal, comparison),
    ).resolves.toBeDefined();
    await expect(runtime.importAuthoredDraft(next.id, version, proposal, [])).rejects.toThrow(
      /stale/,
    );
    const saved = (await store.loadVersioned(next.id)).job;
    expect(saved.authored_draft_imports?.[0]?.source_comparisons?.[0]?.job_id).toBe(jobId);
    expect(saved.authored_fact_reviews).toBeUndefined();
    expect(saved.approval).toBeUndefined();

    const oldSource = previous.review.proposal.draft.sources[0]!;
    const captureAgain = async (suffix: string, code: string, body: string) => {
      const official_product_uri = oldSource.url + '?capture=' + suffix;
      const { id } = await runtime.createJob({
        ...nextIntake,
        official_product_uri,
        manufacturer_part_number: code,
      });
      const captureRuntime = new IngestionJobService({
        store,
        preparationRequest: () => ({
          adapter: {
            async capture({ uri }) {
              return {
                status: 'success',
                issues: [],
                source: { ...source(uri, body), retrieved_at: '2026-10-10T00:00:00Z' },
              };
            },
          },
          policy: {
            max_captured_candidates: 0,
            retention_status: 'retained',
            snapshot_store: new LocalSnapshotStore(awaitRoot),
          },
        }),
      });
      await captureRuntime.prepareJob(id);
      return store.loadVersioned(id);
    };
    const awaitRoot = await root();
    const html = previous.review.publication!;
    const changed = await captureAgain('changed', 'BANK-12', html + '<!-- revised edition -->');
    const variant = await captureAgain('variant', 'BANK-12-H', html);
    const fresh = await captureAgain('fresh', 'BANK-12', html);
    const discovery = await runtime.discoverSourceComparisons(fresh.job.id, fresh.version);
    expect(discovery.authority).toBe('comparison_only');
    const discovered = discovery.candidates.find(({ job_id }) => job_id === jobId)!;
    expect(discovered.captures[0]).toMatchObject({
      uri: oldSource.url,
      same_bytes_in_current: [discovery.captures[0]!.capture],
    });
    expect(discovered.captures[0]!.capture).not.toBe(discovery.captures[0]!.capture);
    expect(
      discovery.candidates.find(({ job_id }) => job_id === changed.job.id)!.captures[0],
    ).toMatchObject({ same_bytes_in_current: [] });
    expect(discovery.candidates.map(({ job_id }) => job_id)).not.toContain(variant.job.id);
    expect(
      discovered.authored_assertions[0]!.facts.some(
        ({ quantity }) => quantity === 'discharge_current',
      ),
    ).toBe(true);

    const [newSource] = discovery.captures;
    const full = structuredClone(previous.review.proposal);
    delete full.source_coverage;
    Object.assign(full.draft.sources[0]!, {
      url: newSource!.uri,
      retrieved_at: newSource!.retrieved_at,
    });
    const chosen = [discovered.selectable_comparison!];
    const rows = async () =>
      (await runtime.previewAuthoredDraft(fresh.job.id, fresh.version, full, chosen))
        .source_coverage.rows;
    const priorCurrent = (list: Awaited<ReturnType<typeof rows>>) =>
      list.find(({ prior_quantity }) => prior_quantity === 'discharge_current')!;
    expect(priorCurrent(await rows()).fact_ids).toEqual(['bank-12.service']);
    const rating = full.draft.facts.find(({ quantity }) => quantity === 'discharge_current')!;
    rating.conditions = [{ key: 'ambient_temperature_c', unit: 'degC', value: 25 }];
    expect(priorCurrent(await rows()).fact_ids).toEqual([]);
    rating.conditions = [];
    full.draft.sources[0]!.document_revision = 'Different edition label';
    expect(priorCurrent(await rows()).fact_ids).toEqual([]);
    full.draft.sources[0]!.document_revision = oldSource.document_revision;
    full.draft.facts = full.draft.facts.filter((fact) => fact.id !== rating.id);
    expect(priorCurrent(await rows()).fact_ids).toEqual([]);
    const reread = await store.loadVersioned(fresh.job.id);
    expect(reread.version).toBe(fresh.version);
    expect(reread.job.authored_fact_reviews).toBeUndefined();
    expect(reread.job.approval).toBeUndefined();
  });

  it('binds a published reference nameplate to selection and installed nominal storage', async () => {
    const reference = [
      { key: 'reference_temperature_c', value: 25, unit: 'degC' },
      { key: 'reference_discharge_rate_max', value: 1, unit: 'C-rate' },
    ];
    const product = await admitAuthoredHtmlFixture({
      manufacturer: 'Fictional Reach Storage',
      model: 'Reach 24',
      code: 'RS-24',
      role: 'battery',
      format: 'table',
      rows: [
        ['Function', '24 V rechargeable storage with one DC battery pair.'],
        ['Nameplate', 'At 25 °C and up to 1C, the nominal values are 100 Ah and 2400 Wh.'],
      ],
      fields: [
        ['function', 'supported_function', 'battery', 'text', 'descriptive', 'none'],
        ['nominal', 'nominal_voltage', 24, 'V', 'nominal', 'bidirectional'],
        ['capacity', 'capacity', 100, 'Ah', 'nominal', 'bidirectional', reference],
        ['energy', 'energy', 2400, 'Wh', 'nominal', 'bidirectional', reference],
        ['current', 'discharge_current', 20, 'A', 'continuous', 'output'],
      ],
      ports: [
        {
          id: 'pair',
          label: 'Battery pair',
          domain: 'dc',
          direction: 'bidirectional',
          source_fact_ids: ['current'],
        },
      ],
    });
    expect(product.verified.battery?.nominal_energy_wh).toBeUndefined();
    expect(product.verified.battery?.nominal_capacity_ah).toBeUndefined();
    const compare = (record: ComponentLibraryRecord, temperature: number, minimum: number) => {
      const generation = generateArchitectures({
        schema_version: '2.0.0',
        assumptions: [],
        requirements: {
          id: 'reference-only',
          fixed_house_voltage_v: 24,
          loads: [
            { id: 'demand', domain: { kind: 'dc', nominal_voltage_v: 24 }, required_power_w: 60 },
          ],
          storage: { required: true, minimum_nominal_energy_wh: minimum },
          charging_sources: [],
          operating_point: {
            version: 'engineering-operating-point.v1',
            coincident_load_ids: ['demand'],
            external_supplies: [],
          },
        },
      });
      const context: FunctionalEngineeringContext = {
        version: 'functional-engineering.v2',
        uses: [
          {
            id: 'battery',
            instance_id: 'storage',
            function_id: 'function.battery',
            mode: 'discharge',
            conditions: [
              { key: 'nameplate_reference_temperature_c', value: temperature, unit: 'degC' },
              { key: 'nameplate_reference_discharge_rate', value: 0.5, unit: 'C-rate' },
            ],
          },
        ],
      };
      const selected = evaluateProductSelection({
        schema_version: '1.0.0',
        generation,
        candidate_id: generation.candidates[0]!.id,
        corpus: [record],
        fixed_existing: [],
        assemblies: [],
        functional_engineering: {
          context,
          instances: [{ id: 'storage', role_id: 'storage', component_id: record.id }],
        },
      });
      const binding = selected.roles
        .find(({ role }) => role.id === 'storage')!
        .candidates.flatMap(({ bindings }) => bindings)
        .find(({ witness }) => Object.values(witness.interfaces).includes('source.pair'))!;
      const gate = binding.gates.find(
        ({ constraint }) => constraint.kind === 'minimum_nominal_storage_energy',
      );
      return { selected, context, binding, gate };
    };
    const accepted = compare(product.verified, 25, 2400);
    expect(accepted.gate).toMatchObject({
      truth: 'YES',
      functional_proof: {
        source_fact_ids: expect.arrayContaining(['rs-24.capacity', 'rs-24.energy']),
      },
    });
    expect(compare(product.verified, 24, 2400).gate?.truth).toBe('UNKNOWN');
    expect(compare(product.verified, 25, 2401).gate?.truth).toBe('NO');
    expect(compare(product.unverified, 25, 2400).gate?.truth).toBe('UNKNOWN');
    const handoff = bindProductSelection(
      accepted.selected,
      [{ role_id: 'storage', component_id: product.verified.id, binding_id: accepted.binding.id }],
      { functional_engineering: accepted.context },
    );
    const fitted = evaluateInstalledSystem(handoff.input, handoff.catalog);
    expect(fitted.decisions.find(({ id }) => id === 'bank:storage')).toMatchObject({
      status: 'satisfied',
      output: { nominalEnergyWh: 2400, nominalCapacityAh: 100 },
    });
    expect(fitted.result.installation_safety).toBe('not_evaluated');
  });

  it('keeps a terminal witness when its published current is withheld from engineering', async () => {
    const publish = (withheldFactIds: string[]) =>
      admitAuthoredHtmlFixture({
        manufacturer: 'Fictional Inlet Storage',
        model: 'Inlet 24',
        code: 'IS-24',
        role: 'battery',
        format: 'table',
        rows: [
          ['Equipment class', 'Rechargeable LiFePO4 battery.'],
          ['Nameplate', '24 V nominal and 100 Ah capacity.'],
          ['Terminal pair', 'Continuous 20 A discharge through the common battery pair.'],
        ],
        fields: [
          ['function', 'supported_function', 'battery', 'text', 'descriptive', 'none'],
          ['nominal', 'nominal_voltage', 24, 'V', 'nominal', 'bidirectional'],
          ['capacity', 'capacity', 100, 'Ah', 'nominal', 'bidirectional'],
          ['current', 'discharge_current', 20, 'A', 'continuous', 'output'],
        ],
        ports: [
          {
            id: 'pair',
            label: 'Battery pair',
            domain: 'dc',
            direction: 'bidirectional',
            source_fact_ids: ['current'],
          },
        ],
        withheldFactIds,
        completeReview: true,
      });
    const selected = await publish([]);
    const withheld = await publish(['current']);
    expect(withheld.verified.electrical?.nominal_voltage_v).toBe(24);
    expect(withheld.verified.ports).toEqual(selected.verified.ports);
    expect(withheld.verified.engineering_profile?.source_specification?.facts).toContainEqual(
      expect.objectContaining({ id: 'is-24.current', engineering_use: 'source_support_only' }),
    );
    expect(withheld.verified.engineering_profile?.property_bindings).not.toContainEqual(
      expect.objectContaining({ fact_id: 'is-24.current' }),
    );
    const current = (record: ComponentLibraryRecord, amps: number) => {
      const result = evaluateFunctionalEngineering(
        {
          version: 'functional-engineering.v2',
          operating_point: 'electrical-operating-point.v1',
          uses: [
            {
              id: 'battery',
              instance_id: 'fit',
              function_id: 'function.battery',
              mode: 'discharge',
              rating_basis: 'continuous',
              input_voltage_v: 24,
              output_voltage_v: 24,
              current_a: amps,
              conditions: [{ key: 'duty', value: 'continuous', unit: 'text' }],
            },
          ],
        },
        [{ id: 'fit', component_id: record.id }],
        [record],
      );
      return functionalCheckStatus(
        result.checks.find((check) => check.id === 'battery.current')!,
        result.version,
      );
    };
    expect(current(selected.verified, 20)).toBe('satisfied');
    expect(current(selected.verified, 21)).toBe('blocked');
    expect(current(withheld.verified, 20)).toBe('unresolved');
    expect(current(selected.unverified, 20)).toBe('unresolved');
  });

  it('uses the fitted inverter frequency setting and retains separate AC rating boundaries', async () => {
    const setting = (value: number) => ({ key: 'configured_output_frequency', value, unit: 'Hz' });
    const equipment = await admitAuthoredHtmlFixture({
      manufacturer: 'Fictional Sable Power Works',
      model: 'Harbor AC 59',
      code: 'HAC-59',
      role: 'inverter_charger',
      format: 'table',
      rows: [
        ['Equipment class', 'Inverter and charger with one AC service output.'],
        [
          'Incoming line and battery',
          'AC thresholds selectable in 105–135 V. DC feed range 10–15 V.',
        ],
        ['Connections', 'Incoming AC uses AC-IN and storage uses the BATT terminals.'],
        ['Charge setting', 'Charging current can be set from 0 to 18 A.'],
        [
          'Output frequency',
          'The 60 Hz default is 59.8–60.2 Hz. The 50 Hz setting is 49.8–50.2 Hz.',
        ],
        ['Continuous inverter output', '117–123 V AC, 8 A RMS, 900 VA at AC-OUT.'],
      ],
      fields: [
        ['function', 'supported_function', 'multifunction', 'text', 'descriptive', 'none'],
        [
          'incoming',
          'ac_input_acceptance_programming_range',
          { min: 105, max: 135 },
          'V',
          'operating',
          'input',
          undefined,
          'ac',
        ],
        ['battery', 'input_voltage_range', { min: 10, max: 15 }, 'V', 'operating', 'input'],
        ['charge', 'current_setting_range', { min: 0, max: 18 }, 'A', 'operating', 'output'],
        [
          'voltage-nominal',
          'output_voltage_nominal',
          120,
          'V',
          'nominal',
          'output',
          undefined,
          'ac',
        ],
        ['default', 'output_frequency_hz', 60, 'Hz', 'nominal', 'output', undefined, 'ac'],
        [
          'band-60',
          'output_frequency_range',
          { min: 59.8, max: 60.2 },
          'Hz',
          'operating',
          'output',
          [setting(60)],
          'ac',
        ],
        [
          'band-50',
          'output_frequency_range',
          { min: 49.8, max: 50.2 },
          'Hz',
          'operating',
          'output',
          [setting(50)],
          'ac',
        ],
        [
          'volts',
          'output_voltage_tolerance_range',
          { min: 117, max: 123 },
          'V',
          'operating',
          'output',
          undefined,
          'ac',
        ],
        ['current', 'output_current', 8, 'A', 'continuous', 'output', undefined, 'ac'],
        ['apparent', 'output_apparent_power', 900, 'VA', 'continuous', 'output', undefined, 'ac'],
        [
          'terminal',
          'functional_terminal_role',
          'inverter_charger.ac_output',
          'text',
          'descriptive',
          'output',
          undefined,
          'ac',
        ],
        [
          'ac-terminal',
          'functional_terminal_role',
          'inverter_charger.ac_input',
          'text',
          'descriptive',
          'input',
          undefined,
          'ac',
        ],
        [
          'dc-terminal',
          'functional_terminal_role',
          'inverter_charger.battery',
          'text',
          'descriptive',
          'bidirectional',
        ],
      ],
      ports: [
        {
          id: 'AC-OUT',
          label: 'AC service output',
          domain: 'ac',
          direction: 'output',
          source_fact_ids: ['terminal'],
        },
        {
          id: 'AC-IN',
          label: 'Line service input',
          domain: 'ac',
          direction: 'input',
          source_fact_ids: ['ac-terminal'],
        },
        {
          id: 'BATT',
          label: 'Storage terminals',
          domain: 'dc',
          direction: 'bidirectional',
          source_fact_ids: ['dc-terminal'],
        },
      ],
    });
    const run = (
      requested: number,
      configured?: number,
      volts = 120,
      current = 8,
      va = 900,
      verified = true,
    ) => {
      const product = verified ? equipment.verified : equipment.unverified;
      return evaluateFunctionalEngineering(
        {
          version: 'functional-engineering.v2',
          operating_point: 'electrical-operating-point.v1',
          uses: [
            {
              id: 'inversion',
              instance_id: 'inverter',
              function_id: 'function.inverter_charger',
              power_path_id: 'function.inverter_charger.invert',
              mode: 'inversion',
              output_voltage_v: volts,
              current_a: current,
              apparent_power_va: va,
              frequency_hz: requested,
              conditions: configured === undefined ? [] : [setting(configured)],
            },
          ],
        },
        [{ id: 'inverter', component_id: product.id }],
        [product],
      );
    };
    const status = (result: ReturnType<typeof run>, check: string) =>
      functionalCheckStatus(
        result.checks.find(({ id }) => id === 'inversion.' + check)!,
        result.version,
      );
    expect(status(run(49.8, 50), 'frequency')).toBe('satisfied');
    expect(status(run(60.2, 60), 'frequency')).toBe('satisfied');
    expect(status(run(50, 60), 'frequency')).toBe('blocked');
    expect(status(run(60), 'frequency')).toBe('unresolved');
    expect(status(run(60, 60, 123.1), 'output_voltage')).toBe('blocked');
    expect(status(run(60, 60, 120, 8.1), 'output_current')).toBe('blocked');
    expect(status(run(60, 60, 120, 8, 901), 'apparent_power')).toBe('blocked');
    expect(status(run(60, 60, 120, 8, 900, false), 'frequency')).toBe('unresolved');
  });

  it('evaluates an ordinary published inverter charger and its fitted source budget', async () => {
    const equipment = await admitAuthoredHtmlFixture({
      manufacturer: 'Fictional Sable Power Works',
      model: 'ShoreMate 41',
      code: 'SPX-41',
      role: 'inverter_charger',
      format: 'metadata',
      rows: [
        ['Equipment class', 'Combined DC inverter, shore charger and line-through unit'],
        [
          'Incoming selector limits',
          'Low and high thresholds adjustable between 85 and 136 volts RMS.',
        ],
        [
          'Incoming service',
          '12 A RMS combined maximum. The charger input alone is rated 6 A RMS. 57 to 63 Hz.',
        ],
        ['Charging service', '22 to 29 VDC, maximum 9 A continuously.'],
        ['Battery feed for inverter', '20 to 30 VDC.'],
        ['Emergency line service', '120 volts RMS, 60 Hz and 900 VA. One phase.'],
        ['Inverter continuous real output', '720 W at an ambient temperature from 0 to 35 °C.'],
        ['Inverter absolute real output', 'Never exceed 760 W in inverter operation.'],
        ['Transfer contacts', 'Line-through capacity 10 A RMS.'],
        [
          'Ground relay sequence',
          'On incoming shore power the neutral link opens. With the inverter supplying the output, the bond closes.',
        ],
        [
          'Connection schedule',
          'AC-IN is shore input, AC-OUT is service output and BATT is bidirectional DC.',
        ],
      ],
      fields: [
        ['function', 'supported_function', 'multifunction', 'text', 'descriptive', 'none'],
        [
          'incoming-window',
          'ac_input_acceptance_programming_range',
          { min: 85, max: 136 },
          'V',
          'operating',
          'input',
          undefined,
          'ac',
        ],
        ['incoming-current', 'input_current_max', 12, 'A', 'absolute', 'input', undefined, 'ac'],
        [
          'charger-input-current',
          'charger_ac_input_current',
          6,
          'A',
          'continuous',
          'input',
          undefined,
          'ac',
        ],
        [
          'incoming-frequency',
          'input_frequency_range',
          { min: 57, max: 63 },
          'Hz',
          'operating',
          'input',
          undefined,
          'ac',
        ],
        [
          'charging-range',
          'output_voltage_range',
          { min: 22, max: 29 },
          'V',
          'operating',
          'output',
        ],
        ['charging-current', 'charge_current', 9, 'A', 'continuous', 'output'],
        ['battery-feed', 'input_voltage_range', { min: 20, max: 30 }, 'V', 'operating', 'input'],
        [
          'inversion-voltage',
          'output_voltage_nominal',
          120,
          'V',
          'nominal',
          'output',
          undefined,
          'ac',
        ],
        [
          'inversion-frequency',
          'output_frequency_hz',
          60,
          'Hz',
          'nominal',
          'output',
          undefined,
          'ac',
        ],
        [
          'inversion-watts',
          'output_power',
          720,
          'W',
          'continuous',
          'output',
          [{ key: 'ambient_temperature_c', unit: 'degC', value: { min: 0, max: 35 } }],
          'ac',
        ],
        ['inversion-hard-limit', 'output_power', 760, 'W', 'absolute', 'output', undefined, 'ac'],
        [
          'inversion-va',
          'output_apparent_power',
          900,
          'VA',
          'continuous',
          'output',
          undefined,
          'ac',
        ],
        ['one-phase', 'ac_phase', 'single_phase', 'text', 'descriptive', 'none', undefined, 'ac'],
        [
          'transfer-amps',
          'transfer_current',
          10,
          'A',
          'continuous',
          'bidirectional',
          undefined,
          'ac',
        ],
        [
          'neutral-shore',
          'neutral_bond_charging',
          'opens',
          'text',
          'descriptive',
          'none',
          undefined,
          'ac',
        ],
        [
          'neutral-inverter',
          'neutral_bond_inverting',
          'bond closes',
          'text',
          'descriptive',
          'none',
          undefined,
          'ac',
        ],
        [
          'in-terminals',
          'functional_terminal_role',
          'inverter_charger.ac_input',
          'text',
          'descriptive',
          'input',
          undefined,
          'ac',
        ],
        [
          'out-terminals',
          'functional_terminal_role',
          'inverter_charger.ac_output',
          'text',
          'descriptive',
          'output',
          undefined,
          'ac',
        ],
        [
          'battery-terminals',
          'functional_terminal_role',
          'inverter_charger.battery',
          'text',
          'descriptive',
          'bidirectional',
        ],
      ],
      ports: [
        {
          id: 'AC-IN',
          label: 'Shore input',
          domain: 'ac',
          direction: 'input',
          source_fact_ids: ['in-terminals'],
        },
        {
          id: 'AC-OUT',
          label: 'Service output',
          domain: 'ac',
          direction: 'output',
          source_fact_ids: ['out-terminals'],
        },
        {
          id: 'BATT',
          label: 'Storage connection',
          domain: 'dc',
          direction: 'bidirectional',
          source_fact_ids: ['battery-terminals'],
        },
      ],
    });
    const project = completeSyntheticEnergyFixture(1, 60, 100, 24).handoff;
    const run = ({
      inputVoltage = 120,
      window = { min: 105, max: 130 },
      shoreLimit = 8,
      sourceBonded = true,
      fittedBond = 'open' as const as 'open' | 'closed',
      verified = true,
      mode = 'charging' as const as 'charging' | 'inversion',
      ambient = 25 as number | null,
      outputPower = 600,
      chargerPower = 192,
      passThroughCurrent = 5,
    } = {}) => {
      const input = structuredClone(project.input);
      delete input.requirements.operational_plan;
      input.architecture.installation.component_instances!.push({
        id: 'shoremate',
        component_id: equipment.verified.id,
        status: 'selected',
      });
      const functional = input.requirements.functional_engineering!;
      functional.uses.push(
        mode === 'charging'
          ? {
              id: 'shoremate-use',
              instance_id: 'shoremate',
              function_id: 'function.inverter_charger',
              power_path_id: 'function.inverter_charger.charge',
              mode,
              direction: 'forward',
              input_voltage_v: inputVoltage,
              output_voltage_v: 24,
              current_a: chargerPower / 24,
              output_power_w: chargerPower,
              frequency_hz: 60,
              ac_acceptance_window_v: window,
              input_power_factor: 1,
              efficiency_assumption: {
                fraction: 0.8,
                rationale: 'Independent commissioning estimate at this load point.',
              },
              bypass_load_a: passThroughCurrent,
              charger_input_a: chargerPower / (120 * 0.8),
              source_limit_a: shoreLimit,
              neutral_bond_state: fittedBond,
              source_present: true,
              source_neutral_bonded: sourceBonded,
              conditions: [],
            }
          : {
              id: 'shoremate-use',
              instance_id: 'shoremate',
              function_id: 'function.inverter_charger',
              power_path_id: 'function.inverter_charger.invert',
              mode,
              direction: 'forward',
              input_voltage_v: 24,
              output_voltage_v: 120,
              output_power_w: outputPower,
              apparent_power_va: outputPower,
              power_factor: 1,
              ...(ambient === null
                ? {}
                : { temperature_point: 'ambient' as const, temperature_c: ambient }),
              frequency_hz: 60,
              ac_relationship: 'single_phase',
              neutral_bond_state: fittedBond,
              conditions: [],
            },
      );
      const passport = evaluateInstalledSystem(input, [
        ...project.catalog,
        verified ? equipment.verified : equipment.unverified,
      ]);
      return {
        input: passport.input,
        result: passport.functional_engineering!,
        warnings: passport.result.warnings,
      };
    };
    const selected = run();
    const status = ({ result }: typeof selected, id: string) => {
      const check = result.checks.find((check) => check.id === 'shoremate-use.' + id);
      expect(check).toBeDefined();
      return functionalCheckStatus(check!, result.version);
    };
    for (const id of [
      'active_path_mode',
      'ac_acceptance_configuration',
      'input_voltage',
      'input_current',
      'charger_input_current',
      'charge_power',
      'source_current',
      'neutral_bond',
    ])
      expect(status(selected, id)).toBe('satisfied');
    expect(
      selected.result.calculations.find(({ id }) => id === 'shoremate-use.shared_ac_current')
        ?.value,
    ).toBe(7);
    const windowOutside = run({ window: { min: 80, max: 132 } });
    const pointOutside = run({ inputVoltage: 102 });
    const undersizedShore = run({ shoreLimit: 6 });
    const excessiveChargerDraw = run({ chargerPower: 672, passThroughCurrent: 4, shoreLimit: 12 });
    const unintendedBond = run({ fittedBond: 'closed' });
    const inverting = run({ mode: 'inversion', fittedBond: 'closed', sourceBonded: false });
    const unverified = run({ verified: false });
    expect(status(windowOutside, 'ac_acceptance_configuration')).toBe('blocked');
    expect(status(pointOutside, 'input_voltage')).toBe('blocked');
    expect(status(undersizedShore, 'source_current')).toBe('blocked');
    expect(status(excessiveChargerDraw, 'charger_input_current')).toBe('blocked');
    expect(status(excessiveChargerDraw, 'input_current')).toBe('satisfied');
    expect(status(unintendedBond, 'neutral_bond')).toBe('blocked');
    expect(status(unintendedBond, 'source_bond_coordination')).toBe('blocked');
    expect(status(inverting, 'neutral_bond')).toBe('satisfied');
    expect(status(inverting, 'apparent_power')).toBe('satisfied');
    expect(status(unverified, 'ac_acceptance_configuration')).toBe('unresolved');
    const unknownAmbient = run({ mode: 'inversion', ambient: null });
    const outsideAmbient = run({ mode: 'inversion', ambient: 40 });
    const hardExceeded = run({ mode: 'inversion', ambient: null, outputPower: 761 });
    expect(status(inverting, 'real_power')).toBe('satisfied');
    expect(status(unknownAmbient, 'real_power')).toBe('unresolved');
    expect(status(outsideAmbient, 'real_power')).toBe('unresolved');
    expect(status(hardExceeded, 'real_power')).toBe('blocked');
    const realPower = ({ result }: typeof inverting) =>
      result.checks.find(({ id }) => id === 'shoremate-use.real_power')!.rating_applicability;
    const continuous = (point: typeof inverting) =>
      realPower(point)?.ratings.find(({ fact_id }) => fact_id === 'spx-41.inversion-watts');
    expect(continuous(inverting)).toMatchObject({
      state: 'applied',
      conditions: [{ status: 'covered', operating: 25, value: { min: 0, max: 35 } }],
    });
    expect(continuous(unknownAmbient)?.conditions[0]?.status).toBe('unconfirmed');
    expect(continuous(outsideAmbient)?.conditions[0]?.status).toBe('outside_scope');
    expect(realPower(hardExceeded)?.hard_restriction_fact_ids).toEqual([
      'spx-41.inversion-hard-limit',
    ]);
    expect(inverting.warnings).toContainEqual(
      expect.objectContaining({
        instance_id: 'shoremate',
        code: 'published_rating_conditions_unstated',
        message: expect.stringContaining('apparent_power'),
      }),
    );
    captureEngineeringProof('ordinary-fitted-functional-shore-budget', {
      manufacturer_review: equipment.review,
      admitted_product: equipment.verified,
      support_catalog: project.catalog,
      cases: {
        selected,
        windowOutside,
        pointOutside,
        undersizedShore,
        unintendedBond,
        inverting,
        unverified,
        unknownAmbient,
        outsideAmbient,
        hardExceeded,
      },
    });
  });

  it('uses the verified way count and separate circuit witnesses for fitted distribution', async () => {
    const forDistribution = [{ key: 'function_scope', value: 'distribution', unit: 'text' }];
    const forMonitor = [{ key: 'function_scope', value: 'monitor', unit: 'text' }];
    const panel = await admitAuthoredHtmlFixture({
      manufacturer: 'Fictional Fleet Channel Equipment',
      model: 'Twinway DC Service Block',
      code: 'TW-02',
      role: 'distribution_panel',
      format: 'table',
      auxiliaryFactIds: ['monitor-function'],
      rows: [
        ['Service block', 'Two outgoing DC ways for separately protected circuits'],
        ['Built-in measurement head', 'The digital current display reads the external sense pair.'],
        ['Supply landing', 'FEED powers the measuring head and supplies the main outgoing loads.'],
        ['Sense landing', 'SENSE measures the external shunt differential.'],
        ['Outgoing landing', 'WAYS is the two-circuit output group.'],
        [
          'Mandatory feeder protection',
          'At ambient temperatures from 0 to 50 °C the upstream protective device must be rated at or below 30 A.',
        ],
        ['Suggested feeder fuse', 'For the standard light-duty build, a 20 A fuse is recommended.'],
        ['Main distribution conditions', 'Distribution strip ambient rating 0 to 50 °C.'],
        [
          'Measuring head conditions',
          'Operate the display head with surrounding air between −5 and 30 °C.',
        ],
      ],
      fields: [
        ['function', 'supported_function', 'distribution', 'text', 'descriptive', 'none'],
        ['monitor-function', 'supported_function', 'monitor', 'text', 'descriptive', 'none'],
        ['way-count', 'branch_count', 2, 'count', 'descriptive', 'none', forDistribution],
        [
          'feeder-fuse-ceiling',
          'upstream_protection_max',
          30,
          'A',
          'installation',
          'input',
          [
            ...forDistribution,
            { key: 'ambient_temperature_c', unit: 'degC', value: { min: 0, max: 50 } },
          ],
        ],
        [
          'strip-ambient',
          'ambient_temperature_range',
          { min: 0, max: 50 },
          'degC',
          'operating',
          'none',
          forDistribution,
        ],
        [
          'meter-ambient',
          'ambient_temperature_range',
          { min: -5, max: 30 },
          'degC',
          'operating',
          'none',
          forMonitor,
        ],
        [
          'feed-layout',
          'functional_terminal_role',
          'distribution.input',
          'text',
          'descriptive',
          'input',
        ],
        [
          'way-layout',
          'functional_terminal_role',
          'distribution.branches',
          'text',
          'descriptive',
          'output',
        ],
        [
          'supply-layout',
          'functional_terminal_role',
          'monitor.supply',
          'text',
          'descriptive',
          'input',
        ],
        [
          'sense-layout',
          'functional_terminal_role',
          'monitor.sense',
          'text',
          'descriptive',
          'input',
        ],
      ],
      ports: [
        {
          id: 'FEED',
          label: 'Incoming landing',
          domain: 'dc',
          direction: 'input',
          source_fact_ids: ['feed-layout', 'supply-layout'],
        },
        {
          id: 'WAYS',
          label: 'Outgoing circuits',
          domain: 'dc',
          direction: 'output',
          source_fact_ids: ['way-layout'],
        },
        {
          id: 'SENSE',
          label: 'Differential sense pair',
          domain: 'dc',
          direction: 'input',
          source_fact_ids: ['sense-layout'],
        },
      ],
    });
    const functions = panel.verified.engineering_profile!.functional_model!.functions;
    expect(functions.map(({ kind }) => kind)).toEqual(['distribution', 'monitor']);
    expect(
      functions.flatMap(({ interfaces }) =>
        interfaces.filter(({ port_id }) => port_id === 'source.feed').map(({ role }) => role),
      ),
    ).toEqual(['input', 'supply']);
    expect(panel.verified.ports?.filter(({ id }) => id === 'source.feed')).toHaveLength(1);

    const project = completeSyntheticEnergyFixture(1, 60, 100, 24).handoff;
    const run = ({
      ways = 2,
      branchAmps = [2, 3],
      branchFault = 500,
      verified = true,
      temperature = 25,
    } = {}) => {
      const input = structuredClone(project.input);
      delete input.requirements.operational_plan;
      const instances = input.architecture.installation.component_instances!;
      const fuse = instances.find(({ id }) => id === 'fuse')!;
      expect(fuse).toBeDefined();
      instances.push(
        { id: 'service-block', component_id: panel.verified.id, status: 'selected' },
        { ...fuse, id: 'lighting-protection' },
        { ...fuse, id: 'water-protection' },
        { ...fuse, id: 'auxiliary-protection' },
      );
      const functional = input.requirements.functional_engineering!;
      const fittedFeeder = functional.uses.find(
        ({ id }) => id === 'battery-use',
      )!.circuit_protection!;
      functional.uses.push(
        {
          id: 'block-use',
          instance_id: 'service-block',
          function_id: 'function.distribution',
          mode: 'distribution',
          direction: 'forward',
          input_voltage_v: 24,
          current_a: 5,
          temperature_point: 'ambient',
          temperature_c: temperature,
          branch_count: ways,
          circuit_protection: fittedFeeder,
          branch_circuits: branchAmps.map((current_a, index) => {
            const id = ['lighting', 'water', 'auxiliary'][index]!;
            return {
              id,
              voltage_v: 24,
              current_a,
              protection: {
                ...fittedFeeder,
                protective_instance_id: id + '-protection',
                prospective_fault_a: index === 1 ? branchFault : 500,
                assumption_id: id + '-route',
              },
            };
          }),
          conditions: [],
        },
        {
          id: 'onboard-meter',
          instance_id: 'service-block',
          function_id: 'function.monitor',
          mode: 'measurement',
          direction: 'forward',
          input_voltage_v: 24,
          temperature_point: 'ambient',
          temperature_c: temperature,
          conditions: [{ key: 'function_scope', unit: 'text', value: 'distribution' }],
        },
      );
      const passport = evaluateInstalledSystem(input, [
        ...project.catalog,
        verified ? panel.verified : panel.unverified,
      ]);
      return { input, result: passport.functional_engineering! };
    };
    const installed = run();
    const status = ({ result }: typeof installed, id: string) => {
      const check = result.checks.find((check) => check.id === id);
      expect(check).toBeDefined();
      return functionalCheckStatus(check!, result.version);
    };
    for (const id of ['branches', 'branch_protection', 'branch_budget', 'conductor_protection'])
      expect(status(installed, 'block-use.' + id)).toBe('satisfied');
    const tooMany = run({ ways: 3, branchAmps: [1, 2, 2] });
    const overBudget = run({ branchAmps: [3, 3] });
    const missingCircuit = run({ branchAmps: [2] });
    const excessFault = run({ branchFault: 50_000 });
    const unverified = run({ verified: false });
    const highAmbient = run({ temperature: 40 });
    expect(status(tooMany, 'block-use.branches')).toBe('blocked');
    expect(status(overBudget, 'block-use.branch_budget')).toBe('blocked');
    expect(status(missingCircuit, 'block-use.branch_protection')).toBe('unresolved');
    expect(status(excessFault, 'block-use.branch_protection')).toBe('blocked');
    expect(status(unverified, 'block-use.branches')).toBe('unresolved');
    expect(status(installed, 'onboard-meter.ambient')).toBe('satisfied');
    expect(status(highAmbient, 'block-use.ambient')).toBe('satisfied');
    expect(status(highAmbient, 'onboard-meter.ambient')).toBe('blocked');
    expect(status(unverified, 'onboard-meter.ambient')).toBe('unresolved');
    const ceiling = panel.verified.engineering_profile?.source_specification?.facts.find(
      ({ quantity }) => quantity === 'upstream_protection_max',
    );
    expect(ceiling?.normalized).toEqual({ value: 30, unit: 'A' });
    const standalone = await admitAuthoredHtmlFixture({
      manufacturer: 'Fictional Fleet Channel Equipment',
      model: 'Sixway Passive Service Block',
      code: 'SW-06',
      role: 'distribution_panel',
      format: 'table',
      rows: [
        ['Service block', 'Six independently protected ways'],
        ['Electrical circuit', 'FEED is the input group. WAYS is the group of six outgoing ways.'],
        ['Mandatory incoming circuit protection', 'A protective device above 40 A is prohibited.'],
        ['Feeder recommendation', 'The publisher recommends a 25 A fuse for the standard harness.'],
      ],
      fields: [
        ['function', 'supported_function', 'distribution', 'text', 'descriptive', 'none'],
        ['six-ways', 'branch_count', 6, 'count', 'descriptive', 'none'],
        [
          'maximum-incoming-protection',
          'upstream_protection_max',
          40,
          'A',
          'installation',
          'input',
        ],
        [
          'recommended-incoming-fuse',
          'upstream_protection_recommended',
          25,
          'A',
          'recommended',
          'input',
        ],
        [
          'feed-layout',
          'functional_terminal_role',
          'distribution.input',
          'text',
          'descriptive',
          'input',
        ],
        [
          'way-layout',
          'functional_terminal_role',
          'distribution.branches',
          'text',
          'descriptive',
          'output',
        ],
      ],
      ports: [
        {
          id: 'FEED',
          label: 'Supply group',
          domain: 'dc',
          direction: 'input',
          source_fact_ids: ['feed-layout'],
        },
        {
          id: 'WAYS',
          label: 'Outgoing group',
          domain: 'dc',
          direction: 'output',
          source_fact_ids: ['way-layout'],
        },
      ],
    });
    const draft = standalone.verified.engineering_profile!.source_specification!;
    const compareUpstreamMaximum = (value: number) =>
      compareEngineeringProperty(draft, {
        property_id: 'distribution.maximum_upstream_protection_a',
        predicate: 'at_most',
        mode: 'all',
        basis: 'installation',
        direction: 'input',
        electrical_domain: 'dc',
        unit: 'A',
        value,
        conditions: [],
      });
    const maximumOnly = {
      aboveRecommendation: compareUpstreamMaximum(30),
      atMaximum: compareUpstreamMaximum(40),
      aboveMaximum: compareUpstreamMaximum(41),
    };
    expect(maximumOnly.aboveRecommendation).toMatchObject({
      comparison: 'SATISFIED',
      status: 'UNRESOLVED',
      fact_ids: ['sw-06.maximum-incoming-protection'],
    });
    expect(maximumOnly.atMaximum.comparison).toBe('SATISFIED');
    expect(maximumOnly.aboveMaximum).toMatchObject({ comparison: 'BLOCKED', status: 'BLOCKED' });

    const control = project.catalog.find(({ id }) => id === 'fixture.operational.ocpd')!;
    const { engineering_verification_history: _history, ...protector } = control;
    const feederFuse = {
      ...protector,
      id: 'fixture.feeder.ocpd',
      product_role: 'fuse',
      source_refs: [{ id: 'fixture.feeder-nameplate', content_hash: 'sha256:' + 'a'.repeat(64) }],
      circuit_protection: {
        kind: 'fuse',
        form_factor: 'fixture-cartridge',
        protection_id: 'ocpd',
        applications: [
          {
            domain: 'dc',
            source_ref_ids: ['fixture.feeder-nameplate'],
            ambient_c: { min: 0, max: 50 },
            working_voltage_v: 60,
            continuous_a: 32,
            nominal_a: 40,
            standard: 'Independent synthetic comparison',
            use: 'primary',
            interruption: {
              prospective_a: { min: 100, max: 500 },
              voltage_v: { min: 12, max: 60 },
            },
          },
        ],
      },
    } satisfies ComponentLibraryRecord;
    const compareFitted = (
      admitted: typeof panel.verified,
      {
        boundPort = 'source.feed',
        verified = true,
        ambient = 25 as number | null,
        nameplate = true,
      } = {},
    ) => {
      const input = structuredClone(project.input);
      delete input.requirements.operational_plan;
      delete input.requirements.functional_engineering;
      const topology = input.architecture.power_topology;
      const nominalControl = nameplate
        ? feederFuse
        : {
            ...feederFuse,
            circuit_protection: {
              ...feederFuse.circuit_protection,
              applications: feederFuse.circuit_protection.applications.map(
                ({ nominal_a: _nameplate, ...application }) => application,
              ),
            },
          };
      const breaker = verified
        ? verifySyntheticRecord(nominalControl)
        : { ...nominalControl, verification_status: 'unverified' as const };
      const relation = breaker.conductive_relationships![0]!;
      input.architecture.installation.component_instances!.push(
        { id: 'panel', component_id: admitted.id, status: 'selected' },
        { id: 'panel-protector', component_id: breaker.id, status: 'selected' },
      );
      topology.bindings.push(
        { id: 'panel.in', instance_id: 'panel', port_id: boundPort, domain_id: 'house' },
        {
          id: 'ocpd.in',
          instance_id: 'panel-protector',
          port_id: relation.participants[0]!.id,
          domain_id: 'house',
        },
        {
          id: 'ocpd.out',
          instance_id: 'panel-protector',
          port_id: relation.participants[1]!.id,
          domain_id: 'house',
        },
      );
      topology.edges.push(
        { kind: 'wire', id: 'panel-feed', from: 'house', to: 'ocpd.in' },
        {
          kind: 'conductive',
          id: 'incoming-protector',
          from: 'ocpd.in',
          to: 'ocpd.out',
          instance_id: 'panel-protector',
          relationship_id: relation.id,
        },
        { kind: 'wire', id: 'panel-incoming', from: 'ocpd.out', to: 'panel.in' },
      );
      input.requirements.supplies.push({
        id: 'panel-supply',
        from: 'house',
        to: 'panel.in',
        edge_ids: ['panel-feed', 'incoming-protector', 'panel-incoming'],
        required_power_w: 48,
      });
      topology.installed_circuits = [
        {
          supply_id: 'panel-supply',
          protective_edge_id: 'incoming-protector',
          assumption_id: 'hypothetical',
          working_voltage_v: { min: 24, max: 24 },
          continuous_load_a: 2,
          ...(ambient === null ? {} : { ambient_c: ambient }),
          maximum_drop_v: 1,
          runs: [],
          sizing: {
            coverage_assumption_id: 'hypothetical',
            backfeed: 'unknown',
            cases: [
              {
                id: 'panel-service',
                direction: 'forward',
                sources: [{ binding_id: 'ocpd.out', envelope_id: 'undeclared-source-envelope' }],
                loads: [{ binding_id: 'panel.in', envelope_id: 'undeclared-load-envelope' }],
              },
            ],
            project_scope: 'feeder',
            feeder: {
              distribution_endpoint_id: 'panel.in',
              demands: [{ demand_id: 'panel.in', maximum_power_w: 48 }],
            },
          },
        },
      ];
      return evaluateInstalledSystem(input, [...project.catalog, admitted, breaker]);
    };
    const atCeiling = compareFitted(standalone.verified);
    const aboveCeiling = compareFitted(panel.verified);
    const wrongEndpoint = compareFitted(standalone.verified, { boundPort: 'source.ways' });
    const missingAuthority = compareFitted(standalone.verified, { verified: false });
    const missingNameplate = compareFitted(standalone.verified, { nameplate: false });
    const missingAmbient = compareFitted(panel.verified, { ambient: null });
    const outsideAmbient = compareFitted(panel.verified, { ambient: 51 });
    const comparison = (proof: typeof atCeiling) =>
      proof.decisions.find(
        ({ id }) => id === 'circuit:incoming-protector:upstream-protector-ceiling',
      );
    expect(comparison(atCeiling)).toMatchObject({
      status: 'satisfied',
      inputs: { protector_nameplate_a: 40, maximum_upstream_protection_a: 40 },
    });
    expect(atCeiling.result.warnings).toContainEqual(
      expect.objectContaining({ code: 'published_upstream_protector_recommendation' }),
    );
    expect(comparison(aboveCeiling)).toMatchObject({
      status: 'blocked',
      inputs: {
        protector_nameplate_a: 40,
        maximum_upstream_protection_a: 30,
        source_applicability: [
          expect.objectContaining({
            conditions: expect.arrayContaining([
              expect.objectContaining({
                key: 'ambient_temperature_c',
                status: 'covered',
              }),
            ]),
          }),
        ],
      },
    });
    expect(comparison(wrongEndpoint)?.status).toBe('unresolved');
    expect(comparison(missingAuthority)?.status).toBe('unresolved');
    expect(comparison(missingNameplate)?.status).toBe('unresolved');
    expect(comparison(missingAmbient)?.status).toBe('unresolved');
    expect(comparison(outsideAmbient)?.status).toBe('unresolved');
    expect(atCeiling.result.status).not.toBe('satisfied');
    captureEngineeringProof('ordinary-fitted-distribution-ways', {
      manufacturer_review: panel.review,
      admitted_product: panel.verified,
      support_catalog: project.catalog,
      upstream_maximum_diagnostic: {
        publication_review: standalone.review,
        admitted_product: standalone.verified,
        cases: maximumOnly,
      },
      cases: {
        installed,
        tooMany,
        overBudget,
        missingCircuit,
        excessFault,
        unverified,
        highAmbient,
      },
    });
    captureEngineeringProof('ordinary-distribution-upstream-protection', {
      panel_publications: [panel.review, standalone.review],
      protector_fixture: verifySyntheticRecord(feederFuse),
      atCeiling,
      aboveCeiling,
      wrongEndpoint,
      missingAuthority,
      missingNameplate,
      missingAmbient,
      outsideAmbient,
    });
  });

  it('uses explicit reviewed terminal roles for a fitted shunt monitor and a controlled disconnect', async () => {
    const publish = (
      model: string,
      code: string,
      role: 'monitor' | 'disconnect',
      rows: readonly (readonly [string, string])[],
      fields: readonly PublishedFunctionalFact[],
      ports: NonNullable<AuthoredDraftProposal['draft']['ports']>,
    ) =>
      admitAuthoredHtmlFixture({
        manufacturer: 'Fictional Narrows Instruments',
        format: 'table',
        model,
        code,
        role,
        rows,
        fields,
        ports,
        localFunctionId: 'published-function',
      });
    const meter = await publish(
      'Narrows Current Meter',
      'NM-44',
      'monitor',
      [
        ['Function', 'Measures battery current through the remote shunt.'],
        ['PWR terminals', 'Supply the meter electronics between 18 and 30 VDC.'],
        ['Minimum operating supply', 'The meter requires at least 18 VDC at PWR.'],
        ['SIG terminals', 'Read the shunt voltage. The nominal 200 A element develops 50 mV.'],
        ['Measurement operating range', '−80 to +80 A at an ambient temperature of 0 to 35 °C.'],
        ['Measurement magnitude limit', '100 A'],
      ],
      [
        ['function', 'supported_function', 'monitor', 'text', 'descriptive', 'none'],
        [
          'supply-role',
          'functional_terminal_role',
          'monitor.supply',
          'text',
          'descriptive',
          'input',
        ],
        ['sense-role', 'functional_terminal_role', 'monitor.sense', 'text', 'descriptive', 'input'],
        ['supply-voltage', 'input_voltage_range', { min: 18, max: 30 }, 'V', 'operating', 'input'],
        ['supply-minimum', 'minimum_supply_voltage', 18, 'V', 'operating', 'input'],
        ['current', 'reference_shunt_current', 200, 'A', 'nominal', 'none'],
        ['drop', 'reference_shunt_drop', 50, 'mV', 'nominal', 'none'],
        [
          'measurement-range',
          'measurement_current_range',
          { min: -80, max: 80 },
          'A',
          'operating',
          'input',
          [{ key: 'ambient_temperature_c', unit: 'degC', value: { min: 0, max: 35 } }],
        ],
        ['measurement', 'shunt_measurement_max', 100, 'A', 'absolute', 'input'],
      ],
      [
        {
          id: 'PWR',
          label: 'Meter supply',
          domain: 'dc',
          direction: 'input',
          voltage_v: { min: 18, max: 30 },
          source_fact_ids: ['supply-role', 'supply-voltage'],
        },
        {
          id: 'SIG',
          label: 'Shunt sense',
          domain: 'dc',
          direction: 'input',
          source_fact_ids: ['sense-role', 'current', 'drop'],
        },
      ],
    );
    const relay = await publish(
      'Narrows Controlled Disconnect',
      'ND-46',
      'disconnect',
      [
        ['Function', 'Opens or closes the line between common terminals J1 and J2.'],
        ['J1 terminals', 'First side of the bidirectional passive contact.'],
        ['J2 terminals', 'Second side of the bidirectional passive contact.'],
        ['Contact ratings', 'Maximum contact voltage 48 VDC and 40 A continuous.'],
        ['Control supply', '24 VDC nominal, operates from 20 to 28 VDC. Automatic or manual mode.'],
        [
          'Low sense voltage response',
          'Open at 20 VDC after the low condition persists for 5 seconds.',
        ],
      ],
      [
        ['function', 'supported_function', 'switch', 'text', 'descriptive', 'none'],
        [
          'contact-a-role',
          'functional_terminal_role',
          'disconnect.contact_a',
          'text',
          'descriptive',
          'bidirectional',
        ],
        [
          'contact-b-role',
          'functional_terminal_role',
          'disconnect.contact_b',
          'text',
          'descriptive',
          'bidirectional',
        ],
        ['contact-current', 'contact_current', 40, 'A', 'continuous', 'bidirectional'],
        ['contact-voltage', 'max_contact_voltage', 48, 'V', 'absolute', 'bidirectional'],
        ['control-class', 'control_nominal_voltage', 24, 'V', 'nominal', 'input'],
        [
          'control-range',
          'control_operating_voltage_range',
          { min: 20, max: 28 },
          'V',
          'operating',
          'input',
        ],
        [
          'switch-modes',
          'switching_modes',
          'Automatic or manual mode',
          'text',
          'descriptive',
          'none',
        ],
        [
          'low-trigger',
          'open_low_voltage',
          20,
          'V',
          'operating',
          'input',
          [{ key: 'duration_s', unit: 's', value: 5 }],
        ],
      ],
      [
        {
          id: 'J1',
          label: 'First contact side',
          domain: 'dc',
          direction: 'bidirectional',
          source_fact_ids: ['contact-a-role'],
        },
        {
          id: 'J2',
          label: 'Second contact side',
          domain: 'dc',
          direction: 'bidirectional',
          source_fact_ids: ['contact-b-role'],
        },
      ],
    );
    const grouping = (record: typeof meter.verified) =>
      record.engineering_profile?.functional_model?.functions[0]?.interfaces.map(
        ({ role, port_id, physical_terminal_group_id }) => [
          role,
          port_id,
          physical_terminal_group_id,
        ],
      );
    expect(grouping(meter.verified)).toEqual([
      ['supply', 'source.pwr', 'PWR'],
      ['sense', 'source.sig', 'SIG'],
    ]);
    expect(grouping(relay.verified)).toEqual([
      ['contact_a', 'source.j1', 'J1'],
      ['contact_b', 'source.j2', 'J2'],
    ]);

    const project = completeSyntheticEnergyFixture(1, 60, 100, 24).handoff;
    const run = (
      dwell: number,
      closed: boolean,
      calibrated: boolean,
      verified: boolean,
      { supplyV = 24, measuredA = 2.5, ambient = 25 as number | null, contactA = 2.5 } = {},
    ) => {
      const input = structuredClone(project.input);
      delete input.requirements.operational_plan;
      input.architecture.installation.component_instances!.push(
        { id: 'monitor', component_id: meter.verified.id, status: 'selected' },
        { id: 'disconnect', component_id: relay.verified.id, status: 'selected' },
      );
      const functional = input.requirements.functional_engineering!;
      const batteryUse = functional.uses.find(({ id }) => id === 'battery-use')!;
      functional.uses.push(
        {
          id: 'monitor-use',
          instance_id: 'monitor',
          function_id: 'function.monitor',
          mode: 'measurement',
          direction: 'forward',
          input_voltage_v: supplyV,
          measured_current_a: measuredA,
          measured_drop_mv: (measuredA * 50) / 200,
          temperature_point: 'ambient',
          ...(ambient !== null ? { temperature_c: ambient } : {}),
          installed_shunt: {
            current_a: 200,
            drop_mv: 50,
            configured: true,
            zero_calibrated: calibrated,
          },
          conditions: [],
        },
        {
          id: 'switch-use',
          instance_id: 'disconnect',
          function_id: 'function.disconnect',
          mode: 'switching',
          direction: 'forward',
          input_voltage_v: 24,
          current_a: contactA,
          automatic_switch: {
            control_voltage_v: 24,
            sensed_voltage_v: 19,
            steady_duration_s: dwell,
            control_mode: 'automatic',
          },
          switch_closed: closed,
          conditions: [],
        },
      );
      functional.connections = [
        {
          id: 'battery-sense',
          from_use_id: 'battery-use',
          to_use_id: 'monitor-use',
          kind: 'measurement',
          measurement_polarity: 'positive_forward',
          from_port_id: 'source.batt',
          to_port_id: 'source.sig',
          installation: {
            version: 'functional-connection-installation.v1',
            from_terminal_group_id: 'BATT',
            to_terminal_group_id: 'SIG',
            voltage_v: 24,
            current_a: 2.5,
            protection: batteryUse.circuit_protection!,
          },
        },
      ];
      return evaluateInstalledSystem(input, [
        ...project.catalog,
        verified ? meter.verified : meter.unverified,
        verified ? relay.verified : relay.unverified,
      ]);
    };
    const selected = run(5, false, true, true);
    for (const [use, record] of [
      ['monitor-use', meter.verified],
      ['switch-use', relay.verified],
    ] as const) {
      const decision = selected.decisions.find(({ id }) => id === `functional:${use}.authority`);
      const refs = decision?.evidence_refs.map(({ evidence_id }) => evidence_id);
      const evidence = selected.examined_evidence.filter(({ id }) => refs?.includes(id));
      expect(evidence).toHaveLength(1);
      expect(evidence[0]).toMatchObject({
        component_id: record.id,
        path: 'engineering_profile.source_specification.facts.published-function',
        engineering_use: { state: 'accepted_input' },
        source_native: {
          state: 'retained_source_fact',
          content_digest:
            record.engineering_profile!.source_specification!.sources[0]!.content_digest,
        },
      });
    }
    const premature = run(4, false, false, true);
    const wrongState = run(5, true, true, true);
    const unverified = run(5, false, true, false);
    const missingAmbient = run(5, false, true, true, { ambient: null });
    const outsideAmbient = run(5, false, true, true, { ambient: 40 });
    const aboveLimit = run(5, false, true, true, { ambient: null, measuredA: -101 });
    const wrongSupply = run(5, false, true, true, { supplyV: 17 });
    const overSupply = run(5, false, true, true, { supplyV: 31 });
    const excessContactDuty = run(4, false, true, true, { contactA: 41 });
    const check = (passport: typeof selected, id: string) => {
      const result = passport.functional_engineering!;
      const value = result.checks.find((check) => check.id === id);
      expect(value).toBeDefined();
      return functionalCheckStatus(value!, result.version);
    };
    for (const id of [
      'monitor-use.input_voltage',
      'monitor-use.shunt_configuration',
      'monitor-use.measurement_limit',
      'monitor-use.measurement_range',
      'monitor-use.calibration',
      'battery-sense.relationship',
    ])
      expect(check(selected, id)).toBe('satisfied');
    expect(check(selected, 'switch-use.automatic_state')).toBe('satisfied');
    expect(check(premature, 'switch-use.automatic_state')).toBe('unresolved');
    expect(check(premature, 'monitor-use.calibration')).toBe('unresolved');
    expect(check(wrongState, 'switch-use.automatic_state')).toBe('blocked');
    expect(check(unverified, 'switch-use.automatic_state')).toBe('unresolved');
    expect(check(unverified, 'monitor-use.measurement_limit')).toBe('unresolved');
    expect(check(unverified, 'monitor-use.minimum_supply_voltage')).toBe('unresolved');
    for (const held of [missingAmbient, outsideAmbient]) {
      expect(check(held, 'monitor-use.measurement_range')).toBe('unresolved');
      expect(check(held, 'monitor-use.measurement_limit')).toBe('satisfied');
      expect(check(held, 'monitor-use.input_voltage')).toBe('satisfied');
    }
    expect(check(aboveLimit, 'monitor-use.measurement_range')).toBe('unresolved');
    expect(check(aboveLimit, 'monitor-use.measurement_limit')).toBe('blocked');
    expect(check(wrongSupply, 'monitor-use.input_voltage')).toBe('blocked');
    expect(check(wrongSupply, 'monitor-use.minimum_supply_voltage')).toBe('blocked');
    expect(check(overSupply, 'monitor-use.input_voltage')).toBe('blocked');
    expect(check(overSupply, 'monitor-use.minimum_supply_voltage')).toBe('satisfied');
    expect(check(excessContactDuty, 'switch-use.contact_current')).toBe('blocked');
    expect(check(excessContactDuty, 'switch-use.automatic_state')).toBe('unresolved');
    expect(selected.result.warnings).toContainEqual(
      expect.objectContaining({
        code: 'published_rating_conditions_unstated',
        message: expect.stringContaining('switch-use.contact_current'),
      }),
    );
    const measurementRating = selected.functional_engineering!.checks.find(
      ({ id }) => id === 'monitor-use.measurement_range',
    )!.rating_applicability;
    expect(measurementRating?.ratings).toMatchObject([
      {
        fact_id: 'nm-44.measurement-range',
        state: 'applied',
        conditions: [{ status: 'covered', operating: 25, value: { min: 0, max: 35 } }],
      },
    ]);
    captureEngineeringProof('ordinary-fitted-functional-terminal-roles', {
      meter: meter.review,
      relay: relay.review,
      passport: selected,
      held_calibration: premature.functional_engineering,
      incorrect_switch_state: wrongState.functional_engineering,
      before_engineering_verification: unverified.functional_engineering,
      unconfirmed_measurement_ambient: missingAmbient.functional_engineering,
      outside_measurement_ambient: outsideAmbient.functional_engineering,
      independent_measurement_excess: aboveLimit.functional_engineering,
      incompatible_supply: wrongSupply.functional_engineering,
      independent_contact_excess: excessContactDuty.functional_engineering,
    });
  });

  it('dispatches an ordinary reviewed charger through the fitted battery hard charge limit', async () => {
    const publication = [
      '<h2>EX-1 regulated DC charger installation sheet</h2>',
      '<p>This unit charges a battery from a DC supply. Feed the input pair with 10 to 16 VDC.</p>',
      '<p>The battery pair operates from 22 to 28 VDC. Continuous charge delivery is 20 A.</p>',
    ].join('');
    const prepared = await prepare('10 A', '', await root(), publication);
    const capture = prepared.acquisition.seed_capture;
    const digest = capture.artifact.content_digest!;
    const locator = 'Regulated DC charger installation sheet';
    const fact = (
      id: string,
      quantity: string,
      value: SourceGroundedFact['normalized']['value'],
      unit: string,
      basis: SourceGroundedFact['basis'],
      direction: SourceGroundedFact['direction'],
    ): SourceGroundedFact => ({
      id,
      quantity,
      basis,
      direction,
      electrical_domain: direction === 'none' ? 'none' : 'dc',
      mode: 'charge',
      original: {
        value: JSON.stringify(value),
        unit,
        presentation: 'source_value_reconstruction',
      },
      normalized: { value, unit },
      normalization: 'identity',
      source_id: 'charger.publication',
      locator,
      context_digest: digest,
      conditions: [],
      unresolved_conditions: [],
      disposition: 'retained_source_fact',
    });
    const inputs = { min: 10, max: 16 };
    const outputs = { min: 22, max: 28 };
    const facts = [
      fact('charger.role', 'supported_function', 'dccharger', 'text', 'descriptive', 'none'),
      fact('charger.input', 'input_voltage_range', inputs, 'V', 'operating', 'input'),
      fact('charger.output', 'output_voltage_range', outputs, 'V', 'operating', 'output'),
      fact('charger.current', 'charge_current', 20, 'A', 'continuous', 'output'),
    ];
    const proposal: AuthoredDraftProposal = {
      version: 'authored-draft-proposal.v1',
      draft: {
        version: 'source-grounded-draft.v2',
        authority: 'codex_prepared_unreviewed',
        product: {
          id: 'example-manufacturer.ex-1',
          manufacturer: intake.manufacturer,
          model: intake.product_model,
          manufacturer_part_number: 'EX-1',
          hardware_revision: null,
          role_proposal: {
            product_role: 'charger',
            category: 'other',
            source_fact_ids: ['charger.role'],
          },
        },
        intended_use: 'Fictional fitted charge application',
        sources: [
          {
            id: 'charger.publication',
            url: capture.artifact.final_uri!,
            ...fixtureCitation(prepared),
            model: intake.product_model,
            retrieved_at: capture.artifact.retrieved_at!,
            content_digest: digest,
            document_revision: null,
            identity_locator: locator,
            rights: 'metadata_and_limited_facts_only',
            redistribution_grant: 'not_established',
          },
        ],
        facts,
        holds: [],
        ports: [
          {
            id: 'IN',
            label: 'Input pair',
            domain: 'dc',
            direction: 'input',
            voltage_v: inputs,
            source_fact_ids: ['charger.input'],
          },
          {
            id: 'BATT',
            label: 'Battery pair',
            domain: 'dc',
            direction: 'output',
            voltage_v: outputs,
            source_fact_ids: ['charger.output'],
          },
        ],
      },
      proofs: [
        {
          source_id: 'charger.publication',
          locator,
          context_digest: digest,
          start_byte: 0,
          end_byte: capture.source!.body.bytes.length,
        },
      ],
    };
    const charger = await admitAuthoredFixture(prepared, proposal);
    const storagePrepared = await prepareHtmlProduct(
      'Fictional Heather Storage Pack',
      'HT-32',
      [
        ['Product Role', 'Battery'],
        ['Nominal battery voltage', '24 V'],
        ['Nominal battery capacity', '100 Ah'],
        ['Nominal battery energy', '2400 Wh'],
        ['Maximum continuous charge current', '8 A'],
        ['Battery charging voltage range', '22 to 28 VDC'],
        ['Absorption target at the battery terminals', '26.4 to 27.6 VDC'],
        ['Maximum configured charge voltage', '28.8 VDC'],
        ['Battery float voltage range', '25.2 to 25.6 VDC'],
        ['Cell chemistry', 'Lithium iron phosphate (LiFePO4)'],
        ['Battery terminal operating range', '20 to 29 VDC'],
        ['Battery cell charge temperature', '5 to 40 °C at the cell'],
        ['Battery cell discharge temperature', '-10 to 45 °C at the cell'],
        ['Battery high voltage cutoff', '29 VDC'],
        ['Battery discharge voltage cutoff', '20 VDC'],
        ['Battery low-voltage reconnect threshold', '22 VDC'],
        ['Battery BMS charging overcurrent protection limit', '14 A'],
        ['Continuous discharge current', '90 A'],
        ['Peak discharge current', '110 A for 10 seconds'],
        ['Recommended charging current', '6 A'],
        ['Recommended charging current interval', '2 to 6 A'],
        ['Maximum batteries in series', '1'],
        ['Maximum units in parallel', '1'],
        ['DC bidirectional power port terminal', '20 to 29 VDC'],
        ['Energy storage at DC port terminal', 'Stores and delivers DC energy'],
      ],
      'Fictional Heather Storage',
      'table',
      'engineering-ingestion-contract.v5',
      await root(),
    );
    const batteryCapture = storagePrepared.acquisition.seed_capture;
    const batteryDigest = batteryCapture.artifact.content_digest!;
    const batteryLocator = 'Heather product specifications';
    const batterySource = 'battery.publication';
    const citedValues = new Map([
      ['storage.energy', '2400 Wh'],
      ['storage.absorption', '26.4 to 27.6 VDC'],
      ['storage.ceiling', '28.8 VDC'],
      ['storage.float', '25.2 to 25.6 VDC'],
      ['storage.chemistry', 'Lithium iron phosphate (LiFePO4)'],
      ['storage.guidance', '2 to 6 A'],
    ]);
    const batteryBytes = Buffer.from(batteryCapture.source!.body.bytes);
    const batteryFacts = [
      fact('storage.role', 'supported_function', 'battery', 'text', 'descriptive', 'none'),
      fact('storage.voltage', 'nominal_voltage', 24, 'V', 'nominal', 'bidirectional'),
      fact('storage.capacity', 'capacity', 100, 'Ah', 'nominal', 'bidirectional'),
      fact('storage.energy', 'energy', 2400, 'Wh', 'nominal', 'bidirectional'),
      fact(
        'storage.range',
        'operating_voltage_range',
        { min: 20, max: 29 },
        'V',
        'operating',
        'bidirectional',
      ),
      fact('storage.charge', 'charge_current', 8, 'A', 'continuous', 'input'),
      fact(
        'storage.guidance',
        'charge_current_recommendation_range',
        { min: 2, max: 6 },
        'A',
        'recommended',
        'input',
      ),
      fact(
        'storage.absorption',
        'bulk_absorption_range',
        { min: 26.4, max: 27.6 },
        'V',
        'operating',
        'input',
      ),
      fact('storage.ceiling', 'charge_voltage_max', 28.8, 'V', 'absolute', 'input'),
      fact(
        'storage.float',
        'float_voltage_range',
        { min: 25.2, max: 25.6 },
        'V',
        'recommended',
        'input',
      ),
      fact('storage.chemistry', 'chemistry', 'LiFePO4', 'text', 'descriptive', 'none'),
      fact('storage.discharge', 'discharge_current', 90, 'A', 'continuous', 'output'),
      {
        ...fact(
          'storage.charge-cell',
          'battery_cell_charge_range',
          { min: 5, max: 40 },
          'degC',
          'operating',
          'none',
        ),
        conditions: [{ key: 'measurement_point', unit: 'text', value: 'battery_cell' }],
      },
      {
        ...fact(
          'storage.discharge-cell',
          'discharge_temperature_range',
          { min: -10, max: 45 },
          'degC',
          'operating',
          'none',
        ),
        conditions: [{ key: 'measurement_point', unit: 'text', value: 'battery_cell' }],
      },
      fact('storage.charge-cutoff', 'bms_high_voltage_cutoff', 29, 'V', 'protection', 'input'),
      fact(
        'storage.discharge-cutoff',
        'bms_discharge_voltage_cutoff',
        20,
        'V',
        'protection',
        'output',
      ),
      {
        ...fact('storage.reconnect', 'bms_reconnect_voltage', 22, 'V', 'protection', 'input'),
        conditions: [{ key: 'trip_kind', unit: 'text', value: 'low_voltage' }],
      },
    ].map((entry) => {
      const wording = citedValues.get(entry.id);
      if (wording !== undefined && !batteryBytes.includes(Buffer.from(wording)))
        throw Error('Missing exact published value for ' + entry.id);
      return {
        ...entry,
        mode: 'all',
        source_id: batterySource,
        locator: wording ? 'Retained specification row ' + entry.id : batteryLocator,
        context_digest: batteryDigest,
        original: wording ? { ...entry.original, source_literal: wording } : entry.original,
      };
    });
    const battery = await admitAuthoredFixture(
      storagePrepared,
      {
        version: 'authored-draft-proposal.v1',
        draft: {
          version: 'source-grounded-draft.v2',
          authority: 'codex_prepared_unreviewed',
          product: {
            id: 'fictional-heather-storage.ht-32',
            manufacturer: storagePrepared.intake.manufacturer,
            model: storagePrepared.intake.product_model,
            manufacturer_part_number: 'HT-32',
            hardware_revision: null,
            role_proposal: {
              product_role: 'battery',
              category: 'battery',
              source_fact_ids: ['storage.role'],
            },
          },
          intended_use: 'Fictional fitted storage application',
          sources: [
            {
              id: batterySource,
              url: batteryCapture.artifact.final_uri!,
              publisher: storagePrepared.intake.manufacturer,
              model: storagePrepared.intake.product_model,
              retrieved_at: batteryCapture.artifact.retrieved_at!,
              content_digest: batteryDigest,
              document_revision: null,
              identity_locator: batteryLocator,
              rights: 'metadata_and_limited_facts_only',
              redistribution_grant: 'not_established',
            },
          ],
          facts: batteryFacts,
          holds: [],
          ports: [
            {
              id: 'BATT',
              label: 'Battery terminals',
              domain: 'dc',
              direction: 'bidirectional',
              voltage_v: { min: 20, max: 29 },
              source_fact_ids: ['storage.range'],
            },
          ],
        },
        proofs: [
          {
            source_id: batterySource,
            locator: batteryLocator,
            context_digest: batteryDigest,
            start_byte: 0,
            end_byte: batteryCapture.source!.body.bytes.length,
          },
          ...[...citedValues.keys()].map((id) => ({
            source_id: batterySource,
            locator: 'Retained specification row ' + id,
            context_digest: batteryDigest,
            start_byte: 0,
            end_byte: batteryBytes.length,
          })),
        ],
      },
      [
        'battery.charge_current.maximum_continuous_a',
        'battery.charge_current.protection_limit_a',
        'battery.charging_voltage_range_v',
        'conditional_engineering',
      ],
    );
    expect(battery.verified.engineering_profile?.property_bindings).toContainEqual({
      fact_id: 'storage.guidance',
      property_id: 'battery.recommended_charge_current_range_a',
    });
    expect(battery.verified.battery?.charge_current?.recommended_a).toBeUndefined();
    const fixture = completeSyntheticEnergyFixture(
      2,
      80,
      100,
      24,
      { kind: 'vehicle', start_h: 0, end_h: 2, input_w: 400, initial_soc: 0.5 },
      undefined,
      undefined,
      true,
    );
    const evaluate = (
      limit: number,
      verifiedCharger = true,
      premises: { source_w?: number; battery_cell_c?: number; recovery_v?: number } = {},
    ) => {
      const input = structuredClone(fixture.handoff.input);
      const installation = input.architecture.installation;
      const bank = input.requirements.battery_banks[0]!;
      for (const entry of installation.component_instances!) {
        if (entry.id === 'storage') entry.component_id = battery.verified.id;
        if (entry.id === 'charging.aux') entry.component_id = charger.verified.id;
      }
      bank.fitted_basis = {
        instance_id: 'storage',
        assumption_id: 'hypothetical',
        members: [
          {
            unit_id: 'project.heather-installed-pack',
            component_id: battery.verified.id,
            publication_applicability: 'confirmed',
            observed_terminal_voltage_v: 24,
          },
        ],
        charge: {
          version: 'conditional-battery-charge.v1',
          operating_envelope: 'established',
          observed_terminal_voltage_v: 24,
        },
      };
      const plan = input.requirements.operational_plan!;
      if (premises.source_w !== undefined)
        plan.sources[0]!.intervals[0]!.input_power_w = premises.source_w;
      const batteryUse = input.requirements.functional_engineering!.uses.find(
        ({ id }) => id === 'battery-use',
      )!;
      if (premises.battery_cell_c !== undefined) batteryUse.temperature_c = premises.battery_cell_c;
      if (premises.recovery_v !== undefined)
        batteryUse.bms_state = {
          ...batteryUse.bms_state,
          recovery_requested: true,
          previous_trip: 'low_voltage',
          recovery_voltage_v: premises.recovery_v,
        };
      plan.version = 'operational-plan.v2';
      plan.charging_control = {
        version: 'shared-charging-control.v1',
        bank_id: 'storage',
        assumption_id: 'hypothetical',
        coordination: 'battery_current_feedback',
        load_step_response: 'confirmed',
        bms_response: 'confirmed',
        sources: [
          {
            source_id: 'aux',
            voltage_target_v: 27,
            stage: 'bulk',
            reverse_current_blocking: 'confirmed',
          },
        ],
        intervals: [{ start_h: 0, end_h: 2, battery_current_limit_a: limit, charge_enabled: true }],
      };
      const catalog = fixture.handoff.catalog.map((record) =>
        record.id === 'fixture.operational.ocpd'
          ? record
          : record.conditional_engineering?.kind === 'battery_bank'
            ? battery.verified
            : verifiedCharger
              ? charger.verified
              : charger.unverified,
      );
      return evaluateInstalledSystem(input, catalog);
    };
    const functionalDecision = (
      report: NonNullable<ReturnType<typeof evaluate>['operational_adequacy']>,
      suffix: string,
    ) => {
      const trace = report.dispatched_checks[0]?.trace as
        { functional_engineering?: FunctionalEngineeringResult } | undefined;
      const functional = trace?.functional_engineering;
      const check = functional?.checks.find(({ id }) => id.endsWith(suffix));
      return check && functionalCheckStatus(check, functional!.version);
    };
    const cases = [
      { limit: 6, source_w: 400, expectedCurrent: 6, code: 'battery.charge_acceptance.pass' },
      {
        limit: 8,
        source_w: 400,
        expectedCurrent: 8,
        code: 'battery.charge_acceptance.recommended_exceeded',
      },
      {
        limit: 12,
        source_w: 400,
        expectedCurrent: 10,
        code: 'battery.charge_acceptance.maximum_continuous_exceeded',
      },
      {
        limit: 18,
        source_w: 580,
        expectedCurrent: 16,
        code: 'battery.charge_acceptance.protection_limit_exceeded',
      },
    ].map(({ limit, source_w, expectedCurrent, code }) => {
      const passport = evaluate(limit, true, { source_w });
      const report = passport.operational_adequacy!;
      const trace = report.dispatched_checks[0]?.trace as
        | {
            conditional_battery_charge_acceptance?: {
              code: string;
              currentBalance?: { battery_charge_a?: number };
            };
            functional_engineering?: { checks: readonly { id: string; truth: string }[] };
          }
        | undefined;
      expect(
        trace?.conditional_battery_charge_acceptance?.code,
        JSON.stringify({ causes: report.causes, sources: report.source_metrics }),
      ).toBe(code);
      expect(
        trace?.conditional_battery_charge_acceptance?.currentBalance?.battery_charge_a,
      ).toBeCloseTo(expectedCurrent);
      expect(
        trace?.functional_engineering?.checks.find(({ id }) =>
          id.endsWith('charger-use.programmed_current'),
        )?.truth,
      ).toBe('YES');
      expect(functionalDecision(report, 'charger-use.real_power')).toBe('satisfied');
      expect(functionalDecision(report, 'battery-use.temperature')).toBe('satisfied');
      return { limit, report };
    });
    const pending = evaluate(6, false).operational_adequacy!;
    expect(pending.causes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          subject: 'review:charging.aux',
          input: 'product_review_required',
        }),
      ]),
    );
    const cold = evaluate(6, true, { battery_cell_c: 4 }).operational_adequacy!;
    const atReconnect = evaluate(6, true, { recovery_v: 22 }).operational_adequacy!;
    const aboveReconnect = evaluate(6, true, { recovery_v: 22.1 }).operational_adequacy!;
    expect(functionalDecision(cold, 'battery-use.temperature')).toBe('blocked');
    expect(functionalDecision(atReconnect, 'battery-use.bms_restore')).toBe('blocked');
    expect(functionalDecision(aboveReconnect, 'battery-use.bms_restore')).toBe('satisfied');
    const checkChargeSettings = (maxVoltage: number, chemistry: string, verified = true) => {
      const input = structuredClone(fixture.handoff.input);
      delete input.requirements.operational_plan;
      for (const entry of input.architecture.installation.component_instances!) {
        if (entry.id === 'storage') entry.component_id = battery.verified.id;
        if (entry.id === 'charging.aux') entry.component_id = charger.verified.id;
      }
      const functional = input.requirements.functional_engineering!;
      const receiving = functional.uses.find(({ id }) => id === 'battery-use')!;
      const supplying = functional.uses.find(({ id }) => id === 'charger-use')!;
      receiving.mode = 'charge';
      receiving.current_a = 6;
      supplying.charger_settings = {
        chemistry,
        max_voltage_v: maxVoltage,
        max_current_a: 6,
        equalization: false,
        temperature_compensation: false,
      };
      functional.connections = [
        {
          id: 'fitted-charge-link',
          kind: 'charging',
          from_use_id: supplying.id,
          from_port_id: 'source.batt',
          to_use_id: receiving.id,
          to_port_id: 'source.batt',
          installation: {
            version: 'functional-connection-installation.v1',
            from_terminal_group_id: 'BATT',
            to_terminal_group_id: 'BATT',
            voltage_v: 24,
            current_a: 6,
            protection: receiving.circuit_protection!,
          },
        },
      ];
      const catalog = fixture.handoff.catalog.map((record) =>
        record.id === 'fixture.operational.ocpd'
          ? record
          : record.conditional_engineering?.kind === 'battery_bank'
            ? verified
              ? battery.verified
              : battery.unverified
            : charger.verified,
      );
      return { input, result: evaluateInstalledSystem(input, catalog).functional_engineering! };
    };
    const setpointCases = {
      absorption: checkChargeSettings(27, 'LiFePO4'),
      floatAsAbsorption: checkChargeSettings(25.4, 'LiFePO4'),
      exceedsAbsolute: checkChargeSettings(29, 'LiFePO4'),
      incompatibleChemistry: checkChargeSettings(27, 'AGM'),
      unverifiedBattery: checkChargeSettings(27, 'LiFePO4', false),
    };
    expect(
      battery.verified.engineering_profile?.source_specification?.facts.find(
        ({ quantity }) => quantity === 'float_voltage_range',
      )?.normalized,
    ).toEqual({ value: { min: 25.2, max: 25.6 }, unit: 'V' });
    expect(battery.verified.battery?.nominal_energy_wh).toBe(2400);
    const chargeLink = (name: keyof typeof setpointCases, check: string) => {
      const { result } = setpointCases[name];
      return functionalCheckStatus(
        result.checks.find(({ id }) => id === 'fitted-charge-link.' + check)!,
        result.version,
      );
    };
    expect(chargeLink('absorption', 'installation')).toBe('satisfied');
    expect(chargeLink('absorption', 'charge_setpoint')).toBe('satisfied');
    expect(chargeLink('absorption', 'charge_voltage')).toBe('satisfied');
    expect(chargeLink('floatAsAbsorption', 'charge_setpoint')).toBe('blocked');
    expect(chargeLink('floatAsAbsorption', 'charge_voltage')).toBe('satisfied');
    expect(chargeLink('exceedsAbsolute', 'charge_voltage')).toBe('blocked');
    expect(chargeLink('incompatibleChemistry', 'chemistry')).toBe('blocked');
    expect(chargeLink('unverifiedBattery', 'charge_setpoint')).toBe('unresolved');
    captureEngineeringProof('ordinary-fitted-charger-battery', {
      charger: charger.review,
      battery: battery.review,
      cases,
      charger_before_verification: pending,
      operating_boundaries: { cold, atReconnect, aboveReconnect },
      fitted_charge_settings: setpointCases,
    });
  }, 240_000);

  it.each([
    ['fuse', 'primary', 'dc'],
    ['fuse', 'supplemental', 'ac'],
    ['breaker', 'primary', 'dc'],
    ['breaker', 'primary', 'ac'],
    ['fuse_holder', 'passive', 'dc'],
  ] as const)(
    'reviews and verifies synthetic %s %s %s through the existing lifecycle',
    async (kind, use, domain) => {
      const storage = await root();
      const prepared = await prepare('10 A', '', await root());
      const { runtime } = service(storage, prepared);
      const store = new FileIngestionJobStore(storage);
      const job = await createReviewReady(runtime);
      const read = () => store.loadVersioned(job.id);
      const capture = prepared.acquisition.seed_capture;
      const digest = capture.artifact.content_digest!;
      const locator = 'Invented protection statement';
      const fact = (
        id: string,
        quantity: string,
        value: number | string,
        unit: string,
        basis: SourceGroundedFact['basis'],
      ): SourceGroundedFact => ({
        id,
        quantity,
        basis,
        mode: 'protection',
        direction: 'none',
        electrical_domain: domain,
        original: {
          value: JSON.stringify(value),
          unit,
          presentation: 'source_value_reconstruction',
        },
        normalized: { value, unit },
        normalization: 'identity',
        source_id: 'fixture.source',
        locator,
        context_digest: digest,
        conditions: [],
        unresolved_conditions: [],
        disposition: 'retained_source_fact',
      });
      const facts = [
        fact('fixture.nominal', 'nominal_current', 10, 'A', 'nominal'),
        fact('fixture.voltage', 'voltage_rating', 24, 'V', 'nominal'),
        {
          ...fact('fixture.inactive', 'voltage_rating', 48, 'V', 'nominal'),
          mode: 'unconfirmed_alternate_mode',
        },
      ];
      const original: AuthoredDraftProposal = {
        version: 'authored-draft-proposal.v1',
        draft: {
          version: 'source-grounded-draft.v2',
          authority: 'codex_prepared_unreviewed',
          product: {
            id: 'example-manufacturer.ex-1',
            manufacturer: intake.manufacturer,
            model: intake.product_model,
            manufacturer_part_number: 'EX-1',
            hardware_revision: null,
          },
          intended_use: 'Synthetic protection role and exact published observations only.',
          sources: [
            {
              id: 'fixture.source',
              url: capture.artifact.final_uri,
              ...fixtureCitation(prepared),
              retrieved_at: capture.artifact.retrieved_at,
              content_digest: digest,
              document_revision: null,
              model: intake.product_model,
              identity_locator: locator,
              rights: 'metadata_and_limited_facts_only',
              redistribution_grant: 'not_established',
            },
          ],
          facts,
          holds: ['No fitted application established.'],
        },
        proofs: [
          {
            source_id: 'fixture.source',
            locator,
            context_digest: digest,
            start_byte: 0,
            end_byte: capture.source.body.bytes.length,
          },
        ],
      };
      await runtime.importAuthoredDraft(job.id, (await read()).version, original);
      const decision = (fact_id: string): AuthoredFactDecision => ({
        fact_id,
        outcome: 'accept',
        applicability: 'exact_model',
        rationale: 'Synthetic review of a specific proposition.',
        prior_decision_digest: null,
      });
      const review = async (decisions: AuthoredFactDecision[]) => {
        const { job: current, version } = await read();
        const entry = current.authored_draft_imports!.at(-1)!;
        return runtime.reviewAuthoredFacts(job.id, {
          version: 'authored-fact-review-request.v1',
          expected_job_version: version,
          expected_snapshot: authoredReviewSnapshot(
            job.id,
            entry,
            current.authored_fact_reviews ?? [],
          ),
          proposal_digest: entry.proposal_digest,
          actor_label: 'Isolated synthetic operator',
          decisions,
        });
      };
      const ids = facts.slice(0, 2).map((f) => f.id);
      const sourceAccepted = await review([
        ...ids.map(decision),
        {
          ...decision('fixture.inactive'),
          outcome: 'defer',
          applicability: 'ambiguous',
          rationale:
            'The independent voltage observation stays out of this exact role pending scope.',
        },
      ]);
      const base = sourceAccepted.authored_draft_imports![0]!;
      const current = await read();
      const revision = structuredClone(original);
      const roleFact = fact('fixture.role', 'supported_function', kind, 'text', 'descriptive');
      roleFact.original = { value: kind, unit: 'text', presentation: 'authored_summary' };
      revision.draft.facts.push(roleFact);
      const role = {
        product_role: kind,
        category: 'protection',
        source_fact_ids: [roleFact.id],
        protection: {
          version: 'authored-protection.v1' as const,
          base_proposal_digest: base.proposal_digest,
          source_review_snapshot: authoredReviewSnapshot(
            job.id,
            base,
            sourceAccepted.authored_fact_reviews!,
          ),
          domains: [domain],
          use,
          poles: 1,
          property_fact_ids: ids,
          evidence_fact_ids: ids,
        },
      };
      revision.draft.product.role_proposal = role;
      const notAccepted = structuredClone(revision);
      notAccepted.draft.product.role_proposal!.protection!.evidence_fact_ids.push(facts[2]!.id);
      // Preserve the selected properties while proposing an unreviewed premise.
      notAccepted.draft.product.role_proposal!.protection!.property_fact_ids = [...ids];
      await expect(
        runtime.previewAuthoredDraft(job.id, current.version, notAccepted),
      ).rejects.toThrow(/accepted source premise/);
      const changed = structuredClone(revision);
      changed.draft.facts[0] = fact('fixture.nominal', 'nominal_current', 11, 'A', 'nominal');
      await expect(runtime.previewAuthoredDraft(job.id, current.version, changed)).rejects.toThrow(
        /changed a retained source/,
      );
      const extra = structuredClone(revision);
      extra.draft.product.role_proposal!.protection!.source_review_snapshot =
        'sha256:' + '0'.repeat(64);
      await expect(runtime.previewAuthoredDraft(job.id, current.version, extra)).rejects.toThrow(
        /exact current source-only/,
      );
      expect((await read()).version).toBe(current.version);
      await accountForFixtureSource(runtime, job.id, current.version, revision);
      const dry = await runtime.previewAuthoredDraft(job.id, current.version, revision);
      await runtime.importAuthoredDraft(job.id, current.version, revision);
      const selection = async () => {
        const { job: reloaded, version } = await read();
        const entry = reloaded.authored_draft_imports!.at(-1)!;
        expect(entry.proposal_digest).toBe(dry.proposal_digest);
        expect(reloaded.authored_fact_reviews![0]).toEqual(
          sourceAccepted.authored_fact_reviews![0],
        );
        const progress = authoredReviewProgress(entry, reloaded.authored_fact_reviews!);
        expect(progress.slice(0, 2).map((x) => x.review)).toEqual(
          sourceAccepted.authored_fact_reviews![0]!.items.slice(0, 2),
        );
        expect(progress[2]!.review?.decision.outcome).toBe('defer');
        return {
          expected_job_version: version,
          proposal_digest: entry.proposal_digest,
          review_snapshot: authoredReviewSnapshot(job.id, entry, reloaded.authored_fact_reviews!),
          engineering_fact_ids: ids,
        };
      };
      const pending = await selection();
      const preliminary = await runtime.previewAuthoredProductAdmission(job.id, pending);
      expect(preliminary.pendingRoles).toEqual([roleFact.id]);
      const approval = (v: typeof preliminary): ProductionApproval => ({
        ...approvalFor(prepared),
        id: v.selection.id,
        review_package: artifactReference('review_package', v.reviewPackage),
        review_package_snapshot: reviewPackageSnapshot(v.reviewPackage),
        semantic_snapshot: v.reviewPackage.semantic_snapshot,
        promotion_decisions: {
          approved_fields: v.selection.approved_fields,
          evidence_acknowledged: true,
          product_role: v.selection.product_role,
          category: v.selection.category,
          topology_evidence: v.selection.topology_evidence,
        },
      });
      await expect(
        runtime.submitApproval(job.id, approval(preliminary), undefined, pending),
      ).rejects.toThrow(/Pending engineering-role/);
      await expect(review([decision(ids[0]!)])).rejects.toThrow(/exact proposed role/);
      await review([decision(roleFact.id)]);
      const approvedSelection = await selection();
      await expect(
        runtime.previewAuthoredProductAdmission(job.id, {
          ...approvedSelection,
          engineering_fact_ids: [ids[0]!],
        }),
      ).rejects.toThrow(/exact role-bound/);
      const preview = await runtime.previewAuthoredProductAdmission(job.id, approvedSelection);
      expect(preview.pendingRoles).toEqual([]);
      expect(preview.preview.status).toBe('preview');
      const target = await root();
      await runtime.submitApproval(job.id, approval(preview), undefined, approvedSelection);
      const finished = await runtime.finalizeJob(job.id, { destinationRoot: target, write: true });
      expect(finished.final_result?.write_result.status).toBe('written');
      const path = join(target, preview.target_filename);
      const unverified = await loadComponentLibraryFile(path);
      expect(unverified.ok && unverified.value.verification_status).toBe('unverified');
      const verification = await runtime.engineeringVerificationPreview(job.id, target);
      await expect(
        runtime.verifyEngineering(job.id, target, 'sha256:' + '0'.repeat(64), 'Synthetic verifier'),
      ).rejects.toThrow(/stale|changed/i);
      const verified = await runtime.verifyEngineering(
        job.id,
        target,
        verification.snapshot,
        'Synthetic verifier',
      );
      expect(verified.current).toBe(true);
      const canonical = await loadComponentLibraryFile(path);
      if (!canonical.ok) throw Error(canonical.errors.join('; '));
      const record = canonical.value;
      expect(record.verification_status).toBe('verified');
      expect(record.product_role).toBe(kind);
      expect(record.protection?.instances.length ?? 0).toBe(kind === 'fuse_holder' ? 0 : 1);
      expect(record.ports?.every((p) => p.domain === domain && !p.voltage_v && !p.current_a)).toBe(
        true,
      );
      expect(
        record.connection_points?.filter((p) => p.connection_kind === 'cartridge_contact'),
      ).toHaveLength(kind === 'breaker' ? 0 : 2);
      expect(
        record.connection_points?.filter((p) => p.connection_kind === 'field_conductor_terminal'),
      ).toHaveLength(kind === 'fuse' ? 0 : 2);
      expect(record.circuit_protection).toBeUndefined();
      expect(record.engineering_profile?.property_bindings?.map((b) => b.fact_id)).toEqual(ids);
      expect((await read()).job.authored_fact_reviews).toHaveLength(2);
    },
  );
  it.each([true, false])(
    'replays reviewed source, role and operating mode through ordinary admission and verification (directional %s)',
    async (directional) => {
      const storage = await root();
      const publication = [
        '<h2>EX-1 application sheet</h2>',
        '<p>One-way DC converter. Incoming DC between 20 and 28 V. Regulated DC between 11 and 13 V at the output pair.</p>',
        '<p>Incoming connections: IN 1=FG;2=-DC;3=+DC. Power moves from the input pair to the output pair.</p>',
        '<p>Output terminal out.a is tightened to 3 to 4 N·m.</p>',
        '<p>In conversion, deliver 120 W and 10 A continuously at 0 to 50 °C ambient, at elevation 0 to 1000 m. A 15 A reading elsewhere in this edition is not rated for this variant.</p>',
        '<p>Rated conversion overload delivers 150 W and 13 A for up to 5 seconds. This is 125% of continuous output. Recovery requires 30 seconds at half continuous load or less.</p>',
        '<p>From 1000 m up to 4000 m, lower the ambient upper limit by 3 °C for each 1000 m of additional elevation.</p>',
        '<p>Continuous output at 50 °C effective ambient is 100% of the 120 W rating. At 70 °C effective ambient use 50%. With the elevation correction applied, interpolate in a straight line between those two points.</p>',
        '<p>Service mode is forward only and requires firmware 1.15 or later. In that mode the output is rated for up to 96 W continuous at 0 to 40 °C ambient. Accepts 20 to 28 V DC up to 8 A, with 11 to 13 V DC output up to 10 A continuous.</p>',
      ].join('');
      const prepared = await prepare('10 A', '', await root(), publication);
      const { runtime } = service(storage, prepared);
      const store = new FileIngestionJobStore(storage);
      const job = await createReviewReady(runtime);
      const initial = await store.loadVersioned(job.id);
      const capture = prepared.acquisition.seed_capture;
      const digest = capture.artifact.content_digest!;
      const locator = 'Synthetic source fixture';
      const fact = (
        id: string,
        quantity: string,
        value: unknown,
        unit: string,
        basis: string,
        direction: string,
        domain = 'dc',
      ) => ({
        id,
        quantity,
        basis,
        direction,
        electrical_domain: domain,
        mode: 'conversion',
        original: {
          value: JSON.stringify(value),
          unit,
          presentation: 'source_value_reconstruction',
        },
        normalized: { value, unit },
        normalization: 'identity',
        source_id: 'fixture.source',
        locator,
        context_digest: digest,
        conditions: [],
        unresolved_conditions: [],
        disposition: 'retained_source_fact',
      });
      const facts = [
        fact(
          'fixture.role',
          'supported_function',
          'converter',
          'text',
          'descriptive',
          'none',
          'none',
        ),
        fact(
          'fixture.input',
          'input_voltage_range',
          { min: 20, max: 28 },
          'V',
          'operating',
          'input',
        ),
        fact(
          'fixture.output',
          'output_voltage_range',
          { min: 11, max: 13 },
          'V',
          'operating',
          'output',
        ),
        fact('fixture.current', 'output_current', 10, 'A', 'continuous', 'output'),
        {
          ...fact(
            'fixture.torque',
            'dc_terminal_tightening_torque_range',
            { min: 3, max: 4 },
            'N·m',
            'installation',
            'none',
            'none',
          ),
          mode: 'all',
          conditions: [{ key: 'connection_point_id', value: 'out.a', unit: 'text' }],
        },
        fact(
          'fixture.input.terminals',
          'input_terminal_assignments',
          'IN 1=FG;2=-DC;3=+DC',
          'text',
          'installation',
          'input',
        ),
        fact(
          'fixture.path',
          'internal_power_direction',
          'Input pair → output pair',
          'text',
          'descriptive',
          'none',
        ),
        {
          ...fact('fixture.held', 'output_current', 15, 'A', 'continuous', 'output'),
          mode: 'unconfirmed_alternate_mode',
        },
        {
          ...fact(
            'fixture.mode',
            'mode_transfer_direction',
            'forward',
            'text',
            'descriptive',
            'input',
          ),
          mode: 'service',
        },
        {
          ...fact('fixture.firmware', 'mode_firmware_min', '1.15', 'text', 'descriptive', 'input'),
          mode: 'service',
        },
      ];
      const ambient = { key: 'ambient_temperature_c', value: { min: 0, max: 50 }, unit: 'degC' };
      const elevation = { key: 'altitude_m', value: { min: 0, max: 1000 }, unit: 'm' };
      const referenceConditions = [ambient, elevation];
      const ratedLoad = { key: 'load', value: 'rated', unit: 'text' };
      const peakTime = { key: 'duration_s', value: 5, unit: 's' };
      const sourceScope = (f: ReturnType<typeof fact>) => ({ ...f, mode: 'all' });
      const serviceLimits = directional
        ? [
            fact(
              'fixture.service.input-voltage',
              'mode_source_voltage_range',
              { min: 20, max: 28 },
              'V',
              'operating',
              'input',
            ),
            fact(
              'fixture.service.output-voltage',
              'mode_receiving_voltage_range',
              { min: 11, max: 13 },
              'V',
              'operating',
              'output',
            ),
            fact(
              'fixture.service.input-current',
              'mode_source_current_limit',
              8,
              'A',
              'continuous',
              'input',
            ),
            fact(
              'fixture.service.output-current',
              'mode_current_limit',
              10,
              'A',
              'continuous',
              'output',
            ),
          ].map((row) => ({ ...row, mode: 'service' }))
        : [];
      const measures = [
        ...serviceLimits,
        ...(directional
          ? [
              {
                ...fact('fixture.service.power', 'output_power', 96, 'W', 'continuous', 'output'),
                mode: 'service',
                conditions: [
                  { key: 'ambient_temperature_c', unit: 'degC', value: { min: 0, max: 40 } },
                ],
              },
            ]
          : []),
        {
          ...fact('fixture.continuous', 'output_power', 120, 'W', 'continuous', 'output'),
          conditions: referenceConditions,
        },
        {
          ...fact('fixture.peak.power', 'output_power', 150, 'W', 'peak', 'output'),
          conditions: [peakTime],
        },
        {
          ...fact('fixture.peak.current', 'output_current_peak', 13, 'A', 'peak', 'output'),
          conditions: [peakTime, ratedLoad],
        },
        fact(
          'fixture.peak.recovery',
          'timed_recovery_instructions',
          'Recovery requires 30 seconds at half continuous load or less.',
          'text',
          'descriptive',
          'output',
        ),
        sourceScope(
          fact(
            'fixture.altitude.onset',
            'altitude_derating_start',
            1000,
            'm',
            'installation',
            'none',
            'none',
          ),
        ),
        sourceScope(
          fact(
            'fixture.altitude.ceiling',
            'altitude_derating_ceiling',
            4000,
            'm',
            'installation',
            'none',
            'none',
          ),
        ),
        sourceScope(
          fact(
            'fixture.altitude.rate',
            'ambient_altitude_reduction',
            3,
            'degC/km',
            'installation',
            'none',
            'none',
          ),
        ),
        ...(
          [
            [50, 1],
            [70, 0.5],
          ] as const
        ).map(([temperature, fraction]) => ({
          ...fact(
            'fixture.curve.' + temperature,
            'continuous_power_fraction',
            fraction,
            'fraction',
            'continuous',
            'output',
          ),
          conditions: [
            elevation,
            { key: 'ambient_temperature_c', value: temperature, unit: 'degC' },
          ],
        })),
        fact(
          'fixture.curve.interpolation',
          'rating_curve_interpolation',
          'linear',
          'text',
          'descriptive',
          'none',
          'none',
        ),
      ];
      const proposal = {
        version: 'authored-draft-proposal.v1',
        draft: {
          version: 'source-grounded-draft.v2',
          authority: 'codex_prepared_unreviewed',
          product: {
            id: 'example-manufacturer.ex-1',
            manufacturer: intake.manufacturer,
            model: intake.product_model,
            manufacturer_part_number: 'EX-1',
            hardware_revision: null,
            role_proposal: {
              product_role: 'dc_dc_converter',
              category: 'dc_dc_converter',
              source_fact_ids: ['fixture.role'],
            },
          },
          intended_use: 'Synthetic lifecycle proof',
          sources: [
            {
              id: 'fixture.source',
              url: capture.artifact.final_uri,
              ...fixtureCitation(prepared),
              model: intake.product_model,
              retrieved_at: capture.artifact.retrieved_at,
              content_digest: digest,
              document_revision: null,
              identity_locator: locator,
              rights: 'metadata_and_limited_facts_only',
              redistribution_grant: 'not_established',
            },
          ],
          facts: [...facts, ...measures],
          holds: [],
          ports: [
            {
              id: 'IN',
              label: 'Input pair',
              domain: 'dc',
              direction: 'input',
              voltage_v: { min: 20, max: 28 },
              source_fact_ids: ['fixture.input', 'fixture.input.terminals'],
            },
            {
              id: 'OUT',
              label: 'Output pair',
              domain: 'dc',
              direction: 'output',
              voltage_v: { min: 11, max: 13 },
              source_fact_ids: ['fixture.output'],
            },
          ],
          power_paths: [
            { id: 'forward', from_port: 'IN', to_port: 'OUT', source_fact_ids: ['fixture.path'] },
          ],
        },
        proofs: [
          {
            source_id: 'fixture.source',
            locator,
            context_digest: digest,
            start_byte: 0,
            end_byte: capture.source!.body.bytes.length,
          },
        ],
      };
      const badPort = structuredClone(proposal);
      badPort.draft.power_paths[0]!.from_port = 'OUT';
      await expect(runtime.previewAuthoredDraft(job.id, initial.version, badPort)).rejects.toThrow(
        /power path/,
      );
      const badHash = structuredClone(proposal);
      badHash.draft.sources[0]!.content_digest = 'sha256:' + '0'.repeat(64);
      await expect(runtime.previewAuthoredDraft(job.id, initial.version, badHash)).rejects.toThrow(
        /digest/,
      );
      await accountForFixtureSource(runtime, job.id, initial.version, proposal);
      await runtime.importAuthoredDraft(job.id, initial.version, proposal);
      const current = async () => {
        const loaded = await store.loadVersioned(job.id);
        const entry = loaded.job.authored_draft_imports!.at(-1)!;
        const engineering_fact_ids = ['fixture.input', 'fixture.output', 'fixture.current'];
        const scope = reconcileAuthoredEngineeringScope(
          entry,
          loaded.job.authored_fact_reviews ?? [],
        );
        return {
          expected_job_version: loaded.version,
          proposal_digest: entry.proposal_digest,
          review_snapshot: authoredReviewSnapshot(
            job.id,
            entry,
            loaded.job.authored_fact_reviews ?? [],
          ),
          engineering_fact_ids,
          engineering_scope: {
            version: 'reviewed-engineering-scope.v1' as const,
            exclusions: scope.engineering_fact_ids
              .filter((id) => !engineering_fact_ids.includes(id))
              .map((fact_id) => ({
                fact_id,
                rationale:
                  'This fixture explicitly limits direct ratings and exercises the other source facts via relationship preparation.',
              })),
          },
        };
      };
      const vote = async (ids: string[], held = false) => {
        const state = await current();
        await runtime.reviewAuthoredFacts(job.id, {
          version: 'authored-fact-review-request.v1',
          expected_job_version: state.expected_job_version,
          expected_snapshot: state.review_snapshot,
          proposal_digest: state.proposal_digest,
          actor_label: 'Synthetic fixture reviewer',
          decisions: ids.map((fact_id) => ({
            fact_id,
            outcome: held ? 'defer' : 'accept',
            applicability: held ? 'ambiguous' : 'exact_model',
            rationale: 'Synthetic test premise',
            prior_decision_digest: null,
          })),
        });
      };
      await expect(
        runtime.previewAuthoredProductAdmission(job.id, await current()),
      ).rejects.toThrow(/accepted source fact/);
      await vote([
        'fixture.input',
        'fixture.output',
        'fixture.current',
        'fixture.path',
        'fixture.input.terminals',
        'fixture.mode',
        'fixture.firmware',
        'fixture.torque',
        ...measures.map(({ id }) => id),
      ]);
      await vote(['fixture.held'], true);
      const pending = await current();
      const candidate = await runtime.previewAuthoredProductAdmission(job.id, pending);
      expect(candidate.preview.status).toBe('preview');
      expect(candidate.pendingRoles).toEqual(['fixture.role']);
      expect(candidate.candidate.component_data.engineering_profile).toMatchObject({
        evidence: expect.arrayContaining([
          expect.objectContaining({ id: 'fixture.role', origin: 'engineering_interpretation' }),
          expect.objectContaining({ id: 'fixture.input', origin: 'source_stated' }),
        ]),
      });
      expect(candidate.physicalHolds).toEqual([]);
      expect(candidate.engineeringHolds).toEqual([]);
      const canonical = candidate.preview.proposal!;
      const physical_layout = {
        rationale: 'Synthetic proposed geometry, no polarity or electrical rating inference',
        model: {
          version: 'physical-connection-model.v1' as const,
          terminals: ['out.a', 'out.b'].map((point_id) => ({
            point_id,
            label: null,
            conductor: 'unknown' as const,
            source_fact_ids: ['fixture.output'],
          })),
          groups: [
            {
              id: 'output.group',
              domain: 'dc' as const,
              port_id: 'source.out',
              terminal_ids: ['out.a', 'out.b'],
              source_fact_ids: ['fixture.output'],
            },
          ],
        },
      };
      const layoutPreview = await runtime.previewAuthoredProductAdmission(job.id, {
        ...pending,
        physical_layout,
      });
      expect(layoutPreview.preview.proposal?.physical_connection_model).toEqual(
        physical_layout.model,
      );
      expect(layoutPreview.content_digest).not.toBe(candidate.content_digest);
      const withTorque = {
        ...pending,
        engineering_fact_ids: [...pending.engineering_fact_ids, 'fixture.torque'],
        engineering_scope: {
          ...pending.engineering_scope,
          exclusions: pending.engineering_scope.exclusions.filter(
            ({ fact_id }) => fact_id !== 'fixture.torque',
          ),
        },
        physical_layout,
      };
      const terminalPreview = await runtime.previewAuthoredProductAdmission(job.id, withTorque);
      expect(terminalPreview.preview.proposal?.connection_points).toContainEqual(
        expect.objectContaining({
          id: 'out.a',
          port_id: 'source.out',
          termination_rating: { torque_nm: { min: 3, max: 4 }, source_ref_ids: ['fixture.source'] },
        }),
      );
      expect(
        terminalPreview.candidate.topology_evidence?.[
          'connection_point:out.a#termination_rating.torque_nm'
        ],
      ).toEqual(['fixture.torque']);
      expect(
        terminalPreview.preview.proposal?.connection_points?.find(({ id }) => id === 'out.b')
          ?.termination_rating,
      ).toBeUndefined();
      await expect(
        runtime.previewAuthoredProductAdmission(job.id, {
          ...withTorque,
          physical_layout: undefined,
        }),
      ).rejects.toThrow('Torque requires');
      expect((await store.loadVersioned(job.id)).version).toBe(pending.expected_job_version);
      const heldLayout = structuredClone(physical_layout);
      heldLayout.model.terminals[0]!.source_fact_ids = ['fixture.held'];
      await expect(
        runtime.previewAuthoredProductAdmission(job.id, {
          ...pending,
          physical_layout: heldLayout,
        }),
      ).rejects.toThrow('accepted current source assertion');
      const points = canonical.connection_points as {
        id: string;
        port_id?: string;
        terminal_assignment: { designation: string; potential: string; source_fact_id: string };
      }[];
      expect(points).toHaveLength(3);
      const fg = points.find((p) => p.terminal_assignment.potential === 'functional_ground')!;
      expect(fg.port_id).toBeUndefined();
      expect(points.filter((p) => p.port_id === 'source.in')).toHaveLength(2);
      expect(
        points.every((p) => p.terminal_assignment.source_fact_id === 'fixture.input.terminals'),
      ).toBe(true);
      expect(validateComponentLibraryRecord(canonical).ok).toBe(true);
      const forged = {
        ...canonical,
        connection_points: points.map((p) => (p.id === fg.id ? { ...p, port_id: 'source.in' } : p)),
      };
      expect(validateComponentLibraryRecord(forged).ok).toBe(false);
      const swapped = {
        ...canonical,
        connection_points: points.map((p) =>
          p.terminal_assignment.potential === 'positive'
            ? { ...p, terminal_assignment: { ...p.terminal_assignment, potential: 'negative' } }
            : p,
        ),
      };
      expect(validateComponentLibraryRecord(swapped).ok).toBe(false);
      expect(candidate.candidate.component_data.power_paths).toEqual([
        {
          id: 'function.dc_converter.forward',
          capability_id: 'function.dc_converter',
          from_port: 'source.in',
          to_port: 'source.out',
        },
      ]);
      expect(
        promoteCandidate(candidate.candidate, candidate.sources, candidate.facts, {
          ...candidate.selection,
          decision: 'approved',
          reviewer_id: 'fixture',
          reviewed_at: '2026-09-10T00:00:00.000Z',
        }).status,
      ).toBe('invalid');
      const approvalFrom = (preview: typeof candidate): ProductionApproval => ({
        ...approvalFor(prepared),
        id: preview.selection.id,
        review_package: artifactReference('review_package', preview.reviewPackage),
        review_package_snapshot: reviewPackageSnapshot(preview.reviewPackage),
        semantic_snapshot: preview.reviewPackage.semantic_snapshot,
        promotion_decisions: {
          approved_fields: preview.selection.approved_fields,
          evidence_acknowledged: true,
          product_role: preview.selection.product_role,
          category: preview.selection.category,
          topology_evidence: preview.selection.topology_evidence,
        },
      });
      await expect(
        runtime.submitApproval(job.id, approvalFrom(candidate), undefined, pending),
      ).rejects.toThrow(/Pending engineering-role/);
      await expect(
        runtime.previewAuthoredProductAdmission(job.id, {
          ...pending,
          engineering_fact_ids: ['fixture.held'],
        }),
      ).rejects.toThrow(/accepted source fact/);
      await expect(
        runtime.previewAuthoredProductAdmission(job.id, {
          ...pending,
          proposal_digest: 'sha256:' + '0'.repeat(64),
        }),
      ).rejects.toThrow(/snapshot is stale/);
      await vote(['fixture.role']);
      await expect(runtime.previewAuthoredProductAdmission(job.id, pending)).rejects.toThrow(
        /job version is stale/,
      );
      const functionalPreparation = {
        rationale:
          'The converter application sheet gives distinct rated conversion, timed recovery, elevation applicability and forward service requirements.',
        supporting_fact_ids: directional
          ? [
              'fixture.mode',
              'fixture.firmware',
              'fixture.service.power',
              ...serviceLimits.map(({ id }) => id),
            ]
          : measures.map(({ id }) => id),
        contracts: {
          version: 'functional-product-preparation.v2' as const,
          peak_duties: directional
            ? []
            : [
                {
                  version: 'peak-duty.v2' as const,
                  source_id: 'fixture.source',
                  context_digest: digest,
                  model: intake.product_model,
                  source_fact_ids: [
                    'fixture.peak.power',
                    'fixture.peak.current',
                    'fixture.peak.recovery',
                  ],
                  rating_fact_ids: ['fixture.peak.power', 'fixture.peak.current'],
                  continuous_rating_fact_ids: ['fixture.continuous', 'fixture.current'],
                  peak_duration_s: 5,
                  peak_fraction_of_continuous: 1.25,
                  recovery_alternatives: [{ minimum_duration_s: 30, maximum_load_fraction: 0.5 }],
                  reference_conditions: [ratedLoad],
                  validity: {
                    mode: 'conversion',
                    domain: 'dc' as const,
                    direction: 'output' as const,
                    conditions: [],
                  },
                  unresolved_conditions: [],
                  hold_resolutions: [],
                },
              ],
          ...(!directional
            ? {
                altitude_duties: [
                  {
                    version: 'altitude-thermal.v1' as const,
                    source_id: 'fixture.source',
                    context_digest: digest,
                    model: intake.product_model,
                    rating_fact_ids: ['fixture.continuous'],
                    onset_fact_id: 'fixture.altitude.onset',
                    ceiling_fact_id: 'fixture.altitude.ceiling',
                    rate_fact_id: 'fixture.altitude.rate',
                    reference_conditions: referenceConditions,
                  },
                ],
                thermal_curves: [
                  {
                    version: 'continuous-power-thermal-curve.v1' as const,
                    function_kind: 'dc_converter' as const,
                    source_id: 'fixture.source',
                    context_digest: digest,
                    model: intake.product_model,
                    base_rating_fact_id: 'fixture.continuous',
                    fraction_fact_ids: ['fixture.curve.50', 'fixture.curve.70'],
                    interpolation_fact_id: 'fixture.curve.interpolation',
                    altitude_correction: 'source_ambient_shift' as const,
                  },
                ],
              }
            : {}),
          ...(directional
            ? {
                operating_modes: [
                  {
                    function_kind: 'dc_converter' as const,
                    modes: [
                      {
                        version: 'conditional-operating-mode.v1' as const,
                        id: 'service',
                        path_id: 'mode.service',
                        direction: 'forward' as const,
                        from_port_id: 'source.in',
                        to_port_id: 'source.out',
                        source_fact_ids: ['fixture.mode'],
                        firmware_min_fact_id: 'fixture.firmware',
                        source_voltage_range_fact_id: 'fixture.service.input-voltage',
                        receiver_voltage_range_fact_id: 'fixture.service.output-voltage',
                        maximum_input_current_fact_id: 'fixture.service.input-current',
                        maximum_current_fact_id: 'fixture.service.output-current',
                        interlocks: [],
                        requires_return_path: false,
                      },
                    ],
                  },
                ],
              }
            : {}),
        },
      };
      const finalSelection = {
        ...(await current()),
        functional_preparation: functionalPreparation,
      };
      await expect(
        runtime.previewAuthoredProductAdmission(job.id, {
          ...finalSelection,
          functional_preparation: {
            ...functionalPreparation,
            supporting_fact_ids: ['fixture.mode', 'fixture.held'],
          },
        }),
      ).rejects.toThrow(/reviewed source assertion/);
      const finalPreview = await runtime.previewAuthoredProductAdmission(job.id, finalSelection);
      expect(finalPreview.pendingRoles).toEqual([]);
      const collision = await runtime.previewAuthoredProductAdmission(job.id, finalSelection, {
        components: [finalPreview.preview.proposal!],
      });
      expect(collision.preview.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'promotion_already_exists' })]),
      );
      await expect(
        runtime.submitApproval(job.id, approvalFrom(candidate), undefined, finalSelection),
      ).rejects.toThrow(/exact authored engineering selection/);
      const authorized = approvalFrom(finalPreview);
      await runtime.submitApproval(job.id, authorized, undefined, finalSelection);
      const destinationRoot = await root();
      const finished = await runtime.finalizeJob(job.id, { destinationRoot, write: true });
      expect(finished.final_result?.write_result.status).toBe('written');
      expect(artifactDigest(finished.final_result?.promotion.result.proposal)).toBe(
        finalPreview.content_digest,
      );
      expect(finished.authored_fact_reviews?.length).toBe(3);
      expect(finished.authored_draft_imports?.[0]?.proposal_digest).toBe(
        finalSelection.proposal_digest,
      );
      const verification = await runtime.engineeringVerificationPreview(job.id, destinationRoot);
      expect(verification.current).toBe(false);
      await runtime.verifyEngineering(
        job.id,
        destinationRoot,
        verification.snapshot,
        'Fictional engineering verifier',
      );
      const verified = await runtime.engineeringVerificationPreview(job.id, destinationRoot);
      const parsed = validateComponentLibraryRecord(verified.record);
      if (!parsed.ok) throw Error(parsed.errors.join(', '));
      const product = parsed.value;
      const check = (firmware_version: string | undefined) =>
        evaluateFunctionalEngineering(
          {
            version: 'functional-engineering.v2',
            operating_point: 'electrical-operating-point.v1',
            uses: [
              {
                id: 'service',
                instance_id: 'converter',
                function_id: 'function.dc_converter',
                power_path_id: 'mode.service',
                mode: 'service',
                direction: 'forward',
                input_voltage_v: 24,
                output_voltage_v: 12,
                current_a: 5,
                output_power_w: 60,
                conditions: [],
                mode_state: { enabled: true, ...(firmware_version ? { firmware_version } : {}) },
              },
            ],
          },
          [{ id: 'converter', component_id: product.id }],
          [product],
        ).checks.find(({ id }) => id.endsWith('firmware_min_fact_id'));
      if (directional) {
        const outcomes = {
          current: check('1.15'),
          earlier: check('1.9'),
          unknown: check(undefined),
        };
        expect(outcomes.current?.truth).toBe('YES');
        expect(outcomes.earlier?.truth).toBe('NO');
        expect(outcomes.unknown?.truth).toBe('UNKNOWN');
        const fitted = (
          output_power_w: number,
          temperature_c?: number,
          firmware_version?: string,
        ) =>
          evaluateFunctionalPortRequirement(
            {
              version: 'functional-engineering.v2',
              rating_applicability: 'functional-rating-applicability.v1',
              uses: [
                {
                  id: 'service',
                  instance_id: 'converter',
                  function_id: 'function.dc_converter',
                  power_path_id: 'mode.service',
                  mode: 'service',
                  direction: 'forward',
                  input_voltage_v: 24,
                  output_voltage_v: 12,
                  output_power_w,
                  current_a: output_power_w / 12,
                  efficiency_assumption: {
                    fraction: 0.8,
                    rationale: 'Fictional fitted project loss premise',
                  },
                  temperature_point: 'ambient',
                  ...(temperature_c === undefined ? {} : { temperature_c }),
                  mode_state: {
                    enabled: true,
                    input_current_limit_a: 8,
                    output_current_limit_a: 10,
                    ...(firmware_version ? { firmware_version } : {}),
                  },
                  conditions: [],
                },
              ],
            },
            [{ id: 'converter', component_id: product.id }],
            [product],
            'converter',
            'source.out',
            'power',
            output_power_w,
            undefined,
            'mode.service',
          );
        const published_service = {
          covered: fitted(96, 24, '1.15'),
          firmware_unconfirmed: fitted(96, 24),
          outside_scope: fitted(96, 41, '1.15'),
          operating_point_over_limit: fitted(97, 24),
        };
        expect(published_service.covered?.status).toBe('satisfied');
        expect(published_service.firmware_unconfirmed?.status).toBe('unresolved');
        expect(published_service.outside_scope?.status).toBe('unresolved');
        expect(published_service.operating_point_over_limit?.status).toBe('blocked');
        captureEngineeringProof('ordinary-functional-firmware', {
          publication: capture.source?.body.text,
          approval: authorized,
          record: product,
          outcomes,
          published_service,
        });
        return;
      }
      const conversion = (
        temperature_c: number,
        altitude_m: number,
        recovery: number,
        continuousWatts?: number,
      ) =>
        evaluateFunctionalEngineering(
          {
            version: 'functional-engineering.v2',
            operating_point: 'electrical-operating-point.v1',
            uses: [
              {
                id: 'conversion',
                instance_id: 'converter',
                function_id: 'function.dc_converter',
                mode: 'conversion',
                input_voltage_v: 24,
                output_voltage_v: 12,
                ...(continuousWatts === undefined
                  ? {
                      current_a: 12,
                      output_power_w: 144,
                      rating_basis: 'peak' as const,
                      duration_s: 5,
                      duty_history: { duration_s: recovery, fraction_of_continuous: 0.5 },
                    }
                  : {
                      current_a: continuousWatts / 12,
                      output_power_w: continuousWatts,
                      rating_basis: 'continuous' as const,
                    }),
                temperature_c,
                temperature_point: 'ambient',
                altitude_m,
                conditions: [],
              },
            ],
          },
          [{ id: 'converter', component_id: product.id }],
          [product],
        );
      const allowed = conversion(44, 3000, 30);
      const hot = conversion(65, 3000, 30);
      const early = conversion(44, 3000, 20);
      const above = conversion(20, 4500, 30);
      expect(allowed.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'conversion.altitude_scope', truth: 'YES' }),
          expect.objectContaining({ id: 'conversion.altitude_thermal', truth: 'YES' }),
          expect.objectContaining({ id: 'conversion.peak_recovery', truth: 'YES' }),
          expect.objectContaining({ id: 'conversion.real_power', truth: 'YES' }),
        ]),
      );
      expect(hot.checks.find(({ id }) => id === 'conversion.altitude_thermal')?.truth).toBe(
        'UNKNOWN',
      );
      expect(early.checks.find(({ id }) => id === 'conversion.peak_recovery')?.truth).toBe('NO');
      expect(above.checks.find(({ id }) => id === 'conversion.altitude_scope')?.truth).toBe('NO');
      const withinCurve = conversion(54, 3000, 30, 90);
      const beyondCurve = conversion(54, 3000, 30, 91);
      expect(
        withinCurve.calculations.find(({ id }) => id === 'conversion.continuous_thermal_power')
          ?.value,
      ).toBe(90);
      expect(withinCurve.checks.find(({ id }) => id === 'conversion.real_power')?.truth).toBe(
        'YES',
      );
      expect(beyondCurve.checks.find(({ id }) => id === 'conversion.real_power')?.truth).toBe('NO');
      captureEngineeringProof('ordinary-functional-environment', {
        publication: capture.source?.body.text,
        approval: authorized,
        record: product,
        outcomes: { allowed, hot, early, above, withinCurve, beyondCurve },
      });
    },
  );
});
function assertReviewReady(
  job: IngestionJob,
): asserts job is IngestionJob & { preparation: ReviewReadyProductionIngest } {
  if (job.state !== 'review_ready' || job.preparation?.status !== 'review_ready')
    throw new Error('Fixture job did not become review-ready.');
}

describe('persistent ingestion job runtime', () => {
  it.each([
    ['single_observation', specifications('24 V', '10 A')],
    ['agreement', specifications('24 V', '10 A') + specifications('24.0 V', '10.0 A')],
    ['conflict', specifications('24 V', '10 A') + specifications('25 V', '11 A')],
    ['unresolved', specifications('≤ 24 V', '≤ 10 A') + specifications('24 V', '10 A')],
  ] as const)('durably reloads preparation with %s after restart', async (outcome, tables) => {
    const customAdapter: SourceCaptureAdapter = {
      async capture(request) {
        const html =
          request.uri === documentUri
            ? `<html><body>${tables}</body></html>`
            : responses[request.uri];
        return { status: 'success', source: source(request.uri, html), issues: [] };
      },
    };
    const prepared = await prepareProductionIngestReview({
      intake,
      profile,
      adapter: customAdapter,
      policy: { now: () => '2026-09-08T00:00:00.000Z' },
    });
    if (prepared.status !== 'review_ready') throw new Error('Fixture failed preparation');
    expect(prepared.reconciliation.group_reconciliations.map((group) => group.outcome)).toEqual([
      outcome,
      outcome,
    ]);
    const storageRoot = await root();
    const { runtime } = service(storageRoot, prepared);
    const created = await runtime.createJob(intake);
    await runtime.prepareJob(created.id);
    const restarted = new FileIngestionJobStore(storageRoot);
    const reloaded = await restarted.load(created.id);
    expect(serializeJob(reloaded.preparation)).toBe(serializeJob(prepared));
    if (reloaded.preparation?.status !== 'review_ready') throw new Error('Reload lost preparation');
    expect(reloaded.preparation.reconciliation).toEqual(prepared.reconciliation);
    expect(deterministicSerialize(reloaded.preparation)).toBe(deterministicSerialize(prepared));
    expect(artifactDigest(reloaded.preparation)).toBe(artifactDigest(prepared));
    const changed = {
      ...prepared.reconciliation,
      group_reconciliations: prepared.reconciliation.group_reconciliations.map((group) => ({
        ...group,
        outcome: group.outcome === 'unresolved' ? ('agreement' as const) : ('unresolved' as const),
      })),
    };
    expect(artifactDigest(changed)).not.toBe(artifactDigest(prepared.reconciliation));
    expect(artifactDigest({ ...prepared, reconciliation: changed })).not.toBe(
      artifactDigest(prepared),
    );
  });

  it('persists MPN-only intake awaiting resolution and rejects preparation before invoking it', async () => {
    const store = new FileIngestionJobStore(await root());
    const prepare = vi.fn();
    const runtime = new IngestionJobService({
      store,
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare,
    });
    const mpnOnly = { ...intake };
    delete mpnOnly.official_product_uri;
    const job = await runtime.createJob(mpnOnly);
    expect(job.state).toBe('source_resolution_required');
    expect((await runtime.getJob(job.id)).intake).not.toHaveProperty('official_product_uri');
    await expect(runtime.prepareJob(job.id)).rejects.toThrow('source_resolution_required');
    expect(prepare).not.toHaveBeenCalled();
    expect((await runtime.getJob(job.id)).state).toBe('source_resolution_required');
  });
  it.each(['rejected', 'deferred'] as const)(
    'persists a bound %s review without a candidate and refuses finalization',
    async (decision) => {
      const storageRoot = await root();
      const prepared = await prepare();
      const noCandidate: ReviewReadyProductionIngest = {
        ...prepared,
        bridge: { ...prepared.bridge, candidate: undefined },
        review_package: {
          ...prepared.review_package,
          candidate: undefined,
          source_refs: [],
          fact_refs: [],
          proposal_refs: [],
        },
      };
      const { runtime } = service(storageRoot, noCandidate);
      const job = await runtime.createJob(intake);
      await runtime.prepareJob(job.id);
      const { promotion_decisions: _promotion, ...bound } = approvalFor(noCandidate);
      const approval: ProductionApproval = {
        ...bound,
        decision,
        ...(decision === 'deferred' ? { reviewed_decisions: ['Await capability'] } : {}),
      };
      await expect(
        runtime.submitApproval(job.id, { ...approval, reviewer_id: '' }),
      ).rejects.toThrow(/Invalid production approval/);
      await expect(
        runtime.submitApproval(job.id, {
          ...approval,
          semantic_snapshot: `sha256:${'b'.repeat(64)}`,
        }),
      ).rejects.toThrow(/exact review package/);
      await expect(
        runtime.submitApproval(job.id, {
          ...approval,
          review_package_snapshot: `sha256:${'c'.repeat(64)}`,
        }),
      ).rejects.toThrow(/exact review package/);
      expect((await runtime.getJob(job.id)).state).toBe('review_ready');
      const reviewed = await runtime.submitApproval(
        job.id,
        approval,
        decision === 'deferred'
          ? {
              expected_lifecycle_snapshot: productReviewLifecycleSnapshot(
                await runtime.getJob(job.id),
              ),
            }
          : undefined,
      );
      expect(reviewed.state).toBe(`review_${decision}`);
      const reloaded = await new FileIngestionJobStore(storageRoot).load(job.id);
      expect(reloaded.approval).toEqual(approval);
      expect(reloaded.state).toBe(`review_${decision}`);
      expect(reloaded.approval?.promotion_decisions).toBeUndefined();
      await expect(
        runtime.finalizeJob(job.id, { destinationRoot: await root(), write: true }),
      ).rejects.toThrow(/Cannot finalize job/);
    },
  );

  it('requires existing promotion readiness for an approved decision', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const { runtime } = service(storageRoot, prepared);
    const job = await runtime.createJob(intake);
    await runtime.prepareJob(job.id);
    const { promotion_decisions: _promotion, ...approval } = approvalFor(prepared);
    await expect(runtime.submitApproval(job.id, approval)).rejects.toThrow(/promotion_decisions/);
    expect((await runtime.getJob(job.id)).state).toBe('review_ready');
  });

  it('persists the exact attempt before a pending finalizer and retains the final result', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    let release!: () => void;
    let announce!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      announce = resolve;
    });
    const finalizer = vi.fn(async (...args: Parameters<typeof finalizeProductionIngest>) => {
      announce();
      await gate;
      return finalizeProductionIngest(...args);
    });
    const runtime = new IngestionJobService({
      store: new FileIngestionJobStore(storageRoot),
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: async () => prepared,
      finalize: finalizer,
      now: () => '2026-09-10T00:00:00.000Z',
    });
    const job = await runtime.createJob(intake);
    await runtime.prepareJob(job.id);
    await runtime.submitApproval(job.id, approvalFor(prepared));
    const writeRequest = { destinationRoot: await root(), write: true, overwrite: false };
    const catalogContext: PromotionCatalogContext = { components: [] };
    const pending = runtime.finalizeJob(job.id, writeRequest, catalogContext);
    await started;
    try {
      const reloaded = await new FileIngestionJobStore(storageRoot).load(job.id);
      expect(reloaded.state).toBe('finalizing');
      expect(reloaded.finalization_request).toEqual({
        requested_at: '2026-09-10T00:00:00.000Z',
        write_request: writeRequest,
        catalog_context: catalogContext,
      });
      expect(finalizer).toHaveBeenCalledTimes(1);
      expect(deterministicSerialize(finalizer.mock.calls[0][0])).toBe(
        deterministicSerialize(prepared),
      );
      expect(finalizer.mock.calls[0].slice(1)).toEqual([
        approvalFor(prepared),
        writeRequest,
        catalogContext,
      ]);
      expect(reloaded.final_result).toBeUndefined();
    } finally {
      release();
    }
    const finalized = await pending;
    expect(finalized.final_result?.write_result.status).toBe('written');
    const reloaded = await new FileIngestionJobStore(storageRoot).load(job.id);
    expect(reloaded.state).toBe('finalized');
    expect(reloaded.finalization_request).toEqual(finalized.finalization_request);
    expect(reloaded.final_result).toEqual(finalized.final_result);
  });

  it('retains the attempted request when the finalizer throws', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const runtime = new IngestionJobService({
      store: new FileIngestionJobStore(storageRoot),
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: async () => prepared,
      finalize: async () => {
        throw new Error('writer interrupted');
      },
    });
    const job = await runtime.createJob(intake);
    await runtime.prepareJob(job.id);
    await runtime.submitApproval(job.id, approvalFor(prepared));
    const request = { destinationRoot: await root(), write: true };
    const failed = await runtime.finalizeJob(job.id, request);
    expect(failed.state).toBe('finalization_failed');
    const reloaded = await runtime.getJob(job.id);
    expect(reloaded.finalization_request?.write_request).toEqual(request);
    expect(reloaded.finalization_request).not.toHaveProperty('catalog_context');
    expect(reloaded.error?.message).toContain('writer interrupted');
    await expect(runtime.finalizeJob(job.id, request)).rejects.toThrow(/state/);
  });

  it.each(['finalizing', 'finalized', 'finalization_failed'] as const)(
    'rejects a %s record missing its finalization attempt',
    async (state) => {
      const storageRoot = await root();
      const prepared = await prepare();
      const { runtime } = service(storageRoot, prepared);
      const job = await runtime.createJob(intake);
      await runtime.prepareJob(job.id);
      await runtime.submitApproval(job.id, approvalFor(prepared));
      const finalized = await runtime.finalizeJob(job.id, { destinationRoot: await root() });
      const store = new FileIngestionJobStore(storageRoot);
      await expect(
        store.save(
          { ...finalized, state, finalization_request: undefined },
          (await store.loadVersioned(job.id)).version,
        ),
      ).rejects.toThrow(/Invalid job schema or state/);
      expect((await store.load(job.id)).state).toBe('finalized');
    },
  );

  it('creates a reloadable job before preparation', async () => {
    const storageRoot = await root();
    const { runtime } = service(storageRoot, await prepare());
    const job = await runtime.createJob(intake);
    expect(job.state).toBe('created');
    expect(await new FileIngestionJobStore(storageRoot).load(job.id)).toEqual(job);
    expect((await readFile(join(storageRoot, `${job.id}.json`), 'utf8')).length).toBeGreaterThan(0);
  });

  it('persists complete review state including captured bytes after restart', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const instanceA = service(storageRoot, prepared);
    const created = await instanceA.runtime.createJob(intake);
    const ready = await instanceA.runtime.prepareJob(created.id);
    expect(ready.error).toBeUndefined();
    expect(ready.state).toBe('review_ready');
    expect(instanceA.prepareSpy).toHaveBeenCalledTimes(1);
    const instanceB = service(storageRoot, prepared);
    const reloaded = await instanceB.runtime.getJob(created.id);
    expect(deterministicSerialize(reloaded)).toBe(deterministicSerialize(ready));
    expect(deterministicSerialize(reloaded.preparation)).toBe(deterministicSerialize(prepared));
    expect(
      Object.prototype.toString.call(
        reloaded.preparation?.acquisition.seed_capture.source?.body.bytes,
      ),
    ).toBe('[object Uint8Array]');
    expect(instanceB.prepareSpy).not.toHaveBeenCalled();
  });

  it('preserves review-ready diagnostics without a product candidate', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const noCandidate = {
      ...prepared,
      bridge: { ...prepared.bridge, candidate: undefined },
      review_package: {
        ...prepared.review_package,
        candidate: undefined,
        source_refs: [],
        fact_refs: [],
        proposal_refs: [],
      },
    };
    const { runtime } = service(storageRoot, noCandidate);
    const created = await runtime.createJob(intake);
    const ready = await runtime.prepareJob(created.id);
    expect(ready.state).toBe('review_ready');
    expect(deterministicSerialize((await runtime.getJob(created.id)).preparation)).toBe(
      deterministicSerialize(noCandidate),
    );
    await expect(runtime.submitApproval(created.id, approvalFor(prepared))).rejects.toThrow(
      /exact review package/,
    );
    await expect(runtime.submitApproval(created.id, approvalFor(noCandidate))).rejects.toThrow(
      /candidate state/,
    );
  });

  it('persists a terminal preparation result', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const failed = {
      status: 'preparation_failed' as const,
      reason: 'extraction_failed' as const,
      intake,
      acquisition: prepared.acquisition,
      source_acquisitions: prepared.source_acquisitions,
      captures: prepared.captures,
      document_extractions: prepared.document_extractions,
      qualifications: prepared.qualifications,
      qualified_facts: prepared.qualified_facts,
    };
    const runtime = new IngestionJobService({
      store: new FileIngestionJobStore(storageRoot),
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: async () => failed,
    });
    const job = await runtime.createJob(intake);
    const result = await runtime.prepareJob(job.id);
    expect(result.state).toBe('preparation_failed');
    expect(deterministicSerialize((await runtime.getJob(job.id)).preparation)).toBe(
      deterministicSerialize(failed),
    );
    await expect(runtime.submitApproval(job.id, approvalFor(prepared))).rejects.toThrow(/state/);
  });

  it('persists thrown preparation diagnostics', async () => {
    const storageRoot = await root();
    const runtime = new IngestionJobService({
      store: new FileIngestionJobStore(storageRoot),
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: async () => {
        throw new Error('capture unavailable');
      },
    });
    const job = await runtime.createJob(intake);
    expect((await runtime.prepareJob(job.id)).error?.message).toContain('capture unavailable');
    expect((await runtime.getJob(job.id)).state).toBe('preparation_failed');
  });

  it('rejects invalid state transitions and stale approval', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const { runtime } = service(storageRoot, prepared);
    const job = await runtime.createJob(intake);
    await expect(runtime.submitApproval(job.id, approvalFor(prepared))).rejects.toThrow(/state/);
    await runtime.prepareJob(job.id);
    await expect(runtime.prepareJob(job.id)).rejects.toThrow(/state/);
    await expect(
      runtime.submitApproval(job.id, {
        ...approvalFor(prepared),
        semantic_snapshot: `sha256:${'b'.repeat(64)}`,
      }),
    ).rejects.toThrow(/exact review package/);
    expect((await runtime.getJob(job.id)).state).toBe('review_ready');
  });

  it('approves and finalizes after restart without preparing again', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const a = service(storageRoot, prepared);
    const job = await a.runtime.createJob(intake);
    await a.runtime.prepareJob(job.id);
    const b = service(storageRoot, prepared);
    const approved = await b.runtime.submitApproval(job.id, approvalFor(prepared));
    expect(approved.state).toBe('approved');
    expect((await b.runtime.getJob(job.id)).approval).toEqual(approvalFor(prepared));
    const destinationRoot = await root();
    const finalized = await b.runtime.finalizeJob(job.id, { destinationRoot, write: true });
    expect(finalized.state).toBe('finalized');
    expect(finalized.final_result?.write_result.status).toBe('written');
    expect((await b.runtime.getJob(job.id)).final_result).toEqual(finalized.final_result);
    expect(parseYaml(await readFile(finalized.final_result!.write_result.path!, 'utf8'))).toEqual(
      finalized.final_result!.promotion.result.proposal,
    );
    expect(a.prepareSpy).toHaveBeenCalledTimes(1);
    expect(b.prepareSpy).not.toHaveBeenCalled();
    await expect(b.runtime.finalizeJob(job.id, { destinationRoot })).rejects.toThrow(/state/);
  });

  it('keeps dry-run authorization in the existing finalizer', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const { runtime } = service(storageRoot, prepared);
    const job = await runtime.createJob(intake);
    await runtime.prepareJob(job.id);
    await runtime.submitApproval(job.id, approvalFor(prepared));
    const result = await runtime.finalizeJob(job.id, { destinationRoot: await root() });
    expect(result.final_result?.write_result.status).toBe('dry_run');
  });

  it('rejects unknown IDs and corrupt records', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const { runtime } = service(storageRoot, prepared);
    const unknown = '11111111-1111-1111-1111-111111111111';
    await expect(runtime.getJob(unknown)).rejects.toThrow(/Unknown ingestion job/);
    const job = await runtime.createJob(intake);
    await writeFile(join(storageRoot, `${job.id}.json`), '{bad', 'utf8');
    await expect(runtime.getJob(job.id)).rejects.toThrow(/Corrupt ingestion job/);
  });

  it('blocks duplicate transitions while an operation is running', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    let release!: (value: ReviewReadyProductionIngest) => void;
    const pending = new Promise<ReviewReadyProductionIngest>((resolve) => {
      release = resolve;
    });
    const runtime = new IngestionJobService({
      store: new FileIngestionJobStore(storageRoot),
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: () => pending,
    });
    const job = await runtime.createJob(intake);
    const first = runtime.prepareJob(job.id);
    await expect(runtime.prepareJob(job.id)).rejects.toThrow(/in progress/);
    release(prepared);
    expect((await first).state).toBe('review_ready');
  });
});

describe('durable human semantic adjudication', () => {
  it('blocks approval for an undispositioned unresolved proposal without changing durable bytes', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const recordPath = join(storageRoot, `${ready.id}.json`);
    const before = await readFile(recordPath, 'utf8');
    const completion = evaluateSemanticReviewCompletion(
      ready.preparation.proposals,
      ready.preparation.bridge.reviewed_semantic_interpretation,
    );
    expect(completion.complete).toBe(false);
    expect(completion.required_dispositions.map(({ proposal_id }) => proposal_id)).toContain(
      unknownProposal(prepared).id,
    );
    await expect(
      runtime.submitApproval(ready.id, approvalFor(ready.preparation)),
    ).rejects.toMatchObject({
      status: 409,
      proposal_ids: completion.required_dispositions.map(({ proposal_id }) => proposal_id),
    });
    expect(await readFile(recordPath, 'utf8')).toBe(before);
    expect((await runtime.getJob(ready.id)).state).toBe('review_ready');
  });

  it('approves only after every required proposal has its own explicit disposition', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const required = evaluateSemanticReviewCompletion(
      ready.preparation.proposals,
      ready.preparation.bridge.reviewed_semantic_interpretation,
    ).required_dispositions;
    expect(required.length).toBeGreaterThan(0);

    let current = ready;
    for (const { proposal_id } of required) {
      current = await runtime.recordSemanticDecision(current.id, {
        proposal_id,
        expected_review_snapshot: reviewPackageSnapshot(current.preparation!.review_package),
        actor_label: 'operator.complete-review',
        outcome: 'evidence_only',
      });
      assertReviewReady(current);
    }
    expect(
      evaluateSemanticReviewCompletion(
        current.preparation.proposals,
        current.preparation.bridge.reviewed_semantic_interpretation,
      ),
    ).toEqual({ complete: true, required_dispositions: [] });
    expect((await runtime.submitApproval(current.id, approvalFor(current.preparation))).state).toBe(
      'approved',
    );
  });

  it.each([
    'map',
    'evidence_only',
    'schema_gap',
    'reject',
    'not_applicable',
    'unresolved',
  ] as const)('counts %s as reviewed and only map as projecting', async (outcome) => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const proposal = unknownProposal(prepared);
    const request =
      outcome === 'map' ? mapRequest(prepared) : dispositionRequest(prepared, outcome);
    const updated = await runtime.recordSemanticDecision(ready.id, request);
    assertReviewReady(updated);
    const completion = evaluateSemanticReviewCompletion(
      updated.preparation.proposals,
      updated.preparation.bridge.reviewed_semantic_interpretation,
    );
    expect(completion.complete).toBe(true);
    expect(completion.required_dispositions).toEqual([]);
    const entry = updated.preparation.bridge.reviewed_semantic_interpretation.entries.find(
      ({ proposal_id }) => proposal_id === proposal.id,
    );
    expect(entry?.state).toBe(outcome === 'map' ? 'human_mapped' : outcome);
    expect(updated.preparation.bridge.projected_proposal_ids.includes(proposal.id)).toBe(
      outcome === 'map',
    );
  });

  it('persists a selected-fact rejection once and completes review without projection', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const proposal = unknownProposal(prepared);
    const request = dispositionRequest(prepared, 'reject');

    const updated = await runtime.recordSemanticDecision(ready.id, request);
    assertReviewReady(updated);
    expect(reviewPackageSnapshot(updated.preparation.review_package)).not.toBe(
      request.expected_review_snapshot,
    );

    const persisted = await new FileIngestionJobStore(storageRoot).load(ready.id);
    assertReviewReady(persisted);
    const history = persisted.preparation.bridge.reviewed_semantic_decisions;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      proposal_ref: expect.objectContaining({ reference: proposal.id }),
      outcome: 'reject',
      revision: 1,
    });
    expect(history[0].selected_fact_refs?.map((reference) => reference.reference)).toEqual(
      request.selected_fact_ids,
    );
    expect(
      evaluateSemanticReviewCompletion(
        persisted.preparation.proposals,
        persisted.preparation.bridge.reviewed_semantic_interpretation,
      ),
    ).toEqual({ complete: true, required_dispositions: [] });
    expect(persisted.preparation.bridge.projected_proposal_ids).not.toContain(proposal.id);
    expect(persisted.preparation.bridge.facts.some((fact) => fact.raw_value === '150 A')).toBe(
      false,
    );
  });

  it('uses the latest correction revision for completion and projection before approval', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const proposal = unknownProposal(prepared);
    const first = await runtime.recordSemanticDecision(ready.id, mapRequest(prepared));
    assertReviewReady(first);
    const second = await runtime.recordSemanticDecision(ready.id, {
      ...dispositionRequest(prepared, 'unresolved'),
      expected_review_snapshot: reviewPackageSnapshot(first.preparation.review_package),
    });
    assertReviewReady(second);
    expect(second.preparation.bridge.reviewed_semantic_decisions).toHaveLength(2);
    expect(
      second.preparation.bridge.reviewed_semantic_interpretation.entries.find(
        ({ proposal_id }) => proposal_id === proposal.id,
      )?.state,
    ).toBe('unresolved');
    expect(second.preparation.bridge.projected_proposal_ids).not.toContain(proposal.id);
    expect(
      evaluateSemanticReviewCompletion(
        second.preparation.proposals,
        second.preparation.bridge.reviewed_semantic_interpretation,
      ).complete,
    ).toBe(true);
    expect((await runtime.submitApproval(ready.id, approvalFor(second.preparation))).state).toBe(
      'approved',
    );
  });

  it('allows approval for a legacy automatically mapped job with no decision history', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const { reviewed_semantic_decisions: _history, ...legacyBridge } = ready.preparation.bridge;
    const legacy = {
      ...ready,
      preparation: {
        ...ready.preparation,
        bridge: legacyBridge,
      },
    } as unknown as IngestionJob;
    const payload = serializeJob(legacy);
    await writeFile(
      join(storageRoot, `${ready.id}.json`),
      JSON.stringify({
        digest: createHash('sha256').update(payload).digest('hex'),
        payload,
      }) + '\n',
      'utf8',
    );
    expect((await runtime.submitApproval(ready.id, approvalFor(ready.preparation))).state).toBe(
      'approved',
    );
  });

  it('loads a legacy review-ready job with no decision-history property as empty history', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const { reviewed_semantic_decisions: _history, ...legacyBridge } = ready.preparation.bridge;
    const legacyJob = {
      ...ready,
      preparation: { ...ready.preparation, bridge: legacyBridge },
    } as unknown as IngestionJob;
    const payload = serializeJob(legacyJob);
    await writeFile(
      join(storageRoot, `${ready.id}.json`),
      JSON.stringify({
        digest: createHash('sha256').update(payload).digest('hex'),
        payload,
      }) + '\n',
      'utf8',
    );

    const restarted = new FileIngestionJobStore(storageRoot);
    const loaded = await restarted.load(ready.id);
    expect(loaded.state).toBe('review_ready');
    expect(loaded.preparation?.status).toBe('review_ready');
    expect(loaded.preparation?.bridge).not.toHaveProperty('reviewed_semantic_decisions');

    await expect(
      runtime.submitApproval(ready.id, approvalFor(ready.preparation)),
    ).rejects.toMatchObject({
      status: 409,
    });
    const updated = await runtime.recordSemanticDecision(ready.id, mapRequest(prepared));
    assertReviewReady(updated);
    expect(updated.preparation.bridge.reviewed_semantic_decisions).toHaveLength(1);
    expect(updated.preparation.bridge.reviewed_semantic_decisions[0].revision).toBe(1);
  });

  it('appends a valid first map, rebuilds the package, and reloads the same reviewed state', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const immutableFacts = deterministicSerialize(ready.preparation.qualified_facts);
    const immutableProposals = deterministicSerialize(ready.preparation.proposals);

    const updated = await runtime.recordSemanticDecision(ready.id, mapRequest(prepared));
    assertReviewReady(updated);
    const decision = updated.preparation.bridge.reviewed_semantic_decisions[0];
    expect(decision).toMatchObject({
      revision: 1,
      outcome: 'map',
      target: 'electrical.continuous_output_current_a',
      normalized_value: 150,
      normalized_unit: 'A',
      actor: { kind: 'operator_label', identifier: 'operator.test' },
      recorded_at: '2026-09-10T00:00:00.000Z',
    });
    expect(decision.previous_decision).toBeUndefined();
    expect(updated.preparation.bridge.reviewed_semantic_interpretation.entries).toContainEqual(
      expect.objectContaining({
        proposal_id: decision.proposal_ref.reference,
        state: 'human_mapped',
      }),
    );
    expect(updated.preparation.bridge.candidate?.component_data).toMatchObject({
      electrical: { continuous_output_current_a: 150 },
    });
    expect(updated.preparation.review_package).not.toEqual(prepared.review_package);
    expect(deterministicSerialize(updated.preparation.qualified_facts)).toBe(immutableFacts);
    expect(deterministicSerialize(updated.preparation.proposals)).toBe(immutableProposals);

    const reloaded = await new FileIngestionJobStore(storageRoot).load(ready.id);
    assertReviewReady(reloaded);
    expect(deterministicSerialize(reloaded.preparation)).toBe(
      deterministicSerialize(updated.preparation),
    );
    expect(reviewPackageSnapshot(reloaded.preparation.review_package)).toBe(
      reviewPackageSnapshot(updated.preparation.review_package),
    );
    expect(
      buildProductionSemanticProposals({
        facts: reloaded.preparation.qualified_facts,
        source_acquisitions: reloaded.preparation.source_acquisitions,
        reconciliation: reloaded.preparation.reconciliation,
      }),
    ).toEqual(prepared.proposals);
  });

  it('appends corrections as revision 2 while retaining and linking revision 1', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const first = await runtime.recordSemanticDecision(ready.id, mapRequest(prepared));
    assertReviewReady(first);
    const prior = first.preparation.bridge.reviewed_semantic_decisions[0];
    const revisedRequest = {
      ...mapRequest(prepared),
      expected_review_snapshot: reviewPackageSnapshot(first.preparation.review_package),
      actor_label: 'operator.corrected',
    };

    const second = await runtime.recordSemanticDecision(ready.id, revisedRequest);
    assertReviewReady(second);
    const history = second.preparation.bridge.reviewed_semantic_decisions;
    expect(history).toHaveLength(2);
    expect(history[0]).toEqual(prior);
    expect(history[1].revision).toBe(2);
    expect(history[1].previous_decision).toEqual(
      artifactReference('reviewed_semantic_decision', prior, prior.id, prior.schema_version),
    );
    expect(second.preparation.bridge.reviewed_semantic_interpretation.entries).toContainEqual(
      expect.objectContaining({
        proposal_id: history[1].proposal_ref.reference,
        decision_ref: artifactReference(
          'reviewed_semantic_decision',
          history[1],
          history[1].id,
          history[1].schema_version,
        ),
        state: 'human_mapped',
      }),
    );
  });

  it('rejects unsupported values without changing the durable job record', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const recordPath = join(storageRoot, `${ready.id}.json`);
    const originalBytes = await readFile(recordPath, 'utf8');
    const request = mapRequest(prepared);

    await expect(
      runtime.recordSemanticDecision(ready.id, { ...request, normalized_value: 999 }),
    ).rejects.toThrow(/not supported by (?:retained source fact|the selected source facts)/i);
    expect(await readFile(recordPath, 'utf8')).toBe(originalBytes);
    expect(serializeJob(await new FileIngestionJobStore(storageRoot).load(ready.id))).toBe(
      serializeJob(ready),
    );
  });

  it.each([
    ['unsupported target', { target: 'electrical.not_a_field' }],
    ['incompatible unit', { normalized_unit: 'V' }],
    [
      'incompatible source context',
      {
        target: 'battery.nominal_capacity_ah',
        normalized_value: 150,
        normalized_unit: 'Ah',
      },
    ],
  ])('rejects an invalid %s without a partial write', async (_label, invalid) => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const recordPath = join(storageRoot, `${ready.id}.json`);
    const originalBytes = await readFile(recordPath, 'utf8');

    await expect(
      runtime.recordSemanticDecision(ready.id, { ...mapRequest(prepared), ...invalid }),
    ).rejects.toThrow();
    expect(await readFile(recordPath, 'utf8')).toBe(originalBytes);
  });

  it('rejects a stale review snapshot and leaves the current decision untouched', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const staleRequest = mapRequest(prepared);
    await runtime.recordSemanticDecision(ready.id, staleRequest);
    const beforeStaleRequest = await readFile(join(storageRoot, `${ready.id}.json`), 'utf8');

    await expect(runtime.recordSemanticDecision(ready.id, staleRequest)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/changed|stale/i),
    });
    expect(await readFile(join(storageRoot, `${ready.id}.json`), 'utf8')).toBe(beforeStaleRequest);
    assertReviewReady(await runtime.getJob(ready.id));
  });

  it('serializes two callers on one snapshot so the second receives a stale conflict', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    const firstRequest = mapRequest(prepared);
    const secondRequest = { ...firstRequest, actor_label: 'operator.second' };
    const results = await Promise.allSettled([
      runtime.recordSemanticDecision(ready.id, firstRequest),
      runtime.recordSemanticDecision(ready.id, secondRequest),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.status).toBe('rejected');
    if (rejected?.status === 'rejected') expect(rejected.reason).toMatchObject({ status: 409 });
    const current = await new FileIngestionJobStore(storageRoot).load(ready.id);
    assertReviewReady(current);
    expect(current.preparation.bridge.reviewed_semantic_decisions).toHaveLength(1);
  });

  it('uses durable CAS when independent job services read the same review state', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const durableStore = new FileIngestionJobStore(storageRoot);
    const seedRuntime = new IngestionJobService({
      store: durableStore,
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: async () => prepared,
      now: () => '2026-09-10T00:00:00.000Z',
    });
    const ready = await createReviewReady(seedRuntime);

    let waitingReads = 0;
    let releasePair!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      releasePair = resolve;
    });
    let holdReads = true;
    const independentStore = (): IngestionJobStore => ({
      create: (job) => durableStore.create(job),
      load: (id) => durableStore.load(id),
      loadVersioned: async (id) => {
        const loaded = await durableStore.loadVersioned(id);
        if (holdReads && id === ready.id) {
          waitingReads++;
          if (waitingReads === 2) {
            holdReads = false;
            releasePair();
          }
          await bothRead;
        }
        return loaded;
      },
      save: (job, expectedVersion) => durableStore.save(job, expectedVersion),
      listJobIds: () => durableStore.listJobIds!(),
    });
    const makeIndependentRuntime = () =>
      new IngestionJobService({
        store: independentStore(),
        preparationRequest: () => ({ adapter }),
        loadCurrentProfiles: async () => [profile],
        prepare: async () => prepared,
        now: () => '2026-09-10T00:00:00.000Z',
      });
    const firstRuntime = makeIndependentRuntime();
    const secondRuntime = makeIndependentRuntime();
    const outcomes = await Promise.allSettled([
      firstRuntime.recordSemanticDecision(ready.id, mapRequest(prepared)),
      secondRuntime.recordSemanticDecision(ready.id, {
        ...mapRequest(prepared),
        actor_label: 'independent.operator',
      }),
    ]);

    expect(waitingReads).toBe(2);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const conflict = outcomes.find((result) => result.status === 'rejected');
    expect(conflict?.status).toBe('rejected');
    if (conflict?.status === 'rejected') expect(conflict.reason).toMatchObject({ status: 409 });
    const reloaded = await durableStore.load(ready.id);
    assertReviewReady(reloaded);
    expect(reloaded.preparation.bridge.reviewed_semantic_decisions).toHaveLength(1);
    expect(reloaded.preparation.bridge.reviewed_semantic_decisions[0].revision).toBe(1);
    expect(deterministicSerialize(reloaded.preparation.qualified_facts)).toBe(
      deterministicSerialize(prepared.qualified_facts),
    );
    expect(deterministicSerialize(reloaded.preparation.proposals)).toBe(
      deterministicSerialize(prepared.proposals),
    );
  });

  it('prevents a stale approval save from overwriting a semantic decision', async () => {
    const storageRoot = await root();
    const prepared = await prepare();
    const durableStore = new FileIngestionJobStore(storageRoot);
    const seedRuntime = new IngestionJobService({
      store: durableStore,
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: async () => prepared,
    });
    const ready = await createReviewReady(seedRuntime);
    assertReviewReady(ready);
    let releaseApprovalSave!: () => void;
    let signalApprovalSave!: () => void;
    const approvalSaveStarted = new Promise<void>((resolve) => {
      signalApprovalSave = resolve;
    });
    const approvalSaveGate = new Promise<void>((resolve) => {
      releaseApprovalSave = resolve;
    });
    const pausingStore: IngestionJobStore = {
      create: (job) => durableStore.create(job),
      load: (id) => durableStore.load(id),
      loadVersioned: (id) => durableStore.loadVersioned(id),
      save: async (job, version) => {
        if (job.approval?.decision === 'approved') {
          signalApprovalSave();
          await approvalSaveGate;
        }
        return durableStore.save(job, version);
      },
      listJobIds: () => durableStore.listJobIds!(),
    };
    const approvalRuntime = new IngestionJobService({
      store: pausingStore,
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
    });
    const decisionRuntime = new IngestionJobService({
      store: durableStore,
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
    });
    const staleApproval = approvalRuntime.submitApproval(ready.id, approvalFor(ready.preparation));
    await approvalSaveStarted;

    const proposal = prepared.proposals.find(
      (item) => item.disposition === 'mapped' && !item.derivation && item.fact_refs?.length,
    );
    if (!proposal) throw new Error('Fixture has no automatically mapped source proposal');
    await decisionRuntime.recordSemanticDecision(ready.id, {
      proposal_id: proposal.id,
      expected_review_snapshot: reviewPackageSnapshot(ready.preparation.review_package),
      actor_label: 'operator.race-test',
      outcome: 'evidence_only',
    });
    releaseApprovalSave();
    await expect(staleApproval).rejects.toMatchObject({ status: 409 });

    const current = await durableStore.load(ready.id);
    assertReviewReady(current);
    expect(current.approval).toBeUndefined();
    expect(current.preparation.bridge.reviewed_semantic_decisions).toHaveLength(1);
    expect(current.preparation.bridge.reviewed_semantic_decisions[0].proposal_ref.reference).toBe(
      proposal.id,
    );
  });

  it('rejects decisions outside review_ready and after approval or finalization', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const created = await runtime.createJob(intake);
    await expect(
      runtime.recordSemanticDecision(created.id, mapRequest(prepared)),
    ).rejects.toMatchObject({ status: 409 });

    const ready = await createReviewReady(runtime);
    const reviewed = await runtime.recordSemanticDecision(ready.id, mapRequest(prepared));
    assertReviewReady(reviewed);
    await runtime.submitApproval(ready.id, approvalFor(reviewed.preparation));
    await expect(
      runtime.recordSemanticDecision(ready.id, mapRequest(prepared)),
    ).rejects.toMatchObject({ status: 409 });

    const secondReady = await createReviewReady(runtime);
    const secondReviewed = await runtime.recordSemanticDecision(
      secondReady.id,
      mapRequest(prepared),
    );
    assertReviewReady(secondReviewed);
    await runtime.submitApproval(secondReady.id, approvalFor(secondReviewed.preparation));
    const finalized = await runtime.finalizeJob(secondReady.id, {
      destinationRoot: await root(),
      write: true,
    });
    expect(finalized.state).toBe('finalized');
    await expect(
      runtime.recordSemanticDecision(secondReady.id, mapRequest(prepared)),
    ).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    ['evidence_only', { outcome: 'evidence_only' }],
    [
      'schema_gap',
      {
        outcome: 'schema_gap',
        schema_gap: {
          concept_key: 'electrical.output_ampacity',
          explanation: 'A reviewed canonical field is not available.',
        },
        rationale: 'Retain the concept for schema maintenance.',
      },
    ],
    ['reject', { outcome: 'reject', rationale: 'The source statement is mis-scoped.' }],
    [
      'not_applicable',
      { outcome: 'not_applicable', rationale: 'This statement does not apply to this product.' },
    ],
    ['unresolved', { outcome: 'unresolved' }],
  ] as const)(
    'persists and reloads the distinct %s outcome without projecting it',
    async (_name, outcomeFields) => {
      const storageRoot = await root();
      const prepared = await prepare('10 A', mysteryRatingTable);
      const { runtime } = service(storageRoot, prepared);
      const ready = await createReviewReady(runtime);
      const request = {
        ...semanticRequestBase(prepared),
        ...outcomeFields,
      } as SemanticDecisionRequest;

      const updated = await runtime.recordSemanticDecision(ready.id, request);
      assertReviewReady(updated);
      const reloaded = await new FileIngestionJobStore(storageRoot).load(ready.id);
      assertReviewReady(reloaded);
      const decision = reloaded.preparation.bridge.reviewed_semantic_decisions[0];
      expect(decision.outcome).toBe(outcomeFields.outcome);
      expect(
        reloaded.preparation.bridge.reviewed_semantic_interpretation.entries.find(
          (entry) => entry.proposal_id === decision.proposal_ref.reference,
        )?.state,
      ).toBe(outcomeFields.outcome);
      expect(reloaded.preparation.bridge.facts.some((fact) => fact.raw_value === '150 A')).toBe(
        false,
      );
      if (outcomeFields.outcome === 'schema_gap')
        expect(decision.schema_gap).toEqual(outcomeFields.schema_gap);
      if (outcomeFields.outcome === 'reject' || outcomeFields.outcome === 'not_applicable')
        expect(decision.outcome).toBe(outcomeFields.outcome);
    },
  );

  it('keeps explicit unresolved distinct from no adjudication and preserves selected-fact provenance', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const { runtime } = service(storageRoot, prepared);
    const ready = await createReviewReady(runtime);
    expect(ready.preparation.bridge.reviewed_semantic_decisions).toEqual([]);
    expect(
      ready.preparation.bridge.reviewed_semantic_interpretation.entries.find(
        (entry) => entry.proposal_id === unknownProposal(prepared).id,
      )?.state,
    ).toBe('automatic');

    const request: SemanticDecisionRequest = {
      ...semanticRequestBase(prepared),
      outcome: 'unresolved',
    };
    const updated = await runtime.recordSemanticDecision(ready.id, request);
    const reloaded = await new FileIngestionJobStore(storageRoot).load(ready.id);
    assertReviewReady(reloaded);
    const decision = reloaded.preparation.bridge.reviewed_semantic_decisions[0];
    expect(decision.outcome).toBe('unresolved');
    expect(decision.selected_fact_refs?.map((reference) => reference.reference)).toEqual(
      request.selected_fact_ids,
    );
    expect(updated.preparation?.status).toBe('review_ready');
    expect(
      reloaded.preparation.bridge.reviewed_semantic_interpretation.entries.find(
        (entry) => entry.proposal_id === decision.proposal_ref.reference,
      )?.state,
    ).toBe('unresolved');
  });

  it('does not persist a decision when the atomic job replacement fails', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const store = new FileIngestionJobStore(storageRoot);
    const runtime = new IngestionJobService({
      store,
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: async () => prepared,
      now: () => '2026-09-10T00:00:00.000Z',
    });
    const ready = await createReviewReady(runtime);
    const recordPath = join(storageRoot, `${ready.id}.json`);
    const originalBytes = await readFile(recordPath, 'utf8');
    const failure = new Error('simulated durable-store failure');
    vi.spyOn(replacement, 'replaceJobRecord').mockRejectedValue(failure);

    await expect(runtime.recordSemanticDecision(ready.id, mapRequest(prepared))).rejects.toBe(
      failure,
    );
    expect(await readFile(recordPath, 'utf8')).toBe(originalBytes);
    expect(serializeJob(await store.load(ready.id))).toBe(serializeJob(ready));
  });

  it('rejects a derived proposal before recording a decision', async () => {
    const storageRoot = await root();
    const prepared = await prepare('10 A', mysteryRatingTable);
    const store = new FileIngestionJobStore(storageRoot);
    const runtime = new IngestionJobService({
      store,
      preparationRequest: () => ({ adapter }),
      loadCurrentProfiles: async () => [profile],
      prepare: async () => prepared,
    });
    const ready = await createReviewReady(runtime);
    const proposal = unknownProposal(prepared);
    const markedDerived = {
      ...proposal,
      derivation: {} as NonNullable<typeof proposal.derivation>,
    };
    const proposals = ready.preparation.proposals.map((item) =>
      item.id === proposal.id ? markedDerived : item,
    );
    const bridgeProposals = ready.preparation.bridge.proposals.map((item) =>
      item.id === proposal.id ? markedDerived : item,
    );
    const changed = {
      ...ready,
      preparation: {
        ...ready.preparation,
        proposals,
        bridge: { ...ready.preparation.bridge, proposals: bridgeProposals },
      },
    };
    // Inject the marker at the service boundary. The durable store now
    // rejects artificial proposal changes that cannot be reproduced.
    const { version } = await store.loadVersioned(ready.id);
    vi.spyOn(store, 'loadVersioned').mockResolvedValueOnce({ job: changed, version });
    const originalBytes = await readFile(join(storageRoot, `${ready.id}.json`), 'utf8');

    await expect(
      runtime.recordSemanticDecision(ready.id, {
        ...mapRequest(prepared),
        proposal_id: proposal.id,
      }),
    ).rejects.toThrow(/derived semantic proposals/i);
    expect(await readFile(join(storageRoot, `${ready.id}.json`), 'utf8')).toBe(originalBytes);
  });
});
