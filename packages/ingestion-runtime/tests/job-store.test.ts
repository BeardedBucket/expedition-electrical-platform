// @vitest-environment node
import { mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileIngestionJobStore, JobStoreConflictError } from '../src/job-store.js';
import type { IngestionJob } from '../src/job-service.js';
import {
  artifactDigest,
  artifactReference,
  buildProductionProductCandidate,
  buildProductionReviewPackage,
  prepareProductionIngestReview,
  PRODUCTION_SCHEMA_VERSION,
  validateProductionArtifactSchema,
  type ReviewedSemanticDecision,
} from '@expedition/ingestion';
import { resolutionAdapter } from '../../ingestion/tests/fixtures/source-resolution.js';
import * as replacement from '../src/file-replacement.js';

const replaceJobRecord = replacement.replaceJobRecord;
const roots: string[] = [];
const job: IngestionJob = {
  schema_version: '1.0',
  id: '11111111-1111-1111-1111-111111111111',
  created_at: '2026-09-27T00:00:00.000Z',
  updated_at: '2026-09-27T00:00:00.000Z',
  state: 'created',
  intake: {
    schema_version: '1.0',
    artifact_kind: 'product_intake',
    id: 'intake.test',
    manufacturer: 'Example',
    product_model: 'Example Model',
    manufacturer_part_number: 'EX-1',
    official_product_uri: 'https://example.test/product',
  },
};
const nextJob: IngestionJob = {
  ...job,
  state: 'preparing',
  updated_at: '2026-09-27T00:00:01.000Z',
};

const decisionReference = (
  kind: 'semantic_proposal' | 'qualified_fact',
  reference: string,
  marker: string,
) => ({
  kind,
  reference_schema_version: PRODUCTION_SCHEMA_VERSION,
  referenced_artifact_schema_version: PRODUCTION_SCHEMA_VERSION,
  digest: `sha256:${marker.repeat(64)}`,
  digest_algorithm: 'sha256' as const,
  reference,
});

const makeDecision = (
  revision: number,
  id: string,
  actor = 'operator.test',
  previous?: ReviewedSemanticDecision,
): ReviewedSemanticDecision => ({
  schema_version: PRODUCTION_SCHEMA_VERSION,
  artifact_kind: 'reviewed_semantic_decision',
  id,
  revision,
  ...(previous
    ? {
        previous_decision: artifactReference(
          'reviewed_semantic_decision',
          previous,
          previous.id,
          previous.schema_version,
        ),
      }
    : {}),
  proposal_ref: decisionReference('semantic_proposal', `semantic-proposal.${'a'.repeat(24)}`, 'a'),
  fact_refs: [decisionReference('qualified_fact', 'qualified-fact.test', 'b')],
  input_snapshot: `sha256:${'d'.repeat(64)}`,
  outcome: 'evidence_only',
  actor: { kind: 'operator_label', identifier: actor },
  recorded_at: `2026-09-27T00:00:0${revision}.000Z`,
  validation_policy_version: 'reviewed-semantic.v1',
});

function withSemanticHistory(
  current: IngestionJob,
  decisions?: readonly ReviewedSemanticDecision[],
): IngestionJob {
  const preparation = current.preparation;
  if (preparation?.status !== 'review_ready') throw new Error('Expected a synthetic review.');
  const bridge = buildProductionProductCandidate({
    ...preparation,
    facts: preparation.qualified_facts,
    reviewed_semantic_decisions: decisions,
  });
  const review_package = buildProductionReviewPackage({ ...preparation, bridge });
  const { reviewed_semantic_decisions: _history, ...withoutHistory } = bridge;
  return {
    ...current,
    preparation: {
      ...preparation,
      review_package,
      // Exercise the older producer shape with an interpretation and absent
      // optional history while still using the production interpretation.
      bridge: decisions === undefined ? (withoutHistory as typeof bridge) : bridge,
    },
  };
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'job-store-replacement-'));
  roots.push(root);
  const store = new FileIngestionJobStore(root);
  await store.create(job);
  const version = (await store.loadVersioned(job.id)).version;
  const destination = join(root, `${job.id}.json`);
  const original = await readFile(destination, 'utf8');
  return { root, store, destination, original, version };
}

