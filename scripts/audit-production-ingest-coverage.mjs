import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import {
  auditProductionIngestCoverage,
  verifiedInstalledCoverageCheck,
} from '@expedition/ingestion';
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

// Reproduce any supported historical receipt, while requiring the current
// value/condition/relationship witness before crediting installed execution.
// Portable envelopes currently have no matching independent witness contract.
const contents = receiptFile ? JSON.parse(await readFile(receiptFile, 'utf8')) : undefined;
const receipt = contents?.schema_version?.startsWith('portable-engineering-envelope.')
  ? replayEngineeringEnvelope(contents)
  : contents && replayInstalledSourceDrafts(contents);
function findReplayedCheck(expected) {
  if (!receipt || 'schema_version' in receipt) return undefined;
  return verifiedInstalledCoverageCheck(receipt, expected);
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
