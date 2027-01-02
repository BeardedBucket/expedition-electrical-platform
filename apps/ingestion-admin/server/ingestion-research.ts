// Optional downstream research starts with the exact, retained publications.
// Intakes are ordinary jobs. Nothing here runs a reader, admits a product,
// or gives ingestion access to the independent reference answers.
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { FileIngestionJobStore, IngestionJobService } from '@expedition/ingestion-runtime';
import { assertActiveStorage, type ProductIntake } from '@expedition/ingestion';

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export type Original = {
  number: string;
  model: string;
  manufacturer: string;
  part: string | null;
  revision: string | null;
  pages: number;
  source: string;
  plan: string;
};
export type IntakeScope = {
  requestId: string;
  requester: string;
  scope: string;
  schedule: string;
  previous: string | null;
  sources: Original[];
};

async function immutable(path: string, bytes: Buffer) {
  // A partial file from an interrupted copy cannot be mistaken for a new
  // version. Reuse only exact bytes, never overwrite a different capture.
  const file = await open(path, 'wx').catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'EEXIST') throw e;
    return undefined;
  });
  if (file)
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
  if ((await realpath(path)) !== path || !(await readFile(path)).equals(bytes))
    throw Error('Changed intake evidence');
}

export async function intakeRequest(
  folder: string,
  scope: IntakeScope,
  original: (n: string) => Buffer,
  create = false,
) {
  const base = resolve(folder);
  assertActiveStorage(base);
  if (
    (await realpath(base)) !== base ||
    !scope.requester.trim() ||
    !scope.requestId.trim() ||
    !scope.sources.length ||
    new Set(scope.sources.map((d) => d.number)).size !== scope.sources.length
  )
    throw Error('Incomplete request');
  const root = join(base, 'ingestion');
  if (create) await mkdir(root, { recursive: true });
  if ((await realpath(root)) !== root) throw Error('Redirected ingestion folder');
  const store = new FileIngestionJobStore(join(root, 'jobs'));
  const service = new IngestionJobService({
    store,
    preparationRequest() {
      throw Error('This request retains originals only');
    },
  });
  const jobs = [];
  for (const d of scope.sources) {
    if (!d.part?.trim())
      throw Error('Select an original with a documented ordering part number for ordinary intake');
    const raw = original(d.number);
    if (
      !d.manufacturer.trim() ||
      !d.model.trim() ||
      !Number.isInteger(d.pages) ||
      d.pages < 1 ||
      !/^\d+$/.test(d.number) ||
      d.source !== digest(raw) ||
      raw.subarray(0, 5).toString() !== '%PDF-'
    )
      throw Error('Incomplete or changed original');
    const pdf = join(root, d.source + '.pdf');
    if (create) await immutable(pdf, raw);
    if ((await realpath(pdf)) !== pdf || digest(await readFile(pdf)) !== d.source)
      throw Error('Restore the selected publication');
    const basis = digest(JSON.stringify([scope.requestId, scope.scope, d]));
    const id = [
      basis.slice(0, 8),
      basis.slice(8, 12),
      basis.slice(12, 16),
      basis.slice(16, 20),
      basis.slice(20, 32),
    ].join('-');
    const intake: ProductIntake = {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'intake.' + basis.slice(0, 24),
      manufacturer: d.manufacturer,
      product_model: d.model,
      ...(d.part ? { manufacturer_part_number: d.part } : {}),
    };
    // The request claims no official URL. Preserve the source-resolution
    // hold on the job. Publication comparison has its own separate scope.
    if (create && !(await store.listJobIds()).includes(id)) {
      const writer = new IngestionJobService({
        store,
        newId: () => id,
        preparationRequest() {
          throw Error('No acquisition');
        },
      });
      await writer.createJob(intake);
    }
    const job = await service.getJob(id);
    if (!isDeepStrictEqual(job.intake, intake)) throw Error('Different product intake');
    jobs.push({ id, identity: job.intake, publication: d });
  }
  const request = { version: 'research-origin.v1', ...scope, jobs };
  const bytes = Buffer.from(JSON.stringify(request));
  const path = join(root, 'request.json');
  if (create) await immutable(path, bytes);
  if ((await realpath(path)) !== path || !(await readFile(path)).equals(bytes))
    throw Error('Stale ingestion request');
  return { digest: digest(bytes), jobs: jobs.map((j) => j.id) };
}
