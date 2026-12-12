import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { auditProductionIngestCoverage } from '@expedition/ingestion';
import { FileIngestionJobStore } from '@expedition/ingestion-runtime';

const [jobRoot, jobId, inventoryFile, ...extra] = process.argv.slice(2);
if (
  !jobRoot ||
  !jobId ||
  !inventoryFile ||
  extra.length ||
  !isAbsolute(jobRoot) ||
  !isAbsolute(inventoryFile)
)
  throw new Error(
    'Usage: node scripts/audit-production-ingest-coverage.mjs <absolute job root> <job id> <absolute inventory JSON>',
  );

const inventory = JSON.parse(await readFile(inventoryFile, 'utf8'));
if (!Array.isArray(inventory) || !inventory.length)
  throw new Error('Provide a nonempty array of edition-bound expected observations.');
const job = await new FileIngestionJobStore(jobRoot).load(jobId);
if (!job.preparation) throw new Error('The job has no persisted preparation to audit.');
console.log(JSON.stringify(auditProductionIngestCoverage(job.preparation, inventory), null, 2));
