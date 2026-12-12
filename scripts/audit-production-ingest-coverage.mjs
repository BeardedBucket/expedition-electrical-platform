import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { auditProductionIngestCoverage } from '@expedition/ingestion';
import { FileIngestionJobStore } from '@expedition/ingestion-runtime';
import { replayInstalledSourceDrafts } from '@expedition/engineering-core/engineering-passport';
import { replayEngineeringEnvelope } from '@expedition/engineering-core/engineering-envelope-replay';

const [jobRoot, jobId, inventoryFile, group, receiptFile, ...extra] = process.argv.slice(2);
if (
  !jobRoot ||
  !jobId ||
  !inventoryFile ||
  extra.length ||
  !isAbsolute(jobRoot) ||
  !isAbsolute(inventoryFile) ||
  (receiptFile && !isAbsolute(receiptFile))
)
  throw new Error(
    'Usage: node scripts/audit-production-ingest-coverage.mjs <absolute job root> <job id> <absolute inventory JSON> [group] [absolute replay artifact]',
  );

const raw = JSON.parse(await readFile(inventoryFile, 'utf8'));
const selected = group && group !== '-' ? raw.groups?.[group] : raw;
const inventory = Array.isArray(selected)
  ? selected
  : selected?.observations?.map((item) => ({
      source: selected.source,
      applicability: selected.applicability,
      ...item,
    }));
if (!Array.isArray(inventory) || !inventory.length)
  throw new Error('Provide a nonempty array of edition-bound expected observations.');
const job = await new FileIngestionJobStore(jobRoot).load(jobId);
if (!job.preparation) throw new Error('The job has no persisted preparation to audit.');

// Execution credit comes from exact reconstruction with the production
// evaluator. The selector in an inventory cannot stand in for that artifact.
const contents = receiptFile ? JSON.parse(await readFile(receiptFile, 'utf8')) : undefined;
const receipt =
  contents?.schema_version === 'portable-engineering-envelope.v2'
    ? replayEngineeringEnvelope(contents)
    : contents && replayInstalledSourceDrafts(contents);
function findReplayedCheck(expected) {
  const selector = expected.consumer?.check;
  if (!receipt || !selector) return undefined;
  const { instance_id, quantity, source_fact_id } = selector;
  if ('schema_version' in receipt) {
    const owner = receipt.input.profiles
      .flatMap((profile) => profile.evidence)
      .find(
        (entry) =>
          entry.id === source_fact_id &&
          entry.model === expected.applicability &&
          entry.source_url === expected.source.uri &&
          `sha256:${entry.source_digest}` === expected.source.content_digest,
      );
    const check =
      owner &&
      receipt.result.checks.find(
        (entry) =>
          entry.subject === instance_id &&
          entry.code === quantity &&
          entry.evidence_ids.includes(source_fact_id),
      );
    return check ? { status: check.status, evaluation_digest: receipt.digest } : undefined;
  }
  const { binding } = receipt;
  const instance = binding.original_input.architecture.installation.component_instances?.find(
    (entry) => entry.id === instance_id,
  );
  const record = binding.catalog.find((entry) => entry.id === instance?.component_id);
  const draft = record?.engineering_profile?.source_specification;
  if (
    !draft ||
    (draft.product.model !== expected.applicability &&
      !(
        draft.product.model === job.intake.product_model &&
        record.part_number === expected.applicability
      ))
  )
    return undefined;
  const fact = draft.facts.find((entry) => entry.id === source_fact_id);
  const source = draft.sources.find((entry) => entry.id === fact?.source_id);
  if (
    source?.url !== expected.source.uri ||
    source.content_digest !== expected.source.content_digest ||
    fact.context_digest !== expected.source.content_digest
  )
    return undefined;
  const check = binding.checks.find(
    (entry) =>
      entry.instance_id === instance_id &&
      entry.quantity === quantity &&
      entry.fact_ids.includes(source_fact_id),
  );
  if (check) return { status: check.status, evaluation_digest: receipt.digest };
}

console.log(
  JSON.stringify(
    auditProductionIngestCoverage(job.preparation, inventory, {
      required_publications: selected.required_publications,
      required_uris: selected.required_uris,
      revision_claims: selected.revision_claims,
      replayedConsumerCheck: findReplayedCheck,
    }),
    null,
    2,
  ),
);