async function setupSemanticHistory(decisions?: readonly ReviewedSemanticDecision[]): Promise<{
  readonly root: string;
  readonly store: FileIngestionJobStore;
  readonly destination: string;
  readonly version: string;
  readonly current: IngestionJob;
}> {
  const root = await mkdtemp(join(tmpdir(), 'job-store-semantic-history-'));
  roots.push(root);
  const store = new FileIngestionJobStore(root);
  const preparation = await prepareProductionIngestReview({
    intake: job.intake,
    adapter: resolutionAdapter({
      html: '<html><body><h1>Example Model EX-1</h1><p>Example product information.</p></body></html>',
    }),
  });
  const current = withSemanticHistory({ ...job, state: 'review_ready', preparation }, decisions);
  for (const decision of decisions ?? [])
    expect(validateProductionArtifactSchema(decision)).toEqual([]);
  await store.create(current);
  return {
    root,
    store,
    destination: join(root, `${job.id}.json`),
    version: (await store.loadVersioned(job.id)).version,
    current,
  };
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('job-store atomic replacement and cleanup', () => {
  it.each(['manufacturer_part_number', 'official_product_uri'] as const)(
    'preserves absent %s through durable reload',
    async (field) => {
      const { root, store } = await setup();
      const intake = { ...job.intake };
      delete intake[field];
      const state = field === 'official_product_uri' ? 'source_resolution_required' : 'created';
      const absentId = '22222222-2222-2222-2222-222222222222';
      await store.create({ ...job, id: absentId, intake, state });
      const reloaded = await new FileIngestionJobStore(root).load(absentId);
      expect(reloaded.intake).toEqual(intake);
      expect(reloaded.intake).not.toHaveProperty(field);
      expect(reloaded.state).toBe(state);
    },
  );
  it('keeps the old valid record throughout contention, installs the exact new record, and cleans the temp file', async () => {
    const { root, store, destination, original, version } = await setup();
    const delay = vi.fn(async () => {
      expect(await readFile(destination, 'utf8')).toBe(original);
      expect(await store.load(job.id)).toEqual(job);
    });
    let attempts = 0;
    let temporaryPath: string | undefined;
    const replace = vi.fn(async (temporary: string, target: string) => {
      temporaryPath ??= temporary;
      expect(temporary).toBe(temporaryPath);
      expect(target).toBe(destination);
      expect(await readFile(destination, 'utf8')).toBe(original);
      expect(await store.load(job.id)).toEqual(job);
      expect(await readFile(temporary, 'utf8')).not.toBe(original);
      if (++attempts < 3)
        throw Object.assign(new Error('Transient replacement contention'), { code: 'EPERM' });
      await rename(temporary, target);
    });
    vi.spyOn(replacement, 'replaceJobRecord').mockImplementation((temporary, target) =>
      replaceJobRecord(temporary, target, { rename: replace, delay }),
    );
    await store.save(nextJob, version);
    expect(replace).toHaveBeenCalledTimes(3);
    expect(delay.mock.calls).toHaveLength(2);
    expect(await new FileIngestionJobStore(root).load(job.id)).toEqual(nextJob);
    expect(await readdir(root)).toEqual([`${job.id}.json`]);
  });

  it('exhausts transient retries, preserves the prior record, and cleans the temp file', async () => {
    const { root, store, destination, original, version } = await setup();
    const error = Object.assign(new Error('EPERM: operation not permitted, rename'), {
      code: 'EPERM',
    });
    const replace = vi.fn(async (temporary: string, target: string) => {
      expect(target).toBe(destination);
      expect(await readFile(destination, 'utf8')).toBe(original);
      expect(await store.load(job.id)).toEqual(job);
      expect(await readFile(temporary, 'utf8')).not.toBe(original);
      throw error;
    });
    const delay = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(replacement, 'replaceJobRecord').mockImplementation((temporary, target) =>
      replaceJobRecord(temporary, target, { rename: replace, delay }),
    );
    await expect(store.save(nextJob, version)).rejects.toBe(error);
    expect(replace).toHaveBeenCalledTimes(5);
    expect(delay.mock.calls).toEqual([[25], [50], [100], [150]]);
    expect(await readFile(destination, 'utf8')).toBe(original);
    expect(await new FileIngestionJobStore(root).load(job.id)).toEqual(job);
    expect(await readdir(root)).toEqual([`${job.id}.json`]);
  });

  it('leaves exclusive initial creation unchanged and does not invoke replacement for a collision', async () => {
    const { root, store } = await setup();
    const replace = vi.spyOn(replacement, 'replaceJobRecord');
    await expect(store.create(nextJob)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(replace).not.toHaveBeenCalled();
    expect(await store.load(job.id)).toEqual(job);
    expect(await readdir(root)).toEqual([`${job.id}.json`]);
  });

  it('conditionally replaces the job when the expected durable checksum matches', async () => {
    const { store, version } = await setup();
    const nextVersion = await store.save(nextJob, version);
    const reloaded = await store.loadVersioned(job.id);

    expect(reloaded.job).toEqual(nextJob);
    expect(reloaded.version).toBe(nextVersion);
    expect(reloaded.version).not.toBe(version);
  });

  it('rejects a stale checksum and leaves the competing durable state untouched', async () => {
    const { store, version, destination } = await setup();
    const competingJob = { ...nextJob, updated_at: '2026-09-27T00:00:02.000Z' };
    await store.save(competingJob, version);
    const competingBytes = await readFile(destination, 'utf8');
    const staleWriter = { ...nextJob, updated_at: '2026-09-27T00:00:03.000Z' };

    await expect(store.save(staleWriter, version)).rejects.toBeInstanceOf(JobStoreConflictError);
    expect(await readFile(destination, 'utf8')).toBe(competingBytes);
    expect((await store.load(job.id)).updated_at).toBe(competingJob.updated_at);
  });

  it('allows a replacement that preserves the existing semantic decision history', async () => {
    const first = makeDecision(1, 'decision.one');
    const { store, current, version } = await setupSemanticHistory([first]);
    const unchangedHistory = {
      ...current,
      updated_at: '2026-09-27T00:00:02.000Z',
    };

    await store.save(unchangedHistory, version);
    const reloaded = await store.load(job.id);
    expect(
      reloaded.preparation?.status === 'review_ready'
        ? reloaded.preparation.bridge.reviewed_semantic_decisions
        : undefined,
    ).toEqual([first]);
  });

  it('allows appending a new decision after the exact existing history prefix', async () => {
    const first = makeDecision(1, 'decision.one');
    const second = makeDecision(2, 'decision.two', 'operator.corrected', first);
    const { store, current, version } = await setupSemanticHistory([first]);
    const appended = withSemanticHistory(current, [first, second]);

    await store.save(appended, version);
    const reloaded = await store.load(job.id);
    expect(
      reloaded.preparation?.status === 'review_ready'
        ? reloaded.preparation.bridge.reviewed_semantic_decisions
        : undefined,
    ).toEqual([first, second]);
  });

  it.each([
    ['truncation', (first: ReviewedSemanticDecision, _second: ReviewedSemanticDecision) => [first]],
    [
      'modification',
      (first: ReviewedSemanticDecision, second: ReviewedSemanticDecision) => [
        { ...first, actor: { kind: 'operator_label' as const, identifier: 'operator.edited' } },
        second,
      ],
    ],
    [
      'reordering',
      (first: ReviewedSemanticDecision, second: ReviewedSemanticDecision) => [second, first],
    ],
    [
      'same-ID replacement',
      (first: ReviewedSemanticDecision, second: ReviewedSemanticDecision) => [
        first,
        { ...second, actor: { kind: 'operator_label' as const, identifier: 'operator.replaced' } },
        makeDecision(3, 'decision.three', 'operator.appended', second),
      ],
    ],
  ] as const)(
    'rejects semantic history %s and preserves the durable record bytes',
    async (_case, replacementHistory) => {
      const first = makeDecision(1, 'decision.one');
      const second = makeDecision(2, 'decision.two', 'operator.corrected', first);
      const { store, current, version, destination } = await setupSemanticHistory([first, second]);
      const recordBytes = await readFile(destination, 'utf8');
      const replacement = {
        ...current,
        preparation: {
          ...current.preparation!,
          bridge: {
            ...current.preparation!.bridge,
            reviewed_semantic_decisions: replacementHistory(first, second),
          },
        },
      } as IngestionJob;

      await expect(store.save(replacement, version)).rejects.toThrow(
        /Reviewed semantic decision history is immutable and append-only/,
      );
      expect(await readFile(destination, 'utf8')).toBe(recordBytes);
      expect(artifactDigest(await store.load(job.id))).toBe(artifactDigest(current));
    },
  );

  it('keeps legacy absent history compatible and allows it to acquire a first event', async () => {
    const { store, current, version, destination } = await setupSemanticHistory();
    expect(current.preparation?.status).toBe('review_ready');
    if (current.preparation?.status !== 'review_ready')
      throw new Error('Test fixture is not review-ready.');
    expect(current.preparation.bridge).not.toHaveProperty('reviewed_semantic_decisions');

    const unchangedLegacy = {
      ...current,
      updated_at: '2026-09-27T00:00:04.000Z',
    };
    const nextVersion = await store.save(unchangedLegacy, version);
    const loadedLegacy = await store.load(job.id);
    expect(loadedLegacy.preparation?.status).toBe('review_ready');
    if (loadedLegacy.preparation?.status !== 'review_ready')
      throw new Error('Reloaded test fixture is not review-ready.');
    expect(loadedLegacy.preparation.bridge).not.toHaveProperty('reviewed_semantic_decisions');

    const first = makeDecision(1, 'decision.legacy-first');
    expect(validateProductionArtifactSchema(first)).toEqual([]);
    const appended = withSemanticHistory(loadedLegacy, [first]);
    await store.save(appended, nextVersion);
    const reloaded = await store.load(job.id);
    expect(
      reloaded.preparation?.status === 'review_ready'
        ? reloaded.preparation.bridge.reviewed_semantic_decisions
        : undefined,
    ).toEqual([first]);
    expect(await readFile(destination, 'utf8')).not.toBe('');
  });
});

it('serializes publication changes across independent stores and detects missing witnesses', async () => {
  const { root, store, current } = await setupSemanticHistory();
  const second = new FileIngestionJobStore(root);
  const { intakeScope, publicationWitnesses } = await import('../src/job-store.js');
  const product = intakeScope(current);
  const seen = new Set(publicationWitnesses(current));
  await second.checkMembership(product, seen);
  await expect(second.checkMembership(product, new Set())).rejects.toThrow(JobStoreConflictError);
  const sequence: string[] = [];
  let queued: Promise<void> | undefined;
  await store.withPublicationGuard(product, async () => {
    queued = second.withPublicationGuard(product, async () => {
      sequence.push('second');
    });
    await new Promise((resolve) => setTimeout(resolve, 75));
    sequence.push('first');
  });
  await queued;
  expect(sequence).toEqual(['first', 'second']);
});

it('detects incomplete legacy backups and case aliases before publication use', async () => {
  const { root, current, version, store } = await setupSemanticHistory();
  const { intakeScope, publicationWitnesses } = await import('../src/job-store.js');
  const expected = new Set(publicationWitnesses(current));
  const product = intakeScope(current);
  const marker = (await readdir(root)).find((x) => x.endsWith('.member'))!;
  const second = new FileIngestionJobStore(root);
  await rename(join(root, marker), join(root, marker.toUpperCase()));
  await expect(second.checkMembership(product, expected)).rejects.toThrow(JobStoreConflictError);
  await rm(join(root, marker.toUpperCase()));
  await expect(second.checkMembership(product, expected)).rejects.toThrow(/incomplete/);
  await expect(
    store.registerRetainedWitnesses(product, new Map([[current.id, 'stale']])),
  ).rejects.toThrow(/differs/);
  await expect(
    store.registerRetainedWitnesses(
      product,
      new Map([
        [current.id, version],
        ['missing', version],
      ]),
    ),
  ).rejects.toThrow(/incomplete/);
  await store.registerRetainedWitnesses(product, new Map([[current.id, version]]));
  await second.checkMembership(product, expected);
  expect(await second.readVersion(current.id)).toBe(version);
});

import { recordProof, verifyObservations } from '../../../scripts/architecture-proof.js';
it('retains a recoverable inventory after a Windows replacement refusal or lost acknowledgement [witnesses]', async ({
  task,
}) => {
  const { current } = await setupSemanticHistory();
  const { store, root, version } = await setup();
  const { intakeScope, publicationWitnesses } = await import('../src/job-store.js');
  const product = intakeScope(current);
  const replace = vi
    .spyOn(replacement, 'replaceJobRecord')
    .mockRejectedValueOnce(Object.assign(Error('locked'), { code: 'EPERM' }));
  await expect(store.save(current, version)).rejects.toThrow(/locked/);
  await store.checkMembership(product, new Set());
  const locked = (await store.readVersion(current.id)) === version;
  replace.mockImplementationOnce(async (src, dst) => {
    await rename(src, dst);
    throw Error('lost acknowledgement');
  });
  await expect(store.save(current, version)).rejects.toThrow(/lost acknowledgement/);
  const fresh = new FileIngestionJobStore(root);
  expect((await fresh.load(current.id)).preparation).toBeDefined();
  await fresh.checkMembership(product, new Set(publicationWitnesses(current)));
  const missing = await fresh.checkMembership(product, new Set()).then(
    () => true,
    () => false,
  );
  const restored = (await fresh.readVersion(current.id)) !== version;
  const rows = Object.entries({ locked, missing, restored }).map(([id, result]) => ({
    scenario: 'windows',
    id,
    result,
    evidence: [version, ...publicationWitnesses(current)],
  }));
  expect(() => verifyObservations('witnesses', rows.slice(1))).toThrow();
  expect(() =>
    verifyObservations(
      'witnesses',
      rows.map((r) => ({ ...r, result: true })),
    ),
  ).toThrow();
  recordProof(task, 'witnesses', rows);
});
