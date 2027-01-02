import { readdir, readFile } from 'node:fs/promises';
import { isAbsolute, resolve, join } from 'node:path';
import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import {
  assertActiveStorage,
  HttpSourceCaptureAdapter,
  LocalSnapshotStore,
  type SourceCaptureAdapter,
  loadCanonicalCatalog,
  validateManufacturerAcquisitionProfile,
  type ManufacturerAcquisitionProfile,
} from '@expedition/ingestion';
import {
  FileIngestionBatchStore,
  FileIngestionJobStore,
  IngestionBatchService,
  IngestionJobService,
} from '@expedition/ingestion-runtime';

export const operatorPolicy = {
  max_recursion_depth: 1,
  max_discovered_candidates: 50,
  max_captured_candidates: 20,
  retention_status: 'not_retained',
} as const;

export function operatorConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const repositoryRoot = resolve(env.INGESTION_REPOSITORY_ROOT ?? '../..');
  const port = Number(env.INGESTION_API_PORT ?? 4318);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Invalid INGESTION_API_PORT.');
  // Retaining third-party content requires an explicit private destination.
  // Reject relative paths so changing the server cwd cannot redirect it.
  const snapshotRoot = env.INGESTION_SNAPSHOT_ROOT;
  if (snapshotRoot && !isAbsolute(snapshotRoot))
    throw Error('INGESTION_SNAPSHOT_ROOT must be absolute.');
  const catalogue = env.INGESTION_PDF_SCOPE;
  if (catalogue && catalogue !== 'catalogue_review')
    throw Error('Unsupported INGESTION_PDF_SCOPE.');
  const verificationPolicy = env.INGESTION_VERIFICATION_POLICY;
  if (
    verificationPolicy !== undefined &&
    verificationPolicy !== 'automatic' &&
    verificationPolicy !== 'independent-person'
  )
    throw Error('Invalid INGESTION_VERIFICATION_POLICY');
  const defaultJobRoot = join(repositoryRoot, '.local-ingestion', 'jobs');
  const defaultBatchRoot = join(repositoryRoot, '.local-ingestion', 'batches');
  return {
    host: env.INGESTION_API_HOST ?? '127.0.0.1',
    browserOrigin: env.INGESTION_ADMIN_ORIGIN ?? 'http://127.0.0.1:5174',
    port,
    repositoryRoot,
    ...(snapshotRoot ? { snapshotRoot: resolve(snapshotRoot) } : {}),
    ...(catalogue ? { pdfItemBudget: 'catalogue_review' as const } : {}),
    ...(verificationPolicy === 'independent-person'
      ? { verificationPolicy: 'independent-person' as const }
      : {}),
    jobRoot: resolve(env.INGESTION_JOB_ROOT ?? defaultJobRoot),
    batchRoot: resolve(env.INGESTION_BATCH_ROOT ?? defaultBatchRoot),
    canonicalRoot: resolve(env.INGESTION_CANONICAL_ROOT ?? join(repositoryRoot, 'data/components')),
    // Explicit opt-in: reconciliation is a separate private audit ledger and
    // grants no canonical verification or historical-approval authority.
    legacyReviewRoot: env.INGESTION_LEGACY_REVIEW_ROOT
      ? resolve(env.INGESTION_LEGACY_REVIEW_ROOT)
      : undefined,
    profileRoot: join(repositoryRoot, 'data/ingestion/manufacturer-acquisition-profiles'),
  };
}

export async function createProductionOperatorService(
  config: ReturnType<typeof operatorConfiguration>,
  transport?: SourceCaptureAdapter,
) {
  for (const path of [
    config.jobRoot,
    config.batchRoot,
    config.canonicalRoot,
    config.snapshotRoot,
    config.legacyReviewRoot,
    config.profileRoot,
  ])
    if (path) assertActiveStorage(path);
  // Preserve the startup validation gate, but never retain the result as
  // authority across jobs. A reviewed domain can change or be withdrawn
  // while the operator is open. Reload once per acquisition, failing that
  // operation on an invalid catalog without rewriting earlier receipts.
  await loadReviewedProfiles(config.profileRoot);
  const adapter = transport ?? new HttpSourceCaptureAdapter();
  const loadProfiles = () => loadReviewedProfiles(config.profileRoot);
  const jobService = new IngestionJobService({
    verificationPolicy: config.verificationPolicy,
    store: new FileIngestionJobStore(config.jobRoot),
    loadCurrentProfiles: loadProfiles,
    preparationRequest: async () => ({
      pdf_item_budget: config.pdfItemBudget,
      adapter,
      profiles: await loadProfiles(),
      policy: config.snapshotRoot
        ? {
            ...operatorPolicy,
            retention_status: 'retained',
            snapshot_store: new LocalSnapshotStore(config.snapshotRoot),
          }
        : operatorPolicy,
    }),
    loadReviewedPublisherCatalog: async () => {
      // Read once per new preparation so the attribution uses the current local
      // verification snapshot. Source resolution does not need the catalog.
      try {
        return (await loadCanonicalCatalog(config.canonicalRoot)) as ComponentLibraryRecord[];
      } catch (error) {
        const fsError = error as NodeJS.ErrnoException;
        // An installation can prepare its first component before the catalog exists.
        if (fsError.code === 'ENOENT' && fsError.path === config.canonicalRoot) return undefined;
        throw error;
      }
    },
  });
  const batchService = new IngestionBatchService({
    store: new FileIngestionBatchStore(config.batchRoot),
    jobService,
  });
  return Object.assign(batchService, {
    jobService,
    visualEvidencePage: (...args: Parameters<IngestionJobService['visualEvidencePage']>) =>
      jobService.visualEvidencePage(...args),
    reviewVisual: (...args: Parameters<IngestionJobService['reviewVisual']>) =>
      jobService.reviewVisual(...args),
    reviewPublication: (...args: Parameters<IngestionJobService['reviewPublication']>) =>
      jobService.reviewPublication(...args),
    prepareConsumerDraft: (...args: Parameters<IngestionJobService['prepareConsumerDraft']>) =>
      jobService.prepareConsumerDraft(...args),
    reviewAuthoredFacts: (...args: Parameters<IngestionJobService['reviewAuthoredFacts']>) =>
      jobService.reviewAuthoredFacts(...args),
    // The production API receives the batch facade. Source browsing delegates
    // to its ordinary job service so registered byte ownership is identical to
    // direct CLI imports; no URL fetch or canonical lookup is introduced here.
    authoredSourceBytes: (...args: Parameters<IngestionJobService['authoredSourceBytes']>) =>
      jobService.authoredSourceBytes(...args),
  });
}

export async function loadReviewedProfiles(profileRoot: string) {
  const profiles: ManufacturerAcquisitionProfile[] = [];
  for (const name of (await readdir(profileRoot)).filter((name) => name.endsWith('.json')).sort()) {
    const raw: unknown = JSON.parse(await readFile(join(profileRoot, name), 'utf8'));
    const validation = validateManufacturerAcquisitionProfile(raw);
    if (!validation.ok) throw new Error(`Invalid manufacturer acquisition profile: ${name}`);
    const profile = raw as ManufacturerAcquisitionProfile;
    if (profile.profile_status === 'reviewed') profiles.push(profile);
  }
  return profiles;
}
