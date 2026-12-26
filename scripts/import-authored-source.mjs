import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { artifactDigest } from '../packages/ingestion/dist/index.js';
import {
  FileIngestionJobStore,
  IngestionJobService,
} from '../packages/ingestion-runtime/dist/index.js';

const [operation, id, inputFile, expectedVersion, expectedRequest, ...extra] =
  process.argv.slice(2);
const jobRoot = process.env.INGESTION_JOB_ROOT;
const isInventory = operation === 'inventory';
const isEvidencePreview = ['ratings', 'neutral-bond', 'pv-headroom', 'comparisons'].includes(
  operation,
);
if (
  !jobRoot ||
  !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id ?? '') ||
  (!inputFile && !isInventory && !isEvidencePreview) ||
  extra.length ||
  (isEvidencePreview
    ? inputFile !== undefined
    : operation === 'preview' || isInventory
      ? expectedVersion !== undefined
      : operation !== 'import' ||
        !/^[0-9a-f]{64}$/.test(expectedVersion ?? '') ||
        !/^sha256:[0-9a-f]{64}$/.test(expectedRequest ?? ''))
)
  throw Error(
    'Set INGESTION_JOB_ROOT to the configured operator job directory. Use comparisons JOB_ID, ratings JOB_ID, neutral-bond JOB_ID, pv-headroom JOB_ID, inventory JOB_ID [SOURCES.json], preview JOB_ID INPUT.json or import JOB_ID INPUT.json JOB_VERSION REQUEST_DIGEST.',
  );

const {
  proposal,
  supporting_jobs: supporting = [],
  ...unknown
} = inputFile
  ? JSON.parse((await readFile(resolve(inputFile), 'utf8')).replace(/^\uFEFF/, ''))
  : {};
if (
  Object.keys(unknown).length ||
  (!isInventory && !isEvidencePreview && !proposal) ||
  !Array.isArray(supporting) ||
  supporting.some(
    (job) =>
      !job ||
      Object.keys(job).some((key) => !['id', 'version', 'purpose'].includes(key)) ||
      (job.purpose !== undefined && job.purpose !== 'source_comparison') ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(job.id ?? '') ||
      !/^[0-9a-f]{64}$/.test(job.version ?? ''),
  )
)
  throw Error('Use the authored proposal and, when applicable, versioned supporting source jobs.');

const store = new FileIngestionJobStore(resolve(jobRoot));
const service = new IngestionJobService({
  store,
  preparationRequest() {
    throw Error('Authored source import requires an existing retained preparation.');
  },
});
// The request digest also binds the chosen supporting versions. The existing
// runtime owns source-byte validation, exact retry and the compare-and-swap.
const requestDigest = artifactDigest({ proposal, supporting });
if (operation === 'comparisons') {
  const { version } = await store.loadVersioned(id);
  const discovery = await service.discoverSourceComparisons(id, version);
  console.log(JSON.stringify({ job_id: id, ...discovery }));
} else if (isEvidencePreview) {
  const { version } = await store.loadVersioned(id);
  const evidence =
    operation === 'ratings'
      ? await service.previewPreparedEngineeringRatings(id, version)
      : operation === 'neutral-bond'
        ? await service.previewPreparedAcNeutralBond(id, version)
        : await service.previewPreparedPvHeadroom(id, version);
  console.log(JSON.stringify({ job_id: id, expected_job_version: version, evidence }));
} else if (operation === 'preview') {
  const { version } = await store.loadVersioned(id);
  const preview = await service.previewAuthoredDraft(id, version, proposal, supporting);
  console.log(
    JSON.stringify({
      job_id: id,
      expected_job_version: preview.expected_job_version,
      proposal_digest: preview.proposal_digest,
      preparation_digest: preview.preparation_digest,
      request_digest: requestDigest,
      authority: preview.authority,
      source_coverage: preview.source_coverage,
    }),
  );
} else if (isInventory) {
  const { version } = await store.loadVersioned(id);
  const inventory = await service.previewAuthoredSourceInventory(id, version, supporting);
  console.log(JSON.stringify({ job_id: id, expected_job_version: version, inventory }));
} else {
  if (requestDigest !== expectedRequest) throw Error('The previewed authored request changed.');
  const job = await service.importAuthoredDraft(id, expectedVersion, proposal, supporting);
  console.log(
    JSON.stringify({ job_id: job.id, state: job.state, proposal_digest: artifactDigest(proposal) }),
  );
}
