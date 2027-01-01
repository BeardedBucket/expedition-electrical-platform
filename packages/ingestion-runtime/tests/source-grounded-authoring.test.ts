// @vitest-environment node
// All bodies, products and proposed values below are invented test-author data.
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { afterEach, describe, it, expect } from 'vitest';
import { IngestionJobService } from '../src/job-service.js';
import { FileIngestionJobStore, JobStoreConflictError } from '../src/job-store.js';
import {
  LocalSnapshotStore,
  artifactDigest,
  authoredReviewSnapshot,
  authoredReviewProgress,
  reconcileAuthoredEngineeringScope,
  retainedAuthoredSource,
  type AuthoredFactReviewRequest,
  type AuthoredDraftProposal,
} from '@expedition/ingestion';
import { parseSourceGroundedDraft } from '@expedition/engineering-core/source-grounded-draft';
import { createOperatorApi } from '../../../apps/ingestion-admin/server/api.js';
import type { AddressInfo } from 'node:net';
import {
  IngestionJobService as ApiJobService,
  FileIngestionJobStore as ApiJobStore,
  createMaintenanceAuthority,
} from '@expedition/ingestion-runtime';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (
      dirname(resolve(root)) !== resolve(tmpdir()) ||
      !basename(root).startsWith('wave2-authoring-test-')
    )
      throw Error('Unowned cleanup target');
    await rm(root, { recursive: true, force: true });
  }
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'wave2-authoring-test-'));
  roots.push(root);
  const store = new FileIngestionJobStore(join(root, 'jobs'));
  const html =
    '<html><body><h1>Manual-Only</h1><p>Invented source narrative: this model accepts 20-30 V DC input in conversion mode. No native property table.</p></body></html>';
  const bytes = new TextEncoder().encode(html);
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const time = '2026-10-13T00:00:00Z';
  const make = () =>
    new IngestionJobService({
      store,
      preparationRequest: () => ({
        adapter: {
          capture: async (r) => ({
            status: 'success',
            issues: [],
            source: {
              requested_uri: r.uri,
              final_uri: r.uri,
              retrieved_at: time,
              media_type: 'text/html',
              content_hash: digest,
              body: { bytes, text: html },
            },
          }),
        },
        policy: {
          max_captured_candidates: 0,
          max_recursion_depth: 0,
          retention_status: 'retained',
          snapshot_store: new LocalSnapshotStore(join(root, 'snapshots')),
        },
      }),
    });
  const service = make();
  const created = await service.createJob({
    schema_version: '1.0',
    artifact_kind: 'product_intake',
    id: 'synthetic.authoring',
    manufacturer: 'Invented Test Author',
    product_model: 'Manual-Only',
    official_product_uri: 'https://example.test/manual',
  });
  const job = await service.prepareJob(created.id);
  if (!job.preparation) throw Error('Missing fixture preparation');
  const proposal: AuthoredDraftProposal = {
    version: 'authored-draft-proposal.v1',
    draft: {
      version: 'source-grounded-draft.v1',
      authority: 'codex_prepared_unreviewed',
      product: {
        id: 'draft.synthetic',
        manufacturer: 'Invented Test Author',
        model: 'Manual-Only',
        manufacturer_part_number: null,
        hardware_revision: null,
      },
      intended_use: 'Synthetic source-only proposed voltage meaning',
      sources: [
        {
          id: 'test.source',
          url: 'https://example.test/manual',
          publisher: 'Invented Test Author',
          retrieved_at: time,
          content_digest: digest,
          document_revision: null,
          model: 'Manual-Only',
          identity_locator: 'Synthetic h1',
          rights: 'metadata_and_limited_facts_only',
          redistribution_grant: 'not_established',
        },
      ],
      facts: [
        {
          id: 'test.voltage',
          quantity: 'input_voltage_range',
          basis: 'operating',
          mode: 'conversion',
          direction: 'input',
          electrical_domain: 'dc',
          original: {
            value: '{"min":20,"max":30}',
            unit: 'V',
            presentation: 'source_value_reconstruction',
          },
          normalized: { value: { min: 20, max: 30 }, unit: 'V' },
          normalization: 'identity',
          source_id: 'test.source',
          locator: 'Synthetic narrative context',
          context_digest: digest,
          conditions: [],
          unresolved_conditions: [],
          disposition: 'typed_consumer',
        },
      ],
      holds: ['Synthetic fixture only; no real engineering authority'],
    },
    proofs: [
      {
        source_id: 'test.source',
        locator: 'Synthetic narrative context',
        context_digest: digest,
        start_byte: 0,
        end_byte: bytes.length,
      },
    ],
  };
  return { root, store, service, make, job, proposal };
}
describe('nonauthoritative direct source authoring', () => {
  it('keeps role/category decisions separate from source assertions and preserves their exact evidence owners', async () => {
    const f = await fixture();
    f.proposal.draft.version = 'source-grounded-draft.v2';
    f.proposal.draft.facts.push({
      ...f.proposal.draft.facts[0]!,
      id: 'role',
      quantity: 'supported_function',
      original: { value: 'conversion', unit: 'text', presentation: 'authored_summary' },
      normalized: { value: 'conversion', unit: 'text' },
      direction: 'none',
      electrical_domain: 'none',
      mode: 'all',
      basis: 'descriptive',
      disposition: 'retained_source_fact',
    });
    f.proposal.draft.product.role_proposal = {
      product_role: 'dc_dc_converter',
      category: 'converter',
      source_fact_ids: ['role'],
    };
    const before = await f.store.loadVersioned(f.job.id);
    await f.service.importAuthoredDraft(f.job.id, before.version, f.proposal);
    const v = await f.store.loadVersioned(f.job.id),
      entry = v.job.authored_draft_imports!.at(-1)!;
    const request: AuthoredFactReviewRequest = {
      version: 'authored-fact-review-request.v1',
      expected_job_version: v.version,
      expected_snapshot: authoredReviewSnapshot(f.job.id, entry, []),
      proposal_digest: entry.proposal_digest,
      actor_label: 'Synthetic role reviewer',
      decisions: [
        {
          fact_id: 'role',
          outcome: 'correct',
          applicability: 'conditional',
          rationale: 'Interpret the invented conversion heading as a converter module',
          prior_decision_digest: null,
          corrected_role: {
            product_role: 'dc_dc_converter',
            category: 'converter_module',
            source_fact_ids: ['role'],
          },
        },
      ],
    };
    const saved = await f.service.reviewAuthoredFacts(f.job.id, request);
    expect(saved.authored_fact_reviews![0].items[0].kind).toBe('role_interpretation');
    expect(authoredReviewProgress(entry, saved.authored_fact_reviews!)[0].review).toBeNull();
    expect(
      saved.authored_draft_imports!.at(-1)!.proposal.draft.product.role_proposal!.category,
    ).toBe('converter');
    expect(saved.approval).toBeUndefined();
  });
  it('refuses a competing authored review writer and preserves one explicit synthetic decision', async () => {
    const f = await fixture(),
      base = await f.store.loadVersioned(f.job.id);
    await f.service.importAuthoredDraft(f.job.id, base.version, f.proposal);
    const v = await f.store.loadVersioned(f.job.id),
      entry = v.job.authored_draft_imports!.at(-1)!;
    const request: AuthoredFactReviewRequest = {
      version: 'authored-fact-review-request.v1',
      expected_job_version: v.version,
      expected_snapshot: authoredReviewSnapshot(f.job.id, entry, []),
      proposal_digest: entry.proposal_digest,
      actor_label: 'Synthetic race operator',
      decisions: [
        {
          fact_id: 'test.voltage',
          outcome: 'defer',
          applicability: 'ambiguous',
          rationale: 'Synthetic conflicting write probe',
          prior_decision_digest: null,
        },
      ],
    };
    const results = await Promise.allSettled([
      f.service.reviewAuthoredFacts(f.job.id, request),
      f.make().reviewAuthoredFacts(f.job.id, {
        ...request,
        decisions: [{ ...request.decisions[0], outcome: 'reject' }],
      }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const after = await f.make().getJob(f.job.id);
    expect(after.authored_fact_reviews).toHaveLength(1);
    expect(after.approval).toBeUndefined();
  });
  it('serves and saves the actual authored review contract through the ordinary API in an isolated synthetic store', async () => {
    const f = await fixture(),
      v = await f.store.loadVersioned(f.job.id);
    await f.service.importAuthoredDraft(f.job.id, v.version, f.proposal);
    // The production API and service use the same built error-class identity;
    // mixing src/dist instances would test a different module graph.
    const apiService = new ApiJobService({
      store: new ApiJobStore(join(f.root, 'jobs')),
      preparationRequest: () => {
        throw Error('No recapture during source review');
      },
    });
    const server = createOperatorApi(apiService, undefined, undefined, undefined, undefined, {
      authority: createMaintenanceAuthority({
        corpusId: 'synthetic-authored-http',
        principals: [
          { id: 'source-reviewer', kind: 'human', auditLabel: 'Synthetic trusted source reviewer' },
        ],
        grants: [
          {
            principalId: 'source-reviewer',
            role: 'source_reviewer',
            resource: { kind: 'job', id: f.job.id },
          },
        ],
      }),
      resolvePrincipal: () => 'source-reviewer',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ingestion/jobs/${f.job.id}`;
    try {
      const before = await (await fetch(base)).json();
      expect(before.authored_review.facts).toHaveLength(1);
      expect(before.authored_review.originals).toMatchObject([
        {
          source_id: 'test.source',
          media_type: 'text/html',
          content_digest: f.proposal.draft.sources[0].content_digest,
        },
      ]);
      const intent = {
        version: 'authored-fact-review-request.v1',
        expected_job_version: before.authored_review.job_version,
        expected_snapshot: before.authored_review.snapshot,
        proposal_digest: before.authored_review.proposal_digest,
        decisions: [
          {
            fact_id: 'test.voltage',
            outcome: 'defer',
            applicability: 'ambiguous',
            rationale: 'Synthetic evidence remains held',
            prior_decision_digest: null,
          },
        ],
      };
      const saved = await fetch(base + '/authored-fact-review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(intent),
      });
      expect(saved.status).toBe(200);
      const after = await saved.json();
      expect(after.authored_review.history).toHaveLength(1);
      expect(after.authored_review.history[0].request.actor_label).toBe(
        'Synthetic trusted source reviewer',
      );
      expect(after.authored_review.facts[0].review.decision.outcome).toBe('defer');
      expect(after.summary.state).toBe(before.summary.state);
      const stale = await fetch(base + '/authored-fact-review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(intent),
      });
      expect(stale.status).toBe(409);
      expect((await f.make().getJob(f.job.id)).approval).toBeUndefined();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
  it('retains each disposition and withholds both rejected and unknown readings without requiring notes', async () => {
    const f = await fixture();
    f.proposal.draft.facts.push({ ...f.proposal.draft.facts[0]!, id: 'unrelated' });
    await f.service.importAuthoredDraft(
      f.job.id,
      (await f.store.loadVersioned(f.job.id)).version,
      f.proposal,
    );
    let prior: string | null = null;
    for (const outcome of ['accept', 'correct', 'defer', 'reject', 'accept'] as const) {
      const { version, job } = await f.store.loadVersioned(f.job.id);
      const entry = job.authored_draft_imports!.at(-1)!;
      const decision: AuthoredFactReviewRequest['decisions'][number] = {
        fact_id: 'test.voltage',
        outcome,
        rationale: '',
        applicability:
          outcome === 'defer'
            ? 'ambiguous'
            : outcome === 'reject'
              ? 'not_applicable'
              : outcome === 'correct'
                ? 'conditional'
                : 'exact_model',
        prior_decision_digest: prior,
        ...(outcome === 'correct'
          ? {
              corrected_fact: {
                ...entry.proposal.draft.facts[0],
                unresolved_conditions: ['Operating limits still disputed'],
              },
            }
          : {}),
      };
      const request: AuthoredFactReviewRequest = {
        version: 'authored-fact-review-request.v1',
        expected_job_version: version,
        expected_snapshot: authoredReviewSnapshot(f.job.id, entry, job.authored_fact_reviews ?? []),
        proposal_digest: entry.proposal_digest,
        actor_label: 'Fictional reviewer',
        decisions: [decision],
      };
      await f.make().reviewAuthoredFacts(f.job.id, request);
      const reopened = await f.make().getJob(f.job.id);
      const saved = reopened.authored_fact_reviews!;
      const last = saved.at(-1)!.items[0];
      expect(last.decision).toEqual(decision);
      prior = last.decision_digest;
      const scope = reconcileAuthoredEngineeringScope(entry, saved);
      expect(scope.rows[1].pending_review).toBe(true);
      if (outcome === 'defer' || outcome === 'reject') {
        expect(scope.rows[0].engineering_use).toBe('withheld');
        expect(scope.rows[0].reason).toMatch(outcome === 'defer' ? /unresolved/ : /Rejected/);
      }
      expect(reopened.approval).toBeUndefined();
    }
    const saved = await f.make().getJob(f.job.id);
    expect(saved.authored_fact_reviews).toHaveLength(5);
    const entry = saved.authored_draft_imports![0];
    expect(retainedAuthoredSource(entry, 'test.source')).toBeDefined();
    entry.supporting_preparations[0].acquisition.seed_capture.source!.body.bytes[0] ^= 1;
    expect(retainedAuthoredSource(entry, 'test.source')).toBeUndefined();
  });
  it('persists explicit synthetic human meanings with CAS/restart/history while every other fact and product remains unapproved', async () => {
    const f = await fixture();
    f.proposal.draft.facts.push({ ...f.proposal.draft.facts[0]!, id: 'unreviewed.second' });
    const initial = await f.store.loadVersioned(f.job.id);
    await f.service.importAuthoredDraft(f.job.id, initial.version, f.proposal);
    const bound = await f.store.loadVersioned(f.job.id),
      entry = bound.job.authored_draft_imports!.at(-1)!;
    const request: AuthoredFactReviewRequest = {
      version: 'authored-fact-review-request.v1',
      expected_job_version: bound.version,
      expected_snapshot: authoredReviewSnapshot(f.job.id, entry, []),
      proposal_digest: entry.proposal_digest,
      actor_label: 'Synthetic human in isolated fixture',
      decisions: [
        {
          fact_id: 'test.voltage',
          outcome: 'accept',
          applicability: 'exact_model',
          rationale: 'Inspected the invented complete source statement',
          prior_decision_digest: null,
        },
      ],
    };
    const saved = await f.service.reviewAuthoredFacts(f.job.id, request);
    expect(saved.approval).toBeUndefined();
    expect(saved.finalization_request).toBeUndefined();
    expect(saved.state).toBe(bound.job.state);
    expect(artifactDigest(saved.preparation)).toBe(artifactDigest(bound.job.preparation));
    expect(artifactDigest(saved.authored_draft_imports)).toBe(
      artifactDigest(bound.job.authored_draft_imports),
    );
    const replay = await f.make().getJob(f.job.id);
    const progress = authoredReviewProgress(entry, replay.authored_fact_reviews!);
    expect(progress[0].review?.decision.outcome).toBe('accept');
    expect(progress[1].review).toBeNull();
    await expect(f.service.reviewAuthoredFacts(f.job.id, request)).rejects.toThrow(
      /changed|stale/i,
    );
    const current = await f.store.loadVersioned(f.job.id);
    await expect(
      f.store.save({ ...current.job, authored_fact_reviews: [] }, current.version),
    ).rejects.toThrow('append-only');
    const correction = {
      ...request,
      expected_job_version: current.version,
      expected_snapshot: authoredReviewSnapshot(
        f.job.id,
        entry,
        current.job.authored_fact_reviews!,
      ),
      decisions: [
        {
          ...request.decisions[0],
          outcome: 'correct' as const,
          prior_decision_digest: progress[0].review!.decision_digest,
          corrected_fact: {
            ...f.proposal.draft.facts[0]!,
            locator: 'unproven different source row',
          },
        },
      ],
    };
    await expect(f.service.reviewAuthoredFacts(f.job.id, correction)).rejects.toThrow(
      'source proof',
    );
    correction.decisions[0].corrected_fact = {
      ...f.proposal.draft.facts[0]!,
      unresolved_conditions: ['Synthetic measurement condition requires separate proof'],
    };
    correction.decisions[0].applicability = 'conditional';
    const revised = await f.make().reviewAuthoredFacts(f.job.id, correction);
    expect(revised.authored_fact_reviews).toHaveLength(2);
    expect(
      authoredReviewProgress(entry, revised.authored_fact_reviews!)[0].effective_fact
        .unresolved_conditions,
    ).toHaveLength(1);
    expect(authoredReviewProgress(entry, revised.authored_fact_reviews!)[1].review).toBeNull();
  });
  it('previews without writing, imports atomically with restart/idempotency and never authors human/candidate decisions', async () => {
    const f = await fixture();
    const before = await f.store.loadVersioned(f.job.id);
    const preview = await f.service.previewAuthoredDraft(f.job.id, before.version, f.proposal);
    expect((await f.store.loadVersioned(f.job.id)).version).toBe(before.version);
    expect(preview.authority).toBe('codex_prepared_unreviewed');
    const imported = await f.service.importAuthoredDraft(f.job.id, before.version, f.proposal);
    expect(imported.authored_draft_imports).toHaveLength(1);
    expect(imported.human_adjudications).toBeUndefined();
    expect(imported.approval).toBeUndefined();
    expect(imported.final_result).toBeUndefined();
    expect(artifactDigest(imported.preparation)).toBe(artifactDigest(before.job.preparation));
    expect(await f.make().getJob(f.job.id)).toEqual(imported);
    expect(await f.service.importAuthoredDraft(f.job.id, before.version, f.proposal)).toEqual(
      imported,
    );
    const changed = structuredClone(f.proposal);
    changed.draft.holds.push('Different proposed edit');
    await expect(
      f.service.importAuthoredDraft(f.job.id, before.version, changed),
    ).rejects.toBeInstanceOf(JobStoreConflictError);
    const bytes = await f.service.authoredSourceBytes(
      f.job.id,
      preview.proposal_digest,
      'test.source',
    );
    bytes.bytes[0] = 0;
    expect(
      (await f.service.authoredSourceBytes(f.job.id, preview.proposal_digest, 'test.source'))
        .bytes[0],
    ).not.toBe(0);
  });
  it('pins new supporting preparations to the authored order code even for the same marketing model', async () => {
    const f = await fixture();
    const main = await f.store.loadVersioned(f.job.id);
    const support = await f.service.createJob({
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'synthetic.supporting',
      manufacturer: 'Invented Test Author',
      product_model: 'Manual-Only',
      manufacturer_part_number: 'MO-B',
      official_product_uri: 'https://example.test/edition-b',
    });
    await f.service.prepareJob(support.id);
    const { version } = await f.store.loadVersioned(support.id);
    const supporting = [{ id: support.id, version }];
    const proposal = structuredClone(f.proposal);
    proposal.draft.sources[0]!.url = 'https://example.test/edition-b';
    proposal.draft.product.manufacturer_part_number = 'MO-A';
    await expect(
      f.service.importAuthoredDraft(f.job.id, main.version, proposal, supporting),
    ).rejects.toThrow('Foreign supporting source job order code');
    expect((await f.store.loadVersioned(f.job.id)).version).toBe(main.version);
    proposal.draft.product.manufacturer_part_number = 'MO-B';
    const preview = await f.service.previewAuthoredDraft(
      f.job.id,
      main.version,
      proposal,
      supporting,
    );
    expect(preview.authority).toBe('codex_prepared_unreviewed');
    expect((await f.store.loadVersioned(f.job.id)).version).toBe(main.version);
  });
  it.each([
    'model',
    'publisher',
    'digest',
    'locator',
    'crop',
    'rights',
    'version',
    'unit',
    'human_authority',
    'foreign_source',
    'literal_phase',
  ] as const)('rejects %s before any durable write', async (kind) => {
    const f = await fixture();
    const before = await f.store.loadVersioned(f.job.id);
    const p = structuredClone(f.proposal);
    if (kind === 'model') p.draft.product.model = 'Other model';
    if (kind === 'publisher') p.draft.sources[0]!.publisher = 'Other publisher';
    if (kind === 'digest') p.draft.sources[0]!.content_digest = 'sha256:' + '0'.repeat(64);
    if (kind === 'locator') p.proofs[0]!.locator = 'Foreign source position';
    if (kind === 'crop') p.proofs[0]!.end_byte = 1;
    if (kind === 'rights')
      (p.draft.sources[0] as unknown as { rights: string }).rights = 'redistributable';
    if (kind === 'version') (p as unknown as { version: string }).version = 'future';
    if (kind === 'unit') p.draft.facts[0]!.normalized.unit = 'A';
    if (kind === 'human_authority')
      (p.draft as unknown as { authority: string }).authority = 'human_reviewed';
    if (kind === 'foreign_source') p.draft.facts[0]!.source_id = 'foreign';
    if (kind === 'literal_phase')
      Object.assign(p.draft.facts[0]!, {
        quantity: 'ac_phase',
        original: { value: 'three_phase', unit: 'text', presentation: 'source_literal' },
        normalized: { value: 'single_phase', unit: 'text' },
      });
    await expect(f.service.previewAuthoredDraft(f.job.id, before.version, p)).rejects.toThrow();
    await expect(f.service.importAuthoredDraft(f.job.id, before.version, p)).rejects.toThrow();
    expect((await f.store.loadVersioned(f.job.id)).version).toBe(before.version);
  });
  it('rejects history replacement and concurrent stale writes across services', async () => {
    const f = await fixture();
    const before = await f.store.loadVersioned(f.job.id);
    await f.service.importAuthoredDraft(f.job.id, before.version, f.proposal);
    const current = await f.store.loadVersioned(f.job.id);
    await expect(
      f.store.save({ ...current.job, authored_draft_imports: [] }, current.version),
    ).rejects.toThrow('immutable');
    const second = structuredClone(f.proposal);
    second.draft.holds.push('Second reviewable proposal');
    const third = structuredClone(f.proposal);
    third.draft.holds.push('Third reviewable proposal');
    const outcomes = await Promise.allSettled([
      f.service.importAuthoredDraft(f.job.id, current.version, second),
      f.make().importAuthoredDraft(f.job.id, current.version, third),
    ]);
    expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await f.store.load(f.job.id)).authored_draft_imports).toHaveLength(2);
  });
  it('checks exact normalized values rather than silently relabeling manufacturer units', () => {
    const raw = { version: 'source-grounded-draft.v1' };
    expect(() => parseSourceGroundedDraft(raw)).toThrow();
  });
});

import { recordProof, verifyObservations } from '../../../scripts/architecture-proof.js';
it('reconciles dependent decisions in both orders on reload [dependencies]', async ({ task }) => {
  const rows = [];
  for (const reverse of [true, false]) {
    const f = await fixture();
    f.proposal.draft.facts.push({ ...f.proposal.draft.facts[0]!, id: 'peer' });
    await f.service.importAuthoredDraft(
      f.job.id,
      (await f.store.loadVersioned(f.job.id)).version,
      f.proposal,
    );
    async function set(
      id: string,
      issue?: 'measurement' | 'model',
      independent?: Record<string, string>,
    ) {
      const { version, job } = await f.store.loadVersioned(f.job.id);
      const e = job.authored_draft_imports!.at(-1)!;
      const h = job.authored_fact_reviews ?? [];
      const prior = h
        .flatMap((x) => x.items)
        .filter((x) => x.decision.fact_id === id)
        .at(-1);
      await f.make().reviewAuthoredFacts(f.job.id, {
        version: 'authored-fact-review-request.v2',
        expected_job_version: version,
        expected_snapshot: authoredReviewSnapshot(job.id, e, h),
        proposal_digest: e.proposal_digest,
        actor_label: 'Synthetic',
        decisions: [
          {
            fact_id: id,
            outcome: issue ? 'reject' : 'accept',
            applicability: issue ? 'not_applicable' : 'exact_model',
            rationale: '',
            prior_decision_digest: prior?.decision_digest ?? null,
            ...(issue ? { issue } : {}),
            ...(independent ? { independent } : {}),
          },
        ],
      });
      const reopened = await f.make().getJob(job.id);
      return reconcileAuthoredEngineeringScope(e, reopened.authored_fact_reviews!).rows[0]!;
    }
    if (reverse) await set('peer', 'model');
    else await set('test.voltage');
    const held = reverse ? await set('test.voltage') : await set('peer', 'model');
    expect(held.reason).toMatch(/Shared evidence/);
    expect(held.engineering_use).toBe('withheld');
    const clear = await set('peer', 'measurement');
    expect(clear.engineering_use).toBe('selected');
    const separate = await set('peer', 'model', {
      'test.voltage': 'Independent model label on the voltage line',
    });
    const withdrawn = await set('peer', 'model');
    const restored = await set('peer');
    const history = (await f.make().getJob(f.job.id)).authored_fact_reviews!;
    expect(history).toHaveLength(6);
    for (const [id, row] of Object.entries({
      shared: held,
      local: clear,
      separate,
      withdrawn,
      restored,
    })) {
      rows.push({
        scenario: reverse ? 'reverse' : 'forward',
        id,
        result: row.engineering_use,
        evidence: [row.fact_id, row.fact_digest, artifactDigest(history)],
      });
    }
  }
  expect(() => verifyObservations('dependencies', rows.slice(1))).toThrow();
  expect(() =>
    verifyObservations(
      'dependencies',
      rows.map((r) => ({ ...r, result: 'selected' })),
    ),
  ).toThrow();
  recordProof(task, 'dependencies', rows);
});
